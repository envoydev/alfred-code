// @ts-check
'use strict';
// THE SELECTION - which of the six manifest lists this run actually installs.
//
// Two ways in, and they meet in the same filter:
//
//   - `--selection <file>`: one `category name` per line, from a guided walk. The filter INTERSECTS
//     with the manifest, so a name the manifest does not carry can never be installed - which is
//     what makes a user-authored skill or rule safe by construction.
//   - `--installed-only`: derive that file from what the target already carries, then refresh
//     exactly that. The update fast path.
//
// Three rules that are each a bug that shipped:
//
//   - A SELECTION WITH NO `hook` LINES INSTALLS EVERY HOOK. Hooks joined the walk later, so a file
//     written before that layer must keep its install-everything behaviour. `--installed-only`
//     reads back `hook none` itself when the copy route ran here and kept none (`readBack`).
//   - A HOOK THIS RELEASE ADDED REACHES AN EXISTING INSTALL ONLY HERE, so hooks are all-or-nothing
//     on the derived path: an install that HAS hooks gets every shipped one. The exception is a
//     DELIBERATE DROP - a hook named in the previous stamp and absent now was removed through
//     configure and stays removed.
//   - THE ALWAYS-ON BASELINE IS ADOPTED THE SAME WAY, with NO drop exception: the always set is
//     locked, so an always item absent from disk is adopted whatever the stamp says. A stamp naming
//     the shipped list once read as a drop of everything, and an always rule never arrived. From
//     2.1.0 the always SKILLS are copies too, adopted the same way; an always SEAT rides the core and
//     is adopted unless the user denied it.
const fs = require('node:fs');
const path = require('node:path');
const { readInstalled, stampCarried, splitPick, homeOf, stackSeat } = require('../derive-state-command.mts');
const { hookDisabled, envOf } = require('../../stack/hooks/hook-prelude.mts');
const { BRAND, rowOn } = require('./brand.mts');
const { USER_OFF_WINS, corePluginOn, rowsOn } = require('./plugins-command.mts');
const { stackNames } = require('./manifest.mts');

/** @typedef {import('./plugins-command.mts').RouteFlags} Routes */
/** @typedef {{ name: string, marketplace?: string, version?: string, scope?: string, enabled?: boolean }} PluginRow - a row of `claude plugin list --json`, as brand.mts rowOn reads it */
/** @typedef {import('./plugins-command.mts').IsOn} IsOn */
/** @typedef {import('./plugins-command.mts').Logger} Logger */
/** @typedef {import('../stack-select-command.mts').Layer} Layer */
/** @typedef {import('../stack-select-command.mts').Picks} Lists - a list of entries per layer, any layer may be absent */
/** @typedef {{ [L in Layer]: string[] }} FullLists */
/** @typedef {import('../stack-select-command.mts').Graph} Graph */
/** @typedef {import('../stack-select-command.mts').GraphNode} GraphNode */
/** @typedef {'skills' | 'agents' | 'rules' | 'mcps' | 'plugins'} ClosureLayer */
/** @typedef {import('./docs.js').Keys} Keys */
/** @typedef {Parameters<typeof stackNames>[0]} Manifest */
/** @typedef {ReturnType<typeof stackNames>} StackNames */
/** @typedef {import('node:fs').Dirent} Dirent */
/** @typedef {import('../derive-state-command.mts').ItemKind} ItemKind */
/** @typedef {Record<string, string[] | undefined>} Picked - a stamp's picks, a list per kind */
/** @typedef {{ skills?: Record<string, string> | undefined, agents?: Record<string, string> | undefined, rules?: Record<string, string> | undefined, mcps?: Record<string, string> | undefined, hooks?: Record<string, string> | undefined, topics?: Record<string, string> | undefined }} Renamed - the manifest's old -> new maps */
/** @typedef {{ renamed?: Renamed | null | undefined, log?: Logger | undefined, said?: Set<string> | undefined }} RenameOptions */
/** @typedef {RenameOptions & { sharedOnly?: string[] | undefined }} DenyOptions */
/** @typedef {{ permissions?: { deny?: unknown } | undefined, env?: Record<string, unknown> | undefined, hooks?: unknown, [key: string]: unknown }} Settings */
/** @typedef {{ file: string, line: number, before: string, after: string, names: [string, string][] }} PlanRow - one line a re-spelling would change */
/** @typedef {{ lines: string[], closeFrom: string[], parked: string[], deny: unknown[], offCopies: string[], installed: boolean, answered: { hooks: boolean, agents: boolean }, blind?: boolean }} ReadBack */

// The rules a capture GENERATES into a project, by name - a list, never a prefix: the 2026-10-13 rename (the user's
// to-do: the alfred-project-* rules to alfred-*, the run book to alfred-project-awareness, agent capabilities to
// alfred-agent-awareness - three of which alfred-awareness replaced on 2026-10-16) left them beside the shipped alfred-*.md baseline, so a pattern would take one for the
// other. Keyed by the name the stack generated first (`baseline-project-<key>`, then `alfred-project-<key>`), which
// moveGeneratedRules carries forward; project-code-style is the code-style capture's (now /capture-awareness project-code-style) and never moved.
const GENERATED_RULES = { 'agent-capabilities': 'alfred-agent-awareness', 'related-context': 'alfred-related-context', architecture: 'alfred-architecture', 'run-book': 'alfred-project-awareness' };
const GENERATED_RULE_NAMES = /** @type {(keyof typeof GENERATED_RULES)[]} */ (Object.keys(GENERATED_RULES));
// Newest legacy spelling first: a project holding both moves the newer file, and the older one is judged against it.
/** @type {[string, string][]} */
const LEGACY_GENERATED = GENERATED_RULE_NAMES.flatMap((key) => [[`alfred-project-${key}`, GENERATED_RULES[key]], [`baseline-project-${key}`, GENERATED_RULES[key]]]);
// The one awareness rule replaced three of them (the user's ruling of 2026-10-16): the capture-awareness script writes it,
// and an update writes it from the moved docs (docs.js migrateAwareness). Its successors are named here for the text
// re-spell alone - the files are moved by migrateAwareness, never by moveGeneratedRules, since `alfred-project-awareness`
// is itself a current name there.
const AWARENESS_RULE = 'alfred-awareness';
/** @type {Record<string, string>} */
const AWARENESS_SUCCEEDS = { 'alfred-agent-awareness': AWARENESS_RULE, 'alfred-project-awareness': AWARENESS_RULE, 'alfred-related-context': AWARENESS_RULE };
// `alfred-preferences` is no generated rule since 2026-10-21: it ships, and a capture's copy is taken over by the library
// copy. `project-code-style` is no longer written (the code style is preferences/PROJECT-CODE-PREFERENCES.md, which
// docs.js migratePreferences moves), but a copy the update kept as the project's own stays out of the read-back's picks.
const GENERATED_FILES = new Set([...Object.values(GENERATED_RULES), AWARENESS_RULE, 'project-code-style', ...LEGACY_GENERATED.filter(([old]) => old.startsWith('alfred-project-')).map(([old]) => old)]);
// The awareness docs an update re-spells beside the generated rules: the capture writes them, so they name the stack's
// own skills and docs root too - the run book under either name (the 2026-10-29 split renamed it), never the user's own
// USER-AWARENESS.md, which the stack never writes. `agentsOnly`: the inventory alone, which names the seats.
const AWARENESS_DOCS = ['AGENTS-AWARENESS.md', 'PROJECT-INFO-AWARENESS.md', 'RUN-AND-DEBUG-AWARENESS.md', 'PROJECT-AWARENESS.md', // the run book's legacy name
    'RESOURCES-AWARENESS.md', 'RELATED-PROJECTS-AWARENESS.md'];
/** @param {string} projectRoot @param {string | null | undefined} docsPath @param {{ agentsOnly?: boolean | undefined }} [options] @returns {string[]} */
function awarenessDocs(projectRoot, docsPath, { agentsOnly = false } = {})
{
    if (!docsPath) return [];
    const dir = path.resolve(projectRoot, String(docsPath), 'awareness');
    return (agentsOnly ? ['AGENTS-AWARENESS.md'] : AWARENESS_DOCS)
        .map((n) => path.join(dir, n)).filter((p) => fs.existsSync(p));
}
// A generated, project-owned file is not a stack item: the captures rewrite those.
const RULE_EXCLUDE = { test: /** @param {string} name @returns {boolean} */ (name) => GENERATED_FILES.has(name) };
// docs.js / memory.js (retired) / handoff.js / layout.mts / workspace-file.mts / history.js / fresh-session.mts / shell-writes.mts / hidden-chars.mts / forge.mts /
// plan-status.js (PF1) are ENGINES, hook-prelude.mts the shared gate module and shell-guards.js / file-guards.js the dispatchers that run the picked shell
// and file guards - none is a hook item.
const HOOK_EXCLUDE = /^(inject-code-style|docs|memory|handoff|layout|workspace-file|history|hook-prelude|fresh-session|shell-writes|hidden-chars|forge|plan-status|shell-guards|file-guards)$/;

/** @param {unknown} entry @returns {string} */
const nameOfSkill = (entry) => /** @type {string} */ (String(entry).split('|').pop());
/** @param {unknown} entry @returns {string} */
const nameOfMcp = (entry) => /** @type {string} */ (String(entry).split('|')[0]);
/** @param {unknown} entry @returns {string} */
const nameOfPlugin = (entry) => /** @type {string} */ (String(entry).split('@')[0]);
/** @param {unknown} entry @returns {string} */
const nameOfFile = (entry) => /** @type {string} */ (String(entry).split('::')[0]).replace(/\.(md|js)$/, '');

const CATEGORY = {
    skills: { line: 'skill', name: nameOfSkill },
    plugins: { line: 'plugin', name: nameOfPlugin },
    mcps: { line: 'mcp', name: nameOfMcp },
    agents: { line: 'agent', name: nameOfFile },
    rules: { line: 'rule', name: nameOfFile },
    hooks: { line: 'hook', name: nameOfFile },
};

// '#' comments and blank lines ignored, exactly as the shell's grep -qxF sees them.
/** @param {unknown} text @returns {Set<string>} */
function parseSelection(text)
{
    const picked = new Set();
    for (const raw of String(text).split('\n'))
    {
        const line = raw.trim();
        if (!line || line.startsWith('#')) continue;
        picked.add(line);
    }
    return picked;
}

// Keep only the entries the selection names. HOOKS are the special case: no `hook` line at all
// means the file predates the hooks layer, and every hook stays.
// Workspace stage 4c: the rule loader and the config guard ride every selection that names hooks - no pick leaves them out.
const LOCKED_HOOKS = ['rules-session', 'guard-config-protection'];
/** @param {Lists} lists @param {Set<string>} picked @returns {FullLists} */
function applySelection(lists, picked)
{
    const hasHooks = [...picked].some((l) => l.startsWith('hook '));
    const out = /** @type {FullLists} */ ({});
    for (const [key, { line, name }] of /** @type {[Layer, { line: string, name: (entry: unknown) => string }][]} */ (Object.entries(CATEGORY)))
    {
        const entries = lists[key] || [];
        if (key === 'hooks' && !hasHooks) { out.hooks = [...entries]; continue; }
        out[key] = entries.filter((entry) => picked.has(`${line} ${name(entry)}`) || (key === 'hooks' && LOCKED_HOOKS.includes(name(entry))));
    }
    return out;
}

// The dry run. One hook wired on two tools is ONE hook in the plan.
/** @param {Lists} lists @returns {string[]} */
function renderPlan(lists)
{
    const seen = new Set();
    const hooks = (lists.hooks || []).map(nameOfFile).filter((n) => !seen.has(n) && seen.add(n));
    return [
        `plan skills: ${(lists.skills || []).map(nameOfSkill).join(' ')}`,
        `plan plugins: ${(lists.plugins || []).map(nameOfPlugin).join(' ')}`,
        `plan mcps: ${(lists.mcps || []).map(nameOfMcp).join(' ')}`,
        `plan agents: ${(lists.agents || []).map(nameOfFile).join(' ')}`,
        `plan rules: ${(lists.rules || []).map(nameOfFile).join(' ')}`,
        `plan hooks: ${hooks.join(' ')}`,
    ].map((l) => l.replace(/: $/, ':'));
}

/** @param {string} dir @param {(entry: Dirent) => boolean} test @returns {string[]} */
const listDir = (dir, test) =>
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
/** @param {{ claudeDir: string, skillsDir?: string | undefined, agentsDir?: string | undefined, plugins?: string[] | undefined, knownPlugins?: string[] | undefined, shippedHooks?: string[] | null | undefined, known?: StackNames | null | undefined, foreignSkill?: ((name: string) => boolean) | undefined, keptUnpicked?: ((kind: string, name: string) => boolean) | undefined }} options @returns {string[]} */
function deriveFromDisk({ claudeDir, skillsDir = path.join(claudeDir, 'skills'), agentsDir = path.join(claudeDir, 'agents'), plugins = [], knownPlugins = [], shippedHooks = null, known = null, foreignSkill = () => false, keptUnpicked = () => false })
{
    const lines = [];
    /** @param {'skills' | 'agents' | 'rules'} kind @param {string} name @returns {boolean} */
    const ours = (kind, name) => !known || known[kind].has(name);
    for (const name of listDir(skillsDir, (d) => d.isDirectory() || d.isSymbolicLink()))
        if (ours('skills', name) && fs.existsSync(path.join(skillsDir, name, 'SKILL.md')) && !foreignSkill(name) && !keptUnpicked('skill', name)) lines.push(`skill ${name}`);
    // An agent is a folder `<name>/<name>.md` (a link to one too); an older install's flat `<name>.md` still reads, until an update moves it.
    const agentNames = new Set(listDir(agentsDir, (d) => (d.isDirectory() || d.isSymbolicLink()) && fs.existsSync(path.join(agentsDir, d.name, `${d.name}.md`))));
    for (const f of listDir(agentsDir, (d) => (d.isFile() || (d.isSymbolicLink() && fs.existsSync(path.join(agentsDir, d.name)))) && d.name.endsWith('.md'))) agentNames.add(f.replace(/\.md$/, ''));
    for (const name of agentNames)
        if (ours('agents', name) && !keptUnpicked('agent', name)) lines.push(`agent ${name}`);
    /** @param {Dirent} d @returns {boolean} */
    const ruleFile = (d) => d.isFile() && d.name.endsWith('.md');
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
    const seenPlugin = new Set();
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
/** @param {string[]} lines @returns {boolean} */
const hasInstall = (lines) => lines.some((l) => /^(skill|agent|rule|hook) /.test(l));

// Hooks: adopt every shipped one, except a name the PREVIOUS stamp shipped and disk no longer has.
/** @param {{ lines: string[], catalog?: string[] | undefined, shippedBefore?: string[] | undefined, skip?: string[] | undefined, log?: Logger | undefined }} options @returns {string[]} */
function adoptHooks({ lines, catalog = [], shippedBefore = [], skip = [], log = () => {} })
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
/** @param {{ lines: string[], always?: Record<string, string[] | undefined> | undefined, log?: Logger | undefined, deny?: unknown, coreOn?: boolean | undefined, label?: string | undefined }} options @returns {string[]} */
function adoptAlways({ lines, always = {}, log = () => {}, deny = [], coreOn = false, label = 'installed-only' })
{
    const out = [...lines];
    const denied = new Set((Array.isArray(deny) ? deny : []).map(stackSeat).filter(Boolean));
    /** @param {string} category @param {string} name */
    const adopt = (category, name) =>
    {
        if (out.includes(`${category} ${name}`)) return;
        out.push(`${category} ${name}`);
        log(`${label}: adopting ${category} ${name} - always shipped by this release and absent here`);
    };
    if (out.some((l) => l.startsWith('rule '))) for (const name of always.rules || []) adopt('rule', name);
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
/**
 * @typedef {object} ReadBackOptions
 * @property {string} claudeDir
 * @property {string | undefined} [skillsDir]
 * @property {string | undefined} [agentsDir]
 * @property {((name: string) => boolean) | undefined} [foreignSkill]
 * @property {((kind: string, name: string) => boolean) | undefined} [keptUnpicked]
 * @property {PluginRow[] | undefined} [listing]
 * @property {PluginRow[] | undefined} [stackListing]
 * @property {Settings | null | undefined} [settings]
 * @property {Routes | undefined} [routes]
 * @property {Manifest} manifest
 * @property {string | undefined} [sourceDir]
 * @property {string[] | null | undefined} [stampHooks]
 * @property {string | null | undefined} [lastHooksRoute]
 * @property {Picked | null | undefined} [stampPicked]
 * @property {Record<string, string[] | undefined> | undefined} [always]
 * @property {string | undefined} [marketplace]
 * @property {Set<string> | undefined} [said]
 * @property {string[] | undefined} [sharedOnlyDeny]
 * @property {readonly (string | null)[] | undefined} [inertSeats]
 * @property {string | undefined} [scope]
 * @property {IsOn | undefined} [isOn]
 * @property {string | null | undefined} [seatsRoute]
 * @property {string[] | undefined} [ledgerSeats]
 * @property {string[] | undefined} [held]
 * @property {string[] | undefined} [linked]
 * @property {Logger | undefined} [log]
 */
/** @param {ReadBackOptions} options @returns {ReadBack} */
function readBack({ claudeDir, skillsDir, agentsDir, foreignSkill = () => false, keptUnpicked = () => false, listing = [], stackListing, settings, routes = {}, manifest, sourceDir,
    stampHooks = [], lastHooksRoute = null, stampPicked, always = {}, marketplace = BRAND.marketplace, said = new Set(), sharedOnlyDeny = [], inertSeats = [],
    scope, isOn = () => undefined, seatsRoute = null, ledgerSeats = [], held = [], linked = [], log = () => {} })
{
    const shipped = [...new Set(manifest.catalogs.hooks.map(nameOfFile))];
    // A copy an older release wrote under a name this one renamed is the renamed item (`renamed` below).
    const renaming = { renamed: manifest.renamed, log, said };
    // A hook a release renamed (manifest `renamed.hooks`) reads under its new name wherever an older install names it -
    // a copied file (deriveFromDisk below), the stamp's shipped list and an ALFRED_CODE_HOOKS_OFF value - so a hook the
    // user switched off stays off under its new name, and one they kept is no new hook to adopt.
    // A value naming a PART (`<hook>:<part>`, B-m6) is an off-list spelling alone: the settings writer re-spells the stored
    // csv to it, the prelude reads the old name as it, and no hook name here becomes one.
    const hookRenames = Object.fromEntries(Object.entries((manifest.renamed && manifest.renamed.hooks) || {}).filter(([, to]) => !String(to).includes(':')));
    /** @param {string} h @returns {string} */
    const hookNow = (h) => { const bare = String(h).trim().replace(/\.js$/, ''); return Object.hasOwn(hookRenames, bare) ? /** @type {string} */ (hookRenames[bare]) : h; };
    /** @param {Record<string, unknown>} e */
    const offNow = (e) => (e && typeof e === 'object' && envOf(e, 'HOOKS_OFF') != null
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
    const env = offNow(stored.env && typeof stored.env === 'object' ? stored.env : {});
    // A copied hook the stored off-list names whole is switched off, not picked: the user added it by hand while its copy stayed
    // on disk, and the disk read above takes every copy for a pick. It leaves `lines` and `closeFrom`. On a copy route it is also
    // returned as `offCopies`: the caller applies those as `--drop 'hook <name>'` (copy and wiring go; the hooks-only copy route
    // keeps the name in the off-list, the full copy route's off-state is the missing copy). The plugin route keeps no copies, so it
    // returns none. A locked hook is no pick either way and is left as it was.
    const storedOff = { ALFRED_CODE_HOOKS_OFF: String(envOf(env, 'HOOKS_OFF') || '') };
    /** @param {string} l @returns {boolean} */
    const namedOff = (l) => l.startsWith('hook ') && shipped.includes(l.slice(5)) && !LOCKED_HOOKS.includes(l.slice(5)) && hookDisabled(l.slice(5), storedOff);
    const offHooks = lines.filter(namedOff).map((l) => l.slice(5));
    for (const name of offHooks)
        log(`installed-only: hook ${name} is copied here but ALFRED_CODE_HOOKS_OFF names it - read as switched off`);
    const offCopies = routes.hooks ? [] : offHooks;
    lines = lines.filter((l) => !namedOff(l));
    for (let i = closeFrom.length - 1; i >= 0; i--) if (namedOff(/** @type {string} */ (closeFrom[i]))) closeFrom.splice(i, 1);
    // On a library stamp a seat is a project copy: an `Agent(alfred-code:<shipped or retired seat>)` row switches nothing off, so it
    // is no deny here - the picks come from the stamp. A local-scope run never writes settings.json, so the rows only it holds
    // stay, and the run says so once.
    /** @param {unknown} entry @returns {boolean} */
    const inert = (entry) => seatsRoute === 'library' && inertSeats.includes(stackSeat(entry));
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
        /** @param {string} name @returns {boolean} */
        const validSeat = (name) => shippedSeats.has(name);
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
        for (const [kind, line] of /** @type {[string, string][]} */ ([['skills', 'skill'], ['agents', 'agent']]))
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
    /** @param {string} l @returns {boolean} */
    const stackHook = (l) => l.startsWith('hook ') && shipped.includes(l.slice(5));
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
        for (let i = closeFrom.length - 1; i >= 0; i--) if (stackHook(/** @type {string} */ (closeFrom[i]))) closeFrom.splice(i, 1);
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
    lines = adoptAlways({ lines, always, log, deny, coreOn: corePluginOn(routes) && (seatsRoute === 'plugin' || seatsRoute === null) });
    for (const line of lines)
        if ((/^(rule|mcp|plugin|hook) /.test(line) || (/^(skill|agent) /.test(line) && !before.has(line))) && !closeFrom.includes(line)) closeFrom.push(line);
    // No stack row at all: the listing could not be read (or nothing of ours is installed), so this
    // run cannot tell a pick the user dropped from one it merely cannot see.
    // Workspace stage 3: what this root holds for its members below (the stamp's member-picks) is never its own pick.
    /** @param {string} l @returns {boolean} */
    const own = (l) => !held.includes(l);
    return { lines: lines.filter(own), closeFrom: closeFrom.filter(own), parked, deny, offCopies, installed: true, answered, blind: !ours.length };
}

// R109: plugins the stack once offered and no longer does, each with the release that dropped it. NOT a
// retirement: each belongs to another marketplace, so no run installs, refreshes, disables or
// uninstalls one - an installed copy is the user's own. A pick of one (a selection line, an --add) is
// dropped with ONE line; the listed copy an older install picked is named on the first update past
// that release only (the retired-MCP pattern, mcp.dueRetired), and is silent after it. `said` carries
// the names already told across the run's calls, so one run says each once.
const FORMER_PLUGINS = { superpowers: '2.0.0' };
/** @param {{ lines?: string[] | undefined, listing?: { name?: string | undefined }[] | undefined, lastVersion?: string | undefined, compare?: ((a: string, b: string) => number) | undefined, log?: Logger | undefined, said?: Set<string> | undefined }} [options] @returns {string[]} */
function dropFormerPicks({ lines = [], listing = [], lastVersion = '', compare, log = () => {}, said = new Set() } = {})
{
    /** @param {unknown} l @returns {string | null} */
    const former = (l) =>
    {
        const m = /^plugin\s+(\S+)$/.exec(String(l).trim());
        const name = m && nameOfPlugin(m[1]);
        return name && Object.hasOwn(FORMER_PLUGINS, name) ? name : null;
    };
    const named = new Set(/** @type {string[]} */ (lines.map(former).filter(Boolean)));
    for (const r of listing)
    {
        const name = r && nameOfPlugin(r.name || '');
        if (Object.hasOwn(FORMER_PLUGINS, name) && lastVersion && compare && compare(lastVersion, FORMER_PLUGINS[/** @type {keyof typeof FORMER_PLUGINS} */ (name)]) < 0) named.add(name);
    }
    for (const name of named)
    {
        if (said.has(name)) continue;
        said.add(name);
        log(`plugin ${name}: no longer a stack pick (${FORMER_PLUGINS[/** @type {keyof typeof FORMER_PLUGINS} */ (name)]}) - dropped from the picks; an installed copy stays as your own, never refreshed, disabled or uninstalled`);
    }
    return lines.filter((l) => !former(l));
}

// A skill or seat a release RENAMED (meta/stack-manifest.json `renamed`, old -> new). An older
// install names it the old way in the stamp's picks, a copy on disk, a seat deny and a selection line
// (--selection, --add, --drop); each is read under the new name here, so a pick is carried and a
// switch-off holds, and the old copy goes with the retired list. `said` makes it one line per rename
// per run, whichever of those places names it first.
/** @type {{ skill: 'skills', agent: 'agents', rule: 'rules', mcp: 'mcps', hook: 'hooks' }} */
const RENAMED_KIND = { skill: 'skills', agent: 'agents', rule: 'rules', mcp: 'mcps', hook: 'hooks' };
/** @typedef {keyof typeof RENAMED_KIND} ItemWord */
/** @param {{ renamed?: Renamed | null | undefined, kind: ItemWord, name: string, log?: Logger | undefined, said?: Set<string> | undefined }} options @returns {string} */
function renamedTo({ renamed, kind, name, log = () => {}, said = new Set() })
{
    const to = ((renamed && renamed[RENAMED_KIND[kind]]) || {})[name];
    // A hook renamed to a PART (B-m6) keeps its name: a part is no item a selection line can carry.
    if (!to || (kind === 'hook' && String(to).includes(':'))) return name;
    if (!said.has(`${kind} ${name}`)) { said.add(`${kind} ${name}`); log(`renamed: ${kind} ${name} -> ${to}`); }
    return to;
}

/** @param {string[]} [lines] @param {RenameOptions} [opts] @returns {string[]} */
function renameLines(lines = [], opts = {})
{
    return lines.map((l) =>
    {
        const m = /^\s*(skill|agent|rule|mcp|hook)\s+(\S+)\s*$/.exec(String(l));
        return m ? `${m[1]} ${renamedTo({ ...opts, kind: /** @type {ItemWord} */ (m[1]), name: /** @type {string} */ (m[2]) })}` : l;
    });
}

// The stamp's picks keep their `@home`: a later read-back decides from it whether the item moved.
/** @param {Picked | null | undefined} picked @param {RenameOptions} [opts] @returns {Picked | null | undefined} */
function renamePicked(picked, opts = {})
{
    if (!picked) return picked;
    /** @param {ItemWord} kind */
    const each = (kind) => /** @param {unknown} entry @returns {string} */ (entry) => { const { name, home } = splitPick(entry); const to = renamedTo({ ...opts, kind, name }); return home ? `${to}@${home}` : to; };
    // A merge maps several old picks to one name (the three awareness captures, 2026-10-16): it is one pick.
    /** @param {string[]} list @returns {string[]} */
    const unique = (list) => [...new Set(list)];
    return { ...picked, skills: unique((picked.skills || []).map(each('skill'))), agents: unique((picked.agents || []).map(each('agent'))) };
}

// The read-back's VIEW of the settings: a stack seat deny under any stack spelling reads under the
// new seat. The file itself is re-spelled by the writer (settings.js `renamed`). M1: `sharedOnly` -
// at local scope, the entries only settings.json holds - is a file that run never writes, so no
// rename happens there: each gets a note, never a `renamed:` line.
/** @param {Settings} settings @param {DenyOptions} [opts] @returns {Settings} */
function renameDeny(settings, opts = {})
{
    const deny = settings && settings.permissions && Array.isArray(settings.permissions.deny) ? settings.permissions.deny : null;
    if (!deny) return settings;
    const untouched = new Set(opts.sharedOnly || []);
    const mapped = deny.map((entry) =>
    {
        const seat = stackSeat(entry);
        const held = untouched.has(entry);
        const to = seat ? renamedTo({ ...opts, kind: 'agent', name: seat, ...(held ? { log: () => {}, said: new Set() } : {}) }) : seat;
        if (held && to !== seat) (opts.log || (() => {}))(`installed-only: settings.json still names ${entry} - read as ${to}; a local-scope run never writes that file, a project-scope update re-spells it`);
        return to && to !== seat ? String(entry).replace(new RegExp(`:${seat}\\)$`), `:${to})`) : entry;
    });
    return { ...settings, permissions: { ...settings.permissions, deny: mapped } };
}

// R128 (Task 22 fix round 1): the names the stack itself wrote into a project - its seeded AGENTS.md
// and the generated rules (GENERATED_RULES, `project-code-style.md`) - follow a rename, so no
// session reads a command that no longer exists. Every run, on disk: each old skill or seat name is
// re-spelled as a whole token, longest first, never inside a longer name - so a file name that embeds
// one (`alfred-related-context.md`) stays. Only the stack's own files are rewritten - the generated rules and
// a seed the ledger still holds; the user's own AGENTS.md / CLAUDE.md is named, never touched. The per-file line
// says how many, and a second run finds nothing.
// The instruction files a project may hold - a seed of the stack's only while its ledger row still matches, else the
// project's own.
/** @param {string} projectRoot @returns {string[]} */
const instructionFiles = (projectRoot) => ['AGENTS.md', '.claude/AGENTS.md', 'CLAUDE.md', '.claude/CLAUDE.md'].map((r) => path.join(projectRoot, ...r.split('/')));

// The rules a capture GENERATED into the project (GENERATED_RULES, an alfred-project-* one an update has not moved yet,
// project-code-style) - never a catalog rule, never one of the project's own.
/** @param {string} projectRoot @returns {string[]} */
function generatedRules(projectRoot)
{
    const rules = path.join(projectRoot, '.claude', 'rules');
    try { return fs.readdirSync(rules).filter((f) => f.endsWith('.md') && GENERATED_FILES.has(f.slice(0, -3))).sort().map((f) => path.join(rules, f)); }
    catch { return []; }
}

// 2.1.6: the generated rules dropped the `baseline-` prefix; 2026-10-13 they took the names in GENERATED_RULES. Their
// captures never re-run by themselves, so an existing `alfred-project-<key>.md` or `baseline-project-<key>.md` MOVES to
// its current name with its content kept (a rename of the file, never a copy or a rewrite). Only the names the stack
// ever generated: a project's own `alfred-project-notes.md` is no file of ours. A file already there under the new name
// is a newer capture and wins; the old one stays and is named, since two of them would both load.
/** @param {{ projectRoot: string, log?: Logger | undefined, note?: Logger | undefined }} options @returns {number} */
function moveGeneratedRules({ projectRoot, log = () => {}, note = () => {} })
{
    const rules = path.join(projectRoot, '.claude', 'rules');
    let moved = 0;
    for (const [old, now] of LEGACY_GENERATED)
    {
        const from = path.join(rules, `${old}.md`);
        const to = path.join(rules, `${now}.md`);
        if (!fs.existsSync(from)) continue;
        if (fs.existsSync(to))
        {
            // A capture already wrote the new name: the old file is what it superseded when it is byte-identical or no newer.
            let superseded = false;
            try { superseded = fs.readFileSync(from).equals(fs.readFileSync(to)) || fs.statSync(from).mtimeMs <= fs.statSync(to).mtimeMs; } catch { /* unreadable: keep and warn */ }
            if (!superseded) { log(`  !! .claude/rules/${old}.md is newer than ${now}.md and differs - both load; merge what you need, then remove the old one`); continue; }
            try { fs.rmSync(from); log(`  removed: rule ${old}.md - superseded by the ${now}.md already there`); }
            catch (err) { note(`.claude/rules/${old}.md is superseded by ${now}.md but could not be removed (${/** @type {Error} */ (err).message}) - remove it by hand`); }
            continue;
        }
        try { fs.renameSync(from, to); moved += 1; log(`  moved: rule ${old}.md -> ${now}.md (content kept)`); }
        catch (err) { note(`.claude/rules/${old}.md could not be moved to ${now}.md (${/** @type {Error} */ (err).message}) - rename it by hand`); }
    }
    return moved;
}

// M11: a capture bakes the LITERAL docs root into its generated pointer rule (a rule cannot resolve a
// setting at load), so a data move that carried the docs from `from` to `to` re-stamps each of them, as the
// installer re-stamps alfred-docs-root. Only the root as a whole path segment is replaced (`.alfred/docs`
// never inside `.alfred/docs-old` or `x/.alfred/docs`); a rule naming it nowhere is left as it is.
/** @param {{ projectRoot: string, from: string | null | undefined, to: string | null | undefined, log?: Logger | undefined, note?: Logger | undefined }} options @returns {number} */
function respellDocsRoot({ projectRoot, from, to, log = () => {}, note = () => {} })
{
    if (!from || !to || from === to) return 0;
    /** @param {string} o @returns {string} */
    const escape = (o) => o.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`(?<![A-Za-z0-9_./-])${escape(from)}(?![A-Za-z0-9_.-])`, 'g');
    // The awareness rule's @ imports reach the root from .claude/rules/ (`@../../<root>/...`), so the root there sits
    // after a slash the pattern above refuses; it takes the import spelling of the new root (the capture script's
    // awarenessImport).
    const importRe = new RegExp(`^@\\.\\./\\.\\./${escape(from)}(?=/)`, 'gm');
    /** @param {string} root @returns {string} */
    const importOf = (root) => (/^(?:\/|[A-Za-z]:\/|~\/)/.test(String(root).replace(/\\/g, '/')) ? '' : '../../') + root;
    /** @type {string[]} */
    const done = [];
    // The inventory doc moved with the docs, so it is read at the new root; its routing rows name the old one.
    for (const file of [...generatedRules(projectRoot), ...awarenessDocs(projectRoot, to, { agentsOnly: true })])
    {
        let text;
        try { text = fs.readFileSync(file, 'utf8'); } catch { continue; }
        const out = text.replace(re, to).replace(importRe, () => `@${importOf(to)}`);
        if (out === text) continue;
        try { fs.writeFileSync(file, out); done.push(path.basename(file)); }
        catch (err) { note(`${path.basename(file)} still names the docs root ${from} and could not be re-stamped (${/** @type {Error} */ (err).message}) - re-run its capture`); }
    }
    if (done.length) log(`  docs root: ${done.length} generated rule(s) re-stamped: ${from} -> ${to} (${done.join(', ')})`);
    return done.length;
}

// `owned(rel)` says an instruction file is the stack's own seed (the ledger still holds it at its hash); every
// other AGENTS.md / CLAUDE.md is the project's, so an old name in it is only named, never rewritten. `onWrite(rel)`
// hears each owned instruction file this run rewrote, so the ledger keeps it.
// The old -> new pairs and the patterns both re-spellings read: `re` for a file the stack wrote, and the narrower
// `nameRe` for the project's own instruction file. Null when no rename applies. A retired MCP server's old names are
// no pair: no successor ships (2.10.1), and an old tool name in a file may be a server the user added back.
/** @param {Renamed | null | undefined} renamed */
function respellPatterns(renamed)
{
    // A rule is named in a seeded AGENTS.md by its path (`.claude/rules/baseline-git.md`), so its pairs are the
    // file names without the extension; the four generated pointers moved by moveGeneratedRules follow the same way.
    /** @type {Record<string, string>} */
    const rules = Object.fromEntries(Object.entries((renamed && renamed.rules) || {}).map(([o, n]) => [o.replace(/\.md$/, ''), n.replace(/\.md$/, '')]));
    // An old generated name takes its successor's final name: `alfred-project-agent-capabilities` -> `alfred-awareness`.
    /** @type {Record<string, string>} */
    const generated = Object.fromEntries([...LEGACY_GENERATED.map(([o, n]) => [o, AWARENESS_SUCCEEDS[n] || n]), ...Object.entries(AWARENESS_SUCCEEDS)]);
    /** @type {Record<string, string>} */
    const pairs = { ...((renamed && renamed.skills) || {}), ...((renamed && renamed.agents) || {}), ...rules, ...generated };
    const olds = Object.keys(pairs).sort((a, b) => b.length - a.length);
    /** @param {string} o @returns {string} */
    const escape = (o) => o.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (!olds.length) return null;
    const re = new RegExp(`(?<![A-Za-z0-9_-])(${olds.map(escape).join('|')})(?![A-Za-z0-9_-])`, 'g');
    // The project's own file: a name inside a path (`scripts/<name>.sh`) or a backticked word is no hit.
    const nameRe = new RegExp(`(?<![A-Za-z0-9_.-])(?<![A-Za-z0-9_.-]/)(${olds.map(escape).join('|')})(?![A-Za-z0-9_-]|\\.[A-Za-z0-9])`, 'g');
    // A MERGE's old name (spec 5.3, 2026-10-29: the three quality captures in capture-quality) standing as a command - a
    // `/` right before it, that `/` at a line start or after whitespace, a backtick, a quote or `(`, and no `/` after the
    // name - takes its part's topic word, so `/<old capture> src` still runs that part; a path or a plain mention
    // takes the bare new name. `swap` is the replace callback both re-spellings use.
    const topicOf = { ...((renamed && renamed.topics) || {}) };
    /** @param {string} old @param {string} _name @param {number} at @param {string} text @returns {string} */
    const swap = (old, _name, at, text) =>
    {
        if (!Object.hasOwn(topicOf, old) || text[at - 1] !== '/' || text[at + old.length] === '/') return /** @type {string} */ (pairs[old]);
        return at < 2 || /[\s`'"(]/.test(/** @type {string} */ (text[at - 2])) ? `${pairs[old]} ${topicOf[old]}` : /** @type {string} */ (pairs[old]);
    };
    return { pairs, re, nameRe, topicOf, swap };
}

// audit 2026-10-11, session b3f8193f: the installer only NAMES an old stack name in the project's own instruction file
// (`!! <file> is yours ...`), and update's step 6 then spliced it by hand with no diff shown. This is that edit as a
// plan: every line the narrow patterns hit, before and after, so the ask quotes it as its diff and `apply` writes
// exactly those lines - the same hits the `!!` line counted, nothing else. A line ending (`\r`) and every other
// line are kept byte for byte.
// `keys` (docs.js KEY_RENAMES rows whose move is complete) plan the section refs in `keyFiles` too - a file the stack does not
// own that names a renamed doc's section, read the way the update's !! line read it (a folder-qualified spelling or a bare
// key after a `/` is another file's path, never a hit). Name and key changes on one line make one row.
/** @param {{ projectRoot: string, renamed?: Renamed | null | undefined, files?: string[] | null | undefined, keys?: Keys | undefined, keyFiles?: string[] | null | undefined }} options @returns {PlanRow[]} */
function respellOwnPlan({ projectRoot, renamed, files = null, keys = [], keyFiles = null })
{
    const p = respellPatterns(renamed);
    /** @type {PlanRow[]} */
    const plan = [];
    const nameFiles = p ? files || instructionFiles(projectRoot) : [];
    const keyed = keys.length ? keyFiles || instructionFiles(projectRoot) : [];
    const docs = keyed.length ? require('./docs.js') : null;
    for (const file of [...new Set([...nameFiles, ...keyed])])
    {
        let text;
        try { text = fs.readFileSync(file, 'utf8'); } catch { continue; }
        const rel = path.relative(projectRoot, file).split(path.sep).join('/');
        const lines = text.split('\n');
        lines.forEach((before, i) =>
        {
            /** @type {[string, string][]} */
            const names = [];
            let after = p && nameFiles.includes(file) ? before.replace(p.nameRe, (old, name, at, text) => { const to = p.swap(old, name, at, text); names.push([old, to]); return to; }) : before;
            if (docs && keyed.includes(file))
                for (const [key, homes] of keys)
                {
                    const next = docs.respellKeys(after, [[key, homes]], 'awareness', { strict: true, refsOnly: true, keep: docs.ownFileRef(projectRoot, file) });
                    if (next !== after) { names.push([/** @type {[string, string]} */ (homes[0])[1], key]); after = next; }
                }
            if (after !== before) plan.push({ file: rel, line: i + 1, before, after, names });
        });
    }
    return plan;
}

// The files a section-key respell names and never rewrites: the project's AGENTS.md / CLAUDE.md and every .md under the
// docs root that is no domain doc, generated rule or branch version the update rewrites itself (docs.js respellTargets) -
// a plan, the work folders, the user's own USER-AWARENESS.md.
/** @param {string} projectRoot @param {string} docsBase @returns {string[]} */
function foreignRefFiles(projectRoot, docsBase)
{
    const own = new Set(require('./docs.js').respellTargets(docsBase));
    /** @type {string[]} */
    const out = [];
    /** @param {string} dir */
    const walk = (dir) =>
    {
        let entries;
        try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
        for (const e of entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)))
        {
            const at = path.join(dir, e.name);
            if (e.isDirectory()) { if (!(dir === docsBase && e.name === '.branches')) walk(at); }
            else if (e.isFile() && e.name.endsWith('.md') && !own.has(at)) out.push(at);
        }
    };
    walk(docsBase);
    return [...instructionFiles(projectRoot), ...out];
}

/** @param {{ projectRoot: string, plan: PlanRow[] }} options @returns {{ file: string, lines: number, stale: number[] }[]} */
function respellOwnApply({ projectRoot, plan })
{
    /** @type {Map<string, PlanRow[]>} */
    const byFile = new Map();
    for (const row of plan) byFile.set(row.file, [...(byFile.get(row.file) || []), row]);
    /** @type {{ file: string, lines: number, stale: number[] }[]} */
    const done = [];
    for (const [rel, rows] of byFile)
    {
        const file = path.join(projectRoot, ...rel.split('/'));
        const lines = fs.readFileSync(file, 'utf8').split('\n');
        // A line that no longer reads as planned (edited since the dry run) is left alone and named.
        const stale = rows.filter((r) => lines[r.line - 1] !== r.before);
        for (const r of rows) if (lines[r.line - 1] === r.before) lines[r.line - 1] = r.after;
        fs.writeFileSync(file, lines.join('\n'));
        done.push({ file: rel, lines: rows.length - stale.length, stale: stale.map((r) => r.line) });
    }
    return done;
}

/** @param {{ projectRoot: string, renamed?: Renamed | null | undefined, docsPath?: string | undefined, owned?: ((name: string) => boolean) | undefined, onWrite?: ((name: string) => void) | undefined, log?: Logger | undefined, note?: Logger | undefined }} options @returns {number} */
function respellRenamed({ projectRoot, renamed, docsPath = '', owned = () => false, onWrite = () => {}, log = () => {}, note = () => {} })
{
    const patterns = respellPatterns(renamed);
    if (!patterns) return 0;
    const { re, nameRe, swap } = patterns;
    /** @param {string} file @returns {string} */
    const rel = (file) => path.relative(projectRoot, file).split(path.sep).join('/');
    const instructions = instructionFiles(projectRoot);
    let total = 0;
    // removed as a superseded rule, never re-spelled (spec 2026-10-29 5 step 7)
    const kept = generatedRules(projectRoot).filter((file) => path.basename(file) !== 'alfred-architecture.md'); // the retired marker
    for (const file of [...instructions, ...kept, ...awarenessDocs(projectRoot, docsPath)])
    {
        let text;
        try { text = fs.readFileSync(file, 'utf8'); } catch { continue; }
        const name = rel(file);
        if (instructions.includes(file) && !owned(name))
        {
            const hits = [...new Set([...text.matchAll(nameRe)].map((m) => m[0]))];
            if (hits.length) log(`  !! ${name} is yours and names ${hits.length} old stack name(s) (${hits.slice(0, 5).join(', ')}${hits.length > 5 ? ', ...' : ''}) - /alfred-code:update shows each line and re-spells it on your yes (update-preflight.js --respell)`);
            continue;
        }
        let n = 0;
        const out = text.replace(re, /** @param {[string, string, number, string]} hit */ (...hit) => { n += 1; return swap(...hit); });
        if (!n) continue;
        try { fs.writeFileSync(file, out); }
        catch (err) { note(`${name} names ${n} old skill or seat name(s) and could not be re-spelled (${/** @type {Error} */ (err).message})`); continue; }
        if (instructions.includes(file)) onWrite(name);
        total += n;
        log(`  renamed: ${name} - ${n} old skill or seat name(s) re-spelled to the new names`);
    }
    return total;
}

// THE ROSTER'S SEAT SPELLING. The generated capabilities rule names each seat as it resolves, and flows dispatch a
// seat exactly as that roster spells it. The seats left the core plugin: each picked seat is a library copy linked as
// `.claude/agents/<name>`, so its name is bare and `<core>:<seat>` resolves to nothing. A roster written while the
// core carried the seats - `<core>:<seat>` in its `## Subagent seats` list - is re-spelled bare; another plugin's
// seat keeps the prefix it answers to, and every line that is not a plain name list is left as written.
/** @param {{ projectRoot: string, core: string, docsPath?: string | undefined, log?: Logger | undefined, note?: Logger | undefined }} options @returns {number} */
function respellRosterSeats({ projectRoot, core, docsPath = '', log = () => {}, note = () => {} })
{
    // The inventory doc since 2026-10-16; the rule it replaced while an update has not moved it yet.
    const file = awarenessDocs(projectRoot, docsPath, { agentsOnly: true })[0] || path.join(projectRoot, '.claude', 'rules', 'alfred-agent-awareness.md');
    const shown = path.relative(projectRoot, file).split(path.sep).join('/');
    let text;
    try { text = fs.readFileSync(file, 'utf8'); } catch { return 0; }
    const lines = text.split('\n');
    let inSeats = false;
    let changed = 0;
    for (let i = 0; i < lines.length; i += 1)
    {
        const current = /** @type {string} */ (lines[i]);
        if (/^## /.test(current)) { inSeats = /^## Subagent seats\s*$/.test(current); continue; }
        if (!inSeats || !current.trim()) continue;
        const names = current.split(',').map((t) => t.trim());
        if (!names.every((t) => /^[A-Za-z0-9_-]+(:[A-Za-z0-9_-]+)?$/.test(t))) continue;
        const spelled = names.map((t) => (t.startsWith(`${core}:`) ? t.slice(core.length + 1) : t));
        const out = [...new Set(spelled)].join(', ');
        if (out === names.join(', ')) continue;
        changed += spelled.filter((t, n) => t !== names[n]).length || 1;
        lines[i] = out;
    }
    if (!changed) return 0;
    try { fs.writeFileSync(file, lines.join('\n')); }
    catch (err) { note(`${shown} names ${changed} seat(s) under the old ${core}:<seat> spelling and could not be re-spelled (${/** @type {Error} */ (err).message}) - re-run /capture-awareness`); return 0; }
    log(`  roster: ${shown} - ${changed} seat name(s) re-spelled bare, as the linked seats resolve`);
    return changed;
}

// `--add`: the items the user said yes to (update's new-item ask, configure's add), on top of the
// read-back. Duplicates are dropped; each real addition is logged.
/** @param {string[]} lines @param {string[]} [add] @param {Logger} [log] @returns {string[]} */
function addLines(lines, add = [], log = () => {})
{
    const out = [...lines];
    for (const line of add) if (!out.includes(line)) { out.push(line); log(`installed-only: adding ${line} - named by --add`); }
    return out;
}

// The read-back CLOSED through the graph, as the frozen twin does: a dependency a new release
// introduced, or one an --add pulls in, arrives with what needs it. `from` is what the user picked;
// hook lines are leaf picks and pass through untouched (`hook none` included), and a name the graph
// does not know - the user's own item - is left where it is.
/** @param {string[]} lines @param {{ from?: string[] | undefined, graph?: Graph | null | undefined, parked?: string[] | undefined, deny?: unknown, log?: Logger | undefined, label?: string | undefined }} [options] @returns {string[]} */
function closeLines(lines, { from = [], graph, parked = [], deny = [], log = () => {}, label = 'installed-only' } = {})
{
    if (!graph || !graph.catalog) { log(`${label}: closure skipped - no dependency graph in this source`); return [...lines]; }
    const { computeClosure, findUnknownNames, dropUnknownNames, categoryOf } = require('../stack-select-command.mts');
    /** @type {Record<string, ClosureLayer>} */
    const key = { skill: 'skills', agent: 'agents', rule: 'rules', mcp: 'mcps', plugin: 'plugins' };
    /** @type {Record<ClosureLayer, string[]>} */
    const raw = { skills: [], agents: [], rules: [], mcps: [], plugins: [] };
    for (const l of from) { const [cat, ...rest] = /** @type {[string, ...string[]]} */ (String(l).split(' ')); if (key[cat]) raw[key[cat]].push(rest.join(' ')); }
    const unknown = findUnknownNames(graph, raw);
    const known = unknown.length ? dropUnknownNames(raw, unknown) : raw;
    // The user's own off-state wins over a requirement: a parked entry stays parked and a denied seat
    // stays denied - left out and said so, never switched back on behind them. A left-out item's own
    // requirements go with it: its node is blanked and the closure recomputed until nothing new is
    // left out.
    const { placement } = require('../plugin-placement.mts');
    const place = placement();
    const off = new Set(parked);
    const denied = new Set((Array.isArray(deny) ? deny : []).map(stackSeat).filter(Boolean));
    /** @param {string} category @param {string} name @returns {string | null} */
    const offReason = (category, name) =>
    {
        const kind = `${category}s`;
        const home = category === 'skill' || category === 'agent' ? homeOf(place, /** @type {ItemKind} */ (kind), name) : null;
        if (home && off.has(home)) return `its entry ${home} is parked here`;
        if (category === 'agent' && denied.has(name)) return 'switched off in permissions.deny';
        return null;
    };
    /** @type {Map<string, { category: string, why: string, reason: string }>} */
    const left = new Map();
    let g = graph;
    let closure = computeClosure(g, known);
    for (;;)
    {
        let grew = false;
        for (const [name, why] of Object.entries(closure.reasons))
        {
            const category = categoryOf(closure, name);
            const reason = offReason(category, name);
            if (reason && !left.has(name)) { left.set(name, { category, why, reason }); grew = true; }
        }
        if (!grew) break;
        /** @param {'skills' | 'agents'} kind @param {{ mcps: string[], plugins: string[], skills?: string[], agents?: string[] }} empty @returns {Record<string, GraphNode>} */
        const blank = (kind, empty) => /** @type {Record<string, GraphNode>} */ (Object.fromEntries(Object.entries(g[kind]).map(([n, node]) => [n, left.has(n) ? empty : node])));
        g = { ...g, skills: blank('skills', { mcps: [], plugins: [] }), agents: blank('agents', { skills: [], agents: [], mcps: [], plugins: [] }) };
        closure = computeClosure(g, known);
    }
    const out = [...lines];
    for (const [name, { category, why, reason }] of left)
        if (!out.includes(`${category} ${name}`)) log(`${label}: required: ${category} ${name} - ${why}; left out, ${reason}`);
    for (const [name, why] of Object.entries(closure.reasons))
    {
        const line = `${categoryOf(closure, name)} ${name}`;
        if (left.has(name) || out.includes(line)) continue;
        out.push(line);
        log(`${label}: required: ${line} - ${why}`);
    }
    return out;
}

// E-batch O4: install takes a --selection file as the walk wrote it, already closed - a hand-written partial one was applied
// as given and closed only by the next update's read-back. It is closed here from its own picks, each line it adds said
// once; the walk's own selection gains nothing (computeClosure is what wrote it), so the pass is idempotent.
/** @param {string[]} lines @param {{ graph?: Graph | null | undefined, log?: Logger | undefined }} [options] @returns {string[]} */
function closeSelection(lines, { graph, log = () => {} } = {})
{
    const picks = lines.map((l) => String(l).trim()).filter((l) => /^(?:skill|agent|rule|mcp|plugin) \S/.test(l));
    if (!graph || !graph.catalog) return [...lines];
    return closeLines(lines, { from: picks, graph, log, label: 'selection' });
}

// `--drop`: the items the user switched off (configure's drop, update carrying a renamed item's
// off-state onto its new name), removed after the closure. Dropping the last hook line keeps the
// hooks answered as `hook none` - no hook line at all would read as 'every hook'.
/** @param {string[]} lines @param {string[]} [drop] @param {Logger} [log] @returns {string[]} */
function dropLines(lines, drop = [], log = () => {})
{
    const had = lines.some((l) => l.startsWith('hook '));
    const out = lines.filter((l) => { const gone = drop.includes(l); if (gone) log(`installed-only: dropping ${l} - named by --drop`); return !gone; });
    if (had && !out.some((l) => l.startsWith('hook '))) out.push('hook none');
    return out;
}

// configure and validate read the install through this, never by hand: the read-back the update
// itself would write back, as the inventory JSON their walk takes (`stack-select --installed`). A
// hand inventory unioned what the entries CARRY without the denied seats, so every configure run
// switched them back on. A plugin the listing shows disabled is the third state validate keeps
// apart - parked, neither installed nor absent.
//
// `pluginCatalog` is every plugin the catalog names, the core's companions included: an
// enabled one is installed whatever the selection says (a companion every run adds, or an optional
// pick the user installed - kept, never removed), or an
// unchanged walk would add it back on every run. `leftOut` is what the user switched off - the
// seats denied, the items of a parked entry - so the walk's closure cannot quietly turn it back on.
// A disabled claude-hud is parked but gets no DISABLED row: that row's accept action is an enable,
// and the user's off wins for it (plugins.js USER_OFF_WINS).
/** @param {{ lists: Lists, listing?: PluginRow[] | undefined, answered: { hooks: boolean, agents: boolean }, pluginCatalog?: string[] | undefined, leftOut?: string[] | undefined }} options */
function planInventory({ lists, listing = [], answered, pluginCatalog = [], leftOut = [] })
{
    /** @param {string[]} xs @returns {string[]} */
    const uniq = (xs) => [...new Set(xs)];
    const rowOf = new Map(listing.map((r) => [r.name, r]));
    const picked = uniq([...(lists.plugins || []).map(nameOfPlugin), ...pluginCatalog.filter((n) => rowOf.has(n) && rowOf.get(n)?.enabled)]);
    return {
        skills: uniq((lists.skills || []).map(nameOfSkill)),
        agents: uniq((lists.agents || []).map(nameOfFile)),
        rules: uniq((lists.rules || []).map(nameOfFile)),
        hooks: uniq((lists.hooks || []).map(nameOfFile)),
        mcps: uniq((lists.mcps || []).map(nameOfMcp)),
        plugins: picked.filter((n) => rowOf.has(n) && rowOf.get(n)?.enabled).map((n) => ({ name: n, scope: rowOf.get(n)?.scope })),
        plugins_disabled: listing.filter((r) => !rowOn(r) && !USER_OFF_WINS.includes(r.name)).map((r) => r.name),
        parked_plugins: pluginCatalog.filter((n) => rowOf.has(n) && !rowOf.get(n)?.enabled),
        left_out: leftOut,
        scopes: itemScopes(listing),
        answered,
    };
}

// 2.2.0: where each installed OPTIONAL item lives now (args.js SCOPED_ITEMS) - `global` for a user-scope row, every
// project on the account, `project` and `local` for this project's own, `managed` for the admin's (shown, never
// moved) - so the walk shows it and offers the move as `--scope-of <item>=<global|project|local>`. An item at
// several reads its narrowest: that row is the one this project loads.
/** @param {{ name: string, version?: string | undefined, scope?: string | undefined }[]} [listing] @returns {Record<string, string>} */
function itemScopes(listing = [])
{
    const { SCOPED_ITEMS } = require('./args.mts');
    const { scopeRank } = require('./plugins-command.mts');
    /** @param {string | undefined} scope @returns {string} */
    const label = (scope) => (scope === 'user' ? 'global' : scope === 'local' || scope === 'managed' ? scope : 'project');
    /** @param {string | undefined} scope @returns {number} */
    const rank = (scope) => scopeRank(scope === 'global' ? 'user' : scope);
    /** @type {Record<string, string>} */
    const out = {};
    for (const r of listing)
    {
        if (!SCOPED_ITEMS.includes(r.name) || !r.version) continue;
        const here = label(r.scope);
        if (!out[r.name] || rank(here) < rank(out[r.name])) out[r.name] = here;
    }
    return out;
}

// What the user switched off, as selection lines: every item a parked stack entry carries, and
// every shipped or retired seat `permissions.deny` names under a stack entry. The closure never crosses either.
/** @param {{ parked?: string[] | undefined, deny?: unknown, seats?: readonly (string | null)[] | null | undefined }} options @returns {string[]} */
function leftOut({ parked = [], deny = [], seats = null })
{
    const { placement } = require('../plugin-placement.mts');
    const place = placement();
    /** @type {string[]} */
    const out = [];
    for (const name of parked)
    {
        const entry = place.plugins[name];
        if (!entry) continue;
        for (const s of entry.skills) out.push(`skill ${s}`);
        for (const a of entry.agents) out.push(`agent ${a}`);
    }
    // `seats` (the shipped, retired and renamed seat names) keeps a row that names no seat of ours - the user's own - out of the list.
    for (const seat of (Array.isArray(deny) ? deny : []).map(stackSeat).filter(Boolean)) if (!seats || seats.includes(seat)) out.push(`agent ${seat}`);
    return [...new Set(out)];
}

// The stack entries a --drop took out of the plugin set (`before` / `after` are selection-plugins
// sets), matched to the ENABLED listing rows, in the order the CLI accepts a disable: an entry goes only
// once nothing still queued depends on it.
//
// The core (the hooks ride it) is never queued: a drop of it is refused before it gets here anyway.
const NEVER_DISABLED = new Set([BRAND.core]);
/** @param {{ before: string[], after: string[], listing?: PluginRow[] | undefined, deps?: Record<string, string[] | undefined> | undefined, marketplace?: string | undefined }} options @returns {PluginRow[]} */
function droppedEntries({ before, after, listing = [], deps = {}, marketplace })
{
    const gone = new Set(before.filter((n) => !after.includes(n)));
    const queue = listing
        .filter((r) => r.marketplace === marketplace && r.enabled && !NEVER_DISABLED.has(r.name) && gone.has(r.name))
        .sort((a, b) => a.name.localeCompare(b.name));
    /** @type {PluginRow[]} */
    const out = [];
    while (queue.length)
    {
        const i = queue.findIndex((r) => !queue.some((o) => o !== r && (deps[o.name] || []).includes(r.name)));
        out.push(...queue.splice(i < 0 ? 0 : i, 1));
    }
    return out;
}

// The always-on rules and skills are locked: the read-back adopts them whatever the disk says, so a drop of one would
// come straight back on the next update. One home for the installer's drop refusal and stack-select's `locked` rows.
/** @param {Record<string, string[] | undefined> | null | undefined} always @returns {Set<string>} */
function lockedLines(always)
{
    /** @param {string} k @returns {string[]} */
    const list = (k) => (always && Array.isArray(always[k]) ? always[k] : []);
    return new Set([...list('rules').map((n) => `rule ${n}`), ...list('skills').map((n) => `skill ${n}`), ...LOCKED_HOOKS.map((n) => `hook ${n}`)]);
}

module.exports = {
    LOCKED_HOOKS,
    lockedLines, addLines, closeLines, closeSelection, dropLines, dropFormerPicks, renamedTo, renameLines, renamePicked, renameDeny, moveGeneratedRules, awarenessDocs, respellRenamed, respellOwnPlan, respellOwnApply, foreignRefFiles, respellRosterSeats, respellDocsRoot, generatedRules, instructionFiles, parseSelection, applySelection, renderPlan, deriveFromDisk, hasInstall,
    adoptHooks, adoptAlways, readBack, planInventory, itemScopes, leftOut, droppedEntries, CATEGORY, RULE_EXCLUDE, HOOK_EXCLUDE, GENERATED_RULES, GENERATED_FILES, FORMER_PLUGINS,
};
