// The role, second half: what a project keeps or drops when it leaves, and the walks below it.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import * as dataRootMod from '../../stack/mcp/data-root.mts';
import * as layout from '../../stack/hooks/layout.mts';
import type { WorkspaceView } from '../../stack/hooks/workspace-file.mts';
import * as brand from './brand.mts';
import { readJson } from './json-file.mts';
import * as runtime from './runtime.mts';
import * as stamp from './stamp-command.mts';
import { KEY } from './versioning/constants.mts';
import { lagLine, noticeRows } from './versioning/notices.mts';
import { normaliseValue, seedLeaves } from './versioning/rank.mts';
import { chainModes, modeCarryOf } from './workspace-modes.mts';
import type { Log, Env, Member, SubtreeRow, NoticeOptions, LedgerEnv } from './workspace-types.mts';
import { workspaceOn, readWorkspace, sayGarbage, printLine, realOf, realKey, relPosix, isDir } from './workspace-record.mts';
import { isStamped, sameRepo, ignoredBy, isSeed, chain, holdsStaleSeed, chainValues } from './workspace-tree.mts';

// Call-time requires, as in workspace.mts (an import cycle).
const require = createRequire(import.meta.url);

// The stamp's managed-env line with `change(rows)` applied to its variables-file rows - the rest of the stamp kept.
function editVariablesLedger(projectRoot: string, change: (rows: Record<string, string>) => Record<string, string>): void
{
    const file = stamp.stampFiles({ projectRoot }).read;
    if (!file) return;
    const ledger = stamp.readLedger(file) || stamp.emptyLedger();
    const env = { ...(ledger.env || {}) };
    env[layout.VARIABLES_LEDGER] = change({ ...(env[layout.VARIABLES_LEDGER] || {}) });
    if (!Object.keys((env[layout.VARIABLES_LEDGER] as Record<string, string>)).length) delete env[layout.VARIABLES_LEDGER];
    stamp.markLine(file, 'managed-env', (stamp.renderLedger({ env })[0] as string).slice('managed-env: '.length));
}

// A join's prune (D5): every stack seed (isSeed) in the joiner's `variables.json` leaves (with its row) and the members'
// value reaches the project; a typed, changed or answered key, and DOCS_VERSIONING and WORKSPACE, stay as the project's
// own. One line names the count kept. A joiner whose values still sit in settings (a 2.12 project the update walk joins
// before the installer moves them) gets `join-prune: settings` in its stamp, so the next settings pass prunes them there
// (envPlan) - a 2.12 child that never answered a join keeps every value (the spec's Migration).
// W1: every run that writes a joined child's `variables.json` calls it too, with no `seeds`: a value equal to the chain's leaves.
// The layers the loader reads after the own file and before the members (layout-variables.mts ownLayers' order): the first holding a
// value would answer once the own line left. Each is a [name, env object] pair; read through the loader's own `valueIn`.
function heldLayers(projectRoot: string, env: Env): [string, Record<string, unknown>][]
{
    const envIn = (f: string): Record<string, unknown> => { const e = (readJson(f) || {}).env; return e && typeof e === 'object' && !Array.isArray(e) ? e : {}; };
    return [['settings.json', envIn(path.join(projectRoot, '.claude', 'settings.json'))], ['account settings',
        envIn(path.join(env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'settings.json'))], ['the run\'s environment', layout.launchEnv(env)]];
}

// The first of those layers that holds `key`, as [name, value], else undefined. A settings file that cannot be read reads
// as empty, as the loader reads it. The one read both the installer's ranking and the remover use.
export function layerHolding(projectRoot: string, key: string, { env = process.env }: { env?: Env } = {}): [string, unknown] | undefined
{
    return heldLayers(projectRoot, env).map(([name, e]): [string, unknown] => [name, layout.valueIn(e, key)]).find(([, v]) => v !== undefined);
}

// `write: false` (3.12 - a run that does not write a file git tracks, a local-scope one) removes nothing and names each
// value that would leave in one line, so the team's file is never written from one machine.
export function pruneChained(projectRoot: string, { env = process.env, log = () => {}, seeds = false, write = true, refuseTracked = false }: { env?: Env, log?: Log, seeds?: boolean, write?: boolean, refuseTracked?: boolean } = {}): { dropped: string[], own: string[], kept?: string[] }
{
    const variables = require('./variables.mts') as typeof import('./variables.mts');
    const file = variables.fileOf(projectRoot, { env });
    const values = variables.read(file).values;
    const chained = chainValues(projectRoot, { env });
    // A mode key a member's mode file wins is one person's untracked choice: a line the child's user wrote for it is never pruned, so a later `off` at the root cannot change it.
    const modeWon = chainModes(projectRoot, { env });
    const stampFile = stamp.stampFiles({ projectRoot }).read;
    const rows = ((stampFile && stamp.readLedger(stampFile)) || ({ env: {} } as LedgerEnv)).env?.[layout.VARIABLES_LEDGER] || {};
    const dropped: string[] = [];
    const own: string[] = [];
    // A layer holding another value would answer once the own line left, so the line stays, named.
    // Each read through the loader's own `valueIn`, so a 3.10 name (layout.OLD_KEYS, until 4.0.0) answers as it does there -
    // the own file's included: with the line gone, its old name is what the loader reads next.
    const held = heldLayers(projectRoot, env);
    const stays: string[] = [];
    for (const [key, value] of Object.entries(values))
    {
        if (!layout.VARIABLE_KEYS.includes(key)) continue;
        const rest = { ...values };
        delete rest[key];
        const first = [(['this file\'s 3.10 name', rest] as [string, Record<string, unknown>]), ...held].map(([name, e]): [string, unknown] => [name, layout.valueIn(e, key)]).find(([, v]) => v !== undefined);
        // A stack seed leaves first: it is no one's choice, so a mode key a member's mode file wins is then inherited.
        if (layout.CHAIN_PRUNE_NEVER.has(key)) own.push(key);
        else if (seeds && !layout.MEMBER_NEVER.has(key) && isSeed(key, value, rows)) dropped.push(key);
        else if (modeWon.has(key) || chained[key] !== value) own.push(key);
        else if (first && first[1] !== value) { own.push(key); stays.push(`; ${key} equals the workspace's and stays: ${first[0]} holds another value`); }
        else dropped.push(key);
    }
    const rel = path.relative(projectRoot, file).split(path.sep).join('/');
    if (!write)
    {
        if (dropped.length) log(`workspace: ${dropped.length} ${dropped.length === 1 ? 'value' : 'values'} equal to the workspace's stay in ${rel} (${dropped.join(', ')})`
            + ` - git tracks it, so this run leaves the team's file as it is; a project-scope update removes them`);
        return { dropped: [], own, kept: dropped };
    }
    const ledgerEnv = ((stampFile && stamp.readLedger(stampFile)) || ({ env: {} } as LedgerEnv)).env || {};
    if (seeds && ['settings.json', 'settings.local.json'].some((f) => Object.keys(ledgerEnv[f] || {}).some((k) => layout.VARIABLE_KEYS.includes(k))))
        stamp.markLine((stampFile as string), 'join-prune', 'settings');
    if (dropped.length)
    {
        const done = variables.write(file, Object.fromEntries(dropped.map((k) => [k, null])), { refuseTracked });
        if (done.why) { log(`!! workspace: ${variables.writeFailure(rel, done.why)} - nothing was removed from it`); return { dropped: [], own }; }
        editVariablesLedger(projectRoot, (r) => { for (const k of dropped) delete r[k]; return r; });
    }
    if (dropped.length || (seeds && own.length) || stays.length)
        log(`workspace: ${dropped.length} ${seeds ? 'stack seeds and values' : 'values'} equal to the workspace's removed from ${rel} (${dropped.join(', ') || 'none'})`
            + ` - ${own.length} kept as this project's own (${own.join(', ') || 'none'})${stays.join('')}`);
    return { dropped, own };
}

// D3's one remover: the stack's own seed of the docs versioning leaves a linked child's `variables.json` once the workspace
// answers it - the value at its ledger hash, no recorded answer, and either the seed rule's answer is not firm or the
// chain holds the same value (versioning/rank.mts seedLeaves decides). `write: false` (a tracked file the run may not
// write) names the line and removes nothing. Returns { dropped, kept }: `kept` is the value still in the file.
export function pruneVersioningSeed(projectRoot: string, { env = process.env, advice = null, answeredEnv = [], log = () => {}, write = true, refuseTracked = false }: { env?: Env, advice?: { firm?: boolean, noRepo?: boolean } | null, answeredEnv?: string[], log?: Log, write?: boolean, refuseTracked?: boolean } = {}): { dropped: boolean, kept: string | null | undefined }
{
    const variables = require('./variables.mts') as typeof import('./variables.mts');
    const file = variables.fileOf(projectRoot, { env });
    const inFile = variables.read(file).values[KEY];
    if (inFile === undefined) return { dropped: false, kept: null };
    // The ranking (versioning/effects.mts) reads the value as the key holds it - `Local` is `local`, a garbage one is none - so both callers hand seedLeaves one input.
    const value = normaliseValue(inFile);
    if (value === undefined) return { dropped: false, kept: inFile };
    const chain = normaliseValue(chainValues(projectRoot, { env })[KEY]);
    const stampFile = stamp.stampFiles({ projectRoot }).read;
    const rows = ((stampFile && stamp.readLedger(stampFile)) || ({ env: {} } as LedgerEnv)).env?.[layout.VARIABLES_LEDGER] || {};
    const held = layerHolding(projectRoot, KEY, { env });
    const input = { value, atLedgerHash: rows[KEY] === stamp.valueHash(value), answeredEnv, firm: Boolean(advice && advice.firm), chain, linked: chain !== undefined, noRepo: Boolean(advice && advice.noRepo) };
    const rel = path.relative(projectRoot, file).split(path.sep).join('/');
    if (!seedLeaves({ ...input, heldElsewhere: Boolean(held) }))
    {
        if (held && seedLeaves(input)) log(`workspace: ${KEY} '${value}' stays in ${rel}: ${held[0]} holds a value for it, which would answer once the line left`);
        return { dropped: false, kept: value };
    }
    if (!write)
    {
        log(input.noRepo ? `workspace: ${KEY} '${value}' in ${rel} is the stack's seed and this folder is no git repository - this run does not write that file, so it leaves it as it is; a project-scope update removes it`
            : `workspace: ${KEY} '${value}' in ${rel} is the stack's seed and the workspace answers '${chain}' - this run does not write that file, so it leaves it as it is; a project-scope update removes it`);
        return { dropped: false, kept: value };
    }
    const done = variables.write(file, { [KEY]: null }, { refuseTracked });
    if (done.why) { log(`!! workspace: ${variables.writeFailure(rel, done.why)} - ${KEY} stays`); return { dropped: false, kept: value }; }
    editVariablesLedger(projectRoot, (r) => { delete r[KEY]; return r; });
    log(input.noRepo ? `workspace: ${KEY} '${value}' removed from ${rel} - the stack's seed; a folder outside any git repository seeds none`
        : `workspace: ${KEY} '${value}' removed from ${rel} - the stack's seed; the workspace answers '${chain}'`);
    return { dropped: true, kept: null };
}

// D6b: the lines a linked child's run says about an inherited or pulled docs versioning, as strings. `dataRoot` is the run's own
// (the installer hands it in; none: the reader's). `before` / `after` are
// the data root's `.gitignore` texts around the ignore step; `said` is the stamp's told-tracked record, and a line said now
// adds its key to it (an array handed in is appended to), so the next run stays silent. Git is asked whether it tracks the file.
export function versioningNotices(projectRoot: string, { scope, dataRoot = dataRootMod.dataRootOf({ projectDir: projectRoot }).root, before, after, value, source, seed, ownLine, ledgerRow, answered, chain: chained, said = [], exec = runtime.execCommand }: NoticeOptions = ({} as NoticeOptions)): string[]
{
    const file = `${dataRoot}/.gitignore`;
    let tracked = false;
    try { tracked = String(exec('git', ['ls-files', '--', file], { cwd: projectRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })).trim() !== ''; }
    catch { tracked = false; }
    const variables = require('./variables.mts') as typeof import('./variables.mts');
    const rows = noticeRows({ scope, tracked, before, after, value, source, seed, ownLine, ledgerRow, answered, chain: chained, said, file: layout.variablesName(path.resolve(projectRoot, dataRoot)) });
    for (const row of rows) said.push(row.key);
    return rows.map((row) => row.line);
}

// D7: the line for a child below this root whose data root `.gitignore` names another versioning than the child reads
// (its own ranking, ledger and answers, from its own stamp), or null. Reads the head line only and writes nothing.
export function laggingLine(child: string, rel: string, childEnv: Env): string | null
{
    const { effectiveVersioning } = require('./versioning/effects.mts') as typeof import('./versioning/effects.mts');
    const copy = require('./copy.mts') as typeof import('./copy.mts');
    const dataRoot = dataRootMod.dataRootOf({ projectDir: child }).root;
    let text;
    try { text = fs.readFileSync(path.join(child, ...dataRoot.split('/'), '.gitignore'), 'utf8'); }
    catch { return null; }
    const scope = stamp.readStampScope(stamp.stampFiles({ projectRoot: child }).read || '');
    const { value } = effectiveVersioning({ projectRoot: child, scope, docsPath: copy.resolveDocsRoot(child, scope), dataRoot, env: childEnv });
    return lagLine({ rel, text, value });
}

// Leaving a tree (D5): every value the project reads through the chain is written into its own `variables.json` first, so
// nothing changes - a member's seed (its value at the member's ledger hash) keeps a seed's ledger row here. With the
// parent gone there is no chain to read: the keys the project does not hold read the stack's defaults now, named, and
// the next update seeds them as a standalone's.
export function keepOnLeave(projectRoot: string, { env = process.env, log = () => {}, ignored = null }: { env?: Env, log?: Log, ignored?: string | null } = {}): { written: string[], defaults: string[], carry?: ReturnType<typeof modeCarryOf>, why?: string }
{
    const variables = require('./variables.mts') as typeof import('./variables.mts');
    const root = realOf(projectRoot);
    const view = readWorkspace(root, { env }).view;
    const members = chain(root, { env }).members;
    const file = variables.fileOf(root, { env });
    if (!members.length)
    {
        const held = variables.read(file).values;
        const defaults = layout.VARIABLE_KEYS.filter((k) => !layout.MEMBER_NEVER.has(k) && held[k] === undefined);
        if (view.parent && ignored) log(`workspace: ${ignored} ignores this project - ${defaults.length} values it does not hold read the stack's defaults (${defaults.join(', ') || '-'}); a rule that workspace sent arrives only from this project's own store now - /alfred-code:configure adds one back`);
        else if (view.parent && defaults.length) log(`workspace: ${view.parent} is gone - ${defaults.length} values read the stack's defaults here now (${defaults.join(', ')}); the next update seeds them`);
        return { written: [], defaults };
    }
    const { values, from, modeFrom } = layout.variablesOf(root, { env });
    const byRel = (new Map(members.map((m) => [m.rel, m])) as Map<string | undefined, Member>);
    const updates: Record<string, string | null> = {};
    const seeds: Record<string, string> = {};
    const modeUpdates: Record<string, string | null> = {};
    for (const key of layout.VARIABLE_KEYS)
    {
        const member = byRel.get(from[key]);
        if (!member || values[key] === undefined) continue;
        // A key a member's MODE FILE gave is one person's untracked choice: it never goes into the tracked `variables.json`.
        if (modeFrom.has(key)) { modeUpdates[key] = values[key]; continue; }
        // A stale stack seed in a member outside any git repository hands nothing on (holdsStaleSeed), here too.
        if (key === KEY && holdsStaleSeed(member, values[key])) continue;
        updates[key] = values[key];
        const memberStamp = stamp.stampFiles({ projectRoot: member.root }).read;
        const rows = ((memberStamp && stamp.readLedger(memberStamp)) || ({ env: {} } as LedgerEnv)).env?.[layout.VARIABLES_LEDGER] || {};
        if (rows[key] === stamp.valueHash(values[key])) seeds[key] = rows[key];
    }
    const written = Object.keys(updates);
    // The mode keys are written by `carryModes` once the caller's unlink holds, never here: a leave that fails keeps the child following its root.
    const carry = modeCarryOf(root, { env, values, from, modeUpdates });
    if (!written.length) return { written, carry, defaults: [] };
    const done = variables.write(file, updates);
    if (done.why) { log(`!! workspace: ${variables.writeFailure(path.relative(root, file).split(path.sep).join('/'), done.why)} - nothing was left; the values would change`); return { written: [], carry, defaults: [], why: done.why }; }
    if (Object.keys(seeds).length) editVariablesLedger(root, (r) => ({ ...r, ...seeds }));
    log(`workspace: ${written.length} values this project read from the workspace written into ${path.relative(root, file).split(path.sep).join('/')} (${written.join(', ')}) - each reads the same after it leaves`);
    return { written, carry, defaults: [] };
}

// Workspace stage 3: a child leaving its workspace keeps each item it linked from above - copied as it stands into its
// own store and linked there - so its next session lists the same skills. Never on its own uninstall.
export function copyIn(child: string, log: Log = () => {}): void
{
    const links = require('./links.mts') as typeof import('./links.mts');
    const file = path.join(child, '.claude', brand.BRAND.stamp);
    const prior = stamp.readLinks(file);
    for (const e of prior)   // a copy entry too: its file goes into the child's store, or the sync below would drop it
    {
        const own = path.join(child, '.alfred', 'stack', e.path);
        let target;
        try { target = fs.realpathSync(path.join(child, '.claude', e.path)); } catch { continue; }
        if (fs.existsSync(own)) continue;
        fs.mkdirSync(path.dirname(own), { recursive: true });
        fs.cpSync(target, own, { recursive: true });
    }
    const want = prior.map((e) => ({ kind: (e.path.split('/')[0] as string), name: (e.path.split('/')[1] as string).replace(/\.md$/, '') }));
    stamp.markLine(file, 'links', stamp.linksValue(links.syncLinks({ projectRoot: child, want, prior, log })) || null);
}

// The project and every descendant its `child` lines reach, pre-order. A child folder that is missing or holds no
// stamp is `gone`, and nothing below it is read.
export function subtree(projectRoot: string, { env = process.env, maxDepth = 8, log = printLine }: { env?: Env | undefined, maxDepth?: number, log?: Log } = {}): SubtreeRow[]
{
    const top = realOf(projectRoot);
    const rows: SubtreeRow[] = [{ root: top, rel: '.', depth: 0, parentRel: null, state: 'ok' }];
    const seen = new Set([realKey(top)]);
    // A garbage record is named, and nothing below it is read.
    const viewAt = (dir: string): WorkspaceView | null => { const r = readWorkspace(dir); if (r.state !== 'garbage') return r.view; sayGarbage(r.file, top, log); return null; };
    const walk = (dir: string, rel: string, depth: number, view: WorkspaceView | null): void =>
    {
        if (depth >= maxDepth || !view) return;
        for (const c of view.children)
        {
            const child = path.join(dir, ...c.split('/'));
            const key = realKey(child);
            if (seen.has(key)) continue;
            seen.add(key);
            const childRel = rel === '.' ? c : `${rel}/${c}`;
            const ok = isDir(child) && isStamped(child);
            rows.push({ root: ok ? realOf(child) : child, rel: childRel, depth: depth + 1, parentRel: rel, state: ok ? 'ok' : 'gone' });
            if (ok) walk(child, childRel, depth + 1, viewAt(child));
        }
    };
    walk(top, '.', 0, viewAt(top));
    return rows;
}

export const RESCAN_SKIP = new Set(['.git', 'node_modules', '.claude']);

// A folder an earlier release installed into: the stop-contract hook beside no current stamp, or a `.claude/*.stamp` that
// is not the current one. Only a read says so - a `.claude` that cannot be listed is no legacy folder.
const CURRENT_STOP_HOOK = path.join('.claude', 'hooks', 'guard-stop-contract.js');
function legacyInstall(folder: string): boolean
{
    if (!isStamped(folder) && fs.existsSync(path.join(folder, CURRENT_STOP_HOOK))) return true;
    try { return fs.readdirSync(path.join(folder, '.claude')).some((name) => name.endsWith('.stamp') && name !== brand.BRAND.stamp); }
    catch { return false; }
}

// The stamped projects at or below `folder` (3.12, ignore-child's closing lines), relative to `root`: a stamped folder ends
// the walk down its branch; RESCAN_SKIP, no link followed, depth `maxDepth`.
export function stampedUnder(root: string, folder: string, { maxDepth = 5 }: { maxDepth?: number } = {}): string[]
{
    if (isStamped(folder)) return [relPosix(realOf(root), realOf(folder))];
    const found: string[] = [];
    const walk = (dir: string, depth: number): void =>
    {
        let entries;
        try { entries = fs.readdirSync(dir, { withFileTypes: true }); }
        catch { return; }
        for (const d of entries)
        {
            if (!d.isDirectory() || d.isSymbolicLink() || RESCAN_SKIP.has(d.name)) continue;
            const child = path.join(dir, d.name);
            if (isStamped(child)) found.push(relPosix(realOf(root), realOf(child)));
            else if (depth + 1 < maxDepth) walk(child, depth + 1);
        }
    };
    walk(folder, 0);
    return found.sort();
}

// Stamped folders under the project with no `parent` in their record, nor a 2.11 `parent none` line still in the old
// file, no role or `above` recorded (an answer already given, a stay and a leave included), and a workspace switch that
// is not 0 - projects installed before their root, joined as children. A stamped folder ends the walk down that branch:
// what is below it is that project's.
// `legacy`, when given, is filled with the folders an earlier release left (`legacyInstall`): they are named, never joined
// or changed, and the walk goes no deeper into them.
export function rescan(projectRoot: string, { maxDepth = 5, env = process.env, log = printLine, legacy }: { maxDepth?: number, env?: Env, log?: Log, legacy?: string[] } = {}): string[]
{
    const top = realOf(projectRoot);
    const dataRoot = dataRootMod.dataRootOf({ projectDir: top }).root.split('/')[0];
    const found: string[] = [];
    // A project's own switch is read with the account alone, as `refreshBelow` reads a child's; a launch `0` still freezes it.
    const childEnv = { CLAUDE_CONFIG_DIR: env.CLAUDE_CONFIG_DIR, ...(env.ALFRED_CODE_WORKSPACE !== undefined ? { ALFRED_CODE_WORKSPACE: env.ALFRED_CODE_WORKSPACE } : {}) };
    const switchOn = (child: string): boolean => { try { return workspaceOn({ env: childEnv, projectRoot: child }); } catch { return false; } };
    const walk = (dir: string, depth: number): void =>
    {
        let entries;
        try { entries = fs.readdirSync(dir, { withFileTypes: true }); }
        catch { return; }
        for (const d of entries)
        {
            if (!d.isDirectory() || d.isSymbolicLink() || RESCAN_SKIP.has(d.name) || (dir === top && d.name === dataRoot)) continue;
            const child = path.join(dir, d.name);
            if (legacyInstall(child))
            {
                legacy?.push(relPosix(top, child));
                if (!isStamped(child)) continue;
            }
            if (isStamped(child))
            {
                // an install in a plain subfolder of this repository is no project of its own: nestedInstalls names it
                if (sameRepo(child, top)) continue;
                const read = readWorkspace(child);
                // a garbage record is no project to offer: named, and left to be fixed by hand
                if (read.state === 'garbage') sayGarbage(read.file, top, log);
                else if (!read.view.parent && !read.view.parentNone && !read.view.role && !read.view.above && switchOn(child) && !ignoredBy(child, { env })?.ignored) found.push(relPosix(top, child));
                continue;
            }
            if (depth + 1 < maxDepth) walk(child, depth + 1);
        }
    };
    walk(top, 0);
    legacy?.sort();
    return found.sort();
}

// The stamped folders below the project that are plain subfolders of its own git repository (rescan's walk, the same
// skips): the install an older release or a copied folder left, which the repository's own install already reaches.
// A stamped folder ends its branch. Sorted rel paths.
export function nestedInstalls(projectRoot: string, { maxDepth = 5, env = process.env }: { maxDepth?: number, env?: Env } = {}): string[]
{
    const top = realOf(projectRoot);
    const dataRoot = dataRootMod.dataRootOf({ projectDir: top }).root.split('/')[0];
    const found: string[] = [];
    const walk = (dir: string, depth: number): void =>
    {
        let entries;
        try { entries = fs.readdirSync(dir, { withFileTypes: true }); }
        catch { return; }
        for (const d of entries)
        {
            if (!d.isDirectory() || d.isSymbolicLink() || RESCAN_SKIP.has(d.name) || (dir === top && d.name === dataRoot)) continue;
            const child = path.join(dir, d.name);
            if (isStamped(child))
            {
                if (sameRepo(child, top)) found.push(relPosix(top, child));
                continue;
            }
            if (depth + 1 < maxDepth) walk(child, depth + 1);
        }
    };
    walk(top, 0);
    return found.sort();
}
