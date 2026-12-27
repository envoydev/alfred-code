// agents-mine.mts - one developer's own agents choice in a team project (--agents-mine): the one team-project test, the
// checks before the choice may be written, which value serves this developer, and what the walks show of both. No installer
// step module is imported.

import fs from 'node:fs';
import path from 'node:path';
import { AGENTS_KEY, OLD_VARIABLES_FILE, VARIABLES_FILE, agentsBothLines, agentsLine, parseAgents, valueIn, variablesName } from '../../stack/hooks/layout-variables.mts';
import type { AgentsRead, UnreadVariables } from '../../stack/hooks/layout-variables.mts';
import * as variables from './variables.mts';
import { localUnusable } from './settings-targets.mts';
import { TRACKED_LOCAL } from './settings-targets-constants.mts';
import { SettingsError, readSettings } from './settings-files.mts';
import { readAgents, teamAgents, unreadAgents } from './agents-read.mts';
import { AGENTS_DEFAULT_SOURCE, AGENTS_FLAG_SOURCE } from './cursor-rules/constants.mts';
import { GIT_TIMEOUT_MS } from './variables-constants.mts';
import { spawnCommand } from './runtime.mts';
import { accountDir } from './stamp-install.mts';
import type { AgentsChoice } from './agents-step.mts';

/** `ctx.agentsMine` for `--agents-mine team`: the developer's own value is to be removed. */
export const AGENTS_MINE_REMOVE = 'remove';
/** The flag's spelling of that removal. */
export const AGENTS_MINE_TEAM = 'team';

/**
 * git's answer for the variables file the project holds, the first candidate it does not call untracked. An 'unknown' ends the
 * asking: a git that hangs would cost one more timeout, and the write gate and the read side both take that answer.
 */
export function teamState(projectRoot: string, dataRoot: string, state: (file: string) => variables.TrackedState = variables.trackedState): variables.TrackedState
{
    const dir = path.resolve(projectRoot, dataRoot);
    for (const name of new Set([variablesName(dir), VARIABLES_FILE, OLD_VARIABLES_FILE]))
    {
        const seen = state(path.join(dir, name));
        if (seen !== 'untracked') return seen;
    }
    return 'untracked';
}

/**
 * The one team-project test, for the read side and the write gate alike. 'unknown' is false: counted as a team project, a broken
 * git would hide every checkout's own settings.local.json value.
 */
export const teamTracked = (projectRoot: string, dataRoot: string, state: (file: string) => variables.TrackedState = variables.trackedState): boolean =>
    teamState(projectRoot, dataRoot, state) === 'tracked';

/** The exit of one git question that only its status answers; null when git did not start or did not answer in time. */
function gitExit(projectRoot: string, args: readonly string[], env: NodeJS.ProcessEnv, run: typeof spawnCommand): number | null
{
    try
    {
        return run('git', ['-c', 'core.fsmonitor=false', ...args],
            { cwd: projectRoot, stdio: 'ignore', windowsHide: true, timeout: GIT_TIMEOUT_MS, env: { ...process.env, GIT_OPTIONAL_LOCKS: '0', ...env } }).status;
    }
    catch { return null; }
}

/** `git check-ignore`'s exit for the developer's settings file; null when git did not start or did not answer in time. */
export const ignoreExit = (projectRoot: string, run: typeof spawnCommand = spawnCommand): number | null =>
    gitExit(projectRoot, ['check-ignore', '-q', '--', '.claude/settings.local.json'], {}, run);

/** Whether the developer's settings file is a link, dangling or not: a write would follow it to a file the checks never saw. */
export function localIsLink(file: string): boolean
{
    try { return fs.lstatSync(file).isSymbolicLink(); }
    catch { return false; }
}

/**
 * git's answer for the developer's settings file under any case of its name: on a disk that ignores case, a tracked
 * `Settings.local.json` is the file a write lands in. 'unknown' where git does not answer.
 */
export function localTracked(projectRoot: string, run: typeof spawnCommand = spawnCommand): variables.TrackedState
{
    const status = gitExit(projectRoot, ['ls-files', '--error-unmatch', '--', ':(icase).claude/settings.local.json'], { GIT_LITERAL_PATHSPECS: '0' }, run);
    if (status === 0) return 'tracked';
    return status === 1 ? 'untracked' : 'unknown';
}

/** Why the writer would not keep the file's `env`, or '': one that is no object would be replaced whole. */
function envUnusable(file: string): string
{
    let env: unknown;
    try { env = readSettings(file).data.env; }
    catch { return ''; } // localUnusable names that file
    return variables.envNotObject(env) ? variables.ENV_UNUSABLE : '';
}

/**
 * '' when the developer's choice may be written, else the first line that applies. `link` is localIsLink, `local` localTracked,
 * `unusable` settings-targets' localUnusable or envUnusable.
 */
export function mineRefusal(o: { team: variables.TrackedState; link?: boolean; local?: variables.TrackedState; ignored: number | null; unusable: string }): string
{
    if (o.team === 'untracked') return "!! agents: variables.json is not the team's here - pass --agents";
    if (o.team !== 'tracked') return "!! agents: git could not say whether variables.json is the team's here - your own choice is not written";
    if (o.link) return '!! agents: .claude/settings.local.json is a link - your own choice is not written; replace the link with a plain file';
    if (o.local === 'tracked') return `!! agents: .claude/settings.local.json is ${TRACKED_LOCAL} - your own choice is not written`;
    if (o.local === 'unknown') return '!! agents: git could not say whether .claude/settings.local.json is tracked - your own choice is not written';
    if (o.ignored === 1) return '!! agents: git does not ignore .claude/settings.local.json here - your own choice is not written; add it to .gitignore';
    if (o.ignored !== 0) return '!! agents: git could not say whether .claude/settings.local.json is ignored - your own choice is not written';
    return o.unusable === '' ? '' : `!! agents: .claude/settings.local.json is ${o.unusable} - your own choice is not written`;
}

/**
 * The one line that says why this run writes no developer value, or ''. One home, so the installer's refusal of a malformed value,
 * the step that takes --agents-mine and `variables.js set --mine` never disagree on whether the write happens.
 */
export function mineBlocked(projectRoot: string, state: variables.TrackedState, unread: UnreadVariables | null): string
{
    if (unread) return `!! agents: ${unread.name} cannot be read - your own choice is not written`;
    const file = path.join(projectRoot, '.claude', 'settings.local.json');
    return mineRefusal({ team: state, link: localIsLink(file), local: state === 'tracked' ? localTracked(projectRoot) : 'untracked',
        ignored: ignoreExit(projectRoot), unusable: localUnusable(file) || envUnusable(file) });
}

/**
 * Which passes a served value changes from what the team's read alone does, judged on each pass's effective pick. An absent team
 * key is no pick for the Cursor pass, which skips there; the native pass and the modes step act on `default - both`, so their bit
 * is compared at every source.
 */
export function bitsDiffer(team: AgentsChoice, served: AgentsChoice): { claude: boolean; cursor: boolean }
{
    const cursor = team.source === AGENTS_DEFAULT_SOURCE ? served.source !== AGENTS_DEFAULT_SOURCE
        : served.source !== AGENTS_DEFAULT_SOURCE && served.cursor !== team.cursor;
    return { claude: served.claude !== team.claude, cursor };
}

/**
 * Set where the instruction files keep their names this run: the files, the index and the stamp's answer. `line` says why;
 * `answered` where a name answer was taken out for it.
 */
export type NameHold = { answered: boolean; line: string } | null;
const NAME_HELD_LINE = '  !! instructions-file: Claude Code is left out for you alone, so no instruction file is renamed - the name is the team\'s choice: run this with --agents-mine team, or by a developer whom Claude Code serves';
/**
 * Held over anything that leaves what serves this developer unknown (`unknown` names it, '' for none), and where Claude Code is
 * left out by what serves them alone, or by an answer the run dropped, while the team's value serves it. The second takes out an
 * `agents` answer alone; the first any answer.
 */
export function nameHold(o: { team: AgentsChoice; served: AgentsChoice; droppedFlag: string; answer: string; unknown: string }): NameHold
{
    if (o.unknown !== '')
        return { answered: o.answer !== '', line: `  !! instructions-file: ${o.unknown}, so what serves you is unknown and no instruction file is renamed - fix that, then run this again` };
    const leftOut = !o.served.claude || (o.droppedFlag !== '' && !parseAgents(o.droppedFlag).claude);
    return o.team.claude && leftOut ? { answered: o.answer === 'agents', line: NAME_HELD_LINE } : null;
}

/** What leaves this developer's choice unknown, in words: git's answer, their own broken file, or the file unreadChoice named. */
export function unknownWhy(projectRoot: string, o: { doubt: AgentsDoubt; dataRoot: string; unread: UnreadVariables | null }): string
{
    if (o.doubt === 'git') return `git could not say whether ${variablesName(path.resolve(projectRoot, o.dataRoot))} is the team's`;
    if (o.doubt === 'local') return `.claude/settings.local.json cannot be read (${settingsUnread(path.join(projectRoot, '.claude', 'settings.local.json'))})`;
    return o.unread ? `${o.unread.name} cannot be read (${o.unread.why})` : '';
}

/** Why the account settings.json cannot be read, or ''. */
export const accountUnread = (configDir?: string): string => settingsHeld(path.join(configDir || accountDir(process.env), 'settings.json')).why;
export const ownValueServes = (full: AgentsRead): boolean => full.from === 'settings.local.json' && full.error === '';

/** Why this run cannot know what the developer is served: git's answer for the team's file, or their own broken settings file. */
export type AgentsDoubt = '' | 'git' | 'local';

/**
 * 'git' where git could not say whether the variables file is the team's and the developer has, or may have, a value of their
 * own (`own`, or a settings.local.json that cannot be read): read as theirs or as the team's, a wrong guess writes over one side.
 * 'local' where a team project's settings.local.json cannot be read: the value in it is unknown, not absent.
 */
export function agentsDoubt(o: { state: variables.TrackedState; own: boolean; localBroken: boolean }): AgentsDoubt
{
    if (o.state === 'unknown') return o.own || o.localBroken ? 'git' : '';
    return o.state === 'tracked' && o.localBroken ? 'local' : '';
}

/**
 * Whether the run serves Cursor by a pick, the value `.cursor/rules` is written on and the instruction file is placed by: the
 * value served on this machine, a default (nothing saved, nothing passed) no pick, and none where that value cannot be known.
 */
export const cursorPicked = (o: { agentsDoubt: AgentsDoubt; agentsServed: AgentsChoice }): boolean =>
    o.agentsDoubt === '' && o.agentsServed.source !== AGENTS_DEFAULT_SOURCE && o.agentsServed.cursor;

/**
 * Whether the project's value names Cursor by a pick, which alone decides where the instruction file is placed: the file is the
 * team's, so a developer's own value moves nothing. Under 'git' the value read may be their own, so it counts as none.
 */
export const cursorPlaced = (o: { agentsDoubt: AgentsDoubt; agents: AgentsChoice }): boolean =>
    o.agentsDoubt !== 'git' && o.agents.source !== AGENTS_DEFAULT_SOURCE && o.agents.cursor;

/** The one question each pass asks before it writes or removes: does it act apart from what the team's read alone does. */
export function passDiffers(o: { agentsDoubt: AgentsDoubt; agentsTeam: boolean; agents: AgentsChoice; agentsServed: AgentsChoice }): { claude: boolean; cursor: boolean }
{
    if (o.agentsDoubt !== '') return { claude: true, cursor: true };
    return o.agentsTeam ? bitsDiffer(o.agents, o.agentsServed) : { claude: false, cursor: false };
}

/** The flag of this run a refused settings write did not save, or '' where it carried none. */
export function unsavedFlag(refused: boolean, mine: string | null, source: AgentsChoice['source']): string
{
    if (!refused) return '';
    if (mine !== null) return '--agents-mine';
    return source === AGENTS_FLAG_SOURCE ? source : '';
}

/**
 * What the session's hooks will serve this developer after the run. `mine` is the run's --agents-mine answer, `full` the read of
 * every layer before the run, `choice` the team's side of it. A plain --agents beats a full read taken before the team file changed.
 */
export function servedAgents(o: { mine: string | null; full: AgentsRead; choice: AgentsChoice }): AgentsChoice
{
    const of = (read: AgentsRead, source: AgentsChoice['source']): AgentsChoice =>
        ({ value: read.value, claude: read.claude, cursor: read.cursor, source, dropped: o.choice.dropped });
    if (o.mine === AGENTS_MINE_REMOVE) return o.choice;
    if (o.mine !== null) return of(parseAgents(o.mine), 'yours');
    if (o.full.from === 'settings.local.json' && o.full.error === '') return of(o.full, 'yours');
    if (o.choice.source === AGENTS_FLAG_SOURCE) return o.choice;
    return of(o.full, o.full.saved ? 'saved' : AGENTS_DEFAULT_SOURCE);
}

// ---- what the walks show ------------------------------------------------------------------------------------------------

const UNREAD_WHY: Record<SettingsError['kind'], string> = { unreadable: 'not readable', json: 'not valid JSON', top: 'not a settings object', hooks: 'not a settings object' };

/**
 * A settings file's `env`, and why the file gives none ('' where it does), with no byte of it (the reader's own message may quote
 * one). A hooks block at fault is the writer's matter: `env` reads beside it.
 */
function settingsHeld(file: string): { why: string; env: Record<string, unknown> | undefined }
{
    try { return { why: '', env: readSettings(file).data.env }; }
    catch (err)
    {
        if (!(err instanceof SettingsError)) throw err;
        return err.kind === 'hooks' ? { why: '', env: err.data?.env } : { why: UNREAD_WHY[err.kind], env: undefined };
    }
}

/** Why the writer does not take a settings file, or '': the installer's strict question, a hooks block at fault included. */
export function settingsUnread(file: string): string
{
    try { readSettings(file); return ''; }
    catch (err)
    {
        if (!(err instanceof SettingsError)) throw err;
        return UNREAD_WHY[err.kind];
    }
}

/**
 * The file whose choice a run cannot know, or null: the variables file, else a settings.json that does not parse where the read
 * (`from`) came from nothing above it - its value may be the one that serves, so what lies beneath must not decide. The
 * project's file first, then the account's, which may also hold the workspace switch: a member's value or none is then not known
 * to serve. A developer's own value (`ownServes`) outranks the account file, which then decides nothing for them. `team` is
 * unreadAgents' own.
 */
export function unreadChoice(projectRoot: string, o: { dataRoot: string; configDir?: string | undefined; team: boolean; from: string; ownServes?: boolean }): UnreadVariables | null
{
    const found = unreadAgents(projectRoot, o);
    if (found && !found.member) return found;
    if (o.from === 'own' || o.from === 'settings.local.json') return found;
    const why = settingsHeld(path.join(projectRoot, '.claude', 'settings.json')).why;
    if (why) return { name: '.claude/settings.json', why, member: false };
    // 'env' is a settings `env` value that did read: the project's, or the account's own.
    if (o.from === 'env' || o.ownServes) return found;
    const account = accountUnread(o.configDir);
    return account ? { name: 'the account settings.json', why: account, member: false } : found;
}

/** What a walk may say of the agents choice: a value it cannot know is 'unknown - ...', never absent and never the default. */
interface AgentsShown
{
    /** The read of every layer. */
    full: AgentsRead;
    /** The team's read, in a team project only. */
    team: AgentsRead | null;
    /** The developer's own value, in a team project only. */
    mine: AgentsRead | null;
    /** A team project's settings.local.json that cannot be read, or ''. */
    mineUnread: string;
    /** The file whose choice this read cannot take, in place of the value it would show, or ''. */
    unread: string;
    /** The same file said beside a value from settings.local.json, which it cannot outrank, or ''. */
    note: string;
    /** The unread file may hold the team's value: the project's own variables file or its settings.json, no member's. */
    keyUnknown: boolean;
}

export function agentsShown(projectRoot: string, o: { dataRoot: string; configDir?: string | undefined }): AgentsShown
{
    const teamProject = teamTracked(projectRoot, o.dataRoot);
    const held = teamProject ? settingsHeld(path.join(projectRoot, '.claude', 'settings.local.json')) : { why: '', env: undefined };
    const value = valueIn(held.env, AGENTS_KEY);
    const full = readAgents(projectRoot, o);
    const team = teamProject ? teamAgents(projectRoot, o) : null;
    const read = team ?? full;
    const file = unreadChoice(projectRoot, { ...o, team: teamProject, from: read.from, ownServes: ownValueServes(full) });
    const cannot = file ? `${file.name} cannot be read (${file.why})` : '';
    const beside = read.from === 'settings.local.json';
    return {
        full,
        team,
        mine: value === undefined || value.trim() === '' ? null : { ...parseAgents(value), from: 'settings.local.json' },
        mineUnread: held.why === '' ? '' : `unknown - .claude/settings.local.json cannot be read (${held.why})`,
        unread: cannot && !beside ? `unknown - ${cannot}` : '',
        note: cannot && beside ? `variables: ${cannot}` : '',
        keyUnknown: Boolean(file && !file.member),
    };
}

/** Whether a run would not know what serves this developer: a file it cannot read, or a git answer it cannot get. */
export function choiceUnknown(projectRoot: string, o: { dataRoot: string; configDir?: string | undefined }): boolean
{
    const state = teamState(projectRoot, o.dataRoot);
    const full = readAgents(projectRoot, o);
    const team = teamAgents(projectRoot, o);
    const tracked = state === 'tracked';
    if (unreadChoice(projectRoot, { ...o, team: tracked, from: (tracked ? team : full).from, ownServes: ownValueServes(full) })) return true;
    const own = full.from === 'settings.local.json' || (full.from === 'env' && team.from !== 'env');
    return agentsDoubt({ state, own, localBroken: settingsUnread(path.join(projectRoot, '.claude', 'settings.local.json')) !== '' }) !== '';
}

/** The agents lines of `variables.js agents`, status and validate; `asBefore` where they are the one line of the full read. */
export function agentsView(projectRoot: string, o: { dataRoot: string; configDir?: string | undefined }): { shown: AgentsShown; lines: string[]; asBefore: boolean }
{
    const shown = agentsShown(projectRoot, o);
    if (shown.team && (shown.mine || shown.mineUnread))
    {
        const ownFile = `${o.dataRoot}/${variablesName(path.resolve(projectRoot, o.dataRoot))}`;
        const [mine = '', team = ''] = agentsBothLines(shown.mine ?? shown.team, shown.team, { ownFile });
        return { shown, lines: [shown.mineUnread ? `agents: ${shown.mineUnread}` : mine, shown.unread ? `team: ${shown.unread}` : team], asBefore: false };
    }
    if (shown.unread) return { shown, lines: [`agents: ${shown.unread}`], asBefore: false };
    const line = agentsLine(shown.full);
    return shown.note ? { shown, lines: [line, shown.note], asBefore: false } : { shown, lines: [line], asBefore: true };
}

/** Where a shown value was read, for the preflight's `!!` line; 'env' stands for two settings files, told apart here. */
export function agentsPlace(projectRoot: string, dataRoot: string, read: AgentsRead): string
{
    if (read.from === 'own') return `${dataRoot}/${variablesName(path.resolve(projectRoot, dataRoot))}`;
    if (read.from === 'settings.local.json') return '.claude/settings.local.json';
    if (read.from !== 'env') return `the variables file of ${read.from}`;
    const shared = valueIn(settingsHeld(path.join(projectRoot, '.claude', 'settings.json')).env, AGENTS_KEY);
    return shared === undefined ? 'the account settings.json' : '.claude/settings.json';
}
