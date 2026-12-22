// WHAT THE USER SAID - the one reader both unasked routes of auto-run stand on (run-made.mts, prompt-asked.mts). Little
// is read into words: only the newest message that is no bare go-ahead can grant, any row a person could have written can
// end a grant or ban, and a transcript it cannot read whole gives no run at all, so the guard asks.
// A flat hook module by contract (the installer copies it by name, HOOK_MODULES).
import { createRequire } from 'node:module';
import { transcriptTail } from './discard-consent.mts';
import type { TranscriptRow } from './discard-consent.mts';
import { LOCAL_ONLY_RE, harnessPrompt, opensPlain, typedRowText } from './hook-prelude-transcript.mts';

const require = createRequire(import.meta.url);
type Prelude = typeof import('./hook-prelude.mts');

export interface GuardPayload { tool_name?: unknown; tool_input?: unknown; transcript_path?: unknown; cwd?: unknown; agent_id?: unknown; session_id?: unknown; permission_mode?: unknown; tool_use_id?: unknown }
// The rows; when the newest message that is no bare go-ahead was written; its text where it may grant; and what the
// session's refusals hold - everything, or the files and folders they name.
export interface Run { rows: TranscriptRow[]; lastAt: number; grant: string | null; banAll: boolean; banned: string[] }
// A message of a person's, or one that could be. `text` null holds everything (a declined prompt, an ask with no answer).
interface Said { text: string | null; grants: boolean }
interface Block { type?: string; text?: string; is_error?: boolean; content?: unknown }
type AnyRow = TranscriptRow & {
    content?: unknown; uuid?: string; parentUuid?: string | null; subtype?: string; origin?: { kind?: string } | null; toolDenialKind?: string;
    attachment?: { type?: string; origin?: { kind?: string } | null; prompt?: unknown };
    toolUseResult?: { answers?: unknown; annotations?: unknown };
};

export const HELD_RE = /\b(?:no|not|never|none|nor|neither|nothing|dont|donot|cannot|cant|mustnt|shouldnt|stop\w*|wait\w*|hold\w*|pause\w*|halt\w*|cancel\w*|abort\w*|revert\w*|drop\w*|quit\w*|postpone\w*|hang\s+on|scrap\w*|forg[eo]t\w*|undo\w*|leav\w*|keep\w*|kept|ignor\w*|untouched|hands[- ]off|stay(?:\s+\w+)?\s+(?:away|in)|avoid\w*|skip\w*|only|alone|read[- ]?only|just\s+read|myself|editing|locked|wrong|ask\s+(?:me|first)|check\s+with|review\w*|before\s+you|unless|except|without|instead|forbidden|off[- ]limits|changed\s+my\s+mind|turn\b[^.!?\n]*\boff|end\s+(?:the|this)\s+run|interrupted\s+by\s+user)\b|n['’`´‘]t\b/i;
// A refusal of these alone holds no file.
const PUSH_WORD = '(?:push|merge|release|publish|deploy|commit)(?:e?s|ing)?';
export const PUSH_ONLY_RE = new RegExp(String.raw`^\s*(?:please\s+)?(?:do not|don't|never|no)\s+${PUSH_WORD}(?:(?:\s*,\s*(?:or\s+|and\s+)?|\s+(?:or|and|nor)\s+)${PUSH_WORD})*(?:\s+(?:anything|yet|it))?\s*[.!]*\s*$`, 'i');
// A whole message that says go on, and nothing else: it neither grants nor holds.
const GO_AHEADS = new Set(['ok', 'okay', 'yes', 'y', 'go', 'go on', 'go ahead', 'continue', 'proceed', 'thanks', 'thank you', 'no problem go on', 'keep going', 'do not stop', 'carry on']);
// A letter of a script the word list cannot judge.
const OTHER_SCRIPT_RE = /[^\P{L}\p{Script=Latin}]/u;
// Claude Code's own rejection of a permission prompt, and the kinds its row names one by.
const DECLINED_RE = /^The user doesn't want to proceed with/;
const DECLINED_KINDS = new Set(['user-rejected', 'interrupted']);
// An ask's result as text, and the answers in it.
const ANSWER_RE = /^\s*(?:Your questions have been answered:|The user answered:|The user (?:declined|chose not) to answer)|\btool use was rejected\b/i;
const ANSWER_PAIR_RE = /="([^"]*)"/g;
// Rows another program wrote: never a person's.
const NOT_A_PERSON = new Set(['task-notification', 'peer', 'coordinator']);
const CODE_SPAN_RE = /`[^`\n]+`/g;
const SPAN_MARK_RE = /\u0000(\d+)\u0000/g;
const SENTENCE_RE = /(?<=[.!?;])[ \t]+|\n+/;
// A file or folder a sentence names by a path from the root or the home folder.
const NAMED_RE = /(?<![^\s`'"(])~?\/[^\s`'",;()]*/g;
const UNREADABLE_PATH_RE = /[*?[{$]/;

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
const held = (text: string | null): Said => ({ text, grants: false });

// The words of a result row: an ask's answers, a declined prompt, and any text block beside the result.
function resultWords(row: AnyRow, blocks: Block[]): Said[]
{
    if (DECLINED_KINDS.has(String(row.toolDenialKind))) return [held(null)];
    const { answers, annotations } = row.toolUseResult ?? {};
    const notes = Object.values(Object(annotations) as Record<string, { notes?: unknown } | null>).map((a) => a?.notes);
    const given = [...Object.values(Object(answers) as Record<string, unknown>), ...notes].filter(Boolean).map((text) => held(String(text)));
    const out: Said[] = [...given];
    for (const block of blocks)
    {
        if (block?.type === 'text') { if (block.text?.trim() && !harnessPrompt(block.text)) out.push(held(block.text)); continue; }
        const text = textOf(block?.content);
        if (block?.is_error === true && DECLINED_RE.test(text)) out.push(held(null));
        else if (!given.length && ANSWER_RE.test(text))
        {
            const read = [...text.matchAll(ANSWER_PAIR_RE)].map((m) => held(m[1] ?? ''));
            out.push(...(read.length ? read : [held(null)]));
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
        return harnessPrompt(row.content) ? [] : [held(row.content)];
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
    const typed = queued ? origin === 'human' : (origin === undefined || origin === 'human') && typedRowText(row as unknown as Parameters<typeof typedRowText>[0]) !== '';
    return [{ text, grants: typed && opensPlain(text) }];
}

// The uuids of the live branch: back from the newest row that has one. Null where a link leads nowhere.
function liveChain(rows: AnyRow[]): Set<string> | null
{
    const byId = new Map(rows.filter((row) => row.uuid).map((row) => [row.uuid, row]));
    const live = new Set<string>();
    let row = [...rows].reverse().find((r) => r.uuid);
    while (row?.uuid && !live.has(row.uuid))
    {
        live.add(row.uuid);
        if (!row.parentUuid) break;
        row = byId.get(row.parentUuid);
        if (!row) return null;
    }
    return live;
}

const isGoAhead = (text: string): boolean => GO_AHEADS.has(text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim());

// What one message's refusals hold: everything, or the paths its refusing sentences name.
function banOf(text: string, run: Run): void
{
    if (OTHER_SCRIPT_RE.test(text)) run.banAll = true;
    for (const sentence of sentencesOf(text))
    {
        if (!HELD_RE.test(sentence) || PUSH_ONLY_RE.test(sentence)) continue;
        const named = (sentence.match(NAMED_RE) ?? []).map((word) => word.replace(/[.!?:]+$/, ''));
        if (!named.length || named.some((word) => UNREADABLE_PATH_RE.test(word))) run.banAll = true;
        else run.banned.push(...named);
    }
}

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
    const live = liveChain(rows);
    if (!live) return null;
    const run: Run = { rows, lastAt: 0, grant: null, banAll: false, banned: [] };
    for (const row of rows)
    {
        const words = saidIn(row);
        if (!words) return null;
        for (const word of words)
        {
            if (word.text !== null && isGoAhead(word.text)) continue;
            const at = Date.parse(String(row.timestamp));
            if (!Number.isFinite(at)) return null;
            run.lastAt = Math.max(run.lastAt, at);
            run.grant = word.grants && (!row.uuid || live.has(row.uuid)) ? word.text : null;
            if (word.text === null) run.banAll = true;
            else banOf(word.text, run);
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
