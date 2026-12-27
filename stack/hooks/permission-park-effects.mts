// The permission-park hook's one file that touches the world: it reads the payload, the settings scopes, package.json, the run
// book, the real paths and the local branches once, and hands the pure decision a ParkFacts. A fact that cannot be read ends
// in a throw (the caller shows the prompt as today) or in the narrow reading the decision parks on - never in a wider one.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { autoRunFor, backSince, gitSafe, guardLevel, heardLately, parkedAt, pluginWalkNow, userAway } from './hook-prelude.mts';
import { credentialByName } from './guard-secret-value-command.mts';
import { dataRoot as dataRootOf, docsRootOf, managedSettingsFile, modeFile } from './layout.mts';
import { FOLD_DEFAULT, GIT_TIMEOUT_MS, LINK_DEPTH_MAX, RUN_BOOK_NAMES } from './permission-park-constants.mts';
import { within } from './permission-park-paths.mts';
import { runBookCommands } from './permission-park-runbook.mts';
import { askRuleIn, isObject, preToolHookIn } from './permission-park-settings.mts';
import { MANAGED_DROPIN_DIR, MDM_DIR, MDM_DOMAIN, REMOTE_SETTINGS_FILE } from './session-status-constants.mts';
import { depsOf } from './session-status-base.mts';
import { managedSources } from './session-status-managed.mts';
import type { Exec } from './session-status-types.mts';
import type { Env, ParkFacts, Payload, SettingsSource } from './permission-park-types.mts';

const codeOf = (e: unknown): string => (isObject(e) && typeof e.code === 'string' ? e.code : '');
// A path that is not there: ENOENT alone. Any other error (a permission, a loop, a path part that is a file) is no answer.
const absent = (e: unknown): boolean => codeOf(e) === 'ENOENT';

// The real path of `abs`: links followed, and a tail that does not exist kept under the real path of its nearest existing
// parent. A dangling link is followed to where it points, since a write through it creates its target. Any other error throws.
function realOf(abs: string, depth = 0): string
{
    if (depth > LINK_DEPTH_MAX) throw new Error('too many links');
    const here = path.resolve(abs);
    try { return fs.realpathSync(here); }
    catch (e) { if (!absent(e)) throw e; }
    const parent = path.dirname(here);
    if (parent === here) throw new Error('no existing parent');
    const realParent = realOf(parent, depth + 1);
    let target: string | null = null;
    try { target = fs.readlinkSync(here); }
    catch (e) { if (!absent(e) && codeOf(e) !== 'EINVAL') throw e; }
    return target === null ? path.join(realParent, path.basename(here)) : realOf(path.resolve(realParent, target), depth + 1);
}

// A stat that follows links: true for a folder, false for a path that is not there, a throw for any other error.
function isDirAt(abs: string): boolean
{
    try { return fs.statSync(abs).isDirectory(); }
    catch (e) { if (absent(e)) return false; throw e; }
}

function existsAt(file: string): boolean
{
    try { fs.statSync(file); return true; }
    catch (e) { if (absent(e)) return false; throw e; }
}

// One settings scope as read: its text, null where the file is not there, false where it is there and unreadable (a folder, a denied read).
function sourceOf(file: string): SettingsSource
{
    try { return { file, text: fs.readFileSync(file, 'utf8') }; }
    catch (e) { return { file, text: codeOf(e) === 'ENOENT' || codeOf(e) === 'ENOTDIR' ? null : false }; }
}

// The managed file's drop-in folder: its .json files in name order, as managedFileTier reads them. A folder that is there and cannot be listed counts as unreadable.
function dropIns(managed: string): SettingsSource[]
{
    const dir = path.join(path.dirname(managed), MANAGED_DROPIN_DIR);
    let names: string[];
    try { names = fs.readdirSync(dir); }
    catch (e) { return codeOf(e) === 'ENOENT' || codeOf(e) === 'ENOTDIR' ? [] : [{ file: dir, text: false }]; }
    return names.filter((n) => n.endsWith('.json') && !n.startsWith('.')).sort().map((n) => sourceOf(path.join(dir, n)));
}

// The macOS MDM profiles that are there but whose tier did not read (plutil failed, or the profile is no object): each counts as
// unreadable, since the tier reader returns null for it, the same as for no profile. `files` are the plists it would read.
export function mdmGaps(tier: Record<string, unknown> | null, files: string[], exists: (file: string) => boolean): SettingsSource[]
{
    return tier === null ? files.filter(exists).map((file) => ({ file, text: false as const })) : [];
}

function mdmPlists(): string[]
{
    let user = '';
    try { user = os.userInfo().username; } catch { /* the machine profile alone, as the tier reader does */ }
    return [path.join(MDM_DIR, `${MDM_DOMAIN}.plist`), ...(user ? [path.join(MDM_DIR, user, `${MDM_DOMAIN}.plist`)] : [])];
}

// The config dir: CLAUDE_CONFIG_DIR, else ~/.claude. A relative value is no place the hook can name (it would read against the
// hook's own folder), so the facts treat it as unreadable.
const accountOf = (env: Env): string => env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');

// The settings files a person writes: the account's, the project's two and the mode file.
function settingsFiles(root: string, account: string): string[]
{
    const files = [path.join(account, 'settings.json'), path.join(root, '.claude', 'settings.json'), path.join(root, '.claude', 'settings.local.json')];
    const mode = modeFile(root);
    return files.includes(mode) ? files : [...files, mode];
}

// Every scope that can hold an ask rule or a PreToolUse hook: the account's, the project's two, the remote cache at any age (a
// stale one is likely overnight, and the status reader drops one past 24 hours), each managed tier as the status reader merges
// it, an MDM profile that did not read, and the managed file with its drop-ins read one by one (so an unparseable one counts, which
// the merge would drop). A registry read of Windows that gave no answer (a timeout) counts as unreadable; a missing key does not.
function askSources(root: string, env: Env, plists: () => string[], exec?: Exec): Array<SettingsSource | Record<string, unknown> | null>
{
    const account = accountOf(env);
    const files = settingsFiles(root, account);
    const managed = managedSettingsFile(process.platform, env);
    const unread: string[] = [];
    const tiers = managedSources(env, depsOf({ env, exec }), { policy: true, unread });
    const mdm = process.platform === 'darwin' ? mdmGaps(tiers.sources[1] ?? null, plists(), existsAt) : [];
    return [...files.map(sourceOf), sourceOf(path.join(account, REMOTE_SETTINGS_FILE)), ...tiers.sources, tiers.user, ...unread.map((file) => ({ file, text: false as const })), ...mdm, sourceOf(managed), ...dropIns(managed)];
}

// The root package.json's scripts, each a string; null where the file is missing, unreadable or holds no scripts object.
function scriptsOf(root: string): Record<string, string> | null
{
    try
    {
        const parsed: unknown = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
        if (!isObject(parsed) || !isObject(parsed.scripts)) return null;
        return Object.fromEntries(Object.entries(parsed.scripts).filter((e): e is [string, string] => typeof e[1] === 'string'));
    }
    catch { return null; }
}

// The run book's commands: both names, where each file is. A file that cannot be read adds none.
function runBookOf(awareness: string): string[][]
{
    const out: string[][] = [];
    for (const name of RUN_BOOK_NAMES)
    {
        try { for (const command of runBookCommands(fs.readFileSync(path.join(awareness, name), 'utf8'))) out.push(command); }
        catch { /* not there, or unreadable: no commands from it */ }
    }
    return out;
}

// Whether refs/heads/<name> exists. Status 0 is yes, 1 no; any other end (no repo, a timeout, no git) throws.
function localBranchIn(root: string, name: string): boolean
{
    const run = spawnSync(...gitSafe(['show-ref', '--verify', '--quiet', `refs/heads/${name}`], { cwd: root, timeout: GIT_TIMEOUT_MS, stdio: 'ignore' }));
    if (run.error || run.status === null || (run.status !== 0 && run.status !== 1)) throw new Error('git could not answer');
    return run.status === 0;
}

// Whether the payload's transcript is a file this process can open. The away reading and the plugin-walk reading both come from
// it; a missing, unreadable or folder transcript says nothing about the user, so the hook stands aside (no output).
function transcriptReadable(payload: Payload): boolean
{
    const file = payload.transcript_path;
    if (typeof file !== 'string' || file === '') return false;
    try
    {
        if (!fs.statSync(file).isFile()) return false;
        fs.closeSync(fs.openSync(file, 'r'));
        return true;
    }
    catch { return false; }
}

const textOf = (v: unknown): string => (typeof v === 'string' ? v : '');

// The facts of one PermissionRequest payload. Nothing defaults to a wide value: a root or a cwd that is missing stays '', which
// the decision's checks park on. `exec` is a test seam for the policy reads: the hook's own call passes none, and no environment
// key turns a read off here.
export function gatherFacts(payload: Payload, env: Env, plists: () => string[] = mdmPlists, exec?: Exec): ParkFacts
{
    const given = textOf(env.CLAUDE_PROJECT_DIR) || textOf(payload.cwd);
    const root = given ? realOf(given) : '';
    const modeValue = payload.permission_mode;
    // The dataRoot reader gives '.alfred' or an absolute path; its folder is resolved from the root either way.
    const dataAbs = root ? realOf(path.resolve(root, dataRootOf(env))) : '';
    const relData = root && dataAbs ? path.relative(root, dataAbs).split(path.sep).join('/') : '';
    const docsOk = Boolean(root && relData && !path.isAbsolute(relData));
    const awareness = docsOk ? path.join(docsRootOf(root, { env, dataRoot: relData }), 'awareness') : '';
    const awarenessReal = awareness ? realOf(awareness) : '';
    const account = accountOf(env);
    const accountAbsolute = path.isAbsolute(account);
    const askFiles = root && accountAbsolute ? askSources(root, env, plists, exec) : [];
    return {
        mode: modeValue === undefined || modeValue === null ? null : String(modeValue),
        tool: textOf(payload.tool_name),
        input: payload.tool_input,
        cwd: textOf(payload.cwd),
        agent: typeof payload.agent_id === 'string' && payload.agent_id !== '',
        autoRun: autoRunFor(payload, env),
        // A user who came back after this very act was parked gets the prompt the park's text promised them.
        away: transcriptReadable(payload) && userAway(payload) && !heardLately(payload) && !(guardLevel(env) !== 'low' && backSince(payload, parkedAt(payload, env))),
        level: guardLevel(env),
        walk: pluginWalkNow(payload) !== '',
        // With no project root, or a relative config dir, no scope is read and the call parks: a root of '' fails the decision's fact check.
        askRule: root && accountAbsolute ? askRuleIn(askFiles) || preToolHookIn(askFiles) : true,
        root,
        pluginFolder: root ? existsAt(path.join(root, '.claude-plugin', 'plugin.json')) : false,
        dataRoot: dataAbs,
        awarenessDir: awarenessReal && !within(dataAbs, awarenessReal, FOLD_DEFAULT, true) ? awarenessReal : null,
        // A relative config dir stays as written, so the decision's fact check fails on it and every call parks.
        settingsTargets: root && accountAbsolute ? settingsFiles(root, account).map((file) => { try { return realOf(file); } catch { return file; } }) : [],
        accountSkills: accountAbsolute ? realOf(path.join(account, 'skills')) : path.join(account, 'skills'),
        scripts: root ? scriptsOf(root) : null,
        runBook: awarenessReal ? runBookOf(awarenessReal) : [],
        credential: credentialByName,
        real: realOf,
        localBranch: (name: string): boolean => localBranchIn(root, name),
        isDir: isDirAt,
    };
}
