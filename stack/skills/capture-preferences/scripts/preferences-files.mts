// preferences-files.mts - the project's files as a Scope: or a Check: reaches them: git lists, the changed files, dead scopes and the `reach` report.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import type { FileRef, PresentDoc, ReachRow, ScopePart } from './preferences-types.mts';
import { DOCS } from './preferences-constants.mts';
import { globRe, parseCheck, parseSections, scopeOf } from './preferences-parse.mts';
import { codeDocsIn, prefsDir, presentDocs } from './preferences-docs.mts';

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
// everything new; null outside git.
export function changedFiles(projectRoot: string, base: string | null = null): string[] | null
{
    const untracked = gitList(projectRoot, ['ls-files', '-o', '--exclude-standard']);
    if (untracked === null) return null;
    const diff = gitList(projectRoot, ['diff', '--name-only', '--relative', base || 'HEAD']);
    if (diff) return [...diff, ...untracked];
    return base ? untracked : gitList(projectRoot, ['ls-files', '-c', '-o', '--exclude-standard']) || [];
}

export function fileList(projectRoot: string, mode: string, base: string | null = null): FileRef[]
{
    const changed = mode === 'all' ? null : changedFiles(projectRoot, base);
    const rels = [...new Set(mode === 'all' ? allFiles(projectRoot) : changed || [])].sort();
    return rels.map((rel) => ({ rel: rel.split(path.sep).join('/'), abs: path.join(projectRoot, rel) }))
        .filter((f) => { try { return fs.statSync(f.abs).isFile(); } catch { return false; } });
}

// Each code or architecture entry's Scope: glob that reaches no file in the project, as { doc, id, glob }: the hook hands
// an entry over only where its Scope: reaches (the user's ruling of 2026-10-22), so a dead glob hides the entry from every
// edit. The file list is read once, and only when some entry names a glob.
export function deadScopesIn(projectRoot: string, docs: PresentDoc[]): { doc: PresentDoc; id: string; glob: string }[]
{
    const wanted: { doc: PresentDoc; id: string; part: ScopePart }[] = [];
    for (const d of docs.filter((x) => x.area === 'code' || x.area === 'architecture'))
        for (const s of parseSections(d.text))
            for (const part of scopeOf(s.fields.Scope)) wanted.push({ doc: d, id: s.id || s.heading, part });
    if (!wanted.length) return [];
    const files = allFiles(projectRoot);
    return wanted.filter((w) => !files.some((f) => w.part.test(f))).map((w) => ({ doc: w.doc, id: w.id, glob: w.part.glob }));
}
export const deadScopes = (projectRoot: string, dir: string = prefsDir(projectRoot)) => deadScopesIn(projectRoot, codeDocsIn(dir));
// For each Scope part of the code and architecture docs, one file it reaches, or null for a dead one - a caller that keeps
// them checks they still exist instead of listing the tree again (docs-session.js's Stop, R081) - and the docs' key: their
// paths and times, which a changed Scope moves.
export function scopeWitnesses(projectRoot: string, dir: string = prefsDir(projectRoot)): { file: string; id: string; glob: string; witness: string | null }[]
{
    const docs = codeDocsIn(dir);
    const wanted: { doc: PresentDoc; id: string; part: ScopePart }[] = [];
    for (const d of docs)
        for (const s of parseSections(d.text))
            for (const part of scopeOf(s.fields.Scope)) wanted.push({ doc: d, id: s.id || s.heading, part });
    const files = wanted.length ? allFiles(projectRoot) : [];
    return wanted.map((w) => ({ file: path.basename(w.doc.file), id: w.id, glob: w.part.glob, witness: files.find((f) => w.part.test(f)) || null }));
}
export const scopeDocsKey = (projectRoot: string, dir: string = prefsDir(projectRoot)): string => DOCS.filter((d) => d.area === 'code' || d.area === 'architecture')
    .map((d) => { const abs = path.join(dir, d.file); try { return `${abs}@${fs.lstatSync(abs).mtimeMs}`; } catch { return `${abs}@-`; } }).join('|');

// What each code or architecture entry's Scope: takes (null for a plain area or none: every edit), and the files its
// Check: measures outside it. A Scope: aimed at the wrong existing folder hides its entry from the edits meant, and no
// script can know the folder meant, so `reach` shows what each pattern takes and lint names the one mismatch a script can
// see (the user's ruling of 2026-10-22). The file list is read once, and only when some entry names a glob.
export function reachIn(projectRoot: string, docs: PresentDoc[]): ReachRow[]
{
    let files: string[] | null = null;
    const list = (): string[] => files || (files = allFiles(projectRoot));
    const out: ReachRow[] = [];
    for (const d of docs.filter((x) => x.area === 'code' || x.area === 'architecture'))
        for (const s of parseSections(d.text))
        {
            const parts = scopeOf(s.fields.Scope);
            const check = parseCheck(s.fields.Check);
            const scoped = (f: string): boolean => parts.some((p) => p.test(f));
            let outside: string[] = [];
            if (parts.length && check)
            {
                const include = check.include.map(globRe);
                const exclude = check.exclude.map(globRe);
                outside = list().filter((f) => include.some((g) => g.test(f)) && !exclude.some((g) => g.test(f)) && !scoped(f));
            }
            out.push({ doc: d, id: s.id || s.heading, scope: String(s.fields.Scope || '').replace(/`/g, '').trim(), reached: parts.length ? list().filter(scoped) : null, outside });
        }
    return out;
}
export const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;
export const sampleOf = (files: string[], n = 3): string => { const s = [...files].sort(); return s.slice(0, n).join(', ') + (s.length > n ? `, and ${s.length - n} more` : ''); };
// The entries whose Check: measures files their Scope: does not reach, as { doc, id, count, sample } - the update names
// each on every run, as lint notes it.
export const scopeMismatches = (projectRoot: string, dir: string = prefsDir(projectRoot)) => reachIn(projectRoot, codeDocsIn(dir))
    .filter((r) => r.outside.length).map((r) => ({ doc: r.doc, id: r.id, count: r.outside.length, sample: sampleOf(r.outside), files: plural(r.outside.length, 'file') }));
// The three commonest file types a Scope: takes - a wrong folder shows as the wrong language.
export function tallyOf(files: string[]): string
{
    const counts = new Map<string, number>();
    for (const f of files) { const ext = path.posix.extname(f) || '(no extension)'; counts.set(ext, (counts.get(ext) || 0) + 1); }
    return [...counts].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, 3).map(([ext, k]) => `${ext} ${k}`).join(', ');
}

// `reach` - one line per entry (or the one `--id` names): what its Scope: takes, and what its Check: measures outside it.
export function reach(projectRoot: string, id: string | null = null): number
{
    const want = id ? String(id).toUpperCase() : null;
    const rows = reachIn(projectRoot, presentDocs(projectRoot)).filter((r) => !want || String(r.id).toUpperCase() === want);
    if (want && !rows.length) { console.error(`reach: ${want} is no code or architecture entry`); return 1; }
    for (const r of rows)
    {
        const what = r.reached === null ? `every edit (${r.scope ? 'a plain area' : 'no Scope:'})`
            : !r.reached.length ? `no file yet - no edit is handed ${r.id} until one exists`
            : `${plural(r.reached.length, 'file')} (${tallyOf(r.reached)}): ${sampleOf(r.reached)}`;
        console.log(`reach: ${r.id} Scope: ${r.scope || '(none)'} -> ${what}`);
        if (r.outside.length) console.log(`reach: ${r.id} Check: reaches ${plural(r.outside.length, 'file')} its Scope: does not: ${sampleOf(r.outside)}`);
    }
    return 0;
}
