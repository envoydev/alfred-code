// The seats' handoff bus without a memory server (the user's ruling of 2026-10-24: no MCP in the stack). handoff.js is
// an engine copied beside docs.js: a seat stores one note per name through Bash, the next seat lists its run's notes,
// and the orchestrator counts and purges a feature's notes at the close - under the MAIN checkout's
// <data root>/state/handoff/, so a seat in a linked worktree writes where the next seat reads.
import assert from 'node:assert';
import { spawnSync, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const require = createRequire(import.meta.url);

const ENGINE = path.join(import.meta.dirname, '..', 'stack', 'hooks', 'handoff.js');

function project(): string
{
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'handoff-')));
    execFileSync('git', ['init', '-q', root]);
    fs.mkdirSync(path.join(root, '.claude'), { recursive: true });
    fs.writeFileSync(path.join(root, '.claude', 'alfred-code.stamp'), 'source: test\n');
    return root;
}
const run = (cwd: string, args: string[], input = '', env: Record<string, string> = {}) =>
{
    const r = spawnSync(process.execPath, [ENGINE, ...args], { cwd, input, encoding: 'utf8', env: { ...process.env, ALFRED_CODE_DATA_PATH: '', ...env } });
    return { status: r.status, out: r.stdout, err: r.stderr };
};

// The seats pass the note as one single-quoted argument: Claude Code reads a heredoc body as shell text and asks before
// running one that holds '{' and then a quote (2026-11-20); inside single quotes the '{' is never read.
test('put takes the note from --text, ahead of stdin, and refuses an empty or a stray argument', () =>
{
    const root = project();
    try
    {
        const stored = run(root, ['put', 'checkout/v1/designer', '--text', 'retry { "id": 1 } fixed the order spec'], 'stdin loses\n');
        assert.deepStrictEqual([stored.status, stored.out.trim()], [0, 'handoff: stored checkout/v1/designer']);
        const note = run(root, ['list', 'checkout/v1/designer']).out;
        assert.ok(note.includes('retry { "id": 1 } fixed the order spec') && !note.includes('stdin loses'), note);
        const blank = run(root, ['put', 'checkout/v1/designer', '--text', '   ']);
        assert.deepStrictEqual([blank.status, blank.err.trim()], [2, "handoff: no note text - pass it as --text '<the note>'"]);
        const stray = /^handoff: put takes <name> --text '<the note>' and nothing else$/m;
        for (const extra of [['--text'], ['--note', 'x'], ['--text', 'a', 'b']])
        {
            const r = run(root, ['put', 'checkout/v1/designer', ...extra], 'stdin note\n');
            assert.strictEqual(r.status, 2, extra.join(' '));
            assert.match(r.err, stray, extra.join(' '));
        }
    }
    finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('a stored note is listed for its run, the newest per name first', () =>
{
    const root = project();
    try
    {
        assert.strictEqual(run(root, ['put', 'checkout/v1/designer'], 'seams: OrderService.place\n').status, 0);
        assert.strictEqual(run(root, ['put', 'checkout/v1/implementer/t1'], 'landed: the guard\n').status, 0);
        assert.strictEqual(run(root, ['put', 'checkout/v1/implementer/t1'], 'landed: the guard and its test\n').status, 0);
        assert.strictEqual(run(root, ['put', 'checkout/v2/designer'], 'a later contract\n').status, 0);
        const l = run(root, ['list', 'checkout/v1']);
        assert.strictEqual(l.status, 0);
        assert.match(l.out, /^## checkout\/v1\/implementer\/t1 /m);
        assert.ok(l.out.indexOf('implementer/t1') < l.out.indexOf('checkout/v1/designer'), 'newest first');
        assert.ok(l.out.includes('landed: the guard and its test') && !l.out.includes('landed: the guard\n'), 'the newest note per name wins');
        assert.ok(!l.out.includes('a later contract'), 'another contract version is another run');
        assert.ok(fs.existsSync(path.join(root, '.alfred', 'state', 'handoff', 'checkout.jsonl')));
    }
    finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('a note name lists that one note alone, its newest copy', () =>
{
    const root = project();
    try
    {
        run(root, ['put', 'checkout/v1/designer'], 'first pass\n');
        run(root, ['put', 'checkout/v1/implementer/t1'], 'landed\n');
        run(root, ['put', 'checkout/v1/designer'], 'second pass\n');
        const l = run(root, ['list', 'checkout/v1/designer']);
        assert.strictEqual(l.status, 0);
        assert.match(l.out, /^## checkout\/v1\/designer /);
        assert.ok(l.out.includes('second pass') && !l.out.includes('first pass') && !l.out.includes('landed'), l.out);
        assert.strictEqual(run(root, ['list', 'checkout/v1/verifier']).out, 'handoff: none\n');
        assert.strictEqual(run(root, ['list', 'checkout/v1/implementer']).out, 'handoff: none\n', 'a seat name is no prefix of its task notes');
    }
    finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('a run with no note says none; left counts what a feature still holds; purge empties it', () =>
{
    const root = project();
    try
    {
        assert.deepStrictEqual(run(root, ['list', 'checkout/v1']).out, 'handoff: none\n');
        assert.strictEqual(run(root, ['left', 'checkout']).out.split('\n')[0], '0');
        run(root, ['put', 'checkout/v1/designer'], 'a\n');
        run(root, ['put', 'checkout/v1/verifier'], 'b\n');
        run(root, ['put', 'checkout/v1/verifier'], 'c\n');
        run(root, ['put', 'search/v1/designer'], 'd\n');
        const left = run(root, ['left', 'checkout']).out.split('\n');
        assert.deepStrictEqual(left.slice(0, 3), ['2', 'note checkout/v1/designer', 'note checkout/v1/verifier']);
        assert.strictEqual(run(root, ['left']).out.split('\n')[0], '3', 'no feature counts every feature');
        const p = run(root, ['purge', 'checkout']);
        assert.strictEqual(p.status, 0);
        assert.match(p.out, /^handoff: purged 2 notes \(checkout\/v1\/designer, checkout\/v1\/verifier\)/);
        assert.strictEqual(run(root, ['left', 'checkout']).out.split('\n')[0], '0');
        assert.strictEqual(run(root, ['left', 'search']).out.split('\n')[0], '1', 'another feature is left alone');
    }
    finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('a seat in a linked worktree stores under the main checkout', () =>
{
    const root = project();
    const wt = path.join(path.dirname(root), `${path.basename(root)}-wt`);
    try
    {
        execFileSync('git', ['-C', root, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'init']);
        execFileSync('git', ['-C', root, 'worktree', 'add', '-q', wt]);
        assert.strictEqual(run(wt, ['put', 'checkout/v1/implementer/t2'], 'from the worktree\n').status, 0);
        assert.ok(run(root, ['list', 'checkout/v1']).out.includes('from the worktree'));
        assert.ok(!fs.existsSync(path.join(wt, '.alfred', 'state', 'handoff')));
    }
    finally
    {
        spawnSync('git', ['-C', root, 'worktree', 'remove', '--force', wt]);
        fs.rmSync(wt, { recursive: true, force: true });
        fs.rmSync(root, { recursive: true, force: true });
    }
});

test('a bad name, an empty note and an unknown command are refused; a long note is cut', () =>
{
    const root = project();
    try
    {
        for (const name of ['checkout', '../x/v1/designer', 'checkout/v1/de signer', 'a/b/c/d/e'])
        {
            const r = run(root, ['put', name], 'x\n');
            assert.strictEqual(r.status, 2, name);
            assert.match(r.err, /handoff: a note name is <feature>\/<contract_version>\/<seat>\[\/<task>\]/);
        }
        assert.match(run(root, ['put', 'checkout/v1/designer'], '  \n').err, /handoff: no note text - pass it as --text '<the note>'/);
        assert.strictEqual(run(root, ['nope']).status, 2);
        run(root, ['put', 'checkout/v1/designer'], `${'x'.repeat(5000)}\n`);
        const l = run(root, ['list', 'checkout/v1']).out;
        assert.ok(l.includes('[cut at 4000 chars]') && l.length < 4200, String(l.length));
    }
    finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('an unreadable store prints no count and exits 1', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, () =>
{
    const root = project();
    const dir = path.join(root, '.alfred', 'state', 'handoff');
    try
    {
        run(root, ['put', 'checkout/v1/designer'], 'a\n');
        fs.chmodSync(dir, 0o000);
        const r = run(root, ['left', 'checkout']);
        assert.strictEqual(r.status, 1);
        assert.strictEqual(r.out, '');
        assert.match(r.err, /handoff: the store cannot be read or written \(EACCES\)/);
    }
    finally { fs.chmodSync(dir, 0o700); fs.rmSync(root, { recursive: true, force: true }); }
});

test('B-m4a: a failed write says read or written', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, () =>
{
    const root = project();
    const dir = path.join(root, '.alfred', 'state', 'handoff');
    try
    {
        assert.strictEqual(run(root, ['put', 'checkout/v1/designer'], 'a\n').status, 0);
        fs.chmodSync(dir, 0o500);
        // a new feature's file: creating it needs the folder writable, which it is not
        const r = run(root, ['put', 'orders/v1/implementer'], 'b\n');
        assert.strictEqual(r.status, 1);
        assert.strictEqual(r.out, '');
        assert.match(r.err, /^handoff: the store cannot be read or written \(EACCES\)$/m);
    }
    finally { fs.chmodSync(dir, 0o700); fs.rmSync(root, { recursive: true, force: true }); }
});

test('B-m4b: Windows device names and a trailing dot are refused', () =>
{
    const root = project();
    try
    {
        for (const bad of ['con', 'NUL', 'com1', 'LPT9', 'aux.txt', 'prn.md', 'a.'])
        {
            const seat = run(root, ['put', `checkout/v1/${bad}`], 'x\n');
            assert.strictEqual(seat.status, 2, `seat ${bad}`);
            assert.match(seat.err, /a note name is/);
            assert.strictEqual(run(root, ['put', `${bad}/v1/designer`], 'x\n').status, 2, `feature ${bad}`);
            assert.strictEqual(run(root, ['list', `${bad}/v1`]).status, 2, `list ${bad}`);
            assert.strictEqual(run(root, ['purge', bad]).status, 2, `purge ${bad}`);
        }
        for (const good of ['console', 'nullable', 'a.b', 'com', 'lpt10'])
            assert.strictEqual(run(root, ['put', `${good}/v1/designer`], 'x\n').status, 0, good);
        assert.deepStrictEqual(fs.readdirSync(path.join(root, '.alfred', 'state', 'handoff')).sort(),
            ['a.b.jsonl', 'com.jsonl', 'console.jsonl', 'lpt10.jsonl', 'nullable.jsonl']);
    }
    finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('B-m4c: a run list is capped in total', () =>
{
    const { LIST_CAP } = require(ENGINE) as typeof import('../stack/hooks/handoff.js');
    assert.strictEqual(LIST_CAP, 40000);
    const root = project();
    try
    {
        for (let i = 1; i <= 12; i++)
            assert.strictEqual(run(root, ['put', `checkout/v1/s${String(i).padStart(2, '0')}`], `${String(i).padStart(2, '0')}${'x'.repeat(3998)}\n`).status, 0);
        const l = run(root, ['list', 'checkout/v1']);
        assert.strictEqual(l.status, 0);
        const lines = l.out.replace(/\n$/, '').split('\n');
        const last = lines.pop();
        const shown = (l.out.match(/^## checkout\/v1\/s\d\d /gm) || []).length;
        assert.ok(shown >= 1 && shown < 12, `shown ${shown}`);
        assert.strictEqual(last, `[${12 - shown} more notes cut]`);
        assert.ok(lines.join('\n').length <= LIST_CAP, `body ${lines.join('\n').length}`);
        // newest first, so the cut drops the oldest
        assert.match(l.out, /^## checkout\/v1\/s12 /m);
        assert.doesNotMatch(l.out, /^## checkout\/v1\/s01 /m);
        // one note's own name is never cut
        assert.doesNotMatch(run(root, ['list', 'checkout/v1/s01']).out, /more notes cut/);
    }
    finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('fixed root: a relative data key does not move the store', () =>
{
    const root = project();
    try
    {
        run(root, ['put', 'checkout/v1/designer'], 'a\n', { ALFRED_CODE_DATA_PATH: 'var/alfred' });
        assert.ok(fs.existsSync(path.join(root, '.alfred', 'state', 'handoff', 'checkout.jsonl')));
        assert.ok(!fs.existsSync(path.join(root, 'var')), 'nothing lands under the folder the key names');
    }
    finally { fs.rmSync(root, { recursive: true, force: true }); }
});

// The final review of 2026-10-24 (B1): where .claude is git-ignored a worktree seat's checkout holds no hooks copy, so the
// brief names the bus by the main checkout's path, as it names docs.js.
test('every worktree brief names the bus by the main checkout\'s path', () =>
{
    const skills = path.join(import.meta.dirname, '..', 'stack', 'skills');
    const files = fs.readdirSync(skills).map((d) => path.join(skills, d, 'references', 'domain-trio-protocol.md')).filter((f) => fs.existsSync(f));
    assert.ok(files.length >= 5, files.join('\n'));
    for (const f of files) assert.match(fs.readFileSync(f, 'utf8'), /A worktree brief carries its own step zero\.[^\n]*`node <main root>\/\.claude\/hooks\/handoff\.js`/, f);
});
