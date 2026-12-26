// The shapes of the suite helper: a hook run as a suite holds it, what the hook answered, and the folders a suite gets.

/** What a hook decided: 0 a pass, 2 a block by exit code, else the word it put on stdout. */
export type Verdict = 0 | 2 | 'ask' | 'deny';

/** A hook run: a spawnSync result carries `status`, a dispatcher's result `code`. */
export interface HookRun { status?: number | null; code?: number | null; stdout?: unknown; stderr?: unknown }

export interface HookOutput { permissionDecision?: unknown; additionalContext?: unknown; permissionDecisionReason?: unknown; updatedInput?: unknown }

/** What legacyBlock hands back for an ask or a deny: the caller's own run, with exit 2 and both streams text. */
export type LegacyBlocked<R extends HookRun> = Omit<R, 'status' | 'stdout' | 'stderr'> & { status: number; stdout: string; stderr: string };

export interface SuiteFolders { project: string; tmp: string | null }

/** The field Claude Code writes on an ask's answer row, naming who answered; empty on an older client's row. */
export interface AnswerField { permissionDecision?: { decision: string; source: string; grantScope: string; reasonCode: string } }
