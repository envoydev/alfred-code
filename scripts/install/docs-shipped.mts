// The docs layer, the shipped seeds: the captured-preferences parser, the locked entries a seed carries over, the git preferences seed, the overlays and the old domain folders.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import type { Log, Keys, SeedEntry, Section, SectionParser, Span } from './docs-types.mts';
import { removeKeepingHistory, OS_LITTER } from './docs-plans.mts';

type Unit = { at: number, text: string, fenced: boolean, gap: boolean };
type Wraps = { fields: Section['fields'], released: Set<number>, whole: Section['fields'], edited: Set<number> };
type Shipped = { text: string, sec: Section };
type Carried = { text: string, retired: string[], removed: string[], locked: (string | null | undefined)[], unlocked: (string | undefined)[] };

// Call-time requires, as in docs.mts (an import cycle).
const require = createRequire(import.meta.url);

const GIT_SEED = path.join(import.meta.dirname, '..', '..', 'stack', 'skills', 'capture-preferences', 'references', 'git-seed.md');
export const GIT_DOC = 'GIT-PREFERENCES.md';

const LOCKED = /<!--\s*locked:\s*([a-z][a-z-]*)\s*-->/g;
// A whole line as the capture's parser reads it.
const LOCKED_LINE = /^\s*<!--\s*locked:\s*[a-z][a-z-]*\s*-->\s*$/;
const ID_LINE = /^\s*<!--\s*id:\s*[^\s]+\s*-->\s*$/;
const FIELD_LINE = /^- (Rule|Scope|Why|Except|Check):\s*(.*?)\s*$/;
// Where a field's wrapped lines end, a blank line, a fence or the next field line aside.
const WRAP_END = /^\s*(#{1,6}(\s|$)|<!--)/;

// The seed's entries, each with its locked key: the text from its `##` heading up to the next one.
function seedEntries(seed: string): SeedEntry[]
{
    return seed.split(/\n(?=## )/).filter((part) => part.startsWith('## ')).map((part) => {
        const m = /<!--\s*locked:\s*([a-z][a-z-]*)\s*-->/.exec(part);
        return { text: part.replace(/\s+$/, ''), locked: m ? m[1] : null };
    });
}

// The capture's own parser, so the update and `preferences.js lint` judge a locked entry one way; null when the skill is
// not in the snapshot (the restore and the copy check then wait for a snapshot that has it).
export const CAPTURE = path.join(import.meta.dirname, '..', '..', 'stack', 'skills', 'capture-preferences', 'scripts', 'preferences-command.mts');
const LOCKED_FIELDS = ['Rule', 'Scope', 'Why', 'Except', 'Check'];
const foldText = (t: unknown): string => String(t || '').replace(/\s+/g, ' ').trim();
function captureParser(): SectionParser | null
{
    try { return (require(CAPTURE) as typeof import('../../stack/skills/capture-preferences/scripts/preferences-command.mts')).parseSections; } catch { return null; }
}
// The capture parser's own fence rule: per line, the index of the line that opened its fence (-1: outside one), and the
// opener of a fence still open at the end (-1: none).
function fences(lines: string[]): { at: number[], open: number }
{
    let mark = '';
    let open = -1;
    const at = lines.map((line, i) =>
    {
        const own = /^\s*(`{3,}|~{3,})/.exec(line)?.[1]?.[0] ?? '';
        const inside = mark ? open : own ? i : -1;
        if (mark) { if (own === mark) { mark = ''; open = -1; } }
        else if (own) { mark = own; open = i; }
        return inside;
    });
    return { at, open };
}
// The doc's entries as line spans, a `##` heading to the next one; a fenced block is the entry's text.
function entrySpans(lines: string[]): Span[]
{
    const out: Span[] = [];
    const { at } = fences(lines);
    lines.forEach((line, i) =>
    {
        if (at[i] !== -1 || !/^## ./.test(line)) return;
        if (out.length) (out[out.length - 1] as Span).end = i;
        out.push({ start: i, end: lines.length });
    });
    return out;
}
// The first line outside every fence that `re` takes; -1 when there is none.
const unfenced = (lines: string[], re: RegExp): number =>
{
    const { at } = fences(lines);
    return lines.findIndex((line, i) => at[i] === -1 && re.test(line));
};

// The lines under an entry's heading, a fenced block one unit, each with whether a blank line stood before it.
function unitsOf(block: string[]): Unit[]
{
    const out: Unit[] = [];
    const { at } = fences(block);
    let gap = false;
    for (let i = 1; i < block.length; i++)
    {
        const line = block[i] as string;
        const fenced = at[i] !== -1;
        if (fenced && at[i] === at[i - 1]) { (out[out.length - 1] as Unit).text += `\n${line}`; continue; }
        if (!fenced && !line.trim()) { gap = true; continue; }
        out.push({ at: i, text: line, fenced, gap });
        gap = false;
    }
    return out;
}
const knownUnits = (entries: string[]): Set<string> => new Set(entries.flatMap((text) => unitsOf(text.split('\n')).map((u) => u.text.trim())));

// The user's own lines of an entry: all but its heading, the id, lock and field lines the capture's parser reads (the
// first of each) and the lines a release wrote there (`known`). A further line of a field the entry's text (`seeded`)
// lacks is indented, or it would be the one read after a restore. An empty field the text lacks holds nothing to log, so
// it is the user's line. `wrapped` are the lines that belong to a field line (`wraps`).
function ownLines(block: string[], known: Set<string>, seeded: Section['fields'], wrapped: Set<number>): string[]
{
    const read = new Set<string>();
    const out: string[] = [];
    let gap = false;
    for (const unit of unitsOf(block))
    {
        gap ||= unit.gap;
        if (wrapped.has(unit.at)) continue;
        const field = unit.fenced ? null : FIELD_LINE.exec(unit.text);
        const name = field?.[1];
        const kind = unit.fenced ? undefined : ID_LINE.test(unit.text) ? 'id' : LOCKED_LINE.test(unit.text) ? 'locked' : name;
        if (kind && !read.has(kind))
        {
            read.add(kind);
            if (!name || name in seeded || foldText(field?.[2])) continue;
        }
        if (known.has(unit.text.trim())) continue;
        if (out.length && gap) out.push('');
        out.push(...`${name && !(name in seeded) ? '  ' : ''}${unit.text}`.split('\n'));
        gap = false;
    }
    return out;
}

// The lines right under each field line, which the parser does not read. Where the field with its first k of them is that
// field of a released entry (`refs`), those are `released` text: `fields` holds it joined. Where no k is, the field was
// edited, and the lines are all part of it, as Markdown reads a line right under a list item (`edited`, `whole` joined).
function wraps(block: string[], sec: Section, refs: Section[]): Wraps
{
    const out: Wraps = { fields: { ...sec.fields }, released: new Set(), whole: {}, edited: new Set() };
    const { at } = fences(block);
    const read = new Set<string>();
    const ends = (i: number): boolean => at[i] !== -1 || !(block[i] as string).trim() || WRAP_END.test(block[i] as string) || FIELD_LINE.test(block[i] as string);
    block.forEach((line, i) =>
    {
        const name = at[i] === -1 ? FIELD_LINE.exec(line)?.[1] : undefined;
        if (!name || read.has(name)) return;
        read.add(name);
        let end = i + 1;
        while (end < block.length && !ends(end)) end++;
        const run = block.slice(i + 1, end);
        const known = refs.map((r) => r.fields[name]).filter((v) => v !== undefined).map(foldText);
        const longest = Math.max(0, ...known.map((t) => t.length));
        let joined = foldText(sec.fields[name]);
        let k = known.includes(joined) ? 0 : -1;
        // past the longest released text no further line can match
        for (let n = 0; n < run.length && joined.length <= longest; n++)
        {
            joined = `${joined} ${foldText(run[n])}`.trim();
            if (!known.includes(joined)) continue;
            k = n + 1;
            out.fields[name] = joined;
        }
        for (let n = 1; n <= k; n++) out.released.add(i + n);
        // an empty field no release has is not read, so nothing would log its lines
        if (k >= 0 || !(foldText(sec.fields[name]) || known.length)) return;
        out.whole[name] = foldText([sec.fields[name], ...run].join(' '));
        for (let n = 1; n <= run.length; n++) out.edited.add(i + n);
    });
    out.whole = { ...out.fields, ...out.whole };
    return out;
}

// Every seed a release shipped, verbatim, so an entry still as a release seeded it is told from the user's own text.
const SHIPPED_GIT_SEEDS = ['git-seed-2.9.0.md', 'git-seed-3.19.6.md', 'git-seed-3.28.0.md'].map((name) => path.join(import.meta.dirname, name));
const fieldsOf = (sec: Section): string => LOCKED_FIELDS.map((f) => foldText(sec.fields[f])).join('\n');
// Each shipped entry: its text and what the parser reads of it.
function shippedEntries(parse: SectionParser): Shipped[]
{
    const out: Shipped[] = [];
    for (const file of SHIPPED_GIT_SEEDS)
    {
        try
        {
            for (const { text } of seedEntries(fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n')))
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
function carryShippedEntries(text: string, seed: string, rel: string, log: Log): Carried
{
    const out: Carried = { text, retired: [], removed: [], locked: [], unlocked: [] };
    const parse = captureParser();
    if (!parse) return out;
    const now = parse(seed);
    const nowLocked = new Map(now.filter((sec) => sec.locked).map((sec) => [sec.locked, sec]));
    const nowFields = new Set(now.map(fieldsOf));
    const shipped = shippedEntries(parse);
    const dropped = new Set(shipped.map((e) => fieldsOf(e.sec)).filter((f) => !nowFields.has(f)));
    const nowText = new Map(seedEntries(seed).map((e) => [e.locked, e.text]));
    const titles = new Set([...nowLocked.values()].map((sec) => foldText(sec.title).toLowerCase()));
    const lines = text.replace(/\r\n/g, '\n').split('\n');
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
// A line of the doc's head, above its first entry and outside a fence; -1 when there is none.
const headLine = (lines: string[], re: RegExp): number => unfenced(lines.slice(0, entrySpans(lines)[0]?.start ?? lines.length), re);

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
    const lines = text.replace(/\r\n/g, '\n').split('\n');
    const restored = [];
    const updated = [];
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
        // seedText holds the key only where seedEntries and the capture's parser agree on it; where they do not, the read throws as it always did
        const seeded = seedText.get(sec.locked);
        if (seeded === undefined) throw new TypeError("Cannot read properties of undefined (reading 'split')");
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
    const rel = path.relative(projectRoot, file).split(path.sep).join('/');
    let text = null;
    try { text = fs.readFileSync(file, 'utf8'); }
    catch (err)
    {
        if ((err as NodeJS.ErrnoException).code !== 'ENOENT') { log(`  !! preferences: ${rel} could not be read (${(err as NodeJS.ErrnoException).code || (err as Error).message}) - its locked git entries are not checked; fix it, then re-run /alfred-code:update`); return 'failed'; }
    }
    let seed;
    try { seed = fs.readFileSync(GIT_SEED, 'utf8').replace(/__TODAY__/g, new Date().toISOString().slice(0, 10)); }
    catch (err) { log(`  !! preferences: the git seed could not be read (${(err as NodeJS.ErrnoException).code || (err as Error).message}) - ${rel} is not ${text === null ? 'seeded' : 'checked'}; re-run /alfred-code:update`); return 'failed'; }
    // A blank doc is no doc: appending to it would leave the entries with no title and no Updated: (audit PF-20).
    if (text === null || !text.trim())
    {
        try { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, seed); }
        catch (err) { log(`  !! preferences: ${rel} could not be written (${(err as NodeJS.ErrnoException).code || (err as Error).message}) - the house git lines are in no doc; re-run /alfred-code:update`); return 'failed'; }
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
    catch (err) { log(`  !! preferences: ${rel} differs from this release's git lines and could not be written (${(err as NodeJS.ErrnoException).code || (err as Error).message}) - re-run /alfred-code:update`); return 'failed'; }
    const names = keys(missing.map((e) => e.locked));
    if (added.length) log(`  preferences: ${rel} - added the locked entries it lacked: ${names}`);
    return [...changed, (['merged', missing.map((e) => e.locked)] as [string, unknown[]])].filter(([, list]) => list.length).map(([verb, list]) => `${verb} ${keys(list)}`).join('; ');
}

// A branch's versions of a section sit at `.branches/<branch>/<domain>/<file key>/<id>.md`, with its base and conflict
// marker under `.base/` and `.conflict/` the same way (docs-write.mts overlayParts): the folder pair moves whole, never over
// one already there.
export function moveOverlays(base: string, keys: Keys, domain: string, label: string, log: Log): string[]
{
    const moved: string[] = [];
    const branches = path.join(base, '.branches');
    let names;
    try { names = fs.readdirSync(branches, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name); }
    catch { return moved; }
    for (const name of names)
        for (const lane of ['', '.base', '.conflict'])
            for (const [key, homes] of keys)
                for (const [folder, old] of homes)
                {
                    const from = path.join(branches, name, lane, folder, old);
                    const to = path.join(branches, name, lane, domain, key);
                    try { if (!fs.statSync(from).isDirectory()) continue; }
                    catch { continue; }
                    const shown = ['.branches', name, lane].filter(Boolean).join('/');
                    if (fs.existsSync(to))
                    {
                        log(`  !! docs migration (${label}): ${shown}/${domain}/${key}/ already exists - ${shown}/${folder}/${old}/ is left in place; compare and remove it by hand`);
                        continue;
                    }
                    fs.mkdirSync(path.dirname(to), { recursive: true });
                    fs.renameSync(from, to);
                    removeIfEmpty(path.dirname(from), () => {}, '');
                    moved.push(`${shown}/${domain}/${key}`);
                    log(`  docs migration (${label}): ${shown}/${folder}/${old}/ -> ${shown}/${domain}/${key}/`);
                }
    return moved;
}

// A folder holding nothing but OS litter goes; anything else in it keeps it.
function removeIfEmpty(dir: string, log: Log, label: string): boolean
{
    let left;
    try { left = fs.readdirSync(dir); }
    catch { return false; }
    if (!left.every((n) => OS_LITTER.has(n))) return false;
    try
    {
        for (const n of left) fs.rmSync(path.join(dir, n), { force: true });
        fs.rmdirSync(dir);
    }
    catch { return false; }
    if (label) log(`  docs migration (${label}): ${path.basename(dir)}/ removed - nothing is left in it`);
    return true;
}

export function removeOldDomain(folder: string, log: Log, { label, docs = new Set(), others = new Set() }: { label: string, docs?: Set<string>, others?: Set<string> }): boolean
{
    // a folder absent before this call is no move of this run's: nothing to say
    if (!fs.existsSync(folder)) return false;
    const watch = path.join(folder, 'watch.json');
    try { if (/^\s*\{\s*\}\s*$/.test(fs.readFileSync(watch, 'utf8'))) removeKeepingHistory(watch); } catch { /* none, or not the stack's */ }
    for (const sub of ['references', 'history']) { try { fs.rmdirSync(path.join(folder, sub)); } catch { /* none, or not empty */ } }
    // `git rm` of a tracked watch.json takes the folder it emptied with it (351-m3)
    if (!fs.existsSync(folder)) { if (label) log(`  docs migration (${label}): ${path.basename(folder)}/ removed - nothing is left in it`); return true; }
    if (removeIfEmpty(folder, log, label)) return true;
    let left;
    try { left = fs.readdirSync(folder).filter((n) => !OS_LITTER.has(n)).sort(); }
    catch { return false; }
    if (left.some((n) => docs.has(n))) return false;
    const theirs = left.filter((n) => !others.has(n));
    if (theirs.length) log(`  !! docs migration (${label}): ${path.basename(folder)}/ kept - it still holds ${theirs.join(', ')}, which the move does not take; compare with ${label}/ and remove it by hand`);
    return false;
}
