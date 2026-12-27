// One collect run: the context resolved, every store planned, the gate passed, then the bundle and its receipt written.
import path from 'node:path';
import { STORES } from '../collect-stores.mts';
import { realOf } from '../collect-stores/paths.mts';
import { isInside } from '../core/paths.mts';
import { Refusal, messageOf } from './arguments.mts';
import { INCOMING_SUFFIX, PART_SUFFIX, RECEIPT_FILE, RECEIPT_VERSION, SECOND_COPIES, TOOLS_USAGE } from './constants.mts';
import { gate } from './git-gate.mts';
import { mergeInto, writeOps } from './ledger.mts';
import { planItem } from './plan.mts';
import { gitEnv, relOrAbs, storeRow } from './rows.mts';
import { refuseOut, resolveContext } from './transcript.mts';
import type { Acc, Context, Deps, FileOp, Options, Planned, Receipt, ReceiptRow } from './types.mts';

interface SecondCopy { data: string; top: string }
const ledgerPath = (ctx: Context, dir: string): string => `data/statistics/${dir}/${ctx.sid}.jsonl`;
const inBundle = (ctx: Context, file: string): string => path.join(ctx.out, ...file.split('/'));

function planStores(ctx: Context): Planned[]
{
    return STORES.map((row) =>
    {
        const found = row.find(ctx);
        const acc: Acc = { files: 0, bytes: 0, tos: [], skipped: [], ops: [] };
        for (const item of found.items) planItem(ctx, row, item, acc);
        return { row, found, acc, withheld: ctx.opts.text === 'withhold' && row.cls !== 'meta' };
    });
}

/** Every bundle path the planned stores write, the partial files of a ledger's merge among them. */
function pathsToWrite(planned: readonly Planned[]): Set<string>
{
    const files = planned.filter((plan) => !plan.withheld).flatMap((plan) => plan.acc.ops).filter((op): op is FileOp => !('dir' in op));
    return new Set(files.flatMap((op) => (op.ledger ? [op.to, `${op.to}${PART_SUFFIX}`, `${op.to}${INCOMING_SUFFIX}`] : [op.to])));
}

// The second copies follow a ledger this run writes or the bundle already holds.
const secondCopies = (ctx: Context, writes: ReadonlySet<string>): SecondCopy[] =>
    SECOND_COPIES.map(([dir = '', name]) => ({ data: ledgerPath(ctx, dir), top: `${name}-${ctx.sid}.jsonl` }))
        .filter((copy) => writes.has(copy.data) || ctx.fs.existsSync(inBundle(ctx, copy.data)));

/** @returns the receipt's gate value. @throws a Refusal where git would keep a file of the bundle. */
function passGate(ctx: Context, deps: Deps, files: readonly string[]): string
{
    if (ctx.opts.text === 'withhold') return 'withhold';
    const judged = gate(ctx.out, files, { fs: ctx.fs, env: gitEnv(ctx, deps), allowTracked: ctx.opts.allowTracked });
    if (!judged.ok) throw new Refusal(judged.why);
    return judged.why;
}

function writeBundle(ctx: Context, planned: readonly Planned[], seconds: readonly SecondCopy[]): void
{
    // An `.incoming` file a moving run left behind is the bundle's own rows: merged before anything else.
    const ledger = inBundle(ctx, ledgerPath(ctx, TOOLS_USAGE));
    const incoming = `${ledger}${INCOMING_SUFFIX}`;
    if (ctx.fs.existsSync(incoming)) { mergeInto(ctx.fs, ledger, incoming); ctx.fs.unlinkSync(incoming); }
    for (const { acc, withheld } of planned) if (!withheld) writeOps(ctx.fs, acc.ops, acc);
    for (const copy of seconds)
    {
        const from = inBundle(ctx, copy.data);
        if (ctx.fs.existsSync(from)) ctx.fs.writeFileSync(path.join(ctx.out, copy.top), ctx.fs.readFileSync(from));
    }
}

const receiptOf = (ctx: Context, gateWhy: string, stores: ReceiptRow[]): Receipt => ({
    collector: RECEIPT_VERSION, session: ctx.sid, collectedAt: new Date(ctx.now).toISOString(), transcript: ctx.transcript,
    project: ctx.project, configDir: ctx.configDir, dataRoot: ctx.dataRootValue,
    docsRoot: relOrAbs(ctx.project, ctx.docsRoot), tmp: ctx.tmpDirs, text: ctx.opts.text, gate: gateWhy,
    window: { from: ctx.window.from, to: ctx.window.to }, stores,
});

function writeReceipt(ctx: Context, receipt: Receipt): string
{
    const file = path.join(ctx.out, RECEIPT_FILE);
    const part = `${file}${PART_SUFFIX}`;
    try
    {
        ctx.fs.mkdirSync(ctx.out, { recursive: true });
        ctx.fs.writeFileSync(part, `${JSON.stringify(receipt, null, 2)}\n`);
        ctx.fs.renameSync(part, file);
        return file;
    }
    catch (err)
    {
        try { ctx.fs.rmSync(part, { force: true }); }
        catch { /* the first error is the one to report */ }
        throw err;
    }
}

function runCollect(opts: Options, deps: Deps): { message: string; receipt: Receipt }
{
    const ctx = resolveContext(opts, deps);
    refuseOut(ctx);
    if (opts.moveToolUsage && !isInside(realOf(ctx.fs, ctx.dataRoot), realOf(ctx.fs, ctx.out)))
        throw new Refusal(`--move-tool-usage needs --out inside the project's data root (${ctx.dataRoot}), the one place a moved ledger stays the project's record - drop the flag to copy it`);
    const planned = planStores(ctx);
    const writes = pathsToWrite(planned);
    const seconds = secondCopies(ctx, writes);
    const gateWhy = passGate(ctx, deps, [...writes, ...seconds.map((copy) => copy.top), RECEIPT_FILE, `${RECEIPT_FILE}${PART_SUFFIX}`]);
    writeBundle(ctx, planned, seconds);

    const primary = planned.map(({ row, found, acc, withheld }) => storeRow(ctx, row, found, acc, withheld));
    const rows = planned.flatMap(({ row, acc }, i): ReceiptRow[] => [primary[i] ?? { id: row.id }, ...acc.skipped.map((skipped) => ({ id: row.id, ...skipped }))]);
    const receipt = receiptOf(ctx, gateWhy, rows);
    const file = writeReceipt(ctx, receipt);
    const absent = primary.filter((row) => row.status === 'absent').length;
    return { message: `collected ${ctx.sid}: ${primary.length - absent} stores written, ${absent} absent - ${file}`, receipt };
}

/** Exit code 0 on a written bundle, whatever stores were absent; 2 on a refusal, or on a file that could not be read or written. */
export function collect(opts: Options, deps: Deps = {}): { code: number; message: string; receipt?: Receipt }
{
    try { return { code: 0, ...runCollect(opts, deps) }; }
    catch (err) { return { code: 2, message: `collect-session: ${messageOf(err)}` }; }
}
