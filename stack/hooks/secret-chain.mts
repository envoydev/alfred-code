// secret-chain.mts - the workspace chain's secret stores, read, merged and masked in ONE place (workspace layering,
// release 2). A joined child sees each linked ancestor's store after its own: the nearest value of a key wins, and a key
// an `ignore secret <KEY>` line at or below a member names is dropped from that member up (the project's own store is
// never filtered). The secret guard's --with-sensitive and secrets-run.js read the values through here; the guard's
// denies list every store through storesOf(..., { forDeny: true }), which walks the chain whatever the kill switch says.
// An engine (HOOK_ENGINES): only Node's own modules and ./layout.js beside it.
import fs from 'fs';
import path from 'path';
import layout from './layout.js';

interface Store { file: string; root: string; rel: string; real: string; skip: Set<string> }
interface ChainStore { file: string; rel: string; skip?: Set<string> | undefined }
interface ChainOptions { env?: NodeJS.ProcessEnv }
interface StoresOptions extends ChainOptions { forDeny?: boolean }

// The two names of a project's store, `.secrets` first (secret-file-names in meta/shared-rules.json).
export const SECRET_FILES = Object.freeze(['.secrets', '.sensitive-data']);

// { KEY: value } of one store, through layout.js's dotenv reader (the `.variables` grammar is this one); {} when it
// cannot be read. guard-sensitive-data.test.mts holds the guard, data-root.js and this to one fixture.
export function readStore(file: string): Record<string, string>
{
    const read = layout.readDotenv(file);
    return read ? (read.values as Record<string, string>) : {};
}

const isFile = (f: string) => { try { return fs.statSync(f).isFile(); } catch { return false; } };
// The native realpath first, as layout.js's workspace chain takes it: the JS one keeps a Windows 8.3 short name
// (`RUNNER~1`) the chain's members never carry, and a store compared in two spellings matched nothing.
const realOf = (f: string): string => { try { return fs.realpathSync.native(f); } catch { try { return fs.realpathSync(f); } catch { return path.resolve(f); } } };
// The store files at one place: the first that exists, or with `all` every one of both names.
function filesAt(place: string, dataRoot: string, all: boolean | undefined): string[]
{
    const found = SECRET_FILES.map((name) => path.join(place, ...dataRoot.split('/'), name)).filter(isFile);
    return all ? found : found.slice(0, 1);
}

// Every store the chain holds, nearest first: [{ file, root, rel, real, skip }]. The project's own first - its checkout,
// then the main worktree (a gitignored store a new worktree lacks), as the guard's sensitiveFile - then each linked
// member's at its own data root. `skip` is the set of keys an `ignore secret` line held by the project or by a member
// nearer than this one drops. Under the kill switch the chain is the project alone, unless `forDeny`.
export function storesOf(start: string | undefined, { env = process.env, forDeny = false }: StoresOptions = {}): Store[]
{
    const at = path.resolve(start || process.cwd());
    let places = [at];
    try
    {
        const r = layout.projectRootOf(at);
        places = [...new Set([r.checkout, r.project])];
    }
    catch { /* the start directory alone */ }
    const project = places[places.length - 1];
    const stores: Store[] = [];
    // @ts-expect-error - layout.js declares dataRootOf with no parameters, so the two arguments are an error; a typed layout.js removes it
    for (const place of places) for (const file of filesAt(place, layout.dataRootOf(place, { env }), forDeny))
    {
        stores.push({ file, root: place, rel: '.', real: realOf(file), skip: new Set() });
        if (!forDeny) break;
    }
    if (!forDeny && stores.length > 1) stores.length = 1;
    if (!forDeny && !layout.workspaceOn({ env, projectRoot: project })) return stores;
    const own = layout.ownWorkspace(project, { env });
    const secretsOf = (ignores: { category: string; name: string }[]): string[] => ignores.filter((i) => i.category === 'secret').map((i) => i.name);
    const skip = new Set(secretsOf(own.ignores));
    for (const member of layout.workspaceChain(project, { env }).members)
    {
        for (const file of filesAt(member.root, member.dataRoot, forDeny)) stores.push({ file, root: member.root, rel: member.rel, real: realOf(file), skip: new Set(skip) });
        for (const name of secretsOf(member.ignores)) skip.add(name);
    }
    return stores;
}

// The merged values, { values: { KEY: value }, from: { KEY: rel } }: the nearest store's value of a key wins, a key in a
// store's `skip` is passed over there, and an unreadable store adds nothing.
export function valuesOf(stores: ChainStore[]): { values: Record<string, string>; from: Record<string, string> }
{
    const values: Record<string, string> = {};
    const from: Record<string, string> = {};
    for (const store of stores)
    {
        for (const [key, value] of Object.entries(readStore(store.file)))
        {
            if (Object.hasOwn(values, key) || (store.skip && store.skip.has(key))) continue;
            values[key] = value;
            from[key] = store.rel;
        }
    }
    return { values, from };
}

// A text with every value of `min` or more characters shown as <KEY>, longest first so a value inside another is not
// half-replaced.
export function masker(values: Record<string, unknown> | null | undefined, min = 4): (text: unknown) => string
{
    const pairs = Object.entries(values || {}).filter((pair): pair is [string, string] => typeof pair[1] === 'string' && pair[1].length >= min).sort((a, b) => b[1].length - a[1].length);
    return (text) => pairs.reduce((out, [key, value]) => out.split(value).join(`<${key}>`), String(text));
}

// The chain's stores, values and sources in one call, with the chain's own notes (a refused hop).
export function chainOf(start: string | undefined, { env = process.env }: ChainOptions = {})
{
    const stores = storesOf(start, { env });
    const { values, from } = valuesOf(stores);
    let notes: string[] = [];
    try
    {
        const project = layout.projectRootOf(path.resolve(start || process.cwd())).project;
        if (layout.workspaceOn({ env, projectRoot: project })) notes = layout.workspaceChain(project, { env }).notes;
    }
    catch { /* no chain: no note */ }
    return { stores, values, from, notes };
}
