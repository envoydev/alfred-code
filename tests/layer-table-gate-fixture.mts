// TEST HELPER (not shipped): the isolated project, the transcript builders and the hook runs the layer-table-gate-*.test.mts suites share.
// The guided walks' layer turn must carry the pasted table before its selection ask. The prose mandate failed in a real setup run:
// the agents ask named rows 3-5, 11-19, 32-34 and the user answered 'I do not see any table'. The plugin hook denies that ask - both
// directions are pinned in the suites. Importing this module isolates the environment (2.1.5 M5): no inherited stack env, entrypoint or
// project dir, and a write under os.tmpdir()'s docs root fails the suite.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync, type SpawnSyncReturns } from 'node:child_process';
import { isolateHookSuite, verdictResult, verdictOf } from '../scripts/hook-test-env.mts';

// 2.1.5 M5: no inherited stack env, entrypoint or project dir, and the suite fails on a write under os.tmpdir()'s docs root.
// The hook writes its block row under CLAUDE_PROJECT_DIR || cwd: every spawn runs in the suite's own project, or the
// rows land in the checkout's real ledger (audit 2026-10-08: 494 nosession.jsonl rows were this suite's).
export const { project } = isolateHookSuite({ ownTmp: true });
// Guard prompt classes (2026-12-03): the route blocks deny by default; this suite reads the ask mechanics, which guard level 'high' keeps (today's result).
process.env.ALFRED_CODE_GUARD_LEVEL = 'high';
export type Env = NodeJS.ProcessEnv;
export type Row = Record<string, unknown>;
// verdictResult reads the spawn result of a hook: `status` is the one-word decision, `stderr` the guard's own reason.
export interface Verdicted { status: ReturnType<typeof verdictOf>; stdout: string; stderr: string }
export const verdicted = (r: SpawnSyncReturns<string>): Verdicted => {
  const v = verdictResult({ status: r.status, stdout: r.stdout, stderr: r.stderr });
  return { status: v.status, stdout: r.stdout, stderr: String(v.stderr) };
};
// The helpers read an ask or a deny from stdout: only the exit codes 0 and 2 pass on as a status.
export const asRun = (r: Verdicted) => ({ status: typeof r.status === 'number' ? r.status : null, stdout: r.stdout, stderr: r.stderr });
export interface AskOption { label: string; description: string; preview?: string }
export interface AskQuestion { question: string; header?: string; multiSelect?: boolean; options?: AskOption[] }
export interface AskInput { questions: [AskQuestion, ...AskQuestion[]] }
export interface AskResponse { questions: AskInput['questions']; answers?: Record<string, string> | string[]; annotations?: Record<string, unknown> }
export const inProject = (env: Env = {}) => ({ cwd: project, env: { ...process.env, CLAUDE_PROJECT_DIR: project, ...env } });

export const HOOK = path.join(import.meta.dirname, '..', 'setup-plugin', 'hooks', 'guard-layer-table.js');
export const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'layer-table-'));
// A transcript file of its own for each call: the rows as JSON lines.
export const transcriptOf = (rows: Row[]): string => {
  const p = path.join(TMP, `${Math.random().toString(36).slice(2)}.jsonl`);
  fs.writeFileSync(p, rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
  return p;
};

export const typed = (text: string): Row => ({ type: 'user', message: { role: 'user', content: text } });
export const say = (text: string): Row => ({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text }] } });
export const call = (id: string, name: string, input: unknown): Row => ({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id, name, input }] } });
export const result = (id: string, content: string | Row[], is_error = false): Row => ({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content, is_error }] } });
export const table = (layer: string): Row => call('t1', 'Bash', { command: `node "$TMP/repo/scripts/stack-select.js" --selection "$TMP/raw.json" --table ${layer} --recs r.json` });
export const ask: AskInput = { questions: [{ question: 'Keep as shown?', header: 'Agents', multiSelect: false, options: [{ label: 'Recommended', description: 'x' }, { label: 'All', description: 'y' }] }] };

// The same ask worded as the walk's layer template: an earlier one of these is the table's own decision (B2).
export const layerWorded: AskInput = { questions: [{ ...ask.questions[0], question: 'Agents: keep the marked rows?' }] };

export function run(rows: Row[], input: AskInput = ask, env: Env = {}) {
  const p = transcriptOf(rows);
  const r = spawnSync(process.execPath, [HOOK], { input: JSON.stringify({ tool_name: 'AskUserQuestion', tool_input: input, transcript_path: p }), encoding: 'utf8', ...inProject(env) });
  return verdicted(r);
}

// At PostToolUse the ask's own message is on disk, so the paste and banner checks run there too, and a failed check
// replaces the answers through `updatedToolOutput`: the stored result carries the marker every reader below already
// counts. runPost writes the ask's own call row, as Claude Code has by then.
export const ANS: AskResponse = { questions: ask.questions, answers: { 'Keep as shown?': 'Recommended' }, annotations: {} };
// Every call gets a session of its own unless the case names one: the hold's printed-table marker is keyed on the session and the
// table call's id, so a shared id would carry one case's marker into the next. A case that spans a hold and its answer names it.
export const freshSession = () => `lt-${Math.random().toString(36).slice(2)}`;
export const markerOf = (session: string, id: string) => path.join(os.tmpdir(), `alfred-layer-printed-${session}-${id}`);
export function runPost(rows: Row[], toolResponse: AskResponse = ANS, env: Env = {}, input: AskInput = ask, session: string = freshSession()) {
  const p = transcriptOf([...rows, call('a9', 'AskUserQuestion', input)]);
  const r = spawnSync(process.execPath, [HOOK], { input: JSON.stringify({ hook_event_name: 'PostToolUse', tool_name: 'AskUserQuestion', tool_input: input,
    session_id: session, tool_use_id: 'a9', tool_response: toolResponse, transcript_path: p }), encoding: 'utf8', ...inProject(env) });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr, out: r.stdout.trim() ? JSON.parse(r.stdout) : null };
}
export const voided = (r: { status: number | null; out: { decision?: string } | null }) => r.status === 0 && !!r.out && r.out.decision === 'block';
export const UNPASTED = (): Row[] => [typed('/alfred-code:init'), say('[step 5/12 - agents] adjust the agent roster · next: skills'), table('agents'), result('t1', ' 1  x\ntotal: 43 agents - if fewer')];

// F27 (the 2026-10-28 fix run, live): Sonnet answered six voids with thinking and the ask, no text block - the table
// written in thinking, which is never on screen - whatever the void line said. So the gate prints the table itself: in
// the block reason, which the user sees in full, and the replaced answer says so. The re-ask then passes unpasted.
export const printedOf = (reason: string) => reason.split('\n').slice(1, -1).join('\n');
export const thought = (): Row => ({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'thinking', thinking: '```\n 1  x\ntotal: 43 agents - if fewer\n```', signature: 's' }] } });

// The gate's blocks are route blocks (guard prompt classes, 2026-12-03): a deny opens with the route lead line, which `afterLead` cuts.
export const afterLead = (text: string) => text.replace(/^Not asked - take this route instead: [^\n]*\n/, '');

export const denied = (n: number, layer = 'skills'): Row[] => [call(`a${n}`, 'AskUserQuestion', ask), result(`a${n}`, `alfred-code layer-table gate: the ${layer} table ran but its output is not in your message`, true)];

// validate's own audit battery (--redundant/--missing/--evidence-gaps/--judgment) redirects to a
// file and prints no `total: N <layer>` footer, so its proof is the rendered table's own state
// word instead - and, its result being always empty, an empty result never excuses it (the B2 tests below).
export const audit = (flag: string): Row => call('t1', 'Bash', { command: `node "$TMP/repo/scripts/stack-select.js" --${flag} --installed i.json --recs r.json > "$TMP/${flag}.out"` });
export const own = (text: string): Row[] => [{ type: 'assistant', message: { id: 'm9', role: 'assistant', content: [{ type: 'text', text }] } }];

// 2026-10-06: 'No tables with hooks, skills, agents, rules are shown' - a walk that never RAN a layer's table
// asked that layer's selection with nothing on screen; the gate above judges only a table that ran.
export const layerAsk = (q: string): AskInput => ({ questions: [{ question: q, header: 'Layer', multiSelect: false, options: [{ label: 'Keep the marked rows (Recommended)', description: 'x' }, { label: 'Pick', description: 'y' }] }] });
export const recompute = call('r1', 'Bash', { command: 'node "$TMP/repo/scripts/stack-select.js" --selection raw.json > "$TMP/select.out"' });

// 5e550021 printed 6 of configure's 13 banners, 5e550050 2 of validate's 12. Inside a guided run that has printed a
// banner, every step from the first banner seen to the highest must have printed one.
export const b = (n: number, of = 13, name = 'x'): Row => say(`[step ${n}/${of} - ${name}] something · next: y`);

// ------------------------------------------------------------------ 2026-10-21: a skipped layer question
// A real init run printed the hooks table, narrated 'all 17 hooks are currently set to recommended. Next I'll decide
// which to keep' and moved on; the plugins layer rendered its own table through `node -e` and went straight to the
// prerequisite check. No ask followed either table, so the ask-time gate above never fired. The same hook now also
// judges the walk's next Bash step: inside a typed init / configure walk, the latest layer table needs an answered ask
// before the walk moves on, and init (which walks all six layers) needs every earlier layer's table to have run.
export function runBash(rows: Row[], command: string, id = 'own') {
  const p = transcriptOf(rows);
  const r = spawnSync(process.execPath, [HOOK], { input: JSON.stringify({ tool_name: 'Bash', tool_input: { command }, transcript_path: p, tool_use_id: id }), encoding: 'utf8', ...inProject() });
  return verdicted(r);
}
export const tbl = (layer: string, id = `t-${layer}`): Row => call(id, 'Bash', { command: `node "$TMP/repo/scripts/stack-select.js" --selection "$TMP/raw.json" --table ${layer} --recs r.json` });
export const paste = (layer: string, n = 9): Row => say('```\n 1 | x\ntotal: ' + n + ' ' + layer + '\n```');
export const answered = (layer: string, q?: string): Row[] => [call(`q-${layer}`, 'AskUserQuestion', layerAsk(q || `${layer.charAt(0).toUpperCase()}${layer.slice(1)}: keep the marked rows?`)), result(`q-${layer}`, 'User has answered your questions: "x"="Keep the marked rows (Recommended)"')];
export const walked = (layer: string): Row[] => [tbl(layer), result(`t-${layer}`, `total: 9 ${layer}`), paste(layer), ...answered(layer)];
export const EMIT = 'node "$TMP/repo/scripts/stack-select.js" --selection "$TMP/raw.json" --emit "$TMP/selection.txt" --hooks-answered --check --defer-init > "$TMP/select.out"';
export const FIRST4 = ['rules', 'agents', 'skills'].flatMap(walked);
