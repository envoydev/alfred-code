// The permission rules of the workspace root's read grant, as values: what the root's own settings deny or ask for is
// carried into the grant or ends it. Pure - workspace-access.mts reads the files.
import { SECRET_DENY } from './secret-deny-constants.mts';
import { EVERY_PATH, READ_PATTERN_CHARS, READ_RULE, READ_TOOL, ROOT_DENIES_KEY, ROOT_ASKS_KEY } from './workspace-constants.mts';
import type { ReadRules, RootSettings } from './workspace-types.mts';
import { isPlainObject } from '../core/values.mts';

// A folder as a permission rule names it - permissions docs, 'Read and Edit': `//` is the filesystem root, and Windows
// paths match in POSIX form, `C:\x` as `/c/x`.
export function rulePath(p: string, platform: NodeJS.Platform): string
{
    let posix = String(p).replace(/[\\/]+$/, '');
    if (platform === 'win32') posix = posix.replace(/\\/g, '/').replace(/^([A-Za-z]):/, (_, drive) => `/${drive.toLowerCase()}`);
    return `/${posix}`;
}

// The pattern of a root's `Read(<p>)` deny, spelled from `at` so it matches in a child what it matches in a session at
// the root (measured on Claude Code 2.1.358, 2026-12-27): `//p` and `~/p` as they are, `/p` under the root, and a
// relative `p`, a leading `./` dropped, at any depth where it has no inner slash or is `dir/**`, else under the root.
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

// Whether a permission entry is one of the Read tool's: by its name, or by a `*` name that covers it.
function namesRead(entry: string): boolean
{
    const name = (entry.split('(')[0] ?? '').trim();
    if (name === READ_TOOL) return true;
    return name.includes('*') && new RegExp(`^${name.split('*').map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`).test(READ_TOOL);
}

// The root's own Read denies, spelled for the child; `why` names the file and the rule that leave no read row at all: a
// settings file that cannot be read, a list that is no list, a rule that is no text, any Read ask, a deny not carried.
export function rootDenies(settings: RootSettings[], at: string): { denies: string[] } | { why: string }
{
    const denies: string[] = [];
    for (const { file, data } of settings)
    {
        if (!data) return { why: `${file} cannot be read or parsed` };
        const permissions = data.permissions ?? {};
        if (!isPlainObject(permissions)) return { why: `${file} holds a permissions value that cannot be read` };
        for (const key of [ROOT_ASKS_KEY, ROOT_DENIES_KEY])
        {
            const list = permissions[key] ?? [];
            if (!Array.isArray(list)) return { why: `${file} holds a permissions.${key} that cannot be read` };
            for (const entry of list)
            {
                const why = { why: `${file} holds ${String(typeof entry === 'string' ? entry : JSON.stringify(entry))} under permissions.${key}` };
                if (typeof entry !== 'string') return why;
                if (!namesRead(entry)) continue;
                if (key === ROOT_ASKS_KEY) return why;
                if (SECRET_DENY.includes(entry)) continue;
                const pattern = READ_RULE.exec(entry)?.[1];
                const mapped = pattern === undefined || !entry.startsWith(`${READ_TOOL}(`) ? null : carried(pattern, at);
                if (mapped === null) return why;
                denies.push(`${READ_TOOL}(${mapped})`);
            }
        }
    }
    return { denies };
}

// The allow row that reads every file under `root` with no prompt, and beside it a Read deny for each secret pattern of
// SECRET_DENY, whose own rows reach no folder above the project, then the root's own denies. Nothing at all for a file
// system root, a path a rule would read as a pattern, a secret entry that is no `Read(...)` rule, or a root whose
// `settings` end the grant (`why`).
export function readRules(root: string, platform: NodeJS.Platform = process.platform, settings: RootSettings[] = []): ReadRules
{
    const none: ReadRules = { allow: [], deny: [] };
    const at = rulePath(root, platform);
    // `//` alone, or `//c`: the whole file system or a whole drive.
    const whole = at === '/' || at === '//' || (platform === 'win32' && /^\/\/[a-z]$/.test(at));
    const secrets = SECRET_DENY.map((rule) => READ_RULE.exec(rule)?.[1]);
    if (whole || READ_PATTERN_CHARS.test(at) || secrets.includes(undefined)) return none;
    const own = rootDenies(settings, at);
    if ('why' in own) return { ...none, why: own.why };
    return { allow: [`${READ_TOOL}(${at}/**)`], deny: [...secrets.map((pattern) => `${READ_TOOL}(${at}/**/${pattern})`), ...own.denies] };
}
