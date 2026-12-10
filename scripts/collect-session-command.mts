#!/usr/bin/env node
// THE USAGE COLLECTOR - one session's every stack store into one audit bundle, with a receipt (`collected.json`) that
// says what was copied and why each missing store is missing, so an audit never reads a store it never collected as
// zero. Both usage audits call it: the stack's capture-usage-report and this repo's repo-audit-usage.
//
//   node scripts/collect-session.js <transcript.jsonl> --out <session folder>
//        [--project <root>] [--data-root <dir>] [--tmp <dir>]... [--text copy|withhold]
//        [--allow-tracked] [--move-tool-usage]
//
// The stores are the rows of scripts/collect-stores.mts. Every path is resolved from the transcript and the project's
// own files, never from this process's ALFRED_CODE_* env (the session running the collector carries ITS settings).
// Exit 0 on a written bundle, whatever stores were absent; exit 2 on a usage error or a refusal, with nothing written.
import fs, { existsSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { STORES } from './collect-stores.mts';
import * as privacy from './collect-privacy.mts';
import type { Options, Deps, Receipt, Context, Planned, Acc, FileOp, ReceiptRow } from './collect-session-types.mts';
import { resolveContext, refuseOut } from './collect-session-transcript.mts';
import { Refusal, UsageError, messageOf, parseArgs } from './collect-session-args.mts';
import { planItem } from './collect-session-plan.mts';
import { SECOND_COPIES, USAGE } from './collect-session-constants.mts';
import { gitEnv, storeRow, relOrAbs } from './collect-session-rows.mts';
import { mergeInto, writeOps } from './collect-session-ledger.mts';
export { UsageError, parseArgs } from './collect-session-args.mts';
export { scanTranscript } from './collect-session-transcript.mts';
export type { Receipt, ReceiptRow } from './collect-session-types.mts';

const ENTRY_FILE = fileURLToPath(new URL('./collect-session.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(ENTRY_FILE);
const { realOf, inside } = privacy;

export function collect(opts: Options, deps: Deps = {}): { code: number; message: string; receipt?: Receipt }
{
    let ctx: Context | undefined;
    let receiptTmp: string | null = null;
    try
    {
        const context = resolveContext(opts, deps);
        ctx = context;
        refuseOut(context);
        if (opts.moveToolUsage && !inside(realOf(context.fs, context.out), realOf(context.fs, context.dataRoot)))
            throw new Refusal(`--move-tool-usage needs --out inside the project's data root (${context.dataRoot}), the one place a moved ledger stays the project's record - drop the flag to copy it`);
        const withhold = opts.text === 'withhold';
        const planned = STORES.map((row): Planned =>
        {
            const found = row.find(context) || { items: [] };
            const acc: Acc = { files: 0, bytes: 0, tos: [], skipped: [], ops: [] };
            for (const item of found.items || []) planItem(context, row, item, acc);
            return { row, found, acc, withheld: withhold && row.cls !== 'meta' };
        });
        const ops = planned.filter((p) => !p.withheld).flatMap((p) => p.acc.ops);
        // The second copies follow a ledger this run writes or the bundle already holds.
        const writes = new Set(ops.filter((op): op is FileOp => !('dir' in op)).flatMap((op) => (op.ledger ? [op.to, `${op.to}.tmp`, `${op.to}.incoming`] : [op.to])));
        const seconds = SECOND_COPIES.map(([dir, name]) => ({ data: `data/statistics/${dir}/${context.sid}.jsonl`, top: `${name}-${context.sid}.jsonl` }))
            .filter((c) => writes.has(c.data) || context.fs.existsSync(path.join(context.out, ...c.data.split('/'))));

        let gateWhy = 'withhold';
        if (!withhold)
        {
            const g = privacy.gate(context.out, [...writes, ...seconds.map((c) => c.top), 'collected.json', 'collected.json.tmp'],
                { fs: context.fs, env: gitEnv(context, deps), allowTracked: opts.allowTracked });
            if (!g.ok) throw new Refusal(g.why);
            gateWhy = g.why;
        }

        // A `.incoming` a moving run left behind is the bundle's own rows: merged before anything else.
        const incoming = path.join(context.out, 'data', 'statistics', 'tools-usage', `${context.sid}.jsonl.incoming`);
        if (context.fs.existsSync(incoming)) { mergeInto(context.fs, incoming.slice(0, -'.incoming'.length), incoming); context.fs.unlinkSync(incoming); }
        for (const p of planned) if (!p.withheld) writeOps(context.fs, p.acc.ops, p.acc);
        for (const c of seconds)
        {
            const from = path.join(context.out, ...c.data.split('/'));
            if (context.fs.existsSync(from)) context.fs.writeFileSync(path.join(context.out, c.top), context.fs.readFileSync(from));
        }

        const rows: ReceiptRow[] = [];
        for (const p of planned) rows.push(storeRow(context, p.row, p.found, p.acc, p.withheld), ...p.acc.skipped.map((s) => ({ id: p.row.id, ...s })));
        const receipt: Receipt = {
            collector: 1, session: context.sid, collectedAt: new Date(context.now).toISOString(), transcript: context.transcript,
            project: context.project, configDir: context.configDir, dataRoot: context.dataRootValue,
            docsRoot: relOrAbs(context.project, context.docsRoot), tmp: context.tmpDirs, text: opts.text, gate: gateWhy,
            window: { from: context.window.from, to: context.window.to }, stores: rows,
        };
        context.fs.mkdirSync(context.out, { recursive: true });
        const final = path.join(context.out, 'collected.json');
        receiptTmp = `${final}.tmp`;
        context.fs.writeFileSync(receiptTmp, JSON.stringify(receipt, null, 2) + '\n');
        context.fs.renameSync(receiptTmp, final);
        receiptTmp = null;
        const primary = rows.filter((r, i) => rows.findIndex((x) => x.id === r.id) === i);
        const absent = primary.filter((r) => r.status === 'absent').length;
        return { code: 0, message: `collected ${context.sid}: ${primary.length - absent} stores written, ${absent} absent - ${final}`, receipt };
    }
    catch (e)
    {
        if (receiptTmp) try { (ctx ? ctx.fs : fs).rmSync(receiptTmp, { force: true }); } catch { /* best effort */ }
        const why = e instanceof UsageError ? `${e.message}\n${USAGE}` : messageOf(e);
        return { code: 2, message: `collect-session: ${why}` };
    }
}

export function main(argv: string[]): void
{
    let r: { code: number; message: string };
    try { r = collect(parseArgs(argv)); }
    catch (e) { r = { code: 2, message: `collect-session: ${messageOf(e)}\n${USAGE}` }; }
    (r.code ? process.stderr : process.stdout).write(r.message + '\n');
    process.exitCode = r.code;
}

if (IS_MAIN) main(process.argv.slice(2));
