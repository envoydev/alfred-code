// TEST HELPER (not shipped): the fixture the auto-run act suites share - a fake home holding the project (work/proj) and
// another repository beside it, a transcript the case writes with auto-run typed on, and the two guards run as their own
// processes. Each suite calls isolateHookSuite({ ownTmp: true }) itself, before its first case.
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { scrubbed, verdictOf } from '../scripts/hook-test-env.mts';
import { git } from './cross-read-fixture.mts';

const HOOKS = path.join(import.meta.dirname, '..', 'stack', 'hooks');
export const OUTSIDE = path.join(HOOKS, 'guard-cross-project-write.js');
export const RM = path.join(HOOKS, 'guard-catastrophic-rm.js');
const STRIPPED = ['CLAUDE_CONFIG_DIR', 'CLAUDE_CODE_PROJECT_DIR_NAME', 'CLAUDE_PLUGIN_ROOT', 'CLAUDE_CODE_ENTRYPOINT', 'CLAUDE_PLUGIN_OPTION_HOOK_PROFILE'];
const MINUTE_MS = 60 * 1000;
// The longest a fixture's first prompt ages: past 10 minutes with no word of the user's the guards take them for away.
const PROMPT_AGE_MS = 7 * MINUTE_MS;

// More changed lines than the guard's own-lines route takes with no auto-run (40): only the run-made route passes these.
export const MANY = Array.from({ length: 50 }, (_v, i) => `const v${i} = ${i};\n`).join('');

export type Row = Record<string, unknown>;
export interface Fixture
{
    home: string;
    proj: string;
    other: string;
    began: number;
    at: (...parts: string[]) => string;
    put: (rel: string, text?: string) => string;
}
export interface Session { sid: string; file: string }

// A repository with one committed file.
export function repo(dir: string): string
{
    fs.mkdirSync(dir, { recursive: true });
    git(dir, 'init', '-q');
    // The suites compare bytes the way the run's calls wrote them. Git for Windows ships core.autocrlf=true, which checks
    // the seed out with CRLF: an LF edit then matched nothing and the tree stayed clean.
    git(dir, 'config', 'core.autocrlf', 'false');
    fs.writeFileSync(path.join(dir, 'app.js'), 'const a = 1;\n');
    git(dir, 'add', '-A');
    git(dir, 'commit', '-qm', 'seed');
    return dir;
}

export function fixture(): Fixture
{
    const home = path.join(fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'xrun-'))), 'home');
    const at = (...parts: string[]) => path.join(home, ...parts);
    const put = (rel: string, text = 'x\n'): string =>
    {
        const file = at(...rel.split('/'));
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, text);
        return file;
    };
    const proj = repo(at('work', 'proj'));
    const other = repo(at('other-repo'));
    fs.mkdirSync(at('tmp-area'), { recursive: true });
    return { home, proj, other, began: Date.now(), at, put };
}

const stamped = (ms: number): string => new Date(ms).toISOString();
export const typed = (text: unknown, at = Date.now() - MINUTE_MS): Row => ({ type: 'user', entrypoint: 'cli', timestamp: stamped(at), message: { role: 'user', content: text } });
// A command's paths as a bash command on Windows writes them: forward slashes, since bash reads a bare backslash as an
// escape. Only a backslash between two name characters is a separator; `\;` and `\"` stay. File tools keep the native path.
export const inBash = (command: string): string => (path.sep === '\\' ? command.replace(/(?<=[\w.:~-])\\(?=[\w.~-])/g, '/') : command);
export const said = (text: string): Row => ({ type: 'assistant', timestamp: stamped(Date.now()), message: { role: 'assistant', content: [{ type: 'text', text }] } });
let callId = 0;
// `raw`: the command is recorded as written, for a row about how it is written.
export interface CallOptions { raw?: boolean; isError?: boolean; result?: Row; sidechain?: boolean; at?: number; done?: number }
// A tool call and its result row, as Claude Code writes them: the call is stamped `at`, before what it made, and the
// result `done`, after it (a given `at` alone stamps both).
export function call(cwd: string, name: string, input: Row, { isError = false, result = {}, sidechain = false, at, done, raw = false }: CallOptions = {}): Row[]
{
    const id = `toolu_${++callId}`;
    if (!raw && name === 'Bash' && typeof input['command'] === 'string') input = { ...input, command: inBash(input['command']) };
    const start = at ?? Date.now();
    return [{ type: 'assistant', cwd, isSidechain: sidechain, timestamp: stamped(start), message: { role: 'assistant', content: [{ type: 'tool_use', id, name, input }] } },
        { type: 'user', cwd, isSidechain: sidechain, timestamp: stamped(done ?? at ?? Date.now()), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'ok', is_error: isError }] }, toolUseResult: result }];
}
export const bashCall = (cwd: string, command: string, opts: CallOptions = {}): Row[] => call(cwd, 'Bash', { command }, opts);
// A file tool's call over a file that is there: the file's time is set inside the call, as the tool's own write sets it.
// A Write carries the text the file holds; an Edit turns the seed's line into that text.
export function fileCall(cwd: string, name: string, file: string, type: string, opts: CallOptions = {}): Row[]
{
    const now = Date.now();
    const there = fs.existsSync(file);
    if (there) fs.utimesSync(file, now / 1000, now / 1000);
    const text = there ? fs.readFileSync(file, 'utf8') : 'x';
    const input = name === 'Write' ? { content: text } : { old_string: 'const a = 1;\n', new_string: text };
    // A Write over a file shows what it replaced, here the same text.
    const result = name === 'Write' && type !== 'create' ? { type, originalFile: text } : { type };
    return call(cwd, name, { file_path: file, ...input }, { result, at: now - 1000, done: now + 100, ...opts });
}
export const writeCall = (cwd: string, file: string, type = 'create', opts: CallOptions = {}): Row[] => fileCall(cwd, 'Write', file, type, opts);
export const editCall = (cwd: string, file: string, opts: CallOptions = {}): Row[] => fileCall(cwd, 'Edit', file, 'update', opts);

// Runs `git <args>` in `from` and gives the transcript rows of that call.
export function gitDid(from: string, args: string[]): Row[]
{
    const at = Date.now();
    const r = git(from, ...args);
    assert.strictEqual(r.status, 0, String(r.stderr));
    return bashCall(from, `git ${args.join(' ')}`, { at, done: Date.now() });
}

export interface SessionOptions { auto?: boolean; prompt?: unknown; startAt?: number }
let count = 0;
// A transcript with auto-run typed on (or not) before the starting prompt, and its live stamp in the project. The prompt is
// dated by the fixture's start, not by the clock: a case that ran past a minute found it newer than the run's own work.
export function session(fx: Fixture, rows: Row[] = [], { auto = true, prompt = 'take every recommendation', startAt }: SessionOptions = {}): Session
{
    const promptAt = Math.max(fx.began - MINUTE_MS, Date.now() - PROMPT_AGE_MS);
    const onAt = startAt ?? promptAt - MINUTE_MS;
    const sid = `s${++count}`;
    const file = path.join(fx.home, '..', `${sid}.jsonl`);
    const on = typed('<command-message>alfred-code:mode:auto-run</command-message>\n<command-name>/alfred-code:mode:auto-run</command-name>\n<command-args>on</command-args>', onAt);
    const all = [...(auto ? [on] : []), typed(prompt, promptAt), ...rows];
    fs.writeFileSync(file, `${all.map((r) => JSON.stringify(r)).join('\n')}\n`);
    const approvals = path.join(fx.proj, '.alfred', 'state', 'approvals');
    fs.mkdirSync(approvals, { recursive: true });
    fs.rmSync(path.join(approvals, 'APPROVAL'), { force: true });
    if (auto)
    {
        const stamp = path.join(approvals, 'APPROVAL');
        fs.writeFileSync(stamp, `AUTO - "/alfred-code:mode:auto-run on"\nsession: ${sid}\nskill: alfred-code:mode:auto-run\ntranscript-size: 0\n`);
        fs.utimesSync(stamp, onAt / 1000, onAt / 1000);
    }
    return { sid, file };
}

export function envOf(fx: Fixture, extra: Record<string, string> = {}): NodeJS.ProcessEnv
{
    const env = scrubbed();
    for (const k of STRIPPED) delete env[k];
    const tmp = fx.at('tmp-area');
    return { ...env, HOME: fx.home, USERPROFILE: fx.home, TMPDIR: tmp, TEMP: tmp, TMP: tmp, CLAUDE_PROJECT_DIR: fx.proj, ...extra };
}

export interface RunOptions { env?: Record<string, string>; cwd?: string; payload?: Row }
// The entry a call really goes through: the shell dispatcher or the file one, beside the guard the case names.
// A filesystem server's tool reaches the guard itself: neither dispatcher is wired to it.
const entryOf = (hook: string, tool: Row): string => (String(tool['tool_name']).startsWith('mcp__') ? hook
    : path.join(path.dirname(hook), tool['tool_name'] === 'Bash' ? 'shell-guards.js' : 'file-guards.js'));
export function verdict(fx: Fixture, hook: string, s: Session, tool: Row, { env = {}, cwd = fx.proj, payload = {} }: RunOptions = {}): string
{
    const r = spawnSync(process.execPath, [entryOf(hook, tool)], {
        cwd: fx.proj, encoding: 'utf8', env: envOf(fx, env),
        input: JSON.stringify({ cwd, session_id: s.sid, transcript_path: s.file, hook_event_name: 'PreToolUse', ...tool, ...payload }),
    });
    return String(verdictOf(r));
}
export const bash = (command: string): Row => ({ tool_name: 'Bash', tool_input: { command: inBash(command) } });
export const write = (file: string): Row => ({ tool_name: 'Write', tool_input: { file_path: file, content: 'y\n' } });
export const edit = (file: string): Row => ({ tool_name: 'Edit', tool_input: { file_path: file, old_string: 'a', new_string: 'b' } });
export const readTool = (file: string): Row => ({ tool_name: 'Read', tool_input: { file_path: file } });

// A pass is exit 0 with no decision; anything else holds the act.
export function passes(got: string, why: string): void { assert.strictEqual(got, '0', why); }
export function holds(got: string, why: string): void { assert.notStrictEqual(got, '0', why); }
