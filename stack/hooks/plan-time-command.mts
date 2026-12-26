// plan-time.js - keeps the `## Time` section of a superpowers plan (`docs/superpowers/plans/<date>-<topic>.md`) and the plan file
// alfred-mods reads (`.alfred-mods/plans/<slug>.json`, the kit's format) in a project with no claude-kit. An engine copied beside
// plan-status.js, not wired:
//   node .claude/hooks/plan-time.js <plan.md> [--estimate T<n>=<min>]... [--start T<n>] [--done T<n>] [--skip T<n>] [--add '<title>=<min>'] [--waited T<n>]
// Exit codes: 0 written or nothing to change; 2 refused (usage, a rule, a path, a step that does not fit); 3 the plan file is
// not a plan file; 4 a write failed (the repair line says what to run). The section's rules are plan-status-time.mts's.
import { existsSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Refusal, fold, messageOf } from './plan-status-call.mts';
import { EXIT_OK, EXIT_REFUSED, EXIT_WRITE_FAILED, TOTAL_LABEL } from './plan-status-constants.mts';
import type { Result } from './plan-status-model.mts';
import { exists, removeQuiet, rootOf } from './plan-status-store.mts';
import { changeLines, sectionChanges, spliceSection, timeSection } from './plan-status-time.mts';
import { MS_SUFFIX, NO_SECTION_YET, PLAN_FILE_EXTENSION, PLAN_FILE_FOLDER, SUPERPOWERS_CARD, TEST_NOW_ENV, TEST_NOW_ON, WHY_KIT, WHY_NOW } from './plan-time-constants.mts';
import { documentText, kitKeepsTimes, locate, lockPlanFile, readPlanFile, writeDocument, writePlanFile } from './plan-time-effects.mts';
import { applyFlags, createPlan, flagLine, parseCall, repairLine, statusOf, waitedIds } from './plan-time-steps.mts';
import type { Call, PlanFile, Spot } from './plan-time-types.mts';

const ENTRY_FILE = fileURLToPath(new URL('./plan-time.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(ENTRY_FILE);

// The plan file's time: UTC, to the second, as the kit writes it.
const planTime = (date: Date): string => date.toISOString().replace(MS_SUFFIX, 'Z');

// The plan file of a first call, its estimates from the call's own flags.
function firstPlan(text: string, call: Call, spot: Spot, at: string): PlanFile
{
    const estimates = new Map(call.flags.flatMap((f) => (f.kind === 'estimate' ? [[f.id, f.min] as [string, number]] : [])));
    const made = createPlan(text, path.basename(spot.planFile, PLAN_FILE_EXTENSION), estimates, at);
    if ('refused' in made) throw new Refusal(EXIT_REFUSED, made.refused);
    return made.plan;
}

// One call under the plan file's lock: read, apply the flags, write the plan file whole, then the section.
function locked(call: Call, spot: Spot, at: string): string[]
{
    const old = documentText(spot);
    const existing = readPlanFile(spot.planFile);
    const plan = existing ?? firstPlan(old, call, spot, at);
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
        writePlanFile(spot, applied.plan);
    if (!applied.plan.steps.some((s) => typeof s.startedAt === 'string')) return [...out, NO_SECTION_YET];
    const added = changeLines(before, after, at);
    const section = timeSection(after, at, [...sectionChanges(old), ...added]);
    const spliced = spliceSection(old, section, SUPERPOWERS_CARD);
    if (!spliced.ok) throw new Refusal(EXIT_WRITE_FAILED, repairLine(spliced.why, call.plan));
    if (spliced.text !== old) writeDocument(spot, spliced.text, call.plan);
    return [...out, ...section.filter((l) => l.startsWith(`| ${TOTAL_LABEL} `)), ...added];
}

function execute(argv: string[], cwd: string, env: NodeJS.ProcessEnv, now: () => Date): string[]
{
    const parsed = parseCall(argv);
    if ('refused' in parsed) throw new Refusal(EXIT_REFUSED, parsed.refused);
    const call = parsed.call;
    if (call.now !== null && env[TEST_NOW_ENV] !== TEST_NOW_ON) throw new Refusal(EXIT_REFUSED, WHY_NOW);
    const at = planTime(call.now === null ? now() : new Date(Date.parse(call.now)));
    const root = rootOf(cwd, env);
    if (kitKeepsTimes(root)) throw new Refusal(EXIT_REFUSED, WHY_KIT);
    const spot = locate(call.plan, cwd, root);
    // A first call refuses here, before any folder is made.
    if (!exists(spot.planFile)) firstPlan(documentText(spot), call, spot, at);
    const lock = lockPlanFile(spot);
    try { return locked(call, spot, at); }
    finally { removeQuiet(lock); }
}

// The engine as a function: never throws, never exits.
function run(argv: string[], { now = () => new Date(), cwd = process.cwd(), env = process.env }: { now?: () => Date; cwd?: string; env?: NodeJS.ProcessEnv } = {}): Result
{
    try
    {
        const out = execute(argv, cwd, env, now);
        return { code: EXIT_OK, out: out.length > 0 ? `${out.join('\n')}\n` : '', err: '' };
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
