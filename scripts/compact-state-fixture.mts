// PreCompact capture (improvement plan 2.2): guard-fresh-session-start.js writes
// <data root>/state/sessions/COMPACT-STATE-<sid> before a compaction - the live plan file, the open flow stamps with
// their ages, the files this session wrote - with no model call, and the SessionStart `compact`
// injection points at it.
import test from 'node:test';
import { statusAccount, verdictResult, isolateHookSuite } from './hook-test-env.mts';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

isolateHookSuite();
// Guard prompt classes (2026-12-03): the route blocks deny by default; this suite reads the ask mechanics, which guard level 'high' keeps (today's result).
process.env.ALFRED_CODE_GUARD_LEVEL = 'high';
delete process.env.CLAUDE_CODE_ENTRYPOINT; // the runner's own entrypoint (sdk-cli under claude -p) never decides a case - hook-prelude.mts unattended()
export const HOOKS_DIR = path.join(import.meta.dirname, '..', 'stack', 'hooks');
export const HOOK = path.join(HOOKS_DIR, 'guard-fresh-session-start.js');
export const SHELL = path.join(HOOKS_DIR, 'shell-guards.js');
export const FILES = path.join(HOOKS_DIR, 'file-guards.js');
export const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'compact-state-'));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));
// The in-process window cases read, and one writes, the account's settings.json, so they get an account of their own.
export const WINDOW_ACCOUNT = fs.mkdtempSync(path.join(TMP, 'acct-'));
export const BASE_ENV: Env = { ...process.env, CLAUDE_CONFIG_DIR: statusAccount() }; // the account enabling alfred-mods: the status gate is open
for (const k of ['ALFRED_CODE_DOCS_PATH', 'ALFRED_CODE_HOOKS_OFF', 'ALFRED_CODE_CONTEXT_WINDOW_DEFAULT', 'ALFRED_CODE_DOCS_ASK',
    'ALFRED_CODE_CONTEXT_WINDOW_FOR_200K', 'ALFRED_CODE_CONTEXT_WINDOW_FOR_1M', 'ALFRED_CODE_CONTEXT_WINDOW_FOR_300K', 'ALFRED_CODE_AUTO_COMPACT'])
    delete BASE_ENV[k];
// The seeds an install writes (meta/environment.json): a tier left unset reads as ALFRED_CODE_CONTEXT_WINDOW_DEFAULT (the
// user's ruling of 2026-10-21). The engine the C08 cases require in-process reads them at load, so process.env carries them too.
export const WINDOW_SEEDS = { ALFRED_CODE_CONTEXT_WINDOW_FOR_1M: '400000', ALFRED_CODE_CONTEXT_WINDOW_FOR_300K: '280000',
    ALFRED_CODE_CONTEXT_WINDOW_FOR_200K: '180000', ALFRED_CODE_CONTEXT_WINDOW_DEFAULT: '180000' };
Object.assign(BASE_ENV, WINDOW_SEEDS);
Object.assign(process.env, WINDOW_SEEDS);
delete process.env.ALFRED_CODE_AUTO_COMPACT;
export type Env = NodeJS.ProcessEnv;
export type Row = Record<string, unknown>; // a transcript row, a hook payload or a tool input
export type HookResult = { status: 0 | 2 | 'ask' | 'deny', stdout: string, stderr: string }; // what one hook run decided (verdictResult), its output as text
export type Project = ReturnType<typeof project>;
export const isRowList = (value: unknown): value is Row[] => Array.isArray(value) && value.every((row) => row !== null && typeof row === 'object');
// the session's hook-blocks ledger, '' while no hook has written one
export const ledgerOf = (p: Project): string =>
{
    const file = path.join(p.root, '.alfred', 'statistics', 'hook-blocks', `${p.sid}.jsonl`);
    return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
};
export let seq = 0;
export function project()
{
    const root = fs.mkdtempSync(path.join(TMP, `root-${seq++}-`));
    // docs-session keeps its attribution state in os.tmpdir(); a private temp dir per case keeps a
    // planted state from reaching the next case. os.tmpdir() reads TMPDIR on POSIX and TEMP / TMP on
    // Windows, so all three are pointed at it.
    const tmpdir = fs.mkdtempSync(path.join(TMP, `tmp-${seq}-`));
    const sid = `sess-${seq}`;
    const run = (payload: string | Row, env: Env = {}, hook: string = HOOK): HookResult => (verdictResult(spawnSync(process.execPath, [hook], {
        input: typeof payload === 'string' ? payload : JSON.stringify({ session_id: sid, cwd: root, ...payload }),
        encoding: 'utf8', env: { ...BASE_ENV, CLAUDE_PROJECT_DIR: root, TMPDIR: tmpdir, TEMP: tmpdir, TMP: tmpdir, ...env },
    })) as HookResult);
    // 2.8.0 layout: the snapshot and the compaction record live in <data root>/state/sessions/, the stamps in
    // state/approvals/; `flow` is the pre-2.8.0 folder a 2.7.0 hook wrote all three to
    const flow = path.join(root, '.alfred', 'docs', 'flow');
    const sessions = path.join(root, '.alfred', 'state', 'sessions');
    const approvals = path.join(root, '.alfred', 'state', 'approvals');
    const state = path.join(sessions, `COMPACT-STATE-${sid}`);
    const stamp = (name: string, minutesOld: number, dir: string = approvals) =>
    {
        fs.mkdirSync(dir, { recursive: true });
        const f = path.join(dir, name);
        fs.writeFileSync(f, 'x\n');
        const t = new Date(Date.now() - minutesOld * 60000);
        fs.utimesSync(f, t, t);
    };
    const wrote = (actor: string, paths: string[]) => fs.writeFileSync(path.join(tmpdir, `docs-session-${sid}--${actor}.json`), JSON.stringify({ wrote: paths }));
    const transcript = (rows: unknown[]) =>
    {
        const p = path.join(root, 'transcript.jsonl');
        fs.writeFileSync(p, rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
        return p;
    };
    return { root, sid, tmpdir, run, flow, sessions, approvals, state, stamp, wrote, transcript };
}
// ---- audit 2026-10-10 C08 / C09 / C26: the active flow, the measured compaction point, the post-compaction hold ----
export const userRow = (text: string) => ({ type: 'user', message: { role: 'user', content: text } });
export const usageRow = (id: string, usage: Row, text: string = 'ok') => ({ type: 'assistant', message: { id, model: 'claude-opus-5-5', content: [{ type: 'text', text }], usage } });
export const boundary = (trigger: string, preTokens: number) => ({ type: 'system', subtype: 'compact_boundary', content: 'Conversation compacted', compactMetadata: { trigger, preTokens } });
export const startText = (r: HookResult) => JSON.parse(r.stdout).hookSpecificOutput.additionalContext;
// ---- 2026-10-30: Claude Code's idle compaction (about an hour after the last reply, before the prompt cache expires)
// is no context limit, so it never lowers the fresh-session trigger nor the status file's resumeAt (the user's must-hold).
export const STATUS_MODULE = path.join(HOOKS_DIR, 'session-status.mts');
export const FRESH_MODULE = path.join(HOOKS_DIR, 'fresh-session.mts');
export const MIN = 60000;
export const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
export const stamped = (row: Row, msAgo: number): Row => ({ ...row, timestamp: ago(msAgo) });
export const IDLE_TEXT = 'Compacted while idle, before the prompt cache expired · turn off with "idleCompaction": false in settings.json';
export const idleNotice = (atMs: number) => ({ type: 'system', subtype: 'informational', content: IDLE_TEXT, timestamp: new Date(atMs + 600).toISOString() });
export const boundaryRow = (preTokens: number | undefined, atMs: number) => ({ type: 'system', subtype: 'compact_boundary', content: 'Conversation compacted', compactMetadata: { trigger: 'auto', preTokens, durationMs: 49000 }, timestamp: new Date(atMs).toISOString() });
// the engine and the status file, read the way a hook process reads them: a child with this session's payload
export function engine(p: Project, tp: string, code: string, env: Env = {})
{
    const script = `const S = require(${JSON.stringify(STATUS_MODULE)}); const F = require(${JSON.stringify(FRESH_MODULE)});`
        + ` const payload = { session_id: ${JSON.stringify(p.sid)}, cwd: ${JSON.stringify(p.root)}, transcript_path: ${JSON.stringify(tp)} }; F.use(payload);`
        + ` const out = (() => { ${code} })(); process.stdout.write(JSON.stringify(out === undefined ? null : out));`;
    const r = spawnSync(process.execPath, ['-e', script], { encoding: 'utf8',
        env: { ...BASE_ENV, CLAUDE_PROJECT_DIR: p.root, TMPDIR: p.tmpdir, TEMP: p.tmpdir, TMP: p.tmpdir, ...env } });
    assert.strictEqual(r.status, 0, r.stderr);
    return JSON.parse(r.stdout);
}
export const thresholdOf = (p: Project, tp: string, env?: Env) => engine(p, tp, 'return F.ctxThreshold();', env);
export const settle = (p: Project, tp: string, now: number, env?: Env) => engine(p, tp, `return F.settleCompactPoints({ now: ${now} });`, env);
// the project's recorded compaction points, none while no file is written
export const pointsOf = (p: Project): Row[] =>
{
    const file = path.join(p.sessions, 'compact-points.json');
    if (!fs.existsSync(file)) return [];
    const rows: unknown = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.ok(isRowList(rows), `${file} holds a list of rows`);
    return rows;
};
export const holdOf = (p: { tmpdir: string }, tp: string) => path.join(p.tmpdir, `guard-fresh-compact-${tp.replace(/[^a-zA-Z0-9]/g, '_').slice(-80)}.hold`);
export const reply = (tokens: number, msAgo: number, id: string = 'r1') => stamped(usageRow(id, { cache_read_input_tokens: tokens }), msAgo);
export const point = (session: string, tokens: number, atMs: number, extra: Row = {}) => ({ at: new Date(atMs).toISOString(), session, model: 'claude-opus-5-5', tokens, ...extra });
