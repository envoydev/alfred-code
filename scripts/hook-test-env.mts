// The containment every hook suite applies before it spawns a hook, and the readers of what the hook answered.
// A suite run from a Claude Code session inherits that session's stack settings, its entrypoint and possibly its project dir. A
// hook that reads one of them judges the runner's install, and a hook that writes lands in the runner's tree or, with
// CLAUDE_PROJECT_DIR pointed at os.tmpdir(), in a stray data folder there.
// So each hook suite calls `isolateHookSuite` once, after its `node:test` import and before any env value is set or copied.
// scripts/run-tests.mts takes the ledger snapshots from here: it fails a whole run that wrote into the checkout's own hook-blocks
// ledger, a suite that skips `isolateHookSuite` and a probe spawned outside one included.
export { checkoutLedgers, scrubbed, strayRoots, strayWrites } from './hook-env-scrub.mts';
export { HOOK_DIRS, LIVE_SESSION_FILE, REVIEW_ROW } from './hook-test-env/constants.mts';
export { emptyAccount, hooksWithout, isolateHookSuite, ledgerSnapshot, reviewedTranscript, statusAccount, testGitEnv } from './hook-test-env/effects.mts';
export { foreignWords, ledgerGrowth, userPick } from './hook-test-env/rows.mts';
export { askText, blockText, contextOf, legacyBlock, verdictOf, verdictResult } from './hook-test-env/verdict.mts';
