// guard-stop-contract-typed.mts - the words of a typed prompt, and whether they ask a question.
// A part of guard-stop-contract-command.mts, whose head says what the hook is for.
import { INFO_OPEN_RE, OTHER_SCRIPT_QUESTION_RE, OVERLAP, PASTE_BODY_RE, PASTED_RE, PIECE, QUOTED_TYPED_RE, REQUEST_QUESTION_RE, TYPED_ASKS_RE, TYPED_AUX_RE, TYPED_BARE_RE, TYPED_LEAD_RE, TYPED_OPEN_RE, TYPED_ORDER_RE, TYPED_REQUEST_RE, TYPED_WH_RE } from './guard-stop-contract-typed-constants.mts';

// A long text in pieces that overlap (PIECE, OVERLAP).
export function textPieces(text: string): string[] {
  const pieces = [text.slice(0, PIECE)];
  for (let from = PIECE - OVERLAP; from + OVERLAP < text.length; from += PIECE - OVERLAP) pieces.push(text.slice(from, from + PIECE));
  return pieces;
}

// A typed prompt's own words: a command's arguments, without pasted, quoted and fenced text.
export function typedWords(prompt: unknown): string {
  const raw = String(prompt || '');
  const typed = /^\s*<command-(?:message|name)>/.test(raw) ? (/<command-args>([\s\S]*?)(?:<\/command-args>|$)/.exec(raw)?.[1] ?? '') : raw;
  return typed.replace(/[^\S\n]+/g, ' ').replace(PASTED_RE, ' ').replace(/^ ?>.*$/gm, ' ').replace(QUOTED_TYPED_RE, ' ').replace(/ ?\n\s*/g, '\n');
}

// The text inside the paste marks of a prompt, '' where it holds no paste.
export const ownPaste = (prompt: unknown): string => [...String(prompt || '').matchAll(PASTE_BODY_RE)].map((m) => m[1] ?? '').join('\n');

// What a request says: its own words, and where the message is nothing but a paste, the paste - the user put it there as the request.
export const requestText = (prompt: unknown): unknown => (typedWords(prompt).trim() ? prompt : ownPaste(prompt));

// Whether every sentence of a typed prompt asks, and none orders.
export function typedQuestion(prompt: unknown) {
  if (OTHER_SCRIPT_QUESTION_RE.test(typedWords(prompt))) return true;
  const sentences = typedWords(prompt).split(/(?<=[.!?])\s+|\n+/).map((s) => s.replace(TYPED_LEAD_RE, '')).filter((s) => /\w/.test(s));
  const asks = (s: string): boolean => TYPED_ASKS_RE.test(s) || (sentences.length === 1 && TYPED_BARE_RE.test(s));
  return sentences.length > 0 && sentences.every((s) => TYPED_OPEN_RE.test(s) && asks(s) && !TYPED_ORDER_RE.test(s));
}

// Whether a typed prompt opens as a question and not as a request.
export function openingQuestion(prompt: unknown) {
  const text = String(prompt || '').trim();
  if (!text || TYPED_REQUEST_RE.test(text)) return false;
  return TYPED_WH_RE.test(text) || (TYPED_AUX_RE.test(text) && TYPED_ASKS_RE.test(text));
}

// Whether the last line of a prompt asks something and requests nothing.
export function askedQuestion(prompt: string) {
  const last = prompt.split('\n').map((l) => l.trim()).filter(Boolean).pop() || '';
  return /\?["')\]]*$/.test(last) && !REQUEST_QUESTION_RE.test(last);
}

// Whether what the user put in place of an answer is a question.
export function isQuestionInput(text: unknown) {
  const t = String(text || '').replace(/\n\s*Note: The user's next message[\s\S]*$/i, '').trim();
  const last = t.split('\n').map((l) => l.trim()).filter(Boolean).pop() || '';
  if (!last) return false;
  const info = INFO_OPEN_RE.test(last);
  if (REQUEST_QUESTION_RE.test(last) && !info) return false;
  return info || askedQuestion(t);
}
