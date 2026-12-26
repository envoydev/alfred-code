// What the status tables read from disk, and the runner their children go through. Nothing here writes a file.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readJson } from '../install/json-file.mts';
import * as rt from '../install/runtime.mts';
import * as stampLib from '../install/stamp-command.mts';
import { spawnRunner, type Runner } from '../variables-env.mts';
import type { HookTable } from './types.mts';

// The runner a CLI run uses: `claude` through the one Windows-safe spawn, anything else as a node script.
export const defaultRun: Runner = (argv, opts) =>
{
    if (argv[0] !== 'claude') return spawnRunner(argv, opts);
    const got = rt.spawnCommand('claude', argv.slice(1), { ...(opts.cwd ? { cwd: opts.cwd } : {}), encoding: 'utf8', timeout: opts.timeoutMs, windowsHide: true });
    const timedOut = got.status === null && (got.signal != null || (got.error as NodeJS.ErrnoException | undefined)?.code === 'ETIMEDOUT');
    if (timedOut) return { status: null, stdout: got.stdout, stderr: got.stderr };
    if (got.error) return { status: 1, stdout: got.stdout, stderr: got.error.message };
    return { status: got.status, stdout: got.stdout, stderr: got.stderr };
};

/** A file's text without a byte order mark, or null where it cannot be read. */
export const read = (file: string): string | null => { try { return fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''); } catch { return null; } };
export const exists = (p: string): boolean => fs.existsSync(p);
/** A file's size in bytes, 0 where there is none. */
export const sizeOf = (p: string): number => { try { return fs.statSync(p).size; } catch { return 0; } };
export const modifiedAt = (p: string): number => fs.statSync(p).mtimeMs;
export const stampText = (root: string): string | null => read(stampLib.stampFiles({ projectRoot: root }).read ?? '');

/** The account's config folder: CLAUDE_CONFIG_DIR, else `~/.claude`. */
export const accountDir = (env: NodeJS.ProcessEnv): string => env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');

// The settings files' `env` laid as the body's STACK VIEW: settings.json with settings.local.json over it, key by key.
export function stackView(root: string): Record<string, string>
{
    const envOf = (file: string): Record<string, unknown> => { const e = (readJson(file) as { env?: unknown }).env; return e && typeof e === 'object' ? (e as Record<string, unknown>) : {}; };
    const merged = { ...envOf(path.join(root, '.claude', 'settings.json')), ...envOf(path.join(root, '.claude', 'settings.local.json')) };
    return Object.fromEntries(Object.entries(merged).map(([k, v]) => [k, v === null || v === undefined ? '' : String(v)]));
}

/** The `permissions.deny` rows of the project's two settings files. */
export const denyRules = (root: string): string[] => ['settings.json', 'settings.local.json'].flatMap((f) =>
{
    const deny = ((readJson(path.join(root, '.claude', f)) as { permissions?: { deny?: unknown } }).permissions ?? {}).deny;
    return Array.isArray(deny) ? deny.map(String) : [];
});

/** The release's hook catalog (`meta/stack-manifest.json`), and the hooks block the copy route writes to settings.local.json. */
export const hookCatalog = (pluginRoot: string): { file: string; matcher?: string; note?: string }[] =>
    (readJson(path.join(pluginRoot, 'meta', 'stack-manifest.json')) as { hooks?: { file: string; matcher?: string; note?: string }[] }).hooks ?? [];
export const wiredHooks = (root: string): HookTable => (readJson(path.join(root, '.claude', 'settings.local.json')) as { hooks?: HookTable }).hooks ?? {};
