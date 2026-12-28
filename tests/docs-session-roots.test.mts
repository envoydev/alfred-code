// tests/docs-session-roots.test.mts - which checkout another session's recorded writes belong to.
import test from 'node:test';
import { isolateHookSuite } from '../scripts/hook-test-env.mts';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { repo, section } from './docs-fixture.mts';
import { spawnSync } from 'node:child_process';
import { planFolder } from './plan-folder-fixture.mts';
import { putWorkspace } from './workspace-fixture.mts';

isolateHookSuite({ ownTmp: true });
const require = createRequire(import.meta.url);
const { otherSessionWrites, pathsUnder, runSpan, stashMoves } = require('../stack/hooks/docs-session-command.mts') as typeof import('../stack/hooks/docs-session-command.mts');
const { toolPaths } = require('../stack/hooks/docs-session-targets.mts') as typeof import('../stack/hooks/docs-session-targets.mts');

const rootKeyOf = (dir: string): string => { const key = path.resolve(dir).split(path.sep).join('/'); return process.platform === 'win32' ? key.toLowerCase() : key; };

test('pathsUnder keeps the paths under the checkout, spelled from it, and folds case only when asked', () => {
  assert.deepStrictEqual(pathsUnder(['child/src/Api.cs', 'childish/a.cs', 'other/b.cs'], 'child', false), ['src/Api.cs']);
  assert.deepStrictEqual(pathsUnder(['Child/src/Api.cs'], 'child', true), ['src/Api.cs']);
  assert.deepStrictEqual(pathsUnder(['Child/src/Api.cs'], 'child', false), []);
});

// 2026-11-17, two recorded sessions: a session rooted at the workspace folder above a checkout edited a file in it, and a
// session rooted at that checkout was asked 'you changed <file>' at its Stop - the claim matched only an identical root.
test('a write another session recorded from a folder above this checkout is that session\'s, spelled from this checkout', () => {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'docs-roots-'));
  const checkout = path.join(workspace, 'child');
  const claimFile = path.join(os.tmpdir(), `docs-session-roots-${process.pid}--main.session.json`);
  try {
    fs.writeFileSync(claimFile, JSON.stringify({ root: rootKeyOf(workspace), wrote: ['child/src/Api.cs', 'other/src/Web.cs', 'childish/a.cs'] }));
    const claimed = otherSessionWrites(`docs-roots-mine-${process.pid}`, checkout, Date.now() / 1000 - 60);
    assert.ok(claimed.has('src/Api.cs'), 'the parent-rooted write under this checkout is claimed');
    assert.ok(!claimed.has('src/Web.cs') && !claimed.has('a.cs'), 'a sibling checkout and a name sharing only a prefix claim nothing');
  } finally {
    fs.rmSync(claimFile, { force: true });
    fs.rmSync(workspace, { recursive: true, force: true });
  }
});

// W4.1: in a workspace root a doc whose work sits in one joined member goes under that member's docs root. The hook says so,
// once, on the first write under the root's docs root - a hint, never a block.
let sidN = 0;
const hintCtx = (out: { stdout: string }): string => { try { return String(JSON.parse(out.stdout).hookSpecificOutput.additionalContext || ''); } catch { return ''; } };
function workspaceRoot() {
  const r = repo({ docsPath: '.alfred/docs', files: { 'src/a.ts': 'a\n', 'member-a/src/a.ts': 'a\n', 'member-b/src/b.ts': 'b\n' }, docs: { 'references/patterns.md': section('root-sec', 'src/**', 'Root rule.') } });
  r.write('.claude/alfred-code.stamp', 'sha: x\n');
  for (const m of ['member-a', 'member-b']) { r.write(`${m}/.claude/alfred-code.stamp`, 'sha: x\n'); putWorkspace(path.join(r.root, m), { parent: '..' }); }
  putWorkspace(r.root, { children: ['member-a', 'member-b'] });
  const cfg = fs.mkdtempSync(path.join(os.tmpdir(), 'docs-roots-cfg-'));
  const row = (o: object) => `${JSON.stringify(o)}\n`;
  const typed = row({ type: 'user', timestamp: new Date().toISOString(), message: { role: 'user', content: 'plan the member work' } });
  const tool = (name: string, file: string, n: number) => row({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: `t${n}`, name, input: { file_path: path.join(r.root, file) } }] } })
    + row({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: `t${n}`, content: 'ok' }] } });
  const transcript = (...calls: [string, string][]) => { const f = path.join(cfg, `t${++sidN}.jsonl`); fs.writeFileSync(f, `${row({ type: 'user', timestamp: '2020-01-01T00:00:00Z', message: { role: 'user', content: 'older turn' } })}${tool('Read', 'member-b/src/b.ts', 90)}${typed}${calls.map(([n, f2], i) => tool(n, f2, i)).join('')}`); return f; };
  const write = (sid: string, file: string, transcript_path: string, extra: object = {}) => r.hook({ hook_event_name: 'PreToolUse', session_id: sid, tool_name: 'Write', tool_input: { file_path: path.join(r.root, file) }, transcript_path, cwd: r.root, ...extra }, { CLAUDE_CONFIG_DIR: cfg });
  return { ...r, transcript, write, rm: () => { r.rm(); fs.rmSync(cfg, { recursive: true, force: true }); } };
}
const PLAN = '.alfred/docs/work/plans/x.md';
test('a root write of a doc whose turn sat in one member gets one hint naming that member\'s docs root, once per session', () => {
  const w = workspaceRoot();
  try {
    const t = w.transcript(['Read', 'member-a/src/a.ts'], ['Edit', 'member-a/src/a.ts']);
    const sid = `docs-roots-${process.pid}-${++sidN}`;
    const first = w.write(sid, PLAN, t);
    assert.match(hintCtx(first), /docs root, member-a\/\.alfred\/docs\/\./, first.stdout + first.stderr);
    assert.doesNotMatch(first.stdout, /"decision"|"permissionDecision"/, 'a hint, never a block');
    assert.strictEqual(hintCtx(w.write(sid, '.alfred/docs/work/plans/y.md', t)), '', 'the second write gets none');
    assert.strictEqual(hintCtx(w.write(`${sid}-other`, 'src/a.ts', t)), '', 'a write outside the docs root gets none');
  } finally { w.rm(); }
});
test('no hint when the turn touched two members, a root file, nothing, or the transcript cannot be read', () => {
  const w = workspaceRoot();
  try {
    const cases: [string, string | undefined][] = [
      ['two members', w.transcript(['Read', 'member-a/src/a.ts'], ['Edit', 'member-b/src/b.ts'])],
      ['a root file', w.transcript(['Read', 'member-a/src/a.ts'], ['Edit', 'src/a.ts'])],
      ['no read or edit', w.transcript()],
      ['no transcript file', path.join(os.tmpdir(), 'docs-roots-missing.jsonl')],
      ['no transcript path', undefined],
    ];
    for (const [name, t] of cases) {
      const out = w.write(`docs-roots-${process.pid}-${++sidN}`, PLAN, t as string);
      assert.strictEqual(hintCtx(out), '', `${name}: ${out.stdout}`);
      assert.strictEqual(out.status, 0, name);
    }
  } finally { w.rm(); }
});

// ---- hooks audit 2026-12-25 batch 9: the reads the docs hold credits, the runs a Stop ask charges, and the way on a denial names ----
type Out = { stdout: string };
const verdict = (out: Out): { permissionDecision?: string, permissionDecisionReason?: string } => { try { return JSON.parse(out.stdout).hookSpecificOutput ?? {}; } catch { return {}; } };
const pre = (session: string, tool: string, input: object, more: object = {}) => ({ hook_event_name: 'PreToolUse', session_id: session, tool_name: tool, tool_input: input, ...more });
const nextSid = (): string => `docs-roots-${process.pid}-${++sidN}`;
const editOf = (file: string): object => ({ file_path: file, old_string: 'a', new_string: 'b' });
const API_DOC = { 'references/patterns.md': section('orders', 'src/Api/**', 'Refunds are ledgered first.') };
const WATCHED = { ...API_DOC, 'watch.json': JSON.stringify({ watch: [{ kind: 'orders', globs: ['src/Api/**'], sections: ['patterns#orders'] }] }) };
const DOC = '.alfred/docs/architecture/references/patterns.md';
const docsRepo = (docs: Record<string, string> = API_DOC) => repo({ docsPath: '.alfred/docs', tracked: true, files: { 'src/Api/a.cs': 'a\n', 'src/Lib/b.cs': 'a\n' }, docs });
// Whether the first edit of a covered file is still held after `call`.
function heldAfter(r: ReturnType<typeof repo>, call: (session: string) => object, file = path.join(r.root, 'src/Api/a.cs'), more: object = {}): boolean {
  const session = nextSid();
  r.hook(call(session));
  return verdict(r.hook(pre(session, 'Edit', editOf(file), more))).permissionDecision !== undefined;
}

test('reading a plan folder\'s own Markdown credits the sections its Oriented: line names, and no other file of the folder does', () => {
  const r = docsRepo();
  try {
    const plan = '# Plan\n\nOriented: patterns#orders\n';
    for (const name of ['csv/csv.md', 'csv/slice-1.md', 'flat.md']) r.write(`.alfred/docs/work/plans/${name}`, plan);
    const read = (name: string) => (session: string) => pre(session, 'Read', { file_path: path.join(r.root, '.alfred/docs/work/plans', name) });
    assert.strictEqual(heldAfter(r, read('csv/csv.md')), false, 'the plan of a folder');
    assert.strictEqual(heldAfter(r, read('flat.md')), false, 'a flat plan');
    assert.strictEqual(heldAfter(r, read('csv/slice-1.md')), true, 'another file of the folder');
  } finally { r.rm(); }
});

test('a doc section read with a quoted ref, from a sub-folder, through a path holding a space or in a seat\'s worktree is credited', () => {
  const r = docsRepo();
  try {
    r.write('.alfred/docs/architecture/references/my notes.md', section('notes', 'src/Lib/**', 'Notes.'));
    const bash = (command: string, more: object = {}) => (session: string) => pre(session, 'Bash', { command }, more);
    for (const command of ['node .claude/hooks/docs.js show "patterns#orders"', "node .claude/hooks/docs.js show 'patterns#orders' --plain", `cd src && cat ../${DOC}`, 'cat ".alfred/docs/architecture/references/my notes.md"', `cat ${DOC}`])
      assert.strictEqual(heldAfter(r, bash(command)), false, command);
    assert.strictEqual(heldAfter(r, bash(`cat ../${DOC}`, { cwd: path.join(r.root, 'src') })), false, 'the shell stands in src');
    for (const command of ['echo "docs.js show patterns#orders"', 'node .claude/hooks/docs.js show "patterns#nothing"', `ls ${DOC}`])
      assert.strictEqual(heldAfter(r, bash(command)), true, command);
    const tree = path.join(r.root, '.claude/worktrees/n1');
    r.git('worktree', 'add', '-q', tree, '-b', 'n1');
    const seat = { agent_id: 'a1', agent_type: 'general-purpose', cwd: tree };
    assert.strictEqual(heldAfter(r, (session) => pre(session, 'Read', { file_path: path.join(tree, DOC) }, seat), path.join(tree, 'src/Api/a.cs'), seat), false, 'the worktree\'s copy');
    const words = toolPaths({ tool_input: { command: 'Get-Content docs\\patterns.md' } }, r.root);
    assert.ok(words.some((p) => /^docs[\\/]patterns\.md$/.test(p)), `a backslash path is a path word: ${words.join()}`);
  } finally { r.rm(); }
});

test('a command that changes two files is held with the section covering either one, named for the file it covers', () => {
  const r = docsRepo();
  try {
    const reason = (files: string) => String(verdict(r.hook(pre(nextSid(), 'Bash', { command: `sed -i '' s/a/b/ ${files}` }))).permissionDecisionReason);
    assert.match(reason('src/Lib/b.cs src/Api/a.cs'), /patterns#orders covers src\/Api\/a\.cs - here it is:/);
    assert.match(reason('src/Api/a.cs src/Lib/b.cs'), /patterns#orders covers src\/Api\/a\.cs - here it is:/);
  } finally { r.rm(); }
});

test('a denied write of a plan file names the way on for that file', () => {
  const r = docsRepo();
  try {
    const first = (file: string): string => String(verdict(r.hook(pre(nextSid(), 'Edit', { file_path: file, old_string: 'slice 1', new_string: 'x' }), { ALFRED_CODE_GUARD_LEVEL: '' })).permissionDecisionReason).split('\n')[0] ?? '';
    const open = planFolder(r.root, 'open', { approve: true });
    fs.writeFileSync(path.join(open.dir, 'scoring.json'), '{}\n');
    assert.match(first(path.join(open.dir, 'status.json')), /plan-status\.js <verb> --plan \.alfred\/docs\/work\/plans\/open\/$/);
    assert.match(first(path.join(open.dir, 'scoring.json')), /leave this file as it is/);
    assert.match(first(open.md), /decide, deviate or add-task/);
    const done = planFolder(r.root, 'done', { approve: true, complete: true });
    assert.match(first(done.md), /start the new scope in a new plan folder$/);
    assert.doesNotMatch(first(done.md), /decide|deviate|add-task/, 'the engine refuses each on a completed plan');
  } finally { r.rm(); }
});

test('a read with a separator in quotes, a comment, a heredoc or a redirect to nothing is no run that may write', () => {
  const r = docsRepo();
  try {
    const ran = (command: string): boolean => {
      const session = nextSid();
      r.hook(pre(session, 'Bash', { command }));
      try { return JSON.parse(fs.readFileSync(path.join(os.tmpdir(), `docs-session-${session}--main.session.json`), 'utf8')).ran !== undefined; } catch { return false; }
    };
    for (const command of ["grep -rnE 'foo|bar' src", 'rg "a;b" src', '# list the files\nls src', 'ls src 2> /dev/null', 'git status 2>$null', 'git --no-pager diff', 'cat a.txt | grep "x > y"', 'git -c color.ui=false log -1', "cat <<'EOF'\nfoo\nEOF"])
      assert.strictEqual(ran(command), false, command);
    for (const command of ["awk '{a; print > \"x\"}' in", 'ls src > out.txt', 'ls src >> out.txt', 'echo "$(true; npm run gen)"', 'ls src; npm run gen', 'git -c a=b commit -m x'])
      assert.strictEqual(ran(command), true, command);
  } finally { r.rm(); }
});

test('an & inside quotes or in front of a PowerShell program is no background work', () => {
  const open = (command: string, tool = 'Bash'): boolean => runSpan({ tool_name: tool, tool_input: { command } }, 1000).until === null;
  for (const command of ['curl -s "http://localhost:3000/api?a=1&b=2"', 'git commit -m "docs & tests"', "cat > notes.md <<'EOF'\nTom & Jerry\nEOF", 'grep -rn "nohup" src'])
    assert.strictEqual(open(command), false, command);
  for (const command of ['& "C:\\tools\\gen.exe" build', 'cd src; & ./gen.ps1', 'if ($x) { & ./gen.ps1 }']) assert.strictEqual(open(command, 'PowerShell'), false, command);
  for (const command of ['npm run dev &', 'bash -c "npm run dev & sleep 1"', '"./my gen" &', 'npm run dev & sleep 2', 'nohup make']) assert.strictEqual(open(command), true, command);
});

test('git stash push with a path and no -- moves that path alone', () => {
  const r = docsRepo();
  try {
    for (const f of ['src/Api/a.cs', 'src/Lib/b.cs']) r.write(f, 'changed\n');
    const moved = (command: string): string[] => stashMoves(command, r.root, r.root).sort();
    assert.deepStrictEqual(moved('git stash push src/Lib/b.cs'), ['src/Lib/b.cs']);
    assert.deepStrictEqual(moved('git stash push -m "one two" src/Lib/b.cs'), ['src/Lib/b.cs']);
    for (const command of ['git stash', 'git stash push -m wip', 'git stash push --message wip', 'git stash save wip']) assert.deepStrictEqual(moved(command), ['src/Api/a.cs', 'src/Lib/b.cs'], command);
  } finally { r.rm(); }
});

test('a forked session does not name the files of the conversation it was made from as untracked before it', () => {
  const r = docsRepo();
  try {
    const start = (source: string): string => hintCtx(r.hook({ hook_event_name: 'SessionStart', session_id: nextSid(), source }));
    start('startup');
    r.write('src/one.cs', '1\n');
    r.git('add', 'src/one.cs');
    r.git('commit', '-qm', 'one');
    r.write('src/mine.cs', 'new\n');
    assert.doesNotMatch(start('fork'), /untracked when this change started/);
    assert.match(start('startup'), /1 path was untracked when this change started/, 'a new session does');
  } finally { r.rm(); }
});

// A hook that outlasts its time says nothing, and through the shell dispatcher every guard's answer goes with it.
test('a long list of quoted git options is read in one pass', () => {
  const r = docsRepo();
  try {
    const input = JSON.stringify({ cwd: r.root, ...pre(nextSid(), 'Bash', { command: `git ${'-c "a=b" '.repeat(40)}commit -m x` }) });
    const env = { ...process.env, CLAUDE_PROJECT_DIR: r.root, ALFRED_CODE_DOCS_PATH: '.alfred/docs' };
    const out = spawnSync(process.execPath, [path.join(import.meta.dirname, '..', 'stack', 'hooks', 'docs-session.js')], { cwd: r.root, input, encoding: 'utf8', timeout: 10_000, env });
    assert.deepStrictEqual([out.signal, out.status], [null, 0], out.stderr);
  } finally { r.rm(); }
});

test('a write another session recorded in a package below this checkout is that session\'s, spelled from this checkout', () => {
  const top = fs.mkdtempSync(path.join(os.tmpdir(), 'docs-roots-'));
  const claimFile = path.join(os.tmpdir(), `docs-session-roots-below-${process.pid}--main.session.json`);
  try {
    fs.writeFileSync(claimFile, JSON.stringify({ root: `${rootKeyOf(top)}/packages/api`, wrote: ['src/a.cs'] }));
    const claims = (root: string): string[] => [...otherSessionWrites(`docs-roots-mine-${process.pid}`, root, Date.now() / 1000 - 60)];
    assert.ok(claims(top).includes('packages/api/src/a.cs'));
    assert.deepStrictEqual(claims(path.join(top, 'packages/ap')), [], 'a name sharing only a prefix claims nothing');
  } finally {
    fs.rmSync(claimFile, { force: true });
    fs.rmSync(top, { recursive: true, force: true });
  }
});
