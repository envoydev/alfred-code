// The permission-park decision: what to do with one permission prompt while a live auto-run has the user away. Pure:
// the facts carry everything the outside world holds. The order is fixed - a mode or a waiting tool steps aside, then
// the stamp, the user and the level, then an ask rule, then the allow list. Where the allow list cannot judge a call,
// or its input is missing or malformed, the call is parked, never allowed.
import path from 'node:path';
import {
    ANSWER_MODES, DEFAULT_MODE, GLOB_FIELDS, PATH_FIELDS, READ_TOOLS, SHELL_TOOLS, STACK_ENTRY_KEYS, STACK_HOOK_KEYS, STACK_PRETOOL_COMMANDS, STEP_ASIDE_MODES, WAITING_TOOLS, WRITE_TOOLS,
} from './permission-park-constants.mts';
import { factsOk, FOLD_DEFAULT, partsOf, readTargetOk, writeTargetOk } from './permission-park-paths.mts';
import { shellAllowed } from './permission-park-shell.mts';
import type { ParkFacts, ParkVerdict, SettingsSource } from './permission-park-types.mts';

export { readTargetOk, writeTargetOk, FOLD_DEFAULT };
export { shellAllowed, scriptAllowed } from './permission-park-shell.mts';

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

// Whether one parsed settings object holds an ask rule: any `permissions.ask` that is not an empty list. A `permissions`
// or an `ask` of the wrong shape counts, since the call would otherwise run past a rule the reader could not place.
function holdsAsk(settings: Record<string, unknown>): boolean
{
    const permissions = settings.permissions;
    if (permissions === undefined || permissions === null) return false;
    if (!isObject(permissions)) return true;
    const ask = permissions.ask;
    if (ask === undefined || ask === null) return false;
    return !Array.isArray(ask) || ask.length > 0;
}

// A source is a read settings file: exactly the keys `file` and `text`, the way the effects file builds one. Any other object is a parsed
// tier, even one with a `text` key (such a tier has more keys, or holds no rule or hook).
const isSource = (v: Record<string, unknown>): v is Record<string, unknown> & SettingsSource => {
    const keys = Object.keys(v);
    return keys.length === 2 && 'file' in v && 'text' in v && typeof v.file === 'string' && (typeof v.text === 'string' || v.text === null || v.text === false);
};

// A scan for a key that an object holds twice. JSON.parse keeps the last of them, and which one another reader keeps is not known
// here, so the permission-park hook counts a settings text with a repeated key as unreadable. Pure; a text that is no JSON gives
// false (the parse that follows says so).
export function hasRepeatedKey(text: string): boolean
{
    const frames: Array<Set<string> | null> = [];     // an object's keys so far, null for an array
    let wantKey = false;
    for (let i = 0; i < text.length; i++)
    {
        const c = text[i] as string;
        if (c === '"')
        {
            let end = i + 1;
            while (end < text.length && text[end] !== '"') end += text[end] === '\\' ? 2 : 1;
            const top = frames[frames.length - 1];
            if (wantKey && top)
            {
                let key = text.slice(i + 1, end);
                try { key = JSON.parse(text.slice(i, end + 1)) as string; } catch { /* the raw spelling stands */ }
                if (top.has(key)) return true;
                top.add(key);
                wantKey = false;
            }
            i = end;
        }
        else if (c === '{') { frames.push(new Set()); wantKey = true; }
        else if (c === '[') { frames.push(null); wantKey = false; }
        else if (c === '}' || c === ']') { frames.pop(); wantKey = false; }
        else if (c === ',') wantKey = frames[frames.length - 1] instanceof Set;
    }
    return false;
}

// Whether any scope holds an ask rule. A missing file (text null, a null source) holds none; one that exists and cannot
// be read, or does not parse to an object, counts as holding one.
export function askRuleIn(sources: Array<SettingsSource | Record<string, unknown> | null>): boolean
{
    try
    {
        for (const source of sources)
        {
            if (source === null) continue;
            if (!isObject(source)) return true;
            if (!isSource(source))
            {
                if (holdsAsk(source)) return true;
                continue;
            }
            if (source.text === null) continue;
            if (source.text === false) return true;
            let parsed: unknown;
            try { parsed = JSON.parse(source.text); }
            catch { return true; }
            if (!isObject(parsed) || hasRepeatedKey(source.text) || holdsAsk(parsed)) return true;
        }
        return false;
    }
    catch { return true; }
}

// A hook object is the stack's own when its type is 'command', its keys are among the ones the installer writes (no `args`, no
// `shell`, no other), its `command` equals a string the installer writes (whole command, arguments included), and its `timeout`,
// `async` and `onFailure` hold the values' own types.
function stackHook(h: unknown): boolean
{
    if (!isObject(h) || h.type !== 'command' || typeof h.command !== 'string' || !STACK_PRETOOL_COMMANDS.includes(h.command)) return false;
    if (!Object.keys(h).every((k) => STACK_HOOK_KEYS.includes(k))) return false;
    return (h.timeout === undefined || typeof h.timeout === 'number') && (h.async === undefined || h.async === true) && (h.onFailure === undefined || h.onFailure === 'block');
}

// An entry is the stack's own when it has only the keys the installer writes, lists at least one hook and every one is the stack's own
// (above). Anything else - another command, an extra argument, a chained command, a hook that is no command, an entry with no hooks - is not.
function stackEntry(entry: unknown): boolean
{
    if (!isObject(entry) || !Object.keys(entry).every((k) => STACK_ENTRY_KEYS.includes(k))) return false;
    return Array.isArray(entry.hooks) && entry.hooks.length > 0 && entry.hooks.every(stackHook);
}

// Whether one parsed settings object holds a PreToolUse hook: another hook of the user's or of a plugin may answer 'ask' there, and
// that ask reaches this hook like any prompt. Any `hooks` or `PreToolUse` of the wrong shape counts; an empty list holds none, and an
// entry that is the stack's own (above) is none either, since in this window the stack's guards park and never ask (guard level high, where they do ask, steps this hook aside).
function holdsPreToolHook(settings: Record<string, unknown>): boolean
{
    const hooks = settings.hooks;
    if (hooks === undefined || hooks === null) return false;
    if (!isObject(hooks)) return true;
    const rows = hooks.PreToolUse;
    if (rows === undefined || rows === null) return false;
    return !Array.isArray(rows) || rows.some((entry) => !stackEntry(entry));
}

// Whether any scope the hook reads holds a PreToolUse hook. A source that is missing holds none; one that is unreadable or does
// not parse holds one (as for an ask rule).
export function preToolHookIn(sources: Array<SettingsSource | Record<string, unknown> | null>): boolean
{
    try
    {
        for (const source of sources)
        {
            if (source === null) continue;
            if (!isObject(source)) return true;
            if (!isSource(source)) { if (holdsPreToolHook(source)) return true; continue; }
            if (source.text === null) continue;
            if (source.text === false) return true;
            let parsed: unknown;
            try { parsed = JSON.parse(source.text); }
            catch { return true; }
            if (!isObject(parsed) || hasRepeatedKey(source.text) || holdsPreToolHook(parsed)) return true;
        }
        return false;
    }
    catch { return true; }
}

// A pattern that leaves the project: an absolute or drive path, a tilde, a `..` part.
const ESCAPING = /^(?:[\\/~]|[A-Za-z]:)/;
function patternStays(value: unknown): boolean
{
    if (value === undefined) return true;
    if (typeof value !== 'string' || value.includes('\0')) return false;
    return !ESCAPING.test(value) && !partsOf(value).includes('..');
}

// A read tool: every path member is a string that passes readTargetOk (none reads as the working folder), a Glob
// pattern stays inside the project, and no call carries a 'glob' member.
function readCallOk(input: Record<string, unknown>, f: ParkFacts, fold: boolean): boolean
{
    const fields = PATH_FIELDS.filter((k) => input[k] !== undefined);
    if (!GLOB_FIELDS.every((k) => patternStays(input[k]))) return false;
    // A 'glob' member picks the files a search reads, dot names included: it is never judged. A Grep itself parks before this (allowed).
    if (input.glob !== undefined) return false;
    if (!fields.length) return readTargetOk(path.resolve(f.cwd), f, fold);
    return fields.every((k) => typeof input[k] === 'string' && input[k] !== '' && readTargetOk(path.resolve(f.cwd, input[k] as string), f, fold));
}

// A write tool: exactly one path member, a string that passes writeTargetOk.
function writeCallOk(input: Record<string, unknown>, f: ParkFacts, fold: boolean): boolean
{
    const fields = PATH_FIELDS.filter((k) => input[k] !== undefined);
    const target = fields.length === 1 ? input[fields[0] as string] : undefined;
    return typeof target === 'string' && target !== '' && writeTargetOk(path.resolve(f.cwd, target), f, fold);
}

function allowed(f: ParkFacts, fold: boolean): boolean
{
    if (!isObject(f.input) || typeof f.cwd !== 'string' || !path.isAbsolute(f.cwd) || !factsOk(f)) return false;
    // Claude Code runs a Grep in the project with no prompt, so the hook seldom sees one; one that reaches it may search an unignored dotenv.
    if (f.tool === 'Grep') return false;
    if (READ_TOOLS.includes(f.tool)) return readCallOk(f.input, f, fold);
    if (WRITE_TOOLS.includes(f.tool)) return writeCallOk(f.input, f, fold);
    if (SHELL_TOOLS.includes(f.tool)) return typeof f.input.command === 'string' && shellAllowed(f.input.command, f, fold);
    return false;
}

// The verdict for one prompt. A fault in the gates gives `none` (the prompt shows as today); a fault past them parks.
export function decide(f: ParkFacts, fold: boolean = FOLD_DEFAULT): ParkVerdict
{
    try
    {
        const mode = f.mode === null || f.mode === undefined ? DEFAULT_MODE : f.mode;
        if (typeof mode !== 'string' || STEP_ASIDE_MODES.includes(mode) || !ANSWER_MODES.includes(mode)) return 'none';
        if (typeof f.tool !== 'string' || !f.tool || WAITING_TOOLS.includes(f.tool)) return 'none';
        if (!f.autoRun || !f.away || f.level === 'high' || f.walk) return 'none';
    }
    catch { return 'none'; }
    try
    {
        if (f.askRule) return 'park';
        return allowed(f, fold) ? 'allow' : 'park';
    }
    catch { return 'park'; }
}
