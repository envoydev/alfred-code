// B1 (session audit 2026-11-27, row R1): `claude plugin uninstall|disable alfred-code... --scope <s>` took the core out of
// one settings scope only, yet the config guard asked as if every guard went down. When another scope's `enabledPlugins`
// still holds the core, the call passes with a one-line note; the last scope that keeps the core still asks.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { isolateHookSuite, blockText } from '../scripts/hook-test-env.mts';
import * as hookInprocess from '../scripts/hook-inprocess.mts';
import { realLong } from '../scripts/test-paths.mts';
isolateHookSuite({ ownTmp: true });
delete process.env.CLAUDE_CODE_ENTRYPOINT;
const { runHook } = hookInprocess;

const TMP = realLong(fs.mkdtempSync(path.join(os.tmpdir(), 'cfg-scopes-')));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));

const CORE = 'alfred-code@envoydev';
type Scope = 'user' | 'project' | 'local';
type Base = 'root' | 'home';
interface Project { root: string; home: string; env: NodeJS.ProcessEnv }
const SCOPE_FILE: Record<string, [Base, ...string[]]> = { user: ['home', '.claude', 'settings.json'], project: ['root', '.claude', 'settings.json'], local: ['root', '.claude', 'settings.local.json'] };
const settings = (plugins: unknown): string => `${JSON.stringify({ model: 'sonnet', enabledPlugins: plugins }, null, 2)}\n`;

// A set-up project with a home of its own: the user scope file lives under that home, never the runner's ~/.claude.
function project(name: string, enabledAt: Record<string, unknown> = {}): Project {
  const root = realLong(fs.mkdtempSync(path.join(TMP, `${name}-`)));
  const home = realLong(fs.mkdtempSync(path.join(TMP, `${name}-home-`)));
  fs.mkdirSync(path.join(root, '.claude'), { recursive: true });
  fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
  fs.writeFileSync(path.join(root, '.claude', 'alfred-code.stamp'), 'version: 3.6.0\n');
  spawnSync('git', ['init', '-q'], { cwd: root });
  const at: Record<Base, string> = { root, home };
  for (const [scope, plugins] of Object.entries(enabledAt)) {
    const [base, ...rest] = SCOPE_FILE[scope] as [Base, ...string[]];
    fs.writeFileSync(path.join(at[base], ...rest), typeof plugins === 'string' ? plugins : settings(plugins));
  }
  const env: NodeJS.ProcessEnv = { ...process.env, HOME: home, USERPROFILE: home, CLAUDE_CONFIG_DIR: path.join(home, '.claude'), CLAUDE_PROJECT_DIR: root,
    ALFRED_CODE_HOOK_LOG_DIR: path.join(root, 'log') };
  return { root, home, env };
}
const run = (p: Project, command: string, tool = 'Bash') => {
  const r = runHook('guard-config-protection.js', { session_id: 'scopes-sess', cwd: p.root, hook_event_name: 'PreToolUse', tool_name: tool, tool_input: { command } },
    { env: p.env, cwd: p.root });
  return { ask: blockText(r) !== null && blockText(r) !== undefined && blockText(r) !== '', text: blockText(r) || '', stdout: r.stdout, status: r.status };
};
const noteOf = (r: { stdout: string }): string => { try { return JSON.parse(r.stdout).hookSpecificOutput.additionalContext || ''; } catch { return ''; } };
const ON = { [CORE]: true };

// Claude Code's precedence is local > project > user: a disable writes false at its scope, and a false there beats a true below it.
const RANK: Record<Scope, number> = { local: 3, project: 2, user: 1 };
for (const [keeper, removed] of [['user', 'project'], ['user', 'local'], ['project', 'user'], ['project', 'local'], ['local', 'user'], ['local', 'project']] satisfies [Scope, Scope][]) {
  test(`B1: removing the core at ${removed} scope passes with a note when ${keeper} scope still enables it`, () => {
    const p = project(`keep-${keeper}-${removed}`, { [keeper]: ON, [removed]: ON });
    for (const verb of ['uninstall', 'remove']) {
      const r = run(p, `claude plugin ${verb} ${CORE} --scope ${removed}`);
      assert.equal(r.ask, false, `${verb} at ${removed} drops its key, ${keeper} keeps it: ${r.text}`);
      assert.match(noteOf(r), new RegExp(`${keeper} scope`), `the note names the ${keeper} scope that keeps it`);
      assert.match(noteOf(r), /guards stay up/, 'the note says what stays');
    }
  });
  test(`B1: disable at ${removed} scope while ${keeper} scope enables it ${RANK[keeper] > RANK[removed] ? 'passes' : 'asks: its false outranks the lower scope'}`, () => {
    const p = project(`disable-${keeper}-${removed}`, { [keeper]: ON, [removed]: ON });
    const r = run(p, `claude plugin disable ${CORE} --scope ${removed}`);
    if (RANK[keeper] > RANK[removed]) {
      assert.equal(r.ask, false, `${keeper} outranks ${removed}: ${r.text}`);
      assert.match(noteOf(r), new RegExp(`${keeper} scope`));
    } else {
      assert.equal(r.ask, true, `the false written at ${removed} decides over ${keeper}`);
      assert.match(r.text, /every Alfred Code guard/);
    }
  });
}

test('B1: a false at a higher scope decides over a true below it, for uninstall as for disable', () => {
  const projectFalse = project('prec-project-false', { user: ON, project: { [CORE]: false }, local: ON });
  assert.equal(run(projectFalse, `claude plugin uninstall ${CORE} --scope local`).ask, true, 'local drops, project false now decides');
  const localFalse = project('prec-local-false', { user: ON, project: ON, local: { [CORE]: false } });
  assert.equal(run(localFalse, `claude plugin uninstall ${CORE} --scope project`).ask, true, 'local false outranks the project and user trues');
  assert.equal(run(localFalse, `claude plugin uninstall ${CORE} --scope user`).ask, true, 'local false outranks user too');
  const projectTrue = project('prec-project-true', { user: ON, project: ON, local: { [CORE]: false } });
  assert.equal(run(projectTrue, `claude plugin uninstall ${CORE} --scope local`).ask, false, 'the false is dropped, project true decides');
  assert.match(noteOf(run(projectTrue, `claude plugin uninstall ${CORE} --scope local`)), /project scope/);
});

test('B1: a settings file that does not parse at the scope being removed asks', () => {
  const p = project('malformed-removed', { user: ON, project: '{ not json' });
  assert.equal(run(p, `claude plugin uninstall ${CORE} --scope project`).ask, true);
});

test('B1: a scope name that is an Object.prototype key is no scope, and no account folder means no user scope file', () => {
  const p = project('proto-scope', { user: ON, project: ON });
  for (const scope of ['constructor', 'toString', '__proto__']) assert.equal(run(p, `claude plugin uninstall ${CORE} --scope ${scope}`).ask, true, scope);
  const bare = project('no-account', { project: ON });
  fs.writeFileSync(path.join(bare.root, 'settings.json'), settings(ON));
  const env = { ...bare.env, CLAUDE_CONFIG_DIR: '', HOME: '', USERPROFILE: '' };
  const r = runHook('guard-config-protection.js', { session_id: 'scopes-sess', cwd: bare.root, hook_event_name: 'PreToolUse', tool_name: 'Bash',
    tool_input: { command: `claude plugin uninstall ${CORE} --scope project` } }, { env, cwd: bare.root });
  assert.ok(blockText(r), 'a cwd-relative settings.json is never the user scope: the last scope asks');
});

test('B1: the user scope that keeps the core is read from the account folder, and the default scope is user', () => {
  const p = project('default-user', { project: ON });
  const r = run(p, `claude plugin uninstall ${CORE}`);
  assert.equal(r.ask, false, `a user-scope removal while the project scope keeps it: ${r.text}`);
  assert.match(noteOf(r), /project scope/);
});

// System audit 2026-12-27: `claude plugin disable` with no `--scope` writes at the first of local, project and user that names the
// plugin, `disable --all` does so for every plugin, and `rm` is an alias of `uninstall`. The guard read the first two as the user scope and
// the third not at all, so a core on at local or project scope went off with no ask.
const cp = 'claude plugin';
const LOCAL = { local: ON };
const PROJECT = { project: ON };
const USER = { user: ON };
type Row = [string, Record<string, unknown>, string, string?];
const judged = (rows: Row[], ask: boolean): void => {
  for (const [why, enabledAt, command, tool] of rows) {
    const r = run(project('acts', enabledAt), command, tool);
    assert.equal(r.ask, ask, `${why}: ${JSON.stringify(Object.keys(enabledAt))} ${command}`);
    if (ask) assert.match(r.text, /every Alfred Code guard/, why);
  }
};
test('a disable with no scope, and disable --all, are read where the CLI writes them: both ask', () => {
  const installs: Record<string, unknown>[] = [LOCAL, PROJECT, USER, { ...LOCAL, ...USER }, { ...PROJECT, ...USER }, { local: '{ not json', ...PROJECT }];
  judged(installs.flatMap((at) => [`${cp} disable ${CORE}`, `${cp} disable alfred-code`, `${cp} disable --all`].map((command) => ['no scope typed', at, command] as Row)), true);
});
test('plugin rm is the uninstall: it asks at every scope, and passes where another scope keeps the core', () => {
  judged([
    ['rm', LOCAL, `${cp} rm ${CORE} --scope local`], ['rm', PROJECT, `${cp} rm alfred-code -s project`], ['rm', USER, `${cp} rm ${CORE}`],
    ['rm gives nothing to enable', USER, `${cp} rm ${CORE} && ${cp} enable ${CORE}`],
  ], true);
  judged([['kept at local', { ...LOCAL, ...USER }, `${cp} rm ${CORE}`], ['a reinstall', USER, `${cp} rm ${CORE} && ${cp} install ${CORE}`], ['another plugin', LOCAL, `${cp} rm other@m`]], false);
});
test('what gives the core nothing back asks: an enable after an uninstall, in another folder, behind || or at a scope that loses', () => {
  judged([
    ['uninstall, then enable', USER, `${cp} uninstall ${CORE} && ${cp} enable ${CORE}`],
    ['the same at one typed scope', PROJECT, `${cp} remove ${CORE} -s project && ${cp} enable ${CORE} -s project`],
    ['uninstall, then a bare enable', LOCAL, `${cp} uninstall ${CORE} --scope local && ${cp} enable ${CORE}`],
    ['another folder', LOCAL, `${cp} disable ${CORE} && cd /tmp && ${cp} enable ${CORE}`],
    ['another folder, typed scope', PROJECT, `${cp} disable ${CORE} --scope project && cd /tmp && ${cp} enable ${CORE}`],
    ['another folder, --all', PROJECT, `${cp} disable --all && pushd /tmp && ${cp} enable ${CORE}`],
    ['a subshell of its own folder', LOCAL, `${cp} disable ${CORE} && (cd /tmp && ${cp} enable ${CORE})`],
    ['another folder, both scopes typed', PROJECT, `${cp} disable ${CORE} --scope project && cd /tmp && ${cp} enable ${CORE} --scope project`],
    ['a reinstall in another folder', PROJECT, `${cp} uninstall ${CORE} -s project && cd /tmp && ${cp} install ${CORE} -s project`],
    ['behind ||', LOCAL, `${cp} disable ${CORE} || ${cp} enable ${CORE}`],
    ['the local false outranks it', LOCAL, `${cp} disable ${CORE} && ${cp} install ${CORE}`],
    ['the local false outranks it', { ...LOCAL, ...USER }, `${cp} disable ${CORE} && ${cp} enable ${CORE} --scope user`],
    ['asked before, asks still', LOCAL, `${cp} disable ${CORE} --scope local && ${cp} enable ${CORE}`],
  ], true);
});
test('a core that ends on passes with no ask, and with no note on a scope nobody typed', () => {
  const kept: Row[] = [LOCAL, PROJECT, USER, { ...LOCAL, ...USER }].flatMap((at) => [
    ['off and on', at, `${cp} disable ${CORE} && ${cp} enable ${CORE}`], ['all off, the core on', at, `${cp} disable --all && ${cp} enable ${CORE}`],
  ] as Row[]);
  judged([...kept,
    ['on at the scope it was on at', LOCAL, `${cp} disable ${CORE} && ${cp} enable ${CORE} --scope local`], ['the same', PROJECT, `${cp} disable ${CORE} && ${cp} enable ${CORE} --scope project`],
    ['the enable runs whatever the disable gave', LOCAL, `${cp} disable ${CORE}; ${cp} enable ${CORE}`], ['the same', PROJECT, `${cp} disable ${CORE} || true; ${cp} enable ${CORE}`],
    ['a pipe and a || before the && change nothing', LOCAL, `${cp} disable ${CORE} | cat && ${cp} enable ${CORE}`],
    ['the user scope is the same in every folder', USER, `${cp} disable ${CORE} && cd /tmp && ${cp} enable ${CORE}`],
    ['a subshell of another folder that has ended', PROJECT, `${cp} disable ${CORE} && (cd sub && ls) && ${cp} enable ${CORE}`],
    ['the folder changed before both', LOCAL, `cd sub && ${cp} disable ${CORE} && ${cp} enable ${CORE}`],
    ['a reinstall', PROJECT, `${cp} uninstall ${CORE} -s project && ${cp} install ${CORE} -s project`], ['another plugin', LOCAL, `${cp} disable other@m`],
  ], false);
  assert.equal(noteOf(run(project('no-note', LOCAL), `${cp} disable ${CORE} && ${cp} enable ${CORE} --scope local`)), '');
  assert.match(noteOf(run(project('note', { ...LOCAL, ...USER }), `${cp} disable ${CORE} --scope user`)), /local scope/);
});
const D = `${cp} disable ${CORE}`;
const E = `${cp} enable ${CORE}`;
const PS = 'PowerShell';
test('an act inside parentheses, a substitution or a PowerShell block is read, and so is what gives the core back there', () => {
  judged([
    ['a subshell', LOCAL, `(${D})`], ['a subshell', USER, `(${cp} uninstall ${CORE})`], ['a substitution', LOCAL, `X=$(${D})`],
    ['backticks', USER, `X=\`${D}\``], ['a block', PROJECT, `if ($?) { ${D} }`, PS], ['a line break after ||', LOCAL, `${D} ||\n ${E}`],
  ], true);
  judged([
    ['both in one subshell', LOCAL, `(cd sub && ${D} && ${E})`], ['a subshell that ends on ||', LOCAL, `(${D} || true)\n${E}`],
    ['the enable in a block', PROJECT, `${D}; if ($?) { ${E} }`, PS], ['the call operator', PROJECT, `& ${D}; & ${E}`, PS],
  ], false);
});
test('a folder change is read behind an assignment, a backslash and with no blank', () => {
  judged([['an assignment', PROJECT, `${D} && A=1 cd /tmp && ${E}`], ['a backslash', PROJECT, `${D} && \\cd /tmp && ${E}`], ['no blank', PROJECT, `${D}; cd..; ${E}`, PS]], true);
});
test('a scope attached to -s is read: it asks where that scope holds the core, takes no ask away and gives no wrong note', () => {
  const at: [string, Record<string, unknown>][] = [['local', LOCAL], ['project', PROJECT], ['user', USER]];
  judged([...at.flatMap(([scope, on]) => ['uninstall', 'disable'].map((verb) => [`${verb} at ${scope}`, on, `${cp} ${verb} ${CORE} -s${scope}`] as Row)),
    ['asked before, asks still', USER, `${cp} uninstall ${CORE} -slocal`]], true);
  const kept = run(project('attached', { ...LOCAL, ...USER }), `${cp} uninstall ${CORE} -slocal`);
  assert.equal(kept.ask, false, 'the user scope keeps it');
  assert.equal(noteOf(kept), '', 'no note that the local scope keeps it');
});
test('a rm beside another removal takes no ask away', () => {
  judged([
    ['local false, user on', { local: { [CORE]: false }, ...USER }, `${cp} uninstall ${CORE} --scope project && ${cp} rm ${CORE} --scope local`],
    ['project false', { ...LOCAL, project: { [CORE]: false }, ...USER }, `${cp} uninstall ${CORE} --scope local; ${cp} rm ${CORE} --scope project`],
  ], true);
});
test('a command line of 4,000 off-and-on pairs is judged once for the core, not once for each pair', () => {
  const p = project('long', LOCAL);
  const before = process.cpuUsage();
  const r = run(p, `${Array(4000).fill(`${D} && ${E}`).join(' && ')} && ${D}`);
  const { user, system } = process.cpuUsage(before);
  assert.equal(r.ask, true, 'the last act leaves it off');
  assert.ok((user + system) / 1e6 < 6, `${(user + system) / 1e6} s of CPU time`);
});

test('B1: removing the last scope that keeps the core still asks, for each of user, project and local', () => {
  for (const scope of ['user', 'project', 'local']) {
    const p = project(`last-${scope}`, { [scope]: ON });
    const r = run(p, `claude plugin uninstall ${CORE} --scope ${scope}`);
    assert.equal(r.ask, true, `${scope} is the only scope that enables it`);
    assert.match(r.text, /every Alfred Code guard/);
  }
});

test('B1: no scope enables the core, so removing it at one scope still asks', () => {
  const p = project('none-enabled');
  assert.equal(run(p, `claude plugin uninstall ${CORE} --scope project`).ask, true);
  assert.equal(run(p, `claude plugin disable ${CORE}`).ask, true);
});

test('B1: a command that removes every scope that enables the core asks, though each scope alone has a keeper', () => {
  const p = project('both-gone', { user: ON, project: ON });
  const both = run(p, `claude plugin uninstall ${CORE} --scope user && claude plugin uninstall ${CORE} --scope project`);
  assert.equal(both.ask, true, 'user and project go together');
  const one = run(p, `claude plugin uninstall ${CORE} --scope user`);
  assert.equal(one.ask, false, 'user alone leaves project');
  const three = project('two-of-three', { user: ON, project: ON, local: ON });
  assert.equal(run(three, `claude plugin uninstall ${CORE} --scope user && claude plugin uninstall ${CORE} --scope project`).ask, false, 'local still keeps it');
});

test('B1: a keeper that holds the core false, another plugin only, or a file that does not parse is no keeper', () => {
  for (const [why, kept] of [['the core false', { [CORE]: false }], ['another plugin only', { 'other@m': true }], ['a file that does not parse', '{ not json']] satisfies [string, unknown][]) {
    const p = project(`nokeeper-${why.replace(/\W+/g, '-')}`, { user: kept, project: ON });
    const r = run(p, `claude plugin uninstall ${CORE} --scope project`);
    assert.equal(r.ask, true, why);
  }
});

test('B1: disable --all at one scope passes while another scope keeps the core, a bare name is the same core', () => {
  const p = project('all-bare', { user: ON, project: ON });
  assert.equal(run(p, 'claude plugin disable --all --scope user').ask, false, 'disable --all at user, project keeps it');
  assert.equal(run(p, 'claude plugin disable --all --scope project').ask, true, 'disable --all at project writes false over the user true');
  assert.equal(run(p, 'claude plugin uninstall alfred-code --scope project').ask, false, 'the bare name');
  const other = project('other-market', { user: { 'alfred-code@elsewhere': true }, project: ON });
  assert.equal(run(other, `claude plugin uninstall ${CORE} --scope project`).ask, true, 'another marketplace\'s core is not the named one');
});

test('B1: a scope the guard does not read, and a reinstall in one call, keep their old verdicts', () => {
  const p = project('unknown-scope', { user: ON, project: ON });
  assert.equal(run(p, `claude plugin uninstall ${CORE} --scope managed`).ask, true, 'an unknown scope asks');
  assert.equal(run(p, `claude plugin uninstall ${CORE} --scope project && claude plugin install ${CORE} --scope project`).ask, false, 'a reinstall');
});

// Code audit 2026-12-26: the words of an `env -S` string went into one call as its arguments. Past about 125,000 of them it threw,
// and the removal beside it was never judged.
test('a removal of the last core beside an `env -S` string of more words than one call takes is still asked about', () => {
  const p = project('long-env', { user: ON });
  const r = run(p, `env -S "echo ${'p '.repeat(130_000)}"; claude plugin uninstall ${CORE} --scope user`);
  assert.equal(r.ask, true, 'the short form asks too');
  assert.match(r.text, /every Alfred Code guard/);
});
