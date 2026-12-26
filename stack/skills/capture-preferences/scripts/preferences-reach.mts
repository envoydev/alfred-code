// preferences-reach.mts - what the Scope: and Check: globs of the code and architecture entries take of a file list. Nothing here touches the file system.
import path from 'node:path';
import type { DeadScope, PresentDoc, ReachRow, ScopeWant } from './preferences-types.mts';
import { measures, parseCheck, parseSections, scopeOf, takesScope } from './preferences-parse.mts';

// Every Scope: glob the docs' entries name.
export const scopeWants = (docs: PresentDoc[]): ScopeWant[] => docs.filter(takesScope)
    .flatMap((doc) => parseSections(doc.text).flatMap((s) => scopeOf(s.fields.Scope).map((part): ScopeWant => ({ doc, id: s.id || s.heading, part }))));

export const deadAmong = (wants: ScopeWant[], files: string[]): DeadScope[] => wants.filter((w) => !files.some((f) => w.part.test(f)))
    .map((w) => ({ doc: w.doc, id: w.id, glob: w.part.glob }));

// What each code or architecture entry's Scope: takes (null for a plain area or none: every edit), and the files its
// Check: measures outside it. A Scope: aimed at the wrong existing folder hides its entry from the edits meant, and no
// script can know the folder meant, so `reach` shows what each pattern takes and lint names the one mismatch a script can
// see (the user's ruling of 2026-10-22). `list` gives the project's files, asked only when some entry names a glob.
export function reachRows(docs: PresentDoc[], list: () => string[]): ReachRow[]
{
    return docs.filter(takesScope).flatMap((doc) => parseSections(doc.text).map((s): ReachRow =>
    {
        const parts = scopeOf(s.fields.Scope);
        const check = parseCheck(s.fields.Check);
        const scoped = (file: string): boolean => parts.some((p) => p.test(file));
        const measured = check ? measures(check) : null;
        return {
            doc, id: s.id || s.heading, scope: String(s.fields.Scope || '').replace(/`/g, '').trim(),
            reached: parts.length ? list().filter(scoped) : null,
            outside: parts.length && measured ? list().filter((file) => measured(file) && !scoped(file)) : [],
        };
    }));
}

export const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;
export const sampleOf = (files: string[], n = 3): string => { const s = [...files].sort(); return s.slice(0, n).join(', ') + (s.length > n ? `, and ${s.length - n} more` : ''); };
// The three commonest file types a Scope: takes - a wrong folder shows as the wrong language.
function tallyOf(files: string[]): string
{
    const counts = new Map<string, number>();
    for (const f of files) { const ext = path.posix.extname(f) || '(no extension)'; counts.set(ext, (counts.get(ext) || 0) + 1); }
    return [...counts].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, 3).map(([ext, k]) => `${ext} ${k}`).join(', ');
}

// The `reach` lines of one entry: what its Scope: takes, and what its Check: measures outside it.
export function reachLines(row: ReachRow): string[]
{
    const what = row.reached === null ? `every edit (${row.scope ? 'a plain area' : 'no Scope:'})`
        : !row.reached.length ? `no file yet - no edit is handed ${row.id} until one exists`
            : `${plural(row.reached.length, 'file')} (${tallyOf(row.reached)}): ${sampleOf(row.reached)}`;
    return [`reach: ${row.id} Scope: ${row.scope || '(none)'} -> ${what}`,
        ...(row.outside.length ? [`reach: ${row.id} Check: reaches ${plural(row.outside.length, 'file')} its Scope: does not: ${sampleOf(row.outside)}`] : [])];
}
