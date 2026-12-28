// A four-column table as the guided walks paste it: aligned by the tool, so no markdown renderer measures it. Pure.
import type { Row4 } from './types.mts';

/** The header, a rule line, the rows and the rule line again; the last column is not padded. */
export function tableLines(header: Row4, rows: Row4[]): string[]
{
    const width = (c: 0 | 1 | 2 | 3): number => Math.max(header[c].length, ...rows.map((r) => r[c].length));
    const [w0, w1, w2, w3] = [width(0), width(1), width(2), width(3)];
    const line = (r: Row4): string => `${r[0].padStart(w0)} | ${r[1].padEnd(w1)} | ${r[2].padEnd(w2)} | ${r[3]}`;
    const rule = `${'-'.repeat(w0)}-+-${'-'.repeat(w1)}-+-${'-'.repeat(w2)}-+-${'-'.repeat(w3)}`;
    return [line(header), rule, ...rows.map(line), rule];
}
