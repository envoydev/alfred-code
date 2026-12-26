// What the rows of the map add up to, and the injections that are paid for twice. Pure.
import { findDuplicates } from '../find-duplicate-rules.mts';
import { CHARS_PER_TOKEN, DEFAULT_WINDOW, LOADER, LOAD_POINTS, OVERLAP_SHOWN } from './constants.mts';
import { groupsOf } from './groups.mts';
import type { Flag, Injection, Row, SurfaceOptions, Totals } from './types.mts';

const isStart = (row: Row): boolean => row.loadPoint === 'session-start';
const counted = (rows: readonly Row[]): Row[] => rows.filter((row) => row.counted !== false);
const charsOf = (rows: readonly Row[]): number => rows.reduce((sum, row) => sum + row.chars, 0);

/**
 * Tells whether the rule loader's hook ran at session start. The loader's rules reach a session only as that hook's text: once
 * it ran, each store rule is already inside its rows, so the rule row stays in the map uncounted and is no overlap with the
 * text that sent it (a native rule, or any other hook repeating a rule, is still counted and flagged).
 */
export const isLoaderSent = (rows: readonly Row[]): boolean => rows.some((row) => row.hook && row.source === LOADER && isStart(row) && row.chars > 0);

/** The rows with the loader's own rules left out of the count, where its hook sent them. */
export function withLoaderRules(rows: readonly Row[]): Row[]
{
    if (!isLoaderSent(rows)) return [...rows];
    return rows.map((row) => (row.loader && isStart(row) ? { ...row, counted: false, note: `pathless rule - sent by ${LOADER}, counted in its rows` } : row));
}

/** Flags each hook text that repeats a rule or a memory file: it is paid twice. */
export function overlapFlags(injections: readonly Injection[], loaderSent: boolean): Flag[]
{
    const isHook = (home: string): boolean => home.startsWith('hook:');
    if (!injections.some((injection) => isHook(injection.path))) return [];
    const loaderRules = new Set(injections.filter((injection) => injection.loader).map((injection) => injection.path));
    const byLoader = (home: string): boolean => (isHook(home) ? home.includes(`:${LOADER}:`) : loaderRules.has(home));
    return findDuplicates({ files: injections.map(({ path, text }) => ({ path, text })), registry: {} }).flatMap((found) =>
    {
        const homes = found.homes.map((home) => home.file);
        if (!homes.some(isHook) || homes.every(isHook) || (loaderSent && homes.every(byLoader))) return [];
        return [{ kind: 'injection-overlap', detail: `${homes.join(' and ')} share '${(found.homes[0]?.text ?? '').slice(0, OVERLAP_SHOWN)}' (score ${found.score.toFixed(2)})` }];
    });
}

// One turn is one prompt's injection, one dispatch is the biggest seat plus what every dispatch is injected;
// summing the samples or the seats would state a cost no session pays.
function pointChars(rows: readonly Row[], point: string): number
{
    const here = rows.filter((row) => row.loadPoint === point);
    const biggest = (sizes: Iterable<number>): number => Math.max(0, ...sizes);
    if (point === 'per-turn') return biggest([...groupsOf(here.filter((row) => row.hook), (row) => row.run || '').values()].map(charsOf));
    if (point === 'seat-dispatch') return biggest(here.filter((row) => row.seat).map((row) => row.chars)) + charsOf(counted(here).filter((row) => row.hook));
    return charsOf(counted(here));
}

/**
 * Adds the map up.
 * @param rows - Its rows, the loader's rules already left out of the count.
 * @param left - The entries the two listings left out.
 * @param options - The window in tokens and the listing's fraction of it; with no fraction no budget is computed.
 * @param alwaysOnCap - Lint check 33's cap, null where it could not be read.
 * @returns The totals.
 */
export function totalsOf(rows: readonly Row[], left: { manualOnly: number; denied: number }, options: SurfaceOptions, alwaysOnCap: number | null): Totals
{
    const listing = (kind: Row['listing']): { chars: number; entries: number } =>
    {
        const entries = rows.filter((row) => row.listing === kind);
        return { chars: charsOf(entries), entries: entries.length };
    };
    const skills = listing('skill');
    const window = Number(options.window) || DEFAULT_WINDOW;
    const fraction = Number(options.listingFraction) || 0;
    const budget = fraction ? Math.floor(window * fraction * CHARS_PER_TOKEN) : null;
    const status = budget === null ? 'not computed' : skills.chars > budget ? 'over' : skills.chars === budget ? 'at' : 'within';
    const byOwner: Record<string, number> = {};
    for (const row of counted(rows).filter(isStart)) byOwner[row.owner] = (byOwner[row.owner] || 0) + row.chars;
    return {
        perLoadPoint: Object.fromEntries(LOAD_POINTS.map((point) => [point, pointChars(rows, point)])), sessionStartByOwner: byOwner,
        skillListing: { ...skills, manualOnly: left.manualOnly, budget, status }, agentListing: { ...listing('agent'), denied: left.denied },
        alwaysOnCap, window,
    };
}

/** The flag of a skill listing over its budget, and the line about what the budget holds besides. */
export function budgetFindings({ skillListing, window }: Totals, options: SurfaceOptions): { flags: Flag[]; notMeasured: string[] }
{
    const { chars, budget, status } = skillListing;
    if (budget === null) return { flags: [], notMeasured: [] };
    const over = { kind: 'listing-budget', detail: `skill listing ${chars} chars is over the ${budget} budget (${Number(options.listingFraction)} of a ${window}-token window, four chars a token) - the least-used descriptions are dropped whole` };
    // The harness lists its own bundled skills inside the same budget, and no file here holds them.
    const besides = `Claude Code's own bundled skills share the ${budget}-char listing budget and are not counted - '${status}' is the stack's and its plugins' share alone (/doctor estimates the whole listing)`;
    return { flags: chars > budget ? [over] : [], notMeasured: [besides] };
}
