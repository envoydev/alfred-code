// preferences-lint.mts - the `lint` and `next` commands: the docs held to their shape, their locked git entries and their caps, and the id a new entry takes.
import path from 'node:path';
import type { Doc, SeedEntry } from './preferences-types.mts';
import { CAP, COMMAND, DOCS, FIELDS, GIT_CAP, GIT_SEED, OLD_CODE_DOC, PERSONAL_CAP } from './preferences-constants.mts';
import { entrySpans, parseCheck, parseSections, retiredIds } from './preferences-parse.mts';
import { isLink, prefsDir, presentDocs, readText, shown } from './preferences-docs.mts';
import { deadScopesIn, plural, reachIn, sampleOf } from './preferences-files.mts';

// The seed's locked entries, key -> { title, fields }, whitespace-folded; empty when the seed is not beside this script.
function seedLocked(): Map<string, SeedEntry>
{
    const text = readText(GIT_SEED);
    return new Map(parseSections(text || '').filter((s) => s.locked)
        .map((s): [string, SeedEntry] => [s.locked as string, { title: fold(s.title).toLowerCase(), fields: Object.fromEntries(Object.entries(s.fields).map(([k, v]): [string, string] => [k, fold(v)])) }]));
}
const fold = (s: unknown): string => String(s || '').replace(/\s+/g, ' ').trim();
export function lint(projectRoot: string): number
{
    const problems: string[] = [];
    const docs = presentDocs(projectRoot);
    const dir = prefsDir(projectRoot);
    for (const file of [...DOCS.map((d) => d.file), 'PROJECT-CODE-PREFERENCES.md', OLD_CODE_DOC])
        if (isLink(path.join(dir, file))) problems.push(`${shown(projectRoot, path.join(dir, file))} is a link - the hooks never read a linked doc; put the file itself there`);
    const old = path.join(dir, OLD_CODE_DOC);
    const oldText = isLink(old) ? null : readText(old);
    const newText = isLink(path.join(dir, DOCS[0].file)) ? null : readText(path.join(dir, DOCS[0].file));
    // Both names (audit 2026-10-21 PF-21): an exact copy goes at the update; two texts are the user's to merge.
    if (oldText !== null && newText !== null && newText.trim())
    {
        problems.push(oldText.replace(/\r\n/g, '\n').trim() === newText.replace(/\r\n/g, '\n').trim()
            ? `${shown(projectRoot, old)} is an exact copy of ${DOCS[0].file} - /alfred-code:update deletes it`
            : `${OLD_CODE_DOC} and ${DOCS[0].file} both hold entries - merge the old one into the new by hand, then delete it; the update never overwrites either`);
    }
    else if (oldText !== null) problems.push(`${shown(projectRoot, old)} is the old name of ${DOCS[0].file} - /alfred-code:update renames it`);
    const seen = new Map<string, string>();
    const locked = seedLocked();
    for (const d of docs)
    {
        const file = shown(projectRoot, d.abs);
        if (!/^Updated: \d{4}-\d{2}-\d{2}\b/m.test(d.text)) problems.push(`${file}: no \`Updated: <date>\` line`);
        if (d.area === 'git')
        {
            const have = new Set(parseSections(d.text).map((s) => s.locked).filter(Boolean));
            for (const key of locked.keys()) if (!have.has(key)) problems.push(`${file}: the locked entry '${key}' is missing - /alfred-code:update puts it back`);
        }
        const retired = retiredIds(d.text);
        for (const id of retired) if (!new RegExp(`^${d.prefix}\\d+$`).test(id)) problems.push(`${file}: Retired: ${id} is not a ${d.prefix}<n> id`);
        for (const s of parseSections(d.text))
        {
            if (!s.id) { problems.push(`${file}: \`## ${s.heading}\` has no ${d.prefix}<n> id`); continue; }
            if (!s.id.startsWith(d.prefix)) problems.push(`${file}: ${s.id} is not a ${d.prefix}<n> id - this doc's entries are ${d.prefix}1, ${d.prefix}2, ...`);
            if (seen.has(s.id)) problems.push(`${file}: ${s.id} is used twice (first in ${seen.get(s.id)}) - an id is never reused`);
            else seen.set(s.id, file);
            if (retired.includes(s.id)) problems.push(`${file}: ${s.id} is retired - an id is never reused, take the next one (preferences.js next)`);
            if (s.idLine === null) problems.push(`${file}: ${s.id} has no <!-- id: --> line - docs.js show cannot read it alone`);
            else if (s.idLine.toLowerCase() !== s.id.toLowerCase()) problems.push(`${file}: ${s.id}'s id line says ${s.idLine}`);
            if (!s.fields.Rule) problems.push(`${file}: ${s.id} has no Rule: line`);
            // A locked entry is the seed's word for word, field by field (audit 2026-10-21 PF-4); a key the seed does not
            // lock is no house line, and a copy of a locked entry's title without the lock is a weakening of it.
            if (d.area === 'git' && s.locked && locked.size && !locked.has(s.locked))
                problems.push(`${file}: ${s.id} carries locked: ${s.locked} - only the house keys (${[...locked.keys()].join(', ')}) are locked; drop the line`);
            if (d.area === 'git' && s.locked && locked.has(s.locked))
            {
                const want = (locked.get(s.locked) as SeedEntry).fields;
                for (const f of FIELDS.filter((k) => fold(s.fields[k]) !== (want[k] || '')))
                    problems.push(`${file}: ${s.id} is the locked '${s.locked}' entry and its ${f}: was changed - a locked entry is never edited; restore it from the seed`);
            }
            if (d.area === 'git' && !s.locked)
            {
                const twin = [...locked].find(([, v]) => v.title === fold(s.title).toLowerCase());
                if (twin) problems.push(`${file}: ${s.id} repeats the locked '${twin[0]}' entry's title without its lock - a locked entry is never edited; move any words of your own out of ${s.id}, then remove it`);
            }
            if (s.fields.Check === undefined) continue;
            if (d.pushed) { problems.push(`${file}: ${s.id} carries a Check: - a personal entry has no code to grep; drop the line`); continue; }
            const parsed = parseCheck(s.fields.Check);
            if (!parsed)
            {
                problems.push(COMMAND.test(s.fields.Check)
                    ? `${file}: ${s.id} Check: is a shell command - only regex \`<pattern>\` in \`<glob>\` is run`
                    : `${file}: ${s.id} Check: is not regex \`<pattern>\` in \`<glob>\`[ excluding \`<glob>\`]`);
                continue;
            }
            try { new RegExp(parsed.regex); }
            catch (err) { problems.push(`${file}: ${s.id} Check: regex does not compile (${(err as Error).message})`); }
        }
    }
    // The edit hold's two docs have no doc cap (the user's ruling of 2026-10-22): the hook hands their entries over by
    // Scope:, without Check: lines, and in parts past one room - so only an entry no room holds whole is a problem.
    const notes: string[] = [];
    const codeDocs = docs.filter((d) => d.area === 'code' || d.area === 'architecture');
    for (const d of codeDocs)
        for (const e of entrySpans(d.text).filter((x) => x.chars > CAP))
            problems.push(`${shown(projectRoot, d.abs)}: ${e.id || `\`## ${e.heading}\``} is ${e.chars} chars, over ${CAP} - no hold hands it over whole; split it`);
    // A glob for files not written yet is fair, so a dead one is a note, never a problem.
    for (const x of deadScopesIn(projectRoot, codeDocs))
        notes.push(`${shown(projectRoot, x.doc.abs)}: ${x.id} Scope: \`${x.glob}\` reaches no file in the project - the first-edit hold hands ${x.id} over for no edit until one exists; fix the pattern if it is a typo`);
    // A Check: that measures files the Scope: never hands the entry over for is the one wrong-folder sign a script can see.
    for (const r of reachIn(projectRoot, codeDocs).filter((x) => x.outside.length))
        notes.push(`${shown(projectRoot, r.doc.abs)}: ${r.id} Check: reaches ${plural(r.outside.length, 'file')} its Scope: does not (${sampleOf(r.outside)}) - the first-edit hold hands ${r.id} over only where its Scope: reaches; widen the Scope: or narrow the Check:`);
    const chars = codeDocs.reduce((n, d) => n + d.text.length, 0);
    if (chars > CAP) notes.push(`${shown(projectRoot, prefsDir(projectRoot))}/: the personal code and architecture docs are ${chars} chars, past ${CAP} - the first edit's hold hands them over in parts (each entry where its Scope: reaches, no Check: lines), and every editing actor and every judging seat reads them; no cut needed`);
    for (const d of docs.filter((x) => x.area === 'git' && x.text.length > GIT_CAP))
        problems.push(`${shown(projectRoot, d.abs)} is ${d.text.length} chars, over ${GIT_CAP} - the first git write's hold hands it over; cut an entry that is not locked`);
    for (const d of docs.filter((x) => x.pushed && x.text.length > PERSONAL_CAP))
        problems.push(`${shown(projectRoot, d.abs)} is ${d.text.length} chars, over ${PERSONAL_CAP} - a hook pushes it at every session start; cut it`);
    for (const p of problems) console.log(`PROBLEM ${p}`);
    for (const n of notes) console.log(`note: ${n}`);
    console.log(`lint: ${problems.length} problems`);
    return problems.length ? 1 : 0;
}

// One past the highest number the area's doc has used, a retired one included: C1 for an absent doc.
export function nextId(projectRoot: string, d: Doc): number
{
    const text = presentDocs(projectRoot, d.area)[0]?.text || '';
    const used = [...parseSections(text).map((s) => s.id), ...retiredIds(text)]
        .filter((id): id is string => id !== null && id !== '' && id.startsWith(d.prefix)).map((id) => Number(id.slice(1))).filter(Number.isInteger);
    console.log(`Next: ${d.prefix}${used.length ? Math.max(...used) + 1 : 1}`);
    return 0;
}
