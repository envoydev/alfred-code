// THE DOCS LAYER - where a capture's documents live, and how they are versioned.
//
// Two jobs, both absent-only:
//
//   - THE DOMAIN MIGRATION. Three documents a capture used to write at an old path now write at a
//     new one, so an existing install's file is relocated ONCE, byte-identical, and NEVER over a
//     file already at the new path. A folder becomes a domain the engine sees only when it holds a
//     `watch.json`, so a moved document stayed invisible until its capture re-ran - two of the
//     three get the minimal `{}` written for them. `quality/` is left alone: it is a recomputed domain whose
//     `watch.json` only its capture can write (the entries are the assessment's own), so an assessment that predates
//     it is named (assessmentWatchLine). The working papers that sat in `related-context/` move to `work/cross-project-tasks/`
//     with the 2.8.0 layout (migrateLayout).
//
//   - THE VERSIONING SEED. `ALFRED_CODE_DOCS_VERSIONING` says HOW the docs follow a branch: `git`
//     when they are committed, `local` when they are kept out of git and need per-branch overlays.
//     The rule lives in FOUR homes (both installer seeds, `stamp-docs-root.js`, the `docs.js`
//     engine fallback) and one table-driven test pins them together. Getting it wrong is silent and
//     expensive in one direction: seeding `local` over committed docs hides every section behind an
//     overlay, so the probe is written to fail toward `git`.
//
// The code is cut into the docs-*.mts files beside this one - types, plans, shipped, layout, preferences, architecture,
// domains, root - and this file re-exports every name it ever held, so no caller changes its import. The modules a part
// requires inside a function reach this file back (through variables.mts and versioning/effects.mts), so they load at
// call time (an import cycle).
export type { Spawn, Keys, Advice } from './docs-types.mts';
export { migrateUsageReport, OS_LITTER, migratePlans } from './docs-plans.mts';
export { DOCS_IGNORE, DOCS_IGNORE_FORMER, migrateLayout } from './docs-layout.mts';
export { RESERVED, domains, migrateDocsFile, respellKeys, completedKeys, KEY_RENAMES, respellTargets, ownFileRef, nameForeignRefs, lspCoverageLines } from './docs-preferences.mts';
export { migrateAwareness, inventoryToDoc, migrateArchitecture } from './docs-architecture.mts';
export { outsideRepo, docsVersioningSeed, docsVersioningAdvice, docsVersioningOnLeavingLocal, switchOnDomain, DOCS_MIGRATIONS, DOCS_SWITCH_ON, migrateDocsDomains, revertRecomputed, assessmentWatchLine, ensureQualityNotOwned } from './docs-domains.mts';
export { ensureDocsIgnore, LEGACY_DOCS_ROOT, STACK_DOCS, docsMoveViews, docsMovePlan, moveDocsRoot, ensureDataIgnore, pruneNestedIgnores } from './docs-root.mts';
