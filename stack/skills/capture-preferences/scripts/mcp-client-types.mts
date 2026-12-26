// mcp-client-types.mts - the shapes of one MCP exchange: a registration as stored, how a command is started, the raw answers and what a listing gives back.
import type { ChildProcessWithoutNullStreams, SpawnOptions } from 'node:child_process';

export type Env = Record<string, string | undefined>;
type StartFn = (bin: string, argv: string[], opts: SpawnOptions) => ChildProcessWithoutNullStreams;
export type CommandPlan = { cmd: string; args: string[]; opts: SpawnOptions } | { why: string };
export interface ToolInfo
{
    name: string;
    readOnly: boolean | null;
    destructive: boolean | null;
    target: string | null;
}
export type ListResult = { ok: true; tools: ToolInfo[] } | { ok: false; why: string };
export interface RawTool
{
    name: string;
    annotations?: Record<string, unknown> | null;
    inputSchema?: ToolSchema | null;
}
export interface ToolSchema
{
    properties?: Record<string, { type?: unknown } | undefined>;
    required?: unknown;
}
export interface RpcMessage
{
    id?: unknown;
    result?: { tools?: unknown } | null;
}
export interface StdioOptions
{
    env?: NodeJS.ProcessEnv;
    cwd?: string;
    timeoutMs?: number;
    spawn?: StartFn;
}
export interface ServerOptions
{
    env?: Env;
    pluginRoot?: string | null;
    timeoutMs?: number;
    spawn?: StartFn;
}
export interface ServerDef
{
    type?: unknown;
    url?: unknown;
    command?: unknown;
    args?: unknown;
    env?: unknown;
    headers?: unknown;
    cwd?: unknown;
}
