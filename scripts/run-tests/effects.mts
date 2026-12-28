// The one file of the test runner that touches the outside world: it looks for test files and runs node's test runner.
import { spawnSync, type SpawnSyncReturns } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { TEST_FILE } from '../gate/constants.mts';
import { testGitEnv } from '../hook-test-env.mts';
import { LARGE_INPUT, TEMP_PREFIX, TEMP_REMOVE_RETRIES } from './constants.mts';

/** Is there a test file in the folder or below it, node_modules left out? */
export function hasTestFile(dir: string): boolean
{
    if (!fs.existsSync(dir)) return false;
    return fs.readdirSync(dir, { withFileTypes: true }).some((entry) =>
        (entry.isDirectory() ? entry.name !== 'node_modules' && hasTestFile(path.join(dir, entry.name)) : entry.isFile() && TEST_FILE.test(entry.name)));
}

function removeTemp(dir: string): void
{
    try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: TEMP_REMOVE_RETRIES }); }
    catch (err) { process.stderr.write(`run-tests: the run's temp dir ${dir} was not removed: ${err instanceof Error ? err.message : String(err)}\n`); }
}

/** Runs node in `root` with a temp dir of its own, removed when the run ends, pass or fail. */
export function runNode(root: string, args: readonly string[]): SpawnSyncReturns<Buffer>
{
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), TEMP_PREFIX));
    // Every test file's git runs with no caller repository and no caller config pin (testGitEnv, hook-test-env.mts).
    const env = testGitEnv({ ...process.env, TMPDIR: temp, TEMP: temp, TMP: temp });
    const preload = pathToFileURL(path.join(import.meta.dirname, LARGE_INPUT)).href;
    try { return spawnSync(process.execPath, ['--import', preload, ...args], { cwd: root, stdio: 'inherit', env }); }
    finally { removeTemp(temp); }
}
