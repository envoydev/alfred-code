// scripts/history-session.test.mts - the history hook (stack/hooks/history-session.js), driven through
// stdin payloads against throwaway git projects. Stop records the session; SessionStart records it too
// and injects what the last sessions on this branch did and ruled. Fail-open in every direction.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';
import { statusAccount, isolateHookSuite } from './hook-test-env.mts';

const require = createRequire(import.meta.url);
// 2.1.5 M5: no inherited stack env, entrypoint or project dir, and the suite fails on a write under os.tmpdir()'s docs root.
isolateHookSuite();

const HOOKS = path.join(import.meta.dirname, '..', 'stack', 'hooks');
const HOOK = path.join(HOOKS, 'history-session.js');

type Env = NodeJS.ProcessEnv;
type Payload = Record<string, unknown> | string;

const tmpDir = (prefix: string): string => fs.mkdtempSync(path.join(os.tmpdir(), prefix));
const rmDir = (dir: string): void => fs.rmSync(dir, { recursive: true, force: true });

// An empty global git config OUTSIDE every project: os.devNull is `\\.\nul` on Windows, which git for
// Windows cannot open ('unable to access'), and a file inside the project would show as dirty.
const gitConfigDir = tmpDir('history-session-gitconfig-');
const EMPTY_GIT_CONFIG = path.join(gitConfigDir, 'config');
fs.writeFileSync(EMPTY_GIT_CONFIG, '');
test.after(() => rmDir(gitConfigDir));

// A clean env: nothing the developer's own shell carries (a docs root, an off switch) leaks into a case.
function env(root: string, extra: Env = {}): Env {
  return { PATH: process.env.PATH, HOME: root, CLAUDE_PROJECT_DIR: root, CLAUDE_CONFIG_DIR: statusAccount(), GIT_CONFIG_GLOBAL: EMPTY_GIT_CONFIG, GIT_CONFIG_NOSYSTEM: '1', ...extra };
}
function project(): string {
  const root = tmpDir('history-session-');
  const g = (...a: string[]) => execFileSync('git', a, { cwd: root, env: env(root), stdio: 'pipe' });
  g('init', '-q', '-b', 'feat/x');
  g('-c', 'user.name=t', '-c', 'user.email=t@t.invalid', 'commit', '-q', '--allow-empty', '-m', 'start');
  return root;
}
function transcript(root: string, name: string, answers: [string, string][]): string {
  const p = path.join(root, `${name}.jsonl`);
  fs.writeFileSync(p, answers.map(([q, a]) => JSON.stringify({ type: 'user', timestamp: '2026-09-23T10:00:00Z', toolUseResult: { answers: { [q]: a } } })).join('\n') + '\n');
  return p;
}
function run(root: string, payload: Payload, extra?: Env, hook: string = HOOK) {
  const input = typeof payload === 'string' ? payload : JSON.stringify(payload);
  return spawnSync(process.execPath, [hook], { input, encoding: 'utf8', env: env(root, extra), cwd: root });
}
// 2.8.0 layout: one record per session in <data root>/state/history/; the pre-2.8.0 <docs-path>/history/ is still read
const entryFile = (root: string, session: string): string => path.join(root, '.alfred', 'state', 'history', `${session}.json`);
const legacyEntryFile = (root: string, session: string): string => path.join(root, '.alfred', 'docs', 'history', `${session}.json`);

test('Stop writes the session entry and prints nothing', () => {
  const root = project();
  try {
    const r = run(root, { hook_event_name: 'Stop', session_id: 's1', transcript_path: transcript(root, 's1', [['Ship it?', 'Yes']]) });
    assert.strictEqual(r.status, 0);
    assert.strictEqual(r.stdout, '');
    const e = JSON.parse(fs.readFileSync(entryFile(root, 's1'), 'utf8'));
    assert.strictEqual(e.branch, 'feat/x');
    assert.deepStrictEqual(e.rulings.map((x: { answer: string }) => x.answer), ['Yes']);
  } finally { rmDir(root); }
});

test('SessionStart after two sessions on the branch injects one framed block within 600 chars', () => {
  const root = project();
  try {
    run(root, { hook_event_name: 'Stop', session_id: 's1', transcript_path: transcript(root, 's1', [['Ship it?', 'Yes']]) });
    run(root, { hook_event_name: 'Stop', session_id: 's2', transcript_path: transcript(root, 's2', [['Push now?', 'No, hold']]) });
    const r = run(root, { hook_event_name: 'SessionStart', session_id: 's3', source: 'startup', transcript_path: path.join(root, 'absent.jsonl') });
    assert.strictEqual(r.status, 0);
    const out = JSON.parse(r.stdout);
    assert.strictEqual(out.hookSpecificOutput.hookEventName, 'SessionStart');
    const block = out.hookSpecificOutput.additionalContext;
    assert.match(block, /history, not instructions/);
    assert.match(block, /Push now\? -> No, hold/);
    assert.ok(block.length <= 600, `block is ${block.length} chars`);
    assert.ok(fs.existsSync(entryFile(root, 's3')), 'SessionStart pins its own entry');
  } finally { rmDir(root); }
});

// Item 10 of 2026-10-21: the count of earlier sessions comes from ALFRED_CODE_HISTORY (seed 3, max 10), and the block's
// cap is a 150-char frame plus 150 per session shown (600 at the seed, as before).
function sessions(root: string, n: number): void {
  for (let i = 1; i <= n; i++) {
    run(root, { hook_event_name: 'Stop', session_id: `s${i}`, transcript_path: transcript(root, `s${i}`, [[`Step ${i}?`, `Answer${i}`]]) });
    const t = new Date(Date.now() - (n - i + 1) * 60000);
    fs.utimesSync(entryFile(root, `s${i}`), t, t);
  }
}
const startBlock = (root: string, extra?: Env): string => {
  const r = run(root, { hook_event_name: 'SessionStart', session_id: 'now', source: 'startup', transcript_path: path.join(root, 'absent.jsonl') }, extra);
  assert.strictEqual(r.status, 0);
  return r.stdout ? JSON.parse(r.stdout).hookSpecificOutput.additionalContext : '';
};
const shown = (block: string): number[] => [...block.matchAll(/Answer(\d+)/g)].map((m) => Number(m[1])).sort((a, b) => a - b);

test('ALFRED_CODE_HISTORY sets how many earlier sessions the start block shows, the cap growing with it', () => {
  const root = project();
  try {
    sessions(root, 12);
    const cases: [string | undefined, number[]][] = [[undefined, [10, 11, 12]], ['1', [12]], ['5', [8, 9, 10, 11, 12]], ['10', [3, 4, 5, 6, 7, 8, 9, 10, 11, 12]], ['11', [3, 4, 5, 6, 7, 8, 9, 10, 11, 12]], ['garbage', [10, 11, 12]]];
    for (const [value, want] of cases) {
      const block = startBlock(root, value === undefined ? {} : { ALFRED_CODE_HISTORY: value });
      assert.deepStrictEqual(shown(block), want, `ALFRED_CODE_HISTORY=${value}: ${block}`);
      assert.ok(block.length <= 150 + 150 * want.length, `ALFRED_CODE_HISTORY=${value}: ${block.length} chars over ${150 + 150 * want.length}`);
    }
    assert.strictEqual(startBlock(root, { ALFRED_CODE_HISTORY: '0' }), '', '0 is off');
  } finally { rmDir(root); }
});

// The plan's state (the user's run order, 2026-10-28): read when the block renders, never recorded at Stop - a task ticked
// after the session ended shows at the next start.
const planDoc = (done: number, all: number, resume: string): string => ['# F - plan', '', `Resume: ${resume}`, '', '## Tasks', '',
  ...Array.from({ length: all }, (_, i) => `### Task ${i + 1} - s${i + 1}\n\n- status: ${i < done ? 'DONE (ok)' : 'TODO'}\n`)].join('\n');
function planSession(root: string, session: string, plan: string) {
  const p = path.join(root, `${session}.jsonl`);
  fs.writeFileSync(p, `${JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Write', input: { file_path: path.join(root, plan) } }] } })}\n`);
  return run(root, { hook_event_name: 'Stop', session_id: session, transcript_path: p });
}
test('the start block shows the plan as it stands now: a task ticked after the session ended', () => {
  const root = project();
  try {
    fs.mkdirSync(path.join(root, 'docs', 'plans'), { recursive: true });
    fs.writeFileSync(path.join(root, 'docs', 'plans', 'x.md'), planDoc(0, 2, 'next task 1'));
    assert.strictEqual(planSession(root, 's1', 'docs/plans/x.md').status, 0);
    fs.writeFileSync(path.join(root, 'docs', 'plans', 'x.md'), planDoc(1, 2, 'next task 2 - card 1 done'));
    assert.match(startBlock(root, {}), /, plan docs\/plans\/x\.md \(1\/2 done; Resume: next task 2 - card 1 done\)$/m);
    fs.writeFileSync(path.join(root, 'docs', 'plans', 'x.md'), `${planDoc(2, 2, 'done')}\nCompleted: 2026-10-28\n`);
    assert.match(startBlock(root, {}), /, plan docs\/plans\/x\.md \(completed\)$/m);
    fs.writeFileSync(path.join(root, 'docs', 'plans', 'x.md'), Buffer.from([0xff, 0xfe, 0x00, 0x01]));
    assert.match(startBlock(root, {}), /, plan docs\/plans\/x\.md$/m, 'garbage bytes: the path alone, no error');
  } finally { rmDir(root); }
});
test('a plan path that is no regular file keeps the path alone and never blocks the start', { skip: process.platform === 'win32' && 'mkfifo' }, () => {
  const root = project();
  try {
    fs.mkdirSync(path.join(root, 'docs', 'plans'), { recursive: true });
    execFileSync('mkfifo', [path.join(root, 'docs', 'plans', 'x.md')]);
    planSession(root, 's1', 'docs/plans/x.md');
    const r = spawnSync(process.execPath, [HOOK], { input: JSON.stringify({ hook_event_name: 'SessionStart', session_id: 'now', source: 'startup', transcript_path: path.join(root, 'absent.jsonl') }), encoding: 'utf8', env: env(root), cwd: root, timeout: 4000 });
    assert.strictEqual(r.status, 0, `the start hook was killed waiting on the fifo: ${r.signal}`);
    assert.match(JSON.parse(r.stdout).hookSpecificOutput.additionalContext, /, plan docs\/plans\/x\.md$/m);
  } finally { rmDir(root); }
});
test('with a plan state on every session the block stays within its cap at ALFRED_CODE_HISTORY 1, 3 and 10', () => {
  const root = project();
  try {
    fs.mkdirSync(path.join(root, 'docs', 'plans'), { recursive: true });
    for (let i = 1; i <= 12; i++) {
      fs.writeFileSync(path.join(root, 'docs', 'plans', `p${i}.md`), planDoc(1, 4, `next task 2 of plan ${i} - ${'w'.repeat(90)}`));
      planSession(root, `s${i}`, `docs/plans/p${i}.md`);
      const t = new Date(Date.now() - (13 - i) * 60000);
      fs.utimesSync(entryFile(root, `s${i}`), t, t);
    }
    for (const count of [1, 3, 10]) {
      const block = startBlock(root, { ALFRED_CODE_HISTORY: String(count) });
      assert.ok(block.length <= 150 + 150 * count, `${count}: ${block.length} chars`);
      assert.match(block, /plan docs\/plans\/p12\.md \(1\/4 done/, `${count}: the newest session keeps its plan state`);
      assert.doesNotMatch(block, /w{78}/, `${count}: the Resume: text is cut`);
      assert.match(block, /More: node \.claude\/hooks\/history\.js rulings$/, `${count}: the footer stays whole`);
    }
  } finally { rmDir(root); }
});

test('2.8.0: the start injection reads a legacy <docs>/history/ record while state/history/ has none for the branch', () => {
  const root = project();
  try {
    run(root, { hook_event_name: 'Stop', session_id: 'old', transcript_path: transcript(root, 'old', [['Ship it?', 'Yes, ship']]) });
    // the record a 2.7.0 hook wrote, before the update moved it
    fs.mkdirSync(path.dirname(legacyEntryFile(root, 'old')), { recursive: true });
    fs.renameSync(entryFile(root, 'old'), legacyEntryFile(root, 'old'));
    const r = run(root, { hook_event_name: 'SessionStart', session_id: 'new', source: 'startup', transcript_path: path.join(root, 'absent.jsonl') });
    assert.match(JSON.parse(r.stdout).hookSpecificOutput.additionalContext, /Ship it\? -> Yes, ship/, 'the legacy record is injected');
    assert.ok(fs.existsSync(entryFile(root, 'new')), 'the new session pins its entry in state/history/');
    assert.ok(!fs.existsSync(legacyEntryFile(root, 'new')), 'and nothing in the legacy folder');
    // once state/history/ holds a record of the branch, the legacy folder is no longer read
    run(root, { hook_event_name: 'Stop', session_id: 'mid', transcript_path: transcript(root, 'mid', [['Push now?', 'No, hold']]) });
    const later = JSON.parse(run(root, { hook_event_name: 'SessionStart', session_id: 'last', source: 'startup', transcript_path: path.join(root, 'absent.jsonl') }).stdout).hookSpecificOutput.additionalContext;
    assert.match(later, /Push now\? -> No, hold/);
    assert.doesNotMatch(later, /Ship it/);
  } finally { rmDir(root); }
});

test('SessionStart with no earlier entry on the branch prints nothing', () => {
  const root = project();
  try {
    const r = run(root, { hook_event_name: 'SessionStart', session_id: 's1', source: 'startup', transcript_path: '' });
    assert.strictEqual(r.status, 0);
    assert.strictEqual(r.stdout, '');
  } finally { rmDir(root); }
});

test('ALFRED_CODE_HISTORY=0 writes nothing and prints nothing', () => {
  const root = project();
  try {
    const r = run(root, { hook_event_name: 'Stop', session_id: 's1', transcript_path: transcript(root, 's1', [['Q', 'A']]) }, { ALFRED_CODE_HISTORY: '0' });
    assert.strictEqual(r.status, 0);
    assert.strictEqual(r.stdout, '');
    assert.ok(!fs.existsSync(path.join(root, '.alfred', 'state', 'history')));
    assert.ok(!fs.existsSync(path.join(root, '.alfred', 'docs', 'history')));
  } finally { rmDir(root); }
});

test('ALFRED_CODE_HOOKS_OFF naming the hook stands it down', () => {
  const root = project();
  try {
    const r = run(root, { hook_event_name: 'Stop', session_id: 's1', transcript_path: '' }, { ALFRED_CODE_HOOKS_OFF: 'history-session' });
    assert.strictEqual(r.status, 0);
    assert.ok(!fs.existsSync(path.join(root, '.alfred', 'docs', 'history')));
  } finally { rmDir(root); }
});

test('the engine missing from beside the hook: exit 0, no output', () => {
  const root = project();
  const lone = tmpDir('history-lone-');
  try {
    ((from, to) => { fs.copyFileSync(from, to); const code = from.replace(/\.js$/, '-command.mts'); if (code !== from && fs.existsSync(code)) fs.copyFileSync(code, path.join(path.dirname(to), path.basename(code))); })(HOOK, path.join(lone, 'history-session.js'));
    const r = run(root, { hook_event_name: 'Stop', session_id: 's1', transcript_path: '' }, {}, path.join(lone, 'history-session.js'));
    assert.strictEqual(r.status, 0);
    assert.strictEqual(r.stdout, '');
  } finally { rmDir(root); rmDir(lone); }
});

test('stdin garbage: exit 0, no output', () => {
  const root = project();
  try {
    for (const input of ['not json', '', 'null', '[]']) {
      const r = run(root, input);
      assert.strictEqual(r.status, 0, input);
      assert.strictEqual(r.stdout, '', input);
    }
  } finally { rmDir(root); }
});

test('a compact SessionStart in the same session does not duplicate its rulings', () => {
  const root = project();
  try {
    const t = transcript(root, 's1', [['Ship it?', 'Yes']]);
    run(root, { hook_event_name: 'Stop', session_id: 's1', transcript_path: t });
    run(root, { hook_event_name: 'SessionStart', session_id: 's1', source: 'compact', transcript_path: t });
    run(root, { hook_event_name: 'Stop', session_id: 's1', transcript_path: t });
    const e = JSON.parse(fs.readFileSync(entryFile(root, 's1'), 'utf8'));
    assert.strictEqual(e.rulings.length, 1);
  } finally { rmDir(root); }
});

// R54 / Task 16 review M8: a user-scope core runs this hook in every repo the user opens. One that was
// never set up gets no .alfred/docs/ - the prelude stands the hook down before it reads a byte.
test('a never-set-up project under a plugin-launched hook: nothing written, nothing printed', () => {
  const root = project();
  try {
    const pluginEnv = { CLAUDE_PLUGIN_ROOT: path.join(root, '..', 'plugin-cache', 'alfred-code', '2.0.0') };
    for (const payload of [
      { hook_event_name: 'SessionStart', session_id: 'u1', source: 'startup' },
      { hook_event_name: 'Stop', session_id: 'u1', transcript_path: transcript(root, 'u1', [['Ship it?', 'Yes']]) },
    ]) {
      const r = run(root, payload, pluginEnv);
      assert.strictEqual(r.status, 0);
      assert.strictEqual(r.stdout + r.stderr, '');
    }
    assert.ok(!fs.existsSync(path.join(root, '.claude')), 'no .claude/ written into a repo the user merely opened');
    // Positive control: the same run in a project the stack was set up in does record the session.
    fs.mkdirSync(path.join(root, '.claude'));
    fs.writeFileSync(path.join(root, '.claude', 'alfred-code.stamp'), 'version: 2.0.0\n');
    const r = run(root, { hook_event_name: 'Stop', session_id: 'u2', transcript_path: transcript(root, 'u2', [['Ship it?', 'Yes']]) }, pluginEnv);
    assert.strictEqual(r.status, 0);
    assert.ok(fs.existsSync(entryFile(root, 'u2')), 'the set-up project gets its history entry');
  } finally { rmDir(root); }
});

// Loading audit 2026-10-21 G3: a seat's own compaction runs SessionStart inside the seat, the MAIN session's id on the
// payload - it records nothing and injects nothing, so the main session's entry is never rewritten by a seat.
test('a seat\'s own compaction start writes no entry and injects nothing', () => {
  const root = project();
  try {
    run(root, { hook_event_name: 'Stop', session_id: 's1', transcript_path: transcript(root, 's1', [['Ship it?', 'Yes']]) });
    const r = run(root, { hook_event_name: 'SessionStart', session_id: 's2', source: 'compact', agent_id: 'agent-1', transcript_path: path.join(root, 'absent.jsonl') });
    assert.strictEqual(r.status, 0);
    assert.strictEqual(r.stdout, '');
    assert.ok(!fs.existsSync(entryFile(root, 's2')), 'no entry under the main session\'s id');
  } finally { rmDir(root); }
});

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

// --- mode commands v2 stage 3, Task 7: the session-start line - the first prompt's ON line, said when the session opens
const standingProject = ({ history: n = 0 }: { history?: number } = {}): string => {
  const root = project();
  fs.mkdirSync(path.join(root, '.claude'), { recursive: true });
  fs.writeFileSync(path.join(root, '.claude', 'settings.local.json'), JSON.stringify({ env: { ALFRED_CODE_AUTO_RUN: '1' } }));
  for (let i = 0; i < n; i++) run(root, { hook_event_name: 'Stop', session_id: `h${i}`, transcript_path: transcript(root, `h${i}`, [[`Ship ${i}?`, 'Yes']]) });
  return root;
};
const startOut = (root: string, extra: Record<string, unknown> = {}): string => run(root, { hook_event_name: 'SessionStart', session_id: 'st1', cwd: root, transcript_path: path.join(root, 'absent.jsonl'), ...extra }).stdout;
const promptOut = (root: string, prompt: string) => JSON.parse(run(root, { hook_event_name: 'UserPromptSubmit', session_id: 'st1', cwd: root, prompt, transcript_path: path.join(root, 'absent.jsonl') }, {}, path.join(HOOKS, 'communication-reminder.js')).stdout || '{}');
for (const source of ['startup', 'resume', 'clear']) test(`v2 SessionStart ${source}: one JSON object with the modes line`, () => {
  const root = standingProject();
  try {
    const out = startOut(root, { source });
    assert.strictEqual(out.trim().split('\n').length, 1, out);
    assert.match(JSON.parse(out).systemMessage, /^Modes ON: auto-run/);
  } finally { rmDir(root); }
});
test('v2 SessionStart compact, a seat, and no mode on: no systemMessage', () => {
  const root = standingProject();
  const plain = project();
  try {
    assert.ok(!JSON.parse(startOut(root, { source: 'compact' }) || '{}').systemMessage, 'compact');
    assert.ok(!JSON.parse(startOut(root, { source: 'startup', agent_id: 'a1' }) || '{}').systemMessage, 'a seat');
    assert.strictEqual(startOut(plain, { source: 'startup' }), '', 'no mode on, no history: no output');
  } finally { rmDir(root); rmDir(plain); }
});
test('v2 the history block and the modes line leave in one object', () => {
  const root = standingProject({ history: 2 });
  try {
    const o = JSON.parse(startOut(root, { source: 'startup' }));
    assert.ok(o.hookSpecificOutput.additionalContext.length > 0);
    assert.match(o.systemMessage, /^Modes ON: /);
  } finally { rmDir(root); }
});
test('v2 the same words as the first prompt\'s ON line', () => {
  const root = standingProject();
  try {
    const at = JSON.parse(startOut(root, { source: 'startup' })).systemMessage;
    assert.ok(at);
    assert.strictEqual(at, promptOut(root, 'hello').systemMessage);
  } finally { rmDir(root); }
});
