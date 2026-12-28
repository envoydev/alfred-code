// AllowWriteOutside in `variables.js env`: the key's row, and the notes that say why an entry opens nothing or may still draw Claude Code's own ask.
import path from 'node:path';
import * as layout from '../../stack/hooks/layout.mts';
import { real } from '../../stack/hooks/guard-cross-project-write-base.mts';
import { keyEntry, pluginFacts, refusalContext } from '../../stack/hooks/guard-cross-project-write-allow.mts';
import { expandTilde } from '../../stack/hooks/guard-cross-project-write-helpers.mts';
import { inside, realish } from '../../stack/hooks/guard-cross-project-write-roots.mts';
import { guardCrossProjectWriteState } from '../../stack/hooks/guard-cross-project-write-state.mts';
import { nativePath, resolveOn } from '../../stack/hooks/shell-writes-constants.mts';
import { variablesTrust } from '../../stack/hooks/variables-trust.mts';
import { ALLOW_WHAT, FACT_FIELDS, VARIABLES_UNREAD } from './constants.mts';
import { additionalDirectories } from './effects.mts';
import type { Env, EnvRow } from './types.mts';

// The detail of an invalid key: the reader's own words, with ' - not read' added only where they do not already say it.
export function allowProblemDetail(problem: string | null): string
{
    if (problem === null) return VARIABLES_UNREAD;
    // Only the reader's two whole sentences stand as they are. A match anywhere else can sit inside a quoted item, which is the user's text.
    const own = problem === VARIABLES_UNREAD || problem.endsWith(` is not read - the key is ${layout.ALLOW_OUTSIDE_KEY}`);
    return own ? problem : `${problem} - not read`;
}
// The real path of each `permissions.additionalDirectories` entry of the given settings files, resolved as the guard resolves an allowance (the cell holds
// the facts - call it inside withGuardFacts); a relative one is taken from the project root.
const additionalFolders = (files: string[], root: string): string[] => files.flatMap(additionalDirectories).flatMap((item) =>
{
    try
    {
        const native = nativePath(expandTilde(item));
        return [realish(path.isAbsolute(native) ? native : path.resolve(root, native))];
    }
    catch { return []; }
});

// Runs `body` with the guard's cell holding what the guard's setup gives it for a session in `root` - the native-path and drive-anchor steps shell-writes.mts gives
// it, empty path memos, the root's real path, the plugin facts - and puts the cell back after. Status uses it to call keyEntry and refusalContext as the guard does.
// It lives here, not in the guard part: the guard loads shell-writes.mts on use and asks without it, so the guard part imports nothing the guard does not need.
export function withGuardFacts<T>(root: string, body: () => T): T
{
    const cell = guardCrossProjectWriteState;
    const saved = FACT_FIELDS.map((field) => [field, cell[field]] as const);
    try
    {
        Object.assign(cell, { nativePath, resolveOn, realishSeen: new Map(), linkHere: new Map(), realExisting: new Map(), ROOT: real(root), PLUGIN_TREES: [], PLUGIN_ROOT: null });
        const facts = pluginFacts();
        Object.assign(cell, { PLUGIN_TREES: facts.trees, PLUGIN_ROOT: facts.root });
        return body();
    }
    finally { for (const [field, value] of saved) (cell as Record<string, unknown>)[field] = value; }
}

// The key's row, or null where the project holds no key (an empty list included). The state is the one the guard acts on: `variablesTrust` is its own call.
export function allowRow(root: string, env: Env, accountSettings: string): { row: EnvRow | null; notes: string[] }
{
    const key = layout.allowOutsideOf(root, { env });
    if (key.problem === null && key.entries.length === 0) return { row: null, notes: [] };
    const base = { key: layout.ALLOW_OUTSIDE_KEY, value: key.entries.join(', '), source: 'own', ridesWith: '-', what: ALLOW_WHAT, extra: true as const };
    if (key.problem !== null || key.file === null) return { row: { ...base, state: 'invalid', detail: allowProblemDetail(key.problem) }, notes: [] };
    const trust = variablesTrust(key.file, { root });
    const ignored = { tracked: layout.ALLOW_OUTSIDE_TRACKED_NOTE, norepo: layout.ALLOW_OUTSIDE_NOREPO_NOTE, unknown: layout.ALLOW_OUTSIDE_GIT_UNKNOWN_NOTE, untracked: '' }[trust];
    const row: EnvRow = ignored ? { ...base, state: 'invalid', detail: ignored } : { ...base, state: 'other', detail: '' };
    // The guard's own resolve-and-refuse step (keyEntry), on the facts the guard's setup gives the cell: status can never call used an entry the guard refuses.
    const notes = withGuardFacts(root, () =>
    {
        let ctx: ReturnType<typeof refusalContext>;
        try { ctx = refusalContext(); }
        catch { return [`!! variables: ${layout.ALLOW_OUTSIDE_KEY} is not used - the home folder cannot be listed, so the guard cannot judge its entries`]; } // the guard opens nothing from the key then
        const covered = trust === 'untracked'
            ? additionalFolders([path.join(root, '.claude', 'settings.local.json'), path.join(root, '.claude', 'settings.json'), accountSettings], root) : [];
        return key.entries.flatMap((entry) =>
        {
            const one = keyEntry(entry, ctx);
            if ('why' in one) return [`!! variables: ${layout.ALLOW_OUTSIDE_KEY} entry ${entry} is not used - ${one.why}`];
            const hint = trust === 'untracked' && !covered.some((dir) => inside(one.real, dir));
            return hint ? [`-- variables: ${layout.ALLOW_OUTSIDE_KEY} entry ${entry} is not in permissions.additionalDirectories - Claude Code may still ask; add it in .claude/settings.local.json`] : [];
        });
    });
    return { row, notes };
}
