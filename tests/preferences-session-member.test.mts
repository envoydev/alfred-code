// preferences-session-member.test.mts - a member project joined below the start project: the hold and the git doc per
// child, the member record and its marks.
import test from 'node:test';
import { isolateHookSuite, verdictOf, blockText } from '../scripts/hook-test-env.mts';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import * as preferencesHook from '../stack/hooks/preferences-session-command.mts';
import { PREFS, afterLead, bash, denied, edit, heldRead, heldText, joined, out, pathSecond, pre, reason, sid, start } from './preferences-session-fixture.mts';

isolateHookSuite({ ownTmp: true });
// Guard prompt classes (2026-12-03): the route blocks deny by default; this suite reads the ask mechanics, which guard level 'high' keeps (today's result).
process.env.ALFRED_CODE_GUARD_LEVEL = 'high';
delete process.env.CLAUDE_CODE_ENTRYPOINT; // the runner's own entrypoint never decides a case - the hold is made unattended too
const keyOfRel = (rel: string) => createHash('sha256').update(rel).digest('hex').slice(0, 12);

test('member: the first edit under a child is denied with the child\'s code docs and the path line, the retry passes', () =>
{
    const p = joined();
    try
    {
        const s = sid();
        const held = p.hook(edit('api/src/x.ts', s));
        assert.ok(denied(held), held.stdout);
        assert.ok(pathSecond(reason(held)), reason(held));
        assert.match(reason(held), /API-CODE/);
        assert.doesNotMatch(reason(held), /ROOT-CODE/);
        assert.ok(!denied(p.hook(edit('api/src/x.ts', s))));
    }
    finally { p.rm(); }
});

test('preferences-session: the hold denies in every mode with the docs pieces in its reason - a prompt would let a Yes run the change before the docs arrive (hooks audit 2026-11-29 B12-PS1)', () =>
{
    const p = joined();
    try
    {
        for (const mode of ['default', 'acceptEdits', 'dontAsk'])
        {
            const held = p.hook(edit('api/src/x.ts', sid(), { permission_mode: mode }));
            assert.strictEqual(verdictOf(held), 'deny', `${mode}: ${held.stdout}`);
            assert.match(blockText(held), /^Not asked - take this route instead: read the preferences this reason hands over, then repeat the call\n/, 'the route leads');
            assert.match(afterLead(blockText(held)), /^Before changing/, 'the reason opens with the hold, not the PATH line');
            assert.ok(pathSecond(afterLead(blockText(held))), 'the reason keeps the PATH line, ahead of the paths it governs');
            assert.match(blockText(held), /API-CODE/);
            assert.strictEqual(out(held).additionalContext, undefined, 'a deny carries no additionalContext');
        }
    }
    finally { p.rm(); }
});

test('member: an edit at the root first does not open the child\'s hold, and the child\'s does not open the root\'s', () =>
{
    const p = joined();
    try
    {
        const s = sid();
        assert.match(reason(p.hook(edit('src/app.ts', s))), /ROOT-CODE/);
        const child = p.hook(edit('api/src/x.ts', s));
        assert.ok(denied(child)); assert.match(reason(child), /API-CODE/);
        const t = sid();
        assert.ok(denied(p.hook(edit('api/src/x.ts', t))));
        const root = p.hook(edit('src/app.ts', t));
        assert.ok(denied(root)); assert.match(reason(root), /ROOT-CODE/); assert.doesNotMatch(reason(root), /Project api/);
    }
    finally { p.rm(); }
});

test('member: two children, one hold each', () =>
{
    const p = joined();
    try
    {
        const s = sid();
        assert.match(reason(p.hook(edit('api/src/x.ts', s))), /API-CODE/);
        const web = p.hook(edit('web/src/x.ts', s));
        assert.ok(pathSecond(reason(web), 'Project web - paths below are from web/.')); assert.match(reason(web), /WEB-CODE/);
        assert.ok(!denied(p.hook(edit('api/src/x.ts', s))));
    }
    finally { p.rm(); }
});

test('member: a git write inside the child is denied with the child\'s git doc, one at the root with the root\'s', () =>
{
    const p = joined();
    try
    {
        const s = sid();
        const child = p.hook(bash('git commit -m x', s, { cwd: path.join(p.root, 'api') }));
        assert.ok(denied(child)); assert.match(reason(child), /API-GIT/); assert.doesNotMatch(reason(child), /ROOT-GIT/);
        const root = p.hook(bash('git commit -m x', s));
        assert.ok(denied(root)); assert.match(reason(root), /ROOT-GIT/); assert.doesNotMatch(reason(root), /Project api/);
    }
    finally { p.rm(); }
});

test('member: from the root\'s folder, cd api && git commit and git -C api commit are held for the child', () =>
{
    const p = joined();
    try
    {
        for (const command of ['cd api && git commit -m x', 'git -C api commit -m x'])
        {
            const r = p.hook(bash(command, sid()));
            assert.ok(denied(r), command);
            assert.ok(pathSecond(reason(r)), command);
            assert.match(reason(r), /API-GIT/, command);
        }
    }
    finally { p.rm(); }
});

test('member: a shell edit of api/src/x from the root is held with the child\'s code docs, and after a cd into it', () =>
{
    const p = joined();
    try
    {
        for (const command of ['sed -i s/a/b/ api/src/x.ts', 'cd api/src && sed -i s/a/b/ x.ts'])
        {
            const r = p.hook(bash(command, sid()));
            assert.ok(denied(r), command); assert.match(reason(r), /API-CODE/, command); assert.doesNotMatch(reason(r), /ROOT-CODE/, command);
        }
    }
    finally { p.rm(); }
});

test('member: a command reaching two children is held once, for the first target\'s', () =>
{
    const p = joined();
    try
    {
        const s = sid();
        const r = p.hook(bash('sed -i s/a/b/ api/src/x.ts web/src/x.ts', s));
        assert.match(reason(r), /API-CODE/); assert.doesNotMatch(reason(r), /WEB-CODE/);
        assert.match(reason(p.hook(edit('web/src/x.ts', s))), /WEB-CODE/);
    }
    finally { p.rm(); }
});

test('member: a command that edits under a child and writes git elsewhere is the git call\'s', () =>
{
    const p = joined();
    try
    {
        const s = sid();
        const root = p.hook(bash('sed -i s/a/b/ api/src/x.ts && git commit -am x', s));
        assert.ok(denied(root)); assert.match(reason(root), /ROOT-GIT/);
        assert.doesNotMatch(reason(root), /Project api|API-CODE/);
        assert.equal(reason(root), reason(p.hook(bash('sed -i s/a/b/ api/src/x.ts && git commit -am x', sid()), { ALFRED_CODE_WORKSPACE: '0' })));
        assert.match(reason(p.hook(edit('api/src/x.ts', s))), /API-CODE/);
        const t = sid();
        const api = p.hook(bash('git -C api commit -m x && sed -i s/a/b/ web/src/x.ts', t));
        assert.ok(pathSecond(reason(api))); assert.match(reason(api), /API-GIT/); assert.doesNotMatch(reason(api), /WEB-CODE/);
        assert.match(reason(p.hook(edit('web/src/x.ts', t))), /WEB-CODE/);
    }
    finally { p.rm(); }
});

test('member: a command the reader cannot place runs as today', () =>
{
    const p = joined();
    try
    {
        for (const command of ['node build.js', 'sed -i s/a/b/ "$F"'])
            assert.deepStrictEqual(out(p.hook(bash(command, sid()))), out(p.hook(bash(command, sid()), { ALFRED_CODE_WORKSPACE: '0' })), command);
    }
    finally { p.rm(); }
});

test('member: a child with no preferences folder is held once with the root\'s docs', () =>
{
    const p = joined({ apiPrefs: false });
    try
    {
        const s = sid();
        const r = p.hook(edit('api/src/x.ts', s));
        assert.ok(pathSecond(reason(r))); assert.match(reason(r), /ROOT-CODE/);
        assert.ok(!denied(p.hook(edit('api/src/x.ts', s))));
        assert.match(reason(p.hook(edit('src/app.ts', s))), /ROOT-CODE/, 'the root\'s own hold is still unopened');
    }
    finally { p.rm(); }
});

test('member: the record carries -m-<key> and sits in the start project\'s state folder', () =>
{
    const p = joined();
    try
    {
        const s = sid();
        p.hook(edit('api/src/x.ts', s));
        assert.ok(p.exists(`.alfred/state/sessions/preferences-${s}-main-m-${keyOfRel('api')}.json`));
        assert.ok(!p.exists('api/.alfred/state'));
    }
    finally { p.rm(); }
});

test('member: a call under the child reads the run marks from the start\'s record', () =>
{
    const p = joined();
    try
    {
        const s = sid();
        assert.ok(heldRead(p.hook(pre('Skill', { skill: 'review-code' }, s))));
        const r = p.hook(pre('Read', { file_path: path.join(p.root, 'api', 'src', 'x.ts') }, s));
        assert.ok(heldRead(r), r.stdout); assert.match(heldText(r), /API-CODE/);
        const rec = JSON.parse(p.read(`.alfred/state/sessions/preferences-${s}-main-m-${keyOfRel('api')}.json`));
        assert.strictEqual(rec.run, undefined);
    }
    finally { p.rm(); }
});

test('member: a clear start drops the member\'s record, a compact start only its push mark, a resume keeps it', () =>
{
    const p = joined();
    try
    {
        const key = keyOfRel('api');
        // The hook keys the temp twin by the root it resolves - the long name where Windows hands a short one (CI's RUNNER~1)
        const home = createHash('sha1').update(fs.realpathSync.native(p.root)).digest('hex').slice(0, 12);
        const put = (s: string) =>
        {
            const state = path.join(p.root, `.alfred/state/sessions/preferences-${s}-main-m-${key}.json`);
            const twin = path.join(os.tmpdir(), `alfred-code-preferences-${home}-${s}-main-m-${key}.json`);
            for (const f of [state, twin]) { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, '{}'); }
            return [state, twin];
        };
        const c = sid();
        const cleared = put(c);
        p.hook(start(c, 'clear'));
        assert.deepStrictEqual(cleared.filter((f) => fs.existsSync(f)), [], 'a clear start drops the record');
        // A4: a compact start keeps the member's read marks and drops only the push mark, so the entry pieces ride again
        const m = sid();
        const marked = put(m);
        for (const f of marked) fs.writeFileSync(f, JSON.stringify({ entered: true, 'PERSONAL-CODE': true }));
        p.hook(start(m, 'compact'));
        for (const f of marked) assert.deepStrictEqual(JSON.parse(fs.readFileSync(f, 'utf8')), { 'PERSONAL-CODE': true }, 'the compact start keeps the read marks only');
        p.hook(start(m, 'compact'));
        for (const f of marked) assert.deepStrictEqual(JSON.parse(fs.readFileSync(f, 'utf8')), { 'PERSONAL-CODE': true }, 'a second compact start changes nothing');
        const s = sid();
        const kept = put(s);
        p.hook(start(s, 'resume'));
        assert.deepStrictEqual(kept.filter((f) => fs.existsSync(f)), kept);
        fs.rmSync(path.join(p.root, PREFS), { recursive: true, force: true });
        const t = sid();
        const gone = put(t);
        p.hook(start(t, 'clear'));
        assert.deepStrictEqual(gone.filter((f) => fs.existsSync(f)), [], 'with no docs left a clear start still drops it');
        for (const f of [...kept, ...marked]) fs.rmSync(f, { force: true });
    }
    finally { p.rm(); }
});

test('member: a child that leaves the hook out is not held', () =>
{
    const p = joined();
    try
    {
        p.write('api/.claude/settings.json', JSON.stringify({ env: { ALFRED_CODE_HOOKS_OFF: 'preferences-session' } }));
        const s = sid();
        assert.strictEqual(p.hook(edit('api/src/x.ts', s)).stdout, '');
        assert.match(reason(p.hook(edit('src/app.ts', s))), /ROOT-CODE/);
    }
    finally { p.rm(); }
});

test('member: a seat in a worktree of the root\'s repository editing the child\'s file is held with the child\'s docs', () =>
{
    const p = joined({ apiRepo: false });
    try
    {
        const g = (...args: string[]) => { const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { cwd: p.root, encoding: 'utf8' }); assert.strictEqual(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`); };
        g('add', '-A', '--', '.', ':!web'); g('commit', '-q', '-m', 'x'); // web/ is a repository of its own with no commit
        g('worktree', 'add', '-q', '.claude/worktrees/w1');
        const file = path.join(p.root, '.claude', 'worktrees', 'w1', 'api', 'src', 'y.ts');
        const own = preferencesHook.ownerOf({ tool_name: 'Edit', tool_input: { file_path: file }, cwd: p.root }, p.root);
        assert.ok(own, 'the edit has an owner');
        assert.strictEqual(own.file, path.join(fs.realpathSync.native(p.root), 'api', 'src', 'y.ts'));   // the long name on CI's RUNNER~1
        const r = p.hook(edit(file, sid(), { agent_id: 'seat1', agent_type: 'web-angular-implementer' }));
        assert.ok(denied(r), r.stdout); assert.match(reason(r), /API-CODE/);
    }
    finally { p.rm(); }
});

test('member: a target in the start chain, outside the workspace and in an unjoined project replies as today', () =>
{
    const p = joined();
    try
    {
        p.write('loose/.claude/alfred-code.stamp', 'sha: x\n');
        p.write('loose/src/x.ts', 'x\n');
        for (const file of ['src/app.ts', path.join(os.tmpdir(), 'elsewhere.ts'), 'loose/src/x.ts'])
            assert.deepStrictEqual(out(p.hook(edit(file, sid()))), out(p.hook(edit(file, sid()), { ALFRED_CODE_WORKSPACE: '0' })), file);
    }
    finally { p.rm(); }
});

test('member: a Cursor payload under a child prints nothing; a garbage member record holds once more and does not throw', () =>
{
    const p = joined();
    try
    {
        assert.strictEqual(p.hook(edit('api/src/x.ts', sid(), { cursor_version: '1.7.0' })).stdout, '');
        const s = sid();
        p.write(`.alfred/state/sessions/preferences-${s}-main-m-${keyOfRel('api')}.json`, '{');
        const r = p.hook(edit('api/src/x.ts', s));
        assert.strictEqual(r.status, 0, r.stderr); assert.ok(denied(r)); assert.match(reason(r), /API-CODE/);
    }
    finally { p.rm(); }
});

test('W4.2: a pathless MCP call in a member gets the member\'s preferences', () =>
{
    const p = joined();
    try
    {
        const member = path.join(fs.realpathSync.native(p.root), 'api');
        const call = (cwd: string) => preferencesHook.ownerOf({ tool_name: 'mcp__x__y', tool_input: {}, cwd }, p.root);
        assert.strictEqual(call(member)?.member?.rel, 'api', 'cwd in the member names the member');
        assert.strictEqual(call(path.join(member, 'src'))?.member?.rel, 'api', 'a folder inside the member too');
        assert.strictEqual(call(p.root)?.member, null, 'cwd at the root names no member');
        assert.strictEqual(preferencesHook.ownerOf({ tool_name: 'Edit', tool_input: { file_path: path.join(member, 'src', 'x.ts') }, cwd: p.root }, p.root)?.member?.rel, 'api', 'a path still wins over the cwd');
    }
    finally { p.rm(); }
});

test('member: a move, a copy and an LSP call belong to the member their paths are in', () =>
{
    const p = joined();
    try
    {
        const at = (rel: string) => path.join(p.root, rel);
        const fsCall = (tool: string, source: string, destination: string, cwd = p.root) => pre(`mcp__filesystem__${tool}`, { source: at(source), destination: at(destination) }, sid(), { cwd });
        const moved = reason(p.hook(fsCall('move_file', 'api/src/a.ts', 'api/src/b.ts')));
        assert.match(moved, /API-CODE/, 'a move inside the member, from the root');
        assert.match(moved, /Before changing src\/b\.ts/, 'and it names the path');
        assert.match(reason(p.hook(fsCall('copy_file', 'src/a.ts', 'api/src/b.ts'))), /API-CODE/, 'a copy into the member');
        const out = reason(p.hook(fsCall('move_file', 'src/a.ts', 'src/b.ts', at('api'))));
        assert.match(out, /ROOT-CODE/, 'a move at the root, from the member');
        assert.doesNotMatch(out, /API-CODE/);
        const read = p.hook(pre('LSP', { operation: 'documentSymbol', filePath: at('api/src/a.ts') }, sid(), { agent_id: 'v1', agent_type: 'alfred-code:aspnet-verifier' }));
        assert.match(heldText(read), /API-CODE/, 'a judge\'s LSP call in the member');
    }
    finally { p.rm(); }
});
