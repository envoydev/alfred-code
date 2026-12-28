// typed-request.mts - the words of a request a PERSON typed, out of one transcript entry. Pure: an entry in. Part of the
// history engine (HOOK_ENGINES), and the reader of the last-reply check (reply-budget.mts).
import { ENTRY_TYPE, NEWLINE, NOT_TYPED_OPENINGS, QUEUED_COMMAND, TEXT_PART, TYPED_ORIGIN } from './typed-request-constants.mts';
import type { ContentPart, TranscriptEntry } from './typed-request-types.mts';

export const isPart = (value: unknown): value is ContentPart => value !== null && typeof value === 'object';

export function textOf(entry: TranscriptEntry): string {
  const content = entry.message && entry.message.content;
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.filter(isPart).filter((part): part is ContentPart & { text: string } => part.type === TEXT_PART && typeof part.text === 'string').map((part) => part.text).join(NEWLINE);
}

// The text of a request nobody but a person typed, or null: a user turn, or a prompt queued while a turn ran. Where the
// entry records an origin the origin decides - a queued prompt's sits inside 'attachment' - else its opening does.
export function typedRequestOf(entry: TranscriptEntry): string | null {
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
