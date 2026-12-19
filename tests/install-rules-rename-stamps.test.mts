// The rule rename, update over a 2.2.0 or 2.8.0 shaped stamp: a shipped old text is told from the project's own, an edited copy stays and is named.

import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { shippedText } from '../scripts/install/retired-rules.mts';
import * as library from '../scripts/install/library.mts';
import { seedRun, POSIX_ONLY, outAt } from '../scripts/seed-sandbox.mts';
import { textOf, SHIPPED, SEL, UPDATE, body, rulesOf, oldShape, stampOf, stampRules, snap, SHIPPED_OLD } from './install-rules-rename-fixture.mts';

const { hashItem } = library;

// Where each shipped old rule went (the fixture's SHIPPED_OLD names); the update logs `renamed: rule <old> -> <new>` for it.
const SUCCESSOR: Record<string, string> = { 'baseline-git': 'alfred-preferences', 'baseline-memory': 'alfred-memory', 'baseline-quality-gates': 'alfred-quality-gates' };

function make220(repo: string, { edit = [], crlf = [], unrecord = [] }: { edit?: string[]; crlf?: string[]; unrecord?: string[] } = {})
{
    oldShape(repo);
    for (const [name, text] of Object.entries(SHIPPED_OLD))
    {
        const n = name.replace(/^baseline-/, '');
        let t = crlf.includes(n) ? text.replace(/\n/g, '\r\n') : text;
        if (edit.includes(n)) t += 'a hand edit\n';
        fs.writeFileSync(path.join(rulesOf(repo), `${name}.md`), t);
    }
    if (!unrecord.length) return;
    const text = fs.readFileSync(stampOf(repo), 'utf8');
    const kept = Object.entries(stampRules(repo)).filter(([name]) => !unrecord.map((n) => `alfred-${n}`).includes(name));
    fs.writeFileSync(stampOf(repo), text.replace(/^library-rules: .*$/m, `library-rules: ${kept.map(([n, h]) => `${n}=${h}`).join(',')}`));
}

test('install/retired-rules.mts knows a shipped old text, line endings aside, and nothing else', () =>
{
    for (const [name, text] of Object.entries(SHIPPED_OLD))
    {
        assert.ok(shippedText(name, text), `${name}: a shipped text is not known`);
        assert.ok(shippedText(name, text.replace(/\n/g, '\r\n')), `${name}: a CRLF copy is not known`);
        assert.ok(!shippedText(name, `${text}a hand edit\n`), `${name}: an edited copy reads as shipped`);
    }
    assert.ok(!shippedText('baseline-mine', 'x'), 'a name with no shipped text');
    assert.ok(!shippedText('baseline-git', null), 'an unreadable copy');
});

for (const scope of ['project', 'user', 'local'])
{
    test(`a 2.2.0-shaped stamp (${scope} scope): records the alfred-* rules, the shipped baseline-* copies beside them are pruned (audit C10)`, POSIX_ONLY, () =>
    {
        const { result: r, outs } = seedRun(['install', 'update'], SEL, {
            args: [['--scope', scope], UPDATE(scope)], each: (repo, i) => (i === 0 ? make220(repo) : null), inspect: snap,
        });
        for (const name of Object.keys(SHIPPED_OLD))
        {
            assert.ok(!(`${name}.md` in r.files), `${name}.md survived: ${outs[1]}`);
            // D5.3: a renamed file logs one `renamed:` line and never a `pruned` line beside it.
            assert.match(outAt(outs, 1), new RegExp(`renamed: rule ${name} -> ${SUCCESSOR[name]}$`, 'm'));
            assert.doesNotMatch(outAt(outs, 1), new RegExp(`rule pruned.*: ${name}\\.md`));
        }
        for (const n of SHIPPED) assert.ok(`alfred-${n}.md` in r.files && `alfred-${n}` in r.stamp, `alfred-${n} lost`);
        assert.deepStrictEqual(Object.keys(r.stamp).filter((f) => /^baseline-/.test(f)), []);
    });
}

test('a 2.2.0-shaped stamp: an edited old copy stays and is named, a CRLF one goes, and a re-run changes nothing', POSIX_ONLY, () =>
{
    const { result: r, outs, steps } = seedRun(['install', 'update', 'update'], SEL, {
        args: [[], UPDATE(), UPDATE()], inspect: snap,
        each: (repo, i) =>
        {
            if (i === 0) make220(repo, { edit: ['git'], crlf: ['memory'] });
            return snap(repo).files;
        },
    });
    assert.match(textOf(r.files, 'baseline-git.md'), /a hand edit\n$/, 'the edited copy was deleted or changed');
    assert.match(outAt(outs, 1), /!! rule kept: baseline-git\.md.*yours/, `no kept line: ${outs[1]}`);
    assert.ok(!('baseline-memory.md' in r.files), 'a CRLF copy of a shipped text survived');
    assert.ok(!('baseline-quality-gates.md' in r.files), 'an unedited copy survived');
    assert.deepStrictEqual(steps[2], steps[1], 'the re-run changed the rules folder');
    assert.ok(!/rule pruned/.test(outAt(outs, 2)), `the re-run pruned again: ${outs[2]}`);
});

// 2026-10-21: alfred-git retired and baseline-git's successor became alfred-preferences. A 2.8.0 stamp records alfred-git,
// not the new successor, so the leftover claim follows the rename chain: the recorded git copy and a shipped baseline-git
// left beside it both go, and the read-back maps the git copy to the preferences rule.
test('a 2.8.0-shaped stamp records alfred-git: the git copy and a leftover shipped baseline-git both go', POSIX_ONLY, () =>
{
    const { result: r, outs } = seedRun(['install', 'update'], SEL, {
        args: [[], UPDATE()], inspect: snap,
        each: (repo, i) =>
        {
            if (i !== 0) return;
            const dir = oldShape(repo);
            fs.renameSync(path.join(dir, 'alfred-preferences.md'), path.join(dir, 'alfred-git.md'));
            fs.writeFileSync(path.join(dir, 'baseline-git.md'), SHIPPED_OLD['baseline-git']);
            const rows: [string, string | null][] = Object.entries(stampRules(repo)).filter(([name]) => name !== 'alfred-preferences');
            rows.push(['alfred-git', hashItem(path.join(dir, 'alfred-git.md'))]);
            const text = fs.readFileSync(stampOf(repo), 'utf8');
            fs.writeFileSync(stampOf(repo), text.replace(/^library-rules: .*$/m, `library-rules: ${rows.map(([n, h]) => `${n}=${h}`).join(',')}`));
        },
    });
    assert.ok(!('alfred-git.md' in r.files), `the recorded git copy survived: ${outs[1]}`);
    assert.ok(!('baseline-git.md' in r.files), `the shipped baseline-git survived: ${outs[1]}`);
    assert.ok('alfred-preferences.md' in r.files && 'alfred-preferences' in r.stamp && !('alfred-git' in r.stamp), 'the successor is written and recorded');
    // D5.3: both old files are renamed to the preferences rule, each said once by its `renamed:` line, never by a `pruned` one.
    assert.match(outAt(outs, 1), /^==> renamed: rule alfred-git -> alfred-preferences$/m);
    assert.match(outAt(outs, 1), /^==> renamed: rule baseline-git -> alfred-preferences$/m);
    assert.doesNotMatch(outAt(outs, 1), /rule pruned.*: (alfred|baseline)-git\.md/);
});

test('a stamp that records rules but not the old copy\'s successor: the copy stays, named', POSIX_ONLY, () =>
{
    const { result: r, outs } = seedRun(['install', 'update'], SEL, {
        args: [[], UPDATE()], inspect: snap, each: (repo, i) => (i === 0 ? make220(repo, { unrecord: ['quality-gates'] }) : null),
    });
    assert.strictEqual(r.files['baseline-quality-gates.md'], SHIPPED_OLD['baseline-quality-gates']);
    assert.match(outAt(outs, 1), /!! rule kept: baseline-quality-gates\.md.*yours/, outs[1]);
    assert.ok(!('baseline-git.md' in r.files), 'a copy whose successor is recorded survived');
});

// installer:F4 - a rule copy goes through the same claim test a skill does: a same-named file the stamp does not record is the
// project's own unless the install is a legacy one with no stamp (planted below: a stack env key and three rule files only the
// stack names) and its opening line is the shipped rule's (an older copy of the stack's). On a fresh install it is the user's.
test('a project\'s own rule under a shipped name is kept and named, never overwritten; an older stack copy still updates (audit F4)', POSIX_ONLY, () =>
{
    const shipped = fs.readFileSync(path.join(import.meta.dirname, '..', 'stack', 'rules', 'sql-conventions.md'), 'utf8');
    const { result: r, out } = seedRun('install', `${SEL}rule csharp-conventions\nrule sql-conventions\n`, {
        inspect: snap,
        prepare: (repo) =>
        {
            fs.mkdirSync(rulesOf(repo), { recursive: true });
            fs.writeFileSync(path.join(repo, '.claude', 'settings.json'), '{"env":{"ALFRED_CODE_HOOKS_OFF":""}}\n');
            for (const own of ['alfred-interaction', 'alfred-preferences', 'alfred-navigation']) fs.writeFileSync(path.join(rulesOf(repo), `${own}.md`), `old ${own}\n`);
            fs.writeFileSync(path.join(rulesOf(repo), 'csharp-conventions.md'), 'MY OWN C# RULES\n');
            fs.writeFileSync(path.join(rulesOf(repo), 'sql-conventions.md'), `${shipped}\nan older tail\n`);
        },
    });
    assert.match(out, /no stamp: an unstamped legacy install/, 'the planted tree reads as a legacy install');
    assert.strictEqual(r.files['csharp-conventions.md'], 'MY OWN C# RULES\n', 'the project\'s rule was overwritten');
    assert.match(out, /!! rule kept: csharp-conventions/, out);
    assert.ok(!('csharp-conventions' in r.stamp), 'a kept rule is never recorded');
    assert.strictEqual(r.files['sql-conventions.md'], shipped, 'a copy that opens with the shipped rule is the stack\'s and is refreshed');
    assert.ok('sql-conventions' in r.stamp);
});

test('an empty rules folder holding only an old generated file: the file moves, nothing else is invented', POSIX_ONLY, () =>
{
    const { result: r } = seedRun(['install', 'update'], SEL, {
        args: [[], UPDATE()], inspect: snap,
        each: (repo, i) =>
        {
            if (i !== 0) return;
            fs.rmSync(rulesOf(repo), { recursive: true, force: true });
            fs.mkdirSync(rulesOf(repo));
            fs.writeFileSync(path.join(rulesOf(repo), 'baseline-project-run-book.md'), body('run-book'));
        },
    });
    assert.strictEqual(r.files['alfred-project-awareness.md'], body('run-book'));
    assert.ok(!('baseline-project-run-book.md' in r.files));
});
