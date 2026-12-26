// The plugin route's closure runs the snapshot's selection-plugins.js over a temp selection file
// (install/alfred-code-ledger.mts runSelectionPlugins): the folder goes whether the script answers or fails.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runSelectionPlugins } from '../scripts/install/alfred-code-ledger.mts';
import { lines } from '../scripts/install/runtime.mts';

type RunNode = (script: string, argv: readonly string[]) => { ok: boolean, stdout: string, stderr: string };

// Every key Node's os.tmpdir() reads, on POSIX and on Windows.
const TMP_KEYS = ['TMPDIR', 'TMP', 'TEMP'];

// Runs `body` with the temp dir pointed at an empty folder of its own, and a source that holds the script.
function inScratch(body: (tmp: string, source: string) => void): void
{
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'run-selection-'));
    const tmp = path.join(root, 'tmp');
    const source = path.join(root, 'source');
    fs.mkdirSync(tmp);
    fs.mkdirSync(path.join(source, 'scripts'), { recursive: true });
    fs.writeFileSync(path.join(source, 'scripts', 'selection-plugins.js'), '');
    const saved: [string, string | undefined][] = TMP_KEYS.map((key) => [key, process.env[key]]);
    for (const key of TMP_KEYS) process.env[key] = tmp;
    try { body(tmp, source); }
    finally
    {
        for (const [key, value] of saved)
        {
            if (value === undefined) delete process.env[key];
            else process.env[key] = value;
        }
        fs.rmSync(root, { recursive: true, force: true });
    }
}

const ctxOf = (source: string, runNode: RunNode) => ({
    source: { dir: source },
    routes: { hooks: true, skills: true, skillsFrom: 'flag' },
    lists: { skills: [], agents: [] },
    market: 'envoydev',
    projectRoot: source,
    env: {},
    rt: { runNode, lines },
});

test('a selection-plugins run that fails throws its first stderr line and leaves no temp folder behind', () =>
{
    inScratch((tmp, source) =>
    {
        const failing: RunNode = () => ({ ok: false, stdout: '', stderr: 'no catalog\nat line 2' });
        assert.throws(() => runSelectionPlugins(ctxOf(source, failing)), { message: 'plugin set not computed (no catalog)' });
        assert.deepEqual(fs.readdirSync(tmp), []);
    });
});

// An empty copy list reads as 'no library item is picked', which prunes every skill and seat copy.
test('a --copy run that fails throws its first stderr line instead of handing back an empty copy list', () =>
{
    inScratch((tmp, source) =>
    {
        const halfFailing: RunNode = (_script, argv) => (argv.includes('--copy')
            ? { ok: false, stdout: '', stderr: 'no graph\nat line 2' }
            : { ok: true, stdout: 'alfred-code@envoydev\n', stderr: '' });
        assert.throws(() => runSelectionPlugins(ctxOf(source, halfFailing)), { message: 'copy list not computed (no graph)' });
        assert.deepEqual(fs.readdirSync(tmp), []);
    });
});

test('a selection-plugins run that answers returns the entries and the copy list, and leaves no temp folder behind', () =>
{
    inScratch((tmp, source) =>
    {
        const copyRuns: boolean[] = [];
        const answering: RunNode = (_script, argv) =>
        {
            copyRuns.push(argv.includes('--copy'));
            return { ok: true, stdout: argv.includes('--copy') ? 'skill project-extra\n' : 'alfred-code@envoydev\n', stderr: '' };
        };
        assert.deepEqual(runSelectionPlugins(ctxOf(source, answering)), { entries: ['alfred-code@envoydev'], copy: ['skill project-extra'] });
        assert.deepEqual(copyRuns, [false, true]);
        assert.deepEqual(fs.readdirSync(tmp), []);
    });
});
