// WHAT THE USER SAID - the reader the unasked route of auto-run stands on (run-made.mts). No message opens an act; any
// row a person could have written can hold the route (run-words.mts says for how long) or make the run's work older than
// the user's word, and a transcript it cannot read gives no run at all, so the guard asks. The whole file is read,
// compactions and size aside (run-scan.mts).
// A flat hook module by contract (the installer copies it by name, HOOK_MODULES).
import { createRequire } from 'node:module';
import type { TranscriptRow } from './discard-consent.mts';
import { LOCAL_ONLY_RE, harnessPrompt } from './hook-prelude-transcript.mts';
import { callRows, scan } from './run-scan.mts';
import type { ReadRow } from './run-scan.mts';
import { heard } from './run-words.mts';

const require = createRequire(import.meta.url);
type Prelude = typeof import('./hook-prelude.mts');

export interface GuardPayload { tool_name?: unknown; tool_input?: unknown; transcript_path?: unknown; cwd?: unknown; agent_id?: unknown; session_id?: unknown; permission_mode?: unknown; tool_use_id?: unknown }
// When the newest message that is no bare go-ahead was written (a write is judged by it), and the newest of any kind (a
// discard is); whether a refusal or a stop holds everything; and the call rows that could bear on files of these names.
export interface Run { lastAt: number; seenAt: number; held: boolean; rows: (names: string[]) => TranscriptRow[] }
// What the rows read so far said; `standing` never ends, `stopped` ends with the next go-ahead or request.
interface SaidSoFar { lastAt: number; seenAt: number; standing: boolean; stopped: boolean }
// A message of a person's, or one that could be. Null holds for the session (a declined prompt, an ask with no answer).
type Said = string | null;
interface Block { type?: string; text?: string; is_error?: boolean; content?: unknown }
type AnyRow = ReadRow & {
    origin?: { kind?: string } | null; toolDenialKind?: string;
    attachment?: { type?: string; origin?: { kind?: string } | null; prompt?: unknown };
    toolUseResult?: { answers?: unknown; annotations?: unknown };
};

// Claude Code's own rejection of a permission prompt, and the kind its row names one by. An interrupted call is a stop.
const DECLINED_RE = /^The user doesn't want to proceed with/;
const DECLINED_KIND = 'user-rejected';
const INTERRUPTED_KIND = 'interrupted';
const INTERRUPTED_SAID = '[Request interrupted by user]';
// An ask's result as text, and the answers in it.
const ANSWER_RE = /^\s*(?:Your questions have been answered:|User has answered your questions:|The user answered:|The user (?:declined|chose not) to answer)|\btool use was rejected\b/i;
const ANSWER_PAIR_RE = /="([^"]*)"/g;
// Rows another program wrote: never a person's.
const NOT_A_PERSON = new Set(['task-notification', 'peer', 'coordinator']);

const textOf = (content: unknown): string =>
    (typeof content === 'string' ? content
        : Array.isArray(content) ? (content as Block[]).filter((b) => b && b.type === 'text').map((b) => b.text || '').join('\n') : '');

// The words of a result row: an ask's answers, a declined prompt, and any text block beside the result.
function resultWords(row: AnyRow, blocks: Block[]): Said[]
{
    if (row.toolDenialKind === INTERRUPTED_KIND) return [INTERRUPTED_SAID];
    if (row.toolDenialKind === DECLINED_KIND) return [null];
    const { answers, annotations } = row.toolUseResult ?? {};
    const notes = Object.values(Object(annotations) as Record<string, { notes?: unknown } | null>).map((a) => a?.notes);
    const given = [...Object.values(Object(answers) as Record<string, unknown>), ...notes].filter(Boolean).map(String);
    const out: Said[] = [...given];
    for (const block of blocks)
    {
        if (block?.type === 'text') { if (block.text?.trim() && !harnessPrompt(block.text)) out.push(block.text); continue; }
        const text = textOf(block?.content);
        if (block?.is_error === true && DECLINED_RE.test(text)) out.push(null);
        else if (!given.length && ANSWER_RE.test(text))
        {
            const read = [...text.matchAll(ANSWER_PAIR_RE)].map((m) => m[1] ?? '');
            out.push(...(read.length ? read : [null]));
        }
    }
    return out;
}

// What a person said, or could have, in one row: [] for another program's row or a compaction's summary, null for one
// that cannot be read.
function saidIn(row: AnyRow): Said[] | null
{
    if (row.isSidechain || row.isCompactSummary) return [];
    if (row.type === 'queue-operation')
    {
        // Claude Code writes many enqueue rows with no content at all: they carry no words of anyone's.
        if (row.operation !== 'enqueue' || row.content === undefined) return [];
        if (typeof row.content !== 'string') return null;
        return harnessPrompt(row.content) ? [] : [row.content];
    }
    const queued = row.type === 'attachment' && row.attachment?.type === 'queued_command';
    const origin = (queued ? row.attachment?.origin : row.origin)?.kind;
    // An injected row with no origin is the harness's own (a skill body, a reminder); one with an origin is not.
    if ((!queued && row.type !== 'user') || NOT_A_PERSON.has(String(origin)) || (row.isMeta && origin === undefined)) return [];
    const content = queued ? row.attachment?.prompt : row.message?.content;
    if (!queued && Array.isArray(content) && (content as Block[]).some((b) => b?.type === 'tool_result')) return resultWords(row, content as Block[]);
    const text = textOf(content);
    if (!text.trim()) return null;
    if (harnessPrompt(text) || LOCAL_ONLY_RE.test(text) || /^\s*Stop hook feedback:/.test(text)) return [];
    return [text];
}

const nothingSaid = (): SaidSoFar => ({ lastAt: 0, seenAt: 0, standing: false, stopped: false });
const soundSaid = (said: unknown): boolean =>
{
    const s = said as SaidSoFar | null;
    return !!s && Number.isFinite(s.lastAt) && Number.isFinite(s.seenAt) && typeof s.standing === 'boolean' && typeof s.stopped === 'boolean';
};

// One row's words into what was said so far; false where the row cannot be read.
function hear(row: ReadRow, said: SaidSoFar): boolean
{
    const words = saidIn(row as AnyRow);
    if (!words) return false;
    for (const word of words)
    {
        const at = Date.parse(String(row.timestamp));
        if (!Number.isFinite(at)) return false;
        said.seenAt = Math.max(said.seenAt, at);
        const got = word === null ? null : heard(word);
        if (!got?.goAhead)
        {
            said.lastAt = Math.max(said.lastAt, at);
            said.standing ||= !got || got.standing;
        }
        if (got?.stop) said.stopped = true;
        else if (got?.releases) said.stopped = false;
    }
    return true;
}

// The run the whole transcript tells, or null where it cannot be read: a broken or torn row, a chain with a row gone.
function readRun(file: string): Run | null
{
    const read = scan(file, nothingSaid, soundSaid, hear);
    if (read.broken || read.open.size) return null;
    const { lastAt, seenAt, standing, stopped } = read.said;
    return { lastAt, seenAt, held: standing || stopped, rows: (names) => callRows(file, names) };
}

// Whether an act may be judged for running unasked: the main session under auto-run, with a transcript and the part on,
// below level high and in a permission mode that would not keep the prompt or refuse it.
function mayGoOn(payload: GuardPayload, hook: string, off: string, part: string): boolean
{
    const prelude = require('./hook-prelude.mts') as Prelude;
    const input = payload as Parameters<Prelude['autoRunFor']>[0];
    if (payload.agent_id || typeof payload.transcript_path !== 'string' || !payload.transcript_path) return false;
    if (prelude.guardLevel() === 'high' || payload.permission_mode === 'plan' || payload.permission_mode === 'dontAsk') return false;
    return !prelude.hookDisabled(off) && !prelude.partOff(hook, part) && prelude.autoRunFor(input) && !prelude.pluginWalkNow(input);
}

// One read for one call, whatever the number of targets.
const runs = new WeakMap<GuardPayload, Run | null>();
// The run where this call may go on unasked, else null. It throws on a row that does not parse: the guard then asks.
export function runOf(payload: GuardPayload, hook: string, off: string, part: string): Run | null
{
    if (!mayGoOn(payload, hook, off, part)) return null;
    const known = runs.get(payload);
    if (known !== undefined) return known;
    const run = readRun(payload.transcript_path as string);
    runs.set(payload, run);
    return run;
}
