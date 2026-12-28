// preferences-session.js - PreToolUse (Read|Grep|LSP|Write|Edit|MultiEdit|NotebookEdit|Skill, the navigation server's two
// edit tools and five lookups, a filesystem server's five write tools, a forge server's calls, and the shell route) + SessionStart + SubagentStart + UserPromptExpansion (the typed runs).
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
// handed over, or read WHOLE by the actor (a Read with no range, a `cat` of it, a `docs.js show` of each of its
// sections), is marked in the actor's own
// record, <data root>/state/sessions/preferences-<session>-<actor>.json (preferences-session-marks.mts) - the OS temp dir when that cannot be written,
// and no hold at all (a one-line note instead) when neither can. A /clear starts a new conversation, so a SessionStart
// with the source `clear` deletes that actor's marks. A compaction keeps them (the hold fires once per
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
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { HookInput, Prelude, Session } from './preferences-session-types.mts';
import { layout, prelude } from './preferences-session-base.mts';
import { onCall } from './preferences-session-calls.mts';
import { EVENT, HOOK, RUN_KEYS } from './preferences-session-consts.mts';
import { releaseRecord } from './hook-lock.mts';
import { recordFiles } from './preferences-session-marks.mts';
import { ownerOf } from './preferences-session-members.mts';
import { contextOf, real } from './preferences-session-paths.mts';
import { pathLine, replyOf } from './preferences-session-reply.mts';
import { onSeatStart, onStart, onTyped } from './preferences-session-starts.mts';
import { posix } from './preferences-session-text.mts';
// The docs-session hook reads a call's member and its PATH line through this module.
export { ownerOf } from './preferences-session-members.mts';
export { pathLine, withPathLine } from './preferences-session-reply.mts';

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

function readInput(): HookInput | null {
  let input: unknown;
  try { input = JSON.parse(fs.readFileSync(0, 'utf8') || '{}'); } catch { return null; }
  return input && typeof input === 'object' ? input : null;
}
// The run's session, or null where a member's own off-list switches the hook off: nothing is read or written past its off.
function sessionOf(input: HookInput): Session | null {
  const start = path.resolve(process.env.CLAUDE_PROJECT_DIR || input.cwd || process.cwd());
  const base = contextOf(start);
  const hasMembers = Boolean(layout?.hasMembers?.(start));
  const owner = hasMembers && input.hook_event_name === EVENT.call ? ownerOf(input, start) : null;
  const member = owner?.member ?? null;
  if (member && layout) layout.enterMember(member.root);
  try { if (member && (prelude() as Prelude).hookDisabled(HOOK)) return null; } catch { /* no prelude: the hold runs */ }
  const name = member ? posix(path.relative(real(start), member.root)) : '';
  const ctx = member ? Object.assign(contextOf(member.root), { ledger: base.home, member: name }) : base;
  // The session's own scratch (exempt): its id and the harness's scratchpad folder, absent when the session has none.
  ctx.sid = typeof input.session_id === 'string' ? input.session_id : '';
  ctx.scratchpad = typeof input.scratchpad_dir === 'string' && path.isAbsolute(input.scratchpad_dir) ? input.scratchpad_dir : '';
  // The documented examples spell one seat 'agent-abc123' on one event and 'abc123' on another (docs-session-store.mts
  // agentKey), so the prefix is dropped: the start's marks must reach the seat's own Reads.
  const actor = input.agent_id ? String(input.agent_id).replace(/^agent-/, '') : 'main';
  const files = Object.assign(recordFiles(base, input.session_id, member ? `${actor}-m-${member.key}` : actor), { strip: member && RUN_KEYS });
  return { input, start, base, ctx, owner, isMember: Boolean(member), hasMembers, actor, files, reply: replyOf(member ? pathLine(name) : '') };
}
const HANDLERS = new Map<string, (s: Session) => void>([[EVENT.start, onStart], [EVENT.seat, onSeatStart], [EVENT.typed, onTyped], [EVENT.call, onCall]]);
function main(): void {
  try { (prelude() as Prelude).blockingStdio(); } catch { /* no prelude: the default stdio */ }
  const input = readInput();
  if (!input) return;
  let cursorOff = false;
  try { cursorOff = (prelude() as Prelude).cursorStandDown(input, ENTRY_FILE); } catch { /* no prelude: run */ }
  if (cursorOff) return;
  const session = sessionOf(input);
  if (!session) return;
  HANDLERS.get(String(input.hook_event_name))?.(session);
  session.reply.settle();
}

// The run starts after module evaluation, so a later require of this file never meets a main still running. shell-guards
// awaits `ran` when it runs this guard in-process.
export const ran: Promise<void> | undefined = IS_MAIN ? Promise.resolve().then(() =>
{
  try { main(); } catch { /* fail open: a hand-over hook never blocks on its own error */ }
  finally { releaseRecord(); }
}) : undefined;
