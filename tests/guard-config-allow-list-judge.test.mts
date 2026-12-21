// guard-config-allow-list-judge.test.mts - a judge that throws asks (judgeSwitch, guard-config-protection-switches.mts): on every route the real judges catch, the reviewer's inputs
// included, with the wording its hit gives. The first cases of judgeSwitch are guard-config-allow-list.test.mts; the helpers are audit-2026-11-03-guard-asks-fixture.mts.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { TMP, project, settings } from './audit-2026-11-03-guard-asks-fixture.mts';
import type { Hit, Payload } from '../stack/hooks/guard-config-protection-types.mts';
const { judgeSwitch, allowAskLine } = await import('../stack/hooks/guard-config-protection-switches.mts');
const { guardConfigProtectionState: cell } = await import('../stack/hooks/guard-config-protection-state.mts');

const throws = (): Hit | null => { throw new Error('x'); };
const shell = (command: string): Payload => ({ tool_name: 'Bash', tool_input: { command } });

// What the real judges catch and the fallback once missed. A throwing judge must ask on each: every one names a switch-off by a word the first list lacked.
test('a judge that throws asks on the routes the real judges catch', async (t) =>
{
    const cases: Array<[string, Payload]> = [
        ['claude plugins disable', shell('claude plugins disable alfred-code')],
        ['a quoted verb', shell('claude plugin "dis"able alfred-code')],
        ['cd into the hooks folder, then a twin', shell('cd .claude/hooks && cp /tmp/x.js shell-guards.js')],
        ['cp into the hooks folder', shell('cp /tmp/shell-guards.js .claude/hooks/')],
        ['a twin by name', shell('cp /tmp/x.js file-guards.js')],
        ['the cross guard twin', shell('cp /tmp/x.js guard-cross-project-write.js')],
        ['rsync into .claude', shell('rsync -a cfg/ .claude/')],
        ['tar -C .claude', shell('tar -C .claude -xf x.tar')],
        ['unzip -d the data root', shell('unzip -o x.zip -d .alfred')],
        ['rm -rf .claude', shell('rm -rf .claude')],
        ['cp -r into the data root', shell('cp -r src2/. .alfred/')],
        ['a quoted settings path', shell(`echo {} > .claude/sett''ings.json`)],
        ['a quoted file name by parts', shell(`echo {} > cfg/"sett"ings.json`)],
        ['mv onto the variables file', shell('mv other.json .alfred/variables.json')],
        ['tee onto the variables file', shell('tee .alfred/variables.json < other.json')],
    ];
    for (const [name, payload] of cases) await t.test(name, () => { const hit = judgeSwitch(payload, throws); assert.ok(hit && hit.unread, `a throwing judge asks: ${name}`); });
    await t.test('a command that names no watched word still passes', () => assert.strictEqual(judgeSwitch(shell('ls src && git status'), throws), null));
});

test('a judge that throws asks on a write to a watched file through a link', () =>
{
    const p = project('judge-link');
    const target = p.file('.claude/settings.json', settings({ enabledPlugins: { 'alfred-code@envoydev': true } }));
    const link = path.join(p.root, 'cfg-link');
    fs.symlinkSync(target, link);
    Object.assign(cell, { ROOT: p.root, CWD: p.root, HOME_DIR: p.home, HOOKS_DIR: path.join(p.root, '.claude', 'hooks'), watched: null, nativePath: (x: unknown) => String(x) });
    try
    {
        const inputs: Array<[string, NonNullable<Payload['tool_input']>]> = [['a Write of {}', { file_path: link, content: '{}' }], ['an Edit that drops the core key', { file_path: link, old_string: '"alfred-code@envoydev": true', new_string: '' }]];
        for (const [what, input] of inputs)
        {
            const hit = judgeSwitch({ tool_name: 'Write', tool_input: input }, throws);
            assert.ok(hit && hit.unread, `${what} through a link path asks, since the file it names is watched`);
            assert.strictEqual(hit.shown, '.claude/settings.json', 'the hit names the watched file');
        }
        assert.strictEqual(judgeSwitch({ tool_name: 'Write', tool_input: { file_path: path.join(p.root, 'src', 'a.ts'), content: 'x' } }, throws), null, 'a file that is not watched passes');
    }
    finally { cell.watched = null; }
});

test('a throw hit names the file, or the call, and speaks of the list only when the list is all it names', () =>
{
    const at = path.join(TMP, 'judge-unit', 'src', 'a.ts');
    const write = (content: string): Payload => ({ tool_name: 'Write', tool_input: { file_path: at, content } });
    const off = judgeSwitch(write('ALFRED_CODE_HOOKS_OFF'), throws);
    assert.strictEqual(off?.shown, 'the call', 'no watched file is named, so the hit says so and never a constant name');
    assert.strictEqual(off?.allowAdded, undefined, 'a switch-off name keeps the guard-off text');
    for (const [what, payload] of [['the key', write('AllowWriteOutside')], ['the env name', shell('echo ALLOW_WRITE_OUTSIDE')], ['the file', shell('cp x .alfred/variables.json')]] as Array<[string, Payload]>)
    {
        const hit = judgeSwitch(payload, throws);
        assert.deepStrictEqual(hit?.allowAdded, [], `${what}: only list names matched, so the list's text is used`);
        assert.strictEqual(hit?.shown, 'the call');
    }
    assert.strictEqual(judgeSwitch(write('AllowWriteOutside disableAllHooks'), throws)?.allowAdded, undefined, 'a list name beside a switch-off name keeps the guard-off text');
});

test('a throw hit on a watched file carries its kind, and the call case is worded on its own', () =>
{
    const p = project('judge-kind');
    const vars = p.file('.alfred/variables.json', '{}');
    const local = p.file('.claude/settings.local.json', '{}');
    Object.assign(cell, { ROOT: p.root, CWD: p.root, HOME_DIR: p.home, HOOKS_DIR: path.join(p.root, '.claude', 'hooks'), watched: null, nativePath: (x: unknown) => String(x) });
    try
    {
        const onVars = judgeSwitch({ tool_name: 'Write', tool_input: { file_path: vars, content: '{' } }, throws);
        assert.strictEqual(onVars?.kind, 'variables', 'a throw on variables.json says which list file it is');
        assert.strictEqual(judgeSwitch({ tool_name: 'Write', tool_input: { file_path: local, content: '{' } }, throws)?.kind, 'settings');
        const onCall = judgeSwitch({ tool_name: 'Write', tool_input: { file_path: path.join(p.root, 'src', 'a.ts'), content: 'AllowWriteOutside' } }, throws);
        assert.strictEqual(onCall?.kind, undefined, 'a call that names no file has no kind');
        const file = allowAskLine(onVars as Hit);
        assert.match(file, /^lands \.alfred\/variables\.json by a call this hook could not judge, which names \.alfred\/variables\.json, so what it adds to AllowWriteOutside is unknown$/);
        const call = allowAskLine(onCall as Hit);
        assert.match(call, /^is a call this hook could not judge, which names AllowWriteOutside, so what it adds to AllowWriteOutside or ALFRED_CODE_ALLOW_WRITE_OUTSIDE is unknown$/);
        assert.doesNotMatch(call, /lands the call/, 'never "lands the call by a call"');
    }
    finally { cell.watched = null; }
});
