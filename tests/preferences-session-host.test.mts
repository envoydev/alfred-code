// preferences-session-host.test.mts - the host lines (Windows, zsh), the memory line of a session start, the design run
// and the preferences-push probe row.
import test from 'node:test';
import { isolateHookSuite } from '../scripts/hook-test-env.mts';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import * as layoutLib from '../stack/hooks/layout.mts';
import * as preferencesHook from '../stack/hooks/preferences-session-command.mts';
import { ARCHITECTURE, HOOK, HOOKS, PERSONAL, PERSONAL_PREFS, bash, codeDoc, denied, edit, entry, handed, memoryLine, out, pre, project, pushed, reason, seatStart, sid, start, typed, type Payload, type Project } from './preferences-session-fixture.mts';

isolateHookSuite({ ownTmp: true });
// Guard prompt classes (2026-12-03): the route blocks deny by default; this suite reads the ask mechanics, which guard level 'high' keeps (today's result).
process.env.ALFRED_CODE_GUARD_LEVEL = 'high';
delete process.env.CLAUDE_CODE_ENTRYPOINT; // the runner's own entrypoint never decides a case - the hold is made unattended too

// ---- the host's shell traps (audit 2026-10-14 RU13; from the retired memory-session.js, 2026-10-24) -----------------
// The always-on navigation rule carried the Windows Git Bash line into every macOS / Linux session and the zsh lines into
// every bash one. The hook appends only this host's own, keyed on process.platform and $SHELL, at every session and seat
// start. Each case below mocks one host.
const { hostLines } = preferencesHook;
const WIN_LINE = /^- On Windows \(Git Bash\): pass a `\/tmp\/x` path to native `node` through `cygpath -w`/m;
const ZSH_LINE = /^- zsh aborts the WHOLE command on an unmatched bare path glob/m;
const SPLIT_LINE = /^- zsh never word-splits `\$VAR`/m;

test('the host lines follow CLAUDE_CODE_SHELL where it names a bash or a zsh, else $SHELL', () =>
{
    const had = { CLAUDE_CODE_SHELL: process.env.CLAUDE_CODE_SHELL, SHELL: process.env.SHELL };
    const zshLines = (claude: string, shell: string): boolean => { process.env.CLAUDE_CODE_SHELL = claude; process.env.SHELL = shell; return hostLines('darwin').length > 0; };
    try
    {
        assert.strictEqual(zshLines('/opt/homebrew/bin/bash', '/bin/zsh'), false, 'a bash named for Claude Code');
        assert.strictEqual(zshLines('/bin/zsh', '/bin/bash'), true, 'a zsh named for it');
        assert.strictEqual(zshLines('/usr/bin/fish', '/bin/zsh'), true, 'one it does not support is passed over');
    }
    finally { for (const [key, value] of Object.entries(had)) if (value === undefined) delete process.env[key]; else process.env[key] = value; }
});

test('RU13: win32 gets the Windows line, a zsh $SHELL the zsh lines, bash neither', () =>
{
    const text = (platform: string, shell: string) => hostLines(platform, shell).join('\n');
    assert.deepStrictEqual(hostLines('linux', '/bin/bash'), [], 'bash on Linux: nothing');
    assert.deepStrictEqual(hostLines('darwin', '/usr/local/bin/bash'), [], 'bash on macOS: nothing');
    assert.deepStrictEqual(hostLines('darwin', ''), [], 'no $SHELL: nothing');
    for (const zsh of ['/bin/zsh', '/usr/local/bin/zsh', 'zsh'])
    {
        const t = text('darwin', zsh);
        assert.match(t, /^Shell commands on this host:$/m, zsh);
        assert.match(t, ZSH_LINE, zsh);
        assert.match(t, SPLIT_LINE, zsh);
        assert.doesNotMatch(t, WIN_LINE, `${zsh}: no Windows line off win32`);
    }
    for (const bash of ['C:\\Program Files\\Git\\usr\\bin\\bash.exe', '/usr/bin/bash', ''])
    {
        const t = text('win32', bash);
        assert.match(t, WIN_LINE, `win32 ${bash}`);
        assert.doesNotMatch(t, ZSH_LINE, `win32 ${bash}: no zsh line`);
    }
    assert.match(text('win32', '/usr/bin/zsh'), ZSH_LINE, 'a zsh on win32 gets both');
    assert.strictEqual(hostLines('win32', 'C:\\msys64\\usr\\bin\\zsh.exe').length, 4, 'the header, the Windows line, the two zsh lines');
});

// Each host drives the real entry: $SHELL through the env, process.platform through a preload that sets it before the hook runs.
function driveHost(p: Project, payload: Payload, { shell, platform, off = 'preferences-session:tools' }: { shell: string; platform: string; off?: string }): string
{
    const pre = fs.mkdtempSync(path.join(os.tmpdir(), 'prefs-platform-'));
    const config = fs.mkdtempSync(path.join(os.tmpdir(), 'prefs-host-config-'));
    try
    {
        fs.writeFileSync(path.join(pre, 'platform.js'), `Object.defineProperty(process, 'platform', { value: ${JSON.stringify(platform)} });\n`);
        const r = spawnSync(process.execPath, ['-r', path.join(pre, 'platform.js'), HOOK], {
            cwd: p.root, encoding: 'utf8', input: JSON.stringify({ cwd: p.root, ...payload }),
            env: { ...process.env, SHELL: shell, CLAUDE_PROJECT_DIR: p.root, CLAUDE_CONFIG_DIR: config, ALFRED_CODE_HOOKS_OFF: off },
        });
        assert.strictEqual(r.status, 0, r.stderr);
        return r.stdout ? String(JSON.parse(r.stdout).hookSpecificOutput.additionalContext || '') : '';
    }
    finally { fs.rmSync(pre, { recursive: true, force: true }); fs.rmSync(config, { recursive: true, force: true }); }
}

test('RU13: a zsh host\'s session and seat starts end on the zsh lines, a bash host\'s on none', () =>
{
    const p = project({ docs: { 'PERSONAL-PREFERENCES.md': PERSONAL_PREFS, 'PERSONAL-CODE-PREFERENCES.md': PERSONAL } });
    try
    {
        const cases: [string, Payload, RegExp][] = [['a main start', start(sid(), 'startup'), /^The user's personal preferences/],
            ['a judge\'s start', seatStart('alfred-code:aspnet-verifier'), /^The user's code preferences/],
            ['a seat\'s own compaction', { ...start(sid(), 'compact'), agent_id: 'agent-h1', agent_type: 'alfred-code:evidence-gatherer' }, /^Shell commands/]];
        for (const [label, payload, opens] of cases)
        {
            const zsh = driveHost(p, payload, { shell: '/bin/zsh', platform: 'darwin' });
            assert.match(zsh, opens, `${label}: the push it had comes first`);
            assert.match(zsh, /(^|\n\n)Shell commands on this host:\n- zsh aborts/, `${label}: the host block closes the push`);
            assert.match(zsh, /word-splits .*array\.$/, `${label}: and ends it`);
            assert.doesNotMatch(zsh, WIN_LINE, `${label}: no Windows line on macOS`);
            const bash = driveHost(p, payload, { shell: '/bin/bash', platform: 'linux' });
            assert.doesNotMatch(bash, /Shell commands on this host|zsh|cygpath/, `${label}: a bash host gets neither`);
        }
        const off = driveHost(p, start(sid(), 'startup'), { shell: '/bin/zsh', platform: 'darwin', off: 'preferences-session:tools,preferences-session:host' });
        assert.match(off, /^The user's personal preferences/, 'preferences-session:host drops the lines');
        assert.doesNotMatch(off, /Shell commands on this host/, 'and nothing else');
    }
    finally { p.rm(); }
});

test('RU13: a win32 host\'s session and seat starts end on the Windows line, with no zsh line under Git Bash', () =>
{
    const p = project({ docs: {} });
    try
    {
        for (const payload of [start(sid(), 'startup'), seatStart('alfred-code:evidence-gatherer'), seatStart('claude-code-guide')] as Payload[])
        {
            const win = driveHost(p, payload, { shell: 'C:\\Program Files\\Git\\usr\\bin\\bash.exe', platform: 'win32' });
            assert.match(win, /^Shell commands on this host:\n- On Windows \(Git Bash\)/, String(payload.agent_type || payload.hook_event_name));
            assert.match(win, /`MSYS2_ARG_CONV_EXCL='\*'`/, String(payload.hook_event_name));
            assert.doesNotMatch(win, ZSH_LINE, `${payload.hook_event_name}: Git Bash is no zsh`);
        }
    }
    finally { p.rm(); }
});

// Custom memory with nothing to hold the lessons (spec section 3): the main start says so, once per start.
const MEMORY_NONE = 'Memory: custom, but no memory tool is reachable here - nothing is stored this session; rank one with /capture-preferences tools, or /alfred-code:configure switches to native.';

test('custom memory with no reachable memory rank: the main start says nothing is stored this session', () =>
{
    const p = project({ docs: {}, tools: true });
    try
    {
        p.write('.claude/settings.json', JSON.stringify({ enabledPlugins: {}, env: { ALFRED_CODE_MEMORY: 'custom' } }));
        const text = pushed(p.hook(start(sid(), 'startup')));
        assert.ok(text.split('\n').includes(MEMORY_NONE), text);
        const seat = p.hook({ hook_event_name: 'SubagentStart', session_id: sid(), agent_id: 'a1', agent_type: 'general-purpose' });
        assert.ok(!String(out(seat).additionalContext || '').includes('Memory: custom'), 'a seat is not told');
        const off = pushed(p.hook(start(sid(), 'startup'), { ALFRED_CODE_HOOKS_OFF: 'preferences-session:tools' }));
        assert.ok(!off.includes('Memory: custom'), 'the tools part switched off silences it');
    }
    finally { p.rm(); }
});

test('custom memory with a rank, and default memory: no memory line', () =>
{
    for (const settings of [{ enabledPlugins: { 'alfred-memory@envoydev': true }, env: { ALFRED_CODE_MEMORY: 'custom' } }, { enabledPlugins: {} }])
    {
        const p = project({ docs: {}, tools: true });
        try
        {
            p.write('.claude/settings.json', JSON.stringify(settings));
            const text = pushed(p.hook(start(sid(), 'startup')));
            assert.ok(!text.includes('Memory: custom'), `${JSON.stringify(settings)}\n${text}`);
        }
        finally { p.rm(); }
    }
});

// Docs memory (memory P3, R6): the main start says so when docs mode is not in effect here, and only then. The start
// reads files alone (D6), so a settings.local.json git tracks is invisible to it.
const TOOLS_JS = path.join(HOOKS, '..', 'skills', 'capture-preferences', 'scripts', 'tools.js');
const DOCS_MEMORY = '.alfred/docs/memory';
function docsProject({ mode = 'docs', value, docs = false }: { mode?: string; value?: string | null; docs?: boolean } = {})
{
    const base = project({ ...(docs ? {} : { docs: {} }), tools: true });
    base.write('.alfred/.variables', `ALFRED_CODE_MEMORY=${mode}\n`);
    if (value !== undefined) base.write('.claude/settings.local.json', JSON.stringify({ autoMemoryDirectory: value }));
    return Object.assign(base, { want: path.join(base.root, ...DOCS_MEMORY.split('/')), start: () => pushed(base.hook(start(sid(), 'startup'))) });
}

test('start: docs in place - no memory line', () =>
{
    const p = docsProject();
    try
    {
        p.write('.claude/settings.local.json', JSON.stringify({ autoMemoryDirectory: p.want }));
        const text = p.start();
        assert.match(text, /Tool order/, 'the tools part ran');
        assert.deepStrictEqual(memoryLine(text), [], text);
    }
    finally { p.rm(); }
});

test('start: the row in a settings.local.json git tracks - no memory line (D6: start never spawns git)', () =>
{
    const p = docsProject();
    try
    {
        p.write('.claude/settings.local.json', JSON.stringify({ autoMemoryDirectory: p.want }));
        spawnSync('git', ['add', '-f', '.claude/settings.local.json'], { cwd: p.root });
        assert.deepStrictEqual(memoryLine(p.start()), [], 'Claude Code reads the value in a trusted folder: nothing to say');
        const validate = spawnSync(process.execPath, [TOOLS_JS, 'validate', '--project', p.root], { encoding: 'utf8', env: { ...process.env, CLAUDE_CONFIG_DIR: p.config } });
        assert.match(validate.stdout, /settings\.local\.json is tracked in git/, `validate names the tracked file\n${validate.stdout}${validate.stderr}`);
    }
    finally { p.rm(); }
});

// An absolute place outside the project on every OS (Windows reads '/old/...' on the current drive).
const OLD_PLACE = path.resolve('/old/place/memory');
const OLD_SHOWN = OLD_PLACE.split(path.sep).join('/');
test('start: docs with a stale value names /alfred-code:update', (t) =>
{
    const p = docsProject({ value: OLD_PLACE });
    try
    {
        // The stack wrote it - its stamp row vouches - so the update re-points it.
        p.write('.claude/alfred-code.stamp', `managed-settings: settings.local.json:autoMemoryDirectory=${layoutLib.memoryRowHash(OLD_PLACE, p.root)}\n`);
        const lines = memoryLine(p.start());
        assert.deepStrictEqual(lines, [`Memory: docs mode, but autoMemoryDirectory points at ${OLD_SHOWN} here, so Claude's own memory is not in ${DOCS_MEMORY}/ this session - /alfred-code:update re-points it.`]);
        t.diagnostic(`stale line: ${lines[0]?.length} chars`);
        // No row vouches for it: the user's own value, named as such - no promise the update cannot keep (P3 review finding 4).
        fs.rmSync(path.join(p.root, '.claude', 'alfred-code.stamp'));
        const own = memoryLine(p.start());
        assert.strictEqual(own.length, 1, own.join('\n'));
        assert.match(own[0] ?? '', /this session: \.claude\/settings\.local\.json sets its own autoMemoryDirectory - yours, so it stays\.$/);
    }
    finally { p.rm(); }
});

test('start: docs with no value in the main checkout names /alfred-code:update', (t) =>
{
    const p = docsProject();
    try
    {
        const lines = memoryLine(p.start());
        assert.deepStrictEqual(lines, [`Memory: docs mode, but autoMemoryDirectory is not set here, so Claude's own memory is not in ${DOCS_MEMORY}/ this session - /alfred-code:update re-points it.`]);
        t.diagnostic(`unset line: ${lines[0]?.length} chars`);
    }
    finally { p.rm(); }
});

test('start: a seat\'s start never carries the memory line', () =>
{
    const p = docsProject({ value: OLD_PLACE });
    try
    {
        const seat = p.hook({ hook_event_name: 'SubagentStart', session_id: sid(), agent_id: 'a1', agent_type: 'general-purpose' });
        assert.deepStrictEqual(memoryLine(String(out(seat).additionalContext || '')), []);
        assert.strictEqual(memoryLine(p.start()).length, 1, 'the main start of the same project is told');
        const off = pushed(p.hook(start(sid(), 'startup'), { ALFRED_CODE_HOOKS_OFF: 'preferences-session:tools' }));
        assert.deepStrictEqual(memoryLine(off), [], 'the tools part switched off silences it');
    }
    finally { p.rm(); }
});

test('start: a session in a linked worktree is judged as the worktree, not the main checkout holding the docs (R6)', () =>
{
    const p = docsProject({ docs: true });
    try
    {
        const git = (...args: string[]) => spawnSync('git', args, { cwd: p.root, encoding: 'utf8' });
        git('add', '.gitignore', 'src/app.ts');
        const committed = git('-c', 'user.email=t@t', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'init');
        assert.strictEqual(committed.status, 0, committed.stderr);
        const wt = `${p.root}-wt`;
        git('worktree', 'add', '-q', wt);
        try
        {
            const startAt = () => pushed(p.hook({ ...start(sid(), 'startup'), cwd: wt }, { CLAUDE_PROJECT_DIR: wt }));
            assert.match(startAt(), /put behaviour on the type that owns the data|Tool order/, 'the main checkout\'s docs are read');
            assert.deepStrictEqual(memoryLine(startAt()), ["Memory: this worktree has no autoMemoryDirectory, so Claude's own memory reads and saves at its default place this session, not .alfred/docs/memory/."]);
            p.write('.claude/settings.local.json', JSON.stringify({ autoMemoryDirectory: p.want }));
            if (process.platform !== 'win32') assert.deepStrictEqual(memoryLine(startAt()), [], 'the main checkout\'s row is the worktree\'s on darwin and linux');
        }
        finally { fs.rmSync(wt, { recursive: true, force: true }); }
    }
    finally { p.rm(); }
});

test('start: default and custom modes - no new line', () =>
{
    for (const mode of ['default', 'custom'])
    {
        const p = docsProject({ mode, value: OLD_PLACE });
        try { assert.deepStrictEqual(memoryLine(p.start()), [], mode); }
        finally { p.rm(); }
    }
});

// Item 4 gap D (2026-10-25): a design that ends in a plan never edits a scoped file, so no edit hold handed the main
// session the preference docs. A chat design load is handed them beside the skill's text - never denied, nothing retried.
test('DESIGN_RUN: a chat design load is handed the preference docs and never denied (item 4 gap D)', () =>
{
    const p = project();
    try
    {
        const s = sid();
        const r = p.hook(pre('Skill', { skill: 'task-design' }, s));
        const ctx = String(out(r).additionalContext || '');
        assert.ok(!denied(r));
        assert.strictEqual(out(r).permissionDecision, undefined);
        assert.match(ctx, /^Before this design, read the user's code preferences/);
        assert.match(ctx, /never in a static helper class/);
        assert.match(ctx, /Follow them in every decision of this design\.$/);
        assert.doesNotMatch(ctx, /again|retry/i);
        assert.strictEqual(out(p.hook(typed('task-solve', sid()))).additionalContext, undefined, 'task-solve is no design run');
        assert.match(String(out(p.hook(typed('issue-diagnoser', sid()))).additionalContext || ''), /^Before this design, read/);
        const seat = p.hook(pre('Skill', { skill: 'task-design' }, sid(), { agent_id: 'a1', agent_type: 'alfred-code:aspnet-solution-designer' }));
        assert.doesNotMatch(String(out(seat).additionalContext || ''), /Before this design/, 'a seat is handed the docs at its start');
    }
    finally { p.rm(); }
});

test('DESIGN_RUN: past one room the rest is named, never held, and the first scoped edit hands it (Review Focus 5)', () =>
{
    const long = (i: number) => entry(`c${i}`, `Entry ${i}`, `- Rule: rule number ${i} ${'stays put. '.repeat(70)}\n- Scope: every language`);
    const p = project({ docs: { 'PERSONAL-CODE-PREFERENCES.md': codeDoc(...Array.from({ length: 14 }, (_, i) => long(i + 1))), 'ARCHITECTURE-PREFERENCES.md': ARCHITECTURE } });
    try
    {
        const s = sid();
        const r = p.hook(pre('Skill', { skill: 'task-design' }, s));
        const ctx = String(out(r).additionalContext || '');
        assert.ok(!denied(r));
        assert.ok(ctx.length <= 10000, `${ctx.length} chars - Claude Code's hook-output cap`);
        assert.match(ctx, /^read \S+PREFERENCES\.md /m, 'the rest is named');
        const handed = new Set([...ctx.matchAll(/rule number (\d+) /g)].map((m) => Number(m[1])));
        assert.ok(handed.size > 0, 'the design load hands the first entries itself - an empty set would pass both checks below');
        const held = p.hook(edit('src/app.ts', s));
        assert.ok(denied(held), 'the first scoped edit still hands the rest');
        const rest = new Set([...reason(held).matchAll(/rule number (\d+) /g)].map((m) => Number(m[1])));
        assert.ok([...rest].some((n) => !handed.has(n)), 'the hold carries entries the design load did not');
        assert.ok(![...rest].some((n) => handed.has(n)), 'and none it already handed');
    }
    finally { p.rm(); }
});

// Item 7 (2026-10-25): the usage analyzer's preferences claim needs a record that the session-start push happened.
test('the session-start push writes one preferences-push probe row (item 7)', () =>
{
    const p = project({ docs: { 'PERSONAL-PREFERENCES.md': PERSONAL_PREFS } });
    try
    {
        const s = sid();
        p.hook({ hook_event_name: 'SessionStart', source: 'startup', session_id: s });
        const rows = p.read(`.alfred/statistics/hook-blocks/${s}.jsonl`).trim().split('\n').map((l) => JSON.parse(l));
        assert.deepStrictEqual(rows.filter((r) => r.kind === 'preferences-push').length, 1);
        assert.strictEqual(rows.find((r) => r.kind === 'preferences-push').mode, 'probe', 'a measurement, never counted as a block');
        const none = project({ docs: {} });
        try { none.hook({ hook_event_name: 'SessionStart', source: 'startup', session_id: s }); assert.ok(!none.exists(`.alfred/statistics/hook-blocks/${s}.jsonl`), 'nothing pushed, no row'); }
        finally { none.rm(); }
    }
    finally { p.rm(); }
});
