// installer-managed - update overwrites local edits; put project policy in a separate hook file.
// The layout-edit guard. An Edit or MultiEdit that changes layout alone is denied with a way on: leave the line, run the project's formatter, or
// send the same edit again. A route block: it never asks and never parks. It reads the payload and, for a denial only, the transcript's tail - no
// git, no child process. It guards a tidy diff and no harm, so every doubt and every failure of its own lets the edit pass: an unreadable
// payload, a missing module, a state file that cannot be written.
//
// STACK HOOK GATES - they live in hook-prelude.mts, whose header lists them.
import { createHash } from 'node:crypto';
import fs, { existsSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ENTRY_FILE = fileURLToPath(new URL('./guard-layout-edit.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(ENTRY_FILE);
const require = createRequire(import.meta.url);

const HOOK_NAME = 'guard-layout-edit';
export const JUDGED_MAX_CHARS = 200 * 1024;
const SEEN_PREFIX = 'alfred-layout-edit-';
const ROUTE = 'leave the line, or run the project\'s formatter on the file - then the formatter decides, not you';
export const DENY_TEXT = 'Blocked: this edit changes layout alone. Send the same edit again only where these spaces are text, in a string or markup, or a check names this line and no formatter can write it.';
// The words with which a user asks for layout. `format` counts as a verb and in `formatting` or `formatter`: a date has a format too.
const ASKED_RE = new RegExp([
    String.raw`(?:^|[.!?;:,\n]\s*|\b(?:please|to|and|then|just|also|now|you|let'?s)\s+)(?:auto-?)?format\b(?!\s*(?:is|of|:))`,
    String.raw`\b(?:re|un)?-?formatt(?:ed|ing|er)\b`,
    String.raw`\breformat\w*`,
    String.raw`\bcode[- ](?:format|layout)\w*`,
    String.raw`\b(?:re-?)?indent\w*`,
    String.raw`\b(?:re-?|un)?wrap(?:s|ped|ping)?\b`,
    String.raw`\bline[- ]?(?:breaks?|length|width)\b`,
    String.raw`\b(?:blank|new) ?lines?\b`,
    String.raw`\b(?:own|separate|new|single|one)[- ]lines?\b`,
    String.raw`\bsplit\b[^.\n]{0,40}?\blines?\b`,
    String.raw`\bspac(?:e|es|ing)\b`,
    String.raw`\balign(?:ed|ment|s)?\b`,
    String.raw`\b(?:whitespace|prettier)\b`,
].join('|'), 'gi');
// A negation just before those words, with up to three words between.
const NEGATED_RE = /\b(?:do not|don['’]t|without|never)\s+(?:[\w'’-]+\s+){0,3}$/i;
const asks = (words: string): boolean => [...words.matchAll(ASKED_RE)].some((m) => !NEGATED_RE.test(words.slice(0, m.index + (/^[^\p{L}]*/u.exec(m[0]) as RegExpExecArray)[0].length)));

interface Edit { old_string?: unknown; new_string?: unknown; replace_all?: unknown }
interface Payload { session_id?: unknown; agent_id?: unknown; tool_name?: unknown; tool_use_id?: unknown; tool_input?: unknown; transcript_path?: unknown; hook_event_name?: unknown; cwd?: unknown }
type Prelude = typeof import('./hook-prelude.mts');

// The edits of a call where every one of them is layout alone, else null.
function layoutEdits(payload: Payload): { file: string; edits: [string, string][] } | null
{
    const tool = payload.tool_name;
    if (tool !== 'Edit' && tool !== 'MultiEdit') return null;
    const input = (payload.tool_input && typeof payload.tool_input === 'object' ? payload.tool_input : {}) as Edit & { file_path?: unknown; edits?: unknown };
    const file = typeof input.file_path === 'string' ? input.file_path : '';
    const list: Edit[] = tool === 'Edit' ? [input] : Array.isArray(input.edits) ? input.edits : [];
    const { layoutOnly, kindOf } = require('./layout-edit-compare.mts') as typeof import('./layout-edit-compare.mts');
    if (!kindOf(file) || !list.length) return null;
    const edits: [string, string][] = [];
    let size = 0;
    for (const edit of list)
    {
        const { old_string: before, new_string: after, replace_all: all } = edit || {};
        if (typeof before !== 'string' || typeof after !== 'string' || !before || all === true) return null;
        size += before.length + after.length;
        if (size > JUDGED_MAX_CHARS || !layoutOnly(before, after, file)) return null;
        edits.push([before, after]);
    }
    return { file, edits };
}

// Whether the newest words the user typed (a queued message too) ask for layout. A paste, a quote and a code block are not their words.
function userAsked(payload: Payload): boolean
{
    const file = typeof payload.transcript_path === 'string' ? payload.transcript_path : '';
    if (!file) return false;
    const { fromTail, isTypedCandidate, rowOf, saidPlain } = require('./hook-prelude-transcript.mts') as typeof import('./hook-prelude-transcript.mts');
    let said = '';
    fromTail(file, (lines) =>
    {
        for (let i = lines.length - 1; i >= 0 && !said; i--)
        {
            const line = lines[i] ?? '';
            if (isTypedCandidate(line) || line.includes('"queued_command"')) said = saidPlain(rowOf(line));
        }
        return said ? 1 : 0;
    });
    const { proseOf } = require('./hook-prelude.mts') as Prelude;
    return asks(proseOf(said.replace(/<pasted_content\b[\s\S]*?<\/pasted_content[^>]*>/g, ' ')));
}

// Whether this very edit was denied before in the session; a new one is written down. True too where it cannot be written down, so
// that no edit is ever denied without a second try.
function seenBefore(payload: Payload, call: { file: string; edits: [string, string][] }): boolean
{
    const session = typeof payload.session_id === 'string' ? payload.session_id.replace(/[^\w.-]/g, '_') : '';
    if (!session) return true;
    const dir = (process.env.ALFRED_CODE_HOOK_LOG_DIR || '').trim() || os.tmpdir();
    const state = path.join(dir, `${SEEN_PREFIX}${session}.log`);
    const key = createHash('sha256').update(JSON.stringify([call.file, call.edits])).digest('hex');
    try
    {
        let seen = '';
        try { seen = fs.readFileSync(state, 'utf8'); }
        catch (err) { if ((err as NodeJS.ErrnoException).code !== 'ENOENT') return true; }
        if (seen.split('\n').includes(key)) return true;
        fs.appendFileSync(state, `${key}\n`);
    }
    catch { return true; }
    try { (require('./hook-prelude.mts') as Prelude).sweepStale(dir, SEEN_PREFIX); }
    catch { /* a sweep never costs the block */ }
    return false;
}

function writeRow(prelude: Prelude, payload: Payload, file: string): void
{
    try
    {
        const root = process.env.CLAUDE_PROJECT_DIR || String(payload.cwd || process.cwd());
        const dir = (require('./layout.mts') as typeof import('./layout.mts')).statsPath(root, ['hook-blocks']);
        fs.mkdirSync(dir, { recursive: true });
        fs.appendFileSync(path.join(dir, `${String(payload.session_id || 'nosession').replace(/[^\w.-]/g, '_')}.jsonl`), JSON.stringify({
            ts: new Date().toISOString(), hook: `${HOOK_NAME}.js`, event: payload.hook_event_name || '', tool: payload.tool_name || '', agent: payload.agent_id || null,
            tool_use_id: payload.tool_use_id || null, reason: 'layout-only edit', detail: { base: path.basename(file) }, ...prelude.verdictFields(),
        }) + '\n');
    }
    catch { /* a lost row is a lost measurement, never a changed verdict */ }
}

function main(): void
{
    let prelude: Prelude;
    let payload: Payload;
    let call: ReturnType<typeof layoutEdits>;
    try
    {
        prelude = require('./hook-prelude.mts') as Prelude;
        if (prelude.standDown('guard-layout-edit')) return;
        payload = JSON.parse(fs.readFileSync(0, 'utf8'));
        if (!payload || typeof payload !== 'object' || prelude.cursorStandDown(payload, ENTRY_FILE)) return;
        call = layoutEdits(payload);
        if (!call || userAsked(payload) || seenBefore(payload, call)) return;
    }
    catch { return; }
    const verdict = prelude.askOrBlock(payload as Record<string, unknown>, DENY_TEXT, { guard: HOOK_NAME, cls: 'route', route: ROUTE, forceDeny: true });
    writeRow(prelude, payload, call.file);
    process.exit(prelude.blockExitCode(payload, verdict));
}

// main starts after the thin entry has set module.exports: file-guards runs this module afresh per call and awaits `ran`.
export const ran: Promise<void> | undefined = IS_MAIN ? Promise.resolve().then(main) : undefined;
