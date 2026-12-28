// The forge line at session and seat start: which forge the remote is, which forge CLIs are on PATH, which MCP servers
// are forge servers (by their launch command or URL, never their name) - facts the model maps each concept onto, so it
// never guesses the remote. No network.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { isolateHookSuite } from '../scripts/hook-test-env.mts';
isolateHookSuite();
const require = createRequire(import.meta.url);

type ForgeSession = typeof import('../stack/hooks/forge-session-command.mts');
interface TestEnv { PATH: string; HOME: string; CLAUDE_CONFIG_DIR: string; CLAUDE_PROJECT_DIR: string; [key: string]: string }
interface RunOptions { flag?: boolean; platform?: string; brew?: boolean; fail?: boolean; extraEnv?: Record<string, string> }

const HOOK = path.join(import.meta.dirname, '..', 'stack', 'hooks', 'forge-session.js');
const { profile, profileLine } = require(HOOK) as ForgeSession;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-session-'));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));

function repo(url: string | null): string {
  const dir = fs.mkdtempSync(path.join(TMP, 'repo-'));
  spawnSync('git', ['init', '-q', dir]);
  if (url) spawnSync('git', ['-C', dir, 'remote', 'add', 'origin', url]);
  return dir;
}
// An env with an empty account dir and an empty PATH dir, so the machine's own CLIs and servers never leak into a case.
function envFor(dir: string, extra: Record<string, string> = {}): TestEnv {
  const acct = fs.mkdtempSync(path.join(TMP, 'acct-'));
  const bin = fs.mkdtempSync(path.join(TMP, 'bin-'));
  return { PATH: bin, HOME: acct, CLAUDE_CONFIG_DIR: acct, CLAUDE_PROJECT_DIR: dir, ...extra };
}
const onPath = (env: TestEnv, name: string): void => {
  const file = path.join(env.PATH, process.platform === 'win32' ? `${name}.cmd` : name);
  fs.writeFileSync(file, process.platform === 'win32' ? '@echo off\r\n' : '#!/bin/sh\n');
  fs.chmodSync(file, 0o755);
};

test('github origin line', () => {
  const dir = repo('git@github.com:o/r.git');
  const p = profile(dir, envFor(dir));
  assert.strictEqual(p.kind, 'github');
  assert.strictEqual(p.host, 'github.com');
  assert.strictEqual(p.remote, 'origin');
  const line = profileLine(p);
  assert.match(line, /^Forge: github\.com \(github\), remote origin; /);
  assert.match(line, /CLIs on PATH: none; forge MCP servers: none\.$/);
});

test('self-hosted unknown', () => {
  const dir = repo('https://user@code.example.com/x.git');
  const p = profile(dir, envFor(dir));
  assert.strictEqual(p.kind, 'unknown');
  assert.strictEqual(p.host, 'code.example.com');
  assert.match(profileLine(p), /^Forge: code\.example\.com \(unknown\), remote origin;/);
});

test('a self-hosted GitLab and an Azure remote are read from the host', () => {
  const lab = repo('ssh://git@gitlab.corp.example:2222/g/r.git');
  assert.strictEqual(profile(lab, envFor(lab)).kind, 'gitlab');
  assert.strictEqual(profile(lab, envFor(lab)).host, 'gitlab.corp.example');
  const az = repo('https://org@dev.azure.com/org/proj/_git/r');
  assert.strictEqual(profile(az, envFor(az)).kind, 'azure');
});

test('no remote', () => {
  const dir = repo(null);
  const p = profile(dir, envFor(dir));
  assert.strictEqual(p.remote, null);
  assert.match(profileLine(p), /^Forge: no remote; CLIs on PATH: none; forge MCP servers: none\.$/);
});

test('mcp found by launch', () => {
  const dir = repo('git@gitlab.com:g/r.git');
  fs.writeFileSync(path.join(dir, '.mcp.json'), JSON.stringify({ mcpServers: {
    work: { command: 'npx', args: ['@zereight/mcp-gitlab'] },
    'My Odd.Server-1': { command: '/opt/homebrew/bin/glab', args: ['mcp', 'serve'] }, // glab's own stdio server (1.124.0)
    github: { command: 'npx', args: ['some-unrelated-server'] }, // the key alone never makes a forge server
    'alfred-navigation': { command: 'npx', args: ['github-mcp-server'] }, // a name is no exemption: the stack ships no server (2026-10-24)
  } }));
  const env = envFor(dir);
  fs.writeFileSync(path.join(env.CLAUDE_CONFIG_DIR, '.claude.json'), JSON.stringify({
    mcpServers: { hub: { type: 'http', url: 'https://api.githubcopilot.com/mcp/' } },
    projects: { [dir]: { mcpServers: { ado: { command: 'npx', args: ['-y', '@azure-devops/mcp', 'org'] } } } },
  }));
  assert.deepStrictEqual(profile(dir, env).mcp.sort(), ['My Odd.Server-1', 'ado', 'alfred-navigation', 'hub', 'work']);
});

// W4.7: Claude Code lists the .mcp.json servers of every folder above the cwd, so a child of a workspace sees its root's
// forge server - and the forge line names it. A root the child's record does not name, or holds no stamp, adds nothing.
function workspace(rootServers: Record<string, unknown> | null, { listed = true, stamp = true } = {}): { root: string, child: string } {
  const root = fs.mkdtempSync(path.join(TMP, 'ws-'));
  const child = path.join(root, 'api');
  fs.mkdirSync(path.join(child, '.alfred'), { recursive: true });
  fs.mkdirSync(path.join(root, '.alfred'), { recursive: true });
  spawnSync('git', ['init', '-q', child]);
  spawnSync('git', ['-C', child, 'remote', 'add', 'origin', 'git@gitlab.com:g/r.git']);
  fs.writeFileSync(path.join(child, '.alfred', 'workspace.json'), JSON.stringify({ parent: '..' }));
  fs.writeFileSync(path.join(root, '.alfred', 'workspace.json'), JSON.stringify({ children: listed ? ['api'] : [] }));
  if (stamp) { fs.mkdirSync(path.join(root, '.claude'), { recursive: true }); fs.writeFileSync(path.join(root, '.claude', 'alfred-code.stamp'), '{}'); }
  if (rootServers) fs.writeFileSync(path.join(root, '.mcp.json'), JSON.stringify({ mcpServers: rootServers }));
  return { root, child };
}
const FORGE_SERVER = { gitlab: { command: 'node', args: ['-e', '0', 'mcp-gitlab'] } };

test('W4.7: a child of a workspace lists the forge server its root names', () => {
  const { child } = workspace(FORGE_SERVER);
  const p = profile(child, envFor(child));
  assert.deepStrictEqual(p.mcp, ['gitlab']);
  assert.match(profileLine(p), /forge MCP servers: gitlab\.$/);
});

test('W4.7: the child own server and the root server are both listed, once each', () => {
  const { child } = workspace({ ...FORGE_SERVER, same: { command: 'npx', args: ['@zereight/mcp-gitlab'] } });
  fs.writeFileSync(path.join(child, '.mcp.json'), JSON.stringify({ mcpServers: { same: { command: 'npx', args: ['@zereight/mcp-gitlab'] }, own: { command: 'glab', args: ['mcp'] } } }));
  assert.deepStrictEqual(profile(child, envFor(child)).mcp.sort(), ['gitlab', 'own', 'same']);
});

test('a root that does not list the child, or holds no stamp, still gives its server: every ancestor folder is read', () => {
  for (const flags of [{ listed: false }, { stamp: false }]) {
    const { child } = workspace(FORGE_SERVER, flags);
    assert.deepStrictEqual(profile(child, envFor(child)).mcp, ['gitlab'], JSON.stringify(flags));
  }
});

// The ancestor walk: every folder above the cwd up to the filesystem root, each read once, names and launch words only.
test('an unlinked grandparent and parent both give a forge line, once each', () => {
  const top = fs.mkdtempSync(path.join(TMP, 'anc-'));
  const mid = path.join(top, 'mid');
  const dir = path.join(mid, 'proj');
  fs.mkdirSync(dir, { recursive: true });
  spawnSync('git', ['init', '-q', dir]);
  spawnSync('git', ['-C', dir, 'remote', 'add', 'origin', 'git@gitlab.com:g/r.git']);
  fs.writeFileSync(path.join(top, '.mcp.json'), JSON.stringify({ mcpServers: { far: { command: 'glab', args: ['mcp'] }, same: { url: 'https://api.githubcopilot.com/mcp/' } } }));
  fs.writeFileSync(path.join(mid, '.mcp.json'), JSON.stringify({ mcpServers: { near: { command: 'npx', args: ['@zereight/mcp-gitlab'] }, same: { url: 'https://api.githubcopilot.com/mcp/' }, other: { command: 'npx', args: ['unrelated'] } } }));
  const p = profile(dir, envFor(dir));
  assert.deepStrictEqual(p.mcp.sort(), ['far', 'near', 'same']);
  assert.match(profileLine(p), /forge MCP servers: far, near, same\.$/);
});

// The values below are plain marker words: the test needs a string no output may carry, not a credential shape.
test('an ancestor env or headers value is never printed', () => {
  const root = fs.mkdtempSync(path.join(TMP, 'sec-'));
  const dir = path.join(root, 'proj');
  fs.mkdirSync(dir, { recursive: true });
  spawnSync('git', ['init', '-q', dir]);
  fs.writeFileSync(path.join(root, '.mcp.json'), JSON.stringify({ mcpServers: {
    gl: { command: 'npx', args: ['@zereight/mcp-gitlab'], env: { SOME_SETTING: 'marker-env-value-one' } },
    hub: { url: 'https://api.githubcopilot.com/mcp/', headers: { 'X-Setting': 'marker-header-value-two' } },
  } }));
  const p = profile(dir, envFor(dir));
  assert.deepStrictEqual(p.mcp.sort(), ['gl', 'hub']);
  assert.doesNotMatch(JSON.stringify(p) + profileLine(p), /marker-env-value|marker-header-value/);
});

test('a garbage, empty or unreadable ancestor .mcp.json is skipped and the walk goes on', () => {
  const top = fs.mkdtempSync(path.join(TMP, 'skip-'));
  const a = path.join(top, 'a');
  const b = path.join(a, 'b');
  const dir = path.join(b, 'proj');
  fs.mkdirSync(dir, { recursive: true });
  spawnSync('git', ['init', '-q', dir]);
  fs.writeFileSync(path.join(top, '.mcp.json'), JSON.stringify({ mcpServers: { top: { command: 'glab', args: ['mcp'] } } }));
  fs.writeFileSync(path.join(a, '.mcp.json'), '{not json');
  fs.mkdirSync(path.join(b, '.mcp.json')); // a folder where the file should be: the read fails, never throws
  fs.writeFileSync(path.join(dir, '.mcp.json'), '[]');
  assert.deepStrictEqual(profile(dir, envFor(dir)).mcp, ['top']);
});

test('W4.7: a garbage root .mcp.json adds no server and no throw', () => {
  const { root, child } = workspace(null);
  fs.writeFileSync(path.join(root, '.mcp.json'), '{not json');
  assert.deepStrictEqual(profile(child, envFor(child)).mcp, []);
});

test('a CLI on PATH is listed', () => {
  const dir = repo('git@gitlab.com:g/r.git');
  const env = envFor(dir);
  onPath(env, 'glab');
  onPath(env, 'tea');
  assert.deepStrictEqual(profile(dir, env).clis, ['glab', 'tea']);
  assert.match(profileLine(profile(dir, env)), /CLIs on PATH: glab, tea;/);
});

test('garbage MCP configs read as no servers', () => {
  const dir = repo('git@github.com:o/r.git');
  fs.writeFileSync(path.join(dir, '.mcp.json'), '{not json');
  const env = envFor(dir);
  fs.writeFileSync(path.join(env.CLAUDE_CONFIG_DIR, '.claude.json'), '[]');
  assert.deepStrictEqual(profile(dir, env).mcp, []);
});

test('line length', () => {
  const p = { host: 'a-very-long-self-hosted-forge-host.internal.example.com', kind: 'unknown', remote: 'upstream-mirror',
    clis: ['gh', 'glab', 'az', 'tea', 'bb'], mcp: ['github-enterprise', 'gitlab-self-hosted', 'azure-devops-org', 'gitea-home', 'bitbucket-cloud', 'forgejo-home'] };
  const line = profileLine(p);
  assert.ok(line.length <= 200, `${line.length}: ${line}`);
  assert.match(line, /\+\d+ more/);
});

// --- the hook entry -------------------------------------------------------------------------------------------------
const runHook = (dir: string, payload: string | Record<string, unknown>, env: NodeJS.ProcessEnv) => spawnSync(process.execPath, [HOOK], {
  input: typeof payload === 'string' ? payload : JSON.stringify({ cwd: dir, session_id: 'fs-1', ...payload }),
  encoding: 'utf8', cwd: dir, env: { ...process.env, ...env },
});

test('the line reaches the session and every seat', () => {
  const dir = repo('git@github.com:o/r.git');
  const env = envFor(dir);
  for (const event of ['SessionStart', 'SubagentStart']) {
    const r = runHook(dir, { hook_event_name: event, source: 'startup', agent_id: event === 'SubagentStart' ? 'a1' : undefined }, { ...env, PATH: process.env.PATH });
    assert.strictEqual(r.status, 0, r.stderr);
    const out = JSON.parse(r.stdout).hookSpecificOutput;
    assert.strictEqual(out.hookEventName, event);
    assert.match(out.additionalContext, /^Forge: github\.com \(github\), remote origin;/);
  }
});

test('outside a git repo, and on garbage stdin, the hook is silent', () => {
  const plain = fs.mkdtempSync(path.join(TMP, 'plain-'));
  const r = runHook(plain, { hook_event_name: 'SessionStart' }, { ...envFor(plain), PATH: process.env.PATH });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(r.stdout, '');
  const g = runHook(plain, '{garbage', { ...envFor(plain), PATH: process.env.PATH });
  assert.strictEqual(g.status, 0);
  assert.strictEqual(g.stdout, '');
});

test('a malformed lexicon overlay is named to the user at start, once - the line still goes out', () => {
  const dir = repo('git@gitlab.com:o/r.git');
  fs.mkdirSync(path.join(dir, '.alfred'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.alfred', 'forge-lexicon.json'), '{ not json');
  const env = { ...envFor(dir), PATH: process.env.PATH };
  const start = JSON.parse(runHook(dir, { hook_event_name: 'SessionStart', source: 'startup' }, env).stdout);
  assert.match(start.systemMessage, /forge-lexicon\.json overlay at .* is not valid JSON .* ignored, the base vocabulary applies/);
  assert.match(start.hookSpecificOutput.additionalContext, /^Forge: gitlab\.com \(gitlab\)/);
  const sub = path.join(dir, 'web');
  fs.mkdirSync(sub);
  const below = JSON.parse(runHook(sub, { hook_event_name: 'SessionStart', source: 'startup' }, env).stdout);
  assert.strictEqual(below.systemMessage, start.systemMessage, 'a session in a folder below the root hears it too');
  const seat = JSON.parse(runHook(dir, { hook_event_name: 'SubagentStart', agent_id: 'a1' }, env).stdout);
  assert.strictEqual(seat.systemMessage, undefined);
  fs.writeFileSync(path.join(dir, '.alfred', 'forge-lexicon.json'), JSON.stringify({ verbs: { merge: ['ship'] } }));
  assert.strictEqual(JSON.parse(runHook(dir, { hook_event_name: 'SessionStart', source: 'startup' }, env).stdout).systemMessage, undefined);
});

test('R013: an overlay host kind teaches a self-hosted forge', () => {
  const dir = repo('https://git.acme.example/g/r.git');
  fs.mkdirSync(path.join(dir, '.alfred'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.alfred', 'forge-lexicon.json'), JSON.stringify({ hints: { kinds: { 'git.acme.example': 'gitlab', 'bad.example': 'nonsense' } } }));
  assert.strictEqual(profile(dir, envFor(dir)).kind, 'gitlab');
  const start = JSON.parse(runHook(dir, { hook_event_name: 'SessionStart', source: 'startup' }, { ...envFor(dir), PATH: process.env.PATH }).stdout);
  assert.match(start.systemMessage, /^Forge: the forge-lexicon\.json overlay at .* names keys the vocabulary does not read - ignored: hints\.kinds\.bad\.example \(not a known kind\)/);
  assert.match(start.hookSpecificOutput.additionalContext, /\(gitlab\)/);
});

// Complexity stage 1 B9: the act ledger and the ref watch left (0 fires in 442 sessions). The hook keeps its start line
// for init and every seat; a no-ledger install still wiring PostToolUse and Stop gets a silent no-op.
test('stage 1 B9: PostToolUse and Stop are no-ops; the start line has no ref watch', () => {
  const base = fs.mkdtempSync(path.join(TMP, 'b9-'));
  const remote = path.join(base, 'remote.git');
  spawnSync('git', ['init', '-q', '--bare', '-b', 'main', remote]);
  const dir = path.join(base, 'repo');
  spawnSync('git', ['clone', '-q', remote, dir]);
  const g = (...a: string[]) => spawnSync('git', ['-C', dir, '-c', 'user.email=t@example.com', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', ...a], { encoding: 'utf8' });
  fs.writeFileSync(path.join(dir, 'a.txt'), 'seed\n');
  g('add', '-A'); g('commit', '-qm', 'seed'); g('branch', '-M', 'main'); g('push', '-q', '-u', 'origin', 'main');
  fs.mkdirSync(path.join(dir, '.claude'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.claude', 'alfred-code.stamp'), 'version: test\n');
  const env = { ...envFor(dir), PATH: process.env.PATH, ALFRED_CODE_HOOKS_OFF: '' };
  const transcript = path.join(base, 't.jsonl');
  fs.writeFileSync(transcript, `${JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: 'tu1', name: 'Bash', input: { command: 'node build.js' } }] } })}\n`);
  for (const payload of [
    { hook_event_name: 'PostToolUse', session_id: 'b9', tool_name: 'Bash', tool_input: { command: 'git push' }, tool_use_id: 'tu1', tool_response: {} },
    { hook_event_name: 'Stop', session_id: 'b9', stop_hook_active: false, transcript_path: transcript },
  ]) {
    const r = runHook(dir, payload, env);
    assert.strictEqual(r.status, 0, r.stderr);
    assert.strictEqual(r.stdout, '', payload.hook_event_name);
  }
  const forgeState = path.join(dir, '.alfred', 'state', 'forge');
  const left = fs.existsSync(forgeState) ? fs.readdirSync(forgeState).filter((n) => /^(?:ACTS|REFS)-/.test(n)) : [];
  assert.deepStrictEqual(left, [], 'no act ledger, no ref snapshot');
  const start = runHook(dir, { hook_event_name: 'SessionStart', session_id: 'b9', source: 'startup' }, env);
  assert.strictEqual(start.status, 0, start.stderr);
  assert.strictEqual(start.stderr, '');
  const line = JSON.parse(start.stdout).hookSpecificOutput.additionalContext;
  assert.match(line, /^Forge: /);
  assert.doesNotMatch(line, /ref watch/);
  const hooksDir = path.join(import.meta.dirname, '..', 'stack', 'hooks');
  const naming = fs.readdirSync(hooksDir).filter((n) => /FORGE_WATCH|forge-session:watch/.test(fs.readFileSync(path.join(hooksDir, n), 'utf8')));
  assert.deepStrictEqual(naming, [], 'no hook reads the retired key or the watch part');
});

// --- the forge CLI: which one, and how it is installed (--forge-cli, init's ask, the prerequisite check) ------------
const { cliPlan } = require(HOOK) as ForgeSession;
test('the forge CLI plan follows the origin kind', () => {
  const lab = repo('git@gitlab.com:g/r.git');
  const p = profile(lab, envFor(lab));
  assert.deepStrictEqual(cliPlan(p, { platform: 'darwin', hasBrew: true }), { action: 'brew', cli: 'glab', formula: 'glab', after: null, how: 'https://gitlab.com/gitlab-org/cli' });
  const noBrew = cliPlan(p, { platform: 'darwin', hasBrew: false });
  assert.strictEqual(noBrew.action, 'manual');
  if (noBrew.action !== 'manual') throw new Error('unreachable');
  assert.match(noBrew.how, /install Homebrew, then brew install glab/);
  assert.deepStrictEqual(cliPlan(p, { platform: 'linux', hasBrew: false }), { action: 'manual', cli: 'glab', need: 'glab', how: 'install glab by hand: https://gitlab.com/gitlab-org/cli' });
  const az = repo('https://org@dev.azure.com/org/p/_git/r');
  const azPlan = cliPlan(profile(az, envFor(az)), { platform: 'darwin', hasBrew: true });
  assert.strictEqual(azPlan.action, 'brew');
  if (azPlan.action !== 'brew') throw new Error('unreachable');
  assert.deepStrictEqual(azPlan.after, ['az', 'extension', 'add', '--name', 'azure-devops']);
});

test('no CLI is planned for an unknown forge, one already on PATH, or no remote', () => {
  const odd = repo('https://code.example.com/x.git');
  assert.strictEqual(cliPlan(profile(odd, envFor(odd)), { platform: 'darwin', hasBrew: true }).action, 'none');
  const hub = repo('git@github.com:o/r.git');
  const env = envFor(hub);
  onPath(env, 'gh');
  assert.deepStrictEqual(cliPlan(profile(hub, env), { platform: 'darwin', hasBrew: true }), { action: 'present', cli: 'gh' });
  const none = repo(null);
  assert.strictEqual(cliPlan(profile(none, envFor(none)), { platform: 'darwin', hasBrew: true }).action, 'none');
});

// Review 2026-11-05 (#8): the plan reads the PROFILED project's vocabulary, as profile() does (R013) - never the overlay of
// the folder this process happens to run in.
test('R013 review: the CLI plan reads the overlay of the profiled project, not of the process folder', () => {
  // Only an overlay can name a CLI for a kind the base gives none (bitbucket) and that CLI's install line (OPEN_KEYS).
  const dir = repo('https://bitbucket.acme.example/g/r.git');
  fs.mkdirSync(path.join(dir, '.alfred'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.alfred', 'forge-lexicon.json'), JSON.stringify({ hints: { clis: { bitbucket: 'bbcli' }, install: { bbcli: { how: 'https://bitbucket.acme.example/tools/bbcli' } } } }));
  const env = envFor(dir);
  const p = profile(dir, env);
  assert.strictEqual(p.kind, 'bitbucket');
  assert.notStrictEqual(path.resolve(process.cwd()), path.resolve(dir), 'the test runs outside the profiled project');
  assert.deepStrictEqual(cliPlan(p, { platform: 'linux', hasBrew: false, env }), { action: 'manual', cli: 'bbcli', need: 'bbcli', how: 'install bbcli by hand: https://bitbucket.acme.example/tools/bbcli' });
  onPath(env, 'bbcli');
  assert.deepStrictEqual(cliPlan(profile(dir, env), { platform: 'linux', hasBrew: false, env }), { action: 'present', cli: 'bbcli' });
});

// The CLI runs git, so its PATH keeps the machine's dirs - minus any that hold a forge CLI this machine happens to have.
// A dropped dir's own git keeps its place through a link in a folder of its own: GitHub's Ubuntu runners keep gh and
// git side by side in /usr/bin, and dropping it left the hook no git at all.
const gitOnlyPath = (env: TestEnv): string => [env.PATH, ...String(process.env.PATH).split(path.delimiter).flatMap((d) => {
  const has = (n: string) => fs.existsSync(path.join(d, n)) || fs.existsSync(path.join(d, `${n}.exe`));
  if (!['gh', 'glab', 'tea', 'az'].some(has)) return [d];
  const git = ['git', 'git.exe'].map((n) => path.join(d, n)).find((f) => fs.existsSync(f));
  if (!git) return [];
  const own = fs.mkdtempSync(path.join(TMP, 'git-'));
  fs.symlinkSync(git, path.join(own, path.basename(git)));
  return [own];
})].join(path.delimiter);
test('init reads the profile and its ask condition from one call', () => {
  const lab = repo('git@gitlab.com:g/r.git');
  const env = envFor(lab);
  env.PATH = gitOnlyPath(env);
  const r = spawnSync(process.execPath, [HOOK, '--profile', lab], { encoding: 'utf8', env: { ...process.env, ...env } });
  assert.strictEqual(r.status, 0, r.stderr);
  const [line, ask] = r.stdout.trim().split('\n');
  assert.match(line ?? '', /^Forge: gitlab\.com \(gitlab\), remote origin;/);
  assert.strictEqual(ask, 'forge-cli: ask - glab is not on PATH and no forge MCP server is configured');
  fs.writeFileSync(path.join(lab, '.mcp.json'), JSON.stringify({ mcpServers: { work: { command: 'npx', args: ['@zereight/mcp-gitlab'] } } }));
  const r2 = spawnSync(process.execPath, [HOOK, '--profile', lab], { encoding: 'utf8', env: { ...process.env, ...env } });
  assert.strictEqual(r2.stdout.trim().split('\n')[1], 'forge-cli: no ask - the forge MCP server work is configured');
  const odd = repo('https://code.example.com/x.git');
  const r3 = spawnSync(process.execPath, [HOOK, '--profile', odd], { encoding: 'utf8', env: { ...process.env, ...envFor(odd), PATH: env.PATH } });
  assert.strictEqual(r3.stdout.trim().split('\n')[1], 'forge-cli: no ask - no CLI is known for an unknown forge');
});

test('--forge-cli installs the forge CLI with Homebrew, or names how', () => {
  const { forgeCliStep } = require(path.join(import.meta.dirname, '..', 'scripts', 'install', 'alfred-code-command.mts')) as typeof import('../scripts/install/alfred-code-command.mts');
  const run = (dir: string, { flag = true, platform = 'darwin', brew = true, fail = false, extraEnv = {} }: RunOptions = {}) => {
    const calls: string[][] = [], logs: string[] = [], notes: string[] = [];
    const ctx = { args: { forgeCli: flag }, projectRoot: dir, env: { ...envFor(dir), ...extraEnv }, log: (s: string) => logs.push(s), note: (s: string) => notes.push(s),
      rt: { platform, which: (c: string) => c === 'brew' && brew, execCommand: (bin: string, argv: string[]) => { calls.push([bin, ...argv]); if (fail) throw new Error('Command failed: brew\nno network'); return ''; } } };
    forgeCliStep(ctx);
    return { calls, logs, notes };
  };
  const lab = repo('git@gitlab.com:g/r.git');
  assert.deepStrictEqual(run(lab, { flag: false }), { calls: [], logs: [], notes: [] }, 'no flag, nothing');
  const r = run(lab);
  assert.deepStrictEqual(r.calls, [['brew', 'install', 'glab']]);
  assert.deepStrictEqual(r.logs, ['  forge CLI: glab installed (brew install glab)']);
  const az = repo('https://org@dev.azure.com/org/p/_git/r');
  assert.deepStrictEqual(run(az).calls, [['brew', 'install', 'azure-cli'], ['az', 'extension', 'add', '--name', 'azure-devops']]);
  assert.deepStrictEqual(run(lab, { platform: 'linux', brew: false }).notes, ['forge CLI: install glab by hand: https://gitlab.com/gitlab-org/cli']);
  assert.match(run(lab, { fail: true }).notes[0] ?? '', /^forge CLI: brew install glab failed \(Command failed: brew\) - https:\/\/gitlab\.com/);
  assert.deepStrictEqual(run(repo('https://code.example.com/x.git')).calls, [], 'no CLI known, nothing run');
});

// B72-8 (audit 2026-12-04): a hook copy with no forge.mts beside it says so in one line, where the installer's --forge-cli
// note reads it, in place of a null-read TypeError.
test('profile on a hook copy with no forge.mts beside it throws "forge.mts is not beside this hook"', () => {
  const dir = fs.mkdtempSync(path.join(TMP, 'noforge-'));
  fs.copyFileSync(path.join(import.meta.dirname, '..', 'stack', 'hooks', 'forge-session-command.mts'), path.join(dir, 'forge-session-command.mts'));
  const script = `const m = require(${JSON.stringify(path.join(dir, 'forge-session-command.mts'))}); try { m.profile(process.cwd(), {}); console.log('no throw'); } catch (e) { console.log(e.message); }`;
  const r = spawnSync(process.execPath, ['-e', script], { cwd: dir, encoding: 'utf8' });
  assert.strictEqual(r.stdout.trim(), 'forge.mts is not beside this hook', r.stderr);
});
