// How Claude Code reads a hook matcher, and whether one set of rows covers another. Pure.
// A part of hook-prelude.mts.

import { NAME_LIST_RE } from './hook-prelude-constants.mts';

// HOW CLAUDE CODE READS A MATCHER (code.claude.com/docs/en/hooks, the matcher table, read 2026-10-30): `*`, '' or none
// fires on everything; one made only of letters, digits, `_`, `-`, spaces, `,` and `|` is a list of exact names split
// on `|` or `,`; anything else is a JavaScript regex, unanchored (`RegExp.prototype.test`).
const MATCH_ALL = (matcher: string): boolean => matcher === '' || matcher === '*';
const namesOf = (matcher: string): string[] => matcher.split(/[|,]/).map((n) => n.trim()).filter(Boolean);
function matcherFires(matcher: string, name: string): boolean
{
    if (MATCH_ALL(matcher)) return true;
    if (NAME_LIST_RE.test(matcher)) return namesOf(matcher).includes(name);
    try { return new RegExp(matcher).test(name); }
    catch { return false; }
}
// Do these matchers (one event's twin entries) fire on every call the plugin row fires on? A name list is covered
// name by name; a regex row only by the same regex or a match-all - no other is known to fire on all it does.
export function covers(matchers: string[], row: string): boolean
{
    if (matchers.some(MATCH_ALL)) return true;
    if (MATCH_ALL(row)) return false;
    if (NAME_LIST_RE.test(row)) return namesOf(row).every((name) => matchers.some((m) => matcherFires(m, name)));
    return matchers.includes(row);
}
