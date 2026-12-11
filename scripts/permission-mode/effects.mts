// The one file of the permission-mode script that touches the outside world (scripts/permission-mode/): it reads the two
// settings files inside the script - so no command word names a credential file - and writes the one key.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { formatOf, parseJson, stringifyLike } from '../../stack/hooks/json-file.mts';
import { ACCOUNT_DIR_NAME, ACCOUNT_FILE, CONFIG_DIR_ENV, PROJECT_DIR_NAME, PROJECT_FILE } from './constants.mts';
import { isObject, showLine, withMode } from './mode.mts';
import type { JsonObject, Mode } from './types.mts';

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

/** Merges `permissions.defaultMode` into the project's scope file, keeping its BOM, line ends and indent; returns the line to print. Throws, writing nothing, on a file that is no JSON object. */
export function setMode(root: string, mode: Mode): string
{
    const file = projectFileOf(root);
    let text: string | null = null;
    try { text = fs.readFileSync(file, 'utf8'); }
    catch (err) { if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error(`cannot read ${file}: ${(err as NodeJS.ErrnoException).code ?? (err as Error).message}`); }
    let current: unknown = {};
    if (text !== null && text.replace(/^\uFEFF/, '').trim() !== '')
    {
        try { current = parseJson(text); }
        catch { throw new Error(`${file} is not valid JSON; left as it is`); }
    }
    if (!isObject(current)) throw new Error(`${file} is not a JSON object; left as it is`);
    const next = withMode(current as JsonObject, mode);
    if (next === null) throw new Error(`permissions in ${file} is not an object; left as it is`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, stringifyLike(next, formatOf(text)));
    return `permission mode: ${mode} written to ${path.join(PROJECT_DIR_NAME, PROJECT_FILE)}`;
}
