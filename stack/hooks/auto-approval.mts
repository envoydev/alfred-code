// A PLAN APPROVAL AUTO-RUN ANSWERED opens the seats of that plan (session fixes, B9): the run marker is closed by then, so
// the dispatch gate refused them and the model wrote a stamp by hand. The ask hook records the plan and its call, and the
// gate believes the record only where the transcript holds that call, naming that plan, and an answer a hook gave. The
// record alone proves nothing: the model can write it. The approval holds only while nothing took it back: a later ask
// that names the plan, a plan stamp with no consent, a completed plan, a stale record, a message of the person that takes it
// back (typed, queued, given with a rejected call, or an answer to any ask).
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
type Block = { type?: unknown, id?: unknown, name?: unknown, input?: { questions?: unknown }, tool_use_id?: unknown, is_error?: unknown, content?: unknown };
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

// A message takes an approval back only where it takes back the plan or the build. A STOP (a stop word with no object or
// with the build's own, going back, a bare no, a 'do not build') holds until the person says go. A CHANGE of the plan is
// reopened by a later ask over a changed plan file. One that names the plan and cannot be judged is a stop.
const CLAUSE = String.raw`(?:^|[.!?;:,\n]| - |\b(?:and|but|then)\b)[^\S\n]*(?:(?:no|nope|ok|okay|yes|please|actually|just|now|so|let['\u2019]?s|can you|could you)\b[ \t,]*){0,4}`;
const STOP_WORD_RE = new RegExp(`${CLAUSE}(?:stop|hold|wait|halt|pause|cancel|abort|kill|hang on|call off)\\b`, 'gi');
// what may stand between the word and its object, then the words that leave it with no object or name the build's own
const STOP_FILL_RE = /^(?:(?:right|now|here|there|please|immediately|today|tonight|tomorrow|on|off|all|of|for|a|an|sec|second|moment|minute|bit|the|these|those|my|our|current|whole|entire|running|remaining|other)\b[ \t]*|(?:this|that)\b[ \t]*(?=\w))+/i;
const STOP_OWN_RE = /^(?:and|but|then|until|till|before|i|we|what|with|because|so|while|plan|build|builds|building|seat|seats|agent|agents|work|working|it|this|that|everything|implementation|implementing|dispatch|dispatching)$/i;
// after one of these words: no object, or the build's own
const ownOrNone = (text: string, words: RegExp, lead?: RegExp): boolean => [...text.matchAll(words)].some((m) => {
  let rest = text.slice(m.index + m[0].length, m.index + m[0].length + 80).replace(/^[^\S\n]+/, '').replace(STOP_FILL_RE, '');
  if (lead) rest = rest.replace(lead, '').replace(STOP_FILL_RE, '');
  const head = /^[a-z]+(?![a-z-])/i.exec(rest)?.[0];
  return head ? STOP_OWN_RE.test(head) : !/^[\w-]/.test(rest);
});
const stopsBuild = (text: string): boolean => ownOrNone(text, STOP_WORD_RE);
const STOP_RES = [
  new RegExp(`${CLAUSE}(?:not yet|not now)\\b`, 'i'),
  /^\s*(?:(?:no|nope)[ ,]+)?(?:no|nope|later|don['\u2019]?t|do not)\s*[.!]*\s*$/i,
  /\b(?:do not|don['\u2019]?t|never|not)\s+(?:\w+\s+)?(?:build|start|implement|dispatch|proceed|continue|begin|go ahead|run (?:it|that|the (?:plan|build|seats)))\b/i,
  /\b(?:go(?:ing)? back|chang(?:e|ed|ing) (?:my|our) mind|tak(?:e|ing) (?:(?:it|that|my [\w-]+) )?back|back to the drawing board|scratch that|never ?mind|interrupted by user)\b/i,
  /\b(?:undo|withdraw|revoke|retract)(?:ing)? (?:my|the|that|this) (?:approval|go[- ]ahead|ok|okay|yes)\b/i,
  /\b(?:drop|scrap)\s+(?:the|this|that|my)\s+plan\b|\bnot\s+(?:this|that)\s+(?:plan|one)\b/i,
  // a refusal of the approval or of the seats
  /\b(?:never|did not|didn['\u2019]?t|have not|haven['\u2019]?t)\s+approved?\b|\b(?:don['\u2019]?t|do not)\s+(?:use|send|spawn|launch)\s+(?:any\s+|the\s+)?(?:sub)?(?:seats?|agents?)\b/i,
  /\b(?:without(?:\s+(?:the|any))?|no)\s+(?:sub)?(?:seats?|agents?)\b|\bbuild (?:it|this) (?:yourself|in this session)\b/i,
];
const CHANGE_RE = /\b(?:change|revise|redo|rewrite|rework|update|edit|amend|split)\s+(?:the|this|that|my)\s+plan\b|\bplan\s+(?:is wrong|needs)\b|\binstead\b[^.!?\n]{0,120}\bplan\b|\bplan\b[^.!?\n]{0,120}\binstead\b|\bchanges? needed\b|\b(?:add|put|include|append)\b[^.!?\n]{0,120}\b(?:to|in|into)\s+(?:the|this|that|my)\s+plan\b|\bplan\s+(?:misses|is missing|lacks)\b/i;
// one plain question holds nothing; a stop or a change word makes it more than a question
const QUESTION_RE = /^\s*(?:how|what|where|when|which|who|is|are|did|does|has)\b(?:[^.!?;\n]|\.(?!\s))*\?\s*$/i;
const NOT_ASKING_RE = /\b(?:stop|hold|wait|halt|pause|cancel|abort|kill|hang on|call off|drop|scrap|undo|withdraw|revoke|retract|back|mind|no|not|never|don['\u2019]?t|change|revise|redo|rewrite|rework|update|edit|amend|split|instead|wrong|add|put|miss(?:es|ing)?)\b/i;
// a go-ahead or an ask for the build; a question is neither
const GO_RE = new RegExp(`${CLAUSE}(?:go(?: ahead)?(?=\\s*(?:[.!,]|$|(?:with|and|now|please)\\b))|(?:build|implement|dispatch|start)\\s+(?:it|this|them|plan|now|the (?:plan|build|seats|agents))\\b|build(?=\\s*(?:[.!]|$)))`, 'i');
// a word that resumes counts only with no object or the build's own: 'continue with the docs' is about the docs
const RESUME_RE = new RegExp(`${CLAUSE}(?:go on|continue|carry on|resume|proceed)\\b`, 'gi');
const goesAhead = (text: string): boolean => !/\?\s*$/.test(text)
  && (GO_RE.test(text) || ownOrNone(text, RESUME_RE, /^with\b[ \t]*/i) || /\b(?:do not|don['\u2019]?t) stop\b/i.test(text));
// a whole typed message that only says yes; an answer to an ask never counts by it
const BARE_GO_RE = /^\s*(?:(?:ok|okay)[\s,]+)?(?:yes|approved|(?:yes[\s,]+)?do it)(?:[\s,]+please)?\s*[.!]*\s*$/i;
const GO_WORDS: ReadonlySet<string> = new Set(['ok', 'okay', 'yes', 'go', 'on', 'ahead', 'continue', 'proceed', 'build', 'start', 'the', 'this', 'plan', 'with', 'it', 'now', 'please', 'looks', 'good']);
const wordOf = (planId: string) => new RegExp(`(?<![\\w-])${planId.replace(/\./g, '\\.')}(?![\\w-])`, 'gi');
// the plan's page, file or ticks are not the plan as a thing to build
const PLAN_PART_RE = /\bplan(?:['\u2019]s)?[ -](?:page|file|ticks?|status|progress|estimates?)\b/gi;
type Kind = 'stop' | 'change' | '';
function takenBack(said: string, planId: string): Kind {
  const text = said.replace(wordOf(planId), 'plan').replace(PLAN_PART_RE, ' ');
  if (QUESTION_RE.test(text) && !NOT_ASKING_RE.test(text)) return '';
  if (stopsBuild(text) || STOP_RES.some((re) => re.test(text)) || autoEventOf(said) === 'off') return 'stop';
  if (CHANGE_RE.test(text)) return 'change';
  if (!/\bplan\b/i.test(text) || goesAhead(text)) return '';
  return (text.toLowerCase().match(/[\p{L}\p{N}'\u2019]+/gu) ?? []).every((w) => GO_WORDS.has(w)) ? '' : 'stop';
}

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

// anchored near the start, so a long failed output is read once
const REJECTED_RE = /^[\s\S]{0,400}?\btool use was rejected\b[\s\S]*?the user said:[ \t]*\n([\s\S]*)$/i;
// The person's own words in a row: typed, queued, given with a rejected call, or an answer to any ask that no hook gave.
// The last two count by themselves only where the ask or the call was about the plan or the build (a seat dispatch, or one
// not found); elsewhere only where the words name them: a 'No' to 'Delete the old branch?' is about the branch.
const BUILD_RE = /\b(?:plan|build(?:s|ing)?|seats?|agents?|implement(?:s|ed|ing|ation)?)\b/i;
function personSaid(row: Row, planId: string, calls: Map<string, string>): string[] {
  const about = (text: string) => BUILD_RE.test(text) || text.search(wordOf(planId)) >= 0;
  const said = typedRowText(row) || queuedText(row);
  if (said) return [said];
  if (row.type !== 'user' || row.isSidechain || answerSource(row) === 'hook') return [];
  const rejected = blocksOf(row).flatMap((b) => {
    if (b.type !== 'tool_result' || !b.is_error) return [];
    const body = Array.isArray(b.content) ? (b.content as { text?: unknown }[]).map((c) => String(c?.text || '')).join('\n') : String(b.content || '');
    const words = REJECTED_RE.exec(body)?.[1]?.replace(/\n\s*Note: The user's next message[\s\S]*$/i, '');
    const call = calls.get(String(b.tool_use_id));
    return words && (!call || /^(?:Agent|Task)$/.test(call) || about(words)) ? [words] : [];
  });
  const answers = (row.toolUseResult as { answers?: unknown } | null | undefined)?.answers;
  return [...rejected, ...(answers && typeof answers === 'object'
    ? Object.entries(answers).flatMap(([question, answer]) => (about(question) || about(String(answer)) ? [String(answer)] : [])) : [])];
}

// The newest call that names the plan is the recorded one, a hook answered it with a label that names seats, and nothing
// the person said since the first such call holds it back. Returns the plan paths the call named (else none), and the time
// of a change of the plan that the plan file must be newer than.
function standing(transcript: string, records: Recorded[], planId: string): { named: string[], changed: number } {
  const none = { named: [], changed: 0 };
  const lines = fs.readFileSync(transcript, 'utf8').split('\n');
  if (lines.pop() !== '') return none;   // the last row is still being written
  const asks = asksNaming(lines, planId);
  const ask = asks.at(-1);
  const record = ask && records.findLast((r) => r.toolUseId === ask.id);
  if (!ask || !record || !ask.named.length) return none;
  const at = typeof record.at === 'string' ? Date.parse(record.at) : NaN;
  if (!Number.isFinite(at) || at > Date.now() || stampStale(at, transcript)) return none;
  // a message queued before the first call counts from the first record
  const since = Math.min(at, ...records.map((r) => Date.parse(String(r.at))).filter(Number.isFinite));
  let answered = false;
  let held: Kind = '';
  let heldAt = 0;
  let changed = 0;
  const calls = new Map<string, string>();   // the tool of each call, by its id
  for (const [i, line] of lines.entries()) {
    const inside = i > asks[0]!.at;
    if (!inside && !isTypedCandidate(line) && !line.includes('"queued_command"')) continue;
    const row = parsed(line);
    if (!row) { if (i > ask.at && line.trim()) return none; continue; }
    for (const b of blocksOf(row)) if (b.type === 'tool_use') calls.set(String(b.id), String(b.name));
    for (const said of inside || tsOfRow(row) >= since ? personSaid(row, planId, calls) : []) {
      const kind = takenBack(said, planId);
      if (kind === 'change') { heldAt = i; changed = tsOfRow(row) || Date.now(); }
      if (kind) held = held === 'stop' ? 'stop' : kind;
      else if (held && (goesAhead(said.replace(wordOf(planId), 'plan')) || (BARE_GO_RE.test(said) && !!(typedRowText(row) || queuedText(row))))) held = '';
    }
    const answers = (row.toolUseResult as { answers?: Record<string, unknown> } | undefined)?.answers;
    if (i > ask.at && row.type === 'user' && answerSource(row) === 'hook'
      && blocksOf(row).some((b) => b.type === 'tool_result' && b.tool_use_id === ask.id && !b.is_error)
      && ask.named.some((q) => namesSeats(answers?.[q]))) answered = true;
  }
  if (!answered || held === 'stop' || (held === 'change' && ask.at < heldAt)) return none;
  return { named: ask.named.map((q) => spansOf(q)[0]![1]!), changed: held ? changed : 0 };
}

// A plan stamp of this plan that holds any word but consent took the approval back.
function stampRefuses(root: string, planId: string): boolean {
  let text: string;
  try { text = fs.readFileSync(approvalPath(root, planId), 'utf8'); } catch (error) { return (error as NodeJS.ErrnoException).code !== 'ENOENT'; }
  return !/^(?:APPROVED|AUTO)\b/.test(text.split('\n')[0]!.trim());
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
    const records = recordsOf(recordFile(root, payload.session_id)).filter((r) => r.planId === planId && typeof r.toolUseId === 'string' && r.toolUseId !== '');
    if (!records.length || stampRefuses(root, planId)) return false;
    const { named, changed } = standing(String(payload.transcript_path || ''), records, planId);
    if (!named.length) return false;
    const files = planMds(root, planId, named);
    return !completed(files, planId) && (!changed || files.some((md) => fs.statSync(md).mtimeMs > changed));
  } catch { return false; }
}
