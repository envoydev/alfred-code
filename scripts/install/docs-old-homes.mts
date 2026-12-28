// The docs layer, what a move takes out of an old home: a doc, a folder, the branch versions, and the emptied domain folder.
import fs from 'node:fs';
import path from 'node:path';
import type { Log, Keys } from './docs-types.mts';
import { ARCH_SUBS, WATCH_FILE } from './docs-constants.mts';
import { asLf, isBareObject } from './docs-text.mts';
import { moveKeepingHistory, removeIfOnly, removeKeepingHistory } from './docs-disk.mts';
import { OS_LITTER } from '../../stack/hooks/docs-session-constants.mts';

const textOf = (file: string): string => asLf(fs.readFileSync(file, 'utf8')).trim();

// ABSENT-ONLY: never overwrites a file at the new path, never touches a missing old one. A plain
// move, so the content is unchanged.
export function migrateDocsFile(oldPath: string, newPath: string, label: string, { log = () => {} }: { log?: Log | undefined } = {}): boolean
{
    if (!fs.existsSync(oldPath) || !fs.statSync(oldPath).isFile()) return false;
    if (fs.existsSync(newPath))
    {
        // An old copy holding exactly the new file's text is a leftover, never the user's second version (audit
        // 2026-10-21 PF-21: CODE-PREFERENCES.md beside its PERSONAL-CODE- successor kept lint failing every run).
        const same = (() => { try { return fs.statSync(newPath).isFile() && textOf(oldPath) === textOf(newPath); } catch { return false; } })();
        if (same)
        {
            try { fs.rmSync(oldPath); log(`  docs migration (${label}): ${path.basename(oldPath)} removed - an exact copy of ${newPath}`); return false; }
            catch { /* named below, like any other pair */ }
        }
        log(`  docs migration (${label}): ${newPath} already exists - ${oldPath} left in place, nothing overwritten`);
        return false;
    }
    fs.mkdirSync(path.dirname(newPath), { recursive: true });
    fs.renameSync(oldPath, newPath);
    log(`  docs migration (${label}): ${path.basename(oldPath)} -> ${newPath}`);
    return true;
}

// One folder under the docs root renamed: absent at the new name, the whole folder moves; present there, each entry
// the new folder lacks moves and a clash stays at the old name, named - never overwritten. 'none' | 'moved' | 'merged'.
export function moveDocsFolder(base: string, oldName: string, newName: string, label: string, log: Log): 'none' | 'moved' | 'merged'
{
    const from = path.join(base, ...oldName.split('/'));
    const to = path.join(base, ...newName.split('/'));
    try { if (!fs.statSync(from).isDirectory()) return 'none'; }
    catch { return 'none'; }
    if (!fs.existsSync(to))
    {
        fs.mkdirSync(path.dirname(to), { recursive: true });
        moveKeepingHistory(base, from, to);
        log(`  docs migration (${label}): ${oldName}/ -> ${newName}/`);
        return 'moved';
    }
    const kept = [];
    for (const name of fs.readdirSync(from))
    {
        if (fs.existsSync(path.join(to, name))) kept.push(name);
        else moveKeepingHistory(base, path.join(from, name), path.join(to, name));
    }
    if (kept.length)
        log(`  !! docs migration (${label}): ${newName}/ already holds ${kept.join(', ')} - the ${oldName}/ copies are left in place, `
            + 'nothing overwritten; compare and remove them by hand');
    else
    {
        fs.rmdirSync(from);
        log(`  docs migration (${label}): ${oldName}/ merged into ${newName}/`);
    }
    return 'merged';
}

// A branch's versions of a section sit at `.branches/<branch>/<domain>/<file key>/<id>.md`, with its base and conflict
// marker under `.base/` and `.conflict/` the same way (docs-versioning.mts overlayParts): the folder pair moves whole, never over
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
                    removeIfOnly(path.dirname(from), OS_LITTER);
                    moved.push(`${shown}/${domain}/${key}`);
                    log(`  docs migration (${label}): ${shown}/${folder}/${old}/ -> ${shown}/${domain}/${key}/`);
                }
    return moved;
}

// An old domain folder goes once its doc moved: a `{}` watch.json is the stack's own switch-on (no capture writes an
// entry into the sibling domain), and an empty `references/` folder holds nothing. Anything else keeps it, and is named
// - a folder left silently looked like a live domain (the 2026-10-16 matrix: a 0-byte watch.json). Not named: a doc
// still there (`docs`) and what a later step of the run takes (`others`).
export function removeOldDomain(folder: string, log: Log, { label, docs = new Set(), others = new Set() }: { label: string, docs?: Set<string>, others?: Set<string> }): boolean
{
    // a folder absent before this call is no move of this run's: nothing to say
    if (!fs.existsSync(folder)) return false;
    const watch = path.join(folder, WATCH_FILE);
    try { if (isBareObject(fs.readFileSync(watch, 'utf8'))) removeKeepingHistory(watch); } catch { /* none, or not the stack's */ }
    for (const sub of ARCH_SUBS) { try { fs.rmdirSync(path.join(folder, sub)); } catch { /* none, or not empty */ } }
    // `git rm` of a tracked watch.json takes the folder it emptied with it (351-m3)
    if (!fs.existsSync(folder)) { if (label) log(`  docs migration (${label}): ${path.basename(folder)}/ removed - nothing is left in it`); return true; }
    if (removeIfOnly(folder, OS_LITTER)) { if (label) log(`  docs migration (${label}): ${path.basename(folder)}/ removed - nothing is left in it`); return true; }
    let left;
    try { left = fs.readdirSync(folder).filter((n) => !OS_LITTER.has(n)).sort(); }
    catch { return false; }
    if (left.some((n) => docs.has(n))) return false;
    const theirs = left.filter((n) => !others.has(n));
    if (theirs.length) log(`  !! docs migration (${label}): ${path.basename(folder)}/ kept - it still holds ${theirs.join(', ')}, which the move does not take; compare with ${label}/ and remove it by hand`);
    return false;
}
