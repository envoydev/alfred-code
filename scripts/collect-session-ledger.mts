// The ledgers, the writes of a plan and the row counts.
import fs from 'node:fs';
import path from 'node:path';
import { eachLine } from './collect-stores.mts';
import type { Fsx, Moved, Op, Acc } from './collect-session-types.mts';
import { errnoCode } from './collect-session-args.mts';
import { vanished } from './collect-session-plan.mts';

// THE LEDGERS (spec 4.1, 4.6): the bundle's ledger is never written over - the source's lines not already in it are
// added (a row carries its `ts` and `tool_use_id`, so a repeated line is the same row), through `.tmp` and a rename.
function ledgerLines(fsx: Fsx, file: string): string[] | null
{
    if (!fsx.existsSync(file)) return null;
    const lines: string[] = [];
    eachLine(file, fsx, (text) => { if (text.trim()) lines.push(text); });
    return lines;
}
function writeLines(fsx: Fsx, dest: string, lines: string[]): number
{
    fsx.mkdirSync(path.dirname(dest), { recursive: true });
    fsx.writeFileSync(`${dest}.tmp`, lines.length ? lines.join('\n') + '\n' : '');
    fsx.renameSync(`${dest}.tmp`, dest);
    return lines.length;
}
export function mergeInto(fsx: Fsx, dest: string, from: string, base?: string[] | null): number
{
    const all = base || ledgerLines(fsx, dest) || [];
    const seen = new Set(all);
    for (const text of ledgerLines(fsx, from) || []) if (!seen.has(text)) { seen.add(text); all.push(text); }
    return writeLines(fsx, dest, all);
}
// A copied ledger: the bundle's lines - or, for an older bundle with no data/ copy, its top-level `seed` - plus the
// source's new ones.
function mergeLedger(fsx: Fsx, from: string, dest: string, seed?: string): Moved
{
    const base = ledgerLines(fsx, dest) || (seed ? ledgerLines(fsx, seed) : null) || [];
    return { status: 'copied', rows: mergeInto(fsx, dest, from, base), why: '' };
}
// `src` renamed to `target` - on EXDEV (a data root spanning a mount) copied, compared and unlinked; a size that
// changed in between keeps the source.
function relocate(fsx: Fsx, src: string, target: string): Moved
{
    try
    {
        fsx.renameSync(src, target);
        return { status: 'moved', why: '' };
    }
    catch (e)
    {
        if (errnoCode(e) !== 'EXDEV') throw e;
        fsx.copyFileSync(src, target);
        if (fsx.statSync(src).size !== fsx.statSync(target).size)
            return { status: 'copied', why: 'copied - size changed during the move, the project keeps its ledger' };
        fsx.unlinkSync(src);
        return { status: 'moved', why: '' };
    }
}
// --move-tool-usage: with no ledger in the bundle, one rename (a row the hook appends after it opens a new source file);
// with one, the source goes to `<dest>.incoming` first and is merged in, so a run that dies leaves `.incoming` beside an
// unchanged ledger or a merged ledger beside a stale `.incoming` - either merges cleanly next time.
function moveLedger(src: string, dest: string, { fs: fsx = fs, seed }: { fs?: Fsx; seed?: string | undefined } = {}): Moved
{
    fsx.mkdirSync(path.dirname(dest), { recursive: true });
    const incoming = `${dest}.incoming`;
    if (fsx.existsSync(incoming)) { mergeInto(fsx, dest, incoming); fsx.unlinkSync(incoming); }
    if (!fsx.existsSync(dest) && seed && fsx.existsSync(seed)) writeLines(fsx, dest, ledgerLines(fsx, seed) ?? []);
    if (!fsx.existsSync(dest))
    {
        const r = relocate(fsx, src, dest);
        return { ...r, rows: (ledgerLines(fsx, dest) || []).length };
    }
    const r = relocate(fsx, src, incoming);
    const rows = mergeInto(fsx, dest, incoming);
    fsx.unlinkSync(incoming);
    return { ...r, rows };
}

export function writeOps(fsx: Fsx, ops: Op[], acc: Acc): void
{
    for (const op of ops)
    {
        if ('dir' in op) { fsx.mkdirSync(op.dir, { recursive: true }); continue; }
        fsx.mkdirSync(path.dirname(op.dest), { recursive: true });
        if (op.ledger)
        {
            acc.ledger = op.move ? moveLedger(op.from, op.dest, { fs: fsx, seed: op.seed }) : mergeLedger(fsx, op.from, op.dest, op.seed);
            acc.bytes += fsx.statSync(op.dest).size - op.size;
        }
        else if ('from' in op)
        {
            try { fsx.copyFileSync(op.from, op.dest); }
            catch (e)
            {
                vanished(e, acc, op.to);
                acc.files -= 1;
                acc.bytes -= op.size;
            }
        }
        else fsx.writeFileSync(op.dest, op.buf !== undefined ? op.buf : op.body);
    }
}

export function commonDir(tos: string[]): string | undefined
{
    if (tos.length === 1) return tos[0];
    const parts = tos.map((t) => t.split('/'));
    const first = parts[0];
    if (first === undefined) return undefined;
    const head: (string | undefined)[] = [];
    for (let i = 0; parts.every((p) => i < p.length - 1 && p[i] === first[i]); i++) head.push(first[i]);
    return head.length ? head.join('/') + '/' : undefined;
}

// The rows a file holds: a JSONL line each, a JSON array's entries, models.json's sessions.
export function rowCount(fsx: Fsx, file: string): number | undefined
{
    try
    {
        if (file.endsWith('.jsonl'))
        {
            let n = 0;
            eachLine(file, fsx, (text) => { if (text.trim()) n += 1; });
            return n;
        }
        if (!file.endsWith('.json')) return undefined;
        const value = JSON.parse(fsx.readFileSync(file, 'utf8'));
        if (Array.isArray(value)) return value.length;
        return path.basename(file) === 'models.json' && value && typeof value === 'object' ? Object.keys(value).length : undefined;
    }
    catch { return undefined; }
}
