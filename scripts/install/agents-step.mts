// agents-step.mts - the run's one choice of which agents alfred serves (ALFRED_CODE_AGENTS), resolved once and early.
// The flag (`--agents`) wins over the saved value; with neither the key is absent and both agents are served. The reader is
// stack/hooks/layout-variables.mts (agentsOf); every gate of the spec's table reads `ctx.agents`, never the key itself.

import path from 'node:path';
import * as stampLayer from './stamp-command.mts';
import { AGENTS_DEFAULT, AGENTS_KEY, parseAgents, CLAUDE_NOT_SERVED, variablesName } from '../../stack/hooks/layout-variables.mts';
import type { AgentsRead } from '../../stack/hooks/layout-variables.mts';
import * as variables from './variables.mts';
import { readAgents, teamAgents } from './agents-read.mts';
import { AGENTS_MINE_REMOVE, AGENTS_MINE_TEAM, agentsDoubt, accountUnread, mineBlocked, nameHold, ownValueServes, servedAgents, settingsUnread, teamState, unknownWhy, unreadChoice } from './agents-mine.mts';
import { AGENTS_DEFAULT_SOURCE, AGENTS_FLAG_SOURCE } from './cursor-rules/constants.mts';
import { log, plain } from './alfred-code-steps.mts';
import type { InstallerContext } from './alfred-code-context.mts';
import type { ParsedArgs } from './args-types.mts';

export interface AgentsChoice { value: string; claude: boolean; cursor: boolean; source: 'saved' | '--agents' | 'default - both' | 'yours'; dropped: boolean }
/** The stamp's `told-tracked` entry for the line that says the tuning keys of a Claude Code left out stay. */
export const TUNING_LEFT = 'tuning-left:claude';

const choiceLine = (c: AgentsChoice): string => `agents: ${c.value} (${c.source})`;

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

// In a team project the two settings files the 'env' place stands for are told apart: the team read holds the project's and never
// the account's, so a value it cannot take is the former, and one the full read alone cannot take is the latter.
const teamPlace = (read: AgentsRead, projectRoot: string, dataRoot: string): string =>
    (read.from === 'env' ? ' (in .claude/settings.json)' : inPlace(read, projectRoot, dataRoot));
const ownPlace = (read: AgentsRead, projectRoot: string, dataRoot: string): string =>
    (read.from === 'env' ? ' (in the account settings.json)' : inPlace(read, projectRoot, dataRoot));
// The developer's own places in a team project: settings.local.json, and the account file.
const isOwn = (full: AgentsRead, team: AgentsRead): boolean => full.from === 'settings.local.json' || (full.from === 'env' && team.error === '');

const HINT_TEAM = 'fix that line or pass --agents claude|cursor|claude,cursor';
const HINT_MINE = 'fix that line or pass --agents-mine claude|cursor|claude,cursor';
// A removal takes no value to pass: the line comes out by hand, from the file that holds it.
const hintByHand = (read: AgentsRead): string =>
    `delete the ${AGENTS_KEY} line from ${read.from === 'env' ? 'the account settings.json' : '.claude/settings.local.json'} by hand - the team's value then serves`;

/**
 * The error of a malformed saved value, before the run writes anything: '' for uninstall (it reads the stamp, not the key), for
 * --print-plan (read-only; agentsStep says it) and when the run's flag writes over the value. Outside a team project the whole
 * chain's read decides, and --agents writes over it. In a team project the team's files are judged apart from a developer's own
 * value, which may hide theirs: --agents writes over theirs where it is not dropped (any scope but local), and --agents-mine over
 * the developer's own only where its write will happen, else the D3 line goes first. git is asked only where a value is bad.
 */
export function malformedRefusal(o: { projectRoot: string; dataRoot: string; configDir: string; args: Pick<ParsedArgs, 'action' | 'printPlan' | 'agents' | 'agentsMine' | 'scope'> }): string
{
    if (o.args.action === 'uninstall' || o.args.printPlan) return '';
    const where = { configDir: o.configDir, dataRoot: o.dataRoot };
    const full = readAgents(o.projectRoot, where);
    const team = teamAgents(o.projectRoot, where);
    if (full.error === '' && team.error === '') return '';
    const state = teamState(o.projectRoot, o.dataRoot);
    const line = (read: AgentsRead, place: string, hint: string): string => `error: ${read.error}${place}; ${hint}`;
    if (state !== 'tracked') return full.error === '' || o.args.agents ? '' : line(full, inPlace(full, o.projectRoot, o.dataRoot), HINT_TEAM);
    const local = o.args.scope === 'local';
    if (team.error !== '' && (!o.args.agents || local))
        return line(team, teamPlace(team, o.projectRoot, o.dataRoot), local ? 'fix that line with the team' : HINT_TEAM);
    if (full.error === '' || !isOwn(full, team)) return '';
    // The team file --agents writes outranks the account file, never settings.local.json.
    if (o.args.agents && !local && full.from === 'env') return '';
    let why = '';
    // `team` removes only one of the three literals, so it writes over no malformed value.
    if (o.args.agentsMine && o.args.agentsMine !== AGENTS_MINE_TEAM)
    {
        const blocked = mineBlocked(o.projectRoot, state, unreadChoice(o.projectRoot, { ...where, team: true, from: team.from, ownServes: true }));
        if (blocked === '') return '';
        why = `${blocked}\n`;
    }
    return why + line(full, ownPlace(full, o.projectRoot, o.dataRoot), o.args.agentsMine === AGENTS_MINE_TEAM ? hintByHand(full) : HINT_MINE);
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
    const dropped = flag !== null && o.scope === 'local' && o.tracked;
    if (dropped && (o.team.error !== '' || flag.value !== o.team.value))
    {
        const reads = o.team.error !== '' ? `holds an invalid value (${o.team.error})` : `reads ${o.team.saved ? o.team.value : `nothing (read as ${AGENTS_DEFAULT})`}`;
        lines.push(`  !! variables: ${AGENTS_KEY} - ${name} is tracked here and the chain ${reads}; change it with the team - to choose for yourself alone, pass --agents-mine ${flag.value}`);
    }
    const read = flag && !dropped ? flag : o.saved;
    const source: AgentsChoice['source'] = flag && !dropped ? AGENTS_FLAG_SOURCE : o.saved.saved ? 'saved' : AGENTS_DEFAULT_SOURCE;
    return { choice: { value: read.value, claude: read.claude, cursor: read.cursor, source, dropped }, lines };
}

export function agentsStep(ctx: InstallerContext): void
{
    const saved = readAgents(ctx.projectRoot, { configDir: ctx.configDir, dataRoot: ctx.dataInfo.root });
    // A team project (git answers 'tracked'): the team's own files decide `ctx.agents`, never a developer's settings.local.json or
    // account file. Elsewhere the whole chain's read does.
    const state = teamState(ctx.projectRoot, ctx.dataInfo.root);
    ctx.agentsTeam = state === 'tracked';
    const team = ctx.agentsTeam ? teamAgents(ctx.projectRoot, { configDir: ctx.configDir, dataRoot: ctx.dataInfo.root }) : saved;
    // A --agents at local scope is dropped where git tracks the file or does not say it does not (variables.heldNameByGit).
    const dataDir = path.resolve(ctx.projectRoot, ctx.dataInfo.root);
    const heldName = ctx.args.scope === 'local' && ctx.args.agents !== '' ? variables.heldNameByGit(dataDir, variablesName(dataDir)) : null;
    // A variables file that is there and gives no values, or a settings.json that does not parse with no key above it: the choice is
    // unknown, not absent. Both agents are served, so no prune follows, and no developer value is written. A --agents that holds
    // (not dropped above) is the run's own answer and needs no read.
    // A malformed saved value stops a writing run before it starts (malformedRefusal); a read-only run reads both agents and says so,
    // of the team's value too where a developer's own hides it.
    if (ctx.args.printPlan)
    {
        const say = (read: AgentsRead, place: string): void => { plain(ctx, `  !! ${read.error}${place} - read as ${AGENTS_DEFAULT}; fix it before the next update`); };
        const teamBad = ctx.agentsTeam && team.error !== '';
        if (teamBad && (!ctx.args.agents || heldName !== null)) say(team, teamPlace(team, ctx.projectRoot, ctx.dataInfo.root));
        if (saved.error !== '' && !ctx.args.agents && !(teamBad && !isOwn(saved, team)))
            say(saved, (ctx.agentsTeam ? ownPlace : inPlace)(saved, ctx.projectRoot, ctx.dataInfo.root));
        const broken = ctx.agentsTeam ? settingsUnread(path.join(ctx.projectRoot, '.claude', 'settings.local.json')) : '';
        if (broken) plain(ctx, `  !! agents: .claude/settings.local.json cannot be read (${broken}) - fix it before the next update`);
    }
    // Whether --agents-mine writes is settled first: a refused flag counts for nothing, so what the developer holds decides.
    const where = { configDir: ctx.configDir, dataRoot: ctx.dataInfo.root, team: ctx.agentsTeam, from: team.from };
    const read = ctx.args.agents === '' || heldName !== null;
    // The write or the removal is in settings.local.json, which outranks the account file: a broken one stops neither.
    const refusal = ctx.args.agentsMine ? mineBlocked(ctx.projectRoot, state, read ? unreadChoice(ctx.projectRoot, { ...where, ownServes: true }) : null) : '';
    const writes = ctx.args.agentsMine !== '' && refusal === '';
    // A value of the developer's own, held or written by this run, outranks the account file; a removal takes theirs away.
    const found = unreadChoice(ctx.projectRoot, { ...where, ownServes: writes ? ctx.args.agentsMine !== AGENTS_MINE_TEAM : ownValueServes(saved) });
    const unread = read ? found : null;
    ctx.agentsUnread = unread !== null;
    if (unread)
        log(ctx, `  !! agents: ${unread.name} cannot be read (${unread.why}) - the saved choice is unknown, so this run serves both agents and removes nothing for either`);
    const held = unread ? parseAgents(undefined) : team;
    const { choice, lines } = chooseAgents({ flag: ctx.args.agents, saved: held, scope: ctx.args.scope, tracked: heldName !== null, team: held, name: heldName ?? variablesName(dataDir) });
    // Over an unread file a dropped flag has no team value to compare with, and no --agents-mine to offer.
    if (unread && choice.dropped) log(ctx, `  !! agents: --agents ${ctx.args.agents} dropped - ${unread.name} cannot be read`);
    else for (const line of lines) log(ctx, line);
    ctx.agents = choice;
    // The mark: a team value held against a differing flag, so the guided update does not ask the project again.
    ctx.agentsAsked = choice.dropped && !unread;
    const droppedFlag = choice.dropped ? ctx.args.agents : '';
    if (choice.dropped) ctx.args.agents = '';
    // An answer is recorded from the stamp's own list first, so an earlier answered key (the docs versioning) survives.
    if (ctx.args.agents) ctx.answeredEnv = [...new Set([...stampLayer.readAnsweredEnv(ctx.stampFile), AGENTS_KEY])];
    ctx.agentsMine = null;
    if (ctx.args.agentsMine)
    {
        const account = writes ? accountUnread(ctx.configDir) : '';
        if (account && !unread) log(ctx, `  !! agents: the account settings.json cannot be read (${account}) - fix it; your choice in .claude/settings.local.json is written all the same`);
        if (refusal) log(ctx, `  ${refusal}`);
        else ctx.agentsMine = ctx.args.agentsMine === AGENTS_MINE_TEAM ? AGENTS_MINE_REMOVE : ctx.args.agentsMine;
    }
    ctx.agentsServed = ctx.agentsTeam && !unread ? servedAgents({ mine: ctx.agentsMine, full: saved, choice }) : choice;
    ctx.agentsOwnHeld = saved.from === 'settings.local.json';
    // Under an unknown git answer an account value is the developer's own where the team's files would not give the same read.
    const account = state === 'unknown' && saved.from === 'env' && teamAgents(ctx.projectRoot, { configDir: ctx.configDir, dataRoot: ctx.dataInfo.root }).from !== 'env';
    ctx.agentsDoubt = agentsDoubt({ state, own: ctx.args.agentsMine !== '' || saved.from === 'settings.local.json' || account, localBroken: settingsUnread(path.join(ctx.projectRoot, '.claude', 'settings.local.json')) !== '' });
    // Before anything reads the name answer: the files' renames, the seed's move and the stamp's `instructions-file` line.
    const unknown = unknownWhy(ctx.projectRoot, { doubt: ctx.agentsDoubt, dataRoot: ctx.dataInfo.root, unread });
    ctx.nameHold = nameHold({ team: choice, served: ctx.agentsServed, droppedFlag, answer: ctx.args.instructionsFile, unknown });
    if (ctx.nameHold?.answered) ctx.args.instructionsFile = '';
    if (!ctx.agentsServed.claude && ctx.args.autoCompact)
    {
        plain(ctx, `auto-compact: ${CLAUDE_NOT_SERVED} - --auto-compact not applied`);
        ctx.args.autoCompact = '';
        ctx.compactHeld = true;
    }
    plain(ctx, choiceLine(choice));
    if (ctx.agentsServed.source === 'yours') plain(ctx, `agents: ${ctx.agentsServed.value} (yours, .claude/settings.local.json)`);
    // An account value serves a team project's developer only over no team key.
    else if (ctx.agentsTeam && !unread && saved.from === 'env' && ctx.agentsServed.value !== choice.value)
        plain(ctx, `agents: ${ctx.agentsServed.value} (yours, the account settings.json)`);
}
