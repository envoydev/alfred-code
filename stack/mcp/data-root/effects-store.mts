// effects-store.mts - the project's sensitive-data file: made, filled from the capture's old file, renamed, and named in the run book.
// A part of ../data-root.mts, which re-exports what a caller reads. What the folder is for: see its head.
import fs from 'node:fs';
import path from 'node:path';
import { removePath } from '../../../scripts/install/remove-path.mts';
import { DATA_ROOT_DEFAULT, LEGACY_SECRETS_FILE, OLD_CREDENTIALS, RUN_BOOKS, SECRETS_FILE, SENSITIVE_DEFAULT } from './constants.mts';
import { ensureRootIgnore, errnoOf, findSecretsFile, gitIgnores, isFile, moveEntry, whyOf, writeText } from './effects.mts';
import { dotenvPairs, dotenvText, isUtf16, relOf, storeValues } from './logic.mts';
import type { AdoptResult, DotenvPair, IgnoreCheck, RenameResult, StoreState } from './types.mts';

// The project's sensitive data exists from the first install on (the user's ruling of 2026-10-13), so a person finds
// it where every rule points before anything needs a value. One comment line, no key: the secret guard's start line
// stays silent on it, and a run book capture's keys are a `KEY=` line it hands the user. Written only when absent and
// only where git keeps it out (or there is no repository) - a store git would commit is said, never made.
// 'written' | 'present' | 'exposed' | 'blocked' (a folder or link under the name).
export function ensureSensitiveFile({ projectDir, root = DATA_ROOT_DEFAULT, check = gitIgnores }: { projectDir: string, root?: string, check?: IgnoreCheck }): StoreState
{
    if (findSecretsFile(projectDir, root)) return 'present';
    const file = path.join(projectDir, ...String(root).split('/'), SECRETS_FILE);
    try { fs.lstatSync(file); return 'blocked'; }
    catch { /* absent: ours to write */ }
    if (check(projectDir, `${relOf(root)}/${SECRETS_FILE}`) === false) return 'exposed';
    fs.mkdirSync(path.dirname(file), { recursive: true });
    try { fs.writeFileSync(file, SENSITIVE_DEFAULT, { flag: 'wx', mode: 0o600 }); }
    catch (err) { if (errnoOf(err).code === 'EEXIST') return 'present'; throw err; }
    return 'written';
}

// Adds the pairs' lines to the store under one comment line, in the encoding it holds (`buf`, its bytes; null: no store yet).
function appendPairs(file: string, buf: Buffer | null, head: string, pairs: string[]): void
{
    const lines = `${[head, ...pairs].join('\n')}\n`;
    if (!buf) fs.writeFileSync(file, lines, { mode: 0o600 });
    else if (isUtf16(buf))
    {
        const text = dotenvText(buf);
        fs.writeFileSync(file, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(`${text}${text && !text.endsWith('\n') ? '\n' : ''}${lines}`, 'utf16le')]));
    }
    else fs.appendFileSync(file, `${buf.length && buf[buf.length - 1] !== 0x0a ? '\n' : ''}${lines}`);
}
// Writes `to` over every match of `pattern` in one run book: how many it changed, 0 for no book there. A write that fails throws.
function repointBook(book: string, pattern: RegExp, to: string): number
{
    let text;
    try { text = fs.readFileSync(book, 'utf8'); } catch { return 0; }
    let n = 0;
    const next = text.replace(pattern, () => { n += 1; return to; });
    if (n) writeText(book, next);
    return n;
}

// The capture's own credentials file before 2026-10-13 (`<docs>/project-capabilities/credentials.local.env`): one
// credential home now, so an install moves its pairs into the store - the values read and written here, never printed -
// and re-points the run book's line at the store. Nothing moves when the store holds a key with ANOTHER value (both
// stay, the keys are named), when git would commit the store, or when the store is not a file. The store is written
// before the old file goes, so a failed delete only leaves a move the next run finishes. The folder's .gitignore line
// stays: a capture of the other stack may write the file again.
// { state: 'absent' | 'moved' | 'empty' | 'clash' | 'exposed' | 'blocked' | 'failed', from, to, keys, added, repointed, why }.
export function adoptCredentials({ projectDir, root = DATA_ROOT_DEFAULT, docsPath = `${DATA_ROOT_DEFAULT}/docs`, check = gitIgnores }: { projectDir: string, root?: string, docsPath?: string, check?: IgnoreCheck }): AdoptResult
{
    const folder = path.resolve(projectDir, String(docsPath), 'project-capabilities');   // a docs root the user set may be absolute
    const fromAbs = path.join(folder, OLD_CREDENTIALS);
    const rel = (p: string) => path.relative(projectDir, p).split(path.sep).join('/');
    const toAbs = path.join(projectDir, ...root.split('/'), (findSecretsFile(projectDir, root) || { name: SECRETS_FILE }).name);
    const at = { from: rel(fromAbs), to: rel(toAbs) };
    if (!isFile(fromAbs)) return { state: 'absent', ...at };
    let pairs;
    try { pairs = dotenvPairs(dotenvText(fs.readFileSync(fromAbs))); }
    catch (err) { return { state: 'failed', ...at, why: whyOf(err) }; }
    const last = new Map(pairs.map((p) => [p.key, p]));
    if (!last.size) return { state: 'empty', ...at };
    if (fs.existsSync(toAbs) && !isFile(toAbs)) return { state: 'blocked', ...at, why: `${at.to} is not a file` };
    let buf: Buffer | null = null;
    try { buf = isFile(toAbs) ? fs.readFileSync(toAbs) : null; }
    catch (err) { return { state: 'failed', ...at, why: whyOf(err) }; }
    const have = buf ? storeValues(buf) : {};
    const keys = [...last.keys()];
    const clash = keys.filter((k) => Object.hasOwn(have, k) && have[k] !== (last.get(k) as DotenvPair).value);
    if (clash.length) return { state: 'clash', ...at, keys: clash };
    try { ensureRootIgnore({ projectDir, root }); }
    catch (err) { return { state: 'failed', ...at, why: `${root}/.gitignore: ${whyOf(err)}` }; }
    if (check(projectDir, at.to) === false) return { state: 'exposed', ...at };
    const added = keys.filter((k) => !Object.hasOwn(have, k));
    try
    {
        if (added.length) appendPairs(toAbs, buf, `# from ${at.from}, moved by the alfred-code installer`, added.map((k) => (last.get(k) as DotenvPair).line));
        removePath(fromAbs);
        // The run book left this folder on 2026-10-15 (scripts/install/docs-constants.mts DOCS_MIGRATIONS): emptied now, it goes in this same run,
        // so the next one has nothing left to do. Anything still in it - the run book itself, a .gitignore - keeps it.
        try { fs.rmdirSync(folder); } catch { /* not empty */ }
    }
    catch (err) { return { state: 'failed', ...at, why: whyOf(err) }; }
    // The run book names the file by a path ending in its name, backticked or bare: each spelling becomes the store's.
    let repointed = 0;
    for (const home of RUN_BOOKS)
    {
        try { repointed += repointBook(path.resolve(projectDir, String(docsPath), ...home.split('/')), /(?:[\w.\-<>]+\/)*credentials\.local\.env\b/g, at.to); }
        catch { /* a run book that refuses the write: the next capture rewrites it */ }
    }
    return { state: 'moved', ...at, keys, added, repointed };
}
// The rename's second phase (item 3): `<root>/.sensitive-data` becomes `<root>/.secrets` - the file alone. Only where git
// keeps the new name out (or there is no repository) and nothing sits under it; a store under both names is the user's
// to merge. [{ root, state: 'renamed' | 'both' | 'exposed' | 'blocked' | 'none' }] - 'failed' too, with `why`, when the
// rename itself refused.
export function renameSecrets({ projectDir, roots, check = gitIgnores }: { projectDir: string, roots: string[], check?: IgnoreCheck }): RenameResult[]
{
    return roots.map((root) =>
    {
        const at = (name: string) => path.join(projectDir, ...String(root).split('/'), name);
        if (!isFile(at(LEGACY_SECRETS_FILE))) return { root, state: 'none' };
        let taken = true;
        try { fs.lstatSync(at(SECRETS_FILE)); } catch { taken = false; }
        if (taken) return { root, state: isFile(at(SECRETS_FILE)) ? 'both' : 'blocked' };
        if (check(projectDir, `${relOf(root)}/${SECRETS_FILE}`) === false) return { root, state: 'exposed' };
        const r = moveEntry(at(LEGACY_SECRETS_FILE), at(SECRETS_FILE), { file: true });
        return r.state === 'moved' ? { root, state: 'renamed' } : { root, state: 'failed', why: r.why || r.state };
    });
}
// The run book names the store by its path: once `<root>/.secrets` is the store and no `<root>/.sensitive-data` is left,
// each `<root>/.sensitive-data` in the run book homes under the docs root (RUN_BOOKS) becomes
// `<root>/.secrets` - only the root's own path, never one inside a longer path. Returns how many it re-pointed.
export function repointRunBooks({ projectDir, docsPath, root = DATA_ROOT_DEFAULT }: { projectDir: string, docsPath: string, root?: string }): number
{
    const base = path.join(projectDir, ...relOf(root).split('/'));
    if (!isFile(path.join(base, SECRETS_FILE)) || isFile(path.join(base, LEGACY_SECRETS_FILE))) return 0;
    const esc = relOf(root).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const old = new RegExp(`(?<![\\w./\\\\-])${esc}/\\.sensitive-data(?![\\w/\\\\-]|\\.\\w)`, 'g');
    let n = 0;
    for (const rel of RUN_BOOKS) n += repointBook(path.resolve(projectDir, String(docsPath), ...rel.split('/')), old, `${relOf(root)}/${SECRETS_FILE}`);
    return n;
}
