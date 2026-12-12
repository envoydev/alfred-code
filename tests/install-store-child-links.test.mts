// install-store suite, part 'child-links' - the setup the parts share is in install-store-fixture.mts.
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { hashItem } from '../scripts/install/library.mts';
import * as stamp from '../scripts/install/stamp-command.mts';
import * as workspace from '../scripts/install/workspace.mts';
import { POSIX_ONLY, outAt, present, stepAt } from '../scripts/seed-sandbox.mts';
import { COPY, stampOf, store, claude, lstat, lineOf, lineIn, KID_SEL, child, joinApi, linkOf, OWN_PICK, inRoot } from './install-store-fixture.mts';

test('child: its --print-plan lists the skills it links, the root\'s and its own pick', POSIX_ONLY, () =>
{
    const { outs } = child([
        { at: '.' },
        { at: 'api', sel: `${KID_SEL}skill ${OWN_PICK}\n`, before: joinApi },
        { at: 'api', act: 'update', args: ['--print-plan'] },
    ]);
    const plan = outAt(outs, 2).split('\n').find((l) => l.startsWith('plan skills:')) || '';
    assert.match(plan, /\bjavascript\b/, outAt(outs, 2));
    assert.match(plan, new RegExp(`\\b${OWN_PICK}\\b`), outAt(outs, 2));
});
const acct = (work: string) => ({ CLAUDE_CONFIG_DIR: path.join(work, 'acct') });
const kidState = (ws: string) => { const kid = path.join(ws, 'api'); return { js: linkOf(kid, 'skills', 'javascript'), npm: linkOf(kid, 'skills', OWN_PICK), stamp: fs.readFileSync(stampOf(kid), 'utf8'), kidStore: fs.existsSync(store(kid, 'skills')) ? fs.readdirSync(store(kid, 'skills')) : [], rootStore: fs.existsSync(store(ws, 'skills')) ? fs.realpathSync.native(store(ws, 'skills')) : null }; };
test('child: a run whose parent read-back is in doubt keeps every link and its own pick', POSIX_ONLY, () =>
{
    const { outs, steps } = child([
        { at: '.' },
        { at: 'api', sel: `${KID_SEL}skill ${OWN_PICK}\n`, before: joinApi },
        { at: 'api', act: 'update', before: (ws, work) => fs.writeFileSync(path.join(work, 'blind.json'), '{"blind":true}'), args: (ws, work) => ['--parent-plan', path.join(work, 'blind.json')], after: kidState },
    ]);
    const got = stepAt(steps, 2);
    assert.ok(got.js && got.npm, outAt(outs, 2));
    assert.match(lineIn(got.stamp, 'own-picks'), new RegExp(`skill/${OWN_PICK}`));
    assert.match(lineIn(got.stamp, 'picked-skills'), /(^|,)javascript(,|$)/);
});
test('child: a run with the workspace switched off keeps every link it made', POSIX_ONLY, () =>
{
    const { outs, steps } = child([
        { at: '.' },
        { at: 'api', sel: `${KID_SEL}skill ${OWN_PICK}\n`, before: joinApi },
        { at: 'api', act: 'update', env: { ALFRED_CODE_WORKSPACE: '0' }, after: kidState },
    ]);
    const got = stepAt(steps, 2);
    assert.ok(inRoot(got, got.js) && inRoot(got, got.npm), outAt(outs, 2));
    assert.deepStrictEqual(got.kidStore, []);
});
test('child: unlisted, then its root uninstalled, it keeps its picks as items of its own store', POSIX_ONLY, () =>
{
    const { outs, steps } = child([
        { at: '.' },
        { at: 'api', sel: `${KID_SEL}skill ${OWN_PICK}\n`, before: joinApi },
        { at: '.', act: 'uninstall', before: (ws) => assert.ok(workspace.writeWorkspace(ws, (m) => workspace.removeChild(m, 'api')).ok) },
        { at: 'api', act: 'update', after: kidState },
    ]);
    const got = stepAt(steps, 3);
    assert.ok(got.js && got.npm && got.js.includes(`${path.sep}api${path.sep}`) && got.npm.includes(`${path.sep}api${path.sep}`), outAt(outs, 3));
    assert.ok(['javascript', OWN_PICK].every((n) => got.kidStore.includes(n)), got.kidStore.join(','));
    assert.match(lineIn(got.stamp, 'picked-skills'), new RegExp(`(^|,)${OWN_PICK}(,|$)`));
});
test('root: a run with the workspace switched off keeps its members\' picks in its store', POSIX_ONLY, () =>
{
    const { outs, steps } = child([
        { at: '.' },
        { at: 'api', sel: `${KID_SEL}skill ${OWN_PICK}\n`, before: joinApi },
        { at: '.', act: 'update', env: { ALFRED_CODE_WORKSPACE: '0' }, after: (ws) => ({ ...kidState(ws), root: fs.readFileSync(stampOf(ws), 'utf8') }) },
    ]);
    const got = stepAt(steps, 2);
    assert.ok(inRoot(got, got.npm), outAt(outs, 2));
    assert.strictEqual(lineOf(got.root, 'member-picks'), `skill/${OWN_PICK}`);
});
test('child: on the copy route its move to the project scope copies the root\'s items and leaves the root\'s store as it was', POSIX_ONLY, () =>
{
    // The move names git versioning: the root's `local` would hide .claude at project scope too (the agent-folder pass), and links stay.
    const mark = (ws: string) => [store(ws, 'skills', 'javascript/SKILL.md'), store(ws, 'agents', 'evidence-gatherer.md')];
    const { outs, steps } = child([
        { at: '.', env: COPY, sel: `${KID_SEL}agent evidence-gatherer\n` },
        { at: 'api', before: joinApi, env: COPY, sel: `${KID_SEL}agent evidence-gatherer\n` },
        { at: 'api', act: 'update', env: COPY, args: ['--scope', 'project', '--docs-versioning', 'git'], before: (ws) => mark(ws).forEach((f) => fs.appendFileSync(f, '\nroot-mark\n')),
            after: (ws) => ({ root: mark(ws).map((f) => fs.readFileSync(f, 'utf8').includes('root-mark')), kid: lstat(claude(path.join(ws, 'api'), 'skills', 'javascript')) }) },
    ]);
    assert.deepStrictEqual(stepAt(steps, 2).root, [true, true], outAt(outs, 2));
    const kid = present(stepAt(steps, 2).kid, 'the child skill');
    assert.ok(kid.isDirectory() && !kid.isSymbolicLink());
});
test('child: a leave that fails on the root\'s lock leaves every link pointing at the root', POSIX_ONLY, () =>
{
    const { steps } = child([
        { at: '.' },
        { at: 'api', before: joinApi, after: (ws) =>
        {
            const lock = present(workspace.locate(ws).lock, 'the root\'s workspace lock');
            fs.mkdirSync(path.dirname(lock), { recursive: true });
            fs.writeFileSync(lock, String(process.pid));
            const left = workspace.applyRole(path.join(ws, 'api'), 'leave:standalone', { env: acct(path.dirname(ws)) });
            fs.unlinkSync(lock);
            return { left, ...kidState(ws) };
        } },
    ]);
    const got = stepAt(steps, 1);
    assert.strictEqual(got.left.ok, false);
    assert.ok(inRoot(got, got.js), got.js ?? undefined);
    assert.deepStrictEqual(got.kidStore, []);
});
test('child: its install links the root\'s skills, holds no copy of them, and its own pick goes to the root\'s store', POSIX_ONLY, () =>
{
    const { outs, steps } = child([
        { at: '.' },
        { at: 'api', sel: `${KID_SEL}skill ${OWN_PICK}\n`, before: joinApi, after: (ws) => ({ js: linkOf(path.join(ws, 'api'), 'skills', 'javascript'), npm: linkOf(path.join(ws, 'api'), 'skills', OWN_PICK), kidStore: fs.existsSync(store(path.join(ws, 'api'), 'skills')) && fs.readdirSync(store(path.join(ws, 'api'), 'skills')), root: fs.readFileSync(stampOf(ws), 'utf8'), kid: fs.readFileSync(stampOf(path.join(ws, 'api')), 'utf8') }) },
        { at: 'api', act: 'update' },
        { at: '.', act: 'update', after: (ws) => fs.readFileSync(stampOf(ws), 'utf8') },
    ]);
    const got = stepAt(steps, 1);
    assert.ok(got.js && got.js.endsWith(path.join('.alfred', 'stack', 'skills', 'javascript')) && !got.js.includes(`${path.sep}api${path.sep}`), outAt(outs, 1));
    assert.ok(got.npm && got.npm.endsWith(path.join('.alfred', 'stack', 'skills', OWN_PICK)) && !got.npm.includes(`${path.sep}api${path.sep}`), outAt(outs, 1));
    assert.deepStrictEqual(got.kidStore || [], [], 'the child keeps no stack copy of its own');
    assert.match(outAt(outs, 1), new RegExp(`store: skills/${OWN_PICK} added to \\.\\./?\\.alfred/stack|store: skills/${OWN_PICK} added to `));
    assert.strictEqual(lineOf(got.root, 'member-picks'), `skill/${OWN_PICK}`);
    assert.match(lineIn(got.root, 'library-skills'), new RegExp(`(^|,)${OWN_PICK}=`));
    assert.match(lineIn(got.kid, 'own-picks'), new RegExp(`skill/${OWN_PICK}`));
    assert.match(outAt(outs, 2), /workspace: from \.\. - 0 added, 0 dropped/);
    for (const key of ['library-skills', 'member-picks']) assert.strictEqual(lineOf(stepAt(steps, 3), key), lineOf(got.root, key), `the root's next run keeps the ${key} the child's add wrote`);
});
test('child: an inherited skill the child edited stays in its own store, linked from there', POSIX_ONLY, () =>
{
    const { outs, steps } = child([
        { at: '.', args: [], env: {} },
        { at: 'api', before: (ws) => { joinApi(ws); }, after: (ws) => linkOf(path.join(ws, 'api'), 'skills', 'javascript') },
        { at: 'api', act: 'update', before: (ws) =>
        {
            // The child's copy from an older release, edited by hand: put back as a real folder with its stamped hash.
            const kid = path.join(ws, 'api');
            fs.unlinkSync(claude(kid, 'skills', 'javascript'));
            fs.cpSync(store(ws, 'skills', 'javascript'), claude(kid, 'skills', 'javascript'), { recursive: true });
            const file = stampOf(kid);
            const h = hashItem(claude(kid, 'skills', 'javascript'));
            fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace(/^library-skills: ?(.*)$/m, (l, v) => `library-skills: ${[v, `javascript=${h}`].filter(Boolean).join(',')}`).replace(/^links:.*\n/m, ''));
            fs.appendFileSync(path.join(claude(kid, 'skills', 'javascript'), 'SKILL.md'), '\nedited here\n');
        }, after: (ws) => { const link = linkOf(path.join(ws, 'api'), 'skills', 'javascript'); return { link, text: link && fs.readFileSync(path.join(link, 'SKILL.md'), 'utf8'), rootText: fs.readFileSync(path.join(store(ws, 'skills', 'javascript'), 'SKILL.md'), 'utf8') }; } },
    ]);
    assert.ok(stepAt(steps, 1), outAt(outs, 1));
    assert.ok(stepAt(steps, 2).link?.includes(path.join('api', '.alfred', 'stack', 'skills', 'javascript')), outAt(outs, 2));
    assert.ok(present(stepAt(steps, 2).text, 'the edited text').includes('edited here'));
    assert.match(outAt(outs, 2), /!! skill kept: javascript - linked from above, but edited here/);
    assert.ok(!stepAt(steps, 2).rootText.includes('edited here'), 'the root\'s store keeps the stack\'s text');
});
test('child: a root locked by another run leaves the add for the next run, the pick a real item in the child\'s store', POSIX_ONLY, () =>
{
    const { outs, steps } = child([
        { at: '.' },
        { at: 'api', sel: `${KID_SEL}skill ${OWN_PICK}\n`, before: (ws) => { joinApi(ws); fs.writeFileSync(path.join(ws, '.alfred', 'workspace.lock'), String(process.pid)); },
            after: (ws) => { fs.rmSync(path.join(ws, '.alfred', 'workspace.lock'), { force: true }); return linkOf(path.join(ws, 'api'), 'skills', OWN_PICK); } },
        { at: 'api', act: 'update', after: (ws) => ({ link: linkOf(path.join(ws, 'api'), 'skills', OWN_PICK), root: lineOf(fs.readFileSync(stampOf(ws), 'utf8'), 'member-picks') }) },
    ]);
    assert.match(outAt(outs, 1), new RegExp(`!! store: \\.\\. is locked - skills/${OWN_PICK} is added at the next run`));
    assert.ok(stepAt(steps, 1) && stepAt(steps, 1).includes(path.join('api', '.alfred', 'stack', 'skills', OWN_PICK)), outAt(outs, 1));
    const moved = stepAt(steps, 2).link;
    assert.ok(moved && !moved.includes(`${path.sep}api${path.sep}`), outAt(outs, 2));
    assert.strictEqual(stepAt(steps, 2).root, `skill/${OWN_PICK}`);
});
