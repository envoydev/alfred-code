// The deny list and the hook wirings of one write: what the stack adds and takes back, and the ledger rows it leaves.
import { stackSeat } from '../derive-state-command.mts';
import type { SettingsWriteContext } from './settings-write-context.mts';
import { removeSeatDenies } from './settings-deny.mts';
import { unwireIds, wiringsOf } from './settings-ledger.mts';
import type { DenyRow, HookRow } from './stamp-command.mts';
import { isPlainObject } from '../core/values.mts';

// The deny entries the file holds before the run.
export const denyHeld = ({ data }: SettingsWriteContext): string[] => (isPlainObject(data.permissions) && Array.isArray(data.permissions.deny) ? [...data.permissions.deny] : []);

// permissions.deny: union-merge the secret-file Read blocks, preserving any the project set. A `permissions` that is
// not an object, or a `deny` that is not a list, is the user's (R070, final review I2 - it threw, or a null was
// replaced): named, left as it is, and no deny pass below touches this file; its ledger rows stand as recorded.
export function denyPass(ctx: SettingsWriteContext, retiredDeny: string[]): string[] | null
{
    const { data, label } = ctx;
    const permsNotObject = Object.hasOwn(data, 'permissions') && !isPlainObject(data.permissions);
    if (permsNotObject || (isPlainObject(data.permissions) && Object.hasOwn(data.permissions, 'deny') && !Array.isArray(data.permissions.deny)))
    {
        ctx.note(`${label}: ${permsNotObject ? 'permissions is not an object' : 'permissions.deny is not a list'} - left as it is; no deny entry is written to it this run`);
        return null;
    }
    const deny = ((data.permissions ??= {}).deny ??= []);
    for (const rule of ctx.denySpecs) if (!deny.includes(rule)) { deny.push(rule); ctx.changed = true; }
    // Entries this stack once wrote and no longer does: drop exactly those strings, so an update
    // clears what an older install seeded. A project's own entry is never touched.
    for (const rule of [...deny]) if (retiredDeny.includes(rule))
    { deny.splice(deny.indexOf(rule), 1); ctx.changed = true; ctx.log(`  ${label}: dropped retired deny entry ${rule}`); }
    // No seat is denied: every seat is a project copy, and an unpicked one has none. The `Agent(alfred-code:<seat>)` rows an
    // older install wrote - for a seat this release ships, retired or renamed (`seatNames`) - go, ledgered or not; a row naming
    // any other seat, and every other permission row, is the user's and stays.
    if (removeSeatDenies(data.permissions, ctx.seatRows, label, ctx.log, { report: ctx.report })) ctx.changed = true;
    return deny;
}

// The deny half of the ledger pass. Only an entry some release shipped goes: the stamp is project text, never a deny rule of the user's.
// An entry already there is the stack's only when the ledger recorded it IN THIS FILE: the same string
// recorded for the other file (a local-scope install's own, before a move) never claims the team's
// copy (review finding 1). With no ledger a secret-file deny is never claimed - it may be the team's,
// and a leftover after uninstall is harmless where a removed one is not (finding 6); the stack writes no seat row now.
export function ledgerDeny(ctx: SettingsWriteContext, deny: string[] | null, before: string[]): DenyRow[]
{
    const { label } = ctx;
    const prior = ctx.prior && ctx.prior.deny ? ctx.prior.deny.filter((d) => d.file === label) : null;
    if (!deny) return prior || [];
    const ours = (entry: string): boolean => ctx.denySpecs.includes(entry) || Boolean(stackSeat(entry));
    for (const { entry } of (prior || []).filter((d) => !ours(d.entry) && deny.includes(d.entry) && (ctx.ledger.shippedDeny || []).includes(d.entry)))
    {
        deny.splice(deny.indexOf(entry), 1);
        ctx.changed = true;
        ctx.log(`  ${label}: deny ${entry} removed - the stack wrote it and this release no longer does`);
    }
    return deny.filter((entry) => !before.includes(entry) || (prior || []).some((d) => d.entry === entry)).map((entry) => ({ file: label, entry }));
}

// The hook half: a wiring the ledger lists for this file and the release no longer writes goes, and what the stack wired here is listed.
export function ledgerHooks(ctx: SettingsWriteContext, before: Set<string>): HookRow[]
{
    const { label, releaseIds } = ctx;
    const prior = ctx.prior && ctx.prior.hooks ? ctx.prior.hooks : null;
    const gone = unwireIds(ctx.data, new Set((prior || []).filter((h) => h.file === label && !releaseIds.has(h.id)).map((h) => h.id)));
    for (const g of gone) ctx.log(`  ${label}: hook wiring ${g.hook} (${g.event}) removed - the stack wired it and this release no longer does`);
    if (gone.length) ctx.changed = true;
    return wiringsOf(ctx.data.hooks).filter((w) => w.hook && (!before.has(w.id) || (prior ? prior.some((h) => h.id === w.id) : releaseIds.has(w.id))))
        .map((w) => ({ file: label, hook: w.hook, id: w.id }));
}
