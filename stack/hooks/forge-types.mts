import type { Cmd, CommandWord, Parsed } from './shell-writes.mts';

// The shapes the forge classifier reads and builds. A forge result is what `classify` and the shell, API and MCP routes return.
export type Dict = Record<string, unknown>;
export type Strength = 'known' | 'unknown';
export type Transport = 'shell' | 'api' | 'mcp';
export interface ForgeResult
{
  concept: string;
  strength: Strength;
  transport: Transport;
  change: string | null;
  ref: string | null;
  head: string | null;
  branch: string | null;
  why: string;
  armed?: boolean;
  isUnmade?: boolean;
  at?: number;
  end?: number;
}
export interface Lexicon
{
  [key: string]: unknown;
  nouns?: Record<string, string[]>;
  groups?: string[];
  verbs?: Record<string, string[]>;
  shellVerbs?: Record<string, Record<string, string[]>>;
  watchFlags?: string[];
  mergeFlags?: string[];
  armWords?: string[];
  selectors?: string[];
  changeKeys?: string[];
  refKeys?: string[];
  tagKeys?: string[];
  headKeys?: string[];
  forgeServerWords?: string[];
  apiCommands?: string[];
  interpreters?: string[];
  requestCalls?: string[];
  paths?: { re: string; concept: string }[];
  hints?: { kinds?: Record<string, string>; mcpLaunch?: string[]; clis?: Record<string, string>; install?: Record<string, { how?: string; brew?: string; after?: string[] }> };
  notice?: string | null;
}
export interface Verb { cls: string; word: string }
export type Nouns = Record<string, string | undefined>;
export interface Compiled
{
  lex: Lexicon;
  nounOf: Map<string, string>;
  verbOf: Map<string, string>;
  paths: { re: RegExp; concept: string }[];
  groups: Set<string>;
  selectors: Set<string>;
  watchFlags: Set<string>;
  mergeFlags: Set<string>;
  armWords: Set<string>;
  apiCommands: Set<string>;
  interpreters: Set<string>;
  requestCall: RegExp;
  forgeServer: RegExp;
}
// `unmadeFile`: all that is unread is this curl config, not there yet, and the command line sends and names nothing itself.
export interface ApiCall { method?: unknown; url?: unknown; body?: unknown; bodyHidden?: boolean; unread?: string; unmadeFile?: string; others?: string[] }
export interface CurlConfig { words?: string[]; why?: string; isUnmade?: boolean }
export type ShellCmd = Cmd;
export type ShellWord = CommandWord;
export interface ShellRead { command: string; parsed?: Parsed | null; callDir?(call: { at: number, dirs: string[] }): string | null | undefined }
export type ShellResults = ForgeResult[] & { command?: string };
export interface Fed { cmd: ShellCmd; at: number; text: string }
export interface McpOptions { forgeServers?: string[] | undefined; cwd?: string | undefined }
export interface ClassifyOptions { lexicon?: Lexicon; forgeServers?: string[]; parsed?: ShellRead['parsed'] }
export interface ClassifyPayload { tool_name?: unknown; tool_input?: Dict; mcp_server?: { name?: string; source?: string } | null; cwd?: string }
export interface ToolAdapters { types?: Record<string, { jobs?: Record<string, unknown>; tools?: unknown[] }> }
export interface LsRemote { ok: boolean; refs: Map<string, string>; reason: string | null }
export interface UnseenHeadInput { cwd: string; change?: unknown; sha?: string | null; branch?: unknown; receiptHead?: unknown }
// Each returns the value to take, or undefined once it has named why not.
export type OpenKey = (k: string, v: unknown, at: string, dropped: string[]) => unknown;
