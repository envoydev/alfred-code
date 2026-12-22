// check-plan-page.js: the mechanical check of a plan page against its plan (habits-explain-topic's plan track).
// Each broken page differs from a passing one by one edit and gives exactly its own failure line.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import nodeFloor from '../scripts/install/node-floor.js';
import { SECTION_IDS, checkPage, planTasks } from '../stack/skills/habits-explain-topic/scripts/check-plan-page-command.mts';

const SCRIPT = path.join(import.meta.dirname, '..', 'stack', 'skills', 'habits-explain-topic', 'scripts', 'check-plan-page.js');

const LONG_ACCEPTANCE = '`run <placeholder> && npm test` and then check that every one of the many words in this long acceptance line stays far under no limit at all, since a plan quote is no sentence of the page - exit 0';
const ESTIMATED = [
  '# Demo plan',
  '',
  '## Tasks',
  '',
  '### Task 1 - Add the export',
  '',
  '- acceptance: `npm test` - `fail 0`',
  '- estimate: 15m',
  '',
  '### Task 2 - Add the endpoint',
  '',
  `- acceptance: ${LONG_ACCEPTANCE}`,
  '- estimate: 30m',
  '',
  '```text',
  '### Task 9 - quoted example',
  '- acceptance: not a card',
  '```',
  '',
  '### Task 3 - Add the docs',
  '',
  '- acceptance: `npm run lint` - exit 0',
  '- estimate: 10m',
  '',
].join('\n');
const BARE = '# Bare plan\n\n### Task 1 - First\n\n- acceptance: `npm test` - exit 0\n\n### Task 2 - Second\n\n- acceptance: `npm run lint` - exit 0\n';

const escapeHtml = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
// The text with each backtick span in a <code> element, the rest escaped.
const quote = (text: string): string => text.split('`').map((part, i) => (i % 2 === 1 ? `<code>${escapeHtml(part)}</code>` : escapeHtml(part))).join('');

const SECTION_BODY: Record<string, string> = {
  'before-after': '<h2>Before and after</h2><svg viewBox="0 0 900 260" role="img" aria-labelledby="ba-title"><title id="ba-title">Before and after</title><rect x="1" y="1" width="10" height="10"/></svg>',
  'user-sees': '<h2>What you see</h2><p>You see a new export button.</p>',
  'before-you-start': '<h2>Before you start</h2><p>Check the branch is clean.</p>',
  sketches: '<h2>Sketches</h2><div class="example"><p>Example (explanation, not part of the plan): a box with an arrow.</p></div>',
  notices: '<h2>Notices</h2><p>WARNING: the export reads every row.</p>',
  decisions: '<h2>Decisions</h2><p>The plan picks the fast export.</p>',
  'not-fixed': '<h2>Not fixed</h2><p>The old export stays slow.</p>',
  optional: '<h2>Optional</h2><p>You may add a progress bar.</p>',
  'if-you-approve': '<h2>If you approve</h2><p>The build starts at task one.</p>',
};

// A page in the skeleton of references/plan-page.md, built from a plan's cards.
function pageFor(plan: string): string
{
  const steps = planTasks(plan).map((task) => [
    `<li class="step" data-task="${task.id}"><h3>Task ${task.id}</h3><p>This step changes one file.</p>`,
    task.acceptance === null ? '' : `<blockquote class="plan acceptance">${quote(task.acceptance)}</blockquote>`,
    task.estimateMin === null ? '' : `<p class="time" data-estimate="${task.estimateMin}">About ${task.estimateMin} minutes.</p>`,
    '</li>',
  ].join('')).join('\n');
  const section = (id: string): string => (id === 'procedure' ? `<section id="procedure"><h2>Steps</h2>\n<ol>\n${steps}\n</ol></section>` : `<section id="${id}">${SECTION_BODY[id] ?? ''}</section>`);
  return [
    '<!DOCTYPE html>',
    '<html lang="en">',
    '<head><meta charset="utf-8"><title>Demo plan, explained</title><style>body { margin: 0; }</style></head>',
    '<body>',
    '<main>',
    '<header id="plan-header"><h1>Demo plan</h1><p>This page explains the plan.</p></header>',
    '<section id="plan-summary"><h2>In short</h2>',
    '<p class="problem">The export is slow today.</p>',
    '<p class="change">The plan adds a fast export.</p>',
    '<p class="test">The tests show the new export.</p></section>',
    ...SECTION_IDS.filter((id) => !['plan-header', 'plan-summary', 'words'].includes(id)).map(section),
    '<details id="words"><summary>Words</summary><dl><dt>Export</dt><dd>A file of rows.</dd></dl></details>',
    '</main>',
    '</body>',
    '</html>',
    '',
  ].join('\n');
}

// One edit: the text must be there, so a stale edit fails loud.
function edit(html: string, from: string, to: string): string
{
  assert.ok(html.includes(from), `the page holds: ${from}`);
  return html.replace(from, to);
}
// The 1-based line of the first text in the page.
const lineOf = (html: string, text: string): number => html.slice(0, html.indexOf(text)).split('\n').length;
const words = (count: number): string => Array.from({ length: count }, (_, i) => `word${i}`).join(' ');

test('planTasks: three tasks from ESTIMATED, the fenced heading skipped', () =>
{
  const tasks = planTasks(ESTIMATED);
  assert.deepStrictEqual(tasks.map((t) => [t.id, t.estimateMin]), [['1', 15], ['2', 30], ['3', 10]]);
  assert.strictEqual(tasks[0]?.acceptance, '`npm test` - `fail 0`');
  assert.strictEqual(tasks[1]?.acceptance, LONG_ACCEPTANCE);
  assert.ok(LONG_ACCEPTANCE.split(/\s+/).length >= 30);
});

const WRAPPED = [
  '### Task 1 - Wrap it',
  '',
  '- acceptance: `npm test` shows `fail 0`,',
  '  and `npm run lint` exits 0 after the change',
  '    with no new warning',
  '- estimate: 5m',
  '',
].join('\n');
const WRAPPED_QUOTE = '`npm test` shows `fail 0`, and `npm run lint` exits 0 after the change with no new warning';

test('planTasks: an acceptance line that wraps onto indented lines reads whole, joined by one space', () =>
{
  const tasks = planTasks(WRAPPED);
  assert.strictEqual(tasks[0]?.acceptance, WRAPPED_QUOTE);
  assert.strictEqual(tasks[0]?.estimateMin, 5);
  const stops = planTasks('### Task 1 - A\n\n- acceptance: first\n\n  not part\n- estimate: 5m\n');
  assert.strictEqual(stops[0]?.acceptance, 'first', 'a blank line ends the acceptance');
});

test('a wrapped acceptance quoted whole passes; a quote cut after its first line fails', () =>
{
  assert.deepStrictEqual(checkPage(pageFor(WRAPPED), WRAPPED), []);
  const cut = edit(pageFor(WRAPPED), quote(WRAPPED_QUOTE), quote('`npm test` shows `fail 0`,'));
  assert.deepStrictEqual(checkPage(cut, WRAPPED), ['procedure: the step for task 1 does not quote its acceptance: line']);
});

test('planTasks: BARE has no estimates, and a card with no acceptance line reads null', () =>
{
  assert.deepStrictEqual(planTasks(BARE).map((t) => t.estimateMin), [null, null]);
  assert.deepStrictEqual(planTasks('### Task 1 - A\n\n- estimate: 5m\n').map((t) => t.acceptance), [null]);
});

test('a page built from ESTIMATED passes; a 30-word acceptance line in a plan quote is no long sentence', () =>
{
  assert.deepStrictEqual(checkPage(pageFor(ESTIMATED), ESTIMATED), []);
});

test('a page built from BARE passes', () =>
{
  assert.deepStrictEqual(checkPage(pageFor(BARE), BARE), []);
});

test('the acceptance quote in HTML equals the card line, entities and backticks read as the same text', () =>
{
  const page = pageFor(ESTIMATED);
  assert.ok(page.includes('&amp;&amp;') && page.includes('&lt;placeholder&gt;') && page.includes('<code>'));
  const changed = edit(page, '&lt;placeholder&gt;', '&lt;other&gt;');
  assert.deepStrictEqual(checkPage(changed, ESTIMATED), ['procedure: the step for task 2 does not quote its acceptance: line']);
});

test('each broken page gives exactly its own failure line', () =>
{
  const good = pageFor(ESTIMATED);
  const bare = pageFor(BARE);
  const svg = '<svg viewBox="0 0 900 260" role="img" aria-labelledby="ba-title">';
  const decisions = /<section id="decisions">.*?<\/section>/.exec(good)?.[0] ?? '';
  const stepOne = /<li class="step" data-task="1">.*?<\/li>/s.exec(good)?.[0] ?? '';
  const stepTwo = /<li class="step" data-task="2">.*?<\/li>/s.exec(good)?.[0] ?? '';
  const cases: [string, string, string[], string][] = [
    ['sections out of order', edit(edit(good, decisions, ''), '<section id="procedure">', `${decisions}<section id="procedure">`), ["sections: 'procedure' comes after 'decisions'"], ESTIMATED],
    ['a section moved late', edit(edit(good, decisions, ''), '<details id="words">', `${decisions}<details id="words">`), ["sections: 'decisions' comes after 'if-you-approve'"], ESTIMATED],
    ['a required section missing', edit(good, 'id="plan-summary"', 'id="plan-sum"'), ["sections: 'plan-summary' is missing"], ESTIMATED],
    ['a summary paragraph missing', edit(good, 'class="change"', 'class="chg"'), ['summary: no <p class="change">'], ESTIMATED],
    ['step 2 removed', edit(good, stepTwo, ''), ['procedure: task 2 has no step'], ESTIMATED],
    ['steps swapped', edit(edit(good, stepOne, '@@'), stepTwo, `${stepOne}`).replace('@@', stepTwo), ['procedure: the step for task 1 is out of order'], ESTIMATED],
    ['a step for no task', edit(good, 'data-task="3"', 'data-task="7"'), ['procedure: task 3 has no step', 'procedure: step data-task="7" names no task in the plan'], ESTIMATED],
    ['step 1 blockquote removed', edit(good, /<blockquote class="plan acceptance">.*?<\/blockquote>/.exec(stepOne)?.[0] ?? '', ''), ['procedure: the step for task 1 does not quote its acceptance: line'], ESTIMATED],
    ['a card with no acceptance', good, ['procedure: task 1 - the plan card has no acceptance: line'], ESTIMATED.replace('- acceptance: `npm test` - `fail 0`\n', '')],
    ['a time on a BARE step', edit(bare, '<p>This step changes one file.</p>', '<p>This step changes one file.</p><p class="time" data-estimate="5">About 5 minutes.</p>'), ['procedure: the step for task 1 shows a time, but its card has no estimate:'], BARE],
    ['no time on an estimated step', edit(good, /<p class="time" data-estimate="15">.*?<\/p>/.exec(stepOne)?.[0] ?? '', ''), ['procedure: the step for task 1 has no time, but its card says 15m'], ESTIMATED],
    ['a wrong time', edit(good, 'data-estimate="15"', 'data-estimate="20"'), ['procedure: the step for task 1 shows 20m, but its card says 15m'], ESTIMATED],
    ['a script tag', edit(good, '</main>', '<script>var a = 1;</script></main>'), ['offline: the page holds a <script> tag'], ESTIMATED],
    ['a web image', edit(good, '</main>', '<img src="https://example.invalid/x.png" alt="x"></main>'), ['offline: the page loads https://example.invalid/x.png'], ESTIMATED],
    ['a web stylesheet link', edit(good, '</head>', '<link rel="stylesheet" href="https://example.invalid/a.css"></head>'), ['offline: the page loads https://example.invalid/a.css'], ESTIMATED],
    ['a web stylesheet import', edit(good, 'body { margin: 0; }', '@import url("https://example.invalid/a.css");'), ['offline: the page loads https://example.invalid/a.css'], ESTIMATED],
    ['a section left open', edit(good, '<section id="notices"><h2>Notices</h2><p>WARNING: the export reads every row.</p></section>', '<section id="notices"><h2>Notices</h2><p>WARNING: the export reads every row.</p>'), [`tags: <section> opened on line ${lineOf(good, '<section id="notices">')} is not closed`], ESTIMATED],
    ['a close with no open', edit(good, '</main>', '</main></div>'), [`tags: </div> on line ${lineOf(good, '</main>')} closes no open tag`], ESTIMATED],
    ['no viewBox', edit(good, 'viewBox="0 0 900 260" ', ''), [`svg: the <svg> on line ${lineOf(good, svg)} has no viewBox`], ESTIMATED],
    ['no aria-labelledby', edit(good, ' aria-labelledby="ba-title"', ''), [`svg: the <svg> on line ${lineOf(good, svg)} has no aria-labelledby`], ESTIMATED],
    ['an aria-labelledby id nobody has', edit(good, svg, svg.replace('"ba-title"', '"ba-title ba-desc"')), [`svg: aria-labelledby on line ${lineOf(good, svg)} names 'ba-desc', which no element carries`], ESTIMATED],
    ['a 26-word sentence in not-fixed', edit(good, '<p>The old export stays slow.</p>', `<p>${words(26)}.</p>`), [`language: 26 words in one sentence (at most 25): '${words(6)} ...'`], ESTIMATED],
  ];
  for (const [label, html, expected, plan] of cases) assert.deepStrictEqual(checkPage(html, plan), expected, label);
});

test('a page with a script attribute, a javascript: URL or a protocol-relative URL fails offline', () =>
{
  const good = pageFor(ESTIMATED);
  const cases: [string, string, string[]][] = [
    ['an onload attribute', edit(good, '<body>', '<body onload="start()">'), ['offline: the page holds a script in the onload attribute of <body>']],
    ['an onclick attribute in single quotes', edit(good, '<h1>Demo plan</h1>', "<h1 onclick='go()'>Demo plan</h1>"), ['offline: the page holds a script in the onclick attribute of <h1>']],
    ['a javascript: href', edit(good, '</main>', '<a href="javascript:x()">go</a></main>'), ['offline: the page holds a javascript: URL in the href attribute of <a>']],
    ['a javascript: URL after a space and in capitals', edit(good, '</main>', '<a href=" JavaScript:x()">go</a></main>'), ['offline: the page holds a javascript: URL in the href attribute of <a>']],
    ['a protocol-relative image', edit(good, '</main>', '<img src="//cdn.example/a.png" alt="x"></main>'), ['offline: the page loads //cdn.example/a.png']],
    ['a protocol-relative srcset', edit(good, '</main>', '<img srcset="/a.png 1x, //cdn.example/b.png 2x" alt="x"></main>'), ['offline: the page loads //cdn.example/b.png']],
    ['a protocol-relative stylesheet url', edit(good, 'body { margin: 0; }', 'body { background: url(//cdn.example/a.png); }'), ['offline: the page loads //cdn.example/a.png']],
  ];
  for (const [label, html, expected] of cases) assert.deepStrictEqual(checkPage(html, ESTIMATED), expected, label);
  const plain = edit(good, '</main>', '<a href="/docs/a.html">a</a><a href="#words">w</a><img src="data:image/png;base64,AAAA" alt="x"><p title="a one-line note">x</p></main>');
  assert.deepStrictEqual(checkPage(plain, ESTIMATED), [], 'local links, a data URL and an attribute starting with on in its value pass');
});

test('an <a href> to the web is a link, not a load, so the page passes', () =>
{
  const page = edit(pageFor(ESTIMATED), '<p>The old export stays slow.</p>', '<p>See <a href="https://example.com/T-1">the ticket</a> for it.</p>');
  assert.deepStrictEqual(checkPage(page, ESTIMATED), []);
});

test('two elements with one id give one ids line, and the id of the sections is still there', () =>
{
  const page = edit(pageFor(ESTIMATED), '<h2>Optional</h2>', '<h2 id="decisions">Optional</h2>');
  assert.deepStrictEqual(checkPage(page, ESTIMATED), ["ids: 'decisions' is used 2 times"]);
});

test('sentence boundaries: 20 words in a step pass and 21 fail; 25 words elsewhere pass and 26 fail', () =>
{
  const good = pageFor(ESTIMATED);
  const step = (n: number): string => edit(good, '<h3>Task 1</h3><p>This step changes one file.</p>', `<h3>Task 1</h3><p>${words(n)}.</p>`);
  assert.deepStrictEqual(checkPage(step(20), ESTIMATED), []);
  assert.deepStrictEqual(checkPage(step(21), ESTIMATED), [`language: 21 words in one sentence (at most 20): '${words(6)} ...'`]);
  const page = (n: number): string => edit(good, '<p>The old export stays slow.</p>', `<p>${words(n)}.</p>`);
  assert.deepStrictEqual(checkPage(page(25), ESTIMATED), []);
  assert.strictEqual(checkPage(page(26), ESTIMATED).length, 1);
  const two = edit(good, '<p>The old export stays slow.</p>', `<p>${words(20)}. ${words(20)}.</p>`);
  assert.deepStrictEqual(checkPage(two, ESTIMATED), [], 'two sentences count apart');
  const code = edit(good, '<p>The old export stays slow.</p>', `<p>Run <code>${words(40)}</code> now.</p>`);
  assert.deepStrictEqual(checkPage(code, ESTIMATED), [], 'code is no sentence text');
});

// The label marks a line as the page's own explanation: it is no part of the sentence's length.
test('the explanation label is left out of the word count: 20 words after it pass and 21 fail', () =>
{
  const good = pageFor(ESTIMATED);
  const step = (text: string): string => edit(good, '<h3>Task 1</h3><p>This step changes one file.</p>', `<h3>Task 1</h3><p>${text}</p>`);
  const label = 'Example (explanation, not part of the plan):';
  assert.deepStrictEqual(checkPage(step(`${label} ${words(20)}.`), ESTIMATED), []);
  assert.deepStrictEqual(checkPage(step(`${label} ${words(21)}.`), ESTIMATED), [`language: 21 words in one sentence (at most 20): '${words(6)} ...'`]);
  assert.strictEqual(checkPage(step(`${words(21)}.`), ESTIMATED).length, 1, 'no label, no allowance');
  assert.deepStrictEqual(checkPage(step(`Example (explanation,\n      not part of the   plan): ${words(20)}.`), ESTIMATED), [], 'a label over two source lines is one label');
});

test('the CLI: PASS, each failure on its own line, a missing file and a usage line', () =>
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'check-plan-page-'));
  try
  {
    const plan = path.join(dir, 'plan.md');
    const page = path.join(dir, 'plan.page.html');
    fs.writeFileSync(plan, ESTIMATED);
    fs.writeFileSync(page, pageFor(ESTIMATED));
    const run = (args: string[]) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' });
    assert.deepStrictEqual([run([page, plan]).stdout, run([page, plan]).status], ['PASS\n', 0]);
    const broken = path.join(dir, 'broken.html');
    fs.writeFileSync(broken, edit(pageFor(ESTIMATED), '</main>', '<script>var a;</script><img src="https://example.invalid/x.png" alt="x"></main>'));
    const bad = run([broken, plan]);
    assert.deepStrictEqual([bad.stdout, bad.status], ['offline: the page holds a <script> tag\noffline: the page loads https://example.invalid/x.png\n', 1]);
    const missing = run([path.join(dir, 'none.html'), plan]);
    assert.deepStrictEqual([missing.stdout, missing.status], [`cannot read ${path.join(dir, 'none.html')}\n`, 1]);
    const usage = run([page]);
    assert.deepStrictEqual([usage.stdout, usage.status], ['usage: check-plan-page.js <page.html> <plan.md>\n', 1]);
  }
  finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// The entry a user's Node starts by path: the Node floor check, then the compile cache line, then one .mts load
// (the order tests/thin-entries.test.mts holds for the entries in audit.code.keep_js).
test('check-plan-page.js checks the Node floor, then turns on the compile cache, then loads its one .mts module', () =>
{
  const source = fs.readFileSync(SCRIPT, 'utf8').replace(/\r\n/g, '\n');
  const floorAt = source.indexOf(nodeFloor.NODE_FLOOR_INLINE);
  const cacheAt = source.indexOf('enableCompileCache(');
  const loadAt = source.search(/^module\.exports = require\(/m);
  assert.ok(floorAt >= 0, 'no Node floor check');
  assert.ok(floorAt < cacheAt && cacheAt < loadAt, 'the floor check, the compile cache line and the load are out of order');
  assert.deepStrictEqual((source.slice(0, floorAt).match(/require\('[^']*'\)/g) ?? []), [], 'loads before the floor check');
  assert.strictEqual((source.match(/\.mts'\)/g) ?? []).length, 1, 'loads more than one .mts module');
  assert.match(source.trimEnd().split('\n').at(-1) ?? '', /^module\.exports = require\('\.\/check-plan-page-command\.mts'\);$/);
});
