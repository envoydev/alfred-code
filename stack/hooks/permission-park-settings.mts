// What one settings scope holds that lets another answer a call: an ask rule, or a PreToolUse hook that is not the stack's own. Pure: the
// effects file hands in each scope as it read it. A scope that is there and cannot be read or placed counts as holding one, so the
// call is parked and never allowed past it.
import { DISPATCHED_GUARDS, STACK_ENTRY_KEYS, STACK_HOOK_KEYS, STACK_PRETOOL_COMMANDS } from './permission-park-constants.mts';
import type { SettingsSource } from './permission-park-types.mts';

export const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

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
function hasRepeatedKey(text: string): boolean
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

// Whether any scope holds what `holds` looks for. A missing file (text null, a null source) holds nothing; one that exists and cannot
// be read, does not parse to an object or repeats a key counts as holding it.
function anyScope(sources: Array<SettingsSource | Record<string, unknown> | null>, holds: (settings: Record<string, unknown>) => boolean): boolean
{
    try
    {
        for (const source of sources)
        {
            if (source === null) continue;
            if (!isObject(source)) return true;
            if (!isSource(source))
            {
                if (holds(source)) return true;
                continue;
            }
            if (source.text === null) continue;
            if (source.text === false) return true;
            let parsed: unknown;
            try { parsed = JSON.parse(source.text); }
            catch { return true; }
            if (!isObject(parsed) || hasRepeatedKey(source.text) || holds(parsed)) return true;
        }
        return false;
    }
    catch { return true; }
}

// A command string the installer writes: a stack file's own, or a dispatcher's with one space before each of the stack's
// guard names it runs. No other word, so nothing can follow or chain.
function stackCommand(command: string): boolean
{
    if (STACK_PRETOOL_COMMANDS.includes(command)) return true;
    const space = command.indexOf(' ');
    const own = space < 0 ? undefined : DISPATCHED_GUARDS[command.slice(0, space)];
    return !!own && command.slice(space + 1).split(' ').every((name) => own.includes(name));
}

// A hook object is the stack's own when its type is 'command', its keys are among the ones the installer writes (no `args`, no
// `shell`, no other), its `command` is one the installer writes (above), and its `timeout`, `async`, `onFailure` and
// `statusMessage` hold the values' own types.
function stackHook(h: unknown): boolean
{
    if (!isObject(h) || h.type !== 'command' || typeof h.command !== 'string' || !stackCommand(h.command)) return false;
    if (!Object.keys(h).every((k) => STACK_HOOK_KEYS.includes(k))) return false;
    return (h.timeout === undefined || typeof h.timeout === 'number') && (h.async === undefined || h.async === true) && (h.onFailure === undefined || h.onFailure === 'block')
        && (h.statusMessage === undefined || typeof h.statusMessage === 'string');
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
// entry that is the stack's own (above) is none either, since in this window the stack's guards park and never ask (guard level high,
// where they do ask, steps this hook aside).
function holdsPreToolHook(settings: Record<string, unknown>): boolean
{
    const hooks = settings.hooks;
    if (hooks === undefined || hooks === null) return false;
    if (!isObject(hooks)) return true;
    const rows = hooks.PreToolUse;
    if (rows === undefined || rows === null) return false;
    return !Array.isArray(rows) || rows.some((entry) => !stackEntry(entry));
}

// Whether any scope the hook reads holds an ask rule.
export const askRuleIn = (sources: Array<SettingsSource | Record<string, unknown> | null>): boolean => anyScope(sources, holdsAsk);
// Whether any scope the hook reads holds a PreToolUse hook that is not the stack's own.
export const preToolHookIn = (sources: Array<SettingsSource | Record<string, unknown> | null>): boolean => anyScope(sources, holdsPreToolHook);
