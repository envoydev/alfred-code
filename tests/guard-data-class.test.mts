#!/usr/bin/env node
// Suite for the pure judges of stack/hooks/guard-data-class.js. Runs with `npm test` (node --test).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';
import { isolateHookSuite } from '../scripts/hook-test-env.mts';
import { luhnComplete } from './card-fixture.mts';
isolateHookSuite();
// The hook reads the stack's variables at load: it stays a call after isolateHookSuite().
const require = createRequire(import.meta.url);

interface PiiCounts { emails: number; cards: number; ibans: number; phones: number; total: number }
interface SensitiveLists { listed: string[]; cleared: string[] }
interface Found { paths: string[]; names: string[] }
interface BriefInput { tool: string; text: string; paths: string[]; names: string[]; codeLines: number; aliases?: { rel: string; token: string }[] }
interface DumpFile { base: string; ext: string; bytes: number; tracked: boolean; head: string | null }
interface Judges
{
    piiCounts: (text: string) => PiiCounts;
    parseSensitivePaths: (text: string | null) => SensitiveLists;
    globMatch: (glob: string, rel: string) => boolean;
    pathState: (rel: string | null, lists: SensitiveLists) => string | null;
    dumpVerdict: (file: DumpFile) => { branch: string; why: string } | null;
    documentVerdict: (file: { ext: string; tracked: boolean; listed: boolean }) => { branch: string; kind: string } | null;
    serverOf: (toolName: string) => string | null;
    judgedTexts: (toolName: string, input: Record<string, unknown>, extraServers: string[]) => string[] | null;
    tokensOf: (text: string) => string[];
    pathCandidates: (tokens: string[]) => string[];
    nameCandidates: (tokens: string[]) => string[];
    trackedArgv: (file: string) => string[];
    pathsArgv: (candidates: string[]) => string[];
    namesArgv: (candidates: string[]) => string[];
    pathsFound: (lsOutput: string, candidates: string[]) => string[];
    namesFound: (grepOutput: string, candidates: string[]) => string[];
    egressFindings: (text: string, found: Found) => Found & { codeLines: number; any: boolean };
    codeLines: (text: string) => number;
    rewriteBrief: (input: BriefInput) => string;
    askText: (route: string, path: string, detail: string, listFile?: string) => string;
    denyText: (route: string, path: string, detail: string) => string;
    PUBLIC_NAMES: string[];
}
const judges = require(path.join('..', 'stack', 'hooks', 'guard-data-class-command.mts')) as Judges;
const {
  piiCounts, parseSensitivePaths, globMatch, pathState, dumpVerdict, documentVerdict, serverOf, judgedTexts,
  tokensOf, pathCandidates, nameCandidates, trackedArgv, pathsArgv, namesArgv, pathsFound, namesFound,
  egressFindings, codeLines, rewriteBrief, askText, denyText, PUBLIC_NAMES,
} = judges;

const emails = (count: number, domain: string) => Array.from({ length: count }, (_, i) => 'user' + i + '@' + domain);
const lines = (values: string[]) => values.join('\n');


function ibanOf(country: string, bban: string, shiftCheck = 0) {
  const toDigits = (text: string) => text.replace(/[A-Z]/g, (c) => String(c.charCodeAt(0) - 55));
  const rearranged = toDigits(bban + country + '00');
  let rem = 0;
  for (const ch of rearranged) rem = (rem * 10 + Number(ch)) % 97;
  const check = String(98 - rem).padStart(2, '0');
  const shifted = String((Number(check) + shiftCheck) % 100).padStart(2, '0');
  return country + shifted + bban;
}

const BBAN = 'WEST' + '12345698765432';

test('piiCounts counts 20 distinct emails on a real-looking domain', () => {
  const c = piiCounts(lines(emails(20, 'acme-mail.io')));
  assert.equal(c.emails, 20);
  assert.equal(c.total, 20);
});

test('piiCounts skips emails on reserved domains', () => {
  for (const domain of ['example.com', 'x.test', 'y.invalid', 'localhost', 'mail.example.org', 'host.example']) {
    assert.equal(piiCounts(lines(emails(20, domain))).total, 0, domain);
  }
});

test('piiCounts counts a Luhn-valid card and not a Luhn-invalid one', () => {
  const valid = luhnComplete('411111111111111');
  const invalid = valid.slice(0, -1) + String((Number(valid.slice(-1)) + 1) % 10);
  assert.equal(piiCounts('card ' + valid + ' ok').cards, 1);
  assert.equal(piiCounts('card ' + invalid + ' ok').cards, 0);
  const spaced = valid.replace(/(\d{4})(?=\d)/g, '$1 ');
  assert.equal(piiCounts(spaced).cards, 1);
});

test('piiCounts counts a mod-97 IBAN and not one with a wrong check digit', () => {
  assert.equal(piiCounts('iban ' + ibanOf('GB', BBAN) + ' end').ibans, 1);
  assert.equal(piiCounts('iban ' + ibanOf('GB', BBAN, 1) + ' end').ibans, 0);
  const grouped = ibanOf('GB', BBAN).replace(/(.{4})/g, '$1 ').trim();
  assert.equal(piiCounts('iban ' + grouped + ' end').ibans, 1);
});

test('piiCounts counts an E.164 phone and not a national number', () => {
  assert.equal(piiCounts('call +' + '380501234567').phones, 1);
  assert.equal(piiCounts('call 0501234567').phones, 0);
});

test('piiCounts counts a repeated value once', () => {
  const same = lines(Array(30).fill('user0@' + 'acme-mail.io'));
  assert.equal(piiCounts(same).emails, 1);
});

test('binary bytes do not throw', () => {
  const buf = Buffer.concat([Buffer.from([0, 0, 255, 254, 0x80, 0xc3]), Buffer.from('a@b.cc'), Buffer.alloc(50)]);
  assert.equal(typeof piiCounts(buf.toString('utf8')).total, 'number');
});

test('dumpVerdict: a big untracked data file is a dump by size', () => {
  const base = { base: 'orders.csv', ext: '.csv', tracked: false, head: null };
  assert.deepEqual(dumpVerdict({ ...base, bytes: 102401 }), { branch: 'dump-size', why: '100 KB .csv' });
  assert.equal(dumpVerdict({ ...base, bytes: 102400 }), null);
  assert.equal(dumpVerdict({ ...base, bytes: 500000, tracked: true }), null);
});

test('dumpVerdict: a name with a prod word is a dump by name', () => {
  assert.deepEqual(
    dumpVerdict({ base: 'orders_prod.sql', ext: '.sql', bytes: 10, tracked: false, head: null }),
    { branch: 'dump-name', why: "name says 'prod'" },
  );
  assert.equal(dumpVerdict({ base: 'production-backup.dump', ext: '.dump', bytes: 10, tracked: true, head: null })?.branch, 'dump-name');
  assert.equal(dumpVerdict({ base: 'product.csv', ext: '.csv', bytes: 10, tracked: false, head: null }), null);
});

test('dumpVerdict: 20 personal-data values in the head make a dump, 19 do not', () => {
  const base = { base: 'notes.txt', ext: '.txt', bytes: 1000, tracked: false };
  assert.deepEqual(
    dumpVerdict({ ...base, head: lines(emails(20, 'acme-mail.io')) }),
    { branch: 'dump-pii', why: '20 personal-data values: 20 emails' },
  );
  assert.equal(dumpVerdict({ ...base, head: lines(emails(19, 'acme-mail.io')) }), null);
});

test('dumpVerdict: images and pdfs are never a dump', () => {
  assert.equal(dumpVerdict({ base: 'prod.png', ext: '.png', bytes: 9e6, tracked: false, head: null }), null);
  assert.equal(dumpVerdict({ base: 'prod.pdf', ext: '.pdf', bytes: 9e6, tracked: false, head: null }), null);
});

test('documentVerdict: an untracked pdf asks, a tracked one passes', () => {
  assert.deepEqual(documentVerdict({ ext: '.pdf', tracked: false, listed: false }), { branch: 'document-untracked', kind: 'an untracked .pdf' });
  assert.equal(documentVerdict({ ext: '.pdf', tracked: true, listed: false }), null);
});

test('documentVerdict: a listed path asks even when tracked or not a document type', () => {
  const kind = 'listed in .alfred/.sensitive-paths';
  assert.deepEqual(documentVerdict({ ext: '.docx', tracked: true, listed: true }), { branch: 'document-listed', kind });
  assert.deepEqual(documentVerdict({ ext: '.md', tracked: true, listed: true }), { branch: 'document-listed', kind });
});

// The card schemes' published test numbers: Visa, Mastercard, American Express.
const CARDS = ['4111111111111111', '5555555555554444', '378282246310005'];

test('the digits after a decimal point are a fraction, never a card', () => {
  for (const card of CARDS) {
    for (const text of [`0.${card}`, `ratio 12.${card}00`, `[-0.${card}, 1.${card}]`, `${card.slice(0, 1)}.${card}, 0.${card}`, `0.${card} 0.${card}`, `-0.${card}-0.5`]) assert.equal(piiCounts(text).cards, 0, text);
  }
  const fractions = JSON.stringify(Array.from({ length: 40 }, (_, i) => Number(`0.${CARDS[i % 3]}`)));
  assert.equal(dumpVerdict({ base: 'study.json', ext: '.json', bytes: fractions.length, tracked: false, head: fractions }), null);
  // Twenty different ones, the number a dump is called at, so the verdict rests on none of them reading as a card.
  const distinct = Array.from({ length: 20 }, (_, i) => luhnComplete(`4${String(100 + i).padStart(14, '7')}`));
  assert.equal(new Set(distinct).size, 20);
  assert.equal(piiCounts(distinct.join(' ')).cards, 20);
  const decimals = `[${distinct.map((n) => `0.${n}`).join(',')}]`;
  assert.equal(dumpVerdict({ base: 'study.json', ext: '.json', bytes: decimals.length, tracked: false, head: decimals }), null);
});

test('a card is still found, after a full stop and a space too', () => {
  for (const card of CARDS) {
    for (const text of [card, `card:${card}`, `No. ${card}`, `Paid. ${card}.`, `12,${card}`]) assert.equal(piiCounts(text).cards, 1, text);
  }
  assert.equal(piiCounts('4111 1111 1111 1111').cards, 1);
});

// A number and a point before a card are a fraction only where the run has no separators and the number before it is a plain one.
test('a card written after a number and a point is still counted', () => {
  const card = '4539148803436467';
  for (const text of [`7.${'4539 1488 0343 6467'}`, `7.4539-1488-0343-6467`, `acct7.${card}`, `12.50.${card}`, `v1.${card}`]) assert.equal(piiCounts(text).cards, 1, text);
  for (const [ext, row] of [['.csv', (n: number) => `${n},7.4539 1488 0343 6467,u${n}@acme-mail.io`], ['.txt', (n: number) => `acct7.${card} u${n}@acme-mail.io`],
    ['.jsonl', (n: number) => JSON.stringify({ n, ref: `12.50.${card}`, mail: `u${n}@acme-mail.io` })]] as const) {
    const head = Array.from({ length: 25 }, (_, i) => row(i)).join('\n') + '\n';
    assert.notEqual(dumpVerdict({ base: `export${ext}`, ext, bytes: head.length, tracked: false, head }), null, ext);
  }
  // the limit: one plain number, a point and the bare run read as a fraction
  assert.equal(piiCounts(`7.${card}`).cards, 0);
});

test('parseSensitivePaths ignores comments and blanks and splits cleared lines', () => {
  const lists = parseSensitivePaths('# note\n\nclients/**\n!clients/ok/**\r\n  \n!  \n');
  assert.deepEqual(lists, { listed: ['clients/**'], cleared: ['clients/ok/**'] });
  assert.deepEqual(parseSensitivePaths(null), { listed: [], cleared: [] });
});

test('pathState: a cleared line wins over a listed one', () => {
  const lists = parseSensitivePaths('clients/**\n!clients/**');
  assert.equal(pathState('clients/a/b.pdf', lists), 'cleared');
  assert.equal(pathState('clients/a/b.pdf', parseSensitivePaths('clients/**')), 'listed');
  assert.equal(pathState('other/b.pdf', parseSensitivePaths('clients/**')), null);
});

test('pathState: a path outside the project and a glob reaching outside give nothing', () => {
  const lists = parseSensitivePaths('../x/*\n/abs/*\n**');
  assert.equal(pathState(null, lists), null);
  assert.equal(pathState('../x/a.pdf', parseSensitivePaths('../x/*')), null);
  assert.equal(pathState('/abs/a.pdf', parseSensitivePaths('/abs/*')), null);
  assert.equal(pathState('a.pdf', parseSensitivePaths('../x/*\n/abs/*')), null);
});

// Audit 2026-12-25 B10-5: a line that takes a folder off the list covered nothing in it.
test('pathState: a line with a ! before a folder clears what is under it', () => {
  const state = (line: string, rel: string) => pathState(rel, parseSensitivePaths(line));
  assert.equal(state('!hr/', 'hr/list.txt'), 'cleared');
  assert.equal(state('!export..old.csv', 'export..old.csv'), 'cleared', 'two dots inside a name are no step up');
  assert.equal(state('hr/\n!hr/', 'hrx/list.txt'), null, 'another folder is not cleared');
});

test('windows path matches a slash glob', () => {
  const normalized = 'clients\\a.pdf'.replace(/\\/g, '/');
  assert.equal(pathState(normalized, parseSensitivePaths('Clients/*.PDF')), 'listed');
});

test('globMatch: star stays in a folder, double star crosses, question matches one char', () => {
  assert.equal(globMatch('a/*.pdf', 'a/b.pdf'), true);
  assert.equal(globMatch('a/*.pdf', 'a/b/c.pdf'), false);
  assert.equal(globMatch('a/**', 'a/b/c.pdf'), true);
  assert.equal(globMatch('a/?.pdf', 'a/b.pdf'), true);
  assert.equal(globMatch('a/?.pdf', 'a/bb.pdf'), false);
  assert.equal(globMatch('a.b', 'axb'), false);
});

test('serverOf reads the server of a plain and a plugin tool name', () => {
  assert.equal(serverOf('mcp__context7__query-docs'), 'context7'); // mcp-fixture
  assert.equal(serverOf('mcp__plugin_x_context7__resolve-library-id'), 'context7'); // mcp-fixture
  assert.equal(serverOf('Read'), null);
});

test('judgedTexts: WebSearch gives its query', () => {
  assert.deepEqual(judgedTexts('WebSearch', { query: 'node fs.rmSync' }, []), ['node fs.rmSync']);
});

test('judgedTexts: WebFetch gives the decoded query values only', () => {
  const url = 'https://h.io/a/src/x.js?q=src%2Fpricing.js+bug#frag';
  assert.deepEqual(judgedTexts('WebFetch', { url, prompt: 'summarize applyDiscount' }, []), ['src/pricing.js bug']);
});

test('unparsable url is not judged', () => {
  assert.deepEqual(judgedTexts('WebFetch', { url: 'not a url' }, []), []);
});

test('judgedTexts: documentation servers give their query field, other servers are not judged', () => {
  assert.deepEqual(judgedTexts('mcp__context7__query-docs', { libraryId: '/a/b', query: 'how to x' }, []), ['how to x']); // mcp-fixture
  assert.deepEqual(judgedTexts('mcp__plugin_x_context7__resolve-library-id', { libraryName: 'react', query: 'hooks' }, []), ['hooks']); // mcp-fixture
  assert.equal(judgedTexts('mcp__serena__search_for_pattern', { pattern: 'x' }, []), null); // mcp-fixture
  assert.deepEqual(judgedTexts('mcp__ref__search', { q: 'find this' }, ['ref']), ['find this']);
  assert.equal(judgedTexts('mcp__ref__search', { q: 'find this' }, []), null);
});

test('tokensOf cuts a line suffix and pathCandidates keeps the path', () => {
  const tokens = tokensOf('at src/pricing.js:13:20');
  assert.deepEqual(tokens, ['at', 'src/pricing.js']);
  assert.deepEqual(pathCandidates(tokens), ['src/pricing.js']);
  assert.deepEqual(pathCandidates(['./src/a.js', 'noslash.js', 'src/noext']), ['src/a.js']);
});

test('nameCandidates keeps project-shaped names and drops public ones', () => {
  const tokens = tokensOf('applyDiscount clampPercent getServerSideProps fetch');
  assert.deepEqual(nameCandidates(tokens), ['applyDiscount', 'clampPercent']);
  assert.ok(PUBLIC_NAMES.includes('getServerSideProps'));
});

test('long query stays linear', () => {
  const text = ('word/path.js applyDiscount x_y; ').repeat(650).slice(0, 20000);
  const start = Date.now();
  const tokens = tokensOf(text);
  pathCandidates(tokens);
  nameCandidates(tokens);
  codeLines(text);
  piiCounts(text + 'a'.repeat(20000));
  assert.ok(Date.now() - start < 200);
});

test('candidates drop glob and magic pathspec shapes and odd names', () => {
  assert.deepEqual(pathCandidates(['src/*.js']), []);
  assert.deepEqual(pathCandidates(['src/:(top)a.js']), []);
  assert.deepEqual(nameCandidates(['a|bC_d']), []);
  assert.deepEqual(nameCandidates(['fs.rmSync']), ['rmSync']);
});

test('git argv shapes', () => {
  assert.deepEqual(trackedArgv('/p/q/file.pdf'), ['ls-files', '--error-unmatch', '--', 'file.pdf']);
  assert.deepEqual(pathsArgv(['src/a.js', 'b/c.ts']), ['ls-files', '-z', '--', ':(top,glob)**/src/a.js', ':(top,glob)**/b/c.ts']);
  const argv = namesArgv(['my$Var1', 'other']);
  assert.deepEqual(argv.slice(0, 5), ['grep', '-o', '-h', '-I', '-E']);
  assert.ok(argv.some((a) => a.includes('my\\$Var1')));
  const joined = argv.join(' ');
  assert.ok(!/\\s/.test(joined) && !/\\b/.test(joined));
  assert.ok(!argv.includes('-w'));
  assert.equal(argv.filter((a) => a === '-e').length, 2, 'one pattern per shape, not per name');
  const pathspecs = argv.slice(argv.indexOf('--'));
  assert.deepEqual(pathspecs.slice(0, 2), ['--', ':/']);
  assert.deepEqual(pathspecs.slice(2), ['**/*.md', '**/*.txt', '**/*.min.*', '**/vendor/**', '**/dist/**', '**/public/build/**', '**/public/js/**', '**/third_party/**', '**/node_modules/**'].map((g) => ':(top,exclude,glob)' + g));
  assert.ok(argv.some((a) => a.includes('[[:space:]]+(my\\$Var1|other)([^[:alnum:]_$]|$)')));
  const own = argv.filter((a) => a.includes('|other)([[:space:]]*:'));
  assert.equal(own.length, 1);
  assert.ok(own[0]?.includes('[[:space:]]*:[[:space:]]*((async[[:space:]]+)?function|async[[:space:]]*\\()') && own[0].includes('[[:space:]]*=[[:space:]]*(async[[:space:]]+)?(function|\\()'));
  assert.ok(!own[0]?.includes('[:=]'));
});

test('pathsFound and namesFound map output back to candidates', () => {
  assert.deepEqual(pathsFound('src/pricing.js\0lib/a.js\0', ['src/pricing.js', 'x/y.js']), ['src/pricing.js']);
  assert.deepEqual(pathsFound('deep/src/pricing.js\0', ['src/pricing.js']), ['src/pricing.js']);
  assert.deepEqual(pathsFound('xsrc/pricing.js\0', ['src/pricing.js']), []);
  assert.deepEqual(
    namesFound('function applyDiscount\nclampPercent = (\n', ['applyDiscount', 'clampPercent', 'other']),
    ['applyDiscount', 'clampPercent'],
  );
  assert.deepEqual(namesFound('function applyDiscountX\n', ['applyDiscount']), []);
});

test('egressFindings is quiet for a public text with nothing found', () => {
  const found = egressFindings('node 22 fs.rmSync recursive maxRetries', { paths: [], names: [] });
  assert.equal(found.any, false);
  assert.equal(egressFindings('x', { paths: ['a/b.js'], names: [] }).any, true);
  assert.equal(egressFindings('const total = items.map((b) => { return b * 2; });', { paths: [], names: [] }).any, true);
});

test('codeLines counts marker lines only when the text has the code shape', () => {
  assert.equal(codeLines('function computeTotal(a) { return a * 2; }'), 1);
  assert.equal(codeLines('node 22 fs.rmSync recursive maxRetries'), 0);
  assert.equal(codeLines('const total = items.reduce((a, b) => a + b, 0);\nif (total > max) { warn(); }'), 2);
  assert.equal(codeLines('a { b'), 0);
  assert.equal(codeLines('how do I write a for loop; and a while loop in JavaScript today'), 0);
});

test('rewriteBrief names each token to remove and gives a general example', () => {
  const brief = rewriteBrief({
    tool: 'WebSearch',
    text: 'why does applyDiscount in src/pricing.js round wrong',
    paths: ['src/pricing.js'],
    names: ['applyDiscount'],
    codeLines: 0,
  });
  assert.equal(brief, [
    'Blocked: this WebSearch query sends project code to a third-party service.',
    'Remove: src/pricing.js, applyDiscount.',
    'Keep: the language and its version, public library and API names, the error type and its generic message, the behaviour.',
    'Search again in general terms, e.g. "why does in round wrong", then apply the answer to the local code.',
    'The code itself never leaves this session.',
  ].join('\n'));
});

test('rewriteBrief counts code lines and drops the example when under 2 words are left', () => {
  const brief = rewriteBrief({ tool: 'WebSearch', text: 'fix applyDiscount\nconst a = b => { return c; };', paths: [], names: ['applyDiscount'], codeLines: 1 });
  const rows = brief.split('\n');
  assert.equal(rows.length, 5);
  assert.equal(rows[1], 'Remove: applyDiscount, 1 code line.');
  assert.ok(!rows[3]?.includes('e.g.'));
  assert.equal(rows[3], 'Search again in general terms, then apply the answer to the local code.');
  assert.ok(rewriteBrief({ tool: 'WebSearch', text: 'a\nb', paths: [], names: [], codeLines: 3 }).includes('3 code lines.'));
});

test('askText names the clear list, denyText never does', () => {
  for (const route of ['dump', 'document']) {
    assert.ok(askText(route, 'data/x.csv', 'detail').includes('.alfred/.sensitive-paths'));
    assert.ok(askText(route, 'data/x.csv', 'detail').includes("'!data/x.csv'"));
    const deny = denyText(route, 'data/x.csv', 'detail');
    assert.ok(!deny.includes('.sensitive-paths') && !deny.includes('!'));
    assert.ok(deny.startsWith('Blocked: Read of data/x.csv'));
  }
});

test('globMatch: a leading double star folder matches zero or more folders', () => {
  assert.equal(globMatch('**/x.pdf', 'x.pdf'), true);
  assert.equal(globMatch('**/x.pdf', 'a/b/x.pdf'), true);
  assert.equal(globMatch('**/x.pdf', 'a/bx.pdf'), false);
  assert.equal(globMatch('a/**/x.pdf', 'a/x.pdf'), true);
  assert.equal(globMatch('a/**/x.pdf', 'a/b/c/x.pdf'), true);
});

test('pathState: a cleared double star line clears a root-level file', () => {
  const lists = parseSensitivePaths('**/*.csv\n!**/x.csv');
  assert.equal(pathState('x.csv', lists), 'cleared');
  assert.equal(pathState('y.csv', lists), 'listed');
});

test('pathCandidates strips leading parent folders and drops an inner one', () => {
  assert.deepEqual(pathCandidates(['../../src/pricing.js']), ['src/pricing.js']);
  assert.deepEqual(pathCandidates(['./../src/pricing.js']), ['src/pricing.js']);
  assert.deepEqual(pathCandidates(['src/../x.js']), []);
  assert.deepEqual(pathCandidates(['../../src/../x.js']), []);
});

// Audit 2026-12-25 B10-2: a question mark, a colon or a full stop after it hid a path or a name the query carried.
test('a path or a name is read through the punctuation around it', () => {
  for (const text of ['in src/pricing.js?', 'in src/pricing.js.', 'src/pricing.js: boom', 'src/pricing.js:42: boom', '<src/pricing.js>', 'src\\pricing.js', '..\\src\\pricing.js!'])
    assert.deepEqual(pathCandidates(tokensOf(text)), ['src/pricing.js'], text);
  for (const text of ['why applyDiscount?', 'applyDiscount: boom', 'Book::applyDiscount', 'Book#applyDiscount', '$book->applyDiscount', 'List<applyDiscount>'])
    assert.deepEqual(nameCandidates(tokensOf(text)), ['applyDiscount'], text);
  assert.deepEqual(tokensOf('wait ... what ?'), ['wait', 'what']);
  const brief = rewriteBrief({ tool: 'WebSearch', text: 'why does ../../src/pricing.js or src\\pricing.js or Book::applyDiscount? round wrong', paths: ['src/pricing.js'], names: ['applyDiscount'], codeLines: 0 });
  assert.ok(brief.includes('e.g. "why does or or round wrong",'), brief);
});

test('serverOf reads the server of a claude.ai connector', () => {
  assert.equal(serverOf('mcp__claude_ai_Context7__query-docs'), 'Context7'); // mcp-fixture
  assert.deepEqual(judgedTexts('mcp__claude_ai_Context7__query-docs', { query: 'how to x' }, []), ['how to x']); // mcp-fixture
  assert.deepEqual(judgedTexts('mcp__claude_ai_Ref__search', { q: 'find' }, ['claude_ai_Ref']), ['find']); // mcp-fixture
});

// Audit 2026-12-25 B10-5: each of these lines named a folder and covered nothing in it.
test('pathState: a line that names a folder covers what is under it', () => {
  const state = (line: string, rel: string) => pathState(rel, parseSensitivePaths(line));
  for (const line of ['hr', 'hr/', './hr/', './hr/**', 'hr\\*.txt', 'HR/']) assert.equal(state(line, 'hr/list.txt'), 'listed', line);
  assert.equal(state('hr', 'team/hr/a/b.txt'), 'listed', 'no slash: at any depth, as a bare glob');
  assert.equal(state('team/hr', 'team/hr/a/b.txt'), 'listed');
  assert.equal(state('team/hr', 'x/team/hr/a.txt'), null, 'a line with a slash stays anchored');
  assert.equal(state('!hr/*.txt', 'hr/list.txt'), 'cleared', 'a glob clears as before');
  for (const line of ['hr', 'hr/']) assert.equal(state(line, 'hrx/list.txt'), null, line);
  for (const line of ['/', './', '../hr', '/hr/', 'a/../hr']) assert.equal(state(line, 'hr/list.txt'), null, line);
  assert.equal(state('hr/*.txt', 'hr/a/list.txt'), null, 'a star stays in its folder');
});

test('denyText never names the list file, even for the kind a listed document carries', () => {
  const kind = documentVerdict({ ext: '.docx', tracked: true, listed: true })?.kind ?? '';
  assert.ok(kind.includes('.sensitive-paths'));
  const deny = denyText('document', 'clients/a.docx', kind);
  assert.ok(!deny.includes('.sensitive-paths'));
  assert.ok(deny.includes('listed as sensitive'));
  assert.ok(!denyText('dump', 'a.csv', 'see .alfred/.sensitive-paths').includes('.sensitive-paths'));
  assert.ok(askText('document', 'clients/a.docx', kind).includes('.alfred/.sensitive-paths'));
});
