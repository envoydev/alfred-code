// agents-read.mts - the installer's read of ALFRED_CODE_AGENTS and the stamp mark of its ask, in a module with no installer
// imports, so the installer step and the update preflight call ONE read with the same arguments: the chain (a workspace root,
// the account's settings.json) and the files, as the run serves them.

import { agentsOf } from '../../stack/hooks/layout-variables.mts';
import type { AgentsRead } from '../../stack/hooks/layout-variables.mts';

/** The stamp's `told-tracked` entry for a team value that held against a differing `--agents`. */
export const AGENTS_ASKED = 'agents-asked';

/** The saved value as the run reads it: all layers, the account folder named by `configDir` (the reader's own default, `~/.claude`, when it is unset). */
export const readAgents = (projectRoot: string, o: { dataRoot?: string | undefined; configDir?: string | undefined }): AgentsRead =>
    agentsOf(projectRoot, { env: o.configDir ? { CLAUDE_CONFIG_DIR: o.configDir } : {}, dataRoot: o.dataRoot });

/**
 * Whether Claude Code is served, read the way the installer reads it - the account folder and the files, never the launch env's own
 * ALFRED_CODE_AGENTS, so a script's gate cannot split from the install's. A read that throws serves Claude Code, as today.
 */
export function claudeServedAt(projectRoot: string, o: { dataRoot?: string | undefined; configDir?: string | undefined } = {}): boolean
{
    try { return readAgents(projectRoot, o).claude; } catch { return true; }
}
