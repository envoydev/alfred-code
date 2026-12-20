// agents-step.mts - the run's one choice of which agents alfred serves (ALFRED_CODE_AGENTS), resolved once and early.
// The flag (`--agents`) wins over the saved value; with neither the key is absent and both agents are served. The reader is
// stack/hooks/layout-variables.mts (agentsOf); every gate of the spec's table reads `ctx.agents`, never the key itself.

import * as stampLayer from './stamp-command.mts';
import { AGENTS_KEY, agentsOf, parseAgents } from '../../stack/hooks/layout-variables.mts';
import { plain } from './alfred-code-steps.mts';
import type { InstallerContext } from './alfred-code-context.mts';

export interface AgentsChoice { value: string; claude: boolean; cursor: boolean; source: 'saved' | '--agents' | 'default - both'; dropped: boolean }
/** The stamp's `told-tracked` entry for a team value that held against a differing `--agents`. */
export const AGENTS_ASKED = 'agents-asked';
/** The stamp's `told-tracked` entry for the line that says the tuning keys of a Claude Code left out stay. */
export const TUNING_LEFT = 'tuning-left:claude';

export const choiceLine = (c: AgentsChoice): string => `agents: ${c.value} (${c.source})`;

export function agentsStep(ctx: InstallerContext): void
{
    const saved = agentsOf(ctx.projectRoot, { env: { CLAUDE_CONFIG_DIR: ctx.configDir }, dataRoot: ctx.dataInfo.root });
    const flag = ctx.args.agents ? parseAgents(ctx.args.agents) : null;
    const read = flag ?? saved;
    const source: AgentsChoice['source'] = flag ? '--agents' : saved.saved && saved.error === '' ? 'saved' : 'default - both';
    ctx.agentsAsked = false;
    ctx.agents = { value: read.value, claude: read.claude, cursor: read.cursor, source, dropped: false };
    // An answer is recorded from the stamp's own list first, so an earlier answered key (the docs versioning) survives.
    if (flag) ctx.answeredEnv = [...new Set([...stampLayer.readAnsweredEnv(ctx.stampFile), AGENTS_KEY])];
    plain(ctx, choiceLine(ctx.agents));
}
