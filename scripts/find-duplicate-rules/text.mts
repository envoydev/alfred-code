// A rule or skill body as blocks, sentences and shingles, and the blocks a pin covers. Pure.
import { FENCE, FRONTMATTER_EDGE, SHINGLE } from './constants.mts';
import type { Block, PinCopy, Registry } from './types.mts';

const squash = (s: string) => s.replace(/\s+/g, ' ');

// A fence closes on its own mark, at least as long as the one that opened it and with nothing after it: a longer fence
// holds the shorter fences shown inside it.
const closesFence = (mark: RegExpExecArray, open: string): boolean =>
    mark[1]?.[0] === open[0] && (mark[1]?.length ?? 0) >= open.length && !mark[2]?.trim();

// The file cut into blocks, each with the line it starts on. Frontmatter and fenced code are skipped;
// a bullet, a numbered step, a heading and a table row each open a block of their own, a blank line
// closes one, and a wrapped line continues it.
export function blocksOf(text: string): Block[]
{
    const lines = text.split(/\r?\n/);
    const blocks: Block[] = [];
    let start = 0;
    if (FRONTMATTER_EDGE.test(lines[0] || ''))
    {
        const end = lines.findIndex((l, k) => k > 0 && FRONTMATTER_EDGE.test(l));
        if (end > 0) start = end + 1;
    }
    let cur: Block | null = null;
    let fence: string | null = null;
    const close = () => { if (cur) blocks.push(cur); cur = null; };
    for (const [i, line] of lines.entries())
    {
        if (i < start) continue;
        const mark = FENCE.exec(line);
        if (fence !== null) { if (mark && closesFence(mark, fence)) fence = null; continue; }
        if (mark) { close(); fence = mark[1] as string; continue; }
        if (!line.trim()) { close(); continue; }
        if (/^\s*([-*+]\s|\d+\.\s|#{1,6}\s|\|)/.test(line) || !cur) { close(); cur = { line: i + 1, text: line.trim() }; }
        else cur.text += ` ${line.trim()}`;
        if (/^\s*(#{1,6}\s|\|)/.test(line)) close();
    }
    close();
    return blocks;
}

// A block's sentences - split after . ! or ? when the next word opens a new sentence, never after 'e.g.' or 'i.e.'.
export function sentencesOf(block: Block): string[]
{
    const body = block.text.replace(/^([-*+]|\d+\.)\s+/, '');
    return body.split(/(?<=[.!?])(?<!\b(?:e\.g|i\.e)\.)\s+(?=[A-Z`'*(_[])/).map((s) => s.trim()).filter(Boolean);
}

export const wordsOf = (sentence: string) => sentence.toLowerCase().replace(/[^a-z0-9<>'\s-]/g, ' ').split(/\s+/).filter(Boolean);

export function shinglesOf(words: string[]): Set<string>
{
    const out = new Set<string>();
    for (let i = 0; i + SHINGLE <= words.length; i += 1) out.add(words.slice(i, i + SHINGLE).join(' '));
    return out;
}

// `${file}\0${blockIndex}` -> the pin names whose marker sits in that block.
export function pinnedBlocks(registry: Registry | null | undefined, blocksByFile: Map<string, Block[]>): Map<string, Set<string>>
{
    const pins = new Map<string, Set<string>>();
    for (const [name, rule] of Object.entries((registry && registry.rules) || {}))
    {
        for (const copy of [rule.owner, ...(rule.sites || [])].filter((copy): copy is PinCopy => Boolean(copy)))
        {
            const blocks = blocksByFile.get(copy.file);
            if (!blocks || typeof copy.marker !== 'string' || !copy.marker.trim()) continue;
            const marker = squash(copy.marker.trim());
            blocks.forEach((b, k) =>
            {
                if (!squash(b.text).includes(marker)) return;
                const key = `${copy.file}\0${k}`;
                const names = pins.get(key);
                if (names) names.add(name);
                else pins.set(key, new Set([name]));
            });
        }
    }
    return pins;
}
