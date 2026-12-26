// The shapes the plugin layer passes between its parts.

export type EnvMap = Record<string, string | undefined>;
export type LedgerEnv = Record<string, string>;
export type Logger = (line: string) => void;
export type Cli = (args: string[], options?: { quiet?: boolean, expect?: string | RegExp } | undefined) => unknown;
export type IsOn = (spec: string, scope: string | undefined) => boolean | undefined;
export type Release = { market?: string | undefined, version?: string | undefined };
export type RouteFlags = { hooks?: boolean | undefined, skills?: boolean | undefined };
export type PluginRow = { name: string, marketplace?: string | undefined, version?: string | undefined, scope?: string | undefined, enabled?: boolean | undefined };
/** A row that names its scope. */
export type ScopedRow = PluginRow & { scope: string };
export type ListedRow = { name: string, marketplace: string, version: string, scope: string, enabled: boolean };
export type RetiredRow = { name?: string | undefined, marketplace?: string | undefined, retiredIn?: string | undefined, addBack?: string | undefined };
export type MarketplaceRow = { name?: string | undefined, installLocation?: string | undefined, path?: string | undefined };
export type Floor = { version: string, advisories?: string[] | undefined, severity?: string | undefined, why?: string | undefined };
export type StoodDown = { scope: string, spec: string };
