// The mode commands' one parser, and the refusal and standing checks for auto-run.
// A part of hook-prelude.mts.

import fs from 'node:fs';
import path from 'node:path';
import { MODE_LIKE_RE } from './hook-prelude-constants.mts';
import type { ApprovalStamp, Env, ModeFlags, Payload, ScoringTail } from './hook-prelude-constants.mts';
import { layout } from './hook-prelude-layout.mts';
import { hookDisabled } from './hook-prelude-gates.mts';
import { approvalStamp } from './hook-prelude-approval.mts';
import { bareSkill } from './hook-prelude-review.mts';

// --- the modes: ONE parser every reader of a mode calls --------------------------------------------------------------
// A MODE COMMAND LINE is `/alfred-code:mode:<scoring|auto-run|auto-compact>` first on the line: with exactly `on` or
// `off` after it the mode's field is set, bare it only names the mode, and anything else is `extra` - nothing switches.
// It reads as a flag-only `mode-` line (`family`, `flagOnly`, no request), so it opens no run. Any other typed line
// opens with a command group - the first `/name` plus up to five more right after it, the terminal's skill stacking
// as far as a hook can tell it (a `/word` that is no skill still joins; that only moves where the request starts).
// The mode-like tokens right after the group are retired flags: stripped into `old`, they switch nothing. The first
// other token ends that run, so `--dry-run` and prose stay in the request.
export const FLOW_FAMILY_RE = /^(?:alfred-code:)?(?:alfred-)?(?:task|capture|loop|issue|mode)-[a-z][a-z0-9-]*$/;
const MODE_COMMAND_RE = /^\/alfred-code:mode:(scoring|auto-run|auto-compact|guard-level)$/i;
const MODE_FIELD: Readonly<Record<string, string>> = { scoring: 'scoring', 'auto-run': 'autoRun', 'auto-compact': 'compact', 'guard-level': 'guardLevel' };
const GUARD_LEVEL_WORDS = Object.freeze(['high', 'medium', 'low']);   // the one word guard-level takes, where the others take on or off
const WINDOW_WORD_RE = /^\d+[km]?$/i;   // auto-compact's one extra word after on or off: a window size, as 400k, 1m or 400000
const COMMAND_TOKEN_RE = /^\/[A-Za-z0-9:_-]+$/;
const COMMAND_GROUP_MAX = 6;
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
// Another session is RUNNING when its own transcript, beside this one, was written within the last ten minutes - the
// same idle span the docs hook reads as the user being away. A stamp left by a finished run, or by the session a
// fresh-session hand-off came from, is no live run, so a new start replaces it.
const OTHER_LIVE_MS = 10 * 60 * 1000;
export function otherSessionLive(transcriptPath: unknown, otherSessionId: unknown): boolean
{
    try
    {
        if (typeof transcriptPath !== 'string' || !transcriptPath || !/^[\w-]+$/.test(String(otherSessionId))) return false;
        const t = path.join(path.dirname(transcriptPath), `${otherSessionId}.jsonl`);
        return Date.now() - fs.statSync(t).mtimeMs <= OTHER_LIVE_MS;
    }
    catch { return false; }
}
// Why an auto-run start is refused, or '' - one check the start hook and the ON line share, so the line never lists
// a mode the start did not take (spec section 3).
export function autoRunRefusal(input?: Payload | null, env?: Env, flags?: ModeFlags | null): string
{
    const payload = input && typeof input === 'object' ? input : {};
    const source = env || process.env;
    const f = flags && typeof flags === 'object' ? flags : modeFlags('');
    if (payload.agent_id) return 'a seat never starts auto-run';
    if (f.mode === 'auto-run') return '';   // the mode command writes the variable, never a stamp: no run or data root to refuse (D4)
    const commands = Array.isArray(f.commands) ? f.commands : [];
    if (!f.request && commands.some((c) => commandSkill(c) === 'mode-auto-run')) return 'type the request after /mode-auto-run';
    const root = source.CLAUDE_PROJECT_DIR || (typeof payload.cwd === 'string' ? payload.cwd : '');
    if (!root) return '';
    const current = approvalStamp({ ...payload, cwd: root }, source);
    const sid = String(payload.session_id || '');
    if (current && current.session && current.session !== sid && otherSessionLive(payload.transcript_path, current.session))
    {
        const rel = path.relative(root, current.file).split(path.sep).join('/') || current.file;
        return `another session (${current.session.slice(0, 8)}) is running a stamped run in this checkout right now, and ${rel} is its approval - `
            + `it ends with /alfred-code:mode:auto-run off there, or delete ${rel} to take over, then type the command again`;
    }
    let dir = layout ? path.dirname(layout.statePath(root, 'approvals', 'APPROVAL', source)) : path.resolve(root, '.alfred');
    while (!fs.existsSync(dir) && path.dirname(dir) !== dir) dir = path.dirname(dir);
    try { fs.accessSync(dir, fs.constants.W_OK); }
    catch { return 'the data root cannot be written'; }
    return '';
}
// Auto-run for this prompt: the family run's -off, its -on when nothing refuses it, else the root stamp live for this
// session and opening AUTO. One decision for communication-reminder's lines and the session status file; a throw is off.
export function autoRunFor(input?: Payload | null, env?: Env, flags?: ModeFlags | null): boolean
{
    try
    {
        const payload = input && typeof input === 'object' ? input : {};
        if (flags && flags.autoRun === 'off') return false;
        // the prompt's own -on counts only while the hook that writes the stamp runs (R092): with it switched off no
        // stamp is written, so only a live stamp says ON
        if (flags && flags.autoRun === 'on' && !hookDisabled('guard-fresh-session-start', env) && !autoRunRefusal(payload, env, flags)) return true;
        const stamp = approvalStamp(payload, env);
        return Boolean(stamp && stamp.live && stamp.session && stamp.session === String(payload.session_id || '') && /^AUTO\b/.test(stamp.first));
    }
    catch { return false; }
}
