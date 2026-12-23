// The warning for a node that rests on one nvm version folder: `nvm uninstall` of that version removes the node every
// alfred-code hook starts with. Values in, a line or null out; the hook and the installer inject `exists`, and `nvmDir`
// (NVM_DIR), `realpath`, `read` and `list` default to the environment and the disk, as a custom NVM_DIR and a
// symlinked HOME need. A default alias that starts the running version needs no line. A node reached through
// `<nvm dir>/current/bin` is warned too: each `nvm use` moves that one link for every shell.
import fs from 'node:fs';
import path from 'node:path';
import { WIN32, PATH_DELIMITER, NVM_DIR_REL, NVM_VERSIONS_REL, NVM_CURRENT_BIN_REL, NODE_BIN, VERSION_FOLDER, NVM_HOME_BASE, NVM_ALIAS_REL, NVM_DEFAULT_ALIAS, NVM_NEWEST_ALIAS, NVM_STABLE_ALIAS, NVM_ALIAS_STEPS, NO_SUCH_FILE, INSTALLED_VERSION, VERSION_PREFIX, WARNING, CURRENT_LINK_WARNING } from './node-path-constants.mts';

type Realpath = (value: string) => unknown;
type ReadFile = (file: string) => unknown;
type ListDir = (dir: string) => unknown;
interface NvmRoot { dir: string; base: string }
// The inputs a caller may hand in: each is checked at run time, so a value of the wrong kind gives no line.
export interface NvmPathInput
{
    execPath?: string | undefined; pathEnv?: string | undefined; home?: string | undefined; platform?: string | undefined;
    exists?: ((file: string) => unknown) | undefined; nvmDir?: string | undefined; realpath?: Realpath | undefined;
    read?: ReadFile | undefined; list?: ListDir | undefined;
}

function realpathOrSame(value: string): string
{
    try { return fs.realpathSync(value); } catch { return value; }
}

const readText = (file: string): string => fs.readFileSync(file, 'utf8');
const listNames = (dir: string): string[] => fs.readdirSync(dir);

function realOf(realpath: Realpath, value: string): string
{
    try
    {
        const real = realpath(value);
        return typeof real === 'string' && real ? real : value;
    }
    catch { return value; }
}

// Every spelling of the nvm folders this run can name: under the home and the NVM_DIR value, each as written and as
// the disk resolves it. `base` is how the warning names the folder.
function nvmRoots(home: string, nvmDir: unknown, realpath: Realpath): NvmRoot[]
{
    const named: NvmRoot[] = [{ dir: path.posix.join(home, NVM_DIR_REL), base: NVM_HOME_BASE }];
    if (typeof nvmDir === 'string' && nvmDir)
    {
        const dir = path.posix.normalize(nvmDir).replace(/\/$/, '');
        named.push({ dir, base: dir });
    }
    const roots: NvmRoot[] = [];
    for (const { dir, base } of named)
        for (const spelled of [dir, realOf(realpath, dir)])
            if (!roots.some((root) => root.dir === spelled)) roots.push({ dir: spelled, base });
    return roots;
}

function versionFolderOf(execPath: unknown, roots: NvmRoot[], realpath: Realpath): { version: string; base: string; dir: string } | null
{
    if (typeof execPath !== 'string') return null;
    for (const spelled of [execPath, realOf(realpath, execPath)])
    {
        for (const { dir, base } of roots)
        {
            const prefix = `${path.posix.join(dir, NVM_VERSIONS_REL)}/`;
            if (!spelled.startsWith(prefix)) continue;
            const rest = spelled.slice(prefix.length).split('/');
            const [version] = rest;
            if (rest.length > 1 && version !== undefined && VERSION_FOLDER.test(version) && version !== '..') return { version, base, dir };
        }
    }
    return null;
}

// Whether the first PATH entry that holds a node is nvm's current link: a link further down starts nothing.
function currentLinkLeads(pathEnv: unknown, roots: NvmRoot[], exists: unknown): boolean
{
    if (typeof pathEnv !== 'string' || typeof exists !== 'function') return false;
    const currentBins = roots.map(({ dir }) => path.posix.join(dir, NVM_CURRENT_BIN_REL));
    for (const entry of pathEnv.split(PATH_DELIMITER))
    {
        if (!entry) continue;
        const spelled = path.posix.normalize(entry).replace(/\/$/, '');
        try { if (!exists(`${spelled}/${NODE_BIN}`)) continue; } catch { continue; /* unreadable: no node found here */ }
        return currentBins.includes(spelled);
    }
    return false;
}

// The first line of an alias file that says something, with its comment gone.
function aliasValue(text: unknown): string
{
    if (typeof text !== 'string') return '';
    return text.split('\n').map((line) => line.replace(/#.*/, '').trim()).find(Boolean) ?? '';
}

// Where the chain of alias files from 'default' ends: a value that names no further alias file. Null for no default, an
// empty alias, a loop, a chain past the step limit and a read that fails for another reason than 'no such file'.
function defaultAliasValue(dir: string, read: ReadFile): string | null
{
    const seen = new Set<string>();
    let name = NVM_DEFAULT_ALIAS;
    for (let step = 0; step <= NVM_ALIAS_STEPS; step += 1)
    {
        if (seen.has(name) || name.split('/').includes('..')) return null;
        seen.add(name);
        let text: unknown;
        try { text = read(path.posix.join(dir, NVM_ALIAS_REL, name)); }
        catch (error)
        {
            const missing = (error as NodeJS.ErrnoException | null)?.code === NO_SUCH_FILE;
            return missing && name !== NVM_DEFAULT_ALIAS ? name : null;
        }
        name = aliasValue(text);
        if (!name) return null;
    }
    return null;
}

function newestOf(versions: string[]): string | null
{
    const parts = (version: string): number[] => (INSTALLED_VERSION.exec(version) ?? []).slice(1).map(Number);
    const sorted = versions.toSorted((a, b) =>
    {
        const [left, right] = [parts(a), parts(b)];
        const at = left.findIndex((part, index) => part !== right[index]);
        return at < 0 ? 0 : (left[at] ?? 0) - (right[at] ?? 0);
    });
    return sorted.at(-1) ?? null;
}

// The version folder nvm's default starts in a new shell, or null where this cannot tell.
export function nvmDefaultVersion(dir: string, read: ReadFile = readText, list: ListDir = listNames): string | null
{
    const value = defaultAliasValue(dir, read);
    if (value === null) return null;
    const prefix = VERSION_PREFIX.exec(value)?.[1];
    if (value !== NVM_NEWEST_ALIAS && value !== NVM_STABLE_ALIAS && prefix === undefined) return null;
    let names: unknown;
    try { names = list(path.posix.join(dir, NVM_VERSIONS_REL)); }
    catch { return null; }
    if (!Array.isArray(names)) return null;
    const installed = names.filter((name): name is string => typeof name === 'string' && INSTALLED_VERSION.test(name));
    return newestOf(prefix === undefined ? installed : installed.filter((name) => `${name}.`.startsWith(`v${prefix}.`)));
}

export function nvmPathWarning({ execPath, pathEnv, home, platform, exists, nvmDir = process.env.NVM_DIR, realpath = realpathOrSame, read = readText, list = listNames }: NvmPathInput = {}): string | null
{
    if (platform === WIN32) return null;
    if (typeof home !== 'string' || !home) return null;
    const roots = nvmRoots(home, nvmDir, realpath);
    const found = versionFolderOf(execPath, roots, realpath);
    if (!found) return null;
    if (currentLinkLeads(pathEnv, roots, exists)) return CURRENT_LINK_WARNING(found.version, found.base);
    return nvmDefaultVersion(found.dir, read, list) === found.version ? null : WARNING(found.version, found.base);
}
