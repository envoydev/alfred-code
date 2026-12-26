// installer-managed - update overwrites local edits; put project policy in a separate hook file.
//
// rules-session-parts.mts - the rules as the texts a start sends: each under its heading, packed into parts of PART_ROOM
// characters. Rules in, texts out.
import type { Block, Packed, Rule } from './rules-session-types.mts';
import { PART_ROOM, RULE_PARTS } from './rules-session-constants.mts';

const opening = (k: number, n: number) => `Project rules, part ${k} of ${n} - binding instructions for this project`;
const closing = (k: number, n: number) => `End of project rules, part ${k} of ${n}`;
const BASE = opening(1, 1).length + closing(1, 1).length + 2;   // k and n stay one digit, so the room never moves
// A rule's heading and the lines under it: a Cursor member rule's binding line, a path rule's globs.
const headingOf = (r: Rule, more?: boolean) => [`## ${r.name} (${r.rel})${more ? ' - continued' : ''}${r.note ? ` - ${r.note}` : ''}`, ...(r.lines || []),
    ...(r.globs && r.globs.length ? [`- applies to: ${r.globs.join(', ')}`] : [])].join('\n');
const byName = (a: { name: string; rel: string }, b: { name: string; rel: string }) => (a.name < b.name ? -1 : a.name > b.name ? 1 : a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0);

// A rule too long for one part, cut at line ends (a single longer line at the room) into chunks of a part each.
function cut(r: Rule, lead: number): { rel: string; text: string }[]
{
    const chunks: { rel: string; text: string }[] = [];
    for (let rest = r.text; rest;)
    {
        const head = headingOf(r, chunks.length > 0);
        const room = PART_ROOM - BASE - (chunks.length ? 0 : lead) - head.length - 3;   // the lead (natives line, index) sits in part 1, with the first chunk
        const at = rest.length <= room ? rest.length : rest.lastIndexOf('\n', room);
        const end = at > 0 ? at : room;
        chunks.push({ rel: r.rel, text: `${head}\n${rest.slice(0, end)}` });
        rest = rest.slice(rest[end] === '\n' ? end + 1 : end);
    }
    return chunks;
}

// The always-on rules in 1 to `limit` (RULE_PARTS) parts: a cut rule's chunks alone but its last, the rest first fit, largest first, ties by
// name; with `limit` 1 a rule too long for the part is left out whole, never cut. Part 1 opens with the natives line and the members `index`, both counted in its room. Past the last part a rule is
// unsent, and so is that part's last block while the unsent line has no room beside it.
export function parts(always: Rule[], { natives = [], index = '', limit = RULE_PARTS }: { natives?: string[]; index?: string; limit?: number } = {}): { parts: string[]; unsent: string[] }
{
    const nativeLine = natives.length ? `loaded natively: ${natives.join(', ')}` : '';
    const lead = [nativeLine, index].reduce((room, text) => room + (text ? text.length + 2 : 0), 0);
    const packed: Packed[] = [];
    const open = (own: boolean): Packed => { const fresh: Packed = { blocks: [], own, used: BASE + (packed.length ? 0 : lead) }; packed.push(fresh); return fresh; };
    const add = (p: Packed, b: Block) => { p.blocks.push(b); p.used += b.text.length + 2; };
    const blocks: (Block & { name: string })[] = [];
    const tooLong: string[] = [];
    for (const r of [...always].sort(byName))
    {
        const text = `${headingOf(r)}\n${r.text}`;
        if (BASE + lead + text.length + 2 <= PART_ROOM) blocks.push({ rel: r.rel, name: r.name, text });
        else if (limit === 1) tooLong.push(r.rel);   // one part holds no chunk of a rule it cannot hold whole, and its rest would crowd the others out
        else
        {
            // The last chunk's part takes other rules that fit beside it: a short tail alone wasted a part (2026-11-22).
            const chunks = cut(r, lead);
            chunks.forEach((chunk, i) => add(open(i < chunks.length - 1), chunk));
        }
    }
    blocks.sort((a, b) => b.text.length - a.text.length || byName(a, b));
    for (const b of blocks) add(packed.find((q) => !q.own && q.used + b.text.length + 2 <= PART_ROOM) || open(false), b);
    if (!packed.length) open(false);
    const unsent = new Set([...tooLong, ...packed.slice(limit).flatMap((p) => p.blocks.map((b) => b.rel))]);
    const kept = packed.slice(0, limit);
    const last = kept[kept.length - 1] as Packed;
    const unsentLine = () => `Not sent - past part ${limit}: ${[...unsent].sort().join(', ')}`;
    while (unsent.size && last.blocks.length && last.used + unsentLine().length + 2 > PART_ROOM)
    {
        const b = last.blocks.pop() as Block;
        last.used -= b.text.length + 2;
        unsent.add(b.rel);
    }
    const n = kept.length;
    const out = kept.map((p, i) => [opening(i + 1, n), i === 0 && nativeLine, i === 0 && index, ...p.blocks.map((b) => b.text),
        i === n - 1 && unsent.size && unsentLine(), closing(i + 1, n)].filter(Boolean).join('\n\n'));
    return { parts: out, unsent: [...unsent].sort() };
}
