// THE CONVERSION PLAN, pure (spec 2026-12-21-variables-json-design.md, 'The update step', steps 3, 7, 8 and the backup name): what a
// 3.28.0 dotenv variables file becomes as env-keyed updates for the writer, how the read-back is checked against it, how its comment lines
// are counted and what the backup is called. No file is read or written here; variables-convert-step.mts holds the effects.
import path from 'node:path';
import { COMMENT_LINE, LIST_KEYS, splitList } from '../../stack/hooks/layout.mts';

// The backup's name; a taken name gets `.1`, `.2`, ... after it, and a backup is never overwritten.
const BACKUP = '.variables.bak';

// The env-keyed updates that become variables.json, and the one expected state the read-back is checked against. `renames` is OLD_KEYS
// (new key -> old spelling). Where the new key has no value in the same file (an empty one reads as none, as the loader reads it),
// the old spelling's value goes under the new key and the old spelling is dropped; where the new key holds a value, it keeps it and the
// old spelling stays as written, an unknown key, so nothing is lost. Every other key is kept as written. The later line for a key
// already won in the reader (a dotenv value is one per key).
export function buildJson(values: Record<string, string>, renames: Readonly<Record<string, string>>): Record<string, string>
{
    const oldOf = new Map(Object.entries(renames).map(([next, old]) => [old, next]));
    const out: Record<string, string> = {};
    const has = (key: string): boolean => Object.hasOwn(values, key) && values[key] !== '';
    for (const [key, value] of Object.entries(values))
    {
        const next = oldOf.get(key);
        if (next === undefined) { out[key] = value; continue; }
        if (has(next)) { out[key] = value; continue; } // the new key wins; the old spelling stays as written
        out[next] = value; // the old spelling moves under its new key and is dropped
    }
    return out;
}

// The first key whose read-back differs from `expected` (buildJson's answer, never the raw dotenv), else null. A scalar's text must
// equal the expected text; a list key's items must equal the expected items; a key absent from the read-back is a mismatch.
export function mismatch(expected: Record<string, string>, back: Record<string, string>): string | null
{
    for (const [key, value] of Object.entries(expected))
    {
        if (!Object.hasOwn(back, key)) return key;
        const same = LIST_KEYS.includes(key)
            ? JSON.stringify(splitList(back[key])) === JSON.stringify(splitList(value))
            : back[key] === value;
        if (!same) return key;
    }
    return null;
}

// The comment lines of a dotenv text - the ones the JSON cannot hold and the backup keeps. Blank lines do not count.
export const commentCount = (text: string): number =>
    text.split(/\r?\n/).filter((line) => line.trim() !== '' && COMMENT_LINE.test(line)).length;

// The backup's path in `dataDir`: the first of `.variables.bak`, `.variables.bak.1`, `.variables.bak.2`, ... that does not exist.
export function bakPath(dataDir: string, exists: (p: string) => boolean): string
{
    let candidate = path.join(dataDir, BACKUP);
    for (let i = 1; exists(candidate); i++) candidate = path.join(dataDir, `${BACKUP}.${i}`);
    return candidate;
}
