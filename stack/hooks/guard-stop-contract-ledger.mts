// guard-stop-contract-ledger.mts - this session's hook-blocks ledger and the run marker: the rows this hook writes and reads back.
// A part of guard-stop-contract-command.mts, whose head says what the hook is for.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import type { StopContractContext } from './guard-stop-contract-context.mts';
import type { Block, Prelude } from './guard-stop-contract-types.mts';
import { codeOf } from './guard-stop-contract-io.mts';
import { ANSWER_RESULT_RE } from './guard-stop-contract-rows-constants.mts';
import { resultText } from './guard-stop-contract-rows.mts';
import { loadPrelude, projectRoot, sessionName } from './guard-stop-contract-state.mts';
const require = createRequire(import.meta.url);

// C16: when this session's run began (the run marker's `at:` line, else its mtime); 0 with no marker - the session's start.
export function runStartMs(ctx: StopContractContext) {
  try {
    const marker = ctx.runMarkerOf(ctx.payload);
    if (!marker) return 0;
    const at = Date.parse((/^at:[ \t]*(\S+)/m.exec(fs.readFileSync(marker, 'utf8')) || [])[1] ?? '');
    return Number.isFinite(at) ? at : fs.statSync(marker).mtimeMs;
  } catch { return 0; }
}

// This session's file in the hook-blocks ledger, where the block telemetry of the command file writes its rows.
export function hookBlocksFile(ctx: StopContractContext) {
  const root = projectRoot(ctx);
  const dir = (() => { try { return (require('./layout.mts') as typeof import('./layout.mts')).statsPath(root, ['hook-blocks']); } catch { return path.resolve(root, ctx.docsRootEnv(), 'hook-blocks'); } })();
  return path.join(dir, `${sessionName(ctx.payload)}.jsonl`);
}

// C16: this session's auto-answer rows of the hook-blocks ledger written at or after `sinceMs`. An absent ledger holds none.
export function autoAnswerRowsSince(ctx: StopContractContext, sinceMs: number) {
  let text = '';
  try { text = fs.readFileSync(hookBlocksFile(ctx), 'utf8'); } catch (err) { if (codeOf(err) === 'ENOENT') return []; throw err; }
  return text.split('\n').flatMap((line) => {
    if (!line.includes('auto-answer')) return [];
    try { const r = JSON.parse(line); return r && r.kind === 'auto-answer' && !(Date.parse(r.ts) < sinceMs) ? [r] : []; } catch { return []; }
  });
}

// Whether a hook asked the user about this call: a block row of the hook-blocks ledger that carries the call's id and says `ask`
// (`decision: 'ask'` on a guard's block row, `mode: 'ask'` on the secret guard's own row of an older release). The ledger is a file the model can write:
// a forged row makes one declined ask count as a hook's refusal and nothing more.
function hookAskedCall(ctx: StopContractContext, id: unknown) {
  if (!id || typeof id !== 'string') return false;
  try {
    const text = fs.readFileSync(hookBlocksFile(ctx), 'utf8');
    return text.split('\n').some((line) => {
      if (!line.includes(id)) return false;
      try { const r = JSON.parse(line); return r.tool_use_id === id && (r.decision === 'ask' || r.mode === 'ask'); } catch { return false; }
    });
  } catch { return false; }
}

// The calls this session's ledger holds a block for: a row with the call's id and no `mode`, or the `mode: 'ask'` of an older release. A
// row with another mode is a measurement. A ledger that cannot be read names none.
export function stoppedCalls(ctx: StopContractContext): Set<string> {
  const stopped = new Set<string>();
  try {
    for (const line of fs.readFileSync(hookBlocksFile(ctx), 'utf8').split('\n')) {
      try { const r = JSON.parse(line); if (typeof r.tool_use_id === 'string' && r.tool_use_id && (!r.mode || r.mode === 'ask')) stopped.add(r.tool_use_id); } catch { /* a torn or blank line */ }
    }
  } catch { /* no ledger: the other sources say */ }
  return stopped;
}

// A hook's `ask` the user declined (limit H): Claude Code's rejection of a permission prompt on a call a hook asked about. A user's
// own rejection of an AskUserQuestion carries the same text but no ask row, so it keeps its old reading.
export function declinedHookAsk(ctx: StopContractContext, id: unknown, result: Parameters<Prelude['declinedByUser']>[0]) {
  try { return loadPrelude().declinedByUser(result) && hookAskedCall(ctx, id); } catch { return false; }
}

// Did this tool result ANSWER an ask - a picked or typed answer, or the user's own rejection of the AskUserQuestion? The user's No on a
// hook's `ask` is neither: the question was never shown, so it settles nothing (limit H).
export function answersAsk(ctx: StopContractContext, block: Block | null | undefined) {
  const text = resultText(block);
  return ANSWER_RESULT_RE.test(text) && !declinedHookAsk(ctx, block && block.tool_use_id, { found: true, isError: Boolean(block && block.is_error === true), text });
}

// One MEASUREMENT row in the hook-blocks ledger: it carries a `mode`, which the analyzer reads as a
// probe and never as a block. Best-effort - a lost row is a lost measurement, never a changed turn.
export function ledgerRow(ctx: StopContractContext, row: Record<string, unknown>) {
  try {
    const file = hookBlocksFile(ctx);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.appendFileSync(file, JSON.stringify({
      ts: new Date().toISOString(), hook: path.basename(ctx.ENTRY_FILE), event: ctx.payload.hook_event_name || '', tool: ctx.payload.tool_name || '', ...row,
    }) + '\n');
  } catch { /* never throws */ }
}

// The cache-aware verdict on one route (fresh-session.mts freshVerdict): its probe row goes to the ledger once per
// session, route and answer, so a suppressed offer is counted beside a made one.
export function paysAt(ctx: StopContractContext, route: string, ctxTokens: number) {
  const v = ctx.fresh.freshVerdict(ctxTokens);
  const row = typeof ctx.fresh.verdictProbe === 'function' ? ctx.fresh.verdictProbe(route, ctxTokens, v) : null;
  if (row) ledgerRow(ctx, row);
  return !!v.pays;
}
