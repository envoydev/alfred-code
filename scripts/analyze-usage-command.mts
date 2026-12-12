#!/usr/bin/env node

// analyze-usage.js - offline token/tool consumption report for a Claude Code session.
//
// Why: hooks see WHO fired (instrument-tool-usage.js) but can never see tokens - token
// accounting lives per API message in the transcript JSONL Claude Code already writes.
// This script mines that transcript (plus the session's subagents/ directory) and emits
// the consumption report an agent-flow tuning pass needs: tokens by scope and model,
// exact per-dispatch subagent cost, skill/MCP/tool call+result volume, context-growth
// spikes, and an optional join against an instrument-tool-usage.js hook log.
//
// Usage:
//   node scripts/analyze-usage.js <session.jsonl>                  # full report for one session
//   node scripts/analyze-usage.js <projects-dir>                   # one-line rollup per session
//   node scripts/analyze-usage.js <session.jsonl> --hook-log <f>   # join a <data root>/statistics/tools-usage/<sid>.jsonl ledger
//   node scripts/analyze-usage.js <session.jsonl> --hook-blocks <d> # per-HOOK block counts from <data root>/statistics/hook-blocks/
//   node scripts/analyze-usage.js <session.jsonl> --json           # machine-readable dump
//   node scripts/analyze-usage.js <session.jsonl> --report-md      # markdown report skeleton (machine tables + FILL IN sections)
//   node scripts/analyze-usage.js <s.jsonl> --from <ISO> --to <ISO> # window one run inside a long session
//   node scripts/analyze-usage.js <s.jsonl> --docs-root <path>     # extra docs prefix when the docs sit outside <data root>/docs
//   node scripts/analyze-usage.js <s.jsonl> --inventory <.claude>  # the installed set the INVENTORY vs USE block scores
//   node scripts/analyze-usage.js <s.jsonl> --plugins <installed_plugins.json>  # the plugin inventory, when not this machine's
//   node scripts/analyze-usage.js <projects-dir> --exclude-session <id>  # leave a session out (the live one is left out already)
//   node scripts/analyze-usage.js <projects-dir> --turn-check-advice <root>  # ONE row when unchecked done claims pass 3 per 10 sessions
//   node scripts/analyze-usage.js --turn-check-advice .           # no folder: this project's own, derived from the cwd
//   node scripts/analyze-usage.js --scope                         # no folder: the projects and sessions a run here reads
//   node scripts/analyze-usage.js <s.jsonl> --report-md --out <file>  # write it, no shell redirect (the classifier denies those)
//   node scripts/analyze-usage.js --check-report <report-usage.md>  # every judgment number against this report's own machine tables
//   node scripts/analyze-usage.js <s.jsonl> --prices <file>        # price the cost row from another table than meta/model-prices.json
//   node scripts/analyze-usage.js <s.jsonl> --report-md --data-root <d>  # the state the Conformance claims read, when not data/ beside it
//   node scripts/analyze-usage.js <s.jsonl> --report-md --no-conformance  # leave the Conformance section out
//   node scripts/analyze-usage.js <s.jsonl> --report-md --receipt <collected.json>  # the bundle's receipt, not the one beside the transcript
//
// INVENTORY vs USE answers the complement of every consumption table: which installed skill,
// agent, rule, plugin and MCP server the session (or, in directory mode, the corpus) never
// touched. The installed set is read off disk - `--inventory`, else the transcript's own cwd's
// `.claude` when this machine has it, else the stack catalog beside this script, labeled as such.
//
// The headline health signal is ctx/msg (avg context re-sent per API call = input +
// cache-write + cache-read over msgs): high tool-result volume means noisy tools, but a
// high ctx/msg means carried-forward conversation - the cost driver windowing isolates.
//
// Transcripts live under ~/.claude/projects/<encoded-project-path>/: the main session is
// <session-id>.jsonl, its dispatched subagents under <session-id>/subagents/agent-*.jsonl
// (+ .meta.json with agentType/description/toolUseId). Facts this parser relies on,
// verified against real transcripts: one API response is split across several assistant
// lines that each repeat the same message.id with usage that is IDENTICAL (main session)
// or a PROGRESSIVE streaming snapshot (subagent files: output_tokens grows 4 -> 9579
// across lines) - so usage is folded as an elementwise max per message.id, never summed
// per line and never first-wins; tool_use ids are globally unique; assistant lines carry
// attributionSkill/attributionPlugin while a skill is active; result sizes are measured
// in chars and reported as ~tokens (chars/4) - approximate, oversized results may be
// offloaded to tool-results/ and undercount.

import { existsSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { blockingStdio } from '../stack/hooks/hook-prelude.mts';
import { sessionsDirOf } from './usage-scope.mts';
import { errMessage } from './analyze-usage/format.mts';
import { main } from './analyze-usage/run.mts';

export { classifyChecks } from './analyze-usage/classify-checks.mts';
export { globToRe, parseFrontmatter } from './analyze-usage/text.mts';
export { findSessionFiles, startFolderOf, sessionsOf, loadPluginLayers } from './analyze-usage/inventory-disk.mts';
export { hookCommandKey, samePath } from './analyze-usage/plugins.mts';
export { houseBare } from './analyze-usage/inventory-use.mts';
export { maskQuotedShell } from './analyze-usage/doc-touch.mts';
export { hookJoinStats } from './analyze-usage/hook-join.mts';
export { JUDGMENT_HEAD_RE } from './analyze-usage/constants.mts';

const ENTRY_FILE = fileURLToPath(new URL('./analyze-usage.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(ENTRY_FILE);

// usage-scope's sessionsDirOf, re-exported for the tests that reach it through this module.
export { sessionsDirOf };

// Run only as a COMMAND. Required as a module (the tests, which need to reach hookJoinStats),
// it must define its functions and do nothing else - otherwise the require prints the usage
// line and exits 1 before a single assertion runs.
if (IS_MAIN) {
  blockingStdio();
  Promise.resolve().then(main).catch((e: unknown) => { console.error(errMessage(e)); process.exit(1); });
}
