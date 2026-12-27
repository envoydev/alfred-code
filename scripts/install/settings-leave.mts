// Leaving local scope, removing the managed rows, and the move to the local file.
import fs from 'node:fs';
import path from 'node:path';
import { dropEmptied, formatOf, parseJson, stringifyLike, unwrittenLine } from './json-file.mts';
import { stackSeat } from '../derive-state-command.mts';
import { valueHash } from './stamp-command.mts';
import { removeRowKey } from './settings-key-rows.mts';
import { KEY_PATH, MEMBER_PATH } from './settings-keys-constants.mts';
import * as layout from '../../stack/hooks/layout.mts';
import * as variables from './variables.mts';
import { AGENTS_KEY, AGENTS_VALUES } from '../../stack/hooks/layout-variables.mts';
import { localIsLink, localTracked } from './agents-mine.mts';
import { localUnusable } from './settings-targets.mts';
import { TRACKED_LOCAL } from './settings-targets-constants.mts';
import { APPROVAL_KEYS, ENABLED_SERVERS_KEY } from './settings-write-constants.mts';
import type { Rows, Log, Settings, LedgerRows, Env } from './settings-types.mts';
import { readSettings, putFile, WRITTEN } from './settings-files.mts';
import { finalName, isStackKey } from './settings-env.mts';
import { arrayAt, dropEmptyArray, settingAt, dropSetting } from './settings-shape.mts';
import { unwireIds } from './settings-ledger.mts';
import { removeManagedVariables } from './settings-variables.mts';
import { typedEntries } from './hooks-off-merge.mts';
import { BY_STACK_KEY } from './hooks-off-constants.mts';
import { isPlainObject } from '../core/values.mts';
import { HOOKS_OFF_KEY } from '../../stack/hooks/layout-variables-constants.mts';

// R78 (Task 16 round 5), mode v2 stage 2: an install moved from `local` scope to project or user scope. The stack's rows
// stay in settings.local.json - its file at every scope since stage 2 - so nothing moves into settings.json. Only the
// stack's VARIABLES are judged: at project and user scope a variable this file holds is the machine's override (Ruling 12),
// so a seed the stack wrote here (the ledger exactly; with no ledger the seed match, any value it shipped - N2) goes and
// variables.json carries it; any other value stays, named by its length only (N3). A variable a local run kept in `variables.json`
// that is not the stack's seed is the user's and comes here, where it still reads over variables.json (D4) - the team reads
// `variables.json` from here on. `renames` reads an older release's spelling as its new name. A file that cannot be read moves
// nothing.
export function leaveLocalScope({ claudeDir, seeds = {}, renames = [], ledgerEnv: recorded = null, variablesFile = null, ledgerVariables = null,
    log = () => {}, note = () => {} }: { claudeDir: string, seeds?: Record<string, unknown>, renames?: [string, string][], ledgerEnv?: Rows | null, variablesFile?: string | null, ledgerVariables?: Rows | null, log?: Log, note?: Log }): { moved: boolean, refused?: boolean }
{
    const localFile = path.join(claudeDir, 'settings.local.json');
    if (!fs.existsSync(localFile)) return { moved: false };
    let local: Settings;
    let localText;
    try { ({ data: local, text: localText } = readSettings(localFile)); }
    catch (err) { note(`scope move: ${(err as Error).message} - the stack's local entries stay where they are`); return { moved: false, refused: true }; }
    const say = (m: string): void => log(`  settings.local.json: ${m}`);
    const renameTo = new Map(renames);
    const now = (key: string): string => finalName(renameTo, key);
    const isVar = (key: string): boolean => layout.VARIABLE_KEYS.includes(now(key));
    const seeded = (key: string, v: unknown): boolean => Object.hasOwn(seeds, now(key)) && ([] as unknown[]).concat(seeds[now(key)]).includes(v);
    let changed = false;
    const lifted: string[] = [];
    const vars = variablesFile ? variables : null;
    // The file the values are held in, for each message below: variables.json after the conversion, else the dotenv file.
    const heldName = variablesFile ? layout.variablesName(path.dirname(variablesFile)) : variables.FILE;
    for (const [key, v] of Object.entries(variablesFile && vars && fs.existsSync(variablesFile) ? vars.read(variablesFile).values : {}))
    {
        if (!isStackKey(key) || !isVar(key)) continue;
        if (seeded(key, v) && (!ledgerVariables || ledgerVariables[key] === valueHash(v))) continue;
        if (!isPlainObject(local.env)) local.env = {};
        if (!Object.hasOwn(local.env, key)) local.env[key] = v;
        lifted.push(key);
        changed = true;
    }
    const done: string[] = []; // what moved or left, said once the file is written
    if (lifted.length && variablesFile) done.push(`${lifted.join(', ')} moved here from ${path.basename(path.dirname(variablesFile))}/${heldName} - git tracks that file from here on, and a value of yours stays this machine's own`);
    const env = isPlainObject(local.env) ? local.env : null;
    // C18 (R98): the seeds leave as ONE line - a count and the keys - not a line per key.
    const seedsGone = [];
    if (env) for (const key of Object.keys(env).filter((k) => isStackKey(k) && isVar(k) && !lifted.includes(k)))
    {
        // R10: a stale seed is one the stack WROTE here (the ledger, exact - a seed value the user typed is theirs).
        if (seeded(key, env[key]) && (!recorded || recorded[key] === valueHash(env[key]))) { seedsGone.push(key); delete env[key]; changed = true; }
        else say(`${key} stays here (your value, ${String(env[key]).length} chars) - it applies over ${heldName}, and later runs leave it here`);
    }
    if (env && !Object.keys(env).length) delete local.env;
    if (seedsGone.length)
        done.push(`${seedsGone.length} stack variable${seedsGone.length === 1 ? '' : 's'} removed - each held the stack's own seed, `
            + `so ${heldName.endsWith('s') ? `${heldName}'` : `${heldName}'s`} value or its seed applies from here on: ${seedsGone.join(', ')}`);
    if (!changed) return { moved: false };
    try { putFile(localFile, stringifyLike(local, formatOf(localText))); }
    catch (err) { throw new Error(`scope move: ${unwrittenLine(localFile, err)}`); }
    for (const line of done) say(line);
    if (lifted.length && vars && variablesFile)
    {
        const wrote = vars.write(variablesFile, Object.fromEntries(lifted.map((key) => [key, null])));
        // thrown, so the stamp stays local and the next run takes them out
        if (wrote.why) throw new Error(`scope move: ${lifted.join(', ')} could not be taken out of ${heldName} (${variables.whyWords(wrote.why)}) - settings.local.json holds the same and reads over it; free that file and run this again`);
    }
    return { moved: true };
}

// Why uninstall leaves the developer's settings file as it is, or '': a link would be written through to a file of the user's,
// a tracked one is the team's (under any case of its name), and an unanswered git is not a 'no'.
function keptWhy(file: string): string
{
    const at = '.claude/settings.local.json is';
    if (localIsLink(file)) return `${at} a link`;
    const unusable = localUnusable(file);
    if (unusable) return `${at} ${unusable}`;
    const root = path.dirname(path.dirname(file));
    const state = localTracked(root);
    if (state === 'tracked') return `${at} ${TRACKED_LOCAL}`;
    // No answer inside a repository may hide a tracked file; outside one there is nothing to track.
    const unsure = (state === 'unknown' && inRepository(root)) || variables.trackedState(file) === 'unknown';
    return unsure ? 'git could not say whether .claude/settings.local.json is tracked' : '';
}

function inRepository(dir: string): boolean
{
    let at = path.resolve(dir);
    while (!fs.existsSync(path.join(at, '.git')) && path.dirname(at) !== at) at = path.dirname(at);
    return fs.existsSync(path.join(at, '.git'));
}

// D16: the developer's own agents value (--agents-mine) has no ledger row. One of the three literals is the stack's to take
// back, wherever it came from; any other value is the user's.
function takeAgentsBack(file: string, env: Record<string, unknown>, log: Log): boolean
{
    if (!Object.hasOwn(env, AGENTS_KEY)) return false;
    const held = env[AGENTS_KEY];
    const where = `settings.local.json env: ${AGENTS_KEY}`;
    const byHand = ` - to take it out by hand, delete the ${AGENTS_KEY} key from .claude/settings.local.json`;
    if (typeof held !== 'string' || !AGENTS_VALUES.includes(held)) { log(`${variables.keptMineLine(where, held)}${byHand}`); return false; }
    const why = keptWhy(file);
    if (why) { log(`  !! ${where} kept - ${why}${byHand}`); return false; }
    delete env[AGENTS_KEY];
    return true;
}

// R10 UNINSTALL, the settings half: every env key, deny entry and hook wiring the ledger lists for a
// file, at the value it recorded - a value changed since is the user's and stays, said by its length
// only. The .mcp.json approvals of the servers uninstall removed go with them. A file the ledger names
// that is left holding nothing goes (an empty list the stack or the plugin CLI left there with it); one
// it names nothing in is never tidied or deleted (review finding 12), and one that cannot be read is
// left exactly as it is.
// `only` (mode v2 stage 2's move, moveToLocal): that one file, never deleted or tidied, no summary line; returns the rows removed.
export function removeManagedSettings({ claudeDir, ledger = {}, shippedDeny = [], mcpRemoved = [], scope = 'project', variablesFile = null, only = null, skip = [],
    log = () => {}, note = () => {} }: { claudeDir: string, ledger?: LedgerRows, shippedDeny?: string[], mcpRemoved?: string[], scope?: string, variablesFile?: string | null, only?: string | null, skip?: string[], log?: Log, note?: Log }): number
{
    // Review finding 8: at user scope the core's user-scope row is printed, never removed, so it stays
    // loaded here - a seat denied and the hooks named off keep what the user switched off off.
    const offState = (key: string): boolean => scope === 'user' && (key === HOOKS_OFF_KEY || key === BY_STACK_KEY || Boolean(stackSeat(key)));
    const keptOff: string[] = []; let removed = 0;
    const stays = (name: string, at: string, len?: string): void => log(only ? `  ${name}: ${at} stays - changed since the stack wrote it`
        : `  ${name}${at.startsWith('env.') ? ` env: ${at.slice(4)}` : `: ${at}`} kept - changed since the stack wrote it, so it is yours${len ?? ''}`);
    // `skip`: file names this call never opens (remove-nested's guard blocked them).
    for (const name of (only ? [only] : ['settings.json', 'settings.local.json']).filter((n) => !skip.includes(n)))
    {
        const file = path.join(claudeDir, name);
        if (!fs.existsSync(file)) continue;
        const keys = ((ledger.env || {})[name]) || {};
        // A deny entry goes only when a release shipped it (a stack seat, or a spec in shippedDeny): the
        // stamp is project text, so its ledger never names a deny rule of the user's for removal.
        const denies = (ledger.deny || []).filter((d) => d.file === name && (shippedDeny.includes(d.entry) || Boolean(stackSeat(d.entry)))).map((d) => d.entry);
        const ids = new Set((ledger.hooks || []).filter((h) => h.file === name).map((h) => h.id));
        const attr = ((ledger.settings || {})[name]) || {};
        // Review finding 12: a file the ledger names nothing in was never the stack's to tidy or delete.
        const named = !only && (Object.keys(keys).length > 0 || denies.length > 0 || ids.size > 0 || Object.keys(attr).length > 0);
        const developers = !only && name === 'settings.local.json';
        let data: Settings;
        let fileText;
        try { ({ data, text: fileText } = readSettings(file)); }
        catch (err) { note(`${(err as Error).message} - nothing of the stack's was removed from it`); continue; }
        let changed = false;
        const before = removed;
        if (isPlainObject(data.env))
        {
            // O1: a file holding the hooks-off record writes back only the names the user typed, the record emptied - every
            // name left is the user's, so a reinstall reads it from the record. A user-scope uninstall keeps both keys (offState).
            const typed = only || scope === 'user' ? null : typedEntries({ stored: data.env[HOOKS_OFF_KEY], byStack: data.env[BY_STACK_KEY] });
            if (typed)
            {
                const held = [data.env[HOOKS_OFF_KEY], data.env[BY_STACK_KEY]];
                if (typed.length) { data.env[HOOKS_OFF_KEY] = typed.join(','); data.env[BY_STACK_KEY] = ''; }
                else { delete data.env[HOOKS_OFF_KEY]; delete data.env[BY_STACK_KEY]; }
                if (held[0] !== data.env[HOOKS_OFF_KEY] || held[1] !== data.env[BY_STACK_KEY]) { changed = true; removed += 1; }
            }
            for (const [key, hash] of Object.entries(keys))
            {
                if (!isStackKey(key) || !Object.hasOwn(data.env, key) || (typed && (key === HOOKS_OFF_KEY || key === BY_STACK_KEY))) continue;
                if (valueHash(data.env[key]) !== hash)
                {
                    if (developers && key === AGENTS_KEY) continue; // takeAgentsBack below answers for it
                    stays(name, `env.${key}`, ` (${String(data.env[key]).length} chars)`);
                    // A value changed since the stack wrote it is all the user's: the record says so for a reinstall.
                    if (key === HOOKS_OFF_KEY && !only && scope !== 'user' && typeof data.env[key] === 'string' && data.env[BY_STACK_KEY] !== '') { data.env[BY_STACK_KEY] = ''; changed = true; }
                    continue;
                }
                if (offState(key)) { keptOff.push(key); continue; }
                delete data.env[key];
                changed = true;
                removed += 1;
            }
            if (developers && takeAgentsBack(file, data.env, log)) { changed = true; removed += 1; }
            if (changed && !Object.keys(data.env).length) delete data.env;
        }
        const perms = isPlainObject(data.permissions) ? data.permissions : null;
        if (perms && Array.isArray(perms.deny))
        {
            keptOff.push(...perms.deny.filter((d) => denies.includes(d) && offState(d)));
            const kept = perms.deny.filter((d) => !denies.includes(d) || offState(d));
            if (kept.length !== perms.deny.length)
            {
                changed = true;
                removed += perms.deny.length - kept.length;
                if (kept.length) perms.deny = kept; else delete perms.deny;
                if (!Object.keys(perms).length) delete data.permissions;
            }
        }
        const unwired = unwireIds(data, ids).length; changed ||= unwired > 0; removed += unwired;
        for (const [at, hash] of Object.entries(attr))
        {
            if (KEY_PATH.test(at))
            {
                const gone = removeRowKey(data, at, hash);
                if (gone === 'removed') { changed = true; removed += 1; }
                else if (gone === 'changed') stays(name, at);
                continue;
            }
            const memberPath = MEMBER_PATH.exec(at)?.[1];
            if (memberPath !== undefined)
            {
                const { list } = arrayAt(data, memberPath);
                const i = list ? list.findIndex((m) => typeof m === 'string' && valueHash(m) === hash) : -1;
                if (!list || i < 0) continue;
                list.splice(i, 1);
                dropEmptyArray(data, memberPath);
                changed = true;
                removed += 1;
                continue;
            }
            const spot = settingAt(data, at);
            if (!spot || !Object.hasOwn(spot.holder, spot.key)) continue;
            // Docs memory's row names its folder by the place under the project (layout.mts memoryRowHash), never the value.
            const same = at === 'autoMemoryDirectory' ? layout.memoryRowMatches(spot.holder[spot.key], hash)
                : valueHash(JSON.stringify(spot.holder[spot.key])) === hash;
            if (!same) { stays(name, at); continue; }
            dropSetting(data, at);
            changed = true;
            removed += 1;
        }
        for (const listKey of APPROVAL_KEYS)
        {
            const list = data[listKey];
            if (!Array.isArray(list) || !list.some((n) => mcpRemoved.includes(n))) continue;
            const kept = list.filter((n) => !mcpRemoved.includes(n));
            if (kept.length) data[listKey] = kept; else delete data[listKey];
            changed = true;
        }
        // An empty list or map sets nothing: the stack creates enabledMcpjsonServers on every write, and
        // the plugin CLI leaves enabledPlugins as {} once the stack's rows are uninstalled.
        const empties: [string, (v: unknown) => boolean][] = named ? [[ENABLED_SERVERS_KEY, (v) => Array.isArray(v) && !v.length], ['enabledPlugins', (v) => isPlainObject(v) && !Object.keys(v).length]] : [];
        for (const [key, empty] of empties)
            if (Object.hasOwn(data, key) && empty(data[key])) { delete data[key]; changed = true; }
        if (!changed) continue;
        if (named && !Object.keys(data).length) { if (!dropEmptied(file, "the stack's entries", { log, note })) removed = before; continue; }
        try { putFile(file, stringifyLike(data, formatOf(fileText))); }
        catch (err) { if (only) throw err; note(unwrittenLine(file, err)); removed = before; continue; } // the move's caller says it in its own words
        log(`  ${name}: the stack's env keys, deny entries, hook wirings and attribution / worktree / auto-compact / memory keys removed`);
    }
    if (!only) removeManagedVariables({ file: variablesFile, rows: (ledger.env || {})[layout.VARIABLES_LEDGER] || {}, scope, log, note });
    if (keptOff.length)
        log(`  kept at user scope: ${keptOff.join(', ')} - the user-scope core stays loaded for this account, so these keep what you switched off here off; remove them once it is uninstalled`);
    return removed;
}

// An update from an older release moves the stack's rows out of the shared settings.json and can leave it holding `{}`, which a
// fresh install never writes. Once the run's settings work is done it goes, when it parses to an object with no keys and this
// run changed it or git does not track it; a tracked `{}` this run left alone is the team's and stays, named. So does a link, whose
// file the user keeps elsewhere. A file that does not parse, or holds a key, is never touched, and one that cannot be removed is
// named through `note`. Returns whether it was removed.
export function dropEmptySharedSettings({ file, tracked, log = () => {}, note = () => {} }: { file: string, tracked: (file: string) => boolean, log?: Log, note?: Log }): boolean
{
    let data;
    try { data = parseJson(fs.readFileSync(file, 'utf8')); }
    catch { return false; }
    if (!isPlainObject(data) || Object.keys(data).length) return false;
    if (!WRITTEN.has(path.resolve(file)) && tracked(file))
    {
        log(`  ${path.basename(file)}: kept - it holds nothing, but git tracks it and this run did not change it`);
        return false;
    }
    if (localIsLink(file)) { log(`  ${path.basename(file)}: kept - it holds nothing, but it is a link of yours`); return false; }
    try { fs.rmSync(file); }
    catch (err) { note(`${path.basename(file)} holds nothing but could not be removed (${(err as NodeJS.ErrnoException).code || (err as Error).message}) - remove it by hand`); return false; }
    log(`  ${path.basename(file)} removed - it held nothing`);
    return true;
}

// Mode v2 stage 2 (2.2): the rows the last run ledgered in settings.json leave it once, before the pass writes them to the
// local file. An env key still at its hash comes back for the pass; a changed row stays the user's; ALFRED_CODE_DOCS_PATH stays,
// its readers read the shared file (Ruling 7). The ledger loses every other settings.json row; a file that cannot be read or
// written keeps all, and the next run moves them.
export function moveToLocal({ claudeDir, ledger, shippedDeny = [], log = () => {}, note = () => {} }: { claudeDir: string, ledger: LedgerRows, shippedDeny?: string[], log?: Log, note?: Log }): Env
{
    const S = 'settings.json', DOCS = 'ALFRED_CODE_DOCS_PATH';
    const { [DOCS]: docsRow, ...env } = (ledger.env || {})[S] || {};
    const slice = { env: { [S]: env }, deny: (ledger.deny || []).filter((d) => d.file === S), hooks: (ledger.hooks || []).filter((h) => h.file === S),
        settings: { [S]: (ledger.settings || {})[S] || {} } };
    if (!Object.keys(env).length && !slice.deny.length && !slice.hooks.length && !Object.keys(slice.settings[S]).length) return {};
    let have;
    try { have = Object(readSettings(path.join(claudeDir, S)).data.env); } catch (err) { note(`${(err as Error).message} - its rows move once it is fixed`); return {}; }
    const carried = Object.fromEntries(Object.keys(env).filter((k) => Object.hasOwn(have, k) && valueHash(have[k]) === env[k]).map((k) => [k, have[k]]));
    let n: number;
    try { n = removeManagedSettings({ claudeDir, ledger: slice, shippedDeny, only: S, log: (m) => m.includes(': the stack\'s env keys') || log(m), note }); }
    catch (err) { note(`${S}: the stack's rows could not be moved to settings.local.json (${(err as Error).message}) - make the file writable; the next run tries again`); return {}; }
    const rowsNow: Record<string, Rows> = { ...ledger.env };
    if (docsRow) rowsNow[S] = { [DOCS]: docsRow }; else delete rowsNow[S];
    rowsNow['settings.local.json'] = { ...Object.fromEntries(Object.entries(env).filter(([k]) => Object.hasOwn(carried, k))), ...rowsNow['settings.local.json'] };
    ledger.env = rowsNow;
    [ledger.deny, ledger.hooks] = [(ledger.deny || []).filter((d) => d.file !== S), (ledger.hooks || []).filter((h) => h.file !== S)];
    if (ledger.settings) delete ledger.settings[S];
    if (n) log(`  settings: ${n} rows moved from settings.json to settings.local.json - teammates and cloud sessions no longer get them`);
    return carried;
}
