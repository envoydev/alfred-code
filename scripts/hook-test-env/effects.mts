// What the suite helper does to the machine: the env and the folders of a suite, the ledger snapshot, and the files a hook reads.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { POLICY_OFF_KEY, POLICY_OFF_VALUE } from '../../stack/hooks/session-status-constants.mts';
import { filesUnder, strayRoots, strayWrites } from '../hook-env-scrub.mts';
import { CLOCK_SLACK_MS, GIT_CONFIG_PIN, GIT_REPO_KEYS, HOOK_FILE, NO_SIGNING, REMOVE_RETRY, REVIEW_ROW, SESSION_KEYS, STACK_KEY, STATUS_ACCOUNT_SETTINGS, TEMP_KEYS } from './constants.mts';
import type { SuiteFolders } from './types.mts';

/** Every file under `dirs` mapped to its size; a missing folder adds nothing. */
export const ledgerSnapshot = (dirs: string[]): Map<string, number> =>
    new Map(dirs.flatMap(filesUnder).map(([file, stat]) => [file, stat.size]));

/**
 * The env a suite's git runs under; scripts/run-tests.mts hands it to every test file. A git hook that runs the suite sets
 * GIT_DIR, and a worktree GIT_WORK_TREE, so a test's `git init` in a temp folder would re-init the repository they name; a
 * caller's GIT_CONFIG_* pins reach every git call, and a global commit.gpgsign=true fails a seed commit with no usable key. The
 * repository variables and the config pins go, and the one pin set here outranks the global and system files (git-config,
 * ENVIRONMENT). GIT_CONFIG_GLOBAL and GIT_CONFIG_NOSYSTEM name files and stay.
 */
export function testGitEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv
{
    const kept = Object.entries(env).filter(([key]) => !GIT_REPO_KEYS.has(key) && !GIT_CONFIG_PIN.test(key));
    return { ...Object.fromEntries(kept), ...NO_SIGNING, [POLICY_OFF_KEY]: POLICY_OFF_VALUE };
}

const tempFolder = (prefix: string): string => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));

// Windows refuses to remove the folder a process runs from, and a suite's last `after` to move it may run later than this one:
// root hooks run in the order they were registered. Both paths are read by their long names, which Windows spells two ways.
function leaveFolder(dir: string): void
{
    let rel: string;
    try { rel = path.relative(fs.realpathSync.native(dir), fs.realpathSync.native(process.cwd())); }
    catch { return; }
    if (rel === '' || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel))) process.chdir(path.dirname(dir));
}

function removeSuiteTemp(tmp: string): void
{
    leaveFolder(tmp);
    try { fs.rmSync(tmp, { recursive: true, force: true, ...REMOVE_RETRY }); }
    catch (error)
    {
        let left = 'a list that could not be read';
        try { left = fs.readdirSync(tmp, { recursive: true }).join(', '); } catch { /* the removal's error is the one to show */ }
        throw new Error(`the suite temp dir could not be removed, left: ${left}`, { cause: error });
    }
}

/**
 * Takes the runner's session out of this process's env and fails the suite, once it ends, on any file it wrote under
 * os.tmpdir()'s own docs root or into the checkout's ledger.
 * @param options - `ownTmp` gives the suite and every hook it spawns a temp dir of their own: the read and stop hooks keep a
 *   state file per session under os.tmpdir().
 * @returns A fresh project dir for the suite's spawns, and the temp dir or null. Both are removed after the run.
 */
export function isolateHookSuite(options: { ownTmp: true }): { project: string; tmp: string };
export function isolateHookSuite(options?: { ownTmp?: boolean }): SuiteFolders;
export function isolateHookSuite({ ownTmp = false }: { ownTmp?: boolean } = {}): SuiteFolders
{
    for (const key of Object.keys(process.env)) if (STACK_KEY.test(key) || SESSION_KEYS.includes(key)) delete process.env[key];
    // Read before the temp dir moves: the stray check covers the machine's and the suite's own.
    const machineRoots = strayRoots();
    const tmp = ownTmp ? tempFolder('hook-suite-tmp-') : null;
    if (tmp) for (const key of TEMP_KEYS) process.env[key] = tmp;
    const project = tempFolder('hook-suite-project-');
    const since = Date.now() - CLOCK_SLACK_MS;
    test.after(() =>
    {
        fs.rmSync(project, { recursive: true, force: true });
        const stray = [...new Set([...strayWrites(since), ...strayWrites(since, machineRoots)])];
        if (tmp) removeSuiteTemp(tmp);
        if (stray.length) throw new Error(`this suite wrote under os.tmpdir()'s own docs root or the checkout's ledger - a hook ran with the temp dir or the runner's cwd as its project: ${stray.join(', ')}`);
    });
    return { project, tmp };
}

let reviewedCount = 0;
/** Writes a transcript that opens with REVIEW_ROW into `dir`, `rows` after it, and returns its path. */
export function reviewedTranscript(dir: string, rows: string[] = []): string
{
    reviewedCount += 1;
    const file = path.join(dir, `reviewed-${process.pid}-${reviewedCount}.jsonl`);
    fs.writeFileSync(file, [REVIEW_ROW, ...rows].join('\n') + '\n');
    return file;
}

// One account folder per process and prefix, made on first use and removed when the process ends.
const accountFolders = new Map<string, string>();
function accountFolder(prefix: string, settings: object | null): string
{
    const made = accountFolders.get(prefix);
    if (made !== undefined) return made;
    const dir = tempFolder(prefix);
    accountFolders.set(prefix, dir);
    if (settings) fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify(settings));
    process.once('exit', () => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* gone */ } });
    return dir;
}

/** The account folder to hand a hook as CLAUDE_CONFIG_DIR when it must read the status-file gate as open. */
export const statusAccount = (): string => accountFolder('hook-suite-status-account-', STATUS_ACCOUNT_SETTINGS);

/** An empty account folder to hand a hook as CLAUDE_CONFIG_DIR, so that it reads nothing of the machine's real account. */
export const emptyAccount = (): string => accountFolder('hook-suite-empty-account-', null);

/** Copies the hook files of `hooksDir` into `into`, less the names in `left`: a hook with one of its sibling modules gone. */
export function hooksWithout(hooksDir: string, left: readonly string[], into: string): void
{
    for (const name of fs.readdirSync(hooksDir)) if (HOOK_FILE.test(name) && !left.includes(name)) fs.copyFileSync(path.join(hooksDir, name), path.join(into, name));
}
