// plan-time.js - keeps the `## Time` section of a superpowers plan (`docs/superpowers/plans/<date>-<topic>.md`) and the plan file
// alfred-mods reads (`.alfred-mods/plans/<slug>.json`, the kit's format) in a project with no claude-kit. An engine copied beside
// plan-status.js, not wired:
//   node .claude/hooks/plan-time.js <plan.md> [--estimate T<n>=<min>]... [--start T<n>] [--done T<n>] [--skip T<n>] [--add '<title>=<min>'] [--waited T<n>]
// Exit codes: 0 written or nothing to change; 2 refused (usage, a rule, a path, a step that does not fit); 3 the plan file is
// not a plan file; 4 a write failed (the repair line says what to run). The section's rules are plan-status-time.mts's.
import fs, { existsSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Result } from './plan-status-model.mts';
import { takeLock } from './plan-status-mutate.mts';
import { Refusal, fold, rootOf } from './plan-status-plan.mts';
import { codeOf, messageOf, removeQuiet, writeWhole } from './plan-status-store.mts';
import { changeLines, sectionChanges, spliceSection, timeSection } from './plan-status-time.mts';
import {
    DOCUMENT_EXTENSION, EXIT_NOT_PLAN_FILE, EXIT_REFUSED, EXIT_WRITE_FAILED, KIT_SCRIPT, LOCK_SUFFIX, NO_SECTION_YET, PLAN_DOC_DIR, PLAN_FILE_DIR,
    PLAN_FILE_EXTENSION, SUPERPOWERS_CARD, TEST_NOW_ENV, TEST_NOW_ON, WHY_KIT, WHY_NOT_UNDER, WHY_NOW,
} from './plan-time-constants.mts';
import { applyFlags, checkPlanFile, createPlan, flagLine, parseCall, repairLine, slugOf, statusOf, waitedIds } from './plan-time-steps.mts';
import type { Call, PlanFile } from './plan-time-types.mts';

const ENTRY_FILE = fileURLToPath(new URL('./plan-time.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(ENTRY_FILE);
const SEPARATORS = /[\\/]/;
const TOTAL_ROW = '| Total ';
const MS_SUFFIX = /\.\d{3}Z$/;
const PLAN_FILE_FOLDER = PLAN_FILE_DIR.join('/');

// The plan file's time: UTC, to the second, as the kit writes it.
const planTime = (date: Date): string => date.toISOString().replace(MS_SUFFIX, 'Z');

interface Spot { real: string; planFile: string; dir: string; top: string }

// The plan document's real path, which must be a `.md` file under docs/superpowers/plans/ inside the project; and where its plan file goes.
function locate(arg: string, cwd: string, root: string): Spot
{
    if (arg.split(SEPARATORS).includes('..')) throw new Refusal(EXIT_REFUSED, `the plan path has a .. segment: ${arg}`);
    if (!arg.endsWith(DOCUMENT_EXTENSION)) throw new Refusal(EXIT_REFUSED, WHY_NOT_UNDER);
    let real: string;
    let top: string;
    try { top = realpathSync.native(root); real = realpathSync.native(path.resolve(cwd, arg)); }
    catch { throw new Refusal(EXIT_REFUSED, `no such plan: ${arg}`); }
    const parts = path.relative(top, real).split(path.sep);
    const under = parts[0] !== '..' && parts.length > PLAN_DOC_DIR.length && PLAN_DOC_DIR.every((name, i) => parts[i] === name);
    if (!under || !fs.statSync(real).isFile()) throw new Refusal(EXIT_REFUSED, WHY_NOT_UNDER);
    const dir = path.join(top, ...PLAN_FILE_DIR);
    return { real, dir, top, planFile: path.join(dir, `${slugOf(path.basename(real))}${PLAN_FILE_EXTENSION}`) };
}

// The plan file as it stands, null where there is none; a file that is no plan file refuses with exit 3.
function readPlanFile(file: string): PlanFile | null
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

const slugOfFile = (file: string): string => path.basename(file, PLAN_FILE_EXTENSION);
const estimatesOf = (call: Call): Map<string, number> => new Map(call.flags.flatMap((f) => (f.kind === 'estimate' ? [[f.id, f.min] as [string, number]] : [])));

// One call under the plan file's lock: read, apply the flags, write the plan file whole, then the section.
function locked(call: Call, spot: Spot, at: string): string[]
{
    const old = fs.readFileSync(spot.real, 'utf8');
    const existing = readPlanFile(spot.planFile);
    let plan: PlanFile;
    if (existing === null)
    {
        const made = createPlan(old, slugOfFile(spot.planFile), estimatesOf(call), at);
        if ('refused' in made) throw new Refusal(EXIT_REFUSED, made.refused);
        plan = made.plan;
    }
    else plan = existing;
    // A first call's --estimate flags made the plan file; only a later call re-estimates.
    const flags = existing === null ? call.flags.filter((f) => f.kind !== 'estimate') : call.flags;
    const applied = applyFlags(plan, flags, at);
    if ('refused' in applied) throw new Refusal(EXIT_REFUSED, applied.refused);
    const waited = waitedIds(old);
    const waitedNow = new Set([...waited, ...flags.flatMap((f) => (f.kind === 'waited' ? [f.id] : []))]);
    const before = statusOf(plan, waited, at);
    const after = statusOf(applied.plan, waitedNow, at);
    const out: string[] = existing === null ? [`plan-time: created ${PLAN_FILE_FOLDER}/${path.basename(spot.planFile)} - ${plan.steps.length} steps`] : [];
    out.push(...call.flags.map(flagLine));
    if (existing === null || JSON.stringify(applied.plan) !== JSON.stringify(plan))
    {
        try { writeWhole(spot.planFile, `${JSON.stringify(applied.plan, null, 2)}\n`); }
        catch (e) { throw new Refusal(EXIT_WRITE_FAILED, `cannot write ${path.basename(spot.planFile)}: ${codeOf(e) || e}`); }
    }
    if (!applied.plan.steps.some((s) => typeof s.startedAt === 'string')) return [...out, NO_SECTION_YET];
    const added = changeLines(before, after, at);
    const section = timeSection(after, at, [...sectionChanges(old), ...added]);
    const spliced = spliceSection(old, section, SUPERPOWERS_CARD);
    if (!spliced.ok) throw new Refusal(EXIT_WRITE_FAILED, repairLine(spliced.why, call.plan));
    if (spliced.text !== old)
    {
        try { writeWhole(spot.real, spliced.text); }
        catch (e) { throw new Refusal(EXIT_WRITE_FAILED, repairLine(`cannot write (${codeOf(e) || e})`, call.plan)); }
    }
    return [...out, ...section.filter((l) => l.startsWith(TOTAL_ROW)), ...added];
}

function execute(argv: string[], cwd: string, env: NodeJS.ProcessEnv, now: () => Date): string[]
{
    const parsed = parseCall(argv);
    if ('refused' in parsed) throw new Refusal(EXIT_REFUSED, parsed.refused);
    const call = parsed.call;
    if (call.now !== null && env[TEST_NOW_ENV] !== TEST_NOW_ON) throw new Refusal(EXIT_REFUSED, WHY_NOW);
    const at = planTime(call.now === null ? now() : new Date(Date.parse(call.now)));
    const root = rootOf(cwd, env);
    if (existsSync(path.join(root, ...KIT_SCRIPT))) throw new Refusal(EXIT_REFUSED, WHY_KIT);
    const spot = locate(call.plan, cwd, root);
    // A first call refuses here, before any folder is made.
    if (!existsSync(spot.planFile))
    {
        const made = createPlan(fs.readFileSync(spot.real, 'utf8'), slugOfFile(spot.planFile), estimatesOf(call), at);
        if ('refused' in made) throw new Refusal(EXIT_REFUSED, made.refused);
    }
    try { fs.mkdirSync(spot.dir, { recursive: true }); }
    catch (e) { throw new Refusal(EXIT_WRITE_FAILED, `cannot make ${PLAN_FILE_FOLDER}: ${codeOf(e) || e}`); }
    if (path.relative(spot.top, realpathSync.native(spot.dir)).split(path.sep)[0] === '..') throw new Refusal(EXIT_REFUSED, `${PLAN_FILE_FOLDER} leads outside the project`);
    const lock = takeLock(`${spot.planFile}${LOCK_SUFFIX}`, PLAN_FILE_FOLDER);
    try { return locked(call, spot, at); }
    finally { removeQuiet(lock); }
}

// The engine as a function: never throws, never exits.
export function run(argv: string[], { now = () => new Date(), cwd = process.cwd(), env = process.env }: { now?: () => Date; cwd?: string; env?: NodeJS.ProcessEnv } = {}): Result
{
    try
    {
        const out = execute(argv, cwd, env, now);
        return { code: 0, out: out.length > 0 ? `${out.join('\n')}\n` : '', err: '' };
    }
    catch (e)
    {
        if (e instanceof Refusal) return { code: e.code, out: '', err: `plan-time: ${fold(e.line)}\n` };
        return { code: EXIT_WRITE_FAILED, out: '', err: `plan-time: ${fold(messageOf(e) || e)}\n` };
    }
}

if (IS_MAIN)
{
    const r = run(process.argv.slice(2));
    if (r.out) process.stdout.write(r.out);
    if (r.err) process.stderr.write(r.err);
    process.exitCode = r.code;
}
