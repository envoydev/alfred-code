// install-store suite, part 'move-fresh' - the setup the parts share is in install-store-fixture.mts.
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import * as stamp from '../scripts/install/stamp-command.mts';
import * as workspace from '../scripts/install/workspace.mts';
import { seedRun, POSIX_ONLY, outAt, present, stepAt } from '../scripts/seed-sandbox.mts';
import { SELECTION, COPY, ROUTES, stampOf, store, claude, lstat, statOf, ledgerFiles, libraryOf, ignoreClaude, tree } from './install-store-fixture.mts';

test('store: a fresh local install keeps each picked skill once in the store and links it from .claude', POSIX_ONLY, () =>
{
    const { result, out } = seedRun('install', SELECTION, {
        args: ['--scope', 'local'],
        inspect: (repo) => ({
            lib: libraryOf(repo), record: stamp.readLinks(stampOf(repo)),
            real: fs.readdirSync(claude(repo, 'skills'), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name),
            linked: fs.readdirSync(claude(repo, 'skills')).filter((n) => statOf(claude(repo, 'skills', n)).isSymbolicLink()),
            inStore: fs.readdirSync(store(repo, 'skills')),
            reads: fs.readFileSync(claude(repo, 'skills', 'markdown-style/SKILL.md'), 'utf8').length > 0,
        }),
    });
    const skills = Object.keys(result.lib.skills).sort();
    assert.ok(skills.includes('markdown-style') && skills.includes('javascript'), skills.join(','));
    assert.deepStrictEqual(result.real, [], 'no real library folder in .claude/skills');
    assert.deepStrictEqual(result.linked.sort(), skills);
    assert.deepStrictEqual(result.inStore.sort(), skills);
    assert.ok(result.reads);
    assert.deepStrictEqual(result.record.filter((e) => e.path.startsWith('skills/')).map((e) => e.path).sort(), skills.map((s) => `skills/${s}`));
    assert.ok(result.record.every((e) => e.kind === 'symlink'));
    assert.match(out, /link: \.claude\/skills\/markdown-style -> \.alfred\/stack\/skills\/markdown-style/);
});
test('store: on the copy route a picked agent is a folder in the store, linked from .claude/agents', POSIX_ONLY, () =>
{
    const { result } = seedRun('install', SELECTION, {
        env: COPY, args: ['--scope', 'local'],
        inspect: (repo) => ({
            agent: lstat(claude(repo, 'agents', 'evidence-gatherer')), inStore: fs.existsSync(store(repo, 'agents', 'evidence-gatherer/evidence-gatherer.md')),
            record: stamp.readLinks(stampOf(repo)), files: ledgerFiles(repo),
        }),
    });
    assert.ok(present(result.agent, 'the seat link').isSymbolicLink());
    assert.ok(result.inStore);
    assert.ok(result.record.some((e) => e.path === 'agents/evidence-gatherer' && e.kind === 'symlink'));
    assert.ok(result.files['agents/evidence-gatherer.md'] && result.files['skills/markdown-style'], 'the managed-files rows still hash the items');
});
test('store: an update over copies moves each stamped one, keeps the user\'s own, and a second update changes nothing', POSIX_ONLY, () =>
{
    for (const env of [{}, COPY])
    {
        const { outs, steps } = seedRun(['install', 'update', 'update'], SELECTION, {
            env,
            each: (repo, i) =>
            {
                if (i === 0)
                {
                    assert.ok(fs.lstatSync(claude(repo, 'skills', 'markdown-style')).isDirectory(), 'project scope, .claude visible: copies');
                    ignoreClaude(repo);
                    fs.appendFileSync(claude(repo, 'skills', 'javascript/SKILL.md'), '\nmy edit\n');
                    fs.mkdirSync(claude(repo, 'skills', 'my-skill'), { recursive: true });
                    fs.writeFileSync(claude(repo, 'skills', 'my-skill/SKILL.md'), 'mine');
                    fs.mkdirSync(claude(repo, 'agents'), { recursive: true });
                    fs.writeFileSync(claude(repo, 'agents', 'my-agent.md'), 'mine');
                }
                return tree(repo);
            },
            inspect: (repo) => ({ record: stamp.readLinks(stampOf(repo)), mine: lstat(claude(repo, 'skills', 'my-skill')), agent: lstat(claude(repo, 'agents', 'my-agent.md')) }),
        });
        assert.match(outAt(outs, 1), /skill moved to the store: markdown-style$/m);
        assert.match(outAt(outs, 1), /skill moved to the store: javascript$/m);
        assert.match(outAt(outs, 1), env === COPY ? /skill \[project\]: javascript$/m : /overwriting a hand-edited copy: skill javascript$/m, 'the edited copy is refreshed as today (ruling 4)');
        assert.ok(present(stepAt(steps, 1)['cs/markdown-style'], 'the moved copy').startsWith('-> '), 'the moved copy is now a link');
        assert.ok(stepAt(steps, 1)['st/skills/markdown-style/SKILL.md'], 'and sits in the store');
        assert.ok(!/moved to the store|^link: /m.test(outAt(outs, 2)), outAt(outs, 2));
        assert.deepStrictEqual(stepAt(steps, 2), stepAt(steps, 1), 'the second update leaves every file as it was');
        if (env === COPY) assert.ok(present(stepAt(steps, 1)['ca/evidence-gatherer'], 'the moved seat').startsWith('-> '));
    }
});
test('store: a flat agent copy at its stamped hash moves to a folder; one edited since is kept', POSIX_ONLY, () =>
{
    const { outs, result } = seedRun(['install', 'update', 'update'], `${SELECTION}agent code-quality-analyzer\n`, {
        env: COPY, args: ['--scope', 'local'],
        each: (repo, i) =>
        {
            if (i !== 0) return null;
            // An older install: each agent a flat file in the store, linked as a file, the stamp listing the file.
            for (const n of ['evidence-gatherer', 'code-quality-analyzer'])
            {
                const text = fs.readFileSync(store(repo, 'agents', `${n}/${n}.md`), 'utf8');
                fs.rmSync(store(repo, 'agents', n), { recursive: true });
                fs.unlinkSync(claude(repo, 'agents', n));
                fs.writeFileSync(store(repo, 'agents', `${n}.md`), n === 'code-quality-analyzer' ? `${text}\nmy edit\n` : text);
                fs.symlinkSync(path.join('..', '..', '.alfred', 'stack', 'agents', `${n}.md`), claude(repo, 'agents', `${n}.md`));
            }
            stamp.markLine(stampOf(repo), 'links', stamp.linksValue(stamp.readLinks(stampOf(repo)).map((e) => (e.path.startsWith('agents/') ? { ...e, path: `${e.path}.md` } : e))));
            return null;
        },
        inspect: (repo) => ({
            record: stamp.readLinks(stampOf(repo)),
            movedFlat: lstat(store(repo, 'agents', 'evidence-gatherer.md')), movedFolder: fs.existsSync(store(repo, 'agents', 'evidence-gatherer/evidence-gatherer.md')),
            oldLink: lstat(claude(repo, 'agents', 'evidence-gatherer.md')), link: lstat(claude(repo, 'agents', 'evidence-gatherer')),
            editedFlat: fs.readFileSync(store(repo, 'agents', 'code-quality-analyzer.md'), 'utf8'),
        }),
    });
    assert.match(outAt(outs, 1), /agent moved to a folder: evidence-gatherer$/m);
    assert.ok(!/agent moved to a folder: code-quality-analyzer/.test(outAt(outs, 1)), outAt(outs, 1));
    assert.match(outAt(outs, 1), /agent kept: \.alfred\/stack\/agents\/code-quality-analyzer\.md - edited since it was copied from the store, so it is yours$/m);
    assert.ok(!/link skipped/.test(outAt(outs, 1)), outAt(outs, 1));
    assert.strictEqual(result.movedFlat, null, 'the flat copy is gone');
    assert.ok(result.movedFolder);
    assert.strictEqual(result.oldLink, null, 'the old file link is dropped');
    assert.ok(present(result.link, 'the seat link').isSymbolicLink());
    assert.match(result.editedFlat, /my edit/, 'the edited flat copy stays, untouched');
    assert.ok(result.record.some((e) => e.path === 'agents/evidence-gatherer' && e.kind === 'symlink'));
    assert.ok(!result.record.some((e) => e.path.endsWith('.md')));
    assert.ok(!/agent moved to a folder/.test(outAt(outs, 2)), 'a second update changes nothing');
});
const MINE = '---\nname: security-auditor\ndescription: mine\n---\nMY OWN SEAT\n';
for (const [route, env] of ROUTES)
    test(`store: a stamp with no ledger keeps the user's own flat agent that shares a stack seat's name (${route} route)`, POSIX_ONLY, () =>
    {
        const { outs, result } = seedRun(['install', 'update', 'update'], 'skill markdown-style\nagent evidence-gatherer\n', {
            env, args: [['--scope', 'local'], [], []],
            each: (repo, i) =>
            {
                if (i !== 0) return null;
                // An install from before the ledger: the stamp has no managed-* lines. The user's own flat seat sits in .claude/agents.
                fs.writeFileSync(stampOf(repo), fs.readFileSync(stampOf(repo), 'utf8').split('\n').filter((l) => !/^(managed-|workspace-(mcp|wrap))/.test(l)).join('\n'));
                fs.mkdirSync(claude(repo, 'agents'), { recursive: true });
                fs.writeFileSync(claude(repo, 'agents', 'security-auditor.md'), MINE);
                return null;
            },
            inspect: (repo) => ({
                flat: lstat(claude(repo, 'agents', 'security-auditor.md')) && fs.readFileSync(claude(repo, 'agents', 'security-auditor.md'), 'utf8'),
                folderLink: lstat(claude(repo, 'agents', 'security-auditor')),
                storeFolder: lstat(store(repo, 'agents', 'security-auditor')),
                storeFlat: lstat(store(repo, 'agents', 'security-auditor.md')),
            }),
        });
        assert.strictEqual(result.flat, MINE, 'the user\'s file stays, untouched');
        assert.strictEqual(result.storeFolder, null, 'nothing of it enters the store');
        assert.strictEqual(result.storeFlat, null);
        assert.ok(!/agent moved to a folder: security-auditor/.test(outAt(outs, 1)), outAt(outs, 1));
        assert.ok(!/agent moved to a folder: security-auditor/.test(outAt(outs, 2)), outAt(outs, 2));
    });
