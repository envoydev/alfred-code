// docs-session-pretool.mts - the PreToolUse route: the first-change hold, the deferred snapshot and the ask and warn lines it hands over.
// A part of docs-session-command.mts.
import path from 'path';
import { docsSessionState } from './docs-session-state.mts';
import type { HookInput, PreferencesSession, Docs, State, ToolInput, Owner, AskRow, WarnRow } from './docs-session-types.mts';
import { createRequire } from 'node:module';
import { MAIN_ACTOR, READ, UNKNOWN_INTERPRETER_WRITE, UNKNOWN_SOURCE_WRITE } from './docs-session-constants.mts';
import { docsOff, gateOf, loadAgent, saveState, toPosix, unWorktree } from './docs-session-store.mts';
import { claimed, log, planDirsOf, recordMoved, recordRun, recordWrite, stashMoves } from './docs-session-record.mts';
import { durableDocFiles, durableOf, isRecomputedRef } from './docs-session-ledger.mts';
import { blockWrite, isUnknown, pluginStateOnly, scratchOnly, toolPaths, unknownRoots, writeTargets } from './docs-session-seats.mts';
import { blockRow, consultedBy, interpreterPathWords, relative, unattendedRow } from './docs-session-writes.mts';
const require = createRequire(import.meta.url);
const MAX_HOLDS = 2;
const INLINE_CHARS = 3000;
// A start the budget cut leaves no snapshot, and with none the Stop docs check never asks (the side review of
// 2026-11-23: a checkout that starts slow every time would never be asked). The main session's first tool calls take it
// again while nothing has written yet - each try cut at DEFERRED_SNAPSHOT_MS, at most DEFERRED_SNAPSHOT_TRIES of them.
const DEFERRED_SNAPSHOT_MS = 4000;
const DEFERRED_SNAPSHOT_TRIES = 2;
// A navigation server's two edit tools (Serena's, I12): each changes a source file, named in `tool_input.relative_path`
// (toolPaths reads it), so its first change is held like an Edit's. The stack ships no server (2026-10-24): the tools are
// matched by name under whatever server the user registered.
const NAV_EDIT = /^mcp__.+__(?:rename_symbol|safe_delete_symbol)$/;
export const deny = (input: HookInput, reason: string, route?: string) => {
  // The PATH line follows the reason's first SENTENCE (preferences-session.js withPathLine): that sentence is the prompt's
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
  // main()'s own gate above), so no extra guard is needed here.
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
    wrote = relative(root, shellWrites.flatMap((x) => (x === UNKNOWN_SOURCE_WRITE ? [`${roots[0]}/*`]
      : x === UNKNOWN_INTERPRETER_WRITE ? unknownRoots(command, roots).map((r) => `${r}/*`) : [x])));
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
  const notPrefs = (f: string | null | undefined): boolean => !prefsDir || !f || path.relative(prefsDir, f).startsWith('..');
  const prefsRef = (c: string): boolean => {
    if (!prefsDir) return false;
    if (!String(c).includes('#') && /\.md$/i.test(String(c))) return !notPrefs(path.resolve(root, String(c)));
    try { const f = docs.findFile(String(c).split('#')[0]); return !!f && !notPrefs(f); } catch { return false; }
  };
  const gate = gateOf(state, input);
  const consults = consultedBy(input, paths, docRoots, docs, planDirsOf(root).map((d) => toPosix(path.relative(root, d)))).filter((c) => !prefsRef(c));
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
  const inRoots = (p: string): boolean => roots.some((x) => p === x || p.startsWith(`${x}/`));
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
  if (docsOff('gate') || gate.consults.length || gate.candidates) { allow(); return; }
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
  const covering = hits.filter((h) => { try { return h.covers && h.covers.length > 0 && docs.matches(h.covers, (targets[0] as string)); } catch { return false; } });
  const first = covering[0];
  const shown = (h: { id: string, chars: number }): string => `${h.id} (${h.chars} chars, \`${READ} show ${h.id}\`)`;
  let reason;
  if (!hits.length) {
    reason = `Docs not read yet in this session. Before changing ${targets[0]}, see what is documented: ${READ} files`;
  } else if (!first) {
    gate.candidates = true;
    saveState(input.session_id, state);
    reason = [
      `Docs not read yet in this session. No section declares ${targets[0]}; these name its words:`,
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
      `Docs not read yet in this session. ${first.id} covers ${targets[0]} - here it is:`,
      '', body, '',
      ...(alsoCovering.length ? [`Also covering it: ${alsoCovering.map(shown).join(', ')}`, ''] : []),
      ...(words.length ? [`Naming its words: ${words.map(shown).join(', ')}`, ''] : []),
      'That is the documented context for this path. Now make the change.',
    ].join('\n');
  }
  log(root, input, { event: 'hold', target: targets[0], offered: hits.map((h) => h.id), via: first ? 'cover' : hits.length ? 'words' : 'none' });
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
