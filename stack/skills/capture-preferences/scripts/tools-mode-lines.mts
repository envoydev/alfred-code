// tools-mode-lines.mts - the lines init, configure and status paste verbatim: the memory mode, the navigation each actor gets, the language server and the secrets.
import { readCoverage } from './lsp-coverage.mts';
import { coverageLine } from './lsp-coverage-report.mts';
import type { Env } from './tools-types.mts';
import { AGENT_PROBE } from './tools-validate-constants.mts';
import { secretsLines } from './tools-inventory.mts';
import { jobOrder, orderFor } from './tools-order.mts';
import { memoryLines, memoryPlanLines } from './tools-docs-memory.mts';

const ranked = (order: { ranks: string[] }): string => order.ranks.join(' > ') || 'none';

function navigationLine(projectRoot: string, env: Env): string
{
    const main = jobOrder({ projectRoot, env, job: 'navigation' });
    // A doc with problems states only its own entries, so a job it does not rank gets no order at all.
    if (!main.own && main.docRel && orderFor({ projectRoot, env }).problems.length) return `navigation: none stated - ${main.docRel} has problems the start line names; fix them with /capture-preferences tools`;
    if (!main.own) return `navigation: the stack's order - ${ranked(main)}`;
    if (main.fellBack) return `navigation: yours, from ${main.docRel}, reaches nothing here - the stack's order stands in: ${ranked(main)}`;
    const agents = jobOrder({ projectRoot, env, job: 'navigation', seat: { frontmatter: AGENT_PROBE } });
    return `navigation: yours, from ${main.docRel} - main session: ${ranked(main)}; agents: ${ranked(agents)}${agents.fellBack ? " (the stack's order)" : ''}`;
}

// `memory` previews that mode and names its copy offer (the plan lines).
export function modeLines({ projectRoot, env = process.env, memory = null }: { projectRoot: string; env?: Env; memory?: string | null }): string[]
{
    return [
        ...memoryLines({ projectRoot, env, preview: memory }),
        ...memoryPlanLines({ projectRoot, env, target: memory }),
        navigationLine(projectRoot, env),
        coverageLine(readCoverage(projectRoot)),
        ...secretsLines({ projectRoot, env }),
    ];
}
