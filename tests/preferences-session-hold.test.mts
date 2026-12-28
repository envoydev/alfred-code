// preferences-session-hold.test.mts - the preferences hook, driven through stdin payloads: the first edit and the first git write
// wait for the code docs and the git doc, a shell target is resolved where the shell stands, a read marks a doc, and the hook fails open.
import test from 'node:test';
import { isolateHookSuite } from '../scripts/hook-test-env.mts';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { GIT, PERSONAL, PREFS, bash, denied, edit, handed, out, pre, project, reason, sid, start } from './preferences-session-fixture.mts';

isolateHookSuite({ ownTmp: true });
// Guard prompt classes (2026-12-03): the route blocks deny by default; this suite reads the ask mechanics, which guard level 'high' keeps (today's result).
process.env.ALFRED_CODE_GUARD_LEVEL = 'high';
delete process.env.CLAUDE_CODE_ENTRYPOINT; // the runner's own entrypoint never decides a case - the hold is made unattended too

// Card item 13 (A13, a field session): a read or a review came back as a denied call carrying the preferences
// ('Before this read, take the rest of ...', 'Before this review, read ...'), costing a refusal and a retry each. They now
// ride additionalContext and the call runs; a write - an edit, a git write - still waits for them.
test('a seat\'s read and the main session\'s review get the code docs as context and run; a git write still waits (A13)', () =>
{
    const p = project();
    try
    {
        p.write('.claude/alfred-code.stamp', 'library-agents: code-quality-analyzer=1\n');
        const review = p.hook(pre('Skill', { skill: 'review-code' }, sid()));
        assert.ok(!denied(review), 'the review runs');
        assert.match(handed(review), /^(?:.*\n)?For this review, read the user's code preferences/);
        assert.match(handed(review), /a handler validates/);
        assert.doesNotMatch(handed(review), /again/, 'nothing to retry');
        const s = sid();
        p.hook({ hook_event_name: 'SubagentStart', session_id: s, agent_id: 'agent-q1', agent_type: 'code-quality-analyzer' });
        const read = p.hook(pre('Read', { file_path: path.join(p.root, 'src/app.ts') }, s, { agent_id: 'q1', agent_type: 'code-quality-analyzer' }));
        assert.ok(!denied(read), 'the seat\'s read runs');
        const git = p.hook(bash('git commit -m "x"', sid()));
        assert.ok(denied(git), 'a git write still waits for the git preferences');
        assert.match(reason(git), /^(?:.*\n)?Before this git write, read the user's git preferences/);
    }
    finally { p.rm(); }
});

// A curl config the same command writes does not exist when the hook reads the call: a download read as a git write had
// the whole git preferences pasted for it. The commit gate judges that call for itself.
test('curl with a config file not there yet is no git write; a readable one, stdin or a sent body still is', () =>
{
    const p = project();
    try
    {
        assert.ok(!denied(p.hook(bash('curl -sS -K later.cfg', sid()))), 'a download with -K alone waits for nothing');
        for (const command of ['curl -sS -K later.cfg -o list.json', 'curl -sS --config later.cfg --output list.json'])
            assert.doesNotMatch(reason(p.hook(bash(command, sid()))), /git preferences/, command);
        p.write('merge.cfg', 'request = "PUT"\nurl = "https://api.github.com/repos/o/r/pulls/1/merge"\n');
        for (const command of [
            'curl -K merge.cfg',
            'curl -K - < merge.cfg',
            'curl -X POST -K later.cfg',
            'curl -d @body.json --config later.cfg',
            'curl -T a.bin -K later.cfg',
            'curl -K later.cfg && git commit -m x',
        ]) assert.ok(denied(p.hook(bash(command, sid()))), command);
        // written by the same text, built by the shell, or beside something else that names where it goes
        for (const command of [
            'cat > curl.cfg <<\'EOF\'\nrequest = "PUT"\nEOF\ncurl -sS -K curl.cfg',
            'cp merge.cfg later.cfg && curl -K later.cfg',
            'curl -K "$CFG"',
            'curl -K ~/later.cfg',
            'curl -K {a,b}.cfg',
            'curl -K later.cfg example.test/list',
            'cd sub && curl -K later.cfg',
            'curl -K later.cfg; echo repos/o/r/pulls/1',
            'curl -K later.cfg -H "Host: api.github.com"',
        ]) assert.match(reason(p.hook(bash(command, sid()))), /git preferences/, command);
    }
    finally { p.rm(); }
});

test('the first edit waits for the code docs and hands them over inline; the retry passes and a row is written', () =>
{
    const p = project();
    try
    {
        const s = sid();
        const held = p.hook(edit('src/app.ts', s));
        assert.strictEqual(held.status, 0, held.stderr);
        assert.ok(denied(held), held.stdout);
        const text = reason(held);
        assert.match(text, /put behaviour on the type that owns the data/, 'the personal doc, whole');
        assert.match(text, /a handler validates, calls one service/, 'the architecture doc, whole');
        assert.match(text, /Single quotes, two-space indent/, 'the project section covering the target');
        assert.match(text, /An Angular front end over an ASP\.NET API/, 'the cover-less project section');
        assert.doesNotMatch(text, /File-scoped namespaces/, 'another language\'s section is not pasted');
        assert.match(text, /PROJECT-CODE-PREFERENCES\.md \('C#'\)/, 'it is named instead');
        const notPasted = (/Not pasted here[^\n]*/.exec(text) || [''])[0];
        assert.doesNotMatch(notPasted, /TypeScript|Project type/, 'a pasted section is never also named as not pasted');
        assert.doesNotMatch(text, /<!--/, 'comment lines stay out');
        assert.doesNotMatch(text, /Do NOT commit or push/, 'the git doc waits for a git write');
        assert.ok(!denied(p.hook(edit('src/app.ts', s))), 'the retry goes through');
        assert.ok(!denied(p.hook(edit('src/other.ts', s))), 'and every later edit of the actor');
        const rows = p.read(`.alfred/statistics/hook-blocks/${s}.jsonl`).trim().split('\n').map((l) => JSON.parse(l));
        assert.strictEqual(rows.length, 1);
        assert.strictEqual(rows[0].hook, 'preferences-session.js');
        assert.strictEqual(rows[0].kind, 'code');
        const state = JSON.parse(p.read(`.alfred/state/sessions/preferences-${s}-main.json`));
        assert.deepStrictEqual(Object.keys(state).sort(), ['ARCHITECTURE#a1', 'PERSONAL-CODE#c1', 'PROJECT-CODE#project-type', 'PROJECT-CODE#typescript'], 'the C# section waits for a C# edit');
    }
    finally { p.rm(); }
});

test('with the docs engine copied and the domain switched on, an unpasted section is named by its show line', () =>
{
    const p = project();
    try
    {
        p.write('.claude/hooks/docs.js', '// stub\n');
        const text = reason(p.hook(edit('src/app.ts', sid())));
        assert.match(text, /node \.claude\/hooks\/docs\.js show PROJECT-CODE-PREFERENCES#c-sharp/);
    }
    finally { p.rm(); }
});

test('each actor is held on its own: a seat\'s first edit waits even after the main session read the docs', () =>
{
    const p = project();
    try
    {
        const s = sid();
        assert.ok(denied(p.hook(edit('src/app.ts', s))));
        assert.ok(!denied(p.hook(edit('src/app.ts', s))));
        const seat = p.hook(edit('src/app.ts', s, { agent_id: 'agent-7', agent_type: 'alfred-code:web-angular-implementer' }));
        assert.ok(denied(seat), 'the seat has read nothing yet');
        assert.ok(!denied(p.hook(edit('src/app.ts', s, { agent_id: 'agent-7' }))), 'and its own retry passes');
        assert.ok(denied(p.hook(edit('src/app.ts', s, { agent_id: 'agent-8' }))), 'a second seat is its own actor');
    }
    finally { p.rm(); }
});

test('with no personal doc a compaction keeps the record and adds a note, a clear drops it, and a resume says nothing', () =>
{
    const p = project();
    try
    {
        const s = sid();
        p.hook(edit('src/app.ts', s));
        const start = p.hook({ hook_event_name: 'SessionStart', session_id: s, source: 'resume' });
        assert.strictEqual(start.stdout, '', 'nothing is pushed at a session start');
        assert.ok(!denied(p.hook(edit('src/app.ts', s))), 'a resume keeps what was read');
        const compact = p.hook({ hook_event_name: 'SessionStart', session_id: s, source: 'compact' });
        assert.strictEqual(compact.status, 0, compact.stderr);
        assert.match(String(out(compact).additionalContext), /^A compaction dropped the text of the preference docs this session read: PERSONAL-CODE-PREFERENCES\.md, ARCHITECTURE-PREFERENCES\.md, PROJECT-CODE-PREFERENCES\.md\. Their read marks stay/, 'the note names what was handed over');
        assert.ok(p.exists(`.alfred/state/sessions/preferences-${s}-main.json`), 'the record stays (A4)');
        assert.ok(!denied(p.hook(edit('src/app.ts', s))), 'the read hold fires once per session: the next edit goes through');
        p.hook({ hook_event_name: 'SessionStart', session_id: s, source: 'clear' });
        assert.ok(!p.exists(`.alfred/state/sessions/preferences-${s}-main.json`), 'a /clear drops the record');
        assert.ok(denied(p.hook(edit('src/app.ts', s))), 'and the next edit waits again');
    }
    finally { p.rm(); }
});

test('the first git write waits for the git doc, its locked entries first, read live from the doc', () =>
{
    const p = project();
    try
    {
        const s = sid();
        const held = p.hook(bash('git add -A && git commit -m "x"', s));
        assert.ok(denied(held), held.stdout);
        const text = reason(held);
        const locked = text.indexOf('Do NOT commit or push');
        const safety = text.indexOf('force-with-lease');
        const branch = text.indexOf('name a branch feature/<ticket>');
        assert.ok(locked > 0 && safety > 0 && branch > 0, text);
        assert.ok(locked < branch && safety < branch, 'every locked entry is listed before the others');
        assert.match(text, /Locked/);
        assert.doesNotMatch(text, /put behaviour on the type/, 'the code docs wait for an edit');
        assert.ok(!denied(p.hook(bash('git commit -m "x"', s))), 'the retry goes through');
        assert.strictEqual(JSON.parse(p.read(`.alfred/statistics/hook-blocks/${s}.jsonl`).trim()).kind, 'git');
        p.write(`${PREFS}/GIT-PREFERENCES.md`, GIT.replace('name a branch feature/<ticket>', 'name a branch topic/<ticket>'));
        const again = reason(p.hook(bash('git push', sid())));
        assert.match(again, /name a branch topic\/<ticket>/, 'a new session reads the doc as it is now');
        assert.doesNotMatch(again, /feature\/<ticket>/);
    }
    finally { p.rm(); }
});

test('a git write through the PowerShell tool and a Monitor command waits for the git doc as a Bash one does (hooks audit 2026-11-29 B12-PS3)', () =>
{
    const p = project();
    try
    {
        for (const tool of ['PowerShell', 'Monitor'])
        {
            const s = sid();
            const held = p.hook(pre(tool, { command: 'git commit -m "x"' }, s));
            assert.ok(denied(held), `${tool}: ${held.stdout}`);
            assert.match(reason(held), /^(?:.*\n)?Before this git write, read the user's git preferences/);
            assert.match(reason(held), /Do NOT commit or push/, 'the locked entries ride the hold');
            assert.ok(!denied(p.hook(pre(tool, { command: 'git commit -m "x"' }, s))), `${tool}: the retry goes through`);
        }
    }
    finally { p.rm(); }
});

test('a branch or tag made, a gh merge and a git write behind a wrapper count; read-only git and other commands pass', () =>
{
    const p = project();
    try
    {
        for (const cmd of ['git checkout -b feature/x', 'git switch -c feature/x', 'git branch feature/x', 'git tag v1', 'git branch -D old', 'gh pr merge 12 --squash', 'cd src && git stash', 'timeout 60 git push'])
            assert.ok(denied(p.hook(bash(cmd, sid()))), cmd);
        for (const cmd of ['git status', 'git log --oneline -5', 'git diff HEAD --stat', 'git branch -a', 'git branch --show-current', 'git stash list', 'git tag -l', 'ls -la', 'npm test', 'echo "git commit"'])
            assert.ok(!denied(p.hook(bash(cmd, sid()))), cmd);
    }
    finally { p.rm(); }
});

// U19a (inventory A): `git apply` without --index / --cached writes only the working tree, like an editor would, so it
// draws no git-preferences hold; with either flag it writes the index and still does.
test('U19a: git apply without --index or --cached is no git write', () =>
{
    const p = project();
    try
    {
        for (const cmd of ['git apply -R p.patch', 'git apply p.patch', 'git apply --check p.patch'])
            assert.ok(!denied(p.hook(bash(cmd, sid()))), cmd);
        for (const cmd of ['git apply --index p.patch', 'git apply --cached p.patch', 'git apply -R --index p.patch', 'git apply --3way p.patch', 'git apply -3 p.patch'])
            assert.ok(denied(p.hook(bash(cmd, sid()))), cmd);
    }
    finally { p.rm(); }
});

test('exempt targets pass: outside the project, the hooks\' state and statistics, the preferences folder, .claude and .git; a plan waits', () =>
{
    const p = project();
    try
    {
        for (const file of [path.join(os.tmpdir(), 'scratch-note.md'), '.alfred/state/sessions/x.json', '.alfred/statistics/x.jsonl', `${PREFS}/PERSONAL-CODE-PREFERENCES.md`, '.claude/settings.json', '.git/info/exclude'])
            assert.ok(!denied(p.hook(edit(file, sid()))), file);
        assert.ok(denied(p.hook(edit('.alfred/docs/work/plans/refunds.md', sid()))), 'a design plan is a read trigger');
        assert.ok(denied(p.hook(edit(path.join(p.root, 'src', 'app.ts'), sid()))), 'an absolute path inside the project');
    }
    finally { p.rm(); }
});

test('a shell write to a source file is an edit; one outside the project is not', () =>
{
    const p = project();
    try
    {
        assert.ok(denied(p.hook(bash("sed -i '' 's/1/2/' src/app.ts", sid()))));
        assert.match(reason(p.hook(bash('echo y > src/new.ts', sid()))), /Single quotes, two-space indent/, 'the target picks the covering section');
        assert.ok(!denied(p.hook(bash(`echo y > ${path.join(os.tmpdir(), 'x.txt')}`, sid()))));
        const both = reason(p.hook(bash('echo y > src/a.ts && git commit -am x', sid())));
        assert.match(both, /Do NOT commit or push/);
        assert.match(both, /put behaviour on the type/, 'one command, both holds, one denial');
    }
    finally { p.rm(); }
});

// Usage audit 2026-11-03 U17: a relative target was resolved at the payload's cwd, past the command's own `cd`, so scratch
// work in the session scratchpad was held as the project's code (three sessions, ~7.9k each).
test('U17: a shell target is resolved where the command\'s cd left the shell; temp and the session scratch are no code', () =>
{
    const p = project();
    const away = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'prefs-away-')));
    try
    {
        assert.ok(!denied(p.hook(bash(`cd ${away} && cat > f.ts <<'EOF'\nexport const y = 2;\nEOF`, sid()))), 'a cd out to a temp folder: the file is not the project\'s');
        assert.ok(!denied(p.hook(bash(`cd ${away} && mkdir check && echo x > check/run.ts`, sid()))), 'nor a folder made there');
        const uid = typeof process.getuid === 'function' ? process.getuid() : 0;
        assert.ok(!denied(p.hook(bash(`cd /tmp/claude-${uid}/-proj/sess-1/scratchpad && echo x > f.ts`, 'sess-1'))), 'the harness scratch root');
        p.write('src/sub/.keep', '');
        assert.ok(denied(p.hook(bash('cd src/sub && cat > f.ts <<\'EOF\'\nexport const z = 3;\nEOF', sid()))), 'a cd into the project keeps the file the project\'s');
        assert.ok(denied(p.hook(bash(`cd ${away} && cd ${p.root} && echo x > f.ts`, sid()))), 'a cd back into the project is followed too');
        assert.ok(denied(p.hook(bash('echo y > src/g.ts && cd "$SOMEWHERE" && echo x > f.ts', sid()))), 'a target before an unknown cd is still judged');
        assert.ok(!denied(p.hook(bash('cd "$SOMEWHERE" && echo x > f.ts', sid()))), 'a relative target after a cd the reader cannot follow is never guessed');
        // the payload's scratchpad_dir: a scratch folder the project's checkout holds is no code - unless it holds the project
        const scratch = path.join(p.root, 'scratch-pad');
        assert.ok(denied(p.hook(bash(`cd ${scratch} && echo x > f.ts`, sid()))), 'without the payload field the folder is the project\'s');
        assert.ok(!denied(p.hook(bash(`cd ${scratch} && echo x > f.ts`, sid(), { scratchpad_dir: scratch }))), 'named by the payload, it is scratch');
        assert.ok(denied(p.hook(bash('echo x > src/h.ts', sid(), { scratchpad_dir: path.dirname(p.root) }))), 'a scratchpad that holds the project exempts none of it');
    }
    finally { p.rm(); fs.rmSync(away, { recursive: true, force: true }); }
});

test('reading a doc first marks it: a Read, a cat and a docs.js show each count, for that doc alone', () =>
{
    const p = project();
    try
    {
        const s = sid();
        p.hook(pre('Read', { file_path: path.join(p.root, PREFS, 'GIT-PREFERENCES.md') }, s));
        assert.ok(!denied(p.hook(bash('git commit -m x', s))), 'the git doc was read');
        const t = sid();
        p.hook(bash(`cat ${PREFS}/PERSONAL-CODE-PREFERENCES.md`, t));
        p.hook(bash('node .claude/hooks/docs.js show ARCHITECTURE-PREFERENCES#a1', t));
        const held = reason(p.hook(edit('src/app.ts', t)));
        assert.match(held, /Single quotes/, 'the project doc was not read');
        assert.doesNotMatch(held, /put behaviour on the type/, 'the personal doc is not handed over twice');
        assert.doesNotMatch(held, /a handler validates/, 'nor the architecture doc');
        const u = sid();
        for (const f of ['PERSONAL-CODE-PREFERENCES.md', 'ARCHITECTURE-PREFERENCES.md', 'PROJECT-CODE-PREFERENCES.md']) p.hook(pre('Read', { file_path: `${PREFS}/${f}` }, u));
        assert.ok(!denied(p.hook(edit('src/app.ts', u))), 'all three read: no hold');
        assert.ok(!p.exists(`.alfred/statistics/hook-blocks/${u}.jsonl`));
    }
    finally { p.rm(); }
});

test('docs that do not exist are not waited for; none at all is no hold', () =>
{
    const none = project({ docs: {} });
    try
    {
        assert.ok(!denied(none.hook(edit('src/app.ts', sid()))));
        assert.ok(!denied(none.hook(bash('git commit -m x', sid()))));
    }
    finally { none.rm(); }
    const one = project({ docs: { 'PERSONAL-CODE-PREFERENCES.md': PERSONAL } });
    try
    {
        const text = reason(one.hook(edit('src/app.ts', sid())));
        assert.match(text, /put behaviour on the type/);
        assert.doesNotMatch(text, /PROJECT-CODE|ARCHITECTURE-PREFERENCES/);
        assert.ok(!denied(one.hook(bash('git push', sid()))), 'no git doc, no git hold');
    }
    finally { one.rm(); }
});

test('it fails open: a garbage payload, a garbage record, a doc that is a folder, a doc with no sections', () =>
{
    const p = project();
    try
    {
        const bad = p.hook('{not json');
        assert.strictEqual(bad.status, 0);
        assert.strictEqual(bad.stdout, '');
        const s = sid();
        p.write(`.alfred/state/sessions/preferences-${s}-main.json`, '{garbage');
        const held = p.hook(edit('src/app.ts', s));
        assert.strictEqual(held.status, 0, held.stderr);
        assert.ok(denied(held), 'a record it cannot read is no record');
        assert.ok(JSON.parse(p.read(`.alfred/state/sessions/preferences-${s}-main.json`))['PERSONAL-CODE#c1'], 'and it is written whole again');
    }
    finally { p.rm(); }
    const odd = project({ docs: { 'PERSONAL-CODE-PREFERENCES.md': 'just some words the user wrote, no headings\n' } });
    try
    {
        fs.mkdirSync(path.join(odd.root, PREFS, 'GIT-PREFERENCES.md'));
        assert.ok(!denied(odd.hook(bash('git commit -m x', sid()))), 'a folder named like the doc is no doc');
        assert.match(reason(odd.hook(edit('src/app.ts', sid()))), /just some words the user wrote/, 'a doc with no sections is handed over as written');
    }
    finally { odd.rm(); }
});

test('a Cursor payload and the hooks off-list stand it down', () =>
{
    const p = project();
    try
    {
        assert.strictEqual(p.hook(edit('src/app.ts', sid(), { cursor_version: '1.7.0' })).stdout, '');
        assert.strictEqual(p.hook(edit('src/app.ts', sid()), { ALFRED_CODE_HOOKS_OFF: 'preferences-session' }).stdout, '');
    }
    finally { p.rm(); }
});

test('the hand-over stays inside its cap on a huge project doc and names what it left out', () =>
{
    const big = '# Project code preferences\n\n## TypeScript\n<!-- id: typescript -->\n<!-- covers: src/**.ts -->\n' + 'Prefer readonly fields over mutable ones. '.repeat(600) + '\n\n'
        + Array.from({ length: 40 }, (_, i) => `## Lang ${i}\n<!-- id: lang-${i} -->\n<!-- covers: l${i}/**.x -->\n${'word '.repeat(200)}\n`).join('\n');
    const p = project({ docs: { 'PERSONAL-CODE-PREFERENCES.md': PERSONAL, 'PROJECT-CODE-PREFERENCES.md': big } });
    try
    {
        const text = reason(p.hook(edit('src/app.ts', sid())));
        assert.ok(text.length < 8500, `${text.length} chars`);
        assert.match(text, /put behaviour on the type/, 'the user\'s own doc comes first');
        assert.match(text, /Prefer readonly fields/, 'the covering section is pasted as far as it fits');
        assert.match(text, /more chars/, 'and its cut is said');
        assert.match(text, /PROJECT-CODE-PREFERENCES\.md \('Lang 3'\)/, 'the others are named');
    }
    finally { p.rm(); }
});
