// What a write takes from the shared settings.json: the old skillOverrides keys a local-scope run sets under their new name in its own
// file, and the stack's own stale rows, which leave the shared file.
import fs from 'node:fs';
import path from 'node:path';
import { formatOf, stringifyLike } from './json-file.mts';
import type { SettingsWriteContext } from './settings-write-context.mts';
import { removeSeatDenies } from './settings-deny.mts';
import { renameEnv, respellHooksOff, retireAndReseed } from './settings-env.mts';
import { putFile, readSettings } from './settings-files.mts';
import { wireHooks } from './settings-hooks.mts';
import { unwireIds } from './settings-ledger.mts';
import { mergedOverride, nameSkillRows, noPartSwitch, partsWord, plainSpelling, rekeyOverrides } from './settings-overrides.mts';
import type { WriteOptions } from './settings-types.mts';
import { approvals } from './settings-write-steps.mts';
import { isPlainObject, shownValue } from '../core/values.mts';

// C3 (R133 b): at local scope settings.json is never written, so an old key there cannot be re-keyed;
// its value is set under the new name in THIS file - the deny half's shape - and the entry is named.
export function carryInheritedOverrides(ctx: SettingsWriteContext, inheritedOverrides: WriteOptions['inheritedOverrides']): void
{
    if (!isPlainObject(inheritedOverrides)) return;
    const { renamed, onDisk } = ctx;
    // A part's old name (spec 5.2: a topic row) takes the same both-hold test over the old keys settings.json holds,
    // all at once, before any older plain spelling of the merged skill - the order the project-scope pass keeps.
    const topics = (renamed && renamed.topics) || {};
    const entries = Object.entries((renamed && renamed.skills) || {});
    const said = new Set();
    for (const [from, to] of [...entries.filter(([old]) => Object.hasOwn(topics, old)), ...entries.filter(([old]) => !Object.hasOwn(topics, old))])
    {
        const part = Object.hasOwn(topics, from);
        if (!Object.hasOwn(inheritedOverrides, from) || Object.hasOwn(inheritedOverrides, to) || (part && said.has(to))) continue;
        const mine = isPlainObject(ctx.data.skillOverrides) ? ctx.data.skillOverrides : null;
        // No key for the project's own skill: the shared file is not this run's to clean, so nothing more is said.
        if ((mine && Object.hasOwn(mine, to)) || onDisk?.own(to) || onDisk?.had?.(to)) continue;
        if (ctx.data.skillOverrides !== undefined && !mine) break;
        const m = part ? mergedOverride(inheritedOverrides, to, renamed) : { carry: true, value: inheritedOverrides[from], olds: [from] };
        if (part) said.add(to);
        if (!m.carry)
        {
            const never = noPartSwitch(to, renamed);
            // an older plain spelling settings.json holds is set below, in this file, by the same loop
            const spelling = plainSpelling(inheritedOverrides, to, renamed);
            const takes = spelling && `${to} takes ${shownValue(inheritedOverrides[spelling])} from ${spelling} in ${ctx.label}`;
            for (const old of m.olds)
                ctx.log(never
                    ? `  !! ${ctx.label}: settings.json still names skillOverrides ${old} (${shownValue(inheritedOverrides[old])}) - it has no key after the merge, ${to} has no per-part switch; ${takes || `nothing set in ${ctx.label}`}`
                    : `  ${ctx.label}: settings.json still names skillOverrides ${old} (${shownValue(inheritedOverrides[old])}) - not carried, ${to} holds ${partsWord(to, renamed)} parts; ${takes || `nothing set in ${ctx.label} - a project-scope update applies the rule there`}`);
            continue;
        }
        (ctx.data.skillOverrides ??= {})[to] = m.value;
        ctx.changed = true;
        for (const old of m.olds)
            ctx.log(`  ${ctx.label}: settings.json still names skillOverrides ${old} - set as ${to} in ${ctx.label}; a local-scope run never writes settings.json, a project-scope update re-keys it`);
    }
}

// The run writes settings.local.json, but the stack's OWN stale rows may sit in the shared settings.json an older install
// wrote: its hook wiring (a hook file this route no longer copies, run on every call), its 1.x env keys and a renamed
// skill's skillOverrides key (Ruling 14). Those go or are re-keyed - by file name and by key, never a hook or key the
// user wrote. Nothing is added to the shared file; one that cannot be read or written is left as it is, named, and the next run
// tries again: a removal is said and reported only once the file holds it.
export function leaveSharedFile(run: SettingsWriteContext, { sharedFile, inheritedOverrides, retiredHooks, docsPath, keepOwn }: { sharedFile: string, inheritedOverrides: WriteOptions['inheritedOverrides'], retiredHooks: string[], docsPath: WriteOptions['docsPath'], keepOwn: boolean }): void
{
    const lines: string[] = [];
    const removals: [string, unknown][] = [];
    const ctx: SettingsWriteContext = { ...run, log: (line) => { lines.push(line); }, report: run.report && { remove: (kind, key) => { removals.push([kind, key]); } } };
    const { renamed, onDisk } = ctx;
    let shared;
    let sharedText;
    try { ({ data: shared, text: sharedText } = readSettings(sharedFile)); }
    catch (err) { ctx.note(`${(err as Error).message} - its stale stack rows are not removed this run`); return; }
    const sharedName = path.basename(sharedFile);
    const before = JSON.stringify(shared);
    wireHooks(shared, [], retiredHooks);
    const priorShared = ctx.prior && ctx.prior.hooks ? ctx.prior.hooks.filter((h) => h.file === sharedName) : [];
    for (const g of unwireIds(shared, new Set(priorShared.filter((h) => !ctx.releaseIds.has(h.id)).map((h) => h.id))))
        ctx.log(`  ${sharedName}: hook wiring ${g.hook} (${g.event}) removed - the stack wired it and this release no longer does`);
    if (isPlainObject(shared.env))
    {
        renameEnv(shared.env, ctx.migrations, ctx.log, sharedName);
        retireAndReseed(shared.env, ctx.migrations, ctx.log, sharedName);
        respellHooksOff(shared.env, (renamed && renamed.hooks) || {}, ctx.log, sharedName);
    }
    if (!inheritedOverrides) rekeyOverrides(shared, renamed, ctx.log, sharedName, onDisk);
    nameSkillRows(shared, renamed, ctx.log, sharedName, onDisk);
    // At project and user scope the team file was the stack's until this stage: the docs step's removal, a retired
    // server's approval and a seat's deny row still reach what an older install left there.
    if (keepOwn && docsPath && docsPath.remove && isPlainObject(shared.env) && Object.hasOwn(shared.env, 'ALFRED_CODE_DOCS_PATH'))
    {
        ctx.log(`  ${sharedName} env: ALFRED_CODE_DOCS_PATH '${shared.env.ALFRED_CODE_DOCS_PATH}' removed (${docsPath.why})`);
        delete shared.env.ALFRED_CODE_DOCS_PATH;
    }
    if (keepOwn) approvals(ctx, shared, sharedName);
    if (keepOwn && removeSeatDenies(shared.permissions, ctx.seatRows, sharedName, ctx.log, { tidy: true, report: ctx.report }) && isPlainObject(shared.permissions) && !Object.keys(shared.permissions).length) delete shared.permissions;
    if (JSON.stringify(shared) !== before)
    {
        try { putFile(sharedFile, stringifyLike(shared, formatOf(sharedText))); }
        catch (err) { ctx.note(`${sharedName}: the stack's stale rows could not be removed (${(err as Error).message}) - make the file writable; the next run tries again`); return; }
        ctx.log(`  ${sharedName}: the stack's stale rows removed (the stack writes ${ctx.label})`);
    }
    for (const line of lines) run.log(line);
    for (const [kind, key] of removals) run.report?.remove(kind, key);
}
