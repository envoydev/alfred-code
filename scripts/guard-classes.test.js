// scripts/guard-classes.test.js - the pin of every guard block's class (guard prompt classes, 2026-12-03, Task 4). Each
// helper-level call of a guard's block (`blockCall(`, `refuse(`, `blockResult(`, `blockVerdict(`, `askOrBlock(`) carries one of
// 'route', 'critical' or 'routine', and a 'route' call carries its route; the count of each class per file is pinned, so a
// reclass or a new site changes a count and must be named in the commit.
'use strict';
const test = require('node:test');
require('./hook-test-env').isolateHookSuite({ ownTmp: true });
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { verdictOf } = require('./hook-test-env');
const { realLong } = require('./test-paths');

const ROOT = path.join(__dirname, '..');
// The folders guard-ask-sweep.test.js sweeps; a file outside EXPECTED that names the prelude's block helpers fails the walk.
const HOOK_DIRS = ['stack/hooks', 'setup-plugin/hooks', 'scripts/run-dir-gate'];
const CLASSES = ['route', 'critical', 'routine'];
const NAMES = ['blockCall', 'refuse', 'blockResult', 'blockVerdict', 'askOrBlock'];
// Where a call's class and route sit among its arguments; blockVerdict and askOrBlock take them as options.
const SLOTS = { blockCall: { cls: 1, route: 3 }, refuse: { cls: 0, route: 2 }, blockResult: { cls: 3, route: 4 }, blockVerdict: null, askOrBlock: null };

// The count of each class per file, from the code (the spec's site table, counted by call). shell-guards.js joins in Task 5.
const EXPECTED = {
  'stack/hooks/guard-catastrophic-rm.js': { route: 1, critical: 2, routine: 0 },
  'stack/hooks/guard-config-protection.js': { route: 0, critical: 4, routine: 1 },
  'stack/hooks/guard-cross-project-write.js': { route: 3, critical: 5, routine: 1 },
  'stack/hooks/guard-data-class.js': { route: 0, critical: 2, routine: 0 },
  'stack/hooks/guard-fresh-session-start.js': { route: 8, critical: 0, routine: 0 },
  'stack/hooks/guard-protected-force-push.js': { route: 0, critical: 1, routine: 0 },
  'stack/hooks/guard-read-whole-file.js': { route: 12, critical: 0, routine: 0 },
  'stack/hooks/guard-secret-value.js': { route: 9, critical: 1, routine: 0 },
  'stack/hooks/guard-stop-contract.js': { route: 3, critical: 0, routine: 0 },
  'stack/hooks/guard-unapproved-dispatch.js': { route: 7, critical: 0, routine: 0 },
  'stack/hooks/guard-ungated-commit.js': { route: 7, critical: 2, routine: 0 },
  'stack/hooks/docs-session.js': { route: 1, critical: 0, routine: 0 },
  'stack/hooks/preferences-session.js': { route: 1, critical: 0, routine: 0 },
  'setup-plugin/hooks/guard-layer-table.js': { route: 5, critical: 0, routine: 0 },
  'scripts/run-dir-gate/effects.js': { route: 1, critical: 0, routine: 0 },
};

// ---- a small reader of JavaScript source: blank the strings, comments and regexes, keep the code ----------------------------
const OPENERS = new Set([...'(,=:[!&|?{};+-*%<>~^']);
// `src` with every string body, template text, comment and regex body replaced by spaces (newlines kept), same length. The
// code inside a template's `${...}` stays, since a call can sit there.
function mask(src) {
  const out = src.split('');
  const blank = (from, to) => { for (let k = from; k < to; k++) if (out[k] !== '\n') out[k] = ' '; };
  let i = 0;
  const lastSignificant = (from) => { let k = from - 1; while (k >= 0 && /\s/.test(src[k])) k--; return k; };
  const code = (inTemplate) => {
    let depth = 0;
    while (i < src.length) {
      const c = src[i];
      const next = src[i + 1];
      if (c === '#' && i === 0 && next === '!') { const end = src.indexOf('\n', i); blank(i, end < 0 ? src.length : end); i = end < 0 ? src.length : end; continue; }
      if (c === '/' && next === '/') { const end = src.indexOf('\n', i); blank(i, end < 0 ? src.length : end); i = end < 0 ? src.length : end; continue; }
      if (c === '/' && next === '*') { const end = src.indexOf('*/', i + 2); const to = end < 0 ? src.length : end + 2; blank(i, to); i = to; continue; }
      if (c === '\'' || c === '"') {
        let k = i + 1;
        while (k < src.length && src[k] !== c && src[k] !== '\n') k += src[k] === '\\' ? 2 : 1;
        blank(i + 1, k); i = k + 1; continue;
      }
      if (c === '`') { i = template(i); continue; }
      if (c === '/') {
        const at = lastSignificant(i);
        const before = at < 0 ? '' : src[at];
        const word = /(?:return|typeof|case|in|of)$/.test(src.slice(Math.max(0, at - 6), at + 1));
        if (at < 0 || OPENERS.has(before) || word) {
          let k = i + 1;
          let inClass = false;
          while (k < src.length && src[k] !== '\n') {
            if (src[k] === '\\') { k += 2; continue; }
            if (src[k] === '[') inClass = true;
            else if (src[k] === ']') inClass = false;
            else if (src[k] === '/' && !inClass) break;
            k++;
          }
          blank(i + 1, k); i = k + 1; continue;
        }
      }
      if (inTemplate) {
        if (c === '{') depth++;
        else if (c === '}') { if (depth === 0) { i++; return; } depth--; }
      }
      i++;
    }
  };
  const template = (start) => {
    let k = start + 1;
    while (k < src.length && src[k] !== '`') {
      if (src[k] === '\\') { blank(k, k + 2); k += 2; continue; }
      if (src[k] === '$' && src[k + 1] === '{') { i = k + 2; code(true); k = i; continue; }
      blank(k, k + 1); k++;
    }
    return k + 1;
  };
  code(false);
  return out.join('');
}

// The index of the `)` that closes the `(` at `open`, in masked source; -1 where none closes.
function closeOf(masked, open, pair = ['(', ')']) {
  let depth = 0;
  for (let k = open; k < masked.length; k++) {
    if (masked[k] === pair[0]) depth++;
    else if (masked[k] === pair[1] && --depth === 0) return k;
  }
  return -1;
}

// The top-level arguments of the call whose `(` is at `open`: [{ text, masked }] cut at commas outside any bracket.
function argsOf(src, masked, open, close) {
  const out = [];
  let depth = 0;
  let from = open + 1;
  for (let k = open + 1; k <= close; k++) {
    const c = masked[k];
    if ('([{'.includes(c)) depth++;
    else if (')]}'.includes(c) && k < close) depth--;
    else if ((c === ',' && depth === 0) || k === close) {
      const text = src.slice(from, k).trim();
      if (text) out.push({ text, masked: masked.slice(from, k).trim() });
      from = k + 1;
    }
  }
  return out;
}

// The bodies of the functions whose own parameter list names `cls`: a call inside one passes the variable and is skipped, since
// that function's callers are scanned instead. A `function` declaration or an arrow.
function classedBodies(masked) {
  const bodies = [];
  const add = (params, bodyAt) => {
    if (!/\bcls\b/.test(params)) return;
    let from = bodyAt;
    while (/\s/.test(masked[from])) from++;
    if (masked[from] === '{') { bodies.push([from, closeOf(masked, from, ['{', '}'])]); return; }
    let depth = 0;
    let k = from;
    for (; k < masked.length; k++) {
      const c = masked[k];
      if ('([{'.includes(c)) depth++;
      else if (')]}'.includes(c)) { if (depth === 0) break; depth--; }
      else if (c === ';' && depth === 0) break;
    }
    bodies.push([from, k]);
  };
  for (const m of masked.matchAll(/\bfunction\b\s*[\w$]*\s*\(([^)]*)\)\s*\{/g)) add(m[1], m.index + m[0].length - 1);
  for (const m of masked.matchAll(/\(([^()]*)\)\s*=>/g)) add(m[1], m.index + m[0].length);
  for (const m of masked.matchAll(/\b([\w$]+)\s*=>/g)) add(m[1], m.index + m[0].length);
  return bodies;
}

// Every scanned call in `src`: { name, cls, hasRoute, text, problem }. `names` are the call names scanned.
function scan(src, names = NAMES) {
  const masked = mask(src);
  const skip = classedBodies(masked);
  const found = [];
  for (const name of names) {
    for (const m of masked.matchAll(new RegExp(`(?<![\\w$])${name}\\s*\\(`, 'g'))) {
      if (/\bfunction\s*$/.test(masked.slice(Math.max(0, m.index - 12), m.index))) continue;   // a definition
      const open = m.index + m[0].length - 1;
      if (skip.some(([from, to]) => open > from && open < to)) continue;
      const close = closeOf(masked, open);
      if (close < 0) { found.push({ name, problem: 'unbalanced call', text: src.slice(m.index, m.index + 80) }); continue; }
      const text = src.slice(open + 1, close);
      const args = argsOf(src, masked, open, close);
      const literals = [...text.matchAll(/(['"`])(route|critical|routine)\1/g)].map((x) => x[2]);
      const slot = SLOTS[name];
      const entry = { name, text: text.slice(0, 80).replace(/\s+/g, ' '), cls: literals.length === 1 ? literals[0] : null };
      if (literals.length !== 1) entry.problem = `holds ${literals.length} class literals (${literals.join(', ') || 'none'}), not exactly one`;
      else if (slot && !(args[slot.cls] && /^(['"`])(route|critical|routine)\1$/.test(args[slot.cls].text))) entry.problem = `the class is not argument ${slot.cls + 1}`;
      else if (entry.cls === 'route') {
        const given = slot ? args[slot.route] : { masked: masked.slice(open, close) };
        if (!given || (slot ? !given.text : !/\broute\b/.test(given.masked))) entry.problem = 'a route call carries no route';
      }
      found.push(entry);
    }
  }
  return found;
}

const countOf = (calls) => { const counts = { route: 0, critical: 0, routine: 0 }; for (const c of calls) if (c.cls) counts[c.cls]++; return counts; };
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

test('every guard block call carries one class, and a route call its route', () => {
  const bad = [];
  for (const rel of Object.keys(EXPECTED)) {
    for (const call of scan(read(rel))) if (call.problem) bad.push(`${rel}: ${call.name}(${call.text}...) - ${call.problem}`);
  }
  assert.deepStrictEqual(bad, []);
});

test('the count of each class per file is the pinned one', () => {
  const differ = [];
  for (const [rel, want] of Object.entries(EXPECTED)) {
    const got = countOf(scan(read(rel)));
    if (JSON.stringify(got) !== JSON.stringify(want)) differ.push(`${rel}: found ${JSON.stringify(got)}, pinned ${JSON.stringify(want)}`);
  }
  assert.deepStrictEqual(differ, []);
});

test('a hook file outside the table that calls askOrBlock or blockVerdict fails, so a new guard joins the table', () => {
  const stray = [];
  for (const dir of HOOK_DIRS) {
    for (const file of fs.readdirSync(path.join(ROOT, dir))) {
      const rel = `${dir}/${file}`;
      if (!file.endsWith('.js') || file.endsWith('.test.js') || file === 'hook-prelude.js' || rel in EXPECTED) continue;
      // shell-guards.js joins EXPECTED in Task 5 (its blockResult calls take a class there); until then it is skipped by name.
      if (file === 'shell-guards.js') continue;
      if (scan(read(rel), ['askOrBlock', 'blockVerdict']).length) stray.push(rel);
    }
  }
  assert.deepStrictEqual(stray, []);
});

test('the scanner: a function that takes cls passes it, its callers are scanned, a variable cls elsewhere fails', () => {
  const wrapper = 'function f(input, cls, text) { askOrBlock(input, text, { cls }); }';
  assert.deepStrictEqual(scan(wrapper, ['askOrBlock']), []);
  const bare = scan(`${wrapper} f(p, text);`, ['askOrBlock', 'f']);
  assert.strictEqual(bare.length, 1);
  assert.strictEqual(bare[0].name, 'f');
  assert.ok(bare[0].problem);
  assert.deepStrictEqual(scan(`${wrapper} f(p, text);`, ['askOrBlock']), []);
  assert.strictEqual(scan('function g(input, text) { askOrBlock(input, text, { cls }); }', ['askOrBlock'])[0].problem.includes('not exactly one'), true);
  assert.deepStrictEqual(scan('const refuse = (cls, msg, route) => blockCall(payload, cls, msg, route);', ['blockCall']), []);
});

test('the scanner: a route call needs its route in its place, a class in its place, one literal', () => {
  assert.deepStrictEqual(scan('blockCall(p, \'route\', `a (b) ${c(1)}`, \'go on\');', ['blockCall']).map((c) => c.problem), [undefined]);
  assert.strictEqual(scan('blockCall(p, \'route\', \'text\');', ['blockCall'])[0].problem, 'a route call carries no route');
  assert.strictEqual(scan('blockCall(p, \'critical\', \'text\');', ['blockCall'])[0].cls, 'critical');
  assert.ok(scan('blockCall(p, text, \'critical\');', ['blockCall'])[0].problem.includes('argument 2'));
  assert.ok(scan('blockCall(p, \'critical\', \'routine\');', ['blockCall'])[0].problem.includes('not exactly one'));
  assert.ok(scan('blockCall(p, text);', ['blockCall'])[0].problem.includes('none'));
  assert.strictEqual(scan('refuse(\'route\', msg, \'node x --redacted f\');', ['refuse'])[0].problem, undefined);
  assert.strictEqual(scan('refuse(\'route\', msg);', ['refuse'])[0].problem, 'a route call carries no route');
  assert.strictEqual(scan('askOrBlock(i, t, { guard: \'g\', cls: \'route\', route: r });', ['askOrBlock'])[0].problem, undefined);
  assert.strictEqual(scan('askOrBlock(i, t, { guard: \'g\', cls: \'route\' });', ['askOrBlock'])[0].problem, 'a route call carries no route');
  assert.strictEqual(scan('blockResult(p, t, g, \'route\', \'step\');', ['blockResult'])[0].problem, undefined);
  assert.strictEqual(scan('blockResult(p, t, g, \'route\');', ['blockResult'])[0].problem, 'a route call carries no route');
  // a comment, a string and a regex that name a call are not calls
  assert.deepStrictEqual(scan('// blockCall(p, t)\nconst s = "blockCall(p, t)"; const r = /blockCall\\(/;', ['blockCall']), []);
});

// ---- the level reaches the guard through the mode file ----------------------------------------------------------------------
test('the guard level in the mode file reaches a spawned guard: low parks a critical act, medium asks', () => {
  const tmp = realLong(fs.mkdtempSync(path.join(os.tmpdir(), 'guard-classes-')));
  try {
    const project = path.join(tmp, 'proj');
    const outside = path.join(tmp, 'elsewhere', 'file.txt');
    const home = path.join(tmp, 'home');
    fs.mkdirSync(path.join(project, '.alfred', 'state', 'approvals'), { recursive: true });
    fs.mkdirSync(path.join(project, '.claude'), { recursive: true });
    fs.mkdirSync(path.dirname(outside), { recursive: true });
    fs.mkdirSync(home, { recursive: true });
    const session = 'levelsession';
    fs.writeFileSync(path.join(project, '.alfred', 'state', 'approvals', 'APPROVAL'),
      `AUTO - "/alfred-code:mode:auto-run on"\nsession: ${session}\nskill: alfred-code:mode:auto-run\ntranscript-size: 0\n`);
    const at = new Date(Date.now() - 60 * 1000).toISOString();
    const typedRow = (content) => ({ type: 'user', entrypoint: 'cli', timestamp: at, message: { role: 'user', content } });
    const transcript = path.join(tmp, 't.jsonl');
    fs.writeFileSync(transcript, [
      typedRow('<command-message>alfred-code:mode:auto-run</command-message>\n<command-name>/alfred-code:mode:auto-run</command-name>\n<command-args>on</command-args>'),
      typedRow([{ type: 'text', text: 'carry on' }]),
    ].map((row) => JSON.stringify(row)).join('\n') + '\n');
    const env = { ...process.env, HOME: home, USERPROFILE: home, CLAUDE_CONFIG_DIR: path.join(home, '.claude'), CLAUDE_PROJECT_DIR: project };
    for (const key of Object.keys(env)) if (key.startsWith('ALFRED_CODE_') || key === 'CLAUDE_PLUGIN_ROOT') delete env[key];
    const payload = { hook_event_name: 'PreToolUse', tool_name: 'Write', tool_input: { file_path: outside, content: 'x' }, session_id: session, cwd: project, transcript_path: transcript };
    const run = (level) => {
      fs.writeFileSync(path.join(project, '.claude', 'settings.local.json'), JSON.stringify({ env: { ALFRED_CODE_GUARD_LEVEL: level } }));
      return spawnSync(process.execPath, [path.join(ROOT, 'stack', 'hooks', 'guard-cross-project-write.js')], { cwd: project, encoding: 'utf8', env, input: JSON.stringify(payload) });
    };
    const low = run('low');
    assert.strictEqual(verdictOf(low), 'deny', `${low.stdout}${low.stderr}`);
    const reason = JSON.parse(low.stdout).hookSpecificOutput.permissionDecisionReason;
    assert.ok(reason.split('\n')[0].includes('parked for the user'), reason);
    const medium = run('medium');
    assert.strictEqual(verdictOf(medium), 'ask', `${medium.stdout}${medium.stderr}`);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});
