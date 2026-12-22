// The transcript rows that show the user is there: an AskUserQuestion answer and a message queued while a turn ran.
// Made-up content only. Shared by guard-mode, guard-park and permission-park-wiring.
import fs from 'node:fs';

export interface AnswerShape
{
    source?: string;       // permissionDecision.source; absent: the row carries none
    tool?: string;         // the tool of the answered call
    result?: unknown;      // toolUseResult
    error?: boolean;       // an error result with no answers: a rejected ask
    meta?: boolean;        // the result row is a meta row
    sidechain?: boolean;   // the result row is a seat's
}
export interface QueuedShape
{
    origin?: string;                    // attachment.origin.kind; absent: no origin
    prompt?: unknown;
    meta?: boolean;
    sidechain?: boolean;
}

let calls = 0;
const stamp = (ageMs: number): string => new Date(Date.now() - ageMs).toISOString();
const picked = { answers: { 'Go on?': 'Go on' } };

// The two rows of one answered ask: the assistant's call and the user row holding its result, `ageMs` old.
export function answerRows(ageMs: number, shape: AnswerShape = { source: 'user' }): object[]
{
    const id = `toolu_ask_${++calls}`;
    const at = stamp(ageMs);
    return [
        { type: 'assistant', timestamp: at, message: { role: 'assistant', content: [{ type: 'tool_use', id, name: shape.tool ?? 'AskUserQuestion', input: { questions: [] } }] } },
        {
            type: 'user', timestamp: at, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: shape.error ? 'The user rejected it' : 'answered', ...(shape.error ? { is_error: true } : {}) }] },
            ...(shape.source ? { permissionDecision: { decision: 'accept', source: shape.source } } : {}),
            toolUseResult: shape.error ? 'Error: the tool use was rejected' : shape.result ?? picked,
            ...(shape.meta ? { isMeta: true } : {}), ...(shape.sidechain ? { isSidechain: true } : {}),
        },
    ];
}

export function queuedRow(ageMs: number, shape: QueuedShape = { origin: 'human' }): object
{
    return {
        type: 'attachment', timestamp: stamp(ageMs), ...(shape.meta ? { isMeta: true } : {}), ...(shape.sidechain ? { isSidechain: true } : {}),
        attachment: { type: 'queued_command', commandMode: 'prompt', prompt: 'prompt' in shape ? shape.prompt : 'keep going, I am here', ...(shape.origin ? { origin: { kind: shape.origin } } : {}) },
    };
}

export const appendRows = (file: string, rows: object[]): void => fs.appendFileSync(file, rows.map((row) => JSON.stringify(row)).join('\n') + '\n');
