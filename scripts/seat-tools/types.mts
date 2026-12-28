// The shapes of the seats' generated tool lines.

/** A pinned server's tools, by role (meta/mcp-tools.json `servers`). */
export type Pins = Record<string, { tools?: string[]; version?: unknown } | undefined>;
/** What each seat holds in short form, in listing order (meta/seat-tools.json `seats`). */
export type Intent = Record<string, unknown[]>;
/** What one seat asks of one server: the named tools, or all of them with exceptions. */
export interface ServerIntent { tools: string[]; all: boolean; except: string[] }
/** One place in a seat's listing order: a built-in tool, or a server. */
export type Listed = { builtin: string } | { server: string; intent: ServerIntent };
/** A seat file's two generated values. */
export interface Lines { tools: string; disallowed: string }
/** The two values a seat's intent produces, and what kept it from producing them. */
export interface Generated extends Lines { errors: string[] }
/** The seats to read or write; a test hands in its own. */
export interface DriftOptions { intent?: Intent; pins?: Pins; dir?: string }
