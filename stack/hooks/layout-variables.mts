// layout-variables.mts - the stack's variables (workspace roles and variables, D3 / D4): the key tables, the variables.json, dotenv and
// settings readers, the loader and applyVariables (the file names, key table and both readers sit in layout-variables-json.mts). Part of the layout engine, copied beside layout.mts (HOOK_ENGINES); layout.mts re-exports every name.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { dirKey, gitTopOf, holdsRecord, projectRootOf, worktreeMain } from './layout-plans.mts';
import type { Env } from './layout-plans.mts';
import { dataRootOf, isPlainObject, pathKey, workspaceChain } from './layout-chain.mts';
import { modeFile } from './layout-memory.mts';
import {
    ALLOW_OUTSIDE_ENV, ALLOW_OUTSIDE_GIT_UNKNOWN_NOTE, ALLOW_OUTSIDE_KEY, ALLOW_OUTSIDE_MAX, ALLOW_OUTSIDE_NOREPO_NOTE, ALLOW_OUTSIDE_TRACKED_NOTE, allowOutsideOfParsed, allowOutsideRefusal,
    ALLOW_REFUSED_ACCOUNT, ALLOW_REFUSED_HOME, ALLOW_REFUSED_PLUGINS, ALLOW_REFUSED_PROJECT, ALLOW_REFUSED_ROOT, ALLOW_REFUSED_FORM,
    COMMENT_LINE, DOTENV_LINE, LIST_KEYS, OLD_VARIABLES_FILE, OLD_VARIABLES_LEDGER, VARIABLES_FILE, VARIABLES_LEDGER, VARIABLE_JSON_NAMES,
    envNameOf, jsonNameOf, jsonPosition, leftoverIn, listOf, parseVariablesJson, readDotenv, readText, readVariables, splitList, unquote,
    variablesFileOf, variablesName,
} from './layout-variables-json.mts';
import type { AllowOutsideRead, AllowRefusalContext, VariablesPos, VariablesRead } from './layout-variables-json.mts';
// The file names, the key table, the list keys and both readers live in layout-variables-json.mts; every name stays importable from here.
export { ALLOW_OUTSIDE_ENV, ALLOW_OUTSIDE_GIT_UNKNOWN_NOTE, ALLOW_OUTSIDE_KEY, ALLOW_OUTSIDE_MAX, ALLOW_OUTSIDE_NOREPO_NOTE, ALLOW_OUTSIDE_TRACKED_NOTE, allowOutsideOfParsed, allowOutsideRefusal,
    ALLOW_REFUSED_ACCOUNT, ALLOW_REFUSED_HOME, ALLOW_REFUSED_PLUGINS, ALLOW_REFUSED_PROJECT, ALLOW_REFUSED_ROOT, ALLOW_REFUSED_FORM,
    COMMENT_LINE, DOTENV_LINE, LIST_KEYS, OLD_VARIABLES_FILE, OLD_VARIABLES_LEDGER, VARIABLES_FILE, VARIABLES_LEDGER, VARIABLE_JSON_NAMES,
    envNameOf, jsonNameOf, jsonPosition, listOf, parseVariablesJson, readDotenv, readText, readVariables, splitList, unquote,
    variablesFileOf, variablesName };
export type { AllowOutsideRead, AllowRefusalContext, VariablesPos, VariablesRead };

interface InheritedMode { value: string; from: string; file: string }
// The switch, ALFRED_CODE_WORKSPACE: on by default since 3.0.0, off only at `0` - a launch `0` freezes it, else the
// loader's steps 2 to 4 (settings.local.json, the project's variables file, the settings env over the launch env), so a file
// `0` beats a launch `1`; never a member's file.
// install/workspace.mts workspaceOn calls this one.
export function workspaceOn({ env = {}, projectRoot }: { env?: Env | undefined, projectRoot: string }): boolean
{
    if (String(env.ALFRED_CODE_WORKSPACE) === '0') return false;
    return switchValueOn(ownLayers(projectRoot, env).values[SWITCH_KEY]);
}
// ---- the stack's variables (workspace roles and variables, D3 / D4) --------------------------------------------------
// `<data root>/variables.json` holds the stack's values - PascalCase keys from VARIABLE_JSON_NAMES, a list as an array, any other
// value as a string - read in ONE nearest-wins order (an unconverted dotenv file of the older installs is read the same way):
// a launch `0` of the switch, the project's settings.local.json (a machine-local value kept from 2.x), the project's own
// file, the process env, then each linked member's file while the switch is on. applyVariables sets each winner on the
// process env once, so every envOf copy reads it unchanged.

// The catalog keys the variables file may set: meta/environment.json's rows but the hook switch-offs (D7: they stay in
// the settings Claude Code protects). Inline because meta/ never ships into a project; layout-variables.test.mts holds
// it to the catalog, in the catalog's order (the writer's default order, so a converted file reads like a fresh one).
export const VARIABLE_KEYS = Object.freeze([
    'ALFRED_CODE_DOCS_VERSIONING', 'ALFRED_CODE_INSTRUMENT', 'ALFRED_CODE_CORRECTION_NUDGE', 'ALFRED_CODE_TURN_CHECK',
    'ALFRED_CODE_SCORING', 'ALFRED_CODE_GUARD_LEVEL', 'ALFRED_CODE_SCORING_LEVEL', 'ALFRED_CODE_SCORING_OUTPUTS', 'ALFRED_CODE_SCORING_ROUNDS',
    'ALFRED_CODE_SCORING_END', 'ALFRED_CODE_SCORING_STALL', 'ALFRED_CODE_SCORING_FLOOR',
    'ALFRED_CODE_HISTORY', 'ALFRED_CODE_CONTEXT_WINDOW_FOR_1M', 'ALFRED_CODE_CONTEXT_WINDOW_FOR_300K',
    'ALFRED_CODE_CONTEXT_WINDOW_FOR_200K', 'ALFRED_CODE_CONTEXT_WINDOW_DEFAULT', 'ALFRED_CODE_AUTO_COMPACT',
    'ALFRED_CODE_MAXIMUM_RUN_AGENTS', 'ALFRED_CODE_MEMORY', 'ALFRED_CODE_AGENTS', 'ALFRED_CODE_FRESH_SESSION_AFTER_HOURS',
    'ALFRED_CODE_FRESH_SESSION_PAYBACK', 'ALFRED_CODE_WORKSPACE', 'ALFRED_CODE_ROOT_SKILLS', 'ALFRED_CODE_GUARD_ASK',
    'ALFRED_CODE_PLAN_PAGE',
]);
const VARIABLE_SET = new Set(VARIABLE_KEYS);
// ---- the agents the stack serves (agent targets) ---------------------------------------------------------------------
// ALFRED_CODE_AGENTS: `claude`, `cursor` or `claude,cursor` - canonical spellings only, so the catalog enum, this reader, the
// installer's flag and validate agree. Absent or empty reads both. The one reader for the installer, the mode hook and the scripts.
export const AGENTS_KEY = 'ALFRED_CODE_AGENTS';
export const AGENTS_DEFAULT = 'claude,cursor';
export const CLAUDE_NOT_SERVED = 'Claude Code is not served here (ALFRED_CODE_AGENTS)';
export const CURSOR_NOT_SERVED = 'Cursor is not served here (ALFRED_CODE_AGENTS)';
export const AGENTS_VALUES = Object.freeze(['claude', 'cursor', AGENTS_DEFAULT]);
const AGENTS_SHOWN = /^[A-Za-z, ]{0,40}$/;
// A value is named in an error only when it is letters, commas and spaces up to 40 characters; any other shows by its length, so no
// free text, newline or secret is echoed. The one form for the reader, the installer's flag, the plan command and `variables.js set`.
export const shownAgents = (raw: string): string => (AGENTS_SHOWN.test(raw) ? `'${raw}'` : `(${raw.length} chars)`);
// `error` is '' when the value reads; on an error the read is the default both, `saved` true (a value is there, it is wrong).
export interface AgentsRead { value: string; claude: boolean; cursor: boolean; saved: boolean; error: string; from: string }
const agentsRead = (value: string, saved: boolean, error: string, from: string): AgentsRead =>
    ({ value, claude: value.includes('claude'), cursor: value.includes('cursor'), saved, error, from });
export function parseAgents(raw: string | undefined): AgentsRead
{
    if (raw === undefined || raw.trim() === '') return agentsRead(AGENTS_DEFAULT, false, '', '');
    if (AGENTS_VALUES.includes(raw)) return agentsRead(raw, true, '', '');
    // The model reads the error, so a value that is long or holds other characters shows by its length, never quoted.
    return agentsRead(AGENTS_DEFAULT, true, `${AGENTS_KEY} is ${shownAgents(raw)} - it takes claude, cursor or claude,cursor`, '');
}
export function agentsOf(projectRoot: string, { env = process.env, dataRoot, layers }: { env?: Env | undefined, dataRoot?: string | undefined, layers?: string | undefined } = {}): AgentsRead
{
    const { values, from } = variablesOf(projectRoot, { env, layers, dataRoot });
    return { ...parseAgents(values[AGENTS_KEY]), from: from[AGENTS_KEY] ?? '' };
}
// Whether Claude Code is served, read from the saved layers and the account folder `configDir` names - never from the launch env's
// own ALFRED_CODE_AGENTS, so an exported shell value is no saved choice. A read that throws serves Claude Code, as before. The one
// gate for the mode hook (mode-settings.mts) and the installer's scripts (scripts/install/agents-read.mts claudeServedAt).
export function claudeServed(projectRoot: string, { configDir, dataRoot }: { configDir?: string | undefined, dataRoot?: string | undefined } = {}): boolean
{
    try { return agentsOf(projectRoot, { env: configDir ? { CLAUDE_CONFIG_DIR: configDir } : {}, dataRoot }).claude; } catch { return true; }
}
export function agentsLine(read: AgentsRead): string
{
    if (read.error !== '') return `agents: invalid - ${read.error}; read as ${AGENTS_DEFAULT} until fixed`;
    return read.saved ? `agents: ${read.value} (saved)` : `agents: ${AGENTS_DEFAULT} (default - both)`;
}
/**
 * The two lines of a team project where the developer holds a value of their own: theirs, then the team's. `ownFile` names the
 * checkout's variables file; settings.json reads as 'env', and any other place is a workspace member.
 */
export function agentsBothLines(mine: AgentsRead, team: AgentsRead, o: { ownFile?: string } = {}): string[]
{
    const first = mine.error !== '' ? agentsLine(mine) : `agents: ${mine.value} (yours, .claude/settings.local.json)`;
    if (team.error !== '') return [first, agentsLine(team).replace(/^agents:/, 'team:')];
    if (!team.saved) return [first, `team: absent - read as ${AGENTS_DEFAULT}`];
    const place = team.from === 'own' ? o.ownFile ?? `.alfred/${VARIABLES_FILE}` : team.from === 'env' ? '.claude/settings.json' : team.from;
    return [first, `team: ${team.value} (${place})`];
}
// The auto-run mode key, no variable (the loader never reads it) - the one home of its name in this file and in mode-settings.mts.
export const AUTO_RUN_KEY = 'ALFRED_CODE_AUTO_RUN';
// The nine keys the mode commands switch, kept in the mode file (modeFile).
export const MODE_KEYS = Object.freeze([AUTO_RUN_KEY, 'ALFRED_CODE_AUTO_COMPACT', 'ALFRED_CODE_SCORING', 'ALFRED_CODE_SCORING_LEVEL', 'ALFRED_CODE_SCORING_ROUNDS',
    'ALFRED_CODE_SCORING_END', 'ALFRED_CODE_SCORING_STALL', 'ALFRED_CODE_SCORING_FLOOR', 'ALFRED_CODE_GUARD_LEVEL']);
const MODE_SET = new Set(MODE_KEYS);
// until 4.0.0: the four keys 3.11.0 renamed are read as their new key wherever that key has no value in the same file
// (a tracked file a teammate has not updated yet); new key -> old key.
export const OLD_KEYS: Readonly<Record<string, string>> = Object.freeze({
    ALFRED_CODE_SCORING: 'ALFRED_CODE_SCORER', ALFRED_CODE_SCORING_LEVEL: 'ALFRED_CODE_SCORER_LEVEL',
    ALFRED_CODE_SCORING_OUTPUTS: 'ALFRED_CODE_SCORER_OUTPUTS', ALFRED_CODE_SCORING_ROUNDS: 'ALFRED_CODE_SCORER_ROUNDS',
});
// Never taken from a member: the chain cannot decide the switch that gates it. The docs mode left this set when a child
// began to inherit it from its workspace root (workspace versioning, D1).
export const MEMBER_NEVER = new Set(['ALFRED_CODE_WORKSPACE']);
// Read through the chain like any key, yet no join or W1 prune removes a child's own value of it (D3): the value decides
// whether the child's docs files are tracked, so only an `ignore env` line may take the inheritance away.
export const CHAIN_PRUNE_NEVER = new Set(['ALFRED_CODE_DOCS_VERSIONING']);
const HOOKS_OFF_KEY = 'ALFRED_CODE_HOOKS_OFF';
const HOOKS_OFF_JSON_KEY = 'hooksoff';
export const SWITCH_KEY = 'ALFRED_CODE_WORKSPACE';
// The switch's value as read: off only at `0`, unset included as on (D9).
const switchValueOn = (value: unknown) => String(value) !== '0';
// The plan page switch: off only at `0` after a trim (spec D1).
export const planPageOn = (env: Record<string, string | undefined>): boolean => String(env.ALFRED_CODE_PLAN_PAGE ?? '').trim() !== '0';
// A settings file's `env` object, or null when it is absent, unparseable or holds none.
function settingsEnv(file: string): Record<string, unknown> | null
{
    try
    {
        if (!fs.statSync(file, { throwIfNoEntry: false })) return null;
        // A Windows editor's BOM is no reason to drop the file's values (Claude Code reads it).
        const data: unknown = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
        return isPlainObject(data) && isPlainObject(data.env) ? data.env : null;
    }
    catch { return null; }
}
// A set value as envOf reads one: '' (and null) is unset; anything else as text.
// One lookup per key: on process.env each read is a getenv.
export const valueIn = (from: Record<string, unknown> | null | undefined, key: string): string | undefined =>
{
    const value = from && Object.hasOwn(from, key) ? from[key] : undefined;
    if ((value === '' || value === null || value === undefined) && OLD_KEYS[key]) return valueIn(from, OLD_KEYS[key]);
    return value === '' || value === null || value === undefined ? undefined : String(value);
};
// The csv readers' name for splitList (the hook switch-off lists).
export const csvOf = splitList;
// Keys whose value is a credential - the SAME string as meta/environment.json `secret_key_pattern` (lint check 31 holds
// the copies equal): a file holding one is a credential file to the secret guard, so its note points to the store.
const SECRET_KEY_SOURCE = '(TOKEN|SECRET|KEY|PASSWORD|PASSWD|DSN|CREDENTIAL|AUTH)$';
const SECRET_KEY_RE = new RegExp(SECRET_KEY_SOURCE, 'i');
/** A variables file that is there and gives no values: its name, and the reason with no value of the file in it. */
export interface UnreadVariables { name: string; why: string; member?: boolean }
// The reason the held file of one data folder cannot be read, or null: no file, or one that reads. variables.json is asked first and
// settles it where it is there at all, so a folder in its place counts even beside an old dotenv file. `whole` asks for a file that
// gives no values at all, never one whose agents key alone is hidden.
function unreadAt(dataDir: string, whole: boolean = false): UnreadVariables | null
{
    for (const name of [VARIABLES_FILE, OLD_VARIABLES_FILE])
    {
        const file = path.join(dataDir, name);
        try
        {
            if (!fs.statSync(file).isFile()) return { name, why: 'not a file' };
            fs.readFileSync(file);
        }
        catch (e)
        {
            const code = (e as NodeJS.ErrnoException).code ?? 'unreadable';
            // ENOTDIR: a folder above is a file, so there is no variables file. A link to nothing is there and cannot be read.
            if (code === 'ENOTDIR' || (code === 'ENOENT' && !fs.lstatSync(file, { throwIfNoEntry: false }))) continue;
            return { name, why: code };
        }
        const read = readVariables(file);
        if (read?.malformed) return { name, why: `not valid JSON, line ${read.malformed.line}, column ${read.malformed.column}` };
        const why = !whole && read && read.values[AGENTS_KEY] === undefined ? badAgents(file, read.bad) : '';
        return why === '' ? null : { name, why };
    }
    return null;
}
// An old dotenv line that sets the agents key and is no KEY=value line.
const AGENTS_LINE = new RegExp(`^\\s*(?:export\\s+)?${AGENTS_KEY}(?![A-Za-z0-9_])`);
// Why a file that reads still hides its agents value, in fileNotes' own words, or '': the key holds a value of the wrong type
// (`bad` names it), or the old file's line for it is no KEY=value line (`bad` numbers it).
function badAgents(file: string, bad: VariablesRead['bad']): string
{
    const key = bad.find((b): b is string => typeof b === 'string' && (b === AGENTS_KEY || envNameOf(b) === AGENTS_KEY));
    if (key !== undefined) return `${key} holds a value that is not a string or a list of strings`;
    const numbers = bad.filter((b): b is number => typeof b === 'number');
    if (!numbers.length) return '';
    const lines = readText(file).split('\n');
    const at = numbers.find((n) => AGENTS_LINE.test(lines[n - 1] ?? ''));
    return at === undefined ? '' : `line ${at} is not a KEY=value line`;
}
// What one variables file says beyond its values: each line or key that cannot be read, a malformed file with its position, each key
// spelled off the table, each key named like a credential (with the `.secrets` beside it), and each other ALFRED_CODE_ key the loader
// never reads from a file (D7). `leftover`: an old dotenv file still stands beside variables.json. Never a value.
function fileNotes(read: VariablesRead | null, label: string, secrets: string, leftover: boolean = false): string[]
{
    if (!read) return [];
    const notes: string[] = [];
    if (read.malformed) notes.push(`!! variables: ${label} is not valid JSON (line ${read.malformed.line}, column ${read.malformed.column}) - not read; fix it by hand`);
    for (const bad of read.bad)
    {
        notes.push(typeof bad === 'number'
            ? `!! variables: ${label} line ${bad} is not a KEY=value line - not read`
            : `!! variables: ${bad} in ${label} holds a value that is not a string or a list of strings - not read`);
    }
    for (const key of read.envSpelled) notes.push(`!! variables: ${key} in ${label} is the environment name - write it as ${VARIABLE_JSON_NAMES[key]}`);
    for (const [written, right] of read.caseOff) notes.push(`!! variables: ${written} in ${label} is not read - the key is ${right}`);
    if (leftover) notes.push(`!! variables: ${OLD_VARIABLES_FILE} is left beside ${VARIABLES_FILE} - the next update merges it`);
    // A key whose value was bad is judged by its name as well: a credential-shaped key with an object value is still a credential.
    const strays = read.bad.filter((key): key is string => typeof key === 'string' && envNameOf(key) === undefined && !VARIABLE_SET.has(key));
    for (const key of [...Object.keys(read.values), ...strays])
    {
        if (VARIABLE_SET.has(key) || Object.values(OLD_KEYS).includes(key)) continue;
        if (SECRET_KEY_RE.test(key)) { notes.push(`!! variables: ${key} in ${label} looks like a credential - keep it in ${secrets}`); continue; }
        // The switch-off has no variables.json key: HooksOff in any letter case is the JSON spelling of the settings env one.
        if (key.toLowerCase() === HOOKS_OFF_JSON_KEY) { notes.push(`!! variables: ${key} in ${label} is not read - ${HOOKS_OFF_KEY} is a hook switch-off: it lives in the settings env (.claude/settings.local.json)`); continue; }
        if (key === ALLOW_OUTSIDE_ENV) { notes.push(`!! variables: ${key} in ${label} is not read - list the folders as "${ALLOW_OUTSIDE_KEY}": [...]`); continue; }
        if (!/^ALFRED_CODE_[A-Za-z0-9_]+$/.test(key)) continue;
        notes.push(key === HOOKS_OFF_KEY
            ? `!! variables: ${HOOKS_OFF_KEY} in ${label} is not read - it lives in .claude/settings.local.json`
            : `!! variables: ${key} in ${label} is not read - only the stack's variables are; a guard switch stays in .claude/settings.json`);
    }
    return notes;
}
// The main worktree's counterpart of a folder in a linked worktree, or null - the store's fallback (secret-chain.mts).
export function mainCounterpart(checkout: string): string | null
{
    try
    {
        const top = gitTopOf(checkout);
        const main = top && worktreeMain(top);
        return main ? path.join(main, path.relative(top, checkout)) : null;
    }
    catch { return null; }
}
// The project's own file: the checkout's, else the main worktree's (a gitignored file a new worktree lacks). `dir` is the data-root folder
// holding it, `leftover` whether an old dotenv file stands beside a variables.json there.
const dataDirAt = (place: string, env: Env, data: string = dataRootOf(place, { env })): string => path.join(place, ...data.split('/'));
function ownVariables(checkout: string, env: Env, mainOf: () => string | null, checkoutData: string | undefined)
{
    const dirAt = (place: string, data?: string) => dataDirAt(place, env, data);
    const dir = dirAt(checkout, checkoutData);
    const file = variablesFileOf(dir);
    const read = readVariables(file);
    if (read) return { file, dir, read, place: checkout, leftover: leftoverIn(dir, file) };
    const main = mainOf();
    if (main && dirKey(main) !== dirKey(checkout))
    {
        const otherDir = dirAt(main);
        const other = variablesFileOf(otherDir);
        const otherRead = readVariables(other);
        if (otherRead) return { file: other, dir: otherDir, read: otherRead, place: main, leftover: leftoverIn(otherDir, other) };
    }
    return { file, dir, read: null, place: checkout, leftover: false };
}
// The account folder, the installer's own rule (scripts/install/stamp-install.mts accountDir): CLAUDE_CONFIG_DIR, else HOME, else USERPROFILE,
// else the OS home - never `os.homedir()` first, which reads USERPROFILE on Windows and the passwd entry with HOME unset. A reader handed only
// the folder's name (agents-read.mts) or an empty env takes HOME from the process, so every reader and the install read ONE settings.json.
// A copied hook cannot import the installer, so the rule is written here as well.
function accountFolder(env: Env): string
{
    return env.CLAUDE_CONFIG_DIR || path.join(env.HOME || env.USERPROFILE || process.env.HOME || process.env.USERPROFILE || os.homedir(), '.claude');
}
// Steps 1 to 4 for every key - the project alone, what the switch is read from. Step 4 outside a session reads what a
// session lays over its launch env: the project's settings.json, then the account's (in a hook the two agree).
// `layers` 'files' reads the project's own three files alone, 'team' and 'shared' its two shared ones (see variablesOf). `dataRoot` is
// the checkout's folder when the installer side names one (variablesOf); a hook never does.
function ownLayers(projectRoot: string, env: Env, layers: string = 'all', dataRoot: string | undefined = '.alfred', launchRoot: string = projectRoot)
{
    const checkout = path.resolve(projectRoot);
    // The folder the session started in: Claude Code reads its mode file (a sub-folder's own file on Windows).
    const modeRoot = path.resolve(launchRoot);
    const claude = path.join(checkout, '.claude');
    const all = layers === 'all';
    const teamFiles = layers === 'team' || layers === 'shared';
    const local = teamFiles ? null : settingsEnv(path.join(claude, 'settings.local.json'));
    // A same-repository child reads the modes from the file Claude Code keeps at the top (modeFile), over its own.
    const modeAt = teamFiles ? null : modeFile(modeRoot);
    const mode = modeAt && pathKey(modeAt) !== pathKey(path.join(claude, 'settings.local.json')) ? settingsEnv(modeAt) : null;
    const shared = settingsEnv(path.join(claude, 'settings.json'));
    const account = all ? settingsEnv(path.join(accountFolder(env), 'settings.json')) : null;
    let main: string | null | undefined;
    const mainOf = () => (main === undefined ? (main = mainCounterpart(checkout)) : main);
    const own = ownVariables(checkout, env, mainOf, dataRoot);
    const values: Record<string, string> = {};
    const from: Record<string, string> = {};
    const ownName = path.basename(own.file);
    const notes = fileNotes(own.read, own.place === checkout ? ownName : `${ownName} of the main worktree`, `${dataRoot}/.secrets`, own.leftover);
    for (const key of VARIABLE_KEYS)
    {
        if (all && key === SWITCH_KEY && String(env[key]) === '0') { values[key] = '0'; from[key] = 'env'; continue; }
        let value = valueIn(MODE_SET.has(key) ? mode : null, key) ?? valueIn(local, key);
        // A developer's agents value of blanks is no value: it outranks nothing.
        if (key === AGENTS_KEY && value?.trim() === '') value = undefined;
        if (value !== undefined)
        {
            values[key] = value;
            from[key] = 'settings.local.json';
            notes.push(`variables: ${key} set in .claude/settings.local.json (it overrides ${ownName} here)`);
            continue;
        }
        value = own.read ? valueIn(own.read.values, key) : undefined;
        if (value !== undefined) { values[key] = value; from[key] = 'own'; continue; }
        value = valueIn(shared, key) ?? valueIn(account, key) ?? (all ? valueIn(env, key) : undefined);
        if (value !== undefined) { values[key] = value; from[key] = 'env'; }
    }
    return { checkout, modeRoot, main: mainOf, dataRoot, local, shared, values, from, notes };
}
// The whole read: every key's winner, where it came from, the notes, and the merged HOOKS_OFF csv (D4): the project's
// entries (settings.local.json over settings.json, R99) plus each member's `<hook>:<part>` entries - a member's
// whole-hook entry never reaches a child (release 1) - up to an `ignore env ALFRED_CODE_HOOKS_OFF`.
function resolveVariables(projectRoot: string, env: Env, which: string = 'all', dataRoot: string | undefined = undefined, launchRoot: string = projectRoot, wantUnread: boolean = false)
{
    const layers = ownLayers(projectRoot, env, which, dataRoot, launchRoot);
    const { values, from, notes } = layers;
    const hooksOffAt = (local: Record<string, unknown> | null, shared: Record<string, unknown> | null) => csvOf(local && Object.hasOwn(local, HOOKS_OFF_KEY) ? local[HOOKS_OFF_KEY] : (shared || {})[HOOKS_OFF_KEY]);
    const hooksOff = hooksOffAt(layers.local, layers.shared);
    const modeFrom: Set<string> = new Set();
    const inherited: Record<string, InheritedMode> = {};
    // A member's file that cannot be read, met while no nearer source had given the agents choice (variablesUnread).
    let memberUnread: UnreadVariables | null = null;
    // 'shared' reads the team's values, yet walks the members only where the full read would: a developer's own switch counts.
    const walkSwitch = (): unknown => (which === 'shared' ? ownLayers(projectRoot, env, 'all', dataRoot, launchRoot).values : values)[SWITCH_KEY];
    if ((which === 'all' || which === 'shared') && switchValueOn(walkSwitch()))
    {
        const project = layers.main() || layers.checkout;
        const chain = workspaceChain(project, { env, startData: project === layers.checkout ? layers.dataRoot : undefined });
        const skip = new Set(chain.ignores.filter((i) => i.category === 'env').map((i) => i.name));
        // The launch folder's own mode file wins first (a sub-folder's on Windows), then the owning project's own file, as at its root.
        const ownAutoRunUnset = which === 'all' && valueIn(settingsEnv(modeFile(layers.modeRoot)), AUTO_RUN_KEY) === undefined
            && valueIn(layers.local, AUTO_RUN_KEY) === undefined;
        for (const member of chain.members)
        {
            const memberDir = path.join(member.root, ...member.dataRoot.split('/'));
            const memberFile = variablesFileOf(memberDir);
            const read = readVariables(memberFile);
            if (wantUnread && !memberUnread && values[AGENTS_KEY] === undefined && !skip.has(AGENTS_KEY))
            {
                const broken = unreadAt(memberDir);
                if (broken) memberUnread = { name: `${broken.name} of ${member.rel}`, why: broken.why, member: true };
            }
            notes.push(...fileNotes(read, `${path.basename(memberFile)} of ${member.rel}`, `${member.rel}/${member.dataRoot}/.secrets`, leftoverIn(memberDir, memberFile)));
            // A member's mode file (the local file Claude Code reads there) is read once, ahead of its variables file, for the
            // mode keys - only when the member owns it. One inside a repository above it (or a linked worktree) reads that
            // other file, which the member holding it hands on instead.
            const modeAt = modeFile(member.root);
            // A mode file is a developer's own file, so the 'shared' read takes none.
            const ownsModeFile = which === 'all' && pathKey(path.dirname(modeAt)) === pathKey(path.join(member.root, '.claude'));
            const memberModes = ownsModeFile ? settingsEnv(modeAt) : null;
            for (const key of VARIABLE_KEYS)
            {
                if (values[key] !== undefined || MEMBER_NEVER.has(key) || skip.has(key)) continue;
                const fromMode = MODE_SET.has(key) ? valueIn(memberModes, key) : undefined;
                const value = fromMode ?? (read ? valueIn(read.values, key) : undefined);
                if (value === undefined) continue;
                values[key] = value;
                from[key] = member.rel;
                if (fromMode !== undefined) { modeFrom.add(key); inherited[key] = { value, from: member.rel, file: modeAt }; }
            }
            // AUTO_RUN sits in no VARIABLE_KEYS row, so it is recorded for the standing-run reader and never set.
            if (ownAutoRunUnset && inherited[AUTO_RUN_KEY] === undefined && !skip.has(AUTO_RUN_KEY))
            {
                const value = valueIn(memberModes, AUTO_RUN_KEY);
                if (value !== undefined) inherited[AUTO_RUN_KEY] = { value, from: member.rel, file: modeAt };
            }
            if (!skip.has(HOOKS_OFF_KEY))
            {
                const claude = path.join(member.root, '.claude');
                const memberLocal = which === 'all' ? settingsEnv(path.join(claude, 'settings.local.json')) : null;
                hooksOff.push(...hooksOffAt(memberLocal, settingsEnv(path.join(claude, 'settings.json'))).filter((e) => e.includes(':')));
            }
            for (const i of member.ignores) if (i.category === 'env') skip.add(i.name);
        }
    }
    return { values, from, notes, hooksOff: [...new Set(hooksOff)].join(','), modeFrom, inherited, root: layers.checkout, memberUnread };
}
/**
 * The variables file whose agents choice is unknown for this read - the checkout's (the main worktree's where the checkout has none),
 * else a member's that nothing nearer overrides - or null. `layers` as in variablesOf; a file that is absent is absent, not unknown.
 */
export function variablesUnread(projectRoot: string, { env = process.env, layers = 'all', dataRoot }: { env?: Env | undefined, layers?: string | undefined, dataRoot?: string | undefined } = {}): UnreadVariables | null
{
    return projectUnread(projectRoot, env, dataRoot) ?? resolveVariables(projectRoot, env, layers, dataRoot, undefined, true).memberUnread;
}
/** The project's held variables file (never a member's) where it is there and gives no values at all, or null. */
export const heldUnread = (projectRoot: string, { env = process.env, dataRoot }: { env?: Env | undefined, dataRoot?: string | undefined } = {}): UnreadVariables | null =>
    projectUnread(projectRoot, env, dataRoot, true);
// The checkout's file, else the main worktree's where the checkout has none.
function projectUnread(projectRoot: string, env: Env, dataRoot: string | undefined, whole: boolean = false): UnreadVariables | null
{
    const checkout = path.resolve(projectRoot);
    const own = unreadAt(dataDirAt(checkout, env, dataRoot ?? '.alfred'), whole);
    if (own) return own;
    const main = mainCounterpart(checkout);
    if (main && dirKey(main) !== dirKey(checkout) && !readVariables(variablesFileOf(dataDirAt(checkout, env, dataRoot ?? '.alfred'))))
    {
        const other = unreadAt(dataDirAt(main, env), whole);
        if (other) return { ...other, name: `${other.name} of the main worktree` };
    }
    return null;
}
// `layers`: 'all' (the D4 order, what a hook reads), 'files' (the project's settings.local.json, variables file and
// settings.json - no account file, process env or member: a session's env carries settings.local.json's values, so a
// script deciding what a file holds reads the files), 'team' (the two files a teammate shares, no settings.local.json) or
// 'shared' (those two files and the workspace members' variables files - no settings.local.json, mode file, account file or
// process env; only the workspace switch is read as 'all' reads it, so both walk the members or neither does).
// `dataRoot`: the checkout's data folder in place of .alfred - the installer side's way to read an older install's
// unmoved folder through this loader (stack/mcp/data-root.mts dataRootOf names it). A hook never passes it.
export function variablesOf(projectRoot: string, { env = process.env, layers = 'all', dataRoot }: { env?: Env | undefined, layers?: string | undefined, dataRoot?: string | undefined } = {})
{
    const { values, from, notes, modeFrom } = resolveVariables(projectRoot, env, layers, dataRoot);
    return { values, from, notes, modeFrom };
}
export const hooksOffOf = (projectRoot: string, { env = process.env }: { env?: Env | undefined } = {}): string => resolveVariables(projectRoot, env).hooksOff;
// Each winner set on `env` once per env object (a second call returns []); the HOOKS_OFF csv becomes the union of what
// `env` holds (a launch or account switch-off) and the merge - an entry is only ever added. Returns the keys set.
const APPLIED = new WeakSet();
// The launch value of each key applyVariables wrote over, per env object: `launchEnv(env)` hands the env as launched
// (W1: a run's own layer is what it was started with, never the project's winner the prelude wrote into it).
const LAUNCH: WeakMap<object, Record<string, string | undefined>> = new WeakMap();
// What each env object took from a workspace member's mode file, with the root it was resolved for (D1): { root, modes }.
const INHERITED: WeakMap<object, { root: string | null, modes: Record<string, InheritedMode> }> = new WeakMap();
const NO_INHERITED: { root: string | null, modes: Record<string, InheritedMode> } = Object.freeze({ root: null, modes: Object.freeze({}) });
export const inheritedModes = (env: Env = process.env) => INHERITED.get(env) || NO_INHERITED;
export const launchEnv = (env: Env = process.env) =>
{
    const out = { ...env };
    for (const [key, value] of Object.entries(LAUNCH.get(env) || {})) if (value === undefined) delete out[key]; else out[key] = value;
    return out;
};
// The project that owns a folder: the nearest folder at or above it holding the install record, up to the git top; the
// folder itself where none does. A session in `<child>/src` is the child's session, so it reads the child's chain.
function owningProject(start: string): string
{
    const from = path.resolve(start);
    const { checkout } = projectRootOf(from);
    return holdsRecord(checkout) ? checkout : from;
}
// The folders of AllowWriteOutside in the owning project's own variables.json (the checkout's, else the main worktree's), and the file they
// came from - null for no variables.json (an unconverted dotenv file included, which holds no key). Never a workspace member's file. It asks no git:
// whether git tracks the file is variablesTrust's answer. Never throws: a read that fails gives no entries and says so.
export function allowOutsideOf(projectRoot: string, { env = process.env }: { env?: Env | undefined } = {}): AllowOutsideRead & { file: string | null }
{
    let file: string | null = null;
    try
    {
        // The first place whose data folder holds a readable file is the project's own; an unconverted dotenv file there is the held one and holds no key.
        for (const wanted of ownVariablesPlaces(projectRoot, env))
        {
            const held = variablesFileOf(path.dirname(wanted));
            if (readVariables(held) === null) continue;
            if (path.basename(held) !== VARIABLES_FILE) return { entries: [], problem: null, file: null };
            file = held;
            return { ...allowOutsideOfParsed(parseVariablesJson(readText(file)).data), file };
        }
        return { entries: [], problem: null, file: null };
    }
    catch { return { entries: [], problem: 'variables.json could not be read', file }; }
}
// The variables.json paths the reader above can read, in the order it tries them: the owning project's checkout, then its main worktree's counterpart where
// that is another folder. One source for the reader and for ownVariablesFiles, so what the config guard watches is what the reader reads. Throws where a
// folder cannot be resolved; ownVariablesFiles catches it.
function ownVariablesPlaces(projectRoot: string, env: Env): string[]
{
    const checkout = owningProject(projectRoot);
    const main = mainCounterpart(checkout);
    const places = main && dirKey(main) !== dirKey(checkout) ? [checkout, main] : [checkout];
    return places.map((place) => path.join(dataDirAt(place, env), VARIABLES_FILE));
}
// The variables.json files the reader above can read for a session in `projectRoot`, in the order it tries them: the owning project's checkout, then its main
// worktree's counterpart where that is another folder. The config guard watches exactly these, so the guard and the reader never name different files. A
// session's own sub-folder is not in the list unless it owns the install record, and a nested worktree's file is its own session's. Never throws: no list on a failure.
export function ownVariablesFiles(projectRoot: string, { env = process.env }: { env?: Env | undefined } = {}): string[]
{
    try { return ownVariablesPlaces(projectRoot, env); }
    catch { return []; }
}
export function applyVariables(projectRoot: string, env: Env = process.env): string[]
{
    if (APPLIED.has(env)) return [];
    APPLIED.add(env);
    const { values, hooksOff, inherited, root } = resolveVariables(owningProject(projectRoot), env, 'all', undefined, projectRoot);
    INHERITED.set(env, { root, modes: inherited });
    const set: string[] = [];
    const launch: Record<string, string | undefined> = {};
    LAUNCH.set(env, launch);
    for (const [key, value] of Object.entries(values)) if (env[key] !== value) { launch[key] = env[key]; env[key] = value; set.push(key); }
    const held = csvOf(env[HOOKS_OFF_KEY]);
    const union = [...new Set([...held, ...csvOf(hooksOff)])];
    if (union.length > held.length) { env[HOOKS_OFF_KEY] = union.join(','); set.push(HOOKS_OFF_KEY); }
    return set;
}
