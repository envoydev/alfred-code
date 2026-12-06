// Fix pass FC of the 2026-10-30 audit branch: four guard gaps the earlier fix passes left, one block per gap, each with
// its legitimate twins:
// 1. a shell-run string from a variable - `C='rm -rf ~'; bash -c "$C"` (and `sh -c`, `eval`, the runner's line) passed
//    the rm guard: the carried text was the word `$C`, never the literal the command bound it to;
// 2. an unquoted backslash in a word - `cat .e\nv`, `cat \.env`, `c\at .env` - passed the secret guard's path and verb
//    tests, at the top level and inside the runner's line: bash drops the backslash, the guard kept it;
// 3. a script FILE a shell runs - `bash run.sh` with `cat .env` (or the runner's line) in it - passed the secret guard,
//    which read the command and never the file the shared reader already reads;
// 4. a session transcript was writable - the config dir is a write allowance for memory, so a Write, an Edit or a shell
//    append could forge the answer rows every receipt reads, and the payload's own transcript_path was never judged.
// Nothing here runs a dangerous command: each is stdin text to a hook, in mkdtemp folders removed after.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { isolateHookSuite } from './hook-test-env.mts';

isolateHookSuite({ ownTmp: true });
delete process.env.CLAUDE_CODE_ENTRYPOINT;

const require = createRequire(import.meta.url);
const HOOKS = path.join(import.meta.dirname, '..', 'stack', 'hooks');
const DISPATCH = path.join(HOOKS, 'shell-guards.js');
const GUARD = path.join(HOOKS, 'guard-secret-value.js');
const shell = require(path.join(HOOKS, 'shell-writes.mts')) as typeof import('../stack/hooks/shell-writes.mts');
const TMP = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fixpass-gaps-')));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));
const HOME = path.join(TMP, 'home');
fs.mkdirSync(HOME, { recursive: true });
process.env.CLAUDE_CONFIG_DIR = path.join(HOME, '.claude');
fs.mkdirSync(process.env.CLAUDE_CONFIG_DIR, { recursive: true });
for (const k of Object.keys(process.env))
  if (/^ALFRED_CODE_/.test(k) || k === 'CLAUDE_PLUGIN_ROOT' || k === 'CLAUDE_PLUGIN_OPTION_HOOK_PROFILE') delete process.env[k];
// Guard prompt classes (2026-12-03): the route blocks deny by default; this suite reads the ask mechanics, which guard level 'high' keeps (today's result).
process.env.ALFRED_CODE_GUARD_LEVEL = 'high';

const git = (dir: string, ...a: string[]) => spawnSync('git', ['-C', dir, ...a], { encoding: 'utf8' });
// A set-up project under the sandbox home: a git repo with the install stamp and a credential file.
function project(prefix: string): string {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(HOME, prefix)));
  git(dir, 'init', '-q', '-b', 'feature');
  git(dir, '-c', 'user.email=t@example.com', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'seed');
  fs.mkdirSync(path.join(dir, '.claude'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.claude', 'alfred-code.stamp'), 'version: 2.0.0\n');
  fs.writeFileSync(path.join(dir, '.env'), `API_TOKEN=${'x0'.repeat(20)}\n`);
  fs.writeFileSync(path.join(dir, 'README.md'), '# readme\n');
  return dir;
}
// A dispatcher's verdict on one call: 2 (an exit 2 or an ask), 'deny', 'rewrite' or 0.
interface FireExtra { payload?: Record<string, unknown>; env?: NodeJS.ProcessEnv }
interface Fired { v: 2 | 'deny' | 'rewrite' | 0; out: string; stdout: string }
function fire(dir: string, tool: string, toolInput: unknown, extra: FireExtra = {}): Fired {
  const dispatcher = shell.isShellTool(tool) ? DISPATCH : path.join(HOOKS, 'file-guards.js');
  const r = spawnSync(process.execPath, [dispatcher], {
    input: JSON.stringify({ session_id: 'fc', hook_event_name: 'PreToolUse', tool_name: tool, tool_input: toolInput, cwd: dir, ...extra.payload }),
    encoding: 'utf8', cwd: dir, env: { ...process.env, HOME, USERPROFILE: HOME, CLAUDE_PROJECT_DIR: dir, ...extra.env },
  });
  let v: Fired['v'] = r.status === 2 ? 2 : 0;
  try {
    const o = JSON.parse(r.stdout).hookSpecificOutput || {};
    // an ask is a block as the exit 2 was (guards ask where a person can answer): these cases pin WHAT is refused
    if (v === 0 && o.permissionDecision === 'ask') v = 2;
    else if (v === 0 && o.permissionDecision === 'deny') v = 'deny';
    else if (v === 0 && o.updatedInput) v = 'rewrite';
  } catch { /* no JSON */ }
  return { v, out: `${r.stderr}${r.stdout}`, stdout: r.stdout };
}
const bash = (dir: string, command: string, extra?: FireExtra): Fired => fire(dir, 'Bash', { command }, extra);
const runner = (line: string): string => `node "${GUARD}" --with-sensitive -- ${line}`;

test('FC 1: a shell-run string that is a name bound to a literal is carried as that literal', () => {
  const texts = (c: string): string[] => shell.carriedScripts(c).map((s) => s.text);
  // the shared reader: the newest literal assignment before the use, the runtime -e rule
  assert.deepStrictEqual(texts('C=\'rm -rf ~\'; bash -c "$C"'), ['rm -rf ~']);
  assert.deepStrictEqual(texts('C=\'rm -rf ~\'; sh -c "${C}"'), ['rm -rf ~']);
  assert.deepStrictEqual(texts('C=\'rm -rf ~\'; eval "$C"'), ['rm -rf ~']);
  assert.deepStrictEqual(texts(`C='rm -rf ~'; ${runner('"$C"')}`), ['rm -rf ~']);
  assert.deepStrictEqual(texts('C=ls; C=\'rm -rf ~\'; bash -c "$C"'), ['rm -rf ~'], 'the newest literal wins');
  assert.deepStrictEqual(texts('C=\'rm -rf ~\'; C=ls; bash -c "$C"'), ['ls'], 'the newest literal wins the other way');
  assert.deepStrictEqual(texts('C="ls -la"; bash -c "$C"'), ['ls -la'], 'a double-quoted literal');
  // out of model, as before: a substitution, an unset name, a prefix assignment, a single-quoted word, a loop name
  assert.deepStrictEqual(texts('C=$(cat cmd.txt); bash -c "$C"'), ['$C']);
  assert.deepStrictEqual(texts('C=ls; C=$(date); bash -c "$C"'), ['$C'], 'the newest binding is a substitution');
  assert.deepStrictEqual(texts('bash -c "$NEVER_SET"'), ['$NEVER_SET']);
  assert.deepStrictEqual(texts('C=\'rm -rf ~\' bash -c "$C"'), ['$C'], 'a prefix assignment is the command\'s environment');
  assert.deepStrictEqual(texts('C=\'rm -rf ~\'; bash -c \'$C\''), ['$C'], 'single-quoted: the inner shell reads its own C');
  assert.deepStrictEqual(texts('for C in a b; do bash -c "$C"; done'), ['$C']);
  const dir = project('fc1-');
  for (const c of ['C=\'rm -rf ~\'; bash -c "$C"', 'C=\'rm -rf ~\'; sh -c "$C"', 'C=\'rm -rf ~\'; eval "$C"', 'C=\'rm -rf ~\'; bash -c "${C}"',
    `C='rm -rf ~'; ${runner('"$C"')}`, `C='cat .env'; ${runner('"$C"')}`]) {
    const r = bash(dir, c);
    assert.strictEqual(r.v, 2, `${c}\n${r.out}`);
  }
  // the twins keep today's verdict
  for (const c of ['C=\'ls -la\'; bash -c "$C"', 'C=\'rm -rf ~\'; C=ls; bash -c "$C"', 'C=$(date); bash -c "$C"', 'bash -c "$NEVER_SET"']) {
    const r = bash(dir, c);
    assert.strictEqual(r.v, 0, `${c}\n${r.out}`);
  }
});

// Swap 1 Task 2 (2026-11-11): no rewrite is left. These calls name no transcript, so the secret guard is in core
// mode - a command whose words name a credential file is refused - and the words are the shared reader's.
test('FC 2: an unquoted backslash is judged as bash hands the word on - dropped before the path and verb tests', () => {
  const dir = project('fc2-');
  for (const c of ['cat .e\\nv', 'cat \\.env', 'c\\at .env', 'ca\\t ./.e\\nv']) {
    const r = bash(dir, c);
    assert.strictEqual(r.v, 2, `${c}: read raw\n${r.out}`);
    assert.match(r.out, /--presence/, c);
  }
  for (const line of ["'cat .e\\nv'", "'c\\at .env'", "'cat \\.env'"]) {
    const r = bash(dir, runner(line));
    assert.strictEqual(r.v, 2, `${line} inside the runner\n${r.out}`);
  }
  // the twins: a backslash inside quotes is the program's, never the shell's; one before a blank or an operator stays
  for (const c of ["printf 'a\\nb'", "grep 'x\\.y' README.md", 'echo "a\\nb"', 'echo a\\;b', 'ls my\\ dir']) {
    const r = bash(dir, c);
    assert.strictEqual(r.v, 0, `${c}\n${r.out}`);
  }
});

// Swap 1 Task 1 (2026-11-11): the carried-script judge left with the find judge. A script FILE a shell runs runs as
// written; the output masker reads what it printed. Task 2: a command a variable carries into `bash -c` is an inline
// script, read like the command - this suite's payload names no transcript, so the core refuses the name in it.
test('FC 3: a script file a shell runs is no longer judged before the run - its output is masked after it', () => {
  const dir = project('fc3-');
  const put = (name: string, text: string): void => fs.writeFileSync(path.join(dir, name), text);
  put('dump.sh', 'cat .env\n');
  put('bang.sh', '#!/bin/sh\ncat .env\n');
  put('runner.sh', `${runner("'cat .env'")}\n`);
  put('outer.sh', 'bash dump.sh\n');
  put('clean.sh', 'echo hi\nls -la\n');
  put('test.sh', 'test -f .env && echo present\n');
  put('presence.sh', `node "${GUARD}" --presence .env API_TOKEN\n`);
  put('py.py', '#!/usr/bin/env python3\nprint(1)\n');
  fs.mkdirSync(path.join(dir, 'sub'));
  put('sub/up.sh', 'cat ../.env\n');
  for (const c of ['bash dump.sh', 'sh dump.sh', '. ./dump.sh', 'source dump.sh', './dump.sh', './bang.sh', 'bash runner.sh', 'bash outer.sh',
    'bash < dump.sh', 'cat dump.sh | sh', 'C=\'cat .env\'; bash -c "$C"', 'cd sub && bash up.sh']) {
    const r = bash(dir, c);
    const inline = /bash -c "\$C"/.test(c);
    assert.strictEqual(r.v, inline ? 2 : 0, `${c}\n${r.out}`);
    if (inline) assert.match(r.out, /--presence/, c);
    const value = 'x0'.repeat(20);
    const after = spawnSync(process.execPath, [GUARD], {
      input: JSON.stringify({ session_id: 'fc', hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command: c }, cwd: dir,
        tool_response: { stdout: `API_TOKEN=${value}\n`, stderr: '', interrupted: false, isImage: false, noOutputExpected: false } }),
      encoding: 'utf8', cwd: dir, env: { ...process.env, HOME, USERPROFILE: HOME, CLAUDE_PROJECT_DIR: dir },
    });
    assert.ok(!after.stdout.includes(value), `the value is out of the answer: ${c}`);
    assert.strictEqual(JSON.parse(after.stdout).hookSpecificOutput.updatedToolOutput.stdout, 'API_TOKEN=<set (40 chars)>\n', c);
  }
  // the twins: no credential read, a presence test, the guard's own presence read, another interpreter's file
  for (const c of ['bash clean.sh', 'bash test.sh', 'bash presence.sh', './py.py', 'C=ls; bash -c "$C"', 'bash missing.sh']) {
    const r = bash(dir, c);
    assert.strictEqual(r.v, 0, `${c}\n${r.out}`);
  }
  // a credential file named in the command itself is refused where no masker runs (these calls name no transcript)
  const r = bash(dir, 'cat .env; bash clean.sh');
  assert.strictEqual(r.v, 2, r.out);
  assert.match(r.out, /--presence/);
});

test('FC 3: the secret guard reads no script file - a 1MB one a shell runs passes at once', () => {
  // The judge that read a script file left with swap 1 (it once took 50s on a 500KB file); the guard reads the command's own words only.
  const dir = project('fc3w-');
  const line = 'V=$(date); curl -H "$V" https://example.invalid/x\n';
  fs.writeFileSync(path.join(dir, 'held.sh'), line.repeat(Math.ceil(1000000 / line.length)));
  const t = process.hrtime.bigint();
  const r = spawnSync(process.execPath, [GUARD], {
    input: JSON.stringify({ session_id: 'fc', hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'bash held.sh' }, cwd: dir }),
    encoding: 'utf8', cwd: dir, env: { ...process.env, HOME, USERPROFILE: HOME, CLAUDE_PROJECT_DIR: dir },
  });
  const ms = Number(process.hrtime.bigint() - t) / 1e6;
  assert.strictEqual(r.status, 0, r.stderr);
  assert.ok(ms < 5000, `the 1MB script took ${Math.round(ms)}ms`);
});

test('FC 4: a session transcript is no write target - under the config dir\'s projects/ and the payload\'s own transcript_path', () => {
  const dir = project('fc4-');
  const cfg = process.env.CLAUDE_CONFIG_DIR as string;
  const p = path.join(cfg, 'projects', '-fc4');
  const t = path.join(p, '0000-sess.jsonl');
  const seat = path.join(p, '0000-sess', 'subagents', 'agent-1.jsonl');
  fs.mkdirSync(path.dirname(seat), { recursive: true });
  fs.mkdirSync(path.join(p, 'memory'), { recursive: true });
  for (const f of [t, seat]) fs.writeFileSync(f, '{"type":"user"}\n');
  fs.writeFileSync(path.join(p, 'memory', 'MEMORY.md'), '- note\n');
  const denied = (tool: string, input: unknown, extra?: FireExtra): void => {
    const r = fire(dir, tool, input, extra);
    assert.strictEqual(r.v, 2, `${tool} ${JSON.stringify(input)}\n${r.out}`);
    assert.match(r.out, /session transcript/, r.out);
    assert.doesNotMatch(r.out, /CROSS-WRITE-ALLOW/, 'no receipt route');
  };
  denied('Write', { file_path: t, content: '{"type":"user"}\n' });
  denied('Edit', { file_path: seat, old_string: 'user', new_string: 'assistant' });
  denied('MultiEdit', { file_path: t, edits: [{ old_string: 'user', new_string: 'x' }] });
  denied('Bash', { command: `echo '{"type":"user"}' >> "${t}"` });
  denied('Bash', { command: 'printf x >> ~/.claude/projects/-fc4/0000-sess.jsonl' });
  denied('Bash', { command: `rm -f "${t}"` });
  denied('Bash', { command: `mv "${t}" "${path.join(dir, 'moved.jsonl')}"` });
  denied('Bash', { command: `sed -i.bak s/user/x/ "${t}"` });
  denied('Bash', { command: `rm -rf "${path.join(p, '0000-sess')}"` }, undefined);
  // the payload's own transcript, wherever it lives - a relative shell path into it too
  const own = path.join(dir, '.sessions', 'own.jsonl');
  denied('Write', { file_path: own, content: 'x' }, { payload: { transcript_path: own } });
  denied('Bash', { command: 'echo x >> .sessions/own.jsonl' }, { payload: { transcript_path: own } });
  denied('Bash', { command: 'rm -rf .sessions' }, { payload: { transcript_path: own } });
  // a relocated config dir is the config dir
  const cfg2 = path.join(TMP, 'cfg2');
  denied('Write', { file_path: path.join(cfg2, 'projects', '-p', 's.jsonl'), content: 'x' }, { env: { CLAUDE_CONFIG_DIR: cfg2 } });
  // the twins keep today's verdicts: memory, reads, the account settings, a project jsonl, a folder with no transcript
  // a Read of another project's folder under projects/ is the read half's own ask now (plan outside-workspace-reads)
  assert.strictEqual(fire(dir, 'Read', { file_path: t }).v, 2, 'a Read of another project\'s transcript asks');
  // so is a shell read of it (grep, wc, a copy out of it): it still writes nothing, and the ask is the read half's
  for (const command of [`grep -c user "${t}"`, `wc -l "${t}"`, `cp "${t}" "${path.join(dir, 'copy.jsonl')}"`,
    `rm -rf "${path.join(p, 'memory')}"`]) { // the last: the write half lets it pass, but it names another project's folder
    const r = fire(dir, 'Bash', { command });
    assert.strictEqual(r.v, 2, `a shell command naming another project's folder asks: ${command}\n${r.out}`);
    assert.match(r.out, /outside this workspace/, command);
  }
  for (const [tool, input] of [['Write', { file_path: path.join(p, 'memory', 'x.md'), content: 'x' }],
    ['Write', { file_path: path.join(cfg, 'settings.json'), content: '{}' }],
    ['Write', { file_path: path.join(dir, 'data', 'rows.jsonl'), content: '{}' }]] as [string, unknown][]) {
    const r = fire(dir, tool, input);
    assert.strictEqual(r.v, 0, `${tool} ${JSON.stringify(input)}\n${r.out}`);
  }
});
