// preferences-lint-rules.mts - the shape rules of the preference docs: the lines lint prints for a doc's text. Nothing here touches the file system.
import type { Doc, PresentDoc, Section, SeedEntry } from './preferences-types.mts';
import { CAP, COMMAND, DOCS, FIELDS, GIT_CAP, OLD_CODE_DOC, PERSONAL_CAP } from './preferences-constants.mts';
import { entrySpans, parseCheck, parseSections, retiredIds } from './preferences-parse.mts';

const fold = (s: unknown): string => String(s || '').replace(/\s+/g, ' ').trim();

// The seed's locked entries, key -> { title, fields }, whitespace-folded; none for a seed that is not beside the script.
export function seedLocked(seed: string | null): Map<string, SeedEntry>
{
    return new Map(parseSections(seed).filter((s) => s.locked)
        .map((s): [string, SeedEntry] => [s.locked as string, { title: fold(s.title).toLowerCase(), fields: Object.fromEntries(Object.entries(s.fields).map(([k, v]): [string, string] => [k, fold(v)])) }]));
}

// Both names of the personal code doc (audit 2026-10-21 PF-21): an exact copy goes at the update; two texts are the user's to
// merge. `label` is the old doc's path as shown.
export function oldNameProblem(oldText: string | null, newText: string | null, label: string): string[]
{
    const named = DOCS[0].file;
    if (oldText === null) return [];
    if (newText === null || !newText.trim()) return [`${label} is the old name of ${named} - /alfred-code:update renames it`];
    const same = oldText.replace(/\r\n/g, '\n').trim() === newText.replace(/\r\n/g, '\n').trim();
    return [same ? `${label} is an exact copy of ${named} - /alfred-code:update deletes it`
        : `${OLD_CODE_DOC} and ${named} both hold entries - merge the old one into the new by hand, then delete it; the update never overwrites either`];
}

// `seen` holds each id's first doc across the docs, and takes this entry's.
function idProblems(s: Section & { id: string }, { doc, file, retired, seen }: { doc: Doc; file: string; retired: string[]; seen: Map<string, string> }): string[]
{
    const out: string[] = [];
    if (!s.id.startsWith(doc.prefix)) out.push(`${s.id} is not a ${doc.prefix}<n> id - this doc's entries are ${doc.prefix}1, ${doc.prefix}2, ...`);
    if (seen.has(s.id)) out.push(`${s.id} is used twice (first in ${seen.get(s.id)}) - an id is never reused`);
    else seen.set(s.id, file);
    if (retired.includes(s.id)) out.push(`${s.id} is retired - an id is never reused, take the next one (preferences.js next)`);
    if (s.idLine === null) out.push(`${s.id} has no <!-- id: --> line - docs.js show cannot read it alone`);
    else if (s.idLine.toLowerCase() !== s.id.toLowerCase()) out.push(`${s.id}'s id line says ${s.idLine}`);
    return out;
}

// A locked entry is the seed's word for word, field by field (audit 2026-10-21 PF-4); a key the seed does not lock is no
// house line, and a copy of a locked entry's title without the lock is a weakening of it.
function lockProblems(s: Section, locked: Map<string, SeedEntry>): string[]
{
    if (!s.locked)
    {
        const twin = [...locked].find(([, v]) => v.title === fold(s.title).toLowerCase());
        return twin ? [`${s.id} repeats the locked '${twin[0]}' entry's title without its lock - a locked entry is never edited; move any words of your own out of ${s.id}, then remove it`] : [];
    }
    const want = locked.get(s.locked);
    if (want) return FIELDS.filter((k) => fold(s.fields[k]) !== (want.fields[k] || ''))
        .map((k) => `${s.id} is the locked '${s.locked}' entry and its ${k}: was changed - a locked entry is never edited; restore it from the seed`);
    return locked.size ? [`${s.id} carries locked: ${s.locked} - only the house keys (${[...locked.keys()].join(', ')}) are locked; drop the line`] : [];
}

function checkProblems(s: Section, doc: Doc): string[]
{
    if (s.fields.Check === undefined) return [];
    if (doc.pushed) return [`${s.id} carries a Check: - a personal entry has no code to grep; drop the line`];
    const parsed = parseCheck(s.fields.Check);
    if (!parsed)
        return [COMMAND.test(s.fields.Check) ? `${s.id} Check: is a shell command - only regex \`<pattern>\` in \`<glob>\` is run`
            : `${s.id} Check: is not regex \`<pattern>\` in \`<glob>\`[ excluding \`<glob>\`]`];
    try { new RegExp(parsed.regex); return []; }
    catch (err) { return [`${s.id} Check: regex does not compile (${(err as Error).message})`]; }
}

// One doc's shape, each line led by `file`, the doc's path as shown.
export function docProblems(doc: PresentDoc, { file, locked, seen }: { file: string; locked: Map<string, SeedEntry>; seen: Map<string, string> }): string[]
{
    const sections = parseSections(doc.text);
    const retired = retiredIds(doc.text);
    const out: string[] = [];
    if (!/^Updated: \d{4}-\d{2}-\d{2}\b/m.test(doc.text)) out.push('no `Updated: <date>` line');
    if (doc.area === 'git')
    {
        const have = new Set(sections.map((s) => s.locked));
        for (const key of locked.keys()) if (!have.has(key)) out.push(`the locked entry '${key}' is missing - /alfred-code:update puts it back`);
    }
    for (const id of retired) if (!new RegExp(`^${doc.prefix}\\d+$`).test(id)) out.push(`Retired: ${id} is not a ${doc.prefix}<n> id`);
    for (const s of sections)
    {
        const { id } = s;
        if (!id) { out.push(`\`## ${s.heading}\` has no ${doc.prefix}<n> id`); continue; }
        out.push(...idProblems({ ...s, id }, { doc, file, retired, seen }));
        if (!s.fields.Rule) out.push(`${id} has no Rule: line`);
        if (doc.area === 'git') out.push(...lockProblems(s, locked));
        out.push(...checkProblems(s, doc));
    }
    return out.map((line) => `${file}: ${line}`);
}

// The entries and docs past a hold's room. The edit hold's two docs have no doc cap (the user's ruling of 2026-10-22): the
// hook hands their entries over by Scope:, without Check: lines, and in parts past one room - so only an entry no room holds
// whole is a problem. `codeDocs` are those two, `label` a doc's path as shown.
export function sizeProblems(docs: PresentDoc[], codeDocs: PresentDoc[], label: (doc: PresentDoc) => string): string[]
{
    return [
        ...codeDocs.flatMap((d) => entrySpans(d.text).filter((e) => e.chars > CAP)
            .map((e) => `${label(d)}: ${e.id || `\`## ${e.heading}\``} is ${e.chars} chars, over ${CAP} - no hold hands it over whole; split it`)),
        ...docs.filter((d) => d.area === 'git' && d.text.length > GIT_CAP)
            .map((d) => `${label(d)} is ${d.text.length} chars, over ${GIT_CAP} - the first git write's hold hands it over; cut an entry that is not locked`),
        ...docs.filter((d) => d.pushed && d.text.length > PERSONAL_CAP)
            .map((d) => `${label(d)} is ${d.text.length} chars, over ${PERSONAL_CAP} - a hook pushes it at every session start; cut it`),
    ];
}
