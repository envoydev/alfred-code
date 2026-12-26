// The command line and the printed findings. Pure.
import path from 'node:path';
import { DEFAULTS, SHINGLE, TEXT_CHARS } from './constants.mts';
import type { Finding, Options, ParsedOptions } from './types.mts';

// `repo` is the root the scan reads where no --root is given.
export function parseOptions(argv: readonly string[], repo: string): ParsedOptions
{
    const options: Options = { ...DEFAULTS, root: repo };
    for (let i = 0; i < argv.length; i += 2)
    {
        const flag = argv[i];
        const value = argv[i + 1];
        if (flag === '--threshold') options.threshold = Number(value);
        else if (flag === '--min-words') options.minWords = Number(value);
        else if (flag === '--limit') options.limit = Number(value);
        else if (flag === '--root' && value !== undefined) options.root = path.resolve(value);
        else if (flag === '--root') return { ok: false, problem: '--root takes a path' };
        else return { ok: false, problem: `unknown flag ${flag}` };
    }
    if (!(options.threshold > 0 && options.threshold <= 1) || !(options.minWords >= SHINGLE) || !(options.limit > 0))
        return { ok: false, problem: `--threshold takes (0, 1], --min-words at least ${SHINGLE}, --limit at least 1` };
    return { ok: true, options };
}

const cut = (s: string): string => (s.length > TEXT_CHARS ? `${s.slice(0, TEXT_CHARS - 3)}...` : s);

// `files` is how many files the scan read.
export function reportLines(found: Finding[], files: number, { threshold, limit }: Options): string[]
{
    const lines = [`find-duplicate-rules: ${found.length} unpinned cluster(s) at >= ${threshold} across ${files} file(s) - advisory: pin a deliberate copy in meta/shared-rules.json, fold an accidental one into one home`];
    for (const f of found.slice(0, limit))
    {
        lines.push('', `${f.score.toFixed(2)}  ${f.homes.length} homes, ${f.pairs} matching sentence pair(s)`);
        // One shared wording prints once; differing wordings print beside each home.
        const first = f.homes[0];
        const same = f.homes.every((h) => h.text === first?.text);
        for (const h of f.homes) lines.push(`      ${h.file}:${h.line}${same ? '' : `  ${cut(h.text)}`}`);
        if (same && first) lines.push(`      text: ${cut(first.text)}`);
    }
    if (found.length > limit) lines.push('', `... ${found.length - limit} more - raise --limit to see them`);
    return lines;
}
