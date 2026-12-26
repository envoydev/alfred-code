// The mode commands' one parser. Pure: a typed line in, its flags out.
// A part of hook-prelude.mts.

import { COMMAND_GROUP_MAX, COMMAND_TOKEN_RE, FLOW_FAMILY_RE, GUARD_LEVEL_WORDS, MODE_COMMAND_RE, MODE_FIELD, MODE_LIKE_RE, WINDOW_WORD_RE } from './hook-prelude-constants.mts';
import type { ModeFlags, ScoringTail } from './hook-prelude-types.mts';
import { bareSkill } from './hook-prelude-words.mts';

// --- the modes: ONE parser every reader of a mode calls --------------------------------------------------------------
// A MODE COMMAND LINE is `/alfred-code:mode:<scoring|auto-run|auto-compact>` first on the line: with exactly `on` or
// `off` after it the mode's field is set, bare it only names the mode, and anything else is `extra` - nothing switches.
// It reads as a flag-only `mode-` line (`family`, `flagOnly`, no request), so it opens no run. Any other typed line
// opens with a command group - the first `/name` plus up to five more right after it, the terminal's skill stacking
// as far as a hook can tell it (a `/word` that is no skill still joins; that only moves where the request starts).
// The mode-like tokens right after the group are retired flags: stripped into `old`, they switch nothing. The first
// other token ends that run, so `--dry-run` and prose stay in the request.
export const commandSkill = (command: unknown): string => bareSkill(String(command).replace(/^\//, ''));
// A last word `floor` (any case) is taken off first and read as the floor; the rest is read as before. Anywhere else it fails the parse.
function scoringTail(words: string[]): ScoringTail | null
{
    const floor = words.length > 0 && words[words.length - 1]?.toLowerCase() === 'floor';
    const tail = scoringLevels(floor ? words.slice(0, -1) : words);
    return tail && { ...tail, floor };
}
function scoringLevels(words: string[]): Omit<ScoringTail, 'floor'> | null
{
    const digits = (w: string | undefined): w is string => w !== undefined && /^\d+$/.test(w);
    const tail: Omit<ScoringTail, 'floor'> = { level: null, rounds: null, end: null, stall: null };
    const [head, ...rest] = words;
    if (digits(head)) tail.level = head;
    else if (head !== undefined) rest.unshift(head);
    const [first, second, ...more] = rest;
    if (first === undefined) return tail;
    if (more.length) return null;
    const word = first.toLowerCase();
    if (second === undefined && digits(first)) return { ...tail, end: 'rounds', rounds: first };
    if (word === 'level' && (second === undefined || digits(second))) return { ...tail, end: 'level', stall: second ?? null };
    // 'level [stall]' makes `stall <n>` a natural spelling: it reads as `level <n>`, and a bare `stall` is no end
    if (word === 'stall' && digits(second)) return { ...tail, end: 'level', stall: second };
    if ((word === 'round' || word === 'rounds') && digits(second)) return { ...tail, end: 'rounds', rounds: second };
    return null;
}
export function modeFlags(text: unknown): ModeFlags
{
    const flags: ModeFlags = { commands: [], family: false, run: [], request: '', autoRun: null, scoring: null, compact: null, guardLevel: null, mode: null, extra: false, flagOnly: false,
        old: [], level: null, rounds: null, end: null, stall: null, floor: null, window: null };
    if (typeof text !== 'string') return flags;
    const tagged = /<command-name>\s*\/?([^<\s]+)\s*<\/command-name>/.exec(text);
    const line = tagged ? `/${tagged[1]} ${(/<command-args>([\s\S]*?)(?:<\/command-args>|$)/.exec(text) || [])[1] || ''}` : text;
    const tokens = [...line.matchAll(/\S+/g)];
    const wordAt = (at: number): string => tokens[at]?.[0] ?? '';
    if (!tokens.length || !COMMAND_TOKEN_RE.test(wordAt(0))) return flags;
    const mode = MODE_COMMAND_RE.exec(wordAt(0));
    if (mode)
    {
        const modeName = mode[1] ?? '';
        // scoring alone takes more after on or off - a level, then an end (scoringTail); the caller judges each range
        const tail = /^scoring$/i.test(modeName) && tokens.length >= 3 ? scoringTail(tokens.slice(2).map((t) => t[0])) : null;
        const { level = null, rounds = null, end = null, stall = null, floor = false } = tail ?? {};
        const sized = /^auto-compact$/i.test(modeName) && tokens.length === 3 && WINDOW_WORD_RE.test(wordAt(2));   // D3: `on 400k`
        const word = tokens.length === 2 || tail || sized ? wordAt(1).toLowerCase() : '';
        const isGuardLevel = /^guard-level$/i.test(modeName);
        const plain = isGuardLevel ? GUARD_LEVEL_WORDS.includes(word) : word === 'on' || word === 'off';
        Object.assign(flags, { commands: [wordAt(0)], family: true, flagOnly: true, mode: modeName.toLowerCase(), extra: tokens.length > 1 && (!plain || (floor && word === 'off')) });
        if (!flags.extra && word) Object.assign(flags, { [MODE_FIELD[modeName.toLowerCase()] ?? '']: word, level, rounds, end, stall, floor: /^scoring$/i.test(modeName) ? floor : null, window: sized ? wordAt(2) : null });
        return flags;
    }
    let i = 0;
    while (i < tokens.length && flags.commands.length < COMMAND_GROUP_MAX && COMMAND_TOKEN_RE.test(wordAt(i))) flags.commands.push(wordAt(i++));
    while (i < tokens.length && MODE_LIKE_RE.test(wordAt(i))) flags.run.push(wordAt(i++));
    flags.request = i < tokens.length ? line.slice(tokens[i]?.index).trim() : '';
    flags.family = flags.commands.some((c) => FLOW_FAMILY_RE.test(c.slice(1).toLowerCase()));
    flags.old = [...new Set(flags.run)];
    flags.flagOnly = flags.run.length > 0 && flags.request === '';
    // `/mode-auto-run <request>`: the typed request is its own waiver, so the line reads as an auto-run start (round-3 M3).
    if (flags.request && flags.commands.some((c) => commandSkill(c) === 'mode-auto-run')) flags.autoRun = 'on';
    return flags;
}
