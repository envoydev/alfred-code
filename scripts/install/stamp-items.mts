// Item name checks, the shipped hook names and the always-on rules an install carries.
import fs from 'node:fs';
import path from 'node:path';
import { readJson } from './json-file.mts';
import { ITEM_NAME } from './stamp-constants.mts';

// N1 (R58 fix round 2, security): a stamp is a project file a clone can fill with ANY text, so a
// name it records - a skill, a seat or a rule - is validated before it ever reaches a path join, a
// copy, a printed 'rm -rf' or a selection line: library-check-command.mts's rows,
// library-stamp.js's session echo, derive-state/effects.mts's stampCarried. One path segment, the shape the
// installer itself gives an item name (lowercase letters, digits, dot, underscore, hyphen, starting
// with a letter or digit); never empty, never '.' or '..', no '/' or '\'. The regex alone already
// excludes a traversal segment, but the containment check is what actually gates behaviour - a name
// that passes the shape check is checked AGAIN after joining, so a resolved path landing anywhere
// but directly inside the dir it was joined into is rejected too. With no dir (a name that becomes
// a selection line, not a path) the shape check is the whole test.
export function validItemName(name: unknown, dir?: string)
{
    if (typeof name !== 'string' || name === '.' || name === '..' || !ITEM_NAME.test(name)) return false;
    if (dir === undefined) return true;
    const base = path.resolve(dir);
    return path.dirname(path.resolve(base, name)) === base;
}

// One entry per hook FILE, in first-seen order, `.js` dropped - the spelling the stamp has always
// used and the one `--installed-only` matches against.
export function shippedHooks(hooksCatalog: Array<string | { file?: unknown }> | null | undefined): string[]
{
    const seen: string[] = [];
    for (const row of hooksCatalog || [])
    {
        const name = (String(typeof row === 'string' ? row : row.file ?? row).split('::')[0] ?? '').replace(/\.js$/, '');
        if (name && !seen.includes(name)) seen.push(name);
    }
    return seen;
}

export function installedAlways({ recommendations, rulesDir }: { recommendations: string, rulesDir?: string | string[] | undefined })
{
    const always = (readJson(recommendations).always) || {};
    const list = (x: unknown) => (Array.isArray(x) ? x : []);
    return { rules: list(always.rules).filter((r) => ([] as string[]).concat(rulesDir || []).some((d) => fs.existsSync(path.join(d, `${r}.md`)))) };
}
