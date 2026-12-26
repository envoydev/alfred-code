// The env a hook run gets and the check for what it wrote where it should not, with no test-runner import: a tool that runs
// hooks for a person (scripts/session-surface) takes them from here. hook-test-env.mts hands them on to the suites, beside the
// containment that does load the runner.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SESSION_KEYS, STACK_KEY } from './hook-test-env/constants.mts';

/** The two hook-blocks ledger folders of a checkout: the data root's, and the docs root's an older install wrote. */
export const checkoutLedgers = (root: string): string[] => [path.join(root, '.alfred', 'statistics', 'hook-blocks'), path.join(root, '.alfred', 'docs', 'hook-blocks')];

/**
 * The folders a hook writes under when it takes os.tmpdir() for its project, and the ledgers it writes with no project at all:
 * those of the process's own folder. Only the ledger folders are watched there, never the whole docs root, which a person edits
 * while a suite runs.
 */
export const strayRoots = (): string[] => [...['.alfred', '.claude'].map((d) => path.join(os.tmpdir(), d, 'docs')),
    ...['state', 'statistics'].map((d) => path.join(os.tmpdir(), '.alfred', d)),
    ...checkoutLedgers(process.cwd()),
    // the session status file
    path.join(os.tmpdir(), '.claude', 'session-inspector')];

/** Every file under `dir` with its stats, a linked folder listed and not entered. A folder or a file that is gone adds nothing. */
export function filesUnder(dir: string): [string, fs.Stats][]
{
    let entries: fs.Dirent[] = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; }
    return entries.flatMap((entry): [string, fs.Stats][] =>
    {
        const file = path.join(dir, entry.name);
        if (entry.isDirectory()) return filesUnder(file);
        try { return [[file, fs.statSync(file)]]; } catch { return []; }
    });
}

/** The files under `roots` written at or after `since`, a time in milliseconds. */
export const strayWrites = (since: number, roots: string[] = strayRoots()): string[] =>
    roots.flatMap(filesUnder).filter(([, stat]) => stat.mtimeMs >= since).map(([file]) => file);

/** A copy of `env` with none of the keys a runner's session hands down. */
export function scrubbed(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv
{
    return Object.fromEntries(Object.entries(env).filter(([key]) => !STACK_KEY.test(key) && !SESSION_KEYS.includes(key)));
}
