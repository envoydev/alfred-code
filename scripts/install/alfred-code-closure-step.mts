// The closure of an --installed-only read-back: the linked picks, the parent's set, the --drop lines, then the closure over what
// is left.
import path from 'node:path';
import * as selection from './selection.mts';
import * as plugins from './plugins-command.mts';
import type * as settings from './settings.mts';
import { deriveState, homeOf, stackSeat } from '../derive-state-command.mts';
import { placement } from '../plugin-placement.mts';
import * as stampLayer from './stamp-command.mts';
import * as workspace from './workspace.mts';
import * as links from './links.mts';
import { readJson } from './json-file.mts';
import { envOf, hookDisabled } from '../../stack/hooks/hook-prelude.mts';
import { computeClosure } from '../stack-select-command.mts';
import { KEEP_EXISTING_LINE } from '../default-selection/constants.mts';
import type { DroppedByDropOptions, Effective, Home, PickLists } from './alfred-code-types.mts';
import { close, lineOfLink, log, unseen } from './alfred-code-steps.mts';
import type { InstallerContext } from './alfred-code-context.mts';

type DroppedListing = Parameters<typeof selection.droppedEntries>[0]['listing'];

/** Closes the read-back `back` of this install into the picks the run installs; `backView` is the settings view it was read with. */
export function dropAndClosure(ctx: InstallerContext, stackListing: Effective, lastPicked: PickLists | null, backView: settings.Settings, back: selection.ReadBack): void
{
    const say = (m: string) => log(ctx, m);
    if (ctx.keptByDefault) log(ctx, KEEP_EXISTING_LINE);
    addInherited(ctx, back);
    ctx.leftOut = selection.leftOut({ parked: back.parked, deny: back.deny, seats: [...ctx.manifest.agents, ...ctx.manifest.retired.agents].map((f) => f.replace(/\.md$/, '')).concat(Object.keys((ctx.manifest.renamed || {}).agents || {})) });
    ctx.readBlind = Boolean(back.blind);
    ctx.installedBefore = back.lines;
    followParent(ctx, backView, back);
    const withAdds = selection.addLines(back.lines, ctx.args.add, say);
    const graph = readJson(path.join(ctx.resolved.dir, 'meta', 'stack-graph.json'));
    // The always-on rules and skills are locked: a drop of one would come straight back on the next update.
    const locked = selection.lockedLines(ctx.always);
    for (const l of ctx.args.drop.filter((d) => locked.has(d)))
        log(ctx, `installed-only: --drop ${l} not applied - locked, every install carries it`);
    // A hook copied here that the stored ALFRED_CODE_HOOKS_OFF names whole (readBack, a copy route) is dropped like
    // `--drop 'hook <name>'`: its copy and wiring go, and the off-list keeps the whole name
    // the stored list holds on every copy route. A walk's --add of it is newer.
    const offDrops = back.offCopies.map((n) => `hook ${n}`).filter((l) => !ctx.args.add.includes(l));
    const drops = [...new Set([...ctx.args.drop, ...offDrops])].filter((d) => !locked.has(d));
    // A drop runs BEFORE the closure, so an item something kept still requires comes straight back and is reported.
    const withDrops = selection.dropLines(withAdds, drops, say);
    // A deny row an older install left stands for 'never picked' until this run removes it - a seat an --add
    // REQUIRES is taken with it (the add is the user's newest word); the closure over the kept
    // picks still leaves a denied seat out.
    const addSeats = new Set<string | null>(graph.catalog && ctx.args.add.length ? computeClosure(graph, {
        skills: ctx.args.add.filter((l) => l.startsWith('skill ')).map((l) => l.slice(6)), agents: ctx.args.add.filter((l) => l.startsWith('agent ')).map((l) => l.slice(6)),
        rules: ctx.args.add.filter((l) => l.startsWith('rule ')).map((l) => l.slice(5)), mcps: [], plugins: [],
    }).agents : []);
    const closeDeny = back.deny.filter((d) => !addSeats.has(stackSeat(d)));
    const from = [...back.closeFrom, ...ctx.args.add].filter((l) => !drops.includes(l));
    let closed = close(ctx, back, graph, closeDeny, withDrops, from, say);
    // A layer the closure brought in is carried now, so the locked set joins it in THIS run - adopted only by the
    // next update, one update was not the fixed point.
    // An always seat this run's --drop switched off is not adopted back (its deny lands only now).
    const adopted = selection.adoptAlways({ lines: closed, always: ctx.always, log: say, deny: back.deny, coreOn: plugins.corePluginOn(ctx.routes) && [null, 'plugin'].includes(stampLayer.readSeatsRoute(ctx.stampFile)), foreignSkill: ctx.skillCheck.own })
        .filter((l) => closed.includes(l) || !drops.includes(l));
    if (adopted.length > closed.length)
        closed = close(ctx, back, graph, closeDeny, adopted, [...from, ...adopted.filter((l) => !closed.includes(l))], say);
    ctx.args.dropApplied = drops.filter((l) => !closed.includes(l));
    for (const l of drops.filter((d) => closed.includes(d)))
        log(ctx, `installed-only: --drop ${l} not applied - something kept requires it (named in the required line above)`);
    if (ctx.args.dropApplied.length)
        ctx.dropEntries = droppedByDrop({ kept: close(ctx, back, graph, closeDeny, withAdds, [...back.closeFrom, ...ctx.args.add], () => {}), closed, stackListing, sourceDir: ctx.resolved.dir, drop: ctx.args.dropApplied, routes: ctx.routes, market: ctx.market, log: say });
    ctx.stampPicks = new Set(closed.filter((l) => back.closeFrom.includes(l) || ctx.args.add.includes(l) || !withDrops.includes(l)));
    // A blind read keeps every pick the last stamp recorded and this run cannot see, verbatim
    // with its home, so the next update with a readable listing still carries it across.
    if (back.blind && lastPicked)
    {
        const picks = ctx.stampPicks;
        const applied = ctx.args.dropApplied;
        ctx.carriedPicks = { skills: lastPicked.skills.filter(unseen(ctx, picks, applied, 'skill')), agents: lastPicked.agents.filter(unseen(ctx, picks, applied, 'agent')) };
    }
    ctx.picked = selection.parseSelection(closed.join('\n'));
    ctx.answered = back.answered;
}

// Adds what a project holds through its links and its parent to the read-back.
function addInherited(ctx: InstallerContext, back: selection.ReadBack): void
{
    // A joined child's linked items are installed as its links record lists them; a project with no chain (an
    // unlisted child) keeps what it linked from one as its own picks.
    for (const e of ctx.child ? ctx.recorded : ctx.wsPrep.on ? links.inherited(ctx.projectRoot, ctx.recorded) : [])
        for (const k of (ctx.child ? (ctx.child.linked as Record<string, boolean | undefined>)[e.path.split('/')[0] ?? ''] : (ctx.homes[e.path.split('/')[0] ?? ''] as Home).store) ? (['lines', 'closeFrom'] as const) : []) if (!back[k].includes(lineOfLink(ctx, e))) back[k].push(lineOfLink(ctx, e));
    // A joined child's inherited rules are sent by the loader from above, so each is installed here with no copy.
    const ignored = new Set((ctx.wsPrep.ignores || []).map((i) => `${i.category} ${i.name}`));
    for (const l of ctx.child ? ctx.child.parentLines.filter((x) => x.startsWith('rule ') && !ignored.has(x)) : [])
        for (const k of (['lines', 'closeFrom'] as const)) if (!back[k].includes(l)) back[k].push(l);
}

// A joined child follows its parent: what the parent holds minus what this project ignores, plus its own picks.
function followParent(ctx: InstallerContext, backView: settings.Settings, back: selection.ReadBack): void
{
    const parentLines = ctx.wsPrep.parentLines;
    if (!parentLines) return;
    if (back.blind) { log(ctx, "  !! workspace: this project's plugin listing could not be read - nothing inherited is added or dropped this run"); return; }
    if (!ctx.args.printPlan)
        ctx.wsPrep.ignores = workspace.recordWord({ projectRoot: ctx.projectRoot, dataRoot: ctx.wsPrep.fileRoot, parentLines, ignores: ctx.wsPrep.ignores, drops: ctx.userDrops, adds: ctx.userAdds, log: (m: string) => log(ctx, m) });
    const own = ctx.wsPrep.ownPrior ?? back.lines.filter((l) => !parentLines.includes(l));
    const d = workspace.delta({ effective: workspace.effectiveLists({ parentLines, ignores: ctx.wsPrep.ignores, own }), installed: back.lines });
    // A whole hook this project's own ALFRED_CODE_HOOKS_OFF names (typed by hand - a walk's
    // drop writes an `ignore` line) stays off: the parent's set no longer adds it back, so the off-list keeps it.
    // A walk's --add of the hook is the user's newer word and turns it on.
    // With no install record on the hooks copy route with the core on, and an off-list in settings.local.json,
    // `backView` has the protective guards taken out of that off-list (`offListReset`; else it is `readView`),
    // so a guard the merge turns back on is not filtered out of the parent's add.
    const offHere = { ALFRED_CODE_HOOKS_OFF: String(envOf(backView.env || {}, 'HOOKS_OFF') ?? '') };
    d.add = d.add.filter((l) =>
    {
        if (!l.startsWith('hook ') || ctx.userAdds.includes(l) || !hookDisabled(l.slice(5), offHere)) return true;
        log(ctx, `  workspace: hook ${l.slice(5)} stays off here - this project's ALFRED_CODE_HOOKS_OFF names it`);
        return false;
    });
    for (const l of d.add) if (!ctx.args.add.includes(l)) ctx.args.add.push(l);
    for (const l of d.drop) if (!ctx.args.drop.includes(l) && !ctx.userAdds.includes(l)) ctx.args.drop.push(l);
    log(ctx, `  workspace: from ${ctx.wsPrep.parent!.rel} - ${d.add.length} added, ${d.drop.length} dropped`);
}

// What a --drop did to the plugin set: the entries it took out (disabled later, dependents first),
// and every dropped skill an entry the project still needs goes on carrying: reported, since no
// setting can unload a plugin skill.
function droppedByDrop({ kept, closed, stackListing, sourceDir, drop, routes, market, log: say }: DroppedByDropOptions): ReturnType<typeof selection.droppedEntries>
{
    const place = placement();
    // Only the entries a PLUGIN route put there: on the skills copy route no stack entry carries this
    // project's items - another install's are not ours.
    const ours = (name: string) => Boolean(place.plugins[name]) && routes.skills;
    const setOf = (lines: string[]) => deriveState({ selectionText: lines.join('\n'), sourceDir }).plugins.map((p) => p.split('@')[0] ?? '').filter(ours);
    const deps = Object.fromEntries(Object.entries(place.plugins).map(([name, p]) => [name, p.dependencies || []]));
    const after = deriveState({ selectionText: closed.join('\n'), sourceDir });
    for (const line of drop)
    {
        const [category, name = ''] = line.split(' ');
        if (routes.skills && category === 'skill' && after.skills.carried.includes(name))
            say(`installed-only: skill ${name} stays loaded - ${homeOf(place, 'skills', name)} carries it and a kept item needs that entry`);
    }
    return selection.droppedEntries({ before: setOf(kept), after: setOf(closed), listing: stackListing as unknown as DroppedListing, deps, marketplace: market });
}
