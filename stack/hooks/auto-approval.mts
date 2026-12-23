// A PLAN APPROVAL AUTO-RUN ANSWERED opens the seats of that plan (session fixes, B9): the run marker is closed by then, so
// the dispatch gate refused them and the model wrote a stamp by hand. The ask hook records the plan and its call, and the
// gate believes the record only where the transcript holds that call, naming that plan, and an answer a hook gave. The
// record alone proves nothing: the model can write it. The approval holds only while nothing took it back: a later ask
// that names the plan, a plan stamp with no consent, a completed plan, a stale record, a later message that takes it back.
// Every failed or partial read is a refusal.
import fs from 'node:fs';
import path from 'node:path';
import { approvalPath, planFiles, planIdOf, statePath } from './layout.mts';
import { safeSession } from './hook-prelude-constants.mts';
import type { Row } from './hook-prelude-constants.mts';
import { answerSource, autoEventOf, queuedText, stampStale } from './hook-prelude-approval.mts';
import { ASK_NEEDLE, isTypedCandidate, tsOfRow, typedRowText } from './hook-prelude-transcript.mts';
import { readStatus } from './plan-status-store.mts';

type Payload = { session_id?: unknown, transcript_path?: unknown };
type Block = { type?: unknown, id?: unknown, name?: unknown, input?: { questions?: unknown }, tool_use_id?: unknown, is_error?: unknown };
type Recorded = { planId?: unknown, toolUseId?: unknown, at?: unknown };

const PLAN_SPAN_RE = /\bPlan: `([^`\s]+)`/g;
const spansOf = (question: unknown) => [...String(question || '').matchAll(PLAN_SPAN_RE)];
// The one plan a question names, else ''.
export function planNamedBy(question: unknown): string {
  const spans = spansOf(question);
  return spans.length === 1 ? planIdOf(`plan: ${spans[0]![1]}`) || '' : '';
}
// The labels of the flows' plan asks that approve building through seats (a test reads them out of the skill files).
export const SEAT_LABELS: ReadonlySet<string> = new Set(['Approve - dispatch the agent seats', 'Approve - dispatch the seats one at a time', 'Approve and build',
  'Build as planned - dispatch the agent seats', 'Build as planned - dispatch the seats one at a time']);
export const namesSeats = (label: unknown): boolean => SEAT_LABELS.has(String(label || '').replace(/\s*\(Recommended\)\s*$/i, '').trim());

const recordFile = (root: string, session: unknown): string => statePath(root, 'sessions', `AUTO-APPROVED-${safeSession(session)}.jsonl`);

export function recordAutoApproval(root: string, session: unknown, { planId, toolUseId }: { planId: string, toolUseId: string }): void {
  const file = recordFile(root, session);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, `${JSON.stringify({ planId, toolUseId, at: new Date().toISOString() })}\n`);
}

const recordsOf = (file: string): Recorded[] => fs.readFileSync(file, 'utf8').split('\n').flatMap((line) => {
  try { const row: unknown = JSON.parse(line); return row && typeof row === 'object' ? [row as Recorded] : []; } catch { return []; }
});

// A later message takes an approval back only where it takes back the plan or the build: a stop word that opens a clause,
// a bare no, a 'do not build', a change of the plan or 'not this one'. One that names the plan and is no plain go-ahead
// cannot be judged, so it takes it back too.
const TAKEN_BACK_RES = [
  /(?:^|[.!?;:,\n]| - |\b(?:and|but|then)\b)[^\S\n]*(?:(?:no|ok|okay|yes|please|actually|just|now|so)\b[ \t,]*){0,4}(?:stop|hold|wait|halt|pause|cancel|abort|not yet|not now)\b/i,
  /^\s*(?:(?:no|nope)[ ,]+)?(?:no|nope|later|don['\u2019]?t|do not)\s*[.!]*\s*$/i,
  /\b(?:do not|don['\u2019]?t|never|not)\s+(?:\w+\s+)?(?:build|start|implement|dispatch|proceed|continue|begin|go ahead|run (?:it|that|the (?:plan|build|seats)))\b/i,
  /\b(?:change|revise|redo|rewrite|rework|update|edit|amend|drop|scrap)\s+(?:the|this|that|my)\s+plan\b|\bnot\s+(?:this|that)\s+(?:plan|one)\b|\bnever ?mind\b|\binterrupted by user\b/i,
];
const GO_WORDS: ReadonlySet<string> = new Set(['ok', 'okay', 'yes', 'go', 'on', 'ahead', 'continue', 'proceed', 'build', 'start', 'the', 'this', 'plan', 'with', 'it', 'now', 'please', 'looks', 'good']);
const wordOf = (planId: string) => new RegExp(`(?<![\\w-])${planId.replace(/\./g, '\\.')}(?![\\w-])`, 'gi');
function takesBack(said: string, planId: string): boolean {
  if (TAKEN_BACK_RES.some((re) => re.test(said)) || autoEventOf(said) === 'off') return true;
  const rest = said.replace(wordOf(planId), ' ');
  if (rest === said && !/\bplan\b/i.test(said)) return false;
  return !(rest.toLowerCase().match(/[\p{L}\p{N}'\u2019]+/gu) ?? []).every((w) => GO_WORDS.has(w));
}
const blocksOf = (row: Row | null): Block[] => { const c: unknown = row?.message?.content; return Array.isArray(c) ? (c as Block[]).filter(Boolean) : []; };
const parsed = (line: string): Row | null => { try { const row: unknown = JSON.parse(line); return row && typeof row === 'object' ? row as Row : null; } catch { return null; } };

// The newest AskUserQuestion that names the plan - by its Plan span or by the id alone - with the questions that name it.
function newestAsk(lines: string[], planId: string): { at: number, id: string, named: string[] } | null {
  for (let i = lines.length - 1; i >= 0; i--) {
    if (!lines[i]!.includes(ASK_NEEDLE)) continue;
    const row = parsed(lines[i]!);
    if (row?.type !== 'assistant') continue;
    for (const b of blocksOf(row).reverse()) {
      if (b.type !== 'tool_use' || b.name !== 'AskUserQuestion' || typeof b.id !== 'string') continue;
      const asked = (Array.isArray(b.input?.questions) ? b.input.questions : []).map((q: { question?: unknown } | null) => String(q?.question || ''));
      if (asked.some((q) => q.search(wordOf(planId)) >= 0)) return { at: i, id: b.id, named: asked.filter((q) => planNamedBy(q) === planId) };
    }
  }
  return null;
}

// The call named this plan and a hook answered it with a label that names seats, and no message the user typed after the
// record takes it back. Returns the plan paths the call named, else none.
function standing(transcript: string, records: Recorded[], planId: string): string[] {
  const lines = fs.readFileSync(transcript, 'utf8').split('\n');
  if (lines.pop() !== '') return [];   // the last row is still being written
  const ask = newestAsk(lines, planId);
  const record = ask && records.findLast((r) => r.toolUseId === ask.id);
  if (!ask || !record || !ask.named.length) return [];
  const at = typeof record.at === 'string' ? Date.parse(record.at) : NaN;
  if (!Number.isFinite(at) || at > Date.now() || stampStale(at, transcript)) return [];
  let answered = false;
  for (const [i, line] of lines.entries()) {
    const after = i > ask.at;
    if (!after && !isTypedCandidate(line) && !line.includes('"queued_command"')) continue;
    const row = parsed(line);
    if (!row) { if (after && line.trim()) return []; continue; }
    const said = typedRowText(row) || queuedText(row);
    if (said && (after || tsOfRow(row) >= at) && takesBack(said, planId)) return [];
    const answers = (row.toolUseResult as { answers?: Record<string, unknown> } | undefined)?.answers;
    if (after && row.type === 'user' && answerSource(row) === 'hook'
      && blocksOf(row).some((b) => b.type === 'tool_result' && b.tool_use_id === ask.id && !b.is_error)
      && ask.named.some((q) => namesSeats(answers?.[q]))) answered = true;
  }
  return answered ? ask.named.map((q) => spansOf(q)[0]![1]!) : [];
}

// A plan stamp of this plan that holds any word but consent took the approval back.
function stampRefuses(root: string, planId: string): boolean {
  let text: string;
  try { text = fs.readFileSync(approvalPath(root, planId), 'utf8'); } catch (error) { return (error as NodeJS.ErrnoException).code !== 'ENOENT'; }
  return !/^(?:APPROVED|AUTO)\b/.test(text.split('\n')[0]!.trim());
}

// Completed by its own line or its folder's status.json; a plan that cannot be found counts as completed. The progress
// script's own edits (ticks, status) change nothing here.
function completed(root: string, planId: string, named: string[]): boolean {
  const listed = planFiles(root).filter((p) => p.id === planId).map((p) => p.md);
  const files = [...new Set([...named.map((p) => path.resolve(root, p)), ...listed])].filter((f) => fs.existsSync(f));
  return !files.length || files.some((md) => {
    if (/^Completed:[ \t]*\S/m.test(fs.readFileSync(md, 'utf8'))) return true;
    if (path.basename(path.dirname(md)) !== planId) return false;
    const read = readStatus(path.dirname(md));
    return read.ok ? !!read.status.completedAt : read.why !== 'absent';
  });
}

export function autoApproved(root: string, payload: Payload, planId: string): boolean {
  try {
    const records = recordsOf(recordFile(root, payload.session_id)).filter((r) => r.planId === planId && typeof r.toolUseId === 'string' && r.toolUseId !== '');
    if (!records.length || stampRefuses(root, planId)) return false;
    const named = standing(String(payload.transcript_path || ''), records, planId);
    return named.length > 0 && !completed(root, planId, named);
  } catch { return false; }
}
