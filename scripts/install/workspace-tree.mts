// The tree above a project, the merged lists and the env a joined child gets.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import * as dataRootMod from '../../stack/mcp/data-root.mts';
import * as layout from '../../stack/hooks/layout.mts';
import * as workspaceFile from '../../stack/hooks/workspace-file.mts';
import * as brand from './brand.mts';
import { envMigrations } from './env-migrations.mts';
import { readJson } from './json-file.mts';
import * as runtime from './runtime.mts';
import * as stamp from './stamp-command.mts';
import { KEY } from './versioning/constants.mts';
import type { Env, Exec, Ignore, Member, Parent, JoinVerdict, PlanOut, EnvPlan, Ctx } from './workspace-types.mts';
import { readWorkspace, realOf, realKey, relPosix, isDir } from './workspace-record.mts';

// Call-time requires, as in workspace.mts (an import cycle).
const require = createRequire(import.meta.url);

// ------------------------------------------------------------------ the tree

export const isStamped = (dir: string): boolean => fs.existsSync(path.join(dir, '.claude', brand.BRAND.stamp));

// The nearest stamped folder above the project, as { root, rel } - never the account dir, whose `.claude/` may hold
// a stamp of its own. Walked from the real path, so a link's spelling never picks another tree.
export function findParent(projectRoot: string, { env = process.env }: { env?: Env } = {}): Parent | null
{
    const start = realOf(projectRoot);
    const accounts = new Set([realKey(stamp.accountDir(env)), realKey(path.join(os.homedir(), '.claude'))]);
    for (let dir = path.dirname(start); ; dir = path.dirname(dir))
    {
        if (dir === start) return null;
        if (!accounts.has(realKey(path.join(dir, '.claude'))) && isStamped(dir)) return { root: dir, rel: relPosix(start, dir) };
        if (path.dirname(dir) === dir) return null;
    }
}

// The real top level of the checkout holding `dir`, or null outside one.
function topOf(dir: string, exec: Exec): string | null
{
    try { return realKey(String(exec('git', ['rev-parse', '--show-toplevel'], { cwd: dir, encoding: 'utf8', stdio: 'pipe' })).trim()); }
    catch { return null; }
}

export function sameRepo(childRoot: string, parentRoot: string, { exec = runtime.execCommand }: { exec?: Exec } = {}): boolean
{
    const child = topOf(childRoot, exec);
    return child !== null && child === topOf(parentRoot, exec);
}

export const isCheckout = (projectRoot: string, { exec = runtime.execCommand }: { exec?: Exec } = {}): boolean => topOf(projectRoot, exec) === realKey(projectRoot);

// W3: the workspace above that ignores this folder - the holders, in order: the folder the record names as `parent` (or,
// with none, as `above` - a released between-tree project's root) when it is a stamped strict ancestor, then the nearest. The first whose record reads and whose ignoredChildren
// covers the folder answers { root, rel, ignored: true }, or { ..., ignored: false, why: 'same-repo' } for a folder of
// its own repository; null when none does. A garbage holder answers nothing; git is asked only once a list covers it.
export function ignoredBy(projectRoot: string, { env = process.env, exec = runtime.execCommand }: { env?: Env, exec?: Exec } = {}): { root: string, rel: string, ignored: boolean, why?: string } | null
{
    const start = realOf(projectRoot);
    const own = readWorkspace(start, { env });
    const word = own.state !== 'ok' ? null : own.view.parent || (own.view.above && own.view.above !== 'none' ? own.view.above : null);
    const named = word ? path.resolve(start, ...word.split('/')) : null;
    const nearest = findParent(start, { env });
    const up = (dir: string): string | boolean => { const rel = path.relative(realKey(dir), realKey(start)); return rel && !rel.startsWith('..') && !path.isAbsolute(rel); };
    const holders = [...(named && isStamped(named) && up(named) ? [named] : []), ...(nearest ? [nearest.root] : [])];
    for (const holder of new Set(holders.map((h) => realOf(h))))
    {
        const read = readWorkspace(holder);
        if (read.state !== 'ok' || !workspaceFile.covered(read.view.ignoredChildren, realKey(holder), realKey(start))) continue;
        const rel = relPosix(start, holder);
        return sameRepo(start, holder, { exec }) ? { root: holder, rel, ignored: false, why: 'same-repo' } : { root: holder, rel, ignored: true };
    }
    return null;
}

// W3 Task 7: why `rel` cannot be marked ignored at `projectRoot` (the root), or null. In order: no project path below the
// root (outside it, `.claude`, the data root); a spelling other than the real path read from the root (another case on a
// folding disk, a link); a folder of the root's repository, or a project that is no checkout under a root that is none
// (both read the root's skills, agents and local settings, so nothing isolates it); a folder another stamped folder holds
// (D20). A path with no folder yet is marked.
export function markRefusal(projectRoot: string, rel: string, { env = process.env, exec = runtime.execCommand }: { env?: Env, exec?: Exec } = {}): string | null
{
    const root = realOf(projectRoot);
    const first = String(rel).split('/')[0];
    const data = dataRootMod.dataRootOf({ projectDir: root }).root.split('/')[0];
    if (!workspaceFile.isChildPath(rel) || first === '.claude' || first === data) return `${rel} is not a project path below this folder`;
    const folder = path.join(root, ...rel.split('/'));
    if (!isDir(folder)) return null;
    const real = relPosix(root, realOf(folder));
    if (real !== rel) return `${rel} is ${real} on disk - a mark names the real path`;
    if (sameRepo(folder, root, { exec })) return `${rel} is part of this folder's git repository, not a project of its own - it cannot be isolated: this repository's skills, agents and local settings reach it`;
    if (isStamped(folder) && topOf(folder, exec) === null && topOf(root, exec) === null)
        return `${rel} is no git checkout of its own, and neither is this folder - it cannot be isolated: this folder's skills, agents and local settings reach it`;
    const nearest = findParent(folder, { env });
    const own = readWorkspace(folder, { env });
    const named = own.state === 'ok' && own.view.parent && realKey(path.resolve(folder, ...own.view.parent.split('/'))) === realKey(root);
    if (nearest && realKey(nearest.root) !== realKey(root) && !named)
    {
        const holder = relPosix(root, nearest.root);
        return `${rel} is held by ${holder} - mark it in ${holder}`;
    }
    return null;
}

// Whether this project may join the stamped folder above it: a project inside the parent's own repo is that repo's
// folder, not a child, a folder the workspace ignores takes nothing from it (W3), and a plain folder has no install
// record of its own to keep apart.
export function joinVerdict(projectRoot: string, { env = process.env, exec = runtime.execCommand }: { env?: Env, exec?: Exec } = {}): JoinVerdict
{
    const parent = findParent(projectRoot, { env });
    if (!parent) return { parent: null, ok: false };
    if (sameRepo(projectRoot, parent.root, { exec })) return { parent, ok: false, why: 'same-repo' };
    const by = ignoredBy(projectRoot, { env, exec });
    if (by && by.ignored) return { parent, ok: false, why: 'ignored', by: by.rel };
    if (!isCheckout(projectRoot, { exec })) return { parent, ok: false, why: 'not-a-checkout' };
    return { parent, ok: true };
}

// A stack seed: the value still at its managed-env ledger hash AND the catalog default, or an old seed a reseed migration
// moves (the update would reset it anyway - the scoring's 0 and empty list, B1 of the 2026-11-03 usage audit) - an
// installer answer off the default (`--auto-compact on`, a walk's value) is ledgered the same way and is the project's own (D5).
let catalogSeeds: Map<string, string[]> | null = null;
export function isSeed(key: string, value: unknown, rows: Record<string, string>, catalogKey: string = key): boolean
{
    if (!catalogSeeds)
    {
        const meta = path.join(import.meta.dirname, '..', '..', 'meta');
        const reseed = envMigrations(JSON.parse(fs.readFileSync(path.join(meta, 'migrations.json'), 'utf8'))).reseed;
        catalogSeeds = new Map((JSON.parse(fs.readFileSync(path.join(meta, 'environment.json'), 'utf8')) as { env: { key: string, default?: unknown }[] }).env
            .map((r): [string, string[]] => [r.key, [r.default ?? '', ...reseed.filter(([k]) => k === r.key).map(([, bad]) => bad)].map(String)]));
    }
    return Boolean(rows[key]) && rows[key] === stamp.valueHash(value) && (catalogSeeds.get(catalogKey) || []).includes(String(value));
}

// The project's ancestors through its `parent` lines, nearest first. A hop counts only to a real strict ancestor that
// holds a stamp and whose own file lists this folder as `child` (the N1 rule): project text alone can never pull an
// unrelated folder - or its secrets - into the chain. The first refused hop ends it with one `!!` note, returned for
// the caller to log (never through the installer's `note`, which counts a failure).
export function chain(projectRoot: string, { maxDepth = 8, ownDataRoot }: { maxDepth?: number, ownDataRoot?: string | null | undefined, env?: Env } = {}): { members: Member[], notes: string[], ignoredBy: string | null }
{
    const start = realOf(projectRoot);
    const members: Member[] = [];
    const notes: string[] = [];
    const seen = new Set([realKey(start)]);
    let current = start;
    let read = readWorkspace(start, { dataRoot: ownDataRoot });
    let ignoredBy: string | null = null;
    while (members.length < maxDepth && read.view.parent)
    {
        const value = read.view.parent;
        const where = read.file ? relPosix(start, read.file) : 'the workspace file';
        const refuse = (why: string) => notes.push(`!! workspace: parent ${value} in ${where} ignored - ${why}`);
        const parent = path.resolve(current, ...value.split('/'));
        const label = relPosix(start, parent) || '.';
        if (!isDir(parent)) { refuse(`${label} is missing`); break; }
        const up = path.relative(realKey(parent), realKey(current));
        if (!up || up.startsWith('..') || path.isAbsolute(up)) { refuse(`${label} is not a folder above this one`); break; }
        if (!isStamped(parent)) { refuse(`${label} holds no Alfred install`); break; }
        const parentRead = readWorkspace(parent);
        if (parentRead.state === 'garbage') { refuse(`${relPosix(start, parentRead.file)} is not valid JSON`); break; }
        // W3: layout.workspaceChain's cut - a folder the parent ignores takes nothing from it, unsaid.
        if (workspaceFile.covered(parentRead.view.ignoredChildren, realKey(parent), realKey(current))) { ignoredBy = label; break; }
        if (!parentRead.view.children.some((c) => realKey(path.join(parent, ...c.split('/'))) === realKey(current)))
        {
            refuse(`${label} does not list this folder as a child`);
            break;
        }
        const key = realKey(parent);
        if (seen.has(key)) { refuse(`${label} is already in the chain`); break; }
        seen.add(key);
        const dataRoot = dataRootMod.dataRootOf({ projectDir: parent }).root;
        members.push({ root: realOf(parent), rel: label, dataRoot, view: parentRead.view });
        current = parent;
        read = parentRead;
    }
    return { members, notes, ignoredBy };
}

// ------------------------------------------------------------------ the merged lists

// A child's set is its parent's minus what it ignores plus its own picks, as `<category> <name>` lines - the
// spelling `--add` / `--drop` take, so a delta feeds the installer's own add and drop flow unchanged.
const PLAN_KEYS = { skills: 'skill', agents: 'agent', rules: 'rule', hooks: 'hook', mcps: 'mcp' };
export const uniqSorted = (xs: string[]): string[] => [...new Set(xs)].sort();

export function planLines(plan: PlanOut | null | undefined): string[]
{
    const lines = [];
    for (const [key, line] of Object.entries(PLAN_KEYS))
        for (const name of (plan && Array.isArray(plan[key]) ? plan[key] : [])) lines.push(`${line} ${name}`);
    for (const p of (plan && Array.isArray(plan.plugins) ? plan.plugins : [])) if (p && p.name) lines.push(`plugin ${p.name}`);
    return uniqSorted(lines);
}

export function effectiveLists({ parentLines, ignores = [], own = [] }: { parentLines: string[], ignores?: Ignore[], own?: string[] }): string[]
{
    const ignored = new Set(ignores.map((i) => `${i.category} ${i.name}`));
    return uniqSorted([...parentLines.filter((l) => !ignored.has(l)), ...own]);
}

export function delta({ effective, installed }: { effective: string[], installed: string[] }): { add: string[], drop: string[] }
{
    const want = new Set(effective);
    const have = new Set(installed);
    return { add: uniqSorted(effective.filter((l) => !have.has(l))), drop: uniqSorted(installed.filter((l) => !want.has(l))) };
}

// The picks that are this child's own after a run - the stamp's `own-picks:` line, which tells an inherited item from
// one the child chose. `null` means no line. A blind read-back (the plugin listing could not be read) sees only part
// of the set, so the prior line is carried as it was.
export function ownPicksAfter({ prior, final, parentLines, added = [], blind = false }: { prior: string[] | null | undefined, final: string[], parentLines?: string[] | null | undefined, added?: string[], blind?: boolean }): string[] | null | undefined
{
    if (blind) return prior;
    const kept = new Set(final);
    const parent = new Set(parentLines || []);
    if (prior === null || prior === undefined) return uniqSorted(parentLines ? final.filter((l) => !parent.has(l)) : final);
    const grown = parentLines ? final.filter((l) => !parent.has(l)) : added;
    return uniqSorted([...prior, ...grown].filter((l) => kept.has(l)));
}

// ------------------------------------------------------------------ the env

const csv = (v: unknown): string[] => String(v ?? '').split(',').map((s) => s.trim()).filter(Boolean);

// A member outside any git repository whose value of the docs versioning key is still the stack's seed - at its ledger hash
// and on no `answered-env:` line (workspace versioning A1). An older release seeded it there; the member's own update
// removes it, and until then it is no chosen value to hand on.
export function holdsStaleSeed(member: { root: string }, value: unknown): boolean
{
    if (!(require('./docs.mts') as typeof import('./docs.mts')).outsideRepo(member.root)) return false;
    const file = stamp.stampFiles({ projectRoot: member.root }).read;
    if (!file) return false;
    const rows = (((stamp.readLedger(file) || {}).env || {})[layout.VARIABLES_LEDGER]) || {};
    return rows[KEY] === stamp.valueHash(value) && !stamp.readAnsweredEnv(file).includes(KEY);
}

// Step 5 of the loader (layout-variables.mts resolveVariables) alone: what the workspace chain hands this project, nearest member
// first, `ignore env K` lines stopping K from that member on; never a layout MEMBER_NEVER key. The docs versioning key is handed
// on like any other (workspace versioning D1) - only `ignore env` stops it, and no prune removes it from a child (D3). A
// stale seed in a member outside any git repository (holdsStaleSeed) hands nothing on; `stale`, an array, collects that
// member's `rel` for the run's one line.
export function chainValues(projectRoot: string, { env = process.env, stale }: { env?: Env, stale?: string[] } = {}): Record<string, string>
{
    const out: Record<string, string> = {};
    if (!layout.workspaceOn({ env, projectRoot })) return out;
    // The installer's own chain: a member whose data an update has not moved yet is read where it sits.
    const { members } = chain(projectRoot);
    const skip = new Set((readWorkspace(realOf(projectRoot)).view.ignores || []).filter((i) => i.category === 'env').map((i) => i.name));
    for (const member of members)
    {
        const read = layout.readVariables(layout.variablesFileOf(path.join(member.root, ...member.dataRoot.split('/'))));
        // The loader's own `valueIn`: an empty line is unset and a 3.10 name answers for its new one (until 4.0.0).
        for (const key of layout.VARIABLE_KEYS)
        {
            if (!read || layout.MEMBER_NEVER.has(key) || skip.has(key) || Object.hasOwn(out, key)) continue;
            const value = layout.valueIn(read.values, key);
            if (value === undefined) continue;
            if (key === KEY && holdsStaleSeed(member, value))
            {
                if (stale && !stale.includes(member.rel)) stale.push(member.rel);
                continue;
            }
            out[key] = value;
        }
        for (const i of member.view.ignores || []) if (i.category === 'env') skip.add(i.name);
    }
    return out;
}

// What the settings pass seeds and drops for a joined child (workspace roles and variables, D5), or null for any other
// run. A child seeds only what it owns - the catalog default for each `ignore env K` it holds - and the chain hands it
// the rest. A 2.12 child the switch joined by hand copied its parent's values (its stamp's `own-env:` line names the keys
// it set itself): each copy still at its ledger hash, and given the same value by the chain now, goes (`copies`); a copy
// the chain would answer otherwise - a parent not updated yet - stays as the child's own, so no value changes. Its
// HOOKS_OFF loses the part entries a member's settings hold (`hooksOffDrop`), which the loader merges back at load.
// A project the role answer joined while its 2.12 values still sat in settings (pruneChained's `join-prune: settings`
// stamp line - the update walk answers BEFORE the installer): each stack seed (isSeed) goes from settings as the prune
// drops it from `variables.json` (`seeds`) - never DOCS_VERSIONING or an `ignore env` key - and the workspace's value
// reaches it. The stamp the run writes carries no such line, so it prunes once.
// A project whose own file names a parent it cannot reach - the switch at 0 (frozen) or a link that does not hold - gets
// the same plan with nothing to drop: a default seeded now would shadow the chain once it reads again.
export function envPlan(ctx: Ctx): EnvPlan | null
{
    const w = ctx.workspace;
    if (!w || ctx.args.action === 'uninstall') return null;
    const linked = Boolean(w.on && w.members.length);
    const dataRoot = w.fileRoot ?? (ctx.dataInfo ? ctx.dataInfo.root : undefined);
    let view: { ignores?: Ignore[], parent?: string | null } = { ignores: w.ignores };
    if (!linked)
    {
        const read = readWorkspace(ctx.projectRoot, { env: ctx.env, dataRoot });
        // A garbage record: the plan of a project whose parent cannot be reached - no chained key seeded, so no default lands
        // in `variables.json` to shadow the chain once the record is fixed by hand.
        if (read.state === 'garbage') return { linked: false, ignored: [], copies: [], seeds: [], hooksOffDrop: [], memberEnv: {} };
        view = read.view;
    }
    if (!linked && !(view && view.parent)) return null;
    const plan: EnvPlan = { linked, ignored: (view.ignores || []).filter((i) => i.category === 'env').map((i) => i.name), copies: [], seeds: [], hooksOffDrop: [], memberEnv: {} };
    if (!linked) return plan;
    // D4 step 5 for the settings pass's own readers (the compaction windows, the memory switch): what the members hand it.
    plan.memberEnv = chainValues(ctx.projectRoot, { env: ctx.env });
    const read = stamp.stampFiles({ projectRoot: ctx.projectRoot }).read;
    const own = read ? stamp.readOwnEnv(read) : null;
    // The stack's file at every scope since mode v2 stage 2 is settings.local.json; at project and user scope an older
    // install's rows still sit in settings.json until this run's settings pass carries them there, so both are judged.
    const files = ctx.args.scope === 'local' ? ['settings.local.json'] : ['settings.json', 'settings.local.json'];
    const held = files.flatMap((file) =>
    {
        const data = readJson(path.join(ctx.claudeDir, file));
        const env = data && data.env && typeof data.env === 'object' && !Array.isArray(data.env) ? data.env : {};
        const rows = ((ctx.ledger && ctx.ledger.env) || {})[file] || {};
        return Object.entries(env).map(([key, value]) => ({ key, value, rows }));
    });
    const env = Object.fromEntries(held.map(({ key, value }) => [key, value]));
    const add = (list: string[], key: string) => { if (!list.includes(key)) list.push(key); };
    // until 4.0.0: this runs before the settings pass renames the four scoring keys, so an old key is judged as its new
    // one (the catalog, the chain) on its own ledger row, and the plan names it as the file holds it, which the pass drops.
    const newOf = Object.fromEntries(Object.entries(layout.OLD_KEYS).map(([n, o]) => [o, n]));
    if (own === null)
    {
        if (read && stamp.readJoinPrune(read))
            for (const { key, value, rows } of held)
            {
                const name = newOf[key] || key;
                if (layout.VARIABLE_KEYS.includes(name) && !layout.MEMBER_NEVER.has(name) && !layout.CHAIN_PRUNE_NEVER.has(name) && !plan.ignored.includes(name)
                    && isSeed(key, value, rows, name)) add(plan.seeds, key);
            }
        return plan;
    }
    const chained = plan.memberEnv;
    for (const { key, value, rows } of held)
    {
        const name = newOf[key] || key;
        if (!layout.VARIABLE_KEYS.includes(name) || own.includes(key) || own.includes(name) || layout.MEMBER_NEVER.has(name) || layout.CHAIN_PRUNE_NEVER.has(name)) continue;
        if (rows[key] === stamp.valueHash(value) && chained[name] === String(value)) add(plan.copies, key);
    }
    const memberParts = new Set(w.members.flatMap((m) => csv(settingsEnv(m.root).ALFRED_CODE_HOOKS_OFF)).filter((e) => e.includes(':')));
    plan.hooksOffDrop = csv(env.ALFRED_CODE_HOOKS_OFF).filter((e) => e.includes(':') && memberParts.has(e));
    return plan;
}

// The env a project's settings apply: settings.local.json over settings.json.
function settingsEnv(root: string): Record<string, unknown>
{
    const envIn = (name: string) => { const data = readJson(path.join(root, '.claude', name)); return data && data.env && typeof data.env === 'object' && !Array.isArray(data.env) ? data.env : {}; };
    return { ...envIn('settings.json'), ...envIn('settings.local.json') };
}
