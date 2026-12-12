// Behavior tests for the stop / answer-length / fresh-session fixes the 154-bundle session audit
// measured (fix family D). Every case here is a real transcript shape: a close the gate MISSED and
// the stall it cost, or a close the gate BLOCKED that asked nothing. Both directions are pinned in
// the same test - a widened regex that also fires on the neighbouring clean close is a worse gate
// than the one it replaces, because a false block teaches the model a bypass it then uses on the
// turn that mattered.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { isolateHookSuite, verdictResult } from '../scripts/hook-test-env.mts';
import { runHook } from '../scripts/hook-inprocess.mts';

export type Row = Record<string, unknown>;
export type Env = NodeJS.ProcessEnv;
export type LogEnv = Env & { ALFRED_CODE_HOOK_LOG_DIR: string };
export interface Result { status: 0 | 2 | 'ask' | 'deny'; stdout: string; stderr: string }
export type Case = [string, string];
export type Option = { label: string; description: string };
export type Question = { question: string; header?: string; multiSelect?: boolean; options: Option[] };
// 2.1.5 M5: no inherited stack env, entrypoint or project dir, and the suite fails on a write under os.tmpdir()'s docs root.
isolateHookSuite({ ownTmp: true }); // audit 2026-10-08: its hooks' tmp state stays in a dir of its own
// Guard prompt classes (2026-12-03): the route blocks deny by default; this suite reads the ask mechanics, which guard level 'high' keeps (today's result).
process.env.ALFRED_CODE_GUARD_LEVEL = 'high';
export const HOOKS = path.join(import.meta.dirname, '..', 'stack', 'hooks');
export const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'guard-stop-fresh-'));
// The window layers read settings.json from the ACCOUNT dir and the project - a real machine's
// account file names a model like `opus[1m]`, which would silently move every threshold assertion
// here. Pin an EMPTY account dir for the whole run; the cases that exercise a tier point at a
// fixture of their own.
process.env.CLAUDE_CONFIG_DIR = fs.mkdtempSync(path.join(TMP, 'acct-'));
// ... and a Claude Code session's own settings env reaches this process, so every window key is set to the seed an
// install writes (meta/environment.json): a tier left unset reads as ALFRED_CODE_CONTEXT_WINDOW_DEFAULT (the user's ruling
// of 2026-10-21), and a hand-set value would move every threshold assertion here.
Object.assign(process.env, { ALFRED_CODE_CONTEXT_WINDOW_FOR_1M: '400000', ALFRED_CODE_CONTEXT_WINDOW_FOR_300K: '280000',
  ALFRED_CODE_CONTEXT_WINDOW_FOR_200K: '180000', ALFRED_CODE_CONTEXT_WINDOW_DEFAULT: '180000' });
// Every guard appends a block row under CLAUDE_PROJECT_DIR, falling back to the process cwd - so an
// unpinned run forges field ledger rows into this repo's own docs root. Pin a scratch root.
process.env.CLAUDE_PROJECT_DIR = fs.mkdtempSync(path.join(TMP, 'root-'));
// status is the decision as one word (hook-test-env.mts verdictResult): 0 a pass, 'ask' a PreToolUse block, 2 a Stop hold.
export const asResult = <R extends Parameters<typeof verdictResult>[0] & { stdout: string; stderr: string }>(r: R): Result => verdictResult(r);
export const runIn = (hook: string, payload: Row, opts?: Row): Result =>
  asResult(spawnSync(process.execPath, [path.join(HOOKS, hook)], { input: JSON.stringify(payload), encoding: 'utf8', ...opts }));
export function transcript(name: string, rows: Row[]) {
  const p = path.join(TMP, `${name}.jsonl`);
  fs.writeFileSync(p, rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
  return p;
}
export const assistantRow = (id: string, text: string, usage?: Row, extra?: Row) => ({
  type: 'assistant',
  message: { id, content: [{ type: 'text', text }], usage: usage || { cache_read_input_tokens: 10 } },
  ...(extra || {}),
});
// Every fresh-session fixture is TWO rows: the session's own cold FLOOR and then the context being
// measured - the offer is made only when what a resume would RECOVER is a real share of the carry,
// so a one-row fixture recovers nothing by construction.
export const ctxRows = (name: string, ctx: number, text?: string) => [
  assistantRow(`${name}-floor`, 'the first turn of this session', { cache_creation_input_tokens: 20000 }),
  assistantRow(name, text || 'ok', { cache_read_input_tokens: ctx }),
];
export const logEnv = (extra?: Env): LogEnv => ({ ...process.env, ALFRED_CODE_HOOK_LOG_DIR: fs.mkdtempSync(path.join(TMP, 'log-')), ...(extra || {}) });
// A close is judged from the harness's own `last_assistant_message` field, which is what the live
// hook reads first - no transcript needed for the phrase cases.
export const close = (text: string, extra?: Row) => runHook('guard-stop-contract.js',
  { hook_event_name: 'Stop', last_assistant_message: text, ...(extra || {}) }, { env: logEnv() });
// The transcript shapes Claude Code writes: a launch (tool_use + its tool_result), and the <task-notification>
// that arrives when the work ends - as a user row, or absorbed mid-turn as a queued_command attachment.
export const launchRows = (id: string, name: string, input: Row, resultText: string, toolUseResult?: Row) => [
  { type: 'assistant', message: { id: `m-${id}`, content: [{ type: 'tool_use', id, name, input }] } },
  { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: resultText }] }, toolUseResult },
];
export const asyncAgent = (id: string, agentId: string) => launchRows(id, 'Agent', { description: 'Review the package', prompt: 'review it', subagent_type: 'general-purpose' },
  `Async agent launched successfully.\nagentId: ${agentId} (internal ID)\nThe agent is working in the background. You will be notified automatically when it completes.`,
  { isAsync: true, status: 'async_launched', agentId });
export const bgBash = (id: string, taskId: string) => launchRows(id, 'Bash', { command: 'npm test', run_in_background: true },
  `Command running in background with ID: ${taskId}. Output is being written to: /tmp/x/tasks/${taskId}.output. You will be notified when it completes.`,
  { stdout: '', stderr: '', backgroundTaskId: taskId });
export const notice = (body: string) => ({ type: 'user', origin: { kind: 'task-notification' }, message: { role: 'user', content: `<task-notification>\n${body}\n</task-notification>` } });
export const fgBash = launchRows('toolu_fg', 'Bash', { command: 'git status' }, 'clean', { stdout: 'clean' });
export const closeOver = (name: string, rows: Row[], text: string) => close(text, { transcript_path: transcript(name, [...rows, assistantRow(`${name}-close`, text)]) });
export const reviewAgent = asyncAgent('toolu_rv1', 'a94802108a39744a2');
export const devServer = launchRows('toolu_dev1', 'Bash', { command: 'npm run dev', run_in_background: true, description: 'Start the dev server' },
  'Command running in background with ID: bdev1. Output is being written to: /tmp/x/tasks/bdev1.output.', { backgroundTaskId: 'bdev1' });
export const bgShell = (id: string, command: string) => launchRows(id, 'Bash', { command, run_in_background: true }, `Command running in background with ID: ${id}.`, { backgroundTaskId: id });
export const R2_SERVERS = ['python manage.py runserver', 'docker run -p 8080:80 nginx', 'kubectl port-forward svc/api 8080:80', 'npx jest --watchAll',
  'npx tsc -w', 'npx vite', 'kubectl logs -f deploy/api', 'node app.js', 'ngrok http 3000', 'ng test'];
export const R2_STATES = {
  none: () => fgBash,
  agent: () => reviewAgent,
  tests: () => bgBash('toolu_r2t', 'br2t'),
  dev: () => devServer,
  ...Object.fromEntries(R2_SERVERS.map((command, i) => [command, () => bgShell(`br2s${i}`, command)])),
};
// ---------------------------------------------------------------------------------------------
// 5 + 6 + 7. the AskUserQuestion branch: absolute numbers, the long-run route, mid-turn prose,
//            and the solve-task stop fields. Injection only - every path here exits 0 (the ask's own house voice is the one deny).
// ---------------------------------------------------------------------------------------------
// The note the hook injected beside the answer; '' where the call passed with none. A block - an ask, a deny or an exit 2 - is
// no note, so it throws: an `=== ''` assert would otherwise pass on a pass that turned into a block.
export const ctxOf = (r: Result) => {
  assert.strictEqual(r.status, 0, `a note is read from a pass, not a block (${r.status}: ${String(r.stdout).slice(0, 200)}${String(r.stderr).slice(0, 200)})`);
  try { return JSON.parse(r.stdout).hookSpecificOutput.additionalContext; } catch { return ''; }
};
export const askIn = (tp: string, questions: Row[], env?: Env) => runIn('guard-stop-contract.js',
  { tool_name: 'AskUserQuestion', hook_event_name: 'PreToolUse', transcript_path: tp, tool_input: { questions } },
  { env: env || logEnv() });
export const oneQ = [{ question: 'Which next?', options: [{ label: 'Continue (Recommended)', description: 'carry on here' }, { label: 'Stop', description: 'hold' }] }];
