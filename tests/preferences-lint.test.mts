// The preferences engine, `lint`, `next` and `reach`: ids, caps, Scope: and Check: notes.

import test from 'node:test';
import assert from 'node:assert';
import * as preferences from '../stack/skills/capture-preferences/scripts/preferences-command.mts';
import * as preferencesHook from '../stack/hooks/preferences-session-command.mts';
import { isolateHookSuite } from '../scripts/hook-test-env.mts';
import { CAP, C3, doc, git, project, run, sized } from './preferences-fixture.mts';

isolateHookSuite();

test('lint names a missing id, a duplicate id and the bad regex, exit 1', () =>
{
    const p = project({
        prefs: {
            'PERSONAL-CODE': doc('Code preferences', C3,
                '## C5 - No id line\n- Rule: x.',
                '## C3 - Same id again\n<!-- id: c3 -->\n- Rule: y.',
                '## C6 - Bad regex\n<!-- id: c6 -->\n- Rule: z.\n- Check: regex `a(b` in `src/**`',
                '## A1 - Wrong doc\n<!-- id: a1 -->\n- Rule: an architecture id in the code doc.'),
        },
    });
    try
    {
        const r = run(p.dir, 'lint');
        assert.strictEqual(r.code, 1);
        const problems = r.lines.filter((l) => l.startsWith('PROBLEM '));
        assert.strictEqual(problems.length, 4, r.out);
        assert.match(r.out, /PROBLEM \S*CODE-PREFERENCES\.md: C5 has no <!-- id: --> line/);
        assert.match(r.out, /PROBLEM \S*CODE-PREFERENCES\.md: C3 is used twice/);
        assert.match(r.out, /PROBLEM \S*CODE-PREFERENCES\.md: C6 Check: regex does not compile/);
        assert.match(r.out, /PROBLEM \S*CODE-PREFERENCES\.md: A1 is not a C<n> id - this doc's entries are C1, C2, \.\.\./);
        assert.match(r.out, /^lint: 4 problems$/m);
    }
    finally { p.rm(); }
});

test('lint passes a clean doc with exit 0', () =>
{
    const p = project({ prefs: { 'PERSONAL-CODE': doc('Code preferences', C3) } });
    try
    {
        const r = run(p.dir, 'lint');
        assert.strictEqual(r.code, 0, r.out);
        assert.deepStrictEqual(r.lines, ['lint: 0 problems']);
    }
    finally { p.rm(); }
});

test('lint flags an entry that reuses a Retired: id and a retired id of another area', () =>
{
    const text = doc('Code preferences', C3, '## C1 - Back again\n<!-- id: c1 -->\n- Rule: x.').replace('Updated: 2026-10-20\n', 'Updated: 2026-10-20\nRetired: C1, A2\n');
    const p = project({ prefs: { 'PERSONAL-CODE': text } });
    try
    {
        const r = run(p.dir, 'lint');
        assert.strictEqual(r.code, 1);
        assert.match(r.out, /PROBLEM \S*CODE-PREFERENCES\.md: C1 is retired - an id is never reused, take the next one/);
        assert.match(r.out, /PROBLEM \S*CODE-PREFERENCES\.md: Retired: A2 is not a C<n> id/);
        assert.match(r.out, /^lint: 2 problems$/m);
    }
    finally { p.rm(); }
});

test('next prints one past the highest id used or retired, C1 for an absent doc', () =>
{
    const text = doc('Code preferences', C3).replace('Updated: 2026-10-20\n', 'Updated: 2026-10-20\nRetired: C4, C7\n');
    const p = project({ prefs: { 'PERSONAL-CODE': text, GIT: doc('Git preferences', '## G2 - Branches\n<!-- id: g2 -->\n- Rule: feature/<ticket>.') } });
    try
    {
        assert.deepStrictEqual(run(p.dir, 'next', '--area', 'code').lines, ['Next: C8']);
        assert.deepStrictEqual(run(p.dir, 'next', '--area', 'git').lines, ['Next: G3']);
        assert.deepStrictEqual(run(p.dir, 'next', '--area', 'architecture').lines, ['Next: A1']);
        const bad = run(p.dir, 'next');
        assert.strictEqual(bad.code, 2);
        assert.match(bad.err, /next needs --area personal\|code\|architecture\|git/);
    }
    finally { p.rm(); }
});

// over - so past 5,000 lint only notes that the hold now hands them over in parts.
for (const [n, over] of [[CAP + 1, true], [CAP, false], [CAP - 1, false]] satisfies [number, boolean][])
{
    test(`lint ${over ? 'notes' : 'passes quietly'} the docs at ${n} chars (one hold's room is ${CAP}), never a problem`, () =>
    {
        const text = sized(n);
        assert.strictEqual(text.length, n);
        const p = project({ prefs: { 'PERSONAL-CODE': text } });
        try
        {
            const r = run(p.dir, 'lint');
            assert.strictEqual(r.code, 0, r.out);
            assert.doesNotMatch(r.out, /PROBLEM/);
            if (over) assert.match(r.out, new RegExp(`^note: \\S*preferences/: the personal code and architecture docs are ${n} chars, past ${CAP} - the first edit's hold hands them over in parts`, 'm'));
            else assert.deepStrictEqual(r.lines, ['lint: 0 problems']);
        }
        finally { p.rm(); }
    });
}

// A Scope: glob decides which edits the hook hands an entry over for, so one that reaches no file hides the entry (the
// side note on the user's ruling of 2026-10-22; the user's answer 'Flag dead patterns').
test('lint notes each Scope: glob that reaches no file - never a live one, a plain area or a live folder', () =>
{
    const entry = (id: string, scope: string) => `## ${id} - Rule ${id}\n<!-- id: ${id.toLowerCase()} -->\n- Rule: rule ${id}.\n- Scope: ${scope}`;
    const p = project({
        files: { 'src/app.ts': 'x\n', 'api/Orders/Order.cs': 'x\n' },
        prefs: {
            'PERSONAL-CODE': doc('Code preferences', entry('C1', 'api/**/*.cs'), entry('C2', '`*.ts`, `*.tsx`'), entry('C3', 'every language'), entry('C4', 'apii/**/*.cs'), entry('C5', 'api/')),
            ARCHITECTURE: doc('Architecture preferences', entry('A1', 'web/')),
        },
    });
    try
    {
        const r = run(p.dir, 'lint');
        assert.strictEqual(r.code, 0, r.out);
        const notes = r.lines.filter((l) => l.startsWith('note: '));
        assert.deepStrictEqual(notes.map((l) => (/ (\w\d+) Scope: `([^`]+)` reaches no file in the project - the first-edit hold hands \1 over for no edit/.exec(l) || []).slice(1).join(' ')),
            ['C2 *.tsx', 'C4 apii/**/*.cs', 'A1 web/'], r.out);
    }
    finally { p.rm(); }
});

// A Scope: that reaches the wrong existing folder hides its entry from the edits meant (the user's ruling of 2026-10-22,
// 'fix both'): no script can know the folder meant, so reach shows what each pattern takes, and lint names the one
// mismatch a script can see - a Check: that measures files its Scope: never hands the entry over for.
test('reach shows what each Scope: takes - a count, the file types, a few paths; one id alone with --id', () =>
{
    const entry = (id: string, scope: string) => `## ${id} - Rule ${id}\n<!-- id: ${id.toLowerCase()} -->\n- Rule: rule ${id}.\n- Scope: ${scope}`;
    const p = project({
        files: { 'src/app.ts': 'x\n', 'src/b.ts': 'x\n', 'api/Orders/Order.cs': 'x\n', 'api/Users/User.cs': 'x\n', 'api/x.cs': 'x\n', 'api/y.cs': 'x\n' },
        prefs: {
            'PERSONAL-CODE': doc('Code preferences', entry('C1', 'api/**/*.cs'), entry('C2', 'every language'), entry('C3', 'web/')),
            ARCHITECTURE: doc('Architecture preferences', entry('A1', 'src/')),
        },
    });
    try
    {
        const r = run(p.dir, 'reach');
        assert.strictEqual(r.code, 0, r.out + r.err);
        assert.deepStrictEqual(r.lines, [
            'reach: C1 Scope: api/**/*.cs -> 4 files (.cs 4): api/Orders/Order.cs, api/Users/User.cs, api/x.cs, and 1 more',
            'reach: C2 Scope: every language -> every edit (a plain area)',
            'reach: C3 Scope: web/ -> no file yet - no edit is handed C3 until one exists',
            'reach: A1 Scope: src/ -> 2 files (.ts 2): src/app.ts, src/b.ts',
        ], r.out);
        const one = run(p.dir, 'reach', '--id', 'c1');
        assert.deepStrictEqual(one.lines, [r.lines[0]], 'one id alone, in any case');
        const none = run(p.dir, 'reach', '--id', 'C9');
        assert.strictEqual(none.code, 1);
        assert.match(none.out + none.err, /C9 is no code or architecture entry/);
    }
    finally { p.rm(); }
});

test('lint notes a Check: that measures files its Scope: does not reach - never a plain area, a matching pair or excluded files', () =>
{
    const entry = (id: string, scope: string, check: string) => `## ${id} - Rule ${id}\n<!-- id: ${id.toLowerCase()} -->\n- Rule: rule ${id}.\n- Scope: ${scope}\n- Check: ${check}`;
    const p = project({
        files: { 'src/a.cs': 'class A {}\n', 'api/Orders/Order.cs': 'x\n', 'api/Gen/OrderExtensions.cs': 'x\n', 'web/app.ts': 'x\n' },
        prefs: {
            'PERSONAL-CODE': doc('Code preferences', C3,
                entry('C4', 'api/**/*.cs', 'regex `static` in `**/*.cs`'),
                entry('C5', 'every language', 'regex `static` in `**/*.cs`'),
                entry('C6', 'api/', 'regex `static` in `api/**/*.cs`, excluding `**/*Extensions.cs`'),
                entry('C7', '`api/**/*.cs`', 'regex `static` in `**/*.cs` excluding `src/**`')),
            ARCHITECTURE: doc('Architecture preferences', entry('A1', 'api/', 'regex `new Http` in `**/*.cs`, `**/*.ts`')),
        },
    });
    try
    {
        const r = run(p.dir, 'lint');
        assert.strictEqual(r.code, 0, r.out);
        const notes = r.lines.filter((l) => / Check: reaches /.test(l));
        assert.deepStrictEqual(notes.map((l) => (/ (\w\d+) Check: reaches (\d+) files? its Scope: does not \(([^)]+)\) - the first-edit hold hands \1 over only where its Scope: reaches; widen the Scope: or narrow the Check:$/.exec(l) || []).slice(1).join(' ')),
            ['C4 1 src/a.cs', 'A1 2 src/a.cs, web/app.ts'], r.out);
        assert.ok(r.lines.every((l) => !l.startsWith('PROBLEM')), 'a note, never a problem');
        const reach = run(p.dir, 'reach', '--id', 'C4');
        assert.ok(reach.lines.includes('reach: C4 Check: reaches 1 file its Scope: does not: src/a.cs'), reach.out);
    }
    finally { p.rm(); }
});

test('the script and the hook read a Scope: alike - one table, every path', () =>
{
    const script = preferences;
    const hook = preferencesHook;
    const scopes = ['api/**/*.cs', '*.ts', '`src/**/*.ts`, `*.tsx`', 'every language', 'Node.js', 'api/', 'src/api', '/src/**', './web/*.{ts,html}', '**/*Extensions.cs', ',,', '', 'src/*.ts', 'src/?.ts', 'src/**/*.{ts,tsx}', '`*.{cs,ts}`, web/'];
    const paths = ['api/Orders/Order.cs', 'api/Program.cs', 'src/app.ts', 'src/a/b.tsx', 'src/b.ts', 'web/x.html', 'web/sub/x.ts', 'src/api/x.cs', 'src/apix/y.cs', 'lib/FooExtensions.cs', 'README.md'];
    for (const s of scopes)
    {
        const a = script.scopeOf(s);
        const b = hook.scopeOf(s);
        assert.strictEqual(a.length, b.length, s);
        for (const t of paths) assert.strictEqual(a.some((x) => x.test(t)), b.some((f) => f(t)), `${s} on ${t}`);
    }
    // a brace glob's comma is inside the glob (review 2026-10-23): one part, reaching what it names and nothing else
    for (const f of [script.scopeOf('src/**/*.{ts,tsx}').map((x) => x.test), hook.scopeOf('src/**/*.{ts,tsx}')])
    {
        assert.strictEqual(f.length, 1, 'one glob, not two plain words');
        assert.ok(f[0]?.('src/a/b.tsx') && f[0]?.('src/app.ts'), 'reaches both extensions');
        assert.ok(!f[0]?.('src/x.py') && !f[0]?.('web/x.ts'), 'and nothing else');
    }
    assert.strictEqual(hook.scopeOf('`*.{cs,ts}`, web/').length, 2, 'a comma outside the braces still separates');
});
