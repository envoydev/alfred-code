// layout-memory.mts - release 3: an ancestor's memory folder and docs root, fs and path only. Part of the layout engine, copied beside
// layout.mts (HOOK_ENGINES); layout.mts re-exports what others read.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { MEMORY_NAME_MAX, PROJECT_DIR_NAME, WIN_DEVICE_RE } from './layout-constants.mts';
import { dirKey, gitTopOf, realpathOrSelf, worktreeMain } from './layout-roots.mts';
import { dataRootOf, isPlainObject } from './layout-chain.mts';
import { unsafeLinkPath, unsafeLinkWalk } from './layout-links.mts';
import type { Env, MemoryOpts } from './layout-types.mts';

// ---- release 3: an ancestor's memory folder and docs root, fs/path only ----------------------------------------------
// The managed settings file per OS (https://code.claude.com/docs/en/managed-settings, 'Deploy a managed settings file') - the hooks' one definition; scripts/install/workspace-checks.mts re-exports it.
export function managedSettingsFile(platform: string = process.platform, env: Env = process.env): string
{
    if (platform === 'darwin') return '/Library/Application Support/ClaudeCode/managed-settings.json';
    if (platform === 'win32') return path.win32.join(env.ProgramFiles || 'C:\\Program Files', 'ClaudeCode', 'managed-settings.json');
    return '/etc/claude-code/managed-settings.json';
}
const accountOf = (env: Env, home: string): string => env.CLAUDE_CONFIG_DIR || path.join(home, '.claude');
const readObject = (file: string): Record<string, unknown> | null =>
{
    try { const data: unknown = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); return isPlainObject(data) ? data : null; }
    catch { return null; }
};
// The folder an `autoMemoryDirectory` value names, or null: Claude Code takes an absolute path or one starting `~/` alone (memory docs), so
// any other value is no setting.
export function memoryDirNamed(value: string, home: string): string | null
{
    const named = value.trim();
    if (/^~[\\/]/.test(named)) return path.join(home, named.slice(2));
    return path.isAbsolute(named) ? path.resolve(named) : null;
}
// R6: `autoMemoryDirectory` where Claude Code reads it first - the managed drop-ins (merged after the file in alphabetical
// order, so the last wins), the managed file, the member's settings.local.json, its settings.json, the account's.
// `trusted` reads only the files a cloned repo cannot ship - the managed ones, the account's, and the settings.local.json
// Claude Code reads (localSettingsFile) when `untracked(file)` vouches for it. The untrusted read takes that same file
// first, then a leftover in the start folder, then settings.json (E-batch 300-memdirs: a session started in a sub-folder
// read the start folder's file alone, while Claude Code reads the repo root's - the main checkout's for a worktree).
function autoMemorySetting(root: string, { account, home, managed, trusted = false, untracked = () => false, platform = process.platform }: { account: string, home: string, managed: string, trusted?: boolean | undefined, untracked?: ((file: string) => boolean) | undefined, platform?: string | undefined }): string | null
{
    const dropDir = path.join(path.dirname(managed), 'managed-settings.d');
    let drops: string[] = [];
    try { drops = fs.readdirSync(dropDir).filter((n) => n.endsWith('.json') && !n.startsWith('.')).sort().reverse().map((n) => path.join(dropDir, n)); }
    catch { /* no drop-in folder */ }
    const local = trusted ? localSettingsFile(root, { home, platform }) : path.join(root, '.claude', 'settings.local.json');
    const rootLocal = trusted ? null : localSettingsFile(root, { home, platform });
    const isPath = (file: string | null): file is string => file !== null;
    const project = trusted ? (local ? [local] : []) : [...new Set([rootLocal, local].filter(isPath)), path.join(root, '.claude', 'settings.json')];
    for (const file of [...drops, managed, ...project, path.join(account, 'settings.json')])
    {
        const value = (readObject(file) || {}).autoMemoryDirectory;
        if (typeof value !== 'string' || !value.trim()) continue;
        const dir = memoryDirNamed(value, home);
        if (!dir || (trusted && file === local && !untracked(local))) continue;
        return dir;
    }
    return null;
}
// The folder Claude Code keeps a project's auto memory in (A5, docs/workspace-layering-evidence.md): the setting, else
// `<account>/projects/<name>/memory`, `<name>` the git top (a worktree's main checkout) with every character outside
// [A-Za-z0-9] as `-`. Past 200 characters Claude Code keeps the first 200 and appends `-<hash>` (memoryNameHash).
// [] when CLAUDE_CODE_PROJECT_DIR_NAME renames the folder and no setting names it.

// The `<hash>` (R068, read from Claude Code 2.1.318's own code): base 36 of the absolute Java string hash of the git top
// as Claude Code spells it - UTF-16 code units, 32-bit wrap. One folder per project, so a sibling sharing the first 200
// characters is never taken for it.
function memoryNameHash(p: string): string
{
    let h = 0;
    for (let i = 0; i < p.length; i++) h = ((h << 5) - h + p.charCodeAt(i)) | 0;
    return Math.abs(h).toString(36);
}
// The project folder's name before the length cut: every character outside [A-Za-z0-9] as `-`.
const folderNameOf = (spelled: string): string => spelled.replace(/[^A-Za-z0-9]/g, '-');
// Claude Code's own rule for that name (code.claude.com/docs/en/sessions, 'Name the project directory yourself', read
// 2026-11-04): only beside CLAUDE_CONFIG_DIR, and only 1-64 letters, digits, - or _ that spell no Windows device name;
// any other value keeps the derived folder (R069).
const projectDirNamed = (env: Env) => Boolean(env.CLAUDE_CONFIG_DIR) && PROJECT_DIR_NAME.test(String(env.CLAUDE_CODE_PROJECT_DIR_NAME || '')) && !WIN_DEVICE_RE.test(String(env.CLAUDE_CODE_PROJECT_DIR_NAME));
// The `autoMemoryDirectory` Claude Code applies here, or null: the first read memoryDirsOf makes, with no trust filter.
export function memoryDirSetting(root: string, { env = process.env, home = os.homedir(), managed = managedSettingsFile(process.platform, env), platform = process.platform }: MemoryOpts = {}): string | null
{
    return autoMemorySetting(root, { account: accountOf(env, home), home, managed, platform });
}
export function memoryDirsOf(root: string, { env = process.env, home = os.homedir(), managed = managedSettingsFile(process.platform, env), platform = process.platform }: MemoryOpts = {}): string[]
{
    const set = memoryDirSetting(root, { env, home, managed, platform });
    return set ? [set] : defaultMemoryDirs(root, { env, home, platform });
}
// The folder Claude Code keys a git top's memory by (2.1.318's own rule, R068's review): a linked worktree's main
// checkout only when the worktree's admin folder links back to this `.git` (a worktree moved without `git worktree
// repair` keys by itself), and a bare repository's worktree by the bare folder. Any doubt keys by the top itself, and
// so does a `.git` value, `commondir` text or back-link the link checks above refuse (G2).
function memoryKeyOf(top: string): string
{
    try
    {
        const dotGit = path.join(top, '.git');
        if (!fs.lstatSync(dotGit, { throwIfNoEntry: false })?.isFile()) return top;
        const text = fs.readFileSync(dotGit, 'utf8').trim();
        if (!text.startsWith('gitdir:')) return top;
        const regular = (f: string) => fs.lstatSync(f, { throwIfNoEntry: false })?.isFile();
        const value = text.slice(7).trim();
        if (unsafeLinkPath(value, top) || unsafeLinkWalk(value, top)) return top;
        const admin = path.resolve(top, value);
        if (!regular(path.join(admin, 'commondir'))) return top;
        const shared = fs.readFileSync(path.join(admin, 'commondir'), 'utf8').trim();
        if (unsafeLinkPath(shared, admin) || unsafeLinkWalk(shared, admin)) return top;
        const common = path.resolve(admin, shared);
        if (path.resolve(path.dirname(admin)) !== path.join(common, 'worktrees')) return top;
        if (!regular(path.join(admin, 'gitdir'))) return top;
        const back = fs.readFileSync(path.join(admin, 'gitdir'), 'utf8').trim();
        if (unsafeLinkPath(back, top) || unsafeLinkWalk(back, admin, top)) return top;
        if (path.sep === '/' && [top, admin, back, common].some((p) => p.includes('\\'))) return top;
        if (fs.realpathSync(path.resolve(admin, back)) !== path.join(fs.realpathSync(top), '.git')) return top;
        if (path.basename(common) !== '.git') return fs.existsSync(path.join(common, '.git')) ? top : common;
        return path.dirname(common);
    }
    catch { return top; }
}
// The default place alone, whatever a setting names: what docs mode's switch back to default would use (memory P3).
export function defaultMemoryDirs(root: string, { env = process.env, home = os.homedir(), platform = process.platform }: MemoryOpts = {}): string[]
{
    const account = accountOf(env, home);
    if (projectDirNamed(env)) return [];
    const top = gitTopOf(root, { home });
    const spelled = realpathOrSelf(top ? memoryKeyOf(top) : root).normalize('NFC');
    const name = folderNameOf(spelled);
    const projects = path.join(account, 'projects');
    if (name.length <= MEMORY_NAME_MAX) return [path.join(projects, name, 'memory')];
    const head = `${name.slice(0, MEMORY_NAME_MAX)}-`;
    const exact = path.join(projects, `${head}${memoryNameHash(spelled)}`, 'memory');
    if (platform !== 'win32') return [exact];
    // Claude Code names the folder from the cwd as TYPED, and on Windows that case need not be the real one (probe A5),
    // so neither the name's case nor its hash is known there: every `<first 200>-*` folder is listed, case ignored - but
    // an ancestor's own computed folder, which a workspace child shares the first 200 with, is never this project's.
    const ancestors = new Set();
    for (let up = path.dirname(spelled); up !== path.dirname(up); up = path.dirname(up))
    {
        if (folderNameOf(up).length <= MEMORY_NAME_MAX) break;
        ancestors.add(`${head}${memoryNameHash(up)}`.toLowerCase());
    }
    let names: string[] = [];
    try { names = fs.readdirSync(projects).filter((n) => n.toLowerCase().startsWith(head.toLowerCase()) && n.length > head.length && !ancestors.has(n.toLowerCase())); }
    catch { /* no projects folder yet */ }
    const listed = names.sort().map((n) => path.join(projects, n, 'memory'));
    return listed.some((d) => d.toLowerCase() === exact.toLowerCase()) ? listed : [exact, ...listed];
}
// The settings.local.json Claude Code reads in a git repository (settings docs, 'Where Claude Code keeps the local file
// in a git repository', v2.1.211): the repository root's - a linked worktree's main checkout's - for every sub-folder;
// on Windows the start folder's. Null where no file is vouched for: no repository, one rooted at home (gitTopOf gives
// ''), and a start folder below the top on Windows - a file there may be an archive's, dropped into the repository.
export function localSettingsFile(root: string, { home = os.homedir(), platform = process.platform }: { home?: string | undefined, platform?: string | undefined } = {}): string | null
{
    const top = gitTopOf(root, { home });
    if (!top) return null;
    if (platform === 'win32') return dirKey(top) === dirKey(root) ? path.join(root, '.claude', 'settings.local.json') : null;
    return path.join(worktreeMain(top) || top, '.claude', 'settings.local.json');
}
// The mode file: the local file Claude Code reads for this folder, else the folder's own (no repository, Windows below the top).
export const modeFile = (root: string, opts?: { home?: string | undefined, platform?: string | undefined }): string => localSettingsFile(root, opts) || path.join(path.resolve(root), '.claude', 'settings.local.json');
// R171: a start folder's settings.local.json that Claude Code 2.1.211+ no longer keeps there (it keeps the file at the
// repository root, localSettingsFile) and that sets autoMemoryDirectory: { file, dir, rootFile }, else null. Claude Code
// still reads the older file while the root one sets no key, but the write guard trusts only the root file, so the
// install, the audit and the guard name the move. Windows keeps the start folder's file: never one there. `dir` is read
// by memoryDirNamed.
// R171's review: a file the repository supplies - under a symlinked .claude, or one `tracked(file)` (the caller's git check;
// this file spawns nothing) says git tracks - is never offered as a move into the trusted root file, nor a folder that
// holds the project or the home folder, which the write guard never opens. `rootSets`: the root file sets its own key,
// so Claude Code ignores this one and the advice is to remove it.
export function staleLocalMemory(root: string, { platform = process.platform, home = os.homedir(), tracked = () => false }: { platform?: string | undefined, home?: string | undefined, tracked?: ((file: string) => boolean) | undefined } = {}): { file: string, dir: string, rootFile: string, rootSets: boolean } | null
{
    try
    {
        if (platform === 'win32') return null;
        const rootFile = localSettingsFile(root, { home, platform });
        if (!rootFile || dirKey(path.dirname(path.dirname(rootFile))) === dirKey(root)) return null;
        const file = path.join(root, '.claude', 'settings.local.json');
        if (fs.lstatSync(path.join(root, '.claude'), { throwIfNoEntry: false })?.isSymbolicLink()) return null;
        const valueOf = (f: string) =>
        {
            const data: unknown = JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, ''));
            const value = isPlainObject(data) ? data.autoMemoryDirectory : null;
            return typeof value === 'string' && value.trim() ? memoryDirNamed(value, home) : null;
        };
        const dir = valueOf(file);
        if (!dir) return null;
        const holds = (inner: string) => { const rel = path.relative(realpathOrSelf(dir), realpathOrSelf(inner)); return rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel); };
        if (holds(root) || holds(home) || tracked(file)) return null;
        let rootSets = false;
        try { rootSets = !!valueOf(rootFile); } catch { rootSets = false; }
        return { file, dir, rootFile, rootSets };
    }
    catch { return null; }
}
// Every such file below `top`: a breadth-first walk that enters no .git, no node_modules and no dot-folder but .claude,
// at most `maxDepth` folders down, counting every entry it reads - past `maxEntries` it stops with `cut`.
export function staleLocalMemoryFiles(top: string, { maxEntries = 20000, maxDepth = 6, platform = process.platform, home = os.homedir(), tracked = () => false }: { maxEntries?: number | undefined, maxDepth?: number | undefined, platform?: string | undefined, home?: string | undefined, tracked?: ((file: string) => boolean) | undefined } = {}): { found: NonNullable<ReturnType<typeof staleLocalMemory>>[], cut: boolean }
{
    const found: NonNullable<ReturnType<typeof staleLocalMemory>>[] = [];
    if (platform === 'win32') return { found, cut: false };
    let seen = 0;
    const queue: [string, number][] = [[top, 0]];
    for (let q = 0; q < queue.length; q++)
    {
        const [dir, depth] = (queue[q] as [string, number]);
        if (depth > 0 && fs.existsSync(path.join(dir, '.claude', 'settings.local.json')))
        {
            const hit = staleLocalMemory(dir, { platform, home, tracked });
            if (hit) found.push(hit);
        }
        if (depth >= maxDepth) continue;
        let entries;
        try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
        for (const e of entries)
        {
            if (++seen > maxEntries) return { found, cut: true };
            if (!e.isDirectory() || e.name === '.git' || e.name === 'node_modules' || (e.name.startsWith('.') && e.name !== '.claude')) continue;
            queue.push([path.join(dir, e.name), depth + 1]);
        }
    }
    return { found, cut: false };
}
// The autoMemoryDirectory set where no repo can ship it (the managed settings, the account's, a settings.local.json
// `untracked` vouches for), or null: the folder the write guard may open for the project's own memory. A project's
// settings.json, or a settings.local.json git tracks, can arrive in a clone and name any folder (~/.ssh, a sibling
// repo), so neither is trusted to widen a gate. `untracked` is the caller's: this file spawns nothing.
export function trustedMemoryDir(root: string, { env = process.env, home = os.homedir(), managed = managedSettingsFile(process.platform, env), untracked, platform = process.platform }: MemoryOpts & { untracked?: ((file: string) => boolean) | undefined } = {}): string | null
{
    return autoMemorySetting(root, { account: accountOf(env, home), home, managed, trusted: true, untracked, platform });
}
// The directories the user granted Claude Code (`permissions.additionalDirectories`) in the account's settings.json - the one
// file no repo can ship and the model cannot write inside a project. A project's settings.json or settings.local.json (the
// model can write an untracked one itself, and a clone can carry the rest) opens nothing. An entry is absolute, `~/`-rooted
// or relative to the project root, as Claude Code reads it.
export function trustedAdditionalDirs(root: string, { env = process.env, home = os.homedir() }: { env?: Env | undefined, home?: string | undefined } = {}): string[]
{
    const permissions = readObject(path.join(accountOf(env, home), 'settings.json'))?.permissions;
    const list = isPlainObject(permissions) ? permissions.additionalDirectories : undefined;
    const entries = Array.isArray(list) ? list.filter((v) => typeof v === 'string' && v.trim()).map((v) => v.trim()) : [];
    return entries.map((v) => (/^~([\\/]|$)/.test(v) ? path.join(home, v.slice(1)) : path.resolve(root, v)));
}
// R2: an ancestor's docs root from its own settings (a leftover ALFRED_CODE_DOCS_PATH, settings.local.json first), never
// the child's env, else `<its data root>/docs` - absolute.
export function docsRootOf(root: string, { env = process.env, dataRoot }: { env?: Env | undefined, dataRoot?: string | undefined } = {}): string
{
    for (const file of [path.join(root, '.claude', 'settings.local.json'), path.join(root, '.claude', 'settings.json')])
    {
        const block = readObject(file)?.env;
        const value = isPlainObject(block) ? block.ALFRED_CODE_DOCS_PATH : undefined;
        if (typeof value === 'string' && value.trim()) return path.resolve(root, value.trim());
    }
    const data = dataRoot || dataRootOf(root, { env: { CLAUDE_CONFIG_DIR: env.CLAUDE_CONFIG_DIR } });
    return path.resolve(root, ...data.split('/'), 'docs');
}
