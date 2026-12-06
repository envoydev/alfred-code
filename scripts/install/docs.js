// @ts-check
'use strict';
// THE DOCS LAYER - where a capture's documents live, and how they are versioned.
//
// Two jobs, both absent-only:
//
//   - THE DOMAIN MIGRATION. Three documents a capture used to write at an old path now write at a
//     new one, so an existing install's file is relocated ONCE, byte-identical, and NEVER over a
//     file already at the new path. A folder becomes a domain the engine sees only when it holds a
//     `watch.json`, so a moved document stayed invisible until its capture re-ran - two of the
//     three get the minimal `{}` written for them. `quality/` is left alone: it is a recomputed domain whose
//     `watch.json` only its capture can write (the entries are the assessment's own), so an assessment that predates
//     it is named (assessmentWatchLine). The working papers that sat in `related-context/` move to `work/cross-project-tasks/`
//     with the 2.8.0 layout (migrateLayout).
//
//   - THE VERSIONING SEED. `ALFRED_CODE_DOCS_VERSIONING` says HOW the docs follow a branch: `git`
//     when they are committed, `local` when they are kept out of git and need per-branch overlays.
//     The rule lives in FOUR homes (both installer seeds, `stamp-docs-root.js`, the `docs.js`
//     engine fallback) and one table-driven test pins them together. Getting it wrong is silent and
//     expensive in one direction: seeding `local` over committed docs hides every section behind an
//     overlay, so the probe is written to fail toward `git`.
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { parseJson, formatOf, stringifyLike } = require('./json-file.mts');
const rt = require('./runtime.mts');  // R105: every external command through the one Windows-safe spawn

/** @typedef {(line: string) => void} Log */
/** @typedef {{ tracked: (dir: string) => boolean, ignored: (rel: string) => boolean, inRepo?: (() => boolean) | undefined }} Git */
/** @typedef {(command: string, args: string[], options: import('node:child_process').SpawnSyncOptionsWithStringEncoding) => { stdout?: unknown, status?: number | null | undefined, error?: (Error & { code?: string }) | undefined }} Spawn */
/** @typedef {[string, string][]} Homes - `[folder, file key]` pairs, an old home each */
/** @typedef {[string, Homes][]} Keys */
/** @typedef {{ keep?: ((spelled: string) => boolean) | null | undefined, strict?: boolean | undefined, refsOnly?: boolean | undefined, sub?: boolean | undefined, late?: boolean | undefined, paths?: boolean | undefined }} KeyOptions */
/** @typedef {{ value: unknown, rows?: Record<string, unknown> | null | undefined }} Held */
/** @typedef {{ projectRoot: string, docsPath?: string | null | undefined, git?: Git | null | undefined, scope?: string | undefined, child?: boolean | undefined, dataRoot?: string | undefined }} AdviceArguments */
/** @typedef {{ value: string, reason: string, firm: boolean, noRepo?: boolean }} Advice */
/** @typedef {{ text: string, locked: string | null | undefined }} SeedEntry */
/** @typedef {{ kind?: unknown, sections?: unknown } | string | number | boolean | null | undefined} WatchEntry - what a hand-edited watch.json may hold in its `watch` list */
/** @typedef {{ sourceRoots?: string[] | undefined, watch?: WatchEntry[] | undefined, notOwned?: string[] | undefined, recomputed?: unknown, [key: string]: unknown }} WatchFile */
/** @typedef {{ id?: string | undefined, heading?: string | undefined, title: string, locked?: string | null | undefined, fields: Record<string, string | undefined> }} Section */
/** @typedef {(text: string) => Section[]} SectionParser */
/** @typedef {{ start: number, end: number }} Span */

/** @typedef {{ from: string, base: 'data', split: 'flow', to?: undefined, file?: undefined, rename?: undefined, lintOnly?: boolean | undefined, removeIfEmpty?: undefined }} FlowMove */
/** @typedef {{ from: string, base: 'data' | 'docs', to: string, split?: undefined, file?: true | undefined, rename?: Record<string, string> | undefined, lintOnly?: boolean | undefined, removeIfEmpty?: undefined }} FolderMove */
/** @typedef {{ from: string, removeIfEmpty: true, base?: undefined, to?: undefined, split?: undefined, file?: undefined, rename?: undefined, lintOnly?: boolean | undefined }} EmptyMove */
/** @typedef {FlowMove | FolderMove | EmptyMove} LayoutMove - a row of layout.mts LAYOUT_MOVES */

/** @typedef {Record<string, unknown>} EnvValues */
/** @typedef {{ file: string, value: string }} DocsKey */
/** @typedef {{ to: string, keys: DocsKey[], from: string | null, moves: string[], tracked: string[], untracked: string[], conflicts: string[], left: string[], shadowed: string[], ignored: boolean, handSet: boolean, unknown: string[], state: string, why?: string, ignoreFile?: string | null }} DocsMovePlan */

// A folder under the docs root is a DOMAIN when it holds a watch.json - architecture/ is
// grandfathered without one. `references/` and `history/` are reserved names, never domains. The
// same rule as the engine's own domains(), reserved names and all.
const RESERVED = ['references', 'history'];

/**
 * @param {string} docsBase
 * @returns {string[]}
 */
function domains(docsBase)
{
    let names;
    try { names = fs.readdirSync(docsBase, { withFileTypes: true }); }
    catch { return []; }
    return names
        .filter((d) => d.isDirectory() && !d.name.startsWith('.') && !RESERVED.includes(d.name))
        .map((d) => d.name)
        .filter((name) => name === 'architecture' || fs.existsSync(path.join(docsBase, name, 'watch.json')))
        .sort();
}

// git, with every call its own yes/no. Forward slashes DELIBERATELY, also on Windows: a
// backslash pathspec can fail to match, and a false negative here seeds `local` over committed
// docs - the exact silent switch this seed exists to prevent.
/**
 * @param {string} projectRoot
 * @returns {Git & { inRepo: () => boolean }}
 */
const realGit = (projectRoot) => ({
    /** @param {string} dir @returns {boolean} */
    tracked(dir)
    {
        try { rt.execCommand('git', ['ls-files', '--error-unmatch', '--', dir], { cwd: projectRoot, stdio: 'ignore' }); return true; }
        catch { return false; }
    },
    // `<docs>/` WITH the trailing slash: git answers check-ignore for a path that does not exist
    // yet, but a directory-only pattern ('.alfred/docs/') matches the bare name only once the
    // folder is there.
    /** @param {string} rel @returns {boolean} */
    ignored(rel)
    {
        if (!rel) return false;
        try { rt.execCommand('git', ['check-ignore', '-q', '--', `${rel}/`], { cwd: projectRoot, stdio: 'ignore' }); return true; }
        catch { return false; }
    },
    // F3: a folder no repository holds has nothing that could commit its docs.
    inRepo()
    {
        try { return String(rt.execCommand('git', ['rev-parse', '--is-inside-work-tree'], { cwd: projectRoot, stdio: ['ignore', 'pipe', 'ignore'] })).trim() === 'true'; }
        catch { return false; }
    },
});

// True where no git repository holds the folder (the seed rule's own no-repo test).
/** @param {string} projectRoot @returns {boolean} */
const outsideRepo = (projectRoot) => !realGit(projectRoot).inRepo();

// A domain whose watch.json says `"recomputed": true` (quality/: rewritten whole by its capture) casts no versioning
// vote, as in docs.js keptOutOfGit (the docs-watch-every-domain spec, AC13); a watch.json that does not parse votes.
/** @param {string} dir @returns {boolean} */
function recomputedDomain(dir)
{
    try { return JSON.parse(fs.readFileSync(path.join(dir, 'watch.json'), 'utf8')).recomputed === true; }
    catch { return false; }
}

// `local` ONLY when the docs are demonstrably kept out of git: no domain is tracked, AND either a
// domain exists (so there is something to have committed) or git ignores the docs root outright.
// Everything else, a fresh project included, is `git`. The git doc every install seeds (2026-10-21) is the stack's
// text, so a preferences domain holding nothing else casts no vote, and neither does a recomputed domain.
/** @param {AdviceArguments} o @returns {string} */
function docsVersioningSeed(o)
{
    return docsVersioningAdvice(o).value;
}

// The answer, the reason the walk shows beside it (F3, F15) and the FIRM mark (workspace-versioning D2): no repository,
// then local scope, a child's too (the data root stays out of git), then what the project's layout says; `git` otherwise.
// `firm` is true where the layout decides and a workspace's value must not outrank it: no repository, local scope, a rule
// of the repository's OWN keeping the docs out (the stack's data-root file is no own rule, and 'docs exist, none
// committed' is the weaker kept-out read), a docs domain git tracks (`git`), and a `local` while branch overlays exist.
// A fake git with no inRepo skips the first test. `dataRoot` defaults to the project's own data root.
/** @param {AdviceArguments} options @returns {Advice} */
function docsVersioningAdvice({ projectRoot, docsPath, git, scope, child, dataRoot })
{
    const g = git || realGit(projectRoot);
    if (typeof g.inRepo === 'function' && !g.inRepo()) return { value: 'local', reason: 'no git repository, so nothing can commit the docs', firm: true, noRepo: true };
    if (scope === 'local') return { value: 'local', reason: child ? 'a local-scope child keeps its data root out of git' : 'a local install keeps its data root out of git', firm: true };
    const { parts, names } = votingDomains({ projectRoot, docsPath });
    const root = String(projectRoot).replace(/\\/g, '/').replace(/\/+$/, '');
    const base = [root, ...parts].join('/');
    if (names.some((name) => g.tracked(`${base}/${name}`)))
        return { value: 'git', reason: 'a docs domain is committed here', firm: true };
    const rel = parts.join('/');
    const verdict = rel ? require('./variables.js').ignoreVerdict(projectRoot, dataRoot || require('../../stack/mcp/data-root.mts').dataRootOf({ projectDir: projectRoot }).root, `${rel}/`) : { ignored: false };
    if (verdict.ignored && !verdict.own) return { value: 'local', reason: 'a rule of the repository keeps the docs out of git', firm: true };
    if (names.length > 0 || g.ignored(rel))
        return { value: 'local', reason: 'the docs are kept out of git here', firm: hasBranchOverlay(`${base}/.branches`) };
    return { value: 'git', reason: 'a git repository - the docs are committed and versioned per branch', firm: false };
}

// Any file under `<docs>/.branches/`: the docs live in those overlays, which a flip to `git` would leave unread.
/** @param {string} dir @returns {boolean} */
function hasBranchOverlay(dir)
{
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return false; }
    return entries.some((e) => (e.isDirectory() ? hasBranchOverlay(path.join(dir, e.name)) : e.isFile()));
}

// Stage 1 I2 (3.12): a run that moves an install off `local` scope over the stack's own local docs seed reseeds the new
// scope's default. `held`: { value, rows } per file that may hold the key (.variables, settings.local.json), `rows` that
// file's ledger env (null: no ledger, an install from before it). Every value present must be `local` at its ledger hash -
// any other, or `local` where the ledger holds no such row, is the user's. The answer is `git` in a repository whose own
// rules do not keep the docs out: the data root's .gitignore still carries the local scope's text then, and casts no vote
// (keptOutOfGitHere would read it, and the docs a local install never committed, as kept out). Returns 'git' or null.
/**
 * @param {{ projectRoot: string, dataRoot: string, docsPath?: string | null | undefined, held?: { value?: unknown, rows?: Record<string, unknown> | null | undefined }[] | undefined, git?: Git | null | undefined }} options
 * @returns {'git' | null}
 */
function docsVersioningOnLeavingLocal({ projectRoot, dataRoot, docsPath, held = [], git })
{
    const KEY = 'ALFRED_CODE_DOCS_VERSIONING';
    const local = require('./stamp-command.mts').valueHash('local');
    const present = held.filter((h) => h.value !== undefined);
    if (!present.length || !present.every((h) => h.value === 'local' && (!h.rows || h.rows[KEY] === local))) return null;
    const g = git || realGit(projectRoot);
    if (typeof g.inRepo === 'function' && !g.inRepo()) return null;
    const rel = String(docsPath || `${dataRoot}/docs`).replace(/\\/g, '/').replace(/\/+$/, '');
    const verdict = require('./variables.js').ignoreVerdict(projectRoot, dataRoot, rel);
    return verdict.ignored && !verdict.own ? null : 'git';
}

// The docs path as posix parts, and the domains that cast a versioning vote: a preferences domain holding nothing but
// the install's git doc and a recomputed domain cast none.
/**
 * @param {{ projectRoot: string, docsPath?: string | null | undefined }} options
 * @returns {{ parts: string[], names: string[] }}
 */
function votingDomains({ projectRoot, docsPath })
{
    const root = String(projectRoot).replace(/\\/g, '/').replace(/\/+$/, '');
    const parts = String(docsPath || '').replace(/\\/g, '/').split('/').filter(Boolean);
    const base = [root, ...parts].join('/');
    /** @param {string} name @returns {boolean} */
    const seedOnly = (name) =>
    {
        if (name !== PREFERENCES) return false;
        try { return fs.readdirSync(`${base}/${name}`).every((f) => f === 'watch.json' || f === GIT_DOC); }
        catch { return false; }
    };
    return { parts, names: domains(base).filter((name) => !seedOnly(name) && !recomputedDomain(`${base}/${name}`)) };
}

/** @param {{ projectRoot: string, docsPath?: string | null | undefined, g: Git }} options @returns {boolean} */
function keptOutOfGitHere({ projectRoot, docsPath, g })
{
    const root = String(projectRoot).replace(/\\/g, '/').replace(/\/+$/, '');
    const { parts, names } = votingDomains({ projectRoot, docsPath });
    const base = [root, ...parts].join('/');
    const committed = names.some((name) => g.tracked(`${base}/${name}`));
    return !committed && (names.length > 0 || g.ignored(parts.join('/')));
}

// ABSENT-ONLY: never overwrites a file at the new path, never touches a missing old one. A plain
// move, so the content is unchanged.
/**
 * @param {string} oldPath
 * @param {string} newPath
 * @param {string} label
 * @param {{ log?: Log | undefined }} [options]
 * @returns {boolean}
 */
function migrateDocsFile(oldPath, newPath, label, { log = () => {} } = {})
{
    if (!fs.existsSync(oldPath) || !fs.statSync(oldPath).isFile()) return false;
    if (fs.existsSync(newPath))
    {
        // An old copy holding exactly the new file's text is a leftover, never the user's second version (audit
        // 2026-10-21 PF-21: CODE-PREFERENCES.md beside its PERSONAL-CODE- successor kept lint failing every run).
        const same = (() => { try { return fs.statSync(newPath).isFile() && norm(fs.readFileSync(oldPath, 'utf8')) === norm(fs.readFileSync(newPath, 'utf8')); } catch { return false; } })();
        if (same)
        {
            try { fs.rmSync(oldPath); log(`  docs migration (${label}): ${path.basename(oldPath)} removed - an exact copy of ${newPath}`); return false; }
            catch { /* named below, like any other pair */ }
        }
        log(`  docs migration (${label}): ${newPath} already exists - ${oldPath} left in place, nothing overwritten`);
        return false;
    }
    fs.mkdirSync(path.dirname(newPath), { recursive: true });
    fs.renameSync(oldPath, newPath);
    log(`  docs migration (${label}): ${path.basename(oldPath)} -> ${newPath}`);
    return true;
}

// Keyed on the DOC at its new path, so an install an earlier run migrated is switched on too. Never
// overwrites a watch.json - any content, any validity, a dangling symlink included: it is theirs.
/**
 * @param {string} dir
 * @param {string | string[]} docs
 * @param {{ log?: Log | undefined }} [options]
 * @returns {boolean}
 */
function switchOnDomain(dir, docs, { log = () => {} } = {})
{
    /** @param {string} f @returns {boolean} */
    const isFile = (f) => { try { return fs.statSync(f).isFile(); } catch { return false; } };
    const doc = /** @type {string[]} */ ([]).concat(docs).find((d) => isFile(path.join(dir, d)));
    if (!doc) return false;
    const watch = path.join(dir, 'watch.json');
    try { fs.lstatSync(watch); return false; }                 // lstat: a dangling link still counts
    catch { /* absent - ours to write */ }

    // A doc an older capture wrote carries no section ids; once the folder is a domain, `docs.js
    // lint` flags each section. SAID here rather than fixed - seeding ids would rewrite the
    // project's docs across every domain.
    const bare = /** @type {string[]} */ ([]).concat(docs).filter((d) =>
    {
        try { const body = fs.readFileSync(path.join(dir, d), 'utf8'); return /^#{2,4}\s/m.test(body) && !/<!--\s*id:/i.test(body); }
        catch { return false; }                                // absent or unreadable is not a reason to skip the switch-on
    });
    const note = bare.length ? ` - ${bare.join(', ')} predate${bare.length === 1 ? 's' : ''} section ids, so 'docs.js lint' flags their sections until 'node .claude/hooks/docs.js seed-ids' or the capture's next run` : '';

    try { fs.writeFileSync(watch, '{}\n'); }
    catch
    {
        log(`  !! docs domain: could not write ${watch} - ${path.basename(dir)}/ stays invisible to the docs engine until its capture re-runs`);
        return false;
    }
    log(`  docs domain: ${path.basename(dir)}/ switched on - watch.json written ({}; the capture's next run fills in its entries)${note}`);
    return true;
}

// The moves, and the two switch-ons. Only the orientation doc that capture wrote moves out of related-context/ here;
// the working papers left beside it go to work/cross-project-tasks/ with the 2.8.0 layout (migrateLayout). The orientation
// doc's pre-folder home, loose at the root, moves too: its capture moves it on its next run, and a
// capture never re-runs by itself (2026-10-10: a 0.2.x project carried it loose to .alfred/docs/
// through the data move). The folder form is listed first, so it wins when both exist; so is the architecture
// assessment's newer home, quality/ASSESSMENT.md (2.0.0 to 2.4.0), over the older architecture/ one.
/** @type {[string, string, string][]} */
const DOCS_MIGRATIONS = [
    ['PROJECT-CODE-STYLE.md', 'code-style/CODE-STYLE.md', 'code style'],
    // The preferences layout (the user's ruling of 2026-10-21): the project's code style is one of the preferences docs
    // every session follows, and the user's own code preferences say whose they are.
    ['code-style/CODE-STYLE.md', 'preferences/PROJECT-CODE-PREFERENCES.md', 'preferences'],
    ['preferences/CODE-PREFERENCES.md', 'preferences/PERSONAL-CODE-PREFERENCES.md', 'preferences'],
    ['quality/ASSESSMENT.md', 'quality/ARCHITECTURE-ASSESSMENT.md', 'architecture quality'],
    ['architecture/ASSESSMENT.md', 'quality/ARCHITECTURE-ASSESSMENT.md', 'architecture quality'],
    ['related-context/PROJECT-RELATED-CONTEXT.md', 'related-projects/RELATED-PROJECTS.md', 'related projects'],
    ['PROJECT-RELATED-CONTEXT.md', 'related-projects/RELATED-PROJECTS.md', 'related projects'],
    // The run book follows its capture's name (the user's ruling of 2026-10-15). Its watch.json goes with it; the old
    // folder's credentials.local.env and .gitignore stay where adoptCredentials and pruneNestedIgnores look for them.
    ['project-capabilities/PROJECT-CAPABILITIES.md', 'project-awareness/PROJECT-AWARENESS.md', 'project awareness'],
    ['project-capabilities/watch.json', 'project-awareness/watch.json', 'project awareness'],
    // The awareness layout (the user's ruling of 2026-10-16): the run book and the sibling doc join the inventory in
    // ONE domain, after the rows above brought each to its 2026-10-15 home - so an older install arrives in one run.
    ['project-awareness/PROJECT-AWARENESS.md', 'awareness/PROJECT-AWARENESS.md', 'awareness'],
    ['project-awareness/watch.json', 'awareness/watch.json', 'awareness'],
    ['related-projects/RELATED-PROJECTS.md', 'awareness/RELATED-PROJECTS-AWARENESS.md', 'awareness'],
    // The project split (2026-10-29): the run book says how to run and debug the app, and the project info and resources
    // docs the capture writes beside it take the rest - after the rows above, so a 2.5.0 run book arrives in one run.
    ['awareness/PROJECT-AWARENESS.md', 'awareness/RUN-AND-DEBUG-AWARENESS.md', 'awareness'],
];
/** @type {[string, string[]][]} */
const DOCS_SWITCH_ON = [['preferences', ['GIT-PREFERENCES.md', 'PROJECT-CODE-PREFERENCES.md', 'PERSONAL-CODE-PREFERENCES.md', 'ARCHITECTURE-PREFERENCES.md']]];
// A doc can move several times in one run (loose, then related-projects/, then awareness/): every home after `to`, by
// the rows above, and the last of them.
/** @param {string} to @returns {string[]} */
function laterHomes(to)
{
    const out = [];
    for (let at = to, hop = 0; hop < DOCS_MIGRATIONS.length; hop++)
    {
        const next = DOCS_MIGRATIONS.find(([from]) => from === at);
        if (!next) break;
        out.push(at = next[1]);
    }
    return out;
}
/** @param {string} to @returns {string} */
const lastHome = (to) => laterHomes(to).at(-1) ?? to;
const RUN_BOOK_MOVED = 'awareness/RUN-AND-DEBUG-AWARENESS.md';

// `rules` are the generated rules (selection.generatedRules), `instructions` the project's own AGENTS.md /
// CLAUDE.md files to name - see repointDocs.
/**
 * @param {{ projectRoot: string, docsPath?: string | null | undefined, rules?: string[] | undefined, instructions?: string[] | undefined, engineText?: string | null | undefined, log?: Log | undefined, spawn?: Spawn | undefined }} options
 */
function migrateDocsDomains({ projectRoot, docsPath, rules = [], instructions = [], engineText = null, log = () => {}, spawn = spawnSync })
{
    // resolve, not join: a docs root the user set may be absolute (migrateUsageReport and migratePlans read it so too)
    const base = path.resolve(projectRoot, String(docsPath || '').replace(/\/+$/, ''));
    const moved = [];
    for (const [from, to, label] of DOCS_MIGRATIONS)
    {
        // A copy at ANY later home already wins: the doc stays where it is, never one hop on per run.
        const later = laterHomes(to).find((home) => fs.existsSync(path.join(base, home)));
        if (later && fs.existsSync(path.join(base, from)))
        {
            log(`  docs migration (${label}): ${path.join(base, later)} already exists - ${path.join(base, from)} left in place, nothing overwritten`);
            continue;
        }
        if (migrateDocsFile(path.join(base, from), path.join(base, to), label, { log })) moved.push(to);
    }
    if (moved.includes(RUN_BOOK_MOVED)) log('  docs migration (awareness): the run book is RUN-AND-DEBUG-AWARENESS.md - run /capture-awareness project to write the project info and the resources docs');
    // Before the switch-on: the git doc it seeds, and code-style/watch.json it carries over, decide what is switched on.
    const preferences = migratePreferences({ projectRoot, base, log, spawn });
    const switched = [];
    for (const [dir, doc] of DOCS_SWITCH_ON)
        if (switchOnDomain(path.join(base, dir), doc, { log })) switched.push(dir);
    const repointed = repointDocs({ projectRoot, docsPath, base, rules, instructions, log });
    const awareness = migrateAwareness({ projectRoot, base, docsPath, rules, renamed: moved.includes(RUN_BOOK_MOVED), log });
    revertRecomputed({ projectRoot, docsPath, engineText, log });
    assessmentWatchLine({ projectRoot, docsPath, log });
    return { moved, switched, repointed, awareness, preferences };
}

// The way back (the docs-watch design, Rollout): an engine from before recomputed domains reads a recomputed
// quality/watch.json as an ordinary domain - it would vote on versioning, take branch overlays and compete for ask
// slots. So beside such an engine, and only there, the file goes and nothing else does; the capture writes it again
// if recomputed domains return. The probe is the TEXT of the engine this run copies (`engineText`), never a require,
// since loading docs.js resolves the docs root. Dormant while that engine knows refRecomputed, and on no text at all.
/** @param {{ projectRoot: string, docsPath?: string | null | undefined, engineText?: unknown, log?: Log | undefined }} options @returns {boolean} */
function revertRecomputed({ projectRoot, docsPath, engineText, log = () => {} })
{
    if (typeof engineText !== 'string' || /\brefRecomputed\b/.test(engineText)) return false;
    const file = path.resolve(projectRoot, String(docsPath || '').replace(/\/+$/, ''), 'quality', 'watch.json');
    let data;
    try { data = parseJson(fs.readFileSync(file, 'utf8')); }
    catch { return false; }
    if (!data || typeof data !== 'object' || Array.isArray(data) || data.recomputed !== true) return false;
    try { fs.rmSync(file); }
    catch (err)
    {
        log(`  !! docs migration (quality): ${file} could not be removed (${/** @type {NodeJS.ErrnoException} */ (err).code || /** @type {Error} */ (err).message}) - delete it by hand, this engine reads it as an ordinary domain`);
        return false;
    }
    log('  docs migration (quality): quality/watch.json removed - this engine has no recomputed domains; /capture-quality architecture-quality writes it again when they return');
    return true;
}

// An assessment written before quality/ became a recomputed domain has no sections and no watch.json, so it stays
// outside the engine until its capture runs again (the docs-watch design, D6). The line repeats on every run until
// then and writes nothing: only the capture knows the entries. Returns whether it was named.
/** @param {{ projectRoot: string, docsPath?: string | null | undefined, log?: Log | undefined }} options @returns {boolean} */
function assessmentWatchLine({ projectRoot, docsPath, log = () => {} })
{
    const quality = path.resolve(projectRoot, String(docsPath || '').replace(/\/+$/, ''), 'quality');
    try
    {
        if (!fs.statSync(path.join(quality, 'ARCHITECTURE-ASSESSMENT.md')).isFile()) return false;
        if (fs.existsSync(path.join(quality, 'watch.json'))) return false;
    }
    catch { return false; }
    log('  !! quality/ARCHITECTURE-ASSESSMENT.md predates its watch - run /capture-quality architecture-quality to put it under the session-close docs check');
    return true;
}

// The coverage doc moved into quality/ (2026-10-29), a recomputed domain whose watch lists what the assessment does not
// own; without the entry the engine would section COVERAGE-QUALITY.md as one of its documents. Only an existing watch
// is touched - the capture writes it, never the installer (D6) - and it keeps its indent, line ending and final newline.
const QUALITY_NOT_OWNED = 'COVERAGE-QUALITY.md';
/**
 * @param {{ projectRoot: string, docsPath?: string | null | undefined, log?: Log | undefined }} options
 * @returns {'absent' | 'unreadable' | 'present' | 'added'}
 */
function ensureQualityNotOwned({ projectRoot, docsPath, log = () => {} })
{
    const file = path.resolve(projectRoot, String(docsPath || '').replace(/\/+$/, ''), 'quality', 'watch.json');
    let text;
    try { text = fs.readFileSync(file, 'utf8'); }
    catch { return 'absent'; }
    let data;
    try { data = parseJson(text); }
    catch { data = null; }
    const listed = data && typeof data === 'object' && !Array.isArray(data) ? data.notOwned ?? [] : null;
    if (!Array.isArray(listed) || !listed.every((g) => typeof g === 'string'))
    {
        log(`  !! docs migration (quality): ${file} could not be read - ${QUALITY_NOT_OWNED} is not added to its notOwned list; fix the file, then re-run /alfred-code:update`);
        return 'unreadable';
    }
    if (require('../../stack/hooks/docs.js').matches(listed, QUALITY_NOT_OWNED)) return 'present';
    data.notOwned = [...listed, QUALITY_NOT_OWNED];
    fs.writeFileSync(file, stringifyLike(data, formatOf(text)));
    log(`  docs migration (quality): ${QUALITY_NOT_OWNED} added to quality/watch.json's notOwned list`);
    return 'added';
}

// A section ref is spelled `KEY#id`, `KEY.md#id` or with its folder in front; a key inside a longer one is no ref
// (`PROJECT-CODE-PREFERENCES` holds `CODE-PREFERENCES`). `keys` are `[new key, [[old folder, old key], ...]]`.
// `strict`: a bare key right after a `/` is a path into another folder (`docs/ARCHITECTURE.md#deploy`), never a ref -
// the map's keys are words a project uses for its own files. `refsOnly`: a folder-qualified spelling counts only with a
// `#id` after it too, as a bare one always does - the reading for a file the stack does not own.
/** @param {string} o @returns {string} */
const escapeRe = (o) => o.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// `sub`: `old` is a sub-folder (references/, history/) - only its domain-qualified section ref moves, `<folder>/<old>/<file>#`,
// never after a `/` (a path inside a project folder) and never bare (a bare `references/x#y` resolves after the move).
// `late`: the pass after the move takes the engine's two ref spellings alone - `<folder>/<old>#` with nothing path-like
// before it and the bare `<old>#` - never a path (`.alfred/docs/architecture/ARCHITECTURE.md`), never `<dir>/<old>#`.
// `paths` (the late pass's naming alone, E-batch 351-m4): a third pattern for a path to the old file - from the project root
// (`.alfred/docs/architecture/ARCHITECTURE.md#x`) or relative to the citer (`../architecture/...`). respellKeys reads only
// the first two, so a path form is named, never rewritten.
/**
 * @param {string} folder
 * @param {string} old
 * @param {KeyOptions} [options]
 * @returns {RegExp[]}
 */
function keyPatterns(folder, old, { strict = false, refsOnly = false, sub = false, late = false, paths = false } = {})
{
    if (sub) return [new RegExp(`(?<![\\w/.-])${escapeRe(folder)}/${escapeRe(old)}(?=/[\\w.-]+(?:\\.md)?#)`, 'g'), /(?!)/g];
    const ref = '(?=(?:\\.md)?#)';
    if (late) return [new RegExp(`(?<![\\w/.-])${escapeRe(folder)}/${escapeRe(old)}${ref}`, 'g'), new RegExp(`(?<![\\w/-])${escapeRe(old)}${ref}`, 'g'),
        ...(paths ? [new RegExp(`(?<![\\w/.-])(?:[\\w.-]+/)+${escapeRe(folder)}/${escapeRe(old)}${ref}`, 'g')] : [])];
    return [new RegExp(`(?<![\\w-])${escapeRe(folder)}/${escapeRe(old)}\\b(?!-)${refsOnly ? ref : ''}`, 'g'),
        new RegExp(`${strict ? '(?<![\\w/-])' : '(?<![\\w-])'}${escapeRe(old)}${ref}`, 'g')];
}
// `opts.keep(spelled)`: a hit it answers true for stays as written - a ref to a file the project holds under that name.
/**
 * @param {string} text
 * @param {Keys} keys
 * @param {string} domain
 * @param {KeyOptions} [opts]
 * @returns {string}
 */
function respellKeys(text, keys, domain, opts = {})
{
    /** @param {string} rep @returns {string | ((m: string) => string)} */
    const to = (rep) => (opts.keep ? (m) => (opts.keep && opts.keep(m) ? m : rep) : rep);
    return keys.reduce((acc, [key, homes]) => homes.reduce((s, [folder, old]) =>
    {
        const [qualified, bare] = keyPatterns(folder, old, opts);
        // @ts-expect-error - replace() has no overload for a replacement that is a string or a function; a call per case would change the code
        return s.replace(qualified, to(`${domain}/${key}`)).replace(bare, to(key));
    }, acc), text);
}
// The old refs one line holds, each with its `#id` - the spelling a `!!` line names; `opts.keep` as respellKeys reads it.
/**
 * @param {string} line
 * @param {Keys} keys
 * @param {KeyOptions} [opts]
 * @returns {string[]}
 */
function keyHits(line, keys, opts = {})
{
    const hits = [];
    for (const [, homes] of keys)
        for (const [folder, old] of homes)
            for (const re of keyPatterns(folder, old, opts))
                for (const m of line.matchAll(re)) if (!(opts.keep && opts.keep(m[0]))) hits.push(m[0] + (/^(?:\.md)?#[\w-]*/.exec(line.slice(m.index + m[0].length)) || [''])[0]);
    return [...new Set(hits)];
}

// Only a doc at its new home, with no copy left at an old one, takes the new key: the move is then complete.
/**
 * @param {string} base
 * @param {string} domain
 * @param {Record<string, Homes>} homes
 * @returns {Keys}
 */
const completedKeys = (base, domain, homes) => Object.entries(homes).filter(([key, olds]) => fs.existsSync(path.join(base, domain, `${key}.md`))
    && olds.every(([folder, old]) => !fs.existsSync(path.join(base, folder, `${old}.md`))));

// The section keys this release renamed (the 2026-10-29 split): the map's two root files and the run book. What the update
// re-spells in the files the stack owns, and what update-preflight.js --respell plans for the ones it does not.
/** @type {{ 'ARCHITECTURE-AWARENESS': [[string, string]], 'ARCHITECTURE-ORIENTATION-AWARENESS': [[string, string]], 'RUN-AND-DEBUG-AWARENESS': [[string, string]] }} */
const KEY_RENAMES = {
    'ARCHITECTURE-AWARENESS': [['architecture', 'ARCHITECTURE']],
    'ARCHITECTURE-ORIENTATION-AWARENESS': [['architecture', 'ORIENTATION']],
    'RUN-AND-DEBUG-AWARENESS': [['awareness', 'PROJECT-AWARENESS']],
};
const ARCH_KEYS = Object.fromEntries(Object.entries(KEY_RENAMES).filter(([, [[folder]]]) => folder === 'architecture'));

// A sibling's `first_read:` line in the related-projects doc is a path in THAT repo (D10), never one of this project's
// refs, so a respell leaves it as it is; `heldLines` lists the ones it would have changed, by section.
const SIBLING_DOC = /(?:^|[\\/])RELATED-PROJECTS-AWARENESS(?:\.md$|[\\/])/;
const FIRST_READ = /^\s*first_read:/;
/**
 * @param {string} text
 * @param {Keys} keys
 * @param {string} domain
 * @param {KeyOptions} opts
 * @param {[number, string | undefined][]} held
 * @returns {string}
 */
function respellText(text, keys, domain, opts, held)
{
    /** @type {string | undefined} */
    let section = '';
    return text.split('\n').map((line, i) =>
    {
        const heading = /^## +(.+?)\s*$/.exec(line);
        if (heading) section = heading[1];
        const next = respellKeys(line, keys, domain, opts);
        if (next === line || !FIRST_READ.test(line)) return next;
        held.push([i + 1, section]);
        return line;
    }).join('\n');
}

// Each file the ids live in, re-spelled in place; the files rewritten, project-relative. `nameHeld`: name each
// first_read: line left as it was (only on the run that moved the docs, so a later run says nothing). `late` and
// `keep(file)` - a hit the file's own keep answers stays - are the pass after the move's (migrateArchitecture).
/**
 * @param {string[]} files
 * @param {Keys} keys
 * @param {string} domain
 * @param {{ projectRoot: string, label: string, fix: string, log: Log, strict?: boolean | undefined, sub?: boolean | undefined, late?: boolean | undefined, keep?: ((file: string) => (spelled: string) => boolean) | null | undefined, nameHeld?: boolean | undefined }} options
 * @returns {string[]}
 */
function respellFiles(files, keys, domain, { projectRoot, label, fix, log, strict = false, sub = false, late = false, keep = null, nameHeld = false })
{
    const out = [];
    /** @param {string} file @returns {string} */
    const rel = (file) => path.relative(projectRoot, file).split(path.sep).join('/');
    for (const file of files)
    {
        let text;
        try { text = fs.readFileSync(file, 'utf8'); } catch { continue; }
        /** @type {[number, string | undefined][]} */
        const held = [];
        const opts = { strict, sub, late, ...(keep ? { keep: keep(file) } : {}) };
        const next = SIBLING_DOC.test(file) ? respellText(text, keys, domain, opts, held) : respellKeys(text, keys, domain, opts);
        if (nameHeld)
            for (const [n, sibling] of held)
                log(`  !! docs migration (${label}): ${rel(file)}:${n} first_read: is a path in ${sibling || 'the sibling repo'} - left as it is; re-run /capture-awareness related-projects once ${sibling || 'it'} updates`);
        if (next === text) continue;
        try { fs.writeFileSync(file, next); out.push(rel(file)); log(`  docs migration (${label}): ${rel(file)} - section ids re-spelled to the ${domain}/ file keys`); }
        catch (err) { log(`  !! docs migration (${label}): ${rel(file)} still names the old section ids (${/** @type {NodeJS.ErrnoException} */ (err).code || /** @type {Error} */ (err).message}) - ${fix}`); }
    }
    return out;
}

// What the respell rewrites: the domains' watch.json and docs (root, references/, history/) - the awareness domain's
// included even before its watch.json exists - and the generated rules, but never USER-AWARENESS.md (the user's own
// notes, D10), the awareness rule (awarenessRule composes it whole right after) or the retired architecture marker it
// removes; plus every branch version's lane
// file under `.branches/<branch>/{,.base/,.conflict/}<domain>/<file key>/`.
/**
 * @param {string} base
 * @param {string[]} [rules]
 * @returns {string[]}
 */
function respellTargets(base, rules = [])
{
    const files = [];
    /**
     * @param {string} dir
     * @param {(name: string) => boolean} [test]
     * @returns {string[]}
     */
    const list = (dir, test = (n) => n.endsWith('.md')) => { try { return fs.readdirSync(dir).filter(test).sort().map((n) => path.join(dir, n)); } catch { return []; } };
    const names = [...new Set([...domains(base), ...(fs.existsSync(path.join(base, AWARENESS)) ? [AWARENESS] : [])])].sort();
    for (const name of names)
    {
        const dir = path.join(base, name);
        files.push(...list(dir, (n) => n === 'watch.json'), ...list(dir).filter((f) => !(name === AWARENESS && path.basename(f) === USER_DOC)),
            ...list(path.join(dir, 'references')), ...list(path.join(dir, 'history')));
    }
    files.push(...rules.filter((f) => !['alfred-architecture.md', 'alfred-awareness.md'].includes(path.basename(f))));
    const branches = path.join(base, '.branches');
    /** @param {string} dir @returns {string[]} */
    const dirsOf = (dir) => { try { return fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => path.join(dir, e.name)); } catch { return []; } };
    /** @param {string} dir @returns {string[]} */
    const walk = (dir) => [...list(dir), ...dirsOf(dir).flatMap(walk)];
    for (const branch of dirsOf(branches))
        for (const lane of [branch, path.join(branch, '.base'), path.join(branch, '.conflict')])
            for (const domain of dirsOf(lane).filter((d) => !path.basename(d).startsWith('.')))
                files.push(...walk(domain));
    return files;
}

// A file the stack does not own (the project's AGENTS.md / CLAUDE.md, a plan, the user's notes) is never rewritten: each
// line naming a renamed key is named once, for update-preflight.js --respell to plan (D5). Returns the lines named.
// A ref in a file the stack does not own whose spelled name is a file beside that file or at the project root - a team's
// own root ARCHITECTURE.md or ORIENTATION.md - names THAT file, never the moved map (final review C1).
/**
 * @param {string} projectRoot
 * @param {string} file
 * @returns {(spelled: string) => boolean}
 */
const ownFileRef = (projectRoot, file) => (spelled) => [path.dirname(file), projectRoot].some((dir) => fs.existsSync(path.join(dir, ...`${spelled}.md`.split('/'))));
// The pass after the move keeps a hit a file of that name answers - beside the citer, at the project root, at the docs root
// or in one of its folders (a team's own `ops/ARCHITECTURE.md`): only a ref no file answers is the old map's.
/**
 * @param {string} projectRoot
 * @param {string} base
 * @returns {(file: string) => (spelled: string) => boolean}
 */
const lateKeep = (projectRoot, base) => (file) => (spelled) =>
{
    const rel = `${spelled}.md`.split('/');
    /** @type {string[]} */
    let dirs = [];
    try { dirs = fs.readdirSync(base, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith('.')).map((e) => path.join(base, e.name)); } catch { /* no docs root */ }
    return ownFileRef(projectRoot, file)(spelled) || [base, ...dirs].some((dir) => fs.existsSync(path.join(dir, ...rel)));
};
// The project's own files named like an old key's file (`docs/ARCHITECTURE.md`), outside the docs root, project-relative:
// a late hit one of them answers may be the team's link, so it is kept (the 3.5.1 review, I2). Git's list where there is
// one (tracked and untracked, ignores applied), else a walk of at most 20,000 entries past .git and node_modules.
/**
 * @param {string} projectRoot
 * @param {string} base
 * @param {string[]} olds
 * @returns {string[]}
 */
function sameNamedFiles(projectRoot, base, olds)
{
    const names = new Set(olds.map((old) => `${old}.md`));
    /** @param {string} rel @returns {boolean} */
    const outside = (rel) => { const abs = path.join(projectRoot, ...rel.split('/')); return abs !== base && !abs.startsWith(base + path.sep); };
    try
    {
        const out = rt.execCommand('git', ['-C', projectRoot, 'ls-files', '-z', '-co', '--exclude-standard', '--', ...[...names].map((n) => `:(glob)**/${n}`)],
            { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
        return String(out).split('\0').filter((rel) => rel && names.has(/** @type {string} */ (rel.split('/').pop())) && outside(rel)).sort();
    }
    catch { /* no git work tree here: walk it */ }
    /** @type {string[]} */
    const found = [];
    let budget = 20000;
    /** @param {string} dir @returns {void} */
    const walk = (dir) =>
    {
        let entries;
        try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
        for (const e of entries)
        {
            if (--budget < 0) return;
            const at = path.join(dir, e.name);
            if (e.isDirectory()) { if (!['.git', 'node_modules'].includes(e.name) && at !== base) walk(at); }
            else if (e.isFile() && names.has(e.name)) found.push(path.relative(projectRoot, at).split(path.sep).join('/'));
        }
    };
    walk(projectRoot);
    return found.sort();
}
/**
 * @param {{ projectRoot: string, base: string, keys: Keys, label?: string | undefined, late?: boolean | undefined, keep?: ((file: string) => (spelled: string) => boolean) | null | undefined, log?: Log | undefined }} options
 * @returns {string[]}
 */
function nameForeignRefs({ projectRoot, base, keys, label = 'awareness', late = false, keep = null, log = () => {} })
{
    if (!keys.length) return [];
    /** @param {string} file @returns {string} */
    const rel = (file) => path.relative(projectRoot, file).split(path.sep).join('/');
    /** @type {string[]} */
    const named = [];
    for (const file of require('./selection.mts').foreignRefFiles(projectRoot, base))
    {
        let text;
        try { text = fs.readFileSync(file, 'utf8'); } catch { continue; }
        text.split('\n').forEach((line, i) =>
        {
            const hits = keyHits(line, keys, late ? { late: true, paths: true, keep: (keep || lateKeep(projectRoot, base))(file) } : { strict: true, refsOnly: true, keep: ownFileRef(projectRoot, file) });
            if (!hits.length) return;
            named.push(`${rel(file)}:${i + 1}`);
            log(`  !! docs migration (${label}): ${rel(file)}:${i + 1} names ${hits.join(', ')} - plan it with update-preflight.js --respell`);
        });
    }
    return named;
}

// THE PREFERENCES LAYOUT (the user's ruling of 2026-10-21): every doc under `preferences/` binds, and the shipped
// alfred-preferences.md rule says when each is read - before code changes, a design plan or a code discussion. The moves
// are DOCS_MIGRATIONS'; what a move leaves broken is here, migrateAwareness' way: the section ids the moved docs and
// watch.json name take the new file keys (`CODE-STYLE#naming` -> `PROJECT-CODE-PREFERENCES#naming`), code-style/watch.json
// joins preferences/watch.json, the branch versions under `.branches/` move to the folder the engine now composes, the old
// folder goes once it holds nothing else, and the generated project-code-style.md goes with it. Then the git doc: the
// crucial house git lines are seeded as GIT-PREFERENCES.md, and an existing one gets each locked entry it lacks - so the
// consent, checkpoint, safety, attribution and checks lines exist in every project.
const PREFERENCES = 'preferences';
/** @type {Record<string, Homes>} */
const PREFERENCES_HOMES = {
    'PROJECT-CODE-PREFERENCES': [['code-style', 'CODE-STYLE']],
    'PERSONAL-CODE-PREFERENCES': [[PREFERENCES, 'CODE-PREFERENCES']],
};
const GIT_SEED = path.join(__dirname, '..', '..', 'stack', 'skills', 'capture-preferences', 'references', 'git-seed.md');
const GIT_DOC = 'GIT-PREFERENCES.md';
const STYLE_RULE = 'project-code-style.md';
// Every capture of the code style opened its rule so, under each name the skill carried.
const STYLE_RULE_HEAD = /^# Project code style \(generated\b/m;
const LOCKED = /<!--\s*locked:\s*([a-z][a-z-]*)\s*-->/g;

/**
 * @param {{ projectRoot: string, base: string, log?: Log | undefined, spawn?: Spawn | undefined }} options
 */
function migratePreferences({ projectRoot, base, log = () => {}, spawn = spawnSync })
{
    /** @type {{ respelled: string[], overlays: string[], watch: string, git: string, rule: string, scopes: string[], reach: string[], tools: string[] }} */
    const out = { respelled: [], overlays: [], watch: 'none', git: 'none', rule: 'none', scopes: [], reach: [], tools: [] };
    if (!fs.existsSync(projectRoot)) return out;
    const dir = path.join(base, PREFERENCES);
    const keys = completedKeys(base, PREFERENCES, PREFERENCES_HOMES);
    const fix = 're-run /capture-preferences or /capture-awareness project-code-style';
    out.respelled = respellFiles(['watch.json', ...keys.map(([key]) => `${key}.md`)].map((n) => path.join(dir, n)), keys, PREFERENCES, { projectRoot, label: 'preferences', fix, log });
    out.overlays = moveOverlays(base, keys, PREFERENCES, 'preferences', log);
    const style = keys.find(([key]) => key === 'PROJECT-CODE-PREFERENCES');
    if (style)
    {
        out.watch = carryStyleWatch(base, style, log);
        moveStyleReferences(base, log);
        removeOldDomain(path.join(base, 'code-style'), log, { label: 'preferences', docs: new Set(['CODE-STYLE.md']) });
        out.rule = dropStyleRule(projectRoot, log);
    }
    out.git = seedGitPreferences(projectRoot, path.join(dir, GIT_DOC), log);
    out.scopes = deadScopeLines(projectRoot, dir, log);
    out.reach = mismatchLines(projectRoot, dir, log);
    out.tools = toolsRefreshLines(projectRoot, log, { spawn });
    return out;
}

// The tools inventory brought up to date where /capture-preferences tools took one: the snapshot's tools.js re-lists each
// server whose registration changed, in its own process so a server that hangs costs the update at most a minute. Nothing
// when no inventory was taken, or when the snapshot's capture has no refresh yet.
const TOOLS = path.join(__dirname, '..', '..', 'stack', 'skills', 'capture-preferences', 'scripts', 'tools.js');
const TOOLS_REFRESH_MS = 60000;
/**
 * @param {string} projectRoot
 * @param {Log} log
 * @param {{ spawn?: Spawn | undefined }} [options]
 * @returns {string[]}
 */
function toolsRefreshLines(projectRoot, log, { spawn = spawnSync } = {})
{
    let file;
    try { file = require(TOOLS).inventoryPath(projectRoot); } catch { return []; }
    if (!fs.existsSync(file)) return [];
    const r = spawn(process.execPath, [TOOLS, 'refresh', '--project', projectRoot], { cwd: projectRoot, env: process.env, encoding: 'utf8', timeout: TOOLS_REFRESH_MS, windowsHide: true });
    // What it said before a cap or a stop is kept; the reason follows it.
    const out = String(r.stdout || '').split(/\r?\n/).filter(Boolean);
    if (r.error && r.error.code === 'ETIMEDOUT') out.push(`!! tools: the inventory refresh did not finish in ${TOOLS_REFRESH_MS / 1000}s - its recorded tools stand; /capture-preferences tools takes it again`);
    else if (r.status !== 0) out.push(`!! tools: the inventory refresh stopped (${r.error ? r.error.code || r.error.name : `exit ${r.status}`}) - its recorded tools stand; /capture-preferences tools takes it again`);
    for (const line of out) log(`  ${line}`);
    return out;
}

// Whether a language server covers the project (lsp-coverage.mts, spec N2), checked on EVERY run - an inventory or not, a
// docs root pending or not (alfred-code.js runLayers calls it outside the docs block, final review M8) - by the snapshot's
// tools.js in its own process, so a huge tree costs the run at most its cap; the tool order reads the file.
// It speaks only when the result changed, so a re-run is quiet.
const TOOLS_LSP_MS = 30000;
/**
 * @param {string} projectRoot
 * @param {Log} log
 * @param {{ spawn?: Spawn | undefined }} [options]
 * @returns {string[]}
 */
function lspCoverageLines(projectRoot, log, { spawn = spawnSync } = {})
{
    if (!fs.existsSync(TOOLS) || !fs.existsSync(projectRoot)) return [];
    const r = spawn(process.execPath, [TOOLS, 'lsp', '--changed-only', '--project', projectRoot], { cwd: projectRoot, env: process.env, encoding: 'utf8', timeout: TOOLS_LSP_MS, windowsHide: true });
    const out = String(r.stdout || '').split(/\r?\n/).filter(Boolean);
    if (r.error && r.error.code === 'ETIMEDOUT') out.push(`!! lsp: the language-server check did not finish in ${TOOLS_LSP_MS / 1000}s - the last result stands; the next run checks again`);
    else if (r.status !== 0) out.push(`!! lsp: the language-server check stopped (${r.error ? r.error.code || r.error.name : `exit ${r.status}`}) - the last result stands; the next run checks again`);
    for (const line of out) log(`  ${line}`);
    return out;
}

// A code or architecture entry's Scope: glob that reaches no file: the hook hands that entry over for no edit (the user's
// ruling of 2026-10-22), so each is named on every run until it is fixed - through the capture's own reader, so lint and
// the update judge a glob one way. Nothing when the snapshot's capture has no reader yet.
/** @param {string} projectRoot @param {string} dir @param {Log} log @returns {string[]} */
function deadScopeLines(projectRoot, dir, log)
{
    /** @type {{ doc: { abs: string, file: string }, id: string, glob: string }[]} */
    let found;
    try { found = require(CAPTURE).deadScopes(projectRoot, dir); } catch { return []; }
    for (const x of found)
        log(`  !! preferences: ${path.relative(projectRoot, x.doc.abs).split(path.sep).join('/')} ${x.id} Scope: \`${x.glob}\` reaches no file - the first-edit hold hands ${x.id} over for no edit; fix the pattern through /capture-preferences`);
    return found.map((x) => `${x.doc.file} ${x.id} ${x.glob}`);
}
// A Scope: aimed at the wrong existing folder reaches files, so no line above names it; a Check: that measures files its
// Scope: never reaches is the one sign a script can see (the capture's reader, so lint and the update judge it one way).
/** @param {string} projectRoot @param {string} dir @param {Log} log @returns {string[]} */
function mismatchLines(projectRoot, dir, log)
{
    /** @type {{ doc: { abs: string, file: string }, id: string, files: number, sample: string, count: number }[]} */
    let found;
    try { found = require(CAPTURE).scopeMismatches(projectRoot, dir); } catch { return []; }
    for (const x of found)
        log(`  !! preferences: ${path.relative(projectRoot, x.doc.abs).split(path.sep).join('/')} ${x.id} Check: reaches ${x.files} its Scope: does not (${x.sample}) - the first-edit hold hands ${x.id} over only where its Scope: reaches; widen the Scope: or narrow the Check: through /capture-preferences`);
    return found.map((x) => `${x.doc.file} ${x.id} ${x.count}`);
}

// code-style/watch.json asks whether a language's section still holds when its files change - the code style is kept
// current from there. 'moved' (into an absent or `{}` preferences/watch.json), 'merged' (beside the entries that file
// holds), 'kept' (one of the two is not valid JSON - named) or 'none'. The stack's own `{}` switch-on carries nothing.
/**
 * @param {string} base
 * @param {[string, Homes]} style
 * @param {Log} log
 * @returns {'none' | 'kept' | 'merged' | 'moved'}
 */
function carryStyleWatch(base, style, log)
{
    const from = path.join(base, 'code-style', 'watch.json');
    const to = path.join(base, PREFERENCES, 'watch.json');
    let text;
    try { text = fs.readFileSync(from, 'utf8'); } catch { return 'none'; }
    if (/^\s*\{\s*\}\s*$/.test(text)) return 'none';
    /** @param {string} why @returns {'kept'} */
    const kept = (why) => { log(`  !! docs migration (preferences): code-style/watch.json is left in place - ${why}; merge it by hand into preferences/watch.json`); return 'kept'; };
    /** @param {string} t @returns {WatchFile} */
    const object = (t) => { const v = JSON.parse(t); if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('not an object'); return v; };
    const respelled = respellKeys(text, [style], PREFERENCES);
    let theirs;
    try { theirs = object(respelled); } catch { return kept('it is not valid JSON'); }
    let current = null;
    try { current = fs.readFileSync(to, 'utf8'); } catch { /* absent - the style's entries become the file */ }
    let ours = null;
    if (current !== null && !/^\s*\{\s*\}\s*$/.test(current))
    {
        try { ours = object(current); } catch { return kept('preferences/watch.json is not valid JSON'); }
    }
    let next = respelled;
    if (ours)
    {
        /** @param {string[] | undefined} a @param {string[] | undefined} b @returns {string[]} */
        const union = (a, b) => [...new Set([...(a || []), ...(b || [])])];
        const merged = { ...theirs, ...ours };
        if (ours.sourceRoots || theirs.sourceRoots) merged.sourceRoots = union(ours.sourceRoots, theirs.sourceRoots);
        if (ours.watch || theirs.watch) merged.watch = [...(ours.watch || []), ...(theirs.watch || [])];
        if (ours.notOwned || theirs.notOwned) merged.notOwned = union(ours.notOwned, theirs.notOwned);
        next = stringifyLike(merged, formatOf(current));
    }
    try { fs.mkdirSync(path.dirname(to), { recursive: true }); fs.writeFileSync(to, next); fs.rmSync(from); }
    catch (err) { return kept(`it could not be carried over (${/** @type {NodeJS.ErrnoException} */ (err).code || /** @type {Error} */ (err).message})`); }
    log(`  docs migration (preferences): code-style/watch.json ${ours ? 'merged into' : '->'} preferences/watch.json - its section ids re-spelled`);
    return ours ? 'merged' : 'moved';
}

// The style doc's overflow, absent-only: a file already in preferences/references/ keeps the old one where it is.
/** @param {string} base @param {Log} log @returns {void} */
function moveStyleReferences(base, log)
{
    const from = path.join(base, 'code-style', 'references');
    let names;
    try { names = fs.readdirSync(from).filter((n) => !OS_LITTER.has(n)); } catch { return; }
    for (const name of names)
        migrateDocsFile(path.join(from, name), path.join(base, PREFERENCES, 'references', name), 'preferences', { log });
}

// The generated rule was the style doc's condensed copy, loaded wherever a matching file was touched; the doc is read on
// trigger now (alfred-preferences.md), so the copy goes - only the capture's own text, and only once the doc moved.
/** @param {string} projectRoot @param {Log} log @returns {'none' | 'kept' | 'failed' | 'removed'} */
function dropStyleRule(projectRoot, log)
{
    const file = path.join(projectRoot, '.claude', 'rules', STYLE_RULE);
    let text;
    try { text = fs.readFileSync(file, 'utf8'); } catch { return 'none'; }
    if (!STYLE_RULE_HEAD.test(text))
    {
        log(`  !! .claude/rules/${STYLE_RULE} is not the capture's text, so it was kept - the code style is read from preferences/PROJECT-CODE-PREFERENCES.md now; remove the rule by hand`);
        return 'kept';
    }
    try { fs.rmSync(file); }
    catch (err) { log(`  !! .claude/rules/${STYLE_RULE} could not be removed (${/** @type {NodeJS.ErrnoException} */ (err).code || /** @type {Error} */ (err).message}) - remove it by hand`); return 'failed'; }
    log(`  docs migration (preferences): .claude/rules/${STYLE_RULE} removed - the code style is preferences/PROJECT-CODE-PREFERENCES.md, read before any code change`);
    return 'removed';
}

/** @param {unknown} t @returns {string} */
const norm = (t) => String(t).replace(/\r\n/g, '\n').trim();

// The seed's entries, each with its locked key: the text from its `##` heading up to the next one.
/** @param {string} seed @returns {SeedEntry[]} */
function seedEntries(seed)
{
    return seed.split(/\n(?=## )/).filter((part) => part.startsWith('## ')).map((part) => {
        const m = /<!--\s*locked:\s*([a-z][a-z-]*)\s*-->/.exec(part);
        return { text: part.replace(/\s+$/, ''), locked: m ? m[1] : null };
    });
}

// The capture's own parser, so the update and `preferences.js lint` judge a locked entry one way; null when the skill is
// not in the snapshot (the restore and the copy check then wait for a snapshot that has it).
const CAPTURE = path.join(__dirname, '..', '..', 'stack', 'skills', 'capture-preferences', 'scripts', 'preferences.js');
const LOCKED_FIELDS = ['Rule', 'Scope', 'Why', 'Except', 'Check'];
/** @param {unknown} t @returns {string} */
const foldText = (t) => String(t || '').replace(/\s+/g, ' ').trim();
/** @returns {SectionParser | null} */
function captureParser()
{
    try { return require(CAPTURE).parseSections; } catch { return null; }
}
// The doc's entries as line spans, a `##` heading to the next one; a fenced block is the entry's text.
/** @param {string[]} lines @returns {Span[]} */
function entrySpans(lines)
{
    /** @type {Span[]} */
    const out = [];
    /** @type {string | null | undefined} */
    let fence = null;
    lines.forEach((line, i) =>
    {
        const fm = /^\s*(`{3,}|~{3,})/.exec(line);
        if (fence) { if (fm && (/** @type {string} */ (fm[1]))[0] === fence) fence = null; return; }
        if (fm) { fence = (/** @type {string} */ (fm[1]))[0]; return; }
        if (!/^## /.test(line)) return;
        if (out.length) /** @type {Span} */ (out[out.length - 1]).end = i;
        out.push({ start: i, end: lines.length });
    });
    return out;
}

// Every seed a release shipped, verbatim, so an entry still as a release seeded it is told from the user's own text.
const SHIPPED_GIT_SEEDS = ['git-seed-2.9.0.md', 'git-seed-3.19.6.md'].map((name) => path.join(__dirname, name));
/** @param {Section} sec @returns {string} */
const fieldsOf = (sec) => LOCKED_FIELDS.map((f) => foldText(sec.fields[f])).join('\n');
/** @param {SectionParser} parse @returns {Section[]} */
function shippedSections(parse)
{
    const out = [];
    for (const file of SHIPPED_GIT_SEEDS)
    {
        try { out.push(...parse(fs.readFileSync(file, 'utf8'))); }
        catch { /* a snapshot without it carries nothing */ }
    }
    return out;
}

// The seed keeps only the crucial git lines (the user's ruling of 2026-10-21): consent, the checkpoint, never losing work,
// no AI attribution and never bypassing a check - every one locked. An entry an earlier seed wrote and this one dropped
// goes while it is still word for word as shipped, its id joining Retired:; one this seed now locks takes the lock in
// place; a lock on a key the seed no longer has is dropped and the entry, changed by the user, stays as theirs. A locked
// entry whose text the seed rewrote is restoreLocked's.
/**
 * @param {string} text
 * @param {string} seed
 * @param {string} rel
 * @param {Log} log
 * @returns {{ text: string, retired: string[], locked: (string | null | undefined)[], unlocked: (string | undefined)[] }}
 */
function carryShippedEntries(text, seed, rel, log)
{
    /** @type {{ text: string, retired: string[], locked: (string | null | undefined)[], unlocked: (string | undefined)[] }} */
    const out = { text, retired: [], locked: [], unlocked: [] };
    const parse = captureParser();
    if (!parse) return out;
    const now = parse(seed);
    const nowLocked = new Map(now.filter((sec) => sec.locked).map((sec) => [sec.locked, sec]));
    const nowFields = new Set(now.map(fieldsOf));
    const dropped = new Set(shippedSections(parse).map(fieldsOf).filter((f) => !nowFields.has(f)));
    const lines = text.replace(/\r\n/g, '\n').split('\n');
    const have = new Set(parse(text).map((sec) => sec.locked).filter(Boolean));
    for (const span of entrySpans(lines).reverse())
    {
        const [sec] = parse(lines.slice(span.start, span.end).join('\n'));
        if (!sec || (sec.locked && nowLocked.has(sec.locked))) continue;
        const name = sec.id || sec.heading;
        const lockAt = lines.slice(span.start, span.end).findIndex((l) => LOCKED_LINE.test(l));
        const adopt = !sec.locked && [...nowLocked].find(([key, s]) => !have.has(key) && fieldsOf(s) === fieldsOf(sec));
        if (adopt)
        {
            const idAt = lines.slice(span.start, span.end).findIndex((l) => /^\s*<!--\s*id:/.test(l));
            lines.splice(span.start + (idAt < 0 ? 0 : idAt) + 1, 0, `<!-- locked: ${adopt[0]} -->`);
            have.add(adopt[0]);
            out.locked.unshift(adopt[0]);
            log(`  preferences: ${rel} - ${name} is the house '${adopt[0]}' line, now locked`);
        }
        else if (dropped.has(fieldsOf(sec)))
        {
            lines.splice(span.start, span.end - span.start);
            if (sec.id) out.retired.unshift(sec.id);
            log(`  preferences: ${rel} - removed ${name}, a git line the seed no longer carries (unchanged since it was seeded)`);
        }
        else if (sec.locked)
        {
            lines.splice(span.start + lockAt, 1);
            out.unlocked.unshift(name);
            log(`  !! preferences: ${rel} ${name} was locked as '${sec.locked}', a key the seed no longer has - its lock is dropped and the entry, changed since it was seeded, stays yours`);
        }
    }
    if (!out.retired.length && !out.locked.length && !out.unlocked.length) return out;
    if (out.retired.length)
    {
        const at = lines.findIndex((l) => /^Retired:/.test(l));
        const prior = at < 0 ? [] : /** @type {string} */ (lines[at]).replace(/^Retired:\s*/, '').split(/\s*,\s*/).filter(Boolean);
        const ids = [...new Set([...prior, ...out.retired])].sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)));
        const line = `Retired: ${ids.join(', ')}`;
        if (at >= 0) lines[at] = line;
        else
        {
            // under Updated:, else under the title, else above the first entry - the head the capture reads it from; a doc
            // with no Updated: line had it written above its title (review 2026-10-23)
            const updated = lines.findIndex((l) => /^Updated:/.test(l));
            const title = lines.findIndex((l) => /^#\s+\S/.test(l));
            const first = entrySpans(lines)[0];
            if (updated >= 0) lines.splice(updated + 1, 0, line);
            else if (title >= 0 && (!first || title < first.start)) lines.splice(title + 1, 0, '', line);
            else if (first) lines.splice(first.start, 0, line, '');
            else lines.unshift(line);
        }
    }
    out.text = `${lines.join('\n').replace(/\s+$/, '')}\n`;
    return out;
}
const LOCKED_LINE = /^\s*<!--\s*locked:\s*[a-z][a-z-]*\s*-->\s*$/;

// A locked entry is the seed's word for word (audit 2026-10-21 Q-4, ruling 'Restore it on update'): one whose fields moved
// gets the seed's lines back under its own heading and id, and the text it held is named - or, when it held an earlier
// seed's text for that key, it is updated to this one's. An unlocked entry under a locked one's title (the lock dropped,
// edge 110) is named, never removed - the user's text. Returns the restored and the updated keys.
/**
 * @param {string} text
 * @param {string} seed
 * @param {string} rel
 * @param {Log} log
 * @returns {{ text: string, restored: string[], updated: string[] }}
 */
function restoreLocked(text, seed, rel, log)
{
    const parse = captureParser();
    if (!parse) return { text, restored: [], updated: [] };
    const seedByKey = new Map(parse(seed).filter((sec) => sec.locked).map((sec) => [sec.locked, sec]));
    const seedText = new Map(seedEntries(seed).filter((e) => e.locked).map((e) => [e.locked, e.text]));
    const shipped = new Set(shippedSections(parse).filter((sec) => sec.locked).map((sec) => `${sec.locked}\n${fieldsOf(sec)}`));
    const lines = text.replace(/\r\n/g, '\n').split('\n');
    const restored = [];
    const updated = [];
    for (const span of entrySpans(lines).reverse())
    {
        const block = lines.slice(span.start, span.end);
        const [sec] = parse(block.join('\n'));
        if (!sec) continue;
        if (!sec.locked)
        {
            const twin = [...seedByKey].find(([, v]) => foldText(v.title).toLowerCase() === foldText(sec.title).toLowerCase());
            if (twin) log(`  !! preferences: ${rel} ${sec.id || sec.heading} repeats the locked '${twin[0]}' entry's title without its lock - remove it; a locked entry is never edited (preferences.js lint names it)`);
            continue;
        }
        const want = seedByKey.get(sec.locked);
        if (!want) continue;
        const moved = LOCKED_FIELDS.filter((f) => foldText(sec.fields[f]) !== foldText(want.fields[f]));
        if (!moved.length) continue;
        let last = block.length;
        while (last > 1 && !/** @type {string} */ (block[last - 1]).trim()) last--;
        const idLine = block.find((l) => /^\s*<!--\s*id:/.test(l)) || `<!-- id: ${String(sec.id || '').toLowerCase()} -->`;
        // @ts-expect-error - seedText holds the key only where seedEntries and the capture's parser agree on it; a guard would turn the TypeError into another failure
        const body = seedText.get(sec.locked).split('\n').slice(1).filter((l) => !/^\s*<!--\s*id:/.test(l));
        lines.splice(span.start, last, /** @type {string} */ (block[0]), idLine, ...body);
        if (shipped.has(`${sec.locked}\n${fieldsOf(sec)}`))
        {
            log(`  preferences: ${rel} - updated the locked '${sec.locked}' entry (${sec.id || sec.heading}) to this release's text`);
            updated.unshift(sec.locked);
            continue;
        }
        const was = moved.map((f) => `${f}: ${sec.fields[f] === undefined ? '(none)' : sec.fields[f]}`).join('; ');
        log(`  preferences: ${rel} - restored the locked '${sec.locked}' entry (${sec.id || sec.heading}) from the seed; it read: ${was.length > 300 ? `${was.slice(0, 299)}...` : was}`);
        restored.unshift(sec.locked);
    }
    return { text: lines.join('\n'), restored, updated };
}

// 'seeded', 'present', 'failed', or what changed, `; `-joined: 'retired <ids>', 'locked <keys>', 'unlocked <ids>',
// 'updated <keys>', 'restored <keys>', 'merged <keys>'. An id is never reused: a merged entry takes the number past every
// id the doc has used, its Retired: line included.
/** @param {string} projectRoot @param {string} file @param {Log} log @returns {string} */
function seedGitPreferences(projectRoot, file, log)
{
    const rel = path.relative(projectRoot, file).split(path.sep).join('/');
    let text = null;
    try { text = fs.readFileSync(file, 'utf8'); }
    catch (err)
    {
        if (/** @type {NodeJS.ErrnoException} */ (err).code !== 'ENOENT') { log(`  !! preferences: ${rel} could not be read (${/** @type {NodeJS.ErrnoException} */ (err).code || /** @type {Error} */ (err).message}) - its locked git entries are not checked; fix it, then re-run /alfred-code:update`); return 'failed'; }
    }
    let seed;
    try { seed = fs.readFileSync(GIT_SEED, 'utf8').replace(/__TODAY__/g, new Date().toISOString().slice(0, 10)); }
    catch (err) { log(`  !! preferences: the git seed could not be read (${/** @type {NodeJS.ErrnoException} */ (err).code || /** @type {Error} */ (err).message}) - ${rel} is not ${text === null ? 'seeded' : 'checked'}; re-run /alfred-code:update`); return 'failed'; }
    // A blank doc is no doc: appending to it would leave the entries with no title and no Updated: (audit PF-20).
    if (text === null || !text.trim())
    {
        try { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, seed); }
        catch (err) { log(`  !! preferences: ${rel} could not be written (${/** @type {NodeJS.ErrnoException} */ (err).code || /** @type {Error} */ (err).message}) - the house git lines are in no doc; re-run /alfred-code:update`); return 'failed'; }
        log(`  preferences: ${rel} seeded with the house git lines - consent, checkpoint, safety, attribution and checks, each locked`);
        return 'seeded';
    }
    const carried = carryShippedEntries(text, seed, rel, log);
    const fixed = restoreLocked(carried.text, seed, rel, log);
    const have = new Set([...fixed.text.matchAll(LOCKED)].map((m) => m[1]));
    const missing = seedEntries(seed).filter((e) => e.locked && !have.has(e.locked));
    /** @type {[string, unknown[]][]} */
    const changed = [['retired', carried.retired], ['locked', carried.locked], ['unlocked', carried.unlocked], ['updated', fixed.updated], ['restored', fixed.restored]];
    if (!missing.length && changed.every(([, list]) => !list.length)) return 'present';
    const used = [...fixed.text.matchAll(/^## G(\d+)\b/gm), ...(((/^Retired:\s*(.*)$/m.exec(fixed.text) || [])[1] || '').matchAll(/\bG(\d+)\b/g))].map((m) => Number(m[1]));
    let n = used.length ? Math.max(...used) : 0;
    const added = missing.map((e) => { n += 1; return e.text.replace(/^## G\d+ /, `## G${n} `).replace(/<!--\s*id:\s*g\d+\s*-->/, `<!-- id: g${n} -->`); });
    const next = added.length ? `${fixed.text.replace(/\s+$/, '')}\n\n${added.join('\n\n')}\n` : fixed.text;
    /** @param {unknown[]} list @returns {string} */
    const keys = (list) => list.join(', ');
    try { fs.writeFileSync(file, next); }
    catch (err) { log(`  !! preferences: ${rel} differs from this release's git lines and could not be written (${/** @type {NodeJS.ErrnoException} */ (err).code || /** @type {Error} */ (err).message}) - re-run /alfred-code:update`); return 'failed'; }
    const names = keys(missing.map((e) => e.locked));
    if (added.length) log(`  preferences: ${rel} - added the locked entries it lacked: ${names}`);
    return [...changed, /** @type {[string, unknown[]]} */ (['merged', missing.map((e) => e.locked)])].filter(([, list]) => list.length).map(([verb, list]) => `${verb} ${keys(list)}`).join('; ');
}

// THE AWARENESS LAYOUT (the user's ruling of 2026-10-16): the inventory, the run book and the sibling doc live in ONE
// domain, `awareness/`, which ONE generated rule, `alfred-awareness.md`, imports into every session. The file moves are
// DOCS_MIGRATIONS'; what a plain move leaves broken is here, once each doc sits at its new home and not its old one: the
// section ids its watch.json and its own text name take the new file key (`PROJECT-CAPABILITIES#build`,
// `RELATED-PROJECTS#acme`), the branch versions under `.branches/` (local versioning) move to the folder the engine now
// composes, and an old folder holding nothing else goes. Then the inventory: the capabilities rule's body becomes
// AGENTS-AWARENESS.md, since a capture never re-runs by itself. Last the rule, written by the capture's own script
// (`--rule`), so an update and a capture write the same bytes; it removes each rule it supersedes only when that rule
// still holds the capture's own text - one the user changed is named and kept.
const AWARENESS = 'awareness';
const AGENTS_DOC = 'AGENTS-AWARENESS.md';
const USER_DOC = 'USER-AWARENESS.md';
const AWARENESS_SCRIPT = path.join(__dirname, '..', '..', 'stack', 'skills', 'capture-awareness', 'scripts', 'awareness-state.js');
// Each awareness doc's earlier homes, as `[folder, file key]` - newest last, the order the moves above ran.
/** @type {Record<string, Homes>} */
const AWARENESS_HOMES = {
    'RUN-AND-DEBUG-AWARENESS': [['project-capabilities', 'PROJECT-CAPABILITIES'], ['project-awareness', 'PROJECT-AWARENESS'], ['awareness', 'PROJECT-AWARENESS']],
    'RELATED-PROJECTS-AWARENESS': [['related-projects', 'RELATED-PROJECTS']],
};
const INVENTORY_RULE = 'alfred-agent-awareness.md';

// `renamed`: this run gave the run book its new name, so the lines a respell leaves (a sibling's first_read:, a file the
// stack does not own) are named now, once.
/**
 * @param {{ projectRoot: string, base: string, docsPath?: string | null | undefined, rules?: string[] | undefined, renamed?: boolean | undefined, log?: Log | undefined }} options
 */
function migrateAwareness({ projectRoot, base, docsPath, rules = [], renamed = false, log = () => {} })
{
    /** @type {{ respelled: string[], overlays: string[], agents: string, rule: string }} */
    const out = { respelled: [], overlays: [], agents: 'none', rule: 'none' };
    const dir = path.join(base, AWARENESS);
    const keys = completedKeys(base, AWARENESS, AWARENESS_HOMES);
    // The branch versions first, so the respell below reaches them at their new key.
    out.overlays = moveOverlays(base, keys, AWARENESS, 'awareness', log);
    out.respelled = respellFiles(respellTargets(base, rules), keys, AWARENESS, { projectRoot, label: 'awareness', fix: 're-run /capture-awareness', log, nameHeld: renamed });
    if (renamed) nameForeignRefs({ projectRoot, base, keys: completedKeys(base, AWARENESS, { 'RUN-AND-DEBUG-AWARENESS': KEY_RENAMES['RUN-AND-DEBUG-AWARENESS'] }), log });
    for (const folder of ['project-capabilities', 'project-awareness', 'related-projects'])
        removeOldDomain(path.join(base, folder), log, { label: 'awareness', docs: OLD_DOMAIN_DOCS, others: OLD_DOMAIN_OTHERS });
    out.agents = inventoryToDoc({ projectRoot, dir, rules, log });
    out.rule = awarenessRule({ projectRoot, docsPath, log });
    return out;
}

// A branch's versions of a section sit at `.branches/<branch>/<domain>/<file key>/<id>.md`, with its base and conflict
// marker under `.base/` and `.conflict/` the same way (docs.js overlayParts): the folder pair moves whole, never over
// one already there.
/**
 * @param {string} base
 * @param {Keys} keys
 * @param {string} domain
 * @param {string} label
 * @param {Log} log
 * @returns {string[]}
 */
function moveOverlays(base, keys, domain, label, log)
{
    /** @type {string[]} */
    const moved = [];
    const branches = path.join(base, '.branches');
    let names;
    try { names = fs.readdirSync(branches, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name); }
    catch { return moved; }
    for (const name of names)
        for (const lane of ['', '.base', '.conflict'])
            for (const [key, homes] of keys)
                for (const [folder, old] of homes)
                {
                    const from = path.join(branches, name, lane, folder, old);
                    const to = path.join(branches, name, lane, domain, key);
                    try { if (!fs.statSync(from).isDirectory()) continue; }
                    catch { continue; }
                    const shown = ['.branches', name, lane].filter(Boolean).join('/');
                    if (fs.existsSync(to))
                    {
                        log(`  !! docs migration (${label}): ${shown}/${domain}/${key}/ already exists - ${shown}/${folder}/${old}/ is left in place; compare and remove it by hand`);
                        continue;
                    }
                    fs.mkdirSync(path.dirname(to), { recursive: true });
                    fs.renameSync(from, to);
                    removeIfEmpty(path.dirname(from), () => {}, '');
                    moved.push(`${shown}/${domain}/${key}`);
                    log(`  docs migration (${label}): ${shown}/${folder}/${old}/ -> ${shown}/${domain}/${key}/`);
                }
    return moved;
}

// A folder holding nothing but OS litter goes; anything else in it keeps it.
/** @param {string} dir @param {Log} log @param {string} label @returns {boolean} */
function removeIfEmpty(dir, log, label)
{
    let left;
    try { left = fs.readdirSync(dir); }
    catch { return false; }
    if (!left.every((n) => OS_LITTER.has(n))) return false;
    try
    {
        for (const n of left) fs.rmSync(path.join(dir, n), { force: true });
        fs.rmdirSync(dir);
    }
    catch { return false; }
    if (label) log(`  docs migration (${label}): ${path.basename(dir)}/ removed - nothing is left in it`);
    return true;
}

// An old domain folder goes once its doc moved: a `{}` watch.json is the stack's own switch-on (no capture writes an
// entry into the sibling domain), and an empty `references/` folder holds nothing. Anything else keeps it, and is named
// - a folder left silently looked like a live domain (the 2026-10-16 matrix: a 0-byte watch.json). Not named: a doc
// still there (`docs` - its move row said why), and `others` - the run book's credentials file and nested .gitignore,
// which adoptCredentials and pruneNestedIgnores take later in the run.
const OLD_DOMAIN_OTHERS = new Set(['credentials.local.env', '.gitignore']);
const OLD_DOMAIN_DOCS = new Set(['PROJECT-CAPABILITIES.md', 'PROJECT-AWARENESS.md', 'RELATED-PROJECTS.md']);
/**
 * @param {string} folder
 * @param {Log} log
 * @param {{ label: string, docs?: Set<string>, others?: Set<string> }} options
 * @returns {boolean}
 */
function removeOldDomain(folder, log, { label, docs = new Set(), others = new Set() })
{
    // a folder absent before this call is no move of this run's: nothing to say
    if (!fs.existsSync(folder)) return false;
    const watch = path.join(folder, 'watch.json');
    try { if (/^\s*\{\s*\}\s*$/.test(fs.readFileSync(watch, 'utf8'))) removeKeepingHistory(watch); } catch { /* none, or not the stack's */ }
    for (const sub of ['references', 'history']) { try { fs.rmdirSync(path.join(folder, sub)); } catch { /* none, or not empty */ } }
    // `git rm` of a tracked watch.json takes the folder it emptied with it (351-m3)
    if (!fs.existsSync(folder)) { if (label) log(`  docs migration (${label}): ${path.basename(folder)}/ removed - nothing is left in it`); return true; }
    if (removeIfEmpty(folder, log, label)) return true;
    let left;
    try { left = fs.readdirSync(folder).filter((n) => !OS_LITTER.has(n)).sort(); }
    catch { return false; }
    if (left.some((n) => docs.has(n))) return false;
    const theirs = left.filter((n) => !others.has(n));
    if (theirs.length) log(`  !! docs migration (${label}): ${path.basename(folder)}/ kept - it still holds ${theirs.join(', ')}, which the move does not take; compare with ${label}/ and remove it by hand`);
    return false;
}

// 'none' (no inventory rule), 'present' (the doc is there already), 'moved', 'yours' (named), 'failed'. The body moves
// whole, its frontmatter dropped - the doc is imported, so a frontmatter block would reach every session as text.
/**
 * @param {{ projectRoot: string, dir: string, rules?: string[] | undefined, log?: Log | undefined }} options
 * @returns {'none' | 'present' | 'moved' | 'yours' | 'failed'}
 */
function inventoryToDoc({ projectRoot, dir, rules = [], log = () => {} })
{
    const file = rules.find((f) => path.basename(f) === INVENTORY_RULE);
    if (!file) return 'none';
    const doc = path.join(dir, AGENTS_DOC);
    if (fs.existsSync(doc)) return 'present';
    const shown = path.relative(projectRoot, file).split(path.sep).join('/');
    let text;
    try { text = fs.readFileSync(file, 'utf8'); } catch { return 'none'; }
    if (!/<!--\s*policy-rev:/.test(text))
    {
        log(`  !! ${shown} carries no policy stamp, so it is not the capture's own text and was not moved - re-run /capture-awareness`);
        return 'yours';
    }
    const body = text.replace(/\r\n/g, '\n').replace(/^---\n[\s\S]*?\n---\n+/, '');
    try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(doc, body); }
    catch (err) { log(`  !! docs migration (awareness): ${shown} could not become ${AGENTS_DOC} (${/** @type {NodeJS.ErrnoException} */ (err).code || /** @type {Error} */ (err).message}) - re-run /capture-awareness`); return 'failed'; }
    log(`  docs migration (awareness): ${shown} -> ${path.relative(projectRoot, doc).split(path.sep).join('/')} (its body; the rule goes once alfred-awareness.md imports it)`);
    return 'moved';
}

// The rule, from the capture's own script: its verdict ('not written ...', 'created ...', 'unchanged ...'), or 'failed'.
/** @param {{ projectRoot: string, docsPath?: string | null | undefined, log?: Log | undefined }} options @returns {string} */
function awarenessRule({ projectRoot, docsPath, log = () => {} })
{
    let script;
    try { script = require(AWARENESS_SCRIPT); }
    catch (err) { log(`  !! awareness: the capture's script could not be loaded (${/** @type {NodeJS.ErrnoException} */ (err).code || /** @type {Error} */ (err).message}) - re-run /capture-awareness to write .claude/rules/alfred-awareness.md`); return 'failed'; }
    /** @type {[string, string][]} */
    const said = [];
    const docs = String(docsPath || '').replace(/\\/g, '/').replace(/\/+$/, '');
    const result = script.writeAwarenessRule(projectRoot, { docs, print: false, say: (/** @type {string} */ label, /** @type {string} */ value) => said.push([label, value]) });
    // The size lines go with a rule this run wrote; an unchanged rule says nothing, but a doc over its budget, every run.
    const wrote = said.some(([label, value]) => label === 'RULE' && /^(?:created|refreshed)\b/.test(value));
    for (const [label, value] of said)
    {
        // A quiet update says nothing: no doc, nothing to import, or the rule already current.
        if (label === 'IMPORTS' || (label === 'size' && !wrote) || (label === 'RULE' && /^(?:not written - (?:no awareness doc|nothing to import)|unchanged)/.test(value))) continue;
        const warn = label === 'over budget' || /^(?:FAIL|kept)/.test(value) || (label === 'WATCH' && /not valid|not a JSON|could not/.test(value));
        log(`  ${warn ? '!! ' : ''}awareness: ${label.toLowerCase()} - ${value}`);
    }
    return result.code ? 'failed' : result.rule;
}

// THE ARCHITECTURE MOVE (spec 2026-10-29 2.1): the map leaves architecture/ for the ONE awareness domain, flat -
// ARCHITECTURE.md and ORIENTATION.md take the domain's -AWARENESS names (layout.mts ARCH_RENAME), references/ and history/
// keep theirs. Six steps, the first undone whole on a failure: (1) the files, through migrateLayout's own move; (2) the
// watch merge; (3) the branch versions; (4) the respell of every ref the stack wrote, and a `!!` line for each file it
// does not own; (5) the emptied architecture/; (6) the awareness rule, which points at the map and removes the 3.3.0
// marker rule. A marker under <data root>/state/migrations/ holds open a run that threw past step 1, and the next update
// finishes it from what is on disk (D9). With neither the folder nor the marker, a later update runs the LATE pass alone
// (the 3.5.0 review, M7: a teammate's branch merged after the move brings old-key refs back): for each map file at its new
// home it re-spells only the engine's two ref spellings in the files the stack owns and names them in the others, keeping
// every hit a file of that name answers - beside the citer, at the project or docs root, in a docs-root folder (`lateKeep`),
// or anywhere else in the project (`sameNamedFiles`, named in the stack's own files) - and every sub-folder ref a project
// folder answers, so a project's own `ARCHITECTURE.md#x` still survives (the 3.5.1 review, I1 / I2). It first moves any
// branch version the merge brought back under architecture/ (351-m5), and names a path to the old file in a file it does not
// own (`.alfred/docs/architecture/ARCHITECTURE.md#x`, `../architecture/...` - 351-m4), never rewriting one. No marker, watch
// merge or rule write. Returns { moved, kept, merged, overlays, respelled, removed }.
const ARCH = 'architecture';
const ARCH_PENDING = ['state', 'migrations', 'architecture-move.pending'];
/**
 * @param {{ projectRoot: string, docsPath?: string | null | undefined, dataPath?: string | null | undefined, rules?: string[] | undefined, log?: Log | undefined }} options
 */
function migrateArchitecture({ projectRoot, docsPath, dataPath, rules = [], log = () => {} })
{
    const base = path.resolve(projectRoot, String(docsPath || '').replace(/\/+$/, ''));
    const marker = path.resolve(projectRoot, String(dataPath || '.alfred'), ...ARCH_PENDING);
    const old = path.join(base, ARCH);
    /** @type {{ moved: string[], kept: string[], merged: string, overlays: string[], respelled: string[], removed: boolean }} */
    const out = { moved: [], kept: [], merged: 'none', overlays: [], respelled: [], removed: false };
    let isDir = false;
    try { isDir = fs.statSync(old).isDirectory(); } catch { isDir = false; }
    const resumed = fs.existsSync(marker);
    if (!isDir && !resumed)
    {
        const keys = completedKeys(base, AWARENESS, ARCH_KEYS);
        if (!keys.length) return out;
        const opts = { projectRoot, label: 'awareness', fix: 're-run /alfred-code:update', log };
        const subs = ['references', 'history'].map((sub) => /** @type {[string, Homes]} */ ([sub, [[ARCH, sub]]]));
        // a branch version a teammate's merge brought back under architecture/ moves first, so the respell reaches it (351-m5)
        out.overlays = moveOverlays(base, [...keys, ...subs], AWARENESS, 'awareness', log);
        const targets = respellTargets(base, rules);
        // a hit a file answers stays; one a team file of that name elsewhere answers stays too, named below in the stack's files
        const answered = lateKeep(projectRoot, base);
        const elsewhere = sameNamedFiles(projectRoot, base, [...new Set(keys.flatMap(([, homes]) => homes.map(([, old]) => old)))]);
        /** @param {string} spelled @returns {string | undefined} */
        const teamFile = (spelled) => elsewhere.find((rel) => rel === `${spelled}.md` || rel.endsWith(`/${spelled}.md`));
        /** @param {string} file @returns {(spelled: string) => boolean} */
        const keep = (file) => (spelled) => answered(file)(spelled) || Boolean(teamFile(spelled));
        // a sub-folder ref a project folder of that name answers (`architecture/references/`) stays as written
        /** @param {string} file @returns {(spelled: string) => boolean} */
        const subKeep = (file) => (spelled) => [path.dirname(file), projectRoot].some((dir) => fs.existsSync(path.join(dir, ...spelled.split('/'))));
        out.respelled = [...new Set([...respellFiles(targets, keys, AWARENESS, { ...opts, late: true, keep }),
            ...respellFiles(targets, subs, AWARENESS, { ...opts, sub: true, keep: subKeep })])];
        /** @param {string} file @returns {string} */
        const rel = (file) => path.relative(projectRoot, file).split(path.sep).join('/');
        for (const file of targets)
        {
            let text;
            try { text = fs.readFileSync(file, 'utf8'); } catch { continue; }
            text.split('\n').forEach((line, i) =>
            {
                const hits = keyHits(line, keys, { late: true, keep: (spelled) => answered(file)(spelled) || !teamFile(spelled) });
                if (!hits.length) return;
                const owners = [...new Set(hits.map((h) => teamFile(h.replace(/(?:\.md)?#.*$/, ''))))];
                log(`  !! docs migration (awareness): ${rel(file)}:${i + 1} names ${hits.join(', ')} - left as written: ${owners.join(', ')} carr${owners.length === 1 ? 'ies that name' : 'y those names'}; re-spell it to the awareness key by hand if it means the map`);
            });
        }
        nameForeignRefs({ projectRoot, base, keys, late: true, keep, log });
        return out;
    }

    const made = [];
    for (let at = path.dirname(marker); !fs.existsSync(at) && path.dirname(at) !== at; at = path.dirname(at)) made.unshift(at);
    const row = LAYOUT.LAYOUT_MOVES.find((m) => m.from === ARCH);
    try
    {
        fs.mkdirSync(path.dirname(marker), { recursive: true });
        fs.writeFileSync(marker, `${new Date().toISOString()}\n`);
        const layout = migrateLayout({ projectRoot, docsPath, dataPath, log, moves: [/** @type {LayoutMove} */ ({ ...row, lintOnly: false })], leave: ['watch.json'], tail: false });
        out.moved = layout.moved;
        out.kept = layout.kept;
    }
    catch (err)
    {
        // migrateLayout put every file back; the marker and the folders made for it go too, so nothing is left half done
        try { fs.rmSync(marker, { force: true }); } catch { /* the error below names the move */ }
        for (const dir of [...made].reverse()) { try { fs.rmdirSync(dir); } catch { /* not empty */ } }
        throw Object.assign(/** @type {Error} */ (err), { step: 1 });
    }
    /** @template T @param {number} n @param {() => T} fn @returns {T} */
    const step = (n, fn) =>
    {
        try { return fn(); }
        catch (err) { throw Object.assign(new Error(`step ${n} of the architecture move did not finish after the map moved under awareness/: ${/** @type {Error} */ (err).message}`, { cause: err }), { step: n }); }
    };
    // A first_read: line and a file the stack does not own are named on the run that moved the map, or finishes one.
    const naming = out.moved.length > 0 || resumed;
    out.merged = step(2, () => mergeArchWatch({ base, log }));
    step(3, () =>
    {
        const keys = [...completedKeys(base, AWARENESS, ARCH_KEYS),
            ...['references', 'history'].filter((sub) => !fs.existsSync(path.join(old, sub))).map((sub) => /** @type {[string, Homes]} */ ([sub, [[ARCH, sub]]]))];
        out.overlays = moveOverlays(base, keys, AWARENESS, 'awareness', log);
    });
    step(4, () =>
    {
        const keys = completedKeys(base, AWARENESS, ARCH_KEYS);
        out.respelled = respellFiles(respellTargets(base, rules), keys, AWARENESS, { projectRoot, label: 'awareness', fix: 're-run /alfred-code:update', log, strict: true, nameHeld: naming });
        // the moved sub-folders' domain-qualified refs, with step 3's pairs (final review I1)
        const subs = ['references', 'history'].filter((sub) => !fs.existsSync(path.join(old, sub))).map((sub) => /** @type {[string, Homes]} */ ([sub, [[ARCH, sub]]]));
        const more = respellFiles(respellTargets(base, rules), subs, AWARENESS, { projectRoot, label: 'awareness', fix: 're-run /alfred-code:update', log, sub: true });
        out.respelled = [...new Set([...out.respelled, ...more])];
        if (naming) nameForeignRefs({ projectRoot, base, keys, log });
    });
    out.removed = step(5, () => removeOldDomain(old, log, { label: 'awareness' }) || !fs.existsSync(old));
    step(6, () => awarenessRule({ projectRoot, docsPath, log }));
    fs.rmSync(marker, { force: true });
    for (const dir of [path.dirname(marker), ...[...made].reverse()]) { try { fs.rmdirSync(dir); } catch { /* not empty, or gone */ } }
    return out;
}

// STEP 2: architecture/watch.json joins awareness/watch.json - each entry's sections take the new keys and its kind the
// `architecture: ` prefix the part writes; the awareness file's own keys win, the entries are appended and the notOwned
// lists joined; the file keeps the awareness file's BOM, line ending, indent and final newline (the architecture file's
// indent when it shows none). An awareness watch.json of `{}` is written absent-only, even with nothing to merge (D8), so
// the moved map sits in a domain the engine reads. Returns 'none' | 'moved' | 'merged' | 'kept'.
/**
 * @param {{ base: string, log: Log }} options
 * @returns {'none' | 'kept' | 'moved' | 'merged'}
 */
function mergeArchWatch({ base, log })
{
    const archFile = path.join(base, ARCH, 'watch.json');
    const awFile = path.join(base, AWARENESS, 'watch.json');
    /** @param {string} f @returns {boolean} */
    const exists = (f) => { try { fs.lstatSync(f); return true; } catch { return false; } };
    const absentOnly = () => { if (!exists(awFile)) { fs.mkdirSync(path.dirname(awFile), { recursive: true }); fs.writeFileSync(awFile, '{}\n'); } };
    /** @param {string} f @returns {string | null} */
    const read = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch { return null; } };
    /** @param {string} text @returns {WatchFile | string} */
    const parse = (text) => { try { const d = parseJson(text); return d && typeof d === 'object' && !Array.isArray(d) ? d : 'not a JSON object'; } catch (err) { return `not valid JSON (${/** @type {Error} */ (err).message})`; } };
    const archText = read(archFile);
    const arch = archText === null ? null : parse(archText);
    if (arch === null || (typeof arch === 'object' && !Object.keys(arch).length)) { absentOnly(); return 'none'; }
    if (typeof arch === 'string')
    {
        log(`  !! docs migration (awareness): architecture/watch.json is left in place - it is ${arch}; merge its entries into awareness/watch.json by hand`);
        absentOnly();
        return 'kept';
    }
    const keys = Object.entries(ARCH_KEYS);
    /** @param {WatchEntry} e @returns {WatchEntry} */
    const entries = (Array.isArray(arch.watch) ? arch.watch : []).map((e) => (e && typeof e === 'object' && !Array.isArray(e)
        ? { ...e,
            ...(typeof e.kind === 'string' ? { kind: e.kind.startsWith('architecture: ') ? e.kind : `architecture: ${e.kind}` } : {}),
            ...(Array.isArray(e.sections) ? { sections: e.sections.map((/** @type {unknown} */ x) => (typeof x === 'string' ? respellKeys(x, keys, AWARENESS, { strict: true }) : x)) } : {}) }
        : e));
    const moved = { ...arch, ...(Array.isArray(arch.watch) ? { watch: entries } : {}) };
    /** @param {WatchFile} data @param {import('../../stack/hooks/json-file.mts').JsonFormat} f */
    const write = (data, f) => fs.writeFileSync(awFile, stringifyLike(data, f));
    const awText = read(awFile);
    if (awText === null && !exists(awFile))
    {
        // a staged rename where git tracks it, its new content left unstaged like every respelled doc the move took
        fs.mkdirSync(path.dirname(awFile), { recursive: true });
        moveKeepingHistory(base, archFile, awFile);
        // a write that throws puts the file back, so the resumed run finds it at the old home and prefixes the kinds (351-m6)
        try { write(moved, formatOf(archText)); }
        catch (err) { try { moveKeepingHistory(base, awFile, archFile); } catch { /* the write's error below is the one to name */ } throw err; }
        log('  docs migration (awareness): architecture/watch.json -> awareness/watch.json, each kind prefixed \'architecture: \'');
        return 'moved';
    }
    const aw = awText === null ? 'not readable' : parse(awText);
    if (typeof aw === 'string')
    {
        log(`  !! docs migration (awareness): awareness/watch.json is ${aw} - architecture/watch.json is left in place; fix it, then re-run /alfred-code:update`);
        return 'kept';
    }
    const merged = { ...aw };
    for (const [k, v] of Object.entries(moved))
    {
        if (k === 'watch') merged.watch = [...(Array.isArray(aw.watch) ? aw.watch : []), ...(Array.isArray(v) ? v : [])];
        else if (k === 'notOwned') merged.notOwned = [...new Set([...(Array.isArray(aw.notOwned) ? aw.notOwned : []), ...(Array.isArray(v) ? v : [])])];
        else if (!Object.hasOwn(aw, k)) merged[k] = v;
    }
    const f = formatOf(awText);
    // A watch with no indented line of its own (`{}`) takes the indent of the file merged into it.
    write(merged, /^[ \t]+\S/m.test(/** @type {string} */ (awText)) ? f : { ...f, indent: formatOf(archText).indent });
    removeKeepingHistory(archFile);
    log(`  docs migration (awareness): architecture/watch.json merged into awareness/watch.json - ${entries.length} entr${entries.length === 1 ? 'y' : 'ies'}, each kind prefixed 'architecture: '`);
    return 'merged';
}

// A pointer rule names its doc by the literal path (a rule cannot resolve one at load), so a moved doc left the
// always-on rule sending the model to a file that is gone, and the model wrote the old path back. Each generated
// rule naming `<docs>/<old>` takes `<docs>/<new>` whenever the doc sits at its new home and not its old one - so a
// move an earlier run made heals too. The project's own instruction file is named, never rewritten (the split
// selection.respellRenamed keeps). Returns the rule files rewritten.
/**
 * @param {{ projectRoot: string, docsPath?: string | null | undefined, base: string, rules?: string[] | undefined, instructions?: string[] | undefined, log?: Log | undefined }} options
 * @returns {string[]}
 */
function repointDocs({ projectRoot, docsPath, base, rules = [], instructions = [], log = () => {} })
{
    const root = String(docsPath || '').replace(/\\/g, '/').replace(/\/+$/, '');
    if (!root) return [];
    /** @param {string} o @returns {string} */
    const escape = (o) => o.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // A pointer takes the doc's last home, however many rows it moved through.
    const done = DOCS_MIGRATIONS
        .map(([from, to]) => /** @type {[string, string]} */ ([from, lastHome(to)]))
        .filter(([from, to]) => !fs.existsSync(path.join(base, from)) && fs.existsSync(path.join(base, to)))
        .map(([from, to]) => /** @type {[string, string]} */ ([`${root}/${from}`, `${root}/${to}`]));
    if (!done.length) return [];
    const pairs = Object.fromEntries(done);
    const re = new RegExp(`(?<![A-Za-z0-9_./-])(${done.map(([o]) => escape(o)).join('|')})(?![A-Za-z0-9_-]|\\.[A-Za-z0-9])`, 'g');
    /** @param {string} file @returns {string} */
    const rel = (file) => path.relative(projectRoot, file).split(path.sep).join('/');
    const out = [];
    for (const file of rules)
    {
        let text;
        try { text = fs.readFileSync(file, 'utf8'); } catch { continue; }
        let n = 0;
        const next = text.replace(re, (old) => { n += 1; return /** @type {string} */ (pairs[old]); });
        if (!n) continue;
        try { fs.writeFileSync(file, next); }
        catch (err) { log(`  !! docs migration: ${rel(file)} names ${n} moved doc path(s) and could not be re-pointed (${/** @type {Error} */ (err).message}) - re-run its capture`); continue; }
        out.push(rel(file));
        log(`  docs migration: ${rel(file)} - ${n} path(s) re-pointed to the moved doc`);
    }
    for (const file of instructions)
    {
        let text;
        try { text = fs.readFileSync(file, 'utf8'); } catch { continue; }
        const hits = [...new Set([...text.matchAll(re)].map((m) => /** @type {string} */ (m[1])))];
        for (const old of hits) log(`  !! ${rel(file)} is yours and names ${old}, which moved to ${pairs[old]} - re-point it by hand`);
    }
    return out;
}

// THE DOCS ROOT'S OWN .gitignore - only for a docs root OUTSIDE the data root, or under a data root whose
// .gitignore is the project's own: everywhere else the data root's one file carries these rules (data-root.mts
// dataIgnoreText, the user's ruling of 2026-10-13) and an update removes this file when it is the stack's text.
// `local` keeps the whole root out of git - and git then answers check-ignore for the root, so the four-home rule
// reads it back as kept out. `git` commits the docs and keeps out what is machine-local under them (data-root.mts
// DOCS_STATE_IGNORE): the run book's old credentials file, the awareness inventory and the hooks' pre-2.8.0 state homes,
// which a session started before the update still writes - the state itself left for the data root's state/ and
// statistics/ in 2.8.0 (docs.migrateLayout).
const { DOCS_STATE_IGNORE } = require('../../stack/mcp/data-root.mts');
const DOCS_IGNORE = {
    local: '# alfred-code: the docs root is machine-local (ALFRED_CODE_DOCS_VERSIONING=local)\n*\n',
    git: '# alfred-code: the docs are committed (ALFRED_CODE_DOCS_VERSIONING=git) but for the lines below\n'
        + `${DOCS_STATE_IGNORE.join('\n')}\n`,
};
// Texts an earlier release wrote, still the stack's own: an update replaces them instead of keeping them as
// the project's. 2.1.3's git text had no usage-report line; up to 2.1.6 the folder was `alfred-code-usage-report/`;
// up to 2.4.0 there was no credentials line; up to 2.5.0 no awareness line; up to 2.7.0 a header naming the hooks' state,
// `/.branches/` and the whole `/history/` (the third row); up to 2.8.0 no personal preferences lines (the second); up to
// 3.4.1 no USER-AWARENESS.md line (the first - final review I2: without it a 3.4.1 file read as the project's own).
const DOCS_IGNORE_FORMER = [
    '# alfred-code: the docs are committed (ALFRED_CODE_DOCS_VERSIONING=git) but for the lines below\n'
        + '# the hooks\' state before 2.8.0, which a session started before the update still writes\n'
        + '/flow/\n/hook-blocks/\n/history/*.json\n/tools-usage/\n/docs-log.jsonl\n/usage-report/**/*.jsonl\n'
        + '# the run book\'s credentials file before 2026-10-13, which an older capture still writes\n/project-capabilities/credentials.local.env\n'
        + '# the awareness capture\'s inventory names this machine\'s plugins\n/awareness/AGENTS-AWARENESS.md\n'
        + '# the user\'s own preferences - how they want the assistant to work, and their code taste\n'
        + '/preferences/PERSONAL-PREFERENCES.md\n/preferences/PERSONAL-CODE-PREFERENCES.md\n',
    '# alfred-code: the docs are committed (ALFRED_CODE_DOCS_VERSIONING=git) but for the lines below\n'
        + '# the hooks\' state before 2.8.0, which a session started before the update still writes\n'
        + '/flow/\n/hook-blocks/\n/history/*.json\n/tools-usage/\n/docs-log.jsonl\n/usage-report/**/*.jsonl\n'
        + '# the run book\'s credentials file before 2026-10-13, which an older capture still writes\n/project-capabilities/credentials.local.env\n'
        + '# the awareness capture\'s inventory names this machine\'s plugins\n/awareness/AGENTS-AWARENESS.md\n',
    '# alfred-code: the docs are committed (ALFRED_CODE_DOCS_VERSIONING=git); the hooks\' machine-local state is not\n'
        + '/flow/\n/hook-blocks/\n/history/\n/tools-usage/\n/.branches/\n/docs-log.jsonl\n'
        + '# the usage audit\'s raw transcript and ledger copies stay on this machine\n/usage-report/**/*.jsonl\n'
        + '# the run book\'s credentials file before 2026-10-13, which an older capture still writes\n/project-capabilities/credentials.local.env\n'
        + '# the awareness capture\'s inventory names this machine\'s plugins\n/awareness/AGENTS-AWARENESS.md\n',
    '# alfred-code: the docs are committed (ALFRED_CODE_DOCS_VERSIONING=git); the hooks\' machine-local state is not\n'
        + '/flow/\n/hook-blocks/\n/history/\n/tools-usage/\n/.branches/\n/docs-log.jsonl\n'
        + '# the usage audit\'s raw transcript and ledger copies stay on this machine\n/usage-report/**/*.jsonl\n'
        + '# the run book\'s credentials file before 2026-10-13, which an older capture still writes\n/project-capabilities/credentials.local.env\n',
    '# alfred-code: the docs are committed (ALFRED_CODE_DOCS_VERSIONING=git); the hooks\' machine-local state is not\n'
        + '/flow/\n/hook-blocks/\n/history/\n/tools-usage/\n/.branches/\n/docs-log.jsonl\n'
        + '# the usage audit\'s raw transcript and ledger copies stay on this machine\n/usage-report/**/*.jsonl\n',
    '# alfred-code: the docs are committed (ALFRED_CODE_DOCS_VERSIONING=git); the hooks\' machine-local state is not\n'
        + '/flow/\n/hook-blocks/\n/history/\n/tools-usage/\n/.branches/\n/docs-log.jsonl\n',
    '# alfred-code: the docs are committed (ALFRED_CODE_DOCS_VERSIONING=git); the hooks\' machine-local state is not\n'
        + '/flow/\n/hook-blocks/\n/history/\n/tools-usage/\n/.branches/\n/docs-log.jsonl\n'
        + '# the usage audit\'s raw transcript and ledger copies stay on this machine\n/alfred-code-usage-report/**/*.jsonl\n',
];

// THE USAGE AUDIT'S FOLDER took a plain name in 2.1.7 (`alfred-code-usage-report/` -> `usage-report/`, the user's
// ruling of 2026-10-06) and left the docs root in 2.8.0 for the data root's `statistics/usage-report/` (machine-local,
// the user's ruling of 2026-10-20) - so the 2.1.6 folder goes straight there; the 2.7.0 one is migrateLayout's. Run AFTER
// the .gitignore step (alfred-code.js ignoreStep), so the data root's file is current. An audit copies whole session
// transcripts (code, file contents, possibly secrets) beside its reports: a folder holding a raw `.jsonl` moves only where
// git keeps it out at the new path (no repository, or the data root's own file), else it stays and one `!!` line names
// the fix. A session folder the new one already holds is never overwritten - it stays at the old name and is named.
const USAGE_REPORT_OLD = 'alfred-code-usage-report';
const USAGE_REPORT_HOME = ['statistics', 'usage-report'];
/** @param {string} from @param {string} to @returns {string} */
const rawHeld = (from, to) => `holds raw session copies and git would not ignore them at ${to}/ - left in place; keep ${to}/ out of git `
    + `(the data root's .gitignore), then re-run /alfred-code:update`;

/** @param {string} dir @returns {boolean} */
function holdsRaw(dir)
{
    for (const e of fs.readdirSync(dir, { withFileTypes: true }))
        if (e.isDirectory() ? holdsRaw(path.join(dir, e.name)) : e.name.endsWith('.jsonl')) return true;
    return false;
}

/** @param {string} base @param {string} folder @returns {boolean} */
function rawStaysOut(base, folder)
{
    /** @param {string[]} args */
    const git = (args) => rt.execCommand('git', ['-C', base, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    try { git(['rev-parse', '--is-inside-work-tree']); }
    catch { return true; }
    try { git(['check-ignore', '-q', '--', `${folder}/session/x.jsonl`]); return true; }
    catch { return false; }
}

// A path git tracks anything under (a `git`-mode root commits the reports) moves with `git mv`, so git sees a
// staged rename and keeps its history; anything else is a plain rename.
/** @param {string} base @param {string} src @param {string} dst @returns {void} */
function moveKeepingHistory(base, src, dst)
{
    /** @param {string} p @returns {string} */
    const rel = (p) => path.relative(base, p).split(path.sep).join('/');
    /** @param {string[]} args */
    const git = (args) => rt.execCommand('git', ['-C', base, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    let tracked = false;
    try { tracked = String(git(['ls-files', '--', rel(src)])).trim() !== ''; }
    catch { tracked = false; }
    if (tracked)
    {
        try { git(['mv', '--', rel(src), rel(dst)]); return; }
        catch { /* git refused (a conflicted index): the plain rename below still moves it */ }
    }
    fs.renameSync(src, dst);
}

// The same for a file a move takes away: a tracked one goes through `git rm`, so the index records the delete beside the
// staged renames instead of one left unstaged (the 3.5.0 review, M5); anything else, or a refusal, is a plain remove.
/** @param {string} file @returns {void} */
function removeKeepingHistory(file)
{
    const name = path.basename(file);
    /** @param {string[]} args */
    const git = (args) => rt.execCommand('git', ['-C', path.dirname(file), ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    let tracked = false;
    try { tracked = String(git(['ls-files', '--', name])).trim() !== ''; }
    catch { tracked = false; }
    if (tracked)
    {
        try { git(['rm', '-q', '--', name]); return; }
        catch { /* git refused (a locked index, local edits): the plain remove below */ }
    }
    fs.rmSync(file);
}

// One folder under the docs root renamed: absent at the new name, the whole folder moves; present there, each entry
// the new folder lacks moves and a clash stays at the old name, named - never overwritten. 'none' | 'moved' | 'merged'.
/**
 * @param {string} base
 * @param {string} oldName
 * @param {string} newName
 * @param {string} label
 * @param {Log} log
 * @returns {'none' | 'moved' | 'merged'}
 */
function moveDocsFolder(base, oldName, newName, label, log)
{
    const from = path.join(base, ...oldName.split('/'));
    const to = path.join(base, ...newName.split('/'));
    try { if (!fs.statSync(from).isDirectory()) return 'none'; }
    catch { return 'none'; }
    if (!fs.existsSync(to))
    {
        fs.mkdirSync(path.dirname(to), { recursive: true });
        moveKeepingHistory(base, from, to);
        log(`  docs migration (${label}): ${oldName}/ -> ${newName}/`);
        return 'moved';
    }
    const kept = [];
    for (const name of fs.readdirSync(from))
    {
        if (fs.existsSync(path.join(to, name))) kept.push(name);
        else moveKeepingHistory(base, path.join(from, name), path.join(to, name));
    }
    if (kept.length)
        log(`  !! docs migration (${label}): ${newName}/ already holds ${kept.join(', ')} - the ${oldName}/ copies are left in place, `
            + 'nothing overwritten; compare and remove them by hand');
    else
    {
        fs.rmdirSync(from);
        log(`  docs migration (${label}): ${oldName}/ merged into ${newName}/`);
    }
    return 'merged';
}

// 'none' | 'moved' | 'merged' | 'held' (raw copies git would not keep out at the new name).
/**
 * @param {{ projectRoot: string, docsPath?: string | null | undefined, dataPath?: string | null | undefined, log?: Log | undefined }} options
 * @returns {'none' | 'moved' | 'merged' | 'held'}
 */
function migrateUsageReport({ projectRoot, docsPath, dataPath = '.alfred', log = () => {} })
{
    /** @param {string} p @returns {string} */
    const rel = (p) => path.relative(projectRoot, p).split(path.sep).join('/');
    const from = path.resolve(projectRoot, String(docsPath || ''), USAGE_REPORT_OLD);
    const to = path.resolve(projectRoot, String(dataPath || '.alfred'), ...USAGE_REPORT_HOME);
    try { if (!fs.statSync(from).isDirectory()) return 'none'; }
    catch { return 'none'; }
    if (holdsRaw(from) && !rawStaysOut(projectRoot, rel(to)))
    {
        log(`  !! docs migration (usage report): ${rel(from)}/ ${rawHeld(rel(from), rel(to))}`);
        return 'held';
    }
    return moveDocsFolder(projectRoot, rel(from), rel(to), 'usage report', log);
}

// THE `superpowers/` FOLDER goes in 2.2.2: the name was the superpowers plugin's, a pick the stack dropped in 2.0.0,
// and read as that plugin's folder (the user's ruling of 2026-10-06). EVERY folder in it moves up to the docs root
// (plans/, specs/ and whatever else a run wrote there), merged the moveDocsFolder way, and a loose file moves when the
// root lacks it; a clash stays at the old name, named, never overwritten. `superpowers/` goes once only OS litter is
// left. Returns { <entry>: 'moved' | 'merged' | 'kept' }, empty when there is no such folder.
const OS_LITTER = new Set(['.DS_Store', 'Thumbs.db', 'desktop.ini']);
/**
 * @param {{ projectRoot: string, docsPath?: string | null | undefined, rules?: string[] | undefined, instructions?: string[] | undefined, log?: Log | undefined }} options
 * @returns {Record<string, string>}
 */
function migratePlans({ projectRoot, docsPath, rules = [], instructions = [], log = () => {} })
{
    const base = path.resolve(projectRoot, String(docsPath || ''));
    const results = movePlans(base, log);
    repointSuperpowers({ projectRoot, docsPath, base, rules, instructions, log });
    return results;
}
/** @param {string} base @param {Log} log @returns {Record<string, string>} */
function movePlans(base, log)
{
    const old = path.join(base, 'superpowers');
    let entries;
    try { entries = fs.readdirSync(old, { withFileTypes: true }); }
    catch { return {}; }
    /** @type {Record<string, string>} */
    const results = {};
    for (const e of entries)
    {
        if (OS_LITTER.has(e.name)) continue;
        if (e.isDirectory()) { results[e.name] = moveDocsFolder(base, `superpowers/${e.name}`, e.name, 'superpowers', log); continue; }
        if (fs.existsSync(path.join(base, e.name)))
        {
            log(`  !! docs migration (superpowers): ${e.name} is already at the docs root - superpowers/${e.name} is left in place, nothing overwritten; compare and remove it by hand`);
            results[e.name] = 'kept';
            continue;
        }
        moveKeepingHistory(base, path.join(old, e.name), path.join(base, e.name));
        log(`  docs migration (superpowers): superpowers/${e.name} -> ${e.name}`);
        results[e.name] = 'moved';
    }
    try
    {
        const left = fs.readdirSync(old);
        if (left.every((n) => OS_LITTER.has(n)))
        {
            for (const n of left) fs.rmSync(path.join(old, n), { force: true });
            fs.rmdirSync(old);
            log('  docs migration (superpowers): superpowers/ removed - its folders now sit at the docs root');
        }
    }
    catch { /* a clash keeps it */ }
    return results;
}

// The superpowers/ move's re-point, the repointDocs way (audit 2026-10-10 C23: a project's AGENTS.md still named
// `.alfred/docs/superpowers/` after the 2.2.2 move, and only the model's own grep found it). A mention of
// `<docs>/superpowers/<entry>` is stale once the entry sits at the docs root and not under superpowers/ - so a move an
// earlier run made heals too. A generated rule is rewritten; the project's own instruction file is named, never
// rewritten. Returns the rule files rewritten.
/**
 * @param {{ projectRoot: string, docsPath?: string | null | undefined, base: string, rules?: string[] | undefined, instructions?: string[] | undefined, log?: Log | undefined }} options
 * @returns {string[]}
 */
function repointSuperpowers({ projectRoot, docsPath, base, rules = [], instructions = [], log = () => {} })
{
    const root = String(docsPath || '').replace(/\\/g, '/').replace(/\/+$/, '');
    if (!root) return [];
    /** @param {string} o @returns {string} */
    const escape = (o) => o.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`(?<![A-Za-z0-9_./-])${escape(root)}/superpowers/([A-Za-z0-9][A-Za-z0-9._-]*)`, 'g');
    /** @param {string} entry @returns {boolean} */
    const stale = (entry) => !fs.existsSync(path.join(base, 'superpowers', entry)) && fs.existsSync(path.join(base, entry));
    /** @param {string} file @returns {string} */
    const rel = (file) => path.relative(projectRoot, file).split(path.sep).join('/');
    const out = [];
    for (const file of rules)
    {
        let text;
        try { text = fs.readFileSync(file, 'utf8'); } catch { continue; }
        let n = 0;
        const next = text.replace(re, (whole, entry) => (stale(entry) ? (n += 1, `${root}/${entry}`) : whole));
        if (!n) continue;
        try { fs.writeFileSync(file, next); }
        catch (err) { log(`  !! docs migration (superpowers): ${rel(file)} names ${n} moved path(s) and could not be re-pointed (${/** @type {Error} */ (err).message}) - re-run its capture`); continue; }
        out.push(rel(file));
        log(`  docs migration (superpowers): ${rel(file)} - ${n} path(s) re-pointed to the docs root`);
    }
    for (const file of instructions)
    {
        let text;
        try { text = fs.readFileSync(file, 'utf8'); } catch { continue; }
        const hits = [...new Set([...text.matchAll(re)].filter((m) => stale(/** @type {string} */ (m[1]))).map((m) => /** @type {string} */ (m[1])))];
        for (const entry of hits) log(`  !! ${rel(file)} is yours and names ${root}/superpowers/${entry}, which moved to ${root}/${entry} - re-point it by hand`);
    }
    return out;
}

// THE 2.8.0 LAYOUT (the user's rulings of 2026-10-20): the hooks' state and ledgers leave the docs root for the data
// root's state/ and statistics/, the working papers gather under work/ and the quality loops' output under quality/ -
// the move map is layout.mts LAYOUT_MOVES, which the hooks read too. Run after migratePlans (superpowers/plans/ reaches
// plans/ first) and after the .gitignore step (a nested history/.gitignore of the stack's is gone before history/ moves).
// Built the moveDocsRoot way, file by file: a file git tracks through `git mv`, any other by rename; a file its new home
// already holds stays at the old path, named, never overwritten; any failure puts back every file this call moved and
// every folder it made, then rethrows naming the file; a folder the moves emptied is removed. `.branches/` goes only
// while empty - a doc version is never deleted (the session-start line asks the user to re-apply and prune it). A second
// run moves nothing and says `layout: current`. Returns { moved, kept, removed }, project-relative.
const LAYOUT = /** @type {Omit<typeof import('../../stack/hooks/layout.mts'), 'LAYOUT_MOVES'> & { LAYOUT_MOVES: readonly LayoutMove[] }} */ (/** @type {unknown} */ (require('../../stack/hooks/layout.mts')));
// `leave`: base names in a row's own folder this call neither moves nor names (migrateArchitecture merges watch.json
// itself); `tail: false` drops the .branches/ line and the `layout: current` fallback, which the update's own general call
// prints once.
// E-batch ab-C5: the tracked files under the data root's state/ and statistics/ that its .gitignore covers - `git mv` kept
// each tracked through the move, or a teammate committed it. Project-relative, sorted; [] with no git or no work tree.
// `--no-index`: without it git never reports a tracked file as ignored. A file gone from disk is no longer one.
/** @param {string} projectRoot @param {string} dataBase @returns {string[]} */
function trackedIgnoredState(projectRoot, dataBase)
{
    const rel = path.relative(projectRoot, dataBase).split(path.sep).join('/');
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return [];
    /** @param {string[]} args @param {string} [input] */
    const git = (args, input) => rt.spawnCommand('git', ['-c', 'core.fsmonitor=false', '-C', projectRoot, ...args],
        { encoding: 'utf8', timeout: 10000, env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' }, ...(input === undefined ? { stdio: ['ignore', 'pipe', 'ignore'] } : { input, stdio: ['pipe', 'pipe', 'ignore'] }) });
    const listed = git(['ls-files', '-z', '--', `${rel}/state`, `${rel}/statistics`]);
    if (!listed || listed.status !== 0) return [];
    const files = String(listed.stdout || '').split('\0').filter((f) => f && fs.existsSync(path.join(projectRoot, ...f.split('/'))));
    if (!files.length) return [];
    const ignored = git(['check-ignore', '--no-index', '-z', '--stdin'], `${files.join('\0')}\0`);
    // 1: none of them ignored; anything else but 0: no answer to act on
    if (!ignored || ignored.status !== 0) return [];
    return String(ignored.stdout || '').split('\0').filter(Boolean).sort();
}

// `told` (ab-C5): the paths the stamp's `untrack-told:` line holds - named by an earlier run, so not again. `out.untrackTold`
// is the record to write back: those still tracked and ignored, plus the ones named now.
/**
 * @param {{ projectRoot: string, docsPath?: string | null | undefined, dataPath?: string | null | undefined, log?: Log | undefined, moves?: readonly LayoutMove[] | undefined, leave?: string[] | undefined, tail?: boolean | undefined, told?: string[] | undefined }} options
 */
function migrateLayout({ projectRoot, docsPath, dataPath, log = () => {}, moves = LAYOUT.LAYOUT_MOVES, leave = [], tail = true, told = [] })
{
    const docsBase = path.resolve(projectRoot, String(docsPath || ''));
    const dataBase = path.resolve(projectRoot, String(dataPath || '.alfred'));
    /** @param {string} p @returns {string} */
    const rel = (p) => path.relative(projectRoot, p).split(path.sep).join('/');
    /** @type {{ moved: string[], kept: string[], removed: string[], merged: string[], untrackTold?: string[] }} */
    const out = { moved: [], kept: [], removed: [], merged: [] };
    let tracked = new Set();
    try { tracked = new Set(String(rt.execCommand('git', ['-C', projectRoot, 'ls-files', '-z', '--', rel(docsBase) || '.'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })).split('\0').filter(Boolean)); }
    catch { tracked = new Set(); }
    /** @param {string} p @returns {boolean} */
    const isDir = (p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };
    /** @param {string} dir @returns {string[]} */
    const filesUnder = (dir) => fs.readdirSync(dir, { withFileTypes: true })
        .flatMap((e) => (e.isDirectory() ? filesUnder(path.join(dir, e.name)) : OS_LITTER.has(e.name) ? [] : [path.join(dir, e.name)]));

    // Every move as a group (one log line): its source, its destination folder and the file pairs.
    /** @type {{ from: string, to: string, pairs: [string, string][], data?: boolean, raw?: boolean }[]} */
    const groups = [];
    /** @param {string} from @param {string} to */
    const group = (from, to) => { let g = groups.find((x) => x.from === from && x.to === to); if (!g) groups.push(g = { from, to, pairs: [] }); return g; };
    const sources = [];
    /** @type {[string, string][]} */
    const notFolders = [];
    const notMapped = [];
    for (const m of moves)
    {
        if (m.removeIfEmpty || m.lintOnly) continue;
        const from = path.join(docsBase, ...m.from.split('/'));
        if (m.file)
        {
            if (fs.existsSync(from) && !isDir(from))
            {
                const g = group(from, path.join(dataBase, ...m.to.split('/')));
                g.data = true;
                g.pairs.push([from, g.to]);
            }
            continue;
        }
        // A file where a folder move expects a folder is no old home of the stack's: left, and named every run.
        if (!isDir(from)) { if (fs.existsSync(from)) notFolders.push([from, path.join(m.base === 'data' ? dataBase : docsBase, ...(m.split ? 'state' : m.to).split('/'))]); continue; }
        sources.push(from);
        if (m.split === 'flow')
        {
            for (const file of filesUnder(from))
            {
                const kind = LAYOUT.flowKind(path.relative(from, file).split(path.sep)[0]);
                const to = path.join(dataBase, 'state', kind);
                const g = group(from, to);
                g.data = true;
                g.pairs.push([file, path.join(to, path.relative(from, file))]);
            }
            continue;
        }
        const to = path.join(m.base === 'data' ? dataBase : docsBase, ...m.to.split('/'));
        const g = group(from, to);
        g.data = m.base === 'data';
        // the usage audit's raw transcript copies move only where git keeps them out (migrateUsageReport's rule)
        g.raw = m.from === 'usage-report';
        for (const file of filesUnder(from))
        {
            const inner = path.relative(from, file);
            if (leave.includes(inner)) continue;
            if (!m.rename) { g.pairs.push([file, path.join(to, inner)]); continue; }
            // a renaming row (the coverage doc, 2026-10-29) maps each file's first segment; one it does not map stays
            const [first, ...rest] = /** @type {[string, ...string[]]} */ (inner.split(path.sep));
            if (Object.hasOwn(m.rename, first)) g.pairs.push([file, path.join(to, /** @type {string} */ (m.rename[first]), ...rest)]);
            else notMapped.push(file);
        }
    }

    /** @type {(['fs' | 'git', string, string] | ['restore', string, string, Buffer, Buffer])[]} */
    const done = [];
    /** @type {string[]} */
    const made = [];
    /** @param {string} dir */
    const ensureDir = (dir) =>
    {
        const missing = [];
        for (let at = dir; !fs.existsSync(at) && path.dirname(at) !== at; at = path.dirname(at)) missing.unshift(at);
        if (missing.length) { fs.mkdirSync(dir, { recursive: true }); made.push(...missing); }
    };
    /** @param {string} a @param {string} b */
    const gitMv = (a, b) => rt.execCommand('git', ['-C', projectRoot, 'mv', '--', rel(a), rel(b)], { stdio: 'ignore' });
    const lines = [];
    for (const [from, to] of notFolders)
    {
        out.kept.push(rel(from));
        lines.push(`  layout: kept ${rel(from)} - a file where a folder moving to ${rel(to)} belongs`);
    }
    for (const file of notMapped)
    {
        out.kept.push(rel(file));
        lines.push(`  layout: kept ${rel(file)} - no new home for it`);
    }
    try
    {
        for (const g of groups)
        {
            if (g.raw && holdsRaw(g.from) && !rawStaysOut(projectRoot, rel(g.to)))
            {
                out.kept.push(rel(g.from));
                lines.push(`  !! layout: ${rel(g.from)} ${rawHeld(rel(g.from), rel(g.to))}`);
                continue;
            }
            let n = 0;
            for (const [from, to] of g.pairs)
            {
                if (fs.existsSync(to) && !(g.data && !isDir(to)))
                {
                    out.kept.push(rel(from));
                    lines.push(`  layout: kept ${rel(from)} - ${rel(to)} already holds it`);
                    continue;
                }
                if (fs.existsSync(to))
                {
                    // An older hook beside a 2.8.0 one writes both homes: a ledger's rows join the new file, and any
                    // other state file is the new home's copy, the one the hooks read (layout.mts pick) - an old
                    // approval never replaces it. Kept at the old path, the pair clashed on every later run.
                    /** @type {[Buffer, Buffer]} */
                    const pair = [fs.readFileSync(from), fs.readFileSync(to)];
                    done.push(['restore', from, to, ...pair]);
                    if (from.endsWith('.jsonl'))
                    {
                        fs.appendFileSync(to, Buffer.concat([pair[1].length && pair[1][pair[1].length - 1] !== 0x0a ? Buffer.from('\n') : Buffer.alloc(0), pair[0]]));
                        lines.push(`  layout: merged ${rel(from)} into ${rel(to)}`);
                    }
                    else lines.push(`  layout: removed ${rel(from)} - ${rel(to)} is the copy the hooks read`);
                    fs.rmSync(from);
                    out.merged.push(rel(from));
                    continue;
                }
                try
                {
                    ensureDir(path.dirname(to));
                    /** @type {'fs' | 'git'} */
                    let how = 'fs';
                    if (tracked.has(rel(from))) { try { gitMv(from, to); how = 'git'; } catch { /* git refused (a conflicted index): the rename below */ } }
                    if (how === 'fs') fs.renameSync(from, to);
                    done.push([how, from, to]);
                    n += 1;
                }
                catch (err) { throw new Error(`${rel(from)}: ${/** @type {Error} */ (err).message}`); }
            }
            if (n)
            {
                out.moved.push(`${rel(g.from)} -> ${rel(g.to)}`);
                lines.push(`  layout: ${rel(g.from)} -> ${rel(g.to)} (${n} file${n === 1 ? '' : 's'})`);
            }
        }
    }
    catch (err)
    {
        for (const [how, from, to, fromBytes, toBytes] of done.reverse())
        {
            try
            {
                fs.mkdirSync(path.dirname(from), { recursive: true });
                if (how === 'restore') { fs.writeFileSync(from, fromBytes); fs.writeFileSync(to, toBytes); }
                else if (how === 'git') gitMv(to, from);
                else fs.renameSync(to, from);
            }
            catch { /* the error below names the move; a file that cannot go back stays where it is */ }
        }
        for (const dir of made.reverse()) { try { fs.rmdirSync(dir); } catch { /* not empty: something else is there */ } }
        throw err;
    }
    // Only folders the moves emptied (OS litter aside): a folder still holding a kept file stays.
    /** @param {string} dir @returns {void} */
    const prune = (dir) =>
    {
        let entries;
        try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
        for (const e of entries) if (e.isDirectory()) prune(path.join(dir, e.name));
        try
        {
            const left = fs.readdirSync(dir);
            if (left.every((name) => OS_LITTER.has(name))) { for (const name of left) fs.rmSync(path.join(dir, name), { force: true }); fs.rmdirSync(dir); }
        }
        catch { /* left in place */ }
    };
    for (const dir of sources) prune(dir);
    const branches = path.join(docsBase, '.branches');
    if (tail && isDir(branches))
    {
        if (fs.readdirSync(branches).every((name) => OS_LITTER.has(name)))
        {
            prune(branches);
            out.removed.push(rel(branches));
            lines.push('  layout: removed empty .branches/');
        }
        else
        {
            out.kept.push(rel(branches));
            lines.push('  layout: kept .branches/ - it holds doc versions, prune them first');
        }
    }
    for (const line of lines.length || !tail ? lines : ['  layout: current']) log(line);
    // Once per run (the general pass, never the architecture move's own call), after every move held: name each tracked file
    // the data root's .gitignore covers, with the command that untracks it - the update never changes the index (ab-C5).
    if (tail)
    {
        const now = trackedIgnoredState(projectRoot, dataBase);
        const before = new Set(told);
        for (const p of now.filter((f) => !before.has(f)))
            log(`  layout: ${p} is ignored state git still tracks - \`git rm --cached -- ${p}\` stops tracking it; committed, that deletes it from every teammate's checkout on their next pull`);
        out.untrackTold = now.filter((f) => !f.includes(','));
    }
    return out;
}

// 'written' | 'current' | 'replaced' | 'kept' (the project's own file) | 'outside' (the root is not in
// the project) | 'skipped' (no versioning to state, or a root under `.claude/`) | 'tracked' (local, over a
// root git already tracks docs in) | 'covered' (the data root's file carries the rules, no file here) | 'removed'
// (the stack's file here, removed because the data root's carries the rules). A file that is exactly the stack's
// text - for the OTHER mode, or one an earlier release wrote - is the stack's and follows the run; any other text is
// the project's. `covered`: the data root's own .gitignore (the stack's) holds the docs rules.
/**
 * @param {{ projectRoot: string, docsPath?: string | null | undefined, mode: string, covered?: boolean | undefined, log?: Log | undefined }} options
 * @returns {'written' | 'current' | 'replaced' | 'kept' | 'outside' | 'skipped' | 'tracked' | 'covered' | 'removed'}
 */
function ensureDocsIgnore({ projectRoot, docsPath, mode, covered = false, log = () => {} })
{
    if (!Object.hasOwn(DOCS_IGNORE, mode)) return 'skipped';
    const root = path.resolve(projectRoot);
    const base = path.resolve(root, String(docsPath || ''));
    const rel = path.relative(root, base);
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return 'outside';
    // A root inside `.claude/` - the old default, kept or waiting on its move - never had a file of its
    // own: the project's `.claude/*` line is what governs it, and a move offered must find nothing new there.
    if (rel.split(path.sep)[0] === '.claude') return 'skipped';
    const file = path.join(base, '.gitignore');
    const want = DOCS_IGNORE[/** @type {'local' | 'git'} */ (mode)];
    let have = null;
    // CRLF-normalised: a checkout with autocrlf turns the stack's own file into different bytes.
    try { have = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n'); } catch { have = null; }
    const shown = rel.split(path.sep).join('/');
    const stacks = have !== null && (Object.values(DOCS_IGNORE).includes(have) || DOCS_IGNORE_FORMER.includes(have));
    if (covered)
    {
        if (have === null) return 'covered';
        if (!stacks)
        {
            log(`  docs root: ${shown}/.gitignore is the project's own - left as it is (the data root's .gitignore carries the stack's rules)`);
            return 'kept';
        }
        fs.rmSync(file);
        log(`  docs root: ${shown}/.gitignore removed - the data root's .gitignore carries its rules now (versioning ${mode})`);
        return 'removed';
    }
    if (have === want) return 'current';
    if (have !== null && !stacks)
    {
        log(`  docs root: ${shown}/.gitignore is the project's own - left as it is (versioning ${mode})`);
        return 'kept';
    }
    // `*` over a root git already tracks docs in would hide every NEW doc there while the old ones stay
    // committed - the versioning and the repo disagree, which `docs.js status` reports; never widen it here.
    if (mode === 'local')
    {
        let tracked = false;
        try { tracked = String(rt.execCommand('git', ['ls-files', '--', shown], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })).trim() !== ''; }
        catch { tracked = false; }
        if (tracked)
        {
            log(`  docs root: git tracks docs under ${shown} - no .gitignore of * written over them (versioning local; docs.js status reports the disagreement)`);
            return 'tracked';
        }
    }
    fs.mkdirSync(base, { recursive: true });
    fs.writeFileSync(file, want);
    log(`  docs root: ${shown}/.gitignore ${have === null ? 'written' : 'rewritten'} - ${mode === 'local' ? 'the whole root stays out of git' : 'the docs are committed, two machine-local files under them are not'} (versioning ${mode})`);
    return have === null ? 'written' : 'replaced';
}

// ONE DOCS ROOT - <data root>/docs (2.8.0, the user's ruling of 2026-10-20, D7). ALFRED_CODE_DOCS_PATH is retired: no run
// writes it, and a run that finds it moves the stack's own docs from the root it names to <data root>/docs and then takes
// it out of the settings (alfred-code.js docsRootStep, settings.mts applyEnv 3b). Only the stack's entries move - a hand-set
// root may be a folder the project uses too (`docs/`), so its own files stay and are named. A clash (a file at both
// places) moves nothing and keeps the key, so the hooks keep reading where the docs are until one side is cleared. With
// no key the root to drain is the earlier data root's docs (a data-root change), or on a stamped install the old default
// LEGACY_DOCS_ROOT, which a release before 2.0.0 read with no key at all. The docs
// move unasked - except a HAND-SET root (`handSet`: one no release seeded and no ledger
// row records), which may be the team's own `docs/`: since the stack's entries are picked by name, it moves only on the
// answer to update's ask (`--docs-root-move`), which names the entries that are the team's own (`leave`, kept in place).
// There is no keep - every docs file of the stack's belongs under the data root (the user's answers of 2026-10-20).
const LEGACY_DOCS_ROOT = '.claude/docs';
const SEEDED_DOCS_ROOT = '.alfred/docs';
const DOCS_KEY = 'ALFRED_CODE_DOCS_PATH';
/** @param {unknown} v @returns {string} */
const normRoot = (v) => String(v || '').replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '');

// Every file under `dir`, relative, forward slashes - dot folders (`.branches/`) and ignored files included.
/** @param {string} dir @returns {string[]} */
function filesUnder(dir)
{
    /** @type {string[]} */
    const out = [];
    /** @param {string} abs @param {string} rel @returns {void} */
    const walk = (abs, rel) =>
    {
        let entries;
        try { entries = fs.readdirSync(abs, { withFileTypes: true }); } catch { return; }
        for (const e of entries)
        {
            const r = rel ? `${rel}/${e.name}` : e.name;
            if (e.isDirectory()) walk(path.join(abs, e.name), r);
            else out.push(r);
        }
    };
    walk(dir, '');
    return out.sort();
}

// The top-level names a docs root holds that are the stack's: today's domains and work folders, every older home a
// migration below still moves on (DOCS_MIGRATIONS, the usage report, layout.mts LAYOUT_MOVES), the first-look map, and
// any folder holding a watch.json (a domain by definition). Everything else under the root is the project's.
const STACK_DOCS = new Set([
    'architecture', 'code-style', 'preferences', 'decisions', 'tickets', 'explanations', 'awareness', 'work', 'quality', 'memory', 'ORIENTATION.md', '.branches',
    ...DOCS_MIGRATIONS.map(([from]) => from.split('/')[0]), USAGE_REPORT_OLD, ...LAYOUT.LAYOUT_MOVES.map((m) => m.from),
]);
/** @param {string} base @param {import('node:fs').Dirent} e @returns {boolean} */
function stackEntry(base, e)
{
    if (STACK_DOCS.has(e.name)) return true;
    return e.isDirectory() && fs.existsSync(path.join(base, e.name, 'watch.json'));
}

// The settings each docs-root reader sees, read apart: settings.json (`shared`) and settings.local.json (`personal`),
// and the name of the one that does not parse (`broken`) - whose root it names cannot be told, and the settings write
// refuses it anyway.
/**
 * @param {{ claudeDir: string }} options
 * @returns {{ shared: EnvValues, personal: EnvValues, broken: string | null }}
 */
function docsMoveViews({ claudeDir })
{
    /** @param {string} name @returns {{ env?: EnvValues, broken?: boolean }} */
    const read = (name) =>
    {
        const file = path.join(claudeDir, name);
        if (!fs.existsSync(file)) return { env: {} };
        try
        {
            const raw = fs.readFileSync(file, 'utf8');
            // an empty file is no settings at all, as settings.mts reads and writes it
            if (!raw.trim()) return { env: {} };
            const v = parseJson(raw);
            if (!v || typeof v !== 'object' || Array.isArray(v)) return { broken: true };
            return { env: v.env && typeof v.env === 'object' && !Array.isArray(v.env) ? v.env : {} };
        }
        catch { return { broken: true }; }
    };
    const shared = read('settings.json');
    const personal = read('settings.local.json');
    return { shared: shared.env || {}, personal: personal.env || {}, broken: shared.broken ? 'settings.json' : personal.broken ? 'settings.local.json' : null };
}

// What this run does with the docs root. `state`: 'none' (no key, nothing to drain), 'drop' (keys go, nothing to move),
// 'move' (the stack's files move from `from`, then the keys go), 'clash' (a file at both places - nothing moves, the keys
// stay) or 'blocked' (a key sits in settings.json, which a local-scope run does not write - nothing moves). `keys`: each
// file's value; `from`: the root in effect (settings.local.json over settings.json, Claude Code's merge); `left`: the
// project's own top-level entries there; `shadowed`: a settings.json root settings.local.json hid, named, never moved.
/**
 * @param {{ projectRoot: string, shared?: EnvValues | undefined, personal?: EnvValues | undefined, broken?: string | null | undefined, scope?: string | undefined, stamped?: boolean | undefined, to: string, moved?: string[] | undefined, ledgered?: string[] | undefined, leave?: string[] | undefined }} options
 * @returns {DocsMovePlan}
 */
function docsMovePlan({ projectRoot, shared = {}, personal = {}, broken = null, scope = 'project', stamped = false, to, moved = [], ledgered = [], leave = [] })
{
    const target = normRoot(to);
    // `moved`: the folders this run's one-time move carried under the data root (fixed-root.mts) - a key naming a place
    // under one is read where the move put it.
    const dataBase = target.slice(0, target.lastIndexOf('/'));
    /** @param {string} v @returns {string} */
    const placed = (v) => { for (const r of moved.map(normRoot)) if (v === r || v.startsWith(`${r}/`)) return `${dataBase}${v.slice(r.length)}`; return v; };
    // An empty value is still a key to drop, but names no root: every reader takes the default for it.
    const keys = /** @type {[string, EnvValues][]} */ ([['settings.json', shared], ['settings.local.json', personal]])
        .filter(([, env]) => env && typeof env[DOCS_KEY] === 'string')
        .map(([file, env]) => ({ file, value: placed(normRoot(env[DOCS_KEY])) }));
    /** @type {Omit<DocsMovePlan, 'state'>} */
    const base = { to: target, keys, from: null, moves: [], tracked: [], untracked: [], conflicts: [], left: [], shadowed: [], ignored: false, handSet: false, unknown: [] };
    if (broken) return { ...base, state: 'none', why: `${broken} cannot be read` };
    const stuck = scope === 'local' ? keys.find((k) => k.file === 'settings.json' && k.value && k.value !== target) : null;
    if (stuck) return { ...base, from: stuck.value, state: 'blocked', why: `settings.json sets ${DOCS_KEY} '${stuck.value}', which a local-scope run does not write` };
    const effective = keys.length ? /** @type {DocsKey} */ (keys[keys.length - 1]).value : '';
    const from = effective || (stamped ? LEGACY_DOCS_ROOT : null);
    // @ts-expect-error - keys[0] is set once keys.length > 1; a cast on each of the four reads would hide the same fact
    const shadowed = keys.length > 1 && keys[0].value && keys[0].value !== from && keys[0].value !== target ? [keys[0].value] : [];
    // `ledgered`: the hashes the stamp's ledger records for the key - a value among them is one the stack wrote.
    const { valueHash } = require('./stamp-command.mts');
    const seeded = [target, SEEDED_DOCS_ROOT, LEGACY_DOCS_ROOT];
    const raw = keys.length ? (/** @type {DocsKey} */ (keys[keys.length - 1]).file === 'settings.json' ? shared : personal)[DOCS_KEY] : '';
    const handSet = Boolean(effective) && !seeded.includes(effective) && ![effective, raw].some((v) => ledgered.includes(valueHash(v)));
    const settled = { ...base, from, shadowed, handSet, state: keys.length ? 'drop' : 'none' };
    if (!from || from === target) return { ...settled, why: `the docs root is ${target}` };
    const abs = path.join(projectRoot, ...from.split('/'));
    /** @type {import('node:fs').Dirent[]} */
    let entries = [];
    try { entries = fs.readdirSync(abs, { withFileTypes: true }); } catch { entries = []; }
    // `leave`: the entries update's ask named as the team's own - they stay, with the project's. `unknown`: a name among
    // them that is none of the stack's, which the docs step refuses rather than guess at; nothing is left out then, so
    // `moves` names every entry it could have meant.
    const stackOwn = entries.filter((e) => stackEntry(abs, e));
    const unknown = leave.filter((n) => !stackOwn.some((e) => e.name === n));
    const ours = unknown.length ? stackOwn : stackOwn.filter((e) => !leave.includes(e.name));
    /** @param {string} name @returns {boolean} */
    const stackIgnore = (name) => name === '.gitignore' && (() => { try { const t = fs.readFileSync(path.join(abs, name), 'utf8'); return Object.values(DOCS_IGNORE).includes(t) || DOCS_IGNORE_FORMER.includes(t); } catch { return false; } })();
    const left = entries.filter((e) => !ours.includes(e) && !OS_LITTER.has(e.name) && !stackIgnore(e.name)).map((e) => e.name).sort();
    const files = ours.flatMap((e) => (e.isDirectory() ? filesUnder(path.join(abs, e.name)).map((f) => `${e.name}/${f}`) : [e.name])).sort();
    if (!files.length) return { ...settled, left, unknown, why: `nothing of the stack's under ${from}` };
    /** @type {string[]} */
    let tracked = [];
    try
    {
        const listed = rt.execCommand('git', ['ls-files', '-z', '--', from], { cwd: projectRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
        const prefix = `${from}/`;
        tracked = String(listed).split('\0').filter((f) => f.startsWith(prefix)).map((f) => f.slice(prefix.length));
    }
    catch { tracked = []; }   // no repository: every file is a plain move
    const onDisk = new Set(files);
    tracked = tracked.filter((f) => onDisk.has(f)).sort();
    const isTracked = new Set(tracked);
    // What git saw of the old root: nothing, when it ignored the root and tracks none of it - which a move must keep,
    // or every plan and task card there shows up untracked under the new root.
    let ignored = false;
    if (!tracked.length)
        try { rt.execCommand('git', ['check-ignore', '-q', '--', `${from}/`], { cwd: projectRoot, stdio: 'ignore' }); ignored = true; }
        catch { ignored = false; }
    const dest = path.join(projectRoot, ...target.split('/'));
    const conflicts = files.filter((f) => fs.existsSync(path.join(dest, ...f.split('/'))));
    // The old root's own .gitignore, when it holds a text the stack wrote, goes with the move (moveDocsRoot).
    const ignoreFile = entries.some((e) => stackIgnore(e.name)) ? '.gitignore' : null;
    // What moves, top level, a folder with its slash - the ask names these, so a team spots its own decisions/.
    const moves = ours.map((e) => (e.isDirectory() ? `${e.name}/` : e.name)).sort();
    return {
        ...settled, moves, left, unknown, ignored, ignoreFile, tracked, untracked: files.filter((f) => !isTracked.has(f)), conflicts,
        state: conflicts.length ? 'clash' : 'move', why: conflicts.length ? `${conflicts.length} file(s) already at ${target}` : `the stack's docs under ${from}`,
    };
}

// One step: tracked files through `git mv` (the index records a rename, so history follows), every other
// file by rename, then the emptied folders of the old root. Any failure puts every file moved so far back
// - a half-moved root would leave the hooks reading one root while half the docs sit in the other.
/**
 * @param {{ projectRoot: string, plan: { from: string, to: string, tracked: string[], untracked: string[], ignoreFile?: string | null | undefined } }} options - the plan of a 'move' state, whose `from` is set
 * @returns {{ ok: boolean, moved: number, gitMoved: number, error?: string }}
 */
function moveDocsRoot({ projectRoot, plan })
{
    const from = path.join(projectRoot, ...plan.from.split('/'));
    const to = path.join(projectRoot, ...normRoot(plan.to).split('/'));
    /** @type {['git' | 'fs', string][]} */
    const done = [];
    /** @param {string} a @param {string} b */
    const gitMv = (a, b) => rt.execCommand('git', ['mv', '--', a, b], { cwd: projectRoot, stdio: 'ignore' });
    /** @param {string} root @param {string} f @returns {string} */
    const rel = (root, f) => `${normRoot(root)}/${f}`;
    try
    {
        for (const f of plan.tracked)
        {
            fs.mkdirSync(path.dirname(path.join(to, ...f.split('/'))), { recursive: true });
            try { gitMv(rel(plan.from, f), rel(plan.to, f)); }
            catch (err) { throw new Error(`git mv ${rel(plan.from, f)}: ${String(/** @type {Error & { stderr?: unknown }} */ (err).stderr || /** @type {Error} */ (err).message).trim()}`); }
            done.push(['git', f]);
        }
        for (const f of plan.untracked)
        {
            const target = path.join(to, ...f.split('/'));
            try
            {
                fs.mkdirSync(path.dirname(target), { recursive: true });
                if (fs.existsSync(target)) throw new Error('a file is already there');
                fs.renameSync(path.join(from, ...f.split('/')), target);
            }
            catch (err) { throw new Error(`${rel(plan.from, f)}: ${/** @type {Error} */ (err).message}`); }
            done.push(['fs', f]);
        }
    }
    catch (err)
    {
        for (const [kind, f] of done.reverse())
        {
            try
            {
                fs.mkdirSync(path.dirname(path.join(from, ...f.split('/'))), { recursive: true });
                if (kind === 'git') gitMv(rel(plan.to, f), rel(plan.from, f));
                else fs.renameSync(path.join(to, ...f.split('/')), path.join(from, ...f.split('/')));
            }
            catch { /* the error below names the move; a file that cannot go back stays where it is */ }
        }
        return { ok: false, moved: 0, gitMoved: 0, error: /** @type {Error} */ (err).message };
    }
    // The stack's own .gitignore at the old root is no file of the project's: staged as a deletion where git tracks it.
    if (plan.ignoreFile)
    {
        const rm = rel(plan.from, plan.ignoreFile);
        try { rt.execCommand('git', ['rm', '-q', '-f', '--', rm], { cwd: projectRoot, stdio: 'ignore' }); }
        catch { try { fs.unlinkSync(path.join(from, plan.ignoreFile)); } catch { /* left in place */ } }
    }
    // Only folders the move emptied: a folder still holding anything is not the old root's to remove.
    /** @param {string} dir @returns {void} */
    const prune = (dir) =>
    {
        let entries;
        try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
        for (const e of entries) if (e.isDirectory()) prune(path.join(dir, e.name));
        try { if (!fs.readdirSync(dir).length) fs.rmdirSync(dir); } catch { /* left in place */ }
    };
    prune(from);
    return { ok: true, moved: done.length, gitMoved: done.filter(([k]) => k === 'git').length };
}

// THE DATA ROOT'S OWN .gitignore - the one the stack writes; its text and why live in stack/mcp/data-root.mts
// (dataIgnoreText), the one home the launchers read too. The installer keeps it CURRENT: absent or the stack's own
// older text is written, any other text is the project's own and is left alone. `mode` is the docs versioning; a
// `local` root over docs git already tracks keeps them visible (a `*` would hide every NEW doc while the old ones
// stay committed - `docs.js status` reports the disagreement), the hooks' state still kept out.
const { DATA_IGNORE_HEAD, dataIgnoreText, docsInsideRoot } = require('../../stack/mcp/data-root.mts');

// 'written' | 'replaced' | 'current' | 'kept' (the project's own file).
/**
 * @param {{ projectRoot: string, root: string, docsPath: string, mode: string, scope?: string | undefined, linkedChild?: boolean | undefined, log?: Log | undefined }} options
 * @returns {'written' | 'replaced' | 'current' | 'kept'}
 */
function ensureDataIgnore({ projectRoot, root, docsPath, mode, scope, linkedChild = false, log = () => {} })
{
    const base = path.join(projectRoot, ...normRoot(root).split('/'));
    const file = path.join(base, '.gitignore');
    let shape = mode;
    if (mode === 'local' && docsInsideRoot({ root, docsPath }))
    {
        const shown = String(docsPath).replace(/\\/g, '/').replace(/\/+$/, '');
        let tracked = false;
        try { tracked = String(rt.execCommand('git', ['ls-files', '--', shown], { cwd: projectRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })).trim() !== ''; }
        catch { tracked = false; }
        if (tracked)
        {
            shape = 'git';
            log(`  data root: git tracks docs under ${shown} - they stay visible to git (versioning local; docs.js status reports the disagreement)`);
        }
    }
    let have = null;
    try { have = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n'); } catch { have = null; }
    // A local-scope run never drops the `.variables` re-include from a file git tracks: the team committed it with theirs.
    let keepVariables = false;
    if (scope === 'local' && have !== null && /^!\/\.variables$/m.test(have))
    {
        try { keepVariables = String(rt.execCommand('git', ['ls-files', '--', `${normRoot(root)}/.gitignore`], { cwd: projectRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })).trim() !== ''; }
        catch { keepVariables = false; }
    }
    const want = dataIgnoreText({ root, docsPath, mode: shape, scope: keepVariables ? 'project' : scope, linkedChild });
    if (have === want) return 'current';
    if (have !== null && !have.startsWith(DATA_IGNORE_HEAD))
    {
        log(`  data root: ${normRoot(root)}/.gitignore is the project's own - left as it is`);
        return 'kept';
    }
    fs.mkdirSync(base, { recursive: true });
    fs.writeFileSync(file, want);
    log(`  data root: ${normRoot(root)}/.gitignore ${have === null ? 'written' : 'rewritten'} - the machine-local data stays out of git${want.split('\n').some((l) => l.startsWith('!/') && l !== '!/.gitignore') ? ', the docs under it do not' : ''}`);
    return have === null ? 'written' : 'replaced';
}

// THE NESTED .gitignore FILES an earlier release wrote, once one file carries their rules (the user's ruling of
// 2026-10-13: one .gitignore, the data root's). Each goes only while it holds exactly the stack's text and a stack
// file covers it: `docsCovered` - the docs rules are in the data root's file or the docs root's own stack file;
// `dataCovered` - the data root's file is the stack's. A file holding anything else is the project's and stays.
// serena's own folder file is serena's: it writes one whenever the folder has none (serena/project.py), so it is
// never touched. Returns the removed paths, project-relative.
const NESTED_IGNORES = [
    { at: 'docs', rel: 'history/.gitignore', text: '*\n' },
    { at: 'docs', rel: 'project-capabilities/.gitignore', text: 'credentials.local.env\n' },
    { at: 'data', rel: '.alfred-memory/.gitignore', text: '*\n' },
];
/**
 * @param {{ projectRoot: string, root: string, docsPath?: string | null | undefined, docsCovered?: boolean | undefined, dataCovered?: boolean | undefined, log?: Log | undefined }} options
 * @returns {string[]}
 */
function pruneNestedIgnores({ projectRoot, root, docsPath, docsCovered = false, dataCovered = false, log = () => {} })
{
    const out = [];
    for (const row of NESTED_IGNORES)
    {
        if (!(row.at === 'docs' ? docsCovered : dataCovered)) continue;
        const base = row.at === 'docs' ? path.resolve(projectRoot, String(docsPath || '')) : path.join(projectRoot, ...normRoot(root).split('/'));
        const file = path.join(base, ...row.rel.split('/'));
        let have;
        try { have = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n'); } catch { continue; }
        if (have !== row.text) continue;
        try { fs.rmSync(file); }
        catch (err) { log(`  !! ${path.relative(projectRoot, file).split(path.sep).join('/')} could not be removed (${/** @type {NodeJS.ErrnoException} */ (err).code || /** @type {Error} */ (err).message}) - the data root's .gitignore covers it, so it can go by hand`); continue; }
        const shown = path.relative(projectRoot, file).split(path.sep).join('/');
        out.push(shown);
        log(`  gitignore: ${shown} removed - the ${row.at === 'docs' && !dataCovered ? "docs root's" : "data root's"} .gitignore covers it`);
    }
    return out;
}

module.exports = {
    migrateArchitecture, KEY_RENAMES, respellTargets, nameForeignRefs, ownFileRef, completedKeys, respellKeys,
    docsVersioningAdvice, docsVersioningOnLeavingLocal, outsideRepo,
    domains, docsVersioningSeed, migrateDocsFile, switchOnDomain, migrateDocsDomains, assessmentWatchLine, ensureQualityNotOwned, revertRecomputed, lspCoverageLines, migrateAwareness, inventoryToDoc, ensureDocsIgnore, migrateUsageReport, migratePlans, docsMovePlan, docsMoveViews, moveDocsRoot,
    ensureDataIgnore, dataIgnoreText, pruneNestedIgnores, migrateLayout,
    DOCS_IGNORE, DOCS_IGNORE_FORMER, DOCS_MIGRATIONS, DOCS_SWITCH_ON, RESERVED, LEGACY_DOCS_ROOT, DATA_IGNORE_HEAD, OS_LITTER, STACK_DOCS,
};
