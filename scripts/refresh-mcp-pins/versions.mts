// Which release a pin may take: the Python specifiers, the version order and the cut-off days. Pure.
import { DAY, END_OF_DAY, FINAL_RELEASE, NPM, PYTHON, PYTHON_CLAUSE, SERVER_PYTHON } from './constants.mts';
import type { PackageSpec, PypiJson } from './types.mts';

const partsOf = (version: string): number[] => version.split('.').map((part) => Number.parseInt(part, 10) || 0);
const firstParts = (version: string, count: number): string => partsOf(version).slice(0, count).join('.');

// Below zero where `first` is the older version; a missing part counts as 0.
function compareVersions(first: string, second: string): number
{
    const [left, right] = [partsOf(first), partsOf(second)];
    const at = Array.from({ length: Math.max(left.length, right.length) }, (_, index) => index).find((index) => (left[index] || 0) !== (right[index] || 0));
    return at === undefined ? 0 : (left[at] || 0) - (right[at] || 0);
}

function clauseAdmits(clause: string, python: string): boolean
{
    const match = PYTHON_CLAUSE.exec(clause);
    if (!match) return true;
    const [, operator = '', wanted = '', star] = match;
    const size = partsOf(wanted).length;
    const order = compareVersions(star ? firstParts(python, size) : python, wanted);
    switch (operator)
    {
        case '>=': return order >= 0;
        case '>': return order > 0;
        case '<=': return order <= 0;
        case '<': return order < 0;
        case '==': return order === 0;
        case '!=': return order !== 0;
        // `~=3.10` is 3.10 or later with the same parts before the last.
        default: return order >= 0 && compareVersions(firstParts(python, size - 1), firstParts(wanted, size - 1)) === 0;
    }
}

/**
 * Does a `requires_python` specifier admit this Python? `x.y` against the clauses PyPI carries (>=, >, <, <=, ==, !=, ~=, a
 * trailing .* on == / !=). A clause it cannot read admits - the launch says so.
 */
export const admits = (specifier: string | null | undefined, python: string): boolean =>
    (specifier || '').split(',').map((clause) => clause.trim()).filter(Boolean).every((clause) => clauseAdmits(clause, python));

/** The interpreter a uvx server starts on, so the one its pin is resolved against. */
export const pythonFor = (server: string): string => SERVER_PYTHON[server] || PYTHON;

/**
 * The newest FINAL release, not yanked, that the server's pinned Python can install: a pin past the floor of the interpreter
 * pythonFor names fails at launch. Null when no release qualifies: the row keeps its committed pin.
 */
export function newestFor(json: PypiJson | null | undefined, python: string): string | null
{
    const installable = Object.entries(json?.releases || {})
        .filter(([version, files]) => FINAL_RELEASE.test(version) && files.length && files.every((file) => !file.yanked) && admits(files[0]?.requires_python, python))
        .map(([version]) => version);
    return installable.sort(compareVersions).at(-1) ?? null;
}

/** The dependency cut-off of a day; '' for a missing or malformed one. */
export const cutoffOf = (day: string | null | undefined): string => (DAY.test(day || '') ? `${day}${END_OF_DAY}` : '');

/** An npm row's own cut-off day: `{ refreshed }` where `row` holds a day, else nothing. A PyPI row has none. */
export const ownDay = (spec: PackageSpec, row: { refreshed?: string | undefined } | null | undefined): { refreshed?: string | undefined } =>
    (spec.registry === NPM && DAY.test(row?.refreshed || '') ? { refreshed: row?.refreshed } : {});
