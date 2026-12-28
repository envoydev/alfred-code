// A literal `find` that deletes what it walks, read as find reads its expression.
import path from 'node:path';
import { FIND_EXEC, FIND_EXEC_END, FIND_FOLLOWS, FIND_LEAD, FIND_TEST_VALUE, FIND_WIDE, FIND_WIDE_VALUE } from './guard-catastrophic-rm-constants.mts';
import { unquote, wipes } from './guard-catastrophic-rm-paths.mts';

// The expression as find reads it, one item per primary: '(' / ')', 'or' (`-o`, `-or`, `,`), 'delete' (`-delete`,
// an exec of rm), 'filter' (a test that narrows) and 'wide' (everything that does not).
function findItems(args: string[], i: number): string[]
{
    const items: string[] = [];
    for (; i < args.length; i++)
    {
        const t = (args[i] as string);
        const bare = unquote(t);
        if (bare === '(' || bare === '\\(') items.push('(');
        else if (bare === ')' || bare === '\\)') items.push(')');
        else if (t === '-o' || t === '-or' || t === ',') items.push('or');
        else if (t === '-delete') items.push('delete');
        else if (FIND_EXEC.has(t))
        {
            items.push(path.basename(unquote(args[i + 1] || '')) === 'rm' ? 'delete' : 'wide');
            while (i + 1 < args.length && !FIND_EXEC_END.has(args[i + 1] as string)) i++;
        }
        else if (FIND_WIDE.has(t)) { if (FIND_WIDE_VALUE.has(t)) i++; items.push('wide'); }
        else if (t.startsWith('-')) { if (FIND_TEST_VALUE.test(t)) i++; items.push('filter'); }
    }
    return items;
}

// One level of the expression, items[lo, hi): its alternatives split at this level's own 'or' (`-a` binds tighter),
// each walked left to right from `narrowedIn` - a filter before the group already narrows what reaches it. A delete
// reached before any filter in its alternative is a wipe; the level narrows only when every alternative holds a
// filter of its own.
function judgeFind(items: string[], lo: number, hi: number, narrowedIn: boolean): { wipe: boolean, narrows: boolean }
{
    let wipe = false;
    let narrowsAll = true;
    let narrowed = narrowedIn;
    let own = false;
    for (let k = lo; k <= hi; k++)
    {
        const it = k < hi ? items[k] : 'or';
        if (it === 'or') { if (!own) narrowsAll = false; narrowed = narrowedIn; own = false; }
        else if (it === 'filter') narrowed = own = true;
        else if (it === 'delete') { if (!narrowed) wipe = true; }
        else if (it === '(')
        {
            let close = k + 1;
            for (let d = 1; close < hi; close++)
            {
                if (items[close] === '(') d++;
                else if (items[close] === ')' && --d === 0) break;
            }
            const inner = judgeFind(items, k + 1, close, narrowed);
            if (inner.wipe) wipe = true;
            if (inner.narrows) narrowed = own = true;
            k = close;
        }
    }
    return { wipe, narrows: narrowsAll };
}

// A literal find that deletes what it walks, unfiltered: its start points are the delete's targets.
export function findWipes(args: string[]): boolean
{
    let i = 0;
    while (i < args.length && (FIND_LEAD.test(args[i] as string) || args[i] === '-D'))
    {
        i += args[i] === '-D' ? 2 : 1;
    }
    const starts: string[] = [];
    // told to follow links, find walks what a start leads to: the start is its content
    const follows = args.slice(0, i).some((a) => FIND_FOLLOWS.test(a)) || args.includes('-follow');
    while (i < args.length && !/^(?:-|\\?[()!])/.test(unquote(args[i] as string))) starts.push(args[i++] as string);
    const items = findItems(args, i);
    const walked = follows ? starts.map((s) => `${s}/`) : starts;
    if (!items.includes('delete') || !wipes(walked.length ? walked : ['.'])) return false;
    let depth = 0;
    let balanced = true;
    let topOr = false;
    for (const it of items)
    {
        if (it === '(') depth++;
        else if (it === ')') { if (depth === 0) balanced = false; else depth--; }
        else if (it === 'or' && depth === 0) topOr = true;
    }
    // An unbalanced group - find refuses to run it - keeps the whole-expression rule the guard had: any filter
    // narrows, unless an alternative sits outside every group.
    if (!balanced || depth !== 0) return !items.includes('filter') || topOr;
    return judgeFind(items, 0, items.length, false).wipe;
}
