// agents-read.mts - the installer's read of ALFRED_CODE_AGENTS and the stamp mark of its ask, in a module with no installer
// imports, so the installer step and the update preflight call ONE read with the same arguments: the chain (a workspace root,
// the account's settings.json) and the files, as the run serves them.

import fs from 'node:fs';
import path from 'node:path';
import { agentsLine, agentsOf, claudeServed, variablesUnread } from '../../stack/hooks/layout-variables.mts';
import { dataRootOf } from '../../stack/mcp/data-root.mts';
import type { AgentsRead, UnreadVariables } from '../../stack/hooks/layout-variables.mts';

/** The stamp's `told-tracked` entry for a team value that held against any `--agents`, equal or differing. */
export const AGENTS_ASKED = 'agents-asked';

/** The saved value as the run reads it: all layers, the account folder named by `configDir`, or the installer's own rule when it is unset (HOME, else USERPROFILE: stamp-install.mts `accountDir`, as layout-variables.mts reads it). */
export const readAgents = (projectRoot: string, o: { dataRoot?: string | undefined; configDir?: string | undefined }): AgentsRead =>
    agentsOf(projectRoot, { env: o.configDir ? { CLAUDE_CONFIG_DIR: o.configDir } : {}, dataRoot: o.dataRoot });

/**
 * The team's value alone, the 'shared' layers: the checkout's variables.json and settings.json, then the workspace members - never
 * a developer's settings.local.json or account file. `configDir` is passed as readAgents passes it, so the workspace switch is
 * read from the same account file.
 */
export const teamAgents = (projectRoot: string, o: { dataRoot?: string | undefined; configDir?: string | undefined }): AgentsRead =>
    agentsOf(projectRoot, { env: o.configDir ? { CLAUDE_CONFIG_DIR: o.configDir } : {}, dataRoot: o.dataRoot, layers: 'shared' });

/**
 * The variables file whose choice the run cannot know (there, and unreadable or unparseable), or null. `team` asks for the files
 * teamAgents reads, else for readAgents' ones; the account file is named as both of them pass it.
 */
export const unreadAgents = (projectRoot: string, o: { dataRoot?: string | undefined; configDir?: string | undefined; team: boolean }): UnreadVariables | null =>
    variablesUnread(projectRoot, { env: o.configDir ? { CLAUDE_CONFIG_DIR: o.configDir } : {}, dataRoot: o.dataRoot, layers: o.team ? 'shared' : 'all' });

/**
 * The data folder the agents read looks in: `.alfred`, or the root the project's stamp names (an older install's folder until
 * an update moves it) - the same reader the status block and the update preflight use, so `variables.js agents`, the
 * configure view and the status line cannot read different `variables.json` files.
 */
export function agentsDataRoot(projectRoot: string): string
{
    const stamp = path.join(projectRoot, '.claude', 'alfred-code.stamp');
    return dataRootOf({ projectDir: projectRoot, stampFile: fs.existsSync(stamp) ? stamp : undefined }).root;
}

/**
 * Whether Claude Code is served, read the way the installer reads it - the account folder and the files, never the launch env's own
 * ALFRED_CODE_AGENTS, so a script's gate cannot split from the install's. A read that throws serves Claude Code, as today.
 */
export function claudeServedAt(projectRoot: string, o: { dataRoot?: string | undefined; configDir?: string | undefined } = {}): boolean
{
    return claudeServed(projectRoot, o);
}

/**
 * The line a script says when the saved choice is malformed - the installer reads it as both agents, and so does a script's gate, so
 * the run goes on as both and names the value to fix. '' for a readable choice and for a read that throws.
 */
export function agentsNoteAt(projectRoot: string, o: { dataRoot?: string | undefined; configDir?: string | undefined } = {}): string
{
    try
    {
        const read = readAgents(projectRoot, o);
        return read.error === '' ? '' : `!! ${agentsLine(read)}`;
    }
    catch { return ''; }
}
