// mode-go-on.mts - what waits when auto-run is switched: an approval, a question, a flow or a piece of work, read from the
// session's transcript, as the one `Go on:` line that follows the switch's `[mode]` line. A throw says nothing.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { ACT_APPROVE_LABEL_RE } from './away-acts-reads-constants.mts';
import { CHANGED_MIND_RE, TAKEN_BACK_RE } from './auto-approval-constants.mts';
import { STANDING_TAIL_BYTES } from './mode-queue-constants.mts';
import { GO_FLOW, GO_OFF, GO_PLAN, GO_PLAN_ASK, GO_QUESTION, GO_QUESTION_ASK, GO_WORK } from './mode-words-constants.mts';
import type { Row } from './hook-prelude-types.mts';
import type { Payload } from './mode-types.mts';
const require = createRequire(import.meta.url);

const NAMED_MAX = 160;
const WAITING_RE = /^Waiting for your approval:[ \t]*(\S.*)$/;
const FENCE_LINE_RE = /^\s*(?:```|~~~)/;
// A close's own labels: the flow they end is done.
// A whole message that only stops or drops the work, however politely it asks.
const ONLY_STOPS_RE = /^(?:(?:(?:please|just|why|can|could|will|should|we|you|don['’]t)[\s,]+)*(?:stop|wait|cancel|drop|forget|leave|(?:do not|don['’]t)\s+(?:continue|go on))(?:[\s,]+(?:it|that|this|there|now|please))*)\s*[.!?]*$/i;
// These leave the last piece alone: typed during a turn they drop what was asked, never the flow under it.
const LEAVES_PIECE_RE = /^(?:leave it as it is|forget about it|no more|(?:do not|don['’]t) do (?:it|that|this|anything))\s*[.!?]*$/i;
const CLOSE_RE = /^(?:\*\*)?(?:Result|Done|Left for you):/m;

interface Ask { question: string; plan: boolean; timedOut: boolean }
interface Seen
{
    asks: Map<string, Ask>;
    reply: string;          // the last reply since the newest message of the user's
    flow: string;           // the typed flow command still open
    stopped: boolean;       // the newest row of the user's side is their stop
    request: string;        // the newest message of the user's that is no switch; '' where it stops or takes back
    todos: boolean;
    tasks: Map<string, boolean>;   // a task's id, and whether it is open
    created: Map<string, string>;  // a TaskCreate's call, and the id it took until its result names one
}

type Block = { type?: string; id?: string; name?: string; text?: string; tool_use_id?: string; input?: Record<string, unknown> };
const blocksOf = (row: Row): Block[] => (Array.isArray(row.message?.content) ? row.message.content as Block[] : []);

function assistant(row: Row, seen: Seen): void
{
    const text = blocksOf(row).filter((b) => b.type === 'text').map((b) => String(b.text ?? '')).join('\n');
    if (text.trim()) { seen.reply = text; if (CLOSE_RE.test(text)) seen.flow = ''; }
    for (const block of blocksOf(row))
    {
        if (block.type !== 'tool_use') continue;
        const input = block.input ?? {};
        if (block.name === 'AskUserQuestion')
        {
            const [first] = (input.questions ?? []) as { question?: unknown; options?: { label?: unknown }[] }[];
            seen.asks.set(String(block.id), { question: String(first?.question ?? ''), timedOut: false,
                plan: (first?.options ?? []).some((option) => ACT_APPROVE_LABEL_RE.test(String(option.label ?? ''))) });
        }
        if (block.name === 'TodoWrite') seen.todos = ((input.todos ?? []) as { status?: unknown }[]).some((todo) => todo.status !== 'completed');
        if (block.name === 'TaskCreate')
        {
            const id = String(seen.created.size + 1);
            seen.created.set(String(block.id), id);
            seen.tasks.set(id, true);
        }
        if (block.name === 'TaskUpdate' && input.status) seen.tasks.set(String(input.taskId), !['completed', 'deleted'].includes(String(input.status)));
    }
}

// The results of a row: an ask's answer closes it, a timeout does not.
function results(row: Row, seen: Seen): void
{
    const { askTimedOut } = require('./hook-prelude-transcript.mts') as typeof import('./hook-prelude-transcript.mts');
    for (const block of blocksOf(row))
    {
        if (block.type !== 'tool_result') continue;
        const id = String(block.tool_use_id);
        const made = seen.created.get(id);
        const named = (row as { toolUseResult?: { task?: { id?: unknown } } }).toolUseResult?.task?.id;
        if (made !== undefined && named !== undefined) { seen.tasks.delete(made); seen.tasks.set(String(named), true); }
        const ask = seen.asks.get(id);
        if (ask && askTimedOut((row as { toolUseResult?: unknown }).toolUseResult)) ask.timedOut = true;
        else seen.asks.delete(id);
    }
}

// Whether a message stops or takes back what was asked, by the words the run's own readers hold.
function takesBack(text: string): boolean
{
    const { heard } = require('./run-words.mts') as typeof import('./run-words.mts');
    const { stopsRun } = require('./guard-stop-contract-credentials.mts') as typeof import('./guard-stop-contract-credentials.mts');
    return ONLY_STOPS_RE.test(text.trim()) || LEAVES_PIECE_RE.test(text.trim()) || heard(text).stop || TAKEN_BACK_RE.test(text) || CHANGED_MIND_RE.test(text) || stopsRun(text);
}
// A question asks for no work and takes none back: the run stands as it was.
const onlyAsks = (text: string): boolean => text.trim().endsWith('?') && !takesBack(text);
// The wait a reply ends on: its last line, where no code fence holds it.
function waitingOn(reply: string): string | undefined
{
    const lines = reply.trimEnd().split('\n');
    const last = (lines.pop() ?? '').trim();
    return lines.filter((line) => FENCE_LINE_RE.test(line)).length % 2 ? undefined : WAITING_RE.exec(last)?.[1];
}

function read(file: string): Seen
{
    const { saidPlain, rowOf } = require('./hook-prelude-transcript.mts') as typeof import('./hook-prelude-transcript.mts');
    const prelude = require('./hook-prelude.mts') as typeof import('./hook-prelude.mts');
    const { isInterruptRow } = require('./guard-stop-contract-steps-5.mts') as typeof import('./guard-stop-contract-steps-5.mts');
    const { spelled } = require('./mode-texts.mts') as typeof import('./mode-texts.mts');
    const seen: Seen = { asks: new Map(), reply: '', flow: '', stopped: false, request: '', todos: false, tasks: new Map(), created: new Map() };
    const fd = fs.openSync(file, 'r');
    let text = '';
    try
    {
        const size = fs.fstatSync(fd).size;
        const bytes = Buffer.alloc(Math.min(size, STANDING_TAIL_BYTES));
        text = bytes.toString('utf8', 0, fs.readSync(fd, bytes, 0, bytes.length, size - bytes.length));
    }
    finally { fs.closeSync(fd); }
    const track = {};
    for (const line of text.split('\n'))
    {
        const row = line ? rowOf(Buffer.from(line)) as Row | null : null;
        if (!row || row.isSidechain) continue;
        const stop = row.type === 'user' && !row.isMeta && isInterruptRow(row as Parameters<typeof isInterruptRow>[0]);
        // the stop row is no reply of the user's: it ends no flow
        if (!stop && prelude.flowEndStep(track, row) === 'end') seen.flow = '';
        if (row.type === 'assistant') { assistant(row, seen); continue; }
        // a word typed during the turn leaves an attachment, never a user row
        const midTurn = row.type === 'attachment';
        if (!midTurn)
        {
            if (row.type !== 'user' || row.isMeta || row.isCompactSummary) continue;
            if (stop) { seen.stopped = true; seen.reply = ''; continue; }
            if (blocksOf(row).some((b) => b.type === 'tool_result')) { results(row, seen); continue; }
        }
        const typed = spelled(saidPlain(row));
        if (!typed) continue;
        const flags = prelude.modeFlags(typed);
        if (flags.mode) continue;   // a switch answers nothing and asks for nothing
        if (!midTurn) { seen.asks.clear(); seen.reply = ''; seen.stopped = false; }
        if (onlyAsks(typed) && !prelude.runMarkerSkill(flags)) continue;
        const stopped = takesBack(typed);
        if (prelude.runMarkerSkill(flags)) seen.flow = typed;
        else if (stopped && !(midTurn && LEAVES_PIECE_RE.test(typed.trim()))) seen.flow = '';
        seen.request = stopped ? '' : typed;
        seen.todos = false;
        seen.tasks.clear();
    }
    return seen;
}

// `who`: the word typed after `on`; '' for a bare one, which reads as away.
export function goOn(payload: Payload, turned: 'on' | 'off', who: '' | 'present' | 'away', root: string): string
{
    try
    {
        const file = String(payload.transcript_path ?? '');
        if (!file) return '';
        const seen = read(file);
        const open = [...seen.asks.values()];
        const work = seen.todos || [...seen.tasks.values()].includes(true);
        if (turned === 'off') return seen.flow || work ? GO_OFF : '';
        const prelude = require('./hook-prelude.mts') as typeof import('./hook-prelude.mts');
        const named = (text: string): string => prelude.redactShapes(prelude.joinLines(text).trim()).slice(0, NAMED_MAX);
        const asks = who === 'present';
        const plan = open.find((ask) => ask.plan)?.question || waitingOn(seen.reply);
        if (plan) return (asks ? GO_PLAN_ASK : GO_PLAN)(named(plan));
        const { endsOnQuestion } = require('./guard-stop-contract-stop-1.mts') as typeof import('./guard-stop-contract-stop-1.mts');
        if (open.some((ask) => ask.timedOut) || endsOnQuestion(seen.reply)) return asks ? GO_QUESTION_ASK : GO_QUESTION;
        if (seen.flow)
        {
            // the run's marker stands from here, so its Stop holds read it as a run
            const session = String(payload.session_id ?? '');
            const marker = prelude.runMarkerFile(root, session);
            if (marker && !fs.existsSync(marker)) prelude.writeRunMarker(root, session, prelude.runMarkerSkill(prelude.modeFlags(seen.flow)), seen.flow);
            return GO_FLOW(named(seen.flow));
        }
        return (seen.stopped || work) && seen.request ? GO_WORK(named(seen.request)) : '';
    }
    catch { return ''; }
}
