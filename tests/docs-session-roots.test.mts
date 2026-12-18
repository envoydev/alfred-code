// tests/docs-session-roots.test.mts - which checkout another session's recorded writes belong to.
import test from 'node:test';
import { isolateHookSuite } from '../scripts/hook-test-env.mts';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { repo, section } from './docs-fixture.mts';
import { putWorkspace } from './workspace-fixture.mts';

isolateHookSuite({ ownTmp: true });
const require = createRequire(import.meta.url);
const { otherSessionWrites, pathsUnder } = require('../stack/hooks/docs-session-command.mts') as typeof import('../stack/hooks/docs-session-command.mts');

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
