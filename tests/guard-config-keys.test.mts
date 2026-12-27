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

// Who answers under auto-run is the user's typed word as the switch is: a write that sets or changes it is stopped, a removal that
// leaves a `present` behind it stops too, and dropping `away` or the whole switch passes.
const LOCAL = '.claude/settings.local.json';
const mode = (env: Record<string, string>): string => `${JSON.stringify({ env }, null, 2)}\n`;
const RUN = 'ALFRED_CODE_AUTO_RUN';
const WHO = 'ALFRED_CODE_AUTO_RUN_PRESENCE';
const on = (word?: string, extra: Record<string, string> = {}): Record<string, string> => ({ [RUN]: '1', ...(word ? { [WHO]: word } : {}), ...extra });
function call(project_: ReturnType<typeof project>, tool: string, tool_input: Record<string, string>): { verdict: unknown; text: string }
{
    const run = spawnSync(process.execPath, [path.join(HOOKS, 'guard-config-protection.js')], { input: JSON.stringify({ tool_name: tool, tool_input, session_id: 'keys', cwd: project_.root }),
        encoding: 'utf8', cwd: project_.root, timeout: 60000, env: { ...project_.env, CLAUDE_PLUGIN_ROOT: HOOKS } });
    assert.equal(run.status, 0, `${tool}: exit ${run.status} ${String(run.stderr).slice(0, 200)}`);
    return { verdict: verdictOf(run), text: `${run.stdout}${run.stderr}` };
}
// A critical block asks, or parks where auto-run has nobody to ask.
const STOPS = ['ask', 'deny'];
const PRESENCE_ROWS: Array<[string, Record<string, string>, Record<string, string>, boolean]> = [
    ['none -> away', on(), on('away'), true],
    ['none -> present', on(), on('present'), true],
    ['present -> away', on('present'), on('away'), true],
    ['present -> removed', on('present'), on(), true],
    ['away -> removed', on('away'), on(), false],
    ['present, 1 -> removed, 0', on('present'), { [RUN]: '0' }, false],
    ['away -> away, another key changed', on('away', { X: 'a' }), on('away', { X: 'b' }), false],
];
for (const [name, before, after, stops] of PRESENCE_ROWS)
{
    test(`who answers under auto-run, ${name}: ${stops ? 'stopped' : 'passes'} by a Write, an Edit and a shell write`, () =>
    {
        const p = project(`presence-${PRESENCE_ROWS.findIndex((r) => r[0] === name)}`);
        const file = p.file(LOCAL, mode(before));
        const calls: Array<[string, Record<string, string>]> = [
            ['Write', { file_path: file, content: mode(after) }],
            ['Edit', { file_path: file, old_string: mode(before), new_string: mode(after) }],
            ['Bash', { command: `cat > ${LOCAL} <<'E'\n${mode(after)}E` }],
        ];
        for (const [tool, input] of calls)
        {
            const got = call(p, tool, input);
            if (!stops) { assert.equal(got.verdict, PASS, `${tool}: ${got.text.slice(0, 300)}`); continue; }
            assert.ok(STOPS.includes(String(got.verdict)), `${tool}: ${got.text.slice(0, 300)}`);
            assert.match(got.text, /changes ALFRED_CODE_AUTO_RUN_PRESENCE in \.claude\/settings\.local\.json/, tool);
        }
    });
}
// A script or a move names the file and no key, so what it leaves cannot be read: stopped where a presence word is saved.
const SWAP = `.replace('"present"','"away"')`;
const nodeSwap = `node -e "const fs=require('fs');const p='${LOCAL}';fs.writeFileSync(p,fs.readFileSync(p,'utf8')${SWAP.replace(/"/g, '\\"')})"`;
const pythonSwap = `python3 - <<'E'\np='${LOCAL}'\ns=open(p).read().replace('present','away')\nopen(p,'w').write(s)\nE`;
const jqMove = `jq '.env |= with_entries(if .value == "present" then .value = "away" else . end)' ${LOCAL} > .claude/t.json && mv .claude/t.json ${LOCAL}`;
const sortCopy = `sed 's/present/away/' ${LOCAL} > .claude/t.json; cp .claude/t.json ${LOCAL}`;
test('who answers under auto-run: a script or a move that names the file and no key is stopped where a word is saved', () =>
{
    const p = project('presence-script');
    p.file(LOCAL, mode(on('present')));
    const edit = `sed 's/present/away/' ${LOCAL} > .claude/t.json; `;
    const piped = [`${edit}cat .claude/t.json > ${LOCAL}`, `${edit}cat .claude/t.json | tee ${LOCAL}`, `sed 's/present/away/' ${LOCAL} | sponge ${LOCAL}`];
    for (const command of [nodeSwap, pythonSwap, jqMove, sortCopy, ...piped])
    {
        const got = call(p, 'Bash', { command });
        assert.ok(STOPS.includes(String(got.verdict)), `${command}: ${got.text.slice(0, 300)}`);
    }
    for (const command of [`node -p "require('./${LOCAL}').env"`, `node -e "console.log(require('fs').readFileSync('${LOCAL}','utf8'))"`, `jq .env ${LOCAL} > .claude/copy.json`, `cat ${LOCAL}`, `sed -n 1,5p ${LOCAL} | tee .claude/copy.json`, `grep present ${LOCAL}`])
        assert.equal(call(p, 'Bash', { command }).verdict, PASS, command);
    const plain = project('presence-script-none');
    plain.file(LOCAL, mode({ X: 'a' }));
    for (const command of [nodeSwap, jqMove])
        assert.equal(call(plain, 'Bash', { command }).verdict, PASS, `no word saved: ${command}`);
});

test('who answers under auto-run: a sed that names the key and no value is stopped', () =>
{
    const p = project('presence-sed');
    p.file(LOCAL, mode(on('present')));
    const got = call(p, 'Bash', { command: `sed -i.bak '/${WHO}/d' ${LOCAL}` });
    assert.ok(STOPS.includes(String(got.verdict)), got.text.slice(0, 300));
    assert.match(got.text, /changes ALFRED_CODE_AUTO_RUN_PRESENCE/);
});
