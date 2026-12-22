// THE USER'S PROMPT ASKED FOR IT (the user's rule of 2026-12-22): under auto-run an outside read, create or edit goes on
// unasked where a message the user TYPED or queued since the run started plainly asks for that path, or says to run that
// command. Read by the outside guard only, main session only. Every other form asks: pasted, fenced or quoted text, a
// negated or limiting sentence, a harness, hook or agent text, a secret, a guard file, a delete.
// A flat hook module by contract (the installer copies it by name, HOOK_MODULES).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { transcriptRows } from './discard-consent.mts';
import type { TranscriptRow } from './discard-consent.mts';
import { typedRowText } from './hook-prelude-transcript.mts';
import { CD_LEAD_RE, alwaysAsks, mayGoOn, plainWriteCall, realOf, within } from './run-made.mts';
import type { GuardPayload } from './run-made.mts';

const require = createRequire(import.meta.url);
type Prelude = typeof import('./hook-prelude.mts');
type Patterns = typeof import('./guard-stop-contract-patterns.mts');
type Credentials = typeof import('./guard-stop-contract-credentials.mts');
type StopRow = Parameters<Patterns['typedText']>[0];

export type Act = { kind: 'read' | 'write'; path: string } | { kind: 'command'; command: string };
// One message of the user's: all of it, and what is left with the text they did not write themselves taken out.
interface Message { at: number; all: string; own: string }
interface Sentence { text: string; spans: string[] }
type OriginRow = TranscriptRow & { origin?: { kind?: string } | null; permissionDecision?: unknown };

export const PROMPT_ASKED_OFF = 'guard-prompt-asked';
// The starting prompt's row is written just before the run's stamp or marker: this far back it is still the start.
const START_SLACK_MS = 30 * 1000;
const QUOTED_BY_OTHERS_RE = [/<(pasted_content|system-reminder)\b[^>]*>[\s\S]*?(?:<\/\1\b[^>]*>|$)/g, /(`{3,}|~{3,})[\s\S]*?(?:\1|$)/g, /^[ \t]*>.*$/gm, /<(command-name|command-message)>[\s\S]*?<\/\1>/g, /<\/?command-args>/g];
const CODE_SPAN_RE = /`([^`\n]+)`/g;
const SPAN_MARK_RE = /\u0000(\d+)\u0000/g;
const SENTENCE_RE = /(?<=[.!?])[ \t]+|\n+/;
const NEGATION_RE = /\b(?:no|not|never|none|without|except|only\s+read|instead\s+of|dont|cannot|avoid|skip|nor|neither|nothing|forbidden|off[- ]limits|alone)\b|n['’]t\b/i;
const READ_ONLY_RE = /\bread[- ]only\b/i;
const WRITE_VERB_RE = /(?:^|[^\w-])(?:write|save|create|add|edit|update|change|fix|copy|move|put|sync)(?![\w-])/i;
const RUN_OPENER_RE = /^\s*(?:[-*]\s+|\d+\.\s+)?(?:run|execute)\b/i;
const NAMED_PATH_RE = /(?<![\w.~:/\\-])~?\/[^\s`'"<>|;,()[\]{}*?]*/g;
const GLOB_NEXT_RE = /[*?[{]/;
const PATH_TAIL_RE = /[.!:]+$|(?<=.)\/+$/;
// A read through the shell goes on only for plain readers, piped or alone.
const PLAIN_READER_RE = /^\s*(?:cat|head|tail|ls|grep|rg|wc|stat|file|diff|tree)(?:[ \t]|$)/;
const NOT_A_PLAIN_READ_RE = /[;&\n\r`$()<>]|--pre\b/;
const MIN_PATH_FOLDERS = 2;

const bare = (text: string): string => QUOTED_BY_OTHERS_RE.reduce((left, re) => left.replace(re, ' '), text);
const joined = (command: string): string => command.replace(/[ \t]+/g, ' ').trim();

function sentencesOf(text: string): Sentence[]
{
    const spans: string[] = [];
    const masked = text.replace(CODE_SPAN_RE, (_all, inner: string) => `\u0000${spans.push(inner) - 1}\u0000`);
    return masked.split(SENTENCE_RE).filter((part) => part.trim()).map((part) =>
    {
        const held: string[] = [];
        const whole = part.replace(SPAN_MARK_RE, (_all, at: string) => { const span = spans[Number(at)] ?? ''; held.push(span); return `\`${span}\``; });
        return { text: whole, spans: held };
    });
}

// What the user typed or queued in one row, else null: never a tool result, a meta, seat or harness row, or another
// agent's message.
function messageOf(row: OriginRow): Message | null
{
    const patterns = require('./guard-stop-contract-patterns.mts') as Patterns;
    const prelude = require('./hook-prelude.mts') as Prelude;
    if (row.isSidechain || row.isCompactSummary || row.isMeta || (row.origin && row.origin.kind !== 'human')) return null;
    const text = patterns.typedText(row as unknown as StopRow, prelude.harnessPrompt);
    if (text === null) return null;
    // A `!` line's rows and a local command's output are the harness's whole (LOCAL_ONLY_RE), and a tool result is no turn.
    if (patterns.queuedPrompt(row as unknown as StopRow) === null && !typedRowText(row as unknown as Parameters<typeof typedRowText>[0])) return null;
    return { at: Date.parse(String(row.timestamp)), all: text, own: bare(text) };
}

// The messages of the run: the starting prompt and every one after it. A row with no time cannot grant, only refuse.
function runMessages(rows: TranscriptRow[], since: number): { grant: Message[]; refuse: Message[] }
{
    const all = rows.map(messageOf).filter((m): m is Message => m !== null);
    const after = all.filter((m) => m.at > since);
    const start = all.filter((m) => m.at <= since && m.at > since - START_SLACK_MS).slice(-1);
    return { grant: [...start, ...after], refuse: [...start, ...after, ...all.filter((m) => !Number.isFinite(m.at))] };
}

// The real path of one the message names: absolute or `~/`, no `..`, and deep enough to mean one tree - never the root,
// a folder under it, the home folder, another user's, or anything above home.
function namedPath(written: string): string | null
{
    if (written.split('/').includes('..')) return null;
    const home = realOf(os.homedir());
    const full = written.startsWith('~/') ? path.join(os.homedir(), written.slice(2)) : written;
    if (!path.isAbsolute(full) || home === null) return null;
    const deep = (at: string): boolean => at.slice(path.parse(at).root.length).split(path.sep).filter(Boolean).length >= MIN_PATH_FOLDERS
        && !within(home, at) && path.dirname(at) !== path.dirname(home);
    const real = realOf(path.resolve(full));
    return real !== null && deep(path.resolve(full)) && deep(real) ? real : null;
}

// The paths one sentence names, each with the place it stands at.
function pathsIn(sentence: string): { real: string; at: number }[]
{
    const found: { real: string; at: number }[] = [];
    for (const m of sentence.matchAll(NAMED_PATH_RE))
    {
        if (GLOB_NEXT_RE.test(sentence.charAt(m.index + m[0].length))) continue;
        const real = namedPath(m[0].replace(PATH_TAIL_RE, ''));
        if (real !== null) found.push({ real, at: m.index });
    }
    return found;
}

const refuses = (sentence: string, act: Act): boolean => NEGATION_RE.test(sentence) || (act.kind === 'write' && READ_ONLY_RE.test(sentence));

// Whether one sentence takes the act back: a negated or limiting one that names the path, or spells the command.
function takenBack(sentence: Sentence, act: Act): boolean
{
    if (!refuses(sentence.text, act)) return false;
    if (act.kind === 'command') return sentence.spans.some((span) => joined(span) === joined(act.command));
    const target = realOf(act.path);
    return target === null || pathsIn(sentence.text).some(({ real }) => within(target, real) || within(real, target));
}

function asksFor(sentence: Sentence, act: Act): boolean
{
    if (refuses(sentence.text, act)) return false;
    if (act.kind === 'command') return RUN_OPENER_RE.test(sentence.text) && sentence.spans.some((span) => joined(span) === joined(act.command));
    const target = realOf(act.path);
    return target !== null && pathsIn(sentence.text).some(({ real, at }) => within(target, real) && (act.kind === 'read' || WRITE_VERB_RE.test(sentence.text.slice(0, at))));
}

// Whether the user's own messages of this run ask for the act. A typed stop of the run, or a later sentence that takes it
// back, ends it.
export function promptAsked(rows: TranscriptRow[], act: Act, since: number): boolean
{
    if (act.kind === 'command' && /[\n\r]/.test(act.command.trim())) return false;
    const { grant, refuse } = runMessages(rows, since);
    const { stopsRun } = require('./guard-stop-contract-credentials.mts') as Credentials;
    if (refuse.some((m) => stopsRun(m.all) || sentencesOf(m.all).some((s) => takenBack(s, act)))) return false;
    return grant.some((m) => sentencesOf(m.own).some((s) => asksFor(s, act)));
}

// The rows and the run's start where an act may be judged, else null: the stamp's time, or the run marker's when newer.
function runOf(payload: GuardPayload): { rows: TranscriptRow[]; since: number } | null
{
    if (!mayGoOn(payload, 'guard-cross-project-write', PROMPT_ASKED_OFF, 'prompt-asked')) return null;
    const prelude = require('./hook-prelude.mts') as Prelude;
    const input = payload as Parameters<Prelude['approvalStamp']>[0];
    const stamp = prelude.approvalStamp(input);
    if (!stamp) return null;
    const marker = prelude.runMarkerFile(process.env.CLAUDE_PROJECT_DIR || String(payload.cwd ?? ''), payload.session_id);
    let since = fs.statSync(stamp.file).mtimeMs;
    try { if (marker) since = Math.max(since, fs.statSync(marker).mtimeMs); } catch { /* no marker: the stamp starts the run */ }
    return { rows: transcriptRows(payload.transcript_path as string), since };
}

const commandOf = (payload: GuardPayload): string | null =>
    (payload.tool_name === 'Bash' ? String((payload.tool_input as { command?: unknown } | null | undefined)?.command ?? '').trim() : null);
const guarded = (file: string): boolean => { const real = realOf(file); return real === null || alwaysAsks(file) || alwaysAsks(real); };

// Whether an outside create or edit of this target was asked for. The caller says the act writes content. Never throws.
export function promptWrite(payload: GuardPayload, abs: string): boolean
{
    try
    {
        const run = guarded(abs) ? null : runOf(payload);
        if (!run) return false;
        const command = commandOf(payload);
        if (command !== null && promptAsked(run.rows, { kind: 'command', command }, run.since)) return true;
        return plainWriteCall(payload, abs) && promptAsked(run.rows, { kind: 'write', path: abs }, run.since);
    }
    catch { return false; }
}

const plainRead = (command: string): boolean =>
{
    const rest = command.replace(CD_LEAD_RE, '');
    return !NOT_A_PLAIN_READ_RE.test(rest) && rest.split('|').every((part) => PLAIN_READER_RE.test(part));
};

// The read hits the user's messages did not ask for. Never throws: a failure keeps every hit.
export function readsNotAsked<Hit extends { path: string }>(payload: GuardPayload, hits: Hit[]): Hit[]
{
    try
    {
        const run = hits.length ? runOf(payload) : null;
        if (!run) return hits;
        const command = commandOf(payload);
        const ran = command !== null && promptAsked(run.rows, { kind: 'command', command }, run.since);
        const readable = command === null || plainRead(command);
        return hits.filter((hit) => guarded(hit.path) || !(ran || (readable && promptAsked(run.rows, { kind: 'read', path: hit.path }, run.since))));
    }
    catch { return hits; }
}
