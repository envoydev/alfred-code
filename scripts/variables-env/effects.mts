// `variables.js env` and the outside world: the files its rows are read from, and the child processes its two probes start.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as layout from '../../stack/hooks/layout.mts';
import { parseJson } from '../install/json-file.mts';
import { GUARD, PROBE_MS } from './constants.mts';
import type { Env, EnvState, Runner } from './types.mts';

// Runs `node <argv>`; a child past its bound returns status null, any other failure to start status 1.
export const spawnRunner: Runner = (argv, opts) =>
{
    const got = spawnSync(process.execPath, argv, { ...(opts.cwd ? { cwd: opts.cwd } : {}), encoding: 'utf8', timeout: opts.timeoutMs, windowsHide: true });
    const timedOut = got.status === null && (got.signal !== null || (got.error as NodeJS.ErrnoException | undefined)?.code === 'ETIMEDOUT');
    if (timedOut) return { status: null, stdout: got.stdout ?? '', stderr: got.stderr ?? '' };
    if (got.error) return { status: 1, stdout: got.stdout ?? '', stderr: got.error.message };
    return { status: got.status, stdout: got.stdout ?? '', stderr: got.stderr ?? '' };
};

export const readJson = (file: string): Record<string, unknown> => parseJson(fs.readFileSync(file, 'utf8')) as Record<string, unknown>;
const asRecord = (value: unknown): Record<string, unknown> | null => (value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null);
// A settings file's object, or null where it is missing or garbage.
const settingsOf = (file: string): Record<string, unknown> | null => { try { return asRecord(readJson(file)); } catch { return null; } };

/** The account's settings.json. */
export const accountSettings = (env: Env): string => path.join(env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'settings.json');
// A settings file's `env` object as the loader reads it (layout-variables.mts settingsEnv): a missing, garbage or env-less file is empty, with no note.
export const settingsEnv = (file: string): Record<string, unknown> => asRecord(settingsOf(file)?.env) ?? {};

// The `permissions.additionalDirectories` entries of a settings file, as written.
export function additionalDirectories(file: string): string[]
{
    const held = asRecord(settingsOf(file)?.permissions)?.additionalDirectories;
    return Array.isArray(held) ? held.filter((item): item is string => typeof item === 'string') : [];
}

// The probe the bodies run: `.claude/hooks/docs.js status`, its `mode:` line read as the versioning it would pick.
export function probeVersioning(root: string, run: Runner): { state: EnvState; detail: string }
{
    const got = run([path.join(root, '.claude', 'hooks', 'docs.js'), 'status'], { timeoutMs: PROBE_MS, cwd: root });
    if (got.status === null) return { state: 'invalid', detail: 'probe timed out' };
    if (got.status !== 0) return { state: 'invalid', detail: `probe failed - ${got.stderr.trim().split(/\r?\n/)[0] || `exit ${got.status}`}` };
    const line = /^mode:\s*(\S+)\s*\((.*)\)\s*$/m.exec(got.stdout);
    const value = line?.[1] === 'git' ? 'git' : line?.[1] === 'overlay' ? 'local' : '';
    return value ? { state: 'probed', detail: `${value} - ${line?.[2] ?? ''}` } : { state: 'invalid', detail: 'probe failed - no readable mode line' };
}

// A secret key's presence: `set (N chars)`, `empty` or `absent`, never the value. A variables.json is read here (the secret guard's
// `--presence` reads dotenv lines); any other file goes through the guard.
export function presenceOf(file: string, key: string, run: Runner): string
{
    if (path.basename(file) === layout.VARIABLES_FILE)
    {
        const got = layout.readVariables(file);
        if (!got || got.malformed) return 'unknown (presence read failed)';
        const held = got.values[key];
        return held === undefined ? 'absent' : held === '' ? 'empty' : `set (${held.length} chars)`;
    }
    const got = run([GUARD, '--presence', file, key], { timeoutMs: PROBE_MS });
    if (got.status !== 0) return got.status === null ? 'unknown (presence read timed out)' : 'unknown (presence read failed)';
    const found = new RegExp(`^${key}=(.*)$`, 'm').exec(got.stdout);
    return found ? (found[1] ?? '').replace(/\s*\(present, no value\)$/, '').trim() : 'absent';
}
