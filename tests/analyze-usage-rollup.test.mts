// analyze-usage-rollup.test.mts - the per-project rollup at a root, its inventory blocks and the turn-check advice per
// member.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert';
import { test } from 'node:test';
import type { Tree, TreeSpec } from './usage-fixture.mts';
import * as usageFx from './usage-fixture.mts';
import { defined, doneRow, putLedger, rollupCli, rollupTree, scopeTree, usageCli } from './analyze-usage-shared-fixture.mts';

// The analyzer reads these keys from its environment, so a runner's own value would move the numbers the tests pin.
const ANALYZER_ENV_KEYS = ['CLAUDE_CODE_IDLE_COMPACT_MIN_TOKENS', 'CLAUDE_CODE_SESSION_ID', 'CLAUDE_PLUGIN_OPTION_HOOK_PROFILE'];
for (const key of Object.keys(process.env)) if (key.startsWith('ALFRED_CODE_') || ANALYZER_ENV_KEYS.includes(key)) delete process.env[key];
const afterTotal = (out: string) => out.slice(out.search(/^\s+TOTAL /m));
const inventoryBlocks = (out: string) => out.split(/\n(?=INVENTORY vs USE)/).slice(1);

test('rollup at a root: a project column, three SUBTOTAL rows, one TOTAL equal to their sum', () => {
  const t = rollupTree();
  const out = rollupCli(t, t('ws'), []);
  const lines = out.split('\n');
  assert.match(defined(lines[0]), /^project +session /);
  assert.match(out, /^api +s-ws-api-1 /m);
  assert.match(out, /^\. +s-ws-1 /m);
  const subs = lines.filter((l) => /^\s+SUBTOTAL /.test(l)).map((l) => l.trim().split(/\s+/)[1]);
  assert.deepStrictEqual(subs, ['.', 'api', 'web']);
  const at = (re: RegExp) => lines.findIndex((l) => re.test(l));
  assert.ok(at(/^\s+SUBTOTAL web/) < at(/^\s+TOTAL /) && at(/^\s+SUBTOTAL \./) > at(/s-ws-web-1/));
  const json = JSON.parse(rollupCli(t, t('ws'), ['--json']));
  const sum = (k: string) => json.projects.reduce((n: number, p: { total: Record<string, number> }) => n + defined(p.total[k]), 0);
  assert.deepStrictEqual([sum('output'), sum('msgs')], [json.total.output, json.total.msgs]);
  assert.ok(Math.abs(json.projects.reduce((n: number, p: { cost?: number }) => n + (p.cost || 0), 0) - (json.cost || 0)) < 1e-9);
});

test('rollup at a root: a left out line naming a gone child and an ignored project', () => {
  const t = rollupTree({ ws: { stamp: true, git: true, record: { role: 'root', children: ['api', 'web', 'old'], ignoredChildren: ['legacy'] } }, 'ws/legacy': { stamp: true, git: true } });
  assert.match(afterTotal(rollupCli(t, t('ws'), [])), /^left out: old \(gone\), legacy \(ignored\)$/m);
});

test('rollup at a root: a member with no transcript folder has a SUBTOTAL row of zero and no left out entry', () => {
  const t = rollupTree({}, ['ws', 'ws/api']);
  const out = rollupCli(t, t('ws'), []);
  const web = out.split('\n').find((l) => /^\s+SUBTOTAL web /.test(l));
  assert.ok(web, out);
  assert.strictEqual(web.trim().split(/\s+/)[2], '0');
  assert.ok(!/^left out:/m.test(out));
});

test('rollup at a root whose one child is left out: today\'s shape, then left out: <rel> (<why>)', () => {
  const cases: [TreeSpec, string][] = [
    [{ one: { stamp: true, git: true, record: { role: 'root', ignoredChildren: ['legacy'] } }, 'one/legacy': { stamp: true, git: true } }, 'legacy (ignored)'],
    [{ one: { stamp: true, git: true, record: { role: 'root', children: ['old'] } } }, 'old (gone)'],
    [{ one: { stamp: true, git: true, record: { role: 'root', children: ['x'] } }, 'one/x': { stamp: true, git: true } }, 'x (names another parent)'],
  ];
  for (const [spec, want] of cases) {
    const t = usageFx.tree(spec);
    usageFx.session(t, t('one'), 's-one');
    const out = rollupCli(t, t('one'), []);
    assert.match(defined(out.split('\n')[0]), /^ {2}session /, want);
    assert.ok(!/SUBTOTAL/.test(out), want);
    assert.ok(afterTotal(out).split('\n').includes(`left out: ${want}`), out);
    const json = JSON.parse(rollupCli(t, t('one'), ['--json']));
    assert.deepStrictEqual([json.leftOut.length, 'projects' in json], [1, false], want);
  }
});

test('--json at a root: project on each session, projects of three, leftOut, and the counts per rel equal --scope\'s', () => {
  const t = rollupTree();
  usageFx.session(t, t('ws/api'), 's-ws-api-3');
  const json = JSON.parse(rollupCli(t, t('ws'), ['--json']));
  assert.ok(json.sessions.every((s: { project?: unknown }) => typeof s.project === 'string'));
  assert.deepStrictEqual(json.projects.map((p: { rel: string }) => p.rel), ['.', 'api', 'web']);
  assert.deepStrictEqual([json.leftOut, json.otherStartFolder, json.inventory], [[], 0, null]);
  const scoped = Object.fromEntries(rollupCli(t, t('ws'), ['--scope']).split('\n').filter((l) => l.startsWith('project: ')).map((l) => [l.slice(9).split('\t')[0], Number(l.split('\t')[2])]));
  assert.deepStrictEqual(Object.fromEntries(json.projects.map((p: { rel: string; sessions: number }) => [p.rel, p.sessions])), scoped);
  assert.deepStrictEqual(scoped, { '.': 2, api: 3, web: 2 });
});

test('rollup inside a child, and in a standalone project: no project column, no SUBTOTAL, its own sessions alone', () => {
  const t = rollupTree({ solo: { stamp: true, git: true } });
  usageFx.session(t, t('solo'), 's-solo');
  const ownSessions: [string, string, string][] = [['ws/api', 's-ws-api-1', 's-ws-1'], ['solo', 's-solo', 's-ws-api-1']];
  for (const [rel, own, not] of ownSessions) {
    const out = rollupCli(t, t(rel), []);
    assert.match(defined(out.split('\n')[0]), /^ {2}session /, rel);
    assert.ok(out.includes(own) && !out.includes(not) && !/SUBTOTAL/.test(out), rel);
  }
});

test('rollup at a root: the live session and --exclude-session are left out in every member', () => {
  const t = rollupTree();
  const out = rollupCli(t, t('ws'), ['--exclude-session', 's-ws-web-2'], { CLAUDE_CODE_SESSION_ID: 's-ws-api-1' });
  assert.ok(!/^\S+ +s-ws-api-1 /m.test(out) && !/^\S+ +s-ws-web-2 /m.test(out), out);
  assert.match(out, /^excluded 2 sessions: /m);
  const json = JSON.parse(rollupCli(t, t('ws'), ['--json', '--exclude-session', 's-ws-web-2'], { CLAUDE_CODE_SESSION_ID: 's-ws-api-1' }));
  assert.deepStrictEqual(json.projects.map((p: { sessions: number }) => p.sessions), [2, 1, 1]);
});

const putSkill = (dir: string, name: string) => {
  fs.mkdirSync(path.join(dir, '.claude', 'skills', name), { recursive: true });
  fs.writeFileSync(path.join(dir, '.claude', 'skills', name, 'SKILL.md'), `---\nname: ${name}\ndescription: Use when testing.\n---\nbody\n`);
};

test('inventory at a root: three blocks, each first line carrying its rel; a skill only api holds is in api\'s block alone', () => {
  const t = rollupTree();
  putSkill(t('ws/api'), 'api-only');
  putSkill(t('ws'), 'root-own');
  const blocks = inventoryBlocks(rollupCli(t, t('ws'), []));
  assert.deepStrictEqual(blocks.map((b: string) => defined(b.split('\n')[0]).slice(0, 'INVENTORY vs USE [api]'.length).replace(/ \(.*$/, '')), ['INVENTORY vs USE [.]', 'INVENTORY vs USE [api]', 'INVENTORY vs USE [web]']);
  assert.ok(defined(blocks[1]).includes('api-only') && !defined(blocks[0]).includes('api-only') && !defined(blocks[2]).includes('api-only'));
  // status cuts from the first `INVENTORY vs USE` line to the end: every block opens on one.
  assert.strictEqual(blocks.length, 3);
});

test('inventory at a root: a member with no session still gets its block, every name it installed unused (3.12 #5)', () => {
  const t = rollupTree({}, ['ws', 'ws/api']);
  putSkill(t('ws/web'), 'web-only');
  const out = rollupCli(t, t('ws'), []);
  const blocks = inventoryBlocks(out);
  assert.strictEqual(blocks.length, 3, out);
  assert.match(defined(defined(blocks[2]).split('\n')[0]), /^INVENTORY vs USE \[web\] \(what the install HAS - no session of this project in the run, so nothing was touched\)$/);
  assert.match(defined(blocks[2]), /^ {2}SKILLS - used 0 of 1 installed$/m);
  assert.match(defined(blocks[2]), /^ {4}unused \(1\): web-only$/m);
  assert.ok(!defined(blocks[0]).includes('web-only') && !defined(blocks[1]).includes('web-only'));
  const json = JSON.parse(rollupCli(t, t('ws'), ['--json']));
  const web = json.projects.find((p: { rel: string }) => p.rel === 'web');
  assert.deepStrictEqual([web.sessions, web.inventory.source.sessions, web.inventory.skills.map((s: { name: string; used: unknown }) => [s.name, s.used])], [0, 0, [['web-only', 'no']]]);
});

test('inventory, one project: the block\'s first line is today\'s', () => {
  const t = rollupTree();
  putSkill(t('ws/api'), 'api-only');
  const blocks = inventoryBlocks(rollupCli(t, t('ws/api'), []));
  assert.strictEqual(blocks.length, 1);
  assert.match(defined(defined(blocks[0]).split('\n')[0]), /^INVENTORY vs USE \(what the install HAS/);
});

test('--inventory <dir> at a root names the start project\'s set alone', () => {
  const t = rollupTree();
  putSkill(t('ws/api'), 'api-only');
  const blocks = inventoryBlocks(rollupCli(t, t('ws'), ['--inventory', path.join(t('ws/api'), '.claude')]));
  assert.ok(defined(blocks[0]).includes('api-only') && defined(blocks[1]).includes('api-only') && !defined(blocks[2]).includes('api-only'), blocks.join('\n----\n'));
});

test('chain rules: a joined child\'s rules layer holds a rule only its root\'s store holds, not one it ignores; a standalone project\'s is unchanged', () => {
  const t = rollupTree({
    'ws/api': { stamp: true, git: true, record: { parent: '..', ignore: { rule: ['root-ignored'] } } },
    solo: { stamp: true, git: true },
  });
  const store = path.join(t('ws'), '.alfred', 'stack', 'rules');
  fs.mkdirSync(store, { recursive: true });
  fs.writeFileSync(path.join(store, 'root-only.md'), '# root only\n');
  fs.writeFileSync(path.join(store, 'root-ignored.md'), '# ignored\n');
  fs.writeFileSync(path.join(store, 'root-scoped.md'), '---\npaths:\n  - "src/**"\n---\n# scoped\n');
  const rules = (rel: string) => JSON.parse(rollupCli(t, t(rel), ['--json'])).inventory.rules.map((r: { name: string }) => r.name);
  const api = rules('ws/api');
  assert.ok(api.includes('root-only.md') && api.includes('root-scoped.md') && !api.includes('root-ignored.md'), api.join(','));
  fs.mkdirSync(path.join(t('solo'), '.claude', 'rules'), { recursive: true });
  fs.writeFileSync(path.join(t('solo'), '.claude', 'rules', 'own.md'), '# own\n');
  usageFx.session(t, t('solo'), 's-solo');
  assert.deepStrictEqual(rules('solo'), ['own.md']);
});

// --- W2 Task 4: the advisory per project ---

// The root `ws` with `api` and `web`; `claims[rel]` unexcused unrun done claims in one session of that member, its
// ledger in the member's own statistics/hook-blocks.
function adviceTree(claims: Record<string, number>, extra: TreeSpec = {}) {
  const t = scopeTree(extra);
  for (const [rel, n] of Object.entries(claims)) {
    const sid = `adv-${rel.replace('/', '-')}`;
    usageFx.session(t, t(rel), sid);
    const blocks = path.join(t(rel), '.alfred', 'statistics', 'hook-blocks');
    fs.mkdirSync(blocks, { recursive: true });
    fs.writeFileSync(path.join(blocks, `${sid}.jsonl`), Array.from({ length: n }, () => doneRow({})).join(''));
  }
  return t;
}
const advice = (t: Tree, rel: string, extra: string[] = []) => {
  const r = usageCli(t, t(rel), ['--turn-check-advice', '.', ...extra], { CLAUDE_PLUGIN_OPTION_HOOK_PROFILE: '' });
  assert.strictEqual(r.code, 0, r.err);
  return r.out;
};
const adviseRe = (n: number) => new RegExp(`turn-check: advise - ${n} done claims over an edit`);

test('advice started in a sub-folder of the root reads the root\'s own ledgers, as at the root (review #1)', () => {
  const t = adviceTree({ ws: 4 });
  fs.mkdirSync(path.join(t('ws'), 'src'), { recursive: true });
  const r = usageCli(t, path.join(t('ws'), 'src'), ['--turn-check-advice', '.'], { CLAUDE_PLUGIN_OPTION_HOOK_PROFILE: '' });
  assert.strictEqual(r.code, 0, r.err);
  assert.match(r.out, /^\.: turn-check: advise - 4 done claims over an edit/m);
});

test('advice at a root: a member at the threshold prints its row prefixed with its rel, one under it prints nothing', () => {
  const t = adviceTree({ ws: 4, 'ws/api': 3, 'ws/web': 2 });
  const lines = advice(t, 'ws').trim().split('\n');
  assert.strictEqual(lines.length, 2, lines.join('\n'));
  assert.ok(defined(lines[0]).startsWith('.: ') && adviseRe(4).test(defined(lines[0])), lines[0]);
  assert.ok(defined(lines[1]).startsWith('api: ') && adviseRe(3).test(defined(lines[1])), lines[1]);
  const json = JSON.parse(advice(t, 'ws', ['--json']));
  assert.deepStrictEqual(json.map((a: { project: unknown; unchecked: unknown; advise: unknown }) => [a.project, a.unchecked, a.advise]), [['.', 4, true], ['api', 3, true], ['web', 2, false]]);
});

test('advice reads the switch per project: a child\'s own .variables, and a 1 read from the root\'s', () => {
  const t = adviceTree({ ws: 3, 'ws/api': 3 }, { 'ws/api': { stamp: true, git: true, record: { parent: '..' }, vars: 'ALFRED_CODE_TURN_CHECK=1\n' } });
  const lines = advice(t, 'ws').trim().split('\n');
  assert.deepStrictEqual(lines.map((l) => l.split(':')[0]), ['.']);
  const both = adviceTree({ ws: 3, 'ws/api': 3 }, { ws: { stamp: true, git: true, record: { role: 'root', children: ['api', 'web'] }, vars: 'ALFRED_CODE_TURN_CHECK=1\n' } });
  assert.strictEqual(advice(both, 'ws'), '');
});

test('advice in a child and in a standalone project: one unprefixed row, --json today\'s object (a guard)', () => {
  const t = adviceTree({ ws: 4, 'ws/api': 3 }, { solo: { stamp: true, git: true } });
  for (const rel of ['ws/api']) {
    const out = advice(t, rel);
    assert.match(out, /^turn-check: advise - 3 done claims/);
    assert.strictEqual(out.trim().split('\n').length, 1);
    const json = JSON.parse(advice(t, rel, ['--json']));
    assert.ok(!Array.isArray(json) && json.advise === true && !('project' in json));
  }
  const solo = adviceTree({ solo: 3 }, { solo: { stamp: true, git: true } });
  assert.match(advice(solo, 'solo'), /^turn-check: advise - 3 done claims/);
});

test('advice at a root: a member reads its own docs root, never the start session\'s launch DOCS_PATH (3.12 #4)', () => {
  const t = scopeTree();
  usageFx.session(t, t('ws/api'), 'adv-api');
  putLedger(path.join(t('ws/api'), 'notes', 'hook-blocks'), 'adv-api', [doneRow({}), doneRow({}), doneRow({})]);
  const r = usageCli(t, t('ws'), ['--turn-check-advice', '.'], { CLAUDE_PLUGIN_OPTION_HOOK_PROFILE: '', ALFRED_CODE_DOCS_PATH: 'notes' });
  assert.strictEqual(r.code, 0, r.err);
  assert.ok(!/^api: /m.test(r.out), r.out);
  fs.writeFileSync(path.join(t('ws/api'), '.claude', 'settings.json'), JSON.stringify({ env: { ALFRED_CODE_DOCS_PATH: 'notes' } }));
  assert.match(usageCli(t, t('ws'), ['--turn-check-advice', '.'], { CLAUDE_PLUGIN_OPTION_HOOK_PROFILE: '' }).out, /^api: turn-check: advise - 3 done claims/m);
});

test('advice: a member with no transcript folder gives no row and no throw', () => {
  const t = adviceTree({ ws: 3 });
  assert.deepStrictEqual(advice(t, 'ws').trim().split('\n').map((l) => l.split(':')[0]), ['.']);
});
