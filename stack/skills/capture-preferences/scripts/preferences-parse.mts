// preferences-parse.mts - a preference doc read as data: its sections, entries, Check: and Scope: values and their globs. Nothing here touches the file system.
import type { Check, Doc, Entry, EntrySpan, ScopePart, Section } from './preferences-types.mts';
import { CHECK, ENTRY_ID, FENCE, FIELD, HEADING, ID_LINE, LOCKED_LINE, RETIRED } from './preferences-constants.mts';

const globsOf = (s: string | undefined): string[] => [...String(s || '').matchAll(/`([^`]+)`/g)].map((m) => (m[1] as string).trim());
const listOf = (s: string | undefined, sep: RegExp | string): string[] => String(s || '').split(sep).map((x) => x.replace(/`/g, '').trim()).filter(Boolean);
// A Scope: value's parts: its commas outside a `{a,b}` glob, so `src/**/*.{ts,tsx}` stays one glob (review 2026-10-23).
function scopeParts(value: string | undefined): string[]
{
    const parts = [];
    let depth = 0;
    let cur = '';
    for (const c of String(value || ''))
    {
        if (c === '{') depth++;
        else if (c === '}' && depth) depth--;
        if (c === ',' && !depth) { parts.push(cur); cur = ''; }
        else cur += c;
    }
    parts.push(cur);
    return parts.map((x) => x.replace(/`/g, '').trim()).filter(Boolean);
}

// The `Check:` value as data, or null when it is not the grammar.
export function parseCheck(value: string | undefined): Check | null
{
    const m = CHECK.exec(String(value || '').trim());
    return m ? { regex: m[1] as string, include: globsOf(m[2]), exclude: globsOf(m[3]) } : null;
}

// The docs whose entries carry a Scope:.
export const takesScope = (doc: Doc): boolean => doc.area === 'code' || doc.area === 'architecture';

// The fence that stands open after a line: a block closes on a line of the character that opened it, at least as many and nothing
// after them, as the preferences hook reads it (preferences-session-docs.mts fencedLines).
function fenceAfter(open: string, line: string): string
{
    const [, marks = '', rest = ''] = FENCE.exec(line) ?? [];
    if (open) return marks.startsWith(open) && !rest.trim() ? '' : open;
    return marks.startsWith('`') && rest.includes('`') ? '' : marks;
}
// Each line of a doc, and whether a fenced block holds it - the fence's own lines included.
function* linesOf(text: string | null): Generator<{ line: string; fenced: boolean }>
{
    let fence = '';
    for (const line of String(text || '').split(/\r?\n/))
    {
        const was = fence;
        fence = fenceAfter(fence, line);
        yield { line, fenced: Boolean(was || fence) };
    }
}
function headingOf(line: string): { heading: string; id: string | null } | null
{
    const heading = (HEADING.exec(line) || [])[1];
    if (heading === undefined) return null;
    const id = ENTRY_ID.exec(heading);
    return { heading, id: id ? `${id[1]}${id[2]}` : null };
}

// Every `##` section with what lint needs beside the fields: the heading, its id line, the raw Check: text. A fenced
// block is the entry's text: a `## ` line or a field inside one is an example, never read (audit 2026-10-21 PF-19).
// `field` is the doc's field pattern: the four entry docs' by default, the tools doc's own from tools.js.
export function parseSections(text: string | null, field: RegExp = FIELD): Section[]
{
    const out: Section[] = [];
    let cur: Section | null = null;
    for (const { line, fenced } of linesOf(text))
    {
        if (fenced) continue;
        const h = headingOf(line);
        if (h)
        {
            cur = { ...h, title: h.heading.replace(/^[A-Z]\d+\s*-\s*/, ''), idLine: null, locked: null, fields: {} };
            out.push(cur);
            continue;
        }
        if (!cur) continue;
        const idLine = ID_LINE.exec(line.trim());
        if (idLine && cur.idLine === null) { cur.idLine = idLine[1] as string; continue; }
        const locked = LOCKED_LINE.exec(line.trim());
        if (locked && cur.locked === null) { cur.locked = locked[1] as string; continue; }
        const f = field.exec(line);
        if (f && !((f[1] as string) in cur.fields)) cur.fields[f[1] as string] = f[2] as string;
    }
    return out;
}

// The doc's own Retired: line sits above its first entry; one inside an entry's body is that entry's text.
function headOf(text: string | null): string
{
    const out: string[] = [];
    for (const { line, fenced } of linesOf(text))
    {
        if (fenced) continue;
        if (HEADING.test(line)) break;
        out.push(line);
    }
    return out.join('\n');
}
export const retiredIds = (text: string | null): string[] => listOf((RETIRED.exec(headOf(text)) || [])[1], /,/);

// Each entry's span - its heading to the next one, a fenced `## ` line staying text - and its size, trailing blanks out.
export function entrySpans(text: string): EntrySpan[]
{
    const out: { heading: string; id: string | null; lines: string[] }[] = [];
    for (const { line, fenced } of linesOf(text))
    {
        const h = fenced ? null : headingOf(line);
        if (h) out.push({ ...h, lines: [] });
        out.at(-1)?.lines.push(line);
    }
    return out.map((e) => ({ heading: e.heading, id: e.id, chars: e.lines.join('\n').trimEnd().length }));
}

export function parseDoc(text: string | null): Entry[]
{
    return parseSections(text).map((s) => ({
        id: s.id,
        title: s.title,
        rule: s.fields.Rule || '',
        scope: scopeParts(s.fields.Scope),
        why: s.fields.Why || '',
        except: listOf(s.fields.Except, /;/),
        check: s.fields.Check === undefined ? null : parseCheck(s.fields.Check),
    }));
}

// ---------------------------------------------------------------- globs and files

// A glob as a path regex: `*` and `?` stay inside one segment, `**/` spans any number of them, `{a,b}` is either.
function globSource(glob: string): string
{
    let out = '';
    for (let i = 0; i < glob.length; i++)
    {
        const c = glob[i] as string;
        if (c === '*' && glob[i + 1] === '*')
        {
            if (glob[i + 2] === '/') { out += '(?:.*/)?'; i += 2; }
            else { out += '.*'; i += 1; }
        }
        else if (c === '*') out += '[^/]*';
        else if (c === '?') out += '[^/]';
        else if (c === '{' && glob.indexOf('}', i) > i)
        {
            const end = glob.indexOf('}', i);
            out += `(?:${glob.slice(i + 1, end).split(',').map(globSource).join('|')})`;
            i = end;
        }
        else out += c.replace(/[.+^$()|[\]\\{}]/g, '\\$&');
    }
    // a run of `**/` or of `**` is one: a group for each would backtrack through every split of the path, inside a hook
    return out.replace(/(?:\.\*|\(\?:\.\*\/\)\?){2,}/g, (run) => (run.split('(?:.*/)?').join('') ? '.*' : '(?:.*/)?'));
}
export const globRe = (glob: string): RegExp => new RegExp(`^${globSource(glob.replace(/^\.\//, ''))}$`);

// What an entry's Scope: reaches - the one reader, and preferences-session-files.mts takes it from here: nothing
// when any part is a plain area ('every language', 'Node.js') - the hook hands such an entry over for every edit; else
// one test per glob, where a glob with no `/` matches the file name and a path with no glob character matches itself and
// everything under it.
export function scopeOf(value: string | undefined): ScopePart[]
{
    const parts = scopeParts(value);
    if (!parts.length || parts.some((x) => /\s/.test(x) || !/[*?/{]/.test(x))) return [];
    return parts.map((glob) =>
    {
        const g = glob.replace(/^\.?\//, '');
        if (!/[*?{]/.test(g)) { const dir = g.replace(/\/+$/, ''); return { glob, test: (t: string) => t === dir || t.startsWith(`${dir}/`) }; }
        const re = new RegExp(`^${globSource(g)}$`);
        return { glob, test: g.includes('/') ? (t: string) => re.test(t) : (t: string) => re.test(t.slice(t.lastIndexOf('/') + 1)) };
    });
}

// Whether a Check: measures a project-relative path: one of its globs takes it and none it excludes does.
export function measures(check: Check): (rel: string) => boolean
{
    const include = check.include.map(globRe);
    const exclude = check.exclude.map(globRe);
    return (rel) => include.some((g) => g.test(rel)) && !exclude.some((g) => g.test(rel));
}
