#!/usr/bin/env node
// THE ONE DERIVATION - what a selection means for a project, decided once.
//
//   node scripts/derive-state.js --selection <file> [--source <dir>] [--marketplace <name>] [--root <project>] [--scope <scope>]
//   node scripts/derive-state.js --floor --plugins <enabled entries, csv> [--skills-dir <.claude/skills>] [--agents-dir <.claude/agents>] [--settings <file>]...
//
// Before this script, four readers answered the same question in their own words: the three guided
// walks described what the install would write, and the seed computed it again in code. That is how
// a route change reaches three of them and not the fourth. Every one of them now runs this and
// REPORTS its output, so a disagreement is a diff of one JSON object rather than an argument
// between two prose paragraphs.
//
// It owns no engine of its own. The closure is `stack-select.js`, the placement is
// `selection-plugins.js`, and this script is the third thing they never covered: what the project
// carries that it did NOT pick, and what can be switched off about it.
//
// Three rules, one per surface, each measured:
//
//   - AGENTS are copies too. Spike S3 measured the lever a seat had while it rode the core:
//     `permissions.deny: ["Agent(<plugin>:<name>)"]` drops the seat from the listing and its description
//     from the bill, -434 tokens for one seat. No plugin carries a seat now, so a seat the selection did
//     not pick has no copy and no deny is written; the installer only removes the rows an older install
//     left (settings-deny.mts `removeSeatDenies`), read under any stack entry's spelling (`stackSeat`). The
//     docs give the general form as `Agent(AgentName)` ('Agent (subagents)', code.claude.com/docs/en/permissions),
//     the spelling for a project-local seat.
//   - SKILLS are copies. From 2.1.0 no plugin carries a skill, so every picked skill is copied into
//     the project, and a copy is droppable: deleted by a drop, or switched per project through
//     `skillOverrides`. (A plugin skill had no lever at all - spike S2 moved 0 tokens.)
//   - HOOKS are switched off by NAME, against the whole shipped catalog, because the core carries
//     every one whatever the project picked (`ALFRED_CODE_HOOKS_OFF`, Phase 2; the core since 2.0.0).
import { existsSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { deriveCommand } from './derive-state/command.mts';
import { complain } from './derive-state/effects.mts';
import { blockingStdio } from '../stack/hooks/hook-prelude.mts';
export { delta, inheritedSelection } from './derive-state/delta.mts';
export { classifyNew, deriveState, floor, readInstalled, stampCarried } from './derive-state/effects.mts';
export { denySpec, homeOf, manualOnlyText, splitPick, stackSeat } from './derive-state/items.mts';
export { writable } from './derive-state/state.mts';
export type { Added, ItemKind, Row } from './derive-state/types.mts';

const ENTRY_FILE = fileURLToPath(new URL('./derive-state.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(ENTRY_FILE);

function start(): void
{
    blockingStdio();
    try { process.exit(deriveCommand(process.argv.slice(2))); }
    catch (err) { complain(err instanceof Error ? err.message || String(err) : String(err)); process.exit(1); }
}

if (IS_MAIN) start();
