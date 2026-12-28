// Behavior tests for dev-log-convert's self-check script. The skill tells the model to take the
// script's total over its own sum on a mismatch, so a script that counts a duration from the summary
// text ('Increased the cache TTL to 30m') turns a correct hand sum into a wrong printed total.
// The time of a task line is the bracketed token after the ticket id - nothing else on the line.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const SCRIPT = path.join(import.meta.dirname, '..', 'stack', 'skills', 'dev-log-convert', 'scripts', 'total-time.js');

function run(lines: string[])
{
    const r = spawnSync(process.execPath, [SCRIPT], { input: lines.join('\n') + '\n', encoding: 'utf8' });
    const total = /^Total time: (.*?)\s{2}\((\d+)m/m.exec(r.stdout);
    return { status: r.status, stdout: r.stdout, stderr: r.stderr, total: total && total[1], minutes: total && Number(total[2]) };
}

test('the notes of an estimate: every ticket line is read, and the closing line of the notes adds nothing', () =>
{
    const lines = ['1 ABC-101 (2h 30m) - Added the import service.', '2 ABC-102 (45m) - Documented the import.', 'Times are estimates: without AI assistance, one record per ticket, one day: 27.12.2026'];
    const r = run(lines);
    assert.strictEqual(r.status, 0, r.stderr);
    assert.strictEqual(r.minutes, 195, r.stdout);
});

test('dev-log-convert takes the notes of an estimate without its split ask or its granularity ask, and makes no estimate itself', () =>
{
    const skill = fs.readFileSync(path.join(path.dirname(SCRIPT), '..', 'SKILL.md'), 'utf8').replace(/\s*\n\s*/g, ' ');
    assert.match(skill, /## Notes from an estimate Notes that hold a line `Times are estimates: <variant>, one record per ticket, one day: <date>`/);
    assert.match(skill, /No split is asked for.*The granularity ask is skipped.*Every record stands under that one day/);
    assert.match(skill, /Asked for estimated times: `habits-dev-time` first/);
    assert.doesNotMatch(skill, /or an effort estimate/);
});

test('a duration in the summary text is not the task time', () =>
{
    const r = run([
        '1 ABC-5 (1h) - Increased the cache TTL to 30m.',
        '2 ABC-6 (2h) - Cut the nightly job from 3h to 20m.',
    ]);
    assert.strictEqual(r.status, 0, r.stderr);
    assert.strictEqual(r.total, '3h', r.stdout);
    assert.strictEqual(r.minutes, 180);
});

test('the bracketed token normalizes every accepted spelling', () =>
{
    const r = run([
        '1 ABC-1 (1h 30m) - Fixed the login redirect.',
        '2 ABC-2 (0.25h) - Reviewed the PR.',
        '3 ABC-3 (1,5h) - Paired on the report.',
        '4 Other (45m) - Standup.',
    ]);
    assert.strictEqual(r.status, 0, r.stderr);
    assert.strictEqual(r.minutes, 90 + 15 + 90 + 45, r.stdout);
});

test('a line with no bracketed time counts as zero, even when its summary names one', () =>
{
    const r = run([
        '1 ABC-7 (time not specified) - Moved the retry window to 15m.',
        '2 ABC-8 (2h) - Shipped the export.',
    ]);
    assert.match(r.stdout, /1 without time/);
    assert.strictEqual(r.minutes, 120, r.stdout);
});

test('a bracket that sits in the summary is not the time', () =>
{
    const r = run([
        '1 ABC-9 (1h) - Split the job (was 4h) into two.',
        '2 ABC-10 - Renamed the queue (the old 2h timeout stays).',
    ]);
    assert.strictEqual(r.minutes, 60, r.stdout);
    assert.match(r.stdout, /1 without time/);
});

test('several ticket ids before the bracket still read the bracket', () =>
{
    const r = run(['1 ABC-11, ABC-12 (2h 15m) - Merged the two fixes behind one flag set to 10m.']);
    assert.strictEqual(r.minutes, 135, r.stdout);
});

// Audit 2026-10-11, session 5e550021: a compact `(1h15m)` read as 15m (the unit's lookahead refused a digit,
// so the `h` before `15m` never matched), and the shipped day printed 6h 30m where its lines sum to 7h 30m.
// Every spelling the skill accepts, with and without the space, with a decimal point and a decimal comma.
test('every accepted unit spelling reads in full, compact or spaced', () =>
{
    const cases = [
        ['1h 15m', 75], ['1h15m', 75], ['2h30m', 150], ['1H15M', 75], ['90m', 90], ['15 m', 15], ['2 h', 120],
        ['1.5h', 90], ['1,5h', 90], ['1,5 h', 90], ['0.25h', 15], ['1.25h 15m', 90],
    ];
    for (const [time, minutes] of cases)
    {
        const r = run([`1 ABC-1 (${time}) - Fixed the export.`]);
        assert.strictEqual(r.status, 0, `${time}: ${r.stderr}`);
        assert.strictEqual(r.minutes, minutes, `${time}: ${r.stdout}`);
    }
});

// No language's unit words are hardcoded (the user's task of 2026-10-27): the log prints `h` / `m` in every output
// language, the notes' own unit words are normalised while drafting, so a drafted line still holding one is caught.
test('a unit word other than h / m is unreadable: the drafted line is respelled before the total', () =>
{
    const word = (code: number[]): string => String.fromCodePoint(...code);
    for (const unit of [word([0x433]), word([0x445, 0x432]), 'hrs', 'min'])
    {
        const r = run([`1 ABC-1 (2${unit}) - Fixed the export.`]);
        assert.strictEqual(r.status, 2, `${unit}: ${r.stdout}`);
        assert.match(r.stderr, /every bracketed time reads as h \/ m\.$/m, unit);
    }
});

test('the 5e550021 day sums to its lines, not to a misparse', () =>
{
    const r = run(['1 ABC-1 (3h) - a.', '2 ABC-1 (2h) - b.', '3 ABC-1 (1h) - c.', '4 ABC-1 (1h15m) - d.', '5 ABC-1 (15m) - e.']);
    assert.strictEqual(r.status, 0, r.stderr);
    assert.strictEqual(r.total, '7h 30m', r.stdout);
});

test('a time token the script cannot read in full exits 2, names the line and prints no total', () =>
{
    for (const time of ['30 min', '2-3h', '1h15', '1.5 hours'])
    {
        const r = run(['1 ABC-1 (2h) - a.', `2 ABC-2 (${time}) - b.`]);
        assert.strictEqual(r.status, 2, `${time}: ${r.stdout}`);
        assert.strictEqual(r.total, null, `${time}: a total printed beside an unreadable token - ${r.stdout}`);
        assert.match(r.stdout, /UNREADABLE/, time);
        assert.match(r.stderr, /line 2/, time);
    }
});

test('a token with no digit is still time not specified, never unreadable', () =>
{
    const r = run(['1 ABC-1 (time not specified) - a.', '2 ABC-2 (TBD) - b.', '3 ABC-3 (2h) - c.']);
    assert.strictEqual(r.status, 0, r.stderr);
    assert.strictEqual(r.minutes, 120, r.stdout);
    assert.match(r.stdout, /2 without time/);
});

test('the skill body routes an UNREADABLE run and pastes the last run\'s total', () =>
{
    const body = fs.readFileSync(path.join(import.meta.dirname, '..', 'stack', 'skills', 'dev-log-convert', 'SKILL.md'), 'utf8');
    assert.match(body, /Exit 2 with `UNREADABLE`/);
    assert.match(body, /copied from the `Total time:` line of that last run/);
    assert.doesNotMatch(body, /On a mismatch, take the script's total/, 'the carried-figure route is gone');
});

test('no input exits 1 with the usage line', () =>
{
    const r = run([]);
    assert.strictEqual(r.status, 1);
    assert.match(r.stderr, /no input/);
});

// V86-1 (audit 2026-12-04): the command runs only as the entry, so a require of the script reads no stdin and exits nowhere.
test('a require of the entry runs no command: no stdin read, no exit', () =>
{
    const r = spawnSync(process.execPath, ['-e', `require(${JSON.stringify(SCRIPT)}); console.log('loaded');`], { input: '', encoding: 'utf8' });
    assert.strictEqual(r.status, 0, r.stderr);
    assert.strictEqual(r.stdout, 'loaded\n');
});
