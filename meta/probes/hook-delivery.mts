// A $0 probe of what Claude Code SENDS: it talks to a stand-in Messages API on 127.0.0.1 that records each request and
// answers from a script (a text, or one tool call per main request), so no request reaches the vendor and nothing is
// billed. One row of a host-behaviour table is one command; re-run it on a new Claude Code release.
//
// usage: node hook-delivery.mts <cwd> <label> [flags] -- <mark> [<mark> ...]
//   prints '<mark>: main-<n>' (the first main request holding it) or '<mark>: absent' per mark, then
//   'requests=<n> main=<m> exit=<code>'. The run is kept in <runs>/<label>/ (requests/, events/, stdout.txt, run.log,
//   home/, acct/); a label that already has a folder is refused, so a retry takes a new label. Exit 2 on that and on a
//   command line it cannot use - an unknown flag, a missing or unreadable value, a <cwd> that
//   is no folder - before any folder is made.
// the scripted turn, in the order typed: --read <file>, --skill <name>, --agent, --step <json of { name, input }>.
//   A dispatched agent runs beside the session (an async launch), so its requests interleave with the session's: a
//   step carrying "sub": true waits for a subagent's request - one whose first message holds SUBAGENT-TURN, which
//   --agent's prompt opens with and a typed Agent step's prompt must too. requests/order.txt names each main
//   request's actor.
// hooks: --inject [--inject-size <n>] (text pushed at SessionStart, SubagentStart and after Read|Edit|Write),
//   --model-hook <model> (a PreToolUse hook on Agent returning updatedInput.model and no permission decision),
//   --ask <needle> (a throwaway plugin whose PreToolUse hook on Write|Edit answers 'ask' for an input naming the
//   needle, loaded with --plugin-dir), --settings <file> (its keys and hook rows merged over the recorder's)
// the run: --approve (trust the folder), --claude <path> (default claude; a .js runs through node), --runs <dir>
//   (default <tmp>/alfred-stage0/runs), --state <run folder> (reuse its home/ and acct/), --usage <n> (the
//   input_tokens the stand-in reports), --arg <cli flag> (passed through, repeatable)
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';

type HookRows = Record<string, unknown[]>;
type Actor = 'session' | 'subagent';
interface Step { name: string; input: unknown; sub: boolean }
interface Options
{
    cwd: string; label: string; marks: string[]; steps: Step[]; cliArgs: string[]; claude: string; runs: string; state: string; usageTokens: number;
    inject: boolean; injectSize: number; modelHook: string; ask: string; approve: boolean; settings: Record<string, unknown>;
}
interface Folders { base: string; home: string; acct: string; events: string; requests: string }
// what the stand-in has seen: every request, and the main ones among them
interface Seen { requests: number; main: number }

const USAGE = 'usage: node hook-delivery.mts <cwd> <label> [flags] -- <mark> [<mark> ...]';
const EXIT_USAGE = 2;
const VALUED = new Set(['--read', '--skill', '--step', '--model-hook', '--inject-size', '--claude', '--runs', '--state', '--settings', '--usage', '--ask', '--arg']);
const SWITCHES = new Set(['--agent', '--inject', '--approve']);
const RECORDED = ['InstructionsLoaded', 'SessionStart', 'SubagentStart', 'SubagentStop', 'PreCompact', 'PostCompact', 'PreToolUse', 'PostToolUse'];
const INJECT_MARK = { session: 'SESSION-INJECT-MARK', subagent: 'SUBAGENT-INJECT-MARK', path: 'PATH-INJECT-MARK' } as const;
const SUBAGENT_TURN = 'SUBAGENT-TURN';
const USAGE_TOKENS = '10';
const HOOK_TIMEOUT_S = 10;
const RUN_TIMEOUT_MS = 180000;
const PASSED_ON = ['PATH', 'TMPDIR', 'SystemRoot', 'TEMP', 'TMP', 'APPDATA', 'LOCALAPPDATA'];

// The hook scripts, written into the run folder so this file travels alone.
const READ_STDIN = "let raw = '';\nprocess.stdin.on('data', (d) => { raw += d; }).on('end', () =>\n{\n";
const recorderScript = (events: string): string => `${READ_STDIN}    let name = 'event';\n    try { name = JSON.parse(raw).hook_event_name || name; } catch { /* no payload */ }\n    require('node:fs').writeFileSync(require('node:path').join(${JSON.stringify(events)}, \`\${Date.now()}-\${name}-\${process.pid}.json\`), raw);\n});\n`;
// stands in for a rule-loading hook: the documented additionalContext shape, its text from a file when one is named
const INJECTOR_SCRIPT = `const [event, mark, textFile] = process.argv.slice(2);\n${READ_STDIN}    const text = textFile ? require('node:fs').readFileSync(textFile, 'utf8') : \`Rule loaded by a hook (\${mark}): a probe rule.\`;\n    process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: event, additionalContext: text } }));\n});\n`;
// stands in for a dispatch hook: keeps the Agent call's input, sets its model, answers no permission decision
const MODEL_SCRIPT = `${READ_STDIN}    let input = {};\n    try { input = JSON.parse(raw).tool_input || {}; } catch { /* no payload */ }\n    process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', updatedInput: { ...input, model: process.argv[2] } } }));\n});\n`;
const ASK_SCRIPT = `${READ_STDIN}    let input = '';\n    try { input = JSON.stringify(JSON.parse(raw).tool_input || {}).replace(/\\\\\\\\/g, '/'); } catch { /* no payload */ }\n    if (process.argv[2] && input.includes(process.argv[2])) process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'ask', permissionDecisionReason: 'PROBE-ASK: this write changes the project rules' } }));\n});\n`;

class UsageError extends Error {}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

// The parsed object of a JSON text, or null for anything else.
function parseRecord(text: string): Record<string, unknown> | null
{
    try { const value: unknown = JSON.parse(text); return isRecord(value) ? value : null; }
    catch { return null; }
}

function wholeNumber(flag: string, text: string): number
{
    if (!/^\d+$/.test(text)) throw new UsageError(`${flag} takes a whole number, not '${text}'`);
    return Number(text);
}

// The tool call a flag scripts, or null for a flag that scripts none.
function stepOf(flag: string, value: string): Step | null
{
    if (flag === '--read') return { name: 'Read', input: { file_path: value }, sub: false };
    if (flag === '--skill') return { name: 'Skill', input: { skill: value }, sub: false };
    if (flag === '--agent') return { name: 'Agent', input: { description: 'probe', prompt: `${SUBAGENT_TURN}: say hi`, subagent_type: 'general-purpose' }, sub: false };
    if (flag !== '--step') return null;
    const step = parseRecord(value);
    if (typeof step?.['name'] !== 'string') throw new UsageError(`--step takes a JSON object with a name, not '${value}'`);
    return { name: step['name'], input: step['input'], sub: Boolean(step['sub']) };
}

// The caller's settings file, its `hooks` checked to be rows by event.
function readSettings(file: string): Record<string, unknown>
{
    let text: string;
    try { text = fs.readFileSync(file, 'utf8'); }
    catch (error) { throw new UsageError(`--settings ${file} cannot be read`, { cause: error }); }
    const settings = parseRecord(text);
    if (settings === null) throw new UsageError(`--settings ${file} holds no JSON object`);
    const hooks = settings['hooks'] ?? {};
    if (!isRecord(hooks) || !Object.values(hooks).every(Array.isArray)) throw new UsageError(`--settings ${file} holds hooks that are no rows by event`);
    return settings;
}

function parseOptions(argv: readonly string[]): Options
{
    const cut = argv.indexOf('--');
    const [cwd, label, ...rest] = cut >= 0 ? argv.slice(0, cut) : argv;
    if (!cwd || !label) throw new UsageError(USAGE);
    if (!fs.statSync(cwd, { throwIfNoEntry: false })?.isDirectory()) throw new UsageError(`no such folder: ${cwd}`);
    const values = new Map<string, string>();
    const steps: Step[] = [];
    const cliArgs: string[] = [];
    for (let i = 0; i < rest.length; i += 1)
    {
        const flag = rest[i] ?? '';
        const value = SWITCHES.has(flag) ? '' : rest[i += 1];
        if (!SWITCHES.has(flag) && !VALUED.has(flag)) throw new UsageError(`no such flag: ${flag}\n${USAGE}`);
        if (value === undefined) throw new UsageError(`${flag} takes a value\n${USAGE}`);
        const step = stepOf(flag, value);
        if (step) steps.push(step);
        else if (flag === '--arg') cliArgs.push(value);
        else values.set(flag, value);
    }
    const injectSize = wholeNumber('--inject-size', values.get('--inject-size') ?? '0');
    if (injectSize && injectSize < INJECT_MARK.session.length) throw new UsageError(`--inject-size is under the marker's ${INJECT_MARK.session.length} characters`);
    const settingsFile = values.get('--settings');
    return {
        cwd, label, marks: cut >= 0 ? argv.slice(cut + 1) : [], steps, cliArgs, claude: values.get('--claude') ?? 'claude',
        runs: path.resolve(values.get('--runs') ?? path.join(os.tmpdir(), 'alfred-stage0', 'runs')), state: values.get('--state') ?? '',
        usageTokens: wholeNumber('--usage', values.get('--usage') ?? USAGE_TOKENS), inject: values.has('--inject'), injectSize,
        modelHook: values.get('--model-hook') ?? '', ask: values.get('--ask') ?? '', approve: values.has('--approve'),
        settings: settingsFile === undefined ? {} : readSettings(settingsFile),
    };
}

function makeFolders({ runs, label, state }: Options): Folders
{
    const base = path.join(runs, label);
    if (fs.existsSync(base)) throw new UsageError(`run folder exists: ${label}`);
    const kept = state ? path.resolve(state) : base;
    const folders = { base, home: path.join(kept, 'home'), acct: path.join(kept, 'acct'), events: path.join(base, 'events'), requests: path.join(base, 'requests') };
    for (const dir of Object.values(folders)) fs.mkdirSync(dir, { recursive: true });
    return folders;
}

function writeIn(base: string, name: string, text: string): string
{
    const file = path.join(base, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
    return file;
}

// a hook's command line: forward slashes, which Windows takes and no shell reads as an escape
const nodeCommand = (script: string, ...args: string[]): string => [`"${process.execPath}"`, `"${script}"`, ...args].join(' ').replace(/\\/g, '/');
const hookRow = (command: string, matcher?: string): Record<string, unknown> => ({ ...(matcher ? { matcher } : {}), hooks: [{ type: 'command', command, timeout: HOOK_TIMEOUT_S }] });

// The run's settings file: the recorder on every event, the hooks the flags ask for, then the caller's hook rows and keys.
function writeSettings({ inject, injectSize, modelHook, settings }: Options, { base, events }: Folders): string
{
    const hooks: HookRows = {};
    const add = (event: string, row: unknown): void => { (hooks[event] ??= []).push(row); };
    const recorder = writeIn(base, 'hook.js', recorderScript(events));
    const injector = writeIn(base, 'inject.js', INJECTOR_SCRIPT);
    const modelSetter = writeIn(base, 'setmodel.js', MODEL_SCRIPT);
    for (const event of RECORDED) add(event, hookRow(nodeCommand(recorder)));
    if (inject)
    {
        const text = injectSize ? [`"${writeIn(base, 'inject.txt', INJECT_MARK.session.padStart(injectSize, 'x'))}"`] : [];
        add('SessionStart', hookRow(nodeCommand(injector, 'SessionStart', INJECT_MARK.session, ...text)));
        add('SubagentStart', hookRow(nodeCommand(injector, 'SubagentStart', INJECT_MARK.subagent)));
        add('PostToolUse', hookRow(nodeCommand(injector, 'PostToolUse', INJECT_MARK.path), 'Read|Edit|Write'));
    }
    if (modelHook) add('PreToolUse', hookRow(nodeCommand(modelSetter, modelHook), 'Agent'));
    for (const [event, rows] of Object.entries(settings['hooks'] ?? {})) for (const row of rows) add(event, row);
    return writeIn(base, 'hooks.json', JSON.stringify({ ...settings, hooks }, null, 2));
}

// A throwaway plugin, so the ask arrives by the route a plugin's hook arrives. The needle crosses JSON and a shell line, so a
// backslash is a forward slash in it and in the input it is matched against.
function writeAskPlugin(base: string, needle: string): string
{
    const plugin = path.join(base, 'plugin');
    const asker = writeIn(plugin, 'askhook.js', ASK_SCRIPT);
    writeIn(plugin, path.join('.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'probe-ask', version: '0.0.1', description: 'A stand-in guard for one probe run' }, null, 2));
    const row = hookRow(nodeCommand(asker, `"${needle.replace(/\\/g, '/')}"`), 'Write|Edit');
    writeIn(plugin, path.join('hooks', 'hooks.json'), JSON.stringify({ hooks: { PreToolUse: [row] } }, null, 2));
    return plugin;
}

// Trusts the project, and its git top level where it has one, in the run's own account.
function approve(cwd: string, acct: string): void
{
    const top = spawnSync('git', ['rev-parse', '--show-toplevel'], { cwd, encoding: 'utf8' });
    const file = path.join(acct, '.claude.json');
    const kept = fs.existsSync(file) ? parseRecord(fs.readFileSync(file, 'utf8')) ?? {} : {};
    const projects = isRecord(kept['projects']) ? { ...kept['projects'] } : {};
    for (const folder of new Set([cwd, fs.realpathSync(cwd), ...(top.status === 0 ? [top.stdout.trim()] : [])]))
    {
        const known = projects[folder];
        projects[folder] = { ...(isRecord(known) ? known : {}), hasTrustDialogAccepted: true, hasClaudeMdExternalIncludesApproved: true, hasClaudeMdExternalIncludesWarningShown: true };
    }
    fs.writeFileSync(file, JSON.stringify({ ...kept, projects }));
}

function sendJson(res: http.ServerResponse, code: number, value: unknown): void
{
    res.writeHead(code, { 'content-type': 'application/json' });
    res.end(JSON.stringify(value));
}

// The stand-in's answer to one request: the scripted step's tool call, or the text 'done'.
function sendReply(res: http.ServerResponse, body: Record<string, unknown>, step: Step | undefined, { id, usageTokens }: { id: number; usageTokens: number }): void
{
    const message = { id: `msg_mock_${id}`, type: 'message', role: 'assistant', model: body['model'] || 'mock', content: [], stop_reason: null,
        stop_sequence: null, usage: { input_tokens: usageTokens, output_tokens: 1 } };
    const block = step
        ? { start: { type: 'tool_use', id: `toolu_mock_${id}`, name: step.name, input: {} }, delta: { type: 'input_json_delta', partial_json: JSON.stringify(step.input) }, stop: 'tool_use' }
        : { start: { type: 'text', text: '' }, delta: { type: 'text_delta', text: 'done' }, stop: 'end_turn' };
    if (!body['stream'])
    {
        sendJson(res, 200, { ...message, content: step ? [{ ...block.start, input: step.input }] : [{ type: 'text', text: 'done' }], stop_reason: block.stop });
        return;
    }
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    for (const data of [
        { type: 'message_start', message },
        { type: 'content_block_start', index: 0, content_block: block.start },
        { type: 'content_block_delta', index: 0, delta: block.delta },
        { type: 'content_block_stop', index: 0 },
        { type: 'message_delta', delta: { stop_reason: block.stop, stop_sequence: null }, usage: { output_tokens: 5 } },
        { type: 'message_stop' },
    ]) res.write(`event: ${data.type}\ndata: ${JSON.stringify(data)}\n\n`);
    res.end();
}

// The stand-in Messages API: it keeps every request and answers a main one with the next step of its actor.
function createStandIn({ steps, usageTokens }: Options, requests: string, seen: Seen): http.Server
{
    const queue: Record<Actor, Step[]> = { session: steps.filter((step) => !step.sub), subagent: steps.filter((step) => step.sub) };
    // a main request carries tools: the session's own turn or a subagent's; anything else is a side request
    const record = (raw: string, body: Record<string, unknown>): Step | undefined =>
    {
        if (!Array.isArray(body['tools']) || !body['tools'].length)
        {
            fs.writeFileSync(path.join(requests, `side-${seen.requests}.json`), raw);
            return undefined;
        }
        const first: unknown = Array.isArray(body['messages']) ? body['messages'][0] : '';
        const actor: Actor = JSON.stringify(first ?? '').includes(SUBAGENT_TURN) ? 'subagent' : 'session';
        seen.main += 1;
        fs.writeFileSync(path.join(requests, `main-${seen.main}.json`), raw);
        fs.appendFileSync(path.join(requests, 'order.txt'), `main-${seen.main} ${actor}\n`);
        return queue[actor].shift();
    };
    return http.createServer((req, res) =>
    {
        let raw = '';
        req.on('data', (chunk) => { raw += chunk; }).on('end', () =>
        {
            seen.requests += 1;
            const body = parseRecord(raw) ?? {};
            const route = `${req.method} ${(req.url ?? '').split('?')[0]}`;
            if (route === 'POST /v1/messages') return sendReply(res, body, record(raw, body), { id: seen.requests, usageTokens });
            if (route === 'POST /v1/messages/count_tokens') return sendJson(res, 200, { input_tokens: usageTokens });
            return sendJson(res, 404, { type: 'error', error: { type: 'not_found_error', message: 'stand-in server' } });
        });
    });
}

function listen(server: http.Server): Promise<number>
{
    return new Promise((resolve, reject) =>
    {
        server.once('error', reject).listen(0, '127.0.0.1', () =>
        {
            const address = server.address();
            if (typeof address === 'object' && address !== null) resolve(address.port);
            else reject(new Error('the stand-in has no TCP port'));
        });
    });
}

function childEnv({ acct, home }: Folders, port: number): Record<string, string>
{
    const env: Record<string, string> = {
        CLAUDE_CONFIG_DIR: acct, HOME: home, USERPROFILE: home,
        ANTHROPIC_BASE_URL: `http://127.0.0.1:${port}`,
        // a bearer for the stand-in only: built here, never a real login, and the API-key variable stays unset
        ANTHROPIC_AUTH_TOKEN: ['stand', 'in', 'local', 'only'].join('-'),
        CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    };
    for (const name of PASSED_ON)
    {
        const value = process.env[name];
        if (value !== undefined) env[name] = value;
    }
    return env;
}

// One session to its end or its time limit: how it ended, and what it printed.
function runSession({ claude, cwd }: Options, args: string[], env: Record<string, string>): Promise<{ ending: string; stdout: string }>
{
    // a .js stands in for the binary in the tests; a bare spawn of one fails on Windows
    const [program, list] = claude.endsWith('.js') ? [process.execPath, [claude, ...args]] : [claude, args];
    return new Promise((resolve) =>
    {
        const child = spawn(program, list, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
        let stdout = '';
        child.stdout.on('data', (chunk) => { stdout += chunk; });
        child.stderr.resume();
        const timer = setTimeout(() => child.kill('SIGKILL'), RUN_TIMEOUT_MS);
        const end = (ending: string): void => { clearTimeout(timer); resolve({ ending, stdout }); };
        child.on('error', (error: NodeJS.ErrnoException) => end(`spawn-${error.code ?? 'failed'}`));
        child.on('close', (code, signal) => end(code === null ? `signal-${signal}` : String(code)));
    });
}

function report(marks: readonly string[], requests: string, seen: Seen, ending: string): void
{
    const texts = Array.from({ length: seen.main }, (_, at) => fs.readFileSync(path.join(requests, `main-${at + 1}.json`), 'utf8'));
    for (const mark of marks)
    {
        const at = texts.findIndex((text) => text.includes(mark));
        console.log(`${mark}: ${at < 0 ? 'absent' : `main-${at + 1}`}`);
    }
    console.log(`requests=${seen.requests} main=${seen.main} exit=${ending}`);
}

async function measure(options: Options): Promise<void>
{
    const folders = makeFolders(options);
    const cli = ['-p', 'hi', '--debug', '--debug-file', path.join(folders.base, 'run.log'), '--settings', writeSettings(options, folders), '--output-format', 'stream-json', '--verbose'];
    if (options.ask) cli.push('--plugin-dir', writeAskPlugin(folders.base, options.ask));
    if (options.approve) approve(options.cwd, folders.acct);
    const seen: Seen = { requests: 0, main: 0 };
    const server = createStandIn(options, folders.requests, seen);
    try
    {
        const { ending, stdout } = await runSession(options, [...cli, ...options.cliArgs], childEnv(folders, await listen(server)));
        fs.writeFileSync(path.join(folders.base, 'stdout.txt'), stdout);
        report(options.marks, folders.requests, seen, ending);
    }
    finally { server.close(); }
}

async function main(argv: readonly string[]): Promise<void>
{
    try { await measure(parseOptions(argv)); }
    catch (error)
    {
        if (!(error instanceof UsageError)) throw error;
        console.error(error.message);
        process.exitCode = EXIT_USAGE;
    }
}

await main(process.argv.slice(2));
