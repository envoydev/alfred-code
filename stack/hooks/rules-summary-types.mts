// installer-managed - update overwrites local edits; put project policy in a separate hook file.
//
// rules-summary-types.mts - the shapes of the native rules summary: a count of rules, a level that holds some, and a file tool's payload.
// Types only; nothing here runs.
import type path from 'node:path';

export type Env = Record<string, string | undefined>;
export type PathModule = Pick<typeof path, 'relative' | 'sep' | 'isAbsolute'>;
export interface RuleCounts { always: number; scoped: number }
export interface RuleLevel extends RuleCounts { root: string; name: string }
export interface ToolInput { cwd?: string; session_id?: string; agent_id?: string; tool_name?: string; tool_input?: { file_path?: string; notebook_path?: string } }
