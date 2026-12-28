// guard-cross-project-write-allow.mts - the folders the USER lists as open past the workspace: ALFRED_CODE_ALLOW_WRITE_OUTSIDE, and the AllowWriteOutside key of the
// project's own variables.json. The env list keeps today's handling exactly. The key opens folders only while git does not track the file, and each of its
// entries passes the layout engine's refusal rule first (a root, the home folder, an account folder, the plugins' code, the project's own parent).
// Every value it reads is a field of the per-run cell (guard-cross-project-write-state.mts); the part keeps no state of its own.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import type { AllowRefusalContext } from './layout-types.mts';
import { fold, layout, layoutReader, real } from './guard-cross-project-write-base.mts';
import { withoutDataAlias } from './layout-data-volume.mts';
import { expandTilde, HOME } from './guard-cross-project-write-helpers.mts';
import { inside, realish } from './guard-cross-project-write-roots.mts';
import { guardCrossProjectWriteState } from './guard-cross-project-write-state.mts';
import type { VariablesTrust } from './variables-trust.mts';
const require = createRequire(import.meta.url);

const A_RELATIVE_PATH = 'a relative path';
// The tracked-file verdict, from variables-trust.mts loaded on use: an install without that file gives 'unknown' (the key opens nothing, the guard asks as it does
// with no key), where a static import would end the guard at load with exit 1 - which Claude Code treats as non-blocking.
// `load` is the seam a test hands a module that throws.
type TrustModule = Pick<typeof import('./variables-trust.mts'), 'variablesTrust'>;
// `root` is the session's project root: no folder between it and the file may be a link (see variables-trust.mts linkOnTheWay).
export function trustOf(file: string, load: () => TrustModule = () => require('./variables-trust.mts') as TrustModule, root: string = guardCrossProjectWriteState.ROOT): VariablesTrust
{
    try { return load().variablesTrust(file, { root }); }
    catch { return 'unknown'; }
}
export interface UserAllowances { opened: string[]; refused: Array<{ entry: string; why: string }>; ignored: VariablesTrust | null }

// The env list, as the guard has always read it: split on the path delimiter, trimmed, `~` expanded, resolved to the real path.
export const envAllow = (envValue: string | undefined): string[] => (envValue || '').split(path.delimiter).map((s) => s.trim()).filter(Boolean).map(expandTilde).map(realish);
// Whether a path is a folder. A path that is not there, or no folder, is no; any other failure (EACCES) throws, since a name that cannot be judged may be an account.
const NOT_THERE = ['ENOENT', 'ENOTDIR', 'ELOOP'];
const isFolder = (target: string): boolean =>
{
    try { return fs.statSync(target).isDirectory(); }
    catch (error) { if (NOT_THERE.includes((error as NodeJS.ErrnoException).code ?? '')) return false; throw error; }
};
// The real path of each `.claude` and `.claude-*` folder in the home folder, from one listing: a link to an inactive account elsewhere is then
// known by where it leads, which the `~/.claude-` prefix cannot say. A `.claude-*` name that is no folder (a link to a file, a link that leads nowhere)
// is no account. A home folder that is not there holds none. Any other failed listing throws (whole-branch review M1): the refusals cannot be judged, so
// userAllowances opens nothing from the key.
function homeAccountFolders(list: (dir: string) => string[]): string[]
{
    let names: string[];
    try { names = list(HOME); }
    catch (error) { if (NOT_THERE.includes((error as NodeJS.ErrnoException).code ?? '')) return []; throw error; }
    return names.filter((name) => name === '.claude' || (name.startsWith('.claude-') && isFolder(path.join(HOME, name)))).map((name) => realish(path.join(HOME, name)));
}
// `list` is the seam a test hands a reader that throws.
export function refusalContext(list: (dir: string) => string[] = (dir) => fs.readdirSync(dir)): AllowRefusalContext
{
    const state = guardCrossProjectWriteState;
    const home = HOME ? realish(HOME) : '';
    const linked = HOME ? homeAccountFolders(list) : [];
    return {
        root: state.ROOT,
        home: home === path.parse(home).root ? '' : home,
        accountDirs: [...[HOME ? path.join(HOME, '.claude') : '', process.env.CLAUDE_CONFIG_DIR || ''].filter(Boolean).map(expandTilde).map(realish), ...linked],
        accountPrefix: HOME ? real(HOME) + path.sep + '.claude-' : null,
        pluginTrees: [...state.PLUGIN_TREES, ...linked.map((account) => realish(path.join(account, 'plugins')))],
        pluginRoot: state.PLUGIN_ROOT,
        fold,
    };
}
// Whole-branch review I3: a listed folder that does not exist yet, or one the session removed, can be made a link to another folder, and the entry then resolves there on
// every call. An entry whose real path on disk is another spelling than its own opens nothing; a folder that is not there has no real path and is no verdict.
const ALLOW_REFUSED_LINK = 'a path that is, or sits behind, a link - list the folder\'s real path';
// The entry and every folder above it, by lstat: a link to a path that does not exist yet has no real path, and a write to the entry creates its target.
// 'Not there' is no verdict; any other failure throws, since a name that cannot be judged may be a link.
function linkAtOrAbove(native: string): boolean
{
    for (let dir = path.resolve(native); ; dir = path.dirname(dir))
    {
        try { if (fs.lstatSync(dir).isSymbolicLink()) return true; }
        catch (error) { if (!['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error; }
        if (path.dirname(dir) === dir) return false;
    }
}
const ALLOW_REFUSED_UNREAD = 'a path that cannot be read, so it cannot be judged';
// Why an entry's spelling opens nothing, or null.
function spellingRefusal(native: string): string | null
{
    try { return linkAtOrAbove(native) || leadsElsewhere(native) ? ALLOW_REFUSED_LINK : null; }
    catch { return ALLOW_REFUSED_UNREAD; }
}
function leadsElsewhere(native: string): boolean
{
    let onDisk: string;
    try { onDisk = fs.realpathSync.native(native); } catch { return false; }
    // macOS and Windows open a name in another case or Unicode form as the same file, so those are one spelling; a link is linkAtOrAbove's answer, not this compare's.
    const caseless = process.platform === 'darwin' || process.platform === 'win32';
    const plain = (p: string): string => { const name = withoutDataAlias(path.resolve(p)).normalize('NFC'); return caseless ? name.toLowerCase() : name; };
    return plain(onDisk) !== plain(native);
}
// One key entry: its real path, or the reason it is refused. An entry that is no absolute path here is judged as written, so the form rule can name it.
// The one resolve-and-refuse step: the guard's merge below and status (scripts/variables-env.mts, through withGuardFacts) both call it, so they never disagree.
export function keyEntry(entry: string, ctx: AllowRefusalContext): { real: string } | { why: string }
{
    const native = guardCrossProjectWriteState.nativePath(expandTilde(entry));
    if (!path.isAbsolute(native)) return { why: layoutReader().allowOutsideRefusal(native, ctx) ?? A_RELATIVE_PATH };
    const spelled = spellingRefusal(native);
    if (spelled !== null) return { why: spelled };
    const resolved = withoutDataAlias(realish(native));
    const why = layoutReader().allowOutsideRefusal(resolved, ctx);
    return why === null ? { real: resolved } : { why };
}
// THE INSTALLED PLUGINS' OWN CODE, as the guard's setup sets it on the cell (command.mts): each account's `plugins` folder and the running plugin's root.
// One home, so the setup and status hold the same facts. Reads `nativePath` and the real-path memo of the cell.
export function pluginFacts(): { trees: string[]; root: string | null }
{
    const trees = [...new Set([HOME ? path.join(HOME, '.claude') : '', process.env.CLAUDE_CONFIG_DIR || '']
        .filter(Boolean).map((d) => realish(path.join(expandTilde(d), 'plugins'))))];
    const root = process.env.CLAUDE_PLUGIN_ROOT ? realish(guardCrossProjectWriteState.nativePath(expandTilde(process.env.CLAUDE_PLUGIN_ROOT))) : null;
    return { trees, root };
}

// `opened` holds real paths, the env entries first in their order and then the key's, each folder once. A folder that holds the project would swallow the
// gate (every sibling would sit inside it), so the merged list drops it, as the guard's lists always have.
export function userAllowances(envValue: string | undefined, file: { entries: readonly string[]; file: string | null }, trust: (file: string) => VariablesTrust = trustOf): UserAllowances
{
    const merged = envAllow(envValue);
    const refused: UserAllowances['refused'] = [];
    let ignored: VariablesTrust | null = null;
    if (file.entries.length > 0 && file.file !== null)
    {
        try
        {
            const verdict = trust(file.file);
            if (verdict !== 'untracked') ignored = verdict;
            else
            {
                const ctx = refusalContext();
                const kept: string[] = [];
                const dropped: UserAllowances['refused'] = [];
                for (const entry of file.entries)
                {
                    const one = keyEntry(entry, ctx);
                    if ('why' in one) dropped.push({ entry, why: one.why }); else kept.push(one.real);
                }
                merged.push(...kept); // only a whole pass adds: a throw above leaves the env list alone
                refused.push(...dropped);
            }
        }
        catch { ignored = 'unknown'; } // a throw in the git check or the merge opens nothing from the key; the env list stands
    }
    const seen = new Set<string>();
    const opened = merged.filter((d) => !inside(guardCrossProjectWriteState.ROOT, d) && !seen.has(fold(d)) && Boolean(seen.add(fold(d))));
    return { opened, refused, ignored };
}

const NO_KEY = { entries: [] as string[], file: null };
// OWN_ALLOW (the user's folders: the env list, then the key's) and effectiveAllow (the built-in roots, then OWN_ALLOW) on the state cell, each resolved on its first
// read: a call that stays in the project reads no variables.json and asks git nothing, and `keyResolved` says whether the key's part has been resolved.
// A throw anywhere in the resolve leaves nothing open from it - the guard asks as it does with no list.
export function lazyAllowances(builtIns: string[], envValue: string | undefined): void
{
    const cell = guardCrossProjectWriteState;
    let own: string[] | null = null;
    let effective: string[] | null = null;
    const resolve = (): string[] =>
    {
        if (own !== null) return own;
        cell.keyResolved = true;
        // The list is read lazily, so it can be read while a link-only target holds its own place in `linkHere` (command.mts seedLinkAt). That place is for that
        // target alone: held here, an allowance naming the link would resolve to the link and not to where it leads. The list resolves as it did at setup, with none held.
        const held = cell.linkHere;
        cell.linkHere = new Map();
        try { own = [...ownAllowOf(envValue, () => (layout ? layout.allowOutsideOf(cell.ROOT) : NO_KEY)), ...planFolders(['write'])].filter((d) => !inside(cell.ROOT, d)); }
        catch { own = []; }
        finally { cell.linkHere = held; }
        return own;
    };
    const replaceable = (name: 'OWN_ALLOW' | 'effectiveAllow', get: () => string[]): void =>
    {
        // A set turns the field into a plain value, which is how a test hands in its own list.
        const set = (value: string[]): void => { Object.defineProperty(cell, name, { value, writable: true, enumerable: true, configurable: true }); };
        Object.defineProperty(cell, name, { get, set, enumerable: true, configurable: true });
    };
    cell.keyResolved = false;
    replaceable('OWN_ALLOW', resolve);
    replaceable('effectiveAllow', () => effective ??= [...builtIns, ...resolve()]);
}

// The folders the `Outside:` lines of the session's approved plan open (away-acts-plan.mts), each by the key's own refusal
// rule. A module that is not there, or any throw, gives none.
export function planFolders(kinds: readonly string[]): string[]
{
    try
    {
        const { namesPlace, openLines } = require('./away-acts-plan.mts') as typeof import('./away-acts-plan.mts');
        const lines = openLines(guardCrossProjectWriteState.payload).filter((one) => kinds.includes(one.kind));
        if (!lines.length) return [];
        const ctx = refusalContext();
        const { namedPlace } = require('./away-acts-places.mts') as typeof import('./away-acts-places.mts');
        const { credentialByName } = require('./guard-secret-value-command.mts') as typeof import('./guard-secret-value-command.mts');
        const { GIT_DIR_RE } = require('./away-acts-reads-constants.mts') as typeof import('./away-acts-reads-constants.mts');
        // The key takes a credential folder the user wrote there; a plan's line opens none, nor one inside its folder.
        const { realAhead } = require('./away-acts-places.mts') as typeof import('./away-acts-places.mts');
        const { alwaysAsks, startsSomething } = require('./run-made.mts') as typeof import('./run-made.mts');
        // As named and where it lands: a credential, a repository's own files, and what runs by itself.
        const forbidden = (abs: string): boolean => [abs, realAhead(abs)].some((file) => namedPlace(file, credentialByName) || GIT_DIR_RE.test(file) || alwaysAsks(file) || startsSomething(file));
        return lines.flatMap((one) =>
        {
            const said = keyEntry(one.value, ctx);
            return 'real' in said && !forbidden(said.real) && !namesPlace(guardCrossProjectWriteState.payload, said.real, forbidden, one.kind === 'read') ? [said.real] : [];
        });
    }
    catch { return []; }
}

// The folders the guard opens past the workspace: the env list, and the key's part where git leaves the file untracked. Any throw in the merge - the file read,
// the git check, the env steps, the containment filter - opens nothing from the key and leaves the env list as it was before the key existed.
export function ownAllowOf(envValue: string | undefined, readFile: () => { entries: readonly string[]; file: string | null }, merge: typeof userAllowances = userAllowances): string[]
{
    try { return merge(envValue, readFile()).opened; }
    catch { return envAllow(envValue); }
}
