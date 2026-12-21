// The stack's variables in .variables: the split out of env and the uninstall's removal.
import fs from 'node:fs';
import path from 'node:path';
import { valueHash } from './stamp-command.mts';
import * as layout from '../../stack/hooks/layout.mts';
import * as variables from './variables.mts';
import type { Env, CatalogRow, Rows, Log } from './settings-types.mts';
import { plain } from './settings-shape.mts';

// The split (D5, the one-way gate): every moved key in `env` is written to .variables - a key the file held that the env
// pass renamed or retired leaves it - and read back; each key that reads back equal leaves `env`, its ledger row moving
// under .variables. A value .variables cannot hold (it spans lines) or that reads back otherwise stays in the settings
// file, out of .variables (where it would win, D4 step 3), and so does every key when the file cannot be written; one
// `!!` line names them. Returns the keys that left `env`.
export function moveVariables({ vars, file, env, fileValues, MOVED, catalog, managedEnv, label, log, heldKeys = new Set(), wait = false }: { vars: typeof variables, file: string, env: Env, fileValues: Env, MOVED: Set<string>, catalog: CatalogRow[], managedEnv: Record<string, Rows>, label: string, log: Log, heldKeys?: Set<string>, wait?: boolean }): string[]
{
    const want: Record<string, string> = {};
    for (const [key, value] of Object.entries(plain(env) ? env : {})) if (MOVED.has(key)) want[key] = String(value);
    const unfit = Object.entries(want).filter(([, text]) => /[\r\n]/.test(text)).map(([key]) => key);
    const updates: Record<string, string | null> = {};
    for (const key of Object.keys(fileValues)) if (!Object.hasOwn(want, key)) updates[key] = null;
    for (const key of unfit) if (Object.hasOwn(fileValues, key)) updates[key] = null;
    for (const [key, value] of Object.entries(want)) if (!unfit.includes(key) && fileValues[key] !== value) updates[key] = value;
    const order = catalog.map((r) => r.key);
    const done = Object.keys(updates).length ? vars.write(file, updates, { order }) : { changed: false };
    const rel = path.join(path.basename(path.dirname(file)), path.basename(file)).split(path.sep).join('/');
    // R098 (burn-down 2026-11-04): a lock another run holds passes; only the keys this file already held stay in it, and the
    // rest wait for the next run - keeping every key had seeded all of them into the settings file. A file that cannot be
    // written keeps every key here, its one home - unless the run `wait`s (the local file at project and user scope, Ruling 12).
    if (done.why === 'locked' || (wait && done.why))
    {
        const waiting = Object.keys(want).filter((key) => !heldKeys.has(key));
        for (const key of waiting) { delete env[key]; if (managedEnv[label]) delete managedEnv[label][key]; }
        const kept = Object.keys(want).filter((key) => heldKeys.has(key));
        log(`  !! variables: ${rel} is ${done.why === 'locked' ? 'locked by another run' : 'not writable'} - nothing moved; ${kept.length
            ? `${kept.join(', ')} stay in ${label}, ` : ''}${waiting.length} key(s) wait for the next update - run it again`);
        return [];
    }
    if (done.why)
    {
        log(`  !! variables: ${rel} is not writable - the keys are kept in ${label}; run the update again`);
        return [];
    }
    const back: Record<string, string> = (layout.readDotenv(file) || {}).values || {};
    const off = Object.keys(want).filter((key) => !unfit.includes(key) && back[key] !== want[key]);
    if (off.length) vars.write(file, Object.fromEntries(off.map((key) => [key, null])), { order });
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

// The same for `<data root>/.variables`, where the stack's variables sit since 3.0.0 (workspace roles and variables, D5):
// each ledgered row at its recorded value goes, a changed one is the user's and stays; a file left empty goes. At local
// scope a file git tracks is the team's and is never written.
export function removeManagedVariables({ file, rows, scope, log, note }: { file: string | null | undefined, rows: Rows, scope: string, log: Log, note: Log }): void
{
    if (!file || !Object.keys(rows).length || !fs.existsSync(file)) return;
    if (scope === 'local' && variables.tracked(file)) return;
    const held = variables.read(file).values;
    const drop: Record<string, null> = {};
    for (const [key, hash] of Object.entries(rows))
    {
        if (!Object.hasOwn(held, key)) continue;
        if (valueHash(held[key]) !== hash) { log(`  .variables env: ${key} kept - changed since the stack wrote it, so it is yours (${String(held[key]).length} chars)`); continue; }
        drop[key] = null;
    }
    if (!Object.keys(drop).length) return;
    const done = variables.write(file, drop);
    if (done.why) { note(`.variables could not be written (${done.why}) - the stack's keys stay in it`); return; }
    if (!fs.readFileSync(file, 'utf8').trim()) fs.rmSync(file);
}
