// docs-session-seats.mts - the ask of a finished seat: its hand-back and stop routes, the write block, and the readers of a call's write targets.
// A part of docs-session-command.mts: blockWrite and subagentStop carry the guard-ask markers of tests/guard-ask-sweep.test.mts and the route site of tests/guard-classes.test.mts.
import fs from 'node:fs';
import path from 'path';
import { docsSessionState } from './docs-session-state.mts';
import type { HookInput, AgentState, Prelude, Docs, Hit } from './docs-session-types.mts';
import { layout } from './docs-session-base.mts';
import { createRequire } from 'node:module';
import { ASK_SECTIONS, INLINE_FLAG, UNKNOWN_INTERPRETER_WRITE, UNKNOWN_SOURCE_WRITE } from './docs-session-constants.mts';
import { agentKey, docsOff, loadAgent, saveState, toPosix } from './docs-session-store.mts';
import { log, otherActorWrites } from './docs-session-record.mts';
import { isRecomputedDomain, isRecomputedRef, namedFirst, saidDocsOk, sectionRefs, setsSince } from './docs-session-ledger.mts';
import { blockRow, noWatch } from './docs-session-writes.mts';
import { finishAsk } from './docs-session-finish.mts';
const require = createRequire(import.meta.url);
// The row an answered ask writes. It states what HAPPENED to the sections we asked about - which of them the agent
// rewrote through `docs.js set` - and nothing claims to know what it meant. Logged once and nothing more: no dedupe rests
// on it, because an agent that simply went on and one that rewrote every section are otherwise the same event.
function answerRow(root: string, input: HookInput, a: AgentState, key: string, reply: unknown) {
  a.answered = true;
  saveState(input.session_id, a, key);
  const asked = a.asked || [];
  const rewrote = setsSince(root, a.askedAt, asked);
  // Three states because two cannot tell them apart: where several sections were asked about, rewriting one of
  // them is neither the job done nor nothing done, and that middle case is the one worth counting.
  const outcome = rewrote.length === 0 ? 'unchanged' : rewrote.length === asked.length ? 'rewritten' : 'partial';
  // Separate from `sections` on purpose (see the comment on a.warned below): a warning-only turn reads
  // sections: [], outcome: 'unchanged' - true, not false, but indistinguishable from a turn nothing ever
  // asked about at all. `warned` is what lets the block ledger tell the two apart without joining back
  // to the ask-update row that named them.
  log(root, input, { event: 'ask-answer', agent: key, via: a.via || 'stop', sections: asked, warned: a.warned || [], rewrote, outcome, saidDocsOk: saidDocsOk(reply) });
}
const HOLD_ROUTE = 'repeat the change now; the docs it needed are in the reason';
// The one write of a PreToolUse block (guards ask, D1): the prelude decides (a route block - this guard's - is a deny with the route
// lead at the default level, an ask only at level high where a person can answer) and writes the hook's one JSON object itself.
// A SubagentHandback is denied in every mode (canAsk). With no prelude: today's deny.
export function blockWrite(input: HookInput, reason: string, route: string = HOLD_ROUTE) {
  let prelude: Prelude | null = null;
  try { prelude = (require('./hook-prelude.mts') as Prelude); } catch { /* an install without the prelude denies as before */ }
  if (prelude && prelude.askOrBlock) { prelude.askOrBlock(input, reason, { guard: 'docs-session', cls: 'route', route }); return; }
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } })); // guard-ask fallback: no prelude
}
export function handback(input: HookInput, root: string, docs: Docs) {
  if (docsOff('ask') || !input.agent_id) return;
  const key = agentKey(input);
  const a = loadAgent(input.session_id, key);
  const report = (input.tool_input || {}).message;
  // the hand-back sent after our ask: it passes, and says what the ask came to
  if (a.blocked) { if (!a.answered) answerRow(root, input, a, key, report); return; }
  const reason = seatAsk(input, root, docs, a, key, HANDBACK_LAST);
  if (!reason) return;
  blockWrite(input, reason, 'update the docs the reason names, then send the hand-back again');
  blockRow(root, input, reason);
}
export function subagentStop(input: HookInput, root: string, docs: Docs) {
  if (docsOff('ask')) return;
  const key = agentKey(input);
  const a = loadAgent(input.session_id, key);
  // The stop our own block caused, or a seat asked at its hand-back that stopped without sending it again.
  if (input.stop_hook_active || a.blocked) {
    if (a.blocked && !a.answered) answerRow(root, input, a, key, input.last_assistant_message);
    return;
  }
  const reason = seatAsk(input, root, docs, a, key, SEAT_REPORT_LAST);
  if (!reason) return;
  process.stdout.write(JSON.stringify({ decision: 'block', reason })); // guard-ask: Stop hold
  blockRow(root, input, reason);
}
// The ask itself, shared by both routes: null when this agent owes none, else the reason - and the agent's state then
// records it (blocked, the asked ids, the instant), so neither route asks it twice. Each route writes the block row after its
// own verdict.
function seatAsk(input: HookInput, root: string, docs: Docs, a: AgentState, key: string, closing: string[]): string | null {
  // One block per agent, whatever it answered, and never one for an agent whose start was never seen: with no
  // snapshot there is nothing that says what this agent changed, and a guess would ask the wrong seat.
  if (a.blocked || !a.snapshot || typeof docs.askRef !== 'function') return null;
  // What THIS agent wrote, not what the tree did. `changedSince` is a whole-TREE diff, so a seat that opened nothing
  // was otherwise told it changed whatever the writer running BESIDE it changed - and this stack dispatches in
  // parallel by design. A seat that wrote nothing is silent (the brief's read-only seats, now true under parallel
  // dispatch); a seat that wrote is judged on its own files, and the tree still has to agree they CHANGED.
  const own = a.wrote || [];
  if (!own.length) {
    // Every route to a missed ask ends here: a tool event carrying no agent fields, a write through a tool this hook
    // is not wired on, the two events spelling the key differently, the write cap, a separator that never matched.
    // The block RATE is what says a gate earns its keep, so the silence is logged rather than looking like a gate
    // nobody needed. A read-only seat logs one row too - that is the same fact, honestly counted.
    log(root, input, { event: 'ask-skipped', why: 'no write attributed to this agent', agent: key, agentType: input.agent_type || '' });
    return null;
  }
  if (noWatch(docs)) return null;
  let changed;
  let hits: Hit[] = [];
  try {
    changed = docs.changedSince(a.snapshot);
    if (!changed.files.length && !changed.dirs.length) return null;
    let mineFiles;
    if (own.includes(UNKNOWN_SOURCE_WRITE)) {
      // A write the shell route could not name ('git apply', 'dotnet ef migrations add' with no --project). The seat
      // did write and nothing says what, so it answers for everything no OTHER actor claimed - which keeps it honest
      // about its own work without handing it the file a seat beside it wrote.
      const others = otherActorWrites(input.session_id, key);
      mineFiles = changed.files.filter((f) => !others.has(f));
    } else {
      const mine = new Set(own);
      mineFiles = changed.files.filter((f) => mine.has(f));
    }
    const mineDirs = changed.dirs.filter((d) => mineFiles.some((f) => f.startsWith(`${d}/`)));
    if (!mineFiles.length && !mineDirs.length) {
      log(root, input, { event: 'ask-skipped', why: 'nothing this agent wrote changed', agent: key, wrote: own.length });
      return null;
    }
    hits = docs.watchHits(mineFiles, mineDirs);
  } catch { return null; }
  if (!hits.length) return null;
  // Dedupe on the pair (agent, section), never the section alone: two agents in one run often touch the same
  // section, and the second is the one most likely to notice the first's rewrite only covered half the change.
  // A seat never answers for a recomputed section: its own loop recomputes it, and the close asks it (stop, rcHits).
  const durableHits = hits.filter((h) => !isRecomputedDomain(docs, h.domain));
  if (!durableHits.length) return null;
  const { asks, warnings } = sectionRefs(docs, namedFirst(docs, durableHits, (n) => !isRecomputedDomain(docs, n.domain)), ASK_SECTIONS, (id) => a.asked.includes(id) || isRecomputedRef(docs, id));
  if (!asks.length && !warnings.length) return null;
  // the seat answers for its durable hits alone, so the line names their files (R083)
  const files = [...new Set(durableHits.flatMap((h) => h.files))];
  const reason = finishAsk(docs, files, asks, warnings, closing);
  a.blocked = true;
  a.via = input.hook_event_name === 'PreToolUse' ? 'handback' : 'stop';
  // Only ASK ids: a warning can never appear in setsSince (the write refusal means `docs.js set` never
  // records one), so folding its id in here would only ever pull the outcome below toward 'partial' or
  // 'unchanged' for a section nothing was ever asking to be rewritten. Warning ids are tracked separately,
  // in a.warned, purely so the ask-answer row above can name them - never read back into an outcome.
  a.asked = [...a.asked, ...asks.map((r) => r.id)];
  a.warned = [...(a.warned || []), ...warnings.map((r) => r.id)];
  // The instant the ask was made, so a rewrite that landed before it is never counted as an answer to it.
  a.askedAt = new Date().toISOString();
  saveState(input.session_id, a, key);
  log(root, input, { event: 'ask-update', agent: key, agentType: input.agent_type || '', via: a.via, sections: asks.map((r) => r.id), warnings: warnings.map((r) => r.id), files: files.slice(0, 5), kinds: [...new Set(hits.map((h) => h.kind))] });
  return reason;
}
// The path words of a shell command with their places: each bare word holding a slash or a backslash, and each quoted
// span that holds one and a space, whole, since a folder name can hold a space.
function pathWords(command: string): { word: string, index: number }[] {
  const out = [...command.matchAll(/[^\s;|&<>()'"`]+/g)].filter((m) => /[\w.-][\\/][\w.-]/.test(m[0]))
    .map((m) => ({ word: m[0].replace(/^[^\w./~-]+|[,:]+$/g, '').replace(/:\d+(:\d+)?$/, ''), index: m.index }));
  try {
    for (const [from, to] of docsSessionState.shellReader?.quotedSpans(command) ?? []) {
      const word = command.slice(from, to).replace(/^['"]|['"]$/g, '');
      if (/ /.test(word) && /[\\/]/.test(word) && !word.includes('\n')) out.push({ word, index: from });
    }
  } catch { /* the bare words stand */ }
  return out;
}
// Where the shell stands at a place in a command: `cwd`, moved by each `cd` before it; null where that cannot be followed.
function shellPlace(command: string, cwd: string): (index: number) => string | null {
  const reader = docsSessionState.shellReader;
  if (!reader) return () => null;
  try {
    const { cds } = reader.scanShell(command, {});
    return (index) => reader.anchorAt(cds, index, cwd);
  } catch { return () => null; }
}
// What the tool is about to touch, project-relative.
export function toolPaths(input: HookInput, root: string): string[] {
  const t = input.tool_input || {};
  const out: string[] = [];
  for (const p of [t.file_path, t.path, t.relative_path, t.notebook_path]) if (typeof p === 'string' && p) out.push(p);
  if (typeof t.command === 'string') {
    const placed = shellPlace(t.command, typeof input.cwd === 'string' && input.cwd ? input.cwd : root);
    for (const { word, index } of pathWords(t.command)) {
      const at = placed(index);
      out.push(word, ...(at ? [path.resolve(at, word)] : []));
    }
  }
  return [...new Set(out.map((p) => toPosix(path.relative(root, path.resolve(root, p)))).filter((p) => p && !p.startsWith('..')))];
}
// The paths a shell command WRITES, not every path it mentions: shell-writes.mts's own reading (redirects, tee, in-place
// sed/perl, cp/mv, rm/mkdir/touch, an interpreter's script), so this hook and the guards never disagree on what a write is,
// plus the writers only a source project cares about (a migration, a scaffold, a patch, dd). A git `restore` or `checkout --` comes
// through that same reading (`gitPathWrites`, joined to `-C`), so a `restore --staged` (the index only) holds no stop, and its unnamed
// cases (a pathspec from a file or with magic, a `checkout` with no `--`) count no write, as the guards read them. `grep -n X src/... 2>/dev/null`
// writes nothing, and neither does `dotnet test tests/Api > run.log`. A write whose target cannot be named counts as a
// write under the first source root.
function projectWrites(command: string): string[] {
  const out: string[] = [];
  const flagged = (rest: string[], ...names: string[]): string => { const o = rest.findIndex((w) => names.includes(w)); return o >= 0 && rest[o + 1] ? (rest[o + 1] as string) : UNKNOWN_SOURCE_WRITE; };
  if (!docsSessionState.shellReader) return out;
  for (const g of docsSessionState.shellReader.gitCalls(command)) {
    if (g.sub === 'apply') out.push(UNKNOWN_SOURCE_WRITE);
  }
  for (const w of docsSessionState.shellReader.commandWords(command)) {
    if (w.name === 'dotnet' && w.argv[0] === 'new') out.push(flagged(w.argv, '-o', '--output'));
    else if (w.name === 'dotnet' && w.argv[0] === 'ef' && w.argv[1] === 'migrations' && /^(add|remove)$/.test(w.argv[2] || '')) out.push(flagged(w.argv, '-p', '--project'));
    else if (w.name === 'dd') out.push(...w.argv.filter((a) => a.startsWith('of=')).map((a) => a.slice(3)));
  }
  return out;
}
// An interpreter write through a computed path is UNKNOWN_INTERPRETER_WRITE - a source write only under a root the command
// names (unknownRoots), where a patch or a migration with no project (UNKNOWN_SOURCE_WRITE) always is one; a `$NAME`
// target is expanded from the same command's assignment, and one still holding a `$` names no file - it filled
// COMPACT-STATE's 'files written' with `$S/demo.pw` and `$G` (audit 2026-10-10, sessions 5e550045, 5e550101).
const REMOVE_VERBS = new Set(['rm', 'unlink', 'rmdir']);
export const isUnknown = (t: unknown): boolean => t === UNKNOWN_SOURCE_WRITE || t === UNKNOWN_INTERPRETER_WRITE;
// The paths a command removes (`rm`, `unlink`, `rmdir`) and the paths it writes any other way, as written; a `$NAME`
// still unexpanded names none.
export function removedTargets(command: string): { removes: string[], others: string[] } {
  if (!docsSessionState.shellReader) return { removes: [], others: [] };
  const scan = docsSessionState.shellReader.scanShell(String(command), {});
  const spell = (t: { raw?: unknown }) => scan.expandVars(String(t.raw || '')).replace(/^['"]|['"]$/g, '').replace(/\/+$/, '');
  const named = scan.targets.filter((t) => !t.unknown).map((t) => ({ verb: t.verb, at: spell(t) })).filter((t) => t.at && !t.at.includes('$'));
  return { removes: named.filter((t) => REMOVE_VERBS.has(t.verb)).map((t) => t.at),
    others: [...named.filter((t) => !REMOVE_VERBS.has(t.verb)).map((t) => t.at), ...projectWrites(command)] };
}
export function writeTargets(command: string): string[] {
  if (!docsSessionState.shellReader) return [];
  const scan = docsSessionState.shellReader.scanShell(String(command), {});
  const out = scan.targets.map((t) => (t.unknown ? UNKNOWN_INTERPRETER_WRITE : scan.expandVars(String(t.raw || ''))))
    .filter((t) => t && !t.startsWith('/dev/null') && (isUnknown(t) || !t.includes('$')));
  return [...new Set([...out, ...projectWrites(command)])];
}
// The targets of a command that write or take away a whole TREE, in the spelling writeTargets gives them: a git restore or `checkout --` pathspec, the
// target of `rm` and `rmdir`, and the SOURCE of an `mv`. A folder above a source root that one of them names writes the root below it. The destination of
// an `mv` and a plain write into that folder (`cp a.txt src`, `mkdir src`) write nothing under the root.
export function coveringTargets(command: string): Set<string> {
  if (!docsSessionState.shellReader) return new Set();
  const scan = docsSessionState.shellReader.scanShell(String(command), {});
  const takesTree = (t: { covers?: boolean | undefined, verb?: unknown, what?: unknown }): boolean =>
    Boolean(t.covers) || t.what === 'a move OUT of another project' || /^(?:rm|rmdir|rimraf)$/i.test(String(t.verb || ''));
  return new Set(scan.targets.filter((t) => takesTree(t) && !t.unknown).map((t) => scan.expandVars(String(t.raw || ''))));
}
// Where each target is read from: the folder the shell stands in at the target's own place in the command (a `cd` before it moves it), from `cwd`. Keyed by the
// spelling writeTargets gives; one spelling can stand at two places, so each holds a list. A target whose `cd` cannot be followed (an unset variable) has no entry.
export function anchoredTargets(command: string, cwd: string): Map<string, string[]> {
  const out = new Map<string, string[]>();
  if (!docsSessionState.shellReader) return out;
  const reader = docsSessionState.shellReader;
  const scan = reader.scanShell(String(command), {});
  for (const t of scan.targets) {
    if (t.unknown) continue;
    const dir = reader.anchorAt(scan.cds, t.index, cwd);
    if (!dir) continue;
    const key = scan.expandVars(String(t.raw || ''));
    const list = out.get(key) ?? [];
    list.push(dir);
    out.set(key, list);
  }
  return out;
}
// The source roots a write the shell route could not name may land in: each root the command itself names as a path
// segment. A `node -e` writing to a computed `$TMP/final.json`, naming no root, writes no source (audit 2026-10-20 C25,
// 5e550004: held twice as 'Before changing src/*', five messages to clear). A root that is the project itself ('.', '')
// is named by every command, as before.
export function unknownRoots(command: string, roots: string[]): string[] {
  const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return roots.filter((r) => {
    const x = String(r).replace(/^\.\//, '').replace(/\/+$/, '');
    return !x || x === '.' || new RegExp(`(?:^|[^\\w.-])${esc(x)}(?:/|[^\\w.-]|$)`).test(String(command));
  });
}
// U27-2 (usage audit 2026-11-03): an interpreter write through a computed path whose every path word - the words after an
// inline script and the path literals inside it - sits under a temp root (hook-prelude.mts tempRoots) and outside the
// project is a scratch write, never a source write: a scratchpad path holding 'src/' named a source root, so the copy was
// held, and its retry held again. A word holding `$` proves nothing, and with no path word the reading is as before.
export function scratchOnly(command: string, root: string, cwd: string | undefined): boolean {
  if (!docsSessionState.shellReader || typeof docsSessionState.shellReader.commandWords !== 'function') return false;
  let temps;
  try { temps = (require('./hook-prelude.mts') as Prelude).tempRoots(); } catch { return false; }
  const real = (p: string): string => {
    let at = path.resolve(cwd || root, p.replace(/^~(?=\/|$)/, process.env.HOME || process.env.USERPROFILE || '~'));
    const rest = [];
    for (let i = 0; i < 64 && !fs.existsSync(at) && path.dirname(at) !== at; i++) { rest.unshift(path.basename(at)); at = path.dirname(at); }
    try { at = fs.realpathSync.native(at); } catch { /* as resolved */ }
    return path.join(at, ...rest);
  };
  const under = (p: string, d: string): boolean => p === d || p.startsWith(d.endsWith(path.sep) ? d : d + path.sep);
  const project = real(root);
  const pathy = (w: string): boolean => /[\\/]/.test(w) && !/^[a-z][\w+.-]*:\/\//i.test(w);
  const words: string[] = [];
  for (const w of docsSessionState.shellReader.commandWords(command)) {
    const at = w.argv.findIndex((a) => INLINE_FLAG.test(a));
    if (at < 0 || typeof w.argv[at + 1] !== 'string') continue;
    // a literal after `+` is a suffix joined to a path the script holds elsewhere, and one interpolating `${` is built at
    // run time: neither names a path by itself
    const script = (w.argv[at + 1] as string);
    for (const m of script.matchAll(/(["'`])((?:\\.|(?!\1)[^\\])*)\1/g)) {
      if (pathy((m[2] as string)) && !(m[2] as string).includes('${') && !/\+\s*$/.test(script.slice(0, m.index))) words.push((m[2] as string));
    }
    words.push(...w.argv.slice(at + 2).filter((a) => !a.startsWith('-') && pathy(a)));
  }
  if (!words.length || words.some((x) => x.includes('$'))) return false;   // a shell `$` word: its value is unknown here
  return words.map(real).every((p) => !under(p, project) && temps.some((d) => under(p, d)));
}
// B16 (session audit 2026-11-27, S13 and S15): the plugin's own state - the data root, `.alfred/`, apart from its docs root, which
// holds the user's own docs (`layout.underStateOnly`, as rules-summary.mts reads it) - is no project change. A write whose targets all
// sit there draws no docs hold, and no path rule attaches to it. A target that is the unknown-write marker, or empty, is never
// state; a copy with no layout.mts, or an older one with no `underStateOnly`, reads none as state.
export function pluginStateOnly(targets: unknown, root: string): boolean {
  if (!layout || typeof layout.underStateOnly !== 'function' || !Array.isArray(targets) || !targets.length) return false;
  return targets.every((target) => typeof target === 'string' && target && !isUnknown(target) && layout!.underStateOnly(root, target.replace(/^['"]|['"]$/g, '')));
}
// ...and a seat's reply is what its caller receives: the 'docs ok' line alone replaced a report whose contract ends on
// literal `status:` and `contract_version:` lines (the implementer seats), so the ask says to keep them (audit 2026-10-08).
const SEAT_REPORT_LAST = [
  'This reply is what your caller receives: the docs line first, then your report as your brief asks for it -',
  'its status: and contract_version: lines, where it has them, unchanged.',
];
// ...and at the hand-back the report has not left yet: it goes again, with the docs line, once the ask is answered.
const HANDBACK_LAST = [
  'Your report was NOT delivered. Answer this first, then call SubagentHandback again: the docs line first',
  '(docs ok, or the section you rewrote), then your report unchanged - its status: and contract_version: lines,',
  'where it has them, as they were.',
];
