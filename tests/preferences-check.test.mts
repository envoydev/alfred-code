// The preferences engine (stack/skills/capture-preferences/scripts/preferences.js), `check`: parseDoc, the regex measure over the changed files or the tree, and the by-hand line.

import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as preferences from '../stack/skills/capture-preferences/scripts/preferences-command.mts';
import { isolateHookSuite } from '../scripts/hook-test-env.mts';
import { C3, doc, project, run, seeded } from './preferences-fixture.mts';

isolateHookSuite();

test('parseDoc reads the spec\'s C3 example into its fields', () =>
{
    const { parseDoc } = preferences;
    const [entry, ...rest] = parseDoc(doc('Code preferences', C3));
    assert.deepStrictEqual(rest, []);
    assert.deepStrictEqual(entry, {
        id: 'C3',
        title: 'No static classes',
        rule: 'model behaviour as instances behind an interface; a static class only where the language requires one.',
        scope: ['src/**/*.cs'],
        why: 'testable and replaceable without touching callers.',
        except: ['extension-method holders', 'source-generator output.'],
        check: { regex: '\\bstatic class\\b', include: ['src/**/*.cs'], exclude: ['**/*Extensions.cs'] },
    });
});

test('parseDoc: an entry with no Check: carries check null, and several include globs are read', () =>
{
    const { parseDoc } = preferences;
    const [a, b] = parseDoc(doc('Code preferences',
        '## C1 - Wrap external packages\n<!-- id: c1 -->\n- Rule: call a package only through our own adapter.\n- Scope: src/**',
        '## C2 - No console\n<!-- id: c2 -->\n- Rule: log through the logger.\n- Check: regex `console\\.log\\(` in `src/**/*.ts`, `lib/**/*.ts`'));
    assert.ok(a !== undefined && b !== undefined);
    assert.strictEqual(a.check, null);
    assert.deepStrictEqual(a.except, []);
    assert.deepStrictEqual(b.check, { regex: 'console\\.log\\(', include: ['src/**/*.ts', 'lib/**/*.ts'], exclude: [] });
});

test('runCheck matches line by line and honours the exclude glob', () =>
{
    const { parseDoc, runCheck } = preferences;
    const p = project({ files: { 'src/a.cs': 'namespace A;\npublic static class A {}\n', 'src/AExtensions.cs': 'public static class AExtensions {}\n' } });
    try
    {
        const hits = runCheck(parseDoc(doc('Code preferences', C3)), ['src/a.cs', 'src/AExtensions.cs'].map((f) => ({ rel: f, abs: path.join(p.dir, f) })));
        assert.deepStrictEqual(hits, [{ id: 'C3', file: 'src/a.cs', line: 2, text: 'public static class A {}' }]);
    }
    finally { p.rm(); }
});

test('check --all finds static class in src/a.cs and not in src/AExtensions.cs', () =>
{
    const p = project({
        files: { 'src/a.cs': 'namespace A;\npublic static class A {}\n', 'src/AExtensions.cs': 'public static class AExtensions {}\n', 'docs/x.cs': 'static class D {}\n', '.gitignore': 'src/gen/\n', 'src/gen/G.cs': 'static class G {}\n' },
        prefs: { 'PERSONAL-CODE': doc('Code preferences', C3) },
    });
    try
    {
        const r = run(p.dir, 'check', '--all');
        assert.strictEqual(r.code, 0);
        assert.deepStrictEqual(r.lines, ['violation: C3 src/a.cs:2 public static class A {}', 'checked: 1 entries, 1 violations']);
    }
    finally { p.rm(); }
});

test('check --diff reads only changed and untracked files', () =>
{
    const p = project({
        files: { 'src/old.cs': 'static class Old {}\n', 'src/b.cs': 'class B {}\n' },
        prefs: { 'PERSONAL-CODE': doc('Code preferences', C3) },
    });
    try
    {
        p.put('src/b.cs', 'class B {}\nstatic class B2 {}\n');
        p.put('src/new.cs', 'static class N {}\n');
        const r = run(p.dir, 'check', '--diff');
        assert.strictEqual(r.code, 0);
        assert.deepStrictEqual(r.lines, ['violation: C3 src/b.cs:2 static class B2 {}', 'violation: C3 src/new.cs:1 static class N {}', 'checked: 1 entries, 2 violations']);
        assert.deepStrictEqual(run(p.dir, 'check').lines, r.lines, '--diff is the default');
    }
    finally { p.rm(); }
});

test('check --area runs one doc, and a long line is cut at 160 chars', () =>
{
    const long = `static class L {} // ${'y'.repeat(300)}`;
    const p = project({
        files: { 'src/a.cs': `${long}\n` },
        prefs: { 'PERSONAL-CODE': doc('Code preferences', C3), GIT: doc('Git preferences', '## G1 - No WIP\n<!-- id: g1 -->\n- Rule: no WIP commits.\n- Check: regex `class` in `src/**/*.cs`') },
    });
    try
    {
        assert.deepStrictEqual(run(p.dir, 'check', '--all', '--area', 'code').lines, [`violation: C3 src/a.cs:1 ${long.slice(0, 160)}`, 'checked: 1 entries, 1 violations']);
        assert.deepStrictEqual(run(p.dir, 'check', '--all', '--area', 'git').lines, [`violation: G1 src/a.cs:1 ${long.slice(0, 160)}`, 'checked: 1 entries, 1 violations']);
    }
    finally { p.rm(); }
});

test('an uncompilable regex is skipped with one skipped: line and exit 0', () =>
{
    const p = project({
        files: { 'src/a.cs': 'static class A {}\n' },
        prefs: { 'PERSONAL-CODE': doc('Code preferences', C3, '## C4 - Broken\n<!-- id: c4 -->\n- Rule: x.\n- Check: regex `static (class` in `src/**/*.cs`') },
    });
    try
    {
        const r = run(p.dir, 'check', '--all');
        assert.strictEqual(r.code, 0, 'a verifier judges; the script measures');
        assert.deepStrictEqual(r.lines.filter((l) => l.startsWith('skipped:')).length, 1);
        assert.match(r.out, /^skipped: C4 - the Check: regex does not compile/m);
        assert.match(r.out, /^violation: C3 src\/a\.cs:1 /m, 'the other entry still runs');
        assert.match(r.out, /^checked: 1 entries, 1 violations$/m);
    }
    finally { p.rm(); }
});

// Final review C4 (plan Review Focus 5): a violation cites its entry by id, so an entry with none, or one whose id another
// entry also holds, has nothing a verifier could cite - skipped with one line, never run under its heading.
test('an entry with no id, or an id two entries share, is skipped with one skipped: line and exit 0', () =>
{
    const bad = (heading: string, id: string) => `## ${heading}\n<!-- id: ${id} -->\n- Rule: x.\n- Check: regex \`static class\` in \`src/**/*.cs\``;
    const p = project({
        files: { 'src/a.cs': 'static class A {}\n' },
        prefs: { 'PERSONAL-CODE': doc('Code preferences', C3, bad('No id here', 'x'), bad('C5 - First', 'c5'), bad('C5 - Second', 'c5')) },
    });
    try
    {
        const r = run(p.dir, 'check', '--all');
        assert.strictEqual(r.code, 0);
        assert.deepStrictEqual(r.lines.filter((l) => l.startsWith('skipped:')), [
            'skipped: No id here - the heading names no entry id (`## C1 - <title>`, A1 or G1 by doc), so nothing is run',
            'skipped: C5 - more than one entry holds this id, so nothing is run for any of them',
        ], r.out);
        assert.match(r.out, /^violation: C3 src\/a\.cs:1 /m, 'the other entry still runs');
        assert.match(r.out, /^checked: 1 entries, 1 violations$/m);
    }
    finally { p.rm(); }
});

// The by-hand line (app-seams-first, D3): an entry with no Check: is named after the summary, so a reader judges it
// against the change instead of reading the summary as a pass.
const noCheck = (id: string, title = `Entry ${id}`) => `## ${id.toUpperCase()} - ${title}\n<!-- id: ${id} -->\n- Rule: x.`;
const BY_HAND = 'by hand: ';

test('by hand lists the entries with no Check: after the summary', () =>
{
    const p = project({ files: { 'src/a.cs': 'static class A {}\n' }, prefs: { 'PERSONAL-CODE': doc('Code preferences', noCheck('c2'), C3, noCheck('c4')) } });
    try
    {
        assert.deepStrictEqual(run(p.dir, 'check', '--all', '--area', 'code').lines, [
            'violation: C3 src/a.cs:1 static class A {}',
            'checked: 1 entries, 1 violations',
            'by hand: 2 entries carry no Check: - judge each against the change: C2, C4',
        ]);
    }
    finally { p.rm(); }
});

test('no by hand line when every entry has a Check:', () =>
{
    const p = project({ files: { 'src/a.cs': 'static class A {}\n' }, prefs: { 'PERSONAL-CODE': doc('Code preferences', C3) } });
    try { assert.ok(!run(p.dir, 'check', '--all', '--area', 'code').lines.some((l) => l.startsWith(BY_HAND))); }
    finally { p.rm(); }
});

test('no cap on the ids a by hand line names', () =>
{
    for (const n of [1, 25])
    {
        const ids = Array.from({ length: n }, (_, i) => `c${i + 10}`);
        const p = project({ prefs: { 'PERSONAL-CODE': doc('Code preferences', ...ids.map((id) => noCheck(id))) } });
        try
        {
            const line = run(p.dir, 'check', '--all', '--area', 'code').lines.find((l) => l.startsWith(BY_HAND));
            assert.strictEqual(line, `by hand: ${n} entries carry no Check: - judge each against the change: ${ids.map((i) => i.toUpperCase()).join(', ')}`);
            assert.doesNotMatch(line, /more/);
        }
        finally { p.rm(); }
    }
});

test('an entry with no Check: and no id, or a shared id, gets a skipped line and is not in by hand', () =>
{
    const p = project({ prefs: { 'PERSONAL-CODE': doc('Code preferences', '## No id here\n- Rule: x.', noCheck('c5', 'First'), noCheck('c5', 'Second')) } });
    try
    {
        const r = run(p.dir, 'check', '--all', '--area', 'code');
        assert.deepStrictEqual(r.lines.filter((l) => l.startsWith('skipped:')), [
            'skipped: No id here - the heading names no entry id (`## C1 - <title>`, A1 or G1 by doc), so nothing is run',
            'skipped: C5 - more than one entry holds this id, so nothing is run for any of them',
        ], r.out);
        assert.ok(!r.lines.some((l) => l.startsWith(BY_HAND)), r.out);
    }
    finally { p.rm(); }
});

test('shared id across kinds: one skipped line, no by hand line', () =>
{
    const withCheck = C3.replace('## C3 - No static classes', '## C5 - With a check').replace('<!-- id: c3 -->', '<!-- id: c5 -->');
    const p = project({ prefs: { 'PERSONAL-CODE': doc('Code preferences', withCheck, noCheck('c5', 'Without')) } });
    try
    {
        const r = run(p.dir, 'check', '--all', '--area', 'code');
        assert.deepStrictEqual(r.lines.filter((l) => l.startsWith('skipped:')), ['skipped: C5 - more than one entry holds this id, so nothing is run for any of them'], r.out);
        assert.ok(!r.lines.some((l) => l.startsWith(BY_HAND)), r.out);
        assert.match(r.out, /^checked: 0 entries, 0 violations$/m);
    }
    finally { p.rm(); }
});

test('note after by hand outside git', () =>
{
    const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'preferences-nogit-')));
    try
    {
        fs.mkdirSync(path.join(dir, '.alfred/docs/preferences'), { recursive: true });
        fs.writeFileSync(path.join(dir, '.alfred/docs/preferences/PERSONAL-CODE-PREFERENCES.md'), doc('Code preferences', noCheck('c2')));
        assert.deepStrictEqual(run(dir, 'check', '--diff', '--area', 'code').lines, [
            'checked: 0 entries, 0 violations',
            'by hand: 1 entries carry no Check: - judge each against the change: C2',
            'note: not a git repo - use --all',
        ]);
    }
    finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('git area lists G1-G5 by hand', () =>
{
    const p = project({ prefs: { GIT: seeded() } });
    try
    {
        assert.ok(run(p.dir, 'check', '--all', '--area', 'git').lines.includes('by hand: 5 entries carry no Check: - judge each against the change: G1, G2, G3, G4, G5'));
    }
    finally { p.rm(); }
});

test('an Example: line changes nothing', () =>
{
    const withExample = C3.replace(/(- Rule: [^\n]*\n)/, '$1- Example: use IDateTimeService, not new DateTime\n');
    const p = project({ files: { 'src/a.cs': 'static class A {}\n' }, prefs: { 'PERSONAL-CODE': doc('Code preferences', withExample) } });
    try
    {
        const lint = run(p.dir, 'lint');
        assert.strictEqual(lint.code, 0, lint.out);
        assert.doesNotMatch(lint.out, /C3/);
        assert.ok(run(p.dir, 'check', '--all').lines.includes('violation: C3 src/a.cs:1 static class A {}'));
    }
    finally { p.rm(); }
});

test('check with no preferences captured says so and exits 0', () =>
{
    const p = project();
    try { assert.deepStrictEqual(run(p.dir, 'check', '--all').lines, ['checked: 0 entries, 0 violations']); }
    finally { p.rm(); }
});
