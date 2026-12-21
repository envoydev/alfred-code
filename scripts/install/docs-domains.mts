// The docs layer, domains and versioning: the versioning seed and advice, the domain moves, migrateDocsDomains and repointDocs.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { parseJson, formatOf, stringifyLike } from './json-file.mts';
import * as rt from './runtime.mts';  // R105: every external command through the one Windows-safe spawn
import type { Log, Git, Spawn, AdviceArguments, Advice } from './docs-types.mts';
import { GIT_DOC } from './docs-shipped.mts';
import { domains, migrateDocsFile, PREFERENCES, migratePreferences } from './docs-preferences.mts';
import { migrateAwareness } from './docs-architecture.mts';

// Call-time requires, as in docs.mts (an import cycle).
const require = createRequire(import.meta.url);

// git, with every call its own yes/no. Forward slashes DELIBERATELY, also on Windows: a
// backslash pathspec can fail to match, and a false negative here seeds `local` over committed
// docs - the exact silent switch this seed exists to prevent.
const realGit = (projectRoot: string): Git & { inRepo: () => boolean } => ({
    tracked(dir: string): boolean
    {
        try { rt.execCommand('git', ['ls-files', '--error-unmatch', '--', dir], { cwd: projectRoot, stdio: 'ignore' }); return true; }
        catch { return false; }
    },
    // `<docs>/` WITH the trailing slash: git answers check-ignore for a path that does not exist
    // yet, but a directory-only pattern ('.alfred/docs/') matches the bare name only once the
    // folder is there.
    ignored(rel: string): boolean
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
export const outsideRepo = (projectRoot: string): boolean => !realGit(projectRoot).inRepo();

// A domain whose watch.json says `"recomputed": true` (quality/: rewritten whole by its capture) casts no versioning
// vote, as in docs-repo.mts keptOutOfGit (the docs-watch-every-domain spec, AC13); a watch.json that does not parse votes.
function recomputedDomain(dir: string): boolean
{
    try { return JSON.parse(fs.readFileSync(path.join(dir, 'watch.json'), 'utf8')).recomputed === true; }
    catch { return false; }
}

// `local` ONLY when the docs are demonstrably kept out of git: no domain is tracked, AND either a
// domain exists (so there is something to have committed) or git ignores the docs root outright.
// Everything else, a fresh project included, is `git`. The git doc every install seeds (2026-10-21) is the stack's
// text, so a preferences domain holding nothing else casts no vote, and neither does a recomputed domain.
export function docsVersioningSeed(o: AdviceArguments): string
{
    return docsVersioningAdvice(o).value;
}

// The answer, the reason the walk shows beside it (F3, F15) and the FIRM mark (workspace-versioning D2): no repository,
// then local scope, a child's too (the data root stays out of git), then what the project's layout says; `git` otherwise.
// `firm` is true where the layout decides and a workspace's value must not outrank it: no repository, local scope, a rule
// of the repository's OWN keeping the docs out (the stack's data-root file is no own rule, and 'docs exist, none
// committed' is the weaker kept-out read), a docs domain git tracks (`git`), and a `local` while branch overlays exist.
// A fake git with no inRepo skips the first test. `dataRoot` defaults to the project's own data root.
export function docsVersioningAdvice({ projectRoot, docsPath, git, scope, child, dataRoot }: AdviceArguments): Advice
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
    const verdict = rel ? (require('./variables.mts') as typeof import('./variables.mts')).ignoreVerdict(projectRoot, dataRoot || (require('../../stack/mcp/data-root.mts') as typeof import('../../stack/mcp/data-root.mts')).dataRootOf({ projectDir: projectRoot }).root, `${rel}/`) : { ignored: false };
    if (verdict.ignored && !verdict.own) return { value: 'local', reason: 'a rule of the repository keeps the docs out of git', firm: true };
    if (names.length > 0 || g.ignored(rel))
        return { value: 'local', reason: 'the docs are kept out of git here', firm: hasBranchOverlay(`${base}/.branches`) };
    return { value: 'git', reason: 'a git repository - the docs are committed and versioned per branch', firm: false };
}

// Any file under `<docs>/.branches/`: the docs live in those overlays, which a flip to `git` would leave unread.
function hasBranchOverlay(dir: string): boolean
{
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return false; }
    return entries.some((e) => (e.isDirectory() ? hasBranchOverlay(path.join(dir, e.name)) : e.isFile()));
}

// Stage 1 I2 (3.12): a run that moves an install off `local` scope over the stack's own local docs seed reseeds the new
// scope's default. `held`: { value, rows } per file that may hold the key (variables.json, settings.local.json), `rows` that
// file's ledger env (null: no ledger, an install from before it). Every value present must be `local` at its ledger hash -
// any other, or `local` where the ledger holds no such row, is the user's. The answer is `git` in a repository whose own
// rules do not keep the docs out: the data root's .gitignore still carries the local scope's text then, and casts no vote
// (keptOutOfGitHere would read it, and the docs a local install never committed, as kept out). Returns 'git' or null.
export function docsVersioningOnLeavingLocal({ projectRoot, dataRoot, docsPath, held = [], git }: { projectRoot: string, dataRoot: string, docsPath?: string | null | undefined, held?: { value?: unknown, rows?: Record<string, unknown> | null | undefined }[] | undefined, git?: Git | null | undefined }): 'git' | null
{
    const KEY = 'ALFRED_CODE_DOCS_VERSIONING';
    const local = (require('./stamp-command.mts') as typeof import('./stamp-command.mts')).valueHash('local');
    const present = held.filter((h) => h.value !== undefined);
    if (!present.length || !present.every((h) => h.value === 'local' && (!h.rows || h.rows[KEY] === local))) return null;
    const g = git || realGit(projectRoot);
    if (typeof g.inRepo === 'function' && !g.inRepo()) return null;
    const rel = String(docsPath || `${dataRoot}/docs`).replace(/\\/g, '/').replace(/\/+$/, '');
    const verdict = (require('./variables.mts') as typeof import('./variables.mts')).ignoreVerdict(projectRoot, dataRoot, rel);
    return verdict.ignored && !verdict.own ? null : 'git';
}

// The docs path as posix parts, and the domains that cast a versioning vote: a preferences domain holding nothing but
// the install's git doc and a recomputed domain cast none.
function votingDomains({ projectRoot, docsPath }: { projectRoot: string, docsPath?: string | null | undefined }): { parts: string[], names: string[] }
{
    const root = String(projectRoot).replace(/\\/g, '/').replace(/\/+$/, '');
    const parts = String(docsPath || '').replace(/\\/g, '/').split('/').filter(Boolean);
    const base = [root, ...parts].join('/');
    const seedOnly = (name: string): boolean =>
    {
        if (name !== PREFERENCES) return false;
        try { return fs.readdirSync(`${base}/${name}`).every((f) => f === 'watch.json' || f === GIT_DOC); }
        catch { return false; }
    };
    return { parts, names: domains(base).filter((name) => !seedOnly(name) && !recomputedDomain(`${base}/${name}`)) };
}

function keptOutOfGitHere({ projectRoot, docsPath, g }: { projectRoot: string, docsPath?: string | null | undefined, g: Git }): boolean
{
    const root = String(projectRoot).replace(/\\/g, '/').replace(/\/+$/, '');
    const { parts, names } = votingDomains({ projectRoot, docsPath });
    const base = [root, ...parts].join('/');
    const committed = names.some((name) => g.tracked(`${base}/${name}`));
    return !committed && (names.length > 0 || g.ignored(parts.join('/')));
}

// Keyed on the DOC at its new path, so an install an earlier run migrated is switched on too. Never
// overwrites a watch.json - any content, any validity, a dangling symlink included: it is theirs.
export function switchOnDomain(dir: string, docs: string | string[], { log = () => {} }: { log?: Log | undefined } = {}): boolean
{
    const isFile = (f: string): boolean => { try { return fs.statSync(f).isFile(); } catch { return false; } };
    const doc = ([] as string[]).concat(docs).find((d) => isFile(path.join(dir, d)));
    if (!doc) return false;
    const watch = path.join(dir, 'watch.json');
    try { fs.lstatSync(watch); return false; }                 // lstat: a dangling link still counts
    catch { /* absent - ours to write */ }

    // A doc an older capture wrote carries no section ids; once the folder is a domain, `docs.js
    // lint` flags each section. SAID here rather than fixed - seeding ids would rewrite the
    // project's docs across every domain.
    const bare = ([] as string[]).concat(docs).filter((d) =>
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
export const DOCS_MIGRATIONS: [string, string, string][] = [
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
export const DOCS_SWITCH_ON: [string, string[]][] = [['preferences', ['GIT-PREFERENCES.md', 'PROJECT-CODE-PREFERENCES.md', 'PERSONAL-CODE-PREFERENCES.md', 'ARCHITECTURE-PREFERENCES.md']]];
// A doc can move several times in one run (loose, then related-projects/, then awareness/): every home after `to`, by
// the rows above, and the last of them.
function laterHomes(to: string): string[]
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
const lastHome = (to: string): string => laterHomes(to).at(-1) ?? to;
const RUN_BOOK_MOVED = 'awareness/RUN-AND-DEBUG-AWARENESS.md';

// `rules` are the generated rules (selection.generatedRules), `instructions` the project's own AGENTS.md /
// CLAUDE.md files to name - see repointDocs.
export function migrateDocsDomains({ projectRoot, docsPath, rules = [], instructions = [], engineText = null, log = () => {}, spawn = spawnSync }: { projectRoot: string, docsPath?: string | null | undefined, rules?: string[] | undefined, instructions?: string[] | undefined, engineText?: string | null | undefined, log?: Log | undefined, spawn?: Spawn | undefined })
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
export function revertRecomputed({ projectRoot, docsPath, engineText, log = () => {} }: { projectRoot: string, docsPath?: string | null | undefined, engineText?: unknown, log?: Log | undefined }): boolean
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
        log(`  !! docs migration (quality): ${file} could not be removed (${(err as NodeJS.ErrnoException).code || (err as Error).message}) - delete it by hand, this engine reads it as an ordinary domain`);
        return false;
    }
    log('  docs migration (quality): quality/watch.json removed - this engine has no recomputed domains; /capture-quality architecture-quality writes it again when they return');
    return true;
}

// An assessment written before quality/ became a recomputed domain has no sections and no watch.json, so it stays
// outside the engine until its capture runs again (the docs-watch design, D6). The line repeats on every run until
// then and writes nothing: only the capture knows the entries. Returns whether it was named.
export function assessmentWatchLine({ projectRoot, docsPath, log = () => {} }: { projectRoot: string, docsPath?: string | null | undefined, log?: Log | undefined }): boolean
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
export function ensureQualityNotOwned({ projectRoot, docsPath, log = () => {} }: { projectRoot: string, docsPath?: string | null | undefined, log?: Log | undefined }): 'absent' | 'unreadable' | 'present' | 'added'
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
    if ((require('../../stack/hooks/docs-command.mts') as typeof import('../../stack/hooks/docs-command.mts')).matches(listed, QUALITY_NOT_OWNED)) return 'present';
    data.notOwned = [...listed, QUALITY_NOT_OWNED];
    fs.writeFileSync(file, stringifyLike(data, formatOf(text)));
    log(`  docs migration (quality): ${QUALITY_NOT_OWNED} added to quality/watch.json's notOwned list`);
    return 'added';
}

// A pointer rule names its doc by the literal path (a rule cannot resolve one at load), so a moved doc left the
// always-on rule sending the model to a file that is gone, and the model wrote the old path back. Each generated
// rule naming `<docs>/<old>` takes `<docs>/<new>` whenever the doc sits at its new home and not its old one - so a
// move an earlier run made heals too. The project's own instruction file is named, never rewritten (the split
// selection.respellRenamed keeps). Returns the rule files rewritten.
function repointDocs({ projectRoot, docsPath, base, rules = [], instructions = [], log = () => {} }: { projectRoot: string, docsPath?: string | null | undefined, base: string, rules?: string[] | undefined, instructions?: string[] | undefined, log?: Log | undefined }): string[]
{
    const root = String(docsPath || '').replace(/\\/g, '/').replace(/\/+$/, '');
    if (!root) return [];
    const escape = (o: string): string => o.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // A pointer takes the doc's last home, however many rows it moved through.
    const done = DOCS_MIGRATIONS
        .map(([from, to]) => ([from, lastHome(to)] as [string, string]))
        .filter(([from, to]) => !fs.existsSync(path.join(base, from)) && fs.existsSync(path.join(base, to)))
        .map(([from, to]) => ([`${root}/${from}`, `${root}/${to}`] as [string, string]));
    if (!done.length) return [];
    const pairs = Object.fromEntries(done);
    const re = new RegExp(`(?<![A-Za-z0-9_./-])(${done.map(([o]) => escape(o)).join('|')})(?![A-Za-z0-9_-]|\\.[A-Za-z0-9])`, 'g');
    const rel = (file: string): string => path.relative(projectRoot, file).split(path.sep).join('/');
    const out = [];
    for (const file of rules)
    {
        let text;
        try { text = fs.readFileSync(file, 'utf8'); } catch { continue; }
        let n = 0;
        const next = text.replace(re, (old) => { n += 1; return (pairs[old] as string); });
        if (!n) continue;
        try { fs.writeFileSync(file, next); }
        catch (err) { log(`  !! docs migration: ${rel(file)} names ${n} moved doc path(s) and could not be re-pointed (${(err as Error).message}) - re-run its capture`); continue; }
        out.push(rel(file));
        log(`  docs migration: ${rel(file)} - ${n} path(s) re-pointed to the moved doc`);
    }
    for (const file of instructions)
    {
        let text;
        try { text = fs.readFileSync(file, 'utf8'); } catch { continue; }
        const hits = [...new Set([...text.matchAll(re)].map((m) => (m[1] as string)))];
        for (const old of hits) log(`  !! ${rel(file)} is yours and names ${old}, which moved to ${pairs[old]} - re-point it by hand`);
    }
    return out;
}
