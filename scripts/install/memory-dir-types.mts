// The shapes of docs memory (install/memory-dir.mts, install/memory-dir-steps.mts).
export type Env = NodeJS.ProcessEnv;

export interface StaleLocal { file: string; rootFile: string; rootSets: boolean }

export interface MemoryCtx
{
    configDir: string;
    projectRoot: string;
    claudeDir: string;
    platform?: string | undefined;
    log(line: string): void;
    note(line: string): void;
    args: { memory?: string | undefined; memoryCopy?: boolean | undefined; docsVersioning?: unknown };
    ledger?: { settings?: Record<string, Record<string, string> | undefined> } | undefined;
    memoryFrom?: string[] | null | undefined;
    memoryAsked?: string | null | undefined;
    memoryRefused?: boolean | undefined;
    memoryDirRow?: string | null | undefined;
    docsRootPending?: boolean | undefined;
    docsVersioningMode?: string | undefined;
    heldUnread?: { name: string } | null | undefined;
}

export type CopyCtx = Pick<MemoryCtx, 'configDir' | 'projectRoot' | 'platform' | 'memoryFrom' | 'log'>;

export type SettingsData = Record<string, unknown>;
export type LocalFile = { state: 'absent' | 'garbage'; data: null; text?: undefined } | { state: 'ok'; data: SettingsData; text: string }
interface Refusal { why: string; text: string }
interface Share { member: string; dir: string }

export type RowCtx = Pick<MemoryCtx, 'configDir' | 'projectRoot'>;

export interface RowDecision { skip?: true; unread?: string; mode?: string; share?: Share | null; refusal?: Refusal }
export type WarnUnignored = (ctx: MemoryCtx, file: string) => void;
