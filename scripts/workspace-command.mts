#!/usr/bin/env node
// workspace.js - the workspace layering verbs init, update, configure, status and uninstall call, one per job:
//
//   parent      the stamped folder above, and whether this project may join it
//   register    the join itself: the parent's `child` line first, then this project's `parent` line
//   unregister  both lines out again
//   join        rescan's answer - `join` joins as the role ask's Child does, `none` writes `role standalone`
//   role        the project's role and its ask (`--when init|update|configure`), or one `--answer` applied
//   ignore      one `ignore <category> <name>` line in or out
//   children    the direct children, `ok` or `gone`, for uninstall
//   status      the role, the parent, the own, ignored and inherited lines, the ancestor docs and memory read, the last load check, the variables'
//               notes and the secrets chain's keys by source
//   account-instructions  D5's account key: check, apply, decline or remove
//   plan        update's cascade, before it runs: each project's row, projected add and drop, and its own asks
//   answer      one project's answers to those asks, merged into the answers file the cascade reads
//   cascade     the update itself, every child top-down from its parent's read-back - a failed parent skips its subtree;
//               with --hold (the user's 'only this project') nothing runs and every project below is named held
//   check-loads the exclude check: one logged-out `claude -p` here, naming every ancestor file that loaded twice
//   include     which joined children this root includes and which it sets aside, and what it keeps for the set-aside ones
//   ignore-child  a path below this root marked ignored: its joined children keep their values and sent rules, then run their own update
//   remove-nested  --path <rel>: the stack's own files out of an install in a plain subfolder of this git repository - only what
//                 that folder's own stamp records; never the root's install, the account, the plugins or git's exclude file
//
// Exit 0 on success, 2 with a `!!` line on bad input, 3 when the parent's file is locked, 1 when a write failed.

import crypto from 'node:crypto';
import fs, { existsSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as wsModule from './install/workspace.mts';
import * as stampModule from './install/stamp-command.mts';
import { STATE, ROW_GONE } from './workspace-include/constants.mts';
import * as rt from './install/runtime.mts';
import { parseArgs } from './install/args.mts';
import { REPORT_LINE_AT_TOP } from './install/report-constants.mts';
import { BRAND } from './install/brand.mts';

const ENTRY_FILE = fileURLToPath(new URL('./workspace.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(ENTRY_FILE);
const require = createRequire(import.meta.url);
const { setAside: ASIDE_STATE } = STATE;

type Env = NodeJS.ProcessEnv;
type Out = (line: string) => void;
type Exec = typeof rt.execCommand;
interface IgnoreRow { category: string; name: string }
interface WorkspaceView { ignores: IgnoreRow[]; ignoredChildren: string[] }
interface WorkspaceRead { state: string; file: string | undefined; view: WorkspaceView }
interface Member { root: string; rel: string; ignores?: IgnoreRow[] | undefined; view?: { ignores?: IgnoreRow[] | undefined } | undefined }
interface Chain { notes: string[]; members: Member[] }
interface TopRow { root: string; rel: string; depth: 0; parentRel: null; state: string }
interface BelowRow { root: string; rel: string; depth: number; parentRel: string; state: string }
type TreeRow = TopRow | BelowRow
// Only the top row sits at depth 0 and has no parent.
const isBelow = (row: TreeRow): row is BelowRow => row.depth !== 0;
interface JoinVerdict { ok: boolean; why?: string; parent?: { rel: string } | null }
interface LibraryResult { ok: boolean; lines: string[]; code: number }
interface WriteResult { ok: boolean; why?: string; changed?: boolean }
interface RoleAsk { why?: string; options: string[]; answers: string[] }
interface Plan { before?: unknown }
interface PlanRead { plan?: Plan | null; why?: string }
interface PlanEntry { rel: string; scope: string; version: string; add: string; drop: string; asks: string[] }
interface BackRead { file?: string; plan?: Plan; why?: string | undefined }
interface LeaveResult { left?: boolean; why?: string; line?: string }
interface KeepResult { why?: string; carry?: unknown }
interface CheckedNested { why?: string | undefined }
interface NestedModule
{
    check(opts: { root: string; rel: string | undefined; exec: Exec }): CheckedNested;
    removeNested(opts: CheckedNested & { sourceDir: string; shippedDeny: readonly string[]; out: Out }): number;
}
interface LinksModule { checkLinks(opts: { projectRoot: string; record: unknown; members: Member[]; rt: typeof rt }): { path: string; state: string }[] }
interface LayoutVariables { variablesOf(root: string, opts: { env: Env; dataRoot: string }): { notes: string[] } }
interface LedgerRead { account?: Record<string, Record<string, string> | undefined> }
interface Stamp
{
    installScope(root: string): string;
    stampFiles(opts: { projectRoot: string }): { read: string | null | undefined };
    markLine(file: string, key: string, value: string | null): boolean;
    readLedger(file: string): LedgerRead | null;
    readLinks(file: string): unknown[];
    readMemberPicks(file: string): string[] | null;
    readOwnPicks(file: string): string[] | null;
    readVersion(file: string | null | undefined): string | null;
}
// What this file calls of the plain-JavaScript library modules, typed once where each is bound: their inferred option objects drop the keys passed here.
interface Workspace
{
    joinVerdict(root: string, opts: { env: Env; exec: Exec }): JoinVerdict;
    nameOfRel(root: string, rel: string): string | null | undefined;
    register(root: string, opts: { env: Env; exec: Exec }): LibraryResult;
    leaveParent(opts: { projectRoot: string; env: Env; log: Out }): LeaveResult;
    applyRole(root: string, role: string, opts: { env: Env; exec: Exec }): LibraryResult;
    workspaceOn(opts: { env: Env; projectRoot: string }): boolean;
    roleText(role: unknown): string;
    roleOf(root: string, opts: { env: Env; log: Out }): unknown;
    roleAsk(root: string, opts: { env: Env; exec: Exec; when: string; log: Out }): RoleAsk | null;
    emptyRecord(): unknown;
    addIgnore(model: unknown, category: string | undefined, name: string): unknown;
    removeIgnore(model: unknown, category: string | undefined, name: string): unknown;
    writeWorkspace(root: string, edit: (model: unknown) => unknown, opts: { env?: Env; log?: Out; runRoot?: string }): WriteResult;
    subtree(root: string, opts: { env: Env; log?: Out }): TreeRow[];
    readWorkspace(root: string, opts: { env: Env }): WorkspaceRead;
    sayGarbage(file: string | undefined, root: string, out: Out): void;
    chain(root: string, opts: { env?: Env; maxDepth?: number }): Chain;
    stampedAncestors(root: string, opts: { env: Env }): unknown[];
    ruleNotes(opts: { projectRoot: string; env: Env }): string[];
    accountPaths(env: Env): { configDir: string; accountFile: string };
    readPlan(file: string): PlanRead;
    planLines(plan: Plan): string[];
    hintLines(root: string, opts: { env: Env }): string[];
    INSTRUCTION_KEY: string;
    instructionsBothState(opts: { projectRoot: string | undefined; env: Env; configDir: string; accountFile: string }): string;
    applyAccountInstructions(opts: { configDir: string }): { written?: boolean; why?: string; hash: string };
    removeAccountInstructions(opts: { configDir: string; hash: string }): { removed?: boolean; why: string };
    rescan(root: string, opts: { env: Env }): string[];
    nestedInstalls(root: string, opts: { env: Env }): string[];
    sameRepo(a: string, b: string, opts: { exec: Exec }): boolean;
    removeChild(model: unknown, line: string): unknown;
    realKey(root: string): string;
    markRefusal(root: string, rel: string, opts: { env: Env; exec: Exec }): string | null;
    keepOnLeave(root: string, opts: { env: Env; log: Out }): KeepResult;
    keepRules(root: string, opts: { env: Env; log: Out }): unknown;
    addIgnoredChild(model: unknown, rel: string, folds: unknown): unknown;
    diskFolds(root: string): unknown;
    carryModes(root: string, carry: unknown, opts: { log: Out }): unknown;
    stampedUnder(root: string, folder: string): string[];
    checkLoads(opts: { projectRoot: string; env: Env; claudeBin: string; managedFile: string }): { state: string; why?: string; misses: string[] };
    managedSettingsFile(): string;
    olderProjectLines(opts: { conversions: unknown; release: unknown; compare: unknown; env: Env }): string[];
    takeConversions(): unknown;
}
const ws = wsModule as unknown as Workspace;
const stamp = stampModule as unknown as Stamp;
// Lazy, and workspace.js must never require settings.mts, copy.mts or uninstall.js at the top either: they reach `hook-prelude.mts`
// (settings.mts -> derive-state.js -> hook-prelude.mts, and copy.mts), whose line 67 runs `layout.applyVariables(<cwd project>)` at load
// and changes `process.env`, which `role --answer leave` then reads (AC15, AC24 of install-workspace.test.mts).
const nestedMod = () => require('./install/nested.mts') as NestedModule;
const includeFx = () => require('./workspace-include/effects.mts') as typeof import('./workspace-include/effects.mts');

// This CLI's own flags stop at `--`; what follows is `answer`'s installer arguments.
const own = process.argv.indexOf('--') < 0 ? process.argv : process.argv.slice(0, process.argv.indexOf('--'));
function arg(name: string, fallback: string): string;
function arg(name: string): string | undefined;
function arg(name: string, fallback?: string): string | undefined
{
    const i = own.indexOf(name);
    return i >= 0 ? own[i + 1] : fallback;
}
const args = (name: string) => own.flatMap((a, i) =>
{
    const next = own[i + 1];
    return a === name && next !== undefined ? [next] : [];
});
const has = (name: string) => own.includes(name);

class Exit extends Error
{
    code: number;
    constructor(code: number, line?: string | undefined) { super(line); this.code = code; }
}
const isUsageError = (e: unknown): e is Error & { usage: unknown } => e instanceof Error && 'usage' in e;
const codeOf = (e: unknown): unknown => (e instanceof Error && 'code' in e ? e.code : undefined);
const bad = (line: string) => new Exit(2, `!! workspace: ${line}`);

const env = process.env;
const exec = rt.execCommand;
const realOf = (p: string) => { try { return fs.realpathSync.native(p); } catch { return path.resolve(p); } };

// The run's --root, checked and resolved once; a later call returns the first answer.
let rootMemo: string | null = null;
function rootArg()
{
    if (rootMemo !== null) return rootMemo;
    const root = arg('--root');
    if (!root) throw bad('--root <dir> is required');
    if (!fs.existsSync(root)) throw bad(`--root ${root} does not exist`);
    rootMemo = realOf(root);
    return rootMemo;
}

// A folder name or rel in a tab-separated line: a TAB or line break inside it would split the field or the line.
const field = (text: unknown) => String(text).replace(/[\t\r\n]/g, ' ');

function parentVerb(out: Out)
{
    const v = ws.joinVerdict(rootArg(), { env, exec });
    if (!v.parent) out('parent: none');
    else
    {
        const name = ws.nameOfRel(rootArg(), v.parent.rel);
        const tail = name ? `\tname=${field(name)}` : '';
        out(v.ok ? `parent: ${field(v.parent.rel)}\tchild=yes${tail}` : `parent: ${field(v.parent.rel)}\tchild=no\twhy=${v.why}${tail}`);
    }
}

// A library result's lines, its failure as the exit code with the `!!` line last.
function report(out: Out, r: LibraryResult)
{
    if (r.ok) { for (const line of r.lines) out(line); return; }
    for (const line of r.lines.slice(0, -1)) out(line);
    throw new Exit(r.code, r.lines[r.lines.length - 1]);
}

function register(out: Out)
{
    report(out, ws.register(rootArg(), { env, exec }));
}

function unregister(out: Out)
{
    const r = ws.leaveParent({ projectRoot: rootArg(), env, log: out });
    if (r.why) throw new Exit(r.why === 'locked' ? 3 : 1, `!! ${r.line}`);
    if (!r.left) out('workspace: no parent line - nothing to remove');
}

function join(out: Out)
{
    const answer = arg('--answer');
    if (answer !== 'join' && answer !== 'none') throw bad('--answer takes join or none');
    report(out, ws.applyRole(rootArg(), answer === 'join' ? 'child' : 'standalone', { env, exec }));
    out(`join: ${answer}`);
}

const WHEN = ['init', 'update', 'configure'];
function roleVerb(out: Out)
{
    const root = rootArg();
    const answer = arg('--answer');
    if (answer !== undefined) return report(out, ws.applyRole(root, answer, { env, exec }));
    const when = arg('--when', 'configure');
    if (!WHEN.includes(when)) throw bad(`--when takes ${WHEN.join(', ')}`);
    out(`role: ${ws.roleText(ws.workspaceOn({ env, projectRoot: root }) ? ws.roleOf(root, { env, log: out }) : null)}`);
    const ask = ws.roleAsk(root, { env, exec, when, log: out });
    if (!ask) return;
    if (ask.why) out(`why: ${field(ask.why)}`);
    ask.options.forEach((label, i) => out(`ask: ${field(label)}\t${ask.answers[i]}`));
}

function ignore(out: Out)
{
    const root = rootArg();
    const add = arg('--add');
    const remove = arg('--remove');
    if ((add === undefined) === (remove === undefined)) throw bad("ignore takes one of --add or --remove '<category> <name>'");
    const [category, name, ...rest] = String(add ?? remove).trim().split(/\s+/);
    if (!name || rest.length) throw bad(`'${add ?? remove}' is not '<category> <name>'`);
    // The mutators throw on a bad line; writeWorkspace would read that as an unwritable file.
    try { ws.addIgnore(ws.emptyRecord(), category, name); }
    catch (e) { throw bad((e instanceof Error ? e.message : String(e)).replace(/^workspace: /, '')); }
    const r = ws.writeWorkspace(root, (m) => (add !== undefined ? ws.addIgnore(m, category, name) : ws.removeIgnore(m, category, name)), { env, log: out });
    if (!r.ok) throw new Exit(r.why === 'locked' ? 3 : 1, `!! workspace: this project's workspace file could not be written (${r.why})`);
    out(`workspace: ignore ${category} ${name} ${add !== undefined ? (r.changed ? 'added' : 'kept') : (r.changed ? 'removed' : 'not there')}`);
}

function children(out: Out)
{
    for (const row of ws.subtree(rootArg(), { env, log: out }).filter((r) => r.depth === 1)) out(`child: ${field(row.rel)}\t${row.state}`);
}

const list = (lines: string[]) => (lines.length ? lines.join(', ') : '-');

function status(out: Out)
{
    const root = rootArg();
    const models = require('../stack/hooks/agent-models.mts') as typeof import('../stack/hooks/agent-models.mts');
    const host = arg('--host', 'claude');
    if (!models.HOSTS.includes(host)) throw bad(`--host takes ${models.HOSTS.join(' or ')}`);
    out(`role: ${ws.roleText(ws.workspaceOn({ env, projectRoot: root }) ? ws.roleOf(root, { env, log: out }) : null)}`);
    const own = ws.readWorkspace(root, { env });
    // a garbage record: its one line, once, whether or not roleOf (the switch on) named it already
    if (own.state === 'garbage') ws.sayGarbage(own.file, root, out);
    const linked = ws.chain(root, { env });
    for (const n of linked.notes) out(n);
    const parent = linked.members[0];
    out(`workspace: parent ${parent ? parent.rel : 'none'}`);
    const parentName = parent && ws.nameOfRel(root, parent.rel);
    if (parentName) out(`workspace: parent-folder ${parentName}`);
    // R067: the excludes are written for every stamped folder above, joined or not - validate's load check keys on this.
    out(`installed-above: ${ws.workspaceOn({ env, projectRoot: root }) ? ws.stampedAncestors(root, { env }).length : 0}`);
    const stampFile = stamp.stampFiles({ projectRoot: root }).read;
    const ownPicks = (stampFile && stamp.readOwnPicks(stampFile)) || [];
    out(`own: ${list(ownPicks)}`);
    out(`ignored: ${list(own.view.ignores.map((i) => `${i.category} ${i.name}`))}`);
    if (own.view.ignoredChildren.length) out(`ignored-children: ${own.view.ignoredChildren.join(', ')}`);
    // The stage 3 links: whole, or each entry that is not, then the picks this root holds for a member below.
    const record = stampFile ? stamp.readLinks(stampFile) : [];
    const broken = (require('./install/links.mts') as LinksModule).checkLinks({ projectRoot: root, record, members: linked.members, rt }).filter((c) => c.state !== 'ok');
    if (record.length) out(broken.length ? broken.map((c) => `  !! link ${c.path}: ${c.state}`).join('\n') : `links: ${record.length} whole`);
    const held = (stampFile && stamp.readMemberPicks(stampFile)) || [];
    if (held.length) out(`held for members: ${held.sort().join(', ')}`);
    for (const l of ws.ruleNotes({ projectRoot: root, env })) out(l);
    // THE MODEL FILE: what .alfred/agents.json applies here. The dispatch guard applies it, so with the guard off - the off-list, or the minimal
    // profile, which a command's shell has no variable for and reads from the account settings - no entry is.
    const read = models.entries({ start: root, env, host });
    let stored: string | undefined = '';
    try { const configs: Record<string, { options: { hook_profile: string } }> = JSON.parse(fs.readFileSync(path.join(ws.accountPaths(env).configDir, 'settings.json'), 'utf8')).pluginConfigs; stored = Object.entries(configs).find(([id]) => id.split('@')[0] === BRAND.core)?.[1].options.hook_profile; } catch { /* none stored */ }
    const guardOff = /(^|,)\s*guard-unapproved-dispatch(\.js)?\s*(,|$)/i.test([env.ALFRED_CODE_HOOKS_OFF, (require('../stack/hooks/layout.mts') as typeof import('../stack/hooks/layout.mts')).hooksOffOf(root, { env })].join(',')) ? 'the off-list' : String(env.CLAUDE_PLUGIN_OPTION_HOOK_PROFILE || stored).trim().toLowerCase() === 'minimal' ? 'the minimal profile' : '';
    if (guardOff) out(`models: not applied - guard-unapproved-dispatch is off (${guardOff})`);
    else if (!read.applied.length) out('models: none');
    else for (const row of read.applied) out(`models: ${row.kind} ${row.name} = ${row.model} (${row.from})`);
    for (const p of read.problems) out(`  !! agents.json (${p.from}): ${p.text}`);
    const installed = arg('--installed');
    if (installed === undefined) out('from-root: unknown - pass --installed <plan json>');
    else
    {
        const read = ws.readPlan(installed);
        if (!read.plan) out(`from-root: unknown - ${read.why}`);
        else if (!parent) out('from-root: -');
        else
        {
            const mine = new Set(ownPicks);
            out(`from-root: ${list(ws.planLines(read.plan).filter((l) => !mine.has(l)))}`);
        }
    }
    // Release 3: what a linked child reads from its ancestors - their docs roots that exist, nearest first, and the
    // workspace root's memory index - or `ignored` where its own file, or a nearer member's for the memory, takes them out.
    if (parent && ws.workspaceOn({ env, projectRoot: root }))
    {
        const lay = require('../stack/hooks/layout.mts') as typeof import('../stack/hooks/layout.mts');
        const drops = (ignores: IgnoreRow[] | undefined, what: string) => (ignores || []).some((i) => i.category === what && i.name === 'root');
        const docs = lay.ancestorPrefsDirs(root, { env }).map((e) => path.dirname(e.dir)).filter((d) => fs.existsSync(d));
        out(`docs: ${drops(own.view.ignores, 'docs') ? 'ignored' : list(docs)}`);
        const nearer = linked.members.slice(0, -1).map((m) => m.ignores || (m.view && m.view.ignores));
        let index = '-';
        if ([own.view.ignores, ...nearer].some((i) => drops(i, 'memory'))) index = 'ignored';
        else
        {
            const dir = lay.workspaceMemoryOf(root, { env });
            try { if (dir && fs.readFileSync(path.join(dir, 'MEMORY.md'), 'utf8').trim()) index = path.join(dir, 'MEMORY.md'); }
            catch { /* no index */ }
        }
        out(`memory: ${index}`);
    }
    let check = null;
    try { check = JSON.parse(fs.readFileSync(path.join(path.dirname(own.file || ''), 'state', 'workspace-check.json'), 'utf8')); }
    catch { /* no load check has run here */ }
    out(check && check.state && check.at ? `check: ${check.state} ${check.at}` : 'check: never');
    for (const line of ws.hintLines(root, { env })) out(line);
    // variables.js show's notes (D7): a guard key, a key never read, a key named like a credential - never a value.
    for (const note of (require('../stack/hooks/layout.mts') as LayoutVariables).variablesOf(root, { env, dataRoot: (require('./install/variables.mts') as typeof import('./install/variables.mts')).rootOf(root) }).notes) out(note);
    // The secrets chain by key and source - the nearest store's key wins - never a value.
    const secrets = (require('../stack/hooks/secret-chain.mts') as typeof import('../stack/hooks/secret-chain.mts')).chainOf(root, { env });
    for (const [key, rel] of Object.entries(secrets.from)) out(`secrets: ${key} ${rel === '.' ? 'own' : `from ${rel}`}`);
}

function accountInstructions(out: Out)
{
    const roots = args('--root');
    if (!roots.length) throw bad('--root <dir> is required');
    for (const r of roots) if (!fs.existsSync(r)) throw bad(`--root ${r} does not exist`);
    const real = roots.map(realOf);
    const modes = ['--check', '--apply', '--decline', '--remove'].filter(has);
    if (modes.length !== 1) throw bad('account-instructions takes one of --check, --apply, --decline or --remove');
    const { configDir, accountFile } = ws.accountPaths(env);
    const stamps = real.map((root) => ({ root, file: stamp.stampFiles({ projectRoot: root }).read }));
    // markLine over each named stamp; a stamp it cannot change is named, the rest still written.
    const markAll = (key: string, value: string | null) =>
    {
        let marked = 0;
        for (const s of stamps)
        {
            if (s.file && stamp.markLine(s.file, key, value)) marked += 1;
            else if (value !== null && (!s.file || !fs.existsSync(s.file))) out(`!! workspace: no stamp in ${s.root} - not recorded there`);
        }
        return marked;
    };
    const row = (hash: string) => `settings.json:${ws.INSTRUCTION_KEY}=${hash}`;
    if (modes[0] === '--check')
    {
        out(`instructions-both: ${ws.instructionsBothState({ projectRoot: real[0], env, configDir, accountFile })}`);
        return;
    }
    if (modes[0] === '--decline')
    {
        out(`instructions-both: declined - recorded in ${markAll('instructions-both', 'declined')} stamp(s)`);
        return;
    }
    if (modes[0] === '--apply')
    {
        const r = ws.applyAccountInstructions({ configDir });
        if (!r.written)
        {
            // Already set is the user's value or an earlier run's - recorded by whichever stamp wrote it, never claimed here.
            if (r.why === 'already set') { out('instructions-both: set - already in the account, not recorded as the stack\'s'); return; }
            throw new Exit(1, `!! workspace: the account key was not written - ${r.why}`);
        }
        out(`instructions-both: set - recorded in ${markAll('managed-account', row(r.hash))} stamp(s)`);
        return;
    }
    // --hash: the key's hash where no stamp records it any more (a finished uninstall prints it).
    const given = arg('--hash');
    if (given !== undefined && !/^[0-9a-f]{64}$/.test(given)) throw bad('--hash takes the 64-character sha256 the uninstall printed');
    const held = given || stamps.map((s) => ((((s.file && stamp.readLedger(s.file)) || {}).account || {})['settings.json'] || {})[ws.INSTRUCTION_KEY]).find(Boolean);
    if (!held)
    {
        out('instructions-both: no named stamp records the account key - nothing removed');
        return;
    }
    const r = ws.removeAccountInstructions({ configDir, hash: held });
    if (!r.removed && /not valid JSON|could not be written/.test(r.why)) throw new Exit(1, `!! workspace: the account key was not removed - ${r.why}`);
    // Removed, already gone or changed since (the user's now): either way no stamp records it any more.
    markAll('managed-account', null);
    out(r.removed ? 'instructions-both: removed' : `instructions-both: not removed - ${r.why}`);
}

// ------------------------------------------------------------------ the cascade

function sourceArg()
{
    const source = arg('--source');
    if (!source) throw bad('--source <repo> is required');
    if (!fs.existsSync(path.join(source, 'scripts', 'install', 'alfred-code.js'))) throw bad(`--source ${source} holds no scripts/install/alfred-code.js`);
    return path.resolve(source);
}

const csv = (lines: string[]) => (lines.length ? lines.join(',') : '-');
const installer = (source: string) => path.join(source, 'scripts', 'install', 'alfred-code.js');

// A project's read-back through the installer's own --print-plan, from `parentPlan` when it is a child: { file, plan }
// or { why } - Task 9's checks (failures, an unreadable settings file, a blind listing) included.
function readBack(root: string, source: string, file: string, parentPlan: string | null | undefined): BackRead
{
    const r = rt.spawnCommand(process.execPath, [installer(source), 'update', '--source', source, '--scope', stamp.installScope(root), '--installed-only',
        '--print-plan', '--plan-out', file, ...(parentPlan ? ['--parent-plan', parentPlan] : [])], { cwd: root, encoding: 'utf8', stdio: 'pipe', timeout: 120000 });
    if (r.error || r.status !== 0) return { why: r.error ? r.error.message : `the read-back exited ${r.status}` };
    const read = ws.readPlan(file);
    return read.plan ? { file, plan: read.plan } : { why: read.why };
}

const ASK = [/^docs-move: offer /, /^instructions-file: .*\bupdate=ask/, /^instructions-both: ask$/, /^workspace: role-ask /];

// The project's own asks, as update-preflight prints them for it.
function asksOf(root: string)
{
    const r = rt.spawnCommand(process.execPath, [path.join(import.meta.dirname, 'update-preflight.js'), '--asks', '--root', root], { cwd: root, encoding: 'utf8', stdio: 'pipe', timeout: 60000 });
    return String(r.stdout || '').split('\n').filter((l) => ASK.some((re) => re.test(l)));
}

// F24 (the 2026-10-28 workspace run): update-workspace.md asked for the project rows as one table and the model built it
// by hand. The plan prints it, ending on a `total:` line the paste gate (guard-layer-table.js) proves before update asks.
export function renderPlanTable(entries: PlanEntry[]): string[]
{
    const head = ['project', 'scope', 'version', 'adds', 'drops', 'asks'];
    const rows = entries.map((e) => [e.rel, e.scope, e.version, e.add, e.drop, e.asks.length ? e.asks.join('; ') : '-']);
    const width = head.map((h, i) => Math.max(h.length, ...rows.map((r) => String(r[i]).length)));
    const line = (cells: unknown[]) => cells.map((c, i) => String(c).padEnd(width[i] ?? 0)).join(' | ').trimEnd();
    return [line(head), ...rows.map(line), `total: ${entries.length} projects`];
}

function planVerb(out: Out)
{
    const top = rootArg();
    const source = sourceArg();
    // Off, update reads no cascade text: no tree, no projection, nothing cascades.
    if (!ws.workspaceOn({ env, projectRoot: top }))
    {
        out('workspace-plan: off - ALFRED_CODE_WORKSPACE is 0');
        return;
    }
    let snapshot = '?';
    try { snapshot = JSON.parse(fs.readFileSync(path.join(source, 'setup-plugin', '.claude-plugin', 'plugin.json'), 'utf8')).version || '?'; }
    catch { /* a snapshot with no plugin.json names no version */ }
    const rows = ws.subtree(top, { env });
    // A listed child that lost its own `.git` is part of this repository now: no project row, only a `nested:` one.
    // A child the root set aside, and every row below it, runs nothing: it is named once, as `set-aside:`, and never as `nested:`.
    const aside = includeFx().readSkipped(top, rows, { env });
    const joinedNested = new Set(rows.filter((r) => isSameRepoChild(r, top) && !aside.skipped.has(r.rel)).map((r) => r.rel));
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'workspace-plan-'));
    try
    {
        out(`workspace-plan: ${rows.filter((r) => r.state === 'ok' && !joinedNested.has(r.rel) && !aside.skipped.has(r.rel)).length} projects`);
        const entries: PlanEntry[] = [];
        const plans = new Map();
        const parents = new Set(rows.map((r) => r.parentRel).filter((r) => r !== null));
        for (const [i, row] of rows.entries())
        {
            if (row.state !== 'ok' || joinedNested.has(row.rel) || aside.skipped.has(row.rel)) continue;
            // The top project's own changes and asks are its walk's (the preflight printed them): its read-back is taken
            // only to project its children, so a standalone update spawns nothing here.
            if (row.parentRel === null)
            {
                if (parents.has(row.rel))
                {
                    const got = readBack(row.root, source, path.join(tmp, `${i}.json`), null);
                    if (got.plan) plans.set(row.rel, got.file);
                    else out(`!! workspace-plan: the read-back of . failed (${got.why}) - no child is projected`);
                }
                const entry: PlanEntry = { rel: '.', scope: stamp.installScope(row.root), version: `${stamp.readVersion(stamp.stampFiles({ projectRoot: row.root }).read) || '?'}->${snapshot}`, add: '-', drop: '-', asks: [] };
                entries.push(entry);
                out(`project: .\tscope=${entry.scope}\tversion=${entry.version}\tadd=-\tdrop=-`);
                continue;
            }
            const version = stamp.readVersion(stamp.stampFiles({ projectRoot: row.root }).read) || '?';
            const parentPlan = plans.get(row.parentRel);
            let add = '?';
            let drop = '?';
            let why = !parentPlan ? `no projection - ${row.parentRel} could not be read` : null;
            if (!why)
            {
                const got = readBack(row.root, source, path.join(tmp, `${i}.json`), parentPlan);
                if (got.plan)
                {
                    plans.set(row.rel, got.file);
                    const after = ws.planLines(got.plan);
                    const before = Array.isArray(got.plan.before) ? got.plan.before : after;
                    add = csv(after.filter((l) => !before.includes(l)));
                    drop = csv(before.filter((l) => !after.includes(l)));
                }
                else why = `no projection - ${got.why}`;
            }
            const entry: PlanEntry = { rel: row.rel, scope: stamp.installScope(row.root), version: `${version}->${snapshot}`, add, drop, asks: [] };
            entries.push(entry);
            out(`project: ${field(row.rel)}\tscope=${entry.scope}\tversion=${entry.version}\tadd=${add}\tdrop=${drop}`);
            if (why) out(`  !! ${why}`);
            for (const l of asksOf(row.root)) { out(`  ${l}`); entry.asks.push(l.trim()); }
        }
        for (const rel of aside.heads) out(`${ASIDE_STATE}: ${field(rel)}`);
        for (const row of rows.filter((r) => r.state === ROW_GONE && !aside.skipped.has(r.rel))) out(`gone: ${field(row.rel)}`);
        let rescanned = 0;
        if (has('--rescan'))
        {
            for (const rel of ws.rescan(top, { env })) { out(`rescan: ${rel}`); rescanned += 1; }
        }
        for (const rel of aside.without([...new Set([...(has('--rescan') ? ws.nestedInstalls(top, { env }) : []), ...joinedNested])].sort())) { out(`nested: ${field(rel)}`); rescanned += 1; }
        if (entries.length >= 2 || rescanned) for (const l of renderPlanTable(entries)) out(l);
    }
    finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}

// Each ask line plan prints, and the installer flag that answers it.
const ANSWER_FLAGS = ['--docs-root-move', '--docs-root-leave', '--instructions-file', '--instructions-at', '--add'];
const projectRel = (rel: string) => rel === '.' || (/^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*$/.test(rel) && rel.split('/').every((p) => p !== '.' && p !== '..'));

// [flag, value, ...] checked as the installer checks it; the line that refuses it, or null.
function answersRefused(list: unknown)
{
    if (!Array.isArray(list) || list.length % 2 || list.some((v) => typeof v !== 'string')) return 'is not <flag> <value> pairs';
    for (let i = 0; i < list.length; i += 2) if (!ANSWER_FLAGS.includes(list[i])) return `hold ${list[i]} - not an answer the cascade passes`;
    // As the cascade passes them: after --installed-only, which an --add needs.
    try { parseArgs(['update', '--installed-only', ...list]); }
    catch (e) { if (isUsageError(e) && e.usage) return e.message; throw e; }
    return null;
}

function readAnswers(file: string, { absentOk }: { absentOk: boolean }): Record<string, unknown>
{
    let text;
    try { text = fs.readFileSync(file, 'utf8'); }
    catch (e) { if (absentOk && codeOf(e) === 'ENOENT') return {}; throw bad(`the answers file ${file} could not be read`); }
    let data;
    try { data = JSON.parse(text); }
    catch { throw bad(`the answers file ${file} does not parse - left as it is`); }
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw bad(`the answers file ${file} is not a { "<project>": [...] } map - left as it is`);
    return data;
}

// `--hold` is the user's 'No, only this project', kept as the top project's entry: written at the ask, so the cascade call
// after this project's own run is one line on either answer.
const HOLD = 'hold';

function answer(out: Out)
{
    const file = arg('--file');
    if (has('--hold'))
    {
        if (!file) throw bad('answer --hold takes --file <json>');
        const data = readAnswers(file, { absentOk: true });
        data['.'] = HOLD;
        const tmp = `${file}.${process.pid}.tmp`;
        fs.writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`);
        fs.renameSync(tmp, file);
        out('answer: . hold - the cascade runs nothing below');
        return;
    }
    const rel = arg('--project');
    if (!file || !rel) throw bad('answer takes --file <json> --project <rel> -- <flag> <value>...');
    if (!projectRel(rel)) throw bad(`--project ${rel} is not a path inside the top project`);
    const at = process.argv.indexOf('--');
    const given = at < 0 ? [] : process.argv.slice(at + 1);
    if (!given.length) throw bad('answer takes at least one <flag> <value> after --');
    const refusedGiven = answersRefused(given);
    if (refusedGiven) throw bad(`the answer ${refusedGiven}`);
    const data = readAnswers(file, { absentOk: true });
    const merged = Array.isArray(data[rel]) ? [...data[rel]] : [];
    for (let i = 0; i < given.length; i += 2)
    {
        const [flag, value] = [given[i], given[i + 1]];
        // Each --add is its own item; any other flag holds one value, the newest.
        const held = flag === '--add' ? merged.findIndex((v, j) => j % 2 === 0 && v === flag && merged[j + 1] === value) : merged.findIndex((v, j) => j % 2 === 0 && v === flag);
        if (held < 0) merged.push(flag, value);
        else merged[held + 1] = value;
    }
    const refused = answersRefused(merged);
    if (refused) throw bad(`the answers for ${rel} would ${refused} - the file is left as it was`);
    data[rel] = merged;
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`);
    fs.renameSync(tmp, file);
    out(`answer: ${rel} ${merged.join(' ')}`);
}

// What a run changed: every file under .claude/ and the workspace file, by path, size and sha256 - the stamp read
// without its two run times, which every run rewrites.
function treeHash(root: string)
{
    const rows: string[] = [];
    const add = (file: string, label: string) =>
    {
        let body;
        try { body = fs.readFileSync(file); }
        catch { return; }
        if (path.basename(file) === BRAND.stamp) body = Buffer.from(String(body).replace(/^installed(?:-ms)?:.*$/gm, ''));
        rows.push(`${label} ${body.length} ${crypto.createHash('sha256').update(body).digest('hex')}`);
    };
    const walk = (dir: string, rel: string): void =>
    {
        let entries;
        try { entries = fs.readdirSync(dir, { withFileTypes: true }); }
        catch { return; }
        for (const e of entries.sort((a, b) => a.name.localeCompare(b.name)))
        {
            const p = path.join(dir, e.name);
            if (e.isDirectory() && !e.isSymbolicLink()) walk(p, `${rel}/${e.name}`);
            else add(p, `${rel}/${e.name}`);
        }
    };
    walk(path.join(root, '.claude'), '.claude');
    const own = ws.readWorkspace(root, { env }).file;
    if (own) add(own, path.basename(own));
    return rows.join('\n');
}

const FAILED_LINE = /^(?:==>)?\s*\d+ step\(s\) reported a failure above/m;
// ignore-child's three closing lines (W3 Task 7).
const IGNORED_RELEASED = (rel: string) => `workspace: ${rel} ignored - nothing of this workspace reaches it`;
const IGNORED_STAMPED = (rel: string) => `workspace: ${rel} ignored - its exclude rows are written at this root's next update, its disabled-server rows at its own`;
const IGNORED_SWITCH_OFF = (rel: string) => `workspace: ${rel} ignored - its ALFRED_CODE_WORKSPACE is 0, so its update released nothing: it keeps its parent line, and Claude Code still loads this workspace's instruction files there until the switch is on and an update runs there`;
const IGNORED_BELOW_FAILED = (rel: string) => `!! workspace: ${rel} ignored and its own update finished, but a project below it did not (the cascade lines above) - run /alfred-code:update in that project`;
// A cascade's summary line: a failed or skipped project below is a cascade that did not finish (the cascade exits 0); a nested one is not.
const CASCADE_SHORT = /^cascade: done \d+ updated, (\d+) failed, (\d+) skipped/m;
const IGNORED_NO_INSTALL = (rel: string) => `workspace: ${rel} ignored - no install there: the stack sends it nothing; Claude Code still loads this workspace's instruction files, .claude/rules and .mcp.json servers into it until an install there writes the exclude and disabled-server rows`;

// A project row below the top that sits in the top's own git repository: the cascade would resolve it to the top.
const isSameRepoChild = (row: TreeRow, top: string) => row.depth > 0 && row.state === 'ok' && ws.sameRepo(row.root, top, { exec });

function cascade(out: Out)
{
    const top = rootArg();
    if (!ws.workspaceOn({ env, projectRoot: top }))
    {
        out('cascade: off - ALFRED_CODE_WORKSPACE is 0');
        return;
    }
    const file = arg('--answers');
    // An absent file is a walk that answered nothing: each offer stays an offer. An explicit --hold reads none.
    const answers = file && !has('--hold') ? readAnswers(file, { absentOk: true }) : {};
    // The user answered 'only this project': no read-back, no run, and a gone child keeps its line until a real cascade.
    if (has('--hold') || answers['.'] === HOLD)
    {
        // A gone row is no project to update later, only its line: it is named apart and left out of the count.
        const all = ws.subtree(top, { env });
        const { skipped } = includeFx().readSkipped(top, all, { env });
        const below = all.filter((r) => r.depth > 0);
        const heldState = (r: TreeRow) => (skipped.has(r.rel) ? ASIDE_STATE : r.state === ROW_GONE ? 'gone-kept' : 'held');
        for (const r of below) out(`cascade: ${field(r.rel)}\t${heldState(r)}`);
        const setAside = below.filter((r) => skipped.has(r.rel)).length;
        out(`cascade: done 0 updated, 0 failed, 0 skipped, ${below.filter((r) => r.state !== ROW_GONE && !skipped.has(r.rel)).length} held${setAside ? `, ${setAside} set aside` : ''}`);
        return;
    }
    const source = sourceArg();
    const rows = ws.subtree(top, { env });
    const { skipped } = includeFx().readSkipped(top, rows, { env });
    const byRel = new Map<string | null, TreeRow>(rows.map((r) => [r.rel, r]));
    const hasChildren = new Set(rows.map((r) => r.parentRel).filter((r) => r !== null));
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'workspace-cascade-'));
    const plans = new Map();
    const blocked = new Set();
    const count: Record<string, number> = { updated: 0, failed: 0, skipped: 0, nested: 0, [ASIDE_STATE]: 0 };
    const row = (rel: string, state: string) => { out(`cascade: ${field(rel)}\t${state}`); if (state in count) count[state] = (count[state] ?? 0) + 1; };
    try
    {
        // The top project ran before the cascade (update's own run): its read-back is taken once, here.
        const topBack = readBack(top, source, path.join(tmp, '0.json'), null);
        if (topBack.plan) plans.set('.', topBack.file);
        else
        {
            out(`!! cascade: the read-back of . failed (${topBack.why}) - every child is skipped`);
            blocked.add('.');
        }
        for (const [i, r] of rows.entries())
        {
            if (!isBelow(r)) continue;
            if (skipped.has(r.rel)) { row(r.rel, ASIDE_STATE); continue; }
            if (blocked.has(r.parentRel)) { blocked.add(r.rel); row(r.rel, 'skipped'); continue; }
            const parent = byRel.get(r.parentRel);
            if (parent === undefined) throw new Error(`cascade: ${r.rel} names ${r.parentRel}, which is no row of the tree`);
            if (r.state === ROW_GONE)
            {
                const line = r.parentRel === '.' ? r.rel : r.rel.slice(r.parentRel.length + 1);
                ws.writeWorkspace(parent.root, (m) => ws.removeChild(m, line), { runRoot: top, log: out });
                row(r.rel, ROW_GONE);
                continue;
            }
            if (isSameRepoChild(r, top))
            {
                out(`cascade: ${r.rel} is part of this repository now - not updated; /alfred-code:update offers to remove its install`);
                blocked.add(r.rel);
                row(r.rel, 'nested');
                continue;
            }
            const first = ws.chain(r.root, { maxDepth: 1 }).members[0];
            if (!first || ws.realKey(first.root) !== ws.realKey(parent.root))
            {
                out(`!! cascade: ${r.rel} does not name ${r.parentRel} as its parent - skipped; join it again or run workspace.js unregister there`);
                blocked.add(r.rel);
                row(r.rel, 'skipped');
                continue;
            }
            const given = answers[r.rel] === undefined ? [] : answers[r.rel];
            const refused = answersRefused(given);
            if (refused)
            {
                out(`!! cascade: the answers for ${r.rel} ${refused}; skipped`);
                blocked.add(r.rel);
                row(r.rel, 'skipped');
                continue;
            }
            const before = treeHash(r.root);
            const run = rt.spawnCommand(process.execPath, [installer(source), 'update', '--source', source, '--scope', stamp.installScope(r.root), '--installed-only', '--keep-pins',
                '--parent-plan', plans.get(r.parentRel), ...(given as string[])], { cwd: r.root, encoding: 'utf8', stdio: 'pipe', timeout: 600000 });
            const said = String(run.stdout || '');
            let failed = Boolean(run.error) || run.status !== 0 || FAILED_LINE.test(said);
            let why: string[] = [];
            if (failed) why = said.split('\n').filter((l) => /^==>\s+!! /.test(l)).map((l) => `  ${l.replace(/^==>\s+/, '')}`);
            if (run.error) why.push(`  !! ${run.error.message}`);
            else if (run.status !== 0) why.push(`  !! the run exited ${run.status}`);
            if (!failed && hasChildren.has(r.rel))
            {
                const back = readBack(r.root, source, path.join(tmp, `${i}.json`), plans.get(r.parentRel));
                if (back.plan) plans.set(r.rel, back.file);
                else { failed = true; why = [`  !! the read-back after the run failed (${back.why})`]; }
            }
            if (failed)
            {
                blocked.add(r.rel);
                row(r.rel, 'failed');
                for (const l of why.slice(0, 5)) out(l);
                continue;
            }
            row(r.rel, treeHash(r.root) === before ? 'unchanged' : 'updated');
            // the child's own run names itself `.`; below this top it is named by its path
            const reported = REPORT_LINE_AT_TOP.exec(said);
            if (reported) out(`report: ${field(r.rel)}: ${reported[1]}`);
        }
    }
    finally { fs.rmSync(tmp, { recursive: true, force: true }); }
    // A nested row is no failure and no skipped one: it follows `skipped`, so a reader of the line up to there keeps matching.
    out(`cascade: done ${count.updated} updated, ${count.failed} failed, ${count.skipped} skipped${count.nested ? `, ${count.nested} nested` : ''}${count[ASIDE_STATE] ? `, ${count[ASIDE_STATE]} set aside` : ''}`);
}

// W3 Task 7: a path below this root marked ignored. Each joined child at or below it keeps the values and rules it reads
// from the workspace first [F12], then the mark is written, then each child runs its own update - which releases it - and
// the cascade below it. A refusal or a missing --source writes nothing.
function ignoreChild(out: Out)
{
    const root = rootArg();
    const rel = arg('--add');
    if (rel === undefined) throw bad('ignore-child takes --add <rel>');
    const refused = ws.markRefusal(root, rel, { env, exec });
    if (refused) throw bad(refused);
    const joinedRows = ws.subtree(root, { env, log: out }).filter((r) => r.depth === 1 && r.state === 'ok' && (r.rel === rel || r.rel.startsWith(`${rel}/`)))
        .filter((r) => { const first = ws.chain(r.root, { env, maxDepth: 1 }).members[0]; return first && ws.realKey(first.root) === ws.realKey(root); });
    const source = joinedRows.length ? sourceArg() : '';
    const childEnv = { CLAUDE_CONFIG_DIR: env.CLAUDE_CONFIG_DIR };
    const carries: [TreeRow, unknown, Out][] = [];
    for (const r of joinedRows)
    {
        const say = (l: string) => out(l.replace(/^workspace: /, `workspace: ${r.rel}: `));
        const kept = ws.keepOnLeave(r.root, { env: childEnv, log: say });
        if (kept.why) throw new Exit(1, `!! workspace: ${r.rel} could not keep its values (${kept.why}) - nothing marked`);
        carries.push([r, kept.carry, say]);
        ws.keepRules(r.root, { env: childEnv, log: say });
    }
    const w = ws.writeWorkspace(root, (m) => ws.addIgnoredChild(m, rel, ws.diskFolds(root)), { env, log: out });
    if (!w.ok) throw new Exit(w.why === 'locked' ? 3 : 1, `!! workspace: this project's workspace file could not be written (${w.why})`);
    // The mark holds: the loader reads no member for these children now, so what they inherited from a member's mode file is carried into their own.
    for (const [r, carry, say] of carries) ws.carryModes(r.root, carry, { log: say });
    let failed = false;
    for (const r of joinedRows)
    {
        const run = rt.spawnCommand(process.execPath, [installer(source), 'update', '--source', source, '--scope', stamp.installScope(r.root), '--installed-only', '--keep-pins'],
            { cwd: r.root, encoding: 'utf8', stdio: 'pipe', timeout: 600000 });
        const said = String(run.stdout || '');
        if (run.error || run.status !== 0 || FAILED_LINE.test(said))
        {
            // The update's own !! reasons, as the cascade prints them.
            const why = said.split('\n').filter((l) => /^==>\s+!! /.test(l)).map((l) => `  ${l.replace(/^==>\s+/, '')}`);
            if (run.error) why.push(`  !! ${run.error.message}`);
            else if (run.status !== 0) why.push(`  !! the run exited ${run.status}`);
            for (const l of why.slice(0, 5)) out(l);
            failed = true;
            out(`!! workspace: ${r.rel} is ignored but its own update did not finish - run /alfred-code:update there`);
            continue;
        }
        // A switch at 0 freezes the workspace part of that update: nothing was released, and nothing below runs.
        if (!ws.workspaceOn({ env, projectRoot: r.root })) { out(IGNORED_SWITCH_OFF(r.rel)); continue; }
        const below = rt.spawnCommand(process.execPath, [ENTRY_FILE, 'cascade', '--root', r.root, '--source', source], { encoding: 'utf8', stdio: 'pipe', timeout: 600000, env });
        const cascadeSaid = String(below.stdout || '');
        for (const l of cascadeSaid.split('\n').filter(Boolean)) out(l);
        const short = CASCADE_SHORT.exec(cascadeSaid);
        if (below.error || below.status !== 0 || (short && (Number(short[1]) || Number(short[2])))) { failed = true; out(IGNORED_BELOW_FAILED(r.rel)); continue; }
        out(IGNORED_RELEASED(r.rel));
    }
    if (!joinedRows.length)
    {
        // A plain folder holding installed projects that never joined: each of them is named, as a project there would be.
        const folder = path.join(root, ...rel.split('/'));
        const stamped = fs.existsSync(folder) ? ws.stampedUnder(root, folder) : [];
        if (stamped.length) for (const s of stamped) out(IGNORED_STAMPED(s));
        else out(IGNORED_NO_INSTALL(rel));
    }
    if (failed) throw new Exit(1, '');
}

// --claude and --managed-file are the tests' seams; a real run takes `claude` from PATH and the OS's managed file.
function checkLoadsVerb(out: Out)
{
    const root = rootArg();
    const r = ws.checkLoads({ projectRoot: root, env, claudeBin: arg('--claude', 'claude'), managedFile: arg('--managed-file', ws.managedSettingsFile()) });
    if (r.state === 'skipped') { out(`check-loads: skipped - ${r.why}`); return; }
    out("check-loads: probe run - this project's own hooks ran, as in any session here");
    if (r.state === 'clean') out('check-loads: clean');
    else if (r.state === 'authenticated') out('!! check-loads: the probe authenticated');
    else if (r.state === 'misses') for (const m of r.misses) out(`!! check-loads: ${m} loaded twice - run /alfred-code:update`);
    else out(`!! check-loads: the probe failed - ${r.why}`);
}

// The stack's own files out of an install nested in the root's repository; the checks and the steps are install/nested.mts.
function removeNestedVerb(out: Out)
{
    const root = rootArg();
    const rel = arg('--path');
    const nested = nestedMod();
    const checked = nested.check({ root, rel, exec });
    if (checked.why) throw bad(checked.why);
    const { SHIPPED_DENY } = require('./install/alfred-code-command.mts') as typeof import('./install/alfred-code-command.mts');
    const code = nested.removeNested({ ...checked, sourceDir: path.join(import.meta.dirname, '..'), shippedDeny: SHIPPED_DENY, out });
    if (code) throw new Exit(code, '');
}

// The feature's own folder holds the rules and the reads and writes (project-structure); this only hands it the command line.
function includeVerb(out: Out)
{
    const { FLAG } = require('./workspace-include/constants.mts') as typeof import('./workspace-include/constants.mts');
    const given = Object.values(FLAG).filter(has);
    const result = (require('./workspace-include/effects.mts') as typeof import('./workspace-include/effects.mts')).runInclude({ root: rootArg(), values: Object.fromEntries(given.map((flag) => [flag, arg(flag)])) }, { env, out });
    if (result.code) throw new Exit(result.code, result.line);
}

const VERBS: Record<string, (out: Out) => void> = { parent: parentVerb, register, unregister, join, role: roleVerb, ignore, children, status, 'account-instructions': accountInstructions, plan: planVerb, answer, cascade, 'check-loads': checkLoadsVerb, 'ignore-child': ignoreChild, include: includeVerb, 'remove-nested': removeNestedVerb };

// Each line is written as it is made: a cascade that outruns its caller's budget leaves the rows it finished.
export function main(): number
{
    const out: Out = (line) => process.stdout.write(`${line}\n`);
    let code = 0;
    try
    {
        const verb = VERBS[process.argv[2] ?? ''];
        if (!verb) throw bad(`unknown verb '${process.argv[2] ?? ''}' - one of ${Object.keys(VERBS).join(', ')}`);
        verb(out);
    }
    catch (e)
    {
        if (!(e instanceof Exit)) throw e;
        if (e.message) out(e.message);
        code = e.code;
    }
    // workspace.json: each project an older release would now misread, the records this verb converted - against the
    // snapshot the CLI runs from.
    const { releaseVersion } = require('./install/alfred-code-command.mts') as typeof import('./install/alfred-code-command.mts');
    const { compareVersions } = require('./install/source.mts') as typeof import('./install/source.mts');
    for (const line of ws.olderProjectLines({ conversions: ws.takeConversions(), release: releaseVersion(path.join(import.meta.dirname, '..')), compare: compareVersions, env })) out(line);
    return code;
}

if (IS_MAIN) process.exitCode = main();
