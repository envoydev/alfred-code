// Cursor rule files, Task 1: the .mdc text of a store rule (install/cursor-rules/text.mts) and the marker on the hook side.
// Task 2: the `cursor-rules:` stamp record (stamp-write.mts, stamp-read.mts).
// Task 3: the ownership plan, picked column (plan.mts).
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { cpuMs } from './cpu-fixture.mts';
import { mdcText } from '../scripts/install/cursor-rules/text.mts';
import { RULE_MARKER, hasMarker, descriptionOf } from '../stack/hooks/rules-session-read.mts';
import * as nativeConstants from '../scripts/install/native-rules-constants.mts';
import * as hookSide from '../stack/hooks/rules-session-read.mts';
import { renderStamp, readCursorRules } from '../scripts/install/stamp-command.mts';
import { RECORD_KEY, REMOVED_WHY } from '../scripts/install/cursor-rules/constants.mts';
import { cursorRulePlan, isStackCopy, sha256 } from '../scripts/install/cursor-rules/plan.mts';
import type { FileState, Facts, Verdict } from '../scripts/install/cursor-rules/types.mts';

const PATH_RAW = '---\npaths: ["**/*.ts", "**/*.tsx"]\n---\n\n# TS\n\nBody.\n';
const PATH_MDC = `---\ndescription: "alfred-code rule typescript-conventions"\nglobs: **/*.ts, **/*.tsx\nalwaysApply: false\n---\n${RULE_MARKER}\n# TS\n\nBody.\n`;

test('text: a path rule maps paths to comma globs and alwaysApply false', () =>
{
    assert.strictEqual(mdcText(PATH_RAW, 'typescript-conventions'), PATH_MDC);
});

// Review M1: the hook counts a copy only up to 65,536 bytes, so a longer file would reach Cursor twice - it gets no file.
test('text: a file of 65536 bytes is written, one of 65537 gets no file', () =>
{
    const fixed = Buffer.byteLength(mdcText('x', 'big') as string) - 1;
    const at = (bytes: number) => mdcText('x'.repeat(bytes - fixed), 'big');
    assert.strictEqual(Buffer.byteLength(at(65536) as string), 65536);
    assert.strictEqual(at(65537), null);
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
    const cpu = cpuMs(() =>
    {
        assert.strictEqual(descriptionOf(`---\ndescription: word${' '.repeat(50000)}\n---\nB`), 'word');
        assert.strictEqual(descriptionOf(`---\ndescription: a${' '.repeat(50000)}!\n---\nB`), `a${' '.repeat(50000)}!`);
    });
    assert.ok(cpu < 500, `${Math.round(cpu)} ms of CPU`);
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

test('descriptionOf: a whitespace-only quoted value is no description', () =>
{
    assert.strictEqual(descriptionOf('---\ndescription: "  "\n---\nB'), null);
    assert.strictEqual(descriptionOf('---\ndescription: \'  \'\n---\nB'), null);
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

const H1 = 'a'.repeat(64);
const H2 = '0123456789abcdef'.repeat(4);
const stampFields = (extra: Record<string, unknown>) => ({
    repoUrl: 'https://example.invalid/repo', ref: 'main', sha: 'abc', version: '1.0.0', installed: '2026-12-21T00:00:00Z', action: 'install', scope: 'project',
    hooks: [], alwaysRules: [], ...extra,
}) as unknown as Parameters<typeof renderStamp>[0];

test('stamp: renderStamp writes cursor-rules sorted after created-dirs', () =>
{
    const lines = renderStamp(stampFields({ createdDirs: ['.cursor'], cursorRules: { b: H1, a: H2 } })).split('\n');
    const at = lines.indexOf(`${RECORD_KEY}: a=${H2},b=${H1}`);
    assert.ok(at > 0);
    assert.strictEqual(lines[at - 1], 'created-dirs: .cursor');
});

test('stamp: no record, no line', () =>
{
    assert.ok(!renderStamp(stampFields({ cursorRules: {} })).split('\n').some((l) => l.startsWith('cursor-rules:')));
    assert.ok(!renderStamp(stampFields({})).split('\n').some((l) => l.startsWith('cursor-rules:')));
});

test('stamp: readCursorRules drops a bad name and a bad hash', () =>
{
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cursor-stamp-'));
    try
    {
        const file = path.join(dir, 'stamp');
        fs.writeFileSync(file, `source: x\ncursor-rules: ok=${H2},../x=${H2},y=zz,Up=${H1.toUpperCase()}\n`);
        assert.deepStrictEqual({ ...readCursorRules(file) }, { ok: H2 });
        assert.deepStrictEqual({ ...readCursorRules(path.join(dir, 'absent')) }, {});
    }
    finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('stamp: readCursorRules of no stamp is {}', () =>
{
    assert.deepStrictEqual({ ...readCursorRules(null) }, {});
});

test('stamp: a bad entry is not written', () =>
{
    const line = (rules: Record<string, string>) => renderStamp(stampFields({ cursorRules: rules })).split('\n').find((l) => l.startsWith('cursor-rules:'));
    assert.strictEqual(line({ ok: H1, '../x': H1, Up: H1, y: 'zz', z: H1.toUpperCase(), 'a,b': H1 }), `cursor-rules: ok=${H1}`);
    assert.strictEqual(line({ '../x': H1, y: 'zz' }), undefined);
});

test('stamp: a record written by renderStamp reads back the same', () =>
{
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cursor-stamp-'));
    try
    {
        const file = path.join(dir, 'stamp');
        fs.writeFileSync(file, renderStamp(stampFields({ cursorRules: { 'b-rule': H1, a_rule: H2, 'c.rule': H1 } })));
        assert.deepStrictEqual({ ...readCursorRules(file) }, { 'b-rule': H1, a_rule: H2, 'c.rule': H1 });
    }
    finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('stamp: readCursorRules builds a record with no prototype', () =>
{
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cursor-stamp-'));
    try
    {
        const file = path.join(dir, 'stamp');
        fs.writeFileSync(file, `source: x\ncursor-rules: ok=${H2}\n`);
        const record = readCursorRules(file);
        assert.strictEqual((record as Record<string, unknown>).constructor, undefined);
        assert.strictEqual(Object.getPrototypeOf(record), null);
        assert.strictEqual(Object.getPrototypeOf(readCursorRules(null)), null);
    }
    finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// Task 3: the ownership plan, picked column (install/cursor-rules/plan.mts).
const PLAN_RAW = '---\npaths: ["**/*.ts"]\n---\n\n# TS\n\nBody.\n';
const WANT = mdcText(PLAN_RAW, 'ts') as string;
const COMMA = mdcText('---\npaths: ["a,b"]\n---\n\nBody.\n', 'ts');
const MOVED = mdcText(PLAN_RAW.replace('Body.', 'Moved body.'), 'ts') as string;
const picked = (facts: Partial<Facts>): Verdict => cursorRulePlan({ mode: 'picked', state: { kind: 'absent' }, recorded: undefined, held: true, want: WANT, tracked: false, ...facts });
const fileOf = (text: string): FileState => ({ kind: 'file', text });

test('plan picked: a tracked file at local scope drops the record and leaves the file', () =>
{
    assert.deepStrictEqual(picked({ tracked: true, state: fileOf(WANT), recorded: sha256(WANT) }), { action: 'drop' });
    assert.deepStrictEqual(picked({ tracked: true, state: fileOf(WANT), recorded: undefined }), { action: 'drop' });
    assert.deepStrictEqual(picked({ tracked: true }), { action: 'drop' });
});

test('plan picked: an unreadable file is kept and reported', () =>
{
    assert.deepStrictEqual(picked({ state: { kind: 'unreadable' }, recorded: sha256(WANT) }), { action: 'unread' });
});

test('plan picked: a link or another kind at the name is told and its record dropped', () =>
{
    assert.deepStrictEqual(picked({ state: { kind: 'link' } }), { action: 'tell', dropRecord: true });
    assert.deepStrictEqual(picked({ state: { kind: 'other' }, recorded: H1 }), { action: 'tell', dropRecord: true });
});

test('plan picked: absent and held writes fresh', () =>
{
    assert.deepStrictEqual(picked({}), { action: 'write', text: WANT, fresh: true });
    assert.deepStrictEqual(picked({ recorded: sha256(WANT) }), { action: 'write', text: WANT, fresh: true });
});

test('plan picked: absent, recorded and not held drops the record', () =>
{
    assert.deepStrictEqual(picked({ held: false, want: undefined, recorded: H1 }), { action: 'drop' });
    assert.deepStrictEqual(picked({ want: COMMA, recorded: H1 }), { action: 'drop' });
});

test('plan picked: absent with no record and nothing to write does nothing', () =>
{
    assert.deepStrictEqual(picked({ held: false, want: undefined }), { action: 'none' });
    assert.deepStrictEqual(picked({ want: COMMA }), { action: 'none' });
});

test('plan picked: an unmarked file is the user\'s own, told with its record dropped', () =>
{
    assert.deepStrictEqual(picked({ state: fileOf('# mine\n') }), { action: 'tell', dropRecord: true });
    assert.deepStrictEqual(picked({ state: fileOf('# mine\n'), recorded: H1 }), { action: 'tell', dropRecord: true });
});

test('plan picked: marked, bytes differ from both the record and this run\'s text is told', () =>
{
    const edited = `${WANT}extra line\n`;
    assert.deepStrictEqual(picked({ state: fileOf(edited), recorded: sha256(WANT) }), { action: 'tell', dropRecord: false });
    assert.deepStrictEqual(picked({ state: fileOf(edited), recorded: undefined }), { action: 'tell', dropRecord: false });
});

test('plan picked: the stack\'s copy of a rule no longer held is removed', () =>
{
    assert.deepStrictEqual(picked({ held: false, want: undefined, state: fileOf(WANT), recorded: sha256(WANT) }), { action: 'remove', why: REMOVED_WHY.unpicked });
});

test('plan picked: a comma pattern removes the stack\'s copy', () =>
{
    assert.deepStrictEqual(picked({ want: COMMA, state: fileOf(WANT), recorded: sha256(WANT) }), { action: 'remove', why: REMOVED_WHY.comma });
});

test('plan picked: the same text with its record is kept', () =>
{
    assert.deepStrictEqual(picked({ state: fileOf(WANT), recorded: sha256(WANT) }), { action: 'keep' });
});

test('plan picked: marked, no record, bytes equal claims', () =>
{
    assert.deepStrictEqual(picked({ state: fileOf(WANT), recorded: undefined }), { action: 'claim' });
});

test('plan picked: recorded hash stale, bytes equal this run\'s text claims', () =>
{
    assert.deepStrictEqual(picked({ state: fileOf(WANT), recorded: sha256(MOVED) }), { action: 'claim' });
});

test('plan picked: the stack\'s copy whose store text moved is rewritten', () =>
{
    assert.deepStrictEqual(picked({ state: fileOf(MOVED), recorded: sha256(MOVED) }), { action: 'write', text: WANT, fresh: false });
});

test('plan picked: a stale record with a user edit is not the stack\'s', () =>
{
    assert.deepStrictEqual(picked({ state: fileOf(`${MOVED}x`), recorded: sha256(MOVED) }), { action: 'tell', dropRecord: false });
});

test('plan: isStackCopy needs the marker, then the record or the new text', () =>
{
    assert.strictEqual(isStackCopy(WANT, sha256(WANT), undefined), true);
    assert.strictEqual(isStackCopy(WANT, undefined, WANT), true);
    assert.strictEqual(isStackCopy(WANT, undefined, undefined), false);
    assert.strictEqual(isStackCopy(WANT, undefined, null), false);
    assert.strictEqual(isStackCopy(WANT.replace(`${RULE_MARKER}\n`, ''), undefined, WANT.replace(`${RULE_MARKER}\n`, '')), false);
    assert.strictEqual(sha256('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
});

const unpicked = (facts: Partial<Facts>): Verdict => cursorRulePlan({ mode: 'unpicked', state: { kind: 'absent' }, recorded: undefined, held: true, want: WANT, tracked: false, ...facts });
const uninstall = (facts: Partial<Facts>): Verdict => cursorRulePlan({ mode: 'uninstall', state: { kind: 'absent' }, recorded: undefined, held: false, want: undefined, tracked: false, ...facts });

test('plan unpicked: a tracked file drops the record and is left', () =>
{
    assert.deepStrictEqual(unpicked({ tracked: true, state: fileOf(WANT), recorded: sha256(WANT) }), { action: 'drop' });
    assert.deepStrictEqual(unpicked({ tracked: true }), { action: 'drop' });
});

test('plan unpicked: absent, no record does nothing', () =>
{
    assert.deepStrictEqual(unpicked({}), { action: 'none' });
    assert.deepStrictEqual(unpicked({ held: false, want: undefined }), { action: 'none' });
});

test('plan unpicked: absent, recorded drops the record', () =>
{
    assert.deepStrictEqual(unpicked({ recorded: H1 }), { action: 'drop' });
});

test('plan unpicked: the stack\'s copy by its hash is removed', () =>
{
    assert.deepStrictEqual(unpicked({ state: fileOf(WANT), recorded: sha256(WANT) }), { action: 'remove', why: REMOVED_WHY.notPicked });
    assert.deepStrictEqual(unpicked({ state: fileOf(MOVED), recorded: sha256(MOVED) }), { action: 'remove', why: REMOVED_WHY.notPicked });
    assert.deepStrictEqual(unpicked({ held: false, want: undefined, state: fileOf(WANT), recorded: sha256(WANT) }), { action: 'remove', why: REMOVED_WHY.notPicked });
});

test('plan unpicked: marked, bytes equal this run\'s text, no record removes', () =>
{
    assert.deepStrictEqual(unpicked({ state: fileOf(WANT), recorded: undefined }), { action: 'remove', why: REMOVED_WHY.notPicked });
});

test('plan unpicked: recorded hash stale, bytes equal this run\'s text removes', () =>
{
    assert.deepStrictEqual(unpicked({ state: fileOf(WANT), recorded: sha256(MOVED) }), { action: 'remove', why: REMOVED_WHY.notPicked });
});

test('plan unpicked: marked, bytes differ from the record and this run\'s text is told and the record kept', () =>
{
    assert.deepStrictEqual(unpicked({ state: fileOf(`${WANT}x`), recorded: sha256(WANT) }), { action: 'tell', dropRecord: false });
    assert.deepStrictEqual(unpicked({ state: fileOf(`${WANT}x`), recorded: undefined }), { action: 'tell', dropRecord: false });
    assert.deepStrictEqual(unpicked({ held: false, want: undefined, state: fileOf(`${WANT}x`), recorded: sha256(WANT) }), { action: 'tell', dropRecord: false });
});

test('plan unpicked: an unmarked file, a link or another kind is left and its record dropped', () =>
{
    assert.deepStrictEqual(unpicked({ state: fileOf('# mine\n'), recorded: H1 }), { action: 'drop' });
    assert.deepStrictEqual(unpicked({ state: { kind: 'link' }, recorded: H1 }), { action: 'drop' });
    assert.deepStrictEqual(unpicked({ state: { kind: 'other' }, recorded: H1 }), { action: 'drop' });
    assert.deepStrictEqual(unpicked({ state: fileOf('# mine\n') }), { action: 'none' });
    assert.deepStrictEqual(unpicked({ state: { kind: 'link' } }), { action: 'none' });
});

test('plan unpicked: an unreadable file is left, its record kept and the run says so', () =>
{
    assert.deepStrictEqual(unpicked({ state: { kind: 'unreadable' }, recorded: H1 }), { action: 'unread' });
});

test('plan unpicked: a comma pattern (want null) removes the stack\'s copy by its hash only', () =>
{
    assert.deepStrictEqual(unpicked({ want: null, state: fileOf(WANT), recorded: sha256(WANT) }), { action: 'remove', why: REMOVED_WHY.notPicked });
    assert.deepStrictEqual(unpicked({ want: null, state: fileOf(WANT), recorded: undefined }), { action: 'tell', dropRecord: false });
});

test('plan uninstall: a tracked file drops the record and is left', () =>
{
    assert.deepStrictEqual(uninstall({ tracked: true, state: fileOf(WANT), recorded: sha256(WANT) }), { action: 'drop' });
});

test('plan uninstall: absent with no record does nothing, absent and recorded drops', () =>
{
    assert.deepStrictEqual(uninstall({}), { action: 'none' });
    assert.deepStrictEqual(uninstall({ recorded: H1 }), { action: 'drop' });
});

test('plan uninstall: the stack\'s copy by its recorded hash is removed', () =>
{
    assert.deepStrictEqual(uninstall({ state: fileOf(WANT), recorded: sha256(WANT) }), { action: 'remove', why: REMOVED_WHY.uninstall });
});

test('plan uninstall: recorded hash stale, bytes equal the store text is told and kept', () =>
{
    assert.deepStrictEqual(uninstall({ state: fileOf(WANT), recorded: sha256(MOVED) }), { action: 'tell', dropRecord: false });
    assert.deepStrictEqual(uninstall({ state: fileOf(WANT), recorded: undefined }), { action: 'tell', dropRecord: false });
});

test('plan uninstall: a user edit is told and kept', () =>
{
    assert.deepStrictEqual(uninstall({ state: fileOf(`${WANT}x`), recorded: sha256(WANT) }), { action: 'tell', dropRecord: false });
});

test('plan uninstall: an unmarked file, a link or another kind is left and its record dropped', () =>
{
    assert.deepStrictEqual(uninstall({ state: fileOf('# mine\n'), recorded: H1 }), { action: 'drop' });
    assert.deepStrictEqual(uninstall({ state: { kind: 'link' }, recorded: H1 }), { action: 'drop' });
    assert.deepStrictEqual(uninstall({ state: { kind: 'other' }, recorded: H1 }), { action: 'drop' });
    assert.deepStrictEqual(uninstall({ state: { kind: 'unreadable' }, recorded: H1 }), { action: 'unread' });
});

test('plan picked: a held rule with no text (store unread) changes nothing', () =>
{
    assert.deepStrictEqual(picked({ want: undefined, recorded: H1 }), { action: 'none' });
    assert.deepStrictEqual(picked({ want: undefined, state: fileOf(WANT), recorded: sha256(WANT) }), { action: 'none' });
});
