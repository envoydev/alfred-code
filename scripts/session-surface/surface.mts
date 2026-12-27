// The map itself: the install read, its rows and flags in the order they print, and the hooks' part where they are run.
import os from 'node:os';
import path from 'node:path';
import { CAP_FILE, CAP_LINE, HOUSE } from './constants.mts';
import { membersEntered } from './effects.mts';
import { collectHooks, hookRow, probeRuns, sharedEvents } from './hooks.mts';
import { readInstall } from './install-effects.mts';
import { probe } from './probe-effects.mts';
import { agentListing, memoryRows, ruleRows, serverPart, skillListing, standingTexts } from './rows.mts';
import { budgetFindings, isLoaderSent, overlapFlags, totalsOf, withLoaderRules } from './totals.mts';
import type { Hook, Install, Surface, SurfaceOptions } from './types.mts';
import { readTextOrNull } from '../core/disk-reads.mts';
import { toPosix } from '../core/paths.mts';

// No machine path leaves the map: the account dir, the project and the home dir print as names, so a report
// pasted from it carries shapes, never a local path (the repo is public, and so is what is said about it).
// Every path prints with forward slashes, so a map reads the same on every OS (the gate's Windows leg, 2026-10-16).
function tidier({ account, projectRoot }: Install): (text: string) => string
{
    const names: [string, string][] = [[account.dir, '~config'], [projectRoot, '<project>'], [os.homedir(), '~']];
    return (text) => toPosix(names.reduce((tidied, [from, to]) => tidied.split(from).join(to), text));
}

function runHooks(install: Install, hooks: readonly Hook[], options: SurfaceOptions): ReturnType<typeof probe>
{
    if (!options.runHooks) return { rows: [], flags: [], injections: [], writes: { project: [], stray: [] }, ran: new Set() };
    const seat = install.agents.find((agent) => agent.owner === HOUSE && !install.settings.deniedAgents.has(agent.listed))?.listed || 'general-purpose';
    return probe(install, hooks, (model) => probeRuns(seat, model), options);
}

/**
 * Maps what a fresh session in one installed project is sent.
 * @param projectRoot - The project folder.
 * @param options - What the command line's flags say; with `runHooks` each hook runs once and writes as in a session.
 * @returns The rows by load point and owner, the flags, the totals and what the map does not measure.
 */
export function surface(projectRoot: string, options: SurfaceOptions = {}): Surface
{
    const install = readInstall(projectRoot, options);
    const { account, part } = install;
    const tidy = tidier(install);
    const [skills, agents, servers] = [skillListing(install), agentListing(install), serverPart(install)];
    const hooks = collectHooks(install.hookSources);
    const probed = runHooks(install, hooks, options);
    const strayFlags = probed.writes.stray.map((file) => ({ kind: 'stray-write', detail: `a hook wrote outside the project: ${file.startsWith(account.dir) ? `~config/${path.relative(account.dir, file)}` : file}` }));
    const rows = withLoaderRules([
        ...memoryRows(install), ...part.rows, ...ruleRows(install), ...skills.rows, ...agents.rows, ...probed.rows, ...hooks.filter((hook) => !probed.ran.has(hook)).map(hookRow),
    ]);
    const cap = Number(CAP_LINE.exec(readTextOrNull(CAP_FILE) ?? '')?.[1]) || null;
    const totals = totalsOf(rows, { manualOnly: skills.manualOnly, denied: agents.denied }, options, cap);
    const budget = budgetFindings(totals, options);
    const flags = [
        ...part.flags, ...skills.flags, ...agents.flags, ...servers.flags, ...sharedEvents(hooks), ...probed.flags, ...strayFlags,
        ...overlapFlags([...standingTexts(install), ...probed.injections], isLoaderSent(rows)), ...budget.flags,
    ];
    const notMeasured = [
        ...part.notMeasured, ...agents.notMeasured, ...servers.notMeasured,
        ...(options.runHooks ? [] : ['hook output at session start, per turn, dispatch and compaction - not run (pass --run-hooks on a throwaway fixture)']), ...budget.notMeasured,
    ];
    return {
        project: path.basename(install.projectRoot), rows: rows.map(({ note, ...row }) => ({ note: tidy(note), ...row, source: tidy(row.source) })), flags: flags.map((flag) => ({ ...flag, detail: tidy(flag.detail) })),
        totals, notMeasured: notMeasured.map(tidy), writes: probed.writes, members: membersEntered(install.projectRoot),
    };
}
