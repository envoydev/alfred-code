// WHAT THE USER SAID - the reader the unasked route of auto-run stands on (run-made.mts). Little is read into words: no
// message opens an act, any row a person could have written can ban or make the run's work older than the user's word,
// and a transcript it cannot read whole gives no run at all, so the guard asks.
// A flat hook module by contract (the installer copies it by name, HOOK_MODULES).
import { createRequire } from 'node:module';
import { transcriptTail } from './discard-consent.mts';
import type { TranscriptRow } from './discard-consent.mts';
import { LOCAL_ONLY_RE, harnessPrompt } from './hook-prelude-transcript.mts';

const require = createRequire(import.meta.url);
type Prelude = typeof import('./hook-prelude.mts');

export interface GuardPayload { tool_name?: unknown; tool_input?: unknown; transcript_path?: unknown; cwd?: unknown; agent_id?: unknown; session_id?: unknown; permission_mode?: unknown; tool_use_id?: unknown }
// The rows; when the newest message that is no bare go-ahead was written (a write is judged by it), and the newest of
// any kind (a discard is); and whether a message of the session refused anything, which holds everything.
export interface Run { rows: TranscriptRow[]; lastAt: number; seenAt: number; banAll: boolean }
// A message of a person's, or one that could be. Null holds everything (a declined prompt, an ask with no answer).
type Said = string | null;
interface Block { type?: string; text?: string; is_error?: boolean; content?: unknown }
type AnyRow = TranscriptRow & {
    content?: unknown; uuid?: string; parentUuid?: string | null; subtype?: string; origin?: { kind?: string } | null; toolDenialKind?: string;
    attachment?: { type?: string; origin?: { kind?: string } | null; prompt?: unknown };
    toolUseResult?: { answers?: unknown; annotations?: unknown };
};

const HELD_RE = /\b(?:no|not|never|none|nor|neither|nothing|dont|donot|cannot|cant|mustnt|shouldnt|stop\w*|wait\w*|hold\w*|pause\w*|halt\w*|cancel\w*|abort\w*|revert\w*|drop\w*|quit\w*|postpone\w*|hang\s+on|scrap\w*|forg[eo]t\w*|undo\w*|leav\w*|keep\w*|kept|ignor\w*|untouched|hands[- ]off|stay(?:\s+\w+)?\s+(?:away|in)|avoid\w*|skip\w*|only|alone|read[- ]?only|just\s+read|myself|editing|locked|wrong|ask\s+(?:me|first|before)|preserv\w*|retain\w*|refrain\w*|refus\w*|protect\w*|remain\w*|surviv\w*|off\s+the\s+table|save\s+all|check\s+with|review\w*|before\s+you|unless|except|without|instead|forbidden|off[- ]limits|changed\s+my\s+mind|turn\b[^.!?\n]*\boff|end\s+(?:the|this)\s+run|interrupted\s+by\s+user)\b|n['’`´‘]t\b/i;
// A refusal of these alone holds no file.
const PUSH_WORD = '(?:push|merge|release|publish|deploy|commit)(?:e?s|ing)?';
const PUSH_ONLY_RE = new RegExp(String.raw`^\s*(?:please\s+)?(?:do not|don't|never|no)\s+${PUSH_WORD}(?:(?:\s*,\s*(?:or\s+|and\s+)?|\s+(?:or|and|nor)\s+)${PUSH_WORD})*(?:\s+(?:anything|yet|it))?\s*[.!]*\s*$`, 'i');
// A whole message that says go on, and nothing else: it holds nothing.
const GO_AHEADS = new Set(['ok', 'okay', 'yes', 'y', 'go', 'go on', 'go ahead', 'continue', 'proceed', 'thanks', 'thank you', 'no problem go on', 'keep going', 'do not stop', 'carry on']);
// A letter of a script the word list cannot judge.
const OTHER_SCRIPT_RE = /[^\P{L}\p{Script=Latin}]/u;
// Claude Code's own rejection of a permission prompt, and the kinds its row names one by.
const DECLINED_RE = /^The user doesn't want to proceed with/;
const DECLINED_KINDS = new Set(['user-rejected', 'interrupted']);
// An ask's result as text, and the answers in it.
const ANSWER_RE = /^\s*(?:Your questions have been answered:|User has answered your questions:|The user answered:|The user (?:declined|chose not) to answer)|\btool use was rejected\b/i;
const ANSWER_PAIR_RE = /="([^"]*)"/g;
// Rows another program wrote: never a person's.
const NOT_A_PERSON = new Set(['task-notification', 'peer', 'coordinator']);
const CODE_SPAN_RE = /`[^`\n]+`/g;
const SPAN_MARK_RE = /\u0000(\d+)\u0000/g;
const SENTENCE_RE = /(?<=[.!?;])[ \t]+|\n+/;
// A question is no go-ahead, in any script's mark.
const QUESTION_RE = /[?？¿؟]/;

// The sentences of one message; a code span is never cut.
function sentencesOf(text: string): string[]
{
    const spans: string[] = [];
    return text.replace(CODE_SPAN_RE, (span) => `\u0000${spans.push(span) - 1}\u0000`)
        .split(SENTENCE_RE).filter((part) => part.trim())
        .map((part) => part.replace(SPAN_MARK_RE, (_all, at: string) => spans[Number(at)] ?? ''));
}

const textOf = (content: unknown): string =>
    (typeof content === 'string' ? content
        : Array.isArray(content) ? (content as Block[]).filter((b) => b && b.type === 'text').map((b) => b.text || '').join('\n') : '');

// The words of a result row: an ask's answers, a declined prompt, and any text block beside the result.
function resultWords(row: AnyRow, blocks: Block[]): Said[]
{
    if (DECLINED_KINDS.has(String(row.toolDenialKind))) return [null];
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

// What a person said, or could have, in one row: [] for another program's row, null for one that cannot be read.
function saidIn(row: AnyRow): Said[] | null
{
    if (row.isSidechain) return [];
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

// Whether the live branch, back from the newest row that has a uuid, links to its start: no where a link leads nowhere.
function chainHolds(rows: AnyRow[]): boolean
{
    const byId = new Map(rows.filter((row) => row.uuid).map((row) => [row.uuid, row]));
    const live = new Set<string>();
    let row = [...rows].reverse().find((r) => r.uuid);
    while (row?.uuid && !live.has(row.uuid))
    {
        live.add(row.uuid);
        if (!row.parentUuid) break;
        row = byId.get(row.parentUuid);
        if (!row) return false;
    }
    return true;
}

const isGoAhead = (text: string): boolean => !QUESTION_RE.test(text) && GO_AHEADS.has(text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim());

// Whether one message refuses anything but a push.
const refuses = (text: string): boolean => OTHER_SCRIPT_RE.test(text) || sentencesOf(text).some((sentence) => HELD_RE.test(sentence) && !PUSH_ONLY_RE.test(sentence));

// The run the whole transcript tells, or null where it cannot be read whole: cut, torn, compacted or with a broken chain.
function readRun(file: string): Run | null
{
    const tail = transcriptTail(file);
    if (!tail || tail.cut) return null;
    const rows: AnyRow[] = [];
    for (const line of tail.lines)
    {
        if (!line.trim()) continue;
        const row = JSON.parse(line) as AnyRow;
        if (!row || typeof row !== 'object' || row.isCompactSummary || row.subtype === 'compact_boundary') return null;
        rows.push(row);
    }
    if (!chainHolds(rows)) return null;
    const run: Run = { rows, lastAt: 0, seenAt: 0, banAll: false };
    for (const row of rows)
    {
        const words = saidIn(row);
        if (!words) return null;
        for (const word of words)
        {
            const at = Date.parse(String(row.timestamp));
            if (!Number.isFinite(at)) return null;
            run.seenAt = Math.max(run.seenAt, at);
            if (word !== null && isGoAhead(word)) continue;
            run.lastAt = Math.max(run.lastAt, at);
            run.banAll ||= word === null || refuses(word);
        }
    }
    return run;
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
