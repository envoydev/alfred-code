// One row of the pins file: kept as committed, or resolved through the seams `main` holds. It opens nothing itself.
import { END_OF_DAY, NAVIGATION, NPM } from './constants.mts';
import { navigationGate } from './gate.mts';
import type { Deps, Gate, PackageSpec, PinRow, PinsFile, Resolved } from './types.mts';
import { ownDay, pythonFor } from './versions.mts';

const packageOf = ({ package: name, registry, spelling }: PackageSpec): Pick<PinRow, 'package' | 'registry' | 'spelling'> => ({ package: name, registry, spelling });
const shown = (version: string | null): string => version || 'unpinned';

/** The row of a server `--only` did not name: its committed pin, day and advisories. */
export function keptRow(spec: PackageSpec, kept: PinRow | undefined): PinRow
{
    return { ...packageOf(spec), version: kept ? kept.version : null, ...ownDay(spec, kept), ...(kept?.advisories ? { advisories: kept.advisories } : {}) };
}

function moveLine(name: string, was: string | null, now: string | null, gate: Gate | null): string
{
    if (!now) return `  ${name}: NOT CHECKED (registry unreachable) - keeping ${shown(was)}`;
    if (now === was) return `  ${name}: ${now} (unchanged)`;
    const move = `  ${name}: ${shown(was)} -> ${now}`;
    if (gate === null) return move;
    return gate.ok ? `${move} (${gate.note})` : `${move} REFUSED - ${gate.why}`;
}

// The row with its tree's advisories, and the report line. A tree that cannot be audited keeps the counts of the same version.
function audited(name: string, row: PinRow, version: string, had: PinRow | undefined, sharedDay: string | null, deps: Deps): { row: PinRow; line: string }
{
    const audit = deps.npmAudit(row.package, version, `${row.refreshed || sharedDay || deps.today()}${END_OF_DAY}`);
    if (audit)
    {
        return { row: { ...row, advisories: { checked: deps.today(), ...audit } },
            line: `  ${name}: npm audit ${row.package}@${version}: ${audit.critical} critical, ${audit.high} high of ${audit.total} (report only)` };
    }
    const keeps = had?.version === version && had.advisories;
    return { row: keeps ? { ...row, advisories: had.advisories } : row, line: `  ${name}: npm audit NOT CHECKED` };
}

/**
 * Asks the registry for one server's newest version and judges the move.
 * @param recordedContext - the navigation adapter row's `upstream` record, read only for a navigation move.
 */
export function resolvedRow(name: string, spec: PackageSpec, current: PinsFile, deps: Deps, recordedContext: () => string): Resolved
{
    const had = current.pins?.[name];
    const was = had?.version || null;
    const now = spec.registry === NPM ? deps.npmLatest(spec.package) : deps.pypiLatest(spec.package, pythonFor(name));
    const gate = name === NAVIGATION && now && now !== was ? navigationGate(now, recordedContext(), deps.upstreamContext) : null;
    const refused = gate !== null && !gate.ok;
    // Unreachable keeps the committed pin: a refresh run on a plane must not unpin the stack.
    const version = refused ? was : now || was;
    const row: PinRow = { ...packageOf(spec), version, ...ownDay(spec, now ? { refreshed: deps.today() } : had) };
    const line = moveLine(name, was, now, gate);
    if (spec.registry !== NPM || !version) return { row, lines: [line], refused };
    const checked = audited(name, row, version, had, current.refreshed, deps);
    return { row: checked.row, lines: [line, checked.line], refused };
}
