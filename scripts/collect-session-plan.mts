// Planning: every file a store would write, through the privacy rules, before anything is written.
import path from 'node:path';
import * as privacy from './collect-privacy.mts';
import type { Acc, Fsx, Context, Row, Item } from './collect-session-types.mts';
import { errnoCode } from './collect-session-args.mts';
import { SECOND_COPIES, DOC_CAP, DOCS_TOTAL } from './collect-session-constants.mts';

// A file or folder the privacy rules (spec 4.4) skip: a receipt row of its own after the store's, naming the bundle path
// it would have had and the rule - never the value.
const skip = (acc: Acc, to: string, status: string, why: string): Acc => { acc.skipped.push({ status, file: to, why }); return acc; };
// A live session's files churn (a seat's 60 s pending file, a lock): one gone between the listing and the copy is an
// absent row of its own, never the end of the run. Any other error still ends it.
const VANISHED = 'vanished during the collect';
export const vanished = (e: unknown, acc: Acc, to: string): Acc => { if (errnoCode(e) !== 'ENOENT') throw e; return skip(acc, to, 'absent', VANISHED); };
const deniedName = (to: string): string | null =>
{
    for (const segment of to.split('/'))
    {
        const rule = privacy.neverCopied(segment);
        if (rule) return `never copied: ${rule}`;
    }
    return null;
};

// PLANNING - every file a store would write, through the rules, before anything is written: the gate (4.4) judges the
// whole list, and withhold counts the text it keeps back.
function planTree(fsx: Fsx, from: string, dest: string, to: string, acc: Acc): Acc
{
    let st: import('node:fs').Stats;
    let names: string[] = [];
    try
    {
        st = fsx.lstatSync(from);
        if (st.isDirectory()) names = fsx.readdirSync(from).sort();
    }
    catch (e) { return vanished(e, acc, to); }
    if (st.isSymbolicLink()) return skip(acc, to, 'denied', 'symlink');
    if (st.isDirectory())
    {
        const before = acc.files;
        for (const name of names)
        {
            const sub = `${to}/${name}`;
            const rule = privacy.neverCopied(name);
            if (rule) { skip(acc, sub, 'denied', `never copied: ${rule}`); continue; }
            planTree(fsx, path.join(from, name), path.join(dest, name), sub, acc);
        }
        if (acc.files === before) acc.ops.push({ dir: dest });
        return acc;
    }
    if (!st.isFile()) return acc;
    acc.ops.push({ dest, to, from, size: st.size });
    acc.files += 1;
    acc.bytes += st.size;
    return acc;
}

// One item through the rules: a name on the never-copied list in any segment, a link, a path whose real location
// leaves its source root (`item.root`, else the folder it was listed from); for a `content` row (docs, tmp) the
// credential check, and for a `caps` row (docs) the 1 MB and 20 MB caps.
export function planItem(ctx: Context, row: Row, item: Item, acc: Acc): Acc
{
    const dest = path.join(ctx.out, ...item.to.split('/'));
    const before = acc.files;
    if (item.body !== undefined)
    {
        acc.ops.push({ dest, to: item.to, body: item.body });
        acc.files += 1;
        acc.bytes += Buffer.byteLength(item.body);
    }
    else
    {
        const named = deniedName(item.to);
        if (named) return skip(acc, item.to, 'denied', named);
        if (item.from === undefined) return acc;
        let st: import('node:fs').Stats;
        try { st = ctx.fs.lstatSync(item.from); }
        catch (e) { return errnoCode(e) === 'ENOENT' ? skip(acc, item.to, 'absent', VANISHED) : acc; }
        if (st.isSymbolicLink()) return skip(acc, item.to, 'denied', 'symlink');
        if (!privacy.realInside(ctx.fs, item.from, item.root || path.dirname(item.from))) return skip(acc, item.to, 'denied', 'outside its root');
        if (st.isFile() && row.ledger && item.to === `data/statistics/${row.id}/${ctx.sid}.jsonl`)
        {
            const top = SECOND_COPIES.find(([dir]) => dir === row.id)?.[1];
            acc.ops.push({ dest, to: item.to, from: item.from, ledger: true, seed: path.join(ctx.out, `${top}-${ctx.sid}.jsonl`),
                move: !!(ctx.opts.moveToolUsage && row.id === 'tools-usage'), size: st.size });
            acc.files += 1;
            acc.bytes += st.size;
        }
        else if (st.isFile() && (row.content || row.caps))
        {
            if (row.caps && st.size > DOC_CAP) return skip(acc, item.to, 'capped', `over 1 MB a file (${st.size} bytes, cap ${DOC_CAP})`);
            if (row.caps && acc.bytes + st.size > DOCS_TOTAL) return skip(acc, item.to, 'capped', `over 20 MB in all (cap ${DOCS_TOTAL} bytes)`);
            let buf: Buffer;
            try { buf = ctx.fs.readFileSync(item.from); }
            catch (e) { return vanished(e, acc, item.to); }
            const why = row.content ? privacy.contentDenial(buf.toString('utf8')) : null;
            if (why) return skip(acc, item.to, 'denied', why);
            acc.ops.push({ dest, to: item.to, buf });
            acc.files += 1;
            acc.bytes += buf.length;
        }
        else planTree(ctx.fs, item.from, dest, item.to, acc);
    }
    if (acc.files > before) acc.tos.push(item.to);
    return acc;
}
