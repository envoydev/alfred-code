// scripts/ask-blocks.mts - every fenced `ask` block of a text, read the way lint check 61 reads it (S2).
// The lint and the ask suites import this one parser, so a change to the template shape lands in one place.
export interface AskOption { label: string; why: string; recommended: boolean }
export interface AskBlock { question: string; options: AskOption[]; body: string; index: number }

// A template may sit indented inside a numbered step; its lines are read without that indent.
const ASK_FENCE = /^[ \t]*```ask[ \t]*\n([\s\S]*?)^[ \t]*```/gm;

// A label is the text between `- '` and the LAST quote before ` - `, so an apostrophe inside it ('Hold - don't commit')
// stays in the label; an option with no why ends at its closing quote.
const labelOf = (line: string): string => { const m = line.match(/^- '(.*)' - /) || line.match(/^- '(.*)'\s*$/); return m ? (m[1] ?? '') : ''; };

export function askBlocks(text: string): AskBlock[]
{
    return [...String(text).matchAll(ASK_FENCE)].map((m) =>
    {
        const body = m[1] ?? '';
        const lines = body.split('\n').map((l) => l.trim()).filter(Boolean);
        const options = lines.filter((l) => /^- '/.test(l)).map((l) =>
        {
            const label = labelOf(l);
            return { label, why: l.slice(`- '${label}'`.length).replace(/^\s*-\s*/, ''), recommended: /\(Recommended\)$/.test(label) };
        });
        return { question: lines[0] ?? '', options, body, index: m.index ?? 0 };
    });
}
