// THE CONVERSION PLAN, pure (spec 2026-12-21-variables-json-design.md, 'The update step', steps 3, 7, 8 and the backup name): what a
// 3.28.0 dotenv variables file becomes as env-keyed updates for the writer, how the read-back is checked against it, how its comment lines
// are counted and what the backup is called. No file is read or written here; variables-convert-step.mts holds the effects.
import path from 'node:path';
import { COMMENT_LINE, LIST_KEYS, VARIABLE_JSON_NAMES, splitList } from '../../stack/hooks/layout.mts';
import { rightKeyOf } from '../../stack/hooks/layout-variables-json.mts';
import { valueHash } from './stamp-ledger.mts';

// The backup's name, the one home of it; a taken name gets `.1`, `.2`, ... after it, and a backup is never overwritten.
export const BACKUP_NAME = '.variables.bak';

// The env-keyed updates that become variables.json, and the one expected state the read-back is checked against. `renames` is OLD_KEYS
// (new key -> old spelling). Each rename is decided from the whole file, never from line order, by 3.28.0's own read (`valueIn`): a new
// key with text keeps it, and the old spelling stays as written, an unknown key, so nothing is lost; else an old spelling with text
// moves under the new key (replacing an empty one) and is dropped. Where neither has text, both stay as written. Every other key is
// kept as written. The later line for a key already won in the reader (a dotenv value is one per key).
export function buildJson(values: Record<string, string>, renames: Readonly<Record<string, string>>): Record<string, string>
{
    const out: Record<string, string> = { ...values };
    const text = (key: string): string | undefined => (Object.hasOwn(values, key) && values[key] !== '' ? values[key] : undefined);
    for (const [next, old] of Object.entries(renames))
    {
        const moved = text(old);
        if (text(next) !== undefined || moved === undefined) continue;
        out[next] = moved;
        delete out[old];
    }
    return out;
}

// Whether a dotenv key cannot stand as it is in variables.json: a key that is no table key yet reads as one there - a JSON name (`History`),
// or an env name or JSON name that differs from the table only by case (`alfred_code_agents`). The conversion leaves such a file and names it.
export const collides = (key: string): boolean => !Object.hasOwn(VARIABLE_JSON_NAMES, key) && rightKeyOf(key) !== undefined;

// Whether two texts of one key say the same: a list key by its items, never by its spacing, any other key by its text.
const sameValue = (key: string, a: string | undefined, b: string): boolean =>
    (LIST_KEYS.includes(key) ? JSON.stringify(splitList(a)) === JSON.stringify(splitList(b)) : a === b);

// The first key whose read-back differs from `expected` (buildJson's answer, never the raw dotenv), else null. A scalar's text must
// equal the expected text; a list key's items must equal the expected items; a key absent from the read-back is a mismatch.
export function mismatch(expected: Record<string, string>, back: Record<string, string>): string | null
{
    for (const [key, value] of Object.entries(expected))
    {
        if (!Object.hasOwn(back, key) || !sameValue(key, back[key], value)) return key;
    }
    return null;
}

// THE MERGE PLAN (spec 'Both files present'): which keys of the old dotenv file left beside a variables.json move into it. `old` is the dotenv file's values
// AFTER buildJson's rename logic (3.28.0's own read, `valueIn`: a renamed key is read under its new spelling), never its raw dotenv keys, so
// `ALFRED_CODE_SCORER_ROUNDS=3` is the key `ALFRED_CODE_SCORING_ROUNDS`, and an equal value is not a change. `current` is variables.json's
// reading (env name -> text form). A key `current` lacks is moved in. A key whose value differs is kept (variables.json wins: the file
// the project reads) unless variables.json holds the stack's own seed - `valueHash(current[key])` is the ledger row - and then the old
// file's value is the user's edit and moves in. An equal key is neither; a list key is equal by its items, never by its spacing.
export function mergePlan(old: Record<string, string>, current: Record<string, string>, ledgerRows: Record<string, string>): { moveIn: Record<string, string>, kept: string[], equal: string[] }
{
    const moveIn: Record<string, string> = {};
    const kept: string[] = [];
    const equal: string[] = [];
    for (const [key, value] of Object.entries(old))
    {
        if (!Object.hasOwn(current, key)) { moveIn[key] = value; continue; }
        const there = current[key] as string;
        if (sameValue(key, there, value)) equal.push(key);
        else if (Object.hasOwn(ledgerRows, key) && ledgerRows[key] === valueHash(there)) moveIn[key] = value;
        else kept.push(key);
    }
    return { moveIn, kept, equal };
}

// The comment lines of a dotenv text - the ones the JSON cannot hold and the backup keeps. Blank lines do not count.
export const commentCount = (text: string): number =>
    text.split(/\r?\n/).filter((line) => line.trim() !== '' && COMMENT_LINE.test(line)).length;

// The backup's path in `dataDir`: the first of `.variables.bak`, `.variables.bak.1`, `.variables.bak.2`, ... that does not exist.
export function bakPath(dataDir: string, exists: (p: string) => boolean): string
{
    let candidate = path.join(dataDir, BACKUP_NAME);
    for (let i = 1; exists(candidate); i++) candidate = path.join(dataDir, `${BACKUP_NAME}.${i}`);
    return candidate;
}

// The ledger rows a conversion leaves under an old spelling, by the state of the held file: a `[next, old]` pair moves where the file holds
// `next` and not `old` (it was really renamed - a file that keeps both keeps the stack's row with the old one) and the rows hold `old` and not
// `next`. It reads state, never a run's result, so a run after a crash or a failed rename moves the rows too, and a second run finds nothing.
export function renamedRows(rows: Readonly<Record<string, string>>, held: Readonly<Record<string, string>>, renames: Readonly<Record<string, string>>): [string, string][]
{
    return Object.entries(renames).filter(([next, old]) => Object.hasOwn(held, next) && !Object.hasOwn(held, old) && Object.hasOwn(rows, old) && !Object.hasOwn(rows, next));
}
