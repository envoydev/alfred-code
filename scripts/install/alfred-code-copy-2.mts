// The installer command's copy steps: the skills and seats, the members held and the plugin set.
import fs from 'node:fs';
import path from 'node:path';
import { compareVersions } from './source.mts';
import * as plugins from './plugins-command.mts';
import * as copy from './copy.mts';
import { readRetiredPlugins } from '../plugin-placement.mts';
import * as stampLayer from './stamp-command.mts';
import * as library from './library.mts';
import { recordView, recordOf, editedSince } from './records.mts';
import * as workspace from './workspace.mts';
import * as childKeep from './child-keep.mts';
import { takeLock, sleepMs } from './file-lock.mts';
import * as links from './links.mts';
import type { CopyOptions, Ctx, PickLists, Routes, Kind, LibRead, Held, SettleReadArgs, Home } from './alfred-code-types.mts';
import { CORE_DEP_PLUGINS } from './alfred-code-lists.mts';
import { pruneCopies, copyRender, retiredKeep, foreignSkill, keepEdited, unpickedSeatKeep, skipsOwnFlatSeat, projectOwnSeat, skillClaim, foreignLine, flatSeatKept, unrecordedFlatSeat, projectSeat, ownSeatLine } from './alfred-code-copy.mts';
import { listingRead, engineOn, blindStandDown, retiredBack } from './alfred-code-mcps.mts';
import { runSelectionPlugins, releaseVersion } from './alfred-code-ledger.mts';

/** Each call here copies one kind, and the callee reads only the folders of the lists it is given; every call names its `sourceDir`. */
export const copyLibraryOf = (options: CopyOptions) => library.copyLibrary(options);

// The carry invariant, plugin route: a skill or seat the stamp (either line) records, still on disk at another hash and
// not in what this run copied, keeps its recorded hash in the library lines - a kept core seat, a kept unpicked item, a
// retired keep or a copy a switch moved - so no later run, on either route, finds an edited copy without its record.
export function carryRecords(ctx: Ctx): void
{
    if (!ctx.records) return;
    ctx.library = ctx.library || { skills: {}, agents: {}, rules: {} };
    const carried: ['skill' | 'agent', string, (n: string) => string][] = [['skill', ctx.skillsDir, (n: string) => n], ['agent', ctx.agentsDir, (n: string) => path.relative(ctx.agentsDir, links.agentAt(ctx.agentsDir, n))]];
    for (const [kind, dir, fileOf] of carried)
    {
        const held = ctx.library[`${kind}s`];
        for (const name of Object.keys(ctx.records[`${kind}s`]))
            if (!Object.hasOwn(held, name) && editedSince(ctx.records, kind, name, path.join(dir, fileOf(name)))) held[name] = recordOf(ctx.records, kind, name) ?? null;
    }
}

// `flatOwnSeats`: a seat picked over the user's own flat file, which is the seat's definition - it is no pick (absence is off).
export function withoutForeign(picked: PickLists, foreign: Set<string> | undefined, flatOwnSeats: Set<string> | undefined)
{
    const own = (entry: unknown) => String(entry).split('@')[0] ?? '';
    return {
        ...picked,
        skills: foreign && foreign.size ? (picked.skills || []).filter((e) => !foreign.has(own(e))) : picked.skills,
        agents: flatOwnSeats && flatOwnSeats.size ? (picked.agents || []).filter((e) => !flatOwnSeats.has(own(e))) : picked.agents,
    };
}

export function installSkillsAndAgents(ctx: Ctx): void
{
    // What the stack recorded for each copy, read before this run rewrites any: the overwrite lines and the carry rule ask it.
    ctx.records ||= recordView(ctx.stampFile, ctx.ledger);
    const closure = plugins.resolveStackPlugins({
        routes: ctx.routes,
        selection: undefined,
        runSelection: () => runSelectionPlugins(ctx),
        log: ctx.log,
    });
    ctx.routes = closure.routes as Routes;   // the callee returns the routes it was given, or a copy of them
    ctx.stackEntries = closure.entries;
    // Workspace stage 3: a root holds its members' own picks, read and copied under its workspace lock.
    const lock = ctx.workspace && ctx.workspace.on && !ctx.workspace.parent ? workspace.locate(ctx.projectRoot).lock : null;
    let locked = false;
    try { if (lock) { fs.mkdirSync(path.dirname(lock), { recursive: true }); locked = takeLock(lock, { now: Date.now, sleep: sleepMs, retryMs: 500, staleMs: 30000 }); } }
    catch { locked = false; }
    try { ctx.held = membersHeld(ctx, lock ? locked : ctx.workspace && !ctx.workspace.on ? 'off' : null); copyKinds(ctx, closure); }
    finally { if (locked && lock) try { fs.unlinkSync(lock); } catch { /* already gone */ } }
}

// A joined child's names of a linked kind that are not copied here: each its parent holds (linked from the chain), and each
// own pick its top's store took (addToStore). A locked or not-linkable top leaves the pick to today's copy.
export function childAway(ctx: Ctx, kind: string, names: string[], copyOne: (name: string, dir: string) => unknown): Set<string>
{
    const c = ctx.child;
    if (!c || !c.linked[kind]) return new Set();
    const route = ctx.routes.skills ? 'plugin' : 'copy';
    // A rule is sent from above only out of a member's store; one its root still holds natively stays the child's (4c review I2).
    const above = (n: string) => kind !== 'rules' || !c.holders.length || c.holders.some((r) => fs.existsSync(path.join(r, '.alfred', 'stack', 'rules', `${n}.md`)));
    return new Set(names.filter((n) => (c.parentLines.includes(`${kind.slice(0, -1)} ${n}`) ? above(n)
        : c.top && ['added', 'present'].includes(workspace.addToStore({ root: c.top, kind, name: n, copy: (dir) => copyOne(n, dir), route,
            from: ctx.projectRoot, log: ctx.log })))));
}

// The skills and seats in `.claude` that nothing of the stack accounts for - no link record, no stamp record, no copy or pick of this
// run: the user's own, left alone and named in the report as kept.
export function nameUsersItems(ctx: Ctx, linkRecord: ReturnType<typeof links.syncLinks>): void
{
    const bare = (f: string) => f.replace(/\.md$/, '');
    const kindLabels: [Kind, string][] = [['skills', 'skill'], ['agents', 'agent']];
    for (const [kind, label] of kindLabels)
    {
        const stacks = new Set([
            ...linkRecord.filter((e) => e.path.startsWith(`${kind}/`)).map((e) => bare(e.path.slice(kind.length + 1))),
            ...Object.keys((ctx.records || {})[kind] || {}), ...Object.keys((ctx.library || {})[kind] || {}),
            ...ctx.lists[kind].map((e: string) => bare(e.split('|').pop() ?? '')), ...(ctx.held ? ctx.held[kind] : []),
        ]);
        let entries: string[] = [];
        try { entries = fs.readdirSync(path.join(ctx.claudeDir, kind)); } catch { continue; }
        for (const entry of entries.filter((e) => !e.startsWith('.') && !stacks.has(bare(e)))) ctx.report.keep(label, entry);
    }
}

// The child's own copies of what went away: an unchanged one goes, one edited since its record stays as the child's own.
export function pruneAway(ctx: Ctx, away: Record<string, Set<string>>): void
{
    const lib: Partial<LibRead> = stampLayer.readLibrary(ctx.stampFile) || {};
    const rows = (ctx.ledger && ctx.ledger.files) || {};
    const kinds: ['skills' | 'agents' | 'rules', string, (n: string) => string][] = [['skills', ctx.skillsDir, (n: string) => n], ['agents', ctx.agentsDir, (n: string) => `${n}.md`], ['rules', ctx.rulesDir, (n: string) => `${n}.md`]];
    const EDITED_HERE = 'edited here since the stack copied it, so it stays this project\'s own';
    for (const [kind, dir, file] of kinds)
    {
        const going = away[kind];
        if (!going) continue;
        pruneCopies(ctx, dir, [...going].map(file), kind.slice(0, -1), 'linked from above', { keep: (f) =>
        {
            const name = f.replace(/\.md$/, '');
            if (kind !== 'rules')
            {
                const category = kind === 'skills' ? 'skill' : 'agent';
                return recordOf(ctx.records, category, name) === null || (editedSince(ctx.records, category, name, kind === 'agents' ? links.agentAt(dir, f) : path.join(dir, f)) && EDITED_HERE);
            }
            const was = (lib.rules || {})[name] || rows[`${kind}/${f}`];
            return !was || (library.hashItem(path.join(dir, f)) !== was && EDITED_HERE);
        } });
    }
}

// The items the joined members below picked themselves that this root's own selection does not name (`locked` null: no
// root here). A kind git sees holds none (ruling 8).
function membersHeld(ctx: Ctx, locked: boolean | 'off' | null): Held
{
    const held: Held = { skills: [], agents: [], rules: [], lines: [], keepOnly: [], keptRules: [], rewrite: [], was: null };
    if (locked === null) return held;
    const priorOnly = (ctx.stampFile && stampLayer.readKeptOnly(ctx.stampFile)) || [];
    let lines = (ctx.stampFile && stampLayer.readMemberPicks(ctx.stampFile)) || [];
    // What the last run held and recorded, read here under the lock: a rule store copy is pruned from this view and no later one.
    if (locked === true) held.was = { lines: [...lines], rules: { ...((stampLayer.readLibrary(ctx.stampFile) || {}).rules || {}) } };
    if (locked === false) ctx.log('  !! workspace: the store is locked - member picks are read at the next run');
    else if (locked === true)
    {
        const got = workspace.memberPicks(ctx.projectRoot, { seatsRoute: ctx.routes.skills ? 'library' : 'copy' });
        for (const n of got.notes) ctx.log(`  ${n}`);
        lines = got.lines;
    }
    // What a root keeps for a set-aside child is read from the records whether the store lock is taken or not (a record read
    // needs no lock). A workspace switched off ('off') reads nothing: the last run's keep stays as it was.
    const settled = childKeep.settleLines({ locked, lines, priorOnly, readArgs: { projectRoot: ctx.projectRoot, dataRoot: ctx.dataInfo.root, env: ctx.env, log: (l) => ctx.log(`  ${l}`),
        ownLines: workspace.listLines(ctx.lists), priorOwn: ctx.installedBefore, renamed: ctx.manifest.renamed as unknown as SettleReadArgs['renamed'], retired: ctx.manifest.retired } });
    for (const n of settled.notes) ctx.log(`  ${n}`);
    held.rewrite = settled.rewrite;
    const { keptStore, memberOwn } = settled;
    lines = [...new Set([...settled.lines, ...keptStore])];
    const bare = (f: string) => f.replace(/\.md$/, '');
    const own = new Set([...ctx.lists.skills.map((e) => `skill ${e.split('|').pop()}`), ...ctx.lists.agents.map((a) => `agent ${bare(a)}`),
        ...ctx.lists.rules.map((r) => `rule ${bare(r)}`)]);
    const { catalogs, agents, rules } = ctx.manifest;
    const shipped: Record<string, string[]> = { skill: catalogs.skills.map((e) => e.split('|').pop() ?? ''), agent: agents.map(bare), rule: rules.map(bare) };
    const heldByKind: Record<string, string[] | undefined> = { skills: held.skills, agents: held.agents, rules: held.rules };
    for (const l of lines.filter((x) => !own.has(x)))
    {
        const [cat = '', name = ''] = l.split(' ');
        // An unknown category still throws here, as the untyped lookups did.
        if (!(shipped[cat] as string[]).includes(name)) continue;
        if (cat === 'rule' || (ctx.homes[`${cat}s`] as Home).store) (heldByKind[`${cat}s`] as string[]).push(name);
        else { ctx.log(`  member pick ${cat}s/${name} not held: .claude/${cat}s is not ignored here`); continue; }
        held.lines.push(l);
    }
    held.keepOnly = childKeep.keepOnlyLines(held.lines, keptStore, memberOwn);
    held.keptRules = childKeep.keptStoreRuleNames(keptStore);
    if (held.lines.length) ctx.log(`  kept for members below: ${held.lines.map((l) => l.split(' ')[1]).join(', ')}`);
    return held;
}

// The three quality loops became the parts of one command, and before 2.5.0 its name was the code loop alone. An install that still holds one
// of them, or that older copy, hears the change of meaning from the run that puts the one loop there. A run that finds the loop in place says
// nothing, so it is said once also where an old copy stays (tracked in git, or edited). Beside the project's own loop-quality the stack's
// loop is not installed, which that skill's `kept` line says, so the new command's meaning is not named.
// The disk is read before the prunes, and the line is written after them: an old code loop that stayed still answers its
// own command, so `/loop-quality code` is not called its heir.
function loopPartsLine(ctx: Ctx): () => void
{
    const silent = (): void => {};
    if (foreignSkill(ctx, 'loop-quality')) return silent;
    const now = path.join(ctx.skillsDir, 'loop-quality', 'SKILL.md');
    const there = fs.existsSync(now);
    const older = there && recordOf(ctx.records, 'skill', 'loop-quality') !== null && !fs.readFileSync(now, 'utf8').includes('quality-run.js');
    if (there && !older) return silent;
    const olds = Object.entries(ctx.manifest.renamed.skills || {}).filter(([, to]) => to === 'loop-quality').map(([old]) => old);
    if (!older && !olds.some((old) => fs.existsSync(path.join(ctx.skillsDir, old)))) return silent;
    return () =>
    {
        const heir = fs.existsSync(path.join(ctx.skillsDir, 'loop-code-quality', 'SKILL.md')) ? '' : '; /loop-quality code is the old /loop-code-quality';   // legacy
        ctx.log(`  loop-quality: /loop-quality with no type now runs architecture, code and tests${heir}`);
    };
}

function copyKinds(ctx: Ctx, closure: ReturnType<typeof plugins.resolveStackPlugins>): void
{
    // On the plugin route every skill and every seat travels by copy into the store, linked from `.claude` (the core
    // carries neither). What a release retired goes on either route.
    const agentsDir = ctx.agentsDir;
    closure.extraSkills = [...new Set([...(closure.extraSkills || []), ...ctx.held.skills])];
    closure.extraAgents = [...new Set([...(closure.extraAgents || []), ...ctx.held.agents])];
    const plugin = ctx.routes.skills;
    const skillAt = (n: string, dir: string) => (plugin ? copyLibraryOf({ sourceDir: ctx.source.dir, skillsDir: dir, agentsDir: dir, skills: [n], agents: [], stamped: null, claims: () => true, log: () => {}, note: ctx.note })
        : copy.syncTree({ src: path.join(ctx.source.dir, 'stack', 'skills', n), dest: path.join(dir, n), render: copyRender(ctx, 'skill') }));
    const agentAt = (n: string, dir: string) => (plugin ? copyLibraryOf({ sourceDir: ctx.source.dir, skillsDir: dir, agentsDir: dir, skills: [], agents: [n], stamped: null, claims: () => true, log: () => {}, note: ctx.note })
        : copy.installFromSource({ sourceDir: ctx.source.dir, subdir: path.join('stack', 'agents'), label: 'agent', destDir: dir, files: [`${n}.md`], folder: true, render: copyRender(ctx, 'agent'), log: () => {}, note: ctx.note }));
    const away = { skills: childAway(ctx, 'skills', plugin ? closure.extraSkills : ctx.lists.skills.map((e) => e.split('|').pop() ?? ''), skillAt), agents: childAway(ctx, 'agents', plugin ? closure.extraAgents : ctx.lists.agents.map((a) => a.replace(/\.md$/, '')), agentAt) };
    const skillNames = [...new Set([...ctx.lists.skills.map((e) => e.split('|').pop() ?? ''), ...ctx.held.skills])].filter((n) => !away.skills.has(n));
    const sayLoopParts = loopPartsLine(ctx);
    pruneCopies(ctx, ctx.skillsDir, ctx.manifest.retired.skills, 'skill', 'retired upstream', { keepTracked: true, keep: retiredKeep(ctx, 'skill', ctx.skillsDir) });
    pruneCopies(ctx, agentsDir, ctx.manifest.retired.agents, 'agent', 'retired upstream', { keepTracked: true, keep: retiredKeep(ctx, 'agent', agentsDir) });
    sayLoopParts();
    if (ctx.routes.skills)
    {
        // Every skill and every seat is a library copy on this route: a library item this run did not pick is
        // switched off, and its absence is how. A seat file the project wrote under a stack seat's name, one no stamp
        // line records, is the project's own and stays - named once (`keepEdited`, `ownSeatKeep`).
        // The record of a copy is read from either stamp line, so a copy a copy-route run recorded counts as recorded here too.
        const stamped = { ...stampLayer.readLibrary(ctx.stampFile), skills: ctx.records.skills, agents: ctx.records.agents };
        const unpicked = (names: string[], picked: string[]) => names.filter((n: string) => !picked.includes(n));
        const skills = unpicked(ctx.manifest.skills.map((e) => e.split('|').pop() ?? ''), closure.extraSkills);
        const agents = unpicked(ctx.manifest.agents.map((f) => f.replace(/\.md$/, '')), closure.extraAgents);
        const keepSkill = (n: string) => foreignSkill(ctx, n) || keepEdited(ctx, 'skill', ctx.skillsDir)(n);
        pruneCopies(ctx, ctx.skillsDir, skills, 'skill', 'library item not picked', { keep: keepSkill });
        pruneCopies(ctx, agentsDir, agents.map((n: string) => `${n}.md`), 'agent', 'library item not picked', { keep: unpickedSeatKeep(ctx, agentsDir) });
        ctx.library = copyLibraryOf({
            sourceDir: ctx.source.dir, skillsDir: ctx.skillsDir, agentsDir,
            skills: closure.extraSkills.filter((n) => !away.skills.has(n)), agents: closure.extraAgents.filter((n) => !away.agents.has(n) && !skipsOwnFlatSeat(ctx, n) && !projectOwnSeat(ctx, n)),
            stamped, claims: (kind, name) => kind !== 'skills' || skillClaim(ctx)(name), log: ctx.log, note: ctx.note, report: ctx.report,
        });
        for (const n of ctx.library.foreign) ctx.foreignSkills.add(n);
        pruneAway(ctx, away);
        return;
    }
    pruneAway(ctx, away);

    // C17: each copy is written as the text it holds on this route (copyRender) and only when that
    // differs, so a re-run over unchanged skills and seats rewrites nothing.
    fs.mkdirSync(ctx.skillsDir, { recursive: true });
    const copiedSkills: string[] = [];
    for (const name of skillNames)
    {
        const src = path.join(ctx.source.dir, 'stack', 'skills', name);
        if (!fs.existsSync(src)) { ctx.note(`skill '${name}' not found in the stack source`); continue; }
        if (foreignSkill(ctx, name)) { ctx.log(foreignLine(name)); ctx.report.keep('skill', name); ctx.foreignSkills.add(name); continue; }
        copiedSkills.push(name);
        logOverwrite(ctx, 'skill', name, path.join(ctx.skillsDir, name));
        const existed = Boolean(fs.lstatSync(path.join(ctx.skillsDir, name), { throwIfNoEntry: false }));
        if (copy.syncTree({ src, dest: path.join(ctx.skillsDir, name), render: copyRender(ctx, 'skill') }))
        {
            (existed ? ctx.report.update : ctx.report.add)('skill', name);
            ctx.log(`skill [${ctx.args.scope}]: ${name}`);
        }
        else ctx.log(`  skill current: ${name}`);
    }

    const pickedSeats = [...new Set([...ctx.lists.agents, ...ctx.held.agents.map((n) => `${n}.md`)])].filter((f) => !away.agents.has(f.replace(/\.md$/, '')));
    // A seat file the project wrote under a core seat's name is its own: kept, named, and never recorded.
    const seatFiles = pickedSeats.filter((f) =>
    {
        const name = f.replace(/\.md$/, '');
        // a flat file of an older install beside no folder is one the project edited (the stack's own moved, migrateFlatAgents): kept, and no folder is written beside it
        if (flatSeatKept(ctx, name)) return false;
        if (unrecordedFlatSeat(ctx, name)) { (ctx.flatOwnSeats ||= new Set()).add(name); return false; }
        if (!projectSeat(ctx, f)) return true;
        ctx.log(ownSeatLine.copy(name));
        ctx.report.keep('agent', name);
        ctx.foreignSeats.add(name);
        return false;
    });
    const hadSeat = new Set(seatFiles.filter((f) => fs.lstatSync(links.agentAt(agentsDir, f), { throwIfNoEntry: false })));
    for (const f of seatFiles.filter((name) => fs.existsSync(path.join(ctx.source.dir, 'stack', 'agents', name)))) logOverwrite(ctx, 'agent', f.replace(/\.md$/, ''), links.agentAt(agentsDir, f));
    const seatRun = copy.installFromSource({
        sourceDir: ctx.source.dir, subdir: path.join('stack', 'agents'), label: 'agent',
        destDir: agentsDir, files: seatFiles, folder: true, render: copyRender(ctx, 'agent'), log: ctx.log, note: ctx.note,
    });
    for (const f of seatRun.copied) (hadSeat.has(f) ? ctx.report.update : ctx.report.add)('agent', f);
    // The ledger rows this run wrote itself: managedFiles carries the recorded hash of any other copy the project edited.
    ctx.rewrittenRows = new Set([...copiedSkills.map((n) => `skills/${n}`), ...seatFiles.filter((f) => !seatRun.missing.includes(f)).map((f) => `agents/${f}`)]);
    // A member-only item the last run held and no member picks now goes, unless edited since its ledger row.
    const was = (ctx.stampFile && stampLayer.readMemberPicks(ctx.stampFile)) || [];
    const memberKinds: ['skill' | 'agent', string, (n: string) => string][] = [['skill', ctx.skillsDir, (n: string) => n], ['agent', agentsDir, (n: string) => `${n}.md`]];
    for (const [cat, dir, file] of memberKinds)
    {
        const gone = was.filter((l) => l.startsWith(`${cat} `) && !ctx.held.lines.includes(l)).map((l) => file(l.slice(cat.length + 1)))
            .filter((f) => !(cat === 'skill' ? skillNames : ctx.lists.agents).includes(f));
        pruneCopies(ctx, dir, gone, cat, 'no member below picks it now', { keep: (f) => (editedSince(ctx.records, cat, f.replace(/\.md$/, ''), cat === 'agent' ? links.agentAt(dir, f) : path.join(dir, f)) ? 'edited since the stack wrote it, so it is yours' : false) });
    }
}

// The copy route refreshes a picked copy whatever the project did to it; a copy the record says was edited is named first.
function logOverwrite(ctx: Ctx, kind: 'skill' | 'agent', name: string, file: string): void
{
    if (editedSince(ctx.records, kind, name, file)) ctx.log(`  overwriting a hand-edited copy: ${kind} ${name}`);
}

export function installPlugins(ctx: Ctx): void
{
    if (!ctx.hasClaude) { if (!ctx.claudeBroken) ctx.note('the claude CLI is not on PATH - the plugin layer was skipped'); return; }
    // One row per name@marketplace: the set mixes official picks with stack entries, and the official
    // catalog ships names the stack uses too.
    const readRaw = () => ctx.rt.capture('claude', ['plugin', 'list', '--json'], { cwd: ctx.projectRoot, env: ctx.cliEnv });
    const readListing = () => plugins.parsePluginList(readRaw(), ctx.projectRoot, { byMarketplace: true });
    ctx.readPlugins = readListing;   // secretsRecord's read-back after the install branch, which reads none (M9)
    const raw = readRaw();
    const listing = plugins.parsePluginList(raw, ctx.projectRoot, { byMarketplace: true });
    const rows = plugins.parsePluginList(raw, ctx.projectRoot, { everyScope: true });
    const blind = !listingRead(raw);
    // The full copy route copies the core's hooks and seats into the project, so the core's own row goes off (R107) -
    // which rows are on is the settings file's word at each scope before the listing's (S22, S28). M4 (R132): a listing
    // that could not be read is no list of rows - one loud line names what could not be switched off.
    const isOn = engineOn(ctx);
    const copyRoute = !plugins.corePluginOn(ctx.routes);
    const stand = { rows, market: ctx.market, scope: ctx.cliScope, isOn, cli: ctx.cli, log: ctx.log, note: ctx.note };
    if (blind && copyRoute) ctx.note(blindStandDown(ctx));
    const standDown = () => { if (copyRoute && !blind) ctx.standDown.now = plugins.copyRouteStandDown(stand); };
    let set = plugins.pluginSet({
        routes: ctx.routes, thirdParty: ctx.lists.plugins,
        stackEntries: ctx.stackEntries || [], coreDeps: CORE_DEP_PLUGINS, market: ctx.market,
    });
    const marketplaces = plugins.extraMarketplaces(ctx.manifest.rows.plugins, set);
    // 2.2.0: each optional item at the scope the user chose for it (`--scope-of`); a required one follows the run.
    const scopes = ctx.args.scopeOf || {};
    // C12: an install moved off local scope takes its plugin rows along - installed at the new scope, the
    // local row uninstalled. What moved is installed this run (`fresh`); the listing reads each at its
    // new scope from here on.
    // The callee reads no `isOn`; the run's own object keeps passing it.
    const moveLocal = { plugins: set, rows, scope: ctx.cliScope, scopes, isOn, cli: ctx.cli, log: ctx.log, note: ctx.note };
    const relocated = ctx.leavingLocal && !blind
        ? plugins.moveLocalRows(moveLocal)
        : { moved: [], dropped: [] };
    for (const row of listing)
        if ([...relocated.moved, ...relocated.dropped].includes(`${row.name}@${row.marketplace}`)) row.scope = ctx.cliScope;
    // ... and the local rows that went are no scope the update pass refreshes.
    for (let i = rows.length - 1; i >= 0; i--)
        if (rows[i]?.scope === 'local' && relocated.dropped.includes(`${rows[i]?.name}@${rows[i]?.marketplace}`)) rows.splice(i, 1);
    // An optional item the user gave another scope than the one it is installed at moves there first, so the passes
    // below find it where it now lives. A listing that could not be read moves nothing.
    const moveScopedOptions = { plugins: set, rows, scope: ctx.cliScope, scopes, isOn, cli: ctx.cli, log: ctx.log, note: ctx.note };
    const rescoped = !blind
        ? plugins.moveScoped(moveScopedOptions)
        : [];
    for (const row of listing)
    {
        const hit = rescoped.find((m) => m.spec === `${row.name}@${row.marketplace}`);
        if (hit) row.scope = hit.scope;
    }
    // A-I4: said once, after the plugin pass on either action. Marked `!!`, like every line a user acts on.
    const hudLine = () =>
    {
        // init sets the status line for Claude Code alone, so a Cursor-only run has nothing to point it at
        if (ctx.agents.claude && plugins.hudStatusLineMissing({ plugins: set, listing, settingsFiles: [path.join(ctx.configDir, 'settings.json'), ...['settings.json', 'settings.local.json'].map((f) => path.join(ctx.projectRoot, '.claude', f))] }))
            ctx.log('  !! claude-hud has no status line yet - run /alfred-code:init to set it up');
    };
    // The plugins a release cut (meta/retired-plugins.json) go the same way, each by its full spec and
    // with its add-back line - 2.0.0's five MCP entries and 2.10.1's server plugins among them.
    const retiredRows = readRetiredPlugins(ctx.source.dir);
    // A retired third-party pick goes on the first update past its retirement only (plugins.retirementDue):
    // after it, a row under that spec is the user's own, put back with the add-back line.
    const lastVersion = stampLayer.readVersion(ctx.stampFile);
    const retired = [...new Set([...ctx.manifest.retired.plugins, ...retiredRows.map((r) => r.name)])]
        .filter((name): name is string => typeof name === 'string')
        .filter((name) => plugins.retirementDue({ name, rows: retiredRows, lastVersion, compare: compareVersions }));
    const fresh = [...relocated.moved, ...rescoped.map((m) => m.spec)];
    // The switch back (R116, M9): what the full copy route switched off comes back on - the record only.
    const back = copyRoute ? { restored: [], owed: null }
        : plugins.restoreStoodDown({ record: ctx.standDown.prior, plugins: set, isOn, cli: ctx.cli, log: ctx.log, note: ctx.note });
    ctx.standDown.owed = back.owed;
    // A stack row already at this snapshot's release is not updated again (plugins.atRelease): the source step
    // updated every stack entry before the snapshot was read (audit 2026-10-11, session 5e550052).
    const release = { market: ctx.market, version: releaseVersion(ctx.source.dir) };
    if (ctx.args.action === 'update')
    {
        plugins.prunedRetired({ rows, retired, retiredRows, market: ctx.market, scope: ctx.cliScope, cli: ctx.cli, backTo: (name, at, line) => retiredBack(ctx, name, at, line), log: ctx.log, note: ctx.note });
        plugins.dropStaleRetired({ rows, blind, retiredRows, market: ctx.market, claudeDir: ctx.claudeDir, log: ctx.log, note: ctx.note });
        standDown();
        plugins.updatePlugins({
            plugins: set, scope: ctx.cliScope, scopes, marketplaces, before: listing, rows, fresh, restored: back.restored, refreshed: ctx.refreshed, release, isOn, cli: ctx.cli, log: ctx.log, note: ctx.note,
            after: () => (ctx.pluginsAfter = readListing()),
        });
        hudLine();
        // PL-04 of the 2026-11-03 plugins audit: a plugin the pass left under its safe floor (the manifest row's `floor` -
        // an offline refresh, a managed row) is said, `!!`, with its advisories and the update that moves it.
        for (const line of plugins.floorLines({ rows: ctx.pluginsAfter || [], floors: plugins.pluginFloors(ctx.source.dir) }))
            ctx.log(`  ${line}`);
        for (const row of ctx.dropEntries || [])
        {
            const spec = `${row.name}@${row.marketplace}`;
            // A drop switches the entry off where this run reaches it: at its own scope when that is the run's, and
            // over a BROADER row (user under a project run, project or user under a local one) as an override at the
            // run's scope - this project alone, every other project keeping it (plugins.overrideScope). A narrower
            // row outranks anything this run writes, and a managed one is the admin's: said, not done.
            const at = row.scope ? plugins.overrideScope(row.scope, ctx.cliScope) : ctx.cliScope;
            if (!at)
            {
                ctx.log(plugins.isManaged(row.scope) ? `  ${plugins.leftAt(spec, row.scope)} - not switched off`
                    : `  ${spec} is enabled at ${row.scope} scope, narrower than this run's ${ctx.cliScope} - it outranks anything written here; if nothing else needs it: claude plugin disable ${spec} --scope ${row.scope}`);
                continue;
            }
            if (isOn(spec, at) === false) continue;
            const here = at !== row.scope ? ` - this ${at === 'local' ? 'checkout' : 'project'} only, the ${row.scope}-scope install stays on ${row.scope === 'user' ? 'for every other project' : 'for everyone else'}` : '';
            if (ctx.cli(['plugin', 'disable', spec, '--scope', at], { quiet: true, expect: 'reported' })) ctx.log(`plugin disabled [${at}]: ${spec} (nothing kept needs it after --drop${here})`);
            else ctx.note(`plugin disable failed: ${spec} - disable it by hand: claude plugin disable ${spec} --scope ${at}`);
        }
        return;
    }
    standDown();
    plugins.installPlugins({
        plugins: set, scope: ctx.cliScope, scopes, marketplaces, before: listing, rows, fresh, refreshed: ctx.refreshed, release, isOn, cli: ctx.cli, log: ctx.log, note: ctx.note,
    });
    hudLine();
}
