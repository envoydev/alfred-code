// WHAT THE TRANSCRIPT SAYS THE RUN MADE - the reader under run-made.mts: each linked worktree the session added, each
// file its Write created, the last Write or Edit of each, and the text its calls leave in a file it created.
// A flat hook module by contract (the installer copies it by name, HOOK_MODULES).
import fs from 'node:fs';
import path from 'node:path';
import { resultsOf } from './own-lines.mts';
import type { TranscriptRow } from './discard-consent.mts';

// One call's time: its own row's, and its result row's.
export interface Span { from: number; to: number }
export interface Made { trees: Map<string, Span>; created: Set<string>; wrote: Map<string, Span>; texts: Map<string, string> }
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

// The text one Edit leaves; null where its old text is not there.
function edited(text: string, edit: Input): string | null
{
    const before = String(edit.old_string ?? '');
    const after = String(edit.new_string ?? '');
    if (!before || !text.includes(before)) return null;
    return edit.replace_all === true ? text.split(before).join(after) : text.replace(before, () => after);
}
// A created file's text after one more call, else no text: only a text built from the Write that made it is known.
function textAfter(made: Made, real: string, tool: string, input: Input, created: boolean): void
{
    let text: string | null = null;
    const known = made.texts.get(real);
    if (tool === 'Write') text = typeof input.content === 'string' && (created || known !== undefined) ? input.content : null;
    else if (known !== undefined && tool !== 'NotebookEdit')
    {
        const edits = tool === 'Edit' ? [input] : Array.isArray(input.edits) ? input.edits as Input[] : [];
        text = edits.reduce<string | null>((now, edit) => (now === null ? null : edited(now, edit)), known);
    }
    if (text === null) made.texts.delete(real);
    else made.texts.set(real, text);
}

// One read of the rows for one call, whatever the number of files judged. The call being judged is left out.
const mades = new WeakMap<TranscriptRow[], Made>();
export function madeBy(rows: TranscriptRow[], judged: unknown): Made
{
    const known = mades.get(rows);
    if (known) return known;
    const results = resultsOf(rows);
    const made: Made = { trees: new Map(), created: new Set(), wrote: new Map(), texts: new Map() };
    for (const row of rows)
    {
        const content = row && row.type === 'assistant' && row.message && row.message.content;
        if (!Array.isArray(content)) continue;
        const cwd = typeof row.cwd === 'string' && path.isAbsolute(row.cwd) ? row.cwd : null;
        for (const block of content)
        {
            if (!block || block.type !== 'tool_use' || !block.input || (judged && block.id === judged)) continue;
            const input = block.input as Input;
            const command = String(input.command || '').trim();
            if (command) unmake(made, command, cwd);
            if (TAKER_RE.test(command)) for (const file of made.created) if (command.includes(path.basename(file))) made.created.delete(file);
            const done = block.id === undefined ? undefined : results.get(block.id);
            if (row.isSidechain || !done || done.isError) continue;
            const span = { from: Date.parse(String(row.timestamp)), to: done.at };
            const file = input.file_path;
            if (WRITER_TOOL_RE.test(String(block.name)) && file && path.isAbsolute(file) && !isLink(file))
            {
                const real = realOf(file);
                if (real === null) continue;
                const created = block.name === 'Write' && done.result?.type === 'create';
                made.wrote.set(real, span);
                if (created) made.created.add(real);
                textAfter(made, real, String(block.name), input, created);
            }
            if (block.name !== 'Bash' || input.run_in_background) continue;
            const add = TREE_ADD_RE.exec(command);
            const dir = add ? folderOf(folderOf(cwd, add[1]), add[2]) : null;
            if (dir !== null) made.trees.set(dir, span);
        }
    }
    mades.set(rows, made);
    return made;
}
