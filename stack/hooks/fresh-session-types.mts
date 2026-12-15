// fresh-session-types.mts - the types of fresh-session.mts and its parts.
export type Payload = { transcript_path?: string | undefined, cwd?: string | undefined, session_id?: string | undefined };
export type Usage = { cache_read_input_tokens?: number | undefined, cache_creation_input_tokens?: number | undefined, input_tokens?: number | undefined, cache_creation?: { ephemeral_1h_input_tokens?: unknown, ephemeral_5m_input_tokens?: unknown } | null | undefined };
export type Row = { type?: string | undefined, subtype?: string | undefined, timestamp?: string | undefined, isSidechain?: boolean | undefined, isMeta?: boolean | undefined, message?: { model?: string | undefined, content?: unknown, usage?: Usage | null | undefined } | undefined, compactMetadata?: { durationMs?: unknown, preTokens?: unknown, trigger?: unknown } | undefined, toolUseResult?: unknown };
export type Block = { type?: unknown, content?: unknown, text?: unknown, tool_use_id?: string | undefined, id?: string | undefined, name?: string | undefined, input?: unknown };
export type Point = { at?: string | undefined, session?: string | undefined, model?: string | undefined, tokens?: unknown, cleared?: boolean | undefined, started?: string | undefined, held?: boolean | undefined, settled?: boolean | undefined };
export type Boundary = { at: number, durationMs: number, preTokens: number, trigger: unknown };
export type SavedModel = { model?: unknown, at?: string | undefined };
export type CompactWindow = { n: number, source: string, mtimeMs: number | null };
export type IgnoredWindow = { configured: number, seen: number, source: string };
export type TriggerWhy = { at: number | null, tierAt: number, tiered: boolean, by: string | null, n: number | null };
export type Ttl = { ttl: '1h' | '5m', ttlFrom: string, version: string | null };
export type Verdict = { pays: boolean, ttl: '1h' | '5m', ttlFrom: string, version: string | null, readRate: number, writeRate: number, floor: number | null, resumeRead: number, readShare: number | null, payback: number, breakEven: number | null, unmeasured: boolean };
export type TierKey = 'ALFRED_CODE_CONTEXT_WINDOW_FOR_1M' | 'ALFRED_CODE_CONTEXT_WINDOW_FOR_300K' | 'ALFRED_CODE_CONTEXT_WINDOW_FOR_200K';
export type Env = Record<string, string | undefined>;
