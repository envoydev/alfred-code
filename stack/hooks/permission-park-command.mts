// The permission-park hook: a PermissionRequest hook (no matcher, every tool). While the user is away under a live auto-run, a
// prompt on the build allow list is answered with an allow, and any other is answered with a deny that names the call and
// leaves one row in the session's parked list, for the close to print under 'Left for you'. Outside that window it prints nothing.
// The order in main: read stdin; a payload that is no object, a Cursor host and the stack's own stand-down gates print nothing;
// then the facts, the decision, the answer. Every failure on the way ends in no output, so the prompt shows as today; no failure
// is ever an allow. A failed park row (no list can be written) still denies, with the plain text and no push line.
//
// Every sibling file is loaded through `require` inside the try, so a copy that lost one (a missing prelude included) ends in no
// output and exit 0, never in a crash.
//
// STACK HOOK GATES - they live in hook-prelude.mts, whose header lists them, never inlined in every hook. This is not a
// protective guard: `minimal`, a Cursor payload, a repo never set up, the csv opt-out and a copied twin stand it down.
import fs, { existsSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import type { Env, ParkFacts, ParkVerdict, Payload } from './permission-park-types.mts';

const ENTRY_FILE = fileURLToPath(new URL('./permission-park.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(ENTRY_FILE);
const require = createRequire(import.meta.url);

type Prelude = typeof import('./hook-prelude.mts');
type Constants = typeof import('./permission-park-constants.mts');
type Decide = typeof import('./permission-park-decide.mts');
type Effects = typeof import('./permission-park-effects.mts');
type Away = typeof import('./away-acts.mts');
type Prompts = typeof import('./away-acts-prompts.mts');

// The answer for a park; ALLOW_LINE names the page that gives both shapes.
const denyLine = (message: string): string => JSON.stringify({ hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'deny', message } } });

// What the away judge makes of a Bash call the build list does not take: an allow, a deny that names another way, or '' where
// it parks as before. An ask rule of the user's is never judged. A module that does not load, and a throw, give ''.
function judgedLine(payload: Payload, env: Env, facts: ParkFacts): string
{
    const command = (payload.tool_input as { command?: unknown } | null | undefined)?.command;
    if (facts.askRule || payload.tool_name !== 'Bash' || typeof command !== 'string') return '';
    try
    {
        const { ALLOW_LINE, HOOK } = require('./permission-park-constants.mts') as Constants;
        // The one command an approved plan's `Act:` line names, while the user is away.
        if ((require('./away-acts-plan.mts') as typeof import('./away-acts-plan.mts')).takeAct(payload, command, env)) return ALLOW_LINE;
        const { judgeAway } = require('./away-acts.mts') as Away;
        const judge = (tools: Parameters<Prompts['promptVerdict']>[1]): ReturnType<Prompts['promptVerdict']> =>
            (require('./away-acts-prompts.mts') as Prompts).promptVerdict({ payload, command, cwd: facts.cwd, facts }, tools);
        const said = judgeAway({ payload, guard: HOOK, kind: 'prompt', judge }, env);
        if (said.answer === 'way') return denyLine(`alfred-code ${HOOK}: not done this way while the user is away. ${said.way}`);
        return said.answer === 'pass' ? ALLOW_LINE : '';
    }
    catch { return ''; }
}

// The one JSON line for a verdict, or '' where the prompt is left to show. A park writes its row first; the push line joins the
// message only where the row says this is the run's first park. A sibling that does not load throws: the caller shows the prompt.
function answer(payload: Payload, verdict: ParkVerdict, env: Env, facts: ParkFacts): string
{
    if (verdict === 'none') return '';
    const { ALLOW_LINE, HOOK, parkMessage } = require('./permission-park-constants.mts') as Constants;
    if (verdict === 'allow') return ALLOW_LINE;
    const judged = judgedLine(payload, env, facts);
    if (judged) return judged;
    const prelude = require('./hook-prelude.mts') as Prelude;
    try
    {
        const { first, act } = prelude.parkAct(payload, { guard: HOOK, cls: 'routine', reason: 'parked for the user' }, env);
        return denyLine(parkMessage(act) + (first ? ` ${prelude.pushLine(act)}` : ''));
    }
    catch { return denyLine(parkMessage(prelude.actOf(payload))); }
}

function main(): void
{
    try
    {
        let payload: unknown;
        try { payload = JSON.parse(fs.readFileSync(0, 'utf8')); }
        catch { return; }
        if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) return;
        const prelude = require('./hook-prelude.mts') as Prelude;
        if (prelude.cursorStandDown(payload, ENTRY_FILE) || prelude.standDown('permission-park')) return;
        const { decide } = require('./permission-park-decide.mts') as Decide;
        const { gatherFacts } = require('./permission-park-effects.mts') as Effects;
        const facts = gatherFacts(payload as Payload, process.env);
        const line = answer(payload as Payload, decide(facts), process.env, facts);
        if (line) process.stdout.write(line);
    }
    catch { /* the prompt shows as today */ }
}

if (IS_MAIN) main();
