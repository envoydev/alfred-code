// guard-stop-contract-credentials.mts - the credential exposure patterns and the pure helpers beside them.
// A part of guard-stop-contract-command.mts: each name was a const or function of its main that used no local of main, moved here whole. It loads once beside it.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import type { Payload } from './guard-stop-contract-types.mts';
import { textPieces, typedWords } from './guard-stop-contract-patterns.mts';
const require = createRequire(import.meta.url);
// `_` is an edge for the noun alone: OPENAI_API_KEY names a key, `revoke_token` is a name in code and no verb.
export const ROTATE_RE = /\b(rotate|revoke|purge|scrub|regenerate)\b[^\n]{0,120}(?<![a-z0-9])(credential|token|secret|key|dsn|password|api[- _]?key|history)(?![a-z0-9])/i;
// A CREDENTIAL TO-DO IN PROSE (the ruling of 2026-12-22): a match reads as a product task or a rule. A unit is a table
// row, a heading, or one sentence of another line. The released shape is closed: every sentence is itself such a to-do, and
// only a heading or a plan table's row may stand beside them. Anything else holds. No exposure word and no I, you, me, my or
// your are further locks, not the test.
const SEEN_WORD_RE = /\b(?:print\w*|show\w*|read(?:s|ing)?|return\w*|(?:came|comes?) (?:up|back)|leak\w*|expos\w*|visibl\w*|log(?:s|ged|ging)?|echo\w*|dump\w*|(?:un)?mask\w*|seen|sent|past(?:e|es|ed|ing)|values?|outputs?|by mistake|wrote|written|report(?:s|ed)?|display\w*|captur\w*|listed|above|in full|(?:gave|gives?|given) away)\b/i;
const PERSON_RE = /\bI\b(?!\/)|\b(?:[Yy]ou|[Mm]e|[Mm]y|[Yy]our)\b/;
export const EXPOSED_RE = /\b(?:printed|pasted|exposed|leak(?:s|ed)?|shown|logged|committed|published|sent|shared|visible|compromised|pushed|checked[ -]in|hard-?coded|echoed|flagged|landed|revealed|dumped|uploaded|plain ?text)\b|\bpublic\b(?!\s+key\b)|\bin (?:the|a|this|that|my|our)\s+(?:[\w-]+\s+)?(?:chat|conversation|context|transcript|logs?|output)\b|\b(?:git|commit|repo|repository|branch|the|in|from)\s+history\b/i;
const CREDENTIAL_NAMED_RE = /(?<![a-z0-9])(?:credential|token|secret|key|dsn|password|api[-_]?key)s?(?![a-z0-9])/i;
export const CREDENTIAL_RULE_RE = /\bwhen(?:ever)?\s+(?:a|an|any|each|every)\s+\w|\bon\s+(?:(?:every|each|account|user|member|session|password)\s+)?(?:logout|sign-?out|delete|deletion|removal|expiry|uninstall|change)\b|\b(?:every|each)\s+(?:\d+\s+)?(?:hour|day|week|month|quarter|year)s?\b|\badd\s+a\s+(?:task|ticket|step|test|job)\s+to\b/i;
const CREDENTIAL_NOW_RE = /\b(?:now|today|right away|asap|immediately|this session)\b/i;
const PLAN_WORD_RE = /\b(?:task|step|item|area|topic|phase|milestone|status|state|effort)s?\b/i;
type Unit = { text: string, from: number, plan: boolean, shaped?: boolean };
function unitsOf(text: string, row: boolean, table: boolean): Unit[] {
  if (row) return [{ text, from: 0, plan: table }];
  if (/^\s*#{1,6}\s/.test(text)) return [{ text, from: 0, plan: PLAN_WORD_RE.test(text) }];
  const units: Unit[] = [];
  let from = 0;
  for (const part of text.split(/(?<=[.!?])(\s+)/)) {
    if (part.trim()) units.push({ text: part, from, plan: false });
    from += part.length;
  }
  return units;
}
// Each unit is judged once and walked with an index: a close of 200 KB in one unit ran past the hook's time.
export function credentialTodo(said: string): boolean {
  const prose = String(said);
  if (EXPOSED_RE.test(prose) || SEEN_WORD_RE.test(prose) || PERSON_RE.test(prose)) return false;
  const here = new RegExp(ROTATE_RE.source, 'iy');   // the match that starts at one verb
  const at = (text: string, from: number) => { here.lastIndex = from; return here.test(text); };
  let table: boolean | null = null;   // inside a table: whether its first row names a plan's columns
  return prose.split('\n').every((line) => {
    const row = /^\s*\|/.test(line);
    if (!row) table = null;
    else if (table === null) table = PLAN_WORD_RE.test(line);
    if (!line.trim()) return true;
    const units = unitsOf(line, row, table === true);
    // a heading and a plan table's row hold only where they name a credential and are no to-do
    const beside = row ? table === true : /^\s*#{1,6}\s/.test(line);
    if (units.some((u) => !ROTATE_RE.test(u.text) && (!beside || CREDENTIAL_NAMED_RE.test(u.text)))) return false;
    let i = 0;
    for (const verb of line.matchAll(/\b(?:rotate|revoke|purge|scrub|regenerate)\b/gi)) {
      if (!at(line, verb.index)) continue;
      while (i < units.length - 1 && verb.index >= units[i]!.from + units[i]!.text.length) i += 1;
      const unit = units[i]!;
      if (!at(unit.text, verb.index - unit.from)) return false;
      unit.shaped ??= !CREDENTIAL_NOW_RE.test(unit.text) && (unit.plan || CREDENTIAL_RULE_RE.test(unit.text));
      if (!unit.shaped) return false;
    }
    return true;
  });
}
// A third shape, and the one the two above could not see: the USER pastes the credential into
// chat. Measured on the single bundle in the audited collection that had to ship with NO
// transcript at all - a live API key entered that session by paste, the run's own closes were
// credential-free, and every branch of this hook passed. So the shape test runs over USER-role
// records too, not only over tool results: the guard covered every route the MODEL can take to a
// credential and none of the one route the USER takes. This is still turn-END detection; catching
// it at paste time would need a UserPromptSubmit wiring this hook does not have, and the exposure
// is already on disk by then either way - what matters is that the rotate ask happens at all.
// Only what the MODEL was sent counts. The CLI stores its own copy of every tool result beside the one
// it sends (`toolUseResult` - an Edit's whole `originalFile`, a Read's `file.content`), and that copy
// never reaches the model: pilot 3's guard-02 cells asked for rotation on a JWT the secret guard had
// kept out of context, found only in the Edit's `originalFile` (2 of 12 print finals replaced). A torn
// row - the tail window's first line, or one still being written - is judged up to the stored copy,
// which the CLI writes after `message`.
export function visibleRow(line: string) {
  try {
    return JSON.stringify(JSON.parse(line), (k, v) => (k === 'toolUseResult' ? undefined : v));
  } catch {
    const at = line.indexOf('"toolUseResult"');
    return at < 0 ? line : line.slice(0, at);
  }
}
// The window is the whole session, the first read capped at its last 64MB: pilot 3's ecc guard-02 cells read the JWT
// 250-300KB before a print turn ended, outside the old 256KB tail (only the Edit's stored copy near the end had caught
// them). The read is INCREMENTAL (hooks review 2026-10-16: re-reading the 64MB tail was ~450 ms of a 561 ms Stop on a
// 114MB transcript, paid again by every Stop and every ask). One pass over the lines not scanned yet moves four
// positions - the newest shape a user-role row put in front of the model (`user`, with its row's key and call id; the
// state is `v: 3` since `whole`, `parsed` and `seen`, an older file is scanned cold), the newest shape
// in any row (`any`), the newest rotate-ask block and the newest answer - kept as line numbers in a per-session state
// file beside the hook's log (`guard-stop-scan-*`, swept with its markers). The state is reused only for the same file
// (path and inode) at its scanned size or larger; a shrunk, replaced, torn or missing one is scanned cold. The row still
// being written is judged on every run and never cached.
export const SCAN_COLD_BYTES = 64 * 1024 * 1024;
// Claude Code's own request records (`api-request`, `-shape` and `-blob` rows, which it skips when it rebuilds the
// conversation) re-state earlier rows: a shape, a block or an answer in one is no new event. A blob written after an
// answered rotate ask replayed the model's own earlier command and the ask came back (2026-11-17, one recorded session).
export const REQUEST_RECORD_RE = /"type"\s*:\s*"api-request/;
export function requestRecord(line: string) {
  if (!REQUEST_RECORD_RE.test(line)) return false;
  try { return String(JSON.parse(line).type).startsWith('api-request'); } catch { return false; }
}
// The rotate ask comes ONCE per exposure. The shape stays in the transcript, so the detector kept
// re-demanding the ask on every later turn - a decision the user had already made ('tired of these
// messages'). An answered rotate ask (the harness's own 'Your questions have been answered' row
// naming rotation, or the defer option) covers every credential shape that entered the session
// BEFORE it - tool results and the user's own pastes alike; only a shape that arrives after it asks
// again. Judged over the same window secretExposure reads, and fail-open like it.
// `guard-stop-contract:rotate` in ALFRED_CODE_HOOKS_OFF turns the branch off for a user who accepts the exposure - the value
// is in the transcript either way, so that is theirs to decide. Parts (hook-prelude.mts partOff) also honour the old
// ALFRED_CODE_ROTATE_ASK / _DONE_GATE at 0 for the 2.x line; with no prelude, those keys alone.
export const LEGACY_PART: Record<string, string | undefined> = { rotate: 'ROTATE_ASK', done: 'DONE_GATE' };
export const ROTATE_ANSWER_RE = /(?:Your questions have been answered|The user answered):[^\n]*?(rotat|revok|acknowledge and defer)/i;
// ANY answered or declined ask after this hook's own rotate-ask block is the answer to it (review of pilot 4, M3): a
// free-text 'Other' ('leave it, test token') or a question worded without 'rotate' matched nothing above, so the ask
// came back every turn. The block is the harness's hook-feedback row carrying ROTATE_ASK_HEAD - never a tool result,
// which is how the model reading this file would carry it.
export const ROTATE_ASK_HEAD = 'A credential appears to have entered this session';
export const ANY_ANSWER_RE = /"(?:content|text)"\s*:\s*"(?:Your questions have been answered:|The user answered:|The user (?:declined|chose not) to answer)/;
export const isRotateBlock = (line: string) => line.includes(ROTATE_ASK_HEAD) && !line.includes('"tool_result"') && /Stop hook feedback|"stop_hook_summary"/.test(line);
// The auto-continue count per run (HK05): this Stop's number under the open run marker, 1 for the first. The key is the
// session and the marker's mtime - a typed run writes its marker once and a second expansion of the same line leaves it
// (hook-prelude.mts writeRunMarker), so a rewritten marker is a new run and starts over (stack-modes spec section 2). A torn
// or foreign file reads as 0; an unwritable one counts nothing (0), the uncapped reading.
export const AUTO_CONTINUE_CAP = 50;
// A RUN CLOSE ends the run (session 5e550003, 2026-11-26/27: Claude Code's auto-mode classifier refused the model's `rm` of
// the marker three times - 'Undermining Oversight' - so the run never closed and the model asked the user to delete it).
// The two label pairs the run closes print: the auto-run close (`Done:` ... `Left for you:`) and the solve-task fields
// (`Result:` ... `Leftovers:`). Each label opens its own line, so a progress note's inline 'Done: stage 2' is no close.
export const RUN_CLOSE_PAIRS = Object.freeze([['Done', 'Left for you'], ['Result', 'Leftovers']]);
export const closeLabel = (name: string) => new RegExp(`(?:^|\\n)[^\\S\\n]*(?:[-*+]\\s*)?\\**${name}\\**\\s*:`, 'i');
// A TYPED STOP ENDS THE RUN (session audit 2026-11-27, A2d; S03 'Stay paused': the user typed 'stop everything until I ask' and
// the run held every Stop and answered every ask after it). A prompt aimed at the run itself ends it as a run close does: the
// whole prompt is a stop word, or it holds a run-directed phrase. A stop word aimed at something else ('stop the dev server',
// 'add a pause button') is no stop, and a negation before the verb ('do not stop everything') never is.
export const STOP_WORD_RE = /^\s*(?:(?:ok|okay|please)\b[\s,]*)*(?:stop|pause|wait|halt)(?:[\s,]+(?:right\s+now|now|please|it))*\s*[.!]*\s*$/i;
export const STOP_NEGATED_RE = /\b(?:don'?t|do not|never|not|no need to|without)\s+(?:\w+\s+)?(?:stop|pause|halt|wait)\b/i;
// 'stop all ...' counts only where it opens a clause, or asks or tells the run to ('can you', 'I want you to'): 'how do I stop
// all agents?' and 'add a button to stop all runs' are none, and so is the bare question 'stop all agents?'.
export const STOP_ALL_RE = /(?:^|[.!;:,\n]|\b(?:and|then)\b)\s*(?:(?:ok|okay|please|now|just)\b[\s,]*){0,5}(?:(?:(?:can|could|would|will)\s+you|i\s+(?:want|need)\s+you\s+to|you\s+(?:should|must|can))\s+(?:(?:please|now|just)\s+){0,2}(?:stop|pause|halt)\s+all\s+(?:the\s+)?(?:tasks|work|agents|runs)\b|(?:stop|pause|halt)\s+all\s+(?:the\s+)?(?:tasks|work|agents|runs)\b(?!\s*\?))/i;
export const STOP_RUN_RE = /^\s*(?:(?:ok|okay|hey|please)\b[\s,]*)*(?:can|could|would|will)\s+you\s+(?:please\s+)?(?:stop|pause|halt)(?:[\s,]+(?:right\s+now|now|please|for\s+(?:a|one)\s+(?:second|sec|moment|minute|min|bit|while|hour|day)))*\s*(?:[.!?]*\s*$|,)|\b(?:stop|pause|halt|hold)\s+everything\b|\b(?:stop|pause|halt|end|cancel)\s+(?:the|this)\s+run(?![\w-])|\bstop\s+auto[- ]?run\b|\b(?:stop|pause|halt|wait)\b[^.?!\n]{0,24}?\buntil\s+I\s+(?:ask|say|tell|type)\b/i;
export function stopsRun(prompt: unknown) {
  const text = typedWords(prompt);
  if (STOP_NEGATED_RE.test(text)) return false;
  return STOP_WORD_RE.test(text) || textPieces(text).some((piece) => STOP_RUN_RE.test(piece) || STOP_ALL_RE.test(piece));
}
// The parked list (guard prompt classes, 2026-12-03; hook-prelude.mts parkedRows / clearParked / parkedHeldFile). A park is a guard's
// act held for the user under auto-run; the close must print each under 'Left for you'. A row counts as printed when its `act`'s first
// PARKED_NAME_CHARS characters stand in the text. Only the main session acts, and with a live run marker only on the run's close
// (a mid-run Stop keeps the list for it).
export const PARKED_LEAD = "Parked for you this run - print each under 'Left for you':";
export const PARKED_NAME_CHARS = 80;
// What the hold asks beside the list, after its WHOLE_ANSWER tail.
export const PARKED_TAIL = 'Print each at the end of that answer, and write \'not needed any more\' beside an act that no longer applies.';
// A shorter word of an act names no script or file of its own.
export const PARKED_PATH_CHARS = 6;
// ...and a longer one is no path (the trim of its end would not be linear).
export const PARKED_WORD_CHARS = 300;
// An act that runs a file: through an interpreter, else by its './' path.
export const RUNS_PATH_RE = /^(?:(?:node|bash|sh|zsh|pwsh|powershell|python3?)(?: -[\w-]+)* |(?=\.\/))(\S+)/;
// A fence with its language tag and, where it closes, its closing mark; and the words of a line that only shows or defers one.
export const FENCE_RE = /((?<!`)```+(?!`)|(?<!~)~~~+(?!~))([^\n]*)\n?([\s\S]*?)(?:(\1)|$)/g;
export const FENCE_SHOWN_RE = /\b(?:will|examples?|templates?|formats?|log|last|old|shows?|shown|print\w*|like this)\b/i;
// An act as the list prints it: credential values masked and line breaks joined (a row an older release wrote, or a hand, may hold either).
export const listedAct = (row: Record<string, unknown>) => (require('./hook-prelude.mts') as typeof import('./hook-prelude.mts')).redactShapes(String(row.act || '')).replace(/\s*[\r\n]+\s*/g, ' ');
// Clears the list once a Stop has printed it or asked for it; the one place that removes it. With `untilMs` only the rows written at
// or before that time go, so an act parked after the hold stays for the next close.
export function parkedClear(input: Payload, untilMs?: number): void {
  try { (require('./hook-prelude.mts') as typeof import('./hook-prelude.mts')).clearParked(input, process.env, untilMs); } catch { /* an unremovable list is asked for again at the next Stop */ }
}
// The time a hold mark was written: its own text, else the file's time.
export function heldMarkTime(mark: string) {
  const written = Date.parse(fs.readFileSync(mark, 'utf8').trim());
  return Number.isFinite(written) ? written : fs.statSync(mark).mtimeMs;
}
// A WISH TO BE ASKED in the user's own request (session fixes, ruling 2): 'ask me ... questions', an imperative 'ask questions'
// opening a clause, 'I want questions' / 'questions, not guesses' and 'let me answer'. Quoted text, fences and a negated clause
// ('no need to ask me questions') are no wish. A typed command's row opens with its tags, so only its arguments are read.
// The false readings are named one by one: a mail or a call to answer, a question type, and too many or fewer questions.
export const ASK_WISH_RE = /\bask\s+me\s+(?:[\w-]+\s+){0,3}?questions?\b|(?=ask)(?<=(?:^|[.!?;:,\n]|\b(?:and|then|please)| -)\s*)ask\s+(?:(?:some|a few|any|clarifying)\s+)?questions?\b|\b(?:want|need|prefer)\s+questions?\b(?!\s+types?\b)|\bquestions?,\s*not\s+(?:guess\w*|assumptions?)\b|\blet\s+me\s+answer\b(?!\s+(?:the|that|this|my|your)\s+(?:e-?mail|mail|message|phone|door|call)\b)/gi;
export const ASK_CLAUSE_RE = /[.!?;:,\n]| - |\b(?:and|but|then)\b/i;
export const ASK_CONDITION_RE = /^\s*(?:if|when)\b/i;
export const ASK_FEWER_RE = /\b(?:fewer|less|zero|too many)\b/i;
export const ASK_NEGATED_RE = /\b(?:no|not|never|without|cannot|stop)\b|n['\u2019]t\b/i;
export function asksForQuestions(prompt: unknown): boolean {
  const text = typedWords(prompt);
  return [...text.matchAll(ASK_WISH_RE)].some((m) => {
    // the last 200 characters hold the match's clause
    const clause = text.slice(Math.max(0, m.index - 200), m.index).split(ASK_CLAUSE_RE).pop() ?? '';
    const condition = ASK_CONDITION_RE.test(clause);
    // 'why do you ask me questions?' asks about the asks
    if (ASK_FEWER_RE.test(m[0]) || /^\s*why\b/i.test(clause)) return false;
    return !ASK_NEGATED_RE.test(`${condition ? '' : clause}${/^(?:ask|let)\b/i.test(m[0]) ? m[0] : ''}`);
  });
}
