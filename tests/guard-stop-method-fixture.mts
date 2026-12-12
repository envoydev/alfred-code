// The shared fixture of the guard-stop-method suites: the hook runner, the project and transcript builders and the done-gate probe reader.
// 2.1.5 M5 and the guard level below apply on import, once per suite file.

import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { isolateHookSuite } from '../scripts/hook-test-env.mts';

// 2.1.5 M5: no inherited stack env, entrypoint or project dir, and the suite fails on a write under os.tmpdir()'s docs root.
isolateHookSuite({ ownTmp: true }); // audit 2026-10-08: its hooks' tmp state stays in a dir of its own
// Guard prompt classes (2026-12-03): the route blocks deny by default; this suite reads the ask mechanics, which guard level 'high' keeps (today's result).
process.env.ALFRED_CODE_GUARD_LEVEL = 'high';

export const HOOK = path.join(import.meta.dirname, '..', 'stack', 'hooks', 'guard-stop-contract.js');
export const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'guard-stop-method-'));
process.on('exit', () => fs.rmSync(TMP, { recursive: true, force: true }));

process.env.CLAUDE_CONFIG_DIR = fs.mkdtempSync(path.join(TMP, 'acct-'));

export type Row = Record<string, unknown>;
export type Env = NodeJS.ProcessEnv;
export interface Result { status: number | null; stdout: string; stderr: string }
// The `detail` of a probe or block row: each test reads the fields the row kind it asked for carries.
interface Detail { branch: string; claim: string; file: string; run: string | null; outcome: string; skill: boolean; tests: string; rule: string | null;
    phrase: string; evidence: string; red: string[]; skipped: string[]; ungated: boolean; loaded: string; files: string[] }
export interface LedgerRow { mode?: string; kind?: string; hook: string; event: string; decision: string; reason: string; tool: string; detail: Detail }
export interface Call { id: string; row: Row }
export type Step = [kind: 'run' | 'edit' | 'write' | 'agent', arg: string, err?: string | boolean] | [kind: 'prompt' | 'text', arg: string, err?: undefined];
export type Gated = Result & { row: LedgerRow | null };

// The value a test reads next, or a failed assertion naming that it is missing.
export function present<T>(value: T | null | undefined): T
{
    assert.ok(value, 'a value is there');
    return value;
}

let n = 0;
export function project(): string
{
    const root = fs.mkdtempSync(path.join(TMP, 'proj-'));
    fs.mkdirSync(path.join(root, 'src'));
    return root;
}
export function run(root: string, payload: Row, extraEnv?: Env): Result
{
    const logDir = path.join(root, '.hooklog');
    fs.mkdirSync(logDir, { recursive: true });
    const r = spawnSync(process.execPath, [HOOK], {
        input: JSON.stringify({ session_id: 'sess-1', cwd: root, ...payload }), encoding: 'utf8',
        env: { ...process.env, CLAUDE_PROJECT_DIR: root, ALFRED_CODE_HOOK_LOG_DIR: logDir, ...(extraEnv || {}) },
    });
    return { status: r.status, stdout: r.stdout, stderr: r.stderr };
}
export const ledger = (root: string): LedgerRow[] =>
{
    const f = path.join(root, '.alfred', 'statistics', 'hook-blocks', 'sess-1.jsonl');
    return fs.existsSync(f) ? fs.readFileSync(f, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
};

// --- transcript rows --------------------------------------------------------------------------
export const typed = (text: string, uuid?: string): Row => ({ type: 'user', uuid: uuid || `u-${++n}`, message: { role: 'user', content: text } });
export const call = (name: string, input: Row): Call => { const id = `t-${++n}`; return { id, row: { type: 'assistant', message: { id: `m-${id}`, content: [{ type: 'tool_use', id, name, input }] } } }; };
export const result = (id: string, content: string, isError?: boolean): Row => ({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content, ...(isError ? { is_error: true } : {}) }] } });
export const say = (text: string): Row => ({ type: 'assistant', message: { id: `m-${++n}`, content: [{ type: 'text', text }] } });
export function steps(root: string, list: Step[]): Row[]
{
    const rows: Row[] = [];
    for (const [kind, arg, err] of list)
    {
        if (kind === 'prompt') { rows.push(typed(arg)); continue; }
        if (kind === 'text') { rows.push(say(arg)); continue; }
        const c = kind === 'run' ? call('Bash', { command: arg })
            : kind === 'agent' ? call('Agent', { subagent_type: 'web-angular-verifier', description: 'verify', prompt: arg })
            : call(kind === 'write' ? 'Write' : 'Edit', { file_path: path.isAbsolute(arg) ? arg : path.join(root, arg), old_string: 'a', new_string: 'b' });
        rows.push(c.row, result(c.id, err ? (typeof err === 'string' ? err : 'Exit code 1\nfailed') : 'ok', !!err));
    }
    return rows;
}
export function transcript(root: string, rows: Row[]): string
{
    const p = path.join(root, `t-${++n}.jsonl`);
    fs.writeFileSync(p, rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
    return p;
}
export const stop = (root: string, rows: Row[], text: string, extraEnv?: Env, extra?: Row): Result =>
    run(root, { hook_event_name: 'Stop', stop_hook_active: false, transcript_path: transcript(root, rows), last_assistant_message: text, ...(extra || {}) }, extraEnv);

export const probes = (root: string): LedgerRow[] => ledger(root).filter((r) => r.mode === 'probe' && r.kind === 'done-gate');
// One Stop, and the done-gate probe row it wrote (null when it wrote none). Another branch may still
// hold the same close ('Let me know when you're ready.' is a prose ask) - the done gate never does.
export const gate = (root: string, rows: Row[], text: string, extraEnv?: Env, extra?: Row): Gated =>
{
    const before = probes(root).length;
    const r = stop(root, rows, text, extraEnv, extra);
    assert.doesNotMatch(r.stderr, /habits-done-gate|DONE_GATE/, `the done gate never holds: ${r.stderr}`);
    assert.ok(!ledger(root).some((o) => !o.mode && o.detail && o.detail.branch === 'done-gate'), 'no done-gate block row');
    const after = probes(root);
    return { ...r, row: after.length > before ? after[after.length - 1] ?? null : null };
};
export const unrun = (g: { row: LedgerRow | null }): boolean => !!(g.row && g.row.detail.outcome === 'unrun');
