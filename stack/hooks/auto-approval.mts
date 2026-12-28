// A PLAN APPROVAL AUTO-RUN ANSWERED opens the seats of that plan (session fixes, B9): the run marker is closed by then, so
// the dispatch gate refused them and the model wrote a stamp by hand. The ask hook records the plan and its call, and the
// gate believes the record only where the transcript holds that call, naming that plan, and an answer a hook gave. The
// record alone proves nothing: the model can write it. While a message holds it back, auto-run answers no ask that names the
// plan, and the person's own pick on such an ask opens it again. The approval holds only while nothing took it back: a later
// ask that names the plan and was not approved, a plan stamp with no consent, a completed plan, a stale record, a message of the person that takes it
// back (typed, queued, given with a rejected call, or an answer to any ask).
// Every failed or partial read is a refusal.
import fs from 'node:fs';
import path from 'node:path';
import { ASKS_BUILD_RE, BARE_GO_RE, BARE_STOP_RE, BUILD_RE, NO_ANSWER_RE } from './auto-approval-constants.mts';
import { goesAhead, liftsHold, namesSeats, planNamedBy, planPathsIn, takenBack, wordOf } from './auto-approval-words.mts';
import type { Kind } from './auto-approval-words.mts';
import { approvalPath, planFiles, statePath } from './layout.mts';
import { safeSession } from './hook-prelude-constants.mts';
import type { Row } from './hook-prelude-types.mts';
import { answerSource, byUser, fromUser, queuedText } from './hook-prelude-answers.mts';
import { stampStale } from './hook-prelude-approval.mts';
import { ASK_NEEDLE } from './hook-prelude-transcript-constants.mts';
import { isTypedCandidate, rejectedWords, tsOfRow, typedRowText } from './hook-prelude-transcript.mts';
import { readStatus } from './plan-status-store.mts';

type Payload = { session_id?: unknown, transcript_path?: unknown };
type Block = { type?: unknown, id?: unknown, name?: unknown, input?: { questions?: unknown }, tool_use_id?: unknown, is_error?: unknown, content?: unknown };
type Recorded = { planId?: unknown, toolUseId?: unknown, at?: unknown };

// The stop contract loads this one file, inside a try, and reads these three here.
export { liftsStop, namesSeats, planNamedBy } from './auto-approval-words.mts';

const recordFile = (root: string, session: unknown): string => statePath(root, 'sessions', `AUTO-APPROVED-${safeSession(session)}.jsonl`);

export function recordAutoApproval(root: string, session: unknown, { planId, toolUseId }: { planId: string, toolUseId: string }): void {
  const file = recordFile(root, session);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, `${JSON.stringify({ planId, toolUseId, at: new Date().toISOString() })}\n`);
}

const recordsOf = (file: string): Recorded[] => fs.readFileSync(file, 'utf8').split('\n').flatMap((line) => {
  try { const row: unknown = JSON.parse(line); return row && typeof row === 'object' ? [row as Recorded] : []; } catch { return []; }
});

const blocksOf = (row: Row | null): Block[] => { const c: unknown = row?.message?.content; return Array.isArray(c) ? (c as Block[]).filter(Boolean) : []; };
const parsed = (line: string): Row | null => { try { const row: unknown = JSON.parse(line); return row && typeof row === 'object' ? row as Row : null; } catch { return null; } };

// Every AskUserQuestion that names the plan - by its Plan span or by the id alone - with the questions that name it, oldest first.
function asksNaming(lines: string[], planId: string): { at: number, id: string, named: string[] }[] {
  return lines.flatMap((line, at) => {
    const row = line.includes(ASK_NEEDLE) ? parsed(line) : null;
    if (row?.type !== 'assistant') return [];
    return blocksOf(row).flatMap((b) => {
      if (b.type !== 'tool_use' || b.name !== 'AskUserQuestion' || typeof b.id !== 'string') return [];
      const asked = (Array.isArray(b.input?.questions) ? b.input.questions : []).map((q: { question?: unknown } | null) => String(q?.question || ''));
      return asked.some((q) => q.search(wordOf(planId)) >= 0) ? [{ at, id: b.id, named: asked.filter((q) => planNamedBy(q) === planId) }] : [];
    });
  });
}

// The person's own words in a row: typed, queued, given with a rejected call, or an answer to any ask that no hook gave.
// The last two count by themselves only where the ask or the call was about the plan or the build (a seat dispatch, or one
// not found); elsewhere only where the words name them: a 'No' to 'Delete the old branch?' is about the branch.
function personSaid(row: Row, planId: string, calls: Map<string, string>): string[] {
  const about = (text: string) => BUILD_RE.test(text) || text.search(wordOf(planId)) >= 0;
  if (!fromUser(row)) return [];
  const said = typedRowText(row) || queuedText(row);
  if (said) return [said];
  if (row.type !== 'user' || row.isSidechain || answerSource(row) === 'hook') return [];
  const rejected = blocksOf(row).flatMap((b) => {
    if (b.type !== 'tool_result' || !b.is_error) return [];
    const words = rejectedWords(b.content);
    const call = calls.get(String(b.tool_use_id));
    return words && (!call || /^(?:Agent|Task)$/.test(call) || BARE_STOP_RE.test(words) || about(words)) ? [words] : [];
  });
  const answers = (row.toolUseResult as { answers?: unknown } | null | undefined)?.answers;
  return [...rejected, ...(answers && typeof answers === 'object'
    ? Object.entries(answers).flatMap(([question, answer]) => (about(question) || about(String(answer)) ? [String(answer)] : [])) : [])];
}

type Ask = ReturnType<typeof asksNaming>[number];
// What the transcript says of the plan's approval: whether a message holds it (and which), and when the newest call naming the
// plan was approved - by a hook's recorded answer, or by the person's own pick (null: neither). null where the read is partial.
type Said = { ask: Ask, held: Kind, by: string, heldAt: number, changed: number, approved: number | null };
function readSaid(transcript: string, records: Recorded[], planId: string): Said | null {
  const lines = fs.readFileSync(transcript, 'utf8').split('\n');
  if (lines.pop() !== '') return null;   // the last row is still being written
  const asks = asksNaming(lines, planId);
  const [first] = asks;
  const ask = asks.at(-1);
  if (!first || !ask) return null;
  // a message queued before the first call counts from the first record
  const since = records.map((r) => Date.parse(String(r.at))).filter(Number.isFinite).reduce((a, b) => Math.min(a, b), Infinity);
  let approved: number | null = null;
  let held: Kind = '';
  let by = '';
  let heldAt = 0;
  let changed = 0;
  const calls = new Map<string, string>();   // the tool of each call, by its id
  for (const [i, line] of lines.entries()) {
    const inside = i > first.at;
    if (!inside && !isTypedCandidate(line) && !line.includes('"queued_command"')) continue;
    const row = parsed(line);
    if (!row) { if (i > ask.at && line.trim()) return null; continue; }
    for (const b of blocksOf(row)) if (b.type === 'tool_use') calls.set(String(b.id), String(b.name));
    for (const said of inside || tsOfRow(row) >= since ? personSaid(row, planId, calls) : []) {
      const kind = takenBack(said, planId);
      if (kind === 'change') { heldAt = i; changed = tsOfRow(row) || Date.now(); }
      if (kind) { if (held !== 'stop' || kind === 'stop') by = said; held = held === 'stop' ? 'stop' : kind; }
      // for a plan, a resume word about something else opens nothing either ('continue with the docs'): both readers agree
      else if (held && ((liftsHold(said.replace(wordOf(planId), 'plan')) && goesAhead(said.replace(wordOf(planId), 'plan'))) || (BARE_GO_RE.test(said) && !!(typedRowText(row) || queuedText(row))))) held = '';
    }
    if (row.type !== 'user' || (answerSource(row) !== 'hook' && !byUser(row))) continue;
    const answers = (row.toolUseResult as { answers?: Record<string, unknown> } | undefined)?.answers;
    for (const one of asks) {
      if (!blocksOf(row).some((b) => b.type === 'tool_result' && b.tool_use_id === one.id && !b.is_error) || !one.named.some((q) => namesSeats(answers?.[q]))) continue;
      // a no to the build in the same call wins over a seat pick on another question
      if (Object.entries(answers ?? {}).some(([q, v]) => NO_ANSWER_RE.test(String(v)) && (one.named.includes(q) || ASKS_BUILD_RE.test(q)))) continue;
      // the person's own pick opens the plan again, whatever was said before it
      if (byUser(row)) { held = ''; if (one === ask) approved = tsOfRow(row); }
      else if (one === ask && i > ask.at) {
        const record = records.findLast((r) => r.toolUseId === ask.id);
        if (record) approved = Date.parse(String(record.at));
      }
    }
  }
  return { ask, held, by, heldAt, changed, approved };
}

// The newest call that names the plan was approved and nothing said since holds it back. Returns the plan paths the call named
// (else none), and the time of a change of the plan that the plan file must be newer than.
function standing(transcript: string, records: Recorded[], planId: string): { named: string[], changed: number } {
  const none = { named: [], changed: 0 };
  const said = readSaid(transcript, records, planId);
  if (!said || !said.ask.named.length) return none;
  const { ask, held, heldAt, changed, approved: at } = said;
  if (at === null || !Number.isFinite(at) || at > Date.now() || stampStale(at, transcript)) return none;
  if (held === 'stop' || (held === 'change' && ask.at < heldAt)) return none;
  return { named: ask.named.flatMap(planPathsIn), changed: held ? changed : 0 };
}

// This session's records of one plan; [] where there is no file yet. A file that is there and cannot be read throws.
function recordsFor(root: string, session: unknown, planId: string): Recorded[] {
  return recordsOf(recordFile(root, session)).filter((r) => r.planId === planId && typeof r.toolUseId === 'string' && r.toolUseId !== '');
}
// The message that holds an approval of this plan back, '' where the hold cannot be read, null where nothing holds it.
export function heldBy(root: string, payload: Payload, planId: string): string | null {
  let records: Recorded[];
  try { records = recordsFor(root, payload.session_id, planId); } catch (error) { return (error as NodeJS.ErrnoException).code === 'ENOENT' ? null : ''; }
  if (!records.length) return null;
  try {
    const said = readSaid(String(payload.transcript_path || ''), records, planId);
    return !said ? '' : said.held ? said.by : null;
  } catch { return ''; }
}
// True where one of these questions names a plan whose approval is held back: auto-run answers no such ask.
export function asksHeldPlan(root: string, payload: Payload, questions: string[]): boolean {
  let ids: Set<string>;
  try { ids = new Set(recordsOf(recordFile(root, payload.session_id)).map((r) => String(r.planId || '')).filter(Boolean)); } catch (error) { return (error as NodeJS.ErrnoException).code !== 'ENOENT'; }
  return [...ids].some((id) => questions.some((q) => q.search(wordOf(id)) >= 0) && heldBy(root, payload, id) !== null);
}

// A plan stamp of this plan that holds any word but consent took the approval back.
function stampRefuses(root: string, planId: string): boolean {
  let text: string;
  try { text = fs.readFileSync(approvalPath(root, planId), 'utf8'); } catch (error) { return (error as NodeJS.ErrnoException).code !== 'ENOENT'; }
  const [first = ''] = text.split('\n');
  return !/^(?:APPROVED|AUTO)\b/.test(first.trim());
}

// Completed by its own line or its folder's status.json; a plan that cannot be found counts as completed. The progress
// script's own edits (ticks, status) change nothing here.
function planMds(root: string, planId: string, named: string[]): string[] {
  const listed = planFiles(root).filter((p) => p.id === planId).map((p) => p.md);
  return [...new Set([...named.map((p) => path.resolve(root, p)), ...listed])].filter((f) => fs.existsSync(f));
}
function completed(files: string[], planId: string): boolean {
  return !files.length || files.some((md) => {
    if (/^Completed:[ \t]*\S/m.test(fs.readFileSync(md, 'utf8'))) return true;
    if (path.basename(path.dirname(md)) !== planId) return false;
    const read = readStatus(path.dirname(md));
    return read.ok ? !!read.status.completedAt : read.why !== 'absent';
  });
}

export function autoApproved(root: string, payload: Payload, planId: string): boolean {
  try {
    const records = recordsFor(root, payload.session_id, planId);
    if (!records.length || stampRefuses(root, planId)) return false;
    const { named, changed } = standing(String(payload.transcript_path || ''), records, planId);
    if (!named.length) return false;
    const files = planMds(root, planId, named);
    return !completed(files, planId) && (!changed || files.some((md) => fs.statSync(md).mtimeMs > changed));
  } catch { return false; }
}
