// installer-managed - update overwrites local edits; put project policy in a separate hook file.
//
// THE FILE-GUARD DISPATCHER (2.1.5 M3). The shell route runs as one process since R11 (shell-guards.js); the file
// tools still spawned one node process per guard - a Read paid the read guard, the secret guard and docs-session,
// an Edit or a Write the config guard, the cross-project guard and docs-session (preferences-session too, since
// 2026-10-21) - each through a shell, and a bare
// node start alone costs ~30ms on macOS and ~90-130ms on a Windows guest (measured, R11 and the 2026-09-29 hooks
// audit). This hook is the ONE process for all of them, on shell-guards.js's in-process runtime: each guard runs
// as its own main module with its own gates, its own ledger row and its own fail-open, and the verdicts merge the
// way Claude Code merges the same guards wired as separate hooks (`combine` in shell-guards-merge.mts, by
// the rules the header of shell-guards-command.mts states). Every guard's block goes through the prelude's askOrBlock: an ask where a person can answer, a deny
// (exit 2 only on Cursor) where nobody can. A PROTECTIVE guard (the secret guard, on a Read or a Grep) runs first and its
// deny is answered at once; its ask lets every later guard judge the call, so the one prompt names every harm.
//
// Each guard runs only for the tools its own manifest row named - the table below, which the manifest's rows are
// held to (tests/shell-guards-file-guards.test.mts) - so a guard never judges a tool it was never wired on. instrument-tool-
// usage is not here: it is wired on every tool (`.*`).
//
// STACK HOOK GATES - they live in hook-prelude.mts, whose header lists them; each guard runs its own.
// The dispatcher's one is GATE 2 for itself: a project that wires the copied dispatcher (the hooks
// copy route) is judged by that copy, so the plugin's steps aside - yieldToCopiedTwin('file-guards').
import fs, { existsSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const ENTRY_FILE = fileURLToPath(new URL('./file-guards.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(ENTRY_FILE);
const require = createRequire(import.meta.url);

// The members of hook-prelude.mts and shell-guards-command.mts this file reads.
interface Prelude
{
    useSession?: (session: string | undefined) => void;
    yieldToCopiedTwin: (hook: string, env: undefined, call: { event: string; tool: string; session: string | undefined }) => boolean;
    askOrBlock: (input: Record<string, unknown>, reason: unknown, opts: { guard: string; cls: string; forceDeny: boolean }) => string;
    blockExitCode: (input: unknown, decision: unknown) => number;
    standDown: (hook: string) => boolean;
}
interface GuardResult { guard: string }
interface Verdict { code: number; stdout: string; stderr: string }
interface ShellGuards
{
    runGuard: (file: string, stdin: Buffer) => Promise<GuardResult>;
    isDenied: (result: GuardResult) => boolean;
    lateRefusal: (stdin: Buffer, self: string, at: string, results: GuardResult[], spent: Record<string, number>) => GuardResult | null;
    unjudged: (stdin: Buffer, result: GuardResult, protective: ReadonlySet<string>) => GuardResult | null;
    combine: (results: GuardResult[]) => Verdict;
    exitWithVerdict: (verdict: Verdict) => void;
}
interface WiringRow { file?: string; matcher?: string; args?: string }
interface ToolPayload { tool_name?: unknown; tool_input?: unknown; session_id?: unknown; agent_id?: unknown }

// [guard, the tools its own manifest row matches], in the manifest's order.
export const GUARDS: [string, string[]][] = [
    ['guard-read-whole-file', ['Read']],
    ['guard-secret-value', ['Read', 'Grep']],
    ['guard-data-class', ['Read']],
    ['guard-fresh-session-start', ['Write', 'Edit', 'MultiEdit', 'NotebookEdit']],
    ['guard-config-protection', ['Write', 'Edit', 'MultiEdit', 'NotebookEdit']],
    // an edit that changes layout alone
    ['guard-layout-edit', ['Edit', 'MultiEdit']],
    // the read half (2026-11-26) takes Read, Grep and Glob: a read past the workspace asks first
    ['guard-cross-project-write', ['Write', 'Edit', 'MultiEdit', 'NotebookEdit', 'Read', 'Grep', 'Glob']],
    // no Glob on the rest: a Glob is no read of a section and no write, so docs-session did nothing on it but cost a process
    // per call (deep hooks review 2026-10-16); only the cross-project guard judges one
    ['docs-session', ['Read', 'Edit', 'Write', 'MultiEdit', 'NotebookEdit', 'Grep']],
    ['preferences-session', ['Read', 'Edit', 'Write', 'MultiEdit', 'NotebookEdit', 'Grep']],
    // the rule loader's touch record and edit-time reminder (layered native rules, 2026-11-24)
    ['rules-session', ['Read', 'Edit', 'Write', 'MultiEdit', 'NotebookEdit']],
];
export const NAMES = GUARDS.map(([g]) => g);
// Half of the row's own limit (20s per guard, scripts/install/settings-hook-table.mts): past it, counted from the process
// start, no further guard runs and the call is refused (shell-guards-merge.mts lateRefusal).
export const DEADLINE_MS = 10000 * GUARDS.length;
export const TOOLS = new Map(GUARDS);
export const SELF = 'file-guards';
// Every file tool, in one order, so a matcher built from any set of guards reads the same way.
const TOOL_ORDER = ['Read', 'Edit', 'Write', 'MultiEdit', 'NotebookEdit', 'Grep', 'Glob'];
export const MATCHER = TOOL_ORDER.join('|');
export const PROTECTIVE = new Set(['guard-secret-value']);
// The order the guards RUN in: the protective ones first, so a guard stalling past the budget can never drop their
// verdict (a timed-out command hook's output is discarded - code.claude.com/docs/en/hooks, 'Timeouts' - so under this
// hook's onFailure "block" the call is refused with the timeout notice alone, and where the host drops that key it runs),
// the rest in the manifest's order. The answer still lists every message in the manifest's order.
export const RUN_ORDER = [...NAMES.filter((g) => PROTECTIVE.has(g)), ...NAMES.filter((g) => !PROTECTIVE.has(g))];
const matcherFor = (names: string[]): string => TOOL_ORDER.filter((t) => names.some((g) => TOOLS.get(g)?.includes(t))).join('|');

// ---- the wiring ---------------------------------------------------------------------------------
// The manifest keeps each guard's own file-tool row - the catalog the walk selects from and the csv names.
// Both generators fold those rows into ONE dispatcher row at the place of the first, on the tools the folded
// guards match. A row folds only when every tool it names is one its guard's table entry names, with no args.
// The copy route passes `listGuards`: a strict subset is named in the wiring's args, so a guard the selection
// left out is not run even while an older install's copy of its file is still on disk.
export function wiringRows(rows: (string | WiringRow)[] | null | undefined, { listGuards = false }: { listGuards?: boolean } = {}): string[]
{
    const out: string[] = [];
    const picked = new Set();
    let at = -1;
    for (const row of rows || [])
    {
        const fields: WiringRow = typeof row === 'string' ? {} : row;
        const [file = '', matcher = '', args = ''] = String(fields.file ?? row).split('::');
        const m = fields.matcher ?? matcher;
        const a = fields.args ?? args;
        const name = String(fields.file ?? file).replace(/\.js$/, '');
        const tools = String(m || '').split('|');
        if (TOOLS.has(name) && m && !m.startsWith('@') && !String(a || '').trim() && tools.every((t) => TOOLS.get(name)?.includes(t)))
        {
            if (at < 0) at = out.length;
            picked.add(name);
            continue;
        }
        out.push(typeof row === 'string' ? row : `${row.file}::${m}${a ? `::${a}` : ''}`);
    }
    if (at < 0) return out;
    const names = NAMES.filter((g) => picked.has(g));
    const list = listGuards && names.length < NAMES.length ? `::${names.join(' ')}` : '';
    out.splice(at, 0, `${SELF}.js::${matcherFor(names)}${list}`);
    return out;
}

// ---- the hook -----------------------------------------------------------------------------------
// Whether the csv opt-out has switched the guard off (the profile never stands down a protective guard); a prelude that did not load leaves it on.
function stoodDown(guard: string): boolean
{
    try { return (require('./hook-prelude.mts') as Prelude).standDown(guard); }
    catch { return false; }
}

// Whether an edit's file can switch a guard off: the entry's own list (file-guards.js askWithoutCommand), which stands there too since that
// one runs where this file did not load.
const WATCHED = /(?:^|[\\/])(?:\.(?:claude|cursor)[\\/](?:settings(?:\.local)?\.json$|hooks(?:\.json$|[\\/]))|managed-settings(?:\.json$|\.d[\\/])|\.alfred[\\/](?:\.?variables|workspace\.json$|\.sensitive-paths$|stack(?:[\\/]rules(?:[\\/]|$)|$)))/i;
function switchesGuards(call: ToolPayload): boolean
{
    const input = (call.tool_input && typeof call.tool_input === 'object' ? call.tool_input : {}) as { file_path?: unknown; notebook_path?: unknown };
    const file = String(input.file_path || input.notebook_path || '');
    const account = process.env.CLAUDE_CONFIG_DIR;
    return WATCHED.test(file) || Boolean(account && path.resolve(file) === path.resolve(account, 'settings.json'));
}

// The runtime the guards run on (shell-guards-command.mts) did not load, so nothing judged the call. A call a PROTECTIVE guard
// judges asks (a seat's is denied), and so does an edit of a file that can switch a guard off, the config guard's matter under every
// stand-down; any other call passes, as a crashed hook's does. Never returns.
function askWithoutRuntime(call: ToolPayload, guards: string[]): never
{
    const protectedGuard = guards.find((g) => (g === 'guard-config-protection' ? switchesGuards(call) : PROTECTIVE.has(g) && !stoodDown(g)));
    let code = 0;
    if (protectedGuard !== undefined)
    {
        const text = `${protectedGuard} could not finish its check (the runtime beside it did not load), so this call was not judged.`;
        code = 2;
        try
        {
            const gates = require('./hook-prelude.mts') as Prelude;
            const input = call as Record<string, unknown>;
            code = gates.blockExitCode(input, gates.askOrBlock(input, text, { guard: protectedGuard, cls: 'critical', forceDeny: Boolean(call.agent_id) }));
        }
        catch { try { process.stderr.write(`alfred-code ${SELF}: ${text}\n`); } catch { /* no stderr */ } }
    }
    process.exit(code); // guard-ask: blockCall exit
}

async function main(): Promise<void>
{
    let stdin: Buffer;
    try { stdin = fs.readFileSync(0); }
    catch { stdin = Buffer.alloc(0); }
    // Which tool this is decides which guards judge it; a payload with no readable tool is judged by none, the
    // answer each guard gave it alone (they all fail open on it).
    let tool = '';
    let session: string | undefined;
    let call: ToolPayload = {};
    try
    {
        const payload: ToolPayload = JSON.parse(stdin.toString('utf8')) || {};
        call = payload;
        tool = String(payload.tool_name || '');
        session = typeof payload.session_id === 'string' && payload.session_id ? payload.session_id : undefined;
    }
    catch { tool = ''; }
    // GATE 2 per call (HK-02): the copy's wiring must fire on THIS tool, so a copy wired on fewer tools than the plugin row
    // leaves the rest to the plugin, never to nobody - and was wired when this session began (E1-3, useSession).
    try
    {
        const prelude = require('./hook-prelude.mts') as Prelude;
        if (prelude.useSession) prelude.useSession(session);
        if (prelude.yieldToCopiedTwin(SELF, undefined, { event: 'PreToolUse', tool, session })) process.exit(0);
    }
    catch { /* an install without the prelude runs every guard */ }
    const named = process.argv.slice(2).filter((a) => NAMES.includes(a));
    const guards = (named.length ? RUN_ORDER.filter((g) => named.includes(g)) : RUN_ORDER).filter((g) => TOOLS.get(g)?.includes(tool));
    let shell: ShellGuards;
    try { shell = require(path.join(import.meta.dirname, 'shell-guards-command.mts')) as ShellGuards; }
    catch { askWithoutRuntime(call, guards); }
    // an empty or cut copy loads with nothing in it
    if ((shell as { LOADED_WHOLE?: boolean }).LOADED_WHOLE !== true) askWithoutRuntime(call, guards);
    const results: GuardResult[] = [];
    // A mode command held during the turn is applied before the first guard reads a mode; a failure says nothing.
    try
    {
        const held = (require('./mode-queue.mts') as { queuedResult(stdin: Buffer): GuardResult | null }).queuedResult(stdin);
        if (held) results.push(held);
    }
    catch { /* the guards judge the call */ }
    const spent: Record<string, number> = {};
    for (const g of guards)
    {
        const at = performance.now();
        if (at > DEADLINE_MS)
        {
            const refusal = shell.lateRefusal(stdin, SELF, g, results, spent);
            if (refusal) results.push(refusal);
            break;
        }
        const ran = await shell.runGuard(path.join(import.meta.dirname, `${g}.js`), stdin);
        spent[g] = Math.round(performance.now() - at);
        const r = shell.unjudged(stdin, ran, PROTECTIVE) ?? ran; // a protective guard that gave no answer judged nothing: an ask, never a pass
        results.push(r);
        // A protective deny is a correct answer alone, so it is answered now (shell-guards.js, 2.1.5 M2); an ask is not.
        if (PROTECTIVE.has(g) && shell.isDenied(r)) break;
    }
    shell.exitWithVerdict(shell.combine(results.sort((a, b) => NAMES.indexOf(a.guard.replace(/\.js$/, '')) - NAMES.indexOf(b.guard.replace(/\.js$/, '')))));
}

// main starts after this file has been read to its end, so a copy cut short never has it reading the payload the fallback needs.
// The LAST statement sets the marker, which the entry asks for and `ran` waits for (shell-guards-command.mts).
export let LOADED_WHOLE = false;
export const ran: Promise<void> | undefined = IS_MAIN ? Promise.resolve().then(() => (LOADED_WHOLE ? main() : undefined)).catch((err: unknown) => { process.stderr.write(`${err instanceof Error ? err.stack : String(err)}\n`); process.exit(1); }) : undefined;
LOADED_WHOLE = true;
