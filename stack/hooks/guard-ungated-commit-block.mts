// guard-ungated-commit-block.mts - the one exit of a commit or push block, and the refusal of an act whose git read ran out of time.
// A part of guard-ungated-commit-command.mts.
import { createRequire } from 'node:module';
import { GIT_BUDGET_MS, GIT_TIMEOUT_BLOCK, GIT_TIMEOUT_MS, GIT_TIMEOUT_PUBLISH_ROUTE, GIT_TIMEOUT_ROUTE, gitTimeoutPublishBlock } from './guard-ungated-commit-constants.mts';
import type { UngatedCommitContext } from './guard-ungated-commit-context.mts';
import { budgetSpent } from './guard-ungated-commit-staged.mts';
import type { Payload, Prelude } from './guard-ungated-commit-types.mts';
const require = createRequire(import.meta.url);

// Where the budget counts from (GIT_BUDGET_MS): the dispatcher's own mark, else the start of this process.
const PROCESS_START = (global as { GUARD_START?: number }).GUARD_START ?? Date.now() - Math.round(process.uptime() * 1000);
export const gitTimeout = () => Math.max(1, Math.min(GIT_TIMEOUT_MS, PROCESS_START + GIT_BUDGET_MS - Date.now()));
// A git call its timeout cut off: Node's ETIMEDOUT, or a kill signal with no exit status. Such a commit is refused with a
// retry, never let through: a busy machine is no reason to skip the receipt.
// An output past the buffer (ENOBUFS) is killed with a signal too: no timeout, since a retry overflows again.
export const gitTimedOut = (e: unknown): boolean => e instanceof Error && !('code' in e && e.code === 'ENOBUFS')
  && (('code' in e && e.code === 'ETIMEDOUT') || ('signal' in e && Boolean(e.signal) && 'status' in e && e.status === null));

// The one exit of a PreToolUse block (guards ask, D1): the prelude asks or denies; with no prelude, today's exit 2.
export function blockCall(input: Payload, cls: string, text: string, route?: string): void {
  let code = 2;
  try { const p = require('./hook-prelude.mts') as Prelude; code = p.blockExitCode(input, p.askOrBlock(input, text, { guard: 'guard-ungated-commit', cls, route })); }
  catch { process.stderr.write(text); }
  process.exit(code); // guard-ask: blockCall exit
}

// A commit or push whose git read its timeout cut off is refused with a retry that names the act (GIT_TIMEOUT_BLOCK,
// gitTimeoutPublishBlock); any other failure returns.
export function refuseTimedOut(e: unknown, input: Payload, publishVerb?: string, ctx?: UngatedCommitContext): void {
  if (!gitTimedOut(e)) return;
  if (publishVerb) blockCall(input, 'route', gitTimeoutPublishBlock(publishVerb), GIT_TIMEOUT_PUBLISH_ROUTE);
  const spent = ctx && budgetSpent(ctx);
  if (spent) blockCall(input, 'route', spent.text, spent.route);
  blockCall(input, 'route', GIT_TIMEOUT_BLOCK, GIT_TIMEOUT_ROUTE);
}
