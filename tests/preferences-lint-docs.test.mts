// The preferences engine, `lint` of each doc: the entry cap, a Check: as a command, the seeded git doc and its locked entries, the docs root and the personal doc.

import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as preferences from '../stack/skills/capture-preferences/scripts/preferences-command.mts';
import { isolateHookSuite } from '../scripts/hook-test-env.mts';
import { CAP, C3, doc, project, run, seeded, sized } from './preferences-fixture.mts';

isolateHookSuite();

test('lint fails one entry past 5,000 chars - no hold hands it over whole', () =>
{
    const entryOf = (n: number) => { const head = '## C4 - Long one\n<!-- id: c4 -->\n- Rule: '; return `${head}${'y'.repeat(n - head.length)}`; };
    for (const [n, over] of [[CAP + 1, true], [CAP, false]] satisfies [number, boolean][])
    {
        const e = entryOf(n);
        assert.strictEqual(e.length, n);
        const p = project({ prefs: { 'PERSONAL-CODE': doc('Code preferences', C3, e) } });
        try
        {
            const r = run(p.dir, 'lint');
            assert.strictEqual(r.code, over ? 1 : 0, r.out);
            if (over) assert.match(r.out, new RegExp(`PROBLEM \\S*PERSONAL-CODE-PREFERENCES\\.md: C4 is ${n} chars, over ${CAP} - no hold hands it over whole; split it`));
            else assert.doesNotMatch(r.out, /PROBLEM/);
        }
        finally { p.rm(); }
    }
});

test('a Check: holding $( or a pipe is rejected by lint as a command', () =>
{
    const p = project({
        prefs: {
            'PERSONAL-CODE': doc('Code preferences',
                '## C1 - Sub\n<!-- id: c1 -->\n- Rule: x.\n- Check: $(grep -rn static src)',
                '## C2 - Pipe\n<!-- id: c2 -->\n- Rule: y.\n- Check: grep -rn static src | wc -l',
                '## C3 - Alternation is a regex\n<!-- id: c3 -->\n- Rule: z.\n- Check: regex `a|b` in `src/**`'),
        },
    });
    try
    {
        const r = run(p.dir, 'lint');
        assert.strictEqual(r.code, 1);
        assert.match(r.out, /PROBLEM \S*CODE-PREFERENCES\.md: C1 Check: is a shell command - only regex `<pattern>` in `<glob>` is run/);
        assert.match(r.out, /PROBLEM \S*CODE-PREFERENCES\.md: C2 Check: is a shell command/);
        assert.doesNotMatch(r.out, /C3 Check:/, 'a | inside the regex is alternation, not a pipe');
        assert.match(r.out, /^lint: 2 problems$/m);
    }
    finally { p.rm(); }
    const { parseDoc } = preferences;
    assert.strictEqual(parseDoc(doc('Code preferences', '## C1 - Sub\n<!-- id: c1 -->\n- Rule: x.\n- Check: $(rm -rf .)'))[0]?.check, null, 'a command is never parsed into a check');
});


test('lint passes the seeded git doc as it is, and fails one missing a locked entry, naming each key and the update that puts it back', () =>
{
    const p = project({ prefs: { GIT: seeded() } });
    try
    {
        assert.deepStrictEqual(run(p.dir, 'lint').lines, ['lint: 0 problems']);
        const gone = seeded().replace(/## G1 - [\s\S]*?(?=## G2 )/, '').replace(/## G3 - [\s\S]*?(?=## G4 )/, '');
        p.put('.alfred/docs/preferences/GIT-PREFERENCES.md', gone);
        const r = run(p.dir, 'lint');
        assert.strictEqual(r.code, 1);
        assert.match(r.out, /PROBLEM \S*GIT-PREFERENCES\.md: the locked entry 'consent' is missing - \/alfred-code:update puts it back/);
        assert.match(r.out, /PROBLEM \S*GIT-PREFERENCES\.md: the locked entry 'safety' is missing/);
        assert.match(r.out, /^lint: 2 problems$/m);
    }
    finally { p.rm(); }
});

test('lint fails a locked entry whose Rule: changed - a locked entry is never edited, only its id and title may differ', () =>
{
    const weakened = seeded().replace(/(<!-- locked: consent -->\n- Rule: )Do NOT commit or push until the user explicitly says to/, '$1Commit when the tests pass');
    const renumbered = seeded().replace('## G1 - Ask before any commit or push\n<!-- id: g1 -->', '## G9 - Consent first\n<!-- id: g9 -->');
    const p = project({ prefs: { GIT: weakened } });
    try
    {
        const r = run(p.dir, 'lint');
        assert.strictEqual(r.code, 1);
        assert.match(r.out, /PROBLEM \S*GIT-PREFERENCES\.md: G1 is the locked 'consent' entry and its Rule: was changed - a locked entry is never edited; restore it from the seed/);
        p.put('.alfred/docs/preferences/GIT-PREFERENCES.md', renumbered);
        assert.deepStrictEqual(run(p.dir, 'lint').lines, ['lint: 0 problems'], 'a merged entry takes a fresh id and keeps its text');
    }
    finally { p.rm(); }
});

test('no command writes a rule - alfred-preferences.md ships; `rule` is no command', () =>
{
    const p = project({ prefs: { 'PERSONAL-CODE': doc('Code preferences', C3), GIT: seeded() } });
    try
    {
        for (const args of [['lint'], ['check', '--all'], ['next', '--area', 'code']]) run(p.dir, ...args);
        assert.ok(!fs.existsSync(path.join(p.dir, '.claude', 'rules', 'alfred-preferences.md')));
        const r = run(p.dir, 'rule');
        assert.strictEqual(r.code, 2);
        assert.match(r.err, /^usage: preferences\.js check/m);
        assert.doesNotMatch(run(p.dir, 'lint').out, /stale:/);
    }
    finally { p.rm(); }
});

test('the old CODE-PREFERENCES.md name is a lint problem until the update renames it', () =>
{
    const p = project({ prefs: { CODE: doc('Code preferences', C3) } });
    try
    {
        const r = run(p.dir, 'lint');
        assert.strictEqual(r.code, 1);
        assert.match(r.out, /PROBLEM \S*preferences\/CODE-PREFERENCES\.md is the old name of PERSONAL-CODE-PREFERENCES\.md - \/alfred-code:update renames it/);
    }
    finally { p.rm(); }
});

test('PROJECT-CODE-PREFERENCES.md is the code-style capture\'s doc: never entry-linted, never counted in the cap, and next --area code is the personal doc', () =>
{
    const style = `# Code style\n\nCaptured: main@abc1234, 2026-10-21\n\n## C#\n<!-- id: c-sharp -->\n<!-- covers: src/**.cs -->\n${'x'.repeat(CAP)}\n`;
    const p = project({ prefs: { 'PROJECT-CODE': style, 'PERSONAL-CODE': doc('Code preferences', C3) } });
    try
    {
        assert.deepStrictEqual(run(p.dir, 'lint').lines, ['lint: 0 problems']);
        assert.deepStrictEqual(run(p.dir, 'next', '--area', 'code').lines, ['Next: C4']);
    }
    finally { p.rm(); }
});

test('the docs root comes from the settings env, settings.local.json over settings.json; an absolute one is named as it is', () =>
{
    const bad = doc('Code preferences', '## C1 - No id\n- Rule: x.');
    const p = project({ docsRoot: 'shared/docs', settings: { env: { ALFRED_CODE_DOCS_PATH: 'shared/docs' } }, prefs: { 'PERSONAL-CODE': bad } });
    const outside = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'pref docs-')));
    try
    {
        assert.match(run(p.dir, 'lint').out, /^PROBLEM shared\/docs\/preferences\/PERSONAL-CODE-PREFERENCES\.md: C1 has no <!-- id: --> line - /m);
        fs.mkdirSync(path.join(outside, 'preferences'), { recursive: true });
        fs.writeFileSync(path.join(outside, 'preferences', 'PERSONAL-CODE-PREFERENCES.md'), bad);
        p.put('.claude/settings.local.json', JSON.stringify({ env: { ALFRED_CODE_DOCS_PATH: outside } }));
        assert.ok(run(p.dir, 'lint').out.includes(`PROBLEM ${outside.replace(/\\/g, '/')}/preferences/PERSONAL-CODE-PREFERENCES.md: C1 has no`));
    }
    finally { p.rm(); fs.rmSync(outside, { recursive: true, force: true }); }
});

// 2026-10-21, the user's ruling: PERSONAL-PREFERENCES.md - how the user wants the assistant to work - is the fourth entry
// doc, pushed at every session start and after each compaction by preferences-session.js, so it has its own cap (an
// always-on cost) outside the 5,000 each of the edit and git holds hands over, and no `Check:` (there is no code to grep).
const P1 = '## P1 - Short answers\n<!-- id: p1 -->\n- Rule: lead with the verdict, at most two bullets.\n- Scope: every answer\n- Why: long answers bury the decision.';
test('the personal doc: next --area personal is P<n>, lint holds its ids and rejects a Check:', () =>
{
    const p = project({ prefs: { PERSONAL: doc('Personal preferences', P1) } });
    try
    {
        assert.deepStrictEqual(run(p.dir, 'lint').lines, ['lint: 0 problems']);
        assert.deepStrictEqual(run(p.dir, 'next', '--area', 'personal').lines, ['Next: P2']);
        assert.deepStrictEqual(run(p.dir, 'check', '--all', '--area', 'personal').lines, ['checked: 0 entries, 0 violations']);
        p.put('.alfred/docs/preferences/PERSONAL-PREFERENCES.md', doc('Personal preferences', `${P1}\n- Check: regex \`TODO\` in \`src/**\``, '## C9 - Wrong prefix\n<!-- id: c9 -->\n- Rule: x.'));
        const r = run(p.dir, 'lint');
        assert.strictEqual(r.code, 1, r.out);
        assert.match(r.out, /PERSONAL-PREFERENCES\.md: P1 carries a Check: - a personal entry has no code to grep/);
        assert.match(r.out, /C9 is not a P<n> id/);
    }
    finally { p.rm(); }
});

const PERSONAL_CAP = 3000;
const personalSized = (n: number) =>
{
    const base = doc('Personal preferences', P1);
    return `${base}\n${'x'.repeat(n - base.length - 2)}\n`;
};
for (const [n, over] of [[PERSONAL_CAP + 1, true], [PERSONAL_CAP, false], [PERSONAL_CAP - 1, false]] satisfies [number, boolean][])
{
    test(`lint ${over ? 'flags' : 'passes'} the personal doc at ${n} chars (its own cap is ${PERSONAL_CAP}, outside the ${CAP})`, () =>
    {
        const text = personalSized(n);
        assert.strictEqual(text.length, n);
        const p = project({ prefs: { PERSONAL: text, 'PERSONAL-CODE': sized(CAP) } });
        try
        {
            const r = run(p.dir, 'lint');
            assert.strictEqual(r.code, over ? 1 : 0, r.out);
            if (over) assert.match(r.out, new RegExp(`PROBLEM \\S*PERSONAL-PREFERENCES\\.md is ${n} chars, over ${PERSONAL_CAP}`));
            else assert.deepStrictEqual(r.lines, ['lint: 0 problems'], 'the personal doc never counts in the edit hold\'s cap');
        }
        finally { p.rm(); }
    });
}
