// layout-variables.mts - the stack's variables (workspace roles and variables, D3 / D4): the key tables, the variables.json, dotenv and
// settings readers, the loader and applyVariables. Part of the layout engine, copied beside layout.mts (HOOK_ENGINES); layout.mts re-exports every name.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { dirKey, gitTopOf, holdsRecord, projectRootOf, worktreeMain } from './layout-plans.mts';
import type { Env } from './layout-plans.mts';
import { dataRootOf, isPlainObject, pathKey, workspaceChain } from './layout-chain.mts';
import { modeFile } from './layout-memory.mts';

interface InheritedMode { value: string; from: string; file: string }
interface Dotenv { values: Record<string, string>; bad: number[] }
// A position in a file's text, 1-based.
export interface VariablesPos { line: number; column: number }
// One variables file as read, either format. `bad`: a dotenv line number or a JSON key; `caseOff`: [written, right].
export interface VariablesRead { values: Record<string, string>; bad: Array<number | string>; malformed: VariablesPos | null; envSpelled: string[]; caseOff: Array<[string, string]> }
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
// it to the catalog.
export const VARIABLE_KEYS = Object.freeze([
    'ALFRED_CODE_DOCS_VERSIONING', 'ALFRED_CODE_INSTRUMENT', 'ALFRED_CODE_CORRECTION_NUDGE', 'ALFRED_CODE_TURN_CHECK',
    'ALFRED_CODE_SCORING', 'ALFRED_CODE_SCORING_LEVEL', 'ALFRED_CODE_SCORING_OUTPUTS', 'ALFRED_CODE_SCORING_ROUNDS',
    'ALFRED_CODE_SCORING_END', 'ALFRED_CODE_SCORING_STALL', 'ALFRED_CODE_SCORING_FLOOR',
    'ALFRED_CODE_HISTORY', 'ALFRED_CODE_CONTEXT_WINDOW_FOR_1M', 'ALFRED_CODE_CONTEXT_WINDOW_FOR_300K',
    'ALFRED_CODE_CONTEXT_WINDOW_FOR_200K', 'ALFRED_CODE_CONTEXT_WINDOW_DEFAULT', 'ALFRED_CODE_AUTO_COMPACT',
    'ALFRED_CODE_MAXIMUM_RUN_AGENTS', 'ALFRED_CODE_MEMORY', 'ALFRED_CODE_FRESH_SESSION_AFTER_HOURS',
    'ALFRED_CODE_FRESH_SESSION_PAYBACK', 'ALFRED_CODE_WORKSPACE', 'ALFRED_CODE_ROOT_SKILLS', 'ALFRED_CODE_GUARD_ASK',
    'ALFRED_CODE_GUARD_LEVEL', 'ALFRED_CODE_PLAN_PAGE', 'ALFRED_CODE_AGENTS',
]);
const VARIABLE_SET = new Set(VARIABLE_KEYS);
// The two files and the ledger's two labels. The old names are read only by the reader fallback, variablesFileOf and the update step.
export const VARIABLES_FILE = 'variables.json';
export const OLD_VARIABLES_FILE = '.variables';
export const VARIABLES_LEDGER = 'variables.json';
export const OLD_VARIABLES_LEDGER = '.variables';
// Env name -> JSON key, written out. The rule: drop ALFRED_CODE_, split at `_`, capitalise each part's first letter and lower the
// rest; a part that starts with a digit stays as written (`1M`, `300K`). layout-variables.test.mts holds this to jsonNameOf and the catalog.
export const VARIABLE_JSON_NAMES: Readonly<Record<string, string>> = Object.freeze({
    ALFRED_CODE_AGENTS: 'Agents', ALFRED_CODE_SCORING_OUTPUTS: 'ScoringOutputs', ALFRED_CODE_DOCS_VERSIONING: 'DocsVersioning',
    ALFRED_CODE_INSTRUMENT: 'Instrument', ALFRED_CODE_CORRECTION_NUDGE: 'CorrectionNudge', ALFRED_CODE_TURN_CHECK: 'TurnCheck',
    ALFRED_CODE_SCORING: 'Scoring', ALFRED_CODE_SCORING_LEVEL: 'ScoringLevel', ALFRED_CODE_SCORING_ROUNDS: 'ScoringRounds',
    ALFRED_CODE_SCORING_END: 'ScoringEnd', ALFRED_CODE_SCORING_STALL: 'ScoringStall', ALFRED_CODE_SCORING_FLOOR: 'ScoringFloor',
    ALFRED_CODE_HISTORY: 'History', ALFRED_CODE_CONTEXT_WINDOW_FOR_1M: 'ContextWindowFor1M',
    ALFRED_CODE_CONTEXT_WINDOW_FOR_300K: 'ContextWindowFor300K', ALFRED_CODE_CONTEXT_WINDOW_FOR_200K: 'ContextWindowFor200K',
    ALFRED_CODE_CONTEXT_WINDOW_DEFAULT: 'ContextWindowDefault', ALFRED_CODE_AUTO_COMPACT: 'AutoCompact',
    ALFRED_CODE_MAXIMUM_RUN_AGENTS: 'MaximumRunAgents', ALFRED_CODE_MEMORY: 'Memory',
    ALFRED_CODE_FRESH_SESSION_AFTER_HOURS: 'FreshSessionAfterHours', ALFRED_CODE_FRESH_SESSION_PAYBACK: 'FreshSessionPayback',
    ALFRED_CODE_WORKSPACE: 'Workspace', ALFRED_CODE_ROOT_SKILLS: 'RootSkills', ALFRED_CODE_GUARD_ASK: 'GuardAsk',
    ALFRED_CODE_GUARD_LEVEL: 'GuardLevel', ALFRED_CODE_PLAN_PAGE: 'PlanPage',
});
export function jsonNameOf(envName: string): string
{
    return envName.replace(/^ALFRED_CODE_/, '').split('_').map((part) => (/^\d/.test(part) ? part : part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())).join('');
}
const ENV_OF_JSON: ReadonlyMap<string, string> = new Map(Object.entries(VARIABLE_JSON_NAMES).map(([env, json]) => [json, env]));
export const envNameOf = (jsonKey: string): string | undefined => ENV_OF_JSON.get(jsonKey);
// The keys stored as arrays; layout-variables.test.mts holds them to the `"list": true` rows of meta/environment.json.
export const LIST_KEYS: readonly string[] = Object.freeze(['ALFRED_CODE_AGENTS', 'ALFRED_CODE_SCORING_OUTPUTS']);
// ---- the agents the stack serves (agent targets) ---------------------------------------------------------------------
// ALFRED_CODE_AGENTS: `claude`, `cursor` or `claude,cursor` - canonical spellings only, so the catalog enum, this reader, the
// installer's flag and validate agree. Absent or empty reads both. The one reader for the installer, the mode hook and the scripts.
export const AGENTS_KEY = 'ALFRED_CODE_AGENTS';
export const AGENTS_DEFAULT = 'claude,cursor';
export const CLAUDE_NOT_SERVED = 'Claude Code is not served here (ALFRED_CODE_AGENTS)';
export const CURSOR_NOT_SERVED = 'Cursor is not served here (ALFRED_CODE_AGENTS)';
const AGENTS_VALUES = Object.freeze(['claude', 'cursor', AGENTS_DEFAULT]);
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
export const SWITCH_KEY = 'ALFRED_CODE_WORKSPACE';
// The switch's value as read: off only at `0`, unset included as on (D9).
const switchValueOn = (value: unknown) => String(value) !== '0';
// The plan page switch: off only at `0` after a trim (spec D1).
export const planPageOn = (env: Record<string, string | undefined>): boolean => String(env.ALFRED_CODE_PLAN_PAGE ?? '').trim() !== '0';
// The dotenv reader of the `.secrets` grammar (secret-chain.mts reads its stores through it; guard-sensitive-data.test.mts
// holds the guard, data-root.mts and this to one fixture): optional `export`, quotes stripped, `#` / `;` comments.
export const DOTENV_LINE = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/;
export const unquote = (v: string): string => v.trim().replace(/^(["'])(.*)\1$/, '$2');
const DOTENV_LINES = /\r?\n/;
export const COMMENT_LINE = /^\s*(?:[#;]|$)/;
const swap16 = (buf: Buffer) => Buffer.from(buf.subarray(0, buf.length - (buf.length % 2))).swap16();
// A file is text in the encoding its writer chose: a BOM decides it; without one, NUL bytes on every other position of
// the first 64 bytes and none on the rest decide UTF-16.
export function readText(file: string): string
{
    const buf = fs.readFileSync(file);
    if (buf[0] === 0xff && buf[1] === 0xfe) return buf.subarray(2).toString('utf16le');
    if (buf[0] === 0xfe && buf[1] === 0xff) return swap16(buf.subarray(2)).toString('utf16le');
    const head = buf.subarray(0, 64);
    if (head.length >= 4)
    {
        let even = 0;
        let odd = 0;
        for (let i = 0; i < head.length; i++) if (head[i] === 0) { if (i % 2) odd++; else even++; }
        const half = head.length >> 1;
        if (even === 0 && odd >= half * 0.9) return buf.toString('utf16le');
        if (odd === 0 && even >= half * 0.9) return swap16(buf).toString('utf16le');
    }
    return buf.toString('utf8').replace(/^\uFEFF/, '');
}
// { values, bad } of one dotenv file - `bad` the line numbers that are no KEY=value line; null for no file, a folder or
// a file that cannot be read.
export function readDotenv(file: string): Dotenv | null
{
    let text = '';
    try
    {
        const stat = fs.statSync(file, { throwIfNoEntry: false });
        if (!stat || !stat.isFile()) return null;
        text = readText(file);
    }
    catch { return null; }
    const values: Record<string, string> = {};
    const bad: number[] = [];
    text.split(DOTENV_LINES).forEach((line, i) =>
    {
        if (COMMENT_LINE.test(line)) return;
        const m = line.match(DOTENV_LINE);
        if (m) values[(m[1] as string)] = unquote((m[2] as string));
        else bad.push(i + 1);
    });
    return { values, bad };
}
// The position of a JSON.parse failure: V8's own '(line N column M)', else its 'position N' counted in the text, else 1:1.
function jsonPosition(text: string, message: string): VariablesPos
{
    const at = message.match(/\(line (\d+) column (\d+)\)/);
    if (at) return { line: Number(at[1]), column: Number(at[2]) };
    const pos = message.match(/position (\d+)/);
    if (!pos) return { line: 1, column: 1 };
    const before = text.slice(0, Number(pos[1])).split(/\r\n|\r|\n/);
    return { line: before.length, column: (before[before.length - 1] as string).length + 1 };
}
// The text of a variables.json as an object: empty or whitespace-only text is no values (a user cleared the file); text that is not
// a JSON object is malformed at the parse error's line and column (a non-object root at 1:1).
export function parseVariablesJson(text: string): { data: Record<string, unknown> | null; malformed: VariablesPos | null }
{
    if (text.trim() === '') return { data: {}, malformed: null };
    let data: unknown;
    try { data = JSON.parse(text); }
    catch (e) { return { data: null, malformed: jsonPosition(text, e instanceof Error ? e.message : '') }; }
    return isPlainObject(data) ? { data, malformed: null } : { data: null, malformed: { line: 1, column: 1 } };
}
// A JSON value as the text of a variable, or null when it cannot stand as one: a string without a line break, a number or a boolean
// as its text, an array of such strings joined with `,`. An object, a null and a nested array are none of these.
function textOfJson(value: unknown): string | null
{
    if (typeof value === 'string') return /[\r\n]/.test(value) ? null : value;
    if (typeof value === 'number' || typeof value === 'boolean') return String(value);
    if (!Array.isArray(value)) return null;
    const items = value.filter((item): item is string => typeof item === 'string' && !/[\r\n]/.test(item));
    return items.length === value.length ? items.join(',') : null;
}
// One variables file, either format; null for no file, a folder or a file that cannot be read. A file named OLD_VARIABLES_FILE is the
// older dotenv one (readDotenv). In a variables.json a PascalCase key of the table reads as its env name; an env name written as the
// key reads too (`envSpelled`) and loses to the PascalCase key beside it; a key that differs from a table key only by case is named in
// `caseOff` and never read; any other key is kept under its own name, so fileNotes can still name a credential or a stray ALFRED_CODE_ key.
export function readVariables(file: string): VariablesRead | null
{
    if (path.basename(file) === OLD_VARIABLES_FILE)
    {
        const dotenv = readDotenv(file);
        return dotenv && { values: dotenv.values, bad: dotenv.bad, malformed: null, envSpelled: [], caseOff: [] };
    }
    let text = '';
    try
    {
        const stat = fs.statSync(file, { throwIfNoEntry: false });
        if (!stat || !stat.isFile()) return null;
        text = readText(file);
    }
    catch { return null; }
    const out: VariablesRead = { values: {}, bad: [], malformed: null, envSpelled: [], caseOff: [] };
    const { data, malformed } = parseVariablesJson(text);
    if (!data) return { ...out, malformed };
    const lower = new Map(Object.values(VARIABLE_JSON_NAMES).map((key) => [key.toLowerCase(), key]));
    const settled = new Set<string>();
    for (const [key, value] of Object.entries(data))
    {
        const env = envNameOf(key);
        if (env === undefined) continue;
        settled.add(env);
        const as = textOfJson(value);
        if (as === null) out.bad.push(key); else out.values[env] = as;
    }
    for (const [key, value] of Object.entries(data))
    {
        if (envNameOf(key) !== undefined) continue;
        const as = textOfJson(value);
        if (VARIABLE_SET.has(key))
        {
            if (settled.has(key)) continue;
            out.envSpelled.push(key);
            if (as === null) out.bad.push(key); else out.values[key] = as;
            continue;
        }
        const right = lower.get(key.toLowerCase());
        if (right !== undefined) { out.caseOff.push([key, right]); continue; }
        if (as === null) out.bad.push(key); else out.values[key] = as;
    }
    return out;
}
// The file the project's values live in: variables.json where it exists, else an existing old dotenv file, else variables.json.
// `dataDir` is the absolute data-root folder. Every reader and writer takes its path from here, so no run creates variables.json
// beside an unconverted dotenv file (only the update step's conversion does).
export function variablesFileOf(dataDir: string): string
{
    const there = (file: string): boolean => { try { return fs.statSync(file, { throwIfNoEntry: false }) !== undefined; } catch { return false; } };
    const json = path.join(dataDir, VARIABLES_FILE);
    const old = path.join(dataDir, OLD_VARIABLES_FILE);
    return there(json) || !there(old) ? json : old;
}
// The held file's name, for a message.
export const variablesName = (dataDir: string): string => path.basename(variablesFileOf(dataDir));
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
// A csv as items: split at `,`, trim each, drop the empty ones. The one list rule for the writer, listOf and the update step.
export const splitList = (text: unknown): string[] => String(text ?? '').split(',').map((s) => s.trim()).filter(Boolean);
export const csvOf = splitList;
// The items of a list key as the loader leaves it in `env` (an array's text form is its items joined with a comma).
export const listOf = (envName: string, env: Env = process.env): string[] => splitList(env[envName]);
// Keys whose value is a credential - the SAME string as meta/environment.json `secret_key_pattern` (lint check 31 holds
// the copies equal): a file holding one is a credential file to the secret guard, so its note points to the store.
const SECRET_KEY_SOURCE = '(TOKEN|SECRET|KEY|PASSWORD|PASSWD|DSN|CREDENTIAL|AUTH)$';
const SECRET_KEY_RE = new RegExp(SECRET_KEY_SOURCE, 'i');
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
    for (const key of Object.keys(read.values))
    {
        if (VARIABLE_SET.has(key) || Object.values(OLD_KEYS).includes(key)) continue;
        if (SECRET_KEY_RE.test(key)) { notes.push(`!! variables: ${key} in ${label} looks like a credential - keep it in ${secrets}`); continue; }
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
function ownVariables(checkout: string, env: Env, mainOf: () => string | null, checkoutData: string | undefined)
{
    const dirAt = (place: string, data: string = dataRootOf(place, { env })) => path.join(place, ...data.split('/'));
    const leftoverIn = (dir: string): boolean => path.basename(variablesFileOf(dir)) === VARIABLES_FILE && fs.existsSync(path.join(dir, OLD_VARIABLES_FILE));
    const dir = dirAt(checkout, checkoutData);
    const file = variablesFileOf(dir);
    const read = readVariables(file);
    if (read) return { file, dir, read, place: checkout, leftover: leftoverIn(dir) };
    const main = mainOf();
    if (main && dirKey(main) !== dirKey(checkout))
    {
        const otherDir = dirAt(main);
        const other = variablesFileOf(otherDir);
        const otherRead = readVariables(other);
        if (otherRead) return { file: other, dir: otherDir, read: otherRead, place: main, leftover: leftoverIn(otherDir) };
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
// `layers` 'files' reads the project's own three files alone, 'team' its two shared ones (see variablesOf). `dataRoot` is
// the checkout's folder when the installer side names one (variablesOf); a hook never does.
function ownLayers(projectRoot: string, env: Env, layers: string = 'all', dataRoot: string | undefined = '.alfred', launchRoot: string = projectRoot)
{
    const checkout = path.resolve(projectRoot);
    // The folder the session started in: Claude Code reads its mode file (a sub-folder's own file on Windows).
    const modeRoot = path.resolve(launchRoot);
    const claude = path.join(checkout, '.claude');
    const all = layers === 'all';
    const local = layers === 'team' ? null : settingsEnv(path.join(claude, 'settings.local.json'));
    // A same-repository child reads the modes from the file Claude Code keeps at the top (modeFile), over its own.
    const modeAt = layers === 'team' ? null : modeFile(modeRoot);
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
function resolveVariables(projectRoot: string, env: Env, which: string = 'all', dataRoot: string | undefined = undefined, launchRoot: string = projectRoot)
{
    const layers = ownLayers(projectRoot, env, which, dataRoot, launchRoot);
    const { values, from, notes } = layers;
    const hooksOffAt = (local: Record<string, unknown> | null, shared: Record<string, unknown> | null) => csvOf(local && Object.hasOwn(local, HOOKS_OFF_KEY) ? local[HOOKS_OFF_KEY] : (shared || {})[HOOKS_OFF_KEY]);
    const hooksOff = hooksOffAt(layers.local, layers.shared);
    const modeFrom: Set<string> = new Set();
    const inherited: Record<string, InheritedMode> = {};
    if (which === 'all' && switchValueOn(values[SWITCH_KEY]))
    {
        const project = layers.main() || layers.checkout;
        const chain = workspaceChain(project, { env, startData: project === layers.checkout ? layers.dataRoot : undefined });
        const skip = new Set(chain.ignores.filter((i) => i.category === 'env').map((i) => i.name));
        // The launch folder's own mode file wins first (a sub-folder's on Windows), then the owning project's own file, as at its root.
        const ownAutoRunUnset = valueIn(settingsEnv(modeFile(layers.modeRoot)), AUTO_RUN_KEY) === undefined
            && valueIn(layers.local, AUTO_RUN_KEY) === undefined;
        for (const member of chain.members)
        {
            const memberDir = path.join(member.root, ...member.dataRoot.split('/'));
            const memberFile = variablesFileOf(memberDir);
            const read = readVariables(memberFile);
            const leftover = path.basename(memberFile) === VARIABLES_FILE && fs.existsSync(path.join(memberDir, OLD_VARIABLES_FILE));
            notes.push(...fileNotes(read, `${path.basename(memberFile)} of ${member.rel}`, `${member.rel}/${member.dataRoot}/.secrets`, leftover));
            // A member's mode file (the local file Claude Code reads there) is read once, ahead of its variables file, for the
            // mode keys - only when the member owns it. One inside a repository above it (or a linked worktree) reads that
            // other file, which the member holding it hands on instead.
            const modeAt = modeFile(member.root);
            const ownsModeFile = pathKey(path.dirname(modeAt)) === pathKey(path.join(member.root, '.claude'));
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
                hooksOff.push(...hooksOffAt(settingsEnv(path.join(claude, 'settings.local.json')), settingsEnv(path.join(claude, 'settings.json'))).filter((e) => e.includes(':')));
            }
            for (const i of member.ignores) if (i.category === 'env') skip.add(i.name);
        }
    }
    return { values, from, notes, hooksOff: [...new Set(hooksOff)].join(','), modeFrom, inherited, root: layers.checkout };
}
// `layers`: 'all' (the D4 order, what a hook reads), 'files' (the project's settings.local.json, variables file and
// settings.json - no account file, process env or member: a session's env carries settings.local.json's values, so a
// script deciding what a file holds reads the files) or 'team' (the two files a teammate shares, no settings.local.json).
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
