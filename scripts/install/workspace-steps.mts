// The installer's steps and the linked member's local MCP registrations (D8).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import * as layout from '../../stack/hooks/layout.mts';
import * as workspaceFile from '../../stack/hooks/workspace-file.mts';
import { inheritKept } from '../workspace-include/keep.mts';
import { parseJson } from './json-file.mts';
import * as runtime from './runtime.mts';
import * as stamp from './stamp-command.mts';
import type { Log, Env, Ignore, Member, PlanOut, Ancestors, Prepared, Ctx } from './workspace-types.mts';
import { addIgnore, removeIgnore, workspaceOn, readWorkspace, sayGarbage, writeWorkspace, realOf, realKey, relPosix, isDir } from './workspace-record.mts';
import { ignoredBy, chain, uniqSorted, planLines, ownPicksAfter } from './workspace-tree.mts';
import { stampedAncestors, wideRange, chainExcludes, excludeGlobs } from './workspace-excludes.mts';
import { accountPaths, isObj, releaseChildren } from './workspace-account.mts';

// Call-time requires, as in workspace.mts (an import cycle).
const require = createRequire(import.meta.url);

const { isIgnoreName } = workspaceFile;

// ------------------------------------------------------------------ the installer's steps (spec 2.1-2.5)

// Why a parent's plan cannot be inherited from - its run reported failures, could not read a file, or could not read its
// plugin listing - or null when it can. stack-select's --inherited reads the same three (R066).
export function planDoubt(plan: PlanOut): string | null
{
    if (Number(plan.failures) > 0) return `the plan's run reported ${plan.failures} failure(s)`;
    if (Array.isArray(plan.unreadable) && plan.unreadable.length) return `the plan's run could not read ${plan.unreadable.join(' and ')}`;
    if (plan.blind) return 'the plan is blind - its plugin listing could not be read';
    return null;
}

// The parent's plan-out as JSON, or { why } - absent, unparseable, or one whose run could not see the parent's set.
export function readPlan(file: string | null | undefined): { why: string, plan?: undefined } | { plan: PlanOut, why?: undefined }
{
    let plan;
    try { plan = JSON.parse(fs.readFileSync((file as string), 'utf8')); }
    catch (e) { return { why: (e as NodeJS.ErrnoException).code === 'ENOENT' ? 'no plan was written' : 'the plan does not parse' }; }
    if (!plan || typeof plan !== 'object' || Array.isArray(plan)) return { why: 'the plan does not parse' };
    const doubt = planDoubt(plan);
    return doubt ? { why: doubt } : { plan };
}

// What a run needs from the workspace before it reads its own set: whether the workspace is on, the chain, this
// project's ignores and own lines, and the parent's lines - read from `--parent-plan`, or from the parent's own
// `update --installed-only --print-plan` (never inside a plan run, which reads nothing it would not print).
// `parentLines` stays null whenever the parent's set cannot be trusted, so nothing inherited is added or dropped.
export function prepare({ projectRoot, env = process.env, args, sourceDir, rt = runtime, log = () => {}, note = () => {}, tmpDir = os.tmpdir(), dataRoot: ownDataRoot, manifest = { renamed: {}, retired: {} } }: { projectRoot: string, env?: Env, args: { action?: string, printPlan?: boolean, parentPlan?: string }, sourceDir: string, rt?: typeof runtime, log?: Log, note?: Log, tmpDir?: string, dataRoot?: string | null | undefined, manifest?: { renamed?: Parameters<typeof inheritKept>[2], retired?: Parameters<typeof inheritKept>[3] } }): Prepared
{
    const read = stamp.stampFiles({ projectRoot }).read;
    const base: Prepared = { on: true, parent: null, members: [], ignores: [], parentLines: null, ownPrior: read ? stamp.readOwnPicks(read) : null };
    if (args.action === 'uninstall' || !workspaceOn({ env, projectRoot })) return { ...base, on: false };
    let own = readWorkspace(projectRoot, { env, dataRoot: ownDataRoot });
    // The run's own record is garbage: the workspace part is frozen, as at the switch's 0 - no members, nothing inherited
    // added or dropped, the own lines carried.
    if (own.state === 'garbage') { sayGarbage(own.file, realOf(projectRoot), (l) => log(`  ${l}`)); return { ...base, on: false, garbage: true }; }
    // W3: a folder the workspace ignores, still holding a parent, its own-picks or a link from above, releases itself first;
    // a release that cannot finish freezes the workspace part of this run (Review Focus 4), and the next run retries.
    const by = args.printPlan ? null : ignoredBy(projectRoot, { env });
    if (by && by.ignored && (own.view.parent || base.ownPrior !== null || (read && (require('./links.mts') as typeof import('./links.mts')).inherited(projectRoot, stamp.readLinks(read)).length)))
    {
        if (!releaseChildren({ projectRoot: by.root, only: projectRoot, keepRules: true, env, log, note }).length) return { ...base, on: false };
        own = readWorkspace(projectRoot, { env, dataRoot: ownDataRoot });
        base.ownPrior = null;
    }
    const where = own.file ? relPosix(realOf(projectRoot), own.file) : 'the workspace file';
    for (const problem of own.problems) log(`  !! workspace: ${where}: ${problem}`);
    const { members, notes } = chain(projectRoot, { env, ownDataRoot });
    for (const n of notes) log(`  ${n}`);
    const at: Prepared = { ...base, members, ignores: own.view.ignores, fileRoot: ownDataRoot };
    if (!members.length)
    {
        if (args.parentPlan) log('  !! workspace: --parent-plan ignored - this project is not a joined child');
        return at;
    }
    const parent = (members[0] as Member);
    at.parent = parent;
    const failed = (why: string) => { note(`workspace: the read-back of ${parent.rel} failed (${why}) - nothing inherited is added or dropped this run`); return at; };
    let got;
    if (args.parentPlan)
    {
        got = readPlan(args.parentPlan);
        if (got.plan && got.plan.root !== realKey(parent.root)) return failed(`the plan is from ${got.plan.root}`);
    }
    else if (args.printPlan) return at;
    else
    {
        const dir = fs.mkdtempSync(path.join(tmpDir, 'alfred-code-parent-'));
        const out = path.join(dir, 'plan.json');
        try
        {
            const r = rt.spawnCommand(process.execPath, [path.join(sourceDir, 'scripts', 'install', 'alfred-code.js'), 'update', '--source', sourceDir,
                '--scope', stamp.installScope(parent.root), '--installed-only', '--print-plan', '--plan-out', out],
            { cwd: parent.root, env, timeout: 120000, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
            if (r.error) return failed(r.error.message);
            if (r.status !== 0) return failed(`the parent's run exited ${r.status}`);
            got = readPlan(out);
        }
        finally { fs.rmSync(dir, { recursive: true, force: true }); }
    }
    if (!got.plan) return failed(got.why);
    // What the parent kept for this child joins what it inherits; the child's own ignores subtract it like any inherited line.
    const inherited = inheritKept(planLines(got.plan), workspaceFile.keptLinesFor(parent.view, relPosix(parent.root, realOf(projectRoot))), manifest.renamed, manifest.retired);
    for (const line of inherited.notes) log(`  ${line}`);
    at.parentLines = inherited.lines;
    return at;
}

// A child's own word on what it inherits, kept in its workspace file so the next run's delta keeps it: a --drop of a
// line the parent holds becomes an `ignore` line, an --add of an ignored line lifts it (configure writes them first;
// validate and a hand-run update never did). Returns the ignores this run reads.
export function recordWord({ projectRoot, env = process.env, dataRoot, parentLines, ignores = [], drops = [], adds = [], log = () => {} }: { projectRoot: string, env?: Env, dataRoot?: string | null | undefined, parentLines: string[], ignores?: Ignore[], drops?: string[], adds?: string[], log?: Log }): Ignore[]
{
    const lineOf = (i: Ignore) => `${i.category} ${i.name}`;
    const has = new Set(ignores.map(lineOf));
    const split = (l: string): Ignore => { const [category, name] = String(l).split(' '); return { category: (category as string), name: (name as string) }; };
    const known = (l: string) => { const { category, name } = split(l); return ['skill', 'agent', 'rule', 'hook', 'plugin'].includes(category) && isIgnoreName(category, name); };
    const ignore = uniqSorted(drops.filter((l) => known(l) && parentLines.includes(l) && !has.has(l)));
    const lift = uniqSorted(adds.filter((l) => has.has(l)));
    if (!ignore.length && !lift.length) return ignores;
    const r = writeWorkspace(projectRoot, (m) =>
    {
        for (const l of ignore) addIgnore(m, split(l).category, split(l).name);
        for (const l of lift) removeIgnore(m, split(l).category, split(l).name);
        return m;
    }, { dataRoot, log: (l) => log(`  ${l}`) });
    if (!r.ok)
    {
        log(`  !! workspace: the ignore lines could not be written (${r.why}) - the next update takes ${[...ignore, ...lift].join(', ')} from the parent as before`);
        return ignores;
    }
    for (const l of ignore) log(`  workspace: ignore ${l} written - the parent's ${l} stays out of this project`);
    for (const l of lift) log(`  workspace: ignore ${l} removed - this project takes it from its parent again`);
    return [...ignores.filter((i) => !lift.includes(lineOf(i))), ...ignore.map(split)];
}

// The run's set as `<category> <name>` lines, from the lists it installs.
export function listLines(lists: Record<string, string[] | undefined>): string[]
{
    const { CATEGORY } = require('./selection.mts') as typeof import('./selection.mts');
    return uniqSorted(Object.entries(CATEGORY).flatMap(([key, c]) => (lists[key] || []).map((e) => `${c.line} ${c.name(e)}`)));
}

// After the settings pass: the excludes for every stamped folder above (joined or not), then the own lines. It never
// writes a `child` line into a parent - the back-reference is the consent record. Frozen, it touches nothing: the
// member rows still present are carried by the ledger, and so are the own lines. Returns { created } - true when the
// excludes made settings.local.json, which the caller names when git does not ignore it.
export function workspaceStep(ctx: Ctx): { created: boolean }
{
    const w = ctx.workspace;
    ctx.ownPicks = w ? w.ownPrior : null;
    if (!w || !w.on) { mcpHint(ctx); return { created: false }; }
    const ancestors = stampedAncestors(ctx.projectRoot, { env: ctx.env });
    // What this root hides of its children's here: the globs of the rules it keeps for a set-aside child. The skill keys are synced at the end of the run (child-hide.mts syncSkillKeys).
    const hidden = (require('./child-hide.mts') as typeof import('./child-hide.mts')).wantedRules(ctx);
    for (const { name, rel } of hidden.stays) ctx.log(`  workspace: rule ${name} stays loading here - ${rel} keeps it and shares this repository's settings`);
    const want = uniqSorted([...excludeGlobs(chainExcludes(ancestors, ctx.projectRoot, w.ignores), process.platform), ...hidden.ruleGlobs]);
    const prior = ((ctx.ledger && ctx.ledger.settings) || {})['settings.local.json'] || {};
    const { syncMembers, MEMBER_PATH } = require('./settings.mts') as typeof import('./settings.mts');
    const { carriedRows } = require('./settings-keys.mts') as typeof import('./settings-keys.mts');
    // A standalone project - nothing stamped above, nothing recorded - leaves settings.local.json alone.
    const recorded = (arrayPath: string) => Object.keys(prior).some((row) => { const m = MEMBER_PATH.exec(row); return m && m[1] === arrayPath; });
    // An unusable local file (installHooksAndRules' localBad) gets no row; carryMemberRows keeps what the ledger named.
    const sync = (arrayPath: string, list: string[]) => (!ctx.localBad && (list.length || recorded(arrayPath))
        ? syncMembers({ file: path.join(ctx.claudeDir, 'settings.local.json'), arrayPath, want: uniqSorted(list), prior, log: ctx.log, note: ctx.note, report: ctx.report })
        : { rows: {}, created: false });
    const r = sync('claudeMdExcludes', want);
    // The `skillOverrides` rows of the last run still in the file ride in this stamp; the run's last step (child-hide.mts syncSkillKeys) brings the keys themselves up to date.
    const k = { rows: ctx.localBad ? {} : carriedRows(path.join(ctx.claudeDir, 'settings.local.json'), prior) };
    // `ignore mcp <name>` for a server in an ancestor's .mcp.json, which reaches this project natively (probe P2): the
    // entry that hides it here. Every stamped folder above counts, linked or not, as for the excludes.
    const d = sync('disabledMcpjsonServers', mcpJsonIgnores(ancestors, w.ignores, ctx.projectRoot));
    const access = ancestorAccess(ctx, w);
    const a = sync('permissions.additionalDirectories', access.dirs);
    const n = sync('permissions.deny', access.deny);
    if (!ctx.localBad) ctx.workspaceRows = { ...r.rows, ...d.rows, ...a.rows, ...n.rows, ...k.rows };
    mcpHint(ctx);
    if (w.members.length)
    {
        const final = listLines(ctx.lists);
        ctx.ownPicks = w.parentLines || w.ownPrior !== null
            ? ownPicksAfter({ prior: w.ownPrior, final, parentLines: w.parentLines, added: ctx.userAdds || [], blind: Boolean(ctx.workspaceBlind) })
            : null;
    }
    return { created: Boolean(r.created || d.created || a.created || n.created) };
}

// The rule that stops Claude's own edit tools under `p` - permissions docs, 'Read and Edit': `//` is the filesystem root,
// and Windows paths match in POSIX form, `C:\x` as `/c/x`.
export function editDenyRule(p: string, platform: NodeJS.Platform = process.platform): string
{
    let posix = String(p).replace(/[\\/]+$/, '');
    if (platform === 'win32') posix = posix.replace(/\\/g, '/').replace(/^([A-Za-z]):/, (_, drive) => `/${drive.toLowerCase()}`);
    return `Edit(/${posix}/**)`;
}

// Release 3 (R1, R2, R8): what a child reads of its linked members and what it may never write. Each member's docs root
// is an additional directory with an Edit deny beside it, unless `ignore docs root` here or in a nearer member drops it
// (R0); every member's memory folder is denied, but one this project shares (its own memory). A deny beats every allow,
// so no folder holding this project, its docs root or its own memory is listed: the write guard alone keeps the rest
// of such a folder (its memory branch). 2026-12-16: the folders a link of this project can point at in a member (stack
// store, `.claude/skills`, `.claude/agents`: `memberFolders`) are the same pair, since a read through a link whose target
// lies outside the allowed directories prompts (permissions docs, 'Symlinks'). They are the member's own folders - the store
// the installer fills, and a git-visible `.claude/skills` or `.claude/agents` a person may hold too - so the child reads them and never
// edits them. One is skipped where it is missing, a stat of it throws, is no folder, sits inside this project, or its
// real place lies outside its member (a link out of the workspace is never granted): each of those fails closed, to the
// prompt that was there before.
export function ancestorAccess(ctx: Pick<Ctx, 'projectRoot' | 'env'>, w: { ignores?: Ignore[] | undefined, members?: Array<Pick<Member, 'root' | 'dataRoot'> & { view?: { ignores?: Ignore[] | undefined } | undefined }> | undefined }): { dirs: string[], deny: string[] }
{
    const docsRootIgnored = (ignores: Ignore[] | undefined) => (ignores || []).some((i) => i.category === 'docs' && i.name === 'root');
    const ownMemory = layout.memoryDirsOf(ctx.projectRoot, { env: ctx.env });
    const own = new Set(ownMemory.map(realKey));
    const mine = [ctx.projectRoot, layout.docsRootOf(ctx.projectRoot, { env: ctx.env }), ...ownMemory].map(realKey);
    const holdsMine = (dir: string) => { const key = realKey(dir); return mine.some((k) => k === key || k.startsWith(key.endsWith('/') ? key : `${key}/`)); };
    const dirs = [];
    const stores = [];
    const memory = [];
    let dropped = docsRootIgnored(w.ignores);
    for (const m of w.members || [])
    {
        const docs = layout.docsRootOf(m.root, { env: ctx.env, dataRoot: m.dataRoot });
        if (!dropped && !holdsMine(docs)) dirs.push(docs);
        for (const folder of memberFolders(m.root, ctx.projectRoot)) if (!holdsMine(folder)) stores.push(folder);
        for (const dir of layout.memoryDirsOf(m.root, { env: ctx.env })) if (!own.has(realKey(dir)) && !holdsMine(dir)) memory.push(dir);
        if (docsRootIgnored(m.view && m.view.ignores)) dropped = true;
    }
    dirs.push(...stores);
    return { dirs, deny: [...dirs, ...memory].map((p) => editDenyRule(p)) };
}

// A folder of `memberRoot` that may be granted to `project`: a folder, outside the project, really inside the member's own
// folder. Any throw reads as 'not grantable'.
function grantable(dir: string, memberRoot: string, project: string): boolean
{
    if (!isDir(dir)) return false;
    const inside = (parent: string, child: string) => child.startsWith(`${parent.replace(/\/$/, '')}/`);
    const real = realKey(dir);
    return inside(realKey(memberRoot), real) && !inside(realKey(project), real);
}

// What a link of `project` can point at in a member: its stack store (`<data root>/stack`, links.mts storeOf) and, for
// skills and agents, the member's HOME of the kind (links.homeOf) - `<member>/.claude/<kind>` while git shows that folder,
// the store's own kind folder when git ignores it. A home inside the store adds no row of its own. Nothing is written.
function memberFolders(memberRoot: string, project: string): string[]
{
    const links = require('./links.mts') as typeof import('./links.mts');
    const out: string[] = [];
    // Each folder's test is its own try: a stat the user cannot make (a mode, an ACL) skips that grant and nothing else.
    try { const store = links.storeOf(memberRoot, ''); if (grantable(store, memberRoot, project)) out.push(store); } catch { /* not grantable */ }
    for (const kind of ['skills', 'agents'])
    {
        try
        {
            const home = links.homeOf(memberRoot, kind, { write: false }).dir;
            const key = realKey(home);
            if (!out.some((d) => key === realKey(d) || key.startsWith(`${realKey(d).replace(/\/$/, '')}/`)) && grantable(home, memberRoot, project)) out.push(home);
        }
        catch { /* not grantable */ }
    }
    return out;
}

// ------------------------------------------------------------------ D8, a linked member's local MCP registrations

const ignoredMcp = (ignores: Ignore[] | null | undefined): string[] => (ignores || []).filter((i) => i.category === 'mcp').map((i) => i.name);
// The `ignore mcp` names some ancestor's .mcp.json registers, then (D16) every server of a .mcp.json in the range that
// `self`'s own .mcp.json does not declare.
export function mcpJsonIgnores(ancestors: Ancestors, ignores: Ignore[], self: string | null | undefined): string[]
{
    const names = ignoredMcp(ignores);
    const range = wideRange(ancestors);
    if (!names.length && !range.length) return [];
    const mcp = require('./mcp.mts') as typeof import('./mcp.mts');
    const servers = (root: string) => mcp.registrationsAt({ scope: 'project', mcpFile: path.join(root, '.mcp.json'), projectRoot: root }).servers;
    const held = ancestors.map(servers);
    const out = names.filter((n) => held.some((s) => Object.hasOwn(s, n)));
    const own = range.length && self ? servers(self) : {};
    for (const dir of range) for (const n of Object.keys(servers(dir))) if (!Object.hasOwn(own, n) && !out.includes(n)) out.push(n);
    return out;
}

// A folder's account-file key, compared case-folded with `\` as `/` (A8: Windows keeps the case typed at `cd`).
const foldKey = (p: string): string => String(p).replace(/\\/g, '/').replace(/(.)\/+$/, '$1').toLowerCase();
// The account file's local-scope registrations for `root`: { state, servers, keys, user } - state 'ok', 'unreadable' (the
// file cannot be read, parsed or is no object), 'ambiguous' (two or more `projects` keys name the folder) or 'nokey' (none
// does, or there is no file); `user` is the top-level (user-scope) list. Read only, through json-file.mts.
function localRegistrations({ accountFile, root }: { accountFile: string, root: string }): { state: string, servers: Record<string, unknown>, keys: string[], user: Record<string, unknown> }
{
    const none = (state: string, keys: string[] = [], user: Record<string, unknown> = {}) => ({ state, servers: {}, keys, user });
    let text;
    try { text = fs.readFileSync(accountFile, 'utf8'); }
    catch (e) { return none((e as NodeJS.ErrnoException).code === 'ENOENT' ? 'nokey' : 'unreadable'); }
    let data;
    try { data = parseJson(text); }
    catch { return none('unreadable'); }
    if (!isObj(data)) return none('unreadable');
    const user = isObj(data.mcpServers) ? data.mcpServers : {};
    const projects = isObj(data.projects) ? data.projects : {};
    const want = new Set([foldKey(path.resolve(root)), foldKey(realOf(root))]);
    const keys = Object.keys(projects).filter((k) => want.has(foldKey(k)) || want.has(foldKey(realOf(k))));
    if (keys.length > 1) return none('ambiguous', keys, user);
    if (!keys.length) return none('nokey', keys, user);
    const held = projects[(keys[0] as string)];
    return { state: 'ok', servers: isObj(held) && isObj(held.mcpServers) ? held.mcpServers : {}, keys, user };
}
export const parentRegistrations = ({ accountFile, parentRoot }: { accountFile: string, parentRoot: string }) => localRegistrations({ accountFile, root: parentRoot });

// Since 2.10.1 the stack writes no MCP registration, so a child is told about a linked member's local-scope server it
// cannot see and is never given a copy (spec D8): one line per server, names only - never the entry's JSON or a value.
// A8, probed 2026-10-27 on Claude Code 2.1.311 with no model call: `claude mcp list` in a child under an ancestor's
// .mcp.json server never approved there lists it 'Pending approval', so sharing through the root's .mcp.json is
// approved once in each folder. `approval` is that verdict, a parameter so a test can pin the line both ways.
export const APPROVE_ONCE = true;
export function hintLine(name: string, rel: string, { approval = APPROVE_ONCE }: { approval?: boolean | undefined } = {}): string
{
    const n = stamp.validServerName(name) ? name : JSON.stringify(name);
    return `mcp ${n}: registered for ${rel} only (local scope) - not seen here. Share it: claude mcp add-json -s user, or the root's .mcp.json${approval ? ' - approve it once in this folder' : ''}; or copy it here: claude mcp get ${n} in ${rel}, then claude mcp add-json -s local ${n}`;
}

// The hint for `projectRoot`: each linked member's local-scope server not registered here at any scope, not in a
// .mcp.json here or in a folder above (which reaches this project natively, probe P2) and not under `ignore mcp` -
// the nearest member naming it wins. An unreadable account file, or two keys for this project or a member, is one
// `!!` line; a member with no key registers nothing locally, so it says nothing. Read only.
export function hintLines(projectRoot: string, { env = process.env, accountFile = accountPaths(env).accountFile, approval }: { env?: Env, accountFile?: string | undefined, approval?: boolean | undefined } = {}): string[]
{
    const linked = chain(projectRoot, { env });
    if (!linked.members.length) return [];
    const here = localRegistrations({ accountFile, root: projectRoot });
    if (here.state === 'unreadable') return [`!! workspace: ${accountFile} could not be read - no MCP hint for the linked folders`];
    if (here.state === 'ambiguous') return [`!! workspace: ${accountFile} holds ${here.keys.length} entries for this project (${here.keys.join(', ')}) - no MCP hint for it`];
    const mcp = require('./mcp.mts') as typeof import('./mcp.mts');
    const seen = new Set([...Object.keys(here.servers), ...Object.keys(here.user), ...ignoredMcp(readWorkspace(projectRoot, { env }).view.ignores)]);
    for (let dir = realOf(projectRoot); ; dir = path.dirname(dir))
    {
        for (const n of Object.keys(mcp.registrationsAt({ scope: 'project', mcpFile: path.join(dir, '.mcp.json'), projectRoot: dir }).servers)) seen.add(n);
        if (path.dirname(dir) === dir) break;
    }
    const lines = [];
    for (const member of linked.members)
    {
        const reg = localRegistrations({ accountFile, root: member.root });
        if (reg.state === 'ambiguous') { lines.push(`!! workspace: ${accountFile} holds ${reg.keys.length} entries for ${member.rel} (${reg.keys.join(', ')}) - no MCP hint for it`); continue; }
        for (const name of Object.keys(reg.servers).sort())
        {
            if (seen.has(name)) continue;
            seen.add(name);
            lines.push(hintLine(name, member.rel, { approval }));
        }
    }
    return lines;
}

export const keptCopiesLine = (names: string[]): string => `workspace: the MCP registrations an earlier release copied here (${names.join(', ')}) are kept as yours - nothing records them now; claude mcp remove <name> -s local takes one out`;

// An earlier release's D2 copies: the stamp's `workspace-mcp` rows and `state/workspace-mcp.json` go, the registrations
// stay as the user's, named in one line. Never a registration or the account file. Runs after the hint, which skips a
// server registered here, so a copy is never hinted.
function retireMcpCopies(ctx: Ctx): { rows: number, stateRemoved: boolean }
{
    const names = Object.keys(((ctx.ledger && ctx.ledger.workspaceMcp) || {}).local || {}).sort();
    const stateFile = path.join(ctx.projectRoot, ctx.dataInfo.root, 'state', 'workspace-mcp.json');
    const stateRemoved = fs.existsSync(stateFile);
    if (stateRemoved) fs.rmSync(stateFile, { force: true });
    if (names.length) ctx.log(`  ${keptCopiesLine(names)}`);
    ctx.workspaceMcp = null;
    return { rows: names.length, stateRemoved };
}

// After the excludes, in a child: the hint, then the older copies' record goes. Off, it is frozen: the rows stay as
// recorded and nothing is printed.
function mcpHint(ctx: Ctx): void
{
    const w = ctx.workspace || { on: false, members: [] };
    const prior = ((ctx.ledger && ctx.ledger.workspaceMcp) || {}).local || {};
    ctx.workspaceMcp = Object.keys(prior).length ? { local: prior } : null;
    if (!w.on) return;
    if (w.members.length) for (const line of hintLines(ctx.projectRoot, { env: ctx.env, accountFile: ctx.accountFile })) ctx.log(`  ${line}`);
    retireMcpCopies(ctx);
}
