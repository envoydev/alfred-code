// A delete of a file the run's own Write created since the user's newest message loses the run's work alone. Every twin below
// loses somebody else's.
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { isolateHookSuite } from '../scripts/hook-test-env.mts';
import { runMadeDelete } from '../stack/hooks/run-made.mts';
import { bashCall, fixture, session, writeCall } from './auto-run-acts-fixture.mts';
import type { Fixture, Row } from './auto-run-acts-fixture.mts';

isolateHookSuite({ ownTmp: true });

function asked(fx: Fixture, rows: Row[], file: string, extra: Record<string, unknown> = {}): boolean
{
    const s = session(fx, rows);
    process.env.CLAUDE_PROJECT_DIR = fx.proj;
    process.env.ALFRED_CODE_AUTO_RUN = '1';
    return runMadeDelete({ tool_name: 'Bash', tool_input: { command: `rm ${file}` }, cwd: fx.proj, session_id: s.sid, transcript_path: s.file, ...extra }, file);
}

test('a file the run\'s own Write created may go, and no other one', () =>
{
    const fx = fixture();
    const made = fx.put('work/proj/made.txt');
    const rows = writeCall(fx.proj, made);
    assert.equal(asked(fx, rows, made), true, 'created by the run');
    assert.equal(asked(fx, writeCall(fx.proj, made, 'create', { at: Date.now() - 3_600_000 }), made), false, 'the Write is older than the newest message');
    assert.equal(asked(fx, rows, made, { agent_id: 'seat-1' }), false, 'a seat');
    assert.equal(asked(fx, [], made), false, 'no call made it');
    assert.equal(asked(fx, bashCall(fx.proj, `echo x > ${made}`), made), false, 'a shell command made it');

    const before = fx.put('work/proj/before.txt');
    assert.equal(asked(fx, writeCall(fx.proj, before, 'update'), before), false, 'it was there before the Write');

    const named = fx.put('work/proj/.env');
    assert.equal(asked(fx, writeCall(fx.proj, named), named), false, 'a .env');

    const folder = writeCall(fx.proj, fx.put('work/proj/made-dir/f.txt'));
    assert.equal(asked(fx, folder, path.join(fx.proj, 'made-dir')), false, 'a folder');

    // A link to the file is somebody's own entry: `rm` would take it, and the run never made it.
    if (process.platform !== 'win32')
    {
        const link = path.join(fx.proj, 'link.txt');
        fs.symlinkSync(made, link);
        assert.equal(asked(fx, rows, link), false, 'a link to it');
    }

    const twice = fx.put('work/proj/twice.txt');
    const twiceRows = writeCall(fx.proj, twice);
    fs.linkSync(twice, path.join(fx.proj, 'kept.txt'));
    assert.equal(asked(fx, twiceRows, twice), false, 'a second name');

    const later = fx.put('work/proj/later.txt');
    const laterRows = writeCall(fx.proj, later);
    fs.utimesSync(later, new Date(), new Date(Date.now() + 3_600_000));
    assert.equal(asked(fx, laterRows, later), false, 'written after the call that made it');

    fs.appendFileSync(made, 'typed by the user\n');
    assert.equal(asked(fx, rows, made), false, 'changed since');
});
