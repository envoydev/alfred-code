// The shared transcript and project helpers of the 2026-11-03 guard-ask suites (audit-2026-11-03-guard-asks-*.test.mts):
// each case is replayed in the transcript shape Claude Code writes. Importing this module isolates the suite's
// environment (isolateHookSuite) and makes the suite's temp folder, removed when the run ends.
import test from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { spawnCommand } from '../scripts/install/runtime.mts';
import { isolateHookSuite, blockText, legacyBlock, userPick } from '../scripts/hook-test-env.mts';
import { runHook } from '../scripts/hook-inprocess.mts';

isolateHookSuite({ ownTmp: true });
export type Row = Record<string, unknown>;
export type RowGroup = Row | Row[];
export interface HookRun { status: number | null; stdout: string; stderr: string }
export interface HookOpts { env?: NodeJS.ProcessEnv | Record<string, string>; transcript?: boolean; cwd?: string }
export interface Project
{
  root: string;
  home: string;
  tp: string;
  env: NodeJS.ProcessEnv;
  write(rows: RowGroup[]): Project;
  receipt(name: string, body: string): Project;
  file(rel: string, text: string): string;
}

export const TMP = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'guard-asks-')));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));
const pause = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

export const S = 'asks-sess';
let clock = Date.now() - 3600 * 1000;
let ids = 0;
const at = () => new Date(clock += 1000).toISOString();
export const typed = (text: string, extra: Row = {}): Row => ({ type: 'user', sessionId: S, timestamp: at(), entrypoint: 'cli', message: { role: 'user', content: text }, ...extra });
export const command = (name: string, args: string): Row => typed(`<command-message>${name}</command-message>\n<command-name>/${name}</command-name>\n<command-args>${args}</command-args>`);
export const said = (text: string): Row => ({ type: 'assistant', sessionId: S, timestamp: at(), message: { id: `m${clock}`, role: 'assistant', model: 'claude-opus-5-5', content: [{ type: 'text', text }] } });
const call = (name: string, input: unknown, id: string): Row => ({ type: 'assistant', sessionId: S, timestamp: at(), message: { id: `m${clock}`, role: 'assistant', model: 'claude-opus-5-5', content: [{ type: 'tool_use', id, name, input }] } });
const result = (id: string, content: string, extra: Row = {}): Row => ({ type: 'user', sessionId: S, timestamp: at(), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content }] }, ...extra });
export const denial = (receipt: string, tool = 'Write'): Row => ({ type: 'user', sessionId: S, timestamp: at(), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: `d${++ids}`, is_error: true,
  content: `PreToolUse:${tool} hook error: [node "guard.js"]: Blocked: ... write .alfred/state/approvals/${receipt} and retry` }] } });
// An ask and its answer as Claude Code writes them: the model's call, then the harness's result row naming the call's id.
// `options` are [label, description] pairs; `tool` other than AskUserQuestion is the forged shape (FA-4).
export const asked = (question: string, options: [string, string][], picked: string, tool = 'AskUserQuestion', source?: string | null): Row[] => {
  const id = `toolu_${++ids}`;
  const input = { questions: [{ question, header: 'Next', multiSelect: false, options: options.map(([label, description]) => ({ label, description })) }] };
  return [call(tool, input, id), result(id, `User has answered your questions: "${question}"="${picked}".`,
    { ...userPick(source), toolUseResult: { questions: input.questions, answers: { [question]: picked } } })];
};
const jsonl = (rows: RowGroup[]): string => rows.flat().map((r) => JSON.stringify(r)).join('\n') + '\n';

// A set-up project (the install stamp, a git repo) with a home of its own beside it - never the runner's ~/.claude.
export function project(name: string, { home: homeAt }: { home?: string } = {}): Project
{
  const root = fs.realpathSync(fs.mkdtempSync(path.join(TMP, `${name}-`)));
  const home = homeAt || fs.realpathSync(fs.mkdtempSync(path.join(TMP, `${name}-home-`)));
  for (const d of [path.join(root, '.claude'), path.join(root, '.alfred', 'state', 'approvals'), path.join(root, 'sessions'), path.join(home, '.claude')]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(root, '.claude', 'alfred-code.stamp'), 'version: 3.6.0\n');
  spawnCommand('git', ['init', '-q'], { cwd: root });
  const tp = path.join(root, 'sessions', `${S}.jsonl`);
  const env = { ...process.env, HOME: home, USERPROFILE: home, CLAUDE_CONFIG_DIR: path.join(home, '.claude'), CLAUDE_PROJECT_DIR: root, ALFRED_CODE_HOOK_LOG_DIR: path.join(root, 'log') };
  return {
    root, home, tp, env,
    write(rows: RowGroup[]) { fs.writeFileSync(tp, jsonl(rows)); pause(5); return this; },
    receipt(name: string, body: string) { fs.writeFileSync(path.join(root, '.alfred', 'state', 'approvals', name), body); return this; },
    file(rel: string, text: string) { const f = path.join(root, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); return f; },
  };
}
// A block is an ask or a deny now (guards ask, D3); `legacyBlock` reads it as the exit 2 with the reason on stderr these cases were written for.
// The rule-store cases (stage 4c) read the guard's verdict raw, so they call `hook`.
export const blockAsExit2 = (run: HookRun): HookRun =>
{
  if (!blockText(run)) return run;
  const legacy = legacyBlock(run);
  return { status: legacy.status ?? null, stdout: String(legacy.stdout ?? ''), stderr: String(legacy.stderr ?? '') };
};
export const hook = (p: Project, file: string, payload: Row, { env = {}, transcript = true }: HookOpts = {}) => (runHook(file, { session_id: S, cwd: p.root, ...(transcript ? { transcript_path: p.tp } : {}),
  hook_event_name: 'PreToolUse', ...payload }, { env: { ...p.env, ...env }, cwd: p.root }));
// The config and cross-project cases below read a block as an exit 2; the rm cases read the verdict itself.
export const hookX = (...a: Parameters<typeof hook>): HookRun => blockAsExit2(hook(...a));
export const blockRows = (p: Project): string[] =>
{
  const dir = path.join(p.root, '.alfred', 'statistics', 'hook-blocks');
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).flatMap((f) => fs.readFileSync(path.join(dir, f), 'utf8').split('\n').filter(Boolean));
};

// ---- SYS-01 ----------------------------------------------------------------------------------------------------------
export const settings = (obj: unknown): string => JSON.stringify(obj, null, 2) + '\n';
export const offList = (csv: string, extra: Row = {}): string => settings({ ...extra, env: { ALFRED_CODE_HOOKS_OFF: csv } });
export const configWrite = (p: Project, file: string, content: string, opts?: HookOpts) => hookX(p, 'guard-config-protection.js', { tool_name: 'Write', tool_input: { file_path: file, content } }, opts);
export const configEdit = (p: Project, file: string, old_string: string, new_string: string, opts?: HookOpts) => hookX(p, 'guard-config-protection.js', { tool_name: 'Edit', tool_input: { file_path: file, old_string, new_string } }, opts);
export const configShell = (p: Project, command: string, opts?: HookOpts) => hookX(p, 'guard-config-protection.js', { tool_name: 'Bash', tool_input: { command } }, opts);
// What every guard switch-off denial ends on (the receipt it once named is gone: guards ask, D3).
export const GUARD_OFF = /switching one off is the user's call, never the model's/;

// A ustar archive built in memory, so no system tar decides a case: [[name, text, type]] - type '0' a file, '2' a
// symlink (text is its target), '5' a folder.
export function tarOf(entries: [string, string, string?][]): Buffer
{
  const parts = [];
  for (const [name, text, type = '0'] of entries)
  {
    const data = Buffer.from(type === '0' ? text : '');
    const header = Buffer.alloc(512);
    header.write(name, 0, 100, 'utf8');
    header.write('0000644\0', 100); header.write('0000000\0', 108); header.write('0000000\0', 116);
    header.write(data.length.toString(8).padStart(11, '0') + '\0', 124);
    header.write('00000000000\0', 136);
    header.write('        ', 148);
    header.write(type, 156);
    if (type === '2') header.write(text, 157, 100, 'utf8');
    header.write('ustar\0', 257); header.write('00', 263);
    let sum = 0; for (const byte of header) sum += byte;
    header.write(sum.toString(8).padStart(6, '0') + '\0 ', 148);
    parts.push(header, data, Buffer.alloc((512 - (data.length % 512)) % 512));
  }
  parts.push(Buffer.alloc(1024));
  return Buffer.concat(parts);
}
// A stored (method 0) zip built in memory: [[name, text]].
export function zipOf(entries: [string, string][]): Buffer
{
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const [name, text] of entries)
  {
    const nameBytes = Buffer.from(name);
    const data = Buffer.from(text);
    const crc = zlib.crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt32LE(crc, 14); local.writeUInt32LE(data.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(nameBytes.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6); central.writeUInt32LE(crc, 16); central.writeUInt32LE(data.length, 20); central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBytes.length, 28); central.writeUInt32LE(offset, 42);
    locals.push(local, nameBytes, data);
    centrals.push(central, nameBytes);
    offset += 30 + nameBytes.length + data.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10); end.writeUInt32LE(directory.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}
