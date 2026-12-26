// The four modes of the skill-comply command line - check, grade, compare and replay - each as its exit code.
import path from 'node:path';
import { levelProblem, parseFlags, picked, replayFlagProblem } from './cli-arguments.mts';
import { DEFAULT_BUDGET_USD, EXIT, USAGE } from './cli-constants.mts';
import { freshOut, gradeArm, readTranscript } from './cli-effects.mts';
import { compareArms } from './compare.mts';
import { LEVELS } from './constants.mts';
import { checkExpectation, listSkills, loadExpectation, runLive } from './effects.mts';
import { formatCompare, formatGrade } from './format.mts';
import { grade } from './graders.mts';
import { replayPlan } from './replay-plan.mts';
import { formatPlan } from './replay.mts';
import type { Command, Comparison, Flags, LoadedExpectation } from './types.mts';
import { isStackSource } from '../core/stack-source.mts';

function refuse(problem: string): number { console.error(`skill-comply: ${problem}`); return EXIT.usage; }
function failed(err: unknown): number { console.error(`skill-comply: ${(err as Error).message}`); return EXIT.failed; }

function check(pos: string[]): number
{
    const skills = pos.length ? pos : listSkills();
    if (!skills.length) { console.error('skill-comply: no expectation files under meta/skill-comply/'); return EXIT.failed; }
    let bad = 0;
    for (const s of skills)
    {
        let problems: string[];
        try { problems = checkExpectation(loadExpectation(s)); }
        catch (err) { problems = [(err as Error).message]; }
        bad += problems.length;
        console.log(problems.length ? problems.map((p) => `FAIL ${p}`).join('\n') : `ok   ${s}`);
    }
    return bad ? EXIT.failed : 0;
}

function gradeOne(pos: string[], flags: Flags): number
{
    const [expectArg, transcriptArg] = pos;
    if (pos.length !== 2 || expectArg === undefined || transcriptArg === undefined) { console.error(USAGE); return EXIT.usage; }
    if (flags.level !== undefined && !LEVELS.includes(flags.level)) { console.error(`skill-comply: --level must be one of ${LEVELS.join(', ')}`); return EXIT.usage; }
    let exp: LoadedExpectation;
    let text: string;
    try
    {
        exp = loadExpectation(expectArg);
        text = readTranscript(transcriptArg);
    }
    catch (err) { console.error(`skill-comply: ${(err as NodeJS.ErrnoException).code === 'ENOENT' ? `cannot read ${transcriptArg}` : (err as Error).message}`); return EXIT.failed; }
    const problems = checkExpectation(exp);
    if (problems.length) { console.error(problems.map((p) => `skill-comply: ${p}`).join('\n')); return EXIT.failed; }
    const r = grade(exp.data, text, { level: flags.level });
    if (r.events === 0) { console.error(`skill-comply: ${transcriptArg} holds no tool call or assistant text (${r.unreadable} unreadable line(s)) - a failed or empty run, not a grade`); return EXIT.failed; }
    console.log(flags.json ? JSON.stringify(r, null, 2) : formatGrade(r));
    return 0;
}

function compare(pos: string[], flags: Flags): number
{
    const [beforeDir, afterDir] = pos;
    if (pos.length !== 2 || beforeDir === undefined || afterDir === undefined) { console.error(USAGE); return EXIT.usage; }
    const skills = picked(flags.skill, listSkills());
    const levels = picked(flags.level, LEVELS);
    const problem = levelProblem(levels);
    if (problem) return refuse(problem);
    let c: Comparison;
    try
    {
        const stepIds = Object.fromEntries(skills.map((s) => [s, loadExpectation(s).data.steps.map((x) => x.id)]));
        c = compareArms(gradeArm(beforeDir, skills, levels), gradeArm(afterDir, skills, levels), stepIds);
    }
    catch (err) { return failed(err); }
    console.log(formatCompare(c));
    return c.verdict === 'HOLDS' ? 0 : EXIT.failed;
}

function replay(flags: Flags): number
{
    if (!flags['dry-run'] && !flags.live)
        return refuse('a replay starts billed nested sessions - pass --dry-run to print the commands, --live to run them (only on the user\'s word)');
    const skills = picked(flags.skill, listSkills());
    const levels = picked(flags.level, LEVELS);
    const budget = flags['max-budget-usd'] ?? DEFAULT_BUDGET_USD;
    const problem = levelProblem(levels) ?? replayFlagProblem(flags, String(budget));
    if (problem) return refuse(problem);
    const out = path.resolve(flags.out || freshOut());
    let cmds: Command[];
    try
    {
        for (const s of skills)
        {
            const problems = checkExpectation(loadExpectation(s));
            if (problems.length) throw new Error(problems.join('\n'));
        }
        if (flags.source && !isStackSource(flags.source))
            throw new Error(`--source ${flags.source} is not a stack source (no scripts/install/alfred-code.js)`);
        cmds = replayPlan({ skills, levels, source: flags.source, out, model: flags.model, budget, claude: flags.claude || 'claude', effort: flags.effort, tokenKeychain: flags['token-keychain'], tokenEnv: flags['token-env'] });
    }
    catch (err) { return failed(err); }
    if (flags['dry-run'])
    {
        process.stdout.write(formatPlan(cmds, { skills, levels, budget }));
        return 0;
    }
    try { runLive(cmds); }
    catch (err) { return failed(err); }
    return 0;
}

export function run(argv: string[]): number
{
    const [mode, ...rest] = argv;
    let parsed: ReturnType<typeof parseFlags>;
    try { parsed = parseFlags(rest); }
    catch (err) { return refuse(`${(err as Error).message}\n${USAGE}`); }
    const { flags, pos } = parsed;
    if (mode === 'check') return check(pos);
    if (mode === 'grade') return gradeOne(pos, flags);
    if (mode === 'compare') return compare(pos, flags);
    if (mode === 'replay') return replay(flags);
    console.error(USAGE);
    return EXIT.usage;
}
