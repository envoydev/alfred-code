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
import { ACT_APPROVE_LABEL_RE, ACT_LINE_RE, ACT_PROMPT_MS, ACT_REMOVES, ACT_USE_PREFIX, CANDIDATE_LINES, CLOSE_SAID_RE, OPEN_FOR_MS, OPEN_SAID_RE, OUTSIDE_LINE_RE, REJECTED_CALL_RE, REPO_DEPTH, REPO_LOOK_MAX,
    ROOTED_RE, SAID_CLOSED_RE, STAY_PHRASE_RE, STAY_REST_RE, STAY_WORDS } from './away-acts-reads-constants.mts';
import { readCtx } from './away-acts-reads.mts';
import type { Env, Payload, PlanLine } from './away-acts-types.mts';
import { liftsHold, takenBack } from './auto-approval-words.mts';
import { AWAY_NO_COMMITS } from './guard-ungated-commit-away-constants.mts';
import { answerSource, byUser, fromUser, queuedText } from './hook-prelude-answers.mts';
import { safeSession } from './hook-prelude-constants.mts';
import { isSwitchAlone } from './hook-prelude-flags.mts';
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

// The words that name the lines, or a go-ahead.
const saysYes = (said: string): boolean => OPEN_SAID_RE.test(said.trim()) || liftsHold(said);

// Words that close every line.
const refuses = (said: string): boolean => CLOSE_SAID_RE.test(said.replace(STAY_PHRASE_RE, ' ')) || AWAY_NO_COMMITS.test(said) || takenBack(said, 'plan') !== '';

// A whole message that leaves an `Act:` line open: a go-ahead, a mode command, or thanks and a word that the user leaves.
function stays(said: string): boolean
{
    if (saysYes(said) || isSwitchAlone(said)) return true;
    const rest = said.replace(STAY_PHRASE_RE, ' ');
    const words = rest.toLowerCase().replace(/['’]/g, '').match(/\p{L}+/gu) ?? [];
    if (!words.every((word) => STAY_WORDS.has(word)) || (!words.length && rest === said)) return false;
    return STAY_REST_RE.test(rest.replace(/\p{L}+/gu, ' '));
}

type Block = {type?: string; id?: string; name?: string; text?: string; tool_use_id?: string; is_error?: boolean; content?: unknown;
    input?: { command?: unknown; questions?: Array<{ question?: unknown; options?: Array<{ label?: unknown }> }> } };
const blocksOf = (row: Row): Block[] => (Array.isArray(row.message?.content) ? row.message.content as Block[] : []);
interface Asked { question: string; labels: string[] }
// `pos` is the row's place among the rows read, `at` its time.
interface Approved { line: PlanLine; at: number; pos: number }
interface Ran { command: string; pos: number; done: boolean }
interface Seen { open: Approved[]; text: string; calls: Map<string, Asked[]>; ran: Map<string, Ran>; rows: Map<string, number>; pos: number }

// One question or text is one approval: a line written twice in it is two uses, and approved again it is not more.
const addLines = (seen: Seen, lines: PlanLine[], at: number): void =>
{
    seen.open = [...seen.open.filter((one) => !lines.some((line) => same(one.line, line))), ...lines.map((line) => ({ line, at, pos: seen.pos }))];
};
const closeThese = (seen: Seen, lines: PlanLine[]): void =>
{
    seen.open = seen.open.filter((one) => !lines.some((line) => line.kind === one.line.kind && line.value === one.line.value));
};
const closeActs = (seen: Seen): void => { seen.open = seen.open.filter((one) => one.line.kind !== 'act'); };

// A message of the person's that approves nothing.
function heard(seen: Seen, said: string): void
{
    if (stays(said)) return;
    if (refuses(said)) seen.open = [];
    else closeActs(seen);
}

// A call the person turned down: with words it closes all, without them what the call held or was.
function turnedDown(row: Row, block: Block, seen: Seen): void
{
    if (answerSource(row) === 'hook') return;
    if (rejectedWords(block.content)) { seen.open = []; return; }
    const content = Array.isArray(block.content) ? (block.content as { text?: unknown }[]).map((one) => String(one?.text ?? '')).join('\n') : String(block.content ?? '');
    if (!REJECTED_CALL_RE.test(content)) return;
    const id = String(block.tool_use_id);
    closeThese(seen, (seen.calls.get(id) ?? []).flatMap((one) => planLinesIn(one.question)));
    const command = seen.ran.get(id)?.command;
    seen.open = seen.open.filter((one) => one.line.kind !== 'act' || one.line.value !== command);
}

function answered(row: Row, seen: Seen): void
{
    const result = row.toolUseResult as { answers?: Record<string, unknown>; annotations?: Record<string, { notes?: unknown }> } | null | undefined;
    for (const block of blocksOf(row))
    {
        if (block.type !== 'tool_result') continue;
        const ran = seen.ran.get(String(block.tool_use_id));
        if (ran) ran.done = true;
        if (block.is_error) { turnedDown(row, block, seen); continue; }
        const asked = seen.calls.get(String(block.tool_use_id));
        if (!asked || answerSource(row) === 'hook' || askTimedOut(result)) continue;
        for (const { question, labels } of asked)
        {
            const answer = result?.answers?.[question];
            if (typeof answer !== 'string') continue;
            const notes = String(result?.annotations?.[question]?.notes ?? '').trim();
            // the person's own pick of an offered approving label: a typed answer and a pick with a note say more than the label
            if (byUser(row) && !notes && labels.includes(answer) && ACT_APPROVE_LABEL_RE.test(answer)) { addLines(seen, planLinesIn(question), tsOfRow(row)); continue; }
            closeThese(seen, planLinesIn(question));
            if (!labels.includes(answer)) heard(seen, answer);
            if (notes) heard(seen, notes);
            if (refuses(answer)) seen.open = [];
        }
    }
}

// Whether a text says of its own lines that they stay closed or were parked.
const saysClosed = (text: string): boolean => SAID_CLOSED_RE.test(text.split('\n').filter((row) => !planLinesIn(row).length).join('\n'));

function readRow(row: Row, seen: Seen): void
{
    if (typeof row.uuid === 'string') seen.rows.set(row.uuid, seen.pos);
    const queued = queuedText(row);
    if (queued) { heard(seen, queued); seen.text = ''; return; }
    if (row.isSidechain || row.isMeta) return;
    if (row.type === 'assistant')
    {
        const blocks = blocksOf(row);
        const text = blocks.filter((b) => b.type === 'text').map((b) => String(b.text ?? '')).join('\n');
        if (text.trim()) seen.text = text;
        for (const b of blocks)
        {
            if (b.type === 'tool_use' && b.name === 'Bash') seen.ran.set(String(b.id), { command: String(b.input?.command ?? '').trim(), pos: seen.pos, done: false });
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
    // A message that hangs from a row older than an approval was typed after a rewind to before it.
    if (typeof row.parentUuid === 'string') { const from = seen.rows.get(row.parentUuid) ?? -1; if (seen.open.some((one) => one.pos > from)) seen.open = []; }
    if (saysYes(said))
    {
        const lines = planLinesIn(seen.text);
        if (lines.length && (OPEN_SAID_RE.test(said.trim()) || !saysClosed(seen.text))) addLines(seen, lines, tsOfRow(row));
    }
    else heard(seen, said);
    seen.text = '';
}

// The approved lines of the transcript with the time each was approved, and the shell calls made since the first row that
// holds a line. A row of the person's that cannot be read closes all; a row of another session or a forked one is skipped.
function proved(file: string, session: string): Pick<Seen, 'open' | 'ran'>
{
    const bytes = fs.readFileSync(file);
    const found = CANDIDATE_LINES.map((word) => bytes.indexOf(word)).filter((at) => at >= 0);
    const seen: Seen = { open: [], text: '', calls: new Map(), ran: new Map(), rows: new Map(), pos: 0 };
    if (!found.length) return seen;
    // From the first row that holds a line: no row before it can open one.
    let at = bytes.lastIndexOf(10, Math.min(...found)) + 1;
    while (at < bytes.length)
    {
        const end = bytes.indexOf(10, at);
        const line = bytes.subarray(at, end < 0 ? bytes.length : end);
        at = end < 0 ? bytes.length : end + 1;
        if (!line.length) continue;
        const row = rowOf(line) as (Row & { sessionId?: unknown; forkedFrom?: unknown }) | null;
        seen.pos++;
        if (row)
        {
            if (!row.forkedFrom && (!row.sessionId || row.sessionId === session)) readRow(row, seen);
        }
        else if (isTypedCandidate(line) || line.includes('"queued_command"') || line.includes('"answers"')) { seen.open = []; seen.text = ''; }
        else   // a result too long to parse still ends its call
        {
            const ran = seen.ran.get(/"tool_use_id"\s*:\s*"([^"]+)"/.exec(line.subarray(0, 4096).toString('utf8'))?.[1] ?? '');
            if (ran) ran.done = true;
        }
    }
    return seen;
}

// The newest plan file that is not complete (its lines, and when it last changed), and when a plan was last completed.
function plansNow(root: string, env: Env): { open: { lines: PlanLine[]; changed: number } | null; completed: number }
{
    let open: { lines: PlanLine[]; changed: number } | null = null;
    let completed = 0;
    for (const plan of planFiles(root, env).sort((a, b) => b.mtimeMs - a.mtimeMs))
    {
        if (plan.dir)
        {
            try
            {
                const done = (JSON.parse(fs.readFileSync(path.join(plan.dir, 'status.json'), 'utf8')) as { completedAt?: unknown }).completedAt;
                if (done) { completed = Math.max(completed, Date.parse(String(done)) || Date.now()); continue; }
            }
            catch { /* no status yet: the plan is open */ }
        }
        open ??= { lines: planLinesIn(fs.readFileSync(plan.md, 'utf8')), changed: fs.statSync(plan.md).mtimeMs };
    }
    return { open, completed };
}

// The approvals that stand: proved in this session's transcript, none taken back, a day old at most, no plan completed
// since, and none of a line a changed plan no longer holds.
function approvals(payload: Payload, env: Env): Pick<Seen, 'open' | 'ran'>
{
    const none = { open: [], ran: new Map<string, Ran>() };
    try
    {
        const prelude = require('./hook-prelude.mts') as Prelude;
        if (prelude.partOff(AWAY_HOOK, AWAY_PART, env) || prelude.guardLevel(env) === 'high') return none;
        const file = payload.transcript_path;
        if (typeof file !== 'string' || !file) return none;
        const { open, ran } = proved(file, String(payload.session_id ?? ''));
        if (!open.length) return none;
        const root = rootOfCall(payload, env);
        const plans = root ? plansNow(root, env) : { open: null, completed: 0 };
        const plan = plans.open;
        return { ran, open: open.filter(({ line, at }) => Date.now() - at < OPEN_FOR_MS && at > plans.completed
            && (!plan || plan.changed <= at || plan.lines.some((one) => same(one, line)))) };
    }
    catch { return none; }
}

export const openLines = (payload: Payload, env: Env = process.env): PlanLine[] => approvals(payload, env).open.map((one) => one.line);

// In the newest open plan file, not in openLines.
export function closedLines(root: string, payload: Payload, env: Env = process.env): PlanLine[]
{
    try
    {
        const open = openLines(payload, env);
        return (plansNow(root, env).open?.lines ?? []).filter((line) => !open.some((one) => same(one, line)));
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

// Whether a call names, inside a folder a line opens, a place the line itself may not name. A word is read against the
// call's folder and against the line's (a `cd` into it), a glob by what its folder holds. A command with an expansion, a
// throw, or a glob over a folder too wide to read counts as naming one.
export function namesPlace(payload: Payload, folder: string, forbidden: (abs: string) => boolean): boolean
{
    try
    {
        const input = (payload.tool_input ?? {}) as Record<string, unknown>;
        const cwd = String(payload.cwd ?? '') || folder;
        const home = process.env.HOME ?? '';
        const command = typeof input.command === 'string' ? input.command.replace(/["'\\]/g, '') : '';
        if (/[$`]/.test(command)) return true;
        const words = [input.file_path, input.notebook_path, input.path].filter((one): one is string => typeof one === 'string')
            .concat(command.split(/[\s;&|<>()=]+/).filter(Boolean));
        const inside = (file: string): boolean => under(folded(realAhead(file)), folded(folder));
        // A folder the call names is a base too: the command may move there first.
        const named = words.map((word) => path.resolve(cwd, atHome(word, home))).filter((dir) => inside(dir) && fs.statSync(dir, { throwIfNoEntry: false })?.isDirectory());
        // A folder the call names whole, to search or to copy, is refused where such a place lies in it.
        if (named.some((dir) => holds(dir, (at, entries) => entries.some((entry) => forbidden(path.join(at, entry.name)))))) return true;
        return words.some((word) => [cwd, folder, ...named].some((base) =>
        {
            const file = path.resolve(base, atHome(word, home));
            if (!/[*?[{]/.test(word)) return inside(file) && forbidden(file);
            const parts = file.split(path.sep);
            const parent = parts.slice(0, parts.findIndex((part) => /[*?[{]/.test(part))).join(path.sep) || path.sep;
            if (!inside(parent) || !fs.existsSync(parent)) return false;
            const names = fs.readdirSync(parent);
            return names.length > REPO_LOOK_MAX || names.some((name) => forbidden(path.join(parent, name)));
        }));
    }
    catch { return true; }
}

// Whether a folder, or one at most REPO_DEPTH folders down, has what `found` looks for. A folder that cannot be listed, or
// one too wide to look through, counts as having it.
function holds(folder: string, found: (dir: string, entries: fs.Dirent[]) => boolean): boolean
{
    let left = REPO_LOOK_MAX;
    const look = (dir: string, depth: number): boolean =>
    {
        let entries: fs.Dirent[];
        try { entries = fs.readdirSync(dir, { withFileTypes: true }); }
        catch (error) { return !['ENOENT', 'ENOTDIR'].includes(String((error as NodeJS.ErrnoException).code)); }
        if (found(dir, entries)) return true;
        return depth > 0 && entries.some((entry) => entry.isDirectory() && (--left < 0 || look(path.join(dir, entry.name), depth - 1)));
    };
    return look(folder, REPO_DEPTH);
}
const holdsRepo = (folder: string): boolean => holds(folder, (_dir, entries) => entries.some((entry) => entry.name === '.git'));

// Whether every path the command names lies clear of the project and of the home folder: outside both, holding neither, no
// folder at the top of a disk and no repository. `only` narrows the look to the commands of these names. For the delete
// guard, which opens no whole delete of anything else, and for every `rm`, `rmdir` and `mv` a line opens.
export function removesOutside(payload: Payload, command: string, env: Env = process.env, only?: ReadonlySet<string>): boolean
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
        return everyPart(parts).filter((part) => !only || only.has(part.rawName)).every((part) => part.argv.filter((word) => !word.startsWith('-')).every((word) =>
        {
            const lands = realAhead(path.resolve(part.cwd, atHome(word, home)));
            const names = lands.split(path.sep).filter(Boolean);
            // macOS mounts a disk under /Volumes, so a folder right under one is at its top.
            return names.length > (names[0]?.toLowerCase() === 'volumes' ? 3 : 2) && !under(folded(lands), folded(project))
                && !held.some((one) => under(folded(one), folded(lands))) && !holdsRepo(lands);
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
        const { open, ran } = approvals(payload, env);
        const lines = open.filter(({ line }) => line.kind === 'act' && line.value === text);
        const count = lines.length;
        if (!count) return false;
        // Every earlier call of this text since the approval used one, whatever the use files still say.
        const own = typeof payload.tool_use_id === 'string' ? payload.tool_use_id : '';
        const since = Math.min(...lines.map((one) => one.pos));
        if ([...ran].filter(([id, call]) => call.done && call.command === text && call.pos > since && id !== own).length >= count) return false;
        const ctx = readCtx(payload, root, env.HOME ?? '', []);
        if (neverOpened(text, cwd, ctx) || !placedAs(text, cwd, root, ctx.home)) return false;
        const removes = everyPart(partsOf(text, cwd) ?? []).some((part) => ACT_REMOVES.has(part.rawName));
        if (removes && !removesOutside(payload, text, env, ACT_REMOVES)) return false;
        const hash = crypto.createHash('sha256').update(text).digest('hex').slice(0, 16);
        const uses = Array.from({ length: count }, (_none, i) => statePath(root, 'sessions', `${ACT_USE_PREFIX}-${safeSession(sid)}-${hash}-${i + 1}`, env));
        fs.mkdirSync(path.dirname(uses[0] as string), { recursive: true });
        return prompt ? promptUse(uses) : guardUse(uses, own);
    }
    catch { return false; }
}
