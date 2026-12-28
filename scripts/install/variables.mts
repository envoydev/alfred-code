// THE STACK'S VARIABLES - the writer (workspace roles and variables, D3 / D5 / D6 / D7). `<data root>/variables.json` holds
// the stack's ALFRED_CODE_* values (the old variables file holds them as one KEY=value per line), read by layout.mts's loader.
// Every write goes through here: under the file's own lock (file-lock.mts, the workspace file's timings), read with the
// loader's own grammar, then a temp file renamed into place, so no reader sees half a file. A variables.json is re-rendered
// in the file's own shape (BOM, line ends, indent): a changed key takes its new value, a new key is added, and the catalog's keys
// then stand first in catalog order, every other key after them in read order. The old variables file is changed line by line -
// comments, unknown lines and untouched values keep their bytes, a new key is appended in catalog order. `set` routes each
// pair: a key the project's settings.local.json holds is written there (D4 step 2 would beat the file), a local-scope run
// never edits the held variables file git tracks, and the two settings keys, a key outside the catalog, a credential-shaped
// value and a value on two lines are refused, the key named and never the value.
import fs from 'node:fs';
import path from 'node:path';
import { SECRET_SHAPE, PEM_PRIVATE } from '../credential-shapes.mts';
import * as layout from '../../stack/hooks/layout.mts';
import { applyJson, orderJson } from './variables-json.mts';
import { AGENTS_VALUES } from '../../stack/hooks/layout-variables.mts';
import { textOf, dotenvOfText, variablesOfParsed } from '../../stack/hooks/layout-variables-json.mts';
import { dataRootOf } from '../../stack/mcp/data-root.mts';
import { takeLock } from './file-lock.mts';
import { parseJson, formatOf, stringifyLike } from './json-file.mts';
import { LOCK_RETRY_MS, STALE_LOCK_MS } from './lock-constants.mts';
import { linkTarget, renameBusy, replaceFile } from './replace-file.mts';
import * as stamp from './stamp-command.mts';
import { ENV_UNUSABLE, FILE, KEY_NAME, LOCAL_SETTINGS as LOCAL, LOCK_WAIT_BUDGETS, SETTINGS_KEYS } from './variables-constants.mts';
import { applyDotenv, renderDotenv } from './variables-dotenv.mts';
import { heldByGit, ignoreVerdict } from './variables-git.mts';
import { ignoredLine, keptMineLine } from './variables-text.mts';
import type { CatalogRow, Env, IgnoreVerdict, LocalSettings, LocalWithEnv, Updates, VariablesFile, WriteOptions, WriteWhy } from './variables-types.mts';
import { isFile } from '../core/disk-reads.mts';
import { relPosix } from '../core/paths.mts';
import { sleepSync } from '../core/sleep.mts';
import { isPlainObject } from '../core/values.mts';

// The variables' one door for the installer and the scripts: what a caller outside this feature uses of its parts.
export { ENV_UNUSABLE, FILE } from './variables-constants.mts';
export { heldByGit, ignoreVerdict, tracked, trackedState } from './variables-git.mts';
export { ignoredLine, keptMineLine, whyWords, writeFailure } from './variables-text.mts';
export type { TrackedState, WriteOptions } from './variables-types.mts';

const { OLD_VARIABLES_FILE, VARIABLES_FILE } = layout;
// The folder a project's data sits in - `.alfred`, or an older install's folder until an update moves it.
export const rootOf = (place: string): string => dataRootOf({ projectDir: place }).root;
const CATALOG = (): CatalogRow[] => (JSON.parse(fs.readFileSync(new URL('../../meta/environment.json', import.meta.url), 'utf8')) as { env?: CatalogRow[] }).env || [];

// The project's file: the checkout's held file (variablesFileOf: variables.json, else an unconverted old variables file), else the main
// worktree's held file when only that one exists (a gitignored file a new worktree lacks) - the loader's place. Where neither
// holds one, the checkout's variables.json, which a write creates. `env` is accepted and not read: no launch value moves the file.
export function fileOf(projectRoot: string, { dataRoot }: { env?: Env | undefined, dataRoot?: string | undefined } = {}): string
{
    const checkout = path.resolve(projectRoot);
    // `dataRoot` is the checkout's root as a run decided it (the installer's, before its settings pass writes it).
    const dirAt = (place: string) => path.join(place, ...(dataRoot && place === checkout ? dataRoot : rootOf(place)).split('/'));
    const own = layout.variablesFileOf(dirAt(checkout));
    if (isFile(own)) return own;
    const main = layout.mainCounterpart(checkout);
    if (main && layout.dirKey(main) !== layout.dirKey(checkout))
    {
        const held = layout.variablesFileOf(dirAt(main));
        if (isFile(held)) return held;
    }
    return own;
}

// One variables file as read (VariablesFile), from one buffer; a missing file and a folder read as nothing.
export function read(file: string): VariablesFile
{
    const none: VariablesFile = { values: {}, lines: [], eol: '\n', data: null, malformed: null, text: null, unreadable: false };
    let raw: Buffer;
    try
    {
        const stat = fs.statSync(file, { throwIfNoEntry: false });
        if (!stat || !stat.isFile()) return none; // no file, or a folder: nothing to read
        raw = fs.readFileSync(file);
    }
    catch { return { ...none, unreadable: true }; }
    const body = textOf(raw);
    if (path.basename(file) !== OLD_VARIABLES_FILE)
    {
        const bom = raw[0] === 0xEF && raw[1] === 0xBB && raw[2] === 0xBF;
        const { data, malformed } = layout.parseVariablesJson(body);
        return { ...none, values: variablesOfParsed(data, malformed).values, data, malformed, text: `${bom ? '\uFEFF' : ''}${body}` };
    }
    const lines = body.split(/\r?\n/);
    if (lines[lines.length - 1] === '') lines.pop();
    return { ...none, values: dotenvOfText(body).values, lines, eol: body.includes('\r\n') ? '\r\n' : '\n' };
}

// Writes `updates` into `file` under its lock. { changed } - false with no `why` when the file already says it.
// A rename onto a file another process holds open fails on Windows for a moment (the hook loader reads it at every hook
// start): those three codes are retried inside the lock's own budget, any other failure is not.
// The lock's wait is three rename budgets (W1, burn-down 2026-11-04): a live holder may spend all of `retryMs` on its
// rename before it lets go, so a waiter that gave up at that same budget read a live run as 'locked' (Windows CI).
// The old variables file is written as dotenv lines, any other name as JSON in the file's own shape (BOM, line ends, indent); a malformed
// JSON file is never written over ('malformed'). `held`: the caller holds the file's lock already (the update step's conversion),
// so none is taken, and the held file is not looked up again. After its lock is taken, a write to either variables name resolves the
// held file again: a write to the old variables file that waited out a conversion lands in variables.json under that file's lock, and a
// variables.json write while only the old variables file stands is refused ('held-elsewhere'), so no variables.json appears beside it.
// `file` is the path written, present only when a re-route moved the write off the file asked for. `refuseTracked` (a local-scope caller):
// a re-route whose target git tracks, or cannot say it does not, writes nothing and answers 'tracked' with that target as `file`.
/**
 * Whether the data root's .gitignore re-includes the old dotenv name: while the old variables file stands. A fresh install writes
 * variables.json, so its first file is never the old name.
 */
export const reincludesOld = (dataDir: string): boolean => isFile(path.join(dataDir, OLD_VARIABLES_FILE));
/**
 * The variables file git holds in a data folder, by name, or null: the held file's own name first (`name`, variablesName's answer), then
 * either variables name - a file the team tracks that the working tree lost is still the team's, and a write must not re-create it.
 * A folder the tree lost is asked about from its nearest existing parent (trackedState), and an answer git cannot give counts as held (heldByGit).
 */
export function heldNameByGit(dataDir: string, name: string): string | null
{
    for (const candidate of new Set([name, VARIABLES_FILE, OLD_VARIABLES_FILE])) if (heldByGit(path.join(dataDir, candidate))) return candidate;
    return null;
}
export function write(file: string, updates: Updates, { order = layout.VARIABLE_KEYS, now = Date.now, sleep = sleepSync, retryMs = LOCK_RETRY_MS, staleMs = STALE_LOCK_MS, rename = fs.renameSync, held = false, refuseTracked = false }: WriteOptions = {}): { changed: boolean, why?: WriteWhy, file?: string }
{
    let target = file;
    const done = (changed: boolean, why?: WriteWhy) => ({ changed, ...(why ? { why } : {}), ...(target !== file ? { file: target } : {}) });
    try { fs.mkdirSync(path.dirname(file), { recursive: true }); }
    catch { return done(false, 'unwritable'); }
    const lockOptions = { now, sleep, retryMs: retryMs * LOCK_WAIT_BUDGETS, staleMs };
    let lock = `${file}.lock`;
    let have = false;
    try
    {
        if (!held)
        {
            have = takeLock(lock, lockOptions);
            if (!have) return done(false, 'locked');
            const dir = path.dirname(file);
            const name = path.basename(file);
            if (name === VARIABLES_FILE && path.basename(layout.variablesFileOf(dir)) === OLD_VARIABLES_FILE) return done(false, 'held-elsewhere');
            if (name === OLD_VARIABLES_FILE && isFile(path.join(dir, VARIABLES_FILE)))
            {
                // A conversion ran while this write waited: its values live in variables.json now, under that file's lock.
                try { fs.unlinkSync(lock); }
                catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') return done(false, 'unwritable'); } // the old lock stays: this write stops, the lock goes stale
                have = false;
                target = path.join(dir, VARIABLES_FILE);
                lock = `${target}.lock`;
                // A local-scope caller never writes the team's file: the conversion's target may be one git tracks (or git cannot say it does not).
                if (refuseTracked && heldByGit(target)) return done(false, 'tracked');
                have = takeLock(lock, lockOptions);
                if (!have) return done(false, 'locked');
            }
        }
        const current = read(target);
        if (current.unreadable) return done(false, 'unreadable'); // there, and unreadable: never start from nothing
        let after: string;
        if (path.basename(target) === OLD_VARIABLES_FILE)
        {
            after = renderDotenv(applyDotenv(current.lines, updates, order), current.eol);
            if (after === renderDotenv(current.lines, current.eol)) return done(false);
        }
        else
        {
            if (current.malformed) return done(false, 'malformed');
            const before = current.data ?? {};
            const next = orderJson(applyJson(before, updates), order);
            if (JSON.stringify(next) === JSON.stringify(before)) return done(false);
            after = stringifyLike(next, formatOf(current.text));
        }
        try
        {
            const end = linkTarget(target);
            if (end !== target && fs.existsSync(end)) fs.accessSync(end, fs.constants.W_OK); // a read-only file behind a link is the user's
            replaceFile(end, after, (from, to) => renameBusy(from, to, { rename, now, sleep, retryMs }));
        }
        catch { return done(false, 'unwritable'); }
        return done(true);
    }
    catch
    {
        return done(false, 'unwritable');
    }
    finally
    {
        if (have) try { fs.unlinkSync(lock); } catch { /* already gone */ }
    }
}

// The project's settings.local.json: its parsed object, or null when absent or unparseable (D4 step 2 skips it). An empty
// or white space file holds no settings, as settings-files' readSettings reads it.
function localSettings(projectRoot: string): LocalSettings | null
{
    const file = path.join(projectRoot, '.claude', LOCAL);
    try
    {
        const text = fs.readFileSync(file, 'utf8');
        const data = text.trim() ? parseJson(text) : {};
        return isPlainObject(data) ? { file, data, text } : null;
    }
    catch { return null; }
}
// settings.local.json for a D6 write (mode v2 stage 2: the stack's file at every scope): the file read above, made when
// absent, with an `env` object. A file there that does not parse is refused whole - never rewritten from nothing.
function localForWrite(projectRoot: string, local: LocalSettings | null): LocalWithEnv
{
    const file = path.join(projectRoot, '.claude', LOCAL);
    if (!local && fs.existsSync(file)) throw new Error(`.claude/${LOCAL} cannot be read - fix it, then run the set again`);
    const held: LocalSettings = local || { file, data: {}, text: null };
    if (!isPlainObject(held.data.env)) held.data.env = {};
    return (held as LocalWithEnv);
}
export const envNotObject = (env: unknown): boolean => env !== undefined && env !== null && !isPlainObject(env);
const heldLocally = (local: LocalSettings | null, key: string): local is LocalWithEnv =>
{
    const env = local && local.data.env;
    const value = env && typeof env === 'object' && Object.hasOwn(env, key) ? env[key] : undefined;
    // An agents value of blanks is no value, as the loader reads it.
    return value !== undefined && value !== null && value !== '' && !(key === layout.AGENTS_KEY && String(value).trim() === '');
};

// [key, value] pairs from `KEY=value` strings, [key, value] tuples or an object; a malformed word keeps a null key.
function pairsOf(input: Array<string | [string, unknown]> | Record<string, unknown> | null | undefined): Array<[string | null | undefined, unknown]>
{
    if (!Array.isArray(input)) return Object.entries(input || {});
    return input.map((item) =>
    {
        if (Array.isArray(item)) return [item[0], item[1]];
        const text = String(item);
        const cut = text.indexOf('=');
        return cut > 0 ? [text.slice(0, cut), text.slice(cut + 1)] : [null, null];
    });
}

// `set --mine` for one pair: the developer's own agents value into settings.local.json, or, for no value, out of it. `line`
// is said after the file is written.
function setMine(projectRoot: string, local: LocalSettings | null, key: string, value: string | null, name: string): { local: LocalSettings | null, changed: boolean, refused: boolean, held: boolean, line: string }
{
    const stays = { local, changed: false, refused: false, held: false };
    if (value !== null && !AGENTS_VALUES.includes(value)) return { ...stays, refused: true, line: `!! variables: ${key} - ${layout.parseAgents(value).error} - not written` };
    const writable = localForWrite(projectRoot, local);
    const old = writable.data.env[key];
    const at = { ...stays, local: writable };
    if (value !== null)
    {
        writable.data.env[key] = value;
        const same = old === value;
        return { ...at, changed: !same, held: true, line: same ? `variables: ${key} already so in .claude/${LOCAL}` : `variables: ${key} set in .claude/${LOCAL} (it overrides ${name} here)` };
    }
    if (!heldLocally(writable, key)) return { ...at, line: 'agents: no choice of yours is held here - nothing removed' };
    if (!AGENTS_VALUES.includes(String(old))) return { ...at, refused: true, line: keptMineLine(`${LOCAL} env: ${key}`, old) };
    delete writable.data.env[key];
    return { ...at, changed: true, held: true, line: `variables: ${key} removed from .claude/${LOCAL} - ${name} answers for it here` };
}

// The team's value was written, and the developer's own, held in settings.local.json, still serves them.
function stillWins(local: LocalSettings, key: string): string
{
    const held = String(local.data.env?.[key]);
    if (layout.EXPERIENCE_KEYS.includes(key)) return `your own ${key} in .claude/${LOCAL} still wins here - ${layout.experienceShown(held)}`;
    return AGENTS_VALUES.includes(held)
        ? `your own agents value ${held} in .claude/${LOCAL} still wins here - variables.js set ${key}= --mine removes it`
        : `your own agents value ${layout.shownAgents(held)} in .claude/${LOCAL} still wins here - variables.js set ${key}=claude|cursor|claude,cursor --mine writes over it`;
}

// D5's routing for each pair. An empty value (`KEY=`) removes the key. { written, toLocal, toSettings, refused }: the keys
// each way - `toSettings` at project or user scope where git ignores the file (D6): the key lands in settings.local.json,
// the stack's file at every scope since mode v2 stage 2, in the same write as `toLocal`.
// `team`: the value is the team's (the docs-versioning seed at project scope, C7) - a key settings.local.json holds is
// still written to variables.json, and the developer's own value is left as it is. `teamKeys` says the same of the keys it
// names alone. `mine`: ALFRED_CODE_AGENTS alone, into settings.local.json whether or not it holds the key; the caller has
// run agents-mine's mineBlocked first.
export function set(projectRoot: string, pairs: Array<string | [string, unknown]> | Record<string, unknown> | null | undefined, { scope, log = console.log, team = false, teamKeys = [], mine = false }: { scope?: string | undefined, env?: Env | undefined, log?: ((line: string) => void) | undefined, team?: boolean | undefined, teamKeys?: string[] | undefined, mine?: boolean | undefined } = {}): { written: string[], toLocal: string[], toSettings: string[], refused: string[] }
{
    const root = path.resolve(projectRoot);
    const runScope = scope || stamp.installScope(root);
    const file = fileOf(root);
    const dataDir = path.dirname(file);
    const name = layout.variablesName(dataDir); // the held file's name, for each message
    let local = localSettings(root);
    const result: { written: string[], toLocal: string[], toSettings: string[], refused: string[] } = { written: [], toLocal: [], toSettings: [], refused: [] };
    const updates: Updates = {};
    const refuse = (key: string, why: string) => { result.refused.push(key); log(`!! variables: ${key} ${why}`); };
    // A tracked file is the team's; the agents key alone also has a developer's own choice to name.
    const refuseTeamFile = (key: string, fileName: string) => refuse(key, `- ${fileName} is tracked here; change it with the team${key === layout.AGENTS_KEY ? ' - to choose for yourself alone, add --mine' : ''}`);
    let localChanged = false;
    const said: string[] = []; // what settings.local.json now holds, said once it is written
    let heldName: string | null | undefined; // the file git holds (undefined: not asked yet)
    let verdict: IgnoreVerdict | undefined;
    const refuseEnv = (key: string) => refuse(key, `- .claude/${LOCAL} is ${ENV_UNUSABLE} - not written`);
    const words = pairsOf(pairs);
    // A --mine call that names another key is refused whole.
    const others = mine ? words.filter(([key]) => key !== layout.AGENTS_KEY) : [];
    for (const [key] of others) refuse(key || '(a word)', `- --mine takes ${layout.AGENTS_KEY} alone - not written`);
    for (const [key, raw] of others.length ? [] : words)
    {
        if (!key || !KEY_NAME.test(key)) { refuse('(a word)', 'is no KEY=value pair - not written'); continue; }
        const value = raw === null || raw === undefined || raw === '' ? null : String(raw);
        const settingsWhy = SETTINGS_KEYS[key];
        if (settingsWhy) { refuse(key, settingsWhy(name)); continue; }
        if (!layout.VARIABLE_KEYS.includes(key)) { refuse(key, 'is not one of the stack\'s variables - not written (a guard switch stays in .claude/settings.json)'); continue; }
        const unfit = value !== null && layout.EXPERIENCE_KEYS.includes(key) ? layout.experienceProblem(value) : null;
        if (unfit) { refuse(key, `- ${unfit} - not written`); continue; }
        if (value !== null && /[\r\n]/.test(value)) { refuse(key, '- a value is one line - not written'); continue; }
        if (value !== null && (SECRET_SHAPE.test(value) || PEM_PRIVATE.test(value)))
        {
            refuse(key, '- the value has a credential\'s shape; a credential goes in the data root\'s .secrets - not written');
            continue;
        }
        if (mine)
        {
            if (envNotObject(local?.data.env)) { refuseEnv(key); continue; }
            const done = setMine(root, local, key, value, name);
            local = done.local;
            localChanged ||= done.changed;
            if (done.refused) result.refused.push(key);
            if (done.held) result.toLocal.push(key);
            said.push(done.line);
            continue;
        }
        if (!team && !teamKeys.includes(key) && heldLocally(local, key))
        {
            if (value === null) delete local.data.env[key];
            else local.data.env[key] = value;
            localChanged = true;
            result.toLocal.push(key);
            said.push(value === null
                ? `variables: ${key} removed from .claude/${LOCAL} - ${name} answers for it here`
                : `variables: ${key} set in .claude/${LOCAL} (it overrides ${name} here)`);
            continue;
        }
        if (runScope === 'local')
        {
            if (heldName === undefined) heldName = heldNameByGit(dataDir, name);
            if (heldName) { refuseTeamFile(key, heldName); continue; }
        }
        if (runScope !== 'local' && (verdict ??= ignoreVerdict(root, rootOf(root), `${rootOf(root)}/${name}`)).ignored)
        {
            // The team's value never goes into settings.local.json, where it would be one developer's own. git reports no tracked
            // file as ignored, so the file the team tracks here is another one: the old name, which no write reaches.
            if (teamKeys.includes(key))
            {
                if (layout.EXPERIENCE_KEYS.includes(key)) { refuse(key, `- git ignores ${name} here, so the team would never see the value - not written`); continue; }
                refuse(key, `- git tracks ${heldNameByGit(dataDir, name)} here and ignores ${name}, so nothing was written; run /alfred-code:update, which moves ${OLD_VARIABLES_FILE} into ${VARIABLES_FILE}, then stop ignoring that file and commit it`);
                continue;
            }
            if (envNotObject(local?.data.env)) { refuseEnv(key); continue; }
            const writable = localForWrite(root, local);
            local = writable;
            if (value === null) delete writable.data.env[key];
            else writable.data.env[key] = value;
            localChanged = true;
            result.toSettings.push(key);
            continue;
        }
        updates[key] = value;
    }
    if (localChanged && local)
    {
        fs.mkdirSync(path.dirname(local.file), { recursive: true });
        fs.writeFileSync(local.file, stringifyLike(local.data, formatOf(local.text)));
    }
    for (const line of said) log(line);
    if (verdict && result.toSettings.length) log(ignoredLine(rootOf(root), verdict, name));
    if (result.toSettings.length) log(`variables: ${result.toSettings.join(', ')} written to .claude/${LOCAL}`);
    const keys = Object.keys(updates);
    if (keys.length)
    {
        const done = write(file, updates, { refuseTracked: runScope === 'local' });
        const wroteFile = done.file ?? file;
        const wroteRel = relPosix(root, wroteFile) || FILE; // after a re-route, not the file asked for
        if (done.why === 'malformed')
        {
            const at = read(wroteFile).malformed;
            result.refused.push(...keys);
            log(`!! variables: ${wroteRel} is not valid JSON${at ? ` (line ${at.line}, column ${at.column})` : ''} - nothing was written`);
        }
        else if (done.why === 'held-elsewhere')
        {
            result.refused.push(...keys);
            log(`!! variables: ${wroteRel} was not written - the values are in ${OLD_VARIABLES_FILE} until the update converts it`);
        }
        else if (done.why === 'tracked')
        {
            for (const key of keys) refuseTeamFile(key, path.basename(wroteFile));
        }
        else if (done.why)
        {
            for (const key of keys) refuse(key, `not written - ${wroteRel} ${done.why === 'locked' ? 'is locked by another run' : done.why === 'unreadable' ? 'cannot be read' : 'is not writable'}`);
        }
        else
        {
            result.written.push(...keys);
            log(`variables: ${keys.join(', ')} ${done.changed ? 'written to' : 'already so in'} ${wroteRel}`);
            for (const key of keys) if (teamKeys.includes(key) && heldLocally(local, key)) log(stillWins(local, key));
        }
    }
    return result;
}

// Each variable's effective value and where it comes from: `own`, `from <rel>` (a linked member), `settings.local.json`,
// `env` (a launch or un-migrated settings value) or `default` (the catalog's, nothing set).
export function show(projectRoot: string, { env = process.env, catalog = CATALOG() }: { env?: Env | undefined, catalog?: CatalogRow[] | undefined } = {}): { key: string, value: unknown, source: string }[]
{
    const root = path.resolve(projectRoot);
    const { values, from } = layout.variablesOf(root, { env, dataRoot: rootOf(root) });
    return layout.VARIABLE_KEYS.map((key) =>
    {
        if (values[key] !== undefined)
        {
            const at = from[key];
            return { key, value: values[key], source: at === 'own' || at === LOCAL || at === 'env' ? at : `from ${at}` };
        }
        return { key, value: String(catalog.find((r) => r.key === key)?.default ?? ''), source: 'default' };
    });
}
