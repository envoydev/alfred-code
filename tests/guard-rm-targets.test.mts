// The flags and the targets the rm guard reads (guard-catastrophic-rm-target.mts): the letters rm and find take on either
// system, `.*` and `**`, and PowerShell's comma list. Each row drives the hook as its own process; the command is read as
// text and never run.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { isolateHookSuite, verdictOf } from '../scripts/hook-test-env.mts';
import { realLong } from '../scripts/test-paths.mts';

isolateHookSuite({ ownTmp: true });
const HOOK = path.join(import.meta.dirname, '..', 'stack', 'hooks', 'guard-catastrophic-rm.js');

const DIR = realLong(fs.mkdtempSync(path.join(os.tmpdir(), 'rm-targets-')));
test.after(() => fs.rmSync(DIR, { recursive: true, force: true }));

function judge(command: string, tool: string = 'Bash'): unknown
{
    const run = spawnSync(process.execPath, [HOOK], { input: JSON.stringify({ tool_name: tool, tool_input: { command }, session_id: 'rm-targets', cwd: DIR }), encoding: 'utf8', cwd: DIR, timeout: 60000, env: { ...process.env, CLAUDE_PROJECT_DIR: DIR } });
    assert.equal(run.status, 0, `${command}: exit ${run.status} ${String(run.stderr).slice(0, 200)}`);
    return verdictOf(run);
}
const PASS = 0;
function rows(name: string, cases: Array<[string, unknown]>, tool: string = 'Bash'): void
{
    test(name, () => { for (const [command, want] of cases) assert.equal(judge(command, tool), want, `${tool}: ${command}`); });
}

rows('the flags and the targets rm and find take', [
    ['rm -rfP ~', 'ask'],
    ['rm -rfx .', 'ask'],
    ['rm --recurs ~', 'ask'],
    ['rm -rf .*', 'ask'],
    ['rm -rf ~/.*', 'ask'],
    ['rm -rf ../.*', 'ask'],
    ['rm -rf **', 'ask'],
    ['find -E . -type f -delete', 'ask'],
    ['find -x . -delete', 'ask'],
    ['find -x dist -delete', 'ask'],
    ['rm -rf .cache*', PASS],
    ['rm -rf dist/**', PASS],
    ['find -E dist -type f -delete', PASS],
]);
rows('a quoted name with a space is one word', [
    ['rm -rf "a / b"', PASS],
    ['rm -rf "my folder / old"', PASS],
    ['rm -rf "Foo . Bar"', PASS],
    ['rm -rf "$HOME/My * Files"', PASS],
    ['rm -rf "a" / b', 'ask'],
    ['rm -rf "a / b" /', 'ask'],
    ['rm -rf \\" / \\"', 'ask'],
    ['rm -rf "a;b" /', 'ask'],
    ['rm -rf "x y" "$(pwd)"', 'ask'],
    ['eval rm -rf "a / b"', 'ask'],
    ['ssh host "cd /; rm -rf /"', 'ask'],
]);
rows('PowerShell: a quoted name with a space is one word', [
    ['Remove-Item -Recurse "my folder \\ x"', PASS],
    ['Remove-Item -Recurse "a b", .', 'ask'],
    ['Remove-Item -Recurse "a`" b" /', 'ask'],
], 'PowerShell');
rows('PowerShell: a comma list is its items', [
    ['Remove-Item -Recurse -Force ., x', 'ask'],
    ['Remove-Item x,. -Recurse -Force', 'ask'],
    ['Remove-Item -Path a,~ -Recurse', 'ask'],
    ['Get-ChildItem a, . | Remove-Item -Recurse -Force', 'ask'],
    ['Remove-Item -Recurse -Force dist, build', PASS],
    ['Get-ChildItem dist,build | Remove-Item -Recurse', PASS],
], 'PowerShell');
