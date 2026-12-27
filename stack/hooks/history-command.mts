// history.js - the session history ENGINE (copied beside history-session.js, not wired - the docs.js
// pattern). One file per session under <data root>/state/history/, upserted at every Stop from the transcript
// bytes added since the last pass plus three git facts. What was DONE and what the user RULED - docs
// hold what is true, memory what was learned, git only what was committed. No model call, fail-open.
// Verbs: last, show, rulings, and find <words> - what the project already holds on those words (history-find.mts).
// Its parts are copied with it as engines: history-base.mts (the root readers, the layout binding, the record paths, the scrub),
// history-reads.mts (what a pass reads), history-turns.mts (what the chat said), history-start.mts and history-block.mts (the start block), history-types.mts, history-constants.mts.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { cleaned, folderPlanOf, historyDir, layout, legacyHistoryDir, planStatus, recordFile, scrub, scrubRuling } from './history-base.mts';
import { BLOCK_FRAME, BLOCK_PER_SESSION, COMMITS_KEPT, DAY_MS, DIRTY_KEPT, EDIT_TOOL, HISTORY_MAX, HISTORY_SEED, RECORDS_KEPT, RECORD_DAYS, RULINGS_KEPT, RULINGS_READ, SHELL_TOOL } from './history-constants.mts';
import { blocks, committable, git, readNewRows, stamps } from './history-reads.mts';
import type { StopPayload, ToolBlock, Tracked, TranscriptRow } from './history-types.mts';
import { lastForBranch } from './history-start.mts';
import { fitted, turnsAfter } from './history-turns.mts';

const ENTRY_FILE = fileURLToPath(new URL('./history.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && fs.existsSync(process.argv[1]) && fs.realpathSync(process.argv[1]) === fs.realpathSync(ENTRY_FILE);
// The stack's variables (D4) set on the process env before the first read; an older copy route has no loader.
try { if (layout && layout.applyVariables) layout.applyVariables(process.env.CLAUDE_PROJECT_DIR || layout.projectRootOf(process.cwd()).checkout); }
catch { /* the process env as it stands */ }
// No .gitignore of its own (the user's ruling of 2026-10-13: one file, the data root's): the data root's - or a docs
// root outside it, its own - keeps `history/` out of git, and an update removes the `*` file earlier releases wrote here.
function ensureDir(dir: string): void {
  fs.mkdirSync(dir, { recursive: true });
}
// PF1 flat plan - until 4.0.0: the plan file test an older copy route without layout.planOf keeps
const PLAN_FILE = /(^|\/)plans\/[^/]+\.md$/;
// The plan is kept as the start block shows it: project-relative inside the project, `~/` under the home directory -
// an absolute path spent the 600-character block on a home folder's name (audit 2026-10-08 row 44).
function planPath(fp: unknown, root: string | null | undefined): string {
  const abs = path.resolve(root || '.', String(fp));
  const rel = root ? path.relative(root, abs) : '';
  const posix = (p: string): string => p.split(path.sep).join('/');
  const climbsOut = (p: string): boolean => p === '..' || p.startsWith(`..${path.sep}`);
  if (rel && !climbsOut(rel) && !path.isAbsolute(rel)) return posix(rel);
  const home = os.homedir();
  const fromHome = home ? path.relative(home, abs) : '';
  if (fromHome && !climbsOut(fromHome) && !path.isAbsolute(fromHome)) return `~/${posix(fromHome)}`;
  return posix(abs);
}
function digest(rows: (TranscriptRow | null)[], entry: Tracked, root: string): void {
  for (const r of rows) {
    const answers = r && r.toolUseResult && r.toolUseResult.answers;
    if (answers && typeof answers === 'object') {
      for (const [q, a] of Object.entries(answers)) entry.rulings.push(scrubRuling({ ts: (r && r.timestamp) || '', question: q, answer: String(a) }));
    }
    const content: unknown = r && r.message && r.message.content;
    if (!Array.isArray(content)) continue;
    for (const b of content as (ToolBlock | null)[]) {
      const fp = b && b.type === 'tool_use' && EDIT_TOOL.test(String(b.name)) && b.input && b.input.file_path;
      if (fp && layout && layout.planOf) {
        // PF1: a plan's Markdown, folder or flat; a status.json or any other file in the folder is not the plan
        const p = layout.planOf(String(fp));
        if (p && (p.shape === 'flat' || folderPlanOf(fp))) entry.plan = planPath(fp, root);
      }
      // PF1 flat plan - until 4.0.0: with no layout.planOf, the pre-3.12 test
      else if (fp && PLAN_FILE.test(String(fp).split(path.sep).join('/'))) entry.plan = planPath(fp, root);
      // PF1: a call of the writer script names its plan - resume or a writing verb; a read-only look (show, check) is no
      // work on it, and list and check --all name none
      const cmd = b && b.type === 'tool_use' && SHELL_TOOL.test(String(b.name)) && b.input && b.input.command;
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
  if (entry.rulings.length > RULINGS_KEPT) entry.rulings = entry.rulings.slice(-RULINGS_KEPT);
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
    // Chat words stay out of git: a record git could commit holds none, one saved earlier included.
    const open = committable(path.dirname(file), [path.basename(file)]);
    // Git cannot say: a record that holds turns stays as it is and the next Stop asks again; no new one is saved.
    if (open === null && (entry.turns || entry.transcript)) return entry;
    if (open && !open.size) {
      entry.turns = turnsAfter(entry.turns || [], rows);
      if (payload.transcript_path) entry.transcript = String(payload.transcript_path);
    } else { delete entry.turns; delete entry.transcript; }
    entry.offset = next;
    entry.branch = git(root, ['rev-parse', '--abbrev-ref', 'HEAD']) || entry.branch;
    entry.headSha = git(root, ['rev-parse', 'HEAD']);
    entry.commits = entry.startSha && entry.headSha && entry.startSha !== entry.headSha
      ? git(root, ['log', '--format=%h %s', '-n', String(COMMITS_KEPT), `${entry.startSha}..HEAD`]).split('\n').filter(Boolean) : [];
    const dirty = git(root, ['status', '--porcelain']).split('\n').filter(Boolean).map((l) => l.slice(3));
    entry.dirty = { count: dirty.length, files: dirty.slice(0, DIRTY_KEPT) };
    entry.stamps = stamps(root);
    entry.blocks = blocks(root, session);
    entry.updatedAt = new Date().toISOString();
    // Kept turns and rulings are masked on every save, so a record an earlier version wrote is clean after this one.
    entry = fitted(cleaned(entry), Buffer.byteLength);
    writeRecord(file, entry);
    return entry;
  } catch { return null; }
}
// A record is written whole or not at all, and is the owner's alone to read; `times` keeps an older record's age.
function writeRecord(file: string, entry: Tracked, times?: fs.Stats): void {
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(entry, null, 1), { mode: 0o600 });
    if (times) fs.utimesSync(tmp, times.atime, times.mtime);
    fs.renameSync(tmp, file);
  } catch (error) { fs.rmSync(tmp, { force: true }); throw error; }
}
// Where a record folder is no longer kept out of git, the chat words leave every record in it, older ones included.
export function dropWords(root: string): void {
  for (const dir of new Set([historyDir(root), legacyHistoryDir(root)])) {
    let holding: { file: string, entry: Tracked }[] = [];
    try {
      holding = fs.readdirSync(dir).filter((f) => f.endsWith('.json')).flatMap((f) => {
        const file = path.join(dir, f);
        try {
          const entry = JSON.parse(fs.readFileSync(file, 'utf8')) as Tracked | null;
          return entry && (entry.turns || entry.transcript) ? [{ file, entry }] : [];
        } catch { return []; }
      });
    } catch { continue; }
    const open = committable(dir, holding.map(({ file }) => path.basename(file)));
    for (const { file, entry } of holding) {
      if (!open?.has(path.basename(file))) continue;
      delete entry.turns;
      delete entry.transcript;
      try { writeRecord(file, entry, fs.statSync(file)); } catch { /* the next start asks again */ }
    }
  }
}
export function prune(dir: string, keep = RECORDS_KEPT, maxAgeDays = RECORD_DAYS): void {
  try {
    const files = fs.readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => ({ f, m: fs.statSync(path.join(dir, f)).mtimeMs })).sort((a, b) => b.m - a.m);
    files.forEach((x, i) => { if (i >= keep || Date.now() - x.m > maxAgeDays * DAY_MS) fs.rmSync(path.join(dir, x.f), { force: true }); });
  } catch { /* nothing to prune */ }
}
if (IS_MAIN) {
  const [, , cmd, ...args] = process.argv;
  const root = process.env.CLAUDE_PROJECT_DIR || process.cwd();
  // `find` reads no branch, and its one git call is its own.
  const branchArg = cmd === 'find' ? '' : args.indexOf('--branch') >= 0 ? args[args.indexOf('--branch') + 1] : git(root, ['rev-parse', '--abbrev-ref', 'HEAD']);
  // What was said is for `show` and `find`; `last` prints the work.
  if (cmd === 'last') console.log(JSON.stringify(lastForBranch(root, branchArg, Number(args[0]) || 3, '').map(({ turns: _turns, transcript: _transcript, ...work }) => work), null, 1));
  else if (cmd === 'show') {
    try {
      const text = fs.readFileSync(recordFile(root, String(args[0] || '')), 'utf8');
      try { console.log(JSON.stringify(cleaned(JSON.parse(text) as Tracked), null, 1)); }
      catch { console.log('the record cannot be read'); }
    } catch { console.log('no such session'); }
  }
  else if (cmd === 'rulings') for (const e of lastForBranch(root, branchArg, RULINGS_READ, '').reverse()) for (const r of e.rulings || []) console.log(`${r.ts.slice(0, 16)}  ${r.question} -> ${r.answer}`);
  else if (cmd === 'find' && args.length) {
    // Loaded here alone: no hook start pays for the search. Run from a subfolder, it still searches the project.
    const project = process.env.CLAUDE_PROJECT_DIR || (layout ? layout.projectRootOf(root).checkout : root);
    import('./history-find.mts').then((F) => F.find(project, args)).then((lines) => console.log(lines.join('\n')))
      .catch((error: unknown) => { console.log(`find failed: ${scrub(error instanceof Error ? error.message : error)}`); process.exitCode = 1; });
  }
  else console.log('usage: history.js last [n] | show <session> | rulings [--branch <name>] | find <words...>');
}
export const historyCap = (count: number): number => BLOCK_FRAME + BLOCK_PER_SESSION * count;
export function historyCount(value: unknown): number {
  const v = String(value == null ? '' : value).trim();
  if (!/^\d+$/.test(v)) return HISTORY_SEED;
  return Math.min(Number(v), HISTORY_MAX);
}

// Handed on for the hook, the status file and the tests, which read the engine through this file.
export { historyDir } from './history-base.mts';
export type { HistoryEntry, Ruling } from './history-types.mts';
export { entryFor, lastForBranch, openPlan, renderStartBlock, withSearchLine } from './history-start.mts';
