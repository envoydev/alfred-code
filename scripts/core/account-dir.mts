// Where the account keeps its Claude Code files.
import os from 'node:os';
import path from 'node:path';

/** The account's config folder: CLAUDE_CONFIG_DIR, else `~/.claude`. */
export const accountDir = (env: NodeJS.ProcessEnv): string => env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
