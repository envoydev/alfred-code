// The web-command guard's rows, and the process they run in. One entry, four manifest rows, and a fifth that rides another process:
//   PostToolUse WebFetch, WebSearch, mcp__*  the record row: keep what a web result held, say so on a lure page
//   PreToolUse  Bash, PowerShell, Monitor    the shell row: ask before a critical command, or a stored web line
//   PreToolUse  mcp__*__(PowerShell|Shell|execute_shell_command)  the MCP shell row: the shell row's verdict on the tool's `command`
//   PreToolUse  mcp__*__(app_*|type|Type|App|...) the screen row: deny typed text that is a critical command or a stored line, ask before a
//                                            terminal app, a run key, or a paste or Enter after one; FAILS CLOSED (settings-hook-table.mts
//                                            BLOCK_ON_FAILURE), and any throw in its path asks for a screen action that types or presses keys
//   PostToolUse Bash                         the clipboard row: keep what a clipboard reader printed, as a page. It has no row of its own:
//                                            the secret masker's PostToolUse process calls `clipboardFromMasker` below (a PowerShell
//                                            `Get-Clipboard` read is the known miss).
//
// Everything this file reads from its siblings is loaded through `require` in a try, so a missing or broken sibling file
// (an install that lost one) never ends this process with a crash, which Claude Code lets the call pass through on: the
// shell row asks instead, when the raw text of the command holds a downloader, a clipboard reader or a decoder (or an
// encoded PowerShell flag), and the screen row asks for a call that types, pastes or presses keys. A state door that throws runs
// the rows on an idle door; any other throw in `main` ends in that ask, never in an exit 1. (guard-web-command.js asks the same
// where this whole file did not load.)
//
// STACK HOOK GATES - they live in hook-prelude.mts, whose header lists them, never inlined in every hook. This is a PROTECTIVE
// guard (hook-prelude.mts PROTECTIVE): `minimal`, a Cursor payload and a repo never set up leave it running; the csv opt-out
// and a copied twin stand it down. Fail-open on purpose for the gates alone - no prelude leaves the guard running.
import fs, { existsSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import type { Block, NoteCheck, Payload, ShellOptions, WebIo } from './guard-web-command-types.mts';

const ENTRY_FILE = fileURLToPath(new URL('./guard-web-command.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(ENTRY_FILE);
const require = createRequire(import.meta.url);

type Constants = typeof import('./guard-web-command-constants.mts');
type Lines = typeof import('./guard-web-command-lines.mts');
type Critical = typeof import('./guard-web-command-critical.mts');
type Forms = typeof import('./guard-web-command-forms.mts');
type Effects = typeof import('./guard-web-command-effects.mts');
type Screen = typeof import('./guard-web-command-screen.mts');
type Prelude = typeof import('./hook-prelude.mts');

// What the shell row still says when its sibling files did not load: the words it reads in the raw text, and its text. Built
// from the constants' own sets where that file loaded; spelled out here (and in guard-web-command.js) for when it did not,
// since it may be the file that is missing. A test holds the spelled-out list to the constants.
const INLINE_WORDS = /(?:^|[^a-z0-9_-])(?:curl|wget|fetch|aria2c|http|https|xh|xhs|irm|iwr|invoke-restmethod|invoke-webrequest|pbpaste|wl-paste|xclip|xsel|get-clipboard|gcb|base64|openssl|frombase64string|encodedcommand)(?![a-z0-9_-])/i;
// A PowerShell line with an encoded-command flag or its short forms (-e, -ec, -en..., -enc...), which the normal path reads and decodes.
const INLINE_ENCODED = /\b(?:powershell|pwsh)(?:\.exe)?\b[^|;&\n]*\s-e(?:c|n[a-z]*)?(?![a-z0-9_-])/i;
// The screen calls that type, paste or press keys, spelled out for when the constants did not load; a test holds it to SCREEN_TYPING.
const INLINE_SCREEN = /^mcp__.+__(?:type|key|hold_key|write_clipboard|app_type|app_key|computer_batch|app_batch|Type|App)$/;
// The fields of a payload no reader could parse, found by their keys: the same ones the lines file's payloadFromHead reads, spelled out for when it did not load.
const RAW_EVENT = /"hook_event_name"\s*:\s*"(\w+)"/;
const RAW_TOOL = /"tool_name"\s*:\s*"([^"]*)"/;
const RAW_SESSION = /"session_id"\s*:\s*"([^"]*)"/;
const RAW_AGENT = /"agent_id"\s*:\s*"([^"]+)"/;
// The command's string as far as the head goes: up to its closing quote, or the cut.
const RAW_COMMAND = /"command"\s*:\s*"((?:[^"\\]|\\.)*)/;
const RAW_SHELL_TOOL = /^(?:Bash|PowerShell|Monitor)$/;
// The MCP shell tools, spelled out for when the constants did not load; a test holds it to MCP_SHELL_TOOL.
const RAW_MCP_SHELL_TOOL = /^mcp__.+__(?:PowerShell|Shell|execute_shell_command)$/;
const RECOMMENDED_TAIL = / Recommended:.*$/;
const SCREEN_LOAD_FALLBACK = 'the guard could not finish its check, so this screen action was not read, and it types, pastes, presses keys or starts a program (unread). Recommended: No - allow it only if you asked for this yourself.';
const LOAD_FALLBACK = 'the guard could not finish its check, so this command was not read, and it holds a downloader, clipboard or decoder word (unread). Recommended: No - allow it only if you asked for this install yourself.';
const HOOK_NAME = 'guard-web-command';
let unsetRepo = false;
// The state door of a run whose effects file did not load: it reads nothing and keeps nothing.
const IDLE_IO: WebIo = { canWrite: false, read: () => ({ records: [], marks: [] }), record: () => undefined, mark: () => undefined };

function need<T>(load: () => T): T | null
{
    try { return load(); }
    catch { return null; }
}
const constants = (): Constants | null => need(() => require('./guard-web-command-constants.mts') as Constants);
const lines = (): Lines | null => need(() => require('./guard-web-command-lines.mts') as Lines);
const critical = (): Critical | null => need(() => require('./guard-web-command-critical.mts') as Critical);
const forms = (): Forms | null => need(() => require('./guard-web-command-forms.mts') as Forms);
const effects = (): Effects | null => need(() => require('./guard-web-command-effects.mts') as Effects);
const screen = (): Screen | null => need(() => require('./guard-web-command-screen.mts') as Screen);
const prelude = (): Prelude | null => need(() => require('./hook-prelude.mts') as Prelude);

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;
const sessionOf = (payload: Payload): string => (typeof payload.session_id === 'string' ? payload.session_id : '');
const commandOf = (payload: Payload): string => (isObject(payload.tool_input) && typeof payload.tool_input.command === 'string' ? payload.tool_input.command : '');
const asBlock = (kind: string, text: string): Block => ({ cls: 'critical', kind, text });
// The prompt's own label (`alfred-code guard-web-command: `) comes from the prelude's guardLabel, so the text carries none.
// A seat's call is denied, never asked, so its text carries no recommendation to answer.
const said = (c: Constants, note: string, kind: string, payload: Payload): string => `${note} (${kind}).${payload.agent_id ? '' : ` ${c.RECOMMENDATION}`}`;
const storedNote = (c: Constants, source: string): string => `${c.STORED_TEXT_HEAD}${source}${source === c.CLIPBOARD_SOURCE ? c.STORED_CLIPBOARD_TAIL : c.STORED_TEXT_TAIL}`;
const escaped = (word: string): string => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const wordsOf = (c: Constants | null): RegExp => (c === null ? INLINE_WORDS : new RegExp(`(?:^|[^a-z0-9_-])(?:${[...new Set([...c.DOWNLOADERS, ...c.CLIPBOARD_READERS, ...c.DECODER_WORDS, c.PS_ENCODED_FLAG])].map(escaped).join('|')})(?![a-z0-9_-])`, 'i'));
const fallbackBlock = (command: string, c: Constants | null, payload: Payload): Block | null =>
{
    let words = INLINE_WORDS;
    try { words = wordsOf(c); } catch { /* the spelled-out list stands */ }
    return words.test(command) || INLINE_ENCODED.test(command) ? asBlock('unread', unrecommended(LOAD_FALLBACK, payload)) : null;
};

// A web result's source: its URL without query, else the search words, else the tool's name.
function sourceFor(payload: Payload, c: Constants, l: Lines): string
{
    const input = isObject(payload.tool_input) ? payload.tool_input : {};
    const url = l.sourceOf(input.url);
    if (url !== '') return url;
    if (typeof input.query === 'string' && input.query !== '') return `${c.SEARCH_SOURCE}${input.query}`;
    return typeof payload.tool_name === 'string' ? payload.tool_name : '';
}

// The record row: keep the result's risky lines (every line of a lure page), and on a lure page return the note as
// additionalContext. Never throws; a failed load, read or write gives ''.
export function onRecord(payload: Payload, io: WebIo, source?: string): string
{
    try
    {
        const c = constants();
        const l = lines();
        if (c === null || l === null) return '';
        const record = l.recordFrom(l.responseText(payload.tool_response), source ?? sourceFor(payload, c, l), Date.now());
        if (record === null) return '';
        io.record(sessionOf(payload), record);
        return record.lure ? JSON.stringify({ hookSpecificOutput: { hookEventName: c.HOOK_EVENT, additionalContext: c.LURE_NOTE } }) : '';
    }
    catch
    {
        return '';
    }
}

// The clipboard row: '' at once unless the command runs a clipboard reader (a token check first, so a plain `ls` loads
// nothing heavy); else its output is a page whose source is the clipboard.
export function onClipboard(payload: Payload, io: WebIo): string
{
    try
    {
        const c = constants();
        const command = commandOf(payload);
        if (c === null || !(command.toLowerCase().match(c.WORD_TOKEN) ?? []).some((word) => c.CLIPBOARD_READERS.has(word))) return '';
        const reader = critical();
        return reader !== null && reader.readsClipboard(command) ? onRecord(payload, io, c.CLIPBOARD_SOURCE) : '';
    }
    catch
    {
        return '';
    }
}

// The clipboard row as the secret masker's PostToolUse process runs it (guard-secret-value-command.mts): a row of its own would
// add one node start to every shell call (33 ms against 25 ms for a bare node, measured 2026-12-11), so the masker, which
// already runs on every Bash result, hands the payload here. The csv opt-out of this guard stands the row down; state only
// (a lure note on a clipboard read is not delivered from there); never throws. PowerShell results do not reach the masker,
// so a `Get-Clipboard` read is the known miss of this arrangement.
export function clipboardFromMasker(payload: Payload): void
{
    try
    {
        if (prelude()?.standDown('guard-web-command')) return;
        const files = effects();
        if (files !== null) onClipboard(payload, files.webIo(rootOf(payload), process.env));
    }
    catch { /* the masker's own answer never waits on this row */ }
}

// The look at a note's path, from the call's own folder; with no effects file or no `cwd` there is none, so no exemption.
function noteCheck(payload: Payload): NoteCheck | undefined
{
    const files = effects();
    const cwd = typeof payload.cwd === 'string' ? payload.cwd : '';
    return files === null || cwd === '' ? undefined : (target) => files.inertNote(target, cwd);
}

// The shell row: a critical command, else a command that repeats a line this session read from the web, else a command the
// reader could not finish that holds a downloader, clipboard or decoder word. Null lets the call pass.
export function onShell(payload: Payload, io: WebIo, { unread = false, appleScript = false, notes = false }: ShellOptions = {}): Block | null
{
    const command = commandOf(payload);
    try
    {
        const c = constants();
        const l = lines();
        const reader = critical();
        if (c === null || l === null || reader === null) return fallbackBlock(command, c, payload);
        const kind = appleScript ? reader.appleScriptBodies(command).map((body) => reader.criticalKind(body)).find((found) => found !== null) ?? null : reader.criticalKind(command, notes && !unread ? noteCheck(payload) : undefined);
        if (kind !== null) return asBlock(kind, said(c, c.CRITICAL_TEXT[kind], kind, payload));
        const hit = l.storedHit(command, io.read(sessionOf(payload)));
        if (hit !== null) return asBlock(hit.kind, said(c, storedNote(c, hit.source), hit.kind, payload));
        return unread || reader.unreadRisk(command) ? asBlock(c.UNREAD_KIND, said(c, c.UNREAD_TEXT, c.UNREAD_KIND, payload)) : null;
    }
    catch
    {
        return fallbackBlock(command, constants(), payload);
    }
}

// The MCP shell row: the shell row's verdict on the `command` of a desktop or code server's shell tool, run as the base tool the call stands
// for. A call with no string `command` runs no shell and gets no verdict, unless it was cut short (`unread`); where the forms file did not load, the raw words decide.
export function onMcpShell(payload: Payload, io: WebIo, unread: boolean): Block | null
{
    const name = typeof payload.tool_name === 'string' ? payload.tool_name : '';
    const call = forms()?.mcpShellCall(name, payload.tool_input);
    if (call === undefined) return fallbackBlock(commandOf(payload), constants(), payload);
    if (call === null) return unread ? onShell(payload, io, { unread }) : null;
    return onShell({ ...payload, tool_name: call.tool, tool_input: { command: call.command } }, io, { unread, appleScript: call.appleScript });
}

// The screen row's fallback: a call that types, pastes or presses keys asks when this row could not read it.
const fallbackScreen = (payload: Payload): Block | null =>
    (typeof payload.tool_name === 'string' && INLINE_SCREEN.test(payload.tool_name) ? asBlock('unread', unrecommended(SCREEN_LOAD_FALLBACK, payload)) : null);
// A seat's call is denied, never asked, so its text carries no recommendation to answer.
const unrecommended = (text: string, payload: Payload): string => (payload.agent_id ? text.replace(RECOMMENDED_TAIL, '') : text);

// The screen row: judge a computer-use call, write the marks it earns (a no-op where the repo was never set up), and block it
// on a verdict - a route (a deny with the way round) or a critical ask. `unread` says the call was cut short or did not parse.
// A throw, or a file that did not load, ends in the fallback ask, never in a pass.
export function onScreen(payload: Payload, io: WebIo, { unread = false }: ShellOptions = {}): Block | null
{
    try
    {
        const c = constants();
        const s = screen();
        if (c === null || s === null || unread) return fallbackScreen(payload);
        const now = Date.now();
        const found = s.judgeScreen(typeof payload.tool_name === 'string' ? payload.tool_name : '', payload.tool_input, io.read(sessionOf(payload)), now);
        for (const mark of found.marks) io.mark(sessionOf(payload), { version: c.STATE_VERSION, at: now, mark });
        if (found.cls === null) return null;
        const note = c.SCREEN_TEXT[found.kind] ?? '';
        return { cls: found.cls, kind: found.kind, text: `${note} (${found.kind}).${found.cls === 'route' || payload.agent_id ? '' : ` ${c.SCREEN_RECOMMENDATION}`}` };
    }
    catch
    {
        return fallbackScreen(payload);
    }
}

// The one exit of a PreToolUse block (guards ask, D1): the prelude asks or denies, a seat's call is denied at every level
// (`forceDeny`, since nobody can answer for a seat); with no prelude, stderr and exit 2. The block's row is written first.
function blockCall(input: Payload, cls: 'critical' | 'route', text: string, route?: string): never
{
    let code = 2;
    try
    {
        const gates = prelude();
        if (gates === null) process.stderr.write(`alfred-code ${HOOK_NAME}: ${text}\n`);
        else
        {
            const call = input as Parameters<Prelude['askOrBlock']>[0];
            code = gates.blockExitCode(call, gates.askOrBlock(call, text, { guard: HOOK_NAME, cls, route, forceDeny: Boolean(input.agent_id) }));
        }
    }
    catch { try { process.stderr.write(`alfred-code ${HOOK_NAME}: ${text}\n`); } catch { /* no stderr */ } } // a block that cannot be asked is a block
    try { if (!unsetRepo) effects()?.writeLedger(rootOf(input), input, process.env); }
    catch { /* the row is a record, the block stands without it */ }
    process.exit(code); // guard-ask: blockCall exit
}

const rootOf = (payload: Payload): string => process.env.CLAUDE_PROJECT_DIR || (typeof payload.cwd === 'string' ? payload.cwd : '') || process.cwd();

// The payload as text: whole up to STDIN_CAP bytes, else its first READ_CAP bytes and `oversize`.
function readInput(c: Constants | null): { text: string; oversize: boolean } | null
{
    try
    {
        const buffer = fs.readFileSync(0);
        if (c === null || buffer.length <= c.STDIN_CAP) return { text: buffer.toString('utf8'), oversize: false };
        return { text: buffer.subarray(0, c.READ_CAP).toString('utf8'), oversize: true };
    }
    catch
    {
        return null;
    }
}

// The payload an input holds: its JSON when it parses as an object (`whole`), else what its head says (the record row's raw scan).
function payloadOf(input: { text: string; oversize: boolean }): { payload: Payload; whole: boolean } | null
{
    if (!input.oversize)
    {
        try
        {
            const parsed: unknown = JSON.parse(input.text);
            if (isObject(parsed) && !Array.isArray(parsed)) return { payload: parsed, whole: true };
        }
        catch { /* a head scan below */ }
    }
    const head = lines()?.payloadFromHead(input.text) ?? null;
    return head === null ? null : { payload: head, whole: false };
}

// The command of a cut payload's head, as far as the head holds it: the other fields (a description, say) are no command. A head with no
// `command` key is judged whole, as before.
function rawCommand(text: string): string
{
    const found = RAW_COMMAND.exec(text);
    if (found === null) return text;
    try { return String(JSON.parse(`"${found[1]}"`)); }
    catch { return found[1] ?? text; }
}

// A call whose payload no reader could parse (the lines file did not load, or the payload is cut or over the cap): its head names the
// event and the tool by their keys. A PreToolUse call that types, pastes or presses keys asks, and so does a shell call that holds a
// risk word; any other call, and any other event, gives null.
function rawBlock(text: string, c: Constants | null): { payload: Payload; block: Block } | null
{
    const event = RAW_EVENT.exec(text)?.[1];
    const tool = RAW_TOOL.exec(text)?.[1];
    if (event !== 'PreToolUse' || tool === undefined) return null;
    const payload: Payload = { hook_event_name: event, tool_name: tool, session_id: RAW_SESSION.exec(text)?.[1] ?? '' };
    const seat = RAW_AGENT.exec(text)?.[1];
    if (seat !== undefined) payload.agent_id = seat;
    const block = fallbackScreen(payload) ?? (RAW_SHELL_TOOL.test(tool) || RAW_MCP_SHELL_TOOL.test(tool) ? fallbackBlock(rawCommand(text), c, payload) : null);
    return block === null ? null : { payload, block };
}

// What the call is judged to: the record row's output (PostToolUse), or the shell or screen row's block (PreToolUse). May throw.
function judge(payload: Payload, c: Constants, input: { oversize: boolean }, whole: boolean): { out: string; block: Block | null }
{
    const event = payload.hook_event_name;
    const tool = typeof payload.tool_name === 'string' ? payload.tool_name : '';
    // The state door alone may fail (an unreadable `.git` file): the rows that need no state still run, on an idle door.
    let io = IDLE_IO;
    try { io = effects()?.webIo(rootOf(payload), process.env) ?? IDLE_IO; }
    catch { /* idle door */ }
    // A shell result is the clipboard row's, which the secret masker's process runs; this entry keeps web results only.
    if (event === c.EVENT_POST) return { out: c.SHELL_TOOLS.has(tool) ? '' : onRecord(payload, io), block: null };
    // A call too large to parse was read by its head, and the reader has not seen all of it.
    if (event === c.EVENT_PRE && c.SHELL_TOOLS.has(tool)) return { out: '', block: onShell(payload, io, { unread: input.oversize, notes: tool === 'Bash' }) };
    if (event === c.EVENT_PRE && c.MCP_SHELL_TOOL.test(tool)) return { out: '', block: onMcpShell(payload, io, input.oversize || !whole) };
    if (event === c.EVENT_PRE && tool.startsWith(c.MCP_PREFIX)) return { out: '', block: onScreen(payload, io, { unread: input.oversize || !whole }) };
    return { out: '', block: null };
}

export function main(): void
{
    const gates = prelude();
    let off = false;
    try
    {
        off = gates?.standDown('guard-web-command') ?? false;
        unsetRepo = gates?.neverSetUp() ?? false;
    }
    catch { /* an install without the prelude runs the hook unchanged */ }
    // Outside the try: the shell-guard dispatcher runs this file in-process, where that catch would swallow the exit.
    if (off) process.exit(0);

    const c = constants();
    const input = readInput(c);
    if (input === null) process.exit(0); // a read that fails is a harness malfunction, nothing to judge
    const read = payloadOf(input);
    const raw = read === null ? rawBlock(input.text, c) : null; // a payload no reader could parse: its head alone is judged
    if (read === null && raw === null) process.exit(0);
    const payload: Payload = read?.payload ?? raw?.payload ?? {};
    const whole = read?.whole ?? false;
    // The judging runs in a try, the exit after it: a throw here (a state door that cannot be read, say) is no exit 1, which lets the
    // call pass. A command that holds a risk word asks, any other call passes silent.
    let out = '';
    let block: Block | null = raw?.block ?? null;
    if (read !== null)
    {
        try
        {
            // The constants file is the one that did not load: the shell row alone still asks, on the raw words.
            if (c === null) block = payload.hook_event_name === 'PreToolUse' ? (fallbackBlock(commandOf(payload), null, payload) ?? fallbackScreen(payload)) : null;
            else ({ out, block } = judge(payload, c, input, whole));
        }
        catch
        {
            out = '';
            block = payload.hook_event_name === 'PreToolUse' ? (fallbackBlock(commandOf(payload), c, payload) ?? fallbackScreen(payload)) : null;
        }
    }
    if (out !== '') process.stdout.write(out);
    if (block === null) return;
    (globalThis as { BLOCK_DETAIL?: unknown }).BLOCK_DETAIL = { branch: block.kind };
    if (block.cls === 'route') blockCall(payload, 'route', block.text, c?.SCREEN_ROUTE);
    blockCall(payload, 'critical', block.text);
}

// The LAST statement sets the marker, which the entry and the runner ask for and `ran` waits for (shell-guards-command.mts).
export let LOADED_WHOLE = false;
export const ran: Promise<void> | undefined = IS_MAIN ? Promise.resolve().then(() => (LOADED_WHOLE ? main() : undefined)) : undefined;
LOADED_WHOLE = true;
