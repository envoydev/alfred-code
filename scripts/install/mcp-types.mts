// The shapes of the retired MCP servers' reading (install/mcp.mts, install/mcp-account.mts).
export type McpEntry = { url?: unknown, type?: unknown, command?: unknown, args?: unknown, env?: unknown, headers?: unknown };
export type Remote = { url?: string | undefined, header?: string | undefined };
export type HttpShape = { name?: string | undefined, kind: 'http', url: string, header: string };
export type StdioShape = { name?: string | undefined, kind: 'stdio', words: string[] };
export type HttpWant = { type: string, url: string, headers?: Record<string, string> };
export type StdioWant = { type: string, command: string, args: string[], env: Record<string, string> };
export type Matcher = { optional: boolean, re: RegExp };
export type BackupRow = { file: string, ms: number };
export type Renamed = Record<string, string>;
export type RetiredRow = { name?: string | undefined, retiredIn?: string | undefined, registration?: { url?: string | undefined, package?: string | undefined } | undefined };
export type Snapshot = { raw: string, data: unknown };
export type AccountFile = { mcpServers?: unknown, projects?: Record<string, { mcpServers?: unknown } | undefined> | undefined, firstStartTime?: unknown };
export type Registrations = { state: string, servers: Record<string, unknown>, file: string, entry?: boolean, started?: string };
