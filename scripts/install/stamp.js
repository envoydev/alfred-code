// @ts-check
'use strict';
// THE INSTALL STAMP - the revision every artifact of this install was copied from.
//
// `/alfred-code:configure` diffs it against `main` to say what an update would bring, and
// `--installed-only` reads two of its lines to tell a DROPPED item from one that did not exist yet.
// That second job is why the stamp records more than a SHA.
//
// The rule that matters most: NO SHA MEANS NO STAMP. When no source resolved this run - the archive
// download and the clone both failed, and every step fail-softly kept its existing copy - stamping
// would claim an install that did not happen. A wrong stamp is worse than none, because the next
// configure reads it as truth and reports the wrong diff, so a previous stamp is left untouched.
//
// `shipped-hooks` is the hook FILE names this RELEASE ships - the catalog, one entry per file and
// not per matcher, never this run's subset. On disk a hook the user dropped through configure and a
// hook that did not exist when this install was made look identical; only the second may be
// adopted, and this line is the only thing that can tell them apart.
//
// `hooks-route` is `copy` or `plugin`: how THIS run delivered the hooks. On the copy route no stack
// hook on disk means the user kept none only if the copy route made that disk - a plugin-route stint
// leaves the same empty folder - so the None is read back from this line alone. A stamp without it (1.x,
// or 2.0.0 before it) is an unknown route, never a None.
//
// `seats-route` is `library`, `copy` or `plugin`: how THIS run delivered the seats. `library` (the plugin
// routes since seats left the core) copies each picked seat into the store and links it, like a skill, with
// no deny row; `copy` is the full copy route's own copies; `plugin` is what a stamp from a release whose core
// carried every seat reads (each unpicked one denied). The next `--installed-only` reads the seats back by it -
// off the disk on `library` and `copy`, off the core minus the denied on `plugin` (a stamp this release never
// writes) - and a stamp WITHOUT the line is from before 2.1.0, when the core carried only the
// always closure and every other seat was a library copy (derive-state readInstalled's `core`).
//
// `picked-skills` / `picked-agents` are the skills and seats this run installed. The next
// `--installed-only` reads the plugin state back through THAT release's placement, so an item a
// release moved into an entry this project has not enabled would drop out; these two lines carry it
// across (derive-state's `stampCarried`, which honours a parked entry and a denied seat).
//
// The browser-engine lines (`control-engines` / `control-enabled`, and their `browser-` / `playwright-` spellings),
// `mcp-held` and `installed-always-mcps` are no longer written (2.10.1: the stack ships no MCP server); a stamp an
// earlier release wrote still carries them, and the next write drops them.
//
// `stood-down` is what the full copy route switched off in THIS project (M9, R132) - `<scope>:<spec>`
// each, the scope the disable was written at (a user-scope row is switched off at project scope, I2).
// The settings file cannot tell that off from the user's own /plugin disable, so this line is the only
// reason a switch back enables the core: it lists what is still owed and is gone once it is enabled.
//
// `tool-ignores` is each project tool ignore file the run keeps the data root's line in (tool-ignores.mts,
// `<file>=created|appended`): what tells a block the user took out from one never written, and a file the stack made.
//
// `mcp-denied` is each `deniedMcpServers` serverName entry the stack wrote (`<file scope>:<name>`, `local` for
// settings.local.json, `project` for settings.json): a configure drop of a server the stack registered at a BROADER
// scope switches it off for this scope alone (code.claude.com/docs/en/managed-mcp - the denylist merges from every
// settings scope). The file cannot tell that entry from the user's own, so this line is what a later run lifts when
// the server is picked again, and what uninstall lifts.
//
// The data root is always `.alfred`, so no run writes a data line. An older stamp's `data-root:` (a custom root that
// release left in effect) and `data-pending:` (`sensitive <from> -> <to>`, a secrets file it could not move) are still
// read - they name what the next update carries into `.alfred` (scripts/install/fixed-root.mts).
//
// `initialised` is the one line only /alfred-code:init writes (its bootstrap phase): a date. A fresh install writes `pending`, every
// later run carries the value forward, and nothing but init turns `pending` into a date - so an update
// between setup and init cannot flip the router past init (Task 18a I1). A stamp from before the line reads `pending`:
// Claude's own memory switch was its sign while the stack shipped a memory server, and says nothing since 2.10.1.
//
// The `managed-*` lines are THE LEDGER (R10): what the run MANAGES beyond the library copies, so an
// update removes exactly what the last run wrote and this release no longer writes, and uninstall
// removes exactly what the stack put here - never the user's own key, hook or server. `managed-env` is
// `<file>:<KEY>=<sha256 of the value written>` per settings file; `managed-deny` the permissions.deny
// entries, `<file>:<entry>`; `managed-hooks` the copy route's hook wirings, `<file>:<hook file>:<sha256
// of event, matcher and command>`; `managed-mcp` the .mcp.json entries, `<name>=<sha256 of the entry>`,
// and the copy route's local- and user-scope registrations as `<scope>:<name>=<sha256 of the entry the
// account file holds>` (`mcpAt` - uninstall removes the local ones and prints the user-scope ones);
// `managed-files` every copy outside the library (the hook engines, the copy route's hooks, skills and seats,
// and a seeded `.claude/AGENTS.md` until it is filled in), `<kind>/<name>=<sha256>`; `managed-settings`
// the other settings keys it seeded, `<file>:attribution.<key>=<sha256 of the JSON value>`. A value whose
// hash no longer matches was changed by hand since: it is the user's from then on, kept and logged. A
// stamp with none of the lines (an older release) is the one case the old heuristics still answer; a
// project with no stamp at all has managed nothing yet (emptyLedger), so nothing already there is adopted.
//
// `installed-always-rules` records what the locked baseline actually CARRIES as the run ends, never what
// shipped.
/** @typedef {Record<string, Record<string, string>>} HashByFile */
/** @typedef {{ file: string, entry: string }} DenyRow */
/** @typedef {{ file: string, hook: string, id: string }} HookRow */
/** @typedef {{ env: HashByFile, deny: DenyRow[], hooks: HookRow[], mcp: Record<string, string>, mcpAt: HashByFile, files: Record<string, string>, settings: HashByFile, account?: HashByFile, workspaceMcp?: HashByFile, workspaceWrap?: HashByFile }} Ledger */
/** @typedef {{ env: HashByFile | null, deny: DenyRow[] | null, hooks: HookRow[] | null, mcp: Record<string, string> | null, mcpAt: HashByFile | null, files: Record<string, string> | null, settings: HashByFile | null, account?: HashByFile, workspaceMcp?: HashByFile, workspaceWrap?: HashByFile }} LedgerRead */
/** @typedef {{ scope: string, spec: string }} StoodDown */
/** @typedef {{ scope: string, name: string }} McpDenied */
/** @typedef {{ path: string, kind: string, hash?: string | undefined }} LinkRow */
/** @typedef {{ skills?: Record<string, string | null> | undefined, agents?: Record<string, string | null> | undefined, rules?: Record<string, string | null> | undefined }} LibraryHashes */
/** @typedef {{ sha: string, repoUrl: string, ref: string, dir: string }} StampSource */
/** @typedef {{ hooks: Set<string>, skills: Set<string>, agents: Set<string>, rules: Set<string>, renamedSkills: Record<string, string>, renamedAgents: Record<string, string> }} StackNamesShape */
/**
 * The fields of the stamp text, as renderStamp lays them out.
 * @typedef {object} StampFields
 * @property {string} repoUrl
 * @property {string} ref
 * @property {string} sha
 * @property {string} version
 * @property {string} installed
 * @property {number | undefined} [installedMs]
 * @property {string} action
 * @property {string} scope
 * @property {string | undefined} [initialised]
 * @property {string[]} hooks
 * @property {string | null | undefined} [hooksRoute]
 * @property {string | null | undefined} [seatsRoute]
 * @property {string[]} alwaysRules
 * @property {{ skills?: string[] | undefined, agents?: string[] | undefined } | undefined} [picked]
 * @property {StoodDown[] | undefined} [stoodDown]
 * @property {McpDenied[] | undefined} [mcpDenied]
 * @property {Record<string, string> | undefined} [toolIgnores]
 * @property {LibraryHashes | undefined} [library]
 * @property {Partial<Ledger> | null | undefined} [ledger]
 * @property {{ secrets?: { by: string | null } | null } | null | undefined} [data]
 * @property {string | undefined} [instructionsFile]
 * @property {string[] | null | undefined} [ownPicks]
 * @property {string[] | null | undefined} [ownEnv]
 * @property {string | undefined} [instructionsBoth]
 * @property {string | undefined} [memoryLift]
 * @property {string[] | undefined} [untrackTold]
 * @property {string[] | undefined} [answeredEnv]
 * @property {string[] | undefined} [toldTracked]
 * @property {string[] | undefined} [createdDirs]
 * @property {LinkRow[] | undefined} [links]
 * @property {string[] | undefined} [memberPicks]
 * @property {string[] | undefined} [keptOnly]
 */
/**
 * What writeStamp takes: the fields renderStamp lays out, in the shape the installer holds them.
 * @typedef {object} WriteStampOptions
 * @property {StampSource | null | undefined} source
 * @property {string} action
 * @property {string} scope
 * @property {string | undefined} [configDir]
 * @property {string} projectRoot
 * @property {Array<string | { file?: unknown }> | null | undefined} [hooksCatalog]
 * @property {string | null | undefined} [hooksRoute]
 * @property {string | null | undefined} [seatsRoute]
 * @property {StampFields['picked']} [picked]
 * @property {StampFields['stoodDown']} [stoodDown]
 * @property {StampFields['mcpDenied']} [mcpDenied]
 * @property {StampFields['toolIgnores']} [toolIgnores]
 * @property {StampFields['library']} [library]
 * @property {StampFields['ledger']} [ledger]
 * @property {StampFields['data']} [data]
 * @property {string | undefined} [initialised]
 * @property {string | undefined} [instructionsFile]
 * @property {string[] | null | undefined} [ownPicks]
 * @property {string[] | null | undefined} [ownEnv]
 * @property {string | undefined} [instructionsBoth]
 * @property {string | undefined} [memoryLift]
 * @property {string[] | undefined} [untrackTold]
 * @property {string[] | undefined} [answeredEnv]
 * @property {string[] | undefined} [toldTracked]
 * @property {string[] | undefined} [createdDirs]
 * @property {LinkRow[] | undefined} [links]
 * @property {string[] | undefined} [memberPicks]
 * @property {string[] | undefined} [keptOnly]
 * @property {string | undefined} [version]
 * @property {Date | undefined} [now]
 * @property {((line: string) => void) | undefined} [log]
 * @property {((line: string) => void) | undefined} [note]
 */

const { exitUnderFloor } = require('./node-floor.js');
if (require.main === module) exitUnderFloor(process.versions.node);
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { stampFile } = require('./brand.mts');
// Fix round 1: inlined rather than `require('../derive-state.js')` - that module pulls in
// selection-plugins.js, plugin-placement.js, install/manifest.mts, hook-prelude.mts and install/
// plugins.js, a heavy graph for a one-line splitter, and every consumer of stamp.js (library-
// stamp.js's SessionStart hook included) would have had to ship the whole chain just to get this.
// Kept identical to derive-state.js's own copy (scripts/derive-state.js:200) - a drift there is a
// drift here.
/** @param {unknown} entry */
const splitPick = (entry) => { const [name, home = ''] = String(entry).split('@'); return { name, home: home || null }; };

const { readJson, parseJson } = require('./json-file.mts');

// N1 (R58 fix round 2, security): a stamp is a project file a clone can fill with ANY text, so a
// name it records - a skill, a seat or a rule - is validated before it ever reaches a path join, a
// copy, a printed 'rm -rf' or a selection line: library-check.js's rows,
// library-stamp.js's session echo, derive-state.js's stampCarried. One path segment, the shape the
// installer itself gives an item name (lowercase letters, digits, dot, underscore, hyphen, starting
// with a letter or digit); never empty, never '.' or '..', no '/' or '\'. The regex alone already
// excludes a traversal segment, but the containment check is what actually gates behaviour - a name
// that passes the shape check is checked AGAIN after joining, so a resolved path landing anywhere
// but directly inside the dir it was joined into is rejected too. With no dir (a name that becomes
// a selection line, not a path) the shape check is the whole test.
const ITEM_NAME = /^[a-z0-9][a-z0-9._-]*$/;
/**
 * @param {unknown} name
 * @param {string} [dir]
 */
function validItemName(name, dir)
{
    if (typeof name !== 'string' || name === '.' || name === '..' || !ITEM_NAME.test(name)) return false;
    if (dir === undefined) return true;
    const base = path.resolve(dir);
    return path.dirname(path.resolve(base, name)) === base;
}

// One entry per hook FILE, in first-seen order, `.js` dropped - the spelling the stamp has always
// used and the one `--installed-only` matches against.
/**
 * @param {Array<string | { file?: unknown }> | null | undefined} hooksCatalog
 * @returns {string[]}
 */
function shippedHooks(hooksCatalog)
{
    /** @type {string[]} */
    const seen = [];
    for (const row of hooksCatalog || [])
    {
        const name = /** @type {string} */ (String(/** @type {{ file?: unknown }} */ (row).file ?? row).split('::')[0]).replace(/\.js$/, '');
        if (name && !seen.includes(name)) seen.push(name);
    }
    return seen;
}

/** @param {{ recommendations: string, rulesDir?: string | string[] | undefined }} options */
function installedAlways({ recommendations, rulesDir })
{
    const always = (readJson(recommendations).always) || {};
    const list = (/** @type {unknown} */ x) => (Array.isArray(x) ? x : []);
    return { rules: list(always.rules).filter((r) => /** @type {string[]} */ ([]).concat(rulesDir || []).some((d) => fs.existsSync(path.join(d, `${r}.md`)))) };
}

// --- the ledger (R10) ----------------------------------------------------------------------------
const valueHash = (/** @type {unknown} */ value) => crypto.createHash('sha256').update(String(value)).digest('hex');
// An object with its keys sorted at every level, so one entry hashes the same whatever order a writer
// (the CLI, the verify pass) put its keys in.
/** @param {unknown} v @returns {unknown} */
const stable = (v) => (Array.isArray(v) ? v.map(stable)
    : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, stable(/** @type {Record<string, unknown>} */ (v)[k])])) : v);
const entryHash = (/** @type {unknown} */ entry) => valueHash(JSON.stringify(stable(entry)));
// `.variables` (workspace roles and variables, D5): the stack's variables moved there in 3.0.0, their env rows with them.
const LEDGER_FILES = ['settings.json', 'settings.local.json', '.variables'];
const HEX = /^[0-9a-f]{64}$/;
const ENV_KEY = /^[A-Z][A-Z0-9_]*$/;
const FILE_KINDS = ['hooks', 'skills', 'agents'];
// The copies that sit directly in .claude: the seeded AGENTS.md (a 2.1.6 ledger still names it CLAUDE.md - read, never written),
// the full copy route's serena context (I12) and the rules canary, the one rules row.
const ROOT_FILES = ['AGENTS.md', 'CLAUDE.md', 'navigation-context.yml', '.gitignore', 'rules/alfred-rules.md'];
// A model id holds no dot, so its window's dotted path (settings.js compactAt) splits back into three keys; custom memory's
// switch-off is a top-level key.
// A workspace row is one MEMBER of an array (settings.js syncMembers), keyed by the member's own hash, so two members never
// share a ledger key. A key of an object (settings-keys.js, `skillOverrides{<hash of the key>}`) is a row the same way.
// until 4.0.0: the modelSettings.<id>.autoCompactWindow rows stay readable so a later release can take ledgered windows back.
const SETTINGS_PATH = /^(?:attribution\.(?:commit|pr|sessionUrl)|worktree\.baseRef|modelSettings\.[a-z0-9][a-z0-9-]{0,99}\.autoCompactWindow|autoMemoryEnabled|autoMemoryDirectory|(?:claudeMdExcludes|permissions\.additionalDirectories|permissions\.deny|disabledMcpjsonServers)\[[0-9a-f]{64}\]|skillOverrides\{[0-9a-f]{64}\})$/;
const MCP_SCOPES = ['local', 'user'];
// Workspace layering (spec 2.2): the one account settings key D5 writes, the MCP rows a child copies from its root
// (release 2) and the wraps it put in place of a registration, each by scope.
const ACCOUNT_FILES = ['settings.json'];
const ACCOUNT_KEYS = ['pluginConfigs.cc-plugin-agents-md@builtin.options.instructionFiles'];
const WRAP_SCOPES = ['local', 'project', 'user'];
// A server name in those two kinds follows Claude Code's own rule (plan R5) - an item name's lowercase rule would drop a
// copy of `GitHub` or `my_server` from the ledger.
const SERVER_NAME = /^[A-Za-z0-9_-]+$/;
const validServerName = (/** @type {unknown} */ name) => typeof name === 'string' && SERVER_NAME.test(name);
/** @returns {Ledger} */
const emptyLedger = () => ({ env: {}, deny: [], hooks: [], mcp: {}, mcpAt: {}, files: {}, settings: {} });

// The `managed-settings` line's value: every settings row of both settings files, `<file>:<row>=<hash>`. renderLedger writes
// it, and workspace.js refreshBelow re-renders a child's line through it, so the two never spell a row apart.
/** @param {HashByFile | null | undefined} settings */
function settingsLine(settings)
{
    return Object.entries(settings || {}).flatMap(([file, keys]) => Object.entries(keys || {}).map(([n, h]) => `${file}:${n}=${h}`)).join(',');
}

/** @param {Partial<Ledger>} ledger */
function renderLedger(ledger)
{
    const { env = {}, deny = [], hooks = [], mcp = {}, mcpAt = {}, files = {}, settings = {}, account = {}, workspaceMcp = {}, workspaceWrap = {} } = ledger;
    const pairs = (/** @type {Record<string, string> | null | undefined} */ map) => Object.entries(map || {}).map(([n, h]) => `${n}=${h}`);
    const scoped = (/** @type {HashByFile | null | undefined} */ map) => Object.entries(map || {}).flatMap(([at, keys]) => pairs(keys).map((kv) => `${at}:${kv}`));
    // The workspace kinds write a line only when they hold a row, so a standalone stamp stays byte for byte as before.
    const optional = /** @type {Array<[string, string[]]>} */ ([['managed-account', scoped(account)], ['workspace-mcp', scoped(workspaceMcp)], ['workspace-wrap', scoped(workspaceWrap)]])
        .filter(([, rows]) => rows.length).map(([key, rows]) => `${key}: ${rows.join(',')}`);
    return [
        `managed-env: ${Object.entries(env).flatMap(([file, keys]) => pairs(keys).map((kv) => `${file}:${kv}`)).join(',')}`,
        `managed-deny: ${deny.map((d) => `${d.file}:${d.entry}`).join(',')}`,
        `managed-hooks: ${hooks.map((h) => `${h.file}:${h.hook}:${h.id}`).join(',')}`,
        `managed-mcp: ${[...pairs(mcp), ...Object.entries(mcpAt || {}).flatMap(([scope, map]) => pairs(map).map((kv) => `${scope}:${kv}`))].join(',')}`,
        `managed-files: ${pairs(files).join(',')}`,
        `managed-settings: ${settingsLine(settings)}`,
        ...optional,
    ];
}

// The ledger a stamp recorded, each kind null when its line is absent; null as a whole when the stamp
// has no ledger line at all (no stamp, or one from before R10). Every entry is checked against the
// shape the installer writes and dropped otherwise (the N1 rule: a clone can fill a stamp with any
// text, and these names reach path joins and settings writes).
/**
 * @param {string | null} file
 * @returns {LedgerRead | null}
 */
function readLedger(file)
{
    let text = '';
    try { text = fs.readFileSync(/** @type {string} */ (file), 'utf8'); } catch { return null; }
    if (!/^(?:managed-(?:env|deny|hooks|mcp|files|settings|account)|workspace-(?:mcp|wrap)):/m.test(text)) return null;
    const items = (/** @type {string} */ key) =>
    {
        const m = new RegExp(`^${key.includes('-') ? key : `managed-${key}`}: ?(.*)$`, 'm').exec(text);
        return m ? /** @type {string} */ (m[1]).split(',').map((s) => s.trim()).filter(Boolean) : null;
    };
/** @param {string} s @param {string} sep @returns {[string, string]} */
    const cut = (s, sep) => { const i = s.indexOf(sep); return i < 0 ? [s, ''] : [s.slice(0, i), s.slice(i + 1)]; };
    /** @type {LedgerRead} */
    const out = { env: null, deny: null, hooks: null, mcp: null, mcpAt: null, files: null, settings: null };
    const perFile = (/** @type {string} */ kind, /** @type {RegExp} */ valid) =>
    {
        const list = items(kind);
        if (!list) return null;
        /** @type {HashByFile} */
        const map = {};
        for (const item of list)
        {
            const [f, rest] = cut(item, ':');
            const [key, hash] = cut(rest, '=');
            if (LEDGER_FILES.includes(f) && valid.test(key) && HEX.test(hash)) (map[f] ||= {})[key] = hash;
        }
        return map;
    };
    out.env = perFile('env', ENV_KEY);
    out.settings = perFile('settings', SETTINGS_PATH);
    const deny = items('deny');
    if (deny) out.deny = deny.map((item) => { const [f, entry] = cut(item, ':'); return { file: f, entry }; })
        .filter((d) => LEDGER_FILES.includes(d.file) && d.entry);
    const hooks = items('hooks');
    if (hooks) out.hooks = hooks.map((item) => { const [f, rest] = cut(item, ':'); const [hook, id] = cut(rest, ':'); return { file: f, hook, id }; })
        .filter((h) => LEDGER_FILES.includes(h.file) && validItemName(h.hook) && HEX.test(h.id));
    const mcp = items('mcp');
    if (mcp) out.mcp = Object.fromEntries(mcp.map((item) => cut(item, '=')).filter(([n, h]) => validItemName(n) && HEX.test(h)));
    if (mcp)
    {
        out.mcpAt = {};
        for (const item of mcp)
        {
            const [scope, rest] = cut(item, ':');
            const [n, h] = cut(rest, '=');
            if (rest && MCP_SCOPES.includes(scope) && validItemName(n) && HEX.test(h)) (out.mcpAt[scope] ||= {})[n] = h;
        }
    }
    const files = items('files');
    if (files) out.files = Object.fromEntries(files.map((item) => cut(item, '=')).filter(([rel, h]) =>
    {
        const parts = rel.split('/');
        return HEX.test(h) && (ROOT_FILES.includes(rel) || (parts.length === 2 && FILE_KINDS.includes(/** @type {string} */ (parts[0])) && validItemName(parts[1])));
    }));
    // The workspace kinds join the read only where their line is present.
    const scopedRows = (/** @type {string} */ key, /** @type {string[]} */ scopes, /** @type {(name: string) => boolean} */ valid) =>
    {
        const list = items(key);
        if (!list) return undefined;
        /** @type {HashByFile} */
        const map = {};
        for (const item of list)
        {
            const [at, rest] = cut(item, ':');
            const [name, hash] = cut(rest, '=');
            if (scopes.includes(at) && valid(name) && HEX.test(hash)) (map[at] ||= {})[name] = hash;
        }
        return map;
    };
    const account = scopedRows('account', ACCOUNT_FILES, (k) => ACCOUNT_KEYS.includes(k));
    const workspaceMcp = scopedRows('workspace-mcp', MCP_SCOPES, validServerName);
    const workspaceWrap = scopedRows('workspace-wrap', WRAP_SCOPES, validServerName);
    if (account) out.account = account;
    if (workspaceMcp) out.workspaceMcp = workspaceMcp;
    if (workspaceWrap) out.workspaceWrap = workspaceWrap;
    return out;
}

// Item 3's phased rename, `secrets: dual <by>`: the run that first wrote it, kept as recorded by every later run - `by`
// null is this run, named by its session id where the caller had one, else by its install time.
const secretsLine = (/** @type {string | null} */ by, /** @type {number | undefined} */ ms) => { const who = by === null ? `run-${ms}` : by; return who ? `secrets: dual ${who}` : 'secrets: dual'; };
// A record line that survives a run (`untrack-told:`, `answered-env:`, `told-tracked:`, `created-dirs:`): sorted, deduped, none when empty.
const recordLine = (/** @type {string} */ key, /** @type {unknown} */ values) =>
{
    const kept = Array.isArray(values) ? [...new Set(values)].filter((v) => v && !/[,\r\n]/.test(v)).sort() : [];
    return kept.length ? [`${key}: ${kept.join(',')}`] : [];
};
/** @param {StampFields} fields */
function renderStamp(fields)
{
    const { repoUrl, ref, sha, version, installed, installedMs, action, scope, initialised, hooks, hooksRoute, seatsRoute, alwaysRules, picked = {}, stoodDown = [], mcpDenied = [], toolIgnores = {}, library = {}, ledger = null, data = null, instructionsFile = '', ownPicks = null, ownEnv = null, instructionsBoth = '', memoryLift = '', untrackTold = [], answeredEnv = [], toldTracked = [], createdDirs = [], links = [], memberPicks = [], keptOnly = [] } = fields;
    const hashes = (/** @type {Record<string, string | null> | null | undefined} */ map) => Object.entries(map || {}).map(([n, h]) => `${n}=${h}`).join(',');
    return [
        '# alfred-code install stamp - machine-local, written by the alfred-code installer.',
        '# The revision every artifact of this install was copied from. To see what changed since:',
        `#   open ${repoUrl}/compare/${sha}...main`,
        '# /alfred-code:configure reports exactly this diff. Then re-run the installer\'s',
        `# '${action}' action (or that skill) to take the changes.`,
        `source: ${repoUrl}`,
        `ref: ${ref}`,
        `sha: ${sha}`,
        `version: ${version}`,
        `installed: ${installed}`,
        ...(Number.isFinite(installedMs) ? [`installed-ms: ${installedMs}`] : []),
        `action: ${action}`,
        `scope: ${scope}`,
        ...(initialised ? [`initialised: ${initialised}`] : []),
        `shipped-hooks: ${hooks.join(',')}`,
        ...(hooksRoute ? [`hooks-route: ${hooksRoute}`] : []),
        ...(seatsRoute ? [`seats-route: ${seatsRoute}`] : []),
        `installed-always-rules: ${alwaysRules.join(',')}`,
        `picked-skills: ${(picked.skills || []).join(',')}`,
        `picked-agents: ${(picked.agents || []).join(',')}`,
        ...(stoodDown.length ? [`stood-down: ${stoodDown.map((e) => `${e.scope}:${e.spec}`).join(',')}`] : []),
        ...(Object.keys(toolIgnores || {}).length ? [`tool-ignores: ${Object.entries(toolIgnores).map(([f, how]) => `${f}=${how}`).join(',')}`] : []),
        ...(mcpDenied.length ? [`mcp-denied: ${mcpDenied.map((e) => `${e.scope}:${e.name}`).join(',')}`] : []),
        ...(data && data.secrets ? [secretsLine(data.secrets.by, installedMs)] : []),
        ...(MEMORY_LIFT_FILES.includes(memoryLift) ? [`memory-lift: pending ${memoryLift}`] : []),
        ...recordLine('untrack-told', untrackTold),
        ...recordLine('answered-env', answeredEnv),
        ...recordLine('told-tracked', toldTracked),
        ...recordLine('created-dirs', createdDirs),
        ...(['agents', 'claude'].includes(instructionsFile) ? [`instructions-file: ${instructionsFile}`] : []),
        ...(Array.isArray(ownPicks) ? [`own-picks: ${[...new Set(ownPicks)].map((l) => l.replace(' ', '/')).sort().join(',')}`] : []),
        ...(Array.isArray(ownEnv) ? [`own-env: ${[...new Set(ownEnv)].sort().join(',')}`] : []),
        ...(instructionsBoth === 'declined' ? ['instructions-both: declined'] : []),
        ...(links.length ? [`links: ${linksValue(links)}`] : []),
        ...(memberPicks.length ? [`member-picks: ${[...new Set(memberPicks)].map((l) => l.replace(' ', '/')).sort().join(',')}`] : []),
        ...(keptOnly.length ? [`kept-only: ${[...new Set(keptOnly)].map((l) => l.replace(' ', '/')).sort().join(',')}`] : []),
        `library-skills: ${hashes(library.skills)}`,
        `library-agents: ${hashes(library.agents)}`,
        `library-rules: ${hashes(library.rules)}`,
        ...(ledger ? renderLedger(ledger) : []),
        '',
    ].join('\n');
}

// T16 (R29): every scope's stamp lives in the PROJECT.
/** @param {{ projectRoot: string, scope?: string | undefined, configDir?: string | undefined }} at */
const stampDir = ({ projectRoot }) => path.join(projectRoot, '.claude');

/** @param {{ projectRoot: string, scope?: string | undefined, configDir?: string | undefined }} at */
function stampPath(at) { return stampFile(stampDir(at)).write; }

// What a run READS: the stamp, or null when there is none. Every reader of the last install goes
// through this; only writeStamp writes.
/** @param {{ projectRoot: string, scope?: string | undefined, configDir?: string | undefined }} at */
function stampFiles(at)
{
    const { read, write } = stampFile(stampDir(at));
    return { read, write };
}

/** @param {WriteStampOptions} opts */
function writeStamp(opts)
{
    const {
        source, action, scope, configDir, projectRoot, hooksCatalog, hooksRoute, seatsRoute, picked, stoodDown, mcpDenied, toolIgnores, library, ledger, data,
        instructionsFile = '', ownPicks = null, ownEnv = null, instructionsBoth = '', memoryLift = '', untrackTold = [], answeredEnv = [], toldTracked = [], createdDirs = [], links = [], memberPicks = [], keptOnly = [], version = '', now = new Date(), log = () => {}, note = () => {},
    } = opts;
    const initialised = opts.initialised || initialisedValue({ claudeDir: stampDir({ projectRoot }) });

    if (!source || !source.sha)
    {
        log('  stamp: skipped - no source revision resolved this run');
        return null;
    }

    const dest = stampPath({ scope, configDir, projectRoot });
    const dir = path.dirname(dest);

    const always = installedAlways({
        recommendations: path.join(source.dir, 'meta', 'recommendations.json'),
        rulesDir: [path.join(projectRoot, '.alfred', 'stack', 'rules'), path.join(projectRoot, '.claude', 'rules')],
    });

    try
    {
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(dest, renderStamp({
            repoUrl: source.repoUrl, ref: source.ref, sha: source.sha, version,
            installed: now.toISOString().replace(/\.\d{3}Z$/, 'Z'), installedMs: now.getTime(),
            action, scope, initialised,
            hooks: shippedHooks(hooksCatalog), hooksRoute, seatsRoute,
            alwaysRules: always.rules, picked, stoodDown, mcpDenied, toolIgnores, library, ledger, data,
            instructionsFile, ownPicks, ownEnv, instructionsBoth, memoryLift, untrackTold, answeredEnv, toldTracked, createdDirs, links, memberPicks, keptOnly,
        }));
    }
    catch (err) { note(`stamp could not be written to ${dest} (${/** @type {Error} */ (err).message})`); return null; }

    log(`  stamp: ${dest} @ ${source.sha.slice(0, 12)}`);
    return dest;
}

// The two picked lines of a stamp. A stamp that carries neither (an older stamp, the shell twin's, no
// stamp) reads as null - it never recorded picks, which is not the same answer as recording none.
/** @param {string | null} file */
function readPicked(file)
{
    let text = '';
    try { text = fs.readFileSync(/** @type {string} */ (file), 'utf8'); } catch { text = ''; }
    if (!/^picked-(skills|agents):/m.test(text)) return null;
    const list = (/** @type {string} */ key) => ((new RegExp(`^${key}: (.*)$`, 'm').exec(text) || [])[1] || '').split(',').map((s) => s.trim()).filter(Boolean);
    return { skills: list('picked-skills'), agents: list('picked-agents') };
}

// Workspace layering (spec 2.2): the picks that are this project's own (`own-picks: <category>/<name>,...`) and the env
// keys it set itself (`own-env:`), each null when the line is absent - no line is the first child run, an empty line
// is an answer. An entry of any other shape is dropped (the N1 rule: a stamp is project text).
const OWN_CATEGORIES = ['skill', 'agent', 'rule', 'hook', 'mcp', 'plugin'];
/** @param {string | null} file @param {string} key */
function lineOf(file, key)
{
    let text = '';
    try { text = fs.readFileSync(/** @type {string} */ (file), 'utf8'); } catch { return null; }
    const m = new RegExp(`^${key}:[ \\t]?(.*)$`, 'm').exec(text);
    return m ? /** @type {string} */ (m[1]).split(',').map((s) => s.trim()).filter(Boolean) : null;
}

/** @param {string | null} file */
function readOwnPicks(file)
{
    const items = lineOf(file, 'own-picks');
    if (!items) return items;
    return items.map((s) => s.split('/')).filter((p) => p.length === 2 && OWN_CATEGORIES.includes(/** @type {string} */ (p[0])) && validItemName(p[1])).map(([c, n]) => `${c} ${n}`);
}

// Workspace stage 3: the links a run made (`links: <kind>/<file>=<symlink|junction|copy>[@<sha256>],...`) and the picks a
// workspace root holds for its members (`member-picks: skill/<name>,...`). An entry of any other shape is dropped (N1).
const linksValue = (/** @type {LinkRow[]} */ record) => record.map((e) => `${e.path}=${e.kind}${e.hash ? `@${e.hash}` : ''}`).join(',');
const readLinks = (/** @type {string | null} */ file) => /** @type {RegExpExecArray[]} */ ((lineOf(file, 'links') || []).map((s) => /^(skills\/([^/=]+)|agents\/([^/=]+?)(?:\.md)?)=(symlink|junction|copy)(?:@([0-9a-f]{64}))?$/.exec(s))
    .filter((m) => m && validItemName(m[2] || m[3]) && (m[4] === 'copy') === Boolean(m[5]))).map((m) => ({ path: /** @type {string} */ (m[1]), kind: /** @type {string} */ (m[4]), hash: m[5] || '' }));
const readPickLine = (/** @type {string | null} */ file, /** @type {string} */ key) =>
{
    const items = lineOf(file, key);
    return items && items.map((s) => s.split('/')).filter((p) => p.length === 2 && ['skill', 'agent', 'rule'].includes(/** @type {string} */ (p[0])) && validItemName(p[1]))
        .map(([c, n]) => `${c} ${n}`);
};
const readMemberPicks = (/** @type {string | null} */ file) => readPickLine(file, 'member-picks');
// The items a root's store holds only for a set-aside child's keep (`kept-only: skill/<name>,...`), a subset of member-picks.
const readKeptOnly = (/** @type {string | null} */ file) => readPickLine(file, 'kept-only');

/** @param {string | null} file */
function readOwnEnv(file)
{
    const items = lineOf(file, 'own-env');
    return items ? items.filter((k) => ENV_KEY.test(k)) : items;
}

// 'declined' when the D5 ask was answered 'Leave it' for this project, else ''.
const readInstructionsBoth = (/** @type {string | null} */ file) => ((lineOf(file, 'instructions-both') || [])[0] === 'declined' ? 'declined' : '');
// True when a join answered between runs left this project's 2.12 values in settings for the next run to prune
// (workspace.js pruneChained under `seeds`); the stamp that run writes carries no such line.
const readJoinPrune = (/** @type {string | null} */ file) => (lineOf(file, 'join-prune') || [])[0] === 'settings';

// One `key: value` line set, replaced or (value null) removed in place, the rest of the stamp left byte for byte - for
// the workspace CLI, which answers an ask between installer runs. A new line goes before `library-skills:`. True when
// the file changed.
/** @param {string} file @param {string} key @param {string | null} value */
function markLine(file, key, value)
{
    let text;
    try { text = fs.readFileSync(file, 'utf8'); } catch { return false; }
    const re = new RegExp(`^${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}:.*(?:\r?\n|$)`, 'm');
    const line = value === null ? '' : `${key}: ${value}\n`;
    let next;
    if (re.test(text)) next = text.replace(re, line);
    else if (value === null) return false;
    else
    {
        const at = text.search(/^library-skills:/m);
        next = at < 0 ? `${text}${text.endsWith('\n') || !text ? '' : '\n'}${line}` : `${text.slice(0, at)}${line}${text.slice(at)}`;
    }
    if (next === text) return false;
    fs.writeFileSync(file, next);
    return true;
}

// I3 (R47): the `scope:` line alone - what `update` with no `--scope` resolves against, since the
// stamp is the only record of what the LAST install actually used (args.js leaves the flag '' rather
// than default it, exactly like docsVersioning/memoryLevel already do).
/** @param {string | null} file */
function readStampScope(file)
{
    let text = '';
    try { text = fs.readFileSync(/** @type {string} */ (file), 'utf8'); } catch { return ''; }
    return ((/^scope: (.*)$/m.exec(text) || [])[1] || '').trim();
}

// The library hashes of a stamp - what each copy held when this install wrote it. Null when the
// stamp has no library lines at all (an older release, the shell twin, no stamp): nothing to
// compare. A stamp with skills/agents but no `library-rules:` line (a pre-R29 release) still reads
// as a stamp - rules just come back empty, so the first update after this release records fresh
// hashes instead of every rule reading as missing or drift.
/** @param {string | null} file */
function readLibrary(file)
{
    let text = '';
    try { text = fs.readFileSync(/** @type {string} */ (file), 'utf8'); } catch { return null; }
    if (!/^library-(skills|agents|rules):/m.test(text)) return null;
    // Review finding 4: the N1 rule - a stamp is project text, and these names reach path joins and the
    // uninstall's removal, so a name of any other shape than the installer's own is dropped here, and
    // counted (`invalid`: library-check reports a corrupted stamp as a finding).
    let invalid = 0;
    const map = (/** @type {string} */ key) => Object.fromEntries(((new RegExp(`^${key}: (.*)$`, 'm').exec(text) || [])[1] || '')
        .split(',').map((s) => s.trim()).filter((s) => s.includes('=')).map((s) => [s.slice(0, s.indexOf('=')), s.slice(s.indexOf('=') + 1)])
        .filter(([name]) => { if (validItemName(name)) return true; invalid += 1; return false; }));
    return {
        version: ((/^version: (.*)$/m.exec(text) || [])[1] || '').trim(),
        skills: map('library-skills'), agents: map('library-agents'), rules: map('library-rules'), invalid,
    };
}

// When the last run wrote the stamp, in ms: its `installed-ms:` line (precise), else - a stamp from before 2.1.6 -
// its whole-second `installed:` line, not precise; NaN when there is neither. The account-file loss check compares a
// CLI backup's own millisecond stamp with it (mcp.accountLoss).
/** @param {string | null} file */
function readInstalledAt(file)
{
    let text = '';
    try { text = fs.readFileSync(/** @type {string} */ (file), 'utf8'); } catch { return { ms: NaN, precise: false }; }
    const exact = Number(((/^installed-ms: (\d+)$/m.exec(text) || [])[1]) || NaN);
    if (Number.isFinite(exact)) return { ms: exact, precise: true };
    return { ms: Date.parse(((/^installed: (.*)$/m.exec(text) || [])[1] || '').trim()), precise: false };
}

// The release the last install recorded (`version:`), or '' - no stamp, or none on it. Read from any
// stamp: the retirements key on it.
/** @param {string | null} file */
function readVersion(file)
{
    let text = '';
    try { text = fs.readFileSync(/** @type {string} */ (file), 'utf8'); } catch { return ''; }
    return ((/^version: (.*)$/m.exec(text) || [])[1] || '').trim();
}

// The route the last run delivered the hooks by - `copy` or `plugin`, else null (no stamp, no line, or
// a value this release does not write).
/** @param {string | null} file */
function readHooksRoute(file)
{
    let text = '';
    try { text = fs.readFileSync(/** @type {string} */ (file), 'utf8'); } catch { return null; }
    const route = ((/^hooks-route: (.*)$/m.exec(text) || [])[1] || '').trim();
    return route === 'copy' || route === 'plugin' ? route : null;
}

// The route the last run delivered the SEATS by - `library`, `copy` or `plugin` - else null: no stamp, or one from
// before 2.1.0 (its core carried the always closure).
/** @param {string | null} file */
function readSeatsRoute(file)
{
    let text = '';
    try { text = fs.readFileSync(/** @type {string} */ (file), 'utf8'); } catch { return null; }
    const route = ((/^seats-route: (.*)$/m.exec(text) || [])[1] || '').trim();
    return route === 'copy' || route === 'plugin' || route === 'library' ? route : null;
}

// The `stood-down` record - [] with no stamp or no line. An entry of any other shape is not ours and is
// dropped, so a hand-edited line can never make a run enable something at a scope it did not name.
const STOOD_DOWN = /^(project|local):([\w.-]+@[\w.-]+)$/;
/** @param {string | null} file */
function readStoodDown(file)
{
    let text = '';
    try { text = fs.readFileSync(/** @type {string} */ (file), 'utf8'); } catch { return []; }
    const m = /^stood-down:(.*)$/m.exec(text);
    if (!m) return [];
    return /** @type {RegExpExecArray[]} */ (/** @type {string} */ (m[1]).split(',').map((s) => STOOD_DOWN.exec(s.trim())).filter(Boolean)).map(([, scope, spec]) => ({ scope, spec }));
}
// The `tool-ignores` record - {} with no stamp or no line; only the files tool-ignores.mts knows, so a hand-edited line
// never names a path the run would write or delete.
/** @param {string | null} file */
function readToolIgnores(file)
{
    let text = '';
    try { text = fs.readFileSync(/** @type {string} */ (file), 'utf8'); } catch { return {}; }
    const m = /^tool-ignores:(.*)$/m.exec(text);
    if (!m) return {};
    const known = require('./tool-ignores.mts').TOOLS.map((t) => t.file);
    return Object.fromEntries(/** @type {RegExpExecArray[]} */ (/** @type {string} */ (m[1]).split(',').map((s) => /^([^=]+)=(created|appended)$/.exec(s.trim())).filter((e) => e && known.includes(/** @type {string} */ (e[1])))).map(([, f, how]) => [f, how]));
}
// The `mcp-denied` record - [] with no stamp or no line; an entry of any other shape is dropped, so a hand-edited
// line never makes a run lift an entry from a file it did not name.
/** @param {string | null} file */
function readMcpDenied(file)
{
    let text = '';
    try { text = fs.readFileSync(/** @type {string} */ (file), 'utf8'); } catch { return []; }
    const m = /^mcp-denied:(.*)$/m.exec(text);
    if (!m) return [];
    return /** @type {RegExpExecArray[]} */ (/** @type {string} */ (m[1]).split(',').map((s) => /^(project|local):(.+)$/.exec(s.trim())).filter((e) => e && validItemName(e[2]))).map(([, scope, name]) => ({ scope, name }));
}
// The data lines - { root: '' when none, pending: [], secrets } with no stamp or none of them. `secrets` is item 3's
// `secrets: dual <by>` as { by } (`by` '' for a bare line), null with none or any other value.
/** @param {string | null} file */
function readDataLines(file)
{
    let text = '';
    try { text = fs.readFileSync(/** @type {string} */ (file), 'utf8'); } catch { return { root: '', pending: [], secrets: null }; }
    const dr = require('../../stack/mcp/data-root.js');
    const dual = /^secrets: *dual(?: +(\S+))? *$/m.exec(text);
    return { root: dr.readRootLine(text), pending: dr.readPending(text), secrets: dual ? { by: dual[1] || '' } : null };
}

// E-batch mcp-A6: `memory-lift: pending <file>` - the 2.10.1 lift of Claude's own memory switch-off could not read that
// settings file, so a later run retries it there whatever the stamp's release (alfred-code.js liftMemorySwitchOff). '' with no
// stamp, no line or a file name that is neither settings file.
const MEMORY_LIFT_FILES = ['settings.json', 'settings.local.json'];
/** @param {string | null} file */
function readMemoryLift(file)
{
    let text = '';
    try { text = fs.readFileSync(/** @type {string} */ (file), 'utf8'); } catch { return ''; }
    const named = (/^memory-lift: *pending +(\S+) *$/m.exec(text) || [])[1] || '';
    return MEMORY_LIFT_FILES.includes(named) ? named : '';
}

// The record lines a run keeps for the next one: [] with no stamp or no line. E-batch ab-C5: `untrack-told: <path>,<path>` -
// the tracked state files under the ignored data root an earlier run named with their `git rm --cached` command
// (docs.migrateLayout), so it names each once.
const recordReader = (/** @type {string} */ key) => (/** @type {string | null} */ file) =>
{
    let text = '';
    try { text = fs.readFileSync(/** @type {string} */ (file), 'utf8'); } catch { return []; }
    const m = new RegExp(`^${key}: *(.*?) *$`, 'm').exec(text);
    return m ? /** @type {string} */ (m[1]).split(',').map((p) => p.trim()).filter(Boolean) : [];
};
const readUntrackTold = recordReader('untrack-told');
const readAnsweredEnv = recordReader('answered-env');
const readToldTracked = recordReader('told-tracked');
const readCreatedDirs = recordReader('created-dirs');

// The instruction file's name the user answered (`instructions-file: agents|claude`) - '' with no stamp, no line or a
// garbage one: an install from 2.9.0 or earlier was never asked, so its first update asks (seeds.instructionsFileLine).
/** @param {string | null} file */
function readInstructionsAnswer(file)
{
    let text = '';
    try { text = fs.readFileSync(/** @type {string} */ (file), 'utf8'); } catch { return ''; }
    return (/^instructions-file: *(agents|claude) *$/m.exec(text) || [])[1] || '';
}

// The name the install works with: the answer, else AGENTS.md.
/** @param {string | null} file */
function readInstructionsFile(file)
{
    return readInstructionsAnswer(file) || 'agents';
}

// NM1 (fix round 3): the full stamp - including this same `hooks-route:` line - is only written once,
// at the very END of a run, after installHooksAndRules has already pruned the OTHER route's copies.
// A run that dies in between (the process killed, a later fail-soft step's uncaught error) leaves the
// route line at whatever the PREVIOUS run wrote, while the files on disk already reflect the NEW
// route - so a copy-route None afterward is read from a folder the interrupted plugin-route run just
// emptied, and every hook goes off. This targeted, best-effort patch of the line ALONE - never the
// whole stamp, whose other fields (picks, library hashes) are not known yet this early - runs BEFORE
// that prune, so an interruption anywhere after it still leaves the route line in sync with the
// prune that is about to happen (or has already happened): a later full writeStamp overwrites it the
// normal way when the run completes cleanly. A run with no stamp yet (a fresh install) has nothing to
// patch - and nothing a prune could make stale either, since there is no PREVIOUS route recorded.
/** @param {string} file @param {string} route */
function markHooksRoute(file, route)
{
    if (!file) return false;
    let text;
    try { text = fs.readFileSync(file, 'utf8'); } catch { return false; }
    const line = `hooks-route: ${route}`;
    const next = /^hooks-route: .*$/m.test(text) ? text.replace(/^hooks-route: .*$/m, line)
        : /^shipped-hooks: .*$/m.test(text) ? text.replace(/^(shipped-hooks: .*)$/m, `$1\n${line}`)
            : `${text.replace(/\n+$/, '')}\n${line}\n`;
    if (next === text) return true;
    try { fs.writeFileSync(file, next); return true; } catch { return false; }
}

// --- initialised (Task 18a I1) -------------------------------------------------------------------
const INIT_LINE = /^initialised: *(.*)$/m;
const isoSeconds = (/** @type {Date} */ d) => d.toISOString().replace(/\.\d{3}Z$/, 'Z');

// The raw value of the stamp's `initialised:` line, or null (no stamp, or one from before the line).
/** @param {string | null} file */
function readInitialised(file)
{
    let text = '';
    try { text = fs.readFileSync(/** @type {string} */ (file), 'utf8'); } catch { return null; }
    const m = INIT_LINE.exec(text);
    return m ? /** @type {string} */ (m[1]).trim() || null : null;
}

const isInitialised = (/** @type {unknown} */ value) => Boolean(value) && value !== 'pending';

// What this run's stamp records: the line carried, else `pending`.
/** @param {{ claudeDir: string }} options */
function initialisedValue({ claudeDir })
{
    const { read } = stampFile(claudeDir);
    return (read && readInitialised(read)) || 'pending';
}

// The account dir - the installer's own rule (alfred-code.js): CLAUDE_CONFIG_DIR, else ~/.claude.
const accountDir = (env = process.env) => env.CLAUDE_CONFIG_DIR
    || path.join(env.HOME || env.USERPROFILE || require('node:os').homedir(), '.claude');

// The checkout that holds this directory's install record - the prelude's own record list over the
// prelude's own checkouts (the dir, its git top level, a worktree's main checkout), so the router and
// the hooks' GATE 4 can never disagree about WHETHER a tree is set up (R90 N2) - or null.
/** @param {string} projectRoot */
function recordCheckout(projectRoot)
{
    const { INSTALL_RECORDS, checkoutsOf } = require(path.join(__dirname, '..', '..', 'stack', 'hooks', 'hook-prelude.mts'));
    const holds = (/** @type {string} */ at) => INSTALL_RECORDS.some((/** @type {string[]} */ record) => fs.existsSync(path.join(at, '.claude', ...record)));
    const roots = checkoutsOf(path.resolve(projectRoot));
    return { roots, at: roots.find(holds) || null };
}

// The dir, the folders up to its git top level (a monorepo package may hold its own install record - the same folders
// `checkoutsOf` gives the hooks, seam delta 2) and the top, last - the trees a run started here reads and writes. A
// worktree's main checkout is not among them: every installer layer, the preflight and library-check read the tree
// the run is in.
/** @param {string} projectRoot */
function ownCheckouts(projectRoot)
{
    const dir = path.resolve(projectRoot);
    const between = [];
    for (let at = dir; ; )
    {
        if (fs.existsSync(path.join(at, '.git'))) return at === dir ? [dir] : [dir, ...between, at];
        const up = path.dirname(at);
        if (up === at) return [dir];
        if (at !== dir) between.push(at);
        at = up;
    }
}

// R95 (Task 18b fix round 1): the main checkout of a git worktree whose OWN tree holds no install
// record while the main checkout does - or null. The hooks count such a worktree set up (the main
// checkout's record), but no command can act on it from here: every reader after a command's gate
// reads the worktree's own `.claude`, which is empty, so update named setup and setup named update
// (measured). The commands stop on it instead, naming the checkout to run them from.
/** @param {string} projectRoot */
function worktreeMain(projectRoot)
{
    const { at } = recordCheckout(projectRoot);
    return at && !ownCheckouts(projectRoot).includes(at) ? at : null;
}

// Task 3 (2.1.0): a legacy COPY-route install that never wrote a stamp and copied no `hooks/docs.js` holds
// no install record, so the router read it `not-installed` - setup took the fresh ladder and update sent
// it back to setup. Its signatures, each an independent hit: (a) the stack's hook files in `.claude/hooks`,
// (b) a stack env key (either prefix) in settings.json or settings.local.json, (c) three or more skill,
// seat or rule names the stack ever shipped - the catalog, a renamed item's old name, a retired one. TWO
// hits claim the tree; one never does - skills alone are the project's own as often as the stack's. The
// hooks' record list is NOT extended, so they stay down until the update writes the stamp. `manifest`
// defaults to this tree's own; an unreadable one claims nothing. M3: a name counts only when a project could
// not plausibly have it of its own (manifest.mts stackOwnName) - `typescript`, `npm`, `markdown-docs` are a
// project's as often as the stack's, and a tree an uninstall left (a changed env key kept) beside them is no
// install to take over.
const STACK_ENV_KEY = /^ALFRED_CODE_/;
/** @param {string} root @param {{ manifest?: object | undefined }} [options] */
function legacySignature(root, { manifest } = {})
{
    /** @type {StackNamesShape} */
    let names;
    /** @type {(kind: 'skills' | 'agents' | 'rules' | 'hooks') => (n: string) => boolean} */
    let own;
    try
    {
        const layer = require('./manifest.mts');
        names = layer.stackNames(/** @type {Parameters<typeof layer.stackNames>[0] | undefined} */ (manifest) || layer.loadManifest(path.join(__dirname, '..', '..')));
        own = (kind) => (n) => layer.stackOwnName(names, kind, n);
    }
    catch { return false; }
    const claudeDir = path.join(root, '.claude');
    const list = (/** @type {string} */ dir, /** @type {(d: import('node:fs').Dirent) => boolean} */ test) => { try { return fs.readdirSync(path.join(claudeDir, dir), { withFileTypes: true }).filter(test).map((d) => d.name); } catch { return []; } };
    const hooks = list('hooks', (d) => d.isFile() && d.name.endsWith('.js')).some((f) => names.hooks.has(f.replace(/\.js$/, '')));
    const envKeys = ['settings.json', 'settings.local.json'].some((file) =>
    {
        try
        {
            const env = (parseJson(fs.readFileSync(path.join(claudeDir, file), 'utf8')) || {}).env;
            return Boolean(env) && typeof env === 'object' && !Array.isArray(env) && Object.keys(env).some((k) => STACK_ENV_KEY.test(k));
        }
        catch { return false; }
    });
    const items = list('skills', (d) => d.isDirectory() || d.isSymbolicLink()).filter(own('skills')).length
        + list('agents', (d) => (d.isFile() || d.isSymbolicLink()) && d.name.endsWith('.md')).map((f) => f.replace(/\.md$/, '')).filter(own('agents')).length
        + list('rules', (d) => d.isFile() && d.name.endsWith('.md')).map((f) => f.replace(/\.md$/, '')).filter(own('rules')).length;
    return [hooks, envKeys, items >= 3].filter(Boolean).length >= 2;
}

// No install record in this directory's checkouts, and the legacy signature in the dir or its git top level
// - the trees a run started here installs into. The router, the preflight and the installer all ask this.
/** @param {string} projectRoot @param {{ manifest?: object | undefined }} [options] */
function legacyUnstamped(projectRoot, { manifest } = {})
{
    if (recordCheckout(projectRoot).at) return false;
    return ownCheckouts(projectRoot).some((at) => legacySignature(at, { manifest }));
}

// The router's one read: not-installed | legacy-unstamped | worktree-of-installed | installed (never
// initialised) | initialised. The stamp is read in the checkout that holds the record.
// worktree-of-installed is R95 above - the CLI prints the main checkout's path after it.
// legacy-unstamped is the record-less copy-route install above, update's to take.
/** @param {string} projectRoot */
function installState(projectRoot)
{
    const { at } = recordCheckout(projectRoot);
    if (!at) return legacyUnstamped(projectRoot) ? 'legacy-unstamped' : 'not-installed';
    if (worktreeMain(projectRoot)) return 'worktree-of-installed';
    const claudeDir = path.join(at, '.claude');
    return isInitialised(initialisedValue({ claudeDir })) ? 'initialised' : 'installed';
}

// M5 (Task 18b fix round 1): the scope the last install used, for a command to pass back to the
// installer - a `global` line as `user` (args.js reads the flag the same way), and anything else -
// no stamp, no line, a hand-edited value - as `project`, the floor every scope always had. Read in the
// tree the command runs in, never a worktree's main checkout (R95 stops those before this read).
const SCOPES = ['project', 'user', 'local'];
/** @param {string} projectRoot */
function installScope(projectRoot)
{
    const own = ownCheckouts(projectRoot);
    const read = stampFile(path.join(/** @type {string} */ (own[own.length - 1]), '.claude')).read;
    const raw = read ? readStampScope(read).toLowerCase() : '';
    const scope = raw === 'global' ? 'user' : raw;
    return SCOPES.includes(scope) ? scope : 'project';
}

// init's mark, in place: the line replaced, or added. No stamp, nothing written (false).
/** @param {string} claudeDir @param {Date} [now] */
function markInitialised(claudeDir, now = new Date())
{
    const { read } = stampFile(claudeDir);
    if (!read) return false;
    let text;
    try { text = fs.readFileSync(read, 'utf8'); } catch { return false; }
    const line = `initialised: ${isoSeconds(now)}`;
    const next = INIT_LINE.test(text) ? text.replace(INIT_LINE, line) : `${text.replace(/\n+$/, '')}\n${line}\n`;
    try { fs.writeFileSync(read, next); return true; } catch { return false; }
}

module.exports = {
    writeStamp, stampPath, stampFiles, renderStamp, shippedHooks, installedAlways,
    readPicked, readLibrary, readLedger, renderLedger, settingsLine, emptyLedger, readToolIgnores, valueHash, entryHash, SERVER_NAME, validServerName, LEDGER_FILES, readStampScope, readHooksRoute, readSeatsRoute, markHooksRoute, readStoodDown, readMcpDenied, readVersion, readInstalledAt, readInstructionsFile, readInstructionsAnswer, validItemName,
    readInitialised, initialisedValue, isInitialised, installState, markInitialised, legacySignature, legacyUnstamped, worktreeMain, installScope, readDataLines,
    accountDir, readOwnPicks, readOwnEnv, readInstructionsBoth, readJoinPrune, markLine, ACCOUNT_KEYS, readMemoryLift, readUntrackTold, readAnsweredEnv, readToldTracked, readCreatedDirs, readLinks, readMemberPicks, readKeptOnly, linksValue,
};

// `node scripts/install/stamp.js state [projectRoot]` - the router's read: one word on stdout, and for
// `worktree-of-installed` the main checkout's path after it. `scope [projectRoot]` - the scope the last
// install used, one word. `mark [projectRoot]` - init's close: the `initialised:` line dated in the checkout that holds
// the record, said as one line; exit 1 with no stamp there.
if (require.main === module)
{
    require('../../stack/hooks/hook-prelude.mts').blockingStdio();
    const [cmd, root] = process.argv.slice(2);
    const at = path.resolve(root || '.');
    if (cmd === 'scope') { console.log(installScope(at)); process.exit(0); }
    if (cmd === 'mark')
    {
        const claudeDir = path.join(recordCheckout(at).at || at, '.claude');
        if (!markInitialised(claudeDir)) { console.log('initialised: not written - no stamp here; run /alfred-code:init where the project is installed'); process.exit(1); }
        console.log(`initialised: ${readInitialised(/** @type {string} */ (stampFile(claudeDir).read))}`);
        process.exit(0);
    }
    if (cmd !== 'state') { console.error('usage: stamp.js state|scope|mark [projectRoot]'); process.exit(2); }
    const state = installState(at);
    console.log(state === 'worktree-of-installed' ? `${state} ${worktreeMain(at)}` : state);
}
