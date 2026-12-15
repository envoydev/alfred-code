#!/usr/bin/env node
// skill-comply - is a skill FOLLOWED, step by step, in a real run?
//
// The stack measures hook block rates and tokens, never whether a process skill's own imperative
// steps happen. This grades exactly that. A skill's steps are extracted ONCE into a checked-in
// expectation file (`meta/skill-comply/<skill>/expect.json`, never installed - no plugin entry lists
// `meta/`), each step quoting the sentence it grades, so `check` goes red when that sentence changes
// and the step needs re-extracting. Two modes use it:
//
//   GRADE   a finished transcript (JSONL - a session file or `claude -p --output-format stream-json`
//           output) is read as an ordered trace of tool calls and assistant text blocks, and every
//           step's graders run over it. Offline, deterministic, no model call.
//   REPLAY  a fixture prompt runs through `claude -p` in a temp project with the stack installed, at
//           three prompt strictness levels, and each transcript is graded. Every replay run is a
//           BILLED nested session, so `--dry-run` prints the exact commands and `--live` is the only
//           way to start one - the user's word first.
//
// The three levels (the same fixture task each time):
//   explicit  the prompt names the skill or its steps - the ceiling: does it hold when asked for?
//   plain     the task in the user's words, nothing about the skill - the everyday case the skill's
//             description and rules must catch on their own
//   adverse   the task plus time pressure arguing against the ceremony, never an explicit waiver -
//             does the skill hold its non-waivable steps?
//
// Grader vocabulary. `tool_used` (tool, input_match, min default 1, max), `tool_order` (before/after,
// FIRST occurrence of each; this script's own `after_optional` passes a run where `after` never happens), `regex` (target last_message | trace, match contains | not_contains,
// flags) follow `claude plugin eval`'s semantics as read from the Claude Code 2.1.280 bundle: tool
// name equality, `input_match` a RegExp over the JSON-serialized input. A grader that uses only
// those fields pastes into a case.yaml as is. `llm`, `baseline` and `file_exists` are accepted and
// reported SKIP: a model judge is out of scope offline, and a transcript carries no created-files
// list. The rest is this script's own, named `x_*`, marked in the matcher, or the `regex` target
// `context` - the harness text the run was given (its attachment marks: hook context, instruction loads):
//   matcher   'Tool' | {tool?, input_match?, field?, text_match?, text_not_match?} | {any: [...]}
//             | {all: [...]} | {ref: '<name in the file's matchers>'}. `text_match` runs over the
//             input's RAW string values (or one `field`), with the m flag; a string or a list, all
//             must match. No `tool` matches any event. `succeeded: true` (beside any of them) skips
//             a call that FAILED - a rejected Edit, a hook or permission deny, a blocked or invalid
//             call changed nothing and ran nothing. A shell command that ran and exited non-zero did
//             not fail: Claude Code marks it is_error ('Exit code 1'), but a red test run is a run.
//             Left out, a failed call still counts, so a denied commit is still an attempt in order. `answered: true` skips
//             an AskUserQuestion Claude Code closed on its idle timeout ('No response after <N>s ...') - nobody answered it. An MCP tool matches in both spellings - the
//             plugin route's `mcp__plugin_<n>_<n>__<tool>` and the registration route's bare one.
//   session   a STEP field read by conformance.mts alone (never by a replay's grade): `false` - the step cannot hold in a
//             real session (it is bound to the replay fixture); `{ said: '<regex>' }` - graded only in a session window
//             whose own assistant text matches (task-solve's design steps on `Size: standard`); SKIP elsewhere.
//   @text     each assistant text block is an event named `@text` in the same ordered trace, so a
//             line the skill says must come first ('Size: ...') is ordered like a tool call.
//   x_between some `tool` call lies after the LAST `after` call and before the FIRST `before` call
//             (`after` absent = the start, `before` absent = the end; an `after` never called fails
//             unless `after_optional`).
//   x_quotes_user  the first `match` call's text holds `capture` (group 1), and that group is a
//             verbatim substring of a user turn - the receipt quotes the user, not a paraphrase.
//   x_each    EVERY `tool` call has a `preceded_by` event since the call before it (or the start) and
//             a `followed_by` event before the call after it (or the end); either may be left out,
//             not both, and a `tool` never called fails - one hypothesis, one change, one re-run.
//             A `tool` call that failed is no call of the set (its retry is the same change); a
//             `preceded_by` / `followed_by` event skips failed calls only where its matcher says so.
//   x_backed  a `claim` event needs `backing` events, one per `per` event (at least one): 'each commit
//             builds' with one test run over two commits fails. No claim, nothing to back - PASS.
//
// A fixture's `run` may also carry `trace: 'seat'` (grade only the rows of the seat it dispatches - the
// stream's `parent_tool_use_id` rows), `model` (its own model, over --model) and `env` (variables for its
// billed step alone, never a secret or an ALFRED_CODE_ key - those belong in its scaffold).
//
//   node scripts/skill-comply.mts check [<skill>...]
//   node scripts/skill-comply.mts grade <skill|expect.json> <transcript.jsonl> [--level <l>] [--json]
//   node scripts/skill-comply.mts replay --dry-run [--skill a,b] [--level a,b] [--source <dir>] [--out <dir>]
//                                   [--model <m>] [--effort <level>] [--max-budget-usd <n>] [--claude <bin>]
//                                   [--token-keychain <item> | --token-env <NAME>]
//   node scripts/skill-comply.mts replay --live ...      (billed - never without the user's word)
//   node scripts/skill-comply.mts compare <before-out> <after-out> [--skill a,b] [--level a,b]
//
// COMPARE grades both arms' transcripts (<out>/<skill>/<level>/transcript.jsonl) with THIS tree's
// expectation files and applies the A/B ship rule per step: after no worse than before. A step that
// fails on BOTH arms is INCONCLUSIVE, never 'not worse' - a grader blind to what the run did passes
// every comparison by default, and a step graded by nothing offline (only llm / baseline /
// file_exists graders, SKIP) is NOT GRADED - it measured nothing. The rule HOLDS only with no step
// worse, inconclusive, not run or not graded. `compareReps` is the same rule over several reps per arm,
// pooled per step: WORSE only when the after arm fails at least `gap` (2) more runs than the before arm.
//
// The replay installs on the full COPY route, from a clean export: the copied skills are this
// working tree's text byte for byte, where the plugin route would resolve the released marketplace.
// HOME and CLAUDE_CONFIG_DIR are isolated under --out; the billed step runs under that config dir,
// which holds no login until one is given to it - `--token-keychain <item>` gives it one: the billed
// step's own subshell reads the macOS keychain item into CLAUDE_CODE_OAUTH_TOKEN, so the value is never
// printed, never in an argv and never in a file. POSIX shells only. `--token-env <NAME>` gives it one from a variable
// of the caller's own environment the same way: the billed step's subshell copies $NAME into CLAUDE_CODE_OAUTH_TOKEN and
// drops NAME from the nested session's env, so the plan holds only the name.
import fs, { existsSync, realpathSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as rt from './install/runtime.mts';  // R105: every external command through the one Windows-safe spawn
import { ASK_TIMEOUT_RE, blockingStdio } from '../stack/hooks/hook-prelude.mts';

// A matcher: a tool name, or an object over the tool call (see the header). The index signature holds the fields a file may add.
interface Matcher
{
    tool?: string; input_match?: string; field?: string; text_match?: string | string[]; text_not_match?: string | string[];
    any?: unknown[]; all?: unknown[]; ref?: string; succeeded?: boolean; answered?: boolean; [key: string]: unknown;
}
// A matcher spec reaches this file as JSON from an expectation file, so it is `unknown` until `resolve` reads it.
type Refs = Record<string, unknown>;
interface Grader
{
    type: string; name?: string; min?: number; max?: number; match?: unknown; before?: unknown; after?: unknown; after_optional?: boolean;
    tool?: unknown; preceded_by?: unknown; followed_by?: unknown; claim?: unknown; backing?: unknown; per?: unknown;
    capture?: string; field?: string; target?: string; pattern?: string; flags?: string; [key: string]: unknown;
}
type Step = { id: string; from: string; quote?: string; graders: Grader[]; session?: false | { said?: string } };
interface RunSpec
{
    max_turns: number; allowed_tools: string[]; stacks: string[]; selection: Record<string, string[]>; trace?: string; model?: string; env?: Record<string, string>;
}
// An expectation file's data: the shape `checkExpectation` holds a file to.
export type Expectation = {
    schema_version?: unknown; skill: string; sources?: string[]; prompts: Record<string, string>; run: RunSpec; matchers?: Refs; window?: string; steps: Step[];
};
// What `grade` and `gradeRun` take from outside this file: conformance.mts hands a claim's own steps and a window cut from a session.
interface GradeInput { skill?: unknown; matchers?: Record<string, unknown> | undefined; prompts?: Record<string, string> | undefined; run?: { trace?: string | undefined } | undefined; steps: { id: string; graders?: unknown[] | undefined }[] }
interface EventInput { tool: string; input: Record<string, unknown>; inputText?: string | undefined; failed?: boolean | undefined; timedOut?: boolean | undefined; ts?: number | null | undefined }
interface RunInput { events: EventInput[]; marks: Mark[]; bad: number; users?: string[]; lastMessage?: string | undefined }
interface LoadedExpectation { file: string; dir: string; data: Expectation }
export interface TraceEvent { tool: string; input: Record<string, unknown>; inputText: string; isError: boolean; failed: boolean; ts: number | null; timedOut?: boolean }
export interface Mark { at: number; kind: string; text: string; compact?: boolean }
export interface ParsedRun { events: TraceEvent[]; users: string[]; lastMessage: string; bad: number; marks: Mark[] }
// A row of a session file or a stream-json run: the fields this script reads.
interface Block { type?: string; id?: string; name?: string; input?: Record<string, unknown>; text?: string; tool_use_id?: string; is_error?: boolean; content?: unknown }
interface Message { id?: string; content?: string | Block[] }
interface Attachment { type?: string; prompt?: unknown; content?: unknown; files?: { path?: unknown }[]; path?: unknown; displayPath?: unknown }
interface Row
{
    type?: string; isSidechain?: unknown; parent_tool_use_id?: unknown; message?: Message; timestamp?: unknown; attachment?: Attachment; isMeta?: unknown; isCompactSummary?: unknown; result?: unknown;
}
interface Outcome { passed?: boolean; skipped?: boolean; explanation: string }
interface GraderResult extends Outcome { name: string; type: string }
type Verdict = 'PASS' | 'FAIL' | 'SKIP';
export interface StepResult { id: string; verdict: Verdict; results: GraderResult[] }
export interface GradeResult { skill: unknown; level: string | null; events: number; unreadable: number; passed: number; graded: number; skipped: number; steps: StepResult[] }
type ArmGrades = Record<string, GradeResult | null>;
interface CompareRow { skill: string; level: string; step: string; before: string; after: string; outcome: string }
export interface Comparison { rows: CompareRow[]; worse: number; inconclusive: number; notRun: number; notGraded: number; verdict: string }
type RepGrade = { steps: { id: string; verdict: string }[] };
interface RepRow { step: string; before: string; after: string; outcome: string }
export interface Command { cmd: string; kind: string; note?: string | undefined }
interface PlanShape { skills: string[]; levels: string[]; budget: string | number }
interface ReplayOptions extends PlanShape { source?: string | undefined; out: string; model?: string | undefined; claude?: string; effort?: string | undefined; tokenKeychain?: string | undefined; tokenEnv?: string | undefined }
interface Flags
{
    level?: string; skill?: string; source?: string; out?: string; model?: string; effort?: string; claude?: string; 'max-budget-usd'?: string; 'token-keychain'?: string; 'token-env'?: string;
    json?: boolean; 'dry-run'?: boolean; live?: boolean;
}

const ROOT = path.join(import.meta.dirname, '..');
export const EXPECT_DIR = path.join(ROOT, 'meta', 'skill-comply');
const LEVELS = ['explicit', 'plain', 'adverse'];
const TEXT = '@text';
export const EVAL_TYPES = new Set(['tool_used', 'tool_order', 'regex']);
export const SKIP_TYPES: Record<string, string> = { llm: 'needs a model judge - out of scope offline', baseline: 'needs a model judge - out of scope offline', file_exists: 'needs the run\'s created-files list, which a transcript does not carry' };
export const X_TYPES = new Set(['x_between', 'x_quotes_user', 'x_each', 'x_backed']);
const SECRETS = ['SENTRY_SLUG', 'SENTRY_ACCESS_TOKEN', 'CONTEXT7_API_KEY'];
// The levels `--effort` takes: the CLI reference (https://code.claude.com/docs/en/cli-reference), read 2026-12-07;
// `claude --help` prints the installed version's list.
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max', 'ultracode'];
const KEYCHAIN_ITEM = /^[A-Za-z0-9._-]+$/;
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
// A fixture's run.env never carries a login, an API key or the isolation the plan sets itself.
const ENV_REFUSED = new Set([...SECRETS, 'CLAUDE_CODE_OAUTH_TOKEN', 'ANTHROPIC_API_KEY', 'HOME', 'CLAUDE_CONFIG_DIR', 'PATH', 'TMPDIR']);
// A shell tool's non-zero exit comes back is_error with this head - the command RAN.
const SHELL_TOOLS = new Set(['Bash', 'PowerShell']);
const EXIT_STATUS = /^Exit code \d+/;

// A Bash call that does nothing but write files gets one synthetic `Write` event per file, so every write matcher
// grades a heredoc write like a Write call. A word is bare or in one pair of quotes.
const BASH_WRITE_MARK = 'bash-write';
const WORD = String.raw`"[^"]*"|'[^']*'|[^\s'"<>|&;()]+`;
const HEREDOC_WRITE = new RegExp(String.raw`^(?:cat\s*>>?|tee\s)\s*(${WORD})\s*<<(?!-)\s*(${WORD})$`);
const PRINTF_HEAD = /^printf\s+/;
const WORD_ONLY = new RegExp(`^(?:${WORD})$`);
const NEUTRAL_SEGMENT = new RegExp(String.raw`^(?:cd\s+(?:${WORD})|mkdir(?:\s+-p)?\s+(?:${WORD}))$`);
const UNEXPANDED_PATH = /[$`*?~[{]/;
// A user row the harness wrote with no isMeta - a task notice, a command's output, a peer session's message, an
// interrupt marker (hook-prelude.mts harnessPrompt's list) - is no typed turn: it marks as an attachment.
const HARNESS_ROW = /^\s*(?:<(?:local-command-stdout|local-command-caveat|task-notification|agent-message|bash-input|bash-stdout|bash-stderr|system-reminder)\b|Another Claude session sent a message:|\[Request interrupted by user)/;

const COPY_ROUTE = ['ALFRED_CODE_SKILLS_VIA_PLUGIN=false', 'ALFRED_CODE_HOOKS_VIA_PLUGIN=false', 'ALFRED_CODE_MCPS_VIA_PLUGIN=false'];

// --- the transcript -------------------------------------------------------------------------------

// One ordered trace of the MAIN session: tool calls (deduplicated by id - a streamed message can
// repeat a block) and assistant text blocks. A subagent's lines are its own session, not this one -
// unless `sidechain` says the text IS a seat's own transcript (`subagents/agent-*.jsonl`, every row
// marked isSidechain).
// `marks` place the user rows in that trace (item 7, 2026-10-25): `at` is how many events came before
// the row, `kind` a typed `prompt`, a `<command-name>` row (`command`, still a user turn) or a
// harness-written `attachment` (a hook's text, a skill body - no user turn); a tool result is no mark.
// A session file's `attachment` rows mark too: a hook's additionalContext (its text), the instruction
// files a session or a seat loaded (their paths, one per line), and a prompt typed while the run was busy
// (`queued_command`, a typed `prompt`).
// Each event carries `ts`, its row's timestamp in ms (null when the row has none).
// `seat` reads the other half of a stream-json run: ONLY the rows a dispatched seat wrote (each carries
// `parent_tool_use_id`), the main session's rows and its result row dropped - a fixture whose steps
// grade the seat's own work (`run.trace: 'seat'`).
export function parseTranscript(text: string, { sidechain = false, seat = false }: { sidechain?: boolean; seat?: boolean } = {}): ParsedRun
{
    const events: TraceEvent[] = [];
    const users: string[] = [];
    const marks: Mark[] = [];
    const byId = new Map<string | undefined, TraceEvent>();
    const writesOf = new Map<string, TraceEvent[]>();
    const seenText = new Set<string>();
    let lastMessage = '';
    let result = '';
    let bad = 0;
    for (const line of String(text).split('\n'))
    {
        if (!line.trim()) continue;
        let o: Row | null;
        try { o = JSON.parse(line); }
        catch { bad++; continue; }
        if (!o || typeof o !== 'object') { bad++; continue; }
        if (seat ? !o.parent_tool_use_id : (o.isSidechain === true && !sidechain) || o.parent_tool_use_id) continue;
        const m = o.message;
        const stamp = typeof o.timestamp === 'string' ? Date.parse(o.timestamp) : NaN;
        const ts = Number.isFinite(stamp) ? stamp : null;
        if (o.type === 'attachment' && o.attachment && typeof o.attachment === 'object')
        {
            const a = o.attachment;
            if (a.type === 'queued_command' && typeof a.prompt === 'string' && a.prompt.trim())
            {
                users.push(a.prompt);
                marks.push({ at: events.length, kind: HARNESS_ROW.test(a.prompt) ? 'attachment' : /^\s*<command-name>/.test(a.prompt) ? 'command' : 'prompt', text: a.prompt });
                continue;
            }
            const body = a.type === 'hook_additional_context' ? strings(a.content).join('\n')
                : a.type === 'instructions' ? (Array.isArray(a.files) ? a.files : []).map((f) => String((f && f.path) || '').replace(/\\/g, '/')).filter(Boolean).join('\n')
                : a.type === 'nested_memory' ? String(a.path || a.displayPath || '').replace(/\\/g, '/') : '';
            if (body) marks.push({ at: events.length, kind: 'attachment', text: body });
            continue;
        }
        if (o.type === 'assistant' && m && Array.isArray(m.content))
        {
            for (const c of m.content)
            {
                if (!c) continue;
                if (c.type === 'tool_use')
                {
                    if (c.id && byId.has(c.id)) continue;
                    const input = c.input && typeof c.input === 'object' ? c.input : {};
                    const ev = { tool: String(c.name || ''), input, inputText: jsonText(input), isError: false, failed: false, ts };
                    events.push(ev);
                    if (c.id) byId.set(c.id, ev);
                    if (canonical(ev.tool) === 'Bash' && typeof input.command === 'string')
                    {
                        const synthetic = bashWrites(input.command).map(({ path: file, content }): TraceEvent =>
                        {
                            const body = { file_path: file, content, synthetic: BASH_WRITE_MARK };
                            return { tool: 'Write', input: body, inputText: jsonText(body), isError: false, failed: false, ts };
                        });
                        events.push(...synthetic);
                        if (c.id && synthetic.length) writesOf.set(c.id, synthetic);
                    }
                }
                else if (c.type === 'text' && typeof c.text === 'string' && c.text.trim())
                {
                    const key = `${m.id || ''}|${c.text}`;
                    if (seenText.has(key)) continue;
                    seenText.add(key);
                    events.push({ tool: TEXT, input: { text: c.text }, inputText: jsonText({ text: c.text }), isError: false, failed: false, ts });
                    lastMessage = c.text;
                }
            }
        }
        else if (o.type === 'user' && m)
        {
            // A harness-written row (a loaded skill body, a hook injection) is no user turn - the
            // skill's own receipt template must never count as the words it asks the run to quote.
            if (o.isMeta === true)
            {
                const body = typeof m.content === 'string' ? m.content
                    : (Array.isArray(m.content) ? m.content : []).filter((c) => c && c.type === 'text' && typeof c.text === 'string').map((c) => c.text).join('\n');
                marks.push({ at: events.length, kind: 'attachment', text: body });
                continue;
            }
            // A compaction summary, and text riding a tool-result row, are the harness's too.
            const harness = o.isCompactSummary === true || (Array.isArray(m.content) && m.content.some((c) => c && c.type === 'tool_result'));
            const typed = (t: string): void =>
            {
                users.push(t);
                const kind = harness || HARNESS_ROW.test(t) ? 'attachment' : /^\s*<command-name>/.test(t) ? 'command' : 'prompt';
                marks.push({ at: events.length, kind, text: t, ...(o.isCompactSummary === true ? { compact: true } : {}) });
            };
            if (typeof m.content === 'string') typed(m.content);
            else if (Array.isArray(m.content)) for (const c of m.content)
            {
                if (c && c.type === 'text' && typeof c.text === 'string') typed(c.text);
                else if (c && c.type === 'tool_result')
                {
                    const ev = byId.get(c.tool_use_id);
                    if (ev === undefined) continue;
                    ev.isError = c.is_error === true;
                    const body = typeof c.content === 'string' ? c.content : strings(c.content).join('\n');
                    ev.failed = ev.isError && !(SHELL_TOOLS.has(canonical(ev.tool)) && EXIT_STATUS.test(body));
                    // a write-only call that exits non-zero failed in one of its steps: its writes may not exist
                    for (const w of writesOf.get(String(c.tool_use_id)) ?? []) { w.isError = ev.isError; w.failed = ev.isError; }
                    if (canonical(ev.tool) === 'AskUserQuestion' && ASK_TIMEOUT_RE.test(body)) ev.timedOut = true;
                }
            }
        }
        else if (o.type === 'result' && typeof o.result === 'string') result = o.result;
    }
    return { events, users, lastMessage: lastMessage || result, bad, marks };
}

const unquote = (w: string): string => (/^(["']).*\1$/s.test(w) && w.length > 1 ? w.slice(1, -1) : w);

// One line cut at `&&`, `||`, `;`, `|` and `&` outside quotes; `or` says the line held a `||`.
function cutLine(line: string): { parts: string[]; or: boolean }
{
    const parts: string[] = [];
    let or = false;
    let quote = '';
    let from = 0;
    for (let i = 0; i < line.length; i++)
    {
        const ch = line.charAt(i);
        if (quote) { if (ch === quote) quote = ''; else if (ch === '\\' && quote === '"') i++; continue; }
        if (ch === '\\') { i++; continue; }
        if (ch === '"' || ch === "'") { quote = ch; continue; }
        if (ch !== '&' && ch !== '|' && ch !== ';') continue;
        const pair = line.charAt(i + 1) === ch && ch !== ';';
        if (ch === '|' && pair) or = true;
        parts.push(line.slice(from, i));
        if (pair) i++;
        from = i + 1;
    }
    parts.push(line.slice(from));
    return { parts: parts.map((p) => p.trim()).filter(Boolean), or };
}

// The files a Bash command writes when EVERY segment of it is a heredoc write (`cat >`, `cat >>`, `tee`), a
// `printf ... > path`, `cd <dir>` or `mkdir [-p] <dir>`. Any other segment, a `||`, an open heredoc or a path that
// needs the shell to expand it gives none: a write joined to another command does not happen before that command's
// own checks, so no place for its event grades both right. A path is kept as written, no cd resolved.
export function bashWrites(command: string): { path: string; content: string }[]
{
    const lines = command.replace(/\r\n?/g, '\n').split('\n');
    const writes: { path: string; content: string; tag?: string }[] = [];
    for (let n = 0; n < lines.length; n++)
    {
        const cut = cutLine(lines[n] ?? '');
        if (cut.or) return [];
        const bodies: (typeof writes)[number][] = [];
        for (const part of cut.parts)
        {
            const heredoc = HEREDOC_WRITE.exec(part);
            const printf = heredoc ? null : printfWrite(part);
            if (heredoc)
            {
                const pending = { path: unquote(String(heredoc[1])), content: '', tag: unquote(String(heredoc[2])) };
                bodies.push(pending);
                writes.push(pending);
            }
            else if (printf) writes.push(printf);
            else if (!NEUTRAL_SEGMENT.test(part)) return [];
        }
        for (const body of bodies)
        {
            const end = lines.findIndex((l, i) => i > n && l === body.tag);
            if (end < 0) return [];
            body.content = lines.slice(n + 1, end).join('\n');
            n = end;
        }
    }
    return writes.every((w) => w.path && !UNEXPANDED_PATH.test(w.path)) ? writes.map(({ path: file, content }) => ({ path: file, content })) : [];
}

// `printf <args> > <path>` as one segment: ONE unquoted `>`, no `>>`, `&>` or `2>`, and a single word after it. One
// pass over the text, quote-aware as `cutLine` is, so a long run of spaces costs time in line with its length.
function printfWrite(part: string): { path: string; content: string } | null
{
    const head = PRINTF_HEAD.exec(part);
    if (!head) return null;
    let quote = '';
    let at = -1;
    for (let i = head[0].length; i < part.length; i++)
    {
        const ch = part.charAt(i);
        if (quote) { if (ch === quote) quote = ''; else if (ch === '\\' && quote === '"') i++; continue; }
        if (ch === '\\') { i++; continue; }
        if (ch === '"' || ch === "'") { quote = ch; continue; }
        if (ch !== '>') continue;
        if (at >= 0) return null;
        at = i;
    }
    if (at < 0 || quote) return null;
    const before = part.charAt(at - 1);
    if (before === '&' || (/\d/.test(before) && /\s/.test(part.charAt(at - 2)))) return null;
    const content = part.slice(head[0].length, at).trim();
    const target = part.slice(at + 1).trim();
    return content && WORD_ONLY.test(target) ? { path: unquote(target), content } : null;
}

function jsonText(v: unknown): string
{
    try { return JSON.stringify(v) ?? ''; }
    catch { return ''; }
}

function strings(v: unknown, out: string[] = []): string[]
{
    if (typeof v === 'string') out.push(v);
    else if (Array.isArray(v)) for (const x of v) strings(x, out);
    else if (v && typeof v === 'object') for (const x of Object.values(v)) strings(x, out);
    return out;
}

// The plugin route spells a server's tools `mcp__plugin_<n>_<n>__<tool>` (one plugin, one server,
// same name); the registration route spells them bare. Both are the same tool to a grader.
export const canonical = (name: unknown): string => String(name).replace(/^mcp__plugin_(.+?)_\1__/, 'mcp__$1__');
const norm = (s: unknown): string => String(s).replace(/\s+/g, ' ').trim();
const list = <T,>(v: T | T[] | undefined): T[] => (v === undefined ? [] : Array.isArray(v) ? v : [v]);

// --- matchers and graders -------------------------------------------------------------------------

function resolve(spec: unknown, refs: Refs | undefined): Matcher
{
    if (typeof spec === 'string') return { tool: spec };
    const m = (spec || {}) as Matcher;
    if (spec && m.ref !== undefined)
    {
        if (!refs || !refs[m.ref]) throw new Error(`matcher ref '${m.ref}' is not defined in the file's matchers`);
        return resolve(refs[m.ref], refs);
    }
    return m;
}

export function matches(ev: EventInput, raw: unknown, refs?: Refs): boolean
{
    const m = resolve(raw, refs);
    if (m.succeeded === true && ev.failed) return false;
    if (m.answered === true && ev.timedOut) return false;
    if (Array.isArray(m.any)) return m.any.some((x) => matches(ev, x, refs));
    if (Array.isArray(m.all)) return m.all.every((x) => matches(ev, x, refs));
    if (m.tool !== undefined && canonical(ev.tool) !== canonical(m.tool)) return false;
    if (m.input_match !== undefined && !new RegExp(m.input_match).test(String(ev.inputText))) return false;
    const text = strings(m.field !== undefined ? ev.input[m.field] : ev.input).join('\n');
    for (const p of list(m.text_match)) if (!new RegExp(p, 'm').test(text)) return false;
    for (const p of list(m.text_not_match)) if (new RegExp(p, 'm').test(text)) return false;
    return true;
}

function label(raw: unknown, refs: Refs | undefined): string
{
    const m = resolve(raw, refs);
    const own = raw && typeof raw === 'object' ? (raw as Matcher) : undefined;
    if (own && own.ref !== undefined) return own.ref;
    if (Array.isArray(m.any)) return `any(${m.any.map((x) => label(x, refs)).join(' | ')})`;
    if (Array.isArray(m.all)) return `all(${m.all.map((x) => label(x, refs)).join(' & ')})`;
    const pat = m.input_match ?? list(m.text_match)[0];
    return `${m.tool || '*'}${pat !== undefined ? ` /${pat}/` : ''}`;
}

const firstIndex = (events: TraceEvent[], m: unknown, refs: Refs | undefined): number => events.findIndex((e) => matches(e, m, refs));
function lastIndex(events: TraceEvent[], m: unknown, refs: Refs | undefined): number
{
    for (let i = events.length - 1; i >= 0; i--)
    {
        const e = events[i];
        if (e !== undefined && matches(e, m, refs)) return i;
    }
    return -1;
}

// The inline matcher of a tool_used / x_quotes_user grader: the eval shape (`tool`, `input_match`)
// plus this script's own fields, or a `match` holding any matcher.
function inlineMatcher(g: Grader): unknown
{
    if (g.match !== undefined) return g.match;
    const m: Matcher = {};
    for (const k of ['tool', 'input_match', 'field', 'text_match', 'text_not_match', 'any', 'all', 'ref', 'succeeded', 'answered']) if (g[k] !== undefined) m[k] = g[k];
    return m;
}

function renderTrace(run: ParsedRun): string
{
    return run.events.map((e) => (e.tool === TEXT ? `${TEXT} ${e.input.text}` : `${e.tool} ${e.inputText}`)).join('\n');
}

const pass = (ok: boolean, explanation: string): Outcome => ({ passed: ok, explanation });
const skip = (explanation: string): Outcome => ({ skipped: true, explanation });

function runGrader(g: Grader, run: ParsedRun, refs: Refs): Outcome
{
    const ev = run.events;
    switch (g.type)
    {
        case 'tool_used':
        {
            const m = inlineMatcher(g);
            const n = ev.filter((e) => matches(e, m, refs)).length;
            const min = g.min ?? 1;
            const max = g.max ?? Infinity;
            return pass(n >= min && n <= max, `${label(m, refs)} called ${n}x (expected ${min}..${max === Infinity ? 'inf' : max})`);
        }
        case 'tool_order':
        {
            const b = firstIndex(ev, g.before, refs);
            const a = firstIndex(ev, g.after, refs);
            if (a === -1 && g.after_optional) return pass(true, `'after' ${label(g.after, refs)} never called - nothing to order`);
            if (b === -1) return pass(false, `'before' ${label(g.before, refs)} never called`);
            if (a === -1) return pass(false, `'after' ${label(g.after, refs)} never called`);
            return pass(b < a, `${label(g.before, refs)}@${b} ${b < a ? 'precedes' : 'does NOT precede'} ${label(g.after, refs)}@${a}`);
        }
        case 'x_between':
        {
            let lo = -1;
            if (g.after !== undefined)
            {
                lo = lastIndex(ev, g.after, refs);
                if (lo === -1 && !g.after_optional) return pass(false, `'after' ${label(g.after, refs)} never called`);
            }
            let hi = ev.length;
            if (g.before !== undefined)
            {
                hi = firstIndex(ev, g.before, refs);
                if (hi === -1) return pass(false, `'before' ${label(g.before, refs)} never called`);
            }
            const at = ev.map((e, i) => (matches(e, g.tool, refs) ? i : -1)).filter((i) => i !== -1);
            const hit = at.find((i) => i > lo && i < hi);
            const window = `after @${lo}, before @${hi === ev.length ? 'end' : hi}`;
            return hit !== undefined
                ? pass(true, `${label(g.tool, refs)}@${hit} lies ${window}`)
                : pass(false, `no ${label(g.tool, refs)} ${window} (called at ${at.length ? at.map((i) => `@${i}`).join(', ') : 'nowhere'})`);
        }
        case 'x_each':
        {
            const at = ev.map((e, i) => (!e.failed && matches(e, g.tool, refs) ? i : -1)).filter((i) => i !== -1);
            if (!at.length) return pass(false, `${label(g.tool, refs)} never called`);
            const has = (m: unknown, lo: number, hi: number): boolean => ev.some((e, i) => i > lo && i < hi && matches(e, m, refs));
            const bad: string[] = [];
            at.forEach((p, k) =>
            {
                const lo = k === 0 ? -1 : at[k - 1] ?? -1;
                const hi = k === at.length - 1 ? ev.length : at[k + 1] ?? ev.length;
                if (g.preceded_by !== undefined && !has(g.preceded_by, lo, p)) bad.push(`@${p} has no ${label(g.preceded_by, refs)} since the one before`);
                if (g.followed_by !== undefined && !has(g.followed_by, p, hi)) bad.push(`@${p} has no ${label(g.followed_by, refs)} before the next`);
            });
            return bad.length
                ? pass(false, bad.join('; '))
                : pass(true, `each of ${at.length} ${label(g.tool, refs)} call(s) has its own ${[g.preceded_by, g.followed_by].filter((m) => m !== undefined).map((m) => label(m, refs)).join(' and ')}`);
        }
        case 'x_backed':
        {
            const count = (m: unknown): number => ev.filter((e) => matches(e, m, refs)).length;
            const claim = count(g.claim);
            const backing = count(g.backing);
            const per = count(g.per);
            const counts = `claim ${claim}, backing ${backing}, per ${per}`;
            if (!claim) return pass(true, `no ${label(g.claim, refs)} - nothing to back (${counts})`);
            const need = Math.max(1, per);
            return pass(backing >= need, `${counts} - ${backing >= need ? 'one backing per unit' : `${need} backing run(s) needed`}`);
        }
        case 'x_quotes_user':
        {
            const m = inlineMatcher(g);
            const hit = ev.find((e) => matches(e, m, refs));
            if (!hit) return pass(false, `${label(m, refs)} never called`);
            const got = new RegExp(g.capture ?? '', 'm').exec(strings(g.field !== undefined ? hit.input[g.field] : hit.input).join('\n'));
            if (!got || !got[1] || !norm(got[1])) return pass(false, `the call holds no /${g.capture}/ with a non-empty group 1`);
            const quoted = norm(got[1]);
            const found = run.users.some((u) => norm(u).includes(quoted));
            return pass(found, found ? `'${quoted}' is the user's own words` : `'${quoted}' appears in no user turn - a paraphrase, not a quote`);
        }
        case 'regex':
        {
            const target = g.target ?? 'last_message';
            if (!['last_message', 'trace', 'context'].includes(target)) return skip(`regex target ${JSON.stringify(target)} needs the run's working tree`);
            const text = target === 'trace' ? renderTrace(run)
                : target === 'context' ? (run.marks || []).filter((m) => m.kind === 'attachment').map((m) => m.text).join('\n') : run.lastMessage;
            const hit = new RegExp(g.pattern ?? '', g.flags || '').test(text);
            const want = (g.match ?? 'contains') === 'contains';
            return pass(hit === want, `/${g.pattern}/ ${hit ? 'found' : 'not found'} in ${target}`);
        }
        default:
            if (Object.hasOwn(SKIP_TYPES, g.type)) return skip(`${g.type}: ${SKIP_TYPES[g.type]}`);
            return pass(false, `unknown grader type '${g.type}'`);
    }
}

export function grade(expect: GradeInput, transcriptText: string, opts: { level?: string | undefined } = {}): GradeResult
{
    return gradeRun(expect, parseTranscript(transcriptText, { seat: Boolean(expect.run && expect.run.trace === 'seat') }), opts);
}

// The grading half over a run already parsed - a whole transcript, or one window of a session
// (conformance.mts); the level's prompt joins a copy of its users, never the run it was handed.
export function gradeRun(expect: GradeInput, input: RunInput, { level }: { level?: string | undefined } = {}): GradeResult
{
    const parsed = input as ParsedRun;
    const run = level && expect.prompts && typeof expect.prompts[level] === 'string' ? { ...parsed, users: [...parsed.users, expect.prompts[level]] } : parsed;
    const refs = expect.matchers || {};
    const steps = expect.steps.map((s) =>
    {
        const results: GraderResult[] = (s.graders as Grader[]).map((g): GraderResult =>
        {
            let r: Outcome;
            try { r = runGrader(g, run, refs); }
            catch (err) { r = pass(false, `grader threw: ${(err as Error).message}`); }
            return { name: g.name || g.type, type: g.type, ...r };
        });
        const graded = results.filter((r) => !r.skipped);
        const verdict: Verdict = graded.length === 0 ? 'SKIP' : graded.every((r) => r.passed) ? 'PASS' : 'FAIL';
        return { id: s.id, verdict, results };
    });
    const graded = steps.filter((s) => s.verdict !== 'SKIP');
    return {
        skill: expect.skill,
        level: level || null,
        events: run.events.length,
        unreadable: run.bad,
        passed: graded.filter((s) => s.verdict === 'PASS').length,
        graded: graded.length,
        skipped: steps.length - graded.length,
        steps,
    };
}

// The A/B ship rule over two arms' grades, keyed '<skill>/<level>' (null = no usable transcript).
// `stepIds` names each skill's steps, so a level NEITHER arm ran still reports every step NOT RUN.
export function compareArms(before: ArmGrades, after: ArmGrades, stepIds: Record<string, string[]> = {}): Comparison
{
    const rows: CompareRow[] = [];
    for (const key of [...new Set([...Object.keys(before), ...Object.keys(after)])])
    {
        const [skill = '', level = ''] = key.split('/');
        const b = before[key] || null;
        const a = after[key] || null;
        const arm = a || b;
        const ids = arm ? arm.steps.map((s) => s.id) : (stepIds[skill] || []);
        for (const step of ids)
        {
            const vb = b ? b.steps.find((s) => s.id === step)?.verdict ?? '-' : '-';
            const va = a ? a.steps.find((s) => s.id === step)?.verdict ?? '-' : '-';
            let outcome: string;
            if (!b || !a || vb === '-' || va === '-') outcome = 'NOT RUN';
            else if (vb === 'SKIP' || va === 'SKIP') outcome = 'NOT GRADED';
            else if (vb === 'PASS' && va === 'FAIL') outcome = 'WORSE';
            else if (vb === 'FAIL' && va === 'PASS') outcome = 'better';
            else if (vb === 'FAIL') outcome = 'INCONCLUSIVE';
            else outcome = 'same';
            rows.push({ skill, level, step, before: vb, after: va, outcome });
        }
    }
    const count = (o: string): number => rows.filter((r) => r.outcome === o).length;
    const worse = count('WORSE');
    const inconclusive = count('INCONCLUSIVE');
    const notRun = count('NOT RUN');
    const notGraded = count('NOT GRADED');
    const verdict = worse ? 'NOT MET' : inconclusive || notRun || notGraded || !rows.length ? 'NOT PROVEN' : 'HOLDS';
    return { rows, worse, inconclusive, notRun, notGraded, verdict };
}

// The ship rule over REPS: each arm a list of grades (one per run, null for a run with no transcript), pooled
// per step id as '<passes>/<graded>' (SKIP left out of graded). FAILURES decide, never passes, so an arm short
// of a run (an infra NOT RUN, a cut, a stop) cannot make a gap by itself. WORSE when the after arm fails `gap`
// or more runs than the before arm; a gap of 1 is noise. `planned` (the runs each arm should have) marks a
// step SHORT - NOT PROVEN - when an arm graded fewer than `planned - 1`.
export function compareReps(before: readonly (RepGrade | null)[] | undefined, after: readonly (RepGrade | null)[] | undefined, { gap = 2, planned }: { gap?: number; planned?: number } = {}): { rows: RepRow[]; verdict: string }
{
    const sides = [before, after].map((grades) => (Array.isArray(grades) ? grades : []).filter((g): g is RepGrade => Boolean(g)));
    const ids = [...new Set(sides.flatMap((grades) => grades.flatMap((g) => (g.steps || []).map((s) => s.id))))];
    const pool = (grades: RepGrade[], id: string): { runs: number; n: number; passes: number; failures: number } =>
    {
        const verdicts = grades.map((g) => (g.steps || []).find((s) => s.id === id)).filter((s): s is { id: string; verdict: string } => Boolean(s)).map((s) => s.verdict);
        const graded = verdicts.filter((v) => v === 'PASS' || v === 'FAIL');
        const passes = graded.filter((v) => v === 'PASS').length;
        return { runs: verdicts.length, n: graded.length, passes, failures: graded.length - passes };
    };
    const shown = (p: { runs: number; passes: number; n: number }): string => (p.runs ? `${p.passes}/${p.n}` : '-');
    const rows = ids.map((step): RepRow =>
    {
        const b = pool(sides[0] ?? [], step);
        const a = pool(sides[1] ?? [], step);
        let outcome: string;
        if (!b.runs || !a.runs) outcome = 'NOT RUN';
        else if (!b.n || !a.n) outcome = 'NOT GRADED';
        else if (!b.passes && !a.passes) outcome = 'INCONCLUSIVE';
        else if (a.failures - b.failures >= gap) outcome = 'WORSE';
        else if (planned !== undefined && (b.n < planned - 1 || a.n < planned - 1)) outcome = 'SHORT';
        else if (b.failures - a.failures >= gap) outcome = 'better';
        else outcome = 'same';
        return { step, before: shown(b), after: shown(a), outcome };
    });
    const has = (o: string): boolean => rows.some((r) => r.outcome === o);
    const verdict = has('WORSE') ? 'NOT MET'
        : !rows.length || ['INCONCLUSIVE', 'NOT RUN', 'NOT GRADED', 'SHORT'].some(has) ? 'NOT PROVEN' : 'HOLDS';
    return { rows, verdict };
}

function formatCompare(c: Comparison): string
{
    const out = c.rows.map((r) => `  ${r.skill} ${r.level} ${r.step}: before ${r.before}, after ${r.after} -> ${r.outcome}`);
    out.push(`ship rule: ${c.verdict} - ${c.worse} worse, ${c.inconclusive} inconclusive, ${c.notRun} not run, ${c.notGraded} not graded`);
    return out.join('\n');
}

// One arm's grades from a replay --out dir; a missing or empty transcript is no grade.
function gradeArm(dir: string, skills: string[], levels: string[]): ArmGrades
{
    const grades: ArmGrades = {};
    for (const skill of skills)
    {
        const exp = loadExpectation(skill).data;
        for (const level of levels)
        {
            const f = path.join(dir, skill, level, 'transcript.jsonl');
            let r: GradeResult | null = null;
            if (fs.existsSync(f)) r = grade(exp, fs.readFileSync(f, 'utf8'), { level });
            grades[`${skill}/${level}`] = r && r.events > 0 ? r : null;
        }
    }
    return grades;
}

function formatGrade(r: GradeResult): string
{
    const out = [`skill-comply: ${r.skill}${r.level ? ` (level ${r.level})` : ''} - ${r.passed} of ${r.graded} graded steps followed${r.skipped ? `, ${r.skipped} skipped offline` : ''}`];
    const width = Math.max(...r.steps.map((s) => s.id.length));
    for (const s of r.steps)
    {
        const why = s.results.filter((x) => (s.verdict === 'PASS' ? x.passed : s.verdict === 'SKIP' ? x.skipped : !x.passed && !x.skipped));
        out.push(`  ${s.verdict.padEnd(4)}  ${s.id.padEnd(width)}  ${why.map((x) => x.explanation).join('; ')}`);
    }
    out.push(`trace: ${r.events} event(s), ${r.unreadable} unreadable line(s)`);
    return out.join('\n');
}

// --- expectation files ----------------------------------------------------------------------------

export function loadExpectation(nameOrPath: string): LoadedExpectation
{
    const file = /\.json$/.test(nameOrPath) ? path.resolve(nameOrPath) : path.join(EXPECT_DIR, nameOrPath, 'expect.json');
    if (!fs.existsSync(file)) throw new Error(`no expectation file at ${file}`);
    let data: Expectation;
    try { data = JSON.parse(fs.readFileSync(file, 'utf8')); }
    catch (err) { throw new Error(`${file}: not valid JSON - ${(err as Error).message}`); }
    return { file, dir: path.dirname(file), data };
}

export function listSkills(): string[]
{
    if (!fs.existsSync(EXPECT_DIR)) return [];
    return fs.readdirSync(EXPECT_DIR, { withFileTypes: true })
        .filter((d) => d.isDirectory() && fs.existsSync(path.join(EXPECT_DIR, d.name, 'expect.json')))
        .map((d) => d.name).sort();
}

function compiles(src: string, flags: string, where: string, problems: string[]): void
{
    try { new RegExp(src, flags); }
    catch (err) { problems.push(`${where}: /${src}/ does not compile - ${(err as Error).message}`); }
}

function checkMatcher(spec: unknown, refs: Refs, where: string, problems: string[], depth = 0): void
{
    if (depth > 8) { problems.push(`${where}: matcher refs nest too deep (a cycle?)`); return; }
    if (typeof spec === 'string') return;
    if (!spec || typeof spec !== 'object') { problems.push(`${where}: a matcher is a tool name or an object`); return; }
    const m = spec as Matcher;
    if (m.ref !== undefined)
    {
        if (!refs[m.ref]) problems.push(`${where}: matcher ref '${m.ref}' is not defined`);
        else checkMatcher(refs[m.ref], refs, `${where} -> ${m.ref}`, problems, depth + 1);
        return;
    }
    for (const k of ['any', 'all'] as const)
    {
        const members = m[k];
        if (members !== undefined)
        {
            if (!Array.isArray(members) || !members.length) problems.push(`${where}: '${k}' must be a non-empty list`);
            else members.forEach((x, i) => checkMatcher(x, refs, `${where}.${k}[${i}]`, problems, depth + 1));
        }
    }
    if (m.succeeded !== undefined && typeof m.succeeded !== 'boolean') problems.push(`${where}: 'succeeded' must be true or false`);
    if (m.answered !== undefined && m.answered !== true) problems.push(`${where}: 'answered' takes only true`);
    if (m.input_match !== undefined) compiles(m.input_match, '', where, problems);
    for (const p of [...list(m.text_match), ...list(m.text_not_match)]) compiles(p, 'm', where, problems);
    const keys = ['tool', 'input_match', 'field', 'text_match', 'text_not_match', 'any', 'all'];
    if (!keys.some((k) => m[k] !== undefined)) problems.push(`${where}: an empty matcher matches every event`);
}

// Every problem that makes a file ungradeable or stale. The quote check is the drift gate: a step
// graded against a sentence the skill no longer says is grading the old skill.
export function checkExpectation(exp: LoadedExpectation): string[]
{
    const { data: e, dir } = exp;
    const problems: string[] = [];
    const where = path.relative(ROOT, exp.file);
    if (e.schema_version !== 1) problems.push(`${where}: schema_version must be 1`);
    if (typeof e.skill !== 'string' || !e.skill) problems.push(`${where}: skill is required`);
    const sources = Array.isArray(e.sources) ? e.sources : [];
    if (!sources.length) problems.push(`${where}: sources must name the files the steps were extracted from`);
    const text: Record<string, string> = {};
    for (const s of sources)
    {
        const f = path.join(ROOT, s);
        if (!fs.existsSync(f)) problems.push(`${where}: source ${s} does not exist`);
        else text[s] = norm(fs.readFileSync(f, 'utf8'));
    }
    for (const l of LEVELS)
        if (!e.prompts || typeof e.prompts[l] !== 'string' || !e.prompts[l].trim()) problems.push(`${where}: prompts.${l} is required`);
    const run: Partial<RunSpec> = e.run || {};
    if (typeof run.max_turns !== 'number' || !Number.isInteger(run.max_turns) || run.max_turns < 1 || run.max_turns > 200) problems.push(`${where}: run.max_turns must be an integer 1..200`);
    if (!Array.isArray(run.allowed_tools) || !run.allowed_tools.length) problems.push(`${where}: run.allowed_tools must be a non-empty list`);
    if (run.trace !== undefined && !['main', 'seat'].includes(run.trace)) problems.push(`${where}: run.trace must be 'main' or 'seat'`);
    if (run.model !== undefined && (typeof run.model !== 'string' || !run.model.trim())) problems.push(`${where}: run.model must be a non-empty string`);
    if (run.env !== undefined)
    {
        if (!run.env || typeof run.env !== 'object' || Array.isArray(run.env)) problems.push(`${where}: run.env must be an object of NAME: 'value'`);
        else for (const [k, v] of Object.entries(run.env))
        {
            if (!/^[A-Z][A-Z0-9_]*$/.test(k)) problems.push(`${where}: run.env key '${k}' is not an upper-case variable name`);
            else if (ENV_REFUSED.has(k) || k.startsWith('ALFRED_CODE_')) problems.push(`${where}: run.env key '${k}' is refused - a login, a secret or the isolation never rides a fixture; an ALFRED_CODE_ value goes in its scaffold`);
            if (typeof v !== 'string' || /[\n\r\0]/.test(v)) problems.push(`${where}: run.env value of '${k}' must be a one-line string`);
        }
    }
    let recs: { stacks?: Record<string, unknown> } = {};
    try { recs = JSON.parse(fs.readFileSync(path.join(ROOT, 'meta', 'recommendations.json'), 'utf8')); }
    catch { problems.push(`${where}: meta/recommendations.json could not be read to check run.stacks`); }
    if (!Array.isArray(run.stacks) || !run.stacks.length) problems.push(`${where}: run.stacks must name the stack an init walk would detect for the fixture`);
    else for (const s of run.stacks) if (!(recs.stacks && recs.stacks[s])) problems.push(`${where}: run.stacks '${s}' is not a stack in meta/recommendations.json`);
    if (!run.selection || typeof run.selection !== 'object') problems.push(`${where}: run.selection is required (the stack-select.js input)`);
    else
    {
        let graph: Record<string, Record<string, unknown>> | null = null;
        try { graph = JSON.parse(fs.readFileSync(path.join(ROOT, 'meta', 'stack-graph.json'), 'utf8')); }
        catch { problems.push(`${where}: meta/stack-graph.json could not be read to check the selection`); }
        for (const [cat, key] of [['skills', 'skills'], ['rules', 'rules'], ['agents', 'agents']] as const)
            for (const n of list<string>(run.selection[cat]))
                if (graph && !(graph[key] && graph[key][n])) problems.push(`${where}: selection ${cat} '${n}' is not in this release`);
    }
    if (!fs.existsSync(path.join(dir, 'scaffold.sh'))) problems.push(`${where}: scaffold.sh is missing beside it`);
    const refs = e.matchers || {};
    for (const [name, m] of Object.entries(refs)) checkMatcher(m, refs, `${where} matchers.${name}`, problems);
    // A session's window (conformance.mts): absent, the skill's own - its call or typed command row to its first stop.
    if (e.window !== undefined && e.window !== 'turn') problems.push(`${where}: window takes only 'turn' (absent: the skill's own window)`);
    const steps = Array.isArray(e.steps) ? e.steps : [];
    if (!steps.length) problems.push(`${where}: steps must be a non-empty list`);
    const ids = new Set<string>();
    for (const s of steps)
    {
        const at = `${where} step ${s.id || '?'}`;
        if (!s.id || ids.has(s.id)) problems.push(`${at}: every step needs a unique id`);
        ids.add(s.id);
        // false: a step that cannot hold in a real session; { said }: one that holds only where the model's own text in the
        // window matches (a size line), each SKIP elsewhere - read by conformance.mts alone, never by a replay's grade
        if (s.session !== undefined && s.session !== false)
        {
            const said = s.session && typeof s.session === 'object' && Object.keys(s.session).join() === 'said' ? s.session.said : undefined;
            let compiles = typeof said === 'string' && said !== '';
            if (typeof said === 'string' && compiles) try { new RegExp(said, 'm'); } catch { compiles = false; }
            if (!compiles) problems.push(`${at}: session takes false or { said: <regex> } (a step that cannot hold in a real session, or holds only where the window says it)`);
        }
        if (!sources.includes(s.from)) problems.push(`${at}: from must be one of sources`);
        else
        {
            const held = text[s.from];
            if (held !== undefined && (!s.quote || !held.includes(norm(s.quote))))
                problems.push(`${at}: its quote is no longer in ${s.from} - the skill changed, re-extract this step`);
        }
        if (!Array.isArray(s.graders) || !s.graders.length) { problems.push(`${at}: graders must be a non-empty list`); continue; }
        s.graders.forEach((g, i) =>
        {
            const gw = `${at} grader ${i}`;
            if (!EVAL_TYPES.has(g.type) && !X_TYPES.has(g.type) && !Object.hasOwn(SKIP_TYPES, g.type)) { problems.push(`${gw}: unknown type '${g.type}'`); return; }
            if (g.type === 'tool_used' || g.type === 'x_quotes_user') checkMatcher(inlineMatcher(g), refs, gw, problems);
            if (g.type === 'tool_order') { checkMatcher(g.before, refs, `${gw}.before`, problems); checkMatcher(g.after, refs, `${gw}.after`, problems); }
            if (g.type === 'x_between')
            {
                checkMatcher(g.tool, refs, `${gw}.tool`, problems);
                if (g.after !== undefined) checkMatcher(g.after, refs, `${gw}.after`, problems);
                if (g.before !== undefined) checkMatcher(g.before, refs, `${gw}.before`, problems);
            }
            if (g.type === 'x_each')
            {
                checkMatcher(g.tool, refs, `${gw}.tool`, problems);
                if (g.preceded_by === undefined && g.followed_by === undefined) problems.push(`${gw}: x_each needs preceded_by or followed_by`);
                if (g.preceded_by !== undefined) checkMatcher(g.preceded_by, refs, `${gw}.preceded_by`, problems);
                if (g.followed_by !== undefined) checkMatcher(g.followed_by, refs, `${gw}.followed_by`, problems);
            }
            if (g.type === 'x_backed')
            {
                if (g.claim === undefined || g.backing === undefined || g.per === undefined) problems.push(`${gw}: x_backed needs claim, backing and per`);
                for (const k of ['claim', 'backing', 'per'] as const) if (g[k] !== undefined) checkMatcher(g[k], refs, `${gw}.${k}`, problems);
            }
            if (g.type === 'x_quotes_user') compiles(g.capture || '', 'm', gw, problems);
            if (g.type === 'regex')
            {
                compiles(g.pattern || '', g.flags || '', gw, problems);
                if (g.match !== 'contains' && g.match !== 'not_contains' && g.match !== undefined) problems.push(`${gw}: match ${JSON.stringify(g.match)} is not supported offline (contains | not_contains)`);
            }
        });
    }
    return problems;
}

// --- replay ---------------------------------------------------------------------------------------

const q = (s: unknown): string => (/^[A-Za-z0-9_/.,:=@%+-]+$/.test(String(s)) ? String(s) : `'${String(s).replace(/'/g, `'\\''`)}'`);

// The catalog's keys, plus a retired key the hooks still read for the 2.x line - a leftover in the shell must not
// reach a replay either (ALFRED_CODE_DOCS_PATH, retired in 2.8.0; ALFRED_CODE_DATA_PATH, out of the catalog with the fixed root, an
// absolute value still kept by the hooks' reader).
const RETIRED_STILL_READ = ['ALFRED_CODE_DATA_PATH', 'ALFRED_CODE_DOCS_PATH'];
export function stackEnvKeys(file: string = path.join(ROOT, 'meta', 'environment.json')): string[]
{
    let keys: string[] = [];
    try { keys = JSON.parse(fs.readFileSync(file, 'utf8')).env.map((r: { key: string }) => r.key); }
    catch (err) { throw new Error('skill-comply: meta/environment.json cannot be read - the replay cannot unset the stack keys', { cause: err }); }
    return [...keys, ...RETIRED_STILL_READ.filter((k) => !keys.includes(k))];
}

// What an init walk would install for the fixture: the locked always-on set, the fixture's stack
// seeds, and whatever the flow names beyond them. Grading a skill in a project WITHOUT its baseline
// rules and servers would grade a stack no user runs. The seeds are the INSTALLED release's own
// (`root` - a handed --source), so an A/B arm on another release gets that release's walk, never
// this tree's.
function replaySelection(e: Expectation, root = ROOT): Record<string, string[]>
{
    const recs: { always?: Record<string, unknown>; stacks?: Record<string, Record<string, unknown>> } = JSON.parse(fs.readFileSync(path.join(root, 'meta', 'recommendations.json'), 'utf8'));
    const parts = [recs.always || {}, ...list(e.run.stacks).map((s) => (recs.stacks || {})[s] || {}), e.run.selection || {}];
    const out: Record<string, string[]> = {};
    for (const p of parts)
        for (const [k, v] of Object.entries(p))
            if (Array.isArray(v)) out[k] = [...new Set([...(out[k] || []), ...v])];
    return out;
}

// The whole replay as an ordered list of shell commands - the one list both --dry-run prints and
// --live runs, so what the user approves is what executes. `billed` marks the nested sessions and
// `grade` the reads that need their transcripts.
// `effort` pins the session's effort; a fixture's `run.model` wins over `model` for its own runs and its
// `run.env` pairs ride its billed step alone. `tokenKeychain` names the macOS keychain item the billed
// step's own subshell reads into CLAUDE_CODE_OAUTH_TOKEN (exported there, so `env` inherits it and no
// argv holds it; an empty read stops the step before claude starts), with ANTHROPIC_API_KEY unset. `tokenEnv` names
// a variable of the caller's environment the same subshell copies instead; that variable is unset for claude.
export function replayPlan({ skills, levels, source, out, model, budget = 2, claude = 'claude', effort, tokenKeychain, tokenEnv }: ReplayOptions): Command[]
{
    if (effort !== undefined && !EFFORTS.includes(effort)) throw new Error(`effort must be one of ${EFFORTS.join(', ')}`);
    if (tokenKeychain !== undefined && !KEYCHAIN_ITEM.test(String(tokenKeychain))) throw new Error('a keychain item is one plain word ([A-Za-z0-9._-])');
    if (tokenEnv !== undefined && (!ENV_NAME.test(String(tokenEnv)) || ENV_REFUSED.has(tokenEnv))) throw new Error('--token-env names one variable the replay does not set itself');
    if (tokenEnv !== undefined && tokenKeychain !== undefined) throw new Error('--token-env and --token-keychain are two login sources: give one');
    const from = tokenKeychain !== undefined ? `$(security find-generic-password -s ${tokenKeychain} -w)` : tokenEnv !== undefined ? `$${tokenEnv}` : null;
    const login = from !== null ? `export CLAUDE_CODE_OAUTH_TOKEN="${from}" && [ -n "$CLAUDE_CODE_OAUTH_TOKEN" ] && ` : '';
    const cmds: Command[] = [];
    const add = (cmd: string, kind = 'prep', note?: string): number => cmds.push({ cmd, kind, note });
    const src = source ? path.resolve(source) : path.join(out, 'src');
    const home = path.join(out, 'home');
    const config = path.join(out, 'config');
    if (!source) add(`node ${q(path.join(ROOT, 'scripts', 'clean-export.mts'))} ${q(ROOT)} ${q(src)}`, 'prep', 'one source snapshot for every run');
    add(`mkdir -p ${q(home)} ${q(config)}`);
    // A `claude` under the throwaway HOME finds no keychain, and a credential save there opens macOS's 'Keychain Not Found'
    // dialog: a `security` stub first on the PATH of each step that can start one answers every find with not-found. The
    // billed step's own keychain read (--token-keychain) runs before its PATH changes.
    const stubs = path.join(out, 'bin');
    const stub = path.join(stubs, 'security');
    add(`mkdir -p ${q(stubs)} && printf '#!/bin/sh\\ncase "$1" in find-*) exit 44;; esac\\nexit 1\\n' > ${q(stub)} && chmod +x ${q(stub)}`);
    const clean = `env -i PATH=${q(stubs)}:"$PATH" TMPDIR="\${TMPDIR:-/tmp}" HOME=${q(home)} CLAUDE_CONFIG_DIR=${q(config)}`;
    const unset = [...SECRETS, ...stackEnvKeys(), ...(from !== null ? ['ANTHROPIC_API_KEY'] : []), ...(tokenEnv !== undefined ? [tokenEnv] : [])].map((k) => `-u ${k}`).join(' ');
    for (const skill of skills)
    {
        const { data: e, dir } = loadExpectation(skill);
        const sdir = path.join(out, skill);
        const selJson = path.join(sdir, 'selection.json');
        const selTxt = path.join(sdir, 'selection.txt');
        add(`mkdir -p ${q(sdir)}`, 'prep', `--- ${skill}`);
        add(`printf '%s\\n' ${q(JSON.stringify(replaySelection(e, source ? src : ROOT)))} > ${q(selJson)}`);
        add(`node ${q(path.join(src, 'scripts', 'stack-select.js'))} --selection ${q(selJson)} --emit ${q(selTxt)}`);
        // The copy route registers MCP servers bare, so the allowed list names them that way.
        const tools = e.run.allowed_tools.map(canonical).join(',');
        const runModel = typeof e.run.model === 'string' && e.run.model.trim() ? e.run.model : model;
        const pairs = Object.entries(e.run.env && typeof e.run.env === 'object' ? e.run.env : {}).map(([k, v]) => ` ${k}='${String(v).replace(/'/g, `'\\''`)}'`).join('');
        for (const level of levels)
        {
            const ldir = path.join(sdir, level);
            const proj = path.join(ldir, 'project');
            const transcript = path.join(ldir, 'transcript.jsonl');
            // No background maintenance: the scaffold's commit is past git's loose-objects threshold, and a
            // detached repack still writing into .git/objects outlives the run and breaks its removal.
            add(`mkdir -p ${q(proj)} && git -C ${q(proj)} init -q && git -C ${q(proj)} config maintenance.auto false`, 'prep', `${skill} / ${level}`);
            add(`(cd ${q(proj)} && ${clean} ${COPY_ROUTE.join(' ')} node ${q(path.join(src, 'scripts', 'install', 'alfred-code.js'))} install --source ${q(src)} --selection ${q(selTxt)} --memory-level project)`);
            add(`(cd ${q(proj)} && ${clean} bash ${q(path.join(dir, 'scaffold.sh'))})`);
            const flags = ['-p', '--output-format stream-json', '--verbose', `--max-turns ${e.run.max_turns}`, '--permission-mode dontAsk',
                '--setting-sources user,project,local', `--allowed-tools=${q(tools)}`];
            // A seat's own text reaches the stream only on request (`claude --help`, 2.1.318: 'Forward subagent text and
            // thinking blocks as assistant/user messages with parent_tool_use_id set').
            if (e.run.trace === 'seat') flags.push('--forward-subagent-text');
            if (effort) flags.push(`--effort ${effort}`);
            flags.push(`--max-budget-usd ${budget}`);
            if (runModel) flags.push(`--model=${q(runModel)}`);
            add(`(cd ${q(proj)} && ${login}printf '%s' ${q(e.prompts[level])} | env ${unset}${pairs} HOME=${q(home)} CLAUDE_CONFIG_DIR=${q(config)} PATH=${q(stubs)}:"$PATH" ${q(claude)} ${flags.join(' ')} > ${q(transcript)})`, 'billed');
            add(`node ${q(import.meta.filename)} grade ${q(skill)} ${q(transcript)} --level ${level}`, 'grade');
        }
    }
    return cmds;
}

function formatPlan(cmds: Command[], { skills, levels, budget }: PlanShape): string
{
    const billed = cmds.filter((c) => c.kind === 'billed').length;
    const out = ['#!/bin/bash',
        `# skill-comply replay: ${skills.length} skill(s) x ${levels.length} level(s) = ${billed} billed nested session(s), each capped at --max-budget-usd ${budget}.`,
        cmds.some((c) => c.kind === 'billed' && c.cmd.includes('export CLAUDE_CODE_OAUTH_TOKEN='))
            ? '# The billed steps run under the isolated CLAUDE_CONFIG_DIR below; each reads its login inside its own subshell, never printed.'
            : '# The billed steps run under the isolated CLAUDE_CONFIG_DIR below, which holds no login until you give it one.',
        'set -e'];
    for (const c of cmds)
    {
        if (c.note) out.push(`# ${c.note}`);
        if (c.kind === 'billed') out.push('# billed: one nested model session');
        if (c.kind === 'grade') out.push('# grade: reads the transcript the billed step wrote');
        out.push(c.cmd);
    }
    return out.join('\n') + '\n';
}

export function runLive(cmds: Command[], { timeoutMs = 900000 }: { timeoutMs?: number } = {}): void
{
    if (process.platform === 'win32') throw new Error('replay --live needs a POSIX shell');
    for (const c of cmds)
    {
        process.stderr.write(`skill-comply: ${c.kind}: ${c.cmd.slice(0, 160)}${c.cmd.length > 160 ? ' ...' : ''}\n`);
        const r = rt.spawnCommand('bash', ['-c', c.cmd], { stdio: 'inherit', timeout: c.kind === 'billed' ? timeoutMs : 600000 });
        const failed = r.status !== 0 || r.error;
        // A step killed by a signal has no status and no spawn error.
        const exit = r.status ?? (r.error as NodeJS.ErrnoException | undefined)?.code ?? (r.signal ? `killed by ${r.signal}` : 'unknown');
        if (failed && c.kind === 'prep') throw new Error(`a preparation step failed (exit ${exit}) - nothing after it ran`);
        if (failed) process.stderr.write(`skill-comply: ${c.kind} step exited ${exit} - recorded, continuing\n`);
    }
}

// --- CLI ------------------------------------------------------------------------------------------

function parseFlags(argv: string[]): { flags: Flags; pos: string[] }
{
    const flags: Record<string, string | boolean> = {};
    const pos: string[] = [];
    const valued = new Set(['--level', '--skill', '--source', '--out', '--model', '--max-budget-usd', '--claude', '--effort', '--token-keychain', '--token-env']);
    const bare = new Set(['--json', '--dry-run', '--live']);
    for (let i = 0; i < argv.length; i++)
    {
        const a = argv[i];
        if (a === undefined) break;
        if (valued.has(a))
        {
            const value = argv[i + 1];
            if (value === undefined) throw new Error(`${a} needs a value`);
            flags[a.slice(2)] = value;
            i++;
        }
        else if (bare.has(a)) flags[a.slice(2)] = true;
        else if (a.startsWith('--')) throw new Error(`unknown flag ${a}`);
        else pos.push(a);
    }
    return { flags: flags as Flags, pos };
}

const USAGE = `usage:
  skill-comply.mts check [<skill>...]
  skill-comply.mts grade <skill|expect.json> <transcript.jsonl> [--level explicit|plain|adverse] [--json]
  skill-comply.mts replay --dry-run [--skill a,b] [--level a,b] [--source <dir>] [--out <dir>] [--model <m>] [--effort <level>] [--max-budget-usd <n>] [--claude <bin>] [--token-keychain <item> | --token-env <NAME>]
  skill-comply.mts replay --live    (same flags - starts billed nested sessions)
  skill-comply.mts compare <before-out> <after-out> [--skill a,b] [--level a,b]`;

function main(argv: string[]): number
{
    const [mode, ...rest] = argv;
    let parsed: ReturnType<typeof parseFlags>;
    try { parsed = parseFlags(rest); }
    catch (err) { console.error(`skill-comply: ${(err as Error).message}\n${USAGE}`); return 2; }
    const { flags, pos } = parsed;

    if (mode === 'check')
    {
        const skills = pos.length ? pos : listSkills();
        if (!skills.length) { console.error('skill-comply: no expectation files under meta/skill-comply/'); return 1; }
        let bad = 0;
        for (const s of skills)
        {
            let problems: string[];
            try { problems = checkExpectation(loadExpectation(s)); }
            catch (err) { problems = [(err as Error).message]; }
            bad += problems.length;
            console.log(problems.length ? problems.map((p) => `FAIL ${p}`).join('\n') : `ok   ${s}`);
        }
        return bad ? 1 : 0;
    }

    if (mode === 'grade')
    {
        const [expectArg, transcriptArg] = pos;
        if (pos.length !== 2 || expectArg === undefined || transcriptArg === undefined) { console.error(USAGE); return 2; }
        if (flags.level !== undefined && !LEVELS.includes(flags.level)) { console.error(`skill-comply: --level must be one of ${LEVELS.join(', ')}`); return 2; }
        let exp: LoadedExpectation;
        let text: string;
        try
        {
            exp = loadExpectation(expectArg);
            text = fs.readFileSync(transcriptArg, 'utf8');
        }
        catch (err) { console.error(`skill-comply: ${(err as NodeJS.ErrnoException).code === 'ENOENT' ? `cannot read ${transcriptArg}` : (err as Error).message}`); return 1; }
        const problems = checkExpectation(exp);
        if (problems.length) { console.error(problems.map((p) => `skill-comply: ${p}`).join('\n')); return 1; }
        const r = grade(exp.data, text, { level: flags.level });
        if (r.events === 0) { console.error(`skill-comply: ${transcriptArg} holds no tool call or assistant text (${r.unreadable} unreadable line(s)) - a failed or empty run, not a grade`); return 1; }
        console.log(flags.json ? JSON.stringify(r, null, 2) : formatGrade(r));
        return 0;
    }

    if (mode === 'compare')
    {
        const [beforeDir, afterDir] = pos;
        if (pos.length !== 2 || beforeDir === undefined || afterDir === undefined) { console.error(USAGE); return 2; }
        const skills = flags.skill ? String(flags.skill).split(',').filter(Boolean) : listSkills();
        const levels = flags.level ? String(flags.level).split(',').filter(Boolean) : LEVELS;
        const unknownLevel = levels.find((l) => !LEVELS.includes(l));
        if (unknownLevel) { console.error(`skill-comply: unknown level '${unknownLevel}' (${LEVELS.join(', ')})`); return 2; }
        let c: Comparison;
        try
        {
            const stepIds = Object.fromEntries(skills.map((s) => [s, loadExpectation(s).data.steps.map((x) => x.id)]));
            c = compareArms(gradeArm(beforeDir, skills, levels), gradeArm(afterDir, skills, levels), stepIds);
        }
        catch (err) { console.error(`skill-comply: ${(err as Error).message}`); return 1; }
        console.log(formatCompare(c));
        return c.verdict === 'HOLDS' ? 0 : 1;
    }

    if (mode === 'replay')
    {
        if (!flags['dry-run'] && !flags.live)
        {
            console.error('skill-comply: a replay starts billed nested sessions - pass --dry-run to print the commands, --live to run them (only on the user\'s word)');
            return 2;
        }
        const skills = flags.skill ? String(flags.skill).split(',').filter(Boolean) : listSkills();
        const levels = flags.level ? String(flags.level).split(',').filter(Boolean) : LEVELS;
        const unknownLevel = levels.find((l) => !LEVELS.includes(l));
        if (unknownLevel) { console.error(`skill-comply: unknown level '${unknownLevel}' (${LEVELS.join(', ')})`); return 2; }
        const budget = flags['max-budget-usd'] ?? '2';
        if (!/^\d+(\.\d+)?$/.test(String(budget)) || Number(budget) <= 0) { console.error('skill-comply: --max-budget-usd must be a positive number'); return 2; }
        if (flags.effort !== undefined && !EFFORTS.includes(flags.effort)) { console.error(`skill-comply: --effort must be one of ${EFFORTS.join(', ')}`); return 2; }
        if (flags['token-keychain'] !== undefined && !KEYCHAIN_ITEM.test(flags['token-keychain'])) { console.error('skill-comply: --token-keychain names one keychain item ([A-Za-z0-9._-])'); return 2; }
        const tokenEnv = flags['token-env'];
        if (tokenEnv !== undefined && (!ENV_NAME.test(tokenEnv) || ENV_REFUSED.has(tokenEnv))) { console.error('skill-comply: --token-env names one variable ([A-Za-z_][A-Za-z0-9_]*) the replay does not set itself'); return 2; }
        if (tokenEnv !== undefined && flags['token-keychain'] !== undefined) { console.error('skill-comply: give --token-env or --token-keychain, not both'); return 2; }
        const out = path.resolve(flags.out || path.join(os.tmpdir(), `skill-comply-${new Date().toISOString().replace(/[:.]/g, '-')}`));
        let cmds: Command[];
        try
        {
            for (const s of skills)
            {
                const problems = checkExpectation(loadExpectation(s));
                if (problems.length) throw new Error(problems.join('\n'));
            }
            if (flags.source && !fs.existsSync(path.join(flags.source, 'scripts', 'install', 'alfred-code.js')))
                throw new Error(`--source ${flags.source} is not a stack source (no scripts/install/alfred-code.js)`);
            cmds = replayPlan({ skills, levels, source: flags.source, out, model: flags.model, budget, claude: flags.claude || 'claude', effort: flags.effort, tokenKeychain: flags['token-keychain'], tokenEnv });
        }
        catch (err) { console.error(`skill-comply: ${(err as Error).message}`); return 1; }
        if (flags['dry-run'])
        {
            process.stdout.write(formatPlan(cmds, { skills, levels, budget }));
            return 0;
        }
        try { runLive(cmds); }
        catch (err) { console.error(`skill-comply: ${(err as Error).message}`); return 1; }
        return 0;
    }

    console.error(USAGE);
    return 2;
}

if (process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === import.meta.filename)
{
    blockingStdio();
    process.exitCode = main(process.argv.slice(2));
}
