// @ts-check
'use strict';
// THE STACK'S VARIABLES - the writer (workspace roles and variables, D3 / D5 / D6 / D7). `<data root>/.variables` holds
// the stack's ALFRED_CODE_* values, one KEY=value per line, read by layout.mts's loader. Every write goes through here:
// under `.variables.lock` (file-lock.mts, the workspace file's timings), read with the loader's own grammar, changed
// line by line - comments, unknown lines and untouched values keep their bytes, a new key is appended in catalog order -
// then a temp file renamed into place, so no reader sees half a file. `set` routes each pair: a key the project's
// settings.local.json holds is written there (D4 step 2 would beat the file), a local-scope run never edits a
// .variables git tracks, and the two settings keys, a key outside the catalog, a credential-shaped value and a value on
// two lines are refused, the key named and never the value.
const fs = require('node:fs');
const path = require('node:path');
const rt = require('./runtime.mts'); // every external command through the one Windows-safe spawn (M6)
const layout = require('../../stack/hooks/layout.mts');
const { SECRET_SHAPE, PEM_PRIVATE } = require('../credential-shapes.mts');
const { parseJson, formatOf, stringifyLike } = require('./json-file.mts');
const { STEP_MS, sleepMs, takeLock } = require('./file-lock.mts');
const stamp = require('./stamp-command.mts');
const { DATA_IGNORE_HEAD, dataRootOf } = require('../../stack/mcp/data-root.mts');
const { isStackText } = require('./agent-folders/plan.mts');

/** @typedef {NodeJS.ProcessEnv} Env */
/** @typedef {{ env?: Record<string, unknown> | undefined, [key: string]: unknown }} SettingsData */
/** @typedef {{ file: string, data: SettingsData, text: string | null }} LocalSettings */
/** @typedef {{ file: string, data: { env: Record<string, unknown>, [key: string]: unknown }, text: string | null }} LocalWithEnv */
/** @typedef {{ key: string, default?: unknown }} CatalogRow */
/** @typedef {{ ignored: boolean, source?: string | undefined, line?: number | undefined, own?: boolean | undefined }} IgnoreVerdict */
/** @typedef {Record<string, string | null>} Updates */
/** @typedef {{ order?: readonly string[] | undefined, now?: (() => number) | undefined, sleep?: ((ms: number) => unknown) | undefined, retryMs?: number | undefined, staleMs?: number | undefined, rename?: ((from: string, to: string) => void) | undefined }} WriteOptions */

const FILE = '.variables';
// The folder a project's data sits in - `.alfred`, or an older install's folder until an update moves it.
/** @param {string} place @returns {string} */
const rootOf = (place) => dataRootOf({ projectDir: place }).root;
const LOCAL = 'settings.local.json';
const KEY_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
/** @type {Record<string, string>} */
const SETTINGS_KEYS = { ALFRED_CODE_HOOKS_OFF: 'lives in .claude/settings.local.json - not written to .variables' };
/** @returns {CatalogRow[]} */
const CATALOG = () => require('../../meta/environment.json').env || [];
/** @param {string} file */
const isFile = (file) => { try { return fs.statSync(file).isFile(); } catch { return false; } };

// The project's file: the checkout's, else the main worktree's when only that one exists (a gitignored file a new
// worktree lacks) - the loader's place. Where neither exists, the checkout's, which a write creates.
/**
 * @param {string} projectRoot
 * @param {{ env?: Env | undefined, dataRoot?: string | undefined }} [options]
 * @returns {string}
 */
function fileOf(projectRoot, { env = process.env, dataRoot } = {})
{
    const checkout = path.resolve(projectRoot);
    // `dataRoot` is the checkout's root as a run decided it (the installer's, before its settings pass writes it).
    /** @param {string} place */
    const at = (place) => path.join(place, ...(dataRoot && place === checkout ? dataRoot : rootOf(place)).split('/'), FILE);
    const own = at(checkout);
    if (isFile(own)) return own;
    const main = layout.mainCounterpart(checkout);
    if (main && layout.dirKey(main) !== layout.dirKey(checkout) && isFile(at(main))) return at(main);
    return own;
}

// { values, lines, eol }: the loader's values and the file's lines as read (no line ending), its line ending kept.
/**
 * @param {string} file
 * @returns {{ values: Record<string, string>, lines: string[], eol: string }}
 */
function read(file)
{
    const got = layout.readDotenv(file);
    if (!got) return { values: {}, lines: [], eol: '\n' };
    const text = layout.readText(file);
    const lines = text.split(/\r?\n/);
    if (lines[lines.length - 1] === '') lines.pop();
    return { values: got.values, lines, eol: text.includes('\r\n') ? '\r\n' : '\n' };
}

/** @param {string} line @returns {string | null} */
const keyOf = (line) => (layout.COMMENT_LINE.test(line) ? null : (layout.DOTENV_LINE.exec(line) || [])[1] || null);
// A value the reader would read back otherwise (edge spaces, a quoted pair) is quoted on the way in.
/** @param {string} value @returns {string} */
const quoted = (value) => (layout.unquote(value) === value ? value : value.includes('"') ? `'${value}'` : `"${value}"`);

// The lines after `updates` ({ KEY: value | null }): a key's last line takes the value (its `export` kept), null drops
// every line of the key, a key with no line is appended in `order`.
/**
 * @param {string[]} lines
 * @param {Updates} updates
 * @param {readonly string[]} order
 * @returns {string[]}
 */
function applied(lines, updates, order)
{
    const out = [...lines];
    /** @type {[string, string][]} */
    const fresh = [];
    for (const [key, value] of Object.entries(updates))
    {
        const at = out.map((line, i) => (keyOf(line) === key ? i : -1)).filter((i) => i >= 0);
        if (value === null) { for (const i of at.reverse()) out.splice(i, 1); continue; }
        const line = `${key}=${quoted(String(value))}`;
        if (at.length) out[/** @type {number} */ (at[at.length - 1])] = `${/** @type {RegExpExecArray} */ (/^\s*(?:export\s+)?/.exec(/** @type {string} */ (out[/** @type {number} */ (at[at.length - 1])])))[0]}${line}`;
        else fresh.push([key, line]);
    }
    /** @param {string} key */
    const rank = (key) => { const i = order.indexOf(key); return i < 0 ? order.length : i; };
    fresh.sort((a, b) => rank(a[0]) - rank(b[0]));
    return [...out, ...fresh.map(([, line]) => line)];
}
/** @param {string[]} lines @param {string} eol @returns {string} */
const render = (lines, eol) => (lines.length ? `${lines.join(eol)}${eol}` : '');

// Writes `updates` into `file` under its lock. { changed } - false with no `why` when the file already says it.
// A rename onto a file another process holds open fails on Windows for a moment (the hook loader reads it at every hook
// start): those three codes are retried inside the lock's own budget, any other failure is not.
// The lock's wait is three rename budgets (W1, burn-down 2026-11-04): a live holder may spend all of `retryMs` on its
// rename before it lets go, so a waiter that gave up at that same budget read a live run as 'locked' (Windows CI).
const BUSY = new Set(['EPERM', 'EACCES', 'EBUSY']);
/**
 * @param {string} file
 * @param {Updates} updates
 * @param {WriteOptions} [options]
 * @returns {{ changed: boolean, why?: string }}
 */
function write(file, updates, { order = layout.VARIABLE_KEYS, now = Date.now, sleep = sleepMs, retryMs = 2000, staleMs = 30000, rename = fs.renameSync } = {})
{
    try { fs.mkdirSync(path.dirname(file), { recursive: true }); }
    catch { return { changed: false, why: 'unwritable' }; }
    const lock = `${file}.lock`;
    let held = false;
    try
    {
        held = takeLock(lock, { now, sleep, retryMs: retryMs * 3, staleMs });
        if (!held) return { changed: false, why: 'locked' };
        const current = read(file);
        const after = render(applied(current.lines, updates, order), current.eol);
        if (after === render(current.lines, current.eol)) return { changed: false };
        const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
        try
        {
            fs.writeFileSync(tmp, after);
            const start = now();
            for (;;)
            {
                try { rename(tmp, file); break; }
                catch (e) { if (!e || !BUSY.has(/** @type {string} */ (/** @type {NodeJS.ErrnoException} */ (e).code)) || now() - start >= retryMs) throw e; sleep(STEP_MS); }
            }
        }
        catch
        {
            try { fs.rmSync(tmp, { force: true }); } catch { /* nothing left to clean */ }
            return { changed: false, why: 'unwritable' };
        }
        return { changed: true };
    }
    catch
    {
        return { changed: false, why: 'unwritable' };
    }
    finally
    {
        if (held) try { fs.unlinkSync(lock); } catch { /* already gone */ }
    }
}

// git tracks the file (a teammate's project-scope install committed it). No git, or no repository: not tracked.
/** @param {string} file @returns {boolean} */
function tracked(file)
{
    try
    {
        return rt.spawnCommand('git', ['-c', 'core.fsmonitor=false', 'ls-files', '--error-unmatch', '--', path.basename(file)],
            { cwd: path.dirname(file), stdio: 'ignore', timeout: 5000, env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' } }).status === 0;
    }
    catch { return false; }
}

// D6's verdict on `<dataRoot>/.variables`: `git check-ignore -q` decides (exit 0: ignored) - `-v` exits 0 on a negated
// match too, so it only names the rule: { ignored: false } | { ignored: true, source?, line?, own? }. `own` says the rule
// is the data root's own .gitignore AND the stack's text (its head), which the install re-includes `.variables` in - a
// file the user wrote there is kept as it is (docs.ensureDataIgnore), so it is not - or an agent folder's `.gitignore`
// holding one of the stack's texts byte for byte (agent-folders: a docs root kept under `.claude` is no rule of the project's). No git, or no repository: not ignored.
// `rel` (3.12): another path under the root - the docs root's, read when an install leaves local scope.
/**
 * @param {string} projectRoot
 * @param {string} dataRoot
 * @param {string | null} [rel]
 * @returns {IgnoreVerdict}
 */
function ignoreVerdict(projectRoot, dataRoot, rel = null)
{
    const root = String(dataRoot).replace(/\\/g, '/').replace(/\/+$/, '');
    rel ??= `${root}/${FILE}`;
    /** @param {string[]} args */
    const git = (args) => rt.spawnCommand('git', ['-c', 'core.fsmonitor=false', ...args],
        { cwd: projectRoot, encoding: 'utf8', timeout: 5000, env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' } });
    if (git(['check-ignore', '-q', '--', rel]).status !== 0) return { ignored: false };
    const m = /^(.*?):(\d+):/.exec(String(git(['check-ignore', '-v', '--', rel]).stdout || ''));
    if (!m) return { ignored: true };
    // -v names a .gitignore from the repository's top, never the cwd.
    /** @param {string} p */
    const real = (p) => { try { return fs.realpathSync.native(p); } catch { return path.resolve(p); } };
    const top = String(git(['rev-parse', '--show-toplevel']).stdout || '').trim();
    const mine = path.join(projectRoot, ...root.split('/'), '.gitignore');
    let head = '';
    try { head = fs.readFileSync(mine, 'utf8'); } catch { /* the rule's file is elsewhere */ }
    const ruleFile = Boolean(top) && real(path.resolve(top, /** @type {string} */ (m[1])));
    /** @type {string | null} */
    let ruleText = null;
    try { if (ruleFile) ruleText = fs.readFileSync(ruleFile, 'utf8'); } catch { /* the rule's file is unreadable */ }
    const own = Boolean(top) && ((ruleFile === real(mine) && head.startsWith(DATA_IGNORE_HEAD)) || isStackText(ruleText));
    return { ignored: true, source: m[1], line: Number(m[2]), own };
}
// The line D6 prints for an ignored file.
/** @param {string} dataRoot @param {IgnoreVerdict} verdict @returns {string} */
const ignoredLine = (dataRoot, verdict) =>
{
    const src = String(verdict.source || '');
    const inRoot = src === `${dataRoot}/.gitignore` || src.endsWith(`/${dataRoot}/.gitignore`);
    return `!! variables: ${dataRoot}/${FILE} is ignored by ${src ? `${src}:${verdict.line}` : 'a git rule'} - the keys are kept in settings.local.json; `
        + (inRoot ? `add !/${FILE} to ${dataRoot}/.gitignore, then update` : `ignore /${dataRoot}/* and re-include !/${dataRoot}/${FILE}, then update`);
};

// The project's settings.local.json: its parsed object, or null when absent or unparseable (D4 step 2 skips it).
/** @param {string} projectRoot @returns {LocalSettings | null} */
function localSettings(projectRoot)
{
    const file = path.join(projectRoot, '.claude', LOCAL);
    try
    {
        const text = fs.readFileSync(file, 'utf8');
        const data = parseJson(text);
        return data && typeof data === 'object' && !Array.isArray(data) ? { file, data, text } : null;
    }
    catch { return null; }
}
// settings.local.json for a D6 write (mode v2 stage 2: the stack's file at every scope): the file read above, made when
// absent, with an `env` object. A file there that does not parse is refused whole - never rewritten from nothing.
/**
 * @param {string} projectRoot
 * @param {LocalSettings | null} local
 * @returns {LocalWithEnv}
 */
function localForWrite(projectRoot, local)
{
    const file = path.join(projectRoot, '.claude', LOCAL);
    if (!local && fs.existsSync(file)) throw new Error(`.claude/${LOCAL} cannot be read - fix it, then run the set again`);
    /** @type {LocalSettings} */
    const held = local || { file, data: {}, text: null };
    if (!held.data.env || typeof held.data.env !== 'object' || Array.isArray(held.data.env)) held.data.env = {};
    return /** @type {LocalWithEnv} */ (held);
}
/** @param {LocalSettings | null} local @param {string} key @returns {local is LocalWithEnv} */
const heldLocally = (local, key) =>
{
    const env = local && local.data.env;
    const value = env && typeof env === 'object' && Object.hasOwn(env, key) ? env[key] : undefined;
    return value !== undefined && value !== null && value !== '';
};

// [key, value] pairs from `KEY=value` strings, [key, value] tuples or an object; a malformed word keeps a null key.
/**
 * @param {Array<string | [string, unknown]> | Record<string, unknown> | null | undefined} input
 * @returns {Array<[string | null | undefined, unknown]>}
 */
function pairsOf(input)
{
    if (!Array.isArray(input)) return Object.entries(input || {});
    return input.map((item) =>
    {
        if (Array.isArray(item)) return [item[0], item[1]];
        const text = String(item);
        const cut = text.indexOf('=');
        return cut > 0 ? [text.slice(0, cut), text.slice(cut + 1)] : [null, null];
    });
}

// D5's routing for each pair. An empty value (`KEY=`) removes the key. { written, toLocal, toSettings, refused }: the keys
// each way - `toSettings` at project or user scope where git ignores the file (D6): the key lands in settings.local.json,
// the stack's file at every scope since mode v2 stage 2, in the same write as `toLocal`.
// `team`: the value is the team's (the docs-versioning seed at project scope, C7) - a key settings.local.json holds is
// still written to .variables, and the developer's own value is left as it is.
/**
 * @param {string} projectRoot
 * @param {Array<string | [string, unknown]> | Record<string, unknown> | null | undefined} pairs
 * @param {{ scope?: string | undefined, env?: Env | undefined, log?: ((line: string) => void) | undefined, team?: boolean | undefined }} [options]
 * @returns {{ written: string[], toLocal: string[], toSettings: string[], refused: string[] }}
 */
function set(projectRoot, pairs, { scope, env = process.env, log = console.log, team = false } = {})
{
    const root = path.resolve(projectRoot);
    const runScope = scope || stamp.installScope(root);
    const file = fileOf(root, { env });
    const rel = path.relative(root, file).split(path.sep).join('/') || FILE;
    let local = localSettings(root);
    const result = { written: /** @type {string[]} */ ([]), toLocal: /** @type {string[]} */ ([]), toSettings: /** @type {string[]} */ ([]), refused: /** @type {string[]} */ ([]) };
    /** @type {Updates} */
    const updates = {};
    /** @param {string} key @param {string} why */
    const refuse = (key, why) => { result.refused.push(key); log(`!! variables: ${key} ${why}`); };
    let localChanged = false;
    /** @type {boolean | undefined} */
    let fileTracked;
    /** @type {IgnoreVerdict | undefined} */
    let verdict;
    for (const [key, raw] of pairsOf(pairs))
    {
        if (!key || !KEY_NAME.test(key)) { refuse('(a word)', 'is no KEY=value pair - not written'); continue; }
        const value = raw === null || raw === undefined || raw === '' ? null : String(raw);
        if (SETTINGS_KEYS[key]) { refuse(key, SETTINGS_KEYS[key]); continue; }
        if (!layout.VARIABLE_KEYS.includes(key)) { refuse(key, 'is not one of the stack\'s variables - not written (a guard switch stays in .claude/settings.json)'); continue; }
        if (value !== null && /[\r\n]/.test(value)) { refuse(key, '- a value is one line - not written'); continue; }
        if (value !== null && (SECRET_SHAPE.test(value) || PEM_PRIVATE.test(value)))
        {
            refuse(key, '- the value has a credential\'s shape; a credential goes in the data root\'s .secrets - not written');
            continue;
        }
        if (!team && heldLocally(local, key))
        {
            if (value === null) delete local.data.env[key];
            else local.data.env[key] = value;
            localChanged = true;
            result.toLocal.push(key);
            log(value === null
                ? `variables: ${key} removed from .claude/${LOCAL} - .variables answers for it here`
                : `variables: ${key} set in .claude/${LOCAL} (it overrides .variables here)`);
            continue;
        }
        if (runScope === 'local' && (fileTracked ??= tracked(file)))
        {
            refuse(key, '- .variables is tracked here; change it with the team (no .variables.local yet)');
            continue;
        }
        if (runScope !== 'local' && (verdict ??= ignoreVerdict(root, rootOf(root))).ignored)
        {
            local = localForWrite(root, local);
            if (value === null) delete /** @type {LocalWithEnv} */ (local).data.env[key];
            else /** @type {LocalWithEnv} */ (local).data.env[key] = value;
            localChanged = true;
            result.toSettings.push(key);
            continue;
        }
        updates[key] = value;
    }
    if (localChanged && local)
    {
        fs.mkdirSync(path.dirname(local.file), { recursive: true });
        fs.writeFileSync(local.file, stringifyLike(local.data, formatOf(local.text)));
    }
    if (verdict && result.toSettings.length) log(ignoredLine(rootOf(root), verdict));
    if (result.toSettings.length) log(`variables: ${result.toSettings.join(', ')} written to .claude/${LOCAL}`);
    const keys = Object.keys(updates);
    if (keys.length)
    {
        const done = write(file, updates);
        if (done.why)
        {
            for (const key of keys) refuse(key, `not written - ${rel} is ${done.why === 'locked' ? 'locked by another run' : 'not writable'}`);
        }
        else
        {
            result.written.push(...keys);
            log(`variables: ${keys.join(', ')} ${done.changed ? 'written to' : 'already so in'} ${rel}`);
        }
    }
    return result;
}

// Each variable's effective value and where it comes from: `own`, `from <rel>` (a linked member), `settings.local.json`,
// `env` (a launch or un-migrated settings value) or `default` (the catalog's, nothing set).
/**
 * @param {string} projectRoot
 * @param {{ env?: Env | undefined, catalog?: CatalogRow[] | undefined }} [options]
 * @returns {{ key: string, value: unknown, source: string }[]}
 */
function show(projectRoot, { env = process.env, catalog = CATALOG() } = {})
{
    const root = path.resolve(projectRoot);
    const { values, from } = layout.variablesOf(root, { env, dataRoot: rootOf(root) });
    return layout.VARIABLE_KEYS.map((key) =>
    {
        if (values[key] !== undefined)
        {
            const at = from[key];
            return { key, value: values[key], source: at === 'own' || at === LOCAL || at === 'env' ? at : `from ${at}` };
        }
        const row = /** @type {Partial<CatalogRow>} */ (catalog.find((r) => r.key === key) || {});
        return { key, value: String(row.default ?? ''), source: 'default' };
    });
}

module.exports = { FILE, rootOf, fileOf, read, write, set, show, ignoreVerdict, ignoredLine, tracked };
