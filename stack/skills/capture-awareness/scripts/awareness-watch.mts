// awareness-watch.mts - the awareness domain's watch.json: the entry that keeps the docs engine off the script's own doc.
import fs from 'node:fs';
import path from 'node:path';
import type { Say, WatchMap } from './awareness-types.mts';
import { AGENTS_DOC } from './awareness-constants.mts';
import { readText, slash } from './awareness-io.mts';

// The JSON in the style of the text it replaces: its BOM, line ending, indent and final newline - an update merges the
// map's entries into the file and keeps them, so this write must not undo that (two spaces where it shows no indent).
function inStyleOf(raw: string | null, value: WatchMap): string
{
    const text = raw || '';
    const eol = text.includes('\r\n') ? '\r\n' : '\n';
    const indent = (/^[ \t]+(?=\S)/.exec(text.replace(/^\uFEFF/, '').split(/\r?\n/).find((l) => /^[ \t]+\S/.test(l)) || '') || ['  '])[0];
    return `${text.startsWith('\uFEFF') ? '\uFEFF' : ''}${JSON.stringify(value, null, indent).split('\n').join(eol)}${raw === null || /\r?\n$/.test(text) ? eol : ''}`;
}

// The awareness domain's watch.json carries `notOwned` for the script's own doc, so the docs engine never sections,
// lints or writes it. Read-modify-write here, never by the model: the run book's write of the same file may drop it,
// and the rule step puts it back. A malformed file is the user's to fix - said, never overwritten.
export function ensureNotOwned(dir: string, say: Say = () => {}): boolean
{
    const file = path.join(dir, 'watch.json');
    const raw = readText(file);
    let map: WatchMap = {};
    if (raw !== null)
    {
        try { map = JSON.parse(raw.replace(/^\uFEFF/, '')); }
        catch (err) { say('WATCH', `${slash(file)} is not valid JSON (${(err as Error).message}) - left as it is; the docs engine sections ${AGENTS_DOC} until it is fixed`); return false; }
        if (!map || typeof map !== 'object' || Array.isArray(map)) { say('WATCH', `${slash(file)} is not a JSON object - left as it is`); return false; }
    }
    const owned = Array.isArray(map.notOwned) ? map.notOwned : [];
    if (owned.includes(AGENTS_DOC)) return false;
    try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(file, inStyleOf(raw, { ...map, notOwned: [...owned, AGENTS_DOC] })); }
    catch (err) { say('WATCH', `${slash(file)} could not be written (${(err as NodeJS.ErrnoException).code || (err as Error).message})`); return false; }
    say('WATCH', `${raw === null ? 'created' : 'updated'} the awareness domain's watch.json - notOwned: ${AGENTS_DOC}`);
    return true;
}
