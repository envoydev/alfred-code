// preferences-files.mts - the project's files as a Scope: or a Check: reaches them: git lists, the changed files, dead scopes and the `reach` command.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import type { ChangedFiles, DeadScope, FileRef, PresentDoc, ReachRow } from './preferences-types.mts';
import { DOCS } from './preferences-constants.mts';
import { takesScope } from './preferences-parse.mts';
import { codeDocsIn, prefsDir, presentDocs } from './preferences-docs.mts';
import { deadAmong, plural, reachLines, reachRows, sampleOf, scopeWants } from './preferences-reach.mts';

function gitList(projectRoot: string, args: string[]): string[] | null
{
    const r = spawnSync('git', ['-C', projectRoot, ...args, '-z'], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, windowsHide: true });
    return r.status === 0 ? r.stdout.split('\0').filter(Boolean) : null;
}

// Every file in the tree, .gitignore honoured; outside git, a walk that skips .git and node_modules.
export function allFiles(projectRoot: string): string[]
{
    const listed = gitList(projectRoot, ['ls-files', '-c', '-o', '--exclude-standard']);
    if (listed) return listed;
    const out: string[] = [];
    const walk = (dir: string, rel: string): void =>
    {
        let entries: fs.Dirent[] = [];
        try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
        for (const e of entries)
        {
            if (e.name === '.git' || e.name === 'node_modules') continue;
            const r = rel ? `${rel}/${e.name}` : e.name;
            if (e.isDirectory()) walk(path.join(dir, e.name), r);
            else if (e.isFile()) out.push(r);
        }
    };
    walk(projectRoot, '');
    return out;
}

// The changed files: the diff against `base` (HEAD when none is named) plus the untracked ones; an unborn branch has
// everything new; null outside git. A base git cannot read leaves the untracked files alone, and `baseRead` says so.
export function changedFiles(projectRoot: string, base: string | null = null): ChangedFiles | null
{
    const untracked = gitList(projectRoot, ['ls-files', '-o', '--exclude-standard']);
    if (untracked === null) return null;
    const diff = gitList(projectRoot, ['diff', '--name-only', '--relative', base || 'HEAD']);
    if (diff) return { files: [...diff, ...untracked], baseRead: true };
    if (base) return { files: untracked, baseRead: false };
    return { files: gitList(projectRoot, ['ls-files', '-c', '-o', '--exclude-standard']) || [], baseRead: true };
}

// The listed paths that are files on disk, once each and in order.
export function fileRefs(projectRoot: string, rels: string[]): FileRef[]
{
    return [...new Set(rels)].sort().map((rel) => ({ rel: rel.split(path.sep).join('/'), abs: path.join(projectRoot, rel) }))
        .filter((f) => { try { return fs.statSync(f.abs).isFile(); } catch { return false; } });
}

// Each code or architecture entry's Scope: glob that reaches no file in the project, as { doc, id, glob }: the hook hands
// an entry over only where its Scope: reaches (the user's ruling of 2026-10-22), so a dead glob hides the entry from every
// edit. The file list is read once, and only when some entry names a glob.
export function deadScopesIn(projectRoot: string, docs: PresentDoc[]): DeadScope[]
{
    const wants = scopeWants(docs);
    return wants.length ? deadAmong(wants, allFiles(projectRoot)) : [];
}
export const deadScopes = (projectRoot: string, dir: string = prefsDir(projectRoot)) => deadScopesIn(projectRoot, codeDocsIn(dir));

// For each Scope part of the code and architecture docs, one file it reaches, or null for a dead one - a caller that keeps
// them checks they still exist instead of listing the tree again (docs-session-finish.mts, R081) - and the docs' key: their
// paths and times, which a changed Scope moves.
export function scopeWitnesses(projectRoot: string, dir: string = prefsDir(projectRoot)): { file: string; id: string; glob: string; witness: string | null }[]
{
    const wants = scopeWants(codeDocsIn(dir));
    const files = wants.length ? allFiles(projectRoot) : [];
    return wants.map((w) => ({ file: path.basename(w.doc.file), id: w.id, glob: w.part.glob, witness: files.find((f) => w.part.test(f)) || null }));
}
export const scopeDocsKey = (projectRoot: string, dir: string = prefsDir(projectRoot)): string => DOCS.filter(takesScope)
    .map((d) => { const abs = path.join(dir, d.file); try { return `${abs}@${fs.lstatSync(abs).mtimeMs}`; } catch { return `${abs}@-`; } }).join('|');

// Each code or architecture entry against the project's files, listed once and only when some entry names a glob.
export function reachIn(projectRoot: string, docs: PresentDoc[]): ReachRow[]
{
    let files: string[] | null = null;
    return reachRows(docs, () => (files ??= allFiles(projectRoot)));
}
// The entries whose Check: measures files their Scope: does not reach, as { doc, id, count, sample } - the update names
// each on every run, as lint notes it.
export const scopeMismatches = (projectRoot: string, dir: string = prefsDir(projectRoot)) => reachIn(projectRoot, codeDocsIn(dir))
    .filter((r) => r.outside.length).map((r) => ({ doc: r.doc, id: r.id, count: r.outside.length, sample: sampleOf(r.outside), files: plural(r.outside.length, 'file') }));

// `reach` - one line per entry (or the one `--id` names): what its Scope: takes, and what its Check: measures outside it.
export function reach(projectRoot: string, id: string | null = null): number
{
    const want = id ? String(id).toUpperCase() : null;
    const rows = reachIn(projectRoot, presentDocs(projectRoot)).filter((r) => !want || String(r.id).toUpperCase() === want);
    if (want && !rows.length) { console.error(`reach: ${want} is no code or architecture entry`); return 1; }
    for (const line of rows.flatMap(reachLines)) console.log(line);
    return 0;
}
