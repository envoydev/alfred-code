// Pure logic of the resolve-block table: the block's hashes, the scripts the walk runs, and the check of a command against
// them. Values in, values out.
import crypto from 'node:crypto';
import { SHELL_LANGS, FENCE_RE, PLACEHOLDER_RE, COMMENT_RE, RESOLVE_LINE, CONTROL_RE, CARRIAGE_RETURN_RE, HASH } from './constants.mts';
import { walkFilesOf, commandsOf, isNotCall, type Block } from './calls.mts';
import { callsOf, mergeCall, scriptsObject, type MergedScripts, type ScriptsObject } from './templates.mts';

export interface BodyFile
{
    file: string;
    text: string;
}
export interface Table
{
    resolves: string[];
    scripts: ScriptsObject;
}

// Whether a block holds a `<name>` the model fills in, comments left out.
const hasPlaceholder = (body: string): boolean => PLACEHOLDER_RE.test(body.replace(COMMENT_RE, '$1'));

// One spelling for a command: LF line ends, no trailing spaces, no blank lines around it. Only a CRLF pair is a line end.
export function normalize(text: unknown): string
{
    return String(text).replace(/\r\n/g, '\n').split('\n').map((line) => line.replace(/[ \t]+$/, '')).join('\n')
        .replace(/^\n+/, '').replace(/\n+$/, '');
}

// The block with its comments taken out, the way bash reads it: a `#` that opens a word outside quotes runs to the line's
// end, and a line left empty goes. Run on SHIPPED text only, so a second exact spelling is known - never on a command
// the hook judges. A block with a heredoc gets no second spelling (null).
export function withoutComments(body: string): string | null
{
    if (body.includes('<<')) return null;
    let quote = '';
    const lines: string[] = [];
    for (const line of body.split('\n'))
    {
        let cut = line.length;
        for (let i = 0; i < line.length; i++)
        {
            const ch = line[i] as string;
            if (quote === "'") { if (ch === "'") quote = ''; continue; }
            if (ch === '\\') { i++; continue; }
            if (quote === '"') { if (ch === '"') quote = ''; continue; }
            if (ch === "'" || ch === '"') { quote = ch; continue; }
            if (ch === '#' && (i === 0 || line[i - 1] === ' ' || line[i - 1] === '\t')) { cut = i; break; }
        }
        const kept = line.slice(0, cut).replace(/[ \t]+$/, '');
        if (kept || cut === line.length) lines.push(kept);
    }
    return normalize(lines.join('\n'));
}

export const digest = (text: string): string => crypto.createHash(HASH).update(text).digest('hex');

// Every fenced block of a markdown text, its language and its body with the fence's indent taken off.
export function fenceBlocks(markdown: unknown): Block[]
{
    return [...String(markdown).matchAll(FENCE_RE)].map((m) => ({
        lang: (m[2] as string).trim(),
        body: (m[3] as string).split('\n').map((line) => (line.startsWith(m[1] as string) ? line.slice((m[1] as string).length) : line)).join('\n').replace(/\n$/, ''),
    }));
}

// The table from the bodies ({ file, text } each): the sorted hashes of the resolve block's spellings, and each script the four
// walks run from the snapshot with a template per mode - the positionals and the flag values the walk bodies write.
export function buildTable(files: readonly BodyFile[]): Table
{
    const resolveBodies = new Set<string>();
    const resolves = new Set<string>();
    const texts = new Map<string, string>(files.map(({ file, text }): [string, string] => [file, text]));
    for (const { text } of files)
    {
        for (const block of fenceBlocks(text))
        {
            if (!SHELL_LANGS.has(block.lang) || hasPlaceholder(block.body)) continue;
            const body = normalize(block.body);
            if (!body.includes(RESOLVE_LINE)) continue;
            resolveBodies.add(body);
            for (const spelling of new Set([body, withoutComments(body)].filter((spelling): spelling is string => Boolean(spelling)))) resolves.add(digest(spelling));
        }
    }
    if (resolveBodies.size !== 1) throw new Error(`run-dir-gate: exactly one resolve block, found ${resolveBodies.size}`);
    const scripts: MergedScripts = new Map();
    for (const file of walkFilesOf(texts))
    {
        const text = texts.get(file) as string;
        for (const command of commandsOf(file, text, fenceBlocks(text)))
            if (!command.resolve && !isNotCall(command)) for (const call of callsOf(command.text)) mergeCall(scripts, call);
    }
    return { resolves: [...resolves].sort(), scripts: scriptsObject(scripts) };
}

// Whether a Bash call's text is the resolve block, in either shipped spelling.
export function isResolve(command: unknown, table: unknown): boolean
{
    if (typeof command !== 'string' || !table || !Array.isArray((table as Partial<Table>).resolves)) return false;
    if (CARRIAGE_RETURN_RE.test(command)) return false;
    const text = normalize(command);
    return Boolean(text) && !CONTROL_RE.test(text) && (table as Table).resolves.includes(digest(text));
}
