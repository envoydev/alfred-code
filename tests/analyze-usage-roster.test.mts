// analyze-usage-roster.test.mts - credential masking, interrupts, tool errors, skill stamps and the session's own roster
// folded into the on-disk inventory.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert';
import { test } from 'node:test';
import { PEM_PRIVATE, SECRET_SHAPE } from '../scripts/credential-shapes.mts';
import { PEM_PRIVATE_G, SECRET_SHAPE_G } from '../scripts/analyze-usage/constants.mts';
import { SCRIPT, bash, defined, fixture, invAsst, invRow, line, result, run, tmp, usage, use } from './analyze-usage-shared-fixture.mts';

// The analyzer reads these keys from its environment, so a runner's own value would move the numbers the tests pin.
const ANALYZER_ENV_KEYS = ['CLAUDE_CODE_IDLE_COMPACT_MIN_TOKENS', 'CLAUDE_CODE_SESSION_ID', 'CLAUDE_PLUGIN_OPTION_HOOK_PROFILE'];
for (const key of Object.keys(process.env)) if (key.startsWith('ALFRED_CODE_') || ANALYZER_ENV_KEYS.includes(key)) delete process.env[key];

test('tool arguments are masked by credential SHAPE before any renderer prints them', () => {
  // The TOOLS side prints what a call ASKED FOR, so a Grep pattern that was a live token reached
  // the report and, through it, the bundle written under the project's docs path.
  const dir = tmp();
  const token = `ghp_${'A1b2C3d4E5f6G7h8I9j0'}kLmN`;
  const gitlab = `glpat-${'xY'.repeat(10)}`;
  const file = fixture(dir, [
    { type: 'assistant', timestamp: '2026-07-15T07:00:00.000Z', message: { id: 'm1', model: 'claude-sonnet-5', usage: usage(1, 0, 10, 1), content: [{ type: 'tool_use', id: 'g1', name: 'Grep', input: { pattern: token } }] } },
    { type: 'user', timestamp: '2026-07-15T07:00:01.000Z', message: { content: [{ type: 'tool_result', tool_use_id: 'g1', content: 'x'.repeat(400) }] } },
    { type: 'assistant', timestamp: '2026-07-15T07:00:02.000Z', message: { id: 'm2', model: 'claude-sonnet-5', usage: usage(1, 0, 10, 1), content: [{ type: 'tool_use', id: 'b1', name: 'Bash', input: { command: `curl -H "PRIVATE-TOKEN: ${gitlab}" https://example.invalid` } }] } },
    { type: 'user', timestamp: '2026-07-15T07:00:03.000Z', message: { content: [{ type: 'tool_result', tool_use_id: 'b1', content: 'y'.repeat(600) }] } },
  ]);
  const { main } = run([file]);
  const labels = main.topResults.map((r: { label: string }) => r.label).join(' | ');
  assert.ok(!labels.includes(token), 'the GitHub token is not in the dump');
  assert.ok(!labels.includes(gitlab), 'and neither is the GitLab one');
  assert.match(labels, /<redacted credential \(\d+ chars\)>/, 'the row still says a credential was the argument');
  const md = execFileSync('node', [SCRIPT, file, '--report-md'], { encoding: 'utf8' });
  assert.ok(!md.includes(token) && !md.includes(gitlab), 'and no renderer prints it either');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('the masking shapes are the credential shapes the guard judges by, with the global flag', () => {
  assert.strictEqual(SECRET_SHAPE_G.source, SECRET_SHAPE.source);
  assert.strictEqual(PEM_PRIVATE_G.source, PEM_PRIVATE.source);
  assert.ok(SECRET_SHAPE_G.global && PEM_PRIVATE_G.global);
});

test('interrupts are counted on the parsed row, never on the raw line', () => {
  // Measured across one project's transcripts: 6 genuine interrupts against 7 raw-line hits, and
  // none of the 7 was one - the marker travels inside tool results and queued-command records.
  const dir = tmp();
  const file = fixture(dir, [
    bash('t1', 'grep interrupted transcript.jsonl'),
    { type: 'user', timestamp: '2026-07-15T07:00:01.000Z', message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: 'transcript.jsonl:88: [Request interrupted by user]' }] } },
    { type: 'attachment', timestamp: '2026-07-15T07:00:02.000Z', attachment: { type: 'queued_command', prompt: '[Request interrupted by user for tool use]' } },
    { type: 'user', timestamp: '2026-07-15T07:00:03.000Z', parentUuid: 'p9', origin: { kind: 'human' }, message: { content: [{ type: 'text', text: '[Request interrupted by user]' }] } },
  ]);
  const { main } = run([file]);
  assert.strictEqual(main.userInterrupts, 1, 'one real interrupt, not three');
  assert.strictEqual(main.lastInterruptTs, '2026-07-15T07:00:03.000Z');
  fs.rmSync(dir, { recursive: true, force: true });
});

test("a removal's own ls/test tail is not a tool error", () => {
  const dir = tmp();
  const file = fixture(dir, [
    bash('t1', 'rm -rf "$TMP/repo" && ls "$TMP/repo"'),
    { type: 'user', timestamp: '2026-07-15T07:00:01.000Z', message: { content: [{ type: 'tool_result', tool_use_id: 't1', is_error: true, content: 'ls: no such file or directory' }] } },
    bash('t2', 'ls /does/not/exist'),
    { type: 'user', timestamp: '2026-07-15T07:00:02.000Z', message: { content: [{ type: 'tool_result', tool_use_id: 't2', is_error: true, content: 'ls: no such file or directory' }] } },
  ]);
  const { main } = run([file]);
  assert.strictEqual(main.toolCalls.Bash.errors, 1, 'only the unrelated ls is an error');
  assert.strictEqual(main.toolCalls.Bash.rmVerifyTails, 1, '... the verification tail is counted as what it is');
  assert.strictEqual(main.topResults.filter((r: { error?: boolean }) => r.error).length, 1, 'and the results list agrees');
  const txt = execFileSync('node', [SCRIPT, file], { encoding: 'utf8' });
  assert.match(txt, /1 shell call\(s\) ended on an ls\/test verifying an rm/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a test runner counts anywhere in the segment, and a config FILE name does not', () => {
  const dir = tmp();
  const file = fixture(dir, [
    bash('t1', './node_modules/.bin/jest src/foo.test.ts'),
    result('t1'),
    bash('t2', 'CI=1 npx jest --runInBand'),
    result('t2'),
    bash('t3', 'cat jest.config.js'),
    result('t3'),
  ]);
  const { main } = run([file]);
  assert.strictEqual(main.efficiency.checks.test.calls, 2, 'both runs count - the segment-start anchor scored 0');
  assert.strictEqual(main.efficiency.checks.test.scoped, 1, 'the one naming a test file is scoped');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a carried skill stamp ends at the next human turn that does not continue the run', () => {
  const dir = tmp();
  const asst = (id: string, ts: string, skill?: string | null) => ({ type: 'assistant', timestamp: ts, ...(skill ? { attributionSkill: skill } : {}), message: { id, model: 'claude-sonnet-5', usage: usage(1, 0, 100, 5), content: [] } });
  const file = fixture(dir, [
    asst('m1', '2026-07-15T07:00:00.000Z', 'demo-skill'),
    // 'continue' keeps the run going - the stamp survives it
    { type: 'user', timestamp: '2026-07-15T07:01:00.000Z', parentUuid: 'p1', origin: { kind: 'human' }, message: { content: 'continue' } },
    asst('m2', '2026-07-15T07:02:00.000Z', null),
    // a new request is a new phase - the carry stops here
    { type: 'user', timestamp: '2026-07-15T07:03:00.000Z', parentUuid: 'p2', origin: { kind: 'human' }, message: { content: 'now update the README and push the branch' } },
    asst('m3', '2026-07-15T07:04:00.000Z', null),
  ]);
  const { main } = run([file]);
  assert.strictEqual(main.skillAttribution['demo-skill'].msgs, 2, 'the stamped msg plus the one the continuation carried');
  assert.strictEqual(main.skillAttribution['demo-skill'].carriedMsgs, 1);
  assert.strictEqual(main.total.msgs, 3, 'the third message is still counted - it is just not the skill\'s');
  fs.rmSync(dir, { recursive: true, force: true });
});

test("inventory: the session's own roster wins, and a stamp that postdates the session says so", () => {
  const dir = tmp();
  const root = path.join(dir, 'proj');
  const claude = path.join(root, '.claude');
  fs.mkdirSync(path.join(claude, 'skills', 'installed-later'), { recursive: true });
  fs.mkdirSync(path.join(claude, 'rules'), { recursive: true });
  fs.writeFileSync(path.join(claude, 'skills', 'installed-later', 'SKILL.md'), '---\nname: installed-later\ndescription: "fixture"\n---\n\nbody\n');
  fs.writeFileSync(path.join(claude, 'rules', 'baseline-demo.md'), '---\ndescription: always-on\n---\n\nbody\n');
  // the install landed AFTER the session ran - the very drift that reported 44 skills to a session
  // whose own transcript proves `.claude` did not exist
  fs.writeFileSync(path.join(claude, 'alfred-code.stamp'), 'source: x\nref: main\nsha: abcdef1234567890\nversion: 0.9.9\ninstalled: 2026-08-01T00:00:00Z\n');
  const file = path.join(dir, 'session.jsonl');
  fs.writeFileSync(file, [
    line({ type: 'user', timestamp: '2026-07-15T07:00:00.000Z', cwd: root, parentUuid: 'p1', origin: { kind: 'human' }, message: { content: 'go' } }),
    line({ type: 'attachment', timestamp: '2026-07-15T07:00:01.000Z', attachment: { type: 'skill_listing', isInitial: true, skillCount: 2, names: ['roster-skill', 'other-roster-skill'], content: '- roster-skill: fixture\n- other-roster-skill: fixture\n' } }),
    line({ type: 'attachment', timestamp: '2026-07-15T07:00:02.000Z', attachment: { type: 'agent_listing_delta', isInitial: true, addedTypes: ['roster-agent'], removedTypes: [], addedLines: ['- roster-agent: fixture'] } }),
    line(invAsst('m1', '2026-07-15T07:00:10.000Z', [use('t1', 'Skill', { skill: 'roster-skill' })])),
    line({ type: 'user', timestamp: '2026-07-15T07:00:11.000Z', message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }] } }),
  ].join(''));
  const { inventory } = run([file]);
  const names = inventory.skills.map((r: { name: string }) => r.name).sort();
  assert.deepStrictEqual(names, ['other-roster-skill', 'roster-skill'], "the session's own roster is the installed set");
  assert.strictEqual(invRow(inventory.skills, 'installed-later'), undefined, 'a skill installed after the session is not reported as unused by it');
  assert.strictEqual(defined(invRow(inventory.skills, 'roster-skill')).used, 'yes');
  assert.strictEqual(defined(invRow(inventory.agents, 'roster-agent')).used, 'no');
  assert.match(inventory.source.skills_agents_rules, /from the session's own roster/);
  assert.match(inventory.vintage.inventoryWhy, /INSTALLED 2026-08-01T00:00:00Z .*AFTER this session/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('inventory: a `<folder>:<name>` roster copy folds into the on-disk name, and the on-disk count prints beside the total', () => {
  const dir = tmp();
  const root = path.join(dir, 'proj');
  const claude = path.join(root, '.claude');
  fs.mkdirSync(path.join(claude, 'skills', 'typescript'), { recursive: true });
  fs.writeFileSync(path.join(claude, 'skills', 'typescript', 'SKILL.md'), '---\nname: typescript\ndescription: "fixture"\n---\n\nbody\n');
  const file = path.join(dir, 'session.jsonl');
  const listing = (ts: string, names: string[]) => line({ type: 'attachment', timestamp: ts, cwd: root, attachment: { type: 'skill_listing', isInitial: true, skillCount: names.length, names, content: names.map((n) => `- ${n}: fixture\n`).join('') } });
  fs.writeFileSync(file, [
    listing('2026-07-15T07:00:00.000Z', ['typescript', 'init', 'security-review']),
    listing('2026-07-15T07:00:01.000Z', ['sub-folder:typescript']),
  ].join(''));
  const txt = execFileSync('node', [SCRIPT, file], { encoding: 'utf8' });
  assert.ok(!/of 4 installed/.test(txt), `the folder copy is no fourth skill:\n${txt}`);
  assert.match(txt, /SKILLS - used 0 of 3 installed \(1 on disk\)/);
  const { inventory } = run([file]);
  assert.deepStrictEqual(inventory.skills.map((r: { name: string }) => r.name).sort(), ['init', 'security-review', 'typescript']);
  fs.rmSync(dir, { recursive: true, force: true });
});

// The fold's edges: a `<p>:<n>` roster name folds only where a file backs `<n>` and `<p>` is no registered plugin.
function foldFixture(opts: { skills?: string[]; agents?: string[]; onDiskSkill?: string; onDiskAgent?: string }) {
  const dir = tmp();
  const root = path.join(dir, 'proj');
  const claude = path.join(root, '.claude');
  if (opts.onDiskSkill) {
    fs.mkdirSync(path.join(claude, 'skills', opts.onDiskSkill), { recursive: true });
    fs.writeFileSync(path.join(claude, 'skills', opts.onDiskSkill, 'SKILL.md'), `---\nname: ${opts.onDiskSkill}\ndescription: "fixture"\n---\n\nbody\n`);
  }
  if (opts.onDiskAgent) {
    fs.mkdirSync(path.join(claude, 'agents'), { recursive: true });
    fs.writeFileSync(path.join(claude, 'agents', `${opts.onDiskAgent}.md`), `---\nname: ${opts.onDiskAgent}\ndescription: x\n---\n\nbody\n`);
  }
  const file = path.join(dir, 'session.jsonl');
  const rows = [line({ type: 'user', timestamp: '2026-07-15T07:00:00.000Z', cwd: root, parentUuid: 'p1', origin: { kind: 'human' }, message: { content: 'go' } })];
  if (opts.skills) rows.push(line({ type: 'attachment', timestamp: '2026-07-15T07:00:01.000Z', cwd: root, attachment: { type: 'skill_listing', isInitial: true, skillCount: opts.skills.length, names: opts.skills, content: opts.skills.map((n) => `- ${n}: fixture\n`).join('') } }));
  if (opts.agents) rows.push(line({ type: 'attachment', timestamp: '2026-07-15T07:00:02.000Z', cwd: root, attachment: { type: 'agent_listing_delta', isInitial: true, addedTypes: opts.agents, removedTypes: [], addedLines: opts.agents.map((n) => `- ${n}: fixture`) } }));
  fs.writeFileSync(file, rows.join(''));
  return { dir, file };
}
const inventoryNames = (inventory: Record<string, { name: string }[]>, kind: string) => inventory[kind]!.map((r) => r.name).sort();

test('inventory fold: a roster name under a REGISTERED plugin stays a separate item', () => {
  const { dir, file } = foldFixture({ skills: ['typescript', 'demo-plug:typescript'], onDiskSkill: 'typescript' });
  const cfg = path.join(dir, 'cfg');
  fs.mkdirSync(path.join(cfg, 'plugins'), { recursive: true });
  fs.writeFileSync(path.join(cfg, 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'demo-plug@demo-market': [{ scope: 'user', installPath: path.join(dir, 'none'), installedAt: '2026-07-01T00:00:00.000Z' }] } }));
  const out = JSON.parse(execFileSync('node', [SCRIPT, file, '--json'], { encoding: 'utf8', env: { ...process.env, CLAUDE_CONFIG_DIR: cfg } }));
  assert.deepStrictEqual(inventoryNames(out.inventory, 'skills'), ['demo-plug:typescript', 'typescript'], 'the plugin\'s copy is its own item');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('inventory fold: a roster name whose `<n>` is not on disk does not fold', () => {
  const { dir, file } = foldFixture({ skills: ['typescript', 'sub-folder:nothere'], onDiskSkill: 'typescript' });
  const { inventory } = run([file]);
  assert.deepStrictEqual(inventoryNames(inventory, 'skills'), ['sub-folder:nothere', 'typescript']);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('inventory fold: an agent roster name `<folder>:<name>` folds into the on-disk agent', () => {
  const { dir, file } = foldFixture({ agents: ['fixer', 'sub-folder:fixer'], onDiskAgent: 'fixer' });
  const { inventory } = run([file]);
  assert.deepStrictEqual(inventoryNames(inventory, 'agents'), ['fixer'], 'the folder copy is no second agent');
  fs.rmSync(dir, { recursive: true, force: true });
});
