// away-acts-prompts.mts - a permission prompt judged in its parts, for the away judge. Each simple command is a delete, a fetch,
// harmless, or none of these: all of the first three pass; one of the last beside a delete or a fetch gets the way to send it
// apart; alone it stops. A command that cannot be read gets the shape that passes where it deletes or fetches, else it stops.
// A flat hook module by contract (HOOK_MODULES).

import { COMMAND_MAX } from './away-acts-lex-constants.mts';
import { judgePart, UNREAD } from './away-acts-part.mts';
import { partsOf } from './away-acts-parts.mts';
import { composeKind } from './away-acts-prompts-compose.mts';
import { COMPOSE_KEY, INNER_MAX, REST_KEY, SHAPE_KEY, WALK_KEY, WAY_ADDRESS, WAY_COMPOSE, WAY_PART, WAY_SHAPE } from './away-acts-prompts-constants.mts';
import { fileKind } from './away-acts-prompts-files.mts';
import { fetchKind } from './away-acts-prompts-net.mts';
import { blankComments } from './shell-writes.mts';
import type { PromptKind, PromptPart } from './away-acts-prompts-types.mts';
import { deletesOrFetches } from './away-acts-prompts-words.mts';
import { readCtx } from './away-acts-reads.mts';
import { SYSTEM_DIRS } from './away-acts-reads-constants.mts';
import type { AwayTools, AwayVerdict, Part, Payload } from './away-acts-types.mts';
import { shellAllowed } from './permission-park-shell.mts';
import type { ParkFacts } from './permission-park-types.mts';

const stop = (why: string, note?: string): AwayVerdict => ({ answer: 'stop', why, ...(note ? { note } : {}) });
const bareName = (part: Part): boolean => part.rawName === part.name || SYSTEM_DIRS.some((dir) => part.rawName === `${dir}/${part.name}`);

// The commands of the call in the order they run, each `$(...)` before the command that holds it; null past the depth.
function inOrder(parts: readonly Part[], depth: number = 0): Part[] | null
{
    const out: Part[] = [];
    for (const part of parts)
    {
        if (part.inner.length && depth >= INNER_MAX) return null;
        const inner = inOrder(part.inner, depth + 1);
        if (!inner) return null;
        out.push(...inner, part);
    }
    return out;
}

// Whether a redirect of a delete or a fetch writes where the reader's own rule lets a write go. One that reads a file stops.
function writesKept(at: PromptPart): boolean
{
    if (!at.part.redirects.length) return true;
    if (at.part.redirects.some((r) => r.reads)) return false;
    const bare: Part = { ...at.part, name: '', rawName: '', argv: [], bare: [], inner: [], next: [] };
    return judgePart(bare, at.before, at.ctx, at.tools) === 'plain';
}

// One command of the call. `listed` holds what the park's own build list needs: it takes a command in the call's folder alone,
// with no value given before it.
function kindOf(at: PromptPart, facts: ParkFacts, listed: { ran: boolean; assigned: boolean }): PromptKind
{
    const { part } = at;
    const no: PromptKind = { kind: 'no' };
    // A `cd` the reader took goes to a folder that is there.
    if (part.name === 'cd') return { kind: 'fine' };
    if (!part.rawName)
    {
        listed.assigned = true;
        return judgePart(part, at.before, at.ctx, at.tools) === 'plain' ? { kind: 'fine' } : no;
    }
    if (part.variable || !bareName(part)) return no;
    const fetch = part.name === 'curl' || part.name === 'wget' ? fetchKind(at) : null;
    const own = fetch ?? (part.name === 'docker' && part.argv[0] === 'compose' ? composeKind(at) : fileKind(at));
    if (own) return own.kind === 'no' || writesKept(at) ? own : no;
    const said = judgePart(part, at.before, at.ctx, at.tools);
    if (said === 'plain') return { kind: 'fine' };
    if (said !== 'other') return { kind: 'way', way: said.way };
    // What a fetch is piped into a build or a test would take as its input.
    const fed = at.before.some((one) => (one.name === 'curl' || one.name === 'wget') && one.next.includes(part));
    if (fed || part.cwd !== at.cwd || listed.assigned || part.argv.some((word) => word.includes(UNREAD)) || !shellAllowed(part.text, facts)) return no;
    // A build or a test may write into the project.
    listed.ran = true;
    return { kind: 'fine' };
}

const once = (way: string, key: string): AwayVerdict => ({ answer: 'way', way, unless: key, note: key });

// A command the judge cannot read, whole or in a part: one that deletes or fetches is refused with the shape that passes.
function unreadAnswer(why: string, payload: Payload, command: string): AwayVerdict
{
    if (command.length > COMMAND_MAX || !deletesOrFetches(command)) return stop(why);
    const scratch = typeof payload.scratchpad_dir === 'string' && payload.scratchpad_dir ? payload.scratchpad_dir : '<scratch>';
    // other comments and other blanks are the same command
    return once(WAY_SHAPE(scratch), `${SHAPE_KEY}${blankComments(command).replace(/\s+/g, ' ').trim()}`);
}

const isUnread = (part: Part): boolean =>
    part.variable || part.argv.some((word) => word.includes(UNREAD)) || part.redirects.some((r) => r.target.includes(UNREAD));

// The answer for the whole call, from what each of its commands is.
function answerFor(p: { payload: Payload; command: string }, all: readonly Part[], kinds: ReadonlyMap<Part, PromptKind>, built: boolean): AwayVerdict
{
    const found = [...kinds.values()];
    const has = (...wanted: PromptKind['kind'][]): boolean => found.some((kind) => wanted.includes(kind.kind));
    const textOf = (...wanted: PromptKind['kind'][]): string =>
        [...new Set(all.filter((part) => wanted.includes((kinds.get(part) as PromptKind).kind)).map((part) => part.text))].join('; ');
    const narrower = found.find((kind) => kind.kind === 'way');
    if (narrower?.kind === 'way') return once(narrower.way, `${WALK_KEY}${p.command}`);
    const env = [...new Set(found.flatMap((kind) => (kind.kind === 'env' ? [kind.command] : [])))];
    if (has('no'))
    {
        const rest = textOf('no', 'env');
        const key = `${REST_KEY}${rest}`;
        if (has('delete', 'get', 'get-unread')) return once(WAY_PART(rest), key);
        return all.some(isUnread) ? unreadAnswer('a part no rule takes', p.payload, p.command) : stop('a part no rule takes', key);
    }
    if (env.length) return once(WAY_COMPOSE(env.join('; ')), `${COMPOSE_KEY}${textOf('env')}`);
    if (has('get-unread')) return once(WAY_ADDRESS(textOf('get-unread')), `${REST_KEY}${textOf('get-unread')}`);
    return built ? stop('a delete beside a build that can write there') : { answer: 'pass' };
}

function judged(p: { payload: Payload; command: string; cwd: string; facts: ParkFacts }, tools: AwayTools): AwayVerdict
{
    const parts = partsOf(p.command, p.cwd);
    const all = parts && inOrder(parts);
    if (!all?.length) return unreadAnswer('a command that cannot be read in full', p.payload, p.command);
    const ctx = readCtx(p.payload, p.facts.root, process.env.HOME ?? '', []);
    if (!ctx.root) return stop('no project');
    const project = { deletes: false };
    const listed = { ran: false, assigned: false };
    const kinds = new Map<Part, PromptKind>();
    for (const [i, part] of all.entries())
    {
        if (tools.left() <= 0) return stop('out of time');
        kinds.set(part, kindOf({ part, before: all.slice(0, i), cwd: p.cwd, payload: p.payload, ctx, tools, project }, p.facts, listed));
    }
    // A command in a loop stands once for each value: one that no rule takes makes the others of its text the same.
    const refused = new Set(all.filter((part) => part.looped && kinds.get(part)?.kind === 'no').map((part) => part.text));
    for (const part of all) if (part.looped && refused.has(part.text)) kinds.set(part, { kind: 'no' });
    // What a fetch is piped into counts for the fetch.
    for (const [part, kind] of kinds)
        if ((kind.kind === 'get' || kind.kind === 'get-unread') && part.next.some((one) => kinds.get(one)?.kind === 'no')) kinds.set(part, { kind: 'no' });
    return answerFor(p, all, kinds, project.deletes && listed.ran);
}

export function promptVerdict(p: { payload: Payload; command: string; cwd: string; facts: ParkFacts }, tools: AwayTools): AwayVerdict
{
    try { return judged(p, tools); }
    catch (error) { return stop(error instanceof Error ? error.name : 'a throw'); }
}
