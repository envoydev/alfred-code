// THE USER'S PROMPT ASKED FOR IT (the user's rule of 2026-12-22): under auto-run an outside read, create or edit goes on
// unasked where the newest message the user typed or queued asks for it in one whole sentence: a verb and the file,
// or 'run' and the command, with nothing before or after. Anything else asks. Read by the outside guard only, main
// session only.
// A flat hook module by contract (the installer copies it by name, HOOK_MODULES).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { HELD_RE, PUSH_ONLY_RE, runOf, sentencesOf } from './run-messages.mts';
import type { GuardPayload } from './run-messages.mts';
import { CD_LEAD_RE, alwaysAsks, plainWriteCall, realOf, within } from './run-made.mts';

export const PROMPT_ASKED_OFF = 'guard-prompt-asked';
// A paste or a reminder, cut as a whole pair by its own id; then a code block and a command's own tags.
const BLOCK_TAG_RE = /<(\/?)(pasted_content|system-reminder)\b([^>]*)>/g;
const NOT_THEIR_TEXT_RE = [/(`{3,}|~{3,})[\s\S]*?(?:\1|$)/g, /<(command-name|command-message)>[\s\S]*?<\/\1>/g, /<\/?command-args>/g];
// A line that is part of a list, a quote or a table, or is indented; and one that hands on to the next.
const NOT_A_PLAIN_LINE_RE = /^(?:\s|[-*+•>|]|\d+[.)])/;
const HANDS_ON_RE = /[:;?]\s*$/;

const PATH = String.raw`(?:\x60([^\x60]+)\x60|'([^']+)'|"([^"]+)"|(~?\/[^\s\x60'"<>|;,()[\]{}*?]*[^\s\x60'"<>|;,()[\]{}*?.!?:]))`;
const ASK = String.raw`^(?:(can|could) you\s+(?:please\s+)?|please\s+)?`;
const FILE_RE = new RegExp(String.raw`${ASK}(update|edit|fix|change|rewrite|write|create|read|open)\s+${PATH}(?:(?:\s*,\s*|\s+and\s+)${PATH})?\s*([.!?]*)$`, 'i');
const RUN_RE = new RegExp(String.raw`${ASK}run\s+\x60([^\x60]+)\x60\s*([.!?]*)$`, 'i');
const READ_VERB_RE = /^(?:read|open)$/i;
const MIN_PATH_FOLDERS = 2;
// Never by a grant, beside the dot names a named path may not hold: what a scheduler or a shell runs by itself.
const NEVER_GRANTED_RE = /(?:^|\/)(?:(?:LaunchAgents|LaunchDaemons|cron[^/]*|systemd)(?:\/|$)|(?:\.git|\.husky|\.claude|\.cursor|\.github\/workflows)(?:\/|$)|(?:\.mcp\.json|\.(?:bashrc|bash_profile|bash_login|bash_logout|bash_aliases|profile|zshrc|zshenv|zprofile|zlogin|zlogout|kshrc|cshrc|tcshrc|login)|config\.fish|[\w.]*profile\.ps1|crontab)$)/i;
// A shell read of one file: a printer or a lister, its flags and numbers, and the file.
const ONE_FILE_READ_RE = /^(?:cat|head|tail|wc|stat|ls)(?:[ \t]+-[a-qs-zA-QS-Z0-9]+|[ \t]+\d+)*[ \t]+(?:'[^']*'|"[^"$\x60\\]*"|[^\s;&|<>$\x60*?[\]{}()'"\\-][^\s;&|<>$\x60*?[\]{}()'"\\]*)$/;

interface Asked { writes: string[]; reads: string[]; commands: string[] }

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
        else own += text.slice(from, m.index);
        open = m[1] ? null : tag;
    }
    return open === null ? NOT_THEIR_TEXT_RE.reduce((left, re) => left.replace(re, ''), own + text.slice(from)) : '';
}

// The sentences that may ask: on a plain line that follows no hand-on, first on it or after a full stop. A quote, and
// the text a hand-on opens, run to the next empty line.
function askingSentences(text: string): string[]
{
    const out: string[] = [];
    let before = '';
    let quoting = false;
    for (const line of ownText(text).split(/\r?\n/))
    {
        if (!line.trim()) { quoting = false; continue; }
        quoting = quoting || line.trimStart().startsWith('>') || HANDS_ON_RE.test(before);
        if (!quoting && !NOT_A_PLAIN_LINE_RE.test(line) && !HANDS_ON_RE.test(before))
        {
            const parts = sentencesOf(line);
            out.push(...parts.filter((_part, i) => i === 0 || /\.\s*$/.test(parts[i - 1] ?? '')));
        }
        before = line;
    }
    return out;
}

// A sentence in one of the forms: a question is asked with 'can you' or 'could you' alone.
function formOf(sentence: string): { verb: string; paths: string[]; command: string | null } | null
{
    const file = FILE_RE.exec(sentence.trim());
    const run = file ? null : RUN_RE.exec(sentence.trim());
    const found = file ?? run;
    if (!found || (String(found[found.length - 1]).includes('?') && !found[1])) return null;
    if (run) return { verb: 'run', paths: [], command: run[2] ?? '' };
    const paths = [found.slice(3, 7), found.slice(7, 11)].map((four) => four.find(Boolean)).filter((p): p is string => p !== undefined);
    return { verb: found[2] ?? '', paths, command: null };
}

// What the newest message asks for; nothing where any other sentence of it refuses something but a push.
function askedBy(payload: GuardPayload): Asked
{
    const asked: Asked = { writes: [], reads: [], commands: [] };
    const run = runOf(payload, 'guard-cross-project-write', PROMPT_ASKED_OFF, 'prompt-asked');
    if (!run?.grant || sentencesOf(run.grant).some((s) => !formOf(s) && HELD_RE.test(s) && !PUSH_ONLY_RE.test(s))) return asked;
    for (const form of askingSentences(run.grant).map(formOf))
    {
        if (!form) continue;
        if (form.command !== null) asked.commands.push(form.command);
        else (READ_VERB_RE.test(form.verb) ? asked.reads : asked.writes).push(...form.paths);
    }
    return asked;
}

// Whether any part of the path below the home folder or the project is a link or a dot name.
function linkedOrHidden(full: string): boolean
{
    const roots = [os.homedir(), process.env.CLAUDE_PROJECT_DIR ?? ''].filter(Boolean).flatMap((root) => [root, realOf(root) ?? root]);
    const root = roots.filter((r) => within(full, r)).sort((a, b) => b.length - a.length)[0];
    if (root === undefined) return realOf(full) !== full || full.split(path.sep).some((part) => part.startsWith('.'));
    let at = root;
    for (const part of path.relative(root, full).split(path.sep).filter(Boolean))
    {
        if (part.startsWith('.')) return true;
        at = path.join(at, part);
        try { if (fs.lstatSync(at).isSymbolicLink()) return true; }
        catch { return false; }
    }
    return false;
}

// The real path of a file the message names: absolute or `~/`, no `..` or glob, deep enough, with no link, dot name,
// second name or credential in it.
function namedFile(written: string): string | null
{
    if (written.split('/').includes('..') || /[*?[{]/.test(written)) return null;
    const home = realOf(os.homedir());
    const full = path.resolve(written.startsWith('~/') ? path.join(os.homedir(), written.slice(2)) : written);
    if (!(written.startsWith('~/') || path.isAbsolute(written)) || home === null || linkedOrHidden(full)) return null;
    const real = realOf(full);
    if (real === null || guarded(full)) return null;
    if (real.slice(path.parse(real).root.length).split(path.sep).filter(Boolean).length < MIN_PATH_FOLDERS || within(home, real)) return null;
    try
    {
        const found = fs.lstatSync(real);
        return found.isFile() && found.nlink === 1 ? real : null;
    }
    catch { return fs.existsSync(path.dirname(real)) ? real : null; }
}

const commandOf = (payload: GuardPayload): string | null =>
    (payload.tool_name === 'Bash' ? String((payload.tool_input as { command?: unknown } | null | undefined)?.command ?? '') : null);
// Whether this call is a command the message gives, to the character, run from the project root.
function asksRun(payload: GuardPayload, asked: Asked): boolean
{
    const command = commandOf(payload);
    const root = process.env.CLAUDE_PROJECT_DIR;
    if (command === null || !root) return false;
    const here = realOf(String(payload.cwd ?? '')) === realOf(root);
    return asked.commands.some((code) => (here && command === code)
        || [root, `'${root}'`, `"${root}"`].some((dir) => command === `cd ${dir} && ${code}`));
}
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
        if (guarded(abs) || String(payload.tool_name).endsWith('create_directory')) return false;
        const asked = askedBy(payload);
        if (asksRun(payload, asked)) return true;
        const target = realOf(abs);
        return target !== null && !/^mkdir\b/.test((commandOf(payload) ?? '').trim().replace(CD_LEAD_RE, '')) && plainWriteCall(payload, abs)
            && asked.writes.some((written) => namedFile(written) === target);
    }
    catch { return false; }
}

// The read hits the user's message did not ask for. Never throws: a failure keeps every hit.
export function readsNotAsked<Hit extends { path: string }>(payload: GuardPayload, hits: Hit[]): Hit[]
{
    try
    {
        if (!hits.length) return hits;
        const asked = askedBy(payload);
        const ran = asksRun(payload, asked);
        // A file a write form names is read before it is written.
        const named = new Set([...asked.reads, ...asked.writes].map(namedFile).filter((real): real is string => real !== null));
        const command = commandOf(payload);
        const one = payload.tool_name === 'Read' || payload.tool_name === 'Grep'
            || (command !== null && hits.length === 1 && ONE_FILE_READ_RE.test(command.trim().replace(CD_LEAD_RE, '')));
        return hits.filter((hit) =>
        {
            const real = realOf(hit.path);
            return guarded(hit.path) || !(ran || (one && real !== null && named.has(real)));
        });
    }
    catch { return hits; }
}
