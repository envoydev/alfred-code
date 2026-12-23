// WHAT THE TRANSCRIPT SAYS THE RUN MADE - the reader under run-made.mts: each linked worktree the session added, each
// file its Write created, the last Write or Edit of each, and every such call on a file, to replay its text from.
// A flat hook module by contract (the installer copies it by name, HOOK_MODULES).
import fs from 'node:fs';
import path from 'node:path';
import { resultsOf } from './own-lines.mts';
import type { TranscriptRow } from './discard-consent.mts';

// One call's time: its own row's, and its result row's; `place` is where the call's row stands in the file.
export interface Span { from: number; to: number; place: number }
// One Write or Edit of a file and when it was called; `tool` '' is a call whose outcome is not known.
export interface Op { tool: string; input: Input; created: boolean; original: unknown; from: number; place: number }
export interface Made { trees: Map<string, Span>; created: Set<string>; wrote: Map<string, Span>; ops: Map<string, Op[]> }
interface Input { command?: string; file_path?: string; content?: unknown; old_string?: unknown; new_string?: unknown; replace_all?: unknown; edits?: unknown; run_in_background?: boolean }

// One literal shell word: single quoted, double quoted with nothing the shell expands, or bare with no operator, glob,
// variable, `~` or escape, and no leading `-`.
const WORD = String.raw`(?:'[^'\n]*'|"[^"$\x60\\\n]*"|[^\s;&|<>$\x60*?\[\]{}()'"\\~#!-][^\s;&|<>$\x60*?\[\]{}()'"\\~#!]*)`;
const CD_LEAD = String.raw`(?:cd[ \t]+(${WORD})[ \t]*&&[ \t]*)?`;
export const CD_LEAD_RE = new RegExp(`^${CD_LEAD}`);
// The options that keep the add plain: a new branch, detached, quiet - before or after the path, never a force or `-B`.
const ADD_OPTION = String.raw`(?:[ \t]+-b[ \t]+[\w./][\w./-]*|[ \t]+(?:--detach|--quiet|-q))*`;
const TREE_ADD_RE = new RegExp(`^${CD_LEAD}git[ \\t]+worktree[ \\t]+add${ADD_OPTION}[ \\t]+(${WORD})${ADD_OPTION}(?:[ \\t]+[\\w./@^~][\\w./@^~-]*)?${ADD_OPTION}$`);
const TREE_REMOVE_RE = new RegExp(`^${CD_LEAD}git(?:[ \\t]+-C[ \\t]+(${WORD}))?[ \\t]+worktree[ \\t]+remove(?:[ \\t]+(?:--force|-f))*[ \\t]+(${WORD})$`);
// Any text that may take a worktree away: what is not the plain form above takes every recorded one with it.
const TREE_UNMADE_RE = /\bworktree\b[\s\S]*\b(?:remove|move)\b/;
// A command that removes, moves or records a file: one that names a created file ends the run's claim on it.
const TAKER_RE = /(?:^|[\s;&|(`/])(?:rm|mv|git|rmdir|unlink|del|Remove-Item|Move-Item)(?=[\s;)`]|$)/i;
const WRITER_TOOL_RE = /^(?:Write|Edit|MultiEdit|NotebookEdit)$/;

// The real path: the deepest part that exists, resolved, with the rest re-attached. Null for an entry that is there and
// resolves nowhere - a dangling link leads out unseen.
export function realOf(target: string): string | null
{
    try { return fs.realpathSync.native(target); }
    catch
    {
        try { fs.lstatSync(target); return null; }
        catch
        {
            const parent = path.dirname(target);
            if (parent === target) return target;
            const above = realOf(parent);
            return above === null ? null : path.join(above, path.basename(target));
        }
    }
}
export const isLink = (file: string): boolean => { try { return fs.lstatSync(file).isSymbolicLink(); } catch { return false; } };
export const within = (target: string, dir: string): boolean => target === dir || target.startsWith(dir.endsWith(path.sep) ? dir : dir + path.sep);
const literal = (word: string | undefined): string => String(word ?? '').replace(/^(['"])([\s\S]*)\1$/, '$2');
// The folder a `cd` or `-C` word names, against the folder before it; null where neither says.
export const folderOf = (base: string | null, word: string | undefined): string | null =>
{
    if (!word) return base;
    const dir = literal(word);
    return path.isAbsolute(dir) ? path.resolve(dir) : base ? path.resolve(base, dir) : null;
};

// A later removal or move takes its worktree out of the list; one that is not a plain `git worktree remove` takes all.
function unmake(made: Made, command: string, cwd: string | null): void
{
    if (!TREE_UNMADE_RE.test(command)) return;
    const found = TREE_REMOVE_RE.exec(command);
    const named = found ? folderOf(folderOf(folderOf(cwd, found[1]), found[2]), found[3]) : null;
    if (named === null) made.trees.clear();
    else made.trees.delete(named);
}

// The text one Edit leaves; null where its old text is not there, or is there twice with no replace_all.
function edited(text: string, edit: Input): string | null
{
    const before = String(edit.old_string ?? '');
    const after = String(edit.new_string ?? '');
    const parts = before ? text.split(before) : [text];
    if (parts.length < 2 || (parts.length > 2 && edit.replace_all !== true)) return null;
    return parts.join(after);
}
// The text the calls on one file leave, from the Write that created it or else from `base` (git's own copy); null where
// one cannot be replayed. A Write over a file counts only where its result shows it replaced the text replayed so far.
export function replayed(ops: Op[], base: () => string | null): string | null
{
    let text: string | null | undefined;
    for (const op of ops)
    {
        if (op.tool === 'Write' && op.created) { text = typeof op.input.content === 'string' ? op.input.content : null; continue; }
        if (text === undefined) text = base();
        if (text === null) continue;
        if (op.tool === 'Write') text = op.original === text && typeof op.input.content === 'string' ? op.input.content : null;
        else if (op.tool === 'Edit') text = edited(text, op.input);
        else if (op.tool === 'MultiEdit' && Array.isArray(op.input.edits)) text = (op.input.edits as Input[]).reduce<string | null>((now, edit) => (now === null ? null : edited(now, edit)), text);
        else text = null;
    }
    return text === undefined ? base() : text;
}

// One read of the rows for one call, whatever the number of files judged. The call being judged is left out.
const mades = new WeakMap<TranscriptRow[], Made>();
export function madeBy(rows: TranscriptRow[], judged: unknown): Made
{
    const known = mades.get(rows);
    if (known) return known;
    const results = resultsOf(rows);
    const made: Made = { trees: new Map(), created: new Set(), wrote: new Map(), ops: new Map() };
    for (const row of rows)
    {
        const content = row && row.type === 'assistant' && row.message && row.message.content;
        if (!Array.isArray(content)) continue;
        const cwd = typeof row.cwd === 'string' && path.isAbsolute(row.cwd) ? row.cwd : null;
        // A row with no place stands before every message, so what it made is not the run's to take.
        const place = (row as { place?: number }).place ?? -1;
        for (const block of content)
        {
            if (!block || block.type !== 'tool_use' || !block.input || (judged && block.id === judged)) continue;
            const input = block.input as Input;
            const command = String(input.command || '').trim();
            if (command) unmake(made, command, cwd);
            if (TAKER_RE.test(command)) for (const file of made.created) if (command.includes(path.basename(file))) made.created.delete(file);
            const done = block.id === undefined ? undefined : results.get(block.id);
            if (row.isSidechain || done?.isError) continue;
            const file = input.file_path;
            if (WRITER_TOOL_RE.test(String(block.name)) && file && path.isAbsolute(file) && !isLink(file))
            {
                const real = realOf(file);
                if (real === null) continue;
                const created = block.name === 'Write' && done?.result?.type === 'create';
                const original = (done?.result as { originalFile?: unknown } | undefined)?.originalFile;
                made.ops.set(real, [...made.ops.get(real) ?? [], { tool: done ? String(block.name) : '', input, created, original, from: Date.parse(String(row.timestamp)), place }]);
                if (done) made.wrote.set(real, { from: Date.parse(String(row.timestamp)), to: done.at, place });
                if (created) made.created.add(real);
            }
            if (!done || block.name !== 'Bash' || input.run_in_background) continue;
            const span = { from: Date.parse(String(row.timestamp)), to: done.at, place };
            const add = TREE_ADD_RE.exec(command);
            const dir = add ? folderOf(folderOf(cwd, add[1]), add[2]) : null;
            if (dir !== null) made.trees.set(dir, span);
        }
    }
    mades.set(rows, made);
    return made;
}
