// The installer command's copy helpers: which copies a run keeps, prunes or re-hashes, and the skill, seat and rule claims behind them.
import fs from 'node:fs';
import path from 'node:path';
import { stackNames, stackOwnName } from './manifest.mts';
import * as selection from './selection.mts';
import { corePluginOn } from './plugins-routes.mts';
import * as copy from './copy.mts';
import { splitPick } from '../derive-state-command.mts';
import { CORE } from '../plugin-placement.mts';
import * as stampLayer from './stamp-command.mts';
import * as library from './library.mts';
import { recordView, recordOf, editedSince } from './records.mts';
import * as skillHeadings from './skill-headings.mts';
import { GONE } from './skill-headings-constants.mts';
import * as ruleOpenings from './rule-openings.mts';
import * as nativeRules from './native-rules.mts';
import { shippedText } from './retired-rules.mts';
import { removePath } from './remove-path.mts';
import * as links from './links.mts';
import { asRel, toBackup, LeftBehind } from './backup-item.mts';
import type { Records, Manifest, Ctx, Kept, Ledger, LibRead, SkillTest } from './alfred-code-types.mts';
import { readTextOrNull } from '../core/disk-reads.mts';

type UnpickedKeepOptions = { picked: ReturnType<typeof stampLayer.readPicked>, records: Records, skillsDir: string, agentsDir: string, renamed: Manifest['renamed'], seat: Parameters<typeof ownSeatFile>[0] };

// L1-26: a retired hook or rule copy that this same update prunes (the prunes run later, in the layers) is the stack's text on its
// way out, so it must not hold the rename. A copy the prune keeps as the project's own still holds it.
export function retiredCopiesPruned(ctx: Ctx)
{
    const goes = (kind: 'skill' | 'agent' | 'rule' | 'hook', folder: string, names: string[]) =>
    {
        const dir = path.join(ctx.claudeDir, folder);
        const keep = retiredKeep(ctx, kind, dir);
        return names.filter((name: string) => fs.existsSync(path.join(dir, name)) && !keep(name));
    };
    return { hooks: goes('hook', 'hooks', ctx.manifest.retired.hooks), rules: goes('rule', 'rules', ctx.manifest.retired.rules) };
}

// Re-hash every currently-tracked library item of one kind after something OUTSIDE copyLibrary
// rewrote its file: the docs-root stamp, the copy-route MCP tool-name re-spelling, a restored
// --keep-pins value. A dozen files at most - cheap, and correctness here is what keeps `drift` from
// firing on content the installer itself just wrote.
export function rehashKind(map: Record<string, string | null> | undefined, dir: string): void
{
    if (!map) return;
    for (const name of Object.keys(map)) map[name] = library.hashItem(links.agentDir(dir, name));
}

// A copy git tracks is the project's own commit, not a stale stack copy - this repo keeps its
// plugin-authoring skill in .claude/skills after the catalog retired it. Outside a work tree, or with
// git missing, nothing counts as tracked.
export function gitTracks(ctx: Ctx, target: string): boolean
{
    const r = ctx.rt.spawnCommand('git', ['ls-files', '-z', '--', target], { cwd: path.dirname(target), encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    return r.status === 0 && String(r.stdout || '').length > 0;
}

// A file `git status` lists as new and untracked; outside a repository, ignored or tracked, it is none.
export function gitShowsNew(ctx: Ctx, name: string): boolean
{
    const r = ctx.rt.spawnCommand('git', ['status', '--porcelain', '--untracked-files=all', '--', name], { cwd: ctx.projectRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    return r.status === 0 && String(r.stdout || '').startsWith('??');
}

// An untracked path a .gitignore line keeps out of git - `git check-ignore` reads a tracked file as not ignored. Outside a
// repository it is no ignore at all.
export function gitIgnores(ctx: Ctx, target: string): boolean
{
    const r = ctx.rt.spawnCommand('git', ['check-ignore', '-q', '--', target], { cwd: path.dirname(target), stdio: 'ignore' });
    return r.status === 0;
}

// The word of a file a prune meets, as a rename names it: `rule baseline-git` for `baseline-git.md`, `hook guard-answer` for `guard-answer.js`.
const renameKey = (label: string, name: string): string => `${label} ${name.replace(/\.(md|js)$/, '')}`;

// The new name of a file a release renamed: the one a read-back owes, else the manifest's own row (a hook renamed to a part is no rename).
const renamedAs = (ctx: Ctx, label: string, key: string, name: string): string | null =>
{
    const owed = ctx.renaming?.owed.get(key);
    if (owed) return owed;
    const bare = key.slice(label.length + 1);
    const to = selection.renamedTo({ renamed: ctx.manifest.renamed, kind: label as selection.ItemWord, name: bare });
    return to !== bare ? to : null;
};

// Remove each named copy the stack itself shipped. A file no list names is the project's own and is
// never touched. One line per file (D5.3): a file a release renamed that goes says `renamed: <kind> <old> -> <new>` in place of
// its `pruned` line, unless a line for the rename is out already; a file that stays says its `kept` line alone.
export function pruneCopies(ctx: Ctx, dir: string, names: string[], label: string, why: string, { keepTracked = false, keepTrackedOwn = false, keep = null }: { keepTracked?: boolean, keepTrackedOwn?: boolean, keep?: ((name: string) => Kept) | null } = {}): void
{
    const said = ctx.renaming?.said;
    for (const name of names)
    {
        const target = label === 'agent' ? links.agentAt(dir, name) : path.join(dir, name);
        if (!fs.existsSync(target)) continue;
        const key = renameKey(label, name);
        const to = said ? renamedAs(ctx, label, key, name) : null;
        // The rename's one line is this file's, whether it goes or stays: a kept file says its own line, a removed one says the rename.
        const alreadySaid = to !== null && said?.has(key) === true;
        if (to !== null) said?.add(key);
        if (keepTracked && gitTracks(ctx, target))
        {
            ctx.report.keep(label, name);
            ctx.log(`  ${label} kept (${why}, tracked in git): ${name}`);
            continue;
        }
        const kept = keep && keep(name);
        // `keepTrackedOwn`: a copy no record vouches for that git also tracks is the project's own commit - kept and named like a tracked skill,
        // not flagged as a copy the move-aside offer could take (that step leaves a tracked copy, so the offer did nothing).
        if (keepTrackedOwn && kept === UNRECORDED_RETIRED && gitTracks(ctx, target))
        {
            ctx.report.keep(label, name);
            ctx.log(`  ${label} kept (${why}, tracked in git): ${name}`);
            continue;
        }
        if (kept === UNHASHED)
        {
            try
            {
                const rel = toBackup(ctx, label === 'agent' ? 'agent' : 'skill', target);
                ctx.report.remove(label, name);
                if (to !== null && !alreadySaid) ctx.log(`renamed: ${key} -> ${to}`);
                ctx.log(`  ${label} moved aside (${why}): ${name} - ${kept}: ${asRel(ctx, target)} -> ${rel}`);
            }
            catch (err)
            {
                ctx.report.keep(label, name);
                const failed = err instanceof LeftBehind ? err.message : `it could not be moved (${(err as NodeJS.ErrnoException).code || (err as Error).message})`;
                ctx.log(`  !! ${label} kept: ${name} - ${why}, but ${failed}`);
            }
            continue;
        }
        if (kept) ctx.report.keep(label, name);
        if (kept && typeof kept === 'object') { if (kept.say && !(ctx.keptSaid && ctx.keptSaid.has(kept.say))) ctx.log(kept.say); continue; }
        if (typeof kept === 'string') { ctx.log(`  !! ${label} kept: ${name} - ${why}, but ${kept}`); continue; }
        if (kept)
        {
            ctx.log(`  ${label} kept (${why}, but the project's own - the stamp does not record it): ${name}`);
            continue;
        }
        removePath(target);
        ctx.report.remove(label, name);
        ctx.log(to !== null && !alreadySaid ? `renamed: ${key} -> ${to}` : `  ${label} pruned (${why}): ${name}`);
    }
}

// A skill or seat copy edited since the stack recorded it is the project's: a prune keeps it and says so. `keep` answers with
// the line to log (pruneCopies logs it as is), or false.
export function keepEdited(ctx: Ctx, kind: 'skill' | 'agent', dir: string)
{
    return (file: string) => (editedSince(ctx.records, kind, file.replace(/\.md$/, ''), kind === 'agent' ? links.agentAt(dir, file) : path.join(dir, file)) ? { say: keptEditedLine(kind, file) } : false);
}

// A seat file in `.claude/agents` named like a core seat that neither stamp line records, on a stamp that holds a ledger (a
// stamp from before the ledger refreshes as it always did) whose text is not the stack's render: the project's own seat. The
// plugin route's prune keeps it; one that is the stack's text is the stack's and goes as any carried copy.
function ownSeatKeep(ctx: Ctx)
{
    return (file: string) =>
    {
        const name = file.replace(/\.md$/, '');
        return projectSeat(ctx, file) ? { say: ownSeatLine.copy(name) } : false;
    };
}

// A copy a drop kept stays out of the read-back's picks: the stamp's picks line no longer names it (nor the name a release
// renamed it to) and either its record shows an edit since, or it is a seat file the project owns (`ownSeatFile`). A stamp
// with no picks line keeps the adoption of a disk copy.
export function unpickedKeep({ picked, records, skillsDir, agentsDir, renamed, seat }: UnpickedKeepOptions)
{
    return (categoryName: string, name: string) =>
    {
        if (!picked) return false;
        // The one caller passes 'skill' or 'agent' only (readBack's keptUnpicked).
        const kind = categoryName as 'skill' | 'agent';
        const named = new Set([name, selection.renamedTo({ renamed, kind, name })]);
        if ((picked[`${kind}s`] || []).some((e: string) => named.has(splitPick(e).name))) return false;
        if (kind === 'skill') return editedSince(records, kind, name, path.join(skillsDir, name));
        return editedSince(records, kind, name, links.agentAt(agentsDir, name)) || ownSeatFile(seat, `${name}.md`);
    };
}

// A drop through configure's unpick removes only a copy the stack still owns: a skill the project wrote, or a skill or seat
// edited since its record, or a seat file the stamp never recorded, is kept and named. Rules and hooks keep today's removal.
// The plugin route's prunes below name an edited or own copy themselves, so there the drop keeps it without a second line.
export function droppedKeep(ctx: Ctx, category: string, name: string)
{
    if (category === 'skill' && foreignSkill(ctx, name)) return true;
    const route = ctx.routes.skills ? 'plugin' : 'copy';
    const kept = category === 'skill' ? keepEdited(ctx, 'skill', ctx.skillsDir)(name)
        : category === 'agent' ? keepEdited(ctx, 'agent', ctx.agentsDir)(`${name}.md`) || ownSeatKeep(ctx)(`${name}.md`)
            : false;
    if (!kept || route === 'copy') return kept;
    // A seat's prune below always names it; a skill's may not (a member below still holds it), so the drop names it and the prune says nothing twice.
    if (category === 'agent') return {};   // copy.removeDropped reads only a truthy `say`, so no key reads the same as a null one
    (ctx.keptSaid ||= new Set()).add(kept.say);
    return kept;
}

// What the previous install recorded for each flat agent file (`hashes`: name -> hashes, from the library line, the ledger and
// the stamp's copy links), and the test `isStackText(name, file)`: the file holds the stack's own text, raw or with the copy route's
// respelled preloads. `ledgerHeld` says whether the stamp carries a ledger at all.
export function flatSeatRecords({ stampFile, priorLedger, sourceDir }: { stampFile: string | null, priorLedger: Ledger | null, sourceDir: string })
{
    const view = recordView(stampFile, priorLedger);
    const hashes = Object.fromEntries(Object.entries(view.agents).map(([n, h]) => [n, [h]]));
    for (const e of stampFile ? stampLayer.readLinks(stampFile) : []) if (e.kind === 'copy' && e.path.startsWith('agents/')) (hashes[e.path.slice(7).replace(/\.md$/, '')] ||= []).push(e.hash);
    return { hashes, ledgerHeld: view.ledgerHeld, isStackText: (name: string, file: string) => isStackSeatText(sourceDir, name, file) };
}

// The file holds the stack's own text for the seat, raw or with the copy route's respelled preloads.
function isStackSeatText(sourceDir: string, name: string, file: string): boolean
{
    const [mine, stack] = [readTextOrNull(file), readTextOrNull(path.join(sourceDir, 'stack', 'agents', `${name}.md`))];
    return mine !== null && stack !== null && (mine === stack || mine === copy.respellPreloads(stack, CORE));
}

// A flat `<name>.md` in the agents folder beside no `<name>` folder is a file an older install left that nothing moved into
// a folder - the project's own: no folder is written beside it (one definition per seat), and a home git sees names it.
export function flatSeatKept(ctx: Ctx, name: string): boolean
{
    const at = (rel: string) => fs.lstatSync(path.join(ctx.agentsDir, rel), { throwIfNoEntry: false });
    if (at(name) || !at(`${name}.md`)?.isFile()) return false;
    if (path.relative(ctx.projectRoot, ctx.agentsDir) === path.join('.claude', 'agents')) links.tell(ctx.log, ctx.said, links.kept(`agents/${name}.md`));
    ownFlatSeat(ctx, name);
    return true;
}

// On the plugin routes a project's own flat `.claude/agents/<name>.md` that no stamp line records and no migration moved is the
// seat's definition: no store folder and no link is written beside it (one definition per seat). In a store home
// `migrateFlatAgents` names it once, in a visible one the prune does.
function projectFlatSeat(ctx: Ctx, name: string): boolean
{
    const dir = path.join(ctx.projectRoot, '.claude', 'agents');
    if (fs.lstatSync(path.join(dir, name), { throwIfNoEntry: false }) || !fs.lstatSync(path.join(dir, `${name}.md`), { throwIfNoEntry: false })?.isFile()) return false;
    ownFlatSeat(ctx, name);
    return true;
}

// A flat seat file the project owns, named by the report as kept.
function ownFlatSeat(ctx: Ctx, name: string): void
{
    ctx.report.keep('agent', name);
}

// On the library route a seat this run skips for the user's flat file is no pick of this install: the stamp's picks leave it on this
// run, as they would on the next, when the read-back finds no folder for it.
export function skipsOwnFlatSeat(ctx: Ctx, name: string): boolean
{
    const own = flatSeatKept(ctx, name) || projectFlatSeat(ctx, name);
    if (own) (ctx.flatOwnSeats ||= new Set()).add(name);
    return own;
}

// The copy route's twin of `projectFlatSeat`, for a stamp that holds a ledger: a flat `.claude/agents/<name>.md` neither stamp line
// records is the user's own seat, so a seat picked over it (`--add`) writes no store folder and no row. A stamp with no ledger keeps
// the older behaviour: the stack's own copy is stored, the user's file left beside it.
export function unrecordedFlatSeat(ctx: Ctx, name: string)
{
    return ctx.records.ledgerHeld && recordOf(ctx.records, 'agent', name) === null && projectFlatSeat(ctx, name);
}

// A picked seat whose folder in the agents home holds the project's own text (no record on either stamp line, text other than the
// stack's): kept, named once, never taken over by the library copy.
export function projectOwnSeat(ctx: Ctx, name: string): boolean
{
    if (!projectSeat(ctx, `${name}.md`)) return false;
    ctx.log(ownSeatLine.copy(name));
    ctx.report.keep('agent', name);
    ctx.foreignSeats.add(name);
    return true;
}

// The prune of a seat this run did not pick: what the stamp records goes unless edited since; a copy nothing records goes only
// when it holds the stack's own text. Anything else in that place is the project's, kept and named.
export function unpickedSeatKeep(ctx: Ctx, dir: string)
{
    return (file: string) =>
    {
        const name = file.replace(/\.md$/, '');
        const edited = keepEdited(ctx, 'agent', dir)(file);
        if (edited || recordOf(ctx.records, 'agent', name) !== null || isStackSeatText(ctx.source.dir, name, links.agentFile(dir, name))) return edited;
        return { say: ownSeatLine.copy(name) };
    };
}

// The copy route's twin: a picked seat whose file sits in `.claude/agents` with no record and text other than the render.
export function projectSeat(ctx: Ctx, file: string): boolean
{
    return ownSeatFile({ records: ctx.records, agentsDir: ctx.agentsDir, sourceDir: ctx.source.dir, render: copyRender(ctx, 'agent') }, file);
}

// The project's own seat file: no record on either stamp line (on a stamp that holds a ledger, or one whose core carried the
// seats - then no stack copy of a seat was ever on disk) and text other than the stack's render.
export function ownSeatFile({ records, agentsDir, sourceDir, render, coreSeats = false }: { records: Records, agentsDir: string, sourceDir: string, render?: ((text: string) => string) | null, coreSeats?: boolean }, file: string): boolean
{
    const name = file.replace(/\.md$/, '');
    if (!(records.ledgerHeld || coreSeats) || recordOf(records, 'agent', name) !== null) return false;
    const mine = readTextOrNull(links.agentFile(agentsDir, file));
    if (mine === null) return false;
    const stack = readTextOrNull(path.join(sourceDir, 'stack', 'agents', file));
    return stack !== null && mine !== (render ? render(stack) : stack);
}

// A retired name is pruned only where the stack's own record holds it - a skill's or seat's record on either stamp line
// (`recordOf`), the stamp's library hash for a rule, the ledger's row for a hook - and only while the copy still hashes to
// it: a bare name is as often the project's own, and an edit since is the user's. A skill or seat the stamp does not
// record still goes when only the stack uses its name. A skill or seat copy that no hash record holds goes to the backup,
// never away (`UNHASHED`): a heading or a pick says where the file came from, not that nobody edited it. A RETIRED name with no
// successor is claimed by a record or the stack's own prefix alone, whatever its heading.
// Returns false to prune, UNHASHED to move aside, else the reason it stays.
export function retiredKeep(ctx: Ctx, kind: 'skill' | 'agent' | 'rule' | 'hook', dir: string)
{
    const lib: Partial<LibRead> = stampLayer.readLibrary(ctx.stampFile) || {};
    const libByKind: Record<string, Record<string, string | null> | undefined> = { skills: lib.skills, agents: lib.agents, rules: lib.rules };
    const picked = stampLayer.readPicked(ctx.stampFile) || { agents: [] };
    const names = stackNames(ctx.manifest);
    const bare = (n: string) => n.replace(/\.md$/, '');
    return (name: string) =>
    {
        if (kind === 'rule' && nativeRules.hasMarker(readTextOrNull(path.join(dir, name)))) return false;   // the stack's own native file
        const held = kind === 'hook' ? ctx.ledger && ctx.ledger.files && ctx.ledger.files[`hooks/${name}`]
            : kind === 'skill' || kind === 'agent' ? recordOf(ctx.records, kind, bare(name)) : (libByKind[`${kind}s`] || {})[bare(name)];
        if (held) return library.hashItem(kind === 'agent' ? links.agentAt(dir, name) : path.join(dir, name)) === held ? false : 'edited since the stack wrote it, so it is yours - merge what you need, then remove it by hand';
        const claimed = kind === 'skill' ? skillClaim(ctx)(name)
            : kind === 'agent' ? picked.agents.some((e) => e.split('@')[0] === bare(name)) || seatClaim(ctx, names, dir, bare(name))
                : renamedRuleClaim(ctx, dir, bare(name), lib.rules || {});
        if (!claimed) return UNRECORDED_RETIRED;
        return kind === 'skill' || kind === 'agent' ? UNHASHED : false;
    };
}
const UNHASHED = 'the stamp holds no hash of it';

// The reason `retiredKeep` gives for a retired copy no record vouches for; the move-aside step finds its items by it, and the log says it as `retired upstream, but <this>`.
export const UNRECORDED_RETIRED = 'the stamp does not record it, so it is yours - remove it by hand if it is the stack\'s';

// A name the stack renamed or retired is free for the project again: the name alone claims nothing there, and a heading
// claims only under a renamed one.
const droppedNames = ({ renamed, retired }: Manifest, kind: 'skills' | 'agents'): Set<string> =>
    new Set([...Object.keys(renamed[kind]), ...retired[kind].map((n) => n.replace(/\.md$/, ''))]);
// The file's heading is one the stack shipped under a name it has dropped since.
const droppedHeading = (past: Map<string, Set<string>>, heading: string | null): boolean =>
    heading !== null && Boolean(past.get(GONE)?.has(skillHeadings.headingHash(heading)));
const headingAt = (file: string): string | null => skillHeadings.headingOf(readTextOrNull(file) ?? '');

// The seat twin of the skill claim, for a seat no record holds.
function seatClaim(ctx: Ctx, names: ReturnType<typeof stackNames>, dir: string, name: string): boolean
{
    if (!droppedNames(ctx.manifest, 'agents').has(name)) return stackOwnName(names, 'agents', name);
    return Object.hasOwn(ctx.manifest.renamed.agents, name) && droppedHeading(skillHeadings.pastHeadings(ctx.source.dir), headingAt(links.agentFile(dir, name)));
}

// M3: a skill folder already in `.claude/skills` the stack may treat as its own copy (`claims`) - the stamp
// records it (a library hash, or a pick), only the stack uses the name (manifest.mts stackOwnName, and the name is
// not one the stack renamed or retired), or its SKILL.md carries a heading the stack has shipped under that name (the frontmatter `name` and `description`, the
// current one or a past one from meta/skill-headings.json: a copy whose body, references or tool spellings moved on
// is still the stack's, and so is one copied before the stamp recorded skills; a project's own skill has words of its
// own). Any other folder under a catalog name is the project's (`foreign`): never overwritten, pruned, dropped or read
// back as a pick - named, and left out of the stamp. Read once per run, from the stamp as the run found it.
//
// `own` adds the other place a project keeps a skill: a real folder in `.claude/skills` while the stack's copies live elsewhere
// (local scope), where the stack links nothing over it.
export function skillTest({ skillsDir, projectSkills, stampFile, manifest, sourceDir }: { skillsDir: string, projectSkills: string, stampFile: string | null, manifest: Manifest, sourceDir: string }): SkillTest
{
    const lib: Partial<LibRead> = stampLayer.readLibrary(stampFile) || {};
    const picked = stampLayer.readPicked(stampFile) || { skills: [] };
    const recorded = new Set([...Object.keys(lib.skills || {}), ...picked.skills.map((e) => e.split('@')[0] ?? '')]);
    const names = stackNames(manifest);
    const past = skillHeadings.pastHeadings(sourceDir);
    const dropped = droppedNames(manifest, 'skills');
    const stackText = (name: string) =>
    {
        const theirs = headingAt(path.join(skillsDir, name, 'SKILL.md'));
        if (!theirs) return false;
        return theirs === headingAt(path.join(sourceDir, 'stack', 'skills', name, 'SKILL.md'))
            || Boolean(past.get(name)?.has(skillHeadings.headingHash(theirs))) || (Object.hasOwn(manifest.renamed.skills, name) && droppedHeading(past, theirs));
    };
    const claims = (name: string) => recorded.has(name) || (!dropped.has(name) && stackOwnName(names, 'skills', name)) || stackText(name);
    const foreign = (name: string) => fs.existsSync(path.join(skillsDir, name)) && !claims(name);
    const apart = path.resolve(projectSkills) !== path.resolve(skillsDir);
    const ownFolder = (name: string) => apart && Boolean(fs.lstatSync(path.join(projectSkills, name), { throwIfNoEntry: false })?.isDirectory());
    const at = (dir: string, name: string) => fs.existsSync(path.join(dir, name, 'SKILL.md'));
    return { claims, foreign, own: (name) => foreign(name) || ownFolder(name), holds: (name) => at(skillsDir, name) || (ownFolder(name) && at(projectSkills, name)), recorded: (name) => recorded.has(name) };
}
export const skillTestOf = (ctx: Ctx) => (ctx.skillTest ||= skillTest({ skillsDir: ctx.skillsDir, projectSkills: path.join(ctx.claudeDir, 'skills'), stampFile: ctx.stampFile, manifest: ctx.manifest, sourceDir: ctx.source.dir }));
export const skillClaim = (ctx: Ctx) => skillTestOf(ctx).claims;
export const foreignSkill = (ctx: Ctx, name: string): boolean => skillTestOf(ctx).foreign(name);
const keptEditedLine = (kind: string, file: string): string => `  ${kind} kept: ${file} - edited in the project since the stack copied it, so it is yours - delete it to drop it`;
export const ownSeatLine = {
    copy: (name: string): string => `  !! agent kept: ${name}.md - a project seat of that name the stamp does not record, so it is yours; the stack's ${name} is not installed here - rename or remove yours to take it`,
};
export const foreignLine = (name: string): string => `  !! skill kept: ${name} - a project skill of that name the stamp does not record, so it is yours; the stack's ${name} is not installed here - rename or remove yours, then /alfred-code:configure adds it`;
// The rule twin of the skill claim: a same-named rule file the stamp holds no hash for is the stack's when only the stack
// uses the name (`alfred-` prefix) or it opens with a first line the stack has shipped under that name - the current one,
// or a past one from meta/rule-openings.json: a pre-stamp copy of markdown-docs or devops-conventions opens with one of
// seven or six older sentences, and the current-line test alone kept every such copy as 'yours' (audit 2026-10-20 C23).
const ruleOpening = (file: string): string | null =>
{
    try { return fs.readFileSync(file, 'utf8').replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '').split(/\r?\n/).find((l) => l.trim()) || null; }
    catch { return null; }
};
// Where a rule is read and written: the store, unless only .claude/rules holds it as the user's own file the move left there.
// A marked file there is the stack's native copy, never the library one: the store copy is written from the source.
export const ruleHome = (ctx: Pick<Ctx, 'claudeDir' | 'rulesDir'>, name: string): string =>
{
    const native = path.join(ctx.claudeDir, 'rules', `${name}.md`);
    const inStore = path.join(ctx.rulesDir, `${name}.md`);
    return fs.existsSync(inStore) || !fs.existsSync(native) || nativeRules.hasMarker(readTextOrNull(native)) ? inStore : native;
};
// Only a copy made before any stamp recorded rules can be claimed without a record: a legacy install with no stamp, or a stamp
// with no `library-rules:` line at all (an empty line is a record - no rule was picked then). Under a stamp that records rules, or
// on a fresh install, an unmarked file the stamp does not list is the user's - whatever its name or its first line.
const noRuleRecord = (ctx: Pick<Ctx, 'legacyUnstamped' | 'stampFile'>): boolean => Boolean(ctx.legacyUnstamped)
    || (ctx.stampFile ? !/^library-rules:/m.test(readTextOrNull(ctx.stampFile) || '') : false);
export const ruleClaim = (ctx: Pick<Ctx, 'manifest' | 'source' | 'claudeDir' | 'rulesDir' | 'legacyUnstamped' | 'stampFile'> & { ruleOpenings?: ReturnType<typeof ruleOpenings.pastOpenings> | undefined }) => (name: string): boolean =>
{
    if (nativeRules.hasMarker(readTextOrNull(path.join(ctx.claudeDir, 'rules', `${name}.md`)))) return true;
    if (!noRuleRecord(ctx)) return false;
    if (stackOwnName(stackNames(ctx.manifest), 'rules', name)) return true;
    const past = (ctx.ruleOpenings ||= ruleOpenings.pastOpenings(ctx.source.dir));
    return ruleOpenings.stackOpening(name, readTextOrNull(ruleHome(ctx, name)),
        readTextOrNull(path.join(ctx.source.dir, 'stack', 'rules', `${name}.md`)), past);
};
// A RENAMED rule's old copy the stamp holds no hash for. Under a stamp that records no rule (a 0.2.x or 1.x stamp predates
// library-rules, or a garbled line) it is the stack's when it is byte for byte a text the stack shipped under the old name, or opens with its successor's
// first line: the baseline-* copies each open with their alfred-* heading. Under one that records rules it is the stack's only when the stamp records its
// SUCCESSOR and the copy is, byte for byte, a text the stack shipped under the old name (retired-rules.mts): a 2.2.0 or
// 2.2.1 run kept all seven unjudged and recorded the alfred-* names (audit 2026-10-10 C10, 34,059 chars on every
// message), while a copy an earlier run kept as edited differs from every shipped text and stays. A retired name with no
// successor stays the user's - nothing shipped is left to compare it with.
function renamedRuleClaim(ctx: Ctx, dir: string, name: string, recorded: Record<string, string>): boolean
{
    const renamed = (ctx.manifest.renamed || {}).rules || {};
    const next = renamed[name];
    if (!next) return false;
    const file = path.join(dir, `${name}.md`);
    // A successor renamed since is still this copy's: `baseline-git` maps to `alfred-preferences` now, and a stamp from
    // before 2026-10-21 records `alfred-git`, whose own copy opens with the git heading the preferences rule lacks.
    const heirs = [next, ...Object.keys(renamed).filter((old) => renamed[old] === next && old !== name)];
    // A successor retired since leaves no heir a stamp will record again (`baseline-memory` -> the retired `alfred-memory`,
    // 2026-10-24): the shipped text alone decides.
    const retired = new Set(((ctx.manifest.retired || {}).rules || []).map((f) => f.replace(/\.md$/, '')));
    if (heirs.every((heir) => retired.has(heir))) return shippedText(name, readTextOrNull(file));
    if (Object.keys(recorded).length) return heirs.some((heir) => Object.hasOwn(recorded, heir)) && shippedText(name, readTextOrNull(file));
    if (shippedText(name, readTextOrNull(file))) return true;
    const ours = ruleOpening(path.join(ctx.source.dir, 'stack', 'rules', `${next}.md`));
    return Boolean(ours) && ruleOpening(file) === ours;
}

// C17 / B seam: what a copy-route copy holds - the shipped text, with a seat's `alfred-code:<skill>` preloads bare on the
// FULL copy route, since no core plugin serves that spelling there (null on every plugin route), and a skill's SKILL.md
// approval stamp path written back as `${CLAUDE_PROJECT_DIR}` on every route (library.renderSkillFile).
export function copyRender(ctx: Pick<Ctx, 'routes'>, kind: 'skill'): (text: string, rel?: string | undefined) => string;
export function copyRender(ctx: Pick<Ctx, 'routes'>, kind: string): ((text: string) => string) | null;
export function copyRender(ctx: Pick<Ctx, 'routes'>, kind: string): ((text: string, rel?: string | undefined) => string) | ((text: string) => string) | null
{
    if (kind === 'skill') return (text: string, rel?: string | undefined) => library.renderSkillFile(rel ?? '', text);
    if (kind !== 'agent' || corePluginOn(ctx.routes)) return null;
    return (text: string) => copy.respellPreloads(text, CORE);
}
