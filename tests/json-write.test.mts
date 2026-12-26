// scripts/core/json-write.mts: the one whole write of a JSON file - its folder made, the old file kept and no temp file left when it fails.
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { writeJson } from '../scripts/core/json-write.mts';

const made: string[] = [];
test.after(() => { for (const dir of made) fs.rmSync(dir, { recursive: true, force: true }); });
function folder(): string
{
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'json-write-'));
    made.push(dir);
    return dir;
}

test('writeJson makes the folder, writes the value indented with a closing newline and leaves nothing beside it', () =>
{
    const file = path.join(folder(), 'deep', 'answers.json');
    writeJson(file, { a: [1] });
    writeJson(file, { b: 'two' });
    assert.strictEqual(fs.readFileSync(file, 'utf8'), '{\n  "b": "two"\n}\n');
    assert.deepStrictEqual(fs.readdirSync(path.dirname(file)), ['answers.json']);
});

test('writeJson throws where the file cannot be replaced, and its temp file is gone', () =>
{
    const dir = folder();
    const taken = path.join(dir, 'answers.json');
    fs.mkdirSync(path.join(taken, 'held'), { recursive: true });
    assert.throws(() => writeJson(taken, { a: 1 }));
    assert.deepStrictEqual(fs.readdirSync(dir), ['answers.json']);
    assert.deepStrictEqual(fs.readdirSync(taken), ['held']);
});
