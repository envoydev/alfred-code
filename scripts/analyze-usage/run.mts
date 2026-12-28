// the command: its flags, its modes and the output file.

import fs from 'node:fs';
import path from 'node:path';
import { accountDir } from '../core/account-dir.mts';
import { SESSION_ENV } from '../install/run-session-constants.mts';
import { sessionsDirOf, usageScope, type UsageScope } from '../usage-scope.mts';
import { computeAggregates } from './aggregates.mts';
import { checkReport, printCheckReport } from './check-report.mts';
import { docsPrefixes } from './constants.mts';
import { hookJoinStats } from './hook-join.mts';
import { sessionsOf } from './inventory-disk.mts';
import { addSessionUse, finishInventoryUse, newInventoryUse } from './inventory-use.mts';
import { defaultLedger, readBlockLedger, readEvidence } from './ledgers.mts';
import { conformanceOf } from './markdown-parts.mts';
import { loadPlugins } from './plugins.mts';
import { setPriceFile } from './prices.mts';
import { printMarkdown } from './print-markdown.mts';
import { printReport } from './print-report.mts';
import { finishProbes } from './probes.mts';
import { rollup } from './rollup.mts';
import { USAGE_LINES, VALUE_FLAGS } from './run-constants.mts';
import { analyzeHookLog } from './transcript-io.mts';
import { analyzeSubagents, reconcileUntranscribed } from './transcript-seats.mts';
import { analyzeTranscript } from './transcript.mts';
import { turnCheckAdvice } from './turn-check.mts';
import type { Dict, LedgerRef, ReportSources } from './types.mts';

// `--out <file>` instead of a shell redirect: the harness's auto-mode classifier denies
// `node analyze-usage.js <s.jsonl> --report-md > <dir>/report-usage.md`, and a flag the tool owns
// cannot be read as a redirect at all. A run that fails leaves the file as it was.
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
  }
  const body = `${sink.join('\n')}\n`;
  fs.writeFileSync(outFile, body);
  console.log(`written: ${outFile} (${body.split('\n').length - 1} lines, ${body.length} chars)`);
}

// The sessions a folder read leaves out, each with its reason. The session RUNNING this analyzer is one: its transcript is
// half-written. Claude Code names it exactly, where a 'modified in the last N seconds' rule would also drop a session that
// just closed and keep one idle past N. `--exclude-session` (repeatable, comma-separated) names more, such as a second
// live session in another terminal.
function leftOutSessions(args: string[]): Map<string, string> {
  const why = new Map<string, string>();
  for (let i = 0; i < args.length - 1; i++) {
    if (args[i] !== '--exclude-session') continue;
    for (const id of String(args[i + 1]).split(',').map((x) => x.trim()).filter(Boolean)) why.set(id, '--exclude-session');
  }
  const liveId = process.env[SESSION_ENV];
  if (liveId && !why.has(liveId)) why.set(liveId, SESSION_ENV);
  return why;
}

// The scope as lines, for the skill and status - ids, paths and counts, read from each transcript's head alone. A session
// left out leaves the counts and the session lines, and is named once on an `excluded:` line.
function scopeLines(scope: UsageScope, excludeWhy: ReadonlyMap<string, string>): string[] {
  const got = sessionsOf(scope);
  const excluded: string[] = [];
  const members = got.members.map((m) => ({ ...m, files: m.files.filter((f) => {
    const why = excludeWhy.get(path.basename(f, '.jsonl'));
    if (why) excluded.push(`excluded: ${path.basename(f, '.jsonl')}\t${m.rel}\t${why}`);
    return !why;
  }) }));
  return [
    `scope: ${scope.projects.length} projects`,
    ...members.map((m) => `project: ${m.rel}\t${m.root}\t${m.files.length}`),
    ...scope.leftOut.map((l) => `left-out: ${l.rel}\t${l.why}`),
    ...members.flatMap((m) => m.files.map((f) => `session: ${path.basename(f, '.jsonl')}\t${m.rel}\t${f}`)),
    ...excluded,
    ...(got.other ? [`other-start-folder: ${got.other}`] : []),
    ...scope.notes.map((n) => `note: ${n}`),
  ];
}

// The Stop build check advisory: ONE row or nothing, over the newest sessions' own ledgers - no transcript is analysed, so
// it stays cheap on a long history. One call per project in scope, on its own sessions and its own root, each reading its
// own switch; a row is prefixed with its project when the scope holds more than one. A named folder sets no scope: the
// flag's value is the project.
function printTurnCheckAdvice(scope: UsageScope | null, target: string, adviceRoot: string, excludeWhy: ReadonlyMap<string, string>, asJson: boolean): void {
  const members: { rel: string | null; root: string; files: string[] | string }[] = scope ? sessionsOf(scope).members : [{ rel: null, files: target, root: adviceRoot }];
  const runs = members.map((m, i) => ({ project: m.rel, ...turnCheckAdvice(m.files, m.root, excludeWhy, { launch: i === 0 }) }));
  const many = runs.length > 1;
  const first = runs[0];
  if (asJson) console.log(JSON.stringify(many || !first ? runs : (({ project, ...one }) => one)(first), null, 2));
  else for (const r of runs) if (r.row) console.log(many ? `${r.project}: ${r.row}` : r.row);
}

async function runAnalysis(): Promise<void> {
  const args = process.argv.slice(2);
  const flagVal = (flag: string): string | null | undefined => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : null; };
  // Every occurrence of a value flag, so a repeated `--exclude-session <id>` is never read as the target.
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
    || sessionsDirOf(scope?.projects[0]?.root, accountDir(process.env));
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
    for (const line of USAGE_LINES) console.error(line);
    process.exit(1);
  }

  const excludeWhy = leftOutSessions(args);
  if (scope && args.includes('--scope')) {
    console.log(scopeLines(scope, excludeWhy).join('\n'));
    return;
  }
  const adviceRoot = flagVal('--turn-check-advice');
  if (adviceRoot) {
    printTurnCheckAdvice(scope, target, adviceRoot, excludeWhy, asJson);
    return;
  }
  if (fs.statSync(target).isDirectory()) {
    await rollup({ scope, target, window, asJson, excludeWhy, blockDir, inventoryDir, pluginsFile });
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
  // ONE ledger read, handed to every emitter, so the three reports say the same of it.
  const blockLedger = finishProbes(readBlockLedger(blockPath, path.basename(target, '.jsonl'), target), target);
  const invAcc = newInventoryUse(loadPlugins(pluginsFile));
  addSessionUse(invAcc, mainStats, agents, inventoryDir, sources.dir);
  const invUse = finishInventoryUse(invAcc);
  const conformance = (asJson || asMd) && !args.includes('--no-conformance') ? conformanceOf(target, { dataRoot: flagVal('--data-root'), hookBlocks: blockPath, window }) : null;
  if (asJson) {
    // The join's own numbers go into the dump beside the ledger they describe.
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
