// A version as `node --version` or an nvm folder spells it ('v26.13.1', '26.13.1'), split into its numeric parts; a
// part that is not a number reads as NaN.
export function versionParts(version: unknown): number[]
{
    return String(version).trim().replace(/^v/, '').split('.').map(Number);
}

// Orders two part lists by major, minor and patch: below 0 when `a` is older, 0 when they are equal, above 0 when `a` is
// newer. A missing or unreadable part counts as 0.
export function compareParts(a: number[], b: number[]): number
{
    for (let i = 0; i < 3; i += 1) if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) - (b[i] || 0);
    return 0;
}

// Orders two version strings as compareParts orders their parts.
export function compareVersions(a: unknown, b: unknown): number
{
    return compareParts(versionParts(a), versionParts(b));
}
