// bundle-gate-summary.mts - a row of SUMMARY.md's bundle list from a bundle's report, and the file's text with that list in place.
import type { BundleReport, BundleRow } from './bundle-gate-types.mts';
import { BLOCK_BEGIN, BLOCK_END, SECTION_END, SEPARATOR_CELL, TABLE_LINE, UNDATED, UNFINISHED, VERDICT_HEADING, WINDOW_ROW, WINDOW_START } from './bundle-gate-constants.mts';

const cell = (text: string): string => text.replace(/\|/g, '/').replace(/\s+/g, ' ').trim();
const compare = (a: string, b: string): number => (a === b ? 0 : a < b ? -1 : 1);

// The table rows of one `## <heading>` section, as arrays of cells (header and separator dropped).
function sectionRows(lines: string[], heading: RegExp): string[][]
{
    const at = lines.findIndex((line) => heading.test(line));
    if (at < 0) return [];
    const rows: string[][] = [];
    for (const line of lines.slice(at + 1))
    {
        if (SECTION_END.test(line)) break;
        if (!TABLE_LINE.test(line)) continue;
        const cells = line.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
        if (!cells.every((c) => SEPARATOR_CELL.test(c))) rows.push(cells);
    }
    return rows.slice(1);   // the first row is the header
}

function verdictOf(lines: string[]): string
{
    const rows = sectionRows(lines, VERDICT_HEADING).filter((row) => row[1]);
    if (!rows.length) return 'no verdict table';
    return rows.length === 1 ? rows[0]?.[1] ?? '' : rows.map((row) => `${row[0]}: ${row[1]}`).join('; ');
}

export function bundleRow({ sid, text, where, rel }: BundleReport): BundleRow
{
    const lines = text.split(/\r?\n/);
    const date = WINDOW_START.exec(lines.find((line) => WINDOW_ROW.test(line)) ?? '')?.[1] ?? UNDATED;
    const open = UNFINISHED.test(text);
    const verdict = open ? 'in progress - FILL IN sections left' : verdictOf(lines);
    const lead = rel === undefined ? '' : ` ${cell(rel)} |`;
    return { sid, date, open, rel: rel ?? '', line: `|${lead} \`${cell(sid)}\` | ${date} | ${cell(verdict)} | \`${cell(where)}\` |` };
}

// By start date, an undated bundle last, then by session and project.
export const byStart = (a: BundleRow, b: BundleRow): number =>
{
    if (a.date === b.date) return compare(a.sid, b.sid) || compare(a.rel, b.rel);
    if (a.date === UNDATED) return 1;
    return b.date === UNDATED ? -1 : compare(a.date, b.date);
};

// The SUMMARY's text with the list between its markers replaced, or appended where it has none; its line ends are kept.
export function withBundleList(text: string, rows: BundleRow[], hasProjects: boolean): string
{
    const eol = /\r\n/.test(text) ? '\r\n' : '\n';
    const head = hasProjects ? ['| project | session | start | verdict | bundle |', '|---|---|---|---|---|']
        : ['| session | start | verdict | bundle |', '|---|---|---|---|'];
    const block = [BLOCK_BEGIN, '## Bundles', '', ...head, ...rows.map((row) => row.line), BLOCK_END].join(eol);
    const begin = text.indexOf(BLOCK_BEGIN);
    const end = begin < 0 ? -1 : text.indexOf(BLOCK_END, begin);
    return end >= 0 ? text.slice(0, begin) + block + text.slice(end + BLOCK_END.length)
        : text.replace(/(\r?\n)*$/, '') + eol + eol + block + eol;
}
