// A $0 probe of WHO gave an ask's answer, as Claude Code records it: an AskUserQuestion answered by a PreToolUse hook
// (the hook leg) and one a person picks in the terminal (the picked leg), each read back from the transcript row that
// holds the answer - its `permissionDecision.source`, else `toolUseResult.permissionDecision.source`. A hook-answered
// row must not read as the user's; a picked one must. Every model request goes to a stand-in Messages API on
// 127.0.0.1 (an AskUserQuestion call first, then the text 'done'), the API-key variable is never passed on, and the
// account, home and project are folders of the run - nothing is billed. Re-run it on each Claude Code release.
//
// usage: node answer-source.mts [--leg hook|picked|both] [--claude <path>] [--runs <dir>] [--project <dir>]
//   [--acct <dir>] [--home <dir>] [--own-hooks] [--before <prompt>] [--pty]
// --pty runs the hook leg in a terminal too: print mode (2.1.323) offers no AskUserQuestion, so it writes no answer row.
// prints 'hook-answered: source=<value|none> at=<key path|-> claude=<version>', 'picked: source=...' or
// 'picked: NOT RUN (<why>)', then one JSON summary line. Exit 0 as expected; 1 a hook-answered row opens `user`;
// 2 the picked row has no source or one not opening `user`; 3 a leg ran and no answer row was found; 4 nothing was
// measured - a flag it does not know or a value it cannot use, a program that does not start, or a failure of the probe itself.
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

type Env = Record<string, string>;
type Leg = 'hook' | 'picked';
interface AnswerRow { source: unknown; at: string; claude: string }
// what a leg reports: an answer row's source, a leg that did not run, or no row found
type LegResult = AnswerRow | { notRun: string } | { missing: true };
interface Options { legs: Leg[]; claude: string; ownHooks: boolean; pty: boolean; before: string; runs: string; acct: string; home: string; project: string }
interface Run { options: Options; env: Env; standIn: StandIn; settingsFile: string }
interface StandIn { server: http.Server; arm: () => void; disarm: () => void }

const EXIT = { expected: 0, hookReadsUser: 1, pickedReadsOther: 2, noAnswerRow: 3, notMeasured: 4 } as const;
const LEGS: Readonly<Record<string, Leg[]>> = { hook: ['hook'], picked: ['picked'], both: ['hook', 'picked'] };
const VALUED = new Set(['--leg', '--claude', '--runs', '--project', '--acct', '--home', '--before']);
const SWITCHES = new Set(['--own-hooks', '--pty']);
const PROMPT = 'hi';
const QUESTION = 'Go on?';
const PICK = 'Go on (Recommended)';
const ASK = { questions: [{ question: QUESTION, header: 'Go on', multiSelect: false,
    options: [{ label: PICK, description: 'carry on' }, { label: 'Stop', description: 'stop here' }] }] };
const PRINT_ARGS = ['--output-format', 'stream-json', '--verbose'];
const PRINT_TIMEOUT_MS = 180000;
const TERMINAL_TIMEOUT_MS = 150000;
const PASSED_ON = ['PATH', 'TMPDIR', 'SystemRoot', 'TEMP', 'TMP', 'APPDATA', 'LOCALAPPDATA', 'TERM', 'LANG'];

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;
const recordsIn = (value: unknown): Record<string, unknown>[] => (Array.isArray(value) ? value.filter(isRecord) : []);
const isScript = (program: string): boolean => program.endsWith('.js');
const opensUser = (source: unknown): boolean => typeof source === 'string' && source.startsWith('user');

// The parsed object of a JSON text, or null for anything else.
function parseRecord(text: string): Record<string, unknown> | null
{
    try { const value: unknown = JSON.parse(text); return isRecord(value) ? value : null; }
    catch { return null; }
}

function parseOptions(argv: readonly string[]): Options
{
    const values = new Map<string, string>();
    const switches = new Set<string>();
    for (let i = 0; i < argv.length; i += 1)
    {
        const flag = argv[i] ?? '';
        const value = argv[i + 1];
        if (SWITCHES.has(flag)) { switches.add(flag); continue; }
        if (!VALUED.has(flag)) throw new Error(`no such flag: ${flag}`);
        if (value === undefined) throw new Error(`${flag} takes a value`);
        values.set(flag, value);
        i += 1;
    }
    const legs = LEGS[values.get('--leg') ?? 'both'];
    if (!legs) throw new Error('--leg takes hook, picked or both');
    const runs = path.resolve(values.get('--runs') || fs.mkdtempSync(path.join(os.tmpdir(), 'answer-source-')));
    const folder = (flag: string, name: string): string => path.resolve(values.get(flag) || path.join(runs, name));
    return {
        legs, claude: values.get('--claude') || 'claude', ownHooks: switches.has('--own-hooks'), pty: switches.has('--pty'), before: values.get('--before') ?? '',
        runs, acct: folder('--acct', 'acct'), home: folder('--home', 'home'), project: folder('--project', 'project'),
    };
}

// The account is trusted for the project and past onboarding, so the terminal opens on the prompt.
function trustProject({ acct, project }: Options): void
{
    const file = path.join(acct, '.claude.json');
    const kept = fs.existsSync(file) ? parseRecord(fs.readFileSync(file, 'utf8')) ?? {} : {};
    const trusted = { hasTrustDialogAccepted: true, hasCompletedProjectOnboarding: true };
    const projects = { ...(isRecord(kept['projects']) ? kept['projects'] : {}), [project]: trusted, [fs.realpathSync(project)]: trusted };
    fs.writeFileSync(file, JSON.stringify({ hasCompletedOnboarding: true, theme: 'dark', ...kept, projects }));
}

// The hook leg's answerer: allows the ask and fills its answer, as a stop contract does. Returns the settings that name it.
function writeAnswerer(runs: string): string
{
    const answerer = path.join(runs, 'answer-hook.js');
    fs.writeFileSync(answerer, "let raw = '';\nprocess.stdin.on('data', (d) => { raw += d; }).on('end', () =>\n{\n"
        + '    let input = {};\n    try { input = JSON.parse(raw).tool_input || {}; } catch { /* no payload */ }\n'
        + "    process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'allow',\n"
        + `        updatedInput: { ...input, answers: { ${JSON.stringify(QUESTION)}: ${JSON.stringify(PICK)} } } } }));\n});\n`);
    const command = `"${process.execPath}" "${answerer}"`.replace(/\\/g, '/');
    const settingsFile = path.join(runs, 'answer-settings.json');
    fs.writeFileSync(settingsFile, JSON.stringify({ hooks: { PreToolUse: [{ matcher: 'AskUserQuestion', hooks: [{ type: 'command', command, timeout: 10 }] }] } }, null, 2));
    return settingsFile;
}

// True for a request whose newest user message is the probe's own prompt, so a --before turn typed into the same terminal
// gets 'done'.
function asksPrompt(body: Record<string, unknown>): boolean
{
    const content = recordsIn(body['messages']).filter((message) => message['role'] === 'user').at(-1)?.['content'];
    const texts = typeof content === 'string' ? [content] : recordsIn(content).filter((block) => block['type'] === 'text').map((block) => String(block['text']));
    return texts.some((text) => text.trim() === PROMPT);
}

// The stand-in's answer to one main request: the AskUserQuestion call, or the text 'done'.
function sendReply(res: http.ServerResponse, body: Record<string, unknown>, id: number, ask: boolean): void
{
    const message = { id: `msg_mock_${id}`, type: 'message', role: 'assistant', model: body['model'] || 'mock', content: [], stop_reason: null,
        stop_sequence: null, usage: { input_tokens: 10, output_tokens: 1 } };
    const block = ask
        ? { start: { type: 'tool_use', id: `toolu_mock_${id}`, name: 'AskUserQuestion', input: {} },
            delta: { type: 'input_json_delta', partial_json: JSON.stringify(ASK) }, stop: 'tool_use' }
        : { start: { type: 'text', text: '' }, delta: { type: 'text_delta', text: 'done' }, stop: 'end_turn' };
    if (!body['stream'])
    {
        sendJson(res, 200, { ...message, content: ask ? [{ ...block.start, input: ASK }] : [{ type: 'text', text: 'done' }], stop_reason: block.stop });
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

function sendJson(res: http.ServerResponse, code: number, value: unknown): void
{
    res.writeHead(code, { 'content-type': 'application/json' });
    res.end(JSON.stringify(value));
}

// The stand-in Messages API: while armed, the first main request holding the probe's prompt gets one AskUserQuestion call;
// every other request the text 'done'.
function createStandIn(): StandIn
{
    let isArmed = false;
    let served = 0;
    const server = http.createServer((req, res) =>
    {
        let raw = '';
        req.on('data', (chunk) => { raw += chunk; }).on('end', () =>
        {
            served += 1;
            const body = parseRecord(raw) ?? {};
            const route = `${req.method} ${(req.url ?? '').split('?')[0]}`;
            if (route === 'POST /v1/messages/count_tokens') return sendJson(res, 200, { input_tokens: 10 });
            if (route !== 'POST /v1/messages') return sendJson(res, 404, { type: 'error', error: { type: 'not_found_error', message: 'stand-in server' } });
            const ask = isArmed && Array.isArray(body['tools']) && body['tools'].length > 0 && asksPrompt(body);
            if (ask) isArmed = false;
            return sendReply(res, body, served, ask);
        });
    });
    return { server, arm: () => { isArmed = true; }, disarm: () => { isArmed = false; } };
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

function childEnv({ acct, home }: Options, port: number): Env
{
    const env: Env = {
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

// One child to its end or its time limit: what it printed, or null when it could not start.
function runChild(program: string, args: string[], place: { env: Env; cwd?: string }, timeoutMs: number): Promise<string | null>
{
    return new Promise((resolve) =>
    {
        const child = spawn(program, args, { ...place, stdio: ['ignore', 'pipe', 'pipe'] });
        let stdout = '';
        child.stdout.on('data', (chunk) => { stdout += chunk; });
        child.stderr.resume();
        const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
        child.on('error', () => { clearTimeout(timer); resolve(null); });
        child.on('close', () => { clearTimeout(timer); resolve(stdout); });
    });
}

// One print-mode turn of the program: a .js stands in for the binary in the tests.
async function print({ options, env }: Run, prompt: string, args: readonly string[]): Promise<string>
{
    const turn = ['-p', prompt, ...args, ...PRINT_ARGS];
    const [program, list] = isScript(options.claude) ? [process.execPath, [options.claude, ...turn]] : [options.claude, turn];
    const stdout = await runChild(program, list, { cwd: options.project, env }, PRINT_TIMEOUT_MS);
    if (stdout === null) throw new Error(`${options.claude} did not start`);
    return stdout;
}

function transcriptsUnder(dir: string): string[]
{
    if (!fs.existsSync(dir)) return [];
    const files = fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((entry) => !entry.isDirectory());
    return files.filter((entry) => entry.name.endsWith('.jsonl')).map((entry) => path.join(entry.parentPath, entry.name));
}

// A transcript row's answer: a toolUseResult.answers object beside a tool_result block, with the source where it is written.
function answerIn(line: string): AnswerRow | null
{
    const row = parseRecord(line);
    const result = row?.['toolUseResult'];
    const message = row?.['message'];
    if (!row || !isRecord(result) || !isRecord(result['answers']) || !isRecord(message)) return null;
    if (!recordsIn(message['content']).some((block) => block['type'] === 'tool_result')) return null;
    const claude = typeof row['version'] === 'string' && row['version'] ? row['version'] : 'unknown';
    for (const [holder, at] of [[row, 'permissionDecision.source'], [result, 'toolUseResult.permissionDecision.source']] as const)
    {
        const decision = holder['permissionDecision'];
        if (isRecord(decision) && decision['source'] !== undefined) return { source: decision['source'], at, claude };
    }
    return { source: null, at: '-', claude };
}

// The last answer of the newest transcript that holds one.
function newestAnswer(acct: string): AnswerRow | null
{
    const newestFirst = transcriptsUnder(path.join(acct, 'projects')).map((file) => ({ file, writtenMs: fs.statSync(file).mtimeMs })).sort((one, other) => other.writtenMs - one.writtenMs);
    for (const { file } of newestFirst)
    {
        const answer = fs.readFileSync(file, 'utf8').split('\n').map(answerIn).findLast((found) => found !== null);
        if (answer) return answer;
    }
    return null;
}

// The picked leg's driver, a python3 pty: it types the prompt and, in 'pick', presses Enter on the question; 'wait' leaves
// the answer to a hook and waits for 'done'.
const DRIVER = [
    'import os, pty, re, select, sys, time, json',
    'prog, args, cwd, mode, first = sys.argv[1], json.loads(sys.argv[2]), sys.argv[3], sys.argv[4], sys.argv[5]',
    'pid, fd = pty.fork()',
    'if pid == 0:',
    '    os.chdir(cwd)',
    '    os.execvp(prog, [prog] + args)',
    "ANSI = re.compile(rb'\\x1b\\[[0-?]*[ -/]*[@-~]|\\x1b\\][^\\x07\\x1b]*(?:\\x07|\\x1b\\\\)|\\x1b[@-_]')",
    "screen = b''",
    'def pump(seconds, needle=None):',
    '    global screen',
    '    end = time.time() + seconds',
    '    while time.time() < end:',
    '        r, _, _ = select.select([fd], [], [], 0.2)',
    '        if fd in r:',
    '            try: data = os.read(fd, 65536)',
    '            except OSError: return False',
    '            if not data: return False',
    '            screen += data',
    "            if needle and needle in ANSI.sub(b'', screen): return True",
    '    return False',
    'pump(10)',
    'if first:',
    '    for ch in first: os.write(fd, ch.encode()); time.sleep(0.05)',
    "    time.sleep(1.0); os.write(fd, b'\\r'); pump(20); screen = b''",
    `for ch in '${PROMPT}': os.write(fd, ch.encode()); time.sleep(0.05)`,
    "time.sleep(0.5); os.write(fd, b'\\r')",
    "if mode == 'wait':",
    "    print('ASKED' if pump(60, b'done') else 'NOASK'); sys.stdout.flush()",
    "    os.write(fd, b'\\x03'); time.sleep(0.5); os.write(fd, b'\\x03'); pump(2)",
    '    os.kill(pid, 9); sys.exit(0)',
    `asked = pump(60, b'${QUESTION}')`,
    "print('ASKED' if asked else 'NOASK'); sys.stdout.flush()",
    'if asked:',
    "    time.sleep(1.0); os.write(fd, b'\\r')",
    "    screen = b''",
    "    done = pump(20, b'done')",
    "    if not done: os.write(fd, b'\\r'); done = pump(20, b'done')",
    "    print('DONE' if done else 'NODONE'); sys.stdout.flush()",
    "os.write(fd, b'\\x03'); time.sleep(0.5); os.write(fd, b'\\x03'); pump(2)",
    'try: os.kill(pid, 9)',
    'except OSError: pass',
].join('\n');

// One terminal session; why it did not run, or null when it did.
async function terminal({ options, env, standIn }: Run, args: readonly string[], mode: 'pick' | 'wait', first: string): Promise<string | null>
{
    if (process.platform === 'win32') return 'no pty on win32';
    if (isScript(options.claude)) return 'a stand-in binary has no terminal';
    standIn.arm();
    const typing = ['-c', DRIVER, options.claude, JSON.stringify(args), options.project, mode, first];
    const stdout = await runChild('python3', typing, { env: { ...env, TERM: 'xterm-256color' } }, TERMINAL_TIMEOUT_MS);
    standIn.disarm();
    if (stdout === null) return 'no python3';
    if (stdout.includes('ASKED')) return null;
    return mode === 'pick' ? 'the question never showed within 60 s' : 'the turn never ended within 60 s';
}

// The flags that resume the session a --before turn opened.
async function resumeArgs(run: Run): Promise<string[]>
{
    if (!run.options.before) return [];
    const session = (await print(run, run.options.before, [])).split('\n').map((line) => parseRecord(line)?.['session_id']).find((id) => typeof id === 'string' && id !== '');
    return typeof session === 'string' ? ['--resume', session] : [];
}

async function hookLeg(run: Run): Promise<LegResult>
{
    const settings = run.options.ownHooks ? [] : ['--settings', run.settingsFile];
    if (run.options.pty)
    {
        // the --before prompt is typed into the same terminal session, so a stamp it writes names the session that asks
        const notRun = await terminal(run, settings, 'wait', run.options.before);
        if (notRun !== null) return { notRun };
    }
    else
    {
        const resume = await resumeArgs(run);
        run.standIn.arm();
        await print(run, PROMPT, [...resume, ...settings]);
        run.standIn.disarm();
    }
    return newestAnswer(run.options.acct) ?? { missing: true };
}

async function pickedLeg(run: Run): Promise<LegResult>
{
    const notRun = await terminal(run, [], 'pick', '');
    return notRun === null ? newestAnswer(run.options.acct) ?? { missing: true } : { notRun };
}

const LEG = { hook: { label: 'hook-answered', measure: hookLeg }, picked: { label: 'picked', measure: pickedLeg } } as const;

function legLine(label: string, result: LegResult): string
{
    if ('notRun' in result) return `${label}: NOT RUN (${result.notRun})`;
    if ('missing' in result) return `${label}: no answer row`;
    const shown = result.source === null ? 'none' : typeof result.source === 'string' ? result.source : JSON.stringify(result.source);
    return `${label}: source=${shown} at=${result.at} claude=${result.claude}`;
}

function exitCode({ hook, picked }: Partial<Record<Leg, LegResult>>): number
{
    if (hook && 'source' in hook && opensUser(hook.source)) return EXIT.hookReadsUser;
    if (picked && 'source' in picked && !opensUser(picked.source)) return EXIT.pickedReadsOther;
    return [hook, picked].some((result) => result && 'missing' in result) ? EXIT.noAnswerRow : EXIT.expected;
}

async function measure(argv: readonly string[]): Promise<number>
{
    const options = parseOptions(argv);
    for (const dir of [options.runs, options.acct, options.home, options.project]) fs.mkdirSync(dir, { recursive: true });
    trustProject(options);
    const standIn = createStandIn();
    try
    {
        const run: Run = { options, env: childEnv(options, await listen(standIn.server)), standIn, settingsFile: writeAnswerer(options.runs) };
        const summary: Partial<Record<Leg, LegResult>> = {};
        for (const leg of options.legs)
        {
            const result = await LEG[leg].measure(run);
            summary[leg] = result;
            console.log(legLine(LEG[leg].label, result));
        }
        console.log(JSON.stringify(summary));
        return exitCode(summary);
    }
    finally { standIn.server.close(); }
}

// A failure of the probe has a code of its own, or it would read as a verdict on the host.
async function main(argv: readonly string[]): Promise<number>
{
    try { return await measure(argv); }
    catch (error)
    {
        console.error(`answer-source: nothing measured - ${error instanceof Error ? error.message : String(error)}`);
        return EXIT.notMeasured;
    }
}

process.exitCode = await main(process.argv.slice(2));
