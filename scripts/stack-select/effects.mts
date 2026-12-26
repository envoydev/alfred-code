// What the selection reads from the machine and from the snapshot: PATH, the forge, the committed graph and recommendations.
import fs from 'node:fs';
import path from 'node:path';
import { probeTsServer } from '../ts-server/effects.mts';
import { STATE } from '../ts-server/constants.mts';
import { computeClosure, dropUnknownNames, findUnknownNames, withAlways } from './closure.mts';
import { PROBED_BINS, TS_SERVER_BIN } from './constants.mts';
import { normalizeRecord } from './selection.mts';
import type { Closed, Detected, ForgeCli, Graph, Recs } from './types.mts';

const META = path.join(import.meta.dirname, '..', '..', 'meta');
/** The graph this snapshot ships. */
export const GRAPH_FILE = path.join(META, 'stack-graph.json');

// Cross-platform "is this command on PATH": walk PATH with fs directly instead of
// shelling out - a `command -v` probe under `shell: '/bin/bash'` spawns nothing on
// native Windows, so every binary read as missing there (all-false rows on Windows
// are the signature of that bug, not of an empty machine). On win32 each PATHEXT
// extension is tried, plus the bare name (a Git-Bash shim without an extension
// still counts as installed); elsewhere the bare name must be an executable file.
export function onPath(bin: string): boolean
{
    const dirs = (process.env.PATH || '').split(path.delimiter).filter(Boolean);
    const exts = process.platform === 'win32'
        ? [...(process.env.PATHEXT || '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean), '']
        : [''];
    for (const dir of dirs)
    {
        for (const ext of exts)
        {
            const candidate = path.join(dir, bin + ext);
            try
            {
                if (!fs.statSync(candidate).isFile()) continue;
                fs.accessSync(candidate, fs.constants.X_OK);
                return true;
            }
            catch { /* not here - keep walking */ }
        }
    }
    return false;
}

// The synchronous half of the probe: the bins on PATH and the env flags. `apply-plan check` reads it alone, since it passes no forge flag.
export function detectBasics(): { bins: Record<string, boolean>; envs: Record<string, boolean> }
{
    const bins: Record<string, boolean> = {};
    for (const b of PROBED_BINS) bins[b] = onPath(b);
    // typescript-lsp's server counts only when its TypeScript holds tsserver.js: a global TypeScript 7 leaves it on PATH
    // and unable to start (2026-11-24); the prereq's `how` installs the TypeScript 6 it reads.
    if (bins[TS_SERVER_BIN] && probeTsServer() === STATE.missing) bins[TS_SERVER_BIN] = false;
    // No prerequisite reads an env value since 2.10.1 (the documentation server's key left with it); kept as the shape.
    const envs: Record<string, boolean> = {};
    return { bins, envs };
}

// Impure - probe the current machine. bins: is the command on PATH; envs: is
// the variable set and non-empty. Kept thin; the pure evaluator is the tested
// part. Extend the probe lists (constants.mts) as the prereq map grows. The forge
// reader and its classifier are loaded here alone, so a module that imports this file loads neither.
export async function detectEnvironment(opts: { cwd?: string } = {}): Promise<Detected>
{
    const { bins, envs } = detectBasics();
    let forgeCli: ForgeCli | null = null;
    try
    {
        const fsn = await import('../../stack/hooks/forge-session-command.mts');
        const cwd = opts.cwd || process.cwd();
        forgeCli = fsn.cliPlan(fsn.profile(cwd, { ...process.env, CLAUDE_PROJECT_DIR: cwd }), { hasBrew: bins.brew === true });
    }
    catch { /* no forge reader: nothing to plan */ }
    return { bins, envs, forgeCli };
}

/** The snapshot's own recommendations (meta/recommendations.json), whatever --recs names. */
export const snapshotRecs = (): Recs => JSON.parse(fs.readFileSync(path.join(META, 'recommendations.json'), 'utf8'));

// The snapshot's always-on lists: the lock is the installer's, which reads the same file. Unreadable reads as none.
function snapshotAlways(): Record<string, string[] | undefined>
{
    try { return snapshotRecs().always || {}; }
    catch { return {}; }
}

// A raw selection (parsed JSON, an object of picks) to its closure: names the graph does not know are dropped first, and the
// closure runs over the always-on baseline too (withAlways) - what the emit, the prerequisite check and the `required:` lines read.
export function closeSelection(graph: Graph, parsed: Record<string, unknown>): Closed
{
    const raw = normalizeRecord(parsed);
    const unknown = findUnknownNames(graph, raw);
    const picks = unknown.length ? dropUnknownNames(raw, unknown) : raw;
    const always = snapshotAlways();
    return { raw, unknown, always, closure: computeClosure(graph, withAlways(picks, always)) };
}

export const readText = (file: string): string => fs.readFileSync(file, 'utf8');
export const writeText = (file: string, text: string): void => fs.writeFileSync(file, text);
