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

// The code fence a text leaves open, as the line that opens it again: its mark and a short info word, or ''. `open` is the
// fence the text starts inside. A fence closes on the same character, at least as long, with nothing after it.
const markOf = (fence: string) => /^(?:`+|~+)/.exec(fence)?.[0] ?? '';
function openFence(text: string, from = ''): string
{
    let open = from;
    for (const line of text.split('\n'))
    {
        const found = /^ {0,3}(`{3,20}|~{3,20})(.*)$/.exec(line);
        if (!found) continue;
        const mark = found[1] as string;
        const info = found[2] as string;
        if (!open)
        {
            if (mark[0] === '~' || !info.includes('`')) open = `${mark}${/^[ \t]*([\w+#.-]{1,20})/.exec(info)?.[1] ?? ''}`;
        }
        else if (mark[0] === open[0] && mark.length >= markOf(open).length && !info.trim()) open = '';
    }
    return open;
}
const FENCE_ROOM = 22;   // the closing line a cut adds, at its longest
const fenced = (text: string) => text.includes('```') || text.includes('~~~');

// `rest` cut at `end`: the chunk's text, what is left and the fence it starts inside. A cut inside a code fence closes it, and
// the next chunk opens it again. `rest` only ever gets shorter.
function sliced(rest: string, end: number, from: string): { body: string; after: string; open: string }
{
    const taken = rest.slice(0, end);
    const after = rest.slice(rest[end] === '\n' ? end + 1 : end);
    const open = after ? openFence(taken, from) : '';
    return { body: `${from ? `${from}\n` : ''}${taken}${open ? `\n${markOf(open)}` : ''}`, after, open };
}

// A rule too long for one part, cut at line ends (a single longer line at the room) into chunks of a part each.
function cut(r: Rule, lead: number): { rel: string; text: string }[]
{
    const chunks: { rel: string; text: string }[] = [];
    for (let rest = r.text, open = ''; rest;)
    {
        const head = headingOf(r, chunks.length > 0);
        const whole = PART_ROOM - BASE - (chunks.length ? 0 : lead) - head.length - 3 - (open ? open.length + 1 : 0);   // the lead (natives line, index) sits in part 1, with the first chunk
        const room = rest.length <= whole || !fenced(r.text) ? whole : whole - FENCE_ROOM;
        const at = rest.length <= room ? rest.length : rest.lastIndexOf('\n', room);
        const piece = sliced(rest, at > 0 ? at : Math.max(1, room), open);
        chunks.push({ rel: r.rel, text: `${head}\n${piece.body}` });
        rest = piece.after;
        open = piece.open;
    }
    return chunks;
}

// The one part of a Claude start drops whole rules, so its line says to read them; Cursor's five-part line stays as it was.
const unsentLine = (unsent: Set<string>, limit: number) => `Not sent - past part ${limit}: ${[...unsent].sort().join(', ')}${limit === 1 ? ' - read each of these files now, their rules bind too' : ''}`;
const cutLine = (rels: Set<string>, limit: number) => `Cut off at part ${limit}: ${[...rels].sort().join(', ')} - read the rest in the file`;

// The first `limit` parts, every rule left out of them whole (`unsent`) and every rule of which they hold only a part (`cut`).
// While the lines that name them have no room in the last part, its last block is shortened where its rule is a cut one, and
// else its rule goes.
function within(packed: Packed[], left: string[], limit: number): { kept: Packed[]; unsent: Set<string>; cut: Set<string> }
{
    const past = packed.slice(limit).flatMap((p) => p.blocks.map((b) => b.rel));
    const kept = packed.slice(0, limit);
    const sent = new Set(kept.flatMap((p) => p.blocks.map((b) => b.rel)));
    const unsent = new Set([...left, ...past.filter((rel) => !sent.has(rel))]);
    const cutOff = new Set(past.filter((rel) => sent.has(rel)));
    const last = kept[kept.length - 1] as Packed;
    const notes = () => (unsent.size ? unsentLine(unsent, limit).length + 2 : 0) + (cutOff.size ? cutLine(cutOff, limit).length + 2 : 0);
    while (notes() && last.blocks.length && last.used + notes() > PART_ROOM)
    {
        const block = last.blocks[last.blocks.length - 1] as Block;
        const { rel } = block;
        if (cutOff.has(rel))
        {
            const room = block.text.length - (last.used + notes() - PART_ROOM) - FENCE_ROOM;
            const at = block.text.lastIndexOf('\n', room);
            if (at > block.text.indexOf('\n'))
            {
                const open = openFence(block.text.slice(0, at));
                const text = `${block.text.slice(0, at)}${open ? `\n${markOf(open)}` : ''}`;
                last.used -= block.text.length - text.length;
                last.blocks[last.blocks.length - 1] = { rel, text };
                continue;
            }
            last.used -= block.text.length + 2;
            last.blocks.pop();
        }
        else for (const p of kept)
        {
            for (const b of p.blocks) if (b.rel === rel) p.used -= b.text.length + 2;
            p.blocks = p.blocks.filter((b) => b.rel !== rel);
        }
        if (!kept.some((p) => p.blocks.some((b) => b.rel === rel))) { cutOff.delete(rel); unsent.add(rel); }
    }
    return { kept, unsent, cut: cutOff };
}

// First fit: a cut rule's chunks alone but its last, the rest largest first, ties by name, into the first part with room;
// with `limit` 1 a rule too long for the part is left out whole, never cut.
function firstFit(always: Rule[], lead: number, limit: number): { packed: Packed[]; left: string[] }
{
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
    return { packed, left: tooLong };
}

// A rule that no part holds whole, cut at line ends over the free room of the parts in their order, a new part opened while
// `limit` allows one. null where its tail would pass part `limit`: a rule is never sent in half.
function spill(packed: Packed[], r: Rule, limit: number): Packed[] | null
{
    const trial = packed.map((p) => ({ ...p, blocks: [...p.blocks] }));
    let rest = r.text;
    let open = '';
    for (let i = 0, more = false; i < limit; i++)
    {
        const part = trial[i] || (trial[i] = { blocks: [], own: false, used: BASE });
        const head = headingOf(r, more);
        const whole = PART_ROOM - part.used - head.length - 3 - (open ? open.length + 1 : 0);
        const fits = rest.length <= whole;
        const room = fits || !fenced(r.text) ? whole : whole - FENCE_ROOM;
        const at = fits || room <= 0 ? rest.length : rest.lastIndexOf('\n', room);
        // A part with no line end in its room is passed over; an empty one cuts a longer line at the room.
        const end = fits ? rest.length : room <= 0 ? 0 : at > 0 ? at : part.blocks.length ? 0 : room;
        if (!end) continue;
        const piece = sliced(rest, end, open);
        const text = `${head}\n${piece.body}`;
        part.blocks.push({ rel: r.rel, text });
        part.used += text.length + 2;
        if (fits) return trial;
        rest = piece.after;
        open = piece.open;
        more = true;
    }
    return null;
}

// The second try: largest first as before, each rule whole where an open part has room, else cut over the room that is left
// and into the next part.
function filled(always: Rule[], lead: number, limit: number): { packed: Packed[]; left: string[] }
{
    let packed: Packed[] = [{ blocks: [], own: false, used: BASE + lead }];
    const left: string[] = [];
    const whole = (r: Rule) => `${headingOf(r)}\n${r.text}`;
    // A rule longer than all parts together can only be cut: it goes last, over the room the others leave.
    const over = (r: Rule) => whole(r).length > limit * PART_ROOM;
    for (const r of [...always].sort((a, b) => Number(over(a)) - Number(over(b)) || whole(b).length - whole(a).length || byName(a, b)))
    {
        const text = whole(r);
        const need = text.length + 2;
        const part = packed.find((p) => p.used + need <= PART_ROOM);
        if (part) { part.blocks.push({ rel: r.rel, text }); part.used += need; continue; }
        const cutOver = spill(packed, r, over(r) ? r.text.length + limit : limit);
        if (cutOver) packed = cutOver;
        else left.push(r.rel);
    }
    return { packed, left };
}

// The always-on rules in 1 to `limit` (RULE_PARTS) parts. Part 1 opens with the natives line and the members `index`, both
// counted in its room. First fit is the first try, so rules that fit keep its bytes; where it leaves a rule unsent, the
// filled packing is taken when it leaves fewer (never with `limit` 1, where nothing is cut).
export function parts(always: Rule[], { natives = [], index = '', limit = RULE_PARTS }: { natives?: string[]; index?: string; limit?: number } = {}): { parts: string[]; unsent: string[] }
{
    const nativeLine = natives.length ? `loaded natively: ${natives.join(', ')}` : '';
    const lead = [nativeLine, index].reduce((room, text) => room + (text ? text.length + 2 : 0), 0);
    const first = firstFit(always, lead, limit);
    let best = within(first.packed, first.left, limit);
    const missing = (p: { unsent: Set<string>; cut: Set<string> }) => p.unsent.size + p.cut.size;
    if (missing(best) && limit > 1)
    {
        const second = filled(always, lead, limit);
        const packed = within(second.packed, second.left, limit);
        // Fewer rules left out whole comes first: a cut rule is at least in part.
        if (packed.unsent.size < best.unsent.size || (packed.unsent.size === best.unsent.size && missing(packed) < missing(best))) best = packed;
    }
    const { kept, unsent, cut: cutOff } = best;
    const n = kept.length;
    const out = kept.map((p, i) => [opening(i + 1, n), i === 0 && nativeLine, i === 0 && index, ...p.blocks.map((b) => b.text),
        i === n - 1 && cutOff.size && cutLine(cutOff, limit), i === n - 1 && unsent.size && unsentLine(unsent, limit), closing(i + 1, n)].filter(Boolean).join('\n\n'));
    return { parts: out, unsent: [...unsent].sort() };
}
