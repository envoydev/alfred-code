// The texts nothing runs (guard-catastrophic-rm-spans.mts): a comment, a search's pattern, the words `gh` sends, a printed line,
// a commit message and the body of a printed heredoc. A delete or a marketplace removal named in one is no act. Each row drives
// the hook as its own process; the command is read as text and never run.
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
const DIR = realLong(fs.mkdtempSync(path.join(os.tmpdir(), 'rm-prose-')));
test.after(() => fs.rmSync(DIR, { recursive: true, force: true }));

function judge(command: string, tool: string = 'Bash'): unknown
{
    const run = spawnSync(process.execPath, [HOOK], { input: JSON.stringify({ tool_name: tool, tool_input: { command }, session_id: 'rm-prose', cwd: DIR }), encoding: 'utf8', cwd: DIR, timeout: 60000, env: { ...process.env, CLAUDE_PROJECT_DIR: DIR } });
    assert.equal(run.status, 0, `${command}: exit ${run.status} ${String(run.stderr).slice(0, 200)}`);
    return verdictOf(run);
}
const PASS = 0;
function rows(name: string, want: unknown, commands: string[], tool: string = 'Bash'): void
{
    test(name, () => { for (const command of commands) assert.equal(judge(command, tool), want, `${tool}: ${command}`); });
}
const REMOVAL = 'claude plugin marketplace remove x';
const doc = (before: string, after: string = ''): string => `${before} <<'E'\n${REMOVAL}\nE${after}`;

rows('a delete in a text nothing runs is no delete', PASS, [
    'grep -nE "foo|rm -rf ~" f',
    'rg "rm -rf /|rm -rf ~" .',
    "git log --grep='x; rm -rf ~'",
    'gh pr create --title x --body "fix; rm -rf ~ asks"',
    'echo "done; rm -rf . was skipped"',
    'ls # then; rm -rf .',
]);
rows('the same text where something runs it asks', 'ask', [
    'echo "x; rm -rf /" | sh',
    'echo "x; rm -rf /" > a.sh; bash a.sh',
    'eval "$(true; echo "x; rm -rf ~")"',
    'rg --pre "x; rm -rf /" a',
    'git grep -O"x; rm -rf ~" p',
    'grep -E "x; rm -rf /" f | bash',
    'grep "a; b" f || rm -rf ~',
    'gh pr create --body "$(cd /; rm -rf ~)"',
    'bash -c "grep x f; rm -rf ~"',
    'echo "a # b"; rm -rf .',
    'ls x#; rm -rf .',
    'ls # x\nrm -rf .',
]);
rows('a delete behind a PowerShell block comment asks', 'ask', ['<# x #> Remove-Item -Recurse -Force .', 'Write-Host "<#"; Remove-Item -Recurse .; "#>"'], 'PowerShell');
rows('a marketplace removal in a note, a message or a comment is no removal', PASS, [
    doc('cat > note.md'),
    doc('cat', '\n').replace("<<'E'", "<<'E' > note.md"),
    doc('cat > note.md', '\ngit add note.md && git commit -m note'),
    doc('cat > note.md', '\ngh pr create --body-file note.md'),
    doc('git commit -m "$(cat', '\n)"'),
    doc('gh pr create --body "$(cat', '\n)"'),
    `git commit -m "docs: say it\n\n${REMOVAL}"`,
    `ls # ${REMOVAL}`,
]);
rows('a marketplace removal something runs is still denied', 'deny', [
    REMOVAL,
    doc('bash'),
    doc('cat').replace("<<'E'", "<<'E' | bash"),
    doc('cat > x.sh', '\nbash x.sh'),
    doc('cat > f', '\nX=$(cat f); eval "$X"'),
    doc('cat > f', '\nbash -c "$(cat f)"'),
    doc('cat > f', '\nssh h < f'),
    doc('cat > f', '\nxargs -I{} sh -c "{}" < f'),
    doc('cat > f', '\nwhile read l; do $l; done < f'),
    doc('(cat', '\n) | bash'),
    doc('X=$(cat', '\n); eval "$X"'),
    doc('ssh h'),
    `git commit -m "a\nb" && ${REMOVAL}`,
    `ssh h "\n${REMOVAL}\n"`,
    `ls # x\n${REMOVAL}`,
]);
