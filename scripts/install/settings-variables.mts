// The stack's variables in variables.json: the split out of env and the uninstall's removal.
import fs from 'node:fs';
import path from 'node:path';
import { valueHash } from './stamp-command.mts';
import * as layout from '../../stack/hooks/layout.mts';
import * as variables from './variables.mts';
import type { Env, CatalogRow, Rows, Log } from './settings-types.mts';
import { dropEmptied } from './json-file.mts';
import { toPosix } from '../core/paths.mts';
import { isPlainObject } from '../core/values.mts';

// Two values of one key read the same: a list key by its items (`designer-plan, root-cause` is `designer-plan,root-cause`), any other by its text.
const sameValue = (key: string, a: unknown, b: unknown): boolean =>
    (layout.LIST_KEYS.includes(key) ? layout.splitList(a).join(',') === layout.splitList(b).join(',') : a === b);

// A value variables.json cannot hold as one line: it stays in the settings file, so a line about it names that file.
export const unfitValue = (value: unknown): boolean => value !== undefined && /[\r\n]/.test(String(value));

// The line for a variables.json asked while only the old variables file stands: the wording `variables set` uses for the same refusal.
const heldElsewhereLine = (rel: string): string => `  !! variables: ${rel} was not written - the values are in ${layout.OLD_VARIABLES_FILE} until the update converts it`;

// The split (D5, the one-way gate): every moved key in `env` is written to variables.json - a key the file held that the env
// pass renamed or retired leaves it - and read back; each key that reads back equal leaves `env`, its ledger row moving
// under variables.json. A value variables.json cannot hold (it spans lines) or that reads back otherwise stays in the settings
// file, out of variables.json (where it would win, D4 step 3), and so does every key when the file cannot be written; one
// `!!` line names them. Returns the keys that left `env`.
export function moveVariables({ vars, file, env, fileValues, MOVED, catalog, managedEnv, label, log, heldKeys = new Set(), wait = false, refuseTracked = false, unread = false, outcome }: { unread?: boolean, vars: typeof variables, file: string, env: Env, fileValues: Env, MOVED: Set<string>, catalog: CatalogRow[], managedEnv: Record<string, Rows>, label: string, log: Log, heldKeys?: Set<string>, wait?: boolean, refuseTracked?: boolean, outcome?: { unwritten: boolean } }): string[]
{
    const want: Record<string, string> = {};
    for (const [key, value] of Object.entries(isPlainObject(env) ? env : {})) if (MOVED.has(key)) want[key] = String(value);
    const unfit = Object.entries(want).filter(([, text]) => unfitValue(text)).map(([key]) => key);
    const updates: Record<string, string | null> = {};
    for (const key of Object.keys(fileValues)) if (!Object.hasOwn(want, key)) updates[key] = null;
    for (const key of unfit) if (Object.hasOwn(fileValues, key)) updates[key] = null;
    for (const [key, value] of Object.entries(want)) if (!unfit.includes(key) && !(key in fileValues && sameValue(key, fileValues[key], value))) updates[key] = value;
    const order = catalog.map((r) => r.key);
    // A file that gives no values is not written even where there is nothing to write: read as done, its ledger rows would go.
    const done = Object.keys(updates).length ? vars.write(file, updates, { order, refuseTracked }) : unread ? { changed: false, why: 'unreadable' as const } : { changed: false };
    // A write that waited out a conversion lands in the held file: that file is read back and named.
    const wrote = done.file ?? file;
    const rel = toPosix(path.join(path.basename(path.dirname(wrote)), path.basename(wrote)));
    // A write that did not happen is said to the caller, which then holds back every seeded or moved line it kept for this file.
    if (done.why && outcome) outcome.unwritten = true;
    // A malformed variables.json is never written over: one sentence says what is wrong with it and where, never 'not writable'.
    const at = done.why === 'malformed' ? vars.read(wrote).malformed : null;
    const malformed = (rest: string): string => `  !! variables: ${rel} is not valid JSON${at ? ` (line ${at.line}, column ${at.column})` : ''} - fix it; the file is left as it is${rest ? ` and ${rest}` : ''}.`;
    const unwritable = (rest: string): string => `  !! variables: ${rel} ${done.why === 'locked' ? 'is locked by another run' : 'is not writable'} - ${rest}`;
    // The file is there and reading its bytes failed (chmod 000, tested in install-variables-move): like a malformed one it is left as it is and waits.
    const unreadable = (rest: string): string => `  !! variables: ${rel} cannot be read - fix it; the file is left as it is${rest ? ` and ${rest}` : ''}.`;
    // R098 (burn-down 2026-11-04): a lock another run holds passes; only the keys this file already held stay in it, and the
    // rest wait for the next run - keeping every key had seeded all of them into the settings file. A file that cannot be
    // written keeps every key here, its one home - unless the run `wait`s (the local file at project and user scope, Ruling 12).
    // A malformed or unreadable file always waits, at every scope: a default kept in settings.local.json would outrank the user's value in the file once it is fixed.
    if (done.why === 'locked' || done.why === 'malformed' || done.why === 'unreadable' || (wait && done.why))
    {
        const waiting = Object.keys(want).filter((key) => !heldKeys.has(key));
        for (const key of waiting) { delete env[key]; if (managedEnv[label]) delete managedEnv[label][key]; }
        const kept = Object.keys(want).filter((key) => heldKeys.has(key));
        const keptText = kept.length ? `${kept.join(', ')} stay in ${label}` : '';
        if (done.why === 'held-elsewhere') log(heldElsewhereLine(rel));
        else if (done.why === 'malformed' || done.why === 'unreadable')
        {
            // The run has said the file gives no values (variablesStep): a second line only where a key waits or stays.
            if (!unread || waiting.length || kept.length) log((done.why === 'malformed' ? malformed : unreadable)([keptText, waiting.length ? `${waiting.length} key(s) wait for the next update` : ''].filter(Boolean).join(' and ')));
        }
        else log(unwritable(`nothing moved; ${kept.length ? `${keptText}, ` : ''}${waiting.length} key(s) wait for the next update - run it again`));
        return [];
    }
    if (done.why === 'tracked')
    {
        log(`  !! variables: ${rel} is tracked here - the keys are kept in ${label}; change it with the team`);
        return [];
    }
    if (done.why)
    {
        log(done.why === 'held-elsewhere' ? heldElsewhereLine(rel) : unwritable(`the keys are kept in ${label}; run the update again`));
        return [];
    }
    const back: Record<string, string> = (layout.readVariables(wrote) || {}).values || {};
    const off = Object.keys(want).filter((key) => !unfit.includes(key) && !(key in back && sameValue(key, back[key], want[key])));
    if (off.length) vars.write(wrote, Object.fromEntries(off.map((key) => [key, null])), { order });
    const keep = [...unfit, ...off];
    if (keep.length) log(`  !! variables: ${keep.join(', ')} kept in ${label} - ${rel} could not hold ${keep.length === 1 ? 'its value' : 'their values'} as written (one line, read back equal)`);
    const rows = managedEnv[label] || {};
    // Catalog order, so the ledger's rows read the same whichever order the settings file held the keys in.
    const moved = Object.keys(want).filter((key) => !keep.includes(key)).sort((a, b) => order.indexOf(a) - order.indexOf(b));
    const variableRows: Rows = {};
    managedEnv[layout.VARIABLES_LEDGER] = variableRows;
    for (const key of moved)
    {
        delete env[key];
        const row = rows[key];
        if (row !== undefined && Object.hasOwn(rows, key)) { variableRows[key] = row; delete rows[key]; }
    }
    return moved;
}

// The uninstall's removal for the project's variables file in `<data root>`, the twin of settings-leave.mts `removeManagedSettings`, where the stack's variables sit since 3.0.0 (workspace roles and
// variables, D5): the held file, `variables.json` or an unconverted old variables file. Each ledgered row at its recorded value goes, a
// changed one is the user's and stays; a file left empty goes (a variables.json once its object holds no key, an old variables file once
// its text is blank). At local scope a file git tracks is the team's and is never written.
export function removeManagedVariables({ file, rows, scope, log, note }: { file: string | null | undefined, rows: Rows, scope: string, log: Log, note: Log }): void
{
    if (!file || !Object.keys(rows).length) return;
    const held = file; // the caller passes the held file (variables.fileOf)
    const name = path.basename(held);
    if (!fs.existsSync(held)) return;
    if (scope === 'local' && variables.heldByGit(held)) return; // git tracks it, or did not say it does not: the team's file is never written
    const current = variables.read(held);
    // A file that cannot be read or parsed holds no value this run can compare: the stack's keys stay in it, said once.
    if (current.unreadable) { note(`${name} cannot be read - the stack's keys stay in it; fix the file and uninstall again`); return; }
    if (current.malformed) { note(`${name} is not valid JSON (line ${current.malformed.line}, column ${current.malformed.column}) - the stack's keys stay in it; fix the file and uninstall again`); return; }
    const before = current.values;
    const drop: Record<string, null> = {};
    for (const [key, hash] of Object.entries(rows))
    {
        if (!Object.hasOwn(before, key)) continue;
        if (valueHash(before[key]) !== hash) { log(`  ${name} env: ${key} kept - changed since the stack wrote it, so it is yours (${String(before[key]).length} chars)`); continue; }
        drop[key] = null;
    }
    if (!Object.keys(drop).length) return;
    const done = variables.write(held, drop, { refuseTracked: scope === 'local' });
    if (done.why) { note(`${variables.writeFailure(path.basename(done.file ?? held), done.why)} - the stack's keys stay in it`); return; }
    const left = variables.read(held);
    const old = name === layout.OLD_VARIABLES_FILE; // no JSON: emptied, it holds no text
    const empty = old ? !fs.readFileSync(held, 'utf8').trim() : left.data !== null && !Object.keys(left.data).length;
    if (empty) dropEmptied(held, "the stack's keys", { log, note, ...(old ? { empty: '' } : {}) });
}
