// The receipt rows: held, kept and stored.
import path from 'node:path';
import { isDir, listDir } from '../collect-stores/io.mts';
import { relUnder } from '../collect-stores/paths.mts';
import { SECOND_COPY, SKIPPED_ORDER, SWEEP_MS, TOOLS_USAGE } from './constants.mts';
import { rowCount, commonDir } from './ledger.mts';
import { walkFiles } from './transcript.mts';
import type { Context, Row, ReceiptRow, Found, Acc, Deps } from './types.mts';
import { toPosix } from '../core/paths.mts';

// The files <out> holds for a store (its `held` paths: a folder, a file, or a name prefix in its folder) - an older
// capture's top-level ledger copy counts only where the bundle holds no data/ copy.
function heldFiles(ctx: Context, row: Row): string[]
{
    const files: string[] = [];
    let primary = false;
    for (const h of row.held(ctx))
    {
        const abs = path.join(ctx.out, ...h.split('/').filter(Boolean));
        let hits: string[] = [];
        if (isDir(ctx.fs, abs)) hits = walkFiles(ctx.fs, abs, () => true);
        else if (ctx.fs.existsSync(abs)) hits = [abs];
        else if (!h.endsWith('/'))
        {
            const dir = path.dirname(abs);
            for (const name of listDir(ctx.fs, dir).filter((n) => n.startsWith(path.basename(abs))))
            {
                const full = path.join(dir, name);
                if (isDir(ctx.fs, full)) walkFiles(ctx.fs, full, () => true, hits);
                else hits.push(full);
            }
        }
        if (SECOND_COPY.test(h)) { if (!primary) files.push(...hits); }
        else
        {
            if (hits.length) primary = true;
            files.push(...hits);
        }
    }
    return [...new Set(files)].sort();
}

// A store absent from the source whose files <out> still holds: kept, never deleted; the tools-usage
// ledger in that state was moved by an earlier capture.
function keptRow(ctx: Context, row: Row): ReceiptRow | null
{
    const files = heldFiles(ctx, row);
    if (!files.length) return null;
    const r: ReceiptRow & { bytes: number } = { id: row.id, status: row.id === TOOLS_USAGE ? 'moved' : 'kept', files: files.length, bytes: 0 };
    let rows = 0;
    let counted = false;
    for (const f of files)
    {
        try { r.bytes += ctx.fs.statSync(f).size; }
        catch { /* gone meanwhile */ }
        const n = rowCount(ctx.fs, f);
        if (n !== undefined) { rows += n; counted = true; }
    }
    if (counted) r.rows = rows;
    const to = commonDir(files.map((f) => toPosix(path.relative(ctx.out, f))));
    if (to) r.to = to;
    r.why = r.status === 'moved' ? 'in the bundle; the project\'s copy was moved' : 'from an earlier capture';
    return r;
}

export function storeRow(ctx: Context, row: Row, found: Found, acc: Acc, withheld: boolean): ReceiptRow
{
    const items = found.items || [];
    const r: ReceiptRow = { id: row.id };
    // A store whose every file the rules skipped reads that rule's status itself (denied, then capped, then absent).
    const skippedAll = !acc.files && acc.skipped.length;
    if (found.status) r.status = found.status;
    else if (skippedAll) r.status = SKIPPED_ORDER.find((st) => acc.skipped.some((s) => s.status === st));
    else if (items.length && withheld) r.status = 'withheld';
    else if (acc.ledger) r.status = acc.ledger.status;
    else if (items.length) r.status = found.filtered ? 'filtered' : 'copied';
    else
    {
        const kept = keptRow(ctx, row);
        if (kept) return kept;
        r.status = 'absent';
    }
    if (r.status === 'absent')
    {
        if (row.inData && !isDir(ctx.fs, ctx.dataRoot)) found = { ...found, why: `no data root: ${ctx.dataRoot}` };
        else if (row.sweeps && ctx.now - ctx.lastMs > SWEEP_MS) found = { ...found, why: 'swept' };
    }
    if (acc.files)
    {
        r.files = acc.files;
        r.bytes = acc.bytes;
        const rows = acc.ledger ? acc.ledger.rows : items.reduce((n, i) => n + (i.rows || 0), 0);
        if (rows || found.filtered) r.rows = rows;
        const to = withheld ? undefined : commonDir(acc.tos);
        if (to) r.to = to;
    }
    for (const k of ['torn', 'matched', 'overlap', 'overlapUnread', 'root'] as const) if (found[k] !== undefined) r[k] = found[k];
    r.why = skippedAll ? acc.skipped.find((s) => s.status === r.status)?.why
        : (acc.ledger && acc.ledger.why) || found.why || (r.status === 'absent' ? 'not written' : '');
    return r;
}

export const relOrAbs = (project: string, p: string): string => relUnder(project, p) ?? p;

// The env git runs the gate in: this process's, no GIT_* variable (a hook's GIT_DIR would point it elsewhere), the
// session's HOME, the PATH the caller passed.
export function gitEnv(ctx: Context, deps: Deps): Record<string, string | undefined>
{
    const env: Record<string, string | undefined> = {};
    for (const [k, v] of Object.entries(process.env)) if (!k.startsWith('GIT_')) env[k] = v;
    for (const k of ['HOME', 'USERPROFILE']) if (ctx.stripped[k]) env[k] = ctx.stripped[k];
    if (deps.env && deps.env.PATH) env.PATH = deps.env.PATH;
    return env;
}
