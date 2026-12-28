// Who is there under auto-run (hook-prelude-presence.mts): the typed present or away over the 10-minute clock, one reading a call,
// the way back after a park, and the raw clock readers named in their own files alone. Made-up shapes only.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { execFileSync, spawnSync } from 'node:child_process';
import { isolateHookSuite } from '../scripts/hook-test-env.mts';
import { realLong } from '../scripts/test-paths.mts';
import { answerRows, appendRows, queuedRow } from './presence-rows-fixture.mts';

isolateHookSuite();
const require = createRequire(import.meta.url);
const HOOKS = path.join(import.meta.dirname, '..', 'stack', 'hooks');
const TMP = realLong(fs.mkdtempSync(path.join(os.tmpdir(), 'presence-')));
process.env.CLAUDE_CONFIG_DIR = fs.mkdtempSync(path.join(TMP, 'acct-'));
test.after(() => { process.chdir(os.tmpdir()); fs.rmSync(TMP, { recursive: true, force: true }); });
// With no project dir the prelude reads the project the cwd sits in: run from a temp dir, so this checkout's switches decide nothing.
process.chdir(TMP);
const P = require('../stack/hooks/hook-prelude.mts') as typeof import('../stack/hooks/hook-prelude.mts');
const GIT_OK = spawnSync('git', ['--version']).status === 0;

const RUN = 'ALFRED_CODE_AUTO_RUN';
const WHO = 'ALFRED_CODE_AUTO_RUN_PRESENCE';
const MINUTE = 60000;
let seq = 0;
const ago = (minutes: number): string => new Date(Date.now() - minutes * MINUTE).toISOString();
const typedRow = (minutes: number, content: string = 'carry on'): object => ({ type: 'user', entrypoint: 'cli', timestamp: ago(minutes), message: { role: 'user', content } });
function transcript(rows: object[]): string
{
    const file = path.join(TMP, `t-${++seq}.jsonl`);
    fs.writeFileSync(file, `${rows.map((row) => JSON.stringify(row)).join('\n')}\n`);
    return file;
}
const OLD = (): string => transcript([typedRow(11)]);
const NEW = (): string => transcript([typedRow(1)]);

function project(env: Record<string, string> | null): string
{
    const root = fs.mkdtempSync(path.join(TMP, 'proj-'));
    if (env)
    {
        fs.mkdirSync(path.join(root, '.claude'), { recursive: true });
        fs.writeFileSync(path.join(root, '.claude', 'settings.local.json'), JSON.stringify({ env }));
    }
    return root;
}
const saved = (word?: string, run: string = '1'): Record<string, string> => ({ [RUN]: run, ...(word ? { [WHO]: word } : {}) });
const inputOf = (root: string, file: string, more: Record<string, unknown> = {}) => ({ session_id: 's', cwd: root, transcript_path: file, ...more });

// The variables of one row, set in this process as the hook would read them, then put back.
function under<T>(vars: Record<string, string>, read: () => T): T
{
    const before = Object.fromEntries(Object.keys(vars).map((key) => [key, process.env[key]]));
    Object.assign(process.env, vars);
    try { return read(); }
    finally { for (const [key, value] of Object.entries(before)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; } }
}

interface Row { name: string; root: () => string; file: () => string; env?: Record<string, string>; want: [string, boolean, boolean, boolean, boolean] }
const tracked = (): string =>
{
    const root = project(saved('away'));
    execFileSync('git', ['init', '-q'], { cwd: root });
    execFileSync('git', ['add', '-f', '.claude/settings.local.json'], { cwd: root });
    return root;
};
const folder = (): string =>
{
    const root = project(null);
    fs.mkdirSync(path.join(root, '.claude', 'settings.local.json'), { recursive: true });
    return root;
};
const ROWS: Row[] = [
    { name: 'present, an old prompt', root: () => project(saved('present')), file: OLD, want: ['present', false, true, false, false] },
    { name: 'away, a new prompt', root: () => project(saved('away')), file: NEW, want: ['away', true, false, true, true] },
    { name: 'none, an old prompt', root: () => project(saved()), file: OLD, want: ['clock', true, false, true, true] },
    { name: 'none, a new prompt', root: () => project(saved()), file: NEW, want: ['clock', false, false, false, false] },
    { name: 'present, level low', root: () => project(saved('present')), file: OLD, env: { ALFRED_CODE_GUARD_LEVEL: 'low' }, want: ['present', false, true, false, false] },
    { name: 'none, level low', root: () => project(saved()), file: NEW, env: { ALFRED_CODE_GUARD_LEVEL: 'low' }, want: ['clock', false, false, true, false] },
    { name: 'present, launched unattended', root: () => project(saved('present')), file: NEW, env: { ALFRED_CODE_UNATTENDED: '1' }, want: ['away', true, false, true, true] },
    { name: 'present, print mode', root: () => project(saved('present')), file: NEW, env: { CLAUDE_CODE_ENTRYPOINT: 'sdk-cli' }, want: ['away', true, false, true, true] },
    { name: 'away, auto-run off', root: () => project(saved('away', '0')), file: NEW, want: ['clock', false, false, false, false] },
    { name: 'away in the shell alone', root: () => project(saved()), file: NEW, env: { [WHO]: 'away' }, want: ['clock', false, false, false, false] },
    { name: 'a mode file that is a folder', root: folder, file: NEW, want: ['clock', false, false, false, false] },
    ...(GIT_OK ? [{ name: 'away in a tracked file', root: tracked, file: NEW, want: ['clock', false, false, false, false] } as Row] : []),
];
for (const row of ROWS)
{
    test(`who is there: ${row.name}`, () =>
    {
        const input = inputOf(row.root(), row.file());
        const got = under(row.env ?? {}, () => [P.presenceOf(input), P.userAway(input), P.heardLately(input), P.awayNow(input), P.unattended(input)]);
        assert.deepStrictEqual(got, row.want, 'presenceOf, userAway, heardLately, awayNow, unattended');
    });
}

test('with the mode module missing the clock answers', async () =>
{
    const tree = fs.mkdtempSync(path.join(TMP, 'copy-'));
    fs.cpSync(HOOKS, path.join(tree, 'hooks'), { recursive: true });
    fs.cpSync(path.join(HOOKS, '..', '..', 'package.json'), path.join(tree, 'package.json'));
    fs.rmSync(path.join(tree, 'hooks', 'mode-settings.mts'));
    const copy = await import(pathToFileURL(path.join(tree, 'hooks', 'hook-prelude.mts')).href) as typeof P;
    assert.strictEqual(copy.presenceOf(inputOf(project(saved('away')), NEW())), 'clock');
});

// ---- the way back after a park -------------------------------------------------------------------------------------------
test('backSince: a word of the user later than the park and under 10 minutes old, a switch typed alone none', () =>
{
    const parked = Date.now() - 5 * MINUTE;
    const back = (rows: object[], at: number = parked, extra?: (file: string) => void): boolean =>
    {
        const file = transcript(rows);
        extra?.(file);
        return P.backSince({ transcript_path: file }, at);
    };
    assert.strictEqual(back([typedRow(1)]), true, 'a typed row a minute ago');
    assert.strictEqual(back([typedRow(11)], parked, (file) => appendRows(file, [queuedRow(MINUTE)])), true, 'a queued message');
    assert.strictEqual(back([typedRow(11)], parked, (file) => appendRows(file, answerRows(MINUTE))), true, 'an answered ask');
    assert.strictEqual(back([typedRow(6)]), false, 'older than the park');
    assert.strictEqual(back([typedRow(11), typedRow(1, 'auto-run on away')]), false, 'a switch alone');
    assert.strictEqual(back([typedRow(11), typedRow(1, '/alfred-code:mode:scoring on')]), false, 'a switch alone, as the command');
    assert.strictEqual(back([typedRow(11)], parked, (file) => appendRows(file, [queuedRow(MINUTE, { origin: 'human', prompt: 'auto-run on away' })])), false, 'a queued switch alone');
    assert.strictEqual(back([typedRow(1), typedRow(0, 'auto-run on away')]), true, 'a word, then a switch alone');
    assert.strictEqual(back([typedRow(11)], Date.now() - 12 * MINUTE), false, 'past 10 minutes, though later than the park');
    assert.strictEqual(back([typedRow(1)], 0), false, 'no park');
    assert.strictEqual(P.backSince(null, parked), false, 'no payload');
});

// ---- one reading a call ---------------------------------------------------------------------------------------------------
test('one call reads the typed word once; who can answer is read each time', () =>
{
    const root = project(saved('away'));
    const file = NEW();
    const write = (word: string): void => fs.writeFileSync(path.join(root, '.claude', 'settings.local.json'), JSON.stringify({ env: saved(word) }));
    const call = (more: Record<string, unknown>, at: string = root) => inputOf(at, file, more);
    const read = (input: Parameters<typeof P.presenceOf>[0]): [string, string] => [P.typedPresence(input), P.presenceOf(input)];
    P.forgetPresence();
    assert.deepStrictEqual(read(call({ tool_use_id: 'u1' })), ['away', 'away']);
    write('present');
    assert.deepStrictEqual(read(call({ tool_use_id: 'u1' })), ['away', 'away'], 'the first reading of this call');
    const other = project(saved('present'));
    for (const input of [call({ tool_use_id: 'u2' }), call({ tool_use_id: 'u1', session_id: 's2' }), call({ tool_use_id: 'u1' }, other), call({})])
        assert.deepStrictEqual(read(input), ['present', 'present'], JSON.stringify(input));
    P.forgetPresence();
    assert.deepStrictEqual(read(call({ tool_use_id: 'u1' })), ['present', 'present'], 'forgotten, so read again');
    under({ ALFRED_CODE_UNATTENDED: '1' }, () => assert.deepStrictEqual(read(call({ tool_use_id: 'u1' })), ['present', 'away'], 'only the typed word is kept'));
});

// The work is counted, not timed: a disk and a slow machine set the clock, and the bytes a reading takes are the reader's own.
test('a reading takes the tail of a long transcript, no more of a 4 MB one than of a 1 MB one', (t) =>
{
    const root = project(saved('present'));
    const rows = (count: number): object[] => [...Array.from({ length: count }, () => ({ type: 'assistant', entrypoint: 'cli', message: { role: 'assistant', content: [{ type: 'text', text: 'x'.repeat(1000) }] } })), typedRow(1)];
    const readSync = fs.readSync;
    let bytes = 0;
    t.mock.method(fs, 'readSync', (...args: Parameters<typeof fs.readSync>) => { const read = readSync(...args); bytes += read; return read; });
    const taken = (file: string): number =>
    {
        bytes = 0;
        assert.strictEqual(P.presenceOf(inputOf(root, file)), 'present');
        return bytes;
    };
    const short = taken(transcript(rows(1000)));
    assert.ok(short > 0 && short <= 512 * 1024, `${short} bytes of 1 MB`);
    assert.strictEqual(taken(transcript(rows(4000))), short);
});

// ---- the sweep: the raw clock readers stay in their own files, and every other part takes the wrapped names ------------------
const CLOSED = new Set(['guard-cross-project-write-command.mts', 'shell-writes-state.mts', 'shell-writes-find.mts']);
const hookSources = (): [string, string][] => execFileSync('git', ['ls-files', '--', 'stack/hooks'], { cwd: path.join(HOOKS, '..', '..'), encoding: 'utf8' })
    .split('\n').filter((file) => /\.(?:mts|js)$/.test(file) && !path.basename(file).includes('secret') && !CLOSED.has(path.basename(file)))
    .map((file) => [path.basename(file), fs.readFileSync(path.join(HOOKS, '..', '..', file), 'utf8')]);

test('clockAway and clockHeard are named in their own files alone', () =>
{
    const home = new Set(['hook-prelude-transcript.mts', 'hook-prelude-host.mts', 'hook-prelude-presence.mts']);
    const sources = hookSources();
    assert.ok(sources.length > 100, `the sweep reads the hooks (${sources.length})`);
    assert.deepStrictEqual(sources.filter(([name, text]) => !home.has(name) && /\bclock(?:Away|Heard)\b/.test(text)).map(([name]) => name), []);
});

test('no prelude part imports a presence reader but from the presence module', () =>
{
    const found = hookSources().filter(([name]) => name !== 'hook-prelude.mts' && name !== 'hook-prelude-presence.mts').flatMap(([name, text]) =>
        [...text.matchAll(/import\s*(?:type\s*)?\{([^}]*)\}\s*from\s*'\.\/hook-prelude-(?!presence)[\w-]+\.mts'/g)]
            .filter((match) => /\b(?:userAway|heardLately|awayNow|unattended|unattendedStrict)\b/.test(match[1] ?? '')).map(() => name));
    assert.deepStrictEqual(found, []);
});

// ---- a reader that cannot read ----------------------------------------------------------------------------------------------
test('where the saved word cannot be read, an exported present still counts and an exported away does not', async () =>
{
    // the new prelude beside a mode-settings.mts that has no presenceHeld, as a 3.28.0 copy of it has none
    const dir = fs.mkdtempSync(path.join(TMP, 'old-settings-'));
    fs.cpSync(HOOKS, dir, { recursive: true });
    const real = pathToFileURL(path.join(HOOKS, 'mode-settings.mts')).href;
    const kept = Object.keys(await import(real)).filter((name) => name !== 'presenceHeld' && name !== 'default');
    fs.writeFileSync(path.join(dir, 'mode-settings.mts'), `export { ${kept.join(', ')} } from ${JSON.stringify(real)};\n`);
    const old = require(path.join(dir, 'hook-prelude.mts')) as typeof P;
    for (const [word, want] of [['present', 'present'], ['away', 'clock'], ['', 'clock']] as const)
    {
        const root = project(saved(word || undefined));
        const env = { ...process.env, CLAUDE_PROJECT_DIR: root, [RUN]: '1', [WHO]: word };
        assert.strictEqual(old.presenceOf(inputOf(root, NEW()), env), want, word || 'none');
    }
});
