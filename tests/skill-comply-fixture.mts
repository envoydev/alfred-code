// tests/skill-comply-fixture.mts - the transcript rows the skill-comply suites grade: a stream-json run's assistant
// and user rows with unique message and tool-call ids, and the two reads each suite makes of an expectation and a grade.
import { loadExpectation, type Expectation, type GradeResult } from '../scripts/skill-comply.mts';

interface Block { type: string; id?: string; name?: string; input?: Record<string, unknown>; text?: string; tool_use_id?: string; is_error?: boolean; content?: string }
// `parent_tool_use_id` marks a row a dispatched seat wrote; a fixture with `run.trace: 'seat'` grades those rows alone.
export interface TranscriptRow { type: string; parent_tool_use_id?: string; message: { id?: string; role: string; content: string | Block[] } }

let seq = 0;
const seatOf = (parent: string | undefined): { parent_tool_use_id?: string } => (parent ? { parent_tool_use_id: parent } : {});

export const tool = (name: string, input: Record<string, unknown>, parent?: string): TranscriptRow => ({ type: 'assistant', ...seatOf(parent), message: { id: `m${++seq}`, role: 'assistant', content: [{ type: 'tool_use', id: `t${seq}`, name, input }] } });
export const say = (text: string, parent?: string): TranscriptRow => ({ type: 'assistant', ...seatOf(parent), message: { id: `m${++seq}`, role: 'assistant', content: [{ type: 'text', text }] } });
export const user = (text: string, parent?: string): TranscriptRow => ({ type: 'user', ...seatOf(parent), message: { role: 'user', content: text } });
export const jsonl = (rows: readonly object[]): string => rows.map((row) => JSON.stringify(row)).join('\n') + '\n';
export const expectOf = (name: string): Expectation => loadExpectation(name).data;
export const failing = (result: GradeResult): string[] => result.steps.filter((step) => step.verdict === 'FAIL').map((step) => step.id);
