#!/usr/bin/env node
// installer-managed - update overwrites local edits; put project policy in a separate hook file.
//
// The gates every stack hook runs before it does anything, kept in ONE file because a copy
// of the same twelve lines inlined in every hook is a chance to drift per hook. The hooks already reach
// siblings this way (an import of a file beside them, `model-windows.json` through `import.meta.dirname`), so this is
// the established shape rather than a new one.
//
// GATE 1 - ALFRED_CODE_HOOKS_OFF. A csv of hook names a project does not want. It replaces the
// guided walk's hooks LAYER: selection used to mean 'do not copy this file', and once the hooks
// arrive through a plugin there is no file to leave out - the whole set ships together and a
// project turns one off by naming it. Matching is exact on the base name, `.js` optional, case and
// surrounding space ignored; a PREFIX never matches, so `guard-secret` does not silence
// `guard-secret-value`.
//
// GATE 2 - the migration window. Between the release that starts shipping hooks through the plugin
// and the update run that prunes the copies, a project can carry BOTH: the copied hook files
// wired in `.claude/settings.json` (or `settings.local.json`) and the same hooks enabled through the plugin. Every guard
// would then fire twice - two denials for one command, two block rows in the ledger, two
// AskUserQuestions. The PLUGIN copy is the one that steps aside, because the copied one is what the
// project's own settings file points at and is the older, already-trusted route.
//
// GATE 3 - retired: the 1.x alias gate, gone once every install moved onto the core.
//
// GATE 4 - a project never set up. A user-scope core enables every hook in EVERY repo the user
// opens, and a repo nobody ran /alfred-code:init in carries none of the rules the guards enforce -
// so a plugin-launched hook there does nothing and writes nothing (no `.alfred/docs/` ledger or
// history in a repo merely opened: R54). Set up means an install record in the project's `.claude/`,
// or its git top level's, or - for a linked worktree - the main checkout's: the stamp, or a copied
// engine. A copied hook is set up by definition. Four guards stay live even there (R86), each
// skipping its block row: what they stop cannot be undone, and a user-scope core is the only guard
// a repo never set up has.
//
// GATE 5 - the hook profile. The core entry's `hook_profile` userConfig (minimal / standard / strict,
// set in /config and stored in the ACCOUNT settings' `pluginConfigs` - never a project file) reaches
// every plugin hook as CLAUDE_PLUGIN_OPTION_HOOK_PROFILE. `minimal` keeps the four PROTECTIVE guards
// and the rule loader (rules-session) only; `standard`, absent or anything unknown is today's set; `strict` is standard with the seeded-off
// switches that are safe on read as on (STRICT_ON - the Stop build check). The project's csv still wins:
// a hook it names stays off under every profile. A copied hook gets no option variable, so it reads
// as standard.
//
// GATE 6 - a Cursor host. Cursor loads Claude Code hooks by default (a compatibility toggle) and turns a
// Claude Stop block into an automatic follow-up with no loop limit, so a hook that asks or blocks can loop
// a Cursor session forever. Under a Cursor PAYLOAD (cursorHost: a `cursor_version` field, or a camelCase
// event name - Claude's are PascalCase) only the four PROTECTIVE guards and rules-session run; every other hook stands down
// silently and writes no ledger row, as under GATE 4. Judged from the payload ALONE, never from the
// environment: a `claude` session in Cursor's integrated terminal inherits Cursor's variables and keeps
// every hook. A hook makes the check itself, right after it parsed its own payload (cursorStandDown), so no
// stdin is read or patched here; anything unparseable is a Claude payload. The plugin's own rows are exec form
// (2026-11-05), which Cursor's schema lacks - a bridge of them runs a bare node that fails open - so in Cursor
// this gate serves the copy route's shell-form rows.
//
// Every gate FAILS OPEN. A hook that cannot read the settings file, or reads junk, runs normally: a
// guard that goes silent on a malformed file is a guard an attacker turns off by corrupting a file.
import { layout } from './hook-prelude-layout.mts';
import type { Blockable, Env, ModeFlags, Payload } from './hook-prelude-types.mts';
import { envOf } from './hook-prelude-gates.mts';
import { autoRunFor } from './hook-prelude-modes.mts';

// What a block leaves on the process (blockVerdict below sets the verdict), and a block site's detail: one
// declaration for every guard that reads them.
declare global
{
  var BLOCK_VERDICT: { decision?: string, reason: string } | undefined;
  var BLOCK_DETAIL: Record<string, unknown> | undefined;
}
// The stack's variables (D4): each winner of `<data root>/variables.json` (else the old variables file), the settings and the linked members' files set on
// the process env once, before any hook reads one - for CLAUDE_PROJECT_DIR, else the project the cwd sits in.
try { if (layout && layout.applyVariables) layout.applyVariables(process.env.CLAUDE_PROJECT_DIR || layout.projectRootOf(process.cwd()).checkout); }
catch { /* the process env as it stands */ }
// STDOUT AND STDERR BLOCK. Node writes a pipe ASYNCHRONOUSLY on macOS, and process.exit() drops whatever the
// pipe has not taken yet: measured 2026-10-10, the secret guard's rewrite of a 100 KB command reached its reader
// as the first 65,536 bytes on Node 22.16 and 22.23 alike (8,192 on 22.16 for a smaller write), unparseable - so
// the harness ran the call unredacted. Every hook and CLI here exits through process.exit, so the streams are
// made blocking before the first write, as Node already makes a terminal: a write returns once the pipe holds
// it. A file is synchronous anyway (nodejs.org/api/process.html, 'A note on process I/O'). `_handle.setBlocking` is libuv's uv_stream_set_blocking,
// the call the set-blocking package makes; a stream without it keeps Node's default. Every hook loads this
// file first, so loading it is the call; a CLI makes it in its main block.
export function blockingStdio(streams: Blockable[] = [process.stdout, process.stderr]): void
{
    for (const s of streams)
    {
        try { if (s && s._handle && typeof s._handle.setBlocking === 'function') s._handle.setBlocking(true); }
        catch { /* a stream that cannot block keeps Node's default */ }
    }
}
blockingStdio();
// Why no fresh-session ask is made for this payload, else '': the project's variable (the mode file's, as the loader set it),
// then auto-run for this prompt - the typed line first (autoRunFor). The v1 session switch file is gone (mode commands v2).
export function compactCause(input?: Payload | null, env: Env = process.env, flags: ModeFlags | null = null): string
{
    try
    {
        if (String(envOf(env, 'AUTO_COMPACT') || '').trim() === '1') return 'project';
        return autoRunFor(input && typeof input === 'object' ? input : {}, env, flags) ? 'auto-run' : '';
    }
    catch { return ''; }
}

// The module's face: its callers name this file, whichever part holds the name.
export { CORE_PLUGIN, PROTECTIVE, SCORING_SKILLS, MODE_LIKE_RE, safeSession } from './hook-prelude-constants.mts';
export { yieldToCopiedTwin, useSession, writeTwinSnapshot, INSTALL_RECORDS, checkoutsOf, neverSetUp } from './hook-prelude-twin.mts';
export { canAsk, guardMode } from './hook-prelude-ask.mts';
export { envOf, hookProfile, profileOff, hookDisabled, partOff } from './hook-prelude-gates.mts';
export { HOOK_PROFILES, HOOK_RENAMED, PART_SWITCHES } from './hook-prelude-constants.mts';
export { switchOn, proseOf, skillCopyState, oursLoadable, scoringLevel, scoringRounds, scoringEnd, scoringStall, scoringFloor,
    scoringOutputs, scoringHeldFile, scoringNotedFile, scoringState, stackNamed, producerMarks,
    sweepScoringFolders } from './hook-prelude-scoring.mts';
export { PLAN_READERS, SCORING_PHRASES, STACK_RE } from './hook-prelude-scoring-constants.mts';
export { unreadable, printMode, cursorHost, pushLine, GUARD_CLASSES, classOf, guardLevel, SECRET_SHAPE, redactShapes, joinLines } from './hook-prelude-host.mts';
export { nobodyCanAnswer, presenceOf, typedPresence, forgetPresence,userAway, heardLately, awayNow, unattended, unattendedStrict, backSince } from './hook-prelude-presence.mts';
export type { Presence } from './hook-prelude-presence.mts';
export { IDLE_GAP_MS, SESSION_ID_RE, SHORT_LIVED_MAX_S, ASKED_PREFIX } from './hook-prelude-constants.mts';
export { idleFloor, isIdleNotice, localOnlyRow, idleByTiming } from './hook-prelude-idle.mts';
export { shortLivedLinks, withoutShortLived } from './hook-prelude-links.mts';
export { transcriptField, harnessPrompt, askTimedOut } from './hook-prelude-transcript.mts';
export { ASK_TIMEOUT_RE, AWAY_AFTER_MS } from './hook-prelude-transcript-constants.mts';
export { autoRunStanding, autoLasts, approvalStamp, autoStampLive } from './hook-prelude-approval.mts';
export { byUser, answerSource, typedAutoEvent } from './hook-prelude-answers.mts';
export { autoStampVerified } from './hook-prelude-proof.mts';
export { otherSessionLive, autoRunRefusal, autoRunFor } from './hook-prelude-modes.mts';
export { FLOW_FAMILY_RE } from './hook-prelude-constants.mts';
export { isSwitchAlone, modeFlags } from './hook-prelude-flags.mts';
export { pluginWalkNow, runMarkerFile, writeRunMarker } from './hook-prelude-flow.mts';
export { COMPACT_SAID } from './hook-prelude-constants.mts';
export { flowEndStep, pluginWalkOf, runMarkerSkill } from './hook-prelude-walk.mts';
export { actOf, runIdOf, parkedFile, parkAct, parkedAt, parkedRows, parkedHeldFile, clearParked } from './hook-prelude-park.mts';
export { verdictFields, blockVerdict, askOrBlock, blockExitCode, cursorStandDown, standDown } from './hook-prelude-verdict.mts';
export { stopHoldOut, stopMarkerFile, stopHeldThisCycle, markStopHeld, STALE_MS, SWEEP_EVERY_MS, sweepStamp, leavesProject, sweepStale, capLog } from './hook-prelude-stop.mts';
export { reviewTargets, reviewCovers, briefTargets, REVIEW_SNAPSHOT, snapshotReview, readReviewSnapshots, heldByReview } from './hook-prelude-review.mts';
export { SCAN_LIMITS, REVIEW_SKILL, REVIEW_SEAT, REVIEW_PROOF, HOUSE_DASH } from './hook-prelude-constants.mts';
export { tempRoots, gitSafe, askTimeoutMarker } from './hook-prelude-git.mts';
export { toolResultOf, declinedByUser } from './hook-prelude-results.mts';
export { scanBudget } from './hook-prelude-scan.mts';
export { bareSkill, reviewKind, QUALITY_TOPICS, qualityParts, outcomeParts, reviewsMet, reviewsAsked, reviewsRead, codeReviewCall, reviewProof } from './hook-prelude-words.mts';
