// preferences-session.js - PreToolUse (Read|Grep|LSP|Write|Edit|MultiEdit|NotebookEdit|Skill, the navigation server's two
// edit tools and five lookups, and the shell route) + SessionStart + SubagentStart + UserPromptExpansion (the typed runs).
// The user's preferences docs under <docs-path>/preferences/ bind the work (alfred-preferences.md names them and says when
// each is read - the user's ruling of 2026-10-21: one pointer rule and this hook, nothing inlined in an always-on rule).
// A rule asks the model to read; this hook makes the read happen at the moments that need it:
//   - the FIRST file edit of each actor (the main session, and each seat by its agent_id) waits until the code docs
//     that exist were read - the entries of PERSONAL-CODE-PREFERENCES.md and ARCHITECTURE-PREFERENCES.md whose Scope:
//     reaches the target (or every target: a plain area, or none), and the sections of PROJECT-CODE-PREFERENCES.md that
//     cover it (a later edit a not-yet-handed entry or section reaches waits again);
//   - the FIRST git write of each actor (a call that moves the index, the tree, a ref or a stash, makes a branch, a tag
//     or a release, or a `gh pr merge` / `gh pr create`) waits until GIT-PREFERENCES.md was read;
//   - a solution designer, a verifier, the three finding seats and the output scoring (JUDGE) hold no edit tool (verified
//     against meta/seat-tools.json), so no edit hold fires for them: each is handed the code docs at its SubagentStart,
//     marked in its record, and what one room could not hold comes with its first reads - each Read, Grep or LSP call
//     outside the preferences folder, navigation-server symbol lookup, or shell read of a file (`cat`, `sed`, `grep` ...)
//     runs with the next part as context, until every entry has come (the user's rulings of 2026-10-22; a Grep or a shell
//     grep is also told to locate through the navigation server). A bare seat name counts only where the install stamp
//     records its copy - a project's own agent of that name is no stack seat;
//   - the main session's RUN - the last capture-, loop-, task-, issue- or mode- skill, review-code or review-security (or a
//     built-in code-review / security-review the user types) it
//     started, until the user's next typed turn (a go-on reply such as 'continue' is none), typed (UserPromptExpansion: a typed command makes no Skill call) or called (Skill) - is kept in its
//     record: a review run's first Skill call runs with the code docs as context, a typed one is handed them at its
//     expansion, and its first reads bring the rest; the architecture analyzer is handed the architecture doc alone at its
//     start only inside an architecture quality run - the map capture dispatches it to describe the code as it is.
// The hold HANDS THE DOCS OVER in its denial (the docs-session gate's pattern), so a retry is all it costs: the user's own
// two docs' entries (each without its Check: line), then the project doc's covering and cover-less sections; the git doc
// read live, its locked entries first AS THE SEED STATES THEM (an edited copy is named, never handed over as locked).
// Both holds share ONE room of INLINE_CAP, git first; a user's entry that does not fit waits for the retry, which hands
// it over (the docs after it waiting too), and the project doc's rest is named as a `docs.js show` line or a Read. A doc
// handed over, or read WHOLE by
// the actor (a Read with no range, a `cat` of it, a `docs.js show` of each of its sections), is marked in the actor's own
// record, <data root>/state/sessions/preferences-<session>-<actor>.json - the OS temp dir when that cannot be written,
// and no hold at all (a one-line note instead) when neither can. A /clear starts a new conversation, so a SessionStart
// with the source `clear` deletes that actor's marks. A compaction keeps them (since 31fc5c44e: the hold fires once per
// session): it drops only a member record's push mark `entered` (`dropMembers`, so a member's entry pieces ride its next
// call again), keeps the run and a seat's architecture hand-over, and adds a note naming the docs read before it (a seat's
// own compaction runs the SessionStart hooks inside the seat, with its agent_id - only its record is touched).
// PERSONAL-PREFERENCES.md - how the user wants the assistant to work (the user's ruling of 2026-10-21) - binds the MAIN
// session's every turn, so it is PUSHED at every main SessionStart whatever the source (startup, resume, clear, compact,
// fork - so it is back after each compaction), comments dropped and cut at PUSH_CAP with a Read line for the rest. A seat
// answers the main session, never the user: nothing is pushed into one.
// The docs are found from the session's folder up (a subfolder start, a monorepo package) and, for a linked worktree whose
// docs are git-ignored, in the main checkout (hook-prelude.mts checkoutsOf). A doc that is a link is never read: a cloned
// repo could point one at a credential store. A target in a seat's `.claude/worktrees/<n>/` is judged as the project path
// it mirrors. Edits outside the project, under the data root and the docs root (bar the plan folders), .claude/ and .git/
// are no code change. It holds with nobody at the terminal too: the hold asks nothing, it only hands content over.
// Fail-open: any error passes the call.
import fs, { existsSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'node:url';
import type { Context, Doc, EntryPush, HookInput, Marks, Prelude, RecordFiles, SeatDocs } from './preferences-session-types.mts';
import { codeNeeds, codeReason, docRead, gitReason } from './preferences-session-needs.mts';
import { ARCH_SEAT, CODE_DOCS, CODE_MIN_ROOM, DESIGN_RUN, EDIT_TOOLS, FS_COPY, FS_DRY_RUN, FS_PATH_KEYS, FS_WRITE, GIT_DOC, GREP_STEER, INLINE_CAP, JUDGE, NAV_EDIT, NAV_READ, PERSONAL_DOC, READ_PATH, partsMarked, runKinds } from './preferences-session-consts.mts';
import { inPrefs, readDoc } from './preferences-session-docs.mts';
import { blockRow, dropRecord, loadMarks, readMarks, recordFiles, saveMarks } from './preferences-session-marks.mts';
import { forgeLib, layout, prelude, shellReader } from './preferences-session-base.mts';
import { recordRun, runLive, runOf, seatDocs, seatGetsPush, stackSeat } from './preferences-session-seats.mts';
import { contextOf, exempt, isShell, posix, real, relOf } from './preferences-session-paths.mts';
import { NO_ORDER_SEAT, RUN_KEYS, compactNote, dropMembers, entryPieces, hostText, memoryText, ownerOf, personalPush, seatOf, seatPush, toolsText } from './preferences-session-push.mts';
import { gitWrites, mcpGitWrite, shellMarks, shellReads, shellTargets } from './preferences-session-shell.mts';
export { GIT_DOC, PERSONAL_DOC, PUSH_CAP, INLINE_CAP } from './preferences-session-consts.mts';
export { contextOf, relOf, exempt } from './preferences-session-paths.mts';
export { clean, scopeOf, parseDoc } from './preferences-session-docs.mts';
export { gitWrites, shellReads } from './preferences-session-shell.mts';
export { seatGetsPush } from './preferences-session-seats.mts';
export { personalPush, MEMORY_ROOM, memoryLine, hostLines, ownerOf } from './preferences-session-push.mts';

const ENTRY_FILE = fileURLToPath(new URL('./preferences-session.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(ENTRY_FILE);
const require = createRequire(import.meta.url);

// STACK HOOK GATES - they live in hook-prelude.mts, whose header lists them, never inlined in every
// hook. Fail-open on purpose - no prelude, no project dir or a malformed settings file all leave
// this hook running.
if (IS_MAIN) {
  let off = false;
  try { off = (require('./hook-prelude.mts') as Prelude).standDown('preferences-session'); } catch { /* an install without the prelude runs the hook */ }
  // Outside the try: the dispatchers run this file in-process, where that catch would swallow the exit.
  if (off) process.exit(0);
}

// ta-M4 (T10 live check, 2026-11-04, Claude Code 2.1.318): one message's parallel Reads run their PreToolUse hooks at
// once, so two calls could each load the record before either saved it and hand a judge the same docs twice (or drop
// each other's read marks). A PreToolUse call's load - decide - save runs under a lock beside the record: a second call
// waits for the first's save. A lock older than LOCK_STALE_MS is a dead call's and is taken over; one not had within
// LOCK_WAIT_MS leaves the call unlocked, as every call ran before.
const LOCK_WAIT_MS = 3000;
const LOCK_STALE_MS = 10000;
let heldLock: { lock: string, id: string } | null = null;
function lockRecord(files: string[]): boolean {
  const id = `${process.pid}-${crypto.randomBytes(4).toString('hex')}`;
  const pause = (ms: number) => { try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); } catch { /* no wait: try again at once */ } };
  for (const file of files) {
    const lock = `${file}.lock`;
    try { fs.mkdirSync(path.dirname(lock), { recursive: true }); } catch { continue; }
    const deadline = Date.now() + LOCK_WAIT_MS;
    for (;;) {
      try { fs.writeFileSync(lock, id, { flag: 'wx' }); heldLock = { lock, id }; return true; }
      catch (e) {
        if (!e || (e as NodeJS.ErrnoException).code !== 'EEXIST') break;   // this place takes no lock: the next one
        // The entry itself is read, never what it links to: a link to nothing is held to the create above and gone to a stat.
        let age = 0;
        try { age = Date.now() - fs.lstatSync(lock).mtimeMs; } catch { /* released meanwhile: tried again until the deadline */ }
        if (age > LOCK_STALE_MS) { try { fs.unlinkSync(lock); } catch (err) { if ((err as NodeJS.ErrnoException).code !== 'ENOENT') break; } continue; }   // one that cannot go: the next place
        if (Date.now() > deadline) return false;
        pause(15);
      }
    }
  }
  return false;
}
function releaseRecord() {
  if (!heldLock) return;
  const { lock, id } = heldLock;
  heldLock = null;
  try { if (fs.readFileSync(lock, 'utf8') === id) fs.rmSync(lock, { force: true }); } catch { /* gone already */ }
}

// A chat design load's hand-over (DESIGN_RUN): the code docs in one room as additionalContext, no permission decision, the
// marks only what was pasted whole, so the actor's first scoped edit still hands the rest.
function designPush(ctx: Context, files: RecordFiles, marks: Marks, event: string): void {
  const needs = codeNeeds((CODE_DOCS.map((d) => readDoc(ctx, d)).filter(Boolean) as Doc[]), marks, [], true);
  if (!needs.length) return;
  const c = codeReason(ctx, needs, [], INLINE_CAP, true, 'design');
  for (const k of c.marks) marks[k] = true;
  saveMarks(files, marks);
  emit(event, { additionalContext: c.text });
}

let PATH_LINE = '';
export const pathLine = (T: string) => `Project ${T} - paths below are from ${T}/.`;
// The PATH line goes after the first SENTENCE of a hold's reason - the prompt's one-sentence summary, which says what is held and
// names no path - so it still comes before the member-relative paths it governs (the docs-session hold's reasons open with
// 'Docs not read yet in this session.' and name the target after it). A reason whose first line holds no sentence end (this
// file's holds open with one line ending in a colon) takes the line after its first line; a one-line reason, at its end.
const SENTENCE_END_RE = /[.!?](?=\s|$)/;
export function withPathLine(reason: string, line: string): string {
  if (!line) return reason;
  const lineEnd = reason.indexOf('\n');
  const head = lineEnd < 0 ? reason : reason.slice(0, lineEnd);
  const end = SENTENCE_END_RE.exec(head);
  if (lineEnd < 0 && !end) return `${reason}\n${line}`;
  const cutAt = end ? end.index + 1 : lineEnd;
  const rest = reason.slice(cutAt).replace(/^[ \t]+/, '');
  return `${reason.slice(0, cutAt)}\n${line}${rest && !rest.startsWith('\n') ? '\n' : ''}${rest}`;
}
// Stage 6: the pieces an actor entering a member is still owed ride the one reply - a denial while the whole stays within
// INLINE_CAP, else an additionalContext of ENTRY_ROOM (the first piece always goes); each is marked once written.
let PUSH: EntryPush | null = null, WROTE = false; const ENTRY_ROOM = 3600;
// The hold denies in every mode (hooks audit 2026-11-29 B12-PS1): it hands the docs over in its reason and marks them handed
// before it answers, so a prompt would let a Yes run the change before the docs reach the model and a No drop them (a No drops
// an ask's additionalContext). ALFRED_CODE_GUARD_ASK=0 for this one call, as the fresh-session hold's denyOnly does; with no
// prelude the hold is the same deny.
const DENY_ONLY_ENV = Object.freeze({ ALFRED_CODE_GUARD_ASK: '0' });
function holdCall(input: HookInput | undefined, text: string | undefined): void {
  const p = prelude();
  if (p && p.askOrBlock && input) { p.askOrBlock(input, text, { guard: 'preferences-session', cls: 'route', route: 'read the preferences this reason hands over, then repeat the call', env: { ...process.env, ...DENY_ONLY_ENV } }); return; }
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: text } })); // guard-ask fallback: no prelude
}
function emit(event: string, extra: { block?: boolean, additionalContext?: string, permissionDecisionReason?: string }, input?: HookInput): void {
  const { block, ...fields } = extra;
  const at: 'permissionDecisionReason' | 'additionalContext' = fields.permissionDecisionReason ? 'permissionDecisionReason' : 'additionalContext';
  const keys = [];
  for (const [key, t] of (PUSH && event === 'PreToolUse' && PUSH.pieces) || []) {
    const next = fields[at] ? `${fields[at]}\n\n${t}` : t;
    if (next.length > (at === 'additionalContext' ? ENTRY_ROOM : INLINE_CAP) - PATH_LINE.length - 1 && (keys.length || fields[at])) break;
    fields[at] = next; keys.push(key);
  }
  // A hold's PATH line follows the reason's first sentence (withPathLine): that sentence is the prompt's summary, so it must say
  // what is held, while the line still comes before the paths it governs.
  for (const k of (['permissionDecisionReason', 'additionalContext'] as ('permissionDecisionReason' | 'additionalContext')[])) {
    if (!PATH_LINE || !fields[k]) continue;
    fields[k] = block && k === 'permissionDecisionReason' ? withPathLine(fields[k], PATH_LINE) : `${PATH_LINE}\n${fields[k]}`;
  }
  if (block) holdCall(input, fields.permissionDecisionReason);
  else process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: event, ...fields } }));
  WROTE = true;
  if (keys.length) { const push = (PUSH as EntryPush); push.marks.entered = keys.length === push.pieces.length || [...push.sent, ...keys]; saveMarks(push.files, push.marks); }
}

// A read that brings the next part of the docs `seat` names, as context beside it; false once every entry has come, or once the main session's review
// run has ended (its record then drops the run, so no later read reads the transcript again).
function seatHold(ctx: Context, input: HookInput, files: RecordFiles, marks: Marks, seat: SeatDocs, grep: boolean): boolean {
  const docs = (seat.defs.map((d) => readDoc(ctx, d)).filter(Boolean) as Doc[]);
  const needs = codeNeeds(docs, marks, [], true);
  if (!needs.length) return false;
  if (!input.agent_id && !runLive(marks)) {
    delete marks.run; delete marks.parts; delete marks.part; delete marks.runAt; delete marks.runFile; delete marks.runId;
    saveMarks(files, marks);
    return false;
  }
  const c = codeReason(ctx, needs, [], INLINE_CAP, true, 'read', seat.kind);
  for (const k of c.marks) marks[k] = true;
  if (!saveMarks(files, marks)) {
    emit('PreToolUse', { additionalContext: `preferences-session could not keep its read record, so it holds nothing - read ${needs.map((n) => n.doc.rel).join(', ')} before your findings.` });
    return true;
  }
  const text = grep ? `${c.text}\n${GREP_STEER}` : c.text;
  blockRow(ctx, input, 'read', text, { mode: 'context' });
  emit('PreToolUse', { additionalContext: text });
  return true;
}
function main(): void {
  try { (prelude() as Prelude).blockingStdio(); } catch { /* no prelude: the default stdio */ }
  let input;
  try { input = JSON.parse(fs.readFileSync(0, 'utf8') || '{}'); } catch { return; }
  if (!input || typeof input !== 'object') return;
  let cursorOff = false;
  try { cursorOff = (prelude() as Prelude).cursorStandDown(input, ENTRY_FILE); } catch { /* no prelude: run */ }
  if (cursorOff) return;
  const start = path.resolve(process.env.CLAUDE_PROJECT_DIR || input.cwd || process.cwd());
  const base = contextOf(start);
  const members = layout && layout.hasMembers && layout.hasMembers(start);
  const owner = members && input.hook_event_name === 'PreToolUse' ? ownerOf(input, start) : null;
  const member = owner && owner.member;
  if (member && layout) layout.enterMember(member.root);   // the member's docs root and off-list; nothing read or written past its off
  try { if (member && (prelude() as Prelude).hookDisabled('preferences-session')) return; } catch { /* no prelude: the hold runs */ }
  const ctx = member ? Object.assign(contextOf(member.root), { ledger: base.home, member: posix(path.relative(real(start), member.root)) }) : base;
  if (member) PATH_LINE = pathLine(String(ctx.member));
  // the session's own scratch (exempt): its id and the harness's scratchpad folder, absent when the session has none
  ctx.sid = typeof input.session_id === 'string' ? input.session_id : '';
  ctx.scratchpad = typeof input.scratchpad_dir === 'string' && path.isAbsolute(input.scratchpad_dir) ? input.scratchpad_dir : '';
  // The documented examples spell one seat 'agent-abc123' on one event and 'abc123' on another (docs-session-store.mts
  // agentKey), so the prefix is dropped: the start's marks must reach the seat's own Reads.
  const actor = input.agent_id ? String(input.agent_id).replace(/^agent-/, '') : 'main';
  const files = Object.assign(recordFiles(base, input.session_id, member ? `${actor}-m-${member.key}` : actor), { strip: member && RUN_KEYS });
  if (input.hook_event_name === 'SessionStart') {
    if (members && /^(?:clear|compact)$/.test(input.source)) dropMembers(files, input.source === 'compact');
    // A /clear starts a new conversation: the record goes. A compaction keeps it, the run and a seat's architecture
    // hand-over with it (A4): the read hold fires once per session, and the start adds a note naming what was read.
    if (input.source === 'clear') dropRecord(files);
    const note = input.source === 'compact' ? compactNote(loadMarks(files)) : '';
    if (input.agent_id) {
      // a seat's own compaction: the personal doc is the main session's, the seat's tool order is its own
      const tools = input.agent_type && !NO_ORDER_SEAT.test(String(input.agent_type)) ? toolsText(ctx, seatOf(ctx, input.agent_type)) : '';
      const text = [tools, hostText(), note].filter(Boolean).join('\n\n');
      if (text) emit('SessionStart', { additionalContext: text });
      return;
    }
    // The personal doc leads: in an output Claude Code caps, the tools line is the part to lose; the host lines are short.
    const personal = personalPush(ctx);
    const rest = [personal, toolsText(ctx, null), hostText(), note].filter(Boolean).join('\n\n');
    const memory = memoryText(ctx, rest ? rest.length + 2 : 0);
    const text = [rest, memory].filter(Boolean).join('\n\n');
    // A measurement, never a block (`mode`): the usage analyzer's preferences claim reads it (item 7, 2026-10-25).
    if (personal) blockRow(ctx, input, 'preferences-push', `probe: preferences-push - ${PERSONAL_DOC.file}, ${personal.length} chars`, { mode: 'probe' });
    if (text) emit('SessionStart', { additionalContext: text });
    return;
  }
  if (input.hook_event_name === 'SubagentStart') {
    const resolved = seatOf(ctx, input.agent_type);
    const tools = NO_ORDER_SEAT.test(String(input.agent_type || '')) ? '' : toolsText(ctx, resolved);
    const main = loadMarks(recordFiles(ctx, input.session_id, 'main'));
    // The architecture seat outside an architecture run keeps getting nothing (the user's ruling of 2026-10-22); every other
    // seat that can write gets the code docs and, with an agent_id, the read mark.
    const stack = stackSeat(ctx, input.agent_type);
    const named = ARCH_SEAT.test(stack) || JUDGE.test(stack);
    const seat = seatDocs(ctx, input.agent_type, runKinds(main.run, partsMarked(main)).arch && runLive(main))
      || (!named && seatGetsPush(resolved, input.agent_type) ? { defs: CODE_DOCS, kind: 'code', hold: 'edit' } : null);
    const docs = seat ? seatPush(ctx, input.agent_id ? files : null, seat, seat.kind === 'architecture' ? { arch: true } : {}) : '';
    const text = [docs, tools, hostText()].filter(Boolean).join('\n\n');
    if (text) emit('SubagentStart', { additionalContext: text });
    return;
  }
  if (input.hook_event_name === 'UserPromptExpansion') {
    // A typed run emits no Skill call: it is recorded here, and a typed review is handed the code docs as a seat is.
    const run = input.agent_id ? '' : runOf(input.command_name);
    if (!run) return;
    const was = loadMarks(files);
    recordRun(was, run, input);
    saveMarks(files, was);
    if (DESIGN_RUN.test(run)) { designPush(ctx, files, was, 'UserPromptExpansion'); return; }
    if (!runKinds(run, partsMarked(was)).review) return;
    const text = seatPush(ctx, files, { defs: CODE_DOCS, kind: 'code' });
    if (text) emit('UserPromptExpansion', { additionalContext: text });
    return;
  }
  if (input.hook_event_name !== 'PreToolUse') return;
  const name = String(input.tool_name || '');
  const t = input.tool_input || {};
  const cwd = typeof input.cwd === 'string' && input.cwd ? path.resolve(start, input.cwd) : start;
  lockRecord(files);
  const marks = loadMarks(files);
  const was = member ? loadMarks(recordFiles(base, input.session_id, actor)) : null;
  if (was) for (const k of RUN_KEYS) { if (was[k] === undefined) delete marks[k]; else marks[k] = was[k]; }   // the run is the start's
  if (member && marks.entered !== true) PUSH = entryPieces(ctx, base, input, files, marks);
  const mark = (keys: string[]) => { const fresh = keys.filter((k) => !marks[k]); if (!fresh.length) return; for (const k of fresh) marks[k] = true; saveMarks(files, marks); };
  // Who reads against the docs: a seat by its type, the main session while a review run is on.
  const reader = () => (input.agent_id ? seatDocs(base, input.agent_type, !!marks.arch)
    : runKinds(marks.run, partsMarked(marks)).review ? { defs: CODE_DOCS, kind: 'code' } : null);

  if (name === 'Skill') {
    const run = input.agent_id ? '' : runOf(t.skill);
    if (!run) return;
    recordRun(marks, run, input);
    saveMarks(files, marks);
    if (DESIGN_RUN.test(run)) { designPush(ctx, files, marks, 'PreToolUse'); return; }
    if (!runKinds(run, partsMarked(marks)).review) return;
    const needs = codeNeeds((CODE_DOCS.map((d) => readDoc(ctx, d)).filter(Boolean) as Doc[]), marks, [], true);
    if (!needs.length) return;
    const c = codeReason(ctx, needs, [], INLINE_CAP, true, 'review');
    // the docs ride the review call as context (card item 13: a refusal cost a retry), its later parts with the run's reads
    // (seatHold); the call's id stays, so another hook's refusal of it still ends the run
    for (const k of c.marks) marks[k] = true;
    if (!saveMarks(files, marks)) {
      emit('PreToolUse', { additionalContext: `preferences-session could not keep its read record, so it holds nothing - read ${needs.map((n) => n.doc.rel).join(', ')} before this review.` });
      return;
    }
    blockRow(ctx, input, 'review', c.text, { mode: 'context' });
    emit('PreToolUse', { additionalContext: c.text });
    return;
  }

  if (READ_PATH.has(name) || NAV_READ.test(name)) {
    if (name === 'Read') mark(readMarks(ctx, t, cwd));
    if (READ_PATH.has(name)) {
      const raw = t[(READ_PATH.get(name) as string)];
      const p = typeof raw === 'string' && raw ? real(path.resolve(cwd, raw)) : '';
      if (name === 'Read' && !p) return;
      if (p && inPrefs(ctx, p)) return;   // the docs themselves, the ancestors' included, are never held
    }
    const seat = reader();
    if (seat) seatHold(ctx, input, files, marks, seat, name === 'Grep');
    return;
  }

  let editTargets: string[] = [];
  let gitWrite = false;
  if (EDIT_TOOLS.test(name)) {
    const p = typeof t.file_path === 'string' && t.file_path ? t.file_path : typeof t.notebook_path === 'string' ? t.notebook_path : '';
    if (p) editTargets = [(owner && owner.file) || path.resolve(cwd, p)];
  } else if (NAV_EDIT.test(name)) {
    if (typeof t.relative_path === 'string' && t.relative_path) editTargets = [(owner && owner.file) || path.resolve(start, t.relative_path)];
  } else if (isShell(name) && shellReader) {
    const command = typeof t.command === 'string' ? t.command : '';
    if (!command) return;
    const targets = owner ? owner.targets : shellTargets(command, cwd);
    mark(shellMarks(ctx, command, targets, cwd));
    // A seat's `cat` or `grep` of code reads as its Read does (the user's ruling of 2026-10-22).
    const seat = reader();
    const reads = seat ? shellReads(ctx, command, cwd) : null;
    if (reads && seatHold(ctx, input, files, marks, (seat as SeatDocs), reads.grep)) return;
    editTargets = targets;
    gitWrite = owner ? owner.git : gitWrites(command, cwd);
  } else if (FS_WRITE.test(name)) {
    if (FS_DRY_RUN.test(name) && t.dryRun === true) return;
    const written = (FS_COPY.test(name) ? ['destination'] : FS_PATH_KEYS).map((k) => t[k]).filter((p) => typeof p === 'string' && p);
    if (!written.length) return;
    editTargets = owner && owner.targets.length ? owner.targets : owner && owner.file ? [owner.file] : written.map((p) => path.resolve(cwd, p));
  } else if (/^mcp__/.test(name) && forgeLib) {
    gitWrite = mcpGitWrite(input);
    if (!gitWrite) return;
  } else return;

  const editing = ((editTargets.filter((p) => !exempt(ctx, p)).map((p) => relOf(ctx, p))) as string[]);
  const reasons = [];
  const handed = [];
  const kinds = [];
  const docsNamed = [];
  let room = INLINE_CAP;
  if (gitWrite && !marks[GIT_DOC.key]) {
    const doc = readDoc(ctx, GIT_DOC);
    if (doc && !docRead(doc, marks)) {
      const g = gitReason(doc, room);
      reasons.push(g.text); handed.push(GIT_DOC.key); kinds.push('git'); docsNamed.push(doc.rel);
      room -= g.used;
    }
  }
  if (editing.length) {
    const docs = (CODE_DOCS.map((d) => readDoc(ctx, d)).filter(Boolean) as Doc[]);
    const needs = codeNeeds(docs, marks, editing, false);
    if (needs.length && room >= CODE_MIN_ROOM) {
      const c = codeReason(ctx, needs, editing, room, room === INLINE_CAP);
      reasons.push(c.text); handed.push(...c.marks); kinds.push('code'); docsNamed.push(...needs.map((n) => n.doc.rel));
    }
  }
  if (!reasons.length) return;
  for (const k of handed) marks[k] = true;
  if (!saveMarks(files, marks)) {
    // Nowhere to keep the record: a hold here would repeat at every call, so the call passes with the docs named.
    emit('PreToolUse', { additionalContext: `preferences-session could not keep its read record, so it holds nothing - read ${docsNamed.join(', ')} before this change.` });
    return;
  }
  emit('PreToolUse', { block: true, permissionDecisionReason: reasons.join('\n\n') }, input);
  blockRow(ctx, input, kinds.join('+'), reasons.join('\n\n'));
}

// The run starts after module evaluation, so a later require of this file never meets a main still running. shell-guards
// awaits `ran` when it runs this guard in-process.
export const ran: Promise<void> | undefined = IS_MAIN ? Promise.resolve().then(() =>
{
  try { main(); if (PUSH && !WROTE) emit('PreToolUse', { additionalContext: '' }); } catch { /* fail open: a hand-over hook never blocks on its own error */ }
  finally { releaseRecord(); }
}) : undefined;
