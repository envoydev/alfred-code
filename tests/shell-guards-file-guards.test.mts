// shell-guards suite, part 'file-guards' - the setup the parts share is in shell-guards-fixture.mts.
import assert from 'node:assert';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { blockText, verdictOf } from '../scripts/hook-test-env.mts';
import { realLong } from '../scripts/test-paths.mts';
import { readClaudeDocs } from '../scripts/claude-docs.mts';
import { loadManifest } from '../scripts/install/manifest.mts';
import { HOOKS, shell, TMP, BIG, prelude, build, settings, fg, project, run, bashPayload, ledgerRows, hooksOf, r, deny, own, type WiredGroup, type RunResult } from './shell-guards-fixture.mts';

// ---- the file-guard dispatcher (2.1.5 M3) -------------------------------------------------------
// The file tools paid one process per guard - a Read three, an Edit or a Write three - through a shell. The
// same in-process runtime now runs them as ONE hook; each guard judges only the tools its own row named.
const FILES = path.join(HOOKS, 'file-guards.js');
const fileCaseVerdict = (guard: string): 'deny' | 'ask' | 2 => (guard === 'guard-secret-value' ? 'deny' : 'ask');
const filePayload = (tool: string, input: object, cwd: string, session = 'fg') => ({ session_id: session, hook_event_name: 'PreToolUse', tool_name: tool, tool_input: input, cwd });
test('file-guards wiringRows: every guard\'s own file-tool row folds into ONE dispatcher row, on the tools the folded guards match', () => {
  const rows = ['a.js::@Stop', 'guard-read-whole-file.js::Read', 'guard-secret-value.js::Read', 'guard-read-whole-file.js::Bash|PowerShell|Monitor',
    'guard-secret-value.js::Grep', 'guard-config-protection.js::Write|Edit|MultiEdit|NotebookEdit', 'guard-cross-project-write.js::Write|Edit|MultiEdit|NotebookEdit|Read|Grep|Glob',
    'docs-session.js::Read|Edit|Write|MultiEdit|NotebookEdit|Grep', 'docs-session.js::@Stop', 'instrument-tool-usage.js::.*'];
  assert.deepStrictEqual(fg.wiringRows(rows), ['a.js::@Stop', `file-guards.js::${fg.MATCHER}`, 'guard-read-whole-file.js::Bash|PowerShell|Monitor', 'docs-session.js::@Stop', 'instrument-tool-usage.js::.*']);
  assert.strictEqual(fg.MATCHER, 'Read|Edit|Write|MultiEdit|NotebookEdit|Grep|Glob', 'Glob is on the matcher for the cross-project guard alone');
  // A strict subset is named in the args, and the wiring matches only the tools those guards judge.
  assert.deepStrictEqual(fg.wiringRows(['guard-config-protection.js::Write|Edit|MultiEdit|NotebookEdit'], { listGuards: true }),
    ['file-guards.js::Edit|Write|MultiEdit|NotebookEdit::guard-config-protection'], 'no Read spawn for a write guard');
  assert.deepStrictEqual(fg.wiringRows(['guard-secret-value.js::Read', 'guard-secret-value.js::Grep'], { listGuards: true }), ['file-guards.js::Read|Grep::guard-secret-value']);
  // A row naming a tool its guard's table does not is left alone, and so is one with args.
  assert.deepStrictEqual(fg.wiringRows(['guard-read-whole-file.js::Read|Write', 'docs-session.js::Read::x']), ['guard-read-whole-file.js::Read|Write', 'docs-session.js::Read::x']);
  assert.deepStrictEqual(fg.wiringRows(['a.js::@Stop']), ['a.js::@Stop'], 'no file row, no dispatcher');
});
test('file-guards: the table is the manifest\'s own file-tool rows, and nothing else PreToolUse sits on a file tool but instrumentation', () => {
  const rows = loadManifest(path.join(import.meta.dirname, '..')).catalogs.hooks.map((row) => row.replace(/::$/, ''));
  for (const [g, tools] of fg.GUARDS) {
    const own = rows.filter((r) => r.startsWith(`${g}.js::`) && !/::@/.test(r)).map((r) => r.split('::')[1] ?? '').filter((m) => m.split('|').every((t) => fg.MATCHER.split('|').includes(t)));
    assert.deepStrictEqual([...new Set(own.flatMap((m) => m.split('|')))].sort(), [...tools].sort(), `${g}: the table matches its manifest rows`);
  }
  const onFiles = rows.filter((row) => { const m = row.split('::')[1] || ''; return !m.startsWith('@') && m.split('|').some((t) => fg.MATCHER.split('|').includes(t)); });
  assert.deepStrictEqual(onFiles.filter((row) => !fg.NAMES.includes(row.split('::')[0]?.replace(/\.js$/, '') ?? '')), [], 'a file-tool wiring outside the dispatcher is a second process per call');
});
test('file-guards: the core entry launches ONE process per file-tool call, with the summed timeout, beside the shell dispatcher', () => {
  const block = build.hooksBlock(build.parseHookWirings());
  const preToolUse = block.PreToolUse;
  assert.ok(preToolUse !== undefined, 'the entry wires PreToolUse');
  const onFile = (tool: string) => preToolUse.filter((g) => g.matcher === undefined || new RegExp(`^(?:${g.matcher})$`).test(tool)).flatMap((g) => g.hooks.map((h) => [h.command, ...(h.args || [])].join(' ')));
  for (const tool of ['Read', 'Edit', 'Write', 'MultiEdit', 'NotebookEdit', 'Grep'])
    assert.deepStrictEqual(onFile(tool), ['node ${CLAUDE_PLUGIN_ROOT}/stack/hooks/file-guards.js', 'node ${CLAUDE_PLUGIN_ROOT}/stack/hooks/instrument-tool-usage.js'], `${tool}: the dispatcher and instrumentation only`);
  assert.deepStrictEqual(onFile('Glob'), ['node ${CLAUDE_PLUGIN_ROOT}/stack/hooks/file-guards.js', 'node ${CLAUDE_PLUGIN_ROOT}/stack/hooks/instrument-tool-usage.js'], 'a Glob starts the dispatcher, which runs one guard on it');
  const group = preToolUse.find((g) => g.matcher === fg.MATCHER);
  assert.strictEqual(group?.hooks[0]?.timeout, 10 * fg.GUARDS.length, 'every guard keeps the 10s it had as its own hook');
  assert.strictEqual(settings.timeoutFor('file-guards.js', 'PreToolUse'), 10 * fg.GUARDS.length);
});
test('the file dispatcher runs only guard-cross-project-write on a Glob', () => {
  assert.deepStrictEqual(fg.GUARDS.filter(([, tools]: [string, string[]]) => tools.includes('Glob')).map(([g]: [string, string[]]) => g), ['guard-cross-project-write'], 'the table: Glob appears in that row alone');
  assert.deepStrictEqual(fg.GUARDS.filter(([, tools]: [string, string[]]) => tools.includes('Glob') && tools.includes('Read')).map(([g]: [string, string[]]) => g), ['guard-cross-project-write'], 'and that row also holds Read and Grep');
  assert.ok(fg.MATCHER.split('|').includes('Glob'));
});
test('file-guards: each guard\'s block reaches the combined answer through the dispatcher, with its own ledger row', () => {
  const dir = project();
  const other = fs.mkdtempSync(path.join(TMP, 'fg-other-'));
  fs.writeFileSync(path.join(dir, 'settings.local.json'), JSON.stringify({ env: { SENTRY_ACCESS_TOKEN: 'x0'.repeat(20) } }, null, 2));
  // inside the project: a Read of a file past it is the cross-project guard's own ask now (the read half, 2026-11-26)
  const big = path.join(dir, 'big.js');
  fs.copyFileSync(BIG, big);
  const cases: [guard: string, tool: string, input: object, more?: object][] = [
    ['guard-read-whole-file', 'Read', { file_path: big }],
    ['guard-secret-value', 'Read', { file_path: path.join(dir, 'settings.local.json') }, { permission_mode: 'bypassPermissions' }], // where nobody can answer the ask: a block
    ['guard-config-protection', 'Write', { file_path: path.join(dir, '.claude', 'settings.local.json'), content: '{ "disableAllHooks": true }' }], // stage 1 B11: its switch-off half
    ['guard-cross-project-write', 'Write', { file_path: path.join(other, 'f.txt'), content: 'x' }],
  ];
  const env = { CLAUDE_PROJECT_DIR: dir, ALFRED_CODE_ALLOW_WRITE_OUTSIDE: '' };
  for (const [guard, tool, input, more] of cases) {
    const session = `fg-${guard}`;
    const payload = { ...filePayload(tool, input, dir, session), ...more };
    const alone = run(path.join(HOOKS, `${guard}.js`), payload, { cwd: dir, env });
    // the secret case runs under bypassPermissions: a deny, one JSON object; the read, config and cross-project guards ask (D1, D2)
    const verdict = fileCaseVerdict(guard);
    assert.strictEqual(verdictOf(alone), verdict, `${guard} blocks ${tool} on its own: ${alone.stderr}${alone.stdout}`);
    for (const d of ['docs', 'state', 'statistics']) fs.rmSync(path.join(dir, '.alfred', d), { recursive: true, force: true });
    const both = run(FILES, payload, { cwd: dir, env });
    assert.strictEqual(verdictOf(both), verdict, `${guard}: the dispatcher blocks too`);
    const said = (x: RunResult) => (verdict === 2 ? x.stderr : blockText(x));
    assert.ok(said(both).includes(said(alone).trim()), `${guard}: its own message reaches the model\n--- alone\n${said(alone)}\n--- dispatched\n${said(both)}`);
    assert.deepStrictEqual(hooksOf(ledgerRows(dir, session)), [`${guard}.js`], `${guard}: one ledger row, its own`);
  }
});
test('file-guards: the secret guard\'s ask reaches the host through the dispatcher; a Cursor Read is denied there', () => {
  const dir = project();
  const file = path.join(dir, 'deploy.yaml');
  fs.writeFileSync(file, `users:\n- name: dev\n  user:\n    token: ${'kc-' + 'w6'.repeat(8)}\n`);
  const env = { CLAUDE_PROJECT_DIR: dir, CLAUDE_CODE_ENTRYPOINT: 'cli', ALFRED_CODE_UNATTENDED: '' };
  const payload = { ...filePayload('Read', { file_path: file }, dir, 'fg-ask'), permission_mode: 'default', tool_use_id: 'toolu_fg1' };
  const r = run(FILES, payload, { cwd: dir, env });
  assert.strictEqual(r.status, 0, r.stderr);
  const h = JSON.parse(r.stdout).hookSpecificOutput;
  assert.deepStrictEqual([h.hookEventName, h.permissionDecision], ['PreToolUse', 'ask']);
  assert.match(h.permissionDecisionReason, /in this transcript permanently/);
  const askRows = ledgerRows(dir, 'fg-ask').filter((x) => x.hook === 'guard-secret-value.js' && x.tool_use_id === 'toolu_fg1');
  assert.deepStrictEqual(askRows.map((x) => x.decision), ['ask'], 'exactly one row for the call, the block row of the ask');
  const cursor = run(FILES, { ...payload, session_id: 'fg-ask-cursor', cursor_version: '2.1.0', hook_event_name: 'preToolUse' }, { cwd: dir, env });
  assert.strictEqual(cursor.status, 2, 'a Cursor Read is denied');
  assert.match(cursor.stderr, /nobody can answer an ask here/);
  assert.doesNotMatch(cursor.stdout, /permissionDecision/);
});
test('file-guards: a guard never judges a tool its row did not name; an ordinary call and garbage pass silently', () => {
  const dir = project();
  const env = { CLAUDE_PROJECT_DIR: dir, ALFRED_CODE_ALLOW_WRITE_OUTSIDE: '' };
  // The read guard is wired on Read only: a Write of a large file is not its business.
  const big = run(FILES, filePayload('Write', { file_path: path.join(dir, 'big.js'), content: fs.readFileSync(BIG, 'utf8') }, dir, 'fg-big'), { cwd: dir, env });
  assert.deepStrictEqual([big.status, hooksOf(ledgerRows(dir, 'fg-big'))], [0, []], 'the read guard never judged the Write');
  const plain = run(FILES, filePayload('Read', { file_path: path.join(dir, 'a.txt') }, dir, 'fg-plain'), { cwd: dir, env });
  assert.deepStrictEqual([plain.status, plain.stdout, plain.stderr], [0, '', ''], 'an ordinary Read: nothing to say');
  for (const input of ['', '{oops', 'null', '42']) {
    const r = spawnSync(process.execPath, [FILES], { input, encoding: 'utf8', cwd: dir, env: { ...process.env, ...env } });
    assert.deepStrictEqual([r.status, r.stdout, r.stderr], [0, '', ''], `garbage ${JSON.stringify(input)} fails open, silently`);
  }
});
test('file-guards sends one additionalContext for an edit that two guards note', () => {
  const copy = path.join(TMP, 'fg-two-notes');
  fs.cpSync(HOOKS, copy, { recursive: true });
  fs.writeFileSync(path.join(copy, 'docs-session-command.mts'), "'use strict';\nprocess.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: 'docs note' } }));\n");
  const home = realLong(fs.mkdtempSync(path.join(TMP, 'fg-home-')));
  const dir = path.join(home, 'ws');
  fs.mkdirSync(path.join(dir, '.claude', 'rules'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.claude', 'rules', 'cs-style.md'), '---\npaths:\n  - "**/*.cs"\n---\n\nWrite C# in the house style. More.\n');
  fs.writeFileSync(path.join(dir, '.claude', 'alfred-code.stamp'), 'version: 2.0.0\n');
  const r = run(path.join(copy, 'file-guards.js'), filePayload('Edit', { file_path: path.join(dir, 'a.cs'), old_string: 'a', new_string: 'b' }, dir, 'fg-two'),
    { cwd: dir, env: { CLAUDE_PROJECT_DIR: dir, HOME: home, USERPROFILE: home } });
  assert.strictEqual(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout).hookSpecificOutput;
  assert.strictEqual(out.hookEventName, 'PreToolUse');
  assert.strictEqual(out.additionalContext, 'docs note\nRules for a.cs (key lines - the full text is in context):\n- cs-style: Write C# in the house style.', 'one block, the guards\' notes in manifest order');
  const read = run(path.join(copy, 'file-guards.js'), filePayload('Read', { file_path: path.join(dir, 'a.cs') }, dir, 'fg-two-read'),
    { cwd: dir, env: { CLAUDE_PROJECT_DIR: dir, HOME: home, USERPROFILE: home } });
  assert.strictEqual(read.stdout.includes('Rules for'), false, 'a Read gets no reminder');
});
test('file-guards: the protective secret guard is answered at once, and a guard list in the wiring runs exactly those guards', () => {
  const copy = path.join(TMP, 'fg-staller');
  fs.cpSync(HOOKS, copy, { recursive: true });
  fs.writeFileSync(path.join(copy, 'docs-session-command.mts'), "'use strict';\nAtomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 60000);\n");
  const dir = project();
  fs.writeFileSync(path.join(dir, '.env'), 'API_KEY=abc123\n');
  const r = spawnSync(process.execPath, [path.join(copy, 'file-guards.js')], {
    input: JSON.stringify({ ...filePayload('Read', { file_path: path.join(dir, '.env') }, dir, 'fg-prot'), permission_mode: 'bypassPermissions' }), encoding: 'utf8', cwd: dir,
    env: { ...process.env, CLAUDE_PROJECT_DIR: dir }, timeout: 15000,
  });
  assert.strictEqual(verdictOf(r), 'deny', `the secret block arrives before the stalled guard runs (status ${r.status})`);
  assert.deepStrictEqual(hooksOf(ledgerRows(dir, 'fg-prot')), ['guard-secret-value.js']);
  // Named in the args: only that guard judges.
  const only = run(FILES, filePayload('Read', { file_path: BIG }, dir, 'fg-only'), { cwd: dir, env: { CLAUDE_PROJECT_DIR: dir }, args: ['guard-secret-value'] });
  assert.deepStrictEqual([only.status, hooksOf(ledgerRows(dir, 'fg-only'))], [0, []], 'the read guard was not in the list');
});
// The 2.1.5 hooks review: the secret guard ran after the read guard, so a read guard stalling past the budget dropped
// the secret block too - the M2 shape again. Both dispatchers RUN the protective guards first; the answer keeps the
// manifest order for its messages.
test('both dispatchers run every protective guard before any other, the rest in manifest order', () => {
  const dispatchers: [string, readonly string[], readonly string[], ReadonlySet<string>][] = [['shell-guards', shell.GUARDS, shell.RUN_ORDER, shell.PROTECTIVE], ['file-guards', fg.NAMES, fg.RUN_ORDER, fg.PROTECTIVE]];
  for (const [name, table, order, protective] of dispatchers) {
    assert.deepStrictEqual([...order].sort(), [...table].sort(), `${name}: the run order holds every guard once`);
    const firstOther = order.findIndex((g: string) => !protective.has(g));
    assert.ok(order.slice(firstOther).every((g: string) => !protective.has(g)), `${name}: no protective guard runs after another guard: ${order.join(', ')}`);
    assert.deepStrictEqual(order.slice(firstOther), table.filter((g: string) => !protective.has(g)), `${name}: the rest keep the manifest order`);
    assert.deepStrictEqual([...protective].sort(), table.filter((g: string) => prelude.PROTECTIVE.has(g)).sort(), `${name}: its protective set is the prelude's`);
  }
});
test('a stalled guard ahead of the secret guard in the manifest cannot drop its block, on either dispatcher', () => {
  const copy = path.join(TMP, 'staller-read');
  fs.cpSync(HOOKS, copy, { recursive: true });
  fs.writeFileSync(path.join(copy, 'guard-read-whole-file-command.mts'), "'use strict';\nAtomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 60000);\n");
  const dir = project();
  fs.writeFileSync(path.join(dir, '.env'), 'API_KEY=abc123abc123abc123\n');
  const spawnIt = (file: string, payload: object) => spawnSync(process.execPath, [path.join(copy, file)], {
    input: JSON.stringify(payload), encoding: 'utf8', cwd: dir, env: { ...process.env, CLAUDE_PROJECT_DIR: dir }, timeout: 15000,
  });
  const read = spawnIt('file-guards.js', { ...filePayload('Read', { file_path: path.join(dir, '.env') }, dir, 'stall-read'), permission_mode: 'bypassPermissions' });
  assert.strictEqual(verdictOf(read), 'deny', `file-guards: the secret block arrives though the read guard stalls (status ${read.status})`);
  assert.deepStrictEqual(hooksOf(ledgerRows(dir, 'stall-read')), ['guard-secret-value.js']);
  // a second read that PRINTS the file forces the whole-command rewrite, which would drop the build - a block, not a
  // splice (a count of it no longer forces it: audit 2026-10-11 SD01)
  const sh = spawnIt('shell-guards.js', { ...bashPayload('cat .env && head -1 .env && npm run build', dir), session_id: 'stall-bash', permission_mode: 'dontAsk' });
  assert.strictEqual(verdictOf(sh), 'deny', `shell-guards: the secret block arrives though the read guard stalls (status ${sh.status})`);
  assert.deepStrictEqual(hooksOf(ledgerRows(dir, 'stall-bash')), ['guard-secret-value.js']);
});
test('file-guards copy route: the dispatcher replaces the per-guard file rows an older install wrote, and a re-run changes nothing', () => {
  const dir = fs.mkdtempSync(path.join(TMP, 'fg-copy-'));
  const file = path.join(dir, 'settings.json');
  const cmd = (f: string) => `"$CLAUDE_PROJECT_DIR/.claude/hooks/${f}"`;
  fs.writeFileSync(file, JSON.stringify({ hooks: { PreToolUse: [
    { matcher: 'Read', hooks: [{ type: 'command', command: cmd('guard-read-whole-file.js'), timeout: 10 }] },
    { matcher: 'Write|Edit|MultiEdit|NotebookEdit', hooks: [{ type: 'command', command: cmd('guard-config-protection.js'), timeout: 10 }] },
    { matcher: 'Read', hooks: [{ type: 'command', command: 'node ./my-own-read-hook.js', timeout: 5 }] },
  ] } }, null, 2));
  const specs = ['guard-read-whole-file.js::Read', 'guard-config-protection.js::Write|Edit|MultiEdit|NotebookEdit', 'guard-config-protection.js::Bash|PowerShell|Monitor'];
  settings.writeSettings({ file, hookSpecs: specs, log: () => {}, note: () => {} });
  const wired = JSON.parse(fs.readFileSync(file, 'utf8')).hooks.PreToolUse.flatMap((e: WiredGroup) => e.hooks.map((h) => `${e.matcher}  ${h.command}  ${h.timeout}`));
  assert.deepStrictEqual(wired.sort(), [
    `Read  node ./my-own-read-hook.js  5`,
    `Bash|PowerShell|Monitor  ${cmd('shell-guards.js')} guard-config-protection  ${10 * shell.GUARDS.length}`,
    `Read|Edit|Write|MultiEdit|NotebookEdit  ${cmd('file-guards.js')} guard-read-whole-file guard-config-protection  ${10 * fg.GUARDS.length}`,
  ].sort());
  const before = fs.readFileSync(file, 'utf8');
  assert.strictEqual(settings.writeSettings({ file, hookSpecs: specs, log: () => {}, note: () => {} }).written, false, 'the re-run writes nothing');
  assert.strictEqual(fs.readFileSync(file, 'utf8'), before, 'idempotent');
});
test('the docs label every shell guard with the shell route, never Bash alone (2.1.5 final review R2)', () => {
  // CLAUDE.md said `(PreToolUse \`Bash\`)` for the rm and commit guards beside siblings saying 'the shell route', and
  // the HTML matcher cells read `Bash` / `Read + Bash` for all eight (no PowerShell, no Monitor, no Grep row).
  const md = readClaudeDocs();
  for (const g of ['guard-catastrophic-rm', 'guard-ungated-commit'])
    assert.match(md, new RegExp(`\`${g}\\.js\` \\(PreToolUse, the shell route\\)`), `CLAUDE.md: ${g}`);
  const html = fs.readFileSync(path.join(import.meta.dirname, '..', 'docs', 'alfred-code.html'), 'utf8');
  for (const g of shell.GUARDS) {
    const cell = (html.match(new RegExp(`\\["${g}", "([^"]*)"`)) || [])[1];
    assert.ok(cell !== undefined, `the HTML has a ${g} row`);
    assert.match(cell, /the shell route/, `${g}: the matcher cell names the shell route - ${cell}`);
  }
  assert.match((html.match(/\["guard-secret-value", "([^"]*)"/) || [])[1] ?? '', /Grep/, 'the secret guard\'s Grep row is named');
});
