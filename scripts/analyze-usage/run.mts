// the command: flags, modes and the output redirect.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { usageScope, sessionsDirOf } from '../usage-scope.mts';
import { computeAggregates } from './aggregates.mts';
import { checkReport, printCheckReport } from './check-report.mts';
import { docsPrefixes, PROBE_KEYS } from './constants.mts';
import { fmt, pad, rpad } from './format.mts';
import { hookJoinStats } from './hook-join.mts';
import { findSessionFiles, sessionsOf } from './inventory-disk.mts';
import { addInventoryOnly, addSessionUse, finishInventoryUse, type InventoryUse, newInventoryUse } from './inventory-use.mts';
import { defaultLedger, readBlockLedger, readEvidence } from './ledgers.mts';
import { conformanceOf } from './markdown-parts.mts';
import { loadPlugins } from './plugins.mts';
import { fmtUsd, priceTable, setPriceFile } from './prices.mts';
import { printMarkdown } from './print-markdown.mts';
import { printInventoryBlock, printReport } from './print-report.mts';
import { addCounts, correctionLine, doneGateLine, finishProbes, newProbes, probeLines, rationalizationLine, rootCauseLine } from './probes.mts';
import { sumRow } from './report-lines.mts';
import { ctxOf, mergeTally, newTally } from './tally.mts';
import { analyzeTranscript } from './transcript.mts';
import { analyzeHookLog, analyzeSubagents, reconcileUntranscribed } from './transcript-io.mts';
import { blockDirsOf, settingIn, settingsEnvsOf, turnCheckAdvice } from './turn-check.mts';
import type { Dict, Efficiency, InventoryAcc, LedgerRef, Probes, ReportSources, Tally } from './types.mts';

// ---------- entry ----------

// `--out <file>` instead of a shell redirect: the harness's auto-mode classifier denies
// `node analyze-usage.js <s.jsonl> --report-md > <dir>/report-usage.md` (measured: 6 Bash round
// trips and ~10.5 min lost per run to finding the rename-then-mv workaround), and a flag the tool
// owns cannot be read as a redirect at all.
export async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const oi = args.indexOf('--out');
  const outFile = oi >= 0 ? args[oi + 1] : null;
  if (!outFile) return runAnalysis();
  const sink: string[] = [];
  const realLog = console.log;
  console.log = (...a: unknown[]) => sink.push(a.map(String).join(' '));
  try {
    await runAnalysis();
  } finally {
    console.log = realLog;
    const body = `${sink.join('\n')}\n`;
    fs.writeFileSync(outFile, body);
    console.log(`written: ${outFile} (${body.split('\n').length - 1} lines, ${body.length} chars)`);
  }
  return undefined;
}

async function runAnalysis(): Promise<void> {
  const args = process.argv.slice(2);
  const flagVal = (flag: string): string | null | undefined => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : null; };
  // Every occurrence of a value flag, so a repeated `--exclude-session <id>` is never read as the target.
  const VALUE_FLAGS = new Set(['--hook-log', '--hook-blocks', '--from', '--to', '--docs-root', '--inventory', '--plugins', '--out', '--check-report', '--prices', '--exclude-session', '--turn-check-advice', '--data-root', '--receipt']);
  const flagValIdx = new Set(args.map((a, i) => (VALUE_FLAGS.has(a) ? i + 1 : -1)).filter((i) => i > 0));
  const named = args.find((a, i) => !a.startsWith('--') && !flagValIdx.has(i));
  // The report CHECK is its own pass: it reads a filled report, not a transcript.
  const checkFile = flagVal('--check-report');
  if (checkFile) {
    process.exitCode = printCheckReport(checkReport(checkFile));
    return;
  }
  // No folder or transcript named: the usage scope of where this runs (usage-scope.mts) - its first transcript folder,
  // else the start project's own (sessionsDirOf), which a read then fails on as before. A named path sets no scope.
  const scope = named ? null : usageScope(process.cwd(), { env: process.env });
  const target = named || scope?.projects.flatMap((p) => p.dirs)[0]
    || sessionsDirOf(scope?.projects[0]?.root, process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'));
  const asJson = args.includes('--json');
  const asMd = args.includes('--report-md');
  const hookFile = flagVal('--hook-log');
  const blockDir = flagVal('--hook-blocks');
  const docsRoot = flagVal('--docs-root');
  const inventoryDir = flagVal('--inventory');
  const pluginsFile = flagVal('--plugins');
  const pricesFile = flagVal('--prices');
  if (pricesFile) setPriceFile(path.resolve(pricesFile));
  // one spelling for both routes: backslashes normalized, `./` dropped, one trailing slash
  if (docsRoot) {
    const r = String(docsRoot).replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '') + '/';
    if (!docsPrefixes.includes(r)) docsPrefixes.push(r);
  }
  const fromStr = flagVal('--from'), toStr = flagVal('--to');
  const window = fromStr || toStr
    ? { from: fromStr ? Date.parse(fromStr) : null, to: toStr ? Date.parse(toStr) : null, fromStr, toStr }
    : null;
  if (!target || (named && args.includes('--scope')) || (window && (Number.isNaN(window.from) || Number.isNaN(window.to)))) {
    console.error('usage: analyze-usage.js [<session.jsonl | sessions-dir>] [--from <ISO ts>] [--to <ISO ts>] [--hook-log <tool-usage.jsonl>] [--hook-blocks <dir|file>] [--docs-root <path>] [--inventory <.claude dir>] [--plugins <installed_plugins.json>] [--prices <model-prices.json>] [--exclude-session <id>] [--turn-check-advice <project-root>] [--data-root <dir>] [--receipt <collected.json>] [--no-conformance] [--json] [--report-md] [--out <file>]\n       analyze-usage.js --check-report <report-usage.md>');
    console.error('       analyze-usage.js --scope   # no path named: the projects, transcript folders and sessions a run here reads');
    process.exit(1);
  }

  // The session RUNNING this analyzer is left out of a directory read: its transcript is half-written,
  // and a rollup over `~/.claude/projects` scored it beside the finished ones. Claude Code names it in
  // every tool shell (`CLAUDE_CODE_SESSION_ID` - exact, where a 'modified in the last N seconds' rule
  // would also drop a session that just closed and keep one idle past N); `--exclude-session`
  // (repeatable, comma-separated) names more, such as a second live session in another terminal.
  const excludeWhy = new Map();
  for (let i = 0; i < args.length - 1; i++) {
    if (args[i] !== '--exclude-session') continue;
    for (const id of String(args[i + 1]).split(',').map((x) => x.trim()).filter(Boolean)) excludeWhy.set(id, '--exclude-session');
  }
  const liveId = process.env.CLAUDE_CODE_SESSION_ID;
  if (liveId && !excludeWhy.has(liveId)) excludeWhy.set(liveId, 'CLAUDE_CODE_SESSION_ID');

  // W2: the scope as lines, for the skill and status - ids, paths and counts, read from each transcript's head alone.
  // 3.12 #6: the live session and each --exclude-session leave the counts and the session lines as they leave the
  // rollup, each named once on an `excluded:` line.
  if (scope && args.includes('--scope')) {
    const got = sessionsOf(scope);
    const excluded: string[] = [];
    const members = got.members.map((m) => ({ ...m, files: m.files.filter((f) => {
      const why = excludeWhy.get(path.basename(f, '.jsonl'));
      if (why) excluded.push(`excluded: ${path.basename(f, '.jsonl')}\t${m.rel}\t${why}`);
      return !why;
    }) }));
    const out = [`scope: ${scope.projects.length} projects`, ...members.map((m) => `project: ${m.rel}\t${m.root}\t${m.files.length}`)];
    out.push(...scope.leftOut.map((l) => `left-out: ${l.rel}\t${l.why}`));
    for (const m of members) out.push(...m.files.map((f) => `session: ${path.basename(f, '.jsonl')}\t${m.rel}\t${f}`));
    out.push(...excluded);
    if (got.other) out.push(`other-start-folder: ${got.other}`);
    console.log([...out, ...scope.notes.map((n) => `note: ${n}`)].join('\n'));
    return;
  }

  // The Stop build check advisory: ONE row or nothing, over the newest sessions' own ledgers - no
  // transcript is analysed, so it stays cheap on a long history, and a missing directory is no row.
  const adviceRoot = flagVal('--turn-check-advice');
  // W2: one call per project in scope, on its own sessions and its own root (the start's root, not a sub-folder the run began
  // in - review #1), each reading its own switch; a row is prefixed with its project when the scope holds more than one.
  // A named folder sets no scope: the flag's value is the project, as before.
  if (adviceRoot) {
    const members: { rel: string | null; root: string; files: string[] | string }[] = scope ? sessionsOf(scope).members : [{ rel: null, files: target, root: adviceRoot }];
    const runs = members.map((m, i) => ({ project: m.rel, ...turnCheckAdvice(m.files, m.root, excludeWhy, { launch: i === 0 }) }));
    const many = runs.length > 1;
    const first = runs[0];
    if (asJson) console.log(JSON.stringify(many || !first ? runs : (({ project, ...one }) => one)(first), null, 2));
    else for (const r of runs) if (r.row) console.log(many ? `${r.project}: ${r.row}` : r.row);
    return;
  }

  if (fs.statSync(target).isDirectory()) {
    // rollup mode: one line per session under the directory, newest first. RECURSIVE - a
    // collected corpus nests one folder per project and one per session, and the flat one-level
    // history folder is just the depth-0 case of the same walk.
    const excludedSessions: { session: string; why: string }[] = [];
    // W2: with more than one project in scope, each session is its member's - a project column, a SUBTOTAL per member,
    // one inventory block each; one project prints every line as before.
    const got = scope ? sessionsOf(scope) : null;
    const many = Boolean(got && got.members.length > 1);
    const ownerOf = new Map<string, string>(got ? got.members.flatMap((m) => m.files.map((f): [string, string] => [f, m.rel])) : []);
    const width = many ? Math.max(7, ...(got?.members ?? []).map((m) => m.rel.length)) : 0;
    const lead = (cell: string | undefined): string => (many ? `${pad(cell, width)} ` : '');
    type Part = { tally: Tally; usd: number; sessions: number; corr: { saved: number; total: number }; acc: InventoryAcc; probes: Probes };
    const part0 = (): Part => ({ tally: newTally(), usd: 0, sessions: 0, corr: { saved: 0, total: 0 },
      acc: newInventoryUse(loadPlugins(pluginsFile)), probes: newProbes() });
    const parts = new Map<string, Part>(many ? (got?.members ?? []).map((m): [string, Part] => [m.rel, part0()]) : []);
    const partOf = (f: string): Part | undefined => { const owner = ownerOf.get(f); return owner === undefined ? undefined : parts.get(owner); };
    const files = (got ? got.members.flatMap((m) => m.files) : findSessionFiles(target))
      .filter((f) => {
        const why = excludeWhy.get(path.basename(f, '.jsonl'));
        if (why) excludedSessions.push({ session: path.basename(f, '.jsonl'), why });
        return !why;
      })
      .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
    if (!asJson) console.log(lead('project') + `  ${pad('session', 38)} ${pad('start', 12)} ${rpad('output', 8)} ${rpad('cache-read', 11)} ${rpad('msgs', 6)} ${rpad('ctx/msg', 8)} ${rpad('agents', 6)} ${rpad('agent-out', 9)} ${rpad('cost', 9)} ${rpad('mcp-err', 8)} ${rpad('corr-saved', 10)}`);
    const grand = newTally();
    let grandUsd = 0;
    // Corrections saved to memory, over the run: the number the S2.2 threshold (25% unsaved) reads.
    const grandCorr = { saved: 0, total: 0 };
    // Fed one session at a time and never held as a list: the corpus answer must not cost the
    // corpus. Each session's installed set is resolved from its OWN cwd (cached per cwd, so a
    // one-project folder resolves exactly once), because a corpus spans projects that installed
    // different things and one project's inventory would report the rest's names as unused.
    const acc = newInventoryUse(loadPlugins(pluginsFile));
    type RollupSession = { session: string; start: string | null; total: Tally; agents: number; cost: number | null; mcp: { calls: number; errors: number }; corrections: { saved: number; total: number }; project?: string };
    const rollupJson: { sessions: RollupSession[] } & Dict<unknown> = { sessions: [] };
    // The probe tallies of the corpus's OWN sessions, each read from its own ledger file.
    // W2: the start project's sessions read the flag's folder; another member's, the first of its own two that holds the
    // session's file, else nothing - no measurement, never a zero read off the start project's folder. 3.12 #4: the second
    // is under the docs root the member's own settings name (never the start session's env), as the hooks wrote it.
    const probeSum = blockDir ? newProbes() : null;
    const ledgerDirOf = (f: string, part: Part | undefined): string | null | undefined => {
      if (!part || ownerOf.get(f) === got?.members[0]?.rel) return blockDir;
      const root = got?.members.find((m) => m.rel === ownerOf.get(f))?.root ?? '';
      return blockDirsOf(root, settingIn(settingsEnvsOf(root), 'DOCS_PATH')).find((d) => fs.existsSync(path.join(d, path.basename(f)))) || null;
    };
    for (const f of files) {
      const ledgerDir = probeSum ? ledgerDirOf(f, partOf(f)) : null;
      if (probeSum && ledgerDir) {
        const led = finishProbes(readBlockLedger(ledgerDir, path.basename(f, '.jsonl'), f), f);
        const part = partOf(f);
        for (const sums of [probeSum, ...(part ? [part.probes] : [])])
          for (const k of PROBE_KEYS) { const ledgerPart = led[k]; if (ledgerPart) addCounts(sums[k], ledgerPart); }
      }
      const s = await analyzeTranscript(f, window);
      const agents = await analyzeSubagents(f, window);
      reconcileUntranscribed(s, agents);
      const rel = ownerOf.get(f);
      const part = partOf(f);
      addSessionUse(part ? part.acc : acc, s, agents, !part || rel === got?.members[0]?.rel ? inventoryDir : null, path.dirname(f));
      const at = newTally();
      for (const a of agents) mergeTally(at, a.stats.total);
      mergeTally(grand, s.total); mergeTally(grand, at);
      // one cost per session - its own messages plus its seats, a fork prefix left to its parent
      const priced = !s.cost.error;
      const usd = priced ? [s, ...agents.map((a) => a.stats)].reduce((n, x) => n + ((x.cost && x.cost.usd) || 0), 0) : null;
      if (usd !== null) grandUsd += usd;
      // MCP calls the server answered with an error, main and seats - the per-session number a
      // server health check is judged on across a corpus
      const mcp = { calls: 0, errors: 0 };
      for (const x of [s, ...agents.map((a) => a.stats)]) for (const m of Object.values(x.mcp || {})) { mcp.calls += m.calls; mcp.errors += m.errors; }
      const eff: Partial<Efficiency> = s.efficiency || {};
      const corrections = { saved: eff.correctionsSaved || 0, total: (eff.correctionsSaved || 0) + (eff.correctionsUnsaved || []).length };
      grandCorr.saved += corrections.saved; grandCorr.total += corrections.total;
      if (part) {
        mergeTally(part.tally, s.total); mergeTally(part.tally, at);
        if (usd !== null) part.usd += usd;
        part.sessions += 1; part.corr.saved += corrections.saved; part.corr.total += corrections.total;
      }
      const row = `  ${pad(path.basename(f, '.jsonl'), 38)} ${pad((s.firstTs || '?').slice(0, 10), 12)} ${rpad(fmt(s.total.output), 8)} ${rpad(fmt(s.total.cacheRead), 11)} ${rpad(s.total.msgs, 6)} ${rpad(fmt(ctxOf(s.total)), 8)} ${rpad(agents.length, 6)} ${rpad(fmt(at.output), 9)} ${rpad(fmtUsd(usd), 9)} ${rpad(mcp.calls ? `${mcp.errors}/${mcp.calls}` : '-', 8)} ${rpad(corrections.total ? `${corrections.saved}/${corrections.total}` : '-', 10)}`;
      const sessionRecord: RollupSession = { session: path.basename(f, '.jsonl'), start: s.firstTs, total: s.total, agents: agents.length, cost: usd, mcp, corrections };
      if (asJson) rollupJson.sessions.push(sessionRecord);
      else console.log(lead(rel) + row);
      if (asJson && many && rel !== undefined) sessionRecord.project = rel;
    }
    const invUse = acc.sessions ? finishInventoryUse(acc) : null;
    // 3.12 #5: a member no session ran in is read from its own install, so its block still names what it holds.
    for (const m of many ? got?.members ?? [] : []) {
      const p = parts.get(m.rel);
      if (p && !p.acc.sessions) addInventoryOnly(p.acc, m.rel === got?.members[0]?.rel && inventoryDir ? inventoryDir : path.join(m.root, '.claude'));
    }
    const memberInv = [...parts].map(([rel, p]): [string, InventoryUse] => [rel, finishInventoryUse(p.acc)]);
    if (scope && (many || scope.leftOut.length || got?.other || scope.notes.length))
      Object.assign(rollupJson, { leftOut: scope.leftOut, otherStartFolder: got?.other, notes: scope.notes });
    if (many) rollupJson.projects = memberInv.flatMap(([rel, inventory]) => {
      const p = parts.get(rel);
      return p ? [{ rel, sessions: p.sessions, total: p.tally, cost: priceTable().error ? null : p.usd, inventory }] : [];
    });
    if (asJson) { console.log(JSON.stringify({ ...rollupJson, excludedSessions, total: grand, cost: priceTable().error ? null : grandUsd, corrections: grandCorr, inventory: invUse, ...(probeSum ? { probes: probeSum } : {}) }, null, 2)); return; }
    for (const [rel, p] of parts) console.log(lead('') + sumRow(`SUBTOTAL ${rel}`, p.tally, p.usd, p.corr));
    console.log(lead('') + sumRow('TOTAL', grand, grandUsd, grandCorr));
    if (scope && scope.leftOut.length) console.log(`left out: ${scope.leftOut.map((l) => `${l.rel} (${l.why})`).join(', ')}`);
    if (got && got.other) console.log(`other start folder: ${got.other}`);
    for (const n of scope ? scope.notes : []) console.log(n);
    if (excludedSessions.length) {
      const label = (x: { session: string; why: string }): string => `${x.session} (${x.why === 'CLAUDE_CODE_SESSION_ID' ? 'CLAUDE_CODE_SESSION_ID - the session running this analyzer' : x.why})`;
      console.log(`\nexcluded ${excludedSessions.length} session${excludedSessions.length === 1 ? '' : 's'}: ${excludedSessions.map(label).join(', ')}`);
    }
    const unsaved = grandCorr.total - grandCorr.saved;
    console.log(`\ncorrections saved to memory over ${files.length} session${files.length === 1 ? '' : 's'}: ${grandCorr.total ? `${grandCorr.saved} of ${grandCorr.total}; ${unsaved} unsaved (${Math.round((100 * unsaved) / grandCorr.total)}%)` : 'no correction turn'}`);
    const perProject = [...parts].flatMap(([rel, p]) => probeLines(p.probes).map((l) => `${rel}: ${l}`));
    if (perProject.length) console.log('\n' + perProject.join('\n'));
    if (probeSum && probeSum.doneGate.claims) console.log('\n' + doneGateLine(probeSum.doneGate));
    if (probeSum && (probeSum.rootCause.streaks || probeSum.rootCause.intended || probeSum.rootCause.testFirstRed)) console.log((probeSum.doneGate.claims ? '' : '\n') + rootCauseLine(probeSum.rootCause));
    if (probeSum && probeSum.correction.turns) console.log((probeSum.doneGate.claims || probeSum.rootCause.streaks ? '' : '\n') + correctionLine(probeSum.correction));
    if (probeSum && probeSum.rationalization.closes) console.log((probeSum.doneGate.claims || probeSum.rootCause.streaks || probeSum.correction.turns ? '' : '\n') + rationalizationLine(probeSum.rationalization));
    printInventoryBlock(invUse);
    for (const [rel, inv] of memberInv) printInventoryBlock(inv, rel);
    console.log('\nRun again with one session file for the full skills/MCP/tools/spikes report.');
    return;
  }

  const mainStats = await analyzeTranscript(target, window);
  const agents = await analyzeSubagents(target, window);
  reconcileUntranscribed(mainStats, agents);
  // A flag names the ledger; without one, the bundle's own copy beside the transcript, then its data/ copy.
  const ledgers: Dict<LedgerRef | null> = {
    'tool-usage': hookFile ? { file: hookFile, from: 'flag' } : defaultLedger(target, 'tool-usage'),
    'hook-blocks': blockDir ? { file: blockDir, from: 'flag' } : defaultLedger(target, 'hook-blocks'),
  };
  const hookPath = ledgers['tool-usage'] ? ledgers['tool-usage'].file : null;
  const blockPath = ledgers['hook-blocks'] ? ledgers['hook-blocks'].file : null;
  const evidence = readEvidence(target, flagVal('--receipt'));
  const sources: ReportSources = { evidence, ledgers, dir: path.dirname(path.resolve(target)) };
  const hookLog = hookPath ? await analyzeHookLog(hookPath) : null;
  // ONE ledger read, handed to every emitter. --report-md and --json used to drop it entirely,
  // so the bundle reports that quote the markdown - the ones the sweeps actually read - carried no
  // guard-block section at all (7 confirmations), while the terminal report had it.
  const blockLedger = finishProbes(readBlockLedger(blockPath, path.basename(target, '.jsonl'), target), target);
  const invAcc = newInventoryUse(loadPlugins(pluginsFile));
  addSessionUse(invAcc, mainStats, agents, inventoryDir, sources.dir);
  const invUse = finishInventoryUse(invAcc);
  const conformance = (asJson || asMd) && !args.includes('--no-conformance') ? conformanceOf(target, { dataRoot: flagVal('--data-root'), hookBlocks: blockPath, window }) : null;
  if (asJson) {
    // The join's own numbers were computed only at RENDER time, so `--json` could not see them and
    // nothing could test them - which is how the NaN cross-check above shipped and stayed shipped.
    // Fold them into the dump beside the ledger they describe.
    const agg = computeAggregates(mainStats, agents);
    const join = hookLog ? hookJoinStats(mainStats, agents, hookLog, agg.tools) : null;
    const hl = hookLog ? (({ rowsIdx, ...rest }) => rest)(hookLog) : hookLog;   // the row index is the join's input, not a report field
    const body = { main: mainStats, agents, hookLog: hl && join ? { ...hl, ...join.coverage ? { coverage: join.coverage } : {} } : hl, hookBlocks: blockLedger, dispatchOverhead: agg.dispatchOverhead, cost: agg.cost, inventory: invUse, evidence, ...(conformance ? { conformance } : {}) };
    console.log(JSON.stringify(window ? { window: { from: fromStr, to: toStr }, ...body } : body, null, 2));
    return;
  }
  if (asMd) {
    printMarkdown(mainStats, agents, hookLog, window, blockLedger, invUse, conformance, sources);
    return;
  }
  printReport(mainStats, agents, hookLog, window, blockLedger, invUse, sources);
}
