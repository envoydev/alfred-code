// THE CONVERSION STEP'S EFFECTS (spec 2026-12-21-variables-json-design.md, 'The update step', steps 1-3 and 5-10): one data folder's old
// dotenv variables file becomes variables.json. The pure plan (the JSON to write, the read-back compare, the comment count, the backup
// name) is variables-convert.mts. The `.gitignore` guards that need the installer (step 4, step 9's lines) belong to the caller.
// Order: the old file must be there, a local-scope run leaves a file git tracks (the old one, or a variables.json beside it), then
// BOTH locks are taken (the old file's, then variables.json's) and held from the read through the rename. In them: read the old file, build,
// and either convert (no variables.json: write through `write` (held), read back and compare, and only then rename the old file to its
// backup) or merge (a variables.json beside it: only the keys it lacks move in, nothing is removed, the same read-back, then the same
// rename). The case is decided under both locks, so a run that waited sees what the run before it left. Any stop leaves the old file as
// it was and the next run tries again. A write that waited on either lock re-resolves the held file after it (variables.mts `write`),
// so it lands in variables.json once this step is done.
import fs from 'node:fs';
import path from 'node:path';
import { OLD_KEYS, OLD_VARIABLES_FILE, VARIABLES_FILE, envNameOf, readDotenv, readVariables, readText } from '../../stack/hooks/layout.mts';
import { takeLock } from './file-lock.mts';
import { formatOf, stringifyLike } from './json-file.mts';
import { LOCK_RETRY_MS, STALE_LOCK_MS } from './lock-constants.mts';
import { renameBusy, replaceFile } from './replace-file.mts';
import { write } from './variables.mts';
import { LOCK_WAIT_BUDGETS, RESTART, SKEW } from './variables-constants.mts';
import { BACKUP_NAME, bakPath, buildJson, collides, commentCount, mergePlan, mismatch } from './variables-convert.mts';
import { heldByGit } from './variables-git.mts';
import { writeFailure } from './variables-text.mts';
import type { ConvertOptions, ConvertResult } from './variables-types.mts';
import { errorText } from '../core/values.mts';
import { isFile } from '../core/disk-reads.mts';
import { sleepSync } from '../core/sleep.mts';

const plural = (n: number, one: string): string => `${n} ${one}${n === 1 ? '' : 's'}`;
// Removes a file; null when it is gone, else the reason it stays.
function remove(file: string): string | null
{
    try { fs.rmSync(file, { force: true }); return null; }
    catch (e) { return errorText(e); }
}

export function convertVariables({ dataDir, scope, log, timing = {}, afterWrite, ledgerRows }: ConvertOptions): ConvertResult
{
    const old = path.join(dataDir, OLD_VARIABLES_FILE);
    const json = path.join(dataDir, VARIABLES_FILE);
    const none: ConvertResult = { state: 'none', keys: 0, comments: 0 };
    const left = (reason: string, comments = 0): ConvertResult => { log(`variables: ${reason}`); return { state: 'left', keys: 0, comments, reason }; };
    if (!isFile(old)) return none;
    // A local-scope run never moves a file git tracks (or cannot say it does not): it is the team's, a project-scope run converts it.
    if (scope === 'local' && heldByGit(old)) return left(`${OLD_VARIABLES_FILE} is tracked by git here - left for a project-scope run`);
    // The file this run would create, or merge into, may be one the team tracks (the working tree may have lost it): a local-scope run never writes it either.
    if (scope === 'local' && heldByGit(json)) return left(`${VARIABLES_FILE} is tracked by git here - left for a project-scope run`);

    const { now = Date.now, sleep = sleepSync, retryMs = LOCK_RETRY_MS, staleMs = STALE_LOCK_MS } = timing;
    const lockOptions = { now, sleep, retryMs: retryMs * LOCK_WAIT_BUDGETS, staleMs };
    const locks: string[] = [];
    let wrote = false;

    // THE MERGE (a variables.json beside the old file), called under both locks. `oldValues` is buildJson's answer for the old file, so mergePlan
    // compares the values 3.28.0 would have read, never the raw dotenv keys. Only `moveIn` is written, through `write` (held), and no key of
    // variables.json is ever removed, so the file keeps the user's own values and format. The read-back checks `moveIn` alone; a mismatch
    // leaves BOTH files (variables.json is the user's file here, never removed as a conversion's own new file is) and the next run tries again.
    // A key variables.json holds under a spelling the writer would drop is the user's own entry: it is kept, named, never replaced - a value that cannot stand as
    // text (an object), an off-case spelling (`caseOff`, never read, and `applyJson` drops it) and an env-named key (`envSpelled`, which `applyJson` drops too).
    const merge = (oldValues: Record<string, string>, comments: number): ConvertResult =>
    {
        const stop = (reason: string): ConvertResult => left(reason, comments);
        const clash = Object.keys(oldValues).find(collides);
        if (clash !== undefined) return stop(`${OLD_VARIABLES_FILE} has a key that reads as a JSON name (${clash}) - both files left as they are; rename or remove ${clash} in ${OLD_VARIABLES_FILE} and run the update again`);
        const current = readVariables(json);
        if (!current) return stop(`${VARIABLES_FILE} cannot be read - both files left as they are`);
        if (current.malformed) return stop(`${VARIABLES_FILE} is not valid JSON (line ${current.malformed.line}, column ${current.malformed.column}) - both files left as they are; fix it and run the update again`);
        const own = new Set([...current.bad.map((key) => envNameOf(String(key)) ?? String(key)), ...current.envSpelled,
            ...current.caseOff.map(([, right]) => envNameOf(right) ?? right)]);
        const plan = mergePlan(oldValues, current.values, ledgerRows);
        const kept = [...plan.kept];
        const moveIn: Record<string, string> = {};
        for (const [key, value] of Object.entries(plan.moveIn))
        {
            if (own.has(key)) kept.push(key); else moveIn[key] = value;
        }
        const moved = Object.keys(moveIn);
        // A stop after the write names the keys it left in variables.json, since no success line follows.
        const movedNote = moved.length ? ` (moved in: ${moved.join(', ')})` : '';
        if (moved.length)
        {
            const done = write(json, moveIn, { ...timing, held: true });
            if (done.why) return stop(`${writeFailure(VARIABLES_FILE, done.why)} - both files left as they are; the next update tries again`);
        }
        afterWrite?.(json);
        const back = readVariables(json);
        const bad = !back || back.malformed ? VARIABLES_FILE : mismatch(moveIn, back.values);
        if (bad !== null) return stop(`${VARIABLES_FILE} did not read back with the keys moved in from ${OLD_VARIABLES_FILE} (${bad}) - both files left as they are${movedNote}; the next update tries again`);
        const bak = bakPath(dataDir, (p) => fs.existsSync(p));
        try { renameBusy(old, bak, { now, sleep, retryMs }); }
        catch (e) { return stop(`${OLD_VARIABLES_FILE} could not be moved to ${BACKUP_NAME} (${errorText(e)}) - ${VARIABLES_FILE} holds the keys moved in and ${OLD_VARIABLES_FILE} is left as it is${movedNote}; the next update tries again`); }
        const leftover = path.basename(bak);
        for (const key of moved) log(`variables: ${key} moved in from ${OLD_VARIABLES_FILE} - ${VARIABLES_FILE} ${Object.hasOwn(current.values, key) ? "held the stack's own seed" : 'did not hold it'}`);
        // An off-case spelling is never read: with no PascalCase key beside it the effective value is the default, so the line names the spelling and the
        // fix; with the PascalCase key beside it the file's value is read, so the line says it is kept as the file has it and that the other spelling is not read.
        const offCase = new Map(current.caseOff.map(([written, right]) => [envNameOf(right) ?? right, [written, right] as const]));
        for (const key of kept)
        {
            const spelled = offCase.get(key);
            const standing = Object.hasOwn(current.values, key);
            if (spelled && !standing)
                log(`variables: ${key} kept - ${VARIABLES_FILE} holds it as ${spelled[0]}, which is not read - rename it to ${spelled[1]} (${OLD_VARIABLES_FILE} holds another value, see ${leftover})`);
            else
                log(`variables: ${key} kept as ${VARIABLES_FILE} has it - ${OLD_VARIABLES_FILE} holds another value (see ${leftover})${spelled ? `; ${spelled[0]} in ${VARIABLES_FILE} is another spelling of ${spelled[1]} and is not read` : ''}`);
        }
        log(`variables: ${OLD_VARIABLES_FILE} merged into ${VARIABLES_FILE} (${plural(moved.length, 'key')} moved in, ${kept.length} kept, ${plan.equal.length} equal) - ${OLD_VARIABLES_FILE} kept as ${leftover}; ${scope === 'local' ? '' : `${SKEW}; `}${RESTART}`);
        return { state: 'merged', keys: moved.length, comments };
    };
    try
    {
        for (const lock of [`${old}.lock`, `${json}.lock`])
        {
            if (!takeLock(lock, lockOptions)) return left(`${path.basename(lock)} is held by another run - ${OLD_VARIABLES_FILE} left as it is, the next run tries again`);
            locks.push(lock);
        }
        // Another run may have converted or merged while this one waited for the locks.
        if (!isFile(old)) return none;

        const dotenv = readDotenv(old);
        if (!dotenv) return left(`${OLD_VARIABLES_FILE} cannot be read - left as it is`);
        if (dotenv.bad.length)
        {
            const one = dotenv.bad.length === 1;
            return left(`${OLD_VARIABLES_FILE} has ${one ? 'a line' : 'lines'} that ${one ? 'is' : 'are'} not KEY=value (${one ? 'line' : 'lines'} ${dotenv.bad.join(', ')}) - left as it is; fix ${one ? 'it' : 'them'} and run the update again`);
        }
        const comments = commentCount(readText(old));

        const expected = buildJson(dotenv.values, OLD_KEYS);
        if (isFile(json)) return merge(expected, comments);
        const done = write(json, expected, { ...timing, held: true });
        if (done.why) return left(`${writeFailure(VARIABLES_FILE, done.why)} - ${OLD_VARIABLES_FILE} left as it is`, comments);
        if (!isFile(json))
        {
            // Nothing to write (only comments, or no line at all): the writer makes no file of nothing, the conversion still needs one.
            replaceFile(json, stringifyLike({}, formatOf(null)));
        }
        wrote = true;
        afterWrite?.(json);

        const back = readVariables(json);
        const bad = !back || back.malformed ? VARIABLES_FILE : mismatch(expected, back.values);
        if (bad !== null)
        {
            const stuck = remove(json);
            const hint = collides(bad) ? ` - rename or remove ${bad} in ${OLD_VARIABLES_FILE}` : '';
            if (stuck !== null)
                return left(`${VARIABLES_FILE} did not read back as ${OLD_VARIABLES_FILE} (${bad}) and could not be removed (${stuck}) - it is not verified and is read before ${OLD_VARIABLES_FILE} until it is gone: rm "${json}"${hint}`, comments);
            wrote = false;
            return left(`${VARIABLES_FILE} did not read back as ${OLD_VARIABLES_FILE} (${bad}) - the new file is removed and ${OLD_VARIABLES_FILE} is left as it is${hint}`, comments);
        }
        try { renameBusy(old, bakPath(dataDir, (p) => fs.existsSync(p)), { now, sleep, retryMs }); }
        catch (e)
        {
            const stuck = remove(json);
            if (stuck === null)
            {
                wrote = false;
                return left(`${OLD_VARIABLES_FILE} could not be moved to ${BACKUP_NAME} (${errorText(e)}) - not converted: the new file is removed and ${OLD_VARIABLES_FILE} is left as it is`, comments);
            }
            return left(`${OLD_VARIABLES_FILE} could not be moved to ${BACKUP_NAME} (${errorText(e)}) and the verified ${VARIABLES_FILE} could not be removed (${stuck}) - both files stand and ${VARIABLES_FILE} is read; move ${OLD_VARIABLES_FILE} to ${BACKUP_NAME} by hand, or run: rm "${json}"`, comments);
        }
        wrote = false;

        const keys = Object.keys(expected).length;
        log(`variables: ${OLD_VARIABLES_FILE} moved to ${VARIABLES_FILE} (${plural(keys, 'key')}, ${plural(comments, 'comment line')} kept in ${BACKUP_NAME}) - ${scope === 'local' ? '' : `${SKEW}; `}${RESTART}`);
        return { state: 'converted', keys, comments };
    }
    catch (e)
    {
        const stuck = wrote ? remove(json) : null;
        return left(stuck === null
            ? `${OLD_VARIABLES_FILE} was not converted (${errorText(e)}) - left as it is`
            : `${OLD_VARIABLES_FILE} was not converted (${errorText(e)}) and ${VARIABLES_FILE} could not be removed (${stuck}) - it is not verified and is read before ${OLD_VARIABLES_FILE} until it is gone: rm "${json}"`);
    }
    finally
    {
        // Every lock goes first, then each failure is said: a logger that throws must not leave the next lock held.
        const stuck: string[] = [];
        for (const lock of locks.reverse())
        {
            try { fs.unlinkSync(lock); }
            catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') stuck.push(`variables: ${path.basename(lock)} could not be removed (${errorText(e)}) - remove it by hand: rm "${lock}"`); }
        }
        for (const line of stuck) log(line);
    }
}
