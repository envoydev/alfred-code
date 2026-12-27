// guard-stop-contract-io.mts - what guard-stop-contract-command.mts reads from the disk beside its transcript scans, its parked list and its error readers.
// A part of that command.
import fs, { type Dirent } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { AUTO_LINE_FENCE_RE, AUTO_LINE_RE, NO_TEST_RULE_RE, SUBAGENT_ROWS_BYTES, TEST_CONFIG_RE, TEST_DIR_RE, TEST_FILE_RE, TEST_RULE_QUALIFIER_RE } from './guard-stop-contract-closes-constants.mts';
import type { AskQ, Payload, Row, ToolInput } from './guard-stop-contract-types.mts';
const require = createRequire(import.meta.url);

/** one tool call of a subagent's own rows; the harness names every call */
type SeatCall = { name: string, input?: ToolInput };
/** the code of an error value, or undefined where it carries none */
export const codeOf = (err: unknown): unknown => (typeof err === 'object' && err !== null && 'code' in err ? err.code : undefined);
// True when the reply's `auto:` lines outnumber the answers the auto-answer rows hold (rows are ledger rows, any kind). An auto-ask-decided row
// holds one entry per question the run was told to decide itself (D1.1), so its `auto:` lines are on record too.
export function unrecordedAutoLines(reply: unknown, rows: unknown): boolean {
  const lines = (String(reply || '').replace(AUTO_LINE_FENCE_RE, '\n').match(AUTO_LINE_RE) || []).length;
  if (!lines) return false;
  const recorded = (Array.isArray(rows) ? rows : []).reduce((sum, row) => {
    const answers = row && row.kind === 'auto-answer' && row.detail && row.detail.answers;
    const decided = row && row.kind === 'auto-ask-decided' && row.detail && Array.isArray(row.detail.questions) ? row.detail.questions.length : 0;
    return sum + (answers && typeof answers === 'object' ? Object.keys(answers).length : 0) + decided;
  }, 0);
  return lines > recorded;
}
export const messageOf = (err: unknown): unknown => (typeof err === 'object' && err !== null && 'message' in err ? err.message : undefined);
export const askQuestionsOf = (input: ToolInput | null | undefined): Array<AskQ | null> => ((input || {}).questions || []) as Array<AskQ | null>;
// The last `tailBytes` of a file as text, and the offset the text starts at; the descriptor is closed on every path.
export function readTail(file: string, tailBytes: number): { text: string, start: number } {
  const size = fs.statSync(file).size;
  const start = Math.max(0, size - tailBytes);
  const buf = Buffer.alloc(size - start);
  const fd = fs.openSync(file, 'r');
  try { fs.readSync(fd, buf, 0, buf.length, start); } finally { fs.closeSync(fd); }
  return { text: buf.toString('utf8'), start };
}
// The tool calls of a subagent's own rows, or null where its transcript gives none (WAIT_CLAIM_RE says what they decide).
export function subagentOwnTools(file: string | undefined): SeatCall[] | null {
  let rows: Row[];
  try {
    if (!file || fs.statSync(file).size > SUBAGENT_ROWS_BYTES) return null;
    rows = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean)
      .map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  } catch { return null; }
  const textOf = (r: Row | null | undefined) => {
    const c = r && r.message && r.message.content;
    if (typeof c === 'string') return c;
    return Array.isArray(c) ? c.map((b) => (b && typeof b.text === 'string' ? b.text : '')).join('\n') : '';
  };
  let start = 0;
  rows.forEach((r, i) => { if (r.type === 'user' && textOf(r).includes('<fork-boilerplate>')) start = i + 1; });
  const tools: SeatCall[] = [];
  for (const r of rows.slice(start)) {
    const c = r.type === 'assistant' && r.message && r.message.content;
    if (Array.isArray(c)) for (const b of c) if (b && b.type === 'tool_use') tools.push(b);
  }
  return tools;
}
// Whether a project declares tests at all, by what stands in its folders (TEST_CONFIG_RE).
export function testsDeclared(root: string): 'declared' | 'none-found' {
  try {
    const t = ((JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')) || {}).scripts || {}).test;
    if (typeof t === 'string' && t.trim() && !/no test specified/i.test(t)) return 'declared';
  } catch { /* no package.json, or not JSON */ }
  const list = (dir: string) => { try { return fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; } };
  const walkable = (d: Dirent) => d.isDirectory() && !d.name.startsWith('.') && d.name !== 'node_modules';
  const top = list(root);
  if (top.some((d) => d.isFile() && (TEST_CONFIG_RE.test(d.name) || TEST_FILE_RE.test(d.name)))) return 'declared';
  if ([...top, ...list(path.join(root, 'src'))].some((d) => d.isDirectory() && TEST_DIR_RE.test(d.name))) return 'declared';
  for (const d of top.filter(walkable)) {
    const inner = list(path.join(root, d.name));
    if (inner.some((e) => e.isFile() && TEST_FILE_RE.test(e.name))) return 'declared';
    for (const e of inner.filter(walkable))
      if (list(path.join(root, d.name, e.name)).some((f) => f.isFile() && TEST_FILE_RE.test(f.name))) return 'declared';
  }
  return 'none-found';
}
// The first instruction line that forbids running tests, named with its file, or null (NO_TEST_RULE_RE).
export function noTestRule(root: string): string | null {
  const files = ['CLAUDE.md', 'CLAUDE.local.md', 'AGENTS.md', path.join('.claude', 'AGENTS.md'), path.join('.claude', 'CLAUDE.md')].map((f) => path.join(root, f));
  for (const dir of [path.join(root, '.claude', 'rules'), path.join(root, '.alfred', 'stack', 'rules')]) {   // the native and the store rules
    try { for (const f of fs.readdirSync(dir).sort()) if (f.endsWith('.md')) files.push(path.join(dir, f)); } catch { /* no rules folder */ }
  }
  files.push(path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'CLAUDE.md'));
  for (const f of files) {
    let text;
    try { text = fs.readFileSync(f, 'utf8'); } catch { continue; }
    const line = text.split('\n').find((l) => NO_TEST_RULE_RE.test(l) && !TEST_RULE_QUALIFIER_RE.test(l));
    if (line) return `${path.basename(f)}: ${line.trim().slice(0, 160)}`;
  }
  return null;
}
// An act as the list prints it: credential values masked and line breaks joined (a row an older release wrote, or a hand, may hold either).
export const listedAct = (row: Record<string, unknown>) => (require('./hook-prelude.mts') as typeof import('./hook-prelude.mts')).redactShapes(String(row.act || '')).replace(/\s*[\r\n]+\s*/g, ' ');
// Clears the parked list and the done list once a Stop has printed or asked for them. With `untilMs` only the rows written at or before
// that time go, so an act parked or passed after the hold stays for the next close.
export function parkedClear(input: Payload, untilMs?: number): void {
  try { (require('./hook-prelude.mts') as typeof import('./hook-prelude.mts')).clearParked(input, process.env, untilMs); } catch { /* an unremovable list is asked for again at the next Stop */ }
  try { (require('./away-acts-log.mts') as typeof import('./away-acts-log.mts')).clearDone(input, process.env, untilMs); } catch { /* as above */ }
}
// The time a hold mark was written: its own text, else the file's time.
export function heldMarkTime(mark: string): number {
  const written = Date.parse(fs.readFileSync(mark, 'utf8').trim());
  return Number.isFinite(written) ? written : fs.statSync(mark).mtimeMs;
}
