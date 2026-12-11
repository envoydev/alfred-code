// install-store suite, part 'rules' - the setup the parts share is in install-store-fixture.mts.
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { ruleAt } from '../scripts/install/copy.mts';
import { hashItem } from '../scripts/install/library.mts';
import * as nativeRules from '../scripts/install/native-rules.mts';
import * as stamp from '../scripts/install/stamp-command.mts';
import { seedRun, outAt, present, stepAt } from '../scripts/seed-sandbox.mts';
import { stampOf, store, claude, libraryOf, tree, lineOf, bare, ALWAYS_RULES, RULE_SEL, ruleNames, unmove } from './install-store-fixture.mts';

const sourceRule = (name: string) => fs.readFileSync(path.join(import.meta.dirname, '..', 'stack', 'rules', `${name}.md`), 'utf8');
const ruleTree = (repo: string) => Object.fromEntries([...ruleNames(store(repo, 'rules')).map((n) => [`st/${n}`, hashItem(store(repo, 'rules', `${n}.md`))]),
    ...ruleNames(claude(repo, 'rules')).map((n) => [`cl/${n}`, hashItem(claude(repo, 'rules', `${n}.md`))])]);
test('rules: a fresh install writes every library rule to .alfred/stack/rules and a marked copy to .claude/rules; a second run changes nothing', () =>
{
    const { result, steps } = seedRun(['install', 'update', 'update'], RULE_SEL, {
        each: (repo) => ({ tree: ruleTree(repo), stamp: bare(fs.readFileSync(stampOf(repo), 'utf8')) }),
        inspect: (repo) => ({ inStore: ruleNames(store(repo, 'rules')), native: ruleNames(claude(repo, 'rules')), lib: libraryOf(repo),
            root: fs.readFileSync(store(repo, 'rules', 'alfred-docs-root.md'), 'utf8'), rootHash: hashItem(store(repo, 'rules', 'alfred-docs-root.md')),
            always: lineOf(fs.readFileSync(stampOf(repo), 'utf8'), 'installed-always-rules'),
            marked: Object.fromEntries(ruleNames(store(repo, 'rules')).map((n) => [n, fs.readFileSync(claude(repo, 'rules', `${n}.md`), 'utf8')])),
            stored: Object.fromEntries(ruleNames(store(repo, 'rules')).map((n) => [n, fs.readFileSync(store(repo, 'rules', `${n}.md`), 'utf8')])) }),
    });
    for (const n of ALWAYS_RULES) assert.ok(result.inStore.includes(n), `${n} in the store: ${result.inStore}`);
    assert.deepStrictEqual(Object.keys(result.lib.rules).filter((n) => !result.native.includes(n)), [], 'every library rule is a native file too');
    for (const n of Object.keys(result.lib.rules)) assert.strictEqual(result.marked[n], nativeRules.withMarker(present(result.stored[n], `the stored ${n}`)), `${n}: the store text under the marker`);
    assert.match(result.root, /This install's root: `[^`_]+`/);
    assert.strictEqual(result.lib.rules['alfred-docs-root'], result.rootHash, 'the stamp records the stamped docs-root rule');
    for (const n of ALWAYS_RULES.slice(0, 6)) assert.ok(present(result.always, 'the installed-always-rules line').split(',').includes(n), `installed-always-rules lists ${n}: ${result.always}`);
    assert.deepStrictEqual(stepAt(steps, 2), stepAt(steps, 1), 'a second update changes no rule file and no stamp line');
});
test('rules: an update moves the stamped rules, re-copies an edited one as today, and leaves a generated and the user\'s own rule', () =>
{
    const mine = 'my own rule\n';
    const { outs, result } = seedRun(['install', 'update'], RULE_SEL, {
        each: (repo, i) =>
        {
            if (i !== 0) return null;
            unmove(repo);
            fs.appendFileSync(claude(repo, 'rules', 'alfred-security.md'), '\nmy edit\n');
            for (const n of ['mine', 'alfred-awareness']) fs.writeFileSync(claude(repo, 'rules', `${n}.md`), mine);
            return null;
        },
        inspect: (repo) => ({ inStore: ruleNames(store(repo, 'rules')), native: ruleNames(claude(repo, 'rules')),
            interaction: fs.readFileSync(store(repo, 'rules', 'alfred-interaction.md'), 'utf8'),
            kept: ['mine', 'alfred-awareness'].map((n) => fs.readFileSync(claude(repo, 'rules', `${n}.md`), 'utf8')) }),
    });
    assert.match(outAt(outs, 1), /rule moved to the store: alfred-interaction$/m);
    assert.match(outAt(outs, 1), /overwriting a hand-edited copy: rule alfred-security$/m, 'the edited copy is refreshed as an update does today');
    assert.strictEqual(result.interaction, sourceRule('alfred-interaction'));
    for (const n of ALWAYS_RULES) assert.ok(result.inStore.includes(n), n);
    assert.deepStrictEqual(result.native.sort(), ['alfred-awareness', 'alfred-rules', 'mine', ...ALWAYS_RULES].sort(), 'the canary and the picked rules are native too');
    assert.deepStrictEqual(result.kept, [mine, mine]);
});
test('rules: a failed move leaves every rule native this run, the docs-root rule stamped at the hash the stamp records', () =>
{
    const { outs, result } = seedRun(['install', 'update'], RULE_SEL, {
        each: (repo, i) => { if (i === 0) { unmove(repo); fs.rmdirSync(store(repo, 'rules')); fs.writeFileSync(store(repo, 'rules'), 'a file'); } return null; },
        inspect: (repo) => ({ native: ruleNames(claude(repo, 'rules')), lib: libraryOf(repo),
            root: fs.readFileSync(claude(repo, 'rules', 'alfred-docs-root.md'), 'utf8'), rootHash: hashItem(claude(repo, 'rules', 'alfred-docs-root.md')) }),
    });
    assert.match(outAt(outs, 1), / {2}!! rules stay in \.claude this run/);
    for (const n of ALWAYS_RULES) assert.ok(result.native.includes(n), n);
    assert.match(result.root, /This install's root: `[^`_]+`/);
    assert.strictEqual(result.lib.rules['alfred-docs-root'], result.rootHash);
});
test('rules: a fresh install whose store rules path is a file writes the rules to .claude/rules and says so', () =>
{
    const { out, result } = seedRun('install', RULE_SEL, {
        prepare: (repo) => { fs.mkdirSync(path.join(repo, '.alfred', 'stack'), { recursive: true }); fs.writeFileSync(store(repo, 'rules'), 'a file'); },
        inspect: (repo) => ({ native: ruleNames(claude(repo, 'rules')), root: fs.readFileSync(claude(repo, 'rules', 'alfred-docs-root.md'), 'utf8') }),
    });
    assert.match(out, / {2}!! rules stay in \.claude this run/);
    for (const n of ALWAYS_RULES) assert.ok(result.native.includes(n), n);
    assert.match(result.root, /This install's root: `[^`_]+`/);
});
test('rules: a rule held in both folders - the .claude copy at its stamped hash goes, an edited one stays and is named', () =>
{
    const { outs, result } = seedRun(['install', 'update'], RULE_SEL, {
        each: (repo, i) =>
        {
            if (i !== 0) return null;
            fs.mkdirSync(claude(repo, 'rules'), { recursive: true });
            for (const n of ['alfred-interaction', 'alfred-security']) fs.copyFileSync(store(repo, 'rules', `${n}.md`), claude(repo, 'rules', `${n}.md`));
            fs.appendFileSync(claude(repo, 'rules', 'alfred-security.md'), '\nmy edit\n');
            return null;
        },
        inspect: (repo) => ({ native: ruleNames(claude(repo, 'rules')), store: fs.readFileSync(store(repo, 'rules', 'alfred-interaction.md'), 'utf8'),
            edited: fs.readFileSync(claude(repo, 'rules', 'alfred-security.md'), 'utf8'),
            interaction: fs.readFileSync(claude(repo, 'rules', 'alfred-interaction.md'), 'utf8') }),
    });
    assert.strictEqual(result.interaction, nativeRules.withMarker(sourceRule('alfred-interaction')), 'the unedited copy went and the marked native one took its place');
    assert.match(outAt(outs, 1), /rule kept, yours: \.claude\/rules\/alfred-security\.md/, 'the edited one is named as the user\'s');
    assert.deepStrictEqual(result.native.sort(), ['alfred-rules', ...ALWAYS_RULES].sort());
    assert.strictEqual(result.store, sourceRule('alfred-interaction'));
    assert.match(result.edited, /my edit/);
    assert.strictEqual(outAt(outs, 1).split('\n').filter((l) => /!! rule.*alfred-security/.test(l)).length, 1, 'the edited copy is named once');
    assert.doesNotMatch(outAt(outs, 1), /held in \.claude\/rules too/);
});
test('rules: a user\'s unmarked, edited rule file is named once as kept, yours on every update - never also as held twice', () =>
{
    const mine = 'my own security rule\n';
    const { outs, result } = seedRun(['install', 'update', 'update', 'update'], RULE_SEL, {
        each: (repo, i) => { if (i === 0) fs.writeFileSync(claude(repo, 'rules', 'alfred-security.md'), mine); return null; },
        inspect: (repo) => ({ kept: fs.readFileSync(claude(repo, 'rules', 'alfred-security.md'), 'utf8') }),
    });
    assert.strictEqual(result.kept, mine, 'the user\'s text is never replaced');
    for (const out of outs.slice(1))
    {
        assert.strictEqual(out.split('\n').filter((l) => /alfred-security/.test(l) && /!! rule/.test(l)).length, 1, `one line names it: ${out.split('\n').filter((l) => /alfred-security/.test(l)).join(' | ')}`);
        assert.match(out, /!! rule kept, yours: \.claude\/rules\/alfred-security\.md - it has no alfred-code marker/);
        assert.doesNotMatch(out, /held in \.claude\/rules too/);
    }
});
test('rules: an uninstall takes the store rules at their hash, keeps an edited one, and takes the old shape too', () =>
{
    for (const old of [false, true])
    {
        const { result } = seedRun(['install', 'uninstall'], RULE_SEL, {
            each: (repo, i) =>
            {
                if (i !== 0) return null;
                if (old) unmove(repo);
                fs.appendFileSync(old ? claude(repo, 'rules', 'alfred-security.md') : store(repo, 'rules', 'alfred-security.md'), '\nmy edit\n');
                return null;
            },
            inspect: (repo) => ({ inStore: ruleNames(store(repo, 'rules')), native: ruleNames(claude(repo, 'rules')) }),
        });
        assert.deepStrictEqual(old ? result.native : result.inStore, ['alfred-security'], `old shape ${old}`);
        assert.deepStrictEqual(old ? result.inStore : result.native, [], `old shape ${old}`);
    }
});
test('rules: the read-back lists the rules found in the store', () =>
{
    const { outs } = seedRun(['install', 'update'], RULE_SEL, { args: [[], ['--installed-only', '--print-plan']] });
    const plan = (/^plan rules: (.*)$/m.exec(outAt(outs, 1)) || [])[1] || '';
    for (const n of ALWAYS_RULES) assert.ok(plan.split(' ').includes(n), `${n} read back: ${plan}`);
});
test('copy: ruleAt names the store file when it exists, else the .claude/rules one', () =>
{
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rule-at-'));
    try
    {
        assert.strictEqual(ruleAt(root, 'a'), path.join(root, '.claude', 'rules', 'a.md'));
        fs.mkdirSync(store(root, 'rules'), { recursive: true });
        fs.writeFileSync(store(root, 'rules', 'a.md'), 'a');
        assert.strictEqual(ruleAt(root, 'a.md'), store(root, 'rules', 'a.md'));
        assert.strictEqual(ruleAt(root, 'b'), path.join(root, '.claude', 'rules', 'b.md'));
    }
    finally { fs.rmSync(root, { recursive: true, force: true }); }
});
