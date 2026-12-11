// Two read-only settings readers of scripts/install/settings.mts: unreadableSettings names each settings file that exists but
// does not parse (readBackSettings reads such a file as {} without a word), and sharedOnlyDeny gives the deny rows only the
// shared settings.json holds - at local scope, what the read-back sees that the run never writes.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { sharedOnlyDeny, unreadableSettings } from '../scripts/install/settings.mts';

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'settings-readers-'));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));

const claudeDirWith = (name: string, files: Record<string, string>): string =>
{
    const dir = path.join(TMP, name, '.claude');
    fs.mkdirSync(dir, { recursive: true });
    for (const [file, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, file), text);
    return dir;
};

test('unreadableSettings names only the settings files that exist and do not parse', () =>
{
    assert.deepStrictEqual(unreadableSettings(claudeDirWith('none', {})), []);
    assert.deepStrictEqual(unreadableSettings(claudeDirWith('good', { 'settings.json': '{"env":{}}', 'settings.local.json': '{}' })), []);
    assert.deepStrictEqual(unreadableSettings(claudeDirWith('bad-local', { 'settings.json': '{}', 'settings.local.json': '{"env": ' })), ['settings.local.json']);
    assert.deepStrictEqual(unreadableSettings(claudeDirWith('bad-both', { 'settings.json': 'not json', 'settings.local.json': '{,}' })), ['settings.json', 'settings.local.json']);
});

test('sharedOnlyDeny gives the shared file\'s deny rows the local file does not hold', () =>
{
    const dir = claudeDirWith('deny', {
        'settings.json': JSON.stringify({ permissions: { deny: ['Read(.env)', 'Read(secrets/**)', 'Bash(rm -rf /)'] } }),
        'settings.local.json': JSON.stringify({ permissions: { deny: ['Read(.env)'] } }),
    });
    assert.deepStrictEqual(sharedOnlyDeny(dir), ['Read(secrets/**)', 'Bash(rm -rf /)']);
});

test('sharedOnlyDeny reads a missing file, a file with no deny list or one that does not parse as holding no rows', () =>
{
    assert.deepStrictEqual(sharedOnlyDeny(claudeDirWith('deny-none', {})), []);
    assert.deepStrictEqual(sharedOnlyDeny(claudeDirWith('deny-nolist', { 'settings.json': '{"env":{}}' })), []);
    assert.deepStrictEqual(sharedOnlyDeny(claudeDirWith('deny-bad-local', { 'settings.json': '{"permissions":{"deny":["Read(.env)"]}}', 'settings.local.json': '{' })), ['Read(.env)']);
});
