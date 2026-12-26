// The full-spec check the single-chat solve flow runs before it merges design and plan audit into one step.
// Pilot 3 (b4-pilot-3-flow): the gate changed the plan in 1 of 4 feature cells, and the steps before the build cost
// $0.95-1.65 a cell. A full spec names the surface, the observable behaviour and how it is verified; a request that
// misses one, spans more than one stack or touches an auth / secret / payment path keeps every gate. The fixtures are
// written in the shape of the bench prompts, never copied from them.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execFileSync, spawnSync } from 'node:child_process';
import { scrubbed } from '../scripts/hook-test-env.mts';

const require = createRequire(import.meta.url);
const SCRIPT = path.join(import.meta.dirname, '..', 'stack', 'skills', 'task-solve', 'scripts', 'spec-check.js');
const { classify } = require(SCRIPT) as typeof import('../stack/skills/task-solve/scripts/spec-check.js');
const run = (text: string, args: string[] = []) => spawnSync(process.execPath, [SCRIPT, ...args], { input: text, encoding: 'utf8' });

const FULL_API = [
  'Staff cannot see which reminders a member was sent. Please add `GET /api/members/{memberId}/notices`, listing the notices sent about that member\'s loans.',
  '',
  '- Each entry has `id`, `loanId`, `kind` and `sentAt`.',
  '- Newest first: ordered by `sentAt` descending, then `id` descending.',
  '- An unknown `kind` value is rejected with the same 400 the loan list gives.',
  '- An unknown member id gets the same 404 as `GET /api/members/{memberId}/loans`.',
].join('\n');

const FULL_DATA = [
  'The export walks every loan page by page and it is slow. Add a cursor-paged `GET /api/loans/feed`.',
  'Leave `GET /api/loans` as it is - the web app pages through it.',
  '- The same optional `status` filter, with the same validation.',
  '- `limit` is 1 to 100, default 20; an out-of-range limit is a 400.',
  '- The response is `{ "items": [...], "nextCursor": "..." }`; `nextCursor` is null after the last page.',
  'Add an index named `IX_Loans_DueDate_Id` on `Loans` in a new migration.',
].join('\n');

const FULL_FILE_BUG = 'In src/Orders/Refund.cs, `Refund.Apply` rounds the amount down; it must round half-even. Add a failing test in RefundTests first, then fix it.';

const VAGUE = 'Can you make the notices better? Members keep saying they are confusing.';
const NO_VERIFY = 'Add `GET /api/items/{id}/history` that returns the item\'s past loans.';

const MULTI_STACK = [
  'Change `GET /api/reports/overdue` so each row carries the item and the member as objects, and make the report page in the web app use them.',
  '- The API keeps its access rule and row order; `itemName` is gone from the response.',
  '- The Item column in the Angular component shows the name followed by the SKU in brackets.',
  '- The member name links to their page; the empty state still reads the same.',
].join('\n');

const AUTH_CHANGE = [
  'Members need to borrow for themselves. Today only staff can create a loan with `POST /api/loans`. Please change who may do it:',
  '- A member-role caller may create a loan only for themselves; any other `memberId` gets 403 and nothing is saved.',
  '- Staff and admins are unchanged and still get 201 with the loan.',
].join('\n');

const SECRET = [
  'Move the payment provider key out of appsettings.json into user secrets in `src/Api/Program.cs`.',
  '- The app still starts and `GET /health` returns 200.',
  '- Add a test that fails when the key is missing.',
].join('\n');

test('a full single-stack spec takes the merged path, naming what satisfied each item', () => {
  for (const [name, text] of [['api', FULL_API], ['data', FULL_DATA], ['file bug', FULL_FILE_BUG]]) {
    const r = classify(text);
    assert.strictEqual(r.full, true, `${name}: ${JSON.stringify(r)}`);
    assert.strictEqual(r.path, 'merged', name);
    assert.ok(r.surface && r.behaviour && r.verified, `${name}: every item has its evidence`);
    assert.strictEqual(r.stacks.length <= 1, true, `${name}: ${r.stacks}`);
    assert.strictEqual(r.security, '', name);
  }
});

test('a vague request keeps every gate - it names no surface', () => {
  const r = classify(VAGUE);
  assert.strictEqual(r.full, false);
  assert.strictEqual(r.path, 'gated');
  assert.match(r.reason, /surface/);
});

test('a request that says nothing about how it is verified keeps every gate', () => {
  const r = classify(NO_VERIFY);
  assert.strictEqual(r.path, 'gated');
  assert.match(r.reason, /verified/);
});

test('a full spec that spans two stacks keeps every gate', () => {
  const r = classify(MULTI_STACK);
  assert.strictEqual(r.path, 'gated');
  assert.deepStrictEqual([...r.stacks].sort(), ['backend', 'web']);
  assert.match(r.reason, /stacks/);
});

test('a full spec on an auth, secret or payment path keeps every gate', () => {
  for (const [name, text] of [['auth change', AUTH_CHANGE], ['secret', SECRET]]) {
    const r = classify(text);
    assert.strictEqual(r.path, 'gated', name);
    assert.notStrictEqual(r.security, '', name);
    assert.match(r.reason, /security/, name);
  }
});

// Review C1: ordinary visibility wording merged an access-control change. Any access, visibility, ownership, credential,
// payment or personal-data signal gates - a reused rule included, since the merged path skips the stops that would
// catch a rule applied wrong.
const WISHLIST = [
  'Members should now be able to view each other\'s public wishlists. Add `GET /api/wishlists/{userId}`.',
  '- It returns the wishlist\'s `items`, newest first.',
  '- A private wishlist returns an empty items array instead of the real contents.',
  '- An unknown user id gets 404.',
].join('\n');
test('C1: a visibility, ownership or access change gates, however it is worded', () => {
  const variants = {
    wishlist: WISHLIST,
    reused: FULL_DATA.replace('- The same optional', '- Same access rule as `GET /api/loans`, and the same optional'),
    staffOnly: `${FULL_API}\n- Staff and admins only: a member-role caller gets the same 403 the overdue report gives them.`,
    owner: 'Add `PATCH /api/lists/{id}` so the owner can rename a list.\n- It returns 200 with the list.\n- Anyone else gets 404.',
    tenant: 'Add `GET /api/invoices` scoped to the caller\'s tenant.\n- It lists the tenant\'s invoices.\n- An empty tenant returns an empty array.',
    share: 'Add `POST /api/lists/{id}/share` so a list can be shared with another member.\n- It returns 201.\n- Sharing twice returns 409.',
    pii: 'Add `GET /api/members/export` with each member\'s PII columns.\n- It returns CSV.\n- An empty table returns the header only.',
    bearer: 'Add a refresh token to `POST /api/session`.\n- It returns 200 with the new token.\n- An expired one gets 401.',
  };
  for (const [name, text] of Object.entries(variants)) {
    const r = classify(text);
    assert.strictEqual(r.path, 'gated', `${name}: ${JSON.stringify(r)}`);
    assert.notStrictEqual(r.security, '', name);
  }
  const ct = classify('In src/Orders/Sync.cs, `Sync.Run` must stop when its CancellationToken fires.\n- It returns within 1 s.\n- A test cancels it mid-run.');
  assert.strictEqual(ct.security, '', 'a CancellationToken is no credential');
});

// Review C2: a backend endpoint plus the Angular service that calls it merged as one stack.
test('C2: an Angular .ts file, a component or a web page beside a backend change is two stacks', () => {
  const variants = {
    service: 'Add `GET /api/orders/{id}/timeline` returning the order\'s events, and update `src/app/order-detail.service.ts` to call it.\n- It returns the events oldest first.\n- An unknown id gets 404.',
    component: 'Add `GET /api/orders/{id}/timeline` returning the order\'s events, and show them in `order-detail.component.ts`.\n- It returns the events oldest first.\n- An unknown id gets 404.',
    webDir: 'Add `GET /api/orders/{id}/timeline` returning the events; `web/src/orders/detail.ts` renders them.\n- It returns the events oldest first.\n- An unknown id gets 404.',
    page: 'Add `GET /api/orders/{id}/timeline` returning the events, and list them on the order detail page.\n- It returns the events oldest first.\n- An unknown id gets 404.',
    store: 'Add `GET /api/orders/{id}/timeline`, and load it into the orders store.\n- It returns the events oldest first.\n- An unknown id gets 404.',
  };
  for (const [name, text] of Object.entries(variants)) {
    const r = classify(text);
    assert.deepStrictEqual([...r.stacks].sort(), ['backend', 'web'], `${name}: ${r.stacks}`);
    assert.strictEqual(r.path, 'gated', name);
  }
  assert.deepStrictEqual(classify(FULL_DATA).stacks, ['backend'], 'paging words are no web page');
});

test('the CLI prints one line per item and the path last, from stdin or a file', () => {
  const r = run(FULL_API);
  assert.strictEqual(r.status, 0, r.stderr);
  const lines = r.stdout.trim().split('\n');
  assert.deepStrictEqual(lines.map((l) => l.split(':')[0]), ['surface', 'behaviour', 'verified', 'stacks', 'security', 'bug', 'size floor', 'spec', 'path', 'stop after design']);
  assert.match(r.stdout, /^bug: no$/m);
  assert.match(r.stdout, /^path: merged$/m);
  // Audit 2026-10-20 C37 (5e550086): a gated path's step-1 stop is printed, so the run copies it instead of inferring it.
  assert.match(r.stdout, /^stop after design: no - design and plan audit run as one step$/m);
  const g = run(VAGUE);
  assert.match(g.stdout, /^spec: not full - no surface named/m);
  assert.match(g.stdout, /^path: gated$/m);
  assert.match(g.stdout, /^stop after design: yes - the design step ends on its stop, before the plan audit$/m);
  // The fresh-session hook still reads the spec and path pair it keys the gated stops on.
  assert.match(JSON.stringify(g.stdout), /(?:^|\\n)spec: [^"\n]*?\\npath: (gated|merged)\b/);
  const empty = run('');
  assert.strictEqual(empty.status, 0);
  assert.match(empty.stdout, /^path: gated$/m, 'no request text is never a full spec');
  const missing = run('', [path.join(import.meta.dirname, '..', 'scripts', 'no-such-request.txt')]);
  assert.notStrictEqual(missing.status, 0, 'an unreadable file is an error, never an empty request read as a verdict');
});

// Usage audit 2026-10-10 (C20, session 5e550032): a run sized itself small at 4 named files, one a vendored
// cross-repo contract, against the row capped at 3 files with no public contract. The script states the floor the
// request proves; the Size line may raise it, never go below it.
test('the size floor: named files, a contract, input parsing, a security path and a second stack raise it to standard, never to cross', () => {
  const floor = (text: string) => classify(text).sizeFloor;
  assert.strictEqual(floor('Fix the label in src/app/a.component.ts, src/app/a.component.html, contracts/vendored/notices.ts and src/app/a.component.spec.ts.'), 'standard', 'the measured case: 4 files, one a vendored contract');
  assert.match(classify('Touch src/a.ts, src/b.ts, src/c.ts and src/d.ts').sizeReason, /4 files named/, 'over 3 files alone is standard');
  assert.strictEqual(floor('Touch src/a.ts, src/b.ts, src/c.ts and src/d.ts'), 'standard');
  // Boundaries on the file count: 1 trivial, 2 and 3 small, 4 standard.
  assert.strictEqual(floor('Fix the typo in README.md'), 'trivial');
  assert.strictEqual(floor('Rename the variable in src/a.ts and src/b.ts'), 'small');
  assert.strictEqual(floor('Rename it in src/a.ts, src/b.ts and src/c.ts'), 'small');
  assert.strictEqual(floor('Add request validation to the create-order handler'), 'standard', 'input parsing is on the floor');
  assert.strictEqual(floor(AUTH_CHANGE), 'standard', 'a security path is on the floor');
  assert.strictEqual(floor(FULL_DATA), 'standard', 'a migration is a contract');
  assert.strictEqual(floor(MULTI_STACK), 'standard', 'two stacks floor at standard - the stack read is by words, so cross is the Size line\'s call');
  assert.match(classify(MULTI_STACK).sizeReason, /2 stacks named \(backend, web\) - cross only when both change/);
  assert.strictEqual(floor('Make src/app/orders.service.ts call GET /orders and show the date'), 'standard', 'a web change naming the endpoint it calls never floors at cross');
  for (const text of ['', 'Fix the typo in README.md', MULTI_STACK, AUTH_CHANGE]) assert.notStrictEqual(floor(text), 'cross');
  // A path named twice counts once; a Windows separator is a path; a framework's name is no file.
  assert.strictEqual(classify('Edit src/a.ts, then src/a.ts again, and src\\b.ts').paths.length, 2);
  assert.deepStrictEqual(classify('Upgrade Node.js and Vue.js in the docs').paths, []);
  assert.strictEqual(floor(''), 'trivial', 'no request text names nothing - the model raises it on what it reads');
  assert.match(run('Fix the typo in README.md').stdout, /^size floor: trivial - 1 file\(s\) named, no contract, security or parsing signal \(the Size line may raise it, never go below it\)$/m);
});

// Audit 2026-10-20 C37 (5e550011): no stop of a bug run said whether the reported error was reproduced. The script
// prints `bug: yes|no`, which the stop-contract hook reads to owe a `Repro:` line - from the ticket kind, a title that
// opens on a fix / bug / error / crash, or a reported failure anywhere; never from an error a feature should return.
test('bug: the ticket kind, the title or a reported failure says yes; a feature naming an error it returns says no', () => {
  const bug = (text: string) => classify(text).bug;
  assert.match(bug('Issue Type: Bug\nThe export page goes blank for large farms.'), /^the ticket kind/);
  assert.match(bug('Fix the refund rounding in src/Orders/Refund.cs'), /^the title \('Fix'\)/);
  assert.match(bug('[BF] Error when saving a planning entry\nSteps: open the wizard, save.'), /^the title \('Error'\)/);
  assert.match(bug('## Crash on export\nIt happens on Firefox.'), /^the title \('Crash'\)/);
  assert.match(bug('The report page crashes on Firefox for farm 1548.'), /^a reported failure \('crashes'\)/);
  assert.match(bug("can't access property 'mode', this.summary is undefined"), /^a reported failure/);
  assert.match(bug('I need to find what can cause this issue in both components.'), /^a reported failure/);
  assert.match(bug(FULL_FILE_BUG), /^a reported failure \('failing test'\)/);
  assert.strictEqual(bug(FULL_API), '', 'a 400 the endpoint returns is behaviour, not a failure');
  assert.strictEqual(bug(NO_VERIFY), '');
  assert.strictEqual(bug('Add `POST /api/items` - an empty name returns a 400 error with code name_required.'), '', "'error' past the title is behaviour");
  assert.strictEqual(bug('Add a prefix filter to the people search, with a regression test.'), '', 'a regression TEST is no regression');
  assert.strictEqual(bug(''), '');
  assert.match(run('The checkout page crashes on submit.').stdout, /^bug: yes - a reported failure \('crashes'\), so every stop past design states `Repro:`$/m);
  assert.match(run(FULL_DATA).stdout, /^bug: no$/m);
});

// The cross-task orchestrator runs the same check on its single-chat path. Every skill is a library copy in its
// own folder, so it carries its own copy of the script rather than reading into task-solve's (2.1.5 audit M100);
// the two stay byte-identical.
test('the cross-task orchestrator carries a byte-identical copy of the script in its own folder', () => {
  const owner = path.dirname(SCRIPT);
  const twin = path.join(import.meta.dirname, '..', 'stack', 'skills', 'task-solve-cross', 'scripts');
  const parts = (dir: string): string[] => fs.readdirSync(dir).filter((name) => name.startsWith('spec-check')).sort();
  assert.ok(parts(owner).includes('spec-check.js'), 'the owner holds the entry');
  assert.deepStrictEqual(parts(twin), parts(owner), 'the twin holds the same files');
  for (const name of parts(owner)) assert.strictEqual(fs.readFileSync(path.join(twin, name), 'utf8'), fs.readFileSync(path.join(owner, name), 'utf8'), `the twin's ${name} matches the owner byte for byte`);
});

// Usage audit 2026-10-11, session 5e550007: a run sized small at a 4-file starting diff ended at 10 touched files and
// never raised its size. `--touched <size>` counts what the run touched against the row's cap - the tracked diff plus
// untracked files, minus the docs root, `.claude/` and the docs hook's untracked-at-start record (Windows-shaped here:
// a backslash docs path and a CRLF record, on every OS).
test('a request named as a file argument is read from that file, not from stdin', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sd-request-'));
  try {
    const file = path.join(dir, 'request.txt');
    fs.writeFileSync(file, FULL_API);
    const r = run('', [file]);
    assert.strictEqual(r.status, 0, r.stderr);
    assert.match(r.stdout, /^path: merged$/m, 'the file text is the request; the empty stdin is not');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
test('--touched: the size re-check counts the run\'s files against the row cap', () => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'sd-touched-'));
  try {
    const git = (...a: string[]) => execFileSync('git', ['-c', 'user.email=t@example.com', '-c', 'user.name=t', ...a], { cwd: repo, encoding: 'utf8' });
    git('init', '-q');
    for (const f of ['a.cs', 'b.cs', 'c.cs']) fs.writeFileSync(path.join(repo, f), 'x\n');
    git('add', '.');
    git('commit', '-qm', 'base');
    const head = git('rev-parse', 'HEAD').trim();
    fs.mkdirSync(path.join(repo, '.alfred', 'docs', 'flow'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'old-notes.txt'), 'was here before\n');
    fs.writeFileSync(path.join(repo, '.alfred', 'docs', 'flow', `untracked-at-start-${head}`), 'old-notes.txt\r\n');
    fs.writeFileSync(path.join(repo, '.alfred', 'docs', 'plan.md'), 'plan\n');
    fs.writeFileSync(path.join(repo, '.alfred', '.gitignore'), '*\n!docs/\n');
    fs.mkdirSync(path.join(repo, '.claude'));
    fs.writeFileSync(path.join(repo, '.claude', 'settings.json'), '{}\n');
    const check = (size: string) => spawnSync(process.execPath, [SCRIPT, '--touched', size], { cwd: repo, encoding: 'utf8', env: { ...scrubbed(), ALFRED_CODE_DOCS_PATH: '.alfred\\docs' } }).stdout.trim();
    fs.writeFileSync(path.join(repo, 'a.cs'), 'y\n');
    fs.writeFileSync(path.join(repo, 'new.cs'), 'n\n');
    assert.strictEqual(check('small'), 'size check: small holds - 2 of 3 file(s) touched: a.cs, new.cs');
    assert.strictEqual(check('trivial'), 'size check: raise to standard - 2 files touched, trivial allows 1: a.cs, new.cs');
    fs.writeFileSync(path.join(repo, 'b.cs'), 'y\n');
    git('rm', '-q', 'c.cs');
    assert.strictEqual(check('small'), 'size check: raise to standard - 4 files touched, small allows 3: a.cs, b.cs, c.cs, new.cs', 'a staged deletion counts; the docs root, .claude and the recorded file do not');
    assert.strictEqual(check('standard'), 'size check: standard has no file cap - 4 file(s) touched');
    // 2.8.0: the record lives in <data root>/state/sessions/ and is read first; the legacy flow/ one above stays a fallback
    fs.mkdirSync(path.join(repo, '.alfred', 'state', 'sessions'), { recursive: true });
    fs.writeFileSync(path.join(repo, '.alfred', 'state', 'sessions', `untracked-at-start-${head}`), 'new.cs\n');
    assert.strictEqual(check('small'), 'size check: raise to standard - 4 files touched, small allows 3: a.cs, b.cs, c.cs, old-notes.txt', 'the state/sessions/ record wins over the legacy one');
    assert.match(check('huge'), /^size check: unknown size 'huge'/);
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'sd-touched-none-'));
    try { assert.match(spawnSync(process.execPath, [SCRIPT, '--touched', 'small'], { cwd: outside, encoding: 'utf8', env: scrubbed() }).stdout, /not a git checkout/); }
    finally { fs.rmSync(outside, { recursive: true, force: true }); }
  } finally { fs.rmSync(repo, { recursive: true, force: true }); }
});

test('--touched: a start record that cannot be read stops the count, it is not read as absent', () => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'sd-touched-bad-'));
  try {
    const git = (...a: string[]) => execFileSync('git', ['-c', 'user.email=t@example.com', '-c', 'user.name=t', ...a], { cwd: repo, encoding: 'utf8' });
    git('init', '-q');
    fs.writeFileSync(path.join(repo, 'a.cs'), 'x\n');
    git('add', '.');
    git('commit', '-qm', 'base');
    const head = git('rev-parse', 'HEAD').trim();
    fs.writeFileSync(path.join(repo, 'a.cs'), 'y\n');
    fs.mkdirSync(path.join(repo, '.alfred', 'state', 'sessions', `untracked-at-start-${head}`), { recursive: true });
    const run = spawnSync(process.execPath, [SCRIPT, '--touched', 'small'], { cwd: repo, encoding: 'utf8', env: scrubbed() });
    assert.notStrictEqual(run.status, 0, run.stdout);
    assert.match(run.stderr, /EISDIR/);
    assert.strictEqual(run.stdout, '');
  } finally { fs.rmSync(repo, { recursive: true, force: true }); }
});

// Before the first commit there is no HEAD: the staged files stand in for the tracked diff (the --cached fallback), the
// untracked ones join them, and the docs hook's record is keyed `unborn` instead of a commit sha.
test('--touched before the first commit: the staged and untracked files count, and the unborn record is subtracted', () => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'sd-unborn-'));
  try {
    const git = (...a: string[]) => execFileSync('git', ['-c', 'user.email=t@example.com', '-c', 'user.name=t', ...a], { cwd: repo, encoding: 'utf8' });
    git('init', '-q');
    fs.writeFileSync(path.join(repo, 'a.cs'), 'x\n');
    git('add', 'a.cs');
    fs.writeFileSync(path.join(repo, 'b.cs'), 'x\n');
    const check = (size: string) => spawnSync(process.execPath, [SCRIPT, '--touched', size], { cwd: repo, encoding: 'utf8', env: scrubbed() }).stdout.trim();
    assert.strictEqual(check('small'), 'size check: small holds - 2 of 3 file(s) touched: a.cs, b.cs', 'the staged file (--cached) and the untracked one');
    fs.mkdirSync(path.join(repo, '.alfred', 'state', 'sessions'), { recursive: true });
    fs.writeFileSync(path.join(repo, '.alfred', 'state', 'sessions', 'untracked-at-start-unborn'), 'b.cs\n');
    assert.strictEqual(check('small'), 'size check: small holds - 1 of 3 file(s) touched: a.cs', 'the file recorded as untracked at the start is no change');
  } finally { fs.rmSync(repo, { recursive: true, force: true }); }
});
