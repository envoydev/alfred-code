// `workspace.js status`: the role, the parent, the own, ignored and inherited lines, the models, the ancestor docs and memory read, the
// last load check, the variables' notes and the secrets chain's keys by source.
import path from 'node:path';
import * as models from '../../stack/hooks/agent-models.mts';
import * as lay from '../../stack/hooks/layout.mts';
import { chainOf } from '../../stack/hooks/secret-chain.mts';
import { BRAND } from '../install/brand.mts';
import { checkLinks } from '../install/links.mts';
import * as rt from '../install/runtime.mts';
import * as stamp from '../install/stamp-command.mts';
import { rootOf } from '../install/variables.mts';
import * as ws from '../install/workspace.mts';
import { arg, bad } from './arguments.mts';
import { LOAD_CHECK, MINIMAL_PROFILE, MODEL_GUARD_RE } from './constants.mts';
import { env, exists, rootArg } from './effects.mts';
import type { Chain, IgnoreRow, Out, Own } from './types.mts';
import { readTextOrEmpty, readJsonOrNull } from '../core/disk-reads.mts';
import { MEMORY_INDEX } from '../install/memory-dir-constants.mts';

const list = (lines: string[]): string => (lines.length ? lines.join(', ') : '-');

function parentLines(root: string, parent: Chain['members'][number] | undefined, isOn: boolean): string[]
{
    const name = parent && ws.nameOfRel(root, parent.rel);
    return [
        `workspace: parent ${parent ? parent.rel : 'none'}`,
        ...(name ? [`workspace: parent-folder ${name}`] : []),
        // R067: the excludes are written for every stamped folder above, joined or not - validate's load check keys on this.
        `installed-above: ${isOn ? ws.stampedAncestors(root, { env }).length : 0}`,
    ];
}

// The stage 3 links: whole, or each entry that is not, then the picks this root holds for a member below.
function linkLines(root: string, stampFile: string | null, members: Chain['members']): string[]
{
    const record = stampFile ? stamp.readLinks(stampFile) : [];
    const broken = checkLinks({ projectRoot: root, record, members, rt }).filter((c) => c.state !== 'ok');
    const held = (stampFile && stamp.readMemberPicks(stampFile)) || [];
    return [
        ...(record.length && !broken.length ? [`links: ${record.length} whole`] : []),
        ...(record.length ? broken.map((c) => `  !! link ${c.path}: ${c.state}`) : []),
        ...(held.length ? [`held for members: ${held.sort().join(', ')}`] : []),
    ];
}

// The hook profile the account's settings store for the core, which a command's shell has no variable for; '' where none is stored.
function storedProfile(): string
{
    const settings = readJsonOrNull(path.join(ws.accountPaths(env).configDir, 'settings.json')) as { pluginConfigs?: Record<string, { options?: { hook_profile?: unknown } } | null> } | null;
    const core = Object.entries(settings?.pluginConfigs ?? {}).find(([id]) => id.split('@')[0] === BRAND.core)?.[1];
    return String(core?.options?.hook_profile ?? '');
}

// What turns the dispatch guard off here, which is what applies the model file; '' while it is on.
function modelGuardOffBy(root: string): string
{
    if (MODEL_GUARD_RE.test([env.ALFRED_CODE_HOOKS_OFF, lay.hooksOffOf(root, { env })].join(','))) return 'the off-list';
    return String(env.CLAUDE_PLUGIN_OPTION_HOOK_PROFILE || storedProfile()).trim().toLowerCase() === MINIMAL_PROFILE ? 'the minimal profile' : '';
}

// THE MODEL FILE: what .alfred/agents.json applies here - nothing while the dispatch guard that applies it is off.
function modelLines(root: string, host: string): string[]
{
    const read = models.entries({ start: root, env, host });
    const offBy = modelGuardOffBy(root);
    const applied = read.applied.map((row) => `models: ${row.kind} ${row.name} = ${row.model} (${row.from})`);
    return [
        ...(offBy ? [`models: not applied - guard-unapproved-dispatch is off (${offBy})`] : applied.length ? applied : ['models: none']),
        ...read.problems.map((p) => `  !! agents.json (${p.from}): ${p.text}`),
    ];
}

function fromRootLine(hasParent: boolean, ownPicks: string[]): string
{
    const installed = arg('--installed');
    if (installed === undefined) return 'from-root: unknown - pass --installed <plan json>';
    const read = ws.readPlan(installed);
    if (!read.plan) return `from-root: unknown - ${read.why}`;
    return `from-root: ${hasParent ? list(ws.planLines(read.plan).filter((line) => !ownPicks.includes(line))) : '-'}`;
}

// Release 3: what a linked child reads from its ancestors - their docs roots that exist, nearest first, and the
// workspace root's memory index - or `ignored` where its own file, or a nearer member's for the memory, takes them out.
function ancestorLines(root: string, own: Own, members: Chain['members']): string[]
{
    const drops = (ignores: IgnoreRow[] | undefined, what: string): boolean => (ignores || []).some((i) => i.category === what && i.name === 'root');
    const docs = lay.ancestorPrefsDirs(root, { env }).map((e) => path.dirname(e.dir)).filter(exists);
    const isMemoryIgnored = [own.view.ignores, ...members.slice(0, -1).map((m) => m.view.ignores)].some((ignores) => drops(ignores, 'memory'));
    const dir = isMemoryIgnored ? null : lay.workspaceMemoryOf(root, { env });
    const index = dir ? path.join(dir, MEMORY_INDEX) : '';
    return [
        `docs: ${drops(own.view.ignores, 'docs') ? 'ignored' : list(docs)}`,
        `memory: ${isMemoryIgnored ? 'ignored' : index && readTextOrEmpty(index).trim() ? index : '-'}`,
    ];
}

function loadCheckLine(own: Own): string
{
    const check = (own.file ? readJsonOrNull(path.join(path.dirname(own.file), ...LOAD_CHECK)) : null) as { state?: unknown; at?: unknown } | null;
    return check?.state && check.at ? `check: ${String(check.state)} ${String(check.at)}` : 'check: never';
}

export function status(out: Out): void
{
    const root = rootArg();
    const host = arg('--host', 'claude');
    if (!models.HOSTS.includes(host)) throw bad(`--host takes ${models.HOSTS.join(' or ')}`);
    const say = (lines: readonly string[]): void => { for (const line of lines) out(line); };
    const isOn = ws.workspaceOn({ env, projectRoot: root });
    out(`role: ${ws.roleText(isOn ? ws.roleOf(root, { env, log: out }) : null)}`);
    const own = ws.readWorkspace(root, { env });
    // a garbage record: its one line, once, whether or not roleOf (the switch on) named it already
    if (own.state === 'garbage') ws.sayGarbage(own.file, root, out);
    const { members, notes } = ws.chain(root, { env });
    const parent = members[0];
    say([...notes, ...parentLines(root, parent, isOn)]);
    const stampFile = stamp.stampFiles({ projectRoot: root }).read;
    const ownPicks = (stampFile && stamp.readOwnPicks(stampFile)) || [];
    say([`own: ${list(ownPicks)}`, `ignored: ${list(own.view.ignores.map((i) => `${i.category} ${i.name}`))}`]);
    if (own.view.ignoredChildren.length) out(`ignored-children: ${own.view.ignoredChildren.join(', ')}`);
    say(linkLines(root, stampFile, members));
    say(ws.ruleNotes({ projectRoot: root, env }));
    say(modelLines(root, host));
    out(fromRootLine(Boolean(parent), ownPicks));
    if (parent && isOn) say(ancestorLines(root, own, members));
    out(loadCheckLine(own));
    say(ws.hintLines(root, { env }));
    // variables.js show's notes (D7): a guard key, a key never read, a key named like a credential - never a value.
    say(lay.variablesOf(root, { env, dataRoot: rootOf(root) }).notes);
    // The secrets chain by key and source - the nearest store's key wins - never a value.
    say(Object.entries(chainOf(root, { env }).from).map(([key, rel]) => `secrets: ${key} ${rel === '.' ? 'own' : `from ${rel}`}`));
}
