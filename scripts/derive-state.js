#!/usr/bin/env node
// @ts-check
'use strict';
// THE ONE DERIVATION - what a selection means for a project, decided once.
//
//   node scripts/derive-state.js --selection <file> [--source <dir>] [--marketplace <name>] [--root <project>] [--scope <scope>]
//   node scripts/derive-state.js --floor --plugins <enabled entries, csv> [--skills-dir <.claude/skills>] [--agents-dir <.claude/agents>] [--settings <file>]...
//
// Before this script, four readers answered the same question in their own words: the three guided
// walks described what the install would write, and the seed computed it again in code. That is how
// a route change reaches three of them and not the fourth. Every one of them now runs this and
// REPORTS its output, so a disagreement is a diff of one JSON object rather than an argument
// between two prose paragraphs.
//
// It owns no engine of its own. The closure is `stack-select.js`, the placement is
// `selection-plugins.js`, and this script is the third thing they never covered: what the project
// carries that it did NOT pick, and what can be switched off about it.
//
// Three rules, one per surface, each measured:
//
//   - AGENTS have a real lever. Spike S3: `permissions.deny: ["Agent(<plugin>:<name>)"]` drops the
//     seat from the listing and its description from the bill, -434 tokens for one seat. From 2.1.0
//     every seat rides the core, so every seat the selection did not pick is denied - a seat whose
//     preloaded skills were not copied never reaches a dispatch. The scoped identifier is the measured
//     address; the docs give the general form as `Agent(AgentName)` ('Agent (subagents)',
//     code.claude.com/docs/en/permissions), which is the spelling for a project-local seat. It is
//     written only for a seat an ENABLED plugin carries: a seat in a plugin this project never enabled
//     is not loaded at all, so denying it is noise now and a trap later - the day that plugin is
//     enabled, the stale entry silently drops a seat the user just asked for.
//   - SKILLS are copies. From 2.1.0 no plugin carries a skill, so every picked skill is copied into
//     the project, and a copy is droppable: deleted by a drop, or switched per project through
//     `skillOverrides`. (A plugin skill had no lever at all - spike S2 moved 0 tokens.)
//   - HOOKS are switched off by NAME, against the whole shipped catalog, because the core carries
//     every one whatever the project picked (`ALFRED_CODE_HOOKS_OFF`, Phase 2; the core since 2.0.0).
const { exitUnderFloor } = require('./install/node-floor.js');
if (require.main === module) exitUnderFloor(process.versions.node);
const fs = require('node:fs');
const path = require('node:path');

const { pluginsFor, readSelection, parseSelectionText, itemsOf } = require('./selection-plugins.js');
const { placement, formerCore, formerSeats, descriptionChars, CORE } = require('./plugin-placement.js');
const { loadManifest } = require('./install/manifest.mts');
const { hookDisabled } = require('../stack/hooks/hook-prelude.mts');
const { committedRoutesAt, ledgerEnvOf, corePluginOn } = require('./install/plugins-command.mts');
const { BRAND, stampFile: stampIn } = require('./install/brand.mts');
const { validItemName } = require('./install/stamp-command.mts');

const REPO = path.resolve(__dirname, '..');

/** @typedef {ReturnType<typeof placement>} Place */
/** @typedef {import('./plugin-placement.js').PluginItems} PluginItems */
/** @typedef {import('./install/plugins-command.mts').RouteFlags} Routes */
/** @typedef {'skill' | 'agent' | 'rule' | 'hook'} Kind */
/** @typedef {'skills' | 'agents'} ItemKind */
/** @typedef {{ skills?: string[] | undefined, agents?: string[] | undefined }} Copied */
/** @typedef {{ category: Kind, name: string, from?: string | undefined, oldOnDisk?: boolean | undefined }} Added */
/** @typedef {{ category: Kind, name: string, verdict: string, entry: string | null, from?: string, oldOnDisk?: boolean, wasOff?: boolean, enables?: string[], copies?: string[], recommend?: string }} Row */
/** @typedef {{ hooks: boolean, skills: boolean }} DerivedRoutes */
/** @typedef {{ entries: string[], skipped: string[], skills: { count: number, chars: number }, agents: { count: number, denied: string[], chars: number }, chars: number }} Floor */
/** @typedef {Record<string, (string | { name: string })[] | undefined>} Inventory */

// The scoped identifier - the address S1's dispatch finding and S3's deny measurement both used.
// `Tool(param:value)` rules exist too, but only for a direct field of the tool's input ('Match by
// input parameter', code.claude.com/docs/en/permissions) - so a plugin named like an Agent field
// (`model`, `isolation`) would be read as one; every stack entry starts `alfred-code`.
/** @param {string} agent @param {string} plugin @returns {string} */
const denySpec = (agent, plugin) => `Agent(${plugin}:${agent})`;

// The seat a stack deny names, under ANY stack entry's spelling - null for a user's own entry.
const SEAT_DENY = new RegExp(`^Agent\\(${BRAND.core}[a-z0-9-]*:([A-Za-z0-9_-]+)\\)$`);
/** @param {unknown} spec @returns {string | null} */
const stackSeat = (spec) => (SEAT_DENY.exec(String(spec)) || [])[1] || null;

// Which plugin carries each agent - the deny spelling needs the home, not just the name.
/** @param {Place} place @returns {Map<string, string>} */
function agentHomes(place)
{
    /** @type {Map<string, string>} */
    const homes = new Map();
    for (const [plugin, items] of Object.entries(place.plugins))
        for (const agent of items.agents) if (!homes.has(agent)) homes.set(agent, plugin);
    return homes;
}

// The two kinds selection-plugins does not read: they are copied and wired by NAME, so nothing has
// to resolve them to a plugin.
/** @param {unknown} text @returns {{ rules: Set<string>, hooks: Set<string> }} */
const pickedLines = (text) =>
{
    /** @type {{ rules: Set<string>, hooks: Set<string> }} */
    const picked = { rules: new Set(), hooks: new Set() };
    for (const line of String(text).split('\n'))
    {
        const m = line.trim().match(/^(rule|hook)\s+(\S+)$/);
        if (m) picked[m[1] === 'rule' ? 'rules' : 'hooks'].add(/** @type {string} */ (m[2]).replace(/\.(md|js)$/, ''));
    }
    return picked;
};

// `selection` is a FILE; `selectionText` is the same lines already in hand, which is what the
// installer holds on the --installed-only route where nothing was written to disk.
/** @param {{ selection?: string | undefined, selectionText?: string | undefined, sourceDir?: string | undefined, marketplace?: string | undefined }} [options] */
function deriveState({ selection, selectionText, sourceDir = REPO, marketplace = 'envoydev' } = {})
{
    // readSelection throws with the path in the message when the file is unreadable; an empty
    // install derived from a missing file is the failure mode this refuses to have.
    const picked = selectionText === undefined ? readSelection(/** @type {string} */ (selection)) : parseSelectionText(selectionText);
    const flat = pickedLines(selectionText === undefined ? fs.readFileSync(/** @type {string} */ (selection), 'utf8') : selectionText);

    const place = placement();
    const { plugins, copy } = pluginsFor(picked, { placement: place });
    const enabled = plugins.map((p) => `${p}@${marketplace}`);

    const carried = itemsOf(plugins, { placement: place });
    // No plugin carries a seat, so no seat is switched off by a deny row: an unpicked seat has no copy, and
    // the writer only removes the rows an older install left (settings.js `removeSeatDenies`).
    const shipped = [...new Set(loadManifest(sourceDir).catalogs.hooks.map((row) => /** @type {string} */ (row.split('::')[0]).replace(/\.js$/, '')))];
    // No hook line at all means every hook, exactly as the installer's copy filter reads it - a
    // selection that never reached the hooks layer answers nothing about hooks.
    const hooksAnswered = flat.hooks.size > 0;
    // The locked hooks ride every answered selection (selection.applySelection), so they are never off.
    /** @param {string} h */
    const held = (h) => flat.hooks.has(h) || require('./install/selection.js').LOCKED_HOOKS.includes(h);
    const hooksOn = hooksAnswered ? shipped.filter(held) : shipped;
    const hooksOff = hooksAnswered ? shipped.filter((h) => !held(h)) : [];

    return {
        plugins: enabled,
        skills: {
            picked: [...picked.skills].sort(),
            carried: carried.skills,
            library: copy.skills,
        },
        agents: {
            on: [...picked.agents].sort(),
            off: [],
            deny: [],
            allow: [],
            library: copy.agents,
        },
        rules: { copy: [...flat.rules].sort() },
        hooks: { on: hooksOn, off: hooksOff, answered: hooksAnswered },
        mcps: [...picked.mcps].sort(),
        env: { ALFRED_CODE_HOOKS_OFF: hooksOff.join(',') },
    };
}

// The entry the hooks ride - the core, since 2.0.0 folded the hooks entry into it.
const HOOKS_HOME = BRAND.core;

// THE INVERSE, for a run that asks nothing (`update --installed-only`): the selection lines the
// project carries NOW on each plugin route. On those routes `.claude/` holds only the copies, so the
// disk read alone found no seat and no hook - and the derivation above then switched every one of
// them off. Each surface is read from the state ITS route writes: the enabled entries' contents
// minus the seats `permissions.deny` names, and the hook catalog minus ALFRED_CODE_HOOKS_OFF (the stack ships no MCP
// entry since 2.10.1, so none folds back). Deriving from these lines writes back the state they came from,
// which is how a seat or hook the user switched off survives an update. `plugins` is this stack's
// ENABLED entries only (`install/selection.js` readBack filters the listing); a surface whose route
// is off, or whose entry is absent, reads back nothing and the caller's disk read decides.
//
// `core` says what the enabled core carried when the LAST install ran (the stamp's `seats-route:`):
//   - 'current' - a 2.1 plugin-route install: every seat, and the one that ran denied each seat it
//     did not pick. `picks` (the stamp's picks, as selection lines) and `managedSeats` (the seats whose
//     deny the stack wrote, the ledger's `managed-deny`) gate them: a seat neither picked nor denied by
//     the last install is one this release ADDED, left for update's offer - never on by itself.
//     A seat the stack denied whose deny is gone was allowed by hand, and stays on.
//   - 'former' - a stamp from before 2.1.0 (no `seats-route:` line): its core carried the always
//     closure (`formerCore`), and every other seat was a library copy the disk read finds - read as
//     'every seat minus the denied', all 44 came back picked and no deny was written (the 2.1.0
//     migration BLOCKER), while the always skills, carried by nothing now, dropped out.
//   - 'none' - the last run copied the seats (`seats-route: copy` or `library`): the disk decides, and
//     the core carries no seat now (a stamp is read this way once seats left the core).
/** @param {{ plugins?: unknown[] | undefined, deny?: unknown, hooksOff?: unknown, routes?: Routes | undefined, sourceDir?: string | undefined, core?: string | undefined, picks?: Iterable<string> | null | undefined, managedSeats?: string[] | undefined }} [options] @returns {string[]} */
function readInstalled({ plugins = [], deny = [], hooksOff, routes = {}, sourceDir = REPO, core = 'current', picks = null, managedSeats = [] } = {})
{
    const names = [...new Set(plugins.map((p) => /** @type {string} */ (String(p).split('@')[0])))];
    /** @type {string[]} */
    const lines = [];
    if (routes.skills)
    {
        const place = placement();
        // A `plugin` stamp's core carried every seat (formerSeats); the current placement carries none.
        const coreItems = core === 'former' ? formerCore() : core === 'none' ? { skills: [], agents: [] } : { ...place.plugins[CORE], agents: formerSeats() };
        const read = /** @type {Place} */ ({ ...place, plugins: { ...place.plugins, [CORE]: { ...place.plugins[CORE], ...coreItems } } });
        const carried = itemsOf(names.filter((n) => read.plugins[n]), { placement: read });
        // By SEAT, under any stack entry's spelling: a release that moves a seat to another entry
        // changes its deny spelling, and the seat the user switched off must stay off across it.
        const denied = new Set((Array.isArray(deny) ? deny : []).map(stackSeat).filter(Boolean));
        const known = core === 'current' && picks ? new Set([...picks].filter((l) => l.startsWith('agent ')).map((l) => l.slice(6)).concat(managedSeats)) : null;
        for (const s of carried.skills) lines.push(`skill ${s}`);
        for (const a of carried.agents) if (!denied.has(a) && (!known || known.has(a))) lines.push(`agent ${a}`);
    }
    const manifest = loadManifest(sourceDir);
    if (routes.hooks && names.includes(HOOKS_HOME))
    {
        // The prelude's own matcher, so the read-back honours exactly the spellings the hooks do.
        const env = { ALFRED_CODE_HOOKS_OFF: String(hooksOff || '') };
        const shipped = [...new Set(manifest.catalogs.hooks.map((row) => /** @type {string} */ (row.split('::')[0]).replace(/\.js$/, '')))];
        const on = shipped.filter((h) => !hookDisabled(h, env));
        // Every hook off is the walk's None, and reads back as it was written - no hook line at all
        // would mean 'every hook' to the next derivation. The locked hooks ride every selection, so they are no pick.
        if (on.some((h) => !require('./install/selection.js').LOCKED_HOOKS.includes(h))) for (const h of on) lines.push(`hook ${h}`);
        else lines.push('hook none');
    }
    return lines;
}

// The item's home entry under THIS release's placement, or null for a library item (copied, never carried).
/** @param {Place} place @param {ItemKind} kind @param {string} name @returns {string | null} */
const homeOf = (place, kind, name) => Object.keys(place.plugins).find((p) => /** @type {PluginItems} */ (place.plugins[p])[kind].includes(name)) || null;

// A stamp's picked entry is `name@home` - the entry that carried it when it was stamped (plain
// `name` for a library copy, which the disk holds and no entry carries).
/** @param {unknown} entry @returns {{ name: string, home: string | null }} */
const splitPick = (entry) => { const [name, home = ''] = /** @type {[string, string?]} */ (String(entry).split('@')); return { name, home: home || null }; };

// What the LAST install carried that the current placement alone would lose: an item a release
// MOVED out of an entry this project still has enabled, into one it has not enabled. Only a real
// move counts - the stamped home differs from the current one, and the stamped home is still
// enabled here (an entry the user uninstalled or parked took its items with it) - and never past
// the user's own off-state: the new home parked, or the seat denied under any spelling.
/** @param {{ stamp?: Record<string, unknown[] | undefined> | undefined, enabled?: string[] | undefined, parked?: string[] | undefined, deny?: unknown, routes?: Routes | undefined }} [options] @returns {string[]} */
function stampCarried({ stamp = {}, enabled = [], parked = [], deny = [], routes = {} } = {})
{
    if (!routes.skills) return [];
    const place = placement();
    const on = new Set(enabled);
    const off = new Set(parked);
    const denied = new Set((Array.isArray(deny) ? deny : []).map(stackSeat).filter(Boolean));
    /** @type {string[]} */
    const lines = [];
    for (const [kind, line] of /** @type {[ItemKind, string][]} */ ([['skills', 'skill'], ['agents', 'agent']]))
        for (const entry of stamp[kind] || [])
        {
            const { name, home: was } = splitPick(entry);
            // R78: the one name check every stamp reader runs - a carried name becomes a selection
            // line the library layer joins into a path.
            if (!validItemName(name)) continue;
            const home = homeOf(place, kind, name);
            // Homed in the core, still enabled here, library now: carried as a pick - the release moved
            // it into the project (2.1.0 moved every core skill so).
            // A core-homed SEAT with no home now is no seat this release ships (every seat rides the core).
            // A seat is a library copy now too: one an entry other than the core carried is carried as a pick (a core seat is
            // read back by `readInstalled`, gated by the same stamp).
            const movedOutOfCore = (was === CORE && kind === 'skills' && place.library.skills.includes(name))
                || (was !== CORE && kind === 'agents' && place.library.agents.includes(name));
            if (was && movedOutOfCore && on.has(was) && !home)
            {
                if (!(kind === 'agents' && denied.has(name))) lines.push(`${line} ${name}`);
                continue;
            }
            if (!was || !home || home === was || !on.has(was) || off.has(home)) continue;
            if (kind === 'agents' && denied.has(name)) continue;
            lines.push(`${line} ${name}`);
        }
    return lines;
}

// What taking ONE item would add beyond itself - the item's closure (a rule pulls the skills and
// seats it attaches) split into the entries it would enable that are not enabled now, and the
// library items it would copy that the project has not copied yet. An offer is cheap only when
// both are empty.
/** @param {{ category: Kind, name: string, place: Place, graph: import('./stack-select-command.mts').Graph | null, enabled: Set<string> | null, copied: Copied | null }} options @returns {{ enables: string[], copies: string[] }} */
function costOfTaking({ category, name, place, graph, enabled, copied })
{
    if (!graph) return { enables: [], copies: [] };
    const { computeClosure } = require('./stack-select-command.mts');
    const closure = computeClosure(graph, { [`${category}s`]: [name] });
    /** @type {[ItemKind, string][]} */
    const items = [...closure.skills.map(/** @returns {[ItemKind, string]} */ (s) => ['skills', s]), ...closure.agents.map(/** @returns {[ItemKind, string]} */ (a) => ['agents', a])];
    const homes = /** @type {Set<string>} */ (new Set(items.map(([kind, n]) => homeOf(place, kind, n)).filter(Boolean)));
    const have = { skills: new Set((copied && copied.skills) || []), agents: new Set((copied && copied.agents) || []) };
    const copies = items
        .filter(([kind, n]) => !homeOf(place, kind, n) && !have[kind].has(n) && !(`${category}s` === kind && n === name))
        .map(([kind, n]) => `${kind === 'skills' ? 'skill' : 'agent'} ${n}`)
        .sort();
    return { enables: [...homes].filter((h) => !enabled || !enabled.has(h)).sort(), copies };
}

// THE NEW-ITEM VERDICT, one row per item a release added:
//   arrives  - this refresh brings it, on (a hook on the plugin route always does: the installer
//              enables the core that carries it whatever the listing says, so only HOOKS_OFF can say no);
//   renamed  - a copied item under a new name whose OLD copy is on disk: the update carries it;
//   offer    - only the user's yes brings it; `recommend` is `take` only for a rule whose closure
//              enables no entry and copies no library item the project lacks (`copied`, the
//              project's own copies), and `enables` / `copies` name what a yes would add;
//   off      - the user's own off-state names it: a denied seat, a hook in HOOKS_OFF, every hook
//              switched off before (`noneBefore` - the walk's None), a parked entry;
//   unknown  - the plugin listing could not be read (`plugins` null); never offered on a guess.
// A renamed item carries `from`, and `wasOff` when the OLD name was switched off - the installer
// matches the off-state by name, so the new name comes on and the report must say so. M8: an offer
// whose OLD name is neither on disk nor in `picked` (the stamp's picks by kind, null when it records
// none) was declined under that name, so it is left out - never offered as new.
/** @param {{ added?: Added[] | undefined, plugins?: unknown[] | null | undefined, parked?: string[] | undefined, deny?: unknown, hooksOff?: unknown, noneBefore?: boolean | undefined, routes?: Routes | undefined, always?: Record<string, string[] | undefined> | undefined, hasHooks?: boolean | undefined, copied?: Copied | null | undefined, picked?: Record<string, Set<string> | undefined> | null | undefined, sourceDir?: string | undefined }} [options] @returns {Row[]} */
function classifyNew({ added = [], plugins = [], parked = [], deny = [], hooksOff, noneBefore = false, routes = {}, always, hasHooks = true, copied = null, picked = null, sourceDir = REPO } = {})
{
    // No always set handed in: the source's own, the one the placement and the installer read.
    if (!always) { try { always = /** @type {Record<string, string[] | undefined>} */ (JSON.parse(fs.readFileSync(path.join(sourceDir, 'meta', 'recommendations.json'), 'utf8')).always || {}); } catch { always = {}; } }
    const place = placement();
    const manifest = loadManifest(sourceDir);
    /** @type {import('./stack-select-command.mts').Graph | null} */
    let graph = null;
    try { graph = JSON.parse(fs.readFileSync(path.join(sourceDir, 'meta', 'stack-graph.json'), 'utf8')); } catch { graph = null; }
    const ships = {
        skill: new Set(manifest.skills.map((e) => /** @type {string} */ (String(e).split('|').pop()))),
        agent: new Set(manifest.agents.map((e) => String(e).replace(/\.md$/, ''))),
        rule: new Set(manifest.rules.map((e) => String(e).replace(/\.md$/, ''))),
        hook: new Set(manifest.catalogs.hooks.map((row) => /** @type {string} */ (row.split('::')[0]).replace(/\.js$/, ''))),
    };
    const enabled = plugins === null ? null : new Set(plugins.map((p) => /** @type {string} */ (String(p).split('@')[0])));
    const off = new Set(parked);
    const denied = new Set((Array.isArray(deny) ? deny : []).map(stackSeat).filter(Boolean));
    /** @param {string} h */
    const hookOff = (h) => hookDisabled(h, { ALFRED_CODE_HOOKS_OFF: String(hooksOff || '') });
    /** @type {Row[]} */
    const rows = [];
    // A skill a server brings arrives with that server (the graph's `mcps` block) - offered alone, it is
    // a skill with nothing to drive.
    const brought = new Set(Object.values((graph && graph.mcps) || {}).flatMap((n) => n.skills || []));
    // The always CLOSURE arrives on its own: the locked rules and skills are adopted, the always seats
    // too unless denied, and the installer's closure pulls in what those require.
    const { computeClosure } = require('./stack-select-command.mts');
    const alwaysClosed = graph && graph.catalog ? computeClosure(graph, always) : { skills: always.skills || [], agents: always.agents || [] };
    for (const { category, name, from, oldOnDisk } of added)
    {
        if (!ships[category] || !ships[category].has(name)) continue;
        if (category === 'skill' && brought.has(name)) continue;
        /** @type {Row} */
        const row = { category, name, verdict: 'offer', entry: null };
        if (category === 'rule') { if ((always.rules || []).includes(name)) row.verdict = 'arrives'; }
        // A locked skill is copied into every install (install/selection.js adoptAlways), whatever the route.
        else if (category === 'skill' && alwaysClosed.skills.includes(name)) row.verdict = 'arrives';
        else if (category === 'hook')
        {
            if (routes.hooks)
            {
                row.entry = HOOKS_HOME;
                row.verdict = hookOff(name) || noneBefore ? 'off' : 'arrives';
            }
            else if (hasHooks && !noneBefore) row.verdict = 'arrives';
        }
        else
        {
            row.entry = routes.skills ? homeOf(place, `${category}s`, name) : null;
            const adopted = category !== 'agent' || alwaysClosed.agents.includes(name);
            if (row.entry)
            {
                if (enabled === null) row.verdict = adopted ? 'unknown' : 'offer';
                else if (off.has(row.entry) || (category === 'agent' && denied.has(name))) row.verdict = 'off';
                else if (enabled.has(row.entry) && adopted) row.verdict = 'arrives';
            }
            // A seat is a library copy, carried by no entry, so a new one is always offered (absence on disk is its off-state,
            // and an update adopts none) - except where a deny row an older install left still names it: the update drops
            // that row and the seat stays off.
            else if (category === 'agent' && denied.has(name)) row.verdict = 'off';
        }
        if (from)
        {
            if (row.verdict === 'offer' && !oldOnDisk && picked && picked[category] && !picked[category].has(from)) continue;
            row.from = from;
            // The old copy is pruned whatever the new name's verdict - an arriving rename leaves it too.
            if (oldOnDisk) row.oldOnDisk = true;
            if (row.verdict === 'offer' && oldOnDisk) row.verdict = 'renamed';
            // A seat has no copy on disk to go by (it rides the core): the stamp's pick of the old name is
            // what says the install carries it.
            if (row.verdict === 'offer' && category === 'agent' && picked && picked.agent && picked.agent.has(from)) row.verdict = 'renamed';
            if ((category === 'agent' && denied.has(from)) || (category === 'hook' && hookOff(from))) row.wasOff = true;
            // A seat denied under its old name by a row an older install left stays off under the new one.
            if (category === 'agent' && denied.has(from) && row.verdict === 'offer') row.verdict = 'off';
        }
        if (row.verdict === 'offer')
        {
            Object.assign(row, costOfTaking({ category, name, place, graph, enabled, copied }));
            row.recommend = category === 'rule' && !(/** @type {string[]} */ (row.enables)).length && !(/** @type {string[]} */ (row.copies)).length ? 'take' : 'leave';
        }
        rows.push(row);
    }
    return rows;
}

// What of a derived state this run may WRITE. A walk's selection answers both surfaces; a read-back
// answers only what it found evidence of (`answered`), so a failed `claude plugin list` writes
// nothing instead of switching every hook off. The off-lists exist only on the routes
// that load through a plugin: on the copy routes absence from disk is the off-state.
// `wired` / `shipped`: the hook names this run copies and wires, and every hook the release ships -
// the installer passes both on the hooks copy route.
/** @param {ReturnType<typeof deriveState> | null | undefined} state @param {{ routes?: Routes | undefined, answered?: { hooks?: boolean, agents?: boolean } | undefined, wired?: string[] | null | undefined, shipped?: string[] | undefined }} [options] */
function writable(state, { routes = {}, answered = { hooks: true, agents: true }, wired = null, shipped = [] } = {})
{
    const hooks = Boolean(state && state.hooks.answered && answered.hooks !== false);
    // The hooks copy route with the core on: the core carries every hook, and a hook the project does
    // not wire has no twin to stand down for, so this name is its only off-switch. The list is the
    // complement of what the run WIRES, whatever the read-back answered - a pre-11b install never
    // wrote one, absence on disk being its off-state.
    const besideCore = !routes.hooks && corePluginOn(routes) && Array.isArray(wired);
    return {
        // Otherwise written whenever the CORE is on; on the full copy route there is no core, and
        // absence is off.
        hooksOff: besideCore ? shipped.filter((h) => !(/** @type {string[]} */ (wired)).includes(h)) : hooks && corePluginOn(routes) ? /** @type {NonNullable<typeof state>} */ (state).hooks.off : [],
        hooksAnswered: besideCore || hooks,
        // No seat is denied or allowed by a row any more: the seats are copies (kept in the shape for the CLI's JSON).
        agentDeny: [],
        agentAllow: [],
    };
}

// THE FLOOR the stack adds to every message: the description of each model-invocable
// skill they carry (a `disable-model-invocation` skill's is not in context - 'Control who invokes a
// skill', code.claude.com/docs/en/skills) and of each seat not denied (spike S3: a denied seat
// leaves the Agent listing). Status reports it; before this the seats were not counted at all.
// Read from the FRONTMATTER only: a body line or a code fence showing the key is not the flag.
/** @param {unknown} text @returns {boolean} */
const manualOnlyText = (text) => /^disable-model-invocation:\s*true\s*$/m.test((/^---\r?\n([\s\S]*?)\r?\n---/.exec(String(text)) || [])[1] || '');
/** @param {string} skill @returns {boolean} */
const manualOnly = (skill) =>
{
    try { return manualOnlyText(fs.readFileSync(path.join(REPO, 'stack', 'skills', skill, 'SKILL.md'), 'utf8')); }
    catch { return false; }
};

// The project's own skill COPIES (2.1.0: every stack skill is one) - `skillsDir`, the project's
// `.claude/skills`. Only a folder named for a skill the stack ships counts (the project's own skills
// are its own bill), read from the COPY's frontmatter: a copy an older release wrote says what this
// session loads. A `skillOverrides` value other than 'on' lists no description ('name-only' lists the
// name alone, 'user-invocable-only' and 'off' hide it - 'Override skill visibility from settings',
// code.claude.com/docs/en/skills).
/** @param {string | null | undefined} skillsDir @param {Record<string, unknown>} [overrides] @returns {{ name: string, chars: number }[]} */
function copiedSkills(skillsDir, overrides = {})
{
    if (!skillsDir) return [];
    /** @type {Record<string, unknown>} */
    let graph = {};
    try { graph = JSON.parse(fs.readFileSync(path.join(REPO, 'meta', 'stack-graph.json'), 'utf8')).skills || {}; } catch { graph = {}; }
    /** @type {string[]} */
    let dirs = [];
    try { dirs = fs.readdirSync(skillsDir, { withFileTypes: true }).filter((d) => d.isDirectory() || d.isSymbolicLink()).map((d) => d.name); } catch { dirs = []; }
    /** @type {{ name: string, chars: number }[]} */
    const out = [];
    for (const name of dirs.filter((n) => Object.hasOwn(graph, n)).sort())
    {
        /** @type {string} */
        let text;
        try { text = fs.readFileSync(path.join(skillsDir, name, 'SKILL.md'), 'utf8'); } catch { continue; }
        const mode = overrides && typeof overrides === 'object' && typeof overrides[name] === 'string' ? overrides[name] : 'on';
        if (mode !== 'on' || manualOnlyText(text)) continue;
        const fm = (/^---\r?\n([\s\S]*?)\r?\n---/.exec(text) || [])[1] || '';
        out.push({ name, chars: ((/^description:\s*(.*)$/m.exec(fm) || [])[1] || '').length });
    }
    return out;
}

// The project's own seat COPIES - `agentsDir`, the project's `.claude/agents`: a folder `<name>/<name>.md` (a link to one too) or
// an older flat `<name>.md`, named for a seat the stack ships. Every one lists its description in the dispatcher's roster, read from
// the copy's frontmatter. The core carries no seat, so these are the whole seat bill.
/** @param {string | null | undefined} agentsDir @returns {{ name: string, chars: number }[]} */
function copiedSeats(agentsDir)
{
    if (!agentsDir) return [];
    /** @type {Record<string, unknown>} */
    let graph = {};
    try { graph = JSON.parse(fs.readFileSync(path.join(REPO, 'meta', 'stack-graph.json'), 'utf8')).agents || {}; } catch { graph = {}; }
    /** @type {{ name: string, chars: number }[]} */
    const out = [];
    for (const name of Object.keys(graph).sort())
    {
        /** @type {string | null} */
        let text = null;
        for (const file of [path.join(agentsDir, name, `${name}.md`), path.join(agentsDir, `${name}.md`)])
        {
            try { text = fs.readFileSync(file, 'utf8'); break; } catch { text = null; }
        }
        if (text === null) continue;
        const fm = (/^---\r?\n([\s\S]*?)\r?\n---/.exec(text) || [])[1] || '';
        out.push({ name, chars: ((/^description:\s*(.*)$/m.exec(fm) || [])[1] || '').length });
    }
    return out;
}

/** @param {{ plugins?: unknown[] | undefined, deny?: unknown, skillsDir?: string | null | undefined, agentsDir?: string | null | undefined, overrides?: Record<string, unknown> | undefined }} [options] @returns {Floor} */
function floor({ plugins = [], deny = [], skillsDir = null, agentsDir = null, overrides = {} } = {})
{
    const place = placement();
    const named = [...new Set(plugins.map((p) => /** @type {string} */ (String(p).split('@')[0])).filter(Boolean))];
    const entries = named.filter((n) => place.plugins[n]).sort();
    const carried = itemsOf(entries, { placement: place });
    // The EXACT spelling Claude Code matches - the seat under its home entry. A deny left under an
    // entry the seat has since moved out of hides nothing until the next install rewrites it.
    const homes = agentHomes(place);
    const specs = new Set(Array.isArray(deny) ? deny.map(String) : []);
    const denied = new Set(carried.agents.filter((a) => specs.has(denySpec(a, homes.get(a) || CORE))));
    const skills = carried.skills.filter((s) => !manualOnly(s));
    const copies = copiedSkills(skillsDir, overrides);
    const seats = carried.agents.filter((a) => !denied.has(a));
    const seatCopies = copiedSeats(agentsDir);
    /** @param {'skill' | 'agent'} kind @param {string[]} names */
    const sum = (kind, names) => names.reduce((n, name) => n + descriptionChars(kind, name), 0);
    // `skipped`: the entries this count does not cover - the MCP entries, and any other plugin. The
    // caller counts them as any other plugin; a name dropped here without a word is how a floor
    // under-reports. The core's hooks ride it, and their SessionStart injections are text a script
    // cannot size ahead - the caller counts those as the core's hooks, not here.
    const out = /** @type {Floor} */ ({
        entries,
        skipped: named.filter((n) => !place.plugins[n]).sort(),
        skills: { count: skills.length + copies.length, chars: sum('skill', skills) + copies.reduce((n, c) => n + c.chars, 0) },
        agents: { count: seats.length + seatCopies.length, denied: carried.agents.filter((a) => denied.has(a)), chars: sum('agent', seats) + seatCopies.reduce((n, c) => n + c.chars, 0) },
    });
    out.chars = out.skills.chars + out.agents.chars;
    return out;
}

// F18: a child's preview over what it gets, not only what it picked - the parent plan's lines (less the child's ignores)
// the selection lacks are added, so an inherited seat reads on and an inherited hook wired. A hook line added retires
// the selection's `hook none`.
/** @param {string} selectionText @param {import('./install/workspace.js').PlanOut} plan @param {{ category: string, name: string }[]} ignores @returns {string} */
function inheritedSelection(selectionText, plan, ignores)
{
    const ws = require('./install/workspace.js');
    const lines = selectionText.split('\n').map((l) => l.trim()).filter(Boolean);
    const have = new Set(lines);
    const added = ws.effectiveLists({ parentLines: ws.planLines(plan), ignores, own: [] }).filter((l) => !have.has(l));
    const kept = added.some((l) => l.startsWith('hook ')) ? lines.filter((l) => l !== 'hook none') : lines;
    return [...kept, ...added].join('\n');
}

/** @param {string[]} argv @returns {number} */
function main(argv)
{
    /** @param {string} flag @returns {string | null | undefined} */
    const arg = (flag) => { const i = argv.indexOf(flag); return i >= 0 ? argv[i + 1] : null; };
    if (argv.includes('--floor'))
    {
        // Every --settings file counts: deny rules merge across the account, project and local
        // scopes, so a seat switched off in any of them is off. An unreadable file denies nothing.
        // `skillOverrides` the same way, a later file over an earlier one - pass them account, project,
        // local, the order Claude Code ranks them.
        /** @type {unknown[]} */
        const deny = [];
        /** @type {Record<string, unknown>} */
        const overrides = {};
        argv.forEach((a, i) =>
        {
            if (a !== '--settings' || !argv[i + 1]) return;
            /** @type {{ permissions?: { deny?: unknown }, skillOverrides?: unknown }} */
            let stored = {};
            try { stored = JSON.parse(fs.readFileSync(/** @type {string} */ (argv[i + 1]), 'utf8')); } catch { stored = {}; }
            if (stored && stored.permissions && Array.isArray(stored.permissions.deny)) deny.push(...stored.permissions.deny);
            if (stored && stored.skillOverrides && typeof stored.skillOverrides === 'object' && !Array.isArray(stored.skillOverrides)) Object.assign(overrides, stored.skillOverrides);
        });
        const plugins = String(arg('--plugins') || '').split(',').map((p) => p.trim()).filter(Boolean);
        const skillsDir = arg('--skills-dir') ? path.resolve(/** @type {string} */ (arg('--skills-dir'))) : null;
        // The seat copies sit beside the skill copies unless `--agents-dir` says otherwise.
        const agentsDir = arg('--agents-dir') ? path.resolve(/** @type {string} */ (arg('--agents-dir'))) : skillsDir ? path.join(path.dirname(skillsDir), 'agents') : null;
        console.log(JSON.stringify(floor({ plugins, deny, skillsDir, agentsDir, overrides }), null, 2));
        return 0;
    }
    const selection = arg('--selection');
    if (!selection)
    {
        console.error('usage: derive-state.js --selection <file> [--source <dir>] [--marketplace <name>] [--root <project>] [--scope project|user|local] [--inherited <parent plan json> [--ignores <file>]]\n       derive-state.js --floor --plugins <enabled entries, csv> [--skills-dir <.claude/skills>] [--agents-dir <.claude/agents>] [--settings <settings.json>]...\n       derive-state.js --delta --installed <inventory.json> --selection <file> [--picked <walk file>]');
        return 1;
    }
    if (argv.includes('--delta'))
    {
        // One line per change, `add <line>` / `drop <line>`, each passed on as --add / --drop.
        // @ts-expect-error - --delta without --installed passes null to path.resolve and fails with its TypeError; a usage check would remove it
        const installed = JSON.parse(fs.readFileSync(path.resolve(arg('--installed')), 'utf8'));
        const pickedFile = arg('--picked');
        const { add, drop, keptOff, keepParked } = delta({
            installed, selectionText: fs.readFileSync(path.resolve(selection), 'utf8'),
            picked: pickedFile ? JSON.parse(fs.readFileSync(path.resolve(pickedFile), 'utf8')) : null,
        });
        // `none` is the walk's no-op verdict: nothing to add or drop. The other two kinds are what
        // the run leaves off, printed either way.
        const lines = [...add.map((l) => `add ${l}`), ...drop.map((l) => `drop ${l}`)];
        console.log([...(lines.length ? lines : ['none']), ...keptOff.map((l) => `kept-off ${l}`), ...keepParked.map((l) => `keep-parked ${l}`)].join('\n'));
        return 0;
    }
    // --inherited <parent plan json> [--ignores <file>]: a joined child's preview (F18). An unreadable plan is an error -
    // a preview missing what the child inherits is the misreport this flag exists to stop.
    const inheritedFile = arg('--inherited');
    /** @type {string | undefined} */
    let selectionText;
    if (inheritedFile)
    {
        let plan;
        try { plan = JSON.parse(fs.readFileSync(path.resolve(inheritedFile), 'utf8')); }
        catch (err) { console.error(`derive-state: --inherited ${inheritedFile} - ${/** @type {NodeJS.ErrnoException} */ (err).code === 'ENOENT' ? 'not found' : 'does not parse'}`); return 1; }
        let ignoreText = '';
        try { ignoreText = arg('--ignores') ? fs.readFileSync(path.resolve(/** @type {string} */ (arg('--ignores'))), 'utf8') : ''; } catch { ignoreText = ''; }
        const ignores = ignoreText.split('\n').map((l) => l.trim().split(/\s+/)).filter((p) => p.length === 2).map(([category, name]) => ({ category: /** @type {string} */ (category), name: /** @type {string} */ (name) }));
        selectionText = inheritedSelection(fs.readFileSync(path.resolve(selection), 'utf8'), plan, ignores);
    }
    const state = deriveState({
        selection: path.resolve(selection),
        selectionText,
        sourceDir: arg('--source') ? path.resolve(/** @type {string} */ (arg('--source'))) : REPO,
        marketplace: arg('--marketplace') || 'envoydev',
    });
    // What THIS environment's routes write, by the installer's own rule - so a walk reporting the
    // derivation before the install reports the copy routes as writing no off-state. N6: read the way the
    // installer reads them (C5) - a switch only settings.local.json holds yields to settings.json at
    // project and user scope - from the project `--root` names (the cwd by default) at `--scope`.
    const routeDir = path.join(path.resolve(arg('--root') || '.'), '.claude');
    const { hooks, skills } = committedRoutesAt({ env: process.env, claudeDir: routeDir, scope: arg('--scope') || 'project', ledgerEnv: ledgerEnvOf(stampIn(routeDir).read) });
    const routes = { hooks, skills };
    console.log(JSON.stringify({ ...state, routes, written: writable(state, { routes }) }, null, 2));
    return 0;
}

if (require.main === module)
{
    require('../stack/hooks/hook-prelude.mts').blockingStdio();
    try { process.exit(main(process.argv.slice(2))); }
    catch (err) { console.error(String(/** @type {Error} */ (err).message || err)); process.exit(1); }
}

// configure and validate walk from the read-back inventory to a closed selection; what differs is
// what they APPLY, as the --add / --drop lines `update --installed-only` takes - never a whole
// --selection, which on the plugin route rebuilds the install from what is on disk. Hooks read as
// the installer reads them: no hook line at all means that layer was never answered, `hook none`
// means every hook off.
//
// What the user switched off stays off unless the walk PICKED it (`picked`, the walk's own running
// file in the inventory's shape): a seat denied, an item of a parked retired entry (`left_out`) or a parked
// catalog plugin (`parked_plugins`) that the closure merely re-requires is `keptOff`, never an add.
// And the read-back enables a parked catalog plugin like any other it finds, so every one the walk
// did not pick is `keepParked` - passed as a --drop whenever the installer runs, but no reason on
// its own to run it.
/** @param {{ installed?: Inventory | undefined, selectionText: unknown, picked?: Inventory | null | undefined }} options @returns {{ add: string[], drop: string[], keptOff: string[], keepParked: string[] }} */
function delta({ installed = {}, selectionText, picked = null })
{
    const want = new Set(String(selectionText).split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#')));
    const hooksAnswered = [...want].some((l) => l.startsWith('hook '));
    const layers = { skills: 'skill', agents: 'agent', rules: 'rule', hooks: 'hook', mcps: 'mcp', plugins: 'plugin' };
    /** @param {string | { name: string }} e @returns {string} */
    const nameOf = (e) => (e && typeof e === 'object' ? e.name : String(e));
    const chose = new Set();
    for (const [layer, cat] of Object.entries(layers))
        for (const e of (picked && picked[layer]) || []) chose.add(`${cat} ${nameOf(e)}`);
    const off = new Set([...(installed.left_out || []), ...(installed.parked_plugins || []).map((n) => `plugin ${n}`)]);
    /** @type {string[]} */
    const add = [];
    /** @type {string[]} */
    const drop = [];
    /** @type {string[]} */
    const keptOff = [];
    for (const [layer, cat] of Object.entries(layers))
    {
        const have = new Set((installed[layer] || []).map(nameOf));
        for (const line of want)
        {
            if (!line.startsWith(`${cat} `) || line === 'hook none' || have.has(line.slice(cat.length + 1))) continue;
            (off.has(line) && !chose.has(line) ? keptOff : add).push(line);
        }
        if (layer === 'hooks' && !hooksAnswered) continue;
        for (const name of have) if (!want.has(`${cat} ${name}`)) drop.push(`${cat} ${name}`);
    }
    const keepParked = (installed.parked_plugins || []).map((n) => `plugin ${n}`).filter((l) => !chose.has(l));
    return { add, drop, keptOff, keepParked };
}

module.exports = {
    delta, stampCarried, classifyNew, homeOf, splitPick, deriveState, inheritedSelection, readInstalled, writable, floor, manualOnlyText, denySpec, stackSeat, agentHomes, REPO };
