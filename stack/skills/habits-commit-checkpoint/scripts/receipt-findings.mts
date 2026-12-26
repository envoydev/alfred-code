// receipt-findings.mts - the open counts of a review: a --findings value read, the ledger of the commits' counts summed and what each may be written on.
import type { Args, Counts, Gate } from './receipt-types.mts';
import { FINDINGS_LABEL, LEDGER, NO_FINDINGS, NONE } from './receipt-constants.mts';
import { Refusal } from './receipt-args.mts';

// A findings value as counts: `none`, or each `<n> BLOCKER|MATERIAL|MINOR` read (case-insensitive, the number before the word).
// Null (refused) for free text, and for a digit the severities do not explain (`2 CRITICAL` is not 0 open).
export function parseFindings(v: string): Counts | null
{
    const text = String(v ?? '').trim();
    if (NONE.test(text)) return { ...NO_FINDINGS };
    const sum = { ...NO_FINDINGS };
    let seen = false;
    const rest = text.replace(/(\d+)\s*(BLOCKER|MATERIAL|MINOR)S?\b/gi, (_all, n: string, word: string) =>
    {
        seen = true;
        const w = word.toLowerCase();
        if (w === 'blocker' || w === 'material') sum[w] += Number(n);
        return ' ';
    });
    // a severity word left over (a count in words or other digits) is a count this parse missed: refuse, never read it as 0
    return seen && !/\d|BLOCKER|MATERIAL/i.test(rest) ? sum : null;
}

const openOf = (c: Counts): string => `${c.blocker} BLOCKER, ${c.material} MATERIAL`;
export const hasOpen = (c: Counts): boolean => c.blocker + c.material > 0;

// The commits' open counts since the last push: one `<ISO time> <blocker> <material>` row each. A row that does not
// parse refuses, as a guard must.
export function ledgerSum(text: string, file: string): Counts
{
    const sum = { ...NO_FINDINGS };
    for (const row of text.split('\n').map((line) => line.trim()).filter(Boolean))
    {
        const m = /^\S+ (\d+) (\d+)$/.exec(row);
        if (!m) throw new Refusal(`${LEDGER} holds a row that does not read '<time> <blocker> <material>' - fix or remove ${file}; the push cannot know the open findings`);
        sum.blocker += Number(m[1]);
        sum.material += Number(m[2]);
    }
    return sum;
}

export function refuseBelowLedger(counts: Counts, carried: Counts): void
{
    if (counts.blocker >= carried.blocker && counts.material >= carried.material) return;
    throw new Refusal(`--findings ${openOf(counts)} is below the commits' open ${openOf(carried)} (${LEDGER}) - name at least those`);
}

// An open BLOCKER or MATERIAL is written on the user's pick of the gate's own label alone.
export function refuseOpenWithoutPick(gate: Gate, args: Args, counts: Counts): void
{
    if (!hasOpen(counts)) return;
    const label = FINDINGS_LABEL[gate];
    if (String(args.authorized || '').trim()) throw new Refusal(`${openOf(counts)} open - typed words (--authorized) never waive a finding; fix them, or put the findings ask and write the receipt with --answered '${label}'`);
    if (args.answered !== label) throw new Refusal(`${openOf(counts)} open - --answered must be exactly '${label}' (the user's pick of that option); any other consent is refused`);
}
