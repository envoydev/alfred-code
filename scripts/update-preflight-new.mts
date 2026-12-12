// The items a release added, and the policy revision line.
import fs from 'node:fs';
import path from 'node:path';
import * as rt from './install/runtime.mts';  // R105: every external command through the one Windows-safe spawn
import { isCore, rowOn, marketKey } from './install/brand.mts';
import { hookDisabled } from '../stack/hooks/hook-prelude.mts';
import { classifyNew, splitPick } from './derive-state-command.mts';
import { resolveDocsRoot, ruleAt } from './install/copy.mts';
import { parsePluginList } from './install/plugins-command.mts';
import * as stampLib from './install/stamp-command.mts';
import * as ws from './install/workspace.mts';
import type { ItemCategory, RenamedCategory, Renamed, AddedItem, NewItemInput, Always } from './update-preflight-types.mts';
import { arg, readJson } from './update-preflight-io.mts';

// The items a release ADDED, from the compare's own lines: a skill is new when its SKILL.md is, a
// seat, rule or hook when its one file is. A file added inside an existing skill is no new item.
const ITEM_PATHS: [ItemCategory, RegExp][] = [
    ['skill', /^stack\/skills\/([^/]+)\/SKILL\.md$/],
    ['agent', /^stack\/agents\/([^/]+)\.md$/],
    ['rule', /^stack\/rules\/([^/]+)\.md$/],
    ['hook', /^stack\/hooks\/([^/]+)\.(js|mts)$/],
];
// A rename (`renamed\t<new>\t<- <old>`) keeps its old name as `from`, and whether the old COPY is
// on disk - that is what decides that the update carries it rather than offering it.
const OLD_COPY: Record<ItemCategory, (d: string, n: string) => string> = { skill: (d, n) => path.join(d, 'skills', n, 'SKILL.md'), agent: (d, n) => [path.join(d, 'agents', n, `${n}.md`), path.join(d, 'agents', `${n}.md`)].find((f) => fs.existsSync(f)) || path.join(d, 'agents', `${n}.md`),
    rule: (d, n) => ruleAt(path.dirname(d), n), hook: (d, n) => path.join(d, 'hooks', `${n}.js`) };
// A name the snapshot's `renamed` map (meta/stack-manifest.json) carries is the same item continuing
// even when the compare saw only an add - git reports a rewritten folder as added plus removed.
const RENAMED_KIND: Record<RenamedCategory, string> = { skill: 'skills', agent: 'agents', rule: 'rules' };
const ITEM_FILE: Record<RenamedCategory, (n: string) => string> = { skill: (n) => `stack/skills/${n}/SKILL.md`, agent: (n) => `stack/agents/${n}.md`, rule: (n) => `stack/rules/${n}.md` };
function addedItems(compareLines: string[], claudeDir: string, renamed: Renamed = {}): AddedItem[]
{
    // audit 2026-10-11, session 5e550051: the compare API caps at 300 files (`TRUNCATED`), so the renames past the cap
    // never reached the ask - it named 26 renamed skill copies and the installer pruned 34. The snapshot's `renamed` map
    // is the installer's own source of truth, so every old name whose copy is on disk is a rename row whatever the
    // compare listed; the compare still decides the content delta.
    const fromMap = (Object.entries(RENAMED_KIND) as [RenamedCategory, string][]).flatMap(([category, kind]) => Object.entries(renamed[kind] || {})
        .filter(([from]) => fs.existsSync(OLD_COPY[category](claudeDir, from)))
        .map(([from, to]) => `renamed\t${ITEM_FILE[category](to)}\t<- ${ITEM_FILE[category](from)}`));
    compareLines = [...compareLines, ...fromMap];
    const out: AddedItem[] = [];
    for (const line of compareLines)
    {
        const m = /^(added|renamed)\t([^\t]+)(?:\t<- (.+))?$/.exec(line);
        if (!m) continue;
        for (const [category, re] of ITEM_PATHS)
        {
            const hit = re.exec(m[2] ?? '');
            if (!hit || out.some((o) => o.category === category && o.name === hit[1])) continue;
            const item: AddedItem = { category, name: hit[1] ?? '' };
            const old = m[3] ? re.exec(m[3]) : null;
            const mapped = Object.entries(renamed[RENAMED_KIND[category as RenamedCategory]] || {}).find(([, to]) => to === hit[1]);
            const from = old && old[1] !== hit[1] ? old[1] : mapped && mapped[0];
            if (from) { item.from = from; item.oldOnDisk = fs.existsSync(OLD_COPY[category](claudeDir, from)); }
            out.push(item);
        }
    }
    return out;
}

// The library items this project already holds as copies - a new rule whose closure pulls only
// these costs nothing to take.
function libraryCopies(claudeDir: string)
{
    const list = (dir: string, keep: (name: string) => boolean): string[] => { try { return fs.readdirSync(dir).filter(keep); } catch { return []; } };
    return {
        skills: list(path.join(claudeDir, 'skills'), (d) => fs.existsSync(path.join(claudeDir, 'skills', d, 'SKILL.md'))),
        agents: list(path.join(claudeDir, 'agents'), (f) => f.endsWith('.md') || fs.existsSync(path.join(claudeDir, 'agents', f, `${f}.md`))).map((f) => f.replace(/\.md$/, '')),
    };
}

// The stack's rows of `claude plugin list --json`, or null when it cannot be read - a verdict on a
// listing nobody read would offer items the project already carries. `--listing <file>` stands in
// for the CLI (tests, or a listing the caller already captured). With no `--marketplace` the key is
// the one the installed core lives under - a 1.x install keeps its old key.
function readListing(root: string, marketplace: string | undefined)
{
    const file = arg('--listing');
    let text: string | null = null;
    if (file) { try { text = fs.readFileSync(file, 'utf8'); } catch { text = null; } }
    else
    {
        const r = rt.spawnCommand('claude', ['plugin', 'list', '--json'], { cwd: root, encoding: 'utf8', timeout: 60000 });
        text = r.status === 0 ? String(r.stdout || '') : null;
    }
    try { JSON.parse(String(text)); } catch { return null; }
    // THIS project's rows and the account's, as the seed reads them: the listing also prints other
    // projects' project-scope rows, which may carry the other key.
    const ours = parsePluginList(text, root, { byMarketplace: true });
    return parsePluginList(text, root, { marketplace: marketplace || marketKey({ listing: ours }) });
}

// M8 (Task 22 fix round 1): the stamp's picks by kind, bare names - null when it records none, so a
// renamed item is never judged declined on a stamp that could not say.
function pickedByKind(stampFile: string, splitPick: (entry: string) => { name: string })
{
    const picks = stampLib.readPicked(stampFile);
    const names = (list: string[]) => new Set(list.map((e) => splitPick(e).name));
    return picks && { skill: names(picks.skills), agent: names(picks.agents) };
}

// R063 (burn-down 2026-11-04): the lines a linked child inherits - its parent's read-back (`--parent-plan`, else the
// installer's own read of the parent) minus this child's ignore lines - or none when it is no linked child or the read
// failed. An offer among them arrives whatever the answer, so its 'no' must be a --drop.
function parentHeld(root: string, snapshot: string): Set<string>
{
    const parentPlan = arg('--parent-plan');
    let w = null;
    try
    {
        w = ws.prepare({ projectRoot: root, env: process.env,
            args: parentPlan ? { action: 'update', parentPlan } : { action: 'update' }, sourceDir: snapshot });
    }
    catch { return new Set(); }
    if (!w || !w.on || !w.parentLines) return new Set();
    const ignored = new Set((w.ignores || []).map((i) => `${i.category} ${i.name}`));
    return new Set(w.parentLines.filter((l) => !ignored.has(l)));
}

export function newItemLines({ root, claudeDir, snapshot, settings, stampFile, compareLines, routes }: NewItemInput): string[]
{
    // Only what this release actually ships, BEFORE the listing is read: a path that names no item
    // (an engine, a README) must not cost a `claude plugin list` call.
    const found = addedItems(compareLines, claudeDir, (readJson<{ renamed?: Renamed }>(path.join(snapshot, 'meta', 'stack-manifest.json')) || {}).renamed || {});
    const shipped = new Set(classifyNew({ added: found, routes: {} }).map((r) => `${r.category} ${r.name}`));
    const added = found.filter((a) => shipped.has(`${a.category} ${a.name}`));
    if (!added.length) return ['new: none'];
    const listing = readListing(root, arg('--marketplace'));
    const s = settings && typeof settings === 'object' ? settings : {};
    const env = s.env && typeof s.env === 'object' ? s.env : {};
    const hooksDir = path.join(claudeDir, 'hooks');
    let hasHooks = false;
    try { hasHooks = fs.readdirSync(hooksDir).some((f) => /^(guard-|docs-session|memory-session|instrument-).*\.js$/.test(f)); } catch { hasHooks = false; }
    // The walk's None held across a release: every hook the LAST release shipped is switched off.
    const hooksOff = String(env.ALFRED_CODE_HOOKS_OFF || '');
    let shippedBefore: string[] = [];
    try { shippedBefore = ((/^shipped-hooks: (.*)$/m.exec(fs.readFileSync(stampFile, 'utf8')) || [])[1] || '').split(',').filter(Boolean); } catch { shippedBefore = []; }
    // The installer holds None only while the core that carries the hooks is enabled (it enables the
    // core regardless, and writes no hook none without it) - so the verdict holds it only then too.
    // Listed is enabled for the core: it is locked on, and the listing's flag can read false while
    // it runs (brand.mts rowOn, docs/plugin-cli-evidence.md S22).
    const coreOn = Boolean(listing && listing.some((r) => isCore(r.name) && rowOn(r)));
    const noneBefore = coreOn && shippedBefore.length > 0 && shippedBefore.every((h) => hookDisabled(h, { ALFRED_CODE_HOOKS_OFF: hooksOff }));
    const rows = classifyNew({
        added, noneBefore,
        plugins: listing && listing.filter(rowOn).map((r) => r.name),
        parked: listing ? listing.filter((r) => !rowOn(r)).map((r) => r.name) : [],
        deny: s.permissions && Array.isArray(s.permissions.deny) ? s.permissions.deny : [],
        hooksOff,
        routes,
        // The snapshot's always set; a snapshot without one leaves the derivation its own source's.
        always: ((readJson<{ always?: Always }>(path.join(snapshot, 'meta', 'recommendations.json')) || {}).always) || undefined,
        hasHooks,
        copied: libraryCopies(claudeDir),
        picked: pickedByKind(stampFile, splitPick),
    });
    if (!rows.length) return ['new: none'];
    const held = rows.some((r) => r.verdict === 'offer') ? parentHeld(root, snapshot) : new Set();
    const isHeld = (r: (typeof rows)[number]): boolean => r.verdict === 'offer' && held.has(`${r.category} ${r.name}`);
    // A parent-held offer arrives from the parent either way, so it is marked take: an unattended run's 'Take the
    // recommended' keeps it, and only a person's no ignores it here.
    return rows.map((r) => [
        `new: ${r.category} ${r.name}`, r.verdict, r.entry || '-',
        ...(isHeld(r) ? ['take'] : r.recommend ? [r.recommend] : []),
        ...(r.enables && r.enables.length ? [`enables=${r.enables.join(',')}`] : []),
        ...(r.copies && r.copies.length ? [`copies=${r.copies.map((c) => c.split(' ')[1]).join(',')}`] : []),
        ...(r.from ? [`from=${r.from}`] : []),
        ...(r.oldOnDisk ? ['old-on-disk'] : []),
        ...(r.wasOff ? ['was-off'] : []),
        ...(isHeld(r) ? ['parent-held'] : []),
    ].join('\t'));
}

// The policy-rev second VALIDATE trigger - was two greps the caller ran by hand and then
// re-confirmed 3 extra times in one audited run (~275k tokens): one printed row instead.
export function policyRevLine(root: string, snapshot: string): string
{
    // The awareness doc first (the user's ruling of 2026-10-16); the rules it replaced are read too - the pre-2.1.6 name
    // among them - until the update this preflight precedes has moved them. The snapshot is the one this script runs
    // from, so its policy is always the merged skill's agents reference.
    let docs = '.alfred/docs';
    try { docs = resolveDocsRoot(root).replace(/[\\/]+$/, ''); } catch { /* the default root */ }
    const installedFile = [path.resolve(root, docs, 'awareness', 'AGENTS-AWARENESS.md'),
        ...['alfred-agent-awareness.md', 'baseline-project-agent-capabilities.md'].map((n) => path.join(root, '.claude', 'rules', n))]
        .find((f) => fs.existsSync(f)) || path.join(root, '.claude', 'rules', 'alfred-agent-awareness.md');
    const snapshotFile = path.join(snapshot, 'stack', 'skills', 'capture-awareness', 'references', 'agents.md');
    const readRev = (f: string) => { try { return (fs.readFileSync(f, 'utf8').match(/policy-rev: ([0-9a-f]+)/) || [])[1]; } catch { return undefined; } };
    if (!fs.existsSync(installedFile)) return 'policy-rev: none';
    const installed = readRev(installedFile);
    const snap = readRev(snapshotFile);
    if (installed && snap && installed === snap) return 'policy-rev: current';
    return `policy-rev: stale installed=${installed || 'none'} snapshot=${snap || 'none'}`;
}
