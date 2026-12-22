// THE USER'S PROMPT ASKED FOR IT (the user's rule of 2026-12-22): under auto-run an outside read, create or edit goes on
// unasked where a message the user TYPED or queued since the run started plainly asks for that path, or says to run that
// command. Read by the outside guard only, main session only. Every other form asks: pasted, fenced or quoted text, a
// refusal or stop word anywhere (run-messages.mts), a secret, a guard file, a delete.
// A flat hook module by contract (the installer copies it by name, HOOK_MODULES).
import os from 'node:os';
import path from 'node:path';
import { HELD_RE, runOf, sentencesOf } from './run-messages.mts';
import type { GuardPayload, Run } from './run-messages.mts';
import { CD_LEAD_RE, alwaysAsks, plainWriteCall, realOf, within } from './run-made.mts';

export type Act = { kind: 'read' | 'write'; path: string } | { kind: 'command'; command: string };

export const PROMPT_ASKED_OFF = 'guard-prompt-asked';
const QUOTED_BY_OTHERS_RE = [/<(pasted_content|system-reminder)\b[^>]*>[\s\S]*?(?:<\/\1\b[^>]*>|$)/g, /(`{3,}|~{3,})[\s\S]*?(?:\1|$)/g, /^[ \t]*>.*$/gm, /<(command-name|command-message)>[\s\S]*?<\/\1>/g, /<\/?command-args>/g];
const CODE_SPAN_RE = /`([^`\n]+)`/g;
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

function asksFor(sentence: string, act: Act): boolean
{
    if (act.kind === 'command') return RUN_OPENER_RE.test(sentence) && [...sentence.matchAll(CODE_SPAN_RE)].some((span) => joined(span[1] ?? '') === joined(act.command));
    const target = realOf(act.path);
    return target !== null && pathsIn(sentence).some(({ real, at }) => within(target, real) && (act.kind === 'read' || WRITE_VERB_RE.test(sentence.slice(0, at))));
}

// Whether the user's own messages of this run ask for the act.
function promptAsked(run: Run, act: Act): boolean
{
    if (act.kind === 'command' && /[\n\r]/.test(act.command.trim())) return false;
    return run.grants.some((text) => sentencesOf(bare(text)).some((s) => asksFor(s, act)));
}

// The run where a grant may be read, else null: the message that started it takes nothing back.
function granting(payload: GuardPayload): Run | null
{
    const run = runOf(payload, 'guard-cross-project-write', PROMPT_ASKED_OFF, 'prompt-asked');
    return run && !run.starts.some((text) => HELD_RE.test(text)) ? run : null;
}

const commandOf = (payload: GuardPayload): string | null =>
    (payload.tool_name === 'Bash' ? String((payload.tool_input as { command?: unknown } | null | undefined)?.command ?? '').trim() : null);
const guarded = (file: string): boolean => { const real = realOf(file); return real === null || alwaysAsks(file) || alwaysAsks(real); };

// Whether an outside create or edit of this target was asked for. The caller says the act writes content. Never throws.
export function promptWrite(payload: GuardPayload, abs: string): boolean
{
    try
    {
        const run = guarded(abs) ? null : granting(payload);
        if (!run) return false;
        const command = commandOf(payload);
        if (command !== null && promptAsked(run, { kind: 'command', command })) return true;
        return plainWriteCall(payload, abs) && promptAsked(run, { kind: 'write', path: abs });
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
        const run = hits.length ? granting(payload) : null;
        if (!run) return hits;
        const command = commandOf(payload);
        const ran = command !== null && promptAsked(run, { kind: 'command', command });
        const readable = command === null || plainRead(command);
        return hits.filter((hit) => guarded(hit.path) || !(ran || (readable && promptAsked(run, { kind: 'read', path: hit.path }))));
    }
    catch { return hits; }
}
