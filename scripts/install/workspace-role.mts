// The role, first half: the answer, the ask and applying it.
import path from 'node:path';
import * as runtime from './runtime.mts';
import { ROLE_CODE, WHY } from './workspace-constants.mts';
import { carryModes } from './workspace-modes.mts';
import type { Log, Env, Exec, Mutate, RoleAnswer, RoleQuestion } from './workspace-types.mts';
import { relPosix } from '../core/paths.mts';
import { setParent, setRole, setAbove, addChild, removeChild, workspaceOn, readWorkspace, sayGarbage, printLine, writeWorkspace, realOf } from './workspace-record.mts';
import { chain } from './workspace-chain.mts';
import { findParent, isCheckout, joinVerdict } from './workspace-tree.mts';
import { dropReadGrant } from './workspace-read-grant.mts';
import { pruneChained, keepOnLeave, copyIn } from './workspace-role-leave.mts';
import { leaveParent, relistChild, unlistChild } from './workspace-account.mts';

const codeFor = (why: string | undefined): number => (why === 'locked' ? ROLE_CODE.locked : ROLE_CODE.failed);

// ------------------------------------------------------------------ the role (roles spec D1, D2)

// The derived role: a child of `rel` when the parent hop holds; else a root by `role root` or any `child` line; else
// standalone. `asked` is false while the file holds no role, parent or above line (status:
// `standalone (no role recorded)` - never 'not asked', which elsewhere is a verdict to skip an ask: Sonnet skipped the
// init role ask on it, F28 in the fix run).
export function roleOf(projectRoot: string, { env = process.env, log = printLine }: { env?: Env, log?: Log } = {}): RoleAnswer
{
    const read = readWorkspace(projectRoot, { env });
    // A garbage record is no role at all: nothing is derived from it, and it is named once.
    if (read.state === 'garbage') { sayGarbage(read.file, realOf(projectRoot), log); return { kind: 'unknown', asked: true }; }
    const view = read.view;
    // So is a parent whose own record is garbage: the chain cannot say whether it still lists this project.
    const parentRead = view.parent ? readWorkspace(path.resolve(realOf(projectRoot), ...view.parent.split('/'))) : null;
    if (parentRead && parentRead.state === 'garbage') { sayGarbage(parentRead.file, realOf(projectRoot), log); return { kind: 'unknown', asked: true }; }
    const children = view.children.length;
    const asked = Boolean(view.role || view.parent || view.above);
    if (view.parent && chain(projectRoot, { env, maxDepth: 1 }).members.length) return { kind: 'child', rel: view.parent, name: nameOfRel(realOf(projectRoot), view.parent), children, asked: true };
    if (view.role === 'root' || children) return { kind: 'root', children, asked };
    return { kind: 'standalone', asked };
}

// The folder's own name for a printed rel: the basename of `rel` resolved against `root`, or null for the filesystem root.
export function nameOfRel(root: string, rel: string | null | undefined): string | null
{
    if (!rel || rel === 'none') return null;
    return path.basename(path.resolve(root, ...String(rel).split('/'))) || null;
}

// `rel (name)` - a bare `..` says nothing to a person; machine-read lines and answer values keep the rel alone.
export function relName(root: string, rel: string | null | undefined): string
{
    if (!rel) return '';
    const name = nameOfRel(root, rel);
    return name ? `${rel} (${name})` : rel;
}

// `..` -> `.. (<name>)` for a line a person reads; a rel that is no climb, or a name the folder does not have, stays as it is.
function parentLabel(root: string, rel: string | null | undefined): string
{
    return /^\.\.(\/\.\.)*$/.test(String(rel)) ? relName(root, rel) : String(rel);
}

const childCount = (n: number): string => `${n} ${n === 1 ? 'child' : 'children'}`;
// status's words for a roleOf answer; null (the switch off) reads `workspace off`.
export function roleText(role: RoleAnswer | null): string
{
    if (!role) return 'workspace off';
    if (role.kind === 'unknown') return 'unknown - the workspace record is not valid JSON';
    if (role.kind === 'child') return `child of ${role.name ? `${role.rel} (${role.name})` : role.rel}${role.children ? `, root of ${childCount(role.children)}` : ''}`;
    if (role.kind === 'root') return role.children ? `root of ${childCount(role.children)}` : 'root, no child yet';
    return role.asked ? 'standalone' : 'standalone (no role recorded)';
}

// The role question for `when` (init, configure or update), its options Recommended first, each with the `--answer` word
// it runs: { case, rel, options, answers, why? }, or null when nothing is asked - always at ALFRED_CODE_WORKSPACE=0.
// update asks only on a tree change: never answered with a joinable folder above, `above` naming another folder than
// the nearest stamped one now, a child whose chain is empty, or a stamped folder between a child and its parent. A
// folder above that cannot be joined asks nothing, and `above` stays until an answer rewrites it.
export function roleAsk(projectRoot: string, { env = process.env, exec = runtime.execCommand, when = 'configure', log = printLine }: { env?: Env, exec?: Exec, when?: string, log?: Log } = {}): RoleQuestion | null
{
    if (!workspaceOn({ env, projectRoot })) return null;
    // A garbage record here, or in the parent it names, raises no ask: the line names the file, fixed by hand.
    const root = realOf(projectRoot);
    const own = readWorkspace(projectRoot, { env });
    if (own.state === 'garbage') { sayGarbage(own.file, root, log); return null; }
    if (own.view.parent)
    {
        const parentRead = readWorkspace(path.resolve(root, ...own.view.parent.split('/')));
        if (parentRead.state === 'garbage') { sayGarbage(parentRead.file, root, log); return null; }
    }
    const v = joinVerdict(projectRoot, { env, exec });
    const near = v.parent;
    const opt = (label: string, answer: string): { label: string, answer: string } => ({ label, answer });
    const out = (kind: string, rel: string | null, opts: { label: string, answer: string }[], extra: { why?: string } = {}): RoleQuestion => ({ case: kind, rel, options: opts.map((o) => o.label), answers: opts.map((o) => o.answer), ...extra });
    const join = near && v.ok ? [opt(`Join ${relName(root, near.rel)}`, `join:${near.rel}`)] : [];
    if (when === 'init')
    {
        if (near && v.ok) return out('init-child', near.rel, [opt(`Child of ${relName(root, near.rel)} (Recommended)`, 'child'), opt('Standalone', 'standalone'), opt('Root', 'root')]);
        if (near) return out('init-why', near.rel, [opt('Standalone (Recommended)', 'standalone'), opt('Root', 'root')], { why: WHY[(v.why as 'same-repo' | 'ignored' | 'not-a-checkout')](parentLabel(root, v.by || near.rel)) });
        return out('init-none', null, isCheckout(projectRoot, { exec })
            ? [opt('Standalone (Recommended)', 'standalone'), opt('Root', 'root')] : [opt('Root (Recommended)', 'root'), opt('Standalone', 'standalone')]);
    }
    const role = roleOf(projectRoot, { env, log });
    const keep = opt('Keep (Recommended)', 'stay');
    if (when === 'configure')
    {
        if (role.kind === 'child') return out('configure-child', role.rel, [keep, opt('Leave and become standalone', 'leave:standalone'), opt('Leave and become a root', 'leave:root')]);
        if (role.kind === 'root') return out('configure-root', near ? near.rel : null, [keep, ...join, opt('Become standalone', 'standalone')]);
        return out('configure-standalone', near ? near.rel : null, [keep, ...join, opt('Become a root', 'root')]);
    }
    const view = own.view;
    // W3: the project's own run releases an ignored one - no 'Become standalone' ask before it
    if (v.why === 'ignored') return null;
    if (view.parent && role.kind !== 'child')
    {
        const lost = chain(projectRoot, { env, maxDepth: 1 }).notes.some((n) => n.endsWith('does not list this folder as a child'));
        if (lost) return out('rejoin', view.parent, [opt(`Rejoin ${relName(root, view.parent)} (Recommended)`, 'rejoin'), opt('Become standalone', 'leave:standalone')]);
        return out('parent-gone', view.parent, [opt('Become standalone (Recommended)', 'leave:standalone'), ...join]);
    }
    if (role.kind === 'child')
    {
        if (near && v.ok && near.rel !== view.parent && near.rel !== view.above)
            return out('between', near.rel, [opt(`Stay child of ${relName(root, view.parent)} (Recommended)`, 'stay'), opt(`Join ${relName(root, near.rel)}`, `join:${near.rel}`)]);
        return null;
    }
    if (!near || !v.ok) return null;
    if (!view.role && !view.above) return out('never', near.rel, [opt(`Join ${relName(root, near.rel)} (Recommended)`, `join:${near.rel}`), opt(`Stay ${role.kind}`, role.kind)]);
    // A role with no above line (a 2.12 `parent none`, a hand-typed role) was answered before above existed: quiet.
    if (view.above !== null && near.rel !== view.above) return out('above', near.rel, [opt(`Join ${relName(root, near.rel)} (Recommended)`, `join:${near.rel}`), opt(`Keep ${role.kind}`, 'stay')]);
    return null;
}

// The join itself: the parent's `child` line first, then this project's `parent` line - so a reader never finds a parent
// line whose parent does not list it; a role line goes, and `above` is written when the join is an answer to the role ask.
// { ok, code, rel, lines } - code 3 when a file is locked, 1 when one could not be written.
export function register(projectRoot: string, { env = process.env, exec = runtime.execCommand, dataRoot, above = false }: { env?: Env, exec?: Exec, dataRoot?: string | null | undefined, above?: boolean } = {}): { ok: boolean, code: number, rel?: string, lines: string[] }
{
    const root = realOf(projectRoot);
    const v = joinVerdict(root, { env, exec });
    if (!v.parent) return { ok: false, code: ROLE_CODE.usage, lines: [`!! workspace: no installed folder above ${root} - nothing to join`] };
    if (!v.ok) return { ok: false, code: ROLE_CODE.usage, lines: [`!! workspace: ${v.parent.rel} cannot take this folder as a child (${v.why})`] };
    const childRel = relPosix(v.parent.root, root);
    const said: string[] = [];
    const log = (l: string) => said.push(l);
    const up = writeWorkspace(v.parent.root, (m) => addChild(m, childRel), { runRoot: root, log });
    if (!up.ok && up.why === 'locked') return { ok: false, code: ROLE_CODE.locked, lines: [...said, `!! workspace: the workspace file in ${v.parent.rel} is locked by another run - nothing was written; the join is offered again at the next update`] };
    if (!up.ok && up.why === 'garbage') return { ok: false, code: ROLE_CODE.failed, lines: [...said, `!! workspace: the workspace record in ${v.parent.rel} is garbage (not valid JSON) - nothing was joined; fix it by hand, then join again`] };
    if (!up.ok) return { ok: false, code: ROLE_CODE.failed, lines: [...said, `!! workspace: the workspace file in ${v.parent.rel} could not be written (${up.why}) - nothing was joined`] };
    const here = writeWorkspace(root, (m) => setAbove(setRole(setParent(m, v.parent.rel), null), above ? v.parent.rel : null), { dataRoot, log });
    if (!here.ok)
    {
        // The parent's line alone is a child the chain never reaches: take it back, unless it was there before (a
        // conversion alone writes the parent's file without adding the line).
        if (up.changed) writeWorkspace(v.parent.root, (m) => removeChild(m, childRel), { runRoot: root });
        const state = here.why === 'locked' ? 'locked by another run' : here.why === 'garbage' ? 'garbage (not valid JSON)' : 'not writable';
        return { ok: false, code: codeFor(here.why), lines: [...said, `!! workspace: this project's workspace file is ${state} - nothing was joined; the join is offered again at the next update`] };
    }
    return { ok: true, code: 0, rel: v.parent.rel, lines: [...said, `workspace: parent ${v.parent.rel} ${here.changed ? 'written' : 'kept'}`, `workspace: child ${childRel} ${up.changed ? 'written' : 'kept'} in ${v.parent.rel}`] };
}

// One answer to the role ask: { ok, code, lines }. Every answer rewrites `above`, so the same tree is never asked twice.
export function applyRole(projectRoot: string, answer: string, { env = process.env, exec = runtime.execCommand, dataRoot }: { env?: Env, exec?: Exec, dataRoot?: string | null | undefined } = {}): { ok: boolean, code: number, lines: string[] }
{
    const root = realOf(projectRoot);
    const lines: string[] = [];
    const log = (l: string) => lines.push(l);
    const fail = (code: number, line: string) => ({ ok: false, code, lines: [...lines, line] });
    const nearRel = () => { const p = findParent(root, { env }); return p ? p.rel : 'none'; };
    const write = (mutate: Mutate) =>
    {
        const r = writeWorkspace(root, mutate, { dataRoot, log });
        return r.ok ? null : fail(codeFor(r.why), `!! workspace: this project's workspace file could not be written (${r.why})`);
    };
    const view = readWorkspace(root, { env, dataRoot }).view;
    const role = roleOf(root, { env, log });
    // A garbage record here or in the parent: roleOf named it; an answer would rewrite links it cannot read.
    if (role.kind === 'unknown') return fail(ROLE_CODE.failed, '!! workspace: a workspace record this project reads is not valid JSON - nothing was changed; fix it by hand, then answer again');
    const leave = (to: string) =>
    {
        const kept = keepOnLeave(root, { env, log });
        // The values it reads from the workspace are in no file of its own: leaving now would change them.
        if (kept.why) return fail(codeFor(kept.why), `!! workspace: this project could not keep its values (${kept.why}) - it stays a child of ${parentLabel(root, view.parent)}`);
        const r = leaveParent({ projectRoot: root, env, dataRoot, log });
        if (r.why) return fail(codeFor(r.why), `!! ${r.line}`);
        carryModes(root, kept.carry, { log });
        copyIn(root, log);   // only once the leave holds: a failed one keeps the child linked to its root
        return write((m) => setAbove(setRole(m, to), nearRel())) || { ok: true, code: 0, lines: [...lines, `role: ${to}`] };
    };
    const joinHere = (rel: string | null) =>
    {
        const v = joinVerdict(root, { env, exec });
        if (!v.parent || !v.ok || (rel !== null && v.parent.rel !== rel)) return fail(ROLE_CODE.usage, `!! workspace: ${rel === null ? 'the folder above' : parentLabel(root, rel)} is not a folder this project can join${v.parent && !v.ok ? ` (${v.why})` : ''}`);
        // A move takes the old parent's line out first, and a join that then fails puts it back: the project keeps the parent it had.
        const old = view.parent && view.parent !== v.parent.rel ? view.parent : null;
        const off = old ? unlistChild(root, old, { log }) : { removed: false };
        if (off.why) return fail(codeFor(off.why), `!! ${off.line}`);
        const r = register(root, { env, exec, dataRoot, above: true });
        if (r.ok && old) log(`workspace: parent ${old} removed`);
        // A move: the old root's read row goes now, and the next update writes the new root's.
        if (r.ok && old) dropReadGrant(root, { log });
        lines.push(...r.lines);
        if (!r.ok)
        {
            if (old && off.removed) relistChild(root, old, { log });
            return { ok: false, code: r.code, lines };
        }
        pruneChained(root, { env, log, seeds: true });
        return { ok: true, code: 0, lines: [...lines, `role: child of ${relName(root, r.rel)}`] };
    };
    if (answer === 'stay') return write((m) => setAbove(m, nearRel())) || { ok: true, code: 0, lines: [...lines, `role: ${roleText(roleOf(root, { env, log }))}`] };
    if (answer === 'leave:standalone' || answer === 'leave:root')
    {
        if (!view.parent) return fail(ROLE_CODE.usage, '!! workspace: this project has no parent to leave');
        return leave(answer.slice('leave:'.length));
    }
    if (answer === 'standalone' || answer === 'root')
    {
        if (role.kind === 'child') return leave(answer);
        if (answer === 'standalone' && view.children.length)
            return fail(ROLE_CODE.usage, `!! workspace: this project is the root of ${view.children.join(', ')} - each child leaves first (its configure), or /alfred-code:uninstall here releases them`);
        return write((m) => setAbove(setRole(m, answer), nearRel())) || { ok: true, code: 0, lines: [...lines, `role: ${answer}`] };
    }
    if (answer === 'child') return joinHere(null);
    if (answer === 'rejoin')
    {
        if (!view.parent) return fail(ROLE_CODE.usage, '!! workspace: this project names no parent to rejoin');
        return joinHere(view.parent);
    }
    if (answer.startsWith('join:')) return joinHere(answer.slice('join:'.length));
    return fail(ROLE_CODE.usage, '!! workspace: --answer takes standalone, root, child, join:<rel>, leave:standalone, leave:root, stay or rejoin');
}
