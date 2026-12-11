// analyze-usage-bundle.test.mts - a collected bundle: the rollup walk, the evidence coverage, the ledgers and the receipt.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { makeSession } from './collect-fixture.mts';
import type { Fixture } from './collect-fixture.mts';
import { collect, parseArgs } from '../scripts/collect-session-command.mts';
import { findSessionFiles } from '../scripts/analyze-usage-command.mts';
import { SCRIPT, cli, defined, invRow, line, run, tmp, writeFixture, writeInventory } from './analyze-usage-shared-fixture.mts';

// The analyzer reads these keys from its environment, so a runner's own value would move the numbers the tests pin.
const ANALYZER_ENV_KEYS = ['CLAUDE_CODE_IDLE_COMPACT_MIN_TOKENS', 'CLAUDE_CODE_SESSION_ID', 'CLAUDE_PLUGIN_OPTION_HOOK_PROFILE'];
for (const key of Object.keys(process.env)) if (key.startsWith('ALFRED_CODE_') || ANALYZER_ENV_KEYS.includes(key)) delete process.env[key];
interface Store { id: string; status: string; rows?: number; files?: number; why?: string }

test('rollup walk skips a collected bundle\'s data, tmp, docs, context and tool-results', () => {
  const corpus = fs.mkdtempSync(path.join(os.tmpdir(), 'au-collected-'));
  try {
    const put = (rel: string, text = line({ ts: '2026-11-01T10:00:00.000Z' })) => {
      const f = path.join(corpus, ...rel.split('/'));
      fs.mkdirSync(path.dirname(f), { recursive: true });
      fs.writeFileSync(f, text);
    };
    put('p/S/S.jsonl');
    put('p/S/collected.json', JSON.stringify({ collector: 1, session: 'S' }));
    for (const rel of ['data/statistics/docs-log.jsonl', 'tmp/a.jsonl', 'docs/b.jsonl', 'context/c.jsonl', 'tool-results/d.jsonl']) put(`p/S/${rel}`);
    // the same folder names with no collected.json beside them are walked as before
    put('p/plain/data/y.jsonl');
    const got = findSessionFiles(corpus).map((f) => path.relative(corpus, f).split(path.sep).join('/')).sort();
    assert.deepStrictEqual(got, ['p/S/S.jsonl', 'p/plain/data/y.jsonl']);
  } finally {
    fs.rmSync(corpus, { recursive: true, force: true });
  }
});

// ---------- a bundle the collector wrote (Task 10 of the usage-collector plan) ----------
// One fixture session with every store, collected into <root>/bundles/<sid> as the capture skill's consent shape does;
// `before(fx)` runs between the fixture and the collect.
function collectedBundle(t: TestContext, { before }: { before?: (fx: Fixture) => void } = {}) {
  const fx = makeSession({ stores: true }); t.after(fx.cleanup);
  if (before) before(fx);
  const out = path.join(fx.root, 'bundles', fx.sid);
  const r = collect(parseArgs([fx.transcript, '--out', out, '--tmp', fx.tmp]), { env: fx.env, now: fx.now });
  assert.strictEqual(r.code, 0, r.message);
  const receipt = JSON.parse(fs.readFileSync(path.join(out, 'collected.json'), 'utf8'));
  const primary = receipt.stores.filter((s: Store, i: number, all: Store[]) => all.findIndex((x: Store) => x.id === s.id) === i);
  return { fx, out, transcript: path.join(out, `${fx.sid}.jsonl`), receipt, primary };
}
const analyzeBundle = (b: ReturnType<typeof collectedBundle>, args: string[], target: string = b.transcript) =>
  execFileSync('node', [SCRIPT, target, ...args], { encoding: 'utf8', env: { ...process.env, ...b.fx.env } });
const countOf = (s: Store) => (s.rows !== undefined ? s.rows : s.files !== undefined ? s.files : '');

test('--report-md prints Evidence coverage from collected.json', (t) => {
  const b = collectedBundle(t);
  const lines = analyzeBundle(b, ['--report-md']).split('\n');
  const at = lines.indexOf('## Evidence coverage');
  assert.ok(at > lines.indexOf('## Environment'), 'after the Environment table');
  assert.ok(at < lines.indexOf('## Session vintage'), 'before the Session vintage');
  const head = lines.indexOf('| store | status | count | why |', at);
  assert.ok(head > at, 'the table head');
  const rows: string[] = [];
  for (let i = head + 2; lines[i]?.startsWith('|'); i++) rows.push(defined(lines[i]));
  assert.strictEqual(rows.length, b.primary.length, 'one row per store');
  b.primary.forEach((s: Store, i: number) => assert.ok(defined(rows[i]).startsWith(`| ${s.id} | ${s.status} | ${countOf(s)} |`), rows[i]));
  const json = JSON.parse(analyzeBundle(b, ['--json']));
  assert.strictEqual(json.evidence.rows.length, b.primary.length);
  assert.strictEqual(json.evidence.collectedAt, b.receipt.collectedAt);
  assert.deepStrictEqual(json.evidence.rows.find((r: Store) => r.id === 'tools-usage'), { id: 'tools-usage', status: b.primary.find((s: Store) => s.id === 'tools-usage').status, count: 2, why: b.primary.find((s: Store) => s.id === 'tools-usage').why || '' });
  const full = analyzeBundle(b, []);
  assert.ok(full.indexOf('EVIDENCE COVERAGE') > 0 && full.indexOf('EVIDENCE COVERAGE') < full.indexOf('\nTOKENS'), 'the full report: before TOKENS');
});

test('Evidence coverage names the files a store withheld', (t) => {
  // a plan the session wrote that binds a credential-named key: the docs row keeps its status, its why says one denied
  const b = collectedBundle(t, { before: (fx: Fixture) => fx.write(path.join(fx.docsRoot, 'work', 'plans', 'p.md'), `# plan\n${'API_' + 'TOKEN'}=${'abcd' + '1234'}\n`) });
  assert.ok(b.receipt.stores.some((s: Store) => s.id === 'docs' && s.status === 'denied'), 'the fixture denies the plan');
  const row = JSON.parse(analyzeBundle(b, ['--json'])).evidence.rows.find((r: Store) => r.id === 'docs');
  assert.match(row.why, /1 denied/);
});

test('Evidence coverage says no collected.json sits beside the transcript, never that a native one predates the collector', () => {
  const dir = tmp();
  try {
    const file = writeFixture(dir);
    const md = execFileSync('node', [SCRIPT, file, '--report-md'], { encoding: 'utf8' });
    assert.match(md, /^## Evidence coverage\n\nno collected\.json beside the transcript - stores beyond the transcript are unknown$/m);
    assert.doesNotMatch(md, /predates the collector/);
    assert.strictEqual(run([file]).evidence, null);
    fs.writeFileSync(path.join(dir, 'collected.json'), '{ not json');
    assert.match(execFileSync('node', [SCRIPT, file, '--report-md'], { encoding: 'utf8' }), /^collected\.json unreadable - stores beyond the transcript are unknown$/m);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('the ledgers are read from the bundle by default and a flag wins', (t) => {
  const b = collectedBundle(t);
  const sid = b.fx.sid;
  const ledgersRow = (md: string) => md.split('\n').find((l) => l.startsWith('| Ledgers read |'));
  let md = analyzeBundle(b, ['--report-md']);
  assert.strictEqual(ledgersRow(md), `| Ledgers read | tool-usage: tool-usage-${sid}.jsonl (beside the transcript); hook-blocks: hook-blocks-${sid}.jsonl (beside the transcript) |`);
  assert.match(md, /^\| Hook ledger \| joined \(2 rows\) \|$/m);
  // the second copies gone: the bundle's data/ ledgers
  for (const n of [`tool-usage-${sid}.jsonl`, `hook-blocks-${sid}.jsonl`]) fs.rmSync(path.join(b.out, n));
  md = analyzeBundle(b, ['--report-md']);
  assert.strictEqual(ledgersRow(md), `| Ledgers read | tool-usage: data/statistics/tools-usage/${sid}.jsonl (data/); hook-blocks: data/statistics/hook-blocks/${sid}.jsonl (data/) |`);
  // a flag wins
  const other = path.join(b.fx.root, 'other.jsonl');
  fs.writeFileSync(other, line({ ts: '2026-11-01T10:30:00.000Z', session: sid, tool: 'Grep' }));
  md = analyzeBundle(b, ['--report-md', '--hook-log', other]);
  assert.strictEqual(ledgersRow(md), `| Ledgers read | tool-usage: ${other} (flag); hook-blocks: data/statistics/hook-blocks/${sid}.jsonl (data/) |`);
  assert.match(md, /^\| Hook ledger \| joined \(1 rows\) \|$/m);
  // none anywhere
  fs.rmSync(path.join(b.out, 'data'), { recursive: true, force: true });
  // AC-9 (2026-11-10): an absent tool-usage ledger says why - the instrument records only when switched on
  md = analyzeBundle(b, ['--report-md']);
  assert.strictEqual(ledgersRow(md), '| Ledgers read | tool-usage: none found (records only with ALFRED_CODE_INSTRUMENT=1, default 0); hook-blocks: none found |');
  assert.match(md, /^\| Hook ledger \| absent - identity attribution unavailable, not inferred; the tool-usage ledger records only with ALFRED_CODE_INSTRUMENT=1 \(default 0\) \|$/m);
});

test('the stamp falls back to the bundle\'s context/ copy', (t) => {
  const b = collectedBundle(t, { before: (fx: Fixture) => fx.write(path.join(fx.project, '.claude', 'alfred-code.stamp'), 'version: 9.9.9\nsha: 0123456789abcdef\ninstalled: 2026-10-30T00:00:00.000Z\n') });
  assert.ok(fs.existsSync(path.join(b.out, 'context', 'alfred-code.stamp')), 'the collector copied the stamp');
  fs.rmSync(b.fx.project, { recursive: true, force: true });   // the transcript's cwd is gone from this machine
  const md = analyzeBundle(b, ['--report-md']);
  assert.match(md, /^\| Stack install \| v9\.9\.9 \(0123456789ab\), stamped 2026-10-30T00:00:00\.000Z - installed before this session ran \|$/m);
  assert.match(md, /^\| Inventory source \| .*; stamp from the bundle's context\/ copy, read at collect time/m);
});

test('the rollup over a collected bundle\'s parent counts one session', (t) => {
  const b = collectedBundle(t);
  const got = run([path.dirname(b.out)]);
  assert.deepStrictEqual(got.sessions.map((s: { session: string }) => s.session), [b.fx.sid]);
});

test('Evidence coverage prints the store totals, and a verdict quoting them is clean', (t) => {
  const b = collectedBundle(t);
  const absent = b.primary.filter((s: Store) => s.status === 'absent').length;
  const totals = `${b.primary.length} stores, ${b.primary.length - absent} found, ${absent} absent`;
  assert.ok(analyzeBundle(b, []).includes(`collected ${b.receipt.collectedAt} - ${totals}`), 'the full report');
  const report = path.join(b.out, 'report-usage.md');
  analyzeBundle(b, ['--report-md', '--out', report]);
  const md = fs.readFileSync(report, 'utf8');
  assert.ok(md.includes(`written ${b.receipt.collectedAt}): ${totals}.`), 'the --report-md coverage line');
  const verdict = `## Verdict\n\nThe collector looked for ${b.primary.length} stores and found ${b.primary.length - absent} (Evidence coverage).\n`;
  fs.writeFileSync(report, `${md.slice(0, md.indexOf('## Waste analysis - FILL IN'))}${verdict}`);
  assert.strictEqual(cli(['--check-report', report]).status, 0, cli(['--check-report', report]).out);
});

test('--check-report is clean on a report quoting the coverage numbers', (t) => {
  // 37 tool results beside the fixture's two files: a count no other machine row prints
  const b = collectedBundle(t, { before: (fx: Fixture) => { for (let i = 0; i < 37; i++) fx.write(path.join(fx.folder, fx.sid, 'tool-results', `x${i}.txt`), 'r'); } });
  const report = path.join(b.out, 'report-usage.md');
  analyzeBundle(b, ['--report-md', '--out', report]);
  const md = fs.readFileSync(report, 'utf8');
  const folder = b.primary.find((s: Store) => s.id === 'session-folder');
  assert.strictEqual(countOf(folder), 39);
  const verdict = `## Verdict\n\nThe session folder held ${countOf(folder)} files (Evidence coverage row session-folder).\n`;
  fs.writeFileSync(report, `${md.slice(0, md.indexOf('## Waste analysis - FILL IN'))}${verdict}`);
  assert.strictEqual(cli(['--check-report', report]).status, 0);
  // the number is the coverage section's own: without the section the same line cites nothing
  const cut = md.slice(0, md.indexOf('## Evidence coverage')) + md.slice(md.indexOf('## Session vintage'), md.indexOf('## Waste analysis - FILL IN'));
  fs.writeFileSync(report, `${cut}${verdict}`);
  assert.notStrictEqual(cli(['--check-report', report]).status, 0);
});

// CI flake of 2026-11-04 (Ubuntu, 1 run in 30 here): a session id is a random UUID, and `c5e1896d-495b-4ce8-af39-...` lent the
// check a machine 39 - a number inside an id, a hash or a temp folder's name is part of a name, never a printed count.
test('--check-report reads no number out of a UUID, a hex hash or a name it is glued into', () => {
  const dir = tmp();
  const report = path.join(dir, 'report-usage.md');
  const sid = 'c5e1896d-495b-4ce8-af39-d7cff81b30e1';
  fs.writeFileSync(report, [
    `# Stack usage report - session \`${sid}\``, '',
    '## Inputs', '',
    `| Ledgers read | tool-usage-${sid}.jsonl; commit 39ab12cd; data root /tmp/collect-fx-Yk39Pc/x |`, '',
    '## Waste analysis - FILL IN', '',
    '- The session folder held 39 files.', '',
  ].join('\n'));
  const res = cli(['--check-report', report]);
  assert.strictEqual(res.status, 1, res.out);
  assert.match(res.out, /\b39\b/, 'the 39 cites no printed count');
  fs.writeFileSync(report, fs.readFileSync(report, 'utf8').replace('| Ledgers read |', '| Ledgers read | 39 files |'));
  assert.strictEqual(cli(['--check-report', report]).status, 0, 'a printed 39 still settles it');
  fs.rmSync(dir, { recursive: true, force: true });
});

// R164 (burn-down 2026-11-04): in the no-consent shape the analyzer reads <tmp>/<sid>, whose receipt says the text was
// copied, while the bundle's own collected.json says it was withheld - the report quoted the wrong one.
test('--receipt names the bundle\'s collected.json over the copy beside the transcript', (t) => {
  const b = collectedBundle(t);
  const held = path.join(b.fx.root, 'bundles-withheld', b.fx.sid);
  const r = collect(parseArgs([b.fx.transcript, '--out', held, '--tmp', b.fx.tmp, '--text', 'withhold']), { env: b.fx.env, now: b.fx.now });
  assert.strictEqual(r.code, 0, r.message);
  const heldReceipt = path.join(held, 'collected.json');
  const want = JSON.parse(fs.readFileSync(heldReceipt, 'utf8')).stores.filter((s: Store, i: number, all: Store[]) => all.findIndex((x: Store) => x.id === s.id) === i);
  assert.ok(want.some((s: Store, i: number) => s.status !== b.primary[i].status), 'the two receipts differ, so the test can tell them apart');
  const rows = JSON.parse(analyzeBundle(b, ['--json', '--receipt', heldReceipt])).evidence.rows;
  assert.deepStrictEqual(rows.map((x: Store) => [x.id, x.status]), want.map((s: Store) => [s.id, s.status]));
  const beside = JSON.parse(analyzeBundle(b, ['--json'])).evidence.rows;
  assert.deepStrictEqual(beside.map((x: Store) => [x.id, x.status]), b.primary.map((s: Store) => [s.id, s.status]), 'with no flag, the copy beside the transcript');
  const missing = path.join(b.fx.root, 'nope.json');
  assert.match(analyzeBundle(b, ['--report-md', '--receipt', missing]), /^--receipt \S*nope\.json not found - stores beyond the transcript are unknown$/m);
  const garbage = path.join(b.fx.root, 'garbage.json');
  fs.writeFileSync(garbage, '{ not json');
  assert.match(analyzeBundle(b, ['--report-md', '--receipt', garbage]), /^collected\.json unreadable - stores beyond the transcript are unknown$/m);
});

test('4c usage: the store rules join the inventory, a loader block names its rules, and a notice may name a store path', () => {
  const dir = tmp();
  const root = path.join(dir, 'proj');
  const { claude, pluginsFile } = writeInventory(root);
  const store = path.join(root, '.alfred', 'stack', 'rules');
  fs.mkdirSync(store, { recursive: true });
  fs.writeFileSync(path.join(store, 'store-always.md'), '---\ndescription: d\n---\n\nbody\n');
  fs.writeFileSync(path.join(store, 'store-scoped.md'), '---\npaths: ["**/*.py"]\n---\n\nbody\n');
  fs.writeFileSync(path.join(store, 'demo-conventions.md'), '---\npaths: ["**/*.go"]\n---\n\nthe native copy wins\n');
  const file = path.join(dir, 'session.jsonl');
  const block = 'Project rules, part 1 of 1 - binding instructions for this project\n\n## store-always (.alfred/stack/rules/store-always.md)\nbody\n\n'
    + '## store-always (.alfred/stack/rules/store-always.md) - continued\nmore\n\nEnd of project rules, part 1 of 1';
  fs.writeFileSync(file, [
    line({ type: 'user', timestamp: '2026-07-15T07:00:00.000Z', cwd: root, parentUuid: 'p1', origin: { kind: 'human' }, message: { content: 'go' } }),
    line({ type: 'attachment', timestamp: '2026-07-15T07:00:01.000Z', attachment: { type: 'hook_additional_context', hookName: 'rules-session.js', content: [block] } }),
    line({ type: 'attachment', timestamp: '2026-07-15T07:00:02.000Z', attachment: { type: 'hook_additional_context', hookName: 'guard-read-whole-file.js', content: ['This command touches files governed by `.alfred/stack/rules/store-scoped.md`. Read the rule.'] } }),
    line({ type: 'attachment', timestamp: '2026-07-15T07:00:03.000Z', attachment: { type: 'nested_memory', path: `${root}/.claude/rules/demo-conventions.md`, displayPath: '.claude/rules/demo-conventions.md', content: { type: 'Project', content: 'body' } } }),
  ].join(''));
  const { inventory } = run([file, '--inventory', claude, '--plugins', pluginsFile]);
  assert.deepStrictEqual(defined(invRow(inventory.rules, 'store-always.md')).how, ['rule loader block x1'], 'one block per rule, a continued heading not counted again');
  assert.deepStrictEqual(defined(invRow(inventory.rules, 'store-scoped.md')).how, ['shell-route notice x1'], 'a notice naming a store path');
  assert.deepStrictEqual(defined(invRow(inventory.rules, 'demo-conventions.md')).how, ['attached (transcript record) x1'], 'a native load still counts');
  for (const n of ['store-scoped.md', 'demo-conventions.md']) assert.strictEqual(inventory.rules.filter((r: { name: string }) => r.name === n).length, 1, `${n} once`);
});
