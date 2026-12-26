// stack/hooks/plan-status.js - PF1 D7: the one writer of a plan folder's status.json.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync, spawn } from 'node:child_process';
import { scrubbed, testGitEnv } from '../scripts/hook-test-env.mts';
import * as layout from '../stack/hooks/layout.mts';
import { cardPaths, pathsToMove, quotePath } from '../stack/hooks/plan-status-wip.mts';
import { realLong } from '../scripts/test-paths.mts';          // lint check 71: no JS-resolver realpath in a new test file
import * as P from '../stack/hooks/plan-status-command.mts';
import type { PlanRef, ReadResult, Resolved, Result, Status, Task } from '../stack/hooks/plan-status-command.mts';

// The thin entry a project's Node starts by path, which the CLI case spawns; the child processes load its module.
const ENGINE = path.join(import.meta.dirname, '..', 'stack', 'hooks', 'plan-status.js');
const MODULE = path.join(import.meta.dirname, '..', 'stack', 'hooks', 'plan-status-command.mts');
// readStatus and resolvePlan answer with a union: each helper asserts the branch the case expects, which narrows it.
function failedRead(r: ReadResult, what = 'the read'): Extract<ReadResult, { ok: false }>
{
    assert.ok(!r.ok, `${what} fails`);
    return r;
}
function refusedRef(r: Resolved, what = 'the ref'): Extract<Resolved, { ok: false }>
{
    assert.ok(!r.ok, `${what} is refused`);
    return r;
}
function planRef(r: Resolved, what = 'the ref'): PlanRef
{
    assert.ok(r.ok, `${what} resolves`);
    return r;
}
const T0 = '2026-11-13T10:00:00Z';
// Every plan folder lives under ONE root, removed when the file's tests end.
const ROOT = realLong(fs.mkdtempSync(path.join(os.tmpdir(), 'plan-status-')));
test.after(() => fs.rmSync(ROOT, { recursive: true, force: true }));
const tmp = () => fs.mkdtempSync(path.join(ROOT, 'p-'));
type CardRow = [number, string, number | null];
const CARDS: CardRow[] = [[1, 'Export projection', 25], [2, 'Streamed endpoint', 30], [3, 'Docs page', 10]];
const markdown = (cards: CardRow[] = CARDS, eol = '\n'): string => ['# CSV export - plan', '', 'Oriented: docs.js show api', 'Asked: none', '', '## Tasks', '',
    ...cards.flatMap(([n, title, min]) => [`### Task ${n} - ${title}`, '', '- files: src/x.cs', ...(min === null ? [] : [`- estimate: ${min}m`]), '']),
    '## Decisions', '', '- none', ''].join(eol);
// A throwaway project holding one plan folder; `md: null` leaves the Markdown out.
interface Plan { root: string; id: string; dir: string; file: string; rel: string }
function plan({ id = 'csv', md = markdown() }: { id?: string; md?: string | null } = {}): Plan
{
    const root = tmp();
    const dir = path.join(root, '.alfred', 'docs', 'work', 'plans', id);
    fs.mkdirSync(dir, { recursive: true });
    if (md !== null) fs.writeFileSync(path.join(dir, `${id}.md`), md);
    return { root, id, dir, file: path.join(dir, 'status.json'), rel: `.alfred/docs/work/plans/${id}/` };
}
const call = (p: Plan, argv: string[], stdin = '', at = T0, env: Record<string, string> = {}): Result => P.run(argv, { cwd: p.root, stdin, now: () => new Date(at), env: { CLAUDE_PROJECT_DIR: p.root, ...env } });
// The status file as JSON.parse gives it: the suite reads and edits fields the Status type does not promise.
const read = (p: Plan) => JSON.parse(fs.readFileSync(p.file, 'utf8'));
type Doc = ReturnType<typeof read>;
// The first of a list the test expects to hold one.
const head = (list: string[]): string => { const [first] = list; assert.ok(first !== undefined, 'a first entry'); return first; };
const seed = (p: Plan, change: (s: Status) => void = () => {}): Status => { const s = P.emptyStatus('CSV export', P.stamp(new Date(T0))); change(s); fs.writeFileSync(p.file, `${JSON.stringify(s, null, 2)}\n`); return s; };

test('stamp: UTC to the minute', () =>
{
    assert.strictEqual(P.stamp(new Date('2026-11-13T10:42:59.999Z')), '2026-11-13T10:42Z');
    assert.match(P.stamp(), P.TIME_RE);
});

test('emptyStatus is valid and carries every key in the file order', () =>
{
    const s = P.emptyStatus('CSV export', '2026-11-13T10:00Z');
    assert.deepStrictEqual(Object.keys(s), P.KEYS);
    assert.deepStrictEqual(P.validate(s), []);
    assert.deepStrictEqual(s.resume, { note: null, next: null, at: '2026-11-13T10:00Z' });
});

test('validate names each problem by its field; an unknown key is none', () =>
{
    const bad = (change: (s: Doc) => void): string[] => { const s: Doc = P.emptyStatus('t', '2026-11-13T10:00Z'); change(s); return P.validate(s); };
    const task = (over = {}) => ({ id: '1', title: 't', status: 'todo', estimateMin: null, startedAt: null, doneAt: null, result: null, needs: null, why: null, card: null, by: null, ...over });
    assert.deepStrictEqual(bad((s) => { s.later = 1; s.tasks.push({ ...task(), extra: true }); }), []);
    assert.match(head(bad((s) => { s.tasks.push(task(), task()); })), /^tasks\[1\]\.id - /, 'one id twice');
    assert.match(head(bad((s) => { s.tasks.push(task({ id: '01' })); })), /^tasks\[0\]\.id - /);
    assert.match(head(bad((s) => { s.retiredIds = ['1']; s.tasks.push(task()); })), /^tasks\[0\]\.id - /, 'a retired id');
    assert.match(head(bad((s) => { s.tasks.push(task({ estimateMin: 2.5 })); })), /^tasks\[0\]\.estimateMin - /);
    assert.match(head(bad((s) => { s.tasks.push(task({ doneAt: 'yesterday' })); })), /^tasks\[0\]\.doneAt - /);
    assert.match(head(bad((s) => { s.gate = { at: 'x', verdict: 'passed', block: '' }; })), /^gate\.at - /);
    assert.match(head(bad((s) => { s.approval = { mode: 'auto', words: null }; })), /^approval\.mode - /);
    for (const mode of ['session', 'agents', 'serial', null]) assert.deepStrictEqual(bad((s) => { s.approval = { mode, words: null }; }), [], `an approval of mode ${mode} is valid`);
    assert.match(head(bad((s) => { s.decisions.push({ at: 'x' }); })), /^decisions\[0\]\.at - /);
    assert.match(head(bad((s) => { s.resume = null; })), /^resume - /);
    assert.strictEqual(bad((s) => { delete s.title; delete s.gate; }).length, 2, 'every problem, not the first alone');
    for (const not of [null, [], 'x', 7]) assert.strictEqual(P.validate(not).length, 1);
});

test('readStatus: absent, unreadable in each form, a bad shape and a good file - and it never throws', () =>
{
    const p = plan();
    assert.deepStrictEqual(failedRead(P.readStatus(p.dir)).why, 'absent');
    for (const garbage of ['', '{', '\ufeff{}', 'null', '[]'])
    {
        fs.writeFileSync(p.file, garbage);
        const r = failedRead(P.readStatus(p.dir), JSON.stringify(garbage));
        assert.deepStrictEqual([r.ok, ['unreadable', 'shape'].includes(String(r.why))], [false, true], JSON.stringify(garbage));
    }
    for (const garbage of ['', '{', '\ufeff{}']) { fs.writeFileSync(p.file, garbage); assert.strictEqual(failedRead(P.readStatus(p.dir)).why, 'unreadable', JSON.stringify(garbage)); }
    seed(p, (s) => { s.schema = 2; });
    const shape = failedRead(P.readStatus(p.dir));
    assert.deepStrictEqual([shape.why, /^schema - /.test(shape.detail)], ['shape', true]);
    const good = seed(p);
    assert.deepStrictEqual(P.readStatus(p.dir), { ok: true, status: good });
    fs.rmSync(p.file); fs.mkdirSync(p.file);
    assert.strictEqual(failedRead(P.readStatus(p.dir)).why, 'unreadable', 'a folder where the file is expected');
    assert.strictEqual(failedRead(P.readStatus(path.join(p.root, 'gone'))).why, 'absent');
});

test('readStatus: a file of exactly 1 MB reads, one byte over is unreadable (M7)', () =>
{
    const p = plan();
    const sized = (bytes: number) => { const s = P.emptyStatus('t', '2026-11-13T10:00Z'); s.resume.note = ''; const base = Buffer.byteLength(`${JSON.stringify(s, null, 2)}\n`); s.resume.note = 'x'.repeat(bytes - base); fs.writeFileSync(p.file, `${JSON.stringify(s, null, 2)}\n`); return fs.statSync(p.file).size; };
    assert.strictEqual(sized(P.MAX_BYTES - 1), P.MAX_BYTES - 1); assert.strictEqual(P.readStatus(p.dir).ok, true);
    assert.strictEqual(sized(P.MAX_BYTES), P.MAX_BYTES); assert.strictEqual(P.readStatus(p.dir).ok, true);
    assert.strictEqual(sized(P.MAX_BYTES + 1), P.MAX_BYTES + 1);
    const over = failedRead(P.readStatus(p.dir));
    assert.deepStrictEqual([over.why, over.detail], ['unreadable', 'over 1 MB']);
});

test('writeWhole: the text lands whole, no temp file is left, an old temp is swept', () =>
{
    const p = plan();
    const stale = `${p.file}.99999.tmp`; fs.writeFileSync(stale, 'x'); const old = new Date(Date.now() - 61000); fs.utimesSync(stale, old, old);
    const fresh = `${p.file}.99998.tmp`; fs.writeFileSync(fresh, 'x');
    P.writeWhole(p.file, '{"a":1}\n');
    assert.strictEqual(fs.readFileSync(p.file, 'utf8'), '{"a":1}\n');
    assert.deepStrictEqual(fs.readdirSync(p.dir).filter((n) => n.endsWith('.tmp')), [path.basename(fresh)], 'under a minute old is another call\'s');
    P.writeWhole(p.file, '{"a":2}\n');
    assert.strictEqual(fs.readFileSync(p.file, 'utf8'), '{"a":2}\n', 'over an existing file');
});

test('writeWhole: a rename refused as busy is retried five times, then throws and leaves no temp file', () =>
{
    const p = plan();
    const busy = (code: string) => Object.assign(new Error(code), { code });
    let calls = 0;
    P.writeWhole(p.file, 'a\n', { rename: (from, to) => { if (++calls < 3) throw busy('EPERM'); fs.renameSync(from, to); } });
    assert.deepStrictEqual([calls, fs.readFileSync(p.file, 'utf8')], [3, 'a\n']);
    calls = 0;
    assert.throws(() => P.writeWhole(p.file, 'b\n', { rename: () => { calls++; throw busy('EBUSY'); } }), { code: 'EBUSY' });
    assert.strictEqual(calls, 6, 'once and five retries');
    calls = 0;
    assert.throws(() => P.writeWhole(p.file, 'b\n', { rename: () => { calls++; throw busy('ENOSPC'); } }), { code: 'ENOSPC' });
    assert.strictEqual(calls, 1, 'another error is not retried');
    assert.deepStrictEqual([fs.readFileSync(p.file, 'utf8'), fs.readdirSync(p.dir).filter((n) => n.endsWith('.tmp'))], ['a\n', []]);
});

const REL = '.alfred/docs/work/plans/csv/';
const lines = (r: Result): string[] => r.out.split('\n').filter(Boolean);
const ok = (r: Result, re?: RegExp): Result => { assert.strictEqual(r.code, 0, r.err); assert.strictEqual(r.err, ''); if (re) assert.match(r.out, re); return r; };
const refused = (r: Result, code: number, re: RegExp): Result => { assert.deepStrictEqual([r.code, r.out], [code, ''], r.err); assert.match(r.err, re); assert.strictEqual(r.err.trimEnd().split('\n').length, 1, 'one line'); return r; };
const untouched = <T,>(p: Plan, fn: () => T): T => { const state = () => (fs.existsSync(p.file) ? [fs.readFileSync(p.file, 'utf8'), fs.statSync(p.file).mtimeMs] : null); const before = state(); const r = fn(); assert.deepStrictEqual(state(), before, 'the bytes and the mtime'); return r; };
const edit = (p: Plan, change: (s: Doc) => void): void => { const s = read(p); change(s); fs.writeFileSync(p.file, `${JSON.stringify(s, null, 2)}\n`); };
const mdOf = (p: Plan): string => path.join(p.dir, `${p.id}.md`);

test('run: a usage refusal is exit 2 with one stderr line and no stdout', () =>
{
    const p = plan();
    refused(call(p, []), 2, /^plan-status: no verb - one of sync, gate, approve, /);
    refused(call(p, ['tick', '--plan', 'csv']), 2, /^plan-status: unknown verb 'tick'/);
    refused(call(p, ['sync']), 2, /^plan-status: sync needs --plan <ref>\n$/);
    refused(call(p, ['sync', '--plan']), 2, /^plan-status: --plan needs a value/);
    refused(call(p, ['sync', '--plan', 'csv', '--force']), 2, /^plan-status: unknown flag --force/);
    refused(call(p, ['sync', '--plan', 'csv', '--task', '1']), 2, /^plan-status: sync takes no --task/);
    refused(call(p, ['list', '--plan', 'csv']), 2, /^plan-status: list takes no --plan/);
    refused(call(p, ['check']), 2, /^plan-status: check needs --plan <ref> or --all/);
    refused(call(p, ['check', '--plan', 'csv', '--all']), 2, /^plan-status: check needs --plan <ref> or --all/);
});

test('resolvePlan: a bare id, the folder, its Markdown and a backslash path name one plan', () =>
{
    const p = plan();
    const at = { cwd: p.root, env: { CLAUDE_PROJECT_DIR: p.root } };
    const want = { ok: true, id: 'csv', dir: p.dir, md: path.join(p.dir, 'csv.md'), rel: REL, root: p.root };
    for (const ref of ['csv', '.alfred/docs/work/plans/csv', '.alfred/docs/work/plans/csv/', '.alfred/docs/work/plans/csv/csv.md', '.alfred\\docs\\work\\plans\\csv', '.alfred\\docs\\work\\plans\\csv\\csv.md', p.dir])
        assert.deepStrictEqual(P.resolvePlan(ref, at), want, ref);
    assert.strictEqual(planRef(P.resolvePlan('csv', { cwd: path.join(p.root, '.alfred'), env: at.env })).dir, p.dir, 'a bare id goes by the root, not the cwd');
    assert.strictEqual(planRef(P.resolvePlan('new-one', at)).dir, path.join(path.dirname(p.dir), 'new-one'), 'the folder need not exist');
    const other = tmp();
    assert.strictEqual(planRef(P.resolvePlan(p.dir, { cwd: other, env: { CLAUDE_PROJECT_DIR: other } })).rel, `${p.dir.split(path.sep).join('/')}/`, 'outside the root: the absolute path');
    const rows: [string, RegExp][] = [['', /no --plan/], ['csv.md', /a plan id carries no \.md/], ['con', /is not a plan id/], ['csv.', /is not a plan id/], ['a'.repeat(129), /is not a plan id/],
        ['.alfred/docs/work/plans/old-export.md', /a flat plan has no status\.json/], ['.alfred/docs/work/plans/csv/other.md', /not a plan folder/], ['src/csv', /not a plan folder/]];
    for (const [ref, re] of rows) assert.match(refusedRef(P.resolvePlan(ref, at), ref).why, re, ref);
});

test('resolvePlan: the disk\'s spelling of the id', (t) =>
{
    const p = plan();
    if (!fs.existsSync(path.join(path.dirname(p.dir), 'CSV'))) return t.skip('a case-sensitive disk');
    const r = planRef(P.resolvePlan('.alfred/docs/work/plans/CSV', { cwd: p.root, env: { CLAUDE_PROJECT_DIR: p.root } }));
    assert.deepStrictEqual([r.id, r.rel, path.basename(String(r.md))], ['csv', REL, 'csv.md']);
});

test('parseStdin: a label starts its value once; other lines continue it; a $ and a backtick stay text', () =>
{
    const got = P.parseStdin('lead-in\nresult: dotnet test - 4 passed\n  $HOME `id` "q"\nresult: a quoted result line\nwhy: late\n\n\n', ['result', 'why']);
    assert.deepStrictEqual(got, { result: 'dotnet test - 4 passed\n  $HOME `id` "q"\nresult: a quoted result line', why: 'late' });
    assert.deepStrictEqual(P.parseStdin('Result: x\n result: y\n', ['result']), {}, 'a label is exact and opens its line');
    assert.deepStrictEqual(P.parseStdin('result:\n', ['result']), { result: '' });
    assert.deepStrictEqual(P.parseStdin('', ['result']), {});
});

test('parseStdin: CRLF input', () =>
{
    assert.deepStrictEqual(P.parseStdin('choice: a\r\nmore\r\nprecedent: b\r\n', ['choice', 'precedent']), { choice: 'a\nmore', precedent: 'b' });
});

test('parseCards: the title, the cards, the estimates; CRLF; each problem', () =>
{
    assert.deepStrictEqual(P.parseCards(markdown()), { title: 'CSV export', problems: [],
        cards: [{ id: '1', title: 'Export projection', estimateMin: 25 }, { id: '2', title: 'Streamed endpoint', estimateMin: 30 }, { id: '3', title: 'Docs page', estimateMin: 10 }] });
    assert.deepStrictEqual(P.parseCards(markdown(CARDS, '\r\n')), P.parseCards(markdown()));
    assert.deepStrictEqual(P.parseCards(markdown([[1, 'A', null], [2, 'B', null]])).cards.map((c) => c.estimateMin), [null, null]);
    assert.deepStrictEqual(P.parseCards('no heading\n'), { title: null, cards: [], problems: [] });
    assert.deepStrictEqual(P.parseCards(markdown([[1, 'A', 5], [1, 'B', 5]])).problems, ['task 1 - two cards carry this id']);
    assert.deepStrictEqual(P.parseCards(markdown([[1, 'A', 5], [2, 'B', null]])).problems, ['estimates on some cards only (none on task 2)']);
    for (const bad of ['### Task - A', '### Task 02 - A', '### Task 1a - A', '### Task'])
        assert.match(head(P.parseCards(`# T - plan\n\n${bad}\n`).problems), /^line 3 - a card with no whole-number id$/, bad);
    assert.deepStrictEqual(P.parseCards('# T - plan\n\n### Tasks overview\n').problems, [], 'not a card heading');
});

test('sync: a block fenced with four marks holds the three-mark block it shows', () =>
{
    const md = ['# T - plan', '', '### Task 1 - One', '', '````md', '```markdown', '### Task 9 - a quoted template', '```', '````', '', '### Task 2 - Two', ''].join('\n');
    assert.deepStrictEqual(P.parseCards(md).cards.map((c) => c.id), ['1', '2']);
});

test('sync: a heading inside a fence is no card', () =>
{
    const md = ['# CSV export - plan', '', '## Tasks', '', '### Task 1 - One', '', '```markdown', '### Task 9 - a quoted template', '- estimate: 99m', '```', '- estimate: 5m', '', '~~~', '### Task - no id', '~~~', '', '### Task 2 - Two', '- estimate: 10 m', ''].join('\n');
    assert.deepStrictEqual(P.parseCards(md), { title: 'CSV export', cards: [{ id: '1', title: 'One', estimateMin: 5 }, { id: '2', title: 'Two', estimateMin: 10 }], problems: [] });
});

test('counts and resumeText: what the lines and the hooks read', () =>
{
    const s: Doc = P.emptyStatus('t', '2026-11-13T10:00Z');
    assert.deepStrictEqual([P.counts(s), P.resumeText(s)], [{ total: 0, done: 0, todo: 0, in_progress: 0, blocked: 0, failed: 0 }, 'no task left']);
    s.tasks = ['done', 'blocked', 'todo'].map((status, i) => ({ id: String(i + 1), status }));
    s.resume = { note: 'step 4 BUILD\n  mode session', next: '2', at: s.updatedAt };
    assert.deepStrictEqual([P.counts(s), P.resumeText(s)], [{ total: 3, done: 1, todo: 1, in_progress: 0, blocked: 1, failed: 0 }, 'step 4 BUILD mode session - next task 2']);
});

test('sync: creates status.json from the Markdown; run again with nothing new it leaves the bytes and the mtime', () =>
{
    const p = plan();
    assert.deepStrictEqual(lines(ok(call(p, ['sync', '--plan', 'csv']))), [`plan-status: sync ok - plan csv (${REL})`, 'Tasks: 0 of 3 done', 'Resume: next task 1']);
    const s = read(p);
    assert.deepStrictEqual(Object.keys(s), P.KEYS);
    assert.deepStrictEqual(s.tasks.map((t: Task) => [t.id, t.title, t.status, t.estimateMin, Object.keys(t).join()]),
        [['1', 'Export projection', 'todo', 25, P.TASK_KEYS.join()], ['2', 'Streamed endpoint', 'todo', 30, P.TASK_KEYS.join()], ['3', 'Docs page', 'todo', 10, P.TASK_KEYS.join()]]);
    assert.deepStrictEqual([s.title, s.updatedAt, s.approvedAt, s.resume], ['CSV export', '2026-11-13T10:00Z', null, { note: null, next: '1', at: '2026-11-13T10:00Z' }]);
    assert.strictEqual(fs.readFileSync(p.file, 'utf8'), `${JSON.stringify(s, null, 2)}\n`, 'two-space JSON, LF, one final newline');
    const again = untouched(p, () => ok(call(p, ['sync', '--plan', 'csv'], '', '2026-11-13T11:00:00Z')));
    assert.deepStrictEqual(lines(again), [`plan-status: sync - nothing to change - plan csv (${REL})`, 'Tasks: 0 of 3 done', 'Resume: next task 1']);
    assert.deepStrictEqual(fs.readdirSync(p.dir).sort(), ['csv.md', 'status.json'], 'no lock and no temp file left');
    const crlf = plan({ md: markdown(CARDS, '\r\n') });
    ok(call(crlf, ['sync', '--plan', 'csv']));
    assert.deepStrictEqual(read(crlf).tasks, s.tasks, 'a CRLF Markdown');
    const bs = plan();
    ok(call(bs, ['sync', '--plan', '.alfred\\docs\\work\\plans\\csv']), /^plan-status: sync ok - plan csv \(\.alfred\/docs\/work\/plans\/csv\/\)\n/);
});

test('sync again: a new card at its place, a todo title and a never-started estimate refreshed, a todo task whose card is gone dropped', () =>
{
    const p = plan();
    ok(call(p, ['sync', '--plan', 'csv']));
    edit(p, (s) => { Object.assign(s.tasks[2], { status: 'in_progress', startedAt: '2026-11-13T10:01Z' }); });
    fs.writeFileSync(mdOf(p), markdown([[1, 'Export projection v2', 40], [4, 'Auth check', 15], [3, 'Docs page v2', 99]]));
    ok(call(p, ['sync', '--plan', 'csv'], '', '2026-11-13T10:30:00Z'));
    const s = read(p);
    assert.deepStrictEqual(s.tasks.map((t: Task) => [t.id, t.title, t.estimateMin]), [['1', 'Export projection v2', 40], ['4', 'Auth check', 15], ['3', 'Docs page', 10]], 'a started task keeps its title and its estimate');
    assert.deepStrictEqual([s.dropped, s.retiredIds], [[{ id: '2', title: 'Streamed endpoint', at: '2026-11-13T10:30Z', why: 'card removed from the plan' }], ['2']]);
    fs.writeFileSync(mdOf(p), markdown([[1, 'A', 40], [4, 'B', 15]]));
    ok(call(p, ['sync', '--plan', 'csv']));
    assert.deepStrictEqual(read(p).tasks.map((t: Task) => t.id), ['1', '4', '3'], 'a task past todo whose card is gone stays, after the task it followed');
    fs.writeFileSync(mdOf(p), markdown([[1, 'A', 40], [2, 'Back again', 5], [4, 'B', 15]]));
    untouched(p, () => refused(call(p, ['sync', '--plan', 'csv']), 2, /^plan-status: sync refused: task 2 - a retired id\n$/));
});

test('sync: each refusal is exit 2 and writes nothing', () =>
{
    const rows: [string, RegExp][] = [[markdown([[1, 'A', 5], [1, 'B', 5]]), /sync refused: task 1 - two cards carry this id/], [markdown().replace('### Task 2 - ', '### Task - '), /sync refused: line \d+ - a card with no whole-number id/],
        [markdown([[1, 'A', 5], [2, 'B', null]]), /sync refused: estimates on some cards only/]];
    for (const [md, re] of rows) { const p = plan({ md }); refused(call(p, ['sync', '--plan', 'csv']), 2, re); assert.strictEqual(fs.existsSync(p.file), false); }
    const named = plan({ md: null });
    fs.writeFileSync(path.join(named.dir, 'plan.md'), markdown());
    refused(call(named, ['sync', '--plan', 'csv']), 2, /^plan-status: sync refused: no csv\.md in the plan folder\n$/);
    const flat = plan();
    fs.writeFileSync(path.join(path.dirname(flat.dir), 'csv.md'), '# flat\n');
    refused(call(flat, ['sync', '--plan', 'csv']), 2, /sync refused: a flat csv\.md holds this id/);
    refused(call(flat, ['sync', '--plan', 'con']), 2, /^plan-status: 'con' is not a plan id/);
    assert.deepStrictEqual(fs.readdirSync(flat.dir), ['csv.md']);
});

test('a status.json that is not a schema 1 file is exit 3, names the field and is never overwritten', () =>
{
    const withTask = (change: (s: Doc) => void) => { const s: Doc = P.emptyStatus('t', '2026-11-13T10:00Z'); s.tasks.push({ id: '1', title: 't', status: 'todo', estimateMin: null, startedAt: null, doneAt: null, result: null, needs: null, why: null, card: null, by: null }); change(s); return JSON.stringify(s); };
    const forms = { empty: '', brace: '{', bom: '\ufeff{}', 'over 1 MB': ' '.repeat(P.MAX_BYTES + 1), 'schema 2': withTask((s) => { s.schema = 2; }), 'a missing key': withTask((s) => { delete s.gate; }),
        'a bad status': withTask((s) => { s.tasks[0].status = 'DONE'; }), 'a bad time': withTask((s) => { s.updatedAt = '2026-11-13 10:00'; }) };
    for (const [name, text] of Object.entries(forms))
    {
        const p = plan();
        fs.writeFileSync(p.file, text);
        const r = untouched(p, () => call(p, ['sync', '--plan', 'csv']));
        assert.deepStrictEqual([r.code, r.out], [3, ''], name);
        assert.match(r.err, /^plan-status: status\.json is not a schema 1 status file: .+ - the user's to repair \(the docs hook refuses a model's edit\): ask them to fix the file, or to delete it and run sync \(it rebuilds the tasks at todo\)\n$/, name);
        assert.strictEqual(call(p, ['check', '--plan', 'csv']).code, 3, name);
    }
    const named = plan();
    fs.writeFileSync(named.file, forms['a bad status']);
    assert.match(call(named, ['sync', '--plan', 'csv']).err, /: tasks\[0\]\.status - /, 'the line names the field');
});

test('a write keeps a key it does not know, after the known ones', () =>
{
    const p = plan();
    ok(call(p, ['sync', '--plan', 'csv']));
    edit(p, (s) => { s.later = { a: 1 }; s.tasks[0].extra = 'x'; });
    fs.writeFileSync(mdOf(p), markdown([...CARDS, [4, 'New', 5]]));
    ok(call(p, ['sync', '--plan', 'csv']));
    const got = read(p);
    assert.deepStrictEqual([Object.keys(got), got.later, Object.keys(got.tasks[0]), got.tasks[0].extra, got.tasks.length], [[...P.KEYS, 'later'], { a: 1 }, [...P.TASK_KEYS, 'extra'], 'x', 4]);
});

test('the lock: a held lock is exit 4 after the wait and stays; a stale one is taken over', () =>
{
    const p = plan();
    ok(call(p, ['sync', '--plan', 'csv']));
    fs.writeFileSync(mdOf(p), markdown([...CARDS, [4, 'New', 5]]));
    const lock = `${p.file}.lock`;
    fs.writeFileSync(lock, '1');
    const t0 = Date.now();
    untouched(p, () => refused(call(p, ['sync', '--plan', 'csv']), 4, /^plan-status: status\.json\.lock is held - run the call again\n$/));
    assert.ok(Date.now() - t0 >= 1400 && fs.existsSync(lock), 'it waited, and left the other call\'s lock');
    const old = new Date(Date.now() - 6000);
    fs.utimesSync(lock, old, old);
    ok(call(p, ['sync', '--plan', 'csv']));
    assert.deepStrictEqual([read(p).tasks.length, fs.existsSync(lock)], [4, false]);
});

test('a plan folder that cannot be written is exit 4', { skip: process.platform === 'win32' || (process.getuid && process.getuid() === 0) }, () =>
{
    const p = plan();
    fs.chmodSync(p.dir, 0o555);
    try { refused(call(p, ['sync', '--plan', 'csv']), 4, /^plan-status: cannot write in \.alfred\/docs\/work\/plans\/csv\/: E(ACCES|PERM)\n$/); }
    finally { fs.chmodSync(p.dir, 0o755); }
});

test('check: one plan or --all; each problem is a !! line and the exit is 3', () =>
{
    const p = plan();
    assert.deepStrictEqual(lines(ok(call(p, ['check', '--plan', 'csv']))), [`plan-status: check - no status yet - run sync - plan csv (${REL})`]);
    assert.deepStrictEqual(lines(ok(call(p, ['check', '--all']))), ['plan-status: check ok - 0 checked']);
    ok(call(p, ['sync', '--plan', 'csv']));
    assert.deepStrictEqual(lines(ok(call(p, ['check', '--plan', 'csv']))), [`plan-status: check ok - plan csv (${REL})`]);
    assert.deepStrictEqual(lines(ok(call(p, ['check', '--all']))), ['plan-status: check ok - 1 checked']);
    edit(p, (s) => { s.tasks[0].status = 'DONE'; delete s.gate; });
    const r = untouched(p, () => call(p, ['check', '--all']));
    assert.deepStrictEqual([r.code, r.err], [3, 'plan-status: check found 2 problems\n']);
    assert.deepStrictEqual(lines(r).map((l) => l.replace(/ - .*/, '')).sort(), ['!! csv: gate', '!! csv: tasks[0].status']);
    fs.writeFileSync(p.file, '{');
    assert.match(call(p, ['check', '--plan', 'csv']).out, /^!! csv: status\.json unreadable - /);
});

test('list: every folder plan on a line, the flat plans counted in one', () =>
{
    const p = plan();
    ok(call(p, ['sync', '--plan', 'csv']));
    const plans = path.dirname(p.dir);
    const put = (rel: string, text: string) => { fs.mkdirSync(path.dirname(path.join(plans, rel)), { recursive: true }); fs.writeFileSync(path.join(plans, rel), text); };
    put('draft/draft.md', markdown()); put('broken/broken.md', markdown()); put('broken/status.json', '{'); put('notes/readme.md', 'x');
    put('old-a.md', '# a\n'); put('old-b.md', '# b\n\nCompleted: 2026-10-01\n');
    assert.deepStrictEqual(lines(ok(call(p, ['list']))), ['plan-status: list ok', 'broken - unreadable (.alfred/docs/work/plans/broken/)',
        `csv - not approved - 0 of 3 done - next task 1 (${REL})`, 'draft - not synced (.alfred/docs/work/plans/draft/)', 'flat: 2']);
    assert.deepStrictEqual(lines(ok(call(plan({ md: null }), ['list']))), ['plan-status: list ok', 'no plan']);
});

test('the CLI: the exit code is the verb\'s, stdout and stderr carry the lines', () =>
{
    const p = plan();
    const cli = (argv: string[], input = '') => spawnSync(process.execPath, [ENGINE, ...argv], { cwd: p.root, input, encoding: 'utf8', env: { ...scrubbed(process.env), CLAUDE_PROJECT_DIR: p.root } });
    const first = cli(['sync', '--plan', '.alfred/docs/work/plans/csv']);
    assert.deepStrictEqual([first.status, first.stderr, first.stdout.split('\n')[0]], [0, '', `plan-status: sync ok - plan csv (${REL})`]);
    assert.match(read(p).updatedAt, P.TIME_RE);
    const bad = cli(['tick', '--plan', 'csv']);
    assert.deepStrictEqual([bad.status, bad.stdout], [2, '']);
    fs.writeFileSync(p.file, '{');
    assert.strictEqual(cli(['sync', '--plan', 'csv']).status, 3);
    assert.strictEqual(fs.readFileSync(p.file, 'utf8'), '{');
});

const GATE = ['Oriented:  verified', 'Asked:     verified', 'Decisions: 2 entries, each with its precedent', 'Scope:     matches', 'Existence: 6 names checked, 0 unverified',
    'Passes:    risk pass | scope pass | existence pass | edges pass | soundness pass', 'Findings:  none', 'Gated:     passed'].join('\n');
const SUITE = 'suite: npm test - 412 passed, 0 failed\n';
// A plan approved at 10:05 from the three cards.
function approved(opts?: { id?: string; md?: string | null }): Plan { const p = plan(opts); ok(call(p, ['approve', '--plan', 'csv', '--mode', 'session'], '', '2026-11-13T10:05:00Z')); return p; }

test('gate: stores the eight-field block, its verdict and the time; a missing label is refused', () =>
{
    const p = plan();
    refused(call(p, ['gate', '--plan', 'csv'], GATE), 2, /^plan-status: no status yet - run sync\n$/);
    ok(call(p, ['sync', '--plan', 'csv']));
    assert.deepStrictEqual(lines(ok(call(p, ['gate', '--plan', 'csv'], `${GATE}\r\n\r\n`, '2026-11-13T09:58:00Z'))), [`plan-status: gate ok - plan csv (${REL})`, 'Gated: passed', 'Resume: next task 1']);
    assert.deepStrictEqual(read(p).gate, { at: '2026-11-13T09:58Z', verdict: 'passed', block: GATE });
    for (const label of ['Oriented', 'Passes', 'Gated']) untouched(p, () => refused(call(p, ['gate', '--plan', 'csv'], GATE.replace(`${label}:`, `${label} -`)), 2, new RegExp(`^plan-status: gate refused: no ${label}: line\\n$`)));
    ok(call(p, ['gate', '--plan', 'csv'], GATE.replace('none', 'x'.repeat(5000))));
    const g = read(p).gate;
    assert.deepStrictEqual([g.block.length, g.block.endsWith('...'), g.verdict], [4000, true, 'passed'], 'the verdict is read before the cut');
});

test('approve: syncs, stamps the time with the mode or the words; the same approval changes nothing', () =>
{
    const p = plan();                                         // no status.json yet: approve syncs first
    assert.deepStrictEqual(lines(ok(call(p, ['approve', '--plan', 'csv', '--mode', 'session'], '', '2026-11-13T10:05:00Z'))),
        [`plan-status: approve ok - plan csv (${REL})`, 'Approved: 2026-11-13T10:05Z - mode session', 'Resume: next task 1']);
    assert.deepStrictEqual([read(p).approvedAt, read(p).approval, read(p).tasks.length], ['2026-11-13T10:05Z', { mode: 'session', words: null }, 3]);
    untouched(p, () => ok(call(p, ['approve', '--plan', 'csv', '--mode', 'session'], '', '2026-11-13T11:00:00Z'), /^plan-status: approve - nothing to change - /));
    ok(call(p, ['approve', '--plan', 'csv', '--mode', 'agents'], '', '2026-11-13T11:00:00Z'));
    assert.deepStrictEqual([read(p).approvedAt, read(p).approval.mode], ['2026-11-13T10:05Z', 'agents'], 'R6: the approval alone');
    untouched(p, () => refused(call(p, ['sync', '--plan', 'csv']), 2, /^plan-status: sync refused: the plan is approved - redesign reopens it\n$/));
    const w = plan();
    ok(call(w, ['approve', '--plan', 'csv'], 'words: go ahead,\n"ship" it\n', '2026-11-13T10:05:00Z'), /^Approved: 2026-11-13T10:05Z - "go ahead, "ship" it"$/m);
    assert.deepStrictEqual(read(w).approval, { mode: null, words: 'go ahead,\n"ship" it' });
});

// A serial-seats pick (the user's pick, 2026-12-09) is its own stamp mode: recorded as `agents` it read back as the parallel
// dispatch on a resume, which is the shared-tree build the mode exists to stop. An older file with `session` or `agents` reads as before.
test('approve: --mode serial is a third mode, printed and kept apart from agents; an older agents or session file still reads', () =>
{
    const p = plan();
    assert.deepStrictEqual(lines(ok(call(p, ['approve', '--plan', 'csv', '--mode', 'serial'], '', '2026-11-13T10:05:00Z'))),
        [`plan-status: approve ok - plan csv (${REL})`, 'Approved: 2026-11-13T10:05Z - mode serial', 'Resume: next task 1']);
    assert.deepStrictEqual(read(p).approval, { mode: 'serial', words: null });
    assert.match(lines(ok(call(p, ['resume', '--plan', 'csv']))).join('\n'), /^Approved: 2026-11-13T10:05Z - mode serial$/m, 'a resume reads it back');
    for (const old of ['agents', 'session'])
    {
        const q = plan();
        ok(call(q, ['approve', '--plan', 'csv', '--mode', old], '', '2026-11-13T10:05:00Z'));
        assert.match(lines(ok(call(q, ['resume', '--plan', 'csv']))).join('\n'), new RegExp(`^Approved: 2026-11-13T10:05Z - mode ${old}$`, 'm'), `an approval of mode ${old} reads as before`);
    }
});

test('approve: refused with neither a mode nor words, a mode that is none, no task, a bad card - and nothing is written', () =>
{
    const p = plan();
    refused(call(p, ['approve', '--plan', 'csv']), 2, /^plan-status: approve needs --mode session\|agents\|serial or a words: line\n$/);
    refused(call(p, ['approve', '--plan', 'csv'], 'words:\n'), 2, /approve needs --mode/);
    refused(call(p, ['approve', '--plan', 'csv', '--mode', 'auto']), 2, /^plan-status: --mode is session, agents or serial\n$/);
    const empty = plan({ md: markdown([]) });
    refused(call(empty, ['approve', '--plan', 'csv', '--mode', 'session']), 2, /^plan-status: approve refused: no task\n$/);
    const bad = plan({ md: markdown([[1, 'A', 5], [1, 'B', 5]]) });
    refused(call(bad, ['approve', '--plan', 'csv', '--mode', 'session']), 2, /^plan-status: approve refused: task 1 - two cards carry this id\n$/);
    assert.deepStrictEqual([p, empty, bad].map((x) => fs.existsSync(x.file)), [false, false, false]);
});

test('redesign: reopens the design with approvedAt kept, takes the task in flight back to todo; approve closes it', () =>
{
    const p = approved();
    refused(call(plan(), ['redesign', '--plan', 'csv'], 'why: x\n'), 2, /no status yet - run sync/);
    ok(call(p, ['gate', '--plan', 'csv'], GATE, '2026-11-13T10:05:00Z'));
    edit(p, (s) => { Object.assign(s.tasks[0], { status: 'in_progress', startedAt: '2026-11-13T10:06Z' }); });
    untouched(p, () => refused(call(p, ['redesign', '--plan', 'csv'], 'why: x\n'), 2, /^plan-status: redesign refused: task 1 is in_progress - name it with --task\n$/));
    untouched(p, () => refused(call(p, ['redesign', '--plan', 'csv', '--task', '2'], 'why: x\n'), 2, /redesign refused: task 2 is not in_progress/));
    ok(call(p, ['redesign', '--plan', 'csv', '--task', '1'], 'why: the export must stream\n', '2026-11-13T10:20:00Z'));
    const s = read(p);
    assert.deepStrictEqual([s.reopenedAt, s.approvedAt, s.gate], ['2026-11-13T10:20Z', '2026-11-13T10:05Z', null], 'D5: approvedAt is never cleared');
    assert.deepStrictEqual(s.reopens, [{ at: '2026-11-13T10:20Z', why: 'the export must stream', approvedAt: '2026-11-13T10:05Z', gate: { at: '2026-11-13T10:05Z', verdict: 'passed', block: GATE }, task: '1' }]);
    assert.deepStrictEqual([s.tasks[0].status, s.tasks[0].startedAt, s.tasks[0].estimateMin, s.tasks[0].why], ['todo', '2026-11-13T10:06Z', 25, 'the export must stream']);
    untouched(p, () => refused(call(p, ['redesign', '--plan', 'csv'], 'why: again\n'), 2, /redesign refused: the design is already reopened/));
    untouched(p, () => refused(call(p, ['complete', '--plan', 'csv', '--with-open'], SUITE), 2, /complete refused: the design is reopened - approve it again first/));
    fs.writeFileSync(mdOf(p), markdown([[1, 'Export projection, streamed', 60], [2, 'Streamed endpoint', 30], [3, 'Docs page', 10]]));
    ok(call(p, ['approve', '--plan', 'csv', '--mode', 'session'], '', '2026-11-13T10:40:00Z'));
    const a = read(p);
    assert.deepStrictEqual([a.approvedAt, a.reopenedAt, a.reopens.length, a.tasks[0].title, a.tasks[0].estimateMin], ['2026-11-13T10:40Z', null, 1, 'Export projection, streamed', 25], 'the estimate of a started task stays frozen');
    const fresh = plan();
    ok(call(fresh, ['sync', '--plan', 'csv']));
    refused(call(fresh, ['redesign', '--plan', 'csv'], 'why: x\n'), 2, /redesign refused: the plan is not approved/);
    const two = approved();
    edit(two, (s) => { s.tasks[0].status = 'in_progress'; s.tasks[1].status = 'in_progress'; });
    refused(call(two, ['redesign', '--plan', 'csv', '--task', '1'], 'why: x\n'), 2, /redesign refused: task 2 is in_progress - finish or block it first/);
});

test('cursor, decide, deviate, conformance: what each stores and refuses; a value is cut at its cap', () =>
{
    const p = approved();
    const c = (verb: string, stdin: string, at = T0, extra: string[] = []) => call(p, [verb, '--plan', 'csv', ...extra], stdin, at);
    assert.strictEqual(lines(ok(c('cursor', 'note: step 4 BUILD - mode session\n', '2026-11-13T10:10:00Z'))).pop(), 'Resume: step 4 BUILD - mode session - next task 1');
    assert.deepStrictEqual(read(p).resume, { note: 'step 4 BUILD - mode session', next: '1', at: '2026-11-13T10:10Z' });
    untouched(p, () => ok(c('cursor', 'note: step 4 BUILD - mode session\n', '2026-11-13T12:00:00Z'), /cursor - nothing to change/));
    refused(c('cursor', ''), 2, /^plan-status: cursor needs a note: line\n$/);
    ok(c('decide', 'choice: stream with IAsyncEnumerable\nprecedent: ExportController.cs:41\n', '2026-11-13T10:12:00Z', ['--task', '2']));
    ok(c('decide', 'choice: a\nprecedent: b\n', '2026-11-13T10:13:00Z'));
    assert.deepStrictEqual(read(p).decisions, [{ at: '2026-11-13T10:12Z', task: '2', choice: 'stream with IAsyncEnumerable', precedent: 'ExportController.cs:41' }, { at: '2026-11-13T10:13Z', task: null, choice: 'a', precedent: 'b' }]);
    refused(c('decide', 'choice: a\n'), 2, /^plan-status: decide needs a precedent: line\n$/);
    refused(c('decide', 'choice: a\nprecedent: b\n', T0, ['--task', '9']), 2, /^plan-status: decide refused: unknown task 9\n$/);
    ok(c('deviate', 'what: a DTO, not the entity\nwhy: the entity leaks the tenant id\nasked: yes, use a DTO\n', '2026-11-13T10:30:00Z', ['--task', '1']));
    ok(c('deviate', 'what: w\nwhy: y\n', '2026-11-13T10:31:00Z'));
    assert.deepStrictEqual(read(p).deviations, [{ at: '2026-11-13T10:30Z', task: '1', what: 'a DTO, not the entity', why: 'the entity leaks the tenant id', asked: 'yes, use a DTO' }, { at: '2026-11-13T10:31Z', task: null, what: 'w', why: 'y', asked: null }]);
    refused(c('deviate', 'what: w\n'), 2, /^plan-status: deviate needs a why: line\n$/);
    ok(c('conformance', 'verdict: conforms\nreviewer: aspnet-verifier, pass 1\n', '2026-11-13T11:00:00Z'), /^Conformance: conforms$/m);
    assert.deepStrictEqual(read(p).conformance, { at: '2026-11-13T11:00Z', verdict: 'conforms', reviewer: 'aspnet-verifier, pass 1', skipped: null });
    ok(c('conformance', 'skipped: "skip it, I read the diff myself"\n', '2026-11-13T11:05:00Z'), /^Conformance: skipped$/m);
    assert.deepStrictEqual(read(p).conformance, { at: '2026-11-13T11:05Z', verdict: 'skipped', reviewer: null, skipped: '"skip it, I read the diff myself"' });
    refused(c('conformance', 'verdict: conforms\n'), 2, /^plan-status: conformance needs a reviewer: or a skipped: line\n$/);
    refused(c('conformance', 'reviewer: r\n'), 2, /^plan-status: conformance needs a verdict: line\n$/);
    ok(c('decide', `choice: ${'c'.repeat(1000)}\nprecedent: ${'p'.repeat(1001)}\n`));
    const d = read(p).decisions.pop();
    assert.deepStrictEqual([d.choice.length, d.choice.endsWith('c'), d.precedent.length, d.precedent.endsWith('p...')], [1000, true, 1000, true], 'R4: at the cap whole, one over cut');
});

test('complete: needs the approval, a suite, no task in flight and every task done unless --with-open; then every write is refused', () =>
{
    const p = approved();
    const done = (t: Task) => Object.assign(t, { status: 'done', startedAt: '2026-11-13T10:06Z', doneAt: '2026-11-13T10:30Z', result: 'r' });
    refused(call(p, ['complete', '--plan', 'csv']), 2, /^plan-status: complete needs a suite: line\n$/);
    untouched(p, () => refused(call(p, ['complete', '--plan', 'csv'], SUITE), 2, /^plan-status: complete refused: tasks 1, 2, 3 are not done - finish or drop them, or pass --with-open\n$/));
    edit(p, (s) => { s.tasks[0].status = 'in_progress'; });
    untouched(p, () => refused(call(p, ['complete', '--plan', 'csv', '--with-open'], SUITE), 2, /^plan-status: complete refused: task 1 is in_progress\n$/));
    edit(p, (s) => { done(s.tasks[0]); s.tasks[2].status = 'failed'; });
    assert.deepStrictEqual(lines(ok(call(p, ['complete', '--plan', 'csv', '--with-open'], SUITE, '2026-11-13T12:00:00Z'))), [`plan-status: complete ok - plan csv (${REL})`, 'Completed: 2026-11-13T12:00Z', 'Resume: no task left']);
    const s = read(p);
    assert.deepStrictEqual([s.completedAt, s.completion, s.resume.next], ['2026-11-13T12:00Z', { suite: 'npm test - 412 passed, 0 failed', open: ['2', '3'] }, null]);
    const writes: [string, ...string[]][] = [['sync'], ['gate', GATE], ['approve', '', '--mode', 'session'], ['redesign', 'why: x\n'], ['cursor', 'note: x\n'], ['decide', 'choice: a\nprecedent: b\n'],
        ['deviate', 'what: a\nwhy: b\n'], ['conformance', 'verdict: v\nreviewer: r\n'], ['complete', SUITE]];
    for (const [verb, stdin = '', ...flags] of writes) untouched(p, () => refused(call(p, [verb, '--plan', 'csv', ...flags], stdin), 2, new RegExp(`^plan-status: ${verb} refused: new scope is a new plan\\n$`)));
    const all = approved();
    edit(all, (x) => { x.tasks.forEach(done); });
    ok(call(all, ['complete', '--plan', 'csv'], SUITE));
    assert.deepStrictEqual(read(all).completion.open, []);
    const not = plan();
    ok(call(not, ['sync', '--plan', 'csv']));
    refused(call(not, ['complete', '--plan', 'csv', '--with-open'], SUITE), 2, /complete refused: the plan is not approved/);
});

const CARD = '### Task - Rate limit the export\n\n- files: src/limit.cs\n- estimate: 15m\n';
const task = (p: Plan, id: string) => read(p).tasks.find((t: Task) => t.id === id);

test('start, done, block, fail, reopen: each move, its fields and its lines', () =>
{
    const p = approved();
    const me = { CLAUDE_CODE_SESSION_ID: 'aaaaaaaa-1111-4222-8333-444444444444' };
    const c = (verb: string, id: string, stdin = '', at = T0, env: Record<string, string> = me) => call(p, [verb, '--plan', 'csv', '--task', id], stdin, at, env);
    assert.deepStrictEqual(lines(ok(c('start', '1', '', '2026-11-13T10:06:00Z'))), [`plan-status: start ok - plan csv (${REL})`, 'Tasks: 0 of 3 done - task 1 in_progress', 'Resume: next task 1']);
    assert.deepStrictEqual([task(p, '1').status, task(p, '1').startedAt, task(p, '1').by], ['in_progress', '2026-11-13T10:06Z', me.CLAUDE_CODE_SESSION_ID]);
    assert.strictEqual(lines(untouched(p, () => ok(c('start', '1', '', '2026-11-13T10:07:00Z'))))[0], `plan-status: start - nothing to change - plan csv (${REL})`);
    const foreign = untouched(p, () => ok(c('start', '1', '', T0, { CLAUDE_CODE_SESSION_ID: 'bbbbbbbb-2222' })));
    assert.ok(lines(foreign).includes('!! task 1 was started by another session (aaaaaaaa)'));
    assert.ok(!ok(c('start', '1', '', T0, {})).out.includes('!!'), 'a call with no session id cannot tell');
    const r = ok(c('done', '1', 'result: dotnet test - 4 passed, 0 failed\n  cost $HOME `id`\nresult: quoted\n', '2026-11-13T10:37:00Z'));
    assert.deepStrictEqual(lines(r).slice(1), ['Tasks: 1 of 3 done - task 1 done, 25m estimated, 31m taken', 'Resume: next task 2']);
    assert.deepStrictEqual([task(p, '1').status, task(p, '1').doneAt, task(p, '1').result], ['done', '2026-11-13T10:37Z', 'dotnet test - 4 passed, 0 failed\n  cost $HOME `id`\nresult: quoted']);
    untouched(p, () => ok(c('done', '1', 'result: another\n'), /done - nothing to change/));
    refused(c('start', '1'), 2, /^plan-status: start refused: task 1 is done - reopen it first\n$/);
    ok(c('reopen', '1', 'why: a 500 on an empty set\n', '2026-11-13T11:00:00Z'));
    assert.deepStrictEqual([task(p, '1').status, task(p, '1').startedAt, task(p, '1').doneAt, task(p, '1').why, read(p).resume.next], ['in_progress', '2026-11-13T10:06Z', null, 'a 500 on an empty set', '1']);
    ok(c('block', '1', 'needs: the staging database\n'));
    assert.deepStrictEqual([task(p, '1').status, task(p, '1').needs], ['blocked', 'the staging database']);
    ok(c('done', '1', 'result: r2\n', '2026-11-13T11:30:00Z'));       // the wait is over: blocked goes straight to done
    ok(c('start', '2', '', '2026-11-13T11:31:00Z'));
    ok(c('fail', '2', 'why: the SDK lacks the call\n'));
    assert.deepStrictEqual([task(p, '2').status, task(p, '2').why], ['failed', 'the SDK lacks the call']);
    refused(c('done', '2', 'result: r\n'), 2, /^plan-status: done refused: task 2 is failed - start it first\n$/);
    ok(c('start', '2', '', '2026-11-13T12:00:00Z'));
    assert.strictEqual(task(p, '2').startedAt, '2026-11-13T11:31Z', 'startedAt is written once');
    refused(c('done', '3', 'result: r\n'), 2, /done refused: task 3 is todo - start it first/);
    refused(c('block', '1', 'needs: n\n'), 2, /block refused: task 1 is not in_progress or todo/);
    refused(c('fail', '3', 'why: w\n'), 2, /fail refused: task 3 is not in_progress or blocked/);
    refused(c('reopen', '3', 'why: w\n'), 2, /reopen refused: task 3 is not done/);
    refused(c('done', '2', ''), 2, /^plan-status: done needs a result: line\n$/);
    refused(c('start', '9'), 2, /^plan-status: start refused: unknown task 9\n$/);
    refused(call(p, ['start', '--plan', 'csv']), 2, /^plan-status: start needs --task <id>\n$/);
    ok(c('done', '2', `result: ${'r'.repeat(2001)}\n`));
    assert.deepStrictEqual([task(p, '2').result.length, task(p, '2').result.endsWith('r...')], [2000, true]);
});

test('done: minutes taken never negative; with no estimate the line carries none', () =>
{
    const p = approved({ md: markdown([[1, 'A', null]]) });
    ok(call(p, ['start', '--plan', 'csv', '--task', '1'], '', '2026-11-13T10:30:00Z'));
    assert.deepStrictEqual(lines(ok(call(p, ['done', '--plan', 'csv', '--task', '1'], 'result: r\n', '2026-11-13T10:10:00Z'))).slice(1), ['Tasks: 1 of 1 done - task 1 done, 0m taken', 'Resume: no task left']);
});

test('task verbs wait for the approval and stop while the design is reopened', () =>
{
    const p = plan();
    ok(call(p, ['sync', '--plan', 'csv']));
    refused(call(p, ['start', '--plan', 'csv', '--task', '1']), 2, /^plan-status: start refused: the plan is not approved\n$/);
    refused(call(p, ['add-task', '--plan', 'csv'], CARD), 2, /^plan-status: add-task refused: the plan is not approved\n$/);
    ok(call(p, ['approve', '--plan', 'csv', '--mode', 'session']));
    ok(call(p, ['redesign', '--plan', 'csv'], 'why: x\n'));
    const taskVerbs: [string, string][] = [['start', ''], ['done', 'result: r\n'], ['block', 'needs: n\n'], ['fail', 'why: w\n'], ['reopen', 'why: w\n'], ['drop', 'why: w\n']];
    for (const [verb, stdin] of taskVerbs)
        untouched(p, () => refused(call(p, [verb, '--plan', 'csv', '--task', '1'], stdin), 2, new RegExp(`^plan-status: ${verb} refused: approve the design again first\\n$`)));
    untouched(p, () => refused(call(p, ['add-task', '--plan', 'csv'], CARD), 2, /add-task refused: approve the design again first/));
});

test('add-task and drop: the next free id, a retired id never reused, the place', () =>
{
    const p = approved();
    assert.strictEqual(lines(ok(call(p, ['add-task', '--plan', 'csv', '--after', '1'], `\n${CARD}\n\n`)))[1], 'Tasks: 0 of 4 done - task 4 added');
    assert.deepStrictEqual(read(p).tasks.map((t: Task) => t.id), ['1', '4', '2', '3']);
    assert.deepStrictEqual([task(p, '4').title, task(p, '4').status, task(p, '4').estimateMin, task(p, '4').card, task(p, '4').startedAt], ['Rate limit the export', 'todo', 15, CARD.trimEnd(), null]);
    assert.strictEqual(lines(ok(call(p, ['drop', '--plan', 'csv', '--task', '4'], 'why: folded into task 2\n', '2026-11-13T10:25:00Z')))[1], 'Tasks: 0 of 3 done - task 4 dropped');
    const s = read(p);
    assert.deepStrictEqual([s.tasks.map((t: Task) => t.id), s.retiredIds, s.dropped], [['1', '2', '3'], ['4'], [{ id: '4', title: 'Rate limit the export', at: '2026-11-13T10:25Z', why: 'folded into task 2' }]]);
    ok(call(p, ['add-task', '--plan', 'csv'], CARD));
    assert.deepStrictEqual(read(p).tasks.map((t: Task) => t.id), ['1', '2', '3', '5'], 'last, and never id 4 again');
    untouched(p, () => refused(call(p, ['add-task', '--plan', 'csv'], '### Task - No estimate\n\n- files: a\n'), 2, /^plan-status: add-task refused: the other tasks carry an estimate and this card has none\n$/));
    untouched(p, () => refused(call(p, ['add-task', '--plan', 'csv'], '### Task 7 - Numbered\n- estimate: 5m\n'), 2, /add-task refused: the heading is '### Task - <title>' - the script gives the id/));
    untouched(p, () => refused(call(p, ['add-task', '--plan', 'csv', '--after', '9'], CARD), 2, /add-task refused: unknown task 9/));
    ok(call(p, ['start', '--plan', 'csv', '--task', '1']));
    untouched(p, () => refused(call(p, ['drop', '--plan', 'csv', '--task', '1'], 'why: w\n'), 2, /^plan-status: drop refused: task 1 is not todo or failed\n$/));
    ok(call(p, ['add-task', '--plan', 'csv'], `### Task - Long\n- estimate: 5m\n${'x'.repeat(7000)}\n`));
    assert.deepStrictEqual([task(p, '6').card.length, task(p, '6').card.endsWith('...')], [6000, true]);
    const bare = approved({ md: markdown([[1, 'A', null]]) });
    ok(call(bare, ['add-task', '--plan', 'csv'], '### Task - No estimate anywhere\n'));
    assert.strictEqual(task(bare, '2').estimateMin, null);
});

test('sync and approve after a reopen: an added task stays as it was, after the task it followed; a card may not take its id', () =>
{
    const p = approved();
    ok(call(p, ['add-task', '--plan', 'csv', '--after', '1'], CARD));                       // 1, 4, 2, 3
    edit(p, (s) => { Object.assign(s.tasks[3], { status: 'done', startedAt: '2026-11-13T10:06Z', doneAt: '2026-11-13T10:30Z', result: 'r' }); });
    const before = task(p, '4');
    ok(call(p, ['redesign', '--plan', 'csv'], 'why: the order was wrong\n'));
    fs.writeFileSync(mdOf(p), markdown([[5, 'New first', 5], [1, 'Export projection', 25]]));   // cards 2 and 3 are gone
    ok(call(p, ['approve', '--plan', 'csv', '--mode', 'session'], '', '2026-11-13T11:00:00Z'));
    const s = read(p);
    assert.deepStrictEqual(s.tasks.map((t: Task) => t.id), ['5', '1', '4', '3'], 'the cards in card order; 4 after 1; done task 3 after the task it followed');
    assert.deepStrictEqual([task(p, '4'), s.retiredIds, s.dropped.map((d: { id: string }) => d.id)], [before, ['2'], ['2']]);
    ok(call(p, ['redesign', '--plan', 'csv'], 'why: again\n'));
    fs.writeFileSync(mdOf(p), markdown([[5, 'New first', 5], [1, 'Export projection', 25], [4, 'Clash', 5]]));
    untouched(p, () => refused(call(p, ['sync', '--plan', 'csv']), 2, /^plan-status: sync refused: task 4 - an added task holds this id\n$/));
    untouched(p, () => refused(call(p, ['approve', '--plan', 'csv', '--mode', 'session']), 2, /^plan-status: approve refused: task 4 - an added task holds this id\n$/));
});

// A plan taken part of the way through a build: task 1 done, 2 blocked, 3 dropped, an added task 4, a decision, a deviation.
function built()
{
    const p = approved();
    const c = (argv: [string, ...string[]], stdin = '', at = T0) => ok(call(p, [argv[0], '--plan', 'csv', ...argv.slice(1)], stdin, at));
    c(['start', '--task', '1'], '', '2026-11-13T10:06:00Z');
    c(['deviate', '--task', '1'], 'what: a DTO, not the entity\nwhy: the entity leaks the tenant id\nasked: yes, use a DTO\n', '2026-11-13T10:30:00Z');
    c(['done', '--task', '1'], 'result: dotnet test - 4 passed, 0 failed\ncost: $5 `echo`\n', '2026-11-13T10:37:00Z');
    c(['start', '--task', '2'], '', '2026-11-13T10:40:00Z');
    c(['decide', '--task', '2'], 'choice: stream with IAsyncEnumerable\nprecedent: ExportController.cs:41\n', '2026-11-13T10:41:00Z');
    c(['block', '--task', '2'], 'needs: the staging database\n');
    c(['drop', '--task', '3'], 'why: the docs page moved to another plan\n', '2026-11-13T10:50:00Z');
    c(['add-task', '--after', '2'], CARD);
    c(['cursor'], 'note: step 4 BUILD - mode session\n');
    return p;
}
const HEAD = (verb: string): string => `plan-status: ${verb} ok - plan csv (${REL})`;

test('show: the stamps that are set, one to a line, then Resume and Tasks; a read never writes or waits on the lock', () =>
{
    const p = plan();
    assert.deepStrictEqual(lines(ok(call(p, ['show', '--plan', 'csv']))), [`plan-status: show - no status yet - run sync - plan csv (${REL})`]);
    assert.deepStrictEqual(lines(ok(call(p, ['resume', '--plan', 'csv']))), [`plan-status: resume - no status yet - run sync - plan csv (${REL})`]);
    refused(call(p, ['show', '--plan', 'gone']), 2, /^plan-status: no plan folder at \.alfred\/docs\/work\/plans\/gone\/\n$/);
    ok(call(p, ['sync', '--plan', 'csv']));
    assert.deepStrictEqual(lines(ok(call(p, ['show', '--plan', 'csv']))), [HEAD('show'), 'Resume: next task 1', 'Tasks: 0 of 3 done']);
    ok(call(p, ['gate', '--plan', 'csv'], GATE));
    ok(call(p, ['approve', '--plan', 'csv'], 'words: go ahead\n', '2026-11-13T10:05:00Z'));
    edit(p, (s) => { s.tasks.forEach((t: Task) => Object.assign(t, { status: 'done', startedAt: '2026-11-13T10:06Z', doneAt: '2026-11-13T10:30Z', result: 'r' })); });
    ok(call(p, ['conformance', '--plan', 'csv'], 'verdict: conforms\nreviewer: r\n'));
    ok(call(p, ['cursor', '--plan', 'csv'], 'note: step 5 CLOSE\n'));
    ok(call(p, ['complete', '--plan', 'csv'], SUITE, '2026-11-13T12:00:00Z'));
    fs.writeFileSync(`${p.file}.lock`, '1');
    const t0 = Date.now();
    const shown = untouched(p, () => ok(call(p, ['show', '--plan', 'csv'])));
    assert.ok(Date.now() - t0 < 1000, 'no lock taken');
    assert.deepStrictEqual(lines(shown), [HEAD('show'), 'Gated: passed', 'Approved: 2026-11-13T10:05Z - "go ahead"', 'Conformance: conforms', 'Completed: 2026-11-13T12:00Z', 'Resume: step 5 CLOSE - no task left', 'Tasks: 3 of 3 done']);
    fs.writeFileSync(p.file, '{');
    assert.strictEqual(call(p, ['show', '--plan', 'csv']).code, 3);
    assert.strictEqual(call(p, ['resume', '--plan', 'csv']).code, 3);
});

test('show --full: the status lines, then the five sections; a $ in a result stays text', () =>
{
    assert.deepStrictEqual(ok(call(built(), ['show', '--plan', 'csv', '--full'])).out.split('\n'), [
        HEAD('show'), 'Approved: 2026-11-13T10:05Z - mode session', 'Resume: step 4 BUILD - mode session - next task 2', 'Tasks: 1 of 3 done', '',
        '## Tasks', '1 done - Export projection - 25m estimated, 31m taken', '  result: dotnet test - 4 passed, 0 failed', '  cost: $5 `echo`',
        '2 blocked - Streamed endpoint - 30m estimated', '  needs: the staging database', '4 todo - Rate limit the export - 15m estimated', '',
        '## Decisions', '- task 2 (2026-11-13T10:41Z)', '  choice: stream with IAsyncEnumerable', '  precedent: ExportController.cs:41', '',
        '## Deviations', '- task 1 (2026-11-13T10:30Z)', '  what: a DTO, not the entity', '  why: the entity leaks the tenant id', '  asked: "yes, use a DTO"', '',
        '## Dropped', '- 3 - Docs page - the docs page moved to another plan', '',
        '## Added cards', '### Task 4 - Rate limit the export', '', '- files: src/limit.cs', '- estimate: 15m', '', '',
    ]);
    const fresh = plan();
    ok(call(fresh, ['sync', '--plan', 'csv']));
    const out = ok(call(fresh, ['show', '--plan', 'csv', '--full'])).out;
    for (const h of ['Decisions', 'Deviations', 'Dropped', 'Added cards']) assert.ok(out.includes(`## ${h}\nnone\n`), h);
    const none = plan({ md: markdown([]) });
    ok(call(none, ['sync', '--plan', 'csv']));
    assert.ok(ok(call(none, ['show', '--plan', 'csv', '--full'])).out.includes('## Tasks\nnone\n'));
});

test('resume: the status lines, the Markdown up to ## Tasks, then each open card - an added one from the status file', () =>
{
    const p = built();
    const out = ok(call(p, ['resume', '--plan', 'csv'])).out;
    const cut = out.indexOf('\n\n');
    assert.deepStrictEqual(out.slice(0, cut).split('\n'), [HEAD('resume'), 'Approved: 2026-11-13T10:05Z - mode session', 'Resume: step 4 BUILD - mode session - next task 2', 'Tasks: 1 of 3 done']);
    const rest = out.slice(cut + 2);
    assert.ok(rest.startsWith('# CSV export - plan\n\nOriented: docs.js show api\nAsked: none\n'));
    assert.ok(rest.includes('### Task 2 - Streamed endpoint\n\n- files: src/x.cs\n- estimate: 30m\n'));
    assert.ok(rest.includes('### Task 4 - Rate limit the export\n\n- files: src/limit.cs\n- estimate: 15m\n'), 'the added card, numbered');
    assert.ok(rest.indexOf('### Task 2 - ') < rest.indexOf('### Task 4 - '), 'array order');
    for (const gone of ['### Task 1 - ', '### Task 3 - ', '## Decisions', '### Task - ']) assert.ok(!rest.includes(gone), gone);
    fs.rmSync(mdOf(p));
    const bare = ok(call(p, ['resume', '--plan', 'csv'])).out;
    assert.ok(bare.includes('!! csv.md is missing\n') && bare.includes('### Task 2 - Streamed endpoint\n(no card in the plan)\n') && bare.includes('### Task 4 - Rate limit the export\n'));
});

test('resume: past the cap a shell result shows whole, the long part is named for a Read, never cut (PF1 A/B, 2026-11-14)', () =>
{
    // Claude Code reads back 30,000 characters of a shell result by default (BASH_MAX_OUTPUT_LENGTH); past it the result
    // is a file and a 2KB preview, so a long plan header reached the session as a preview it never read.
    const notes = Array.from({ length: 400 }, (_, i) => `Note ${i} - context for the build, gathered while the plan was designed, none of it scope.`);
    const long = markdown().replace('Asked: none\n', `Asked: none\n\n## Design notes\n\n${notes.join('\n')}\n`);
    const p = plan({ md: long });
    ok(call(p, ['sync', '--plan', 'csv']));
    const out = ok(call(p, ['resume', '--plan', 'csv'])).out;
    assert.ok(out.length <= P.RESUME_MAX_CHARS, `${out.length} characters`);
    assert.ok(P.RESUME_MAX_CHARS < 30000, 'under the host default');
    assert.ok(out.startsWith(`${HEAD('resume')}\n`) && /\nTasks: 0 of 3 done\n/.test(out), 'the status lines');
    assert.match(out, new RegExp(`\\nPlan: ${REL.replace(/[.]/g, '\\.')}csv\\.md - its header is [\\d,]+ characters, past what one shell result shows whole: Read the file\\.\\n`));
    assert.ok(!out.includes('Note 0 - '), 'the header is named, not printed');
    for (const n of ['1 - Export projection', '2 - Streamed endpoint', '3 - Docs page']) assert.ok(out.includes(`### Task ${n}\n\n- files: src/x.cs\n`), n);
    // open cards past the cap: each heading stays, the cards are named for a Read
    const fat = markdown([[1, 'Export projection', 25], [2, `Streamed endpoint\n\n${notes.join('\n')}`, 30], [3, 'Docs page', 10]]);
    const q = plan({ md: fat });
    ok(call(q, ['sync', '--plan', 'csv']));
    const cards = ok(call(q, ['resume', '--plan', 'csv'])).out;
    assert.ok(cards.length <= P.RESUME_MAX_CHARS, `${cards.length} characters`);
    assert.ok(cards.includes('# CSV export - plan\n'), 'the short header still prints');
    for (const n of ['1 - Export projection', '2 - Streamed endpoint', '3 - Docs page']) assert.ok(cards.includes(`### Task ${n}\n`), n);
    assert.ok(!cards.includes('Note 0 - '));
    assert.match(cards, /\nCards: the open cards above are [\d,]+ characters, past what one shell result shows whole: Read them in \.alfred\/docs\/work\/plans\/csv\/csv\.md\.\n/);
    // a plan under the cap prints as before
    const small = plan();
    ok(call(small, ['sync', '--plan', 'csv']));
    const whole = ok(call(small, ['resume', '--plan', 'csv'])).out;
    assert.ok(whole.includes('Oriented: docs.js show api\n') && !/\nPlan: |\nCards: /.test(whole));
});

test('parseCall: the verb, the plan ref and the task from a shell command\'s text', () =>
{
    const rows: [string, { verb: string; plan: string | null; task: string | null } | null][] = [
        ['node .claude/hooks/plan-status.js done --plan .alfred/docs/work/plans/csv --task 3 <<\'EOF\'\nresult: ok\nEOF', { verb: 'done', plan: '.alfred/docs/work/plans/csv', task: '3' }],
        ['node .claude/hooks/plan-status.js resume --plan csv', { verb: 'resume', plan: 'csv', task: null }],
        ['cd api && node "../.claude/hooks/plan-status.js" start --task 2 --plan "my plans/csv"', { verb: 'start', plan: 'my plans/csv', task: '2' }],
        ['node \'.claude/hooks/plan-status.js\' show --plan \'csv\' --full | head -5', { verb: 'show', plan: 'csv', task: null }],
        ['@\'\nresult: 4 passed\n\'@ | node .claude\\hooks\\plan-status.js done --plan .alfred\\docs\\work\\plans\\csv --task 3', { verb: 'done', plan: '.alfred\\docs\\work\\plans\\csv', task: '3' }],
        ['node .claude/hooks/plan-status.js list', { verb: 'list', plan: null, task: null }],
        ['node .claude/hooks/plan-status.js check --all', { verb: 'check', plan: null, task: null }],
        ['node .claude/hooks/plan-status.js done --plan $PLAN --task 3', null],
        ['node .claude/hooks/plan-status.js done --plan "`cat p`" --task 3', null],
        ['node .claude/hooks/plan-status.js tick --plan csv', null],
        ['node .claude/hooks/plan-status.js done --task 3', null],
        ['node .claude/hooks/plan-status.js check', null],
        ['echo plan-status.js done --plan csv', null],
        ['node scripts/build.js --plan csv', null],
        ['node .claude/hooks/plan-status.js done --plan=csv --task=3', { verb: 'done', plan: 'csv', task: '3' }],
        ['node .claude/hooks/plan-status.js done \\\n  --plan csv \\\n  --task 3 <<\'EOF\'\nresult: ok\nEOF', { verb: 'done', plan: 'csv', task: '3' }],
        ['node .claude/hooks/plan-status.js done `\r\n  --plan csv `\r\n  --task 3', { verb: 'done', plan: 'csv', task: '3' }],
    ];
    for (const [command, want] of rows) assert.deepStrictEqual(P.parseCall(command), want, command);
    for (const not of [undefined, null, 7, '']) assert.strictEqual(P.parseCall(not), null);
});

test('race: two processes, fifty writes each - the file parses and holds all hundred', async () =>
{
    const p = approved();
    const child = (tag: string) => new Promise<void>((resolve, reject) =>
    {
        const code = `const P = require(${JSON.stringify(MODULE)}); const at = { cwd: ${JSON.stringify(p.root)}, env: { CLAUDE_PROJECT_DIR: ${JSON.stringify(p.root)} } };
            for (let i = 0; i < 50; i++) { let r; do { r = P.run(['decide', '--plan', 'csv'], { ...at, stdin: 'choice: ${tag}' + i + '\\nprecedent: p\\n' }); } while (r.code === 4);
                if (r.code !== 0) throw new Error(r.err); }`;
        const c = spawn(process.execPath, ['-e', code], { stdio: ['ignore', 'ignore', 'pipe'] });
        let err = '';
        c.stderr.on('data', (d) => { err += d; });
        c.on('error', reject);
        c.on('close', (status) => (status === 0 ? resolve() : reject(new Error(err))));
    });
    await Promise.all([child('a'), child('b')]);
    const s = read(p);
    assert.deepStrictEqual(P.validate(s), []);
    const want = ['a', 'b'].flatMap((tag) => Array.from({ length: 50 }, (_, i) => `${tag}${i}`));
    assert.deepStrictEqual(s.decisions.map((d: { choice: string }) => d.choice).sort(), want.sort());
    assert.deepStrictEqual(fs.readdirSync(p.dir).sort(), ['csv.md', 'status.json'], 'no lock and no temp file left');
});

// A folder in the lock's place stands for a lock no call can remove, on every system.
test('lock: a dead lock that cannot be removed is exit 4 after the wait, not a spin', () =>
{
    const p = plan();
    const lock = `${p.file}.lock`;
    fs.mkdirSync(lock);
    const old = new Date(Date.now() - 60_000);
    fs.utimesSync(lock, old, old);
    const c = spawnSync(process.execPath, [ENGINE, 'sync', '--plan', 'csv'], { cwd: p.root, input: '', encoding: 'utf8', timeout: 8000, env: { ...process.env, CLAUDE_PROJECT_DIR: p.root } });
    assert.strictEqual(c.signal, null, 'the call ended on its own');
    assert.deepStrictEqual([c.status, c.stderr], [4, 'plan-status: status.json.lock is held - run the call again\n']);
});

// Review fix pass (PF1): a folder that refuses the lock file with EPERM or EBUSY and holds no lock is exit 4, never a spin.
test('lock: a create refused with EPERM or EBUSY and no lock on disk is exit 4 within the wait, not a spin', () =>
{
    for (const code of ['EPERM', 'EBUSY'])
    {
        const p = plan();
        const script = `const fs = require('node:fs'); const real = fs.writeFileSync;
            fs.writeFileSync = (f, ...rest) => { if (String(f).endsWith('status.json.lock')) { const e = new Error('${code}'); e.code = '${code}'; throw e; } return real(f, ...rest); };
            const P = require(${JSON.stringify(MODULE)});
            const r = P.run(['sync', '--plan', 'csv'], { cwd: ${JSON.stringify(p.root)}, stdin: '', env: { CLAUDE_PROJECT_DIR: ${JSON.stringify(p.root)} } });
            process.stdout.write(JSON.stringify(r));`;
        const started = Date.now();
        const c = spawnSync(process.execPath, ['-e', script], { encoding: 'utf8', timeout: 6000 });
        assert.strictEqual(c.signal, null, `${code}: the call ended on its own (${Date.now() - started} ms)`);
        const r = JSON.parse(c.stdout);
        refused(r, 4, new RegExp(`^plan-status: cannot write in \\.alfred/docs/work/plans/csv/: ${code}\\n$`));
        assert.ok(Date.now() - started < 4000, `${code}: inside the wait`);
        assert.strictEqual(fs.existsSync(p.file), false);
    }
});

// Review fix pass (PF1): the engine never writes a file its own read refuses; at 1 MB it writes, one byte over it refuses.
test('size: a write that would land past 1 MB is refused at exit 2 and the file stays the last good one; at 1 MB it lands', () =>
{
    const pad = (p: Plan, n: number) => seed(p, (s) => { s.pad = 'x'.repeat(n); });
    const step = (p: Plan) => call(p, ['decide', '--plan', 'csv'], 'choice: c\nprecedent: p\n');
    const probe = plan();
    pad(probe, 0);
    const before = fs.statSync(probe.file).size;
    ok(step(probe));
    const delta = fs.statSync(probe.file).size - before;
    const at = plan();
    pad(at, P.MAX_BYTES - before - delta);
    ok(step(at));
    assert.strictEqual(fs.statSync(at.file).size, P.MAX_BYTES, 'exactly 1 MB');
    assert.strictEqual(P.readStatus(at.dir).ok, true, 'and still readable');
    const over = plan();
    pad(over, P.MAX_BYTES - before - delta + 1);
    untouched(over, () => refused(step(over), 2, /^plan-status: decide refused: status\.json would pass 1 MB - /));
    assert.strictEqual(P.readStatus(over.dir).ok, true);
});

// Review fix pass (PF1): the verdict is the first line of the Gated: value, cut at the field cap; the block keeps the rest.
test('gate: the verdict is the first line after Gated:, cut at the field cap; text after it stays in the block alone', () =>
{
    const p = plan();
    ok(call(p, ['sync', '--plan', 'csv']));
    const text = `${GATE}\n\nApprove the plan to start the build.`;
    assert.deepStrictEqual(lines(ok(call(p, ['gate', '--plan', 'csv'], text))).slice(1, 2), ['Gated: passed']);
    assert.deepStrictEqual([read(p).gate.verdict, read(p).gate.block], ['passed', text]);
    ok(call(p, ['gate', '--plan', 'csv'], GATE.replace('Gated:     passed', `Gated: ${'y'.repeat(1500)}`)));
    assert.deepStrictEqual([read(p).gate.verdict.length, read(p).gate.verdict.endsWith('...')], [P.CAPS.field, true]);
});

// Review fix pass (PF1): a terminal on stdin is not read - approve --mode and block are valid with nothing piped. A pipe
// cannot stand in for the terminal (a read of an open pipe throws EAGAIN rather than waits), so the choice is pinned here.
test('stdinFor: a stdin verb reads a pipe or a file, never a terminal; any other verb reads nothing', () =>
{
    let reads = 0;
    const read = () => { reads += 1; return 'note: x\n'; };
    assert.strictEqual(P.stdinFor(['approve', '--mode', 'session'], { isTTY: true, read }), '');
    assert.strictEqual(P.stdinFor(['block', '--task', '2'], { isTTY: true, read }), '');
    assert.strictEqual(P.stdinFor(['show'], { isTTY: false, read }), '');
    assert.strictEqual(reads, 0, 'neither a terminal nor a reading verb was read');
    assert.strictEqual(P.stdinFor(['decide'], { isTTY: false, read }), 'note: x\n');
    assert.strictEqual(P.stdinFor(['decide'], { isTTY: undefined, read: () => { throw Object.assign(new Error('again'), { code: 'EAGAIN' }); } }), '');
});

test('run: --plan=x is --plan x, for each flag that takes a value', () =>
{
    const p = plan();
    ok(call(p, ['sync', '--plan=csv']));
    ok(call(p, ['approve', '--plan=csv', '--mode=session']));
    ok(call(p, ['start', '--plan', 'csv', '--task=1']));
    assert.strictEqual(read(p).tasks[0].status, 'in_progress');
    refused(call(p, ['check', '--all=1']), 2, /^plan-status: unknown flag --all=1\n$/);
});

test('a stdin label passed as a flag is the same label: --suite x is suite: x; twice is refused (PF1 A/B rep round, 2026-11-14)', () =>
{
    // 3 of 3 auto-close runs wrote `complete --suite ...` and met 'unknown flag --suite'; one never closed the plan
    const p = approved();
    const done = (t: Task) => Object.assign(t, { status: 'done', startedAt: '2026-11-13T10:06Z', doneAt: '2026-11-13T10:30Z', result: 'r' });
    ok(call(p, ['cursor', '--plan', 'csv', '--note', 'step 6 CLOSE']));
    assert.strictEqual(read(p).resume.note, 'step 6 CLOSE');
    ok(call(p, ['decide', '--plan', 'csv', '--choice', 'a map', '--precedent', 'none - first one']));
    assert.deepStrictEqual([read(p).decisions.at(-1).choice, read(p).decisions.at(-1).precedent], ['a map', 'none - first one']);
    ok(call(p, ['decide', '--plan', 'csv', '--choice', 'flag and stdin together'], 'precedent: from stdin\n'));
    assert.strictEqual(read(p).decisions.at(-1).precedent, 'from stdin', 'a flag adds to what stdin carries');
    untouched(p, () => refused(call(p, ['cursor', '--plan', 'csv', '--note', 'b'], 'note: a\n'), 2, /^plan-status: note: given twice - as --note and on stdin\n$/));
    untouched(p, () => refused(call(p, ['cursor', '--plan', 'csv', '--note', 'a', '--note', 'b']), 2, /^plan-status: note: given twice - as --note twice\n$/));
    untouched(p, () => refused(call(p, ['decide', '--plan', 'csv', '--choice', 'A\nprecedent: smuggled', '--precedent', 'real']), 2, /^plan-status: --choice holds a line opening precedent: - pass it as its own label\n$/));
    ok(call(p, ['cursor', '--plan', 'csv', '--note=step 5 CLOSE']));
    assert.strictEqual(read(p).resume.note, 'step 5 CLOSE', 'the --label=value spelling');
    untouched(p, () => refused(call(p, ['cursor', '--plan', 'csv', '--note']), 2, /^plan-status: --note needs a value\n$/));
    untouched(p, () => refused(call(p, ['cursor', '--plan', 'csv', '--suite', 'x']), 2, /^plan-status: unknown flag --suite\n$/));
    untouched(p, () => refused(call(p, ['cursor', '--plan', 'csv', 'note: x']), 2, /^plan-status: cursor takes no argument 'note: x' - pass note: on stdin or as --note <text>\n$/));
    edit(p, (s) => s.tasks.forEach(done));
    ok(call(p, ['complete', '--plan', 'csv', '--suite', 'npm test - 4 passed, 0 failed'], '', '2026-11-13T12:00:00Z'));
    assert.deepStrictEqual(read(p).completion, { suite: 'npm test - 4 passed, 0 failed', open: [] });
});

// ---- the wip route (stack-auto-run plan, task 4): the start record, `fail --wip-branch` and the paths to move ----
const AWAY = { CLAUDE_CODE_SESSION_ID: 's-away' };
const BRANCH = 'wip/demo-t1';
interface Repo extends Plan { git: (...a: string[]) => string; hash: (file: string) => string; put: (file: string, text: string) => void; record: string; branches: string }
// A git project holding the approved plan `demo` (tasks 1-3), tracked a.txt, u.txt and v.txt, the data root ignored, and u.txt and v.txt dirty.
function gitPlan({ trackDocs = false, linked = false }: { trackDocs?: boolean; linked?: boolean } = {}): Repo
{
    const p = plan({ id: 'demo', md: markdown().replace('# CSV export - plan', '# demo - plan') });
    const git = (...a: string[]): string => spawnSync('git', ['-C', p.root, ...a], { encoding: 'utf8', env: testGitEnv() }).stdout.trim();
    const put = (file: string, text: string): void => fs.writeFileSync(path.join(p.root, file), text);
    git('init', '-q'); git('config', 'user.email', 't@example.com'); git('config', 'user.name', 'test');
    // a project that tracks its docs root keeps only the hooks' own state out of git
    put('.gitignore', trackDocs ? '.alfred/state/\n.alfred/statistics/\n' : '.alfred/\n');
    for (const f of ['a.txt', 'u.txt', 'v.txt']) put(f, `seed ${f}\n`);
    ok(call(p, ['approve', '--plan', 'demo', '--mode', 'session'], '', '2026-11-13T10:05:00Z'));
    git('add', '-A'); git('commit', '-qm', 'seed');
    put('u.txt', 'u dirty at the start\n'); put('v.txt', 'v dirty at the start\n');
    // a project reached through a link (macOS /tmp -> /private/tmp): the engine's root is the link, git's top the real folder
    const root = linked ? path.join(ROOT, `link-${path.basename(p.root)}`) : p.root;
    if (linked) fs.symlinkSync(p.root, root, 'dir');
    return { ...p, root, git, put, hash: (file) => git('hash-object', file), record: layout.taskStartFile(root, 's-away', 'demo', '1'), branches: layout.wipBranchesFile(root, 's-away') };
}
const wipCall = (r: Repo, verb: string, id: string, more: string[] = [], env: Record<string, string> = AWAY, stdin = ''): Result => call(r, [verb, '--plan', 'demo', '--task', id, ...more], stdin, T0, env);
const failWip = (r: Repo, id = '1', branch = BRANCH, env: Record<string, string> = AWAY): Result => wipCall(r, 'fail', id, ['--wip-branch', branch], env, 'why: 1 failing\n');
const taskOf = (r: Repo, id: string) => read(r).tasks.find((t: Task) => t.id === id);

test('the state files are named whole, each id reduced to letters, digits, dash and underscore', () =>
{
    const root = path.join(ROOT, 'names');
    const sessions = path.join(root, '.alfred', 'state', 'sessions');
    assert.strictEqual(layout.wipBranchesFile(root, 's-away'), path.join(sessions, 'wip-branches-s-away.jsonl'));
    assert.strictEqual(layout.taskStartFile(root, 's-away', 'demo', '1'), path.join(sessions, 'task-start-s-away.demo.1.json'));
    assert.notStrictEqual(layout.taskStartFile(root, 'a', 'b-c', '1'), layout.taskStartFile(root, 'a-b', 'c', '1'), 'ids joined by a character no id holds never collide');
    assert.notStrictEqual(layout.taskStartFile(root, 'a', 'b', '1-2'), layout.taskStartFile(root, 'a', 'b-1', '2'));
    for (const file of [layout.wipBranchesFile(root, '../s/x'), layout.taskStartFile(root, '../s', 'p.1/..', '1\\2')])
    {
        assert.strictEqual(path.dirname(file), sessions, 'no id moves the file out of the folder');
        assert.match(path.basename(file), /^(?:wip-branches-[A-Za-z0-9_-]+\.jsonl|task-start-[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.json)$/);
    }
});

test('start records the tree with a dirty file whose name opens with a quote', { skip: process.platform === 'win32' && 'file names with a quote' }, () =>
{
    const r = gitPlan();
    r.put('"q".txt', 'quoted\n');
    ok(wipCall(r, 'start', '1'));
    const { dirty } = JSON.parse(fs.readFileSync(r.record, 'utf8'));
    assert.deepStrictEqual(Object.keys(dirty).sort(), ['"q".txt', 'u.txt', 'v.txt']);
    assert.strictEqual(r.git('cat-file', '-p', dirty['"q".txt']), 'quoted');
});

test('start records the tree', () =>
{
    const r = gitPlan();
    ok(wipCall(r, 'start', '1'));
    const first = JSON.parse(fs.readFileSync(r.record, 'utf8'));
    assert.deepStrictEqual(first.dirty, { 'u.txt': r.hash('u.txt'), 'v.txt': r.hash('v.txt') }, 'every dirty path with its blob hash, nothing under the data root');
    assert.strictEqual(first.head, r.git('rev-parse', 'HEAD'));
    assert.deepStrictEqual([first.plan, first.task, first.session, typeof first.at], ['demo', '1', 's-away', 'string']);
    assert.strictEqual(r.git('cat-file', '-p', first.dirty['u.txt']), 'u dirty at the start', 'the blob is kept');
    const bytes = fs.readFileSync(r.record, 'utf8');
    r.put('u.txt', 'u edited later\n');
    ok(wipCall(r, 'start', '1'), /nothing to change/);
    assert.strictEqual(fs.readFileSync(r.record, 'utf8'), bytes, 'a task already in_progress keeps its first record');
});

test('fail prints the paths to move', () =>
{
    const r = gitPlan();
    ok(wipCall(r, 'start', '1'));
    const atStart = r.hash('u.txt');
    r.put('n.txt', 'new\n'); r.put('a.txt', 'a edited\n'); r.put('u.txt', 'u edited by the task\n');
    const out = lines(ok(failWip(r)));
    for (const want of ['move: n.txt', 'move: a.txt', 'move: u.txt', `mixed: u.txt - dirty at the start; its earlier text is blob ${atStart} (git cat-file -p ${atStart})`, `wip-branch: ${BRANCH}`])
        assert.ok(out.includes(want), `${want} in ${JSON.stringify(out)}`);
    assert.ok(!out.some((l) => l.includes('v.txt')), 'a path dirty at the start and untouched is no line');
    assert.ok(!out.some((l) => l.startsWith('!!')), 'no warning');
    assert.strictEqual(out.indexOf(`wip-branch: ${BRANCH}`), out.findLastIndex((l) => /^(?:move|mixed|kept):/.test(l)) + 1, 'the branch line follows the path lines');
    const rows = fs.readFileSync(r.branches, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    assert.deepStrictEqual(rows.map((row) => [row.branch, row.plan, row.task, typeof row.at]), [[BRANCH, 'demo', '1', 'string']], 'the branch record line');
});

test("the flag's row: the task is failed with its why", () =>
{
    const r = gitPlan();
    ok(wipCall(r, 'start', '1'));
    r.put('n.txt', 'new\n');
    ok(failWip(r));
    assert.deepStrictEqual([taskOf(r, '1').status, taskOf(r, '1').why], ['failed', '1 failing']);
    const again = lines(ok(failWip(r)));
    assert.match(again[0] ?? '', /fail - nothing to change/, 'the same branch again changes nothing and prints again');
    assert.strictEqual(fs.readFileSync(r.branches, 'utf8').trim().split('\n').length, 1, 'and records it once');
    assert.ok(again.includes(`wip-branch: ${BRANCH}`));
    refused(failWip(r, '1', 'wip/demo-other'), 2, /task 1 is already failed with the wip branch wip\/demo-t1/);
});

test('a fail --wip-branch repeated with --waited marks the failed task waited; a repeat without it keeps the mark', () =>
{
    const r = gitPlan();
    ok(wipCall(r, 'start', '1'));
    r.put('n.txt', 'new\n');
    ok(failWip(r));
    assert.strictEqual(taskOf(r, '1').waited, false);
    ok(wipCall(r, 'fail', '1', ['--wip-branch', BRANCH, '--waited'], AWAY, 'why: 1 failing\n'));
    assert.deepStrictEqual([taskOf(r, '1').status, taskOf(r, '1').waited], ['failed', true]);
    ok(failWip(r));
    assert.strictEqual(taskOf(r, '1').waited, true, 'nothing clears it');
});

test('a name already taken is refused and nothing changes', () =>
{
    const r = gitPlan();
    ok(wipCall(r, 'start', '1'));
    r.git('branch', BRANCH);
    refused(failWip(r), 2, /fail refused: the branch wip\/demo-t1 exists/);
    assert.strictEqual(taskOf(r, '1').status, 'in_progress');
    assert.ok(!fs.existsSync(r.branches), 'no record');
});

test('a bad name is refused', () =>
{
    const r = gitPlan();
    ok(wipCall(r, 'start', '1'));
    for (const name of ['wip/../x', 'feature/x', 'wip/', 'wip', 'wip/a b', 'WIP/x', 'wip/-x', 'wip/x\ny'])
        refused(failWip(r, '1', name), 2, /fail refused: .* is not a wip branch name/);
    assert.strictEqual(taskOf(r, '1').status, 'in_progress');
    assert.ok(!fs.existsSync(r.branches));
});

test('no session id: no record, the warning, exit 0', () =>
{
    const r = gitPlan();
    const started = lines(ok(wipCall(r, 'start', '1', [], {})));
    assert.ok(started.includes('!! no session id - no start record for task 1'), JSON.stringify(started));
    const out = lines(ok(failWip(r, '1', BRANCH, {})));
    assert.ok(out.includes(`!! no session id - the commit gate will not vouch for ${BRANCH}`), JSON.stringify(out));
    assert.ok(!fs.existsSync(r.branches) && !fs.existsSync(r.record), 'no file');
    assert.strictEqual(taskOf(r, '1').status, 'failed');
});

test('no start record: the warning and no move line', () =>
{
    const r = gitPlan();
    ok(wipCall(r, 'start', '1', [], {}));
    r.put('n.txt', 'new\n');
    const out = lines(ok(failWip(r)));
    assert.ok(out.includes('!! no start record for task 1 - list its paths from git status by hand'), JSON.stringify(out));
    assert.ok(!out.some((l) => l.startsWith('move:')));
    assert.ok(fs.existsSync(r.branches), 'the branch is still recorded: the session is known');
});

test('a start record of another task, plan or session is no record', () =>
{
    const r = gitPlan();
    ok(wipCall(r, 'start', '1'));
    fs.writeFileSync(r.record, JSON.stringify({ ...JSON.parse(fs.readFileSync(r.record, 'utf8')), task: '2' }));
    assert.ok(lines(ok(failWip(r))).some((l) => l.startsWith('!! no start record for task 1')), 'a record naming task 2');
    const garbage = gitPlan();
    ok(wipCall(garbage, 'start', '1'));
    fs.writeFileSync(garbage.record, '{ not json');
    assert.ok(lines(ok(failWip(garbage))).some((l) => l.startsWith('!! no start record for task 1')), 'a garbage file');
});

test('the move waits while another task is in_progress, then lists the other task\'s paths as kept', () =>
{
    const r = gitPlan();
    ok(wipCall(r, 'start', '1'));
    r.put('n.txt', 'new\n'); r.put('a.txt', 'a edited\n');
    ok(wipCall(r, 'start', '2'));
    r.put('w.txt', 'written by task 2\n');
    const waits = lines(ok(failWip(r)));
    assert.ok(waits.includes(`!! the move waits: task 2 in_progress - run fail --task 1 --wip-branch ${BRANCH} again once they end`), JSON.stringify(waits));
    assert.ok(!waits.some((l) => /^(?:move|mixed|kept|wip-branch):/.test(l)), 'no path lines');
    assert.strictEqual(taskOf(r, '1').status, 'failed');
    ok(wipCall(r, 'done', '2', [], AWAY, 'result: ok\n'));
    const out = lines(ok(failWip(r)));
    assert.ok(out.includes('kept: w.txt - task 2 changed it'), JSON.stringify(out));
    assert.ok(out.includes('move: n.txt') && out.includes('move: a.txt'), 'task 1\'s own paths still move');
    assert.ok(!out.includes('move: w.txt'));
    assert.ok(out.includes(`wip-branch: ${BRANCH}`));
});

test("another task's card path is kept too", () =>
{
    const r = gitPlan();
    const md = fs.readFileSync(mdOf(r), 'utf8').replace(/- files: src\/x\.cs\n- estimate: 30m/, '- files: src/other.cs (create) - the endpoint\n- estimate: 30m');
    fs.writeFileSync(mdOf(r), md);
    edit(r, (s) => { s.tasks[1].card = null; });
    ok(wipCall(r, 'start', '1'));
    fs.mkdirSync(path.join(r.root, 'src'), { recursive: true });
    r.put('src/other.cs', 'written while task 1 ran\n'); r.put('n.txt', 'new\n');
    const out = lines(ok(failWip(r)));
    assert.ok(out.includes('kept: src/other.cs - task 2 changed it'), JSON.stringify(out));
    assert.ok(out.includes('move: n.txt'));
});

test('block takes a todo task', () =>
{
    const r = gitPlan();
    ok(wipCall(r, 'block', '3', [], AWAY, 'needs: task 1 (failed)\n'));
    assert.deepStrictEqual([taskOf(r, '3').status, taskOf(r, '3').needs], ['blocked', 'task 1 (failed)']);
    refused(wipCall(r, 'block', '3'), 2, /block refused: task 3 is not in_progress or todo/);
});

test('a start after a failed attempt writes a fresh record; a block then start keeps the first', () =>
{
    const r = gitPlan();
    ok(wipCall(r, 'start', '1'));
    const first = fs.readFileSync(r.record, 'utf8');
    ok(wipCall(r, 'block', '1', [], AWAY, 'needs: x\n'));
    r.put('u.txt', 'u edited\n');
    ok(wipCall(r, 'start', '1'));
    const resumed = JSON.parse(fs.readFileSync(r.record, 'utf8'));
    assert.deepStrictEqual({ ...resumed, resumedAt: undefined }, { ...JSON.parse(first), resumedAt: undefined }, 'blocked back to in_progress is the same attempt: the tree and snapshot it began with');
    assert.strictEqual(resumed.resumedAt, '2026-11-13T10:00Z', 'and the resume is stamped');
    ok(failWip(r));
    r.put('u.txt', 'u after the move\n');
    ok(wipCall(r, 'start', '1'));
    assert.strictEqual(JSON.parse(fs.readFileSync(r.record, 'utf8')).dirty['u.txt'], r.hash('u.txt'), 'a new attempt starts from the tree as it is');
});

test('pathsToMove: new paths move, changed ones move as mixed, a cleaned one is mixed, an equal one stays, a held one is kept', () =>
{
    const start = { 'u.txt': 'h1', 'v.txt': 'h2', 'c.txt': 'h3', 'd.txt': null, 'e.txt': 'h4' };
    const now = { 'u.txt': 'h9', 'v.txt': 'h2', 'n.txt': 'h5', 'd.txt': 'h6', 'x.txt': null, 'k.txt': 'h7', 'e.txt': 'h4' };
    const plan = pathsToMove(start, now, new Map([['k.txt', '2'], ['v.txt', '3']]));
    assert.deepStrictEqual(plan.move, ['d.txt', 'n.txt', 'u.txt', 'x.txt']);
    assert.deepStrictEqual(plan.mixed, ['c.txt', 'd.txt', 'u.txt']);
    assert.deepStrictEqual(plan.kept, [['k.txt', '2']]);
    assert.deepStrictEqual(pathsToMove({}, {}, new Map()), { move: [], mixed: [], kept: [] });
    const held = pathsToMove({ 'u.txt': 'h1' }, { 'u.txt': 'h9' }, new Map([['u.txt', '2']]));
    assert.deepStrictEqual([held.move, held.mixed, held.kept], [[], [], [['u.txt', '2']]], 'a held path is kept, not moved and not mixed');
});

test('cardPaths: the files lines of a card, in order, without the note after the path', () =>
{
    assert.deepStrictEqual(cardPaths('### Task 1 - x\n\n- files: src/a.cs (create) - the model\n- files: `src/b.cs` (modify)\n- files: ./src/c.cs\n- test: t\n'), ['src/a.cs', 'src/b.cs', 'src/c.cs']);
    assert.deepStrictEqual(cardPaths('- files:\n  - src/n1.cs (modify)\n  - src/n2.cs\n- test: t\n'), ['src/n1.cs', 'src/n2.cs']);
    assert.deepStrictEqual(cardPaths('- files: `src/My App/a.cs` (modify) - why\n- files: src/My App/b.cs (create)\n'), ['src/My App/a.cs', 'src/My App/b.cs'], 'a path with a space');
    assert.deepStrictEqual(cardPaths('- files: src/a.cs, src/b.cs (modify) - one, two\n- files: `src/c.cs`, `src/d.cs` (create)\n- files: src/e.cs (create), src/f.cs\n'), ['src/a.cs', 'src/b.cs', 'src/c.cs', 'src/d.cs', 'src/e.cs', 'src/f.cs'], 'more paths on one line');
    assert.deepStrictEqual(cardPaths('- files: src/a.cs - replaces b.cs (modify)\n'), ['src/a.cs'], 'a note is no path');
    assert.deepStrictEqual(cardPaths(null), []);
    assert.deepStrictEqual(cardPaths(''), []);
    assert.deepStrictEqual(cardPaths('no files here\n- estimate: 5m\n'), []);
    assert.deepStrictEqual(cardPaths('- files: ../out/x.cs\n- files: /abs/y.cs\n- files: a\\b.cs\n'), ['a/b.cs'], 'a path outside the project or absolute is no card path; a backslash reads as a slash');
});

// ---- fix round 1 of task 4 ----
const commitAll = (r: Repo): void => { r.git('add', '-A'); r.git('commit', '-qm', 'task work'); };

test('a task that failed after an earlier task finished moves all its own work', () =>
{
    const r = gitPlan();
    ok(wipCall(r, 'start', '1'));
    r.put('one.txt', 'task 1 work\n');
    ok(wipCall(r, 'done', '1', [], AWAY, 'result: ok\n'));
    commitAll(r);
    ok(wipCall(r, 'start', '2'));
    r.put('two.txt', 'task 2 work\n'); r.put('a.txt', 'a edited by task 2\n');
    const out = lines(ok(failWip(r, '2', 'wip/demo-t2')));
    assert.ok(out.includes('move: two.txt') && out.includes('move: a.txt'), JSON.stringify(out));
    assert.ok(!out.some((l) => l.startsWith('kept:')), `nothing is kept for a task that was done before: ${JSON.stringify(out)}`);
});

test('what an earlier task left uncommitted is kept for it, and an untouched one is no line', () =>
{
    const r = gitPlan();
    ok(wipCall(r, 'start', '1'));
    r.put('one.txt', 'task 1 work\n'); r.put('left.txt', 'task 1 left this\n');
    ok(wipCall(r, 'done', '1', [], AWAY, 'result: ok\n'));
    ok(wipCall(r, 'start', '2'));
    r.put('one.txt', 'edited again by task 2\n'); r.put('two.txt', 'task 2 work\n');
    const out = lines(ok(failWip(r, '2', 'wip/demo-t2')));
    assert.ok(out.includes('kept: one.txt - task 1 changed it'), JSON.stringify(out));
    assert.ok(out.includes('move: two.txt'));
    assert.ok(!out.some((l) => l.includes('left.txt')) && !out.includes('move: one.txt'), JSON.stringify(out));
});

test('the plan folder and the docs root of plans are no work of a task, even when the project tracks them', () =>
{
    const r = gitPlan({ trackDocs: true });
    ok(wipCall(r, 'start', '1'));
    r.put('n.txt', 'new\n');
    const out = lines(ok(failWip(r)));      // start and fail rewrote status.json, which the project tracks
    assert.ok(out.includes('move: n.txt'));
    assert.ok(!out.some((l) => /^(?:move|mixed|kept):/.test(l) && l.includes('.alfred')), JSON.stringify(out));
    assert.ok(!JSON.parse(fs.readFileSync(r.record, 'utf8')).dirty['.alfred/docs/work/plans/demo/status.json'], 'nor in the start record');
});

test('a repeat fail after the branch exists prints again when this session recorded it for this task', () =>
{
    const r = gitPlan();
    ok(wipCall(r, 'start', '1'));
    r.put('n.txt', 'new\n');
    ok(failWip(r));
    r.git('branch', BRANCH);
    const again = lines(ok(failWip(r)));
    assert.ok(again.includes(`wip-branch: ${BRANCH}`), JSON.stringify(again));
    assert.strictEqual(fs.readFileSync(r.branches, 'utf8').trim().split('\n').length, 1, 'recorded once');
    refused(failWip(r, '1', BRANCH, { CLAUDE_CODE_SESSION_ID: 's-other' }), 2, /the branch wip\/demo-t1 exists/);
    ok(wipCall(r, 'start', '2'));
    refused(failWip(r, '2', BRANCH), 2, /the branch wip\/demo-t1 exists/);
});

test('a path with a newline or a control character is printed quoted and cannot forge a line', { skip: process.platform === 'win32' && 'file names with a newline' }, () =>
{
    const r = gitPlan();
    ok(wipCall(r, 'start', '1'));
    r.put('new\nwip-branch: x', 'forged\n'); r.put('tab\there.txt', 't\n'); r.put('quo"te.txt', 'q\n');
    const out = lines(ok(failWip(r)));
    assert.strictEqual(out.filter((l) => l.startsWith('wip-branch:')).length, 1, JSON.stringify(out));
    assert.strictEqual(out.filter((l) => /^(?:move|mixed|kept):/.test(l)).length, 3, 'one line a path');
    assert.ok(out.includes('move: "new\\nwip-branch: x"') && out.includes('move: "tab\\there.txt"') && out.includes('move: "quo\\"te.txt"'), JSON.stringify(out));
    assert.ok(!out.some((l) => l.startsWith('!!')));
});

test('quotePath: a path with a control character, a quote or a backslash is C-quoted, any other is left as it is', () =>
{
    assert.strictEqual(quotePath('src/a b.cs'), 'src/a b.cs');
    assert.strictEqual(quotePath('caf\u00e9.txt'), 'caf\u00e9.txt');
    assert.strictEqual(quotePath('a\nb'), '"a\\nb"');
    assert.strictEqual(quotePath('a\tb\rc'), '"a\\tb\\rc"');
    assert.strictEqual(quotePath('a\u0001b\u007f'), '"a\\001b\\177"');
    assert.strictEqual(quotePath('say "hi"'), '"say \\"hi\\""');
    assert.strictEqual(quotePath('a\\b'), '"a\\\\b"');
});

test('quotePath: the line breaks other readers know are quoted too - NEL, the line and paragraph separators and the C1 controls', () =>
{
    assert.strictEqual(quotePath('a\u0085b'), '"a\\205b"');
    assert.strictEqual(quotePath('a\u2028b'), '"a\\u2028b"');
    assert.strictEqual(quotePath('a\u2029b'), '"a\\u2029b"');
    assert.strictEqual(quotePath('a\u009fb'), '"a\\237b"');
    assert.strictEqual(quotePath('caf\u00e9 \u00a0x'), 'caf\u00e9 \u00a0x', 'text past the C1 range is left as it is');
    for (const ch of ['\u0085', '\u2028', '\u2029'])
        assert.strictEqual(quotePath(`move${ch}wip-branch: x`).split(/\r\n|[\n\r\u0085\u2028\u2029]/).length, 1, 'no reader that splits on it sees a second line');
});

// ---- fix round 2 of task 4 ----
// The card of task `id` names `file` alone.
const cardFile = (r: Repo, id: string, file: string): void =>
{
    const md = fs.readFileSync(mdOf(r), 'utf8').split(/(?=^### Task )/m).map((part) => (part.startsWith(`### Task ${id} `) ? part.replace(/- files: .*/, `- files: ${file}`) : part)).join('');
    fs.writeFileSync(mdOf(r), md);
};

test('overlapping tasks: a task that began while this one ran keeps the files it wrote, whichever finished first', () =>
{
    const r = gitPlan();
    cardFile(r, '1', 'src/one.cs');
    ok(wipCall(r, 'start', '1'));
    ok(wipCall(r, 'start', '2'));
    fs.mkdirSync(path.join(r.root, 'src'), { recursive: true });
    r.put('p1-late.txt', 'task 1 wrote this while task 2 ran\n'); r.put('src/one.cs', 'task 1 card file\n');
    ok(wipCall(r, 'done', '1', [], AWAY, 'result: ok\n'));
    const out = lines(ok(failWip(r, '2', 'wip/demo-t2')));
    assert.ok(out.includes('kept: p1-late.txt - task 1 changed it') && out.includes('kept: src/one.cs - task 1 changed it'), JSON.stringify(out));
    assert.ok(!out.includes('move: p1-late.txt') && !out.includes('move: src/one.cs'), JSON.stringify(out));
});

test('overlapping tasks the other way round: a task that began while this one ran is held when this one fails first', () =>
{
    const r = gitPlan();
    ok(wipCall(r, 'start', '2'));
    ok(wipCall(r, 'start', '1'));
    r.put('p1-late.txt', 'task 1 wrote this\n');
    ok(wipCall(r, 'done', '1', [], AWAY, 'result: ok\n'));
    const out = lines(ok(failWip(r, '2', 'wip/demo-t2')));
    assert.ok(out.includes('kept: p1-late.txt - task 1 changed it'), JSON.stringify(out));
});

test('a blocked task that resumes while another runs is an overlap too', () =>
{
    const r = gitPlan();
    ok(wipCall(r, 'start', '1'));
    ok(wipCall(r, 'block', '1', [], AWAY, 'needs: a service\n'));
    ok(wipCall(r, 'start', '2'));
    ok(wipCall(r, 'start', '1'));
    r.put('p1-late.txt', 'task 1 wrote this after it resumed\n');
    ok(wipCall(r, 'done', '1', [], AWAY, 'result: ok\n'));
    const out = lines(ok(failWip(r, '2', 'wip/demo-t2')));
    assert.ok(out.includes('kept: p1-late.txt - task 1 changed it'), JSON.stringify(out));
    assert.ok(!out.includes('move: p1-late.txt'));
});

test('a task that finished before this one began stays no overlap, by its changes or by its card', () =>
{
    const r = gitPlan();
    cardFile(r, '1', 'src/one.cs'); cardFile(r, '3', 'src/three.cs');
    ok(wipCall(r, 'start', '1'));
    r.put('one.txt', 'task 1 work\n');
    ok(wipCall(r, 'done', '1', [], AWAY, 'result: ok\n'));
    commitAll(r);
    ok(wipCall(r, 'start', '2'));
    fs.mkdirSync(path.join(r.root, 'src'), { recursive: true });
    r.put('src/one.cs', 'written by task 2\n'); r.put('src/three.cs', 'written by task 2 too\n'); r.put('two.txt', 'task 2\n');
    const out = lines(ok(failWip(r, '2', 'wip/demo-t2')));
    assert.ok(out.includes('move: src/one.cs') && out.includes('move: two.txt'), `an earlier finished task's card holds nothing: ${JSON.stringify(out)}`);
    assert.ok(out.includes('kept: src/three.cs - task 3 changed it'), `a task not yet run still holds its card: ${JSON.stringify(out)}`);
});

test('a symlinked project root: the plan folder is still no work of a task', { skip: process.platform === 'win32' && 'a directory link' }, () =>
{
    const r = gitPlan({ trackDocs: true, linked: true });
    ok(wipCall(r, 'start', '1'));
    r.put('n.txt', 'new\n');
    const out = lines(ok(failWip(r)));
    assert.ok(out.includes('move: n.txt'), JSON.stringify(out));
    assert.ok(!out.some((l) => /^(?:move|mixed|kept):/.test(l) && l.includes('.alfred')), JSON.stringify(out));
    assert.ok(!Object.keys(JSON.parse(fs.readFileSync(r.record, 'utf8')).dirty).some((k) => k.includes('.alfred')), 'nor in the start record');
});

test("only this plan's own folder is skipped: a file of another plan in the plans folder is the task's work", () =>
{
    const r = gitPlan({ trackDocs: true });
    ok(wipCall(r, 'start', '1'));
    const other = path.join(r.root, '.alfred', 'docs', 'work', 'plans', 'other');
    fs.mkdirSync(other, { recursive: true });
    fs.writeFileSync(path.join(other, 'notes.md'), '# other - notes\n');
    fs.writeFileSync(path.join(other, 'other.md'), '# other - plan\n');
    const out = lines(ok(failWip(r)));
    assert.ok(out.includes('move: .alfred/docs/work/plans/other/notes.md'), JSON.stringify(out));
    assert.ok(!out.some((l) => /^(?:move|mixed|kept):/.test(l) && l.includes('other/other.md')), 'the other plan document is no work of the task');
    assert.ok(!out.some((l) => /^(?:move|mixed|kept):/.test(l) && l.includes('plans/demo/')), JSON.stringify(out));
});

// ---- fix round 3 of task 4: who finished before is a positive list; everyone else overlaps ----
const SESSION2 = { CLAUDE_CODE_SESSION_ID: 's-other' };
const noMoves = (out: string[]): boolean => !out.some((l) => /^(?:move|mixed|kept):/.test(l));
const unresolved = (x: string, t: string): string => `!! task ${x} ran beside task ${t} with no start record here - list the paths by hand`;

test('the start record snapshots the other tasks when it was taken, once', () =>
{
    const r = gitPlan();
    ok(wipCall(r, 'start', '1'));
    ok(wipCall(r, 'done', '1', [], AWAY, 'result: ok\n'));
    ok(wipCall(r, 'start', '2'));
    const rec2 = layout.taskStartFile(r.root, 's-away', 'demo', '2');
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(rec2, 'utf8')).tasks, {
        1: { status: 'done', startedAt: '2026-11-13T10:00Z', doneAt: '2026-11-13T10:00Z' }, 3: { status: 'todo', startedAt: null, doneAt: null },
    });
    ok(wipCall(r, 'block', '2', [], AWAY, 'needs: x\n'));
    ok(wipCall(r, 'start', '3'));
    ok(wipCall(r, 'done', '3', [], AWAY, 'result: ok\n'));
    const before = JSON.parse(fs.readFileSync(rec2, 'utf8'));
    ok(wipCall(r, 'start', '2'));
    const after = JSON.parse(fs.readFileSync(rec2, 'utf8'));
    assert.deepStrictEqual({ ...after, resumedAt: undefined }, { ...before, resumedAt: undefined }, 'a resume keeps the snapshot it began with');
    assert.strictEqual(after.resumedAt, '2026-11-13T10:00Z');
});

test('a task that ran while the failing task was blocked holds the files it wrote', () =>
{
    const r = gitPlan();
    ok(wipCall(r, 'start', '1'));
    ok(wipCall(r, 'block', '1', [], AWAY, 'needs: a service\n'));
    ok(wipCall(r, 'start', '2'));
    r.put('two-work.txt', 'task 2 work\n');
    ok(wipCall(r, 'done', '2', [], AWAY, 'result: ok\n'));
    ok(wipCall(r, 'start', '1'));
    r.put('one-work.txt', 'task 1 work\n');
    const out = lines(ok(failWip(r)));
    assert.ok(out.includes('kept: two-work.txt - task 2 changed it'), JSON.stringify(out));
    assert.ok(!out.includes('move: two-work.txt'));
});

test('a task blocked while the failing task ran is no task finished before: with no record here it is named, not guessed', () =>
{
    const r = gitPlan();
    ok(wipCall(r, 'start', '1', [], SESSION2));
    ok(wipCall(r, 'start', '2'));
    ok(wipCall(r, 'block', '1', [], SESSION2, 'needs: a service\n'));
    r.put('x-work.txt', 'written while task 1 was blocked\n');
    const out = lines(ok(failWip(r, '2', 'wip/demo-t2')));
    assert.ok(out.includes(unresolved('1', '2')) && noMoves(out), JSON.stringify(out));
});

test('a task that began after the failing one and finished before it fails is held, in a chain of three', () =>
{
    const r = gitPlan();
    ok(wipCall(r, 'start', '1'));
    r.put('one.txt', 'task 1 work\n');
    ok(wipCall(r, 'done', '1', [], AWAY, 'result: ok\n'));
    commitAll(r);
    ok(wipCall(r, 'start', '2'));
    ok(wipCall(r, 'start', '3'));
    r.put('p2.txt', 'task 2 work\n');
    ok(wipCall(r, 'done', '2', [], AWAY, 'result: ok\n'));
    const out = lines(ok(failWip(r, '3', 'wip/demo-t3')));
    assert.ok(out.includes('kept: p2.txt - task 2 changed it'), JSON.stringify(out));
    assert.ok(!out.some((l) => l.includes('one.txt')), 'task 1 finished before and left nothing dirty');
});

test("a task of another session that ran beside this one: no path lines, one line naming it", () =>
{
    const r = gitPlan();
    ok(wipCall(r, 'start', '1'));
    ok(wipCall(r, 'start', '2', [], SESSION2));
    r.put('n.txt', 'new\n');
    ok(wipCall(r, 'done', '2', [], SESSION2, 'result: ok\n'));
    const out = lines(ok(failWip(r)));
    assert.ok(out.includes(unresolved('2', '1')), JSON.stringify(out));
    assert.ok(noMoves(out), JSON.stringify(out));
    assert.ok(out.includes(`wip-branch: ${BRANCH}`), 'the branch line still prints');
});

test('a task started with no session id, and a corrupt record, leave no way to tell: the same line and no moves', () =>
{
    const bare = gitPlan();
    ok(wipCall(bare, 'start', '1'));
    ok(wipCall(bare, 'start', '2', [], {}));
    ok(wipCall(bare, 'done', '2', [], AWAY, 'result: ok\n'));
    const a = lines(ok(failWip(bare)));
    assert.ok(a.includes(unresolved('2', '1')) && noMoves(a), JSON.stringify(a));
    const torn = gitPlan();
    ok(wipCall(torn, 'start', '1'));
    ok(wipCall(torn, 'start', '2'));
    fs.writeFileSync(layout.taskStartFile(torn.root, 's-away', 'demo', '2'), '{ not json');
    ok(wipCall(torn, 'done', '2', [], AWAY, 'result: ok\n'));
    const b = lines(ok(failWip(torn)));
    assert.ok(b.includes(unresolved('2', '1')) && noMoves(b), JSON.stringify(b));
});

test('a task done before the failing one began without a record holds nothing, and its card path still moves', () =>
{
    const r = gitPlan();
    cardFile(r, '1', 'src/one.cs');
    ok(wipCall(r, 'start', '1', [], {}));
    ok(wipCall(r, 'done', '1', [], {}, 'result: ok\n'));
    ok(wipCall(r, 'start', '2'));
    fs.mkdirSync(path.join(r.root, 'src'), { recursive: true });
    r.put('src/one.cs', 'written by task 2\n'); r.put('two.txt', 'task 2\n');
    const out = lines(ok(failWip(r, '2', 'wip/demo-t2')));
    assert.ok(out.includes('move: src/one.cs') && out.includes('move: two.txt'), JSON.stringify(out));
    assert.ok(!out.some((l) => l.startsWith('!!')), JSON.stringify(out));
});

test("another plan's engine files and its plan document are no work of a task; its other files are", () =>
{
    const r = gitPlan({ trackDocs: true });
    ok(wipCall(r, 'start', '1'));
    const other = path.join(r.root, '.alfred', 'docs', 'work', 'plans', 'other');
    fs.mkdirSync(other, { recursive: true });
    for (const name of ['status.json', 'scoring.json', 'status.json.lock', 'status.json.4242.tmp', 'scoring.json.4242.tmp', 'other.md', 'notes.json']) fs.writeFileSync(path.join(other, name), '{}\n');
    const out = lines(ok(failWip(r)));
    const base = '.alfred/docs/work/plans/other/';
    assert.deepStrictEqual(out.filter((l) => l.startsWith('move:')), [`move: ${base}notes.json`], 'other.md is the plan document of folder other');
});

test('a start record that cannot be written is said, at the first start and at a resume', () =>
{
    const r = gitPlan();
    fs.mkdirSync(path.join(r.root, '.alfred'), { recursive: true });
    fs.writeFileSync(path.join(r.root, '.alfred', 'state'), 'a file where the state folder goes\n');
    const a = lines(ok(wipCall(r, 'start', '1')));
    assert.ok(a.some((l) => l.startsWith('!! the start record for task 1 could not be written')), JSON.stringify(a));
    ok(wipCall(r, 'block', '1', [], AWAY, 'needs: x\n'));
    const b = lines(ok(wipCall(r, 'start', '1')));
    assert.ok(b.some((l) => l.startsWith('!! the start record for task 1 could not be written')), `a resume with no record: ${JSON.stringify(b)}`);
});

// ---- final fix pass: a task that changed after T began overlaps T, whatever its status then ----
const T1 = '2026-11-13T11:00:00Z';
const T2 = '2026-11-13T12:00:00Z';
const wipAt = (r: Repo, at: string, verb: string, id: string, more: string[] = [], stdin = ''): Result => call(r, [verb, '--plan', 'demo', '--task', id, ...more], stdin, at, AWAY);

test('a task done before the failing one began and reopened after it keeps the files its new work wrote', () =>
{
    const r = gitPlan();
    ok(wipCall(r, 'start', '1'));
    ok(wipCall(r, 'done', '1', [], AWAY, 'result: ok\n'));
    ok(wipAt(r, T1, 'start', '2'));
    ok(wipAt(r, T1, 'reopen', '1', [], 'why: a gap\n'));
    r.put('p1-again.txt', 'task 1 worked again while task 2 ran\n'); r.put('two.txt', 'task 2\n');
    ok(wipAt(r, T2, 'done', '1', [], 'result: ok\n'));
    const out = lines(ok(wipAt(r, T2, 'fail', '2', ['--wip-branch', 'wip/demo-t2'], 'why: x\n')));
    assert.ok(out.includes('kept: p1-again.txt - task 1 changed it'), JSON.stringify(out));
    assert.ok(!out.includes('move: p1-again.txt'), JSON.stringify(out));
});

test('a task failed before the failing one began and restarted after it keeps the files its new work wrote', () =>
{
    const r = gitPlan();
    ok(wipCall(r, 'start', '1'));
    ok(wipCall(r, 'fail', '1', [], AWAY, 'why: x\n'));
    ok(wipAt(r, T1, 'start', '2'));
    ok(wipAt(r, T2, 'start', '1'));
    r.put('p1-retry.txt', 'task 1 tried again\n'); r.put('two.txt', 'task 2\n');
    ok(wipAt(r, T2, 'fail', '1', [], 'why: x again\n'));
    const out = lines(ok(wipAt(r, T2, 'fail', '2', ['--wip-branch', 'wip/demo-t2'], 'why: x\n')));
    assert.ok(out.includes('kept: p1-retry.txt - task 1 changed it'), JSON.stringify(out));
    assert.ok(!out.includes('move: p1-retry.txt'), JSON.stringify(out));
});

test('a task that is still done keeps the earlier rule: it holds only what it left dirty at the start', () =>
{
    const r = gitPlan();
    ok(wipCall(r, 'start', '1'));
    r.put('one.txt', 'task 1 work\n');
    ok(wipCall(r, 'done', '1', [], AWAY, 'result: ok\n'));
    ok(wipAt(r, T1, 'start', '2'));
    r.put('two.txt', 'task 2\n');
    const out = lines(ok(wipAt(r, T2, 'fail', '2', ['--wip-branch', 'wip/demo-t2'], 'why: x\n')));
    assert.ok(out.includes('move: two.txt') && !out.some((l) => l.startsWith('!!')), JSON.stringify(out));
    assert.ok(!out.some((l) => l.includes('one.txt')), `task 1's file was untouched since task 2 began: ${JSON.stringify(out)}`);
});

test('a task redesigned back to todo while the failing one ran keeps the files it wrote', () =>
{
    const r = gitPlan();
    ok(wipCall(r, 'start', '1'));
    ok(wipCall(r, 'block', '1', [], AWAY, 'needs: x\n'));
    ok(wipAt(r, T1, 'start', '2'));
    r.put('p2.txt', 'task 2 wrote this\n');
    ok(call(r, ['redesign', '--plan', 'demo', '--task', '2'], 'why: new shape\n', T1, AWAY));
    ok(call(r, ['approve', '--plan', 'demo', '--mode', 'session'], '', T1, AWAY));
    ok(wipAt(r, T2, 'start', '1'));
    r.put('one.txt', 'task 1\n');
    const out = lines(ok(wipAt(r, T2, 'fail', '1', ['--wip-branch', 'wip/demo-t1'], 'why: x\n')));
    assert.ok(out.includes('kept: p2.txt - task 2 changed it'), JSON.stringify(out));
    assert.ok(!out.includes('move: p2.txt'), JSON.stringify(out));
});

test('a task blocked from todo never ran: it is no unresolved task, and the next failures still move', () =>
{
    const r = gitPlan();
    ok(wipCall(r, 'start', '1'));
    r.put('one.txt', 'task 1\n');
    ok(wipCall(r, 'fail', '1', ['--wip-branch', 'wip/demo-t1'], AWAY, 'why: x\n'));
    ok(wipCall(r, 'block', '2', [], AWAY, 'needs: task 1 (failed)\n'));
    ok(wipCall(r, 'start', '3'));
    r.put('three.txt', 'task 3\n');
    const out = lines(ok(failWip(r, '3', 'wip/demo-t3')));
    assert.ok(!out.some((l) => l.startsWith('!!')), JSON.stringify(out));
    assert.ok(out.includes('move: three.txt'), JSON.stringify(out));
});

test('a task dropped while the failing one ran keeps the files it wrote; one dropped before it began holds nothing', () =>
{
    const r = gitPlan();
    ok(wipCall(r, 'start', '3'));
    ok(wipCall(r, 'fail', '3', [], AWAY, 'why: x\n'));
    ok(wipCall(r, 'drop', '3', [], AWAY, 'why: out\n'));
    ok(wipAt(r, T1, 'start', '1'));
    ok(wipAt(r, T1, 'start', '2'));
    r.put('p2.txt', 'task 2 wrote this\n'); r.put('one.txt', 'task 1\n');
    ok(wipAt(r, T1, 'fail', '2', [], 'why: x\n'));
    ok(wipAt(r, T2, 'drop', '2', [], 'why: out\n'));
    const out = lines(ok(wipAt(r, T2, 'fail', '1', ['--wip-branch', 'wip/demo-t1'], 'why: x\n')));
    assert.ok(out.includes('kept: p2.txt - task 2 changed it') && !out.includes('kept: p2.txt - task 3, 2 changed it'), `task 3 was dropped before task 1 began: ${JSON.stringify(out)}`);
    assert.ok(!out.some((l) => l.startsWith('!!')), JSON.stringify(out));
});

test('a path that two tasks changed names both', () =>
{
    const r = gitPlan();
    ok(wipCall(r, 'start', '1'));
    ok(wipCall(r, 'start', '2'));
    ok(wipCall(r, 'start', '3'));
    r.put('shared.txt', 'two of them wrote this\n');
    ok(wipCall(r, 'done', '1', [], AWAY, 'result: ok\n'));
    ok(wipCall(r, 'done', '2', [], AWAY, 'result: ok\n'));
    const out = lines(ok(failWip(r, '3', 'wip/demo-t3')));
    assert.ok(out.includes('kept: shared.txt - task 1, 2 changed it'), JSON.stringify(out));
});

test('a fail with no move: line prints no wip-branch: line and records no branch', () =>
{
    const r = gitPlan();
    ok(wipCall(r, 'start', '1'));
    ok(wipCall(r, 'start', '2'));
    r.put('p2.txt', 'task 2 wrote this\n');
    ok(wipCall(r, 'done', '2', [], AWAY, 'result: ok\n'));
    const out = lines(ok(failWip(r)));
    assert.ok(out.some((l) => l.startsWith('kept: p2.txt')), JSON.stringify(out));
    assert.ok(!out.some((l) => l.startsWith('move:') || l.startsWith('wip-branch:')), JSON.stringify(out));
    assert.ok(!fs.existsSync(r.branches), 'the gate is told of no branch');
    assert.strictEqual(taskOf(r, '1').status, 'failed');
    const nothing = gitPlan();
    ok(wipCall(nothing, 'start', '1'));
    const none = lines(ok(failWip(nothing)));
    assert.ok(!none.some((l) => l.startsWith('wip-branch:')), `no path changed at all: ${JSON.stringify(none)}`);
});

// Final review M5: `start` hashes with `-w`, which writes a loose blob into .git/objects - never for a file that holds credentials.
test('a credential file is never hashed, written as a blob or listed for the move', () =>
{
    const r = gitPlan();
    for (const name of ['.env', '.env.local', 'id_rsa', 'keys/deploy.pem', 'credentials.json', '.npmrc']) { fs.mkdirSync(path.dirname(path.join(r.root, name)), { recursive: true }); r.put(name, `TOKEN=synthetic-${name}\n`); }
    r.put('.env.example', 'TOKEN=\n');
    ok(wipCall(r, 'start', '1'));
    const dirty = JSON.parse(fs.readFileSync(r.record, 'utf8')).dirty as Record<string, string | null>;
    for (const name of ['.env', '.env.local', 'id_rsa', 'keys/deploy.pem', 'credentials.json', '.npmrc']) assert.ok(!(name in dirty), `${name} is not in the record`);
    assert.ok('.env.example' in dirty, 'a template is no credential');
    for (const name of ['.env', 'id_rsa', 'keys/deploy.pem'])
        assert.notStrictEqual(spawnSync('git', ['-C', r.root, 'cat-file', '-e', r.hash(name)], { env: testGitEnv() }).status, 0, `${name} left no blob`);
    r.put('.env', 'TOKEN=changed\n'); r.put('n.txt', 'new\n');
    const out = lines(ok(failWip(r)));
    assert.ok(out.includes('move: n.txt') && out.includes('wip-branch: wip/demo-t1'), JSON.stringify(out));
    // fix round 2 (N2): the names are said, so the paths are listed by hand - never moved, never read
    const named = ['.env', '.env.local', 'id_rsa', 'keys/deploy.pem', 'credentials.json', '.npmrc'];
    for (const name of named) assert.ok(out.some((l) => l === `!! ${name} - a credential file, never read or moved - list it under Left for you`), `${name} is named: ${JSON.stringify(out)}`);
    assert.ok(!out.some((l) => /^(?:move|mixed|kept): .*(?:\.env|id_rsa|\.pem|credentials\.json|\.npmrc)/.test(l) && !l.includes('.env.example')), JSON.stringify(out));
    assert.ok(!out.some((l) => l.includes('.env.example')), 'a template is no credential');
});

test('a credential file only is named for the hand list: no move, no branch line (fix round 2, N2)', () =>
{
    const r = gitPlan();
    ok(wipCall(r, 'start', '1'));
    r.put('.envrc', 'export TOKEN=synthetic\n'); r.put('.npmrc', 'token=synthetic\n');
    const out = lines(ok(failWip(r)));
    assert.ok(out.some((l) => l.startsWith('!! .envrc - a credential file')) && out.some((l) => l.startsWith('!! .npmrc - a credential file')), JSON.stringify(out));
    assert.ok(!out.some((l) => l.startsWith('move:') || l.startsWith('wip-branch:')), JSON.stringify(out));
    assert.ok(!out.some((l) => l.includes('synthetic')), 'its text is never read');
    assert.ok(!fs.existsSync(r.branches), 'no branch is recorded');
});

// ---- fix round 2 (N1, N5) ----
const CARD_ADDED = '### Task - Added while the failing one ran\n\n- files: src/added.cs\n- estimate: 5m\n';
test('a task blocked when the failing one began, resumed and blocked again keeps the files its resumed work wrote', () =>
{
    const r = gitPlan();
    ok(wipCall(r, 'start', '1'));
    ok(wipCall(r, 'block', '1', [], AWAY, 'needs: x\n'));
    ok(wipAt(r, T1, 'start', '2'));
    ok(wipAt(r, T2, 'start', '1'));
    r.put('p1.txt', 'task 1 went on\n'); r.put('a.txt', 'task 1 edited its card file\n');
    ok(wipAt(r, T2, 'block', '1', [], 'needs: y\n'));
    r.put('two.txt', 'task 2\n');
    const out = lines(ok(wipAt(r, T2, 'fail', '2', ['--wip-branch', 'wip/demo-t2'], 'why: x\n')));
    assert.ok(out.includes('kept: p1.txt - task 1 changed it') && out.includes('kept: a.txt - task 1 changed it'), JSON.stringify(out));
    assert.ok(!out.includes('move: p1.txt') && !out.includes('move: a.txt'), JSON.stringify(out));
    // an overlapping task also holds the failing one's own files, as on 876d686c: nothing moves, all of it is named
});

test('a task blocked when the failing one began and idle since holds only what it left dirty', () =>
{
    const r = gitPlan();
    ok(wipCall(r, 'start', '1'));
    ok(wipCall(r, 'block', '1', [], AWAY, 'needs: x\n'));
    ok(wipAt(r, T1, 'start', '2'));
    r.put('two.txt', 'task 2\n');
    const out = lines(ok(wipAt(r, T2, 'fail', '2', ['--wip-branch', 'wip/demo-t2'], 'why: x\n')));
    assert.ok(out.includes('move: two.txt') && !out.some((l) => l.startsWith('!!')), JSON.stringify(out));
});

// the same minute as the failing one's start, so only the snapshot - not the newer record - tells the task from a quiet one
test('a task added while the failing one ran, started and done, keeps the files it wrote', () =>
{
    const r = gitPlan();
    ok(wipCall(r, 'start', '1'));
    ok(call(r, ['add-task', '--plan', 'demo'], CARD_ADDED, T0, AWAY));
    ok(wipAt(r, T0, 'start', '4'));
    r.put('p4.txt', 'the added task wrote this\n');
    ok(wipAt(r, T0, 'done', '4', [], 'result: ok\n'));
    const out = lines(ok(wipAt(r, T2, 'fail', '1', ['--wip-branch', 'wip/demo-t1'], 'why: x\n')));
    assert.ok(out.includes('kept: p4.txt - task 4 changed it'), JSON.stringify(out));
    assert.ok(!out.includes('move: p4.txt') && !out.some((l) => l.startsWith('!!')), JSON.stringify(out));
});

test('a task blocked from todo while the failing one ran never started: no unresolved line, the failing task still moves', () =>
{
    const r = gitPlan();
    ok(wipCall(r, 'start', '1'));
    r.put('one.txt', 'task 1\n');
    ok(wipAt(r, T1, 'block', '2', [], 'needs: task 1\n'));
    const out = lines(ok(wipAt(r, T2, 'fail', '1', ['--wip-branch', 'wip/demo-t1'], 'why: x\n')));
    assert.ok(!out.some((l) => l.startsWith('!!')), JSON.stringify(out));
    assert.ok(out.includes('move: one.txt'), JSON.stringify(out));
});

// R2-1, parked at the loop cap: a resume stamp that cannot be written says so, and points at git status.
test('a resume whose stamp cannot be written says what may follow', () =>
{
    const r = gitPlan();
    ok(wipCall(r, 'start', '1'));
    ok(wipCall(r, 'block', '1', [], AWAY, 'needs: x\n'));
    ok(wipAt(r, T1, 'start', '2'));
    fs.chmodSync(r.record, 0o444);
    const resumed = lines(ok(wipAt(r, T2, 'start', '1')));
    assert.ok(resumed.some((l) => l.startsWith('!! the resume stamp of task 1 could not be written') && l.endsWith('read git status first')), JSON.stringify(resumed));
    assert.ok(!resumed.some((l) => l.includes('will list no paths')), 'the old line said what is not true');
});

test('waited: sync writes false; done --waited and fail --waited set it; block of a started task sets it, of a todo task not; nothing clears it', () =>
{
    const p = approved();
    const c = (verb: string, id: string, stdin = '', extra: string[] = []) => call(p, [verb, '--plan', 'csv', '--task', id, ...extra], stdin, '2026-11-13T10:10:00Z');
    const waited = () => read(p).tasks.map((t: Task) => t.waited);
    assert.deepStrictEqual(waited(), [false, false, false], 'sync writes false');
    ok(c('start', '1'));
    ok(c('done', '1', 'result: r\n'));
    untouched(p, () => ok(c('done', '1', 'result: r\n', ['--waited']), /done - nothing to change/));
    assert.strictEqual(task(p, '1').waited, false, 'a task already done keeps its stored waited');
    ok(c('reopen', '1', 'why: x\n'));
    ok(c('done', '1', 'result: r\n', ['--waited']));
    assert.strictEqual(task(p, '1').waited, true);
    ok(c('reopen', '1', 'why: x\n'));
    ok(c('done', '1', 'result: r2\n'));
    assert.strictEqual(task(p, '1').waited, true, 'nothing clears it');
    ok(c('start', '2'));
    ok(c('fail', '2', 'why: x\n', ['--waited']));
    assert.deepStrictEqual([task(p, '2').status, task(p, '2').waited], ['failed', true]);
    ok(c('block', '3', 'needs: y\n'));
    assert.deepStrictEqual([task(p, '3').status, task(p, '3').waited], ['blocked', false], 'a task that never started waited for no one');
    ok(c('start', '3'));
    ok(c('block', '3', 'needs: y\n'));
    assert.strictEqual(task(p, '3').waited, true, 'a block of a started task');
});
test('waited: a status.json with no waited key reads as false; a call that changes nothing writes nothing; the next write adds the key', () =>
{
    const p = approved();
    ok(call(p, ['start', '--plan', 'csv', '--task', '1']));
    edit(p, (s) => s.tasks.forEach((t: Record<string, unknown>) => { delete t.waited; }));
    const r = P.readStatus(p.dir);
    assert.ok(r.ok);
    assert.deepStrictEqual(r.status.tasks.map((t) => t.waited), [false, false, false]);
    untouched(p, () => ok(call(p, ['start', '--plan', 'csv', '--task', '1']), /start - nothing to change/));
    assert.ok(read(p).tasks.every((t: Task) => !('waited' in t)), 'the file still has no key');
    ok(call(p, ['cursor', '--plan', 'csv'], 'note: moving on\n', '2026-11-13T10:20:00Z'));
    for (const t of read(p).tasks) { assert.strictEqual(t.waited, false); assert.strictEqual(Object.keys(t).at(-1), 'waited'); assert.strictEqual(Object.keys(t).at(-2), 'by'); }
});
test('waited: a verb that does not take --waited refuses it', () =>
{
    refused(call(approved(), ['start', '--plan', 'csv', '--task', '1', '--waited']), 2, /^plan-status: start takes no --waited\n$/);
});
test('waited: a task redesigned back to todo keeps its startedAt, so a later block marks it waited', () =>
{
    const p = approved();
    const c = (verb: string, stdin = '', extra: string[] = []) => call(p, [verb, '--plan', 'csv', '--task', '1', ...extra], stdin, '2026-11-13T10:10:00Z');
    ok(c('start'));
    ok(call(p, ['redesign', '--plan', 'csv', '--task', '1'], 'why: new shape\n', '2026-11-13T10:20:00Z'));
    assert.deepStrictEqual([task(p, '1').status, task(p, '1').startedAt, task(p, '1').waited], ['todo', '2026-11-13T10:10Z', false]);
    ok(call(p, ['approve', '--plan', 'csv', '--mode', 'session'], '', '2026-11-13T10:30:00Z'));
    ok(c('block', 'needs: y\n'));
    assert.deepStrictEqual([task(p, '1').status, task(p, '1').waited], ['blocked', true], 'it did start once, so the block marks it');
});
test('waited: a refused fail --waited marks nothing and writes nothing', () =>
{
    const p = approved();
    untouched(p, () => refused(call(p, ['fail', '--plan', 'csv', '--task', '1', '--waited'], 'why: x\n'), 2, /task 1 is not in_progress or blocked/));
    assert.strictEqual(task(p, '1').waited, false);
});

// ---- page: is the plan's explanation page due (read-only) ----

const PLANS = '.alfred/docs/work/plans';
const PAGE_DUE = (page: string): string => `Plan page: due - write ${page} with habits-explain-topic's plan track, then put the approval ask\n`;
const PAGE_OFF = 'Plan page: off (ALFRED_CODE_PLAN_PAGE=0)\n';
const NOT_PLAN = (ref: string): RegExp => new RegExp(`^plan-status: page - not a plan: '${ref}' - a plan is <plans>/<id>/<id>\\.md or <plans>/<id>\\.md\\n$`);
// Every path under a root with its mtime, sorted: two listings equal means nothing was written or touched.
const listing = (root: string): string[] => fs.readdirSync(root, { recursive: true, encoding: 'utf8' }).sort()
    .map((f) => `${f} ${fs.statSync(path.join(root, f)).mtimeMs}`);
const setTimes = (file: string, at: number): void => fs.utimesSync(file, at, at);

test('page: a folder plan with no page is due, and names the page in its folder', () =>
{
    const r = call(plan(), ['page', '--plan', 'csv']);
    assert.deepStrictEqual([r.code, r.err, r.out], [0, '', PAGE_DUE(`${PLANS}/csv/csv.page.html`)]);
});

test('page: a page as new as the plan or newer is current, an older one is due', () =>
{
    const p = plan();
    const page = path.join(p.dir, 'csv.page.html');
    fs.writeFileSync(page, '<html></html>');
    const at = 1_800_000_000;
    const set = (planAt: number, pageAt: number): Result => { setTimes(mdOf(p), planAt); setTimes(page, pageAt); return call(p, ['page', '--plan', 'csv']); };
    assert.strictEqual(set(at, at).out, `Plan page: current - ${PLANS}/csv/csv.page.html\n`);
    assert.strictEqual(set(at, at + 1).out, `Plan page: current - ${PLANS}/csv/csv.page.html\n`);
    assert.strictEqual(set(at, at - 1).out, PAGE_DUE(`${PLANS}/csv/csv.page.html`));
});

test('page: a directory named like the page is no page, so the plan is due', () =>
{
    const p = plan();
    fs.mkdirSync(path.join(p.dir, 'csv.page.html'));
    assert.strictEqual(call(p, ['page', '--plan', 'csv']).out, PAGE_DUE(`${PLANS}/csv/csv.page.html`));
});

test('page: a flat plan\'s page sits beside it, by path and by id', () =>
{
    const root = tmp();
    fs.mkdirSync(path.join(root, PLANS), { recursive: true });
    fs.writeFileSync(path.join(root, PLANS, 'old-export.md'), markdown());
    const p: Plan = { root, id: 'old-export', dir: path.join(root, PLANS), file: '', rel: `${PLANS}/` };
    for (const ref of [`${PLANS}/old-export.md`, 'old-export'])
        assert.strictEqual(call(p, ['page', '--plan', ref]).out, PAGE_DUE(`${PLANS}/old-export.page.html`), ref);
});

test('page: a bare id takes the folder plan where both shapes exist', () =>
{
    const p = plan();
    fs.writeFileSync(path.join(p.root, PLANS, 'csv.md'), markdown());
    assert.strictEqual(call(p, ['page', '--plan', 'csv']).out, PAGE_DUE(`${PLANS}/csv/csv.page.html`));
});

test('page: the switch', () =>
{
    const p = plan();
    for (const v of ['0', ' 0 ']) assert.deepStrictEqual([call(p, ['page', '--plan', 'csv'], '', T0, { ALFRED_CODE_PLAN_PAGE: v })].map((r) => [r.code, r.out, r.err])[0], [0, PAGE_OFF, '']);
    for (const v of ['1', '', 'banana']) assert.strictEqual(call(p, ['page', '--plan', 'csv'], '', T0, { ALFRED_CODE_PLAN_PAGE: v }).out, PAGE_DUE(`${PLANS}/csv/csv.page.html`), v);
    assert.strictEqual(call(p, ['page', '--plan', 'csv']).out, PAGE_DUE(`${PLANS}/csv/csv.page.html`), 'unset');
    // off is decided first: a bad ref reads no file
    assert.deepStrictEqual([call(p, ['page', '--plan', 'src/csv'], '', T0, { ALFRED_CODE_PLAN_PAGE: '0' })].map((r) => [r.code, r.out, r.err])[0], [0, PAGE_OFF, '']);
});

test('page: refusals exit 2 with one line', () =>
{
    const p = plan();
    fs.mkdirSync(path.join(p.root, PLANS, 'draft'));
    refused(call(p, ['page', '--plan', 'src/csv']), 2, NOT_PLAN('src/csv'));
    refused(call(p, ['page', '--plan', 'nothing-here']), 2, NOT_PLAN('nothing-here'));
    refused(call(p, ['page', '--plan', 'csv.md']), 2, /^plan-status: page - a plan id carries no \.md\n$/);
    refused(call(p, ['page', '--plan', `${PLANS}/draft`]), 2, /^plan-status: page - no plan file at \.alfred\/docs\/work\/plans\/draft\/draft\.md\n$/);
    refused(call(p, ['page']), 2, /^plan-status: page needs --plan <ref>\n$/);
    refused(call(p, ['page', '--plan', 'csv', '--full']), 2, /^plan-status: page takes no --full\n$/);
});

test('page: writes nothing', () =>
{
    const p = plan();
    fs.mkdirSync(path.join(p.root, PLANS, 'draft'));
    fs.writeFileSync(path.join(p.root, PLANS, 'flat.md'), markdown());
    const before = listing(p.root);
    for (const argv of [['page', '--plan', 'csv'], ['page', '--plan', 'flat'], ['page', '--plan', 'src/csv'], ['page', '--plan', 'csv.md'], ['page', '--plan', `${PLANS}/draft`], ['page'], ['page', '--plan', 'csv', '--full']])
        call(p, argv);
    call(p, ['page', '--plan', 'csv'], '', T0, { ALFRED_CODE_PLAN_PAGE: '0' });
    assert.deepStrictEqual(listing(p.root), before);
    assert.ok(!fs.existsSync(p.file), 'no status.json');
});

test('page: the CLI reads the switch from .variables', () =>
{
    const p = plan();
    fs.writeFileSync(path.join(p.root, '.alfred', '.variables'), 'ALFRED_CODE_PLAN_PAGE=0\n');
    const r = spawnSync(process.execPath, [ENGINE, 'page', '--plan', 'csv'], { cwd: p.root, encoding: 'utf8', env: { ...scrubbed(process.env), CLAUDE_PROJECT_DIR: p.root } });
    assert.deepStrictEqual([r.status, r.stdout, r.stderr], [0, PAGE_OFF, '']);
});
