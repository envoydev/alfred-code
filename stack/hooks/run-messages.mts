// WHAT THE USER SAID SINCE THE RUN STARTED - the one reader both unasked routes of auto-run stand on (run-made.mts,
// prompt-asked.mts). It is strict: a refusal or stop word anywhere, a row or a message it cannot read, a transcript cut
// before the run or words it cannot judge give no run at all, so the guard asks. A false 'held' costs one question.
// A flat hook module by contract (the installer copies it by name, HOOK_MODULES).
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { transcriptTail } from './discard-consent.mts';
import type { TranscriptRow } from './discard-consent.mts';
import { LOCAL_ONLY_RE, harnessPrompt, opensPlain, typedRowText } from './hook-prelude-transcript.mts';

const require = createRequire(import.meta.url);
type Prelude = typeof import('./hook-prelude.mts');

export interface GuardPayload { tool_name?: unknown; tool_input?: unknown; transcript_path?: unknown; cwd?: unknown; agent_id?: unknown; session_id?: unknown }
// The rows, the messages that stand at the run's start, and the plain typed ones a grant may come from.
export interface Run { rows: TranscriptRow[]; starts: string[]; grants: string[] }
// `grants` says the text is the user's own typed or queued message; any other word of theirs can only hold.
interface Said { text: string; grants: boolean }
interface Block { type?: string; text?: string; is_error?: boolean; content?: unknown }
type AnyRow = TranscriptRow & {
    content?: unknown; origin?: { kind?: string } | null; toolDenialKind?: string;
    attachment?: { type?: string; origin?: { kind?: string } | null; prompt?: unknown };
    toolUseResult?: { answers?: unknown; annotations?: unknown };
};

export const RUN_START_SLACK_MS = 30 * 1000;
export const HELD_RE = /\b(?:no|not|never|none|nor|neither|nothing|dont|cannot|stop\w*|wait\w*|hold\w*|pause\w*|halt\w*|cancel\w*|scrap\w*|forg[eo]t\w*|undo\w*|leav\w*|keep\w*|kept|ignor\w*|untouched|hands[- ]off|stay(?:\s+\w+)?\s+away|avoid\w*|skip\w*|only|alone|read[- ]?only|just\s+read|myself|ask\s+me|before\s+you|unless|except|without|instead|forbidden|off[- ]limits|changed\s+my\s+mind|end\s+(?:the|this)\s+run|interrupted\s+by\s+user)\b|n['’]t\b/i;
// A letter of a script this list cannot judge.
const OTHER_SCRIPT_RE = /[^\P{L}\p{Script=Latin}]/u;
// Claude Code's own rejection of a permission prompt, and the kinds its row names one by.
const DECLINED_RE = /^The user doesn't want to proceed with/;
const DECLINED_KINDS = new Set(['user-rejected', 'interrupted']);
const CODE_SPAN_RE = /`[^`\n]+`/g;
const SPAN_MARK_RE = /\u0000(\d+)\u0000/g;
const SENTENCE_RE = /(?<=[.!?;])[ \t]+|\n+/;

// The sentences of one message; a code span is never cut.
export function sentencesOf(text: string): string[]
{
    const spans: string[] = [];
    return text.replace(CODE_SPAN_RE, (span) => `\u0000${spans.push(span) - 1}\u0000`)
        .split(SENTENCE_RE).filter((part) => part.trim())
        .map((part) => part.replace(SPAN_MARK_RE, (_all, at: string) => spans[Number(at)] ?? ''));
}

const textOf = (content: unknown): string =>
    (typeof content === 'string' ? content
        : Array.isArray(content) ? (content as Block[]).filter((b) => b && b.type === 'text').map((b) => b.text || '').join('\n') : '');

// The words of a result row: a declined prompt is a refusal whatever it says (null), an ask's answers can hold.
function resultWords(row: AnyRow, blocks: Block[]): Said[] | null
{
    if (DECLINED_KINDS.has(String(row.toolDenialKind)) || blocks.some((b) => b?.is_error === true && DECLINED_RE.test(textOf(b.content)))) return null;
    const { answers, annotations } = row.toolUseResult ?? {};
    const notes = Object.values(Object(annotations) as Record<string, { notes?: unknown } | null>).map((a) => a?.notes);
    return [...Object.values(Object(answers) as Record<string, unknown>), ...notes].filter(Boolean).map((text) => ({ text: String(text), grants: false }));
}

// What the user said in one row: [] for a row that is not theirs, null for a message of theirs that cannot be read.
function saidIn(row: AnyRow): Said[] | null
{
    if (row.isSidechain || row.isCompactSummary || row.isMeta) return [];
    if (row.type === 'queue-operation')
    {
        // Claude Code writes many enqueue rows with no content at all: they carry no words of anyone's.
        if (row.operation !== 'enqueue' || row.content === undefined) return [];
        if (typeof row.content !== 'string') return null;
        return harnessPrompt(row.content) ? [] : [{ text: row.content, grants: false }];
    }
    const queued = row.type === 'attachment' && row.attachment?.type === 'queued_command';
    const origin = (queued ? row.attachment?.origin : row.origin)?.kind;
    if ((!queued && row.type !== 'user') || (origin !== undefined && origin !== 'human')) return [];
    const content = queued ? row.attachment?.prompt : row.message?.content;
    if (!queued && Array.isArray(content) && (content as Block[]).some((b) => b?.type === 'tool_result')) return resultWords(row, content as Block[]);
    const text = textOf(content);
    if (!text.trim()) return null;
    if (harnessPrompt(text) || LOCAL_ONLY_RE.test(text) || /^\s*Stop hook feedback:/.test(text)) return [];
    const typed = queued ? origin === 'human' : typedRowText(row as unknown as Parameters<typeof typedRowText>[0]) !== '';
    return [{ text, grants: typed && opensPlain(text) }];
}

// The run of the transcript from `stampAt` (its first start) and `markerAt` (a later flow's start), or null where it holds.
function readRun(file: string, stampAt: number, markerAt: number): Run | null
{
    const tail = transcriptTail(file);
    if (!tail) return null;
    const rows: AnyRow[] = [];
    for (const line of tail.lines)
    {
        if (!line.trim()) continue;
        const row = JSON.parse(line) as AnyRow;
        if (!row || typeof row !== 'object') return null;
        rows.push(row);
    }
    const floor = stampAt - RUN_START_SLACK_MS;
    const atOf = (row: AnyRow): number => Date.parse(String(row.timestamp));
    if (tail.cut && !rows.some((row) => atOf(row) < floor)) return null;
    const said: (Said & { at: number })[] = [];
    for (const row of rows)
    {
        const at = atOf(row);
        if (at < floor) continue;
        const words = saidIn(row);
        if (!words) return null;
        said.push(...words.map((word) => ({ ...word, at })));
    }
    if (said.some((m) => OTHER_SCRIPT_RE.test(m.text))) return null;
    const since = Math.max(stampAt, markerAt);
    const opening = said.filter((m) => m.grants && m.at <= since && m.at > since - RUN_START_SLACK_MS).slice(-1);
    const starts = new Set([...said.filter((m) => m.at <= stampAt), ...opening]);
    if (said.some((m) => !starts.has(m) && HELD_RE.test(m.text))) return null;
    return { rows, starts: [...starts].map((m) => m.text), grants: [...opening, ...said.filter((m) => m.grants && m.at > since)].map((m) => m.text) };
}

// Whether an act may be judged for running unasked: the main session under auto-run, with a transcript and the part on.
function mayGoOn(payload: GuardPayload, hook: string, off: string, part: string): boolean
{
    const prelude = require('./hook-prelude.mts') as Prelude;
    const input = payload as Parameters<Prelude['autoRunFor']>[0];
    if (payload.agent_id || typeof payload.transcript_path !== 'string' || !payload.transcript_path) return false;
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
    const prelude = require('./hook-prelude.mts') as Prelude;
    const stamp = prelude.approvalStamp(payload as Parameters<Prelude['approvalStamp']>[0]);
    if (!stamp) return null;
    const stampAt = fs.statSync(stamp.file).mtimeMs;
    const marker = prelude.runMarkerFile(process.env.CLAUDE_PROJECT_DIR || String(payload.cwd ?? ''), payload.session_id);
    let markerAt = stampAt;
    try { if (marker) markerAt = fs.statSync(marker).mtimeMs; } catch { /* no marker: the stamp starts the run */ }
    const run = readRun(payload.transcript_path as string, stampAt, markerAt);
    runs.set(payload, run);
    return run;
}
