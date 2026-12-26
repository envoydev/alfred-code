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
import { approvalPath, planFiles, planIdOf, statePath } from './layout.mts';
import { safeSession } from './hook-prelude-constants.mts';
import type { Row } from './hook-prelude-constants.mts';
import { answerSource, autoEventOf, byUser, queuedText, stampStale } from './hook-prelude-approval.mts';
import { ASK_NEEDLE, isTypedCandidate, rejectedWords, tsOfRow, typedRowText } from './hook-prelude-transcript.mts';
import { readStatus } from './plan-status-store.mts';

type Payload = { session_id?: unknown, transcript_path?: unknown };
type Block = { type?: unknown, id?: unknown, name?: unknown, input?: { questions?: unknown }, tool_use_id?: unknown, is_error?: unknown, content?: unknown };
type Recorded = { planId?: unknown, toolUseId?: unknown, at?: unknown };

const PLAN_SPAN_RE = /\bPlan: `([^`\s]+)`/g;
// an answer that is a no, however it goes on
const NO_ANSWER_RE = /^\s*(?:hold|no|not yet|not now|cancel|wait|later|stop|don'?t|do not)(?![\w-])/i;
// a question that asks for the build itself
const ASKS_BUILD_RE = /^\s*(?:(?:shall|should|can|may)\s+(?:i|we)\s+)?(?:(?:now|also)\s+)?(?:start|build|dispatch|implement|begin|launch|approve|send\s+(?:the\s+)?(?:seats|agents))\b/i;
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
  // the run itself, with nothing after it that names another thing
  new RegExp(`${CLAUSE}(?:stop|hold|halt|pause|cancel|abort|end)\\s+(?:the|this)\\s+(?:(?:whole|current|entire)\\s+)?(?:run|task)(?=\\s*(?:[.!,;\\n]|$|(?:now|please|here|for now)\\b))`, 'i'),
  /^\s*(?:(?:no|nope)[ ,]+)?(?:no|nope|later|don['\u2019]?t|do not)\s*[.!]*\s*$/i,
  /\b(?:do not|don['\u2019]?t|never|not)\s+(?:\w+\s+)?(?:build|start|implement|dispatch|proceed|continue|begin|go ahead|run (?:it|that|the (?:plan|build|seats)))\b/i,
  /\b(?:go(?:ing)? back|tak(?:e|ing) (?:(?:it|that|my [\w-]+) )?back|back to the drawing board|scratch that|interrupted by user)\b/i,
  // 'never mind' or a changed mind about the approval, the build or the plan
  /\b(?:never ?mind|chang(?:e|ed|ing) (?:my|our) mind)(?: (?:about|on))? (?:(?:the|my|that|this) )?(?:approval|go[- ]ahead|yes|ok|okay|seats?|agents?|build(?:ing)?|plan|one)\b/i,
  /\b(?:undo|withdraw|revoke|retract)(?:ing)? (?:my|the|that|this) (?:approval|go[- ]ahead|ok|okay|yes)\b/i,
  /\b(?:drop|scrap)\s+(?:the|this|that|my)\s+plan\b|\bnot\s+(?:this|that)\s+(?:plan|one)\b/i,
  // a refusal of the approval or of the seats
  /\b(?:never|did not|didn['\u2019]?t|have not|haven['\u2019]?t)\s+approved?\b|\b(?:don['\u2019]?t|do not)\s+(?:use|send|spawn|launch)\s+(?:any\s+|the\s+)?(?:sub)?(?:seats?|agents?)\b/i,
  /\b(?:without(?:\s+(?:the|any))?|no)\s+(?:sub)?(?:seats?|agents?)\b|\bbuild (?:it|this) (?:yourself|in this session)\b/i,
];
const CHANGE_RE = /\b(?:change|revise|redo|rewrite|rework|update|edit|amend|split)\s+(?:the|this|that|my)\s+plan\b|\bplan\s+(?:is wrong|needs)\b|\binstead\b[^.!?\n]{0,120}\bplan\b|\bplan\b[^.!?\n]{0,120}\binstead\b|\bchanges? needed\b|\b(?:add|put|include|append)\b[^.!?\n]{0,120}\b(?:to|in|into)\s+(?:the|this|that|my)\s+plan\b|\bplan\s+(?:misses|is missing|lacks)\b/i;
// 'never mind' takes nothing back only before a small named thing (branch re-review, rule F). A changed mind stops with no
// object or the build's own, and about another thing it is a change (branch review G3).
const NEVER_MIND_RE = /\bnever ?mind\b/gi;
const SMALL_THING_RE = /^(?:\s+about)?\s+(?:(?:the|that|this|those|these|my|your|a|an)\s+)?(?:(?:one|last|first|other|little|minor|small)\s+)?(?:lint(?:er)?(?:\s+warnings?)?|warnings?|typos?|colou?rs?|comments?|tests?|log lines?|format(?:ting)?)(?=\s*(?:[.,;:!?)\n-]|$|(?:for now|then|please)\b))/i;
const neverMindHolds = (text: string): boolean => [...text.matchAll(NEVER_MIND_RE)].some((m) => !SMALL_THING_RE.test(text.slice(m.index + m[0].length, m.index + m[0].length + 80)));
const CHANGED_MIND_RE = /\bchang(?:e|ed|ing) (?:my|our) mind\b/i;
// a message that only praises the plan, says it was read or asks to see it: the whole message, nothing beside it
const ONLY_LOOKS_RE = /^\s*(?:(?:ok|okay|so|great|thanks|cool)\b[\s,.!-]*)*(?:(?:(?:that['’]?s )?(?:a )?(?:nice|good|great|solid|clear|excellent) plan|the plan (?:looks|is|seems|reads) (?:(?:very|really) )?(?:good|great|solid|fine|nice|clear)|i(?:['’]ve| have)? (?:just )?(?:read|seen|checked|reviewed) (?:the|your|this|that) plan|(?:(?:can|could) (?:you|i) )?(?:show|send|open|link|give|see)(?: me)? (?:the|your|this|that) plan(?: (?:page|file|link))?))(?:[\s,.!-]*\b(?:thanks|thank you|please))?[\s.!?]*$/i;
// 'wait, what is in task 3?' is a question, as the ask gate reads it: the word that opens it is no stop. Behind that word
// only a question that opens with a question word holds nothing: 'wait, did I say yes?' is a stop.
const ASKING_LEAD_RE = /^\s*(?:(?:wait|hold on|hang on)\b[\s,.!-]*)+(?=\S)/i;
const LED_QUESTION_RE = /^\s*(?:what|which|where|when|how|why)\b(?:[^.!?;\n]|\.(?!\s))*\?\s*$/i;
// one plain question holds nothing; a stop or a change word makes it more than a question
const QUESTION_RE = /^\s*(?:how|what|where|when|which|who|is|are|did|does|has)\b(?:[^.!?;\n]|\.(?!\s))*\?\s*$/i;
const NOT_ASKING_RE = /\b(?:stop|hold|wait|halt|pause|cancel|abort|kill|hang on|call off|drop|scrap|undo|withdraw|revoke|retract|back|mind|no|not|never|don['\u2019]?t|change|revise|redo|rewrite|rework|update|edit|amend|split|instead|wrong|add|put|miss(?:es|ing)?)\b/i;
// a go-ahead or an ask for the build; a question is neither
const GO_RE = new RegExp(`${CLAUSE}(?:go(?: ahead)?(?=\\s*(?:[.!,]|$|(?:with|and|now|please)\\b))|(?:build|implement|dispatch|start)\\s+(?:it|this|them|plan|now|the (?:plan|build|seats|agents))\\b|build(?=\\s*(?:[.!]|$)))`, 'i');
// a word that resumes counts only with no object or the build's own: 'continue with the docs' is about the docs
const RESUME_RE = new RegExp(`${CLAUSE}(?:go on|continue|carry on|resume|proceed)\\b`, 'gi');
export const goesAhead = (text: string): boolean => !/\?\s*$/.test(text)
  && (GO_RE.test(text) || ownOrNone(text, RESUME_RE, /^with\b[ \t]*/i) || /\b(?:do not|don['\u2019]?t) stop\b/i.test(text));
// What lifts a stop, or opens a held plan by words, is a go-ahead: filler, a go verb with at most 'with <what>', filler
// (branch re-review, rule E). A held plan takes it from a message whose every clause is one; a word that puts it off, or a
// stop word, lifts nothing. A stop asks for the LAST clause only, since a restart opens with what happened (rule J9).
const PUTS_OFF_RE = /\b(?:tomorrow|later|tonight|next (?:week|time|session)|not now|not yet|when|after|once|until|till|before|if|unless)\b/i;
const HALT_WORD_RE = /\b(?:stop|hold|wait|halt|pause|cancel|abort|kill|hang on|call off)\b/i;
const NEGATED_HALT_RE = /\b(?:do not|don['\u2019]?t|no need to) (?:stop|wait)(?: now)?(?=\s*(?:[.!,;]|$))/gi;
// 'never mind' takes back the stop word before it
const TAKEN_BACK_RE = /^[\s\S]*\bnever ?mind\b/i;
const FILLER = String.raw`(?:ok|okay|yes|yeah|yep|sure|please|pls|now|then|so|and|great|thanks|thank you|cool|fine|alright|good|nice|perfect|lgtm|looks good|sounds good|all good|do it|as planned|can you|you can|let['\u2019]?s|just)`;
const GO_VERB = String.raw`(?:go on|go ahead|go|continue|carry on|resume|proceed|keep (?:going|on(?: going)?)|build|implement|dispatch|start)`
  + String.raw`(?:\s+(?:it|this|them|that|working|building|where (?:you|we) left off|the work|the run|plan|the plan|the build|the seats|the agents))?(?:\s+with\s+[\w.'-]+(?:\s+[\w.'-]+){0,5}?)?`;
const GO_CLAUSE_RE = new RegExp(String.raw`^(?:(?:${FILLER}|${GO_VERB})(?:\s+|$))+$`, 'i');
const ONLY_FILLER_RE = new RegExp(String.raw`^(?:${FILLER}(?:\s+|$))+$`, 'i');
const FILLER_ALL_RE = new RegExp(String.raw`\b${FILLER}\b`, 'gi');
// Rule J9b's restarts, a closed list: a stop reads them, a held plan never does.
const RESTART = String.raw`(?:pick it up (?:again|where (?:you|we) left off)|(?:get )?back to work|go for it|go on from there|go ahead and finish|start (?:again|over)|do task \d+ next|do the next task)`;
const RESTART_CLAUSE_RE = new RegExp(String.raw`^(?:${FILLER}\s+)*${RESTART}(?:\s+${FILLER})*$`, 'i');
const clausesIn = (text: string): string[] => text.split(/[.,;:!\n]+|\s-\s/).map((c) => c.replace(/\s+/g, ' ').trim()).filter(Boolean);
// beside the filler, a go verb stands somewhere: 'ok' or 'looks good' alone lifts nothing
const isGoAhead = (clauses: string[]): boolean => clauses.every((c) => GO_CLAUSE_RE.test(c))
  && /\b(?:go|continue|carry on|resume|proceed|keep|build|implement|dispatch|start)\b/i.test(clauses.join(' ').replace(FILLER_ALL_RE, ' '));
export function liftsHold(text: string): boolean {
  const resumed = text.replace(NEGATED_HALT_RE, 'continue');
  return !/\?\s*$/.test(resumed) && !PUTS_OFF_RE.test(resumed) && !HALT_WORD_RE.test(resumed) && isGoAhead(clausesIn(resumed));
}
export function liftsStop(text: string): boolean {
  const resumed = text.replace(NEGATED_HALT_RE, 'continue');
  if (resumed.includes('?') || PUTS_OFF_RE.test(resumed) || HALT_WORD_RE.test(resumed.replace(TAKEN_BACK_RE, ''))) return false;
  // thanks after the go-ahead is no clause of its own
  const last = clausesIn(resumed).filter((c) => !ONLY_FILLER_RE.test(c)).slice(-1);
  return isGoAhead(last) || last.some((c) => RESTART_CLAUSE_RE.test(c));
}
// a whole typed message that only says yes; an answer to an ask never counts by it
const BARE_GO_RE = /^\s*(?:(?:ok|okay)[\s,]+)?(?:yes|approved|(?:yes[\s,]+)?do it)(?:[\s,]+please)?\s*[.!]*\s*$/i;
const GO_WORDS: ReadonlySet<string> = new Set(['ok', 'okay', 'yes', 'go', 'on', 'ahead', 'continue', 'proceed', 'build', 'start', 'the', 'this', 'plan', 'with', 'it', 'now', 'please', 'looks', 'good']);
const wordOf = (planId: string) => new RegExp(`(?<![\\w-])${planId.replace(/\./g, '\\.')}(?![\\w-])`, 'gi');
// the plan's page, file or ticks are not the plan as a thing to build
const PLAN_PART_RE = /\bplan(?:['\u2019]s)?[ -](?:page|file|ticks?|status|progress|estimates?)\b/gi;
// 'pls stop' is a stop
const SHORT_PLEASE_RE = /\bpl[sz]\b/gi;
type Kind = 'stop' | 'change' | '';
export function takenBack(said: string, planId: string): Kind {
  const named = said.replace(wordOf(planId), 'plan');
  if (ONLY_LOOKS_RE.test(named)) return '';
  const text = named.replace(PLAN_PART_RE, ' ');
  const asked = text.replace(ASKING_LEAD_RE, '');
  if ((asked === text ? QUESTION_RE : LED_QUESTION_RE).test(asked) && !NOT_ASKING_RE.test(asked)) return '';
  const spelled = text.replace(SHORT_PLEASE_RE, 'please');
  if (stopsBuild(spelled) || neverMindHolds(text) || ownOrNone(text, new RegExp(CHANGED_MIND_RE, 'gi'), /^(?:about|on)\b[ \t]*/i)
    || STOP_RES.some((re) => re.test(spelled)) || autoEventOf(said) === 'off') return 'stop';
  if (CHANGE_RE.test(text) || CHANGED_MIND_RE.test(text)) return 'change';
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

// The person's own words in a row: typed, queued, given with a rejected call, or an answer to any ask that no hook gave.
// The last two count by themselves only where the ask or the call was about the plan or the build (a seat dispatch, or one
// not found); elsewhere only where the words name them: a 'No' to 'Delete the old branch?' is about the branch.
const BUILD_RE = /\b(?:plan|build(?:s|ing)?|seats?|agents?|implement(?:s|ed|ing|ation)?)\b/i;
// A bare stop word as the whole message names every act, whichever call it was typed against.
const BARE_STOP_RE = /^\W*(?:stop|wait|hold(?: on)?|not yet)\W*$/i;
function personSaid(row: Row, planId: string, calls: Map<string, string>): string[] {
  const about = (text: string) => BUILD_RE.test(text) || text.search(wordOf(planId)) >= 0;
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
  const ask = asks.at(-1);
  if (!ask) return null;
  // a message queued before the first call counts from the first record
  const since = Math.min(...records.map((r) => Date.parse(String(r.at))).filter(Number.isFinite));
  let approved: number | null = null;
  let held: Kind = '';
  let by = '';
  let heldAt = 0;
  let changed = 0;
  const calls = new Map<string, string>();   // the tool of each call, by its id
  for (const [i, line] of lines.entries()) {
    const inside = i > asks[0]!.at;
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
  return { named: ask.named.map((q) => spansOf(q)[0]![1]!), changed: held ? changed : 0 };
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
    const records = recordsFor(root, payload.session_id, planId);
    if (!records.length || stampRefuses(root, planId)) return false;
    const { named, changed } = standing(String(payload.transcript_path || ''), records, planId);
    if (!named.length) return false;
    const files = planMds(root, planId, named);
    return !completed(files, planId) && (!changed || files.some((md) => fs.statSync(md).mtimeMs > changed));
  } catch { return false; }
}
