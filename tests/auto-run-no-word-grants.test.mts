// No word of a prompt opens an act (T13 fix pass 4): the consent-by-words route is out, and prompt-asked.mts is a stub.
// Every input an earlier build passed, or was reviewed for, keeps the guard's own verdict through the wired entries.
import test from 'node:test';
import assert from 'node:assert';
import { isolateHookSuite } from '../scripts/hook-test-env.mts';
import { fixture, verdict } from './auto-run-acts-fixture.mts';
import { wordInputs } from './auto-run-word-inputs.mts';

isolateHookSuite({ ownTmp: true });

test('no prompt opens an outside read, create, edit or command', () =>
{
    const fx = fixture();
    const wrong: string[] = [];
    for (const one of wordInputs(fx)())
    {
        const got = verdict(fx, one.hook, one.session, one.tool, one.cwd ? { cwd: one.cwd } : {});
        if (got !== one.want) wrong.push(`${one.name} -> ${got}, not ${one.want}`);
    }
    assert.deepStrictEqual(wrong, []);
});
