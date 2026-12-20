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
import fs, { existsSync, realpathSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { blockingStdio } from '../stack/hooks/hook-prelude.mts';
import { checkExpectation, ENV_REFUSED, LEVELS, listSkills, loadExpectation, ROOT, SECRETS } from './skill-comply/expectations.mts';
import { compareArms, formatCompare, formatGrade, grade } from './skill-comply/graders.mts';
import { formatPlan, q, replaySelection, runLive, stackEnvKeys } from './skill-comply/replay.mts';
import { canonical } from './skill-comply/transcript.mts';
import type { ArmGrades, Command, Comparison, Flags, GradeResult, LoadedExpectation, ReplayOptions } from './skill-comply/types.mts';

export { EVAL_TYPES, EXPECT_DIR, X_TYPES, checkExpectation, listSkills, loadExpectation } from './skill-comply/expectations.mts';
export { SKIP_TYPES, compareArms, compareReps, grade, gradeRun, matches } from './skill-comply/graders.mts';
export { runLive, stackEnvKeys } from './skill-comply/replay.mts';
export { bashWrites, canonical, parseTranscript } from './skill-comply/transcript.mts';
export type { Command, Comparison, Expectation, GradeResult, Grader, Mark, ParsedRun, StepResult, TraceEvent } from './skill-comply/types.mts';

// The levels `--effort` takes: the CLI reference (https://code.claude.com/docs/en/cli-reference), read 2026-12-07;
// `claude --help` prints the installed version's list.
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max', 'ultracode'];
const KEYCHAIN_ITEM = /^[A-Za-z0-9._-]+$/;
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

const COPY_ROUTE = ['ALFRED_CODE_SKILLS_VIA_PLUGIN=false', 'ALFRED_CODE_HOOKS_VIA_PLUGIN=false', 'ALFRED_CODE_MCPS_VIA_PLUGIN=false'];

// One arm's grades from a replay --out dir; a missing or empty transcript is no grade.
function gradeArm(dir: string, skills: string[], levels: string[]): ArmGrades
{
    const grades: ArmGrades = {};
    for (const skill of skills)
    {
        const exp = loadExpectation(skill).data;
        for (const level of levels)
        {
            const f = path.join(dir, skill, level, 'transcript.jsonl');
            let r: GradeResult | null = null;
            if (fs.existsSync(f)) r = grade(exp, fs.readFileSync(f, 'utf8'), { level });
            grades[`${skill}/${level}`] = r && r.events > 0 ? r : null;
        }
    }
    return grades;
}

// The whole replay as an ordered list of shell commands - the one list both --dry-run prints and
// --live runs, so what the user approves is what executes. `billed` marks the nested sessions and
// `grade` the reads that need their transcripts.
// `effort` pins the session's effort; a fixture's `run.model` wins over `model` for its own runs and its
// `run.env` pairs ride its billed step alone. `tokenKeychain` names the macOS keychain item the billed
// step's own subshell reads into CLAUDE_CODE_OAUTH_TOKEN (exported there, so `env` inherits it and no
// argv holds it; an empty read stops the step before claude starts), with ANTHROPIC_API_KEY unset. `tokenEnv` names
// a variable of the caller's environment the same subshell copies instead; that variable is unset for claude.
export function replayPlan({ skills, levels, source, out, model, budget = 2, claude = 'claude', effort, tokenKeychain, tokenEnv }: ReplayOptions): Command[]
{
    if (effort !== undefined && !EFFORTS.includes(effort)) throw new Error(`effort must be one of ${EFFORTS.join(', ')}`);
    if (tokenKeychain !== undefined && !KEYCHAIN_ITEM.test(String(tokenKeychain))) throw new Error('a keychain item is one plain word ([A-Za-z0-9._-])');
    if (tokenEnv !== undefined && (!ENV_NAME.test(String(tokenEnv)) || ENV_REFUSED.has(tokenEnv))) throw new Error('--token-env names one variable the replay does not set itself');
    if (tokenEnv !== undefined && tokenKeychain !== undefined) throw new Error('--token-env and --token-keychain are two login sources: give one');
    const from = tokenKeychain !== undefined ? `$(security find-generic-password -s ${tokenKeychain} -w)` : tokenEnv !== undefined ? `$${tokenEnv}` : null;
    const login = from !== null ? `export CLAUDE_CODE_OAUTH_TOKEN="${from}" && [ -n "$CLAUDE_CODE_OAUTH_TOKEN" ] && ` : '';
    const cmds: Command[] = [];
    const add = (cmd: string, kind = 'prep', note?: string): number => cmds.push({ cmd, kind, note });
    const src = source ? path.resolve(source) : path.join(out, 'src');
    const home = path.join(out, 'home');
    const config = path.join(out, 'config');
    if (!source) add(`node ${q(path.join(ROOT, 'scripts', 'clean-export.mts'))} ${q(ROOT)} ${q(src)}`, 'prep', 'one source snapshot for every run');
    add(`mkdir -p ${q(home)} ${q(config)}`);
    // A `claude` under the throwaway HOME finds no keychain, and a credential save there opens macOS's 'Keychain Not Found'
    // dialog: a `security` stub first on the PATH of each step that can start one answers every find with not-found. The
    // billed step's own keychain read (--token-keychain) runs before its PATH changes.
    const stubs = path.join(out, 'bin');
    const stub = path.join(stubs, 'security');
    add(`mkdir -p ${q(stubs)} && printf '#!/bin/sh\\ncase "$1" in find-*) exit 44;; esac\\nexit 1\\n' > ${q(stub)} && chmod +x ${q(stub)}`);
    const clean = `env -i PATH=${q(stubs)}:"$PATH" TMPDIR="\${TMPDIR:-/tmp}" HOME=${q(home)} CLAUDE_CONFIG_DIR=${q(config)}`;
    const unset = [...SECRETS, ...stackEnvKeys(), ...(from !== null ? ['ANTHROPIC_API_KEY'] : []), ...(tokenEnv !== undefined ? [tokenEnv] : [])].map((k) => `-u ${k}`).join(' ');
    for (const skill of skills)
    {
        const { data: e, dir } = loadExpectation(skill);
        const sdir = path.join(out, skill);
        const selJson = path.join(sdir, 'selection.json');
        const selTxt = path.join(sdir, 'selection.txt');
        add(`mkdir -p ${q(sdir)}`, 'prep', `--- ${skill}`);
        add(`printf '%s\\n' ${q(JSON.stringify(replaySelection(e, source ? src : ROOT)))} > ${q(selJson)}`);
        add(`node ${q(path.join(src, 'scripts', 'stack-select.js'))} --selection ${q(selJson)} --emit ${q(selTxt)}`);
        // The copy route registers MCP servers bare, so the allowed list names them that way.
        const tools = e.run.allowed_tools.map(canonical).join(',');
        const runModel = typeof e.run.model === 'string' && e.run.model.trim() ? e.run.model : model;
        const pairs = Object.entries(e.run.env && typeof e.run.env === 'object' ? e.run.env : {}).map(([k, v]) => ` ${k}='${String(v).replace(/'/g, `'\\''`)}'`).join('');
        for (const level of levels)
        {
            const ldir = path.join(sdir, level);
            const proj = path.join(ldir, 'project');
            const transcript = path.join(ldir, 'transcript.jsonl');
            // No background maintenance: the scaffold's commit is past git's loose-objects threshold, and a
            // detached repack still writing into .git/objects outlives the run and breaks its removal.
            add(`mkdir -p ${q(proj)} && git -C ${q(proj)} init -q && git -C ${q(proj)} config maintenance.auto false`, 'prep', `${skill} / ${level}`);
            add(`(cd ${q(proj)} && ${clean} ${COPY_ROUTE.join(' ')} node ${q(path.join(src, 'scripts', 'install', 'alfred-code.js'))} install --source ${q(src)} --selection ${q(selTxt)} --memory-level project)`);
            add(`(cd ${q(proj)} && ${clean} bash ${q(path.join(dir, 'scaffold.sh'))})`);
            const flags = ['-p', '--output-format stream-json', '--verbose', `--max-turns ${e.run.max_turns}`, '--permission-mode dontAsk',
                '--setting-sources user,project,local', `--allowed-tools=${q(tools)}`];
            // A seat's own text reaches the stream only on request (`claude --help`, 2.1.318: 'Forward subagent text and
            // thinking blocks as assistant/user messages with parent_tool_use_id set').
            if (e.run.trace === 'seat') flags.push('--forward-subagent-text');
            if (effort) flags.push(`--effort ${effort}`);
            flags.push(`--max-budget-usd ${budget}`);
            if (runModel) flags.push(`--model=${q(runModel)}`);
            add(`(cd ${q(proj)} && ${login}printf '%s' ${q(e.prompts[level])} | env ${unset}${pairs} HOME=${q(home)} CLAUDE_CONFIG_DIR=${q(config)} PATH=${q(stubs)}:"$PATH" ${q(claude)} ${flags.join(' ')} > ${q(transcript)})`, 'billed');
            add(`node ${q(import.meta.filename)} grade ${q(skill)} ${q(transcript)} --level ${level}`, 'grade');
        }
    }
    return cmds;
}

// --- CLI ------------------------------------------------------------------------------------------

function parseFlags(argv: string[]): { flags: Flags; pos: string[] }
{
    const flags: Record<string, string | boolean> = {};
    const pos: string[] = [];
    const valued = new Set(['--level', '--skill', '--source', '--out', '--model', '--max-budget-usd', '--claude', '--effort', '--token-keychain', '--token-env']);
    const bare = new Set(['--json', '--dry-run', '--live']);
    for (let i = 0; i < argv.length; i++)
    {
        const a = argv[i];
        if (a === undefined) break;
        if (valued.has(a))
        {
            const value = argv[i + 1];
            if (value === undefined) throw new Error(`${a} needs a value`);
            flags[a.slice(2)] = value;
            i++;
        }
        else if (bare.has(a)) flags[a.slice(2)] = true;
        else if (a.startsWith('--')) throw new Error(`unknown flag ${a}`);
        else pos.push(a);
    }
    return { flags: flags as Flags, pos };
}

const USAGE = `usage:
  skill-comply.mts check [<skill>...]
  skill-comply.mts grade <skill|expect.json> <transcript.jsonl> [--level explicit|plain|adverse] [--json]
  skill-comply.mts replay --dry-run [--skill a,b] [--level a,b] [--source <dir>] [--out <dir>] [--model <m>] [--effort <level>] [--max-budget-usd <n>] [--claude <bin>] [--token-keychain <item> | --token-env <NAME>]
  skill-comply.mts replay --live    (same flags - starts billed nested sessions)
  skill-comply.mts compare <before-out> <after-out> [--skill a,b] [--level a,b]`;

function main(argv: string[]): number
{
    const [mode, ...rest] = argv;
    let parsed: ReturnType<typeof parseFlags>;
    try { parsed = parseFlags(rest); }
    catch (err) { console.error(`skill-comply: ${(err as Error).message}\n${USAGE}`); return 2; }
    const { flags, pos } = parsed;

    if (mode === 'check')
    {
        const skills = pos.length ? pos : listSkills();
        if (!skills.length) { console.error('skill-comply: no expectation files under meta/skill-comply/'); return 1; }
        let bad = 0;
        for (const s of skills)
        {
            let problems: string[];
            try { problems = checkExpectation(loadExpectation(s)); }
            catch (err) { problems = [(err as Error).message]; }
            bad += problems.length;
            console.log(problems.length ? problems.map((p) => `FAIL ${p}`).join('\n') : `ok   ${s}`);
        }
        return bad ? 1 : 0;
    }

    if (mode === 'grade')
    {
        const [expectArg, transcriptArg] = pos;
        if (pos.length !== 2 || expectArg === undefined || transcriptArg === undefined) { console.error(USAGE); return 2; }
        if (flags.level !== undefined && !LEVELS.includes(flags.level)) { console.error(`skill-comply: --level must be one of ${LEVELS.join(', ')}`); return 2; }
        let exp: LoadedExpectation;
        let text: string;
        try
        {
            exp = loadExpectation(expectArg);
            text = fs.readFileSync(transcriptArg, 'utf8');
        }
        catch (err) { console.error(`skill-comply: ${(err as NodeJS.ErrnoException).code === 'ENOENT' ? `cannot read ${transcriptArg}` : (err as Error).message}`); return 1; }
        const problems = checkExpectation(exp);
        if (problems.length) { console.error(problems.map((p) => `skill-comply: ${p}`).join('\n')); return 1; }
        const r = grade(exp.data, text, { level: flags.level });
        if (r.events === 0) { console.error(`skill-comply: ${transcriptArg} holds no tool call or assistant text (${r.unreadable} unreadable line(s)) - a failed or empty run, not a grade`); return 1; }
        console.log(flags.json ? JSON.stringify(r, null, 2) : formatGrade(r));
        return 0;
    }

    if (mode === 'compare')
    {
        const [beforeDir, afterDir] = pos;
        if (pos.length !== 2 || beforeDir === undefined || afterDir === undefined) { console.error(USAGE); return 2; }
        const skills = flags.skill ? String(flags.skill).split(',').filter(Boolean) : listSkills();
        const levels = flags.level ? String(flags.level).split(',').filter(Boolean) : LEVELS;
        const unknownLevel = levels.find((l) => !LEVELS.includes(l));
        if (unknownLevel) { console.error(`skill-comply: unknown level '${unknownLevel}' (${LEVELS.join(', ')})`); return 2; }
        let c: Comparison;
        try
        {
            const stepIds = Object.fromEntries(skills.map((s) => [s, loadExpectation(s).data.steps.map((x) => x.id)]));
            c = compareArms(gradeArm(beforeDir, skills, levels), gradeArm(afterDir, skills, levels), stepIds);
        }
        catch (err) { console.error(`skill-comply: ${(err as Error).message}`); return 1; }
        console.log(formatCompare(c));
        return c.verdict === 'HOLDS' ? 0 : 1;
    }

    if (mode === 'replay')
    {
        if (!flags['dry-run'] && !flags.live)
        {
            console.error('skill-comply: a replay starts billed nested sessions - pass --dry-run to print the commands, --live to run them (only on the user\'s word)');
            return 2;
        }
        const skills = flags.skill ? String(flags.skill).split(',').filter(Boolean) : listSkills();
        const levels = flags.level ? String(flags.level).split(',').filter(Boolean) : LEVELS;
        const unknownLevel = levels.find((l) => !LEVELS.includes(l));
        if (unknownLevel) { console.error(`skill-comply: unknown level '${unknownLevel}' (${LEVELS.join(', ')})`); return 2; }
        const budget = flags['max-budget-usd'] ?? '2';
        if (!/^\d+(\.\d+)?$/.test(String(budget)) || Number(budget) <= 0) { console.error('skill-comply: --max-budget-usd must be a positive number'); return 2; }
        if (flags.effort !== undefined && !EFFORTS.includes(flags.effort)) { console.error(`skill-comply: --effort must be one of ${EFFORTS.join(', ')}`); return 2; }
        if (flags['token-keychain'] !== undefined && !KEYCHAIN_ITEM.test(flags['token-keychain'])) { console.error('skill-comply: --token-keychain names one keychain item ([A-Za-z0-9._-])'); return 2; }
        const tokenEnv = flags['token-env'];
        if (tokenEnv !== undefined && (!ENV_NAME.test(tokenEnv) || ENV_REFUSED.has(tokenEnv))) { console.error('skill-comply: --token-env names one variable ([A-Za-z_][A-Za-z0-9_]*) the replay does not set itself'); return 2; }
        if (tokenEnv !== undefined && flags['token-keychain'] !== undefined) { console.error('skill-comply: give --token-env or --token-keychain, not both'); return 2; }
        const out = path.resolve(flags.out || path.join(os.tmpdir(), `skill-comply-${new Date().toISOString().replace(/[:.]/g, '-')}`));
        let cmds: Command[];
        try
        {
            for (const s of skills)
            {
                const problems = checkExpectation(loadExpectation(s));
                if (problems.length) throw new Error(problems.join('\n'));
            }
            if (flags.source && !fs.existsSync(path.join(flags.source, 'scripts', 'install', 'alfred-code.js')))
                throw new Error(`--source ${flags.source} is not a stack source (no scripts/install/alfred-code.js)`);
            cmds = replayPlan({ skills, levels, source: flags.source, out, model: flags.model, budget, claude: flags.claude || 'claude', effort: flags.effort, tokenKeychain: flags['token-keychain'], tokenEnv });
        }
        catch (err) { console.error(`skill-comply: ${(err as Error).message}`); return 1; }
        if (flags['dry-run'])
        {
            process.stdout.write(formatPlan(cmds, { skills, levels, budget }));
            return 0;
        }
        try { runLive(cmds); }
        catch (err) { console.error(`skill-comply: ${(err as Error).message}`); return 1; }
        return 0;
    }

    console.error(USAGE);
    return 2;
}

if (process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === import.meta.filename)
{
    blockingStdio();
    process.exitCode = main(process.argv.slice(2));
}
