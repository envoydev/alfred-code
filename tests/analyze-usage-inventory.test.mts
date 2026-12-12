// analyze-usage-inventory.test.mts - the inventory against use: every layer, the corpus answer, the text and markdown
// blocks, the glob subset and a nested corpus.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert';
import { test } from 'node:test';
import { globToRe, parseFrontmatter } from '../scripts/analyze-usage-command.mts';
import { SCRIPT, defined, invAsst, invRow, line, run, tmp, use, writeInventory } from './analyze-usage-shared-fixture.mts';

// The analyzer reads these keys from its environment, so a runner's own value would move the numbers the tests pin.
const ANALYZER_ENV_KEYS = ['CLAUDE_CODE_IDLE_COMPACT_MIN_TOKENS', 'CLAUDE_CODE_SESSION_ID', 'CLAUDE_PLUGIN_OPTION_HOOK_PROFILE'];
for (const key of Object.keys(process.env)) if (key.startsWith('ALFRED_CODE_') || ANALYZER_ENV_KEYS.includes(key)) delete process.env[key];

function writeInventoryTranscript(dir: string, root: string, name: string) {
  const file = path.join(dir, name);
  fs.writeFileSync(file, [
    // the transcript's own cwd - the machine that ran it. Present so the resolution is exercised.
    line({ type: 'user', timestamp: '2026-07-15T07:00:00.000Z', cwd: root, parentUuid: 'p1', origin: { kind: 'human' }, message: { content: 'do the thing' } }),
    line(invAsst('m1', '2026-07-15T07:00:10.000Z', [use('t1', 'Skill', { skill: 'alpha-skill' })])),
    line({ type: 'user', timestamp: '2026-07-15T07:00:11.000Z', message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }] } }),
    // the slash route - a skill invoked as a command emits no Skill event at all
    line({ type: 'user', timestamp: '2026-07-15T07:01:00.000Z', parentUuid: 'p2', origin: { kind: 'slash_command' }, message: { content: '<command-name>/beta-skill</command-name>' } }),
    // a harness command must NOT open a skill row
    line({ type: 'user', timestamp: '2026-07-15T07:01:01.000Z', parentUuid: 'p3', origin: { kind: 'slash_command' }, message: { content: '<command-name>/model</command-name>' } }),
    line(invAsst('m2', '2026-07-15T07:02:00.000Z', [use('t2', 'Task', { subagent_type: 'demo-implementer', description: 'build one task' })])),
    line({ type: 'user', timestamp: '2026-07-15T07:02:30.000Z', message: { content: [{ type: 'tool_result', tool_use_id: 't2', content: 'done' }] } }),
    // a governed file touched through a file tool - the glob proxy's input
    line(invAsst('m3', '2026-07-15T07:03:00.000Z', [use('t3', 'Edit', { file_path: `${root}/src/Foo.cs`, old_string: 'a', new_string: 'b' })])),
    line({ type: 'user', timestamp: '2026-07-15T07:03:01.000Z', message: { content: [{ type: 'tool_result', tool_use_id: 't3', content: 'ok' }] } }),
    // the DIRECT attach record the harness writes when it loads the rule
    line({ type: 'attachment', timestamp: '2026-07-15T07:03:02.000Z', attachment: { type: 'nested_memory', path: `${root}/.claude/rules/demo-conventions.md`, displayPath: '.claude/rules/demo-conventions.md', content: { type: 'Project', content: 'body' } } }),
    // guard-read-whole-file's shell-route reminder names its rule, and nothing else does
    line({ type: 'attachment', timestamp: '2026-07-15T07:03:03.000Z', attachment: { type: 'hook_additional_context', hookName: 'guard-read-whole-file.js', content: ['This command touches files governed by `.claude/rules/shell-only-conventions.md`. Read the rule.'] } }),
    line(invAsst('m4', '2026-07-15T07:04:00.000Z', [use('t4', 'mcp__plugin_alfred-navigation_alfred-navigation__find_symbol', { name_path: 'Foo' })])), // mcp-fixture
    line({ type: 'user', timestamp: '2026-07-15T07:04:01.000Z', message: { content: [{ type: 'tool_result', tool_use_id: 't4', content: 'sym' }] } }),
    line(invAsst('m5', '2026-07-15T07:05:00.000Z', [use('t5', 'LSP', { method: 'definition' })])),
    line({ type: 'user', timestamp: '2026-07-15T07:05:01.000Z', message: { content: [{ type: 'tool_result', tool_use_id: 't5', content: 'def' }] } }),
    // a plugin skill: the namespace is the plugin layer's evidence, and the skill row is observed
    line(invAsst('m6', '2026-07-15T07:06:00.000Z', [use('t6', 'Skill', { skill: 'demo-plugin:helper' })])),
    line({ type: 'user', timestamp: '2026-07-15T07:06:01.000Z', message: { content: [{ type: 'tool_result', tool_use_id: 't6', content: 'ok' }] } }),
  ].join(''));
  return file;
}

test('inventory vs use: every layer scores what was used, HOW it was observed, and what never was', () => {
  const dir = tmp();
  const root = path.join(dir, 'proj');
  const { claude, pluginsFile } = writeInventory(root);
  const file = writeInventoryTranscript(dir, root, 'session.jsonl');
  const { inventory } = run([file, '--inventory', claude, '--plugins', pluginsFile]);

  // --- skills: three routes in, three different columns
  assert.deepStrictEqual(defined(invRow(inventory.skills, 'alpha-skill')).how, ['Skill call x1'], 'the Skill tool');
  assert.strictEqual(defined(invRow(inventory.skills, 'alpha-skill')).firstUse, '2026-07-15T07:00:10.000Z');
  assert.deepStrictEqual(defined(invRow(inventory.skills, 'beta-skill')).how, ['slash command x1'], 'the slash route emits no Skill event');
  assert.deepStrictEqual(defined(invRow(inventory.skills, 'gamma-skill')).how, ['preloaded via demo-implementer x1'],
    "a seat's frontmatter preload is paid for in full and shows zero calls - its own column, never the caller's");
  assert.strictEqual(defined(invRow(inventory.skills, 'delta-skill')).used, 'no');
  assert.strictEqual(invRow(inventory.skills, 'model'), undefined, '/model is the harness, not a skill');
  assert.strictEqual(defined(invRow(inventory.skills, 'demo-plugin:helper')).source, 'observed', 'a plugin skill is used but not in the project inventory');
  assert.deepStrictEqual(defined(invRow(inventory.skills, 'demo-plugin:preloaded-helper')).how, ['preloaded via demo-implementer x1']);

  // --- agents
  assert.deepStrictEqual(defined(invRow(inventory.agents, 'demo-implementer')).how, ['dispatched x1']);
  assert.strictEqual(defined(invRow(inventory.agents, 'unused-agent')).used, 'no');

  // --- rules: always-on is not a question a transcript can answer; the rest have two direct
  // records and a glob proxy under them
  assert.strictEqual(defined(invRow(inventory.rules, 'baseline-demo.md')).used, 'not observable');
  assert.deepStrictEqual(defined(invRow(inventory.rules, 'demo-conventions.md')).how.sort(),
    ['attached (transcript record) x1', 'glob proxy x1'], 'the attach record AND the proxy, never one instead of the other');
  assert.deepStrictEqual(defined(invRow(inventory.rules, 'shell-only-conventions.md')).how, ['shell-route notice x1'],
    'the shell route attaches no rule, so the guard notice is the only record there is');
  assert.strictEqual(defined(invRow(inventory.rules, 'other-conventions.md')).used, 'no');

  // --- plugins: a namespace, an LSP call, and one that ships only hooks and left no hook row
  assert.deepStrictEqual(defined(invRow(inventory.plugins, 'demo-plugin')).how.sort(), ['namespaced skill/command x1', 'preloaded skill x1'],
    "a plugin skill named in a seat's preload list is that plugin's body entering the seat, on its own evidence line");
  assert.deepStrictEqual(defined(invRow(inventory.plugins, 'typescript-lsp')).how, ['LSP call x1']);
  assert.strictEqual(defined(invRow(inventory.plugins, 'hooks-only-plugin')).used, 'no');

  // --- MCP
  assert.deepStrictEqual(defined(invRow(inventory.mcps, 'alfred-navigation')).how, ['calls x1']);
  assert.strictEqual(defined(invRow(inventory.mcps, 'alfred-documentation')).used, 'no');
  assert.match(inventory.source.skills_agents_rules, /^project /);
  assert.strictEqual(inventory.source.sessions, 1);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('inventory vs use: the corpus answer is used in N of M sessions, and the never-used set per layer', () => {
  const dir = tmp();
  const root = path.join(dir, 'proj');
  const { claude, pluginsFile } = writeInventory(root);
  const sessions = path.join(dir, 'sessions');
  fs.mkdirSync(sessions);
  writeInventoryTranscript(sessions, root, 'a.jsonl');
  // the second session touches nothing the first did
  fs.writeFileSync(path.join(sessions, 'b.jsonl'),
    line(invAsst('n1', '2026-07-16T07:00:00.000Z', [use('u1', 'Read', { file_path: `${root}/README.txt` })])));
  const { inventory } = run([sessions, '--inventory', claude, '--plugins', pluginsFile]);
  assert.strictEqual(inventory.source.sessions, 2);
  assert.strictEqual(defined(invRow(inventory.skills, 'alpha-skill')).sessionsUsed, 1, 'used in 1 of 2');
  assert.strictEqual(defined(invRow(inventory.skills, 'alpha-skill')).ofSessions, 2);
  assert.strictEqual(defined(invRow(inventory.skills, 'delta-skill')).used, 'no', 'never used across the corpus');
  assert.strictEqual(defined(invRow(inventory.rules, 'other-conventions.md')).used, 'no');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('inventory vs use: the block renders in the text report, the skeleton and the rollup', () => {
  const dir = tmp();
  const root = path.join(dir, 'proj');
  const { claude, pluginsFile } = writeInventory(root);
  const file = writeInventoryTranscript(dir, root, 'session.jsonl');
  const args = ['--inventory', claude, '--plugins', pluginsFile];

  const txt = execFileSync('node', [SCRIPT, file, ...args], { encoding: 'utf8' });
  assert.match(txt, /\nINVENTORY vs USE \(/);
  assert.match(txt, /SKILLS - used 3 of 4 installed, \+2 used but in no inventory the run could read/);
  assert.match(txt, /unused \(1\): delta-skill/);
  assert.match(txt, /always-on - in every prompt, use not observable \(1\): baseline-demo\.md/);

  const md = execFileSync('node', [SCRIPT, file, ...args, '--report-md'], { encoding: 'utf8' });
  assert.match(md, /## Inventory vs use/);
  assert.match(md, /### Skills \(used 3 of 4 installed, \+2 used but in no inventory the run could read\)/);
  assert.match(md, /\| alpha-skill \| installed \| 1\/1 \| yes \| Skill call x1 \| 2026-07-15T07:00:10\.000Z \|/);
  assert.match(md, /> unused \(1\): delta-skill/);
  assert.ok(md.indexOf('## Inventory vs use') < md.indexOf('## Tools ('), 'the complement sits with the surface tables, before the tools table');

  const sessions = path.join(dir, 'sessions');
  fs.mkdirSync(sessions);
  fs.copyFileSync(file, path.join(sessions, 'a.jsonl'));
  const roll = execFileSync('node', [SCRIPT, sessions, ...args], { encoding: 'utf8' });
  assert.match(roll, /\nINVENTORY vs USE \(/, 'directory mode carries the corpus answer');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('inventory vs use: the glob subset covers **, *, ? and brace groups, and nothing else', () => {
  assert.ok(globToRe('**/*.cs').test('C:/Projects/app/src/Foo.cs'));
  assert.ok(globToRe('**/*.cs').test('Foo.cs'), 'a bare relative path still matches');
  assert.ok(!globToRe('**/*.cs').test('/app/src/Foo.csproj'));
  assert.ok(globToRe('**/*.{ts,tsx}').test('/app/src/app.tsx'), 'brace group');
  assert.ok(!globToRe('**/*.{ts,tsx}').test('/app/src/app.js'));
  assert.ok(globToRe('src/*.ts').test('src/a.ts'));
  assert.ok(!globToRe('src/*.ts').test('src/deep/a.ts'), 'a single star never crosses a separator');
  assert.ok(globToRe('**/file?.md').test('/x/file1.md'));
  // the frontmatter subset the loaders read: an inline array, a block list, a plain value
  const fm = parseFrontmatter('---\nname: demo\npaths: ["**/*.cs", "**/*.razor"]\nskills:\n  - one\n  - two\n---\nbody');
  assert.deepStrictEqual(fm.paths, ['**/*.cs', '**/*.razor']);
  assert.deepStrictEqual(fm.skills, ['one', 'two']);
  assert.strictEqual(fm.name, 'demo');
});

test('inventory vs use: a nested corpus is walked recursively, per project, and ledgers are not sessions', () => {
  // The collected-bundle layout is `<corpus>/<project>/<session-id>/<session-id>.jsonl` with the
  // ledgers beside it, and directory mode used to read only the files directly inside the folder
  // it was given: an empty TOTAL, no inventory block, and every ledger file a bogus session row.
  // Two projects, two different installs - the point of resolving the inventory per session.
  const dir = tmp();
  const corpus = path.join(dir, 'corpus');
  const mkSkill = (claude: string, name: string) => {
    fs.mkdirSync(path.join(claude, 'skills', name), { recursive: true });
    fs.writeFileSync(path.join(claude, 'skills', name, 'SKILL.md'), `---\nname: ${name}\ndescription: "fixture"\n---\n\nbody\n`);
  };
  const project = (name: string, skills: string[]) => {
    const root = path.join(dir, name);
    const claude = path.join(root, '.claude');
    for (const s of skills) mkSkill(claude, s);
    return root;
  };
  // `shared-skill` is installed in BOTH and used in ONE; `solo-skill` is installed in one project
  // only and never used; `absent-skill` exists nowhere and must never appear at all.
  const rootA = project('project-a', ['shared-skill', 'solo-skill']);
  const rootB = project('project-b', ['shared-skill']);

  const bundle = (proj: string, sid: string, root: string, records: object[]) => {
    const d = path.join(corpus, proj, sid);
    fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(d, `${sid}.jsonl`), records.map(line).join(''));
    // the two ledger families a bundle carries - JSONL of the same shape, never a session
    fs.writeFileSync(path.join(d, `tool-usage-${sid}.jsonl`), line({ ts: '2026-07-15T07:00:00.000Z', tool: 'Read' }));
    fs.writeFileSync(path.join(d, `hook-blocks-${sid}.jsonl`), line({ ts: '2026-07-15T07:00:00.000Z', hook: 'guard-read-whole-file.js' }));
    // a dispatched seat's transcript belongs to its parent, never to the rollup as a session
    fs.mkdirSync(path.join(d, 'subagents'), { recursive: true });
    fs.writeFileSync(path.join(d, 'subagents', 'agent-s1.jsonl'), line(invAsst('s1', '2026-07-15T07:09:00.000Z', [])));
    return d;
  };
  bundle('project-a', 'aaaaaaaa-1111-1111-1111-111111111111', rootA, [
    { type: 'user', timestamp: '2026-07-15T07:00:00.000Z', cwd: rootA, parentUuid: 'p1', origin: { kind: 'human' }, message: { content: 'go' } },
    invAsst('a1', '2026-07-15T07:00:10.000Z', [use('t1', 'Skill', { skill: 'shared-skill' })]),
    { type: 'user', timestamp: '2026-07-15T07:00:11.000Z', message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }] } },
  ]);
  bundle('project-b', 'bbbbbbbb-2222-2222-2222-222222222222', rootB, [
    { type: 'user', timestamp: '2026-07-16T07:00:00.000Z', cwd: rootB, parentUuid: 'p1', origin: { kind: 'human' }, message: { content: 'go' } },
    invAsst('b1', '2026-07-16T07:00:10.000Z', [use('t1', 'Read', { file_path: `${rootB}/README.md` })]),
    { type: 'user', timestamp: '2026-07-16T07:00:11.000Z', message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }] } },
  ]);
  // a collection-level ledger folder: its files are named `<session-id>.jsonl` and are not sessions
  fs.mkdirSync(path.join(corpus, 'project-a', 'tools-usage'), { recursive: true });
  fs.writeFileSync(path.join(corpus, 'project-a', 'tools-usage', 'cccccccc-3333-3333-3333-333333333333.jsonl'),
    line({ ts: '2026-07-15T07:00:00.000Z', tool: 'Bash' }));

  const pluginsFile = path.join(dir, 'installed_plugins.json');
  fs.writeFileSync(pluginsFile, JSON.stringify({ version: 2, plugins: {} }));
  const out = run([corpus, '--plugins', pluginsFile]);

  assert.deepStrictEqual(out.sessions.map((x: { session: string }) => x.session).sort(),
    ['aaaaaaaa-1111-1111-1111-111111111111', 'bbbbbbbb-2222-2222-2222-222222222222'],
    'two sessions found two folders deep, and no ledger or seat transcript among them');
  assert.strictEqual(out.sessions.length, 2, 'and no third row for either seat transcript');
  assert.strictEqual(out.total.msgs, 4, "2 main msgs + each bundle's seat, counted under its parent - the TOTAL was empty before the walk recursed");
  const inv = out.inventory;
  assert.strictEqual(inv.source.sessions, 2);
  assert.strictEqual(inv.source.inventories, 2, 'two cwds resolved two project inventories, not one');

  const shared = defined(invRow(inv.skills, 'shared-skill'));
  assert.strictEqual(shared.installedIn, 2, 'installed in 2 of 2 sessions');
  assert.strictEqual(shared.sessionsUsed, 1, '... and used in 1');
  const solo = defined(invRow(inv.skills, 'solo-skill'));
  assert.strictEqual(solo.used, 'no');
  assert.strictEqual(solo.installedIn, 1, 'installed in one project only - the unused line must say so');
  assert.strictEqual(invRow(inv.skills, 'absent-skill'), undefined, 'a name nothing installed is not a non-use finding');

  const txt = execFileSync('node', [SCRIPT, corpus, '--plugins', pluginsFile], { encoding: 'utf8' });
  assert.match(txt, /SKILLS - used 1 of 2 installed/);
  assert.match(txt, /never used \(1\): solo-skill \(installed in 1\/2\)/,
    'the unused line carries the install count when the run spans installs that differ');
  assert.doesNotMatch(txt, /tool-usage-|hook-blocks-|agent-s1/, 'no ledger or seat row in the rollup table');
  fs.rmSync(dir, { recursive: true, force: true });
});
