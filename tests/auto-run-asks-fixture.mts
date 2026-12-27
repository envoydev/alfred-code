// TEST HELPER (not shipped): the shared set-up of the auto-run-asks*.test.mts suites. Each case spawns the stop-contract hook with one PreToolUse
// AskUserQuestion payload under a live auto-run stamp and a user who typed a minute ago, then reads its stdout and the ledger. Synthetic data only.
// Importing this module isolates the hook environment and makes the temp folder the suites use, removed when the run ends.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { isolateHookSuite } from '../scripts/hook-test-env.mts';
import { autoStamp, nextId, transcript as fixtureTranscript } from './auto-run-fixture.mts';

isolateHookSuite();

export const HOOK = path.join(import.meta.dirname, '..', 'stack', 'hooks', 'guard-stop-contract.js');
export const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'auto-run-asks-'));
test.after(() => { process.chdir(os.tmpdir()); fs.rmSync(TMP, { recursive: true, force: true }); });
process.env.CLAUDE_CONFIG_DIR = fs.mkdtempSync(path.join(TMP, 'acct-'));
process.chdir(TMP);

export type Row = Record<string, unknown>;
export interface Question { question: string; header: string; multiSelect: boolean; options: { label: string; description: string }[] }
export interface LedgerRow { kind?: string; reason?: string; detail?: { questions?: unknown[] } }
export interface Project { root: string; gate: string; blocks: string; logDir: string }

export const PARK_LEAD = 'Not asked - auto-run is on and this act waits for the user (';
export const PARK_TAIL = '). Leave it undone, list it under \'Left for you\' with what it needs, and go on with the work that does not need it. First look for another honest way to finish the task; a way never reaches this effect by another route.';
export const DECIDE = 'Not asked - auto-run is on. Decide it yourself: take the option you would recommend (for a multi-select, the set you would recommend), log it in the close as auto: <question> -> <choice>, and go on.';
export const REPEAT = 'Not asked again - stop asking: write the park line for this act under Left for you (or take your own pick for a decide ask) and go on.';
export const COVERED = 'Not asked - the user already gave the OK for it: do it without an ask.';
// how each auto-run Stop hold text ends
export const HOLD_TAIL = '\nWrite such a \'Left for you\' line as \'<act> - needs your OK: reply "<exact words>"\'. Send your whole last answer again with this fixed, as the last text of this turn: the user sees only the new message.';

export function project(): Project
{
    const root = fs.mkdtempSync(path.join(TMP, 'proj-'));
    const approvals = path.join(root, '.alfred', 'state', 'approvals');
    fs.mkdirSync(approvals, { recursive: true });
    return { root, gate: path.join(approvals, 'APPROVAL'), blocks: path.join(root, '.alfred', 'statistics', 'hook-blocks'), logDir: fs.mkdtempSync(path.join(TMP, 'log-')) };
}
export const q = (question: string, labels: string[], multiSelect = false, description = 'd', header = 'H'): Question =>
    ({ question, header, multiSelect, options: labels.map((label) => ({ label, description })) });
export const typedRow = (text: string): Row => ({ type: 'user', entrypoint: 'cli', message: { role: 'user', content: [{ type: 'text', text }] } });
export const toolUse = (id: string, name = 'Bash'): Row => ({ type: 'assistant', entrypoint: 'cli', message: { id: `m${nextId()}`, role: 'assistant', content: [{ type: 'tool_use', id, name, input: { command: 'true' } }] } });
export const toolResult = (id: string): Row => ({ type: 'user', entrypoint: 'cli', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'ok' }] } });
export const classifierDenial = (id: string): Row => ({ type: 'user', entrypoint: 'cli', toolDenialKind: 'automode-blocked',
    message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, is_error: true, content: 'Permission for this action was denied by the Claude Code auto mode classifier. Reason: [Destructive or Unwanted Actions].' }] } });

// A transcript whose rows all read as typed a minute ago: the user is at the terminal, so only the dropped presence test lets the ask be judged.
export const MINUTE = 60 * 1000;
export function typedAgo(extra: Row[] = []): string
{
    const t = fixtureTranscript(TMP, extra);
    restamp(t);
    return t;
}
export function restamp(t: string): void
{
    const at = new Date(Date.now() - MINUTE).toISOString();
    const out = fs.readFileSync(t, 'utf8').trim().split('\n').map((l) => ({ ...(JSON.parse(l) as Row), timestamp: at }));
    fs.writeFileSync(t, out.map((r) => JSON.stringify(r)).join('\n') + '\n');
}
export const append = (t: string, extra: Row[]): void => { fs.appendFileSync(t, extra.map((r) => JSON.stringify({ ...r, timestamp: new Date().toISOString() })).join('\n') + '\n'); };

export function send(p: Project, sid: string, questions: Question[], t: string, env: NodeJS.ProcessEnv = {}): { stdout: string; stderr: string; status: number | null }
{
    const spawned = spawnSync(process.execPath, [HOOK], { encoding: 'utf8', input: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'AskUserQuestion',
        tool_input: { questions }, session_id: sid, cwd: p.root, transcript_path: t }),
        env: { ...process.env, ALFRED_CODE_HOOK_LOG_DIR: p.logDir, CLAUDE_PROJECT_DIR: p.root, ...env } });
    assert.strictEqual(spawned.status, 0, `the hook exits 0: ${spawned.stderr}`);
    return { stdout: spawned.stdout, stderr: spawned.stderr, status: spawned.status };
}
export const output = (r: { stdout: string }): Record<string, unknown> | null => { try { return (JSON.parse(r.stdout) as { hookSpecificOutput: Record<string, unknown> }).hookSpecificOutput; } catch { return null; } };
export const decision = (r: { stdout: string }): unknown => output(r)?.permissionDecision;
export const reason = (r: { stdout: string }): string => String(output(r)?.permissionDecisionReason || '');
export const answers = (r: { stdout: string }): Record<string, string> | null => (decision(r) === 'allow' ? ((output(r)?.updatedInput as { answers: Record<string, string> }).answers) : null);
export const rowsOf = (p: Project, sid: string): LedgerRow[] => { try { return fs.readFileSync(path.join(p.blocks, `${sid}.jsonl`), 'utf8').trim().split('\n').map((l) => JSON.parse(l) as LedgerRow); } catch { return []; } };
export const kinds = (p: Project, sid: string, kind: string): LedgerRow[] => rowsOf(p, sid).filter((x) => x.kind === kind);
export const live = (sid: string): Project => { const p = project(); autoStamp(p, sid); return p; };
export const parkText = (why: string): string => `${PARK_LEAD}${why}${PARK_TAIL}`;
export function assertParked(p: Project, sid: string, r: { stdout: string }, why: string | RegExp): void
{
    assert.strictEqual(decision(r), 'deny', r.stdout);
    if (typeof why === 'string') assert.strictEqual(reason(r), parkText(why)); else assert.match(reason(r), why);
    assert.ok(reason(r).startsWith(PARK_LEAD), reason(r));
    assert.strictEqual(kinds(p, sid, 'auto-ask-parked').length, 1, 'one auto-ask-parked row');
    assert.strictEqual(kinds(p, sid, 'auto-ask-decided').length, 0, 'no decided row');
}
export const COMMIT_WHY = 'a commit or push consent - it needs the user\'s own OK';
