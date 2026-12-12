// analyze-usage-audit.test.mts - the analyzer defects the usage audit of 2026-10-10 measured, one test per
// defect, each fixture a genericized shape of the transcript rows the audited bundles carried. Every test
// failed on the analyzer before its fix (ANALYZE_USAGE_SCRIPT points the suite at another copy to show it).
// The C07 findings of the same audit are in analyze-usage-audit-c07.test.mts.

import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { T, line, type Row, run, suiteRows, text, usage, write } from './analyze-usage-fixture.mts';
import { isolateHookSuite } from '../scripts/hook-test-env.mts';

// The analyzer reads the runner's hook profile (CLAUDE_PLUGIN_OPTION_HOOK_PROFILE): the suite takes the containment helper
// every hook suite carries.
isolateHookSuite();
const { asst, tool, sh, res, human, said, tmp } = suiteRows('analyze-usage-audit-');

// A pre-rename skill name comes from the manifest's rename map (an old name spelled here would trip the rename guard).
const OLD_SOLVE = (() => {
  const { renamed } = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', 'meta', 'stack-manifest.json'), 'utf8'));
  const old = Object.keys(renamed.skills).find((o) => renamed.skills[o] === 'task-solve' && /^project-/.test(o));
  assert.ok(old, "the manifest's rename map names the project-* skill that task-solve took over");
  return old;
})();

// C02 - Nx check forms. The shapes are the ones 18 audited Nx sessions ran (`nx test <p> --testFile`,
// `run-many -t a,b,c -p <p>`, `affected -t test`, `nx build <p>`, `-t lint test --projects=a,b`), each scored
// 'test 0 / build 0 / lint 0' with its commits unchecked.
test('C02: Nx targets score as test / build / lint, a runner named as an argument does not, and a commit after them is checked', () => {
  const dir = tmp();
  try {
    const rows = [
      asst('m1', T(0), [
        sh('n1', "cd /work/app; npx nx test feature-a --testFile=a.spec.ts 2>&1 | grep -E 'Tests:|FAIL'; echo \"exit $?\""),
        sh('n2', "npx nx run-many -t test,lint,typecheck -p feature-a 2>&1 | grep -E 'Successfully ran|Failed tasks' | head"),
        sh('n3', 'npx nx affected -t test --base=HEAD 2>&1 | tail -6'),
        sh('n4', 'npx nx build consumer 2>&1 | grep -E "ERROR|Successfully"'),
        sh('n5', 'npx nx run-many -t lint test --projects=ui,home,space 2>&1 | head -20'),
        sh('n6', 'npx nx run consumer:test'),
        sh('x1', 'S=/tmp/s; npx nx serve consumer --port 4200 > $S/serve.log 2>&1 &'),
        sh('x2', "grep -o '\"testFile\"' node_modules/@nx/jest/src/executors/jest/schema.json; grep -l jest libs/ui/project.json"),
        sh('p1', 'npx prettier --check libs/a.ts'),
        sh('p2', 'npx prettier --write libs/a.ts'),
        sh('a1', 'node /opt/stack/scripts/agents-md-check.js'),
        // a multi-line quoted script and a comment are text, whatever runner they name
        sh('x3', "f=AGENTS.md && perl -0pi -e '\ns/^old$/npx nx test <project> --testFile=x.spec.ts/m;\ns/a/b/;\n' $f"),
        sh('x4', "echo start # don't; npm test later\nls"),
      ]),
      ...['n1', 'n2', 'n3', 'n4', 'n5', 'n6', 'x1', 'x2', 'p1', 'p2', 'a1', 'x3', 'x4'].map((id) => res(T(1), id, 'ok')),
      asst('m2', T(2), [sh('g1', 'git commit -m done')]),
      res(T(3), 'g1', '[main abc] done'),
    ];
    const { main } = run([write(dir, rows)]);
    const c = main.efficiency.checks;
    assert.strictEqual(c.test.calls, 5, 'n1, n2, n3, n5, n6 - never the serve, never the grep naming jest');
    assert.strictEqual(c.test.scoped, 3, 'a --testFile run, a one-project run-many, a run <p>:test');
    assert.strictEqual(c.test.whole, 2, 'affected, and run-many over three projects');
    assert.strictEqual(c.build.calls, 2, 'the typecheck target and nx build');
    assert.strictEqual(c.lint.calls, 4, 'two run-many lint targets, prettier --check and the stack checker - never prettier --write');
    assert.strictEqual(main.efficiency.commitsChecked, 1);
    assert.deepStrictEqual(main.efficiency.commitsUnchecked, []);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// C02 (5e550008#11): a backgrounded suite writes its verdict to a log; the turn that reads the log has its check.
test('C02: reading the log a backgrounded check wrote is that check\'s result - the green claim beside it is checked', () => {
  const dir = tmp();
  try {
    const rows = [
      human(T(0), 'run the gate'),
      asst('m1', T(1), [sh('b1', 'S=/tmp/scratch; dotnet format App.slnx --verify-no-changes > $S/format.log 2>&1; echo "format_exit=$?" >> $S/format.log; dotnet test App.slnx -v minimal > $S/suite.log 2>&1', { run_in_background: true })]),
      res(T(2), 'b1', 'Command running in background with ID: b1'),
      said('m2', T(3), 'Started the format check and the suite in the background.'),
      human(T(10), 'status?'),
      asst('m3', T(11), [sh('r1', "S=/tmp/scratch; cat $S/format.log | tail -3; tail -5 $S/suite.log")]),
      res(T(12), 'r1', 'format_exit=0\nPassed!  - Failed: 0, Passed: 1650'),
      said('m4', T(13), 'The format check is clean and all 1650 tests pass.'),
      // a log nobody's check wrote is still no evidence
      human(T(20), 'and the other one?'),
      asst('m5', T(21), [sh('r2', 'tail -5 /tmp/other/notes.log')]),
      res(T(22), 'r2', 'whatever'),
      said('m6', T(23), 'The build is green.'),
    ];
    const { main } = run([write(dir, rows)]);
    const e = main.efficiency;
    assert.strictEqual(e.greenClaims, 2);
    assert.deepStrictEqual(e.unverifiedGreenClaims, [T(23)], 'only the claim with no check and no check log behind it');
    assert.strictEqual(e.checkLogReads, 1);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// C03: the GENERATED DOCS table, against the shapes 18 audited sessions used - the stack's own `docs.js` section route,
// a path bound to a variable, a runtime fed the path as argv, an in-place edit, a read of a file (or a folder above it)
// that is not there, another project's docs (by `../`, by absolute path, or relative after a `cd`), and an existence loop.
test('C03: docs.js show/set/where count from their own output; bound, argv, missing, foreign and probed paths read right', () => {
  const dir = tmp();
  try {
    const cwd = '/work/app';
    const at = (row: Row): Row => ({ ...row, cwd });
    const rows = [
      at(asst('m1', T(0), [
        sh('d1', 'node .claude/hooks/docs.js show integrations#five-clients 2>&1 | head -30\nnode .claude/hooks/docs.js show slice-anatomy.md#idioms'),
        sh('d2', 'node .claude/hooks/docs.js where src/Api/Handlers.cs'),
        sh('d3', "node .claude/hooks/docs.js set architecture/ARCHITECTURE.md#known-ceilings <<'EOF'\n## Known ceilings\nEOF\necho \"set_exit=$?\""),
        sh('d4', 'node .claude/hooks/docs.js show nothing-here#x'),
        sh('v1', "cd /work/app; P=.alfred/docs/plans/2026-01-01-plan.md; cat > $P <<'EOF'\n# Plan\nEOF"),
        sh('v2', "P=.alfred/docs/plans/2026-01-01-plan.md; python3 - \"$P\" <<'PY'\nimport sys\np=sys.argv[1]; s=open(p).read()\nopen(p,'w').write(s.replace('a','b'))\nPY"),
        sh('x1', "grep -n '^#' .alfred/docs/code-style/CODE-STYLE.md | head -30"),
        sh('x2', 'cat ../sibling/.alfred/docs/cross-project-tasks/2026-01-01-card.md'),
        sh('x3', 'for p in .alfred/docs/architecture/A.md .alfred/docs/quality/Q.md; do [ -e "$p" ] && echo "$p"; done'),
        sh('x4', 'for p in .alfred/docs/quality/R.md; do cat "$p"; done'),
        sh('x5', 'ls .alfred/docs/plans/2026-01-01-plan.md'),
        tool('r1', 'Read', { file_path: '/work/other/.alfred/docs/plans/theirs.md' }),
        tool('r2', 'Read', { file_path: '/work/app/.alfred/docs/plans/ours.md' }),
        sh('y1', 'ls .alfred/docs/style/ 2>&1; grep -n x .alfred/docs/style/STYLE.md 2>/dev/null'),
        sh('y2', 'cd /work && sed -n 29,40p sibling/.alfred/docs/cross-project-tasks/2026-01-02-card.md'),
        sh('y3', "P=.alfred/docs/plans/2026-01-03-plan.md; sed -i '' 's/a/b/' $P && grep -c b $P"),
        sh('y4', 'cd .claude/worktrees/w1 && cat .alfred/docs/plans/wt.md'),
      ])),
      res(T(1), 'd1', '.alfred/docs/architecture/references/integrations.md line 414\n\n## Five clients\nbody\n\n.alfred/docs/architecture/references/slice-anatomy.md line 12\n\n## Idioms\nbody'),
      res(T(1), 'd2', 'slice-anatomy#idioms - Three handler idioms (1770 chars)\npersistence#bypass - A second bypass (1492 chars)'),
      res(T(1), 'd3', 'wrote architecture/ARCHITECTURE.md#known-ceilings into .alfred/docs/architecture/ARCHITECTURE.md\nset_exit=0'),
      res(T(1), 'd4', 'no such doc file: nothing-here. Known: integrations, slice-anatomy'),
      res(T(1), 'v1', ''),
      res(T(1), 'v2', ''),
      res(T(1), 'x1', 'ugrep: warning: .alfred/docs/code-style/CODE-STYLE.md: No such file or directory'),
      res(T(1), 'x2', '# card'),
      res(T(1), 'x3', '.alfred/docs/architecture/A.md'),
      res(T(1), 'x4', '# R'),
      res(T(1), 'x5', '.alfred/docs/plans/2026-01-01-plan.md'),
      res(T(1), 'r1', 'theirs'),
      res(T(1), 'r2', 'ours'),
      res(T(1), 'y1', 'ls: .alfred/docs/style/: No such file or directory'),
      res(T(1), 'y2', '# card'),
      res(T(1), 'y3', '2'),
      res(T(1), 'y4', '# wt'),
    ];
    const file = write(dir, rows);
    const docs = run([file]).main.docTouches;
    assert.deepStrictEqual(docs['architecture/references/integrations.md'], { reads: 0, writes: 0, bashReads: 1, docsJs: 1 });
    assert.strictEqual(docs['architecture/references/slice-anatomy.md'].bashReads, 1);
    assert.strictEqual(docs['(docs.js where - section lookup)'].bashReads, 1);
    assert.strictEqual(docs['architecture/ARCHITECTURE.md'].bashWrites, 1, 'the set wrote the file it names');
    assert.strictEqual(docs['plans/2026-01-01-plan.md'].bashWrites, 2, 'cat > $P and the argv-fed python write');
    assert.strictEqual(docs['plans/2026-01-01-plan.md'].bashReads, undefined, 'an ls of it is no read');
    assert.ok(!('code-style/CODE-STYLE.md' in docs), 'a read of a file that is not there read nothing');
    assert.ok(!('cross-project-tasks/2026-01-01-card.md' in docs), "another project's card is not this project's doc");
    assert.ok(!('architecture/A.md' in docs) && !('quality/Q.md' in docs), 'an existence loop reads nothing');
    assert.strictEqual(docs['quality/R.md'].bashReads, 1, 'a loop that cats its variable reads');
    assert.ok(!('plans/theirs.md' in docs), "a Read of another project's absolute path is not this project's doc");
    assert.strictEqual(docs['plans/ours.md'].reads, 1);
    assert.ok(!('style/STYLE.md' in docs), 'a read under a folder the result says is missing read nothing');
    assert.ok(!('cross-project-tasks/2026-01-02-card.md' in docs), 'a relative path after cd to the parent is the sibling');
    assert.deepStrictEqual([docs['plans/2026-01-03-plan.md'].bashWrites, docs['plans/2026-01-03-plan.md'].bashReads], [1, undefined], 'sed -i is a write, and a call that writes a doc counts the write');
    assert.strictEqual(docs['plans/wt.md'].bashReads, 1, 'a worktree under the project reads its own docs');
    const md = text([file, '--report-md']);
    assert.match(md, /\| architecture\/references\/integrations\.md \| 0 \| 0 \| 0 \| 1\/0 \(1 by docs\.js\) \|/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// C04: the Session vintage, against an uncompacted session of the current harness - a Skill call's body is an isMeta
// row naming the call in `sourceToolUseID`, a plugin command's expansion carries no `Base directory` line, the harness
// appends the run's ARGUMENTS after the body, a pre-rename skill name, and a stamp the session's own update wrote.
test('C04: vintage reads Skill-call and command bodies from their meta rows, past ARGUMENTS and renames, and dates a mid-session install', () => {
  const dir = tmp();
  try {
    const root = path.join(dir, 'proj');
    const claude = path.join(root, '.claude');
    const skill = (name: string, body: string): void => {
      fs.mkdirSync(path.join(claude, 'skills', name), { recursive: true });
      fs.writeFileSync(path.join(claude, 'skills', name, 'SKILL.md'), `---\nname: ${name}\ndescription: "fixture"\n---\n\n${body}`);
    };
    skill('habit-x', '# Habit\n\nstep one\n\n## A rule added later\n\nrule\n');
    skill('task-solve', '# Solve\n\n## Step one\n\ndo it\n');
    fs.writeFileSync(path.join(claude, 'alfred-code.stamp'), `sha: abcdef1234567890\nversion: 9.9.9\ninstalled: ${T(30).replace('.000', '')}\n`);
    const meta = (ts: string, text: string, extra: Row = {}): Row => ({ type: 'user', timestamp: ts, cwd: root, isMeta: true, message: { content: [{ type: 'text', text }] }, ...extra });
    const cmd = (ts: string, name: string): Row => ({ type: 'user', timestamp: ts, cwd: root, parentUuid: `c-${ts}`, origin: { kind: 'slash_command' }, message: { content: `<command-message>${name}</command-message>\n<command-name>/${name}</command-name>` } });
    const rows = [
      { ...human(T(0), 'go'), cwd: root },
      asst('m1', T(1), [tool('k1', 'Skill', { skill: 'habit-x' })]),
      res(T(2), 'k1', 'Launching skill: habit-x'),
      meta(T(2), `Base directory for this skill: ${claude}/skills/habit-x\n\n# Habit\n\nstep one\n`, { sourceToolUseID: 'k1' }),
      asst('m2', T(3), [tool('k2', 'Skill', { skill: `alfred-code:${OLD_SOLVE}`, args: 'brief' })]),
      res(T(4), 'k2', `Launching skill: alfred-code:${OLD_SOLVE}`),
      meta(T(4), `Base directory for this skill: ${claude}/skills/task-solve\n\n# Solve\n\n## Step one\n\ndo it\n\nARGUMENTS: # pasted brief\n\n## its own heading\n\n${'x'.repeat(4000)}`, { sourceToolUseID: 'k2' }),
      said('m3', T(5), 'ok'),
      cmd(T(10), 'alfred-code:update'),
      meta(T(10), '# Update\n\nrefresh the install\n'),
      cmd(T(20), 'init'),
      meta(T(20), '# Init\n\nwrite a CLAUDE.md\n'),
      meta(T(21), '<local-command-caveat>Caveat: the messages below were generated by the user while running local commands.</local-command-caveat>'),
      cmd(T(22), 'model'),
      said('m4', T(60), 'done'),
    ];
    const file = write(dir, rows);
    const vin = run([file]).inventory.vintage;
    const row = (n: string) => vin.rows.find((r: Row) => r.name === n) || {};
    assert.strictEqual(row('habit-x').how, 'Skill call');
    assert.strictEqual(row('habit-x').verdict, 'DIFFERS - the current source has different sections', 'the loaded body is compared, not reported absent');
    assert.strictEqual(row(`alfred-code:${OLD_SOLVE}`).verdict, 'same', 'the pre-rename name finds task-solve, and the ARGUMENTS block is not the body');
    assert.match(row('alfred-code:update').verdict, /current source unreachable/, "a plugin command's expansion is its loaded body");
    assert.strictEqual(row('alfred-code:update').how, 'slash command');
    assert.ok(!vin.rows.some((r: Row) => r.name === 'init' || r.name === 'model'), "the harness's own commands carry no stack body");
    assert.match(vin.inventoryWhy, /INSTALLED DURING this session at /);
    const md = text([file, '--report-md']);
    assert.match(md, /\| Stack install \| v9\.9\.9 .*INSTALLED DURING this session at .* - rows before it ran on the prior install \|/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// C06: the inventory join. The harness roster spells a plugin seat with its scope and a skill under the name the
// session's release gave it; every use is keyed bare and current. And the standing floor is the first message, which
// carries the session's own opening prompt (5e550053: a ~112k-char slash load inside a '139.4k' install floor).
test('C06: scoped and pre-rename roster names join their uses, preloads follow the seat, and the floor nets out the first prompt', () => {
  const dir = tmp();
  try {
    const root = path.join(dir, 'proj');
    const claude = path.join(root, '.claude');
    fs.mkdirSync(path.join(claude, 'agents'), { recursive: true });
    fs.writeFileSync(path.join(claude, 'agents', 'demo-verifier.md'), '---\nname: demo-verifier\ndescription: fixture\nskills:\n  - demo-preload\n---\n\nbody\n');
    for (const n of ['task-solve', 'demo-preload']) {
      fs.mkdirSync(path.join(claude, 'skills', n), { recursive: true });
      fs.writeFileSync(path.join(claude, 'skills', n, 'SKILL.md'), `---\nname: ${n}\ndescription: fixture\n---\n\n# ${n}\n`);
    }
    const big = (id: string, ts: string, ctx: number, content: unknown[]): Row => ({ ...asst(id, ts, content), message: { id, model: 'claude-sonnet-5', usage: usage(1, 0, ctx, 5), content } });
    const rows = [
      { ...human(T(0), '/task-solve the brief'), cwd: root },
      { type: 'user', timestamp: T(0), cwd: root, isMeta: true, message: { content: [{ type: 'text', text: '# Solve\n' + 'x'.repeat(20000) }] } },
      { type: 'attachment', timestamp: T(0), attachment: { type: 'skill_listing', isInitial: true, names: [`alfred-code:${OLD_SOLVE}`, 'demo-preload'], content: '' } },
      { type: 'attachment', timestamp: T(0), attachment: { type: 'agent_listing_delta', isInitial: true, addedTypes: ['alfred-code:demo-verifier'], removedTypes: [], addedLines: [] } },
      big('m1', T(1), 30000, [tool('k1', 'Skill', { skill: `alfred-code:${OLD_SOLVE}` })]),
      res(T(2), 'k1', 'Launching skill'),
      big('m2', T(3), 31000, [tool('a1', 'Agent', { subagent_type: 'alfred-code:demo-verifier', description: 'verify', prompt: 'check it' })]),
      res(T(4), 'a1', 'verified'),
      { ...said('m3', T(5), 'done'), message: { id: 'm3', model: 'claude-sonnet-5', usage: usage(1, 0, 32000, 5), content: [{ type: 'text', text: 'done' }], stop_reason: 'end_turn' } },
    ];
    const file = write(dir, rows);
    // a plugin-served seat with no definition on disk: its preloads are isMeta rows spelled like a slash turn
    const sub = path.join(dir, 'session', 'subagents');
    fs.mkdirSync(sub, { recursive: true });
    fs.writeFileSync(path.join(sub, 'agent-s1.meta.json'), JSON.stringify({ agentType: 'alfred-code:other-seat' }));
    fs.writeFileSync(path.join(sub, 'agent-s1.jsonl'), [
      { type: 'user', timestamp: T(3), message: { content: 'review it' } },
      { type: 'user', timestamp: T(3), isMeta: true, message: { content: [{ type: 'text', text: '<command-message>demo-preload</command-message>\n<command-name>demo-preload</command-name>\n<skill-format>true</skill-format>' }, { type: 'text', text: 'Base directory for this skill: x\n\n# demo-preload\n' }] } },
      asst('s1', T(4), [{ type: 'text', text: 'ok' }]),
    ].map(line).join(''));
    const { inventory } = run([file]);
    const row = (list: Row[], n: string | undefined) => list.find((r) => r.name === n);
    assert.strictEqual(row(inventory.agents, 'demo-verifier')?.used, 'yes', 'the dispatched seat joins its roster row');
    assert.strictEqual(row(inventory.agents, 'alfred-code:demo-verifier'), undefined, 'no scoped twin left unused');
    assert.strictEqual(row(inventory.skills, 'task-solve')?.used, 'yes', 'the pre-rename roster name joins the run');
    assert.strictEqual(row(inventory.skills, OLD_SOLVE), undefined, 'no pre-rename twin left unused');
    assert.deepStrictEqual(row(inventory.skills, 'demo-preload')?.how, ['preloaded via alfred-code:demo-verifier x1', 'preloaded via alfred-code:other-seat x1'],
      "a frontmatter preload follows the dispatch, and a seat's own preload row is a preload, never a slash command");
    const out = text([file]);
    assert.match(out, /standing inventory ~30\.0k tok\/msg/);
    assert.match(out, /of which ~5\.0k is the session's own first prompt .* the install's floor is ~25\.0k/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// C23: docs-session's first-change hold opens 'Docs not read yet', carries neither 'Blocked' nor 'Do NOT retry', and
// landed in the TOOLS errors column and no denials-by-hook row (5e550066, 5e550044, 5e550065, 5e550008).
test('C23: a result opening with the harness PreToolUse hook-error prefix is a hook block, joined to its ledger row', () => {
  const dir = tmp();
  try {
    const sid = '22222222-3333-4444-8555-666666666666';
    const rows = [
      human(T(0), 'write it'),
      asst('m1', T(1), [tool('w1', 'Write', { file_path: '/p/src/a.ts', content: 'x' }), sh('b1', 'false', { description: 'Fail on purpose' })]),
      res(T(2), 'w1', 'PreToolUse:Write hook error: Docs not read yet in this session. Read the section first.', true),
      res(T(2), 'b1', 'Exit code 1', true),
    ];
    const file = write(dir, rows, `${sid}.jsonl`);
    const blocks = path.join(dir, 'hook-blocks');
    fs.mkdirSync(blocks);
    fs.writeFileSync(path.join(blocks, `${sid}.jsonl`), line({ ts: T(2), hook: 'docs-session.js', event: 'PreToolUse', tool: 'Write', reason: 'docs not read' }));
    const { main } = run([file, '--hook-blocks', blocks]);
    assert.deepStrictEqual([main.toolCalls.Write.hookBlocks, main.toolCalls.Write.errors], [1, 0], 'a hold, not an error');
    assert.strictEqual(main.toolCalls.Bash.errors, 1, 'a plain failure is still an error');
    assert.strictEqual(main.denialsByHook['(unattributed)'], 1);
    assert.match(text([file, '--hook-blocks', blocks]), /joined by ledger timestamp \(within \d+ms\): docs-session\.js×1/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// C16: a red run the test-first method meant (5e550067: 'Run the mapper unit tests expecting the new ordering test
// red', habits-test-first loaded before it) was printed as a root-cause streak 'loaded after the fix'. It is intended
// red, outside the streak count - only with the method in context (loaded earlier, or preloaded by the seat) and a
// description that expects red.
test('C16: a red run expected red inside a test-first window is intended red, not a root-cause streak', () => {
  const dir = tmp();
  try {
    const sid = '33333333-4444-4555-8666-777777777777';
    const red = 'Exit code 1\nFailed! - Failed: 1';
    const edit = (id: string, f: string): Row => tool(id, 'Edit', { file_path: f, old_string: 'a', new_string: 'b' });
    const file = write(dir, [
      asst('m1', T(0), [tool('k1', 'Skill', { skill: 'alfred-code:habits-test-first' })]), res(T(1), 'k1', 'ok'),
      asst('m2', T(2), [sh('r1', 'npm test', { description: 'Run the mapper tests expecting the new ordering test red' })]), res(T(3), 'r1', red, true),
      asst('m3', T(4), [edit('e1', 'src/mapper.js')]), res(T(5), 'e1', 'ok'),
      asst('m4', T(6), [sh('r2', 'npm test', { description: 'Run the suite expecting no failures' })]), res(T(7), 'r2', red, true),
      asst('m5', T(8), [edit('e2', 'src/other.js')]), res(T(9), 'e2', 'ok'),
    ], `${sid}.jsonl`);
    const sub = path.join(dir, sid, 'subagents');
    fs.mkdirSync(sub, { recursive: true });
    const seat = (name: string, rows: unknown[]): void => fs.writeFileSync(path.join(sub, `agent-${name}.jsonl`), rows.map(line).join(''));
    // a seat without the method in context: its 'expecting red' is still a streak
    seat('a1', [asst('s1', T(10), [sh('x1', 'npm test', { description: 'Run it expecting red' })]), res(T(11), 'x1', red, true), asst('s2', T(12), [edit('x2', 'src/b.js')]), res(T(13), 'x2', 'ok')]);
    // a seat whose definition preloads the method
    seat('a2', [asst('s3', T(14), [sh('y1', 'dotnet test', { description: 'Run the new test, expecting it to fail' })]), res(T(15), 'y1', red, true), asst('s4', T(16), [edit('y2', 'src/c.cs')]), res(T(17), 'y2', 'ok')]);
    const probe = (id: string, extra?: Row): string => line({ ts: T(3), hook: 'guard-stop-contract.js', event: 'PostToolUse', tool: 'Bash', mode: 'probe', kind: 'root-cause',
      reason: 'probe: a red test run - logged, nothing injected', detail: { run: 'npm test', key: 'npm test', tool_use_id: id, agent: null, agent_type: null, ...(extra || {}) } });
    const blocks = path.join(dir, 'hook-blocks');
    fs.mkdirSync(blocks);
    fs.writeFileSync(path.join(blocks, `${sid}.jsonl`), [probe('r1'), probe('r2'), probe('x1', { agent: 'a1' }), probe('y1', { agent: 'a2', agent_type: 'alfred-code:aspnet-implementer' })].join(''));
    const { hookBlocks } = run([file, '--hook-blocks', blocks]);
    assert.deepStrictEqual(hookBlocks.rootCause, { streaks: 2, beforeFix: 0, inContext: 0, preloaded: 0, afterFix: 0, missed: 2, noFix: 0, unmatched: 0, intended: 2, testFirstRed: 0 });
    assert.match(text([file, '--hook-blocks', blocks]), /ROOT CAUSE \(probe\): 2 red streak\(s\) - .*, 2 MISSED, .*; 2 intended red \(expected red after habits-test-first, not counted\)/);
    assert.match(text([file, '--hook-blocks', blocks, '--report-md']), /\| root cause \| 2 \| 0 \| 0 \| 0 \| 0 \| 2 \| 0 \| 0 \| 2 \|/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// C16 (T1 cross-track, 5e550023): a red-first run the hook logs apart as `test-first-red` is counted beside ROOT CAUSE,
// so a low MISSED is read with the method's own red runs in view - even in a session with no streak row at all.
test('C16: the test-first red runs the hook logged apart print beside ROOT CAUSE', () => {
  const dir = tmp();
  try {
    const sid = '44444444-5555-4666-8777-888888888888';
    const file = write(dir, [asst('m1', T(0), [sh('r1', 'npm test', { description: 'Run the new test, expecting red' })]), res(T(1), 'r1', 'Exit code 1\nFailed! - Failed: 1', true)], `${sid}.jsonl`);
    const tfr = (id: string): string => line({ ts: T(1), hook: 'guard-stop-contract.js', event: 'PostToolUse', tool: 'Bash', mode: 'probe', kind: 'test-first-red',
      reason: 'probe: a test-first red test run - the method working, logged apart from root-cause', detail: { tool_use_id: id } });
    const blocks = path.join(dir, 'hook-blocks');
    fs.mkdirSync(blocks);
    fs.writeFileSync(path.join(blocks, `${sid}.jsonl`), [tfr('r1'), tfr('r2')].join(''));
    const { hookBlocks } = run([file, '--hook-blocks', blocks]);
    assert.strictEqual(hookBlocks.rootCause.testFirstRed, 2);
    assert.strictEqual(hookBlocks.rootCause.streaks, 0);
    assert.match(text([file, '--hook-blocks', blocks]), /ROOT CAUSE \(probe\): 0 red streak\(s\) - .*; 2 test-first red run\(s\) logged apart \(test-first-red rows, not streaks\)/);
    // over a run of sessions the sum carries it too
    assert.match(text([dir, '--hook-blocks', blocks]), /2 test-first red run\(s\) logged apart/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// C05: a commit that opens its own line of a multi-line call (5e550038, 5e550033, 5e550023: 'git commits 0' over a
// receipted commit). A heredoc message naming the commit verb still counts nothing.
test('C05: a git commit or gh pr merge on a later line of a multi-line call counts; a heredoc body never does', () => {
  const dir = tmp();
  try {
    const rows = [
      asst('m1', T(0), [sh('c1', "cd /work/repo\ngit add src/a.ts src/b.ts\ngit commit -q -F - <<'EOF'\nfix: one\n\ngit commit -m inside-the-message\nEOF\necho \"commit=$?\"")]),
      res(T(1), 'c1', 'commit=0'),
      asst('m2', T(2), [sh('c2', 'cd /work/repo\ngh pr merge 12 --squash')]),
      res(T(3), 'c2', 'merged'),
    ];
    const file = write(dir, rows);
    const { main } = run([file]);
    assert.strictEqual(main.gitCommits, 1);
    assert.strictEqual(main.prMerges, 1);
    assert.match(text([file]), /git commits 1 \(\+1 pr-merge\)/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
