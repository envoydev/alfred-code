// The `new:` lines of the full read: the added items classified by derive-state's classifyNew against THIS install.
import path from 'node:path';
import { hookDisabled } from '../../stack/hooks/hook-prelude.mts';
import { classifyNew, splitPick } from '../derive-state-command.mts';
import { isCore, rowOn } from '../install/brand.mts';
import * as stampLib from '../install/stamp-command.mts';
import { NO_NEW_ITEMS } from './constants.mts';
import { hasOldCopy, hasStackHooks, libraryCopies, parentHeld, readJson, readListing, shippedHooks } from './effects.mts';
import { addedItems, newItemLine } from './new-items.mts';
import type { Always, NewItemInput, Renamed } from './types.mts';

// M8 (Task 22 fix round 1): the stamp's picks by kind, bare names - null when it records none, so a
// renamed item is never judged declined on a stamp that could not say.
function pickedByKind(stampFile: string)
{
    const picks = stampLib.readPicked(stampFile);
    const names = (list: string[]) => new Set(list.map((entry) => splitPick(entry).name));
    return picks && { skill: names(picks.skills), agent: names(picks.agents) };
}

export function newItemLines({ root, claudeDir, snapshot, settings, stampFile, compareLines, routes }: NewItemInput): string[]
{
    // Only what this release actually ships, BEFORE the listing is read: a path that names no item
    // (an engine, a README) must not cost a `claude plugin list` call.
    const manifest = readJson<{ renamed?: Renamed }>(path.join(snapshot, 'meta', 'stack-manifest.json'));
    const found = addedItems(compareLines, manifest?.renamed || {}, (category, name) => hasOldCopy(claudeDir, category, name));
    const shipped = new Set(classifyNew({ added: found, routes: {} }).map((row) => `${row.category} ${row.name}`));
    const added = found.filter((item) => shipped.has(`${item.category} ${item.name}`));
    if (!added.length) return NO_NEW_ITEMS;
    const listing = readListing(root);
    const own = settings && typeof settings === 'object' ? settings : {};
    const env = own.env && typeof own.env === 'object' ? own.env : {};
    // The walk's None held across a release: every hook the LAST release shipped is switched off.
    const hooksOff = String(env.ALFRED_CODE_HOOKS_OFF || '');
    const shippedBefore = shippedHooks(stampFile);
    // The installer holds None only while the core that carries the hooks is enabled (it enables the
    // core regardless, and writes no hook none without it) - so the verdict holds it only then too.
    // Listed is enabled for the core: it is locked on, and the listing's flag can read false while
    // it runs (brand.mts rowOn, docs/plugin-cli-evidence.md S22).
    const coreOn = Boolean(listing?.some((row) => isCore(row.name) && rowOn(row)));
    const noneBefore = coreOn && shippedBefore.length > 0 && shippedBefore.every((hook) => hookDisabled(hook, { ALFRED_CODE_HOOKS_OFF: hooksOff }));
    const rows = classifyNew({
        added, noneBefore,
        plugins: listing && listing.filter(rowOn).map((row) => row.name),
        parked: listing ? listing.filter((row) => !rowOn(row)).map((row) => row.name) : [],
        deny: own.permissions && Array.isArray(own.permissions.deny) ? own.permissions.deny : [],
        hooksOff,
        routes,
        // The snapshot's always set; a snapshot without one leaves the derivation its own source's.
        always: readJson<{ always?: Always }>(path.join(snapshot, 'meta', 'recommendations.json'))?.always || undefined,
        hasHooks: hasStackHooks(claudeDir),
        copied: libraryCopies(claudeDir),
        picked: pickedByKind(stampFile),
    });
    if (!rows.length) return NO_NEW_ITEMS;
    const fromParent = rows.some((row) => row.verdict === 'offer') ? parentHeld(root, snapshot) : new Set<string>();
    return rows.map((row) => newItemLine(row, row.verdict === 'offer' && fromParent.has(`${row.category} ${row.name}`)));
}
