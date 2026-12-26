// Lint check 48's own decisions, on plain values: how a hook is launched, which hook file nothing wires, and the gate each
// wired hook carries. tests/lint-skills.test.mts holds the check to the live tree.
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { copiedHookFiles, lintHooksEntry } from '../scripts/lint-hooks-entry/effects.mts';
import { gateFinding, launchedHooks, unwiredFindings, wiredHooks } from '../scripts/lint-hooks-entry/judge.mts';
import * as fileGuards from '../stack/hooks/file-guards-command.mts';
import * as shellGuards from '../stack/hooks/shell-guards-command.mts';

const HOOKS = path.join(import.meta.dirname, '..', 'stack', 'hooks');
const launch = (file: string) => ({ command: 'node', args: [`\${CLAUDE_PLUGIN_ROOT}/stack/hooks/${file}`] });

test('a launch in exec form names its file; a shell command, another program and a path elsewhere are findings', () =>
{
    const onDisk = new Set(['a.js', 'b.js']);
    assert.deepStrictEqual(launchedHooks({ Stop: [{ hooks: [launch('a.js')] }], PreToolUse: [{ hooks: [launch('b.js')] }] }, onDisk), { files: ['a.js', 'b.js'], findings: [] });
    const wrong = launchedHooks({ Stop: [{ hooks: [{ command: 'node "stack/hooks/a.js"' }, { command: 'bash', args: ['a.js'] }, { command: 'node', args: ['/elsewhere/a.js'] }] }] }, onDisk);
    assert.deepStrictEqual(wrong.files, []);
    assert.strictEqual(wrong.findings.length, 3);
    for (const finding of wrong.findings) assert.match(finding, /every hook launches in exec form/);
});

test('a launched file that is not in stack/hooks/ is a finding', () =>
{
    const got = launchedHooks({ Stop: [{ hooks: [launch('gone.js')] }] }, new Set(['a.js']));
    assert.deepStrictEqual(got.findings, ['the core wires gone.js, which is not in stack/hooks/.']);
});

test('a dispatcher wires the files it runs, and only while it is launched itself', () =>
{
    const riders = { 'shell.js': ['one.js', 'two.js'] };
    assert.deepStrictEqual([...wiredHooks(['shell.js'], riders)], ['shell.js', 'one.js', 'two.js']);
    assert.deepStrictEqual([...wiredHooks(['other.js'], riders)], ['other.js']);
});

test('a code file nothing wires and no copy list names is a finding; data, a wired and a copied file are none', () =>
{
    const found = unwiredFindings(['wired.js', 'copied.mts', 'stray.mts', 'table.json'], new Set(['wired.js']), new Set(['copied.mts']));
    assert.strictEqual(found.length, 1);
    assert.match(found[0] ?? '', /^stack\/hooks\/stray\.mts is wired by nothing/);
});

test('the copied files are the installer\'s own lists, so a hook file the copy route forgets is found; a dispatcher still needs its row', () =>
{
    const copied = copiedHookFiles();
    assert.ok(copied.has('hook-prelude.mts') && copied.has('docs.js'));
    for (const dispatcher of [shellGuards.SELF, fileGuards.SELF]) assert.ok(!copied.has(`${dispatcher}.js`), `${dispatcher} is wired by the manifest alone`);
    const names = fs.readdirSync(HOOKS);
    const forgotten = new Set([...copied].filter((name) => name !== 'hook-prelude.mts'));
    assert.ok(unwiredFindings(names, new Set(), forgotten).some((finding) => finding.startsWith('stack/hooks/hook-prelude.mts is wired by nothing')));
    assert.deepStrictEqual(lintHooksEntry(), [], 'the live tree is clean');
});

test('a wired hook names itself in standDown, with options or without; a dispatcher steps aside for its copied twin', () =>
{
    const gated = (call: string): string => `// STACK HOOK GATES\n${call}\n`;
    assert.strictEqual(gateFinding('a-hook.js', gated("standDown('a-hook')"), false), null);
    assert.strictEqual(gateFinding('a-hook.js', gated("standDown('a-hook', { setUp: false })"), false), null);
    assert.match(gateFinding('a-hook.js', gated("standDown('a-hook-2')"), false) ?? '', /names another hook in standDown\(\)/);
    assert.match(gateFinding('a-hook.js', "standDown('a-hook')", false) ?? '', /carries no stand-down gate/);
    assert.strictEqual(gateFinding('shell.js', gated("yieldToCopiedTwin('shell')"), true), null);
    assert.match(gateFinding('shell.js', gated("standDown('shell')"), true) ?? '', /does not step aside for its copied twin/);
});
