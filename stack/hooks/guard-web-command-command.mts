// The web-command guard's rows, and the process they run in. One entry, two manifest rows, and a third that rides another process:
//   PostToolUse WebFetch, WebSearch, mcp__*  the record row: keep what a web result held, say so on a lure page
//   PreToolUse  Bash, PowerShell, Monitor    the shell row: ask before a critical command, or a stored web line
//   PostToolUse Bash                         the clipboard row: keep what a clipboard reader printed, as a page. It has no row of its own:
//                                            the secret masker's PostToolUse process calls `clipboardFromMasker` below (a PowerShell
//                                            `Get-Clipboard` read is the known miss).
//
// Everything this file reads from its siblings is loaded through `require` in a try, so a missing or broken sibling file
// (an install that lost one) never ends this process with a crash, which Claude Code lets the call pass through on: the
// shell row asks instead, when the raw text of the command holds a downloader, a clipboard reader or a decoder (or an
// encoded PowerShell flag). A state door that throws runs the rows on an idle door; any other throw in `main` ends in
// that ask, never in an exit 1. (guard-web-command.js asks the same where this whole
// file did not load.)
//
// STACK HOOK GATES - they live in hook-prelude.mts, whose header lists them, never inlined in every hook. This is a PROTECTIVE
// guard (hook-prelude.mts PROTECTIVE): `minimal`, a Cursor payload and a repo never set up leave it running; the csv opt-out
// and a copied twin stand it down. Fail-open on purpose for the gates alone - no prelude leaves the guard running.
import fs, { existsSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import type { Block, Payload, ShellOptions, WebIo } from './guard-web-command-types.mts';

const ENTRY_FILE = fileURLToPath(new URL('./guard-web-command.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(ENTRY_FILE);
const require = createRequire(import.meta.url);

type Constants = typeof import('./guard-web-command-constants.mts');
type Lines = typeof import('./guard-web-command-lines.mts');
type Critical = typeof import('./guard-web-command-critical.mts');
type Effects = typeof import('./guard-web-command-effects.mts');
type Prelude = typeof import('./hook-prelude.mts');

// What the shell row still says when its sibling files did not load: the words it reads in the raw text, and its text. Built
// from the constants' own sets where that file loaded; spelled out here (and in guard-web-command.js) for when it did not,
// since it may be the file that is missing. A test holds the spelled-out list to the constants.
const INLINE_WORDS = /(?:^|[^a-z0-9_-])(?:curl|wget|fetch|aria2c|http|https|xh|xhs|irm|iwr|invoke-restmethod|invoke-webrequest|pbpaste|wl-paste|xclip|xsel|get-clipboard|gcb|base64|openssl|frombase64string|encodedcommand)(?![a-z0-9_-])/i;
// A PowerShell line with an encoded-command flag or its short forms (-e, -ec, -en..., -enc...), which the normal path reads and decodes.
const INLINE_ENCODED = /\b(?:powershell|pwsh)(?:\.exe)?\b[^|;&\n]*\s-e(?:c|n[a-z]*)?(?![a-z0-9_-])/i;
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
const effects = (): Effects | null => need(() => require('./guard-web-command-effects.mts') as Effects);
const prelude = (): Prelude | null => need(() => require('./hook-prelude.mts') as Prelude);

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;
const sessionOf = (payload: Payload): string => (typeof payload.session_id === 'string' ? payload.session_id : '');
const commandOf = (payload: Payload): string => (isObject(payload.tool_input) && typeof payload.tool_input.command === 'string' ? payload.tool_input.command : '');
const asBlock = (kind: string, text: string): Block => ({ cls: 'critical', kind, text });
// The prompt's own label (`alfred-code guard-web-command: `) comes from the prelude's guardLabel, so the text carries none.
const said = (c: Constants, note: string, kind: string): string => `${note} (${kind}). ${c.RECOMMENDATION}`;
const storedNote = (c: Constants, source: string): string => `${c.STORED_TEXT_HEAD}${source}${source === c.CLIPBOARD_SOURCE ? c.STORED_CLIPBOARD_TAIL : c.STORED_TEXT_TAIL}`;
const escaped = (word: string): string => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const wordsOf = (c: Constants | null): RegExp => (c === null ? INLINE_WORDS : new RegExp(`(?:^|[^a-z0-9_-])(?:${[...new Set([...c.DOWNLOADERS, ...c.CLIPBOARD_READERS, ...c.DECODER_WORDS, c.PS_ENCODED_FLAG])].map(escaped).join('|')})(?![a-z0-9_-])`, 'i'));
const fallbackBlock = (command: string, c: Constants | null = null): Block | null =>
{
    let words = INLINE_WORDS;
    try { words = wordsOf(c); } catch { /* the spelled-out list stands */ }
    return words.test(command) || INLINE_ENCODED.test(command) ? asBlock('unread', LOAD_FALLBACK) : null;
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

// The shell row: a critical command, else a command that repeats a line this session read from the web, else a command the
// reader could not finish that holds a downloader, clipboard or decoder word. Null lets the call pass.
export function onShell(payload: Payload, io: WebIo, { unread = false }: ShellOptions = {}): Block | null
{
    const command = commandOf(payload);
    try
    {
        const c = constants();
        const l = lines();
        const reader = critical();
        if (c === null || l === null || reader === null) return fallbackBlock(command, c);
        const kind = reader.criticalKind(command);
        if (kind !== null) return asBlock(kind, said(c, c.CRITICAL_TEXT[kind], kind));
        const hit = l.storedHit(command, io.read(sessionOf(payload)));
        if (hit !== null) return asBlock(hit.kind, said(c, storedNote(c, hit.source), hit.kind));
        return unread || reader.unreadRisk(command) ? asBlock(c.UNREAD_KIND, said(c, c.UNREAD_TEXT, c.UNREAD_KIND)) : null;
    }
    catch
    {
        return fallbackBlock(command, constants());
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

// The payload an input holds: its JSON when it parses as an object, else what its head says (the record row's raw scan).
function payloadOf(input: { text: string; oversize: boolean }): Payload | null
{
    if (!input.oversize)
    {
        try
        {
            const parsed: unknown = JSON.parse(input.text);
            if (isObject(parsed) && !Array.isArray(parsed)) return parsed;
        }
        catch { /* a head scan below */ }
    }
    return lines()?.payloadFromHead(input.text) ?? null;
}

// What the call is judged to: the record row's output (PostToolUse), or the shell row's block (PreToolUse). May throw.
function judge(payload: Payload, c: Constants, input: { oversize: boolean }): { out: string; block: Block | null }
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
    if (event === c.EVENT_PRE && c.SHELL_TOOLS.has(tool)) return { out: '', block: onShell(payload, io, { unread: input.oversize }) };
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
    const payload = payloadOf(input);
    if (payload === null) process.exit(0);
    // The judging runs in a try, the exit after it: a throw here (a state door that cannot be read, say) is no exit 1, which lets the
    // call pass. A command that holds a risk word asks, any other call passes silent.
    let out = '';
    let block: Block | null = null;
    try
    {
        // The constants file is the one that did not load: the shell row alone still asks, on the raw words.
        if (c === null) block = payload.hook_event_name === 'PreToolUse' ? fallbackBlock(commandOf(payload)) : null;
        else ({ out, block } = judge(payload, c, input));
    }
    catch
    {
        out = '';
        block = payload.hook_event_name === 'PreToolUse' ? fallbackBlock(commandOf(payload), c) : null;
    }
    if (out !== '') process.stdout.write(out);
    if (block === null) return;
    (globalThis as { BLOCK_DETAIL?: unknown }).BLOCK_DETAIL = { branch: block.kind };
    blockCall(payload, 'critical', block.text);
}

export const ran: Promise<void> | undefined = IS_MAIN ? Promise.resolve().then(main) : undefined;
