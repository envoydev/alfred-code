// TEST HELPER (not shipped): the transcript rows and the analyzer run shared by the analyze-usage-*.test.mts suites
// (report, denials, hook-blocks, scorecard and the rest). Nothing here asserts.
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert';
import { after } from 'node:test';
import type { Tree } from './usage-fixture.mts';
import * as usageFx from './usage-fixture.mts';

export const defined = <T,>(value: T | undefined): T => { assert.ok(value !== undefined, 'the value is missing'); return value; };

export const SCRIPT = path.join(import.meta.dirname, '..', 'scripts', 'analyze-usage.js');

export const line = (o: unknown) => JSON.stringify(o) + '\n';
export const usage = (input: number, cc: number, cr: number, out: number) => ({
  input_tokens: input, cache_creation_input_tokens: cc, cache_read_input_tokens: cr, output_tokens: out,
});

export function writeFixture(dir: string) {
  const file = path.join(dir, 'session.jsonl');
  fs.writeFileSync(file,
    // msg m1, duplicated line with identical usage - must count ONCE
    line({ type: 'assistant', timestamp: '2026-07-15T07:00:00.000Z', message: { id: 'm1', model: 'claude-sonnet-5', usage: usage(10, 100, 1000, 50), content: [{ type: 'tool_use', id: 't1', name: 'Read', input: { file_path: 'x.cs' } }] } }) +
    line({ type: 'assistant', timestamp: '2026-07-15T07:00:01.000Z', message: { id: 'm1', model: 'claude-sonnet-5', usage: usage(10, 100, 1000, 50), content: [] } }) +
    line({ type: 'user', timestamp: '2026-07-15T07:00:02.000Z', message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: 'abcd'.repeat(100) }] } }) +
    // msg m2, attributed to a skill
    line({ type: 'assistant', timestamp: '2026-07-15T07:10:00.000Z', attributionSkill: 'csharp', message: { id: 'm2', model: 'claude-sonnet-5', usage: usage(5, 0, 2000, 30), content: [] } }) +
    // msg m3, outside the test window
    line({ type: 'assistant', timestamp: '2026-07-15T09:00:00.000Z', message: { id: 'm3', model: 'claude-sonnet-5', usage: usage(1, 0, 5000, 10), content: [] } }),
  );
  return file;
}

export function run(args: string[]) {
  return JSON.parse(execFileSync('node', [SCRIPT, ...args, '--json'], { encoding: 'utf8' }));
}

// --- the audit's analyzer defects: each test pins a number a shipped report got wrong ---

// Every folder tmp() makes is removed once the file's tests end, a test that failed half-way included.
export const madeDirs: string[] = [];
after(() => { for (const dir of madeDirs) fs.rmSync(dir, { recursive: true, force: true }); });
export function tmp() { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'analyze-usage-')); madeDirs.push(dir); return dir; }
export function fixture(dir: string, records: object[]) {
  const file = path.join(dir, 'session.jsonl');
  fs.writeFileSync(file, records.map(line).join(''));
  return file;
}
export const bash = (id: string, command: string) => ({
  type: 'assistant', timestamp: '2026-07-15T07:00:00.000Z',
  message: { id: `m-${id}`, model: 'claude-sonnet-5', usage: usage(1, 0, 10, 1), content: [{ type: 'tool_use', id, name: 'Bash', input: { command } }] },
});
export const result = (id: string, extra?: object) => ({
  type: 'user', timestamp: '2026-07-15T07:00:01.000Z',
  message: { content: [{ type: 'tool_result', tool_use_id: id, content: 'ok', ...(extra || {}) }] },
});

// A FORK's transcript opens as a copy of its parent's rows, each still carrying the parent's id
// under `session_id` (the camel-case `sessionId` is rewritten to the fork's own): two forks of one conversation shared 90-92 assistant ids with their parent and the
// rollup counted that run three times; the dedupe was done by hand (measured).
// The id is a CANDIDATE parent, never the verdict: `/clear` starts a new session whose rows keep
// the previous session's `session_id`, and reading that as a copied prefix labelled 21 of 115
// audited sessions (329.4M tokens) 'already billed elsewhere' and blanked their scorecards. The
// proof is the MESSAGE - the parent's own transcript holding that assistant message id.
export const OWN_SID = '22222222-2222-4222-8222-222222222222';
export const PARENT_SID = '11111111-1111-4111-8111-111111111111';
export function forkFixture(dir: string, { parentRows, ownRows, parentFile = true }: { parentRows: object[]; ownRows: object[]; parentFile?: boolean }) {
  const file = path.join(dir, OWN_SID + '.jsonl');
  fs.writeFileSync(file, ownRows.map(line).join(''));
  if (parentFile) fs.writeFileSync(path.join(dir, PARENT_SID + '.jsonl'), parentRows.map(line).join(''));
  return file;
}

// The done gate and the root-cause trigger are LOG-ONLY probes (2026-09-25): guard-stop-contract.js
// writes where each skill was needed, and the analyzer counts what the session did about it.
export const tool = (id: string, name: string, input: object, ts?: string) => ({
  type: 'assistant', timestamp: ts || '2026-07-15T07:00:00.000Z',
  message: { id: `m-${id}`, model: 'claude-sonnet-5', usage: usage(1, 0, 10, 1), content: [{ type: 'tool_use', id, name, input }] },
});
export const doneRow = (detail: object) => line({ ts: '2026-07-15T07:00:05.000Z', hook: 'guard-stop-contract.js', event: 'Stop', tool: '', mode: 'probe', kind: 'done-gate',
  reason: 'probe: a done claim - logged, not held', detail: { claim: 'Fixed', file: 'src/a.js', run: null, skill: false, tests: 'declared', rule: null, outcome: 'unrun', ...detail } });
export const redRow = (id: string, extra?: object) => line({ ts: '2026-07-15T07:00:01.000Z', hook: 'guard-stop-contract.js', event: 'PostToolUseFailure', tool: 'Bash', mode: 'probe', kind: 'root-cause',
  reason: 'probe: a red npm test run - logged, nothing injected', detail: { run: 'npm test', key: 'npm test', tool_use_id: id, agent: null, agent_type: null, ...(extra || {}) } });

// ---------- the efficiency scorecard ----------
// Each row is a measured practice with a denominator; these pin the classifiers on synthetic
// transcripts so a regex drift cannot silently move a rate the observation week is read from.
export 
const scAsst = (id: string, ts: string, u: object, content: object[], extra = {}) => line({ type: 'assistant', timestamp: ts, message: { id, model: 'claude-sonnet-5', usage: u, content, ...extra } });
export const scHuman = (ts: string, text: string) => line({ type: 'user', timestamp: ts, message: { content: text } });
export const toolRes = (ts: string, id: string, text: string, isError?: boolean) => line({ type: 'user', timestamp: ts, message: { content: [{ type: 'tool_result', tool_use_id: id, content: text, ...(isError ? { is_error: true } : {}) }] } });
export const scBash = (id: string, cmd: string) => ({ type: 'tool_use', id, name: 'Bash', input: { command: cmd } });
export const scT = (n: number) => `2026-07-15T07:${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}.000Z`;
export const endTurn = (id: string, ts: string, text: string) => scAsst(id, ts, usage(1, 0, 100, 5), [{ type: 'text', text }], { stop_reason: 'end_turn' });

// --- INVENTORY vs USE: the complement the report never had ---
// The analyzer counted consumption and never what was installed and never touched, so
// 'unused in this corpus' was an ad-hoc script every time it was asked. These fixtures pin
// one detection branch per layer plus the unused complement.

// A synthetic install: two skills reached three different ways, one never; an agent whose
// frontmatter PRELOADS a skill; an always-on rule, a path-scoped rule with a glob the session
// matches, one named only by the shell-route notice, and one nothing touches.
export function writeInventory(root: string) {
  const claude = path.join(root, '.claude');
  const mk = (p: string) => fs.mkdirSync(p, { recursive: true });
  mk(path.join(claude, 'skills'));
  mk(path.join(claude, 'agents'));
  mk(path.join(claude, 'rules'));
  for (const s of ['alpha-skill', 'beta-skill', 'gamma-skill', 'delta-skill']) {
    mk(path.join(claude, 'skills', s));
    fs.writeFileSync(path.join(claude, 'skills', s, 'SKILL.md'), `---\nname: ${s}\ndescription: "fixture"\n---\n\nbody\n`);
  }
  fs.writeFileSync(path.join(claude, 'agents', 'demo-implementer.md'),
    '---\nname: demo-implementer\ndescription: fixture seat\nmodel: sonnet\nskills:\n  - gamma-skill\n  - demo-plugin:preloaded-helper\n---\n\nbody\n');
  fs.writeFileSync(path.join(claude, 'agents', 'unused-agent.md'), '---\nname: unused-agent\ndescription: never dispatched\n---\n\nbody\n');
  fs.writeFileSync(path.join(claude, 'rules', 'baseline-demo.md'), '---\ndescription: always-on, no paths\n---\n\nbody\n');
  fs.writeFileSync(path.join(claude, 'rules', 'demo-conventions.md'), '---\npaths: ["**/*.cs"]\n---\n\nbody\n');
  fs.writeFileSync(path.join(claude, 'rules', 'shell-only-conventions.md'), '---\npaths: ["**/*.sql"]\n---\n\nbody\n');
  fs.writeFileSync(path.join(claude, 'rules', 'other-conventions.md'), '---\npaths: ["**/*.{ts,tsx}"]\n---\n\nbody\n');
  fs.writeFileSync(path.join(root, '.mcp.json'), JSON.stringify({ mcpServers: { 'alfred-navigation': {}, 'alfred-documentation': {} } }));
  const pluginsFile = path.join(root, 'installed_plugins.json');
  fs.writeFileSync(pluginsFile, JSON.stringify({ version: 2, plugins: { 'demo-plugin@market': [{ scope: 'user' }], 'typescript-lsp@market': [{ scope: 'user' }], 'hooks-only-plugin@market': [{ scope: 'user' }] } }));
  return { claude, pluginsFile };
}

export const invAsst = (id: string, ts: string, content: object[]) => ({
  type: 'assistant', timestamp: ts,
  message: { id, model: 'claude-sonnet-5', usage: usage(1, 0, 10, 1), content },
});
export const use = (id: string, name: string, input: object) => ({ type: 'tool_use', id, name, input });

export interface InvRow { name: string; how: string[]; used: string; source: string; firstUse: string | null; sessionsUsed: number; installedIn: number; ofSessions: number }
export const invRow = (rows: InvRow[], name: string): InvRow | undefined => rows.find((r) => r.name === name);

// --- family A of the 2026-09-22 audit remediation: one test per fixed cluster ---
export 
const cli = (args: string[]) => {
  const r = spawnSync('node', [SCRIPT, ...args], { encoding: 'utf8' });
  return { status: r.status, out: `${r.stdout}${r.stderr}` };
};
export const navCall = (id: string, name: string, input = {}) => ({ type: 'tool_use', id, name, input });
export function navTranscript(file: string, calls: { id: string }[], results: Record<string, { text: string; error?: boolean }> = {}) {
  let body = '';
  calls.forEach((c, n) => {
    body += scAsst(`m-${c.id}`, scT(2 * n), usage(1, 0, 100, 5), [c]);
    const r = results[c.id];
    body += toolRes(scT(2 * n + 1), c.id, r ? r.text : 'ok', r && r.error);
  });
  fs.writeFileSync(file, body);
}

// The analyzer as a command, in `cwd` (a folder of the tree), on the tree's own config dir and HOME.
export function usageCli(t: Tree, cwd: string, args: string[], after: Record<string, string> = {}) {
  const env = { ...process.env, ...t.env };
  for (const k of Object.keys(env)) if (k.startsWith('ALFRED_CODE_') || k === 'CLAUDE_CODE_SESSION_ID') delete env[k];
  Object.assign(env, after);
  try {
    const out = execFileSync('node', [SCRIPT, ...args], { cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    return { code: 0, out, err: '' };
  } catch (e) {
    if (!(e instanceof Error && 'status' in e)) throw e;
    return { code: typeof e.status === 'number' ? e.status : null, out: 'stdout' in e ? String(e.stdout || '') : '', err: 'stderr' in e ? String(e.stderr || '') : '' };
  }
}
export const scopeTree = (extra = {}) => usageFx.tree({
  ws: { stamp: true, git: true, record: { role: 'root', children: ['api', 'web'] } },
  'ws/api': { stamp: true, git: true, record: { parent: '..' } },
  'ws/web': { stamp: true, git: true, record: { parent: '..' } },
  ...extra,
});

// --- W2 Task 3: the split rollup and the per-project inventory ---

// The root `ws` with `api` and `web`, two sessions each at their own hour; `extra` adds tree entries.
export function rollupTree(extra = {}, members = ['ws', 'ws/api', 'ws/web']) {
  const t = scopeTree(extra);
  let hour = 0;
  for (const rel of members) for (const n of [1, 2]) usageFx.session(t, t(rel), `s-${rel.replace('/', '-')}-${n}`, { at: Date.parse('2026-11-01T00:00:00.000Z') + 3600000 * ++hour });
  return t;
}
export const rollupCli = (t: Tree, cwd: string, args: string[], env: Record<string, string> = {}) => {
  const r = usageCli(t, cwd, args, env);
  assert.strictEqual(r.code, 0, r.err);
  return r.out;
};
export const putLedger = (dir: string, sid: string, rows: string[]) => { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, `${sid}.jsonl`), rows.join('')); };
