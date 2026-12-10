// workspace-include: the lines a root keeps for a child it set aside. Pure, like select.mts.

import { STORE_KINDS, KEPT_LINE_RE, MARKDOWN_SUFFIX_RE, MARKDOWN_KINDS, RULE_CATEGORY } from './constants.mts';
import { asWritten, ownValue, setAsideRels, keptForJoined, type ChildView, type Fold } from './select.mts';

type KeptFor = Record<string, string[]>;
type IgnoreEntry = string | { category: string; name: string };
type IgnoresByRel = Record<string, IgnoreEntry[]>;
type RetiredNames = Record<string, string[]>;
type RenamedNames = Record<string, Record<string, string>>;
interface KeptRecord
{
    keptFor?: KeptFor;
    children: string[];
}
interface MappedKept
{
    lines: string[];
    renamedPairs: [string, string][];
    retiredLines: string[];
}
interface SettleInput
{
    keptFor: KeptFor | undefined;
    children: string[];
    backstop?: KeptFor;
    childIgnores: IgnoresByRel;
    rootLines: string[];
    renamed: RenamedNames | undefined;
    retired: RetiredNames | undefined;
    low?: Fold;
}

// An ignore entry as a view holds it ({ category, name }) or as a line.
const lineOf = (entry: IgnoreEntry): string => (typeof entry === 'string' ? entry : `${entry.category} ${entry.name}`);
const categoryOf = (line: string): string => line.split(' ')[0] ?? '';
const nameOf = (line: string): string => line.slice(categoryOf(line).length + 1);
const linesOf = (entries: IgnoreEntry[] | null | undefined): Set<string> => new Set((entries || []).map(lineOf));

// Which set-aside children keep `line` and which ignore it. `isEntry` is the record's own ignore-entry rule, where the caller has it.
export function keepTargets(view: ChildView, line: string, ignoresByRel: IgnoresByRel, isEntry: (line: string) => boolean = () => true): { error: string | null; kept: string[]; ignoring: string[] }
{
    if (!KEPT_LINE_RE.test(line) || !isEntry(line)) return { error: `'${line}' is no ignore entry - it reads '<category> <name>'`, kept: [], ignoring: [] };
    const aside = setAsideRels(view);
    const ignores = (rel: string): boolean => linesOf(ownValue(ignoresByRel, rel)).has(line);
    return { error: null, kept: aside.filter((rel) => !ignores(rel)), ignoring: aside.filter(ignores) };
}

// Adds `line` to the child's entry once, in the entry whose key `low` reads as the child; an entry whose child is no longer joined goes.
export function addKept(record: KeptRecord, rel: string, line: string, low: Fold = asWritten): void
{
    const entries = Object.entries(record.keptFor || {});
    const at = entries.findIndex(([key]) => low(key) === low(rel));
    const [key, held]: [string, string[]] = (at >= 0 ? entries[at] : undefined) ?? [rel, []];
    const entry: [string, string[]] = [key, held.includes(line) ? held : [...held, line]];
    if (at >= 0) entries[at] = entry;
    else entries.push(entry);
    record.keptFor = keptForJoined(Object.fromEntries(entries), record.children, low);
}

// Drops a line the child ignores or the root's own set holds, and an entry left empty.
export function pruneKept(keptFor: KeptFor, childIgnores: IgnoresByRel, rootLines: string[]): KeptFor
{
    const held = new Set(rootLines);
    return Object.fromEntries(Object.entries(keptFor)
        .map(([rel, lines]): [string, string[]] => [rel, lines.filter((line) => !linesOf(ownValue(childIgnores, rel)).has(line) && !held.has(line))])
        .filter(([, lines]) => lines.length));
}

// The kept lines that go to the root's own store: skills, agents and rules of children that are still joined.
export function storeLines(view: ChildView, low: Fold = asWritten): string[]
{
    const lines = Object.entries(keptForJoined(view.keptFor, view.children, low)).flatMap(([, held]) => held);
    return [...new Set(lines.filter((line) => STORE_KINDS.includes(categoryOf(line))))].sort();
}

function isRetired(line: string, retired: RetiredNames | undefined): boolean
{
    const category = categoryOf(line);
    const comparable = (entry: string): string => (MARKDOWN_KINDS.includes(category) ? entry.replace(MARKDOWN_SUFFIX_RE, '') : entry);
    return (ownValue(retired, `${category}s`) || []).some((entry) => comparable(entry) === nameOf(line));
}

// The lines kept for `rel`: the entry whose key `low` reads as it.
const keptLinesAt = (keptFor: KeptFor | undefined, rel: string, low: Fold): string[] => Object.entries(keptFor || {}).filter(([key]) => low(key) === low(rel)).flatMap(([, held]) => held);

// Each own pick the run dropped, for each set-aside child that neither ignores it nor keeps it already.
export function backstopLines(priorOwn: string[], finalOwn: string[], retired: RetiredNames | undefined, asideRels: string[], ignoresByRel: IgnoresByRel, keptFor: KeptFor | undefined, low: Fold = asWritten): KeptFor
{
    const dropped = priorOwn.filter((line) => !finalOwn.includes(line) && !isRetired(line, retired));
    return Object.fromEntries(asideRels
        .map((rel): [string, string[]] => [rel, dropped.filter((line) => !linesOf(ownValue(ignoresByRel, rel)).has(line) && !keptLinesAt(keptFor, rel, low).includes(line))])
        .filter(([, lines]) => lines.length));
}

// Kept lines through the manifest: a renamed item is read as its new name, a retired one is dropped.
export function mapKept(lines: string[], renamed: RenamedNames | undefined, retired: RetiredNames | undefined): MappedKept
{
    const mapped: MappedKept = { lines: [], renamedPairs: [], retiredLines: [] };
    for (const line of lines)
    {
        if (isRetired(line, retired)) { mapped.retiredLines.push(line); continue; }
        const to = ownValue(ownValue(renamed, `${categoryOf(line)}s`), nameOf(line));
        const next = typeof to === 'string' && to !== nameOf(line) ? `${categoryOf(line)} ${to}` : line;
        if (next !== line) mapped.renamedPairs.push([line, next]);
        if (!mapped.lines.includes(next)) mapped.lines.push(next);
    }
    return mapped;
}

// The log lines (without their indent) for what `mapKept` read as another name and what it dropped as retired.
export const keptNotes = (mapped: MappedKept): string[] => [...mapped.renamedPairs.map(([from, to]) => `kept line ${from} read as ${to}`), ...mapped.retiredLines.map((line) => `kept line ${line} dropped: retired`)];

// One record's keep as the root's run reads it: the backstop's lines added, an entry whose child left the workspace dropped,
// the lines read through the manifest, then the lines the child ignores or the root holds dropped (after the rename, so a
// renamed line the root holds under its new name settles in one run). Returns { keptFor, notes, changed } - the record's own
// value is never touched.
export function settleKept({ keptFor, children, backstop = {}, childIgnores, rootLines, renamed, retired, low = asWritten }: SettleInput): { keptFor: KeptFor; notes: string[]; changed: boolean }
{
    const record = { keptFor: { ...keptFor }, children };
    for (const [rel, lines] of Object.entries(backstop)) for (const line of lines) addKept(record, rel, line, low);
    const notes: string[] = [];
    const mapped = Object.fromEntries(Object.entries(keptForJoined(record.keptFor, children, low)).map(([rel, lines]) =>
    {
        const read = mapKept(lines, renamed, retired);
        notes.push(...keptNotes(read));
        return [rel, read.lines];
    }));
    const settled = pruneKept(mapped, childIgnores, rootLines);
    return { keptFor: settled, notes: [...new Set(notes)], changed: JSON.stringify(settled) !== JSON.stringify(keptFor) };
}

// A child's inherited set: its parent's lines and the lines the parent kept for it, read through the manifest.
export function inheritKept(parentLines: string[], kept: string[], renamed: RenamedNames | undefined, retired: RetiredNames | undefined): { lines: string[]; notes: string[] }
{
    const mapped = mapKept(kept, renamed, retired);
    return { lines: [...new Set([...parentLines, ...mapped.lines])], notes: keptNotes(mapped) };
}

// The member lines a root holds when the keep is read, and which of them a member picked itself. `priorOnly` are the lines the
// last stamp held for a keep alone. A run that holds the store lock reads the members afresh (`lines` already is that read),
// a run the lock refused (`locked` false) drops the keep-only lines it carried so the keep is read again, and a run that read
// no record (`locked` neither true nor false: 'off', null or absent) carries the stamp's lines as they were.
export function splitMemberLines({ lines, priorOnly, locked }: { lines: string[]; priorOnly: string[]; locked?: boolean | 'off' | null | undefined }): { lines: string[]; memberOwn: Set<string> }
{
    const kept = (line: string): boolean => priorOnly.includes(line);
    if (locked === true) return { lines, memberOwn: new Set(lines) };
    const members = lines.filter((line) => !kept(line));
    return locked === false ? { lines: members, memberOwn: new Set(members) } : { lines, memberOwn: new Set(members) };
}

// The held lines that stay only for a set-aside child's keep: in the kept store lines, picked by no member.
export const keepOnlyLines = (heldLines: string[], keptStore: string[], memberOwn: ReadonlySet<string>): string[] => heldLines.filter((line) => keptStore.includes(line) && !memberOwn.has(line));

// The rule names among the kept store lines. The root keeps each one's native file: the set-aside child loads it from there.
export const keptStoreRuleNames = (keptStore: string[]): string[] => keptStore.filter((line) => categoryOf(line) === RULE_CATEGORY).map(nameOf);

// The rules the root holds for members that only a member uses (no native file at the root), less the ones a keep holds.
export const memberOnlyRules = (heldRules: string[], keptRules: string[]): string[] => heldRules.filter((name) => !keptRules.includes(name));

// The rules the last run held for a member or a keep that no held line and no own pick names now: their store copies go.
export const goneRuleNames = (was: string[], heldLines: string[], listedRules: string[]): string[] => was.filter((line) => categoryOf(line) === RULE_CATEGORY && !heldLines.includes(line)).map(nameOf).filter((name) => !listedRules.includes(name));

export const keepLines = (line: string, kept: string[], ignoring: string[]): string[] => [...kept.map((rel) => `include: kept ${line} for ${rel}`), ...ignoring.map((rel) => `include: ${rel} ignores ${line} - not kept`)];
