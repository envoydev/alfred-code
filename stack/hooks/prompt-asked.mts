// THE USER'S PROMPT ASKED FOR IT (the user's rule of 2026-12-22): under auto-run an outside read, create or edit goes on
// unasked where a message the user TYPED or queued since the run started plainly asks for it. The forms are few: a write
// verb that opens the sentence and reaches one file, the code after 'run', a named file or folder to read. Read by the
// outside guard only, main session only. Every other form asks; a refusal anywhere ends every grant (run-messages.mts).
// A flat hook module by contract (the installer copies it by name, HOOK_MODULES).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { HELD_RE, runOf, sentencesOf } from './run-messages.mts';
import type { GuardPayload, Run } from './run-messages.mts';
import { CD_LEAD_RE, alwaysAsks, plainWriteCall, realOf, within } from './run-made.mts';

export const PROMPT_ASKED_OFF = 'guard-prompt-asked';
// Never by a grant, whatever the words: hooks, agents' and editors' folders, workflows, shell start files, schedulers.
const NEVER_GRANTED_RE = /(?:^|\/)(?:(?:\.git|\.husky|\.claude|\.cursor|\.github\/workflows|\.config\/(?:fish|autostart|systemd)|LaunchAgents|LaunchDaemons|cron[^/]*|systemd)(?:\/|$)|(?:\.mcp\.json|\.(?:bashrc|bash_profile|bash_login|bash_logout|bash_aliases|profile|zshrc|zshenv|zprofile|zlogin|zlogout|kshrc|cshrc|tcshrc|login)|config\.fish|[\w.]*profile\.ps1|crontab)$)/i;
// The text of a message the user did not write: a paste or a reminder, cut as a whole pair by its own id.
const BLOCK_TAG_RE = /<(\/?)(pasted_content|system-reminder)\b([^>]*)>/g;
const NOT_THEIR_TEXT_RE = [/(`{3,}|~{3,})[\s\S]*?(?:\1|$)/g, /^[ \t]*>.*$/gm, /<(command-name|command-message)>[\s\S]*?<\/\1>/g, /<\/?command-args>/g];

const VERBS = 'write|save|create|add|edit|update|change|fix|copy|move|put|sync';
// A word between the verb and the path is an article, an adjective or a noun: never one that points at another thing.
const NOT_BETWEEN = `of|from|on|like|with|about|in|to|into|at|for|by|as|and|or|then|after|before|if|when|while|so|that|which|who|than|via|per|using|use|uses|read|reads|writes|match|matches|see|follow|compare|mirror|check|${VERBS}`;
// The path: in a code span or quotes, else bare and ending its sentence - a path with a space is otherwise cut short.
const BARE_PATH = String.raw`~?\/[^\s\`'"<>|;,()[\]{}*?]*?(?=[.!?:]*\s*$)`;
const PATH = `(?:\`(~?/[^\`]+)\`|'(~?/[^']+)'|"(~?/[^"]+)"|(${BARE_PATH}))`;
const LEAD = String.raw`^\s*(?:(?:[-*]|\d+\.)\s+)?`;
const WRITE_RE = new RegExp(`${LEAD}((?:(?:please|then|also|and|can you|could you),?\\s+)*)(?:${VERBS})\\s+(?:(?!(?:${NOT_BETWEEN})(?![\\w'-]))[a-z][a-z'-]*\\s+){0,4}(?:(?:in|to|into|at)\\s+)?${PATH}`, 'i');
const POLITE_RE = /\b(?:please|can you|could you)\b/i;
const QUESTION_RE = /\?\s*$/;
// A path that goes on to another one is where the text comes from, not what is written.
const SOURCE_RE = /^\s*(?:to|into)\b/i;
const RUN_RE = new RegExp(`${LEAD}(?:run|execute)\\s+\`([^\`]+)\`([^\`]*)$`, 'i');
const NAMED_PATH_RE = new RegExp(String.raw`\`(~?\/[^\`]+)\`|'(~?\/[^']+)'|"(~?\/[^"]+)"|(?<![\w.~:\/\\-])(${BARE_PATH})`, 'g');
const GLOB_RE = /[*?[{]/;
const MIN_PATH_FOLDERS = 2;

// The reads a named folder or file covers through the shell: names and sizes of anything named, the contents of one file.
const NOT_A_PLAIN_READ_RE = /[;&\n\r`$()<>]/;
const TOKEN_RE = /'[^']*'|"[^"]*"|[^\s'"]+/g;
const FLAG_RE = /^-[a-zA-Z0-9]+$/;
// No flag that recurses, follows or reads names from a file.
const PRINT_FLAG_RE = /^-[a-eg-qs-zA-EG-QS-Z0-9]+$/;
const LISTERS: Record<string, RegExp> = { ls: FLAG_RE, stat: FLAG_RE, wc: FLAG_RE, du: /^-[a-wyzA-WYZ0-9]+$/, file: /^-[a-eg-ln-zA-EG-LN-Z0-9]+$/ };
// The operands a printer takes beside its flags and numbers: one file, or a pattern and one file.
const PRINTERS: Record<string, number> = { cat: 1, head: 1, tail: 1, grep: 2 };
const PIPED: Record<string, number> = { head: 0, tail: 0, wc: 0, grep: 1 };
const FIND_TEST_RE = /^(?:(?:-i?name) (?:'[^']*'|"[^"]*"|[\w.-]+)|-type [fdl]|-(?:maxdepth|mindepth) \d+)(?: |$)/;

// What a message says in its own words: '' where a block tag does not pair by id or stands inside another block.
function ownText(text: string): string
{
    let open: string | null = null;
    let from = 0;
    let own = '';
    for (const m of text.matchAll(BLOCK_TAG_RE))
    {
        const tag = `${m[2]} ${/\bid="([^"]*)"/.exec(m[3] ?? '')?.[1] ?? ''}`;
        if (m[1] ? open !== tag : open !== null) return '';
        if (m[1]) from = m.index + m[0].length;
        else own += `${text.slice(from, m.index)} `;
        open = m[1] ? null : tag;
    }
    return open === null ? NOT_THEIR_TEXT_RE.reduce((left, re) => left.replace(re, ' '), own + text.slice(from)) : '';
}
const sentencesGranting = (run: Run): string[] => run.grants.flatMap((text) => sentencesOf(ownText(text)));

// The real path of one the message names: absolute or `~/`, no `..` or glob, and deep enough to mean one tree - never
// the root, a folder under it, the home folder, another user's, or anything above home.
function namedPath(written: string): string | null
{
    if (written.split('/').includes('..') || GLOB_RE.test(written)) return null;
    const home = realOf(os.homedir());
    const full = written.startsWith('~/') ? path.join(os.homedir(), written.slice(2)) : written;
    if (!path.isAbsolute(full) || home === null) return null;
    const deep = (at: string): boolean => at.slice(path.parse(at).root.length).split(path.sep).filter(Boolean).length >= MIN_PATH_FOLDERS
        && !within(home, at) && path.dirname(at) !== path.dirname(home);
    const real = realOf(path.resolve(full));
    return real !== null && deep(path.resolve(full)) && deep(real) ? real : null;
}

const isFile = (file: string): boolean => { try { return fs.statSync(file).isFile(); } catch { return false; } };
// A file a write may name: one that is there, or a new one in a folder that is.
const writable = (file: string): boolean => (fs.existsSync(file) ? isFile(file) : fs.existsSync(path.dirname(file)));

// Whether one sentence asks for a write of exactly this file.
function asksWrite(sentence: string, target: string): boolean
{
    const found = WRITE_RE.exec(sentence);
    if (!found) return false;
    const [all, opener = '', spanned, single, double, bare] = found;
    if (QUESTION_RE.test(sentence) && !POLITE_RE.test(opener)) return false;
    if (bare === undefined && SOURCE_RE.test(sentence.slice(all.length))) return false;
    const named = namedPath(spanned ?? single ?? double ?? bare ?? '');
    return named !== null && named === target && writable(named);
}

// The files and folders the messages name, by their real paths.
const namedToRead = (run: Run): string[] => sentencesGranting(run).flatMap((sentence) =>
    [...sentence.matchAll(NAMED_PATH_RE)].map((m) => namedPath((m[1] ?? m[2] ?? m[3] ?? m[4] ?? '').replace(/(?<=.)\/+$/, ''))).filter((real): real is string => real !== null));

// Whether a message gives this command, to the character, as the code after 'run' or 'execute'.
const asksRun = (run: Run, command: string): boolean => sentencesGranting(run).some((sentence) =>
{
    const found = RUN_RE.exec(sentence);
    return found !== null && found[1] === command && !QUESTION_RE.test(found[2] ?? '');
});

// The run where a grant may be read, else null: the message that started it takes nothing back.
function granting(payload: GuardPayload): Run | null
{
    const run = runOf(payload, 'guard-cross-project-write', PROMPT_ASKED_OFF, 'prompt-asked');
    return run && !run.starts.some((text) => HELD_RE.test(text)) ? run : null;
}

const commandOf = (payload: GuardPayload): string | null =>
    (payload.tool_name === 'Bash' ? String((payload.tool_input as { command?: unknown } | null | undefined)?.command ?? '') : null);
function guarded(file: string): boolean
{
    const real = realOf(file);
    return real === null || [file, real].some((at) => alwaysAsks(at) || NEVER_GRANTED_RE.test(at.replace(/\\/g, '/')));
}

// Whether an outside create or edit of this target was asked for. The caller says the act writes content. Never throws.
export function promptWrite(payload: GuardPayload, abs: string): boolean
{
    try
    {
        const run = guarded(abs) ? null : granting(payload);
        if (!run) return false;
        const command = commandOf(payload);
        if (command !== null && asksRun(run, command)) return true;
        const target = realOf(abs);
        return target !== null && plainWriteCall(payload, abs) && sentencesGranting(run).some((sentence) => asksWrite(sentence, target));
    }
    catch { return false; }
}

// A find of names alone: its folders, then name, type and depth tests.
function plainFind(args: string[]): boolean
{
    let tests = args.slice(args.findIndex((arg) => arg.startsWith('-'))).join(' ');
    if (!args.some((arg) => arg.startsWith('-'))) return true;
    for (let found = FIND_TEST_RE.exec(tests); found; found = FIND_TEST_RE.exec(tests)) tests = tests.slice(found[0].length);
    return !tests;
}

// Whether a shell command only lists what was named, or prints the contents of the one file it reaches.
function plainRead(command: string, hits: { path: string }[]): boolean
{
    const rest = command.trim().replace(CD_LEAD_RE, '');
    if (NOT_A_PLAIN_READ_RE.test(rest)) return false;
    const parts = rest.split('|').map((part) => part.match(TOKEN_RE) ?? []);
    if (parts.flat().some((word) => !/^['"]/.test(word) && /[*?[{\\]/.test(word))) return false;
    const [[program = '', ...args] = [], ...piped] = parts;
    const flags = args.filter((arg) => arg.startsWith('-'));
    const operands = args.filter((arg) => !arg.startsWith('-') && !/^\d+$/.test(arg));
    const filters = piped.every(([name = '', ...more]) =>
    {
        const words = more.filter((arg) => !arg.startsWith('-') && !/^\d+$/.test(arg));
        return words.length === PIPED[name] && !words.some((word) => /[/~]/.test(word)) && more.filter((arg) => arg.startsWith('-')).every((arg) => PRINT_FLAG_RE.test(arg));
    });
    if (!filters) return false;
    if (program === 'find') return plainFind(args);
    const lister = LISTERS[program];
    if (lister) return flags.every((flag) => lister.test(flag));
    return operands.length === PRINTERS[program] && flags.every((flag) => PRINT_FLAG_RE.test(flag)) && hits.length === 1 && isFile(hits[0]?.path ?? '');
}

// The read hits the user's messages did not ask for. Never throws: a failure keeps every hit.
export function readsNotAsked<Hit extends { path: string }>(payload: GuardPayload, hits: Hit[]): Hit[]
{
    try
    {
        const run = hits.length ? granting(payload) : null;
        if (!run) return hits;
        const command = commandOf(payload);
        const ran = command !== null && asksRun(run, command);
        const readable = (hit: Hit): boolean => payload.tool_name === 'Read' || (payload.tool_name === 'Grep' && isFile(hit.path))
            || (command !== null && plainRead(command, hits));
        const named = namedToRead(run);
        return hits.filter((hit) =>
        {
            const real = realOf(hit.path);
            return guarded(hit.path) || !(ran || (readable(hit) && real !== null && named.some((root) => within(real, root))));
        });
    }
    catch { return hits; }
}
