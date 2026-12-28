// guard-cross-allow-list-modules.test.mts - the cross-project guard fails closed when a module beside it is missing. A hook that exits 1 is non-blocking to Claude
// Code, so a module the guard needs at load that is gone from a damaged or partial install would let an outside write pass unasked. The guard keeps its old
// answer instead: an outside write asks. Each case runs the real hook from a copy of stack/hooks with one file removed.
import assert from 'node:assert';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { isolateHookSuite, verdictOf } from '../scripts/hook-test-env.mts';
import { envOf, withFixture } from './cross-read-fixture.mts';
import type { Fixture } from './cross-read-fixture.mts';
isolateHookSuite({ ownTmp: true });

const HOOKS = path.join(import.meta.dirname, '..', 'stack', 'hooks');
const KEY = 'AllowWriteOutside';

// A write into a folder outside the project, run through the guard copy in `hooksDir`. The answer is the hook's own verdict; a hook that dies throws.
function outsideWrite(fx: Fixture, hooksDir: string): 0 | 2 | 'ask' | 'deny'
{
    const target = fx.put('libs/shared/a.ts');
    const run = spawnSync(process.execPath, [path.join(hooksDir, 'guard-cross-project-write.js')], {
        cwd: fx.proj, encoding: 'utf8', env: envOf(fx),
        input: JSON.stringify({ cwd: fx.proj, session_id: 'mods', hook_event_name: 'PreToolUse', tool_name: 'Write', tool_input: { file_path: target, content: 'x\n' } }),
    });
    return verdictOf(run);
}
// A copy of the hooks folder under the fixture, without `missing`.
function hooksWithout(fx: Fixture, missing: string | null): string
{
    const copy = path.join(fx.outer, `hooks-${missing ?? 'whole'}`);
    fs.cpSync(HOOKS, copy, { recursive: true });
    if (missing !== null) fs.rmSync(path.join(copy, missing));
    return copy;
}
function listShared(fx: Fixture): void
{
    fs.mkdirSync(path.join(fx.proj, '.alfred'), { recursive: true });
    fs.writeFileSync(path.join(fx.proj, '.alfred', 'variables.json'), JSON.stringify({ [KEY]: [fx.at('libs', 'shared')] }));
}

test('the whole hooks folder: an outside write asks, and the listed folder passes', withFixture((fx) =>
{
    assert.strictEqual(outsideWrite(fx, hooksWithout(fx, null)), 'ask');
    listShared(fx);
    assert.strictEqual(outsideWrite(fx, hooksWithout(fx, null)), 0, 'the key opens it while git leaves the file untracked');
}));

for (const missing of ['shell-writes-constants.mts', 'shell-writes.mts', 'variables-trust.mts'])
{
    test(`${missing} missing: an outside write still asks`, withFixture((fx) =>
    {
        assert.strictEqual(outsideWrite(fx, hooksWithout(fx, missing)), 'ask');
    }));
}

test('variables-trust.mts present but broken: a listed folder is ignored and the write asks', withFixture((fx) =>
{
    listShared(fx);
    const copy = hooksWithout(fx, null);
    fs.writeFileSync(path.join(copy, 'variables-trust.mts'), "throw new Error('broken module');\n");
    assert.strictEqual(outsideWrite(fx, copy), 'ask', 'a module that throws gives no verdict');
}));

test('variables-trust.mts missing: a listed folder is ignored and the write asks', withFixture((fx) =>
{
    listShared(fx);
    assert.strictEqual(outsideWrite(fx, hooksWithout(fx, 'variables-trust.mts')), 'ask', 'no verdict means the key opens nothing');
}));
