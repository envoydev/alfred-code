// lsp-coverage-types.mts - the shapes of the language-server check: a declared server, an install record, the scan of a project and the result kept on disk.
import type { spawnSync } from 'node:child_process';

interface LspServer
{
    command?: unknown;
    extensionToLanguage?: Record<string, unknown> | null;
}
export type LspServerMap = Record<string, LspServer | null>;
export interface Manifest
{
    name?: unknown;
    plugins?: (Manifest | null)[];
    lspServers?: unknown;
}
export interface InstallRecord
{
    installPath?: string;
    projectPath?: string;
}
export interface DeclaredServer
{
    command: string;
    exts: string[];
}
export interface PluginServer extends DeclaredServer
{
    plugin: string;
    root: string;
}
export interface CoverageServer
{
    plugin: string;
    command: string;
    onPath: boolean;
    exts: string[];
}
interface MissingServer
{
    plugin: string;
    command: string;
}
export interface Coverage
{
    version?: number;
    checked?: string;
    servers: CoverageServer[];
    covered: string[];
    missing?: MissingServer[];
    settled?: boolean;
    why?: string | null;
}
export interface ScanOptions
{
    projectRoot: string;
    spawn?: typeof spawnSync;
    walkCap?: number;
}
export interface CoverageOptions extends ScanOptions
{
    env?: NodeJS.ProcessEnv;
    enabled?: Map<string, boolean> | null | undefined;
    platform?: string;
}
export interface ScanResult
{
    exts: Set<string>;
    files: number;
    capped: boolean;
}
