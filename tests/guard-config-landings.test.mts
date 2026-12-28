// What lands in a guarded file (guard-config-protection-helpers.mts, -landed.mts, -switches.mts): an edit over CRLF lines, a
// folder copied over the project, and `disableAllHooks` set to false by a script. Each row drives the hook as its own
// process; a command is read as text and never run.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { verdictOf } from '../scripts/hook-test-env.mts';
import { TMP, project } from './audit-2026-11-03-guard-asks-fixture.mts';
import type { Project } from './audit-2026-11-03-guard-asks-fixture.mts';

const HOOKS = path.join(import.meta.dirname, '..', 'stack', 'hooks');
const SETTINGS = '.claude/settings.json';
const LINES = ['{', '  "env": { "A": "1" },', '  "enabledPlugins": { "alfred-code@envoydev": true },', '  "permissions": { "allow": [] }', '}', ''];
const PASS = 0;

function seeded(name: string, eol: string = '\n'): Project
{
    const p = project(name);
    p.file(SETTINGS, LINES.join(eol));
    p.file('dist/index.js', 'x\n');
    p.file('tpl/.claude/hooks/shell-guards.js', 'x\n');
    return p;
}
function judge(p: Project, tool: string, input: Record<string, unknown>): unknown
{
    const run = spawnSync(process.execPath, [path.join(HOOKS, 'guard-config-protection.js')], { input: JSON.stringify({ tool_name: tool, tool_input: input, session_id: 'landings', cwd: p.root }), encoding: 'utf8', cwd: p.root, timeout: 60000,
        env: { ...p.env, CLAUDE_PLUGIN_ROOT: HOOKS } });
    assert.equal(run.status, 0, `${tool}: exit ${run.status} ${String(run.stderr).slice(0, 200)}`);
    return verdictOf(run);
}
const P = seeded('landings');
function rows(name: string, cases: Array<[string, unknown]>, tool: string = 'Bash'): void
{
    test(name, () => { for (const [command, want] of cases) assert.equal(judge(P, tool, { command }), want, `${tool}: ${command}`); });
}

test('an edit over two lines of a CRLF file is read as it lands', () =>
{
    assert.ok(P.root.startsWith(TMP), 'the project is the suite\'s own');
    const p = seeded('crlf', '\r\n');
    const at = path.join(p.root, SETTINGS);
    const edit = (from: string, to: string) => judge(p, 'Edit', { file_path: at, old_string: from, new_string: to });
    assert.equal(edit('  "enabledPlugins": { "alfred-code@envoydev": true },\n  "permissions"', '  "permissions"'), 'ask', 'the core plugin is dropped');
    assert.equal(edit('  "env": { "A": "1" },\n  "enabledPlugins"', '  "env": {},\n  "enabledPlugins"'), PASS, 'another key');
    assert.equal(judge(p, 'mcp__fs__edit_file', { path: at, edits: [{ oldText: '{ "alfred-code@envoydev": true },\n', newText: '{},\n' }] }), 'ask', 'the same by an MCP edit');
    const vars = p.file('.alfred/variables.json', ['{', '  "Name": "a",', '  "AllowWriteOutside": [', '    "~/a"', '  ]', '}', ''].join('\r\n'));
    const key = '  "Name": "a",\n  "AllowWriteOutside": [';
    assert.equal(judge(p, 'Edit', { file_path: vars, old_string: key, new_string: key.replace('\n', '\n  "Z": 2,\n') }), PASS, 'a key beside a list that stays as it is');
    assert.equal(judge(p, 'Edit', { file_path: vars, old_string: '[\n    "~/a"', new_string: '[\n    "~/b",\n    "~/a"' }), 'ask', 'a new folder on the list');
    fs.writeFileSync(at, LINES.join('\n'));
    assert.equal(edit('  "enabledPlugins": { "alfred-code@envoydev": true },\n  "permissions"', '  "permissions"'), 'ask', 'LF, as before');
});
test('a link to nowhere under the name of a guard file still asks', { skip: process.platform === 'win32' && 'a link needs a right on Windows' }, () =>
{
    const p = seeded('links');
    fs.mkdirSync(path.join(p.root, 'gone/.claude/hooks'), { recursive: true });
    fs.symlinkSync('/nowhere/x', path.join(p.root, 'gone/.claude/hooks/shell-guards.js'));
    fs.mkdirSync(path.join(p.root, 'lost'));
    fs.symlinkSync('/nowhere/x', path.join(p.root, 'lost/.claude'));
    for (const command of ['cp -r gone/. .', 'cp -r lost/. .']) assert.equal(judge(p, 'Bash', { command }), 'ask', command);
});
rows('a folder copied over the project asks for the guard file it holds', [
    ['cp -r dist/. .', PASS],
    ['rsync -a dist/ ./', PASS],
    ['cp -r tpl/. .', 'ask'],
    ['cp -r missing/. .', 'ask'],
    ['tar -xf x.tar -C dist && cp -r dist/. .', 'ask'],
    ['cp -r tpl/. dist && cp -r dist/. .', 'ask'],
    ['mkdir -p dist/.claude/hooks && echo x > dist/.claude/hooks/shell-guards.js && cp -r dist/. .', 'ask'],
]);
fs.mkdirSync(path.join(P.root, 'empty'));
rows('a sync that deletes, and an option past the first operand, reach the guard files', [
    ['rsync -a --delete dist/ ./', 'ask'],
    ['rsync -a --del dist/ ./', 'ask'],
    ['rsync -a --delete-after dist/ ./', 'ask'],
    ['rsync -a --delete-excluded dist/ ./', 'ask'],
    ['rsync -a --remove-source-files dist/ ./', 'ask'],
    ['rsync -a --delete empty/ .claude/hooks/', 'ask'],
    ['truncate -s 0 b.txt -s .claude/hooks/shell-guards.js', 'ask'],
]);
rows('a copy with a word the shell or xargs supplies is not exempt', [
    ['OPTS=--delete; rsync -a $OPTS dist/ ./', 'ask'],
    ['OPTS="-a --delete" && rsync $OPTS dist/ ./', 'ask'],
    ['opts=(-a --delete); rsync "${opts[@]}" dist/ ./', 'ask'],
    ['echo --delete | xargs rsync -a dist/ ./', 'ask'],
    ['echo evil/. | xargs cp -t . -r dist/.', 'ask'],
]);
rows('a download a redirect lays over a settings file asks, as one with -o does', [
    ['curl -s https://example.com/s.json > .claude/settings.json', 'ask'],
    ['curl -s "https://example.com/s?a=1&b=2" > .claude/settings.json', 'ask'],
    ['wget -qO- https://example.com/s.json > .claude/settings.local.json', 'ask'],
    ['curl -s -o .claude/settings.json https://example.com/s.json', 'ask'],
    ['curl -s https://example.com/s.json > out.json', PASS],
    ['curl -s https://example.com/s.json > .claude/notes.md', PASS],
    ['curl -s https://example.com/s.json > out.json; echo "{}" > .claude/settings.local.json', PASS],
]);
const python = (line: string): string => `python3 - <<'E'\nimport json\np='${SETTINGS}'\nd=json.load(open(p))\n${line}\njson.dump(d,open(p,'w'))\nE`;
rows('disableAllHooks set to false by Python is no switch-off', [
    [python("d['disableAllHooks']=False"), PASS],
    [python("d['disableAllHooks']=True"), 'ask'],
    [python("d['disableAllHooks']=False\nd['disableAllHooks']=True"), 'ask'],
    [python("d['disableAllHooks']=False or True"), 'ask'],
    [python("d['disableAllHooks']=False if d else True"), 'ask'],
    [python("d['disableAllHooks']=False;x=1"), PASS],
]);
const powershell = (line: string): string => `$j = Get-Content ${SETTINGS} | ConvertFrom-Json; ${line}; $j | ConvertTo-Json | Set-Content ${SETTINGS}`;
rows('disableAllHooks set to $false is no switch-off', [
    [powershell('$j.disableAllHooks = $false'), PASS],
    [powershell('$j.disableAllHooks = $true'), 'ask'],
    [powershell('$j.disableAllHooks = $false -eq 1'), 'ask'],
], 'PowerShell');
// A find rename matched by name takes the protected file wherever it stands under the start folder.
rows('a find rename of a protected name from the project root asks, as the written-out one does', [
    ["find . -name settings.json -exec mv {} {}.bak \\;", 'ask'],
    ["find . -name .mcp.json -exec mv {} {}.bak \\;", 'ask'],
    ["find . -type f -name variables.json -execdir mv '{}' '{}.old' ';'", 'ask'],
    ["find . -name '*.claude' -exec mv {} {}.bak \\;", 'ask'],
    ["find \"$PWD\" -iname SETTINGS.LOCAL.JSON -exec git mv {} {}.bak \\;", 'ask'],
    ["cd dist && find .. -name settings.json -exec mv {} {}.bak \\;", 'ask'],
    ["find .claude -name settings.json -exec mv {} {}.bak \\;", 'ask'],
    ["find dist -name settings.json -exec mv {} {}.bak \\;", PASS],
    ["find . -name '*.json' -exec mv {} {}.bak \\;", PASS],
    ["find . -name '*.md' -exec mv {} {}.bak \\;", PASS],
    ["find . -type f -exec mv {} {}.bak \\;", PASS],
    ["find . -name settings.json -exec cat {} \\;", PASS],
    ["find . -name settings.json", PASS],
    ["find . -not -name settings.json -exec mv {} {}.bak \\;", PASS],
]);
rows('a find that removes guard files asks, as the written-out removal does', [
    ['find -name settings.json -exec mv {} {}.bak \\;', 'ask'],
    ['find . -name settings.json -delete', 'ask'],
    ['find . -name .claude -exec rm -rf {} +', 'ask'],
    ["find . -name variables.json -execdir rm '{}' \\;", 'ask'],
    ['find . -name .mcp.json -ok rm {} \\;', 'ask'],
    ['find .claude -delete', 'ask'],
    ['find .claude/hooks -type f -delete', 'ask'],
    ['find .alfred -delete', 'ask'],
    ["find .claude -name '*.json' -delete", 'ask'],
    ["find . -name settings.json -path './.claude/*' -delete", 'ask'],
    ["find . -name settings.json -not -path './node_modules/*' -delete", 'ask'],
    ["find . -name variables.json -path './infra/*' -exec mv {} {}.bak \\;", PASS],
    ["find . -name settings.json -not -path './.claude/*' -delete", PASS],
    ['find . -path ./.claude -prune -o -name settings.json -exec mv {} {}.bak \\;', PASS],
    ["find . -name '*.json' -delete", PASS],
    ["find . -name '*.log' -delete", PASS],
    ["find . -name '*.tmp' -exec rm {} +", PASS],
    ['find . -name node_modules -type d -prune -exec rm -rf {} +', PASS],
    ['find . -type f -delete', PASS],
    ['find . -name .DS_Store -delete', PASS],
    ['find -name .DS_Store -delete', PASS],
    ['find dist -delete', PASS],
    ['find .alfred/tmp -delete', PASS],
    ["find .claude -name '*.log' -delete", PASS],
    ['find .claude -name .DS_Store -delete', PASS],
    ['find .claude -type d -empty -delete', PASS],
    ['find .claude -type f', PASS],
    // behind an `-o` a path test binds one branch alone, so only a prune keeps a file out
    ["find . -path './infra/*' -o -name settings.json -exec mv {} {}.bak \\;", 'ask'],
    ["find . -not -path './.claude/*' -o -name settings.json -delete", 'ask'],
    ["find . -name '.claude*' -exec rm -rf {} +", 'ask'],
    // a glob that cannot be built keeps nothing out
    ["find . -name settings.json -not -path './[x*' -delete", 'ask'],
    ["find . -name settings.json -not -path './[z-a]*' -delete", 'ask'],
    ["find . -path './[x' -prune -o -name settings.json -delete", 'ask'],
]);
// `robocopy <dir> . /MIR` deletes what the source lacks and overwrites the rest: the guard files under the destination go.
const MIRRORS: Array<[string, unknown]> = [
    ['robocopy tpl . /MIR', 'ask'],
    ['robocopy.exe dist .claude /mir /NFL', 'ask'],
    ['robocopy dist . /E /PURGE', 'ask'],
    ['cmd /c robocopy dist . /MIR', 'ask'],
    ['cmd /c "robocopy dist . /MIR"', 'ask'],
    ['powershell -Command "robocopy dist . /MIR"', 'ask'],
    ['cd dist && robocopy ../tpl .. /MIR', 'ask'],
    ['robocopy dist out /MIR', PASS],
    ['robocopy . ../backup /E', PASS],
    ['robocopy . ../backup /MIR', PASS],
    ['robocopy dist . /MIR /L', PASS],
    ['robocopy dist . /E', PASS],
    ['echo "robocopy dist . /MIR"', PASS],
    ['robocopy tpl . //MIR', 'ask'],
    ['cmd //c "robocopy tpl . /MIR"', 'ask'],
    ['robocopy /MIR /E /R:1 tpl .', 'ask'],
    ['robocopy //MIR //XF tpl .claude', 'ask'],
    ['robocopy /MIR . ../backup', PASS],
    ['robocopy /MIR tpl out', PASS],
    ['robocopy tpl . //MIR //L', PASS],
];
rows('a robocopy that mirrors over the guard files asks, in Bash', MIRRORS);
rows('a robocopy that mirrors over the guard files asks, in PowerShell', [
    ...MIRRORS, ['robocopy dist\\x .claude\\hooks /MIR', 'ask'],
    ['robocopy tpl "$PWD\\.claude" /MIR', 'ask'],
    ['robocopy tpl ${PWD}\\.claude\\hooks /MIR', 'ask'],
    ['robocopy tpl "$PWD\\out" /MIR', PASS],
], 'PowerShell');
