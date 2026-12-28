// hud-statusline.js - /alfred-code:init's claude-hud item: the ACCOUNT statusLine claude-hud 0.8.0's
// own setup writes for a Node runtime, plus the claude-hud row of meta/plugin-settings.json (the
// Compact layout among it), add-only. Every case runs against a throwaway account dir.
import test from 'node:test';
import assert from 'node:assert';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import * as hud from '../scripts/hud-statusline-command.mts';
// This machine's own plugins root, read before the delete below: the PL7 version check reads its cache.
import { pluginsRoot } from '../stack/skills/capture-preferences/scripts/plugins-root.mts';
import { hudAccount } from './hud-statusline-fixture.mts';
import type { AccountOptions } from './hud-statusline-fixture.mts';

const { SHAPES, LAUNCHER, fill, planHud, applyHud, resolveConfigDir, nodeOnPath } = hud;

const SCRIPT = path.join(import.meta.dirname, '..', 'scripts', 'hud-statusline.js');
const MACHINE_PLUGINS = pluginsRoot(process.env);
// A moved plugins root in the developer's shell would move every throwaway account's cache; the cases that test it set it.
delete process.env.CLAUDE_CODE_PLUGIN_CACHE_DIR;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'hud-statusline-'));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));

let seq = 0;
// A throwaway account dir under this suite's TMP: claude-hud registered and cached at each version, and a settings.json when given.
const account = (options: AccountOptions = {}): string => hudAccount(TMP, options);
// The files the cases read back: the account's settings.json, claude-hud's own config and the plugin registry.
interface SettingsFile { model?: string; statusLine: { type: string; command: string; refreshInterval?: number; padding?: number }; enabledPlugins: Record<string, boolean> }
interface HudConfigFile { lineLayout: string; showSeparators: boolean; display: { showCost: boolean }; [key: string]: unknown }
interface RegistryFile { plugins: Record<string, unknown> }
const read = <T = SettingsFile,>(dir: string, file: string): T => JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8')) as T;
const hudConfig = (dir: string): HudConfigFile => read<HudConfigFile>(dir, path.join('plugins', 'claude-hud', 'config.json'));
const NODE = process.execPath;
// The last line of a run's output, which a case reads.
const lastLine = (lines: string[]): string =>
{
    const last = lines[lines.length - 1];
    assert.ok(last !== undefined);
    return last;
};
const run = (dir: string, opts: Partial<hud.PlanOptions> = {}) => applyHud(planHud({ configDir: dir, platform: 'darwin', runtime: NODE, ...opts }));
const baks = (dir: string) => fs.readdirSync(dir).filter((n) => n.startsWith('settings.json.bak.')).sort();

const WIN_NODE = 'C:\\Program Files\\nodejs\\node.exe';
const CMD_EXE = 'C:\\Windows\\System32\\cmd.exe';
const WIN_ENV = { SystemRoot: 'C:\\Windows' };
// A mocked Windows disk: the paths named (compared with backslashes), plus the real files a case wrote
// under TMP (a launcher) - never the machine's own, so a Windows runner's real Git Bash stays out.
const winDisk = (...present: string[]) => (p: string): boolean => present.includes(String(p).replace(/\//g, '\\')) || (String(p).startsWith(TMP) && fs.existsSync(p));
const cmdLine = (node: string, wrapper: string): string => `${CMD_EXE} /d /s /c ""${node}" "${wrapper}""`;

// The exact 0.8.0 text (commands/setup.md:199), pinned here independently of the script's own copy.
const SORT_V_FOR = (rt: string): string => 'cols=${COLUMNS:-}; case "$cols" in ""|*[!0-9]*) cols=$(stty size 2>/dev/null </dev/tty | awk \'{print $2}\');; esac; '
    + 'case "$cols" in ""|*[!0-9]*) cols=120;; esac; export COLUMNS=$(( cols > 4 ? cols - 4 : 1 )); '
    + 'plugin_dir=$(ls -1d "${CLAUDE_CONFIG_DIR:-$HOME/.claude}"/plugins/cache/*/claude-hud/*/ 2>/dev/null | sort -V | tail -1); '
    + `exec "${rt}" "\${plugin_dir}dist/index.js"`;
// What this script writes (audit 2026-11-03 PL-05): the same line, its cache glob under the plugins root Claude Code uses -
// CLAUDE_CODE_PLUGIN_CACHE_DIR, else <account>/plugins.
const SORT_V_ROOT_FOR = (rt: string): string => SORT_V_FOR(rt).replace('"${CLAUDE_CONFIG_DIR:-$HOME/.claude}"/plugins/cache/',
    '"${CLAUDE_CODE_PLUGIN_CACHE_DIR:-${CLAUDE_CONFIG_DIR:-$HOME/.claude}/plugins}"/cache/');

test('macOS / Linux: no statusLine - the 0.8.0 Node shape is written (sort -V glob under the plugins root, COLUMNS exported, exec, no bash -c), then the hud row', () =>
{
    const dir = account({ settings: { model: 'opus' } });
    const res = run(dir);
    const s = read(dir, 'settings.json');
    assert.strictEqual(s.statusLine.type, 'command');
    assert.strictEqual(s.statusLine.command, SORT_V_ROOT_FOR(NODE), 'the setup.md:199 shape, node absolute, the root resolved');
    assert.notStrictEqual(SORT_V_ROOT_FOR(NODE), SORT_V_FOR(NODE));
    assert.ok(!/^bash -c/.test(s.statusLine.command) && !/bun|powershell/i.test(s.statusLine.command));
    assert.strictEqual(s.statusLine.refreshInterval, 5, 'the row\'s settings.json target lands once the block exists');
    assert.strictEqual(s.model, 'opus', 'the rest of the account settings is untouched');
    const c = hudConfig(dir);
    assert.strictEqual(c.lineLayout, 'compact');
    assert.strictEqual(c.showSeparators, false);
    assert.strictEqual(c.display.showCost, true, 'the whole claude-hud row, not only the layout');
    assert.ok(res.lines.includes('hud: statusLine written - claude-hud\'s own shape for this platform'), res.lines.join('\n'));
    assert.match(lastLine(res.lines), /^hud-statusline: \d+ change\(s\)$/);
    assert.strictEqual(fill(SHAPES.sortV, { RUNTIME_PATH: NODE, SOURCE: 'dist/index.js' }), SORT_V_FOR(NODE));
    assert.strictEqual(fill(SHAPES.sortVRoot, { RUNTIME_PATH: NODE, SOURCE: 'dist/index.js' }), SORT_V_ROOT_FOR(NODE));
});

test('a re-run changes nothing: both files byte-identical, the plan reports no change', () =>
{
    const dir = account();
    run(dir);
    const before = [fs.readFileSync(path.join(dir, 'settings.json'), 'utf8'), fs.readFileSync(path.join(dir, 'plugins', 'claude-hud', 'config.json'), 'utf8')];
    const plan = planHud({ configDir: dir, platform: 'darwin', runtime: NODE });
    assert.strictEqual(plan.statusLine.state, 'current');
    assert.strictEqual(plan.changes, 0);
    const res = applyHud(plan);
    assert.ok(res.lines.includes('hud: statusLine current - left as it is'));
    assert.match(lastLine(res.lines), /^hud-statusline: 0 change\(s\)$/);
    assert.deepStrictEqual([fs.readFileSync(path.join(dir, 'settings.json'), 'utf8'), fs.readFileSync(path.join(dir, 'plugins', 'claude-hud', 'config.json'), 'utf8')], before);
});

test('Windows (mocked platform): statusline.mjs under <account>/plugins/claude-hud, run through the absolute cmd.exe - no PowerShell, no Bun', () =>
{
    const dir = account();
    const nodeExe = WIN_NODE;
    const cmdExe = CMD_EXE;
    const exists = winDisk(cmdExe, nodeExe);
    const plan = planHud({ configDir: dir, platform: 'win32', runtime: nodeExe, env: { SystemRoot: 'C:\\Windows' }, exists });
    const res = applyHud(plan);
    const wrapper = path.win32.join(dir, 'plugins', 'claude-hud', 'statusline.mjs');
    const s = read(dir, 'settings.json');
    // commands/setup.md:369 + :375-377 - `{CMD_PATH} /d /s /c ""{RUNTIME_PATH}" "{WRAPPER_PATH}""`.
    assert.strictEqual(s.statusLine.command, `${cmdExe} /d /s /c ""${nodeExe}" "${wrapper}""`);
    assert.ok(!/powershell|pwsh|bun|\.ps1/i.test(s.statusLine.command));
    assert.strictEqual(fs.readFileSync(path.join(dir, 'plugins', 'claude-hud', 'statusline.mjs'), 'utf8'), LAUNCHER, 'the setup.md:237-293 launcher, as written');
    assert.ok(res.lines.some((l) => /^hud: launcher written - .*statusline\.mjs$/.test(l)), res.lines.join('\n'));
    // Re-run on the same platform: current, nothing written.
    const again = planHud({ configDir: dir, platform: 'win32', runtime: nodeExe, env: { SystemRoot: 'C:\\Windows' }, exists });
    assert.strictEqual(again.statusLine.state, 'current');
    assert.strictEqual(again.changes, 0);
    // No cmd.exe at SystemRoot: the bare name, setup.md:376's own fallback.
    const bare = planHud({ configDir: account(), platform: 'win32', runtime: nodeExe, env: { SystemRoot: 'D:\\Nowhere' }, exists: (p) => p === nodeExe });
    assert.match(bare.statusLine.command, /^cmd\.exe \/d \/s \/c ""/);
});

test('Windows: a claude-hud line of another shape is stale - the old PowerShell wrapper, the macOS awk form, a missing launcher', () =>
{
    const nodeExe = WIN_NODE;
    const exists = winDisk(nodeExe);
    const opts: Partial<hud.PlanOptions> = { platform: 'win32', runtime: nodeExe, env: WIN_ENV, exists };
    const ps1 = account({ settings: { statusLine: { type: 'command', command: 'powershell -NoProfile -File C:\\Users\\u\\.claude\\plugins\\claude-hud\\statusline.ps1', refreshInterval: 3 } } });
    assert.strictEqual(planHud({ configDir: ps1, ...opts }).statusLine.state, 'stale');
    applyHud(planHud({ configDir: ps1, ...opts }));
    const s = read(ps1, 'settings.json');
    assert.match(s.statusLine.command, /cmd\.exe \/d \/s \/c ""/);
    assert.strictEqual(s.statusLine.refreshInterval, 3, 'the user\'s own interval survives a refresh');
    const awk = account({ settings: { statusLine: { type: 'command', command: fill(SHAPES.awkNode, { RUNTIME_PATH: nodeExe, SOURCE: 'dist/index.js' }) } } });
    assert.strictEqual(planHud({ configDir: awk, ...opts }).statusLine.state, 'stale', 'setup.md:194 - the awk form breaks on Windows');
    // The cmd.exe line is current only while its launcher is on disk.
    const gone = account();
    applyHud(planHud({ configDir: gone, ...opts }));
    fs.rmSync(path.join(gone, 'plugins', 'claude-hud', 'statusline.mjs'));
    assert.strictEqual(planHud({ configDir: gone, ...opts }).statusLine.state, 'stale');
});

// E-batch m2: a launcher this repo wrote in an older release is rewritten with the current one; a launcher of anyone
// else's - claude-hud's own install copies its statusline.mjs to the same path - is kept (PL-10's one writer per file).
test('m2: an older launcher of ours is rewritten; a foreign one is kept', () =>
{
    const sha = (t: Buffer | string): string => crypto.createHash('sha256').update(t).digest('hex');
    const OLD = fs.readFileSync(path.join(import.meta.dirname, '..', 'scripts', 'fixtures', 'hud-launcher-1.0.0.txt'));
    assert.ok(hud.OWN_LAUNCHER_SHAS.has(sha(OLD)), 'the 1.0.0 launcher is one of ours');
    assert.ok(hud.OWN_LAUNCHER_SHAS.has(sha(LAUNCHER)), 'the current launcher is listed - a new text adds its sha');
    const opts: Partial<hud.PlanOptions> = { platform: 'win32', runtime: WIN_NODE, env: WIN_ENV, exists: winDisk(WIN_NODE) };
    const stale = { statusLine: { type: 'command', command: 'powershell -NoProfile -File C:\\Users\\u\\.claude\\plugins\\claude-hud\\statusline.ps1' } };
    const at = (dir: string): string => path.join(dir, 'plugins', 'claude-hud', 'statusline.mjs');
    const ours = account({ settings: stale });
    fs.mkdirSync(path.dirname(at(ours)), { recursive: true });
    fs.writeFileSync(at(ours), OLD);
    const plan = planHud({ configDir: ours, ...opts });
    assert.strictEqual(plan.writesLauncher, true);
    const res = applyHud(plan);
    assert.strictEqual(fs.readFileSync(at(ours), 'utf8'), LAUNCHER, 'rewritten with the current text');
    assert.ok(res.lines.some((l) => /^hud: launcher refreshed - .*statusline\.mjs/.test(l)), res.lines.join('\n'));
    const foreign = account({ settings: stale });
    fs.mkdirSync(path.dirname(at(foreign)), { recursive: true });
    fs.writeFileSync(at(foreign), '// claude-hud 0.15.0 scripts/statusline.mjs\nimport "./hud.mjs";\n');
    const fres = applyHud(planHud({ configDir: foreign, ...opts }));
    assert.strictEqual(fs.readFileSync(at(foreign), 'utf8'), '// claude-hud 0.15.0 scripts/statusline.mjs\nimport "./hud.mjs";\n', 'kept byte for byte');
    assert.ok(fres.lines.some((l) => /^hud: launcher kept - /.test(l)), fres.lines.join('\n'));
    // the current launcher under a stale line is left as it is, and a re-run changes nothing
    const current = account({ settings: stale });
    fs.mkdirSync(path.dirname(at(current)), { recursive: true });
    fs.writeFileSync(at(current), LAUNCHER);
    const cplan = planHud({ configDir: current, ...opts });
    assert.strictEqual(cplan.writesLauncher, false);
    applyHud(cplan);
    assert.strictEqual(planHud({ configDir: ours, ...opts }).changes, 0, 'the refreshed account is current');
    // an unreadable launcher path (a folder there) is no launcher of ours
    const odd = account({ settings: stale });
    fs.mkdirSync(at(odd), { recursive: true });
    assert.strictEqual(planHud({ configDir: odd, ...opts }).writesLauncher, false);
});

test('a statusLine that is not claude-hud\'s is kept, reported with claude-hud\'s own setup route, and given no refresh interval', () =>
{
    const mine = { type: 'command', command: '~/.claude/statusline.sh', padding: 1 };
    const dir = account({ settings: { statusLine: mine } });
    const plan = planHud({ configDir: dir, platform: 'darwin', runtime: NODE });
    assert.strictEqual(plan.statusLine.state, 'foreign');
    assert.strictEqual(plan.statusLine.label, 'statusline script', 'setup.md:478-485 classification');
    const res = applyHud(plan);
    assert.deepStrictEqual(read(dir, 'settings.json').statusLine, mine, 'kept byte for byte - no refreshInterval invented on someone else\'s line');
    const kept = res.lines.find((l) => l.startsWith('hud: statusLine kept'));
    assert.ok(kept !== undefined);
    assert.match(kept, /not claude-hud's \(source: statusline script\); \/claude-hud:setup replaces it/);
    assert.ok(!kept.includes('statusline.sh'), 'the command itself is never printed - it may carry a token');
    assert.strictEqual(hudConfig(dir).lineLayout, 'compact', 'the layout still lands - it is the hud\'s own file');
    // The other upstream labels.
    const label = (command: string) => planHud({ configDir: account({ settings: { statusLine: { type: 'command', command } } }), platform: 'darwin', runtime: NODE }).statusLine.label;
    assert.strictEqual(label('npx ccstatusline'), 'cc-statusline');
    assert.strictEqual(label('claude-pace --x'), 'claude-pace');
    assert.strictEqual(label('echo hi'), 'custom');
    // Audit 2026-11-03 PL-02: claude-hud 0.15.0 drops /claude-hud:setup and /claude-hud:configure for one skill, `hud`
    // (CHANGELOG 0.15.0), a plugin skill namespaced /claude-hud:hud (code.claude.com/docs/en/skills) - the route named
    // follows the newest cached version, /claude-hud:setup before it.
    // The row already applied, so the plan's item is the skip that names the route.
    const config = { lineLayout: 'compact', showSeparators: false, gitStatus: { showAheadBehind: true, showFileStats: true },
        display: { showConfigCounts: true, showSkills: true, showMcp: true, showAgents: true, showTools: true, showCost: true, showEffortLevel: true, showPromptCache: true } };
    const now = account({ versions: ['0.12.1', '0.15.0'], settings: { statusLine: mine }, config });
    const p15 = planHud({ configDir: now, platform: 'darwin', runtime: NODE });
    assert.strictEqual(p15.item.detail, 'the account statusLine is not claude-hud\'s (source: statusline script) - kept; /claude-hud:hud replaces it');
    assert.ok(applyHud(p15).lines.includes('hud: statusLine kept - it is not claude-hud\'s (source: statusline script); /claude-hud:hud replaces it, backing yours up first'));
    const p12 = planHud({ configDir: account({ versions: ['0.12.1'], settings: { statusLine: mine }, config }), platform: 'darwin', runtime: NODE });
    assert.ok(p12.item.detail !== null);
    assert.match(p12.item.detail, /- kept; \/claude-hud:setup replaces it$/);
});

test('a stale claude-hud line is refreshed, its other keys kept; claude-hud\'s own current shapes are left as they are', () =>
{
    const pinned = account({ settings: { statusLine: { type: 'command', command: 'node ~/.claude/plugins/cache/claude-hud/claude-hud/0.5.0/dist/index.js', refreshInterval: 10, padding: 2 } } });
    const plan = planHud({ configDir: pinned, platform: 'linux', runtime: NODE });
    assert.strictEqual(plan.statusLine.state, 'stale');
    const res = applyHud(plan);
    const s = read(pinned, 'settings.json').statusLine;
    assert.strictEqual(s.command, SORT_V_ROOT_FOR(NODE));
    assert.strictEqual(s.refreshInterval, 10, 'add-only: the user\'s interval stays');
    assert.strictEqual(s.padding, 2);
    assert.ok(res.lines.includes('hud: statusLine refreshed - the claude-hud line had a stale shape; its other keys kept'));

    // What /claude-hud:setup itself writes on macOS / Linux (setup.md:180 bun, :185 node) is current.
    const bun = path.join(TMP, 'fake-bun');
    fs.writeFileSync(bun, '');
    for (const command of [fill(SHAPES.awkNode, { RUNTIME_PATH: NODE, SOURCE: 'dist/index.js' }), fill(SHAPES.awkBun, { RUNTIME_PATH: bun, SOURCE: 'src/index.ts' })])
    {
        const dir = account({ settings: { statusLine: { type: 'command', command } } });
        const p = planHud({ configDir: dir, platform: 'darwin', runtime: NODE });
        assert.strictEqual(p.statusLine.state, 'current', command.slice(-60));
        applyHud(p);
        assert.strictEqual(read(dir, 'settings.json').statusLine.command, command, 'left as it is');
    }
    // A current shape whose runtime is gone (a node the user uninstalled) cannot run: stale.
    const dead = account({ settings: { statusLine: { type: 'command', command: SORT_V_FOR('/nowhere/bin/node') } } });
    assert.strictEqual(planHud({ configDir: dead, platform: 'darwin', runtime: NODE }).statusLine.state, 'stale');
});

test('claude-hud absent or switched off: one skip line, nothing written', () =>
{
    for (const [dir, why] of ([
        [account({ registry: false }), /claude-hud is not installed/],
        [account({ versions: [], registry: true }), /claude-hud is not installed/],
        [account({ enabled: false }), /claude-hud is switched off/],
    ] as [string, RegExp][]))
    {
        const before = fs.existsSync(path.join(dir, 'settings.json')) ? fs.readFileSync(path.join(dir, 'settings.json'), 'utf8') : null;
        const plan = planHud({ configDir: dir, platform: 'darwin', runtime: NODE });
        assert.strictEqual(plan.install.ok, false);
        const res = applyHud(plan);
        assert.strictEqual(res.lines.length, 1, res.lines.join('\n'));
        const [skipLine] = res.lines;
        assert.ok(skipLine !== undefined);
        assert.match(skipLine, /^hud: skipped - /);
        assert.match(skipLine, why);
        assert.strictEqual(fs.existsSync(path.join(dir, 'settings.json')) ? fs.readFileSync(path.join(dir, 'settings.json'), 'utf8') : null, before);
        assert.ok(!fs.existsSync(path.join(dir, 'plugins', 'claude-hud', 'config.json')));
    }
});

test('Claude Code left out (ALFRED_CODE_AGENTS=cursor): the hud skips with the shared wording and nothing is written, through the plan and the CLI', () =>
{
    const dir = account();
    const root = fs.mkdtempSync(path.join(TMP, 'proj-'));
    fs.mkdirSync(path.join(root, '.alfred'), { recursive: true });
    fs.writeFileSync(path.join(root, '.alfred', '.variables'), 'ALFRED_CODE_AGENTS=cursor\n');
    const plan = planHud({ configDir: dir, project: root, platform: 'darwin', runtime: NODE });
    assert.deepStrictEqual(plan.item, { state: 'skip', detail: 'Claude Code is not served here (ALFRED_CODE_AGENTS)' });
    assert.strictEqual(plan.changes, 0);
    assert.deepStrictEqual(applyHud(plan).lines, ['hud: skipped - Claude Code is not served here (ALFRED_CODE_AGENTS)']);
    const r = spawnSync(process.execPath, [SCRIPT, '--config-dir', dir, '--project', root], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: path.join(TMP, 'home') } });
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /^hud: skipped - Claude Code is not served here/);
    assert.ok(!fs.existsSync(path.join(dir, 'settings.json')), 'no statusLine written');
    assert.ok(!fs.existsSync(path.join(dir, 'plugins', 'claude-hud', 'config.json')));
    // Both agents, and no project at all, plan the write as before.
    fs.writeFileSync(path.join(root, '.alfred', '.variables'), 'ALFRED_CODE_AGENTS=claude,cursor\n');
    assert.strictEqual(planHud({ configDir: dir, project: root, platform: 'darwin', runtime: NODE }).item.state, 'missing');
    assert.strictEqual(planHud({ configDir: dir, platform: 'darwin', runtime: NODE }).item.state, 'missing');
});

// The data folder is the one the project's stamp names (an older install's moved root), as status and the library check read it - not the default `.alfred`.
test('Claude Code gate: a saved ALFRED_CODE_AGENTS=cursor in the data root the stamp names skips the hud, and a note reads from there too', () =>
{
    const dir = account();
    const root = fs.mkdtempSync(path.join(TMP, 'proj-'));
    fs.mkdirSync(path.join(root, '.claude'), { recursive: true });
    fs.writeFileSync(path.join(root, '.claude', 'alfred-code.stamp'), 'sha: abc\ndata-root: var/data\n');
    fs.mkdirSync(path.join(root, 'var', 'data'), { recursive: true });
    fs.writeFileSync(path.join(root, 'var', 'data', '.variables'), 'ALFRED_CODE_AGENTS=cursor\n');
    const plan = planHud({ configDir: dir, project: root, platform: 'darwin', runtime: NODE });
    assert.deepStrictEqual(plan.item, { state: 'skip', detail: 'Claude Code is not served here (ALFRED_CODE_AGENTS)' });
    fs.writeFileSync(path.join(root, 'var', 'data', '.variables'), 'ALFRED_CODE_AGENTS=Cursor\n');
    assert.match(applyHud(planHud({ configDir: dir, project: root, platform: 'darwin', runtime: NODE })).lines[0] ?? '', /^!! agents: invalid - /);
});

// An exported ALFRED_CODE_AGENTS is no saved choice: the gate reads as the installer does (account folder and files), so the launch env cannot split them.
test('Claude Code gate: an exported ALFRED_CODE_AGENTS=cursor with nothing saved still plans the write', () =>
{
    const dir = account();
    const root = fs.mkdtempSync(path.join(TMP, 'proj-'));
    const env = { ...process.env, ALFRED_CODE_AGENTS: 'cursor' };
    assert.strictEqual(planHud({ configDir: dir, project: root, platform: 'darwin', runtime: NODE, env }).item.state, 'missing');
});

// A saved value the reader refuses reads as both, so the hud is still planned - and the run says which value it could not read.
test('Claude Code gate: a malformed saved ALFRED_CODE_AGENTS writes as both and names the value', () =>
{
    const dir = account();
    const root = fs.mkdtempSync(path.join(TMP, 'proj-'));
    fs.mkdirSync(path.join(root, '.alfred'), { recursive: true });
    fs.writeFileSync(path.join(root, '.alfred', '.variables'), 'ALFRED_CODE_AGENTS=Cursor\n');
    const plan = planHud({ configDir: dir, project: root, platform: 'darwin', runtime: NODE });
    assert.strictEqual(plan.item.state, 'missing', 'planned as both');
    const res = applyHud(plan);
    assert.strictEqual(res.lines[0], "!! agents: invalid - ALFRED_CODE_AGENTS is 'Cursor' - it takes claude, cursor or claude,cursor; read as claude,cursor until fixed");
    assert.ok(res.lines.some((l) => l.startsWith('hud: statusLine written')), res.lines.join('\n'));
    fs.writeFileSync(path.join(root, '.alfred', '.variables'), 'ALFRED_CODE_AGENTS=cursor,claude\n');
    assert.match(applyHud(planHud({ configDir: account(), project: root, platform: 'darwin', runtime: NODE })).lines[0] ?? '', /^!! agents: invalid - /);
    fs.writeFileSync(path.join(root, '.alfred', '.variables'), 'ALFRED_CODE_AGENTS=claude\n');
    assert.doesNotMatch(applyHud(planHud({ configDir: account(), project: root, platform: 'darwin', runtime: NODE })).lines.join('\n'), /!! agents/);
});

test('the compact keys merge add-only: a user\'s expanded layout is kept and reported', () =>
{
    const dir = account({ config: { lineLayout: 'expanded', display: { showCost: false } } });
    const res = run(dir);
    const c = hudConfig(dir);
    assert.strictEqual(c.lineLayout, 'expanded');
    assert.strictEqual(c.display.showCost, false);
    assert.strictEqual(c.showSeparators, false, 'the missing key is added');
    assert.ok(res.lines.some((l) => /differs\s+lineLayout -> "compact" \(now: "expanded"\)/.test(l)), res.lines.join('\n'));
});

test('a malformed account settings.json blocks: nothing is written, exit 1 through the CLI', () =>
{
    const dir = account({ settings: '{ "statusLine": ' });
    const plan = planHud({ configDir: dir, platform: 'darwin', runtime: NODE });
    assert.ok(plan.error !== undefined);
    assert.match(plan.error, /settings\.json is not valid JSON/);
    const r = spawnSync(process.execPath, [SCRIPT, '--config-dir', dir], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: TMP } });
    assert.strictEqual(r.status, 1, r.stdout + r.stderr);
    assert.match(r.stdout, /^hud: blocked - .*settings\.json is not valid JSON - nothing written/m);
    assert.strictEqual(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8'), '{ "statusLine": ');
    assert.ok(!fs.existsSync(path.join(dir, 'plugins', 'claude-hud', 'config.json')));
    // An empty file is an empty object (setup.md:409 reads it as no statusLine).
    const empty = account({ settings: '  \n' });
    run(empty);
    assert.strictEqual(read(empty, 'settings.json').statusLine.type, 'command');
});

test('the account dir: --config-dir, else CLAUDE_CONFIG_DIR, else ~/.claude - the installer\'s rule', () =>
{
    const home = path.join(TMP, 'home');
    assert.strictEqual(resolveConfigDir({ flag: '/x/acct', env: { CLAUDE_CONFIG_DIR: '/y', HOME: home } }), path.resolve('/x/acct'));
    assert.strictEqual(resolveConfigDir({ env: { CLAUDE_CONFIG_DIR: '/y', HOME: home } }), '/y');
    assert.strictEqual(resolveConfigDir({ env: { HOME: home } }), path.join(home, '.claude'));
});

test('CLI: a second account\'s CLAUDE_CONFIG_DIR is written and the default account never is', { skip: process.platform === 'win32' && 'posix shape' }, () =>
{
    const home = path.join(TMP, `home-${seq++}`);
    const second = path.join(home, '.claude-work');
    fs.mkdirSync(home, { recursive: true });
    fs.cpSync(account(), second, { recursive: true });
    const r = spawnSync(process.execPath, [SCRIPT], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: home, CLAUDE_CONFIG_DIR: second } });
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
    assert.strictEqual(read(second, 'settings.json').statusLine.type, 'command');
    assert.ok(!fs.existsSync(path.join(home, '.claude')), 'the default account is never touched');
});

// The written command, EXECUTED: a fake cache with 0.9.0 and 0.10.0 - version order, not string order.
test('the written POSIX command runs: newest version by sort -V, COLUMNS inherited minus 4', { skip: process.platform === 'win32' && 'posix shells' }, () =>
{
    const dir = account({ versions: ['0.9.0', '0.10.0'] });
    run(dir);
    const { command } = read(dir, 'settings.json').statusLine;
    for (const shell of ['/bin/sh', '/bin/bash'].filter((s) => fs.existsSync(s)))
    {
        const r = spawnSync(shell, ['-c', command], { encoding: 'utf8', input: '{}', env: { PATH: process.env.PATH, HOME: TMP, CLAUDE_CONFIG_DIR: dir, COLUMNS: '100' } });
        assert.strictEqual(r.status, 0, `${shell}: ${r.stderr}`);
        assert.strictEqual(r.stdout.trim(), 'hud 0.10.0 cols=96', shell);
    }
});

test('the Windows launcher body runs under node: newest version, main() called, COLUMNS minus 4', () =>
{
    const dir = account({ versions: ['0.9.0', '0.10.0'] });
    const file = path.join(dir, 'statusline.mjs');
    fs.writeFileSync(file, LAUNCHER);
    const r = spawnSync(process.execPath, [file], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: TMP, CLAUDE_CONFIG_DIR: dir, COLUMNS: '80', HUD_AS_MODULE: '1' } });
    assert.strictEqual(r.status, 0, r.stderr);
    assert.strictEqual(r.stdout.trim(), 'hud 0.10.0 cols=76');
});

// R129: on Windows the line mirrors claude-hud 0.8.0 exactly - Git Bash present, the bash sort -V form
// (setup.md:199, forward slashes, no launcher); absent, the cmd.exe line and its launcher (setup.md:369).
test('Windows + Git Bash (MSYSTEM): the setup.md:199 sort -V line, node in forward slashes, no launcher', () =>
{
    const dir = account();
    const opts: Partial<hud.PlanOptions> = { platform: 'win32', runtime: WIN_NODE, env: { ...WIN_ENV, MSYSTEM: 'MINGW64' }, exists: winDisk(WIN_NODE, CMD_EXE) };
    const plan = planHud({ configDir: dir, ...opts });
    assert.strictEqual(plan.statusLine.command, SORT_V_ROOT_FOR('C:/Program Files/nodejs/node.exe'));
    assert.strictEqual(plan.statusLine.launcher, null);
    applyHud(plan);
    assert.strictEqual(read(dir, 'settings.json').statusLine.command, SORT_V_ROOT_FOR('C:/Program Files/nodejs/node.exe'));
    assert.ok(!fs.existsSync(path.join(dir, 'plugins', 'claude-hud', 'statusline.mjs')), 'no launcher under Git Bash');
    // PL-06: claude-hud 0.15.0's refresh note - short intervals with several sessions fail on Windows Git Bash, 30 s or more.
    assert.strictEqual(read(dir, 'settings.json').statusLine.refreshInterval, 30, 'the win32 interval of the catalog row');
    const again = planHud({ configDir: dir, ...opts });
    assert.strictEqual(again.statusLine.state, 'current');
    assert.strictEqual(again.changes, 0);
});

test('Windows: Git Bash is found as Claude Code finds it - OSTYPE, CLAUDE_CODE_GIT_BASH_PATH (bash / sh names only), Program Files, the git on PATH', () =>
{
    const line = (env: Record<string, string>, present: string[]) => planHud({ configDir: account(), platform: 'win32', runtime: WIN_NODE, env: { ...WIN_ENV, ...env }, exists: winDisk(WIN_NODE, CMD_EXE, ...present) }).statusLine;
    const bash = SORT_V_ROOT_FOR('C:/Program Files/nodejs/node.exe');
    const CMD_FORM = /^C:\\Windows\\System32\\cmd\.exe \/d \/s \/c ""/;
    const none = line({}, []);
    assert.match(none.command, CMD_FORM, 'no Git Bash: the cmd.exe line');
    assert.ok(none.launcher, 'and its launcher');
    assert.strictEqual(line({ OSTYPE: 'msys' }, []).command, bash);
    assert.strictEqual(line({ OSTYPE: 'cygwin' }, []).command, bash);
    assert.strictEqual(line({ CLAUDE_CODE_GIT_BASH_PATH: 'D:\\tools\\Git\\bin\\bash.exe' }, ['D:\\tools\\Git\\bin\\bash.exe']).command, bash);
    assert.strictEqual(line({ CLAUDE_CODE_GIT_BASH_PATH: 'D:\\msys\\usr\\bin\\sh' }, ['D:\\msys\\usr\\bin\\sh']).command, bash);
    assert.match(line({ CLAUDE_CODE_GIT_BASH_PATH: 'D:\\tools\\Git\\git-bash.exe' }, ['D:\\tools\\Git\\git-bash.exe']).command, CMD_FORM,
        'a wrong-named file is ignored and the lookup falls through');
    assert.match(line({ CLAUDE_CODE_GIT_BASH_PATH: 'D:\\gone\\bash.exe' }, []).command, CMD_FORM, 'so is a path not on disk');
    assert.strictEqual(line({}, ['C:\\Program Files\\Git\\bin\\bash.exe']).command, bash);
    assert.strictEqual(line({}, ['C:\\Program Files (x86)\\Git\\bin\\bash.exe']).command, bash);
    assert.strictEqual(line({ Path: 'C:\\Windows;E:\\Git\\cmd' }, ['E:\\Git\\cmd\\git.exe', 'E:\\Git\\bin\\bash.exe']).command, bash, 'bin\\bash.exe of the git on PATH');
    assert.strictEqual(line({ PATH: 'E:\\Git\\mingw64\\bin' }, ['E:\\Git\\mingw64\\bin\\git.exe', 'E:\\Git\\bin\\bash.exe']).command, bash);
    assert.match(line({ PATH: 'E:\\Git\\cmd' }, ['E:\\Git\\cmd\\git.exe']).command, CMD_FORM, 'a git with no bash.exe of its own');
});

test('Windows: the git on PATH is skipped as Claude Code skips it - in the launch folder, or below it in a node_modules / venv path', () =>
{
    // code.claude.com/docs/en/troubleshoot-install: 'Claude Code skips a git that sits in the folder you
    // launched Claude Code from, or below it in a path that contains node_modules or a virtual-environment
    // folder such as .venv or env, for example C:\dev\env\myproject\Git when you launched from C:\dev\env\myproject'.
    const line = (cwd: string, PATH: string, present: string[]) => planHud({ configDir: account(), platform: 'win32', runtime: WIN_NODE, env: { ...WIN_ENV, PATH }, exists: winDisk(WIN_NODE, CMD_EXE, ...present), cwd }).statusLine.command;
    const bash = SORT_V_ROOT_FOR('C:/Program Files/nodejs/node.exe');
    const CMD_FORM = /^C:\\Windows\\System32\\cmd\.exe \/d \/s \/c ""/;
    assert.match(line('D:\\proj', 'D:\\proj', ['D:\\proj\\git.exe', 'D:\\bin\\bash.exe']), CMD_FORM, 'a git in the launch folder itself');
    assert.match(line('d:\\PROJ\\', 'D:\\proj', ['D:\\proj\\git.exe', 'D:\\bin\\bash.exe']), CMD_FORM, 'paths compare without case');
    assert.strictEqual(line('D:\\proj', 'D:\\proj;E:\\Git\\cmd', ['D:\\proj\\git.exe', 'E:\\Git\\cmd\\git.exe', 'E:\\Git\\bin\\bash.exe']), bash, 'the lookup moves on to the next git');
    for (const dir of ['D:\\proj\\node_modules\\git', 'D:\\proj\\.venv\\Git', 'D:\\proj\\sub\\env\\Git'])
        assert.match(line('D:\\proj', `${dir}\\cmd`, [`${dir}\\cmd\\git.exe`, `${dir}\\bin\\bash.exe`]), CMD_FORM, dir);
    assert.match(line('C:\\dev\\env\\myproject', 'C:\\dev\\env\\myproject\\Git\\cmd',
        ['C:\\dev\\env\\myproject\\Git\\cmd\\git.exe', 'C:\\dev\\env\\myproject\\Git\\bin\\bash.exe']), CMD_FORM, 'the docs\' own example');
    // Kept: below the launch folder in no such path, such a path outside it, a name that only contains env.
    for (const dir of ['D:\\proj\\tools\\Git', 'E:\\node_modules\\Git', 'D:\\proj\\environment\\Git'])
        assert.strictEqual(line('D:\\proj', `${dir}\\cmd`, [`${dir}\\cmd\\git.exe`, `${dir}\\bin\\bash.exe`]), bash, dir);
});

test('Windows: only the detected shell\'s form is current - claude-hud\'s own Git Bash line (/c/... node) is kept, a cmd line under Git Bash refreshed', () =>
{
    const bashEnv = { ...WIN_ENV, MSYSTEM: 'MINGW64' };
    // /claude-hud:setup on Git Bash writes `command -v node` as it answers there (setup.md:130).
    for (const node of ['/c/Program Files/nodejs/node', '/cygdrive/c/Program Files/nodejs/node', 'C:/Program Files/nodejs/node.exe'])
    {
        const own = account({ settings: { statusLine: { type: 'command', command: SORT_V_FOR(node) } } });
        const plan = planHud({ configDir: own, platform: 'win32', runtime: WIN_NODE, env: bashEnv, exists: winDisk(WIN_NODE) });
        assert.strictEqual(plan.statusLine.state, 'current', node);
        applyHud(plan);
        assert.strictEqual(read(own, 'settings.json').statusLine.command, SORT_V_FOR(node), `${node}: left as it is`);
    }
    const dead = account({ settings: { statusLine: { type: 'command', command: SORT_V_FOR('/d/gone/node') } } });
    assert.strictEqual(planHud({ configDir: dead, platform: 'win32', runtime: WIN_NODE, env: bashEnv, exists: winDisk(WIN_NODE) }).statusLine.state, 'stale');

    // The cmd.exe line this script writes without Git Bash reads stale once Git Bash is there, and back.
    const dir = account();
    applyHud(planHud({ configDir: dir, platform: 'win32', runtime: WIN_NODE, env: WIN_ENV, exists: winDisk(WIN_NODE, CMD_EXE) }));
    assert.match(read(dir, 'settings.json').statusLine.command, /cmd\.exe/);
    const under = planHud({ configDir: dir, platform: 'win32', runtime: WIN_NODE, env: bashEnv, exists: winDisk(WIN_NODE, CMD_EXE) });
    assert.strictEqual(under.statusLine.state, 'stale');
    applyHud(under);
    assert.strictEqual(read(dir, 'settings.json').statusLine.command, SORT_V_ROOT_FOR('C:/Program Files/nodejs/node.exe'));
    assert.strictEqual(planHud({ configDir: dir, platform: 'win32', runtime: WIN_NODE, env: WIN_ENV, exists: winDisk(WIN_NODE, CMD_EXE) }).statusLine.state, 'stale',
        'a bash line cannot run where there is no Git Bash');
});

test('Windows cmd line: current only with a live node AND this account\'s own launcher', () =>
{
    const dir = account();
    const opts: Partial<hud.PlanOptions> = { platform: 'win32', runtime: WIN_NODE, env: WIN_ENV, exists: winDisk(WIN_NODE, CMD_EXE) };
    applyHud(planHud({ configDir: dir, ...opts }));
    const wrapper = path.win32.join(dir, 'plugins', 'claude-hud', 'statusline.mjs');
    const state = (command: string): string =>
    {
        const s = read(dir, 'settings.json');
        s.statusLine.command = command;
        fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify(s));
        return planHud({ configDir: dir, ...opts }).statusLine.state;
    };
    assert.strictEqual(state(cmdLine(WIN_NODE, wrapper)), 'current');
    assert.strictEqual(state(cmdLine('C:\\gone\\node.exe', wrapper)), 'stale', 'a node that is gone');
    assert.strictEqual(state(cmdLine(WIN_NODE, 'C:\\Users\\other\\.claude\\plugins\\claude-hud\\statusline.mjs')), 'stale', 'another account\'s launcher');
});

test('the runtime is the first node on PATH as found (command -v), never symlink-resolved; process.execPath only when PATH has none', { skip: process.platform === 'win32' && 'posix exec bits' }, () =>
{
    const d = (n: string): string => { const p = path.join(TMP, `${n}-${seq++}`); fs.mkdirSync(p, { recursive: true }); return p; };
    const empty = d('bin-empty');
    const noexec = d('bin-noexec');
    fs.writeFileSync(path.join(noexec, 'node'), '', { mode: 0o644 });
    const dirNode = d('bin-dir');
    fs.mkdirSync(path.join(dirNode, 'node'));
    const cellar = d('cellar');
    fs.writeFileSync(path.join(cellar, 'node'), '#!/bin/sh\n', { mode: 0o755 });
    const brew = d('bin-brew');
    fs.symlinkSync(path.join(cellar, 'node'), path.join(brew, 'node'));
    const PATH = ['', 'relative/bin', empty, noexec, dirNode, brew, cellar].join(':');
    assert.strictEqual(nodeOnPath({ PATH }, 'darwin'), path.join(brew, 'node'), 'the PATH entry, not its Cellar target');
    assert.strictEqual(nodeOnPath({ PATH: empty }, 'darwin'), process.execPath);
    assert.strictEqual(nodeOnPath({}, 'linux'), process.execPath);
    // Windows: node.exe on Path, the answer (Get-Command node).Source gives (setup.md:217).
    assert.strictEqual(nodeOnPath({ Path: 'C:\\Windows;C:\\Program Files\\nodejs' }, 'win32', (p) => p === WIN_NODE), WIN_NODE);
    // planHud writes that node by default.
    const plan = planHud({ configDir: account(), platform: 'darwin', env: { PATH } });
    assert.strictEqual(plan.statusLine.command, SORT_V_ROOT_FOR(path.join(brew, 'node')));
});

test('the account settings.json is backed up once per run before its first write (setup.md:487-505), never when nothing changes', () =>
{
    const dir = account({ settings: { model: 'opus' } });
    const file = path.join(dir, 'settings.json');
    const before = fs.readFileSync(file, 'utf8');
    const res = applyHud(planHud({ configDir: dir, platform: 'darwin', runtime: NODE }), { now: new Date(2026, 8, 25, 9, 5, 7) });
    const bak = `${file}.bak.20260925-090507`;
    assert.deepStrictEqual(baks(dir), ['settings.json.bak.20260925-090507'], 'one copy, though the statusLine and its refresh interval are two writes');
    assert.strictEqual(fs.readFileSync(bak, 'utf8'), before);
    assert.strictEqual(res.lines[0], `hud: backup - ${bak}`);
    // A re-run changes nothing and copies nothing.
    const after = fs.readFileSync(file, 'utf8');
    applyHud(planHud({ configDir: dir, platform: 'darwin', runtime: NODE }), { now: new Date(2026, 8, 25, 9, 6, 0) });
    assert.deepStrictEqual(baks(dir), ['settings.json.bak.20260925-090507']);
    assert.strictEqual(fs.readFileSync(file, 'utf8'), after);
    // A second change in the same second takes a new name - an earlier copy is never written over.
    const s = JSON.parse(after);
    s.statusLine.command = 'node ~/.claude/plugins/cache/claude-hud/claude-hud/0.5.0/dist/index.js';
    fs.writeFileSync(file, JSON.stringify(s));
    applyHud(planHud({ configDir: dir, platform: 'darwin', runtime: NODE }), { now: new Date(2026, 8, 25, 9, 5, 7) });
    assert.deepStrictEqual(baks(dir), ['settings.json.bak.20260925-090507', 'settings.json.bak.20260925-090507-1']);
    assert.strictEqual(fs.readFileSync(bak, 'utf8'), before);
    // Only a config.json key to add: the account settings.json is not written, so not copied.
    const cfg = account({ settings: { statusLine: { type: 'command', command: SORT_V_FOR(NODE), refreshInterval: 5 } } });
    applyHud(planHud({ configDir: cfg, platform: 'darwin', runtime: NODE }));
    assert.deepStrictEqual(baks(cfg), []);
    // No settings.json at all: nothing to copy.
    const fresh = account();
    applyHud(planHud({ configDir: fresh, platform: 'darwin', runtime: NODE }));
    assert.deepStrictEqual(baks(fresh), []);
});

test('a backup that cannot be made blocks the run: exit 1, nothing written', () =>
{
    const dir = account({ settings: { model: 'opus' } });
    const before = fs.readFileSync(path.join(dir, 'settings.json'), 'utf8');
    const copy = () => { throw Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' }); };
    const res = applyHud(planHud({ configDir: dir, platform: 'win32', runtime: WIN_NODE, env: WIN_ENV, exists: winDisk(WIN_NODE, CMD_EXE) }), { copy });
    assert.strictEqual(res.code, 1);
    assert.deepStrictEqual(res.lines, [`hud: blocked - could not back up ${path.join(dir, 'settings.json')} (EACCES) - nothing written; fix it and run this again`]);
    assert.strictEqual(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8'), before);
    assert.ok(!fs.existsSync(path.join(dir, 'plugins', 'claude-hud')), 'neither the launcher nor config.json');
});

test('the plan: refresh for a stale line, and the keys the row adds named - what a setup Skip left out included', () =>
{
    const fresh = planHud({ configDir: account(), platform: 'darwin', runtime: NODE });
    assert.strictEqual(fresh.item.state, 'missing');
    assert.strictEqual(fresh.item.note, 'adds 13 claude-hud keys: lineLayout, showSeparators, display (8), gitStatus (2), statusLine.refreshInterval');
    const stale = planHud({ configDir: account({ settings: { statusLine: { type: 'command', command: 'node ~/.claude/plugins/cache/claude-hud/claude-hud/0.5.0/dist/index.js', refreshInterval: 5 } } }), platform: 'darwin', runtime: NODE });
    assert.strictEqual(stale.item.state, 'refresh');
    const cfg = { lineLayout: 'expanded', showSeparators: true, display: { showConfigCounts: true, showSkills: true, showMcp: true, showAgents: true, showTools: true, showCost: true, showEffortLevel: true, showPromptCache: true } };
    const partial = planHud({ configDir: account({ config: cfg, settings: { statusLine: { type: 'command', command: SORT_V_FOR(NODE), refreshInterval: 3 } } }), platform: 'darwin', runtime: NODE });
    assert.strictEqual(partial.item.state, 'missing');
    assert.strictEqual(partial.item.note, 'adds 2 claude-hud keys: gitStatus (2)');
    const one = planHud({ configDir: account({ config: { ...cfg, gitStatus: { showAheadBehind: true, showFileStats: true } }, settings: { statusLine: { type: 'command', command: SORT_V_FOR(NODE) } } }), platform: 'darwin', runtime: NODE });
    assert.strictEqual(one.item.note, 'adds 1 claude-hud key: statusLine.refreshInterval');
});

test('claude-hud registered twice with one row switched off is still installed - the off wins only when every row is off', () =>
{
    const dir = account({ settings: { enabledPlugins: { 'claude-hud@claude-hud': false } } });
    const reg = read<RegistryFile>(dir, path.join('plugins', 'installed_plugins.json'));
    reg.plugins['claude-hud@mirror'] = reg.plugins['claude-hud@claude-hud'];
    fs.writeFileSync(path.join(dir, 'plugins', 'installed_plugins.json'), JSON.stringify(reg));
    assert.strictEqual(planHud({ configDir: dir, platform: 'darwin', runtime: NODE }).install.ok, true);
    const off = read(dir, 'settings.json');
    off.enabledPlugins['claude-hud@mirror'] = false;
    fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify(off));
    const { install } = planHud({ configDir: dir, platform: 'darwin', runtime: NODE });
    assert.ok(!install.ok);
    assert.match(install.why, /switched off/);
});

// I-4: a malformed flag never falls back to the env account. CLAUDE_CONFIG_DIR names an installed
// stand-in account; each shape exits 2 and neither account is written. The run's cwd is an empty dir
// that must stay empty: read as a value, a flag is a relative path (C14 - '--config-dir --project'
// parses cleanly without the value guard, so it is the shape that proves the guard).
for (const [name, args] of ([
    ['an unknown argument', (iso) => ['--confg-dir', iso]],
    ['a stray positional', (iso) => ['--config-dir', iso, 'extra']],
    ['--config-dir with an empty value', () => ['--config-dir', '']],
    ['--config-dir with no value', () => ['--config-dir']],
    ['--config-dir followed by another flag', () => ['--config-dir', '--project']],
    ['the --config-dir=<dir> form', (iso) => [`--config-dir=${iso}`]],
    ['the removed --space flag (2026-10-23)', () => ['--space', 'work']],
    ['a flag given twice', (iso) => ['--config-dir', iso, '--config-dir', iso]],
    ['an unreadable --catalog', (iso) => ['--config-dir', iso, '--catalog', path.join(TMP, 'no-such-catalog.json')]],
] as [string, (iso: string) => string[]][]))
{
    test(`CLI: ${name} exits 2 and writes nothing - never the env account`, () =>
    {
        const standin = account();
        const iso = account();
        const home = path.join(TMP, `home-${seq++}`);
        fs.mkdirSync(path.join(home, '.claude-work'), { recursive: true });
        const cwd = fs.mkdtempSync(path.join(TMP, 'cwd-'));
        const r = spawnSync(process.execPath, [SCRIPT, ...args(iso)], { cwd, encoding: 'utf8', env: { PATH: process.env.PATH, HOME: home, CLAUDE_CONFIG_DIR: standin } });
        assert.strictEqual(r.status, 2, r.stdout + r.stderr);
        assert.match(r.stdout, /^hud: .*usage: node scripts\/hud-statusline\.js/m);
        assert.deepStrictEqual(fs.readdirSync(cwd), [], 'nothing written where the run stood');
        for (const dir of [standin, iso, path.join(home, '.claude-work')])
        {
            assert.ok(!fs.existsSync(path.join(dir, 'settings.json')), `${dir}: no settings.json`);
            assert.ok(!fs.existsSync(path.join(dir, 'plugins', 'claude-hud')), `${dir}: no claude-hud files`);
        }
    });
}

// Audit 2026-10-14 PL7: claude-hud 0.11's /claude-hud:setup runs scripts/setup.mjs, which copies its launcher to
// <account>/plugins/claude-hud/statusline.mjs and points statusLine at it (setup.mjs buildCommand) - on POSIX the runtime
// and the launcher single-quoted (Bun with --env-file /dev/null), under Git Bash a statusline.cmd shim, under PowerShell
// the cmd.exe line 0.8.0 wrote. Each is claude-hud's own and current: init must leave it, or the two writers undo each other.
test('PL7 claude-hud 0.11\'s own launcher lines read as current on darwin, linux and win32 (Git Bash, PowerShell), and are left as they are', () =>
{
    const quote = (v: string): string => `'${v.split("'").join("'\\''")}'`;
    const dir = account();
    const hudDir = path.join(dir, 'plugins', 'claude-hud');
    const launcher = path.join(hudDir, 'statusline.mjs');
    fs.mkdirSync(hudDir, { recursive: true });
    fs.writeFileSync(launcher, '// claude-hud 0.11 launcher\n');
    const own = `${quote(NODE)} ${quote(launcher)}`;
    for (const platform of ['darwin', 'linux'] as const)
    {
        const want = hud.expected({ platform, configDir: dir, runtime: NODE, env: {}, exists: fs.existsSync, bash: false });
        const state = (command: string, exists: (file: string) => boolean = fs.existsSync): string | undefined => hud.classify({ type: 'command', command }, { platform, want, exists }).state;
        assert.strictEqual(state(own), 'current', `${platform}: node`);
        assert.strictEqual(state(`${quote(NODE)} --env-file /dev/null ${quote(launcher)}`), 'current', `${platform}: bun's form`);
        assert.strictEqual(state(`${quote('/gone/node')} ${quote(launcher)}`), 'stale', `${platform}: a runtime that is gone`);
        assert.strictEqual(state(`${quote(NODE)} ${quote('/other/.claude/plugins/claude-hud/statusline.mjs')}`), 'stale', `${platform}: another account's launcher`);
        assert.strictEqual(state(own, (p) => p !== launcher && fs.existsSync(p)), 'stale', `${platform}: the launcher copy missing`);
    }
    // A quote inside a path is spelled '\'' by setup.mjs's quote().
    const odd = path.join(TMP, `it's-${seq++}`);
    fs.mkdirSync(path.join(odd, 'plugins', 'claude-hud'), { recursive: true });
    fs.writeFileSync(path.join(odd, 'plugins', 'claude-hud', 'statusline.mjs'), '');
    const oddWant = hud.expected({ platform: 'linux', configDir: odd, runtime: NODE, env: {}, exists: fs.existsSync, bash: false });
    assert.strictEqual(hud.classify({ command: `${quote(NODE)} ${quote(path.join(odd, 'plugins', 'claude-hud', 'statusline.mjs'))}` }, { platform: 'linux', want: oddWant, exists: fs.existsSync }).state, 'current');
    // Git Bash: the shim beside the launcher.
    const gitbash = 'exec "${CLAUDE_CONFIG_DIR:-$HOME/.claude}/plugins/claude-hud/statusline.cmd"';
    const bashWant = hud.expected({ platform: 'win32', configDir: dir, runtime: WIN_NODE, env: WIN_ENV, exists: winDisk(WIN_NODE), bash: true });
    assert.strictEqual(hud.classify({ command: gitbash }, { platform: 'win32', want: bashWant, exists: fs.existsSync }).state, 'stale', 'no shim yet');
    fs.writeFileSync(path.join(hudDir, 'statusline.cmd'), '@echo off\r\n');
    assert.strictEqual(hud.classify({ command: gitbash }, { platform: 'win32', want: bashWant, exists: fs.existsSync }).state, 'current', 'the shim and the launcher on disk');
    const cmdWant = hud.expected({ platform: 'win32', configDir: dir, runtime: WIN_NODE, env: WIN_ENV, exists: winDisk(WIN_NODE, CMD_EXE), bash: false });
    assert.strictEqual(hud.classify({ command: gitbash }, { platform: 'win32', want: cmdWant, exists: fs.existsSync }).state, 'stale', 'a Git Bash line where none runs');
    // PowerShell: 0.11 writes 0.8.0's own cmd.exe line, already current with a live node and this account's launcher.
    assert.strictEqual(hud.classify({ command: cmdLine(WIN_NODE, path.win32.join(dir, 'plugins', 'claude-hud', 'statusline.mjs')) }, { platform: 'win32', want: cmdWant, exists: winDisk(WIN_NODE, CMD_EXE) }).state, 'current');
    // End to end on darwin: init leaves claude-hud's own line, adds only the row.
    const acct = account({ settings: { statusLine: { type: 'command', command: `${quote(NODE)} ${quote(path.join(TMP, 'x'))}` } } });
    const acctLauncher = path.join(acct, 'plugins', 'claude-hud', 'statusline.mjs');
    fs.mkdirSync(path.dirname(acctLauncher), { recursive: true });
    fs.writeFileSync(acctLauncher, '');
    const line = `${quote(NODE)} ${quote(acctLauncher)}`;
    fs.writeFileSync(path.join(acct, 'settings.json'), JSON.stringify({ statusLine: { type: 'command', command: line } }));
    const res = run(acct);
    assert.ok(res.lines.includes('hud: statusLine current - left as it is'), res.lines.join('\n'));
    assert.strictEqual(read(acct, 'settings.json').statusLine.command, line, 'claude-hud\'s own line rewritten');
    assert.strictEqual(read(acct, 'settings.json').statusLine.refreshInterval, 5, 'the row still lands on claude-hud\'s own block');
});

// PL7: the claude-hud row of meta/plugin-settings.json names the version its keys were read from, and the stack's update
// is what moves claude-hud. A cached claude-hud newer than that version goes red here: re-read its src/config.ts and
// src/schema.ts (the keys), install.mjs and scripts/statusline.mjs (the lines and the launcher) and package.json
// engines, re-stamp `verified`, and teach classify() any new launcher line. Reads this machine's plugins root (a moved
// one included); with no claude-hud cached there (CI), nothing to compare.
test('PL7 the claude-hud row was verified on a version no older than the newest claude-hud cached in this account', (t) =>
{
    const row = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', 'meta', 'plugin-settings.json'), 'utf8')).plugins['claude-hud'];
    const verified = (/^claude-hud (\d+\.\d+\.\d+)\b/.exec(row.verified) || [])[1];
    assert.ok(verified, `the row's verified line names no version: ${row.verified}`);
    const cache = path.join(MACHINE_PLUGINS, 'cache');
    const parts = (v: string): number[] => v.split('.').map(Number);
    const newer = (a: string, b: string): boolean => { const [x, y] = [parts(a), parts(b)]; for (let i = 0; i < 3; i += 1) if (x[i] !== y[i]) return (x[i] ?? NaN) > (y[i] ?? NaN); return false; };
    let markets: string[] = [];
    try { markets = fs.readdirSync(cache); } catch { /* no cache */ }
    const cached = markets.flatMap((m) => { try { return fs.readdirSync(path.join(cache, m, 'claude-hud')); } catch { return []; } })
        .filter((v) => /^\d+\.\d+\.\d+$/.test(v));
    if (!cached.length) { t.skip('no claude-hud in this account\'s plugin cache'); return; }
    const newest = cached.reduce((a, b) => (newer(b, a) ? b : a));
    assert.ok(!newer(newest, verified), `claude-hud ${newest} is cached, the row was verified on ${verified} - re-read it and re-stamp meta/plugin-settings.json`);
});

// F13 (the 2026-10-28 workspace run): a project-scope claude-hud's status line lands in the project's own
// settings.local.json, which the account-file backup rule never covered - the run left a .bak there for git to see.
test('a project-scope apply writes no .bak in the project; the account case still copies its settings.json', () =>
{
    const dir = account({ registry: false, settings: { model: 'opus' } });
    const project = path.join(TMP, `proj-${seq++}`);
    fs.mkdirSync(path.join(project, '.claude'), { recursive: true });
    fs.writeFileSync(path.join(project, '.claude', 'settings.local.json'), JSON.stringify({ permissions: { allow: [] } }));
    const installPath = path.join(dir, 'plugins', 'cache', 'claude-hud', 'claude-hud', '0.8.0');
    fs.writeFileSync(path.join(dir, 'plugins', 'installed_plugins.json'),
        JSON.stringify({ version: 2, plugins: { 'claude-hud@claude-hud': [{ scope: 'project', projectPath: project, installPath, version: '0.8.0' }] } }));
    const plan = planHud({ configDir: dir, project, platform: 'darwin', runtime: NODE });
    assert.strictEqual(plan.where, 'project (.claude/settings.local.json)');
    const res = applyHud(plan, { now: new Date(2026, 9, 28, 9, 0, 0) });
    assert.ok(read(project, path.join('.claude', 'settings.local.json')).statusLine, res.lines.join('\n'));
    assert.deepStrictEqual(fs.readdirSync(path.join(project, '.claude')).filter((n) => n.includes('.bak.')), [], res.lines.join('\n'));
    assert.ok(!res.lines.some((l) => /^hud: backup/.test(l)), res.lines.join('\n'));
    const acct = account({ settings: { model: 'opus' } });
    applyHud(planHud({ configDir: acct, platform: 'darwin', runtime: NODE }), { now: new Date(2026, 9, 28, 9, 0, 0) });
    assert.strictEqual(baks(acct).length, 1);
});

// Audit 2026-11-03 PL-05: CLAUDE_CODE_PLUGIN_CACHE_DIR moves the plugins root - the registry and the cache, never claude-hud's
// own config under <account>/plugins/claude-hud (0.15.0 collector.mjs claudePaths). The written line resolves the root the
// same way when it runs; a line whose glob ignores the variable finds no claude-hud while it is set, so it reads stale then.
test('a moved plugins root: claude-hud is found there, the written line reads it at run time, a root-blind line goes stale', { skip: process.platform === 'win32' && 'posix shells' }, () =>
{
    const dir = account({ versions: ['0.9.0', '0.10.0'], settings: { model: 'opus' } });
    const moved = path.join(TMP, `moved-${seq++}`);
    fs.renameSync(path.join(dir, 'plugins'), moved);
    const env = { CLAUDE_CODE_PLUGIN_CACHE_DIR: moved };
    const plan = (e: Record<string, string>) => planHud({ configDir: dir, platform: 'darwin', runtime: NODE, env: e });
    assert.strictEqual(plan({}).item.state, 'skip', 'unset: <account>/plugins holds nothing now');
    assert.strictEqual(plan({ CLAUDE_CODE_PLUGIN_CACHE_DIR: path.join(TMP, 'nowhere') }).item.state, 'skip', 'a missing folder');
    const res = applyHud(plan(env));
    const { command } = read(dir, 'settings.json').statusLine;
    assert.ok(command.includes('"${CLAUDE_CODE_PLUGIN_CACHE_DIR:-${CLAUDE_CONFIG_DIR:-$HOME/.claude}/plugins}"/cache/*/claude-hud/*/'), command);
    assert.strictEqual(hudConfig(dir).lineLayout, 'compact', 'claude-hud\'s config stays under the account: ' + res.lines.join('\n'));
    assert.ok(!fs.existsSync(path.join(moved, 'claude-hud')), 'nothing written under the moved root');
    for (const shell of ['/bin/sh', '/bin/bash'].filter((s) => fs.existsSync(s)))
    {
        const r = spawnSync(shell, ['-c', command], { encoding: 'utf8', input: '{}', env: { PATH: process.env.PATH, HOME: TMP, CLAUDE_CONFIG_DIR: dir, CLAUDE_CODE_PLUGIN_CACHE_DIR: moved, COLUMNS: '100' } });
        assert.strictEqual(r.stdout.trim(), 'hud 0.10.0 cols=96', `${shell}: ${r.stderr}`);
    }
    assert.strictEqual(plan(env).statusLine.state, 'current', 'a re-run');
    assert.strictEqual(plan(env).changes, 0);
    // The root-blind shapes (claude-hud 0.8.0's own and this script's before) are current only while the root is where they look.
    for (const blind of [SORT_V_FOR(NODE), fill(SHAPES.awkNode, { RUNTIME_PATH: NODE, SOURCE: 'dist/index.js' })])
    {
        const acct = account({ settings: { statusLine: { type: 'command', command: blind } } });
        assert.strictEqual(planHud({ configDir: acct, platform: 'darwin', runtime: NODE, env: {} }).statusLine.state, 'current');
        const at = path.join(TMP, `moved-${seq++}`);
        fs.cpSync(path.join(acct, 'plugins'), at, { recursive: true });
        assert.strictEqual(planHud({ configDir: acct, platform: 'darwin', runtime: NODE, env: { CLAUDE_CODE_PLUGIN_CACHE_DIR: at } }).statusLine.state, 'stale', blind.slice(0, 40));
    }
    // The launcher honours it too.
    const file = path.join(TMP, `launcher-${seq++}.mjs`);
    fs.writeFileSync(file, LAUNCHER);
    const r = spawnSync(process.execPath, [file], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: TMP, CLAUDE_CONFIG_DIR: dir, CLAUDE_CODE_PLUGIN_CACHE_DIR: moved, COLUMNS: '80', HUD_AS_MODULE: '1' } });
    assert.strictEqual(r.stdout.trim(), 'hud 0.10.0 cols=76', r.stderr);
});

// Audit 2026-11-03 PL-10: `hud install` (claude-hud 0.15.0 install.mjs) copies its own scripts/statusline.mjs to the
// launcher path this script's cmd route uses. One writer per file: a launcher already there is left as it is, whoever
// wrote it - 0.15.0's hud.mjs reads no launcher's text, and every launcher imports the newest cached dist/index.js.
test('Windows cmd route: a launcher already at <account>/plugins/claude-hud/statusline.mjs is left as it is; a missing one is written', () =>
{
    const opts: Partial<hud.PlanOptions> = { platform: 'win32', runtime: WIN_NODE, env: WIN_ENV, exists: winDisk(WIN_NODE, CMD_EXE) };
    const theirs = '// claude-hud 0.15.0 scripts/statusline.mjs, as `hud install` copies it\n';
    const dir = account();
    const launcher = path.join(dir, 'plugins', 'claude-hud', 'statusline.mjs');
    // claude-hud's own PowerShell line (install.mjs buildCommand), its node uninstalled since: stale.
    fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ statusLine: { type: 'command', command: cmdLine('C:\\gone\\node.exe', path.win32.join(dir, 'plugins', 'claude-hud', 'statusline.mjs')), refreshInterval: 7 } }));
    fs.mkdirSync(path.dirname(launcher), { recursive: true });
    fs.writeFileSync(launcher, theirs);
    const plan = planHud({ configDir: dir, ...opts });
    assert.strictEqual(plan.statusLine.state, 'stale');
    assert.strictEqual(plan.changes, 1 + 12, 'the line and the row\'s 12 config keys - no launcher write counted');
    const res = applyHud(plan);
    assert.strictEqual(fs.readFileSync(launcher, 'utf8'), theirs, 'claude-hud\'s own launcher left byte for byte');
    assert.ok(res.lines.includes(`hud: launcher kept - ${launcher} is there already`), res.lines.join('\n'));
    assert.ok(!res.lines.some((l) => l.startsWith('hud: launcher written')), res.lines.join('\n'));
    const s = read(dir, 'settings.json').statusLine;
    assert.strictEqual(s.command, cmdLine(WIN_NODE, path.win32.join(dir, 'plugins', 'claude-hud', 'statusline.mjs')));
    assert.strictEqual(s.refreshInterval, 7);
    assert.strictEqual(planHud({ configDir: dir, ...opts }).changes, 0, 'a re-run');
    // None there: written, and counted.
    const fresh = account();
    const p2 = planHud({ configDir: fresh, ...opts });
    assert.strictEqual(p2.changes, 2 + 13);
    applyHud(p2);
    assert.strictEqual(fs.readFileSync(path.join(fresh, 'plugins', 'claude-hud', 'statusline.mjs'), 'utf8'), LAUNCHER);
    assert.strictEqual(read(fresh, 'settings.json').statusLine.refreshInterval, 30, 'PL-06: 30 on win32, the cmd route too');
});

// Audit 2026-11-03 PL-11: claude-hud 0.15.0 needs node >=22.18.0 (package.json engines); on an older node its status line
// prints the upgrade line instead of the HUD. The node this script writes is checked against the newest cached version's
// floor, and a miss is said - never silently written.
test('the runtime written is checked against the cached claude-hud\'s engines.node: at and over pass quietly, under is said', () =>
{
    const at = (version: string | null, engines: string | undefined, opts: Partial<hud.PlanOptions> = {}) =>
    {
        const dir = account({ versions: ['0.12.1', '0.15.0'] });
        const pkg = path.join(dir, 'plugins', 'cache', 'claude-hud', 'claude-hud', '0.15.0', 'package.json');
        fs.writeFileSync(pkg, JSON.stringify({ type: 'module', ...(engines === undefined ? {} : { engines: { node: engines } }) }));
        const plan = planHud({ configDir: dir, platform: 'darwin', runtime: '/opt/node/bin/node', exists: () => true, runtimeVersion: () => version, ...opts });
        return { plan, lines: applyHud(plan).lines };
    };
    const miss = (l: string): boolean => l.startsWith('hud: runtime ');
    for (const v of ['22.18.0', '22.19.0', '24.0.0', '23.0.0'])
        assert.ok(!at(v, '>=22.18.0').lines.some(miss), v);
    const under = at('22.17.1', '>=22.18.0');
    assert.ok(under.lines.includes('hud: runtime too old - /opt/node/bin/node is node 22.17.1; claude-hud 0.15.0 needs node >=22.18.0 (its package.json engines), so its status line prints an upgrade line instead of the HUD - put a newer node first on PATH and run this again, or let /claude-hud:hud point the line at one'), under.lines.join('\n'));
    assert.ok(under.plan.item.note !== undefined);
    assert.match(under.plan.item.note, /; node 22\.17\.1 is under claude-hud 0\.15\.0's >=22\.18\.0$/, 'the init plan says it before the ask');
    assert.ok(JSON.parse(fs.readFileSync(under.plan.settingsFile, 'utf8')).statusLine, 'the line is still written');
    assert.ok(at('20.11.0', '>=22.18.0').lines.some((l) => l.startsWith('hud: runtime too old - /opt/node/bin/node is node 20.11.0;')));
    assert.ok(!at('20.11.0', undefined).lines.some(miss), 'no engines field, nothing to check');
    assert.ok(at('22.17.1', '^22.18.0 || >=24').lines.includes('hud: runtime not checked - claude-hud 0.15.0 asks for node \'^22.18.0 || >=24\', a range this script does not read'));
    assert.ok(at(null, '>=22.18.0').lines.includes('hud: runtime not checked - /opt/node/bin/node --version printed no version; claude-hud 0.15.0 needs node >=22.18.0'));
    // A line left as it is gets no check: this run writes no runtime.
    const dir = account({ versions: ['0.15.0'] });
    fs.writeFileSync(path.join(dir, 'plugins', 'cache', 'claude-hud', 'claude-hud', '0.15.0', 'package.json'), JSON.stringify({ type: 'module', engines: { node: '>=22.18.0' } }));
    run(dir);
    const again = applyHud(planHud({ configDir: dir, platform: 'darwin', runtime: NODE, runtimeVersion: () => '18.0.0' })).lines;
    assert.ok(!again.some(miss), again.join('\n'));
});

test('the runtime\'s version is asked of the runtime itself (a node on PATH), process.execPath read in-process', { skip: process.platform === 'win32' && 'posix shell stub' }, () =>
{
    const bin = path.join(TMP, `bin-old-${seq++}`);
    fs.mkdirSync(bin);
    fs.writeFileSync(path.join(bin, 'node'), '#!/bin/sh\necho v22.17.0\n', { mode: 0o755 });
    const dir = account({ versions: ['0.15.0'] });
    fs.writeFileSync(path.join(dir, 'plugins', 'cache', 'claude-hud', 'claude-hud', '0.15.0', 'package.json'), JSON.stringify({ type: 'module', engines: { node: '>=22.18.0' } }));
    const lines = applyHud(planHud({ configDir: dir, platform: 'darwin', env: { PATH: bin } })).lines;
    assert.ok(lines.some((l) => l.startsWith(`hud: runtime too old - ${path.join(bin, 'node')} is node 22.17.0;`)), lines.join('\n'));
    assert.strictEqual(hud.versionOf(process.execPath), process.versions.node);
});

// E-batch final review M4: a pre-3.7.0 Windows install without Git Bash holds a CURRENT line (the CMD shape never changed)
// and the 1.0.0 launcher, blind to a moved plugins root - m2's own population, refreshed with the line left as it is.
test('final review M4: an older launcher of ours under a current line is refreshed, the line untouched', () => {
    const OLD = fs.readFileSync(path.join(import.meta.dirname, '..', 'scripts', 'fixtures', 'hud-launcher-1.0.0.txt'));
    const opts: Partial<hud.PlanOptions> = { platform: 'win32', runtime: WIN_NODE, env: WIN_ENV, exists: winDisk(WIN_NODE) };
    const at = (dir: string): string => path.join(dir, 'plugins', 'claude-hud', 'statusline.mjs');
    const dir = account({});
    applyHud(planHud({ configDir: dir, ...opts }));
    const settingsBefore = fs.readFileSync(path.join(dir, 'settings.json'), 'utf8');
    fs.writeFileSync(at(dir), OLD);
    const plan = planHud({ configDir: dir, ...opts });
    assert.strictEqual(plan.statusLine.state, 'current');
    assert.strictEqual(plan.writesLine, false);
    assert.strictEqual(plan.refreshesLauncher, true);
    assert.strictEqual(plan.changes, 1);
    const res = applyHud(plan);
    assert.strictEqual(fs.readFileSync(at(dir), 'utf8'), LAUNCHER);
    assert.ok(res.lines.some((l) => /^hud: launcher refreshed - /.test(l)), res.lines.join('\n'));
    assert.strictEqual(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8'), settingsBefore, 'the line is left as it is');
    assert.strictEqual(planHud({ configDir: dir, ...opts }).changes, 0, 'a re-run changes nothing');
    // a launcher someone else wrote under a current line is still theirs
    fs.writeFileSync(at(dir), '// claude-hud own\n');
    const foreign = planHud({ configDir: dir, ...opts });
    assert.strictEqual(foreign.changes, 0);
    applyHud(foreign);
    assert.strictEqual(fs.readFileSync(at(dir), 'utf8'), '// claude-hud own\n');
});
