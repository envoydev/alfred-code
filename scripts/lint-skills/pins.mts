// Check 71: the realpath pins - the counter, the table builder and the check that holds each file to its pin.
import { REALPATH_PINS } from './constants.mts';
import { REALPATH_TEST_FILE } from './constants-patterns.mts';
import type { TextFile } from './types.mts';

export function nonNativeRealpathCalls(text: unknown): number
{
    return (String(text).match(/(?<![\w$])realpathSync\s*\(/g) || []).length;
}

export function realpathPinsFor(files: TextFile[]): Record<string, number>
{
    const pins: Record<string, number> = {};
    for (const { file, text } of [...files].sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0)))
    {
        if (!REALPATH_TEST_FILE.test(file)) continue;
        const n = nonNativeRealpathCalls(text);
        if (n > 0) pins[file] = n;
    }
    return pins;
}

export function lintRealpathPins(files: TextFile[], pins: Record<string, number> = REALPATH_PINS): string[]
{
    const out: string[] = [];
    const seen = new Set<string>();
    for (const { file, text } of files)
    {
        if (!REALPATH_TEST_FILE.test(file)) continue;
        seen.add(file);
        const n = nonNativeRealpathCalls(text);
        const pin = pins[file] || 0;
        if (n > pin)
        {
            const lines = String(text).split('\n');
            let last = 0;
            lines.forEach((l, i) => { if (nonNativeRealpathCalls(l) > 0) last = i + 1; });
            out.push(`${file}:${last} holds ${n} non-native realpath calls, its pin is ${pin} - compare paths with samePath from scripts/test-paths.mts (check 71)`);
        }
        else if (n < pin) out.push(`${file} holds ${n} non-native realpath calls - lower its pin from ${pin} to ${n} in REALPATH_PINS (check 71)`);
    }
    for (const [file, pin] of Object.entries(pins))
        if (!seen.has(file) && pin > 0) out.push(`${file} holds 0 non-native realpath calls - lower its pin from ${pin} to 0 in REALPATH_PINS (check 71)`);
    return out;
}
