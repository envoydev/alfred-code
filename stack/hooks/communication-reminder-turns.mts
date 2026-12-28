// communication-reminder-turns.mts - the transcript tail of communication-reminder-command.mts: the last turns, the correction streak and test, the verbatim re-ask and the typed answers of a question.
// A part of communication-reminder-command.mts: the payload these read sits in communication-reminder-state.mts.
import fs from 'node:fs';
import { communicationReminderState } from './communication-reminder-state.mts';
import type { ContentBlock, HookPayload, TranscriptRow, Turn } from './communication-reminder-types.mts';
// --- transcript tail (last ~512KB): the final assistant message and the user's last real turn ---
const TAIL_BYTES = 512 * 1024;
function tailLines(): string[] {
  const file = communicationReminderState.payload.transcript_path;
  if (!file) return [];
  const size = fs.statSync(file).size;
  const start = Math.max(0, size - TAIL_BYTES);
  const fd = fs.openSync(file, 'r');
  const tail = Buffer.alloc(size - start);
  try { fs.readSync(fd, tail, 0, tail.length, start); }
  finally { fs.closeSync(fd); }
  return tail.toString('utf8').split('\n');
}
// Prose only: code blocks, tables, inline spans and link targets are the parts a short answer is
// allowed to be long in - they carry the payload, not the talking.
function proseOf(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, '')
    .replace(/^\s*\|.*$/gm, '')
    .replace(/^\s*>.*$/gm, '')
    .replace(/`[^`\n]*`/g, '')
    .replace(/\]\([^)\s]*\)/g, ']')
    .replace(/\s+/g, ' ')
    .trim();
}
// --- the correction streak: N short human turns in a row, each right after a long answer -----
// The interaction rule says a re-ask on the SAME deliverable is ONE format AskUserQuestion, not
// another redraft. It shipped as prose and lost: nine corrections, nine redrafts, 1.64M cache-read,
// no ask. The detector is tuned on that one session - three short turns (under 200 chars), each
// following an assistant answer over 1,500 chars of prose - and it only INJECTS a line, so a wrong
// guess costs one sentence of context, never a turn. Watched for a week before it grows.
export const STREAK_TURNS = 3;
export const STREAK_SHORT = 200;
const STREAK_LONG = 1500;
// The text blocks of a row's content, joined; a string content is the text itself.
function rowText(content: string | ContentBlock[] | undefined): string {
  return typeof content === 'string' ? content
    : Array.isArray(content) ? content.filter((block) => block && block.type === 'text').map((block) => block.text || '').join('\n') : '';
}
// A user row the harness wrote: a compaction's summary, a task notice, a side agent's note. Nobody typed it, so it is no turn.
const harnessRow = (row: TranscriptRow, text: string): boolean => !!row.isMeta || !!row.isCompactSummary || communicationReminderState.harnessPrompt?.(text) === true;
// In order: { role, len } - assistant rows merged by message.id, prose only; a user turn also keeps
// its text, and an interruption row is marked, because it sits between an answer and its correction.
function conversationTurns(): { turns: Turn[]; lastUserText: string } {
  const turns: Turn[] = [];
  let lastId: string | null = null;
  let lastUserText = '';
  for (const line of tailLines()) {
    if (!line.includes('"assistant"') && !line.includes('"user"')) continue;
    let row: TranscriptRow | null;
    try { row = JSON.parse(line) as TranscriptRow | null; } catch { continue; }
    if (!row || !row.message) continue;
    if (row.type === 'assistant' && Array.isArray(row.message.content)) {
      const len = proseOf(rowText(row.message.content)).length;
      const id = row.message.id;
      const prev = turns[turns.length - 1];
      if (id && id === lastId && prev && prev.role === 'assistant') prev.len += len;
      else turns.push({ role: 'assistant', len });
      lastId = id || null;
    } else if (row.type === 'user') {
      const typed = rowText(row.message.content);
      // tool results, harness markers and slash commands are not corrections
      if (!typed.trim() || /^\s*</.test(typed) || harnessRow(row, typed)) continue;
      lastUserText = typed.trim();
      turns.push({ role: 'user', len: lastUserText.length, text: lastUserText, interrupt: /^\[Request interrupted by user/.test(lastUserText) });
    }
  }
  return { turns, lastUserText };
}
export function correctionStreak(currentPrompt: unknown): number {
  try {
    const { turns, lastUserText } = conversationTurns();
    // the prompt being submitted is the last turn - unless the transcript already holds it
    const now = String(currentPrompt || '').trim();
    if (now && now !== lastUserText && !/^</.test(now)) turns.push({ role: 'user', len: now.length });
    let streak = 0;
    for (let i = turns.length - 1; i >= 1; i -= 2) {
      const u = turns[i];
      const a = turns[i - 1];
      if (!u || !a || u.role !== 'user' || a.role !== 'assistant' || u.len === 0 || u.len > STREAK_SHORT || a.len < STREAK_LONG) break;
      streak += 1;
    }
    return streak;
  } catch { return 0; }
}
// --- correction-turn test (the one single-turn test; scripts/analyze-usage/text.mts carries the pinned copy) ---
// The old test was a SHAPE - a short turn right after a 1,500+ char answer - so it counted whatever
// the user said next: replayed over the local transcripts, 51 of its 60 hits were status checks,
// questions and requests (and it missed the corrections that followed a short answer). A correction
// is now a short typed turn that follows an answer of any length AND carries a correction marker -
// in-sample, 3 of the replay's 52 hits were not corrections. A STRONG marker counts anywhere; a WEAK
// one (an opening 'but', 'instead', 'it should') only in a turn that asks nothing, where it is a
// correction rather than a challenge. 'why can't you' is a question about a limit, not a correction.
// Audit 2026-10-20 C20: 'why you' after an explain verb ('Explain why you chose X', 5e550010) asks for an explanation,
// and a 'not working' / 'doesn't work' inside a stated reason ('push without ci, because it's not working', 5e550096) is
// the user's remark about their own system - neither counts.
const CORRECTION_STRONG_RE = /^\W*(?:no|nope|nah|wrong|incorrect|not (?:that|this|what|quite|like that|right|correct)|undo|revert|roll ?back)\b|(?:^|[.,;:!?]\s*|\b(?:but|and|please|pls|so|then|also|just)\s+)(?:do not|don'?t|dont|never|stop \w+ing)\b|\byou (?:did not|didn'?t|didnt|have not|haven'?t|havent|should not|shouldn'?t|forgot|missed|ignored|broke|skipped|removed|deleted|dropped|lost|said|told)\b|(?<!\b(?:explain|describe|tell me|show me|clarify|walk me through)\b[^.!?\n]{0,40})\bwhy (?:did |do |are |have |haven'?t |didn'?t |would |were )?you\b(?! (?:cannot|can'?t|can not|couldn'?t)\b)|\bi (?:said|asked|told you|meant|wanted|did not ask|didn'?t ask|never asked|already (?:said|told|asked))\b|\b(?:still|again) (?:there|broken|fail\w*|wrong|the same|red|happen\w*|error\w*|doesn'?t|does not|isn'?t|is not|not)\b|\bsame (?:error|issue|problem|bug)\b|\b(?:that'?s|that is|this is|it'?s|it is) (?:wrong|incorrect|not (?:right|correct|what|how|it))\b|\bnot what i\b|\bi (?:do not|don'?t|dont|did not|didn'?t) (?:want|need|like)\b|(?<!\b(?:because|cause|coz|cuz)\b[^.,!?\n]{0,40})(?:\b(?:does not|doesn'?t|did not|didn'?t) (?:fit|work|help|make sense)\b|\bnot working\b)|\b(?:too (?:long|much text|verbose|many words|complicated|complex)|a lot of text|less text|shorter|simpler|more concise)\b/i;
const CORRECTION_WEAK_RE = /^\W*but\b|^\W*(?:ok(?:ay)?|yes|yeah|fine|sure|good|right)\b\W*but\b|^\W*stop\b|\binstead\b|(?<!\b(?:what|which|how|whether|where|when|who|why)\b[^.,;:!?\n]{0,60})\b(?:it|this|that|they|these|those|there) should(?:n'?t| not| have| be| stay| use| go)\b/i;
function correctionMarker(text: unknown): string | null {
  const turn = String(text || '').replace(/[‘’]/g, "'").trim();
  const found = turn.match(CORRECTION_STRONG_RE) || (!turn.includes('?') && turn.match(CORRECTION_WEAK_RE));
  return found ? found[0].trim().slice(0, 40) : null;
}
// --- end correction-turn test

// The prompt being submitted, judged by the test above: it follows an assistant answer (an
// interruption row between them does not count) and is a typed turn of at most STREAK_SHORT chars.
export function correctionTurn(currentPrompt: unknown): string | null {
  try {
    const now = String(currentPrompt || '').trim();
    if (!now || now.length > STREAK_SHORT || /^[</]/.test(now)) return null;
    const marker = correctionMarker(now);
    if (!marker) return null;
    const { turns } = conversationTurns();
    let end = turns.length;
    const lastTurn = turns[end - 1];
    if (end && lastTurn && lastTurn.role === 'user' && lastTurn.text === now) end -= 1; // the prompt's own row
    for (let i = end - 1; i >= 0; i -= 1) {
      const turn = turns[i];
      if (!turn) break;
      if (turn.role === 'assistant') return marker;
      if (!turn.interrupt) return null;
    }
    return null;
  } catch { return null; }
}
// --- the verbatim re-ask: the same question, typed again ------------------------------------
// Measured in three sessions of one day: the user re-sent an identical question 2-3 times (one of
// them escalating /model and /effort between the tries) before the run recognized the
// miscommunication and asked what was meant. 'Ambiguous goal: ask' was loaded, verbatim, in the
// session that took three. A repeat is evidence the last answer missed the goal, not evidence the
// answer needs to be longer - so the FIRST repeat is the signal.
// Only the last typed turn is compared, and only a prompt long enough to be a question: a repeated
// 'continue' / 'go on' is pacing. The prompt row is already on disk when this hook fires, so a
// trailing copy of the prompt itself is dropped before the comparison - otherwise every turn would
// read as its own repeat.
const REPEAT_MIN_CHARS = 15;
export function repeatsLastPrompt(currentPrompt: unknown): boolean {
  try {
    const now = String(currentPrompt || '').trim();
    if (now.length < REPEAT_MIN_CHARS || /^\s*[</]/.test(now)) return false;
    const typed: string[] = [];
    let answered = true;   // has an assistant row followed the last typed turn?
    for (const line of tailLines()) {
      if (!line.includes('"user"') && !line.includes('"assistant"')) continue;
      let row: TranscriptRow | null;
      try { row = JSON.parse(line) as TranscriptRow | null; } catch { continue; }
      if (!row || !row.message) continue;
      if (row.type === 'assistant') { answered = true; continue; }
      if (row.type !== 'user') continue;
      const text = rowText(row.message.content);
      if (!text.trim() || /^\s*[</]/.test(text.trim()) || harnessRow(row, text)) continue;
      typed.push(text.trim());
      answered = false;
    }
    // The prompt row is written BEFORE this hook fires on some builds and after it on others. It is
    // this turn's own row exactly when no assistant row follows it - that trailing copy is dropped,
    // or every turn would read as its own repeat.
    if (!answered && typed.length && typed[typed.length - 1] === now) typed.pop();
    return typed.length > 0 && typed[typed.length - 1] === now;
  } catch { return false; }
}
// --- the answer TYPED into an ask (audit 2026-10-10 C15 / C07) ----------------------------------------------------
// An answer written into an AskUserQuestion's Other field is the user speaking, but it arrives as a tool result, so the
// prompt-time readers above never saw it: two corrections typed there ('Why you bother me ... Right now!') logged no
// correction row and the session's lesson never reached memory (5e550041), a project fact typed there was neither logged
// nor saved (5e550053), and an answer naming a folder was re-read as the hand-off destination and never opened
// (5e550070). So each answer that matches none of the offered labels writes one `ask-answer-typed` row, a short one
// carrying a correction marker also writes the `correction` row (the same test, the same nudge mode), and one naming a
// path gets a note to open it and restate what it changes before acting. Log and inject only - it never blocks.
// Letters of any script, either slash, a drive letter; a date ('24/12/2026') is no path.
export const PATH_IN_ANSWER_RE = /(?:^|[\s'"(`])(?!\d{1,4}\/\d{1,2}\/\d{1,4}(?![\p{L}\p{N}_\/-]))((?:~|\.{1,2}|[A-Za-z]:)?[\\/]?(?:[\p{L}\p{M}\p{N}_.@-]+[\\/]){2,}[\p{L}\p{M}\p{N}_.@-]*)/u;
// The save line both correction routes inject. A correction often carries a PROJECT FACT (audit 2026-10-10, T5
// cross-track, 5e550024: 'api from develop is for current version' - a branch pairing acted on, never stored) or a stated
// preference (audit 2026-10-11 SD16, session 5e550022: 'I do not want it global but per project scope' was never stored and
// restated 3 minutes later). The stack depends on no memory server since 2026-10-24, so the line names the homes that outlast
// the session: the preferences docs for how the user wants the work done, the project's instruction file for a fact about this code that was
// wrong before (the instruction-file template's own rule for a recurring mistake), Claude Code's own memory for the rest.
export const SAVE_LINE = 'keep what it teaches before continuing - a preference it states (\'per project, never global\') as an entry '
  + 'in the preferences docs (/capture-preferences), and the lesson or a project fact it states (a branch, an environment, a '
  + 'version pairing) in Claude Code\'s own memory, or, where the same fact about this code was wrong before, as a line of the project\'s instruction file';
// Whether an answer holds offered labels alone, each at most once: a label may hold a comma, so the answer is not split at commas.
function pickedOnly(answer: string, labels: string[]): boolean {
  return labels.some((label) => answer === label || (answer.startsWith(`${label},`)
    && pickedOnly(answer.slice(label.length + 1).trim(), labels.filter((other) => other !== label))));
}
export function typedAnswers(input: HookPayload): { question: string; answer: string }[] {
  const asked = input.tool_input && input.tool_input.questions;
  const questions = Array.isArray(asked) ? asked : [];
  const response = input.tool_response;
  let answers: Record<string, unknown> | null = response && typeof response === 'object' && response.answers && typeof response.answers === 'object'
    ? response.answers : null;
  if (!answers) {
    // the text form: The user answered: "Q"="A" (one pair per question)
    const text = typeof input.tool_response === 'string' ? input.tool_response : JSON.stringify(input.tool_response || '');
    answers = {};
    for (const [, question = '', value = ''] of text.matchAll(/"((?:[^"\\]|\\.)*)"="((?:[^"\\]|\\.)*)"/g)) answers[question] = value;
  }
  const out: { question: string; answer: string }[] = [];
  for (const [questionText, given] of Object.entries(answers)) {
    const answer = String(given || '').trim();
    if (!answer) continue;
    const spec = questions.find((x) => x && String(x.question || '').trim() === questionText.trim());
    const labels = ((spec && spec.options) || []).map((o) => String((o && o.label) || '').trim()).filter(Boolean);
    if (spec && spec.multiSelect ? pickedOnly(answer, labels) : labels.includes(answer)) continue;
    out.push({ question: questionText, answer });
  }
  return out;
}
export { correctionMarker };
