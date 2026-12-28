// stack/hooks/plan-status-mutate.mts - the `## Time` section of `<id>.md` is rewritten by each plan-status write that changes a
// started plan, under the status lock. Synthetic plan `csv` of three cards (25m, 30m, 10m); the clock is the call's `now`.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { realLong } from '../scripts/test-paths.mts';
import * as P from '../stack/hooks/plan-status-command.mts';
import type { Result } from '../stack/hooks/plan-status-command.mts';
import { TIME_NOTE } from '../stack/hooks/plan-status-constants.mts';
import { outsideFences, parseCards } from '../stack/hooks/plan-status-plan.mts';
import { sectionStamp } from '../stack/hooks/plan-status-time.mts';

const MODULE = path.join(import.meta.dirname, '..', 'stack', 'hooks', 'plan-status-command.mts');
const ROOT = realLong(fs.mkdtempSync(path.join(os.tmpdir(), 'plan-time-run-')));
test.after(() => fs.rmSync(ROOT, { recursive: true, force: true }));

const T0 = '2026-11-13T10:00:00Z';
const REL = '.alfred/docs/work/plans/csv/';
type CardRow = [number, string, number | null];
const CARDS: CardRow[] = [[1, 'Export projection', 25], [2, 'Streamed endpoint', 30], [3, 'Docs page', 10]];
const markdown = (cards: CardRow[] = CARDS): string => ['# CSV export - plan', '', 'Oriented: docs.js show api', 'Asked: none', '', '## Tasks', '',
    ...cards.flatMap(([n, title, min]) => [`### Task ${n} - ${title}`, '', '- files: src/x.cs', ...(min === null ? [] : [`- estimate: ${min}m`]), '']),
    '## Decisions', '', '- none', ''].join('\n');
const CARD = '### Task - Rate limit the export\n\n- files: src/limit.cs\n- estimate: 15m\n';

interface Plan { root: string; dir: string; file: string; md: string }
function plan(text: string | null = markdown()): Plan
{
    const root = fs.mkdtempSync(path.join(ROOT, 'p-'));
    const dir = path.join(root, '.alfred', 'docs', 'work', 'plans', 'csv');
    fs.mkdirSync(dir, { recursive: true });
    const md = path.join(dir, 'csv.md');
    if (text !== null) fs.writeFileSync(md, text);
    return { root, dir, file: path.join(dir, 'status.json'), md };
}
const call = (p: Plan, argv: string[], stdin = '', at = T0): Result => P.run(argv, { cwd: p.root, stdin, now: () => new Date(at), env: { CLAUDE_PROJECT_DIR: p.root } });
const ok = (r: Result): Result => { assert.strictEqual(r.code, 0, r.err); assert.strictEqual(r.err, ''); return r; };
const verb = (p: Plan, argv: [string, ...string[]], stdin = '', at = T0): Result => ok(call(p, [argv[0], '--plan', 'csv', ...argv.slice(1)], stdin, at));
const status = (p: Plan) => JSON.parse(fs.readFileSync(p.file, 'utf8'));
const text = (p: Plan): string => fs.readFileSync(p.md, 'utf8');
const approved = (text0?: string | null): Plan => { const p = plan(text0); verb(p, ['sync']); verb(p, ['approve', '--mode', 'session'], '', '2026-11-13T10:05:00Z'); return p; };
const started = (): Plan => { const p = approved(); verb(p, ['start', '--task', '1'], '', '2026-11-13T10:06:00Z'); return p; };
const sectionsIn = (md: string): number => { const l = md.split('\n'); const out = outsideFences(l); return l.filter((x, i) => out[i] && x.trimEnd() === '## Time').length; };
// The `!!` lines about the plan document; a call with no session id also prints its own start-record line.
const timeWarns = (r: Result): string[] => r.out.split('\n').filter((l) => /^!! csv\.md: /.test(l));
const rows = (md: string): string[] => md.split('\n');
const bytesOf = (p: Plan): [string, number] => [text(p), fs.statSync(p.md).mtimeMs];

test('time section: none before the first start - sync and approve leave the Markdown byte for byte', () =>
{
    const p = plan();
    const first = text(p);
    verb(p, ['sync']);
    assert.strictEqual(text(p), first);
    const r = verb(p, ['approve', '--mode', 'session'], '', '2026-11-13T10:05:00Z');
    assert.strictEqual(text(p), first);
    assert.deepStrictEqual(timeWarns(r), []);
});

test('time section: start writes it before ## Tasks; done, block, fail, reopen, drop and add-task each refresh it', () =>
{
    const p = approved();
    const cards = parseCards(text(p)).cards;
    const steps: Array<[string, [string, ...string[]], string, string]> = [
        ['start 1', ['start', '--task', '1'], '', '2026-11-13T10:06:00Z'],
        ['done 1', ['done', '--task', '1'], 'result: ok\n', '2026-11-13T10:30:00Z'],
        ['start 2', ['start', '--task', '2'], '', '2026-11-13T10:40:00Z'],
        ['block 2', ['block', '--task', '2'], 'needs: the staging database\n', '2026-11-13T10:45:00Z'],
        ['fail 2', ['fail', '--task', '2'], 'why: still red\n', '2026-11-13T10:50:00Z'],
        ['reopen 1', ['reopen', '--task', '1'], 'why: a missed case\n', '2026-11-13T10:55:00Z'],
        ['drop 3', ['drop', '--task', '3'], 'why: moved to another plan\n', '2026-11-13T11:00:00Z'],
        ['add-task', ['add-task', '--after', '2'], CARD, '2026-11-13T11:05:00Z'],
        ['done 1 again', ['done', '--task', '1'], 'result: ok\n', '2026-11-13T11:10:00Z'],
        ['cursor', ['cursor'], 'note: step 4\n', '2026-11-13T11:15:00Z'],
    ];
    for (const [name, argv, stdin, at] of steps)
    {
        const r = verb(p, argv, stdin, at);
        assert.deepStrictEqual(timeWarns(r), [], name);
        const md = text(p);
        const st = status(p);
        assert.strictEqual(sectionsIn(md), 1, `${name}: one section`);
        const done = st.tasks.filter((t: { status: string }) => t.status === 'done').length;
        const total = rows(md).find((l) => l.startsWith('| Total |')) ?? '';
        assert.ok(total.endsWith(`| ${done}/${st.tasks.length} done |`), `${name}: ${total}`);
        const note = rows(md).find((l) => l.includes(TIME_NOTE)) ?? '';
        assert.ok(note.endsWith(`Updated ${sectionStamp(st.updatedAt)}.`), `${name}: ${note}`);
        assert.ok(md.indexOf('## Time') < md.indexOf('## Tasks'), `${name}: before ## Tasks`);
        assert.deepStrictEqual(parseCards(md).cards, cards, `${name}: the cards are as they were`);
    }
});

test('time section: done --waited shows (waited) and leaves the task out of the ratio', () =>
{
    const run = (waited: boolean): string =>
    {
        const p = started();
        verb(p, ['done', '--task', '1', ...(waited ? ['--waited'] : [])], 'result: ok\n', '2026-11-13T10:36:00Z');
        verb(p, ['start', '--task', '2'], '', '2026-11-13T10:40:00Z');
        verb(p, ['done', '--task', '2'], 'result: ok\n', '2026-11-13T11:10:00Z');
        return text(p);
    };
    const md = run(true);
    assert.ok(rows(md).some((l) => l.startsWith('| 1 Export projection |') && l.includes('30m (waited)')), md);
    assert.ok(md.includes('Ratio uncalibrated'), 'one counted task is under the calibration floor');
    assert.ok(!rows(md).some((l) => l.startsWith('| 2 ') && l.includes('(waited)')));
    assert.ok(run(false).includes('Ratio ×'), 'the same run with no wait is calibrated');
});

test('time section: a call that changes nothing writes nothing - the Markdown bytes and mtime stay', () =>
{
    const p = started();
    verb(p, ['cursor'], 'note: same\n', '2026-11-13T10:10:00Z');
    const old = new Date('2020-01-01T00:00:00Z');
    fs.utimesSync(p.md, old, old);
    fs.utimesSync(p.file, old, old);
    const md = bytesOf(p);
    const st = fs.readFileSync(p.file, 'utf8');
    const r = verb(p, ['cursor'], 'note: same\n', '2026-11-13T10:20:00Z');
    assert.match(r.out, /nothing to change/);
    assert.deepStrictEqual(bytesOf(p), md);
    assert.strictEqual(fs.statSync(p.md).mtimeMs, old.getTime());
    assert.strictEqual(fs.readFileSync(p.file, 'utf8'), st);
    assert.strictEqual(fs.statSync(p.file).mtimeMs, old.getTime());
});

test('time section: a drop adds a change line, and a later write keeps it', () =>
{
    const p = started();
    verb(p, ['drop', '--task', '3'], 'why: moved\n', '2026-11-13T11:00:00Z');
    const line = '- 2026-11-13 11:00 task 3 dropped: total 1h 5m → 55m';
    assert.ok(rows(text(p)).includes(line), text(p));
    verb(p, ['done', '--task', '1'], 'result: ok\n', '2026-11-13T11:10:00Z');
    assert.ok(rows(text(p)).includes(line), 'kept after the next write');
    assert.strictEqual(rows(text(p)).filter((l) => l === line).length, 1);
});

test('time section: the re-estimate route - redesign, the card edited, approve - writes the change line', () =>
{
    const p = started();
    verb(p, ['done', '--task', '1'], 'result: ok\n', '2026-11-13T10:30:00Z');
    verb(p, ['redesign'], 'why: sizes were off\n', '2026-11-13T10:35:00Z');
    fs.writeFileSync(p.md, text(p).replace('- estimate: 10m', '- estimate: 20m'));
    verb(p, ['approve', '--mode', 'session'], '', '2026-11-13T10:40:00Z');
    const md = text(p);
    assert.ok(rows(md).includes('- 2026-11-13 10:40 task 3 re-estimated from 10m to 20m: total 1h 5m → 1h 15m'), md);
    assert.strictEqual(sectionsIn(md), 1);
});

test('time section: a section the session removed during a redesign comes back whole, with only the new change line', () =>
{
    const p = started();
    verb(p, ['drop', '--task', '3'], 'why: moved\n', '2026-11-13T11:00:00Z');
    assert.ok(text(p).includes('task 3 dropped'));
    verb(p, ['done', '--task', '1'], 'result: ok\n', '2026-11-13T11:10:00Z');
    verb(p, ['redesign'], 'why: sizes were off\n', '2026-11-13T11:15:00Z');
    fs.writeFileSync(p.md, markdown([[1, 'Export projection', 25], [2, 'Streamed endpoint', 45]]));
    verb(p, ['approve', '--mode', 'session'], '', '2026-11-13T11:20:00Z');
    const md = text(p);
    assert.strictEqual(sectionsIn(md), 1);
    const changes = rows(md).filter((l) => /^- \d{4}-\d\d-\d\d \d\d:\d\d /.test(l));
    assert.deepStrictEqual(changes, ['- 2026-11-13 11:20 task 2 re-estimated from 30m to 45m: total 55m → 1h 10m']);
    assert.ok(rows(md).some((l) => l.startsWith('| 3 Docs page |') && l.endsWith('| skipped |')), 'the dropped row is back');
    assert.ok(rows(md).some((l) => l.startsWith('| Total |') && l.endsWith('| 1/2 done |')));
});

test('time section: a missing Markdown - exit 0, the status write stands, one !! line', () =>
{
    const p = started();
    fs.rmSync(p.md);
    const r = verb(p, ['done', '--task', '1'], 'result: ok\n', '2026-11-13T10:30:00Z');
    assert.ok(r.out.split('\n').includes('!! csv.md: missing - Time section not written'), r.out);
    assert.strictEqual(timeWarns(r).length, 1);
    assert.strictEqual(status(p).tasks[0].status, 'done');
    assert.strictEqual(fs.existsSync(p.md), false, 'no document is made');
});

test('time section: a symbolic link is refused and its target is unchanged', { skip: process.platform === 'win32' && 'symlinks need a privilege' }, () =>
{
    const p = started();
    const target = path.join(p.root, 'real.md');
    fs.renameSync(p.md, target);
    fs.symlinkSync(target, p.md);
    const before = fs.readFileSync(target, 'utf8');
    const r = verb(p, ['done', '--task', '1'], 'result: ok\n', '2026-11-13T10:30:00Z');
    assert.ok(r.out.split('\n').includes('!! csv.md: a symbolic link - Time section not written'), r.out);
    assert.strictEqual(fs.readFileSync(target, 'utf8'), before);
    assert.ok(fs.lstatSync(p.md).isSymbolicLink(), 'the link stays a link');
    assert.strictEqual(status(p).tasks[0].status, 'done');
});

test('time section: a read-only Markdown is left as it is', { skip: (process.getuid?.() === 0 || process.platform === 'win32') && 'root or Windows writes it' }, () =>
{
    const p = started();
    fs.chmodSync(p.md, 0o444);
    const before = bytesOf(p);
    const r = verb(p, ['done', '--task', '1'], 'result: ok\n', '2026-11-13T10:30:00Z');
    assert.ok(r.out.split('\n').includes('!! csv.md: read-only - Time section not written'), r.out);
    assert.deepStrictEqual(bytesOf(p), before);
    assert.strictEqual(status(p).tasks[0].status, 'done');
});

test('time section: two sections, or one with no closing ---, leave the Markdown as it is with one !! line', () =>
{
    const twice = approved();
    const block = '## Time\n\n| Step |\n\n---\n\n';
    fs.writeFileSync(twice.md, text(twice).replace('## Tasks', `${block}${block}## Tasks`));
    const open = approved();
    fs.writeFileSync(open.md, text(open).replace('## Tasks', '## Time\n\nno closing rule here\n\n## Tasks'));
    for (const [p, why] of [[twice, 'two Time sections'], [open, 'the Time section has no closing ---']] as const)
    {
        const before = bytesOf(p);
        const r = verb(p, ['start', '--task', '1'], '', '2026-11-13T10:06:00Z');
        assert.ok(r.out.split('\n').includes(`!! csv.md: ${why} - Time section not written`), r.out);
        assert.strictEqual(timeWarns(r).length, 1);
        assert.deepStrictEqual(bytesOf(p), before);
        assert.strictEqual(status(p).tasks[0].status, 'in_progress');
    }
});

test('time section: two processes racing - one section, and its Updated is the status file\'s updatedAt', async () =>
{
    const p = started();
    const child = (tag: string) => new Promise<void>((resolve, reject) =>
    {
        const code = `const P = require(${JSON.stringify(MODULE)}); const at = { cwd: ${JSON.stringify(p.root)}, env: { CLAUDE_PROJECT_DIR: ${JSON.stringify(p.root)} } };
            for (let i = 0; i < 20; i++) { let r; do { r = P.run(['cursor', '--plan', 'csv'], { ...at, stdin: 'note: ${tag}' + i + '\\n' }); } while (r.code === 4);
                if (r.code !== 0) throw new Error(r.err); }`;
        const c = spawn(process.execPath, ['-e', code], { stdio: ['ignore', 'ignore', 'pipe'] });
        let err = '';
        c.stderr.on('data', (d) => { err += d; });
        c.on('error', reject);
        c.on('close', (code0) => (code0 === 0 ? resolve() : reject(new Error(err))));
    });
    await Promise.all([child('a'), child('b')]);
    const md = text(p);
    assert.strictEqual(sectionsIn(md), 1);
    const note = rows(md).find((l) => l.includes(TIME_NOTE)) ?? '';
    assert.ok(note.endsWith(`Updated ${sectionStamp(status(p).updatedAt)}.`), note);
    assert.deepStrictEqual(P.validate(status(p)), []);
    assert.deepStrictEqual(fs.readdirSync(p.dir).sort(), ['csv.md', 'status.json'], 'no lock and no temp file left');
});

test('time section: resume prints it in the header', () =>
{
    const p = started();
    const r = verb(p, ['resume']);
    assert.ok(r.out.includes('## Time'), r.out);
    assert.ok(r.out.includes(TIME_NOTE));
    assert.ok(r.out.indexOf('## Time') < r.out.indexOf('### Task 1'), 'in the header, before the cards');
    assert.deepStrictEqual(timeWarns(r), []);
});

test('time section: resume on an 80-card plan prints the whole section or names the header', () =>
{
    // 80 cards of about 180 characters, and a table row of about 145 each: the cards alone fit one shell result, the cards and the section do not
    const cards: CardRow[] = Array.from({ length: 80 }, (_, i) => [i + 1, `Card ${i + 1} ${'long title '.repeat(9)}`.trimEnd(), 5]);
    const p = approved(markdown(cards));
    verb(p, ['start', '--task', '1'], '', '2026-11-13T10:06:00Z');
    const r = verb(p, ['resume']);
    if (r.out.includes('## Time'))
    {
        const after = r.out.slice(r.out.indexOf('## Time'));
        assert.ok(after.includes(`${TIME_NOTE} Updated`) && /\n---\n/.test(after), 'the whole section, to its closing ---');
    }
    else assert.ok(r.out.includes('its header is'), 'else the header is named for a Read');
});
