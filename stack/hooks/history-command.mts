// history.js - the session history ENGINE (copied beside history-session.js, not wired - the docs.js
// pattern). One file per session under <data root>/state/history/, upserted at every Stop from the transcript
// bytes added since the last pass plus three git facts. What was DONE and what the user RULED - docs
// hold what is true, memory what was learned, git only what was committed. No model call, fail-open.
// The base (types, root readers, the layout binding, record paths, scrub) and the start block sit in the sibling parts
// history-base.mts and history-start.mts (the 350-line cap), copied with it as engines; this file re-exports every name.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { docsRootEnv, folderPlanOf, layout, planStatus, recordFile, scrub } from './history-base.mts';
import type { Stamp, StopPayload, ToolBlock, Tracked, TranscriptRow } from './history-base.mts';
import { lastForBranch } from './history-start.mts';

const ENTRY_FILE = fileURLToPath(new URL('./history.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && fs.existsSync(process.argv[1]) && fs.realpathSync(process.argv[1]) === fs.realpathSync(ENTRY_FILE);
// The stack's variables (D4) set on the process env before the first read; an older copy route has no loader.
try { if (layout && layout.applyVariables) layout.applyVariables(process.env.CLAUDE_PROJECT_DIR || layout.projectRootOf(process.cwd()).checkout); }
catch { /* the process env as it stands */ }
const MAX_PASS_BYTES = 8 * 1024 * 1024;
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

// Every name this file exported before the split, re-exported from the part that now holds it.
export { historyDir, scrub } from './history-base.mts';
export type { Ruling, Stamp, HistoryEntry, StopPayload } from './history-base.mts';
export { lastForBranch, planRead, openPlan, entryFor, renderStartBlock } from './history-start.mts';
