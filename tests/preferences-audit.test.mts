// The preferences engine, the audit of 2026-10-21 and later cases: the git doc cap, links, locked fields, --diff <base>, worktrees and readDirs.

import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import * as preferences from '../stack/skills/capture-preferences/scripts/preferences-command.mts';
import { isolateHookSuite } from '../scripts/hook-test-env.mts';
import { putWorkspace } from './workspace-fixture.mts';
import { ROOT, CAP, GIT_CAP, C3, doc, git, project, run, seeded, sized } from './preferences-fixture.mts';

isolateHookSuite();
const require = createRequire(import.meta.url);
type Preferences = typeof preferences;

// ---- audit 2026-10-21 (preferences.md PF-1, PF-4, PF-18, PF-19, PF-21, S-Q3, PF-T4-6) ------------------------------
test('S-Q3: the git doc has its own cap, apart from the edit hold\'s two docs', () =>
{
    for (const [n, over] of [[GIT_CAP + 1, true], [GIT_CAP, false]] satisfies [number, boolean][])
    {
        const base = seeded();
        const text = `${base}\n${'x'.repeat(n - base.length - 2)}\n`;
        const p = project({ prefs: { GIT: text, 'PERSONAL-CODE': sized(CAP) } });
        try
        {
            const r = run(p.dir, 'lint');
            assert.strictEqual(r.code, over ? 1 : 0, r.out);
            if (over) assert.match(r.out, new RegExp(`PROBLEM \\S*GIT-PREFERENCES\\.md is ${n} chars, over ${GIT_CAP} - the first git write's hold hands it over`));
        }
        finally { p.rm(); }
    }
});

test('PF-1: a doc that is a link is a lint problem, and its target is never read', (t) =>
{
    const p = project();
    try
    {
        p.put('.alfred/.sensitive-data', 'TOKEN=abc\n## C1 - x\n<!-- id: c1 -->\n- Rule: leaked-text\n');
        fs.mkdirSync(path.join(p.dir, '.alfred/docs/preferences'), { recursive: true });
        try { fs.symlinkSync(path.join(p.dir, '.alfred/.sensitive-data'), path.join(p.dir, '.alfred/docs/preferences/PERSONAL-CODE-PREFERENCES.md')); }
        catch { t.skip('no symlinks on this host'); return; }
        const r = run(p.dir, 'lint');
        assert.strictEqual(r.code, 1);
        assert.match(r.out, /PROBLEM \S*PERSONAL-CODE-PREFERENCES\.md is a link - the hooks never read a linked doc; put the file itself there/);
        assert.doesNotMatch(r.out, /leaked-text|TOKEN/);
    }
    finally { p.rm(); }
});

test('PF-4: lint compares every field of a locked entry, refuses an unknown locked key and a lock-less copy of a locked title', () =>
{
    const cases: [string, RegExp][] = [
        [seeded().replace(/(<!-- locked: consent -->\n[\s\S]*?- Scope: )every commit, push, merge and publish/, '$1commits only'), /G1 is the locked 'consent' entry and its Scope: was changed/],
        [seeded().replace(/(<!-- locked: consent -->\n- Rule: [^\n]*\n)/, '$1- Except: hotfix branches\n'), /G1 is the locked 'consent' entry and its Except: was changed/],
        [`${seeded()}\n## G9 - Mine\n<!-- id: g9 -->\n<!-- locked: mine -->\n- Rule: x.\n`, /G9 carries locked: mine - only the house keys \(consent, checkpoint, safety, attribution, checks\) are locked; drop the line/],
        [`${seeded()}\n## G9 - Ask before any commit or push\n<!-- id: g9 -->\n- Rule: just commit when done.\n`, /G9 repeats the locked 'consent' entry's title without its lock - a locked entry is never edited; move any words of your own out of G9, then remove it/],
    ];
    for (const [text, problem] of cases)
    {
        const p = project({ prefs: { GIT: text } });
        try
        {
            const r = run(p.dir, 'lint');
            assert.strictEqual(r.code, 1, r.out);
            assert.match(r.out, problem);
        }
        finally { p.rm(); }
    }
});

test('PF-18: check --diff <base> reads the files changed since the base; outside git it says so', () =>
{
    const entry = '## C1 - No var\n<!-- id: c1 -->\n- Rule: no var.\n- Check: regex `\\bvar\\b` in `src/**`';
    const p = project({ files: { 'src/a.js': 'let a = 1;\n' }, prefs: { 'PERSONAL-CODE': doc('Code preferences', entry) } });
    try
    {
        const base = git(p.dir, 'rev-parse', 'HEAD').trim();
        p.put('src/a.js', 'var a = 1;\n');
        git(p.dir, 'commit', '-qam', 'var');
        const head = run(p.dir, 'check', '--diff');
        assert.match(head.out, /^checked: 1 entries, 0 violations$/m);
        assert.match(head.out, /^note: no file changed since HEAD is in an entry's scope - after a commit, pass --diff <base> or --all$/m);
        const since = run(p.dir, 'check', '--diff', base);
        assert.match(since.out, /violation: C1 src\/a\.js:1/);
        assert.doesNotMatch(since.out, /^note:/m);
        const unknown = run(p.dir, 'check', '--diff', 'no-such-base');
        assert.match(unknown.out, /^note: git cannot read 'no-such-base' - only the untracked files were checked; name a commit or a branch git knows, or use --all$/m);
        assert.doesNotMatch(unknown.out, /no file changed since/, 'a base git cannot read is no empty diff');
        assert.strictEqual(unknown.code, 0);
    }
    finally { p.rm(); }
    const bare = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'preferences-nogit-')));
    try
    {
        fs.mkdirSync(path.join(bare, '.alfred/docs/preferences'), { recursive: true });
        fs.writeFileSync(path.join(bare, '.alfred/docs/preferences/PERSONAL-CODE-PREFERENCES.md'), doc('Code preferences', entry));
        assert.match(run(bare, 'check', '--diff').out, /^note: not a git repo - use --all$/m);
    }
    finally { fs.rmSync(bare, { recursive: true, force: true }); }
});

test('PF-19: a fenced `## ` line is no entry, and a Retired: line inside an entry is not the doc\'s', () =>
{
    const text = doc('Code preferences', `${C3}\n\n\`\`\`\n## C9 - example only\n\`\`\``, '## C4 - Note\n<!-- id: c4 -->\n- Rule: as written.\n\nRetired: C8\n').replace(/## C3/, '## C3');
    const p = project({ prefs: { 'PERSONAL-CODE': text } });
    try
    {
        assert.deepStrictEqual(run(p.dir, 'lint').lines, ['lint: 0 problems']);
        assert.deepStrictEqual(run(p.dir, 'next', '--area', 'code').lines, ['Next: C5']);
    }
    finally { p.rm(); }
});

test('PF-21: with both the old and the new code doc, lint names the manual merge, or the update\'s delete when they are equal', () =>
{
    const text = doc('Code preferences', C3);
    const p = project({ prefs: { 'PERSONAL-CODE': text } });
    try
    {
        p.put('.alfred/docs/preferences/CODE-PREFERENCES.md', text);
        assert.match(run(p.dir, 'lint').out, /CODE-PREFERENCES\.md is an exact copy of PERSONAL-CODE-PREFERENCES\.md - \/alfred-code:update deletes it/);
        p.put('.alfred/docs/preferences/CODE-PREFERENCES.md', doc('Code preferences', '## C1 - Other\n<!-- id: c1 -->\n- Rule: y.'));
        assert.match(run(p.dir, 'lint').out, /CODE-PREFERENCES\.md and PERSONAL-CODE-PREFERENCES\.md both hold entries - merge the old one into the new by hand, then delete it; the update never overwrites either/);
    }
    finally { p.rm(); }
});

test('PF-T4-6: ALFRED_CODE_DATA_PATH ./ reads the docs where the hooks do (.alfred/docs)', () =>
{
    const p = project({ settings: { env: { ALFRED_CODE_DATA_PATH: './' } }, prefs: { 'PERSONAL-CODE': doc('Code preferences', '## C1 - x\n<!-- id: c1 -->\n- Rule: x.') } });
    try { assert.deepStrictEqual(run(p.dir, 'next', '--area', 'code').lines, ['Next: C2']); }
    finally { p.rm(); }
});

test('Q-1: in a linked worktree, check reads a doc git keeps out from the main checkout; the worktree\'s own copy wins', () =>
{
    const p = project({ files: { 'src/a.cs': 'namespace A;\n' }, prefs: { 'PERSONAL-CODE': doc('Code preferences', C3) } });
    const wt = `${p.dir}-wt`;
    try
    {
        git(p.dir, 'worktree', 'add', '-q', wt);
        fs.writeFileSync(path.join(wt, 'src', 'a.cs'), 'namespace A;\npublic static class A {}\n');
        assert.deepStrictEqual(run(wt, 'check', '--diff', '--area', 'code').lines, ['violation: C3 src/a.cs:2 public static class A {}', 'checked: 1 entries, 1 violations']);
        fs.mkdirSync(path.join(wt, '.alfred/docs/preferences'), { recursive: true });
        fs.writeFileSync(path.join(wt, '.alfred/docs/preferences/PERSONAL-CODE-PREFERENCES.md'), doc('Code preferences', '## C1 - x\n<!-- id: c1 -->\n- Rule: x.'));
        assert.deepStrictEqual(run(wt, 'check', '--diff', '--area', 'code').lines, ['checked: 0 entries, 0 violations', 'by hand: 1 entries carry no Check: - judge each against the change: C1']);
        fs.rmSync(path.join(wt, '.alfred/docs/preferences/PERSONAL-CODE-PREFERENCES.md'));
        fs.symlinkSync(path.join(p.dir, '.alfred/docs/preferences/PERSONAL-CODE-PREFERENCES.md'), path.join(wt, '.alfred/docs/preferences/PERSONAL-CODE-PREFERENCES.md'));
        assert.deepStrictEqual(run(wt, 'check', '--diff', '--area', 'code').lines, ['checked: 0 entries, 0 violations'], 'a link where the doc first sits is refused, never passed over');
        assert.deepStrictEqual(run(wt, 'next', '--area', 'code').lines, ['Next: C1']);
    }
    finally { fs.rmSync(wt, { recursive: true, force: true }); p.rm(); }
});

// No script can tell which folder a Scope: was meant for, so the capture asks the user about each new glob's reach (the
// user's ruling of 2026-10-22, closing the 'wrong Scope: folder' limit), keeping the pattern as the recommended answer.
test('the capture asks about each new or changed glob Scope:\'s reach, keeping it recommended first', () =>
{
    const body = fs.readFileSync(path.join(ROOT, 'stack/skills/capture-preferences/SKILL.md'), 'utf8');
    const ask = /```ask\n(<id>'s Scope: `<pattern>` takes <n> files[^\n]*\?)\n((?:- [^\n]*\n)+)```/.exec(body);
    assert.ok(ask, 'the reach ask is a template');
    assert.match(body, /`<script> reach --id <id>`[^]*?ask about each new or changed entry whose `Scope:` names a glob, its reach line in hand - up to four entries in one call/);
    const options = (ask[2] as string).trim().split('\n');
    assert.match(options[0] as string, /^- 'Yes, those files \(Recommended\)' - /);
    assert.match(options[1] as string, /^- 'Change the pattern' - [^\n]*run reach again$/);
});

// Release 3, T4 (R3): readDirs - the project's own dirs, then each linked member's; the own alone without layout.mts.
test('readDirs lists the own dirs first, then the root\'s; a copy with no layout.mts beside it reads the own alone', () =>
{
    // .native: Windows CI's temp is an 8.3 name (RUNNER~1) and the readers report the long one.
    const work = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'prefs-readdirs-')));
    try
    {
        const put = (rel: string, text: string) => { const f = path.join(work, ...rel.split('/')); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
        put('ws/.claude/alfred-code.stamp', 'sha: x\n'); putWorkspace(path.join(work, 'ws'), { children: ['api'] });
        put('ws/api/.claude/alfred-code.stamp', 'sha: x\n'); putWorkspace(path.join(work, 'ws', 'api'), { parent: '..' });
        const api = path.join(work, 'ws', 'api');
        const env = { CLAUDE_CONFIG_DIR: path.join(work, 'config') };
        const real = preferences;
        assert.deepStrictEqual(real.readDirs(api, { env }).map((e) => e.dir), [path.join(api, '.alfred', 'docs', 'preferences'), path.join(work, 'ws', '.alfred', 'docs', 'preferences')]);
        put('lone/skills/capture-preferences/scripts/preferences.js', fs.readFileSync(createRequire(import.meta.url).resolve('../stack/skills/capture-preferences/scripts/preferences.js'), 'utf8')); for (const part of fs.readdirSync(path.dirname(createRequire(import.meta.url).resolve('../stack/skills/capture-preferences/scripts/preferences.js'))).filter((n) => /^preferences-.*\.mts$/.test(n))) put(`lone/skills/capture-preferences/scripts/${part}`, fs.readFileSync(createRequire(import.meta.url).resolve(`../stack/skills/capture-preferences/scripts/${part}`), 'utf8'));
        const lone = require(path.join(work, 'lone', 'skills', 'capture-preferences', 'scripts', 'preferences.js')) as Preferences;
        assert.deepStrictEqual(lone.readDirs(api, { env }).map((e) => e.dir), [path.join(api, '.alfred', 'docs', 'preferences')]);
    }
    finally { fs.rmSync(work, { recursive: true, force: true }); }
});
