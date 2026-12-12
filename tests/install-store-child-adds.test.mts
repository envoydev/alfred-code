// install-store suite, part 'child-adds' - the setup the parts share is in install-store-fixture.mts.
import assert from 'node:assert';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import * as stamp from '../scripts/install/stamp-command.mts';
import * as workspace from '../scripts/install/workspace.mts';
import { POSIX_ONLY, outAt, present, stepAt } from '../scripts/seed-sandbox.mts';
import { COPY, stampOf, store, claude, lstat, lineOf, lineIn, KID_SEL, gitInit, child, joinTo, joinApi, linkOf, OWN_PICK, inRoot } from './install-store-fixture.mts';

const localOf = (dir: string): { skillOverrides?: unknown } => { try { return JSON.parse(fs.readFileSync(path.join(dir, '.claude', 'settings.local.json'), 'utf8')); } catch { return {}; } };
const ROOT_TWO = `${KID_SEL}skill ${OWN_PICK}\n`;
test('child: an ignored root skill is not linked and gets no row', POSIX_ONLY, () =>
{
    const { outs, steps } = child([
        { at: '.', sel: ROOT_TWO },
        { at: 'api', sel: ROOT_TWO, before: joinApi, after: (ws) => linkOf(path.join(ws, 'api'), 'skills', 'javascript') },
        { at: 'api', act: 'update', before: (ws) =>
        {
            assert.ok(workspace.writeWorkspace(path.join(ws, 'api'), (m) => workspace.addIgnore(m, 'skill', 'javascript')).ok);
        }, after: (ws) => ({ js: lstat(claude(path.join(ws, 'api'), 'skills', 'javascript')), npm: linkOf(path.join(ws, 'api'), 'skills', OWN_PICK), over: localOf(path.join(ws, 'api')).skillOverrides }) },
    ]);
    assert.ok(stepAt(steps, 1), outAt(outs, 1));
    assert.strictEqual(stepAt(steps, 2).js, null, outAt(outs, 2));
    assert.ok(stepAt(steps, 2).npm, 'the root\'s other skill stays linked');
    assert.strictEqual(stepAt(steps, 2).over, undefined);
});
test('child: a sibling\'s pick held at the root is never linked in another child, and gets no row there', POSIX_ONLY, () =>
{
    const { outs, steps } = child([
        { at: '.' },
        { at: 'api', sel: ROOT_TWO, before: joinApi, after: (ws) => linkOf(path.join(ws, 'api'), 'skills', OWN_PICK) },
        { at: 'web', before: joinTo('web'), after: (ws) => ({ link: lstat(claude(path.join(ws, 'web'), 'skills', OWN_PICK)), js: linkOf(path.join(ws, 'web'), 'skills', 'javascript'), over: localOf(path.join(ws, 'web')).skillOverrides }) },
    ], { prepare: (ws) => gitInit(path.join(ws, 'web')) });
    assert.ok(stepAt(steps, 1), outAt(outs, 1));
    assert.strictEqual(stepAt(steps, 2).link, null, outAt(outs, 2));
    assert.ok(stepAt(steps, 2).js, outAt(outs, 2));
    assert.strictEqual(stepAt(steps, 2).over, undefined);
});
test('child: a skill the root adds later is linked by the root\'s run alone, never in a child that ignores it or one not yet moved', POSIX_ONLY, () =>
{
    const { outs, steps } = child([
        { at: '.' },
        { at: 'api', before: joinApi },
        { at: 'web', before: (ws) => { joinTo('web')(ws); assert.ok(workspace.writeWorkspace(path.join(ws, 'web'), (m) => workspace.addIgnore(m, 'skill', OWN_PICK)).ok); } },
        { at: 'old', before: joinTo('old'), after: (ws) => { const f = stampOf(path.join(ws, 'old')); fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace(/^links:.*\n/m, '')); } },
        { at: '.', act: 'update', args: ['--add', `skill ${OWN_PICK}`], after: (ws) => ({
            api: linkOf(path.join(ws, 'api'), 'skills', OWN_PICK), web: lstat(claude(path.join(ws, 'web'), 'skills', OWN_PICK)), old: lstat(claude(path.join(ws, 'old'), 'skills', OWN_PICK)),
            apiLine: lineOf(fs.readFileSync(stampOf(path.join(ws, 'api')), 'utf8'), 'links'), oldLine: lineOf(fs.readFileSync(stampOf(path.join(ws, 'old')), 'utf8'), 'links'),
        }) },
    ], { prepare: (ws) => { gitInit(path.join(ws, 'web')); gitInit(path.join(ws, 'old')); } });
    const got = stepAt(steps, 4);
    assert.ok(got.api && !got.api.includes(`${path.sep}api${path.sep}`), outAt(outs, 4));
    assert.match(present(got.apiLine, 'the api links line'), new RegExp(`skills/${OWN_PICK}=symlink`));
    assert.strictEqual(got.web, null, outAt(outs, 4));
    assert.strictEqual(got.old, null);
    assert.strictEqual(got.oldLine, null, 'no links line is written into a child not yet moved');
    assert.doesNotMatch(outAt(outs, 4), /\bold\b.*link/);
});
const ownStore = (dir: string, kind: string): string[] => { try { return fs.readdirSync(store(dir, kind)).sort(); } catch { return []; } };
const planSkills = (out: string) => (out.split('\n').find((l) => l.startsWith('plan skills:')) || '');
test('child: released by its root\'s uninstall or leaving, it holds each item it linked as its own, linked there', POSIX_ONLY, () =>
{
    const inOwn = (dir: string, name: string) => { const l = linkOf(dir, 'skills', name); return l !== null && fs.existsSync(store(dir, 'skills')) && l.startsWith(fs.realpathSync.native(store(dir, 'skills'))) && fs.existsSync(path.join(l, 'SKILL.md')); };
    const { outs, steps } = child([
        { at: '.' },
        { at: 'api', before: joinApi },
        { at: 'web', before: joinTo('web') },
        { at: 'web', act: 'update', args: ['--print-plan'], before: (ws, work) => assert.ok(workspace.applyRole(path.join(ws, 'web'), 'leave:standalone', { env: { CLAUDE_CONFIG_DIR: path.join(work, 'acct') } }).ok),
            after: (ws) => ({ js: inOwn(path.join(ws, 'web'), 'javascript'), own: ownStore(path.join(ws, 'web'), 'skills') }) },
        { at: '.', act: 'uninstall', after: (ws) => ({ js: inOwn(path.join(ws, 'api'), 'javascript'), root: fs.existsSync(store(ws, 'skills', 'javascript')) }) },
        { at: 'api', act: 'update', args: ['--print-plan'] },
    ], { prepare: (ws) => gitInit(path.join(ws, 'web')) });
    assert.ok(stepAt(steps, 3).js, outAt(outs, 3));
    assert.ok(stepAt(steps, 3).own.includes('javascript'));
    assert.match(planSkills(outAt(outs, 3)), /\bjavascript\b/);
    assert.ok(stepAt(steps, 4).js, outAt(outs, 4));
    assert.strictEqual(stepAt(steps, 4).root, false, 'the root\'s store item went with its uninstall');
    assert.match(planSkills(outAt(outs, 5)), /\bjavascript\b/, outAt(outs, 5));
});
test('child: its own uninstall leaves no stack skill in its .claude or its store, and the root\'s store as it was', POSIX_ONLY, () =>
{
    const { outs, steps } = child([
        { at: '.' },
        { at: 'api', sel: ROOT_TWO, before: joinApi },
        { at: 'api', act: 'uninstall', after: (ws) => ({ claude: (() => { try { return fs.readdirSync(claude(path.join(ws, 'api'), 'skills')); } catch { return []; } })(), own: ownStore(path.join(ws, 'api'), 'skills'), root: ownStore(ws, 'skills') }) },
    ]);
    assert.deepStrictEqual(stepAt(steps, 2).claude, [], outAt(outs, 2));
    assert.deepStrictEqual(stepAt(steps, 2).own, []);
    assert.ok(stepAt(steps, 2).root.includes('javascript') && stepAt(steps, 2).root.includes(OWN_PICK), 'the root still holds its items and the member\'s pick until its own next run');
});
test('child: an add the root\'s own stamp write overwrote is recorded again at the root\'s next run, its file kept', POSIX_ONLY, () =>
{
    const { outs, steps } = child([
        { at: '.' },
        { at: 'api', sel: ROOT_TWO, before: joinApi, after: (ws) =>
        {
            // The root's run read its members before the add and wrote its stamp after it: neither line names the add.
            const f = stampOf(ws);
            fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace(/^member-picks:.*\n/m, '').replace(new RegExp(`(^library-skills:.*?),?${OWN_PICK}=[0-9a-f]{64}`, 'm'), '$1'));
        } },
        { at: '.', act: 'update', after: (ws) => ({ text: fs.readFileSync(stampOf(ws), 'utf8'), item: fs.existsSync(store(ws, 'skills', `${OWN_PICK}/SKILL.md`)) }) },
    ]);
    assert.ok(stepAt(steps, 2).item, outAt(outs, 2));
    assert.strictEqual(lineOf(stepAt(steps, 2).text, 'member-picks'), `skill/${OWN_PICK}`);
    assert.match(lineIn(stepAt(steps, 2).text, 'library-skills'), new RegExp(`(^|,)${OWN_PICK}=`));
});
test('addToStore: two adds of one item at once leave it once in the store and once on member-picks', POSIX_ONLY, async () =>
{
    const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'add-two-')));
    try
    {
        fs.mkdirSync(path.join(root, '.claude'), { recursive: true });
        fs.writeFileSync(stampOf(root), 'picked-skills: \nlibrary-skills: \n');
        const script = path.join(root, 'add.js');
        fs.writeFileSync(script, `const ws = require(${JSON.stringify(createRequire(import.meta.url).resolve('../scripts/install/workspace.mts'))});
const fs = require('node:fs'); const path = require('node:path');
const copy = (dir) => { fs.mkdirSync(path.join(dir, 'npm')); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100); fs.writeFileSync(path.join(dir, 'npm', 'SKILL.md'), process.argv[3]); };
process.stdout.write(ws.addToStore({ root: process.argv[2], kind: 'skills', name: 'npm', copy }));\n`);
        const run = (tag: string) => new Promise<string>((done) =>
        {
            const p = spawn(process.execPath, [script, root, tag]);
            let out = '';
            p.stdout.on('data', (d) => { out += d; });
            p.on('close', () => done(out));
        });
        assert.deepStrictEqual((await Promise.all([run('a'), run('b')])).sort(), ['added', 'present']);
        assert.deepStrictEqual(fs.readdirSync(store(root, 'skills')), ['npm']);
        assert.strictEqual(lineOf(fs.readFileSync(stampOf(root), 'utf8'), 'member-picks'), 'skill/npm');
    }
    finally { fs.rmSync(root, { recursive: true, force: true }); }
});
test('child: on the copy route it links the root\'s agent files and skills, and its own agent pick goes to the root\'s store', POSIX_ONLY, () =>
{
    const SEL = `${KID_SEL}agent evidence-gatherer\n`;
    const { outs, steps } = child([
        { at: '.', sel: SEL, env: COPY },
        { at: 'api', sel: `${SEL}agent wpf-verifier\n`, env: COPY, before: joinApi, after: (ws) =>
        {
            const kid = path.join(ws, 'api');
            const real = (kind: string, name: string) => { const st = lstat(claude(kid, kind, name)); return st && st.isSymbolicLink() ? fs.realpathSync.native(claude(kid, kind, name)) : null; };
            return { eg: real('agents', 'evidence-gatherer'), wpf: real('agents', 'wpf-verifier'), js: real('skills', 'javascript'), kidStore: ownStore(kid, 'agents'), root: fs.readFileSync(stampOf(ws), 'utf8') };
        } },
        { at: 'api', act: 'update', env: COPY },
    ]);
    const got = stepAt(steps, 1);
    const inRoot = (p: string | null) => p !== null &&  !p.includes(`${path.sep}api${path.sep}`) && p.includes(path.join('.alfred', 'stack'));
    assert.ok(inRoot(got.eg) && inRoot(got.wpf) && inRoot(got.js), outAt(outs, 1));
    assert.deepStrictEqual(got.kidStore, []);
    assert.match(lineIn(got.root, 'member-picks'), /^agent\/wpf-verifier,skill\/csharp(,|$)/, 'the seat and the skills it requires');
    assert.match(lineIn(got.root, 'managed-files'), /(^|,)agents\/wpf-verifier\.md=/);
    assert.match(outAt(outs, 2), /workspace: from \.\. - 0 added, 0 dropped/);
});
