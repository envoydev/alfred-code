// The preflight's flag reader and its JSON file reader.
import fs from 'node:fs';
import * as jsonFile from './install/json-file.mts';

const { parseJson } = jsonFile;

export function arg(name: string): string | undefined;
export function arg<F extends string | null>(name: string, fallback: F): string | F;
export function arg(name: string, fallback?: string | null): string | null | undefined
{
    const i = process.argv.indexOf(name);
    if (i < 0) return fallback;
    const value = process.argv[i + 1];
    if (value === undefined || value.startsWith('--'))
    {
        process.stderr.write(`update-preflight: ${name} takes a value\n`);
        process.exit(2);
    }
    return value;
}

export function readJson<T>(file: string): T | null
{
    try { return parseJson(fs.readFileSync(file, 'utf8')); }
    catch { return null; }
}
