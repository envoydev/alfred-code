// A PLAN APPROVAL AUTO-RUN ANSWERED opens the seats of that plan (session fixes, B9): the run marker is closed by then, so
// the dispatch gate refused them and the model wrote a stamp by hand. The ask hook records the plan and its call, and the
// gate believes the record only where the transcript holds that call, naming that plan, and an answer a hook gave. The
// record alone proves nothing: the model can write it. Every failed read is a refusal.
import fs from 'node:fs';
import path from 'node:path';
import { planIdOf, statePath } from './layout.mts';
import { safeSession } from './hook-prelude-constants.mts';

type Payload = { session_id?: unknown, transcript_path?: unknown };
type Question = { question?: unknown };

const PLAN_SPAN_RE = /\bPlan: `([^`\s]+)`/g;
// The one plan a question names, else ''.
export function planNamedBy(question: unknown): string {
  const spans = [...String(question || '').matchAll(PLAN_SPAN_RE)];
  return spans.length === 1 ? planIdOf(`plan: ${spans[0]![1]}`) || '' : '';
}
// A label that approves building through seats: it says so, or it is the cross flow's one build label.
export const namesSeats = (label: unknown): boolean => {
  const said = String(label || '').replace(/\s*\(Recommended\)\s*$/i, '').trim();
  return /\bseats\b/i.test(said) || /^Approve and build$/i.test(said);
};

const recordFile = (root: string, session: unknown): string => statePath(root, 'sessions', `AUTO-APPROVED-${safeSession(session)}.jsonl`);

export function recordAutoApproval(root: string, session: unknown, { planId, toolUseId }: { planId: string, toolUseId: string }): void {
  const file = recordFile(root, session);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, `${JSON.stringify({ planId, toolUseId, at: new Date().toISOString() })}\n`);
}

const rowsOf = (file: string, holds: (line: string) => boolean): Array<Record<string, any>> =>
  fs.readFileSync(file, 'utf8').split('\n').filter(holds).flatMap((line) => {
    try { const row = JSON.parse(line); return row && typeof row === 'object' ? [row] : []; } catch { return []; }
  });

// The call named this plan, and a hook answered it with a label that names seats.
function callAnswered(transcript: string, toolUseId: string, planId: string): boolean {
  const rows = rowsOf(transcript, (line) => line.includes(toolUseId));
  const blocks = (row: Record<string, any>): Array<Record<string, any>> => (Array.isArray(row.message?.content) ? row.message.content.filter(Boolean) : []);
  const asked: Question[] = rows.flatMap((r) => (r.type === 'assistant' ? blocks(r) : []))
    .filter((b) => b.type === 'tool_use' && b.id === toolUseId && b.name === 'AskUserQuestion')
    .flatMap((b) => (Array.isArray(b.input?.questions) ? b.input.questions.filter(Boolean) : []));
  const named = asked.filter((q) => planNamedBy(q.question) === planId).map((q) => String(q.question));
  return named.length > 0 && rows.some((r) => r.type === 'user'
    && (r.permissionDecision ?? r.toolUseResult?.permissionDecision)?.source === 'hook'
    && blocks(r).some((b) => b.type === 'tool_result' && b.tool_use_id === toolUseId && !b.is_error)
    && named.some((question) => namesSeats(r.toolUseResult?.answers?.[question])));
}

export function autoApproved(root: string, payload: Payload, planId: string): boolean {
  try {
    return rowsOf(recordFile(root, payload.session_id), (line) => line.trim() !== '')
      .some((row) => row.planId === planId && typeof row.toolUseId === 'string' && row.toolUseId !== ''
        && callAnswered(String(payload.transcript_path || ''), row.toolUseId, planId));
  } catch { return false; }
}
