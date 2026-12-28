// The docs layer, the git preferences doc: seeded on a fresh project, and on an update each locked entry carried, restored or merged.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { reasonOf } from '../core/ignore-file.mts';
import type { CarriedEntries, Log, SectionParser, ShippedEntry } from './docs-types.mts';
import { CAPTURE, GIT_SEED, ID_LINE, LOCKED, LOCKED_FIELDS, LOCKED_LINE, SHIPPED_GIT_SEEDS } from './docs-constants.mts';
import { relPosix } from '../core/paths.mts';
import { asLf } from './docs-text.mts';
import { entrySpans, fences, fieldsOf, foldText, headLine, knownUnits, ownLines, seedEntries, unfenced, wraps } from './docs-seed-text.mts';

// The capture's parser is loaded at the call: a snapshot may not have the skill.
const require = createRequire(import.meta.url);

// The capture's own parser, so the update and `preferences.js lint` judge a locked entry one way; null when the skill is
// not in the snapshot (the restore and the copy check then wait for a snapshot that has it).
function captureParser(): SectionParser | null
{
    try { return (require(CAPTURE) as typeof import('../../stack/skills/capture-preferences/scripts/preferences-command.mts')).parseSections; } catch { return null; }
}

// Each shipped entry: its text and what the parser reads of it.
function shippedEntries(parse: SectionParser): ShippedEntry[]
{
    const out: ShippedEntry[] = [];
    for (const file of SHIPPED_GIT_SEEDS)
    {
        try
        {
            for (const { text } of seedEntries(asLf(fs.readFileSync(file, 'utf8'))))
            {
                const [sec] = parse(text);
                if (sec) out.push({ text, sec });
            }
        }
        catch { /* a snapshot without it carries nothing */ }
    }
    return out;
}

// The seed keeps only the crucial git lines (the user's ruling of 2026-10-21): consent, the checkpoint, never losing work,
// no AI attribution and never bypassing a check - every one locked. An entry an earlier seed wrote and this one dropped
// goes while it is still word for word as shipped (a shipped title, no line of the user's own), its id joining Retired:
// unless another entry holds it (`removed` then); one this seed now locks takes the lock in place; a lock on a key the seed
// no longer has is dropped and the entry, changed by the user, stays as theirs. A locked entry whose text the seed rewrote
// is restoreLocked's.
function carryShippedEntries(text: string, seed: string, rel: string, log: Log): CarriedEntries
{
    const out: CarriedEntries = { text, retired: [], removed: [], locked: [], unlocked: [] };
    const parse = captureParser();
    if (!parse) return out;
    const now = parse(seed);
    const nowLocked = new Map(now.filter((sec) => sec.locked).map((sec) => [sec.locked, sec]));
    const nowFields = new Set(now.map(fieldsOf));
    const shipped = shippedEntries(parse);
    const dropped = new Set(shipped.map((e) => fieldsOf(e.sec)).filter((f) => !nowFields.has(f)));
    const nowText = new Map(seedEntries(seed).map((e) => [e.locked, e.text]));
    const titles = new Set([...nowLocked.values()].map((sec) => foldText(sec.title).toLowerCase()));
    const lines = asLf(text).split('\n');
    const have = new Set(parse(text).map((sec) => sec.locked).filter(Boolean));
    // nothing is merged into an open fence, so an entry whose key only the merge puts back stays
    const open = fences(lines).open >= 0;
    for (const span of entrySpans(lines).reverse())
    {
        const block = lines.slice(span.start, span.end);
        const [read] = parse(block.join('\n'));
        if (!read || (read.locked && nowLocked.has(read.locked))) continue;
        // a released field an editor wrapped reads as released; an edited one stays as the parser reads it, and its lines
        // are the user's, since nothing here logs them
        const wrap = wraps(block, read, [...now, ...shipped.map((e) => e.sec)]);
        const sec = { ...read, fields: wrap.fields };
        const name = sec.id || sec.heading;
        const same = shipped.filter((e) => fieldsOf(e.sec) === fieldsOf(sec));
        const key = same.find((e) => e.sec.locked)?.sec.locked;
        const back = Boolean(key && nowLocked.has(key) && !have.has(key));
        const stale = dropped.has(fieldsOf(sec));
        const untouched = stale && same.some((e) => foldText(e.sec.title) === foldText(sec.title))
            && !ownLines(block, knownUnits([...same.map((e) => e.text), nowText.get(key) || '']), same[0]?.sec.fields || {}, wrap.released).length;
        const adopt = !sec.locked && [...nowLocked].find(([key, s]) => !have.has(key) && fieldsOf(s) === fieldsOf(sec));
        if (adopt)
        {
            const idAt = unfenced(block, ID_LINE);
            lines.splice(span.start + (idAt < 0 ? 0 : idAt) + 1, 0, `<!-- locked: ${adopt[0]} -->`);
            have.add(adopt[0]);
            out.locked.unshift(adopt[0]);
            log(`  preferences: ${rel} - ${name} is the house '${adopt[0]}' line, now locked`);
        }
        else if (untouched && !(open && back))
        {
            lines.splice(span.start, span.end - span.start);
            if (sec.id) out.retired.unshift(sec.id);
            log(back ? `  preferences: ${rel} - replaced ${name} with this release's text (unchanged since it was seeded)`
                : `  preferences: ${rel} - removed ${name}, a git line the seed no longer carries (unchanged since it was seeded)`);
        }
        else if (sec.locked)
        {
            lines.splice(span.start + unfenced(block, LOCKED_LINE), 1);
            out.unlocked.unshift(name);
            log(`  !! preferences: ${rel} ${name} was locked as '${sec.locked}', a key the seed no longer has - its lock is dropped and the entry, changed since it was seeded, stays yours`);
        }
        // a locked entry's title without its lock is restoreLocked's line, and an open fence has its own
        else if (stale && !untouched && !titles.has(foldText(sec.title).toLowerCase())) log(`  !! preferences: ${rel} ${name} holds a title or lines of your own beside an older git line - it stays as it is, yours`);
    }
    const held = new Set(parse(lines.join('\n')).map((sec) => sec.id));
    out.removed = out.retired.filter((id) => held.has(id));
    out.retired = out.retired.filter((id) => !held.has(id));
    if (!out.retired.length && !out.removed.length && !out.locked.length && !out.unlocked.length) return out;
    if (out.retired.length)
    {
        const at = headLine(lines, /^Retired:/);
        const prior = at < 0 ? [] : (lines[at] as string).replace(/^Retired:\s*/, '').split(/\s*,\s*/).filter(Boolean);
        const ids = [...new Set([...prior, ...out.retired])].sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)));
        const line = `Retired: ${ids.join(', ')}`;
        if (at >= 0) lines[at] = line;
        else
        {
            // under Updated:, else under the title, else above the first entry - the head the capture reads it from; a doc
            // with no Updated: line had it written above its title (review 2026-10-23)
            const updated = headLine(lines, /^Updated:/);
            const title = headLine(lines, /^#\s+\S/);
            const first = entrySpans(lines)[0];
            if (updated >= 0) lines.splice(updated + 1, 0, line);
            else if (title >= 0) lines.splice(title + 1, 0, '', line);
            else if (first) lines.splice(first.start, 0, line, '');
            else lines.unshift(line);
        }
    }
    out.text = `${lines.join('\n').replace(/\s+$/, '')}\n`;
    return out;
}

// A locked entry is the seed's word for word (audit 2026-10-21 Q-4, ruling 'Restore it on update'): one whose fields moved
// gets the seed's lines back under its own heading and id, the user's own lines after them, and the text it held is
// named - or, when it held an earlier seed's text for that key, it is updated to this one's. An unlocked entry under a locked one's title (the lock dropped,
// edge 110) is named, never removed - the user's text. Returns the restored and the updated keys.
function restoreLocked(text: string, seed: string, rel: string, log: Log): { text: string, restored: string[], updated: string[] }
{
    const parse = captureParser();
    if (!parse) return { text, restored: [], updated: [] };
    const seedByKey = new Map(parse(seed).filter((sec) => sec.locked).map((sec) => [sec.locked, sec]));
    const seedText = new Map(seedEntries(seed).filter((e) => e.locked).map((e) => [e.locked, e.text]));
    const entries = shippedEntries(parse).filter((e) => e.sec.locked);
    const shipped = new Set(entries.map((e) => `${e.sec.locked}\n${fieldsOf(e.sec)}`));
    const lines = asLf(text).split('\n');
    const restored: string[] = [];
    const updated: string[] = [];
    for (const span of entrySpans(lines).reverse())
    {
        const block = lines.slice(span.start, span.end);
        const [sec] = parse(block.join('\n'));
        if (!sec) continue;
        if (!sec.locked)
        {
            const twin = [...seedByKey].find(([, v]) => foldText(v.title).toLowerCase() === foldText(sec.title).toLowerCase());
            if (twin) log(`  !! preferences: ${rel} ${sec.id || sec.heading} repeats the locked '${twin[0]}' entry's title without its lock - move any words of your own out of it, then remove it; a locked entry is never edited (preferences.js lint names it)`);
            continue;
        }
        const want = seedByKey.get(sec.locked);
        if (!want) continue;
        const moved = LOCKED_FIELDS.filter((f) => foldText(sec.fields[f]) !== foldText(want.fields[f]));
        if (!moved.length) continue;
        let last = block.length;
        while (last > 1 && !(block[last - 1] as string).trim()) last--;
        const idLine = block[unfenced(block, ID_LINE)] || `<!-- id: ${String(sec.id || '').toLowerCase()} -->`;
        const seeded = seedText.get(sec.locked);
        // the capture's parser and seedEntries read one shipped seed: a key only one of them sees is a broken seed
        if (seeded === undefined) throw new Error(`the git seed's '${sec.locked}' entry has no text of its own`);
        const body = seeded.split('\n').slice(1).filter((l) => !/^\s*<!--\s*id:/.test(l));
        const released = entries.filter((e) => e.sec.locked === sec.locked);
        const known = knownUnits([seeded, ...released.map((e) => e.text)]);
        const wrap = wraps(block, sec, [want, ...released.map((e) => e.sec)]);
        const own = ownLines(block.slice(0, last), known, want.fields, new Set([...wrap.released, ...wrap.edited]));
        lines.splice(span.start, last, (block[0] as string), idLine, ...body, ...(own.length ? ['', ...own] : []));
        const count = own.filter((l) => l.trim()).length;
        const kept = count ? `; ${count} line(s) of your own were kept` : '';
        if (shipped.has(`${sec.locked}\n${fieldsOf({ ...sec, fields: wrap.fields })}`))
        {
            log(`  preferences: ${rel} - updated the locked '${sec.locked}' entry (${sec.id || sec.heading}) to this release's text${kept}`);
            updated.unshift(sec.locked);
            continue;
        }
        const was = moved.map((f) => `${f}: ${sec.fields[f] === undefined ? '(none)' : wrap.whole[f]}`).join('; ');
        const under = wrap.edited.size ? `; ${wrap.edited.size} line(s) right under an edited field are in the text above, not in the entry` : '';
        log(`  preferences: ${rel} - restored the locked '${sec.locked}' entry (${sec.id || sec.heading}) from the seed; it read: ${was}${under}${kept}`);
        restored.unshift(sec.locked);
    }
    // two entries under one key: neither is the update's to remove, and either may hold words of the user's
    const holders = new Map<string, string>();
    for (const sec of parse(lines.join('\n')))
    {
        if (!sec.locked || !seedByKey.has(sec.locked)) continue;
        const name = String(sec.id || sec.heading);
        const first = holders.get(sec.locked);
        if (first === undefined) holders.set(sec.locked, name);
        else log(`  !! preferences: ${rel} ${first} and ${name} are both locked as '${sec.locked}' - move your own words out and remove one of them`);
    }
    return { text: lines.join('\n'), restored, updated };
}

// 'seeded', 'present', 'failed', or what changed, `; `-joined: 'retired <ids>', 'removed <ids>', 'locked <keys>',
// 'unlocked <ids>', 'updated <keys>', 'restored <keys>', 'merged <keys>'. An id is never reused: a merged entry takes the number past every
// id the doc has used, its Retired: line included.
export function seedGitPreferences(projectRoot: string, file: string, log: Log): string
{
    const rel = relPosix(projectRoot, file);
    let text = null;
    try { text = fs.readFileSync(file, 'utf8'); }
    catch (err)
    {
        if ((err as NodeJS.ErrnoException).code !== 'ENOENT') { log(`  !! preferences: ${rel} could not be read (${reasonOf(err)}) - its locked git entries are not checked; fix it, then re-run /alfred-code:update`); return 'failed'; }
    }
    let seed;
    try { seed = fs.readFileSync(GIT_SEED, 'utf8').replace(/__TODAY__/g, new Date().toISOString().slice(0, 10)); }
    catch (err) { log(`  !! preferences: the git seed could not be read (${reasonOf(err)}) - ${rel} is not ${text === null ? 'seeded' : 'checked'}; re-run /alfred-code:update`); return 'failed'; }
    // A blank doc is no doc: appending to it would leave the entries with no title and no Updated: (audit PF-20).
    if (text === null || !text.trim())
    {
        try { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, seed); }
        catch (err) { log(`  !! preferences: ${rel} could not be written (${reasonOf(err)}) - the house git lines are in no doc; re-run /alfred-code:update`); return 'failed'; }
        log(`  preferences: ${rel} seeded with the house git lines - consent, checkpoint, safety, attribution and checks, each locked`);
        return 'seeded';
    }
    const carried = carryShippedEntries(text, seed, rel, log);
    const fixed = restoreLocked(carried.text, seed, rel, log);
    // the parser's locks: a mark quoted in a fence or mid-line is no lock
    const parse = captureParser();
    const have = new Set(parse ? parse(fixed.text).map((sec) => sec.locked) : [...fixed.text.matchAll(LOCKED)].map((m) => m[1]));
    let missing = seedEntries(seed).filter((e) => e.locked && !have.has(e.locked));
    const changed: [string, unknown[]][] = [['retired', carried.retired], ['removed', carried.removed], ['locked', carried.locked], ['unlocked', carried.unlocked], ['updated', fixed.updated], ['restored', fixed.restored]];
    // a merged entry would land inside an open fence, unread, and every later update would add it again
    const doc = fixed.text.split('\n');
    const open = fences(doc).open;
    const blocked = open >= 0 && missing.length > 0;
    if (blocked)
    {
        log(`  !! preferences: ${rel} ends inside the code fence opened at line ${open + 1} - the locked entries it lacks (${missing.map((e) => e.locked).join(', ')}) are not added; close the fence, then re-run /alfred-code:update`);
        missing = [];
    }
    if (!missing.length && carried.text === text && changed.every(([, list]) => !list.length)) return blocked ? 'failed' : 'present';
    const used = [...fixed.text.matchAll(/^## G(\d+)\b/gm), ...((doc[headLine(doc, /^Retired:/)] || '').matchAll(/\bG(\d+)\b/g))].map((m) => Number(m[1]));
    let n = used.length ? Math.max(...used) : 0;
    const added = missing.map((e) => { n += 1; return e.text.replace(/^## G\d+ /, `## G${n} `).replace(/<!--\s*id:\s*g\d+\s*-->/, `<!-- id: g${n} -->`); });
    const next = added.length ? `${fixed.text.replace(/\s+$/, '')}\n\n${added.join('\n\n')}\n` : fixed.text;
    const keys = (list: unknown[]): string => list.join(', ');
    try { fs.writeFileSync(file, next); }
    catch (err) { log(`  !! preferences: ${rel} differs from this release's git lines and could not be written (${reasonOf(err)}) - re-run /alfred-code:update`); return 'failed'; }
    const names = keys(missing.map((e) => e.locked));
    if (added.length) log(`  preferences: ${rel} - added the locked entries it lacked: ${names}`);
    return [...changed, (['merged', missing.map((e) => e.locked)] as [string, unknown[]])].filter(([, list]) => list.length).map(([verb, list]) => `${verb} ${keys(list)}`).join('; ');
}
