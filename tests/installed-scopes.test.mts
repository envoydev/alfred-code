import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { scopesOf } from '../scripts/install/installed-scopes-command.mts';

const SCRIPT = path.join(import.meta.dirname, '..', 'scripts', 'install', 'installed-scopes.js');
const SCOPES = { 'typescript-lsp': 'global', 'claude-hud': 'project' };
const EXIT = { ok: 0, failed: 1, usage: 2 };

function run(args: string[])
{
    const result = spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' });
    return { code: result.status, out: result.stdout, err: result.stderr };
}

function withFile(text: string, check: (file: string) => void)
{
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'installed-scopes-'));
    try
    {
        const file = path.join(dir, 'installed.json');
        fs.writeFileSync(file, text);
        check(file);
    }
    finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

test('scopesOf returns the read-back\'s scopes map and an empty one for anything else', () =>
{
    assert.deepEqual(scopesOf({ scopes: SCOPES, rules: [] }), SCOPES);
    for (const bad of [null, undefined, 'x', 3, [], {}, { scopes: null }, { scopes: 'global' }]) assert.deepEqual(scopesOf(bad), {}, JSON.stringify(bad));
});

test('the script prints the scopes of the file as one JSON line, as the walk\'s node -e did', () =>
{
    withFile(JSON.stringify({ rules: ['a'], scopes: SCOPES }), (file) =>
    {
        const r = run([file]);
        assert.equal(r.code, EXIT.ok);
        assert.equal(r.out, `${JSON.stringify(SCOPES)}\n`);
    });
});

test('the script prints {} for a read-back with no scopes and reads one that starts with a BOM', () =>
{
    withFile(JSON.stringify({ rules: [] }), (file) => assert.equal(run([file]).out, '{}\n'));
    withFile(`\uFEFF${JSON.stringify({ scopes: SCOPES })}`, (file) => assert.equal(run([file]).out, `${JSON.stringify(SCOPES)}\n`));
});

test('the script exits 1 on a missing or garbage file and 2 on a wrong argument count', () =>
{
    withFile('', (file) => assert.equal(run([path.join(path.dirname(file), 'absent.json')]).code, EXIT.failed));
    withFile('not json', (file) =>
    {
        const r = run([file]);
        assert.equal(r.code, EXIT.failed);
        assert.match(r.err, /not a readable read-back/);
        assert.equal(r.out, '');
    });
    assert.equal(run([]).code, EXIT.usage);
    assert.equal(run(['a', 'b']).code, EXIT.usage);
});
