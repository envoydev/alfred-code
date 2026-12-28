// transcript-view-types.mts - the shapes the parts of transcript-view-command.mts share: a transcript's rows, the analyzer's report and what a pack is built from.

// One transcript row is one JSONL line; these state the members this reader reads (the file is data, so each is optional).
export interface ToolInput
{
    questions?: { question?: string; options?: ({ label?: string } | null)[] }[];
    skill?: string;
    args?: string;
    subagent_type?: string;
    model?: string;
    description?: string;
    command?: string;
    file_path?: string;
    path?: string;
    pattern?: string;
    url?: string;
    query?: string;
}
export interface Block
{
    type?: string;
    text?: string;
    name?: string;
    id?: string;
    input?: ToolInput;
    tool_use_id?: string;
    is_error?: boolean;
    content?: string | (Block | null)[];
}
export interface Entry
{
    type?: string;
    isMeta?: boolean;
    timestamp?: string;
    subtype?: string;
    content?: unknown;
    message?: {
        content?: string | Block[];
        usage?: { input_tokens?: number; cache_read_input_tokens?: number; cache_creation_input_tokens?: number };
    };
}
export interface Row
{
    L: number;
    o: Entry;
}
interface Spike
{
    ts?: string;
    delta?: number;
    ctx?: number;
    causes?: string;
}
interface Efficiency
{
    cacheMissAt?: ({ ts?: string; recached?: number } | null)[];
    unverifiedGreenClaims?: (string | { ts?: string } | null)[];
    commitsUnchecked?: (string | { ts?: string } | null)[];
    compactionRereads?: ({ ts?: string; files?: number; chars?: number } | null)[];
}
export interface UsageReport
{
    main?: {
        spikes?: Spike[];
        efficiency?: Efficiency;
        topResults?: ({ ts?: string; name?: string; label?: string; chars?: number; error?: boolean } | null)[];
    };
}
export interface Moment
{
    kind: string;
    ts: string;
    detail: string;
}
// A seat's transcript beside the session's: `who` leads each of its rows in the pack.
export interface Seat
{
    who: string;
    rows: Row[];
}
export interface PackInput
{
    name: string;
    rows: Row[];
    usage: UsageReport | null;
    seats: Seat[];
    max: number;
}
