// install-renames suite, part 'overrides-merge' - the setup the parts share is in install-renames-fixture.mts.
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { loadManifest } from '../scripts/install/manifest.mts';
import { writeSettings, mergedOverride } from '../scripts/install/settings.mts';
import { present } from '../scripts/seed-sandbox.mts';
import { ROOT, skill, MERGED, UMB, UMB2, PLAIN, overridesWith, naming, type RenamedMap } from './install-renames-fixture.mts';

const CURRENT_THREE = { 'capture-architecture-quality': 'off', 'capture-code-quality': 'off', 'capture-test-coverage': 'off' };
function overridesAfter(overrides: Record<string, string>)
{
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'renames-merged-'));
    try
    {
        const file = path.join(dir, 'settings.json');
        fs.writeFileSync(file, JSON.stringify({ skillOverrides: overrides }));
        const logs: string[] = [];
        writeSettings({ file, renamed: MERGED, log: (m: string) => logs.push(m), note: (m: string) => assert.fail(m) });
        return { overrides: JSON.parse(fs.readFileSync(file, 'utf8')).skillOverrides, logs: logs.join('\n') };
    }
    finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
test('the renamed map carries renamedTopics as renamed.topics, each key a renamed skill', () =>
{
    const { topics, skills } = loadManifest(ROOT).renamed;
    assert.ok(topics && typeof topics === 'object' && !Array.isArray(topics), 'renamed.topics is an object');
    for (const old of Object.keys(topics)) assert.ok(Object.hasOwn(skills, old), `${old} is a renamed skill`);
});
test('skillOverrides merge: one part off alone is not carried', () =>
{
    const r = overridesAfter({ 'capture-test-coverage': 'off', 'my-own-skill': 'off' });
    assert.deepStrictEqual(r.overrides, { 'my-own-skill': 'off' }, 'no capture-quality key, the old key gone');
    assert.match(r.logs, /skillOverrides capture-test-coverage \('off'\) not carried - capture-quality holds three parts; set capture-quality yourself to switch them all/);
});
test('skillOverrides merge: all three off are carried', () =>
{
    assert.deepStrictEqual(overridesAfter({ ...CURRENT_THREE }).overrides, { 'capture-quality': 'off' });
});
test('skillOverrides merge: a mixed spelling counts per part', () =>
{
    const r = overridesAfter({ 'alfred-capture-code-quality': 'off', 'capture-architecture-quality': 'off', 'capture-test-coverage': 'off' });
    assert.deepStrictEqual(r.overrides, { 'capture-quality': 'off' });
});
test('skillOverrides merge: one off and one on are not carried', () =>
{
    const r = overridesAfter({ ...CURRENT_THREE, 'capture-code-quality': 'on' });
    assert.deepStrictEqual(r.overrides, {});
    for (const old of Object.keys(CURRENT_THREE)) assert.match(r.logs, new RegExp(`skillOverrides ${old} \\('(off|on)'\\) not carried`), old);
});
test('skillOverrides merge: a non-off value follows the same rule', () =>
{
    const r = overridesAfter({ 'capture-code-quality': 'user-invocable-only' });
    assert.deepStrictEqual(r.overrides, {});
    assert.match(r.logs, /skillOverrides capture-code-quality \('user-invocable-only'\) not carried/);
});
test('skillOverrides merge: the new key already set stays, the old key goes', () =>
{
    assert.deepStrictEqual(overridesAfter({ 'capture-quality': 'on', 'capture-test-coverage': 'off' }).overrides, { 'capture-quality': 'on' });
});
test('skillOverrides merge: a one-to-one rename is carried as today', () =>
{
    const r = overridesAfter({ 'loop-test-coverage': 'off' });
    assert.deepStrictEqual(r.overrides, { 'loop-test-coverage-quality': 'off' });
    assert.match(r.logs, /skillOverrides loop-test-coverage re-keyed loop-test-coverage-quality/);
});
test('skillOverrides merge: the local inherited path takes the same test', () =>
{
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'renames-merged-local-'));
    try
    {
        const sharedFile = path.join(dir, 'settings.json');
        const localFile = path.join(dir, 'settings.local.json');
        const run = (shared: Record<string, string>) =>
        {
            fs.writeFileSync(sharedFile, JSON.stringify({ skillOverrides: shared }));
            fs.writeFileSync(localFile, JSON.stringify({ env: {} }));
            const before = fs.readFileSync(sharedFile, 'utf8');
            const logs: string[] = [];
            writeSettings({ file: localFile, renamed: MERGED, inheritedOverrides: shared, log: (m: string) => logs.push(m), note: (m: string) => assert.fail(m) });
            assert.strictEqual(fs.readFileSync(sharedFile, 'utf8'), before, 'settings.json is never written at local scope');
            return { local: JSON.parse(fs.readFileSync(localFile, 'utf8')), logs: logs.join('\n') };
        };
        const alone = run({ 'capture-test-coverage': 'off' });
        assert.strictEqual(alone.local.skillOverrides, undefined, 'nothing set in settings.local.json');
        assert.match(alone.logs, /capture-test-coverage.* - a project-scope update applies the rule there/);
        const all = run({ ...CURRENT_THREE });
        assert.deepStrictEqual(all.local.skillOverrides, { 'capture-quality': 'off' });
    }
    finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
const NO_SWITCH = (old: string, value: string, tail: string) => `  !! settings.json: skillOverrides ${old}: '${value}' has no key after the merge - u has no per-part switch; ${tail}`;
function localWith(renamed: RenamedMap, shared: Record<string, string>)
{
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'renames-umbrella-local-'));
    try
    {
        const sharedFile = path.join(dir, 'settings.json');
        const localFile = path.join(dir, 'settings.local.json');
        fs.writeFileSync(sharedFile, JSON.stringify({ skillOverrides: shared }));
        fs.writeFileSync(localFile, JSON.stringify({ env: {} }));
        const before = fs.readFileSync(sharedFile, 'utf8');
        const logs: string[] = [];
        writeSettings({ file: localFile, renamed, inheritedOverrides: shared, log: (m: string) => logs.push(m), note: (m: string) => assert.fail(m) });
        assert.strictEqual(fs.readFileSync(sharedFile, 'utf8'), before, 'settings.json is never written at local scope');
        return { overrides: JSON.parse(fs.readFileSync(localFile, 'utf8')).skillOverrides, logs };
    }
    finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
test('mergedOverride reads the umbrella\'s parts', () =>
{
    const both = { 'old-a': 'off', 'old-b': 'off' };
    assert.strictEqual(mergedOverride(both, 'u', UMB).carry, false, 'part c has no spelling');
    assert.deepStrictEqual(mergedOverride(both, 'u', UMB2), { carry: true, value: 'off', olds: ['old-a', 'old-b'] });
    assert.deepStrictEqual(mergedOverride({ ...both, 'old-plain': 'off' }, 'u', { ...PLAIN, parts: UMB2.parts }).olds, ['old-a', 'old-b'], 'a plain spelling is no part\'s old name');
});
test('an older plain spelling keeps the plain re-key beside a topic row', () =>
{
    const alone = overridesWith(PLAIN, { 'old-plain': 'off' });
    assert.deepStrictEqual(alone.overrides, { u: 'off' });
    assert.ok(alone.logs.some((l) => /skillOverrides old-plain re-keyed u/.test(l)), alone.logs.join('\n'));
    const beside = overridesWith(PLAIN, { 'old-plain': 'off', 'old-a': 'on' });
    assert.deepStrictEqual(beside.overrides, { u: 'off' }, 'the merge loop first, then the plain value carries');
    // the line names the value the plain spelling carries, never 'unset' over a key the next loop sets (3.5.0 review M1)
    assert.deepStrictEqual(beside.logs.filter((l) => l.includes('!!')), [NO_SWITCH('old-a', 'on', 'it takes \'off\' from old-plain')]);
});
test('a part not carried beside an older plain spelling names what the plain spelling carries', () =>
{
    const r = overridesWith({ ...MERGED, skills: { ...MERGED.skills, 'old-quality': 'capture-quality' } }, { 'capture-test-coverage': 'off', 'old-quality': 'on' });
    assert.deepStrictEqual(r.overrides, { 'capture-quality': 'on' });
    assert.ok(r.logs.some((l) => /capture-test-coverage \('off'\) not carried - capture-quality holds three parts; it takes 'on' from old-quality/.test(l)), r.logs.join('\n'));
});
test('an umbrella that cannot carry names each old key once', () =>
{
    const r = overridesWith(UMB, { 'old-a': 'off' });
    assert.deepStrictEqual(r.overrides, {}, 'no old-a and no u');
    assert.deepStrictEqual(naming(r.logs, 'old-a'), [NO_SWITCH('old-a', 'off', 'it stays unset')]);
    const set = overridesWith(UMB, { u: 'on', 'old-a': 'off' });
    assert.deepStrictEqual(set.overrides, { u: 'on' }, 'u untouched');
    assert.deepStrictEqual(naming(set.logs, 'old-a'), [NO_SWITCH('old-a', 'off', 'it stays \'on\'')]);
});
test('capture-quality\'s carry is unchanged', () =>
{
    const { renamed } = loadManifest(ROOT);
    assert.deepStrictEqual(overridesWith(renamed, { ...CURRENT_THREE }).overrides, { 'capture-quality': 'off' });
    const alone = overridesWith(renamed, { 'capture-test-coverage': 'off' });
    assert.deepStrictEqual(alone.overrides, {});
    assert.ok(alone.logs.some((l) => /skillOverrides capture-test-coverage \('off'\) not carried - capture-quality holds three parts; set capture-quality yourself to switch them all/.test(l)), alone.logs.join('\n'));
});
test('the three loops carry an override only when all agree, and the line says parts', () =>
{
    const olds = ['loop-code-quality', 'loop-architecture-quality', 'loop-test-coverage-quality'];
    const { renamed } = loadManifest(ROOT);
    const all = overridesWith(renamed, Object.fromEntries(olds.map((o) => [o, 'off'])));
    assert.deepStrictEqual(all.overrides, { 'loop-quality': 'off' });
    const one = overridesWith(renamed, { 'loop-code-quality': 'off' });
    assert.deepStrictEqual(one.overrides, {});
    assert.ok(one.logs.some((l) => /loop-code-quality \('off'\) not carried - loop-quality holds three parts; set loop-quality yourself/.test(l)), one.logs.join('\n'));
});
test('the umbrella rule holds on the local inherited path', () =>
{
    const none = localWith(UMB, { 'old-a': 'off', 'old-b': 'off' });
    assert.strictEqual(none.overrides, undefined, 'nothing set in settings.local.json');
    for (const old of ['old-a', 'old-b'])
    {
        const lines = naming(none.logs, old);
        assert.strictEqual(lines.length, 1, `${old} named once: ${none.logs.join('\n')}`);
        assert.match(present(lines[0], 'the line'), /!! settings\.local\.json: .*u has no per-part switch; nothing set in settings\.local\.json/);
    }
    assert.deepStrictEqual(localWith(UMB2, { 'old-a': 'off', 'old-b': 'off' }).overrides, { u: 'off' });
    assert.deepStrictEqual(localWith(PLAIN, { 'old-plain': 'off' }).overrides, { u: 'off' });
    const beside = localWith(PLAIN, { 'old-plain': 'off', 'old-a': 'on' });
    assert.deepStrictEqual(beside.overrides, { u: 'off' });
    assert.strictEqual(naming(beside.logs, 'old-a').length, 1);
    assert.match(present(naming(beside.logs, 'old-a')[0], 'the line'), /u has no per-part switch; u takes 'off' from old-plain in settings\.local\.json/);
    const { renamed } = loadManifest(ROOT);
    assert.deepStrictEqual(localWith(renamed, { ...CURRENT_THREE }).overrides, { 'capture-quality': 'off' });
    assert.ok(localWith(renamed, { 'capture-test-coverage': 'off' }).logs.some((l) => /capture-test-coverage.* - a project-scope update applies the rule there/.test(l)));
});
