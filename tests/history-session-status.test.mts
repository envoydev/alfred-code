// The history hook's session status file (2026-10-29, plan task 4): written at SessionStart and on a change at Stop, pruned and kept out of git.

import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { HOOKS, tmpDir, rmDir, env, project, transcript, run } from './history-session-fixture.mts';
import type { Env } from './history-session-fixture.mts';

const require = createRequire(import.meta.url);

// --- the session status file (2026-10-29, plan task 4): written at SessionStart and on a change at Stop, pruned and
// kept out of git. Each git case hands the hook a HOME outside the project (P3): gitTopOf stops at the home folder.
const { EXCLUDE_COMMENT } = require(path.join(HOOKS, 'session-status.mts')) as typeof import('../stack/hooks/session-status.mts');
// The status file lives in the data root (the later-items design, Part 1); an older release's folder is the sweep's alone.
const statusOf = (base: string, id: string): string => path.join(base, '.alfred', 'state', 'sessions', 'status', `${id}.json`);
const legacyStatusOf = (base: string, id: string): string => path.join(base, '.claude', 'session-inspector', 'status', `${id}.json`);
const readStatus = (base: string, id: string) => JSON.parse(fs.readFileSync(statusOf(base, id), 'utf8'));
const listOf = (root: string) => { try { return JSON.parse(fs.readFileSync(path.join(root, '.alfred', 'state', 'sessions', 'status-folders.json'), 'utf8')); } catch { return null; } };
const posixOf = (p: string): string => p.split(path.sep).join('/');
const DAY = 86400000;
const ageFile = (file: string, ms: number): void => { const at = (Date.now() - ms) / 1000; fs.utimesSync(file, at, at); };
const putStatus = (base: string, id: string, text = '{}', where: (base: string, id: string) => string = statusOf): string => { const f = where(base, id); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); return f; };
const away = (): string => fs.realpathSync(tmpDir('history-session-home-'));
const start = (root: string, id: string, extra: Env = {}, cwd?: string) => run(root, { hook_event_name: 'SessionStart', session_id: id, source: 'startup', ...(cwd ? { cwd } : {}) }, extra);
const stop = (root: string, id: string, extra: Env = {}, cwd?: string) => run(root, { hook_event_name: 'Stop', session_id: id, transcript_path: '', ...(cwd ? { cwd } : {}) }, extra);
const excludeOf = (root: string): string | null => { try { return fs.readFileSync(path.join(root, '.git', 'info', 'exclude'), 'utf8'); } catch { return null; } };
const gitIn = (root: string, ...a: string[]): string => execFileSync('git', a, { cwd: root, env: env(root), stdio: 'pipe' }).toString();

test('T7 a session writes, a new id writes anew, the prune keeps its edges', () => {
  const root = project();
  const home = away();
  try {
    const extra = { HOME: home };
    assert.strictEqual(start(root, 's1', extra).status, 0);
    assert.strictEqual(readStatus(root, 's1').session, 's1');
    const x1 = putStatus(root, 'x1');
    const x2 = putStatus(root, 'x2');
    const own = putStatus(root, 's2');
    ageFile(x1, 6 * DAY); ageFile(x2, 8 * DAY); ageFile(own, 8 * DAY);
    assert.strictEqual(start(root, 's2', extra).status, 0);
    assert.strictEqual(readStatus(root, 's2').session, 's2');
    assert.ok(fs.existsSync(x1), '6 days: kept');
    assert.ok(!fs.existsSync(x2), '8 days: removed');
    assert.ok(fs.existsSync(statusOf(root, 's1')), 'the other session\'s fresh file stays');
  } finally { rmDir(root); rmDir(home); }
});

test('T7 the root decides the base', () => {
  const root = project();
  const home = away();
  const wt = `${root}-wt`;
  const scratch = fs.realpathSync(tmpDir('history-session-scratch-'));
  const other = project();
  try {
    const extra = { HOME: home };
    gitIn(root, 'worktree', 'add', '-q', '-b', 'side', wt);
    start(root, 'w1', { ...extra, CLAUDE_PROJECT_DIR: wt }, wt);
    assert.ok(fs.existsSync(statusOf(wt, 'w1')), 'a session started in the linked worktree writes under the worktree');
    const sub = path.join(root, 'sub');
    fs.mkdirSync(sub);
    start(root, 'u1', extra, sub);
    assert.ok(fs.existsSync(statusOf(root, 'u1')), 'a subfolder start writes under the root');
    assert.ok(!fs.existsSync(path.join(sub, '.claude')), 'and makes no .claude in the subfolder');
    assert.strictEqual(listOf(root), null, 'a start keeps no list of bases');
    // a stray the list names - left by an older release - is swept at the next start from the root
    const stray = putStatus(sub, 'u0', '{}', legacyStatusOf);
    ageFile(stray, 8 * DAY);
    // a gone base and one outside the project join the list by hand
    const otherOld = putStatus(other, 'oooooooo', '{}', legacyStatusOf);
    ageFile(otherOld, 8 * DAY);
    const otherExclude = excludeOf(other);
    fs.mkdirSync(path.join(root, '.alfred', 'state', 'sessions'), { recursive: true });
    fs.writeFileSync(path.join(root, '.alfred', 'state', 'sessions', 'status-folders.json'), JSON.stringify([posixOf(sub), posixOf(path.join(root, 'gone')), posixOf(other)]));
    start(root, 'u2', extra);
    assert.ok(!fs.existsSync(stray), 'the next start from the root sweeps the listed subfolder');
    assert.ok(fs.existsSync(otherOld), 'nothing swept outside the project');
    assert.strictEqual(excludeOf(other), otherExclude, 'nothing excluded outside the project');
    assert.strictEqual(listOf(root), null, 'a gone folder and an outside base leave the list, and no base holds a file: the list goes');
    // listed subfolders are swept at any age: their files go whatever the age, and the list goes with the last of them
    const many = Array.from({ length: 32 }, (_, i) => { const b = path.join(root, `m${i}`); putStatus(b, 'mmmmmmmm', '{}', legacyStatusOf); return posixOf(b); });
    fs.writeFileSync(path.join(root, '.alfred', 'state', 'sessions', 'status-folders.json'), JSON.stringify(many));
    start(root, 'u3', extra);
    assert.ok(many.every((b) => !fs.existsSync(legacyStatusOf(b, 'mmmmmmmm'))), 'a young file in a listed subfolder is swept');
    assert.strictEqual(listOf(root), null);
    for (const cwd of [scratch, home]) {
      start(root, 'z1', extra, cwd);
      assert.ok(!fs.existsSync(path.join(cwd, '.claude')), `${cwd === home ? 'a fake home' : 'a scratch'} cwd writes nothing`);
    }
  } finally {
    try { gitIn(root, 'worktree', 'remove', '--force', wt); } catch { /* gone */ }
    rmDir(root); rmDir(home); rmDir(wt); rmDir(scratch); rmDir(other);
  }
});

test('T7 the gates', () => {
  const root = project();
  const home = away();
  try {
    const cases = [
      [{ HOME: home, CLAUDE_PLUGIN_ROOT: path.join(root, '..', 'plugin-cache', 'alfred-code', '3.3.0') }, {}],
      [{ HOME: home, ALFRED_CODE_HOOKS_OFF: 'history-session' }, {}],
      [{ HOME: home }, { cursor_version: '1.0' }],
    ];
    for (const [extra, more] of cases) {
      for (const payload of [{ hook_event_name: 'SessionStart', session_id: 'g1', source: 'startup' }, { hook_event_name: 'Stop', session_id: 'g1', transcript_path: '' }]) {
        assert.strictEqual(run(root, { ...payload, ...more }, extra).status, 0);
      }
      assert.ok(!fs.existsSync(path.join(root, '.alfred', 'state', 'sessions', 'status')), JSON.stringify({ ...extra, ...more }));
    }
    start(root, 'h0', { HOME: home, ALFRED_CODE_HISTORY: '0' });
    assert.strictEqual(readStatus(root, 'h0').handoffPrompt, null, 'history off: written, no prompt');
  } finally { rmDir(root); rmDir(home); }
});

test('T7 fail-open and change-only', () => {
  const root = project();
  const home = away();
  const bare = tmpDir('history-session-bare-');
  try {
    const extra = { HOME: home };
    for (const f of fs.readdirSync(HOOKS)) if (f !== 'session-status.mts' && !fs.statSync(path.join(HOOKS, f)).isDirectory()) fs.copyFileSync(path.join(HOOKS, f), path.join(bare, f));
    run(root, { hook_event_name: 'Stop', session_id: 's1', transcript_path: transcript(root, 's1', [['Ship it?', 'Yes']]) }, extra);
    const without = run(root, { hook_event_name: 'SessionStart', session_id: 's3', source: 'startup' }, extra, path.join(bare, 'history-session.js'));
    const folder = path.join(root, '.alfred', 'state', 'sessions', 'status');
    fs.rmSync(folder, { recursive: true, force: true });   // the Stop above made it
    fs.mkdirSync(path.dirname(folder), { recursive: true });
    fs.writeFileSync(folder, 'a file');
    const blocked = start(root, 's3', extra);
    assert.strictEqual(blocked.status, 0);
    assert.ok(without.stdout.length > 0, 'the start block is there to compare');
    assert.strictEqual(blocked.stdout, without.stdout, 'the start output is what it is without the module');
    fs.rmSync(folder);
    stop(root, 'c1', extra);
    const file = statusOf(root, 'c1');
    const bytes = fs.readFileSync(file, 'utf8');
    ageFile(file, 3600000);
    const mtime = fs.statSync(file).mtimeMs;
    stop(root, 'c1', extra);
    assert.strictEqual(fs.readFileSync(file, 'utf8'), bytes, 'an unchanged Stop leaves the bytes');
    assert.strictEqual(fs.statSync(file).mtimeMs, mtime, 'and the mtime');
    ageFile(file, 25 * 3600000);
    stop(root, 'c1', extra);
    assert.strictEqual(fs.readFileSync(file, 'utf8'), bytes, '25 hours: the bytes stay');
    assert.ok(Date.now() - fs.statSync(file).mtimeMs < 3600000, '25 hours: the mtime moves');
    fs.writeFileSync(file, 'garbage');
    stop(root, 'c1', extra);
    assert.strictEqual(readStatus(root, 'c1').schema, 1, 'a garbage file gets a full write');
  } finally { rmDir(root); rmDir(home); rmDir(bare); }
});

test('T8 a start and a Stop write no exclude line, whatever the repository looks like', () => {
  const home = away();
  const roots = [];
  const fresh = () => { const r = project(); roots.push(r); return r; };
  try {
    const extra = { HOME: home };
    const bytes = (root: string): Buffer | null => { try { return fs.readFileSync(path.join(root, '.git', 'info', 'exclude')); } catch { return null; } };
    const clean = (root: string, why: string): void => {
      const text = String(excludeOf(root));
      assert.ok(!text.includes(EXCLUDE_COMMENT) && !text.includes('session-inspector'), `${why}: no stack pair in the exclude file`);
    };
    const root = fresh();
    const before = bytes(root);
    start(root, 's1', extra);
    stop(root, 's1', extra);
    start(root, 's2', extra);
    assert.ok(fs.existsSync(statusOf(root, 's1')) && fs.existsSync(statusOf(root, 's2')), 'the files are written in the data root');
    const after = bytes(root);
    assert.ok(before !== null && after !== null && after.equals(before), 'the exclude file is byte-identical');

    const dirRoot = fresh();
    fs.rmSync(path.join(dirRoot, '.git', 'info', 'exclude'), { force: true });
    fs.mkdirSync(path.join(dirRoot, '.git', 'info', 'exclude'), { recursive: true });
    start(dirRoot, 'd1', extra);
    assert.ok(fs.existsSync(statusOf(dirRoot, 'd1')), 'the status file is still written');
    const rows = fs.readFileSync(path.join(dirRoot, '.alfred', 'statistics', 'hook-blocks', 'd1.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((r) => r.kind === 'status-exclude');
    assert.deepStrictEqual(rows, [], 'no exclude check runs, so no row says it failed');

    const main = fresh();
    const wt = `${main}-wt`;
    roots.push(wt);
    gitIn(main, 'worktree', 'add', '-q', '-b', 'side', wt);
    const mainBefore = bytes(main);
    start(main, 'w1', { ...extra, CLAUDE_PROJECT_DIR: wt }, wt);
    assert.ok(fs.existsSync(statusOf(wt, 'w1')), 'a linked worktree writes under its own data root');
    const mainAfter = bytes(main);
    assert.ok(mainBefore !== null && mainAfter !== null && mainAfter.equals(mainBefore), 'and adds no line to the main checkout\'s exclude');
    gitIn(main, 'worktree', 'remove', '--force', wt);

    const subRoot = fresh();
    fs.mkdirSync(path.join(subRoot, 'a[1] b'));
    start(subRoot, 'u1', { ...extra, CLAUDE_PROJECT_DIR: subRoot }, path.join(subRoot, 'a[1] b'));
    assert.ok(fs.existsSync(statusOf(subRoot, 'u1')), 'a subfolder start writes at the root');
    clean(subRoot, 'a subfolder with a glob character');

    const crlf = fresh();
    fs.writeFileSync(path.join(crlf, '.git', 'info', 'exclude'), '# mine\r\n*.log\r\n');
    start(crlf, 'r1', extra);
    assert.strictEqual(excludeOf(crlf), '# mine\r\n*.log\r\n', 'a CRLF file stays as it was');

    const open = fresh();
    fs.writeFileSync(path.join(open, '.git', 'info', 'exclude'), '*.log');
    start(open, 'o1', extra);
    assert.strictEqual(excludeOf(open), '*.log', 'a file with no final newline stays as it was');

    const plain = fs.realpathSync(tmpDir('history-session-nogit-'));
    roots.push(plain);
    start(plain, 'n1', extra);
    assert.ok(fs.existsSync(statusOf(plain, 'n1')), 'outside git the file is written');
    assert.ok(!fs.existsSync(path.join(plain, '.git')), 'and no .git appears');
  } finally { rmDir(home); for (const r of roots) rmDir(r); }
});
