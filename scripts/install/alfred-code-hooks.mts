// The installer command's hook, rule and forge steps: what installHooksAndRules copies, wires and prunes, and the forge CLI.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import * as selection from './selection.mts';
import * as copy from './copy.mts';
import * as settings from './settings.mts';
import { deriveState, writable } from '../derive-state-command.mts';
import * as seeds from './seeds.mts';
import { seatsLine, countSeatFiles } from './seats-line.mts';
import * as stampLayer from './stamp-command.mts';
import type { HooksOffInputs } from './hooks-off-types.mts';
import * as library from './library.mts';
import * as nativeRules from './native-rules.mts';
import { CANARY_RULE, LOG as NATIVE_LOG, ruleRel } from './native-rules-constants.mts';
import { AGENTS_MINE_REMOVE, passDiffers, unsavedFlag } from './agents-mine.mts';
import * as variables from './variables.mts';
import * as workspace from './workspace.mts';
import { AGENTS_DEFAULT_SOURCE, DOUBT_LINE, GIT_TIMEOUT_MS, LOCAL_SCOPE, LOG as CURSOR_LOG, MODE as CURSOR_MODE, REPORT_KIND as CURSOR_KIND, TRACKED_STAMP } from './cursor-rules/constants.mts';
import { cursorTracked, regularCopies, trackedAnswer } from './cursor-rules/disk.mts';
import { heldRules, syncCursorRules } from './cursor-rules/effects.mts';
import { ask, ownExcludes, syncExcludes } from './cursor-rules/exclude.mts';
import * as childKeep from './child-keep.mts';
import * as links from './links.mts';
import { readJson } from './json-file.mts';
import { hookName } from './manifest.mts';
import { envMigrations } from './env-migrations.mts';
import { envOf, hookDisabled, PROTECTIVE } from '../../stack/hooks/hook-prelude.mts';
import type { ForgeCtx, Ctx, ManagedRows } from './alfred-code-types.mts';
import { DOCS_ROOT_MARK, DOCS_ROOT_RULE } from './copy-constants.mts';
import { HOOK_MODULES, HOOK_ENGINES, ROOTED_RULES, SHIPPED_DENY, memoryDenyShipped, browserDenyShipped, SECRET_DENY, RETIRED_DENY } from './alfred-code-lists.mts';
import { pruneCopies, retiredKeep, copyRender, ruleHome, ruleClaim, skillTestOf } from './alfred-code-copy.mts';
import { copyLibraryOf, childAway, pruneAway } from './alfred-code-copy-2.mts';
import { retiredApprovals, serversRetireDue } from './alfred-code-mcps.mts';
import { HOOKS_OFF_KEY } from '../../stack/hooks/layout-variables-constants.mts';
import { relPosix } from '../core/paths.mts';

const require = createRequire(import.meta.url);

// --forge-cli (init's forge ask, answered 'Install'): the CLI the origin's forge needs (forge-session-command.mts cliPlan). Homebrew
// installs it on macOS - az then gains its devops extension, which its repos and pipelines groups live in; anywhere else,
// or with no Homebrew, the run names what to install by hand. Without the flag nothing is installed.
export function forgeCliStep(ctx: ForgeCtx): void
{
    if (!ctx.args.forgeCli) return;
    let plan;
    try
    {
        // Loaded here, on the flag alone: importing forge-session-command.mts loads the forge engine.
        const fsn = (require('../../stack/hooks/forge-session-command.mts') as typeof import('../../stack/hooks/forge-session-command.mts'));
        plan = fsn.cliPlan(fsn.profile(ctx.projectRoot, { ...ctx.env, CLAUDE_PROJECT_DIR: ctx.projectRoot }), { platform: ctx.rt.platform || process.platform, hasBrew: Boolean(ctx.rt.which('brew', { env: ctx.env })), env: ctx.env });
    }
    catch (err) { ctx.note(`forge CLI: the forge could not be read (${(err as Error).message}) - nothing installed`); return; }
    if (plan.action === 'none') return ctx.log('  forge CLI: none known for this forge - nothing installed');
    if (plan.action === 'present') return ctx.log(`  forge CLI: ${plan.cli} already on PATH`);
    if (plan.action === 'manual') return ctx.note(`forge CLI: ${plan.how}`);
    try
    {
        ctx.rt.execCommand('brew', ['install', plan.formula], { cwd: ctx.projectRoot, env: ctx.env, stdio: 'ignore' });
        const [command, ...commandArgs] = plan.after ?? [];
        if (command !== undefined) ctx.rt.execCommand(command, commandArgs, { cwd: ctx.projectRoot, env: ctx.env, stdio: 'ignore' });
        ctx.log(`  forge CLI: ${plan.cli} installed (brew install ${plan.formula}${plan.after ? `, then ${plan.after.join(' ')}` : ''})`);
    }
    catch (err) { ctx.note(`forge CLI: brew install ${plan.formula} failed (${String((err as Error).message).split('\n')[0]}) - ${plan.how}`); }
}

// The paths of `rels` git says it ignores, in one call. Exit 1 is none of them; any other failure is none too, so nothing is written.
function ignoredPaths(projectRoot: string, rels: string[], rt: Ctx['rt']): Set<string>
{
    if (!rels.length) return new Set();
    const answer = ask(rt, projectRoot, ['-c', 'core.fsmonitor=false', 'check-ignore', '--', ...rels], { timeout: GIT_TIMEOUT_MS, env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' } });
    return new Set(answer.ok ? answer.out.split(/\r?\n/).filter(Boolean) : []);
}

// Layered native rules: each rule this project picks is also a marked file in `.claude/rules`, which Claude Code loads itself.
// The store stays the source (the stamp's hashes are of it). Skipped on a plan run and on a run whose store was not made.
function writeNativeRules(ctx: Ctx): void
{
    if (ctx.args.printPlan || ctx.args.action === 'uninstall') return;
    const bare = (f: string) => f.replace(/\.md$/, '');
    const { view } = workspace.readWorkspace(ctx.projectRoot, { dataRoot: ctx.dataInfo.root });
    const heldHere = new Set([...ctx.lists.rules.map(bare), ...(ctx.held ? ctx.held.rules : [])]);
    // A developer's own value may serve what the team's does not: it then writes only where git ignores, and removes no tracked copy.
    // Where nothing is served, a copy git tracks, or cannot speak for, stays in every project. Over a broken settings.local.json
    // nothing is removed at all, and the team's read writes as it would.
    const serve = ctx.agentsServed.claude;
    const differ = passDiffers(ctx).claude;
    const tracked = !serve || differ ? cursorTracked(ctx.projectRoot, ctx.rt, ctx.args.scope, true) : undefined;
    const ignored = differ && serve && ctx.agentsDoubt !== 'local' ? ignoredPaths(ctx.projectRoot, [...new Set([...Object.keys(ctx.library.rules), ...heldHere])].map(ruleRel), ctx.rt) : null;
    const done = nativeRules.syncNative({ projectRoot: ctx.projectRoot, rulesDir: ctx.rulesDir, child: ctx.child, listedRules: ctx.lists.rules.map(bare),
        heldRules: ctx.held ? childKeep.memberOnlyRules(ctx.held.rules, ctx.held.keptRules) : [], library: ctx.library, shippedRules: ctx.manifest.rules.map(bare), hasChildren: view.children.length > 0,
        generated: [...selection.GENERATED_FILES, CANARY_RULE], serve, tracked, writable: ignored ? (rel) => ignored.has(rel) : undefined, childTracked: ctx.agentsDoubt === 'git' ? tracked : undefined,
        keepAll: ctx.agentsDoubt === 'local', log: ctx.log });
    if (done.skipped.length) ctx.log(NATIVE_LOG.notIgnored(done.skipped.length));
    if (done.stale.length) ctx.log(NATIVE_LOG.notUpdated(done.stale.length));
    // writeNative names a file it keeps; one it never writes (a member's pick at a root, a rule a chain root holds) is named here.
    // Left out of the agents, Claude Code loads no second copy: the unmarked file is the user's only, and the prune already counted it kept.
    const twice = serve ? ctx.heldTwice.filter((n) => heldHere.has(n) && !done.names.includes(n)) : [];
    for (const name of twice) ctx.log(`  !! rule ${name} is held in .claude/rules too: yours is kept and loads first`);
    const outcomes: ['add' | 'update' | 'remove' | 'keep', string[]][] = [['add', done.written], ['update', done.updated], ['remove', done.removed], ['keep', done.kept]];
    for (const [event, list] of outcomes) for (const name of list) ctx.report[event]('rule', name);
    for (const name of twice) ctx.report.keep('rule', name);
    if (done.written.length || done.updated.length || done.removed.length)
        ctx.log(`native rules: .claude/rules - written ${done.written.length}, updated ${done.updated.length}, removed ${done.removed.length}`);
}

// Cursor rule files: where the Agents value served on this machine names cursor, each rule the project holds is also a marked `.mdc` file in
// `.cursor/rules`, which Cursor loads itself. Run after the settings write, since that is where `--agents` is saved. A key never
// saved (`default - both`) skips the pass. The stamp's record, told and created lists are written back whatever changed, and a record
// with every copy gone is `{}`, so the stamp carry never keeps a stale one.
function writeCursorRules(ctx: Ctx, refused: boolean): void
{
    if (ctx.args.printPlan || ctx.args.action === 'uninstall') return;
    const unsaved = unsavedFlag(refused, ctx.agentsMine, ctx.agents.source);
    if (unsaved) return ctx.log(CURSOR_LOG.notSaved(unsaved));
    // Unknown, not absent: no file, stamp record, told entry, created folder or exclude pair changes.
    if (ctx.agentsDoubt !== '') return ctx.log(DOUBT_LINE[ctx.agentsDoubt]);
    // A key never saved is no pick and no un-pick: the pass is skipped, the stamp's record and the told entries are carried as they are.
    // The removal of a value the developer held is an un-pick even so: the files that value wrote go with it, and only theirs.
    const unnamed = ctx.agentsServed.source === AGENTS_DEFAULT_SOURCE;
    if (unnamed && !(ctx.agentsMine === AGENTS_MINE_REMOVE && ctx.agentsOwnHeld)) return;
    const picked = !unnamed && ctx.agentsServed.cursor;
    const differ = unnamed || passDiffers(ctx).cursor;
    // What a developer's own value writes is recorded in the stamp; a stamp git may track takes no such record, so nothing is written.
    if (differ && variables.heldByGit(path.join(ctx.claudeDir, 'alfred-code.stamp'))) return ctx.log(picked ? TRACKED_STAMP.written : TRACKED_STAMP.removed);
    // A workspace root writes only its own rules: one a member alone picked is in the root's store, but its text stays with the session
    // start. Left out of the held list, a copy an earlier run wrote and recorded goes as a rule no longer held (the native pass's cut).
    const memberOnly = new Set(ctx.held ? childKeep.memberOnlyRules(ctx.held.rules, ctx.held.keptRules) : []);
    const all = heldRules(ctx.projectRoot, ctx.env);
    const own = all?.filter((rule) => !memberOnly.has(rule.name)) ?? null;
    const done = syncCursorRules({ projectRoot: ctx.projectRoot, mode: picked ? CURSOR_MODE.picked : CURSOR_MODE.unpicked, rules: own,
        memberOnly: all?.filter((rule) => memberOnly.has(rule.name)) ?? [],
        record: ctx.cursorRules ?? stampLayer.readCursorRules(ctx.stampFile), told: ctx.agentRecord.toldTracked, created: ctx.agentRecord.createdDirs,
        tracked: trackedAnswer(ctx.projectRoot, ctx.rt, ctx.args.scope, differ || !picked), log: ctx.log });
    ctx.cursorRules = done.record;
    ctx.agentRecord = { ...ctx.agentRecord, toldTracked: done.told.sort(), createdDirs: done.created.sort() };
    const exclude = { projectRoot: ctx.projectRoot, rt: ctx.rt, log: ctx.log };
    // A developer's own copies are excluded at every scope: they are on this machine only. A copy a removal leaves keeps its pair.
    const excluded = ownExcludes(exclude) ?? [];
    const want = [...new Set([...(differ || ctx.args.scope === LOCAL_SCOPE ? Object.keys(done.record) : []), ...(picked ? [] : excluded)])];
    if (want.length || excluded.length)
    {
        // A path that could not be looked at leaves the exclude lines as they are: the files may still be there.
        const copies = regularCopies(ctx.projectRoot, want);
        if (copies !== null) syncExcludes({ ...exclude, want: copies });
    }
    const outcomes: ['add' | 'update' | 'remove' | 'keep', string[]][] = [['add', done.written], ['update', done.updated], ['remove', done.removed], ['keep', done.kept]];
    for (const [event, list] of outcomes) for (const name of list) ctx.report[event](CURSOR_KIND, name);
    if (done.written.length || done.updated.length || done.removed.length) ctx.log(CURSOR_LOG.summary(done.written.length, done.updated.length, done.removed.length));
}

// A rule the last run held for a member or a keep that nothing holds now: its store copy goes, unless edited since the stack wrote
// it. Judged only from what `membersHeld` read under the store lock - a run the lock refused saw a partial view, and a copy a child
// added after the lock was released is no leftover.
function pruneHeldRules(ctx: Ctx): void
{
    const { was } = ctx.held || {};
    if (!was) return;
    const gone = childKeep.goneRuleNames(was.lines, ctx.held.lines, ctx.lists.rules.map((f) => f.replace(/\.md$/, '')));
    pruneCopies(ctx, ctx.rulesDir, gone.map((n) => `${n}.md`), 'rule', 'no member below picks it now', { keep: (f) =>
    {
        const recorded = was.rules[f.replace(/\.md$/, '')];
        if (recorded === undefined) return 'it has no recorded hash, so it stays';
        return recorded !== library.hashItem(path.join(ctx.rulesDir, f)) && 'edited since the stack wrote it, so it is yours';
    } });
}

export function installHooksAndRules(ctx: Ctx): void
{
    // NM1 (fix round 3): on the PLUGIN route the prune below deletes the copies, so the route line is
    // patched on the existing stamp FIRST - a run dying after the prune never leaves a stale 'copy'
    // over an emptied folder. N4: the copy route never marks here - 'copy' before a single copy has
    // landed reads back as the user's None; it marks once the copies are in (N7, below).
    // m9: and only when a stack hook copy is there to prune - with none (a copy-route None) the prune
    // destroys no evidence, and an early 'plugin' would read that None back as every hook on. The locked hooks are
    // copied on every selection, so their copies are no evidence either.
    const catalogHooks = [...new Set(ctx.manifest.catalogs.hooks.map((e) => e.split('::')[0] ?? ''))];
    const picksOnDisk = catalogHooks.filter((f) => !selection.LOCKED_HOOKS.includes(f.replace(/\.js$/, '')));
    if (ctx.routes.hooks && picksOnDisk.some((f) => fs.existsSync(path.join(ctx.claudeDir, 'hooks', f))))
        stampLayer.markHooksRoute(stampLayer.stampPath({ projectRoot: ctx.projectRoot }), 'plugin');
    // On the plugin route a copied hook is dead weight once unwired, so its file goes too; what a
    // release retired goes on either route, file and wiring together.
    pruneCopies(ctx, path.join(ctx.claudeDir, 'hooks'), ctx.manifest.retired.hooks, 'hook', 'retired upstream', { keepTrackedOwn: true, keep: retiredKeep(ctx, 'hook', path.join(ctx.claudeDir, 'hooks')) });
    if (ctx.routes.hooks) pruneCopies(ctx, path.join(ctx.claudeDir, 'hooks'), catalogHooks.concat(HOOK_MODULES), 'hook', 'now carried by a plugin');

    // On the plugin route only HOOK_ENGINES is copied; the hooks themselves ride their plugin.
    const hookFiles = ctx.routes.hooks
        ? HOOK_ENGINES
        : [...new Set(ctx.lists.hooks.map((e) => e.split('::')[0] ?? ''))].concat(HOOK_ENGINES, HOOK_MODULES);
    copy.installFromSource({
        sourceDir: ctx.source.dir, subdir: path.join('stack', 'hooks'), label: 'hook',
        destDir: path.join(ctx.claudeDir, 'hooks'), files: hookFiles, exec: true, render: copyRender(ctx, 'hook'), log: ctx.log, note: ctx.note,
    });
    // The copies are CommonJS; a `"type": "module"` project would load them as ESM (copy.commonJsScope).
    copy.commonJsScope({ dir: path.join(ctx.claudeDir, 'hooks'), stackFiles: catalogHooks.concat(HOOK_ENGINES, HOOK_MODULES), log: ctx.log, note: ctx.note });
    // N7: a copy error throws, so here every hook copy has landed - the copies are the record now, and
    // the line says so before the settings write below, which keeps the whole hook names the stored list holds on every copy route. A
    // 'plugin' line over stack copies then only ever means a copy run that died part way (m8).
    if (!ctx.routes.hooks) stampLayer.markHooksRoute(stampLayer.stampPath({ projectRoot: ctx.projectRoot }), 'copy');
    // No plugin ever carries a rule, so every rule is a LIBRARY copy on every route - the hash lands
    // in the stamp beside the skills and agents one. `ctx.library` may already carry skills/agents
    // from the plugin route above; on the copy route this is its first write.
    ctx.library = ctx.library || { skills: {}, agents: {} };
    // The docs-root rule is compared and written with its root already substituted, so an update
    // that changes nothing about it neither rewrites it nor says it did (Task 8a concern 7).
    const docsRoot = ctx.docsRoot || copy.resolveDocsRoot(ctx.projectRoot, ctx.args.scope);
    const render = Object.fromEntries(ROOTED_RULES.map((name) => [`rules/${name}`, (text: string) => text.split(DOCS_ROOT_MARK).join(docsRoot)]));
    // A joined child copies no rule a member above holds; the two rendered ones stay its own while its docs root differs (4c).
    const copyRule = (n: string, dir: string) => copyLibraryOf({ sourceDir: ctx.source.dir, rulesDir: dir, rules: [n], render, claims: () => true, note: ctx.note });
    const own = !ctx.child || !ctx.child.top || copy.stampedDocsRoot(ctx.child.top) !== docsRoot ? ROOTED_RULES : [];
    const named = [...new Set([...ctx.lists.rules.map((f) => f.replace(/\.md$/, '')), ...(ctx.held ? ctx.held.rules : [])])];
    const away = { rules: childAway(ctx, 'rules', named.filter((n) => !own.includes(n)), copyRule) };
    const ruleNames = named.filter((n) => !away.rules.has(n));
    const rulesLibrary = copyLibraryOf({
        sourceDir: ctx.source.dir, rulesDir: ctx.rulesDir, ruleAt: (n) => ruleHome(ctx, n),
        rules: ruleNames,
        render,
        stamped: stampLayer.readLibrary(ctx.stampFile), claims: (kind, name) => kind !== 'rules' || ruleClaim(ctx)(name), log: ctx.log, note: ctx.note,
    });
    ctx.library.rules = rulesLibrary.rules;
    pruneAway(ctx, away);
    pruneHeldRules(ctx);
    // W3: a project every stamped folder above is cut from (the workspace ignores it) seeds its own - with the switch on.
    const above = workspace.stampedAncestors(ctx.projectRoot, { env: ctx.env });
    const cut = Boolean(ctx.workspace && ctx.workspace.on) && above.length === (above.cut as unknown[]).length;
    ctx.canary = seeds.seedCanary({ projectRoot: ctx.projectRoot, sourceDir: ctx.source.dir, ...(ctx.ledger?.files?.['rules/alfred-rules.md'] === undefined ? {} : { priorHash: ctx.ledger.files['rules/alfred-rules.md'] }),
        log: ctx.log, on: ctx.rulesDir === links.storeOf(ctx.projectRoot, 'rules') && (!above.length || cut) });
    // After the new copies landed: a throw before this point leaves the old rules loading, never none.
    // An old install's retired copies sit in .claude/rules whether or not this run moved the rest (workspace stage 4c).
    for (const dir of new Set([ctx.rulesDir, path.join(ctx.claudeDir, 'rules')]))
        pruneCopies(ctx, dir, ctx.manifest.retired.rules, 'rule', 'retired upstream', { keepTrackedOwn: true, keep: retiredKeep(ctx, 'rule', dir) });
    // A copy this run did not write may still hold the placeholder: stampDocsRoot substitutes it IN
    // PLACE, after copyLibrary already hashed it - re-hash the one file it touches, or `drift` fires
    // on every check from here on.
    copy.stampDocsRoot(ctx.projectRoot, { scope: ctx.args.scope, value: docsRoot, log: ctx.log, note: ctx.note });
    if (Object.hasOwn(ctx.library.rules, DOCS_ROOT_RULE))
        ctx.library.rules[DOCS_ROOT_RULE] = library.hashItem(copy.ruleAt(ctx.projectRoot, DOCS_ROOT_RULE));
    writeNativeRules(ctx);

    const catalog = readJson(path.join(ctx.source.dir, 'meta', 'environment.json')).env || [];
    const migrations = envMigrations(readJson(path.join(ctx.source.dir, 'meta', 'migrations.json')));
    const wired = ctx.routes.hooks ? [] : ctx.lists.hooks;
    // ONE derivation decides what this project does NOT take (Phase 8): the hooks named off and the
    // seats denied. It runs whenever the run holds a selection: one a walk answered, or the one
    // --installed-only read back from this very state (`selection.readBack`), which writes it back
    // as it was - and only for the surfaces the read found evidence of (`writable`). No selection
    // at all (a bare install) writes no off-state, with one exception: on the hooks copy route with
    // the core on, ALFRED_CODE_HOOKS_OFF is the complement of what the run wires and is written EVERY
    // run - a bare install wires every hook, so it writes an empty list over whatever was stored.
    const state = ctx.picked ? deriveState({ selectionText: [...ctx.picked].join('\n'), sourceDir: ctx.source.dir }) : null;
    const wiredNames = ctx.routes.hooks ? null : [...new Set(ctx.lists.hooks.map(hookName))];
    const shippedHooks = [...new Set(ctx.manifest.catalogs.hooks.map(hookName))];
    const written0 = writable(state, { routes: ctx.routes, answered: ctx.answered, wired: wiredNames, shipped: shippedHooks });
    // W5: on a copy route a hook the user named whole in ALFRED_CODE_HOOKS_OFF is dropped from this run's wiring, and the
    // whole name the stored list holds stays in the list - the full copy route has no derived name for it, so the write left the key empty.
    // With no install record a protective guard typed in settings.local.json is not kept off (the merge logs it back on); one typed in settings.json stays the user's.
    const noRecord = written0.besideCore && ctx.ledger === null;
    const typedIn = (h: string): ReturnType<typeof settings.readBackSettings>[] => [...(noRecord && PROTECTIVE.has(h) ? [] : [settings.readBackSettings(ctx.claudeDir, 'local')]), settings.readBackSettings(ctx.claudeDir, 'project')];
    const typedOff = wiredNames ? shippedHooks.filter((h) => !wiredNames.includes(h) && typedIn(h)
        .some((view) => hookDisabled(h, { ALFRED_CODE_HOOKS_OFF: String(envOf(view.env || {}, 'HOOKS_OFF') ?? '') }))) : [];
    const hooksOff = [...new Set([...(written0.hooksOff || []), ...typedOff])];
    const hooksAnswered = written0.hooksAnswered;
    // No seat is denied: every seat is a copy. The rows an older install wrote for a seat this release ships, retired or renamed go.
    const seatNames = [...new Set([...ctx.manifest.agents.map((f) => f.replace(/\.md$/, '')), ...ctx.manifest.retired.agents.map((f) => f.replace(/\.md$/, '')),
        ...Object.keys((ctx.manifest.renamed && ctx.manifest.renamed.agents) || {})])];
    // Mode v2 stage 2: at every scope the stack's settings rows are this machine's - settings.local.json, never the shared
    // settings.json. The rows an older install ledgered there move first, so every read of it below sees it without them.
    const localSettings = path.join(ctx.claudeDir, 'settings.local.json');
    const hadLocal = fs.existsSync(localSettings);
    ctx.localBad = settings.localUnusable(localSettings);
    if (ctx.localBad) ctx.log(`  !! settings: .claude/settings.local.json is ${ctx.localBad} - no settings row was written or moved this run`);
    const shippedDeny = [...new Set([...SHIPPED_DENY, ...memoryDenyShipped(ctx.source.dir), ...browserDenyShipped(ctx.source.dir)])];
    const carried = ctx.localBad || !ctx.ledger ? {}
        : settings.moveToLocal({ claudeDir: ctx.claudeDir, ledger: ctx.ledger, shippedDeny, log: ctx.log, note: ctx.note });
    const shared = () => settings.readBackSettings(ctx.claudeDir, 'project');
    // O1: on the hooks copy route with the core on the merge keeps what the user typed beside the names this run derives.
    const ledgerRow = (file: string): string | null => ctx.ledger?.env?.[file]?.[HOOKS_OFF_KEY] ?? null;
    const hooksOffInputs: HooksOffInputs | null = !written0.besideCore || !wiredNames ? null : {
        ledger: ctx.ledger === null ? 'missing' : ctx.stampFile ? 'stamp' : 'none',
        rows: { local: ledgerRow('settings.local.json'), beneath: ledgerRow('settings.json') },
        derived: hooksOff, wired: wiredNames, added: ctx.userAdds.filter((line) => line.startsWith('hook ')).map((line) => line.slice(5)),
        walkAnswer: Boolean(ctx.picked && ctx.answered.hooks && !ctx.args.installedOnly && !ctx.defaultPicked),
        renamedHooks: ctx.manifest.renamed.hooks, protective: PROTECTIVE,
    };
    const written: { refused: boolean, managed?: ManagedRows | undefined, variablesMoved?: string[] | undefined } = ctx.localBad ? { refused: true } : settings.writeSettings({
        // R10: the last run's ledger, and the wirings the RELEASE writes (none on the plugin route) - a
        // hook this run did not select keeps its wiring, one the release dropped loses it.
        ledger: { prior: ctx.ledger, releaseHooks: ctx.routes.hooks ? [] : ctx.manifest.catalogs.hooks, shippedDeny },
        file: localSettings, keepOwn: ctx.args.scope !== 'local', carried, routeKey: ctx.routeKeyWrite,
        // The stack's stale wiring, 1.x keys and renamed skillOverrides keys in settings.json are taken out or re-keyed there.
        sharedFile: path.join(ctx.claudeDir, 'settings.json'),
        catalog, migrations, hookSpecs: wired,
        denySpecs: SECRET_DENY, retiredDeny: RETIRED_DENY, seatNames, report: ctx.report,
        // On the copy route a --drop'd hook is unwired like a retired one - the writer keeps a merely
        // unselected hook's entries on purpose, so the drop has to name it.
        retiredHooks: ctx.manifest.retired.hooks.concat(ctx.routes.hooks
            ? catalogHooks
            : (ctx.args.dropApplied || []).filter((l) => l.startsWith('hook ')).map((l) => `${l.slice(5)}.js`)),
        // `--auto-compact on|off`: setup's answer to 'offer a fresh session, or compact and go on?' (settings-env.mts applyEnv 3d).
        autoCompact: ctx.args.autoCompact ? { value: ctx.args.autoCompact === 'on' ? '1' : '0' } : null,
        // `--memory default|custom`: init's and configure's answer to 'which memory?' (settings-env.mts applyEnv 3e).
        memory: ctx.args.memory ? { value: ctx.args.memory } : null,
        // `--agents <list>`: which agents alfred serves (settings-env.mts applyEnv 3f).
        agents: ctx.args.agents ? { value: ctx.args.agents } : null,
        // `--agents-mine`: one developer's own value, and whether git tracks the team's file (settings-env.mts 3g).
        agentsMine: ctx.agentsMine, agentsTeam: ctx.agentsTeam,
        heldUnread: Boolean(ctx.heldUnread),
        docsVersioning: {
            value: ctx.args.docsVersioning || ctx.docsVersioningCarry || ctx.docsReseed || '',
            why: ctx.args.docsVersioning ? '--docs-versioning' : ctx.docsVersioningCarry ? 'the old root was kept out of git'
                : ctx.docsReseed ? `the local scope's own seed, reseeded for ${ctx.args.scope} scope` : '',
            ...(ctx.versioning.advice && !ctx.heldUnread ? { seed: ctx.versioning.advice.value } : {}),
            firm: Boolean(ctx.versioning.advice && ctx.versioning.advice.firm),
            chain: ctx.versioning.linked ? ctx.versioning.chain : undefined,
            noRepo: Boolean(ctx.versioning.advice && ctx.versioning.advice.noRepo),
        },
        docsPath: ctx.docsPath,
        // No server is trusted: every name the stack ever registered leaves enabledMcpjsonServers - except one kept as the
        // user's own under that name, which keeps its approval (A-M3).
        mcpOff: retiredApprovals(ctx),
        dropEmptyApprovals: serversRetireDue(ctx),
        hooksOff, hooksAnswered, hooksOffInputs,
        // N6: settings.json still applies beneath the local file, so what it holds is no gap for a seed to fill - a local
        // default would hide it. A variables.json this run may not write applies over settings.json all the same (D4 step 3).
        inheritedEnv: { ...(shared().env || {}), ...(ctx.variablesHeld || {}) },
        // C3: at local scope an old skillOverrides key in settings.json is set under its new name here.
        inheritedOverrides: ctx.args.scope === 'local' ? shared().skillOverrides : null,
        // the git preferences' no-attribution entry, enforced by the setting; settings.json's own value stays.
        attribution: { inherited: shared().attribution },
        // R6: isolated seats branch from this HEAD; settings.json's own value stays.
        worktreeBase: { inherited: shared().worktree },
        // The skill listing budget (skill-budget.mts): settings.json's own value and the account's stay.
        skillBudget: { inherited: shared(), account: readJson(path.join(ctx.configDir, 'settings.json')) },
        // The per-model auto-compact window (fresh-session-window.mts compactWindowSeeds), in this project's own file at every scope, never
        // the account's. settings.json is the sibling it never hides; the account file's own window outranks no project file,
        // so a model it names is left to it.
        compactWindows: {
            models: readJson(path.join(ctx.source.dir, 'stack', 'hooks', 'model-windows.json')).models || {},
            inherited: shared(),
            account: readJson(path.join(ctx.configDir, 'settings.json')),
        },
        renamed: ctx.manifest.renamed,
        // A renamed skill's key follows what the prunes left: none for the project's own skill, and a kept one keeps it.
        // `had`: loop-quality stood before this run, so its key is the person's: nothing carries an old loop's value to it again.
        onDisk: { own: skillTestOf(ctx).own, stays: skillTestOf(ctx).holds, had: (name: string) => name === 'loop-quality' && skillTestOf(ctx).recorded(name) },
        // Where the stack's variables live (variablesStep), and what a joined child seeds and drops (workspace-env.mts envPlan).
        variablesFile: ctx.variablesFile, childEnv: ctx.childEnv,
        log: ctx.log, note: ctx.note,
    });
    writeCursorRules(ctx, Boolean(written.refused));
    if (!written.refused)
    {
        // The seats this run left in the agents folder (the store, linked, on the plugin routes), counted by real path.
        const copiedSeats = [...new Set([...ctx.lists.agents, ...(ctx.held ? ctx.held.agents : []).map((n) => `${n}.md`)])]
            .filter((file) => fs.existsSync(links.agentDir(ctx.agentsDir, file)));
        const seatNames = fs.readdirSync(path.join(ctx.source.dir, 'stack', 'agents')).filter((f) => f.endsWith('.md')).map((f) => f.slice(0, -3));
        const { picked, earlier } = countSeatFiles({ agentsDir: ctx.agentsDir, seatNames, pickedFiles: copiedSeats });
        ctx.log(seatsLine({ viaPlugin: ctx.routes.skills, picked, earlier }));
    }
    ctx.managedSettings = written.managed || null;
    ctx.variablesMoved = (written.variablesMoved || []).length;
    // C8: Claude Code keeps settings.local.json out of commits only when IT creates the file
    // (code.claude.com/docs/en/settings) - one this run created, and git does not ignore, is named. F7: it
    // is the user's to act on (a machine path would be committed), so it carries the `!!` marker the 1.x
    // update body's grep and every `warn:` pass read.
    if (!hadLocal && fs.existsSync(localSettings)) warnUnignoredLocal(ctx.projectRoot, localSettings, ctx);
}

// C8's line, for a settings.local.json this run created that git does not ignore - the settings pass, the workspace
// excludes (which hold this machine's absolute paths) and the refresh of a project below (`root` that project's) all
// call it, each only for a file it made.
export function warnUnignoredLocal(root: string, file: string, { rt, log }: Pick<Ctx, 'rt' | 'log'>): void
{
    if (rt.spawnCommand('git', ['check-ignore', '-q', '--', path.relative(root, file)], { cwd: root, stdio: 'ignore' }).status === 1)
        log(`  !! settings.local.json: created for this machine's own values - git does not ignore it here; add ${relPosix(root, file)} to .gitignore`);
}
