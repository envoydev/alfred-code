// The stamp's `stood-down` and `mcp-denied` records (scripts/install/stamp-command.mts readStoodDown, readMcpDenied): a stamp
// is project text a clone can fill with anything, so a row of any other shape is dropped and never reaches a plugin enable or
// a deny lift.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { readMcpDenied, readStoodDown } from '../scripts/install/stamp-command.mts';

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'stamp-records-'));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));

const stampWith = (name: string, lines: string): string =>
{
    const file = path.join(TMP, name);
    fs.writeFileSync(file, `source: https://example.invalid/repo\nsha: abc\n${lines}`);
    return file;
};

test('stood-down: keeps the project and local rows in order and drops every other shape', () =>
{
    const file = stampWith('stood.stamp', 'stood-down: project:alfred-code@market, local:docs-kit@market,user:core@market,project:no-at-sign,project:a@b c\n');
    assert.deepStrictEqual(readStoodDown(file), [
        { scope: 'project', spec: 'alfred-code@market' },
        { scope: 'local', spec: 'docs-kit@market' },
    ]);
});

test('stood-down: no stamp, no line or an empty line reads as no record', () =>
{
    assert.deepStrictEqual(readStoodDown(null), []);
    assert.deepStrictEqual(readStoodDown(path.join(TMP, 'absent.stamp')), []);
    assert.deepStrictEqual(readStoodDown(stampWith('none.stamp', 'scope: project\n')), []);
    assert.deepStrictEqual(readStoodDown(stampWith('empty.stamp', 'stood-down:\n')), []);
});

test('mcp-denied: keeps project and local rows whose server name has the item shape, and drops the rest', () =>
{
    const file = stampWith('denied.stamp', 'mcp-denied: project:chrome-control,local:serena,user:serena,project:../escape,local:\n');
    assert.deepStrictEqual(readMcpDenied(file), [
        { scope: 'project', name: 'chrome-control' },
        { scope: 'local', name: 'serena' },
    ]);
    assert.deepStrictEqual(readMcpDenied(null), []);
});
