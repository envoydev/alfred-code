// plan-status.js - THE ONE WRITER OF A PLAN FOLDER'S status.json (PF1 D7, D8, D10; an engine copied beside layout.mts,
// not wired). A plan is a folder `<docs root>/work/plans/<id>/` holding `<id>.md`; this engine keeps `status.json`
// beside it - the gate, the approval and the build's progress - so a reader never parses the Markdown for them.
//   node .claude/hooks/plan-status.js <verb> --plan <id or path> [flags]    labelled values on stdin (a heredoc)
// Exit codes: 0 written or nothing to change; 2 refused (usage, a rule, an unknown task); 3 the file on disk is not a
// schema 1 status file; 4 the write could not be made. Never 1: an unexpected throw is exit 4. The whole file goes to
// a temp file in the same folder, then a rename over status.json, under a lock (D8). The contract it writes to is
// docs/plan-folder-contract.md; tests/plan-contract.test.mts holds the two together.
//
// The hooks load this module for the readers below: its re-exports are the engine's public face, and a name nothing outside
// the engine uses is not on it.
import fs, { existsSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as layout from './layout.mts';
import { Refusal, fold, labelFlags, messageOf, needPlan, parseArgs } from './plan-status-call.mts';
import { EXIT_REFUSED, EXIT_WRITE_FAILED, LABEL_FLAGS, LABEL_OPENS_RE, STDIN_VERBS, TAKES, VERBS } from './plan-status-constants.mts';
import type { Ctx, Handler, Result } from './plan-status-model.mts';
import { verbSync } from './plan-status-mutate.mts';
import { stamp } from './plan-status-shape.mts';
import { resolvePlan, rootOf } from './plan-status-store.mts';
import { verbAddTask, verbApprove, verbBlock, verbComplete, verbConformance, verbCursor, verbDecide, verbDeviate, verbDone, verbDrop, verbFail, verbGate, verbRedesign, verbReopen, verbStart } from './plan-status-verbs.mts';
import { verbCheck, verbList, verbPage, verbResume, verbShow } from './plan-status-view.mts';

export type { PlanRef, ReadResult, Resolved, Result, Status, Task } from './plan-status-model.mts';
export { CAPS, KEYS, MAX_BYTES, RESUME_MAX_CHARS, STATUSES, TASK_KEYS, TIME_RE, VERBS } from './plan-status-constants.mts';
export { parseCall, parseStdin } from './plan-status-call.mts';
export { counts, parseCards, resumeText } from './plan-status-plan.mts';
export { emptyStatus, stamp, validate } from './plan-status-shape.mts';
export { readStatus, resolvePlan, writeWhole } from './plan-status-store.mts';

const ENTRY_FILE = fileURLToPath(new URL('./plan-status.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(ENTRY_FILE);

// The verbs this engine answers, each by its handler.
const HANDLERS: Record<string, Handler> = {
    sync: (ctx) => verbSync(needPlan(ctx), ctx),
    gate: (ctx) => verbGate(needPlan(ctx), ctx),
    approve: (ctx) => verbApprove(needPlan(ctx), ctx),
    redesign: (ctx) => verbRedesign(needPlan(ctx), ctx),
    cursor: (ctx) => verbCursor(needPlan(ctx), ctx),
    decide: (ctx) => verbDecide(needPlan(ctx), ctx),
    deviate: (ctx) => verbDeviate(needPlan(ctx), ctx),
    conformance: (ctx) => verbConformance(needPlan(ctx), ctx),
    complete: (ctx) => verbComplete(needPlan(ctx), ctx),
    start: (ctx) => verbStart(needPlan(ctx), ctx),
    done: (ctx) => verbDone(needPlan(ctx), ctx),
    block: (ctx) => verbBlock(needPlan(ctx), ctx),
    fail: (ctx) => verbFail(needPlan(ctx), ctx),
    reopen: (ctx) => verbReopen(needPlan(ctx), ctx),
    'add-task': (ctx) => verbAddTask(needPlan(ctx), ctx),
    drop: (ctx) => verbDrop(needPlan(ctx), ctx),
    show: (ctx) => verbShow(needPlan(ctx), ctx),
    resume: (ctx) => verbResume(needPlan(ctx)),
    check: (ctx) => verbCheck(ctx),
    list: (ctx) => verbList(ctx),
    page: (ctx) => verbPage(ctx),
};

// The engine as a function: never throws, never exits.
export function run(argv: string[], { now = () => new Date(), stdin = '', cwd = process.cwd(), env = process.env }: { now?: () => Date; stdin?: string; cwd?: string; env?: NodeJS.ProcessEnv } = {}): Result
{
    const lines = (out: string[] | undefined): string => (out && out.length ? `${out.join('\n')}\n` : '');
    try
    {
        const [verb, ...args] = argv;
        const all = [...VERBS.write, ...VERBS.read];
        if (!verb) throw new Refusal(EXIT_REFUSED, `no verb - one of ${all.join(', ')}`);
        if (!HANDLERS[verb]) throw new Refusal(EXIT_REFUSED, `unknown verb '${verb}'`);
        const taken = labelFlags(verb, args, stdin);
        const { flags, rest } = parseArgs(taken.args);
        if (rest.length)
        {
            const m = LABEL_OPENS_RE.exec(rest[0] ?? '');
            const hint = m && (LABEL_FLAGS[verb] || []).includes(m[1] ?? '') ? ` - pass ${m[1]}: on stdin or as --${m[1]} <text>` : '';
            throw new Refusal(EXIT_REFUSED, `${verb} takes no argument '${rest[0]}'${hint}`);
        }
        const takes = TAKES[verb];
        if (!takes) throw new Refusal(EXIT_REFUSED, `unknown verb '${verb}'`);
        for (const f of Object.keys(flags)) if (!takes.flags.includes(f)) throw new Refusal(EXIT_REFUSED, `${verb} takes no --${f}`);
        if (verb === 'check' && Boolean(flags.plan) === Boolean(flags.all)) throw new Refusal(EXIT_REFUSED, 'check needs --plan <ref> or --all');
        for (const f of takes.need) if (flags[f] === undefined) throw new Refusal(EXIT_REFUSED, `${verb} needs --${f} <${f === 'plan' ? 'ref' : 'id'}>`);
        const ctx: Ctx = { verb, flags, stdin: taken.stdin, cwd, env, at: stamp(now()), root: rootOf(cwd, env) };
        // `page` resolves its own ref, since it reads a flat plan too (spec D2)
        if (flags.plan !== undefined && verb !== 'page')
        {
            const plan = resolvePlan(flags.plan, { cwd, env });
            if (!plan.ok) throw new Refusal(EXIT_REFUSED, plan.why);
            ctx.plan = plan;
        }
        const r = HANDLERS[verb](ctx);
        return { code: r.code, out: lines(r.out), err: r.err ? `${r.err}\n` : '' };
    }
    catch (e)
    {
        if (e instanceof Refusal) return { code: e.code, out: '', err: `plan-status: ${fold(e.line)}\n` };
        return { code: EXIT_WRITE_FAILED, out: '', err: `plan-status: ${fold(messageOf(e) || e)}\n` };
    }
}

// What the CLI hands a verb as stdin: a pipe or a file for a verb that reads one, never a terminal - a read of a
// terminal waits for Ctrl-D, and approve --mode or block are valid with nothing piped.
export function stdinFor(argv: string[], { isTTY, read }: { isTTY: boolean | undefined; read: () => string }): string
{
    if (argv[0] === undefined || !STDIN_VERBS.includes(argv[0]) || isTTY) return '';
    try { return read(); }
    catch { return ''; }
}

if (IS_MAIN)
{
    const argv = process.argv.slice(2);
    const stdin = stdinFor(argv, { isTTY: process.stdin.isTTY, read: () => fs.readFileSync(0, 'utf8') });
    try { layout.applyVariables(process.env.CLAUDE_PROJECT_DIR || layout.projectRootOf(process.cwd()).checkout); }
    catch { /* the defaults stand */ }
    const r = run(argv, { stdin });
    if (r.out) process.stdout.write(r.out);
    if (r.err) process.stderr.write(r.err);
    process.exitCode = r.code;
}
