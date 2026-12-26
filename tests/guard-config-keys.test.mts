// The keys a script writes into a settings file (guard-config-protection-switches.mts): Python closes the key with a bracket and
// PowerShell writes `$false`. Each row drives the hook as its own process; a command is read as text and never run.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import test from 'node:test';
import { verdictOf } from '../scripts/hook-test-env.mts';
import { project } from './audit-2026-11-03-guard-asks-fixture.mts';

const HOOKS = path.join(import.meta.dirname, '..', 'stack', 'hooks');
const SETTINGS = '.claude/settings.json';
const LINES = ['{', '  "env": { "A": "1" },', '  "enabledPlugins": { "alfred-code@envoydev": true },', '  "permissions": { "allow": [] }', '}', ''];
const PASS = 0;

function judge(tool: string, command: string): unknown
{
    const run = spawnSync(process.execPath, [path.join(HOOKS, 'guard-config-protection.js')], { input: JSON.stringify({ tool_name: tool, tool_input: { command }, session_id: 'keys', cwd: P.root }), encoding: 'utf8', cwd: P.root, timeout: 60000,
        env: { ...P.env, CLAUDE_PLUGIN_ROOT: HOOKS } });
    assert.equal(run.status, 0, `${tool}: exit ${run.status} ${String(run.stderr).slice(0, 200)}`);
    return verdictOf(run);
}
const P = project('keys');
P.file(SETTINGS, LINES.join('\n'));
function rows(name: string, cases: Array<[string, unknown]>, tool: string = 'Bash'): void
{
    test(name, () => { for (const [command, want] of cases) assert.equal(judge(tool, command), want, `${tool}: ${command}`); });
}

const python = (line: string): string => `python3 - <<'E'\nimport json\np='${SETTINGS}'\nd=json.load(open(p))\n${line}\njson.dump(d,open(p,'w'))\nE`;
rows('auto-run switched on by Python is read through the bracket', [
    [python("d['env']['ALFRED_CODE_AUTO_RUN']='1'"), 'ask'],
    [python("d['env']['ALFRED_CODE_AUTO_RUN']='0'"), PASS],
    [python("d['disableAllHooks']=True"), 'ask'],
]);
const powershell = (line: string): string => `$j = Get-Content ${SETTINGS} | ConvertFrom-Json; ${line}; $j | ConvertTo-Json | Set-Content ${SETTINGS}`;
rows('the core plugin switched off with $false', [
    [powershell('$j.enabledPlugins."alfred-code@envoydev" = $false'), 'ask'],
    [powershell('$j.enabledPlugins."alfred-code@envoydev" = $true'), PASS],
    [powershell('$j.disableAllHooks = $true'), 'ask'],
], 'PowerShell');
