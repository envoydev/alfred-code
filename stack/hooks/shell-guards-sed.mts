// shell-guards-sed.mts - the note on a `sed -i` whose `s///` has no address and whose pattern matches several lines of its file.
// A part of the dispatcher shell-guards-command.mts: it keeps no state and does no work at load.
import fs from 'node:fs';
import path from 'node:path';
import { SED_FILES_MAX, SED_FILE_MAX_BYTES } from './shell-guards-constants.mts';
import { pathWord } from './shell-guards-seat.mts';
import type { OwnCall, ShellWrites, Word } from './shell-guards-types.mts';

interface SedCall { scripts: string[]; files: string[]; isExtended: boolean }
// What one `sed` call names; null where a script file (`-f`) says what it does.
function sedCall(argv: string[]): SedCall | null
{
    const out: SedCall = { scripts: [], files: [], isExtended: false };
    const explicit = argv.some((a) => /^(?:-e|--expression(?:=[\s\S]*)?)$/.test(a));
    for (let k = 0; k < argv.length; k++)
    {
        const a = argv[k] ?? '';
        if (a === '-e' || a === '--expression') { out.scripts.push(argv[++k] || ''); continue; }
        if (a.startsWith('--expression=')) { out.scripts.push(a.slice('--expression='.length)); continue; }
        // BSD sed takes the backup suffix as the next word: '' or .bak
        if (a === '-i' && /^(?:\.[\w-]+)?$/.test(argv[k + 1] ?? '-')) { k++; continue; }
        if (/^(?:-f|--file(?:=[\s\S]*)?)$/.test(a)) return null;
        if (/^-[A-Za-z]*[Er]/.test(a)) out.isExtended = true;
        if (a.startsWith('-')) continue;
        if (!explicit && !out.scripts.length) out.scripts.push(a); else out.files.push(a);
    }
    return out;
}
// The pattern of an unaddressed `s///` as a RegExp; null for any other command, or a pattern that is none here.
function patternOf(command: string, isExtended: boolean): RegExp | null
{
    const [, , pattern, , flags = ''] = /^s(.)((?:(?!\1)[^\\]|\\.)*)\1((?:(?!\1)[^\\]|\\.)*)\1([gIi0-9]*)$/.exec(command) ?? [];
    if (!pattern) return null;
    const source = isExtended ? pattern : pattern.replace(/\\([(){}+?|])|([(){}+?|])/g, (_all: string, esc: string | undefined, lit: string | undefined) => (esc ? esc : `\\${lit}`));
    try { return new RegExp(source, /[Ii]/.test(flags) ? 'i' : ''); }
    catch { return null; }
}
// The numbers of a file's lines a pattern matches; none where the file cannot be read or is too large.
function linesMatched(file: string, pattern: RegExp): number[]
{
    try
    {
        if (fs.statSync(file).size > SED_FILE_MAX_BYTES) return [];
        return fs.readFileSync(file, 'utf8').split('\n').map((l, i) => (pattern.test(l) ? i + 1 : 0)).filter(Boolean);
    }
    catch { return []; }
}
function noteOf({ scripts, files, isExtended }: SedCall, folder: string): string | null
{
    for (const cmd of scripts.flatMap((script) => script.split(/[;\n]/)).map((x) => x.trim()))
    {
        const pattern = patternOf(cmd, isExtended);
        if (!pattern) continue;
        for (const f of files)
        {
            const lines = linesMatched(path.resolve(folder, f), pattern);
            if (lines.length > 1)
                return `sed -i: \`${cmd.slice(0, 60)}\` has no address and its pattern matches ${lines.length} lines of ${f} (lines ${lines.slice(0, 6).join(', ')}${lines.length > 6 ? ', ...' : ''}) - every one changes. If one line was meant, address it (\`${lines[0]}s/.../.../\`) or anchor the pattern on text only that line holds.`;
        }
    }
    return null;
}

// The note on the first such call of a command; null where there is none.
export function sedNote({ command, cwd, sw }: Pick<OwnCall, 'command' | 'cwd' | 'sw'>, words: Word[]): string | null
{
    let cds: ReturnType<ShellWrites['scanShell']>['cds'] | null | undefined; // read once for the command: one scan for each sed took 9 s over 2,000
    const norm = pathWord(sw); // one function: the anchor cache is keyed by it
    for (const w of words)
    {
        if (w.name !== 'sed' || !w.argv.some((a) => /^(?:-[A-Za-z]*i|--in-place)/.test(a))) continue;
        const call = sedCall(w.argv);
        if (!call || call.files.length > SED_FILES_MAX) continue;
        // the folder a `cd` before the sed moved to; one the text does not name leaves nothing to count
        let folder: string | null = null;
        try
        {
            if (cds === undefined) { cds = null; cds = sw.scanShell(command, { cwd }).cds; }
            if (cds) folder = sw.anchorAt(cds, w.at, cwd, norm);
        }
        catch { /* not counted */ }
        const note = folder === null ? null : noteOf(call, folder);
        if (note) return note;
    }
    return null;
}
