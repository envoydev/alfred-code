// receipt-args.mts - the flags of a receipt call, the gate a word names and the refusal every check throws.
import type { Args, Gate } from './receipt-types.mts';
import { GATE_FILE } from './receipt-constants.mts';

// A receipt that is not written; the command prints its message and exits 2.
export class Refusal extends Error {}

export const gateOf = (word: string | undefined): Gate | null => (word !== undefined && Object.hasOwn(GATE_FILE, word) ? word as Gate : null);

export function parseArgs(argv: string[]): Args
{
    const out: Args = { _: [], paths: [] };
    for (let i = 0; i < argv.length; i++)
    {
        const arg = argv[i];
        if (arg === undefined) continue;
        if (arg === '--paths') { for (let next = argv[i + 1]; next !== undefined && !next.startsWith('--'); next = argv[i + 1]) { out.paths.push(next); i++; } continue; }
        if (arg === '--all' || arg === '--tree' || arg === '--dry-run') { out[arg.slice(2)] = true; continue; }
        if (arg.startsWith('--')) { out[arg.slice(2)] = i + 1 < argv.length ? argv[++i] : ''; continue; }
        out._.push(arg);
    }
    return out;
}
