interface JobRow { purpose?: unknown; default?: unknown }
interface TypeRow { pin: string; off?: unknown; jobs?: Record<string, unknown>; stack?: unknown; packages?: unknown; sources?: unknown; hosts?: unknown; edit?: unknown }
export interface AdapterMeta { builtins?: unknown; deferred?: unknown; jobs?: Record<string, JobRow>; types?: Record<string, TypeRow> }
interface PinnedServer { version?: string; tools?: string[] }
export interface PinnedTools { servers?: Record<string, PinnedServer> }
export interface JobOut { purpose: string; default?: string[] }
export interface TypeOut
{
    pin: string; stack: string[]; packages: string[]; sources: string[]; hosts: string[];
    jobs: Record<string, string[]>; edit: string[]; version: string | null; tools: string[];
}
export interface AdapterTable
{
    generatedBy: string; builtins: string[]; deferred: string[];
    jobs: Record<string, JobOut>; types: Record<string, TypeOut>;
}
