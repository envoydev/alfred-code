// TEST HELPER (not shipped): the transcript rows the analyzer's audit suites build and the analyzer run over them, for
// tests/analyze-usage-audit.test.mts, analyze-usage-audit-c07.test.mts and analyze-usage-audit-1011.test.mts.
// ANALYZE_USAGE_SCRIPT points them at another copy of the analyzer, to show a test failing on it. Nothing here asserts.
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export type Row = Record<string, unknown>;
interface CheckReportRun { status: number | null; out: string }

const SCRIPT = process.env.ANALYZE_USAGE_SCRIPT || path.join(import.meta.dirname, '..', 'scripts', 'analyze-usage.js');

export const line = (o: unknown): string => JSON.stringify(o) + '\n';
export const usage = (input: number, cc: number, cr: number, out: number): Row => ({ input_tokens: input, cache_creation_input_tokens: cc, cache_read_input_tokens: cr, output_tokens: out });
export const T = (n: number): string => `2026-07-15T07:${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}.000Z`;

// One suite's row builders and its temp dir; `cwd`, where given, is stamped on every assistant, result and human row.
export function suiteRows(tmpPrefix: string, cwd?: string) {
  const at: Row = cwd === undefined ? {} : { cwd };
  const asst = (id: string, ts: string, content: unknown[], extra: Row = {}): Row => ({ type: 'assistant', timestamp: ts, ...at, message: { id, model: 'claude-sonnet-5', usage: usage(1, 0, 100, 5), content, ...extra } });
  const tool = (id: string, name: string, input: Row): Row => ({ type: 'tool_use', id, name, input });
  const sh = (id: string, command: string, extra: Row = {}): Row => tool(id, 'Bash', { command, ...extra });
  const res = (ts: string, id: string, content: unknown, isError?: boolean): Row => ({ type: 'user', timestamp: ts, ...at, message: { content: [{ type: 'tool_result', tool_use_id: id, content, ...(isError ? { is_error: true } : {}) }] } });
  const human = (ts: string, text: string, parent?: string): Row => ({ type: 'user', timestamp: ts, ...at, parentUuid: parent || `p-${ts}`, origin: { kind: 'human' }, message: { content: text } });
  const said = (id: string, ts: string, text: string): Row => asst(id, ts, [{ type: 'text', text }], { stop_reason: 'end_turn' });
  const tmp = (): string => fs.mkdtempSync(path.join(os.tmpdir(), tmpPrefix));
  return { asst, tool, sh, res, human, said, tmp };
}

export function write(dir: string, rows: unknown[], name = 'session.jsonl'): string {
  const file = path.join(dir, name);
  fs.writeFileSync(file, rows.map(line).join(''));
  return file;
}
export const run = (args: string[]) => JSON.parse(execFileSync(process.execPath, [SCRIPT, ...args, '--json'], { encoding: 'utf8' }));
export const text = (args: string[]): string => execFileSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' });

// `--check-report <file>` exits 1 on a finding: its exit code and what it printed, whichever way it ended.
export function checkReport(file: string): CheckReportRun {
  const result = spawnSync(process.execPath, [SCRIPT, '--check-report', file], { encoding: 'utf8' });
  return { status: result.status, out: result.stdout };
}
