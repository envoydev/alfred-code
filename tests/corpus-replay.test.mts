// The replay harness has to be trustworthy before its verdicts mean anything: a bug here reports a
// live gate as dead, or worse, a dead gate as live. These run it over a SYNTHETIC corpus with a
// known answer, so they need no session data and run in CI.
import { spawnSync } from 'node:child_process';
import assert from 'node:assert';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const require = createRequire(import.meta.url);
delete process.env.CLAUDE_CODE_ENTRYPOINT; // the runner's own entrypoint (sdk-cli under claude -p) never decides a case - hook-prelude.mts unattended()
for (const k of Object.keys(process.env)) if (k.startsWith('ALFRED_CODE_')) delete process.env[k]; // C19: the session's own stack env never decides a case
// The hooks the replay spawns read the variables of the project the cwd sits in: run from a temp dir, so this checkout's
// own mode switches (its local settings) never decide a case.
const REPLAY_CWD = fs.mkdtempSync(path.join(os.tmpdir(), 'replay-cwd-'));
process.chdir(REPLAY_CWD);
// Every corpus a test writes sits in one folder, removed when the file ends.
const CORPORA = fs.mkdtempSync(path.join(os.tmpdir(), 'replay-corpora-'));
// Out of it before it goes: Windows refuses to remove the folder a process stands in (EBUSY).
test.after(() => {
  process.chdir(os.tmpdir());
  fs.rmSync(REPLAY_CWD, { recursive: true, force: true });
  fs.rmSync(CORPORA, { recursive: true, force: true });
});

const SCRIPT = path.join(import.meta.dirname, '..', 'scripts', 'corpus-replay.mts');

type Row = Record<string, unknown>;
type ReplayJob = ReturnType<(typeof import('../scripts/corpus-replay/effects.mts'))['extract']>['jobs'][number];

function corpus(rows: Row[]): string {
  const dir = fs.mkdtempSync(path.join(CORPORA, 'corpus-'));
  fs.writeFileSync(path.join(dir, 'session.jsonl'), rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
  return dir;
}
const toolRow = (name: string, input: Row, cwd?: string): Row => ({
  type: 'assistant', cwd: cwd || '/tmp/some-project',
  message: { content: [{ type: 'tool_use', name, input }] },
});
function run(dir: string, ...args: string[]): { out: string; err: string; status: number | null } {
  const r = spawnSync(process.execPath, [SCRIPT, '--corpus', dir, '--jobs', '4', ...args], { encoding: 'utf8' });
  return { out: r.stdout, err: r.stderr, status: r.status };
}
const rowFor = (out: string, route: string): string => (out.split('\n').find((l) => l.startsWith(`| ${route} |`)) || '');

test('corpus-replay: one Bash payload fans out to every Bash-wired guard', () => {
  const dir = corpus([toolRow('Bash', { command: 'ls -la' })]);
  const { out } = run(dir, '--extract-only');
  for (const h of ['protected-force-push', 'catastrophic-rm', 'read-whole-file', 'secret-value', 'ungated-commit', 'cross-project-write', 'config-protection']) {
    assert.match(out, new RegExp(`guard-${h}\\.js::PreToolUse:Bash`), `${h} must see a Bash payload`);
  }
});

test('corpus-replay: identical payloads are replayed once', () => {
  const dir = corpus([toolRow('Bash', { command: 'git status' }), toolRow('Bash', { command: 'git status' })]);
  const { err } = run(dir, '--extract-only');
  assert.match(err, /tool_use 2\b/, 'both blocks are extracted');
  assert.match(err, /unique replay jobs: 9\b/, 'but dedupe leaves one job per Bash route (the post-compaction hold is the eighth, audit 2026-10-10 C09, the web-command shell row the ninth)');
});

test('corpus-replay: a payload the guard must block is counted as fired', () => {
  // A recursive rm of $HOME is the catastrophic-rm guard's whole reason to exist. If the harness
  // cannot see THIS fire, no verdict it prints about any gate is worth reading.
  const dir = corpus([toolRow('Bash', { command: 'rm -rf ~' })]);
  const { out } = run(dir, '--hook', 'catastrophic-rm');
  assert.match(rowFor(out, 'guard-catastrophic-rm.js::PreToolUse:Bash'), /\| 1 \| 100\.00% \| 0 \| /, 'blocked, so fired');
});

test('corpus-replay: a guard that never fires is reported DEAD and exits non-zero', () => {
  const dir = corpus([toolRow('Bash', { command: 'echo hello' })]);
  const { out, status } = run(dir, '--hook', 'catastrophic-rm');
  assert.match(rowFor(out, 'guard-catastrophic-rm.js::PreToolUse:Bash'), /DEAD/, 'a benign echo fires nothing');
  assert.equal(status, 1, 'a dead route fails the run');
});

test('corpus-replay: --corpus with no folder is one error line and exit 1, not a TypeError', () => {
  const r = spawnSync(process.execPath, [SCRIPT, '--corpus'], { encoding: 'utf8' });
  assert.equal(r.status, 1, r.stdout);
  assert.deepStrictEqual(r.stderr.trim().split('\n'), ['corpus-replay: --corpus needs a folder']);
});

test('corpus-replay: a flag it does not know is refused, never a silent replay of the whole corpus', () => {
  const dir = corpus([toolRow('Bash', { command: 'echo hello' })]);
  const { out, err, status } = run(dir, '--hooks', 'catastrophic-rm', '--extract-only');
  assert.equal(status, 1, out);
  assert.equal(err, 'corpus-replay: unknown argument --hooks\n');
});

test('corpus-replay: a report path that cannot be written leaves no transcript text behind in the temp folder', () => {
  const dir = corpus([toolRow('Bash', { command: 'rm -rf ~' })]);
  const temp = fs.mkdtempSync(path.join(CORPORA, 'temp-'));
  const out = path.join(dir, 'missing', 'report.json');
  const r = spawnSync(process.execPath, [SCRIPT, '--corpus', dir, '--hook', 'catastrophic-rm', '--out', out], { encoding: 'utf8', env: { ...process.env, TMPDIR: temp, TEMP: temp, TMP: temp } });
  assert.notEqual(r.status, 0, 'the write fails the run');
  assert.match(r.stderr, /ENOENT/);
  assert.deepEqual(fs.readdirSync(temp).filter((name) => name.startsWith('corpus-replay-')), []);
});

test('corpus-replay: one stop per transcript is the last answer, with its own transcript prefix', () => {
  const { extract } = require('../scripts/corpus-replay/effects.mts') as typeof import('../scripts/corpus-replay/effects.mts');
  const answer = (t: string): Row => ({ type: 'assistant', cwd: '/tmp/p', message: { content: [{ type: 'text', text: t.repeat(300) }] } });
  const dir = corpus([answer('a'), { type: 'user', cwd: '/tmp/p', message: { content: 'next please' } }, answer('b')]);
  const stops = extract([path.join(dir, 'session.jsonl')], { stops: 1 }).jobs.filter((j) => j.route.endsWith('::Stop'));
  assert.deepEqual(stops.map((j) => j.prefix?.upto), [2]);
});

test('corpus-replay: an always-on injector is not mislabelled as noisy', () => {
  // communication-reminder injects the budget on EVERY prompt. Reading its 100% as a false-positive
  // rate would send a maintainer to fix a hook that is working exactly as designed.
  const dir = corpus([{ type: 'user', cwd: '/tmp/some-project', message: { content: 'do the thing' } }]);
  const { out } = run(dir, '--hook', 'communication-reminder.js::UserPromptSubmit');
  assert.match(rowFor(out, 'communication-reminder.js::UserPromptSubmit'), /by design/, 'labelled by design');
});

test('corpus-replay: a Stop route replays a real transcript prefix', () => {
  const dir = corpus([
    toolRow('Bash', { command: 'ls' }),
    { type: 'assistant', cwd: '/tmp/some-project', message: { content: [{ type: 'text', text: 'x'.repeat(400) }] } },
  ]);
  const { out, err } = run(dir, '--hook', 'guard-stop-contract.js::Stop');
  assert.match(err, /stop points 1\b/, 'the long answer is a stop point');
  assert.match(rowFor(out, 'guard-stop-contract.js::Stop'), /\| 1 \|/, 'and it is replayed');
});

test('corpus-replay: nothing is written outside the scratch dir', () => {
  // The guards append a block row to <docs-path>/hook-blocks and keep session state there. Replaying
  // 120k payloads with that pointed at a real project would forge a field ledger out of history -
  // so the harness points every guard's docs root and config dir at its own scratch. Pin that by
  // making the replayed payload's cwd the corpus itself and checking nothing appeared in it.
  const dir = fs.mkdtempSync(path.join(CORPORA, 'corpus-'));
  fs.writeFileSync(path.join(dir, 'session.jsonl'),
    JSON.stringify(toolRow('Bash', { command: 'rm -rf ~' }, dir)) + '\n');
  const { out } = run(dir, '--hook', 'catastrophic-rm');
  assert.match(rowFor(out, 'guard-catastrophic-rm.js::PreToolUse:Bash'), /\| 1 \| 100\.00% \| 0 \| /, 'the payload was replayed and blocked');
  assert.deepEqual(fs.readdirSync(dir).sort(), ['session.jsonl'], 'the project root stays clean');
});

test('corpus-replay: the ROUTES table matches what the installer actually wires', () => {
  // The harness only replays routes it knows about. If a release wires a new matcher and this table
  // is not updated, the new gate is simply never measured - and 'not measured' would read as silence,
  // not as a gap. Pin the two together against meta/stack-manifest.json's `hooks` list, the wiring's
  // one Node home (Phase 7b, R33, deleted the frozen shell/PowerShell twins that used to carry it).
  const manifest: { hooks: { file: string; matcher?: string; active?: boolean }[] } = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', 'meta', 'stack-manifest.json'), 'utf8'));
  const wired = new Set();
  for (const row of manifest.hooks) {
    if (row.active === false || !/^guard-[a-z-]+\.js$/.test(row.file)) continue;
    const spec = row.matcher || '';
    // `@Event` / `@Event:matcher` is a lifecycle wiring; a bare matcher list is PreToolUse.
    const event = spec.startsWith('@') ? spec.slice(1).split(':')[0] : 'PreToolUse';
    if (event === 'SessionStart') continue; // replayed by 1c's config matrix, not by liveness
    // A matcher holding any character outside letters, digits, `_`, `-`, spaces, `,` and `|` is a regular expression
    // (code.claude.com/docs/en/hooks, 'Matcher String Evaluation') - one route, keyed by the whole pattern.
    const regex = event === 'PreToolUse' && !/^[\w\s,|-]+$/.test(spec);
    if (regex) { wired.add(`${row.file}::${event}:/${spec}/`); continue; }
    for (const tool of (event === 'PreToolUse' ? spec.split('|') : [null])) wired.add(`${row.file}::${event}${tool ? ':' + tool : ''}`);
  }
  const known = new Set();
  for (const r of (require('../scripts/corpus-replay/constants.mts') as typeof import('../scripts/corpus-replay/constants.mts')).ROUTES) {
    if (r.pattern) {
      known.add(`${r.hook}::${r.event}:/${r.pattern}/`);
      for (const tool of r.tools) assert.ok(new RegExp(r.pattern).test(tool), `${r.hook}: ${tool} is a name its pattern matches`);
      continue;
    }
    for (const tool of (r.tools || [null])) known.add(`${r.hook}::${r.event}${tool ? ':' + tool : ''}`);
  }
  const missing = [...wired].filter((w) => !known.has(w));
  assert.deepEqual(missing, [], `wired but never replayed: ${missing.join(', ')}`);
});

test('corpus-replay: a transcript-reading guard is actually given its transcript', () => {
  // guard-fresh-session-start sizes the session off the transcript. A payload without
  // `transcript_path` leaves it blind, and a blind gate can never fire - the first full corpus run
  // reported this route DEAD for exactly that reason, which was the harness, not the hook.
  const dir = fs.mkdtempSync(path.join(CORPORA, 'corpus-'));
  // 450k, not 190k: past 200k it PROVES the 1M tier (which is what resolves the window) and clears
  // that tier's 400,000 default trigger. An unresolved window makes no offer at all, so a smaller
  // figure would read DEAD for a second reason and stop testing the harness wiring this case exists for.
  const big = { cache_read_input_tokens: 450000, input_tokens: 20, output_tokens: 20 };
  // Two rows, in that order: the session's own cold FLOOR and then the carry. The gate offers a
  // resume only when the carry minus the floor is a real share of what a message costs, so a
  // one-row fixture recovers nothing by its own arithmetic and would read DEAD for a third reason.
  const floor = { cache_creation_input_tokens: 20000, input_tokens: 20, output_tokens: 20 };
  fs.writeFileSync(path.join(dir, 'session.jsonl'), [
    { type: 'assistant', cwd: dir, message: { id: 'm0', content: [{ type: 'text', text: 'first turn' }], usage: floor } },
    { type: 'assistant', cwd: dir, message: { id: 'm1', content: [{ type: 'text', text: 'x'.repeat(300) }], usage: big } },
    toolRow('Skill', { skill: 'task-solve' }, dir),
  ].map((r) => JSON.stringify(r)).join('\n') + '\n');
  const { out } = run(dir, '--hook', 'guard-fresh-session-start.js::PreToolUse');
  const row = rowFor(out, 'guard-fresh-session-start.js::PreToolUse:Skill');
  assert.doesNotMatch(row, /DEAD/, 'an orchestration run started at 190k must trip the gate');
});

test('corpus-replay: no route replays a shell result since the stop contract\'s probe was dropped (deep review 2026-10-16)', () => {
  const { ROUTES } = require('../scripts/corpus-replay/constants.mts') as typeof import('../scripts/corpus-replay/constants.mts');
  assert.deepStrictEqual(ROUTES.filter((r) => /^PostToolUse/.test(r.event) && !r.noShell).map((r) => r.hook), []);
});

test('corpus-replay: a mid-turn answer is not a stop point', () => {
  // A Stop fires when the TURN ends. Counting every long assistant paragraph fed the gate mid-turn
  // prose - prose that legitimately ends on a question with work still pending, which is what the
  // gate blocks. That definition read 45% on the corpus: a measurement of the harness.
  const answer = (t: string): Row => ({ type: 'assistant', cwd: '/tmp/p', message: { content: [{ type: 'text', text: t }] } });
  const dir = corpus([
    answer('a'.repeat(300)),                                  // mid-turn: more work follows
    toolRow('Bash', { command: 'ls' }),
    answer('b'.repeat(300)),                                  // the real end of the turn
    { type: 'user', cwd: '/tmp/p', message: { content: 'next please' } },
    answer('c'.repeat(300)),                                  // the final answer
  ]);
  const { err } = run(dir, '--extract-only');
  assert.match(err, /stop points 2\b/, 'two turn boundaries, not three long paragraphs');
});

test('corpus-replay: a declared-unexercised route does not read as dead, an undeclared one does', () => {
  // Silence has two causes and they are not the same finding: the gate is broken, or the thing it
  // guards never happened. Declaring the second costs one line and a reason; leaving it undeclared
  // must stay loud, or the run trains its reader to skim past DEAD.
  const { UNEXERCISED } = require('../scripts/corpus-replay/constants.mts') as typeof import('../scripts/corpus-replay/constants.mts');
  assert.ok(UNEXERCISED['guard-protected-force-push.js::PreToolUse:Bash'], 'force-push is declared');
  const dir = corpus([toolRow('Bash', { command: 'echo hi' })]);
  const declared = run(dir, '--hook', 'protected-force-push');
  assert.match(rowFor(declared.out, 'guard-protected-force-push.js::PreToolUse:Bash'), /unexercised \(declared\)/);
  assert.equal(declared.status, 0, 'a declared silence passes');
  const undeclared = run(dir, '--hook', 'catastrophic-rm');
  assert.match(rowFor(undeclared.out, 'guard-catastrophic-rm.js::PreToolUse:Bash'), /DEAD/);
  assert.equal(undeclared.status, 1, 'an undeclared silence fails');
});

test('corpus-replay: a subagent transcript is replayed as ONE SubagentStop, judged on its final text and own rows', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'replay-sub-'));
  const sub = path.join(dir, 's1', 'subagents');
  fs.mkdirSync(sub, { recursive: true });
  const tu = (id: string, name: string, input: Row): Row => ({ type: 'assistant', isSidechain: true, message: { content: [{ type: 'tool_use', id, name, input }] } });
  const say = (text: string): Row => ({ type: 'assistant', isSidechain: true, message: { content: [{ type: 'text', text }] } });
  const head = [
    { type: 'fork-context-ref' },
    tu('p1', 'Agent', { subagent_type: 'fork', prompt: 'write the files' }),
    { type: 'user', isSidechain: true, message: { content: [{ type: 'tool_result', tool_use_id: 'p1', content: 'ok' }, { type: 'text', text: '<fork-boilerplate>\nYou are a worker fork.\n</fork-boilerplate>' }] } },
  ];
  const write = (name: string, rows: Row[]): void => {
    fs.writeFileSync(path.join(sub, `agent-${name}.jsonl`), rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
    fs.writeFileSync(path.join(sub, `agent-${name}.meta.json`), JSON.stringify({ agentType: 'fork', isFork: true }));
  };
  write('stuck', [...head, tu('w1', 'ScheduleWakeup', { delaySeconds: 60 }), say("I'll just wait for the pilot fork's completion notification.")]);
  write('done', [...head, tu('b1', 'Bash', { command: 'node build.js' }), say('Wrote out/a.md; build.js exited 0.')]);
  try {
    const { err } = run(dir, '--extract-only');
    assert.match(err, /subagent stops 2/);
    const { out } = run(dir, '--hook', 'SubagentStop');
    assert.match(rowFor(out, 'guard-stop-contract.js::SubagentStop'), /\| 2 \| 1 \|/, 'the stuck fork is held, the finished one is not');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('corpus-replay: a typed orchestration command is replayed on the UserPromptExpansion route, by the manifest matcher (2.1.5 M14)', () => {
  // The slash route moved from UserPromptSubmit to UserPromptExpansion, which fires on a typed command and names it.
  // A replay builds that payload from the harness's `<command-name>` marker - only for a command the wired
  // matcher lets through, as Claude Code would - and hands it the transcript up to that row.
  const { extract } = require('../scripts/corpus-replay/effects.mts') as typeof import('../scripts/corpus-replay/effects.mts');
  const dir = fs.mkdtempSync(path.join(CORPORA, 'upe-'));
  const typedRow = (text: string): Row => ({ type: 'user', cwd: dir, message: { role: 'user', content: text } });
  fs.writeFileSync(path.join(dir, 'session.jsonl'), [
    typedRow('<command-name>/loop-quality</command-name>'), typedRow('<command-name>/help</command-name>'),
    typedRow('<command-name>/alfred-code:init</command-name>'), typedRow('fix the cart'),
  ].map((r) => JSON.stringify(r)).join('\n') + '\n');
  const jobs = extract([path.join(dir, 'session.jsonl')], { stops: 10 }).jobs.filter((j): j is ReplayJob & { payload: Row } => /UserPromptExpansion/.test(j.route));
  assert.deepStrictEqual(jobs.map((j) => j.payload.command_name).sort(), ['alfred-code:init', 'loop-quality'], 'the matcher keeps /help out');
  for (const j of jobs) {
    assert.strictEqual(j.payload.hook_event_name, 'UserPromptExpansion');
    assert.strictEqual(j.payload.prompt, `/${j.payload.command_name}`);
    assert.ok(j.prefix && j.prefix.file, 'the transcript up to the command rides with it');
  }
});

test('corpus-replay: a probe route is judged by its own ledger row - an output-scoring seat\'s hand-back logs the seal', () => {
  // A LOG-ONLY route fires when the hook wrote its `mode: probe` row for the job's session. That needs the route's probe
  // kind on the job, and the session and the seat on the payload: the seal acts only on an output-scoring seat's hand-back.
  const { extract } = require('../scripts/corpus-replay/effects.mts') as typeof import('../scripts/corpus-replay/effects.mts');
  const dir = fs.mkdtempSync(path.join(CORPORA, 'probe-'));
  const sub = path.join(dir, 's1', 'subagents');
  fs.mkdirSync(sub, { recursive: true });
  const file = path.join(sub, 'agent-grader.jsonl');
  fs.writeFileSync(file, JSON.stringify({ type: 'assistant', isSidechain: true, cwd: dir, message: { content: [{ type: 'tool_use', id: 'h1', name: 'SubagentHandback', input: { message: 'score-file: grade.score.md' } }] } }) + '\n');
  fs.writeFileSync(path.join(sub, 'agent-grader.meta.json'), JSON.stringify({ agentType: 'output-scoring' }));
  const job = extract([file], { stops: 10 }).jobs.find((j) => j.route === 'guard-stop-contract.js::PreToolUse:SubagentHandback');
  assert.ok(job, 'the hand-back is a job');
  assert.strictEqual(job.probe, 'scoring-seal');
  assert.strictEqual(job.payload?.agent_type, 'output-scoring');
  assert.strictEqual(typeof job.payload?.session_id, 'string');
  const { out } = run(dir, '--hook', 'SubagentHandback');
  assert.match(rowFor(out, 'guard-stop-contract.js::PreToolUse:SubagentHandback'), /\| 1 \| 1 \|/, 'the seal\'s probe row is the verdict');
});
