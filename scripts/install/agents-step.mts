// agents-step.mts - the run's one choice of which agents alfred serves (ALFRED_CODE_AGENTS), resolved once and early.
// The flag (`--agents`) wins over the saved value; with neither the key is absent and both agents are served. The reader is
// stack/hooks/layout-variables.mts (agentsOf); every gate of the spec's table reads `ctx.agents`, never the key itself.

import path from 'node:path';
import * as stampLayer from './stamp-command.mts';
import { AGENTS_DEFAULT, AGENTS_KEY, parseAgents, CLAUDE_NOT_SERVED, variablesName } from '../../stack/hooks/layout-variables.mts';
import type { AgentsRead } from '../../stack/hooks/layout-variables.mts';
import * as variables from './variables.mts';
import { readAgents, teamAgents, unreadAgents } from './agents-read.mts';
import { AGENTS_MINE_REMOVE, AGENTS_MINE_TEAM, ignoreExit, mineRefusal, servedAgents, teamState, teamTracked } from './agents-mine.mts';
import { localUnusable } from './settings-targets.mts';
import { log, plain } from './alfred-code-steps.mts';
import type { InstallerContext } from './alfred-code-context.mts';
import type { ParsedArgs } from './args.mts';

export interface AgentsChoice { value: string; claude: boolean; cursor: boolean; source: 'saved' | '--agents' | 'default - both' | 'yours'; dropped: boolean }
/** The stamp's `told-tracked` entry for the line that says the tuning keys of a Claude Code left out stay. */
export const TUNING_LEFT = 'tuning-left:claude';

export const choiceLine = (c: AgentsChoice): string => `agents: ${c.value} (${c.source})`;

// The place a saved value was read from, as a reader of the refusal can open it ('own' is the project's variables file, the one
// it holds; 'env' is a layer of settings.json files, since the installer's read holds no launch env; the other names are a workspace member's).
const placeOf = (read: AgentsRead, projectRoot: string, dataRoot: string): string =>
{
    if (read.from === 'own') return `${dataRoot}/${variablesName(path.resolve(projectRoot, dataRoot))}`;
    if (read.from === 'env') return '.claude/settings.json or the account settings.json (env)';
    if (read.from === 'settings.local.json') return '.claude/settings.local.json';
    return read.from;
};
const inPlace = (read: AgentsRead, projectRoot: string, dataRoot: string): string => (read.from === '' ? '' : ` (in ${placeOf(read, projectRoot, dataRoot)})`);

/**
 * The one error line of a malformed saved value, before the run writes anything: '' for uninstall (it reads the stamp, not the
 * key), for --print-plan (read-only; agentsStep says it and reads the default) and when the run's flag writes over the value:
 * --agents-mine over settings.local.json, --agents over any other place, and over settings.local.json too outside a team project.
 * In a team project --agents writes the team's file, so a developer's bad value would stay and be read first. git is asked only
 * where a value is bad.
 */
export function malformedRefusal(o: { projectRoot: string; dataRoot: string; configDir: string; args: Pick<ParsedArgs, 'action' | 'printPlan' | 'agents' | 'agentsMine' | 'scope'> }): string
{
    if (o.args.action === 'uninstall' || o.args.printPlan) return '';
    const read = readAgents(o.projectRoot, { configDir: o.configDir, dataRoot: o.dataRoot });
    if (read.error === '') return '';
    const local = read.from === 'settings.local.json';
    if (local && o.args.agentsMine) return '';
    const team = teamTracked(o.projectRoot, o.dataRoot);
    if (o.args.agents && !(team && local)) return '';
    const hint = team && local ? 'fix that line or pass --agents-mine claude|cursor|claude,cursor'
        : team && o.args.scope === 'local' ? 'fix that line with the team' : 'fix that line or pass --agents claude|cursor|claude,cursor';
    return `error: ${read.error}${inPlace(read, o.projectRoot, o.dataRoot)}; ${hint}`;
}

/**
 * The run's choice from the flag and the saved value. At `local` scope a `variables.json` git tracks is the team's: a flag that
 * differs from its value is dropped, the team's value holds, and the line says so (the same rule as the layers'
 * variables step); one equal to it is dropped without a line. `team` is the value the run would serve without the flag (the chain's read); an absent key is both agents and a malformed one always differs.
 */
export function chooseAgents(o: { flag: string; saved: AgentsRead; scope: string; tracked: boolean; team: AgentsRead; name?: string }): { choice: AgentsChoice; lines: string[] }
{
    const flag = o.flag ? parseAgents(o.flag) : null;
    const lines: string[] = [];
    const name = o.name ?? variables.FILE;
    // A flag the team's file holds, equal or differing, is never written: a differing one is said, an equal one needs no line (the team's value already serves,
    // and a copy in settings.local.json would pin this developer to it). Both leave the mark, so the guided update does not ask again.
    const dropped = Boolean(flag) && o.scope === 'local' && o.tracked;
    if (dropped && (o.team.error !== '' || flag!.value !== o.team.value))
    {
        const reads = o.team.error !== '' ? `holds an invalid value (${o.team.error})` : `reads ${o.team.saved ? o.team.value : `nothing (read as ${AGENTS_DEFAULT})`}`;
        lines.push(`  !! variables: ${AGENTS_KEY} - ${name} is tracked here and the chain ${reads}; change it with the team - to choose for yourself alone, pass --agents-mine ${flag!.value}`);
    }
    const read = flag && !dropped ? flag : o.saved;
    const source: AgentsChoice['source'] = flag && !dropped ? '--agents' : o.saved.saved ? 'saved' : 'default - both';
    return { choice: { value: read.value, claude: read.claude, cursor: read.cursor, source, dropped }, lines };
}

export function agentsStep(ctx: InstallerContext): void
{
    const saved = readAgents(ctx.projectRoot, { configDir: ctx.configDir, dataRoot: ctx.dataInfo.root });
    // A malformed saved value stops a writing run before it starts (malformedRefusal); a read-only run reads both agents and says so.
    if (saved.error !== '' && ctx.args.printPlan && !ctx.args.agents)
        plain(ctx, `  !! ${saved.error}${inPlace(saved, ctx.projectRoot, ctx.dataInfo.root)} - read as ${AGENTS_DEFAULT}; fix it before the next update`);
    // A team project (git answers 'tracked'): the team's own files decide `ctx.agents`, never a developer's settings.local.json or
    // account file. Elsewhere the whole chain's read does.
    const state = teamState(ctx.projectRoot, ctx.dataInfo.root);
    ctx.agentsTeam = state === 'tracked';
    const team = ctx.agentsTeam ? teamAgents(ctx.projectRoot, { configDir: ctx.configDir, dataRoot: ctx.dataInfo.root }) : saved;
    // A --agents at local scope is dropped where git tracks the file or does not say it does not (variables.heldNameByGit).
    const dataDir = path.resolve(ctx.projectRoot, ctx.dataInfo.root);
    const heldName = ctx.args.scope === 'local' && ctx.args.agents !== '' ? variables.heldNameByGit(dataDir, variablesName(dataDir)) : null;
    // A variables file that is there and gives no values: its choice is unknown, not absent. Both agents are served, so no prune follows,
    // and no developer value is written. A --agents that holds (not dropped above) is the run's own answer and needs no read.
    const found = unreadAgents(ctx.projectRoot, { configDir: ctx.configDir, dataRoot: ctx.dataInfo.root, team: ctx.agentsTeam });
    const unread = ctx.args.agents === '' || heldName !== null ? found : null;
    ctx.agentsUnread = unread !== null;
    if (unread)
        log(ctx, `  !! agents: ${unread.name} cannot be read (${unread.why}) - the saved choice is unknown, so this run serves both agents and removes nothing for either`);
    const held = unread ? parseAgents(undefined) : team;
    const { choice, lines } = chooseAgents({ flag: ctx.args.agents, saved: held, scope: ctx.args.scope, tracked: heldName !== null, team: held, name: heldName ?? variablesName(dataDir) });
    for (const line of lines) log(ctx, line);
    ctx.agents = choice;
    // The mark: a team value held against a differing flag, so the guided update does not ask the project again.
    ctx.agentsAsked = choice.dropped;
    if (choice.dropped) ctx.args.agents = '';
    // An answer is recorded from the stamp's own list first, so an earlier answered key (the docs versioning) survives.
    if (ctx.args.agents) ctx.answeredEnv = [...new Set([...stampLayer.readAnsweredEnv(ctx.stampFile), AGENTS_KEY])];
    ctx.agentsMine = null;
    if (ctx.args.agentsMine)
    {
        const refusal = unread ? `!! agents: ${unread.name} cannot be read - your own choice is not written`
            : mineRefusal({ team: state, ignored: ignoreExit(ctx.projectRoot), unusable: localUnusable(path.join(ctx.claudeDir, 'settings.local.json')) });
        if (refusal) log(ctx, `  ${refusal}`);
        else ctx.agentsMine = ctx.args.agentsMine === AGENTS_MINE_TEAM ? AGENTS_MINE_REMOVE : ctx.args.agentsMine;
    }
    ctx.agentsServed = ctx.agentsTeam && !unread ? servedAgents({ mine: ctx.agentsMine, full: saved, choice }) : choice;
    if (!ctx.agentsServed.claude && ctx.args.autoCompact)
    {
        plain(ctx, `auto-compact: ${CLAUDE_NOT_SERVED} - --auto-compact not applied`);
        ctx.args.autoCompact = '';
        ctx.compactHeld = true;
    }
    plain(ctx, choiceLine(choice));
    if (ctx.agentsServed.source === 'yours') plain(ctx, `agents: ${ctx.agentsServed.value} (yours, .claude/settings.local.json)`);
}
