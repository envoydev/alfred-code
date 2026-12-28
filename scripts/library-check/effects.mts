// Gathers the facts the rows judge from a project on disk - the one file of this folder that touches the file system, the
// workspace, git and the environment. Read-only. The tests of "what counts as ours" are the installer's own (links.mts,
// native-rules.mts, settings.mts, workspace.mts), so validate and update agree.
import fs from 'node:fs';
import path from 'node:path';
import * as links from '../install/links.mts';
import * as nativeRules from '../install/native-rules.mts';
import { CANARY_RULE } from '../install/native-rules-constants.mts';
import { seatOfDenyRow } from '../install/settings.mts';
import * as workspace from '../install/workspace.mts';
import * as stampLib from '../install/stamp-command.mts';
import * as selection from '../install/selection.mts';
import { loadManifest } from '../install/manifest.mts';
import { parseJson } from '../install/json-file.mts';
import { stampFile } from '../install/brand.mts';
import { agentsDataRoot, claudeServedAt } from '../install/agents-read.mts';
import { resolveDocsRoot, ruleAt } from '../install/copy.mts';
import { ROOTED_RULES } from '../install/alfred-code-lists.mts';
import { DOCS_ROOT_MARK } from '../install/copy-constants.mts';
import { cursorTracked } from '../install/cursor-rules/disk.mts';
import type { Runtime } from '../install/cursor-rules/types.mts';
import { hashBuffer, hashItem, renderSkillFile } from '../install/library.mts';
import { spawnCommand } from '../install/runtime.mts';
import { headingHash, headingOf, pastHeadings } from '../install/skill-headings.mts';
import { COPY_KINDS, EXCLUDES_KEY, FILE, KIND, MARKDOWN_EXTENSION } from './constants.mts';
import type { CopyFact, CopyKind, DenyFact, Env, ExcludeFacts, LayoutFacts, LayoutInput, Library, LibraryStamp, LinkFacts, LinkedKind, Overrides, Picks, RuleFacts, RuleText } from './types.mts';
import { entriesOf, isDirectory, readTextOrNull } from '../core/disk-reads.mts';
import { relPosix } from '../core/paths.mts';

type RecordedLinks = ReturnType<typeof stampLib.readLinks>;

const lstatOf = (file: string): fs.Stats | null => fs.lstatSync(file, { throwIfNoEntry: false }) || null;
const isDir = (file: string): boolean => Boolean(fs.statSync(file, { throwIfNoEntry: false })?.isDirectory());
const readJson = (file: string): Record<string, unknown> => { try { return parseJson(fs.readFileSync(file, 'utf8')) || {}; } catch { return {}; } };
const isAccountSkill = (configDir: string, name: string): boolean => isDirectory(path.join(configDir, 'skills', name));
const bare = (name: string): string => name.replace(MARKDOWN_EXTENSION, '');
const namesIn = (lines: string[], category: string): string[] => lines.filter((l) => l.startsWith(`${category} `)).map((l) => l.slice(category.length + 1));

// ------------------------------------------------------------------ the stamped copies

const kindDir = (project: string, kind: CopyKind): string => path.join(project, '.claude', kind);

// The project's own stamp, and what it recorded; null when it has no library lines.
export function stampOf(project: string): { own: string | null; stamp: LibraryStamp | null }
{
    const own = stampFile(path.join(project, '.claude')).read;
    return { own, stamp: stampLib.readLibrary(own) };
}

// `skillOverrides` of the shared and of the local settings.
export function skillOverrides(project: string): Overrides
{
    const read = (file: string): Record<string, unknown> => { const o = readJson(path.join(project, '.claude', file)).skillOverrides; return o && typeof o === 'object' ? o as Record<string, unknown> : {}; };
    return { settings: read(FILE.settings), local: read(FILE.local) };
}

export const sourceVersionOf = (source: string | null): unknown => (source ? readJson(path.join(source, 'setup-plugin', '.claude-plugin', 'plugin.json')).version || '' : '');

// The hash of one item as the installer of `source` would write it: a skill's SKILL.md with the stamp path written back
// (library.renderSkillFile), a rooted rule with the docs root substituted, any other file as it is. The source of a
// rooted rule holds the placeholder and the project's copy the path, so a compare of the two as they stand would always say 'behind'.
function shippedHash({ source, kind, name, docsRoot }: { source: string; kind: CopyKind; name: string; docsRoot: string }): string | null
{
    if (kind === 'skills') return hashItem(path.join(source, 'stack', 'skills', name), renderSkillFile);
    const file = path.join(source, 'stack', kind, `${name}.md`);
    const body = kind === 'rules' && ROOTED_RULES.includes(name) ? readTextOrNull(file) : null;
    return body === null ? hashItem(file) : hashBuffer(`${name}.md`, Buffer.from(body.split(DOCS_ROOT_MARK).join(docsRoot)));
}

// Where a stamped copy stands. An agent is a folder; an older install's flat `<name>.md` still reads until an update moves it.
function copyAt(project: string, kind: CopyKind, name: string): string
{
    if (kind === 'rules') return ruleAt(project, name);
    const at = path.join(kindDir(project, kind), name);
    return kind === 'agents' && !fs.existsSync(at) && fs.existsSync(`${at}.md`) ? `${at}.md` : at;
}

// Every stamped copy as the disk has it. A stamp is a project file a clone can fill with any text: a name is validated BEFORE it
// is joined, hashed or printed (the N1 rule, stamp-command.mts validItemName) - an invalid one is only counted, readLibrary's
// own drop count included.
// I6 (R47, fix round 1): Claude Code runs a PERSONAL skill over a project one of the same name - an account copy of this same
// skill silently overrides this project's own library copy however clean everything else reads. N1 again: the name is checked
// against the account's skills folder too, so a hand-edited stamp never makes this check (or the printed rm -rf) point outside it.
export function copyFacts({ project, source, configDir, stamp }: { project: string; source: string | null; configDir: string | null | undefined; stamp: LibraryStamp }): { facts: CopyFact[]; invalid: number }
{
    const docsRoot = resolveDocsRoot(project);
    const facts: CopyFact[] = [];
    let invalid = stamp.invalid || 0;
    for (const kind of COPY_KINDS)
        for (const [name, recorded] of Object.entries(stamp[kind] || {}).sort())
        {
            if (!stampLib.validItemName(name, kindDir(project, kind))) { invalid += 1; continue; }
            const have = hashItem(copyAt(project, kind, name));
            const shipped = source && have === recorded ? shippedHash({ source, kind, name, docsRoot }) : null;
            const shadowed = Boolean(kind === 'skills' && configDir && stampLib.validItemName(name, path.join(configDir, 'skills')) && isAccountSkill(configDir, name));
            facts.push({ kind, name, recorded, have, shipped, shadowed });
        }
    return { facts, invalid };
}

export const isSkillName = (project: string) => (name: string): boolean => stampLib.validItemName(name, kindDir(project, 'skills'));

// The text of each rule copy the stamp lists, by name: only the stamp's own rules are read, each name validated before it is joined.
export function ruleTexts(project: string, stamp: LibraryStamp): RuleText[]
{
    const names = Object.keys(stamp.rules || {}).sort().filter((name) => stampLib.validItemName(name, kindDir(project, 'rules')));
    return names.flatMap((name) => { const text = readTextOrNull(ruleAt(project, name)); return text === null ? [] : [{ name, text }]; });
}

// A skill folder the stamp does not record whose heading the stack has shipped under that name (meta/skill-headings.json):
// a copy made before the stamp recorded skills. Update takes it over (M3) - until then it is an older stack text the
// model reads (2026-10-16: 14 and 28 such copies in two installs, ~700-char descriptions on every call).
export function unrecordedSkills({ project, source, own, stamp }: { project: string; source: string | null; own: string | null; stamp: LibraryStamp }): string[]
{
    if (!source) return [];
    const past = pastHeadings(source);
    const dir = kindDir(project, 'skills');
    const held = new Set([...Object.keys(stamp.skills || {}), ...(stampLib.readPicked(own)?.skills || []).map((e) => e.split('@')[0])]);
    // Only a name the stack still ships: a retired one's old copy is update's prune to report, not a take-over.
    const shipped = (name: string): boolean => fs.existsSync(path.join(source, 'stack', 'skills', name, 'SKILL.md'));
    const older = (name: string): boolean =>
    {
        if (held.has(name) || !past.has(name) || !stampLib.validItemName(name, dir) || !shipped(name)) return false;
        const text = readTextOrNull(path.join(dir, name, 'SKILL.md'));
        const heading = text === null ? null : headingOf(text);
        return Boolean(heading && past.get(name)?.has(headingHash(heading)));
    };
    return entriesOf(dir).map((e) => e.name).sort().filter(older);
}

export const seatsRouteOf = (own: string | null): string | null => stampLib.readSeatsRoute(own);

// The workspace switch is read as the installer reads it: the launch env, the account named by --config-dir.
export const workspaceEnv = (configDir: string | null | undefined): Env => ({
    CLAUDE_CONFIG_DIR: configDir || process.env.CLAUDE_CONFIG_DIR,
    ...(process.env.ALFRED_CODE_WORKSPACE !== undefined ? { ALFRED_CODE_WORKSPACE: process.env.ALFRED_CODE_WORKSPACE } : {}),
});

// ------------------------------------------------------------------ the layered layout

// The joined chain above the project (the installer's own read): its roots, nearest first.
function chainRoots(project: string): string[]
{
    try { return workspace.chain(project).members.map((m) => m.root); } catch { return []; }
}

// A child is a project under a joined chain; with the workspace switched off, one still holding links into a chain stands in for it
// (the installer reads it the same way).
function ruleFacts({ project, library, picks, recorded, roots, switchedOn, claudeServed }: { project: string; library: Library; picks: Picks; recorded: RecordedLinks; roots: string[]; switchedOn: boolean; claudeServed: boolean }): RuleFacts | null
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
        onDisk[bare(entry.name)] = lstatOf(at)?.isFile() && nativeRules.hasMarker(readTextOrNull(at)) ? 'marked' : 'unmarked';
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
function linkFacts({ project, kind, own, library, picks, recorded }: { project: string; kind: LinkedKind; own: string | null; library: Library; picks: Picks; recorded: RecordedLinks }, singular: string): LinkFacts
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
function excludeFacts({ project, own, env, switchedOn }: { project: string; own: string | null; env: Env; switchedOn: boolean }): ExcludeFacts | null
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

const workspaceSwitchedOn = (project: string, env: Env): boolean => { try { return workspace.workspaceOn({ env, projectRoot: project }); } catch { return false; } };

// A child with no repository of its own under a root that links agents: a session there lists the root's seats too.
function sharedRepoRoot(project: string, roots: string[]): string | null
{
    if (!roots.length || lstatOf(path.join(project, '.git'))) return null;
    const root = roots.find((r) => stampLib.readLinks(stampFile(path.join(r, '.claude')).write).some((e) => e.path.startsWith(`${KIND.agents}/`)));
    return root ? relPosix(fs.realpathSync(project), root) || '.' : null;   // the chain's roots are real paths
}

export function layoutFacts({ project, source, own, stamp, env }: LayoutInput): LayoutFacts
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
    return {
        rules: ruleFacts({ ...common, roots, switchedOn, claudeServed }),
        links: { skills: linkFacts({ ...common, kind: KIND.skills }, 'skill'), agents: linkFacts({ ...common, kind: KIND.agents }, 'agent') },
        denies: denyFacts({ project, source, library: stamp, own }),
        excludes: excludeFacts({ project, own, env, switchedOn }),
        sharedRepo: sharedRepoRoot(project, roots),
    };
}
