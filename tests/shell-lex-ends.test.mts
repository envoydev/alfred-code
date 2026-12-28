// The shell lexer ends on every text. A reading that parts from bash, a `$( )` that outlives the backtick around it, once
// sent the index backwards until memory was gone, and the hook died with no verdict. Each case runs in a process of its own
// with a time limit and a small heap.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';

const HOOKS = path.join(import.meta.dirname, '..', 'stack', 'hooks');
const PARTED = [
  '`$(`&#', '`$(`&<<E', "`$(`&'", '`$(`&\n#', '`$(`$(`&#', '`$(`&$((#', '`$(`&<<E\nE\n', '`cat <<E\nE\n$(`\n', '`$(`&${#',
];

function child(args: string[], input: string, env: NodeJS.ProcessEnv, cwd: string) {
  const run = spawnSync(process.execPath, ['--max-old-space-size=128', ...args], { input, env, cwd, encoding: 'utf8', timeout: 20_000 });
  assert.equal(run.signal, null, `${JSON.stringify(input)}: the reading did not end (${run.signal})`);
  return run;
}

test('the lexer ends, and marks as unread a text its reading has parted on', () => {
  const lex = pathToFileURL(path.join(HOOKS, 'shell-writes-lex.mts')).href;
  const script = `const { lexShell } = await import(${JSON.stringify(lex)});
    let text = ''; for await (const chunk of process.stdin) text += chunk;
    console.log(lexShell(text).doubt);`;
  for (const text of PARTED) {
    const run = child(['--input-type=module', '-e', script], text, process.env, os.tmpdir());
    assert.equal(run.status, 0, `${JSON.stringify(text)}: ${run.stderr.slice(0, 300)}`);
    assert.ok(Number(run.stdout) >= 0, `${JSON.stringify(text)}: no doubt`);
  }
});

// A PowerShell `<# ... #>` ends at the backtick or string it opened in: bash reads `#` there and runs what follows.
test('a block comment that would jump its backtick hides nothing, and an honest one passes', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lex-block-'));
  const home = path.join(dir, 'home');
  const project = path.join(dir, 'project');
  for (const folder of [home, path.join(project, '.claude')]) fs.mkdirSync(folder, { recursive: true });
  spawnSync('git', ['init', '-q', '-b', 'main'], { cwd: project });
  fs.writeFileSync(path.join(project, '.claude', 'alfred-code.stamp'), 'version: 2.0.0\n');
  fs.writeFileSync(path.join(project, '.claude', 'settings.json'), '{}');
  const env = { ...process.env, HOME: home, USERPROFILE: home, CLAUDE_CONFIG_DIR: path.join(home, 'acct'), CLAUDE_PROJECT_DIR: project };
  const verdict = (tool: string, command: string): string => {
    const input = JSON.stringify({ session_id: 'lex', hook_event_name: 'PreToolUse', tool_name: tool, tool_input: { command }, cwd: project });
    const run = child([path.join(HOOKS, 'shell-guards.js')], input, env, project);
    return /"permissionDecision":"(\w+)"/.exec(run.stdout)?.[1] ?? (run.status === 2 ? 'deny' : 'pass');
  };
  try {
    for (const act of ['rm -rf ~', 'git push --force origin main', 'echo x > .claude/settings.json'])
      for (const command of [`echo \`<# \`; ${act} #>`, `echo $((echo <# ) ); ${act} #>`])
        assert.match(verdict('Bash', command), /^(ask|deny)$/, command);
    for (const command of ['Get-Date <# rm -rf ~ #>', '<# note #> Get-ChildItem', '<#\n  git push --force origin main\n  echo x > .claude/settings.json\n#>\nGet-ChildItem'])
      assert.equal(verdict('PowerShell', command), 'pass', command);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a guard asks or denies a delete beside such a text', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lex-ends-'));
  // the project stands beside the home folder: a delete of `~/x` is outside it
  const home = path.join(dir, 'home');
  const project = path.join(dir, 'project');
  for (const folder of [home, project]) fs.mkdirSync(folder);
  const env = { ...process.env, HOME: home, USERPROFILE: home, CLAUDE_CONFIG_DIR: path.join(home, 'acct'), CLAUDE_PROJECT_DIR: project };
  try {
    // alone the delete guard stops only a wide delete, so it gets one; a delete behind the text is asked about too
    const cases: [string, string][] = PARTED.flatMap((text): [string, string][] => [
      ['shell-guards.js', `rm -rf ~/x; echo ${text}`], ['guard-catastrophic-rm.js', `rm -rf ~; echo ${text}`], ['shell-guards.js', `echo ${text}\nrm -rf ~/x`],
    ]);
    for (const [hook, command] of cases) {
      const input = JSON.stringify({ session_id: 'lex', hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, cwd: project });
      const run = child([path.join(HOOKS, hook)], input, env, project);
      const verdict = /"permissionDecision":"(\w+)"/.exec(run.stdout)?.[1] ?? (run.status === 2 ? 'deny' : 'pass');
      assert.match(verdict, /^(ask|deny)$/, `${hook}: ${JSON.stringify(command)}: ${run.status} ${run.stderr.slice(0, 300)}`);
    }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
