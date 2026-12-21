// The Cursor rule pass on disk: the one place that reads or writes `<project>/.cursor/rules`. It reads each file's state,
// asks `cursorRulePlan` for a verdict, applies it, and hands back the stamp's records. Nothing is written through a link,
// and a read that fails is never taken for an absent file.
import fs from 'node:fs';
import path from 'node:path';
import * as rulesSession from '../../../stack/hooks/rules-session-command.mts';
import { CURSOR_RULES_DIR, CURSOR_RULE_EXT, hasMarker } from '../../../stack/hooks/rules-session-read.mts';
import { realKey, realOf } from '../workspace-record.mts';
import { keptLine } from '../agent-folders/constants.mts';
import { ask, ownExcludes, syncExcludes } from './exclude.mts';
import { ABSENT_CODE, ACTION, C_LOCALE, FILE_KIND, FILE_PATH, FOLDER_CURSOR, FOLDER_RULES, GIT_ARGS, GIT_TIMEOUT_MS, GIT_TRACKED_ARGS, LOCAL_SCOPE, LOG, MODE, NOT_A_REPOSITORY, NOT_EMPTY_CODES, REMOVED_WHY, TEMP_SUFFIX, TOLD, UNTRACKED_STATUS, WHY_KEPT } from './constants.mts';
import { cursorRulePlan, isPlainName, isStackCopy, sha256 } from './plan.mts';
import { mdcText } from './text.mts';
import type { FileState, Look, Pass, RemoveInput, RemoveResult, Runtime, SyncInput, SyncResult } from './types.mts';

const errorCode = (err: unknown): string | undefined => (err instanceof Error && 'code' in err && typeof err.code === 'string' ? err.code : undefined);
const reasonOf = (err: unknown): string => (err instanceof Error ? err.message : String(err));

// Only ENOENT means nothing is there; any other failure is a path that cannot be judged.
function look(file: string): Look
{
    try { return { stats: fs.lstatSync(file) }; }
    catch (err) { return errorCode(err) === ABSENT_CODE ? { stats: null } : { error: reasonOf(err) }; }
}

function stateOf(file: string): FileState
{
    const seen = look(file);
    if ('error' in seen) return { kind: FILE_KIND.unreadable };
    if (seen.stats === null) return { kind: FILE_KIND.absent };
    if (seen.stats.isSymbolicLink()) return { kind: FILE_KIND.link };
    if (!seen.stats.isFile()) return { kind: FILE_KIND.other };
    try { return { kind: FILE_KIND.file, text: fs.readFileSync(file, 'utf8') }; }
    catch (err) { return { kind: errorCode(err) === ABSENT_CODE ? FILE_KIND.absent : FILE_KIND.unreadable }; }
}

function isInside(root: string, inner: string): boolean
{
    const relative = path.relative(root, inner);
    return relative !== '' && relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

// The folder's parent, as it is on disk, is the project root or inside it. A path that cannot be resolved is not.
function parentInsideProject(pass: Pass, folder: string): boolean
{
    try
    {
        const real = fs.realpathSync.native(path.dirname(folder));
        return real === pass.realRoot || isInside(pass.realRoot, real);
    }
    catch { return false; }
}

// A real path that cannot be resolved is not inside.
function rulesInsideProject({ realRoot, rulesAt }: { realRoot: string; rulesAt: string }): boolean
{
    try { return isInside(realRoot, fs.realpathSync.native(rulesAt)); }
    catch { return false; }
}

const recordOf = (source: Record<string, string>): Record<string, string> =>
{
    const copy = Object.create(null) as Record<string, string>;
    for (const [name, hash] of Object.entries(source)) copy[name] = hash;
    return copy;
};

// A git lookup that throws counts as tracked, so the file is left as it is.
function isTracked(probe: (rel: string) => boolean, rel: string): boolean
{
    try { return probe(rel); }
    catch { return true; }
}

// true when the entry is new: it is added and its line is logged.
function tellOnce(told: string[], entry: string, line: string, log: (line: string) => void): boolean
{
    if (told.includes(entry)) return false;
    told.push(entry);
    log(line);
    return true;
}

const forget = (told: string[], entry: string): void =>
{
    const at = told.indexOf(entry);
    if (at !== -1) told.splice(at, 1);
};

// The folders `.cursor` and `.cursor/rules`, made when missing. null: they are there and inside the project.
function makeFolders(pass: Pass): string | null
{
    if (pass.folders !== undefined) return pass.folders;
    try
    {
        for (const [key, at, entry] of [['cursor', pass.cursorAt, FOLDER_CURSOR], ['rules', pass.rulesAt, FOLDER_RULES]] as const)
        {
            if (pass.have[key]) continue;
            if (!parentInsideProject(pass, at))
            {
                pass.input.log(LOG.outside(entry));
                return (pass.folders = '');
            }
            fs.mkdirSync(at);
            pass.have[key] = true;
            if (!pass.out.created.includes(entry)) pass.out.created.push(entry);
        }
    }
    catch (err) { return (pass.folders = reasonOf(err)); }
    if (rulesInsideProject(pass)) return (pass.folders = null);
    pass.input.log(LOG.outside(FOLDER_RULES));
    return (pass.folders = '');
}

// Writes `text` to a temp file beside `target` and renames it over, so a killed run leaves no half file at the target.
function writeAtomically(target: string, text: string): void
{
    const temp = path.join(path.dirname(target), `.${path.basename(target)}${TEMP_SUFFIX}`);
    try
    {
        const leftover = look(temp);
        if ('stats' in leftover && leftover.stats?.isFile()) fs.unlinkSync(temp);
        fs.writeFileSync(temp, text, { flag: 'wx' });
        fs.renameSync(temp, target);
    }
    catch (err)
    {
        const left = look(temp);
        if ('stats' in left && left.stats?.isFile()) { try { fs.unlinkSync(temp); } catch { /* the original failure is the one reported */ } }
        throw err;
    }
}

function whyKept(state: FileState): string
{
    if (state.kind === FILE_KIND.link) return WHY_KEPT.link;
    if (state.kind !== FILE_KIND.file) return WHY_KEPT.other;
    return hasMarker(state.text) ? WHY_KEPT.edited : WHY_KEPT.unmarked;
}

function removeFile(pass: Pass, name: string, target: string, why: string): boolean
{
    try { fs.unlinkSync(target); }
    catch (err) { pass.input.log(LOG.removeFailed(name, reasonOf(err))); return false; }
    pass.input.log(LOG.removed(name, why));
    pass.out.removed.push(name);
    delete pass.out.record[name];
    pass.out.changed = true;
    return true;
}

function writeFile(pass: Pass, name: string, target: string, text: string, fresh: boolean): void
{
    const { out, input } = pass;
    const folderError = fresh ? makeFolders(pass) : null;
    try
    {
        if (folderError !== null) throw new Error(folderError);
        writeAtomically(target, text);
    }
    catch (err)
    {
        if (fresh)
        {
            if (folderError !== '') input.log(LOG.writeFailed(name, reasonOf(err)));
            return;
        }
        input.log(LOG.rewriteFailed(name, reasonOf(err)));
        removeFile(pass, name, target, REMOVED_WHY.rewriteFailed);
        return;
    }
    out.record[name] = sha256(text);
    out.changed = true;
    (fresh ? out.written : out.updated).push(name);
    input.log(fresh ? LOG.written(name) : LOG.updated(name));
}

// Asks the plan about one name and applies its verdict.
function applyName(pass: Pass, name: string, file: string | undefined): void
{
    const { input, out } = pass;
    let want: string | null | undefined;
    if (file !== undefined)
    {
        try { want = mdcText(fs.readFileSync(file, 'utf8'), name); }
        catch
        {
            input.log(LOG.storeUnread(name));
            return;
        }
    }
    const target = path.join(pass.rulesAt, `${name}${CURSOR_RULE_EXT}`);
    const state = stateOf(target);
    const recorded = Object.hasOwn(out.record, name) ? out.record[name] : undefined;
    const verdict = cursorRulePlan({ mode: input.mode, state, held: file !== undefined, want, tracked: isTracked(input.tracked, FILE_PATH(name)), recorded });
    const toldEntry = TOLD.kept(name);
    if (verdict.action === ACTION.tell)
    {
        if (tellOnce(out.told, toldEntry, LOG.kept(name, whyKept(state)), input.log)) out.kept.push(name);
        if (verdict.dropRecord) delete out.record[name];
        return;
    }
    if (state.kind === FILE_KIND.absent || (state.kind === FILE_KIND.file && isStackCopy(state.text, recorded, want))) forget(out.told, toldEntry);
    if (verdict.action === ACTION.write) writeFile(pass, name, target, verdict.text, verdict.fresh);
    else if (verdict.action === ACTION.remove) removeFile(pass, name, target, verdict.why);
    else if (verdict.action === ACTION.drop) delete out.record[name];
    else if (verdict.action === ACTION.unread) input.log(LOG.unread(name));
    else if (verdict.action === ACTION.claim && state.kind === FILE_KIND.file)
    {
        out.record[name] = sha256(state.text);
        out.changed = true;
    }
}

// One folder the stamp says the stack made: removed when empty, and its entry leaves `created` once it is gone (or was never
// there). A link, a file or a path that cannot be looked at is skipped. `guard` refuses a path the caller may not touch.
// 'full': it still holds files, left without a word. 'failed': another error, named.
type FolderOutcome = 'gone' | 'skipped' | 'full' | 'failed';
function removeMadeFolder(o: { entry: string; at: string; created: string[]; log: (line: string) => void; guard?: ((at: string) => boolean) | undefined }): FolderOutcome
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

// Removes `.cursor/rules` then `.cursor` where the stamp says the stack made them and they are empty. Where Cursor is not picked
// and the first agent-folder pass left `.cursor` to this one (the record was not empty), a `.cursor` that still holds files says so.
function removeMadeFolders(pass: Pass): void
{
    const { out, input } = pass;
    for (const [entry, at] of [[FOLDER_RULES, pass.rulesAt], [FOLDER_CURSOR, pass.cursorAt]] as const)
    {
        const outcome = removeMadeFolder({ entry, at, created: out.created, log: input.log });
        if (entry !== FOLDER_CURSOR || outcome === 'skipped') continue;
        if (outcome === 'full' && input.mode === MODE.unpicked && Object.keys(input.record).length > 0) tellOnce(out.told, TOLD.dir, `  ${keptLine(entry)}`, input.log);
        else forget(out.told, TOLD.dir);
    }
}

// The folders on the way: ok, a link (told once, nothing changes), or unusable (one line, nothing changes).
function checkFolders(pass: Pass): boolean
{
    const { input, out } = pass;
    for (const [key, at, entry] of [['cursor', pass.cursorAt, FOLDER_CURSOR], ['rules', pass.rulesAt, FOLDER_RULES]] as const)
    {
        const seen = look(at);
        if ('error' in seen) { input.log(LOG.badFolder(entry, seen.error)); return false; }
        if (seen.stats === null) break;
        if (seen.stats.isSymbolicLink()) { tellOnce(out.told, TOLD.link, LOG.link(entry), input.log); return false; }
        if (!seen.stats.isDirectory()) { input.log(LOG.badFolder(entry, WHY_KEPT.other)); return false; }
        pass.have[key] = true;
    }
    forget(out.told, TOLD.link);
    return true;
}

export function syncCursorRules(input: SyncInput): SyncResult
{
    const out: SyncResult = { record: recordOf(input.record), told: [...input.told], created: [...input.created], written: [], updated: [], removed: [], kept: [], changed: false };
    const { rules, log } = input;
    if (rules === null) { log(LOG.noRules); return out; }
    let realRoot: string;
    try { realRoot = fs.realpathSync.native(input.projectRoot); }
    catch { log(LOG.noRoot); return out; }
    const cursorAt = path.join(realRoot, CURSOR_RULES_DIR[0]);
    const rulesAt = path.join(cursorAt, CURSOR_RULES_DIR[1]);
    const pass: Pass = { input, out, realRoot, cursorAt, rulesAt, have: { cursor: false, rules: false }, folders: undefined };
    if (!checkFolders(pass)) return out;
    if (pass.have.rules)
    {
        pass.folders = rulesInsideProject(pass) ? null : '';
        if (pass.folders === '') { log(LOG.outside(FOLDER_RULES)); return out; }
    }
    const held = new Map<string, string>();
    for (const rule of rules) if (!held.has(rule.name)) held.set(rule.name, rule.file);
    for (const name of new Set([...held.keys(), ...Object.keys(out.record)]))
    {
        if (!isPlainName(name)) { log(LOG.badName(name)); continue; }
        applyName(pass, name, held.get(name));
    }
    removeMadeFolders(pass);
    return out;
}

// The folders a removal may go into: 'ok', 'absent' (nothing there) or 'no' (a link, a file, an unreadable path or a real path outside
// the project - one line says which, and nothing is removed through it).
function removalFolders(realRoot: string, cursorAt: string, rulesAt: string, log: (line: string) => void): 'ok' | 'absent' | 'no'
{
    for (const [entry, at] of [[FOLDER_CURSOR, cursorAt], [FOLDER_RULES, rulesAt]] as const)
    {
        const seen = look(at);
        if ('error' in seen) { log(LOG.keptFolder(entry, WHY_KEPT.folderUnread)); return 'no'; }
        if (seen.stats === null) return 'absent';
        if (seen.stats.isSymbolicLink()) { log(LOG.keptFolder(entry, WHY_KEPT.folderLink)); return 'no'; }
        if (!seen.stats.isDirectory()) { log(LOG.keptFolder(entry, WHY_KEPT.folderOther)); return 'no'; }
    }
    if (rulesInsideProject({ realRoot, rulesAt })) return 'ok';
    log(LOG.keptFolder(FOLDER_RULES, WHY_KEPT.folderOutside));
    return 'no';
}

// One recorded name through the `uninstall` column: the stack's copy goes (past the guard), anything else is named or left.
function removeRecorded(o: RemoveInput, rulesAt: string, out: RemoveResult): void
{
    const names = Object.keys(o.record);
    const probe = names.length ? cursorTracked(o.projectRoot, o.rt, o.scope) : () => false;
    for (const name of names)
    {
        if (!isPlainName(name)) { o.log(LOG.badName(name)); continue; }
        const target = path.join(rulesAt, `${name}${CURSOR_RULE_EXT}`);
        const state = stateOf(target);
        const verdict = cursorRulePlan({ mode: MODE.uninstall, state, held: false, want: undefined, tracked: isTracked(probe, FILE_PATH(name)), recorded: o.record[name] });
        if (verdict.action === ACTION.tell) o.log(LOG.keptAt(name, whyKept(state)));
        else if (verdict.action === ACTION.unread) o.log(LOG.unread(name));
        else if (verdict.action !== ACTION.remove) continue;
        else if (o.guard !== undefined && !o.guard(target)) o.log(LOG.keptOutside(FILE_PATH(name)));
        else if (unlinkCopy(target, name, o.log)) { o.log(LOG.removed(name, verdict.why)); out.removed.push(name); }
        else out.failed = true;
    }
}

function unlinkCopy(target: string, name: string, log: (line: string) => void): boolean
{
    try { fs.unlinkSync(target); }
    catch (err) { log(LOG.removeFailed(name, reasonOf(err))); return false; }
    return true;
}

// A marked regular file the record does not name stays, and is said once: uninstall removes only what the stamp records.
function nameUnrecorded(o: RemoveInput, rulesAt: string): void
{
    let listed: string[] = [];
    try { listed = fs.readdirSync(rulesAt).sort(); }
    catch { listed = []; }
    for (const file of listed)
    {
        const name = file.endsWith(CURSOR_RULE_EXT) ? file.slice(0, -CURSOR_RULE_EXT.length) : '';
        if (!isPlainName(name) || Object.hasOwn(o.record, name)) continue;
        const state = stateOf(path.join(rulesAt, file));
        if (state.kind === FILE_KIND.file && hasMarker(state.text)) o.log(LOG.keptAt(name, WHY_KEPT.unrecorded));
    }
}

// Removes the stack's recorded copies (the `uninstall` column), names a marked copy the stamp does not record, and takes `.cursor/rules` where
// the stack made it and it is empty. `.cursor` is the caller's (`removeAgentFolders`). Nothing is removed through a link or past `guard`.
export function removeCursorRules(o: RemoveInput): RemoveResult
{
    const out: RemoveResult = { created: [...o.created], removed: [], failed: false };
    let realRoot: string;
    try { realRoot = fs.realpathSync.native(o.projectRoot); }
    catch { o.log(LOG.noRoot); return out; }
    const cursorAt = path.join(realRoot, CURSOR_RULES_DIR[0]);
    const rulesAt = path.join(cursorAt, CURSOR_RULES_DIR[1]);
    const folders = removalFolders(realRoot, cursorAt, rulesAt, o.log);
    if (folders === 'no') return out;
    if (folders === 'ok')
    {
        removeRecorded(o, rulesAt, out);
        nameUnrecorded(o, rulesAt);
    }
    if (removeMadeFolder({ entry: FOLDER_RULES, at: rulesAt, created: out.created, log: o.log, guard: o.guard }) === 'failed') out.failed = true;
    if (o.excludes && o.scope === LOCAL_SCOPE)
    {
        // A copy that is still a regular file keeps its pair; a path that could not be looked at leaves every pair as it is.
        const own = ownExcludes({ projectRoot: o.projectRoot, rt: o.rt }) ?? [];
        const present = own.length ? regularCopies(o.projectRoot, own) : null;
        if (present !== null) syncExcludes({ projectRoot: o.projectRoot, rt: o.rt, want: present.filter((name) => !out.removed.includes(name)), log: o.log });
    }
    return out;
}

// The rules this project holds, as the Cursor session start reads them (the project's own store and its workspace members').
// null: they could not be read, or the walk found another project or no store - the pass then changes nothing.
export function heldRules(projectRoot: string, env: NodeJS.ProcessEnv): SyncInput['rules']
{
    try
    {
        const real = realOf(projectRoot);
        const set = rulesSession.rulesFor(real, env, { host: 'cursor', prelude: { checkoutsOf: () => [real], INSTALL_RECORDS: [] } });
        if (!set.project || realKey(set.project) !== realKey(real) || !set.hasStore) return null;
        return [...set.always, ...set.scoped].map(({ name, file }) => ({ name, file }));
    }
    catch { return null; }
}

// Whether git tracks the file at `rel`, at local scope in a repository. Not local, or git says the folder is no repository or no work tree:
// nothing is tracked, since nothing is excluded there. Any other outcome of either git call (no answer, a timeout, a failure for another
// reason such as an ownership refusal, a status other than 0 or 1) counts as tracked, so the file is left alone and its record dropped.
export function cursorTracked(projectRoot: string, rt: Runtime, scope: string): (rel: string) => boolean
{
    if (scope !== LOCAL_SCOPE) return () => false;
    const inside = ask(rt, projectRoot, GIT_ARGS.inside, { timeout: GIT_TIMEOUT_MS, stderr: true, env: { ...process.env, ...C_LOCALE } });
    if (!inside.ok) return inside.answered && NOT_A_REPOSITORY.test(inside.stderr) ? () => false : () => true;
    if (inside.out.trim() !== 'true') return () => false;
    return (rel) =>
    {
        const probe = ask(rt, projectRoot, GIT_TRACKED_ARGS(rel), { timeout: GIT_TIMEOUT_MS });
        return probe.ok || probe.status !== UNTRACKED_STATUS;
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
