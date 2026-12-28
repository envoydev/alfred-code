// What the catalog's signals find in a project: the packages its manifests name and the first hit of each entry. Pure - the
// file texts come through the `FileSource` a caller hands in.
import path from 'node:path';
import { relPosix } from '../core/paths.mts';
import { PACKAGE_FILE } from '../core/file-names.mts';
import { BUILD_PROPS, CSPROJ_SUFFIX } from '../scan-evidence-stacks/constants.mts';
import { countsFor } from '../scan-evidence-stacks/csproj.mts';
import { ANY_FOLDER, FIRST_NUMBER, INCLUDE_ATTR, LAYERS, PACKAGES_PROPS, PACKAGE_REFERENCE, PACKAGE_SECTIONS, REGEX_SIGNS, VERSION_ATTR } from './constants.mts';
import type { Catalog, Declared, Entry, FileSource, Found, Judgment, VersionConflict } from './types.mts';

// A trailing '.' (NuGet namespace) or '/' (npm scope) marks a prefix; anything else is exact.
function matchesPackage(signal: string, pkg: string): boolean
{
    return signal.endsWith('.') || signal.endsWith('/') ? pkg.startsWith(signal) : pkg === signal;
}

// Basename glob with '*' only (the catalog's file/content globs are basename patterns).
function basenameMatches(glob: string, file: string): boolean
{
    const pattern = glob.replace(ANY_FOLDER, '');
    const re = new RegExp(`^${pattern.split('*').map(s => s.replace(REGEX_SIGNS, '\\$&')).join('.*')}$`);
    return re.test(path.basename(file));
}

function isDotnetManifest(file: string): boolean
{
    const base = path.basename(file);
    return base.endsWith(CSPROJ_SUFFIX) || base === BUILD_PROPS || base === PACKAGES_PROPS;
}

function dotnetPackages(text: string, rel: string): Declared[]
{
    return [...text.matchAll(PACKAGE_REFERENCE)].flatMap(([tag]) =>
    {
        const pkg = INCLUDE_ATTR.exec(tag)?.[1];
        return pkg === undefined ? [] : [{ pkg, rel, version: VERSION_ATTR.exec(tag)?.[1] }];
    });
}

function npmPackages(text: string, rel: string): Declared[]
{
    let json: Record<string, object | undefined> | null;
    try { json = JSON.parse(text); }
    catch { return []; }
    return PACKAGE_SECTIONS.flatMap((section) => Object.entries(json?.[section] || {}).map(([pkg, version]) => ({ pkg, rel, version })));
}

/**
 * Lists the packages every manifest names, in file order: the first catalog match wins, so the order is part of the answer.
 * @param root - The scanned root, which each `rel` starts from.
 * @param files - The walked files, as absolute paths.
 * @param source - The reader of their texts.
 * @returns One row per named package; a manifest that cannot be read or parsed names none.
 */
export function collectPackages(root: string, files: readonly string[], source: FileSource): Declared[]
{
    return files.flatMap((file) =>
    {
        const read = isDotnetManifest(file) ? dotnetPackages : path.basename(file) === PACKAGE_FILE ? npmPackages : null;
        const text = read && source.read(file);
        return read && text ? read(text, relPosix(root, file)) : [];
    });
}

// A catalog regex that does not compile must not take the whole scan down with a stack trace (the
// lint checks names and labels, not regex syntax): it is named to `warn` and that one signal is skipped.
function safeRegex(regex: string, where: string, warn: (line: string) => void): RegExp | null
{
    try { return new RegExp(regex); }
    catch (error) { warn(`scan-evidence: skipping ${where} - invalid regex /${regex}/ (${error instanceof Error ? error.message : String(error)})`); return null; }
}

/**
 * Finds what in the project speaks for each entry of the catalog, the signal kinds tried in the order of `SIGNAL_KINDS`.
 * @param catalog - The signal definitions, by layer and name.
 * @param project - The root, its walked files and the manifests that belong to test projects.
 * @param source - The reader of the file texts.
 * @param warn - Takes the line that names a signal whose pattern does not compile.
 * @returns The first hit per entry: '<package> in <file>', '<file> present' or '<label> in <file>'.
 */
export function findSignals(catalog: Catalog, project: { root: string; files: readonly string[]; testRels: ReadonlySet<string> }, source: FileSource, warn: (line: string) => void): Found
{
    const { root, files, testRels } = project;
    const packages = collectPackages(root, files, source);
    const manifests = files.filter(isDotnetManifest);
    const holds = (file: string, re: RegExp): boolean => { const text = source.read(file); return text !== null && re.test(text); };
    const hitOf = (entry: Entry, where: string): string | null =>
    {
        for (const signal of entry.packages || [])
        {
            const declared = packages.find(row => matchesPackage(signal, row.pkg) && countsFor(entry, row.rel, testRels));
            if (declared) return `${declared.pkg} in ${declared.rel}`;
        }
        for (const glob of entry.files || [])
        {
            const file = files.find(candidate => basenameMatches(glob, candidate));
            if (file) return `${relPosix(root, file)} present`;
        }
        for (const check of entry.csprojContent || [])
        {
            const re = safeRegex(check.regex, `${where} csprojContent`, warn);
            const file = re && manifests.find(candidate => holds(candidate, re));
            if (file) return `${check.label || check.regex} in ${relPosix(root, file)}`;
        }
        for (const check of entry.content || [])
        {
            const re = safeRegex(check.regex, `${where} content`, warn);
            const file = re && files.find(candidate => basenameMatches(check.glob, candidate) && holds(candidate, re));
            if (file) return `${check.label || check.regex} in ${relPosix(root, file)}`;
        }
        return null;
    };
    const found: Found = { skills: {}, mcps: {}, plugins: {} };
    for (const layer of LAYERS)
    {
        for (const [name, entry] of Object.entries(catalog[layer] || {}))
        {
            const hit = hitOf(entry, `${layer} ${name}`);
            if (hit) found[layer][name] = hit;
        }
    }
    return found;
}

/**
 * Reads the major out of a version or a range ('^16.2.0' gives 16).
 * @param version - What a manifest declares.
 * @returns The first integer, or null where there is none.
 */
export function majorOf(version: unknown): number | null
{
    const match = FIRST_NUMBER.exec(String(version || ''));
    return match ? parseInt(match[0], 10) : null;
}

/**
 * Finds the judgment catalog's items whose guidance targets a newer major than the project runs.
 * @param packages - What the project's manifests name.
 * @param judgment - The judgment catalog.
 * @returns One row per item in conflict; a package with no version found makes no claim.
 */
export function versionConflicts(packages: readonly Declared[], judgment: Judgment): VersionConflict[]
{
    return (judgment.versionConflicts || []).flatMap((rule) =>
    {
        const declared = packages.find(row => row.pkg === rule.package && majorOf(row.version) !== null);
        const major = declared ? majorOf(declared.version) : null;
        if (!declared || major === null || major >= parseInt(rule.below, 10)) return [];
        return [{ item: rule.item, package: rule.package, version: declared.version, below: rule.below, conflict: rule.conflict, survives: rule.survives, rel: declared.rel }];
    });
}
