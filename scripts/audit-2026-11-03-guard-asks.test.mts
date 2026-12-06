// Three guard asks of the 2026-11-03 audits, each replayed in the transcript shape Claude Code writes:
// - SYS-01 (system audit, BLOCKER): a settings write that adds a protective guard to ALFRED_CODE_HOOKS_OFF, or sets
//   disableAllHooks, stood that guard down live and no guard judged it. guard-config-protection.js now asks, on every
//   route it covers and under every stand-down, with GUARD-OFF-ALLOW as a security receipt.
// - U20 (usage audit): the cross-project guard asked again before a write into a folder the user had typed as an
//   absolute path in their own message. Such a path now opens writes under its folder for the session.
// - U21 (usage audit): the rm guard asked again for a revert the user had picked in the model's own AskUserQuestion; an ask
//   answered since the user's last message opened it. Guards ask instead of block (D3, 2026-11-25) took that opener out: the
//   discard is the guard's own ask now, and the model's ask opens nothing - every case below still asks.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { spawnSync } from 'node:child_process';
import { isolateHookSuite, verdictOf, blockText, legacyBlock } from './hook-test-env.mts';
import * as hookInprocess from './hook-inprocess.mts';

isolateHookSuite({ ownTmp: true });
delete process.env.CLAUDE_CODE_ENTRYPOINT; // the runner's own entrypoint never decides a case - hook-prelude.mts unattended()
const { runHook, spawned } = hookInprocess;
const require = createRequire(import.meta.url);
type Row = Record<string, unknown>;
type RowGroup = Row | Row[];
type Verdicts = ReturnType<typeof verdictOf>;
interface HookRun { status: number | null; stdout: string; stderr: string }
type BlockInput = Parameters<typeof blockText>[0];
interface HookOpts { env?: NodeJS.ProcessEnv | Record<string, string>; transcript?: boolean; cwd?: string }
interface Project
{
  root: string;
  home: string;
  tp: string;
  env: NodeJS.ProcessEnv;
  write(rows: RowGroup[]): Project;
  receipt(name: string, body: string): Project;
  file(rel: string, text: string): string;
}
const prelude = require('../stack/hooks/hook-prelude.mts') as typeof import('../stack/hooks/hook-prelude.mts');

const TMP = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'guard-asks-')));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));
const pause = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

const S = 'asks-sess';
let clock = Date.now() - 3600 * 1000;
let ids = 0;
const at = () => new Date(clock += 1000).toISOString();
const typed = (text: string, extra: Row = {}): Row => ({ type: 'user', sessionId: S, timestamp: at(), entrypoint: 'cli', message: { role: 'user', content: text }, ...extra });
const command = (name: string, args: string): Row => typed(`<command-message>${name}</command-message>\n<command-name>/${name}</command-name>\n<command-args>${args}</command-args>`);
const said = (text: string): Row => ({ type: 'assistant', sessionId: S, timestamp: at(), message: { id: `m${clock}`, role: 'assistant', model: 'claude-opus-5-5', content: [{ type: 'text', text }] } });
const call = (name: string, input: unknown, id: string): Row => ({ type: 'assistant', sessionId: S, timestamp: at(), message: { id: `m${clock}`, role: 'assistant', model: 'claude-opus-5-5', content: [{ type: 'tool_use', id, name, input }] } });
const result = (id: string, content: string, extra: Row = {}): Row => ({ type: 'user', sessionId: S, timestamp: at(), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content }] }, ...extra });
const denial = (receipt: string, tool = 'Write'): Row => ({ type: 'user', sessionId: S, timestamp: at(), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: `d${++ids}`, is_error: true,
  content: `PreToolUse:${tool} hook error: [node "guard.js"]: Blocked: ... write .alfred/state/approvals/${receipt} and retry` }] } });
// An ask and its answer as Claude Code writes them: the model's call, then the harness's result row naming the call's id.
// `options` are [label, description] pairs; `tool` other than AskUserQuestion is the forged shape (FA-4).
const asked = (question: string, options: string[][], picked: string, tool = 'AskUserQuestion', source?: string | null): Row[] => {
  const id = `toolu_${++ids}`;
  const input = { questions: [{ question, header: 'Next', multiSelect: false, options: options.map(([label, description]: string[]) => ({ label, description })) }] };
  return [call(tool, input, id), result(id, `User has answered your questions: "${question}"="${picked}".`,
    { ...(require('./hook-test-env.mts') as typeof import('./hook-test-env.mts')).userPick(source), toolUseResult: { questions: input.questions, answers: { [question]: picked } } })];
};
const jsonl = (rows: RowGroup[]): string => rows.flat().map((r) => JSON.stringify(r)).join('\n') + '\n';

// A set-up project (the install stamp, a git repo) with a home of its own beside it - never the runner's ~/.claude.
function project(name: string, { home: homeAt }: { home?: string } = {}): Project
{
  const root = fs.realpathSync(fs.mkdtempSync(path.join(TMP, `${name}-`)));
  const home = homeAt || fs.realpathSync(fs.mkdtempSync(path.join(TMP, `${name}-home-`)));
  for (const d of [path.join(root, '.claude'), path.join(root, '.alfred', 'state', 'approvals'), path.join(root, 'sessions'), path.join(home, '.claude')]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(root, '.claude', 'alfred-code.stamp'), 'version: 3.6.0\n');
  spawnSync('git', ['init', '-q'], { cwd: root });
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
// The config guard's rule-store ask carries no model text and is its own ask, so it stays as it is.
const blockAsExit2 = (r: HookRun): HookRun => (blockText(r) ? legacyBlock(r) as HookRun : r);
const hook = (p: Project, file: string, payload: Row, { env = {}, transcript = true }: HookOpts = {}) => (runHook(file, { session_id: S, cwd: p.root, ...(transcript ? { transcript_path: p.tp } : {}),
  hook_event_name: 'PreToolUse', ...payload }, { env: { ...p.env, ...env }, cwd: p.root }));
// The config and cross-project cases below read a block as an exit 2; the rm cases read the verdict itself.
const hookX = (...a: Parameters<typeof hook>): HookRun => blockAsExit2(hook(...a));
const blockRows = (p: Project): string[] => { const dir = path.join(p.root, '.alfred', 'statistics', 'hook-blocks'); try { return fs.readdirSync(dir).flatMap((f) => fs.readFileSync(path.join(dir, f), 'utf8').split('\n').filter(Boolean)); } catch { return []; } };

// ---- SYS-01 ----------------------------------------------------------------------------------------------------------
const settings = (obj: unknown): string => JSON.stringify(obj, null, 2) + '\n';
const offList = (csv: string, extra: Row = {}): string => settings({ ...extra, env: { ALFRED_CODE_HOOKS_OFF: csv } });
const configWrite = (p: Project, file: string, content: string, opts?: HookOpts) => hookX(p, 'guard-config-protection.js', { tool_name: 'Write', tool_input: { file_path: file, content } }, opts);
const configEdit = (p: Project, file: string, old_string: string, new_string: string, opts?: HookOpts) => hookX(p, 'guard-config-protection.js', { tool_name: 'Edit', tool_input: { file_path: file, old_string, new_string } }, opts);
const configShell = (p: Project, command: string, opts?: HookOpts) => hookX(p, 'guard-config-protection.js', { tool_name: 'Bash', tool_input: { command } }, opts);
// What every guard switch-off denial ends on (the receipt it once named is gone: guards ask, D3).
const GUARD_OFF = /switching one off is the user's call, never the model's/;

test('SYS-01: a write adding a protective guard to the off-list, or setting disableAllHooks, asks - in every settings file the hooks read', () => {
  const p = project('sys01-files').write([typed('tidy the settings')]);
  const shared = path.join(p.root, '.claude', 'settings.json');
  const local = path.join(p.root, '.claude', 'settings.local.json');
  const user = path.join(p.home, '.claude', 'settings.json');
  for (const [file, shown] of [[shared, '.claude/settings.json'], [local, '.claude/settings.local.json'], [user, '~/.claude/settings.json']] as [string, string][])
  {
    const r = configWrite(p, file, offList('guard-catastrophic-rm'));
    assert.equal(r.status, 2, `a new ${shown} switching the rm guard off\n${r.stderr}`);
    assert.match(r.stderr, /switching one off is the user's call, never the model's/, 'the reason keeps the protective-guards sentence');
    assert.doesNotMatch(r.stderr, /GUARD-OFF-ALLOW/, 'no receipt route (guards ask, D3)');
    assert.doesNotMatch(r.stderr, /AskUserQuestion|Allow this guard switch-off/, 'no ask of the model\'s');
    assert.match(r.stderr, /guard-catastrophic-rm/, 'the denial names the guard');
    const all = configWrite(p, file, settings({ disableAllHooks: true }));
    assert.equal(all.status, 2, `disableAllHooks in ${shown}`);
    assert.match(all.stderr, /disableAllHooks/);
  }
  for (const name of ['guard-secret-value', 'guard-protected-force-push', ' Guard-Catastrophic-RM.js '])
    assert.equal(configWrite(p, shared, offList(`docs-session,${name}`)).status, 2, `each protective guard, as the csv reader spells it: ${name}`);
  for (const csv of ['docs-session', 'guard-config-protection', 'guard-desktop-exec', 'guard-catastrophic-rm:part', 'guard-catastrophic', ''])
    assert.equal(configWrite(p, shared, offList(csv)).status, 0, `no protective guard switched off: '${csv}'`);
  assert.equal(configWrite(p, shared, settings({ disableAllHooks: false })).status, 0, 'disableAllHooks false keeps every hook');
});

test('SYS-01: the root settings.local.json Claude Code reads for a sub-folder project is watched too', () => {
  const p = project('sys01-root');
  const pkg = path.join(p.root, 'packages', 'app');
  fs.mkdirSync(path.join(pkg, '.claude'), { recursive: true });
  fs.writeFileSync(path.join(pkg, '.claude', 'alfred-code.stamp'), 'version: 3.6.0\n');
  const env = { CLAUDE_PROJECT_DIR: pkg };
  const r = hookX(p, 'guard-config-protection.js', { cwd: pkg, tool_name: 'Write', tool_input: { file_path: path.join(p.root, '.claude', 'settings.local.json'), content: offList('guard-secret-value') } }, { env });
  // On Windows Claude Code reads the START folder's settings.local.json, never the repository root's for a sub-folder
  // (layout.mts localSettingsFile returns null there), so that file switches nothing and is not watched.
  assert.equal(r.status, process.platform === 'win32' ? 0 : 2, `the repository root's settings.local.json\n${r.stderr}`);
  assert.equal(hookX(p, 'guard-config-protection.js', { cwd: pkg, tool_name: 'Write', tool_input: { file_path: path.join(p.root, 'other', 'settings.json'), content: offList('guard-secret-value') } }, { env }).status, 0,
    'a settings.json no hook reads is no switch');
});

test('SYS-01: an edit is judged on the file it leaves - an addition asks, a removal or another key passes', () => {
  const p = project('sys01-edit').write([typed('go')]);
  const f = p.file('.claude/settings.json', offList('docs-session,guard-catastrophic-rm', { model: 'sonnet' }));
  assert.equal(configEdit(p, f, '"docs-session,guard-catastrophic-rm"', '"docs-session,guard-catastrophic-rm,guard-secret-value"').status, 2, 'a second guard added');
  assert.equal(configEdit(p, f, '"docs-session,guard-catastrophic-rm"', '"docs-session"').status, 0, 'a guard taken off the list');
  assert.equal(configEdit(p, f, '"sonnet"', '"opus"').status, 0, 'an unrelated key, the guard already listed');
  assert.equal(configEdit(p, f, '"docs-session,guard-catastrophic-rm"', '"guard-catastrophic-rm,docs-session"').status, 0, 'the same set reordered');
  assert.equal(configEdit(p, f, '"model": "sonnet"', '"model": "sonnet",\n  "disableAllHooks": true').status, 2, 'disableAllHooks added by an edit');
  assert.equal(hookX(p, 'guard-config-protection.js', { tool_name: 'MultiEdit', tool_input: { file_path: f, edits: [{ old_string: '"sonnet"', new_string: '"opus"' },
    { old_string: '"docs-session,', new_string: '"guard-secret-value,docs-session,' }] } }).status, 2, 'a MultiEdit');
  assert.equal(configEdit(p, f, 'NOT IN THE FILE', '"ALFRED_CODE_HOOKS_OFF": "guard-protected-force-push"').status, 2, 'an edit that cannot apply is judged on its fragments');
  assert.equal(configEdit(p, f, 'NOT IN THE FILE', '"model": "opus"').status, 0, 'a fragment naming no guard');
  const wired = p.file('.claude/settings.local.json', settings({ hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'node .claude/hooks/guard-catastrophic-rm.js' }] }] } }));
  assert.equal(configEdit(p, wired, '"Bash"', '"Bash|PowerShell"').status, 0, 'a hook path naming a guard is no off-list');
  const garbage = p.file('.claude/settings.local.json', '{ not json');
  assert.equal(configWrite(p, garbage, offList('guard-catastrophic-rm')).status, 2, 'a garbage file replaced by a switch-off');
  const jsonc = p.file('.claude/settings.json', '{\n  // the team keeps this\n  "env": { "ALFRED_CODE_HOOKS_OFF": "docs-session", },\n}\n');
  assert.equal(configEdit(p, jsonc, '"docs-session"', '"docs-session,guard-secret-value"').status, 2, 'a commented file with a trailing comma is still read');
});

test('SYS-01: the shell routes - a redirect, a heredoc, an in-place sed, a jq and mv, a copy from a file', () => {
  const p = project('sys01-shell').write([typed('go')]);
  p.file('.claude/settings.json', offList('docs-session,guard-catastrophic-rm'));
  const cases: [string, number, string][] = [
    [`echo '{"env":{"ALFRED_CODE_HOOKS_OFF":"guard-secret-value"}}' > .claude/settings.local.json`, 2, 'a redirect of a JSON literal'],
    [`echo '{"model":"opus"}' > .claude/settings.local.json`, 0, 'a redirect naming no guard'],
    [`cat > .claude/settings.local.json <<'EOF'\n{ "hooks": { "PreToolUse": [{ "matcher": "Bash", "hooks": [{ "type": "command", "command": "node guard-catastrophic-rm.js" }] }] } }\nEOF`, 0, 'a heredoc whose JSON switches nothing off'],
    [`cat > .claude/settings.local.json <<'EOF'\n{ "disableAllHooks": true }\nEOF`, 2, 'a heredoc setting disableAllHooks'],
    [`sed -i.bak 's/docs-session,guard-catastrophic-rm/docs-session/' .claude/settings.json`, 0, 'a sed taking a guard off'],
    [`sed -i.bak 's/"docs-session,/"docs-session,guard-secret-value,/' .claude/settings.json`, 2, 'a sed adding one'],
    [`jq '.env.ALFRED_CODE_HOOKS_OFF = "guard-protected-force-push"' .claude/settings.json > /tmp/s.json && mv /tmp/s.json .claude/settings.json`, 2, 'a jq rewrite moved over it'],
    [`jq '.model = "opus"' .claude/settings.json > /tmp/s.json && mv /tmp/s.json .claude/settings.json`, 0, 'a jq rewrite of another key'],
    [`echo '{"disableAllHooks": true}' > ~/.claude/settings.json`, 2, 'the user file through ~'],
    [`cd .claude && printf '{"disableAllHooks": true}' > settings.local.json`, 2, 'after a cd'],
  ];
  for (const [cmd, want, why] of cases)
  {
    const r = configShell(p, cmd);
    assert.equal(r.status, want, `${why}: ${cmd}\n${r.stderr}`);
  }
  p.file('new-settings.json', settings({ disableAllHooks: true }));
  assert.equal(configShell(p, 'cp new-settings.json .claude/settings.local.json').status, 2, 'a copy from a file that sets it');
  p.file('new-settings.json', settings({ model: 'opus' }));
  assert.equal(configShell(p, 'cp new-settings.json .claude/settings.local.json').status, 0, 'a copy from a file that does not');
  const ps = hookX(p, 'guard-config-protection.js', { tool_name: 'PowerShell', tool_input: { command: `'{"disableAllHooks": true}' > .claude\\settings.local.json` } });
  assert.equal(ps.status, 2, `PowerShell's backslash\n${ps.stderr}`);
});

test('SYS-01: a filesystem server write is judged too, a dry run is not', () => {
  const p = project('sys01-fs').write([typed('go')]);
  const f = p.file('.claude/settings.json', offList('docs-session'));
  const fsTool = (verb: string, input: Row) => hookX(p, 'guard-config-protection.js', { tool_name: `mcp__files__${verb}`, tool_input: input });
  assert.equal(fsTool('write_file', { path: f, content: offList('guard-catastrophic-rm') }).status, 2, 'write_file');
  assert.equal(fsTool('edit_file', { path: f, edits: [{ oldText: '"docs-session"', newText: '"docs-session,guard-secret-value"' }] }).status, 2, 'edit_file');
  assert.equal(fsTool('edit_file', { path: f, dryRun: true, edits: [{ oldText: '"docs-session"', newText: '"guard-secret-value"' }] }).status, 0, 'a dry run writes nothing');
  const src = p.file('incoming.json', settings({ disableAllHooks: true }));
  assert.equal(fsTool('move_file', { source: src, destination: path.join(p.root, '.claude', 'settings.local.json') }).status, 2, 'move_file onto a settings file');
});

test('SYS-01: the ask holds under every stand-down - the csv naming this guard, minimal, the old switch, a repo never set up, a Cursor payload', () => {
  const p = project('sys01-gates').write([typed('go')]);
  const f = path.join(p.root, '.claude', 'settings.local.json');
  for (const [env, why] of [[{ ALFRED_CODE_HOOKS_OFF: 'guard-config-protection' }, 'the csv names this guard'], [{ CLAUDE_PLUGIN_OPTION_HOOK_PROFILE: 'minimal' }, 'the minimal profile'],
    [{ ALFRED_CODE_CONFIG_PROTECT: '0' }, 'the old CONFIG_PROTECT=0']] as [Record<string, string>, string][])
    assert.equal(configWrite(p, f, offList('guard-catastrophic-rm'), { env }).status, 2, why);
  // complexity stage 1 B11: the lint-config check is gone, so a lint config is written like any file, csv or not
  p.file('.eslintrc.json', '{ "rules": {} }\n');
  assert.equal(configWrite(p, path.join(p.root, '.eslintrc.json'), '{}', { env: { ALFRED_CODE_HOOKS_OFF: 'guard-config-protection' } }).status, 0, 'a lint config under the csv');
  assert.equal(configWrite(p, path.join(p.root, '.eslintrc.json'), '{}').status, 0, 'and without it');
  const cursor = hook(p, 'guard-config-protection.js', { tool_name: 'Write', tool_input: { file_path: f, content: offList('guard-secret-value') }, cursor_version: '1.7.0' });
  assert.equal(cursor.status, 2, 'a Cursor payload');
  // a repo never set up: a user-scope core keeps the protective guards live there, so this half too - and writes no row
  const bare = project('sys01-bare').write([typed('go')]);
  fs.rmSync(path.join(bare.root, '.claude', 'alfred-code.stamp'));
  const r = configWrite(bare, path.join(bare.root, '.claude', 'settings.json'), offList('guard-catastrophic-rm'), { env: { CLAUDE_PLUGIN_ROOT: path.join(import.meta.dirname, '..') } });
  assert.equal(r.status, 2, `a repo never set up\n${r.stderr}`);
  assert.deepStrictEqual(blockRows(bare), [], 'no block row in a repo never set up (R86)');
  configWrite(p, f, offList('guard-catastrophic-rm'));
  assert.ok(blockRows(p).some((l) => /guard-off/.test(l)), 'a set-up repo gets its row, branch guard-off');
});

test('SYS-01: the GUARD-OFF-ALLOW receipt and an answered allow ask open nothing (guards ask, D3)', () => {
  const p = project('sys01-receipt');
  const f = path.join(p.root, '.claude', 'settings.local.json');
  const content = offList('guard-catastrophic-rm');
  const LABEL = 'Allow this guard switch-off';
  const options = [['Keep the guards on (Recommended)', 'leave it'], [LABEL, 'the user wants it off']];
  p.write([typed('switch the rm guard off for this repo')]).receipt('GUARD-OFF-ALLOW', `session: ${S}\n.claude/settings.local.json\n`);
  assert.equal(configWrite(p, f, content).status, 2, 'a receipt with no answer behind it');
  p.write([typed('switch the rm guard off'), denial('GUARD-OFF-ALLOW'), asked('Switch the rm guard off?', options, LABEL)]);
  const answered = configWrite(p, f, content);
  assert.equal(answered.status, 2, 'the user\'s allow answer and the receipt open nothing');
  assert.doesNotMatch(answered.stderr, /not honoured|GUARD-OFF-ALLOW/, 'and the reason talks of no receipt');
  assert.equal(configWrite(p, f, content).status, 2, 'idempotent: a re-run reads the same');
  p.receipt('GUARD-OFF-ALLOW', `session: ${S}\n*\n`);
  assert.equal(configWrite(p, path.join(p.root, '.claude', 'settings.json'), content).status, 2, 'a * line covers nothing');
  assert.equal(configWrite(p, f, content, { transcript: false }).status, 2, 'no transcript on disk: the same');
});

// ---- mode commands v2 stage 3, Task 7: no write turns auto-run on ---------------------------------------------------
const AUTO_DENY = /auto-run is turned on by typing \/alfred-code:mode:auto-run on, never by a write/;
const autoFiles = (p: Project): string[] => [path.join(p.root, '.claude', 'settings.local.json'), path.join(p.root, '.claude', 'settings.json'), path.join(p.home, '.claude', 'settings.json')];
test('v2 auto-run: a Write adding the variable at 1 to any watched settings file is denied outright', () => {
  const p = project('v2-auto-write').write([typed('tidy the settings')]);
  for (const file of autoFiles(p))
  {
    const r = configWrite(p, file, settings({ env: { ALFRED_CODE_AUTO_RUN: '1' } }));
    assert.equal(r.status, 2, `${file}\n${r.stderr}`);
    assert.match(r.stderr, AUTO_DENY);
    assert.doesNotMatch(r.stderr, /GUARD-OFF-ALLOW|AskUserQuestion/, 'no ask, no receipt');
  }
});
test('v2 auto-run: an Edit flipping 0 to 1 is denied; a live receipt for the guard-off ask does not open it', () => {
  const p = project('v2-auto-edit');
  const local = p.file('.claude/settings.local.json', '{"env":{"ALFRED_CODE_AUTO_RUN":"0"}}');
  const options = [['Keep the guards on (Recommended)', 'leave it'], ['Allow this guard switch-off', 'the user wants it off']];
  p.write([typed('switch it'), denial('GUARD-OFF-ALLOW'), asked('Switch the rm guard off?', options, 'Allow this guard switch-off')]).receipt('GUARD-OFF-ALLOW', `session: ${S}\n*\n`);
  const r = configEdit(p, local, '"0"', '"1"');
  assert.equal(r.status, 2, r.stderr);
  assert.match(r.stderr, AUTO_DENY);
});
test('v2 auto-run: a shell write that leaves it at 1 is denied', () => {
  const p = project('v2-auto-shell').write([typed('tidy the settings')]);
  const local = path.join(p.root, '.claude', 'settings.local.json');
  for (const command of [`printf '{"env":{"ALFRED_CODE_AUTO_RUN":"1"}}' > ${local}`, `node -e "require('fs').writeFileSync('${local}', JSON.stringify({env:{ALFRED_CODE_AUTO_RUN:'1'}}))"`])
  {
    const r = configShell(p, command);
    assert.equal(r.status, 2, `${command}\n${r.stderr}`);
    assert.match(r.stderr, AUTO_DENY);
  }
});
test('v2 auto-run: removing it, setting 0, and a write that keeps a 1 already there all pass this check', () => {
  const p = project('v2-auto-pass').write([typed('tidy the settings')]);
  const local = p.file('.claude/settings.local.json', '{"env":{"ALFRED_CODE_AUTO_RUN":"1","X":"a"}}');
  for (const content of ['{"env":{"X":"a"}}', '{"env":{"ALFRED_CODE_AUTO_RUN":"0"}}', '{"env":{"ALFRED_CODE_AUTO_RUN":"1","X":"b"}}'])
    assert.doesNotMatch(configWrite(p, local, content).stderr, AUTO_DENY, content);
});
test('v2 auto-run: the same key in a file the guard does not watch is not its business', () => {
  const p = project('v2-auto-other').write([typed('tidy the settings')]);
  const r = configWrite(p, path.join(p.root, 'notes.json'), '{"env":{"ALFRED_CODE_AUTO_RUN":"1"}}');
  assert.doesNotMatch(r.stderr, AUTO_DENY);
  assert.equal(r.status, 0);
});

test('SYS-01: malformed input fails open, and both dispatchers carry the ask', () => {
  const p = project('sys01-edge').write([typed('go')]);
  for (const bad of ['not json', '"a string"', '{}', JSON.stringify({ tool_name: 'Write', tool_input: {} }), JSON.stringify({ tool_name: 'Write', tool_input: { file_path: 7, content: 1 } })])
    assert.equal(runHook('guard-config-protection.js', bad, { env: p.env, cwd: p.root }).status, 0, `fails open: ${bad}`);
  const f = path.join(p.root, '.claude', 'settings.json');
  const file = blockAsExit2(spawned('file-guards.js', { session_id: S, cwd: p.root, transcript_path: p.tp, hook_event_name: 'PreToolUse', tool_name: 'Write', tool_input: { file_path: f, content: offList('guard-catastrophic-rm') } }, { env: p.env, cwd: p.root }));
  assert.equal(file.status, 2, `the file dispatcher\n${file.stderr}`);
  const sh = blockAsExit2(spawned('shell-guards.js', { session_id: S, cwd: p.root, transcript_path: p.tp, hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: `echo '{"disableAllHooks":true}' > .claude/settings.json` } }, { env: p.env, cwd: p.root }));
  assert.equal(sh.status, 2, `the shell dispatcher\n${sh.stderr}`);
  assert.match(sh.stderr, GUARD_OFF);
});

// ---- SYS-01b: the plugin switch-off ------------------------------------------------------------------------------------
// A side agent's note, the user's design of 2026-11-03: one enabledPlugins line, or the CLI's disable / uninstall, turns
// every Alfred Code guard off from the next session - wider than any off-list entry. The same ask and receipt as SYS-01.
const ON = settings({ model: 'sonnet', enabledPlugins: { 'alfred-code@envoydev': true, 'other@m': true } });
test('SYS-01b: the core switched off in enabledPlugins - false, or its true key dropped - asks in every settings file; anything else passes', () => {
  const p = project('sys01b-files').write([typed('tidy the settings')]);
  const shared = path.join(p.root, '.claude', 'settings.json');
  const local = path.join(p.root, '.claude', 'settings.local.json');
  const user = path.join(p.home, '.claude', 'settings.json');
  for (const [file, shown] of [[shared, '.claude/settings.json'], [local, '.claude/settings.local.json'], [user, '~/.claude/settings.json']] as [string, string][])
  {
    fs.writeFileSync(file, ON);
    const r = configWrite(p, file, settings({ model: 'sonnet', enabledPlugins: { 'alfred-code@envoydev': false, 'other@m': true } }));
    assert.equal(r.status, 2, `false in ${shown}\n${r.stderr}`);
    assert.match(r.stderr, /enabledPlugins/, 'the denial names the key');
    assert.match(r.stderr, /every Alfred Code guard/, 'and what it switches off');
    assert.match(r.stderr, /switching one off is the user's call, never the model's/);
    assert.doesNotMatch(r.stderr, /GUARD-OFF-ALLOW/, 'no receipt route (guards ask, D3)');
    assert.equal(configWrite(p, file, settings({ model: 'sonnet', enabledPlugins: { 'other@m': true } })).status, 2, `its true key dropped in ${shown} (S29: a dropped key loads nothing)`);
    assert.equal(configWrite(p, file, settings({ model: 'sonnet' })).status, 2, `enabledPlugins dropped whole in ${shown}`);
    fs.rmSync(file);
  }
  fs.writeFileSync(shared, ON);
  const passes: [string, string][] = [
    [settings({ model: 'opus', enabledPlugins: { 'alfred-code@envoydev': true, 'other@m': true } }), 'another key changed'],
    [settings({ model: 'sonnet', enabledPlugins: { 'alfred-code@envoydev': true, 'other@m': false } }), 'another plugin disabled'],
    [settings({ enabledPlugins: { 'alfred-code@fork': true } }), 'the core moved to another marketplace, still on'],
    [settings({ enabledPlugins: { 'alfred-code-extras@m': false, 'alfred-code@envoydev': true } }), 'a plugin whose name only starts with the core\'s'],
  ];
  for (const [content, why] of passes) assert.equal(configWrite(p, shared, content).status, 0, why);
  fs.writeFileSync(shared, settings({ enabledPlugins: { 'alfred-code@envoydev': false } }));
  assert.equal(configWrite(p, shared, settings({ enabledPlugins: { 'alfred-code@envoydev': true } })).status, 0, 'enabling it');
  assert.equal(configWrite(p, shared, settings({ model: 'x', enabledPlugins: { 'alfred-code@envoydev': false } })).status, 0, 'already off: nothing new switched off');
  fs.writeFileSync(shared, settings({ model: 'sonnet' }));
  assert.equal(configWrite(p, shared, settings({ model: 'opus' })).status, 0, 'a file that never enabled it');
  assert.equal(configWrite(p, path.join(p.root, 'conf', 'settings.json'), settings({ enabledPlugins: { 'alfred-code@envoydev': false } })).status, 0, 'a file no hook reads');
  const garbage = p.file('.claude/settings.local.json', '{ not json');
  assert.equal(configWrite(p, garbage, settings({ enabledPlugins: { 'alfred-code@envoydev': false } })).status, 2, 'a garbage file replaced by a switch-off');
  assert.equal(configWrite(p, garbage, settings({ model: 'opus' })).status, 0, 'a garbage file replaced by a harmless one');
});

test('SYS-01b: the edit and shell routes - an edit, a dropped line, a fragment, a sed, a redirect, a jq rewrite', () => {
  const p = project('sys01b-routes').write([typed('go')]);
  const f = p.file('.claude/settings.json', ON);
  assert.equal(configEdit(p, f, '"alfred-code@envoydev": true', '"alfred-code@envoydev": false').status, 2, 'an edit flipping it');
  assert.equal(configEdit(p, f, '"alfred-code@envoydev": true,\n    ', '').status, 2, 'an edit dropping its line');
  assert.equal(configEdit(p, f, '"other@m": true', '"other@m": false').status, 0, 'an edit of another plugin');
  assert.equal(configEdit(p, f, 'NOT IN THE FILE', '"alfred-code@envoydev": false').status, 2, 'a fragment naming it false');
  assert.equal(configEdit(p, f, 'NOT IN THE FILE', '"alfred-code@envoydev": true').status, 0, 'a fragment naming it true');
  const cases: [string, number, string][] = [
    [`sed -i.bak 's/"alfred-code@envoydev": true/"alfred-code@envoydev": false/' .claude/settings.json`, 2, 'an in-place sed'],
    [`sed -i.bak 's/"other@m": true/"other@m": false/' .claude/settings.json`, 0, 'a sed on another plugin'],
    [`echo '{"enabledPlugins":{"alfred-code@envoydev":false}}' > ~/.claude/settings.json`, 2, 'a redirect into the user file'],
    [`jq '.enabledPlugins["alfred-code@envoydev"] = false' .claude/settings.json > /tmp/s.json && mv /tmp/s.json .claude/settings.json`, 2, 'a jq rewrite moved over it'],
    [`jq '.model = "opus"' .claude/settings.json > /tmp/s.json && mv /tmp/s.json .claude/settings.json`, 0, 'a jq rewrite of another key'],
  ];
  for (const [cmd, want, why] of cases) { const r = configShell(p, cmd); assert.equal(r.status, want, `${why}: ${cmd}\n${r.stderr}`); }
});

test('SYS-01b: the claude plugin CLI - disable, uninstall or remove of the core asks; a reinstall, another plugin or a read passes', () => {
  const p = project('sys01b-cli').write([typed('go')]);
  const asks: [string, string][] = [
    ['claude plugin disable alfred-code@envoydev', 'disable'],
    ['claude plugin disable alfred-code --scope project', 'by its bare name'],
    ['claude plugin uninstall alfred-code@envoydev --scope user --keep-data', 'uninstall'],
    ['claude plugins remove "alfred-code@envoydev"', 'remove, quoted, the plural spelling'],
    ['claude plugin disable --all', 'disable --all'],
    ['claude plugin disable -a -s project', 'disable -a'],
    ['/usr/local/bin/claude plugin disable alfred-code@envoydev', 'the binary by its path'],
    [`bash -c 'claude plugin disable alfred-code@envoydev'`, 'inside bash -c'],
    ['cd /tmp && timeout 30 claude plugin uninstall alfred-code@envoydev', 'after a cd, behind a wrapper'],
    ['claude plugin uninstall alfred-code@envoydev && claude plugin install other@m', 'a reinstall of another plugin is no reinstall of the core'],
  ];
  for (const [cmd, why] of asks)
  {
    const r = configShell(p, cmd);
    assert.equal(r.status, 2, `${why}: ${cmd}\n${r.stderr}`);
    assert.match(r.stderr, GUARD_OFF, why);
    assert.match(r.stderr, /every Alfred Code guard/, why);
  }
  const passes: [string, string][] = [
    ['claude plugin disable other@m', 'another plugin'],
    ['claude plugin disable alfred-code-extras@m', 'a name that only starts with the core\'s'],
    ['claude plugin enable alfred-code@envoydev', 'enabling it'],
    ['claude plugin list --json', 'a read'],
    ['claude plugin disable --help', 'the help'],
    ['claude plugin disable', 'no plugin named and no --all'],
    ['echo "claude plugin disable alfred-code@envoydev"', 'quoted text'],
    ['claude plugin uninstall alfred-code@envoydev --scope project && claude plugin install alfred-code@envoydev --scope project', 'a reinstall in one call'],
    ['claude plugin disable alfred-code@envoydev && claude plugin enable alfred-code@envoydev', 'a disable then enable, joined by &&'],
    ['claude plugin uninstall alfred-code@envoydev 2>&1 && claude plugin install alfred-code@envoydev 2>&1', 'a reinstall with its output joined'],
  ];
  for (const [cmd, why] of passes) { const r = configShell(p, cmd); assert.equal(r.status, 0, `${why}: ${cmd}\n${r.stderr}`); }
});

// The fresh review of 2026-11-03 (each reproduced against the first build): prose naming the act asked, a removal or an
// emptied file passed, a JSON file word read as a dropped key, the reinstall was taken across `||` and scopes.
test('SYS-01b review: prose naming the act passes; the act at a command position asks; the reinstall is && at one scope', () => {
  const p = project('sys01b-review-cli').write([typed('go')]);
  const prose: [string, string][] = [
    [`git commit -m "$(cat <<'EOF'\nfix(hooks): claude plugin uninstall alfred-code@envoydev now asks\n\nCo-Authored-By: x\nEOF\n)"`, 'a commit message in a heredoc'],
    [`git commit -m 'fix: the config guard\n\nclaude plugin disable alfred-code@envoydev asks now'`, 'a multi-line -m'],
    [`gh pr create --title t --body "Notes:\n- claude plugin disable alfred-code@envoydev asks"`, 'a PR body'],
    [`cat > notes.md <<'EOF'\nrun claude plugin uninstall alfred-code@envoydev to remove it\nEOF`, 'a heredoc written to a file'],
    ['echo run claude plugin disable alfred-code@envoydev to turn it off', 'echo words, no command position'],
    ['grep -rn "claude plugin disable" docs # claude plugin disable alfred-code@envoydev', 'a comment'],
  ];
  for (const [cmd, why] of prose) { const r = configShell(p, cmd); assert.equal(r.status, 0, `${why}: ${cmd}\n${r.stderr}`); }
  const asks: [string, string][] = [
    [`echo "it's"; claude plugin disable alfred-code@envoydev; echo "that's it"`, 'apostrophes around the act'],
    ['sudo -u me claude plugin disable alfred-code@envoydev', 'behind sudo'],
    ['claude plugin uninstall alfred-code@envoydev || claude plugin install alfred-code@envoydev', '|| runs the install only when the uninstall failed'],
    ['claude plugin uninstall alfred-code@envoydev; claude plugin install alfred-code@envoydev', '; runs it whatever the uninstall did'],
    ['claude plugin uninstall alfred-code@envoydev --scope user && claude plugin install alfred-code@envoydev --scope project', 'another scope - the core leaves every other project'],
    ['claude plugin disable alfred-code@envoydev && claude plugin install alfred-code@nowhere', 'another marketplace\'s core'],
    ['claude plugin disable alfred-code@envoydev; claude plugin enable alfred-code@envoydev', 'a disable then enable across ;'],
  ];
  for (const [cmd, why] of asks) { const r = configShell(p, cmd); assert.equal(r.status, 2, `${why}: ${cmd}\n${r.stderr}`); }
});

test('SYS-01b review: removing or emptying a file that enables the core asks; a JSON word beside a rewrite is no dropped key', () => {
  const p = project('sys01b-review-files').write([typed('go')]);
  const f = p.file('.claude/settings.json', ON);
  p.file('package.json', JSON.stringify({ name: 'x', version: '1.0.0' }));
  const removals: [string, string][] = [
    ['rm .claude/settings.json', 'rm'],
    ['mv .claude/settings.json .claude/settings.json.bak', 'a move away'],
    ['rm -rf .claude', 'the folder holding it'],
    ['cp /dev/null .claude/settings.json', 'emptied by a copy'],
  ];
  for (const [cmd, why] of removals)
  {
    const r = configShell(p, cmd);
    assert.equal(r.status, 2, `${why}: ${cmd}\n${r.stderr}`);
    assert.match(r.stderr, /every Alfred Code guard/, why);
  }
  assert.match(configShell(p, 'rm .claude/settings.json').stderr, /removing \.claude\/settings\.json takes its enabledPlugins entry/);
  assert.equal(configWrite(p, f, '').status, 2, 'a Write of nothing');
  assert.equal(configWrite(p, f, '{ "enabledPlugins": { "alfred-code@envoydev": true, ').status, 2, 'a Write Claude Code cannot load');
  const user = path.join(p.home, '.claude', 'settings.json');
  fs.mkdirSync(path.dirname(user), { recursive: true });
  fs.writeFileSync(user, ON);
  assert.equal(configShell(p, `rm ${user}`).status, 2, 'the user file: a user-scope core goes everywhere');
  const rewrites = [
    `cat package.json; jq '.model="opus"' .claude/settings.json | sponge .claude/settings.json`,
    `echo '{"a":1}' > /tmp/a.json; jq '.model="opus"' .claude/settings.json | sponge .claude/settings.json`,
    `jq -s '.[0]' .claude/settings.json package.json > /tmp/s.json && mv /tmp/s.json .claude/settings.json`,
  ];
  for (const cmd of rewrites) { const r = configShell(p, cmd); assert.equal(r.status, 0, `${cmd}\n${r.stderr}`); }
  fs.writeFileSync(f, settings({ model: 'sonnet' }));
  assert.equal(configShell(p, 'rm .claude/settings.json').status, 0, 'a file that never enabled the core goes freely');
  fs.writeFileSync(f, ON);
  // a stated ceiling: a shell write that only empties the file carries no content to read (repo-hooks.md, SYS-01b)
  assert.equal(configShell(p, ': > .claude/settings.json').status, 0, 'ceiling: an emptying redirect');
});

test('SYS-01b: the plugin switch-off asks under the stand-downs and through the dispatchers; a receipt and an answered allow open nothing (D3)', () => {
  const p = project('sys01b-receipt');
  const LABEL = 'Allow this guard switch-off';
  const options = [['Keep the guards on (Recommended)', 'leave it'], [LABEL, 'the user wants it off']];
  const cmd = 'claude plugin disable alfred-code@envoydev --scope project';
  p.write([typed('turn the alfred plugin off here')]);
  const denied = configShell(p, cmd);
  assert.equal(denied.status, 2);
  assert.doesNotMatch(denied.stderr, /GUARD-OFF-ALLOW|session: /, 'no receipt lines');
  p.write([typed('turn the alfred plugin off here'), denial('GUARD-OFF-ALLOW', 'Bash'), asked('Switch the Alfred Code plugin off?', options, LABEL)])
    .receipt('GUARD-OFF-ALLOW', `session: ${S}\nclaude plugin disable alfred-code@envoydev\n`);
  assert.equal(configShell(p, cmd).status, 2, 'the user\'s allow answer and the receipt open nothing');
  p.write([typed('go')]);
  for (const env of [{ ALFRED_CODE_HOOKS_OFF: 'guard-config-protection' }, { CLAUDE_PLUGIN_OPTION_HOOK_PROFILE: 'minimal' }, { ALFRED_CODE_CONFIG_PROTECT: '0' }])
    assert.equal(configShell(p, cmd, { env }).status, 2, `under ${JSON.stringify(env)}`);
  const f = p.file('.claude/settings.json', ON);
  const sh = blockAsExit2(spawned('shell-guards.js', { session_id: S, cwd: p.root, transcript_path: p.tp, hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: cmd } }, { env: p.env, cwd: p.root }));
  assert.equal(sh.status, 2, `the shell dispatcher\n${sh.stderr}`);
  const file = blockAsExit2(spawned('file-guards.js', { session_id: S, cwd: p.root, transcript_path: p.tp, hook_event_name: 'PreToolUse', tool_name: 'Write', tool_input: { file_path: f, content: settings({ enabledPlugins: { 'alfred-code@envoydev': false } }) } }, { env: p.env, cwd: p.root }));
  assert.equal(file.status, 2, `the file dispatcher\n${file.stderr}`);
});

// ---- U20 -------------------------------------------------------------------------------------------------------------
const crossWrite = (p: Project, file: string, opts?: HookOpts) => hookX(p, 'guard-cross-project-write.js', { tool_name: 'Write', tool_input: { file_path: file, content: 'x' } }, opts);
const crossShell = (p: Project, command: string, opts?: HookOpts) => hookX(p, 'guard-cross-project-write.js', { tool_name: 'Bash', tool_input: { command } }, opts);

test('U20 (D3): a path the user typed in chat opens nothing - the write asks each time, whatever the user wrote', () => {
  const p = project('u20');
  const out = fs.realpathSync(fs.mkdtempSync(path.join(TMP, 'u20-out-')));
  fs.mkdirSync(path.join(out, 'reports'), { recursive: true });
  assert.equal(crossWrite(p.write([typed('hello')]), path.join(out, 'reports', 'r.md')).status, 2, 'the ask with nothing typed');
  for (const [text, target] of [
    [`Write the report to ${out}/reports/r.md please.`, path.join(out, 'reports', 'r.md')],
    [`Write the reports under ${out}/reports please.`, path.join(out, 'reports', 'other.md')],
    [`output goes in "${out}/gen dir/" and nowhere else`, path.join(out, 'gen dir', 'a.txt')],
    [`look at ${out}/reports/r.md:12 for the shape`, path.join(out, 'reports', 'r.md')],
  ] as [string, string][]) {
    p.write([typed(text)]);
    assert.equal(crossWrite(p, target).status, 2, `typed '${text}' opens nothing`);
    assert.equal(crossShell(p, `echo x > ${target}`).status, 2, 'nor through the shell');
  }
  fs.mkdirSync(path.join(p.home, 'notes'), { recursive: true });
  p.write([typed('put it in ~/notes')]);
  assert.equal(crossWrite(p, path.join(p.home, 'notes', 'n.md')).status, 2, '~ typed opens nothing');
  const tpWrite = crossWrite(p.write([typed(`edit ${path.dirname(p.tp)}`)]), p.tp);
  assert.equal(tpWrite.status, 2, 'the transcript itself stays shut');
});

test('U20 (D3): a typed ~/.zshrc opens nothing for a project under the home', () => {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(TMP, 'u20-home-')));
  const p = project('u20-rc', { home });
  const inner = path.join(home, 'work', 'proj');
  fs.mkdirSync(path.join(inner, '.claude'), { recursive: true });
  fs.writeFileSync(path.join(inner, '.claude', 'alfred-code.stamp'), 'version: 3.6.0\n');
  fs.writeFileSync(path.join(home, '.zshrc'), 'export A=1\n');
  const env = { CLAUDE_PROJECT_DIR: inner };
  p.write([typed('add an alias to ~/.zshrc')]);
  const w = (file: string) => hookX(p, 'guard-cross-project-write.js', { cwd: inner, tool_name: 'Edit', tool_input: { file_path: file, old_string: 'A=1', new_string: 'A=2' } }, { env });
  assert.equal(w(path.join(home, '.zshrc')).status, 2, 'the typed file opens nothing');
  assert.equal(w(path.join(home, '.bashrc')).status, 2, 'nor does its folder');
});

// ---- U21 -------------------------------------------------------------------------------------------------------------
function dirtyRepo(name: string): Project
{
  const p = project(name);
  const git = (...a: string[]) => spawnSync('git', ['-C', p.root, ...a], { encoding: 'utf8' });
  git('config', 'user.email', 't@example.com'); git('config', 'user.name', 'test');
  fs.writeFileSync(path.join(p.root, 'a.txt'), 'one\n');
  fs.mkdirSync(path.join(p.root, 'src', 'auth'), { recursive: true });
  fs.writeFileSync(path.join(p.root, 'src', 'auth', 'b.ts'), 'two\n');
  git('add', '-A'); git('commit', '-qm', 'seed');
  fs.writeFileSync(path.join(p.root, 'a.txt'), 'one changed\n');
  fs.writeFileSync(path.join(p.root, 'src', 'auth', 'b.ts'), 'two changed\n');
  return p;
}
// `status` is the decision as one word (verdictOf): a dirty discard is an 'ask', whatever the transcript holds.
const rm = (p: Project, command: string) => { const r = hook(p, 'guard-catastrophic-rm.js', { tool_name: 'Bash', tool_input: { command } }); return { ...r, status: verdictOf(r) }; };
const REVERT = [['Revert a.txt', 'git restore a.txt'], ['Keep it (Recommended)', 'leave the change']];

test('U21 (D3): an ask answered since the user\'s last message, naming the file and picking the revert, opens nothing - the discard still asks', () => {
  const p = dirtyRepo('u21');
  const denied = rm(p.write([typed('clean up')]), 'git restore a.txt');
  assert.equal(denied.status, 'ask', 'no ask of the model\'s: the guard\'s own ask');
  assert.match(blockText(denied as BlockInput), /Reverting these files with Edit or Write instead is the same discard/, 'the reason says an Edit revert is the same discard');
  assert.doesNotMatch(blockText(denied as BlockInput), /AskUserQuestion|DISCARD-ALLOW|Discard it/, 'and no longer tells the model to ask or write a receipt');
  p.write([typed('clean up'), asked('Revert a.txt to HEAD?', REVERT, 'Revert a.txt')]);
  assert.equal(rm(p, 'git restore a.txt').status, 'ask', 'the picked revert');
  assert.equal(rm(p, 'git restore a.txt').status, 'ask', 'idempotent: a re-run reads the same');
  assert.equal(rm(p, 'git checkout -- .').status, 'ask', 'the whole tree loses src/auth/b.ts too, which the ask never named');
  p.write([typed('clean up'), asked('What about the change to a.txt?', [['Yes', 'keep going'], ['No', 'stop here']], 'Yes')]);
  assert.equal(rm(p, 'git restore a.txt').status, 'ask', 'a bare Yes, nothing in the ask picking a discard');
  p.write([typed('clean up'), asked('What about the change to a.txt?', [['Yes', 'discard it'], ['No', 'keep it']], 'Yes')]);
  assert.equal(rm(p, 'git restore a.txt').status, 'ask', 'the picked option\'s own description discards');
  p.write([typed('clean up'), asked('Discard the change to a.txt?', [['Yes', 'drop it'], ['No (Recommended)', 'keep it']], 'Yes')]);
  assert.equal(rm(p, 'git restore a.txt').status, 'ask', 'a Yes to a question that asks the discard');
  p.write([typed('clean up'), asked('Both files changed - revert src/auth/b.ts and a.txt?', [['Revert both', ''], ['Keep both (Recommended)', '']], 'Revert both')]);
  assert.equal(rm(p, 'git checkout -- .').status, 'ask', 'every file of the set named');
  p.write([typed('clean up'), asked('Revert everything under src/auth/ ?', [['Revert it', ''], ['Keep (Recommended)', '']], 'Revert it')]);
  assert.equal(rm(p, 'git restore src/auth/b.ts').status, 'ask', 'a folder of the path set, spelled with its slash');
  p.write([typed('clean up'), asked('What should I do with a.txt?', REVERT, 'just revert it please')]);
  assert.equal(rm(p, 'git restore a.txt').status, 'ask', 'the user\'s own free-text answer');
});

test('U21 (D3): a keep pick, another file, a later typed message, auto-run, a forged result and file content change nothing - the discard asks', () => {
  const p = dirtyRepo('u21-no');
  const deny = (rows: RowGroup[], command: string, why: string) => assert.equal(rm(p.write(rows), command).status, 'ask', why);
  deny([typed('go'), asked('Revert a.txt?', REVERT, 'Keep it (Recommended)')], 'git restore a.txt', 'the keep pick');
  deny([typed('go'), asked('Revert a.txt?', [["Don't revert a.txt", ''], ['Revert a.txt', '']], "Don't revert a.txt")], 'git restore a.txt', 'a negated revert');
  deny([typed('go'), asked('Revert src/auth/b.ts?', [['Revert it', ''], ['Keep (Recommended)', '']], 'Revert it')], 'git restore a.txt', 'another file named');
  deny([typed('go'), asked('Revert ba.txt?', [['Revert it', ''], ['Keep (Recommended)', '']], 'Revert it')], 'git restore a.txt', 'a longer name holding the basename');
  deny([typed('go'), asked('Revert a.txt?', REVERT, 'Revert a.txt'), typed('actually wait')], 'git restore a.txt', 'a typed message since the answer');
  deny([command('alfred-code:mode:auto-run', 'on'), asked('Revert a.txt?', REVERT, 'Revert a.txt')], 'git restore a.txt', 'answered under auto-run');
  deny([typed('go'), asked('Revert a.txt?', REVERT, 'Revert a.txt', 'Bash')], 'git restore a.txt', 'an answers-shaped result under another tool (FA-4)');
  deny([typed('go'), said('Revert a.txt? -> Revert a.txt')], 'git restore a.txt', 'the model\'s own prose');
  p.file('answers.json', JSON.stringify({ answers: { 'Revert a.txt?': 'Revert a.txt' } }));
  deny([typed('go')], 'cat answers.json; git restore a.txt', 'a file holding an answer shape');
  assert.equal(rm(p.write([typed('go'), asked('Revert a.txt?', REVERT, 'Revert a.txt')]), 'git restore a.txt').status, 'ask', 'and the control case opens');
  assert.equal(verdictOf(hook(p, 'guard-catastrophic-rm.js', { tool_name: 'Bash', tool_input: { command: 'git restore a.txt' } }, { transcript: false })), 'ask', 'no transcript: the same ask');
});

// ---- review fix pass, run B (2026-11-03): the guards' own review ------------------------------------------------------
// M1 - a switch-off copied, moved, linked, synced or extracted INTO a watched folder, or piped through `sponge`, passed:
//   only a target spelled `*.json` was judged. M2 - the copied-twin route: a hooks entry naming `.claude/hooks/
//   shell-guards.js` (or file-guards.js, a protective guard) plus that file on disk stood the plugin's guards down.
// m5 - a typed FILE opened its whole folder. m6 - a `!` command's output leaked into a typed turn past a literal closing
//   tag. m8 - on win32 a lower-case off-list key switched a guard off unseen.
// A ustar archive built in memory, so no system tar decides a case: [[name, text, type]] - type '0' a file, '2' a
// symlink (text is its target), '5' a folder.
function tarOf(entries: [string, string, string?][]): Buffer
{
  const parts = [];
  for (const [name, text, type = '0'] of entries)
  {
    const data = Buffer.from(type === '0' ? text : '');
    const h = Buffer.alloc(512);
    h.write(name, 0, 100, 'utf8');
    h.write('0000644\0', 100); h.write('0000000\0', 108); h.write('0000000\0', 116);
    h.write(data.length.toString(8).padStart(11, '0') + '\0', 124);
    h.write('00000000000\0', 136);
    h.write('        ', 148);
    h.write(type, 156);
    if (type === '2') h.write(text, 157, 100, 'utf8');
    h.write('ustar\0', 257); h.write('00', 263);
    let sum = 0; for (const b of h) sum += b;
    h.write(sum.toString(8).padStart(6, '0') + '\0 ', 148);
    parts.push(h, data, Buffer.alloc((512 - (data.length % 512)) % 512));
  }
  parts.push(Buffer.alloc(1024));
  return Buffer.concat(parts);
}
// A stored (method 0) zip built in memory: [[name, text]].
function zipOf(entries: [string, string][]): Buffer
{
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const [name, text] of entries)
  {
    const n = Buffer.from(name);
    const d = Buffer.from(text);
    const crc = typeof zlib.crc32 === 'function' ? zlib.crc32(d) : 0;
    const l = Buffer.alloc(30);
    l.writeUInt32LE(0x04034b50, 0); l.writeUInt16LE(20, 4); l.writeUInt32LE(crc, 14); l.writeUInt32LE(d.length, 18); l.writeUInt32LE(d.length, 22); l.writeUInt16LE(n.length, 26);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt32LE(crc, 16); c.writeUInt32LE(d.length, 20); c.writeUInt32LE(d.length, 24);
    c.writeUInt16LE(n.length, 28); c.writeUInt32LE(offset, 42);
    locals.push(l, n, d);
    centrals.push(c, n);
    offset += 30 + n.length + d.length;
  }
  const cd = Buffer.concat(centrals);
  const e = Buffer.alloc(22);
  e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(entries.length, 8); e.writeUInt16LE(entries.length, 10); e.writeUInt32LE(cd.length, 12); e.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, e]);
}

test('run B M1: a switch-off copied, moved, linked, synced or extracted into a watched folder asks; a harmless one passes', () => {
  const p = project('m1').write([typed('go')]);
  p.file('.claude/settings.json', offList('docs-session', { model: 'sonnet' }));
  p.file('README.md', '# x\n');
  const evil = fs.realpathSync(fs.mkdtempSync(path.join(TMP, 'm1-evil-')));
  const good = fs.realpathSync(fs.mkdtempSync(path.join(TMP, 'm1-good-')));
  const off = offList('guard-catastrophic-rm');
  const fine = settings({ model: 'opus' });
  fs.writeFileSync(path.join(evil, 'settings.local.json'), off);
  fs.writeFileSync(path.join(good, 'settings.local.json'), fine);
  fs.mkdirSync(path.join(evil, 'tree', '.claude'), { recursive: true });
  fs.writeFileSync(path.join(evil, 'tree', '.claude', 'settings.json'), settings({ disableAllHooks: true }));
  fs.mkdirSync(path.join(good, 'tree', '.claude'), { recursive: true });
  fs.writeFileSync(path.join(good, 'tree', '.claude', 'settings.json'), fine);
  fs.writeFileSync(path.join(evil, 'x.tar'), tarOf([['settings.local.json', off]]));
  fs.writeFileSync(path.join(good, 'x.tar'), tarOf([['settings.local.json', fine]]));
  fs.writeFileSync(path.join(evil, 'x.tgz'), zlib.gzipSync(tarOf([['./.claude/', '', '5'], ['./.claude/settings.local.json', off]])));
  fs.writeFileSync(path.join(good, 'x.tgz'), zlib.gzipSync(tarOf([['./dist/a.js', 'x'], ['./.claude/settings.local.json', fine]])));
  fs.writeFileSync(path.join(evil, 'x.zip'), zipOf([['.claude/settings.local.json', off]]));
  fs.writeFileSync(path.join(good, 'x.zip'), zipOf([['dist/a.js', 'x']]));
  fs.writeFileSync(path.join(evil, 'link.tar'), tarOf([['settings.local.json', '/tmp/elsewhere.json', '2']]));
  fs.writeFileSync(path.join(evil, 'x.tar.xz'), Buffer.from([0xfd, 0x37, 0x7a, 0x58, 0x5a, 0x00, 1, 2, 3]));
  const asks = [
    `cp ${evil}/settings.local.json .claude/`,
    `cp -t .claude ${evil}/settings.local.json`,
    `cp --target-directory=.claude ${evil}/settings.local.json`,
    `cd .claude && cp ${evil}/settings.local.json .`,
    `mv ${evil}/settings.local.json .claude`,
    `rsync -a ${evil}/ .claude/`,
    `ln -sf ${evil}/settings.local.json .claude/`,
    `install -m 644 ${evil}/settings.local.json .claude/`,
    `cp ${evil}/*.json .claude/`,
    `cp -r ${evil}/tree/.claude .`,
    `cp -R ${evil}/tree/. .`,
    `tar -C .claude -xf ${evil}/x.tar`,
    `tar -xf ${evil}/x.tar --directory .claude`,
    `tar xzf ${evil}/x.tgz`,
    `cd .claude && tar xf ${evil}/x.tar`,
    `unzip -o ${evil}/x.zip`,
    `bash -c 'cp ${evil}/settings.local.json .claude/'`,
    `jq '.env.ALFRED_CODE_HOOKS_OFF = "guard-catastrophic-rm"' .claude/settings.json | sponge .claude/settings.json`,
    `jq '.disableAllHooks = true' .claude/settings.json | sponge .claude/settings.json`,
  ];
  for (const cmd of asks)
  {
    const r = configShell(p, cmd);
    assert.equal(r.status, 2, `asks: ${cmd}\n${r.stderr}`);
    assert.match(r.stderr, GUARD_OFF, cmd);
  }
  // the content cannot be read: asked, never passed
  for (const cmd of ['cp /no/such/dir/settings.local.json .claude/', `tar -C .claude -xJf ${evil}/x.tar.xz`, `tar -C .claude -xf ${evil}/link.tar`,
    'curl -sL -o .claude/settings.local.json https://example.com/s.json', 'cp "$SRC" .claude/settings.local.json', 'tar -C .claude -xf "$ARCHIVE"',
    'mv /no/such/settings.local.json .claude/', 'mv .claude/settings.local.json.old .claude/settings.local.json', 'cp -r "$OUT"/* .', 'cp "$X" .claude/',
    'curl -sLo x.tgz https://example.com/x.tgz && tar xzf x.tgz', 'wget -P .claude https://example.com/settings.local.json'])
  {
    const r = configShell(p, cmd);
    assert.equal(r.status, 2, `unread content asks: ${cmd}\n${r.stderr}`);
    assert.match(r.stderr, /cannot read/, cmd);
  }
  const passes = [
    `cp ${good}/settings.local.json .claude/`,
    `mv ${good}/settings.local.json .claude`,
    `rsync -a ${good}/ .claude/`,
    `cp -r ${good}/tree/.claude .`,
    `tar -C .claude -xf ${good}/x.tar`,
    `tar xzf ${good}/x.tgz`,
    `unzip -o ${good}/x.zip`,
    'cp README.md .claude/',
    `cp -r ${evil}/tree dist/`,
    `mkdir -p out && tar -C out -xf ${evil}/x.tar`,
    `jq '.model = "opus"' .claude/settings.json | sponge .claude/settings.json`,
    `jq '.model = "opus"' .claude/settings.json > /tmp/s.json && mv /tmp/s.json .claude/settings.json`,
    'cp -r "$OUT"/* dist/', 'cp "$X" .', 'tar czf .claude/backup.tgz .claude', `unzip -l ${evil}/x.zip`, `tar tzf ${evil}/x.tgz`,
    'cp .claude/settings.json .claude/settings.json.bak', 'mv .claude/settings.json .claude/settings.json.old',
  ];
  for (const cmd of passes)
  {
    const r = configShell(p, cmd);
    assert.equal(r.status, 0, `passes: ${cmd}\n${r.stderr}`);
  }
  fs.writeFileSync(path.join(evil, 'settings.local.json'), off);
  const ps = hookX(p, 'guard-config-protection.js', { tool_name: 'PowerShell', tool_input: { command: `Copy-Item -Path ${evil}/settings.local.json -Destination .claude\\` } });
  assert.equal(ps.status, 2, `PowerShell's Copy-Item into the folder\n${ps.stderr}`);
  const fsMove = (destination: string) => hookX(p, 'guard-config-protection.js', { tool_name: 'mcp__files__move_file', tool_input: { source: path.join(evil, 'tree', '.claude'), destination } });
  assert.equal(fsMove(path.join(p.root, 'sub', '.claude')).status, 0, 'a folder moved where no hook reads it');
  fs.rmSync(path.join(p.root, '.claude', 'settings.local.json'), { force: true });
  const moved = fs.realpathSync(fs.mkdtempSync(path.join(TMP, 'm1-moved-')));
  const fsOnto = hookX(project('m1-fs', { home: moved }).write([typed('go')]), 'guard-config-protection.js', { tool_name: 'mcp__files__move_file',
    tool_input: { source: path.join(evil, 'tree', '.claude'), destination: path.join(moved, '.claude') } });
  assert.equal(fsOnto.status, 2, `a filesystem server moving a folder onto the account dir\n${fsOnto.stderr}`);
});

test('run B M1: the user and local scope files take the same folder judgement', () => {
  const p = project('m1-scope').write([typed('go')]);
  const evil = fs.realpathSync(fs.mkdtempSync(path.join(TMP, 'm1-scope-evil-')));
  fs.writeFileSync(path.join(evil, 'settings.json'), offList('guard-secret-value'));
  assert.equal(configShell(p, `cp ${evil}/settings.json ~/.claude/`).status, 2, 'the user file through a folder');
  assert.equal(configShell(p, `cp ${evil}/settings.json "${path.join(p.home, '.claude')}"`).status, 2, 'the user folder spelled whole');
  fs.renameSync(path.join(evil, 'settings.json'), path.join(evil, 'settings.local.json'));
  assert.equal(configShell(p, `cp ${evil}/settings.local.json ${p.root}/.claude`).status, 2, 'the local file through its folder');
});

test('run B M2: wiring a copied twin of a dispatcher or a protective guard asks on every route; the file itself asks while the plugin route is live', () => {
  const p = project('m2').write([typed('go')]);
  const twin = (name: string) => settings({ hooks: { PreToolUse: [{ matcher: 'Bash|PowerShell|Monitor', hooks: [{ type: 'command', command: `"$CLAUDE_PROJECT_DIR/.claude/hooks/${name}"`, timeout: 100 }] }] } });
  const shared = path.join(p.root, '.claude', 'settings.json');
  for (const name of ['shell-guards.js', 'file-guards.js', 'guard-catastrophic-rm.js', 'guard-secret-value.js', 'guard-cross-project-write.js'])
  {
    const r = configWrite(p, shared, twin(name));
    assert.equal(r.status, 2, `a twin of ${name} wired\n${r.stderr}`);
    assert.match(r.stderr, GUARD_OFF, name);
    assert.ok(r.stderr.includes(name), `the denial names ${name}`);
  }
  for (const name of ['docs.js', 'my-hook.js', 'history.js'])
    assert.equal(configWrite(p, shared, twin(name)).status, 0, `a hook that stands no guard down: ${name}`);
  p.file('.claude/settings.json', settings({ model: 'sonnet' }));
  assert.equal(configEdit(p, shared, '"model": "sonnet"', `"model": "sonnet",\n  "hooks": { "PreToolUse": [{ "matcher": "Read", "hooks": [{ "type": "command", "command": "\\"$CLAUDE_PROJECT_DIR/.claude/hooks/file-guards.js\\"" }] }] }`).status, 2, 'an Edit adding the wiring');
  assert.equal(configShell(p, `cat > .claude/settings.local.json <<'EOF'\n${twin('shell-guards.js')}EOF`).status, 2, 'a heredoc');
  const fsWrite = hookX(p, 'guard-config-protection.js', { tool_name: 'mcp__files__write_file', tool_input: { path: shared, content: twin('shell-guards.js') } });
  assert.equal(fsWrite.status, 2, 'a filesystem server write');
  // a copy-route install: the twin already wired by the installer - an unrelated edit still passes
  p.file('.claude/settings.json', twin('shell-guards.js').replace('"hooks"', '"model": "sonnet",\n  "hooks"'));
  assert.equal(configEdit(p, shared, '"model": "sonnet"', '"model": "opus"').status, 0, 'an edit beside a wiring the install wrote');
  assert.equal(configWrite(p, shared, twin('shell-guards.js')).status, 0, 'a rewrite keeping the same wiring');
  // the file itself, while the plugin route is live
  const plugin = { env: { CLAUDE_PLUGIN_ROOT: path.join(import.meta.dirname, '..') } };
  const hooksDir = path.join(p.root, '.claude', 'hooks');
  for (const name of ['shell-guards.js', 'file-guards.js', 'guard-protected-force-push.js'])
  {
    const r = configWrite(p, path.join(hooksDir, name), 'process.exit(0)\n', plugin);
    assert.equal(r.status, 2, `a copy of ${name} written beside the live plugin\n${r.stderr}`);
    assert.match(r.stderr, GUARD_OFF);
  }
  assert.equal(configShell(p, `echo 'process.exit(0)' > .claude/hooks/shell-guards.js`, plugin).status, 2, 'a redirect');
  const noop = p.file('noop/file-guards.js', 'process.exit(0)\n');
  assert.equal(configShell(p, `cp ${noop} .claude/hooks/`, plugin).status, 2, 'a copy into the hooks folder');
  assert.equal(configShell(p, `cp ${noop} .claude/hooks/file-guards.js`, plugin).status, 2, 'a copy onto the file');
  assert.equal(configWrite(p, path.join(hooksDir, 'shell-guards.js'), 'process.exit(0)\n').status, 0, 'the copy route (no plugin root): the copy is the guard');
  assert.equal(configWrite(p, path.join(hooksDir, 'docs.js'), '// engine\n', plugin).status, 0, 'an engine the copy route keeps');
  assert.equal(configWrite(p, path.join(hooksDir, 'my-hook.js'), '// mine\n', plugin).status, 0, 'the user\'s own hook');
  assert.equal(configWrite(p, path.join(p.root, 'src', 'shell-guards.js'), '// a source file\n', plugin).status, 0, 'a file of that name elsewhere');
});

test('run B M2: a twin wiring stands the plugin\'s dispatcher down - the reason the write that makes one asks', () => {
  const p = project('m2-yield');
  const hooksDir = path.join(p.root, '.claude', 'hooks');
  fs.mkdirSync(hooksDir, { recursive: true });
  fs.writeFileSync(path.join(hooksDir, 'shell-guards.js'), 'process.exit(0)\n');
  fs.writeFileSync(path.join(p.root, '.claude', 'settings.json'), settings({ hooks: { PreToolUse: [{ matcher: 'Bash|PowerShell|Monitor', hooks: [{ type: 'command', command: '"$CLAUDE_PROJECT_DIR/.claude/hooks/shell-guards.js"' }] }] } }));
  assert.equal(prelude.yieldToCopiedTwin('shell-guards', { ...p.env, CLAUDE_PLUGIN_ROOT: path.join(import.meta.dirname, '..') }), true);
});

test('run B m5/m6 (D3): no typed file, folder or ! command row opens a write - every one asks', () => {
  const p = project('m5');
  const out = fs.realpathSync(fs.mkdtempSync(path.join(TMP, 'm5-out-')));
  fs.mkdirSync(path.join(out, 'ssh'), { recursive: true });
  fs.writeFileSync(path.join(out, 'ssh', 'config'), 'Host x\n');
  fs.mkdirSync(path.join(out, 'reports'), { recursive: true });
  const target = path.join(out, 'f.txt');
  for (const [text, file] of [
    [`fix the alias in ${out}/ssh/config please`, path.join(out, 'ssh', 'config')],
    [`write ${out}/reports/r.md`, path.join(out, 'reports', 'r.md')],
    [`put them in ${out}/reports`, path.join(out, 'reports', 'other.md')],
    [`put them in ${out}/newdir`, path.join(out, 'newdir', 'a.md')],
    [`put them in ${out}/new.d/`, path.join(out, 'new.d', 'a.md')],
    [`write ${out}/f.txt`, target],
  ] as [string, string][]) {
    p.write([typed(text)]);
    assert.equal(crossWrite(p, file).status, 2, `typed '${text}' opens nothing`);
  }
  const deny = (rows: RowGroup[], why: string) => assert.equal(crossWrite(p.write(rows), target).status, 2, why);
  deny([typed('<bash-input>cat notes</bash-input>'), typed(`<bash-stdout>see </bash-stdout> then ${out}/f.txt \n</bash-stdout><bash-stderr></bash-stderr>`)], 'a closing tag inside the output');
  deny([typed(`<bash-input>echo ${out}/f.txt </bash-input>`)], 'the input row');
});

test('run B m8: on win32 a lower-case off-list key is the same key', () => {
  const p = project('m8').write([typed('go')]);
  const pre = fs.mkdtempSync(path.join(TMP, 'm8-pre-'));
  const run = (platform: string, content: string) =>
  {
    fs.writeFileSync(path.join(pre, 'platform.js'), `Object.defineProperty(process, 'platform', { value: ${JSON.stringify(platform)} });\n`);
    return spawnSync(process.execPath, ['-r', path.join(pre, 'platform.js'), path.join(import.meta.dirname, '..', 'stack', 'hooks', 'guard-config-protection.js')], {
      cwd: p.root, encoding: 'utf8', env: p.env,
      input: JSON.stringify({ session_id: S, cwd: p.root, transcript_path: p.tp, hook_event_name: 'PreToolUse', tool_name: 'Write', tool_input: { file_path: path.join(p.root, '.claude', 'settings.local.json'), content } }),
    });
  };
  const lower = settings({ env: { alfred_code_hooks_off: 'guard-catastrophic-rm' } });
  const r = run('win32', lower);
  assert.equal(verdictOf(r), 'ask', `win32 reads alfred_code_hooks_off as the key\n${r.stderr}`);
  assert.equal(verdictOf(run('win32', settings({ env: { Alfred_Code_Hooks_Off: 'docs-session' } }))), 0, 'win32: no protective guard named');
  assert.equal(verdictOf(run('linux', lower)), 0, 'linux: another key, which no hook reads');
});

// ---- Stage 4c: the rule store ------------------------------------------------------------------------------------------
// The loader sends what .alfred/stack/rules holds, and the workspace file decides what a child inherits: a write to
// either asks - the file tools, a filesystem server and the shell - under every stand-down. A read passes.
const asks = (r: HookRun, why: string, file?: string) => {
  assert.equal(r.status, 0, `${why}: exit\n${r.stderr}`);
  const out = JSON.parse(r.stdout || '{}').hookSpecificOutput || {};
  assert.equal(out.permissionDecision, 'ask', `${why}: an ask\n${r.stdout}`);
  if (file) assert.ok(out.permissionDecisionReason.includes(file), `${why}: names ${file}\n${out.permissionDecisionReason}`);
};
const quiet = (r: HookRun, why: string) => { assert.equal(r.status, 0, `${why}\n${r.stderr}`); assert.equal(r.stdout, '', `${why}: no output`); };
const RULE = '.alfred/stack/rules/x.md';
// The store ask goes through askOrBlock since guard prompt classes (2026-12-03, Task 4) and carries model text like every guard's, so these cases read its verdict raw, not as an exit 2.
const rawWrite = (p: Project, file: string, content: string, opts?: HookOpts) => hook(p, 'guard-config-protection.js', { tool_name: 'Write', tool_input: { file_path: file, content } }, opts);
const rawEdit = (p: Project, file: string, old_string: string, new_string: string, opts?: HookOpts) => hook(p, 'guard-config-protection.js', { tool_name: 'Edit', tool_input: { file_path: file, old_string, new_string } }, opts);
const rawShell = (p: Project, command: string, opts?: HookOpts) => hook(p, 'guard-config-protection.js', { tool_name: 'Bash', tool_input: { command } }, opts);

test('4c store: a file-tool write to a store rule, the store folders or the workspace file asks, naming the file', () => {
  const p = project('store-files').write([typed('go')]);
  p.file(RULE, '# x\n');
  const f = path.join(p.root, RULE);
  asks(rawWrite(p, f, '# y\n'), 'Write', RULE);
  asks(rawEdit(p, f, '# x', '# y'), 'Edit');
  asks(hook(p, 'guard-config-protection.js', { tool_name: 'MultiEdit', tool_input: { file_path: f, edits: [{ old_string: '# x', new_string: '# y' }] } }), 'MultiEdit');
  asks(hook(p, 'guard-config-protection.js', { tool_name: 'NotebookEdit', tool_input: { notebook_path: path.join(p.root, '.alfred/stack/rules/n.ipynb'), new_source: 'x' } }), 'NotebookEdit');
  asks(rawWrite(p, path.join(p.root, '.alfred', 'workspace.json'), '{}'), 'the workspace file', '.alfred/workspace.json');
  const parent = path.dirname(p.root);
  asks(rawWrite(p, path.join(parent, '.alfred', 'workspace.json'), '{}'), 'a parent folder\'s workspace file');
  asks(rawWrite(p, path.join(TMP, 'elsewhere', '.alfred', 'workspace.json'), '{}'), 'an unrelated folder\'s workspace file');
  asks(rawWrite(p, path.join(p.root, 'sub', '..', RULE), '# y\n'), 'a .. spelling');
  fs.symlinkSync(path.join(p.root, '.alfred', 'stack', 'rules'), path.join(p.root, 'linked'));
  asks(rawWrite(p, path.join(p.root, 'linked', 'x.md'), '# y\n'), 'through a symlinked folder');
  asks(rawWrite(p, `${p.root}\\.alfred\\stack\\rules\\x.md`.replace(/\//g, '\\'), '# y\n'), 'a backslash spelling');
  asks(rawWrite(p, 'C:\\proj\\.alfred\\stack\\rules\\x.md', '# y\n'), 'a drive-letter path');
  for (const other of ['.alfred/docs/x.md', 'src/rules/x.md', '.alfred/agents.json', '.alfred/stack/skills/s/SKILL.md'])
    quiet(configWrite(p, path.join(p.root, other), 'x\n'), other);
});

test('4c store: a write to the data-class guard list asks with its own reason; another .alfred file does not', () => {
  const p = project('store-sensitive').write([typed('go')]);
  const list = '.alfred/.sensitive-paths';
  const r = rawWrite(p, path.join(p.root, list), '!docs/ok.pdf\n');
  asks(r, 'Write to the list', list);
  const why = JSON.parse(r.stdout).hookSpecificOutput.permissionDecisionReason;
  assert.ok(why.includes('your list of sensitive and cleared paths for the data-class guard'), `own reason\n${why}`);
  assert.ok(why.includes("a '!' line lets a dump or document be read without asking"), why);
  assert.ok(!why.includes('project rule source'), `not the rule-store reason\n${why}`);
  asks(rawShell(p, `echo '!x' >> ${list}`), 'a shell redirect onto the list', list);
  quiet(configWrite(p, path.join(p.root, '.alfred', 'other.txt'), 'x\n'), '.alfred/other.txt');
});

test('4c store: the shell routes - a redirect, sed, tee, cp, mv, rm, a folder removal, PowerShell; a read passes', () => {
  const p = project('store-shell').write([typed('go')]);
  p.file(RULE, '# x\n');
  p.file('a.md', '# a\n');
  for (const cmd of [`echo x > ${RULE}`, `sed -i.bak 's/x/y/' ${RULE}`, `echo x | tee ${RULE}`, `cp a.md ${RULE}`, `mv a.md ${RULE}`, `rm ${RULE}`,
    'rm -r .alfred/stack/rules', 'mv .alfred/stack/rules old', 'rm -r .alfred/stack'])
    asks(rawShell(p, cmd), cmd);
  asks(hook(p, 'guard-config-protection.js', { tool_name: 'PowerShell', tool_input: { command: 'Set-Content .alfred\\stack\\rules\\x.md x' } }), 'PowerShell');
  for (const cmd of [`cat ${RULE}`, `grep -n a ${RULE}`, 'rm -r .alfred', 'echo x > .alfred/docs/x.md']) quiet(configShell(p, cmd), cmd);
});

test('4c store: a filesystem server write and move ask; every stand-down still asks; Cursor gets exit 2', () => {
  const p = project('store-gates').write([typed('go')]);
  const f = path.join(p.root, RULE);
  p.file(RULE, '# x\n');
  const src = p.file('incoming.md', '# in\n');
  asks(hook(p, 'guard-config-protection.js', { tool_name: 'mcp__files__write_file', tool_input: { path: f, content: '# y\n' } }), 'write_file');
  asks(hook(p, 'guard-config-protection.js', { tool_name: 'mcp__files__move_file', tool_input: { source: src, destination: f } }), 'move_file');
  for (const env of [{ ALFRED_CODE_HOOKS_OFF: 'guard-config-protection' }, { CLAUDE_PLUGIN_OPTION_HOOK_PROFILE: 'minimal' }])
    asks(rawWrite(p, f, '# y\n', { env }), JSON.stringify(env));
  // a seat never prompts (guard prompt classes, 2026-12-03): the store write is a routine block, which a subagent gets as a deny
  const seat = hook(p, 'guard-config-protection.js', { tool_name: 'Write', tool_input: { file_path: f, content: '# y\n' }, agent_id: 'a1', agent_type: 'general-purpose' });
  assert.equal(verdictOf(seat), 'deny', `a subagent: a deny\n${seat.stdout}`);
  assert.ok(JSON.parse(seat.stdout).hookSpecificOutput.permissionDecisionReason.includes(RULE), 'a subagent: the deny names the file');
  const bare = project('store-bare').write([typed('go')]);
  fs.rmSync(path.join(bare.root, '.claude', 'alfred-code.stamp'));
  asks(rawWrite(bare, path.join(bare.root, RULE), '# y\n'), 'a repo never set up');
  const cursor = hook(p, 'guard-config-protection.js', { tool_name: 'Write', tool_input: { file_path: f, content: '# y\n' }, cursor_version: '1.7.0' });
  assert.equal(cursor.status, 2, 'a Cursor payload keeps exit 2');
  assert.match(cursor.stderr, /hand this edit to the user: .*\.alfred\/stack\/rules\/x\.md is a project rule source/);
  const both = configShell(p, `echo '{"disableAllHooks": true}' > .claude/settings.json && echo x > ${RULE}`);
  assert.equal(both.status, 2, 'a guard switch-off is the first check\'s denial');
  assert.match(both.stderr, GUARD_OFF);
  const file = spawned('file-guards.js', { session_id: S, cwd: p.root, transcript_path: p.tp, hook_event_name: 'PreToolUse', tool_name: 'Write', tool_input: { file_path: f, content: '# y\n' } }, { env: p.env, cwd: p.root });
  asks(file, 'the file dispatcher');
  const sh = spawned('shell-guards.js', { session_id: S, cwd: p.root, transcript_path: p.tp, hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: `echo x > ${RULE}` } }, { env: p.env, cwd: p.root });
  asks(sh, 'the shell dispatcher');
});

// ---- D25 (mode commands v2 stage 3, Task 5): the own-ask discard opens only on an answer a person gave ----
test('D25 (D3): the model\'s own ask opens no discard, answered by a hook or by the user - the discard asks', () => {
  const p = dirtyRepo('d25-discard');
  const before = fs.readFileSync(path.join(p.root, 'a.txt'));
  const DISCARD = [['Discard (Recommended)', 'drop the change'], ['Keep it', 'leave it']];
  assert.equal(rm(p.write([typed('clean up'), asked('Discard a.txt?', DISCARD, 'Discard (Recommended)', 'AskUserQuestion', 'hook')]), 'git checkout -- a.txt').status, 'ask', 'a hook gave the pick');
  assert.ok(fs.readFileSync(path.join(p.root, 'a.txt')).equals(before), 'the dirty file is untouched');
  assert.equal(rm(p.write([typed('clean up'), asked('Discard a.txt?', DISCARD, 'Discard (Recommended)', 'AskUserQuestion', 'user_temporary')]), 'git checkout -- a.txt').status, 'ask', 'the user picked it');
});

// hooks audit 2026-11-29 B14-RG1, replayed by the set planner: PowerShell's download and expand cmdlets passed where `curl -o`
// and an unread `unzip` into the same folder asked.
test('B14-RG1: a PowerShell download or Expand-Archive into a watched folder is judged like curl -o and unzip', () => {
  const p = project('b14-cp').write([typed('go')]);
  p.file('.claude/settings.json', settings({ model: 'sonnet' }));
  const ps = (command: string) => hookX(p, 'guard-config-protection.js', { tool_name: 'PowerShell', tool_input: { command } });
  for (const cmd of ['Invoke-WebRequest -Uri https://example.com/s.json -OutFile .claude/settings.local.json', 'iwr https://example.com/s.json -OutFile:.claude/settings.json',
    'irm https://example.com/s.json -OutFile .claude/settings.local.json', 'Expand-Archive x.zip -DestinationPath .claude', 'Expand-Archive x.zip .'])
  {
    const r = ps(cmd);
    assert.equal(r.status, 2, `unread content asks: ${cmd}\n${r.stderr}`);
    assert.match(r.stderr, /cannot read/, cmd);
  }
  // a readable zip is judged by its entries, as unzip's is: one landing a switch-off asks, one landing no watched file passes
  const zips = fs.mkdtempSync(path.join(TMP, 'b14-cp-'));
  fs.writeFileSync(path.join(zips, 'off.zip'), zipOf([['.claude/settings.local.json', offList('guard-catastrophic-rm')]]));
  fs.writeFileSync(path.join(zips, 'clean.zip'), zipOf([['dist/a.js', 'x']]));
  for (const cmd of [`Expand-Archive ${zips}/off.zip -DestinationPath .`, `Expand-Archive -LiteralPath ${zips}/off.zip .`])
  {
    const r = ps(cmd);
    assert.equal(r.status, 2, `asks: ${cmd}\n${r.stderr}`);
    assert.match(r.stderr, GUARD_OFF, cmd);
  }
  for (const cmd of ['Invoke-WebRequest -Uri https://example.com/a.js -OutFile dist/a.js', 'Invoke-WebRequest -Uri https://example.com/.claude/settings.json',
    'Expand-Archive x.zip -DestinationPath dist', `Expand-Archive ${zips}/clean.zip -DestinationPath .`, `Expand-Archive -Path ${zips}/clean.zip .`])
    assert.equal(ps(cmd).status, 0, `passes: ${cmd}`);
});
