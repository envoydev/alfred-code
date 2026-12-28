// away-acts-plan.mts - the `Outside:` and `Act:` lines of an approved plan: which lines this session's transcript proves the
// person approved and has not taken back, and one use of an `Act:` line for one command. The transcript alone opens a line:
// the plan file only closes one, and the use files only take uses away. Every doubt and every throw opens nothing.
// A flat hook module by contract (HOOK_MODULES).

import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { AWAY_HOOK, AWAY_PART } from './away-acts-constants.mts';
import { folded, under } from './away-acts-lands.mts';
import { partsOf } from './away-acts-parts.mts';
import { realAhead } from './away-acts-places.mts';
import { atHome, everyPart, neverOpened } from './away-acts-plan-never.mts';
import { ACT_LINE_RE, ACT_PROMPT_MS, ACT_USE_PREFIX, CANDIDATE_LINES, CLOSE_SAID_RE, OPEN_SAID_RE, OUTSIDE_LINE_RE, ROOTED_RE, YES_CORE, YES_FILL, YES_SHAPE_RE } from './away-acts-reads-constants.mts';
import { readCtx } from './away-acts-reads.mts';
import type { Env, Payload, PlanLine } from './away-acts-types.mts';
import { takenBack } from './auto-approval-words.mts';
import { APPROVE_LABEL_RE } from './guard-stop-contract-ask-constants.mts';
import { AWAY_NO_COMMITS } from './guard-ungated-commit-away-constants.mts';
import { answerSource, byUser, fromUser, queuedText } from './hook-prelude-answers.mts';
import { safeSession } from './hook-prelude-constants.mts';
import { rootOfCall } from './hook-prelude-host.mts';
import { askTimedOut, isTypedCandidate, rejectedWords, rowOf, tsOfRow, typedRowText } from './hook-prelude-transcript.mts';
import type { Row } from './hook-prelude-types.mts';
import { planFiles, statePath } from './layout.mts';

export { neverOpened } from './away-acts-plan-never.mts';

const require = createRequire(import.meta.url);
type Prelude = typeof import('./hook-prelude.mts');

export function planLinesIn(text: string): PlanLine[]
{
    const out: PlanLine[] = [];
    for (const row of String(text || '').split('\n'))
    {
        const outside = OUTSIDE_LINE_RE.exec(row.replace(/\r$/, ''));
        const act = outside ? null : ACT_LINE_RE.exec(row.replace(/\r$/, ''));
        const [line, kind, raw, why] = outside ? [outside[1], outside[2], outside[3], outside[4]] : [act?.[1], 'act', act?.[2], act?.[3]];
        const value = (raw ?? '').trim().replace(/^`([^`]+)`$/, '$1').trim();
        if (!line || !value || (kind !== 'act' && !ROOTED_RE.test(value))) continue;
        out.push({ kind: kind as PlanLine['kind'], value, why: why ?? '', line });
    }
    return out;
}

const same = (a: PlanLine, b: PlanLine): boolean => a.kind === b.kind && a.value === b.value && a.why === b.why;

// A whole answer of yes words alone, or the words that name the lines.
function saysYes(said: string): boolean
{
    const text = said.trim();
    if (OPEN_SAID_RE.test(text)) return true;
    if (text.length > 80 || !YES_SHAPE_RE.test(text)) return false;
    const words = text.toLowerCase().match(/[a-z]+/g) ?? [];
    return words.some((word) => YES_CORE.has(word)) && words.every((word) => YES_CORE.has(word) || YES_FILL.has(word));
}

// The typed `away`'s own take-back words of the commit gate close the lines too.
const closes = (said: string): boolean => CLOSE_SAID_RE.test(said) || AWAY_NO_COMMITS.test(said) || takenBack(said, 'plan') !== '';

type Block = { type?: string; id?: string; name?: string; text?: string; tool_use_id?: string; is_error?: boolean; content?: unknown;
    input?: { questions?: Array<{ question?: unknown; options?: Array<{ label?: unknown }> }> } };
const blocksOf = (row: Row): Block[] => (Array.isArray(row.message?.content) ? row.message.content as Block[] : []);
interface Asked { question: string; labels: string[] }
interface Approved { line: PlanLine; at: number }
interface Seen { open: Approved[]; text: string; calls: Map<string, Asked[]> }

// One question or text is one approval: a line written twice in it is two uses, and approved again it is not more.
const addLines = (seen: Seen, lines: PlanLine[], at: number): void =>
{
    seen.open = [...seen.open.filter((one) => !lines.some((line) => same(one.line, line))), ...lines.map((line) => ({ line, at }))];
};

function answered(row: Row, seen: Seen): void
{
    const result = row.toolUseResult as { answers?: Record<string, unknown>; annotations?: Record<string, { notes?: unknown }> } | null | undefined;
    for (const block of blocksOf(row))
    {
        if (block.type !== 'tool_result') continue;
        if (block.is_error)
        {
            const words = rejectedWords(block.content);
            if (words && answerSource(row) !== 'hook' && closes(words)) seen.open = [];
            continue;
        }
        const asked = seen.calls.get(String(block.tool_use_id));
        if (!asked || answerSource(row) === 'hook' || askTimedOut(result)) continue;
        for (const { question, labels } of asked)
        {
            const answer = result?.answers?.[question];
            if (typeof answer !== 'string') continue;
            const notes = String(result?.annotations?.[question]?.notes ?? '').trim();
            if (closes(answer) || (notes && closes(notes))) { seen.open = []; continue; }
            // the person's own pick of an offered label: a typed answer and a pick with a note say more than the label
            if (byUser(row) && !notes && labels.includes(answer) && APPROVE_LABEL_RE.test(answer)) addLines(seen, planLinesIn(question), tsOfRow(row));
        }
    }
}

function readRow(row: Row, seen: Seen): void
{
    const queued = queuedText(row);
    if (queued) { if (closes(queued)) seen.open = []; seen.text = ''; return; }
    if (row.isSidechain || row.isMeta) return;
    if (row.type === 'assistant')
    {
        const blocks = blocksOf(row);
        const text = blocks.filter((b) => b.type === 'text').map((b) => String(b.text ?? '')).join('\n');
        if (text.trim()) seen.text = text;
        for (const b of blocks)
        {
            if (b.type !== 'tool_use' || b.name !== 'AskUserQuestion') continue;
            seen.text = '';
            seen.calls.set(String(b.id), (b.input?.questions ?? []).map((q) => ({ question: String(q.question ?? ''), labels: (q.options ?? []).map((o) => String(o.label ?? '')) })));
        }
        return;
    }
    if (row.type !== 'user') return;
    if (blocksOf(row).some((b) => b.type === 'tool_result')) return answered(row, seen);
    const said = fromUser(row) ? typedRowText(row) : '';
    if (!said) return;
    if (saysYes(said)) { const lines = planLinesIn(seen.text); if (lines.length) addLines(seen, lines, tsOfRow(row)); }
    else if (closes(said)) seen.open = [];
    seen.text = '';
}

// The approved lines of the transcript with the time each was approved. A row of the person's that cannot be read closes all.
function proved(file: string): Approved[]
{
    const bytes = fs.readFileSync(file);
    const found = CANDIDATE_LINES.map((word) => bytes.indexOf(word)).filter((at) => at >= 0);
    if (!found.length) return [];
    const seen: Seen = { open: [], text: '', calls: new Map() };
    // From the first row that holds a line: no row before it can open one.
    let at = bytes.lastIndexOf(10, Math.min(...found)) + 1;
    while (at < bytes.length)
    {
        const end = bytes.indexOf(10, at);
        const line = bytes.subarray(at, end < 0 ? bytes.length : end);
        at = end < 0 ? bytes.length : end + 1;
        if (!line.length) continue;
        const row = rowOf(line);
        if (row) readRow(row, seen);
        else if (isTypedCandidate(line) || line.includes('"queued_command"') || line.includes('"answers"')) { seen.open = []; seen.text = ''; }
    }
    return seen.open;
}

// The newest plan file that is not complete: its lines, and when it last changed.
function newestPlan(root: string, env: Env): { lines: PlanLine[]; changed: number } | null
{
    for (const plan of planFiles(root, env).sort((a, b) => b.mtimeMs - a.mtimeMs))
    {
        if (plan.dir)
        {
            try { if ((JSON.parse(fs.readFileSync(path.join(plan.dir, 'status.json'), 'utf8')) as { completedAt?: unknown }).completedAt) continue; }
            catch { /* no status yet: the plan is open */ }
        }
        return { lines: planLinesIn(fs.readFileSync(plan.md, 'utf8')), changed: fs.statSync(plan.md).mtimeMs };
    }
    return null;
}

// Proved in this session's transcript, none taken back.
export function openLines(payload: Payload, env: Env = process.env): PlanLine[]
{
    try
    {
        const prelude = require('./hook-prelude.mts') as Prelude;
        if (prelude.partOff(AWAY_HOOK, AWAY_PART, env) || prelude.guardLevel(env) === 'high') return [];
        const file = payload.transcript_path;
        if (typeof file !== 'string' || !file) return [];
        const open = proved(file);
        if (!open.length) return [];
        const root = rootOfCall(payload, env);
        const plan = root ? newestPlan(root, env) : null;
        // A plan changed since the approval closes what it no longer holds.
        return open.filter(({ line, at }) => !plan || plan.changed <= at || plan.lines.some((one) => same(one, line))).map((one) => one.line);
    }
    catch { return []; }
}

// In the newest open plan file, not in openLines.
export function closedLines(root: string, payload: Payload, env: Env = process.env): PlanLine[]
{
    try
    {
        const open = openLines(payload, env);
        return (newestPlan(root, env)?.lines ?? []).filter((line) => !open.some((one) => same(one, line)));
    }
    catch { return []; }
}

// Run elsewhere than the project top, a command names other files by the same words.
function placedAs(command: string, cwd: string, root: string, home: string): boolean
{
    if (fs.realpathSync.native(cwd) === fs.realpathSync.native(root)) return true;
    const parts = partsOf(command, cwd);
    return !!parts && everyPart(parts).every((part) => [...part.argv.filter((word) => !word.startsWith('-')), ...part.redirects.map((r) => r.target)]
        .every((word) => path.isAbsolute(atHome(word, home))));
}

// A file made whole or not at all, and never over one that is there.
function made(file: string, body: string): boolean
{
    const draft = `${file}.${process.pid}.draft`;
    try
    {
        fs.writeFileSync(draft, body, { flag: 'wx' });
        fs.linkSync(draft, file);
        return true;
    }
    catch (error)
    {
        if ((error as NodeJS.ErrnoException).code === 'EEXIST') return false;
        throw error;
    }
    finally { fs.rmSync(draft, { force: true }); }
}

const held = (file: string): string | null =>
{
    try { return fs.readFileSync(file, 'utf8'); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null; throw error; }
};

// The use of a call's guards: the one that holds its id, else the next free one. A call that finds none also ends what an
// earlier call took, so this call's prompt cannot run on it.
function guardUse(uses: string[], id: string): boolean
{
    if (id && uses.some((file) => held(file) === id)) return true;
    for (const file of uses)
    {
        if (held(file) === null && !fs.existsSync(`${file}.prompted`) && made(file, id)) return true;
        // another guard of this call made it first
        if (id && held(file) === id) return true;
    }
    for (const file of uses) made(`${file}.prompted`, '');
    return false;
}

// A prompt comes right after its call's guards and names no call: it takes the newest young use no prompt took, else its own.
function promptUse(uses: string[]): boolean
{
    const young = uses.filter((file) => fs.existsSync(file) && !fs.existsSync(`${file}.prompted`) && Date.now() - fs.statSync(file).mtimeMs < ACT_PROMPT_MS)
        .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
    if (young.some((file) => made(`${file}.prompted`, ''))) return true;
    return uses.some((file) => !fs.existsSync(file) && made(`${file}.prompted`, '') && made(file, ''));
}

// Whether every path the command names lies clear of the project and of the home folder: outside both, holding neither,
// and no folder at the top of the disk. For the delete guard, which opens no whole delete of anything else.
export function removesOutside(payload: Payload, command: string, env: Env = process.env): boolean
{
    try
    {
        const root = rootOfCall(payload, env);
        const cwd = typeof payload.cwd === 'string' ? payload.cwd : '';
        const home = env.HOME || os.homedir();
        const parts = root && cwd ? partsOf(command, cwd) : null;
        if (!parts) return false;
        const held = [fs.realpathSync.native(root), fs.realpathSync.native(home)];
        const project = held[0] as string;
        return everyPart(parts).every((part) => part.argv.filter((word) => !word.startsWith('-')).every((word) =>
        {
            const lands = realAhead(path.resolve(part.cwd, atHome(word, home)));
            return lands.split(path.sep).filter(Boolean).length > 2 && !under(folded(lands), folded(project)) && !held.some((one) => under(folded(one), folded(lands)));
        }));
    }
    catch { return false; }
}

// One use of an Act line.
export function takeAct(payload: Payload, command: string, env: Env = process.env): boolean
{
    try
    {
        const text = command.trim();
        const prompt = payload.hook_event_name === 'PermissionRequest';
        const sid = typeof payload.session_id === 'string' ? payload.session_id : '';
        const cwd = typeof payload.cwd === 'string' ? payload.cwd : '';
        const root = rootOfCall(payload, env);
        if (!text || !sid || !cwd || !root) return false;
        if (prompt && !(require('./away-acts.mts') as typeof import('./away-acts.mts')).awayJudges(payload, env)) return false;
        const count = openLines(payload, env).filter((line) => line.kind === 'act' && line.value === text).length;
        if (!count) return false;
        const ctx = readCtx(payload, root, env.HOME ?? '', []);
        if (neverOpened(text, cwd, ctx) || !placedAs(text, cwd, root, ctx.home)) return false;
        const hash = crypto.createHash('sha256').update(text).digest('hex').slice(0, 16);
        const uses = Array.from({ length: count }, (_none, i) => statePath(root, 'sessions', `${ACT_USE_PREFIX}-${safeSession(sid)}-${hash}-${i + 1}`, env));
        fs.mkdirSync(path.dirname(uses[0] as string), { recursive: true });
        return prompt ? promptUse(uses) : guardUse(uses, typeof payload.tool_use_id === 'string' ? payload.tool_use_id : '');
    }
    catch { return false; }
}
