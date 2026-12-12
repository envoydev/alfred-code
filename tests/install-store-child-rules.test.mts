// install-store suite, part 'child-rules' - the setup the parts share is in install-store-fixture.mts.
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { rulesFor } from '../stack/hooks/rules-session-command.mts';
import { hashItem } from '../scripts/install/library.mts';
import { gitState } from '../scripts/install/links.mts';
import * as nativeRules from '../scripts/install/native-rules.mts';
import { execCommand } from '../scripts/install/runtime.mts';
import * as workspace from '../scripts/install/workspace.mts';
import { seedRun, POSIX_ONLY, outAt, present, stepAt } from '../scripts/seed-sandbox.mts';
import { stampOf, store, claude, ledgerFiles, libraryOf, lineOf, lineIn, KID_SEL, gitInit, child, joinApi, ALWAYS_RULES, RULE_SEL, ruleNames, unmove } from './install-store-fixture.mts';

// Workspace stage 4c: a joined child holds no copy of a rule its parent holds; its own rule pick goes to the root's store.
const RULE_PICK = 'csharp-conventions';
const kidRules = (ws: string) =>
{
    const holders: [string, string][] = [['kid', path.join(ws, 'api')], ['root', ws]];
    return { kidStore: ruleNames(store(path.join(ws, 'api'), 'rules')).sort(), kidNative: ruleNames(claude(path.join(ws, 'api'), 'rules')).sort(),
        rootStore: ruleNames(store(ws, 'rules')).sort(), rootNative: ruleNames(claude(ws, 'rules')).sort(),
        texts: Object.fromEntries(holders.map(([who, dir]) => [who, Object.fromEntries(ruleNames(claude(dir, 'rules')).map((n) => [n, fs.readFileSync(claude(dir, 'rules', `${n}.md`), 'utf8')]))])),
        stored: Object.fromEntries(ruleNames(store(ws, 'rules')).map((n) => [n, fs.readFileSync(store(ws, 'rules', `${n}.md`), 'utf8')])),
        root: fs.readFileSync(stampOf(ws), 'utf8'), rootCanary: fs.existsSync(claude(ws, 'rules', 'alfred-rules.md')) };
};
const trackRules = (ws: string): void =>
{
    gitInit(ws);
    fs.writeFileSync(path.join(ws, '.gitignore'), '.claude/*\n!.claude/rules/\n.alfred/\napi/\n');
    fs.mkdirSync(claude(ws, 'rules'), { recursive: true });
    fs.writeFileSync(claude(ws, 'rules', 'team.md'), '# the team rule\n');
    execCommand('git', ['-C', ws, 'add', '-f', '.gitignore', '.claude/rules/team.md']);
    assert.strictEqual(gitState(claude(ws, 'rules')), 'visible', 'the fixture puts .claude/rules in git\'s view');
};
test('child: a joined child copies no rule its parent holds', POSIX_ONLY, () =>
{
    const { outs, steps } = child([{ at: '.' }, { at: 'api', before: joinApi, after: kidRules }]);
    const got = stepAt(steps, 1);
    assert.ok(got.rootStore.includes('alfred-security') && got.rootStore.includes('alfred-docs-root'), outAt(outs, 0));
    assert.deepStrictEqual(got.kidStore, [], outAt(outs, 1));
    assert.deepStrictEqual(got.kidNative.filter((n) => got.rootStore.includes(n)), [], outAt(outs, 1));
    assert.ok(!got.kidNative.includes('alfred-rules'), 'canary: not written below a stamped root - the root\'s reaches it');
    assert.ok(got.rootCanary, 'the root keeps its canary');
});
test('child: an update writes the root\'s picked rules to .claude/rules with the marker and the child only its own', POSIX_ONLY, () =>
{
    const { outs, steps } = child([
        { at: '.' },
        { at: 'api', sel: `${KID_SEL}rule ${RULE_PICK}\n`, before: joinApi, after: kidRules },
        { at: '.', act: 'update', after: kidRules },
        { at: 'api', act: 'update', after: kidRules },
    ]);
    const got = stepAt(steps, 3);
    for (const n of ALWAYS_RULES) assert.ok(got.rootNative.includes(n), `${n} native at the root: ${outAt(outs, 2)}`);
    assert.ok(!got.rootNative.includes(RULE_PICK), 'the member\'s pick is not the root\'s');
    assert.deepStrictEqual(got.kidNative, [RULE_PICK], outAt(outs, 3));
    assert.strictEqual(got.texts['kid']?.[RULE_PICK], nativeRules.withMarker(present(got.stored[RULE_PICK], `the stored ${RULE_PICK}`)), 'the child\'s file is the root store\'s text under the marker');
    for (const n of ALWAYS_RULES) assert.strictEqual(got.texts['root']?.[n], nativeRules.withMarker(present(got.stored[n], `the stored ${n}`)), n);
    assert.ok(!/native rules:/.test(outAt(outs, 3)), `the child\'s re-run changes nothing: ${outAt(outs, 3)}`);
});
test('child: a rule its root still holds natively (no store copy) stays the child\'s own', POSIX_ONLY, () =>
{
    // 4c review I2: a child in its own repository is never sent the root's .claude/rules, only a member's store.
    const { outs, steps } = child([{ at: '.' }, { at: 'api', before: (ws) =>
    {
        fs.mkdirSync(claude(ws, 'rules'), { recursive: true });
        fs.renameSync(store(ws, 'rules', 'alfred-security.md'), claude(ws, 'rules', 'alfred-security.md'));
        joinApi(ws);
    }, after: (ws) =>
    {
        const env = { ALFRED_CODE_WORKSPACE: '1', CLAUDE_CONFIG_DIR: path.join(path.dirname(ws), 'acct') };
        const r = rulesFor(path.join(ws, 'api'), env);
        return { ...kidRules(ws), sent: [...r.always, ...r.scoped].map((x) => x.name) };
    } }]);
    const got = stepAt(steps, 1);
    assert.ok(got.sent.includes('alfred-security'), `the child's loader sends the rule: ${outAt(outs, 1)}`);
    assert.strictEqual(got.sent.filter((n) => n === 'alfred-interaction').length + got.rootNative.filter((n) => n === 'alfred-interaction').length, 1,
        `the root's rule reaches the child once - natively from the root, never sent too: ${outAt(outs, 1)}`);
});
for (const tracked of [false, true])
{
    test(`child: a library rule only the child picked goes into the ROOT's store${tracked ? ', the root\'s .claude/rules tracked by git' : ''}`, POSIX_ONLY, () =>
    {
        const { outs, steps } = child([
            { at: '.' },
            { at: 'api', sel: `${KID_SEL}rule ${RULE_PICK}\n`, before: (ws) => { if (tracked) trackRules(ws); joinApi(ws); }, after: kidRules },
            { at: '.', act: 'update', after: kidRules },
        ]);
        const got = stepAt(steps, 1);
        assert.ok(got.rootStore.includes(RULE_PICK), outAt(outs, 1));
        assert.ok(!got.kidStore.includes(RULE_PICK), outAt(outs, 1));
        assert.deepStrictEqual(got.kidNative, [RULE_PICK], 'the child holds its own pick as a marked native file, and none of the root\'s');
        assert.ok(nativeRules.hasMarker(present(got.texts['kid']?.[RULE_PICK], 'the child rule text')));
        assert.ok(!got.rootNative.includes(RULE_PICK), 'a rule only a member picked is not native at the root');
        assert.match(lineIn(got.root, 'member-picks'), new RegExp(`(^|,)rule/${RULE_PICK}(,|$)`));
        assert.match(lineIn(got.root, 'library-rules'), new RegExp(`(^|,)${RULE_PICK}=`));
        assert.ok(stepAt(steps, 2).rootStore.includes(RULE_PICK), `the root's next run keeps the member's rule: ${outAt(outs, 2)}`);
        assert.strictEqual(lineOf(stepAt(steps, 2).root, 'member-picks'), lineOf(got.root, 'member-picks'));
    });
}
test('root: a user\'s edited, unmarked file named like a rule only a member picked is kept and named once as held twice', POSIX_ONLY, () =>
{
    const mine = 'the root\'s own csharp rule\n';
    const { outs, steps } = child([
        { at: '.' },
        { at: 'api', sel: `${KID_SEL}rule ${RULE_PICK}\n`, before: joinApi, after: kidRules },
        { at: '.', act: 'update', before: (ws) => fs.writeFileSync(claude(ws, 'rules', `${RULE_PICK}.md`), mine), after: kidRules },
        { at: '.', act: 'update', after: kidRules },
    ]);
    for (const i of [2, 3] as const)
    {
        assert.strictEqual(stepAt(steps, i).texts['root']?.[RULE_PICK], mine, `the file is never touched (run ${i})`);
        assert.ok(stepAt(steps, i).rootStore.includes(RULE_PICK), 'the member\'s pick stays in the root\'s store');
        assert.strictEqual(outAt(outs, i).split('\n').filter((l) => new RegExp(`!! rule.*${RULE_PICK}`).test(l)).length, 1, `one line names it (run ${i}): ${outAt(outs, i).split('\n').filter((l) => l.includes(RULE_PICK)).join(' | ')}`);
        assert.match(outAt(outs, i), new RegExp(`rule ${RULE_PICK} is held in \\.claude/rules too: yours is kept and loads first`));
    }
});
test('child: a locked root leaves the child\'s own rule pick in the child\'s store this run', POSIX_ONLY, () =>
{
    const { outs, steps } = child([
        { at: '.' },
        { at: 'api', sel: `${KID_SEL}rule ${RULE_PICK}\n`, before: (ws) => { joinApi(ws); fs.writeFileSync(path.join(ws, '.alfred', 'workspace.lock'), String(process.pid)); },
            after: (ws) => { fs.rmSync(path.join(ws, '.alfred', 'workspace.lock'), { force: true }); return kidRules(ws); } },
    ]);
    assert.match(outAt(outs, 1), new RegExp(`!! store: \\.\\. is locked - rules/${RULE_PICK} is added at the next run`));
    assert.ok(stepAt(steps, 1).kidStore.includes(RULE_PICK), outAt(outs, 1));
    assert.ok(!stepAt(steps, 1).rootStore.includes(RULE_PICK));
});
test('child: an inherited rule copy at its stamped hash is dropped at the update; an edited one moves into the child\'s own store', POSIX_ONLY, () =>
{
    const { outs, steps } = child([
        { at: '.' },
        { at: 'api', before: joinApi },
        { at: 'api', act: 'update', before: (ws) =>
        {
            // The child laid in the old shape: two inherited copies in .claude/rules, recorded, one edited since.
            const kid = path.join(ws, 'api');
            fs.mkdirSync(claude(kid, 'rules'), { recursive: true });
            const add = ['alfred-security', 'alfred-interaction'].map((n) => { fs.copyFileSync(store(ws, 'rules', `${n}.md`), claude(kid, 'rules', `${n}.md`)); return `${n}=${hashItem(claude(kid, 'rules', `${n}.md`))}`; });
            const text = fs.readFileSync(stampOf(kid), 'utf8');
            fs.writeFileSync(stampOf(kid), /^library-rules:/m.test(text) ? text.replace(/^library-rules: ?(.*)$/m, (l, v) => `library-rules: ${[v, ...add].filter(Boolean).join(',')}`) : `${text}library-rules: ${add.join(',')}\n`);
            fs.appendFileSync(claude(kid, 'rules', 'alfred-interaction.md'), '\nedited here\n');
        }, after: (ws) => ({ ...kidRules(ws), text: fs.readFileSync(store(path.join(ws, 'api'), 'rules', 'alfred-interaction.md'), 'utf8'), rootText: fs.readFileSync(store(ws, 'rules', 'alfred-interaction.md'), 'utf8') }) },
    ]);
    const got = stepAt(steps, 2);
    assert.deepStrictEqual(got.kidStore, ['alfred-interaction'], outAt(outs, 2));
    assert.ok(!got.kidNative.includes('alfred-security') && !got.kidNative.includes('alfred-interaction'), outAt(outs, 2));
    assert.ok(got.text.includes('edited here') && !got.rootText.includes('edited here'));
    assert.match(outAt(outs, 2), /kept: alfred-interaction\.md - .*edited here since/, outAt(outs, 2));
});
test('child: the two rendered rules stay the child\'s own when its docs root differs from the root\'s', POSIX_ONLY, () =>
{
    const { outs, steps } = child([
        { at: '.' },
        { at: 'api', before: (ws) =>
        {
            joinApi(ws);
            const f = store(ws, 'rules', 'alfred-docs-root.md');
            fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace(/This install's root: `[^`]*`/, 'This install\'s root: `elsewhere/docs`'));
        }, after: (ws) => ({ ...kidRules(ws), text: fs.readFileSync(store(path.join(ws, 'api'), 'rules', 'alfred-docs-root.md'), 'utf8') }) },
    ]);
    assert.deepStrictEqual(stepAt(steps, 1).kidStore, ['alfred-docs-root', 'alfred-preferences'], outAt(outs, 1));
    assert.ok(!stepAt(steps, 1).text.includes('elsewhere/docs') && /This install's root: `[^`_]+`/.test(stepAt(steps, 1).text), stepAt(steps, 1).text);
});
test('canary: written beside a fresh install as a files row of the ledger, never a rules entry, and the move does not take it', () =>
{
    const { steps } = seedRun(['install', 'update'], RULE_SEL, {
        each: (repo) => ({ text: fs.readFileSync(claude(repo, 'rules', 'alfred-rules.md'), 'utf8'), hash: hashItem(claude(repo, 'rules', 'alfred-rules.md')),
            row: ledgerFiles(repo)['rules/alfred-rules.md'], lib: Object.keys(libraryOf(repo).rules), inStore: ruleNames(store(repo, 'rules')) }),
    });
    for (const got of steps)
    {
        assert.strictEqual(got.text, fs.readFileSync(path.join(import.meta.dirname, '..', 'stack', 'alfred-rules.canary.md'), 'utf8'));
        assert.strictEqual(got.row, got.hash, 'its ledger row holds its hash');
        assert.ok(!got.lib.includes('alfred-rules') && !got.inStore.includes('alfred-rules'), 'never a library rule, never moved');
    }
});
test('canary: not written on a run whose rules stayed in .claude, and an untouched one from an earlier run is removed', () =>
{
    const { result } = seedRun(['install', 'update'], RULE_SEL, {
        each: (repo, i) => { if (i === 0) { unmove(repo); fs.rmdirSync(store(repo, 'rules')); fs.writeFileSync(store(repo, 'rules'), 'a file'); } return null; },
        inspect: (repo) => ({ canary: fs.existsSync(claude(repo, 'rules', 'alfred-rules.md')), row: ledgerFiles(repo)['rules/alfred-rules.md'] }),
    });
    assert.deepStrictEqual(result, { canary: false, row: undefined });
});
