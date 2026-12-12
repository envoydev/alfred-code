// Which ALFRED_CODE_HOOKS_OFF names the user typed and which the stack derived. Pure: the caller reads the files and writes the result.
import { addCsvEntry, csvEntryKey } from './settings-env.mts';
import { KEPT_NO_STAMP_LINE, guardBackLine, sharedOffLine } from './hooks-off-constants.mts';
import type { FileState, LedgerKind, MergeInput, MergeResult } from './hooks-off-types.mts';

interface Side { user: string[]; kept: string[] }

const splitEntries = (value: unknown): string[] => (typeof value === 'string' ? value.split(',').map((entry) => entry.trim()).filter(Boolean) : []);

function uniqueByKey(entries: readonly string[]): string[]
{
    const seen = new Set<string>();
    return entries.filter((entry) => { const key = csvEntryKey(entry); if (seen.has(key)) return false; seen.add(key); return true; });
}

const entriesOf = (value: unknown, renamedHooks: Readonly<Record<string, string>>): string[] =>
    uniqueByKey(splitEntries(value).map((entry) => { const key = csvEntryKey(entry); return Object.hasOwn(renamedHooks, key) ? (renamedHooks[key] ?? entry) : entry; }));

const isWhole = (entry: string): boolean => !entry.includes(':');
const hookOf = (entry: string): string => csvEntryKey(entry).split(':')[0] ?? '';
const keySet = (entries: readonly string[]): Set<string> => new Set(entries.map(csvEntryKey));
const sameKeys = (left: readonly string[], right: readonly string[]): boolean => { const keys = keySet(right); return left.length === right.length && left.every((entry) => keys.has(csvEntryKey(entry))); };

// `ledger` is the row that reads this file: settings.json is the shared file the stack never writes, so it always reads as a stamp's.
function userSide(file: FileState, input: MergeInput, ledger: LedgerKind): Side
{
    const values = entriesOf(file.stored, input.renamedHooks);
    if (typeof file.byStack === 'string')
    {
        const record = keySet(entriesOf(file.byStack, input.renamedHooks));
        return { user: values.filter((entry) => !record.has(csvEntryKey(entry))), kept: [] };
    }
    if (values.length === 0) return { user: [], kept: [] };
    if (ledger === 'stamp') return { user: file.ledgerHash !== null && file.storedHash === file.ledgerHash ? [] : values, kept: [] };
    // 'none' and 'missing' (no install record): the value is the user's less the protective guards, which never stay off without a record.
    const dropped = values.filter((entry) => input.protective.has(hookOf(entry)));
    const lead = ledger === 'none' ? [KEPT_NO_STAMP_LINE] : [];
    return { user: values.filter((entry) => !input.protective.has(hookOf(entry))), kept: [...lead, ...dropped.map(guardBackLine)] };
}

export function mergeHooksOff(input: MergeInput): MergeResult
{
    const { local, beneath } = input;
    if (local.stored !== undefined && typeof local.stored !== 'string') return { write: null, remove: false, kept: [] };
    const localSide = userSide(local, input, input.ledger);
    const beneathSide = userSide(beneath, input, 'stamp');
    const wired = keySet(input.wired);
    const added = keySet(input.added);
    const isWired = (entry: string): boolean => isWhole(entry) && wired.has(csvEntryKey(entry));
    const isAdded = (entry: string): boolean => isWhole(entry) && added.has(csvEntryKey(entry));
    const localKept = localSide.user.filter((entry) => !(input.walkAnswer ? isWired(entry) : isAdded(entry)));
    const localValues = entriesOf(local.stored, input.renamedHooks);
    const localIsStacks = local.stored === undefined || typeof local.byStack === 'string' || (local.ledgerHash !== null && local.storedHash === local.ledgerHash);
    // A local value the user typed empty is their shadow over settings.json: it stays, and settings.json's names are not copied in.
    // With no install record it is not: the record this run writes would make it the stack's on the next run, and the shadow would flip.
    const shadow = typeof local.stored === 'string' && localValues.length === 0 && !localIsStacks && input.ledger !== 'missing';
    const sharedLines = shadow ? [] : beneathSide.user.filter((entry) => (input.walkAnswer ? isWired(entry) : isAdded(entry))).map(sharedOffLine);
    const kept = [...new Set([...localSide.kept, ...beneathSide.kept, ...sharedLines])];

    const typed = uniqueByKey(shadow ? localKept : [...localKept, ...beneathSide.user]);
    const folded = [...input.derived, ...typed].reduce<string>((csv, entry) => String(addCsvEntry(csv, entry)), '');
    const list = folded.split(',').filter(Boolean);

    const beneathValues = entriesOf(beneath.stored, input.renamedHooks);
    const remove = input.derived.length === 0 && localKept.length === 0 && typeof beneath.stored === 'string'
        && sameKeys(list, beneathSide.user) && sameKeys(beneathSide.user, beneathValues) && localIsStacks;
    if (remove) return { write: null, remove: true, kept };

    const localTyped = keySet(localKept);
    const byStack = list.length === 0 ? null : list.filter((entry) => !localTyped.has(csvEntryKey(entry))).join(',');
    return { write: { value: list.join(','), byStack }, remove: false, kept };
}

// The entries a file's value holds that its record does not: what an uninstall leaves as the user's. Null where either is no string.
export function typedEntries(file: { stored: unknown; byStack: unknown }): string[] | null
{
    if (typeof file.stored !== 'string' || typeof file.byStack !== 'string') return null;
    const record = keySet(splitEntries(file.byStack));
    return uniqueByKey(splitEntries(file.stored)).filter((entry) => !record.has(csvEntryKey(entry)));
}

// An off-list value without the protective guards' names, whole or `<guard>:<part>`; the other entries stay as written.
export function withoutProtective(value: string, protective: ReadonlySet<string>): string
{
    return value.split(',').filter((entry) => !protective.has(hookOf(entry.trim()))).join(',');
}
