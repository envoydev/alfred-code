// What a fixture is made of: its selection, its paths, its environment and the two external commands that install it. Pure.
import path from 'node:path';
import { BARE, EXPORT_DIR, HOME_DIR, LOG_FILE, SESSION_VARIABLES, STACK_VARIABLE } from './constants.mts';
import { MARKERS } from './markers.mts';
import type { Files, FixturePaths, Recommendations, Step } from './types.mts';
import { INSTALL_SCOPES } from '../install/stamp-constants.mts';

/** The raw selection setup's walk would accept with every row kept: the always seed plus the profile's own. */
export function selectionFor(recs: Recommendations, profile: string): Record<string, string[]>
{
    const selection: Record<string, string[]> = {};
    const seeds = [recs.always || {}, profile === BARE ? {} : (recs.stacks?.[profile] || {})];
    for (const [layer, names] of seeds.flatMap((seed) => Object.entries(seed)))
        if (Array.isArray(names)) selection[layer] = [...new Set([...(selection[layer] || []), ...(names as string[])])];
    return selection;
}

/**
 * The profile's marker files.
 * @throws where the profile has no markers or no seed, or the scope is not the installer's.
 */
export function checkedMarkers(recs: Recommendations, profile: string, scope: string): Files
{
    const markers = MARKERS[profile];
    if (!markers) throw new Error(`profile-fixture: unknown profile '${profile}' - one of ${Object.keys(MARKERS).join(', ')}`);
    if (profile !== BARE && !recs.stacks?.[profile]) throw new Error(`profile-fixture: '${profile}' has markers but no stacks seed in recommendations.json`);
    if (scope && !INSTALL_SCOPES.includes(scope)) throw new Error(`profile-fixture: --scope must be project, user or local, not '${scope}'`);
    return markers;
}

/** Where a fixture's parts sit under the workdir; an export handed in is used in place of the workdir's own. */
export function pathsOf(profile: string, workdir: string, exportDir: string): FixturePaths
{
    const root = path.resolve(workdir);
    const base = path.join(root, profile);
    return {
        base,
        project: path.join(base, 'project'),
        account: path.join(base, 'account'),
        home: path.join(root, HOME_DIR),
        source: exportDir ? path.resolve(exportDir) : path.join(root, EXPORT_DIR),
        log: path.join(base, LOG_FILE),
        raw: path.join(base, 'raw.json'),
        selection: path.join(base, 'selection.txt'),
    };
}

/** The caller's environment on the fixture's own home and account dir, with no variable of the stack or of a session. */
export function environmentOf(caller: NodeJS.ProcessEnv, { home, account }: FixturePaths): NodeJS.ProcessEnv
{
    const kept = Object.entries(caller).filter(([name]) => !STACK_VARIABLE.test(name) && !SESSION_VARIABLES.includes(name));
    return { ...Object.fromEntries(kept), HOME: home, USERPROFILE: home, CLAUDE_CONFIG_DIR: account };
}

/**
 * The two commands that install the fixture, in order. The export is registered as the stack's marketplace BEFORE the installer
 * runs, so the core it installs is this tree's: the installer keeps a registration it finds under its key.
 */
export function installSteps({ source, selection }: FixturePaths, scope: string): Step[]
{
    const installer = path.join(source, 'scripts', 'install', 'alfred-code.js');
    return [
        { name: 'marketplace add', program: 'claude', args: ['plugin', 'marketplace', 'add', source] },
        { name: 'install', program: process.execPath, args: [installer, 'install', '--source', source, '--selection', selection, ...(scope ? ['--scope', scope] : [])] },
    ];
}
