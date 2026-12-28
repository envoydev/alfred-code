#!/usr/bin/env node
// The release notes an update owes THIS install: the sections of setup-plugin/references/update-history.md for the
// releases between the stamp's version and now, never the whole file. The notes rode every update's command body
// whole (~12k of the 72.5k-char body), for every install, on every message of the run - an install already past a
// release carried that release's rename story anyway (audit 2026-10-20 C15, 5e550128 / 5e550133).
//
// A section heading names the release it belongs to:
//   `## in <version> - <title>`     owed when the stamp's version is BELOW <version>
//   `## after <version> - <title>`  owed when the stamp's version is AT or below <version> (the next release carries it)
//   `## table - <title>`            printed only with --table (a reference the installer's `renamed:` lines already cover)
// A stamp with no version (a legacy install, a garbled line) owes every dated section.
// Past NOTES_MAX characters the sections print short, so the lines after them in the update's command are not cut off.
// At a `--root` with a project below, the cascade's text joins that command: the limit is ROOT_NOTES_MAX.
//
//   node scripts/install/release-notes.js [--file <update-history.md>] (--root <project> | --since <version>) [--table]
import fs, { existsSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readVersion, stampFiles } from './stamp-command.mts';
import { BLANK_LINE, FENCE, HEADING, LEADS_ON, NOTES_MAX, ROOT_NOTES_MAX, WHAT_YOU_DO } from './release-notes-constants.mts';
import type { Section } from './release-notes-types.mts';
const require = createRequire(import.meta.url);
const ENTRY_FILE = fileURLToPath(new URL('./release-notes.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(ENTRY_FILE);

const DEFAULT_FILE = path.join(import.meta.dirname, '..', '..', 'setup-plugin', 'references', 'update-history.md');

// -1, 0 or 1 over the numeric triple; a missing or malformed version reads as the oldest.
export function compareVersions(a: unknown, b: unknown): number
{
    const parse = (v: unknown): number[] => (/^(\d+)\.(\d+)\.(\d+)/.exec(String(v || '').trim()) || []).slice(1).map(Number);
    const x = parse(a), y = parse(b);
    if (!x.length && !y.length) return 0;
    if (!x.length) return -1;
    if (!y.length) return 1;
    for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return (x[i] ?? 0) < (y[i] ?? 0) ? -1 : 1;
    return 0;
}

// The file's `## ` sections, each { kind, version, line, text } - the text runs from its heading, on `line`, to the next.
export function sectionsOf(markdown: unknown): Section[]
{
    const out: (Omit<Section, 'text'> & { lines: string[] })[] = [];
    let cur: (typeof out)[number] | null = null;
    for (const [i, line] of String(markdown).replace(/\r\n/g, '\n').split('\n').entries())
    {
        const h = /^## /.test(line) ? HEADING.exec(line) : null;
        if (/^## /.test(line)) { cur = h ? { kind: h[1] as string, version: h[2] || null, line: i + 1, lines: [line] } : null; if (cur) out.push(cur); continue; }
        if (cur) cur.lines.push(line);
    }
    return out.map(({ lines, ...s }) => ({ ...s, text: lines.join('\n').trimEnd() }));
}

// The sections owed since `since` (a version string, or empty for an install that recorded none).
export function owed(sections: Section[], since: unknown, { table = false }: { table?: boolean } = {}): Section[]
{
    const known = /^\d+\.\d+\.\d+/.test(String(since || '').trim());
    return sections.filter((s) =>
    {
        if (s.kind === 'table') return table;
        if (!s.version) return false;
        if (!known) return true;
        const c = compareVersions(since, s.version);
        return s.kind === 'in' ? c < 0 : c <= 0;
    });
}

// The paragraphs of a section's body; a code fence is one with what surrounds it, its blank lines included.
function paragraphsOf(lines: string[]): string[]
{
    const out: string[][] = [[]];
    let fence = '';
    for (const line of lines)
    {
        if (!fence && BLANK_LINE.test(line)) { out.push([]); continue; }
        const mark = FENCE.exec(line)?.[1] ?? '';
        if (!fence) fence = mark;
        else if (mark.startsWith(fence)) fence = '';
        out.at(-1)?.push(line);
    }
    return out.map((p) => p.join('\n').trimEnd()).filter(Boolean);
}

// A section as its heading, its first paragraph and, where it has one, what the user does after the update; each with
// what it announces where it ends in a colon.
function shortText(text: string): string
{
    const [heading = '', ...body] = text.split('\n');
    const paragraphs = paragraphsOf(body);
    const todo = paragraphs.findIndex((p) => p.startsWith(WHAT_YOU_DO));
    const kept = new Set([0, todo]);
    // A set visits what is added while it is walked, so a colon behind a colon is followed too.
    for (const i of kept) if (LEADS_ON.test(paragraphs[i] ?? '')) kept.add(i + 1);
    return [heading, ...paragraphs.filter((_, i) => kept.has(i))].join('\n\n');
}

// Whether the update's command prints the cascade's text behind the notes: `root` has a child that `workspace.js plan`
// would report - joined, set aside or gone - or a project below that is not joined, nested or left by an earlier release.
// Each is read as that verb reads it. A reader that fails says no.
function cascades(root: string): boolean
{
    try
    {
        const ws = require('./workspace.mts') as typeof import('./workspace.mts');
        const env = process.env;
        const log = (): void => {};
        if (!ws.workspaceOn({ env, projectRoot: root })) return false;
        if (ws.subtree(root, { env, log }).length > 1) return true;
        const legacy: string[] = [];
        return ws.rescan(root, { env, log, legacy }).length > 0 || legacy.length > 0 || ws.nestedInstalls(root).length > 0;
    }
    catch { return false; }
}

// The texts to print and, past the limit, the line that says so: each dated section short, and where that is still past it
// the oldest ones a heading alone, as few as fit. At a root whose headings alone are past it, no section prints. A table
// prints whole and does not count.
function fitted(list: Section[], file: string, atRoot: boolean): { texts: string[]; note: string }
{
    const max = atRoot ? ROOT_NOTES_MAX : NOTES_MAX;
    const size = (texts: string[]): number => texts.filter((_, i) => list[i]?.kind !== 'table').join('\n\n').length;
    const whole = list.map((s) => s.text);
    const length = size(whole);
    if (length <= max) return { texts: whole, note: '' };
    const dated = list.filter((s) => s.kind !== 'table');
    let alone = 0;
    const shortened = (): string[] => list.map((s) =>
    {
        if (s.kind === 'table') return s.text;
        return dated.indexOf(s) < alone ? s.text.split('\n')[0] as string : shortText(s.text);
    });
    let texts = shortened();
    while (size(texts) > max && alone < dated.length) { alone++; texts = shortened(); }
    if (atRoot && alone)
    {
        const none = size(texts) > max;
        const count = none ? `none of the ${dated.length} section(s) here` : `${alone} of ${dated.length} section(s) as a heading alone`;
        const note = `release notes: a workspace root prints ${count} - Read ${path.resolve(file)} from line ${dated[0]?.line} before step 3 and before the close reports them`;
        return { texts: none ? texts.filter((_, i) => list[i]?.kind === 'table') : texts, note };
    }
    const headings = alone ? `, ${alone} section(s) as a heading alone` : '';
    return { texts, note: `release notes: shortened from ${length} characters${headings} - Read the whole text of a heading in ${path.resolve(file)}` };
}

function main(argv: string[]): number
{
    const arg = (name: string): string | null | undefined => { const i = argv.indexOf(name); return i === -1 ? null : argv[i + 1]; };
    const file = arg('--file') || DEFAULT_FILE;
    let since: string | null | undefined = arg('--since');
    const named = arg('--root');
    const root = named ? path.resolve(named) : '';
    if (since === null && named !== null)
    {
        const { read } = stampFiles({ projectRoot: path.resolve(named as string) });
        since = read ? readVersion(read) : '';
    }
    let text: string;
    try { text = fs.readFileSync(file, 'utf8'); }
    catch (e) { const error = e as NodeJS.ErrnoException; console.log(`release notes: unreadable (${error.code || error.message}) - nothing printed`); return 0; }
    const list = owed(sectionsOf(text), since, { table: argv.includes('--table') });
    const from = since ? since : 'no recorded version';
    if (!list.length) { console.log(`release notes: none owed since ${from}`); return 0; }
    console.log(`release notes since ${from}: ${list.length} section(s)`);
    const { texts, note } = fitted(list, file, root !== '' && cascades(root));
    for (const block of note ? [...texts, note] : texts) console.log(`\n${block}`);
    return 0;
}

if (IS_MAIN) process.exitCode = main(process.argv.slice(2));
