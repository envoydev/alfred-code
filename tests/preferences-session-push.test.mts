// preferences-session-push.test.mts - what the hold hands over (an entry's Check, Example and Scope lines, the parts of a
// large doc) and the personal doc pushed at every session start.
import test from 'node:test';
import { isolateHookSuite } from '../scripts/hook-test-env.mts';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { ARCHITECTURE, GIT, HOOKS, PERSONAL, PERSONAL_PREFS, PREFS, bash, codeDoc, denied, edit, entry, out, pre, project, pushed, reason, sid, start } from './preferences-session-fixture.mts';

isolateHookSuite({ ownTmp: true });
// Guard prompt classes (2026-12-03): the route blocks deny by default; this suite reads the ask mechanics, which guard level 'high' keeps (today's result).
process.env.ALFRED_CODE_GUARD_LEVEL = 'high';
delete process.env.CLAUDE_CODE_ENTRYPOINT; // the runner's own entrypoint never decides a case - the hold is made unattended too

test('the hand-over leaves out each entry\'s Check: line and keeps its Why:', () =>
{
    const p = project({ docs: { 'PERSONAL-CODE-PREFERENCES.md': codeDoc(entry('c1', 'No static classes', '- Rule: model behaviour as instances behind an interface.\n- Scope: every language\n- Why: testable without touching callers.\n- Check: regex `static class` in `src/**/*.cs`')) } });
    try
    {
        const text = reason(p.hook(edit('src/app.ts', sid())));
        assert.match(text, /model behaviour as instances/);
        assert.match(text, /testable without touching callers/, 'the Why: stays');
        assert.doesNotMatch(text, /Check:/, 'the Check: is the script\'s data, never pasted');
    }
    finally { p.rm(); }
});

test('an Example: line rides along at the first edit, the Check: line does not', () =>
{
    const p = project({ docs: { 'PERSONAL-CODE-PREFERENCES.md': codeDoc(entry('c1', 'The app\'s own seams', '- Rule: use the app\'s own abstraction for a capability, never the raw API it wraps.\n- Scope: every language\n- Example: use IDateTimeService, not new DateTime\n- Check: regex `new DateTime\\(` in `src/**/*.cs`')) } });
    try
    {
        const text = reason(p.hook(edit('src/app.ts', sid())));
        assert.match(text, /use the app's own abstraction for a capability/);
        assert.match(text, /- Example: use IDateTimeService, not new DateTime/, 'the case shows what the rule means');
        assert.doesNotMatch(text, /Check:/, 'the Check: is the script\'s data, never pasted');
    }
    finally { p.rm(); }
});

test('an entry whose Scope: globs miss the edited file is named, and handed over at the first edit they reach', () =>
{
    const p = project({ docs: { 'PERSONAL-CODE-PREFERENCES.md': codeDoc(
        entry('c1', 'Records for DTOs', '- Rule: a DTO is a record.\n- Scope: api/**/*.cs'),
        entry('c2', 'Readonly fields', '- Rule: prefer readonly fields.\n- Scope: *.ts'),
        entry('c3', 'Small units', '- Rule: one reason to change per unit.\n- Scope: every language, Node.js'),
        entry('c4', 'No barrels inside a feature', '- Rule: import a sibling file directly.'),
    ) } });
    try
    {
        const s = sid();
        const ts = reason(p.hook(edit('src/app.ts', s)));
        assert.match(ts, /prefer readonly fields/, 'a bare *.ts reaches a file in any folder');
        assert.match(ts, /one reason to change per unit/, 'a plain-area Scope: is handed over for every edit');
        assert.match(ts, /import a sibling file directly/, 'and so is an entry with no Scope:');
        assert.doesNotMatch(ts, /a DTO is a record/, 'the C# entry is not pasted for a TypeScript edit');
        assert.match(ts, /C1 - Records for DTOs/, 'it is named instead');
        assert.ok(!denied(p.hook(edit('src/app.ts', s))));
        const cs = p.hook(edit('api/Orders/Order.cs', s));
        assert.ok(denied(cs), 'the first C# edit waits for the C# entry');
        assert.match(reason(cs), /a DTO is a record/);
        assert.doesNotMatch(reason(cs), /prefer readonly fields/, 'what was handed stays handed');
        assert.ok(!denied(p.hook(edit('api/Orders/Order.cs', s))));
        assert.match(reason(p.hook(edit('api/Program.cs', sid()))), /a DTO is a record/, 'api/**/*.cs reaches a file straight under api/');
    }
    finally { p.rm(); }
});

test('docs past one room are handed over in parts: each retry brings the next part, and the docs after them wait', () =>
{
    // 14 entries of about 830 chars - some 11,700 chars, past what one denial holds.
    const long = (i: number) => entry(`c${i}`, `Entry ${i}`, `- Rule: rule number ${i} ${'stays put. '.repeat(70)}\n- Scope: every language`);
    const p = project({ docs: { 'PERSONAL-CODE-PREFERENCES.md': codeDoc(...Array.from({ length: 14 }, (_, i) => long(i + 1))), 'ARCHITECTURE-PREFERENCES.md': ARCHITECTURE } });
    try
    {
        const s = sid();
        const texts: string[] = [];
        for (let r = p.hook(edit('src/app.ts', s)); denied(r); r = p.hook(edit('src/app.ts', s)))
        {
            texts.push(reason(r));
            assert.ok(texts.length < 5, 'the holds end');
        }
        assert.strictEqual(texts.length, 2, texts.map((t) => t.length).join(', '));
        for (const t of texts) assert.ok(t.length < 9000, `${t.length} chars`);
        assert.match(texts[0] ?? '', /retry/i, 'the first part says the next one comes with the retry');
        assert.doesNotMatch(texts[0] ?? '', /a handler validates/, 'the architecture doc waits behind the personal one');
        assert.match(texts[1] ?? '', /a handler validates/);
        const seen = new Set(texts.flatMap((t) => [...t.matchAll(/rule number (\d+) /g)].map((m) => Number(m[1]))));
        assert.deepStrictEqual([...seen].sort((a, b) => a - b), Array.from({ length: 14 }, (_, i) => i + 1), 'every entry handed over once');

        const t = sid();
        assert.ok(denied(p.hook(edit('src/app.ts', t))));
        p.hook(pre('Read', { file_path: path.join(p.root, PREFS, 'PERSONAL-CODE-PREFERENCES.md') }, t));
        const next = reason(p.hook(edit('src/app.ts', t)));
        assert.match(next, /a handler validates/, 'a whole Read ends the parts; the doc behind it comes next');
        assert.doesNotMatch(next, /rule number/);
        assert.ok(!denied(p.hook(edit('src/app.ts', t))));

        const push = String(out(p.hook({ hook_event_name: 'SubagentStart', session_id: sid(), agent_id: 'agent-9', agent_type: 'alfred-code:aspnet-solution-designer' })).additionalContext || '');
        assert.ok(push.length < 9000, `${push.length}`);
        assert.match(push, /rule number 1 /);
        assert.match(push, /C14 - Entry 14/, 'what did not fit is listed');
        assert.match(push, /first Read or symbol lookup hands them over/, 'and comes with the seat\'s first Read');
    }
    finally { p.rm(); }
});

test('an entry too long for any room is cut once, naming the file, and the next hold moves on', () =>
{
    const p = project({ docs: { 'PERSONAL-CODE-PREFERENCES.md': codeDoc(entry('c1', 'Huge', `- Rule: ${'a very long rule text. '.repeat(450)}`)), 'ARCHITECTURE-PREFERENCES.md': ARCHITECTURE } });
    try
    {
        const s = sid();
        const first = reason(p.hook(edit('src/app.ts', s)));
        assert.match(first, /more chars: Read \S*PERSONAL-CODE-PREFERENCES\.md/);
        const second = p.hook(edit('src/app.ts', s));
        assert.ok(denied(second), 'the architecture doc had no room left');
        assert.match(reason(second), /a handler validates/);
        assert.doesNotMatch(reason(second), /a very long rule/, 'the cut entry is not handed over again');
        assert.ok(!denied(p.hook(edit('src/app.ts', s))));
    }
    finally { p.rm(); }
});

test('through the dispatchers: the file guards and the shell guards carry its hold', () =>
{
    const p = project();
    try
    {
        const viaFiles = p.hook(edit('src/app.ts', sid()), {}, path.join(HOOKS, 'file-guards.js'));
        assert.match(viaFiles.stdout, /put behaviour on the type/, viaFiles.stdout + viaFiles.stderr);
        const viaShell = p.hook(bash('git tag v2', sid()), {}, path.join(HOOKS, 'shell-guards.js'));
        assert.match(viaShell.stdout + viaShell.stderr, /Do NOT commit or push/);
    }
    finally { p.rm(); }
});

test('the personal doc is pushed at every session start - startup, resume, clear and compact - comment lines dropped', () =>
{
    const p = project({ docs: { 'PERSONAL-PREFERENCES.md': PERSONAL_PREFS, 'PERSONAL-CODE-PREFERENCES.md': PERSONAL, 'GIT-PREFERENCES.md': GIT } });
    try
    {
        const s = sid();
        p.hook(edit('src/app.ts', s));
        for (const source of ['startup', 'resume', 'compact', 'clear'])
        {
            const r = p.hook(start(s, source));
            assert.strictEqual(r.status, 0, r.stderr);
            const text = pushed(r);
            assert.match(text, /lead with the verdict, at most two bullets/, source);
            assert.match(text, /\.alfred\/docs\/preferences\/PERSONAL-PREFERENCES\.md/, `${source}: it names its file`);
            assert.match(text, /every session start and after each compaction/, source);
            assert.doesNotMatch(text, /<!--/, `${source}: the id lines are left out`);
            assert.doesNotMatch(text, /static helper class|feature\/<ticket>/, `${source}: the code and git docs wait for their holds`);
            if (source === 'compact') assert.ok(p.exists(`.alfred/state/sessions/preferences-${s}-main.json`), 'the compact start keeps the read record (A4)');
        }
        assert.ok(!p.exists(`.alfred/state/sessions/preferences-${s}-main.json`), 'the clear start drops the read record; the compact start before it kept it (A4)');
    }
    finally { p.rm(); }
});

test('no personal doc, an empty one, one with no entry or one that is a folder pushes nothing', () =>
{
    for (const docs of [{ 'PERSONAL-CODE-PREFERENCES.md': PERSONAL }, { 'PERSONAL-PREFERENCES.md': '' }, { 'PERSONAL-PREFERENCES.md': '# Personal preferences\n\nUpdated: 2026-10-21\n' }, {}])
    {
        const p = project({ docs });
        try
        {
            if (!Object.keys(docs).length) fs.mkdirSync(path.join(p.root, PREFS, 'PERSONAL-PREFERENCES.md'), { recursive: true });
            for (const source of ['startup', 'compact']) assert.strictEqual(p.hook(start(sid(), source)).stdout, '', `${JSON.stringify(docs)} ${source}`);
        }
        finally { p.rm(); }
    }
});

test('a personal doc past its cap is cut at a line, naming the file to read for the rest', () =>
{
    const long = `${PERSONAL_PREFS}\n${Array.from({ length: 120 }, (_, i) => `## P${i + 2} - Entry ${i + 2}\n- Rule: ${'word '.repeat(8)}${i}`).join('\n\n')}\n`;
    const p = project({ docs: { 'PERSONAL-PREFERENCES.md': long } });
    try
    {
        const text = pushed(p.hook(start(sid(), 'startup')));
        assert.ok(text.length < 4000, `pushed ${text.length} chars`);
        assert.match(text, /lead with the verdict/, 'it keeps the head');
        assert.match(text, /cut at \d+ of \d+ chars - Read \.alfred\/docs\/preferences\/PERSONAL-PREFERENCES\.md for the rest/);
    }
    finally { p.rm(); }
});

test('the hooks off-list and a Cursor payload stand the push down', () =>
{
    const p = project({ docs: { 'PERSONAL-PREFERENCES.md': PERSONAL_PREFS } });
    try
    {
        assert.strictEqual(p.hook(start(sid(), 'startup'), { ALFRED_CODE_HOOKS_OFF: 'preferences-session' }).stdout, '');
        assert.strictEqual(p.hook({ ...start(sid(), 'startup'), cursor_version: '1.7.0' }).stdout, '');
        assert.strictEqual(p.hook('not json').stdout, '');
    }
    finally { p.rm(); }
});
