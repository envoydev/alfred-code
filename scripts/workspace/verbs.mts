import fs from 'node:fs';
import path from 'node:path';
import * as ws from '../install/workspace.mts';
import * as stamp from '../install/stamp-command.mts';
import * as rt from '../install/runtime.mts';
import { BRAND } from '../install/brand.mts';
import { checkLinks } from '../install/links.mts';
import { rootOf } from '../install/variables.mts';
import * as models from '../../stack/hooks/agent-models.mts';
import * as lay from '../../stack/hooks/layout.mts';
import { chainOf } from '../../stack/hooks/secret-chain.mts';

// A usage error and a record another run holds locked exit apart from every other failure, so a caller can tell them.
export const EXIT_CODE = Object.freeze({ failed: 1, usage: 2, locked: 3 });
export const exitFor = (why: string | undefined) => (why === 'locked' ? EXIT_CODE.locked : EXIT_CODE.failed);

export type Out = (line: string) => void;
type IgnoreRow = ReturnType<typeof ws.readWorkspace>['view']['ignores'][number];
export type TreeRow = ReturnType<typeof ws.subtree>[number];

interface LibraryResult { ok: boolean; lines: string[]; code: number }

// This CLI's own flags stop at `--`; what follows is `answer`'s installer arguments.
const own = process.argv.indexOf('--') < 0 ? process.argv : process.argv.slice(0, process.argv.indexOf('--'));
export function arg(name: string, fallback: string): string;
export function arg(name: string): string | undefined;
export function arg(name: string, fallback?: string): string | undefined
{
    const i = own.indexOf(name);
    return i >= 0 ? own[i + 1] : fallback;
}
export const args = (name: string) => own.flatMap((a, i) =>
{
    const next = own[i + 1];
    return a === name && next !== undefined ? [next] : [];
});
export const has = (name: string) => own.includes(name);

export class Exit extends Error
{
    code: number;
    constructor(code: number, line?: string | undefined) { super(line); this.code = code; }
}
export const isUsageError = (e: unknown): e is Error & { usage: unknown } => e instanceof Error && 'usage' in e;
export const codeOf = (e: unknown): unknown => (e instanceof Error && 'code' in e ? e.code : undefined);
export const bad = (line: string) => new Exit(EXIT_CODE.usage, `!! workspace: ${line}`);

export const env = process.env;
export const exec = rt.execCommand;
const realOf = (p: string) => { try { return fs.realpathSync.native(p); } catch { return path.resolve(p); } };

// The run's --root, checked and resolved once; a later call returns the first answer.
let rootMemo: string | null = null;
export function rootArg()
{
    if (rootMemo !== null) return rootMemo;
    const root = arg('--root');
    if (!root) throw bad('--root <dir> is required');
    if (!fs.existsSync(root)) throw bad(`--root ${root} does not exist`);
    rootMemo = realOf(root);
    return rootMemo;
}

// A folder name or rel in a tab-separated line: a TAB or line break inside it would split the field or the line.
export const field = (text: unknown) => String(text).replace(/[\t\r\n]/g, ' ');

export function parentVerb(out: Out)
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

export function register(out: Out)
{
    report(out, ws.register(rootArg(), { env, exec }));
}

export function unregister(out: Out)
{
    const r = ws.leaveParent({ projectRoot: rootArg(), env, log: out });
    if (r.why) throw new Exit(exitFor(r.why), `!! ${r.line}`);
    if (!r.left) out('workspace: no parent line - nothing to remove');
}

export function join(out: Out)
{
    const answer = arg('--answer');
    if (answer !== 'join' && answer !== 'none') throw bad('--answer takes join or none');
    report(out, ws.applyRole(rootArg(), answer === 'join' ? 'child' : 'standalone', { env, exec }));
    out(`join: ${answer}`);
}

const WHEN = ['init', 'update', 'configure'];
export function roleVerb(out: Out)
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

export function ignore(out: Out)
{
    const root = rootArg();
    const add = arg('--add');
    const remove = arg('--remove');
    if ((add === undefined) === (remove === undefined)) throw bad("ignore takes one of --add or --remove '<category> <name>'");
    const [category, name, ...rest] = String(add ?? remove).trim().split(/\s+/);
    if (!category || !name || rest.length) throw bad(`'${add ?? remove}' is not '<category> <name>'`);
    // The mutators throw on a bad line; writeWorkspace would read that as an unwritable file.
    try { ws.addIgnore(ws.emptyRecord(), category, name); }
    catch (e) { throw bad((e instanceof Error ? e.message : String(e)).replace(/^workspace: /, '')); }
    const r = ws.writeWorkspace(root, (m) => (add !== undefined ? ws.addIgnore(m, category, name) : ws.removeIgnore(m, category, name)), { log: out });
    if (!r.ok) throw new Exit(exitFor(r.why), `!! workspace: this project's workspace file could not be written (${r.why})`);
    out(`workspace: ignore ${category} ${name} ${add !== undefined ? (r.changed ? 'added' : 'kept') : (r.changed ? 'removed' : 'not there')}`);
}

export function children(out: Out)
{
    for (const row of ws.subtree(rootArg(), { env, log: out }).filter((r) => r.depth === 1)) out(`child: ${field(row.rel)}\t${row.state}`);
}

const list = (lines: string[]) => (lines.length ? lines.join(', ') : '-');

export function status(out: Out)
{
    const root = rootArg();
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
    const broken = checkLinks({ projectRoot: root, record, members: linked.members, rt }).filter((c) => c.state !== 'ok');
    if (record.length) out(broken.length ? broken.map((c) => `  !! link ${c.path}: ${c.state}`).join('\n') : `links: ${record.length} whole`);
    const held = (stampFile && stamp.readMemberPicks(stampFile)) || [];
    if (held.length) out(`held for members: ${held.sort().join(', ')}`);
    for (const l of ws.ruleNotes({ projectRoot: root, env })) out(l);
    // THE MODEL FILE: what .alfred/agents.json applies here. The dispatch guard applies it, so with the guard off - the off-list, or the minimal
    // profile, which a command's shell has no variable for and reads from the account settings - no entry is.
    const read = models.entries({ start: root, env, host });
    let stored: string | undefined = '';
    try { const configs: Record<string, { options: { hook_profile: string } }> = JSON.parse(fs.readFileSync(path.join(ws.accountPaths(env).configDir, 'settings.json'), 'utf8')).pluginConfigs; stored = Object.entries(configs).find(([id]) => id.split('@')[0] === BRAND.core)?.[1].options.hook_profile; } catch { /* none stored */ }
    const guardOff = /(^|,)\s*guard-unapproved-dispatch(\.js)?\s*(,|$)/i.test([env.ALFRED_CODE_HOOKS_OFF, lay.hooksOffOf(root, { env })].join(',')) ? 'the off-list' : String(env.CLAUDE_PLUGIN_OPTION_HOOK_PROFILE || stored).trim().toLowerCase() === 'minimal' ? 'the minimal profile' : '';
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
        const drops = (ignores: IgnoreRow[] | undefined, what: string) => (ignores || []).some((i) => i.category === what && i.name === 'root');
        const docs = lay.ancestorPrefsDirs(root, { env }).map((e) => path.dirname(e.dir)).filter((d) => fs.existsSync(d));
        out(`docs: ${drops(own.view.ignores, 'docs') ? 'ignored' : list(docs)}`);
        const nearer = linked.members.slice(0, -1).map((m) => m.view.ignores);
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
    for (const note of lay.variablesOf(root, { env, dataRoot: rootOf(root) }).notes) out(note);
    // The secrets chain by key and source - the nearest store's key wins - never a value.
    const secrets = chainOf(root, { env });
    for (const [key, rel] of Object.entries(secrets.from)) out(`secrets: ${key} ${rel === '.' ? 'own' : `from ${rel}`}`);
}

export function accountInstructions(out: Out)
{
    const roots = args('--root');
    const [first] = roots;
    if (first === undefined) throw bad('--root <dir> is required');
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
        out(`instructions-both: ${ws.instructionsBothState({ projectRoot: realOf(first), env, configDir, accountFile })}`);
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
            throw new Exit(EXIT_CODE.failed, `!! workspace: the account key was not written - ${r.why}`);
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
    if (!r.removed && /not valid JSON|could not be written/.test(r.why ?? '')) throw new Exit(EXIT_CODE.failed, `!! workspace: the account key was not removed - ${r.why}`);
    // Removed, already gone or changed since (the user's now): either way no stamp records it any more.
    markAll('managed-account', null);
    out(r.removed ? 'instructions-both: removed' : `instructions-both: not removed - ${r.why}`);
}
