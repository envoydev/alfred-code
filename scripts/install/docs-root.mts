// The docs layer, the docs root: the root move and plan, the docs and data ignores, the nested-ignore prune.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { parseJson } from './json-file.mts';
import * as rt from './runtime.mts';  // R105: every external command through the one Windows-safe spawn
import { DATA_IGNORE_HEAD, dataIgnoreText, docsInsideRoot } from '../../stack/mcp/data-root.mts';
import { LAYOUT_MOVES, VARIABLES_FILE, OLD_VARIABLES_FILE } from '../../stack/hooks/layout.mts';
import type { Log, EnvValues, DocsKey, DocsMovePlan } from './docs-types.mts';
import { USAGE_REPORT_OLD, OS_LITTER } from './docs-plans.mts';
import { DOCS_IGNORE, DOCS_IGNORE_FORMER, filesUnder } from './docs-layout.mts';
import { DOCS_MIGRATIONS } from './docs-domains.mts';

const isFileAt = (file: string): boolean => { try { return fs.statSync(file).isFile(); } catch { return false; } };

// Call-time requires, as in docs.mts (an import cycle).
const require = createRequire(import.meta.url);

// 'written' | 'current' | 'replaced' | 'kept' (the project's own file) | 'outside' (the root is not in
// the project) | 'skipped' (no versioning to state, or a root under `.claude/`) | 'tracked' (local, over a
// root git already tracks docs in) | 'covered' (the data root's file carries the rules, no file here) | 'removed'
// (the stack's file here, removed because the data root's carries the rules). A file that is exactly the stack's
// text - for the OTHER mode, or one an earlier release wrote - is the stack's and follows the run; any other text is
// the project's. `covered`: the data root's own .gitignore (the stack's) holds the docs rules.
export function ensureDocsIgnore({ projectRoot, docsPath, mode, covered = false, log = () => {} }: { projectRoot: string, docsPath?: string | null | undefined, mode: string, covered?: boolean | undefined, log?: Log | undefined }): 'written' | 'current' | 'replaced' | 'kept' | 'outside' | 'skipped' | 'tracked' | 'covered' | 'removed'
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
    const want = DOCS_IGNORE[(mode as 'local' | 'git')];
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
// it out of the settings (alfred-code-layers.mts docsRootStep, settings.mts applyEnv 3b). Only the stack's entries move - a hand-set
// root may be a folder the project uses too (`docs/`), so its own files stay and are named. A clash (a file at both
// places) moves nothing and keeps the key, so the hooks keep reading where the docs are until one side is cleared. With
// no key the root to drain is the earlier data root's docs (a data-root change), or on a stamped install the old default
// LEGACY_DOCS_ROOT, which a release before 2.0.0 read with no key at all. The docs
// move unasked - except a HAND-SET root (`handSet`: one no release seeded and no ledger
// row records), which may be the team's own `docs/`: since the stack's entries are picked by name, it moves only on the
// answer to update's ask (`--docs-root-move`), which names the entries that are the team's own (`leave`, kept in place).
// There is no keep - every docs file of the stack's belongs under the data root (the user's answers of 2026-10-20).
export const LEGACY_DOCS_ROOT = '.claude/docs';
const SEEDED_DOCS_ROOT = '.alfred/docs';
const DOCS_KEY = 'ALFRED_CODE_DOCS_PATH';
const normRoot = (v: unknown): string => String(v || '').replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '');

// The top-level names a docs root holds that are the stack's: today's domains and work folders, every older home a
// migration below still moves on (DOCS_MIGRATIONS, the usage report, layout.mts LAYOUT_MOVES), the first-look map, and
// any folder holding a watch.json (a domain by definition). Everything else under the root is the project's.
export const STACK_DOCS = new Set([
    'architecture', 'code-style', 'preferences', 'decisions', 'tickets', 'explanations', 'awareness', 'work', 'quality', 'memory', 'ORIENTATION.md', '.branches',
    ...DOCS_MIGRATIONS.map(([from]) => from.split('/')[0]), USAGE_REPORT_OLD, ...LAYOUT_MOVES.map((m) => m.from),
]);
function stackEntry(base: string, e: import('node:fs').Dirent): boolean
{
    if (STACK_DOCS.has(e.name)) return true;
    return e.isDirectory() && fs.existsSync(path.join(base, e.name, 'watch.json'));
}

// The settings each docs-root reader sees, read apart: settings.json (`shared`) and settings.local.json (`personal`),
// and the name of the one that does not parse (`broken`) - whose root it names cannot be told, and the settings write
// refuses it anyway.
export function docsMoveViews({ claudeDir }: { claudeDir: string }): { shared: EnvValues, personal: EnvValues, broken: string | null }
{
    const read = (name: string): { env?: EnvValues, broken?: boolean } =>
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
export function docsMovePlan({ projectRoot, shared = {}, personal = {}, broken = null, scope = 'project', stamped = false, to, moved = [], ledgered = [], leave = [] }: { projectRoot: string, shared?: EnvValues | undefined, personal?: EnvValues | undefined, broken?: string | null | undefined, scope?: string | undefined, stamped?: boolean | undefined, to: string, moved?: string[] | undefined, ledgered?: string[] | undefined, leave?: string[] | undefined }): DocsMovePlan
{
    const target = normRoot(to);
    // `moved`: the folders this run's one-time move carried under the data root (fixed-root.mts) - a key naming a place
    // under one is read where the move put it.
    const dataBase = target.slice(0, target.lastIndexOf('/'));
    const placed = (v: string): string => { for (const r of moved.map(normRoot)) if (v === r || v.startsWith(`${r}/`)) return `${dataBase}${v.slice(r.length)}`; return v; };
    // An empty value is still a key to drop, but names no root: every reader takes the default for it.
    const keys = ([['settings.json', shared], ['settings.local.json', personal]] as [string, EnvValues][])
        .filter(([, env]) => env && typeof env[DOCS_KEY] === 'string')
        .map(([file, env]) => ({ file, value: placed(normRoot(env[DOCS_KEY])) }));
    const base: Omit<DocsMovePlan, 'state'> = { to: target, keys, from: null, moves: [], tracked: [], untracked: [], conflicts: [], left: [], shadowed: [], ignored: false, handSet: false, unknown: [] };
    if (broken) return { ...base, state: 'none', why: `${broken} cannot be read` };
    const stuck = scope === 'local' ? keys.find((k) => k.file === 'settings.json' && k.value && k.value !== target) : null;
    if (stuck) return { ...base, from: stuck.value, state: 'blocked', why: `settings.json sets ${DOCS_KEY} '${stuck.value}', which a local-scope run does not write` };
    const effective = keys.length ? (keys[keys.length - 1] as DocsKey).value : '';
    const from = effective || (stamped ? LEGACY_DOCS_ROOT : null);
    const [firstKey] = keys;
    const shadowed = keys.length > 1 && firstKey && firstKey.value && firstKey.value !== from && firstKey.value !== target ? [firstKey.value] : [];
    // `ledgered`: the hashes the stamp's ledger records for the key - a value among them is one the stack wrote.
    const { valueHash } = require('./stamp-command.mts') as typeof import('./stamp-command.mts');
    const seeded = [target, SEEDED_DOCS_ROOT, LEGACY_DOCS_ROOT];
    const raw = keys.length ? ((keys[keys.length - 1] as DocsKey).file === 'settings.json' ? shared : personal)[DOCS_KEY] : '';
    const handSet = Boolean(effective) && !seeded.includes(effective) && ![effective, raw].some((v) => ledgered.includes(valueHash(v)));
    const settled = { ...base, from, shadowed, handSet, state: keys.length ? 'drop' : 'none' };
    if (!from || from === target) return { ...settled, why: `the docs root is ${target}` };
    const abs = path.join(projectRoot, ...from.split('/'));
    let entries: import('node:fs').Dirent[] = [];
    try { entries = fs.readdirSync(abs, { withFileTypes: true }); } catch { entries = []; }
    // `leave`: the entries update's ask named as the team's own - they stay, with the project's. `unknown`: a name among
    // them that is none of the stack's, which the docs step refuses rather than guess at; nothing is left out then, so
    // `moves` names every entry it could have meant.
    const stackOwn = entries.filter((e) => stackEntry(abs, e));
    const unknown = leave.filter((n) => !stackOwn.some((e) => e.name === n));
    const ours = unknown.length ? stackOwn : stackOwn.filter((e) => !leave.includes(e.name));
    const stackIgnore = (name: string): boolean => name === '.gitignore' && (() => { try { const t = fs.readFileSync(path.join(abs, name), 'utf8'); return Object.values(DOCS_IGNORE).includes(t) || DOCS_IGNORE_FORMER.includes(t); } catch { return false; } })();
    const left = entries.filter((e) => !ours.includes(e) && !OS_LITTER.has(e.name) && !stackIgnore(e.name)).map((e) => e.name).sort();
    const files = ours.flatMap((e) => (e.isDirectory() ? filesUnder(path.join(abs, e.name)).map((f) => `${e.name}/${f}`) : [e.name])).sort();
    if (!files.length) return { ...settled, left, unknown, why: `nothing of the stack's under ${from}` };
    let tracked: string[] = [];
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
/** @param options - the plan of a 'move' state, whose `from` is set */
export function moveDocsRoot({ projectRoot, plan }: { projectRoot: string, plan: { from: string, to: string, tracked: string[], untracked: string[], ignoreFile?: string | null | undefined } }): { ok: boolean, moved: number, gitMoved: number, error?: string }
{
    const from = path.join(projectRoot, ...plan.from.split('/'));
    const to = path.join(projectRoot, ...normRoot(plan.to).split('/'));
    const done: ['git' | 'fs', string][] = [];
    const gitMv = (a: string, b: string) => rt.execCommand('git', ['mv', '--', a, b], { cwd: projectRoot, stdio: 'ignore' });
    const rel = (root: string, f: string): string => `${normRoot(root)}/${f}`;
    try
    {
        for (const f of plan.tracked)
        {
            fs.mkdirSync(path.dirname(path.join(to, ...f.split('/'))), { recursive: true });
            try { gitMv(rel(plan.from, f), rel(plan.to, f)); }
            catch (err) { throw new Error(`git mv ${rel(plan.from, f)}: ${String((err as Error & { stderr?: unknown }).stderr || (err as Error).message).trim()}`, { cause: err }); }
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
            catch (err) { throw new Error(`${rel(plan.from, f)}: ${(err as Error).message}`, { cause: err }); }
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
        return { ok: false, moved: 0, gitMoved: 0, error: (err as Error).message };
    }
    // The stack's own .gitignore at the old root is no file of the project's: staged as a deletion where git tracks it.
    if (plan.ignoreFile)
    {
        const rm = rel(plan.from, plan.ignoreFile);
        try { rt.execCommand('git', ['rm', '-q', '-f', '--', rm], { cwd: projectRoot, stdio: 'ignore' }); }
        catch { try { fs.unlinkSync(path.join(from, plan.ignoreFile)); } catch { /* left in place */ } }
    }
    // Only folders the move emptied: a folder still holding anything is not the old root's to remove.
    const prune = (dir: string): void =>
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

// 'written' | 'replaced' | 'current' | 'kept' (the project's own file).
export function ensureDataIgnore({ projectRoot, root, docsPath, mode, scope, linkedChild = false, log = () => {} }: { projectRoot: string, root: string, docsPath: string, mode: string, scope?: string | undefined, linkedChild?: boolean | undefined, log?: Log | undefined }): 'written' | 'replaced' | 'current' | 'kept'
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
    // A local-scope run never drops a variables re-include from a file git tracks: the team committed it with theirs. It keeps
    // exactly the names the file holds, so a team file with only `!/variables.json` (or only `!/.variables`) is rewritten as it is.
    let keep: string[] | null = null;
    if (scope === 'local' && have !== null)
    {
        const lines = have.split('\n');
        const names = [VARIABLES_FILE, OLD_VARIABLES_FILE].filter((name) => lines.includes(`!/${name}`));
        let teamFile = false;
        if (names.length)
        {
            try { teamFile = String(rt.execCommand('git', ['ls-files', '--', `${normRoot(root)}/.gitignore`], { cwd: projectRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })).trim() !== ''; }
            catch { teamFile = false; }
        }
        if (teamFile) keep = names;
    }
    // The old name is re-included while a .variables stands in the root, and goes once none is left.
    const reinclude = keep ?? (isFileAt(path.join(base, OLD_VARIABLES_FILE)) ? [VARIABLES_FILE, OLD_VARIABLES_FILE] : [VARIABLES_FILE]);
    const want = dataIgnoreText({ root, docsPath, mode: shape, scope: keep ? 'project' : scope, linkedChild, reinclude });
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

// D9: git docs versioning over docs that git ignores. Un-ignores the docs folder ALONE, by the one rule that holds it:
// the project's `<data root>/` line becomes `<data root>/*` and `!<data root>/<docs folder>/` (git cannot re-include a
// path whose parent folder is excluded); a line that matches the folder at every depth stays and gains `!/<data root>/`,
// `/<data root>/*` and `!/<data root>/<docs folder>/` after it. The stack's own data-root file is the installer's (ensureDataIgnore) and is
// rewritten to the git shape after either outcome. 'stack' = the stack's own file held the rule; 'written' = a project
// rule line was rewritten; 'cannot' = a rule this call may not edit still ignores the docs, and every file the call
// wrote has its old bytes back (`unrestored` names a file that could not be put back). The verdict is read from git before
// and after, never assumed: a git that cannot answer (`reason`) is 'cannot' too.
export interface TrackDocsResult
{
    result: 'stack' | 'written' | 'cannot';
    source?: string | undefined;
    line?: number | undefined;
    reason?: string | undefined;
    unrestored?: string[] | undefined;
}
export function trackDocsOnly({ projectRoot, docsRoot, dataRoot, scope }: { projectRoot: string, docsRoot: string, dataRoot: string, scope?: string | undefined }): TrackDocsResult
{
    const { ignoreVerdict } = require('./variables.mts') as typeof import('./variables.mts');
    const docsRel = `${normRoot(docsRoot)}/`;
    const dataFile = path.join(projectRoot, ...normRoot(dataRoot).split('/'), '.gitignore');
    const before = ignoreVerdict(projectRoot, dataRoot, docsRel);
    if (before.unknown) return { result: 'cannot', reason: before.reason };
    if (!before.ignored) return { result: 'stack' };
    const saved = new Map<string, Buffer | null>();
    const remember = (file: string): void => { if (!saved.has(file)) { try { saved.set(file, fs.readFileSync(file)); } catch { saved.set(file, null); } } };
    // The files that could not be put back, project-relative: the caller says so, never 'nothing was written'.
    const restore = (): string[] =>
    {
        const failed: string[] = [];
        for (const [file, bytes] of saved)
        {
            try { if (bytes === null) fs.rmSync(file, { force: true }); else fs.writeFileSync(file, bytes); }
            catch { failed.push(path.relative(projectRoot, file).split(path.sep).join('/')); }
        }
        return failed;
    };
    const cannot = (): TrackDocsResult =>
    {
        const held = ignoreVerdict(projectRoot, dataRoot, docsRel);
        const unrestored = restore();
        return { result: 'cannot', source: held.source ?? before.source, line: held.line ?? before.line, reason: held.unknown ? held.reason : undefined, ...(unrestored.length ? { unrestored } : {}) };
    };
    let result: 'stack' | 'written' = 'stack';
    if (!before.own)
    {
        const edit = projectRuleEdit({ projectRoot, dataRoot, docsRoot, source: before.source, line: before.line });
        if (!edit) return { result: 'cannot', source: before.source, line: before.line };
        remember(edit.file);
        fs.writeFileSync(edit.file, edit.text);
        result = 'written';
    }
    remember(dataFile);
    let present = '';
    try { present = fs.readFileSync(dataFile, 'utf8'); } catch { present = ''; }
    try
    {
        ensureDataIgnore({ projectRoot, root: dataRoot, docsPath: docsRoot, mode: 'git',
            scope: scope || (present.split('\n').some((l) => [VARIABLES_FILE, OLD_VARIABLES_FILE].some((name) => l.trim() === `!/${name}`)) ? 'project' : undefined), linkedChild: /\/\.branches\/\r?$/m.test(present) });
    }
    catch { return cannot(); }
    const after = ignoreVerdict(projectRoot, dataRoot, docsRel);
    if (after.ignored || after.unknown) return cannot();
    return { result };
}

// The root rule's file with its `<data root>/` line made a contents rule plus the docs re-include, or null where the rule
// is not that line, its file is no `.gitignore` of this repository, or the line cannot be read. A gitignore line reads
// relative to its own file's folder, so the data root is named from there.
function projectRuleEdit({ projectRoot, dataRoot, docsRoot, source, line }: { projectRoot: string, dataRoot: string, docsRoot: string, source?: string | undefined, line?: number | undefined }): { file: string, text: string } | null
{
    if (!source || !line) return null;
    const top = String(rt.spawnCommand('git', ['-c', 'core.fsmonitor=false', 'rev-parse', '--show-toplevel'], { cwd: projectRoot, encoding: 'utf8', timeout: 5000 }).stdout || '').trim();
    if (!top) return null;
    const real = (p: string): string => { try { return fs.realpathSync.native(p); } catch { return path.resolve(p); } };
    const file = path.resolve(top, source);
    if (path.basename(file) !== '.gitignore' || path.relative(real(top), real(path.dirname(file))).startsWith('..')) return null;
    const inside = docsInsideRoot({ root: dataRoot, docsPath: docsRoot });
    if (!inside) return null;
    const held = path.relative(real(path.dirname(file)), real(path.join(projectRoot, ...normRoot(dataRoot).split('/')))).split(path.sep).join('/');
    if (!held || held.startsWith('..')) return null;
    let text: string;
    try { text = fs.readFileSync(file, 'utf8'); } catch { return null; }
    const lines = text.split('\n');
    const raw = lines[line - 1];
    if (raw === undefined) return null;
    const eol = raw.endsWith('\r') ? '\r' : '';
    const core = raw.slice(0, raw.length - eol.length).trimEnd();
    const lead = core.startsWith('/') ? '/' : '';
    if (core !== `${lead}${held}` && core !== `${lead}${held}/`) return null;
    const docsDir = inside.split('/')[0];
    // A rule with no leading slash and no inner slash matches the folder at every depth: it stays, and the top one alone is
    // re-included, emptied to its contents and given the docs back - `pkg/<data root>/` is another project's and stays ignored.
    const anywhere = !lead && !held.includes('/');
    if (anywhere) lines.splice(line, 0, `!/${held}/${eol}`, `/${held}/*${eol}`, `!/${held}/${docsDir}/${eol}`);
    else lines.splice(line - 1, 1, `${lead}${held}/*${eol}`, `!${lead}${held}/${docsDir}/${eol}`);
    return { file, text: lines.join('\n') };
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
export function pruneNestedIgnores({ projectRoot, root, docsPath, docsCovered = false, dataCovered = false, log = () => {} }: { projectRoot: string, root: string, docsPath?: string | null | undefined, docsCovered?: boolean | undefined, dataCovered?: boolean | undefined, log?: Log | undefined }): string[]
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
        catch (err) { log(`  !! ${path.relative(projectRoot, file).split(path.sep).join('/')} could not be removed (${(err as NodeJS.ErrnoException).code || (err as Error).message}) - the data root's .gitignore covers it, so it can go by hand`); continue; }
        const shown = path.relative(projectRoot, file).split(path.sep).join('/');
        out.push(shown);
        log(`  gitignore: ${shown} removed - the ${row.at === 'docs' && !dataCovered ? "docs root's" : "data root's"} .gitignore covers it`);
    }
    return out;
}
