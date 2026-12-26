// The env a joined child gets from its chain, and which of its own values are the stack's seeds.
import fs from 'node:fs';
import path from 'node:path';
import * as layout from '../../stack/hooks/layout.mts';
import { outsideRepo } from './docs-domains.mts';
import { envMigrations } from './env-migrations.mts';
import { readJson } from './json-file.mts';
import * as stamp from './stamp-command.mts';
import { KEY } from './versioning/constants.mts';
import { chain } from './workspace-chain.mts';
import { variablesRows } from './workspace-layers.mts';
import { readWorkspace, realOf } from './workspace-record.mts';
import type { Ctx, Env, EnvPlan, Ignore } from './workspace-types.mts';
import { isPlainObject } from '../core/values.mts';

const csv = (v: unknown): string[] => String(v ?? '').split(',').map((s) => s.trim()).filter(Boolean);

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

// A member outside any git repository whose value of the docs versioning key is still the stack's seed - at its ledger hash
// and on no `answered-env:` line (workspace versioning A1). An older release seeded it there; the member's own update
// removes it, and until then it is no chosen value to hand on.
export function holdsStaleSeed(member: { root: string }, value: unknown): boolean
{
    if (!outsideRepo(member.root)) return false;
    const file = stamp.stampFiles({ projectRoot: member.root }).read;
    if (!file) return false;
    return variablesRows(member.root)[KEY] === stamp.valueHash(value) && !stamp.readAnsweredEnv(file).includes(KEY);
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
        const rows = ((ctx.ledger && ctx.ledger.env) || {})[file] || {};
        return Object.entries(envIn(path.join(ctx.claudeDir, file))).map(([key, value]) => ({ key, value, rows }));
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

// The `env` of one settings file, empty where the file or the key holds no object.
function envIn(file: string): Record<string, unknown>
{
    const data: unknown = readJson(file);
    return isPlainObject(data) && isPlainObject(data.env) ? data.env : {};
}

// The env a project's settings apply: settings.local.json over settings.json.
function settingsEnv(root: string): Record<string, unknown>
{
    return { ...envIn(path.join(root, '.claude', 'settings.json')), ...envIn(path.join(root, '.claude', 'settings.local.json')) };
}
