// tests/guard-layout-edit.test.mts - guard-layout-edit denies an Edit that changes layout alone, and passes its near neighbours.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { blockText, isolateHookSuite, verdictOf } from '../scripts/hook-test-env.mts';

const { project, tmp } = isolateHookSuite({ ownTmp: true });
const HOOKS = path.join(import.meta.dirname, '..', 'stack', 'hooks');
const HOOK = path.join(HOOKS, 'guard-layout-edit.js');
const WHOLE = 'const SHIPPED_VIEWPORT = \'width=device-width, initial-scale=1, viewport-fit=cover\';';
const SPLIT = 'const SHIPPED_VIEWPORT =\n  \'width=device-width, initial-scale=1, viewport-fit=cover\';';

let sessions = 0;
const newSession = (): string => `layout-${process.pid}-${++sessions}`;
interface Opts { session?: string; transcript?: string; tool?: string; env?: NodeJS.ProcessEnv; hook?: string; extra?: object }
function call(input: object, { session = newSession(), transcript, tool = 'Edit', env = {}, hook = HOOK, extra = {} }: Opts = {})
{
  const payload = { session_id: session, hook_event_name: 'PreToolUse', tool_name: tool, tool_input: input, cwd: project,
    ...(transcript ? { transcript_path: transcript } : {}), ...extra };
  return spawnSync(process.execPath, [hook], { input: JSON.stringify(payload), encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: project, ...env } });
}
const edit = (file: string, before: string, after: string, more: object = {}) => ({ file_path: path.join(project, file), old_string: before, new_string: after, ...more });
const denied = (file: string, before: string, after: string, label: string) =>
{
  const run = call(edit(file, before, after));
  assert.strictEqual(verdictOf(run), 'deny', `${label}: ${run.stdout}${run.stderr}`);
};
const passed = (input: object, label: string, opts: Opts = {}) =>
{
  const run = call(input, opts);
  assert.strictEqual(run.status, 0, `${label}: ${run.stderr}`);
  assert.strictEqual(run.stdout, '', label);
};
const userSaid = (text: string): string =>
{
  const file = path.join(tmp, `said-${++sessions}.jsonl`);
  fs.writeFileSync(file, `${JSON.stringify({ type: 'user', timestamp: new Date().toISOString(), message: { role: 'user', content: text } })}\n`);
  return file;
};

test('the one line split in two by hand is denied, and the text gives the way on in at most 60 words', () =>
{
  const run = call(edit('src/app.ts', WHOLE, SPLIT));
  assert.strictEqual(verdictOf(run), 'deny', `${run.stdout}${run.stderr}`);
  const text = blockText(run);
  assert.match(text, /layout alone/);
  assert.match(text, /formatter/);
  assert.match(text, /same edit again/);
  assert.match(text, /spaces are text, in a string or markup/);
  assert.ok(text.trim().split(/\s+/).length <= 60, `${text.trim().split(/\s+/).length} words`);
});

test('layout alone is denied in each way a hand re-wrap takes', () =>
{
  denied('a.ts', SPLIT, WHOLE, 'the join');
  denied('a.ts', 'if (a) {\n  run(a);\n}', 'if (a) {\n    run(a);\n}', 'indentation');
  denied('a.ts', 'const a = 1;\nconst b = 2;', 'const a = 1;\n\nconst b = 2;', 'a blank line');
  denied('a.ts', 'call(first, second);', 'call(\n  first,\n  second,\n);', 'a wrap with a trailing comma');
  denied('a.ts', 'const o = {\n  a: 1,\n  b: [2, 3,],\n};', 'const o = { a: 1, b: [2, 3] };', 'an unwrap that drops the commas');
  denied('a.ts', 'const s=a+b;', 'const s = a + b;', 'spaces between tokens');
  denied('a.ts', 'const ok = first &&\n  second;', 'const ok = first\n  && second;', 'the operator moved to the next line');
  denied('a.js', 'list.filter(Boolean).map(String);', 'list\n  .filter(Boolean)\n  .map(String);', 'a method chain');
  denied('A.cs', 'var x = Build(a, b);', 'var x = Build(\n    a,\n    b);', 'C#');
  denied('a.css', 'a {\n  color: red;\n}', 'a { color: red; }', 'CSS');
  denied('a.css', '.a .b {\n  color:red;\n}', '.a .b { color: red; }', 'CSS, a declaration\'s colon');
  denied('a.tsx', WHOLE, SPLIT, 'a tsx declaration');
  denied('a.jsx', 'const n = sum(a, b);', 'const n = sum(a,\n  b);', 'a jsx declaration');
  denied('a.json', '{"a": 1, "b": [true]}', '{\n  "a": 1,\n  "b": [\n    true\n  ]\n}', 'JSON');
  denied('a.go', 'x := add(a, b)', 'x := add(a,\n\tb)', 'Go after a comma');
  denied('a.java', 'int total = price * count;', 'int total =\n        price * count;', 'Java');
  denied('a.ts', 'const q = `x ${ a } y`;', 'const q =\n  `x ${ a } y`;', 'a template moved, its text whole');
  denied('a.ts', 'const a = 1;\r\nconst b = f(2);', 'const a = 1;\r\nconst b = f(\r\n  2,\r\n);', 'CRLF on both sides');
});

const passes = (rows: [string, string, string, string][]): void => { for (const [file, before, after, label] of rows) passed(edit(file, before, after), `${file}: ${label}`); };

test('a kind that is not judged passes: scss, less, kt, swift, rs, c, h, cpp, hpp, php, dart', () =>
{
  passes(['scss', 'less', 'kt', 'swift', 'rs', 'c', 'h', 'cpp', 'hpp', 'php', 'dart'].map((ext) => [`a.${ext}`, 'f(a, b);', 'f(a,\n  b);', 'dropped']));
});

test('a line break or a blank line next to a comment is never layout', () =>
{
  passes([
    ['a.go', '//go:build linux\npackage x', '//go:build linux\n\npackage x', 'a build constraint given its blank line'],
    ['a.go', '// #include <a.h>\n\nimport "C"', '// #include <a.h>\nimport "C"', 'the cgo preamble joined to its import'],
    ['a.go', '// #include <a.h>\nimport "C"', '// #include <a.h>\n\n\nimport "C"', 'and parted from it'],
    ['a.ts', '// eslint-disable-next-line no-var\nvar a = 1;', '// eslint-disable-next-line no-var\n\nvar a = 1;', 'a next-line directive parted'],
    ['a.ts', 'run(a); // eslint-disable-line', 'run(a);\n// eslint-disable-line', 'a line directive moved down'],
    ['a.ts', '// @ts-expect-error\n\nrun(a);', '// @ts-expect-error\nrun(a);', 'an expect-error closed up'],
    ['a.cs', 'int a;\n/* b */\nint c;', 'int a;\n\n/* b */\nint c;', 'a blank line before a block comment'],
    ['a.ts', 'run(a);\n// note\n', 'run(a);\n// note\n\n', 'a blank line after the last comment'],
    ['a.go', '\nimport "C"', '\n\nimport "C"', 'a blank line at the fragment\'s top, beside text it does not show'],
  ]);
  denied('a.ts', '// note\nrun( a );', '// note\nrun(a);', 'spaces away from the comment');
});

test('a slash after a closing parenthesis on a line with a second slash is a doubt', () =>
{
  passes([['a.js', 'if (ok) /[,]/.test(s);', 'if (ok) /[ ,]/.test(s);', 'a regular expression after a condition'],
    ['a.ts', 'while (x) /a, b/.test(s);', 'while (x) /a,b/.test(s);', 'and in TypeScript']]);
});

test('tsx and jsx are judged in one closed form only', () =>
{
  passes(['tsx', 'jsx'].flatMap((ext): [string, string, string, string][] => [
    [`a.${ext}`, '{first}{last}', '{first} {last}', 'two expressions given a space'],
    [`a.${ext}`, '{first} {last}', '{first}{last}', 'and losing it'],
    [`a.${ext}`, 'Total:{n}', 'Total: {n}', 'a label given a space'],
    [`a.${ext}`, '{first}\n{last}', '{first} {last}', 'two lines made one'],
    [`a.${ext}`, 'Yes,no', 'Yes, no', 'a comma given a space'],
    [`a.${ext}`, 'run(a, b);', 'run(a,\n  b);', 'a fragment that starts with no declaration word'],
    [`a.${ext}`, 'const a = <b>x</b>;', 'const a =\n  <b>x</b>;', 'markup'],
    [`a.${ext}`, 'const a = {b};', 'const a = { b };', 'a space beside a brace'],
    [`a.${ext}`, 'return {\n  a,\n};', 'return { a };', 'a break beside a brace'],
  ]));
  passes([['a.js', '{first}{last}', '{first} {last}', 'JSX text in a .js file'],
    ['a.js', '{first} {last}', '{first}\n{last}', 'and on two lines']]);
});

test('what a space or a break can mean in a kind that stays', () =>
{
  passes([
    ['a.cs', '#if DEBUG\nrun();', '#if DEBUG run();', 'a C# directive joined'],
    ['a.cs', 'var s = """\n    a\n    """;', 'var s = """\n  a\n  """;', 'a C# raw string'],
    ['a.cs', 'var s = @"a\n  b";', 'var s = @"a\nb";', 'a C# verbatim string'],
    ['a.java', 'var s = """\n    a\n    """;', 'var s = """\n  a\n  """;', 'a Java text block'],
    ['a.go', 's := `a\n  b`', 's := `a\nb`', 'a Go raw string'],
    ['a.go', 'i++\nj--', 'i++ j--', 'a Go statement end'],
    ['a.go', 'x := []int{a}\nif ok {\n}\nelse {\n}', 'x := []int{a}\nif ok {\n} else {\n}', 'a Go else moved up'],
    ['a.ts', 'const a = x\nas(1);', 'const a = x as(1);', 'as on its own line is a call'],
    ['a.ts', 'const a = x\nsatisfies(1);', 'const a = x satisfies(1);', 'and satisfies'],
    ['a.css', 'a :hover { x: y; }', 'a: hover { x: y; }', 'a space moved across a pseudo-class colon'],
    ['a.css', 'a:hover {\n}', 'a: hover {\n}', 'a space after a pseudo-class colon'],
    ['a.css', 'a:not(.b),\nc:hover', 'a: not(.b),\nc:hover', 'a selector list with no brace in sight'],
    ['a.css', '--x: a  b;', '--x: a b;', 'a custom property\'s spaces'],
    ['a.css', ':root { --gap:  1px  2px; }', ':root { --gap: 1px 2px; }', 'a custom property in a rule'],
    ['a.css', 'w: calc(a + b);', 'w: calc(a +b);', 'calc'],
    ['a.css', '@media screen and (x: 1) {\n}', '@media screen and(x: 1) {\n}', 'a media condition'],
    ['a.css', 'a { b: c !important; }', 'a { b: c ! important; }', 'a space inside !important'],
  ]);
});

test('a text line that starts with a code word, a doubted slash after a brace, and four forms of other kinds pass', () =>
{
  passes([
    ['a.tsx', 'return (a,b)', 'return (a, b)', 'a text line that starts with return'],
    ['a.tsx', 'type a,b', 'type a, b', 'with type'],
    ['a.jsx', 'import a,b', 'import a, b', 'with import'],
    ['a.tsx', 'export (a,b)', 'export (a, b)', 'with export'],
    ['a.js', 'if (a) { b(); } /[,]/.test(s);', 'if (a) { b(); } /[ ,]/.test(s);', 'a regular expression after a block'],
    ['a.css', '.\\31  a{}', '.\\31 a{}', 'a space that ends a css escape'],
    ['a.json', '{\'a,b\': 1}', '{\'a, b\': 1}', 'a single-quoted json string'],
    ['a.ts', 'type A = B\n[C];', 'type A = B[C];', 'a bracket that starts a line'],
    ['a.go', 'type T[P *C,] struct{}', 'type T[P *C] struct{}', 'a Go comma that keeps a type parameter list'],
  ]);
  denied('a.tsx', 'return f(a,b);', 'return f(a, b);', 'a return statement with its semicolon');
  denied('a.css', 'a::after { content: "\\f101"; }', 'a::after {\n  content: "\\f101";\n}', 'an escape inside a string');
});

test('a class with two dashes is no custom property, and a custom property\'s value is kept', () =>
{
  denied('a.css', '.btn--big:hover {\n  color: red;\n}', '.btn--big:hover { color: red; }', 'a modifier class');
  passes([['a.css', ':root {\n  --m: 1px  2px;\n}', ':root {\n  --m: 1px 2px;\n}', 'a custom property'],
    ['a.css', '/* a */--m: 1px  2px;', '/* a */--m: 1px 2px;', 'right after a comment']]);
});

test('a long run of dashes is judged in well under a second', async () =>
{
  const { layoutOnly } = await import(pathToFileURL(path.join(HOOKS, 'layout-edit-compare.mts')).href) as typeof import('../stack/hooks/layout-edit-compare.mts');
  for (const run of ['-'.repeat(50_000), 'a--'.repeat(17_000)])
  {
    const start = performance.now();
    layoutOnly(`x { y: z; }\n/* ${run} */`, `x {\n  y: z;\n}\n/* ${run} */`, 'a.css');
    assert.ok(performance.now() - start < 1000, `${run.slice(0, 6)}: ${performance.now() - start} ms`);
  }
});

test('a MultiEdit is denied only where every edit in it is layout alone', () =>
{
  const file_path = path.join(project, 'm.ts');
  const layout = { old_string: WHOLE, new_string: SPLIT };
  const content = { old_string: 'const n = 1;', new_string: 'const n = 2;' };
  assert.strictEqual(verdictOf(call({ file_path, edits: [layout, { old_string: 'a(b);', new_string: 'a( b );' }] }, { tool: 'MultiEdit' })), 'deny');
  passed({ file_path, edits: [layout, content] }, 'one content edit', { tool: 'MultiEdit' });
});

test('the near neighbours of a layout change pass', () =>
{
  const rows: [string, string, string, string][] = [
    ['a.ts', 'const s = \'a b\';', 'const s = \'a  b\';', 'a string changed inside'],
    ['a.ts', '// the first words of a\n// comment line', '// the first words of\n// a comment line', 'a line comment re-flowed'],
    ['a.ts', '/*\n * one two\n * three\n */', '/*\n * one\n * two three\n */', 'a block comment re-flowed'],
    ['a.ts', ' * one two\n * three', ' * one\n * two three', 'the middle of a block comment'],
    ['a.ts', 'return value;', 'return\nvalue;', 'return split from its value'],
    ['a.ts', 'return\nvalue;', 'return value;', 'return joined to a value'],
    ['a.ts', 'break outer;', 'break\nouter;', 'break split from its label'],
    ['a.ts', 'a\n++b;', 'a++\nb;', 'a postfix operator moved'],
    ['a.ts', 'const a = one\nrun();', 'const a = one run();', 'a statement end dropped'],
    ['a.ts', 'const a = one; run();', 'const a = one\nrun();', 'a semicolon swapped for a break'],
    ['a.ts', 'const total = sum(a);', 'const amount =\n  sum(a);', 'a renamed variable with a re-wrap'],
    ['a.json', '{"port": 80}', '{\n  "port": 81\n}', 'a JSON value'],
    ['a.json', '{"a": "x y"}', '{"a": "x  y"}', 'a JSON string'],
    ['a.ts', 'const t = `a  b`;', 'const t = `a b`;', 'a template literal\'s inner spaces'],
    ['a.ts', 'const t = `\n  a\n`;', 'const t = `\n    a\n`;', 'a template literal\'s indentation'],
    ['a.ts', 'const r = /a  b/.test(s);', 'const r = /a b/.test(s);', 'a regular expression'],
    ['a.py', 'if a:\n    b()', 'if a:\n        b()', 'a .py file'],
    ['a.yml', 'a:\n  b: 1', 'a:\n    b: 1', 'a .yml file'],
    ['a.md', 'one two\nthree', 'one two three', 'a .md file'],
    ['Makefile', 'a:\n\tb', 'a:\n\t\tb', 'a Makefile'],
    ['a.unknown', WHOLE, SPLIT, 'an unknown kind'],
    ['a.ts', WHOLE, SPLIT.replace('\'width', '"width').replace('cover\'', 'cover"'), 'a quote style change'],
    ['a.ts', 'a;\nb;', 'a;\r\nb;', 'CRLF against LF'],
    ['a.ts', '', 'const a = 1;', 'an empty old_string'],
    ['a.tsx', '<p>Hello   world</p>', '<p>Hello world</p>', 'a JSX text in its tags'],
    ['a.tsx', '  Save your changes (all)', '  Save  your changes (all)', 'a JSX text whose spaces are content'],
    ['a.ts', '  and then   the rest, too.', '  and then the rest, too.', 'words from inside a long string'],
    ['a.cs', 'Please   enter your name.', 'Please enter your name.', 'words from inside a C# string'],
    ['a.go', 'x := a\ny()', 'x := a y()', 'Go: the end of a statement'],
    ['a.go', 'x := a - b', 'x := a\n- b', 'Go: a break after a value'],
    ['a.kt', 'val x = f\n(a)', 'val x = f(a)', 'Kotlin: a parenthesis on its own line'],
    ['a.swift', 'let x = a\n-b', 'let x = a -b', 'Swift: a minus on its own line'],
    ['a.css', 'a :hover { x: y; }', 'a:hover { x: y; }', 'a CSS descendant space'],
    ['a.css', 'w: calc(a - b);', 'w: calc(a -b);', 'a space in calc'],
    ['a.scss', 'a { b: url(http://x/a  b.png); }', 'a { b: url(http://x/a b.png); }', 'an unquoted url'],
    ['a.php', '$a = <<<X\n  a\nX;', '$a = <<<X\n    a\nX;', 'a PHP heredoc'],
    ['a.php', '<p>a   b</p><?php f(); ?>', '<p>a b</p><?php f(); ?>', 'HTML beside PHP'],
    ['a.c', '#define A(x) (x)\nint a;', '#define A (x) (x)\nint a;', 'a preprocessor line'],
    ['a.cpp', '#include <a>\nint b;', '#include <a> int b;', 'a preprocessor line joined'],
    ['a.sh', 'a \\\n  b', 'a b', 'a shell file'],
    ['a.c', 'int a = 1 + \\\n  2;', 'int a = 1 + 2;', 'a backslash continuation'],
    ['a.ts', 'const s = \'open;\n  f();', 'const s = \'open;\n    f();', 'a string the fragment does not close'],
    ['a.ts', 'x(); /* open', 'x();  /* open', 'a comment the fragment does not close'],
    ['a.ts', 'tail of it */\n  f();', 'tail of  it */\n  f();', 'a comment the fragment does not open'],
    ['a.ts', 'f(); // note\n', 'f(); // note ', 'the newline after a line comment'],
    ['a.ts', 'if (a) return\n', 'if (a) return ', 'the newline after a return'],
    ['a.ts', 'const a = [1, , ];', 'const a = [1, ];', 'an array hole'],
    ['a.rs', 'let a = (1,);', 'let a = (1);', 'a one-field tuple'],
    ['a.ts', 'a = b + +c;', 'a = b ++c;', 'two operators joined'],
    ['a.ts', 'abc', 'a bc', 'one word made two'],
  ];
  assert.ok(rows.length >= 25);
  for (const [file, before, after, label] of rows) passed(edit(file, before, after), label);
});

test('a replace_all, an edit past 200 KB, a Write and a payload with nothing to read pass', () =>
{
  passed(edit('a.ts', 'a+b', 'a + b', { replace_all: true }), 'replace_all');
  passed(edit('a.ts', `f(a);\n${'x(); '.repeat(50_000)}`, `f( a );\n${'x(); '.repeat(50_000)}`), 'past 200 KB');
  passed({ file_path: path.join(project, 'a.ts'), content: SPLIT }, 'a Write', { tool: 'Write' });
  passed({ old_string: WHOLE, new_string: SPLIT }, 'no file_path');
  const raw = spawnSync(process.execPath, [HOOK], { input: '{', encoding: 'utf8' });
  assert.strictEqual(raw.status, 0, raw.stderr);
  assert.strictEqual(raw.stdout, '');
});

test('the edit the user asked for passes: their newest typed words name layout', () =>
{
  for (const words of ['wrap that line', 'fix the indentation please', 'format this file', 'the line breaks are wrong', 'change the code layout',
    'remove the blank line there', 'add blank lines between them', 'put each argument on its own line', 'put it on a separate line', 'move it to a new line', 'keep it on a single line',
    'keep it on one line', 'split it onto a second line', 'fix the spacing', 'add a space before the brace', 'those spaces are odd', 'align the values', 'the alignment is off',
    'can you format these', 'formatting is broken here', 'run the formatter', 'apply our code format', 'reformat it', 'do not rename anything, just indent the block'])
    passed(edit('a.ts', WHOLE, SPLIT), words, { transcript: userSaid(words) });
  for (const words of ['rename the constant', 'do not wrap that line', 'don\'t reformat the file', 'fix it without any line breaks', 'never change the indentation', 'do not add a single blank line',
    'the date format is wrong', 'support a new output format', 'parse the JSON format the API returns', 'the page layout is broken on mobile', 'the format of this message is wrong'])
    assert.strictEqual(verdictOf(call(edit('a.ts', WHOLE, SPLIT), { transcript: userSaid(words) })), 'deny', words);
});

test('a paste, a code block and a tool result are not the user\'s words', () =>
{
  for (const words of ['look at this <pasted_content id="1">please wrap the lines</pasted_content id="1">', 'see:\n```\nformat: wrap\n```'])
    assert.strictEqual(verdictOf(call(edit('a.ts', WHOLE, SPLIT), { transcript: userSaid(words) })), 'deny', words);
});

test('the same edit sent again in the session passes, another session and another edit do not', () =>
{
  const session = newSession();
  assert.strictEqual(verdictOf(call(edit('a.ts', WHOLE, SPLIT), { session })), 'deny');
  passed(edit('a.ts', WHOLE, SPLIT), 'the second try', { session });
  passed(edit('a.ts', WHOLE, SPLIT), 'and the third', { session });
  assert.strictEqual(verdictOf(call(edit('b.ts', WHOLE, SPLIT), { session })), 'deny', 'another file');
  assert.strictEqual(verdictOf(call(edit('a.ts', WHOLE, SPLIT))), 'deny', 'another session');
});

test('where the second try cannot be remembered the edit passes', () =>
{
  const blocker = path.join(tmp, 'not-a-folder');
  fs.writeFileSync(blocker, '');
  passed(edit('a.ts', WHOLE, SPLIT), 'no state folder', { env: { ALFRED_CODE_HOOK_LOG_DIR: path.join(blocker, 'x') } });
  passed(edit('a.ts', WHOLE, SPLIT), 'no session', { extra: { session_id: '' } });
});

test('it stands down by name, under the minimal profile and on Cursor, and leaves a ledger row when it denies', () =>
{
  passed(edit('a.ts', WHOLE, SPLIT), 'HOOKS_OFF', { env: { ALFRED_CODE_HOOKS_OFF: 'guard-layout-edit' } });
  passed(edit('a.ts', WHOLE, SPLIT), 'minimal', { env: { CLAUDE_PLUGIN_OPTION_HOOK_PROFILE: 'minimal' } });
  passed(edit('a.ts', WHOLE, SPLIT), 'Cursor', { extra: { cursor_version: '1.0' } });
  const session = newSession();
  call(edit('a.ts', WHOLE, SPLIT), { session });
  const row = fs.readdirSync(project, { recursive: true, encoding: 'utf8' }).find((f) => f.endsWith(`${session}.jsonl`) && f.includes('hook-blocks'));
  assert.ok(row, 'a block row');
  assert.match(fs.readFileSync(path.join(project, row), 'utf8'), /guard-layout-edit/);
});

test('the dispatcher runs it on Edit and MultiEdit', () =>
{
  const files = path.join(HOOKS, 'file-guards.js');
  assert.strictEqual(verdictOf(call(edit('a.ts', WHOLE, SPLIT), { hook: files })), 'deny');
});
