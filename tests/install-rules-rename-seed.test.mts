// The rule rename, the seeded AGENTS.md, the settings root, an interrupted run and both generated files existing.

import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import * as library from '../scripts/install/library.mts';
import * as seeds from '../scripts/install/seeds.mts';
import { seedRun, POSIX_ONLY, outAt } from '../scripts/seed-sandbox.mts';
import { SHIPPED, SEL, UPDATE, GENERATED, body, rulesOf, ruleFiles, ruleFile, stampOf, snap, makeOld } from './install-rules-rename-fixture.mts';
import type { SeedState } from './install-rules-rename-fixture.mts';

const { hashItem } = library;

// The seeded .claude/CLAUDE.md of a 2.1.5 install: the template's table of rule paths, one row a user's own rule.
const OLD_TABLE = ['git', 'interaction', 'docs-root'].map((n) => `| \`.claude/rules/baseline-${n}.md\` | the ${n} rule |`)
    .concat(GENERATED.map((g) => `| \`.claude/rules/baseline-project-${g}.md\` (GENERATED) | the ${g} pointer |`), '| `.claude/rules/baseline-mine.md` | my own |').join('\n');

// An unedited seed is the stack's until init fills it in, so an update rewrites it from the release's template - the
// re-spell alone left the 2.5.0 seed's three capture steps as three lines naming the one capture that replaced them
// (the 2026-10-17 update matrix). An edited seed is the project's: kept byte for byte, its old names only named.
test('a seeded AGENTS.md the ledger still holds is rewritten from this release\'s template, an edited one is kept, and a re-run is quiet', POSIX_ONLY, () =>
{
    const seedAt = (repo: string) => path.join(repo, '.claude', 'AGENTS.md');
    const agentsMd = (repo: string) => fs.readFileSync(seedAt(repo), 'utf8');
    const ledgered = (repo: string) => (/AGENTS\.md=([0-9a-f]+)/.exec(fs.readFileSync(stampOf(repo), 'utf8')) || [])[1];
    // The 2.1.5 seed the ledger still holds: the old table appended, its ledger row moved to the new bytes.
    const plant = (repo: string, { edited = false }: { edited?: boolean } = {}) =>
    {
        fs.appendFileSync(seedAt(repo), `\n${OLD_TABLE}\n`);
        if (edited) return;
        const stamp = stampOf(repo);
        fs.writeFileSync(stamp, fs.readFileSync(stamp, 'utf8').replace(/AGENTS\.md=[0-9a-f]+/, `AGENTS.md=${hashItem(seedAt(repo))}`));
    };
    const template = (repo: string) => seeds.agentsMdBody({ projectRoot: repo, sourceDir: path.join(import.meta.dirname, '..') });
    const ours = seedRun<null, SeedState>(['install', 'update', 'update'], SEL, {
        args: [[], UPDATE(), UPDATE()],
        each: (repo, i) =>
        {
            if (i === 0) { makeOld(repo); plant(repo); }
            return { text: agentsMd(repo), template: template(repo), hash: hashItem(seedAt(repo)), ledgered: ledgered(repo) };
        },
    });
    const [, a, b] = ours.steps;
    assert.ok(a !== undefined && b !== undefined, 'both updates answered');
    assert.strictEqual(a.text, a.template, 'the held seed is not the release template after the update');
    assert.ok(!/baseline-|alfred-(agent-awareness|related-context|project-awareness)\.md/.test(a.text), 'an old name survived the refresh');
    assert.strictEqual(a.ledgered, a.hash, 'the ledger does not hold the refreshed seed');
    assert.match(outAt(ours.outs, 1), /AGENTS\.md: the unfilled seed refreshed from this release's template/);
    assert.strictEqual(b.text, a.text);
    assert.ok(!/AGENTS\.md: the unfilled seed refreshed/.test(outAt(ours.outs, 2)), 'the re-run refreshed again');
    const yours = seedRun<null, string>(['install', 'update', 'update'], SEL, {
        args: [[], UPDATE(), UPDATE()],
        each: (repo, i) =>
        {
            if (i === 0) { makeOld(repo); plant(repo, { edited: true }); }
            return agentsMd(repo);
        },
    });
    const [installed, updated, again] = yours.steps;
    assert.ok(updated !== undefined, 'the first update answered');
    assert.strictEqual(updated, installed, 'an edited seed was changed');
    assert.ok(updated.includes('.claude/rules/baseline-mine.md') && updated.includes('.claude/rules/baseline-git.md'), 'an edited seed lost its rows');
    assert.ok(!/unfilled seed refreshed/.test(outAt(yours.outs, 1)), 'an edited seed was refreshed');
    assert.strictEqual(again, updated);
});

test('an unreadable settings file on the migrating run keeps the root the OLD docs-root rule was stamped with', POSIX_ONLY, () =>
{
    const { result } = seedRun(['install', 'update'], SEL, {
        args: [[], UPDATE()], failOk: true,
        each: (repo, i) =>
        {
            if (i !== 0) return;
            makeOld(repo);
            const rule = path.join(rulesOf(repo), 'baseline-docs-root.md');
            fs.writeFileSync(rule, fs.readFileSync(rule, 'utf8').replace(/This install's root: `[^`]*`/, "This install's root: `.claude/docs`"));
            // Mode v2 stage 2: the install writes settings.local.json, so settings.json (the file the docs root is read
            // from at project scope) may not exist yet - it is made unreadable either way.
            const f = path.join(repo, '.claude', 'settings.json');
            fs.writeFileSync(f, (fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '{}').replace(/\}\s*$/, ',}'));
        },
        inspect: (repo) => (/This install's root: `([^`]*)`/.exec(fs.readFileSync(ruleFile(repo, 'alfred-docs-root.md'), 'utf8')) || [])[1],
    });
    assert.strictEqual(result, '.claude/docs');
});

test('a run that dies after the old rules are pruned would leave none: the old copies go only once the new ones landed', POSIX_ONLY, () =>
{
    // .claude/hooks a FILE: the engine copy that follows the rule prune throws ENOTDIR.
    const { result, code } = seedRun(['install', 'update'], SEL, {
        args: [[], UPDATE()], failOk: true,
        each: (repo, i) =>
        {
            if (i !== 0) return;
            makeOld(repo);
            fs.rmSync(path.join(repo, '.claude', 'hooks'), { recursive: true, force: true });
            fs.writeFileSync(path.join(repo, '.claude', 'hooks'), 'not a folder\n');
        },
        inspect: (repo) => ruleFiles(repo).filter((f) => /^(baseline|alfred)-(docs-root|git|interaction|memory|navigation|quality-gates|security)\.md$/.test(f)),
    });
    assert.notStrictEqual(code, 0, 'the injected failure did not stop the run');
    assert.ok(result.length >= SHIPPED.length, `no always-on rule is left after a failed run: ${result}`);
});

// A capture that ran before /alfred-code:update wrote the new-name file; the old one is what it superseded.
const bothExist = (mode: string) => seedRun(['install', 'update'], SEL, {
    args: [[], UPDATE()], inspect: snap,
    each: (repo, i) =>
    {
        if (i !== 0) return;
        makeOld(repo);
        const oldF = path.join(rulesOf(repo), 'baseline-project-run-book.md');
        const newF = path.join(rulesOf(repo), 'alfred-project-awareness.md');
        fs.writeFileSync(newF, mode === 'same' ? body('run-book') : 'newer capture\n');
        const t = Date.now() / 1000;
        fs.utimesSync(oldF, t - (mode === 'old-newer' ? 0 : 3600), t - (mode === 'old-newer' ? 0 : 3600));
        fs.utimesSync(newF, t - (mode === 'old-newer' ? 3600 : 0), t - (mode === 'old-newer' ? 3600 : 0));
    },
});

test('both generated files exist, the old byte-identical or older: the superseded old one is deleted, said', POSIX_ONLY, () =>
{
    for (const mode of ['same', 'old-older'])
    {
        const { result: r, out } = bothExist(mode);
        assert.ok(!('baseline-project-run-book.md' in r.files), `${mode}: the old file survived`);
        assert.strictEqual(r.files['alfred-project-awareness.md'], mode === 'same' ? body('run-book') : 'newer capture\n');
        assert.ok(/alfred-project-awareness\.md/.test(out) && /superseded/.test(out), `${mode}: the delete was not said: ${out}`);
    }
});

test('both generated files exist and the old one is NEWER and different: it is kept and named, both stay', POSIX_ONLY, () =>
{
    const { result: r, out } = bothExist('old-newer');
    assert.strictEqual(r.files['alfred-project-awareness.md'], 'newer capture\n');
    assert.strictEqual(r.files['baseline-project-run-book.md'], body('run-book'));
    assert.ok(/!!/.test(out) && /alfred-project-awareness\.md/.test(out), `the clash was not named: ${out}`);
});
