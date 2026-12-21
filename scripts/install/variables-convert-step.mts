// THE CONVERSION STEP'S EFFECTS (spec 2026-12-21-variables-json-design.md, 'The update step', steps 1-3 and 5-10): one data folder's old
// dotenv variables file becomes variables.json. The pure plan (the JSON to write, the read-back compare, the comment count, the backup
// name) is variables-convert.mts. The `.gitignore` guards that need the installer (step 4, step 9's lines) belong to the caller.
// Order: the old file must be there, a local-scope run leaves a file git tracks, a variables.json beside it is the merge's case, then
// BOTH locks are taken (the old file's, then variables.json's) and held from the read through the rename. In them: read the old file, build,
// write through `write` (held), read back and compare, and only then rename the old file to its backup. Any stop leaves the old file as
// it was and the next run tries again. A write that waited on either lock re-resolves the held file after it (variables.mts `write`),
// so it lands in variables.json once this step is done.
import fs from 'node:fs';
import path from 'node:path';
import { OLD_KEYS, OLD_VARIABLES_FILE, VARIABLES_FILE, readDotenv, readVariables, readText } from '../../stack/hooks/layout.mts';
import { sleepMs, takeLock } from './file-lock.mts';
import { formatOf, stringifyLike } from './json-file.mts';
import { heldByGit, write } from './variables.mts';
import type { WriteOptions } from './variables.mts';
import { bakPath, buildJson, commentCount, mismatch } from './variables-convert.mts';

export type ConvertScope = 'project' | 'user' | 'local';
export type ConvertState = 'none' | 'converted' | 'merged' | 'left';
export interface ConvertOptions
{
    dataDir: string;
    scope: ConvertScope;
    projectRoot: string;
    log: (line: string) => void;
    // The stamp ledger's rows; the caller moves them to the new label (step 9) - this function leaves them as they are.
    ledgerRows: Record<string, string>;
    // Only the lock timings (`now`, `sleep`, `retryMs`, `staleMs`) - there is no write seam.
    timing?: WriteOptions | undefined;
    // The one test seam: called with the variables.json path inside both locks, after step 8's write and before the read-back.
    afterWrite?: ((jsonFile: string) => void) | undefined;
}
export interface ConvertResult { state: ConvertState; keys: number; comments: number; reason?: string }

const BACKUP_NAME = '.variables.bak';
const SKEW = 'commit both; a teammate on 3.28.0 or older reads none of them until they update';
const RESTART = 'restart open sessions: they read the old file until then';
const isFileAt = (file: string): boolean => { try { return fs.statSync(file).isFile(); } catch { return false; } };
const plural = (n: number, one: string): string => `${n} ${one}${n === 1 ? '' : 's'}`;

export function convertVariables({ dataDir, scope, log, timing = {}, afterWrite }: ConvertOptions): ConvertResult
{
    const old = path.join(dataDir, OLD_VARIABLES_FILE);
    const json = path.join(dataDir, VARIABLES_FILE);
    const none: ConvertResult = { state: 'none', keys: 0, comments: 0 };
    const left = (reason: string, comments = 0): ConvertResult => { log(`variables: ${reason}`); return { state: 'left', keys: 0, comments, reason }; };
    if (!isFileAt(old)) return none;
    // A local-scope run never moves a file git tracks (or cannot say it does not): it is the team's, a project-scope run converts it.
    if (scope === 'local' && heldByGit(old)) return left(`${OLD_VARIABLES_FILE} is tracked by git here - left for a project-scope run`);
    if (isFileAt(json)) return left(`${VARIABLES_FILE} stands beside ${OLD_VARIABLES_FILE} - left as it is until the merge step reads both`);
    // The file this run would create may be one the team tracks and the working tree lost: a local-scope run never writes it either.
    if (scope === 'local' && heldByGit(json)) return left(`${VARIABLES_FILE} is tracked by git here - left for a project-scope run`);

    const { now = Date.now, sleep = sleepMs, retryMs = 2000, staleMs = 30000 } = timing;
    const lockOptions = { now, sleep, retryMs: retryMs * 3, staleMs };
    const locks: string[] = [];
    let wrote = false;
    try
    {
        for (const lock of [`${old}.lock`, `${json}.lock`])
        {
            if (!takeLock(lock, lockOptions)) return left(`${path.basename(lock)} is held by another run - ${OLD_VARIABLES_FILE} left as it is, the next run tries again`);
            locks.push(lock);
        }
        // Another run may have converted while this one waited for the locks.
        if (!isFileAt(old)) return none;
        if (isFileAt(json)) return left(`${VARIABLES_FILE} stands beside ${OLD_VARIABLES_FILE} - left as it is until the merge step reads both`);

        const dotenv = readDotenv(old);
        if (!dotenv) return left(`${OLD_VARIABLES_FILE} cannot be read - left as it is`);
        if (dotenv.bad.length) return left(`${OLD_VARIABLES_FILE} has ${dotenv.bad.length === 1 ? 'a line' : 'lines'} that ${dotenv.bad.length === 1 ? 'is' : 'are'} not KEY=value (line ${dotenv.bad.join(', ')}) - left as it is; fix ${dotenv.bad.length === 1 ? 'it' : 'them'} and run the update again`);
        const comments = commentCount(readText(old));

        const expected = buildJson(dotenv.values, OLD_KEYS);
        const done = write(json, expected, { ...timing, held: true });
        if (done.why) return left(`${VARIABLES_FILE} could not be written (${done.why}) - ${OLD_VARIABLES_FILE} left as it is`, comments);
        if (!isFileAt(json))
        {
            // Nothing to write (only comments, or no line at all): the writer makes no file of nothing, the conversion still needs one.
            const tmp = `${json}.${process.pid}.${Date.now()}.tmp`;
            fs.writeFileSync(tmp, stringifyLike({}, formatOf(null)));
            fs.renameSync(tmp, json);
        }
        wrote = true;
        afterWrite?.(json);

        const back = readVariables(json);
        const bad = !back || back.malformed ? VARIABLES_FILE : mismatch(expected, back.values);
        if (bad !== null)
        {
            fs.rmSync(json, { force: true });
            wrote = false;
            return left(`${VARIABLES_FILE} did not read back as ${OLD_VARIABLES_FILE} (${bad}) - the new file is removed and ${OLD_VARIABLES_FILE} is left as it is`, comments);
        }
        fs.renameSync(old, bakPath(dataDir, (p) => fs.existsSync(p)));
        wrote = false;

        const keys = Object.keys(expected).length;
        log(`variables: ${OLD_VARIABLES_FILE} moved to ${VARIABLES_FILE} (${plural(keys, 'key')}, ${plural(comments, 'comment line')} kept in ${BACKUP_NAME}) - ${scope === 'local' ? '' : `${SKEW}; `}${RESTART}`);
        return { state: 'converted', keys, comments };
    }
    catch (e)
    {
        if (wrote) try { fs.rmSync(json, { force: true }); } catch { /* the next run finds it beside the old file */ }
        return left(`${OLD_VARIABLES_FILE} was not converted (${e instanceof Error ? e.message : String(e)}) - left as it is`);
    }
    finally
    {
        for (const lock of locks.reverse()) try { fs.unlinkSync(lock); } catch { /* already gone */ }
    }
}
