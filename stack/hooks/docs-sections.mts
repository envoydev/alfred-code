// docs-sections.mts - the section text helpers that read no state: the heading and id writers, the fence reader, the stamp and sentence cutters. Part of the docs engine, copied beside docs-command.mts (HOOK_ENGINES).
import crypto from 'node:crypto';
import { COMMENT, ID, LIST_MARKER_LEAD, LIST_MARKER_ONLY, META_LINES_MAX, QUOTE_CHARS, STAMP, STOP } from './docs-constants.mts';
import { norm } from './docs-base.mts';
import type { AdrRecord } from './docs-types.mts';

// The comment lines directly under a heading carry its id, covers and stamp.
export function metaUnder(lines: string[], at: number) {
  const out = [];
  for (let j = at + 1; j < lines.length && j <= at + META_LINES_MAX && COMMENT.test(lines[j] as string); j++) out.push(lines[j]);
  return out.join('\n');
}
export const parseWith = (s: string | undefined) => Object.fromEntries(String(s || '').split(/,\s*/).filter((x) => x.includes('='))
  .map((x) => [x.slice(0, x.lastIndexOf('=')).trim(), x.slice(x.lastIndexOf('=') + 1).trim()]));

export const sectionId = (s: { id: string }) => s.id.slice(s.id.indexOf('#') + 1);
export const trailingBlanks = (lines: string[]) => { let k = 0; while (k < lines.length && lines[lines.length - 1 - k] === '') k++; return k; };

// A section text always starts with its heading and carries its id, so the override can be found again whatever the
// writer left out; the file name of the override is the authority on the id.
export function ensureHeadingAndId(text: unknown, id: string, fallbackHeading: string): string[] {
  // a text file a Windows tool wrote can open with a byte order mark, which would hide the heading
  const lines = String(text).replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\n+$/, '').split('\n');
  while (lines.length && !(lines[0] as string).trim()) lines.shift();
  if (!/^#{2,4}\s+\S/.test(lines[0] || '')) lines.unshift(fallbackHeading);
  let j = 1;
  const meta: string[] = [];
  while (j < lines.length && COMMENT.test(lines[j] as string)) meta.push(lines[j++] as string);
  return [(lines[0] as string), `<!-- id: ${id} -->`, ...meta.filter((m) => !ID.test(m)), ...lines.slice(j)];
}

export function tokens(p: unknown) {
  return [...new Set(String(p).replace(/\.[A-Za-z]+$/, '').split(/[^A-Za-z0-9]+/)
    .flatMap((w) => w.replace(/([a-z0-9])([A-Z])/g, '$1 $2').split(' '))
    .map((w) => w.toLowerCase())
    .filter((w) => w.length >= 4 && !STOP.has(w))
    .map((w) => (w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w)))];
}
// ONE order for every list where() builds: the narrowest declared cover, then the section that declares its own
// covers, then the shorter text. A second list ordered any other way (by the order the doc files happen to be
// scanned in, say) would decide the expensive inline slot by accident.
export const narrowestFirst = (a: { width: number, declared: boolean, chars: number }, b: { width: number, declared: boolean, chars: number }) => a.width - b.width || Number(b.declared) - Number(a.declared) || a.chars - b.chars;

// Splice a section's new text over [start, end) of a file's lines, keeping the blank lines that separated it.
export function spliceSection(lines: string[], s: { start: number, end: number }, text: unknown) {
  const body = String(text).replace(/\n+$/, '').split('\n');
  return [...lines.slice(0, s.start), ...body, ...Array(trailingBlanks(lines.slice(s.start, s.end))).fill(''), ...lines.slice(s.end)];
}

// CommonMark fences: a ~~~ fence and a longer-than-three backtick fence are fences too, and only a closer of the same
// character and at least the opener's length ends one. The returned test says whether a line ends up inside a fence.
export function fencer(): (line: string) => boolean {
  let open = '';
  return (line) => {
    const m = (/^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line) as [string, string, string] | null);
    if (!open) { if (m && !(m[1][0] === '`' && m[2].includes('`'))) open = m[1]; }
    else if (m && m[1][0] === open[0] && m[1].length >= open.length && !m[2].trim()) open = '';
    return open !== '';
  };
}

export const stripStamp = (t: unknown) => norm(t).split('\n').filter((l) => !STAMP.test(l)).join('\n');
// What a section SAYS, with the capture stamp left out: the stamp line is regenerated on every write, so hashing it
// would report a lost update whenever a section was re-saved with the same words. Twelve hex characters - this is a
// concurrency check between two agents of one session, not a signature.
export const sectionHash = (text: unknown) => crypto.createHash('sha1').update(stripStamp(text)).digest('hex').slice(0, 12);
// The section's FIRST SENTENCE, capped at QUOTE_CHARS: the finish ask quotes it so there is something concrete to
// compare a change against, and a section that grew to 6000 chars must not grow the ask with it.
const excerptLine = (lines: string[]) => lines.find((l) => l.trim() && !COMMENT.test(l) && !LIST_MARKER_ONLY.test(l)) || '';
export function firstSentence(text: unknown) {
  const body = excerptLine(norm(text).split('\n').slice(1));
  const line = body.trim().replace(LIST_MARKER_LEAD, '');
  const m = /^(.*?[.!?])(\s|$)/.exec(line);
  const one = (m ? (m[1] as string) : line).trim();
  return one.length > QUOTE_CHARS ? `${one.slice(0, QUOTE_CHARS - 3)}...` : one;
}
export const stampLineOf = (t: unknown) => norm(t).split('\n').find((l) => STAMP.test(l)) || '';
// A merged text carries no stamp (both sides were stripped): the given one goes back after the heading's comments.
export function withStamp(text: unknown, stamp: string) {
  const lines = stripStamp(text).split('\n');
  let j = 1;
  while (j < lines.length && COMMENT.test(lines[j] as string)) j++;
  return [...lines.slice(0, j), ...(stamp ? [stamp] : []), ...lines.slice(j)].join('\n');
}
// The cells of one table row; an escaped pipe is text of its cell.
export const cells = (row: string) => row.trim().replace(/^\|/, '').replace(/(?<!\\)\|$/, '').split(/(?<!\\)\|/).map((c) => c.trim());
const cellText = (s: unknown) => String(s).replace(/\|/g, '\\|');

export const indexTable = (recs: AdrRecord[]) => ['| ADR | Title | Status |', '|---|---|---|', ...recs.map((r) => `| [${r.num}](${r.file}) | ${cellText(r.title)} | ${cellText(r.status)} |`)];
// The two rows of a doc file nobody can trust, worded once for lint and for the short check a session start reads.
export const conflictRow = (file: string): string => `merge conflict markers in ${file} - resolve them before any reader trusts this file`;
export const duplicateRow = (file: string, id: string, first: number, second: number): string => `duplicate id ${file}#${id} (lines ${first + 1} and ${second + 1})`;
