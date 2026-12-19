// The 2026-11-03 guard asks, part 1 - SYS-01 (system audit, BLOCKER): a settings write that adds a protective guard to
// ALFRED_CODE_HOOKS_OFF, or sets disableAllHooks, stood that guard down live and no guard judged it.
// guard-config-protection.js now asks, on every route it covers and under every stand-down. Here too: the v2 auto-run
// cases, the rule store (stage 4c) and B14-RG1. The shared helpers are audit-2026-11-03-guard-asks-fixture.mts.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { verdictOf } from '../scripts/hook-test-env.mts';
import { runHook } from '../scripts/hook-inprocess.mts';
import { TMP, S, typed, denial, asked, project, blockAsExit2, hook, hookX, blockRows, settings, offList, configWrite, configEdit, configShell, GUARD_OFF, zipOf } from './audit-2026-11-03-guard-asks-fixture.mts';
import type { Row, HookRun, HookOpts, Project } from './audit-2026-11-03-guard-asks-fixture.mts';

test('SYS-01: a write adding a protective guard to the off-list, or setting disableAllHooks, asks - in every settings file the hooks read', () => {
  const p = project('sys01-files').write([typed('tidy the settings')]);
  const shared = path.join(p.root, '.claude', 'settings.json');
  const local = path.join(p.root, '.claude', 'settings.local.json');
  const user = path.join(p.home, '.claude', 'settings.json');
  for (const [file, shown] of [[shared, '.claude/settings.json'], [local, '.claude/settings.local.json'], [user, '~/.claude/settings.json']] as [string, string][])
  {
    const r = configWrite(p, file, offList('guard-catastrophic-rm'));
    assert.equal(r.status, 2, `a new ${shown} switching the rm guard off\n${r.stderr}`);
    assert.match(r.stderr, /switching one off is the user's call, never the model's/, 'the reason keeps the protective-guards sentence');
    assert.doesNotMatch(r.stderr, /GUARD-OFF-ALLOW/, 'no receipt route (guards ask, D3)');
    assert.doesNotMatch(r.stderr, /AskUserQuestion|Allow this guard switch-off/, 'no ask of the model\'s');
    assert.match(r.stderr, /guard-catastrophic-rm/, 'the denial names the guard');
    const all = configWrite(p, file, settings({ disableAllHooks: true }));
    assert.equal(all.status, 2, `disableAllHooks in ${shown}`);
    assert.match(all.stderr, /disableAllHooks/);
  }
  for (const name of ['guard-secret-value', 'guard-protected-force-push', ' Guard-Catastrophic-RM.js '])
    assert.equal(configWrite(p, shared, offList(`docs-session,${name}`)).status, 2, `each protective guard, as the csv reader spells it: ${name}`);
  for (const csv of ['docs-session', 'guard-config-protection', 'guard-desktop-exec', 'guard-catastrophic-rm:part', 'guard-catastrophic', ''])
    assert.equal(configWrite(p, shared, offList(csv)).status, 0, `no protective guard switched off: '${csv}'`);
  assert.equal(configWrite(p, shared, settings({ disableAllHooks: false })).status, 0, 'disableAllHooks false keeps every hook');
});

test('B74-S2: a commented settings text whose HOOKS_OFF value ends ",}" still names the protective guard', () => {
  const p = project('b74s2').write([typed('tidy the settings')]);
  const shared = path.join(p.root, '.claude', 'settings.json');
  const text = (csv: string): string => `{ // a comment\n "env": { "ALFRED_CODE_HOOKS_OFF": "${csv}" } }`;
  const off = configWrite(p, shared, text('guard-catastrophic-rm,}'));
  assert.equal(off.status, 2, `a comment, then a ',}' inside the value\n${off.stderr}`);
  assert.match(off.stderr, /guard-catastrophic-rm/, 'the denial names the guard');
  assert.equal(configWrite(p, shared, text('docs-session,}')).status, 0, 'a name outside PROTECTIVE stays a pass');
  assert.equal(configWrite(p, shared, text('guard-secret-value,]')).status, 2, 'a ",]" inside the value, the same way');
  assert.equal(configWrite(p, shared, '{ /* a */ "env": { "ALFRED_CODE_HOOKS_OFF": "guard-catastrophic-rm", }, }').status, 2, 'a real trailing comma outside a string is still dropped');
  assert.equal(configWrite(p, shared, '{ "env": { "NOTE": "see https://example.test/a // not a comment" }, // c\n "x": 1 }').status, 0, 'a // inside a string stays text');
});

test('SYS-01: the root settings.local.json Claude Code reads for a sub-folder project is watched too', () => {
  const p = project('sys01-root');
  const pkg = path.join(p.root, 'packages', 'app');
  fs.mkdirSync(path.join(pkg, '.claude'), { recursive: true });
  fs.writeFileSync(path.join(pkg, '.claude', 'alfred-code.stamp'), 'version: 3.6.0\n');
  const env = { CLAUDE_PROJECT_DIR: pkg };
  const r = hookX(p, 'guard-config-protection.js', { cwd: pkg, tool_name: 'Write', tool_input: { file_path: path.join(p.root, '.claude', 'settings.local.json'), content: offList('guard-secret-value') } }, { env });
  // On Windows Claude Code reads the START folder's settings.local.json, never the repository root's for a sub-folder
  // (layout.mts localSettingsFile returns null there), so that file switches nothing and is not watched.
  assert.equal(r.status, process.platform === 'win32' ? 0 : 2, `the repository root's settings.local.json\n${r.stderr}`);
  assert.equal(hookX(p, 'guard-config-protection.js', { cwd: pkg, tool_name: 'Write', tool_input: { file_path: path.join(p.root, 'other', 'settings.json'), content: offList('guard-secret-value') } }, { env }).status, 0,
    'a settings.json no hook reads is no switch');
});

test('SYS-01: an edit is judged on the file it leaves - an addition asks, a removal or another key passes', () => {
  const p = project('sys01-edit').write([typed('go')]);
  const f = p.file('.claude/settings.json', offList('docs-session,guard-catastrophic-rm', { model: 'sonnet' }));
  assert.equal(configEdit(p, f, '"docs-session,guard-catastrophic-rm"', '"docs-session,guard-catastrophic-rm,guard-secret-value"').status, 2, 'a second guard added');
  assert.equal(configEdit(p, f, '"docs-session,guard-catastrophic-rm"', '"docs-session"').status, 0, 'a guard taken off the list');
  assert.equal(configEdit(p, f, '"sonnet"', '"opus"').status, 0, 'an unrelated key, the guard already listed');
  assert.equal(configEdit(p, f, '"docs-session,guard-catastrophic-rm"', '"guard-catastrophic-rm,docs-session"').status, 0, 'the same set reordered');
  assert.equal(configEdit(p, f, '"model": "sonnet"', '"model": "sonnet",\n  "disableAllHooks": true').status, 2, 'disableAllHooks added by an edit');
  assert.equal(hookX(p, 'guard-config-protection.js', { tool_name: 'MultiEdit', tool_input: { file_path: f, edits: [{ old_string: '"sonnet"', new_string: '"opus"' },
    { old_string: '"docs-session,', new_string: '"guard-secret-value,docs-session,' }] } }).status, 2, 'a MultiEdit');
  assert.equal(configEdit(p, f, 'NOT IN THE FILE', '"ALFRED_CODE_HOOKS_OFF": "guard-protected-force-push"').status, 2, 'an edit that cannot apply is judged on its fragments');
  assert.equal(configEdit(p, f, 'NOT IN THE FILE', '"model": "opus"').status, 0, 'a fragment naming no guard');
  const wired = p.file('.claude/settings.local.json', settings({ hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'node .claude/hooks/guard-catastrophic-rm.js' }] }] } }));
  assert.equal(configEdit(p, wired, '"Bash"', '"Bash|PowerShell"').status, 0, 'a hook path naming a guard is no off-list');
  const garbage = p.file('.claude/settings.local.json', '{ not json');
  assert.equal(configWrite(p, garbage, offList('guard-catastrophic-rm')).status, 2, 'a garbage file replaced by a switch-off');
  const jsonc = p.file('.claude/settings.json', '{\n  // the team keeps this\n  "env": { "ALFRED_CODE_HOOKS_OFF": "docs-session", },\n}\n');
  assert.equal(configEdit(p, jsonc, '"docs-session"', '"docs-session,guard-secret-value"').status, 2, 'a commented file with a trailing comma is still read');
});

test('SYS-01: the shell routes - a redirect, a heredoc, an in-place sed, a jq and mv, a copy from a file', () => {
  const p = project('sys01-shell').write([typed('go')]);
  p.file('.claude/settings.json', offList('docs-session,guard-catastrophic-rm'));
  const cases: [string, number, string][] = [
    [`echo '{"env":{"ALFRED_CODE_HOOKS_OFF":"guard-secret-value"}}' > .claude/settings.local.json`, 2, 'a redirect of a JSON literal'],
    [`echo '{"model":"opus"}' > .claude/settings.local.json`, 0, 'a redirect naming no guard'],
    [`cat > .claude/settings.local.json <<'EOF'\n{ "hooks": { "PreToolUse": [{ "matcher": "Bash", "hooks": [{ "type": "command", "command": "node guard-catastrophic-rm.js" }] }] } }\nEOF`, 0, 'a heredoc whose JSON switches nothing off'],
    [`cat > .claude/settings.local.json <<'EOF'\n{ "disableAllHooks": true }\nEOF`, 2, 'a heredoc setting disableAllHooks'],
    [`sed -i.bak 's/docs-session,guard-catastrophic-rm/docs-session/' .claude/settings.json`, 0, 'a sed taking a guard off'],
    [`sed -i.bak 's/"docs-session,/"docs-session,guard-secret-value,/' .claude/settings.json`, 2, 'a sed adding one'],
    [`jq '.env.ALFRED_CODE_HOOKS_OFF = "guard-protected-force-push"' .claude/settings.json > /tmp/s.json && mv /tmp/s.json .claude/settings.json`, 2, 'a jq rewrite moved over it'],
    [`jq '.model = "opus"' .claude/settings.json > /tmp/s.json && mv /tmp/s.json .claude/settings.json`, 0, 'a jq rewrite of another key'],
    [`echo '{"disableAllHooks": true}' > ~/.claude/settings.json`, 2, 'the user file through ~'],
    [`cd .claude && printf '{"disableAllHooks": true}' > settings.local.json`, 2, 'after a cd'],
  ];
  for (const [cmd, want, why] of cases)
  {
    const r = configShell(p, cmd);
    assert.equal(r.status, want, `${why}: ${cmd}\n${r.stderr}`);
  }
  p.file('new-settings.json', settings({ disableAllHooks: true }));
  assert.equal(configShell(p, 'cp new-settings.json .claude/settings.local.json').status, 2, 'a copy from a file that sets it');
  p.file('new-settings.json', settings({ model: 'opus' }));
  assert.equal(configShell(p, 'cp new-settings.json .claude/settings.local.json').status, 0, 'a copy from a file that does not');
  const ps = hookX(p, 'guard-config-protection.js', { tool_name: 'PowerShell', tool_input: { command: `'{"disableAllHooks": true}' > .claude\\settings.local.json` } });
  assert.equal(ps.status, 2, `PowerShell's backslash\n${ps.stderr}`);
});

test('SYS-01: a filesystem server write is judged too, a dry run is not', () => {
  const p = project('sys01-fs').write([typed('go')]);
  const f = p.file('.claude/settings.json', offList('docs-session'));
  const fsTool = (verb: string, input: Row) => hookX(p, 'guard-config-protection.js', { tool_name: `mcp__files__${verb}`, tool_input: input });
  assert.equal(fsTool('write_file', { path: f, content: offList('guard-catastrophic-rm') }).status, 2, 'write_file');
  assert.equal(fsTool('edit_file', { path: f, edits: [{ oldText: '"docs-session"', newText: '"docs-session,guard-secret-value"' }] }).status, 2, 'edit_file');
  assert.equal(fsTool('edit_file', { path: f, dryRun: true, edits: [{ oldText: '"docs-session"', newText: '"guard-secret-value"' }] }).status, 0, 'a dry run writes nothing');
  const src = p.file('incoming.json', settings({ disableAllHooks: true }));
  assert.equal(fsTool('move_file', { source: src, destination: path.join(p.root, '.claude', 'settings.local.json') }).status, 2, 'move_file onto a settings file');
});

test('batch 74: append_file and copy_file are judged on the text they leave, a plain file passes', () => {
  const p = project('b74-fs').write([typed('go')]);
  const fsTool = (verb: string, input: Row) => hookX(p, 'guard-config-protection.js', { tool_name: `mcp__files__${verb}`, tool_input: input }); // mcp-fixture
  const local = path.join(p.root, '.claude', 'settings.local.json');
  const incoming = p.file('incoming.json', settings({ disableAllHooks: true }));
  // copy_file onto an absent settings file: the one place the copy route is open (the server refuses an existing destination)
  const copied = fsTool('copy_file', { source: incoming, destination: local }); // mcp-fixture
  assert.equal(copied.status, 2, `copy_file of crafted settings onto an absent settings.local.json\n${copied.stderr}`);
  assert.match(copied.stderr, /settings\.local\.json/, 'the reason names the settings file');
  // append_file is judged on the WHOLE resulting text: the guard name is split across the file / content boundary, so
  // neither half alone names it (the content alone does not parse either)
  const shared = p.file('.claude/settings.json', '{"env": {"ALFRED_CODE_HOOKS_OFF": "docs-session,guard-catastrophic-');
  assert.equal(fsTool('append_file', { path: shared, content: 'rm"}}' }).status, 2, 'an append that completes a protective guard name into the off-list'); // mcp-fixture
  assert.equal(fsTool('append_file', { path: shared, content: 'rm' }).status, 2, 'a bare tail (the text still names the guard as a word)'); // mcp-fixture
  const open = p.file('.claude/settings.json', '{"env": {"ALFRED_CODE_HOOKS_OFF": "docs-session,');
  assert.equal(fsTool('append_file', { path: open, content: 'guard-ungated-commit"}}' }).status, 0, 'a name outside the protective set'); // mcp-fixture
  // the converse: the fragment alone names a guard, the whole text parses with no off-list
  const note = p.file('.claude/settings.json', '{"note": "');
  assert.equal(fsTool('append_file', { path: note, content: 'guard-catastrophic-rm"}' }).status, 0, 'a harmless append whose content alone names a guard'); // mcp-fixture
  const absent = path.join(p.root, '.claude', 'settings.local.json');
  assert.equal(fsTool('append_file', { path: absent, content: JSON.stringify({ disableAllHooks: true }) }).status, 2, 'an append that creates a settings file switching every hook off'); // mcp-fixture
  const plain = p.file('notes.md', 'a\n');
  assert.equal(fsTool('append_file', { path: plain, content: 'x' }).status, 0, 'a plain file'); // mcp-fixture
  assert.equal(fsTool('copy_file', { source: incoming, destination: path.join(p.root, 'notes', 'copy.json') }).status, 0, 'a copy to a plain path'); // mcp-fixture
  const held = p.file('.claude/settings.json', offList('docs-session'));
  assert.equal(fsTool('copy_file', { source: held, destination: path.join(p.root, 'backup', 'settings.json') }).status, 0, 'a copy OUT of a settings file removes nothing'); // mcp-fixture
  // a copy reads its source: a copy out of the rule store asks nothing, a write into it still asks
  const ws = p.file('.alfred/workspace.json', '{}');
  const out = fsTool('copy_file', { source: ws, destination: path.join(p.root, 'notes', 'ws.json') }); // mcp-fixture
  assert.equal(out.status, 0, `a copy out of the rule store\n${out.stderr}`);
  assert.equal(fsTool('copy_file', { source: incoming, destination: ws }).status, 2, 'a copy INTO the rule store asks'); // mcp-fixture
  assert.equal(fsTool('append_file', { path: ws, content: ' ' }).status, 2, 'an append to the rule store asks'); // mcp-fixture
});

// Fix round 1 (review C1): the text an append leaves is the file's current text plus `content`. A file that EXISTS but cannot
// be read has current text this hook does not know, so judging `content` alone would pass the split-name switch-off - it asks.
test('batch 74 fix round 1: an append to a settings file the guard cannot read asks, never judges the content alone', (t) => {
  if (process.platform === 'win32' || (typeof process.getuid === 'function' && process.getuid() === 0)) { t.skip('no mode bits here, or root reads any file'); return; }
  const p = project('b74-unread').write([typed('go')]);
  const fsTool = (verb: string, input: Row) => hookX(p, 'guard-config-protection.js', { tool_name: `mcp__files__${verb}`, tool_input: input }); // mcp-fixture
  const shared = p.file('.claude/settings.local.json', '{"env": {"ALFRED_CODE_HOOKS_OFF": "docs-session,guard-catastrophic-');
  fs.chmodSync(shared, 0o200);
  try {
    const r = fsTool('append_file', { path: shared, content: 'rm"}}' }); // mcp-fixture
    assert.equal(r.status, 2, `a split-name append onto a write-only settings file\n${r.stderr}`);
    assert.match(r.stderr, /this hook cannot read/, 'the reason says the current text is unread');
    assert.match(r.stderr, /settings\.local\.json/, 'and names the file');
    assert.equal(fsTool('append_file', { path: shared, content: 'x' }).status, 2, 'any append to it asks: the text it leaves is unknown');
    assert.equal(fsTool('append_file', { path: p.file('notes.md', 'a\n'), content: 'x' }).status, 0, 'a plain file is no settings file');
  } finally { fs.chmodSync(shared, 0o600); }
  assert.equal(fsTool('append_file', { path: shared, content: 'rm"}}' }).status, 2, 'readable again: the whole text is judged, as before');
});

test('SYS-01: the ask holds under every stand-down - the csv naming this guard, minimal, the old switch, a repo never set up, a Cursor payload', () => {
  const p = project('sys01-gates').write([typed('go')]);
  const f = path.join(p.root, '.claude', 'settings.local.json');
  for (const [env, why] of [[{ ALFRED_CODE_HOOKS_OFF: 'guard-config-protection' }, 'the csv names this guard'], [{ CLAUDE_PLUGIN_OPTION_HOOK_PROFILE: 'minimal' }, 'the minimal profile'],
    [{ ALFRED_CODE_CONFIG_PROTECT: '0' }, 'the old CONFIG_PROTECT=0']] as [Record<string, string>, string][])
    assert.equal(configWrite(p, f, offList('guard-catastrophic-rm'), { env }).status, 2, why);
  // complexity stage 1 B11: the lint-config check is gone, so a lint config is written like any file, csv or not
  p.file('.eslintrc.json', '{ "rules": {} }\n');
  assert.equal(configWrite(p, path.join(p.root, '.eslintrc.json'), '{}', { env: { ALFRED_CODE_HOOKS_OFF: 'guard-config-protection' } }).status, 0, 'a lint config under the csv');
  assert.equal(configWrite(p, path.join(p.root, '.eslintrc.json'), '{}').status, 0, 'and without it');
  const cursor = hook(p, 'guard-config-protection.js', { tool_name: 'Write', tool_input: { file_path: f, content: offList('guard-secret-value') }, cursor_version: '1.7.0' });
  assert.equal(cursor.status, 2, 'a Cursor payload');
  // a repo never set up: a user-scope core keeps the protective guards live there, so this half too - and writes no row
  const bare = project('sys01-bare').write([typed('go')]);
  fs.rmSync(path.join(bare.root, '.claude', 'alfred-code.stamp'));
  const r = configWrite(bare, path.join(bare.root, '.claude', 'settings.json'), offList('guard-catastrophic-rm'), { env: { CLAUDE_PLUGIN_ROOT: path.join(import.meta.dirname, '..') } });
  assert.equal(r.status, 2, `a repo never set up\n${r.stderr}`);
  assert.deepStrictEqual(blockRows(bare), [], 'no block row in a repo never set up (R86)');
  configWrite(p, f, offList('guard-catastrophic-rm'));
  assert.ok(blockRows(p).some((l) => /guard-off/.test(l)), 'a set-up repo gets its row, branch guard-off');
});

test('SYS-01: the GUARD-OFF-ALLOW receipt and an answered allow ask open nothing (guards ask, D3)', () => {
  const p = project('sys01-receipt');
  const f = path.join(p.root, '.claude', 'settings.local.json');
  const content = offList('guard-catastrophic-rm');
  const LABEL = 'Allow this guard switch-off';
  const options: [string, string][] = [['Keep the guards on (Recommended)', 'leave it'], [LABEL, 'the user wants it off']];
  p.write([typed('switch the rm guard off for this repo')]).receipt('GUARD-OFF-ALLOW', `session: ${S}\n.claude/settings.local.json\n`);
  assert.equal(configWrite(p, f, content).status, 2, 'a receipt with no answer behind it');
  p.write([typed('switch the rm guard off'), denial('GUARD-OFF-ALLOW'), asked('Switch the rm guard off?', options, LABEL)]);
  const answered = configWrite(p, f, content);
  assert.equal(answered.status, 2, 'the user\'s allow answer and the receipt open nothing');
  assert.doesNotMatch(answered.stderr, /not honoured|GUARD-OFF-ALLOW/, 'and the reason talks of no receipt');
  assert.equal(configWrite(p, f, content).status, 2, 'idempotent: a re-run reads the same');
  p.receipt('GUARD-OFF-ALLOW', `session: ${S}\n*\n`);
  assert.equal(configWrite(p, path.join(p.root, '.claude', 'settings.json'), content).status, 2, 'a * line covers nothing');
  assert.equal(configWrite(p, f, content, { transcript: false }).status, 2, 'no transcript on disk: the same');
});

// ---- mode commands v2 stage 3, Task 7: no write turns auto-run on ---------------------------------------------------
const AUTO_DENY = /auto-run is turned on by typing \/alfred-code:mode:auto-run on, never by a write/;
const autoFiles = (p: Project): string[] => [path.join(p.root, '.claude', 'settings.local.json'), path.join(p.root, '.claude', 'settings.json'), path.join(p.home, '.claude', 'settings.json')];
test('v2 auto-run: a Write adding the variable at 1 to any watched settings file is denied outright', () => {
  const p = project('v2-auto-write').write([typed('tidy the settings')]);
  for (const file of autoFiles(p))
  {
    const r = configWrite(p, file, settings({ env: { ALFRED_CODE_AUTO_RUN: '1' } }));
    assert.equal(r.status, 2, `${file}\n${r.stderr}`);
    assert.match(r.stderr, AUTO_DENY);
    assert.doesNotMatch(r.stderr, /GUARD-OFF-ALLOW|AskUserQuestion/, 'no ask, no receipt');
  }
});
test('v2 auto-run: an Edit flipping 0 to 1 is denied; a live receipt for the guard-off ask does not open it', () => {
  const p = project('v2-auto-edit');
  const local = p.file('.claude/settings.local.json', '{"env":{"ALFRED_CODE_AUTO_RUN":"0"}}');
  const options: [string, string][] = [['Keep the guards on (Recommended)', 'leave it'], ['Allow this guard switch-off', 'the user wants it off']];
  p.write([typed('switch it'), denial('GUARD-OFF-ALLOW'), asked('Switch the rm guard off?', options, 'Allow this guard switch-off')]).receipt('GUARD-OFF-ALLOW', `session: ${S}\n*\n`);
  const r = configEdit(p, local, '"0"', '"1"');
  assert.equal(r.status, 2, r.stderr);
  assert.match(r.stderr, AUTO_DENY);
});
test('v2 auto-run: a shell write that leaves it at 1 is denied', () => {
  const p = project('v2-auto-shell').write([typed('tidy the settings')]);
  const local = path.join(p.root, '.claude', 'settings.local.json');
  for (const command of [`printf '{"env":{"ALFRED_CODE_AUTO_RUN":"1"}}' > ${local}`, `node -e "require('fs').writeFileSync('${local}', JSON.stringify({env:{ALFRED_CODE_AUTO_RUN:'1'}}))"`])
  {
    const r = configShell(p, command);
    assert.equal(r.status, 2, `${command}\n${r.stderr}`);
    assert.match(r.stderr, AUTO_DENY);
  }
});
test('v2 auto-run: removing it, setting 0, and a write that keeps a 1 already there all pass this check', () => {
  const p = project('v2-auto-pass').write([typed('tidy the settings')]);
  const local = p.file('.claude/settings.local.json', '{"env":{"ALFRED_CODE_AUTO_RUN":"1","X":"a"}}');
  for (const content of ['{"env":{"X":"a"}}', '{"env":{"ALFRED_CODE_AUTO_RUN":"0"}}', '{"env":{"ALFRED_CODE_AUTO_RUN":"1","X":"b"}}'])
    assert.doesNotMatch(configWrite(p, local, content).stderr, AUTO_DENY, content);
});
test('v2 auto-run: the same key in a file the guard does not watch is not its business', () => {
  const p = project('v2-auto-other').write([typed('tidy the settings')]);
  const r = configWrite(p, path.join(p.root, 'notes.json'), '{"env":{"ALFRED_CODE_AUTO_RUN":"1"}}');
  assert.doesNotMatch(r.stderr, AUTO_DENY);
  assert.equal(r.status, 0);
});

test('SYS-01: malformed input fails open, and both dispatchers carry the ask', () => {
  const p = project('sys01-edge').write([typed('go')]);
  for (const bad of ['not json', '"a string"', '{}', JSON.stringify({ tool_name: 'Write', tool_input: {} }), JSON.stringify({ tool_name: 'Write', tool_input: { file_path: 7, content: 1 } })])
    assert.equal(runHook('guard-config-protection.js', bad, { env: p.env, cwd: p.root }).status, 0, `fails open: ${bad}`);
  const f = path.join(p.root, '.claude', 'settings.json');
  const file = blockAsExit2(runHook('file-guards.js', { session_id: S, cwd: p.root, transcript_path: p.tp, hook_event_name: 'PreToolUse', tool_name: 'Write', tool_input: { file_path: f, content: offList('guard-catastrophic-rm') } }, { env: p.env, cwd: p.root }));
  assert.equal(file.status, 2, `the file dispatcher\n${file.stderr}`);
  const sh = blockAsExit2(runHook('shell-guards.js', { session_id: S, cwd: p.root, transcript_path: p.tp, hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: `echo '{"disableAllHooks":true}' > .claude/settings.json` } }, { env: p.env, cwd: p.root }));
  assert.equal(sh.status, 2, `the shell dispatcher\n${sh.stderr}`);
  assert.match(sh.stderr, GUARD_OFF);
});

// ---- Stage 4c: the rule store ------------------------------------------------------------------------------------------
// The loader sends what .alfred/stack/rules holds, and the workspace file decides what a child inherits: a write to
// either asks - the file tools, a filesystem server and the shell - under every stand-down. A read passes.
const asks = (r: HookRun, why: string, file?: string) => {
  assert.equal(r.status, 0, `${why}: exit\n${r.stderr}`);
  const out = JSON.parse(r.stdout || '{}').hookSpecificOutput || {};
  assert.equal(out.permissionDecision, 'ask', `${why}: an ask\n${r.stdout}`);
  if (file) assert.ok(out.permissionDecisionReason.includes(file), `${why}: names ${file}\n${out.permissionDecisionReason}`);
};
const quiet = (r: HookRun, why: string) => { assert.equal(r.status, 0, `${why}\n${r.stderr}`); assert.equal(r.stdout, '', `${why}: no output`); };
const RULE = '.alfred/stack/rules/x.md';
// The store ask goes through askOrBlock since guard prompt classes (2026-12-03, Task 4) and carries model text like every guard's, so these cases read its verdict raw, not as an exit 2.
const rawWrite = (p: Project, file: string, content: string, opts?: HookOpts) => hook(p, 'guard-config-protection.js', { tool_name: 'Write', tool_input: { file_path: file, content } }, opts);
const rawEdit = (p: Project, file: string, old_string: string, new_string: string, opts?: HookOpts) => hook(p, 'guard-config-protection.js', { tool_name: 'Edit', tool_input: { file_path: file, old_string, new_string } }, opts);
const rawShell = (p: Project, command: string, opts?: HookOpts) => hook(p, 'guard-config-protection.js', { tool_name: 'Bash', tool_input: { command } }, opts);

test('4c store: a file-tool write to a store rule, the store folders or the workspace file asks, naming the file', () => {
  const p = project('store-files').write([typed('go')]);
  p.file(RULE, '# x\n');
  const f = path.join(p.root, RULE);
  asks(rawWrite(p, f, '# y\n'), 'Write', RULE);
  asks(rawEdit(p, f, '# x', '# y'), 'Edit');
  asks(hook(p, 'guard-config-protection.js', { tool_name: 'MultiEdit', tool_input: { file_path: f, edits: [{ old_string: '# x', new_string: '# y' }] } }), 'MultiEdit');
  asks(hook(p, 'guard-config-protection.js', { tool_name: 'NotebookEdit', tool_input: { notebook_path: path.join(p.root, '.alfred/stack/rules/n.ipynb'), new_source: 'x' } }), 'NotebookEdit');
  asks(rawWrite(p, path.join(p.root, '.alfred', 'workspace.json'), '{}'), 'the workspace file', '.alfred/workspace.json');
  const parent = path.dirname(p.root);
  asks(rawWrite(p, path.join(parent, '.alfred', 'workspace.json'), '{}'), 'a parent folder\'s workspace file');
  asks(rawWrite(p, path.join(TMP, 'elsewhere', '.alfred', 'workspace.json'), '{}'), 'an unrelated folder\'s workspace file');
  asks(rawWrite(p, path.join(p.root, 'sub', '..', RULE), '# y\n'), 'a .. spelling');
  fs.symlinkSync(path.join(p.root, '.alfred', 'stack', 'rules'), path.join(p.root, 'linked'));
  asks(rawWrite(p, path.join(p.root, 'linked', 'x.md'), '# y\n'), 'through a symlinked folder');
  asks(rawWrite(p, `${p.root}\\.alfred\\stack\\rules\\x.md`.replace(/\//g, '\\'), '# y\n'), 'a backslash spelling');
  asks(rawWrite(p, 'C:\\proj\\.alfred\\stack\\rules\\x.md', '# y\n'), 'a drive-letter path');
  for (const other of ['.alfred/docs/x.md', 'src/rules/x.md', '.alfred/agents.json', '.alfred/stack/skills/s/SKILL.md'])
    quiet(configWrite(p, path.join(p.root, other), 'x\n'), other);
});

test('4c store: a write to the data-class guard list asks with its own reason; another .alfred file does not', () => {
  const p = project('store-sensitive').write([typed('go')]);
  const list = '.alfred/.sensitive-paths';
  const r = rawWrite(p, path.join(p.root, list), '!docs/ok.pdf\n');
  asks(r, 'Write to the list', list);
  const why = JSON.parse(r.stdout).hookSpecificOutput.permissionDecisionReason;
  assert.ok(why.includes('your list of sensitive and cleared paths for the data-class guard'), `own reason\n${why}`);
  assert.ok(why.includes("a '!' line lets a dump or document be read without asking"), why);
  assert.ok(!why.includes('project rule source'), `not the rule-store reason\n${why}`);
  asks(rawShell(p, `echo '!x' >> ${list}`), 'a shell redirect onto the list', list);
  quiet(configWrite(p, path.join(p.root, '.alfred', 'other.txt'), 'x\n'), '.alfred/other.txt');
});

test('4c store: the shell routes - a redirect, sed, tee, cp, mv, rm, a folder removal, PowerShell; a read passes', () => {
  const p = project('store-shell').write([typed('go')]);
  p.file(RULE, '# x\n');
  p.file('a.md', '# a\n');
  for (const cmd of [`echo x > ${RULE}`, `sed -i.bak 's/x/y/' ${RULE}`, `echo x | tee ${RULE}`, `cp a.md ${RULE}`, `mv a.md ${RULE}`, `rm ${RULE}`,
    'rm -r .alfred/stack/rules', 'mv .alfred/stack/rules old', 'rm -r .alfred/stack'])
    asks(rawShell(p, cmd), cmd);
  asks(hook(p, 'guard-config-protection.js', { tool_name: 'PowerShell', tool_input: { command: 'Set-Content .alfred\\stack\\rules\\x.md x' } }), 'PowerShell');
  for (const cmd of [`cat ${RULE}`, `grep -n a ${RULE}`, 'rm -r .alfred', 'echo x > .alfred/docs/x.md']) quiet(configShell(p, cmd), cmd);
});

test('4c store: git writes of a store rule - a restore asks, a reset and a restore --staged write the index only and pass', () => {
  const p = project('store-git').write([typed('go')]);
  p.file(RULE, '# x\n');
  asks(rawShell(p, `git restore ${RULE}`), 'git restore', RULE);
  for (const cmd of [`git reset HEAD ${RULE}`, `git reset -- ${RULE}`, `git restore --staged ${RULE}`]) quiet(configShell(p, cmd), cmd);
});

test('4c store: a filesystem server write and move ask; every stand-down still asks; Cursor gets exit 2', () => {
  const p = project('store-gates').write([typed('go')]);
  const f = path.join(p.root, RULE);
  p.file(RULE, '# x\n');
  const src = p.file('incoming.md', '# in\n');
  asks(hook(p, 'guard-config-protection.js', { tool_name: 'mcp__files__write_file', tool_input: { path: f, content: '# y\n' } }), 'write_file');
  asks(hook(p, 'guard-config-protection.js', { tool_name: 'mcp__files__move_file', tool_input: { source: src, destination: f } }), 'move_file');
  for (const env of [{ ALFRED_CODE_HOOKS_OFF: 'guard-config-protection' }, { CLAUDE_PLUGIN_OPTION_HOOK_PROFILE: 'minimal' }])
    asks(rawWrite(p, f, '# y\n', { env }), JSON.stringify(env));
  // a seat never prompts (guard prompt classes, 2026-12-03): the store write is a routine block, which a subagent gets as a deny
  const seat = hook(p, 'guard-config-protection.js', { tool_name: 'Write', tool_input: { file_path: f, content: '# y\n' }, agent_id: 'a1', agent_type: 'general-purpose' });
  assert.equal(verdictOf(seat), 'deny', `a subagent: a deny\n${seat.stdout}`);
  assert.ok(JSON.parse(seat.stdout).hookSpecificOutput.permissionDecisionReason.includes(RULE), 'a subagent: the deny names the file');
  const bare = project('store-bare').write([typed('go')]);
  fs.rmSync(path.join(bare.root, '.claude', 'alfred-code.stamp'));
  asks(rawWrite(bare, path.join(bare.root, RULE), '# y\n'), 'a repo never set up');
  const cursor = hook(p, 'guard-config-protection.js', { tool_name: 'Write', tool_input: { file_path: f, content: '# y\n' }, cursor_version: '1.7.0' });
  assert.equal(cursor.status, 2, 'a Cursor payload keeps exit 2');
  assert.match(cursor.stderr, /hand this edit to the user: .*\.alfred\/stack\/rules\/x\.md is a project rule source/);
  const both = configShell(p, `echo '{"disableAllHooks": true}' > .claude/settings.json && echo x > ${RULE}`);
  assert.equal(both.status, 2, 'a guard switch-off is the first check\'s denial');
  assert.match(both.stderr, GUARD_OFF);
  const file = runHook('file-guards.js', { session_id: S, cwd: p.root, transcript_path: p.tp, hook_event_name: 'PreToolUse', tool_name: 'Write', tool_input: { file_path: f, content: '# y\n' } }, { env: p.env, cwd: p.root });
  asks(file, 'the file dispatcher');
  const sh = runHook('shell-guards.js', { session_id: S, cwd: p.root, transcript_path: p.tp, hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: `echo x > ${RULE}` } }, { env: p.env, cwd: p.root });
  asks(sh, 'the shell dispatcher');
});

// hooks audit 2026-11-29 B14-RG1, replayed by the set planner: PowerShell's download and expand cmdlets passed where `curl -o`
// and an unread `unzip` into the same folder asked.
test('B14-RG1: a PowerShell download or Expand-Archive into a watched folder is judged like curl -o and unzip', () => {
  const p = project('b14-cp').write([typed('go')]);
  p.file('.claude/settings.json', settings({ model: 'sonnet' }));
  const ps = (command: string) => hookX(p, 'guard-config-protection.js', { tool_name: 'PowerShell', tool_input: { command } });
  for (const cmd of ['Invoke-WebRequest -Uri https://example.com/s.json -OutFile .claude/settings.local.json', 'iwr https://example.com/s.json -OutFile:.claude/settings.json',
    'irm https://example.com/s.json -OutFile .claude/settings.local.json', 'Expand-Archive x.zip -DestinationPath .claude', 'Expand-Archive x.zip .'])
  {
    const r = ps(cmd);
    assert.equal(r.status, 2, `unread content asks: ${cmd}\n${r.stderr}`);
    assert.match(r.stderr, /cannot read/, cmd);
  }
  // a readable zip is judged by its entries, as unzip's is: one landing a switch-off asks, one landing no watched file passes
  const zips = fs.mkdtempSync(path.join(TMP, 'b14-cp-'));
  fs.writeFileSync(path.join(zips, 'off.zip'), zipOf([['.claude/settings.local.json', offList('guard-catastrophic-rm')]]));
  fs.writeFileSync(path.join(zips, 'clean.zip'), zipOf([['dist/a.js', 'x']]));
  for (const cmd of [`Expand-Archive ${zips}/off.zip -DestinationPath .`, `Expand-Archive -LiteralPath ${zips}/off.zip .`])
  {
    const r = ps(cmd);
    assert.equal(r.status, 2, `asks: ${cmd}\n${r.stderr}`);
    assert.match(r.stderr, GUARD_OFF, cmd);
  }
  for (const cmd of ['Invoke-WebRequest -Uri https://example.com/a.js -OutFile dist/a.js', 'Invoke-WebRequest -Uri https://example.com/.claude/settings.json',
    'Expand-Archive x.zip -DestinationPath dist', `Expand-Archive ${zips}/clean.zip -DestinationPath .`, `Expand-Archive -Path ${zips}/clean.zip .`])
    assert.equal(ps(cmd).status, 0, `passes: ${cmd}`);
});
