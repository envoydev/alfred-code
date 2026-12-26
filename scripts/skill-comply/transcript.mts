// One ordered trace out of a transcript's text. Pure.
import { ASK_TIMEOUT_RE, harnessPrompt } from '../../stack/hooks/hook-prelude.mts';
import { bashWrites } from './bash-writes.mts';
import { BASH_WRITE_MARK, COMMAND_ROW, EXIT_STATUS, HARNESS_ONLY, SHELL_TOOLS, TEXT } from './constants.mts';
import type { Attachment, Block, Mark, Message, ParsedRun, Row, TraceEvent } from './types.mts';
import { canonical, jsonText, strings } from './values.mts';

// The run as it is read so far, with what the later rows look up in it.
interface Reading extends ParsedRun
{
    byId: Map<string | undefined, TraceEvent>; writesOf: Map<string, TraceEvent[]>; seenText: Set<string>; result: string;
}

const posix = (file: unknown): string => String(file || '').replace(/\\/g, '/');
const eventOf = (tool: string, input: Record<string, unknown>, ts: number | null): TraceEvent => ({ tool, input, inputText: jsonText(input), isError: false, failed: false, ts });

// A user row the harness wrote with no isMeta - a task notice, a command's output, a peer session's message, an
// interrupt marker - is no typed turn: it marks as an attachment.
function kindOf(text: string): string
{
    if (harnessPrompt(text) || HARNESS_ONLY.test(text)) return 'attachment';
    return COMMAND_ROW.test(text) ? 'command' : 'prompt';
}

function attachedText(attachment: Attachment): string
{
    if (attachment.type === 'hook_additional_context') return strings(attachment.content).join('\n');
    if (attachment.type === 'instructions') return (Array.isArray(attachment.files) ? attachment.files : []).map((file) => posix(file?.path)).filter(Boolean).join('\n');
    return attachment.type === 'nested_memory' ? posix(attachment.path || attachment.displayPath) : '';
}

function readAttachment(run: Reading, attachment: Attachment): void
{
    const at = run.events.length;
    if (attachment.type === 'queued_command' && typeof attachment.prompt === 'string' && attachment.prompt.trim())
    {
        run.users.push(attachment.prompt);
        run.marks.push({ at, kind: kindOf(attachment.prompt), text: attachment.prompt });
        return;
    }
    const text = attachedText(attachment);
    if (text) run.marks.push({ at, kind: 'attachment', text });
}

function readToolUse(run: Reading, block: Block, ts: number | null): void
{
    if (block.id && run.byId.has(block.id)) return;
    const input = block.input && typeof block.input === 'object' ? block.input : {};
    const event = eventOf(String(block.name || ''), input, ts);
    run.events.push(event);
    if (block.id) run.byId.set(block.id, event);
    if (canonical(event.tool) !== 'Bash' || typeof input.command !== 'string') return;
    const writes = bashWrites(input.command).map(({ path: file, content }) => eventOf('Write', { file_path: file, content, synthetic: BASH_WRITE_MARK }, ts));
    run.events.push(...writes);
    if (block.id && writes.length) run.writesOf.set(block.id, writes);
}

function readAssistant(run: Reading, message: Message, blocks: readonly Block[], ts: number | null): void
{
    for (const block of blocks)
    {
        if (block?.type === 'tool_use') { readToolUse(run, block, ts); continue; }
        if (block?.type !== 'text' || typeof block.text !== 'string' || !block.text.trim()) continue;
        const key = `${message.id || ''}|${block.text}`;
        if (run.seenText.has(key)) continue;
        run.seenText.add(key);
        run.events.push(eventOf(TEXT, { text: block.text }, ts));
        run.lastMessage = block.text;
    }
}

function readToolResult(run: Reading, block: Block): void
{
    const event = run.byId.get(block.tool_use_id);
    if (event === undefined) return;
    event.isError = block.is_error === true;
    const text = typeof block.content === 'string' ? block.content : strings(block.content).join('\n');
    event.failed = event.isError && !(SHELL_TOOLS.has(canonical(event.tool)) && EXIT_STATUS.test(text));
    // a write-only call that exits non-zero failed in one of its steps: its writes may not exist
    for (const write of run.writesOf.get(String(block.tool_use_id)) ?? []) { write.isError = event.isError; write.failed = event.isError; }
    if (canonical(event.tool) === 'AskUserQuestion' && ASK_TIMEOUT_RE.test(text)) event.timedOut = true;
}

function readUser(run: Reading, row: Row, message: Message): void
{
    const blocks = Array.isArray(message.content) ? message.content : [];
    // A harness-written row (a loaded skill body, a hook injection) is no user turn - the
    // skill's own receipt template must never count as the words it asks the run to quote.
    if (row.isMeta === true)
    {
        const text = typeof message.content === 'string' ? message.content : blocks.filter((block) => block?.type === 'text' && typeof block.text === 'string').map((block) => block.text).join('\n');
        run.marks.push({ at: run.events.length, kind: 'attachment', text });
        return;
    }
    // A compaction summary, and text riding a tool-result row, are the harness's too.
    const isSummary = row.isCompactSummary === true;
    const isHarness = isSummary || blocks.some((block) => block?.type === 'tool_result');
    const readText = (text: string): void =>
    {
        run.users.push(text);
        run.marks.push({ at: run.events.length, kind: isHarness ? 'attachment' : kindOf(text), text, ...(isSummary ? { compact: true } : {}) });
    };
    if (typeof message.content === 'string') { readText(message.content); return; }
    for (const block of blocks)
    {
        if (block?.type === 'text' && typeof block.text === 'string') readText(block.text);
        else if (block?.type === 'tool_result') readToolResult(run, block);
    }
}

function readRow(run: Reading, row: Row): void
{
    const stamp = typeof row.timestamp === 'string' ? Date.parse(row.timestamp) : NaN;
    const ts = Number.isFinite(stamp) ? stamp : null;
    if (row.type === 'attachment' && row.attachment && typeof row.attachment === 'object') readAttachment(run, row.attachment);
    else if (row.type === 'assistant' && row.message && Array.isArray(row.message.content)) readAssistant(run, row.message, row.message.content, ts);
    else if (row.type === 'user' && row.message) readUser(run, row, row.message);
    else if (row.type === 'result' && typeof row.result === 'string') run.result = row.result;
}

function rowOf(line: string): Row | null
{
    try
    {
        const row: unknown = JSON.parse(line);
        return row && typeof row === 'object' ? row : null;
    }
    catch { return null; }
}

/**
 * Reads one ordered trace of the MAIN session: tool calls (deduplicated by id - a streamed message can repeat a block) and
 * assistant text blocks. A subagent's lines are its own session, not this one.
 * @param text - The transcript, one JSON row a line; a line that holds no row is counted in `bad`.
 * @param options - `sidechain` says the text IS a seat's own transcript (`subagents/agent-*.jsonl`, every row marked
 * isSidechain). `seat` reads the other half of a stream-json run: ONLY the rows a dispatched seat wrote (each carries
 * `parent_tool_use_id`), the main session's rows and its result row dropped - a fixture whose steps grade the seat's own work
 * (`run.trace: 'seat'`).
 * @returns The run. Each event carries `ts`, its row's timestamp in ms, null when the row has none. `marks` place the user
 * rows in the trace: `at` is how many events came before the row, `kind` a typed `prompt`, a `<command-name>` row (`command`,
 * still a user turn) or a harness-written `attachment` (a hook's text, a skill body - no user turn); a tool result is no mark.
 * A session file's `attachment` rows mark too: a hook's additionalContext (its text), the instruction files a session or a
 * seat loaded (their paths, one per line), and a prompt typed while the run was busy (`queued_command`, a typed `prompt`).
 */
export function parseTranscript(text: string, { sidechain = false, seat = false }: { sidechain?: boolean; seat?: boolean } = {}): ParsedRun
{
    const run: Reading = { events: [], users: [], marks: [], lastMessage: '', bad: 0, byId: new Map(), writesOf: new Map(), seenText: new Set(), result: '' };
    for (const line of String(text).split('\n').filter((candidate) => candidate.trim()))
    {
        const row = rowOf(line);
        if (row === null) { run.bad++; continue; }
        const isLeftOut = seat ? !row.parent_tool_use_id : (row.isSidechain === true && !sidechain) || row.parent_tool_use_id;
        if (!isLeftOut) readRow(run, row);
    }
    const marks: Mark[] = run.marks;
    return { events: run.events, users: run.users, lastMessage: run.lastMessage || run.result, bad: run.bad, marks };
}
