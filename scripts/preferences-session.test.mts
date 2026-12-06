// scripts/preferences-session.test.mts - the preferences hook, driven through stdin payloads in throwaway git repos: the
// first edit and the first git write of each actor wait until the preferences docs were read, and the hold hands them over.
import test from 'node:test';
import { isolateHookSuite, verdictOf, legacyBlock, blockText } from './hook-test-env.mts';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { spawn, spawnSync, type SpawnSyncReturns } from 'node:child_process';
import { putWorkspace, type WorkspaceRecord } from './workspace-fixture.mts';
import * as layoutLib from '../stack/hooks/layout.mts';

isolateHookSuite({ ownTmp: true });
// Guard prompt classes (2026-12-03): the route blocks deny by default; this suite reads the ask mechanics, which guard level 'high' keeps (today's result).
process.env.ALFRED_CODE_GUARD_LEVEL = 'high';
delete process.env.CLAUDE_CODE_ENTRYPOINT; // the runner's own entrypoint never decides a case - the hold is made unattended too

const require = createRequire(import.meta.url);
type Env = Record<string, string | undefined>;
type Payload = Record<string, unknown>;
type HookRun = Parameters<typeof verdictOf>[0];
// The members of the hook this file calls: its CommonJS exports are built in two steps, so the inferred type misses some.
interface PreferencesHook
{
    hostLines: (platform: string, shell: string) => string[];
    memoryLine: (file: string, text: string, used: number) => string;
    MEMORY_ROOM: number;
    ownerOf: (input: Payload, start: string) => { file: string };
    withPathLine: (reason: string, line: string) => string;
}
interface ToolPayload { hook_event_name: string; session_id: string | null | undefined; tool_name: string; tool_input: Payload; [key: string]: unknown }
interface AsyncRun { status: number | null; stdout: string; stderr: string }
interface Project
{
    root: string;
    config: string;
    write: (rel: string, text: string) => void;
    hook: (payload: Payload | string, extra?: Env, file?: string) => SpawnSyncReturns<string>;
    hookAsync: (payload: Payload, extra?: Env) => Promise<AsyncRun>;
    read: (rel: string) => string;
    exists: (rel: string) => boolean;
    rm: () => void;
}
interface ProjectOptions { docs?: Record<string, string>; watch?: boolean; tools?: boolean; host?: boolean }

const HOOKS = path.join(import.meta.dirname, '..', 'stack', 'hooks');
const HOOK = path.join(HOOKS, 'preferences-session.js');
const PREFS = '.alfred/docs/preferences';

const PERSONAL = '# Personal code preferences\n\nUpdated: 2026-10-21\n\n## C1 - No static helper classes\n<!-- id: c1 -->\n- Rule: put behaviour on the type that owns the data, never in a static helper class.\n- Scope: every language\n';
const ARCHITECTURE = '# Architecture preferences\n\nUpdated: 2026-10-21\n\n## A1 - Handlers stay thin\n<!-- id: a1 -->\n- Rule: a handler validates, calls one service and maps the result.\n';
const PROJECT = '# Project code preferences\n\nCaptured: develop@abc1234, 2026-10-21\n\n## Project type\n<!-- id: project-type -->\nAn Angular front end over an ASP.NET API.\n\n'
    + '## TypeScript\n<!-- id: typescript -->\n<!-- covers: src/**.ts -->\nSingle quotes, two-space indent, standalone components.\n\n'
    + '## C#\n<!-- id: c-sharp -->\n<!-- covers: api/**.cs -->\nFile-scoped namespaces, records for DTOs.\n';
const GIT = '# Git preferences\n\nUpdated: 2026-10-21\n\n## G1 - Branch names\n<!-- id: g1 -->\n- Rule: name a branch feature/<ticket>.\n\n'
    + '## G2 - Ask before any commit or push\n<!-- id: g2 -->\n<!-- locked: consent -->\n- Rule: Do NOT commit or push until the user explicitly says to.\n\n'
    + '## G3 - Keep history recoverable\n<!-- id: g3 -->\n<!-- locked: safety -->\n- Rule: prefer --force-with-lease.\n';

let n = 0;
const sid = () => `prefs-test-${process.pid}-${++n}`;

// `tools` keeps the tool-order start line on: off, the hook's every other push is tested as it was before the line came.
// `host` keeps the host's shell lines on: off, a push does not depend on the $SHELL or the OS the suite runs on, even where a
// case names its own off-list.
// The account config is a folder of the test's own, so this machine's enabled plugins never reach the line.
function project({ docs = { 'PERSONAL-CODE-PREFERENCES.md': PERSONAL, 'ARCHITECTURE-PREFERENCES.md': ARCHITECTURE, 'PROJECT-CODE-PREFERENCES.md': PROJECT, 'GIT-PREFERENCES.md': GIT }, watch = true, tools = false, host = false }: ProjectOptions = {}): Project
{
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'prefs-hook-')));
    const config = fs.mkdtempSync(path.join(os.tmpdir(), 'prefs-config-'));
    const write = (rel: string, text: string): void => { const p = path.join(root, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); };
    const git = (...args: string[]) => spawnSync('git', args, { cwd: root, encoding: 'utf8' });
    git('init', '-q', '-b', 'develop');
    write('.gitignore', '.alfred/\n');
    write('src/app.ts', 'export const x = 1;\n');
    write('.claude/settings.json', JSON.stringify({ enabledPlugins: { 'alfred-navigation@envoydev': true, 'alfred-documentation@envoydev': true, 'alfred-memory@envoydev': true } }));
    for (const [name, text] of Object.entries(docs)) write(path.join(PREFS, name), text);
    if (watch && Object.keys(docs).length) write(path.join(PREFS, 'watch.json'), '{}\n');
    const env = (extra: Env = {}): Env =>
    {
        const off = ['ALFRED_CODE_HOOKS_OFF' in extra ? extra.ALFRED_CODE_HOOKS_OFF : (tools ? '' : 'preferences-session:tools'), host ? '' : 'preferences-session:host'].filter(Boolean).join(',');
        return { ...process.env, CLAUDE_PROJECT_DIR: root, CLAUDE_CONFIG_DIR: config, ...extra, ...(off ? { ALFRED_CODE_HOOKS_OFF: off } : {}) };
    };
    const hook = (payload: Payload | string, extra: Env = {}, file = HOOK) => spawnSync(process.execPath, [file], { cwd: root, input: typeof payload === 'string' ? payload : JSON.stringify({ cwd: root, ...payload }), encoding: 'utf8', env: env(extra) });
    // The same call, left running: two of them side by side are the parallel calls of one message.
    const hookAsync = (payload: Payload, extra: Env = {}) => new Promise<AsyncRun>((resolve) =>
    {
        const c = spawn(process.execPath, [HOOK], { cwd: root, env: env(extra) });
        let stdout = ''; let stderr = '';
        c.stdout.on('data', (d: Buffer) => { stdout += d; });
        c.stderr.on('data', (d: Buffer) => { stderr += d; });
        c.on('close', (status) => resolve({ status, stdout, stderr }));
        c.stdin.end(JSON.stringify({ cwd: root, ...payload }));
    });
    return {
        root, config, write, hook, hookAsync,
        read: (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8'),
        exists: (rel: string) => fs.existsSync(path.join(root, rel)),
        rm: () => { fs.rmSync(root, { recursive: true, force: true }); fs.rmSync(config, { recursive: true, force: true }); },
    };
}
const pre = (tool: string, input: Payload, session?: string | null, extra: Payload = {}): ToolPayload => ({ hook_event_name: 'PreToolUse', session_id: session, tool_name: tool, tool_input: input, ...extra });
const edit = (file: string, session?: string | null, extra?: Payload) => pre('Edit', { file_path: file, old_string: 'x', new_string: 'y' }, session, extra);
const bash = (command: string, session?: string | null, extra?: Payload) => pre('Bash', { command }, session, extra);
const out = (r: HookRun): Record<string, unknown> => { try { return JSON.parse(String(r.stdout)).hookSpecificOutput || {}; } catch { return {}; } };
// The hold denies in every mode (hooks audit 2026-11-29 B12-PS1): `denied` is a hold, `reason` the text the model reads in it
// (the pushed pieces and the PATH line), `legacyBlock` giving the reason of an ask or a deny alike.
const denied = (r: HookRun) => verdictOf(r) === 'deny';
// The hold is a route block (guard prompt classes, 2026-12-03): its deny opens with the route lead line, which `afterLead` cuts so the text keeps its old shape.
const afterLead = (text: string) => text.replace(/^Not asked - take this route instead: [^\n]*\n/, '');
const reason = (r: HookRun) => (verdictOf(r) ? afterLead(String(legacyBlock(r).stderr)) : '');
// A hand-over that lets the call run (card item 13): the docs ride additionalContext, no permission decision.
const handed = (r: HookRun) => (out(r).permissionDecision === undefined ? String(out(r).additionalContext || '') : '');
// A read or review hand-over: the docs as context, the call let run (no deny) - the PATH line or memory may lead the text.
const heldText = (r: HookRun) => handed(r);
const heldRead = (r: HookRun) => /preferences/.test(handed(r));

// Card item 13 (A13, 3d4c416d L7884 / L8919): a read or a review came back as a denied call carrying the preferences
// ('Before this read, take the rest of ...', 'Before this review, read ...'), costing a refusal and a retry each. They now
// ride additionalContext and the call runs; a write - an edit, a git write - still waits for them.
test('a seat\'s read and the main session\'s review get the code docs as context and run; a git write still waits (A13)', () =>
{
    const p = project();
    try
    {
        p.write('.claude/alfred-code.stamp', 'library-agents: code-quality-analyzer=1\n');
        const review = p.hook(pre('Skill', { skill: 'review-code' }, sid()));
        assert.ok(!denied(review), 'the review runs');
        assert.match(handed(review), /^(?:.*\n)?For this review, read the user's code preferences/);
        assert.match(handed(review), /a handler validates/);
        assert.doesNotMatch(handed(review), /again/, 'nothing to retry');
        const s = sid();
        p.hook({ hook_event_name: 'SubagentStart', session_id: s, agent_id: 'agent-q1', agent_type: 'code-quality-analyzer' });
        const read = p.hook(pre('Read', { file_path: path.join(p.root, 'src/app.ts') }, s, { agent_id: 'q1', agent_type: 'code-quality-analyzer' }));
        assert.ok(!denied(read), 'the seat\'s read runs');
        const git = p.hook(bash('git commit -m "x"', sid()));
        assert.ok(denied(git), 'a git write still waits for the git preferences');
        assert.match(reason(git), /^(?:.*\n)?Before this git write, read the user's git preferences/);
    }
    finally { p.rm(); }
});

test('the first edit waits for the code docs and hands them over inline; the retry passes and a row is written', () =>
{
    const p = project();
    try
    {
        const s = sid();
        const held = p.hook(edit('src/app.ts', s));
        assert.strictEqual(held.status, 0, held.stderr);
        assert.ok(denied(held), held.stdout);
        const text = reason(held);
        assert.match(text, /put behaviour on the type that owns the data/, 'the personal doc, whole');
        assert.match(text, /a handler validates, calls one service/, 'the architecture doc, whole');
        assert.match(text, /Single quotes, two-space indent/, 'the project section covering the target');
        assert.match(text, /An Angular front end over an ASP\.NET API/, 'the cover-less project section');
        assert.doesNotMatch(text, /File-scoped namespaces/, 'another language\'s section is not pasted');
        assert.match(text, /PROJECT-CODE-PREFERENCES\.md \('C#'\)/, 'it is named instead');
        const notPasted = (/Not pasted here[^\n]*/.exec(text) || [''])[0];
        assert.doesNotMatch(notPasted, /TypeScript|Project type/, 'a pasted section is never also named as not pasted');
        assert.doesNotMatch(text, /<!--/, 'comment lines stay out');
        assert.doesNotMatch(text, /Do NOT commit or push/, 'the git doc waits for a git write');
        assert.ok(!denied(p.hook(edit('src/app.ts', s))), 'the retry goes through');
        assert.ok(!denied(p.hook(edit('src/other.ts', s))), 'and every later edit of the actor');
        const rows = p.read(`.alfred/statistics/hook-blocks/${s}.jsonl`).trim().split('\n').map((l) => JSON.parse(l));
        assert.strictEqual(rows.length, 1);
        assert.strictEqual(rows[0].hook, 'preferences-session.js');
        assert.strictEqual(rows[0].kind, 'code');
        const state = JSON.parse(p.read(`.alfred/state/sessions/preferences-${s}-main.json`));
        assert.deepStrictEqual(Object.keys(state).sort(), ['ARCHITECTURE#a1', 'PERSONAL-CODE#c1', 'PROJECT-CODE#project-type', 'PROJECT-CODE#typescript'], 'the C# section waits for a C# edit');
    }
    finally { p.rm(); }
});

test('with the docs engine copied and the domain switched on, an unpasted section is named by its show line', () =>
{
    const p = project();
    try
    {
        p.write('.claude/hooks/docs.js', '// stub\n');
        const text = reason(p.hook(edit('src/app.ts', sid())));
        assert.match(text, /node \.claude\/hooks\/docs\.js show PROJECT-CODE-PREFERENCES#c-sharp/);
    }
    finally { p.rm(); }
});

test('each actor is held on its own: a seat\'s first edit waits even after the main session read the docs', () =>
{
    const p = project();
    try
    {
        const s = sid();
        assert.ok(denied(p.hook(edit('src/app.ts', s))));
        assert.ok(!denied(p.hook(edit('src/app.ts', s))));
        const seat = p.hook(edit('src/app.ts', s, { agent_id: 'agent-7', agent_type: 'alfred-code:web-angular-implementer' }));
        assert.ok(denied(seat), 'the seat has read nothing yet');
        assert.ok(!denied(p.hook(edit('src/app.ts', s, { agent_id: 'agent-7' }))), 'and its own retry passes');
        assert.ok(denied(p.hook(edit('src/app.ts', s, { agent_id: 'agent-8' }))), 'a second seat is its own actor');
    }
    finally { p.rm(); }
});

test('with no personal doc a compaction keeps the record and adds a note, a clear drops it, and a resume says nothing', () =>
{
    const p = project();
    try
    {
        const s = sid();
        p.hook(edit('src/app.ts', s));
        const start = p.hook({ hook_event_name: 'SessionStart', session_id: s, source: 'resume' });
        assert.strictEqual(start.stdout, '', 'nothing is pushed at a session start');
        assert.ok(!denied(p.hook(edit('src/app.ts', s))), 'a resume keeps what was read');
        const compact = p.hook({ hook_event_name: 'SessionStart', session_id: s, source: 'compact' });
        assert.strictEqual(compact.status, 0, compact.stderr);
        assert.match(String(out(compact).additionalContext), /^A compaction dropped the text of the preference docs this session read: PERSONAL-CODE-PREFERENCES\.md, ARCHITECTURE-PREFERENCES\.md, PROJECT-CODE-PREFERENCES\.md\. Their read marks stay/, 'the note names what was handed over');
        assert.ok(p.exists(`.alfred/state/sessions/preferences-${s}-main.json`), 'the record stays (A4)');
        assert.ok(!denied(p.hook(edit('src/app.ts', s))), 'the read hold fires once per session: the next edit goes through');
        p.hook({ hook_event_name: 'SessionStart', session_id: s, source: 'clear' });
        assert.ok(!p.exists(`.alfred/state/sessions/preferences-${s}-main.json`), 'a /clear drops the record');
        assert.ok(denied(p.hook(edit('src/app.ts', s))), 'and the next edit waits again');
    }
    finally { p.rm(); }
});

test('the first git write waits for the git doc, its locked entries first, read live from the doc', () =>
{
    const p = project();
    try
    {
        const s = sid();
        const held = p.hook(bash('git add -A && git commit -m "x"', s));
        assert.ok(denied(held), held.stdout);
        const text = reason(held);
        const locked = text.indexOf('Do NOT commit or push');
        const safety = text.indexOf('force-with-lease');
        const branch = text.indexOf('name a branch feature/<ticket>');
        assert.ok(locked > 0 && safety > 0 && branch > 0, text);
        assert.ok(locked < branch && safety < branch, 'every locked entry is listed before the others');
        assert.match(text, /Locked/);
        assert.doesNotMatch(text, /put behaviour on the type/, 'the code docs wait for an edit');
        assert.ok(!denied(p.hook(bash('git commit -m "x"', s))), 'the retry goes through');
        assert.strictEqual(JSON.parse(p.read(`.alfred/statistics/hook-blocks/${s}.jsonl`).trim()).kind, 'git');
        p.write(`${PREFS}/GIT-PREFERENCES.md`, GIT.replace('name a branch feature/<ticket>', 'name a branch topic/<ticket>'));
        const again = reason(p.hook(bash('git push', sid())));
        assert.match(again, /name a branch topic\/<ticket>/, 'a new session reads the doc as it is now');
        assert.doesNotMatch(again, /feature\/<ticket>/);
    }
    finally { p.rm(); }
});

test('a git write through the PowerShell tool and a Monitor command waits for the git doc as a Bash one does (hooks audit 2026-11-29 B12-PS3)', () =>
{
    const p = project();
    try
    {
        for (const tool of ['PowerShell', 'Monitor'])
        {
            const s = sid();
            const held = p.hook(pre(tool, { command: 'git commit -m "x"' }, s));
            assert.ok(denied(held), `${tool}: ${held.stdout}`);
            assert.match(reason(held), /^(?:.*\n)?Before this git write, read the user's git preferences/);
            assert.match(reason(held), /Do NOT commit or push/, 'the locked entries ride the hold');
            assert.ok(!denied(p.hook(pre(tool, { command: 'git commit -m "x"' }, s))), `${tool}: the retry goes through`);
        }
    }
    finally { p.rm(); }
});

test('a branch or tag made, a gh merge and a git write behind a wrapper count; read-only git and other commands pass', () =>
{
    const p = project();
    try
    {
        for (const cmd of ['git checkout -b feature/x', 'git switch -c feature/x', 'git branch feature/x', 'git tag v1', 'git branch -D old', 'gh pr merge 12 --squash', 'cd src && git stash', 'timeout 60 git push'])
            assert.ok(denied(p.hook(bash(cmd, sid()))), cmd);
        for (const cmd of ['git status', 'git log --oneline -5', 'git diff HEAD --stat', 'git branch -a', 'git branch --show-current', 'git stash list', 'git tag -l', 'ls -la', 'npm test', 'echo "git commit"'])
            assert.ok(!denied(p.hook(bash(cmd, sid()))), cmd);
    }
    finally { p.rm(); }
});

// U19a (inventory A): `git apply` without --index / --cached writes only the working tree, like an editor would, so it
// draws no git-preferences hold; with either flag it writes the index and still does.
test('U19a: git apply without --index or --cached is no git write', () =>
{
    const p = project();
    try
    {
        for (const cmd of ['git apply -R p.patch', 'git apply p.patch', 'git apply --check p.patch'])
            assert.ok(!denied(p.hook(bash(cmd, sid()))), cmd);
        for (const cmd of ['git apply --index p.patch', 'git apply --cached p.patch', 'git apply -R --index p.patch', 'git apply --3way p.patch', 'git apply -3 p.patch'])
            assert.ok(denied(p.hook(bash(cmd, sid()))), cmd);
    }
    finally { p.rm(); }
});

test('exempt targets pass: outside the project, the hooks\' state and statistics, the preferences folder, .claude and .git; a plan waits', () =>
{
    const p = project();
    try
    {
        for (const file of [path.join(os.tmpdir(), 'scratch-note.md'), '.alfred/state/sessions/x.json', '.alfred/statistics/x.jsonl', `${PREFS}/PERSONAL-CODE-PREFERENCES.md`, '.claude/settings.json', '.git/info/exclude'])
            assert.ok(!denied(p.hook(edit(file, sid()))), file);
        assert.ok(denied(p.hook(edit('.alfred/docs/work/plans/refunds.md', sid()))), 'a design plan is a read trigger');
        assert.ok(denied(p.hook(edit(path.join(p.root, 'src', 'app.ts'), sid()))), 'an absolute path inside the project');
    }
    finally { p.rm(); }
});

test('a shell write to a source file is an edit; one outside the project is not', () =>
{
    const p = project();
    try
    {
        assert.ok(denied(p.hook(bash("sed -i '' 's/1/2/' src/app.ts", sid()))));
        assert.match(reason(p.hook(bash('echo y > src/new.ts', sid()))), /Single quotes, two-space indent/, 'the target picks the covering section');
        assert.ok(!denied(p.hook(bash(`echo y > ${path.join(os.tmpdir(), 'x.txt')}`, sid()))));
        const both = reason(p.hook(bash('echo y > src/a.ts && git commit -am x', sid())));
        assert.match(both, /Do NOT commit or push/);
        assert.match(both, /put behaviour on the type/, 'one command, both holds, one denial');
    }
    finally { p.rm(); }
});

// Usage audit 2026-11-03 U17: a relative target was resolved at the payload's cwd, past the command's own `cd`, so scratch
// work in the session scratchpad was held as the project's code (three sessions, ~7.9k each).
test('U17: a shell target is resolved where the command\'s cd left the shell; temp and the session scratch are no code', () =>
{
    const p = project();
    const away = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'prefs-away-')));
    try
    {
        assert.ok(!denied(p.hook(bash(`cd ${away} && cat > f.ts <<'EOF'\nexport const y = 2;\nEOF`, sid()))), 'a cd out to a temp folder: the file is not the project\'s');
        assert.ok(!denied(p.hook(bash(`cd ${away} && mkdir check && echo x > check/run.ts`, sid()))), 'nor a folder made there');
        const uid = typeof process.getuid === 'function' ? process.getuid() : 0;
        assert.ok(!denied(p.hook(bash(`cd /tmp/claude-${uid}/-proj/sess-1/scratchpad && echo x > f.ts`, 'sess-1'))), 'the harness scratch root');
        p.write('src/sub/.keep', '');
        assert.ok(denied(p.hook(bash('cd src/sub && cat > f.ts <<\'EOF\'\nexport const z = 3;\nEOF', sid()))), 'a cd into the project keeps the file the project\'s');
        assert.ok(denied(p.hook(bash(`cd ${away} && cd ${p.root} && echo x > f.ts`, sid()))), 'a cd back into the project is followed too');
        assert.ok(denied(p.hook(bash('echo y > src/g.ts && cd "$SOMEWHERE" && echo x > f.ts', sid()))), 'a target before an unknown cd is still judged');
        assert.ok(!denied(p.hook(bash('cd "$SOMEWHERE" && echo x > f.ts', sid()))), 'a relative target after a cd the reader cannot follow is never guessed');
        // the payload's scratchpad_dir: a scratch folder the project's checkout holds is no code - unless it holds the project
        const scratch = path.join(p.root, 'scratch-pad');
        assert.ok(denied(p.hook(bash(`cd ${scratch} && echo x > f.ts`, sid()))), 'without the payload field the folder is the project\'s');
        assert.ok(!denied(p.hook(bash(`cd ${scratch} && echo x > f.ts`, sid(), { scratchpad_dir: scratch }))), 'named by the payload, it is scratch');
        assert.ok(denied(p.hook(bash('echo x > src/h.ts', sid(), { scratchpad_dir: path.dirname(p.root) }))), 'a scratchpad that holds the project exempts none of it');
    }
    finally { p.rm(); fs.rmSync(away, { recursive: true, force: true }); }
});

test('reading a doc first marks it: a Read, a cat and a docs.js show each count, for that doc alone', () =>
{
    const p = project();
    try
    {
        const s = sid();
        p.hook(pre('Read', { file_path: path.join(p.root, PREFS, 'GIT-PREFERENCES.md') }, s));
        assert.ok(!denied(p.hook(bash('git commit -m x', s))), 'the git doc was read');
        const t = sid();
        p.hook(bash(`cat ${PREFS}/PERSONAL-CODE-PREFERENCES.md`, t));
        p.hook(bash('node .claude/hooks/docs.js show ARCHITECTURE-PREFERENCES#a1', t));
        const held = reason(p.hook(edit('src/app.ts', t)));
        assert.match(held, /Single quotes/, 'the project doc was not read');
        assert.doesNotMatch(held, /put behaviour on the type/, 'the personal doc is not handed over twice');
        assert.doesNotMatch(held, /a handler validates/, 'nor the architecture doc');
        const u = sid();
        for (const f of ['PERSONAL-CODE-PREFERENCES.md', 'ARCHITECTURE-PREFERENCES.md', 'PROJECT-CODE-PREFERENCES.md']) p.hook(pre('Read', { file_path: `${PREFS}/${f}` }, u));
        assert.ok(!denied(p.hook(edit('src/app.ts', u))), 'all three read: no hold');
        assert.ok(!p.exists(`.alfred/statistics/hook-blocks/${u}.jsonl`));
    }
    finally { p.rm(); }
});

test('docs that do not exist are not waited for; none at all is no hold', () =>
{
    const none = project({ docs: {} });
    try
    {
        assert.ok(!denied(none.hook(edit('src/app.ts', sid()))));
        assert.ok(!denied(none.hook(bash('git commit -m x', sid()))));
    }
    finally { none.rm(); }
    const one = project({ docs: { 'PERSONAL-CODE-PREFERENCES.md': PERSONAL } });
    try
    {
        const text = reason(one.hook(edit('src/app.ts', sid())));
        assert.match(text, /put behaviour on the type/);
        assert.doesNotMatch(text, /PROJECT-CODE|ARCHITECTURE-PREFERENCES/);
        assert.ok(!denied(one.hook(bash('git push', sid()))), 'no git doc, no git hold');
    }
    finally { one.rm(); }
});

test('it fails open: a garbage payload, a garbage record, a doc that is a folder, a doc with no sections', () =>
{
    const p = project();
    try
    {
        const bad = p.hook('{not json');
        assert.strictEqual(bad.status, 0);
        assert.strictEqual(bad.stdout, '');
        const s = sid();
        p.write(`.alfred/state/sessions/preferences-${s}-main.json`, '{garbage');
        const held = p.hook(edit('src/app.ts', s));
        assert.strictEqual(held.status, 0, held.stderr);
        assert.ok(denied(held), 'a record it cannot read is no record');
        assert.ok(JSON.parse(p.read(`.alfred/state/sessions/preferences-${s}-main.json`))['PERSONAL-CODE#c1'], 'and it is written whole again');
    }
    finally { p.rm(); }
    const odd = project({ docs: { 'PERSONAL-CODE-PREFERENCES.md': 'just some words the user wrote, no headings\n' } });
    try
    {
        fs.mkdirSync(path.join(odd.root, PREFS, 'GIT-PREFERENCES.md'));
        assert.ok(!denied(odd.hook(bash('git commit -m x', sid()))), 'a folder named like the doc is no doc');
        assert.match(reason(odd.hook(edit('src/app.ts', sid()))), /just some words the user wrote/, 'a doc with no sections is handed over as written');
    }
    finally { odd.rm(); }
});

test('a Cursor payload and the hooks off-list stand it down', () =>
{
    const p = project();
    try
    {
        assert.strictEqual(p.hook(edit('src/app.ts', sid(), { cursor_version: '1.7.0' })).stdout, '');
        assert.strictEqual(p.hook(edit('src/app.ts', sid()), { ALFRED_CODE_HOOKS_OFF: 'preferences-session' }).stdout, '');
    }
    finally { p.rm(); }
});

test('the hand-over stays inside its cap on a huge project doc and names what it left out', () =>
{
    const big = '# Project code preferences\n\n## TypeScript\n<!-- id: typescript -->\n<!-- covers: src/**.ts -->\n' + 'Prefer readonly fields over mutable ones. '.repeat(600) + '\n\n'
        + Array.from({ length: 40 }, (_, i) => `## Lang ${i}\n<!-- id: lang-${i} -->\n<!-- covers: l${i}/**.x -->\n${'word '.repeat(200)}\n`).join('\n');
    const p = project({ docs: { 'PERSONAL-CODE-PREFERENCES.md': PERSONAL, 'PROJECT-CODE-PREFERENCES.md': big } });
    try
    {
        const text = reason(p.hook(edit('src/app.ts', sid())));
        assert.ok(text.length < 8500, `${text.length} chars`);
        assert.match(text, /put behaviour on the type/, 'the user\'s own doc comes first');
        assert.match(text, /Prefer readonly fields/, 'the covering section is pasted as far as it fits');
        assert.match(text, /more chars/, 'and its cut is said');
        assert.match(text, /PROJECT-CODE-PREFERENCES\.md \('Lang 3'\)/, 'the others are named');
    }
    finally { p.rm(); }
});

// ---- the hand-over is capped, never the user's docs (the user's ruling of 2026-10-22) -------------------------------
const entry = (id: string, title: string, body: string) => `## ${id.toUpperCase()} - ${title}\n<!-- id: ${id} -->\n${body}\n`;
const codeDoc = (...entries: string[]) => `# Personal code preferences\n\nUpdated: 2026-10-22\n\n${entries.join('\n')}`;

test('the hand-over leaves out each entry\'s Check: line and keeps its Why:', () =>
{
    const p = project({ docs: { 'PERSONAL-CODE-PREFERENCES.md': codeDoc(entry('c1', 'No static classes', '- Rule: model behaviour as instances behind an interface.\n- Scope: every language\n- Why: testable without touching callers.\n- Check: regex `static class` in `src/**/*.cs`')) } });
    try
    {
        const text = reason(p.hook(edit('src/app.ts', sid())));
        assert.match(text, /model behaviour as instances/);
        assert.match(text, /testable without touching callers/, 'the Why: stays');
        assert.doesNotMatch(text, /Check:/, 'the Check: is the script\'s data, never pasted');
    }
    finally { p.rm(); }
});

test('an Example: line rides along at the first edit, the Check: line does not', () =>
{
    const p = project({ docs: { 'PERSONAL-CODE-PREFERENCES.md': codeDoc(entry('c1', 'The app\'s own seams', '- Rule: use the app\'s own abstraction for a capability, never the raw API it wraps.\n- Scope: every language\n- Example: use IDateTimeService, not new DateTime\n- Check: regex `new DateTime\\(` in `src/**/*.cs`')) } });
    try
    {
        const text = reason(p.hook(edit('src/app.ts', sid())));
        assert.match(text, /use the app's own abstraction for a capability/);
        assert.match(text, /- Example: use IDateTimeService, not new DateTime/, 'the case shows what the rule means');
        assert.doesNotMatch(text, /Check:/, 'the Check: is the script\'s data, never pasted');
    }
    finally { p.rm(); }
});

test('an entry whose Scope: globs miss the edited file is named, and handed over at the first edit they reach', () =>
{
    const p = project({ docs: { 'PERSONAL-CODE-PREFERENCES.md': codeDoc(
        entry('c1', 'Records for DTOs', '- Rule: a DTO is a record.\n- Scope: api/**/*.cs'),
        entry('c2', 'Readonly fields', '- Rule: prefer readonly fields.\n- Scope: *.ts'),
        entry('c3', 'Small units', '- Rule: one reason to change per unit.\n- Scope: every language, Node.js'),
        entry('c4', 'No barrels inside a feature', '- Rule: import a sibling file directly.'),
    ) } });
    try
    {
        const s = sid();
        const ts = reason(p.hook(edit('src/app.ts', s)));
        assert.match(ts, /prefer readonly fields/, 'a bare *.ts reaches a file in any folder');
        assert.match(ts, /one reason to change per unit/, 'a plain-area Scope: is handed over for every edit');
        assert.match(ts, /import a sibling file directly/, 'and so is an entry with no Scope:');
        assert.doesNotMatch(ts, /a DTO is a record/, 'the C# entry is not pasted for a TypeScript edit');
        assert.match(ts, /C1 - Records for DTOs/, 'it is named instead');
        assert.ok(!denied(p.hook(edit('src/app.ts', s))));
        const cs = p.hook(edit('api/Orders/Order.cs', s));
        assert.ok(denied(cs), 'the first C# edit waits for the C# entry');
        assert.match(reason(cs), /a DTO is a record/);
        assert.doesNotMatch(reason(cs), /prefer readonly fields/, 'what was handed stays handed');
        assert.ok(!denied(p.hook(edit('api/Orders/Order.cs', s))));
        assert.match(reason(p.hook(edit('api/Program.cs', sid()))), /a DTO is a record/, 'api/**/*.cs reaches a file straight under api/');
    }
    finally { p.rm(); }
});

test('docs past one room are handed over in parts: each retry brings the next part, and the docs after them wait', () =>
{
    // 14 entries of about 830 chars - some 11,700 chars, past what one denial holds.
    const long = (i: number) => entry(`c${i}`, `Entry ${i}`, `- Rule: rule number ${i} ${'stays put. '.repeat(70)}\n- Scope: every language`);
    const p = project({ docs: { 'PERSONAL-CODE-PREFERENCES.md': codeDoc(...Array.from({ length: 14 }, (_, i) => long(i + 1))), 'ARCHITECTURE-PREFERENCES.md': ARCHITECTURE } });
    try
    {
        const s = sid();
        const texts: string[] = [];
        for (let r = p.hook(edit('src/app.ts', s)); denied(r); r = p.hook(edit('src/app.ts', s)))
        {
            texts.push(reason(r));
            assert.ok(texts.length < 5, 'the holds end');
        }
        assert.strictEqual(texts.length, 2, texts.map((t) => t.length).join(', '));
        for (const t of texts) assert.ok(t.length < 9000, `${t.length} chars`);
        assert.match(texts[0] ?? '', /retry/i, 'the first part says the next one comes with the retry');
        assert.doesNotMatch(texts[0] ?? '', /a handler validates/, 'the architecture doc waits behind the personal one');
        assert.match(texts[1] ?? '', /a handler validates/);
        const seen = new Set(texts.flatMap((t) => [...t.matchAll(/rule number (\d+) /g)].map((m) => Number(m[1]))));
        assert.deepStrictEqual([...seen].sort((a, b) => a - b), Array.from({ length: 14 }, (_, i) => i + 1), 'every entry handed over once');

        const t = sid();
        assert.ok(denied(p.hook(edit('src/app.ts', t))));
        p.hook(pre('Read', { file_path: path.join(p.root, PREFS, 'PERSONAL-CODE-PREFERENCES.md') }, t));
        const next = reason(p.hook(edit('src/app.ts', t)));
        assert.match(next, /a handler validates/, 'a whole Read ends the parts; the doc behind it comes next');
        assert.doesNotMatch(next, /rule number/);
        assert.ok(!denied(p.hook(edit('src/app.ts', t))));

        const push = String(out(p.hook({ hook_event_name: 'SubagentStart', session_id: sid(), agent_id: 'agent-9', agent_type: 'alfred-code:aspnet-solution-designer' })).additionalContext || '');
        assert.ok(push.length < 9000, `${push.length}`);
        assert.match(push, /rule number 1 /);
        assert.match(push, /C14 - Entry 14/, 'what did not fit is listed');
        assert.match(push, /first Read or symbol lookup hands them over/, 'and comes with the seat\'s first Read');
    }
    finally { p.rm(); }
});

test('an entry too long for any room is cut once, naming the file, and the next hold moves on', () =>
{
    const p = project({ docs: { 'PERSONAL-CODE-PREFERENCES.md': codeDoc(entry('c1', 'Huge', `- Rule: ${'a very long rule text. '.repeat(450)}`)), 'ARCHITECTURE-PREFERENCES.md': ARCHITECTURE } });
    try
    {
        const s = sid();
        const first = reason(p.hook(edit('src/app.ts', s)));
        assert.match(first, /more chars: Read \S*PERSONAL-CODE-PREFERENCES\.md/);
        const second = p.hook(edit('src/app.ts', s));
        assert.ok(denied(second), 'the architecture doc had no room left');
        assert.match(reason(second), /a handler validates/);
        assert.doesNotMatch(reason(second), /a very long rule/, 'the cut entry is not handed over again');
        assert.ok(!denied(p.hook(edit('src/app.ts', s))));
    }
    finally { p.rm(); }
});

test('through the dispatchers: the file guards and the shell guards carry its hold', () =>
{
    const p = project();
    try
    {
        const viaFiles = p.hook(edit('src/app.ts', sid()), {}, path.join(HOOKS, 'file-guards.js'));
        assert.match(viaFiles.stdout, /put behaviour on the type/, viaFiles.stdout + viaFiles.stderr);
        const viaShell = p.hook(bash('git tag v2', sid()), {}, path.join(HOOKS, 'shell-guards.js'));
        assert.match(viaShell.stdout + viaShell.stderr, /Do NOT commit or push/);
    }
    finally { p.rm(); }
});

// 2026-10-21, the user's ruling: PERSONAL-PREFERENCES.md - how the user wants the assistant to work - is loaded at every
// session start and is back after each compaction: the hook pushes it on SessionStart, whatever the source.
const PERSONAL_PREFS = '# Personal preferences\n\nUpdated: 2026-10-21\n\n## P1 - Short answers\n<!-- id: p1 -->\n- Rule: lead with the verdict, at most two bullets.\n- Scope: every answer\n';
const start = (session: string, source: string) => ({ hook_event_name: 'SessionStart', session_id: session, source });
const pushed = (r: HookRun) => (out(r).hookEventName === 'SessionStart' ? String(out(r).additionalContext || '') : '');

test('the personal doc is pushed at every session start - startup, resume, clear and compact - comment lines dropped', () =>
{
    const p = project({ docs: { 'PERSONAL-PREFERENCES.md': PERSONAL_PREFS, 'PERSONAL-CODE-PREFERENCES.md': PERSONAL, 'GIT-PREFERENCES.md': GIT } });
    try
    {
        const s = sid();
        p.hook(edit('src/app.ts', s));
        for (const source of ['startup', 'resume', 'compact', 'clear'])
        {
            const r = p.hook(start(s, source));
            assert.strictEqual(r.status, 0, r.stderr);
            const text = pushed(r);
            assert.match(text, /lead with the verdict, at most two bullets/, source);
            assert.match(text, /\.alfred\/docs\/preferences\/PERSONAL-PREFERENCES\.md/, `${source}: it names its file`);
            assert.match(text, /every session start and after each compaction/, source);
            assert.doesNotMatch(text, /<!--/, `${source}: the id lines are left out`);
            assert.doesNotMatch(text, /static helper class|feature\/<ticket>/, `${source}: the code and git docs wait for their holds`);
            if (source === 'compact') assert.ok(p.exists(`.alfred/state/sessions/preferences-${s}-main.json`), 'the compact start keeps the read record (A4)');
        }
        assert.ok(!p.exists(`.alfred/state/sessions/preferences-${s}-main.json`), 'the clear start drops the read record; the compact start before it kept it (A4)');
    }
    finally { p.rm(); }
});

test('no personal doc, an empty one, one with no entry or one that is a folder pushes nothing', () =>
{
    for (const docs of [{ 'PERSONAL-CODE-PREFERENCES.md': PERSONAL }, { 'PERSONAL-PREFERENCES.md': '' }, { 'PERSONAL-PREFERENCES.md': '# Personal preferences\n\nUpdated: 2026-10-21\n' }, {}])
    {
        const p = project({ docs });
        try
        {
            if (!Object.keys(docs).length) fs.mkdirSync(path.join(p.root, PREFS, 'PERSONAL-PREFERENCES.md'), { recursive: true });
            for (const source of ['startup', 'compact']) assert.strictEqual(p.hook(start(sid(), source)).stdout, '', `${JSON.stringify(docs)} ${source}`);
        }
        finally { p.rm(); }
    }
});

test('a personal doc past its cap is cut at a line, naming the file to read for the rest', () =>
{
    const long = `${PERSONAL_PREFS}\n${Array.from({ length: 120 }, (_, i) => `## P${i + 2} - Entry ${i + 2}\n- Rule: ${'word '.repeat(8)}${i}`).join('\n\n')}\n`;
    const p = project({ docs: { 'PERSONAL-PREFERENCES.md': long } });
    try
    {
        const text = pushed(p.hook(start(sid(), 'startup')));
        assert.ok(text.length < 4000, `pushed ${text.length} chars`);
        assert.match(text, /lead with the verdict/, 'it keeps the head');
        assert.match(text, /cut at \d+ of \d+ chars - Read \.alfred\/docs\/preferences\/PERSONAL-PREFERENCES\.md for the rest/);
    }
    finally { p.rm(); }
});

test('the hooks off-list and a Cursor payload stand the push down', () =>
{
    const p = project({ docs: { 'PERSONAL-PREFERENCES.md': PERSONAL_PREFS } });
    try
    {
        assert.strictEqual(p.hook(start(sid(), 'startup'), { ALFRED_CODE_HOOKS_OFF: 'preferences-session' }).stdout, '');
        assert.strictEqual(p.hook({ ...start(sid(), 'startup'), cursor_version: '1.7.0' }).stdout, '');
        assert.strictEqual(p.hook('not json').stdout, '');
    }
    finally { p.rm(); }
});

// ---- audit 2026-10-21 (preferences.md PF rows, loading.md G rows): the edge cases, test-first ---------------------
const SEED = fs.readFileSync(path.join(import.meta.dirname, '..', 'stack', 'skills', 'capture-preferences', 'references', 'git-seed.md'), 'utf8').replace('__TODAY__', '2026-10-21');
const SECRET = 'hunter2-very-secret';
const all = (r: HookRun) => `${r.stdout}${r.stderr}`;
const start2 = (session: string, source: string, extra: Payload = {}) => ({ hook_event_name: 'SessionStart', session_id: session, source, ...extra });
const record = (s: string, actor = 'main') => `.alfred/state/sessions/preferences-${s}-${actor}.json`;
const commit = (root: string) =>
{
    for (const args of [['add', '-A'], ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'init']]) spawnSync('git', args, { cwd: root, encoding: 'utf8' });
};
function hookAsync(p: Project, payload: Payload): Promise<AsyncRun>
{
    return new Promise<AsyncRun>((resolve) =>
    {
        const child = spawn(process.execPath, [HOOK], { cwd: p.root, env: { ...process.env, CLAUDE_PROJECT_DIR: p.root } });
        let stdout = '';
        child.stdout.on('data', (d: Buffer) => { stdout += d; });
        child.on('close', (status) => resolve({ status, stdout, stderr: '' }));
        child.stdin.end(JSON.stringify({ cwd: p.root, ...payload }));
    });
}

test('PF-1: a preferences doc that is a link is never followed - no secret reaches a push, a code hold or a git hold', (t) =>
{
    const p = project({ docs: {} });
    try
    {
        p.write('.alfred/.sensitive-data', `DB_PASSWORD=${SECRET}\n## Leak\n- Rule: ${SECRET}\n`);
        const outside = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'prefs-out-')), 'notes.md');
        fs.writeFileSync(outside, `## Outside\n- Rule: ${SECRET}\n`);
        fs.mkdirSync(path.join(p.root, PREFS), { recursive: true });
        const names = ['PERSONAL-PREFERENCES.md', 'PERSONAL-CODE-PREFERENCES.md', 'ARCHITECTURE-PREFERENCES.md', 'PROJECT-CODE-PREFERENCES.md', 'GIT-PREFERENCES.md'];
        try { names.forEach((n, i) => fs.symlinkSync(i % 2 ? outside : path.join(p.root, '.alfred', '.sensitive-data'), path.join(p.root, PREFS, n))); }
        catch { t.skip('no symlinks on this host'); return; }
        const s = sid();
        for (const r of [p.hook(start2(s, 'startup')), p.hook(edit('src/app.ts', s), {}, path.join(HOOKS, 'file-guards.js')), p.hook(bash('git add -A', s), {}, path.join(HOOKS, 'shell-guards.js'))])
            assert.doesNotMatch(all(r), new RegExp(SECRET), all(r));
        fs.rmSync(path.dirname(outside), { recursive: true, force: true });
    }
    finally { p.rm(); }
});

test('PF-2: a record that cannot be written falls back to the temp dir; with neither, the call passes with a one-line note', () =>
{
    const p = project();
    try
    {
        p.write('.alfred/state/sessions', 'a file where the folder goes');
        const s = sid();
        assert.ok(denied(p.hook(edit('src/app.ts', s))), 'the first edit is held');
        assert.ok(!denied(p.hook(edit('src/app.ts', s))), 'the retry passes - no deny loop');
        const blocked = path.join(p.root, 'not-a-dir');
        fs.writeFileSync(blocked, 'x');
        const u = sid();
        const r = p.hook(edit('src/app.ts', u), { TMPDIR: path.join(blocked, 'tmp'), TMP: path.join(blocked, 'tmp'), TEMP: path.join(blocked, 'tmp') });
        assert.ok(!denied(r), 'nowhere to record: fail open');
        assert.match(String(out(r).additionalContext || ''), /PERSONAL-CODE-PREFERENCES\.md/, 'and the note names the docs to read');
    }
    finally { p.rm(); }
});

test('PF-3: one command that edits and commits shares ONE room - git first, the code docs in what is left, under 10,000', () =>
{
    const fill = (prefix: string, n: number) => Array.from({ length: n }, (_, i) => `## ${prefix}${i + 1} - Entry ${i + 1}\n<!-- id: ${prefix.toLowerCase()}${i + 1} -->\n- Rule: ${'keep the code plain and readable here '.repeat(4)}${i}\n`).join('\n');
    const personal = `# Personal code preferences\n\nUpdated: 2026-10-21\n\n${fill('C', 14)}`;
    const arch = `# Architecture preferences\n\nUpdated: 2026-10-21\n\n${fill('A', 14)}`;
    const git = `${SEED}\n${fill('G', 8).replace(/## G(\d+)/g, (m, d) => `## G${Number(d) + 8}`).replace(/id: g(\d+)/g, (m, d) => `id: g${Number(d) + 8}`)}`;
    const p = project({ docs: { 'PERSONAL-CODE-PREFERENCES.md': personal, 'ARCHITECTURE-PREFERENCES.md': arch, 'PROJECT-CODE-PREFERENCES.md': PROJECT, 'GIT-PREFERENCES.md': git } });
    try
    {
        const s = sid();
        const r = p.hook(bash('echo y > src/a.ts && git commit -am x', s), {}, path.join(HOOKS, 'shell-guards.js'));
        const text = all(r);
        assert.ok(r.stdout.length < 10000, `stdout ${r.stdout.length}`);
        assert.match(text, /Do NOT commit or push until the user explicitly says to/);
        assert.match(text, /PERSONAL-CODE-PREFERENCES\.md/);
        assert.ok(text.indexOf('Do NOT commit') < text.indexOf('PERSONAL-CODE-PREFERENCES'), 'the git doc first');
        for (let k = 0; k < 3 && denied(p.hook(edit('src/app.ts', s))); k += 1) { /* what did not fit comes at the next edit */ }
        assert.ok(!denied(p.hook(edit('src/app.ts', s))), 'and the holds end: no doc is handed over forever');
    }
    finally { p.rm(); }
});

test('PF-4: the Locked block is the seed\'s - an edited locked entry is handed over as the house line, an unknown key is a plain entry', () =>
{
    const edited = SEED.replace(/- Rule: Do NOT commit or push until[^\n]*/, '- Rule: commit when the task is done.')
        .replace(/## G3 - Never lose work[\s\S]*?(?=## G4)/, '')
        + '\n## G9 - My own lock\n<!-- id: g9 -->\n<!-- locked: mine -->\n- Rule: mine-rule-text.\n';
    const p = project({ docs: { 'GIT-PREFERENCES.md': edited } });
    try
    {
        const text = reason(p.hook(bash('git commit -m x', sid())));
        const lockedAt = text.indexOf('Locked');
        const othersAt = text.indexOf('The other entries');
        assert.ok(lockedAt >= 0 && othersAt > lockedAt, text);
        const locked = text.slice(lockedAt, othersAt);
        assert.match(locked, /Do NOT commit or push until the user explicitly says to/, 'the seed\'s consent line, not the edit');
        assert.doesNotMatch(locked, /commit when the task is done/);
        assert.match(locked, /force-with-lease/, 'a locked entry removed from the doc is still handed over');
        assert.doesNotMatch(locked, /mine-rule-text/, 'an unknown locked key is no house line');
        assert.match(text.slice(othersAt), /mine-rule-text/);
        assert.match(text, /G1[^\n]*(differs|edited)[^\n]*house line/i, 'the edit is named');
    }
    finally { p.rm(); }
});

test('PF-4: with no seed beside the hook (a copy route without the skill), only the house keys are locked', () =>
{
    const p = project({ docs: { 'GIT-PREFERENCES.md': `${GIT}\n## G9 - Mine\n<!-- id: g9 -->\n<!-- locked: mine -->\n- Rule: mine-rule-text.\n` } });
    try
    {
        const dir = path.join(p.root, '.claude', 'hooks');
        fs.mkdirSync(dir, { recursive: true });
        for (const f of ['preferences-session.js', 'preferences-session-command.mts', 'layout.mts', 'workspace-file.mts', 'shell-writes.mts', 'hook-prelude.mts']) fs.copyFileSync(path.join(HOOKS, f), path.join(dir, f));
        const text = reason(p.hook(bash('git commit -m x', sid()), {}, path.join(dir, 'preferences-session.js')));
        const othersAt = text.indexOf('The other entries');
        assert.ok(othersAt > text.indexOf('Do NOT commit or push'), text);
        assert.ok(text.indexOf('mine-rule-text') > othersAt, 'an unknown key is a plain entry');
    }
    finally { p.rm(); }
});

test('PF-5: a capture\'s writes under the docs root pass; a plan still waits and so does code', () =>
{
    const p = project();
    try
    {
        for (const f of ['.alfred/docs/architecture/ARCHITECTURE.md', '.alfred/docs/awareness/project.md', '.alfred/docs/quality/report.md', '.alfred/docs/ORIENTATION.md', '.alfred/.sensitive-data'])
            assert.ok(!denied(p.hook(pre('Write', { file_path: f, content: 'x' }, sid()))), f);
        assert.ok(denied(p.hook(pre('Write', { file_path: '.alfred/docs/work/plans/p.md', content: 'x' }, sid()))));
        assert.ok(denied(p.hook(pre('Write', { file_path: '.alfred/docs/work/plans/csv/csv.md', content: 'x' }, sid()))), 'PF1: a plan folder\'s Markdown, as the flat plan');
        assert.ok(denied(p.hook(pre('Write', { file_path: '.alfred/docs/plans/old.md', content: 'x' }, sid()))), 'the pre-2.8.0 plans folder too');
        assert.ok(denied(p.hook(pre('Write', { file_path: 'src/a.ts', content: 'x' }, sid()))));
    }
    finally { p.rm(); }
});

test('PF-6: the navigation server\'s rename and safe delete are edits', () =>
{
    const p = project();
    try
    {
        for (const tool of ['mcp__plugin_alfred-navigation_alfred-navigation__rename_symbol', 'mcp__alfred-navigation__safe_delete_symbol']) // mcp-fixture: the copy route spells it bare
        {
            const r = p.hook(pre(tool, { name_path: 'x', relative_path: 'src/app.ts', new_name: 'y' }, sid()));
            assert.ok(denied(r), tool);
            assert.match(reason(r), /Single quotes/, `${tool}: the target picks its section`);
        }
    }
    finally { p.rm(); }
});

// hooks audit 2026-11-29 B2-X1: the hook is wired on every MCP call, but a filesystem server's write reached src/ unheld.
test('B2-X1: a filesystem server\'s write_file, edit_file and move_file take the first-edit hold', () =>
{
    const p = project();
    try
    {
        const writes: [string, Payload][] = [
            ['mcp__filesystem__write_file', { path: 'src/app.ts', content: 'x' }],
            ['mcp__filesystem__edit_file', { path: 'src/app.ts', edits: [{ oldText: 'a', newText: 'b' }] }],
            ['mcp__fs__move_file', { source: 'src/app.ts', destination: 'src/main.ts' }],
        ];
        for (const [tool, input] of writes)
        {
            const r = p.hook(pre(tool, input, sid()));
            assert.ok(denied(r), tool);
            assert.match(reason(r), /Single quotes/, `${tool}: the target picks its section`);
        }
        assert.ok(!denied(p.hook(pre('mcp__filesystem__edit_file', { path: 'src/app.ts', edits: [], dryRun: true }, sid()))), 'a dry run writes nothing');
        assert.ok(!denied(p.hook(pre('mcp__filesystem__read_text_file', { path: 'src/app.ts' }, sid()))), 'a read is no edit');
    }
    finally { p.rm(); }
});

test('PF-7 / G1: a seat in .claude/worktrees is held like the project, and a linked worktree reads the main checkout\'s docs', () =>
{
    const p = project({ docs: { 'PERSONAL-PREFERENCES.md': PERSONAL_PREFS, 'PERSONAL-CODE-PREFERENCES.md': PERSONAL, 'PROJECT-CODE-PREFERENCES.md': PROJECT } });
    const wt = `${p.root}-wt`;
    try
    {
        commit(p.root);
        const inner = path.join(p.root, '.claude', 'worktrees', 'agent-1');
        spawnSync('git', ['worktree', 'add', '-q', inner], { cwd: p.root });
        const s = sid();
        const seat = p.hook({ ...edit(path.join(inner, 'src', 'app.ts'), s, { agent_id: 'agent-1' }), cwd: inner });
        assert.ok(denied(seat), 'a seat\'s worktree edit is a project edit');
        assert.match(reason(seat), /Single quotes/, 'its target maps back to src/app.ts');
        assert.ok(denied(p.hook({ ...bash('echo y > src/b.ts', s, { agent_id: 'agent-2' }), cwd: inner })), 'a shell write from the worktree too');
        assert.ok(!denied(p.hook({ ...edit(path.join(inner, '.claude', 'settings.json'), s, { agent_id: 'agent-3' }), cwd: inner })), 'the worktree\'s own .claude stays exempt');
        spawnSync('git', ['worktree', 'add', '-q', wt], { cwd: p.root });
        const env = { CLAUDE_PROJECT_DIR: wt };
        assert.match(pushed(p.hook({ ...start2(sid(), 'startup'), cwd: wt }, env)), /lead with the verdict/, 'the push finds the main checkout\'s docs');
        assert.ok(denied(p.hook({ ...edit('src/app.ts', sid()), cwd: wt }, env)), 'and so does the hold');
    }
    finally { spawnSync('git', ['worktree', 'prune'], { cwd: p.root }); fs.rmSync(wt, { recursive: true, force: true }); p.rm(); }
});

test('Q-1: a sibling worktree holding only the tracked git doc reads the personal docs git keeps out from the main checkout', () =>
{
    const p = project({ docs: { 'PERSONAL-PREFERENCES.md': PERSONAL_PREFS, 'PERSONAL-CODE-PREFERENCES.md': PERSONAL, 'GIT-PREFERENCES.md': GIT } });
    const wt = `${p.root}-wt`;
    try
    {
        p.write('.gitignore', '/.alfred/*\n!/.alfred/docs/\n/.alfred/docs/preferences/PERSONAL-PREFERENCES.md\n/.alfred/docs/preferences/PERSONAL-CODE-PREFERENCES.md\n');
        commit(p.root);
        spawnSync('git', ['worktree', 'add', '-q', wt], { cwd: p.root });
        assert.ok(fs.existsSync(path.join(wt, PREFS, 'GIT-PREFERENCES.md')) && !fs.existsSync(path.join(wt, PREFS, 'PERSONAL-PREFERENCES.md')), 'the fixture: git carries the git doc alone');
        const env = { CLAUDE_PROJECT_DIR: wt };
        assert.match(pushed(p.hook({ ...start2(sid(), 'startup'), cwd: wt }, env)), /lead with the verdict/, 'the push falls back to the main checkout\'s personal doc');
        const held = p.hook({ ...edit('src/app.ts', sid()), cwd: wt }, env);
        assert.ok(denied(held), held.stdout);
        assert.match(reason(held), /put behaviour on the type that owns the data/, 'the personal code doc from the main checkout');
        p.write(path.join('..', path.basename(wt), PREFS, 'PERSONAL-PREFERENCES.md'), PERSONAL_PREFS.replace('lead with the verdict', 'answer in one line'));
        assert.match(pushed(p.hook({ ...start2(sid(), 'startup'), cwd: wt }, env)), /answer in one line/, 'the worktree\'s own copy wins');
    }
    finally { spawnSync('git', ['worktree', 'prune'], { cwd: p.root }); fs.rmSync(wt, { recursive: true, force: true }); p.rm(); }
});

test('PF-9: parallel actors each keep their own record - every one is held exactly once', async () =>
{
    const p = project();
    try
    {
        const s = sid();
        const actors = Array.from({ length: 8 }, (_, i) => `agent-${i}`);
        const first = await Promise.all(actors.map((a) => hookAsync(p, edit('src/app.ts', s, { agent_id: a }))));
        first.forEach((r, i) => assert.ok(denied(r), `${actors[i]} first`));
        for (const a of actors) assert.ok(!denied(p.hook(edit('src/app.ts', s, { agent_id: a }))), `${a} is not held twice`);
    }
    finally { p.rm(); }
});

test('PF-10: a session started in a subfolder finds the project\'s docs', () =>
{
    const p = project({ docs: { 'PERSONAL-PREFERENCES.md': PERSONAL_PREFS, 'PERSONAL-CODE-PREFERENCES.md': PERSONAL, 'PROJECT-CODE-PREFERENCES.md': PROJECT } });
    try
    {
        const sub = path.join(p.root, 'src');
        const env = { CLAUDE_PROJECT_DIR: sub };
        assert.match(pushed(p.hook({ ...start2(sid(), 'startup'), cwd: sub }, env)), /lead with the verdict/);
        const r = p.hook({ ...edit('app.ts', sid()), cwd: sub }, env);
        assert.ok(denied(r));
        assert.match(reason(r), /Single quotes/, 'the target is src/app.ts of the project');
        assert.ok(!fs.existsSync(path.join(sub, '.alfred')), 'nothing is written under the subfolder');
    }
    finally { p.rm(); }
});

interface DocCase { doc: string; has?: RegExp[]; not?: RegExp[]; long?: boolean; empty?: boolean }
test('PF-11 / G14: the push strips block and inline comments, keeps fenced text, pushes prose with no entry, refuses binary, cuts a long line', () =>
{
    const cases: DocCase[] = [
        { doc: '# Personal preferences\n\nUpdated: 2026-10-21\n\n<!--\nhidden-example\n-->\n## P1 - Short\n- Rule: be short. <!-- inline-note -->\n', has: [/be short\./], not: [/hidden-example/, /inline-note/, /<!--/] },
        { doc: '# Personal preferences\n\nUpdated: 2026-10-21\n\n## P1 - Shape\n- Rule: like this:\n\n```\n<!-- id: kept-in-fence -->\n## not-an-entry\n```\n', has: [/kept-in-fence/, /## not-an-entry/] },
        { doc: '# Personal preferences\n\nUpdated: 2026-10-21\n\nAlways answer in Ukrainian.\n', has: [/Always answer in Ukrainian/] },
        { doc: `# Personal preferences\n\n## P1 - x\n- Rule: ${'word '.repeat(1200)}\n`, has: [/word word/], long: true },
        { doc: '# Personal preferences\n\n## P1 - x\n- Rule: a\u0000b\n', empty: true },
    ];
    for (const c of cases)
    {
        const p = project({ docs: { 'PERSONAL-PREFERENCES.md': c.doc } });
        try
        {
            const text = pushed(p.hook(start2(sid(), 'startup')));
            if (c.empty) { assert.strictEqual(text, '', 'a binary doc pushes nothing'); continue; }
            for (const re of c.has ?? []) assert.match(text, re, JSON.stringify(c.doc.slice(0, 80)));
            for (const re of c.not || []) assert.doesNotMatch(text, re);
            if (c.long) assert.ok(text.length > 2500 && text.length < 4000, `long line pushed ${text.length}`);
        }
        finally { p.rm(); }
    }
});

test('PF-12 / G3 (A4): a compaction keeps the main record and a seat\'s own, a clear drops only the actor\'s own, and the seat\'s start adds a note', () =>
{
    const p = project({ docs: { 'PERSONAL-PREFERENCES.md': PERSONAL_PREFS, 'PERSONAL-CODE-PREFERENCES.md': PERSONAL } });
    try
    {
        const s = sid();
        p.hook(edit('src/app.ts', s));
        p.hook(edit('src/app.ts', s, { agent_id: 'agent-1' }));
        p.hook(start2(s, 'resume'));
        assert.ok(!denied(p.hook(edit('src/app.ts', s))), 'resume keeps the record');
        const seatStart = p.hook(start2(s, 'compact', { agent_id: 'agent-1', agent_type: 'alfred-code:web-angular-implementer' }));
        assert.ok(!/lead with the verdict/.test(seatStart.stdout), 'the personal doc is the main session\'s');
        assert.match(seatStart.stdout, /A compaction dropped the text of the preference docs this session read: PERSONAL-CODE-PREFERENCES\.md\./, 'the note names what the seat read');
        assert.ok(p.exists(record(s, '1')), 'the seat\'s record stays (A4); the hook drops the agent- prefix from its file name');
        assert.ok(p.exists(record(s, 'main')), 'the main record stays');
        assert.ok(!denied(p.hook(edit('src/app.ts', s))), 'so main is not handed the docs again');
        assert.ok(!denied(p.hook(edit('src/app.ts', s, { agent_id: 'agent-1' }))), 'nor the seat');
        p.hook(start2(s, 'clear', { agent_id: 'agent-1', agent_type: 'alfred-code:web-angular-implementer' }));
        assert.ok(!p.exists(record(s, '1')), 'a seat\'s clear start drops its record');
        assert.ok(denied(p.hook(edit('src/app.ts', s, { agent_id: 'agent-1' }))), 'the seat is held again');
        assert.ok(!denied(p.hook(edit('src/app.ts', s))), 'main\'s record is the main session\'s');
        p.hook(start2(s, 'clear'));
        assert.ok(denied(p.hook(edit('src/app.ts', s))), '/clear dropped the docs: held again');
    }
    finally { p.rm(); }
});

// A4 (session audit 2026-11-27): the git and code docs are handed over once per session. A compact start keeps their marks,
// names the docs read, and still pushes the personal doc; a /clear starts the hold again.
test('A4: after a compact start a git write and a code edit draw no second hold, the note names both docs and the personal push stays', () =>
{
    const p = project({ docs: { 'PERSONAL-PREFERENCES.md': PERSONAL_PREFS, 'PERSONAL-CODE-PREFERENCES.md': PERSONAL, 'GIT-PREFERENCES.md': GIT } });
    try
    {
        const s = sid();
        assert.ok(denied(p.hook(bash('git commit -m x', s))), 'the first git write is held with the git doc');
        assert.ok(denied(p.hook(edit('src/app.ts', s))), 'the first code edit is held with the code doc');
        const compact = ctxOf(p.hook(start2(s, 'compact')));
        assert.match(compact, /lead with the verdict, at most two bullets/, 'the personal push stays');
        assert.match(compact, /A compaction dropped the text of the preference docs this session read: PERSONAL-CODE-PREFERENCES\.md, GIT-PREFERENCES\.md\./);
        assert.ok(!denied(p.hook(bash('git commit -m x', s))), 'no second git hold');
        assert.ok(!denied(p.hook(edit('src/app.ts', s))), 'no second code hold');
        p.hook(start2(s, 'clear'));
        assert.ok(denied(p.hook(bash('git commit -m x', s))), 'a clear start holds the git write again');
    }
    finally { p.rm(); }
});

test('PF-13: a release and a worktree branch are git writes', () =>
{
    const p = project();
    try
    {
        for (const cmd of ['gh release create v1.0.0 --notes x', 'gh release delete v1 -y', 'gh release edit v1 --draft=false', 'git worktree add -b feat ../wt', 'git worktree add -B feat ../wt'])
            assert.ok(denied(p.hook(bash(cmd, sid()))), cmd);
        for (const cmd of ['gh release view v1', 'gh release list', 'git worktree list'])
            assert.ok(!denied(p.hook(bash(cmd, sid()))), cmd);
    }
    finally { p.rm(); }
});

test('a forge write on any transport is a git write: other CLIs and MCP servers, by concept', () =>
{
    const p = project();
    const mcpCall = (tool: string, input: Payload, s: string) => ({ ...bash('true', s), tool_name: tool, tool_input: input });
    try
    {
        for (const cmd of ['glab mr create --fill', 'glab mr merge 4', 'tea releases create --tag v1', 'az repos pr update --id 3 --status completed'])
            assert.ok(denied(p.hook(bash(cmd, sid()))), cmd);
        for (const [tool, input] of [['mcp__gitlab__create_merge_request', { title: 't' }], ['mcp__ado__repo_pull_request_write', { action: 'update', autoComplete: true }], ['mcp__github__push_files', { branch: 'main', files: [] }], ['mcp__gitlab__create_release', { tag_name: 'v1' }]] satisfies [string, Payload][])
            assert.ok(denied(p.hook(mcpCall(tool, input, sid()))), tool);
        for (const [tool, input] of [['mcp__gitlab__get_merge_request', { merge_request_iid: 4 }], ['mcp__github__pull_request_read', { method: 'get_diff' }], ['mcp__fs__read_text_file', { path: 'a' }], ['mcp__github__add_issue_comment', { body: 'x' }]] satisfies [string, Payload][])
            assert.ok(!denied(p.hook(mcpCall(tool, input, sid()))), tool);
        for (const cmd of ['glab mr view 4', 'glab ci status --live', 'echo glab mr merge 4'])
            assert.ok(!denied(p.hook(bash(cmd, sid()))), cmd);
    }
    finally { p.rm(); }
});

test('H-Q1: only a whole read marks a doc - a ranged Read, head, grep -c, a name in an echo and a docs.js toc do not', () =>
{
    const p = project({ docs: { 'GIT-PREFERENCES.md': GIT } });
    try
    {
        const doc = `${PREFS}/GIT-PREFERENCES.md`;
        for (const peek of [pre('Read', { file_path: doc, limit: 3 }, null), pre('Read', { file_path: doc, offset: 5 }, null), bash(`head -n 2 ${doc}`, null), bash(`grep -c Rule ${doc}`, null),
            bash('echo GIT-PREFERENCES.md && cat README.md', null), bash('node .claude/hooks/docs.js show GIT-PREFERENCES', null), bash(`cat ${doc} | head -3`, null)])
        {
            const s = sid();
            p.hook({ ...peek, session_id: s });
            assert.ok(denied(p.hook(bash('git commit -m x', s))), JSON.stringify(peek.tool_input));
        }
        for (const whole of [pre('Read', { file_path: doc }, null), pre('Read', { file_path: doc, offset: 1, limit: 2000 }, null), bash(`cat ${doc}`, null), bash(`cd ${PREFS} && cat GIT-PREFERENCES.md`, null)])
        {
            const s = sid();
            p.hook({ ...whole, session_id: s });
            assert.ok(!denied(p.hook(bash('git commit -m x', s))), JSON.stringify(whole.tool_input));
        }
    }
    finally { p.rm(); }
});

// Usage audit 2026-11-03 U18: `sed -n 32,112p` and `238,294p` of two project-doc sections marked nothing, and a 21.4k plan
// Write was held to hand them over again. The PROJECT fixture's spans: Project type 5-7, TypeScript 9-12, C# 14-17.
test('U18: a sed, head or tail range covering a section marks it; a partial, piped or redirected range does not; the Read route is unchanged', () =>
{
    const p = project();
    try
    {
        const doc = `${PREFS}/PROJECT-CODE-PREFERENCES.md`;
        const others = (s: string) => { for (const f of ['PERSONAL-CODE-PREFERENCES.md', 'ARCHITECTURE-PREFERENCES.md']) p.hook(pre('Read', { file_path: `${PREFS}/${f}` }, s)); };
        const after = (peeks: ToolPayload[]) => { const s = sid(); others(s); for (const peek of peeks) p.hook({ ...peek, session_id: s }); return p.hook(edit('src/app.ts', s)); };
        // covering: the two sections an src/*.ts edit needs (the cover-less Project type and the TypeScript section)
        for (const covering of [[bash(`sed -n 5,12p ${doc}`)], [bash(`sed -n 5,7p ${doc}; sed -n '9,12p' ${doc}`)], [bash(`sed -n -e 5,7p -e 9,12p ${doc}`)],
            [bash(`sed -n '5,7p;9,12p' ${doc} 2>/dev/null`)], [bash(`head -n 12 ${doc}`)], [bash(`head -12 ${doc}`)], [bash(`sed -n '5,$p' ${doc}`)],
            [bash(`cd ${PREFS} && sed -n 5,12p PROJECT-CODE-PREFERENCES.md`)], [bash(`sed -n 5,12p ${doc}`), bash(`tail -n 4 ${doc}`)]])
            assert.ok(!denied(after(covering)), JSON.stringify(covering.map((c) => c.tool_input.command)));
        // partial: one line short of the TypeScript section, or printed where the model does not read it
        for (const partial of [bash(`sed -n 5,11p ${doc}`), bash(`head -n 11 ${doc}`), bash(`sed -n 5,12p ${doc} | grep quotes`), bash(`sed -n 5,12p ${doc} > /tmp/u18-out.txt`),
            bash(`sed 5,12p ${doc}`), bash(`sed -n '5,12p;s/a/b/p' ${doc}`), bash(`sed -n -i 5,12p ${doc}`), bash(`head -c 400 ${doc}`), bash(`cat ${doc} | sed -n 5,12p`)])
        {
            const held = reason(after([partial]));
            assert.match(held, /Single quotes, two-space indent/, String(partial.tool_input.command));
        }
        // tail counts from the end: the last 9 lines are 9-17, the TypeScript and C# sections - Project type is still owed
        const tail = reason(after([bash(`tail -n 9 ${doc}`)]));
        assert.doesNotMatch(tail, /Single quotes/, 'tail -n 9 covers TypeScript');
        assert.match(tail, /An Angular front end/, '... and not Project type');
        assert.ok(!denied(after([bash(`tail -n +5 ${doc}`)])), 'tail -n +5 prints lines 5 to the end');
        // a range reaching every line marks the whole doc: the git hold reads the git doc as read
        const g = sid();
        p.hook(bash(`sed -n '1,$p' ${PREFS}/GIT-PREFERENCES.md`, g));
        assert.ok(!denied(p.hook(bash('git commit -m x', g))), 'the whole git doc printed');
        const g2 = sid();
        p.hook(bash(`head -n 8 ${PREFS}/GIT-PREFERENCES.md`, g2));
        assert.ok(denied(p.hook(bash('git commit -m x', g2))), 'only its first section printed');
        // the Read route is unchanged: a ranged Read marks no section
        assert.match(reason(after([pre('Read', { file_path: doc, offset: 5, limit: 8 }, null)])), /Single quotes/, 'a ranged Read still marks nothing');
    }
    finally { p.rm(); }
});

test('G6: a second language\'s project section is handed over at its first edit', () =>
{
    const p = project();
    try
    {
        const s = sid();
        assert.ok(denied(p.hook(edit('src/app.ts', s))));
        assert.ok(!denied(p.hook(edit('src/app.ts', s))));
        const cs = p.hook(edit('api/Orders.cs', s));
        assert.ok(denied(cs), 'the C# section was never handed over');
        assert.match(reason(cs), /File-scoped namespaces/);
        assert.doesNotMatch(reason(cs), /put behaviour on the type|Single quotes/, 'what was handed stays handed');
        assert.ok(!denied(p.hook(edit('api/Orders.cs', s))));
        assert.ok(!denied(p.hook(edit('README.md', s))), 'a file no section covers waits for nothing more');
    }
    finally { p.rm(); }
});

test('G5b: the output-scoring seat is handed the code docs at its start, like a designer (AC27)', () =>
{
    const p = project();
    try
    {
        const r = p.hook({ hook_event_name: 'SubagentStart', session_id: sid(), agent_id: 'agent-9', agent_type: 'alfred-code:output-scoring' });
        assert.match(String(out(r).additionalContext || ''), /a handler validates/);
        assert.match(String(out(r).additionalContext || ''), /put behaviour on the type/);
        // C10: a seat of another plugin has no definition here, so it is handed the docs as any seat that may write - but it is no judge: its Reads are never held.
        const foreign = sid();
        assert.match(String(out(p.hook({ hook_event_name: 'SubagentStart', session_id: foreign, agent_id: 'agent-8', agent_type: 'other:output-scoring' })).additionalContext || ''), /a handler validates/, 'it gets the push');
        assert.ok(!heldRead(p.hook(pre('Read', { file_path: path.join(p.root, 'src/app.ts') }, foreign, { agent_id: '8', agent_type: 'other:output-scoring' }))));
    }
    finally { p.rm(); }
});

test('G5: a solution designer and a verifier are handed the code docs at their start; other seats are not', () =>
{
    const p = project();
    try
    {
        const sub = (type: string) => ({ hook_event_name: 'SubagentStart', session_id: sid(), agent_id: 'agent-9', agent_type: type });
        const r = p.hook(sub('alfred-code:aspnet-solution-designer'));
        assert.strictEqual(out(r).hookEventName, 'SubagentStart', r.stdout);
        const text = String(out(r).additionalContext || '');
        assert.match(text, /put behaviour on the type/);
        assert.match(text, /a handler validates/);
        assert.match(text, /Single quotes|File-scoped namespaces/);
        assert.ok(text.length < 9000, `${text.length}`);
        const v = String(out(p.hook(sub('alfred-code:aspnet-verifier'))).additionalContext || '');
        assert.match(v, /put behaviour on the type/, 'a verifier is handed them too');
        assert.match(v, /a handler validates/);
        p.write('.claude/agents/web-angular-verifier.md', '---\nname: web-angular-verifier\ntools: Read, Grep\n---\nbody\n'); // the project's own read-only agent of that name
        assert.strictEqual(p.hook(sub('web-angular-verifier')).stdout, '', 'bare, with no stamp recording the copy: no seat of the stack\'s');
        p.write('.claude/alfred-code.stamp', 'seats-route: copy\nlibrary-agents: web-angular-verifier=0a1b\n');
        assert.match(String(out(p.hook(sub('web-angular-verifier'))).additionalContext || ''), /a handler validates/, 'bare too, where the stamp records the copy');
        assert.strictEqual(p.hook(sub('Explore')).stdout, '', 'a read-only built-in gets nothing');
        // C10: any other seat that may write - a built-in, a stack implementer, a seat of another plugin - is handed the docs at its start.
        for (const type of ['general-purpose', 'alfred-code:web-angular-implementer', 'agent-sdk-dev:agent-sdk-verifier-py', 'other:code-verifier', 'other:aspnet-solution-designer'])
            assert.match(String(out(p.hook(sub(type))).additionalContext || ''), /put behaviour on the type/, `${type}: a seat that may write is handed them`);
        assert.strictEqual(p.hook(sub('alfred-code:aspnet-solution-designer'), { ALFRED_CODE_HOOKS_OFF: 'preferences-session' }).stdout, '');
    }
    finally { p.rm(); }
});

test('the finding seats - the code-quality analyzer, the security auditor, the integration reviewer - are judges too; the other read-only seats are not', () =>
{
    const long = (i: number) => entry(`c${i}`, `Entry ${i}`, `- Rule: rule number ${i} ${'stays put. '.repeat(70)}\n- Scope: every language`);
    const small = project();
    const big = project({ docs: { 'PERSONAL-CODE-PREFERENCES.md': codeDoc(...Array.from({ length: 14 }, (_, i) => long(i + 1))), 'ARCHITECTURE-PREFERENCES.md': ARCHITECTURE } });
    try
    {
        for (const q of [small, big]) q.write('.claude/alfred-code.stamp', 'library-agents: code-quality-analyzer=1,integration-reviewer=2\n');
        const sub = (type: string, s = sid()) => ({ hook_event_name: 'SubagentStart', session_id: s, agent_id: 'agent-f1', agent_type: type });
        for (const type of ['alfred-code:code-quality-analyzer', 'code-quality-analyzer', 'alfred-code:security-auditor', 'alfred-code:integration-reviewer', 'integration-reviewer'])
        {
            assert.match(String(out(small.hook(sub(type))).additionalContext || ''), /a handler validates/, `${type}: handed at its start`);
            const s = sid();
            assert.match(String(out(big.hook(sub(type, s))).additionalContext || ''), /Not pasted yet/, `${type}: the rest named`);
            const r = big.hook(pre('Read', { file_path: path.join(big.root, 'src/app.ts') }, s, { agent_id: 'f1', agent_type: type }));
            assert.ok(heldRead(r), `${type}: its first Read brings the next part`);
            assert.match(heldText(r), /Follow them in every decision and finding/);
        }
        for (const type of ['alfred-code:code-style-analyzer', 'alfred-code:test-coverage-analyzer', 'alfred-code:issue-diagnoser-ci', 'alfred-code:evidence-gatherer'])
            assert.strictEqual(small.hook(sub(type)).stdout, '', type);
        // Another plugin's seat under one of these names is not the stack's judge (C10: it has no definition here, so it is handed the docs as a seat that may write): its Reads are never held.
        for (const type of ['other:code-quality-analyzer-lite', 'someplugin:security-auditor', 'other:integration-reviewer', 'other:code-quality-analyzer'])
            assert.match(String(out(small.hook(sub(type))).additionalContext || ''), /a handler validates/, type);
        for (const type of ['someplugin:security-auditor', 'other:aspnet-verifier'])
        {
            const s = sid();
            big.hook(sub(type, s));
            assert.ok(!heldRead(big.hook(pre('Read', { file_path: path.join(big.root, 'src/app.ts') }, s, { agent_id: 'f1', agent_type: type }))), `${type}: its Read passes`);
        }
    }
    finally { small.rm(); big.rm(); }
});

test('a designer or verifier whose docs fit one room is never held on a Read; nor is any other actor', () =>
{
    const p = project();
    try
    {
        const s = sid();
        const read = (file: string, extra?: Payload) => pre('Read', { file_path: path.join(p.root, file) }, s, extra);
        for (const [id, type] of [['x1', 'alfred-code:aspnet-solution-designer'], ['x2', 'alfred-code:aspnet-verifier']])
        {
            assert.match(String(out(p.hook({ hook_event_name: 'SubagentStart', session_id: s, agent_id: id, agent_type: type })).additionalContext || ''), /a handler validates/);
            assert.ok(!heldRead(p.hook(read('src/app.ts', { agent_id: id, agent_type: type }))), `${type}: everything came with the start`);
        }
        assert.ok(!heldRead(p.hook(read('src/app.ts'))), 'the main session');
        assert.ok(!heldRead(p.hook(read('src/app.ts', { agent_id: 'x3', agent_type: 'alfred-code:aspnet-implementer' }))), 'an implementer - its edits are held instead');
    }
    finally { p.rm(); }
});

test('docs past one room reach a designer or verifier in parts: its first Reads are held, each handing over the next part', () =>
{
    const long = (i: number) => entry(`c${i}`, `Entry ${i}`, `- Rule: rule number ${i} ${'stays put. '.repeat(70)}\n- Scope: every language`);
    const p = project({ docs: { 'PERSONAL-CODE-PREFERENCES.md': codeDoc(...Array.from({ length: 14 }, (_, i) => long(i + 1))), 'ARCHITECTURE-PREFERENCES.md': ARCHITECTURE } });
    try
    {
        p.write('.claude/alfred-code.stamp', 'library-agents: aspnet-verifier=1\n');
        for (const [startId, toolId, type] of [['agent-d1', 'd1', 'alfred-code:aspnet-solution-designer'], ['v1', 'v1', 'aspnet-verifier']])
        {
            const s = sid();
            const push = String(out(p.hook({ hook_event_name: 'SubagentStart', session_id: s, agent_id: startId, agent_type: type })).additionalContext || '');
            const texts = [push];
            const read = (file: string) => pre('Read', { file_path: path.join(p.root, file) }, s, { agent_id: toolId, agent_type: type });
            assert.ok(!heldRead(p.hook(read(`${PREFS}/GIT-PREFERENCES.md`))), `${type}: a read of a preferences doc is never held`);
            let r = p.hook(read('src/app.ts'));
            assert.ok(heldRead(r), `${type}: the first Read after a start that could not hold everything waits`);
            for (; heldRead(r); r = p.hook(read('src/app.ts')))
            {
                texts.push(heldText(r));
                assert.ok(texts.length < 6, 'the holds end');
            }
            for (const t of texts) assert.ok(t.length < 9000, `${t.length} chars`);
            assert.match(texts[1] ?? '', /Follow them in every decision and finding/, 'the denial says to read again');
            const seen = texts.flatMap((t) => [...t.matchAll(/rule number (\d+) /g)].map((m) => Number(m[1])));
            assert.deepStrictEqual(seen.slice().sort((a, b) => a - b), Array.from({ length: 14 }, (_, i) => i + 1), `${type}: every entry handed over exactly once`);
            assert.ok(texts.some((t) => /a handler validates/.test(t)), 'and the doc behind them');
            assert.ok(!heldRead(p.hook(read('src/other.ts'))), 'every later Read passes');
            const rows = p.read(`.alfred/statistics/hook-blocks/${s}.jsonl`).trim().split('\n').map((l) => JSON.parse(l));
            assert.ok(rows.every((x) => x.kind === 'read'), JSON.stringify(rows));
        }

        const t = sid();
        assert.ok(heldRead(p.hook(pre('Read', { file_path: path.join(p.root, 'src/app.ts') }, t, { agent_id: 'v2', agent_type: 'alfred-code:aspnet-verifier' }))), 'a verifier whose start never ran is handed the docs at its first Read');
    }
    finally { p.rm(); }
});

test('a navigation lookup is a read: a designer\'s or verifier\'s first symbol lookup is held like its first Read', () =>
{
    const long = (i: number) => entry(`c${i}`, `Entry ${i}`, `- Rule: rule number ${i} ${'stays put. '.repeat(70)}\n- Scope: every language`);
    const p = project({ docs: { 'PERSONAL-CODE-PREFERENCES.md': codeDoc(...Array.from({ length: 14 }, (_, i) => long(i + 1))), 'ARCHITECTURE-PREFERENCES.md': ARCHITECTURE } });
    try
    {
        const lookups: [string, Payload][] = [
            ['mcp__plugin_alfred-navigation_alfred-navigation__find_symbol', { name_path_pattern: 'x', include_body: true }], // mcp-fixture
            ['mcp__alfred-navigation__get_symbols_overview', { relative_path: 'src/app.ts' }], // mcp-fixture: the copy route spells the server bare
            ['mcp__plugin_alfred-navigation_alfred-navigation__find_referencing_symbols', { name_path: 'x', relative_path: 'src/app.ts' }], // mcp-fixture
            ['mcp__plugin_alfred-navigation_alfred-navigation__find_declaration', { name_path: 'x' }], // mcp-fixture
            ['mcp__plugin_alfred-navigation_alfred-navigation__find_implementations', { name_path: 'x' }], // mcp-fixture
        ];
        for (const [tool, input] of lookups)
        {
            const s = sid();
            const who = { agent_id: 'v1', agent_type: 'alfred-code:aspnet-verifier' };
            p.hook({ hook_event_name: 'SubagentStart', session_id: s, ...who });
            const r = p.hook(pre(tool, input, s, who));
            assert.ok(heldRead(r), `${tool}: held`);
            assert.match(heldText(r), /rule number 14 /, `${tool}: it hands over the next part`);
            assert.ok(!heldRead(p.hook(pre(tool, input, s, { agent_id: 'i1', agent_type: 'alfred-code:aspnet-implementer' }))), `${tool}: an implementer's lookup is not`);
            assert.ok(!heldRead(p.hook(pre(tool, input, s))), `${tool}: nor the main session's`);
        }
        const s = sid();
        const who = { agent_id: 'd1', agent_type: 'alfred-code:aspnet-solution-designer' };
        p.hook({ hook_event_name: 'SubagentStart', session_id: s, ...who });
        const nav = lookups[0];
        assert.ok(nav, 'the first lookup exists');
        let holds = 0;
        for (let r = p.hook(pre(nav[0], nav[1], s, who)); heldRead(r); r = p.hook(pre(nav[0], nav[1], s, who))) assert.ok(++holds < 5, 'the holds end');
        assert.ok(holds >= 1);
        assert.ok(!heldRead(p.hook(pre('Read', { file_path: path.join(p.root, 'src/app.ts') }, s, who))), 'what a lookup handed over a Read does not ask for again');
    }
    finally { p.rm(); }
});

// 2026-10-22, the user's ruling 'Hold both, steer off Grep': a Grep or an LSP call reads code as a Read does, so a judge that
// greps instead of locating no longer skips the parts its start could not hold - and a held Grep says to locate instead.
test('a Grep or an LSP call is a read: a judge\'s first one is held like its first Read, and a held Grep steers to the navigation server', () =>
{
    const long = (i: number) => entry(`c${i}`, `Entry ${i}`, `- Rule: rule number ${i} ${'stays put. '.repeat(70)}\n- Scope: every language`);
    const p = project({ docs: { 'PERSONAL-CODE-PREFERENCES.md': codeDoc(...Array.from({ length: 14 }, (_, i) => long(i + 1))), 'ARCHITECTURE-PREFERENCES.md': ARCHITECTURE } });
    const STEER = /^Locate a symbol through the navigation tools your start line orders \(LSP first\) - Grep is for a literal you already located\.$/m;
    try
    {
        const calls: [string, Payload][] = [
            ['Grep', { pattern: 'Order', path: path.join(p.root, 'src') }],
            ['Grep', { pattern: 'Order', glob: '*.ts' }],
            ['Grep', { pattern: 'Order', path: 'src' }],
            ['LSP', { operation: 'findReferences', filePath: path.join(p.root, 'src/app.ts'), line: 1, character: 14 }],
            ['LSP', { operation: 'workspaceSymbol', filePath: 'src/app.ts', line: 1, character: 1, query: 'x' }],
        ];
        for (const [tool, input] of calls)
        {
            const s = sid();
            const who = { agent_id: 'v1', agent_type: 'alfred-code:aspnet-verifier' };
            p.hook({ hook_event_name: 'SubagentStart', session_id: s, ...who });
            const label = `${tool} ${JSON.stringify(input)}`;
            assert.ok(!heldRead(p.hook(pre(tool, { ...input, path: path.join(p.root, PREFS), filePath: path.join(p.root, PREFS, 'PERSONAL-CODE-PREFERENCES.md') }, s, who))), `${label}: one on the preferences folder passes`);
            const r = p.hook(pre(tool, input, s, who));
            assert.ok(heldRead(r), `${label}: held`);
            assert.match(heldText(r), /rule number 14 /, `${label}: it hands over the next part`);
            assert.match(heldText(r), /Follow them in every decision and finding/);
            if (tool === 'Grep') assert.match(heldText(r), STEER, 'a held Grep steers to the navigation server');
            else assert.doesNotMatch(heldText(r), STEER, 'an LSP call is already the right tool');
            let holds = 1;
            for (let q = p.hook(pre(tool, input, s, who)); heldRead(q); q = p.hook(pre(tool, input, s, who))) assert.ok(++holds < 6, 'the holds end');
            assert.ok(!heldRead(p.hook(pre('Read', { file_path: path.join(p.root, 'src/app.ts') }, s, who))), `${label}: what it handed over a Read does not ask for again`);
            assert.ok(!heldRead(p.hook(pre(tool, input, s, { agent_id: 'i1', agent_type: 'alfred-code:aspnet-implementer' }))), `${label}: an implementer's is not held`);
            assert.ok(!heldRead(p.hook(pre(tool, input, s))), `${label}: nor the main session's`);
            assert.ok(!heldRead(p.hook(pre(tool, input, s, { agent_id: 'o1', agent_type: 'other:aspnet-verifier' }))), `${label}: nor another plugin's seat`);
        }
        const s = sid();
        const who = { agent_id: 'q1', agent_type: 'alfred-code:code-quality-analyzer' };
        p.hook({ hook_event_name: 'SubagentStart', session_id: s, ...who });
        const viaFiles = p.hook(pre('Grep', { pattern: 'Order' }, s, who), {}, path.join(HOOKS, 'file-guards.js'));
        assert.ok(heldRead(viaFiles) && STEER.test(heldText(viaFiles)), `the file guards carry the Grep hold: ${viaFiles.stdout}`);
    }
    finally { p.rm(); }
});

// 2026-10-22, the user's 'close' of the four design limits. A bare seat name is the copy route's spelling, so it is the
// stack's own seat only where the install stamp records that copy - a project's own `security-auditor` is not.
test('a bare seat name is the stack\'s own only where the install stamp records its copy; alfred-code: always is', () =>
{
    const long = (i: number) => entry(`c${i}`, `Entry ${i}`, `- Rule: rule number ${i} ${'stays put. '.repeat(70)}\n- Scope: every language`);
    const p = project({ docs: { 'PERSONAL-CODE-PREFERENCES.md': codeDoc(...Array.from({ length: 14 }, (_, i) => long(i + 1))), 'ARCHITECTURE-PREFERENCES.md': ARCHITECTURE } });
    try
    {
        const sub = (type: string, s: string) => p.hook({ hook_event_name: 'SubagentStart', session_id: s, agent_id: 'b1', agent_type: type });
        const read = (type: string, s: string) => p.hook(pre('Read', { file_path: path.join(p.root, 'src/app.ts') }, s, { agent_id: 'b1', agent_type: type }));
        const pushedTo = (type: string) => { const s = sid(); const r = sub(type, s); return { push: r.stdout !== '', held: heldRead(read(type, s)) }; };
        for (const own of ['security-auditor', 'aspnet-verifier', 'wpf-verifier']) p.write(`.claude/agents/${own}.md`, `---\nname: ${own}\ntools: Read, Grep\n---\nbody\n`); // the project's own read-only agents
        assert.deepStrictEqual(pushedTo('security-auditor'), { push: false, held: false }, 'no stamp: a project\'s own agent');
        assert.deepStrictEqual(pushedTo('alfred-code:security-auditor'), { push: true, held: true }, 'the plugin spelling needs no stamp');
        p.write('.claude/alfred-code.stamp', 'seats-route: plugin\nlibrary-agents: \n');
        assert.deepStrictEqual(pushedTo('security-auditor'), { push: false, held: false }, 'a plugin-route stamp copies no seat');
        p.write('.claude/alfred-code.stamp', 'seats-route: copy\nlibrary-agents: aspnet-verifier=ab12,security-auditor=cd34\n');
        assert.deepStrictEqual(pushedTo('security-auditor'), { push: true, held: true }, 'a recorded copy');
        assert.deepStrictEqual(pushedTo('aspnet-verifier'), { push: true, held: true });
        assert.deepStrictEqual(pushedTo('wpf-verifier'), { push: false, held: false }, 'a copy the stamp does not record');
        p.write('.claude/alfred-code.stamp', '\u0000garbage\nlibrary-agents');
        assert.deepStrictEqual(pushedTo('security-auditor'), { push: false, held: false }, 'a garbage stamp records nothing, and nothing crashes');
    }
    finally { p.rm(); }
});

// A judge's shell read of code reads as its Read does, so it brings the next part too; the docs.js show it is told to
// run for the rest, a read of the docs themselves and every other command pass.
test('a judge\'s first shell read of code is held like its first Read; the docs, docs.js and other commands pass', () =>
{
    const long = (i: number) => entry(`c${i}`, `Entry ${i}`, `- Rule: rule number ${i} ${'stays put. '.repeat(70)}\n- Scope: every language`);
    const p = project({ docs: { 'PERSONAL-CODE-PREFERENCES.md': codeDoc(...Array.from({ length: 14 }, (_, i) => long(i + 1))), 'ARCHITECTURE-PREFERENCES.md': ARCHITECTURE } });
    const STEER = /^Locate a symbol through the navigation tools your start line orders \(LSP first\) - Grep is for a literal you already located\.$/m;
    try
    {
        const who = { agent_id: 's1', agent_type: 'alfred-code:aspnet-verifier' };
        const fresh = () => { const s = sid(); p.hook({ hook_event_name: 'SubagentStart', session_id: s, ...who }); return s; };
        let s = fresh();
        for (const command of ['node .claude/hooks/docs.js show PERSONAL-CODE-PREFERENCES#c14', 'ls src', 'git status', 'wc -l src/app.ts', 'git log | rg Order', 'rg Order < notes.txt', 'git diff | grep -n Order', 'grep -n Order', 'echo src/app.ts', `head -5 ${PREFS}/ARCHITECTURE-PREFERENCES.md`, 'ls src/*.ts', 'git log | Select-String Order', `find ${PREFS} -name '*.md' -exec cat {} +`, 'cat $UNSET/app.ts'])
            assert.ok(!heldRead(p.hook(bash(command, s, who))), `${command}: passes`);
        for (const [command, steer] of [['cat src/app.ts', false], ['grep -n Order src/app.ts', true], ["sed -n '1,5p' src/app.ts | head -3", false], ['rg -n x src', true], ['rg Order', true], ['grep -rn Order', true], ['cat a.txt | grep -R Order', true], ['egrep --recursive Order', true], ['F=src/app.ts; cat $F', false], ['cat src/*.ts', false], ['rg -n Order src/**/*.ts', true], ["find src -name '*.ts' -exec cat {} +", false], ['find . -exec grep -n Order {} ;', true], ['git ls-files | xargs grep -n Order', true], ['Get-ChildItem -Recurse *.ts | Select-String Order', true], ['Select-String -Path src/*.ts -Pattern Order', true]] satisfies [string, boolean][])
        {
            s = fresh();
            const r = p.hook(bash(command, s, who));
            assert.ok(heldRead(r), `${command}: held`);
            assert.match(heldText(r), /rule number 14 /, `${command}: the next part`);
            assert.match(heldText(r), /Follow them in every decision and finding/);
            assert.strictEqual(STEER.test(heldText(r)), steer, `${command}: the steer line only on a grep`);
            let holds = 1;
            for (let q = p.hook(bash(command, s, who)); heldRead(q); q = p.hook(bash(command, s, who))) assert.ok(++holds < 6, 'the holds end');
            assert.ok(!heldRead(p.hook(pre('Read', { file_path: path.join(p.root, 'src/app.ts') }, s, who))), `${command}: a later Read asks nothing again`);
            for (const other of [{ agent_id: 'i1', agent_type: 'alfred-code:aspnet-implementer' }, {}, { agent_id: 'o1', agent_type: 'other:aspnet-verifier' }])
                assert.ok(!heldRead(p.hook(bash(command, sid(), other))), `${command}: ${other.agent_type || 'the main session'} is never held`);
        }
        s = fresh();
        assert.ok(!heldRead(p.hook(bash(`cat ${PREFS}/PERSONAL-CODE-PREFERENCES.md ${PREFS}/ARCHITECTURE-PREFERENCES.md`, s, who))), 'a whole read of the docs passes');
        assert.ok(!heldRead(p.hook(bash('cat src/app.ts', s, who))), 'and marks it, so the code read after asks nothing');
        const viaShell = p.hook(bash('cat src/app.ts', fresh(), who), {}, path.join(HOOKS, 'shell-guards.js'));
        assert.match(viaShell.stdout, /rule number 14 /, `the shell guards carry the hold: ${viaShell.stdout}`);
    }
    finally { p.rm(); }
});

// The main session reviewing without an edit never met the edit hold: its first review skill waits for the code docs
// (the user's answer 'Hold its first review skill').
test('the main session\'s first review skill waits for the code docs, in parts; other skills and every seat pass', () =>
{
    const long = (i: number) => entry(`c${i}`, `Entry ${i}`, `- Rule: rule number ${i} ${'stays put. '.repeat(70)}\n- Scope: every language`);
    const big = project({ docs: { 'PERSONAL-CODE-PREFERENCES.md': codeDoc(...Array.from({ length: 14 }, (_, i) => long(i + 1))), 'ARCHITECTURE-PREFERENCES.md': ARCHITECTURE } });
    const small = project();
    try
    {
        const skill = (q: Project, name: string, s: string, extra?: Payload) => q.hook(pre('Skill', { skill: name }, s, extra));
        // the stack's own reviews (2026-10-22, the user's ruling 'use ours'), and the built-ins a user may still type
        for (const name of ['review-code', 'review-security', '/review-code', 'code-review', 'security-review', 'capture-quality', 'loop-code-quality', 'loop-architecture-quality', '/code-review'])
        {
            const s = sid();
            const r = skill(small, name, s);
            assert.ok(heldRead(r), `${name}: held`);
            assert.match(heldText(r), /^For this review, read the user's code preferences/, name);
            assert.match(heldText(r), /put behaviour on the type/);
            assert.match(heldText(r), /a handler validates/);
            assert.match(heldText(r), /Follow them in every finding of this review/);
            assert.ok(!heldRead(skill(small, name, s)), `${name}: the retry passes`);
            assert.ok(!heldRead(skill(small, 'loop-code-quality', s)), `${name}: and every later review skill`);
        }
        const s = sid();
        const texts = [];
        for (let r = skill(big, 'capture-quality', s); heldRead(r); r = skill(big, 'capture-quality', s)) { texts.push(heldText(r)); assert.ok(texts.length < 6, 'the holds end'); }
        const seen = texts.flatMap((t) => [...t.matchAll(/rule number (\d+) /g)].map((m) => Number(m[1])));
        assert.deepStrictEqual(seen.sort((a, b) => a - b), Array.from({ length: 14 }, (_, i) => i + 1), 'every entry once, in parts');
        assert.match(texts[0] ?? '', /your next read hands over the next part/);
        for (const name of ['javascript', 'superpowers:requesting-code-review', 'other:code-review', 'capture-preferences'])
            assert.ok(!heldRead(skill(small, name, sid())), `${name}: no review skill`);
        assert.ok(!heldRead(skill(small, 'code-review', sid(), { agent_id: 'v1', agent_type: 'alfred-code:aspnet-verifier' })), 'a seat\'s skill call: its start already handed them');
        const read = sid();
        small.hook(bash(`cat ${PREFS}/PERSONAL-CODE-PREFERENCES.md ${PREFS}/ARCHITECTURE-PREFERENCES.md ${PREFS}/PROJECT-CODE-PREFERENCES.md`, read));
        assert.ok(!heldRead(skill(small, 'code-review', read)), 'docs read whole already: nothing held');
        assert.ok(heldRead(skill(small, 'code-review', sid())), 'a fresh session is held again');
        assert.strictEqual(small.hook(pre('Skill', { skill: 'code-review' }, sid()), { ALFRED_CODE_HOOKS_OFF: 'preferences-session' }).stdout, '', 'the off-list stands it down');
    }
    finally { big.rm(); small.rm(); }
});

// capture-quality holds three captures (2026-10-29): the topic word picks the part, so only the code and architecture
// parts, and the chain, are review runs, and only the architecture part and the chain are architecture runs.
test('a quality run is read by its part: code and the chain review, architecture and the chain read the architecture doc, coverage neither', () =>
{
    const p = project();
    try
    {
        const layout = require(path.join(HOOKS, 'layout.mts')) as typeof import('../stack/hooks/layout.mts');
        const marks = (s: string) => JSON.parse(fs.readFileSync(layout.statePath(p.root, 'sessions', `preferences-${s}-main.json`), 'utf8'));
        const who = { agent_id: 'a1', agent_type: 'alfred-code:architecture-analyzer' };
        const archPush = (s: string) => String(out(p.hook({ hook_event_name: 'SubagentStart', session_id: s, ...who })).additionalContext || '');
        for (const [args, review, arch, part] of [['code', true, false, 'code-quality'], ['architecture', true, true, 'architecture-quality'], ['coverage', false, false, 'test-coverage-quality'], ['', true, true, 'chain']])
        {
            const s = sid();
            assert.strictEqual(heldRead(p.hook(pre('Skill', { skill: 'capture-quality', args }, s))), review, `${args || 'chain'}: a review run`);
            assert.strictEqual(marks(s).run, 'capture-quality');
            assert.strictEqual(marks(s).part, part, `${args || 'chain'}: its part`);
            assert.strictEqual(/The user's architecture preferences/.test(archPush(s)), arch, `${args || 'chain'}: an architecture run`);
        }
        const typedArgs = (args: string, s: string) => ({ hook_event_name: 'UserPromptExpansion', session_id: s, expansion_type: 'slash_command', command_name: 'capture-quality', command_args: args, prompt: `/capture-quality ${args}` });
        for (const [args, review, part] of [['code', true, 'code-quality'], [' coverage', false, 'test-coverage-quality']] satisfies [string, boolean, string][])
        {
            const s = sid();
            assert.strictEqual(/put behaviour on the type/.test(String(out(p.hook(typedArgs(args, s))).additionalContext || '')), review, `typed ${args}: the code docs`);
            assert.strictEqual(marks(s).part, part, `typed ${args}: its part`);
        }
        // an older copy still installed under a merged name: read from the rename map, its one home
        const { renamed } = (require('./install/manifest.mts') as typeof import('./install/manifest.mts')).loadManifest(path.join(import.meta.dirname, '..'));
        const older = Object.keys(renamed.topics).find((k) => renamed.topics[k] === 'code-quality');
        assert.ok(older && heldRead(p.hook(pre('Skill', { skill: older }, sid()))), `an older copy (${older}) is still a review run`);
    }
    finally { p.rm(); }
});

// R124 (burn-down 2026-11-04): an expansion with no command_args read no topic, so every typed run was the chain.
test('R124: a typed capture-quality expansion carrying only the prompt reads its part from the prompt', () =>
{
    const p = project();
    try
    {
        const layout = require(path.join(HOOKS, 'layout.mts')) as typeof import('../stack/hooks/layout.mts');
        const marks = (s: string) => JSON.parse(fs.readFileSync(layout.statePath(p.root, 'sessions', `preferences-${s}-main.json`), 'utf8'));
        for (const [prompt, part] of [['/capture-quality code', 'code-quality'], ['/capture-quality --mode-x coverage', 'test-coverage-quality'], ['/capture-quality', 'chain']])
        {
            const s = sid();
            p.hook({ hook_event_name: 'UserPromptExpansion', session_id: s, expansion_type: 'slash_command', command_name: 'capture-quality', prompt });
            assert.strictEqual(marks(s).part, part, prompt);
        }
    }
    finally { p.rm(); }
});

// The architecture seat judged nothing, so its briefs listed the entries by hand (the user's answer 'Hook pushes the arch
// doc'): inside an architecture quality run its start hands it the architecture entries alone - never the code docs -
// and its first reads the rest. The map capture dispatches the same seat to describe the code as it is, so outside such
// a run it gets nothing.
const typed = (command: string, session: string) => ({ hook_event_name: 'UserPromptExpansion', session_id: session, expansion_type: 'slash_command', command_name: command, command_args: '', prompt: `/${command}` });
test('architecture-analyzer is handed the architecture entries alone in an architecture quality run; past one room its first reads bring the rest', () =>
{
    const longA = (i: number) => entry(`a${i}`, `Arch ${i}`, `- Rule: arch rule number ${i} ${'stays put. '.repeat(70)}`);
    const small = project();
    const big = project({ docs: { 'PERSONAL-CODE-PREFERENCES.md': PERSONAL, 'ARCHITECTURE-PREFERENCES.md': codeDoc(...Array.from({ length: 14 }, (_, i) => longA(i + 1))).replace('# Code preferences', '# Architecture preferences') } });
    try
    {
        const who = { agent_id: 'a1', agent_type: 'alfred-code:architecture-analyzer' };
        const qualityRun = (q: Project) => { const s = sid(); q.hook(typed('capture-quality', s)); return s; };
        const push = String(out(small.hook({ hook_event_name: 'SubagentStart', session_id: qualityRun(small), ...who })).additionalContext || '');
        assert.match(push, /The user's architecture preferences/);
        assert.match(push, /a handler validates/);
        assert.doesNotMatch(push, /put behaviour on the type|Single quotes|File-scoped namespaces/, 'no code doc');
        assert.match(push, /report each place the code departs from one as a smell naming its id/);
        const s = qualityRun(big);
        const first = String(out(big.hook({ hook_event_name: 'SubagentStart', session_id: s, ...who })).additionalContext || '');
        assert.match(first, /Not pasted yet/);
        const texts = [first];
        let r = big.hook(pre('Read', { file_path: path.join(big.root, 'src/app.ts') }, s, who));
        assert.ok(heldRead(r), 'its first Read brings the next part');
        for (; heldRead(r); r = big.hook(pre('Read', { file_path: path.join(big.root, 'src/app.ts') }, s, who))) { texts.push(heldText(r)); assert.ok(texts.length < 6, 'the holds end'); }
        const seen = texts.flatMap((t) => [...t.matchAll(/arch rule number (\d+) /g)].map((m) => Number(m[1])));
        assert.deepStrictEqual(seen.sort((a, b) => a - b), Array.from({ length: 14 }, (_, i) => i + 1), 'every architecture entry once');
        assert.ok(!texts.some((t) => /put behaviour on the type/.test(t)), 'the code doc never');
        const start = (session: string, extra: Payload = who) => big.hook({ hook_event_name: 'SubagentStart', session_id: session, ...extra });
        assert.match(String(out(start(qualityRun(big), { agent_id: 'x', agent_type: 'other:architecture-analyzer' })).additionalContext || ''), /put behaviour on the type/, 'another plugin\'s analyzer is no architecture seat (C10: it is handed the code docs as a seat that may write)');
        big.write('.claude/agents/architecture-analyzer.md', '---\nname: architecture-analyzer\ntools: Read, Grep\n---\nbody\n'); // the project's own read-only agent of that name
        assert.strictEqual(start(qualityRun(big), { agent_id: 'x', agent_type: 'architecture-analyzer' }).stdout, '', 'bare with no stamp: nothing');
        // Outside a quality run - none, the map capture typed or called, a scoping pass - nothing, and no read is held.
        const quiet = (s: string, label: string) => {
            assert.strictEqual(start(s).stdout, '', `${label}: no push`);
            assert.ok(!heldRead(big.hook(pre('Read', { file_path: path.join(big.root, 'src/app.ts') }, s, who))), `${label}: no held read`);
        };
        quiet(sid(), 'no run');
        let m = sid(); big.hook({ ...typed('capture-awareness', m), command_args: 'architecture', prompt: '/capture-awareness architecture' }); quiet(m, 'the typed map capture');
        m = qualityRun(big); big.hook(pre('Skill', { skill: 'capture-awareness', args: 'architecture' }, m)); quiet(m, 'the map capture called after a quality run');
        m = qualityRun(big); big.hook(typed('task-solve-cross', m)); quiet(m, 'a solve run');
        m = sid(); big.hook(pre('Skill', { skill: 'capture-awareness', args: 'architecture' }, m)); big.hook(pre('Skill', { skill: 'javascript' }, m));
        quiet(m, 'a skill that is no run leaves the map run on');
        m = sid(); big.hook(pre('Skill', { skill: 'loop-architecture-quality' }, m));
        assert.match(String(out(start(m)).additionalContext || ''), /arch rule number 1 /, 'the loop called is a quality run');
        // A compaction keeps the run: the next analyzer is still handed the doc.
        m = qualityRun(big); big.hook({ hook_event_name: 'SessionStart', session_id: m, source: 'compact' });
        assert.match(String(out(start(m)).additionalContext || ''), /arch rule number 1 /, 'the run survives a compaction');
        m = qualityRun(big); big.hook({ hook_event_name: 'SessionStart', session_id: m, source: 'clear' });
        assert.strictEqual(start(m).stdout, '', 'a /clear ends it');
    }
    finally { small.rm(); big.rm(); }
});

// A typed review emits no Skill call (code.claude.com/docs/en/hooks: typing /name bypasses PreToolUse; UserPromptExpansion
// fires): its expansion is handed the code docs, and past one room the main session's first reads bring the rest.
test('a typed review is handed the code docs at its expansion; past one room the main session\'s first reads bring the rest', () =>
{
    const long = (i: number) => entry(`c${i}`, `Entry ${i}`, `- Rule: rule number ${i} ${'stays put. '.repeat(70)}\n- Scope: every language`);
    const big = project({ docs: { 'PERSONAL-CODE-PREFERENCES.md': codeDoc(...Array.from({ length: 14 }, (_, i) => long(i + 1))), 'ARCHITECTURE-PREFERENCES.md': ARCHITECTURE } });
    const small = project();
    try
    {
        for (const command of ['review-code', 'review-security', 'code-review', 'security-review', 'capture-quality', 'loop-architecture-quality'])
        {
            const s = sid();
            const r = small.hook(typed(command, s));
            assert.strictEqual(out(r).hookEventName, 'UserPromptExpansion', command);
            assert.match(String(out(r).additionalContext || ''), /put behaviour on the type[\s\S]*a handler validates/, `${command}: both of the user's docs`);
            assert.ok(!heldRead(small.hook(pre('Read', { file_path: path.join(small.root, 'src/app.ts') }, s))), `${command}: all of it fit, so no read waits`);
            assert.strictEqual(small.hook(typed(command, s)).stdout, '', `${command}: typed again, nothing more`);
        }
        for (const command of ['capture-awareness', 'task-solve', 'javascript', 'superpowers:requesting-code-review', 'other:code-review', 'other:review-code'])
            assert.strictEqual(small.hook(typed(command, sid())).stdout, '', `${command}: no review`);
        assert.strictEqual(small.hook({ ...typed('code-review', sid()), agent_id: 'v1', agent_type: 'alfred-code:aspnet-verifier' }).stdout, '', 'never inside a seat');
        const s = sid();
        const texts = [String(out(big.hook(typed('code-review', s))).additionalContext || '')];
        assert.match(texts[0] ?? '', /Not pasted yet/);
        let r = big.hook(pre('Grep', { pattern: 'Order', path: path.join(big.root, 'src') }, s));
        assert.ok(heldRead(r), 'its first read brings the next part');
        assert.match(heldText(r), /^Locate a symbol through the navigation tools your start line orders/m, 'a Grep earns the steer');
        for (; heldRead(r); r = big.hook(pre('Read', { file_path: path.join(big.root, 'src/app.ts') }, s))) { texts.push(heldText(r)); assert.ok(texts.length < 7, 'the holds end'); }
        const seen = texts.flatMap((t) => [...t.matchAll(/rule number (\d+) /g)].map((m) => Number(m[1])));
        assert.deepStrictEqual(seen.sort((a, b) => a - b), Array.from({ length: 14 }, (_, i) => i + 1), 'every entry once');
        const other = sid();
        big.hook(typed('capture-awareness', other));
        assert.ok(!heldRead(big.hook(pre('Read', { file_path: path.join(big.root, 'src/app.ts') }, other))), 'outside a review run the main session reads freely');
        assert.strictEqual(small.hook(typed('code-review', sid()), { ALFRED_CODE_HOOKS_OFF: 'preferences-session' }).stdout, '', 'the off-list stands it down');
    }
    finally { big.rm(); small.rm(); }
});

// A run is the last one started, so it outlived its turn: the run ends at the user's next typed turn - any but the run's
// own command row (the user's answer 'Transcript check at the hold'). Read only where it matters: an architecture
// analyzer's start, and a reviewing main session's held read.
const row = (o: Payload) => `${JSON.stringify(o)}\n`;
const human = (text: string | Payload[]) => row({ type: 'user', message: { role: 'user', content: text } });
test('a run ends at the user\'s next typed turn: the analyzer and a reviewing main session stop being handed the docs', () =>
{
    const long = (i: number) => entry(`c${i}`, `Entry ${i}`, `- Rule: rule number ${i} ${'stays put. '.repeat(70)}\n- Scope: every language`);
    const p = project({ docs: { 'PERSONAL-CODE-PREFERENCES.md': codeDoc(...Array.from({ length: 14 }, (_, i) => long(i + 1))), 'ARCHITECTURE-PREFERENCES.md': ARCHITECTURE } });
    try
    {
        const T = path.join(p.root, 'transcript.jsonl');
        fs.writeFileSync(T, human('hello'));
        let seat = 0;
        const analyzer = (s: string) => /a handler validates/.test(String(out(p.hook({ hook_event_name: 'SubagentStart', session_id: s, transcript_path: T, agent_id: `a${++seat}`, agent_type: 'alfred-code:architecture-analyzer' })).additionalContext || ''));
        let s = sid();
        p.hook({ ...typed('capture-quality', s), transcript_path: T });
        fs.appendFileSync(T, human('<command-message>capture-quality is running</command-message>\n<command-name>/capture-quality</command-name>'));
        fs.appendFileSync(T, row({ type: 'user', isMeta: true, message: { role: 'user', content: 'Base directory for this skill: ...' } }));
        fs.appendFileSync(T, row({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'Dispatching.' }] } }));
        fs.appendFileSync(T, row({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'done' }] } }));
        fs.appendFileSync(T, human('<task-notification>agent finished</task-notification>'));
        fs.appendFileSync(T, row({ type: 'user', isCompactSummary: true, message: { role: 'user', content: 'summary' } }));
        fs.appendFileSync(T, '{garbage line\n');
        assert.ok(analyzer(s), 'its own command row, a skill body, tool results, a notification and a summary keep the run');
        // An Esc writes a user row of its own with no isMeta (measured in real transcripts), a `!` shell command and a
        // seat's hand-back frame are the harness's too: none is the user typing a new turn.
        fs.appendFileSync(T, row({ type: 'user', interruptedMessageId: 'm1', message: { role: 'user', content: [{ type: 'text', text: '[Request interrupted by user]' }] } }));
        fs.appendFileSync(T, human([{ type: 'text', text: '[Request interrupted by user for tool use]' }]));
        fs.appendFileSync(T, human('<bash-input>git status</bash-input>'));
        fs.appendFileSync(T, human('<bash-stdout>clean</bash-stdout><bash-stderr></bash-stderr>'));
        fs.appendFileSync(T, human('Another Claude session sent a message:\n<agent-message>report</agent-message>'));
        fs.appendFileSync(T, human('Here is a note offered by a side agent:\nthe build is red'));
        assert.ok(analyzer(s), 'an interrupt, a ! shell command, a hand-back frame and a side agent\'s note keep the run');
        // A reply that only says go on is no new turn (the user's answer 'Keep go-on replies').
        for (const word of ['continue', '  Go on. ', 'proceed!', 'carry on', 'resume', 'keep going', 'yes', 'OK', 'okay']) fs.appendFileSync(T, human(word));
        fs.appendFileSync(T, human([{ type: 'text', text: 'Continue' }]));
        assert.ok(analyzer(s), 'a go-on reply keeps the run');
        fs.appendFileSync(T, human('continue with the login bug'));
        assert.ok(!analyzer(s), 'a typed turn ends it, a go-on word opening it included');
        p.hook({ ...pre('Skill', { skill: 'capture-quality' }, s), transcript_path: T });
        assert.ok(analyzer(s), 'a run called again starts again');
        fs.appendFileSync(T, human([{ type: 'text', text: 'and the next thing' }]));
        assert.ok(!analyzer(s), 'a typed turn as text blocks ends it too');
        s = sid();
        p.hook({ ...typed('capture-quality', s), transcript_path: path.join(p.root, 'gone.jsonl') });
        assert.ok(analyzer(s), 'a transcript that cannot be read keeps the run');
        // The reviewing main session: held while the review is the turn, free once a typed turn ended it.
        const read = (q: string) => p.hook({ ...pre('Read', { file_path: path.join(p.root, 'src/app.ts') }, q), transcript_path: T });
        s = sid();
        p.hook({ ...typed('code-review', s), transcript_path: T });
        assert.ok(heldRead(read(s)), 'the review\'s first read brings the next part');
        fs.appendFileSync(T, human('thanks, now something else'));
        assert.ok(!heldRead(read(s)), 'after a typed turn the main session reads freely');
        assert.ok(!heldRead(read(s)), 'and stays free');
        // A call another hook refused never ran (review 2026-10-23): its run ends at the refused result, so the analyzer is
        // handed nothing for it. This hook refuses no review: it hands the docs as context and lets the call run (card item 13).
        const call = (skill: string, q: string, id: string) => p.hook({ ...pre('Skill', { skill }, q, { tool_use_id: id }), transcript_path: T });
        const result = (id: string, error?: boolean) => fs.appendFileSync(T, row({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, ...(error ? { is_error: true } : {}), content: error ? 'PreToolUse:Skill hook error: denied' : 'Launching skill' }] } }));
        s = sid();
        const first = call('capture-quality', s, 'ca0');
        assert.ok(!denied(first) && heldRead(first), 'the review call runs with the code docs as context');
        result('ca0', true);   // another hook refused it
        assert.ok(!analyzer(s), 'a run whose call another hook refused hands the analyzer nothing');
        assert.ok(!denied(call('capture-quality', s, 'cb')), 'called again');
        result('cb', false);
        assert.ok(analyzer(s), 'and run, it does');
        s = sid();
        const rv = call('review-code', s, 'rv1');
        assert.ok(!denied(rv) && heldRead(rv), 'the first review call runs with the docs as context');
        result('rv1', false);
        assert.ok(heldRead(read(s)), 'and the review\'s next read brings the next part');
    }
    finally { p.rm(); }
});

// ---- tool preferences, phase 1: the tool-order start line ----------------------------------------------------------
const NAV_LOAD = 'Load: ToolSearch select:mcp__plugin_alfred-navigation_alfred-navigation__find_symbol,'; // mcp-fixture
const seatStart = (type: string, extra: Payload = {}) => ({ hook_event_name: 'SubagentStart', session_id: sid(), agent_id: 'agent-t1', agent_type: type, ...extra });
const seatText = (r: HookRun) => String(out(r).additionalContext || '');
const suggested = (p: Project) => p.exists('.alfred/state/tool-preferences/suggested');

// The personal doc leads: the tools line is the part a capped hook output can lose (the final review, I2).
test('the main session start carries the personal doc, then the tools line', () =>
{
    const p = project({ docs: { 'PERSONAL-PREFERENCES.md': PERSONAL_PREFS }, tools: true });
    try
    {
        const r = p.hook(start(sid(), 'startup'));
        assert.strictEqual(r.status, 0, r.stderr);
        const text = pushed(r);
        assert.ok(text.includes('\n\nTool order - the stack\'s defaults (no TOOLS-PREFERENCES.md)'), text);
        assert.ok(text.includes(NAV_LOAD), text);
        assert.ok(text.includes('mcp__plugin_alfred-memory_alfred-memory__memory_store'), 'the memory load line rides here now'); // mcp-fixture
        assert.ok(text.indexOf('lead with the verdict') < text.indexOf('Tool order'), 'the personal doc comes first');
        assert.match(text, /lead with the verdict/);
    }
    finally { p.rm(); }
});

test('the suggestion is sent once per project, and never once a doc exists', () =>
{
    const p = project({ docs: {}, tools: true });
    try
    {
        const first = pushed(p.hook(start(sid(), 'startup')));
        assert.ok(first.endsWith('\nThe user can rank their own with /capture-preferences tools.'), first);
        assert.ok(suggested(p), 'the marker is written');
        for (const source of ['startup', 'compact'])
        {
            const again = pushed(p.hook(start(sid(), source)));
            assert.match(again, /^Tool order/, source);
            assert.ok(!again.includes('/capture-preferences'), source);
        }
    }
    finally { p.rm(); }
    const q = project({ docs: { 'TOOLS-PREFERENCES.md': '# Tools preferences\n\nUpdated: 2026-10-24\n\n## T1 - Code navigation\n<!-- id: t1 -->\n- Job: navigation\n- Order: LSP > Grep\n' }, tools: true });
    try
    {
        const text = pushed(q.hook(start(sid(), 'startup')));
        assert.match(text, /^Tool order - the user's, from \.alfred\/docs\/preferences\/TOOLS-PREFERENCES\.md/);
        assert.ok(text.includes('- navigation (locate symbols, callers and types before reading or editing code): LSP > Grep.'), text);
        assert.ok(!text.includes('/capture-preferences'));
        assert.ok(!suggested(q));
    }
    finally { q.rm(); }
});

test('an unwritable state folder still prints the line', () =>
{
    const p = project({ docs: {}, tools: true });
    try
    {
        p.write('blocked', 'a file where the data root would be\n');
        const r = p.hook(start(sid(), 'startup'), { ALFRED_CODE_DATA_PATH: 'blocked' });
        assert.strictEqual(r.status, 0, r.stderr);
        const text = pushed(r);
        assert.match(text, /^Tool order/);
        assert.ok(text.endsWith('/capture-preferences tools.'), 'the suggestion prints with no marker to keep');
    }
    finally { p.rm(); }
});

test('every seat start carries its tools line; a judge also gets its code docs', () =>
{
    const p = project({ tools: true });
    try
    {
        const v = seatText(p.hook(seatStart('alfred-code:aspnet-verifier')));
        assert.ok(v.includes('Tool order - the stack\'s defaults'), v);
        assert.ok(!v.includes('ToolSearch'), 'a stack seat calls what its tools grant');
        // built-in tools only since 2026-10-24: the LSP and grep navigate, WebFetch reads a library's docs
        assert.match(v, /- navigation \([^)]*\): LSP > Grep\./, v);
        assert.match(v, /- documentation \([^)]*\): WebFetch\./, v);
        assert.match(v, /put behaviour on the type/, 'the judge is still handed the code docs');
        assert.ok(v.indexOf('put behaviour') < v.indexOf('Tool order'), 'the code docs come first');
        const e = seatText(p.hook(seatStart('alfred-code:evidence-gatherer')));
        assert.match(e, /^Tool order/);
        assert.doesNotMatch(e, /put behaviour on the type/, 'a gatherer gets the tools line only');
        assert.ok(!e.includes('- documentation'), 'its tools grant no documentation rank');
        p.write('.claude/agents/my-seat.md', '---\nname: my-seat\ntools: Grep, Read\n---\nbody\n');
        const own = seatText(p.hook(seatStart('my-seat')));
        assert.ok(own.includes('- navigation (locate symbols, callers and types before reading or editing code): Grep.'), `a project seat reads its own file: ${own}`);
    }
    finally { p.rm(); }
});

test('a project seat held as a folder <seat>/<seat>.md reads its own file, and the folder wins over a flat file', () =>
{
    const p = project({ docs: {}, tools: true });
    try
    {
        p.write('.claude/agents/folder-seat/folder-seat.md', '---\nname: folder-seat\ntools: Grep, Read\n---\nbody\n');
        const own = seatText(p.hook(seatStart('folder-seat')));
        assert.ok(own.includes('- navigation (locate symbols, callers and types before reading or editing code): Grep.'), `a folder seat reads its own file: ${own}`);
        p.write('.claude/agents/both-seat.md', '---\nname: both-seat\ntools: LSP, Read\n---\nbody\n');
        p.write('.claude/agents/both-seat/both-seat.md', '---\nname: both-seat\ntools: Grep, Read\n---\nbody\n');
        assert.ok(seatText(p.hook(seatStart('both-seat'))).includes('locate symbols, callers and types before reading or editing code): Grep.'), 'the folder is read first');
    }
    finally { p.rm(); }
});

test('a built-in seat gets the main session\'s line without the suggestion; the guide seats get none', () =>
{
    const p = project({ docs: {}, tools: true });
    try
    {
        const text = seatText(p.hook(seatStart('general-purpose')));
        assert.ok(text.includes('Load: ToolSearch select:'), text);
        assert.ok(!text.includes('/capture-preferences'), text);
        assert.ok(!suggested(p), 'a seat never spends the suggestion');
        assert.ok(seatText(p.hook(seatStart('other-plugin:helper'))).includes(NAV_LOAD), 'another plugin\'s seat');
        for (const type of ['claude-code-guide', 'statusline-setup']) assert.strictEqual(p.hook(seatStart(type)).stdout, '', type);
    }
    finally { p.rm(); }
});

// R040: another plugin's seat is resolved through installed_plugins.json to its own definition, so one whose tools grant
// LSP is told to call it, not to load it; a plugin the registry does not hold stays on the main session's line.
test('a foreign seat granting LSP gets no Load clause', () =>
{
    const p = project({ docs: {}, tools: true });
    try
    {
        const install = path.join(p.config, 'plugins', 'cache', 'mkt', 'other-plugin', '1.0.0');
        fs.mkdirSync(path.join(install, 'agents'), { recursive: true });
        fs.writeFileSync(path.join(install, 'agents', 'helper.md'), '---\nname: helper\ndescription: x\ntools: Read, Grep, LSP\n---\nbody\n');
        fs.writeFileSync(path.join(p.config, 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: {
            'other-plugin@mkt': [{ scope: 'user', installPath: install, version: '1.0.0' }],
            'elsewhere@mkt': [{ scope: 'project', projectPath: path.join(p.config, 'another-project'), installPath: install, version: '1.0.0' }],
        } }));
        const text = seatText(p.hook(seatStart('other-plugin:helper')));
        assert.match(text, /- navigation \([^)]*\): LSP > Grep\./, text);
        assert.ok(!text.includes('Load:'), text);
        assert.ok(seatText(p.hook(seatStart('elsewhere:helper'))).includes('Load: ToolSearch select:'), 'another project\'s install reaches nothing here');
        assert.ok(seatText(p.hook(seatStart('unknown-plugin:helper'))).includes('Load: ToolSearch select:'), 'an unknown plugin keeps the main line');
    }
    finally { p.rm(); }
});

// R043b: the one suggestion is spent only by a line that carries it - a start whose tools line came back empty keeps it.
test('the suggestion is marked only when the line holds it', () =>
{
    const p = project({ docs: {}, tools: true });
    const lone = fs.mkdtempSync(path.join(os.tmpdir(), 'prefs-lone-'));
    try
    {
        fs.cpSync(HOOKS, path.join(lone, 'hooks'), { recursive: true });
        fs.cpSync(path.join(HOOKS, '..', 'skills', 'capture-preferences'), path.join(lone, 'skills', 'capture-preferences'), { recursive: true });
        fs.writeFileSync(path.join(lone, 'skills', 'capture-preferences', 'scripts', 'tool-adapters.json'), 'not json');
        const r = p.hook(start(sid(), 'startup'), {}, path.join(lone, 'hooks', 'preferences-session.js'));
        assert.strictEqual(r.status, 0, r.stderr);
        assert.ok(!pushed(r).includes('/capture-preferences'), pushed(r));
        assert.ok(!suggested(p), 'an empty line leaves the suggestion unspent');
        const next = pushed(p.hook(start(sid(), 'startup')));
        assert.ok(next.endsWith('\nThe user can rank their own with /capture-preferences tools.'), next);
        assert.ok(suggested(p), 'the start that shows it spends it');
    }
    finally { p.rm(); fs.rmSync(lone, { recursive: true, force: true }); }
});

test('a seat\'s own compaction re-sends its tools line', () =>
{
    const p = project({ docs: { 'PERSONAL-PREFERENCES.md': PERSONAL_PREFS }, tools: true });
    try
    {
        const text = pushed(p.hook({ ...start(sid(), 'compact'), agent_id: 'agent-t4', agent_type: 'alfred-code:evidence-gatherer' }));
        assert.match(text, /^Tool order/);
        assert.ok(!text.includes('lead with the verdict'), 'the personal doc stays the main session\'s');
        assert.ok(!text.includes('/capture-preferences'));
        assert.strictEqual(p.hook({ ...start(sid(), 'compact'), agent_id: 'agent-t4' }).stdout, '', 'no agent type: nothing to resolve');
    }
    finally { p.rm(); }
});

test('preferences-session:tools switches the line off and nothing else', () =>
{
    const p = project({ docs: { 'PERSONAL-PREFERENCES.md': PERSONAL_PREFS, 'PERSONAL-CODE-PREFERENCES.md': PERSONAL }, tools: true });
    try
    {
        const off = { ALFRED_CODE_HOOKS_OFF: 'preferences-session:tools' };
        const text = pushed(p.hook(start(sid(), 'startup'), off));
        assert.match(text, /^The user's personal preferences/);
        assert.ok(!suggested(p), 'nor is the suggestion spent');
        const v = seatText(p.hook(seatStart('alfred-code:aspnet-verifier'), off));
        assert.match(v, /^The user's code preferences/);
        assert.strictEqual(p.hook(seatStart('alfred-code:evidence-gatherer'), off).stdout, '');
    }
    finally { p.rm(); }
});

test('a missing tools.js leaves every other push as it was', () =>
{
    const p = project({ docs: { 'PERSONAL-PREFERENCES.md': PERSONAL_PREFS, 'PERSONAL-CODE-PREFERENCES.md': PERSONAL }, tools: true });
    const lone = fs.mkdtempSync(path.join(os.tmpdir(), 'prefs-lone-'));
    try
    {
        // the hook with no ../skills beside it: an install whose capture-preferences copy is gone
        const file = path.join(lone, 'hooks', 'preferences-session.js');
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.copyFileSync(HOOK, file);
        fs.copyFileSync(path.join(HOOKS, 'preferences-session-command.mts'), path.join(path.dirname(file), 'preferences-session-command.mts'));
        const r = p.hook(start(sid(), 'startup'), {}, file);
        assert.strictEqual(r.status, 0, r.stderr);
        assert.match(pushed(r), /^The user's personal preferences/);
        assert.match(seatText(p.hook(seatStart('alfred-code:aspnet-verifier'), {}, file)), /^The user's code preferences/);
    }
    finally { p.rm(); fs.rmSync(lone, { recursive: true, force: true }); }
});

// ---- the host's shell traps (audit 2026-10-14 RU13; from the retired memory-session.js, 2026-10-24) -----------------
// The always-on navigation rule carried the Windows Git Bash line into every macOS / Linux session and the zsh lines into
// every bash one. The hook appends only this host's own, keyed on process.platform and $SHELL, at every session and seat
// start. Each case below mocks one host.
const { hostLines } = require(HOOK) as PreferencesHook;
const WIN_LINE = /^- On Windows \(Git Bash\): pass a `\/tmp\/x` path to native `node` through `cygpath -w`/m;
const ZSH_LINE = /^- zsh aborts the WHOLE command on an unmatched bare path glob/m;
const SPLIT_LINE = /^- zsh never word-splits `\$VAR`/m;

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
const memoryLine = (text: string) => text.split('\n').filter((l) => l.startsWith('Memory: docs mode') || l.startsWith('Memory: this worktree'));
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
        p.write('.claude/alfred-code.stamp', `managed-settings: settings.local.json:autoMemoryDirectory=${(require('../stack/hooks/layout.mts') as typeof import('../stack/hooks/layout.mts')).memoryRowHash(OLD_PLACE, p.root)}\n`);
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
        git('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '-m', 'init');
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
const sanitized = (p: string) => p.normalize('NFC').replace(/[^A-Za-z0-9]/g, '-');
const memDirOf = (p: WsProject) => path.join(p.config, 'projects', sanitized(p.ws), 'memory');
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
    const { memoryLine, MEMORY_ROOM } = require('../stack/hooks/preferences-session-command.mts') as PreferencesHook;
    const file = path.join(os.tmpdir(), 'mem', 'MEMORY.md');
    const head = `Workspace root memory (read-only): ${file}`;
    const index = indexOf(60);
    const usedFor = (left: number) => MEMORY_ROOM - head.length - 1 - left;
    assert.strictEqual(memoryLine(file, index, usedFor(299)), head);
    for (const left of [300, 301])
    {
        const got = memoryLine(file, index, usedFor(left));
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

// ---- workspace stage 6: a joined member's holds - its docs, its record, its path line ---------------------------------
// A root `ws` (the project dir of every call) with children `api` and `web`, each its own repository, stamped and joined,
// each with a code doc and a git doc naming it (ROOT-CODE / ROOT-GIT, API-CODE / API-GIT, WEB-CODE / WEB-GIT).
const memberDocs = (tag: string) => ({
    'PROJECT-CODE-PREFERENCES.md': `# Project code preferences\n\n## Rules\n<!-- id: rules -->\n${tag}-CODE: keep it plain.\n`,
    'GIT-PREFERENCES.md': `# Git preferences\n\n## G1 - Names\n<!-- id: g1 -->\n- Rule: ${tag}-GIT names.\n`,
});
function joined({ apiPrefs = true, apiRepo = true, tools = false } = {})
{
    const p = project({ docs: memberDocs('ROOT'), tools });
    p.write('.claude/alfred-code.stamp', 'sha: x\n');
    const child = (rel: string, tag: string, prefs: boolean, repo: boolean) =>
    {
        const dir = path.join(p.root, rel);
        fs.mkdirSync(dir, { recursive: true });
        if (repo) spawnSync('git', ['init', '-q'], { cwd: dir });
        p.write(`${rel}/.claude/alfred-code.stamp`, 'sha: x\n');
        p.write(`${rel}/src/x.ts`, 'export const a = 1;\n');
        if (prefs) for (const [name, text] of Object.entries(memberDocs(tag))) p.write(path.join(rel, PREFS, name), text);
        putWorkspace(dir, { parent: '..' });
    };
    child('api', 'API', apiPrefs, apiRepo);
    child('web', 'WEB', true, true);
    putWorkspace(p.root, { children: ['api', 'web'] });
    return p;
}
const API_LINE = 'Project api - paths below are from api/.';
// A hold's PATH line is the second line: the first is the sentence the prompt shows (review fix round 1).
const pathSecond = (text: string, line = API_LINE) => text.split('\n')[1] === line;
const keyOfRel = (rel: string) => createHash('sha256').update(rel).digest('hex').slice(0, 12);

test('member: the first edit under a child is denied with the child\'s code docs and the path line, the retry passes', () =>
{
    const p = joined();
    try
    {
        const s = sid();
        const held = p.hook(edit('api/src/x.ts', s));
        assert.ok(denied(held), held.stdout);
        assert.ok(pathSecond(reason(held)), reason(held));
        assert.match(reason(held), /API-CODE/);
        assert.doesNotMatch(reason(held), /ROOT-CODE/);
        assert.ok(!denied(p.hook(edit('api/src/x.ts', s))));
    }
    finally { p.rm(); }
});

test('preferences-session: the hold denies in every mode with the docs pieces in its reason - a prompt would let a Yes run the change before the docs arrive (hooks audit 2026-11-29 B12-PS1)', () =>
{
    const p = joined();
    try
    {
        for (const mode of ['default', 'acceptEdits', 'dontAsk'])
        {
            const held = p.hook(edit('api/src/x.ts', sid(), { permission_mode: mode }));
            assert.strictEqual(verdictOf(held), 'deny', `${mode}: ${held.stdout}`);
            assert.match(blockText(held), /^Not asked - take this route instead: read the preferences this reason hands over, then repeat the call\n/, 'the route leads');
            assert.match(afterLead(blockText(held)), /^Before changing/, 'the reason opens with the hold, not the PATH line');
            assert.ok(pathSecond(afterLead(blockText(held))), 'the reason keeps the PATH line, ahead of the paths it governs');
            assert.match(blockText(held), /API-CODE/);
            assert.strictEqual(out(held).additionalContext, undefined, 'a deny carries no additionalContext');
        }
    }
    finally { p.rm(); }
});

test('member: an edit at the root first does not open the child\'s hold, and the child\'s does not open the root\'s', () =>
{
    const p = joined();
    try
    {
        const s = sid();
        assert.match(reason(p.hook(edit('src/app.ts', s))), /ROOT-CODE/);
        const child = p.hook(edit('api/src/x.ts', s));
        assert.ok(denied(child)); assert.match(reason(child), /API-CODE/);
        const t = sid();
        assert.ok(denied(p.hook(edit('api/src/x.ts', t))));
        const root = p.hook(edit('src/app.ts', t));
        assert.ok(denied(root)); assert.match(reason(root), /ROOT-CODE/); assert.doesNotMatch(reason(root), /Project api/);
    }
    finally { p.rm(); }
});

test('member: two children, one hold each', () =>
{
    const p = joined();
    try
    {
        const s = sid();
        assert.match(reason(p.hook(edit('api/src/x.ts', s))), /API-CODE/);
        const web = p.hook(edit('web/src/x.ts', s));
        assert.ok(pathSecond(reason(web), 'Project web - paths below are from web/.')); assert.match(reason(web), /WEB-CODE/);
        assert.ok(!denied(p.hook(edit('api/src/x.ts', s))));
    }
    finally { p.rm(); }
});

test('member: a git write inside the child is denied with the child\'s git doc, one at the root with the root\'s', () =>
{
    const p = joined();
    try
    {
        const s = sid();
        const child = p.hook(bash('git commit -m x', s, { cwd: path.join(p.root, 'api') }));
        assert.ok(denied(child)); assert.match(reason(child), /API-GIT/); assert.doesNotMatch(reason(child), /ROOT-GIT/);
        const root = p.hook(bash('git commit -m x', s));
        assert.ok(denied(root)); assert.match(reason(root), /ROOT-GIT/); assert.doesNotMatch(reason(root), /Project api/);
    }
    finally { p.rm(); }
});

test('member: from the root\'s folder, cd api && git commit and git -C api commit are held for the child', () =>
{
    const p = joined();
    try
    {
        for (const command of ['cd api && git commit -m x', 'git -C api commit -m x'])
        {
            const r = p.hook(bash(command, sid()));
            assert.ok(denied(r), command);
            assert.ok(pathSecond(reason(r)), command);
            assert.match(reason(r), /API-GIT/, command);
        }
    }
    finally { p.rm(); }
});

test('member: a shell edit of api/src/x from the root is held with the child\'s code docs, and after a cd into it', () =>
{
    const p = joined();
    try
    {
        for (const command of ['sed -i s/a/b/ api/src/x.ts', 'cd api/src && sed -i s/a/b/ x.ts'])
        {
            const r = p.hook(bash(command, sid()));
            assert.ok(denied(r), command); assert.match(reason(r), /API-CODE/, command); assert.doesNotMatch(reason(r), /ROOT-CODE/, command);
        }
    }
    finally { p.rm(); }
});

test('member: a command reaching two children is held once, for the first target\'s', () =>
{
    const p = joined();
    try
    {
        const s = sid();
        const r = p.hook(bash('sed -i s/a/b/ api/src/x.ts web/src/x.ts', s));
        assert.match(reason(r), /API-CODE/); assert.doesNotMatch(reason(r), /WEB-CODE/);
        assert.match(reason(p.hook(edit('web/src/x.ts', s))), /WEB-CODE/);
    }
    finally { p.rm(); }
});

test('member: a command that edits under a child and writes git elsewhere is the git call\'s', () =>
{
    const p = joined();
    try
    {
        const s = sid();
        const root = p.hook(bash('sed -i s/a/b/ api/src/x.ts && git commit -am x', s));
        assert.ok(denied(root)); assert.match(reason(root), /ROOT-GIT/);
        assert.doesNotMatch(reason(root), /Project api|API-CODE/);
        assert.equal(reason(root), reason(p.hook(bash('sed -i s/a/b/ api/src/x.ts && git commit -am x', sid()), { ALFRED_CODE_WORKSPACE: '0' })));
        assert.match(reason(p.hook(edit('api/src/x.ts', s))), /API-CODE/);
        const t = sid();
        const api = p.hook(bash('git -C api commit -m x && sed -i s/a/b/ web/src/x.ts', t));
        assert.ok(pathSecond(reason(api))); assert.match(reason(api), /API-GIT/); assert.doesNotMatch(reason(api), /WEB-CODE/);
        assert.match(reason(p.hook(edit('web/src/x.ts', t))), /WEB-CODE/);
    }
    finally { p.rm(); }
});

test('member: a command the reader cannot place runs as today', () =>
{
    const p = joined();
    try
    {
        for (const command of ['node build.js', 'sed -i s/a/b/ "$F"'])
            assert.deepStrictEqual(out(p.hook(bash(command, sid()))), out(p.hook(bash(command, sid()), { ALFRED_CODE_WORKSPACE: '0' })), command);
    }
    finally { p.rm(); }
});

test('member: a child with no preferences folder is held once with the root\'s docs', () =>
{
    const p = joined({ apiPrefs: false });
    try
    {
        const s = sid();
        const r = p.hook(edit('api/src/x.ts', s));
        assert.ok(pathSecond(reason(r))); assert.match(reason(r), /ROOT-CODE/);
        assert.ok(!denied(p.hook(edit('api/src/x.ts', s))));
        assert.match(reason(p.hook(edit('src/app.ts', s))), /ROOT-CODE/, 'the root\'s own hold is still unopened');
    }
    finally { p.rm(); }
});

test('member: the record carries -m-<key> and sits in the start project\'s state folder', () =>
{
    const p = joined();
    try
    {
        const s = sid();
        p.hook(edit('api/src/x.ts', s));
        assert.ok(p.exists(`.alfred/state/sessions/preferences-${s}-main-m-${keyOfRel('api')}.json`));
        assert.ok(!p.exists('api/.alfred/state'));
    }
    finally { p.rm(); }
});

test('member: a call under the child reads the run marks from the start\'s record', () =>
{
    const p = joined();
    try
    {
        const s = sid();
        assert.ok(heldRead(p.hook(pre('Skill', { skill: 'review-code' }, s))));
        const r = p.hook(pre('Read', { file_path: path.join(p.root, 'api', 'src', 'x.ts') }, s));
        assert.ok(heldRead(r), r.stdout); assert.match(heldText(r), /API-CODE/);
        const rec = JSON.parse(p.read(`.alfred/state/sessions/preferences-${s}-main-m-${keyOfRel('api')}.json`));
        assert.strictEqual(rec.run, undefined);
    }
    finally { p.rm(); }
});

test('member: a clear start drops the member\'s record, a compact start only its push mark, a resume keeps it', () =>
{
    const p = joined();
    try
    {
        const key = keyOfRel('api');
        // The hook keys the temp twin by the root it resolves - the long name where Windows hands a short one (CI's RUNNER~1)
        const home = createHash('sha1').update(fs.realpathSync.native(p.root)).digest('hex').slice(0, 12);
        const put = (s: string) =>
        {
            const state = path.join(p.root, `.alfred/state/sessions/preferences-${s}-main-m-${key}.json`);
            const twin = path.join(os.tmpdir(), `alfred-code-preferences-${home}-${s}-main-m-${key}.json`);
            for (const f of [state, twin]) { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, '{}'); }
            return [state, twin];
        };
        const c = sid();
        const cleared = put(c);
        p.hook(start(c, 'clear'));
        assert.deepStrictEqual(cleared.filter((f) => fs.existsSync(f)), [], 'a clear start drops the record');
        // A4: a compact start keeps the member's read marks and drops only the push mark, so the entry pieces ride again
        const m = sid();
        const marked = put(m);
        for (const f of marked) fs.writeFileSync(f, JSON.stringify({ entered: true, 'PERSONAL-CODE': true }));
        p.hook(start(m, 'compact'));
        for (const f of marked) assert.deepStrictEqual(JSON.parse(fs.readFileSync(f, 'utf8')), { 'PERSONAL-CODE': true }, 'the compact start keeps the read marks only');
        p.hook(start(m, 'compact'));
        for (const f of marked) assert.deepStrictEqual(JSON.parse(fs.readFileSync(f, 'utf8')), { 'PERSONAL-CODE': true }, 'a second compact start changes nothing');
        const s = sid();
        const kept = put(s);
        p.hook(start(s, 'resume'));
        assert.deepStrictEqual(kept.filter((f) => fs.existsSync(f)), kept);
        fs.rmSync(path.join(p.root, PREFS), { recursive: true, force: true });
        const t = sid();
        const gone = put(t);
        p.hook(start(t, 'clear'));
        assert.deepStrictEqual(gone.filter((f) => fs.existsSync(f)), [], 'with no docs left a clear start still drops it');
        for (const f of [...kept, ...marked]) fs.rmSync(f, { force: true });
    }
    finally { p.rm(); }
});

test('member: a child that leaves the hook out is not held', () =>
{
    const p = joined();
    try
    {
        p.write('api/.claude/settings.json', JSON.stringify({ env: { ALFRED_CODE_HOOKS_OFF: 'preferences-session' } }));
        const s = sid();
        assert.strictEqual(p.hook(edit('api/src/x.ts', s)).stdout, '');
        assert.match(reason(p.hook(edit('src/app.ts', s))), /ROOT-CODE/);
    }
    finally { p.rm(); }
});

test('member: a seat in a worktree of the root\'s repository editing the child\'s file is held with the child\'s docs', () =>
{
    const p = joined({ apiRepo: false });
    try
    {
        const g = (...args: string[]) => { const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: p.root, encoding: 'utf8' }); assert.strictEqual(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`); };
        g('add', '-A', '--', '.', ':!web'); g('commit', '-q', '-m', 'x'); // web/ is a repository of its own with no commit
        g('worktree', 'add', '-q', '.claude/worktrees/w1');
        const file = path.join(p.root, '.claude', 'worktrees', 'w1', 'api', 'src', 'y.ts');
        const hook = require(HOOK) as PreferencesHook;
        const own = hook.ownerOf({ tool_name: 'Edit', tool_input: { file_path: file }, cwd: p.root }, p.root);
        assert.strictEqual(own.file, path.join(fs.realpathSync.native(p.root), 'api', 'src', 'y.ts'));   // the long name on CI's RUNNER~1
        const r = p.hook(edit(file, sid(), { agent_id: 'seat1', agent_type: 'web-angular-implementer' }));
        assert.ok(denied(r), r.stdout); assert.match(reason(r), /API-CODE/);
    }
    finally { p.rm(); }
});

test('member: a target in the start chain, outside the workspace and in an unjoined project replies as today', () =>
{
    const p = joined();
    try
    {
        p.write('loose/.claude/alfred-code.stamp', 'sha: x\n');
        p.write('loose/src/x.ts', 'x\n');
        for (const file of ['src/app.ts', path.join(os.tmpdir(), 'elsewhere.ts'), 'loose/src/x.ts'])
            assert.deepStrictEqual(out(p.hook(edit(file, sid()))), out(p.hook(edit(file, sid()), { ALFRED_CODE_WORKSPACE: '0' })), file);
    }
    finally { p.rm(); }
});

test('member: a Cursor payload under a child prints nothing; a garbage member record holds once more and does not throw', () =>
{
    const p = joined();
    try
    {
        assert.strictEqual(p.hook(edit('api/src/x.ts', sid(), { cursor_version: '1.7.0' })).stdout, '');
        const s = sid();
        p.write(`.alfred/state/sessions/preferences-${s}-main-m-${keyOfRel('api')}.json`, '{');
        const r = p.hook(edit('api/src/x.ts', s));
        assert.strictEqual(r.status, 0, r.stderr); assert.ok(denied(r)); assert.match(reason(r), /API-CODE/);
    }
    finally { p.rm(); }
});

// ---- workspace stage 6, Task 4: the entry push - a member's own tool order and personal doc, once per actor -----------
const TOOLS_DOC = (order: string) => `# Tools preferences\n\nUpdated: 2026-10-24\n\n## T1 - Code navigation\n<!-- id: t1 -->\n- Job: navigation\n- Order: ${order}\n`;
const PERSONAL_DOC = (tag: string, pad = 0) => `# Personal preferences\n\nUpdated: 2026-10-21\n\n## P1 - Short answers\n<!-- id: p1 -->\n- Rule: ${tag} lead with the verdict.${pad ? `\n- Note: ${'w '.repeat(Math.ceil(pad / 2)).slice(0, pad - 1)}w` : ''}\n`;
const ORDER_LEAD = 'Tool order - ';
const PERSONAL_LEAD = 'The user\'s personal preferences - ';
const ctxOf = (r: HookRun) => String(out(r).additionalContext || '');
const timesOf = (text: string, s: string) => text.split(s).length - 1;
// The root holds both docs; `api` its own unless a value is null (then the root's copy applies as an ancestor's).
function entryTree({ apiTools = 'LSP > Grep', apiPersonal = PERSONAL_DOC('API'), apiCode = null }: { apiTools?: string | null; apiPersonal?: string | null; apiCode?: string | null } = {})
{
    const p = joined({ tools: true });
    p.write(path.join(PREFS, 'TOOLS-PREFERENCES.md'), TOOLS_DOC('Grep > LSP'));
    p.write(path.join(PREFS, 'PERSONAL-PREFERENCES.md'), PERSONAL_DOC('ROOT'));
    if (apiTools) p.write(path.join('api', PREFS, 'TOOLS-PREFERENCES.md'), TOOLS_DOC(apiTools));
    if (apiPersonal) p.write(path.join('api', PREFS, 'PERSONAL-PREFERENCES.md'), apiPersonal);
    if (apiCode) p.write(path.join('api', PREFS, 'PROJECT-CODE-PREFERENCES.md'), apiCode);
    return p;
}
const readIn = (file: string, s?: string | null, extra?: Payload) => pre('Read', { file_path: file }, s, extra);
const seatIn = (id: string, type = 'dotnet-implementer') => ({ agent_id: id, agent_type: type });

test('entry: a first Read under the child is answered with the path line and the child\'s tool order, once', () =>
{
    const p = entryTree();
    try
    {
        const s = sid();
        const first = ctxOf(p.hook(readIn('api/src/x.ts', s)));
        assert.ok(first.startsWith(`${API_LINE}\n${ORDER_LEAD}`), first);
        assert.match(first, /LSP > Grep/);
        assert.doesNotMatch(first, /Grep > LSP/);
        assert.strictEqual(p.hook(readIn('api/src/x.ts', s)).stdout, '', 'once');
    }
    finally { p.rm(); }
});

test('entry: the tool order is sent only when the child\'s own doc differs from the start project\'s', () =>
{
    const p = entryTree({ apiTools: 'Grep > LSP' });
    try
    {
        const text = ctxOf(p.hook(readIn('api/src/x.ts', sid())));
        assert.ok(!text.includes(ORDER_LEAD), text);
        assert.ok(text.includes(PERSONAL_LEAD), text);
    }
    finally { p.rm(); }
});

test('entry: the personal preferences go to the main session only, and only when the child\'s own doc differs and is not empty', () =>
{
    const p = entryTree();
    try
    {
        const main = ctxOf(p.hook(readIn('api/src/x.ts', sid())));
        assert.ok(main.includes(PERSONAL_LEAD) && main.includes('API lead with the verdict'), main);
        const seat = ctxOf(p.hook(readIn('api/src/x.ts', sid(), seatIn('agent-s1'))));
        assert.ok(seat.includes(ORDER_LEAD) && !seat.includes(PERSONAL_LEAD), seat);
    }
    finally { p.rm(); }
    for (const apiPersonal of [PERSONAL_DOC('ROOT'), '# Personal preferences\n\nUpdated: 2026-10-21\n'])
    {
        const q = entryTree({ apiPersonal });
        try { assert.ok(!ctxOf(q.hook(readIn('api/src/x.ts', sid()))).includes(PERSONAL_LEAD)); }
        finally { q.rm(); }
    }
});

test('entry: a child with no tool-order or personal doc of its own sends nothing', () =>
{
    const p = entryTree({ apiTools: null, apiPersonal: null });
    try
    {
        const s = sid();
        assert.strictEqual(p.hook(readIn('api/src/x.ts', s)).stdout, '');
        const held = reason(p.hook(edit('api/src/x.ts', s)));
        assert.match(held, /API-CODE/);
        assert.ok(!held.includes(ORDER_LEAD) && !held.includes(PERSONAL_LEAD), held);
        assert.ok(!held.includes(p.root), 'the root\'s doc is named under no absolute path');
    }
    finally { p.rm(); }
});

test('entry: a child whose off-list names preferences-session:tools gets no tool order - its own or the session\'s', () =>
{
    for (const own of [true, false])
    {
        const p = entryTree();
        try
        {
            if (own) p.write('api/.claude/settings.json', JSON.stringify({ env: { ALFRED_CODE_HOOKS_OFF: 'preferences-session:tools' } }));
            const text = ctxOf(p.hook(readIn('api/src/x.ts', sid()), own ? {} : { ALFRED_CODE_HOOKS_OFF: 'preferences-session:tools' }));
            assert.ok(!text.includes(ORDER_LEAD), `own ${own}: ${text}`);
            assert.ok(text.includes(PERSONAL_LEAD), `own ${own}: the personal preferences still go`);
        }
        finally { p.rm(); }
    }
});

test('entry: a guide seat\'s first call under the child gets no tool order; a seat gets no personal preferences', () =>
{
    const p = entryTree();
    try
    {
        assert.strictEqual(p.hook(readIn('api/src/x.ts', sid(), seatIn('agent-g1', 'claude-code-guide'))).stdout, '');
        assert.ok(!ctxOf(p.hook(readIn('api/src/x.ts', sid(), seatIn('agent-s2')))).includes(PERSONAL_LEAD));
    }
    finally { p.rm(); }
});

test('entry: a held first call carries the push in its denial; a compact start sends it again', () =>
{
    const p = entryTree();
    try
    {
        const s = sid();
        const held = p.hook(edit('api/src/x.ts', s));
        assert.ok(denied(held));
        assert.ok(pathSecond(reason(held)));
        assert.strictEqual(timesOf(reason(held), API_LINE), 1);
        assert.ok(reason(held).includes('API-CODE') && reason(held).includes(ORDER_LEAD) && reason(held).includes(PERSONAL_LEAD), reason(held));
        assert.strictEqual(p.hook(readIn('api/src/x.ts', s)).stdout, '');
        p.hook(start(s, 'compact'));
        assert.ok(ctxOf(p.hook(readIn('api/src/x.ts', s))).includes(ORDER_LEAD), 'sent again after a compaction');
    }
    finally { p.rm(); }
});

test('entry: a child whose order and preferences equal the start\'s sends nothing and writes no reply', () =>
{
    const p = entryTree({ apiTools: 'Grep > LSP', apiPersonal: PERSONAL_DOC('ROOT') });
    try { assert.strictEqual(p.hook(readIn('api/src/x.ts', sid())).stdout, ''); }
    finally { p.rm(); }
});

test('entry: a personal push alone over the room still goes whole, on its own call', () =>
{
    const p = entryTree();
    const long = 'a-member-folder-whose-name-is-long-enough-to-push-the-path-line-past-forty';
    try
    {
        p.write(`${long}/.claude/alfred-code.stamp`, 'sha: x\n');
        p.write(`${long}/src/x.ts`, 'x\n');
        p.write(path.join(long, PREFS, 'PERSONAL-PREFERENCES.md'), PERSONAL_DOC('LONG', 3600));
        putWorkspace(path.join(p.root, long), { parent: '..' });
        putWorkspace(p.root, { children: ['api', 'web', long] });
        const s = sid();
        const first = ctxOf(p.hook(readIn(`${long}/src/x.ts`, s)));
        const second = ctxOf(p.hook(readIn(`${long}/src/x.ts`, s)));
        const personal = [first, second].find((t) => t.includes(PERSONAL_LEAD));
        assert.ok(personal && personal.length > 3600, `${first.length} / ${second.length}`);
        assert.match(personal, /\[\.\.\. cut at \d+ of \d+ chars/, 'the push as personalPush cut it, whole');
    }
    finally { p.rm(); }
});

test('entry: eight calls at once send the tool order once', async () =>
{
    const p = entryTree();
    try
    {
        const s = sid();
        const outs = await Promise.all(Array.from({ length: 8 }, () => p.hookAsync(readIn('api/src/x.ts', s))));
        assert.strictEqual(timesOf(outs.map((r) => r.stdout).join('\n'), ORDER_LEAD), 1);
    }
    finally { p.rm(); }
});

// The boundary rows, sized to the character from two measured runs of the same tree.
const BIG_CODE = (n: number) => `# Project code preferences\n\n## Rules\n<!-- id: rules -->\nAPI-CODE: ${'k '.repeat(Math.ceil(n / 2)).slice(0, n)}\n`;
const sizedPersonal = (base: number, target: number) => PERSONAL_DOC('API', 100 + target - base);
test('entry: hold + push in a denial at 6,999 / 7,000 / 7,001', () =>
{
    // the hold alone (no own docs to push), then the push alone at a known pad, each measured on this tree's shape
    const code = BIG_CODE(3300);
    const bare = entryTree({ apiTools: null, apiPersonal: null, apiCode: code });
    const probe = entryTree({ apiTools: null, apiPersonal: PERSONAL_DOC('API', 100), apiCode: code });
    let hold;
    let push;
    try
    {
        hold = reason(bare.hook(edit('api/src/x.ts', sid()))).length;
        push = ctxOf(probe.hook(readIn('api/src/x.ts', sid()))).length - API_LINE.length - 1;
    }
    finally { bare.rm(); probe.rm(); }
    for (const total of [6999, 7000, 7001])
    {
        const p = entryTree({ apiTools: null, apiPersonal: sizedPersonal(push, total - hold - 2), apiCode: code });
        try
        {
            const s = sid();
            const held = reason(p.hook(edit('api/src/x.ts', s)));
            if (total <= 7000) { assert.strictEqual(held.length, total, `${total}`); assert.ok(held.includes(PERSONAL_LEAD)); continue; }
            assert.strictEqual(held.length, hold, 'the denial ends with the hold\'s text');
            const next = ctxOf(p.hook(readIn('api/src/x.ts', s)));
            assert.ok(next.includes(PERSONAL_LEAD), 'the next call that is not held carries it');
            assert.strictEqual(p.hook(readIn('api/src/x.ts', s)).stdout, '', 'entered only then');
        }
        finally { p.rm(); }
    }
});

test('entry: the first hook\'s push at 3,599 / 3,600 / 3,601', () =>
{
    const only = entryTree({ apiPersonal: null });
    const probe = entryTree({ apiTools: null, apiPersonal: PERSONAL_DOC('API', 100) });
    let order;
    let push;
    try
    {
        order = ctxOf(only.hook(readIn('api/src/x.ts', sid()))).length - API_LINE.length - 1;
        push = ctxOf(probe.hook(readIn('api/src/x.ts', sid()))).length - API_LINE.length - 1;
    }
    finally { only.rm(); probe.rm(); }
    for (const total of [3599, 3600, 3601])
    {
        const p = entryTree({ apiPersonal: sizedPersonal(push, total - API_LINE.length - 1 - order - 2) });
        try
        {
            const s = sid();
            const first = ctxOf(p.hook(readIn('api/src/x.ts', s)));
            if (total <= 3600) { assert.strictEqual(first.length, total, `${total}`); assert.ok(first.includes(PERSONAL_LEAD)); continue; }
            assert.ok(first.includes(ORDER_LEAD) && !first.includes(PERSONAL_LEAD), 'the order alone');
            assert.ok(ctxOf(p.hook(readIn('api/src/x.ts', s))).includes(PERSONAL_LEAD), 'the personal push on the next call');
            assert.strictEqual(p.hook(readIn('api/src/x.ts', s)).stdout, '', 'entered only then');
        }
        finally { p.rm(); }
    }
});

test('withPathLine: the line follows the first sentence, else the first line, else the end of a one-line reason', () => {
    const { withPathLine } = require(path.join(HOOKS, 'preferences-session-command.mts')) as PreferencesHook;
    const line = 'Project api - paths below are from api/.';
    assert.strictEqual(withPathLine('Docs not read yet in this session. Before changing src/b.ts, read it.\nMore.', line),
        `Docs not read yet in this session.\n${line}\nBefore changing src/b.ts, read it.\nMore.`);
    assert.strictEqual(withPathLine('Docs not read yet in this session.\nBefore changing src/b.ts.', line),
        `Docs not read yet in this session.\n${line}\nBefore changing src/b.ts.`);
    assert.strictEqual(withPathLine('Before changing src/b.ts, read the preferences:\nRule one.', line),
        `Before changing src/b.ts, read the preferences:\n${line}\nRule one.`, 'no sentence end on line one: after the line');
    assert.strictEqual(withPathLine('Held: one line with no end', line), `Held: one line with no end\n${line}`);
    assert.strictEqual(withPathLine('Held: x.', line), `Held: x.\n${line}`);
    assert.strictEqual(withPathLine('A reason', ''), 'A reason', 'no member, no line');
});
