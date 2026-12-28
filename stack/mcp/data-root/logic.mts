// logic.mts - what the project data root decides from text alone: a usable root, its .gitignore, a dotenv's pairs, the pending record.
// A part of ../data-root.mts, which re-exports what a caller reads. What the folder is for: see its head.
import path from 'node:path';
import { DATA_IGNORE_HEAD, DATA_ROOT_DEFAULT, DOCS_STATE_IGNORE, ENGINE_SERVER, SECRETS_FILE, SENSITIVE_LINE } from './constants.mts';
import { VARIABLES_FILE } from '../../hooks/layout.mts';
import type { CheckedPath, DotenvPair, PendingMove } from './types.mts';

export const engineServer = (engine: string): string => `${engine}-control`;
export const engineOfServer = (name: unknown): string | undefined => (ENGINE_SERVER.exec(String(name)) || [])[1];

// The stack's setting ALFRED_CODE_<suffix>, '' read as unset. This file is read where hook-prelude.mts is not beside it
// (the installer, a plugin-root script), so its own copy of envOf is inline - pinned with the hooks' copy as env-reader
// (meta/shared-rules.json).
export function envOf(env: NodeJS.ProcessEnv, suffix: string): string | undefined
{
    const value = env[`ALFRED_CODE_${suffix}`];
    return value === '' ? undefined : value;
}

// { ok, value } for a usable root, { ok: false, why } otherwise. Forward slashes, no leading './', no
// trailing '/'. No space and no '$': the navigation server the releases before 2.10.1 shipped handed this folder to
// cmd.exe unquoted on Windows and read it through its own `$placeholder` substitution, so those releases refused both.
export function checkDataPath(raw: unknown): CheckedPath
{
    const value = String(raw ?? '').trim().replace(/\\/g, '/').replace(/\/{2,}/g, '/').replace(/^(\.\/)+/, '').replace(/\/+$/, '');
    if (!value) return { ok: false, why: 'the data root is empty' };
    if (value.startsWith('/') || /^[A-Za-z]:/.test(value)) return { ok: false, why: `${value} is absolute - the data root is a folder inside the project` };
    if (/\s/.test(value)) return { ok: false, why: `${value} holds a space - the navigation server's home reaches cmd.exe unquoted on Windows` };
    if (/[$%`"'*?<>|:]/.test(value)) return { ok: false, why: `${value} holds a character a shell or a server placeholder would read` };
    const parts = value.split('/');
    if (parts.some((p) => p === '.' || p === '..')) return { ok: false, why: `${value} has a . or .. segment - the data root stays inside the project` };
    if (parts[0] === '.claude') return { ok: false, why: `${value} is under .claude/, where Claude Code prompts for every write` };
    if (parts[0] === '.git') return { ok: false, why: `${value} is under .git/` };
    return { ok: true, value };
}
// The stamp's `data-root:` value when it is a usable root, else ''.
export function readRootLine(stampText: unknown): string
{
    const raw = (/^data-root: *(\S+) *$/m.exec(String(stampText || '')) || [])[1] || '';
    return checkDataPath(raw).ok ? raw : '';
}
// A path as the settings may spell it: forward slashes, no leading './', no trailing '/'.
export const relOf = (v: unknown): string => String(v || '').replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '');
// Where a class of the stack's data lives under a root: only `sensitive` (the secrets FILE, which the one-time move
// takes along) since 2.10.1 - null for any other class. `name` is the store's name where one was found (findSecretsFile).
export function targetOf(cls: string, root: string = DATA_ROOT_DEFAULT, name: string = SECRETS_FILE): string | null
{
    return cls === 'sensitive' ? `${root}/${name}` : null;
}

// ------------------------------------------------------------------ the root's own .gitignore

export function docsInsideRoot({ root, docsPath }: { root: string, docsPath: string }): string
{
    const rel = path.posix.relative(relOf(root), relOf(docsPath));
    return rel && rel !== '..' && !rel.startsWith('../') && !path.posix.isAbsolute(rel) ? rel : '';
}
// `scope` project or user re-includes the stack's variables (workspace roles and variables, D6): those scopes share their
// settings, so the team shares the variables file too - the names in `reinclude` (default variables.json; a caller adds the old
// dotenv name while one stands in the root). A local install, and the hooks' own write (no scope), keep it out.
// A local install whose folder holds nothing committed re-includes nothing, the file itself neither: git lists no `.alfred/`.
// `linkedChild` (a child project of a workspace that shares its docs) adds the branch overlays' folder to the git shape: they are this machine's.
export function dataIgnoreText({ root, docsPath, mode, scope, linkedChild = false, reinclude = [VARIABLES_FILE] }: { root: string, docsPath: string, mode: string, scope?: string | undefined, linkedChild?: boolean, reinclude?: readonly string[] }): string
{
    const rel = docsInsideRoot({ root, docsPath });
    const kept = `!/.gitignore\n${scope === 'project' || scope === 'user' ? reinclude.map((name) => `!/${name}\n`).join('') : ''}`;
    const whole = scope === 'local' ? '' : kept;
    if (!rel) return `${DATA_IGNORE_HEAD}\n*\n${whole}`;
    if (mode === 'local') return `${DATA_IGNORE_HEAD}; the docs under it are too (ALFRED_CODE_DOCS_VERSIONING=local)\n/*\n${whole}`;
    const state = DOCS_STATE_IGNORE.map((l) => (l.startsWith('#') ? l : `/${rel}${l}`));
    return `${DATA_IGNORE_HEAD}; the docs under it are committed (ALFRED_CODE_DOCS_VERSIONING=git) but for the lines below\n`
        + `/*\n${kept}!/${rel.split('/')[0]}/\n${state.join('\n')}\n${linkedChild ? `/${rel}/.branches/\n` : ''}`;
}

// ------------------------------------------------------------------ the project's sensitive data

// Notepad's 'Unicode' is UTF-16 LE with a BOM; anything else reads as UTF-8, its BOM dropped.
export const isUtf16 = (buf: Buffer): boolean => buf[0] === 0xff && buf[1] === 0xfe;
export const dotenvText = (buf: Buffer): string => (isUtf16(buf) ? buf.subarray(2).toString('utf16le') : buf.toString('utf8').replace(/^\uFEFF/, ''));
// Every KEY=value line: { key, value (unquoted), line (as written) }; a later line for a key wins, as dotenv reads it.
export function dotenvPairs(text: string): DotenvPair[]
{
    const out: DotenvPair[] = [];
    for (const line of text.split(/\r?\n/))
    {
        if (/^\s*#/.test(line)) continue;
        const m = line.match(SENSITIVE_LINE) as [string, string, string] | null;
        if (m) out.push({ key: m[1], value: m[2].trim().replace(/^(["'])(.*)\1$/, '$2'), line: line.trim() });
    }
    return out;
}
// A store's bytes as { KEY: value } - the clash check below, and the tests that hold this reader to the guard's.
export const storeValues = (buf: Buffer): Record<string, string> => Object.fromEntries(dotenvPairs(dotenvText(buf)).map((p) => [p.key, p.value]));

// ------------------------------------------------------------------ the pending record

// `data-pending: sensitive <from> -> <to>` - a sensitive-data move an earlier run could not make, retried by the next. Read
// back strictly: two relative paths that stay inside the project. A line an older release recorded for a server's data
// (serena, memory, an engine) is no move any more and is not read.
export function readPending(text: unknown): PendingMove[]
{
    const out: PendingMove[] = [];
    for (const m of String(text || '').matchAll(/^data-pending: *(\S+) +(\S+) +-> +(\S+) *$/gm))
    {
        const [, cls, from, to] = m as unknown as [string, string, string, string];
        if (cls !== 'sensitive' || !checkDataPath(from).ok || !checkDataPath(to).ok) continue;
        out.push({ cls, from, to });
    }
    return out;
}
