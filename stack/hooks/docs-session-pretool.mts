// docs-session-pretool.mts - the PreToolUse route: the first-change hold, the deferred snapshot and the ask and warn lines it hands over.
// A part of docs-session-command.mts.
import fs from 'node:fs';
import path from 'path';
import { docsSessionState } from './docs-session-state.mts';
import { layout } from './docs-session-base.mts';
import type { HookInput, PreferencesSession, Docs, State, ToolInput, Owner, AskRow, WarnRow } from './docs-session-types.mts';
import { createRequire } from 'node:module';
import { MAIN_ACTOR, READ, UNKNOWN_INTERPRETER_WRITE, UNKNOWN_SOURCE_WRITE } from './docs-session-constants.mts';
import { docsOff, gateOf, loadAgent, loadState, saveState, toPosix, unWorktree } from './docs-session-store.mts';
import { claimed, log, planDirsOf, recordMoved, recordRun, recordWrite, stashMoves } from './docs-session-record.mts';
import { durableDocFiles, durableOf, isRecomputedRef } from './docs-session-domains.mts';
import { blockRow, blockWrite, unattendedRow } from './docs-session-block.mts';
import { anchoredTargets, coveringTargets, interpreterPathWords, isUnknown, pluginStateOnly, relative, scratchOnly, toolPaths, unknownRoots, writeTargets } from './docs-session-targets.mts';
import { consultedBy } from './docs-session-writes.mts';
const require = createRequire(import.meta.url);
const MAX_HOLDS = 2;
const INLINE_CHARS = 3000;
const UNMATCHED_KEPT = 50;
// A start the budget cut leaves no snapshot, and with none the Stop docs check never asks (the side review of
// 2026-11-23: a checkout that starts slow every time would never be asked). The main session's first tool calls take it
// again while nothing has written yet - each try cut at DEFERRED_SNAPSHOT_MS, at most DEFERRED_SNAPSHOT_TRIES of them.
const DEFERRED_SNAPSHOT_MS = 4000;
const DEFERRED_SNAPSHOT_TRIES = 2;
// A navigation server's two edit tools (Serena's, I12): each changes a source file, named in `tool_input.relative_path`
// (toolPaths reads it), so its first change is held like an Edit's. The stack ships no server (2026-10-24): the tools are
// matched by name under whatever server the user registered.
const NAV_EDIT = /^mcp__.+__(?:rename_symbol|safe_delete_symbol)$/;
// W4.1: the member a whole turn worked in. The transcript's tail is read back to the newest typed row, and every Read, Edit,
// Write and NotebookEdit of that turn must name a file in ONE joined member (layout.memberOf, the same reader the member
// holds use); a file under the docs root `ignoring` is the doc being written, not the work. Else null: two members, a file
// of the root's own, no such call, no typed row in the tail, a transcript that cannot be read - a hint is never worth a guess.
const TURN_TAIL_BYTES = 4 * 1024 * 1024;
const TURN_TOOLS = /^(?:Read|Edit|MultiEdit|Write|NotebookEdit)$/;
function singleMemberTurn(input: HookInput, start: string, ignoring: string = ''): string | null {
  try {
    const file = input.transcript_path;
    if (!layout || typeof layout.memberOf !== 'function' || typeof file !== 'string' || !file) return null;
    const { typedRowText, rowOf } = require('./hook-prelude-transcript.mts') as typeof import('./hook-prelude-transcript.mts');
    const fd = fs.openSync(file, 'r');
    let text = '';
    try {
      const size = fs.fstatSync(fd).size;
      const from = Math.max(0, size - TURN_TAIL_BYTES);
      const buf = Buffer.alloc(size - from);
      fs.readSync(fd, buf, 0, buf.length, from);
      text = buf.toString('utf8');
      if (from > 0) text = text.slice(text.indexOf('\n') + 1);
    } finally { fs.closeSync(fd); }
    const lines = text.split('\n').filter(Boolean);
    const base = typeof input.cwd === 'string' && input.cwd ? path.resolve(start, input.cwd) : start;
    const files = new Set<string>();
    let typed = false;
    for (let i = lines.length - 1; i >= 0 && !typed; i--) {
      const row = rowOf(lines[i] as string);
      if (!row) continue;
      if (typedRowText(row)) { typed = true; break; }
      const content = row.type === 'assistant' && row.message && Array.isArray(row.message.content) ? row.message.content : [];
      for (const c of content) {
        if (!c || c.type !== 'tool_use' || !TURN_TOOLS.test(String(c.name))) continue;
        const given = (c.input || {}).file_path ?? (c.input || {}).notebook_path;
        if (typeof given === 'string' && given) files.add(path.resolve(base, given));
      }
    }
    if (!typed) return null;
    const own = ignoring ? path.resolve(ignoring) : '';
    const rels = [...files].filter((f) => !own || (f !== own && !f.startsWith(own + path.sep))).map((f) => { const m = layout!.memberOf(f, start); return m ? m.rel : null; });
    const first = rels[0];
    return first && rels.every((r) => r === first) ? first : null;
  } catch { return null; }
}
// The hint of a write under the root's docs root, from a session at a workspace root (docsSessionState.HINT, said at the
// end of the run). Once per session, through a mark in the session state. Advice only: any failure gives none.
export function memberDocsHint(input: HookInput, root: string, docs: Docs): string {
  try {
    const name = input.tool_name || '';
    if (input.hook_event_name !== 'PreToolUse' || input.agent_id || !input.session_id || docsSessionState.MEMBER || !layout) return '';
    const base = typeof input.cwd === 'string' && input.cwd ? path.resolve(root, input.cwd) : root;
    const given = /^(?:Edit|Write|MultiEdit|NotebookEdit)$/.test(name) ? [(input.tool_input || {}).file_path, (input.tool_input || {}).notebook_path].filter((p): p is string => typeof p === 'string' && !!p)
      : docsSessionState.isShellTool(name) && typeof (input.tool_input || {}).command === 'string' ? writeTargets((input.tool_input as ToolInput).command as string).filter((w) => !isUnknown(w)) : [];
    const docsRoot = path.resolve(docs.DOCS_ROOT);
    if (!given.some((p) => { const abs = path.resolve(base, p.replace(/^['"]|['"]$/g, '')); return abs === docsRoot || abs.startsWith(docsRoot + path.sep); })) return '';
    if (typeof layout.hasMembers !== 'function' || !layout.hasMembers(root) || docsOff('block')) return '';
    const state = loadState(input.session_id);
    if (state.memberHint) return '';
    const rel = singleMemberTurn(input, root, docsRoot);
    if (!rel) return '';
    state.memberHint = true;
    saveState(input.session_id, state);
    const dir = path.resolve(root, ...rel.split('/'));
    const there = `${rel}/${toPosix(path.relative(dir, layout.docsRootOf(dir)))}`;
    log(root, input, { event: 'member-docs-hint', member: rel });
    return `Docs hint: this turn's work sits in ${rel} only, so a doc for it goes under that member's docs root, ${there}/. A doc spanning members stays in this root.`;
  } catch { return ''; }
}
export const deny = (input: HookInput, reason: string, route?: string) => {
  // The PATH line follows the reason's first SENTENCE (preferences-session-reply.mts withPathLine): that sentence is the prompt's
  // summary, so it must say what is held and name no path, while the line still comes before the member-relative paths it governs.
  let text = docsSessionState.PATH_LINE ? (require('./preferences-session-command.mts') as PreferencesSession).withPathLine(reason, docsSessionState.PATH_LINE) : reason;
  if (docsSessionState.ENTRY && text.length + 2 + docsSessionState.ENTRY.text.length <= 7000 && claimed()) text += `\n\n${docsSessionState.ENTRY.text}`;
  docsSessionState.WROTE = true;
  blockWrite(input, text, route);
};
// Before this call runs, the tree is still the one the session found when the main session has written nothing and run
// no command that may write: a snapshot taken now is the start's. A seat keeps its own.
function deferredSnapshot(input: HookInput, root: string, docs: Docs, state: State) {
  if (state.snapshot || input.agent_id || typeof docs.setDeadline !== 'function') return;
  if ((state.snapshotTries || 0) >= DEFERRED_SNAPSHOT_TRIES) return;
  const main = loadAgent(input.session_id, MAIN_ACTOR);
  if ((main.wrote || []).length || main.ran) return;
  state.snapshotTries = (state.snapshotTries || 0) + 1;
  docs.setDeadline(Date.now() + DEFERRED_SNAPSHOT_MS);
  try { state.snapshot = docs.snapshot(); } catch { state.snapshot = null; } finally { docs.setDeadline(null); }
  saveState(input.session_id, state);
  log(root, input, { event: 'snapshot-deferred', taken: Boolean(state.snapshot), try: state.snapshotTries });
}
export function preToolUse(input: HookInput, root: string, docs: Docs, state: State) {
  deferredSnapshot(input, root, docs, state);
  const home = docsSessionState.HOME || root;
  const paths = docsSessionState.OWNER && docsSessionState.OWNER.file && !docsSessionState.isShellTool(input.tool_name || '') ? [toPosix(path.relative(root, docsSessionState.OWNER.file))] : toolPaths(input, root);
  // One root per domain, not one hardcoded architecture/ - a project documented only in preferences/ must still
  // get credit for reading it. domains() is already required to succeed for this hook to have run at all (see
  // main()'s own gate in docs-session-command.mts), so no extra guard is needed here.
  // A recomputed domain is left out: reading the assessment is no orientation, so it earns no credit.
  const docRoots = durableOf(docs).map((d) => toPosix(path.relative(root, docs.domainDir(d))));
  // Only these tools can name a source target, so nothing else pays for the watch list.
  const name = input.tool_name || '';
  const fileWrite = /^(Edit|Write|MultiEdit|NotebookEdit)$/.test(name) || NAV_EDIT.test(name);
  const isWrite = fileWrite || docsSessionState.isShellTool(name);
  let roots = ['src', 'tests'];
  if (isWrite) { try { roots = docs.loadWatch().sourceRoots; } catch {} }
  const command = typeof (input.tool_input || {}).command === 'string' ? ((input.tool_input as ToolInput).command as string) : '';
  if (docsSessionState.isShellTool(name)) {
    recordRun(input, command);
    recordMoved(home, input, stashMoves(command, typeof input.cwd === 'string' && input.cwd ? input.cwd : home, home));
  }
  // a member call's named writes are the owner's, placed by the command's own cd; the unknown-write markers stay writeTargets'
  const named = (c: string): string[] => (docsSessionState.MEMBER ? [...relative(root, (docsSessionState.OWNER as NonNullable<Owner>).targets), ...writeTargets(c).filter(isUnknown)] : writeTargets(c));
  const shellWrites0 = docsSessionState.isShellTool(name) ? named(command) : null;
  // a computed interpreter write that only touches scratch paths is dropped here (U27-2), so it neither holds nor attributes
  // ... and so does one whose every path word is the plugin's own state (B16): its script body naming 'tests/' is no source write
  const shellWrites = shellWrites0 && shellWrites0.includes(UNKNOWN_INTERPRETER_WRITE)
    && (scratchOnly(command, root, input.cwd) || pluginStateOnly(interpreterPathWords(command), root))
    ? shellWrites0.filter((t) => t !== UNKNOWN_INTERPRETER_WRITE) : shellWrites0;
  let wrote: string[] = [];
  if (fileWrite) wrote = paths;
  else if (shellWrites) {
    // a target that IS the project root (`git restore .`) writes every source root below it, and relative() drops it as no path: it maps to each root's glob. So does a
    // pathspec that covers a tree (`git restore src` for the root `src/Api`, `git -C .. restore .`) for the roots it equals or holds; a plain write into a folder above a root does not.
    const trees = coveringTargets(command);
    // a shell target is spelled from where the shell stands: the payload's cwd, else the root. A joined member's targets are the owner's, already placed from the root.
    const from = !docsSessionState.MEMBER && typeof input.cwd === 'string' && input.cwd ? path.resolve(input.cwd) : root;
    // ...moved by a `cd` in the command before the target (the scan's own anchor, as the cross-project guard places its targets); with none, or one it cannot follow, `from`
    const anchors = docsSessionState.MEMBER ? new Map<string, string[]>() : anchoredTargets(command, from);
    const placedAll = (x: string): string[] => {
      const bare = x.replace(/^['"]|['"]$/g, '');
      return (anchors.get(x) ?? [from]).map((dir) => path.resolve(dir, bare));
    };
    const coveredRoots = (x: string): string[] => {
      const found = new Set<string>();
      for (const target of placedAll(x)) {
        if (target === path.resolve(root)) return roots;
        if (!trees.has(x)) continue;
        for (const r of roots) { const dir = path.resolve(root, r); if (dir === target || dir.startsWith(target.endsWith(path.sep) ? target : target + path.sep)) found.add(r); }
      }
      return [...found];
    };
    wrote = relative(root, shellWrites.flatMap((x) => {
      if (x === UNKNOWN_SOURCE_WRITE) return [`${roots[0]}/*`];
      if (x === UNKNOWN_INTERPRETER_WRITE) return unknownRoots(command, roots).map((r) => `${r}/*`);
      const covered = coveredRoots(x);
      return covered.length ? covered.map((r) => `${r}/*`) : placedAll(x);
    }));
  }
  // A PreToolUse write is INTENT. It is banked at each exit below that lets the call PROCEED and never on the deny,
  // so a write this hook holds is not credited to the seat that tried it. Banked before the source-root filter,
  // because a watch entry may name a path no source root covers and a write this hook never judges is still a write.
  // An unnamed write still marks its actor as one that wrote (seatAsk), whether or not it maps to a source root.
  const attribute = () => {
    const all = shellWrites && shellWrites.some(isUnknown) ? [...wrote, UNKNOWN_SOURCE_WRITE] : wrote;
    if (all.length) recordWrite(root, input, all);
  };
  // The preferences docs earn no credit here (audit 2026-10-21 PF-8): they carry no covers, and reading the personal doc
  // said nothing about the section that governs the target - preferences-session.js hands them over itself.
  let prefsDir: string | null = null;
  try { prefsDir = docs.domainDir('preferences'); } catch {}
  const climbsOut = (rel: string): boolean => rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel);
  const notPrefs = (f: string | null | undefined): boolean => !prefsDir || !f || climbsOut(path.relative(prefsDir, f));
  const prefsRef = (c: string): boolean => {
    if (!prefsDir) return false;
    if (!String(c).includes('#') && /\.md$/i.test(String(c))) return !notPrefs(path.resolve(root, String(c)));
    try { const f = docs.findFile(String(c).split('#')[0]); return !!f && !notPrefs(f); } catch { return false; }
  };
  const gate = gateOf(state, input);
  const consults = consultedBy(input, paths.map(unWorktree), docRoots, docs, planDirsOf(root).map((d) => toPosix(path.relative(root, d)))).filter((c) => !prefsRef(c));
  if (consults.length) {
    // One shell command can read a doc AND write a file - the shape the orientation block and the gate together
    // teach - so the read must not swallow the write.
    attribute();
    gate.consults.push(...consults);
    saveState(input.session_id, state);
    log(root, input, { event: 'consult', refs: consults.slice(0, 5), tool: input.tool_name });
    return;
  }
  if (!isWrite) return;
  const inRoots = (p: string): boolean => roots.some((x) => (x === '.' ? !/^(?:\.\.(?:\/|$)|\/|[A-Za-z]:|\.(?:alfred|claude|cursor)\/)/.test(p) : p === x || p.startsWith(`${x}/`)));
  let targets = wrote.map(unWorktree).filter(inRoots).filter((p) => !pluginStateOnly([p], root));
  // A run artifact is no source change (audit 2026-10-11 SD09, session 5e550021: `rm -f` of a git-ignored `.trx` under
  // a test project's TestResults/ was held and a 3,606-char section pasted beside it). A path git ignores, or one under a
  // TestResults/ folder, leaves the hold's targets; a tracked file is never ignored, so its edit is still held.
  if (targets.length) {
    const ignored = new Set(String(docs.git(['check-ignore', '--stdin'], { input: targets.join('\n'), stdio: ['pipe', 'pipe', 'ignore'] }) || '').split('\n').filter(Boolean));
    targets = targets.filter((p) => !ignored.has(p) && !/(?:^|\/)TestResults\//.test(p));
  }
  if (!targets.length) { attribute(); return; }
  const allow = () => {
    attribute();
    state.edits++;
    saveState(input.session_id, state);
    if (state.edits === 1) log(root, input, { event: 'first-edit', target: targets[0], consulted: gate.consults.length > 0 });
  };
  // A change already held with no section to hand over passes on its retry, as that hold asked (D9); gateOf sets `unmatched`.
  const heldBefore = targets.every((p) => gate.unmatched!.includes(p));
  if (docsOff('gate') || gate.consults.length || gate.candidates || heldBefore) { allow(); return; }
  // The preferences docs are preferences-session.js's to hand over (the user's ruling of 2026-10-21): both holds land in
  // ONE combined denial through file-guards.js, so a section pasted here too would show twice. Their domain is left out
  // of this hold - what it can read, and what it pastes or names.
  // Nothing under the docs root can be read by section, so a hold would only point at an empty list.
  let readable = true;
  try { readable = durableDocFiles(docs).filter(notPrefs).length > 0; } catch {}
  if (!readable) { allow(); return; }
  if (gate.holds >= MAX_HOLDS) { log(root, input, { event: 'bypass', target: targets[0], holds: gate.holds }); allow(); return; }
  // Nobody at the terminal (hook-prelude.mts unattended): the hold is still logged as a bypass, never made. Judged at the
  // session's own root: under a joined member CLAUDE_PROJECT_DIR is the member's, whose standing auto-run is not this session's.
  if (docsSessionState.unattended(input, { ...process.env, CLAUDE_PROJECT_DIR: home })) { log(root, input, { event: 'bypass', target: targets[0], why: 'unattended' }); unattendedRow(root, input, 'docs hold'); allow(); return; }
  gate.holds++;
  saveState(input.session_id, state);
  let hits: ReturnType<Docs['where']> = [];
  try { hits = docs.where(targets, 3).filter((h) => notPrefs(h.file) && !isRecomputedRef(docs, h.id)); } catch {}
  // Only a section that DECLARES a cover of the target is pasted (audit 2026-10-10 C03 / C23: a word match on a
  // cover-less section was pasted as 'the convention this change follows' for a test helper - 5e550142, 5e550008 - and
  // a module-size inventory for a one-line fix - 5e550053); word-only hits are named as candidates, and the hold does
  // not repeat. The code style is a preferences doc since 2026-10-21, handed over by preferences-session.js.
  // A command can change several files: a cover of any of them counts, one of the first target leading.
  const coveredBy = (h: { covers: string[] }): string | undefined => { try { return h.covers && h.covers.length > 0 ? targets.find((t) => docs.matches(h.covers, t)) : undefined; } catch { return undefined; } };
  const covering = hits.filter((h) => coveredBy(h) !== undefined);
  const first = covering.find((h) => coveredBy(h) === targets[0]) ?? covering[0];
  const target = (first && coveredBy(first)) || (targets[0] as string);
  const shown = (h: { id: string, chars: number }): string => `${h.id} (${h.chars} chars, \`${READ} show ${h.id}\`)`;
  let reason;
  if (!hits.length) {
    // this hold's targets are all kept, however many, so the retry it asks for passes; older ones give way
    gate.unmatched = [...new Set([...gate.unmatched!.filter((p) => !targets.includes(p)), ...targets])].slice(-Math.max(UNMATCHED_KEPT, targets.length));
    saveState(input.session_id, state);
    reason = `Docs not read yet in this session. Before changing ${targets[0]}, see what is documented: ${READ} files - then make the change as it is, this hold does not repeat for it.`;
  } else if (!first) {
    gate.candidates = true;
    saveState(input.session_id, state);
    reason = [
      `Docs not read yet in this session. No section declares ${targets.length > 1 ? `${target} or the ${targets.length - 1} other file(s) of this command; these name their words` : `${target}; these name its words`}:`,
      ...hits.map((h) => `  ${shown(h)}`),
      '',
      'Read one if it bears on this change; otherwise make the change as it is - this hold does not repeat.',
    ].join('\n');
  } else {
    const alsoCovering = covering.filter((h) => h !== first);
    const words = hits.filter((h) => !covering.includes(h));
    const body = first.text.length > INLINE_CHARS ? `${first.text.slice(0, INLINE_CHARS)}\n... (${first.text.length - INLINE_CHARS} more chars: \`${READ} show ${first.id}\`)` : first.text;
    gate.consults.push(first.id);
    saveState(input.session_id, state);
    log(root, input, { event: 'consult', refs: [first.id], tool: 'gate-inline' });
    reason = [
      `Docs not read yet in this session. ${first.id} covers ${target} - here it is:`,
      '', body, '',
      ...(alsoCovering.length ? [`Also covering ${targets.length > 1 ? 'these files' : 'it'}: ${alsoCovering.map(shown).join(', ')}`, ''] : []),
      ...(words.length ? [`Naming its words: ${words.map(shown).join(', ')}`, ''] : []),
      'That is the documented context for this path. Now make the change.',
    ].join('\n');
  }
  log(root, input, { event: 'hold', target, offered: hits.map((h) => h.id), via: first ? 'cover' : hits.length ? 'words' : 'none' });
  deny(input, reason);
  blockRow(root, input, reason);
}
// The one ask this hook makes - a finished agent's SubagentStop and the main session's Stop send the same shape, so
// there is a single thing to learn. It has to be answerable by someone who has never read these docs: the section
// named the way a person would say it, the file it sits in, its CURRENT first sentence to compare the change
// against, and what each answer costs. The quoted line is ONE sentence (docs.js caps it at 200 chars), so the ask is
// a fixed size whatever the section grew to. The --expect hash is of the text being shown here: a rewrite of a
// section that moved meanwhile is refused instead of silently dropping whoever moved it.
export function askLines(docs: Docs, files: string[], refs: AskRow[]): string[] {
  const one = refs.length === 1;
  const subject = files.length === 1 ? 'this file' : 'these files';
  let mode = 'git';
  let branch = '';
  let mainline: boolean | undefined = true;
  try { mode = docs.docsMode(); branch = docs.branch() || ''; mainline = docs.isMainline(branch); } catch {}
  // What saving the doc costs, which is the whole difference between the two versioning modes. On mainline under
  // local versioning there is no overlay and nothing to commit, so neither of the other two lines is true there.
  // A recomputed section is written in place on every branch (docs.js set), so under local versioning on a branch it
  // lands at once: an ask of only those says so, and a mixed one words the branch lines for the rest and names them.
  const inPlace = refs.filter((r) => isRecomputedRef(docs, r.id));
  const kept = refs.length - inPlace.length;
  const tail = mode === 'git'
    ? [`         and commit the doc${one ? '' : 's'} with your code, so ${one ? 'it travels' : 'they travel'} with this branch.`]
    : mainline || !kept
      ? [`         and ${one ? 'it lands' : 'they land'} in the shared docs at once. Nothing to commit.`]
      : [
        `         and ${kept === 1 ? 'it is' : 'they are'} stored for branch ${branch} only. ${kept === 1 ? 'It moves' : 'They move'} into the`,
        `         shared docs by ${kept === 1 ? 'itself' : 'themselves'} once this branch is merged. Nothing to commit.`,
        ...(inPlace.length ? [`         ${inPlace.map((r) => r.id).join(', ')} ${inPlace.length === 1 ? 'is' : 'are'} rewritten from the code, so ${inPlace.length === 1 ? 'it lands' : 'they land'} in the shared docs at once.`] : []),
      ];
  return [
    ...(one
      ? [`One section documents ${subject} - '${(refs[0] as AskRow).heading}', in ${(refs[0] as AskRow).file}:`, `  "${(refs[0] as AskRow).first}"`]
      : [`${refs.length} sections document ${subject}:`, ...refs.flatMap((r) => ['', `  '${r.heading}', in ${r.file}:`, `    "${r.first}"`])]),
    '',
    one ? 'Does your change still leave that true?' : 'Do your changes still leave those true?',
    '',
    '  Yes -> reply: docs ok',
    `  No  -> rewrite ${one ? 'the section' : 'each section your change made untrue'}, then run`,
    // where the new text comes from (audit 2026-10-11 SD09, session 5e550009: the model grepped and read docs.js twice to
    // find out, ~1.0M): a file on stdin, as `show` prints the section
    ...refs.map((r) => `           ${READ} set ${r.id} --expect ${r.hash} < <file holding its new text>`),
    `         (the section's new text as \`show\` prints it - from a file as above, or piped in)`,
    ...tail,
  ];
}
// The warning half - a protected section quoted exactly the way an ask quotes one, so it reads the same at a
// glance, but with no command anywhere near it: this engine's own write refusal already means nothing here
// can save a rewrite of that file, so offering `set` would be a command nobody may act on. It has to be
// readable without knowing any of this machinery: name what happened in plain words (a person owns this
// text), quote it, and say what to do about a contradiction - report it, not fix it.
export function warnLines(files: string[], refs: WarnRow[]): string[] {
  const one = refs.length === 1;
  const subject = files.length === 1 ? 'this file' : 'these files';
  return [
    ...(one
      ? [`A DECISION recorded by a person covers ${subject} - '${(refs[0] as WarnRow).heading}', in ${(refs[0] as WarnRow).file}:`, `  "${(refs[0] as WarnRow).first}"`]
      : [`${refs.length} DECISIONS recorded by a person cover ${subject}:`, ...refs.flatMap((r) => ['', `  '${r.heading}', in ${r.file}:`, `    "${r.first}"`])]),
    '',
    one
      ? 'If your change makes that untrue, say so in your answer - this engine cannot rewrite it, only a person can.'
      : 'If your change makes any of those untrue, say so in your answer - this engine cannot rewrite them, only a person can.',
  ];
}
