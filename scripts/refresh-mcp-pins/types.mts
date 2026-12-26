// The shapes of the pin refresh (scripts/refresh-mcp-pins/).

/** One package of the catalog: `registry` is how to ask, `spelling` the form its pin takes in the server's command line. */
export interface PackageSpec
{
    registry: 'npm' | 'pypi';
    package: string;
    spelling: string;
}
export interface Advisories
{
    checked?: string;
    critical: number;
    high: number;
    total: number;
}

/** One server's row of meta/mcp-pins.json. */
export interface PinRow
{
    package: string;
    registry: string;
    spelling: string;
    version: string | null;
    refreshed?: string | undefined;
    advisories?: Advisories | undefined;
}
export type Pins = Record<string, PinRow>;
export interface PinsFile
{
    note?: string;
    refreshed: string | null;
    pins: Pins;
}
interface ServerTools
{
    version: string | null;
    tools: string[];
}
export type ToolLists = Record<string, ServerTools>;

interface ReleaseFile
{
    yanked?: boolean;
    requires_python?: string | null;
}
/** The part of PyPI's `/pypi/<package>/json` the refresh reads. */
export interface PypiJson
{
    info?: { version: string };
    releases?: Record<string, ReleaseFile[]>;
}
/** The part of PyPI's `/pypi/<package>/<version>/json` the refresh reads. */
export interface PypiRelease
{
    urls?: { packagetype: string; filename: string; url: string }[];
}

export type Gate = { ok: true; note?: string } | { ok: false; why: string };
export type WantsFile = (name: string) => boolean;
export type FileTexts = Record<string, string>;

/** What resolving one row gives: the row, its report lines and whether the gate refused its move. */
export interface Resolved
{
    row: PinRow;
    lines: string[];
    refused: boolean;
}

/** The seams `main` takes, each defaulting to the real thing. */
export interface Deps
{
    npmLatest: (pkg: string) => string | null;
    pypiLatest: (pkg: string, python?: string) => string | null;
    upstreamContext: (version: string) => string | null;
    listTools: (name: string, row: Pick<PinRow, 'version'> | null | undefined, options?: { cutoff?: string }) => Promise<string[] | null>;
    npmAudit: (pkg: string, version: string, before: string) => Advisories | null;
    log: (line: string) => void;
    pinsFile: string;
    toolsFile: string;
    adaptersFile: string;
    today: () => string;
}
