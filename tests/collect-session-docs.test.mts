// collect-session-docs.test.mts - the docs a session wrote: the size caps, the denied files, the .secrets marker, symlinks and
// the temp files.
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { makeSession } from './collect-fixture.mts';
import { docsLog, grepBundle, link, projectRel, row, run, skipped } from './collect-session-fixture.mts';

// Task 6 - docs, temp files and the privacy rules.
const MB = 1048576;

test('docs the session wrote are copied, capped at 1 MB a file and 20 MB in all', (t) =>
{
    const fx = makeSession({}); t.after(fx.cleanup);
    fx.write(path.join(fx.docsRoot, 'work', 'plans', 'p.md'), '# plan');
    const sized = { 'a-under.md': MB - 1, 'b-at.md': MB, 'c-over.md': MB + 1 };
    for (const [name, size] of Object.entries(sized)) fx.write(path.join(fx.docsRoot, 'work', name), 'x'.repeat(size));
    fx.write(path.join(fx.docsRoot, 'work', 'logged.md'), 'logged');
    fx.write(path.join(fx.project, 'src', 'app.js'), 'code');
    docsLog(fx, { files: [...Object.keys(sized).map((n) => projectRel(fx, path.join(fx.docsRoot, 'work', n))), 'src/app.js'], refs: ['work/a-under'] });
    docsLog(fx, { event: 'stamped-plan', target: projectRel(fx, path.join(fx.docsRoot, 'work', 'logged.md')) });
    const rc = run(fx);
    for (const f of ['docs/work/plans/p.md', 'docs/work/a-under.md', 'docs/work/b-at.md', 'docs/work/logged.md'])
        assert.ok(fs.existsSync(path.join(fx.out, f)), f);
    assert.ok(!fs.existsSync(path.join(fx.out, 'docs', 'work', 'c-over.md')));
    assert.ok(!grepBundle(fx.out, 'app.js') || !fs.existsSync(path.join(fx.out, 'docs', 'src')), 'no path outside the docs root');
    assert.strictEqual(row(rc, 'docs').status, 'copied');
    assert.strictEqual(row(rc, 'docs').matched, 'docs');
    assert.deepStrictEqual(skipped(rc, 'docs').map((s) => [s.status, s.file]), [['capped', 'docs/work/c-over.md']]);
    assert.match(String(skipped(rc, 'docs')[0]?.why), /1 MB a file/);

    const fx2 = makeSession({}); t.after(fx2.cleanup);
    const names = Array.from({ length: 21 }, (_, i) => `big-${String(i).padStart(2, '0')}.md`);
    for (const n of names) fx2.write(path.join(fx2.docsRoot, 'work', n), 'y'.repeat(MB));
    docsLog(fx2, { files: names.map((n) => projectRel(fx2, path.join(fx2.docsRoot, 'work', n))) });
    const rc2 = run(fx2);
    assert.strictEqual(row(rc2, 'docs').files, 20);
    assert.strictEqual(row(rc2, 'docs').bytes, 20 * MB);
    assert.ok(fs.existsSync(path.join(fx2.out, 'docs', 'work', 'big-19.md')));
    assert.ok(!fs.existsSync(path.join(fx2.out, 'docs', 'work', 'big-20.md')));
    assert.deepStrictEqual(skipped(rc2, 'docs').map((s) => [s.status, s.file]), [['capped', 'docs/work/big-20.md']]);
    assert.match(String(skipped(rc2, 'docs')[0]?.why), /20 MB in all/);
});

test('a credentials file, a secret-binding doc and a credential-shaped doc are denied, never copied', (t) =>
{
    const fx = makeSession({}); t.after(fx.cleanup);
    // Built from parts, so no credential-shaped literal sits in this file.
    const shaped = 'gh' + 'p_' + 'A1b2'.repeat(9);
    const pem = '-----BEGIN ' + 'RSA PRIVATE KEY-----';
    const docs = {
        'credentials.local.env': 'A=b\n',
        'notes.md': '# notes\nAPI_TOKEN=abcd1234\n',
        't.md': `the token ${shaped} leaked\n`,
        'k.md': `${pem}\nMIIE\n`,
        'pw.md': 'db:\n  password: hunter2\n',
        'ok.md': 'key: value\n"apiKey": "ALFRED_CODE_X"\nPASSWORD=\n"next": "line"\nMY_KEY=abc\n',
    };
    for (const [name, text] of Object.entries(docs)) fx.write(path.join(fx.docsRoot, name), text);
    docsLog(fx, { files: Object.keys(docs).map((n) => projectRel(fx, path.join(fx.docsRoot, n))) });
    const rc = run(fx);
    assert.ok(fs.existsSync(path.join(fx.out, 'docs', 'ok.md')));
    for (const name of ['credentials.local.env', 'notes.md', 't.md', 'k.md', 'pw.md']) assert.ok(!fs.existsSync(path.join(fx.out, 'docs', name)), name);
    assert.deepStrictEqual(skipped(rc, 'docs').map((s) => [s.status, s.file, s.why]), [
        ['denied', 'docs/credentials.local.env', 'never copied: *.env'],
        ['denied', 'docs/k.md', 'private key'],
        ['denied', 'docs/notes.md', 'secret key API_TOKEN'],
        ['denied', 'docs/pw.md', 'secret key password'],
        ['denied', 'docs/t.md', 'credential shape'],
    ]);
    for (const value of ['abcd1234', shaped, 'MIIE', 'hunter2']) assert.ok(!grepBundle(fx.out, value), 'no value in the bundle');
});

test('the .secrets marker reaches no bundle file in either mode', (t) =>
{
    const fx = makeSession({ stores: true }); t.after(fx.cleanup);
    fx.write(path.join(fx.dataRoot, '.secrets'), 'K=marker-q7\n');
    fx.write(path.join(fx.dataRoot, 'state', 'sessions', 'scoring', fx.sid, '.secrets'), 'K=marker-q7\n');
    for (const mode of ['copy', 'withhold'])
    {
        const out = path.join(fx.root, `out-${mode}`);
        const rc = run(fx, ['--out', out, '--text', mode]);
        assert.ok(!grepBundle(out, 'marker-q7'), mode);
        if (mode === 'copy')
        {
            assert.ok(fs.existsSync(path.join(out, 'data', 'state', 'sessions', 'scoring', fx.sid, 'draft.md')));
            assert.deepStrictEqual(skipped(rc, 'scoring').map((s) => [s.status, s.file, s.why]),
                [['denied', `data/state/sessions/scoring/${fx.sid}/.secrets`, 'never copied: .secrets']]);
        }
    }
});

test('a symlink is never followed', (t) =>
{
    const fx = makeSession({ stores: true }); t.after(fx.cleanup);
    const outside = fx.write('outside/secret.txt', 'outside-q8');
    const autoRun = path.join(fx.dataRoot, 'state', 'sessions', `AUTO-RUN-${fx.sid}`);
    fs.rmSync(autoRun);
    if (!link(t, outside, autoRun, false)) return;
    link(t, path.dirname(outside), path.join(fx.dataRoot, 'state', 'sessions', 'scoring', fx.sid, 'linked'), true);
    // A docs path whose parent folder is a link resolves outside the docs root.
    fx.write('elsewhere/x.md', 'elsewhere-q9');
    fs.mkdirSync(path.join(fx.docsRoot, 'work'), { recursive: true });
    link(t, path.join(fx.root, 'elsewhere'), path.join(fx.docsRoot, 'work', 'linked'), true);
    docsLog(fx, { files: [projectRel(fx, path.join(fx.docsRoot, 'work', 'linked', 'x.md'))] });
    const rc = run(fx);
    assert.strictEqual(row(rc, 'sessions:AUTO-RUN-').status, 'denied');
    assert.deepStrictEqual(skipped(rc, 'sessions:AUTO-RUN-').map((s) => [s.status, s.file, s.why]),
        [['denied', `data/state/sessions/AUTO-RUN-${fx.sid}`, 'symlink']]);
    assert.deepStrictEqual(skipped(rc, 'scoring').map((s) => [s.status, s.file, s.why]),
        [['denied', `data/state/sessions/scoring/${fx.sid}/linked`, 'symlink']]);
    assert.deepStrictEqual(skipped(rc, 'docs').map((s) => [s.status, s.file, s.why]),
        [['denied', 'docs/work/linked/x.md', 'outside its root']]);
    assert.ok(!grepBundle(fx.out, 'outside-q8'));
    assert.ok(!grepBundle(fx.out, 'elsewhere-q9'));
});

test('temp files naming the session or its transcript key are taken; none -> no temp file', (t) =>
{
    const fx = makeSession({}); t.after(fx.cleanup);
    const tmpA = path.join(fx.root, 'tmpA');
    const key = fx.transcript.replace(/[^a-zA-Z0-9]/g, '_').slice(-80);
    fx.write(path.join(tmpA, `alfred-bg-note-${fx.sid}-main`), 'note');
    fx.write(path.join(fx.tmp, `guard-fresh-compact-${key}.hold`), 'hold');
    fx.write(path.join(fx.tmp, `guard-read-${fx.sid}`), 'API_TOKEN=abcd1234\n');
    fx.write(path.join(fx.tmp, 'docs-session-x'), fx.sid);
    fx.write(path.join(fx.tmp, `alfred-v8-a-${fx.sid}.bin`), 'bin');
    fx.write(path.join(fx.tmp, 'guard-stop-contract.log'), `${fx.sid}\n`);
    fx.write(path.join(fx.tmp, `alfred-bg-note-${fx.otherSid}-main`), 'other');
    fx.write(path.join(fx.tmp, `unrelated-${fx.sid}`), 'unrelated');
    const rc = run(fx, ['--tmp', tmpA, '--tmp', fx.tmp]);
    const tmpRow = row(rc, 'tmp');
    assert.strictEqual(tmpRow.status, 'copied');
    assert.strictEqual(tmpRow.matched, 'tmp');
    assert.deepStrictEqual(fs.readdirSync(path.join(fx.out, 'tmp')).sort(), [`alfred-bg-note-${fx.sid}-main`, `guard-fresh-compact-${key}.hold`].sort());
    assert.deepStrictEqual(skipped(rc, 'tmp').map((s) => [s.status, s.file, s.why]), [['denied', `tmp/guard-read-${fx.sid}`, 'secret key API_TOKEN']]);

    const fx2 = makeSession({}); t.after(fx2.cleanup);
    const empty = path.join(fx2.root, 'empty');
    fs.mkdirSync(empty);
    const rc2 = run(fx2, ['--tmp', empty, '--tmp', fx2.tmp]);
    assert.strictEqual(row(rc2, 'tmp').status, 'absent');
    assert.match(String(row(rc2, 'tmp').why), /^no temp file/);
    for (const part of [empty, fx2.tmp, '--tmp']) assert.ok(row(rc2, 'tmp').why?.includes(part), part);
});
