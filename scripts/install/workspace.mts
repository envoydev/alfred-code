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
// The code is cut into the workspace-*.mts files beside this one - types, record, tree, role, role-leave, excludes,
// steps, account, checks - and this file re-exports every name it ever held, so no caller changes its import. The
// modules a part requires inside a function each reach this file back - through stamp-command.mts and
// derive-state-command.mts, or versioning/effects.mts and child-keep.mts, which load it - so they load at call time
// (an import cycle).
export { setParent, setRole, setAbove, addChild, addIgnoredChild, diskFolds, removeChild, addIgnore, removeIgnore, workspaceOn, locate, readWorkspace, inWorkspace, sayGarbage, takeConversions, writeWorkspace, convertOwn, JSON_SINCE, PLURAL_SINCE, olderProjectLines, realOf, realKey } from './workspace-record.mts';
export { findParent, sameRepo, isCheckout, ignoredBy, markRefusal, joinVerdict, chain, planLines, effectiveLists, delta, ownPicksAfter, chainValues, envPlan } from './workspace-tree.mts';
export { roleOf, nameOfRel, relName, roleText, WHY, roleAsk, register, applyRole } from './workspace-role.mts';
export { layerHolding, pruneChained, pruneVersioningSeed, versioningNotices, keepOnLeave, copyIn, subtree, stampedUnder, rescan, nestedInstalls } from './workspace-role-leave.mts';
export { keepRules, stampedAncestors, ancestorExcludes, WIDE, wideRange, chainExcludes, excludeGlobs, memberPicks, addToStore, refreshBelow } from './workspace-excludes.mts';
export { planDoubt, readPlan, prepare, recordWord, listLines, workspaceStep, editDenyRule, ancestorAccess, mcpJsonIgnores, parentRegistrations, APPROVE_ONCE, hintLine, hintLines, keptCopiesLine } from './workspace-steps.mts';
export { INSTRUCTION_KEY, accountPaths, ruleNotes, accountStamps, instructionsBothState, instructionsBothLine, writeLike, applyAccountInstructions, removeAccountInstructions, lastHolder, releaseChildren, leaveParent, garbageOnLeave } from './workspace-account.mts';
export { managedSettingsFile, checkLoads } from './workspace-checks.mts';
export type { PlanOut } from './workspace-types.mts';
export { CATEGORIES, emptyRecord } from '../../stack/hooks/workspace-file.mts';
export { chainModes, carryModes } from './workspace-modes.mts';
