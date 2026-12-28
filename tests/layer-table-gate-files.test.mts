// layer-table-gate-files.test.mts - the gate prints the tables its own result does not show: an audit's rows from the files it wrote,
// validate's reconcile table, a redirected table and a table past the print limit.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { ANS, HOOK, TMP, ask, call, inProject, result, say, thought, transcriptOf, typed, voided, type Row } from './layer-table-gate-fixture.mts';

const SESSION = 's1';
const node = 'node "/snap/repo/scripts/stack-select.js"';
const fwd = (p: string): string => p.replace(/\\/g, '/');

// A walk's run dir: named as the resolve block names it, holding the session's own marker.
function runDir(session = SESSION, name = `alfred-code.${Math.random().toString(36).slice(2, 8).padEnd(6, 'x')}`) {
  const dir = path.join(fs.mkdtempSync(path.join(TMP, 'run-')), name);
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, 'run-session'), `${session}\n`);
  return dir;
}
const put = (dir: string, name: string, text: string): string => {
  const file = path.join(dir, name);
  fs.writeFileSync(file, text);
  return fwd(file);
};

const FILES = {
  redundant: 'redundant: skill csharp-conventions - owned by dotnet, not detected\n',
  missing: 'missing: rule alfred-x - needed by baseline, not installed\n',
  evidence: 'evidence-missing: skill sqlite - a .db file, not installed\nno-evidence: skill dotnet-realtime - installed, no signal found (advisory)\n',
  judgment: 'overlap: skill a + skill b - shared: x; gap skill a: y\ndormant: skill c - once a year\n',
};
const battery = (dir: string, files: Partial<Record<keyof typeof FILES, string>> = FILES, tail = ''): string =>
  Object.keys(FILES).map((k) => {
    const file = put(dir, `${k}.out`, files[k as keyof typeof FILES] ?? '');
    const flag = k === 'evidence' ? 'evidence-gaps' : k;
    return `${node} --${flag} --installed i.json ${tail}> "${file}"`;
  }).join('\n');

// One walk: the call's PostToolUse, then the question's PreToolUse and PostToolUse over the same session and temp folder.
// A question that names a row, so that only the paste checks judge it.
const named = { questions: [{ ...ask.questions[0], question: 'Drop dotnet-testing?' }] };

function walk(command: string, stdout = '', { stderr = '', session = SESSION, env = {} as NodeJS.ProcessEnv, response = {} as Record<string, unknown>, before = '' } = {}) {
  const tmp = fs.mkdtempSync(path.join(TMP, 'os-'));
  const where = inProject({ TMPDIR: tmp, TEMP: tmp, TMP: tmp, ...env });
  const run = (payload: Record<string, unknown>) => {
    const r = spawnSync(process.execPath, [HOOK], { input: JSON.stringify({ session_id: session, ...payload }), encoding: 'utf8', ...where });
    return { status: r.status, stderr: r.stderr, out: r.stdout.trim() ? JSON.parse(r.stdout) : null };
  };
  const earlier = before ? [call('t0', 'Bash', { command: before }), result('t0', '(Bash completed with no output)')] : [];
  const rows: Row[] = [typed('/alfred-code:validate'), ...earlier, call('t1', 'Bash', { command }), result('t1', stdout || '(Bash completed with no output)')];
  const print = run({ hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command }, tool_use_id: 't1', tool_response: { stdout, stderr, ...response }, transcript_path: transcriptOf(rows) });
  const asked = transcriptOf([...rows, thought(), call('a9', 'AskUserQuestion', named)]);
  const pre = () => run({ hook_event_name: 'PreToolUse', tool_name: 'AskUserQuestion', tool_input: named, tool_use_id: 'a9', transcript_path: asked });
  const post = () => run({ hook_event_name: 'PostToolUse', tool_name: 'AskUserQuestion', tool_input: named, tool_use_id: 'a9', tool_response: ANS, transcript_path: asked });
  return { print, pre, post, tmp };
}
const shownOf = (w: ReturnType<typeof walk>): string => String(w.print.out?.systemMessage ?? '');
const keptTodays = (w: ReturnType<typeof walk>, why: string) => {
  assert.strictEqual(w.print.out, null, `${why}: nothing printed (${shownOf(w)})`);
  assert.ok(voided(w.post()), `${why}: the void stays`);
};

test('files: an audit that wrote its tables to the run dir has its rows printed with their state words', () => {
  const w = walk(battery(runDir()));
  assert.strictEqual(shownOf(w), ['Alfred - the audit rows:',
    'REDUNDANT: skill csharp-conventions - owned by dotnet, not detected',
    'MISSING: rule alfred-x - needed by baseline, not installed',
    'MISSING: skill sqlite - a .db file, not installed',
    'no-evidence: skill dotnet-realtime - installed, no signal found (advisory)',
    'JUDGMENT-DROP: skill a + skill b - shared: x; gap skill a: y'].join('\n'));
  assert.match(w.print.out.hookSpecificOutput.additionalContext, /on the user's screen now/);
  assert.strictEqual(w.pre().out, null, 'no hold');
  assert.strictEqual(w.post().out, null, 'no void');
});

test('files: an audit with nothing to show prints nothing and needs no paste', () => {
  const w = walk(battery(runDir(), { judgment: 'dormant: skill c - once a year\n' }));
  assert.strictEqual(w.print.out, null, shownOf(w));
  assert.strictEqual(w.pre().out, null, 'no hold');
  assert.strictEqual(w.post().out, null, 'no void');
});

test('files: a source the gate cannot trust keeps the void', () => {
  const cmd = (file: string) => `${node} --redundant --installed i.json > "${file}"`;
  const row = FILES.redundant;
  keptTodays(walk(cmd(fwd(path.join(runDir(), 'absent.out')))), 'no such file');
  keptTodays(walk(cmd(put(runDir('s2'), 'r.out', row))), "another session's run dir");
  keptTodays(walk(cmd(put(runDir(SESSION, 'scratch'), 'r.out', row))), 'a folder that is no run dir');
  const bare = runDir();
  fs.rmSync(path.join(bare, 'run-session'));
  keptTodays(walk(cmd(put(bare, 'r.out', row))), 'a run dir with no session marker');
  keptTodays(walk(cmd(put(runDir(), 'r.out', row + `redundant: skill z - ${'x'.repeat(300 * 1024)}\n`))), 'a file over the size limit');
  keptTodays(walk(cmd('r.out')), 'a relative target');
  keptTodays(walk(cmd('$TMP/r.out')), 'an unexpanded variable');
  const dir = runDir();
  fs.mkdirSync(path.join(dir, 'sub'));
  keptTodays(walk(cmd(fwd(path.join(dir, 'sub')))), 'a folder as the file');
  keptTodays(walk(cmd(put(runDir(), 'r.out', 'stack-select: --redundant needs --installed\n'))), 'an error line in the file');
  keptTodays(walk(cmd(put(runDir(), 'r.out', '')), '', { stderr: 'stack-select: cannot read i.json' }), 'an empty file beside an error');
  keptTodays(walk(`${node} --redundant --installed i.json 2>/dev/null > "${put(runDir(), 'r.out', '')}"`), 'an empty file with stderr thrown away');
});

test('files: a link is not read', { skip: process.platform === 'win32' && 'a file link needs a privilege on Windows' }, () => {
  const dir = runDir();
  fs.symlinkSync(put(runDir(), 'real.out', FILES.redundant), path.join(dir, 'link.out'));
  keptTodays(walk(`${node} --redundant --installed i.json > "${path.join(dir, 'link.out')}"`), 'a link');
});

test('files: an audit that prints its rows on stdout has them printed with their state words', () => {
  const w = walk(`${node} --redundant --installed i.json`, FILES.redundant);
  assert.match(shownOf(w), /^Alfred - the audit rows:\nREDUNDANT: skill csharp-conventions/);
  assert.strictEqual(w.post().out, null, 'no void');
});

const RECONCILE = ' # | rule | state | reason\n---+---\n 1 | alfred-x | MISSING | baseline\ncounts: 1 MISSING, 0 REDUNDANT\ntotal: 1 rules - 1 shown\n';

test('files: the reconcile table is printed under its own call, and the ask after it passes', () => {
  const command = `${node} --reconcile rules --reconcile-redundant r.out --reconcile-missing m.out`;
  const w = walk(command, RECONCILE);
  assert.strictEqual(shownOf(w), `Alfred - the rules reconcile table:\n${RECONCILE.trimEnd()}`);
  assert.strictEqual(w.post().out, null, 'no void');
  assert.strictEqual(walk(command, 'rules: nothing to reconcile\ntotal: 0 rules\n').print.out, null, 'an empty layer prints nothing');
});

test('files: a layer table sent to a file in the run dir is printed from the file', () => {
  const file = put(runDir(), 'select.out', ' 1 | x\ntotal: 9 rules - 3 marked\n');
  const w = walk(`${node} --selection raw.json --table rules --recs r.json > "${file}" 2>&1`);
  assert.strictEqual(shownOf(w), 'Alfred - the rules table:\n 1 | x\ntotal: 9 rules - 3 marked');
  assert.strictEqual(w.post().out, null, 'no void');
});

test('files: a table past the print limit is cut, keeps its last line and names a file that holds it whole', () => {
  const rows = Array.from({ length: 400 }, (_, i) => ` ${i + 1} | skill-number-${i + 1} | marked | a reason of some words`);
  const table = [...rows, 'total: 400 skills - all shown'].join('\n');
  const w = walk(`${node} --selection raw.json --table skills`, `${table}\n`);
  const shown = shownOf(w);
  assert.ok(shown.length > 0 && shown.length < 10_000, `under the host's limit: ${shown.length}`);
  assert.match(shown, /\ntotal: 400 skills - all shown$/);
  const file = /the whole table: (.+)/.exec(shown)?.[1] ?? '';
  assert.strictEqual(fs.readFileSync(file, 'utf8'), table, 'the file holds every row');
  assert.strictEqual(w.post().out, null, 'no void');
});

// A printed table needs no wait for the ask's own row (it lands after the hooks in an interactive session): the hold answers at
// once. Measured against the same hook on a walk with no table, which never waits, so a slow runner's start-up is on both sides.
test('files: the hold does not wait for the ask row where the table is printed', () => {
  const w = walk(battery(runDir()));
  const where = inProject({ TMPDIR: w.tmp, TEMP: w.tmp, TMP: w.tmp });
  const took = (rows: Row[]) => {
    const started = Date.now();
    const r = spawnSync(process.execPath, [HOOK], { input: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'AskUserQuestion', tool_input: named, tool_use_id: 'a9', session_id: SESSION, transcript_path: transcriptOf(rows) }), encoding: 'utf8', ...where });
    assert.strictEqual(r.stdout, '');
    return Date.now() - started;
  };
  const bare = took([typed('/alfred-code:validate'), say('x')]);
  const printed = took([typed('/alfred-code:validate'), call('t1', 'Bash', { command: battery(runDir()) }), result('t1', ''), say('x')]);
  assert.ok(printed < bare + 1200, `no 1.5 s wait: ${printed} ms beside ${bare} ms`);
});

// An audit that only may have run shows nothing: a file is empty, and the call said something the reader does not know.
test('files: a crashed, cut-off or background audit keeps the void', () => {
  const empty = () => `${node} --redundant --installed i.json > "${put(runDir(), 'r.out', '')}"`;
  for (const said of ['TypeError: object is not iterable', 'RangeError: too deep', 'bash: node: command not found', 'Killed: 9', 'done'])
    keptTodays(walk(empty(), said), said);
  keptTodays(walk(empty(), '', { stderr: 'zsh: command not found: node' }), 'on stderr');
  const two = runDir();
  keptTodays(walk(`${node} --redundant --installed i.json > "${put(two, 'r.out', '')}"\n${node} --missing --installed i.json > "${put(two, 'm.out', FILES.missing)}"`, 'TypeError: x'), 'rows in one file, a failed audit for the other');
  keptTodays(walk(empty(), '', { response: { backgroundTaskId: 'b1' } }), 'a background call');
  keptTodays(walk(empty(), '', { response: { interrupted: true } }), 'an interrupted call');
});

test('files: an empty audit does not stand for an earlier one the gate could not print', () => {
  const dir = runDir();
  const judgment = `${node} --judgment c.json --installed i.json > "${put(dir, 'j.out', '')}"`;
  const w = walk(judgment, '', { before: `${node} --redundant --installed i.json > r.out` });
  assert.ok(voided(w.post()), 'the unreadable audit still needs its paste');
});

test('files: a redirected table is the one file that holds its total line', () => {
  const dir = runDir();
  const w = walk(`node "/snap/repo/scripts/variables.js" show > "${put(dir, 'vars.out', 'KEY=value\n')}"\n${node} --table rules > "${put(dir, 's.out', 'total: 9 rules - 3 marked\n')}"`);
  assert.strictEqual(shownOf(w), 'Alfred - the rules table:\ntotal: 9 rules - 3 marked');
});

test('files: a cut audit print leads with the judgment rows and tells the model to paste what an ask rests on', () => {
  const many = Array.from({ length: 200 }, (_, i) => `missing: skill item-number-${i} - needed by baseline, not installed`).join('\n');
  const w = walk(battery(runDir(), { missing: `${many}\n`, judgment: 'overlap: skill a + skill b - shared: x\n' }));
  assert.match(shownOf(w), /^Alfred - the audit rows:\nJUDGMENT-DROP: skill a \+ skill b/);
  assert.match(w.print.out.hookSpecificOutput.additionalContext, /paste the rows past the cut that a question rests on, from /);
});

// Step 9's question is the model's own words: nothing of its judgment table is printed, so the question carries the rows.
const question = (q: string, labels = ['Keep it (Recommended)', 'Drop it'], header = 'Judgment') => ({ questions: [{ question: q, header, multiSelect: false, options: labels.map((label) => ({ label, description: 'd' })) }] });
// `keepAudit`: the extra rows stand before the call of the audit, so a command among them is older than it and yet newer than validate's.
const heldText = (input: unknown, { command = '/alfred-code:validate', session = SESSION, extra = [] as Row[], stdout = '', audit = '', keepAudit = false } = {}): string => {
  const w = walk(audit || battery(runDir()), stdout);
  const cmd = audit || battery(runDir());
  const made = [call('t1', 'Bash', { command: cmd }), result('t1', stdout || '(Bash completed with no output)')];
  const p = transcriptOf([typed(command), ...(keepAudit ? [...extra, ...made] : [...made, ...extra])]);
  const where = inProject({ TMPDIR: w.tmp, TEMP: w.tmp, TMP: w.tmp });
  const r = spawnSync(process.execPath, [HOOK], { input: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'AskUserQuestion', tool_input: input, tool_use_id: 'a9', session_id: session, transcript_path: p }), encoding: 'utf8', ...where });
  return r.stdout + r.stderr;
};
const held = (input: unknown, options: Parameters<typeof heldText>[1] = {}) => heldText(input, options).includes('names no row');

test('files: a validate question that names no row is held before it is shown, until the denials are spent', () => {
  const bare = question('Apply the judgment proposals?', ['Yes (Recommended)', 'No']);
  assert.ok(held(bare));
  assert.ok(held(question('The code is only a two-line stub. Apply the stack-owned proposals?', ['Yes (Recommended)', 'No'])), 'a hyphened word is no row');
  const denials = [1, 2, 3].flatMap((n) => [call(`d${n}`, 'AskUserQuestion', bare), result(`d${n}`, 'alfred-code layer-table gate: the question names no row', true)]);
  assert.ok(held(bare, { extra: denials.slice(0, 4) }), 'two denials');
  assert.ok(!held(bare, { extra: denials }), 'three denials: it gives up');
  assert.ok(!held(bare, { command: '/alfred-code:init' }), 'validate alone');
});

test('files: the questions of the validate walk that name their rows, or carry their own, are not held', () => {
  const pass: Array<[string, unknown]> = [
    ['the template', question('JUDGMENT-DROP: skill sqlite - 0 hits. Drop it?')],
    ['an add of the user\'s own', question('JUDGMENT-ADD: skill mine - 2 hits. Add it?')],
    ['a recorded question that names its skills', question('Two skills show no use: dotnet-performance (hot paths) and dotnet-diagnostics (dumps). Drop either?', ['Keep both (Recommended)', 'Drop both'])],
    ['a recorded question whose options name them', question('Judgment review: these 3 skills have no hits. Which should be removed?', ['Keep all (Recommended)', 'dotnet-performance', 'dotnet-diagnostics'])],
    ['a wrong pick', question('No item is named sqlit. Which one did you mean?', ['sqlite (Recommended)', 'Leave it out'])],
    ['the redundant drop', question('Skills: 0 MISSING, 1 REDUNDANT - apply the reconcile?', ['Accept all (Recommended)', 'Skip'])],
    ['the missing add', question('Rules: 2 MISSING, 0 REDUNDANT - apply the reconcile?', ['Accept all (Recommended)', 'Skip'])],
    ['the typed line\'s own', question('Your items need 2 more: a - needed by b. Add them too?', ['Add them too (Recommended)', 'Stop here'])],
    ['the environment round', question('Environment: 2 rows to write - apply them?', ['Accept all (Recommended)', 'Skip'])],
    ['the user\'s own copies', question('2 of these adds are your own copies of the same name (the MISSING (yours) rows) - move them aside and link the maintained ones?', ['Move mine aside (Recommended)', 'Keep mine'])],
  ];
  for (const [why, input] of pass) assert.ok(!held(input), why);
});

test('files: a layer or environment round in any wording is not held', () => {
  const rounds: Array<[string, unknown]> = [
    ['a dash', question('Rules - 2 MISSING, 0 REDUNDANT - apply?', ['Accept all (Recommended)', 'Skip'], 'Rules')],
    ['a sentence', question('Apply the rules reconcile (2 MISSING, 1 REDUNDANT)?', ['Yes (Recommended)', 'No'], 'Rules')],
    ['another language', question('Правила: 2 MISSING, 0 REDUNDANT - застосувати?', ['Так (Recommended)', 'Ні'], 'Правила')],
    ['disabled plugins', question('Enable the 1 DISABLED one?', ['Yes (Recommended)', 'No'], 'Plugins')],
    ['environment rows', question('Apply the 2 environment rows?', ['Yes (Recommended)', 'No'], 'Environment')],
  ];
  for (const [why, input] of rounds) assert.ok(!held(input), why);
});

test('files: a one-word catalog name is a row after its kind word or as a whole option', () => {
  const yes = ['Yes (Recommended)', 'No'];
  assert.ok(held(question('Apply the 2 judgment proposals for this typescript project?', yes)), 'a chance word');
  assert.ok(held(question('Apply the judgment proposals?', ['All (Recommended)', 'Only the dotnet ones'])), 'a chance word in an option');
  for (const [why, input] of [
    ['a kind word', question('Drop skill npm?', yes)],
    ['a kind word, quoted', question("Drop the rule 'typescript'?", yes)],
    ['a whole option', question('Which should be removed?', ['Keep all (Recommended)', 'npm'])],
    ['a whole marked option', question('Which should be kept?', ['sqlite (Recommended)', 'none'])],
  ] as const) assert.ok(!held(input), why);
});

test('files: the hold says how to go on with a question about something else', () => {
  assert.match(heldText(question('Start a fresh session?', ['Yes (Recommended)', 'No'], 'Session')), /about something else: send it again after the judgment questions, or name the row/);
});

test('files: a later command of the plugin ends the validate walk', () => {
  const bare = question('Apply them?', ['Yes (Recommended)', 'No']);
  for (const command of ['/alfred-code:update', '/alfred-code:uninstall', '<command-message>alfred-code:status</command-message>\n<command-name>/alfred-code:status</command-name>'])
    assert.ok(!held(bare, { extra: [typed(command)], keepAudit: true }), command);
  assert.ok(held(bare, { command: '<command-message>alfred-code:validate</command-message>\n<command-name>/alfred-code:validate</command-name>' }), 'the recorded form of the command');
});

// A set that printed as empty needs no paste, so nothing waits for the ask's row.
test('files: the hold does not wait for the ask row after an empty set', () => {
  const dir = runDir();
  const w = walk(battery(dir, {}));
  const where = inProject({ TMPDIR: w.tmp, TEMP: w.tmp, TMP: w.tmp });
  const took = (rows: Row[]) => {
    const started = Date.now();
    spawnSync(process.execPath, [HOOK], { input: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'AskUserQuestion', tool_input: named, tool_use_id: 'a9', session_id: SESSION, transcript_path: transcriptOf(rows) }), encoding: 'utf8', ...where });
    return Date.now() - started;
  };
  const bare = took([typed('/alfred-code:validate'), say('x')]);
  const empty = took([typed('/alfred-code:validate'), call('t1', 'Bash', { command: battery(dir, {}) }), result('t1', ''), say('x')]);
  assert.ok(empty < bare + 1200, `no 1.5 s wait: ${empty} ms beside ${bare} ms`);
});

test('files: an empty audit holds a bare question too, and a layer table holds none', () => {
  const bare = question('Apply them?', ['Yes (Recommended)', 'No']);
  assert.ok(held(bare, { audit: battery(runDir(), {}) }), 'empty set');
  assert.ok(!held(bare, { audit: `${node} --table rules`, stdout: 'total: 9 rules' }), 'no audit');
});
