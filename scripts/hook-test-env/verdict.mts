// What a hook run decided and said, read the way Claude Code reads it.
import { ASK_REASON_MARK } from './constants.mts';
import type { HookOutput, HookRun, LegacyBlocked, Verdict } from './types.mts';

// Text that opens with `{` and is not one object throws: two JSON objects read as no decision in Claude Code.
function hookOutputOf(r: HookRun): HookOutput
{
    const out = String(r.stdout ?? '').trim();
    if (out === '' || out[0] !== '{') return {};
    let parsed: { hookSpecificOutput?: HookOutput } | null;
    try { parsed = JSON.parse(out); } catch { throw new Error('stdout is not one JSON object'); }
    return (parsed && parsed.hookSpecificOutput) || {};
}

/**
 * What a hook run decided, as one word.
 * @param r - A spawnSync result (`status`) or a dispatcher's result (`code`).
 * @returns 2 for an exit 2, `ask` or `deny` as stdout gives it, else 0.
 * @throws An Error with the stderr text on any other exit code, and on stdout that opens as JSON and is not one object.
 */
export function verdictOf(r: HookRun): Verdict
{
    const exit = r.status ?? r.code;
    if (exit === 2) return 2;
    if (typeof exit === 'number' && exit !== 0) throw new Error(`the hook exited ${exit}, neither an answer nor a block: ${String(r.stderr ?? '')}`);
    const decision = hookOutputOf(r).permissionDecision;
    return decision === 'ask' || decision === 'deny' ? decision : 0;
}

/** The text the model gets from a block: an ask's additionalContext, a deny's reason, an exit 2's stderr; '' for a pass. */
export function blockText(r: HookRun): string
{
    const verdict = verdictOf(r);
    if (verdict === 2) return String(r.stderr ?? '');
    if (verdict === 'ask') return String(hookOutputOf(r).additionalContext ?? '');
    return verdict === 'deny' ? String(hookOutputOf(r).permissionDecisionReason ?? '') : '';
}

/** The text the user sees on an ask; '' for any other verdict. */
export const askText = (r: HookRun): string => (verdictOf(r) === 'ask' ? String(hookOutputOf(r).permissionDecisionReason ?? '') : '');

/**
 * A block as the suites written before guards asked read it: an ask or a deny becomes exit 2 with the full reason on stderr and
 * nothing on stdout. For the many cases that pin what a guard refuses; the ask and the deny have cases of their own.
 */
export function legacyBlock<R extends HookRun>(r: R): R | LegacyBlocked<R>
{
    const verdict = verdictOf(r);
    if (verdict !== 'ask' && verdict !== 'deny') return r;
    const text = blockText(r);
    const at = verdict === 'ask' ? text.indexOf(ASK_REASON_MARK) : -1;
    return { ...r, status: 2, stdout: '', stderr: at < 0 ? text : text.slice(at + ASK_REASON_MARK.length) };
}

/** A run with `status` as the one-word decision and, for an ask or a deny, `stderr` as the guard's own reason. */
export function verdictResult<R extends HookRun>(r: R): Omit<R, 'status' | 'stderr'> & { status: Verdict; stderr: R['stderr'] | string }
{
    const verdict = verdictOf(r);
    return { ...r, status: verdict, stderr: verdict === 'ask' || verdict === 'deny' ? legacyBlock(r).stderr : r.stderr };
}

/** The additionalContext a hook run answered, or '' where it answered none or its stdout is no JSON. */
export const contextOf = (out: { stdout: string }): string => { try { return JSON.parse(out.stdout).hookSpecificOutput.additionalContext || ''; } catch { return ''; } };
