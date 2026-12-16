#!/usr/bin/env node
// `npm test`: node's test runner over the repo's own test files: `scripts/**/*.test.js` and, for the TypeScript
// conversion, `scripts/**/*.test.mts` and `tests/**/*.test.mts`.
//
// Why a script and not the pattern in package.json: a bare `node --test` walks every `*.test.js` under the repo,
// the git-ignored plan copies in docs/superpowers/sdd/ included - 2,113 files, 84 of them failing, about 15 minutes
// on 2026-10-28 against the 175 tracked ones in under 5. And npm appends `npm test -- <flags>` AFTER the script, where
// node ignores a flag that follows the pattern (measured on node 24: `--test-shard=1/2` after it ran every file), so
// CI's shards would each run the whole suite. Here the flags go first and the pattern last, passed with no shell, so
// no quoting reaches it (cmd.exe once kept single quotes, node matched nothing and the run passed on zero tests).
//
//   npm test [-- <node --test flags, as --flag=value>] [<test file or glob> ...]
//
// A test path given replaces the default patterns. No test file under scripts/ or tests/ fails the run.
//
// The run gets a temp dir of its own (TMPDIR, TEMP and TMP), removed when it ends, pass or fail: a full run left 330
// folders and files in the machine's temp dir (measured 2026-11-03 - mkdtemp folders a suite never removed, hook
// markers, the V8 cache), and every hook's stale sweep lists that dir (52,840 entries once). The name stays short,
// since a few tests bound a message that quotes a temp path.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync, type SpawnSyncReturns } from 'node:child_process';
import * as prelude from '../stack/hooks/hook-prelude.mts';
import { TEST_FILE } from './gate/constants.mts';
import { checkoutLedgers, ledgerSnapshot, ledgerGrowth, testGitEnv } from './hook-test-env.mts';

const ROOT = path.resolve(import.meta.dirname, '..');
const PATTERNS = ['scripts/**/*.test.js', 'scripts/**/*.test.mts', 'tests/**/*.test.mts'];
const TEST_ROOTS = ['scripts', 'tests'];

const isTarget = (arg: string): boolean => !arg.startsWith('-') && (/\.[cm]?[jt]s$/.test(arg) || arg.includes('*'));

function hasTestFile(dir: string): boolean {
    if (!fs.existsSync(dir)) return false;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.isDirectory() && entry.name !== 'node_modules' && hasTestFile(path.join(dir, entry.name))) return true;
        if (entry.isFile() && TEST_FILE.test(entry.name)) return true;
    }
    return false;
}

prelude.blockingStdio();
const args = process.argv.slice(2);
if (!args.some(isTarget) && !TEST_ROOTS.some((name) => hasTestFile(path.join(ROOT, name)))) {
    process.stderr.write(`run-tests: no test file matches ${PATTERNS.join(' ')} under ${ROOT} - a run of zero tests is not a pass\n`);
    process.exit(1);
}
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'at-'));
// Every test file's git runs with no caller repository and no caller config pin (testGitEnv, hook-test-env.mts).
const env = testGitEnv({ ...process.env, TMPDIR: tmp, TEMP: tmp, TMP: tmp });
// A run that writes into the checkout's own hook-blocks ledger fails whatever its tests did (bug 2 of the complexity
// audit, 2026-11-10): a hook spawned with the checkout as its project left 213 rows there that read as sessions.
const ledgersBefore = ledgerSnapshot(checkoutLedgers(ROOT));
let r: SpawnSyncReturns<Buffer>;
try { r = spawnSync(process.execPath, ['--test', ...args, ...(args.some(isTarget) ? [] : PATTERNS)], { cwd: ROOT, stdio: 'inherit', env }); }
finally { try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3 }); } catch (e) { process.stderr.write(`run-tests: the run's temp dir ${tmp} was not removed: ${e instanceof Error ? e.message : String(e)}\n`); } }
if (r.error) { process.stderr.write(`run-tests: ${r.error.message}\n`); process.exit(1); }
const grown = ledgerGrowth(ledgersBefore, ledgerSnapshot(checkoutLedgers(ROOT)));
if (grown.length)
{
    process.stderr.write(`run-tests: the run wrote into this checkout's own hook-blocks ledger - a suite or a probe ran a hook with the checkout as its project: ${grown.join(', ')}\n`);
    process.exit(1);
}
process.exit(r.status ?? 1);
