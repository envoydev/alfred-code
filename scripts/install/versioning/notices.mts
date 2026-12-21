// Which versioning notice a run says - pure: values in, values out (spec D6b, D7).
import { MARKER_PATTERN, SHARED_SCOPES, TOLD, chainedNotice, pulledNotice, lagNotice } from './constants.mts';

interface NoticeInput {
    scope: string;
    tracked: boolean;
    before: unknown;
    after: unknown;
    value: string;
    source: string;
    seed: string;
    ownLine?: string | undefined;
    ledgerRow?: unknown;
    answered?: boolean | undefined;
    chain?: string | undefined;
    said?: string[];
    /** The variables file the own line is in, as its notice names it. */
    file: string;
}

// The versioning a data root `.gitignore` text names on its head line, or undefined (no text, no marker).
export function markerOf(text: unknown): string | undefined
{
    if (typeof text !== 'string') return undefined;
    const match = MARKER_PATTERN.exec(text.replace(/\r\n/g, '\n').split('\n')[0] ?? '');
    return match ? match[1] : undefined;
}

// D6b: [{ key, line }] for a linked child. `tracked`: git tracks `<data root>/.gitignore`. `said`: the told entries so far.
// The first line needs a shared scope and a tracked file whose marker became the chain's value this run. The second, at any
// scope (a local-scope `variables.json` is pulled only where git tracks it), needs a `variables.json` line no ledger row or answer
// owns that the ranking took over a different chain value.
export function noticeRows({ scope, tracked, before, after, value, source, seed, ownLine, ledgerRow, answered, chain, said = [], file }: NoticeInput): { key: string; line: string }[]
{
    const rows: { key: string; line: string }[] = [];
    const sharedScope = SHARED_SCOPES.includes(scope);
    const chainedKey = `${TOLD.chained}${value}`;
    if (sharedScope && tracked && source === 'chain' && markerOf(before) !== value && markerOf(after) === value && !said.includes(chainedKey))
        rows.push({ key: chainedKey, line: chainedNotice(value, seed) });
    const pulledKey = `${TOLD.pulled}${ownLine}`;
    if (ownLine !== undefined && chain !== undefined && ownLine !== chain && source === 'own' && ledgerRow === undefined && !answered && !said.includes(pulledKey))
        rows.push({ key: pulledKey, line: pulledNotice(ownLine, chain, file) });
    return rows;
}

// D7: the line for a child whose data root file names another versioning than the child reads, else null.
export function lagLine({ rel, text, value }: { rel: string; text: unknown; value?: string }): string | null
{
    const marker = markerOf(text);
    return marker !== undefined && value !== undefined && marker !== value ? lagNotice(rel, value) : null;
}
