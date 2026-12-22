// The lines of an ignore file, each with its own line ending. Pure: text in, values out.
import { CRLF, LF } from './ignore-file-constants.mts';
import type { Line } from './ignore-file-types.mts';

const LINE_END = /(\r?\n)$/;
const LINE = /[^\n]*\n|[^\n]+$/g;

export function splitLines(text: string): Line[]
{
    return (text.match(LINE) ?? []).map((raw) => ({ text: raw.replace(LINE_END, ''), end: LINE_END.exec(raw)?.[1] ?? '' }));
}

export const joinLines = (lines: readonly Line[]): string => lines.map((line) => line.text + line.end).join('');

// The ending most lines have; a tie goes to the line feed.
export function mainEol(lines: readonly Line[]): string
{
    const crlf = lines.filter((line) => line.end === CRLF).length;
    return crlf > lines.filter((line) => line.end === LF).length ? CRLF : LF;
}
