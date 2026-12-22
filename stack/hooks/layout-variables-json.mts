// layout-variables-json.mts - the stack's variables file, either format: the file names, the env-name to PascalCase key table, the list
// keys, splitList, the dotenv reader (readText, readDotenv) and the variables.json reader with its held-file rule. Part of the layout
// engine, copied beside layout.mts (HOOK_ENGINES); layout-variables.mts re-exports every name and layout.mts re-exports them in turn.
// A hook cannot import the installer, so the installer imports these names from here.
import fs from 'node:fs';
import path from 'node:path';
import type { Env } from './layout-plans.mts';
import { isPlainObject } from './layout-chain.mts';

interface Dotenv { values: Record<string, string>; bad: number[] }
// A position in a file's text, 1-based.
export interface VariablesPos { line: number; column: number }
// One variables file as read, either format. `bad`: a dotenv line number or a JSON key; `caseOff`: [written, right].
export interface VariablesRead { values: Record<string, string>; bad: Array<number | string>; malformed: VariablesPos | null; envSpelled: string[]; caseOff: Array<[string, string]> }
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
// A csv as items: split at `,`, trim each, drop the empty ones. The one list rule for the writer, listOf and the update step.
export const splitList = (text: unknown): string[] => String(text ?? '').split(',').map((s) => s.trim()).filter(Boolean);
// The items of a list key as the loader leaves it in `env` (an array's text form is its items joined with a comma).
export const listOf = (envName: string, env: Env = process.env): string[] => splitList(env[envName]);
// The dotenv reader of the `.secrets` grammar (secret-chain.mts reads its stores through it; guard-sensitive-data.test.mts
// holds the guard, data-root.mts and this to one fixture): optional `export`, quotes stripped, `#` / `;` comments.
export const DOTENV_LINE = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/;
export const unquote = (v: string): string => v.trim().replace(/^(["'])(.*)\1$/, '$2');
const DOTENV_LINES = /\r?\n/;
export const COMMENT_LINE = /^\s*(?:[#;]|$)/;
const swap16 = (buf: Buffer) => Buffer.from(buf.subarray(0, buf.length - (buf.length % 2))).swap16();
// A file is text in the encoding its writer chose: a BOM decides it; without one, NUL bytes on every other position of
// the first 64 bytes and none on the rest decide UTF-16.
export const readText = (file: string): string => textOf(fs.readFileSync(file));
// The text of a file's bytes, in the encoding its writer chose (readText's rule, for a caller that holds the bytes already).
export function textOf(buf: Buffer): string
{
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
    return dotenvOfText(text);
}
// The values and bad line numbers of dotenv text.
export function dotenvOfText(text: string): Dotenv
{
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
// The 1-based line and column of an offset in text.
function posOf(text: string, offset: number): VariablesPos
{
    const before = text.slice(0, offset).split(/\r\n|\r|\n/);
    return { line: before.length, column: (before[before.length - 1] as string).length + 1 };
}
const JSON_NUMBER = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;
// The offset of the first syntax error in JSON text, or null for valid text. V8's 'Unexpected token' and 'Unexpected end' messages carry no
// position, so jsonPosition finds it here. Never throws: a text nested past the stack (the one thing that can) answers null.
function firstJsonError(text: string): number | null
{
    const n = text.length;
    let i = 0;
    const space = (): void => { while (i < n && (text[i] === ' ' || text[i] === '\t' || text[i] === '\n' || text[i] === '\r')) i++; };
    // Each reader answers whether it read what it should; on a failure `i` is the offset of the error.
    const string = (): boolean =>
    {
        i++;
        while (i < n)
        {
            const code = text.charCodeAt(i);
            if (code === 34) { i++; return true; }
            if (code < 32) return false;
            if (code !== 92) { i++; continue; }
            const next = text[i + 1];
            if (next === 'u')
            {
                for (let k = 2; k < 6; k++) if (!/[0-9a-fA-F]/.test(text[i + k] ?? '')) { i += k; return false; }
                i += 6;
            }
            else if (next !== undefined && '"\\/bfnrt'.includes(next)) i += 2;
            else { i++; return false; }
        }
        return false;
    };
    const value = (): boolean =>
    {
        const first = text[i];
        if (first === '"') return string();
        if (first === '{' || first === '[')
        {
            const close = first === '{' ? '}' : ']';
            i++;
            space();
            if (text[i] === close) { i++; return true; }
            for (;;)
            {
                space();
                if (first === '{')
                {
                    if (text[i] !== '"' || !string()) return false;
                    space();
                    if (text[i] !== ':') return false;
                    i++;
                    space();
                }
                if (!value()) return false;
                space();
                if (text[i] === ',') { i++; continue; }
                if (text[i] !== close) return false;
                i++;
                return true;
            }
        }
        for (const word of ['true', 'false', 'null']) if (text.startsWith(word, i)) { i += word.length; return true; }
        JSON_NUMBER.lastIndex = i;
        const number = JSON_NUMBER.exec(text);
        if (!number) return false;
        i += number[0].length;
        return true;
    };
    try
    {
        space();
        if (!value()) return i;
        space();
        return i < n ? i : null;
    }
    catch { return null; }
}
// The position of a JSON.parse failure: V8's own '(line N column M)', else its 'position N' counted in the text, else the first error the text
// holds (V8 names no position for an unexpected token or the end of the text), else 1:1.
export function jsonPosition(text: string, message: string): VariablesPos
{
    const at = message.match(/\(line (\d+) column (\d+)\)/);
    if (at) return { line: Number(at[1]), column: Number(at[2]) };
    const pos = message.match(/position (\d+)/);
    if (pos) return posOf(text, Number(pos[1]));
    const found = firstJsonError(text);
    return found === null ? { line: 1, column: 1 } : posOf(text, found);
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
// Whether a path is a file. Never throws: a stat that fails for any reason (a symlink loop, a permission error, a path through a
// file) is no file, so nothing in this reader can throw out of a hook.
const isFileAt = (file: string): boolean => { try { return fs.statSync(file, { throwIfNoEntry: false })?.isFile() === true; } catch { return false; } };
// Any case-only spelling of a table key or env name -> the key as written in the table (the PascalCase key), for `caseOff`.
const CASE_OF: ReadonlyMap<string, string> = new Map(Object.entries(VARIABLE_JSON_NAMES).flatMap(([env, json]) => [[json.toLowerCase(), json], [env.toLowerCase(), json]] as Array<[string, string]>));
// One variables file, either format; null for no file, a folder or a file that cannot be read. A file named OLD_VARIABLES_FILE is the
// older dotenv one (readDotenv). In a variables.json a PascalCase key of the table reads as its env name; an env name written as the
// key reads too and loses to the PascalCase key beside it, and either way it is named in `envSpelled`; a key that differs from a table
// key or env name only by case is named in `caseOff` with the PascalCase key and never read; any other key is kept under its own name, so fileNotes can still name a credential or a stray ALFRED_CODE_ key.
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
    const { data, malformed } = parseVariablesJson(text);
    return variablesOfParsed(data, malformed);
}
// The reading of an already parsed variables.json (parseVariablesJson's answer): see readVariables.
export function variablesOfParsed(data: Record<string, unknown> | null, malformed: VariablesPos | null): VariablesRead
{
    const out: VariablesRead = { values: {}, bad: [], malformed: null, envSpelled: [], caseOff: [] };
    if (!data) return { ...out, malformed };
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
        if (Object.hasOwn(VARIABLE_JSON_NAMES, key))
        {
            out.envSpelled.push(key);
            if (settled.has(key)) continue;
        }
        else
        {
            const right = CASE_OF.get(key.toLowerCase());
            if (right !== undefined) { out.caseOff.push([key, right]); continue; }
        }
        const as = textOfJson(value);
        if (as === null) out.bad.push(key); else out.values[key] = as;
    }
    return out;
}
// The PascalCase key a case-only spelling of a table key or env name stands for (the key itself too), else undefined.
export const rightKeyOf = (key: string): string | undefined => CASE_OF.get(key.toLowerCase());
// The file the project's values live in: variables.json where it exists, else an existing old dotenv file, else variables.json.
// `dataDir` is the absolute data-root folder. Every reader and writer takes its path from here, so no run creates variables.json
// beside an unconverted dotenv file (only the update step's conversion does).
export function variablesFileOf(dataDir: string): string
{
    const json = path.join(dataDir, VARIABLES_FILE);
    const old = path.join(dataDir, OLD_VARIABLES_FILE);
    return isFileAt(json) || !isFileAt(old) ? json : old;
}
// The held file's name, for a message.
export const variablesName = (dataDir: string): string => path.basename(variablesFileOf(dataDir));
// Whether an old dotenv file stands beside a variables.json that is the held file (`held` is variablesFileOf's answer, already resolved).
export const leftoverIn = (dataDir: string, held: string): boolean =>
    path.basename(held) === VARIABLES_FILE && isFileAt(path.join(dataDir, OLD_VARIABLES_FILE));
// ---- AllowWriteOutside: the folders outside the workspace the user lists (pure: no file system, no git) ----------------
// The key of variables.json, the env variable it extends, and the most folders it holds. Past the most, or with one bad item, the whole key opens nothing.
export const ALLOW_OUTSIDE_KEY = jsonNameOf('ALFRED_CODE_ALLOW_WRITE_OUTSIDE');
export const ALLOW_OUTSIDE_ENV = 'ALFRED_CODE_ALLOW_WRITE_OUTSIDE';
export const ALLOW_OUTSIDE_MAX = 64;
// What status and validate say when git's answer closes the key (variables-trust.mts gives the verdict).
export const ALLOW_OUTSIDE_TRACKED_NOTE = 'AllowWriteOutside is ignored: variables.json is tracked - list the folders in ALFRED_CODE_ALLOW_WRITE_OUTSIDE (settings.local.json) or use a local install';
export const ALLOW_OUTSIDE_NOREPO_NOTE = 'AllowWriteOutside is ignored: the project is in no git repository - list the folders in ALFRED_CODE_ALLOW_WRITE_OUTSIDE (settings.local.json)';
export const ALLOW_OUTSIDE_GIT_UNKNOWN_NOTE = 'AllowWriteOutside is ignored: git cannot say variables.json is untracked';
// An item is absolute or `~`-rooted on some platform: a `~`, `/`, a drive letter or a UNC prefix. The guard narrows it by platform.
const ALLOW_OUTSIDE_ITEM = /^(?:~(?:[\\/]|$)|\/|[A-Za-z]:[\\/]|\\\\)/;
const ALLOW_OUTSIDE_SHOWN = 80;
// A control character (NUL and a tab included), DEL, and the Unicode line breaks NEL, LS and PS: none stands in a one-line folder path.
const CONTROL_CHAR = /[\x00-\x1f\x7f\u0085\u2028\u2029]/;
// The folders of the key and why the key is not read: `problem` is null for a key that reads (empty and absent included) and for a
// file that is no object (fileNotes names a malformed file). One bad item drops every item.
export interface AllowOutsideRead { entries: string[]; problem: string | null }
const noEntries = (problem: string | null): AllowOutsideRead => ({ entries: [], problem });
export function allowOutsideOfParsed(data: Record<string, unknown> | null): AllowOutsideRead
{
    if (!data) return noEntries(null);
    if (!Object.hasOwn(data, ALLOW_OUTSIDE_KEY))
    {
        const off = Object.keys(data).find((key) => key.toLowerCase() === ALLOW_OUTSIDE_KEY.toLowerCase());
        return noEntries(off === undefined ? null : `${off.slice(0, ALLOW_OUTSIDE_SHOWN)} is not read - the key is ${ALLOW_OUTSIDE_KEY}`);
    }
    const value = data[ALLOW_OUTSIDE_KEY];
    if (!Array.isArray(value)) return noEntries(`${ALLOW_OUTSIDE_KEY} must be a list of folders`);
    if (value.length > ALLOW_OUTSIDE_MAX) return noEntries(`${ALLOW_OUTSIDE_KEY} holds ${value.length} folders - the most is ${ALLOW_OUTSIDE_MAX}`);
    const entries: string[] = [];
    for (const [i, item] of value.entries())
    {
        if (typeof item !== 'string') return noEntries(`${ALLOW_OUTSIDE_KEY} item ${i + 1} is not a folder path`);
        if (item.trim() === '') return noEntries(`${ALLOW_OUTSIDE_KEY} item ${i + 1} is empty`);
        if (CONTROL_CHAR.test(item)) return noEntries(`${ALLOW_OUTSIDE_KEY} item ${i + 1} holds a control or line-break character`);
        if (!ALLOW_OUTSIDE_ITEM.test(item)) return noEntries(`${ALLOW_OUTSIDE_KEY} item ${i + 1} is a relative path '${item.slice(0, ALLOW_OUTSIDE_SHOWN)}' - write the whole path or start it with ~`);
        entries.push(item);
    }
    return { entries, problem: null };
}
// What the refusal rule needs, all resolved by the caller (the guard, which owns the file system): `root` the project root, `home` the home
// folder ('' when unknown), `accountDirs` each Claude account folder, `accountPrefix` the `~/.claude-` prefix (null for none), `pluginTrees`
// each account's `plugins` folder, `pluginRoot` CLAUDE_PLUGIN_ROOT, `fold` the platform's case fold (lower case on win32, else the path itself).
export interface AllowRefusalContext { root: string; home: string; accountDirs: readonly string[]; accountPrefix: string | null; pluginTrees: readonly string[]; pluginRoot: string | null; fold: (p: string) => string }
export const ALLOW_REFUSED_ROOT = 'a filesystem root';
export const ALLOW_REFUSED_HOME = 'the home folder or a folder above it';
export const ALLOW_REFUSED_ACCOUNT = 'a Claude account folder or a folder that holds one';
export const ALLOW_REFUSED_PLUGINS = 'the installed plugins\' code (a plugins folder of an account, or CLAUDE_PLUGIN_ROOT)';
export const ALLOW_REFUSED_PROJECT = 'a folder that holds this project';
export const ALLOW_REFUSED_FORM = 'a path in the other system\'s form (Windows or POSIX) than this project\'s';
// An entry in the Windows form (a drive letter or a leading `\\`) is judged as a Windows path on any host: both separators, case folded.
const WINDOWS_FORM = /^(?:[A-Za-z]:|\\\\)/;
const DATA_VOLUME_ALIAS = '/System/Volumes/Data';
// Whether a path is a filesystem root in the POSIX or the Windows form (`/`, `C:\`, `C:/`, a UNC share), a trailing separator aside.
function isRootPath(entry: string): boolean
{
    const bare = (p: string): string => p.replace(/[\\/]+$/, '');
    return [path.posix, path.win32].some((flavour) => { const root = flavour.parse(entry).root; return root !== '' && bare(root) === bare(entry); });
}
// The reason an entry of the key is refused, or null for an entry that stands. Compares folded paths with no trailing separator, on a
// folder boundary, so `/a/b` never covers `/a/bc`. First match in the order: root, home or above, account, plugin code, project.
export function allowOutsideRefusal(given: string, ctx: AllowRefusalContext): string | null
{
    // macOS spells every path twice, through the data volume's firmlink (guard-cross-project-write-helpers.mts withoutDataAlias is the same fixed-prefix strip): both sides read the plain spelling.
    const plain = (p: string): string => (process.platform === 'darwin' && (p === DATA_VOLUME_ALIAS || p.startsWith(`${DATA_VOLUME_ALIAS}/`)) ? p.slice(DATA_VOLUME_ALIAS.length) || '/' : p);
    const entry = plain(given);
    const windows = WINDOWS_FORM.test(entry);
    const sep = windows ? '\\' : '/';
    const norm = (p: string): string => (windows ? ctx.fold(p).replace(/\//g, '\\').toLowerCase() : ctx.fold(plain(p))).replace(windows ? /\\+$/ : /\/+$/, '');
    // `inner` is `outer` or a folder below it.
    const within = (inner: string, outer: string): boolean => `${inner}${sep}`.startsWith(`${outer}${sep}`);
    if (isRootPath(entry)) return ALLOW_REFUSED_ROOT;
    // The project root's own form decides what a listed folder can be: a path of the other form never names a folder this guard compares with.
    if (windows !== WINDOWS_FORM.test(ctx.root)) return ALLOW_REFUSED_FORM;
    const e = norm(entry);
    if (ctx.home !== '' && within(norm(ctx.home), e)) return ALLOW_REFUSED_HOME;
    const prefix = ctx.accountPrefix === null ? null : norm(ctx.accountPrefix);
    // What follows the `~/.claude-` prefix: `work` for an account folder, `work/plugins/...` below one.
    const rest = prefix !== null && e.startsWith(prefix) ? e.slice(prefix.length) : null;
    if (ctx.accountDirs.some((dir) => dir !== '' && within(norm(dir), e)) || (rest !== null && !rest.includes(sep))) return ALLOW_REFUSED_ACCOUNT;
    const trees = [...ctx.pluginTrees, ...(ctx.pluginRoot === null ? [] : [ctx.pluginRoot])].filter((tree) => tree !== '');
    if (trees.some((tree) => within(e, norm(tree))) || (rest !== null && rest.split(sep)[1] === 'plugins')) return ALLOW_REFUSED_PLUGINS;
    if (within(norm(ctx.root), e)) return ALLOW_REFUSED_PROJECT;
    return null;
}
