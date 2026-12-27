// docs-session-record.mts - what the hook records and says: the write and run records of each actor, the ledger rows, the orientation block and the entry push.
// A part of docs-session-command.mts.
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import os from 'os';
import path from 'path';
import { docsSessionState } from './docs-session-state.mts';
import type { HookInput, Docs, Layout, RunSpan, ShellReader, ToolInput } from './docs-session-types.mts';
import { layout } from './docs-session-base.mts';
import { BACKGROUND_COMMAND, READ, RUN_SLACK_MS, RUN_TIMEOUT_DEFAULT_MS, RUN_TIMEOUT_ENV, RUN_TIMEOUT_MAX_MS, RUNS_KEPT, SYSTEM_BIN } from './docs-session-constants.mts';
import { actorKey, claimKey, docsOff, docsRootEnv, gitSafe, loadAgent, rootKey, saveState, statePath, tmpEntries, toPosix } from './docs-session-store.mts';
import { durableOf } from './docs-session-domains.mts';
import { isUnknown } from './docs-session-targets.mts';
export function entryOf(input: HookInput, root: string, docs: Docs): { claim: string, text: string } | null {
  const claim = statePath(input.session_id).replace(/\.json$/, `-e-${claimKey(input)}.json`);
  if (fs.existsSync(claim)) return null;
  let text = '';
  for (let cap = 4096; cap >= 0; cap -= 200) { text = orientation(root, docs, cap).join('\n'); if (docsSessionState.PATH_LINE.length + 1 + text.length <= 5000) break; }
  return { claim, text };
}
export const claimed = () => { try { fs.writeFileSync((docsSessionState.ENTRY as { claim: string }).claim, '', { flag: 'wx' }); return true; } catch (e) { return (e as NodeJS.ErrnoException).code !== 'EEXIST'; } };
export const entryTail = () => { if (docsSessionState.ENTRY && !docsSessionState.WROTE && claimed()) emit('PreToolUse', `${docsSessionState.PATH_LINE}\n${docsSessionState.ENTRY.text}`); };
// A write, attributed to the actor that made it. Banked only where the call is allowed to PROCEED (see preToolUse):
// a write this hook denies never lands, and crediting it would let a neighbour's change read as this seat's work.
const WROTE_CAP = 500;
export function recordWrite(root: string, input: HookInput, wrote: string[]) {
  if (docsOff('ask')) return; // the switch turns the part off, record included
  if (docsSessionState.HOME) wrote = wrote.map((p) => (isUnknown(p) ? p : toPosix(path.relative((layout as Layout).realpathOrSelf((docsSessionState.HOME as string)), path.resolve(root, p)))));
  root = docsSessionState.HOME || root;
  const key = actorKey(input);
  const a = loadAgent(input.session_id, key);
  const had = (a.wrote || []).length;
  const union = [...new Set([...(a.wrote || []), ...wrote])];
  if (union.length === had && a.root === rootKey(root)) return;
  a.root = rootKey(root);
  // Past the cap an actor keeps its first WROTE_CAP paths and later ones are dropped, so a busy seat goes SILENT
  // rather than answering for files it never wrote. Right direction, invisible without this row.
  if (union.length > WROTE_CAP && had < WROTE_CAP) log(root, input, { event: 'wrote-cap', actor: key, cap: WROTE_CAP, dropped: union.length - WROTE_CAP });
  a.wrote = union.slice(0, WROTE_CAP);
  saveState(input.session_id, a, key);
}
// When the actor first ran a shell command that may WRITE files no parser can name (a build, a generator, a script). The
// Stop ask's 'no actor claimed' bucket - how a script's output is asked about - counts only when the main session ran
// such a command (the 2026-10-17 usage audit: a session that only read was asked about another session's uncommitted
// diff, which no claim of that session named). A read is every step one of READ_STEP.
const READ_STEP = /^(?:git\s+(?:(?:-C|-c)\s+(?:"[^"]*"|'[^']*'|[^\s"']\S*)\s+|--no-pager\s+)*(?:status|diff|log|show|branch|rev-parse|ls-files|ls-tree|grep|blame|remote|fetch|describe|tag\s+(?:-l|--list|--contains|--points-at)|config\s+--get|check-ignore|merge-base|rev-list|shortlog|cat-file|for-each-ref|stash\s+list|worktree\s+list)\b|(?:ls|cat|head|tail|grep|egrep|fgrep|rg|wc|echo|printf|pwd|which|type|test|\[|\[\[|stat|file|uniq|cut|tr|date|jq|diff|cmp|du|df|tree|true|false|sleep|cd|pushd|popd|basename|dirname|realpath|readlink|whoami|uname|env|printenv)\b|sort\b(?![^|;&]*(?:\s-[a-zA-Z]*o|\s--output\b))|gh\b(?![^|;&]*(?:\b(?:checkout|clone|download|sync|install)\b|\s-o\b|\s--output\b))|sed\s+-n\b|awk\b(?![^|;&]*>)|find\b(?![^|;&]*(?:-delete|-exec|-ok))|node\s+\S*docs\.js\s+(?:show|status|stale|lint|find)\b)/;
// The command as the shell reads its steps: comments and heredoc bodies blanked, and what `hide` names masked inside a quoted
// span, so the `|` of a grep pattern or the `&` of a URL is no shell syntax. A span that runs a command itself (`$(`, a
// backtick) stays as written; with no reader, or one that throws, the whole command does.
function maskQuoted(command: string, hide: RegExp): string {
  const reader = docsSessionState.shellReader;
  if (!reader) return command;
  try {
    const text = reader.blankHeredocs(reader.blankComments(command));
    let out = '';
    let at = 0;
    for (const [from, to] of reader.quotedSpans(text)) {
      if (from < at) continue;
      const span = text.slice(from, to);
      out += text.slice(at, from) + (/\$\(|`/.test(span) ? span : span.replace(hide, '_'));
      at = to;
    }
    return out + text.slice(at);
  } catch { return command; }
}
const QUOTED_SEPARATOR = /[|;&\n]/g;
const QUOTED_TEXT = /[^\n]/g;
// A shell handed its command as text: what stands in its quotes is run, so nothing is masked.
const SHELL_TAKES_TEXT = /\b(?:(?:ba|z|da)?sh|pwsh|powershell|cmd|eval)\b/i;
const inBackground = (command: string): boolean => BACKGROUND_COMMAND.test(SHELL_TAKES_TEXT.test(command) ? command : maskQuoted(command, QUOTED_TEXT));
// The longest a foreground call runs: Claude Code's default and cap, each raised by the variable that sets it when that is a
// positive number (a larger limit than ours only lengthens the span, the safe way). A call past its timeout, or one the user
// sends to the background with Ctrl+B, goes on after the span ends - the sticky `sawBackground` mark of the actor covers it.
const limit = (floor: number, name: string): number => { const v = Number(process.env[name]); return Number.isFinite(v) && v > 0 ? Math.max(floor, v) : floor; };
// The span of one run: it starts when the call does and ends with the call's timeout (the default when the call names
// none or an unusable one, the cap past it) plus a slack. A run that outlives its call - a background call, a Monitor, a
// job - has no end (null): it lasts to the Stop.
export function runSpan(input: HookInput, now: number): RunSpan {
  const args = input.tool_input || {};
  const command = typeof args.command === 'string' ? args.command : '';
  if (args.run_in_background === true || input.tool_name === 'Monitor' || inBackground(command)) return { at: now, until: null };
  const asked = args.timeout;
  const timeout = typeof asked === 'number' && Number.isFinite(asked) && asked >= 0 ? Math.min(asked, limit(RUN_TIMEOUT_MAX_MS, RUN_TIMEOUT_ENV.max)) : limit(RUN_TIMEOUT_DEFAULT_MS, RUN_TIMEOUT_ENV.default);
  return { at: now, until: now + timeout + RUN_SLACK_MS };
}
const isSpan = (v: unknown): v is RunSpan => { const s = v as { at?: unknown, until?: unknown } | null; return typeof v === 'object' && s !== null && typeof s.at === 'number' && Number.isFinite(s.at) && (s.until === null || (typeof s.until === 'number' && Number.isFinite(s.until))); };
// Whether a file's change falls inside a run of this session. State with no readable span (an older record, or one
// that is garbage), a mtime that cannot be read and an actor that saw background work keep the old rule, `ran` alone:
// the doubt stays a claim. Known miss, plan-inherent: a write that keeps an old mtime (`tar x`, `unzip`, `cp -p`,
// `rsync -a`) falls before every span and reads as unclaimed. A span starts a slack early, for a coarse file clock.
export function claimedBySpan(runs: RunSpan[] | undefined, ran: number | undefined, mtimeMs: number, stopAt: number, sawBackground = false): boolean {
  const spans = Array.isArray(runs) ? runs.filter(isSpan) : [];
  if (sawBackground || !spans.length || !Number.isFinite(mtimeMs)) return Boolean(ran);
  return spans.some((s) => s.at - RUN_SLACK_MS <= mtimeMs && mtimeMs <= (s.until ?? stopAt));
}
// The run list after a new span: one open span stands for every later one (it reaches to the Stop), and past the cap the
// oldest CLOSED spans go first - an open span is never dropped.
function addSpan(kept: RunSpan[], span: RunSpan): RunSpan[] {
  const all = [...kept, span];
  const firstOpen = all.findIndex((s) => s.until === null);
  const list = all.filter((s, i) => s.until !== null || i === firstOpen);
  let drop = list.length - RUNS_KEPT;
  return drop > 0 ? list.filter((s) => s.until === null || drop-- <= 0) : list;
}
// What a Stop tells the actor's run record. (1) Background work out at the Stop marks the actor for good: its spans no longer
// bound the claim (claimedBySpan). (2) A foreground span lasts at least to the Stop of the turn it ran in: a call that
// reached its timeout, or that Ctrl+B sent to the background, keeps writing until the model waits on it and ends the turn.
// Only spans opened since the previous Stop are lengthened; an earlier turn's span stays as it was. Ceiling, accepted: a
// moved run still writing after its own turn's Stop, on a client whose Stop payload has no `background_tasks`, reads as
// unclaimed. No transcript is read and no hook row is added for it.
export function noteStop(session: string | undefined, key: string, stopAt: number, background: boolean) {
  const a = loadAgent(session, key);
  const hasRuns = Array.isArray(a.runs) && a.runs.length > 0;
  if (!hasRuns && !(background && !a.sawBackground)) return;
  if (background) a.sawBackground = true;
  if (hasRuns) {
    const since = typeof a.turnEnd === 'number' && Number.isFinite(a.turnEnd) ? a.turnEnd : 0;
    a.runs = (a.runs as RunSpan[]).map((s) => (isSpan(s) && s.until !== null && s.at >= since && s.until < stopAt ? { at: s.at, until: stopAt } : s));
    a.turnEnd = stopAt;
  }
  saveState(session, a, key);
}
// A step that runs another command through `env` is that command's: `env node gen.mjs` is a run, a bare `env` a read.
const unEnv = (x: string): string => { const m = /^env\b(?:\s+(?:-\S+|[A-Za-z_]\w*=\S*))*\s+(?![A-Za-z_]\w*=)(\S.*)$/.exec(x); return m && m[1] ? m[1] : x; };
// A redirect into a file, read with the quoted text masked; one into /dev/null, PowerShell's `$null` or another stream writes none.
const FILE_REDIRECT = /(?:^|[;|\s])\d?>>?(?!>|\s*(?:\/dev\/null\b|\$null\b|&))/;
export function recordRun(input: HookInput, command: string | undefined) {
  if (docsOff('ask') || !command) return;
  const steps = maskQuoted(String(command), QUOTED_SEPARATOR).split(/\|\||&&|[;|\n]/).map((x) => x.trim().replace(/^(?:[A-Za-z_]\w*=\S*\s+)+/, '').replace(SYSTEM_BIN, '')).filter(Boolean);
  if (steps.every((x) => READ_STEP.test(unEnv(x))) && !FILE_REDIRECT.test(maskQuoted(String(command), QUOTED_TEXT))) return;
  const key = actorKey(input);
  const a = loadAgent(input.session_id, key);
  const now = Date.now();
  // A state an older release wrote holds `ran` and no span: the run it names stays open to the Stop, as it was claimed before.
  let kept: RunSpan[] = Array.isArray(a.runs) ? a.runs.filter(isSpan) : [];
  if (!kept.length && typeof a.ran === 'number' && a.ran > 0) kept = [{ at: a.ran, until: null }];
  const span = runSpan(input, now);
  a.runs = addSpan(kept, span);
  if (span.until === null) a.sawBackground = true;
  if (!a.ran) a.ran = now;
  saveState(input.session_id, a, key);
}
// The files a `git stash` in this command moves into or out of the working tree, read BEFORE it runs: a push takes the
// tree's changes (its pathspec, untracked files with -u / -a), a pop or apply brings the named entry's. No
// parser names them as targets, so a sibling session's stash push read as this session's change at its Stop - 'you
// changed <file>' for a file it never touched (audit 2026-10-20 C25, 5e550075) - and a stash this session
// applied read as its own authoring (5e550011). Moved is not authored: recorded apart from `wrote`, it claims the file for
// its session against the others and is never asked about itself. 1.5s per git call; a failure records nothing.
const STASH_MESSAGE = /^(?:-[a-z]*m|--message)$/;
function pushPaths(words: string[]): string[] {
  const at = words.indexOf('--');
  return at >= 0 ? words.slice(at + 1) : words.filter((w, i) => !w.startsWith('-') && !STASH_MESSAGE.test(words[i - 1] || ''));
}
function gitLines(dir: string, args: string[]): string[] {
  try {
    return execFileSync(...gitSafe(['-c', 'core.quotePath=false', ...args], { cwd: dir, timeout: 1500, stdio: ['ignore', 'pipe', 'ignore'] }))
      .toString('utf8').split('\n').filter(Boolean);
  } catch { return []; }
}
export function stashMoves(command: string, base: string, root: string): string[] {
  if (!docsSessionState.shellReader || !/\bstash\b/.test(command)) return [];
  const out = new Set<string>();
  let calls: ReturnType<ShellReader['gitCalls']> = [];
  try { calls = docsSessionState.shellReader.gitCalls(command); } catch { return []; }
  for (const g of calls) {
    if (g.sub !== 'stash') continue;
    const dir = g.dirs && g.dirs.length ? path.resolve(base, ...g.dirs) : base;
    const argv: string[] = g.argv || [];
    const verb = argv[0] && !argv[0].startsWith('-') ? argv[0] : 'push';
    const rest = verb === argv[0] ? argv.slice(1) : argv;
    let files: string[] = [];
    if (verb === 'pop' || verb === 'apply') {
      const ref = rest.find((w) => !w.startsWith('-')) || 'stash@{0}';
      files = gitLines(dir, ['stash', 'show', '--name-only', '--include-untracked', '--relative', ref]);
      if (!files.length) files = gitLines(dir, ['stash', 'show', '--name-only', '--relative', ref]);
    } else if (verb === 'push' || verb === 'save') {
      const spec = verb === 'push' ? pushPaths(rest) : [];
      files = gitLines(dir, ['diff', '--name-only', '--relative', 'HEAD', '--', ...spec]);
      if (rest.some((w) => /^(?:-u|--include-untracked|-a|--all)$/.test(w))) for (const f of gitLines(dir, ['ls-files', '--others', '--exclude-standard', '--', ...spec])) files.push(f);
    }
    for (const f of files) out.add(toPosix(path.relative(root, path.resolve(dir, f))));
  }
  return [...out].filter((p) => p && !p.startsWith('..'));
}
// The files a `git checkout`, `switch` or `rebase` onto a commit rewrites, read BEFORE it runs, like a stash's: another
// session's branch change was asked about as this session's own work. Only a word that resolves to a commit counts, and a
// checkout or switch takes exactly one, so `checkout <ref> <file>` and a `--` pathspec stay writes. A pull, merge or
// reset is left as it was. A failed git call records nothing, so the change is still asked about.
const BRANCH_MOVES = new Set(['checkout', 'switch', 'rebase']);
const NEW_BRANCH_FLAG = /^(?:-b|-B|-c|-C|--orphan|--create|--force-create)$/;
export function branchMoves(command: string, base: string, root: string): string[] {
  if (!docsSessionState.shellReader || !/\b(?:checkout|switch|rebase)\b/.test(command)) return [];
  let calls: ReturnType<ShellReader['gitCalls']> = [];
  try { calls = docsSessionState.shellReader.gitCalls(command); } catch { return []; }
  const out = new Set<string>();
  for (const g of calls) {
    const argv: string[] = g.argv || [];
    if (!g.sub || !BRANCH_MOVES.has(g.sub) || argv.includes('--')) continue;
    const dir = g.dirs && g.dirs.length ? path.resolve(base, ...g.dirs) : base;
    const words = argv.filter((w, i) => !w.startsWith('-') && !NEW_BRANCH_FLAG.test(argv[i - 1] || ''));
    if (g.sub !== 'rebase' && words.length !== 1) continue;
    for (const word of words) {
      if (!gitLines(dir, ['rev-parse', '--verify', '--quiet', `${word}^{commit}`]).length) continue;
      for (const f of gitLines(dir, ['diff', '--name-only', '--relative', 'HEAD', word, '--'])) out.add(toPosix(path.relative(root, path.resolve(dir, f))));
    }
  }
  return [...out].filter((p) => p && !p.startsWith('..'));
}
export function recordMoved(root: string, input: HookInput, moved: string[]) {
  if (docsOff('ask') || !moved.length) return;
  const key = actorKey(input);
  const a = loadAgent(input.session_id, key);
  a.root = rootKey(root);
  a.moved = [...new Set([...(a.moved || []), ...moved])].slice(0, WROTE_CAP);
  saveState(input.session_id, a, key);
}
// Every path the OTHER actors of this session recorded, written or moved. READ only: writing here would race preToolUse, and a file
// that cannot be read simply leaves its paths unclaimed, which is the safe direction.
export function otherActorWrites(session: string | undefined, exceptKey: string, entries: string[] = tmpEntries()): Set<string> {
  const prefix = `docs-session-${String(session || 'none').replace(/[^\w-]/g, '')}--`;
  const out: Set<string> = new Set();
  for (const f of entries) {
    if (!f.startsWith(prefix) || !f.endsWith('.json') || f === `${prefix}${exceptKey}.json`) continue;
    try { const v = JSON.parse(fs.readFileSync(path.join(os.tmpdir(), f), 'utf8')); for (const p of [...(v.wrote || []), ...(v.moved || [])]) out.add(p); } catch {}
  }
  return out;
}
// The paths a session rooted at a folder ABOVE this checkout recorded under it (`<sub>/...`), spelled from the checkout:
// such a session's edit here was asked about as this session's own (2026-11-17, two recorded sessions on a workspace
// folder holding several checkouts). `caseFold` is the root key's - folded on win32.
export function pathsUnder(paths: string[], sub: string, caseFold: boolean): string[] {
  const prefix = `${sub}/`;
  return paths.filter((p) => (caseFold ? String(p).toLowerCase() : String(p)).startsWith(prefix)).map((p) => String(p).slice(prefix.length));
}
// Every path an actor of ANOTHER session recorded on this same checkout - under it, from a folder above (pathsUnder), or in
// a project below it, a package of a monorepo with its own install, whose paths take that folder's name in front -
// since `since` (the snapshot's epoch seconds).
// Two sessions on one project - a second terminal, a parallel run - each saw the other's edits as a change no actor of
// their own claimed, so a read-only session was asked about a migration the other session wrote (2026-10-16, an aspnet
// project on 2.5.0). A state file last written before the snapshot, or one with no `root` (written before this record),
// claims nothing: an unread claim leaves the change the session's, the safe direction. READ only, like the seats' read.
export function otherSessionWrites(session: string | undefined, root: string, since: number, entries: string[] = tmpEntries()): Set<string> {
  const own = `docs-session-${String(session || 'none').replace(/[^\w-]/g, '')}--`;
  const key = rootKey(root);
  const out: Set<string> = new Set();
  if (!Number.isFinite(since)) return out;
  for (const f of entries) {
    if (!f.startsWith('docs-session-') || !f.includes('--') || !f.endsWith('.json') || f.startsWith(own)) continue;
    try {
      const file = path.join(os.tmpdir(), f);
      if (fs.statSync(file).mtimeMs / 1000 < since) continue;
      const v = JSON.parse(fs.readFileSync(file, 'utf8'));
      const claimedPaths = [...(v.wrote || []), ...(v.moved || [])];
      if (v.root === key) for (const p of claimedPaths) out.add(p);
      else if (typeof v.root === 'string' && key.startsWith(`${v.root}/`)) {
        for (const p of pathsUnder(claimedPaths, key.slice(v.root.length + 1), process.platform === 'win32')) out.add(p);
      } else if (typeof v.root === 'string' && v.root.startsWith(`${key}/`)) {
        for (const p of claimedPaths) out.add(`${v.root.slice(key.length + 1)}/${p}`);
      }
    } catch {}
  }
  return out;
}
export const emit = (event: string, text: string) => {
  const body = event === 'SessionStart' && docsSessionState.startNote ? `${text}\n\n${docsSessionState.startNote}` : text;
  if (event === 'SessionStart') docsSessionState.startNote = '';
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: event, additionalContext: body } }));
};
// A filesystem server's five write tools, the names guard-config-protection.js and guard-cross-project-write.js take
// (audit 2026-11-03 SYS-02; append_file and copy_file, batch 74): each writes a file in `tool_input.path` (a move or a copy:
// `source` to `destination`), so it is read as the Write, MultiEdit or shell move or copy it stands for, and every gate of this hook
// judges it as it judges those (B2-S1). An append is the MultiEdit that adds `content` to the text the file holds now, a
// Write where the file is absent or cannot be read; a copy is a `cp`, so the gate counts no removal.
const FS_WRITE = /^mcp__.+__(?:write_file|edit_file|move_file|append_file|copy_file)$/;
const APPEND_READ_MAX = 4 * 1024 * 1024;
const shellQuoted = (word: string): string => `'${word.replace(/'/g, `'\\''`)}'`;
export function asFileTool(input: HookInput): HookInput {
  const name = input && input.tool_name;
  if (typeof name !== 'string' || !FS_WRITE.test(name)) return input;
  const args = input.tool_input || {};
  const as = (toolName: string, toolInput: ToolInput): HookInput => ({ ...input, mcpTool: name, tool_name: toolName, tool_input: toolInput });
  if (name.endsWith('__write_file')) return as('Write', { file_path: args.path, content: args.content });
  if (name.endsWith('__edit_file')) {
    // A dry run previews the diff and writes nothing.
    if (args.dryRun === true) return input;
    const edits = Array.isArray(args.edits) ? args.edits : [];
    return as('MultiEdit', { file_path: args.path, edits: edits.map((e) => ({ old_string: e && e.oldText, new_string: e && e.newText })) });
  }
  if (name.endsWith('__append_file')) {
    if (typeof args.path !== 'string' || !args.path || typeof args.content !== 'string') return input;
    let current: string | null = null;
    // a relative path is the server's to resolve; read here against the payload's cwd, else the process's. A file past
    // the cap is not read (the hook's budget is 10s) and judged as the Write it falls back to: every gate keys on the path.
    try {
      const at = path.resolve(typeof input.cwd === 'string' && input.cwd ? input.cwd : process.cwd(), args.path);
      current = fs.statSync(at).size > APPEND_READ_MAX ? null : fs.readFileSync(at, 'utf8');
    } catch { current = null; }
    return current === null ? as('Write', { file_path: args.path, content: args.content })
      : as('MultiEdit', { file_path: args.path, edits: [{ old_string: current, new_string: current + args.content }] });
  }
  if (typeof args.source !== 'string' || typeof args.destination !== 'string') return input;
  return as('Bash', { command: `${name.endsWith('__copy_file') ? 'cp' : 'mv'} -- ${shellQuoted(args.source)} ${shellQuoted(args.destination)}` });
}
// One log file holds every session's rows, and two sessions interleave in it, so each row carries the id that
// tells them apart. It lives beside hook-blocks/ and tools-usage/ in the data root's statistics/ (2.8.0, layout.mts) -
// every ledger in this stack does, never committed; before 2.8.0, under the docs root, which is still read.
export const planDirsOf = (root: string): string[] => (layout ? layout.planDirs(root) : [path.resolve(root, docsRootEnv(), 'plans')]);
export const docsLogFile = (root: string): string => (layout ? layout.statsPath(root, ['docs-log.jsonl']) : path.join(path.resolve(root, docsRootEnv()), 'docs-log.jsonl'));
export const log = (root: string, input: HookInput, row: Record<string, unknown>) => {
  try {
    const file = docsLogFile(docsSessionState.HOME || root);
    if (docsSessionState.MEMBER_REL) row = { member: docsSessionState.MEMBER_REL, ...row };
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.appendFileSync(file, `${JSON.stringify({ at: new Date().toISOString(), session: input.session_id || '', ...row })}\n`);
  } catch {}
};
// R5 (release 3): each linked ancestor whose docs root holds a domain, nearest first, named read-only - main session
// only, a seat works from its brief. The areas follow docs.js domains()'s rule, read here: that module is bound to
// this project's own docs root.
export function workspaceDocsLines(input: HookInput, root: string, docs: Docs): string[] {
  if (input.agent_id || !layout || typeof layout.ancestorPrefsDirs !== 'function') return [];
  let dirs = [];
  try { dirs = layout.ancestorPrefsDirs(root); } catch { return []; }
  const reserved = docs.RESERVED_DOMAIN_NAMES || new Set();
  const out = [];
  for (const { dir, role } of dirs) {
    const docsRoot = path.dirname(dir);
    let areas: string[] = [];
    try {
      areas = fs.readdirSync(docsRoot, { withFileTypes: true })
        .filter((e) => e.isDirectory() && !e.name.startsWith('.') && !reserved.has(e.name))
        .map((e) => e.name)
        .filter((n) => n === 'architecture' || fs.existsSync(path.join(docsRoot, n, 'watch.json')))
        .sort();
    } catch { /* no docs root there */ }
    if (areas.length) out.push(`Workspace ${role || 'root'} docs (read-only): ${docsRoot} - ${areas.join(', ')}`);
  }
  return out;
}
export function orientation(root: string, docs: Docs, cap: number = 4096): string[] {
  let block = '';
  try { block = fs.readFileSync(docs.BLOCK_FILE, 'utf8').trim(); } catch {}
  // A copy of the footer below pasted into the file is dropped, not pushed twice (docs-constants.mts HOOK_FOOTER; an older engine
  // beside this hook has none, and the block goes out as written).
  if (docs.HOOK_FOOTER) block = block.split('\n').filter((l) => !docs.HOOK_FOOTER.test(l)).join('\n').trim();
  // The 4KB cap is enforced here, not only reported by lint: an 11,901-byte file pushed the block past the harness's
  // 10,000-character context cap, which swaps it for a path and a preview - the where / show lines at its end were
  // lost (audit 2026-10-08).
  const BLOCK_CAP = cap;
  if (block.length > BLOCK_CAP) block = `${block.slice(0, BLOCK_CAP)}\n... (${path.basename(docs.BLOCK_FILE)} continues past its 4KB cap - \`${READ} lint\` names the overrun; read the rest by section)`;
  // The orientation block stays the map's own file (BLOCK_FILE, at the map's home), read as before - a domain gets no per-domain twin.
  // The one line below is the part that used to name architecture/ as if it were the only docs folder; a
  // project whose docs are preferences/ and awareness/ (no architecture/ at all) is named correctly here.
  let doms: string[] = [];
  try { doms = durableOf(docs); } catch {}
  const rootRel = path.relative(root, docs.DOCS_ROOT).split(path.sep).join('/');
  // The first-look scan's file: read from manifests, never captured - pushed, but with the warning beside it. An
  // older engine copy beside this hook has no orientationState, and reads as not provisional.
  let provisional = false;
  try { provisional = typeof docs.orientationState === 'function' && docs.orientationState() === 'provisional'; } catch {}
  return [
    'How this project is documented - read this before deciding how to implement anything.',
    ...(block ? ['', block] : []),
    ...(provisional ? ['', 'This orientation is PROVISIONAL - a first-look scan of the manifests, not a capture: treat it as stale, verify a row against the code before relying on it; the architecture capture replaces it.'] : []),
    '',
    `The docs live under \`${rootRel}/\` (${doms.join(', ')}). Read them by section, not whole files:`,
    `\`${READ} where <path>\` names the sections covering a file; \`${READ} show <file>#<id>\` prints one.`,
    'For a specific symbol the CODE wins; the docs give the decisions, the conventions and the reasons.',
  ];
}
