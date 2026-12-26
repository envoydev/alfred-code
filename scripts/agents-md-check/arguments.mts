// The command line of the check, read (scripts/agents-md-check/). Pure.
import path from 'node:path';
import { FLAG } from './constants.mts';
import { posixPath } from './claims.mts';
import type { Arguments } from './types.mts';

// Null on a flag it does not know or one with no value. `--file` names a file from the final `--root`, whichever flag comes
// first; `--list` wins over `--outline`.
export function parseArguments(argv: readonly string[], cwd: string): Arguments | null
{
    const values: string[] = [];
    const parsed: Arguments = { mode: 'check', root: cwd, files: [], templateFile: null };
    for (let at = 0; at < argv.length; at++)
    {
        const flag = argv[at];
        if (flag === FLAG.list) { parsed.mode = 'list'; continue; }
        if (flag === FLAG.outline) { parsed.mode = parsed.mode === 'list' ? 'list' : 'outline'; continue; }
        const value = argv[++at];
        if (!value || value.startsWith('--')) return null;
        if (flag === FLAG.root) parsed.root = path.resolve(cwd, value);
        else if (flag === FLAG.template) parsed.templateFile = path.resolve(cwd, value);
        else if (flag === FLAG.file) values.push(value);
        else return null;
    }
    return { ...parsed, files: values.map((value) => posixPath(path.relative(parsed.root, path.resolve(parsed.root, value)))) };
}
