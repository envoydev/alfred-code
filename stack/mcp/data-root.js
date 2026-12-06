// @ts-check
'use strict';
// THE PROJECT DATA ROOT - one folder, always `.alfred`, for what the stack keeps for a project: the docs, the hooks'
// state and statistics (stack/hooks/layout.mts) and the project's sensitive data. The ONE home of where each lives, read by
// the installer, init's plan, the preflight and the hooks, so none can disagree.
//
//   An install from before 3.11.0 could name another folder (a settings key, a stamp line). `dataRootOf` below is the
//   one reader of those names, for the installer side alone, so an update finds the folder the data still sits in and
//   moves it (scripts/install/fixed-root.mts). The hooks read `.alfred` and nothing else.
//
// What moves, and who moves it: the docs move inline with the installer (docs.docsMovePlan), and the sensitive-data file
// with the one-time move, into a root whose .gitignore is written first. The stack ships no MCP server since 2.10.1, so
// no server's data is moved: what an older release's navigation index, browser profiles or memory database left under
// an older folder stays there, kept out of git by that folder's own .gitignore, which the move copies and leaves.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

/** The error a failed fs call throws: it carries a `code`. @param {unknown} err @returns {NodeJS.ErrnoException} */
const errnoOf = (err) => /** @type {NodeJS.ErrnoException} */ (err);

const DATA_ROOT_DEFAULT = '.alfred';
// The four browser engines an older release ran one server each for (`<engine>-control`) - read back from an old
// install's stamp and registrations, never written.
const ENGINES = ['chrome', 'msedge', 'firefox', 'webkit'];
/** @param {string} engine @returns {string} */
const engineServer = (engine) => `${engine}-control`;
const ENGINE_SERVER = new RegExp(`^(${ENGINES.join('|')})-control$`);
/** @param {unknown} name @returns {string | undefined} */
const engineOfServer = (name) => (ENGINE_SERVER.exec(String(name)) || [])[1];
// The project's own secret store, a dotenv the user fills by hand (the user's ruling of 2026-10-13): every value in it is
// a credential to stack/hooks/guard-secret-value.js. Named `.secrets` from item 3 (2026-10-25); `.sensitive-data`, its
// first name, is read until every install has moved, and while a file of either name is there nothing writes the other.
// SENSITIVE_FILE stays an alias of the new name for the 2.x line. The guard carries the list inline (secret-file-names
// in meta/shared-rules.json).
/** @type {readonly [string, string]} */
const SECRET_FILES = Object.freeze(['.secrets', '.sensitive-data']);
const [SECRETS_FILE, LEGACY_SECRETS_FILE] = SECRET_FILES;
const SENSITIVE_FILE = SECRETS_FILE;

// ------------------------------------------------------------------ the setting

// The stack's setting ALFRED_CODE_<suffix>, '' read as unset. This file is read where hook-prelude.mts is not beside it
// (the installer, a plugin-root script), so its own copy of envOf is inline - pinned with the hooks' copy as env-reader
// (meta/shared-rules.json).
/** @param {NodeJS.ProcessEnv} env @param {string} suffix @returns {string | undefined} */
function envOf(env, suffix)
{
    const value = env[`ALFRED_CODE_${suffix}`];
    return value === '' ? undefined : value;
}

// One ALFRED_CODE_<suffix> setting as a script outside a session sees it: the shell env, then this machine's file before
// the shared one, the way Claude Code layers them - the files are read here, since no session hands their env over. '' when none of them names it.
/** @param {{ env: NodeJS.ProcessEnv, projectDir?: string | undefined, suffix: string }} options @returns {string} */
function settingFrom({ env, projectDir, suffix })
{
    /** @param {NodeJS.ProcessEnv} e */
    const read = (e) => envOf(e, suffix);
    const own = String(read(env) || '').trim();
    if (own || !projectDir) return own;
    const account = env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
    for (const file of [
        path.join(projectDir, '.claude', 'settings.local.json'),
        path.join(projectDir, '.claude', 'settings.json'),
        path.join(account, 'settings.json'),
    ])
    {
        try
        {
            const value = String(read((JSON.parse(fs.readFileSync(file, 'utf8')) || {}).env || {}) || '').trim();
            if (value) return value;
        }
        catch { /* absent, unreadable or malformed: the next file answers */ }
    }
    return '';
}

// { ok, value } for a usable root, { ok: false, why } otherwise. Forward slashes, no leading './', no
// trailing '/'. No space: serena hands its home to cmd.exe unquoted on Windows, where a space cuts it.
// No '$': serena reads the folder key through its own `$placeholder` substitution.
/** @param {unknown} raw @returns {{ ok: true, value: string, why?: undefined } | { ok: false, why: string, value?: undefined }} */
function checkDataPath(raw)
{
    const value = String(raw ?? '').trim().replace(/\\/g, '/').replace(/\/{2,}/g, '/').replace(/^(\.\/)+/, '').replace(/\/+$/, '');
    if (!value) return { ok: false, why: 'the data root is empty' };
    if (value.startsWith('/') || /^[A-Za-z]:/.test(value)) return { ok: false, why: `${value} is absolute - the data root is a folder inside the project` };
    if (/\s/.test(value)) return { ok: false, why: `${value} holds a space - the navigation server's home reaches cmd.exe unquoted on Windows` };
    if (/[$%`"'*?<>|:]/.test(value)) return { ok: false, why: `${value} holds a character a shell or a server placeholder would read` };
    const parts = value.split('/');
    if (parts.some((p) => p === '.' || p === '..')) return { ok: false, why: `${value} has a . or .. segment - the data root stays inside the project` };
    if (parts[0] === '.claude') return { ok: false, why: `${value} is under .claude/, where Claude Code prompts for every write` };
    if (parts[0] === '.git') return { ok: false, why: `${value} is under .git/` };
    return { ok: true, value };
}

// THE FIXED ROOT (2026-11-11): the data root is always `.alfred`. What follows finds a folder an EARLIER release left
// elsewhere, so the installer can move it (scripts/install/fixed-root.mts) - until the support floor takes both out.
// The top-level entries the stack owns in a data root, by name; anything else in such a folder is the project's own.
const ROOT_ENTRIES = Object.freeze(['docs', '.variables', 'workspace.json', 'workspace', 'state', 'statistics', ...SECRET_FILES]);
// The names in `dir` the stack owns: ROOT_ENTRIES, plus a `.gitignore` carrying the stack's header. [] for no folder.
/** @param {string} dir @returns {string[]} */
function stackEntries(dir)
{
    let names;
    try { names = fs.readdirSync(dir); } catch { return []; }
    return names.filter((n) =>
    {
        if (n !== '.gitignore') return ROOT_ENTRIES.includes(n);
        try { return fs.readFileSync(path.join(dir, n), 'utf8').includes(DATA_IGNORE_HEAD); } catch { return false; }
    });
}
// The stamp's `data-root:` value when it is a usable root, else ''.
/** @param {unknown} stampText @returns {string} */
function readRootLine(stampText)
{
    const raw = (/^data-root: *(\S+) *$/m.exec(String(stampText || '')) || [])[1] || '';
    return checkDataPath(raw).ok ? raw : '';
}
// Two root names are one folder when both exist and resolve to the same place, else when they spell the same - without
// case where the disk has none (the rule layout.mts uses for its chain keys).
/** @param {string} projectDir @param {string} a @param {string} b @returns {boolean} */
function sameRoot(projectDir, a, b)
{
    /** @param {string} r */
    const abs = (r) => path.join(projectDir, ...r.split('/'));
    try { return fs.realpathSync.native(abs(a)) === fs.realpathSync.native(abs(b)); } catch { /* one of them is absent */ }
    /** @param {string} v */
    const fold = (v) => (process.platform === 'win32' || process.platform === 'darwin' ? v.toLowerCase() : v);
    return fold(a) === fold(b);
}
// { root, sources, refused, candidates } for a project. `candidates` is every usable name, in order - the key in
// settings.local.json, the key in settings.json, the stamp's line - as { root, from }; a name checkDataPath refuses goes
// to `refused` ({ raw, file, why }). `sources` is each distinct candidate that is not `.alfred` and whose folder holds
// an entry the stack owns (its ignore file counts only alone); `root` is the first of them, else `.alfred`. No shell env, no account file, nothing written.
/** @typedef {{ root: string, sources: string[], refused: { raw: string, file: string, why: string }[], candidates: { root: string, from: string }[] }} DataRootInfo */
/** @param {{ projectDir?: string | undefined, stampFile?: string | undefined, env?: unknown }} [options] @returns {DataRootInfo} */
function dataRootOf({ projectDir, stampFile } = {})
{
    /** @type {DataRootInfo} */
    const out = { root: DATA_ROOT_DEFAULT, sources: [], refused: [], candidates: [] };
    if (!projectDir) return out;
    const { readJson } = require('../../scripts/install/json-file.mts');
    const named = [];
    for (const file of ['settings.local.json', 'settings.json'])
    {
        const raw = String(envOf((readJson(path.join(projectDir, '.claude', file)) || {}).env || {}, 'DATA_PATH') || '').trim();
        if (raw) named.push({ raw, file });
    }
    let stampText = '';
    try { stampText = fs.readFileSync(stampFile || path.join(projectDir, '.claude', 'alfred-code.stamp'), 'utf8'); } catch { /* no stamp */ }
    const line = readRootLine(stampText);
    if (line) named.push({ raw: line, file: 'stamp' });
    for (const { raw, file } of named)
    {
        const checked = checkDataPath(raw);
        if (!checked.ok) { out.refused.push({ raw, file, why: checked.why }); continue; }
        out.candidates.push({ root: checked.value, from: file });
        if ([DATA_ROOT_DEFAULT, ...out.sources].some((r) => sameRoot(projectDir, r, checked.value))) continue;
        // The stack's ignore file beside only the project's own entries is what the one-time move leaves: no source.
        const dir = path.join(projectDir, ...checked.value.split('/'));
        const owned = stackEntries(dir);
        if (owned.some((e) => e !== '.gitignore') || (owned.length && fs.readdirSync(dir).length === 1)) out.sources.push(checked.value);
    }
    out.root = out.sources[0] || DATA_ROOT_DEFAULT;
    return out;
}

// Where a class of the stack's data lives under a root: only `sensitive` (the secrets FILE, which the one-time move
// takes along) since 2.10.1 - null for any other class. `name` is the store's name where one was found (findSecretsFile).
/** @param {string} cls @param {string} [root] @param {string} [name] @returns {string | null} */
function targetOf(cls, root = DATA_ROOT_DEFAULT, name = SECRETS_FILE)
{
    return cls === 'sensitive' ? `${root}/${name}` : null;
}
// The store under a root, `.secrets` before `.sensitive-data`: { rel, name }, or null when neither is a regular file - a
// folder or a link under the name is no store.
/** @param {string} projectDir @param {string} [root] @returns {{ rel: string, name: string } | null} */
function findSecretsFile(projectDir, root = DATA_ROOT_DEFAULT)
{
    for (const name of SECRET_FILES)
    {
        // targetOf answers null only for a class other than 'sensitive'.
        const rel = /** @type {string} */ (targetOf('sensitive', relOf(root), name));
        if (isFile(path.join(projectDir, ...rel.split('/')))) return { rel, name };
    }
    return null;
}

// ------------------------------------------------------------------ the root's own .gitignore

// THE ONE .gitignore the stack writes (the user's ruling of 2026-10-13: one file, at the data root). Everything under
// the root is this machine's - the sensitive data, and whatever an older release's servers left there (a navigation
// index, browser profiles holding session cookies, a memory database) - EXCEPT the docs, which follow
// ALFRED_CODE_DOCS_VERSIONING. `local` keeps them out too; `git` (and a mode nobody has set yet) re-includes the docs
// folder and keeps out only the two machine-local files under it - the hooks' state and ledgers sit beside the docs
// since 2.8.0 (`state/`, `statistics/`, stack/hooks/layout.mts), which `/*` keeps out. A bare `*` would hide the docs from git under `git`,
// `git check-ignore` would then answer yes for them, and the versioning seed would read every fresh project as
// `local`. The file re-includes ITSELF, so it is committed and a teammate's clone has it. The header line marks it as the stack's: any other text is the project's own and is left alone. One home,
// read by the installer (docs.ensureDataIgnore) and by the sensitive-data move (ensureRootIgnore).
// A docs root OUTSIDE this root keeps its own file (docs.ensureDocsIgnore) - no file of the stack's reaches it.
const DATA_IGNORE_HEAD = '# alfred-code: the data root (ALFRED_CODE_DATA_PATH) is machine-local';
// `.claude/.gitignore` of a local install (the installer's `agent-folders/effects.js apply`): the whole folder stays out of git, this file too.
const CLAUDE_IGNORE = '# alfred-code: a local install - nothing under .claude is committed from this checkout\n*\n';
// The same file, and a `.cursor` twin, for a project whose docs versioning is `local` (the workspace-versioning plan, D5): nothing under the folder is committed from this project.
const CLAUDE_VERSIONING_IGNORE = '# alfred-code: versioning local - nothing under .claude is committed from this project\n*\n';
const CURSOR_VERSIONING_IGNORE = '# alfred-code: versioning local - nothing under .cursor is committed from this project\n*\n';
// What stays machine-local under the docs root, relative to it: never committed, whatever the versioning. The hooks' state
// left in 2.8.0 for the data root's state/ and statistics/ (docs.migrateLayout), but its old homes stay listed for the 2.x
// line: a session started before the update writes them again, and a hand-set root keeps them until its move is answered
// (temp-project matrix, 2026-10-21). A history record is `<session>.json`, so a team's own docs/history/ notes stay in git.
// The two personal preferences docs are one user's answer style and code taste, never the team's (audit 2026-10-21 Q-1, the
// user's standing ruling to take the Recommended option); the preferences hook reads a linked worktree's from the main
// checkout. `.branches/` holds the overlays of `local` alone; a linked child's `git` text ignores it too (dataIgnoreText), so a leftover overlay is never committed, and `local` keeps the root out.
const DOCS_STATE_IGNORE = [
    "# the hooks' state before 2.8.0, which a session started before the update still writes",
    '/flow/', '/hook-blocks/', '/history/*.json', '/tools-usage/', '/docs-log.jsonl', '/usage-report/**/*.jsonl',
    "# the run book's credentials file before 2026-10-13, which an older capture still writes",
    '/project-capabilities/credentials.local.env',
    "# the awareness capture's inventory names this machine's plugins",
    '/awareness/AGENTS-AWARENESS.md',
    "# the user's own preferences - how they want the assistant to work, and their code taste",
    '/preferences/PERSONAL-PREFERENCES.md', '/preferences/PERSONAL-CODE-PREFERENCES.md',
    "# the user's own awareness notes",
    '/awareness/USER-AWARENESS.md',
];
/** @param {unknown} v @returns {string} */
const relOf = (v) => String(v || '').replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '');
/** @param {{ root: string, docsPath: string }} paths @returns {string} */
function docsInsideRoot({ root, docsPath })
{
    const rel = path.posix.relative(relOf(root), relOf(docsPath));
    return rel && !rel.startsWith('..') && !path.posix.isAbsolute(rel) ? rel : '';
}
// `scope` project or user re-includes the stack's variables (workspace roles and variables, D6): those scopes share their
// settings, so the team shares `.variables` too. A local install, and the hooks' own write (no scope), keep it out.
// A local install whose folder holds nothing committed re-includes nothing, the file itself neither: git lists no `.alfred/`.
// `linkedChild` (a child project of a workspace that shares its docs) adds the branch overlays' folder to the git shape: they are this machine's.
/** @param {{ root: string, docsPath: string, mode: string, scope?: string | undefined, linkedChild?: boolean }} options @returns {string} */
function dataIgnoreText({ root, docsPath, mode, scope, linkedChild = false })
{
    const rel = docsInsideRoot({ root, docsPath });
    const kept = `!/.gitignore\n${scope === 'project' || scope === 'user' ? '!/.variables\n' : ''}`;
    const whole = scope === 'local' ? '' : kept;
    if (!rel) return `${DATA_IGNORE_HEAD}\n*\n${whole}`;
    if (mode === 'local') return `${DATA_IGNORE_HEAD}; the docs under it are too (ALFRED_CODE_DOCS_VERSIONING=local)\n/*\n${whole}`;
    const state = DOCS_STATE_IGNORE.map((l) => (l.startsWith('#') ? l : `/${rel}${l}`));
    return `${DATA_IGNORE_HEAD}; the docs under it are committed (ALFRED_CODE_DOCS_VERSIONING=git) but for the lines below\n`
        + `/*\n${kept}!/${rel.split('/')[0]}/\n${state.join('\n')}\n${linkedChild ? `/${rel}/.branches/\n` : ''}`;
}

// Before the sensitive-data file lands in a root: the file is written only when absent (the installer keeps it current),
// with the docs root and versioning the settings name - else `<root>/docs`, what every install writes, and the committed
// shape.
// 'written' | 'present'.
/** @param {{ projectDir: string, root: string, env?: NodeJS.ProcessEnv }} options @returns {'written' | 'present'} */
function ensureRootIgnore({ projectDir, root, env = process.env })
{
    const base = path.join(projectDir, ...String(root).split('/'));
    const file = path.join(base, '.gitignore');
    if (fs.existsSync(file)) return 'present';
    const docsPath = settingFrom({ env, projectDir, suffix: 'DOCS_PATH' }) || `${root}/docs`;
    // The docs mode is one of the stack's variables (D4): the hooks' loader reads it, the project's .variables first.
    let mode = '';
    try { mode = String(require(path.join(__dirname, '..', 'hooks', 'layout.mts')).variablesOf(projectDir, { env }).values.ALFRED_CODE_DOCS_VERSIONING || '').trim().toLowerCase(); }
    catch { /* no loader beside it: the committed shape */ }
    fs.mkdirSync(base, { recursive: true });
    // `wx`: another run at the same moment may have written it - its file stands.
    try { fs.writeFileSync(file, dataIgnoreText({ root, docsPath, mode }), { flag: 'wx' }); }
    catch (err) { if (errnoOf(err).code === 'EEXIST') return 'present'; throw err; }
    return 'written';
}

// A text write that survives a Windows Hidden or System attribute. Node opens a file for 'w' with
// CREATE_ALWAYS, which Windows refuses (EPERM) on a hidden file unless the open asks for the attribute
// too - measured on a file carrying 'H', whose write failed. An existing file is then opened in place, truncated and
// rewritten, which keeps its attributes. Any other error is the caller's.
/** @param {string} file @param {string} text @returns {void} */
function writeText(file, text)
{
    try { fs.writeFileSync(file, text); return; }
    catch (err)
    {
        if (!(/** @type {(string | undefined)[]} */ (['EPERM', 'EACCES'])).includes(errnoOf(err).code) || !fs.existsSync(file)) throw err;
    }
    const fd = fs.openSync(file, 'r+');
    try
    {
        fs.ftruncateSync(fd, 0);
        fs.writeSync(fd, text, 0, 'utf8');
    }
    finally { fs.closeSync(fd); }
}

// ------------------------------------------------------------------ moving

/** @param {string} p @returns {boolean} */
const isDir = (p) => { try { return fs.lstatSync(p).isDirectory(); } catch { return false; } };
/** @param {string} p @returns {boolean} */
const isFile = (p) => { try { return fs.lstatSync(p).isFile(); } catch { return false; } };
// A folder holding nothing but a `.gitignore` holds no data: the installer's ignore files land before a
// launcher moves the data in, and must never read as the data already being there.
/** @param {string} p @returns {boolean} */
const isEmptyDir = (p) => { try { return fs.readdirSync(p).every((n) => n === '.gitignore'); } catch { return false; } };

// One folder, one rename: 'moved', 'absent' (nothing there, or a link or file that is not ours to move),
// 'conflict' (the target already holds data - neither side is touched) or 'failed' (the rename refused:
// EBUSY / EPERM on Windows for a folder a process holds, EXDEV across filesystems).
// `file`: the entry is one file (the .sensitive-data store) - any file already at the target is a conflict.
/** @param {string} from @param {string} to @param {{ file?: boolean }} [options] @returns {{ state: 'absent' | 'conflict' | 'moved' | 'failed', why?: string }} */
function moveEntry(from, to, { file = false } = {})
{
    if (file ? !isFile(from) : !isDir(from)) return { state: 'absent' };
    if (fs.existsSync(to))
    {
        if (file || !isEmptyDir(to)) return { state: 'conflict' };
        try { fs.rmSync(to, { recursive: true }); } catch (err) { return { state: 'failed', why: errnoOf(err).code || errnoOf(err).message }; }
    }
    try
    {
        fs.mkdirSync(path.dirname(to), { recursive: true });
        fs.renameSync(from, to);
        return { state: 'moved' };
    }
    catch (err) { return { state: 'failed', why: errnoOf(err).code || errnoOf(err).message }; }
}

// ------------------------------------------------------------------ the project's sensitive data

// The dotenv reading is the twin of guard-secret-value.js (DOTENV_LINE, unquote - the hooks ship apart from this folder on
// the copy route); a test holds the two to the same fixture.
const SENSITIVE_LINE = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/;
// Notepad's 'Unicode' is UTF-16 LE with a BOM; anything else reads as UTF-8, its BOM dropped.
/** @param {Buffer} buf @returns {boolean} */
const isUtf16 = (buf) => buf[0] === 0xff && buf[1] === 0xfe;
/** @param {Buffer} buf @returns {string} */
const dotenvText = (buf) => (isUtf16(buf) ? buf.subarray(2).toString('utf16le') : buf.toString('utf8').replace(/^\uFEFF/, ''));
// Every KEY=value line: { key, value (unquoted), line (as written) }; a later line for a key wins, as dotenv reads it.
/** @typedef {{ key: string, value: string, line: string }} DotenvPair */
/** @param {string} text @returns {DotenvPair[]} */
function dotenvPairs(text)
{
    /** @type {DotenvPair[]} */
    const out = [];
    for (const line of text.split(/\r?\n/))
    {
        if (/^\s*#/.test(line)) continue;
        const m = /** @type {[string, string, string] | null} */ (line.match(SENSITIVE_LINE));
        if (m) out.push({ key: m[1], value: m[2].trim().replace(/^(["'])(.*)\1$/, '$2'), line: line.trim() });
    }
    return out;
}
// A store's bytes as { KEY: value } - the clash check below, and the tests that hold this reader to the guard's.
/** @param {Buffer} buf @returns {Record<string, string>} */
const storeValues = (buf) => Object.fromEntries(dotenvPairs(dotenvText(buf)).map((p) => [p.key, p.value]));

// The project's sensitive data exists from the first install on (the user's ruling of 2026-10-13), so a person finds
// it where every rule points before anything needs a value. One comment line, no key: the secret guard's start line
// stays silent on it, and a run book capture's keys are a `KEY=` line it hands the user. Written only when absent and
// only where git keeps it out (or there is no repository) - a store git would commit is said, never made.
// 'written' | 'present' | 'exposed' | 'blocked' (a folder or link under the name).
const SENSITIVE_DEFAULT = "# alfred-code: this project's sensitive data - KEY=value, one per line; gitignored, and its values never reach the chat\n";
/** @param {{ projectDir: string, root?: string, check?: (projectDir: string, rel: string) => boolean | null }} options @returns {'written' | 'present' | 'exposed' | 'blocked'} */
function ensureSensitiveFile({ projectDir, root = DATA_ROOT_DEFAULT, check = gitIgnores })
{
    if (findSecretsFile(projectDir, root)) return 'present';
    const file = path.join(projectDir, ...String(root).split('/'), SECRETS_FILE);
    try { fs.lstatSync(file); return 'blocked'; }
    catch { /* absent: ours to write */ }
    if (check(projectDir, `${relOf(root)}/${SECRETS_FILE}`) === false) return 'exposed';
    fs.mkdirSync(path.dirname(file), { recursive: true });
    try { fs.writeFileSync(file, SENSITIVE_DEFAULT, { flag: 'wx', mode: 0o600 }); }
    catch (err) { if (errnoOf(err).code === 'EEXIST') return 'present'; throw err; }
    return 'written';
}

// The capture's own credentials file before 2026-10-13 (`<docs>/project-capabilities/credentials.local.env`): one
// credential home now, so an install moves its pairs into the store - the values read and written here, never printed -
// and re-points the run book's line at the store. Nothing moves when the store holds a key with ANOTHER value (both
// stay, the keys are named), when git would commit the store, or when the store is not a file. The store is written
// before the old file goes, so a failed delete only leaves a move the next run finishes. The folder's .gitignore line
// stays: a capture of the other stack may write the file again.
// { state: 'absent' | 'moved' | 'empty' | 'clash' | 'exposed' | 'blocked' | 'failed', from, to, keys, added, repointed, why }.
const OLD_CREDENTIALS = 'credentials.local.env';
/** @param {{ projectDir: string, root?: string, docsPath?: string, check?: (projectDir: string, rel: string) => boolean | null }} options @returns {{ state: 'absent' | 'moved' | 'empty' | 'clash' | 'exposed' | 'blocked' | 'failed', from?: string, to?: string, keys?: string[], added?: string[], repointed?: number, why?: string }} */
function adoptCredentials({ projectDir, root = DATA_ROOT_DEFAULT, docsPath = `${DATA_ROOT_DEFAULT}/docs`, check = gitIgnores })
{
    const folder = path.resolve(projectDir, String(docsPath), 'project-capabilities');   // a docs root the user set may be absolute
    const fromAbs = path.join(folder, OLD_CREDENTIALS);
    /** @param {string} p */
    const rel = (p) => path.relative(projectDir, p).split(path.sep).join('/');
    const toAbs = path.join(projectDir, ...root.split('/'), (findSecretsFile(projectDir, root) || { name: SECRETS_FILE }).name);
    const at = { from: rel(fromAbs), to: rel(toAbs) };
    if (!isFile(fromAbs)) return { state: 'absent', ...at };
    let pairs;
    try { pairs = dotenvPairs(dotenvText(fs.readFileSync(fromAbs))); }
    catch (err) { return { state: 'failed', ...at, why: errnoOf(err).code || errnoOf(err).message }; }
    const last = new Map(pairs.map((p) => [p.key, p]));
    if (!last.size) return { state: 'empty', ...at };
    if (fs.existsSync(toAbs) && !isFile(toAbs)) return { state: 'blocked', ...at, why: `${at.to} is not a file` };
    /** @type {Buffer | null} */
    let buf = null;
    try { buf = isFile(toAbs) ? fs.readFileSync(toAbs) : null; }
    catch (err) { return { state: 'failed', ...at, why: errnoOf(err).code || errnoOf(err).message }; }
    const have = buf ? storeValues(buf) : {};
    const keys = [...last.keys()];
    const clash = keys.filter((k) => Object.hasOwn(have, k) && have[k] !== /** @type {DotenvPair} */ (last.get(k)).value);
    if (clash.length) return { state: 'clash', ...at, keys: clash };
    try { ensureRootIgnore({ projectDir, root }); }
    catch (err) { return { state: 'failed', ...at, why: `${root}/.gitignore: ${errnoOf(err).code || errnoOf(err).message}` }; }
    if (check(projectDir, at.to) === false) return { state: 'exposed', ...at };
    const added = keys.filter((k) => !Object.hasOwn(have, k));
    try
    {
        if (added.length)
        {
            const lines = [`# from ${at.from}, moved by the alfred-code installer`, ...added.map((k) => /** @type {DotenvPair} */ (last.get(k)).line)].join('\n') + '\n';
            if (!buf) fs.writeFileSync(toAbs, lines, { mode: 0o600 });
            else if (isUtf16(buf))
            {
                const text = dotenvText(buf);
                fs.writeFileSync(toAbs, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(`${text}${text && !text.endsWith('\n') ? '\n' : ''}${lines}`, 'utf16le')]));
            }
            else fs.appendFileSync(toAbs, `${buf.length && buf[buf.length - 1] !== 0x0a ? '\n' : ''}${lines}`);
        }
        fs.rmSync(fromAbs);
        // The run book left this folder on 2026-10-15 (docs.js DOCS_MIGRATIONS): emptied now, it goes in this same run,
        // so the next one has nothing left to do. Anything still in it - the run book itself, a .gitignore - keeps it.
        try { fs.rmdirSync(folder); } catch { /* not empty */ }
    }
    catch (err) { return { state: 'failed', ...at, why: errnoOf(err).code || errnoOf(err).message }; }
    // The run book names the file by a path ending in its name, backticked or bare: each spelling becomes the store's.
    // It sits in awareness/ once an install moved it there (2026-10-16, docs.js DOCS_MIGRATIONS) - as RUN-AND-DEBUG-AWARENESS.md
    // since the 2026-10-29 split, PROJECT-AWARENESS.md before - at its 2026-10-15 or its first home before that.
    let repointed = 0;
    for (const book of [path.resolve(projectDir, String(docsPath), 'awareness', 'RUN-AND-DEBUG-AWARENESS.md'),
        path.resolve(projectDir, String(docsPath), 'awareness', 'PROJECT-AWARENESS.md'),
        path.resolve(projectDir, String(docsPath), 'project-awareness', 'PROJECT-AWARENESS.md'), path.join(folder, 'PROJECT-CAPABILITIES.md')])
    {
        try
        {
            let n = 0;
            const text = fs.readFileSync(book, 'utf8');
            const next = text.replace(/(?:[\w.\-<>]+\/)*credentials\.local\.env\b/g, () => { n += 1; return at.to; });
            if (n) { writeText(book, next); repointed += n; }
        }
        catch { /* no run book here, or one the next capture rewrites */ }
    }
    return { state: 'moved', ...at, keys, added, repointed };
}
// The rename's second phase (item 3): `<root>/.sensitive-data` becomes `<root>/.secrets` - the file alone. Only where git
// keeps the new name out (or there is no repository) and nothing sits under it; a store under both names is the user's
// to merge. [{ root, state: 'renamed' | 'both' | 'exposed' | 'blocked' | 'none' }] - 'failed' too, with `why`, when the
// rename itself refused.
/** @param {{ projectDir: string, roots: string[], check?: (projectDir: string, rel: string) => boolean | null }} options @returns {{ root: string, state: 'renamed' | 'both' | 'exposed' | 'blocked' | 'none' | 'failed', why?: string }[]} */
function renameSecrets({ projectDir, roots, check = gitIgnores })
{
    return roots.map((root) =>
    {
        /** @param {string} name */
        const at = (name) => path.join(projectDir, ...String(root).split('/'), name);
        if (!isFile(at(LEGACY_SECRETS_FILE))) return { root, state: 'none' };
        let taken = true;
        try { fs.lstatSync(at(SECRETS_FILE)); } catch { taken = false; }
        if (taken) return { root, state: isFile(at(SECRETS_FILE)) ? 'both' : 'blocked' };
        if (check(projectDir, `${relOf(root)}/${SECRETS_FILE}`) === false) return { root, state: 'exposed' };
        const r = moveEntry(at(LEGACY_SECRETS_FILE), at(SECRETS_FILE), { file: true });
        return r.state === 'moved' ? { root, state: 'renamed' } : { root, state: 'failed', why: r.why || r.state };
    });
}
// The run book names the store by its path: once `<root>/.secrets` is the store and no `<root>/.sensitive-data` is left,
// each `<root>/.sensitive-data` in the run book homes under the docs root (adoptCredentials' list) becomes
// `<root>/.secrets` - only the root's own path, never one inside a longer path. Returns how many it re-pointed.
const RUN_BOOKS = ['awareness/RUN-AND-DEBUG-AWARENESS.md', 'awareness/PROJECT-AWARENESS.md', 'project-awareness/PROJECT-AWARENESS.md',
    'project-capabilities/PROJECT-CAPABILITIES.md'];
/** @param {{ projectDir: string, docsPath: string, root?: string }} options @returns {number} */
function repointRunBooks({ projectDir, docsPath, root = DATA_ROOT_DEFAULT })
{
    const base = path.join(projectDir, ...relOf(root).split('/'));
    if (!isFile(path.join(base, SECRETS_FILE)) || isFile(path.join(base, LEGACY_SECRETS_FILE))) return 0;
    const esc = relOf(root).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const old = new RegExp(`(?<![\\w./\\\\-])${esc}/\\.sensitive-data(?![\\w/\\\\-]|\\.\\w)`, 'g');
    let n = 0;
    for (const rel of RUN_BOOKS)
    {
        const book = path.resolve(projectDir, String(docsPath), ...rel.split('/'));
        let text;
        try { text = fs.readFileSync(book, 'utf8'); } catch { continue; }
        let k = 0;
        const next = text.replace(old, () => { k += 1; return `${relOf(root)}/${SECRETS_FILE}`; });
        if (k) { writeText(book, next); n += k; }
    }
    return n;
}
// git's answer for a path: true ignored, false not ignored (or tracked), null no repository / no git.
/** @param {string} projectDir @param {string} rel @returns {boolean | null} */
function gitIgnores(projectDir, rel)
{
    const r = require('node:child_process').spawnSync('git', ['check-ignore', '-q', '--', rel], { cwd: projectDir, stdio: 'ignore', timeout: 10000 });
    return r.status === 0 ? true : r.status === 1 ? false : null;
}

// ------------------------------------------------------------------ the pending record

// `data-pending: sensitive <from> -> <to>` - a sensitive-data move an earlier run could not make, retried by the next. Read
// back strictly: two relative paths that stay inside the project. A line an older release recorded for a server's data
// (serena, memory, an engine) is no move any more and is not read.
/** @param {unknown} text @returns {{ cls: string, from: string, to: string }[]} */
function readPending(text)
{
    /** @type {{ cls: string, from: string, to: string }[]} */
    const out = [];
    for (const m of String(text || '').matchAll(/^data-pending: *(\S+) +(\S+) +-> +(\S+) *$/gm))
    {
        const [, cls, from, to] = /** @type {[string, string, string, string]} */ (/** @type {unknown} */ (m));
        if (cls !== 'sensitive' || !checkDataPath(from).ok || !checkDataPath(to).ok) continue;
        out.push({ cls, from, to });
    }
    return out;
}

module.exports = {
    DATA_ROOT_DEFAULT, SENSITIVE_FILE, SECRETS_FILE, LEGACY_SECRETS_FILE, SECRET_FILES, findSecretsFile, renameSecrets, repointRunBooks, RUN_BOOKS, adoptCredentials, ENGINES, engineServer, engineOfServer, ENGINE_SERVER, settingFrom,
    checkDataPath, dataRootOf, ROOT_ENTRIES, stackEntries, readRootLine, sameRoot, gitIgnores, targetOf,
    DATA_IGNORE_HEAD, CLAUDE_IGNORE, CLAUDE_VERSIONING_IGNORE, CURSOR_VERSIONING_IGNORE, DOCS_STATE_IGNORE, docsInsideRoot, dataIgnoreText, ensureRootIgnore, SENSITIVE_DEFAULT, ensureSensitiveFile, storeValues,
    writeText, moveEntry, readPending,
};
