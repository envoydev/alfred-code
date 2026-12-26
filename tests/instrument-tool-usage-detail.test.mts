// instrument-tool-usage-detail.test.mts - the hint one tool call is logged as, per tool family (stack/hooks/instrument-tool-usage-detail.mts).
import test from 'node:test';
import assert from 'node:assert';
import { detailOf, hint } from '../stack/hooks/instrument-tool-usage-detail.mts';

const TOKEN = `ghp_${'a1B2'.repeat(9)}`;
const ROWS: [what: string, tool: string, input: Record<string, unknown>, detail: unknown][] = [
    ['a skill by its slug', 'Skill', { skill: 'code-review', args: 'x' }, 'code-review'],
    ['a skill by the older name field', 'Skill', { name: 'task-solve' }, 'task-solve'],
    ['a skill call with no name', 'Skill', {}, null],
    ['a server the user registered', 'mcp__navigation__find_symbol', {}, 'navigation'], // mcp-fixture
    ['a plugin\'s server', 'mcp__plugin_tools_navigation__find_symbol', {}, 'navigation'], // mcp-fixture
    ['a plugin name with no server part', 'mcp__plugin_tools__find', {}, 'plugin_tools'], // mcp-fixture
    ['the seat of a dispatch', 'Agent', { subagent_type: 'code-reviewer', description: 'review it' }, 'code-reviewer'],
    ['the seat in the older spelling', 'Task', { subagentType: 'code-reviewer' }, 'code-reviewer'],
    ['a dispatch that names no seat', 'Task', { description: 'review it' }, 'review it'],
    ['a file by its base name', 'Read', { file_path: '/a/b/c.ts' }, 'c.ts'],
    ['a search by its pattern', 'Grep', { pattern: 'TODO' }, 'TODO'],
    ['a shell step by its description', 'Bash', { command: 'cat notes', description: 'read the notes' }, 'read the notes'],
    ['a command with a subcommand', 'Bash', { command: 'git commit -m "wip"' }, 'git commit'],
    ['a command and a path', 'Bash', { command: 'cat /home/me/notes' }, 'cat'],
    ['a command run by its path', 'Bash', { command: '/usr/bin/env node' }, null],
    ['an empty command', 'Bash', { command: '  ' }, null],
    ['a cmdlet, whose next word is an argument', 'PowerShell', { command: 'Get-Content notes' }, 'Get-Content'],
    ['a tool with nothing to show', 'TodoWrite', { todos: [] }, null],
];

for (const [what, tool, input, detail] of ROWS)
{
    test(`detailOf: ${what}`, () => { assert.strictEqual(detailOf(tool, input), detail); });
}

test('hint masks a token before it cuts, so no part of one is left', () =>
{
    assert.strictEqual(hint(`push with ${TOKEN}`), 'push with [redacted]');
    assert.strictEqual(hint(`${'d'.repeat(50)} ${TOKEN}`), `${'d'.repeat(50)} [redacted`);
});
