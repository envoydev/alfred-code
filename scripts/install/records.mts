// One reader for what the stack recorded for a skill or a seat copy. The record lives on two stamp
// lines - the `library-*` hash a library copy wrote, and the `managed-files` row (`skills/<n>`,
// `agents/<n>.md`) the plugin route's ledger keeps - and every caller asks through this view.
import path from 'node:path';
import * as stampLayer from './stamp-command.mts';
import * as libraryLayer from './library.mts';
import { RECORD_KIND, VIEW_MAP, LEDGER_ROW } from './records-constants.mts';
import * as linksLayer from './links.mts';

const { readLibrary } = stampLayer;
const { hashItem } = libraryLayer;
const { agentAt } = linksLayer;

type Hashes = Record<string, string>;
type RecordedHash = string | null | undefined;
type RecordKindName = keyof typeof LEDGER_ROW;
export interface RecordView { skills: Hashes; agents: Hashes; rules: Hashes; ledgerHeld: boolean }
interface Ledger { files?: unknown }

// The library lines win; a ledger row fills only an item they lack. `ledger` is `stamp.readLedger`'s
// result (or null): `files` is null when the stamp has no managed-files line, which holds nothing.
export function recordView(stampFile: string | null | undefined, ledger?: Ledger | null): RecordView
{
    const library = stampFile ? readLibrary(stampFile) : null;
    const view: RecordView = { skills: { ...(library?.skills || {}) }, agents: { ...(library?.agents || {}) }, rules: { ...(library?.rules || {}) }, ledgerHeld: false };
    const files = ledger?.files;
    if (!files || typeof files !== 'object') return view;
    view.ledgerHeld = true;
    for (const kind of Object.values(RECORD_KIND))
    {
        const { prefix, suffix } = LEDGER_ROW[kind];
        const into = view[VIEW_MAP[kind]];
        for (const [row, hash] of Object.entries(files as Hashes))
        {
            if (!row.startsWith(prefix) || !row.endsWith(suffix)) continue;
            const name = row.slice(prefix.length, row.length - suffix.length);
            if (name && !name.includes('/') && !Object.hasOwn(into, name)) into[name] = hash;
        }
    }
    return view;
}

export function recordOf(view: RecordView | null | undefined, kind: RecordKindName, name: string): RecordedHash
{
    const map = view?.[VIEW_MAP[kind]];
    return map && Object.hasOwn(map, name) ? map[name] : null;
}

// True only with a record to compare and a file to hash: a copy nothing recorded is never 'edited'.
export function editedSince(view: RecordView | null | undefined, kind: RecordKindName, name: string, file: string): boolean
{
    const record = recordOf(view, kind, name);
    if (!record) return false;
    let now: string | null;
    try { now = hashItem(file); }
    catch { return false; }
    return now !== null && now !== record;
}

// The carry invariant: a skill or seat the records hold, on disk at another hash, that this run did not rewrite
// keeps the hash recorded for it, so an edited copy's record survives a run that leaves the copy alone.
// `rewritten` is the set of ledger rows the run wrote itself; `dirOf` maps a kind to the folder its copies sit in.
export function carriedRows(view: RecordView | null | undefined, dirOf: Record<RecordKindName, string>, rewritten: Set<string>): Record<string, RecordedHash>
{
    const out: Record<string, RecordedHash> = {};
    for (const kind of Object.values(RECORD_KIND))
    {
        const { prefix, suffix } = LEDGER_ROW[kind];
        for (const name of Object.keys(view?.[VIEW_MAP[kind]] || {}))
        {
            const row = `${prefix}${name}${suffix}`;
            if (rewritten.has(row) || !editedSince(view, kind, name, (kind === RECORD_KIND.agent ? agentAt(dirOf[kind], name) : path.join(dirOf[kind], `${name}${suffix}`)))) continue;
            out[row] = recordOf(view, kind, name);
        }
    }
    return out;
}
