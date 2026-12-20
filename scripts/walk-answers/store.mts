// The one file of walk-answers that touches the outside world (scripts/walk-answers/): the record under the data root,
// and the clock.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { dataRoot } from '../../stack/hooks/layout.mts';
import { DAY_RE, SHA, STORE_PARTS } from './constants.mts';
import { rowText } from './check.mts';
import type { Env, WalkAnswers } from './types.mts';

export const emptyAnswers = (): WalkAnswers => ({ stacks: null, leftRows: [], runHere: [] });

// The record's file: `<root>/<data root>/state/walk-answers.json`. An absolute ALFRED_CODE_DATA_PATH is kept (the hooks'
// reading), anything else is `.alfred` under the project root.
export const storeFile = (root: string, env: Env = process.env): string => path.resolve(root, dataRoot(env), ...STORE_PARTS);

const isStrings = (value: unknown): value is string[] => Array.isArray(value) && value.every((entry) => typeof entry === 'string');

// The record as the file holds it. A missing file, garbage and a field of the wrong shape read as empty.
export function readAnswers(root: string, env: Env = process.env): WalkAnswers
{
    const out = emptyAnswers();
    let data: unknown;
    try { data = JSON.parse(fs.readFileSync(storeFile(root, env), 'utf8')); }
    catch { return out; }
    if (typeof data !== 'object' || data === null) return out;
    const record = data as Record<string, unknown>;
    const stacks = record.stacks as { set?: unknown, at?: unknown } | null | undefined;
    if (stacks && isStrings(stacks.set) && typeof stacks.at === 'string' && DAY_RE.test(stacks.at)) out.stacks = { set: stacks.set, at: stacks.at };
    if (isStrings(record.leftRows)) out.leftRows = record.leftRows;
    if (isStrings(record.runHere)) out.runHere = record.runHere;
    return out;
}

// Writes the whole record: a temp file in the same folder, then a rename, so no reader sees half a file.
export function writeAnswers(root: string, answers: WalkAnswers, env: Env = process.env): void
{
    const file = storeFile(root, env);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const temp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(temp, `${JSON.stringify(answers, null, 2)}\n`);
    fs.renameSync(temp, file);
}

// The key of one check row (`<file>:<line> <kind>: ...`): the sha1 of `<file> <rest>`, so a moved line is the same row
// and a changed text is another. A line that is no row hashes whole.
export function rowKey(row: string): string
{
    return createHash(SHA).update(rowText(row) ?? row).digest('hex');
}

// Today as the record dates it: the local calendar day, `YYYY-MM-DD`.
export function today(): string
{
    const now = new Date();
    const pad = (n: number): string => String(n).padStart(2, '0');
    return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

// A file's text, or null when it cannot be read.
export function readText(file: string): string | null
{
    try { return fs.readFileSync(file, 'utf8'); }
    catch { return null; }
}
