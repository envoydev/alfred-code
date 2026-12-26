// The replay's plan as a shell script. Pure.
import { BILLED, GRADE, PLAIN_WORD } from './constants.mts';
import type { Command, PlanShape } from './types.mts';

/** Quotes a word for the shell where it needs it. */
export const q = (s: unknown): string => (PLAIN_WORD.test(String(s)) ? String(s) : `'${String(s).replace(/'/g, `'\\''`)}'`);

/** Writes the plan as one shell script, each billed step marked. */
export function formatPlan(cmds: Command[], { skills, levels, budget }: PlanShape): string
{
    const billed = cmds.filter((c) => c.kind === BILLED).length;
    const out = ['#!/bin/bash',
        `# skill-comply replay: ${skills.length} skill(s) x ${levels.length} level(s) = ${billed} billed nested session(s), each capped at --max-budget-usd ${budget}.`,
        cmds.some((c) => c.kind === BILLED && c.cmd.includes('export CLAUDE_CODE_OAUTH_TOKEN='))
            ? '# The billed steps run under the isolated CLAUDE_CONFIG_DIR below; each reads its login inside its own subshell, never printed.'
            : '# The billed steps run under the isolated CLAUDE_CONFIG_DIR below, which holds no login until you give it one.',
        'set -e'];
    for (const c of cmds)
    {
        if (c.note) out.push(`# ${c.note}`);
        if (c.kind === BILLED) out.push('# billed: one nested model session');
        if (c.kind === GRADE) out.push('# grade: reads the transcript the billed step wrote');
        out.push(c.cmd);
    }
    return out.join('\n') + '\n';
}
