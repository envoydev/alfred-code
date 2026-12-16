// shell-guards suite, part 'combine-wiring' - the setup the parts share is in shell-guards-fixture.mts.
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { loadManifest } from '../scripts/install/manifest.mts';
import { HOOKS, shell, TMP, build, settings, fg, run, r, deny, ctx, own, type WiredGroup } from './shell-guards-fixture.mts';

const rewrite = (command: string) => JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', updatedInput: { command, description: 'd' } } });
test('combine: nothing to say is exit 0 and no output', () => {
  assert.deepStrictEqual(shell.combine([r('a.js', 0), r('b.js', 0, 'plain text goes to the debug log')]), { code: 0, stdout: '', stderr: '' });
});
test('combine: one exit-2 block is that guard\'s stderr, verbatim', () => {
  const out = shell.combine([r('a.js', 0), r('b.js', 2, '', 'Blocked: b\n')]);
  assert.deepStrictEqual(out, { code: 2, stdout: '', stderr: 'Blocked: b\n' });
});
test('combine: two blocks carry BOTH reasons, in guard order, where separate hooks showed one', () => {
  const out = shell.combine([r('a.js', 2, '', 'Blocked: a\n'), r('b.js', 0), r('c.js', 2, '', 'Blocked: c\n')]);
  assert.strictEqual(out.code, 2);
  assert.strictEqual(out.stderr, 'Blocked: a\n\nBlocked: c\n');
});
test('combine: a JSON deny alone stays a JSON deny; beside an exit-2 block it joins the stderr', () => {
  const only = shell.combine([r('d.js', 0, deny('Docs not read yet'))]);
  assert.strictEqual(only.code, 0);
  assert.deepStrictEqual(JSON.parse(only.stdout), { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: 'Docs not read yet' } });
  const two = shell.combine([r('d.js', 0, deny('first')), r('e.js', 0, deny('second'))]);
  assert.strictEqual(JSON.parse(two.stdout).hookSpecificOutput.permissionDecisionReason, 'first\n\nsecond');
  const mixed = shell.combine([r('a.js', 2, '', 'Blocked: a\n'), r('d.js', 0, deny('Docs not read yet'))]);
  assert.strictEqual(mixed.code, 2);
  assert.strictEqual(mixed.stderr, 'Blocked: a\n\nDocs not read yet\n');
});
const ask = (reason: string) => JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'ask', permissionDecisionReason: reason } });
test('combine: a block beside an ask keeps the ask reason after it, prefixed Also', () => {
  const exit = shell.combine([r('a.js', 0, ask('Read of data/x.csv: a data dump')), r('b.js', 2, '', 'Blocked: b\n')]);
  assert.strictEqual(exit.code, 2);
  assert.strictEqual(exit.stderr, 'Blocked: b\n\nAlso: Read of data/x.csv: a data dump\n');
  const json = shell.combine([r('a.js', 0, ask('first ask')), r('d.js', 0, deny('Docs not read yet')), r('c.js', 0, ask('second ask'))]);
  assert.strictEqual(json.code, 0);
  assert.strictEqual(JSON.parse(json.stdout).hookSpecificOutput.permissionDecisionReason, 'Docs not read yet\n\nAlso: first ask\n\nAlso: second ask');
});
test('combine: a lone ask and two blocks read as before', () => {
  const lone = shell.combine([r('a.js', 0, ask('only ask')), r('b.js', 0)]);
  assert.deepStrictEqual(JSON.parse(lone.stdout).hookSpecificOutput, { hookEventName: 'PreToolUse', permissionDecision: 'ask', permissionDecisionReason: 'only ask' });
  const twoAsks = shell.combine([r('a.js', 0, ask('one')), r('b.js', 0, ask('two'))]);
  assert.strictEqual(JSON.parse(twoAsks.stdout).hookSpecificOutput.permissionDecisionReason, 'one\n\ntwo');
  assert.strictEqual(shell.combine([r('a.js', 2, '', 'Blocked: a\n'), r('c.js', 2, '', 'Blocked: c\n')]).stderr, 'Blocked: a\n\nBlocked: c\n');
});
test('combine: context concatenates with a newline and still rides beside a block', () => {
  const free = shell.combine([r('a.js', 0, ctx('one')), r('b.js', 0, ctx('two'))]);
  assert.deepStrictEqual(JSON.parse(free.stdout), { hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: 'one\ntwo' } });
  const blocked = shell.combine([r('a.js', 0, ctx('one')), r('b.js', 2, '', 'Blocked: b\n')]);
  assert.strictEqual(blocked.code, 2);
  assert.strictEqual(blocked.stderr, 'Blocked: b\n');
  assert.strictEqual(JSON.parse(blocked.stdout).hookSpecificOutput.additionalContext, 'one');
});
test('combine: a rewrite passes alone, and any block wins over it', () => {
  const alone = shell.combine([r('s.js', 0, rewrite('node x.js --redacted-env'))]);
  assert.strictEqual(alone.code, 0);
  assert.deepStrictEqual(JSON.parse(alone.stdout).hookSpecificOutput.updatedInput, { command: 'node x.js --redacted-env', description: 'd' });
  const beaten = shell.combine([r('s.js', 0, rewrite('node x.js --redacted-env')), r('b.js', 2, '', 'Blocked: b\n')]);
  assert.strictEqual(beaten.code, 2);
  assert.ok(!beaten.stdout.includes('updatedInput'), 'a blocked call runs nothing, so no rewrite is sent');
});
test('combine: a crashed guard fails open for itself and the user still sees the notice', () => {
  const out = shell.combine([r('a.js', 1, '', 'TypeError: boom\n    at x'), r('b.js', 0)]);
  assert.strictEqual(out.code, 0);
  assert.match(JSON.parse(out.stdout).systemMessage, /a\.js.*TypeError: boom/);
  assert.ok(!out.stdout.includes('at x'), 'the first stderr line, as Claude Code shows a non-blocking error');
  const bad = shell.combine([r('a.js', 0, '{"hookSpecificOutput": '), r('b.js', 2, '', 'Blocked: b\n')]);
  assert.strictEqual(bad.code, 2, 'unparseable JSON from one guard never cancels another guard\'s block');
  // A valid object decides whatever the exit code (hooks reference, 'Any other exit code').
  const late = shell.combine([r('a.js', 1, ctx('still read'))]);
  assert.strictEqual(JSON.parse(late.stdout).hookSpecificOutput.additionalContext, 'still read');
});
// ---- the wiring ---------------------------------------------------------------------------------
test('wiringRows: every dispatched Bash|PowerShell|Monitor row folds into ONE dispatcher row, in place', () => {
  const rows = ['a.js::@Stop', 'guard-protected-force-push.js::Bash|PowerShell|Monitor', 'guard-read-whole-file.js::Read', 'guard-catastrophic-rm.js::Bash|PowerShell|Monitor', 'guard-read-whole-file.js::Bash', 'instrument-tool-usage.js::.*'];
  assert.deepStrictEqual(shell.wiringRows(rows), ['a.js::@Stop', 'shell-guards.js::Bash|PowerShell|Monitor', 'guard-read-whole-file.js::Read', 'guard-read-whole-file.js::Bash', 'instrument-tool-usage.js::.*']);
  // The copy route names its selection when it is a strict subset; the whole set needs no list.
  assert.deepStrictEqual(shell.wiringRows(rows, { listGuards: true }), ['a.js::@Stop', 'shell-guards.js::Bash|PowerShell|Monitor::guard-protected-force-push guard-catastrophic-rm', 'guard-read-whole-file.js::Read', 'guard-read-whole-file.js::Bash', 'instrument-tool-usage.js::.*']);
  const all = shell.GUARDS.map((g: string) => `${g}.js::Bash|PowerShell|Monitor`);
  assert.deepStrictEqual(shell.wiringRows(all, { listGuards: true }), ['shell-guards.js::Bash|PowerShell|Monitor'], 'all eight: no list');
  assert.deepStrictEqual(shell.wiringRows(all.slice(1), { listGuards: true }), [`shell-guards.js::Bash|PowerShell|Monitor::${shell.GUARDS.slice(1).join(' ')}`], 'seven of eight: listed');
  assert.deepStrictEqual(shell.wiringRows(all.slice(-1), { listGuards: true }), [`shell-guards.js::Bash|PowerShell|Monitor::${shell.GUARDS.slice(-1)[0]}`], 'one: listed');
  assert.deepStrictEqual(shell.wiringRows(['x.js::Bash|PowerShell|Monitor', { file: 'guard-catastrophic-rm.js', matcher: 'Bash|PowerShell|Monitor' }], { listGuards: true }), ['x.js::Bash|PowerShell|Monitor', 'shell-guards.js::Bash|PowerShell|Monitor::guard-catastrophic-rm']);
  assert.deepStrictEqual(shell.wiringRows(['a.js::@Stop']), ['a.js::@Stop'], 'no dispatched row, no dispatcher');
});
test('the manifest wires every dispatched guard on the shell tools, and nothing else on them but instrumentation', () => {
  const rows = loadManifest(path.join(import.meta.dirname, '..')).catalogs.hooks.map((row) => row.replace(/::$/, ''));
  for (const g of shell.GUARDS) assert.ok(rows.includes(`${g}.js::Bash|PowerShell|Monitor`), `${g} keeps its own Bash|PowerShell|Monitor catalog row`);
  const onShell = rows.filter((row) => { const m = row.split('::')[1] || ''; return !m.startsWith('@') && /(^|\|)(Bash|PowerShell|Monitor)(\||$)/.test(m); });
  assert.deepStrictEqual(onShell.filter((row) => !shell.GUARDS.includes(row.split('::')[0]?.replace(/\.js$/, '') ?? '')), [], 'a shell-tool wiring outside the dispatcher is a second process per Bash call');
  for (const g of shell.GUARDS) assert.ok(fs.existsSync(path.join(HOOKS, `${g}.js`)), `${g}.js exists`);
});
test('the core entry launches the dispatcher once on the shell tools, with the summed timeout', () => {
  const block = build.hooksBlock(build.parseHookWirings());
  const preToolUse = block.PreToolUse;
  assert.ok(preToolUse !== undefined, 'the entry wires PreToolUse');
  const shellGroups = preToolUse.filter((g) => /(^|\|)(Bash|PowerShell)(\||$)/.test(g.matcher || ''));
  const commands = shellGroups.flatMap((g) => g.hooks.map((h) => [h.command, ...(h.args || [])].join(' ')));
  assert.deepStrictEqual(commands, ['node ${CLAUDE_PLUGIN_ROOT}/stack/hooks/shell-guards.js']);
  assert.strictEqual(shellGroups[0]?.hooks[0]?.timeout, 10 * shell.GUARDS.length, 'every guard keeps the 10s it had as its own hook');
  assert.strictEqual(settings.timeoutFor('shell-guards.js', 'PreToolUse'), 10 * shell.GUARDS.length);
});
test('copy route: the dispatcher replaces the per-guard shell rows an older install wrote, and a re-run changes nothing', () => {
  const dir = fs.mkdtempSync(path.join(TMP, 'copy-'));
  const file = path.join(dir, 'settings.json');
  const cmd = (f: string) => `"$CLAUDE_PROJECT_DIR/.claude/hooks/${f}"`;
  // What c727385's copy route wrote for the shell tools, beside the user's own Bash hook.
  fs.writeFileSync(file, JSON.stringify({ hooks: { PreToolUse: [
    { matcher: 'Bash|PowerShell', hooks: [{ type: 'command', command: cmd('guard-catastrophic-rm.js'), timeout: 10 }] },
    { matcher: 'Bash|PowerShell', hooks: [{ type: 'command', command: cmd('guard-ungated-commit.js'), timeout: 10 }] },
    { matcher: 'Write|Edit|MultiEdit|NotebookEdit|Bash|PowerShell', hooks: [{ type: 'command', command: cmd('guard-config-protection.js'), timeout: 10 }] },
    { matcher: 'Bash', hooks: [{ type: 'command', command: 'node ./my-own-hook.js', timeout: 5 }] },
  ] } }, null, 2));
  const specs = ['guard-catastrophic-rm.js::Bash|PowerShell|Monitor', 'guard-ungated-commit.js::Bash|PowerShell|Monitor', 'guard-config-protection.js::Write|Edit|MultiEdit|NotebookEdit', 'guard-config-protection.js::Bash|PowerShell|Monitor'];
  settings.writeSettings({ file, hookSpecs: specs, log: () => {}, note: () => {} });
  const pre = JSON.parse(fs.readFileSync(file, 'utf8')).hooks.PreToolUse;
  const wired = pre.flatMap((e: WiredGroup) => e.hooks.map((h) => `${e.matcher}  ${h.command}  ${h.timeout}`));
  assert.deepStrictEqual(wired.sort(), [
    `Bash  node ./my-own-hook.js  5`,
    `Bash|PowerShell|Monitor  ${cmd('shell-guards.js')} guard-catastrophic-rm guard-ungated-commit guard-config-protection  ${10 * shell.GUARDS.length}`,
    // its file-tool row folds into the file-guard dispatcher since 2.1.5 (M3)
    `Edit|Write|MultiEdit|NotebookEdit  ${cmd('file-guards.js')} guard-config-protection  ${10 * fg.GUARDS.length}`,
  ].sort());
  const before = fs.readFileSync(file, 'utf8');
  const again = settings.writeSettings({ file, hookSpecs: specs, log: () => {}, note: () => {} });
  assert.strictEqual(fs.readFileSync(file, 'utf8'), before, 'idempotent');
  assert.strictEqual(again.written, false, 'the re-run writes nothing');
});
// I1 (2.1.4 audit): the shell route gained Monitor. A 2.1.3 copy-route install wired the dispatcher on
// `Bash|PowerShell`; the update rewires it on the widened matcher, once, and keeps the user's own hook.
test('copy route: a dispatcher wired on the old Bash|PowerShell matcher is rewired onto the Monitor route, once', () => {
  const dir = fs.mkdtempSync(path.join(TMP, 'copy-monitor-'));
  const file = path.join(dir, 'settings.json');
  const cmd = (f: string) => `"$CLAUDE_PROJECT_DIR/.claude/hooks/${f}"`;
  fs.writeFileSync(file, JSON.stringify({ hooks: { PreToolUse: [
    { matcher: 'Bash|PowerShell', hooks: [{ type: 'command', command: `${cmd('shell-guards.js')} guard-catastrophic-rm`, timeout: 80 }] },
    { matcher: 'Bash', hooks: [{ type: 'command', command: 'node ./my-own-hook.js', timeout: 5 }] },
  ] } }, null, 2));
  const specs = [`guard-catastrophic-rm.js::${shell.MATCHER}`];
  settings.writeSettings({ file, hookSpecs: specs, log: () => {}, note: () => {} });
  const wired = JSON.parse(fs.readFileSync(file, 'utf8')).hooks.PreToolUse.flatMap((e: WiredGroup) => e.hooks.map((h) => `${e.matcher}  ${h.command}`));
  assert.deepStrictEqual(wired.sort(), [
    'Bash  node ./my-own-hook.js',
    `Bash|PowerShell|Monitor  ${cmd('shell-guards.js')} guard-catastrophic-rm`,
  ].sort());
  const before = fs.readFileSync(file, 'utf8');
  assert.strictEqual(settings.writeSettings({ file, hookSpecs: specs, log: () => {}, note: () => {} }).written, false, 'a re-run writes nothing');
  assert.strictEqual(fs.readFileSync(file, 'utf8'), before);
});
test('copy route: the ledger keeps the dispatcher wiring this run wrote', () => {
  const dir = fs.mkdtempSync(path.join(TMP, 'ledger-'));
  const file = path.join(dir, 'settings.json');
  const specs = ['guard-catastrophic-rm.js::Bash|PowerShell|Monitor', 'guard-read-whole-file.js::Read'];
  const catalog = [...shell.GUARDS.map((g: string) => `${g}.js::Bash|PowerShell|Monitor`), 'guard-read-whole-file.js::Read'];
  const first = settings.writeSettings({ file, hookSpecs: specs, ledger: { releaseHooks: catalog }, log: () => {}, note: () => {} });
  const prior = { hooks: first.managed?.hooks };
  settings.writeSettings({ file, hookSpecs: specs, ledger: { prior, releaseHooks: catalog }, log: () => {}, note: () => {} });
  const commands = JSON.parse(fs.readFileSync(file, 'utf8')).hooks.PreToolUse.flatMap((e: WiredGroup) => e.hooks.map((h) => h.command));
  assert.ok(commands.some((c: string) => c.includes('shell-guards.js') && c.endsWith(' guard-catastrophic-rm')), commands.join(' | '));
});
