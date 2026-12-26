// The git preferences doc as text: its entries, their fences and fields, and which lines are the user's own. Pure.
import type { Section, SeedEntry, Span, Unit, Wraps } from './docs-types.mts';
import { FIELD_LINE, ID_LINE, LOCKED_FIELDS, LOCKED_LINE, WRAP_END } from './docs-constants.mts';

// The seed's entries, each with its locked key: the text from its `##` heading up to the next one.
export function seedEntries(seed: string): SeedEntry[]
{
    return seed.split(/\n(?=## )/).filter((part) => part.startsWith('## ')).map((part) => {
        const m = /<!--\s*locked:\s*([a-z][a-z-]*)\s*-->/.exec(part);
        return { text: part.replace(/\s+$/, ''), locked: m ? m[1] : null };
    });
}

export const foldText = (t: unknown): string => String(t || '').replace(/\s+/g, ' ').trim();
export const fieldsOf = (sec: Section): string => LOCKED_FIELDS.map((f) => foldText(sec.fields[f])).join('\n');

// The capture parser's own fence rule: per line, the index of the line that opened its fence (-1: outside one), and the
// opener of a fence still open at the end (-1: none).
export function fences(lines: string[]): { at: number[], open: number }
{
    let mark = '';
    let open = -1;
    const at = lines.map((line, i) =>
    {
        const own = /^\s*(`{3,}|~{3,})/.exec(line)?.[1]?.[0] ?? '';
        const inside = mark ? open : own ? i : -1;
        if (mark) { if (own === mark) { mark = ''; open = -1; } }
        else if (own) { mark = own; open = i; }
        return inside;
    });
    return { at, open };
}
// The doc's entries as line spans, a `##` heading to the next one; a fenced block is the entry's text.
export function entrySpans(lines: string[]): Span[]
{
    const out: Span[] = [];
    const { at } = fences(lines);
    lines.forEach((line, i) =>
    {
        if (at[i] !== -1 || !/^## ./.test(line)) return;
        if (out.length) (out[out.length - 1] as Span).end = i;
        out.push({ start: i, end: lines.length });
    });
    return out;
}
// The first line outside every fence that `re` takes; -1 when there is none.
export const unfenced = (lines: string[], re: RegExp): number =>
{
    const { at } = fences(lines);
    return lines.findIndex((line, i) => at[i] === -1 && re.test(line));
};
// A line of the doc's head, above its first entry and outside a fence; -1 when there is none.
export const headLine = (lines: string[], re: RegExp): number => unfenced(lines.slice(0, entrySpans(lines)[0]?.start ?? lines.length), re);

// The lines under an entry's heading, a fenced block one unit, each with whether a blank line stood before it.
function unitsOf(block: string[]): Unit[]
{
    const out: Unit[] = [];
    const { at } = fences(block);
    let gap = false;
    for (let i = 1; i < block.length; i++)
    {
        const line = block[i] as string;
        const fenced = at[i] !== -1;
        if (fenced && at[i] === at[i - 1]) { (out[out.length - 1] as Unit).text += `\n${line}`; continue; }
        if (!fenced && !line.trim()) { gap = true; continue; }
        out.push({ at: i, text: line, fenced, gap });
        gap = false;
    }
    return out;
}
export const knownUnits = (entries: string[]): Set<string> => new Set(entries.flatMap((text) => unitsOf(text.split('\n')).map((u) => u.text.trim())));

// The user's own lines of an entry: all but its heading, the id, lock and field lines the capture's parser reads (the
// first of each) and the lines a release wrote there (`known`). A further line of a field the entry's text (`seeded`)
// lacks is indented, or it would be the one read after a restore. An empty field the text lacks holds nothing to log, so
// it is the user's line. `wrapped` are the lines that belong to a field line (`wraps`).
export function ownLines(block: string[], known: Set<string>, seeded: Section['fields'], wrapped: Set<number>): string[]
{
    const read = new Set<string>();
    const out: string[] = [];
    let gap = false;
    for (const unit of unitsOf(block))
    {
        gap ||= unit.gap;
        if (wrapped.has(unit.at)) continue;
        const field = unit.fenced ? null : FIELD_LINE.exec(unit.text);
        const name = field?.[1];
        const kind = unit.fenced ? undefined : ID_LINE.test(unit.text) ? 'id' : LOCKED_LINE.test(unit.text) ? 'locked' : name;
        if (kind && !read.has(kind))
        {
            read.add(kind);
            if (!name || name in seeded || foldText(field?.[2])) continue;
        }
        if (known.has(unit.text.trim())) continue;
        if (out.length && gap) out.push('');
        out.push(...`${name && !(name in seeded) ? '  ' : ''}${unit.text}`.split('\n'));
        gap = false;
    }
    return out;
}

// The lines right under each field line, which the parser does not read. Where the field with its first k of them is that
// field of a released entry (`refs`), those are `released` text: `fields` holds it joined. Where no k is, the field was
// edited, and the lines are all part of it, as Markdown reads a line right under a list item (`edited`, `whole` joined).
export function wraps(block: string[], sec: Section, refs: Section[]): Wraps
{
    const out: Wraps = { fields: { ...sec.fields }, released: new Set(), whole: {}, edited: new Set() };
    const { at } = fences(block);
    const read = new Set<string>();
    const ends = (i: number): boolean => at[i] !== -1 || !(block[i] as string).trim() || WRAP_END.test(block[i] as string) || FIELD_LINE.test(block[i] as string);
    block.forEach((line, i) =>
    {
        const name = at[i] === -1 ? FIELD_LINE.exec(line)?.[1] : undefined;
        if (!name || read.has(name)) return;
        read.add(name);
        let end = i + 1;
        while (end < block.length && !ends(end)) end++;
        const run = block.slice(i + 1, end);
        const known = refs.map((r) => r.fields[name]).filter((v) => v !== undefined).map(foldText);
        const longest = Math.max(0, ...known.map((t) => t.length));
        let joined = foldText(sec.fields[name]);
        let k = known.includes(joined) ? 0 : -1;
        // past the longest released text no further line can match
        for (let n = 0; n < run.length && joined.length <= longest; n++)
        {
            joined = `${joined} ${foldText(run[n])}`.trim();
            if (!known.includes(joined)) continue;
            k = n + 1;
            out.fields[name] = joined;
        }
        for (let n = 1; n <= k; n++) out.released.add(i + n);
        // an empty field no release has is not read, so nothing would log its lines
        if (k >= 0 || !(foldText(sec.fields[name]) || known.length)) return;
        out.whole[name] = foldText([sec.fields[name], ...run].join(' '));
        for (let n = 1; n <= run.length; n++) out.edited.add(i + n);
    });
    out.whole = { ...out.fields, ...out.whole };
    return out;
}
