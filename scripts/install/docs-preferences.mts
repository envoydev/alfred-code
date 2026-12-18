// The docs layer, preferences: domains, key respelling, the style watch and rule, the tools and LSP lines, migratePreferences.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { formatOf, stringifyLike } from './json-file.mts';
import * as rt from './runtime.mts';  // R105: every external command through the one Windows-safe spawn
import type { Log, Spawn, Homes, Keys, KeyOptions, WatchFile } from './docs-types.mts';
import { OS_LITTER } from './docs-plans.mts';
import { GIT_DOC, CAPTURE, seedGitPreferences, moveOverlays, removeOldDomain } from './docs-shipped.mts';

// Call-time requires, as in docs.mts (an import cycle).
const require = createRequire(import.meta.url);

// A folder under the docs root is a DOMAIN when it holds a watch.json - architecture/ is
// grandfathered without one. `references/` and `history/` are reserved names, never domains. The
// same rule as the engine's own domains(), reserved names and all.
export const RESERVED = ['references', 'history'];

export function domains(docsBase: string): string[]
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

// ABSENT-ONLY: never overwrites a file at the new path, never touches a missing old one. A plain
// move, so the content is unchanged.
export function migrateDocsFile(oldPath: string, newPath: string, label: string, { log = () => {} }: { log?: Log | undefined } = {}): boolean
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

// A section ref is spelled `KEY#id`, `KEY.md#id` or with its folder in front; a key inside a longer one is no ref
// (`PROJECT-CODE-PREFERENCES` holds `CODE-PREFERENCES`). `keys` are `[new key, [[old folder, old key], ...]]`.
// `strict`: a bare key right after a `/` is a path into another folder (`docs/ARCHITECTURE.md#deploy`), never a ref -
// the map's keys are words a project uses for its own files. `refsOnly`: a folder-qualified spelling counts only with a
// `#id` after it too, as a bare one always does - the reading for a file the stack does not own.
const escapeRe = (o: string): string => o.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// `sub`: `old` is a sub-folder (references/, history/) - only its domain-qualified section ref moves, `<folder>/<old>/<file>#`,
// never after a `/` (a path inside a project folder) and never bare (a bare `references/x#y` resolves after the move).
// `late`: the pass after the move takes the engine's two ref spellings alone - `<folder>/<old>#` with nothing path-like
// before it and the bare `<old>#` - never a path (`.alfred/docs/architecture/ARCHITECTURE.md`), never `<dir>/<old>#`.
// `paths` (the late pass's naming alone, E-batch 351-m4): a third pattern for a path to the old file - from the project root
// (`.alfred/docs/architecture/ARCHITECTURE.md#x`) or relative to the citer (`../architecture/...`). respellKeys reads only
// the first two, so a path form is named, never rewritten.
function keyPatterns(folder: string, old: string, { strict = false, refsOnly = false, sub = false, late = false, paths = false }: KeyOptions = {}): [RegExp, RegExp, ...RegExp[]]
{
    if (sub) return [new RegExp(`(?<![\\w/.-])${escapeRe(folder)}/${escapeRe(old)}(?=/[\\w.-]+(?:\\.md)?#)`, 'g'), /(?!)/g];
    const ref = '(?=(?:\\.md)?#)';
    if (late) return [new RegExp(`(?<![\\w/.-])${escapeRe(folder)}/${escapeRe(old)}${ref}`, 'g'), new RegExp(`(?<![\\w/-])${escapeRe(old)}${ref}`, 'g'),
        ...(paths ? [new RegExp(`(?<![\\w/.-])(?:[\\w.-]+/)+${escapeRe(folder)}/${escapeRe(old)}${ref}`, 'g')] : [])];
    return [new RegExp(`(?<![\\w-])${escapeRe(folder)}/${escapeRe(old)}\\b(?!-)${refsOnly ? ref : ''}`, 'g'),
        new RegExp(`${strict ? '(?<![\\w/-])' : '(?<![\\w-])'}${escapeRe(old)}${ref}`, 'g')];
}
// replace() has no overload for a replacement that is a string or a function.
const replaceBy = (text: string, re: RegExp, rep: string | ((m: string) => string)): string => (typeof rep === 'string' ? text.replace(re, rep) : text.replace(re, rep));
// `opts.keep(spelled)`: a hit it answers true for stays as written - a ref to a file the project holds under that name.
export function respellKeys(text: string, keys: Keys, domain: string, opts: KeyOptions = {}): string
{
    const to = (rep: string): string | ((m: string) => string) => (opts.keep ? (m) => (opts.keep && opts.keep(m) ? m : rep) : rep);
    return keys.reduce((acc, [key, homes]) => homes.reduce((s, [folder, old]) =>
    {
        const [qualified, bare] = keyPatterns(folder, old, opts);
        return replaceBy(replaceBy(s, qualified, to(`${domain}/${key}`)), bare, to(key));
    }, acc), text);
}
// The old refs one line holds, each with its `#id` - the spelling a `!!` line names; `opts.keep` as respellKeys reads it.
export function keyHits(line: string, keys: Keys, opts: KeyOptions = {}): string[]
{
    const hits = [];
    for (const [, homes] of keys)
        for (const [folder, old] of homes)
            for (const re of keyPatterns(folder, old, opts))
                for (const m of line.matchAll(re)) if (!(opts.keep && opts.keep(m[0]))) hits.push(m[0] + (/^(?:\.md)?#[\w-]*/.exec(line.slice(m.index + m[0].length)) || [''])[0]);
    return [...new Set(hits)];
}

// Only a doc at its new home, with no copy left at an old one, takes the new key: the move is then complete.
export const completedKeys = (base: string, domain: string, homes: Record<string, Homes>): Keys => Object.entries(homes).filter(([key, olds]) => fs.existsSync(path.join(base, domain, `${key}.md`))
    && olds.every(([folder, old]) => !fs.existsSync(path.join(base, folder, `${old}.md`))));

// The section keys this release renamed (the 2026-10-29 split): the map's two root files and the run book. What the update
// re-spells in the files the stack owns, and what update-preflight.js --respell plans for the ones it does not.
export const KEY_RENAMES: { 'ARCHITECTURE-AWARENESS': [[string, string]], 'ARCHITECTURE-ORIENTATION-AWARENESS': [[string, string]], 'RUN-AND-DEBUG-AWARENESS': [[string, string]] } = {
    'ARCHITECTURE-AWARENESS': [['architecture', 'ARCHITECTURE']],
    'ARCHITECTURE-ORIENTATION-AWARENESS': [['architecture', 'ORIENTATION']],
    'RUN-AND-DEBUG-AWARENESS': [['awareness', 'PROJECT-AWARENESS']],
};
export const ARCH_KEYS = Object.fromEntries(Object.entries(KEY_RENAMES).filter(([, [[folder]]]) => folder === 'architecture'));

// A sibling's `first_read:` line in the related-projects doc is a path in THAT repo (D10), never one of this project's
// refs, so a respell leaves it as it is; `heldLines` lists the ones it would have changed, by section.
const SIBLING_DOC = /(?:^|[\\/])RELATED-PROJECTS-AWARENESS(?:\.md$|[\\/])/;
const FIRST_READ = /^\s*first_read:/;
function respellText(text: string, keys: Keys, domain: string, opts: KeyOptions, held: [number, string | undefined][]): string
{
    let section: string | undefined = '';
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
export function respellFiles(files: string[], keys: Keys, domain: string, { projectRoot, label, fix, log, strict = false, sub = false, late = false, keep = null, nameHeld = false }: { projectRoot: string, label: string, fix: string, log: Log, strict?: boolean | undefined, sub?: boolean | undefined, late?: boolean | undefined, keep?: ((file: string) => (spelled: string) => boolean) | null | undefined, nameHeld?: boolean | undefined }): string[]
{
    const out = [];
    const rel = (file: string): string => path.relative(projectRoot, file).split(path.sep).join('/');
    for (const file of files)
    {
        let text;
        try { text = fs.readFileSync(file, 'utf8'); } catch { continue; }
        const held: [number, string | undefined][] = [];
        const opts = { strict, sub, late, ...(keep ? { keep: keep(file) } : {}) };
        const next = SIBLING_DOC.test(file) ? respellText(text, keys, domain, opts, held) : respellKeys(text, keys, domain, opts);
        if (nameHeld)
            for (const [n, sibling] of held)
                log(`  !! docs migration (${label}): ${rel(file)}:${n} first_read: is a path in ${sibling || 'the sibling repo'} - left as it is; re-run /capture-awareness related-projects once ${sibling || 'it'} updates`);
        if (next === text) continue;
        try { fs.writeFileSync(file, next); out.push(rel(file)); log(`  docs migration (${label}): ${rel(file)} - section ids re-spelled to the ${domain}/ file keys`); }
        catch (err) { log(`  !! docs migration (${label}): ${rel(file)} still names the old section ids (${(err as NodeJS.ErrnoException).code || (err as Error).message}) - ${fix}`); }
    }
    return out;
}

// What the respell rewrites: the domains' watch.json and docs (root, references/, history/) - the awareness domain's
// included even before its watch.json exists - and the generated rules, but never USER-AWARENESS.md (the user's own
// notes, D10), the awareness rule (awarenessRule composes it whole right after) or the retired architecture marker it
// removes; plus every branch version's lane
// file under `.branches/<branch>/{,.base/,.conflict/}<domain>/<file key>/`.
export function respellTargets(base: string, rules: string[] = []): string[]
{
    const files = [];
    const list = (dir: string, test: (name: string) => boolean = (n) => n.endsWith('.md')): string[] => { try { return fs.readdirSync(dir).filter(test).sort().map((n) => path.join(dir, n)); } catch { return []; } };
    const names = [...new Set([...domains(base), ...(fs.existsSync(path.join(base, AWARENESS)) ? [AWARENESS] : [])])].sort();
    for (const name of names)
    {
        const dir = path.join(base, name);
        files.push(...list(dir, (n) => n === 'watch.json'), ...list(dir).filter((f) => !(name === AWARENESS && path.basename(f) === USER_DOC)),
            ...list(path.join(dir, 'references')), ...list(path.join(dir, 'history')));
    }
    files.push(...rules.filter((f) => !['alfred-architecture.md', 'alfred-awareness.md'].includes(path.basename(f))));
    const branches = path.join(base, '.branches');
    const dirsOf = (dir: string): string[] => { try { return fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => path.join(dir, e.name)); } catch { return []; } };
    const walk = (dir: string): string[] => [...list(dir), ...dirsOf(dir).flatMap(walk)];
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
export const ownFileRef = (projectRoot: string, file: string): (spelled: string) => boolean => (spelled) => [path.dirname(file), projectRoot].some((dir) => fs.existsSync(path.join(dir, ...`${spelled}.md`.split('/'))));
// The pass after the move keeps a hit a file of that name answers - beside the citer, at the project root, at the docs root
// or in one of its folders (a team's own `ops/ARCHITECTURE.md`): only a ref no file answers is the old map's.
export const lateKeep = (projectRoot: string, base: string): (file: string) => (spelled: string) => boolean => (file) => (spelled) =>
{
    const rel = `${spelled}.md`.split('/');
    let dirs: string[] = [];
    try { dirs = fs.readdirSync(base, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith('.')).map((e) => path.join(base, e.name)); } catch { /* no docs root */ }
    return ownFileRef(projectRoot, file)(spelled) || [base, ...dirs].some((dir) => fs.existsSync(path.join(dir, ...rel)));
};
// The project's own files named like an old key's file (`docs/ARCHITECTURE.md`), outside the docs root, project-relative:
// a late hit one of them answers may be the team's link, so it is kept (the 3.5.1 review, I2). Git's list where there is
// one (tracked and untracked, ignores applied), else a walk of at most 20,000 entries past .git and node_modules.
export function sameNamedFiles(projectRoot: string, base: string, olds: string[]): string[]
{
    const names = new Set(olds.map((old) => `${old}.md`));
    const outside = (rel: string): boolean => { const abs = path.join(projectRoot, ...rel.split('/')); return abs !== base && !abs.startsWith(base + path.sep); };
    try
    {
        const out = rt.execCommand('git', ['-C', projectRoot, 'ls-files', '-z', '-co', '--exclude-standard', '--', ...[...names].map((n) => `:(glob)**/${n}`)],
            { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
        return String(out).split('\0').filter((rel) => rel && names.has((rel.split('/').pop() as string)) && outside(rel)).sort();
    }
    catch { /* no git work tree here: walk it */ }
    const found: string[] = [];
    let budget = 20000;
    const walk = (dir: string): void =>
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
export function nameForeignRefs({ projectRoot, base, keys, label = 'awareness', late = false, keep = null, log = () => {} }: { projectRoot: string, base: string, keys: Keys, label?: string | undefined, late?: boolean | undefined, keep?: ((file: string) => (spelled: string) => boolean) | null | undefined, log?: Log | undefined }): string[]
{
    if (!keys.length) return [];
    const rel = (file: string): string => path.relative(projectRoot, file).split(path.sep).join('/');
    const named: string[] = [];
    for (const file of (require('./selection.mts') as typeof import('./selection.mts')).foreignRefFiles(projectRoot, base))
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
export const PREFERENCES = 'preferences';
const PREFERENCES_HOMES: Record<string, Homes> = {
    'PROJECT-CODE-PREFERENCES': [['code-style', 'CODE-STYLE']],
    'PERSONAL-CODE-PREFERENCES': [[PREFERENCES, 'CODE-PREFERENCES']],
};

const STYLE_RULE = 'project-code-style.md';
// Every capture of the code style opened its rule so, under each name the skill carried.
const STYLE_RULE_HEAD = /^# Project code style \(generated\b/m;

export function migratePreferences({ projectRoot, base, log = () => {}, spawn = spawnSync }: { projectRoot: string, base: string, log?: Log | undefined, spawn?: Spawn | undefined })
{
    const out: { respelled: string[], overlays: string[], watch: string, git: string, rule: string, scopes: string[], reach: string[], tools: string[] } = { respelled: [], overlays: [], watch: 'none', git: 'none', rule: 'none', scopes: [], reach: [], tools: [] };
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
const TOOLS = path.join(import.meta.dirname, '..', '..', 'stack', 'skills', 'capture-preferences', 'scripts', 'tools.js');
// The code that entry loads: a reader in this process requires it, and the entry is only spawned.
const TOOLS_CODE = path.join(import.meta.dirname, '..', '..', 'stack', 'skills', 'capture-preferences', 'scripts', 'tools-command.mts');
const TOOLS_REFRESH_MS = 60000;
function toolsRefreshLines(projectRoot: string, log: Log, { spawn = spawnSync }: { spawn?: Spawn | undefined } = {}): string[]
{
    let file;
    try { file = (require(TOOLS_CODE) as typeof import('../../stack/skills/capture-preferences/scripts/tools-command.mts')).inventoryPath(projectRoot); } catch { return []; }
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
// docs root pending or not (alfred-code-layers.mts runLayers calls it outside the docs block, final review M8) - by the snapshot's
// tools.js in its own process, so a huge tree costs the run at most its cap; the tool order reads the file.
// It speaks only when the result changed, so a re-run is quiet.
const TOOLS_LSP_MS = 30000;
export function lspCoverageLines(projectRoot: string, log: Log, { spawn = spawnSync }: { spawn?: Spawn | undefined } = {}): string[]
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
function deadScopeLines(projectRoot: string, dir: string, log: Log): string[]
{
    let found: { doc: { abs: string, file: string }, id: string, glob: string }[];
    try { found = (require(CAPTURE) as typeof import('../../stack/skills/capture-preferences/scripts/preferences-command.mts')).deadScopes(projectRoot, dir); } catch { return []; }
    for (const x of found)
        log(`  !! preferences: ${path.relative(projectRoot, x.doc.abs).split(path.sep).join('/')} ${x.id} Scope: \`${x.glob}\` reaches no file - the first-edit hold hands ${x.id} over for no edit; fix the pattern through /capture-preferences`);
    return found.map((x) => `${x.doc.file} ${x.id} ${x.glob}`);
}
// A Scope: aimed at the wrong existing folder reaches files, so no line above names it; a Check: that measures files its
// Scope: never reaches is the one sign a script can see (the capture's reader, so lint and the update judge it one way).
function mismatchLines(projectRoot: string, dir: string, log: Log): string[]
{
    let found: { doc: { abs: string, file: string }, id: string, files: string, sample: string, count: number }[];
    try { found = (require(CAPTURE) as typeof import('../../stack/skills/capture-preferences/scripts/preferences-command.mts')).scopeMismatches(projectRoot, dir); } catch { return []; }
    for (const x of found)
        log(`  !! preferences: ${path.relative(projectRoot, x.doc.abs).split(path.sep).join('/')} ${x.id} Check: reaches ${x.files} its Scope: does not (${x.sample}) - the first-edit hold hands ${x.id} over only where its Scope: reaches; widen the Scope: or narrow the Check: through /capture-preferences`);
    return found.map((x) => `${x.doc.file} ${x.id} ${x.count}`);
}

// code-style/watch.json asks whether a language's section still holds when its files change - the code style is kept
// current from there. 'moved' (into an absent or `{}` preferences/watch.json), 'merged' (beside the entries that file
// holds), 'kept' (one of the two is not valid JSON - named) or 'none'. The stack's own `{}` switch-on carries nothing.
function carryStyleWatch(base: string, style: [string, Homes], log: Log): 'none' | 'kept' | 'merged' | 'moved'
{
    const from = path.join(base, 'code-style', 'watch.json');
    const to = path.join(base, PREFERENCES, 'watch.json');
    let text;
    try { text = fs.readFileSync(from, 'utf8'); } catch { return 'none'; }
    if (/^\s*\{\s*\}\s*$/.test(text)) return 'none';
    const kept = (why: string): 'kept' => { log(`  !! docs migration (preferences): code-style/watch.json is left in place - ${why}; merge it by hand into preferences/watch.json`); return 'kept'; };
    const object = (t: string): WatchFile => { const v = JSON.parse(t); if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('not an object'); return v; };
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
        const union = (a: string[] | undefined, b: string[] | undefined): string[] => [...new Set([...(a || []), ...(b || [])])];
        const merged = { ...theirs, ...ours };
        if (ours.sourceRoots || theirs.sourceRoots) merged.sourceRoots = union(ours.sourceRoots, theirs.sourceRoots);
        if (ours.watch || theirs.watch) merged.watch = [...(ours.watch || []), ...(theirs.watch || [])];
        if (ours.notOwned || theirs.notOwned) merged.notOwned = union(ours.notOwned, theirs.notOwned);
        next = stringifyLike(merged, formatOf(current));
    }
    try { fs.mkdirSync(path.dirname(to), { recursive: true }); fs.writeFileSync(to, next); fs.rmSync(from); }
    catch (err) { return kept(`it could not be carried over (${(err as NodeJS.ErrnoException).code || (err as Error).message})`); }
    log(`  docs migration (preferences): code-style/watch.json ${ours ? 'merged into' : '->'} preferences/watch.json - its section ids re-spelled`);
    return ours ? 'merged' : 'moved';
}

// The style doc's overflow, absent-only: a file already in preferences/references/ keeps the old one where it is.
function moveStyleReferences(base: string, log: Log): void
{
    const from = path.join(base, 'code-style', 'references');
    let names;
    try { names = fs.readdirSync(from).filter((n) => !OS_LITTER.has(n)); } catch { return; }
    for (const name of names)
        migrateDocsFile(path.join(from, name), path.join(base, PREFERENCES, 'references', name), 'preferences', { log });
}

// The generated rule was the style doc's condensed copy, loaded wherever a matching file was touched; the doc is read on
// trigger now (alfred-preferences.md), so the copy goes - only the capture's own text, and only once the doc moved.
function dropStyleRule(projectRoot: string, log: Log): 'none' | 'kept' | 'failed' | 'removed'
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
    catch (err) { log(`  !! .claude/rules/${STYLE_RULE} could not be removed (${(err as NodeJS.ErrnoException).code || (err as Error).message}) - remove it by hand`); return 'failed'; }
    log(`  docs migration (preferences): .claude/rules/${STYLE_RULE} removed - the code style is preferences/PROJECT-CODE-PREFERENCES.md, read before any code change`);
    return 'removed';
}

const norm = (t: unknown): string => String(t).replace(/\r\n/g, '\n').trim();

// THE AWARENESS LAYOUT (the user's ruling of 2026-10-16): the inventory, the run book and the sibling doc live in ONE
// domain, `awareness/`, which ONE generated rule, `alfred-awareness.md`, imports into every session. The file moves are
// DOCS_MIGRATIONS'; what a plain move leaves broken is here, once each doc sits at its new home and not its old one: the
// section ids its watch.json and its own text name take the new file key (`PROJECT-CAPABILITIES#build`,
// `RELATED-PROJECTS#acme`), the branch versions under `.branches/` (local versioning) move to the folder the engine now
// composes, and an old folder holding nothing else goes. Then the inventory: the capabilities rule's body becomes
// AGENTS-AWARENESS.md, since a capture never re-runs by itself. Last the rule, written by the capture's own script
// (`--rule`), so an update and a capture write the same bytes; it removes each rule it supersedes only when that rule
// still holds the capture's own text - one the user changed is named and kept. That migration is `migrateAwareness` in docs-architecture.mts; this file holds the folder's name.
export const AWARENESS = 'awareness';

const USER_DOC = 'USER-AWARENESS.md';
