// The docs layer, section keys: how a ref to a renamed key is found in a text and spelled anew. Pure: text in, text out.
import type { Keys, KeyOptions } from './docs-types.mts';
import { escapeRegExp } from '../core/values.mts';

// A section ref is spelled `KEY#id`, `KEY.md#id` or with its folder in front; a key inside a longer one is no ref
// (`PROJECT-CODE-PREFERENCES` holds `CODE-PREFERENCES`). `keys` are `[new key, [[old folder, old key], ...]]`.
// `strict`: a bare key right after a `/` is a path into another folder (`docs/ARCHITECTURE.md#deploy`), never a ref -
// the map's keys are words a project uses for its own files. `refsOnly`: a folder-qualified spelling counts only with a
// `#id` after it too, as a bare one always does - the reading for a file the stack does not own.
// `sub`: `old` is a sub-folder (references/, history/) - only its domain-qualified section ref moves, `<folder>/<old>/<file>#`,
// never after a `/` (a path inside a project folder) and never bare (a bare `references/x#y` resolves after the move).
// `late`: the pass after the move takes the engine's two ref spellings alone - `<folder>/<old>#` with nothing path-like
// before it and the bare `<old>#` - never a path (`.alfred/docs/architecture/ARCHITECTURE.md`), never `<dir>/<old>#`.
// `paths` (the late pass's naming alone, E-batch 351-m4): a third pattern for a path to the old file - from the project root
// (`.alfred/docs/architecture/ARCHITECTURE.md#x`) or relative to the citer (`../architecture/...`). respellKeys reads only
// the first two, so a path form is named, never rewritten.
function keyPatterns(folder: string, old: string, { strict = false, refsOnly = false, sub = false, late = false, paths = false }: KeyOptions = {}): [RegExp, RegExp, ...RegExp[]]
{
    if (sub) return [new RegExp(`(?<![\\w/.-])${escapeRegExp(folder)}/${escapeRegExp(old)}(?=/[\\w.-]+(?:\\.md)?#)`, 'g'), /(?!)/g];
    const ref = '(?=(?:\\.md)?#)';
    if (late) return [new RegExp(`(?<![\\w/.-])${escapeRegExp(folder)}/${escapeRegExp(old)}${ref}`, 'g'), new RegExp(`(?<![\\w/-])${escapeRegExp(old)}${ref}`, 'g'),
        ...(paths ? [new RegExp(`(?<![\\w/.-])(?:[\\w.-]+/)+${escapeRegExp(folder)}/${escapeRegExp(old)}${ref}`, 'g')] : [])];
    return [new RegExp(`(?<![\\w-])${escapeRegExp(folder)}/${escapeRegExp(old)}\\b(?!-)${refsOnly ? ref : ''}`, 'g'),
        new RegExp(`${strict ? '(?<![\\w/-])' : '(?<![\\w-])'}${escapeRegExp(old)}${ref}`, 'g')];
}
// replace() has no overload for a replacement that is a string or a function.
const replaceBy = (text: string, re: RegExp, rep: string | ((m: string) => string)): string => (typeof rep === 'string' ? text.replace(re, rep) : text.replace(re, rep));
// `opts.keep(spelled)`: a hit it answers true for stays as written - a ref to a file the project holds under that name.
export function respellKeys(text: string, keys: Keys, domain: string, opts: KeyOptions = {}): string
{
    const to = (rep: string): string | ((m: string) => string) => (opts.keep ? (m) => (opts.keep && opts.keep(m) ? m : rep) : rep);
    return keys.reduce((acc, [key, homes]) => homes.reduce((s, [folder, old]) =>
    {
        const [qualified, bare] = keyPatterns(folder, old, opts);
        return replaceBy(replaceBy(s, qualified, to(`${domain}/${key}`)), bare, to(key));
    }, acc), text);
}
// The old refs one line holds, each with its `#id` - the spelling a `!!` line names; `opts.keep` as respellKeys reads it.
export function keyHits(line: string, keys: Keys, opts: KeyOptions = {}): string[]
{
    const hits = [];
    for (const [, homes] of keys)
        for (const [folder, old] of homes)
            for (const re of keyPatterns(folder, old, opts))
                for (const m of line.matchAll(re)) if (!(opts.keep && opts.keep(m[0]))) hits.push(m[0] + (/^(?:\.md)?#[\w-]*/.exec(line.slice(m.index + m[0].length)) || [''])[0]);
    return [...new Set(hits)];
}

// A sibling's `first_read:` line in the related-projects doc is a path in THAT repo (D10), never one of this project's
// refs, so a respell leaves it as it is; `held` takes the ones it would have changed, by line and section.
export const SIBLING_DOC = /(?:^|[\\/])RELATED-PROJECTS-AWARENESS(?:\.md$|[\\/])/;
const FIRST_READ = /^\s*first_read:/;
export function respellText(text: string, keys: Keys, domain: string, opts: KeyOptions, held: [number, string | undefined][]): string
{
    let section: string | undefined = '';
    return text.split('\n').map((line, i) =>
    {
        const heading = /^## +(.+?)\s*$/.exec(line);
        if (heading) section = heading[1];
        const next = respellKeys(line, keys, domain, opts);
        if (next === line || !FIRST_READ.test(line)) return next;
        held.push([i + 1, section]);
        return line;
    }).join('\n');
}
