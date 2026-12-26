// docs-session-block.mts - the writer of this hook's block text and of the block's rows in the hook-blocks ledger.
// A part of docs-session-command.mts: blockWrite carries the fallback marker of tests/guard-ask-sweep.test.mts and the route site of tests/guard-classes.test.mts.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { layout } from './docs-session-base.mts';
import { docsSessionState } from './docs-session-state.mts';
import { docsRootEnv } from './docs-session-store.mts';
import type { HookInput, Prelude } from './docs-session-types.mts';
const require = createRequire(import.meta.url);
const HOLD_ROUTE = 'repeat the change now; the docs it needed are in the reason';
// The one write of a PreToolUse block (guards ask, D1): the prelude decides (a route block - this guard's - is a deny with the route
// lead at the default level, an ask only at level high where a person can answer) and writes the hook's one JSON object itself.
// A SubagentHandback is denied in every mode (canAsk). With no prelude: today's deny.
export function blockWrite(input: HookInput, reason: string, route: string = HOLD_ROUTE) {
  let prelude: Prelude | null = null;
  try { prelude = (require('./hook-prelude.mts') as Prelude); } catch { /* an install without the prelude denies as before */ }
  if (prelude && prelude.askOrBlock) { prelude.askOrBlock(input, reason, { guard: 'docs-session', cls: 'route', route }); return; }
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } })); // guard-ask fallback: no prelude
}
// A skip with nobody at the terminal is one `mode: unattended` row in the hook-blocks ledger, as every other asking hook
// writes it - it went to docs-log.jsonl alone, which the block-rate tally never reads (audit 2026-10-08).
// One row per kind per session (audit 2026-10-20 H11: a row on every Stop and every held write - 145 rows, 61 in one
// session - said nothing the first did not): an exclusive marker in the hook temp dir claims the kind; a marker that
// already stands skips the row, and a dir that takes no marker writes it, the old behaviour.
export function unattendedRow(root: string, input: HookInput, kind: string) {
  try {
    let prelude: Prelude | null = null;
    try { prelude = (require('./hook-prelude.mts') as Prelude); } catch { /* no prelude */ }
    const dir = (prelude && typeof prelude.envOf === 'function' && prelude.envOf(process.env, 'HOOK_LOG_DIR')) || os.tmpdir();
    const part = (v: unknown): string => String(v || '').replace(/[^\w.-]/g, '_').slice(-80);
    try {
      fs.writeFileSync(path.join(dir, `alfred-docs-unattended-${part(input.session_id || 'nosession')}-${part(kind)}`), new Date().toISOString(), { flag: 'wx' });
      if (prelude && typeof prelude.sweepStale === 'function') prelude.sweepStale(dir, 'alfred-docs-unattended-');
    } catch (e) { if (e && (e as NodeJS.ErrnoException).code === 'EEXIST') return; }
  } catch {}
  blockRow(root, input, `${kind} skipped - nobody at the terminal`, { mode: 'unattended', kind });
}
function verdictFieldsOf(): object {
  try { return (require('./hook-prelude.mts') as Prelude).verdictFields(); } catch { return {}; }
}
// A block row written after its verdict carries the decision, the class and the run (verdictFields); a row naming a `mode` is a
// measurement and carries none, and a Stop hold, which no ask or deny answers, finds none set.
export function blockRow(root: string, input: HookInput, reason: string, extra: { mode?: string, kind?: string, detail?: unknown } = {}) {
  try {
    const home = docsSessionState.HOME || root;
    const dir = layout ? layout.statsPath(home, ['hook-blocks']) : path.resolve(home, docsRootEnv(), 'hook-blocks');
    fs.mkdirSync(dir, { recursive: true });
    const row: Record<string, unknown> = { ts: new Date().toISOString(), hook: 'docs-session.js', event: input.hook_event_name || '', tool: input.mcpTool || input.tool_name || '', ...(extra.mode ? {} : verdictFieldsOf()), ...extra };
    if (docsSessionState.MEMBER_REL) row.member = docsSessionState.MEMBER_REL;
    const file = path.join(dir, `${String(input.session_id || 'nosession').replace(/[^\w.-]/g, '_')}.jsonl`);
    fs.appendFileSync(file, `${JSON.stringify({ ...row, reason: (String(reason).split('\n')[0] as string).slice(0, 200) })}\n`);
  } catch {}
}
