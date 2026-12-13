// The csv helpers shared by the env pass and the off-list merge: an entry's key and a keyed add.
export const csvEntryKey = (entry: string): string => { const at = entry.indexOf(':'); const hook = (at > 0 ? entry.slice(0, at) : entry).trim().toLowerCase().replace(/\.js$/, ''); return at > 0 ? `${hook}:${entry.slice(at + 1).trim().toLowerCase()}` : hook; };
export function addCsvEntry(csv: unknown, entry: string): unknown
{
    const items = String(csv || '').split(',').map((x) => x.trim()).filter(Boolean);
    if (items.some((x) => csvEntryKey(x) === csvEntryKey(entry))) return csv;
    return [...items, entry].join(',');
}
