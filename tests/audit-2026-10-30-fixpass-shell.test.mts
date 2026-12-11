// The final review of the audit-fix branch (2026-10-30) replayed six shell-guard gaps the branch left or opened; fix
// seat FB closes them here, one block per fix, each with its legitimate twin:
// 1. a double-quoted carried line (`--with-sensitive -- "..."`, `bash -c "..."`) was judged as raw text - bash's
//    double-quote escapes (`\"`, `\$`, `\\`, a backtick) never undone, so `"bash -c \"rm -rf ~\""` passed;
// 2. runner spellings the carrier missed - the script through a variable (`node "$G"`), a node option taking a separate
//    value (`--disable-warning X`) - and the RUNNER_LINES_MAX cap that silently stopped judging;
// 3. the variable expander scanned every assignment on each lookup: quadratic, ~10s on a 112KB chain;
// 4. `declare -x` / `-px` / `typeset -x` (and bare `declare`) printed every exported value raw;
// 5. git's own regenerable leftovers (`.git/refs/original`, `.git/worktrees/<name>`, `.git/lfs/tmp`) blocked with no
//    route, a submodule's repo blocked without naming the safe one;
// 6. the print-verb table read a compressor's `-9c` as a file.
// Nothing here runs a dangerous command: each is stdin text to a hook, in mkdtemp folders removed after.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { isolateHookSuite } from '../scripts/hook-test-env.mts';

isolateHookSuite({ ownTmp: true });
delete process.env.CLAUDE_CODE_ENTRYPOINT;

const HOOKS = path.join(import.meta.dirname, '..', 'stack', 'hooks');
const DISPATCH = path.join(HOOKS, 'shell-guards.js');
const GUARD = path.join(HOOKS, 'guard-secret-value.js');
// Loaded after isolateHookSuite: shell-writes loads the hook prelude, which applies the project's variables to process.env as it loads.
const shell = await import('../stack/hooks/shell-writes.mts');
const TMP = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fixpass-shell-')));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));
process.env.CLAUDE_CONFIG_DIR = fs.mkdtempSync(path.join(TMP, 'acct-'));
for (const k of Object.keys(process.env))
  if (/^ALFRED_CODE_/.test(k) || k === 'CLAUDE_PLUGIN_ROOT' || k === 'CLAUDE_PLUGIN_OPTION_HOOK_PROFILE') delete process.env[k];
// Guard prompt classes (2026-12-03): the route blocks deny by default; this suite reads the ask mechanics, which guard level 'high' keeps (today's result).
process.env.ALFRED_CODE_GUARD_LEVEL = 'high';
// The runner cases name this repo's guard file by path; the plugin root is the hooks folder, as a loaded plugin's is, so the
// cross-project guard's read half leaves it open.
process.env.CLAUDE_PLUGIN_ROOT = HOOKS;

const git = (dir: string, ...a: string[]) => spawnSync('git', ['-C', dir, ...a], { encoding: 'utf8' });
// A set-up project: a git repo with the install stamp, a credential file and a build log.
function project(prefix: string): string {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(TMP, prefix)));
  git(dir, 'init', '-q', '-b', 'feature');
  git(dir, '-c', 'user.email=t@example.com', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'seed');
  fs.mkdirSync(path.join(dir, '.claude'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.claude', 'alfred-code.stamp'), 'version: 2.0.0\n');
  fs.writeFileSync(path.join(dir, '.env'), `API_TOKEN=${'x0'.repeat(20)}\n`);
  fs.writeFileSync(path.join(dir, 'build.log'), 'log\n');
  return dir;
}
// The dispatcher's verdict on one Bash command: 2 (exit 2), 'deny', 'ask' (the dispatcher's own blocks), 'rewrite' or 0.
function fire(dir: string, command: string) {
  const r = spawnSync(process.execPath, [DISPATCH], {
    input: JSON.stringify({ session_id: 'fb', hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, cwd: dir }),
    encoding: 'utf8', cwd: dir, env: { ...process.env, CLAUDE_PROJECT_DIR: dir },
  });
  let v: 0 | 2 | 'ask' | 'deny' | 'rewrite' = r.status === 2 ? 2 : 0;
  try {
    const o = JSON.parse(r.stdout).hookSpecificOutput || {};
    const decision: unknown = o.permissionDecision;
    if (v === 0 && (decision === 'deny' || decision === 'ask')) v = decision;
    else if (v === 0 && o.updatedInput) v = 'rewrite';
  } catch { /* no JSON */ }
  return { v, out: `${r.stderr}${r.stdout}`, stdout: r.stdout };
}
const runner = (line: string) => `node "${GUARD}" --with-sensitive -- ${line}`;

test('FB 1: a double-quoted carried line is judged as bash hands it on - its \\" \\$ \\\\ escapes undone', () => {
  const texts = (c: string) => shell.carriedScripts(c).map((s) => ({ text: s.text, mapped: s.mapped }));
  // the shared reader: the runner's line and a shell's -c string, dequoted when an escape is in it
  assert.deepStrictEqual(texts(runner('"bash -c \\"rm -rf ~\\""')).filter((s) => s.text.startsWith('bash')), [{ text: 'bash -c "rm -rf ~"', mapped: false }]);
  assert.deepStrictEqual(texts('bash -c "rm -rf \\"\\$HOME\\""'), [{ text: 'rm -rf "$HOME"', mapped: false }]);
  assert.deepStrictEqual(texts('sh -c "a \\\\ b \\`c\\`"'), [{ text: 'a \\ b `c`', mapped: false }]);
  assert.deepStrictEqual(texts('bash -c "echo hi"'), [{ text: 'echo hi', mapped: true }], 'no escape: the span still maps');
  assert.deepStrictEqual(texts('bash -c \'rm -rf \\"x\\"\''), [{ text: 'rm -rf \\"x\\"', mapped: true }], 'single quotes keep every backslash');
  const dir = project('fb1-');
  for (const [c, why] of [
    [runner('"bash -c \\"rm -rf ~\\""'), 'a shell inside the runner, its line escaped'],
    [runner('"cat \\".env\\""'), 'the credential file named in escaped quotes'],
    [runner('"rm -rf \\"\\$HOME\\""'), 'an escaped $HOME the runner\'s shell expands'],
    ['bash -c "rm -rf \\"\\$HOME\\""', 'the same gap in a plain bash -c (it predates the runner)'],
    [runner('\'bash -c "rm -rf ~"\''), 'the single-quoted control'],
  ] satisfies [string, string][]) assert.ok(fire(dir, c).v === 'ask', `${why}: ${c}`);
  // the legitimate use: a stored key in an escaped header still runs, unrewritten
  const ok = fire(dir, runner('"curl -H \\"Authorization: Bearer $API_TOKEN\\" https://example.invalid"'));
  assert.strictEqual(ok.v, 0, ok.out);
  assert.strictEqual(fire(dir, runner('"npm test"')).v, 0, 'a safe line runs');
});

test('FB 2: every runner spelling is carried - a variable script, a node option with a value - and past the cap it blocks', () => {
  const texts = (c: string) => shell.carriedScripts(c).filter((s) => s.runner).map((s) => s.text);
  assert.deepStrictEqual(texts(`G="${GUARD}"; node "$G" --with-sensitive -- "rm -rf ~"`), ['rm -rf ~'], 'the script through a variable');
  assert.deepStrictEqual(texts(`node "$(ls -d ${GUARD} | tail -1)" --with-sensitive -- "cat .env"`), ['cat .env'], 'the script through a substitution');
  for (const opt of ['--disable-warning ExperimentalWarning', '--report-dir /tmp', '--openssl-config /dev/null', '--stack-size 900'])
    assert.deepStrictEqual(texts(`node ${opt} "${GUARD}" --with-sensitive -- "rm -rf ~"`), ['rm -rf ~'], `a node option with a separate value: ${opt}`);
  assert.deepStrictEqual(texts(`node -e "1" x --with-sensitive -- "y"`), [], 'an inline script is the runtime reader\'s');
  assert.deepStrictEqual(texts('node --with-sensitive -- "y"'), [], 'no script word: node itself rejects the flag');
  const dir = project('fb2-');
  for (const [c, why] of [
    [`G="${GUARD}"; node "$G" --with-sensitive -- "rm -rf ~"`, 'a variable script, an rm of home'],
    [`G="${GUARD}"; node "$G" --with-sensitive -- "cat .env"`, 'a variable script, a raw credential read'],
    [`node --disable-warning ExperimentalWarning "${GUARD}" --with-sensitive -- "rm -rf ~"`, '--disable-warning X'],
    [`node --report-dir ${TMP} "${GUARD}" --with-sensitive -- "rm -rf ~"`, '--report-dir X'],
    [`node --openssl-config /dev/null "${GUARD}" --with-sensitive -- "cat .env"`, '--openssl-config X'],
  ] satisfies [string, string][]) assert.ok(fire(dir, c).v === 'ask', `${why}: ${c}`);
  // the cap: four lines are judged; a fifth is never let through unjudged
  const calls = (n: number, last?: string) => Array.from({ length: n }, (_, i) => runner(i === n - 1 && last ? last : '"true"')).join('; ');
  assert.strictEqual(fire(dir, calls(5, '"cat .env"')).v, 'ask', 'four true lines then cat .env');
  const over = fire(dir, calls(5));
  assert.strictEqual(over.v, 'ask', 'five lines: one past the cap blocks');
  assert.match(over.out, /more than 4/, 'the block names the cap');
  assert.strictEqual(fire(dir, calls(4)).v, 0, 'four lines: at the cap, judged and run');
  assert.strictEqual(fire(dir, calls(3)).v, 0, 'three lines: under the cap');
  // a runner nested past the carried-script depth is never let through unjudged
  const wrap = (s: string): string => `sh -c '${s.replace(/'/g, "'\\''")}'`;
  assert.ok(fire(dir, wrap(wrap(wrap(wrap(runner('"true"')))))).v === 'ask', 'a runner four shells deep is an ask, never a pass');
  assert.strictEqual(fire(dir, wrap(runner('"true"'))).v, 0, 'a runner one shell deep runs');
  assert.strictEqual(fire(dir, runner('"npm test"')).v, 0, 'one legitimate call runs');
});

// A copy of `events` that counts each element read: the expander's work on the assignments, a count of work, never time.
function counted<T>(events: T[]) {
  const box = { n: 0 };
  const proxy = new Proxy(events, { get(t, k, r) { if (typeof k === 'string' && /^\d+$/.test(k)) box.n++; return Reflect.get(t, k, r); } });
  return { proxy, box };
}
test('FB 3: the variable expander reads each assignment once per command - linear work, not a scan per lookup', () => {
  const shape = (n: number) => `${'a=$b;b=$a; '.repeat(n)}rm -rf ${'$a '.repeat(n)}`;
  const work = (n: number) => {
    const cmd = shape(n);
    const P = shell.parseShell(cmd);
    const { proxy, box } = counted(P.assignEvents);
    P.assignEvents = proxy;
    const vars = shell.shellVars(P, { cwd: TMP, home: '/home/x' });
    const at = cmd.indexOf('rm -rf');
    for (let i = 0; i < n; i++) vars.expand('$a', at + 7 + i * 3);
    return { reads: box.n, events: proxy.length };
  };
  const small = work(500);
  const big = work(2000);
  assert.ok(small.reads <= 4 * small.events, `500 pairs: ${small.reads} reads of ${small.events} assignments - at most 4 per assignment`);
  assert.ok(big.reads <= 4 * big.events, `2,000 pairs: ${big.reads} reads of ${big.events} assignments`);
  assert.ok(big.reads / small.reads < 6, `4x the command, ${(big.reads / small.reads).toFixed(1)}x the work`);
  // what is resolved is unchanged: the newest literal before the word, a cycle unresolved, a prefix assignment no binding
  const cmd = 'A=/x; A=/y; B=$A/z; C=$D; D=$C; E=/e rm -rf $A $B $C $E';
  const vars = shell.shellVars(shell.parseShell(cmd), { cwd: TMP, home: '/home/x' });
  const at = cmd.indexOf('rm -rf');
  assert.deepStrictEqual(['$A', '$B', '$C', '$E', '~/q'].map((w) => vars.expand(w, at)), ['/y', '/y/z', '$C', '$E', '/home/x/q']);
  assert.strictEqual(vars.expand('$A', cmd.indexOf('A=/y')), '/x', 'a word before the second assignment reads the first');
});

test('FB 3: an 8,000-pair assignment chain over 8,000 rm operands is judged in seconds, not tens', () => {
  const dir = project('fb3-');
  const shape = (n: number) => `${'a=$b;b=$a; '.repeat(n)}rm -rf ${'$a '.repeat(n)}`;
  const timed = (cmd: string) => { const c0 = process.hrtime.bigint(); const r = fire(dir, cmd); return { r, ms: Number(process.hrtime.bigint() - c0) / 1e6 }; };
  const small = timed(shape(800));
  const { r, ms } = timed(shape(8000));
  assert.strictEqual(r.v, small.r.v, 'the 8,000-pair chain gets the verdict of the 800-pair one');
  // 10.2s on the branch tip before the fix; the bound is a sanity bound only - the work count above is the verdict. A
  // loaded machine slows both runs alike, so the bound scales with the 800-pair run (linear work is about 10x it, the old
  // scan per lookup about 100x); 6.2s was seen with five suites running at once (2026-11-19).
  const bound = Math.max(5000, 20 * small.ms);
  assert.ok(ms < bound, `judged in ${Math.round(ms)}ms, bound ${Math.round(bound)}ms (800 pairs: ${Math.round(small.ms)}ms)`);
});

// FB 4 (declare / typeset listings rewritten into the masked env listing) left with the rewrite in swap 1 Task 2:
// above the masker's floor a listing's output comes back masked, and core mode passes the environment raw (ruling 3).

test('FB 5: git\'s own regenerable leftovers may go; a submodule\'s repo, the hooks and the history still block', () => {
  const dir = project('fb5-');
  for (const d of ['refs/original/refs/heads', 'worktrees/old', 'lfs/tmp/x', 'lfs/objects', 'modules/sub', 'hooks'])
    fs.mkdirSync(path.join(dir, '.git', d), { recursive: true });
  for (const c of ['rm -rf .git/refs/original', 'rm -rf .git/refs/original/refs/heads', 'rm -rf .git/worktrees/old', 'rm -rf .git/lfs/tmp',
    'rm -rf .git/lfs/tmp/x', `rm -rf "${dir}/.git/worktrees/old"`])
    assert.strictEqual(fire(dir, c).v, 0, `${c}: git regenerates it`);
  for (const c of ['rm -rf .git', 'rm -rf .git/objects', 'rm -rf .git/hooks', 'rm -rf .git/worktrees', 'rm -rf .git/lfs', 'rm -rf .git/lfs/objects',
    'rm -rf .git/refs', 'rm -rf .git/lfs/tmp/..', 'rm -rf .git/refs/original/../heads'])
    assert.strictEqual(fire(dir, c).v, 'ask', `${c} still blocks`);
  const sub = fire(dir, 'rm -rf .git/modules/sub');
  assert.strictEqual(sub.v, 'ask', 'a submodule\'s own repo holds its unpushed commits');
  assert.match(sub.out, /git submodule deinit -f/, 'the denial names the safe route');
  assert.match(sub.out, /git rm/, 'then git rm');
});

test('FB 6: the print-verb table reads a compressor\'s level cluster (-9c) as flags', () => {
  assert.deepStrictEqual(shell.printedFiles('gzip', ['-9c', '.env']), { files: ['.env'], bounded: false });
  assert.deepStrictEqual(shell.printedFiles('xz', ['-9ec', 'a']), { files: ['a'], bounded: false });
  assert.deepStrictEqual(shell.printedFiles('zstd', ['-19', '-c', 'a']), { files: ['a'], bounded: false });
  assert.strictEqual(shell.printedFiles('gzip', ['-9', 'a']), null, 'a level alone writes a file: no print');
  assert.deepStrictEqual(shell.printedFiles('join', ['-1', '2', 'a', 'b']), { files: ['a', 'b'], bounded: false }, 'join keeps its own digits rule');
  const dir = project('fb6-');
  assert.strictEqual(fire(dir, 'gzip -9c ./build.log > out.gz').v, 0, 'a clean file compressed to a file');
  assert.strictEqual(fire(dir, 'gzip -9c .env | zcat').v, 'ask', 'the credential file through a level cluster: named, so refused where no masker runs');
});
