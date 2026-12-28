// The docs layer, the docs root's move to <data root>/docs: the settings read, the plan and the move itself.
import fs from 'node:fs';
import path from 'node:path';
import { parseJson } from './json-file.mts';
import * as rt from './runtime.mts';  // R105: every external command through the one Windows-safe spawn
import { valueHash } from './stamp-ledger.mts';
import type { EnvValues, DocsKey, DocsMovePlan } from './docs-types.mts';
import { DOCS_KEY, SEEDED_DOCS_ROOT, STACK_DOCS, WATCH_FILE } from './docs-constants.mts';
import { isStackDocsIgnore, normRoot } from './docs-text.mts';
import { filesUnder, pruneEmptied } from './docs-disk.mts';
import { LEGACY_DOCS_ROOT, OS_LITTER } from '../../stack/hooks/docs-session-constants.mts';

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

// An entry of a docs root that is the stack's by its name, or a domain by its watch.json.
function stackEntry(base: string, e: import('node:fs').Dirent): boolean
{
    if (STACK_DOCS.has(e.name)) return true;
    return e.isDirectory() && fs.existsSync(path.join(base, e.name, WATCH_FILE));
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
    const stackIgnore = (name: string): boolean => { try { return name === '.gitignore' && isStackDocsIgnore(fs.readFileSync(path.join(abs, name), 'utf8')); } catch { return false; } };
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
/** `plan`: the plan of a 'move' state, whose `from` is set */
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
    pruneEmptied(from);
    return { ok: true, moved: done.length, gitMoved: done.filter(([k]) => k === 'git').length };
}
