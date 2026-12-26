// hook-prelude-sweep.test.mts - checkoutsOf, the stop chain, sweepStale and the blockingStdio rules.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { isolateHookSuite } from '../scripts/hook-test-env.mts';
import { PRELUDE, project, unsetEnv } from './hook-prelude-fixture.mts';
import { isTestFixture } from '../scripts/test-paths.mts';

// 2.1.5 M5: no inherited stack env, entrypoint or project dir, and the suite fails on a write under os.tmpdir()'s docs root.
const SUITE = isolateHookSuite();

type Prelude = typeof import('../stack/hooks/hook-prelude.mts');
// Loaded after isolateHookSuite(): a static import is hoisted above it, and loading the prelude applies the stack's variables
// to process.env.
const prelude = await import('../stack/hooks/hook-prelude.mts');
const { hookDisabled, partOff, PART_SWITCHES, yieldToCopiedTwin, standDown, neverSetUp, checkoutsOf, cursorHost, cursorStandDown, PROTECTIVE: PROTECTIVE_SET } = prelude;
const { NODE_FLOOR_INLINE } = await import('../scripts/install/node-floor-constants.js');
let preludeLoads = 0;

// Seam review m3: memory.js's projectRootOf finds an install record in ANY folder between the launch directory and the
// git top, so a monorepo package with its own install is set up - and checkoutsOf, which fed only the launch directory
// and the top, called it never set up. A git repo AT the home directory is no project top for either reader.
test('a record in a folder between the launch directory and the git top counts as set up (seam m3)', () => {
    const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'prelude-mid-')));
    try
    {
        fs.mkdirSync(path.join(base, '.git'));
        const pkg = path.join(base, 'packages', 'app');
        const deep = path.join(pkg, 'src', 'deep');
        fs.mkdirSync(deep, { recursive: true });
        assert.strictEqual(neverSetUp(unsetEnv(deep)), true, 'no record anywhere');
        fs.mkdirSync(path.join(pkg, '.claude'));
        fs.writeFileSync(path.join(pkg, '.claude', 'alfred-code.stamp'), 'version: 2.1.6\n');
        assert.strictEqual(neverSetUp(unsetEnv(deep)), false, 'the package between the launch dir and the top holds the record');
        assert.ok(checkoutsOf(deep).includes(pkg), 'checkoutsOf names it');
    }
    finally { fs.rmSync(base, { recursive: true, force: true }); }
});

test('a git repo at the home directory is no top for checkoutsOf (seam m3)', () => {
    const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'prelude-home-')));
    // os.homedir() reads USERPROFILE on Windows, HOME elsewhere - set both or the case runs against the real home there.
    const saved = process.env.HOME;
    const savedProfile = process.env.USERPROFILE;
    try
    {
        process.env.HOME = home;
        process.env.USERPROFILE = home;
        fs.mkdirSync(path.join(home, '.git'));
        const project = path.join(home, 'work', 'proj');
        fs.mkdirSync(project, { recursive: true });
        assert.ok(!checkoutsOf(project).includes(home), 'the home directory is never a checkout');
        assert.deepStrictEqual(checkoutsOf(project), [project], 'a project below a home repo stands on its own');
    }
    finally
    {
        process.env.HOME = saved;
        if (savedProfile === undefined) delete process.env.USERPROFILE; else process.env.USERPROFILE = savedProfile;
        fs.rmSync(home, { recursive: true, force: true });
    }
});

// The Stop chain (audit 2026-10-08 S1): a Stop blocker stands down on a continuation only when IT held this cycle, a
// fresh Stop clears its marker, and where no marker can be written a continuation stands down - the old reading.
test('stop chain: own continuation stands down, a sibling one is judged, a fresh Stop opens a new cycle', () => {
    const { stopHeldThisCycle, markStopHeld, stopMarkerFile } = prelude;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stop-chain-'));
    const env = { ALFRED_CODE_HOOK_LOG_DIR: dir };
    try {
        const first = { hook_event_name: 'Stop', session_id: 's1', stop_hook_active: false };
        const cont = { ...first, stop_hook_active: true };
        assert.strictEqual(stopHeldThisCycle('guard-a', first, env), false, 'a fresh Stop is judged');
        assert.strictEqual(stopHeldThisCycle('guard-a', cont, env), false, 'a continuation a sibling caused is judged');
        markStopHeld('guard-a', cont, env);
        assert.strictEqual(stopHeldThisCycle('guard-a', cont, env), true, 'its own continuation stands down');
        assert.strictEqual(stopHeldThisCycle('guard-b', cont, env), false, 'a marker is per hook');
        assert.strictEqual(stopHeldThisCycle('guard-a', { ...cont, session_id: 's2' }, env), false, 'and per session');
        assert.strictEqual(stopHeldThisCycle('guard-a', first, env), false, 'a fresh Stop opens a new cycle');
        assert.ok(!fs.existsSync(stopMarkerFile('guard-a', cont, env)), '... and clears the marker');
        assert.strictEqual(stopHeldThisCycle('guard-a', cont, { ALFRED_CODE_HOOK_LOG_DIR: path.join(dir, 'missing', 'dir') }), true,
            'where no marker can be written a continuation stands down - judging again could block again');
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// Audit 2026-10-11 SD10, session 5e550005: after its own prose-ask block the stop contract's continuation ran an ask, a
// Skill, an Edit and a check, then closed on a new prose question no hook judged. opts.workSince reopens the cycle when
// the continuation made a tool call after the hook's block; a rewritten close with no call between stays held.
test('stop chain: workSince reopens the cycle only after a tool call made since the hook\'s own block', () => {
    const { stopHeldThisCycle, markStopHeld, stopMarkerFile } = prelude;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stop-work-'));
    const env = { ALFRED_CODE_HOOK_LOG_DIR: dir };
    try {
        const tp = path.join(dir, 't.jsonl');
        const row = (ms: number, content: unknown) => JSON.stringify({ type: 'assistant', timestamp: new Date(ms).toISOString(), message: { id: `m${ms}`, content } });
        const cont = { hook_event_name: 'Stop', session_id: 's1', stop_hook_active: true, transcript_path: tp };
        const marked = () => { markStopHeld('guard-a', cont, env); return fs.statSync(stopMarkerFile('guard-a', cont, env)).mtimeMs; };
        const at = marked();
        fs.writeFileSync(tp, [row(at - 5000, [{ type: 'tool_use', id: 'old', name: 'Bash', input: {} }]), row(at - 1000, [{ type: 'text', text: 'Want me to go on?' }]),
            row(at + 2000, [{ type: 'text', text: 'Rewritten close.' }])].join('\n') + '\n');
        assert.strictEqual(stopHeldThisCycle('guard-a', cont, env, { workSince: true }), true, 'a close rewritten with no call between stays held');
        fs.appendFileSync(tp, row(at + 3000, [{ type: 'tool_use', id: 'new', name: 'Edit', input: {} }]) + '\n');
        assert.strictEqual(stopHeldThisCycle('guard-a', cont, env), true, 'without the option the old reading holds');
        assert.strictEqual(stopHeldThisCycle('guard-a', { ...cont, hook_event_name: 'SubagentStop' }, env, { workSince: true }), false, 'a SubagentStop has its own marker');
        assert.strictEqual(stopHeldThisCycle('guard-a', cont, env, { workSince: true }), false, 'a tool call after the block reopens the cycle');
        assert.ok(!fs.existsSync(stopMarkerFile('guard-a', cont, env)), '... and clears the marker, so the next block marks afresh');
        marked();
        fs.writeFileSync(tp, '{torn');
        assert.strictEqual(stopHeldThisCycle('guard-a', cont, env, { workSince: true }), true, 'a garbage transcript stays held');
        assert.strictEqual(stopHeldThisCycle('guard-a', { ...cont, transcript_path: path.join(dir, 'gone.jsonl') }, env, { workSince: true }), true, 'a missing one too');
        assert.strictEqual(stopHeldThisCycle('guard-a', { ...cont, transcript_path: 7 }, env, { workSince: true }), true, 'and a malformed path');
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// 2026-10-09: the sweep listed the whole temp dir on every hook call - 78ms of a 136ms Stop over a 52,840-entry temp
// dir. A stamp beside the state gates the pass to once a day per dir and prefix, across processes.
test('sweepStale lists the dir at most once a day per prefix across processes - a stamp gates it', () =>
{
    // A new process: the memo of swept dirs lives in the part file hook-prelude-stop.mts, which a query import of the prelude does not reload.
    const sweepInNewProcess = (dir: string, prefix: string, options: { now: number }): number =>
    {
        const script = `process.stdout.write(String(require(${JSON.stringify(PRELUDE)}).sweepStale(${JSON.stringify(dir)}, ${JSON.stringify(prefix)}, ${JSON.stringify(options)})))`;
        const r = spawnSync(process.execPath, ['-e', script], { encoding: 'utf8', env: process.env });
        assert.strictEqual(r.status, 0, r.stderr);
        return Number(r.stdout);
    };
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prelude-stamp-'));
    try
    {
        const { STALE_MS, SWEEP_EVERY_MS, sweepStamp } = prelude;
        const now = Date.now();
        const plant = (name: string) => { const f = path.join(dir, name); fs.writeFileSync(f, 'x'); const t = new Date(now - STALE_MS * 2); fs.utimesSync(f, t, t); return f; };
        const first = plant('guard-y-one');
        assert.strictEqual(sweepInNewProcess(dir, 'guard-y-', { now }), 1, 'no stamp yet: the first process sweeps');
        const stamp = sweepStamp(dir, 'guard-y-');
        assert.ok(fs.existsSync(stamp) && !path.basename(stamp).startsWith('guard-y-'), 'the stamp is written, outside the prefix it sweeps');
        assert.ok(!fs.existsSync(first));
        const second = plant('guard-y-two');
        assert.strictEqual(sweepInNewProcess(dir, 'guard-y-', { now: now + SWEEP_EVERY_MS - 60000 }), 0, 'a new process within the day pays one stat');
        assert.ok(fs.existsSync(second), '... and lists nothing');
        assert.strictEqual(sweepInNewProcess(dir, 'guard-z-', { now }), 0, 'another prefix keeps its own stamp (nothing of its own here)');
        assert.ok(fs.existsSync(sweepStamp(dir, 'guard-z-')));
        assert.strictEqual(sweepInNewProcess(dir, 'guard-y-', { now: now + SWEEP_EVERY_MS }), 1, 'a day on, the next process sweeps again');
        assert.ok(!fs.existsSync(second));
    }
    finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// Audit 2026-10-08 S9: the hooks' per-session state was never pruned.
test('sweepStale removes only its prefix\'s files past 7 days, once per dir and prefix; capLog keeps the newest lines', () =>
{
    const { sweepStale, capLog, STALE_MS } = prelude;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prelude-sweep-'));
    try
    {
        const now = Date.now();
        const plant = (name: string, ageMs: number) => { const f = path.join(dir, name); fs.writeFileSync(f, 'x'); const t = new Date(now - ageMs); fs.utimesSync(f, t, t); return f; };
        const under = plant('guard-x-under', STALE_MS - 60000);
        const at = plant('guard-x-at', STALE_MS);
        const over = plant('guard-x-over', STALE_MS + 60000);
        const foreign = plant('other-over', STALE_MS * 3);
        fs.mkdirSync(path.join(dir, 'guard-x-folder'));
        const atMs = fs.statSync(at).mtimeMs;
        assert.strictEqual(sweepStale(dir, 'guard-x-', { now: atMs + STALE_MS }), 1);
        assert.ok(fs.existsSync(under) && fs.existsSync(at), 'under and exactly at the cutoff are kept');
        assert.ok(!fs.existsSync(over), 'past it is swept');
        assert.ok(fs.existsSync(foreign) && fs.existsSync(path.join(dir, 'guard-x-folder')), 'another prefix and a folder are never touched');
        plant('guard-x-later', STALE_MS * 2);
        assert.strictEqual(sweepStale(dir, 'guard-x-'), 0, 'once per dir and prefix in a process');
        assert.strictEqual(sweepStale(path.join(dir, 'gone'), 'guard-x-'), 0, 'a missing dir is no error');
        assert.ok(!fs.existsSync(path.join(dir, 'gone')), '... and a missing dir is never created for the stamp');
        const log = path.join(dir, 'a.log');
        fs.writeFileSync(log, Array.from({ length: 2000 }, (_, i) => `row ${i}`).join('\n') + '\n');
        assert.strictEqual(capLog(log, 4096, 1024), true);
        const kept = fs.readFileSync(log, 'utf8');
        assert.ok(kept.length <= 1024 && kept.endsWith('row 1999\n') && /^row \d+\n/.test(kept), 'the newest lines, cut at a line start');
        assert.strictEqual(capLog(log, 4096, 1024), false, 'a log under the cap is left alone');
    }
    finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// A state folder inside the project that a link takes outside it was stamped and swept through the link (an end-to-end run:
// agent-cap.mts and communication-reminder.js wrote `.alfred-sweep-*` into the folder a `sessions` link pointed at).
test('sweepStale stands down on a folder inside the project that a link takes outside', async () =>
{
    const fresh = async (): Promise<Prelude> => import(`${pathToFileURL(PRELUDE).href}?fresh=${++preludeLoads}`);
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'prelude-link-out-'));
    try
    {
        const project = path.join(root, 'project');
        const outside = path.join(root, 'outside');
        fs.mkdirSync(path.join(project, '.alfred', 'state'), { recursive: true });
        fs.mkdirSync(outside);
        const { STALE_MS } = await fresh();
        const now = Date.now();
        const old = path.join(outside, 'AGENT-CAP-old');
        fs.writeFileSync(old, 'x');
        const t = new Date(now - STALE_MS * 2);
        fs.utimesSync(old, t, t);
        const link = path.join(project, '.alfred', 'state', 'sessions');
        fs.symlinkSync(outside, link, 'junction');
        assert.strictEqual((await fresh()).sweepStale(link, 'AGENT-CAP-', { now, project }), 0);
        assert.deepStrictEqual(fs.readdirSync(outside).filter((name) => name.startsWith('.alfred-sweep-')), [], 'no stamp is written outside the project');
        assert.ok(fs.existsSync(old), 'and nothing outside the project is removed');
    }
    finally { fs.rmSync(root, { recursive: true, force: true }); await fresh(); }
});

test('sweepStale follows a link that stays inside the project', async () =>
{
    const fresh = async (): Promise<Prelude> => import(`${pathToFileURL(PRELUDE).href}?fresh=${++preludeLoads}`);
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'prelude-link-in-'));
    try
    {
        const project = path.join(root, 'project');
        const target = path.join(project, 'store');
        fs.mkdirSync(path.join(project, '.alfred', 'state'), { recursive: true });
        fs.mkdirSync(target);
        const { STALE_MS, sweepStamp } = await fresh();
        const now = Date.now();
        const old = path.join(target, 'AGENT-CAP-old');
        fs.writeFileSync(old, 'x');
        const t = new Date(now - STALE_MS * 2);
        fs.utimesSync(old, t, t);
        const link = path.join(project, '.alfred', 'state', 'sessions');
        fs.symlinkSync(target, link, 'junction');
        assert.strictEqual((await fresh()).sweepStale(link, 'AGENT-CAP-', { now, project }), 1);
        assert.ok(!fs.existsSync(old), 'the old file in the target is removed');
        assert.ok(fs.existsSync(sweepStamp(target, 'AGENT-CAP-')), 'and the stamp is written in the target');
    }
    finally { fs.rmSync(root, { recursive: true, force: true }); await fresh(); }
});

test('sweepStale outside the project path is unchanged', async () =>
{
    const fresh = async (): Promise<Prelude> => import(`${pathToFileURL(PRELUDE).href}?fresh=${++preludeLoads}`);
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'prelude-outside-path-'));
    try
    {
        const project = path.join(root, 'project');
        const elsewhere = path.join(root, 'project-state');
        fs.mkdirSync(project);
        fs.mkdirSync(elsewhere);
        const { STALE_MS } = await fresh();
        const now = Date.now();
        const old = path.join(elsewhere, 'AGENT-CAP-old');
        fs.writeFileSync(old, 'x');
        const t = new Date(now - STALE_MS * 2);
        fs.utimesSync(old, t, t);
        assert.strictEqual((await fresh()).sweepStale(elsewhere, 'AGENT-CAP-', { now, project }), 1, 'a sibling whose name only starts like the project is not inside it');
        assert.ok(!fs.existsSync(old));
    }
    finally { fs.rmSync(root, { recursive: true, force: true }); await fresh(); }
});

test('sweepStale applies the project check whatever the case of the folder\'s spelling', async () =>
{
    const fresh = async (): Promise<Prelude> => import(`${pathToFileURL(PRELUDE).href}?fresh=${++preludeLoads}`);
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'prelude-link-case-'));
    try
    {
        const project = path.join(root, 'project');
        const outside = path.join(root, 'outside');
        fs.mkdirSync(path.join(project, '.alfred', 'state'), { recursive: true });
        fs.mkdirSync(outside);
        const { STALE_MS } = await fresh();
        const now = Date.now();
        const old = path.join(outside, 'AGENT-CAP-old');
        fs.writeFileSync(old, 'x');
        const t = new Date(now - STALE_MS * 2);
        fs.utimesSync(old, t, t);
        const link = path.join(project, '.alfred', 'state', 'sessions');
        fs.symlinkSync(outside, link, 'junction');
        const respelled = link.replace(project, project.toUpperCase());
        assert.strictEqual((await fresh()).sweepStale(respelled, 'AGENT-CAP-', { now, project }), 0);
        assert.deepStrictEqual(fs.readdirSync(outside).filter((name) => name.startsWith('.alfred-sweep-')), [], 'no stamp is written outside the project');
        assert.ok(fs.existsSync(old), 'and nothing outside the project is removed');
    }
    finally { fs.rmSync(root, { recursive: true, force: true }); await fresh(); }
});

// 2026-10-10: Node writes a pipe ASYNCHRONOUSLY on macOS, and process.exit() dropped what the pipe had not taken -
// 8,192 bytes reached the reader on Node 22.16, 65,536 on 22.23 - so the secret guard's rewrite of a 100 KB command
// arrived unparseable and the call ran unredacted. The prelude makes both streams blocking as it loads.
test('blockingStdio: a process that loads the prelude, or carries its pinned inline copy, gets every byte through a pipe before process.exit', () =>
{
    const write = 'process.stdout.write("x".repeat(300000)); process.stderr.write("y".repeat(300000)); process.exit(0);';
    const sharedRules: { rules: Record<string, { owner: { marker: string } }> } = JSON.parse(fs.readFileSync(new URL('../meta/shared-rules.json', import.meta.url), 'utf8'));
    const inline = sharedRules.rules['blocking-stdio']?.owner.marker;
    assert.ok(inline !== undefined, 'meta/shared-rules.json pins the blocking-stdio copy');
    for (const [name, pre] of [['prelude', `require(${JSON.stringify(PRELUDE)});`], ['inline copy', `${inline}\nblockingStdio();`]])
    {
        const r = spawnSync(process.execPath, ['-e', pre + write], { encoding: 'utf8', maxBuffer: 1 << 24 });
        assert.deepStrictEqual([r.status, r.stdout.length, r.stderr.length], [0, 300000, 300000], name);
    }
});

// The sweep that keeps it so: every file that writes and then calls process.exit blocks first - a hook by loading
// the prelude, any other entry by calling blockingStdio(). A launcher hands its stdio to a long-lived server, a
// fixture is a test's fake server, and the sandbox's exits are its stub's source text.
test('blockingStdio: every entry that writes and calls process.exit makes stdio blocking first', () =>
{
    const ROOT = path.join(import.meta.dirname, '..');
    const exempt = (rel: string) => /\.test\.(js|mts)$/.test(rel) || /^stack\/mcp\//.test(rel) || /^scripts\/fixtures\//.test(rel)
        || rel === 'scripts/seed-sandbox/stub-sources.mts' || rel === 'stack/hooks/hook-prelude.mts'
        // its entry, analyze-usage-command.mts, makes stdio blocking before it calls run(); update-preflight-command.mts
        // does the same before its flags are read through update-preflight/effects.mts
        // the two Stop parts that write and exit run inside guard-stop-contract-command.mts, which loads the prelude before it calls them; every other part that writes and exits names the prelude itself, so none needs the exemption
        || rel === 'scripts/analyze-usage/run.mts' || rel === 'scripts/update-preflight/effects.mts' || /^stack\/hooks\/guard-stop-contract-stop-[23]\.mts$/.test(rel)
        // the parts of the secret guard's main run inside guard-secret-value-command.mts, which loads the prelude before it calls any of them
        || /^stack\/hooks\/guard-secret-value-steps(?:-2)?\.mts$/.test(rel)
        // the entry steps of the fresh-session start guard run inside guard-fresh-session-start-command.mts, which loads the prelude at load time before it calls any of them
        || rel === 'stack/hooks/guard-fresh-session-start-entry.mts' || isTestFixture(rel, fs.readFileSync(path.join(ROOT, rel), 'utf8'));
    const files: string[] = [];
    const walk = (dir: string): void =>
    {
        for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }))
        {
            const rel = `${dir}/${e.name}`;
            if (e.isDirectory()) { if (e.name !== 'node_modules') walk(rel); }
            else if ((e.name.endsWith('.js') || e.name.endsWith('.mts')) && !exempt(rel)) files.push(rel);
        }
    };
    for (const dir of ['scripts', 'stack', 'setup-plugin']) walk(dir);
    const missing = files.filter((rel) =>
    {
        const code = fs.readFileSync(path.join(ROOT, rel), 'utf8').split(NODE_FLOOR_INLINE).join('').split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n');
        if (!/process\.exit\(/.test(code) || !/process\.std(?:out|err)\.write|console\.(?:log|error)/.test(code)) return false;
        return !/blockingStdio\(\)/.test(code) && !/require\((?:'\.\/hook-prelude\.mts'|PRELUDE)\)|from '\.\/hook-prelude\.mts'/.test(code);
    });
    assert.ok(files.length > 50, `the sweep found ${files.length} files`);
    assert.deepStrictEqual(missing, []);
});
