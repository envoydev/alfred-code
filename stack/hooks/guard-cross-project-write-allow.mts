// guard-cross-project-write-allow.mts - the folders the USER lists as open past the workspace: ALFRED_CODE_ALLOW_WRITE_OUTSIDE, and the AllowWriteOutside key of the
// project's own variables.json. The env list keeps today's handling exactly. The key opens folders only while git does not track the file, and each of its
// entries passes the layout engine's refusal rule first (a root, the home folder, an account folder, the plugins' code, the project's own parent).
// Every value it reads is a field of the per-run cell (guard-cross-project-write-state.mts); the part keeps no state of its own.
import fs from 'node:fs';
import path from 'node:path';
import type { AllowRefusalContext } from './layout-variables-json.mts';
import { fold, layout, layoutReader, real } from './guard-cross-project-write-base.mts';
import { expandTilde, HOME } from './guard-cross-project-write-helpers.mts';
import { inside, realish } from './guard-cross-project-write-roots.mts';
import { nativePath, resolveOn } from './shell-writes-constants.mts';
import { guardCrossProjectWriteState } from './guard-cross-project-write-state.mts';
import { variablesTrust } from './variables-trust.mts';
import type { VariablesTrust } from './variables-trust.mts';

const A_RELATIVE_PATH = 'a relative path';
export interface UserAllowances { opened: string[]; refused: Array<{ entry: string; why: string }>; ignored: VariablesTrust | null }

// The env list, as the guard has always read it: split on the path delimiter, trimmed, `~` expanded, resolved to the real path.
export const envAllow = (envValue: string | undefined): string[] => (envValue || '').split(path.delimiter).map((s) => s.trim()).filter(Boolean).map(expandTilde).map(realish);
const isFolder = (target: string): boolean => { try { return fs.statSync(target).isDirectory(); } catch { return false; } };
// The real path of each `.claude` and `.claude-*` folder in the home folder, from one listing: a link to an inactive account elsewhere is then
// known by where it leads, which the `~/.claude-` prefix cannot say. A `.claude-*` name that is no folder (a link to a file, a link that leads nowhere)
// is no account. A listing that fails leaves the literal spellings alone.
function homeAccountFolders(): string[]
{
    try
    {
        return fs.readdirSync(HOME).filter((name) => name === '.claude' || (name.startsWith('.claude-') && isFolder(path.join(HOME, name)))).map((name) => realish(path.join(HOME, name)));
    }
    catch { return []; }
}
export function refusalContext(): AllowRefusalContext
{
    const state = guardCrossProjectWriteState;
    const home = HOME ? realish(HOME) : '';
    const linked = HOME ? homeAccountFolders() : [];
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
// One key entry: its real path, or the reason it is refused. An entry that is no absolute path here is judged as written, so the form rule can name it.
// The one resolve-and-refuse step: the guard's merge below and status (scripts/variables-env.mts, through withGuardFacts) both call it, so they never disagree.
export function keyEntry(entry: string, ctx: AllowRefusalContext): { real: string } | { why: string }
{
    const native = guardCrossProjectWriteState.nativePath(expandTilde(entry));
    if (!path.isAbsolute(native)) return { why: layoutReader().allowOutsideRefusal(native, ctx) ?? A_RELATIVE_PATH };
    const resolved = realish(native);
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
// Runs `body` with the cell holding what the guard's setup gives it for a session in `root` - the native-path and drive-anchor steps shell-writes.mts gives
// it, empty path memos, the root's real path, the plugin facts - and puts the cell back after. Status uses it to call keyEntry and refusalContext as the guard does.
const FACT_FIELDS = ['ROOT', 'nativePath', 'resolveOn', 'realishSeen', 'realExisting', 'linkHere', 'PLUGIN_TREES', 'PLUGIN_ROOT'] as const;
export function withGuardFacts<T>(root: string, body: () => T): T
{
    const cell = guardCrossProjectWriteState;
    const saved = FACT_FIELDS.map((field) => [field, cell[field]] as const);
    try
    {
        Object.assign(cell, { nativePath, resolveOn, realishSeen: new Map(), linkHere: new Map(), realExisting: new Map(), ROOT: real(root), PLUGIN_TREES: [], PLUGIN_ROOT: null });
        const facts = pluginFacts();
        Object.assign(cell, { PLUGIN_TREES: facts.trees, PLUGIN_ROOT: facts.root });
        return body();
    }
    finally { for (const [field, value] of saved) (cell as Record<string, unknown>)[field] = value; }
}

// `opened` holds real paths, the env entries first in their order and then the key's, each folder once. A folder that holds the project would swallow the
// gate (every sibling would sit inside it), so the merged list drops it, as the guard's lists always have.
export function userAllowances(envValue: string | undefined, file: { entries: readonly string[]; file: string | null }, trust: (file: string) => VariablesTrust = variablesTrust): UserAllowances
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
        try { own = ownAllowOf(envValue, () => (layout ? layout.allowOutsideOf(cell.ROOT) : NO_KEY)).filter((d) => !inside(cell.ROOT, d)); }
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

// The folders the guard opens past the workspace: the env list, and the key's part where git leaves the file untracked. Any throw in the merge - the file read,
// the git check, the env steps, the containment filter - opens nothing from the key and leaves the env list as it was before the key existed.
export function ownAllowOf(envValue: string | undefined, readFile: () => { entries: readonly string[]; file: string | null }, merge: typeof userAllowances = userAllowances): string[]
{
    try { return merge(envValue, readFile()).opened; }
    catch { return envAllow(envValue); }
}
