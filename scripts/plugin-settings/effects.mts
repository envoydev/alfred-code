// The one file of the plugin-settings script that touches the outside world: it reads the catalog and the target files, copies
// the account's settings.json before its first write, and writes the rows a plan adds.
import fs from 'node:fs';
import path from 'node:path';
import { formatOf, parseJson, stringifyLike } from '../install/json-file.mts';
import { ACCOUNT_SETTINGS, LAST_BACKUP_SUFFIX, STATUS } from './constants.mts';
import { planTarget, setLeaf } from './plan.mts';
import type { ApplyResult, ApplyRow, ApplyTarget, BackupRun, CatalogEntry, DocRead, JsonObject, PlannedTarget } from './types.mts';

/**
 * A target file as on disk: absent, an object, or `bad` - there but not a JSON object. A bad file is never written over:
 * add-only means the user's broken file stays theirs to fix. Blank reads as {}.
 */
export function readDoc(file: string): DocRead
{
    let text: string;
    try { text = fs.readFileSync(file, 'utf8'); }
    catch { return { exists: false, doc: null }; }
    if (!text.trim()) return { exists: true, doc: {}, text };
    try
    {
        const doc = parseJson(text);
        return doc && typeof doc === 'object' && !Array.isArray(doc) ? { exists: true, doc, text } : { exists: true, bad: true };
    }
    catch { return { exists: true, bad: true }; }
}

/**
 * The delta for one plugin: every catalog leaf classified against what is on disk.
 * @param overlay - documents a caller is about to write, by target file, planned against in place of the disk.
 * @param platform - picks a target's `on_platform` row.
 */
export function planFor(entry: CatalogEntry, configDir: string, overlay: Record<string, unknown> = {}, platform: string = process.platform): PlannedTarget[]
{
    return (entry.targets || []).map((target) =>
    {
        const absolute = path.join(configDir, target.file);
        const found: DocRead = Object.hasOwn(overlay, target.file) ? { exists: true, doc: overlay[target.file] as JsonObject } : readDoc(absolute);
        return planTarget(target, absolute, found, platform);
    });
}

const twoDigits = (part: number): string => String(part).padStart(2, '0');
const stampOf = (now: Date): string => `${now.getFullYear()}${twoDigits(now.getMonth() + 1)}${twoDigits(now.getDate())}-${twoDigits(now.getHours())}${twoDigits(now.getMinutes())}${twoDigits(now.getSeconds())}`;

/**
 * Copies the account's settings file beside itself, once per run: the copy is decided before the first write, so a file this run
 * created is never copied. A name already taken (a second run in the same second) gets -1, -2: an earlier copy is never replaced.
 * @returns the copy's path, or null where the run already decided or there is no file.
 * @throws an Error with `backup: true` where the copy cannot be made.
 */
export function backupOnce(file: string, run: BackupRun = {}): string | null
{
    if (run.done) return null;
    run.done = true;
    if (!fs.existsSync(file)) return null;
    const base = `${file}.bak.${stampOf(run.now || new Date())}`;
    const copy = run.copy || fs.copyFileSync;
    for (let suffix = 0; ; suffix++)
    {
        const backup = suffix ? `${base}-${suffix}` : base;
        try
        {
            copy(file, backup, fs.constants.COPYFILE_EXCL);
            return backup;
        }
        catch (err)
        {
            const failure = err as NodeJS.ErrnoException;
            if (failure.code === 'EEXIST' && suffix < LAST_BACKUP_SUFFIX) continue;
            throw Object.assign(new Error(`could not back up ${file} (${failure.code || failure.message})`, { cause: err }), { backup: true });
        }
    }
}

/**
 * Writes the rows each target misses, and with `replace` the ones that differ too; a skipped target and a file that broke since
 * the plan are left as they are.
 * @throws what backupOnce throws, before any target is written.
 */
export function applyTargets(targets: ApplyTarget[], replace: boolean, run: BackupRun = {}): ApplyResult
{
    const isWritten = (row: ApplyRow): boolean => row.status === STATUS.missing || (replace && row.status === STATUS.differs);
    const writes = targets.filter((target) => !target.skipped)
        .map((target) => ({ target, rows: target.rows.filter(isWritten) }))
        .filter(({ rows }) => rows.length > 0);

    // Before ANY write, so a copy that fails leaves every target as it was.
    const account = writes.find(({ target }) => target.file === ACCOUNT_SETTINGS);
    const backup = account ? backupOnce(account.target.absolute, run) : null;
    let written = 0;
    let changed = 0;
    for (const { target, rows } of writes)
    {
        const { doc: found, bad, text } = readDoc(target.absolute);
        if (bad) continue;
        const doc: JsonObject = found || {};
        for (const row of rows) setLeaf(doc, row.key, row.want);
        fs.mkdirSync(path.dirname(target.absolute), { recursive: true });
        fs.writeFileSync(target.absolute, stringifyLike(doc, formatOf(text)));
        written++;
        changed += rows.length;
    }
    return { written, changed, backup };
}
