// The names a project's package.json files and dotnet tool manifests bring with them (scripts/agents-md-check/). Pure.
import { DEPENDENCY_FIELDS, WINDOWS_SHIM } from './constants.mts';
import { isObjectOrArray } from '../core/values.mts';

const keysOf = (value: unknown): string[] => (isObjectOrArray(value) ? Object.keys(value) : []);
const withoutScope = (name: string): string => name.split('/').pop() ?? '';

// Every package the manifests depend on: a backticked `driver.js` is that package, not a file.
export function packageNames(manifests: readonly unknown[]): Set<string>
{
    return new Set(manifests.filter(isObjectOrArray).flatMap((manifest) => DEPENDENCY_FIELDS.flatMap((field) => keysOf(manifest[field]))));
}

function binNames(manifest: Record<string, unknown>): string[]
{
    if (typeof manifest['bin'] === 'string' && manifest['name']) return [withoutScope(String(manifest['name']))];
    return keysOf(manifest['bin']);
}

function toolCommands(manifest: unknown): string[]
{
    if (!isObjectOrArray(manifest) || !isObjectOrArray(manifest['tools'])) return [];
    return Object.values(manifest['tools']).flatMap((tool) => (isObjectOrArray(tool) && Array.isArray(tool['commands']) ? tool['commands'].map(String) : []));
}

// The programs the project brings with it: every dependency and bin (a package's bin is usually its own name, the scope
// dropped), what npm linked beside them, and every command a dotnet tool manifest declares.
export function programNames(packages: readonly unknown[], toolManifests: readonly unknown[], linked: readonly string[]): Set<string>
{
    return new Set([
        ...linked.map((name) => name.replace(WINDOWS_SHIM, '')),
        ...[...packageNames(packages)].map(withoutScope),
        ...packages.filter(isObjectOrArray).flatMap(binNames),
        ...toolManifests.flatMap(toolCommands),
    ]);
}
