// Gathers the facts the layout rows judge from a project on disk - the one file of this folder that touches the file
// system, the workspace and git - then hands them to layout-rows.mts. Read-only. The tests of "what counts as ours" are the
// installer's own (links.mts, native-rules.mts, settings.mts, workspace.js), so validate and update agree.
import fs from 'node:fs';
import path from 'node:path';
import * as linksLib from '../install/links.mts';
import * as nativeRulesLib from '../install/native-rules.mts';
import { CANARY_RULE } from '../install/native-rules-constants.mts';
import * as settingsLib from '../install/settings.mts';
import * as workspaceLib from '../install/workspace.mts';
import * as stampModule from '../install/stamp-command.mts';
import * as selection from '../install/selection.mts';
import { loadManifest } from '../install/manifest.mts';
import * as jsonFile from '../install/json-file.mts';
import { stampFile } from '../install/brand.mts';
import { agentsDataRoot, claudeServedAt } from '../install/agents-read.mts';
import { cursorTracked } from '../install/cursor-rules/disk.mts';
import type { Runtime } from '../install/cursor-rules/types.mts';
import { spawnCommand } from '../install/runtime.mts';
import { layoutRows } from './layout-rows.mts';
import type { DenyFact, ExcludeFacts, LayoutRow, LinkFacts, RuleFacts } from './layout-rows.mts';
import { KIND, FILE, EXCLUDES_KEY, MARKDOWN_EXTENSION } from './constants.mts';

const { parseJson } = jsonFile;
const seatOfDenyRow = settingsLib.seatOfDenyRow as (row: unknown) => string | undefined;
const links = linksLib as unknown as {
    storeOf(root: string, kind: string): string;
    inherited(project: string, recorded: RecordedLink[]): RecordedLink[];
    pointsIntoStore(dir: string, name: string): boolean;
};
const nativeRules = nativeRulesLib as unknown as {
    nativeNames(options: { projectRoot: string; library: Library; ownPicks: string[]; memberPicks: string[]; chainRoots: string[]; child: boolean }): string[];
    hasMarker(text: string | null): boolean;
};
const workspace = workspaceLib as unknown as {
    chain(project: string): { members: { root: string }[] };
    workspaceOn(options: { env: LayoutInput['env']; projectRoot: string }): boolean;
    stampedAncestors(project: string, options: { env: LayoutInput['env'] }): unknown;
    readWorkspace(project: string, options: { env: LayoutInput['env'] }): { view: { ignores?: string[] } };
    chainExcludes(ancestors: unknown, project: string, ignores: string[]): string[];
    excludeGlobs(paths: string[], platform: string): string[];
};
const stampLib = stampModule as unknown as {
    readPicked(file: string | null): { skills: string[]; agents: string[] } | null;
    readOwnPicks(file: string | null): string[] | null;
    readMemberPicks(file: string | null): string[] | null;
    readLinks(file: string | null): RecordedLink[];
    readLedger(file: string | null): { settings?: Record<string, Record<string, string>> | null } | null;
    valueHash(value: string): string;
};

interface Picks
{
    own: string[];
    member: string[];
}
interface RecordedLink
{
    path: string;
}
type LinkedKind = 'skills' | 'agents';
interface Library
{
    skills?: Record<string, unknown> | undefined;
    agents?: Record<string, unknown> | undefined;
}
interface LayoutInput
{
    project: string;
    source: string | null;
    own: string | null;
    stamp: Library;
    env: Record<string, string | undefined>;
}

const lstatOf = (file: string): fs.Stats | null => fs.lstatSync(file, { throwIfNoEntry: false }) || null;
const isDir = (file: string): boolean => Boolean(fs.statSync(file, { throwIfNoEntry: false })?.isDirectory());
const readText = (file: string): string | null => { try { return fs.readFileSync(file, 'utf8'); } catch { return null; } };
export const readJson = (file: string): Record<string, unknown> => { try { return parseJson(fs.readFileSync(file, 'utf8')) || {}; } catch { return {}; } };
const entriesOf = (dir: string): fs.Dirent[] => { try { return fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; } };
const bare = (name: string): string => name.replace(MARKDOWN_EXTENSION, '');
const namesIn = (lines: string[], category: string): string[] => lines.filter((l) => l.startsWith(`${category} `)).map((l) => l.slice(category.length + 1));

// The joined chain above the project (the installer's own read): its roots, nearest first.
function chainRoots(project: string): string[]
{
    try { return workspace.chain(project).members.map((m) => m.root); } catch { return []; }
}

// A child is a project under a joined chain; with the workspace switched off, one still holding links into a chain stands in for it
// (alfred-code.js reads it the same way).
function ruleFacts({ project, library, picks, recorded, roots, switchedOn, claudeServed }: { project: string; library: Library; picks: Picks; recorded: RecordedLink[]; roots: string[]; switchedOn: boolean; claudeServed: boolean }): RuleFacts | null
{
    if (!isDir(links.storeOf(project, 'rules'))) return null;
    const child = roots.length > 0 || (!switchedOn && links.inherited(project, recorded).length > 0);
    // With Claude Code left out the installer writes no native copy (and removes the marked ones), so no rule is picked here: a missing copy is no finding, a marked one left over is.
    const picked = claudeServed ? nativeRules.nativeNames({ projectRoot: project, library, ownPicks: picks.own, memberPicks: picks.member, chainRoots: roots, child }) : [];
    const stores = [project, ...roots].map((root) => links.storeOf(root, 'rules'));
    const hasText = picked.filter((name) => stores.some((dir) => fs.existsSync(path.join(dir, `${name}.md`))));
    const rulesDir = path.join(project, '.claude', 'rules');
    const onDisk: RuleFacts['onDisk'] = {};
    for (const entry of entriesOf(rulesDir).filter((e) => e.name.endsWith('.md')))
    {
        const at = path.join(rulesDir, entry.name);
        onDisk[bare(entry.name)] = lstatOf(at)?.isFile() && nativeRules.hasMarker(readText(at)) ? 'marked' : 'unmarked';
    }
    // Left out, an update removes a marked copy only where git says it does not track it, so no other copy is a finding.
    if (!claudeServed)
    {
        const tracked = cursorTracked(project, { spawnCommand } as Runtime, 'project', true);
        for (const name of Object.keys(onDisk)) if (onDisk[name] === 'marked' && tracked(`.claude/rules/${name}.md`)) delete onDisk[name];
    }
    return { picked, hasText, onDisk, exempt: [...selection.GENERATED_FILES, CANARY_RULE], claudeServed };
}

// One linked kind: what is expected on disk, what is picked, and what is there.
function linkFacts({ project, kind, own, library, picks, recorded }: { project: string; kind: LinkedKind; own: string | null; library: Library; picks: Picks; recorded: RecordedLink[] }, singular: string): LinkFacts
{
    const dir = path.join(project, '.claude', kind);
    const store = links.storeOf(project, kind);
    const inRecord = recorded.filter((e) => e.path.startsWith(`${kind}/`)).map((e) => bare(e.path.slice(kind.length + 1)));
    const inherited = new Set(links.inherited(project, recorded).filter((e) => e.path.startsWith(`${kind}/`)).map((e) => bare(e.path.slice(kind.length + 1))));
    const listed = new Set(stampLib.readPicked(own)?.[kind] || []);
    const picked = new Set([...listed, ...namesIn(picks.own, singular), ...namesIn(picks.member, singular), ...Object.keys(library[kind] || {}), ...inherited]);
    const stored = (name: string): boolean => fs.existsSync(path.join(store, name));
    // A seat whose flat `.claude/agents/<name>.md` is the user's is no pick (the installer keeps it and links nothing over it).
    const userFlat = (name: string): boolean => kind === KIND.agents && Boolean(lstatOf(path.join(dir, `${name}.md`))?.isFile());
    const expected = [...new Set([...inRecord, ...(isDir(store) ? [...picked].filter(stored) : [])])].filter((name) => !userFlat(name));
    const onDisk: LinkFacts['onDisk'] = {};
    for (const entry of entriesOf(dir))
    {
        const link = entry.isSymbolicLink();
        onDisk[entry.name] = { link, live: !link || fs.existsSync(path.join(dir, entry.name)), intoStore: link && links.pointsIntoStore(dir, entry.name),
            listed: inRecord.includes(entry.name) };
    }
    return { expected, picked: [...picked], onDisk };
}

// The seats this release ships, retired or renamed - the rows the installer removes; with no source, the stamp's own seats.
function shippedSeats(source: string | null, library: Library, picked: { agents: string[] } | null): Set<string>
{
    if (!source) return new Set([...Object.keys(library.agents || {}), ...(picked ? picked.agents : [])].map(bare));
    try
    {
        const manifest = loadManifest(source);
        return new Set([...manifest.agents, ...manifest.retired.agents, ...Object.keys(manifest.renamed.agents)].map(bare));
    }
    catch { return new Set(entriesOf(path.join(source, 'stack', 'agents')).filter((e) => e.name.endsWith('.md')).map((e) => bare(e.name))); }
}

function denyFacts({ project, source, library, own }: { project: string; source: string | null; library: Library; own: string | null }): DenyFact[]
{
    const seats = shippedSeats(source, library, stampLib.readPicked(own));
    const out: DenyFact[] = [];
    for (const file of Object.values(FILE))
    {
        const deny = ((readJson(path.join(project, '.claude', file)).permissions || {}) as { deny?: unknown }).deny;
        for (const seat of (Array.isArray(deny) ? deny : []).map(seatOfDenyRow).filter((s): s is string => Boolean(s && seats.has(s)))) out.push({ file, seat });
    }
    return out;
}

// A child's excludes against the chain's: what the chain wants and the file lacks, and what the stack wrote and the chain no longer wants.
function excludeFacts({ project, own, env, switchedOn }: { project: string; own: string | null; env: LayoutInput['env']; switchedOn: boolean }): ExcludeFacts | null
{
    if (!switchedOn) return null;
    try
    {
        const ancestors = workspace.stampedAncestors(project, { env });
        const ignores = workspace.readWorkspace(project, { env }).view.ignores || [];
        const want = workspace.excludeGlobs(workspace.chainExcludes(ancestors, project, ignores), process.platform);
        const held = readJson(path.join(project, '.claude', FILE.local))[EXCLUDES_KEY];
        const actual = Array.isArray(held) ? held.filter((v) => typeof v === 'string') : [];
        const rows = ((stampLib.readLedger(own) || {}).settings || {})[FILE.local] || {};
        const wrote = new Set(Object.keys(rows).filter((row) => row.startsWith(`${EXCLUDES_KEY}[`)).map((row) => rows[row]));
        return { missing: want.filter((v) => !actual.includes(v)).length, stale: actual.filter((v) => wrote.has(stampLib.valueHash(v)) && !want.includes(v)).length };
    }
    catch { return null; }
}

const workspaceSwitchedOn = (project: string, env: LayoutInput['env']): boolean => { try { return workspace.workspaceOn({ env, projectRoot: project }); } catch { return false; } };

// A child with no repository of its own under a root that links agents: a session there lists the root's seats too.
function sharedRepoRoot(project: string, roots: string[]): string | null
{
    if (!roots.length || lstatOf(path.join(project, '.git'))) return null;
    const root = roots.find((r) => stampLib.readLinks(stampFile(path.join(r, '.claude')).write).some((e) => e.path.startsWith(`${KIND.agents}/`)));
    return root ? path.relative(fs.realpathSync(project), root).split(path.sep).join('/') || '.' : null;   // the chain's roots are real paths
}

export function layoutOf({ project, source, own, stamp, env }: LayoutInput): LayoutRow[]
{
    const switchedOn = workspaceSwitchedOn(project, env);
    const ownPicks = stampLib.readOwnPicks(own) || [];
    const memberPicks = stampLib.readMemberPicks(own) || [];
    const picks = { own: ownPicks, member: memberPicks };
    const recorded = stampLib.readLinks(own);
    const roots = chainRoots(project);
    const common = { project, own, library: stamp, picks, recorded };
    // The saved choice as the installer reads it (a bad value reads as both; a read that throws serves Claude Code).
    const claudeServed = claudeServedAt(project, { configDir: env.CLAUDE_CONFIG_DIR, dataRoot: agentsDataRoot(project) });
    return layoutRows({
        rules: ruleFacts({ ...common, roots, switchedOn, claudeServed }),
        links: { skills: linkFacts({ ...common, kind: KIND.skills }, 'skill'), agents: linkFacts({ ...common, kind: KIND.agents }, 'agent') },
        denies: denyFacts({ project, source, library: stamp, own }),
        excludes: excludeFacts({ project, own, env, switchedOn }),
        sharedRepo: sharedRepoRoot(project, roots),
    });
}
