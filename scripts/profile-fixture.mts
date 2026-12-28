// THE PROFILE FIXTURE - one throwaway project per tech profile, installed from THIS working tree the way a user's
// setup installs it, so the system audit (repo-audit-system) maps what a fresh session there is sent. Six steps
// with a separate account dir each are where a hand-run goes wrong (measured 2026-10-16: the installer took the
// RELEASED core from GitHub until the export was registered as the marketplace first), so they live here once.
//
//   node scripts/profile-fixture.mts <profile> <workdir> [--export <dir>] [--scope project|user|local] [--dry-run]
//   node scripts/profile-fixture.mts --clean <workdir>
//
// <profile> is a `stacks` key of meta/recommendations.json, or `bare`. Writes <workdir>/<profile>/project (the
// stack's marker files, a git repo), <workdir>/<profile>/account (an isolated CLAUDE_CONFIG_DIR - nothing reaches the
// real plugin registry) and shares <workdir>/home (HOME, so the memory server's model downloads once). The export is
// `scripts/clean-export.mts` of this tree, made once under <workdir>/export unless --export names one. --dry-run writes
// the project and its selection and prints the two external commands instead of running them. --scope is the
// installer's own (default project): `user` enables the plugins in the isolated account's settings, `local` in
// the project's settings.local.json. --clean deletes the test data a run left in <workdir> - each profile's fixture,
// the export and the shared home - and prints `removed:` and `left:`; the audit's results live elsewhere and stay.
//
// The catalog left this repo on 2026-11-14 (envoydev/plugins-marketplaces), so the export carries the core's manifest
// and no marketplace. standInCatalog writes a one-entry `envoydev` catalog into the export, the core sourced from its
// root, so the marketplace add registers this tree under the key the installer looks for. Never into a git checkout.
//
// The code is in scripts/profile-fixture/; this module runs its command and hands on what other scripts and the tests import.
import { existsSync, realpathSync } from 'node:fs';
import { main } from './profile-fixture/command.mts';
export { clean, fixture, standInCatalog } from './profile-fixture/effects.mts';
export { MARKERS } from './profile-fixture/markers.mts';
export { selectionFor } from './profile-fixture/plan.mts';
export { main };

if (process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === import.meta.filename) process.exitCode = main(process.argv.slice(2));
