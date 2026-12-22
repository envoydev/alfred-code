// The Cursor rule pass on disk: the one place that reads or writes `<project>/.cursor/rules`. It reads each file's state,
// asks `cursorRulePlan` for a verdict, applies it, and hands back the stamp's records. Nothing is written through a link,
// and a read that fails is never taken for an absent file.
import fs from 'node:fs';
import path from 'node:path';
import * as rulesSession from '../../../stack/hooks/rules-session-command.mts';
import { CURSOR_RULES_DIR, CURSOR_RULE_EXT, hasMarker } from '../../../stack/hooks/rules-session-read.mts';
import { realKey, realOf } from '../workspace-record.mts';
import { keptLine, linkEntry } from '../agent-folders/constants.mts';
import { ACTION, FILE_KIND, FILE_PATH, FOLDER_CURSOR, FOLDER_RULES, LOG, MODE, REMOVED_WHY, TEMP_SUFFIX, TOLD, WHY_KEPT } from './constants.mts';
import { answerOf, forget, holdsOthersFiles, isInside, look, reasonOf, removeMadeFolder, rulesInsideProject, stateOf, unlinkFile, whyKept } from './disk.mts';
import { cursorRulePlan, isPlainName, isStackCopy, sha256 } from './plan.mts';
import { mdcText } from './text.mts';
import type { Pass, SyncInput, SyncResult } from './types.mts';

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

const recordOf = (source: Record<string, string>): Record<string, string> =>
{
    const copy = Object.create(null) as Record<string, string>;
    for (const [name, hash] of Object.entries(source)) copy[name] = hash;
    return copy;
};

// true when the entry is new: it is added and its line is logged.
function tellOnce(told: string[], entry: string, line: string, log: (line: string) => void): boolean
{
    if (told.includes(entry)) return false;
    told.push(entry);
    log(line);
    return true;
}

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

function removeFile(pass: Pass, name: string, target: string, why: string): boolean
{
    if (!unlinkFile(target, name, pass.input.log)) return false;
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
// `isHeld`: the project's own rule; false for a member-only name, whose store text is `want` (so a byte-exact copy is told from an edit).
function applyName(pass: Pass, name: string, file: string | undefined, isHeld = true): void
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
    const answer = answerOf(input.tracked, FILE_PATH(name));
    // Cursor left out and git did not say whether a copy that is there is tracked: it stays with its record, and the run names it. Only
    // for a recorded name or a marked copy: a file of the user's own, with no record and no marker, is kept with no line (the table).
    const stackSide = recorded !== undefined || (state.kind === FILE_KIND.file && hasMarker(state.text));
    if (answer === 'failed' && input.mode === MODE.unpicked && state.kind !== FILE_KIND.absent && stackSide)
    {
        input.log(LOG.trackedUnknown(name));
        return;
    }
    const verdict = cursorRulePlan({ mode: input.mode, state, held: isHeld && file !== undefined, want, tracked: answer !== 'no', recorded });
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

// Removes `.cursor/rules` then `.cursor` where the stamp says the stack made them and they are empty. Where Cursor is not picked
// and the first agent-folder pass left `.cursor` to this one (the record was not empty), a `.cursor` that still holds a file that is
// not the stack's own `.gitignore` says so.
function removeMadeFolders(pass: Pass): void
{
    const { out, input } = pass;
    for (const [entry, at] of [[FOLDER_RULES, pass.rulesAt], [FOLDER_CURSOR, pass.cursorAt]] as const)
    {
        const outcome = removeMadeFolder({ entry, at, created: out.created, log: input.log });
        if (entry !== FOLDER_CURSOR || outcome === 'skipped') continue;
        if (outcome === 'full' && input.mode === MODE.unpicked && Object.keys(input.record).length > 0 && holdsOthersFiles(at)) tellOnce(out.told, TOLD.dir, `  ${keptLine(entry)}`, input.log);
        else forget(out.told, TOLD.dir);
    }
}

// A link on the way, told once. Picked: the rules' text keeps coming from the session start. Unpicked, that line would be wrong; the
// copies recorded behind the link stay, and that is said only where copies are recorded and the agent-folder pass has not named
// this link (its `link:.cursor` told entry, which it adds when it drops a recorded `.cursor` that is a link, or - where it could not read the
// versioning and added none - the `.cursor` in `created`, which that pass names). Each mode has its own told entry and drops the other's.
function tellLink(pass: Pass, entry: string): void
{
    const { input, out } = pass;
    if (input.mode !== MODE.unpicked)
    {
        forget(out.told, TOLD.linkUnpicked);
        tellOnce(out.told, TOLD.link, LOG.link(entry), input.log);
        return;
    }
    forget(out.told, TOLD.link);
    const named = entry === FOLDER_CURSOR && (input.told.includes(linkEntry(FOLDER_CURSOR)) || input.created.includes(FOLDER_CURSOR));
    if (Object.keys(input.record).length === 0 || named) return;
    tellOnce(out.told, TOLD.linkUnpicked, LOG.linkUnpicked(entry), input.log);
}

// The folders on the way: ok, a link (told once, nothing changes), or unusable (one line, nothing changes).
function checkFolders(pass: Pass): boolean
{
    const { input, out } = pass;
    // Not picked, no copy recorded and no `.cursor/rules` made by the stack: a `.cursor` the user holds is none of this pass's business.
    const nothingHere = input.mode === MODE.unpicked && Object.keys(input.record).length === 0 && !input.created.includes(FOLDER_RULES);
    for (const [key, at, entry] of [['cursor', pass.cursorAt, FOLDER_CURSOR], ['rules', pass.rulesAt, FOLDER_RULES]] as const)
    {
        const seen = look(at);
        if ('error' in seen) { if (!nothingHere) input.log(LOG.badFolder(entry, seen.error)); return false; }
        if (seen.stats === null) break;
        if (seen.stats.isSymbolicLink()) { tellLink(pass, entry); return false; }
        if (!seen.stats.isDirectory()) { if (!nothingHere) input.log(LOG.badFolder(entry, WHY_KEPT.other)); return false; }
        pass.have[key] = true;
    }
    forget(out.told, TOLD.link);
    forget(out.told, TOLD.linkUnpicked);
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
    const members = new Map<string, string>();
    for (const rule of input.memberOnly ?? []) if (!held.has(rule.name) && !members.has(rule.name)) members.set(rule.name, rule.file);
    for (const name of new Set([...held.keys(), ...members.keys(), ...Object.keys(out.record)]))
    {
        if (!isPlainName(name)) { log(LOG.badName(name)); continue; }
        applyName(pass, name, held.get(name) ?? members.get(name), held.has(name));
    }
    // A kept-file entry of a name no rule holds and no record names has nothing left to say: a later rule of that name is told afresh.
    const kept = TOLD.kept('');
    for (const entry of [...out.told])
    {
        const name = entry.slice(kept.length);
        if (entry.startsWith(kept) && !held.has(name) && !members.has(name) && !Object.hasOwn(input.record, name)) forget(out.told, entry);
    }
    removeMadeFolders(pass);
    return out;
}

// The removal (remove.mts) and the git and disk reads (disk.mts) live beside this file; the old import path still serves them.
export { removeCursorRules } from './remove.mts';
export { cursorTracked, regularCopies, trackedAnswer } from './disk.mts';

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
