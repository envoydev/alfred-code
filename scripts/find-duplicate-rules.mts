#!/usr/bin/env node
// THE UNDELIBERATE-DUPLICATION SCAN - advisory, run by hand before a release, never in lint or CI.
//
// meta/shared-rules.json pins every rule that lives in more than one home ON PURPOSE, and lint check 24
// keeps those copies in sync. Nothing catches the other kind: a sentence restated in a second rule or
// skill body by someone who never looked for the first, which then drifts on its own. This compares
// every sentence of the rules (stack/rules/*.md) and the skill bodies (stack/skills/*/SKILL.md, the
// frontmatter and fenced code left out) against every sentence of every OTHER file, by overlap of
// five-word shingles, and prints the pairs at or over the threshold that no pin already covers.
//
// A pin covers a pair when both sentences sit in the block (a bullet, a numbered step or a paragraph)
// holding that pin's marker in their files - the unit a marker pins. Each finding is one cluster of
// sentences joined by an unpinned match: every home, the sentence that matched there, the best score.
// The call on a finding is a person's: pin a deliberate copy in meta/shared-rules.json, fold an
// accidental one into one home.
//
//   node scripts/find-duplicate-rules.mts [--threshold 0.5] [--min-words 8] [--limit 50] [--root <repo>]
import fs from 'node:fs';
import { existsSync, realpathSync } from 'node:fs';
import { scanCommand } from './find-duplicate-rules/command.mts';
export { findDuplicates } from './find-duplicate-rules/clusters.mts';

// The hook prelude puts a project's variables into process.env as it loads, so only the command's own process loads it.
async function start(): Promise<void>
{
    const { blockingStdio } = await import('../stack/hooks/hook-prelude.mts');
    blockingStdio();
    process.exitCode = scanCommand(process.argv.slice(2));
}

if (process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === import.meta.filename) void start();
