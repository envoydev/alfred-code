// Cursor rule files, Task 1: the .mdc text of a store rule (install/cursor-rules/text.mts) and the marker on the hook side.
import test from 'node:test';
import assert from 'node:assert';
import { mdcText } from '../scripts/install/cursor-rules/text.mts';
import { RULE_MARKER, hasMarker, descriptionOf } from '../stack/hooks/rules-session-read.mts';
import * as nativeConstants from '../scripts/install/native-rules-constants.mts';
import * as hookSide from '../stack/hooks/rules-session-read.mts';

const PATH_RAW = '---\npaths: ["**/*.ts", "**/*.tsx"]\n---\n\n# TS\n\nBody.\n';
const PATH_MDC = `---\ndescription: "alfred-code rule typescript-conventions"\nglobs: **/*.ts, **/*.tsx\nalwaysApply: false\n---\n${RULE_MARKER}\n# TS\n\nBody.\n`;

test('text: a path rule maps paths to comma globs and alwaysApply false', () =>
{
    assert.strictEqual(mdcText(PATH_RAW, 'typescript-conventions'), PATH_MDC);
});

test('text: an always-on rule gets alwaysApply true and no globs line', () =>
{
    const raw = '---\ndescription: House baseline - security. Always-on rules.\n---\n\n# Security\n\nBody.\n';
    const out = mdcText(raw, 'alfred-security') as string;
    assert.ok(out.includes('description: "House baseline - security. Always-on rules."\n'));
    assert.ok(out.includes('\nalwaysApply: true\n'));
    assert.ok(!out.split('\n').some((line) => line.startsWith('globs:')));
    assert.ok(!out.includes('alwaysApply: false'));
});

test('text: a description with quote, colon and hash is one JSON-quoted line', () =>
{
    const raw = '---\ndescription: "a \\"b\\": c # d é"\n---\n\nBody.\n';
    const out = mdcText(raw, 'x') as string;
    const lines = out.split('\n').filter((line) => line.startsWith('description:'));
    assert.deepStrictEqual(lines, [`description: ${JSON.stringify('a "b": c # d é')}`]);
});

test('text: a block HTML comment is dropped, a fenced one kept', () =>
{
    const raw = '---\npaths: ["**/*.ts"]\n---\n<!-- note -->\nA\n```\n<!-- kept -->\n```\n';
    const out = mdcText(raw, 'x') as string;
    assert.ok(!out.includes('note'));
    assert.ok(out.includes('<!-- kept -->'));
});

test('text: CRLF in, LF out', () =>
{
    const out = mdcText(PATH_RAW.replace(/\n/g, '\r\n'), 'typescript-conventions') as string;
    assert.strictEqual(out, PATH_MDC);
    assert.ok(!out.includes('\r'));
});

test('text: a leading BOM is read as no BOM', () =>
{
    assert.strictEqual(mdcText(`\ufeff${PATH_RAW}`, 'typescript-conventions'), PATH_MDC);
});

test('text: a pattern holding a comma gives null', () =>
{
    assert.strictEqual(mdcText('---\npaths: ["src/{a,b}/*.ts"]\n---\n\nBody.\n', 'x'), null);
});

test('text: the marker is the first body line and hasMarker reads it', () =>
{
    const out = mdcText(PATH_RAW, 'typescript-conventions') as string;
    assert.strictEqual(hasMarker(out), true);
    assert.strictEqual(hasMarker(out.replace(`${RULE_MARKER}\n`, '')), false);
});

test('descriptionOf: quotes, escapes, CRLF and absence', () =>
{
    assert.strictEqual(descriptionOf('---\ndescription: plain one\n---\nB'), 'plain one');
    assert.strictEqual(descriptionOf('---\ndescription: \'single\'\n---\nB'), 'single');
    assert.strictEqual(descriptionOf('---\r\ndescription: "a \\"q\\""\r\n---\r\nB'), 'a "q"');
    assert.strictEqual(descriptionOf('---\npaths: ["a"]\n---\nB'), null);
    assert.strictEqual(descriptionOf('no frontmatter'), null);
});

test('descriptionOf: a doubled single quote, escapes in double quotes, a trailing comment and a block scalar', () =>
{
    assert.strictEqual(descriptionOf('---\ndescription: \'it\'\'s here\'\n---\nB'), 'it\'s here');
    assert.strictEqual(descriptionOf('---\ndescription: "a \\\\ b \\"q\\"" # note\n---\nB'), 'a \\ b "q"');
    assert.strictEqual(descriptionOf('---\ndescription: "one\\ntwo"\n---\nB'), 'one\ntwo');
    assert.strictEqual(descriptionOf('---\ndescription: plain words # a comment\n---\nB'), 'plain words');
    assert.strictEqual(descriptionOf('---\ndescription: a#b stays\n---\nB'), 'a#b stays');
    assert.strictEqual(descriptionOf('---\ndescription: >\n  folded\n---\nB'), null);
    assert.strictEqual(descriptionOf('---\ndescription: |-\n  literal\n---\nB'), null);
    assert.strictEqual(mdcText('---\ndescription: >\n  folded\n---\nBody.\n', 'blocky')?.split('\n')[1], 'description: "alfred-code rule blocky"');
});

test('descriptionOf: a long run of spaces is read in linear time', () =>
{
    const started = performance.now();
    assert.strictEqual(descriptionOf(`---\ndescription: word${' '.repeat(50000)}\n---\nB`), 'word');
    assert.strictEqual(descriptionOf(`---\ndescription: a${' '.repeat(50000)}!\n---\nB`), `a${' '.repeat(50000)}!`);
    assert.ok(performance.now() - started < 500);
});

test('descriptionOf: a comment-only value is no description', () =>
{
    assert.strictEqual(descriptionOf('---\ndescription: # only a comment\n---\nB'), null);
    assert.strictEqual(mdcText('---\ndescription: # only a comment\n---\nBody.\n', 'quiet')?.split('\n')[1], 'description: "alfred-code rule quiet"');
});

test('descriptionOf: an empty quoted value is no description', () =>
{
    assert.strictEqual(descriptionOf('---\ndescription: ""\n---\nB'), null);
    assert.strictEqual(descriptionOf('---\ndescription: \'\'\n---\nB'), null);
});

test('descriptionOf: text after a closing quote leaves the raw value', () =>
{
    assert.strictEqual(descriptionOf('---\ndescription: "a" tail\n---\nB'), '"a" tail');
    assert.strictEqual(descriptionOf('---\ndescription: \'a\' tail\n---\nB'), '\'a\' tail');
});

test('descriptionOf: a double-quoted value reads every JSON escape, and a bad one stays raw', () =>
{
    assert.strictEqual(descriptionOf('---\ndescription: "t\\tx \\u00e9"\n---\nB'), 't\tx \u00e9');
    assert.strictEqual(descriptionOf('---\ndescription: "bad \\q esc"\n---\nB'), 'bad \\q esc');
});

test('marker: native-rules-constants still exports the same marker and fence', () =>
{
    assert.strictEqual(nativeConstants.MARKER, RULE_MARKER);
    assert.strictEqual(nativeConstants.FRONTMATTER_FENCE, hookSide.FRONTMATTER_FENCE);
    assert.deepStrictEqual([...hookSide.CURSOR_RULES_DIR], ['.cursor', 'rules']);
    assert.strictEqual(hookSide.CURSOR_RULE_EXT, '.mdc');
});
