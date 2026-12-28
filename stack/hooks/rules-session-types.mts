// installer-managed - update overwrites local edits; put project policy in a separate hook file.
//
// rules-session-types.mts - the shapes the rule loader and its parts share: a rule, a part, a holder of rules and the hook payload.
// Types only; nothing here runs.

// A rule as the loader sends it.
export interface Rule
{
    name: string;
    rel: string;
    text: string;
    globs?: string[];
    lines?: string[];
    note?: string;
}
export interface LoadedRule extends Rule { file: string; root: string; globs: string[] }
export interface Block { rel: string; name?: string; text: string }
export interface Packed { blocks: Block[]; own: boolean; used: number }
export interface Holder { root: string; ignores: { category: string; name: string }[]; kept?: string[] }
export interface RuleSet { project: string | null; hasStore: boolean; always: LoadedRule[]; scoped: LoadedRule[]; natives: string[]; notes: string[]; holders?: Holder[] }
// The rule of one name that won over the holders' stores, and how far its holder stands above the project.
export interface FoundRule { name: string; file: string; rel: string; root: string; depth: number }
// What rulesFor reads of the prelude: the installer hands in a stub of these two.
export interface Prelude { checkoutsOf: (start: string) => string[]; INSTALL_RECORDS: string[][] }
// hook-prelude.mts as its own module type: rulesFor needs only its Prelude part, so the installer can hand in a stub.
export type HookPrelude = typeof import('./hook-prelude.mts');
// The members of the SessionStart, SubagentStart and PreToolUse payloads the loader reads.
export interface HookPayload
{
    hook_event_name?: string;
    agent_type?: string;
    agent_id?: string;
    cwd?: string;
    conversation_id?: string;
    session_id?: string;
    source?: string;
}
