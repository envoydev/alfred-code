// analyze-usage-scorecard.test.mts - the turn-check advice and the scorecard's check, test-run and stop rules.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert';
import { test } from 'node:test';
import { classifyChecks, maskQuotedShell } from '../scripts/analyze-usage-command.mts';
import { sessionsDirOf } from '../scripts/usage-scope.mts';
import { SCRIPT, bash, doneRow, endTurn, line, result, run, scAsst, scBash, scHuman, scT, tmp, toolRes, usage } from './analyze-usage-shared-fixture.mts';

// The analyzer reads these keys from its environment, so a runner's own value would move the numbers the tests pin.
const ANALYZER_ENV_KEYS = ['CLAUDE_CODE_IDLE_COMPACT_MIN_TOKENS', 'CLAUDE_CODE_SESSION_ID', 'CLAUDE_PLUGIN_OPTION_HOOK_PROFILE'];
for (const key of Object.keys(process.env)) if (key.startsWith('ALFRED_CODE_') || ANALYZER_ENV_KEYS.includes(key)) delete process.env[key];

// R5: the Stop build check ships off and turns on 'after a measured week' - the done-gate probe is that
// measurement. Past 3 unexcused unrun claims in the newest 10 sessions, validate and status paste ONE row.
function turnCheckCorpus(counts: string[][], opts: { docsPath?: string; where?: (i: number) => string; settings?: string } = {}) {
  const dir = tmp();
  const sessions = path.join(dir, 'projects');
  const root = path.join(dir, 'proj');
  const docs = opts.docsPath || '.alfred/docs';
  const blocks = path.join(root, docs, 'hook-blocks');
  // 2.8.0: a session's ledger in the data root's statistics/ (opts.where(i) === 'statistics'), else the pre-2.8.0 docs root
  const stats = path.join(root, '.alfred', 'statistics', 'hook-blocks');
  fs.mkdirSync(sessions, { recursive: true });
  fs.mkdirSync(blocks, { recursive: true });
  fs.mkdirSync(stats, { recursive: true });
  counts.forEach((rows, i) => {
    const sid = `s-${String(i).padStart(2, '0')}`;
    const file = path.join(sessions, `${sid}.jsonl`);
    fs.writeFileSync(file, [bash('t1', 'echo'), result('t1')].map(line).join(''));
    // index 0 is the NEWEST session
    const at = new Date(Date.UTC(2026, 8, 25) - i * 3600e3);
    fs.utimesSync(file, at, at);
    if (rows.length) fs.writeFileSync(path.join(opts.where && opts.where(i) === 'statistics' ? stats : blocks, `${sid}.jsonl`), rows.join(''));
  });
  fs.mkdirSync(path.join(root, '.claude'), { recursive: true });
  if (opts.settings !== undefined) fs.writeFileSync(path.join(root, '.claude', 'settings.json'), opts.settings);
  return { sessions, root, blocks };
}
const turnCheck = (c: { root: string; sessions: string }, extra: string[] = [], extraEnv: Record<string, string> = {}) => {
  const env: NodeJS.ProcessEnv = { ...process.env, CLAUDE_CONFIG_DIR: path.join(c.root, 'no-account') };
  delete env.ALFRED_CODE_TURN_CHECK; delete env.ALFRED_CODE_DOCS_PATH; delete env.CLAUDE_PLUGIN_OPTION_HOOK_PROFILE;
  Object.assign(env, extraEnv);
  const args = [SCRIPT, c.sessions, '--turn-check-advice', c.root, ...extra];
  return { json: JSON.parse(execFileSync('node', [...args, '--json'], { encoding: 'utf8', env })), text: execFileSync('node', args, { encoding: 'utf8', env }) };
};
const excused = [doneRow({ rule: 'CLAUDE.md: Do not run the tests.' }), doneRow({ tests: 'none-found' }), doneRow({ outcome: 'ran', run: 'npm test' })];

test('turn-check advice: 2 unexcused unrun claims in the newest 10 sessions stay silent; the rule, no-tests and ran rows never count', () => {
  const { json, text } = turnCheck(turnCheckCorpus([[doneRow({}), ...excused], [doneRow({ skill: true })], [], ...excused.map((r) => [r])]));
  assert.strictEqual(json.unchecked, 2, JSON.stringify(json));
  assert.strictEqual(json.advise, false);
  assert.strictEqual(text, '', 'one under the threshold prints nothing');
});

test('2.8.0 turn-check advice: statistics/hook-blocks is read, and the docs-root ledger of a session not moved yet', () => {
  const { json } = turnCheck(turnCheckCorpus([[doneRow({}), doneRow({})], [doneRow({})]], { where: (i) => (i === 0 ? 'statistics' : 'legacy') }));
  assert.strictEqual(json.unchecked, 3, JSON.stringify(json));
  assert.strictEqual(json.advise, true);
});

test('turn-check advice: exactly 3 prints the one row; 4 prints it too', () => {
  for (const n of [3, 4]) {
    const { json, text } = turnCheck(turnCheckCorpus([Array.from({ length: n }, () => doneRow({})), excused]));
    assert.strictEqual(json.unchecked, n);
    assert.strictEqual(json.advise, true);
    assert.strictEqual(text.trim().split('\n').length, 1, 'ONE row');
    assert.match(text, new RegExp(`^turn-check: advise - ${n} done claims over an edit had nothing run after it in the newest 2 sessions \\(threshold 3 per 10\\): set ALFRED_CODE_TURN_CHECK=1 to run the scoped build check at Stop\\n$`));
  }
});

test('turn-check advice: only the newest 10 sessions count - an 11th, older one is outside the window', () => {
  const counts = Array.from({ length: 11 }, (): string[] => []);
  counts[0] = [doneRow({}), doneRow({})];
  counts[10] = [doneRow({}), doneRow({})];
  const { json, text } = turnCheck(turnCheckCorpus(counts));
  assert.strictEqual(json.sessions, 10);
  assert.strictEqual(json.unchecked, 2, 'the 11th session is out of the window');
  assert.strictEqual(text, '');
});

test('turn-check advice: a project that already set ALFRED_CODE_TURN_CHECK=1 gets no row; a malformed settings file is no setting', () => {
  const over = [[doneRow({}), doneRow({}), doneRow({})]];
  const on = turnCheck(turnCheckCorpus(over, { settings: JSON.stringify({ env: { ALFRED_CODE_TURN_CHECK: '1' } }) }));
  assert.strictEqual(on.json.on, true);
  assert.strictEqual(on.json.advise, false);
  assert.strictEqual(on.text, '');
  const junk = turnCheck(turnCheckCorpus(over, { settings: '{not json' }));
  assert.strictEqual(junk.json.on, false);
  assert.strictEqual(junk.json.advise, true);
});

// T12c (AC22): TURN_CHECK is one of the stack's variables - the advice reads it through the loader, .variables included.
test('--turn-check-advice advises nothing when .variables holds TURN_CHECK=1', () => {
  const c = turnCheckCorpus([[doneRow({}), doneRow({}), doneRow({})]]);
  fs.mkdirSync(path.join(c.root, '.alfred'), { recursive: true });
  fs.writeFileSync(path.join(c.root, '.alfred', '.variables'), 'ALFRED_CODE_TURN_CHECK=1\n');
  const on = turnCheck(c);
  assert.strictEqual(on.json.on, true, JSON.stringify(on.json));
  assert.strictEqual(on.json.advise, false);
  assert.strictEqual(on.text, '');
});

// Matrix F-BOM follow-up (2.1.6, V1): the settings reads behind the advice go through the shared BOM-stripping reader - a BOM'd
// project settings file that already sets ALFRED_CODE_TURN_CHECK=1 read as no setting, so the row advised what was on.
test('turn-check advice: a BOM\'d settings file that sets ALFRED_CODE_TURN_CHECK=1 gets no row, and a BOM plus garbage is no setting (V1)', () => {
  const over = [[doneRow({}), doneRow({}), doneRow({})]];
  const on = turnCheck(turnCheckCorpus(over, { settings: '\uFEFF' + JSON.stringify({ env: { ALFRED_CODE_TURN_CHECK: '1' } }) }));
  assert.strictEqual(on.json.on, true);
  assert.strictEqual(on.json.advise, false);
  assert.strictEqual(on.text, '');
  const junk = turnCheck(turnCheckCorpus(over, { settings: '\uFEFF{not json' }));
  assert.strictEqual(junk.json.on, false);
  assert.strictEqual(junk.json.advise, true);
});

// Review finding 9: under the strict hook profile the Stop build check already runs, so there is nothing to
// advise. A hook reads the profile from its env; a command body's shell has none, so the account settings'
// pluginConfigs answers too: Claude Code writes the option there, and the settings page lists the files it is read from.
test('turn-check advice: the strict hook profile gets no row, from the hook env or the account pluginConfigs', () => {
  const over = [[doneRow({}), doneRow({}), doneRow({})]];
  const env = turnCheck(turnCheckCorpus(over), [], { CLAUDE_PLUGIN_OPTION_HOOK_PROFILE: 'strict' });
  assert.strictEqual(env.json.advise, false, JSON.stringify(env.json));
  assert.strictEqual(env.text, '');
  const c = turnCheckCorpus(over);
  const account = path.join(c.root, 'no-account');
  fs.mkdirSync(account, { recursive: true });
  fs.writeFileSync(path.join(account, 'settings.json'), JSON.stringify({ pluginConfigs: { 'alfred-code@envoydev': { options: { hook_profile: 'strict' } } } }));
  assert.strictEqual(turnCheck(c).text, '', 'the account pluginConfigs says strict');
  fs.writeFileSync(path.join(account, 'settings.json'), JSON.stringify({ pluginConfigs: { 'alfred-code@envoydev': { options: { hook_profile: 'standard' } } } }));
  assert.match(turnCheck(c).text, /^turn-check: advise/, 'standard still advises');
  // minimal switches the build check off whatever TURN_CHECK says, so advising the key would do nothing
  const minimal = turnCheck(turnCheckCorpus(over), [], { CLAUDE_PLUGIN_OPTION_HOOK_PROFILE: 'minimal' });
  assert.strictEqual(minimal.json.advise, false, JSON.stringify(minimal.json));
  assert.strictEqual(minimal.text, '');
});

// Review finding 10: the command bodies built the project's transcripts folder with `pwd | sed`, which Git
// Bash spells '-c-Users-...' while Claude Code names the folder from the NATIVE path ('C--Users-...'). The
// analyzer derives it itself, from its own cwd, when no folder is passed.
test('sessionsDirOf: the transcripts folder Claude Code names from a native path, a Windows one included', () => {
  assert.strictEqual(sessionsDirOf('C:\\Users\\me\\my repo', '/acct'), path.join('/acct', 'projects', 'C--Users-me-my-repo'));
  assert.strictEqual(sessionsDirOf('/Users/me/my.repo', '/acct'), path.join('/acct', 'projects', '-Users-me-my-repo'));
});

test('turn-check advice: with no folder passed, the project\'s own transcripts folder is derived from the cwd', () => {
  const c = turnCheckCorpus([[doneRow({}), doneRow({}), doneRow({})]]);
  const account = path.join(c.root, 'acct');
  const own = path.join(account, 'projects', fs.realpathSync(c.root).replace(/[^a-zA-Z0-9]/g, '-'));
  fs.mkdirSync(path.dirname(own), { recursive: true });
  fs.renameSync(c.sessions, own);
  const env: NodeJS.ProcessEnv = { ...process.env, CLAUDE_CONFIG_DIR: account };
  delete env.ALFRED_CODE_TURN_CHECK; delete env.ALFRED_CODE_DOCS_PATH; delete env.CLAUDE_PLUGIN_OPTION_HOOK_PROFILE; delete env.CLAUDE_CODE_SESSION_ID;
  const text = execFileSync('node', [SCRIPT, '--turn-check-advice', '.'], { encoding: 'utf8', env, cwd: c.root });
  assert.match(text, /^turn-check: advise - 3 done claims/);
});

test('turn-check advice: the ledger is found under the project\'s own docs root, and a missing corpus prints nothing', () => {
  const c = turnCheckCorpus([[doneRow({}), doneRow({}), doneRow({})]], { docsPath: 'notes/gen', settings: JSON.stringify({ env: { ALFRED_CODE_DOCS_PATH: 'notes/gen' } }) });
  assert.strictEqual(turnCheck(c).json.unchecked, 3, 'read from notes/gen/hook-blocks');
  const gone = { ...c, sessions: path.join(c.root, 'no-such-dir') };
  const out = turnCheck(gone);
  assert.strictEqual(out.json.sessions, 0);
  assert.strictEqual(out.text, '');
});
const scRead = (id: string, file: string) => ({ type: 'tool_use', id, name: 'Read', input: { file_path: file } });

test("scorecard: a cache miss uses Claude Code's own rule, and the first request after a compaction is an expected rebuild", () => {
  const dir = tmp();
  const file = path.join(dir, 'session.jsonl');
  fs.writeFileSync(file,
    scAsst('m1', scT(0), usage(10, 100000, 0, 5), []) +
    scAsst('m2', scT(1), usage(10, 500, 100000, 5), []) +          // read everything m1 cached: continuous
    scAsst('m3', scT(2), usage(10, 90000, 20000, 5), []) +         // re-processed 80.5k of 100.5k: a MISS
    line({ type: 'system', timestamp: scT(3), compactMetadata: { trigger: 'auto', preTokens: 110000, postTokens: 30000 } }) +
    line({ type: 'user', timestamp: scT(3), isCompactSummary: true, message: { content: 'summary' } }) +
    scAsst('m4', scT(4), usage(10, 30000, 0, 5), []) +             // the rebuild after the compaction: EXPECTED
    scAsst('m5', scT(5), usage(10, 100, 30000, 5), []),            // continuous again
  );
  const { main } = run([file]);
  const e = main.efficiency;
  assert.strictEqual(e.cacheMisses, 1);
  assert.strictEqual(e.cacheMissTokens, 90000);
  assert.strictEqual(e.cacheMissAt[0].reprocessed, 80500);
  assert.strictEqual(e.expectedRebuilds, 1);
  assert.strictEqual(e.expectedRebuildTokens, 30000);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('scorecard: build-dir reads and post-compaction re-reads are counted on both routes, once per file per compaction', () => {
  const dir = tmp();
  const file = path.join(dir, 'session.jsonl');
  fs.writeFileSync(file,
    scAsst('m1', scT(0), usage(1, 0, 100, 5), [scRead('t1', 'src/a.cs'), scRead('t2', 'node_modules/x/index.js'), scBash('t3', 'cat dist/main.js'), scBash('t4', "sed -n '1,20p' src/b.cs")]) +
    toolRes(scT(1), 't1', 'a'.repeat(400)) + toolRes(scT(1), 't2', 'b'.repeat(800)) + toolRes(scT(1), 't3', 'c'.repeat(200)) + toolRes(scT(1), 't4', 'd'.repeat(100)) +
    line({ type: 'system', timestamp: scT(2), compactMetadata: { trigger: 'auto' } }) +
    line({ type: 'user', timestamp: scT(2), isCompactSummary: true, message: { content: 'summary' } }) +
    scAsst('m2', scT(3), usage(1, 0, 100, 5), [scRead('t5', 'src/a.cs'), scRead('t6', 'src/c.cs'), scBash('t7', 'head -n 5 src/b.cs'), scRead('t8', 'src/a.cs')]) +
    toolRes(scT(4), 't5', 'a'.repeat(400)) + toolRes(scT(4), 't6', 'e'.repeat(300)) + toolRes(scT(4), 't7', 'd'.repeat(50)) + toolRes(scT(4), 't8', 'a'.repeat(400)),
  );
  const { main } = run([file]);
  const e = main.efficiency;
  assert.strictEqual(e.buildDirReads.calls, 2, 'the Read and the cat under a build dir');
  assert.strictEqual(e.buildDirReads.chars, 1000);
  assert.strictEqual(e.buildDirReads.paths['node_modules/x/index.js'], 800);
  assert.deepStrictEqual(e.compactionRereads, [{ ts: scT(2), candidates: 4, files: 2, chars: 450 }], 'a.cs once (its second post-compaction read is not a second re-read), b.cs via head');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('scorecard: test runs split scoped from whole-suite, and a commit is checked only when a check sat within the window', () => {
  const dir = tmp();
  const file = path.join(dir, 'session.jsonl');
  let body = '';
  body += scAsst('m1', scT(0), usage(1, 0, 100, 5), [scBash('c1', 'dotnet test --filter FullyQualifiedName~Foo'), scBash('c2', 'dotnet test'), scBash('c3', 'npm run build')]);
  body += toolRes(scT(1), 'c1', 'x'.repeat(300)) + toolRes(scT(1), 'c2', 'y'.repeat(5000)) + toolRes(scT(1), 'c3', 'z'.repeat(100));
  body += scAsst('m2', scT(2), usage(1, 0, 100, 5), [scBash('g1', 'git commit -m first')]) + toolRes(scT(3), 'g1', '[main abc] first');
  // 45 unrelated calls push the last check out of the 40-call window
  const filler = []; for (let i = 0; i < 45; i++) filler.push(scBash(`f${i}`, `echo ${i}`));
  body += scAsst('m3', scT(4), usage(1, 0, 100, 5), filler);
  for (let i = 0; i < 45; i++) body += toolRes(scT(5), `f${i}`, String(i));
  body += scAsst('m4', scT(6), usage(1, 0, 100, 5), [scBash('g2', 'git commit -m second')]) + toolRes(scT(7), 'g2', '[main def] second');
  // the check and the commit in ONE call: checked
  body += scAsst('m5', scT(8), usage(1, 0, 100, 5), [scBash('g3', 'npm test -- src/a.spec.ts && git commit -m third')]) + toolRes(scT(9), 'g3', '12 passed\n[main ghi] third');
  fs.writeFileSync(file, body);
  const { main } = run([file]);
  const e = main.efficiency;
  assert.deepStrictEqual(e.checks.test, { calls: 3, chars: 300 + 5000 + '12 passed\n[main ghi] third'.length, scoped: 2, whole: 1 });
  assert.strictEqual(e.checks.build.calls, 1);
  assert.strictEqual(main.gitCommits, 3);
  assert.strictEqual(e.commitsChecked, 2);
  assert.deepStrictEqual(e.commitsUnchecked, [scT(6)]);
  fs.rmSync(dir, { recursive: true, force: true });
});

// Usage audit 2026-11-03 U02: a consuming project ran its own suites as `node <suite>.test.cjs` (66 runs), and with no
// arm for them the scorecard read 0 test runs and 7 backed green claims as unverified.
test('U02: node <suite>.test.[cm]?js and node --test forms score as test runs; a plain script or a syntax check does not', () => {
  const checks = (cmd: string) => classifyChecks(maskQuotedShell(cmd), cmd, new Map()).kinds;
  for (const cmd of ['node mobile.test.cjs', 'PAGE=stage-ui node mobile.test.cjs', 'timeout 300 node tests/guide-access.test.cjs 2>&1 | tail -5',
    'cd tests && node ./typing.test.mjs', 'node --unhandled-rejections=strict scripts/a.test.js', 'node --test-concurrency=1 --test scripts/a.test.js']) {
    assert.deepStrictEqual(checks(cmd), [{ kind: 'test', scoped: true }], cmd);
  }
  for (const cmd of ['node --test', 'node --experimental-test-coverage --test']) {
    assert.deepStrictEqual(checks(cmd), [{ kind: 'test', scoped: false }], cmd);
  }
  for (const cmd of ['node server.js', 'node scripts/test.js', 'node -c mobile.test.cjs', 'node --check a.test.js', 'node -e "require(1)" a.test.cjs',
    'node mobile.test.cjs.bak', 'cat mobile.test.cjs', 'grep -n x mobile.test.cjs']) {
    assert.deepStrictEqual(checks(cmd), [], cmd);
  }
});

// Node runs a TypeScript suite by type stripping, and this repo's own lint is `lint-skills.mts`: neither scored as a check.
test('a TypeScript suite run by node scores as a test run, and the stack\'s own lint as lint', () => {
  const checks = (cmd: string) => classifyChecks(maskQuotedShell(cmd), cmd, new Map()).kinds;
  for (const cmd of ['node tests/a.test.mts', 'node a.test.ts', 'node b.test.cts 2>&1 | tail -5']) {
    assert.deepStrictEqual(checks(cmd), [{ kind: 'test', scoped: true }], cmd);
  }
  assert.deepStrictEqual(checks('for f in tests/*.test.mts; do node "$f"; done'), [{ kind: 'test', scoped: false }], 'a loop over a glob runs the suite');
  assert.deepStrictEqual(checks('node scripts/lint-skills.mts').map((k) => k.kind), ['lint']);
  assert.deepStrictEqual(checks('node src/server.ts'), []);
});

// Audit 2026-11-03 m1: a node flag whose value is the next word (`-r ts-node/register`) ended the flag run, so the suite
// file after it read as the flag's value and the run as no test.
test('m1: a node flag taking the next word', () => {
  const checks = (cmd: string) => classifyChecks(maskQuotedShell(cmd), cmd, new Map()).kinds;
  for (const cmd of ['node -r ts-node/register a.test.js', 'node --env-file .env a.test.js', 'node --import tsx a.test.js', 'node --require ./setup.js --test scripts/a.test.js']) {
    assert.deepStrictEqual(checks(cmd), [{ kind: 'test', scoped: true }], cmd);
  }
  for (const cmd of ['node -r ts-node/register server.js', 'node --env-file .env -e "1" a.test.js', 'node --import tsx']) {
    assert.deepStrictEqual(checks(cmd), [], cmd);
  }
});

// Usage audit 2026-11-03 U02 (second half): a suite run as a loop over test files, `node "$f"`, or over ssh read as none.
test('U02: a loop over test files, node "$f", and ssh', () => {
  const tests = (cmd: string) => classifyChecks(maskQuotedShell(cmd), cmd, new Map()).kinds.filter((k) => k.kind === 'test');
  for (const cmd of ['for f in scripts/*.test.cjs; do node "$f"; done', 'for t in a.test.js b.test.mjs; do node $t || exit 1; done',
    'for f in tests/*.test.cjs\ndo\n  node "${f}"\ndone', "ssh host 'npm test'", 'ssh -p 2222 ci@box "cd app && npm test"']) {
    assert.strictEqual(tests(cmd).length, 1, cmd);
  }
  assert.deepStrictEqual(tests('for f in scripts/*.test.cjs; do node "$f"; done'), [{ kind: 'test', scoped: false }], 'a loop over a glob runs the suite');
  for (const cmd of ['node "$f"', 'for f in src/*.js; do node "$f"; done', "ssh host 'ls -la'", 'echo ssh host npm test', 'for f in a.test.js; do cat "$f"; done']) {
    assert.deepStrictEqual(tests(cmd), [], cmd);
  }
  // O4 (burn-down 2026-11-04): ssh joins its unquoted words into the remote command, so `ssh host npm test` runs it too;
  // an option that takes a value keeps it (`-p 2222`, `-i key`), a flag does not (`-v`)
  for (const cmd of ['ssh host npm test', 'ssh -p 2222 -v ci@box npm run test', 'ssh -i ~/.ssh/k -p2222 box node --test']) assert.strictEqual(tests(cmd).length, 1, cmd);
  for (const cmd of ['ssh host ls -la', 'ssh -v host', 'ssh -p 2222 box cat test.log']) assert.deepStrictEqual(tests(cmd), [], cmd);
  // Final review m4: the regex backtracked into reading an option's value as the host - `ssh -F cfg pytest` (host
  // `pytest`, no remote command) read as running pytest - and its overlapping option forms took exponential time on a
  // line that fails. ssh's own getopt rules now: a value option takes the rest of its word or the next word, flags group.
  for (const cmd of ['ssh -F cfg pytest', 'ssh -o K0=v user@host', 'ssh -vp 2222 npm', "ssh -o 'ProxyJump a b' host"]) assert.deepStrictEqual(tests(cmd), [], cmd);
  for (const cmd of ['ssh -vp 2222 box npm test', "ssh -o 'ProxyJump a b' box npm test", 'ssh -- box npm test']) assert.strictEqual(tests(cmd).length, 1, cmd);
  const slow = `ssh ${Array(28).fill('-pa').join(' ')} "`;
  const t0 = Date.now();
  assert.deepStrictEqual(tests(slow), []);
  assert.ok(Date.now() - t0 < 1000, `a failing 28-option line took ${Date.now() - t0}ms`);
});

// Usage audit 2026-11-03 U03: every free-text turn after a no-tool end_turn was an unheld-stop candidate, flow or not, and
// a commit whose receipt quoted the checks that ran read as unchecked.
test('U03: unheld stops need an open flow; a probe receipt counts as checked', () => {
  const dir = tmp();
  const free = path.join(dir, 'free.jsonl');
  fs.writeFileSync(free, scHuman(scT(0), 'what is in the readme?') + endTurn('a1', scT(1), 'It describes the install.') + scHuman(scT(2), 'and the license?'));
  assert.deepStrictEqual(run([free]).main.unheldStopCandidates, [], 'no flow open: no candidate');
  const flow = path.join(dir, 'flow.jsonl');
  let body = scHuman(scT(0), '<command-name>/task-solve</command-name>\n<command-args>fix the parser</command-args>');
  body += endTurn('b1', scT(1), 'Which parser do you mean, the CSV one or the JSON one?') + scHuman(scT(2), 'the CSV one');
  body += scAsst('b2', scT(3), usage(1, 0, 100, 5), [{ type: 'tool_use', id: 'e1', name: 'Edit', input: { file_path: '/p/docs/work/plans/x.md', old_string: 'Approved: yes', new_string: 'Approved: yes\nCompleted: 2026-11-03' } }]);
  body += toolRes(scT(4), 'e1', 'ok') + endTurn('b3', scT(5), 'Stamped.') + scHuman(scT(6), 'thanks, now the readme');
  fs.writeFileSync(flow, body);
  assert.deepStrictEqual(run([flow]).main.unheldStopCandidates.map((c: { stopTs: string }) => c.stopTs), [scT(1)], 'inside the flow only, closed by its Completed: stamp');
  const commit = path.join(dir, 'commit.jsonl');
  const receipt = (probe: string) => `node "$R" commit --verified 'the diff' --authorized 'commit it' --probe '${probe}' --format none --findings none && git commit -qm x`;
  body = scHuman(scT(0), 'commit it');
  body += scAsst('c1', scT(1), usage(1, 0, 100, 5), [scBash('k1', receipt('npm test - 12 passed'))]) + toolRes(scT(2), 'k1', 'ok');
  body += scAsst('c2', scT(3), usage(1, 0, 100, 5), [scBash('k2', receipt('NOT RUN - no suite'))]) + toolRes(scT(4), 'k2', 'ok');
  body += scAsst('c3', scT(5), usage(1, 0, 100, 5), [scBash('k3', `printf 'COMMIT-GATE\\nprobe: dotnet test - 40 passed\\n' > .alfred/state/approvals/COMMIT-GATE --probe`)]) + toolRes(scT(6), 'k3', 'ok');
  body += scAsst('c4', scT(7), usage(1, 0, 100, 5), [scBash('k4', 'git commit -qm y')]) + toolRes(scT(8), 'k4', 'ok');
  fs.writeFileSync(commit, body);
  const e = run([commit]).main.efficiency;
  assert.strictEqual(e.commitsChecked, 2, 'the receipt with a probe in the same call, and one written before the commit');
  assert.deepStrictEqual(e.commitsUnchecked, [scT(3)], 'a NOT RUN probe checks nothing');
  fs.rmSync(dir, { recursive: true, force: true });
});

// PF1 (plan 2, Task 6): a plan folder's flow closes on the engine's `complete ok` line in its call's result.
test('PF1: unheld stops close on the plan script\'s complete line, never on a refused complete', () => {
  const dir = tmp();
  const flowWith = (out: string) => {
    let body = scHuman(scT(0), '<command-name>/task-solve</command-name>\n<command-args>fix the parser</command-args>');
    body += scAsst('p1', scT(1), usage(1, 0, 100, 5), [scBash('pc1', "node .claude/hooks/plan-status.js complete --plan csv <<'EOF'\nsuite: npm test - ok\nEOF")]) + toolRes(scT(2), 'pc1', out);
    body += endTurn('p2', scT(3), 'Closed.') + scHuman(scT(4), 'thanks, now the readme');
    return body;
  };
  const closed = path.join(dir, 'closed.jsonl');
  fs.writeFileSync(closed, flowWith('plan-status: complete ok - plan csv (.alfred/docs/work/plans/csv/)\nCompleted: 2026-11-13T10:42Z\n'));
  assert.deepStrictEqual(run([closed]).main.unheldStopCandidates, [], 'the flow is closed by the script');
  const refused = path.join(dir, 'refused.jsonl');
  fs.writeFileSync(refused, flowWith('plan-status: complete refused: task 2 is in_progress'));
  assert.deepStrictEqual(run([refused]).main.unheldStopCandidates.map((c: { stopTs: string }) => c.stopTs), [scT(3)], 'a refused complete closes nothing');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('U02: a green claim after a node <suite>.test.cjs run in the same turn is backed', () => {
  const dir = tmp();
  const file = path.join(dir, 'session.jsonl');
  let body = scHuman(scT(0), 'run the mobile suite');
  body += scAsst('m1', scT(1), usage(1, 0, 100, 5), [scBash('c1', 'PAGE=stage-ui node mobile.test.cjs')]) + toolRes(scT(2), 'c1', 'ALL PASSED');
  body += scAsst('m2', scT(3), usage(1, 0, 100, 5), [{ type: 'text', text: 'The staged mobile suite passed on all 10 devices.' }], { stop_reason: 'end_turn' });
  fs.writeFileSync(file, body);
  const e = run([file]).main.efficiency;
  assert.strictEqual(e.checks.test.calls, 1);
  assert.strictEqual(e.checks.test.scoped, 1);
  assert.strictEqual(e.greenClaims, 1);
  assert.deepStrictEqual(e.unverifiedGreenClaims, [], 'the claim rests on the suite run the classifier now sees');
  fs.rmSync(dir, { recursive: true, force: true });
});
