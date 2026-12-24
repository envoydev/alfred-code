// The --installed-only read-back: the disk, the hooks and the always-on baseline.
import fs from 'node:fs';
import path from 'node:path';
import { readInstalled, stampCarried, splitPick, stackSeat } from '../derive-state-command.mts';
import { hookDisabled, envOf } from '../../stack/hooks/hook-prelude.mts';
import { BRAND, rowOn } from './brand.mts';
import { corePluginOn, rowsOn } from './plugins-command.mts';
import type { RouteFlags as Routes, IsOn, Logger } from './plugins-command.mts';
import { stackNames } from './manifest.mts';
import type { Dirent, StackNames, PluginRow, Settings, Manifest, Picked, ReadBack } from './selection-types.mts';
import { RULE_EXCLUDE, HOOK_EXCLUDE } from './selection-constants.mts';
import { nameOfPlugin, nameOfFile, LOCKED_HOOKS } from './selection-lines.mts';
import { renameLines, renameDeny } from './selection-renames.mts';

const listDir = (dir: string, test: (entry: Dirent) => boolean): string[] =>
{
    try { return fs.readdirSync(dir, { withFileTypes: true }).filter(test).map((d) => d.name); }
    catch { return []; }
};

// What the TARGET carries, read off disk. Generated project-owned files and the engine modules are
// excluded. No MCP server is read: the stack ships none (2.10.1), so every registration is the user's.
// `shippedHooks` (R56): the stack's hook names - `.claude/hooks/` is the user's folder too, and a file
// of their own there is no hook item; null (no catalog to go by) reads every non-engine file.
// `known` (manifest.mts stackNames): the same for skills, seats and rules - only a name the stack ever
// shipped (the catalog, a renamed item's old name, a retired one) is an item, so a project's own skill is
// neither a pick nor install evidence; null reads every folder.
// `foreignSkill(name)` (M3): a folder under a catalog skill name that is the project's own, never a pick.
// `keptUnpicked(kind, name)`: a copy a drop kept (edited since its record, or a project's own seat) after the stamp's picks left it - never read back as a pick.
export function deriveFromDisk({ claudeDir, skillsDir = path.join(claudeDir, 'skills'), agentsDir = path.join(claudeDir, 'agents'), plugins = [], knownPlugins = [], shippedHooks = null, known = null, foreignSkill = () => false, keptUnpicked = () => false }: { claudeDir: string; skillsDir?: string | undefined; agentsDir?: string | undefined; plugins?: string[] | undefined; knownPlugins?: string[] | undefined; shippedHooks?: string[] | null | undefined; known?: StackNames | null | undefined; foreignSkill?: ((name: string) => boolean) | undefined; keptUnpicked?: ((kind: string, name: string) => boolean) | undefined }): string[]
{
    const lines: string[] = [];
    const ours = (kind: 'skills' | 'agents' | 'rules', name: string): boolean => !known || known[kind].has(name);
    for (const name of listDir(skillsDir, (d) => d.isDirectory() || d.isSymbolicLink()))
        if (ours('skills', name) && fs.existsSync(path.join(skillsDir, name, 'SKILL.md')) && !foreignSkill(name) && !keptUnpicked('skill', name)) lines.push(`skill ${name}`);
    // An agent is a folder `<name>/<name>.md` (a link to one too); an older install's flat `<name>.md` still reads, until an update moves it.
    const agentNames = new Set(listDir(agentsDir, (d) => (d.isDirectory() || d.isSymbolicLink()) && fs.existsSync(path.join(agentsDir, d.name, `${d.name}.md`))));
    for (const f of listDir(agentsDir, (d) => (d.isFile() || (d.isSymbolicLink() && fs.existsSync(path.join(agentsDir, d.name)))) && d.name.endsWith('.md'))) agentNames.add(f.replace(/\.md$/, ''));
    for (const name of agentNames)
        if (ours('agents', name) && !keptUnpicked('agent', name)) lines.push(`agent ${name}`);
    const ruleFile = (d: Dirent): boolean => d.isFile() && d.name.endsWith('.md');
    for (const f of new Set([path.join(path.dirname(claudeDir), '.alfred', 'stack'), claudeDir].flatMap((d) => listDir(path.join(d, 'rules'), ruleFile))))
    {
        const name = f.replace(/\.md$/, '');
        if (!RULE_EXCLUDE.test(name) && ours('rules', name)) lines.push(`rule ${name}`);
    }
    for (const f of listDir(path.join(claudeDir, 'hooks'), (d) => d.isFile() && d.name.endsWith('.js')))
    {
        const name = f.replace(/\.js$/, '');
        if (!HOOK_EXCLUDE.test(name) && (!shippedHooks || shippedHooks.includes(name))) lines.push(`hook ${name}`);
    }
    // Plugins are machine-level, so they come from the CLI listing rather than a project directory -
    // without this the fast path filtered PLUGINS to empty and `update` ran on nothing.
    const listedKnown = new Set(knownPlugins.map(nameOfPlugin));
    const seenPlugin = new Set<string>();
    for (const p of plugins)
    {
        const name = nameOfPlugin(p);
        if (listedKnown.has(name) && !seenPlugin.has(name)) { seenPlugin.add(name); lines.push(`plugin ${name}`); }
    }
    // None listed is none picked. No fallback to the manifest's set, even when the CLI could not be
    // read: update INSTALLS an absent plugin, so that fallback put all five on a project whose user
    // had picked none of them.
    return lines;
}

// The FILE layers only. Plugins are machine-level, so they are no evidence that THIS target has an install.
export const hasInstall = (lines: string[]): boolean => lines.some((l) => /^(skill|agent|rule|hook) /.test(l));

// Hooks: adopt every shipped one, except a name the PREVIOUS stamp shipped and disk no longer has.
export function adoptHooks({ lines, catalog = [], shippedBefore = [], skip = [], log = () => {} }: { lines: string[]; catalog?: string[] | undefined; shippedBefore?: string[] | undefined; skip?: string[] | undefined; log?: Logger | undefined }): string[]
{
    // A None adopts nothing either: a hook this release added stays off with the rest.
    if (!lines.some((l) => l.startsWith('hook ')) || lines.includes('hook none')) return lines;
    // `skip`: hooks the stored off-list names whole - never adopted, and no line for them (readBack says why).
    const have = new Set([...lines.filter((l) => l.startsWith('hook ')).map((l) => l.slice(5)), ...skip]);
    const dropped = new Set(shippedBefore);
    const out = [...lines];
    for (const entry of catalog)
    {
        const name = nameOfFile(entry);
        if (have.has(name)) continue;
        if (dropped.has(name)) { log(`installed-only: hook ${name} was dropped from this install - leaving it out`); continue; }
        out.push(`hook ${name}`);
        have.add(name);
        log(`installed-only: adopting hook ${name} - shipped by this release and absent here`);
    }
    return out;
}

// The always-on baseline, with NO drop exception - the set is locked. An install that carries no rule
// line AT ALL stays without one. The always skills are
// adopted into any install that carries skills or rules (2.1.0: no plugin carries them, so a copy is
// the only way an install has them). An always SEAT is adopted only on a stamp whose core carried it (`coreOn`: a
// plugin-route stamp, or one from before 2.1.0) and only when `deny` does not name it - on a library stamp, and on
// the full copy route, absence on disk is its off-state, and adopting there would undo a drop. `label` heads each
// log line: `installed-only` on the update's read-back, `selection` on an install's --selection.
export function adoptAlways({ lines, always = {}, log = () => {}, deny = [], coreOn = false, label = 'installed-only', workspaceRoot = false, foreignSkill = () => false }: { lines: string[]; always?: Record<string, string[] | undefined> | undefined; log?: Logger | undefined; deny?: unknown; coreOn?: boolean | undefined; label?: string | undefined; workspaceRoot?: boolean | undefined; foreignSkill?: ((name: string) => boolean) | undefined }): string[]
{
    const out = [...lines];
    const denied = new Set((Array.isArray(deny) ? deny : []).map(stackSeat).filter(Boolean));
    const adopt = (category: string, name: string) =>
    {
        if (out.includes(`${category} ${name}`)) return;
        out.push(`${category} ${name}`);
        // The project's own skill under that name stays the pick's line, so the install names it as not installed; it is not adopted.
        if (category === 'skill' && foreignSkill(name)) return;
        log(`${label}: adopting ${category} ${name} - always shipped by this release and absent here`);
    };
    // A workspace's top root takes the locked rules with no rule line at all: a member's run can have taken them from it.
    if (workspaceRoot || out.some((l) => l.startsWith('rule '))) for (const name of always.rules || []) adopt('rule', name);
    if (out.some((l) => /^(skill|rule) /.test(l))) for (const name of always.skills || []) adopt('skill', name);
    if (coreOn) for (const name of always.agents || []) if (!denied.has(name)) adopt('agent', name);
    return out;
}

// THE --installed-only READ-BACK, whole. The disk first (the copy routes, the extras, the rules),
// then the state each PLUGIN route writes - on those routes `.claude/` holds only the extras, and a
// disk-only read derived every seat and hook as dropped. The plugin state is read from the ENABLED
// entries of this stack's marketplace only: a parked entry stays parked, and another marketplace's
// `sentry` is not ours. `answered` names the surfaces the read found EVIDENCE of; the
// caller writes nothing back for the others, so a listing that could not be read (no CLI, a failed
// call) switches nothing off instead of switching everything off for good.
// `seatsRoute`: the stamp's `seats-route:` (null on a stamp from before 2.1.0) - what the enabled core
// carried when the last install ran (derive-state readInstalled's `core`); `library` and `copy` stamps
// carried no seat, so their seats are the ones on disk. `ledgerSeats`: the seats
// whose deny the last run's ledger records as the stack's own (`managed-deny`).
export type ReadBackOptions = {
    claudeDir: string;
    skillsDir?: string | undefined;
    agentsDir?: string | undefined;
    foreignSkill?: ((name: string) => boolean) | undefined;
    ownSkill?: ((name: string) => boolean) | undefined;
    keptUnpicked?: ((kind: string, name: string) => boolean) | undefined;
    listing?: PluginRow[] | undefined;
    stackListing?: PluginRow[] | undefined;
    settings?: Settings | null | undefined;
    routes?: Routes | undefined;
    manifest: Manifest;
    sourceDir?: string | undefined;
    stampHooks?: string[] | null | undefined;
    lastHooksRoute?: string | null | undefined;
    stampPicked?: Picked | null | undefined;
    always?: Record<string, string[] | undefined> | undefined;
    marketplace?: string | undefined;
    said?: Set<string> | undefined;
    owed?: Map<string, string> | undefined;
    sharedOnlyDeny?: string[] | undefined;
    inertSeats?: readonly (string | null)[] | undefined;
    scope?: string | undefined;
    isOn?: IsOn | undefined;
    seatsRoute?: string | null | undefined;
    ledgerSeats?: string[] | undefined;
    held?: string[] | undefined;
    workspaceRoot?: boolean | undefined;
    linked?: string[] | undefined;
    log?: Logger | undefined;
};
// A settings block read from a person's file: any object, an array included, as the read-back took it before.
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

export function readBack({ claudeDir, skillsDir, agentsDir, foreignSkill = () => false, ownSkill = foreignSkill, keptUnpicked = () => false, listing = [], stackListing, settings, routes = {}, manifest, sourceDir,
    stampHooks = [], lastHooksRoute = null, stampPicked, always = {}, marketplace = BRAND.marketplace, said = new Set(), owed, sharedOnlyDeny = [], inertSeats = [],
    scope, isOn = () => undefined, seatsRoute = null, ledgerSeats = [], held = [], linked = [], log = () => {}, workspaceRoot = false }: ReadBackOptions): ReadBack
{
    const shipped = [...new Set(manifest.catalogs.hooks.map(nameOfFile))];
    // A copy an older release wrote under a name this one renamed is the renamed item (`renamed` below).
    const renaming = { renamed: manifest.renamed, log, said, ...(owed ? { owed } : {}) };
    // A hook a release renamed (manifest `renamed.hooks`) reads under its new name wherever an older install names it -
    // a copied file (deriveFromDisk below), the stamp's shipped list and an ALFRED_CODE_HOOKS_OFF value - so a hook the
    // user switched off stays off under its new name, and one they kept is no new hook to adopt.
    // A value naming a PART (`<hook>:<part>`, B-m6) is an off-list spelling alone: the settings writer re-spells the stored
    // csv to it, the prelude reads the old name as it, and no hook name here becomes one.
    const hookRenames = Object.fromEntries(Object.entries((manifest.renamed && manifest.renamed.hooks) || {}).filter(([, to]) => !String(to).includes(':')));
    const hookNow = (h: string): string => { const bare = String(h).trim().replace(/\.js$/, ''); return Object.hasOwn(hookRenames, bare) ? (hookRenames[bare] as string) : h; };
    const offNow = (e: Record<string, unknown>) => (e && typeof e === 'object' && envOf(e, 'HOOKS_OFF') != null
        ? { ...e, ALFRED_CODE_HOOKS_OFF: String(envOf(e, 'HOOKS_OFF')).split(',').map((h) => (h.trim() ? hookNow(h) : h)).join(',') } : e);
    stampHooks = [...new Set((stampHooks || []).map(hookNow))];
    let lines = renameLines(deriveFromDisk({ claudeDir, skillsDir, agentsDir, plugins: listing.map((r) => r.name), knownPlugins: manifest.plugins, shippedHooks: shipped.concat(Object.keys(hookRenames)), known: stackNames(manifest), foreignSkill, keptUnpicked }), renaming);
    const none = { lines, closeFrom: [], parked: [], deny: [], offCopies: [], installed: false, answered: { hooks: false, agents: false } };
    const ours = (stackListing || listing).filter((r) => r.marketplace === marketplace);
    // On the plugin routes an install whose every pick an entry carries, with no rule copied, leaves
    // nothing on disk - its own enabled entries are the evidence then. Only this PROJECT's: an account
    // entry is every project's, and would read a project the stack never touched as installed.
    // The core counts as enabled whatever its flag (brand.mts rowOn, S22).
    const ownEntries = ours.some((r) => rowOn(r) && (r.scope === 'project' || r.scope === 'local'));
    // A joined child may hold nothing of its own but the links its stamp lists (4c: no rule copy either).
    if (!hasInstall([...lines, ...linked]) && !ownEntries) return none;

    // What the user PICKED - the disk and the stamp - is what the closure runs over; an item an
    // enabled entry merely carries is not a pick.
    const closeFrom = [...lines];
    const names = ours.filter(rowOn).map((r) => r.name);
    const stored = renameDeny(settings && typeof settings === 'object' ? settings : {}, { ...renaming, sharedOnly: sharedOnlyDeny });
    const env = offNow(isRecord(stored.env) ? stored.env : {});
    // A copied hook the stored off-list names whole is switched off, not picked: the user added it by hand while its copy stayed
    // on disk, and the disk read above takes every copy for a pick. It leaves `lines` and `closeFrom`. On a copy route it is also
    // returned as `offCopies`: the caller applies those as `--drop 'hook <name>'` (copy and wiring go; every copy route keeps the
    // whole name in the off-list, W5). The plugin route keeps no copies, so it
    // returns none. A locked hook is no pick either way and is left as it was.
    const storedOff = { ALFRED_CODE_HOOKS_OFF: String(envOf(env, 'HOOKS_OFF') || '') };
    const namedOff = (l: string): boolean => l.startsWith('hook ') && shipped.includes(l.slice(5)) && !LOCKED_HOOKS.includes(l.slice(5)) && hookDisabled(l.slice(5), storedOff);
    const offHooks = lines.filter(namedOff).map((l) => l.slice(5));
    for (const name of offHooks)
        log(`installed-only: hook ${name} is copied here but ALFRED_CODE_HOOKS_OFF names it - read as switched off`);
    const offCopies = routes.hooks ? [] : offHooks;
    lines = lines.filter((l) => !namedOff(l));
    for (let i = closeFrom.length - 1; i >= 0; i--) if (namedOff(closeFrom[i] as string)) closeFrom.splice(i, 1);
    // On a library stamp a seat is a project copy: an `Agent(alfred-code:<shipped or retired seat>)` row switches nothing off, so it
    // is no deny here - the picks come from the stamp. A local-scope run never writes settings.json, so the rows only it holds
    // stay, and the run says so once.
    const inert = (entry: unknown): boolean => seatsRoute === 'library' && inertSeats.includes(stackSeat(entry));
    const inertShared = sharedOnlyDeny.filter(inert);
    if (inertShared.length && !said.has('inert-shared-seat-rows'))
    {
        said.add('inert-shared-seat-rows');
        log(`installed-only: settings.json still holds ${inertShared.length} seat deny row(s) (${inertShared.map(stackSeat).join(', ')}) that do nothing now - a seat is a project copy; a local-scope run never writes that file, a project-scope update removes them`);
    }
    const deny = (stored.permissions && Array.isArray(stored.permissions.deny) ? stored.permissions.deny : []).filter((entry) => !inert(entry));
    const parked = ours.filter((r) => !rowOn(r)).map((r) => r.name);
    // A switch onto the FULL copy route disables the core (plugins.copyRouteStandDown), and that route
    // reads skills and seats from the disk - where a plugin-route install holds no seat (2.1.0) or, before
    // 2.1.0, none of the core's items, so they were never copied and loaded nowhere after the switch.
    // What the core carried is what the project runs today: read back as the skills route reads it, and
    // copied before the core goes off. The rows the stand-down disables - on at this run's scope by the settings file's word,
    // else the listing's flag (S22, S28).
    const leaving = !corePluginOn(routes)
        && rowsOn({ rows: ours, names: [BRAND.core], market: marketplace, isOn }).some((r) => !scope || r.scope === scope);
    // With the stamp's picks to go by, they gate the seats a 2.1 core carries (readInstalled's
    // `known`); a stamp without picks takes everything (the adoption path below).
    const picks = ours.length && stampPicked
        ? new Set(['skill', 'agent'].flatMap((k) => (stampPicked[`${k}s`] || []).map((e) => `${k} ${splitPick(e).name}`)))
        : null;
    const core = seatsRoute === 'plugin' ? 'current' : seatsRoute === 'copy' || seatsRoute === 'library' ? 'none' : 'former';
    // The same holds for a switch onto the skills copy route with the core still on: the seats the core
    // carried last run (2.1.0 - none of them on disk) are what the project runs, and are copied now.
    const copying = leaving || (!routes.skills && corePluginOn(routes) && seatsRoute === 'plugin');
    const installed = readInstalled({ plugins: names, deny, hooksOff: envOf(env, 'HOOKS_OFF'), routes: copying ? { ...routes, skills: true } : routes, sourceDir, core, picks, managedSeats: ledgerSeats });
    // The walk's None held across a release: every hook the LAST release shipped is switched off, so
    // a hook this one added stays off too rather than arriving on alone.
    const noneBefore = routes.hooks && names.includes(BRAND.core) && stampHooks.length > 0
        && stampHooks.filter((h) => !LOCKED_HOOKS.includes(h)).every((h) => hookDisabled(h, { ALFRED_CODE_HOOKS_OFF: String(envOf(env, 'HOOKS_OFF') || '') }));
    for (const line of noneBefore ? installed.filter((l) => !l.startsWith('hook ')).concat('hook none') : installed)
        if (!lines.includes(line)) lines.push(line);
    // A seat the stamp homes in the core ran on the core, whatever that release's placement: on a real
    // 2.0.x stamp these are always seats read above already, and on a stamp whose `seats-route:` line is
    // missing or garbled they keep the picks from reading as never run.
    if (core === 'former' && routes.skills && stampPicked && names.includes(BRAND.core))
    {
        const denied = new Set(deny.map(stackSeat).filter(Boolean));
        // A stamp is project text: only a seat this release ships is ever read back from it.
        const shippedSeats = new Set((manifest.agents || []).map(nameOfFile));
        const validSeat = (name: string): boolean => shippedSeats.has(name);
        for (const entry of stampPicked.agents || [])
        {
            const { name, home } = splitPick(entry);
            if (home === BRAND.core && validSeat(name) && !denied.has(name) && !lines.includes(`agent ${name}`)) lines.push(`agent ${name}`);
        }
    }
    if (noneBefore && installed.some((l) => l.startsWith('hook ') && l !== 'hook none'))
        log('installed-only: every hook was switched off - the hooks this release added stay off too');
    // Only with a listing to say which entries are enabled and parked - without one the stamp would
    // re-enable them.
    if (ours.length && stampPicked)
        for (const line of stampCarried({ stamp: stampPicked, enabled: names, parked, deny, routes }))
            if (!lines.includes(line)) { lines.push(line); log(`installed-only: keeping ${line} - the last install carried it and this release moved it`); }
    if (stampPicked)
        for (const [kind, line] of [['skills', 'skill'], ['agents', 'agent']] as [string, string][])
            for (const entry of stampPicked[kind] || [])
            {
                const pick = `${line} ${splitPick(entry).name}`;
                if (lines.includes(pick) && !closeFrom.includes(pick)) closeFrom.push(pick);
            }
    // A stamp that never recorded its picks (an older release, the shell twin): the skills and seats
    // the enabled entries carry are the best evidence of what was picked - that release enabled them
    // for its selection. Taken as picks once, so the stamp this run writes records them, instead of an
    // empty line that would leave a moved item nothing to carry it across.
    // What a switch onto the full copy route copies is the disk that route reads its picks from - so
    // it is picked from this run on, or the next run's stamp would differ from this one's.
    if (copying)
        for (const line of installed)
            if (/^(skill|agent) /.test(line) && lines.includes(line) && !closeFrom.includes(line)) closeFrom.push(line);
    if (stampPicked === null && ours.length)
    {
        const adopted = installed.filter((l) => /^(skill|agent) /.test(l) && lines.includes(l) && !closeFrom.includes(l));
        closeFrom.push(...adopted);
        if (adopted.length) log(`installed-only: the stamp predates recorded picks - ${adopted.length} skills and seats the enabled entries carry are recorded as picked`);
    }
    // A stamp from before 2.1.0: what its core carried - the always closure - ran in this project, and
    // from this run on it is copies and allowed seats, which the next run reads back as picks (the disk,
    // and the stamp's picks gating the seats). Recorded as picked NOW, or the next run's stamp would
    // differ from this one's.
    if (core === 'former' && routes.skills && names.includes(BRAND.core))
    {
        const carried = installed.filter((l) => /^(skill|agent) /.test(l) && lines.includes(l) && !closeFrom.includes(l));
        closeFrom.push(...carried);
        log(`installed-only: the stamp predates 2.1.0 - its core is read as the always closure it carried: those skills become copies, and the seats it ran become copies too - no seat is denied${carried.length ? ` (${carried.length} carried items recorded as picked)` : ''}`);
    }

    // On a copy route, no hook on disk read as 'every hook' - the update copied and wired them all
    // back. Two installs leave none there, told apart ONLY by the stamp's `hooks-route:` (ruling R55 -
    // a leftover prelude is no evidence): the copy route ran last, so the user kept NONE; otherwise the
    // plugin route made this install, or the route is unknown (1.x, 2.0.0 before the line), and its
    // ALFRED_CODE_HOOKS_OFF is carried across, read the way that route reads it - nothing stored is
    // every hook, never a None. Only a STACK hook is a hook line at all (R56, deriveFromDisk above):
    // the user's own file there is neither evidence nor a pick.
    const stackHook = (l: string): boolean => l.startsWith('hook ') && shipped.includes(l.slice(5));
    // m8: a stamp that says 'plugin' means the last FINISHED run left no stack hook here - the plugin
    // route prunes every copy - so one on disk now is a switch to the copy route that died part way,
    // never a pick. Its files are set aside and the rule above reads the stored list instead.
    // R94: with no `hooks-route:` line (1.x, 2.0.0 before the line) the last route is inferred from what
    // the copy route leaves behind - the STORED hooks switch set to false (the run's
    // own switch says only where this run goes), or the folder's stack hooks wired as
    // `.claude/hooks/<name>.js`, since a copy route wires what it copies. Either one: the copies were the
    // picks (a pre-11b copy route left the unpicked out). Neither: the plugin route, set aside as above.
    // A folder holding only the user's own files, or a leftover prelude, carries no hook line at all
    // (R56), so under any route it is never read as the picks. `keptNone` below stays on the literal
    // stamp line (R55): an inferred route never makes an empty folder a None.
    const viaOff = String(envOf(env, 'HOOKS_VIA_PLUGIN') || '').trim().toLowerCase() === 'false';
    const wiring = JSON.stringify(stored.hooks && typeof stored.hooks === 'object' ? stored.hooks : {});
    const wiredCopy = lines.some((l) => stackHook(l) && wiring.includes(`/.claude/hooks/${l.slice(5)}.js`));
    const lastRoute = lastHooksRoute || (viaOff || wiredCopy ? 'copy' : 'plugin');
    if (!routes.hooks && lastRoute === 'plugin' && lines.some(stackHook))
    {
        lines = lines.filter((l) => !stackHook(l));
        for (let i = closeFrom.length - 1; i >= 0; i--) if (stackHook(closeFrom[i] as string)) closeFrom.splice(i, 1);
        log(lastHooksRoute ? 'installed-only: the hooks copied here are an unfinished switch to the copy route, not a pick - reading ALFRED_CODE_HOOKS_OFF instead'
            : 'installed-only: the stamp names no hooks route, and nothing stored or wired says the copy route made the hooks copied here - read as the plugin route\'s leftovers, not a pick; reading ALFRED_CODE_HOOKS_OFF instead');
    }
    if (!routes.hooks && !lines.some(stackHook))
    {
        const keptNone = lastHooksRoute === 'copy';
        const off = String(envOf(env, 'HOOKS_OFF') || '');
        const on = keptNone ? [] : off.trim() ? shipped.filter((h) => !hookDisabled(h, { ALFRED_CODE_HOOKS_OFF: off })) : null;
        if (on)
        {
            lines.push(...(on.some((h) => !LOCKED_HOOKS.includes(h)) ? on.map((h) => `hook ${h}`) : ['hook none']));   // locked: no pick
            log(keptNone ? 'installed-only: the copy route kept no hook here - none is copied back'
                : `installed-only: no hook is copied here yet - copying the ${on.length} ALFRED_CODE_HOOKS_OFF does not name`);
        }
    }
    // The seats surface is answered by the core's row - its carriage and the deny list are the seat
    // state - or, when the last run did NOT carry the seats on the core (a stamp from before 2.1.0, a
    // copy route, no stamp at all), by the disk: its seat copies plus the always seats are then every seat
    // the project runs, so a run that is about to load the core (the legacy install it bootstraps, a
    // listing that could not be read) denies the rest in the same run. A 2.1 plugin-route install read
    // blind answers nothing - its seats are on no disk.
    const answered = { hooks: lines.some((l) => l.startsWith('hook ')), agents: names.includes(BRAND.core) || (corePluginOn(routes) && seatsRoute !== 'plugin') };
    // Adoption is for hooks read off DISK. Read from the core that carries them, ALFRED_CODE_HOOKS_OFF
    // is the whole answer already - a hook it does not name is on, a new release's included - and
    // adopting against an older stamp would switch back on the very hooks the user named there.
    if (!(routes.hooks && names.includes(BRAND.core)))
        lines = adoptHooks({ lines, catalog: manifest.catalogs.hooks, shippedBefore: stampHooks, skip: offHooks, log });
    const before = new Set(lines);
    // A library or copy stamp's seats are the disk's word: a seat that is not there was dropped, so no always seat is adopted back.
    lines = adoptAlways({ lines, always, log, deny, coreOn: corePluginOn(routes) && (seatsRoute === 'plugin' || seatsRoute === null), workspaceRoot, foreignSkill: ownSkill });
    for (const line of lines)
        if ((/^(rule|mcp|plugin|hook) /.test(line) || (/^(skill|agent) /.test(line) && !before.has(line))) && !closeFrom.includes(line)) closeFrom.push(line);
    // No stack row at all: the listing could not be read (or nothing of ours is installed), so this
    // run cannot tell a pick the user dropped from one it merely cannot see.
    // Workspace stage 3: what this root holds for its members below (the stamp's member-picks) is never its own pick.
    const own = (l: string): boolean => !held.includes(l);
    return { lines: lines.filter(own), closeFrom: closeFrom.filter(own), parked, deny, offCopies, installed: true, answered, blind: !ours.length };
}
