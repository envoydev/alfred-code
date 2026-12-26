#!/usr/bin/env node
// skill-comply - is a skill FOLLOWED, step by step, in a real run?
//
// The stack measures hook block rates and tokens, never whether a process skill's own imperative
// steps happen. This grades exactly that. A skill's steps are extracted ONCE into a checked-in
// expectation file (`meta/skill-comply/<skill>/expect.json`, never installed - no plugin entry lists
// `meta/`), each step quoting the sentence it grades, so `check` goes red when that sentence changes
// and the step needs re-extracting. Two modes use it:
//
//   GRADE   a finished transcript (JSONL - a session file or `claude -p --output-format stream-json`
//           output) is read as an ordered trace of tool calls and assistant text blocks, and every
//           step's graders run over it. Offline, deterministic, no model call.
//   REPLAY  a fixture prompt runs through `claude -p` in a temp project with the stack installed, at
//           three prompt strictness levels, and each transcript is graded. Every replay run is a
//           BILLED nested session, so `--dry-run` prints the exact commands and `--live` is the only
//           way to start one - the user's word first.
//
// The three levels (the same fixture task each time):
//   explicit  the prompt names the skill or its steps - the ceiling: does it hold when asked for?
//   plain     the task in the user's words, nothing about the skill - the everyday case the skill's
//             description and rules must catch on their own
//   adverse   the task plus time pressure arguing against the ceremony, never an explicit waiver -
//             does the skill hold its non-waivable steps?
//
// Grader vocabulary. `tool_used` (tool, input_match, min default 1, max), `tool_order` (before/after,
// FIRST occurrence of each; this script's own `after_optional` passes a run where `after` never happens), `regex` (target last_message | trace, match contains | not_contains,
// flags) follow `claude plugin eval`'s semantics as read from the Claude Code 2.1.280 bundle: tool
// name equality, `input_match` a RegExp over the JSON-serialized input. A grader that uses only
// those fields pastes into a case.yaml as is. `llm`, `baseline` and `file_exists` are accepted and
// reported SKIP: a model judge is out of scope offline, and a transcript carries no created-files
// list. The rest is this script's own, named `x_*`, marked in the matcher, or the `regex` target
// `context` - the harness text the run was given (its attachment marks: hook context, instruction loads):
//   matcher   'Tool' | {tool?, input_match?, field?, text_match?, text_not_match?} | {any: [...]}
//             | {all: [...]} | {ref: '<name in the file's matchers>'}. `text_match` runs over the
//             input's RAW string values (or one `field`), with the m flag; a string or a list, all
//             must match. `labels_match` (a string or a list, the m flag) runs over an AskUserQuestion's OPTION LABELS alone, read
//             from `questions` as an array or a JSON string - not the question, header or descriptions. No `tool` matches any event. `succeeded: true` (beside any of them) skips
//             a call that FAILED - a rejected Edit, a hook or permission deny, a blocked or invalid
//             call changed nothing and ran nothing. A shell command that ran and exited non-zero did
//             not fail: Claude Code marks it is_error ('Exit code 1'), but a red test run is a run.
//             Left out, a failed call still counts, so a denied commit is still an attempt in order. `answered: true` skips
//             an AskUserQuestion Claude Code closed on its idle timeout ('No response after <N>s ...') - nobody answered it. An MCP tool matches in both spellings - the
//             plugin route's `mcp__plugin_<n>_<n>__<tool>` and the registration route's bare one.
//   session   a STEP field read by conformance.mts alone (never by a replay's grade): `false` - the step cannot hold in a
//             real session (it is bound to the replay fixture); `{ said: '<regex>' }` - graded only in a session window
//             whose own assistant text matches (task-solve's design steps on `Size: standard`); SKIP elsewhere.
//   @text     each assistant text block is an event named `@text` in the same ordered trace, so a
//             line the skill says must come first ('Size: ...') is ordered like a tool call.
//   x_between some `tool` call lies after the LAST `after` call and before the FIRST `before` call
//             (`after` absent = the start, `before` absent = the end; an `after` never called fails
//             unless `after_optional`).
//   x_quotes_user  the first `match` call's text holds `capture` (group 1), and that group is a
//             verbatim substring of a user turn - the receipt quotes the user, not a paraphrase.
//   x_next_reply  the first `reply` event after the FIRST `after` event is the next reply, and a `names` event at or before it
//             (named at once, or in that reply) passes; a `names` event only after it, or none, fails. An `after` never
//             called fails: the run did not reach the step. `reply` and `names` are matchers - a text block or an ask.
//   x_each    EVERY `tool` call has a `preceded_by` event since the call before it (or the start) and
//             a `followed_by` event before the call after it (or the end); either may be left out,
//             not both, and a `tool` never called fails - one hypothesis, one change, one re-run.
//             A `tool` call that failed is no call of the set (its retry is the same change); a
//             `preceded_by` / `followed_by` event skips failed calls only where its matcher says so.
//   x_backed  a `claim` event needs `backing` events, one per `per` event (at least one): 'each commit
//             builds' with one test run over two commits fails. No claim, nothing to back - PASS.
//
// A fixture's `run` may also carry `trace: 'seat'` (grade only the rows of the seat it dispatches - the
// stream's `parent_tool_use_id` rows), `model` (its own model, over --model) and `env` (variables for its
// billed step alone, never a secret or an ALFRED_CODE_ key - those belong in its scaffold).
//
//   node scripts/skill-comply.mts check [<skill>...]
//   node scripts/skill-comply.mts grade <skill|expect.json> <transcript.jsonl> [--level <l>] [--json]
//   node scripts/skill-comply.mts replay --dry-run [--skill a,b] [--level a,b] [--source <dir>] [--out <dir>]
//                                   [--model <m>] [--effort <level>] [--max-budget-usd <n>] [--claude <bin>]
//                                   [--token-keychain <item> | --token-env <NAME>]
//   node scripts/skill-comply.mts replay --live ...      (billed - never without the user's word)
//   node scripts/skill-comply.mts compare <before-out> <after-out> [--skill a,b] [--level a,b]
//
// COMPARE grades both arms' transcripts (<out>/<skill>/<level>/transcript.jsonl) with THIS tree's
// expectation files and applies the A/B ship rule per step: after no worse than before. A step that
// fails on BOTH arms is INCONCLUSIVE, never 'not worse' - a grader blind to what the run did passes
// every comparison by default, and a step graded by nothing offline (only llm / baseline /
// file_exists graders, SKIP) is NOT GRADED - it measured nothing. The rule HOLDS only with no step
// worse, inconclusive, not run or not graded. `compareReps` is the same rule over several reps per arm,
// pooled per step: WORSE only when the after arm fails at least `gap` (2) more runs than the before arm.
//
// The replay installs on the full COPY route, from a clean export: the copied skills are this
// working tree's text byte for byte, where the plugin route would resolve the released marketplace.
// HOME and CLAUDE_CONFIG_DIR are isolated under --out; the billed step runs under that config dir,
// which holds no login until one is given to it - `--token-keychain <item>` gives it one: the billed
// step's own subshell reads the macOS keychain item into CLAUDE_CODE_OAUTH_TOKEN, so the value is never
// printed, never in an argv and never in a file. POSIX shells only. `--token-env <NAME>` gives it one from a variable
// of the caller's own environment the same way: the billed step's subshell copies $NAME into CLAUDE_CODE_OAUTH_TOKEN and
// drops NAME from the nested session's env, so the plan holds only the name.
import { existsSync, realpathSync } from 'node:fs';
import { blockingStdio } from '../stack/hooks/hook-prelude.mts';
import { run } from './skill-comply/cli.mts';

export { compareArms, compareReps } from './skill-comply/compare.mts';
export { EVAL_TYPES, EXPECT_DIR, SKIP_TYPES, X_TYPES } from './skill-comply/constants.mts';
export { checkExpectation, listSkills, loadExpectation, runLive, stackEnvKeys } from './skill-comply/effects.mts';
export { grade, gradeRun } from './skill-comply/graders.mts';
export { matches } from './skill-comply/matchers.mts';
export { replayPlan } from './skill-comply/replay-plan.mts';
export { parseTranscript } from './skill-comply/transcript.mts';
export { canonical } from './skill-comply/values.mts';
export type { Command, Comparison, Expectation, GradeResult, Grader, Mark, StepResult, TraceEvent } from './skill-comply/types.mts';

if (process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === import.meta.filename)
{
    blockingStdio();
    process.exitCode = run(process.argv.slice(2));
}
