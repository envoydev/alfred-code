// THE RULE RENAME (2.1.6): the seven shipped rules and the generated per-project rules moved from the
// `baseline-` prefix to `alfred-`. A fresh install writes only the new names; an update over an install
// written before it prunes the old library copies (`retired.rules`), writes the new ones, and MOVES each
// generated file with its content kept - its capture never re-runs by itself. End to end against the seed.
// This part: a fresh install, an update over a 2.1.5 install and the generated names.

import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import * as library from '../scripts/install/library.mts';
import { GENERATED_RULES, RULE_EXCLUDE } from '../scripts/install/selection.mts';
import { seedRun, POSIX_ONLY, outAt } from '../scripts/seed-sandbox.mts';
import { SHIPPED, SEL, UPDATE, GENERATED, NOW, body, rulesOf, stampOf, snap, makeOld } from './install-rules-rename-fixture.mts';
import { hashItem, write, skill } from './install-renames-fixture.mts';

test('a fresh install writes only alfred-* rule names, in the tree and in the stamp', POSIX_ONLY, () =>
{
    const { result: r } = seedRun('install', SEL, { inspect: snap });
    for (const n of SHIPPED) assert.ok(`alfred-${n}.md` in r.files, `alfred-${n}.md missing: ${Object.keys(r.files)}`);
    assert.deepStrictEqual(Object.keys(r.files).filter((f) => /^baseline-/.test(f)), []);
    for (const n of SHIPPED) assert.ok(`alfred-${n}` in r.stamp, `stamp lacks alfred-${n}`);
    assert.deepStrictEqual(Object.keys(r.stamp).filter((f) => /^baseline-/.test(f)), []);
});

for (const scope of ['project', 'user', 'local'])
{
    test(`update over an old install (${scope} scope): old copies pruned, new written, generated files moved byte for byte`, POSIX_ONLY, () =>
    {
        const { result: r, out } = seedRun(['install', 'update'], SEL, {
            args: [['--scope', scope], UPDATE(scope)], each: (repo, i) => (i === 0 ? makeOld(repo) : null), inspect: snap,
        });
        for (const n of SHIPPED)
        {
            assert.ok(!(`baseline-${n}.md` in r.files), `baseline-${n}.md survived`);
            assert.ok(`alfred-${n}.md` in r.files, `alfred-${n}.md was not written`);
            assert.ok(`alfred-${n}` in r.stamp && !(`baseline-${n}` in r.stamp), `the stamp still names baseline-${n}`);
        }
        for (const g of GENERATED)
        {
            assert.ok(!(`baseline-project-${g}.md` in r.files), `baseline-project-${g}.md was not moved`);
            assert.strictEqual(r.files[`${NOW[g]}.md`], body(g), `${NOW[g]}.md is not the old content`);
        }
        assert.strictEqual(r.files['baseline-mine.md'], 'my own rule\n', "the user's own baseline- file was touched");
        assert.strictEqual(r.files['baseline-project-notes.md'], 'my own project rule\n', "the user's own baseline-project- file was moved or touched");
        assert.strictEqual(r.files['project-code-style.md'], body('code-style'));
        assert.ok(!/not found in the stack source|drift|unlisted/.test(out), `noise from the update: ${out}`);
        assert.ok(/renamed: rule baseline-git -> alfred-preferences/.test(out) && !/rule pruned.*baseline-git\.md/.test(out), `no renamed line in place of the prune line: ${out}`);
        assert.ok(!('baseline-memory.md' in r.files) && !('alfred-memory.md' in r.files), 'a memory rule survived');
        assert.ok(!('baseline-memory' in r.stamp) && !('alfred-memory' in r.stamp), 'the stamp still names a memory rule');
        assert.ok(/renamed: rule baseline-memory -> alfred-memory/.test(out) && !/rule pruned.*baseline-memory\.md/.test(out), `no memory renamed line in place of the prune line: ${out}`);
        assert.ok(/alfred-project-awareness\.md/.test(out), `no move line: ${out}`);
    });
}

test('a second update over the migrated install changes nothing', POSIX_ONLY, () =>
{
    const { steps, outs } = seedRun(['install', 'update', 'update'], SEL, {
        args: [[], UPDATE(), UPDATE()], each: (repo, i) => (i === 0 ? makeOld(repo) : snap(repo)),
    });
    assert.deepStrictEqual(steps[2], steps[1]);
    assert.ok(!/rule pruned|moved: rule/.test(outAt(outs, 2)), `the re-run still acted: ${outs[2]}`);
});

test('a hand-edited old copy is kept and named, never pruned with its edits (audit F2/F3)', POSIX_ONLY, () =>
{
    const { result: r, out, outs } = seedRun(['install', 'update', 'update'], SEL, {
        args: [[], UPDATE(), UPDATE()], each: (repo, i) => (i === 0 ? makeOld(repo, { edit: ['git'] }) : null), inspect: snap,
    });
    assert.ok('baseline-git.md' in r.files, 'the edited copy was deleted');
    assert.match(r.files['baseline-git.md'], /a hand edit/, 'its edit is intact');
    assert.ok('alfred-preferences.md' in r.files, 'the successor is written beside it');
    assert.match(outAt(outs, 1), /!! rule kept: baseline-git\.md.*edited/, `no kept line: ${outs[1]}`);
    assert.ok(!('baseline-interaction.md' in r.files), 'an unedited old copy is still pruned');
    assert.ok(/baseline-git\.md/.test(out), 'and a re-run keeps naming it');
});

test('a retired rule name the stamp does not record is the project\'s own: kept and named (audit F2/F3)', POSIX_ONLY, () =>
{
    const { result: r, outs } = seedRun(['install', 'update'], SEL, {
        args: [[], UPDATE()], inspect: snap,
        each: (repo, i) =>
        {
            if (i !== 0) return;
            fs.mkdirSync(rulesOf(repo), { recursive: true });
            for (const n of ['web-conventions', 'aspnet-conventions', 'house-baseline']) fs.writeFileSync(path.join(rulesOf(repo), `${n}.md`), `my own ${n}\n`);
        },
    });
    for (const n of ['web-conventions', 'aspnet-conventions', 'house-baseline']) assert.strictEqual(r.files[`${n}.md`], `my own ${n}\n`, `${n}.md was deleted`);
    assert.match(outAt(outs, 1), /!! rule kept: web-conventions\.md.*yours/, outs[1]);
});

// A garbled line, or a stamp from before library-rules (0.2.x / 1.x), records no hash: an old copy is still the stack's
// when it opens with its alfred-* successor's first line, so it goes - a file under the old name that opens
// otherwise is the project's own and stays, named. (2.2.0: a 0.2.87 install's seven baseline-* copies were all kept.)
for (const [label, unstamp] of [['a garbled library-rules line', (t: string) => t.replace(/^library-rules: .*$/m, 'library-rules: garbage')],
    ['a stamp from before library-rules', (t: string) => t.replace(/^library-rules: .*\n/m, '')]] as const)
{
    test(`${label} records nothing: old copies that open with their successor's line are pruned, one that does not is kept`, POSIX_ONLY, () =>
    {
        const { result: r, outs } = seedRun(['install', 'update'], SEL, {
            args: [[], UPDATE()], inspect: snap,
            each: (repo, i) =>
            {
                if (i !== 0) return;
                makeOld(repo);
                fs.writeFileSync(stampOf(repo), unstamp(fs.readFileSync(stampOf(repo), 'utf8')));
                fs.writeFileSync(path.join(rulesOf(repo), 'baseline-security.md'), '# My own security notes\n');
            },
        });
        for (const n of SHIPPED) assert.ok(`alfred-${n}.md` in r.files, `alfred-${n}.md missing`);
        for (const n of [...SHIPPED.filter((x) => x !== 'security'), 'memory']) assert.ok(!(`baseline-${n}.md` in r.files), `baseline-${n}.md survived: ${outs[1]}`);
        assert.strictEqual(r.files['baseline-security.md'], '# My own security notes\n', 'a copy that opens otherwise is the project\'s');
        assert.match(outAt(outs, 1), /!! rule kept: baseline-security\.md.*yours/, 'the kept copy is named');
        assert.match(outAt(outs, 1), /renamed: rule baseline-git -> alfred-preferences/, outs[1]);
        assert.strictEqual(r.files['baseline-mine.md'], 'my own rule\n', 'a retired-looking name with no successor is never touched');
        assert.strictEqual(r.files['alfred-project-awareness.md'], body('run-book'));
    });
}

// 2026-10-13: the alfred-project-<x> names (2.1.6 to 2.3.x) move to the user's new names on update, byte for byte, and a
// seeded AGENTS.md row naming one follows; a project's own alfred-project-notes.md is no file of ours.
test('update over a 2.3.x install: each alfred-project-<x>.md moves to its new name, byte for byte, the project\'s own file stays', POSIX_ONLY, () =>
{
    const { result: r, out } = seedRun(['install', 'update', 'update'], SEL, {
        args: [[], UPDATE(), UPDATE()], inspect: snap,
        each: (repo, i) =>
        {
            if (i !== 0) return;
            fs.mkdirSync(rulesOf(repo), { recursive: true });
            for (const g of GENERATED) fs.writeFileSync(path.join(rulesOf(repo), `alfred-project-${g}.md`), body(g));
            fs.writeFileSync(path.join(rulesOf(repo), 'alfred-project-notes.md'), 'my own project rule\n');
        },
    });
    for (const g of GENERATED)
    {
        assert.ok(!(`alfred-project-${g}.md` in r.files), `alfred-project-${g}.md was not moved`);
        assert.strictEqual(r.files[`${NOW[g]}.md`], body(g), `${NOW[g]}.md is not the old content`);
    }
    assert.strictEqual(r.files['alfred-project-notes.md'], 'my own project rule\n', "the user's own alfred-project- file was moved or touched");
    assert.ok(!/moved: rule/.test(out), `the second update moved again: ${out}`);
});

test('a project holding both legacy spellings: the 2.3.x file moves, the older 2.1.5 one is judged against it and removed', POSIX_ONLY, () =>
{
    const { result: r, out } = seedRun(['install', 'update'], SEL, {
        args: [[], UPDATE()], inspect: snap,
        each: (repo, i) =>
        {
            if (i !== 0) return;
            fs.mkdirSync(rulesOf(repo), { recursive: true });
            const old = path.join(rulesOf(repo), 'baseline-project-run-book.md');
            const mid = path.join(rulesOf(repo), 'alfred-project-run-book.md');
            fs.writeFileSync(old, body('run-book'));
            fs.writeFileSync(mid, 'the 2.3.x capture\n');
            const t = Date.now() / 1000;
            fs.utimesSync(old, t - 3600, t - 3600);
        },
    });
    assert.strictEqual(r.files['alfred-project-awareness.md'], 'the 2.3.x capture\n', 'the newer capture won');
    assert.ok(!('alfred-project-run-book.md' in r.files) && !('baseline-project-run-book.md' in r.files), Object.keys(r.files).join(', '));
    assert.ok(/superseded/.test(out), `the removal was not said: ${out}`);
});

test('the generated set is named, never a prefix: no shipped rule takes a generated name, and every generated name is excluded', () =>
{
    assert.deepStrictEqual(GENERATED_RULES, NOW);
    for (const f of fs.readdirSync(path.join(import.meta.dirname, '..', 'stack', 'rules')))
        assert.ok(!RULE_EXCLUDE.test(f.replace(/\.md$/, '')), `${f} is a shipped rule under a generated name`);
    for (const n of [...Object.values(NOW), 'project-code-style', ...GENERATED.map((g) => `alfred-project-${g}`)]) assert.ok(RULE_EXCLUDE.test(n), n);
    for (const n of ['alfred-memory', 'alfred-project-notes', 'alfred-navigation']) assert.ok(!RULE_EXCLUDE.test(n), `${n} is not generated`);
});

// D5.3: one log line per file. A rename the read-back meets first is owed, the prune says it in place of its `pruned` line, and
// a file the prune keeps gets its `kept` line alone. A pick with no old file on disk gets its one line from the flush.
const linesOf = (out: string, re: RegExp): string[] => out.split('\n').filter((l) => re.test(l));
const LISTING = JSON.stringify(['alfred-code', 'serena', 'context7', 'memory'].map((n) => ({ id: `${n}@envoydev`, version: '2.0.0', scope: 'project', enabled: true })));

test('an install over a 3.26-shaped tree logs each renamed or kept file once', POSIX_ONLY, () =>
{
    const { outs } = seedRun(['install', 'update'], SEL, {
        args: [[], UPDATE()],
        each: (repo, i) =>
        {
            if (i !== 0) return;
            makeOld(repo);
            // A hook copy under a retired name that is renamed, one that is only retired, both the user's: the stamp records neither.
            write(repo, '.claude/hooks/guard-answer.js', '// my own hook\n');
            write(repo, '.claude/hooks/monitor-session.js', '// my other hook\n');
        },
    });
    const out = outAt(outs, 1);
    for (const [old, now] of [['baseline-interaction', 'alfred-interaction'], ['baseline-security', 'alfred-security'], ['baseline-git', 'alfred-preferences']] as const)
    {
        assert.strictEqual(linesOf(out, new RegExp(`renamed: rule ${old} -> ${now}$`)).length, 1, `${old}: one renamed line\n${out}`);
        assert.strictEqual(linesOf(out, new RegExp(`rule pruned.*: ${old}\\.md`)).length, 0, `${old}: no pruned line beside it\n${out}`);
    }
    assert.strictEqual(linesOf(out, /hook kept: guard-answer\.js/).length, 1, `the kept renamed hook: one line\n${out}`);
    assert.strictEqual(linesOf(out, /renamed: hook guard-answer\b/).length, 0, `a kept hook is no rename\n${out}`);
    assert.strictEqual(linesOf(out, /hook kept: monitor-session\.js/).length, 1, `the kept retired hook: one line\n${out}`);
});

test('a renamed skill pick with its old copy on disk logs one renamed line and no pruned line', POSIX_ONLY, () =>
{
    const old = 'project-stack-usage-analyzer'; // legacy: an older install's name
    const { result: r, outs } = seedRun('update', 'skill markdown-style\n', {
        plugins: LISTING, args: ['--installed-only'],
        prepare: (repo) =>
        {
            write(repo, '.claude/rules/alfred-interaction.md');
            write(repo, `.claude/skills/${old}/SKILL.md`, skill(old));
            write(repo, '.claude/alfred-code.stamp', `version: 1.3.0\nsha: 0000000\npicked-skills: ${old},markdown-style@alfred-code\nlibrary-skills: ${old}=${hashItem(path.join(repo, `.claude/skills/${old}`))}\n`);
        },
        inspect: (repo) => fs.existsSync(path.join(repo, '.claude', 'skills', old)),
    });
    assert.strictEqual(r, false, 'the old copy is gone');
    const out = outAt(outs, 0);
    assert.strictEqual(linesOf(out, new RegExp(`renamed: skill ${old} -> capture-usage-report$`)).length, 1, out);
    assert.strictEqual(linesOf(out, new RegExp(`skill pruned.*: ${old}$`)).length, 0, `no pruned line for ${old}\n${out}`);
});

test('a renamed pick with no old file logs one renamed line', POSIX_ONLY, () =>
{
    const old = 'project-solve-task'; // legacy: an older install's name
    const stamp = `version: 1.3.0\nsha: 0000000\npicked-skills: markdown-style@alfred-code,${old}@alfred-code\n`;
    const prepare = (repo: string) => { write(repo, '.claude/rules/alfred-interaction.md'); write(repo, '.claude/alfred-code.stamp', stamp); };
    const fromStamp = seedRun('update', 'skill markdown-style\n', { plugins: LISTING, args: ['--installed-only'], prepare });
    assert.strictEqual(linesOf(outAt(fromStamp.outs, 0), new RegExp(`renamed: skill ${old} -> task-solve$`)).length, 1, 'the stamp pick: one line');
    const onAdd = seedRun('update', 'skill markdown-style\n', { plugins: LISTING, args: ['--installed-only', '--add', `skill ${old}`], prepare: (repo) => { prepare(repo); write(repo, '.claude/alfred-code.stamp', 'version: 1.3.0\nsha: 0000000\npicked-skills: markdown-style@alfred-code\n'); } });
    assert.strictEqual(linesOf(outAt(onAdd.outs, 0), new RegExp(`renamed: skill ${old} -> task-solve$`)).length, 1, 'the --add line: one line');
});
