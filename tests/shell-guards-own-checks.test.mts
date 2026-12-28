// shell-guards suite, part 'own-checks' - the setup the parts share is in shell-guards-fixture.mts.
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { askText, blockText, verdictOf } from '../scripts/hook-test-env.mts';
import { backgroundJobs, powershellWait } from '../stack/hooks/shell-guards-wait.mts';
import { HOOKS, DISPATCH, shell, TMP, ROUTE_LEAD, git, project, PLUGIN_ROOT, run, bashPayload, ledgerRows, r, own, ZSH, DECLINED, type HookSpecific, type LedgerRow } from './shell-guards-fixture.mts';

const rowsIn = (dir: string): LedgerRow[] => { try { return fs.readFileSync(path.join(dir, '.alfred', 'statistics', 'hook-blocks', 'own.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)); } catch { return []; } };
test('audit 2026-10-10 C14: under zsh a tool-owned glob and a bare =word are quoted before any guard reads the command', () => {
  const dir = project('zsh-');
  assert.equal(own(dir, 'grep -n --include=*.ts foo a.txt', ZSH).command, "grep -n --include='*.ts' foo a.txt", '5e550118, 5e550039');
  assert.equal(own(dir, 'grep -n --include=*.{ts,tsx} foo a.txt', ZSH).command, "grep -n --include='*.ts' --include='*.tsx' foo a.txt", 'a brace list, expanded as the shell would');
  assert.equal(own(dir, 'find . -name *.md -type f', ZSH).command, "find . -name '*.md' -type f");
  assert.equal(own(dir, 'echo =====; cat a.txt | head -1', ZSH).command, "echo '====='; cat a.txt | head -1", '5e550032, 5e550034, 5e550137');
  assert.equal(own(dir, '[ "$a" == "b" ] && echo y', ZSH).command, `[ "$a" '==' "b" ] && echo y`);
  for (const c of ["grep -n --include='*.ts' foo a.txt", '[[ $a == b ]] && echo y', '(( 1 == 1 )) && echo y', 'echo "====="', 'X=1; echo $X', "cat <<'EOF'\n=====\n--include=*.ts\nEOF"])
    assert.equal(own(dir, c, ZSH).command, null, `left as written: ${c}`);
  assert.equal(own(dir, 'grep -n --include=*.ts foo a.txt', { env: { SHELL: '/bin/bash' } }).command, null, 'bash leaves an unmatched glob as written');
  assert.equal(own(dir, 'grep -n --include=*.ts foo a.txt', { env: { SHELL: '/bin/bash', CLAUDE_CODE_SHELL: '/bin/zsh' } }).command, "grep -n --include='*.ts' foo a.txt", 'CLAUDE_CODE_SHELL names the shell the Bash tool runs, over $SHELL');
  assert.equal(own(dir, 'grep -n --include=*.ts foo a.txt', { env: { SHELL: '/bin/zsh', CLAUDE_CODE_SHELL: '/bin/bash' } }).command, null, 'and a bash there leaves the glob as written');
  assert.ok(rowsIn(dir).some((r) => r.mode === 'rewrite' && r.detail?.branch === 'zsh-quote'), 'each rewrite is one rewrite row');
  // audit 2026-10-10 C09: the permission mode a rewrite met is counted
  run(DISPATCH, { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'echo =====' }, session_id: 'own', cwd: dir, permission_mode: 'auto' }, { cwd: dir, env: { CLAUDE_PROJECT_DIR: dir, SHELL: '/bin/zsh' } });
  assert.equal(rowsIn(dir).filter((r) => r.detail && r.detail.branch === 'zsh-quote').pop()?.detail?.permissionMode, 'auto');
  // the guards judge the fixed command: the commit gate still blocks an unreceipted commit, and nothing else changes
  assert.equal(own(dir, 'echo ===== && git commit -am x', ZSH).verdict, 'ask', 'a block wins over the quoting');
});
// The one call a rewrite cannot reach in auto mode: one that asks to run outside the sandbox. Its own log folder, so
// each case is a session's first.
const unsandboxed = (dir: string, env: Record<string, string> = {}) => ({ env: { ...ZSH.env, ALFRED_CODE_HOOK_LOG_DIR: dir, ...env }, mode: 'auto', extra: { dangerouslyDisableSandbox: true } });
test('in auto permission mode a bare pattern is rewritten as in every other mode', () => {
  const dir = project('zshauto-');
  for (const [command, quoted] of [['grep -rn --include=*.cs foo .', "grep -rn --include='*.cs' foo ."], ['echo =====', "echo '====='"]] as const) {
    const res = own(dir, command, { ...ZSH, mode: 'auto' });
    assert.deepEqual([res.verdict, res.command], [0, quoted], command);
  }
});
test('outside the sandbox in auto mode the first bare pattern of a session is refused alone, later ones run as written', () => {
  const dir = project('zshauto-');
  assert.equal(own(dir, 'echo =====', unsandboxed(dir)).verdict, 'deny');
  for (const command of ['echo =====', 'find . -name *.md']) {
    const res = own(dir, command, unsandboxed(dir));
    assert.deepEqual([res.verdict, res.command], [0, null], command);
  }
  // what runs as written is still judged by every guard
  assert.equal(own(dir, 'echo ===== && git commit -am x', unsandboxed(dir)).verdict, 'ask');
});
const AUTO_QUOTED: Array<[string, string, string]> = [
  ['a tool-owned glob', 'grep -n --include=*.ts foo a.txt', "grep -n --include='*.ts' foo a.txt"],
  ['a bare =word', 'echo =====', "echo '====='"],
];
for (const [label, command, quoted] of AUTO_QUOTED) {
  test(`outside the sandbox in auto mode ${label} is given back quoted, not rewritten`, () => {
    const dir = project('zshauto-');
    const res = own(dir, command, unsandboxed(dir));
    assert.equal(res.verdict, 'deny');
    assert.equal(res.command, null, 'no updatedInput');
    assert.ok(res.text.split('\n').includes(quoted), `the quoted command on its own line: ${res.text}`);
    const rows = rowsIn(dir).filter((x) => x.detail?.branch === 'zsh-quote');
    assert.equal(rows.length, 1, 'one row');
    assert.equal(rows[0]?.mode, undefined, 'a block row');
    assert.equal(rows[0]?.detail?.permissionMode, 'auto');
  });
}
test('outside auto mode a bare =word is still rewritten, and a quoted glob passes in auto mode', () => {
  const dir = project('zshauto-');
  for (const mode of ['default', 'acceptEdits', undefined]) {
    assert.equal(own(dir, 'echo =====', { ...ZSH, ...(mode ? { mode } : {}) }).command, "echo '====='", String(mode));
  }
  const res = own(dir, "grep -n --include='*.ts' foo a.txt", { ...ZSH, mode: 'auto' });
  assert.deepEqual([res.verdict, res.command], [0, null]);
});
test('in auto permission mode the quoted command is given beside the commit gate\'s own reason', () => {
  const dir = project('zshauto-');
  const gate = own(dir, "echo '=====' && git commit -am x", unsandboxed(dir));
  const reason = /Blocked: git commit[^\n]*/.exec(gate.text)?.[0];
  assert.ok(reason, `the gate blocks the quoted command alone: ${gate.text}`);
  const res = own(dir, 'echo ===== && git commit -am x', unsandboxed(dir));
  assert.equal(res.verdict, 'deny');
  assert.ok(res.text.split('\n').includes("echo '=====' && git commit -am x"), res.text);
  assert.ok(res.text.includes(reason), res.text);
  assert.ok(res.text.indexOf(reason) < res.text.indexOf("echo '=====' && git"), `the gate's reason first: ${res.text}`);
  assert.doesNotMatch(res.text, /Run it quoted|run the command with the bare pattern quoted/, 'nothing recommends running what another guard refuses');
  assert.equal(res.command, null);
});
test('in auto permission mode a poll loop beside a bare glob is not recommended to run either', () => {
  const dir = project('zshauto-');
  const res = own(dir, 'until grep -q READY run.log; do sleep 5; done; echo =====', unsandboxed(dir));
  assert.equal(res.verdict, 'deny');
  assert.ok(res.text.indexOf('FOREGROUND wait') >= 0 && res.text.indexOf('FOREGROUND wait') < res.text.indexOf("echo '====='"), res.text);
  assert.doesNotMatch(res.text, /Run it quoted|run the command with the bare pattern quoted/);
});
test('in auto permission mode the bare glob is a deny at every guard level', () => {
  for (const level of ['high', 'medium', 'low']) {
    const dir = project('zshauto-');
    const res = own(dir, 'echo =====', unsandboxed(dir, { ALFRED_CODE_GUARD_LEVEL: level }));
    assert.equal(res.verdict, 'deny', level);
    assert.ok(res.text.split('\n').includes("echo '====='"), `${level}: ${res.text}`);
    assert.doesNotMatch(res.text, /credential is masked/);
  }
});
test('in auto permission mode a credential shape in the quoted command is masked', () => {
  const dir = project('zshauto-');
  const made = 'made-up-pass';
  const res = own(dir, `echo ===== https://user:${made}@example.test/x`, unsandboxed(dir));
  assert.ok(!res.text.includes(made) && !res.asked.includes(made), res.text);
  assert.match(res.text, /echo '=====' https:\/\/[^\n]*<redacted>/);
  assert.match(res.text, /A credential is masked here: put your own value back before you run it\./);
});
test('in auto permission mode a masked credential beside another refusal recommends no run', () => {
  const dir = project('zshauto-');
  const made = `ghp_${'a1B2'.repeat(9)}`;
  const res = own(dir, `echo ===== ${made}`, unsandboxed(dir));
  assert.equal(res.verdict, 'deny');
  assert.ok(!res.text.includes(made), res.text);
  assert.match(res.text, /A credential is masked here\./);
  assert.doesNotMatch(res.text, /put your own value back|before you run it|Run it quoted|run the command with the bare pattern quoted/);
});
test('under zsh only a =word that no command name follows is quoted: =ls is the path of ls', () => {
  const dir = project('zsh-');
  for (const command of ['echo =ls', 'echo =/bin/ls', 'echo =_x', 'echo =.x', 'echo =7z'])
    assert.equal(own(dir, command, ZSH).command, null, `left as written: ${command}`);
  assert.equal(own(dir, 'echo =ls', { ...ZSH, mode: 'auto' }).verdict, 0);
  assert.equal(own(dir, 'echo ==x', ZSH).command, "echo '==x'");
});
// A command the guards cannot read inside the hook's time is refused unread: a hook that times out lets the call through.
const LIMIT = 256 * 1024;
const TOO_LONG = /too long to read/;
const filled = (length: number): string => `echo ${'a '.repeat(length)}`.slice(0, length);
const note = (head: string, size: number, rest = ''): string => `${head}\n${'plain words\n'.repeat(Math.ceil(size / 12))}EOF${rest}`;
test('a shell command of the length limit is judged, and one over it is refused unread', () => {
  const dir = project('long-');
  assert.equal(own(dir, filled(LIMIT)).verdict, 0);
  const over = own(dir, filled(LIMIT + 1));
  assert.equal(over.verdict, 'deny');
  assert.match(over.text, TOO_LONG);
  assert.ok(rowsIn(dir).some((x) => !x.mode && x.detail?.branch === 'too-long'), 'a block row');
});
test('rm of 100,000 names is refused inside 10 seconds', () => {
  const dir = project('long-');
  const at = Date.now();
  const res = own(dir, `rm ${Array.from({ length: 100_000 }, (_, i) => `f${i}`).join(' ')}`);
  assert.ok(Date.now() - at < 10_000, `answered in ${Date.now() - at} ms`);
  assert.equal(res.verdict, 'deny');
  assert.match(res.text, TOO_LONG);
});
test('a note body the parse does not read is no part of the length', () => {
  const dir = project('long-');
  for (const command of [note("cat > notes.md <<'EOF'", 300_000), note("mkdir -p docs && cat >> docs/n.md <<'EOF'", 300_000, '\ngit add docs/n.md')])
    assert.equal(own(dir, command).verdict, 0, command.slice(0, 60));
});
test('a body the parse reads counts: fed to a shell, unquoted, or written to a file the command runs', () => {
  const dir = project('long-');
  for (const command of [note("bash <<'EOF'", 300_000), note('cat > notes.md <<EOF', 300_000), note("cat <<'EOF' | sh", 300_000), note("cat > b.sh <<'EOF'", 300_000, '\nsh b.sh')])
    assert.match(own(dir, command).text, TOO_LONG, command.slice(0, 40));
});
test('a loop the command itself puts in the background is no foreground wait', () => {
  const dir = project('poll-');
  for (const command of [
    'while true; do date >> t.log; sleep 2; done &',
    'until test -f f; do sleep 2; done > w.log 2>&1 &\necho started',
    '(until grep -q READY run.log; do sleep 5; done; echo ok) &',
    '{ while true; do sleep 5; done; } >/dev/null 2>&1 &',
    'nohup sh -c "while true; do date; sleep 2; done" > "w.log" 2>&1 &',
    'tail -f run.log > copy.log &',
  ]) assert.equal(own(dir, command).verdict, 0, command);
  for (const command of [
    'while true; do sleep 2; done & wait',
    '(until test -f f; do sleep 2; done) &\nwait $!',
    'nohup sh -c "while true; do sleep 2; done" &\nfg',
    'while true; do sleep 2; done && echo ok',
    'until test -f f; do sleep 2; done; sleep 1 &',
    'while true; do sleep 5 & wait; done',
    '(sleep 1 &); until test -f f; do sleep 2; done',
    'until test -f f; do sleep 2; done |& cat',
    'until test -f f; do sleep 2; done &> w.log',
    'until test -f f; do sleep 2; done 2>&1',
    'echo "x ) &"; until test -f f; do sleep 2; done',
  ]) assert.equal(own(dir, command).verdict, 'ask', command);
});
test('a wait behind a `&` that something still waits for is a foreground wait', () => {
  const dir = project('poll-held-');
  for (const command of [
    'x=$(while true; do sleep 2; done &)',
    'x="y"; echo "$x" $( (while true; do sleep 2; done) & )',
    '{ while true; do sleep 2; done & } | cat',
    '(while true; do sleep 2; done &) 2>&1 | tee w.log',
    'while true; do sleep 2; done; echo done &',
    '{ while true; do sleep 2; done; } & "wait"',
    "(while true; do sleep 2; done) & 'fg'",
  ]) assert.equal(own(dir, command).verdict, 'ask', command);
  for (const command of [
    'echo "$(date)"; while true; do sleep 2; done &',
    '(while true; do sleep 2; done) & echo "wait"',
    '{ while true; do sleep 2; done & } || true',
    'for f in a b; do while true; do sleep 2; done; done &',
  ]) assert.equal(own(dir, command).verdict, 0, command);
});
test('the background job reader takes time in step with the command', () => {
  const shapes = {
    digits: (n: number) => `a ${'1'.repeat(n)} &`,
    redirects: (n: number) => `a ${'>f '.repeat(n / 3)}&`,
    'redirect jobs': (n: number) => 'a>b & '.repeat(n / 6),
    'sleep jobs': (n: number) => 'sleep 1 & '.repeat(n / 10),
    closers: (n: number) => ') & '.repeat(n / 4),
    dones: (n: number) => 'done & '.repeat(n / 7),
  };
  for (const [name, make] of Object.entries(shapes)) {
    const took = (text: string) => Math.min(...[1, 2, 3].map(() => { const from = process.hrtime.bigint(); backgroundJobs(text, text); return Number(process.hrtime.bigint() - from) / 1e6; }));
    const small = Math.max(took(make(15_000)), 5);
    const large = took(make(45_000));
    assert.ok(large <= 4 * small, `${name}: ${large.toFixed(0)}ms against ${small.toFixed(0)}ms`);
  }
});
test('audit 2026-10-10 C25: a foreground until / while loop that sleeps is blocked, naming the background routes', () => {
  const dir = project('poll-');
  const r = own(dir, 'until grep -q READY run.log; do sleep 5; done');
  assert.equal(r.verdict, 'ask', '5e550063, 5e550043');
  assert.match(r.text, /FOREGROUND wait[\s\S]*run_in_background: true[\s\S]*ToolSearch select:Monitor/, 'the background routes lead');
  assert.doesNotMatch(r.text, /timeout 60 <the loop>/, 'no bounded-loop hint - the model chained them (deep hooks review 2026-10-16)');
  assert.equal(own(dir, 'while true; do curl -s localhost:1 && break; sleep 2; done').verdict, 'ask');
  assert.equal(own(dir, "bash -c 'until test -f done.flag; do sleep 1; done'").verdict, 'ask', 'inside a shell -c string');
  for (const shellWord of ['bash -lc', 'zsh -ic', 'bash -e -c', 'sh -ec'])
    assert.equal(own(dir, `${shellWord} 'until test -f done.flag; do sleep 1; done'`).verdict, 'ask', `inside a ${shellWord} string`);
  assert.equal(own(dir, 'gtimeout 60 bash -c "until test -f done.flag; do sleep 1; done"').verdict, 0, 'coreutils on macOS names it gtimeout');
  assert.equal(own(dir, 'gtimeout 600 bash -c "until test -f done.flag; do sleep 1; done"').verdict, 'ask', 'its 600s bound is the wait too');
  assert.equal(own(dir, 'until grep -q READY run.log; do sleep 5; done', { extra: { run_in_background: true } }).verdict, 0, 'in the background');
  assert.equal(own(dir, 'timeout 60 bash -c "until test -f done.flag; do sleep 1; done"').verdict, 0, 'bounded at 60s');
  assert.equal(own(dir, 'timeout 600 bash -c "until test -f done.flag; do sleep 1; done"').verdict, 'ask', 'a 600s bound is the wait it replaces');
  // hooks review 2026-10-16: the duration takes its unit and the options before it
  for (const t of ['timeout 2m', 'timeout -s KILL 60', 'timeout --signal=KILL 90s', 'timeout -k 5 1m'])
    assert.equal(own(dir, `${t} bash -c "until test -f done.flag; do sleep 1; done"`).verdict, 0, `bounded: ${t}`);
  assert.equal(own(dir, 'timeout 3m bash -c "until test -f done.flag; do sleep 1; done"').verdict, 'ask', 'three minutes is past the bound');
  assert.equal(own(dir, 'while read -r l; do echo "$l"; sleep 0.1; done < a.txt').verdict, 0, 'a read loop reads input');
  assert.equal(own(dir, 'echo "until x; do sleep 1; done"').verdict, 0, 'text in quotes');
  assert.equal(own(dir, 'for i in 1 2 3; do sleep 1; done').verdict, 0, 'a for loop is bounded by its list');
  // deep hooks review 2026-10-16: the turn was freed in 2 of 11 episodes - the loop came back as a tail -f or a chain
  assert.equal(own(dir, 'timeout 280 tail -f run.log').verdict, 'ask', 'a long follow');
  assert.equal(own(dir, 'tail -n 50 -f run.log').verdict, 'ask', 'an unbounded follow');
  assert.equal(own(dir, 'tail -F run.log | grep -m1 READY').verdict, 'ask', 'a follow piped into its sentinel');
  assert.equal(own(dir, 'timeout 90 tail -f run.log').verdict, 0, 'a follow bounded at 90s');
  assert.equal(own(dir, 'tail -n 50 run.log').verdict, 0, 'a plain tail');
  assert.equal(own(dir, 'tail -f run.log', { extra: { run_in_background: true } }).verdict, 0, 'a background follow');
  const chain = 'timeout 110 bash -c "until test -f a; do sleep 5; done"; timeout 110 bash -c "until test -f b; do sleep 5; done"';
  assert.equal(own(dir, chain).verdict, 'ask', 'two 110s waits hold 220s');
  assert.equal(own(dir, 'timeout 60 bash -c "until test -f a; do sleep 1; done"; timeout 60 bash -c "until test -f b; do sleep 1; done"').verdict, 0, 'two 60s waits stay inside 120s');
  assert.ok(rowsIn(dir).some((x) => !x.mode && x.detail && x.detail.branch === 'poll-loop'), 'a block row');
});
// hooks audit 2026-11-29 B13-RG1: the PowerShell tool holds the turn the same way, so its foreground waits are blocked too -
// a while / do loop that runs Start-Sleep and a Get-Content -Wait - while a background call, a loop with no sleep, a plain
// read and the words inside a string or a comment pass.
test('B13-RG1: a foreground PowerShell poll loop or Get-Content -Wait is blocked like the Bash one', () => {
  const dir = project('poll-ps-');
  const ps = (command: string, extra: object = {}) => {
    const r = run(DISPATCH, { hook_event_name: 'PreToolUse', tool_name: 'PowerShell', tool_input: { command, ...extra }, session_id: 'own', cwd: dir }, { cwd: dir, env: { CLAUDE_PROJECT_DIR: dir } });
    return { verdict: verdictOf(r), text: blockText(r) };
  };
  for (const c of ['while (-not (Test-Path done.flag)) { Start-Sleep -Seconds 5 }', 'do { Start-Sleep 5 } until (Test-Path done.flag)',
    'WHILE ($true) { if (Select-String -Path run.log -Pattern READY -Quiet) { break }; sleep 2 }', 'Get-Content run.log -Wait',
    'gc run.log -Tail 20 -Wait | Select-String READY', 'Get-Content -Path (Join-Path . run.log) -Wait']) {
    const r = ps(c);
    assert.equal(r.verdict, 'ask', `PowerShell: ${c}`);
    assert.match(r.text, /FOREGROUND wait[\s\S]*run_in_background: true[\s\S]*ToolSearch select:Monitor/, `the background routes lead: ${c}`);
  }
  assert.equal(ps('while (-not (Test-Path done.flag)) { Start-Sleep -Seconds 5 }', { run_in_background: true }).verdict, 0, 'in the background');
  assert.equal(ps('Get-Content run.log -Wait', { run_in_background: true }).verdict, 0, 'a background follow');
  for (const c of ['Get-Content run.log -Tail 50', 'while ($i -lt 3) { $i++ }', 'Start-Sleep 2; Get-ChildItem', 'foreach ($f in 1..3) { Start-Sleep 1 }',
    "Write-Host 'while (1) { Start-Sleep 1 }'", 'Write-Host "do { sleep 1 }"', '# while ($true) { Start-Sleep 1 }', 'Get-Content run.log | Select-String -Pattern Wait'])
    assert.equal(ps(c).verdict, 0, `PowerShell: ${c} passes`);
  assert.ok(rowsIn(dir).some((x) => !x.mode && x.tool === 'PowerShell' && x.detail && x.detail.branch === 'poll-loop'), 'a block row on the PowerShell route');
});
test('a PowerShell sleep counts inside a loop alone, its condition included', () =>
{
  for (const c of ['while ($i -lt 3) { $i++ }\nStart-Sleep 2', 'do { $i++ } while ($i -lt 3); Start-Sleep -Seconds 5; Get-Content run.log', 'do { $i++ } until ($i -gt 3)\nsleep 1', 'while ($a) { foreach ($b in $c) { $b } }; & { Start-Sleep 1 }'])
    assert.equal(powershellWait(c), false, c);
  for (const c of ['while ($true)\n{\n  if (Test-Path x) { break }\n  Start-Sleep 5\n}', 'do\n{ Start-Sleep 5 } while (-not (Test-Path x))', 'while (-not (Test-Path x)) { foreach ($f in 1..3) { Start-Sleep 1 } }',
    'while ((Start-Sleep 1) -or $true) { $i++ }', 'do { Get-Date } until (Start-Sleep 5)', 'while ($i -lt 3) { $i++ }; while ($true) { sleep 1 }', 'while ($true) { Start-Sleep 5'])
    assert.equal(powershellWait(c), true, c);
  const start = process.hrtime.bigint();
  powershellWait('while ('.repeat(7000));
  assert.ok(Number(process.hrtime.bigint() - start) / 1e6 < 1000, 'unclosed brackets stay linear');
});
// audit 2026-10-14 RU04: the watch mechanics left the always-on quality-gates rule (533 chars every session) for the
// first background call of each actor, where they apply (a background Bash call in 24.8% of sessions).
test('audit 2026-10-14 RU04: the first background Bash call of each actor carries the watch note, once', () => {
  const dir = project('bg-');
  const marks = fs.mkdtempSync(path.join(TMP, 'marks-'));
  const env = { CLAUDE_PROJECT_DIR: dir, ALFRED_CODE_HOOK_LOG_DIR: marks };
  const call = (session: string, input: object, { tool = 'Bash', agent }: { tool?: string; agent?: string } = {}) => {
    const r = run(DISPATCH, { hook_event_name: 'PreToolUse', tool_name: tool, tool_input: input, session_id: session, cwd: dir, ...(agent ? { agent_id: agent, agent_type: 'alfred-code:implementer' } : {}) }, { cwd: dir, env });
    let h: HookSpecific = {};
    try { h = JSON.parse(r.stdout).hookSpecificOutput || {}; } catch { h = {}; }
    return { status: r.status, context: h.additionalContext || '' };
  };
  const bg = { command: 'npm test > run.log 2>&1', run_in_background: true };
  assert.equal(call('bg1', { command: 'npm test' }).context, '', 'a foreground call says nothing');
  // audit 2026-10-20 C32: a Monitor call carries its own note (MONITOR_NOTE), under its own marker - tested below
  assert.equal(call('bg1', { ...bg, run_in_background: 'true' }).context, '', 'only a real true is a background call');
  const first = call('bg1', bg);
  assert.equal(first.status, 0, 'a note, never a block');
  assert.equal(first.context, shell.BACKGROUND_NOTE);
  // the clauses the rule carried before RU04 (rule-prose M69, F4, C25)
  assert.match(first.context, /one command whose end is all that matters needs nothing more - its exit re-invokes you/);
  assert.match(first.context, /a condition inside a run or across several arms takes the `Monitor` tool when you start it/);
  assert.match(first.context, /`ToolSearch select:Monitor`/);
  assert.match(first.context, /Poll it through `Monitor` or its new lines, never a whole-log re-read\./);
  assert.match(first.context, /never a bare process-name grep; task lists track tasks, not shells\./);
  // the 2026-10-17 usage audit: progress narrated sample by sample (35 finals ~5.07M) or left silent (users asked 3 and 2 times)
  assert.match(first.context, /ONE start line - what runs and when it should finish - then nothing until the result or a failure: one watch whose command ends on either/);
  assert.match(first.context, /never a reply per sample, never silence past the finish time you gave/);
  assert.equal(call('bg1', bg).context, '', 'once per actor');
  assert.equal(call('bg1', bg, { agent: 'a1' }).context, shell.BACKGROUND_NOTE, 'a seat is its own actor');
  assert.equal(call('bg1', bg, { agent: 'a1' }).context, '', 'and hears it once too');
  assert.equal(call('bg2', bg).context, shell.BACKGROUND_NOTE, 'a new session hears it again');
  assert.ok(fs.readdirSync(marks).some((f) => f === 'alfred-bg-note-bg1-main') && fs.readdirSync(marks).some((f) => f === 'alfred-bg-note-bg1-a1'), 'one marker per actor, in the hook temp dir');
  const rows = ledgerRows(dir, 'bg1').filter((x) => x.detail && x.detail.branch === 'bg-note');
  assert.deepEqual(rows.map((x) => x.mode), ['probe', 'probe'], 'one probe row per note');
  assert.strictEqual(rows[0]?.kind, 'bg-note', 'the probe row names its kind (item 7)');
  // a marker dir that cannot be written: silent, never a note on every call
  const gone = { ...env, ALFRED_CODE_HOOK_LOG_DIR: path.join(marks, 'missing', 'deeper') };
  const r = run(DISPATCH, { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: bg, session_id: 'bg3', cwd: dir }, { cwd: dir, env: gone });
  assert.equal(r.status, 0);
  assert.ok(!/Background wait/.test(r.stdout), 'no marker, no note');
  // a block still wins: the note rides beside it
  const blocked = run(DISPATCH, { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'git commit -am x', run_in_background: true }, session_id: 'bg4', cwd: dir }, { cwd: dir, env });
  assert.equal(verdictOf(blocked), 'ask', 'the commit gate still blocks');
});
// audit 2026-10-20 C32 (5e550011, 5e550087): the note rode only the first background Bash call, an hour before the Monitor
// whose per-sample lines woke 12 and 35 turns - the first Monitor call of each actor now hears the per-wake rule itself.
test('audit 2026-10-20 C32: the first Monitor call of each actor carries the per-wake note, once, beside the Bash note', () => {
  const dir = project('mon-');
  const marks = fs.mkdtempSync(path.join(TMP, 'marks-'));
  const env = { CLAUDE_PROJECT_DIR: dir, ALFRED_CODE_HOOK_LOG_DIR: marks };
  const call = (session: string, tool: string, input: object, agent?: string) => {
    const r = run(DISPATCH, { hook_event_name: 'PreToolUse', tool_name: tool, tool_input: input, session_id: session, cwd: dir, ...(agent ? { agent_id: agent, agent_type: 'alfred-code:implementer' } : {}) }, { cwd: dir, env });
    let h: HookSpecific = {};
    try { h = JSON.parse(r.stdout).hookSpecificOutput || {}; } catch { h = {}; }
    return { status: r.status, context: h.additionalContext || '' };
  };
  const mon = { command: 'while true; do echo "$(date) $(pgrep -f node | wc -l)"; sleep 30; done', description: 'mem watch' };
  // the shape of 5e550011: a background Bash heard its note first, the Monitor came later
  assert.equal(call('m1', 'Bash', { command: 'npm run build > b.log 2>&1', run_in_background: true }).context, shell.BACKGROUND_NOTE);
  const first = call('m1', 'Monitor', mon);
  assert.equal(first.status, 0, 'a note, never a block');
  assert.equal(first.context, shell.MONITOR_NOTE);
  assert.match(first.context, /every line this command prints wakes a turn/);
  assert.match(first.context, /never a line per sample/);
  assert.match(first.context, /ONE start line/);
  assert.equal(call('m1', 'Monitor', mon).context, '', 'once per actor');
  assert.equal(call('m1', 'Bash', { command: 'npm test > t.log 2>&1', run_in_background: true }).context, '', 'the Bash note stays once too');
  assert.equal(call('m1', 'Monitor', mon, 'a1').context, shell.MONITOR_NOTE, 'a seat is its own actor');
  // the other order: a Monitor first leaves the background Bash note unspent
  assert.equal(call('m2', 'Monitor', mon).context, shell.MONITOR_NOTE);
  assert.equal(call('m2', 'Bash', { command: 'npm test > t.log 2>&1', run_in_background: true }).context, shell.BACKGROUND_NOTE);
  assert.ok(fs.readdirSync(marks).includes('alfred-bg-note-mon-m1-main'), 'its own marker, under the swept prefix');
  const rows = ledgerRows(dir, 'm1').filter((x) => x.detail && x.detail.branch === 'monitor-note');
  assert.deepEqual(rows.map((x) => x.mode), ['probe', 'probe'], 'one probe row per note (main, a1)');
  assert.strictEqual(rows[0]?.kind, 'monitor-note', 'the probe row names its kind (item 7)');
});
test('audit 2026-10-10: an unaddressed sed -i s/// over several lines of its file gets a note naming them', () => {
  const dir = project('sed-');
  fs.writeFileSync(path.join(dir, 'plan.md'), '# plan\n- status: TODO\nx\n- status: TODO\n');
  const r = own(dir, "sed -i '' 's/^- status: TODO$/- status: IN_PROGRESS/' plan.md");
  assert.match(r.context, /has no address and its pattern matches 2 lines of plan\.md \(lines 2, 4\)/, '5e550033');
  assert.equal(own(dir, "sed -i '' '2s/^- status: TODO$/- status: IN_PROGRESS/' plan.md").context, '', 'an addressed command');
  assert.equal(own(dir, "sed -i '' 's/^# plan$/# Plan/' plan.md").context, '', 'one line matches');
  assert.equal(own(dir, "sed -i '' 's/(/[/' plan.md").context, '', 'a pattern that is not a regex in JS is skipped, never thrown');
  assert.match(own(dir, "sed -i .bak 's/^- status: TODO$/- status: DONE/' plan.md").context, /matches 2 lines of plan\.md/, 'a BSD backup suffix');
  assert.match(own(dir, "sed -i '' --expression='s/^- status: TODO$/- status: DONE/' plan.md").context, /matches 2 lines of plan\.md/, 'the long spelling');
  const sedRow = rowsIn(dir).find((x) => x.detail && x.detail.branch === 'sed-multi-match');
  assert.strictEqual(sedRow?.kind, 'sed-multi-match', 'the probe row names its kind (item 7)');
});
test('the sed note counts the file of the folder a cd moved to', () => {
  const dir = project('sed-cd-');
  fs.mkdirSync(path.join(dir, 'pkg'));
  fs.writeFileSync(path.join(dir, 'a.md'), 'foo\nx\nfoo\n');
  fs.writeFileSync(path.join(dir, 'pkg', 'a.md'), 'foo\n');
  fs.writeFileSync(path.join(dir, 'pkg', 'b.md'), 'x\nfoo\nfoo\n');
  const note = (command: string) => own(dir, command).context;
  for (const c of ["cd pkg && sed -i 's/foo/bar/' a.md", "(cd pkg && sed -i 's/foo/bar/' a.md)", 'cd "$SOMEWHERE" && sed -i \'s/foo/bar/\' a.md']) assert.equal(note(c), '', c);
  assert.match(note("cd pkg && sed -i 's/foo/bar/' b.md"), /matches 2 lines of b\.md \(lines 2, 3\)/);
  for (const c of ["(cd pkg; ls); sed -i 's/foo/bar/' a.md", "cd pkg; cd ..; sed -i 's/foo/bar/' a.md", "sed -i 's/foo/bar/' a.md && cd pkg"]) assert.match(note(c), /matches 2 lines of a\.md \(lines 1, 3\)/, c);
  fs.mkdirSync(path.join(dir, 'lib'));
  fs.writeFileSync(path.join(dir, 'lib', 'b.md'), 'foo\nfoo\nfoo\n');
  const inPkg = "cd pkg && sed -i 's/foo/bar/' b.md";
  const inLib = "cd ../lib && sed -i 's/foo/bar/' b.md";
  assert.match(note(`${inPkg}; ${inLib}`), /matches 2 lines of b\.md/, 'the first call, in pkg');
  assert.match(note(`cd lib && sed -i 's/foo/bar/' b.md; cd ../pkg && sed -i 's/foo/bar/' b.md`), /matches 3 lines of b\.md/, 'the first call, in lib');
  assert.match(note(`cd pkg && sed -i 's/foo/bar/' a.md; ${inLib}`), /matches 3 lines of b\.md/, 'the second call, in lib');
  const many = process.hrtime.bigint();
  assert.equal(own(dir, "cd pkg; sed -i s/a/b/ absent.txt; cd ..;".repeat(1500)).status, 0);
  assert.ok(Number(process.hrtime.bigint() - many) / 1e6 < 60_000, 'one folder reader for all of them');
  const start = process.hrtime.bigint();
  own(dir, "sed -i s/a/b/ absent.txt;".repeat(3000));
  assert.ok(Number(process.hrtime.bigint() - start) / 1e6 < 6000, 'one scan for all of them');
});
test('stage 1 A3: a recursive symbol grep in the main session writes no probe row', () => {
  const dir = project('sym-');
  assert.equal(own(dir, 'grep -rn SearchTermNormalizer .').status, 0);
  assert.equal(own(dir, 'grep -rn "cartTotal(" .').status, 0);
  // a dispatcher run past 1,000 ms adds its own 'slow' probe row by design
  assert.deepStrictEqual(rowsIn(dir).filter((x) => x.mode === 'probe' && x.kind !== 'slow'), [], 'the symbol-grep probe is gone');
});
test('audit 2026-10-10: the dispatcher\'s own checks stand down where the stack does - a repo never set up, hook_profile minimal', () => {
  const bare = fs.realpathSync(fs.mkdtempSync(path.join(TMP, 'unset-')));
  git(bare, 'init', '-q');
  assert.equal(own(bare, 'until test -f x; do sleep 1; done', { env: { CLAUDE_PLUGIN_ROOT: PLUGIN_ROOT } }).status, 0, 'never set up');
  const dir = project('min-');
  assert.equal(own(dir, 'until test -f x; do sleep 1; done', { env: { CLAUDE_PLUGIN_OPTION_HOOK_PROFILE: 'minimal' } }).status, 0, 'minimal');
  assert.equal(own(dir, 'echo =====', { env: { SHELL: '/bin/zsh', CLAUDE_PLUGIN_OPTION_HOOK_PROFILE: 'minimal' } }).command, null);
});
// The four own blocks, each by the fixture the older tests use. B5 and B6 name the secret and read guards, whose own
// runs find nothing in these lines.
interface OwnBlock { name: string; branch: string; re: RegExp; guard: string; command: () => string; extra: object }
const OWN_BLOCKS: OwnBlock[] = [
  { name: 'a read-only seat write', branch: 'read-only-seat', re: /read-only seat/, guard: 'shell-guards',
    command: () => 'git reset -q', extra: { agent_id: 'a1', agent_type: 'alfred-code:aspnet-verifier' } },
  { name: 'a foreground wait', branch: 'poll-loop', re: /FOREGROUND wait/, guard: 'shell-guards',
    command: () => 'until grep -q READY run.log; do sleep 5; done', extra: {} },
  { name: 'the runner cap', branch: 'sensitive-runner-cap', re: /more than 4 judged/, guard: 'guard-secret-value',
    command: () => Array.from({ length: 5 }, () => `node "${path.join(HOOKS, 'guard-secret-value.js')}" --with-sensitive -- "true"`).join('; '), extra: {} },
  { name: 'a runner line a guard blocks', branch: 'sensitive-runner', re: /--with-sensitive runner runs/, guard: 'guard-read-whole-file',
    command: () => `node "${path.join(HOOKS, 'guard-secret-value.js')}" --with-sensitive -- "cat big.ts"`, extra: {} },
];
// These fixtures name this repo's guard files by path: the plugin root is the hooks folder, as a loaded plugin's is, so the read
// half leaves them open and the tests judge the own block alone.
function fireOwn(dir: string, block: OwnBlock, session: string, mode?: string) {
  fs.writeFileSync(path.join(dir, 'big.ts'), 'const a = 1;\n'.repeat(500));
  return run(DISPATCH, { ...bashPayload(block.command(), dir), session_id: session, ...block.extra, ...(mode ? { permission_mode: mode } : {}) }, { cwd: dir, env: { CLAUDE_PROJECT_DIR: dir, CLAUDE_PLUGIN_ROOT: HOOKS } });
}
test('own checks ask: a read-only seat write, a foreground wait, the runner cap, a runner line a guard blocks', () => {
  for (const block of OWN_BLOCKS) {
    const dir = project('ownask-');
    const session = `ask-${block.branch}`;
    const res = fireOwn(dir, block, session);
    assert.strictEqual(res.status, 0, `${block.name}: exit 0, the prompt is the answer (${res.stderr})`);
    assert.strictEqual(verdictOf(res), 'ask', block.name);
    assert.match(blockText(res), block.re, `${block.name}: the model text is today's text`);
    assert.ok(blockText(res).startsWith('A guard asked the user about this call: '), block.name);
    assert.match(askText(res), new RegExp(`^alfred-code ${block.guard}: `), `${block.name}: the prompt names the guard`);
    const rows = ledgerRows(dir, session).filter((x) => !x.mode && x.detail && x.detail.branch === block.branch);
    assert.strictEqual(rows.length, 1, `${block.name}: one ledger row, branch ${block.branch}`);
  }
});
test('own checks deny where nobody can answer', () => {
  for (const block of OWN_BLOCKS) {
    const dir = project('owndeny-');
    const session = `deny-${block.branch}`;
    const asked = fireOwn(dir, block, `${session}-ask`);
    const res = fireOwn(dir, block, session, 'dontAsk');
    assert.strictEqual(res.status, 0, block.name);
    assert.strictEqual(verdictOf(res), 'deny', block.name);
    const reason = blockText(res);
    assert.match(reason, block.re, block.name);
    // An own block is a route (guard prompt classes, 2026-12-03): one lead on line 1, then the full text. The runner line's lead is its inner guard's own.
    const [lead, ...rest] = reason.split('\n');
    assert.ok(lead !== undefined, `${block.name}: the reason has a first line`);
    assert.ok(lead.startsWith(ROUTE_LEAD) && lead.length > ROUTE_LEAD.length, `${block.name}: the route lead on line 1 (${lead})`);
    assert.strictEqual(reason.split('\n').filter((line) => line.startsWith(ROUTE_LEAD)).length, 1, `${block.name}: one lead`);
    assert.ok(rest[0]?.startsWith('Blocked: '), `${block.name}: the full text follows the lead`);
    const tail = blockText(asked);
    assert.strictEqual(rest.join('\n'), tail.slice(tail.indexOf(DECLINED) + DECLINED.length), `${block.name}: the deny reason is the ask's full text after its lead, byte for byte`);
    assert.strictEqual(ledgerRows(dir, session).filter((x) => !x.mode && x.detail && x.detail.branch === block.branch).length, 1, `${block.name}: the row is written on a deny too`);
  }
});
// ---- the poll-loop scan is linear and answers as the regex it replaced --------------------------------------------
// The old pattern, kept here as the oracle: on short texts it is fast, so the two are compared on generated commands.
const OLD_LOOP = /(?:^|[\s;&|({]|\bthen\b|\bdo\b|\belse\b)(?:until|while)\s+(?!(?:IFS=\S*\s+)?read\b)[\s\S]*?\bdo\b[\s\S]*?\bsleep\s+[\d.]+[smh]?\b[\s\S]*?\bdone\b/;
test('the poll-loop scan gives the old pattern\'s answer on generated commands', () =>
{
  const parts = ['while', 'until', ' ', '  ', ';', '&', '|', '(', '{', 'x', 'do', 'done', 'sleep', ' 1', ' 2s', ' .5', '5x', 'read', 'IFS=', 'then', 'else', '\n', '[ -f a ]', 'echo hi', 'w'];
  let seed = 7;
  const next = (n: number) => { seed = (seed * 48271) % 2147483647; return seed % n; };
  const pick = (xs: readonly string[]): string => xs[next(xs.length)] ?? '';
  let loops = 0;
  for (let i = 0; i < 20000; i++)
  {
    // a loop's skeleton, each slot kept or swapped for a random part, with random parts between the slots
    const skeleton = [pick(['', ';', '(', 'x']), pick(['while', 'until']), pick([' ', '  ', '\n']), pick(['a', 'read', 'IFS= read', '[ -f a ]']), '; ', 'do', ' ', 'sleep', pick([' 1', ' 2s', ' .5', '5x', ' 1.']), '; ', 'done'];
    const text = skeleton.map((slot) => (next(8) === 0 ? pick(parts) : slot) + (next(6) === 0 ? pick(parts) : '')).join('');
    const want = OLD_LOOP.test(text);
    if (want) loops++;
    assert.strictEqual(shell.pollLoopIn(text), want, JSON.stringify(text));
  }
  assert.ok(loops > 200, `the generator makes loops too (${loops})`);
  for (const [text, want] of [['while true; do sleep 5; done', true], ['until [ -f x ]; do sleep 1m; done', true], ['while read l; do sleep 1; done', false],
    ['while IFS= read -r l; do sleep 1; done', false], ['while  read l; do sleep 1; done', true], ['xwhile a; do sleep 1; done', false], ['while a; do sleep 5x; done', false]] as const)
    assert.strictEqual(shell.pollLoopIn(text), want, text);
});
test('the poll-loop scan stays fast on the long commands that took the old pattern 28 s', () =>
{
  const repeats = 'done; sleep 1;' + ' while x do'.repeat(4500);
  const plain = 'while [ -f a ]; do echo hi; done\n'.repeat(1500);
  for (const text of [repeats, plain])
  {
    const start = process.hrtime.bigint();
    shell.pollLoopIn(text);
    const ms = Number(process.hrtime.bigint() - start) / 1e6;
    // the old pattern took 27,990 ms and 2,055 ms on these; the linear scan takes a few ms, so 1,000 ms leaves room for a loaded machine
    assert.ok(ms < 1000, `${text.length} characters took ${ms.toFixed(0)} ms`);
  }
});
