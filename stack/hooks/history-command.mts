// history.js - the session history ENGINE (copied beside history-session.js, not wired - the docs.js
// pattern). One file per session under <data root>/state/history/, upserted at every Stop from the transcript
// bytes added since the last pass plus three git facts. What was DONE and what the user RULED - docs
// hold what is true, memory what was learned, git only what was committed. No model call, fail-open.
import fs from 'fs';
import path from 'path';
import os from 'os';
import { execFileSync } from 'child_process';
import { createRequire } from 'node:module';
import { existsSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Status } from './plan-status-command.mts';
const ENTRY_FILE = fileURLToPath(new URL('./history.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(ENTRY_FILE);
const require = createRequire(import.meta.url);

type LayoutModule = typeof import('./layout.mts');
type PlanStatusModule = typeof import('./plan-status-command.mts');
export interface Ruling { ts: string; question: string; answer: string }
export interface Stamp { name: string; ageMin: number }
// A session's record as upsert writes it; a record an older release wrote, or a test wrote by hand, holds fewer fields.
export interface HistoryEntry
{
  session: string;
  branch: string;
  startedAt?: string;
  startSha?: string;
  headSha?: string;
  offset?: number;
  rulings?: Ruling[];
  plan?: string | null;
  commits?: string[];
  dirty?: { count: number; files: string[] };
  stamps?: Stamp[];
  blocks?: Record<string, number>;
  updatedAt?: string;
}
type Tracked = HistoryEntry & { rulings: Ruling[] };
// The members of a transcript row this file reads.
interface ToolBlock { type?: string; name?: string; input?: { file_path?: unknown; command?: unknown } }
interface TranscriptRow { timestamp?: string; cwd?: string; toolUseResult?: { answers?: unknown }; message?: { content?: unknown } }
export interface StopPayload { session_id?: unknown; transcript_path?: unknown; cwd?: unknown }
interface StartItem { text: string; states?: string[]; level?: number; entry?: number; rank?: number | undefined }

// The stack's setting ALFRED_CODE_<suffix>, '' read as unset. This engine ships alone (copied beside
// history-session.js, without hook-prelude.mts), so its own copy of envOf is inline rather than
// required - pinned with the hooks' copy as env-reader (meta/shared-rules.json).
const envOf: (env: NodeJS.ProcessEnv, suffix: string) => string | undefined = function envOf(env, suffix)
{
    const value = env[`ALFRED_CODE_${suffix}`];
    return value === '' ? undefined : value;
};

// data-root-reader (meta/shared-rules.json): the data root is always .alfred. An absolute ALFRED_CODE_DATA_PATH is a
// harness's scratch and is kept; anything else is .alfred.
const dataRoot = (env = process.env) => { const raw = String(envOf(env, 'DATA_PATH') || '').trim().replace(/\\/g, '/'); return /^(?:\/|[A-Za-z]:\/)/.test(raw) ? raw.replace(/\/+$/, '') || '.alfred' : '.alfred'; };
const docsRootEnv = () => envOf(process.env, 'DOCS_PATH') || `${dataRoot()}/docs`;
// 2.8.0: the records live in <data root>/state/history/ (layout.mts, copied beside this engine); the pre-2.8.0
// <docs-path>/history/ is still read for the 2.x line, and is the only home when layout.mts is not there.
let layout: LayoutModule | null = null;
try { layout = require('./layout.mts') as LayoutModule; } catch { /* an older copy route: the pre-2.8.0 history/ */ }
// The stack's variables (D4) set on the process env before the first read; an older copy route has no loader.
try { if (layout && layout.applyVariables) layout.applyVariables(process.env.CLAUDE_PROJECT_DIR || layout.projectRootOf(process.cwd()).checkout); }
catch { /* the process env as it stands */ }
// PF1 (D12, D15): a folder plan's state is read from its status.json through the writer script, required on first use;
// a script that did not load answers as an unreadable status - the path alone, no hold, no write.
let planStatusMod: PlanStatusModule | null | undefined;
const planStatus = (): PlanStatusModule | null => { if (planStatusMod === undefined) { try { planStatusMod = require('./plan-status-command.mts') as PlanStatusModule; } catch { planStatusMod = null; } } return planStatusMod; };
// A path as a folder plan's Markdown (<id>/<id>.md under plans/), else null.
function folderPlanOf(file: unknown) {
  if (!layout || !layout.planOf) return null;
  const p = layout.planOf(String(file));
  if (!p || p.shape !== 'folder') return null;
  const norm = (x: unknown) => String(x).replace(/\\/g, '/');
  return norm(file).endsWith(`/${p.id}/${p.id}.md`) || norm(file) === `${p.id}/${p.id}.md` ? p : null;
}
// The folder plan's status, or null when the script, the file or its shape is not there.
function folderStatus(plan: string, root: string | null): Status | null {
  const S = planStatus();
  if (!S || !root) return null;
  const read = S.readStatus(path.dirname(planFile(plan, root)));
  return read && read.ok ? read.status : null;
}
const legacyHistoryDir = (root: string): string => path.resolve(root, docsRootEnv(), 'history');
export const historyDir = (root: string): string => (layout ? path.dirname(layout.statePath(root, 'history', 'x.json')) : legacyHistoryDir(root));
// A session's record: where it already is (a session an older hook started keeps its legacy one), else the new home.
const recordFile = (root: string, session: string): string => (layout ? layout.findState(root, 'history', `${session}.json`) : path.join(legacyHistoryDir(root), `${session}.json`));

// pinned copy of guard-secret-value.js SECRET_SHAPE, no g flag (shared-rules: credential-literal-shapes)
const SECRET_SHAPE = /\b(sntryu_[0-9a-f]{16,}|ctx7sk-[0-9a-f-]{16,}|ghp_[A-Za-z0-9]{20,}|gho_[A-Za-z0-9]{20,}|glpat-[0-9A-Za-z_-]{20,}|sk-ant-[A-Za-z0-9_-]{20,}|xox[baprs]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})/;
const TEXT_CAP = 300;
const MAX_PASS_BYTES = 8 * 1024 * 1024;
export const scrub = (text: unknown): string => String(text == null ? '' : text).replace(new RegExp(SECRET_SHAPE.source, 'g'), '[redacted]').replace(/\s+/g, ' ').trim().slice(0, TEXT_CAP);

// Five calls a pass at 1.5s each stay inside the hook's 10s (3s each was 15s), and GIT_OPTIONAL_LOCKS=0 keeps the Stop's
// `status` from taking .git/index.lock beside a git command the session is running (audit 2026-10-08 row 44).
const GIT_MS = 1500;
const git = (root: string, args: string[]): string => {
  try { return execFileSync('git', ['-c', 'core.fsmonitor=false', ...args], { cwd: root, timeout: GIT_MS, maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' }, windowsHide: true }).toString().trimEnd(); } // trimEnd, never trim: the first porcelain row starts with a space that is part of its status column
  catch { return ''; }
};

// No .gitignore of its own (the user's ruling of 2026-10-13: one file, the data root's): the data root's - or a docs
// root outside it, its own - keeps `history/` out of git, and an update removes the `*` file earlier releases wrote here.
function ensureDir(dir: string): void {
  fs.mkdirSync(dir, { recursive: true });
}

// Only the bytes after `offset`, only whole lines; a half-written last line waits for the next pass.
function readNewRows(transcriptPath: string, offset: number): { rows: (TranscriptRow | null)[]; next: number } {
  let size = 0;
  try { size = fs.statSync(transcriptPath).size; } catch { return { rows: [], next: offset }; }
  let from = offset > size ? 0 : offset;
  if (size - from > MAX_PASS_BYTES) from = size - MAX_PASS_BYTES;
  if (size === from) return { rows: [], next: from };
  const buf = Buffer.alloc(size - from);
  const fd = fs.openSync(transcriptPath, 'r');
  try { fs.readSync(fd, buf, 0, buf.length, from); } finally { fs.closeSync(fd); }
  const lastNl = buf.lastIndexOf(0x0a);
  if (lastNl < 0) return { rows: [], next: from };
  const rows: (TranscriptRow | null)[] = [];
  for (const line of buf.subarray(0, lastNl).toString('utf8').split('\n')) {
    if (!line) continue;
    try { rows.push(JSON.parse(line)); } catch { /* a cut first line after a skip-ahead */ }
  }
  return { rows, next: from + lastNl + 1 };
}

// PF1 flat plan - until 4.0.0: the plan file test an older copy route without layout.planOf keeps
const PLAN_FILE = /(^|\/)plans\/[^/]+\.md$/;
// The plan is kept as the start block shows it: project-relative inside the project, `~/` under the home directory -
// an absolute path spent the 600-character block on a home folder's name (audit 2026-10-08 row 44).
function planPath(fp: unknown, root: string | null | undefined): string {
  const abs = path.resolve(root || '.', String(fp));
  const rel = root ? path.relative(root, abs) : '';
  const posix = (p: string): string => p.split(path.sep).join('/');
  if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) return posix(rel);
  const home = os.homedir();
  const fromHome = home ? path.relative(home, abs) : '';
  if (fromHome && !fromHome.startsWith('..') && !path.isAbsolute(fromHome)) return `~/${posix(fromHome)}`;
  return posix(abs);
}
function digest(rows: (TranscriptRow | null)[], entry: Tracked, root: string): void {
  for (const r of rows) {
    const answers = r && r.toolUseResult && r.toolUseResult.answers;
    if (answers && typeof answers === 'object') {
      for (const [q, a] of Object.entries(answers)) entry.rulings.push({ ts: (r && r.timestamp) || '', question: scrub(q), answer: scrub(a) });
    }
    const content: unknown = r && r.message && r.message.content;
    if (!Array.isArray(content)) continue;
    for (const b of content as (ToolBlock | null)[]) {
      const fp = b && b.type === 'tool_use' && /^(Write|Edit|MultiEdit)$/.test(String(b.name)) && b.input && b.input.file_path;
      if (fp && layout && layout.planOf) {
        // PF1: a plan's Markdown, folder or flat; a status.json or any other file in the folder is not the plan
        const p = layout.planOf(String(fp));
        if (p && (p.shape === 'flat' || folderPlanOf(fp))) entry.plan = planPath(fp, root);
      }
      // PF1 flat plan - until 4.0.0: with no layout.planOf, the pre-3.12 test
      else if (fp && PLAN_FILE.test(String(fp).split(path.sep).join('/'))) entry.plan = planPath(fp, root);
      // PF1: a call of the writer script names its plan - resume or a writing verb; a read-only look (show, check) is no
      // work on it, and list and check --all name none
      const cmd = b && b.type === 'tool_use' && /^(Bash|PowerShell|Monitor)$/.test(String(b.name)) && b.input && b.input.command;
      if (typeof cmd === 'string' && cmd.includes('plan-status.js')) {
        const S = planStatus();
        const call = S && S.parseCall(cmd);
        if (call && call.plan && (call.verb === 'resume' || (S && S.VERBS && S.VERBS.write.includes(call.verb)))) {
          const res = S.resolvePlan(call.plan, { cwd: (r && r.cwd) || root, env: { ...process.env, CLAUDE_PROJECT_DIR: root } });
          if (res && res.ok && res.md) entry.plan = planPath(res.md, root);
        }
      }
    }
  }
  if (entry.rulings.length > 60) entry.rulings = entry.rulings.slice(-60);
}

// The open receipts: <data root>/state/approvals/, then the pre-2.8.0 <docs-path>/flow/ - a name once, its newest home first.
function stamps(root: string): Stamp[] {
  const out = new Map<string, Stamp>();
  const dirs = [layout && path.dirname(layout.statePath(root, 'approvals', 'APPROVAL')), path.resolve(root, docsRootEnv(), 'flow')].filter((d): d is string => Boolean(d));
  const age = (file: string): number => Math.round((Date.now() - fs.statSync(file).mtimeMs) / 60000);
  for (const dir of dirs) {
    try {
      for (const f of fs.readdirSync(dir)) {
        if (out.has(f) || !/^(APPROVAL|COMMIT-GATE|PUSH-GATE|[A-Z-]+-ALLOW)$/.test(f)) continue;
        out.set(f, { name: f, ageMin: age(path.join(dir, f)) });
      }
    } catch { /* no such folder */ }
  }
  // a plan's own stamp (per-plan approvals, 2026-10-20): <plan id>/APPROVAL
  if (layout && layout.approvalStamps) {
    for (const file of layout.approvalStamps(root)) {
      const name = path.relative(dirs[0] ?? '', file).split(path.sep).join('/');
      if (name === 'APPROVAL' || out.has(name)) continue;
      try { out.set(name, { name, ageMin: age(file) }); } catch { /* gone meanwhile */ }
    }
  }
  return [...out.values()];
}
function blocks(root: string, session: string): Record<string, number> {
  const out: Record<string, number> = {};
  try {
    const p = layout ? layout.findStats(root, ['hook-blocks', `${session}.jsonl`]) : path.resolve(root, docsRootEnv(), 'hook-blocks', `${session}.jsonl`);
    if (fs.statSync(p).size > 1024 * 1024) return out;
    for (const line of fs.readFileSync(p, 'utf8').split('\n')) {
      if (!line) continue;
      let j: { mode?: unknown; hook: string }; try { j = JSON.parse(line); } catch { continue; }
      if (j.mode) continue; // probe / monitor rows are not blocks
      out[j.hook] = (out[j.hook] || 0) + 1;
    }
  } catch { /* no ledger */ }
  return out;
}

export function upsert(root: string, payload: StopPayload): Tracked | null {
  try {
    const session = String(payload.session_id || 'nosession').replace(/[^\w.-]/g, '_');
    const file = recordFile(root, session);
    ensureDir(path.dirname(file));
    let entry: Tracked | null = null;
    try { entry = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { entry = null; }
    if (!entry || typeof entry !== 'object') {
      entry = { session, branch: '', startedAt: new Date().toISOString(), startSha: git(root, ['rev-parse', 'HEAD']), offset: 0, rulings: [], plan: null };
    }
    const { rows, next } = readNewRows(String(payload.transcript_path || ''), Number(entry.offset) || 0);
    digest(rows, entry, root);
    entry.offset = next;
    entry.branch = git(root, ['rev-parse', '--abbrev-ref', 'HEAD']) || entry.branch;
    entry.headSha = git(root, ['rev-parse', 'HEAD']);
    entry.commits = entry.startSha && entry.headSha && entry.startSha !== entry.headSha
      ? git(root, ['log', '--format=%h %s', '-n', '20', `${entry.startSha}..HEAD`]).split('\n').filter(Boolean) : [];
    const dirty = git(root, ['status', '--porcelain']).split('\n').filter(Boolean).map((l) => l.slice(3));
    entry.dirty = { count: dirty.length, files: dirty.slice(0, 30) };
    entry.stamps = stamps(root);
    entry.blocks = blocks(root, session);
    entry.updatedAt = new Date().toISOString();
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(entry, null, 1));
    fs.renameSync(tmp, file);
    return entry;
  } catch { return null; }
}

// An entry with nothing to tell - its transcript never yielded a row, and no commit, ruling or plan - is skipped: a
// session that never reached the model held one of the three slots and pushed out one with three rulings and a plan
// (audit 2026-10-10 C23, session 0cdb0c1d).
const emptyEntry = (e: HistoryEntry): boolean => e.offset === 0 && !(e.commits || []).length && !(e.rulings || []).length && !e.plan;
// The branch's newest records from state/history/, and - while that holds none of the branch (a project the update has
// not moved yet) - from the pre-2.8.0 <docs-path>/history/.
export function lastForBranch(root: string, branch: string | undefined, n: number, excludeSession?: string): HistoryEntry[] {
  const dirs = [...new Set([historyDir(root), legacyHistoryDir(root)])];
  for (const dir of dirs) {
    let files: string[] = [];
    try { files = fs.readdirSync(dir).filter((f) => f.endsWith('.json')); } catch { continue; }
    const out: HistoryEntry[] = [];
    for (const f of files.map((f) => ({ f, m: fs.statSync(path.join(dir, f)).mtimeMs })).sort((a, b) => b.m - a.m)) {
      let e: HistoryEntry | null; try { e = JSON.parse(fs.readFileSync(path.join(dir, f.f), 'utf8')); } catch { continue; }
      if (!e || e.session === excludeSession || e.branch !== branch || emptyEntry(e)) continue;
      out.push(e);
      if (out.length >= n) break;
    }
    if (out.length) return out;
  }
  return [];
}

// A plan no longer on disk is left out: the block named a path an update had moved a minute before (audit 2026-10-10
// C23, session 0cdb0c1d), and a stale path reads as a file claim. With no root the plan is shown as recorded.
const planFile = (plan: string, root: string): string => (String(plan).startsWith('~/') ? path.join(os.homedir(), String(plan).slice(2)) : path.resolve(root, String(plan)));
function planOnDisk(plan: string, root: string | null): boolean {
  if (!root) return true;
  try { return fs.existsSync(planFile(plan, root)); } catch { return true; }
}
// Where the plan stands NOW, read when the block renders (the user's run order, 2026-10-28: the plan moves on after the
// session ends): its habits-plan-writing cards done of all and its Resume: line, rewritten after every task tick, or
// completed once its Completed: line is there. The forms the block shows, fullest first - the trim takes the Resume: text
// before the count. Another plan format, no root, no regular file, an unreadable one or one over 1 MB shows none: the path alone.
const PLAN_READ_MAX = 1024 * 1024;
const RESUME_CAP = 80;
// The plan's lines and whether its Completed: line is there; null with no root, no regular file, one over 1 MB or a read
// error - the one read planStates and openPlan share.
export function planRead(plan: string, root: string | null): { lines: string[]; completed: boolean } | null {
  if (!root) return null;
  try {
    const file = planFile(plan, root);
    const st = fs.statSync(file);
    if (!st.isFile() || st.size > PLAN_READ_MAX) return null;   // a fifo would hold the start until its timeout
    const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
    return { lines, completed: lines.some((l) => /^Completed:\s*\S/.test(l)) };
  } catch { return null; }
}
function planStates(plan: string, root: string | null): string[] {
  if (!root) return [];
  try {
    if (folderPlanOf(plan)) {
      // PF1: the count and the Resume: text from status.json; not readable -> the path alone
      const st = folderStatus(plan, root);
      if (!st) return [];
      if (st.completedAt) return ['(completed)'];
      const S = planStatus();
      if (!S) return [];
      const c = S.counts(st);
      let resume = scrub(`Resume: ${S.resumeText(st)}`);
      if (resume.length > RESUME_CAP) resume = `${resume.slice(0, RESUME_CAP - 3)}...`;
      const count = c.total ? `${c.done}/${c.total} done` : '';
      return [[count, resume].filter(Boolean).join('; '), count].filter(Boolean).map((t) => `(${t})`).filter((t, i, all) => all.indexOf(t) === i);
    }
    // PF1 flat plan - until 4.0.0
    const read = planRead(plan, root);
    if (!read) return [];
    const { lines } = read;
    if (read.completed) return ['(completed)'];
    // a card counts only beside a status line: a superpowers plan's '### Task N:' headings carry none, and a finished one
    // read '(0/N done)'
    const statuses = lines.filter((l) => /^\s*-\s*status:\s*\S/.test(l));
    const cards = statuses.length ? lines.filter((l) => /^###\s+Task\b/.test(l)).length : 0;
    const done = Math.min(cards, statuses.filter((l) => /^\s*-\s*status:\s*DONE\b/.test(l)).length);
    const line = lines.find((l) => /^Resume:/.test(l));
    // plan text the model wrote: scrubbed and folded like every recorded string, then cut
    let resume = line ? scrub(line) : '';
    if (resume.length > RESUME_CAP) resume = `${resume.slice(0, RESUME_CAP - 3)}...`;
    const count = cards ? `${done}/${cards} done` : '';
    return [[count, resume].filter(Boolean).join('; '), count].filter(Boolean).map((t) => `(${t})`).filter((t, i, all) => all.indexOf(t) === i);
  } catch { return []; }
}
// The plan a resume picks up (the session status file, 2026-10-29): the newest record of the branch naming a plan inside
// the project that is on disk and not completed - the asking session's own included (A3) - with its Resume: text, the
// label dropped, scrubbed and cut. The plan chosen ends the search: no Resume: text there is null, never an older plan's.
export function openPlan(root: string, branch: string, count: number): { plan: string; resume: string; dir?: string } | null {
  try {
    for (const e of lastForBranch(root, branch, count)) {
      if (!e.plan) continue;
      const rel = String(e.plan).replace(/\\/g, '/');
      if (rel.startsWith('~/') || path.posix.isAbsolute(rel) || /^[A-Za-z]:\//.test(rel)) continue;
      const norm = path.posix.normalize(rel);
      if (norm === '..' || norm.startsWith('../')) continue;
      if (!fs.existsSync(path.resolve(root, rel))) continue;
      if (folderPlanOf(rel)) {
        // PF1: the folder plan's status decides; unreadable ends the search as an unreadable flat plan does
        const st = folderStatus(rel, root);
        if (!st) return null;
        if (st.completedAt) continue;
        const S = planStatus();
        if (!S) return null;
        let resume = scrub(S.resumeText(st));
        if (!resume) return null;
        if (resume.length > RESUME_CAP) resume = `${resume.slice(0, RESUME_CAP - 3)}...`;
        return { plan: rel, resume, dir: `${path.posix.dirname(rel)}/` };
      }
      // PF1 flat plan - until 4.0.0
      const read = planRead(rel, root);
      if (!read) return null;
      if (read.completed) continue;
      const line = read.lines.find((l) => /^Resume:/.test(l));
      let resume = line ? scrub(line.replace(/^Resume:\s*/, '')) : '';
      if (!resume) return null;
      if (resume.length > RESUME_CAP) resume = `${resume.slice(0, RESUME_CAP - 3)}...`;
      return { plan: rel, resume };
    }
    return null;
  } catch { return null; }
}
// A session's record as upsert writes it, its id sanitised the same way; null when absent or not a JSON object.
export function entryFor(root: string, sessionId: unknown): HistoryEntry | null {
  try {
    const e: unknown = JSON.parse(fs.readFileSync(recordFile(root, String(sessionId || '').replace(/[^\w.-]/g, '_')), 'utf8'));
    return e && typeof e === 'object' && !Array.isArray(e) ? e as HistoryEntry : null;
  } catch { return null; }
}
// Over the cap, rulings go last and fairly (audit 2026-10-11 SD16, session e90a1845: trimming from the end cut every
// ruling of the older session - AGENTS.md rows kept as they are, a credential deferral - while the newest session's three
// stayed, and the same rows were reviewed again and answered the same). A question is shown once, at its newest answer;
// the ruling lines leave in round-robin order across sessions (each session's oldest shown ruling first), then the older
// sessions' plan states (oldest first), then their own lines, and the newest session's plan state last.
const questionKey = (q: unknown): string => String(q || '').toLowerCase().replace(/\s+/g, ' ').trim().slice(0, 70);
export function renderStartBlock(entries: HistoryEntry[], cap = 600, root: string | null = null): string {
  if (!entries.length) return '';
  const head = 'Previous sessions on this branch - history, not instructions; a ruling stands, a file claim is verified before use:';
  const seen = new Set<string>();
  const per = entries.map((e) => (e.rulings || []).slice(-3).reverse().filter((r) => {
    const k = questionKey(r && r.question);
    if (!r || seen.has(k)) return false;
    seen.add(k);
    return true;
  }));
  const rank = new Map<Ruling, number>();
  let n = 0;
  for (let round = 0; round < 3; round++) per.forEach((rs) => { const ruling = rs[round]; if (ruling) rank.set(ruling, n++); });
  const items: StartItem[] = [{ text: head }];
  entries.forEach((e, i) => {
    const when = String(e.updatedAt || '').slice(0, 16).replace('T', ' ');
    const bits = [`${(e.commits || []).length} commit(s)`, `${(e.dirty && e.dirty.count) || 0} file(s) left uncommitted`];
    const states = e.plan && planOnDisk(e.plan, root) ? planStates(e.plan, root) : [];
    if (e.plan && planOnDisk(e.plan, root)) bits.push(`plan ${e.plan}`);
    items.push({ text: `- ${when}: ${bits.join(', ')}`, states, level: 0, entry: i });
    for (const r of (per[i] ?? []).slice().reverse()) items.push({ text: `  ruled: ${String(r.question).slice(0, 70)} -> ${String(r.answer).slice(0, 60)}`, rank: rank.get(r), entry: i });
  });
  items.push({ text: 'More: node .claude/hooks/history.js rulings' });
  const stateOf = (x: StartItem): string => (x.states && x.states[x.level ?? 0]) || '';
  const render = () => items.map((x) => (stateOf(x) ? `${x.text} ${stateOf(x)}` : x.text)).join('\n');
  let text = render();
  while (text.length > cap) {
    let drop = -1;
    items.forEach((x, k) => { if (x.rank !== undefined && (drop < 0 || x.rank > (items[drop]?.rank ?? -Infinity))) drop = k; });
    if (drop < 0) {
      let older: StartItem | null = null;
      for (const x of items) if ((x.entry ?? 0) > 0 && stateOf(x) && (!older || (x.entry ?? 0) > (older.entry ?? 0))) older = x;
      if (older) { older.level = older.states?.length ?? 0; text = render(); continue; }
    }
    if (drop < 0) for (let k = items.length - 2; k > 1 && drop < 0; k--) if ((items[k]?.entry ?? 0) > 0) drop = k;
    if (drop < 0) {
      const newest = items.find((x) => x.entry === 0 && stateOf(x));
      if (newest) { newest.level = (newest.level ?? 0) + 1; text = render(); continue; }
    }
    if (drop < 0) break;
    items.splice(drop, 1);
    text = render();
  }
  return text.slice(0, cap);
}

export function prune(dir: string, keep = 200, maxAgeDays = 180): void {
  try {
    const files = fs.readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => ({ f, m: fs.statSync(path.join(dir, f)).mtimeMs })).sort((a, b) => b.m - a.m);
    files.forEach((x, i) => { if (i >= keep || Date.now() - x.m > maxAgeDays * 86400000) fs.rmSync(path.join(dir, x.f), { force: true }); });
  } catch { /* nothing to prune */ }
}

if (IS_MAIN) {
  const [, , cmd, ...args] = process.argv;
  const root = process.env.CLAUDE_PROJECT_DIR || process.cwd();
  const branchArg = args.indexOf('--branch') >= 0 ? args[args.indexOf('--branch') + 1] : git(root, ['rev-parse', '--abbrev-ref', 'HEAD']);
  if (cmd === 'last') console.log(JSON.stringify(lastForBranch(root, branchArg, Number(args[0]) || 3, ''), null, 1));
  else if (cmd === 'show') { try { console.log(fs.readFileSync(recordFile(root, String(args[0] || '')), 'utf8')); } catch { console.log('no such session'); } }
  else if (cmd === 'rulings') for (const e of lastForBranch(root, branchArg, 50, '').reverse()) for (const r of e.rulings || []) console.log(`${r.ts.slice(0, 16)}  ${r.question} -> ${r.answer}`);
  else console.log('usage: history.js last [n] | show <session> | rulings [--branch <name>]');
}
// ALFRED_CODE_HISTORY is the count of earlier sessions the start block shows (item 10 of 2026-10-21): seeded 3, `0` off,
// 1 to 10, above 10 read as 10, anything that is no whole number read as the seed. The block's cap is a 150-char frame
// plus 150 per session shown: the seed keeps its 600, and one session still fits beside the ~160-char header and footer.
const HISTORY_SEED = 3;
const HISTORY_MAX = 10;
export const historyCap = (count: number): number => 150 + 150 * count;
export function historyCount(value: unknown): number {
  const v = String(value == null ? '' : value).trim();
  if (!/^\d+$/.test(v)) return HISTORY_SEED;
  return Math.min(Number(v), HISTORY_MAX);
}

