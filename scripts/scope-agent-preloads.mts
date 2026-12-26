#!/usr/bin/env node
// Rewrites every agent's `skills:` frontmatter to the spelling its placement needs. From 2.1.0 every
// house skill is a LIBRARY copy in the project's `.claude/skills` and every seat rides the core, so
// every house cite is BARE - the project copy. A cite scoped to a plugin that carries the skill
// (`<plugin>:<name>`) would still be written scoped, and the placement says none does.
//
//   node scripts/scope-agent-preloads.mts --write    rewrite stack/agents/*.md in place
//   node scripts/scope-agent-preloads.mts --check    exit 1 when any line disagrees (the lint path)
//
// Why a bare cite is safe on a plugin seat: plugin-migration-evidence S6 measured a plugin seat's bare
// `skills:` line preload the PROJECT copy, ranked over the plugin's own - which is the copy the
// installer wrote. The graph closes a seat's preloads into its selection, so the copy is there whenever
// the seat is picked; a seat whose preloads were not copied is not picked, and so is denied. What a
// preload can never reach is a skill with `disable-model-invocation: true` ('preloading draws from the
// same set of skills Claude can invoke', code.claude.com/docs/en/sub-agents) - skipped with no error, so
// it is reported here.
//
// A cite that already carries a colon is FOREIGN (another plugin's `<plugin>:<skill>`) and is left
// exactly as it is - this script owns house skills only; an `alfred-code:` cite is a house one.
import { existsSync, realpathSync } from 'node:fs';
import { blockingStdio } from '../stack/hooks/hook-prelude.mts';
import { run } from './scope-agent-preloads/command.mts';

export { scopedFor } from './scope-agent-preloads/effects.mts';
export { parse } from './scope-agent-preloads/preloads.mts';

if (process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === import.meta.filename)
{
    blockingStdio();
    process.exit(run(process.argv.slice(2)));
}
