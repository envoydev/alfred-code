// The shapes of the MCP name checks: a file they read, and the rows of the manifests they take the names from.

export interface SweepFile { file: string; text: string }
export interface Manifest { renamed?: { mcps?: Record<string, string> }; retired?: { mcps?: string[] } }
export interface PluginEntry { name: string; mcpServers?: Record<string, unknown> }
export interface RetiredPlugin { name: string; retiredIn?: string }
// What a check does with one line: its file, its number from 1, its text, and whether it sits in the file's frontmatter.
export type LineReader = (file: string, lineNumber: number, line: string, inFrontmatter: boolean) => void;
