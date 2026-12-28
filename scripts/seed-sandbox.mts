// scripts/seed-sandbox.mts - one throwaway project per case, for the tests that run the Node seed END TO
// END against a recording `claude`: every CLI call is logged, `plugin list --json` answers from a
// fixture, and the tools the seed once reached for (uvx for the notes import and npx for the browser download until
// 2.10.1, npm and curl until its pins became the release's) answer 'no' - so no run reaches registry.npmjs.org or
// pypi.org unless a case hands in its own stub. The unit tests prove what each layer does with what it
// is handed; these prove the seed hands it. The default stubs (the recording `claude`, and `uvx`, `npx`, `npm` and `curl`
// answering 'no') run on Windows too: a Node script with a `.cmd` shim beside it, as `layStubs` lays them. A shell-script
// stub of a case's own (`tools`, or a `claude` written in `prepare`) cannot be spawned without a shell there, so such a
// case passes POSIX_ONLY as its test options.
export { outAt, present, stepAt, treeHash } from './seed-sandbox/answers.mts';
export { POSIX_ONLY } from './seed-sandbox/constants.mts';
export { plantOlderRoot, plantSharedInstall } from './seed-sandbox/older-installs.mts';
export { appendedCopy, floorSkip, releaseExport, skipWithout } from './seed-sandbox/releases.mts';
export { scrubStackEnv, seedRun, updateInstalled } from './seed-sandbox/run.mts';
export { CLAUDE_STUB } from './seed-sandbox/stub-sources.mts';
export { layStubs } from './seed-sandbox/stubs.mts';
export type { SeedRunOptions } from './seed-sandbox/types.mts';
