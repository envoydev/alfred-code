// The disk and git reads the Cursor rule pass (effects.mts) and its removal (remove.mts) share. A path that cannot be looked at is
// never taken for an absent one, and a git answer that is not a clear 'no' counts as tracked.
import fs from 'node:fs';
import path from 'node:path';
import { CURSOR_RULES_DIR, CURSOR_RULE_EXT, hasMarker } from '../../../stack/hooks/rules-session-read.mts';
import { FOLDER, IGNORE_FILE } from '../agent-folders/constants.mts';
import { isStackTextIn } from '../agent-folders/plan.mts';
import { ask } from './exclude.mts';
import { ABSENT_CODE, C_LOCALE, FILE_KIND, GIT_ARGS, GIT_TIMEOUT_MS, GIT_TRACKED_ARGS, LOCAL_SCOPE, LOG, NOT_A_REPOSITORY, NOT_EMPTY_CODES, UNTRACKED_STATUS, WHY_KEPT } from './constants.mts';
import { isPlainName } from './plan.mts';
import type { FileState, Look, Runtime } from './types.mts';

export const errorCode = (err: unknown): string | undefined => (err instanceof Error && 'code' in err && typeof err.code === 'string' ? err.code : undefined);
export const reasonOf = (err: unknown): string => (err instanceof Error ? err.message : String(err));

// Only ENOENT means nothing is there; any other failure is a path that cannot be judged.
export function look(file: string): Look
{
    try { return { stats: fs.lstatSync(file) }; }
    catch (err) { return errorCode(err) === ABSENT_CODE ? { stats: null } : { error: reasonOf(err) }; }
}

export function stateOf(file: string): FileState
{
    const seen = look(file);
    if ('error' in seen) return { kind: FILE_KIND.unreadable };
    if (seen.stats === null) return { kind: FILE_KIND.absent };
    if (seen.stats.isSymbolicLink()) return { kind: FILE_KIND.link };
    if (!seen.stats.isFile()) return { kind: FILE_KIND.other };
    try { return { kind: FILE_KIND.file, text: fs.readFileSync(file, 'utf8') }; }
    catch (err) { return { kind: errorCode(err) === ABSENT_CODE ? FILE_KIND.absent : FILE_KIND.unreadable }; }
}

export function isInside(root: string, inner: string): boolean
{
    const relative = path.relative(root, inner);
    return relative !== '' && relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

// A real path that cannot be resolved is not inside.
export function rulesInsideProject({ realRoot, rulesAt }: { realRoot: string; rulesAt: string }): boolean
{
    try { return isInside(realRoot, fs.realpathSync.native(rulesAt)); }
    catch { return false; }
}

// A git lookup that throws counts as tracked, so the file is left as it is.
export function isTracked(probe: (rel: string) => boolean, rel: string): boolean
{
    try { return probe(rel); }
    catch { return true; }
}

// The probe's answer for one path; a probe that throws is 'failed'.
export function answerOf(probe: (rel: string) => TrackedAnswer, rel: string): TrackedAnswer
{
    try { return probe(rel); }
    catch { return 'failed'; }
}

export const forget =(told: string[], entry: string): void =>
{
    const at = told.indexOf(entry);
    if (at !== -1) told.splice(at, 1);
};

// The one unlink of a rule copy: a failure is named and answers false.
export function unlinkFile(target: string, name: string, log: (line: string) => void): boolean
{
    try { fs.unlinkSync(target); }
    catch (err) { log(LOG.removeFailed(name, reasonOf(err))); return false; }
    return true;
}

export function whyKept(state: FileState): string
{
    if (state.kind === FILE_KIND.link) return WHY_KEPT.link;
    if (state.kind !== FILE_KIND.file) return WHY_KEPT.other;
    return hasMarker(state.text) ? WHY_KEPT.edited : WHY_KEPT.unmarked;
}

// One folder the stamp says the stack made: removed when empty, and its entry leaves `created` once it is gone (or was never
// there). A link, a file or a path that cannot be looked at is skipped. `guard` refuses a path the caller may not touch.
// 'full': it still holds files, left without a word. 'failed': another error, named.
export type FolderOutcome = 'gone' | 'skipped' | 'full' | 'failed';
export function removeMadeFolder(o: { entry: string; at: string; created: string[]; log: (line: string) => void; guard?: ((at: string) => boolean) | undefined }): FolderOutcome
{
    if (!o.created.includes(o.entry)) return 'skipped';
    const seen = look(o.at);
    if ('error' in seen || (seen.stats !== null && !seen.stats.isDirectory())) return 'skipped';
    if (seen.stats !== null && o.guard !== undefined && !o.guard(o.at))
    {
        o.log(LOG.keptOutside(o.entry));
        return 'skipped';
    }
    try
    {
        if (seen.stats !== null) fs.rmdirSync(o.at);
        forget(o.created, o.entry);
        return 'gone';
    }
    catch (err)
    {
        if (NOT_EMPTY_CODES.includes(errorCode(err) ?? '')) return 'full';
        o.log(LOG.folderKept(o.entry, reasonOf(err)));
        return 'failed';
    }
}

// True when the folder holds an entry that is not the stack's own `.gitignore` (byte for byte its text). A folder that cannot be listed
// says nothing is there, so no line claims files of the user's that were not seen.
export function holdsOthersFiles(folder: string): boolean
{
    let entries: string[];
    try { entries = fs.readdirSync(folder); }
    catch { return false; }
    return entries.some((name) =>
    {
        if (name !== IGNORE_FILE) return true;
        const state = stateOf(path.join(folder, name));
        return state.kind !== FILE_KIND.file || !isStackTextIn(FOLDER.cursor, state.text);
    });
}

// Whether git tracks the file at `rel`, at local scope in a repository. Not local, or git says the folder is no repository or no work tree:
// nothing is tracked, since nothing is excluded there. Any other outcome of either git call (no answer, a timeout, a failure for another
// reason such as an ownership refusal, a status other than 0 or 1) counts as tracked, so the file is left alone and its record dropped.
// `anyScope`: the removal columns ask at every scope, so a copy the team committed is never deleted from one developer's tree.
export function cursorTracked(projectRoot: string, rt: Runtime, scope: string, anyScope = false): (rel: string) => boolean
{
    const answer = trackedAnswer(projectRoot, rt, scope, anyScope);
    return (rel) => answer(rel) !== 'no';
}

// The same probe with its three answers kept apart: 'yes' (git tracks it), 'no' (git says it does not, or there is no repository) and
// 'failed' (git did not answer clearly). Both 'yes' and 'failed' leave the file alone; only 'failed' is a problem to name.
export type TrackedAnswer = 'yes' | 'no' | 'failed';
export function trackedAnswer(projectRoot: string, rt: Runtime, scope: string, anyScope = false): (rel: string) => TrackedAnswer
{
    if (scope !== LOCAL_SCOPE && !anyScope) return () => 'no';
    const inside = ask(rt, projectRoot, GIT_ARGS.inside, { timeout: GIT_TIMEOUT_MS, stderr: true, env: { ...process.env, ...C_LOCALE } });
    if (!inside.ok) return inside.answered && NOT_A_REPOSITORY.test(inside.stderr) ? () => 'no' : () => 'failed';
    if (inside.out.trim() !== 'true') return () => 'no';
    return (rel) =>
    {
        const probe = ask(rt, projectRoot, GIT_TRACKED_ARGS(rel), { timeout: GIT_TIMEOUT_MS });
        if (probe.ok) return 'yes';
        return probe.status === UNTRACKED_STATUS ? 'no' : 'failed';
    };
}

// The names whose `.mdc` is a regular file now, with no link on the way: the files an exclude line is for. [] where the folders are
// absent or a link, so there is no such file. null where a path could not be looked at (not 'absent'): nothing is known, so the
// caller leaves the exclude lines as they are.
export function regularCopies(projectRoot: string, names: readonly string[]): string[] | null
{
    let realRoot: string;
    try { realRoot = fs.realpathSync.native(projectRoot); }
    catch { return null; }
    const cursorAt = path.join(realRoot, CURSOR_RULES_DIR[0]);
    const rulesAt = path.join(cursorAt, CURSOR_RULES_DIR[1]);
    for (const folder of [cursorAt, rulesAt])
    {
        const seen = look(folder);
        if ('error' in seen) return null;
        if (seen.stats === null || !seen.stats.isDirectory()) return [];
    }
    const found: string[] = [];
    for (const name of names)
    {
        if (!isPlainName(name)) continue;
        const seen = look(path.join(rulesAt, `${name}${CURSOR_RULE_EXT}`));
        if ('error' in seen) return null;
        if (seen.stats !== null && seen.stats.isFile()) found.push(name);
    }
    return found;
}
