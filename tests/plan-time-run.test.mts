// stack/hooks/plan-time.js - the Time section and the plan file of a superpowers plan, run as the entry a user's Node starts.
// Each test builds a temp project with a synthetic plan `csv` (three tasks); the clock is `--now`, honoured with PLAN_TIME_TEST_NOW=1.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { realLong } from '../scripts/test-paths.mts';
import * as P from '../stack/hooks/plan-status-command.mts';

const ENTRY = path.join(import.meta.dirname, '..', 'stack', 'hooks', 'plan-time.js');
const ROOT = realLong(fs.mkdtempSync(path.join(os.tmpdir(), 'plan-time-steps-run-')));
test.after(() => fs.rmSync(ROOT, { recursive: true, force: true }));

const T = (hhmm: string): string => `2026-12-12T${hhmm}:00Z`;
const REL = 'docs/superpowers/plans/2026-12-12-csv.md';
const TASKS = [['Export projection', 25], ['Streamed endpoint', 30], ['Docs page', 10]] as const;
const HEAD = ['# Csv export Implementation Plan', '', '> For agentic workers: use a skill.', '', '**Goal:** export rows.', '', '---', ''];
const document = (): string => [...HEAD, ...TASKS.flatMap(([title], i) => [`### Task ${i + 1}: ${title}`, '', '- [ ] **Step 1: write the test**', '']), 'Closing words.  ', ''].join('\n');
const ESTIMATES = TASKS.flatMap(([, min], i) => ['--estimate', `T${i + 1}=${min}`]);

interface Project { root: string; doc: string; file: string }
function project(text: string | null = document()): Project
{
    const root = fs.mkdtempSync(path.join(ROOT, 'p-'));
    const doc = path.join(root, REL);
    fs.mkdirSync(path.dirname(doc), { recursive: true });
    if (text !== null) fs.writeFileSync(doc, text);
    return { root, doc, file: path.join(root, '.alfred-mods', 'plans', 'csv.json') };
}
const envOf = (p: Project, extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv => ({ ...process.env, CLAUDE_PROJECT_DIR: p.root, PLAN_TIME_TEST_NOW: '1', ...extra });
interface Out { code: number | null; out: string; err: string }
function engine(p: Project, argv: string[], extra: NodeJS.ProcessEnv = {}, plan = REL): Out
{
    const r = spawnSync(process.execPath, [ENTRY, plan, ...argv], { cwd: p.root, env: envOf(p, extra), encoding: 'utf8' });
    return { code: r.status, out: r.stdout, err: r.stderr };
}
const ok = (r: Out): Out => { assert.strictEqual(r.code, 0, r.err); assert.strictEqual(r.err, ''); return r; };
const refused = (r: Out, code: number, word: RegExp): void => { assert.strictEqual(r.code, code, r.err); assert.match(r.err, word); assert.strictEqual(r.out, ''); };
const text = (p: Project): string => fs.readFileSync(p.doc, 'utf8');
const planFile = (p: Project) => JSON.parse(fs.readFileSync(p.file, 'utf8'));
const sectionOf = (md: string): string[] => { const l = md.split('\n'); const from = l.indexOf('## Time'); return from < 0 ? [] : l.slice(from, l.indexOf('---', from) + 1); };
const withoutSection = (md: string): string => { const l = md.split('\n'); const from = l.indexOf('## Time'); return from < 0 ? md : [...l.slice(0, from), ...l.slice(l.indexOf('---', from) + 2)].join('\n'); };
const rowOf = (md: string, id: string): string | undefined => sectionOf(md).find((x) => x.startsWith(`| ${id} `));
const started = (): Project => { const p = project(); ok(engine(p, [...ESTIMATES, '--now', T('10:00')])); ok(engine(p, ['--start', 'T1', '--now', T('10:00')])); return p; };
const treeOf = (p: Project): string[] => { const out: string[] = []; const walk = (d: string): void => { for (const n of fs.readdirSync(d)) { const f = path.join(d, n); if (fs.statSync(f).isDirectory()) walk(f); else out.push(path.relative(p.root, f)); } }; walk(p.root); return out.sort(); };

test('1: a first call with estimates makes the plan file and no section; --start T1 writes it before the first card', () =>
{
    const p = project();
    const first = ok(engine(p, [...ESTIMATES, '--now', T('10:00')]));
    assert.match(first.out, /created .*csv\.json/);
    assert.deepStrictEqual(planFile(p), { version: 1, slug: 'csv', title: 'Csv export Implementation Plan', updatedAt: T('10:00'), steps: [
        { id: 'T1', title: 'Export projection', status: 'pending', estimateMin: 25 }, { id: 'T2', title: 'Streamed endpoint', status: 'pending', estimateMin: 30 },
        { id: 'T3', title: 'Docs page', status: 'pending', estimateMin: 10 }], changes: [{ at: T('10:00'), kind: 'created', source: 'claude' }] });
    assert.strictEqual(text(p), document());
    const second = ok(engine(p, ['--start', 'T1', '--now', T('10:00')]));
    assert.match(second.out, /\| Total \| 1h 5m \|/);
    const md = text(p);
    assert.ok(md.indexOf('---\n\n## Time\n') > 0 && md.indexOf('## Time') < md.indexOf('### Task 1:'), 'after the header rule, before the first card');
    assert.strictEqual(withoutSection(md), document());
    assert.strictEqual(rowOf(md, 'T1'), '| T1 Export projection | 25m | <1m | ≈25m | in progress |');
    assert.strictEqual(planFile(p).steps[0].startedAt, T('10:00'));
});

test('2: --done T1 --start T2 stamps both from the clock and refreshes only the section', () =>
{
    const p = started();
    const out = ok(engine(p, ['--done', 'T1', '--start', 'T2', '--now', T('10:20')]));
    assert.match(out.out, /done T1/);
    assert.match(out.out, /start T2/);
    const file = planFile(p);
    assert.deepStrictEqual([file.steps[0].status, file.steps[0].doneAt, file.steps[1].status, file.steps[1].startedAt], ['done', T('10:20'), 'in_progress', T('10:20')]);
    assert.strictEqual(file.updatedAt, T('10:20'));
    const md = text(p);
    assert.strictEqual(withoutSection(md), document());
    assert.strictEqual(rowOf(md, 'T1'), '| T1 Export projection | 25m | 20m | - | done |');
    assert.ok(sectionOf(md).includes('| Total | 1h 5m | 20m | ≈40m | 1/3 done |'));
});

test('3: the figures equal what plan-status.js writes for the same steps and times', () =>
{
    const p = project();
    ok(engine(p, [...ESTIMATES, '--now', T('10:00')]));
    const steps: Array<[string[], string]> = [[['--start', 'T1'], '10:00'], [['--done', 'T1', '--start', 'T2'], '10:20'], [['--done', 'T2', '--start', 'T3'], '10:50'], [['--done', 'T3'], '11:00']];
    for (const [flags, at] of steps) ok(engine(p, [...flags, '--now', T(at)]));
    const root = fs.mkdtempSync(path.join(ROOT, 'status-'));
    const dir = path.join(root, '.alfred', 'docs', 'work', 'plans', 'csv');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'csv.md'), ['# Csv export Implementation Plan', '', '## Tasks', '', ...TASKS.flatMap(([title, min], i) => [`### Task ${i + 1} - ${title}`, '', `- estimate: ${min}m`, ''])].join('\n'));
    const call = (argv: string[], at: string, stdin = ''): void =>
    {
        const r = P.run([argv[0] ?? '', '--plan', 'csv', ...argv.slice(1)], { cwd: root, stdin, now: () => new Date(T(at)), env: { CLAUDE_PROJECT_DIR: root } });
        assert.strictEqual(r.code, 0, r.err);
    };
    call(['sync'], '10:00');
    call(['approve', '--mode', 'session'], '10:00');
    call(['start', '--task', '1'], '10:00');
    call(['done', '--task', '1'], '10:20', 'result: ok\n');
    call(['start', '--task', '2'], '10:20');
    call(['done', '--task', '2'], '10:50', 'result: ok\n');
    call(['start', '--task', '3'], '10:50');
    call(['done', '--task', '3'], '11:00', 'result: ok\n');
    const theirs = sectionOf(fs.readFileSync(path.join(dir, 'csv.md'), 'utf8'));
    const ours = sectionOf(text(p)).map((l) => l.replace(/^\| T(\d+) /, '| $1 '));
    assert.ok(theirs.length > 8);
    assert.deepStrictEqual(ours, theirs);
});

test('4: --skip, --add and --estimate each give their change line; --estimate on a started step is refused', () =>
{
    const p = started();
    ok(engine(p, ['--skip', 'T3', '--now', T('10:05')]));
    assert.strictEqual(rowOf(text(p), 'T3'), '| T3 Docs page | - | - | - | skipped |');
    assert.ok(sectionOf(text(p)).includes('- 2026-12-12 10:05 task T3 dropped: total 1h 5m → 55m'));
    const added = ok(engine(p, ['--add', 'Docs=10', '--now', T('10:06')]));
    assert.match(added.out, /task T4 added: total 55m → 1h 5m/);
    assert.ok(sectionOf(text(p)).includes('- 2026-12-12 10:06 task T4 added: total 55m → 1h 5m'));
    assert.strictEqual(planFile(p).steps[3].id, 'T4');
    ok(engine(p, ['--estimate', 'T2=20', '--now', T('10:07')]));
    assert.ok(sectionOf(text(p)).includes('- 2026-12-12 10:07 task T2 re-estimated from 30m to 20m: total 1h 5m → 55m'));
    const before = text(p);
    refused(engine(p, ['--estimate', 'T1=5', '--now', T('10:08')]), 2, /T1 is in_progress/);
    assert.strictEqual(text(p), before);
});

test('5: a (waited) mark from --waited stays through three later calls', () =>
{
    const p = started();
    ok(engine(p, ['--done', 'T1', '--waited', 'T1', '--now', T('10:20')]));
    assert.match(rowOf(text(p), 'T1') ?? '', /20m \(waited\)/);
    ok(engine(p, ['--start', 'T2', '--now', T('10:21')]));
    ok(engine(p, ['--done', 'T2', '--now', T('10:40')]));
    ok(engine(p, ['--start', 'T3', '--now', T('10:41')]));
    assert.match(rowOf(text(p), 'T1') ?? '', /20m \(waited\)/);
    assert.doesNotMatch(rowOf(text(p), 'T2') ?? '', /waited/);
});

test('6: refused with exit 2 and nothing written', () =>
{
    const p = project();
    fs.mkdirSync(path.join(p.root, 'docs', 'other'), { recursive: true });
    fs.writeFileSync(path.join(p.root, 'docs', 'other', 'x.md'), document());
    refused(engine(p, ESTIMATES, {}, 'docs/other/x.md'), 2, /docs\/superpowers\/plans/);
    refused(engine(p, ESTIMATES, {}, 'docs/superpowers/plans/../plans/2026-12-12-csv.md'), 2, /\.\./);
    refused(engine(p, ESTIMATES, {}, path.join(p.root, 'notes.txt')), 2, /\.md/);
    const outside = fs.mkdtempSync(path.join(ROOT, 'out-'));
    fs.writeFileSync(path.join(outside, 'leak.md'), document());
    fs.symlinkSync(path.join(outside, 'leak.md'), path.join(p.root, 'docs', 'superpowers', 'plans', 'link.md'));
    refused(engine(p, ESTIMATES, {}, 'docs/superpowers/plans/link.md'), 2, /inside the project|real path/);
    const empty = project('# Plan\n\nNo tasks here.\n');
    refused(engine(empty, ESTIMATES), 2, /no `### Task <n>:` heading/);
    assert.deepStrictEqual(fs.existsSync(path.join(empty.root, '.alfred-mods')), false);
    for (const bad of [['--estimate', 'T1=25', '--estimate', 'T2=30'], [...ESTIMATES.slice(0, 4), '--estimate', 'T3=-1'], [...ESTIMATES.slice(0, 4), '--estimate', 'T3=100001']])
        refused(engine(p, bad), 2, /T3|0 to 100000/);
    assert.deepStrictEqual(fs.existsSync(p.file), false);
    assert.strictEqual(text(p), document());
    const s = started();
    const before = text(s);
    refused(engine(s, ['--done', 'T2', '--now', T('10:30')]), 2, /T2 is pending/);
    assert.strictEqual(text(s), before);
    assert.strictEqual(planFile(s).steps[1].status, 'pending');
    refused(engine(s, ['--done', 'T1', '--now', T('10:30')], { PLAN_TIME_TEST_NOW: '' }), 2, /--now/);
    const kit = project();
    fs.mkdirSync(path.join(kit.root, '.claude', 'kit'), { recursive: true });
    fs.writeFileSync(path.join(kit.root, '.claude', 'kit', 'plan-time.mjs'), '// stand-in\n');
    const tree = treeOf(kit);
    refused(engine(kit, ESTIMATES), 2, /claude-kit keeps this project's plan times - use `node \.claude\/kit\/plan-time\.mjs`/);
    assert.deepStrictEqual(treeOf(kit), tree);
});

test('7: a section with no closing --- exits 4 with the repair line; once the --- is back a bare call writes the section with T1 done', () =>
{
    const p = started();
    const section = sectionOf(text(p));
    const hand = text(p).replace(section.join('\n'), section.slice(0, -1).join('\n'));
    fs.writeFileSync(p.doc, hand);
    const r = engine(p, ['--done', 'T1', '--now', T('10:20')]);
    assert.strictEqual(r.code, 4);
    assert.match(r.err, /the plan file holds the new state; fix the section, then run: node \.claude\/hooks\/plan-time\.js /);
    assert.strictEqual(planFile(p).steps[0].status, 'done');
    assert.strictEqual(text(p), hand);
    fs.writeFileSync(p.doc, text(p).replace('\n### Task 1:', '\n---\n\n### Task 1:'));
    ok(engine(p, ['--now', T('10:30')]));
    assert.match(rowOf(text(p), 'T1') ?? '', /\| 20m \| - \| done \|/);
});

test('8: two calls started together on one plan both land', async () =>
{
    const p = started();
    const run = (argv: string[]): Promise<number | null> => new Promise((resolve) =>
        spawn(process.execPath, [ENTRY, REL, ...argv], { cwd: p.root, env: envOf(p), stdio: 'ignore' }).on('close', resolve));
    const codes = await Promise.all([run(['--done', 'T1', '--now', T('10:20')]), run(['--start', 'T2', '--now', T('10:20')])]);
    assert.deepStrictEqual(codes, [0, 0]);
    const steps = planFile(p).steps;
    assert.deepStrictEqual([steps[0].status, steps[1].status], ['done', 'in_progress']);
    assert.match(rowOf(text(p), 'T1') ?? '', /done/);
    assert.match(rowOf(text(p), 'T2') ?? '', /in progress/);
    assert.strictEqual(fs.existsSync(`${p.file}.lock`), false);
});

test('9: a plan file that is not JSON or has no steps array exits 3 and nothing is written', () =>
{
    for (const bad of ['not json {', '{"version":1}', '[]'])
    {
        const p = project();
        fs.mkdirSync(path.dirname(p.file), { recursive: true });
        fs.writeFileSync(p.file, bad);
        refused(engine(p, ['--start', 'T1', '--now', T('10:00')]), 3, /not a plan file/);
        assert.strictEqual(fs.readFileSync(p.file, 'utf8'), bad);
        assert.strictEqual(text(p), document());
    }
});

test('a call with no flag changes no step and a second one changes nothing; the plan is named by its basename without the date', () =>
{
    const p = started();
    const first = planFile(p);
    const out = ok(engine(p, ['--now', T('10:00')]));
    assert.match(out.out, /Total/);
    assert.deepStrictEqual(planFile(p), first);
    const md = text(p);
    ok(engine(p, ['--now', T('10:00')]));
    assert.strictEqual(text(p), md);
    assert.strictEqual(path.basename(p.file), 'csv.json');
});

// A document with CRLF line ends keeps them: the first section write and a later refresh both join their lines with CRLF.
test('a CRLF plan keeps CRLF through the section write and a refresh', () =>
{
    const p = project(document().replace(/\n/g, '\r\n'));
    ok(engine(p, [...ESTIMATES, '--now', T('10:00')]));
    ok(engine(p, ['--start', 'T1', '--now', T('10:00')]));
    ok(engine(p, ['--done', 'T1', '--start', 'T2', '--now', T('10:20')]));
    const md = text(p);
    assert.ok(md.includes('## Time\r\n'), 'the section is there');
    assert.ok(!/(?<!\r)\n/.test(md), 'every line end is CRLF');
    assert.match(md, /\| T1 Export projection \| 25m \| 20m \|/);
});

// A document with both line ends: the lines outside the section keep theirs, and the section's own lines take CRLF as the document does.
test('a plan with mixed line ends keeps every line outside the section as it was', () =>
{
    const lines = document().split('\n');
    const mixed = lines.map((l, i) => (i % 2 === 0 ? `${l}\r\n` : `${l}\n`)).join('').replace(/\r?\n$/, '');
    const p = project(mixed);
    ok(engine(p, [...ESTIMATES, '--now', T('10:00')]));
    ok(engine(p, ['--start', 'T1', '--now', T('10:00')]));
    ok(engine(p, ['--done', 'T1', '--now', T('10:20')]));
    const md = text(p);
    assert.match(md, /\| T1 Export projection \| 25m \| 20m \|/);
    for (const needle of ['### Task 2: Streamed endpoint', '### Task 3: Docs page', '**Goal:** export rows.'])
    {
        const at = mixed.indexOf(needle);
        const was = mixed.slice(at, mixed.indexOf('\n', at) + 1);
        assert.ok(md.includes(was), `${needle} keeps its own line end`);
    }
});
