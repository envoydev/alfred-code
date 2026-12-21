// The agent-folder pass (workspace versioning, D4): the one place it reads or writes the disk and runs git. For each of
// `.claude` and `.cursor` it asks plan.folderPlan what to do, does it, and hands back the two stamp records it keeps.
import fs from 'node:fs';
import path from 'node:path';
import { FOLDER, FOLDERS, IGNORE_FILE, ACTION, ABSENT_CODES, ownEntry, notServedEntry, keptLine, linkEntry } from './constants.mts';
import { linkHomesLine, removedWhy, writtenWhy } from './notices.mts';
import { folderPlan, folderDir, wantedText, ownEntryGone } from './plan.mts';
import type { ApplyContext, ApplyOptions, ApplyResult, FileRead, Runtime, TextRemove, TextWrite } from './types.mts';

// The file's text, null when it is absent; a file there that cannot be read gives its reason, never null.
function readText(file: string): FileRead
{
    try { return { ok: true, text: fs.readFileSync(file, 'utf8') }; }
    catch (err) { return err instanceof Error && 'code' in err && typeof err.code === 'string' && ABSENT_CODES.includes(err.code) ? { ok: true, text: null } : { ok: false, reason: errReason(err) }; }
}

const errReason = (err: unknown): string =>
{
    if (!(err instanceof Error)) return String(err);
    return ('code' in err && typeof err.code === 'string' && err.code) || err.message;
};

export function insideRepo(projectRoot: string, rt: Runtime): boolean
{
    const run = rt.spawnCommand('git', ['rev-parse', '--is-inside-work-tree'], { cwd: projectRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    return run.status === 0 && String(run.stdout).trim() === 'true';
}

// Git tracks a file under the folder (a team's commit): a `.gitignore` there would hide nothing.
function tracksFiles(projectRoot: string, folder: string, rt: Runtime): boolean
{
    const run = rt.spawnCommand('git', ['ls-files', '-z', '--', folder], { cwd: projectRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    return run.status === 0 && String(run.stdout || '').length > 0;
}

// What the project links, or null: the folder, or its `.gitignore`, is a link. Nothing is read or written through a link, so a
// target the project made is never touched; a plain file in place of the folder fails on its own (ENOTDIR). A look that fails
// is no verdict: the read that follows reports it.
function linkedAt({ folder, dir, file }: { folder: string; dir: string; file: string }): string | null
{
    const link = (at: string): boolean => { try { return fs.lstatSync(at).isSymbolicLink(); } catch { return false; } };
    if (link(dir)) return folder;
    return link(file) ? `${folder}/${IGNORE_FILE}` : null;
}

// { wrote, made }: whether this call wrote the file, and whether it made the folder.
function writeText({ folder, dir, file, have, text, log }: TextWrite): { wrote: boolean; made: boolean }
{
    const made = !fs.existsSync(dir);
    try
    {
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(file, text);
    }
    catch (err)
    {
        if (made) try { fs.rmdirSync(dir); } catch { /* not made, or not empty */ }
        log(`  !! ${folder}/${IGNORE_FILE} could not be written (${errReason(err)}) - the next run tries again`);
        return { wrote: false, made: false };
    }
    log(`  ${folder}/${IGNORE_FILE} ${have === null ? 'written' : 'rewritten'} - ${writtenWhy(folder, text)}`);
    return { wrote: true, made };
}

// The stack's file leaves; a folder that cannot be written keeps it, with one `!!` line and no change to the records.
function removeText({ folder, file, have, cursor, log }: TextRemove): boolean
{
    try { fs.rmSync(file, { force: true }); }
    catch (err)
    {
        log(`  !! ${folder}/${IGNORE_FILE} could not be removed (${errReason(err)}) - the next run tries again`);
        return false;
    }
    log(`  ${folder}/${IGNORE_FILE} removed - ${removedWhy(folder, have, cursor)}`);
    return true;
}

// A folder the stamp made, whose file is already gone and which this run wants no text in: the removal that failed on an earlier run
// (or a hand delete of the file) left nothing for the plan to act on, so the empty folder is tried once more. Whether the record goes:
// true for a folder that is gone, no longer a folder (a link or file is the project's) or removed; false while it holds files or cannot be removed.
function retryRecordedDir({ dir, folder, log }: { dir: string; folder: string; log: (line: string) => void }): boolean
{
    let at: fs.Stats | undefined;
    try { at = fs.lstatSync(dir); } catch (err) { return err instanceof Error && 'code' in err && typeof err.code === 'string' && ABSENT_CODES.includes(err.code); }
    if (!at.isDirectory()) return true;
    try { fs.rmdirSync(dir); log(`  ${folder} removed - the stack made it and it is empty`); return true; }
    catch (err)
    {
        const code = err instanceof Error && 'code' in err ? err.code : undefined;
        if (code === 'ENOTEMPTY' || code === 'EEXIST') return false;
        log(`  !! ${folder} could not be removed (${errReason(err)}) - the next run tries again`);
        return false;
    }
}

// `told` and `created` are the stamp's `told-tracked:` and `created-dirs:` records; each result is the FULL record: what
// was handed in plus what this call added, less a folder it removed; `failed` names the folders whose read, write or removal
// failed, and `failedWant` the text each of them wanted (null: its file should go). `second` marks the pass after the
// ignore step: a change to `.claude` there moves the link homes, which happens at the next run. `skip` (the first pass's
// `failedWant`) leaves a folder alone while this pass wants the same text, so a failure is said once per run; a changed
// wanted text is tried again.
export function apply({ projectRoot, claudeDir, scope, log, rt, told = [], created = [] }: ApplyContext, { versioning, second = false, skip = {}, cursor, cursorDirLater = false }: ApplyOptions): ApplyResult
{
    const toldNow = new Set(told);
    const createdNow = new Set(created);
    const failed: string[] = [];
    const failedWant: Record<string, string | null> = {};
    const inRepo = insideRepo(projectRoot, rt);
    for (const folder of FOLDERS)
    {
        if (Object.hasOwn(skip, folder) && skip[folder] === wantedText({ folder, scope, versioning, cursor })) continue;
        const dir = folderDir(projectRoot, claudeDir, folder);
        const file = path.join(dir, IGNORE_FILE);
        const linked = linkedAt({ folder, dir, file });
        // A link told once is forgotten when it is gone or the link moved to the other path, so a link put back is named again.
        for (const at of [folder, `${folder}/${IGNORE_FILE}`]) if (at !== linked) toldNow.delete(linkEntry(at));
        const read = linked === null ? readText(file) : { ok: true as const, text: null };
        if (!read.ok)
        {
            log(`  !! ${folder}/${IGNORE_FILE} could not be read (${read.reason}) - it stays as it is; the next run tries again`);
            failed.push(folder);
            failedWant[folder] = wantedText({ folder, scope, versioning, cursor });
            continue;
        }
        const have = read.text;
        if (ownEntryGone(folder, have)) { toldNow.delete(ownEntry(folder)); toldNow.delete(notServedEntry(folder)); }
        const tracked = inRepo && have === null && wantedText({ folder, scope, versioning, cursor }) !== null && tracksFiles(projectRoot, folder, rt);
        const plan = folderPlan({ folder, scope, versioning, cursor, have, tracked, inRepo, told: [...toldNow], created: [...createdNow] });
        let changed = false;
        if (linked !== null && (plan.action === ACTION.write || plan.action === ACTION.remove))
        {
            if (!second) log(`  ${linked} is a link - left alone; nothing is written or removed through it`);
            continue;
        }
        if (plan.action === ACTION.tell) { log(`  ${plan.line}`); toldNow.add(plan.entry); }
        else if (plan.action === ACTION.write)
        {
            const { text } = plan;
            const done = writeText({ folder, dir, file, have, text, log });
            changed = done.wrote;
            if (!done.wrote) { failed.push(folder); failedWant[folder] = text; }
            if (done.made && folder === FOLDER.cursor) createdNow.add(folder);
        }
        else if (plan.action === ACTION.remove)
        {
            changed = removeText({ folder, file, have, cursor, log });
            if (!changed) { failed.push(folder); failedWant[folder] = null; }
            if (changed && plan.dir && !(folder === FOLDER.cursor && cursorDirLater))
            {
                try { fs.rmdirSync(dir); createdNow.delete(folder); log(`  ${folder} removed - the stack made it and it is empty`); }
                catch (err)
                {
                    // A folder with files in it is the project's: kept (named once Cursor is left out). Any other error leaves it recorded for the next run.
                    const code = err instanceof Error && 'code' in err ? err.code : undefined;
                    if (code === 'ENOTEMPTY' || code === 'EEXIST') { if (cursor === false) log(`  ${keptLine(folder)}`); }
                    else log(`  !! ${folder} could not be removed (${errReason(err)}) - the next run tries again`);
                }
            }
        }
        else if (plan.action === ACTION.keep && folder === FOLDER.cursor && have === null && createdNow.has(folder) && versioning !== null && versioning !== undefined
            && wantedText({ folder, scope, versioning, cursor }) === null)
        {
            // A link reads as no file (`have` is null), so the removal arm is out of reach: name the link here, once (a told entry, so the
            // second pass and later runs stay quiet), where the stack's record is about to drop. The first pass skips this branch while the
            // versioning is unread, so the second pass names it then.
            if (linked !== null && !toldNow.has(linkEntry(linked)))
            {
                toldNow.add(linkEntry(linked));
                log(`  ${linked} is a link - left alone; nothing is written or removed through it`);
            }
            if (retryRecordedDir({ dir, folder, log })) createdNow.delete(folder);
        }
        if (second && changed && folder === FOLDER.claude)
            log(`  ${linkHomesLine(folder, plan.action, have !== null)}`);
    }
    return { toldTracked: [...toldNow].sort(), createdDirs: [...createdNow].sort(), failed, failedWant };
}
