// The last-reply check communication-reminder.js uses: the size of Claude's last reply, read from the end of the transcript.
// `replyCheckOf(text)` is pure; `noteFor(path)` reads the file in growing tails and returns the note, or ''.
// No dependency on hook-prelude: a missing module or a failed read adds no note.
import fs from 'node:fs';
import { BARE_FIELD_LINE_PATTERN, BULLET_PATTERN, CLOSE_LINE_PATTERN, CODE_BLOCK_PATTERN, CONTINUATION_PATTERN, ENTRY_TYPE, FIELD_LINE_PATTERN, HEADING_START, INLINE_CODE_PATTERN, INLINE_CODE_STAND_IN, LIFT_PATTERN, MIN_SENTENCE_WORDS, NEWLINE, NOT_TYPED_OPENINGS, QUEUED_COMMAND, REPLY_MAX_LEAD_SENTENCES, REPLY_MAX_PROSE_CHARS, SENTENCE_BREAK, TABLE_ROW_START, TEXT_PART, TRANSCRIPT_TAIL_STEPS, TURN_RUNNING_PARTS, TYPED_ORIGIN, WORD_GAP } from './reply-budget-constants.mts';
import type { ContentPart, Exchange, ReplyCheck, Tail, TranscriptEntry } from './reply-budget-types.mts';

// The lines that are not field lines; a field line's wrapped lines - indented, up to the next blank line - go with it,
// and so do the bullet lines right after a field label that stands alone on its line.
function withoutFieldLines(text: string): string {
  let inField = false;
  let bareField = false;
  return text.split(NEWLINE).filter((line) => {
    if (line.trim() === '') inField = bareField = false;
    else if (FIELD_LINE_PATTERN.test(line)) { inField = true; bareField = BARE_FIELD_LINE_PATTERN.test(line); }
    else if (!(inField && (CONTINUATION_PATTERN.test(line) || (bareField && BULLET_PATTERN.test(line))))) inField = bareField = false;
    return !inField;
  }).join(NEWLINE);
}

function proseOf(reply: string): string {
  const withoutBlocks = reply.replace(CODE_BLOCK_PATTERN, '');
  const withoutTables = withoutBlocks.split(NEWLINE).filter((line) => !line.trimStart().startsWith(TABLE_ROW_START)).join(NEWLINE);
  return withoutFieldLines(withoutTables).replace(INLINE_CODE_PATTERN, INLINE_CODE_STAND_IN);
}

// The sentences outside the bullets; a bullet's wrapped lines - indented, up to the next blank line - are the bullet's.
function leadSentenceCount(prose: string): number {
  let inBullet = false;
  const leadLines: string[] = [];
  for (const line of prose.split(NEWLINE)) {
    if (line.trim() === '') inBullet = false;
    else if (BULLET_PATTERN.test(line)) inBullet = true;
    else if (!(inBullet && CONTINUATION_PATTERN.test(line))) leadLines.push(line.trim());
  }
  return leadLines
    .filter((line) => !line.startsWith(HEADING_START))
    .flatMap((line) => line.split(SENTENCE_BREAK))
    .filter((sentence) => sentence.split(WORD_GAP).length >= MIN_SENTENCE_WORDS)
    .length;
}

function parseEntry(line: string): TranscriptEntry | null {
  try {
    const entry = JSON.parse(line);
    return entry !== null && typeof entry === 'object' ? entry as TranscriptEntry : null;
  } catch { return null; }
}

const isPart = (value: unknown): value is ContentPart => value !== null && typeof value === 'object';

function textOf(entry: TranscriptEntry): string {
  const content = entry.message && entry.message.content;
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.filter(isPart).filter((part): part is ContentPart & { text: string } => part.type === TEXT_PART && typeof part.text === 'string').map((part) => part.text).join(NEWLINE);
}

function hasPart(entry: TranscriptEntry, types: readonly string[]): boolean {
  const content = entry.message && entry.message.content;
  return Array.isArray(content) && content.some((part) => isPart(part) && typeof part.type === 'string' && types.includes(part.type));
}

// The text of a request nobody but a person typed, or null: a user turn, or a prompt queued while a turn ran. Where the
// entry records an origin the origin decides - a queued prompt's sits inside 'attachment' - else its opening does.
function typedRequestOf(entry: TranscriptEntry): string | null {
  const { attachment } = entry;
  const queued = entry.type === ENTRY_TYPE.attachment && attachment && attachment.type === QUEUED_COMMAND;
  if (entry.type !== ENTRY_TYPE.user && !queued) return null;
  const said = textOf(queued ? { message: { content: attachment.prompt } } : entry);
  if (typeof said !== 'string' || said.trim() === '' || entry.isMeta || entry.isCompactSummary) return null;
  const origin = queued ? attachment.origin : entry.origin;
  const kind = origin && origin.kind;
  if (typeof kind === 'string') return kind === TYPED_ORIGIN ? said : null;
  return NOT_TYPED_OPENINGS.some((opening) => said.trimStart().startsWith(opening)) ? null : said;
}

// The last reply in the transcript's lines, the typed request it answered (null where the lines hold none) and whether a
// tool call or result follows the reply's text - then the text was interim and the turn is still running. A later turn
// nobody typed does not move the request. A first line cut by the tail read fails to parse and is skipped.
function lastExchangeOf(transcriptText: string): Exchange {
  let request: string | null = null;
  const exchange: Exchange = { reply: '', request: null, turnRunning: false };
  for (const line of transcriptText.split(NEWLINE)) {
    const entry = parseEntry(line);
    if (entry === null) continue;
    const typedRequest = typedRequestOf(entry);
    if (typedRequest !== null) request = typedRequest;
    const toolPart = hasPart(entry, TURN_RUNNING_PARTS);
    const text = entry.type === ENTRY_TYPE.assistant ? textOf(entry) : '';
    if (text.trim() !== '') Object.assign(exchange, { reply: text, request, turnRunning: false });
    if (toolPart) exchange.turnRunning = true;
  }
  return exchange;
}

// What the last reply in the transcript's lines gets: `requestFound` says whether the typed request it answered is in
// them, `note` is the text to tell Claude, or null. With no request in view the lift is unknown, so there is no note.
export function replyCheckOf(transcriptText: string): ReplyCheck {
  const { reply, request, turnRunning } = lastExchangeOf(transcriptText);
  if (request === null) return { requestFound: false, note: null };
  if (reply === '' || turnRunning || CLOSE_LINE_PATTERN.test(reply.replace(CODE_BLOCK_PATTERN, '')) || LIFT_PATTERN.test(request)) return { requestFound: true, note: null };
  const prose = proseOf(reply);
  const proseChars = [...prose.trim()].length;
  const leadSentences = leadSentenceCount(prose);
  if (proseChars <= REPLY_MAX_PROSE_CHARS && leadSentences <= REPLY_MAX_LEAD_SENTENCES) return { requestFound: true, note: null };
  return { requestFound: true, note: `Last reply: ${proseChars} characters of prose, lead sentences: ${leadSentences} - over the limit. Make this one fit.` };
}

// The last byteCount bytes of a file, and whether they reach its start (the first line may be cut where they do not).
// Any failure is an empty read from the start: no note.
function readTail(file: string, byteCount: number): Tail {
  let descriptor: number | undefined;
  try {
    descriptor = fs.openSync(file, 'r');
    const { size } = fs.fstatSync(descriptor);
    const length = Math.min(byteCount, size);
    const buffer = Buffer.alloc(length);
    const bytesRead = fs.readSync(descriptor, buffer, 0, length, size - length);
    return { text: buffer.subarray(0, bytesRead).toString('utf8'), reachedStart: length === size };
  } catch {
    return { text: '', reachedStart: true };
  } finally {
    if (descriptor !== undefined) { try { fs.closeSync(descriptor); } catch { /* nothing to close */ } }
  }
}

// The note on the last reply, from growing tails of the transcript: the first tail that holds the typed request the
// reply answered decides. No path, no request in the largest tail or the whole file, or a read failure: ''.
export function noteFor(transcriptPath: unknown): string {
  if (typeof transcriptPath !== 'string' || transcriptPath === '') return '';
  for (const byteCount of TRANSCRIPT_TAIL_STEPS) {
    const { text, reachedStart } = readTail(transcriptPath, byteCount);
    const { requestFound, note } = replyCheckOf(text);
    if (requestFound) return note || '';
    if (reachedStart) return '';
  }
  return '';
}
