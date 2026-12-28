// The short workspace verbs: each reads its flags, makes one library call and prints what it answers.
import * as ws from '../install/workspace.mts';
import { ERROR_PREFIX, FLAG } from '../workspace-include/constants.mts';
import * as includeFx from '../workspace-include/effects.mts';
import { Exit, arg, bad, exitFor, field, has } from './arguments.mts';
import { WHEN } from './constants.mts';
import { SNAPSHOT_ROOT, env, exec, loadInstaller, loadNested, rootArg } from './effects.mts';
import type { Out } from './types.mts';

export function parentVerb(out: Out): void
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
function report(out: Out, r: { ok: boolean; lines: string[]; code: number }): void
{
    if (r.ok) { for (const line of r.lines) out(line); return; }
    for (const line of r.lines.slice(0, -1)) out(line);
    throw new Exit(r.code, r.lines[r.lines.length - 1]);
}

export function register(out: Out): void
{
    report(out, ws.register(rootArg(), { env, exec }));
}

export function unregister(out: Out): void
{
    const r = ws.leaveParent({ projectRoot: rootArg(), env, log: out });
    if (r.why) throw new Exit(exitFor(r.why), `!! ${r.line}`);
    if (!r.left) out('workspace: no parent line - nothing to remove');
}

export function join(out: Out): void
{
    const answer = arg('--answer');
    if (answer !== 'join' && answer !== 'none') throw bad('--answer takes join or none');
    report(out, ws.applyRole(rootArg(), answer === 'join' ? 'child' : 'standalone', { env, exec }));
    out(`join: ${answer}`);
}

export function roleVerb(out: Out): void
{
    const root = rootArg();
    const answer = arg('--answer');
    if (answer !== undefined) { report(out, ws.applyRole(root, answer, { env, exec })); return; }
    const when = arg('--when', 'configure');
    if (!WHEN.includes(when)) throw bad(`--when takes ${WHEN.join(', ')}`);
    out(`role: ${ws.roleText(ws.workspaceOn({ env, projectRoot: root }) ? ws.roleOf(root, { env, log: out }) : null)}`);
    const ask = ws.roleAsk(root, { env, exec, when, log: out });
    if (!ask) return;
    if (ask.why) out(`why: ${field(ask.why)}`);
    ask.options.forEach((label, i) => out(`ask: ${field(label)}\t${ask.answers[i]}`));
}

export function ignore(out: Out): void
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
    if (!r.ok) throw new Exit(exitFor(r.why), `${ERROR_PREFIX}this project's workspace file could not be written (${r.why})`);
    out(`workspace: ignore ${category} ${name} ${add !== undefined ? (r.changed ? 'added' : 'kept') : (r.changed ? 'removed' : 'not there')}`);
}

export function children(out: Out): void
{
    for (const row of ws.subtree(rootArg(), { env, log: out }).filter((r) => r.depth === 1)) out(`child: ${field(row.rel)}\t${row.state}`);
}

// --claude and --managed-file are the tests' seams; a real run takes `claude` from PATH and the OS's managed file.
export function checkLoads(out: Out): void
{
    const root = rootArg();
    const r = ws.checkLoads({ projectRoot: root, env, claudeBin: arg('--claude', 'claude'), managedFile: arg('--managed-file', ws.managedSettingsFile()) });
    if (r.state === 'skipped') { out(`check-loads: skipped - ${r.why}`); return; }
    out("check-loads: probe run - this project's own hooks ran, as in any session here");
    if (r.state === 'clean') out('check-loads: clean');
    else if (r.state === 'authenticated') out('!! check-loads: the probe authenticated');
    else if (r.state === 'misses') for (const m of r.misses) out(`!! check-loads: ${m} loaded twice - run /alfred-code:update`);
    else out(`!! check-loads: the probe failed - ${r.why}`);
    if (r.left) out(`!! ${r.left}`);
}

// The stack's own files out of an install nested in the root's repository; the checks and the steps are install/nested.mts.
export async function removeNested(out: Out): Promise<void>
{
    const root = rootArg();
    const rel = arg('--path');
    const nested = await loadNested();
    const checked = nested.check({ root, rel, exec });
    if (checked.why !== undefined) throw bad(checked.why);
    const { SHIPPED_DENY } = await loadInstaller();
    const code = nested.removeNested({ ...checked, sourceDir: SNAPSHOT_ROOT, shippedDeny: SHIPPED_DENY, out });
    if (code) throw new Exit(code, '');
}

// The feature's own folder holds the rules and the reads and writes (project-structure); this only hands it the command line.
export function include(out: Out): void
{
    const given = Object.values(FLAG).filter(has);
    const result = includeFx.runInclude({ root: rootArg(), values: Object.fromEntries(given.map((flag) => [flag, arg(flag)])) }, { env, out });
    if (result.code) throw new Exit(result.code, result.line);
}
