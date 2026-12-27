// THE DOCS LAYER - where a capture's documents live, and how they are versioned. This file is its door: the names
// a script, a test or the rest of the installer takes together. The work is in the docs-*.mts files beside it, and a file
// that needs one name of one of them imports it there:
//
//   - docs-constants.mts, docs-types.mts and docs-text.mts: the names and tables, the shapes, the path and text readers;
//   - docs-disk.mts, docs-old-homes.mts and docs-repoint.mts: the shared reads and moves, and the paths that follow a move;
//   - docs-keys.mts and docs-respell.mts: the refs to a renamed section key;
//   - docs-domains.mts: the versioning seed, and the moves of a doc to its new home;
//   - docs-preferences.mts, docs-shipped.mts and docs-seed-text.mts: the preferences layout and its git doc;
//   - docs-architecture.mts: the awareness layout, the map's move included;
//   - docs-layout.mts and docs-plans.mts: the 2.8.0 layout, and the folders that took another name;
//   - docs-root.mts and docs-root-move.mts: the ignore files, and the docs root's own move.
//
// Two rules hold for every part. A MOVE is absent-only: a document goes to its new home once, byte-identical, and never over
// a file already there. THE VERSIONING SEED - `ALFRED_CODE_DOCS_VERSIONING` says how the docs follow a branch: `git` when
// they are committed, `local` when they are kept out of git and need per-branch overlays - has one rule in three homes
// (docs-domains.mts, `stamp-docs-root.js` and the engine's fallback, docs-versioning.mts), pinned together by one table
// (tests/docs-versioning-rule.test.mts). Getting it wrong is silent and expensive in one direction: seeding `local` over
// committed docs hides every section behind an overlay, so the probe is written to fail toward `git`.
export type { Spawn, Keys, Advice } from './docs-types.mts';
export { DOCS_IGNORE, DOCS_IGNORE_FORMER, KEY_RENAMES, STACK_DOCS } from './docs-constants.mts';
export { domains } from './docs-disk.mts';
export { respellKeys } from './docs-keys.mts';
export { completedKeys, ownFileRef, foreignRefFiles, nameForeignRefs } from './docs-respell.mts';
export { migrateUsageReport, migratePlans } from './docs-plans.mts';
export { migrateLayout } from './docs-layout.mts';
export { lspCoverageLines } from './docs-preferences.mts';
export { migrateArchitecture } from './docs-architecture.mts';
export { docsVersioningSeed, docsVersioningAdvice, docsVersioningOnLeavingLocal, migrateDocsDomains, revertRecomputed, assessmentWatchLine, ensureQualityNotOwned } from './docs-domains.mts';
export { ensureDocsIgnore, ensureDataIgnore, pruneNestedIgnores } from './docs-root.mts';
export { LEGACY_DOCS_ROOT } from '../../stack/hooks/docs-session-constants.mts';
export { docsMoveViews, docsMovePlan, moveDocsRoot } from './docs-root-move.mts';
