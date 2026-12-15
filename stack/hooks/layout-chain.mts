// layout-chain.mts - the workspace chain (workspace layering, release 2): the data root of a folder, the record reader, the tree key and the
// walk up the linked members. Part of the layout engine, copied beside layout.mts (HOOK_ENGINES); layout.mts re-exports every name.
import fs from 'node:fs';
import path from 'node:path';
import * as workspaceFile from './workspace-file.mts';
import type { Env, IgnoreEntry } from './layout-plans.mts';

export interface Member { root: string; rel: string; dataRoot: string; ignores: IgnoreEntry[]; kept: string[] }
// The data root of a folder: always .alfred. The callers keep their call; nothing is read.
export const dataRootOf: (root?: string, options?: { env?: Env | undefined }) => string = () => '.alfred';
// The workspace record a data-root folder holds, through the one reader: { file, state, view } - `view` the installer's
// { parent, children, ignores }; a garbage or absent record reads as an empty view, and `file` is the path it was read from.
export function wsRead(dir: string)
{
    const read = workspaceFile.readRecord(dir);
    return { file: read.file, state: read.state, view: workspaceFile.viewOf(read.state === 'ok' ? read.record : workspaceFile.emptyRecord()) };
}
export const wsDir = (root: string, env: Env): string => path.join(root, ...dataRootOf(root, { env }).split('/'));
export const wsReal = (p: string): string =>
{
    try { return fs.realpathSync.native(p); }
    catch { try { return fs.realpathSync(p); } catch { return path.resolve(p); } }
};
// THE TREE KEY (scripts/install/workspace.mts realKey is this): one spelling per folder for every compare of the folders the installer
// and the hooks walk - the real path (macOS /tmp is /private/tmp, a Windows 8.3 name expanded), `/` separated, case-folded
// where the disk folds case by default. A path that does not exist keys as its resolved spelling. The plugin listing's
// projectPath is compared by another rule, the listing key (scripts/install/plugins-command.mts projectKey): the CLI keeps that case.
// path-key: the real path, '/' separated, case-folded on darwin, win32 and any drive-letter path - one rule for every compare of the walked folders (bug 5 of the complexity audit).
export function pathKey(p: unknown, platform: string = process.platform): string
{
    const s = String(p);
    const drive = /^[A-Za-z]:[\\/]/.test(s);
    const real = drive ? path.win32.resolve(platform === 'win32' ? wsReal(s) : s) : wsReal(s);
    const key = drive || platform === 'win32' ? real.replace(/\\/g, '/') : real.split(path.sep).join('/');
    return drive || platform === 'win32' || platform === 'darwin' ? key.toLowerCase() : key;
}
export const wsRel = (from: string, to: string): string => path.relative(from, to).split(path.sep).join('/');
const wsIsDir = (dir: string): boolean => { try { return fs.statSync(dir).isDirectory(); } catch { return false; } };
// The project's own workspace record: its parent and its ignores.
export function ownWorkspace(projectRoot: string, { env = process.env }: { env?: Env | undefined } = {}): { parent: string | null, ignores: IgnoreEntry[] }
{
    const { view } = wsRead(wsDir(wsReal(projectRoot), env));
    return { parent: view.parent, ignores: view.ignores };
}
// The linked members above a project, nearest first: { members: [{ root, rel, dataRoot, ignores, kept }], notes, ignores, garbage } -
// a member's `kept` the lines it keeps for the holder just below it (its record's `keptFor` for that child); `ignores` the project's own workspace record's, read once for the loader; `garbage` each record the walk read as not
// valid JSON, its file relative to the start, the start's own first (docs-session says each at session start); `startData`
// the start's data root when the caller already read it. A hop needs
// a strict ancestor holding a stamp whose workspace record lists this folder as a child (scripts/install/workspace.mts chain()); a note
// names the file the refused record was read from. An ancestor's record is its `.alfred`'s. The kill switch is the
// caller's to apply: this reads the chain whatever it says.
export function workspaceChain(projectRoot: string, { env = process.env, maxDepth = 8, startData }: { env?: Env | undefined, maxDepth?: number | undefined, startData?: string | undefined } = {}): { members: Member[], notes: string[], ignores: IgnoreEntry[], garbage: string[], ignoredBy: string | null }
{
    // Each folder's real path and key once per walk: a hop's parent is the next hop's current, and the realpath call is
    // most of a hop's cost (the loader walks this on every hook start).
    const reals = new Map<string, string>();
    const realOf = (p: string): string => { let real = reals.get(p); if (real === undefined) { real = wsReal(p); reals.set(p, real); } return real; };
    const keyOf = (p: string) =>
    {
        const key = realOf(p).split(path.sep).join('/');
        return process.platform === 'win32' || process.platform === 'darwin' ? key.toLowerCase() : key;
    };
    const start = realOf(projectRoot);
    const members: Member[] = [];
    const notes: string[] = [];
    const seen = new Set([keyOf(start)]);
    let current = start;
    const garbage: string[] = [];
    let { file, state, view } = wsRead(startData ? path.join(start, ...startData.split('/')) : wsDir(start, env));
    if (state === 'garbage') garbage.push(wsRel(start, file));
    const startIgnores = view.ignores;
    let ignoredBy: string | null = null;
    while (members.length < maxDepth && view.parent)
    {
        const value = view.parent;
        const refuse = (why: string) => notes.push(`!! workspace: parent ${value} in ${wsRel(start, file)} ignored - ${why}`);
        const parent = path.resolve(current, ...value.split('/'));
        const label = wsRel(start, parent) || '.';
        if (!wsIsDir(parent)) { refuse(`${label} is missing`); break; }
        const up = path.relative(keyOf(parent), keyOf(current));
        if (!up || up.startsWith('..') || path.isAbsolute(up)) { refuse(`${label} is not a folder above this one`); break; }
        if (!fs.existsSync(path.join(parent, '.claude', 'alfred-code.stamp'))) { refuse(`${label} holds no Alfred install`); break; }
        const parentData = dataRootOf(parent);
        const { file: parentFile, state: parentState, view: parentView } = wsRead(path.join(parent, ...parentData.split('/')));
        // A garbage parent record is named, never read as 'does not list this folder' - its children are unknown.
        if (parentState === 'garbage')
        {
            garbage.push(wsRel(start, parentFile));
            refuse(`${wsRel(start, parentFile)} is not valid JSON`);
            break;
        }
        // W3: a folder at or below a path the parent's record ignores takes nothing from it - the walk ends, unsaid.
        if (workspaceFile.covered(parentView.ignoredChildren, keyOf(parent), keyOf(current))) { ignoredBy = label; break; }
        const listed = parentView.children.find((c) => keyOf(path.join(parent, ...c.split('/'))) === keyOf(current));
        if (listed === undefined)
        {
            refuse(`${label} does not list this folder as a child`);
            break;
        }
        const key = keyOf(parent);
        if (seen.has(key)) { refuse(`${label} is already in the chain`); break; }
        seen.add(key);
        members.push({ root: realOf(parent), rel: label, dataRoot: parentData, ignores: parentView.ignores, kept: workspaceFile.keptLinesFor(parentView, listed) });
        current = parent;
        file = parentFile;
        view = parentView;
    }
    return { members, notes, ignores: startIgnores, garbage, ignoredBy };
}
// A JSON object as parsed: no array and no null.
export const { isPlainObject } = workspaceFile;
