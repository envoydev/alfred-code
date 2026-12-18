// workspace-file-legacy.mts - the old line file of the workspace record: parseLine, dedupeKey and parseLegacy. Part of the workspace-file engine,
// copied beside workspace-file.mts (HOOK_ENGINES); workspace-file.mts re-exports parseLegacy.
import type { LegacyEntry, WorkspaceRecord } from './workspace-file-types.mts';
import { addIgnore, emptyRecord, isAbove, isChildPath, isIgnoreEntry, isParent, isRole } from './workspace-file-checks.mts';

// ------------------------------------------------------------------ the old line file

// One line as an entry: the keyword's value is the text after it and its separators, inner whitespace kept - a child
// folder named `a  b` must read back as itself, or the back-reference never matches the real folder (R062).
function parseLine(raw: string): LegacyEntry
{
    const line = raw.trim();
    if (line === '') return { kind: 'blank' };
    if (line.startsWith('#')) return { kind: 'comment', line };
    const [word, ...rest] = line.split(/\s+/) as [string, ...string[]];
    const value = line.slice(word.length).replace(/^\s+/, '');
    if (word === 'parent')
    {
        if (value === 'none') return { kind: 'parent-none', line };
        if (isParent(value)) return { kind: 'parent', value, line };
    }
    else if (word === 'role' && isRole(value)) return { kind: 'role', value, line };
    else if (word === 'above' && isAbove(value)) return { kind: 'above', value, line };
    else if (word === 'child' && isChildPath(value)) return { kind: 'child', value, line };
    else if (word === 'ignore' && rest.length === 2 && isIgnoreEntry(rest[0], rest[1])) return { kind: 'ignore', category: rest[0] as string, name: rest[1] as string, line };
    return { kind: 'unknown', line };
}
const dedupeKey = (e: LegacyEntry): string | null => (e.kind === 'parent' || e.kind === 'parent-none' ? 'parent'
    : e.kind === 'role' || e.kind === 'above' ? e.kind
    : e.kind === 'child' ? `child ${e.value}`
    : e.kind === 'ignore' ? `ignore ${e.category} ${e.name}` : null);
// The old file's text as a record. A leading BOM is dropped and CRLF reads as LF; a duplicate entry keeps its first
// spelling; a second, different parent line is named, never silently chosen. A comment or a line the grammar does not
// read is named as not carried into workspace.json.
export function parseLegacy(text: unknown): { record: WorkspaceRecord; problems: string[] }
{
    const record = emptyRecord();
    const problems: string[] = [];
    const seen = new Map<string | null, string>();
    for (const raw of String(text ?? '').replace(/^\uFEFF/, '').split(/\r?\n/))
    {
        const e = parseLine(raw);
        if (e.kind === 'blank') continue;
        if (e.kind === 'comment') { problems.push(`comment '${e.line}' not carried into workspace.json`); continue; }
        if (e.kind === 'unknown') { problems.push(`line '${e.line}' not carried into workspace.json`); continue; }
        const key = dedupeKey(e);
        if (seen.has(key))
        {
            if (key === 'parent' && seen.get(key) !== e.line) problems.push(`second parent line '${e.line}' not carried into workspace.json`);
            continue;
        }
        seen.set(key, e.line);
        if (e.kind === 'parent') record.parent = e.value;
        else if (e.kind === 'parent-none') { record.parentNone = true; record.role = record.role || 'standalone'; }
        else if (e.kind === 'role') record.role = e.value;
        else if (e.kind === 'above') record.above = e.value;
        else if (e.kind === 'child') record.children.push(e.value);
        else if (e.kind === 'ignore') addIgnore(record, e.category, e.name);
    }
    return { record, problems };
}
