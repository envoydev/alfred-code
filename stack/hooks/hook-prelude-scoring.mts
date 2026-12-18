// The scoring readers: the stack's switches, the output list, the state folder and the producer marks.
// A part of hook-prelude.mts.

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { SCORING_SKILLS, safeSession } from './hook-prelude-constants.mts';
import type { Env, Row, ScoringState } from './hook-prelude-constants.mts';
import { layout } from './hook-prelude-layout.mts';
import { envOf, hookProfile, partOff } from './hook-prelude-gates.mts';
import { standDown } from './hook-prelude-verdict.mts';
import { STALE_BUDGET_MS, STALE_MS, SWEEP_EVERY_MS, leavesProject, sweepStamp } from './hook-prelude-stop.mts';
import { bareSkill } from './hook-prelude-review.mts';

const require = createRequire(import.meta.url);

// The seeded-off switches strict turns on: a deterministic check, never a monitor that judges the
// model's habits (those stay log-only until measured) nor instrumentation (measurement, not a check).
const STRICT_ON = new Set(['TURN_CHECK']);
// A hook's own on-switch (`ALFRED_CODE_<suffix>=1`), with the profile applied: strict reads a STRICT_ON
// switch as on over the seeded 0. The csv needs no case here - a hook it names stood down before this. A DEFAULT_ON
// switch reads an unset key as its catalog default, on (the scoring since 2026-11-03, B1); only an explicit value but 1
// turns it off.
const DEFAULT_ON = new Set(['SCORING']);
export function switchOn(suffix: string, env?: Env): boolean
{
    const source = env || process.env;
    if (STRICT_ON.has(suffix) && hookProfile(source) === 'strict') return true;
    const value = envOf(source, suffix);
    if (value === undefined && DEFAULT_ON.has(suffix)) return true;
    return String(value || '').trim() === '1';
}
// THE SCORING'S SHARED STATE (mode-output-scoring, 2026-10-25). communication-reminder reads it for the injected lines and the
// flags, the stop contract for the backstop and the seal, so both judge one state from one reader.
//
// Prose only: code blocks, tables, quotes, inline spans and link targets are dropped, so a name the user quotes is talk,
// never a request. communication-reminder.js keeps its own copy, since it runs without this file (prose-of in
// meta/shared-rules.json holds the two bodies equal).
export function proseOf(text: string): string
{
    return text
        .replace(/```[\s\S]*?```/g, '')
        .replace(/^\s*\|.*$/gm, '')
        .replace(/^\s*>.*$/gm, '')
        .replace(/`[^`\n]*`/g, '')
        .replace(/\]\([^)\s]*\)/g, ']')
        .replace(/\s+/g, ' ')
        .trim();
}
// Whether the model can load a library skill: `absent` (no personal or project copy - the core's own stack/skills
// source in the plugin cache is never one), else skillOverrides, the most local file first - `off` hides it,
// `user-invocable-only` keeps it from the model but not from the user's typed command - else `on`.
export function skillCopyState(root: string, name: string, env: Env = process.env): string
{
    const cfg = env.CLAUDE_CONFIG_DIR || path.join(env.HOME || env.USERPROFILE || '', '.claude');
    if (![path.join(cfg, 'skills', name, 'SKILL.md'), path.join(root, '.claude', 'skills', name, 'SKILL.md')].some((f) => fs.existsSync(f))) return 'absent';
    for (const f of [path.join(root, '.claude', 'settings.local.json'), path.join(root, '.claude', 'settings.json'), path.join(cfg, 'settings.json')])
    {
        let o: Record<string, unknown> | null | undefined;
        try { o = JSON.parse(fs.readFileSync(f, 'utf8')).skillOverrides; } catch { continue; }
        if (o && typeof o === 'object' && Object.prototype.hasOwnProperty.call(o, name))
        {
            const v = String(o[name]);
            return v === 'off' || v === 'user-invocable-only' ? v : 'on';
        }
    }
    return 'on';
}
export const oursLoadable = (root: string, ours: string, env: Env = process.env): boolean => skillCopyState(root, ours, env) === 'on';
// The automatic outputs, in the order every list of them is printed, and the phrase the injected line names each by.
const SCORING_AUTOMATIC = Object.freeze(['designer-plan', 'root-cause', 'inline-plan']);
export const SCORING_PHRASES = Object.freeze({ 'designer-plan': 'designer plan file', 'root-cause': 'root-cause verdict', 'inline-plan': 'inline plan for work started now' });
function wholeIn(value: unknown, min: number, max: number, otherwise: number): number
{
    const s = String(value === undefined || value === null ? '' : value).trim();
    if (!/^\d+$/.test(s)) return otherwise;
    const n = Number(s);
    return n >= min && n <= max ? n : otherwise;
}
export const scoringLevel = (env: Env = process.env): number => wholeIn(envOf(env, 'SCORING_LEVEL'), 60, 100, 80);
export const scoringRounds = (env: Env = process.env): number => wholeIn(envOf(env, 'SCORING_ROUNDS'), 1, 10, 3);
// How the scoring loop ends (R2): `level` or, for anything else, `rounds`; and the rounds in a row with no progress that stop `level`.
export const scoringEnd = (env: Env = process.env): 'rounds' | 'level' => (String(envOf(env, 'SCORING_END') ?? '').trim().toLowerCase() === 'level' ? 'level' : 'rounds');
export const scoringStall = (env: Env = process.env): number => wholeIn(envOf(env, 'SCORING_STALL'), 1, 10, 3);
// The opt-in floor: `1` only; unset, empty or any other value is no floor.
export const scoringFloor = (env: Env = process.env): boolean => String(envOf(env, 'SCORING_FLOOR') ?? '').trim() === '1';
// The csv read case-insensitively and trimmed; a name outside the three is reported back. Unset, empty (an empty value is
// unset, as layout.mts valueIn reads it) or a list naming no valid output is the catalog default, plan files only (B1,
// 2026-11-03): all three names grade every output.
const SCORING_OUTPUTS_DEFAULT = Object.freeze(['designer-plan']);
export function scoringOutputs(env: Env = process.env): { outputs: string[]; ignored: string[] }
{
    const names = String(envOf(env, 'SCORING_OUTPUTS') ?? '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
    const outputs = SCORING_AUTOMATIC.filter((n) => names.includes(n));
    return { outputs: outputs.length ? outputs : [...SCORING_OUTPUTS_DEFAULT], ignored: [...new Set(names.filter((n) => !SCORING_AUTOMATIC.includes(n)))] };
}
const scoringPath = (prefix: string) => (root: string, sessionId: unknown, env: Env = process.env): string | null => (layout ? layout.statePath(root, 'sessions', `${prefix}${safeSession(sessionId)}`, env) : null);
// The backstop's one-hold-per-cycle marker and the names an ignored ALFRED_CODE_SCORING_OUTPUTS entry was already reported
// under - one sweep prefix takes both (and the v1 session switch files it leaves behind).
export const scoringHeldFile = scoringPath('SCORING-HELD-');
export const scoringNotedFile = scoringPath('SCORING-NOTED-');
// Usable first: either hook standing down or its `scoring` part switched off, or no loadable copy of the skill, makes the
// scoring unusable - no line, no hold, stacks included. A user-invocable-only copy still grades a typed stack, so it is
// usable but never on by itself. Then ALFRED_CODE_SCORING (on when unset, B1), which the mode file sets through the loader.
// Mode inheritance D3: where the scoring switch's value came from - the workspace member whose mode file holds it, else the env.
// mode-settings.mts is required on use, as in heldHere above: a copy route without it reads 'env'.
function scoringSource(root: string, env: Env): string
{
    try
    {
        const entry = (require('./mode-settings.mts') as typeof import('./mode-settings.mts')).inheritedMode(root, 'ALFRED_CODE_SCORING', env);
        return entry ? `inherited from ${entry.from}` : 'env';
    }
    catch { return 'env'; }
}
export function scoringState(root: string, sessionId: unknown, env: Env = process.env): ScoringState
{
    const state: ScoringState = { usable: false, on: false, level: 80, rounds: 3, end: 'rounds', stall: 3, outputs: [...SCORING_AUTOMATIC], ignored: [], source: 'env', copy: null };
    try
    {
        Object.assign(state, { level: scoringLevel(env), rounds: scoringRounds(env), end: scoringEnd(env), stall: scoringStall(env), floor: scoringFloor(env), ...scoringOutputs(env) });
        state.source = scoringSource(root, env);
        if (standDown('communication-reminder', env, []) || partOff('communication-reminder', 'scoring', env)
            || standDown('guard-stop-contract', env, []) || partOff('guard-stop-contract', 'scoring', env)) return state;
        const copy = SCORING_SKILLS.map((n) => skillCopyState(root, n, env)).find((c) => c !== 'absent') || 'absent';
        state.copy = copy;   // the ON line tells a user-invocable-only copy from a switch that is off
        if (copy === 'absent' || copy === 'off') return state;
        state.usable = true;
        if (copy === 'user-invocable-only') return state;
        state.on = switchOn('SCORING', env);
        return state;
    }
    catch { return { ...state, usable: false, on: false }; }
}
// A typed stack names the skill as a word of the prose: the slash form anywhere, a `<command-args>` row counting (the `>`
// and `<`), or the bare name right after a usage word - 'using', 'with', 'via', 'run', 'stack', 'through'. A bare name in
// other prose ('why did mode-output-scoring not run?') is talk about the tool, never a stack (final review 4).
export const STACK_RE = /(?:^|[\s(>])(?:\/|(?:using|with|via|run|stack|through)\s+(?:the\s+)?)mode-output-scor(?:ing|er)(?=[\s.,;:)!?<]|$)/i;
export const stackNamed = (text: unknown): boolean => STACK_RE.test(proseOf(String(text || '')));
// The skills that READ a plan rather than write one (the backstop's T2 exemption), and the names producerMarks looks for.
export const PLAN_READERS = Object.freeze(['task-implement', 'task-verify-plan', 'task-verify-code']);
const MARKED = Object.freeze([...PLAN_READERS, ...SCORING_SKILLS]);
// The names in `names` one raw transcript row marks: an assistant Skill call, or a typed user row (never a tool result)
// holding a `<command-name>`. A row cut short, or not JSON, marks nothing.
export function producerMarks(line: string, names: readonly string[] = MARKED): string[]
{
    let row: Row | null;
    try { row = JSON.parse(line); } catch { return []; }
    const found = new Set<string>();
    const content = row && row.message && row.message.content;
    if (row && row.type === 'assistant' && Array.isArray(content))
        for (const c of content) if (c && c.type === 'tool_use' && c.name === 'Skill' && c.input) found.add(bareSkill(String(c.input.skill || '').replace(/^\//, '')));
    if (row && row.type === 'user')
    {
        const texts = typeof content === 'string' ? [content]
            : Array.isArray(content) && !content.some((c) => c && c.type === 'tool_result') ? content.filter((c) => c && c.type === 'text').map((c) => String(c.text || '')) : [];
        for (const t of texts) for (const m of t.matchAll(/<command-name>\s*\/?([^<\s]+)\s*<\/command-name>/g)) found.add(bareSkill(m[1]));
    }
    return names.filter((n) => found.has(n));
}
// The draft folders, `<dir>/<session>/<slug>/`, which sweepStale (files only) does not take: a session folder goes once
// its newest file is older than STALE_MS (an empty one by its own time), at most once a day per dir, inside the same
// 50ms budget. A symlink is never followed, and a folder that leaves the project through a link is never stamped or swept (leavesProject).
export function sweepScoringFolders(dir: string, { now = Date.now(), project = process.env.CLAUDE_PROJECT_DIR }: { now?: number | undefined; project?: string | undefined } = {}): number
{
    if (!dir || leavesProject(dir, project)) return 0;
    const stamp = sweepStamp(dir, 'scoring');
    try { if (now - fs.statSync(stamp).mtimeMs < SWEEP_EVERY_MS) return 0; } catch { /* no stamp yet - this call sweeps */ }
    try { fs.writeFileSync(stamp, ''); const t = new Date(now); fs.utimesSync(stamp, t, t); } catch { return 0; }
    const deadline = Date.now() + STALE_BUDGET_MS;
    const newest = (at: string, depth: number): number =>
    {
        let n = -Infinity;
        for (const e of fs.readdirSync(at, { withFileTypes: true }))
        {
            const p = path.join(at, e.name);
            if (e.isFile()) n = Math.max(n, fs.statSync(p).mtimeMs);
            else if (e.isDirectory() && depth < 3) n = Math.max(n, newest(p, depth + 1));
        }
        return n;
    };
    let removed = 0;
    try
    {
        for (const e of fs.readdirSync(dir, { withFileTypes: true }))
        {
            if (!e.isDirectory()) continue;
            if (Date.now() > deadline) break;
            const at = path.join(dir, e.name);
            try
            {
                const n = newest(at, 1);
                if (now - (n === -Infinity ? fs.statSync(at).mtimeMs : n) > STALE_MS) { fs.rmSync(at, { recursive: true, force: true }); removed++; }
            }
            catch { /* gone or unreadable - the next sweep */ }
        }
    }
    catch { /* no dir */ }
    return removed;
}
