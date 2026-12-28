// The ledger half of a write: the wirings and env rows the run manages.
import { valueHash } from './stamp-command.mts';
import { fileOf, hookCommand } from './settings-hooks.mts';
import type { HookSpecRow, HookSpecParts, Settings, Env, Migrations, Rows, Log } from './settings-types.mts';
import { isStackKey } from './settings-env.mts';
import { isPlainObject } from '../core/values.mts';

// --- R10 THE LEDGER ------------------------------------------------------------------------------
// What this run MANAGES in the settings files, recorded in the stamp (`managed-env`, `managed-deny`,
// `managed-hooks`): a key, entry or wiring the run wrote now, or one the last run recorded and nobody
// changed since. What the last run recorded and this release no longer writes goes; a value changed
// since it was written is the user's - kept, said once, and out of the ledger from then on. With no
// ledger to read (a stamp from before R10) the stack's own shipped values are the evidence: a stack
// key at a value the stack shipped, a secret or seat deny, a wiring exactly as the release writes it.
const wiringId = (event: string, matcher: string, command: string): string => valueHash(`${event}\u0000${matcher}\u0000${command}`);

// Every command wiring in a hooks block, with its identity: event, matcher and command, never the timeout.
export function wiringsOf(hooks: unknown): { event: string, hook: string, id: string }[]
{
    const out = [];
    for (const [event, entries] of Object.entries(isPlainObject(hooks) ? hooks : {}))
        for (const entry of Array.isArray(entries) ? entries : [])
            for (const h of entry && Array.isArray(entry.hooks) ? entry.hooks : [])
                if (h && typeof h.command === 'string')
                    out.push({ event, hook: fileOf(h.command), id: wiringId(event, (entry && entry.matcher) || '', h.command) });
    return out;
}

// A row that is the `file::matcher::args` string holds no `file`, `matcher` or `args` of its own.
export const specParts = (row: HookSpecRow): HookSpecParts => (typeof row === 'string' ? {} : row);

// The wirings a RELEASE writes, from its catalog specs (`file::matcher::args`) - the identity set an
// earlier run's wiring is checked against.
export function releaseWirings(specs: HookSpecRow[] | null | undefined): Set<string>
{
    return new Set((specs || []).map((row) =>
    {
        const parts = specParts(row);
        const [file = '', matcher = '', args = ''] = String(parts.file ?? row).split('::');
        const m = parts.matcher ?? matcher;
        const { command } = hookCommand(parts.file ?? file, parts.args ?? args);
        if (!m.startsWith('@')) return wiringId('PreToolUse', m, command);
        const [event = '', eventMatcher = ''] = m.slice(1).split(':');
        return wiringId(event, eventMatcher, command);
    }));
}

// Remove the wirings whose identity is in `ids`, emptied entries and events with them.
export function unwireIds(data: Settings, ids: Set<string>): { event: string, hook: string }[]
{
    const gone: { event: string, hook: string }[] = [];
    if (!ids.size || !isPlainObject(data.hooks)) return gone;
    for (const [event, entries] of Object.entries(data.hooks))
    {
        if (!Array.isArray(entries)) continue;
        const had = gone.length;
        for (const entry of [...entries])
        {
            const list = entry && Array.isArray(entry.hooks) ? entry.hooks : [];
            const was = list.length;
            for (const h of [...list])
                if (h && typeof h.command === 'string' && fileOf(h.command) && ids.has(wiringId(event, entry.matcher || '', h.command)))   // a copied hook only
                { list.splice(list.indexOf(h), 1); gone.push({ event, hook: fileOf(h.command) || h.command }); }
            if (was && !list.length) entries.splice(entries.indexOf(entry), 1);
        }
        if (gone.length > had && !entries.length) delete data.hooks[event];
    }
    if (gone.length && !Object.keys(data.hooks).length) delete data.hooks;
    return gone;
}

// The key a rename carried THIS key's value from this run, or null - ownership travels with the value.
function renamedFrom(key: string, value: unknown, before: Env, migrations: Migrations): string | null
{
    if (key in before) return null;
    const olds = (migrations.renames || []).filter(([, n]) => n === key).map(([o]) => o);
    return olds.find((old) => old in before && before[old] === value) || null;
}

// The env half, for one file: the drop, then the managed map. `release` is every key the catalog ships;
// `seedsOf(key)` what the stack ever seeded it with (the fallback's evidence); `written` the keys this
// run overwrites by contract, with the value it wrote.
export function ledgerEnv({ name, env, before, prior, release, seedsOf, written, kept = [], migrations, log, labelOf = () => name }: { name: string, env: Env, before: Env, prior: Rows | null, release: Set<string>, seedsOf: (key: string) => string[], written: Env, kept?: string[], migrations: Migrations, log: Log, labelOf?: (key: string) => string }): { managed: Rows, changed: boolean }
{
    let changed = false;
    if (prior)
        for (const [key, hash] of Object.entries(prior))
        {
            // a stack key only: the stamp is project text; `kept` - a retired key this run decided to leave (a docs clash)
            if (!isStackKey(key) || !Object.hasOwn(env, key) || release.has(key) || kept.includes(key)) continue;
            if (valueHash(env[key]) === hash)
            { delete env[key]; changed = true; log(`  ${name} env: ${key} removed - the stack wrote it and this release no longer does`); }
            else log(`  ${name} env: ${key} kept - changed since the stack wrote it, so it is yours (${String(env[key]).length} chars)`);
        }
    const managed: Rows = {};
    for (const key of Object.keys(env).filter(isStackKey))
    {
        // A retired key the docs step kept (a clash, a hand-set root) carries its ledger row as recorded: no claim, no
        // ownership line - the docs step said why it stays, and the row still tells the next run whether the stack wrote it.
        if (kept.includes(key))
        {
            const row = prior && Object.hasOwn(prior, key) ? prior[key] : undefined;
            if (row !== undefined) managed[key] = row;
            continue;
        }
        const v = env[key];
        const hash = valueHash(v);
        const from = renamedFrom(key, v, before, migrations);
        if (Object.hasOwn(written, key) && written[key] === v) { managed[key] = hash; continue; }
        if (!from && (!Object.hasOwn(before, key) || before[key] !== v)) { managed[key] = hash; continue; }
        const was = from || key;
        if (!prior) { if (seedsOf(key).includes(String(v))) managed[key] = hash; continue; }
        if (prior[was] === hash) managed[key] = hash;
        else if (Object.hasOwn(prior, was)) log(`  ${labelOf(key)} env: ${key} changed since the stack wrote it - yours from here on, kept (${String(v).length} chars)`);
    }
    return { managed, changed };
}
