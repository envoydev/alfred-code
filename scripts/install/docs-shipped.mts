// The docs layer, the shipped seeds: the captured-preferences parser, the locked entries a seed carries over, the git preferences seed, the overlays and the old domain folders.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import type { Log, Keys, SeedEntry, Section, SectionParser, Span } from './docs-types.mts';
import { removeKeepingHistory, OS_LITTER } from './docs-plans.mts';

// Call-time requires, as in docs.mts (an import cycle).
const require = createRequire(import.meta.url);

const GIT_SEED = path.join(import.meta.dirname, '..', '..', 'stack', 'skills', 'capture-preferences', 'references', 'git-seed.md');
export const GIT_DOC = 'GIT-PREFERENCES.md';

const LOCKED = /<!--\s*locked:\s*([a-z][a-z-]*)\s*-->/g;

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
// The doc's entries as line spans, a `##` heading to the next one; a fenced block is the entry's text.
function entrySpans(lines: string[]): Span[]
{
    const out: Span[] = [];
    let fence: string | null | undefined = null;
    lines.forEach((line, i) =>
    {
        const fm = /^\s*(`{3,}|~{3,})/.exec(line);
        if (fence) { if (fm && (fm[1] as string)[0] === fence) fence = null; return; }
        if (fm) { fence = (fm[1] as string)[0]; return; }
        if (!/^## /.test(line)) return;
        if (out.length) (out[out.length - 1] as Span).end = i;
        out.push({ start: i, end: lines.length });
    });
    return out;
}

// Every seed a release shipped, verbatim, so an entry still as a release seeded it is told from the user's own text.
const SHIPPED_GIT_SEEDS = ['git-seed-2.9.0.md', 'git-seed-3.19.6.md', 'git-seed-3.28.0.md'].map((name) => path.join(import.meta.dirname, name));
const fieldsOf = (sec: Section): string => LOCKED_FIELDS.map((f) => foldText(sec.fields[f])).join('\n');
function shippedSections(parse: SectionParser): Section[]
{
    const out = [];
    for (const file of SHIPPED_GIT_SEEDS)
    {
        try { out.push(...parse(fs.readFileSync(file, 'utf8'))); }
        catch { /* a snapshot without it carries nothing */ }
    }
    return out;
}

// The seed keeps only the crucial git lines (the user's ruling of 2026-10-21): consent, the checkpoint, never losing work,
// no AI attribution and never bypassing a check - every one locked. An entry an earlier seed wrote and this one dropped
// goes while it is still word for word as shipped, its id joining Retired:; one this seed now locks takes the lock in
// place; a lock on a key the seed no longer has is dropped and the entry, changed by the user, stays as theirs. A locked
// entry whose text the seed rewrote is restoreLocked's.
function carryShippedEntries(text: string, seed: string, rel: string, log: Log): { text: string, retired: string[], locked: (string | null | undefined)[], unlocked: (string | undefined)[] }
{
    const out: { text: string, retired: string[], locked: (string | null | undefined)[], unlocked: (string | undefined)[] } = { text, retired: [], locked: [], unlocked: [] };
    const parse = captureParser();
    if (!parse) return out;
    const now = parse(seed);
    const nowLocked = new Map(now.filter((sec) => sec.locked).map((sec) => [sec.locked, sec]));
    const nowFields = new Set(now.map(fieldsOf));
    const dropped = new Set(shippedSections(parse).map(fieldsOf).filter((f) => !nowFields.has(f)));
    const lines = text.replace(/\r\n/g, '\n').split('\n');
    const have = new Set(parse(text).map((sec) => sec.locked).filter(Boolean));
    for (const span of entrySpans(lines).reverse())
    {
        const [sec] = parse(lines.slice(span.start, span.end).join('\n'));
        if (!sec || (sec.locked && nowLocked.has(sec.locked))) continue;
        const name = sec.id || sec.heading;
        const lockAt = lines.slice(span.start, span.end).findIndex((l) => LOCKED_LINE.test(l));
        const adopt = !sec.locked && [...nowLocked].find(([key, s]) => !have.has(key) && fieldsOf(s) === fieldsOf(sec));
        if (adopt)
        {
            const idAt = lines.slice(span.start, span.end).findIndex((l) => /^\s*<!--\s*id:/.test(l));
            lines.splice(span.start + (idAt < 0 ? 0 : idAt) + 1, 0, `<!-- locked: ${adopt[0]} -->`);
            have.add(adopt[0]);
            out.locked.unshift(adopt[0]);
            log(`  preferences: ${rel} - ${name} is the house '${adopt[0]}' line, now locked`);
        }
        else if (dropped.has(fieldsOf(sec)))
        {
            lines.splice(span.start, span.end - span.start);
            if (sec.id) out.retired.unshift(sec.id);
            log(`  preferences: ${rel} - removed ${name}, a git line the seed no longer carries (unchanged since it was seeded)`);
        }
        else if (sec.locked)
        {
            lines.splice(span.start + lockAt, 1);
            out.unlocked.unshift(name);
            log(`  !! preferences: ${rel} ${name} was locked as '${sec.locked}', a key the seed no longer has - its lock is dropped and the entry, changed since it was seeded, stays yours`);
        }
    }
    if (!out.retired.length && !out.locked.length && !out.unlocked.length) return out;
    if (out.retired.length)
    {
        const at = lines.findIndex((l) => /^Retired:/.test(l));
        const prior = at < 0 ? [] : (lines[at] as string).replace(/^Retired:\s*/, '').split(/\s*,\s*/).filter(Boolean);
        const ids = [...new Set([...prior, ...out.retired])].sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)));
        const line = `Retired: ${ids.join(', ')}`;
        if (at >= 0) lines[at] = line;
        else
        {
            // under Updated:, else under the title, else above the first entry - the head the capture reads it from; a doc
            // with no Updated: line had it written above its title (review 2026-10-23)
            const updated = lines.findIndex((l) => /^Updated:/.test(l));
            const title = lines.findIndex((l) => /^#\s+\S/.test(l));
            const first = entrySpans(lines)[0];
            if (updated >= 0) lines.splice(updated + 1, 0, line);
            else if (title >= 0 && (!first || title < first.start)) lines.splice(title + 1, 0, '', line);
            else if (first) lines.splice(first.start, 0, line, '');
            else lines.unshift(line);
        }
    }
    out.text = `${lines.join('\n').replace(/\s+$/, '')}\n`;
    return out;
}
const LOCKED_LINE = /^\s*<!--\s*locked:\s*[a-z][a-z-]*\s*-->\s*$/;

// A locked entry is the seed's word for word (audit 2026-10-21 Q-4, ruling 'Restore it on update'): one whose fields moved
// gets the seed's lines back under its own heading and id, and the text it held is named - or, when it held an earlier
// seed's text for that key, it is updated to this one's. An unlocked entry under a locked one's title (the lock dropped,
// edge 110) is named, never removed - the user's text. Returns the restored and the updated keys.
function restoreLocked(text: string, seed: string, rel: string, log: Log): { text: string, restored: string[], updated: string[] }
{
    const parse = captureParser();
    if (!parse) return { text, restored: [], updated: [] };
    const seedByKey = new Map(parse(seed).filter((sec) => sec.locked).map((sec) => [sec.locked, sec]));
    const seedText = new Map(seedEntries(seed).filter((e) => e.locked).map((e) => [e.locked, e.text]));
    const shipped = new Set(shippedSections(parse).filter((sec) => sec.locked).map((sec) => `${sec.locked}\n${fieldsOf(sec)}`));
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
            if (twin) log(`  !! preferences: ${rel} ${sec.id || sec.heading} repeats the locked '${twin[0]}' entry's title without its lock - remove it; a locked entry is never edited (preferences.js lint names it)`);
            continue;
        }
        const want = seedByKey.get(sec.locked);
        if (!want) continue;
        const moved = LOCKED_FIELDS.filter((f) => foldText(sec.fields[f]) !== foldText(want.fields[f]));
        if (!moved.length) continue;
        let last = block.length;
        while (last > 1 && !(block[last - 1] as string).trim()) last--;
        const idLine = block.find((l) => /^\s*<!--\s*id:/.test(l)) || `<!-- id: ${String(sec.id || '').toLowerCase()} -->`;
        // seedText holds the key only where seedEntries and the capture's parser agree on it; where they do not, the read throws as it always did
        const seeded = seedText.get(sec.locked);
        if (seeded === undefined) throw new TypeError("Cannot read properties of undefined (reading 'split')");
        const body = seeded.split('\n').slice(1).filter((l) => !/^\s*<!--\s*id:/.test(l));
        lines.splice(span.start, last, (block[0] as string), idLine, ...body);
        if (shipped.has(`${sec.locked}\n${fieldsOf(sec)}`))
        {
            log(`  preferences: ${rel} - updated the locked '${sec.locked}' entry (${sec.id || sec.heading}) to this release's text`);
            updated.unshift(sec.locked);
            continue;
        }
        const was = moved.map((f) => `${f}: ${sec.fields[f] === undefined ? '(none)' : sec.fields[f]}`).join('; ');
        log(`  preferences: ${rel} - restored the locked '${sec.locked}' entry (${sec.id || sec.heading}) from the seed; it read: ${was.length > 300 ? `${was.slice(0, 299)}...` : was}`);
        restored.unshift(sec.locked);
    }
    return { text: lines.join('\n'), restored, updated };
}

// 'seeded', 'present', 'failed', or what changed, `; `-joined: 'retired <ids>', 'locked <keys>', 'unlocked <ids>',
// 'updated <keys>', 'restored <keys>', 'merged <keys>'. An id is never reused: a merged entry takes the number past every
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
    const have = new Set([...fixed.text.matchAll(LOCKED)].map((m) => m[1]));
    const missing = seedEntries(seed).filter((e) => e.locked && !have.has(e.locked));
    const changed: [string, unknown[]][] = [['retired', carried.retired], ['locked', carried.locked], ['unlocked', carried.unlocked], ['updated', fixed.updated], ['restored', fixed.restored]];
    if (!missing.length && changed.every(([, list]) => !list.length)) return 'present';
    const used = [...fixed.text.matchAll(/^## G(\d+)\b/gm), ...(((/^Retired:\s*(.*)$/m.exec(fixed.text) || [])[1] || '').matchAll(/\bG(\d+)\b/g))].map((m) => Number(m[1]));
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
