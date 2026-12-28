// preferences-session-workspace.test.mts - a child project under a workspace root: its own docs against the root's, an
// ancestor section, and the root's MEMORY.md index line.
import test from 'node:test';
import { isolateHookSuite } from '../scripts/hook-test-env.mts';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync, type SpawnSyncReturns } from 'node:child_process';
import { putWorkspace, type WorkspaceRecord } from './workspace-fixture.mts';
import * as layoutLib from '../stack/hooks/layout.mts';
import { MEMORY_ROOM } from '../stack/hooks/preferences-session-consts.mts';
import { memoryLine as indexLine } from '../stack/hooks/preferences-session-push.mts';
import { ARCHITECTURE, HOOK, PERSONAL, PERSONAL_PREFS, PREFS, PROJECT, codeDoc, denied, edit, entry, handed, heldRead, heldText, memoryLine, pre, project, pushed, reason, record, sid, start, type Env, type Payload } from './preferences-session-fixture.mts';

isolateHookSuite({ ownTmp: true });
// Guard prompt classes (2026-12-03): the route blocks deny by default; this suite reads the ask mechanics, which guard level 'high' keeps (today's result).
process.env.ALFRED_CODE_GUARD_LEVEL = 'high';
delete process.env.CLAUDE_CODE_ENTRYPOINT; // the runner's own entrypoint never decides a case - the hold is made unattended too

// ---- release 3, T4: a child of a workspace reads its ancestors' preferences after its own (R3, R4, R4b) --------------
const ROOT_PERSONAL = PERSONAL.replace('put behaviour on the type that owns the data, never in a static helper class.', 'ROOT-ONLY: prefer composition over inheritance.');
interface WsProject
{
    top: string;
    ws: string;
    root: string;
    config: string;
    env: Env;
    write: (abs: string, text: string) => void;
    hook: (payload: Payload, extra?: Env) => SpawnSyncReturns<string>;
    rootDoc: (file: string) => string;
    rm: () => void;
}
function wsProject({ rootDocs = {}, childDocs = {}, childRecord = { parent: '..' }, engine = false }: { rootDocs?: Record<string, string>; childDocs?: Record<string, string>; childRecord?: Partial<WorkspaceRecord>; engine?: boolean } = {}): WsProject
{
    // .native: Windows CI's temp is an 8.3 name (RUNNER~1) and the readers report the long one.
    const top = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'prefs-ws-')));
    const ws = path.join(top, 'ws');
    const root = path.join(ws, 'api');
    const config = path.join(top, 'config');
    const write = (abs: string, text: string): void => { fs.mkdirSync(path.dirname(abs), { recursive: true }); fs.writeFileSync(abs, text); };
    write(path.join(ws, '.claude', 'alfred-code.stamp'), 'sha: x\n'); putWorkspace(ws, { children: ['api'] });
    write(path.join(root, '.claude', 'alfred-code.stamp'), 'sha: x\n'); putWorkspace(root, childRecord);
    spawnSync('git', ['init', '-q', '-b', 'develop'], { cwd: root });
    write(path.join(root, '.gitignore'), '.alfred/\n'); write(path.join(root, 'src', 'app.ts'), 'export const x = 1;\n'); write(path.join(config, 'x'), '');
    for (const [name, text] of Object.entries(rootDocs)) write(path.join(ws, PREFS, name), text);
    for (const [name, text] of Object.entries(childDocs)) write(path.join(root, PREFS, name), text);
    if (engine) { write(path.join(root, '.claude', 'hooks', 'docs.js'), '// engine\n'); write(path.join(root, PREFS, 'watch.json'), '{}\n'); }
    const env: Env = { ...process.env, CLAUDE_PROJECT_DIR: root, CLAUDE_CONFIG_DIR: config, ALFRED_CODE_HOOKS_OFF: 'preferences-session:tools,preferences-session:host' };
    delete env.ALFRED_CODE_WORKSPACE;
    const hook = (payload: Payload, extra: Env = {}) => spawnSync(process.execPath, [HOOK], { cwd: root, input: JSON.stringify({ cwd: root, ...payload }), encoding: 'utf8', env: { ...env, ...extra } });
    return { top, ws, root, config, env, write, hook, rootDoc: (f) => path.join(layoutLib.docsRootOf(ws, { env }), 'preferences', f), rm: () => fs.rmSync(top, { recursive: true, force: true }) };
}

test('a child: its own preference doc wins over the root\'s of the same name; the root\'s applies where it has none, pushed at SessionStart and handed over at the first edit', () =>
{
    const p = wsProject({ rootDocs: { 'PERSONAL-CODE-PREFERENCES.md': ROOT_PERSONAL, 'ARCHITECTURE-PREFERENCES.md': ARCHITECTURE, 'PERSONAL-PREFERENCES.md': PERSONAL_PREFS }, childDocs: { 'PERSONAL-CODE-PREFERENCES.md': PERSONAL } });
    try
    {
        const held = reason(p.hook(edit('src/app.ts', sid())));
        assert.match(held, /put behaviour on the type/, held);
        assert.doesNotMatch(held, /ROOT-ONLY/, 'the child\'s copy wins');
        assert.match(held, /a handler validates/, 'the root\'s architecture doc applies');
        assert.match(pushed(p.hook(start(sid(), 'startup'))), /lead with the verdict/, 'the root\'s personal doc is pushed');
        const off = reason(p.hook(edit('src/app.ts', sid()), { ALFRED_CODE_WORKSPACE: '0' }));
        assert.doesNotMatch(off, /a handler validates/, 'the kill switch reads only the child\'s own');
    }
    finally { p.rm(); }
});

test('ignore doc PERSONAL-CODE-PREFERENCES.md takes only the root\'s copy out', () =>
{
    const p = wsProject({ rootDocs: { 'PERSONAL-CODE-PREFERENCES.md': ROOT_PERSONAL, 'ARCHITECTURE-PREFERENCES.md': ARCHITECTURE }, childRecord: { parent: '..', ignore: { doc: ['PERSONAL-CODE-PREFERENCES.md'] } } });
    try
    {
        const held = reason(p.hook(edit('src/app.ts', sid())));
        assert.match(held, /a handler validates/, held);
        assert.doesNotMatch(held, /ROOT-ONLY/);
    }
    finally { p.rm(); }
});

test('a Read of the root\'s copy does not mark the doc while the child holds its own; it marks it when the child has none', () =>
{
    const p = wsProject({ rootDocs: { 'PERSONAL-CODE-PREFERENCES.md': ROOT_PERSONAL, 'ARCHITECTURE-PREFERENCES.md': ARCHITECTURE }, childDocs: { 'PERSONAL-CODE-PREFERENCES.md': PERSONAL } });
    try
    {
        const s = sid();
        p.hook(pre('Read', { file_path: p.rootDoc('PERSONAL-CODE-PREFERENCES.md') }, s));
        p.hook(pre('Read', { file_path: p.rootDoc('ARCHITECTURE-PREFERENCES.md') }, s));
        const held = reason(p.hook(edit('src/app.ts', s)));
        assert.match(held, /put behaviour on the type/, 'the child\'s own copy is still owed');
        assert.doesNotMatch(held, /a handler validates/, 'the root\'s copy, the one that applies, was read');
        assert.ok(!denied(p.hook(pre('Read', { file_path: p.rootDoc('PERSONAL-CODE-PREFERENCES.md') }, sid()))), 'reading an ancestor doc is never held');
    }
    finally { p.rm(); }
});

test('an ancestor section is handed over with a Read line naming its absolute path, never docs.js show; the path is the additionalDirectories entry', () =>
{
    const p = wsProject({ rootDocs: { 'PROJECT-CODE-PREFERENCES.md': PROJECT }, engine: true });
    try
    {
        const held = reason(p.hook(edit('src/app.ts', sid())));
        const doc = p.rootDoc('PROJECT-CODE-PREFERENCES.md');
        assert.ok(held.includes(`Read ${doc} ('C#')`), held);
        assert.doesNotMatch(held, /docs\.js show PROJECT-CODE/);
        assert.ok(doc.startsWith(layoutLib.docsRootOf(p.ws, { env: { CLAUDE_CONFIG_DIR: path.join(p.top, 'config') } }) + path.sep), 'one string with the installer\'s entry');
    }
    finally { p.rm(); }
});

// ---- release 3, T6: the workspace root's memory index at a child's start, inside the total budget (R6, R7) -----------
// Claude Code's folder name for a project: past 200 characters - a long TMPDIR takes the workspace path there - the
// first 200 and `-<base36 of the path's Java string hash>`, written out as layout-workspace.test.mts writes it.
const sanitized = (p: string) => p.normalize('NFC').replace(/[^A-Za-z0-9]/g, '-');
const ccHash = (p: string) => { let h = 0; for (const c of p.normalize('NFC')) for (let i = 0; i < c.length; i++) h = ((h << 5) - h + c.charCodeAt(i)) | 0; return Math.abs(h).toString(36); };
const ccName = (p: string) => { const n = sanitized(p); return n.length <= 200 ? n : `${n.slice(0, 200)}-${ccHash(p)}`; };
const memDirOf = (p: WsProject) => path.join(p.config, 'projects', ccName(p.ws), 'memory');
const memHead = (p: WsProject) => `Workspace root memory (read-only): ${path.join(memDirOf(p), 'MEMORY.md')}`;
const putIndex = (p: WsProject, text: string) => p.write(path.join(memDirOf(p), 'MEMORY.md'), text);
const indexOf = (n: number) => Array.from({ length: n }, (_, i) => `- line ${i + 1}`).join('\n') + '\n';

test('the line names <dir>/MEMORY.md and its first 60 lines - indexes of 59, 60 and 61 lines', () =>
{
    const p = wsProject();
    try
    {
        for (const n of [59, 60, 61])
        {
            putIndex(p, indexOf(n));
            const text = pushed(p.hook(start(sid(), 'startup')));
            assert.ok(text.includes(`${memHead(p)}\n- line 1\n`), text);
            assert.ok(text.includes(`- line ${Math.min(n, 60)}`), `${n}: the last kept line`);
            assert.doesNotMatch(text, /- line 61/, `${n}: no 61st line`);
        }
    }
    finally { p.rm(); }
});

test('6 KB minus one byte is whole, 6 KB plus one byte is cut at a line', () =>
{
    const p = wsProject();
    try
    {
        const lines = Array.from({ length: 9 }, (_, i) => `${i}`.padEnd(600, 'a'));
        const head = lines.join('\n') + '\n'; // 9 x 601 = 5409 bytes
        putIndex(p, `${head}${'z'.repeat(6143 - 5409)}`);
        assert.ok(pushed(p.hook(start(sid(), 'startup'))).endsWith('z'.repeat(6143 - 5409)), 'whole at 6143 bytes');
        putIndex(p, `${head}${'z'.repeat(6145 - 5409)}`);
        const cut = pushed(p.hook(start(sid(), 'startup')));
        assert.doesNotMatch(cut, /zzz/, 'the line past 6144 bytes goes');
        assert.ok(cut.endsWith(String(lines[8])), 'cut at a line');
    }
    finally { p.rm(); }
});

test('a personal doc at its cap, the tools line and a 6 KB index stay under 10,000 characters of additionalContext, the index cut to fit', () =>
{
    const big = '# Personal preferences\n\n' + Array.from({ length: 80 }, (_, i) => `- rule ${i}: ${'keep answers short and lead with the verdict '.slice(0, 40)}`).join('\n') + '\n';
    const p = wsProject({ childDocs: { 'PERSONAL-PREFERENCES.md': big } });
    try
    {
        const index = Array.from({ length: 50 }, (_, i) => `- memory ${String(i).padStart(2, '0')} ${'m'.repeat(109)}`).join('\n');
        assert.ok(Buffer.byteLength(index) <= 6144 && index.length > 6000);
        putIndex(p, index);
        const text = pushed(p.hook(start(sid(), 'startup'), { ALFRED_CODE_HOOKS_OFF: '' }));
        assert.ok(text.length < 10000, `${text.length} chars`);
        assert.match(text, /rule 0:/, 'the personal doc leads');
        assert.ok(text.includes(`${memHead(p)}\n- memory 00`), 'the index starts');
        assert.doesNotMatch(text, /- memory 49/, 'and is cut to fit');
    }
    finally { p.rm(); }
});

test('the path-only floor - 299 characters left gives the path alone, 300 and 301 give the cut index', () =>
{
    const file = path.join(os.tmpdir(), 'mem', 'MEMORY.md');
    const head = `Workspace root memory (read-only): ${file}`;
    const index = indexOf(60);
    const usedFor = (left: number) => MEMORY_ROOM - head.length - 1 - left;
    assert.strictEqual(indexLine(file, index, usedFor(299)), head);
    for (const left of [300, 301])
    {
        const got = indexLine(file, index, usedFor(left));
        assert.ok(got.startsWith(`${head}\n- line 1\n`), got);
        assert.ok(got.length - head.length - 1 <= left, `${left}: within the room`);
        assert.ok(!got.endsWith('\n') && /- line \d+$/.test(got), `${left}: cut at a line`);
    }
});

test('no memory line: an empty MEMORY.md, a missing MEMORY.md or folder, CLAUDE_CODE_PROJECT_DIR_NAME, ignore memory root, the kill switch, a seat\'s start', () =>
{
    const p = wsProject();
    const ig = wsProject({ childRecord: { parent: '..', ignore: { memory: ['root'] } } });
    try
    {
        const none = (q: WsProject, payload: Payload = start(sid(), 'startup'), extra: Env = {}) => assert.doesNotMatch(pushed(q.hook(payload, extra)), /Workspace root memory/);
        none(p);
        fs.mkdirSync(memDirOf(p), { recursive: true });
        none(p);
        putIndex(p, '');
        none(p);
        putIndex(p, indexOf(3));
        assert.match(pushed(p.hook(start(sid(), 'startup'))), /Workspace root memory/, 'the control');
        none(p, start(sid(), 'startup'), { CLAUDE_CODE_PROJECT_DIR_NAME: 'x' });
        none(p, start(sid(), 'startup'), { ALFRED_CODE_WORKSPACE: '0' });
        none(p, { ...start(sid(), 'compact'), agent_id: 'seat-1', agent_type: 'alfred-code:reviewer' }, { ALFRED_CODE_HOOKS_OFF: '' });
        putIndex(ig, indexOf(3));
        none(ig);
    }
    finally { p.rm(); ig.rm(); }
});

test('ws/api\'s ignore memory root drops the index for ws/api/tool too (R0); a child whose memory folder equals the root\'s gets no line', () =>
{
    const p = wsProject({ childRecord: { parent: '..', children: ['tool'], ignore: { memory: ['root'] } } });
    const shared = wsProject();
    try
    {
        const tool = path.join(p.root, 'tool');
        p.write(path.join(tool, '.claude', 'alfred-code.stamp'), 'sha: x\n'); putWorkspace(tool, { parent: '..' });
        spawnSync('git', ['init', '-q'], { cwd: tool });
        putIndex(p, indexOf(3));
        const r = spawnSync(process.execPath, [HOOK], { cwd: tool, input: JSON.stringify({ cwd: tool, ...start(sid(), 'startup') }), encoding: 'utf8', env: { ...p.env, CLAUDE_PROJECT_DIR: tool } });
        assert.doesNotMatch(pushed(r), /Workspace root memory/);
        shared.write(path.join(shared.config, 'settings.json'), JSON.stringify({ autoMemoryDirectory: path.join(shared.top, 'mem') }));
        shared.write(path.join(shared.top, 'mem', 'MEMORY.md'), indexOf(3));
        assert.doesNotMatch(pushed(shared.hook(start(sid(), 'startup'))), /Workspace root memory/);
    }
    finally { p.rm(); shared.rm(); }
});

// ta-M4 (T10 live check, 2026-11-04, Claude Code 2.1.318): one message's parallel Reads run their PreToolUse hooks at
// once, so two processes could each load the record before either saved it and hand a judge the same part twice.
test('ta-M4: a read beside a held one waits for its record - the next part, never the same one twice; a dead lock is taken over', async () =>
{
    const long = (i: number) => entry(`c${i}`, `Entry ${i}`, `- Rule: rule number ${i} ${'stays put. '.repeat(70)}\n- Scope: every language`);
    const p = project({ docs: { 'PERSONAL-CODE-PREFERENCES.md': codeDoc(...Array.from({ length: 14 }, (_, i) => long(i + 1))), 'ARCHITECTURE-PREFERENCES.md': ARCHITECTURE } });
    try
    {
        const s = sid();
        const who = { agent_id: 'v1', agent_type: 'alfred-code:aspnet-verifier' };
        p.hook({ hook_event_name: 'SubagentStart', session_id: s, ...who });
        const record = path.join(p.root, '.alfred', 'state', 'sessions', `preferences-${s}-v1.json`);
        const lock = `${record}.lock`;
        const before = fs.existsSync(record) ? fs.readFileSync(record, 'utf8') : null;
        const read = pre('Read', { file_path: path.join(p.root, 'src/app.ts') }, s, who);
        const first = p.hook(read);
        assert.ok(heldRead(first), 'the first read is held');
        assert.ok(!fs.existsSync(lock), 'a call leaves no lock behind');
        const handed = fs.readFileSync(record, 'utf8');
        // The race, replayed: the second call starts while the first still holds the record, which reads as it did before.
        if (before === null) fs.rmSync(record); else fs.writeFileSync(record, before);
        fs.writeFileSync(lock, 'other');
        const t0 = Date.now();
        const second = p.hookAsync(read);
        setTimeout(() => { fs.writeFileSync(record, handed); fs.rmSync(lock, { force: true }); }, 400);
        const r = await second;
        assert.ok(Date.now() - t0 >= 350, 'it waited for the lock');
        assert.notStrictEqual(heldText(r), heldText(first), 'never the same part twice');
        assert.ok(!fs.existsSync(lock), 'its own lock is gone after it');
        // A lock its process left when it died is taken over at once, not waited out.
        fs.writeFileSync(lock, 'dead');
        const old = new Date(Date.now() - 60000);
        fs.utimesSync(lock, old, old);
        const t1 = Date.now();
        p.hook(read);
        assert.ok(Date.now() - t1 < 2500, 'a stale lock costs no wait');
        assert.ok(!fs.existsSync(lock), 'and the taken-over lock is released');
    }
    finally { p.rm(); }
});
