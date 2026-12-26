// transcript-view-pack.mts - the evidence pack: the typed prompts, the asks with their answers, the runs, the errored results and the moments the analyzer flagged.
import type { Block, Moment, PackInput, Row, UsageReport } from './transcript-view-types.mts';
import { ASK_TOOL, COMMAND_NAME, DISPATCH_TOOLS, LIMIT, WIDTH } from './transcript-view-constants.mts';
import { blocks, hms, inputHead, oneLine, resultText, summary, typedText } from './transcript-view-rows.mts';

const at = ({ L, o }: Row): string => `L${L} ${hms(o.timestamp)}`;

function askLine(row: Row, ask: Block, answers: Map<string, { L: number; result: Block }>): string
{
    const answer = ask.id === undefined ? undefined : answers.get(ask.id);
    const questions = (ask.input?.questions || []).map((q) => `${q.question} [${(q.options || []).map((option) => option && option.label).join(' | ')}]`).join(' / ');
    const said = answer ? `L${answer.L}${answer.result.is_error ? ' ERROR' : ''} ${oneLine(resultText(answer.result), WIDTH.answer)}` : 'no answer in the transcript';
    return `${at(row)} ASK ${oneLine(questions, WIDTH.ask)}\n  -> ${said}`;
}

// Every ask with its answer, joined by the tool call's id.
function askLines(rows: Row[]): string[]
{
    const answers = new Map<string, { L: number; result: Block }>();
    for (const row of rows) for (const b of blocks(row.o)) if (b.type === 'tool_result' && b.tool_use_id) answers.set(b.tool_use_id, { L: row.L, result: b });
    return rows.flatMap((row) => blocks(row.o).filter((b) => b.type === 'tool_use' && b.name === ASK_TOOL).map((b) => askLine(row, b, answers)));
}

function runLines(row: Row): string[]
{
    const isRun = (b: Block): boolean => b.type === 'tool_use' && b.name !== undefined && (b.name === 'Skill' || DISPATCH_TOOLS.includes(b.name));
    const runs = blocks(row.o).filter(isRun).map((b) => `${at(row)} ${b.name} ${oneLine(inputHead(b.name, b.input), WIDTH.run)}`);
    const command = COMMAND_NAME.exec(typedText(row.o) ?? '');
    return command ? [...runs, `${at(row)} command ${command[1]}`] : runs;
}

function errorLines(rows: Row[], who: string): string[]
{
    const names = new Map<string | undefined, string | undefined>();
    for (const row of rows) for (const b of blocks(row.o)) if (b.type === 'tool_use') names.set(b.id, b.name);
    return rows.flatMap((row) => blocks(row.o).filter((b) => b.type === 'tool_result' && b.is_error)
        .map((b) => `${who}${at(row)} ${names.get(b.tool_use_id) || 'tool'}: ${oneLine(resultText(b), WIDTH.error)}`));
}

// The analyzer's flagged moments: one per timestamp its --json names, in time order.
function flagged(usage: UsageReport | null): Moment[]
{
    const main = usage?.main ?? {};
    const efficiency = main.efficiency ?? {};
    const out: Moment[] = [];
    const add = (kind: string, ts: unknown, detail?: string | null): void => { if (typeof ts === 'string' && ts) out.push({ kind, ts, detail: detail || '' }); };
    const timeOf = (item: string | { ts?: string } | null): unknown => (typeof item === 'string' ? item : item?.ts);
    for (const s of main.spikes || []) add('context spike', s.ts, `+${s.delta} to ${s.ctx}${s.causes ? ` - ${s.causes}` : ''}`);
    for (const c of efficiency.cacheMissAt || []) add('cache miss', c?.ts, c && `re-cached ${c.recached}`);
    for (const t of efficiency.unverifiedGreenClaims || []) add('green claim with no check', timeOf(t));
    for (const t of efficiency.commitsUnchecked || []) add('commit with no check', timeOf(t));
    for (const c of efficiency.compactionRereads || []) add('compaction re-read', c?.ts, c && `${c.files} files, ${c.chars} chars`);
    for (const t of (main.topResults || []).slice(0, LIMIT.largeResults)) add('large tool result', t?.ts, t && `${t.name} ${t.label || ''} ${t.chars} chars${t.error ? ' ERROR' : ''}`);
    return out.sort((a, b) => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : 0));
}

// The last row at or before a moment, up to the first row past it; -1 where the first dated row is past it.
function rowIndexAt(rows: Row[], ts: string): number
{
    let index = -1;
    for (const [i, { o }] of rows.entries())
    {
        if (typeof o.timestamp !== 'string') continue;
        if (o.timestamp > ts) break;
        index = i;
    }
    return index;
}

// A moment's heading, then the rows that led to it.
function momentLines(rows: Row[], { kind, ts, detail }: Moment): string[]
{
    const heading = `### ${kind} @ ${hms(ts)}${detail ? ` - ${detail}` : ''}`;
    const last = rowIndexAt(rows, ts);
    if (last < 0) return [heading, '(no row at or before this time)'];
    const lines: string[] = [];
    for (let i = last; i >= 0 && lines.length < LIMIT.momentRows; i--) { const row = rows[i]; const line = row && summary(row); if (line) lines.unshift(line); }
    return [heading, ...lines];
}

export function pack({ name, rows, usage, seats, max }: PackInput): string
{
    const typed = rows.filter((row) => typedText(row.o) !== null);
    const asks = askLines(rows);
    const runs = rows.flatMap(runLines);
    const errors = [...errorLines(rows, ''), ...seats.flatMap((seat) => errorLines(seat.rows, seat.who))];
    const moments = flagged(usage);
    const text = `${[
        `# Evidence pack - ${name} (${rows.length} rows)`, '',
        'Every line is `L<n> <time>` - the locator a report row cites. `show <transcript> <L>` prints a row whole (bounded).', '',
        `## Typed prompts (${typed.length})`, ...typed.map((row) => `${at(row)} ${oneLine(typedText(row.o), WIDTH.packTyped)}`), '',
        `## Asks and answers (${asks.length})`, ...asks, '',
        `## Skill, command and dispatch runs (${runs.length})`, ...runs, '',
        `## Errored tool results (${errors.length}${seats.length ? `, ${seats.length} seat transcript(s) read` : ''})`, ...errors, '',
        `## Flagged moments (${moments.length}, from the analyzer's --json)`, ...moments.flatMap((moment) => momentLines(rows, moment)),
    ].join('\n')}\n`;
    return text.length > max ? `${text.slice(0, max)}\n... [pack cut at ${max} chars - ${text.length - max} more; narrow with timeline / grep]\n` : text;
}
