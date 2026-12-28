// The one file of the permission-mode script that touches the outside world (scripts/permission-mode/): it reads the two
// settings files inside the script - so no command word names a credential file - and writes the one key.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { formatOf, parseJson, stringifyLike } from '../../stack/hooks/json-file.mts';
import { ACCOUNT_DIR_NAME, ACCOUNT_FILE, ACCOUNT_ONLY_MODES, CONFIG_DIR_ENV, PROJECT_DIR_NAME, PROJECT_FILE } from './constants.mts';
import { showLine, withMode } from './mode.mts';
import type { JsonObject, Mode } from './types.mts';
import { isInside } from '../core/paths.mts';
import { isPlainObject } from '../core/values.mts';

type Env = Record<string, string | undefined>;

const projectFileOf = (root: string): string => path.join(root, PROJECT_DIR_NAME, PROJECT_FILE);
const accountFileOf = (env: Env): string => path.join(env[CONFIG_DIR_ENV] || path.join(os.homedir(), ACCOUNT_DIR_NAME), ACCOUNT_FILE);

// The parsed file, or undefined when it is missing or unreadable: a mode read never fails.
function readSettings(file: string): unknown
{
    try { return parseJson(fs.readFileSync(file, 'utf8')); }
    catch { return undefined; }
}

/** The line `show` prints: the account's mode and the project's, each `unset` where the file or the key is absent or unreadable. */
export function showModes(root: string, env: Env): string
{
    return showLine(readSettings(accountFileOf(env)), readSettings(projectFileOf(root)));
}

// The write stays inside the project: a settings file or a `.claude` folder that is a link could lead it to the account's file
// or to another project, so either is refused, and so is a hard-linked file and a root that is no folder. The root itself may be a link to a plain folder.
function refuseLinks(root: string, file: string): void
{
    let realRoot: string;
    try
    {
        realRoot = fs.realpathSync(root);
        if (!fs.statSync(realRoot).isDirectory()) throw new Error('not a folder');
    }
    catch { throw new Error(`${root} is not a project folder; nothing written`); }
    for (const link of [path.join(realRoot, PROJECT_DIR_NAME), path.join(realRoot, PROJECT_DIR_NAME, PROJECT_FILE)])
    {
        let isLink = false;
        try { isLink = fs.lstatSync(link).isSymbolicLink(); }
        catch { /* absent: nothing to follow */ }
        if (isLink) throw new Error(`${path.relative(realRoot, link) || link} is a symlink; nothing written through it`);
    }
    // A hard link shares its data with the file it was made from: a write here would change that file too.
    let shared = false;
    try { const st = fs.lstatSync(file); shared = st.isFile() && st.nlink > 1; }
    catch { /* absent: nothing to share */ }
    if (shared) throw new Error(`${path.join(PROJECT_DIR_NAME, PROJECT_FILE)} shares its data with another file (a hard link); nothing written through it`);
    // Whatever the walk above missed: the folder that holds the file must still resolve under the root.
    const folder = path.dirname(file);
    if (fs.existsSync(folder) && !isInside(realRoot, fs.realpathSync(folder))) throw new Error(`${folder} resolves outside ${root}; nothing written`);
}

/** Merges `permissions.defaultMode` into the project's scope file, keeping its BOM, line ends and indent; returns the line to print. Throws, writing nothing, on an account-only mode or a file that is no JSON object. */
export function setMode(root: string, mode: Mode): string
{
    if (ACCOUNT_ONLY_MODES.includes(mode)) throw new Error(`${mode} does not take effect from a project's settings file, so set it in your account's settings.json; nothing written`);
    const file = projectFileOf(root);
    refuseLinks(root, file);
    let text: string | null = null;
    try { text = fs.readFileSync(file, 'utf8'); }
    catch (err) { if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error(`cannot read ${file}: ${(err as NodeJS.ErrnoException).code ?? (err as Error).message}`); }
    let current: unknown = {};
    if (text !== null && text.replace(/^\uFEFF/, '').trim() !== '')
    {
        try { current = parseJson(text); }
        catch { throw new Error(`${file} is not valid JSON; left as it is`); }
    }
    if (!isPlainObject(current)) throw new Error(`${file} is not a JSON object; left as it is`);
    const next = withMode(current as JsonObject, mode);
    if (next === null) throw new Error(`permissions in ${file} is not an object; left as it is`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, stringifyLike(next, formatOf(text)));
    return `permission mode: ${mode} written to ${path.join(PROJECT_DIR_NAME, PROJECT_FILE)}`;
}
