// The permission rules of the workspace root's read grant, as values: what a folder above the child denies or asks for
// is carried into the grant or ends it. Pure - workspace-access.mts reads the files.
import { SECRET_DENY } from './secret-deny-constants.mts';
import { EVERY_PATH, READ_PATTERN_CHARS, READ_RULE, READ_TOOL, ROOT_DENIES_KEY, ROOT_ASKS_KEY } from './workspace-constants.mts';
import type { ReadPlace, ReadRules, RootSettings } from './workspace-types.mts';
import { isPlainObject } from '../core/values.mts';

// A folder as a permission rule names it - permissions docs, 'Read and Edit': `//` is the filesystem root, and Windows
// paths match in POSIX form, `C:\x` as `/c/x`.
export function rulePath(p: string, platform: NodeJS.Platform): string
{
    let posix = String(p).replace(/[\\/]+$/, '');
    if (platform === 'win32') posix = posix.replace(/\\/g, '/').replace(/^([A-Za-z]):/, (_, drive) => `/${drive.toLowerCase()}`);
    return `/${posix}`;
}

// The pattern of a folder's `Read(<p>)` deny, spelled from `at` so it matches in a child what it matches in a session in
// that folder (measured on Claude Code 2.1.358, 2026-12-27): `//p` and `~/p` as they are, `/p` under the folder, and a
// relative `p`, a leading `./` dropped, at any depth where it has no inner slash or is `dir/**`, else under the folder.
// null for a form that is not carried: empty, padded, `..`, a `!` carve-out, a backslash, a drive letter, another `~`,
// or every path.
function carried(pattern: string, at: string): string | null
{
    if (pattern !== pattern.trim() || /^(!|[A-Za-z]:)|\\/.test(pattern) || pattern.split('/').includes('..')) return null;
    if (pattern.startsWith('//')) return pattern.length > 2 ? pattern : null;
    if (pattern.startsWith('~')) return pattern.startsWith('~/') && pattern.length > 2 ? pattern : null;
    if (pattern.startsWith('/')) return pattern.length > 1 ? `${at}${pattern}` : null;
    const rest = pattern.replace(/^(\.\/)+/, '');
    if (!rest || rest === '.' || rest.startsWith('/') || EVERY_PATH.has(rest)) return null;
    const bare = rest.replace(/\/+$/, '');
    return !bare.includes('/') || /^[^/]+\/\*\*$/.test(bare) ? `${at}/**/${rest}` : `${at}/${rest}`;
}

// One segment of a pattern as a test of one folder name. A glob that does not compile matches every name, so its rule
// is judged as reaching further rather than less far. Braces are plain text, as Claude Code 2.1.358 reads them.
function segmentTest(segment: string, flags: string): (name: string) => boolean
{
    const source = segment.replace(/\*|\?|\[[!^]?([^\]]*)\]|[.+^$()|[\]{}\\]/g, (found: string, set?: string) =>
    {
        if (found === '*') return '[^/]*';
        if (found === '?') return '[^/]';
        if (set !== undefined) return `[${/^\[[!^]/.test(found) ? '^' : ''}${set}]`;
        return `\\${found}`;
    });
    try { const re = new RegExp(`^${source}$`, flags); return (name) => re.test(name); }
    catch { return () => true; }
}

// Whether the pattern's segments match the whole of `names`; `**` stands for any number of folders.
function matches(pattern: string[], names: string[], flags: string): boolean
{
    const [head, ...rest] = pattern;
    if (head === undefined) return names.length === 0;
    if (head === '**') return names.some((_, i) => matches(rest, names.slice(i), flags)) || matches(rest, [], flags);
    const [name, ...below] = names;
    return name !== undefined && segmentTest(head, flags)(name) && matches(rest, below, flags);
}

// What a carried pattern does to the child's own folder. `covers`: it takes the folder whole - it matches the folder, one
// above it, or everything in one of those. `inside`: every path it names lies under the folder, which the pattern spells
// name for name in the same letter case, no name holding a glob character. `reaches`: a path spelled from above that can
// match both under the folder and elsewhere, or the folder in another letter case where case is ignored. `apart`: it
// leaves the folder alone, or its `**` starts at or above the folder, so it names a kind of file and not the child.
function ownFolder(mapped: string, place: ReadPlace): 'covers' | 'inside' | 'reaches' | 'apart'
{
    const flags = place.platform === 'linux' ? '' : 'i';
    const same = (a: string, b: string): boolean => (flags ? a.toLowerCase() === b.toLowerCase() : a === b);
    const pattern = (mapped.startsWith('~/') ? `${rulePath(place.home, place.platform)}${mapped.slice(1)}` : mapped).split('/').filter(Boolean);
    const child = rulePath(place.child, place.platform).split('/').filter(Boolean);
    const onPath = child.map((_, i) => child.slice(0, i + 1));
    const last = pattern.at(-1);
    const forms = last === '*' || last === '**' ? [pattern, pattern.slice(0, -1)] : [pattern];
    if (forms.some((form) => onPath.some((names) => matches(form, names, flags)))) return 'covers';
    // A name with `*`, `?` or `[` reads as a glob, so equal text does not say the pattern names that folder alone.
    if (child.every((name, i) => same(pattern[i] ?? '', name) && !/[*?[]/.test(name)))
        return child.every((name, i) => pattern[i] === name) ? 'inside' : 'reaches';
    const deep = pattern.indexOf('**');
    if (deep >= 0 && deep <= child.length && pattern.slice(0, deep).every((segment, i) => same(segment, child[i] ?? ''))) return 'apart';
    const touches = child.every((name, i) => (deep >= 0 && i >= deep) || segmentTest(pattern[i] ?? '', flags)(name));
    return touches ? 'reaches' : 'apart';
}

// Whether a permission entry is one of the Read tool's: by its name, or by a `*` name that covers it.
function namesRead(entry: string): boolean
{
    const name = (entry.split('(')[0] ?? '').trim();
    if (name === READ_TOOL) return true;
    return name.includes('*') && new RegExp(`^${name.split('*').map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`).test(READ_TOOL);
}

// The Read denies of every folder above the child, spelled for the child, each anchored to its own folder (`dir`, else
// `at`); a deny wholly inside the child's folder is left out, since the child reads that folder without the grant. `why`
// names the file and the rule that leave no read row at all: a settings file that cannot be read, a list that is no list,
// a rule that is no text, any Read ask, a deny not carried, or one that would close files of the child's own folder.
export function parentDenies(settings: RootSettings[], at: string, place?: ReadPlace): { denies: string[] } | { why: string }
{
    const denies: string[] = [];
    for (const { file, data, dir } of settings)
    {
        if (!data) return { why: `${file} cannot be read or parsed` };
        const permissions = data.permissions ?? {};
        if (!isPlainObject(permissions)) return { why: `${file} holds a permissions value that cannot be read` };
        const anchor = dir === undefined || !place ? at : rulePath(dir, place.platform);
        for (const key of [ROOT_ASKS_KEY, ROOT_DENIES_KEY])
        {
            const list = permissions[key] ?? [];
            if (!Array.isArray(list)) return { why: `${file} holds a permissions.${key} that cannot be read` };
            for (const entry of list)
            {
                const held = `${file} holds ${String(typeof entry === 'string' ? entry : JSON.stringify(entry))} under permissions.${key}`;
                const why = { why: held };
                if (typeof entry !== 'string') return why;
                if (!namesRead(entry)) continue;
                if (key === ROOT_ASKS_KEY) return why;
                if (SECRET_DENY.includes(entry)) continue;
                const pattern = READ_RULE.exec(entry)?.[1];
                const mapped = pattern === undefined || !entry.startsWith(`${READ_TOOL}(`) ? null : carried(pattern, anchor);
                // A pattern spelled from a folder whose own name reads as a pattern would name other paths.
                if (mapped === null || (mapped.startsWith(`${anchor}/`) && READ_PATTERN_CHARS.test(anchor))) return why;
                const own = place ? ownFolder(mapped, place) : 'apart';
                if (own === 'covers' || own === 'reaches') return { why: `${held}, which closes files of this project's own folder` };
                if (own === 'apart') denies.push(`${READ_TOOL}(${mapped})`);
            }
        }
    }
    return { denies: [...new Set(denies)] };
}

// The allow row that reads every file under `root` with no prompt, and beside it a Read deny for each secret pattern of
// SECRET_DENY, whose own rows reach no folder above the project, then the denies of the folders above the child. Nothing
// at all for a file system root, a path a rule would read as a pattern, a secret entry that is no `Read(...)` rule, or a
// folder above the child whose `settings` end the grant (`why`).
export function readRules(root: string, platform: NodeJS.Platform = process.platform, settings: RootSettings[] = [], place?: ReadPlace): ReadRules
{
    const none: ReadRules = { allow: [], deny: [] };
    const at = rulePath(root, platform);
    // `//` alone, or `//c`: the whole file system or a whole drive.
    const whole = at === '/' || at === '//' || (platform === 'win32' && /^\/\/[a-z]$/.test(at));
    const secrets = SECRET_DENY.map((rule) => READ_RULE.exec(rule)?.[1]);
    if (whole || READ_PATTERN_CHARS.test(at) || secrets.includes(undefined)) return none;
    const own = parentDenies(settings, at, place);
    if ('why' in own) return { ...none, why: own.why };
    return { allow: [`${READ_TOOL}(${at}/**)`], deny: [...secrets.map((pattern) => `${READ_TOOL}(${at}/**/${pattern})`), ...own.denies] };
}
