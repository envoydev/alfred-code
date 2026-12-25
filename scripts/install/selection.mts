// THE SELECTION - which of the six manifest lists this run actually installs.
//
// Two ways in, and they meet in the same filter:
//
//   - `--selection <file>`: one `category name` per line, from a guided walk. The filter INTERSECTS
//     with the manifest, so a name the manifest does not carry can never be installed - which is
//     what makes a user-authored skill or rule safe by construction.
//   - `--installed-only`: derive that file from what the target already carries, then refresh
//     exactly that. The update fast path.
//
// Three rules that are each a bug that shipped:
//
//   - A SELECTION WITH NO `hook` LINES INSTALLS EVERY HOOK. Hooks joined the walk later, so a file
//     written before that layer must keep its install-everything behaviour. `--installed-only`
//     reads back `hook none` itself when the copy route ran here and kept none (`readBack`).
//   - A HOOK THIS RELEASE ADDED REACHES AN EXISTING INSTALL ONLY HERE, so hooks are all-or-nothing
//     on the derived path: an install that HAS hooks gets every shipped one. The exception is a
//     DELIBERATE DROP - a hook named in the previous stamp and absent now was removed through
//     configure and stays removed.
//   - THE ALWAYS-ON BASELINE IS ADOPTED THE SAME WAY, with NO drop exception: the always set is
//     locked, so an always item absent from disk is adopted whatever the stamp says. A stamp naming
//     the shipped list once read as a drop of everything, and an always rule never arrived. From
//     2.1.0 the always SKILLS are copies too, adopted the same way; an always SEAT rides the core and
//     is adopted unless the user denied it.

export { GENERATED_RULES, GENERATED_FILES, RULE_EXCLUDE, HOOK_EXCLUDE } from './selection-constants.mts';
export { CATEGORY, parseSelection, LOCKED_HOOKS, applySelection, renderPlan, addLines, closeLines, closeSelection, dropLines } from './selection-lines.mts';
export { deriveFromDisk, hasInstall, adoptHooks, adoptAlways, readBack } from './selection-readback.mts';
export { FORMER_PLUGINS, dropFormerPicks, renamedTo, flushOwed, renameLines, renamePicked, renameDeny } from './selection-renames.mts';
export { awarenessDocs, instructionFiles, generatedRules, moveGeneratedRules, respellDocsRoot, respellOwnPlan, foreignRefFiles, respellOwnApply, respellRenamed, respellRosterSeats, respellDesktopRows } from './selection-respell.mts';
export { planInventory, itemScopes, leftOut, droppedEntries, lockedLines } from './selection-inventory.mts';
export type { PluginRow, FullLists, ClosureLayer, Manifest, StackNames, Dirent, Picked, Renamed, RenameOptions, DenyOptions, Settings, PlanRow, ReadBack } from './selection-types.mts';
export type { ReadBackOptions } from './selection-readback.mts';
export type { ItemWord } from './selection-renames.mts';
export type { Routes, IsOn, Logger, Layer, Lists, Graph, GraphNode, Keys, ItemKind } from './selection-types.mts';


