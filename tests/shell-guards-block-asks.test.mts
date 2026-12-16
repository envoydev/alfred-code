// shell-guards suite, part 'block-asks' - the setup the parts share is in shell-guards-fixture.mts.
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { askText, blockText, verdictOf } from '../scripts/hook-test-env.mts';
import { realLong } from '../scripts/test-paths.mts';
import { HOOKS, DISPATCH, shell, TMP, ROUTE_LEAD, prelude, git, project, run, globals, bashPayload, r, deny, ctx, own, DECLINED } from './shell-guards-fixture.mts';

const { blockVerdict } = prelude;
// ---- guards ask instead of block (2026-11-25): the dispatcher's combine step, its protective stop and its own blocks ----
// A block ask as a guard writes it: the verdict the helper builds for a payload nobody has stopped from asking.
const blockAsk = (reason: string, guard: string) => JSON.stringify({ hookSpecificOutput: blockVerdict({ tool_name: 'Bash' }, reason, { env: {}, guard }).hookSpecificOutput });
test('combine: two block asks are one prompt with both user texts and both model texts', () => {
  const one = blockAsk('Blocked: first harm. Fix one.', 'guard-a');
  const two = blockAsk('Blocked: second harm. Fix two.', 'guard-b');
  const out = shell.combine([r('guard-a.js', 0, one), r('guard-b.js', 0, two)]);
  assert.strictEqual(out.code, 0);
  assert.strictEqual(verdictOf(out), 'ask');
  const user = askText(out);
  assert.match(user, /alfred-code guard-a: first harm\./);
  assert.match(user, /alfred-code guard-b: second harm\./);
  assert.ok(user.indexOf('first harm') < user.indexOf('second harm'), 'guard order');
  const model = blockText(out);
  assert.ok(model.includes(`${DECLINED}Blocked: first harm. Fix one.`), model);
  assert.ok(model.includes(`${DECLINED}Blocked: second harm. Fix two.`), model);
});
test('combine: a missing-helper ask keeps its own mid-line Recommended advice when two asks join (final re-review)', () => {
  const plainAsk = (reason: string) => JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'ask', permissionDecisionReason: reason } });
  const out = shell.combine([
    r('guard-a.js', 0, plainAsk('alfred-code guard-a: a force push of main. Recommended: approve only if you meant to rewrite main.')),
    r('guard-b.js', 0, plainAsk('alfred-code guard-b: a script piped into a shell. Recommended: approve only if you trust where the script comes from.')),
  ]);
  assert.ok(askText(out).includes('approve only if you meant to rewrite main'), askText(out));
  assert.ok(askText(out).includes('approve only if you trust where the script comes from'), askText(out));
});
test('combine: a deny beside a block ask stays a deny, the ask riding after it as Also', () => {
  const askJson = blockAsk('Blocked: the ask harm. Fix it.', 'guard-b');
  const out = shell.combine([r('guard-a.js', 0, deny('Docs not read yet')), r('guard-b.js', 0, askJson)]);
  assert.strictEqual(out.code, 0);
  assert.strictEqual(verdictOf(out), 'deny');
  const reason = JSON.parse(out.stdout).hookSpecificOutput.permissionDecisionReason;
  assert.strictEqual(reason, 'Docs not read yet\n\nAlso: Blocked: the ask harm. Fix it.');
  assert.ok(!JSON.parse(out.stdout).hookSpecificOutput.additionalContext, 'nobody was asked, so no ask context rides beside a deny');
});
test('combine: two block asks join their prompts with a blank line, and a plain context still rides beside a deny', () => {
  const out = shell.combine([r('guard-a.js', 0, blockAsk('Blocked: first harm. Fix one.', 'guard-a')), r('guard-b.js', 0, blockAsk('Blocked: second harm. Fix two.', 'guard-b'))]);
  assert.strictEqual(askText(out).split('\n\n').length, 2, askText(out));
  // the recommendation comes once, after the joined texts, and the model's two contexts are a blank line apart (T7 Minor 7)
  assert.strictEqual(askText(out).match(/Recommended: /g)?.length, 1, askText(out));
  assert.match(askText(out), /second harm\.\nRecommended: No, unless you meant this call/, askText(out));
  assert.ok(!/first harm\.\nRecommended/.test(askText(out)), 'not after the first text');
  const contexts = JSON.parse(out.stdout).hookSpecificOutput.additionalContext;
  assert.strictEqual(contexts.split('\n\nA guard asked the user about this call: ').length, 2, contexts);
  const withCtx = shell.combine([r('guard-a.js', 0, deny('Docs not read yet')), r('guard-c.js', 0, ctx('keep this note'))]);
  assert.strictEqual(JSON.parse(withCtx.stdout).hookSpecificOutput.additionalContext, 'keep this note');
});
test('isDenied: exit 2 and a JSON deny stop the protective run, an ask does not', () => {
  assert.strictEqual(shell.isDenied(r('g.js', 2, '', 'Blocked\n')), true);
  assert.strictEqual(shell.isDenied(r('g.js', 0, deny('no'))), true);
  assert.strictEqual(shell.isDenied(r('g.js', 0, blockAsk('Blocked: x. y.', 'g'))), false);
  assert.strictEqual(shell.isDenied(r('g.js', 0, ctx('only context'))), false);
  assert.strictEqual(shell.isDenied(r('g.js', 0)), false);
  assert.strictEqual(shell.isDenied(r('g.js', 0, '{"hookSpecificOutput": ')), false, 'unparseable output is no deny');
  assert.strictEqual(shell.isDenied(null), false);
});
test('blockResult: a verdict as a dispatcher result - ask or deny by the payload, exit 2 only on a Cursor deny', () => {
  const plain = { tool_name: 'Bash' };
  const asked = shell.blockResult(plain, 'Blocked: a thing. More.', 'shell-guards.js');
  assert.deepStrictEqual([asked.guard, asked.code, asked.stderr], ['shell-guards.js', 0, '']);
  assert.strictEqual(verdictOf(asked), 'ask');
  const denied = shell.blockResult({ tool_name: 'Bash', permission_mode: 'dontAsk' }, 'Blocked: a thing. More.', 'shell-guards.js');
  assert.strictEqual(denied.code, 0);
  assert.strictEqual(blockText(denied), 'Blocked: a thing. More.');
  const cursor = shell.blockResult({ tool_name: 'Bash', cursor_version: '1.0' }, 'Blocked: a thing. More.', 'shell-guards.js');
  assert.deepStrictEqual([cursor.code, cursor.stderr], [2, 'Blocked: a thing. More.']);
});
// ---- guard prompt classes (2026-12-03, Task 5): the dispatcher's own blocks are routes, and the runner wrap carries the child's class ----
const MEDIUM = { ALFRED_CODE_GUARD_LEVEL: 'medium' };
const parkedRowsIn = (dir: string, session: string) => {
  const file = path.join(dir, '.alfred', 'state', 'sessions', `PARKED-${session}.jsonl`);
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
};
// A throwaway project under standing auto-run with the user present: the stamp names the session, and the transcript holds the
// typed prompt a minute old. Home and the account dir are the project's own.
function autoRunProject(session: string) {
  const outer = realLong(fs.mkdtempSync(path.join(TMP, 'autorun-')));
  const home = path.join(outer, 'home');
  const dir = path.join(home, 'work', 'proj');
  fs.mkdirSync(dir, { recursive: true });
  git(dir, 'init', '-q');
  fs.mkdirSync(path.join(dir, '.alfred', 'state', 'approvals'), { recursive: true });
  fs.mkdirSync(path.join(dir, '.claude'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.claude', 'alfred-code.stamp'), 'version: 2.0.0\n');
  fs.writeFileSync(path.join(dir, '.alfred', 'state', 'approvals', 'APPROVAL'),
    `AUTO - "/alfred-code:mode:auto-run on"\nsession: ${session}\nskill: alfred-code:mode:auto-run\ntranscript-size: 0\n`);
  const at = new Date(Date.now() - 60 * 1000).toISOString();
  const typedRow = (content: unknown) => ({ type: 'user', entrypoint: 'cli', timestamp: at, message: { role: 'user', content } });
  const transcript = path.join(dir, 't.jsonl');
  fs.writeFileSync(transcript, [
    typedRow('<command-message>alfred-code:mode:auto-run</command-message>\n<command-name>/alfred-code:mode:auto-run</command-name>\n<command-args>on</command-args>'),
    typedRow([{ type: 'text', text: 'carry on' }]),
  ].map((row) => JSON.stringify(row)).join('\n') + '\n');
  const env = { ...MEDIUM, HOME: home, USERPROFILE: home, CLAUDE_CONFIG_DIR: path.join(home, '.claude'), CLAUDE_PROJECT_DIR: dir, CLAUDE_PLUGIN_ROOT: HOOKS };
  return { dir, home, env, transcript };
}
test('an own block is a route: the foreground wait denies with the route lead on line 1', () => {
  const dir = project('ownroute-');
  const res = run(DISPATCH, { ...bashPayload('until grep -q READY run.log; do sleep 5; done', dir), session_id: 'route-wait' }, { cwd: dir, env: { ...MEDIUM, CLAUDE_PROJECT_DIR: dir, CLAUDE_PLUGIN_ROOT: HOOKS } });
  assert.strictEqual(verdictOf(res), 'deny', res.stdout);
  const lines = blockText(res).split('\n');
  assert.ok(lines[0]?.startsWith(ROUTE_LEAD), lines[0]);
  assert.ok((lines[0]?.length ?? 0) > ROUTE_LEAD.length, 'the lead carries a route');
  assert.strictEqual(lines.filter((l) => l.startsWith(ROUTE_LEAD)).length, 1, 'one lead');
  assert.ok(lines[1]?.startsWith('Blocked: a FOREGROUND wait'), lines[1]);
});
test('a runner line the secret guard refuses is one deny: its own route lead on line 1, the child text once, at most one list row', () => {
  const session = 'runner-secret';
  const { dir, env, transcript } = autoRunProject(session);
  fs.writeFileSync(path.join(dir, '.env'), 'API_TOKEN=abcdef123456xyz\n');
  fs.appendFileSync(transcript, `${JSON.stringify({ type: 'assistant', version: '2.1.400', timestamp: new Date().toISOString(), message: { role: 'assistant', content: [{ type: 'text', text: 'ok' }] } })}\n`);
  const command = `node "${path.join(HOOKS, 'guard-secret-value.js')}" --with-sensitive -- "base64 .env"`;
  const res = run(DISPATCH, { ...bashPayload(command, dir), session_id: session, transcript_path: transcript }, { cwd: dir, env });
  assert.strictEqual(res.status, 0, res.stderr);
  assert.strictEqual(verdictOf(res), 'deny', res.stdout);
  const lines = blockText(res).split('\n');
  assert.ok(lines[0]?.startsWith(ROUTE_LEAD), lines[0]);
  assert.match(lines[0] ?? '', /--redacted|--presence/, 'the secret guard\'s own runnable route');
  assert.strictEqual(lines.filter((l) => l.startsWith(ROUTE_LEAD)).length, 1, 'one lead, none left mid-text from the child');
  assert.ok(parkedRowsIn(dir, session).length <= 1, 'at most one list row');
});
test('a runner line the read guard refuses: the child route lead stands alone on line 1, the child text follows once, and no row is parked', () => {
  const session = 'runner-read';
  const { dir, env, transcript } = autoRunProject(session);
  fs.writeFileSync(path.join(dir, 'big.ts'), 'const a = 1;\n'.repeat(500));
  const command = `node "${path.join(HOOKS, 'guard-secret-value.js')}" --with-sensitive -- "cat big.ts"`;
  const res = run(DISPATCH, { ...bashPayload(command, dir), session_id: session, transcript_path: transcript }, { cwd: dir, env });
  assert.strictEqual(res.status, 0, res.stderr);
  assert.strictEqual(verdictOf(res), 'deny', res.stdout);
  const lines = blockText(res).split('\n');
  assert.ok(lines[0]?.startsWith(`${ROUTE_LEAD}locate what you need first`), lines[0]);
  assert.ok(lines[1]?.startsWith('Blocked: the --with-sensitive runner runs'), lines[1]);
  assert.strictEqual(lines.filter((l) => l.startsWith(ROUTE_LEAD)).length, 1, 'one lead');
  assert.ok(lines.includes('Blocked: whole-file dump of big.ts (500 lines) via Bash.'), 'the child text, once');
  assert.strictEqual(parkedRowsIn(dir, session).length, 0, 'a route is never parked');
});
test('a Bash command a child parks is one deny and one list row', () => {
  const session = 'child-park';
  const { dir, home, env, transcript } = autoRunProject(session);
  const other = path.join(home, 'other-proj', 'notes.md');
  fs.mkdirSync(path.dirname(other), { recursive: true });
  fs.writeFileSync(other, 'x\n');
  const res = run(DISPATCH, { ...bashPayload(`cat ${other}`, dir), session_id: session, transcript_path: transcript }, { cwd: dir, env });
  assert.strictEqual(res.status, 0, res.stderr);
  assert.strictEqual(verdictOf(res), 'deny', res.stdout);
  assert.strictEqual(blockText(res).split('parked for the user').length, 2, blockText(res));
  assert.strictEqual(parkedRowsIn(dir, session).length, 1, 'one list row');
});
test('runGuard: a nested run restores ALFRED_CODE_GUARD_NESTED and reports the verdict, while the global is gone', async () => {
  const dir = project('nested-');
  const payload = Buffer.from(JSON.stringify({ ...bashPayload('cat big.ts', dir), session_id: 'nested' }));
  fs.writeFileSync(path.join(dir, 'big.ts'), 'const a = 1;\n'.repeat(500));
  const guard = path.join(HOOKS, 'guard-read-whole-file.js');
  const saved = { nested: process.env.ALFRED_CODE_GUARD_NESTED, level: process.env.ALFRED_CODE_GUARD_LEVEL, project: process.env.CLAUDE_PROJECT_DIR };
  process.env.ALFRED_CODE_GUARD_LEVEL = 'medium';
  process.env.CLAUDE_PROJECT_DIR = dir;
  try {
    delete process.env.ALFRED_CODE_GUARD_NESTED;
    const first = await shell.runGuard(guard, payload, { nested: true });
    assert.strictEqual(process.env.ALFRED_CODE_GUARD_NESTED, undefined, 'unset before, unset after');
    assert.strictEqual(first.verdict && first.verdict.cls, 'route', JSON.stringify(first.verdict));
    assert.ok(first.verdict?.route, 'the verdict carries the route');
    assert.strictEqual(globals.BLOCK_VERDICT, undefined);
    process.env.ALFRED_CODE_GUARD_NESTED = 'kept';
    await shell.runGuard(guard, payload, { nested: true });
    assert.strictEqual(process.env.ALFRED_CODE_GUARD_NESTED, 'kept', 'a value set before comes back');
    const plain = await shell.runGuard(guard, payload);
    assert.strictEqual(process.env.ALFRED_CODE_GUARD_NESTED, 'kept');
    assert.ok(plain.verdict, 'a run that is not nested reports its verdict too');
    const quiet = await shell.runGuard(guard, Buffer.from(JSON.stringify({ ...bashPayload('ls', dir), session_id: 'nested' })), { nested: true });
    assert.strictEqual(quiet.verdict, null, 'no block, no verdict');
  } finally {
    const restores: [string, string | undefined][] = [['ALFRED_CODE_GUARD_NESTED', saved.nested], ['ALFRED_CODE_GUARD_LEVEL', saved.level], ['CLAUDE_PROJECT_DIR', saved.project]];
    for (const [key, value] of restores)
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
});
test('blockResult: a class and a route reach the verdict; a missing class reads as routine', () => {
  const payload = { tool_name: 'Bash', permission_mode: 'dontAsk' };
  const prior = process.env.ALFRED_CODE_GUARD_LEVEL;
  process.env.ALFRED_CODE_GUARD_LEVEL = 'medium';
  try {
    const routed = shell.blockResult(payload, 'Blocked: x.', 'shell-guards.js', 'route', 'do y');
    assert.strictEqual(blockText(routed), `${ROUTE_LEAD}do y\nBlocked: x.`);
    assert.strictEqual(globals.BLOCK_VERDICT?.cls, 'route');
    shell.blockResult(payload, 'Blocked: x.', 'shell-guards.js');
    assert.strictEqual(globals.BLOCK_VERDICT?.cls, 'routine');
  } finally { if (prior === undefined) delete process.env.ALFRED_CODE_GUARD_LEVEL; else process.env.ALFRED_CODE_GUARD_LEVEL = prior; }
});
test('parkAct: a nested guard writes no list row and no push marker', () => {
  const { parkAct, parkedFile } = prelude;
  const { dir, env } = autoRunProject('nested-park');
  const input = { ...bashPayload('cat /somewhere/else', dir), session_id: 'nested-park' };
  const nested = parkAct(input, { guard: 'guard-x', cls: 'routine', reason: 'a reason' }, { ...env, ALFRED_CODE_GUARD_NESTED: '1' });
  assert.deepStrictEqual(nested, { first: false, act: 'cat /somewhere/else' });
  assert.strictEqual(fs.existsSync(parkedFile(input, env) ?? ''), false, 'no list file');
  const plain = parkAct(input, { guard: 'guard-x', cls: 'routine', reason: 'a reason' }, env);
  assert.strictEqual(plain.first, true);
  assert.strictEqual(parkedRowsIn(dir, 'nested-park').length, 1);
});
test('two blocks of one call park its outer act once: one list row, and the second block still carries the park lead', () => {
  const session = 'twice-park';
  const { dir, env, transcript } = autoRunProject(session);
  const payload = { ...bashPayload('cp notes.md ~/Desktop/notes.md', dir), session_id: session, transcript_path: transcript, tool_use_id: 'toolu_twice' };
  const saved = { project: process.env.CLAUDE_PROJECT_DIR, level: process.env.ALFRED_CODE_GUARD_LEVEL };
  process.env.CLAUDE_PROJECT_DIR = dir;
  process.env.ALFRED_CODE_GUARD_LEVEL = 'medium';
  globals.PARK_ONCE = new Set();
  try {
    const first = shell.blockResult(payload, 'Blocked: first.\n', 'guard-a.js', 'routine');
    const second = shell.blockResult(payload, 'Blocked: second.\n', 'guard-b.js', 'routine');
    assert.match(first.stdout, /parked for the user/);
    assert.match(second.stdout, /parked for the user/, 'the second block is still a park text');
    assert.doesNotMatch(second.stdout, /First parked act of this run/);
    assert.strictEqual(parkedRowsIn(dir, session).length, 1, 'one list row for one call');
  } finally {
    delete globals.PARK_ONCE;
    for (const [key, value] of Object.entries({ CLAUDE_PROJECT_DIR: saved.project, ALFRED_CODE_GUARD_LEVEL: saved.level })) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  }
});
