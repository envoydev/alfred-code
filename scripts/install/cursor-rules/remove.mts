// The Cursor rule files' removal at uninstall and remove-nested: the stack's recorded copies go (the `uninstall` column of the plan),
// a marked copy the stamp does not record is named and stays, and `.cursor/rules` goes where the stack made it and it is empty.
// Nothing is removed through a link or past the caller's guard, and a path that cannot be looked at is never read as absent.
import fs from 'node:fs';
import path from 'node:path';
import { CURSOR_RULES_DIR, CURSOR_RULE_EXT } from '../../../stack/hooks/rules-session-constants.mts';
import { hasMarker } from '../../../stack/hooks/rules-session-read.mts';
import { ownExcludes, syncExcludes } from './exclude.mts';
import { ACTION, FILE_KIND, FILE_PATH, FOLDER_CURSOR, FOLDER_RULES, LOG, MODE, WHY_KEPT } from './constants.mts';
import { answerOf, look, regularCopies, removeMadeFolder, rulesInsideProject, stateOf, trackedAnswer, unlinkFile } from './disk.mts';
import { cursorRulePlan, isPlainName } from './plan.mts';
import type { RemoveInput, RemoveResult } from './types.mts';

// The folders a removal may go into: 'ok', 'absent' (nothing there), 'unread' (a path could not be looked at: the run failed to judge it)
// or 'no' (a link, a file or a real path outside the project). One line says which, and nothing is removed through it.
type Folders = 'ok' | 'absent' | 'unread' | 'no';
// `quiet`: the stack holds nothing here (no record, no `.cursor/rules` it made), so a folder of the user's is passed over unsaid.
function removalFolders(realRoot: string, cursorAt: string, rulesAt: string, log: (line: string) => void, quiet: boolean): Folders
{
    for (const [entry, at] of [[FOLDER_CURSOR, cursorAt], [FOLDER_RULES, rulesAt]] as const)
    {
        const seen = look(at);
        if ('error' in seen) { if (quiet) return 'no'; log(LOG.keptFolder(entry, WHY_KEPT.folderUnread)); return 'unread'; }
        if (seen.stats === null) return 'absent';
        if (seen.stats.isSymbolicLink()) { if (!quiet) log(LOG.keptFolder(entry, WHY_KEPT.folderLink)); return 'no'; }
        if (!seen.stats.isDirectory()) { if (!quiet) log(LOG.keptFolder(entry, WHY_KEPT.folderOther)); return 'no'; }
    }
    if (rulesInsideProject({ realRoot, rulesAt })) return 'ok';
    if (!quiet) log(LOG.keptFolder(FOLDER_RULES, WHY_KEPT.folderOutside));
    return 'no';
}

// Each recorded name through the `uninstall` column: the stack's copy goes (past the guard), anything else is named or left.
// A tell here cannot tell an edit from a stale record - the run does not read the store - so its reason claims neither.
// An unreadable copy is `failed`: the stamp stays, and the next run tries again.
function removeRecorded(o: RemoveInput, rulesAt: string, out: RemoveResult): void
{
    const names = Object.keys(o.record);
    const probe = names.length ? trackedAnswer(o.projectRoot, o.rt, o.scope, true) : () => 'no' as const;
    for (const name of names)
    {
        if (!isPlainName(name)) { o.log(LOG.badName(name)); continue; }
        const target = path.join(rulesAt, `${name}${CURSOR_RULE_EXT}`);
        const state = stateOf(target);
        const answer = answerOf(probe, FILE_PATH(name));
        const verdict = cursorRulePlan({ mode: MODE.uninstall, state, held: false, want: undefined, tracked: answer !== 'no', recorded: o.record[name] });
        // Git did not say whether a copy that is there is tracked: it stays, the run names it, and the stamp stays for the next run.
        if (answer === 'failed' && state.kind !== FILE_KIND.absent) { o.log(LOG.trackedUnknown(name)); out.failed = true; }
        else if (verdict.action === ACTION.tell) o.log(LOG.keptAt(name, WHY_KEPT.differs));
        else if (verdict.action === ACTION.unread) { o.log(LOG.unread(name)); out.failed = true; }
        else if (verdict.action !== ACTION.remove) continue;
        else if (o.guard !== undefined && !o.guard(target)) o.log(LOG.keptOutside(FILE_PATH(name)));
        else if (unlinkFile(target, name, o.log)) { o.log(LOG.removed(name, verdict.why)); out.removed.push(name); }
        else out.failed = true;
    }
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

// Removes the stack's recorded copies, names a marked copy the stamp does not record, and takes `.cursor/rules` where the stack made it
// and it is empty. `.cursor` is the caller's (`removeAgentFolders`). `failed`: a copy or folder could not be judged or removed.
export function removeCursorRules(o: RemoveInput): RemoveResult
{
    const out: RemoveResult = { created: [...o.created], removed: [], failed: false };
    let realRoot: string;
    try { realRoot = fs.realpathSync.native(o.projectRoot); }
    catch { o.log(LOG.noRoot); return out; }
    const cursorAt = path.join(realRoot, CURSOR_RULES_DIR[0]);
    const rulesAt = path.join(cursorAt, CURSOR_RULES_DIR[1]);
    const quiet = Object.keys(o.record).length === 0 && !o.created.includes(FOLDER_RULES);
    const folders = removalFolders(realRoot, cursorAt, rulesAt, o.log, quiet);
    if (folders === 'unread') { out.failed = true; return out; }
    if (folders === 'no') return out;
    if (folders === 'ok')
    {
        removeRecorded(o, rulesAt, out);
        nameUnrecorded(o, rulesAt);
    }
    if (removeMadeFolder({ entry: FOLDER_RULES, at: rulesAt, created: out.created, log: o.log, guard: o.guard }) === 'failed') out.failed = true;
    // At every scope: a developer's own copies are excluded outside local too, and only the stack's own pairs are touched.
    if (o.excludes)
    {
        // A copy that is still a regular file keeps its pair; a path that could not be looked at leaves every pair as it is.
        const own = ownExcludes({ projectRoot: o.projectRoot, rt: o.rt }) ?? [];
        const present = own.length ? regularCopies(o.projectRoot, own) : null;
        if (present !== null) syncExcludes({ projectRoot: o.projectRoot, rt: o.rt, want: present.filter((name) => !out.removed.includes(name)), log: o.log, nameLeft: true });
    }
    return out;
}
