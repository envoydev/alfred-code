// plan-time.js's effects: the plan document's place, the plan file as it stands and each write. The rules of both files are
// plan-time-steps.mts's.
import fs from 'node:fs';
import path from 'node:path';
import { Refusal, codeOf } from './plan-status-call.mts';
import { EXIT_REFUSED, EXIT_WRITE_FAILED, LOCK_SUFFIX } from './plan-status-constants.mts';
import { exists, takeLock, writeWhole } from './plan-status-store.mts';
import {
    DOCUMENT_EXTENSION, EXIT_NOT_PLAN_FILE, KIT_SCRIPT, PLAN_DOC_DIR, PLAN_FILE_DIR, PLAN_FILE_EXTENSION, PLAN_FILE_FOLDER, SEPARATORS, WHY_NOT_UNDER,
} from './plan-time-constants.mts';
import { checkPlanFile, repairLine, slugOf } from './plan-time-steps.mts';
import type { PlanFile, Spot } from './plan-time-types.mts';

// Whether claude-kit keeps this project's plan times itself.
export const kitKeepsTimes = (root: string): boolean => exists(path.join(root, ...KIT_SCRIPT));
// The document as it stands. One that went since it was located throws, and the call ends with exit 4.
export const documentText = (spot: Spot): string => fs.readFileSync(spot.real, 'utf8');

// The plan document's real path, which must be a `.md` file under docs/superpowers/plans/ inside the project; and where its plan file goes.
export function locate(arg: string, cwd: string, root: string): Spot
{
    if (arg.split(SEPARATORS).includes('..')) throw new Refusal(EXIT_REFUSED, `the plan path has a .. segment: ${arg}`);
    if (!arg.endsWith(DOCUMENT_EXTENSION)) throw new Refusal(EXIT_REFUSED, WHY_NOT_UNDER);
    let real: string;
    let top: string;
    try { top = fs.realpathSync.native(root); real = fs.realpathSync.native(path.resolve(cwd, arg)); }
    catch { throw new Refusal(EXIT_REFUSED, `no such plan: ${arg}`); }
    const parts = path.relative(top, real).split(path.sep);
    const under = parts[0] !== '..' && parts.length > PLAN_DOC_DIR.length && PLAN_DOC_DIR.every((name, i) => parts[i] === name);
    if (!under || !fs.statSync(real).isFile()) throw new Refusal(EXIT_REFUSED, WHY_NOT_UNDER);
    const dir = path.join(top, ...PLAN_FILE_DIR);
    return { real, dir, top, planFile: path.join(dir, `${slugOf(path.basename(real))}${PLAN_FILE_EXTENSION}`) };
}

// The plan file as it stands, null where there is none; a file that is no plan file refuses with exit 3.
export function readPlanFile(file: string): PlanFile | null
{
    let raw: string;
    try { raw = fs.readFileSync(file, 'utf8'); }
    catch (e)
    {
        if (codeOf(e) === 'ENOENT') return null;
        throw new Refusal(EXIT_WRITE_FAILED, `cannot read ${path.basename(file)}: ${codeOf(e) || e}`);
    }
    let value: unknown;
    try { value = JSON.parse(raw); }
    catch { throw new Refusal(EXIT_NOT_PLAN_FILE, `not a plan file: ${path.basename(file)} is not JSON - the user's to repair`); }
    const checked = checkPlanFile(value);
    if ('why' in checked) throw new Refusal(EXIT_NOT_PLAN_FILE, `not a plan file: ${path.basename(file)} - ${checked.why}`);
    return checked.plan;
}

// The plan file's folder, made where it is missing, and its lock. A folder that leads outside the project is refused.
export function lockPlanFile(spot: Spot): string
{
    try { fs.mkdirSync(spot.dir, { recursive: true }); }
    catch (e) { throw new Refusal(EXIT_WRITE_FAILED, `cannot make ${PLAN_FILE_FOLDER}: ${codeOf(e) || e}`); }
    if (path.relative(spot.top, fs.realpathSync.native(spot.dir)).split(path.sep)[0] === '..') throw new Refusal(EXIT_REFUSED, `${PLAN_FILE_FOLDER} leads outside the project`);
    return takeLock(`${spot.planFile}${LOCK_SUFFIX}`, PLAN_FILE_FOLDER);
}

export function writePlanFile(spot: Spot, plan: PlanFile): void
{
    try { writeWhole(spot.planFile, `${JSON.stringify(plan, null, 2)}\n`); }
    catch (e) { throw new Refusal(EXIT_WRITE_FAILED, `cannot write ${path.basename(spot.planFile)}: ${codeOf(e) || e}`); }
}

// The document's text with its section. The plan file is written by then, so a failure names the call that repairs it.
export function writeDocument(spot: Spot, text: string, plan: string): void
{
    try { writeWhole(spot.real, text); }
    catch (e) { throw new Refusal(EXIT_WRITE_FAILED, repairLine(`cannot write (${codeOf(e) || e})`, plan)); }
}
