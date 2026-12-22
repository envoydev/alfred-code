// The flow walk of a typed prompt, the compaction cause and the run marker.
// A part of hook-prelude.mts.

import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import { SCORING_SKILLS, WALK_TAIL_BYTES, safeSession } from './hook-prelude-constants.mts';
import type { Env, FlowTrack, ModeFlags, Payload, Row } from './hook-prelude-constants.mts';
import { layout } from './hook-prelude-layout.mts';
import { harnessPrompt } from './hook-prelude-transcript.mts';
import { FLOW_FAMILY_RE, commandSkill } from './hook-prelude-modes.mts';

// THE PLUGIN'S OWN COMMANDS ARE NEVER AUTO-RUN'S (the user's ruling, 2026-11-20): the stack's auto-run answers no ask of a
// typed /alfred-code:init, update, configure or validate - their walk asks go to the user; since B3 (2026-11-27) the same holds for
// every plugin's /<plugin>:init, update, configure, validate, install and setup (R4: an /alfred-tools:update ask was answered). A walk runs from its typed command
// to the next typed slash command or to its close. Inside it stay: a built-in command (its output row follows it), a mode
// command, a compaction whose summary names the walk, and a reply typed after an ask, a question or a cut-off tool call. A
// reply typed after the assistant's last text, when that text asks nothing, is the walk's close passed. A walk older than
// the transcript's tail is read from the whole file. Only the ask answering and communication-reminder's line read it: the readers
// of `unattended` still see auto-run as nobody at the terminal.
const PLUGIN_WALK_RE = /(?:<command-name>|^\s*)\/[a-z0-9-]+:(init|update|configure|validate|install|setup)(?=<\/command-name>|\s|$)/;
const SUMMARY_WALK_RE = /(?<![\w/.-])\/[a-z0-9-]+:(init|update|configure|validate|install|setup)\b/;
const WALK_MODE_COMMAND_RE = /(?:<command-name>|^\s*)\/alfred-code:mode:/;
const SLASH_PROMPT_RE = /^\s*(?:<command-(?:message|name)>|\/[A-Za-z][\w:-]*(?:\s|$))/;
const NOT_TYPED_RE = /^\s*<(?:bash-(?:input|stdout|stderr)|local-command-(?:stdout|stderr|caveat))\b/;
const LOCAL_OUTPUT_RE = /^\s*<local-command-(?:stdout|stderr)>/;
const rowContentText = (row: Row | null | undefined): string | null => {
    const content = row && row.message && row.message.content;
    if (typeof content === 'string') return content;
    if (!Array.isArray(content) || content.some((b) => b && b.type === 'tool_result')) return null;
    const texts = content.filter((b) => b && b.type === 'text').map((b) => b.text || '');
    return texts.length ? texts.join('\n') : null;
};
// The text of a row the user typed, else null: a tool result, a meta, seat or harness row is no typed turn.
function typedPrompt(row: Row | null | undefined): string | null
{
    if (!row || row.type !== 'user' || row.isMeta || row.isSidechain || row.isCompactSummary || !row.message) return null;
    const text = rowContentText(row);
    if (text === null || !text.trim() || harnessPrompt(text) || NOT_TYPED_RE.test(text)) return null;
    return text;
}
// The walk a prompt opens, '' for a slash command that ends one, 'keep' for one that leaves it as it is, null for a reply.
function walkOfPrompt(prompt: unknown): string | null
{
    const text = String(prompt || '');
    const walk = PLUGIN_WALK_RE.exec(text);
    if (walk) return walk[1] ?? '';
    if (WALK_MODE_COMMAND_RE.test(text)) return 'keep';
    return SLASH_PROMPT_RE.test(text) ? '' : null;
}
// Whether the assistant row closes its turn on text that asks nothing - the walk's close, when a reply follows it.
function closedOnText(row: Row | null | undefined): boolean
{
    const content = row && row.message && row.message.content;
    const last = Array.isArray(content) ? content.filter((b) => b && (b.type === 'text' || b.type === 'tool_use')).pop() : null;
    return Boolean(last && last.type === 'text' && !/\?\s*$/.test(String(last.text || '')));
}
// THE ONE FLOW-END RULE (card items 5, 7 and 12, 2026-11-23) - the compact state, the auto-run walk guard and the stop
// guard's solve-task cycle all read it. A flow a typed slash command or a Skill call opened ends at the first prompt the user
// types after it that is another slash command (a mode command excepted, and a built-in whose output row follows it), or a
// reply typed after an assistant turn that closed on text asking nothing - its close was passed. An answer to an ask, a
// reply to a question and one after a cut-off tool call stay inside. A compaction ends nothing by itself: the rows before
// it decide (a summary that only MENTIONS a walk kept a closed one open, a field session).
function promptEndsFlow(prompt: unknown, closedBefore?: unknown): boolean
{
    const walk = walkOfPrompt(prompt);
    if (walk === 'keep') return false;
    return walk !== null || Boolean(closedBefore);
}
// The rule for a reader that goes forward row by row and keeps `track` ({} to start; plain fields, so a reader may persist
// it): 'end' when this row's prompt ends the open flow, 'undo' when this row shows the last end was a built-in command's
// (its output row), else ''. A caller opening a flow on the same row applies the end first.
export function flowEndStep(track: FlowTrack, row: Row | null | undefined): string
{
    if (!row || row.isSidechain) return '';
    if (row.type === 'assistant')
    {
        const content = row.message && row.message.content;
        if (Array.isArray(content) && content.some((b) => b && (b.type === 'text' || b.type === 'tool_use'))) track.closed = closedOnText(row);
        return '';
    }
    if (row.type !== 'user') return '';
    if (track.slash && LOCAL_OUTPUT_RE.test(String(rowContentText(row) || ''))) { track.slash = false; return 'undo'; }
    const prompt = typedPrompt(row);
    if (prompt === null) return '';
    track.slash = walkOfPrompt(prompt) === '';
    const ends = promptEndsFlow(prompt, track.closed);
    track.closed = false;
    return ends ? 'end' : '';
}
// The plugin walk the rows end inside ('init', 'update', 'configure', 'validate', 'install' or 'setup'), '' for none, null when no row decides
// (no typed slash command and no compaction in the rows). `replyAfter`: a reply typed after the last row, the prompt now.
// Pure: rows are parsed objects.
export function pluginWalkOf(rows: Array<Row | null | undefined>, replyAfter = false): string | null
{
    let ended = false;        // a reply typed after the walk's close
    let summarised = '';      // the walk a compaction summary names: kept only when the rows before it say it was open
    // the assistant row a reply at `at` answers: the newest one before it, never past an earlier typed row
    const replyAt = (at: number): void =>
    {
        for (let k = at - 1; k >= 0; k--)
        {
            const earlier = rows[k];
            if (typedPrompt(earlier) !== null) return;
            if (earlier && earlier.type === 'assistant') { if (closedOnText(earlier)) ended = true; return; }
        }
    };
    if (replyAfter) replyAt(rows.length);
    for (let i = rows.length - 1; i >= 0; i--)
    {
        const row = rows[i];
        if (row && row.type === 'user' && row.isCompactSummary)
        {
            const named = SUMMARY_WALK_RE.exec(String(rowContentText(row) || ''));
            if (!named || ended) return '';
            summarised = summarised || (named[1] ?? '');
            continue;
        }
        const prompt = typedPrompt(row);
        const walk = walkOfPrompt(prompt);
        if (walk === null)
        {
            if (prompt !== null && promptEndsFlow(prompt, false) === false) replyAt(i);
            continue;
        }
        if (walk === 'keep') continue;
        const next = rows[i + 1];
        if (walk === '' && next && next.type === 'user' && LOCAL_OUTPUT_RE.test(String(rowContentText(next) || ''))) continue;
        return walk && !ended && (!summarised || walk === summarised) ? walk : '';
    }
    return null;
}
// The plugin walk this payload runs inside: this prompt's own command first, then the transcript - its tail, else the whole
// file when the tail decides nothing. A throw is ''.
export function pluginWalkNow(input?: Payload | null, prompt: unknown = null): string
{
    try
    {
        const own = prompt === null ? null : walkOfPrompt(prompt);
        if (own !== null && own !== 'keep') return own;
        const file = input && input.transcript_path;
        if (typeof file !== 'string' || !file) return '';
        const size = fs.statSync(file).size;
        const read = (from: number): string | null =>
        {
            const fd = fs.openSync(file, 'r');
            let text = '';
            try { const buf = Buffer.alloc(size - from); fs.readSync(fd, buf, 0, buf.length, from); text = buf.toString('utf8'); }
            finally { fs.closeSync(fd); }
            const lines = text.split('\n');
            if (from > 0) lines.shift();
            const rows: Row[] = [];
            for (const line of lines) { if (!line.trim()) continue; try { rows.push(JSON.parse(line)); } catch { /* a torn row */ } }
            return pluginWalkOf(rows, own === null && prompt !== null);
        };
        const from = Math.max(0, size - WALK_TAIL_BYTES);
        let walk = read(from);
        if (walk === null && from > 0) walk = read(0);
        return walk || '';
    }
    catch { return ''; }
}
// Why no fresh-session ask is made for this payload, else '': the project's variable (the mode file's, as the loader set it),
// then auto-run for this prompt - the typed line first (autoRunFor). The v1 session switch file is gone (mode commands v2).
export const COMPACT_SAID: Readonly<Record<string, string>> = { project: 'ALFRED_CODE_AUTO_COMPACT=1', 'auto-run': 'auto-run is on' };
// The run marker: one per session, open while a run in auto-run goes (spec section 2). The Stop hold, its cap and the
// dispatch guard's run-active reads key on it; the mode itself lives in the root APPROVAL stamp for the session.
export function runMarkerFile(root: string | null | undefined, sessionId: unknown, env: Env = process.env): string | null
{
    if (!layout || !root || !sessionId) return null;
    return layout.statePath(root, 'sessions', `AUTO-RUN-${safeSession(sessionId)}`, env);
}
// The run a typed line opens: its first flow command, past the scoring (a stack's grader opens no run) and past a
// `/mode-auto-run` with no request (a flag-only mode line switches, it opens nothing).
export function runMarkerSkill(flags?: ModeFlags | null): string
{
    const f: Partial<ModeFlags> = flags && typeof flags === 'object' ? flags : {};
    for (const command of Array.isArray(f.commands) ? f.commands : [])
    {
        const name = commandSkill(command);
        if (!FLOW_FAMILY_RE.test(name) || SCORING_SKILLS.includes(name) || (name === 'mode-auto-run' && !f.request)) continue;
        return name;
    }
    return '';
}
// The same skill, prompt and prompt id already on disk leave the file and its mtime: the cap of 50 counts per marker
// mtime, and a second expansion of one typed line must not reset it (round-3 M2). The line typed again is a new prompt
// with its own `prompt_id` (code.claude.com/docs/en/hooks, 'Common input fields'), so it rewrites the file and the cap
// counts from 1 (R096). A payload with no id cannot show which it is, so it rewrites the file too: a run started again with
// the same line after a typed stop must be newer than that stop (the stop contract's endRunOnTypedStop).
export function writeRunMarker(root: string, sessionId: unknown, skill: string, promptText: unknown, env: Env = process.env, promptId: unknown = ''): boolean
{
    const file = runMarkerFile(root, sessionId, env);
    if (!file || !skill) return false;
    const prompt = crypto.createHash('sha1').update(String(promptText || '')).digest('hex').slice(0, 12);
    const id = String(promptId || '').replace(/[^\w-]/g, '').slice(0, 64);
    try
    {
        const old = fs.readFileSync(file, 'utf8');
        if (id && (/^skill:[ \t]*(\S+)/m.exec(old) || [])[1] === skill && (/^prompt:[ \t]*(\S+)/m.exec(old) || [])[1] === prompt
            && ((/^prompt-id:[ \t]*(\S+)/m.exec(old) || [])[1] || '') === id) return true;
    }
    catch { /* none yet */ }
    try
    {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, `skill: ${skill}\nprompt: ${prompt}\nat: ${new Date().toISOString()}\n${id ? `prompt-id: ${id}\n` : ''}`);
        return true;
    }
    catch { return false; }
}
