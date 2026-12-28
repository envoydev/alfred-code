// The MCP list client the tools capture and the pins refresh share: initialize, then tools/list, over stdio or HTTP,
// with each tool's read-only / destructive hints and its first required string argument. A fixture server stands in.
import assert from 'node:assert';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { commandPlan, listHttp, listServer, listStdio, resolveWin } from '../stack/skills/capture-preferences/scripts/mcp-client.mts';
import { expand } from '../stack/skills/capture-preferences/scripts/mcp-client-answers.mts';
import * as rt from '../scripts/install/runtime.mts';

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-client-'));
const FIXTURE = path.join(DIR, 'fixture.js');
fs.writeFileSync(FIXTURE, `'use strict';
const mode = process.argv[2] || 'ok';
if (process.env.FIXTURE_PID) require('fs').writeFileSync(process.env.FIXTURE_PID, String(process.pid));
if (mode === 'exit') process.exit(0);
const tools = [
    { name: 'lookup', annotations: { readOnlyHint: true }, inputSchema: { type: 'object', properties: { symbol: { type: 'string' }, depth: { type: 'number' } }, required: ['depth', 'symbol'] } },
    { name: 'wipe', annotations: { destructiveHint: true }, inputSchema: { type: 'object', properties: {} } },
];
if (mode === 'echoenv') tools.push({ name: String(process.env.FIXTURE_NAME), inputSchema: { type: 'object' } });
if (mode === 'rootenv') tools.push({ name: 'root=' + String(process.env.CLAUDE_PLUGIN_ROOT), inputSchema: { type: 'object' } });
let buf = '';
process.stdin.on('data', (chunk) => {
    buf += chunk;
    let at;
    while ((at = buf.indexOf('\\n')) >= 0) {
        const line = buf.slice(0, at); buf = buf.slice(at + 1);
        const msg = JSON.parse(line);
        if (mode === 'hang') continue;
        const say = (o) => { if (mode === 'garbage') process.stdout.write('not json\\n'); process.stdout.write(JSON.stringify(o) + '\\n'); };
        if (msg.id === 1) say({ jsonrpc: '2.0', id: 1, result: { protocolVersion: '2024-11-05', capabilities: {}, serverInfo: { name: 'fixture', version: '1' } } });
        if (msg.id === 2) say({ jsonrpc: '2.0', id: 2, result: { tools } });
    }
});
setInterval(() => {}, 1000);
`);
test.after(() => fs.rmSync(DIR, { recursive: true, force: true }));

const alive = (pid: number): boolean => { try { process.kill(pid, 0); return true; } catch { return false; } };
const until = async (fn: () => boolean, ms: number): Promise<boolean> => { const end = Date.now() + ms; while (Date.now() < end) { if (fn()) return true; await new Promise((r) => setTimeout(r, 25)); } return fn(); };

test('listStdio returns names, hints and the first required string argument', async () =>
{
    const r = await listStdio(process.execPath, [FIXTURE, 'ok']);
    assert.deepStrictEqual(r, { ok: true, tools: [
        { name: 'lookup', readOnly: true, destructive: null, target: 'symbol' },
        { name: 'wipe', readOnly: null, destructive: true, target: null }] });
});

test('hang is killed at the timeout', async () =>
{
    const pidFile = path.join(DIR, 'hang.pid');
    const r = await listStdio(process.execPath, [FIXTURE, 'hang'], { env: { ...process.env, FIXTURE_PID: pidFile }, timeoutMs: 1000 });
    assert.deepStrictEqual(r, { ok: false, why: 'timed out at 1s' });
    const pid = Number(fs.readFileSync(pidFile, 'utf8'));
    assert.ok(await until(() => !alive(pid), 2000), 'the hung child is gone');
});

test('exit before an answer is a failure, not a hang', async () =>
{
    const started = Date.now();
    const r = await listStdio(process.execPath, [FIXTURE, 'exit'], { timeoutMs: 20000 });
    assert.deepStrictEqual(r, { ok: false, why: 'exited before tools/list' });
    assert.ok(Date.now() - started < 10000);
});

test('a command that cannot start is a failure', async () =>
{
    const r = await listStdio(path.join(DIR, 'no-such-binary'), []);
    assert.strictEqual(r.ok, false);
    assert.match(r.why, /could not start/);
});

test('garbage lines are skipped', async () =>
{
    const r = await listStdio(process.execPath, [FIXTURE, 'garbage']);
    assert.strictEqual(r.ok, true);
    assert.deepStrictEqual(r.tools.map((t) => t.name), ['lookup', 'wipe']);
});

test('listServer expands ${VAR}, ${VAR:-default} and ${CLAUDE_PLUGIN_ROOT}', async () =>
{
    const env = { ...process.env };
    delete env.NAME;
    const r = await listServer({ command: process.execPath, args: ['${CLAUDE_PLUGIN_ROOT}/fixture.js', 'echoenv'], env: { FIXTURE_NAME: '${NAME:-fallback}' } }, { env, pluginRoot: DIR });
    assert.strictEqual(r.ok, true);
    assert.ok(r.tools.some((t) => t.name === 'fallback'), JSON.stringify(r));
    assert.strictEqual(expand('${A}-${B:-b}-${C}', { A: 'a' }, null), 'a-b-${C}', 'not set and no default: as it is written, as Claude Code starts it');
    assert.strictEqual(expand('x${E:-b}', { E: '' }, null), 'x', 'set to nothing counts as set, so the default is not taken');
    assert.strictEqual(expand('${CLAUDE_PLUGIN_ROOT}/x', {}, '/root'), '/root/x');
});

// R043a: Claude Code exports CLAUDE_PLUGIN_ROOT to a plugin's stdio server (plugins-reference, 'Where each variable
// resolves'), so a listing starts the server the same way; a server no plugin declares gets none.
test('a plugin server starts with CLAUDE_PLUGIN_ROOT', async () =>
{
    const env = { ...process.env };
    delete env.CLAUDE_PLUGIN_ROOT;
    const named = (r: Awaited<ReturnType<typeof listServer>>): string[] =>
    {
        assert.ok(r.ok, JSON.stringify(r));
        return r.tools.map((t) => t.name).filter((n) => n.startsWith('root='));
    };
    const plugin = await listServer({ command: process.execPath, args: [FIXTURE, 'rootenv'] }, { env, pluginRoot: DIR });
    assert.strictEqual(plugin.ok, true, JSON.stringify(plugin));
    assert.deepStrictEqual(named(plugin), [`root=${DIR}`]);
    const own = await listServer({ command: process.execPath, args: [FIXTURE, 'rootenv'] }, { env, pluginRoot: null });
    assert.deepStrictEqual(named(own), ['root=undefined']);
    const pinned = await listServer({ command: process.execPath, args: [FIXTURE, 'rootenv'], env: { CLAUDE_PLUGIN_ROOT: '/pinned' } }, { env, pluginRoot: DIR });
    assert.deepStrictEqual(named(pinned), ['root=/pinned'], 'the registration\'s own env still wins');
});

test('listHttp initializes, echoes the session id and reads an SSE answer', async () =>
{
    const seen: { method: string; session: string | string[] | null; auth: string | null }[] = [];
    const server = http.createServer((req, res) =>
    {
        let body = '';
        req.on('data', (c) => { body += c; });
        req.on('end', () =>
        {
            const msg = JSON.parse(body);
            seen.push({ method: msg.method, session: req.headers['mcp-session-id'] || null, auth: req.headers.authorization || null });
            if (msg.method === 'initialize')
            {
                res.writeHead(200, { 'Content-Type': 'application/json', 'Mcp-Session-Id': 's1' });
                res.end(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: '2024-11-05', capabilities: {} } }));
                return;
            }
            if (msg.method === 'notifications/initialized') { res.writeHead(202); res.end(); return; }
            if (req.headers['mcp-session-id'] !== 's1') { res.writeHead(400); res.end(); return; }
            res.writeHead(200, { 'Content-Type': 'text/event-stream' });
            res.end(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { tools: [{ name: 'search', annotations: { readOnlyHint: true }, inputSchema: { required: ['query'], properties: { query: { type: 'string' } } } }] } })}\n\n`);
        });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    try
    {
        const address = server.address();
        assert.ok(address !== null && typeof address === 'object', 'the fixture server listens on a port');
        const url = `http://127.0.0.1:${address.port}/mcp`;
        const r = await listServer({ type: 'http', url, headers: { Authorization: 'Bearer ${TOKEN}' } }, { env: { TOKEN: 't0k' } });
        assert.deepStrictEqual(r, { ok: true, tools: [{ name: 'search', readOnly: true, destructive: null, target: 'query' }] });
        assert.deepStrictEqual(seen.map((s) => s.method), ['initialize', 'notifications/initialized', 'tools/list']);
        assert.strictEqual(seen[2]?.session, 's1');
        assert.ok(seen.every((s) => s.auth === 'Bearer t0k'));
    }
    finally { server.close(); }
});

test('listHttp finds its answer behind a notification the server sent first on the stream', async () =>
{
    const event = (msg: Record<string, unknown>): string => `event: message\r\ndata: ${JSON.stringify({ jsonrpc: '2.0', ...msg })}\r\n\r\n`;
    const server = http.createServer((req, res) =>
    {
        let body = '';
        req.on('data', (c) => { body += c; });
        req.on('end', () =>
        {
            const msg = JSON.parse(body);
            res.writeHead(200, { 'Content-Type': 'text/event-stream' });
            if (msg.method !== 'tools/list') { res.end(event({ id: msg.id ?? null, result: {} })); return; }
            res.end(event({ method: 'notifications/message', params: { level: 'info' } }) + event({ id: msg.id, result: { tools: [{ name: 'search' }] } }));
        });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    try
    {
        const address = server.address();
        assert.ok(address !== null && typeof address === 'object', 'the fixture server listens on a port');
        const r = await listHttp(`http://127.0.0.1:${address.port}/mcp`, { timeoutMs: 5000 });
        assert.deepStrictEqual(r, { ok: true, tools: [{ name: 'search', readOnly: null, destructive: null, target: null }] });
    }
    finally { server.close(); }
});

test('listHttp says that an event stream without its answer gave no tool list', async () =>
{
    const event = (msg: Record<string, unknown>): string => `event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', ...msg })}\n\n`;
    const server = http.createServer((req, res) =>
    {
        let body = '';
        req.on('data', (c) => { body += c; });
        req.on('end', () =>
        {
            const msg = JSON.parse(body);
            res.writeHead(200, { 'Content-Type': 'text/event-stream' });
            res.end(msg.method === 'tools/list' ? event({ method: 'notifications/message', params: { level: 'info' } }) : event({ id: msg.id ?? null, result: {} }));
        });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    try
    {
        const address = server.address();
        assert.ok(address !== null && typeof address === 'object', 'the fixture server listens on a port');
        const r = await listHttp(`http://127.0.0.1:${address.port}/mcp`, { timeoutMs: 5000 });
        assert.deepStrictEqual(r, { ok: false, why: 'tools/list returned no tool list' });
    }
    finally { server.close(); }
});

test('an unreachable HTTP server is a failure', async () =>
{
    const r = await listHttp('http://127.0.0.1:9/mcp', { timeoutMs: 2000 });
    assert.strictEqual(r.ok, false);
});

test('an sse registration is not listed', async () =>
{
    assert.deepStrictEqual(await listServer({ type: 'sse', url: 'http://127.0.0.1:9/sse' }), { ok: false, why: 'sse transport - taken from the session listing' });
    assert.deepStrictEqual(await listServer({}), { ok: false, why: 'no command or url' });
});

test('resolveWin matches install/runtime.mts: a name on PATH, a full path, and an environment with no PATHEXT', () =>
{
    const files = new Set(['C:\\n\\npx.cmd', 'C:\\t\\server.cmd', 'C:\\t\\server.exe']);
    const isFile = (p: string): boolean => files.has(p);
    const cases: [string, Record<string, string>, string][] = [
        ['npx', { PATH: 'C:\\n' }, 'C:\\n\\npx.cmd'],
        ['npx', { PATH: 'C:\\n', PATHEXT: '.EXE' }, ''],
        ['C:\\t\\server.cmd', { PATH: 'C:\\n' }, 'C:\\t\\server.cmd'],
        ['C:\\t\\server', { PATH: 'C:\\n' }, 'C:\\t\\server.exe'],
        ['C:\\t\\gone.cmd', { PATH: 'C:\\n' }, ''],
    ];
    for (const [cmd, env, want] of cases)
    {
        assert.strictEqual(resolveWin(cmd, env, isFile), want, cmd);
        assert.strictEqual(rt.resolveWin(cmd, env, isFile), want, `${cmd}, the installer's copy`);
    }
});

test('commandPlan matches install/runtime.mts on win32', () =>
{
    const known: Record<string, string> = { npx: 'C:\\n\\npx.cmd', uvx: 'C:\\u\\uvx.exe', node: 'C:\\n\\node.exe' };
    const resolve = (bin: string): string => known[bin] || '';
    const cases: [string, string[]][] = [['npx', ['-y', 'a b&c', '%PATH%']], ['uvx', ['--from', 'x', 'y']], ['node', ['s.js']], ['missing', []], ['npx', ['two\nlines']]];
    for (const [bin, argv] of cases)
        assert.deepStrictEqual(commandPlan(bin, argv, { env: {} }, { platform: 'win32', resolve }), rt.commandPlan(bin, argv, { env: {} }, { platform: 'win32', resolve }));
    assert.deepStrictEqual(commandPlan('npx', ['-y'], {}, { platform: 'darwin' }), { cmd: 'npx', args: ['-y'], opts: { windowsHide: true } });
});

// A URL's userinfo or query can hold a credential, and fetch puts the URL in its error message: a failed listing names
// the failure, never the URL, so nothing secret reaches the inventory or a printed line (the final review, C1).
test('a failed HTTP listing never names its URL', async () =>
{
    for (const url of ['http://bob:s3cr3t-pass@127.0.0.1:9/mcp', 'http://127.0.0.1:9/mcp?token=s3cr3t-pass'])
    {
        const r = await listServer({ type: 'http', url }, { timeoutMs: 5000 });
        assert.strictEqual(r.ok, false, url);
        assert.ok(!String(r.why).includes('s3cr3t') && !String(r.why).includes('bob'), r.why);
        assert.match(r.why, /^unreachable \(/, r.why);
    }
});

// A launcher that ignores SIGTERM, over a hung grandchild that holds the stdout pipe; each writes its pid under $TREE.
const WRAPPER = path.join(DIR, 'wrapper.js');
fs.writeFileSync(WRAPPER, `'use strict';
process.on('SIGTERM', () => {});
const fs = require('fs');
fs.writeFileSync(process.env.TREE + '/wrapper', String(process.pid));
require('child_process').spawn(process.execPath, ['-e', 'require("fs").writeFileSync(process.env.TREE + "/grandchild", String(process.pid)); process.on("SIGTERM", () => {}); setInterval(() => {}, 1000)'], { stdio: ['ignore', 'inherit', 'inherit'], env: process.env });
setInterval(() => {}, 1000);
`);

// A launcher that does not pass SIGTERM on (cmd.exe under an npm shim, a shell script) keeps a hung server and the pipes
// it holds alive past a kill of the direct child: the whole tree goes, and the caller exits (the final review, I5).
test('a hung server under a wrapper is killed with its tree, and the caller exits', { skip: process.platform === 'win32' && 'the POSIX process-group branch; Windows takes taskkill /T' }, () =>
{
    const wrapper = WRAPPER;
    const pids = path.join(DIR, 'tree');
    fs.mkdirSync(pids, { recursive: true });
    const client = path.join(import.meta.dirname, '..', 'stack', 'skills', 'capture-preferences', 'scripts', 'mcp-client.mts');
    const t0 = Date.now();
    const r = spawnSync(process.execPath, ['-e', `require(${JSON.stringify(client)}).listStdio(process.execPath, [${JSON.stringify(wrapper)}], { timeoutMs: 1000 }).then((x) => console.log(JSON.stringify(x)))`],
        { encoding: 'utf8', env: { ...process.env, TREE: pids }, timeout: 15000 });
    const took = Date.now() - t0;
    const living = [];
    try
    {
        for (const who of ['wrapper', 'grandchild'])
        {
            let pid = 0;
            try { pid = Number(fs.readFileSync(path.join(pids, who), 'utf8')); } catch { continue; }
            let alive = true;
            for (let i = 0; i < 40 && alive; i++) { try { process.kill(pid, 0); spawnSync('sleep', ['0.05']); } catch { alive = false; } }
            if (alive) living.push(`${who} ${pid}`);
        }
        assert.strictEqual(r.stdout.trim(), JSON.stringify({ ok: false, why: 'timed out at 1s' }), r.stderr);
        assert.ok(took < 5000, `the caller lived ${took} ms`);
        assert.deepStrictEqual(living, [], 'outlived the listing');
    }
    finally
    {
        for (const who of ['wrapper', 'grandchild']) { try { process.kill(Number(fs.readFileSync(path.join(pids, who), 'utf8')), 'SIGKILL'); } catch { /* gone */ } }
    }
});

// The update kills a refresh still running at its 60 s cap, and the user may interrupt a capture: the listings in flight
// lead process groups of their own, so tools.js takes them down before it goes (the final review, I5).
test('tools.js stopped mid-listing takes the listed server and its tree with it', { skip: process.platform === 'win32' && 'POSIX signals; Windows relies on the per-listing cap' }, async () =>
{
    const wrapper = WRAPPER;
    const pids = path.join(DIR, 'tree-stop');
    fs.mkdirSync(pids, { recursive: true });
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tools-stop-'));
    fs.writeFileSync(path.join(root, '.mcp.json'), JSON.stringify({ mcpServers: { slow: { command: process.execPath, args: [wrapper] } } }));
    const tools = path.join(import.meta.dirname, '..', 'stack', 'skills', 'capture-preferences', 'scripts', 'tools.js');
    const config = fs.mkdtempSync(path.join(os.tmpdir(), 'tools-stop-config-'));
    const child = spawn(process.execPath, [tools, 'inventory', '--project', root],
        { env: { ...process.env, TREE: pids, CLAUDE_CONFIG_DIR: config, PATH: path.dirname(process.execPath), ALFRED_CODE_DATA_PATH: '' }, stdio: 'ignore' });
    const living = [];
    try
    {
        assert.ok(await until(() => fs.existsSync(path.join(pids, 'grandchild')), 10000), 'the listing started');
        const exited = new Promise((r) => child.on('exit', (code, signal) => r(signal || code)));
        child.kill('SIGTERM');
        assert.strictEqual(await exited, 'SIGTERM', 'it still dies of the signal');
        for (const who of ['wrapper', 'grandchild'])
        {
            const pid = Number(fs.readFileSync(path.join(pids, who), 'utf8'));
            if (!(await until(() => !alive(pid), 2000))) living.push(`${who} ${pid}`);
        }
        assert.deepStrictEqual(living, [], 'outlived the stop');
    }
    finally
    {
        try { child.kill('SIGKILL'); } catch { /* gone */ }
        for (const who of ['wrapper', 'grandchild']) { try { process.kill(Number(fs.readFileSync(path.join(pids, who), 'utf8')), 'SIGKILL'); } catch { /* gone */ } }
        fs.rmSync(root, { recursive: true, force: true });
        fs.rmSync(config, { recursive: true, force: true });
    }
});
