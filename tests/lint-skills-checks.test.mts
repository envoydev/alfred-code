// The parity lint's file walks and name lists against the tree the TypeScript conversion left: checks 30, 32 and 56 read
// the `.mts` code beside the thin `.js` entries, check 40 knows every tool the Claude Code tools reference lists, and
// check 29 names the hook module that holds the ORCHESTRATION roster.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { capabilityClaimFiles, lintAgentTools, lintAskTemplates, lintCapabilityClaims, lintHtmlSeatPins, lintOrchestrationRoster, lintRetiredLive, lintRetiredNames, stackTextFiles, voiceSweep } from '../scripts/lint-skills.mts';

/** A throwaway tree holding `files` (a path relative to its root -> the text), removed when the test ends. */
function tree(t: TestContext, files: Record<string, string>): string
{
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lint-skills-checks-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    for (const [rel, text] of Object.entries(files))
    {
        fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
        fs.writeFileSync(path.join(root, rel), text);
    }
    return root;
}

test('check 30 reads a hook command module, not only the thin .js entries', (t) =>
{
    const root = tree(t, {
        'stack/rules/r.md': '# r\n',
        'stack/hooks/guard-x-command.mts': '// A PreToolUse deny rule blocks the Bash cat of a protected file in every project that installs it.\n',
        'scripts/install/a.mts': 'export {};\n',
        'setup-plugin/README.md': '# s\n',
    });
    const files = capabilityClaimFiles(root);
    assert.ok(files.some((f) => f.path === 'stack/hooks/guard-x-command.mts'), files.map((f) => f.path).join(', '));
    const found = lintCapabilityClaims(files);
    assert.equal(found.length, 1, found.join('\n'));
    assert.match(found[0] ?? '', /^stack\/hooks\/guard-x-command\.mts:1 asserts a harness capability/);
});

test('check 32 sweeps .mts code for characters nobody can see, and shipped .mts for em-dashes', (t) =>
{
    const root = tree(t, {
        'stack/hooks/a.mts': "const bom = '\uFEFF';\n",
        'stack/hooks/b.mts': '// one \u2014 two\n',
        'scripts/c.mts': '// three \u2014 four\n',
        'tests/d.mts': "const zwsp = '\u200B'; // five \u2014 six\n",
        'setup-plugin/x.md': '# x\n',
        'meta/y.json': '{}\n',
    });
    const { dashed, hidden } = voiceSweep(root);
    assert.deepEqual(dashed, ['stack/hooks/b.mts:1'], 'shipped .mts carries house voice; scripts/ and tests/ are swept for hidden characters only');
    assert.deepEqual(hidden, ['hidden character U+FEFF at stack/hooks/a.mts:1 - write it as an escape', 'hidden character U+200B at tests/d.mts:1 - write it as an escape']);
});

test('check 56 reads the shipped .mts code under stack/', (t) =>
{
    const root = tree(t, { 'stack/hooks/a-command.mts': '// pairs with the ponytail plugin\n' });
    const found = lintRetiredNames(stackTextFiles(root));
    assert.equal(found.length, 1, found.join('\n'));
    assert.match(found[0] ?? '', /^stack\/hooks\/a-command\.mts:1 names the retired 'ponytail' plugin/);
});

test('check 40 takes every tool name the tools reference lists (read 2026-12-26)', () =>
{
    const listed = ['CodeHost', 'ListConnectors', 'ListPlugins', 'ListSkills', 'McpEvents', 'ReadNotifications', 'REPL', 'SearchMcpRegistry', 'SearchPlugins', 'SearchSkills', 'SubagentHandback', 'SuggestConnectors', 'SuggestPluginInstall', 'SuggestSkills'];
    assert.deepEqual(lintAgentTools('agents/x.md', `tools: Read, ${listed.join(', ')}\n`), []);
});

test('check 29 names the hook module that holds ORCHESTRATION', () =>
{
    const hook = 'const ORCHESTRATION = /^(task-solve|loop-quality)$/;\n';
    assert.deepEqual(lintOrchestrationRoster(['task-solve'], hook), []);
    const missing = lintOrchestrationRoster(['task-design'], hook);
    assert.equal(missing.length, 1, missing.join('\n'));
    assert.match(missing[0] ?? '', /^task-design declares .* guard-fresh-session-start-command\.mts's ORCHESTRATION list/);
    assert.match(lintOrchestrationRoster([], 'no roster line\n')[0] ?? '', /^guard-fresh-session-start-command\.mts: no /);
});

// V51-1 (audit 2026-12-04): check 61's message names the hook module that holds OTHER_RE.
test('check 61 names the hook module that holds OTHER_RE', () =>
{
    const block = ['```ask', 'Go on?', "- 'Go (Recommended)' - build it", "- 'Stop' - say why in Other", '```'].join('\n');
    assert.match(lintAskTemplates([{ file: 'x.md', text: block }], /in Other/).join('\n'), /\(guard-stop-contract-command\.mts OTHER_RE\)/);
});

test('check 76: a catalog skill on the retired list is flagged', () =>
{
    assert.deepStrictEqual(lintRetiredLive(['a', 'b'], ['c', 'b']), ['b is a catalog skill and on retired.skills: the update would remove the live copy (check 76)']);
    assert.deepStrictEqual(lintRetiredLive(['a'], ['c']), []);
});

test('check 60b: a seat whose frontmatter is no YAML ends in findings, never in a crash that hides check 18', (t) =>
{
    const read = fs.readFileSync;
    const broken = path.join('stack', 'agents', 'evidence-gatherer.md');
    t.mock.method(fs, 'readFileSync', ((file: fs.PathOrFileDescriptor, options: BufferEncoding) =>
        (String(file).endsWith(broken) ? '---\nname: evidence-gatherer\ndescription: Use when a: b: c\n---\nbody\n' : read(file, options))) as typeof fs.readFileSync);
    const found = lintHtmlSeatPins();
    assert.ok(found.length > 0, 'the seat has no pin to show');
    assert.ok(found.every((line) => line.includes("'evidence-gatherer'")), found.join('\n'));
});
