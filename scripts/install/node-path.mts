// The warning for a node that rests on one nvm version folder: `nvm uninstall` of that version removes the node every
// alfred-code hook starts with. Values in, a line or null out; the hook and the installer inject `exists`, and `nvmDir`
// (NVM_DIR) and `realpath` default to the environment and the disk, as a custom NVM_DIR and a symlinked HOME need.
// A node reached through `<nvm dir>/current/bin` (nvm makes the link on `nvm use` with NVM_SYMLINK_CURRENT=true) survives it.
import fs from 'node:fs';
import path from 'node:path';
import { WIN32, PATH_DELIMITER, NVM_DIR_REL, NVM_VERSIONS_REL, NVM_CURRENT_BIN_REL, NODE_BIN, VERSION_FOLDER, NVM_HOME_BASE, WARNING } from './node-path-constants.mts';

type Realpath = (value: string) => unknown;
interface NvmRoot { dir: string; base: string }
// The inputs a caller may hand in: each is checked at run time, so a value of the wrong kind gives no line.
export interface NvmPathInput
{
    execPath?: string | undefined; pathEnv?: string | undefined; home?: string | undefined; platform?: string | undefined;
    exists?: ((file: string) => unknown) | undefined; nvmDir?: string | undefined; realpath?: Realpath | undefined;
}

function realpathOrSame(value: string): string
{
    try { return fs.realpathSync(value); } catch { return value; }
}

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

function versionFolderOf(execPath: unknown, roots: NvmRoot[], realpath: Realpath): { version: string; base: string } | null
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
            if (rest.length > 1 && version !== undefined && VERSION_FOLDER.test(version) && version !== '..') return { version, base };
        }
    }
    return null;
}

function currentLinkHoldsNode(pathEnv: unknown, roots: NvmRoot[], exists: unknown): boolean
{
    if (typeof pathEnv !== 'string' || typeof exists !== 'function') return false;
    const currentBins = roots.map(({ dir }) => path.posix.join(dir, NVM_CURRENT_BIN_REL));
    for (const entry of pathEnv.split(PATH_DELIMITER))
    {
        if (!entry) continue;
        const spelled = path.posix.normalize(entry).replace(/\/$/, '');
        if (!currentBins.includes(spelled)) continue;
        try { if (exists(`${spelled}/${NODE_BIN}`)) return true; } catch { /* unreadable: no node found here */ }
    }
    return false;
}

export function nvmPathWarning({ execPath, pathEnv, home, platform, exists, nvmDir = process.env.NVM_DIR, realpath = realpathOrSame }: NvmPathInput = {}): string | null
{
    if (platform === WIN32) return null;
    if (typeof home !== 'string' || !home) return null;
    const roots = nvmRoots(home, nvmDir, realpath);
    const found = versionFolderOf(execPath, roots, realpath);
    if (!found) return null;
    return currentLinkHoldsNode(pathEnv, roots, exists) ? null : WARNING(found.version, found.base);
}
