// install-store suite, part 'move-user' - the setup the parts share is in install-store-fixture.mts.
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import * as stamp from '../scripts/install/stamp-command.mts';
import { seedRun, POSIX_ONLY, outAt, present, stepAt } from '../scripts/seed-sandbox.mts';
import { SELECTION, COPY, ROUTES, stampOf, store, claude, lstat, statOf, ignoreClaude, tree } from './install-store-fixture.mts';

test('store: on the copy route in a git-visible .claude, an edited flat seat from an older install stays and no folder is written beside it', POSIX_ONLY, () =>
{
    const { outs, result } = seedRun(['install', 'update', 'update'], 'skill markdown-style\nagent evidence-gatherer\n', {
        env: COPY,
        each: (repo, i) =>
        {
            if (i !== 0) return null;
            const d = claude(repo, 'agents');
            const text = fs.readFileSync(path.join(d, 'evidence-gatherer', 'evidence-gatherer.md'), 'utf8');
            fs.rmSync(path.join(d, 'evidence-gatherer'), { recursive: true });
            fs.writeFileSync(path.join(d, 'evidence-gatherer.md'), `${text}\nMY EDIT\n`);
            return null;
        },
        inspect: (repo) => ({
            names: fs.readdirSync(claude(repo, 'agents')).filter((n) => n.startsWith('evidence-gatherer')),
            flat: fs.readFileSync(claude(repo, 'agents', 'evidence-gatherer.md'), 'utf8'),
        }),
    });
    assert.deepStrictEqual(result.names, ['evidence-gatherer.md'], 'one definition of the seat');
    assert.match(result.flat, /MY EDIT/);
    assert.ok(!/overwriting a hand-edited copy[^\n]*evidence-gatherer/.test(outAt(outs, 1)), outAt(outs, 1));
    assert.match(outAt(outs, 1), /agent kept: \.claude\/agents\/evidence-gatherer\.md - edited since it was copied from the store, so it is yours/);
});
test('store: the user\'s own skill folder and agent file stay in .claude, off the record', POSIX_ONLY, () =>
{
    const { result } = seedRun(['install', 'update'], SELECTION, {
        env: COPY,
        each: (repo, i) =>
        {
            if (i !== 0) return null;
            ignoreClaude(repo);
            fs.mkdirSync(claude(repo, 'skills', 'my-skill'), { recursive: true });
            fs.writeFileSync(claude(repo, 'skills', 'my-skill/SKILL.md'), 'mine');
            fs.writeFileSync(claude(repo, 'agents', 'my-agent.md'), 'mine');
            return null;
        },
        inspect: (repo) => ({ record: stamp.readLinks(stampOf(repo)), skill: lstat(claude(repo, 'skills', 'my-skill')), agent: lstat(claude(repo, 'agents', 'my-agent.md')) }),
    });
    const own = { skill: present(result.skill, 'the own skill folder'), agent: present(result.agent, 'the own agent file') };
    assert.ok(own.skill.isDirectory() && !own.skill.isSymbolicLink());
    assert.ok(own.agent.isFile() && !own.agent.isSymbolicLink());
    assert.ok(!result.record.some((e) => /my-/.test(e.path)));
});
test('store: a --print-plan run over an install not yet moved writes nothing', POSIX_ONLY, () =>
{
    const { outs, steps } = seedRun(['install', 'update'], SELECTION, {
        args: [[], ['--installed-only', '--print-plan']],
        each: (repo, i) => { if (i === 0) ignoreClaude(repo); return tree(repo); },
        inspect: (repo) => fs.existsSync(path.join(repo, '.alfred', 'stack')),
    });
    assert.deepStrictEqual(stepAt(steps, 1), stepAt(steps, 0));
    assert.match(outAt(outs, 1), /^plan skills: .*\bmarkdown-style\b/m);
    assert.ok(!/moved to the store/.test(outAt(outs, 1)));
});
test('store: a project-scope install whose .claude git sees keeps copies and says why', POSIX_ONLY, () =>
{
    const { out, result } = seedRun('install', SELECTION, {
        inspect: (repo) => ({ store: fs.existsSync(store(repo, 'skills')), copy: lstat(claude(repo, 'skills', 'markdown-style')), record: stamp.readLinks(stampOf(repo)) }),
    });
    assert.ok(!result.store);
    const copy = present(result.copy, 'the skill copy');
    assert.ok(copy.isDirectory() && !copy.isSymbolicLink());
    assert.deepStrictEqual(result.record, []);
    assert.match(out, /skills stay as copies in \.claude\/skills: git does not ignore that folder here/);
});
for (const [route, env] of ROUTES)
    test(`store: a move from the local to the project scope keeps every pick, each link turned into a real copy (${route} route)`, POSIX_ONLY, () =>
    {
        const { codes, outs, result } = seedRun(['install', 'update', 'update'], SELECTION, {
            env, args: [['--scope', 'local'], ['--scope', 'project', '--installed-only'], ['--installed-only']],
            inspect: (repo) => ({
                picked: present(stamp.readPicked(stampOf(repo)), 'the picks').skills, record: stamp.readLinks(stampOf(repo)),
                kinds: ['javascript', 'markdown-style'].map((n) => lstat(claude(repo, 'skills', n))).map((st) => st && (st.isSymbolicLink() ? 'link' : st.isDirectory() ? 'dir' : 'other')),
                reads: fs.existsSync(claude(repo, 'skills', 'markdown-style/SKILL.md')),
            }),
        });
        assert.deepStrictEqual(codes, [0, 0, 0]);
        assert.ok(['javascript', 'markdown-style'].every((n) => result.picked.includes(n)), result.picked.join(','));
        assert.deepStrictEqual(result.kinds, ['dir', 'dir']);
        assert.ok(result.reads);
        assert.deepStrictEqual(result.record, []);
        assert.match(outAt(outs, 1), /link replaced by a copy: \.claude\/skills\/markdown-style/);
        assert.doesNotMatch(outAt(outs, 1) + outAt(outs, 2), /pruned \(library item not picked\): markdown-style/);
    });
test('store: a local -> project move over a store item that differs from the release keeps no stale record or store item', POSIX_ONLY, () =>
{
    const { codes, outs, result } = seedRun(['install', 'update'], SELECTION, {
        args: [['--scope', 'local'], ['--scope', 'project', '--installed-only']],
        each: (repo, i) => (i === 0 ? fs.appendFileSync(store(repo, 'skills', 'markdown-style/SKILL.md'), '\nedited\n') : null),
        inspect: (repo) => ({ st: lstat(claude(repo, 'skills', 'markdown-style')), record: stamp.readLinks(stampOf(repo)), inStore: fs.existsSync(store(repo, 'skills', 'markdown-style')) }),
    });
    assert.deepStrictEqual(codes, [0, 0]);
    const folder = present(result.st, 'the skill folder');
    assert.ok(folder.isDirectory() && !folder.isSymbolicLink());
    assert.deepStrictEqual(result.record, [], outAt(outs, 1));
    assert.ok(!result.inStore, 'the refreshed store item moved into .claude');
    assert.match(outAt(outs, 1), /overwriting a hand-edited copy: skill markdown-style/);
});
test('store: a local -> project -> local round trip links every skill again from the store, and nothing is left behind', POSIX_ONLY, () =>
{
    const { codes, outs, steps, result } = seedRun(['install', 'update', 'update'], SELECTION, {
        args: [['--scope', 'local'], ['--scope', 'project', '--installed-only'], ['--scope', 'local', '--installed-only']],
        each: (repo, i) => (i === 1 ? fs.existsSync(store(repo, 'skills', 'markdown-style')) : null),
        inspect: (repo) => ({ st: lstat(claude(repo, 'skills', 'markdown-style')), reads: fs.existsSync(claude(repo, 'skills', 'markdown-style/SKILL.md')) }),
    });
    assert.deepStrictEqual(codes, [0, 0, 0]);
    assert.strictEqual(stepAt(steps, 1), false, 'the project-scope run moved the store item back into .claude');
    assert.ok(present(result.st, 'the skill link').isSymbolicLink() && result.reads);
    assert.doesNotMatch(outAt(outs, 2), /link skipped/);
});
test('store: a listed link whose target the user removed is removed and named at the next run', POSIX_ONLY, () =>
{
    const { outs, result } = seedRun(['install', 'update', 'update'], SELECTION, {
        args: ['--scope', 'local'],
        each: (repo, i) =>
        {
            if (i === 0) { fs.mkdirSync(store(repo, 'skills', 'my-own'), { recursive: true }); fs.writeFileSync(store(repo, 'skills', 'my-own/SKILL.md'), 'mine'); }
            if (i === 1)
            {
                assert.ok(statOf(claude(repo, 'skills', 'my-own')).isSymbolicLink(), 'the user\'s own item in the store is linked too');
                fs.rmSync(store(repo, 'skills', 'my-own'), { recursive: true });
            }
            return null;
        },
        inspect: (repo) => ({ link: lstat(claude(repo, 'skills', 'my-own')), record: stamp.readLinks(stampOf(repo)) }),
    });
    assert.match(outAt(outs, 2), /link removed: \.claude\/skills\/my-own - its target is gone$/m);
    assert.strictEqual(result.link, null);
    assert.ok(!result.record.some((e) => e.path === 'skills/my-own'));
});
test('store: an update whose move fails keeps every copy in .claude this run, and the next update moves them', POSIX_ONLY, () =>
{
    const { outs, steps } = seedRun(['install', 'update', 'update', 'update'], SELECTION, {
        args: [[], [], ['--installed-only', '--print-plan'], []],
        each: (repo, i) =>
        {
            if (i === 0) { ignoreClaude(repo); fs.mkdirSync(path.join(repo, '.alfred', 'stack'), { recursive: true }); fs.writeFileSync(store(repo, 'skills'), 'a file'); }
            const kept = lstat(claude(repo, 'skills', 'markdown-style'));
            const snap = { real: kept && kept.isDirectory() && !kept.isSymbolicLink() };
            if (i === 2) fs.rmSync(store(repo, 'skills'));
            return snap;
        },
    });
    assert.match(outAt(outs, 1), / {2}!! skills stay in \.claude this run: \S+ could not be moved \(E[A-Z]+\)$/m);
    assert.ok(stepAt(steps, 1).real, 'the copy is still a real folder in .claude');
    assert.match(outAt(outs, 2), /^plan skills: .*\bmarkdown-style\b/m);
    assert.match(outAt(outs, 3), /skill moved to the store: markdown-style$/m);
    assert.ok(!stepAt(steps, 3).real);
});
test('store: an uninstall removes the links first, the store items at their hash, keeps an edited one and the user\'s own', POSIX_ONLY, () =>
{
    const { out, result } = seedRun(['install', 'uninstall'], SELECTION, {
        env: COPY, args: [['--scope', 'local'], []],
        each: (repo, i) =>
        {
            if (i !== 0) return null;
            fs.appendFileSync(store(repo, 'skills', 'javascript/SKILL.md'), '\nmy edit\n');
            fs.mkdirSync(store(repo, 'skills', 'my-own'), { recursive: true });
            fs.writeFileSync(store(repo, 'skills', 'my-own/SKILL.md'), 'mine');
            return null;
        },
        inspect: (repo) => ({
            links: (fs.existsSync(claude(repo, 'skills')) ? fs.readdirSync(claude(repo, 'skills')) : []).filter((n) => statOf(claude(repo, 'skills', n)).isSymbolicLink()),
            md: fs.existsSync(store(repo, 'skills', 'markdown-style')), js: fs.existsSync(store(repo, 'skills', 'javascript/SKILL.md')),
            mine: fs.existsSync(store(repo, 'skills', 'my-own/SKILL.md')), agents: fs.existsSync(store(repo, 'agents')),
        }),
    });
    assert.deepStrictEqual(result.links, []);
    assert.strictEqual(result.md, false);
    assert.strictEqual(result.js, true);
    assert.match(out, /skill javascript: kept - changed since the stack wrote it/);
    assert.strictEqual(result.mine, true);
    assert.strictEqual(result.agents, false, 'the agents store went once empty');
});
