// TEST HELPER (not shipped): the project builder, the payload makers and the docs the preferences-session-*.test.mts suites
// share. Nothing here asserts.
import { verdictOf, legacyBlock } from '../scripts/hook-test-env.mts';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync, type SpawnSyncReturns } from 'node:child_process';
import { putWorkspace } from './workspace-fixture.mts';

export type Env = Record<string, string | undefined>;
export type Payload = Record<string, unknown>;
export type HookRun = Parameters<typeof verdictOf>[0];
export interface ToolPayload { hook_event_name: string; session_id: string | null | undefined; tool_name: string; tool_input: Payload; [key: string]: unknown }
export interface AsyncRun { status: number | null; stdout: string; stderr: string }
export interface Project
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
export interface ProjectOptions { docs?: Record<string, string>; watch?: boolean; tools?: boolean; host?: boolean }

export const HOOKS = path.join(import.meta.dirname, '..', 'stack', 'hooks');
// The split parts of a hook's command module, flat siblings of it: a test that copies the module copies them too.
export const partsOf = (base: string): string[] => fs.readdirSync(HOOKS).filter((f) => f.startsWith(`${base}-`) && f.endsWith('.mts') && f !== `${base}-command.mts`);
export const HOOK = path.join(HOOKS, 'preferences-session.js');
export const PREFS = '.alfred/docs/preferences';

export const PERSONAL = '# Personal code preferences\n\nUpdated: 2026-10-21\n\n## C1 - No static helper classes\n<!-- id: c1 -->\n- Rule: put behaviour on the type that owns the data, never in a static helper class.\n- Scope: every language\n';
export const ARCHITECTURE = '# Architecture preferences\n\nUpdated: 2026-10-21\n\n## A1 - Handlers stay thin\n<!-- id: a1 -->\n- Rule: a handler validates, calls one service and maps the result.\n';
export const PROJECT = '# Project code preferences\n\nCaptured: develop@abc1234, 2026-10-21\n\n## Project type\n<!-- id: project-type -->\nAn Angular front end over an ASP.NET API.\n\n'
    + '## TypeScript\n<!-- id: typescript -->\n<!-- covers: src/**.ts -->\nSingle quotes, two-space indent, standalone components.\n\n'
    + '## C#\n<!-- id: c-sharp -->\n<!-- covers: api/**.cs -->\nFile-scoped namespaces, records for DTOs.\n';
export const GIT = '# Git preferences\n\nUpdated: 2026-10-21\n\n## G1 - Branch names\n<!-- id: g1 -->\n- Rule: name a branch feature/<ticket>.\n\n'
    + '## G2 - Ask before any commit or push\n<!-- id: g2 -->\n<!-- locked: consent -->\n- Rule: Do NOT commit or push until the user explicitly says to.\n\n'
    + '## G3 - Keep history recoverable\n<!-- id: g3 -->\n<!-- locked: safety -->\n- Rule: prefer --force-with-lease.\n';

export let n = 0;
export const sid = () => `prefs-test-${process.pid}-${++n}`;

// `tools` keeps the tool-order start line on: off, the hook's every other push is tested as it was before the line came.
// `host` keeps the host's shell lines on: off, a push does not depend on the $SHELL or the OS the suite runs on, even where a
// case names its own off-list.
// The account config is a folder of the test's own, so this machine's enabled plugins never reach the line.
export function project({ docs = { 'PERSONAL-CODE-PREFERENCES.md': PERSONAL, 'ARCHITECTURE-PREFERENCES.md': ARCHITECTURE, 'PROJECT-CODE-PREFERENCES.md': PROJECT, 'GIT-PREFERENCES.md': GIT }, watch = true, tools = false, host = false }: ProjectOptions = {}): Project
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
export const pre = (tool: string, input: Payload, session?: string | null, extra: Payload = {}): ToolPayload => ({ hook_event_name: 'PreToolUse', session_id: session, tool_name: tool, tool_input: input, ...extra });
export const edit = (file: string, session?: string | null, extra?: Payload) => pre('Edit', { file_path: file, old_string: 'x', new_string: 'y' }, session, extra);
export const bash = (command: string, session?: string | null, extra?: Payload) => pre('Bash', { command }, session, extra);
export const out = (r: HookRun): Record<string, unknown> => { try { return JSON.parse(String(r.stdout)).hookSpecificOutput || {}; } catch { return {}; } };
// The hold denies in every mode (hooks audit 2026-11-29 B12-PS1): `denied` is a hold, `reason` the text the model reads in it
// (the pushed pieces and the PATH line), `legacyBlock` giving the reason of an ask or a deny alike.
export const denied = (r: HookRun) => verdictOf(r) === 'deny';
// The hold is a route block (guard prompt classes, 2026-12-03): its deny opens with the route lead line, which `afterLead` cuts so the text keeps its old shape.
export const afterLead = (text: string) => text.replace(/^Not asked - take this route instead: [^\n]*\n/, '');
export const reason = (r: HookRun) => (verdictOf(r) ? afterLead(String(legacyBlock(r).stderr)) : '');
// A hand-over that lets the call run (card item 13): the docs ride additionalContext, no permission decision.
export const handed = (r: HookRun) => (out(r).permissionDecision === undefined ? String(out(r).additionalContext || '') : '');
// A read or review hand-over: the docs as context, the call let run (no deny) - the PATH line or memory may lead the text.
export const heldText = (r: HookRun) => handed(r);
export const heldRead = (r: HookRun) => /preferences/.test(handed(r));

// ---- the hand-over is capped, never the user's docs (the user's ruling of 2026-10-22) -------------------------------
export const entry = (id: string, title: string, body: string) => `## ${id.toUpperCase()} - ${title}\n<!-- id: ${id} -->\n${body}\n`;
export const codeDoc = (...entries: string[]) => `# Personal code preferences\n\nUpdated: 2026-10-22\n\n${entries.join('\n')}`;

// 2026-10-21, the user's ruling: PERSONAL-PREFERENCES.md - how the user wants the assistant to work - is loaded at every
// session start and is back after each compaction: the hook pushes it on SessionStart, whatever the source.
export const PERSONAL_PREFS = '# Personal preferences\n\nUpdated: 2026-10-21\n\n## P1 - Short answers\n<!-- id: p1 -->\n- Rule: lead with the verdict, at most two bullets.\n- Scope: every answer\n';
export const start = (session: string, source: string) => ({ hook_event_name: 'SessionStart', session_id: session, source });
export const pushed = (r: HookRun) => (out(r).hookEventName === 'SessionStart' ? String(out(r).additionalContext || '') : '');
export const start2 = (session: string, source: string, extra: Payload = {}) => ({ hook_event_name: 'SessionStart', session_id: session, source, ...extra });
export const record = (s: string, actor = 'main') => `.alfred/state/sessions/preferences-${s}-${actor}.json`;
export function hookAsync(p: Project, payload: Payload): Promise<AsyncRun>
{
    return new Promise<AsyncRun>((resolve) =>
    {
        const child = spawn(process.execPath, [HOOK], { cwd: p.root, env: { ...process.env, CLAUDE_PROJECT_DIR: p.root, CLAUDE_CONFIG_DIR: p.config } });
        let stdout = '';
        child.stdout.on('data', (d: Buffer) => { stdout += d; });
        child.on('close', (status) => resolve({ status, stdout, stderr: '' }));
        child.stdin.end(JSON.stringify({ cwd: p.root, ...payload }));
    });
}

// The architecture seat judged nothing, so its briefs listed the entries by hand (the user's answer 'Hook pushes the arch
// doc'): inside an architecture quality run its start hands it the architecture entries alone - never the code docs -
// and its first reads the rest. The map capture dispatches the same seat to describe the code as it is, so outside such
// a run it gets nothing.
export const typed = (command: string, session: string) => ({ hook_event_name: 'UserPromptExpansion', session_id: session, expansion_type: 'slash_command', command_name: command, command_args: '', prompt: `/${command}` });
export const seatStart = (type: string, extra: Payload = {}) => ({ hook_event_name: 'SubagentStart', session_id: sid(), agent_id: 'agent-t1', agent_type: type, ...extra });
export const memoryLine = (text: string) => text.split('\n').filter((l) => l.startsWith('Memory: docs mode') || l.startsWith('Memory: this worktree'));

// ---- workspace stage 6: a joined member's holds - its docs, its record, its path line ---------------------------------
// A root `ws` (the project dir of every call) with children `api` and `web`, each its own repository, stamped and joined,
// each with a code doc and a git doc naming it (ROOT-CODE / ROOT-GIT, API-CODE / API-GIT, WEB-CODE / WEB-GIT).
export const memberDocs = (tag: string) => ({
    'PROJECT-CODE-PREFERENCES.md': `# Project code preferences\n\n## Rules\n<!-- id: rules -->\n${tag}-CODE: keep it plain.\n`,
    'GIT-PREFERENCES.md': `# Git preferences\n\n## G1 - Names\n<!-- id: g1 -->\n- Rule: ${tag}-GIT names.\n`,
});
export function joined({ apiPrefs = true, apiRepo = true, tools = false } = {})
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
export const API_LINE = 'Project api - paths below are from api/.';
// A hold's PATH line is the second line: the first is the sentence the prompt shows (review fix round 1).
export const pathSecond = (text: string, line = API_LINE) => text.split('\n')[1] === line;
export const ctxOf = (r: HookRun) => String(out(r).additionalContext || '');
