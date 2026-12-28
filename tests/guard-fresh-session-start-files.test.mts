// The file reads and the marker names the parts of the fresh-session start guard share.
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { carryOf, reofferGrowth } from '../stack/hooks/guard-fresh-session-start-base.mts';
import { CHUNK_BYTES } from '../stack/hooks/guard-fresh-session-start-constants.mts';
import { readTail, sessionFile, transcriptLines } from '../stack/hooks/guard-fresh-session-start-files.mts';
import { guardFreshSessionStartState as state } from '../stack/hooks/guard-fresh-session-start-state.mts';

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'fresh-files-'));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));
const fileOf = (name: string, text: string): string => { const file = path.join(TMP, name); fs.writeFileSync(file, text); return file; };
const linesOf = (file: string): string[] => { state.payload = { transcript_path: file }; const out: string[] = []; transcriptLines((line) => out.push(line)); return out; };

test('readTail takes the end of a file, never from before the offset it is given', () =>
{
    const file = fileOf('tail.txt', '0123456789');
    assert.deepStrictEqual(readTail(file, 4), { text: '6789', start: 6 });
    assert.deepStrictEqual(readTail(file, 10), { text: '0123456789', start: 0 });
    assert.deepStrictEqual(readTail(file, 99, 8), { text: '89', start: 8 });
    assert.strictEqual(readTail(file, 4, 10).text, '', 'an offset at the end');
    assert.strictEqual(readTail(file, 4, 50).text, '', 'an offset past the end');
    assert.strictEqual(readTail(fileOf('none.txt', ''), 4).text, '');
    assert.throws(() => readTail(path.join(TMP, 'gone.txt'), 4), { code: 'ENOENT' });
});

test('transcriptLines gives every line in order, a character on a chunk edge whole', () =>
{
    assert.deepStrictEqual(linesOf(fileOf('short.jsonl', 'a\nb\nc')), ['a', 'b', 'c'], 'a last line with no newline counts');
    const long = `${'x'.repeat(CHUNK_BYTES - 1)}\u00e9 end`;
    assert.deepStrictEqual(linesOf(fileOf('long.jsonl', `${long}\nnext\n`)), [long, 'next']);
    state.payload = {};
    assert.throws(() => transcriptLines(() => {}), /no transcript/);
});

test('sessionFile names a marker by the transcript, else the session, in the hook log folder when one is set', () =>
{
    let folder: string | undefined = TMP;
    state.envOf = (_env, suffix) => (suffix === 'HOOK_LOG_DIR' ? folder : undefined);
    state.payload = { transcript_path: '/t/a-b.jsonl', session_id: 's-1' };
    assert.strictEqual(sessionFile('guard-fresh-size-', '.offered'), path.join(TMP, 'guard-fresh-size-_t_a_b_jsonl.offered'));
    state.payload = { session_id: 's-1' };
    folder = undefined;
    assert.strictEqual(sessionFile('guard-fresh-size-', '.offered'), path.join(os.tmpdir(), 'guard-fresh-size-s_1.offered'));
});

test('the carry is the whole request, and an engine with no re-offer step falls back to 1.5', () =>
{
    assert.strictEqual(carryOf({ input_tokens: 1, cache_read_input_tokens: 20, cache_creation_input_tokens: 300 }), 321);
    assert.strictEqual(carryOf(null), 0);
    state.fresh = { REOFFER_GROWTH: 2 } as unknown as typeof state.fresh;
    assert.strictEqual(reofferGrowth(), 2);
    state.fresh = {} as unknown as typeof state.fresh;
    assert.strictEqual(reofferGrowth(), 1.5);
});
