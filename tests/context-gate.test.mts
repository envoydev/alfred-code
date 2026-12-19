// THE CONTEXT GATE of configure and validate: the two pure transcript parses it shares with the fresh-session hook,
// and the CLI that prints one line per answer. Every CLI case runs under a throwaway HOME and CLAUDE_CONFIG_DIR with
// synthetic transcripts; the transcript folder is named by the fixture encoder, never by the script's own lookup.
import assert from 'node:assert';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { priorWalkFromTail, usageFromTail } from '../stack/hooks/fresh-session.mts';
import { realLong } from '../scripts/test-paths.mts';
import { LINE_RAN_HERE } from '../scripts/context-gate/constants.mts';
import { gateLine } from '../scripts/context-gate/measure.mts';
import type { GateFacts } from '../scripts/context-gate/types.mts';
import { encodeProject } from './collect-fixture.mts';

const SCRIPT = path.join(import.meta.dirname, '..', 'scripts', 'context-gate.js');
const SID = '0a1b2c3d-1111-4222-8333-444455556666';
const SEEDS = { ALFRED_CODE_CONTEXT_WINDOW_FOR_1M: '400000', ALFRED_CODE_CONTEXT_WINDOW_FOR_300K: '280000', ALFRED_CODE_CONTEXT_WINDOW_FOR_200K: '180000', ALFRED_CODE_CONTEXT_WINDOW_DEFAULT: '180000' };

const row = (o: unknown): string => `${JSON.stringify(o)}\n`;
const usage = (input: number, read: number, write: number) => ({ input_tokens: input, cache_read_input_tokens: read, cache_creation_input_tokens: write });
const reply = (model: string, u: unknown, extra: object = {}) => row({ type: 'assistant', message: { model, role: 'assistant', content: [{ type: 'text', text: 'ok' }], usage: u }, ...extra });
const typed = (text: string) => row({ type: 'user', message: { role: 'user', content: text } });
const marker = (name: string) => typed(`<command-name>/${name}</command-name>\n<command-message>${name}</command-message>`);
const calls = (n: number) => row({ type: 'assistant', message: { model: 'm', role: 'assistant', content: Array.from({ length: n }, (_, i) => ({ type: 'tool_use', id: `t${i}`, name: 'Bash', input: {} })) } });
const toolResult = (text: string) => row({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't0', content: text }] } });

test('usageFromTail: the last reply wins, a synthetic row is skipped, a compact boundary resets, a cut first line is skipped', () =>
{
    const first = reply('claude-sonnet-5-5', usage(1, 100, 10));
    const last = reply('claude-sonnet-5-5', usage(2, 200, 20));
    assert.deepStrictEqual(usageFromTail(first + last), usage(2, 200, 20));
    assert.deepStrictEqual(usageFromTail(first + reply('<synthetic>', usage(0, 0, 0))), usage(1, 100, 10));
    const boundary = row({ type: 'system', subtype: 'compact_boundary' });
    assert.strictEqual(usageFromTail(first + boundary), null);
    assert.deepStrictEqual(usageFromTail(first + boundary + last), usage(2, 200, 20));
    assert.strictEqual(usageFromTail('"assistant","usage":{"input_tokens":9}}\n'), null);
    assert.deepStrictEqual(usageFromTail(`"assistant","usage":{"input_tokens":9}}\n${last}`), usage(2, 200, 20));
    assert.strictEqual(usageFromTail(''), null);
});

test('priorWalkFromTail: a typed guided command with an answered run and a human turn after it counts', () =>
{
    const earlier = marker('alfred-code:update') + calls(2) + typed('thanks') + marker('alfred-code:validate');
    assert.strictEqual(priorWalkFromTail(earlier), true);
    assert.strictEqual(priorWalkFromTail(marker('alfred-code:update') + calls(1) + typed('thanks')), false, 'one call is no answered run');
    assert.strictEqual(priorWalkFromTail(marker('other-plugin:update') + calls(3) + typed('thanks')), false, 'another plugin is no walk of this stack');
});

test('priorWalkFromTail: the marker inside a tool result is no run', () =>
{
    const quoted = typed('look') + calls(2) + toolResult('<command-name>/alfred-code:update</command-name>') + calls(2) + typed('next');
    assert.strictEqual(priorWalkFromTail(quoted), false);
});

test('priorWalkFromTail: the current run\'s own marker with no human turn after it is no earlier run', () =>
{
    assert.strictEqual(priorWalkFromTail(marker('alfred-code:validate') + calls(3)), false);
    assert.strictEqual(priorWalkFromTail(marker('alfred-code:validate') + calls(3) + toolResult('out') + calls(1)), false);
    assert.strictEqual(priorWalkFromTail(marker('alfred-code:validate') + calls(3), { expanding: true }), true, 'the guard counts a command not yet on disk');
});

const made: string[] = [];
test.after(() => { for (const dir of made) fs.rmSync(dir, { recursive: true, force: true }); });

interface Gate { dir: string, project: string, config: string, home: string, folder: string }
// A throwaway HOME, account and project (its name holds a space); the transcript folder is named by the fixture encoder.
function gate(name = 'my project'): Gate
{
    const dir = realLong(fs.mkdtempSync(path.join(os.tmpdir(), 'ctx-gate-')));
    made.push(dir);
    const project = path.join(dir, name);
    const home = path.join(dir, 'home');
    const config = path.join(home, '.claude');
    fs.mkdirSync(project, { recursive: true });
    fs.mkdirSync(config, { recursive: true });
    return { dir, project, config, home, folder: path.join(config, 'projects', encodeProject(project)) };
}
function transcript(g: Gate, text: string, folder = g.folder): void
{
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, `${SID}.jsonl`), text);
}
function run(g: Gate, walk: string, extra: Record<string, string> = {}, sid: string | null = SID, seeds: Record<string, string> = SEEDS): string
{
    const env: Record<string, string> = { PATH: process.env.PATH ?? '', HOME: g.home, USERPROFILE: g.home, CLAUDE_CONFIG_DIR: g.config, ...seeds, ...extra };
    if (sid !== null) env.CLAUDE_CODE_SESSION_ID = sid;
    const r = spawnSync(process.execPath, [SCRIPT, '--walk', walk], { cwd: g.project, env, encoding: 'utf8' });
    assert.strictEqual(r.status, 0, r.stderr);
    assert.strictEqual(r.stdout.split('\n').length, 2, `one line: ${JSON.stringify(r.stdout)}`);
    return r.stdout.trim();
}
const SONNET = 'claude-sonnet-5-5';
const SMALL = 'claude-sonnet-4-5';

test('cli: past the trigger asks, quoting the figure and the trigger; under it skips', () =>
{
    const g = gate();
    transcript(g, reply(SMALL, usage(10, 190000, 5000)));
    assert.strictEqual(run(g, 'configure'), 'context: 195k, trigger 180k - ask');
    transcript(g, reply(SMALL, usage(10, 100000, 5000)));
    assert.strictEqual(run(g, 'configure'), 'context: 105k, trigger 180k - skip');
});

test('cli: a figure past the trigger asks, one at it or under skips (the hook asks on ctx > trigger)', () =>
{
    const g = gate();
    transcript(g, reply(SMALL, usage(0, 180001, 0)));
    assert.match(run(g, 'validate'), /- ask$/);
    transcript(g, reply(SMALL, usage(0, 180000, 0)));
    assert.match(run(g, 'validate'), /- skip$/);
    transcript(g, reply(SMALL, usage(0, 179999, 0)));
    assert.match(run(g, 'validate'), /- skip$/);
});

test('cli: a 1M model reads its own tier - 300k skips under the 400k line, 450k asks', () =>
{
    const g = gate();
    transcript(g, reply(SONNET, usage(0, 300000, 0)));
    assert.strictEqual(run(g, 'configure'), 'context: 300k, trigger 400k - skip');
    transcript(g, reply(SONNET, usage(0, 450000, 0)));
    assert.strictEqual(run(g, 'configure'), 'context: 450k, trigger 400k - ask');
});

test('cli: a tier set only in .alfred/.variables is the one the line quotes', () =>
{
    const g = gate();
    fs.mkdirSync(path.join(g.project, '.alfred'));
    fs.writeFileSync(path.join(g.project, '.alfred', '.variables'), 'ALFRED_CODE_CONTEXT_WINDOW_FOR_1M=250000\n');
    transcript(g, reply(SONNET, usage(0, 260000, 0)));
    const bare = { ALFRED_CODE_CONTEXT_WINDOW_DEFAULT: '180000' };
    assert.strictEqual(run(g, 'configure', {}, SID, bare), 'context: 260k, trigger 250k - ask');
});

test('cli: an earlier guided walk asks validate at any size, and configure not', () =>
{
    const g = gate();
    transcript(g, marker('alfred-code:update') + calls(2) + typed('thanks') + marker('alfred-code:validate') + calls(1) + reply(SONNET, usage(0, 50000, 0)));
    assert.strictEqual(run(g, 'validate'), 'context: earlier guided walk - ask');
    assert.strictEqual(run(g, 'configure'), 'context: 50k, trigger 400k - skip');
});

test('cli: a first walk of the session skips validate', () =>
{
    const g = gate();
    transcript(g, marker('alfred-code:validate') + calls(2) + reply(SONNET, usage(0, 50000, 0)));
    assert.strictEqual(run(g, 'validate'), 'context: 50k, trigger 400k - skip');
});

test('cli: no transcript, no session id, a malformed id or no usage row is unreadable', () =>
{
    const g = gate();
    assert.strictEqual(run(g, 'configure'), 'context: unreadable - skip', 'no transcript');
    transcript(g, reply(SONNET, usage(0, 500000, 0)));
    assert.strictEqual(run(g, 'configure', {}, null), 'context: unreadable - skip', 'no session id');
    assert.strictEqual(run(g, 'configure', {}, `${SID}x`), 'context: unreadable - skip', 'not a UUID');
    assert.strictEqual(run(g, 'configure', {}, '../../etc/passwd'), 'context: unreadable - skip', 'a path is no id');
    transcript(g, typed('hello'));
    assert.strictEqual(run(g, 'configure'), 'context: unreadable - skip', 'no usage row');
    transcript(g, reply(SONNET, usage(0, 500000, 0)) + row({ type: 'system', subtype: 'compact_boundary' }));
    assert.strictEqual(run(g, 'configure'), 'context: unreadable - skip', 'nothing after a compaction');
});

test('cli: ALFRED_CODE_AUTO_COMPACT=1 and a trigger at 0 are off, whatever the figure', () =>
{
    const g = gate();
    transcript(g, reply(SONNET, usage(0, 900000, 0)));
    assert.strictEqual(run(g, 'configure', { ALFRED_CODE_AUTO_COMPACT: '1' }), 'context: off - skip');
    const zero = { ALFRED_CODE_CONTEXT_WINDOW_FOR_1M: '0', ALFRED_CODE_CONTEXT_WINDOW_FOR_300K: '0', ALFRED_CODE_CONTEXT_WINDOW_FOR_200K: '0', ALFRED_CODE_CONTEXT_WINDOW_DEFAULT: '0' };
    assert.strictEqual(run(g, 'validate', zero), 'context: off - skip');
});

test('cli: AUTO_COMPACT set only in .alfred/.variables is off too', () =>
{
    const g = gate();
    fs.mkdirSync(path.join(g.project, '.alfred'));
    fs.writeFileSync(path.join(g.project, '.alfred', '.variables'), 'ALFRED_CODE_AUTO_COMPACT=1\n');
    transcript(g, reply(SONNET, usage(0, 900000, 0)));
    assert.strictEqual(run(g, 'configure'), 'context: off - skip');
});

// Runs `fn` with `projects/` readable only as a path, not as a listing: a file in a folder whose name the caller gives is
// found, a scan of the folder is not. That leaves the layout's own folder the one way to the file. A listing that stays
// open (Windows, root) skips the case.
function withoutListing(g: Gate, fn: () => void, t: { skip: (why: string) => void }): void
{
    const projects = path.join(g.config, 'projects');
    if (process.platform === 'win32' || process.getuid?.() === 0) return t.skip('a folder listing cannot be closed here');
    fs.chmodSync(projects, 0o100);
    try { fn(); }
    finally { fs.chmodSync(projects, 0o700); }
}

test('cli: a transcript only in the folder the layout names is found without a scan', (t) =>
{
    const g = gate();
    transcript(g, reply(SMALL, usage(0, 190000, 0)));
    withoutListing(g, () => assert.strictEqual(run(g, 'configure'), 'context: 190k, trigger 180k - ask'), t);
});

test('cli: the layout\'s folder is tried before the scan - the same id in two folders reads the layout\'s', () =>
{
    const g = gate();
    transcript(g, reply(SMALL, usage(0, 190000, 0)));
    transcript(g, reply(SMALL, usage(0, 100000, 0)), path.join(g.config, 'projects', '-a-folder-the-scan-lists-first'));
    assert.strictEqual(run(g, 'configure'), 'context: 190k, trigger 180k - ask');
});

test('cli: a transcript only in another folder of projects/ is found by the scan, by the session id', () =>
{
    const g = gate();
    transcript(g, reply(SMALL, usage(0, 190000, 0)), path.join(g.config, 'projects', 'some-other-folder'));
    assert.ok(!fs.existsSync(g.folder), 'the layout\'s own folder holds nothing');
    assert.strictEqual(run(g, 'configure'), 'context: 190k, trigger 180k - ask');
});

// The long path's folder: the first 200 characters of the encoded path, then a hash of the path (the form
// guard-hooks.test.mts names for a path past 200 characters).
const hashedFolder = (g: Gate): string =>
{
    const hash = (p: string): string => { let h = 0; for (let i = 0; i < p.length; i++) h = ((h << 5) - h + p.charCodeAt(i)) | 0; return Math.abs(h).toString(36); };
    const name = encodeProject(g.project).normalize('NFC');
    assert.ok(name.length > 200);
    return path.join(g.config, 'projects', `${name.slice(0, 200)}-${hash(g.project.normalize('NFC'))}`);
};

test('cli: a project path past 200 characters finds its hashed folder, with no scan', (t) =>
{
    const g = gate('p'.repeat(210));
    transcript(g, reply(SMALL, usage(0, 190000, 0)), hashedFolder(g));
    withoutListing(g, () => assert.strictEqual(run(g, 'validate'), 'context: 190k, trigger 180k - ask'), t);
});

test('cli: a hook prelude that cannot load still prints the one unreadable line and exits 0', () =>
{
    const g = gate();
    transcript(g, reply(SMALL, usage(0, 190000, 0)));
    const copy = path.join(g.dir, 'copy');
    const root = path.join(import.meta.dirname, '..');
    for (const rel of ['scripts/context-gate.js', 'scripts/context-gate', 'scripts/install', 'stack/hooks', 'meta'])
        if (fs.existsSync(path.join(root, rel))) fs.cpSync(path.join(root, rel), path.join(copy, rel), { recursive: true });
    fs.rmSync(path.join(copy, 'stack', 'hooks', 'hook-prelude.mts'));
    const env = { PATH: process.env.PATH ?? '', HOME: g.home, USERPROFILE: g.home, CLAUDE_CONFIG_DIR: g.config, CLAUDE_CODE_SESSION_ID: SID, ...SEEDS };
    const r = spawnSync(process.execPath, [path.join(copy, 'scripts', 'context-gate.js'), '--walk', 'configure'], { cwd: g.project, env, encoding: 'utf8' });
    assert.strictEqual(r.status, 0, r.stderr);
    assert.strictEqual(r.stdout, 'context: unreadable - skip\n');
});

// A copy of the gate's files without one path: the gate still prints its one line and exits 0.
function runWithout(missing: string, g: Gate): { status: number | null, stdout: string, stderr: string }
{
    const copy = path.join(g.dir, `copy-${path.basename(missing)}`);
    const root = path.join(import.meta.dirname, '..');
    for (const rel of ['scripts/context-gate.js', 'scripts/context-gate', 'scripts/walk-answers', 'scripts/install', 'stack/hooks', 'meta'])
        if (fs.existsSync(path.join(root, rel))) fs.cpSync(path.join(root, rel), path.join(copy, rel), { recursive: true });
    fs.rmSync(path.join(copy, missing), { recursive: true });
    const env = { PATH: process.env.PATH ?? '', HOME: g.home, USERPROFILE: g.home, CLAUDE_CONFIG_DIR: g.config, CLAUDE_CODE_SESSION_ID: SID, ...SEEDS };
    const r = spawnSync(process.execPath, [path.join(copy, 'scripts', 'context-gate.js'), '--walk', 'configure'], { cwd: g.project, env, encoding: 'utf8' });
    return { status: r.status, stdout: r.stdout, stderr: r.stderr };
}

test('cli: a missing walk-answers folder costs only the run-here answer - the gate still prints its one line and exits 0', () =>
{
    const g = gate();
    transcript(g, reply(SMALL, usage(0, 190000, 0)));
    const r = runWithout('scripts/walk-answers', g);
    assert.strictEqual(r.status, 0, r.stderr);
    assert.strictEqual(r.stdout, 'context: 190k, trigger 180k - ask\n');
});

test('cli: a missing layout module prints the one unreadable line and exits 0', () =>
{
    const g = gate();
    transcript(g, reply(SMALL, usage(0, 190000, 0)));
    const r = runWithout('stack/hooks/layout.mts', g);
    assert.strictEqual(r.status, 0, r.stderr);
    assert.strictEqual(r.stdout, 'context: unreadable - skip\n');
});

test('cli: a bad or missing --walk prints usage and exits 2', () =>
{
    for (const args of [[], ['--walk'], ['--walk', 'update']])
    {
        const r = spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8', env: { PATH: process.env.PATH ?? '' } });
        assert.strictEqual(r.status, 2);
        assert.match(r.stderr, /usage: node scripts\/context-gate\.js --walk configure\|validate/);
        assert.strictEqual(r.stdout, '');
    }
});

const PAST: GateFacts = { walk: 'configure', off: false, transcript: true, sum: 300000, at: 180000, triggerText: '180k', priorWalk: false, ranHere: false };

test('a session on the run-here list skips: gateLine answers the run-here line right after off', () =>
{
    assert.match(gateLine(PAST), /- ask$/);
    assert.strictEqual(gateLine({ ...PAST, ranHere: true }), LINE_RAN_HERE);
    assert.strictEqual(LINE_RAN_HERE, 'context: run here, as you chose this session - skip');
    assert.strictEqual(gateLine({ ...PAST, ranHere: true, walk: 'validate', priorWalk: true }), LINE_RAN_HERE, 'an earlier walk does not ask again');
    assert.strictEqual(gateLine({ ...PAST, ranHere: true, transcript: false }), LINE_RAN_HERE, 'an unreadable transcript does not hide the answer');
    assert.strictEqual(gateLine({ ...PAST, ranHere: true, off: true }), 'context: off - skip', 'off comes first');
});

test('cli: gather reads CLAUDE_CODE_SESSION_ID against the walk-answers store', () =>
{
    const g = gate();
    transcript(g, reply(SMALL, usage(10, 190000, 5000)));
    assert.strictEqual(run(g, 'configure'), 'context: 195k, trigger 180k - ask');
    const store = path.join(g.project, '.alfred', 'state', 'walk-answers.json');
    fs.mkdirSync(path.dirname(store), { recursive: true });
    fs.writeFileSync(store, JSON.stringify({ stacks: null, leftRows: [], runHere: ['ffffffff-1111-4222-8333-444455556666'] }));
    assert.strictEqual(run(g, 'configure'), 'context: 195k, trigger 180k - ask', 'another session\'s id is not this one');
    fs.writeFileSync(store, JSON.stringify({ stacks: null, leftRows: [], runHere: [SID] }));
    assert.strictEqual(run(g, 'configure'), LINE_RAN_HERE);
    assert.strictEqual(run(g, 'validate'), LINE_RAN_HERE);
    fs.writeFileSync(store, '{ garbage');
    assert.strictEqual(run(g, 'configure'), 'context: 195k, trigger 180k - ask', 'a garbage store reads as empty');
});
