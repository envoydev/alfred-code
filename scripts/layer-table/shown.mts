// shown.mts - what the gate prints where a call's own result does not show its table: an audit's rows with their state words, a table cut to the host's limit.
// Pure: a command and its texts in, words out.
import { AUDIT_ERROR, AUDIT_SILENT, ROW_WORDS, STDERR_DROPPED } from './constants.mts';

// The row as the paste takes it: `redundant: x` reads `REDUNDANT: x`. A `no-evidence:` row has no word and stays as it is. null for any other line.
function auditRow(line: string): string | null {
  if (line.startsWith('no-evidence:')) return line;
  for (const { prefixes, word } of ROW_WORDS)
    for (const prefix of prefixes)
      if (prefix !== 'dormant:' && line.startsWith(prefix)) return `${word}: ${line.slice(prefix.length).trim()}`;
  return null;
}
const linesOf = (text: string): string[] => text.split('\n').map((l) => l.trimEnd()).filter(Boolean);

// The rows an audit call made: `files` the texts of the files it wrote, `output` what the call printed. '' is an empty set. null where
// a file holds a line that is no audit line, the call printed an error, or a set only looks empty: a file is empty, or no row
// was made, while the call said something unknown here or sent its errors somewhere unseen - a crashed audit leaves such a file.
export function auditRows(cmd: string, files: string[], output: string): string | null {
  const empty = files.some((t) => !t.trim());
  if (AUDIT_ERROR.test(output) || (STDERR_DROPPED.test(cmd) && empty)) return null;
  const unread = linesOf(output).some((l) => !auditRow(l) && !AUDIT_SILENT.test(l));
  const rows = new Set<string>();
  for (const line of files.flatMap(linesOf)) {
    const row = auditRow(line);
    if (row) rows.add(row);
    else if (!AUDIT_SILENT.test(line)) return null;
  }
  for (const line of linesOf(output)) {
    const row = auditRow(line);
    if (row) rows.add(row);
  }
  return unread && (empty || !rows.size) ? null : [...rows].join('\n');
}

// A print that will be cut leads with the rows a judgment question rests on, the ones no reconcile table repeats.
const rank = (row: string): number => ['JUDGMENT-DROP:', 'no-evidence:', 'REDUNDANT:'].findIndex((p) => row.startsWith(p)) >>> 0;
export const judgmentFirst = (rows: string): string => rows.split('\n').sort((a, b) => rank(a) - rank(b)).join('\n');

// A table past `max` characters: its first lines, a line naming the file that holds it whole, and its last line.
export function cutTable(table: string, max: number, file: string): string {
  const lines = table.split('\n');
  const last = (lines.pop() ?? '').slice(0, max / 2);
  const note = (left: number) => `... ${left} more lines - the whole table: ${file}`;
  let room = max - last.length - note(lines.length).length - 2;
  let kept = 0;
  while (kept < lines.length && (lines[kept] ?? '').length < room) room -= (lines[kept++] ?? '').length + 1;
  return [...lines.slice(0, kept), note(lines.length - kept), last].join('\n');
}
