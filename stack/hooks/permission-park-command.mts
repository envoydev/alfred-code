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
import type { ParkFacts, ParkVerdict } from './permission-park-types.mts';

const ENTRY_FILE = fileURLToPath(new URL('./permission-park.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(ENTRY_FILE);
const require = createRequire(import.meta.url);

type Payload = Record<string, unknown>;
type Prelude = typeof import('./hook-prelude.mts');
type Constants = typeof import('./permission-park-constants.mts');
type Decide = typeof import('./permission-park-decide.mts');
type Effects = typeof import('./permission-park-effects.mts');
type Shell = typeof import('./permission-park-shell.mts');

// The answer for allow, as code.claude.com/docs/en/hooks gives it under 'PermissionRequest decision control'.
const ALLOW_LINE = JSON.stringify({ hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'allow' } } });
const denyLine = (message: string): string => JSON.stringify({ hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'deny', message } } });

// The scratchpad hint for a parked Bash call, else ''.
function scratchHint(payload: Payload, facts: ParkFacts | undefined): string
{
    const command = (payload.tool_input as { command?: unknown } | null | undefined)?.command;
    if (!facts || payload.tool_name !== 'Bash' || typeof command !== 'string') return '';
    const { onlyScratchDelete } = require('./permission-park-shell.mts') as Shell;
    const text = (value: unknown): string => (typeof value === 'string' ? value : '');
    if (!onlyScratchDelete(command, facts, text(payload.session_id), text(payload.scratchpad_dir))) return '';
    return (require('./permission-park-constants.mts') as Constants).SCRATCH_DELETE_HINT;
}

// The one JSON line for a verdict, or '' where the prompt is left to show. A park writes its row first; the push line joins the
// message only where the row says this is the run's first park. A sibling that does not load throws: the caller shows the prompt.
export function answer(payload: Payload, verdict: ParkVerdict, env: NodeJS.ProcessEnv, facts?: ParkFacts): string
{
    if (verdict === 'allow') return ALLOW_LINE;
    if (verdict !== 'park') return '';
    const prelude = require('./hook-prelude.mts') as Prelude;
    const { HOOK, parkMessage } = require('./permission-park-constants.mts') as Constants;
    try
    {
        const { first, act } = prelude.parkAct(payload, { guard: HOOK, cls: 'routine', reason: 'parked for the user' }, env);
        return denyLine(parkMessage(act) + scratchHint(payload, facts) + (first ? ` ${prelude.pushLine(act)}` : ''));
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
