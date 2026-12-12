// The command line, and the two errors a run ends on.
import type { Options } from './collect-session-types.mts';

export class UsageError extends Error {}
export class Refusal extends Error {}

export const errnoCode = (e: unknown): unknown => (typeof e === 'object' && e !== null && 'code' in e ? e.code : undefined);
export const messageOf = (e: unknown): unknown => (typeof e === 'object' && e !== null && 'message' in e ? e.message : undefined);

export function parseArgs(argv: unknown[]): Options
{
    const o: Omit<Options, 'transcript' | 'out'> & { transcript: string | null; out: string | null } = { transcript: null, out: null, project: null, dataRoot: null, tmp: null, text: 'copy', allowTracked: false, moveToolUsage: false };
    const value = (i: number, flag: string): string =>
    {
        const v = argv[i + 1];
        if (v === undefined || String(v).startsWith('--')) throw new UsageError(`${flag} needs a value`);
        return String(v);
    };
    for (let i = 0; i < argv.length; i++)
    {
        const a = String(argv[i]);
        if (a === '--out') o.out = value(i++, a);
        else if (a === '--project') o.project = value(i++, a);
        else if (a === '--data-root') o.dataRoot = value(i++, a);
        else if (a === '--tmp') (o.tmp = o.tmp || []).push(value(i++, a));
        else if (a === '--text')
        {
            o.text = value(i++, a);
            if (o.text !== 'copy' && o.text !== 'withhold') throw new UsageError(`--text takes copy or withhold, not '${o.text}'`);
        }
        else if (a === '--allow-tracked') o.allowTracked = true;
        else if (a === '--move-tool-usage') o.moveToolUsage = true;
        else if (a.startsWith('--')) throw new UsageError(`unknown flag ${a}`);
        else if (o.transcript) throw new UsageError(`one transcript only, got a second: ${a}`);
        else o.transcript = a;
    }
    if (!o.transcript) throw new UsageError('no transcript given');
    if (!o.out) throw new UsageError('no --out given');
    return { ...o, transcript: o.transcript, out: o.out };
}
