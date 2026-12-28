// analyze-usage-cost.test.mts - the price table, the cost of a message and a rollup, and the MCP failure counts.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert';
import { test } from 'node:test';
import { OWN_SID, PARENT_SID, SCRIPT, forkFixture, line, navCall, navTranscript, run, scT, tmp, tool, usage, writeFixture } from './analyze-usage-shared-fixture.mts';

// The analyzer reads these keys from its environment, so a runner's own value would move the numbers the tests pin.
const ANALYZER_ENV_KEYS = ['CLAUDE_CODE_IDLE_COMPACT_MIN_TOKENS', 'CLAUDE_CODE_SESSION_ID', 'CLAUDE_PLUGIN_OPTION_HOOK_PROFILE'];
for (const key of Object.keys(process.env)) if (key.startsWith('ALFRED_CODE_') || ANALYZER_ENV_KEYS.includes(key)) delete process.env[key];

// ---------- dollars: a dated list-price table, a cost per session and per seat ----------

test('price table: every row is complete, sourced and dated, and the page\'s stated multipliers hold', () => {
  const t = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', 'meta', 'model-prices.json'), 'utf8'));
  assert.match(t.source, /^https:\/\/platform\.claude\.com\/docs\//);
  assert.match(t.fetched, /^\d{4}-\d{2}-\d{2}$/);
  const ids = t.models.map((m: { id: string }) => m.id);
  assert.strictEqual(new Set(ids).size, ids.length, 'one row per model id');
  // The page states the cache columns as multipliers of the base input price: 1.25x for a
  // 5-minute write, 2x for a 1-hour write, 0.1x for a hit except the two it names. A refresh that
  // mistypes one column breaks here, not in a report.
  const hit: Record<string, number> = { 'claude-fable-5-2': 0.025, 'claude-mythos-5-2': 0.025, 'claude-fable-5-1': 0.025, 'claude-mythos-5-1': 0.025,
    'claude-opus-5-6': 0.05, 'claude-sonnet-5-6': 0.05, 'claude-opus-5-5': 0.05, 'claude-sonnet-5-5': 0.05 };
  const within = (a: number, b: number) => Math.abs(a - b) < 1e-9;
  for (const m of t.models) {
    // the pre-4 generation is named version first (claude-3-5-haiku-20241022, per the deprecations page)
    assert.match(m.id, /^claude-(?:[a-z]+-\d+(?:-\d+)?|\d+-\d+-[a-z]+)$/, `${m.id}: a dateless API id`);
    for (const k of ['input', 'cache_write_5m', 'cache_write_1h', 'cache_read', 'output']) assert.ok(m[k] > 0, `${m.id}: ${k}`);
    assert.ok(within(m.cache_write_5m, 1.25 * m.input), `${m.id}: 5m write is 1.25x input`);
    assert.ok(within(m.cache_write_1h, 2 * m.input), `${m.id}: 1h write is 2x input`);
    assert.ok(within(m.cache_read, (hit[m.id] || 0.1) * m.input), `${m.id}: cache hit multiplier`);
    if (m.fast) assert.ok(m.fast.input > m.input && m.fast.output > m.output, `${m.id}: fast mode is a premium`);
    if (m.long_prompt) {
      const l = m.long_prompt;
      assert.ok(Number.isInteger(l.over) && l.over > 0, `${m.id}: long_prompt.over`);
      assert.ok(l.input > m.input && l.output > m.output, `${m.id}: a long prompt is a premium`);
      assert.ok(within(l.cache_write_5m, 1.25 * l.input) && within(l.cache_write_1h, 2 * l.input) && within(l.cache_read, 0.1 * l.input), `${m.id}: the long tier keeps the cache multipliers`);
    }
  }
  // 2.1.6 K3: every model the stack itself knows a context window for is priced - the shipped
  // model-windows.json is the stack's other model list, and a model on it with no row here reported every
  // one of its messages unpriced (claude-sonnet-5-5, on the page since 2026-09-28, had none).
  const windows = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', 'stack', 'hooks', 'model-windows.json'), 'utf8')).models;
  for (const id of Object.keys(windows)) assert.ok(ids.includes(id), `${id}: in model-windows.json, so it needs a price row`);
  // ... and the reverse: a priced model with no window row takes the 1M default, above a 200k window's real edge.
  for (const id of ids) assert.ok(id in windows, `${id}: priced, so it needs a model-windows.json row`);
  // A retired model keeps its row after the page drops it, so an old transcript still prices and 'not on the pricing page' stays true.
  for (const id of ['claude-opus-4', 'claude-sonnet-4', 'claude-3-5-haiku']) assert.ok(ids.includes(id), `${id}: a retired row the table keeps`);
});

// A synthetic table with round prices, so every dollar below is counted by hand and stays true
// whatever the real table says after its next refresh.
function writePrices(dir: string) {
  const f = path.join(dir, 'prices.json');
  fs.writeFileSync(f, JSON.stringify({ source: 'https://example.test/pricing', fetched: '2026-01-01', models: [
    { id: 'claude-test-a', input: 1, cache_write_5m: 1.25, cache_write_1h: 2, cache_read: 0.1, output: 5, fast: { input: 2, output: 10 } },
    { id: 'claude-test-b', input: 10, cache_write_5m: 12.5, cache_write_1h: 20, cache_read: 1, output: 50 },
  ] }));
  return f;
}
const costUsage = (i: number, cc: number, cr: number, out: number, split?: number[] | null, extra = {}) => ({ ...usage(i, cc, cr, out), ...(split ? { cache_creation: { ephemeral_5m_input_tokens: split[0], ephemeral_1h_input_tokens: split[1] } } : {}), ...extra });
const costAsst = (id: string, ts: string, model: string, u: object) => line({ type: 'assistant', timestamp: ts, message: { id, model, usage: u, content: [] } });
const near = (a: number, b: number, what: string) => assert.ok(Math.abs(a - b) < 1e-12, `${what}: ${a} vs ${b}`);

test('cost: a row priced by prompt length bills a message past its threshold at the long rates, input, reads and writes counted', () => {
  // claude-test-l: 1 / 1.25 / 2 / 0.1 / 5 up to 1000 prompt tokens, x5 past it.
  // m1 (prompt 100 + 400 written + 500 read = 1000, at the line): 100*1 + 400*1.25 + 500*0.1 + 10*5 = 700
  // m2 (prompt 1001 by its cache reads alone): 1*5 + 1000*0.5 + 10*25 = 755 -> together 1455 -> $0.001455
  const dir = tmp();
  const file = path.join(dir, 'session.jsonl');
  fs.writeFileSync(file,
    costAsst('m1', scT(0), 'claude-test-l', costUsage(100, 400, 500, 10, [400, 0])) +
    costAsst('m2', scT(1), 'claude-test-l', costUsage(1, 0, 1000, 10, [0, 0])));
  const prices = path.join(dir, 'prices.json');
  fs.writeFileSync(prices, JSON.stringify({ source: 'https://example.test/pricing', fetched: '2026-01-01', models: [
    { id: 'claude-test-l', input: 1, cache_write_5m: 1.25, cache_write_1h: 2, cache_read: 0.1, output: 5,
      long_prompt: { over: 1000, input: 5, cache_write_5m: 6.25, cache_write_1h: 10, cache_read: 0.5, output: 25 } },
  ] }));
  const out = run([file, '--prices', prices]);
  assert.ok(Math.abs(out.main.cost.usd - 0.001455) < 1e-12, String(out.main.cost.usd));
});

test('cost: priced once per message from the folded usage, split by cache TTL, fast mode scaled, unpriced named, seats summed', () => {
  // main m1 (claude-test-a, a dated id): three STREAMED rows of one message, output growing 10 ->
  //   200 -> 2000 while the input side repeats - folded once: in 1000, 5m write 1000, 1h write 3000,
  //   read 100000, out 2000 = 1000*1 + 1000*1.25 + 3000*2 + 100000*0.1 + 2000*5 = 28,250 -> $0.02825
  //   (a per-row sum would have billed 3000 in, 12000 written, 300000 read, 2210 out)
  // main m2 (claude-test-a[1m], fast, no split): write 1000 at the 5m rate, read 50000, out 1000,
  //   every input column x2 (fast input 2 / input 1), output at the fast 10:
  //   1000*1.25*2 + 50000*0.1*2 + 1000*10 = 22,500 -> $0.0225
  // main m3 (claude-mystery-9): unpriced, named with its message count
  // seat s1 aspnet-implementer (claude-test-b): 100*10 + 10000*1 + 100*50 = 16,000 -> $0.016
  // seat s2 evidence-gatherer (claude-test-b): 1000*50 = 50,000 -> $0.05
  // hand count: main $0.05075, seats $0.066, session $0.11675
  const dir = tmp();
  const file = path.join(dir, 'session.jsonl');
  fs.writeFileSync(file,
    costAsst('m1', scT(0), 'claude-test-a-20260101', costUsage(1000, 4000, 100000, 10, [1000, 3000])) +
    costAsst('m1', scT(1), 'claude-test-a-20260101', costUsage(1000, 4000, 100000, 200, [1000, 3000])) +
    costAsst('m1', scT(2), 'claude-test-a-20260101', costUsage(1000, 4000, 100000, 2000, [1000, 3000])) +
    costAsst('m2', scT(3), 'claude-test-a[1m]', costUsage(0, 1000, 50000, 1000, null, { speed: 'fast' })) +
    costAsst('m3', scT(4), 'claude-mystery-9', costUsage(10, 0, 0, 10, [0, 0])) +
    line({ type: 'cost-state', timestamp: scT(5), totalCostUSD: 0.2, modelUsage: { 'claude-test-a': { inputTokens: 1000, outputTokens: 3000, cacheReadInputTokens: 150000, cacheCreationInputTokens: 5000 } } }));
  const sub = path.join(dir, 'subagents');
  fs.mkdirSync(sub);
  fs.writeFileSync(path.join(sub, 'agent-s1.jsonl'), costAsst('s1', scT(6), 'claude-test-b', costUsage(100, 0, 10000, 100, [0, 0])));
  fs.writeFileSync(path.join(sub, 'agent-s1.meta.json'), JSON.stringify({ agentType: 'aspnet-implementer' }));
  fs.writeFileSync(path.join(sub, 'agent-s2.jsonl'), costAsst('s2', scT(7), 'claude-test-b', costUsage(0, 0, 0, 1000, [0, 0])));
  fs.writeFileSync(path.join(sub, 'agent-s2.meta.json'), JSON.stringify({ agentType: 'evidence-gatherer' }));
  const prices = writePrices(dir);
  const out = run([file, '--prices', prices]);
  assert.strictEqual(out.main.total.output, 3010, 'the streamed rows fold to their last snapshot, never a per-row sum');
  assert.strictEqual(out.main.total.cacheRead, 150000);
  near(out.main.cost.usd, 0.05075, 'main');
  assert.deepStrictEqual(out.main.cost.unpriced, { 'claude-mystery-9': 1 });
  assert.strictEqual(out.main.cost.noSplitMsgs, 1);
  assert.strictEqual(out.main.cost.fastMsgs, 1);
  near(out.agents.find((a: { id: string }) => a.id === 's1').stats.cost.usd, 0.016, 'seat s1');
  near(out.cost.usd, 0.11675, 'session');
  near(out.cost.subagents, 0.066, 'seats');
  near(out.cost.byType['evidence-gatherer'], 0.05, 'seat type');
  const txt = execFileSync('node', [SCRIPT, file, '--prices', prices], { encoding: 'utf8' });
  assert.match(txt, /cost at list price\s+~\$0\.12 - main \$0\.05, subagents \$0\.07 over 2 seat\(s\) \(evidence-gatherer \$0\.05, aspnet-implementer \$0\.02\); cost-state billed \$0\.20; unpriced: claude-mystery-9 x1 msg - not on the pricing page \(fetched 2026-01-01\); 1 msg\(s\) with no cache-write split, billed at the 5-minute rate; 1 fast-mode msg\(s\)/);
  assert.match(txt, /tests: list price from https:\/\/example\.test\/pricing, fetched 2026-01-01/);
  assert.match(txt, /evidence-gatherer\s+1\s+1\.0k\s+0\s+1\s+\$0\.05/, 'the seat table carries a cost column');
  const md = execFileSync('node', [SCRIPT, file, '--prices', prices, '--report-md'], { encoding: 'utf8' });
  assert.match(md, /\| agent type \| n \| output \| cache-read \| msgs \| cost \| wall \| top tools \|/);
  assert.match(md, /\| cost at list price \| ~\$0\.12 - main \$0\.05/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('cost: a copied fork prefix is the parent\'s bill, a rollup carries a cost per session, a missing table says so', () => {
  const dir = tmp();
  const prices = writePrices(dir);
  // the parent's message (read 5000 at 0.1, out 1 at 5 = 505 -> $0.000505) is copied into the fork;
  // the fork's own message (out 100 at 5 = 500 -> $0.0005) is the fork's whole cost
  const parentRow = { type: 'assistant', timestamp: '2026-07-15T07:00:00.000Z', message: { id: 'p1', model: 'claude-test-a', usage: usage(0, 0, 5000, 1), content: [] } };
  const ownRow = { type: 'assistant', timestamp: '2026-07-15T07:10:00.000Z', message: { id: 'o1', model: 'claude-test-a', usage: usage(0, 0, 0, 100), content: [] } };
  const file = forkFixture(dir, {
    parentRows: [{ ...parentRow, sessionId: PARENT_SID, session_id: PARENT_SID }],
    ownRows: [{ ...parentRow, sessionId: OWN_SID, session_id: PARENT_SID }, { ...ownRow, sessionId: OWN_SID, session_id: OWN_SID }],
  });
  const out = run([file, '--prices', prices]);
  near(out.main.cost.usd, 0.0005, 'own');
  near(out.main.cost.prefixUsd, 0.000505, 'prefix');
  // rollup: one cost per session, the fork's own and the parent's own - the prefix is never billed twice
  const roll = run([dir, '--prices', prices]);
  const bySid = Object.fromEntries(roll.sessions.map((r: { session: string; cost: unknown }) => [r.session, r.cost]));
  near(bySid[OWN_SID], 0.0005, 'fork row');
  near(bySid[PARENT_SID], 0.000505, 'parent row');
  const rtxt = execFileSync('node', [SCRIPT, dir, '--prices', prices], { encoding: 'utf8' });
  assert.match(rtxt, /\bcost\b/);
  assert.match(rtxt, /\$0\.0005\b/);
  const none = execFileSync('node', [SCRIPT, file, '--prices', path.join(dir, 'absent.json')], { encoding: 'utf8' });
  assert.match(none, /cost at list price\s+price table unreadable/);
  fs.rmSync(dir, { recursive: true, force: true });
});

// ---------- MCP failures: the calls a server answered with an error, per server, per session ----------

test('MCP failures: a server error counts per server across main and seats; a guard, a harness rejection and a decline do not', () => {
  // main: serena find_symbol ok | serena find_symbol ERROR (the server's own 'Error executing tool')
  //       serena get_symbols_overview ok | context7 query-docs ERROR (MCP timeout)
  //       context7 resolve-library-id: a guard denial -> REJECTED, never ran
  //       memory memory_search: an InputValidationError -> REJECTED by the harness, never ran
  //       chrome-control browser_click: the user declined -> an answer, not a failure
  // seat: serena find_symbol ERROR | firefox-control browser_navigate ok
  // hand count: 9 calls, 3 server errors (serena 2 of 4, context7 1 of 2), 2 rejected
  const dir = tmp();
  const file = path.join(dir, 'session.jsonl');
  const mcpName = (server: string, tool: string) => `mcp__plugin_${server}_${server}__${tool}`;
  navTranscript(file, [
    navCall('e1', mcpName('navigation', 'find_symbol'), { name_path: 'A' }),
    navCall('e2', mcpName('navigation', 'find_symbol'), { name_path: 'B' }),
    navCall('e3', mcpName('navigation', 'get_symbols_overview'), { relative_path: 'src/a.cs' }),
    navCall('e4', mcpName('documentation', 'query-docs'), { query: 'x' }),
    navCall('e5', mcpName('documentation', 'resolve-library-id'), { libraryName: 'y' }),
    navCall('e6', mcpName('memory', 'memory_search'), {}),
    navCall('e7', mcpName('chrome-control', 'browser_click'), { element: 'OK' }),
  ], {
    e2: { text: 'Error executing tool find_symbol: language server not running', error: true },
    e4: { text: 'MCP error -32001: Request timed out', error: true },
    e5: { text: 'Blocked: this call is gated [node "/x/hooks/guard-unapproved-dispatch.js"]', error: true },
    e6: { text: '<tool_use_error>InputValidationError: memory_search failed due to the following issue: query is required</tool_use_error>', error: true },
    e7: { text: "The user doesn't want to proceed with this tool use.", error: true },
  });
  const sub = path.join(dir, 'subagents');
  fs.mkdirSync(sub);
  navTranscript(path.join(sub, 'agent-s1.jsonl'), [
    navCall('f1', mcpName('navigation', 'find_symbol'), { name_path: 'C' }),
    navCall('f2', mcpName('firefox-control', 'browser_navigate'), { query: 'z' }),
  ], { f1: { text: 'Error executing tool find_symbol: timeout', error: true } });
  const { main, agents } = run([file]);
  assert.strictEqual(main.mcp.navigation.errors, 1);
  assert.strictEqual(main.mcp.documentation.errors, 1);
  assert.strictEqual(main.mcp.documentation.rejected, 1, 'a guard denial is a rejection, not a server failure');
  assert.strictEqual(main.mcp.memory.errors, 0);
  assert.strictEqual(main.mcp.memory.rejected, 1, 'a schema failure never reached the server');
  assert.strictEqual(main.mcp['chrome-control'].errors, 0, 'a decline is an answer');
  assert.strictEqual(agents[0].stats.mcp.navigation.errors, 1);
  const txt = execFileSync('node', [SCRIPT, file], { encoding: 'utf8' });
  assert.match(txt, /MCP failures\s+3 of 9 MCP call\(s\) returned an error: navigation 2\/4, documentation 1\/2; 2 more rejected before the server ran \(a guard or the harness\)/);
  const md = execFileSync('node', [SCRIPT, file, '--report-md'], { encoding: 'utf8' });
  assert.match(md, /\| navigation \| 4 \| [^|]+ \| 2 \|/, 'the MCP table counts server errors only');
  assert.match(md, /\| MCP failures \| 3 of 9 MCP call\(s\)/);
  // per session, in the rollup
  const roll = run([dir]);
  assert.deepStrictEqual(roll.sessions[0].mcp, { calls: 9, errors: 3 });
  const rtxt = execFileSync('node', [SCRIPT, dir], { encoding: 'utf8' });
  assert.match(rtxt, /mcp-err/);
  assert.match(rtxt, /\b3\/9\b/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('MCP failures: a session with no MCP call says so', () => {
  const dir = tmp();
  const file = writeFixture(dir);
  const txt = execFileSync('node', [SCRIPT, file], { encoding: 'utf8' });
  assert.match(txt, /MCP failures\s+no MCP call/);
  fs.rmSync(dir, { recursive: true, force: true });
});
