// guard-fresh-session-start-block.mts - what guard-fresh-session-start-command.mts and its parts send out: the block of a call, the text a hook adds, a ledger row.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import nodePath from 'node:path';
import { docsRootEnv, ENTRY_FILE, projectRoot } from './guard-fresh-session-start-base.mts';
import { guardFreshSessionStartState } from './guard-fresh-session-start-state.mts';
import type { Payload, Prelude } from './guard-fresh-session-start-types.mts';
const require = createRequire(import.meta.url);
// The one exit of a PreToolUse block (guards ask, D1): the prelude asks or denies; with no prelude, exit 2.
// A hold or an offer that ASKS is itself the offer, shown once: `askedOffer`, set by the hold or the offer before its block,
// runs when the prompt went out, so the next call is not held again whatever the user answered (the model never puts the
// AskUserQuestion once the user approved the call). A deny - nobody to ask - leaves the state to its older readers.
// `denyOnly` is for a block no Yes could undo - a prompt there would do nothing: the same deny in every mode (ALFRED_CODE_GUARD_ASK=0
// for this one call, as the layer-table gate's hold does).
export function blockCall(input: Payload, cls: string, text: string, route: string, denyOnly?: boolean) {
  let code = 2;
  try {
    const p = (require('./hook-prelude.mts') as Prelude);
    const decision = p.askOrBlock(input, text, { guard: 'guard-fresh-session-start', cls, route, ...(denyOnly ? { env: { ...process.env, ALFRED_CODE_GUARD_ASK: '0' } } : {}) });
    if (decision === 'ask' && guardFreshSessionStartState.askedOffer) { try { guardFreshSessionStartState.askedOffer(); } catch { /* state is best effort */ } }
    code = p.blockExitCode(input, decision);
  }
  catch { process.stderr.write(text); }
  process.exit(code); // guard-ask: blockCall exit
}
/**
 * Adds a text to the model's context through the hook's output; the caller ends the run.
 * @param event - The hook event the output answers.
 * @param text - What the model reads.
 */
export function addContext(event: string, text: string): void {
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: event, additionalContext: text } }));
}
// One MEASUREMENT row in the hook-blocks ledger: it carries a `mode`, which the analyzer reads as a probe, never a
// block. Best-effort - a lost row is a lost measurement, never a changed turn.
export function ledgerRow(row: Record<string, unknown>) {
  try {
    const dir = (() => { try { return (require('./layout.mts') as typeof import('./layout.mts')).statsPath(projectRoot(), ['hook-blocks']); } catch { return nodePath.resolve(projectRoot(), docsRootEnv(), 'hook-blocks'); } })();
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(nodePath.join(dir, `${String(guardFreshSessionStartState.payload.session_id || 'nosession').replace(/[^\w.-]/g, '_')}.jsonl`), JSON.stringify({
      ts: new Date().toISOString(), hook: nodePath.basename(ENTRY_FILE), event: guardFreshSessionStartState.payload.hook_event_name || '', tool: guardFreshSessionStartState.payload.tool_name || '', ...row,
    }) + '\n');
  } catch { /* never throws */ }
}
