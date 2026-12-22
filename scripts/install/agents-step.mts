// agents-step.mts - the run's one choice of which agents alfred serves (ALFRED_CODE_AGENTS), resolved once and early.
// The flag (`--agents`) wins over the saved value; with neither the key is absent and both agents are served. The reader is
// stack/hooks/layout-variables.mts (agentsOf); every gate of the spec's table reads `ctx.agents`, never the key itself.

import path from 'node:path';
import * as stampLayer from './stamp-command.mts';
import { AGENTS_DEFAULT, AGENTS_KEY, parseAgents, CLAUDE_NOT_SERVED, variablesName } from '../../stack/hooks/layout-variables.mts';
import type { AgentsRead } from '../../stack/hooks/layout-variables.mts';
import * as variables from './variables.mts';
import { readAgents } from './agents-read.mts';
import { log, plain } from './alfred-code-steps.mts';
import type { InstallerContext } from './alfred-code-context.mts';
import type { ParsedArgs } from './args.mts';

export interface AgentsChoice { value: string; claude: boolean; cursor: boolean; source: 'saved' | '--agents' | 'default - both'; dropped: boolean }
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
 * key), for --print-plan (read-only; agentsStep says it and reads the default) and when --agents is given (the flag writes over it).
 */
export function malformedRefusal(o: { projectRoot: string; dataRoot: string; configDir: string; args: Pick<ParsedArgs, 'action' | 'printPlan' | 'agents'> }): string
{
    if (o.args.action === 'uninstall' || o.args.printPlan || o.args.agents) return '';
    const read = readAgents(o.projectRoot, { configDir: o.configDir, dataRoot: o.dataRoot });
    return read.error === '' ? '' : `error: ${read.error}${inPlace(read, o.projectRoot, o.dataRoot)}; fix that line or pass --agents claude|cursor|claude,cursor`;
}

/**
 * The run's choice from the flag and the saved value. At `local` scope a `variables.json` git tracks is the team's: a flag that
 * differs from its value is dropped, the team's value holds, and the line says so (the same rule and words as the layers'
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
    // The team's file is held when git tracks it or does not say it does not (variables.heldNameByGit); the value it holds is what the
    // run serves - the whole chain's (a workspace root, settings.local.json), as the layers' variables step reads it.
    const dataDir = path.resolve(ctx.projectRoot, ctx.dataInfo.root);
    const heldName = ctx.args.scope === 'local' && ctx.args.agents !== '' ? variables.heldNameByGit(dataDir, variablesName(dataDir)) : null;
    const { choice, lines } = chooseAgents({ flag: ctx.args.agents, saved, scope: ctx.args.scope, tracked: heldName !== null, team: saved, name: heldName ?? variablesName(dataDir) });
    for (const line of lines) log(ctx, line);
    ctx.agents = choice;
    // The mark: a team value held against a differing flag, so the guided update does not ask the project again.
    ctx.agentsAsked = choice.dropped;
    if (choice.dropped) ctx.args.agents = '';
    // An answer is recorded from the stamp's own list first, so an earlier answered key (the docs versioning) survives.
    if (ctx.args.agents) ctx.answeredEnv = [...new Set([...stampLayer.readAnsweredEnv(ctx.stampFile), AGENTS_KEY])];
    if (!choice.claude && ctx.args.autoCompact)
    {
        plain(ctx, `auto-compact: ${CLAUDE_NOT_SERVED} - --auto-compact not applied`);
        ctx.args.autoCompact = '';
        ctx.compactHeld = true;
    }
    plain(ctx, choiceLine(choice));
}
