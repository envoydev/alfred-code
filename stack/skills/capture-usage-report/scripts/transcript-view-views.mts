// transcript-view-views.mts - the text of three views over a transcript's rows: the timeline, the rows shown whole and the matches of a pattern.
import type { Block, Row } from './transcript-view-types.mts';
import { LIMIT, LINE_SPEC, WIDTH } from './transcript-view-constants.mts';
import { blocks, clip, errorDetail, hms, oneLine, resultText, summary, typedText, UsageError } from './transcript-view-rows.mts';

export function timeline(rows: Row[], from: number, to: number): string
{
    return rows.filter((row) => row.L >= from && row.L <= to).map(summary).filter(Boolean).join('\n');
}

// The line numbers a spec names: `12`, `L12`, `12-20`, joined by commas; one range takes in LIMIT.showSpan lines past its start at most.
function wantedLines(spec: string): Set<number>
{
    const want = new Set<number>();
    for (const part of spec.split(','))
    {
        const m = LINE_SPEC.exec(part.trim());
        if (!m) throw new UsageError(`bad line spec '${part}'`);
        const first = Number(m[1]);
        const last = Math.min(m[2] ? Number(m[2]) : first, first + LIMIT.showSpan);
        for (let n = first; n <= last; n++) want.add(n);
    }
    return want;
}

function blockText(b: Block): string[]
{
    if (b.type === 'text') return [b.text ?? ''];
    if (b.type === 'tool_use') return [`[tool_use ${b.name} ${b.id || ''}] ${JSON.stringify(b.input || {})}`];
    if (b.type === 'tool_result') return [`[tool_result ${b.tool_use_id || ''}${b.is_error ? ' ERROR' : ''}] ${resultText(b)}`];
    return b.type === 'thinking' ? ['[thinking]'] : [];
}

export function show(rows: Row[], spec: string, chars: number): string
{
    const want = wantedLines(spec);
    const shown = rows.filter((row) => want.has(row.L)).map(({ L, o }) =>
    {
        const body = blocks(o).flatMap(blockText);
        if (!body.length && o.type === 'system') body.push(String(o.content || o.subtype || ''));
        return `== L${L} ${o.type} ${o.timestamp || ''}\n${clip(body.join('\n'), chars)}`;
    });
    return shown.join('\n\n') || `no row at ${spec}`;
}

// The texts of a row a pattern is tried on, each with who said it; a role leaves the others out.
function searched({ o }: Row, role: string | null): [string, string][]
{
    if (o.type === 'assistant' && (!role || role === 'assistant'))
    {
        return blocks(o).flatMap((b): [string, string][] =>
        {
            if (b.type === 'text') return [['assistant', String(b.text)]];
            return b.type === 'tool_use' ? [[`assistant ${b.name}`, JSON.stringify(b.input || {})]] : [];
        });
    }
    if (o.type !== 'user') return [];
    const typed = !role || role === 'user' ? typedText(o) : null;
    const results = !role || role === 'result' ? blocks(o).filter((b) => b.type === 'tool_result') : [];
    return [...(typed === null ? [] : [['USER', typed] satisfies [string, string]]), ...results.map((b): [string, string] => [`result${b.is_error ? ' ERROR' : ''}`, resultText(b)])];
}

export function grep(rows: Row[], pattern: string, role: string | null): string
{
    let re: RegExp;
    try { re = new RegExp(pattern, 'i'); } catch (e) { throw new UsageError(`bad regex (${errorDetail(e)})`); }
    const out: string[] = [];
    for (const row of rows)
    {
        for (const [who, text] of searched(row, role))
        {
            const m = re.exec(text);
            if (!m) continue;
            const at = Math.max(0, m.index - LIMIT.matchMargin);
            out.push(`L${row.L} ${hms(row.o.timestamp)} ${who}: ${at ? '...' : ''}${oneLine(text.slice(at, m.index + m[0].length + LIMIT.matchMargin), WIDTH.match)}`);
            if (out.length >= LIMIT.matches) return [...out, `... (first ${LIMIT.matches} matches)`].join('\n');
        }
    }
    return out.join('\n') || 'no match';
}
