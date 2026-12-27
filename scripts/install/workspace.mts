// WORKSPACE LAYERING (spec docs: workspace layering design, section 2.1). A workspace ROOT folder holds an Alfred
// install, and the child projects under it hold their own installs that inherit the root's set and can ignore parts
// of it. Each project records its place in the tree in ONE machine-local record, `<data root>/workspace.json` (spec:
// the workspace.json design, 2026-11-10), read through the one reader `stack/hooks/workspace-file.mts`:
//
//   parent    a run of `..` segments, so moving the whole tree keeps it valid - or role `root` / `standalone`, never both
//   above     the nearest stamped folder above when the role was last answered (a `..` run, or `none`) - update's tree-change test
//   children  direct children only, relative, `/` separated
//   ignore    category -> names: an inherited item this project leaves out (never its own)
//
// The old line file `<data root>/workspace` is still read, and converted at this installer's next write of the record:
// the writer folds it in, renames workspace.json into place and deletes it. An unknown key is kept and named; an invalid
// value is kept, never applied, until a mutation sets its key. A garbage workspace.json (not JSON) is never written over:
// every read of it here asks nothing and names it once. Every write takes `<data root>/workspace.lock` (created with
// `wx`, retried for 2 s, taken over when older than 30 s), reads, changes, writes a temp file and renames it into place -
// so two sibling inits cannot overwrite each other's `children` entry.
//
// The code is cut into the workspace-*.mts files beside this one, and this file re-exports what the callers outside them
// use, so no caller names a part. The parts: types and constants; record and lock; chain, tree and
// walks; lists, env and layers; role and role-leave; excludes, access, mcp and steps; account, checks and modes. A module
// that imports this file back, or whose load changes process.env, loads inside the function that needs it.
export { setParent, setRole, setAbove, addChild, addIgnoredChild, diskFolds, removeChild, addIgnore, removeIgnore, workspaceOn, locate, readWorkspace, inWorkspace, sayGarbage, takeConversions, writeWorkspace, convertOwn, olderProjectLines, realKey } from './workspace-record.mts';
export { chain } from './workspace-chain.mts';
export { findParent, sameRepo, isCheckout, ignoredBy, markRefusal, joinVerdict } from './workspace-tree.mts';
export { planLines, effectiveLists, delta, ownPicksAfter, planDoubt } from './workspace-lists.mts';
export { chainValues, envPlan } from './workspace-env.mts';
export { roleOf, nameOfRel, relName, roleText, roleAsk, register, applyRole } from './workspace-role.mts';
export { pruneChained, pruneVersioningSeed, versioningNotices, keepOnLeave, copyIn } from './workspace-role-leave.mts';
export { layerHolding } from './workspace-layers.mts';
export { nestedInstalls, rescan, stampedUnder, subtree } from './workspace-walks.mts';
export { keepRules, stampedAncestors, ancestorExcludes, wideRange, chainExcludes, excludeGlobs, memberPicks, addToStore, refreshBelow } from './workspace-excludes.mts';
export { readPlan, prepare, recordWord, listLines, workspaceStep } from './workspace-steps.mts';
export { editDenyRule, ancestorAccess } from './workspace-access.mts';
export { readRules } from './workspace-read-rules.mts';
export { dropReadGrant } from './workspace-read-grant.mts';
export { mcpJsonIgnores, parentRegistrations, hintLine, hintLines, keptCopiesLine } from './workspace-mcp.mts';
export { accountPaths, ruleNotes, accountStamps, instructionsBothState, instructionsBothLine, writeLike, applyAccountInstructions, removeAccountInstructions, lastHolder, releaseChildren, leaveParent, garbageOnLeave } from './workspace-account.mts';
export { managedSettingsFile, checkLoads } from './workspace-checks.mts';
export { APPROVE_ONCE, INSTRUCTION_KEY, JSON_SINCE, PLURAL_SINCE, WHY, WIDE } from './workspace-constants.mts';
export type { PlanOut } from './workspace-types.mts';
export { CATEGORIES, emptyRecord } from '../../stack/hooks/workspace-file.mts';
export { chainModes, carryModes } from './workspace-modes.mts';
