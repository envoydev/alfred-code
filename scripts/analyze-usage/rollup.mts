// the rollup of a folder, or of the usage scope: one line per session, the totals, the probes and the inventories.

import fs from 'node:fs';
import path from 'node:path';
import { SESSION_ENV } from '../install/run-session-constants.mts';
import { PROBE_KEYS } from './constants.mts';
import { fmt, pad, rpad } from './format.mts';
import { findSessionFiles, sessionsOf } from './inventory-disk.mts';
import { addInventoryOnly, addSessionUse, finishInventoryUse, type InventoryUse, newInventoryUse } from './inventory-use.mts';
import { readBlockLedger } from './ledgers.mts';
import { loadPlugins } from './plugins.mts';
import { fmtUsd, priceTable } from './prices.mts';
import { printInventoryBlock } from './print-report.mts';
import { addCounts, finishProbes, newProbes, probeLines } from './probes.mts';
import { sumRow } from './report-lines.mts';
import { ctxOf, mergeTally, newTally } from './tally.mts';
import { analyzeSubagents, reconcileUntranscribed } from './transcript-seats.mts';
import { analyzeTranscript } from './transcript.mts';
import { blockDirsOf, settingIn, settingsEnvsOf } from './turn-check.mts';
import type { AgentStats, Dict, InventoryAcc, Probes, RollupOptions, Stats, Tally } from './types.mts';

interface Saved { saved: number; total: number }
interface McpCount { calls: number; errors: number }
interface SessionRecord { session: string; start: string | null; total: Tally; agents: number; cost: number | null; mcp: McpCount; corrections: Saved; project?: string }
interface Excluded { session: string; why: string }
// What one project of the scope sums up to, or the whole run.
interface Part { tally: Tally; usd: number; sessions: number; corr: Saved; acc: InventoryAcc; probes: Probes }

const idOf = (file: string): string => path.basename(file, '.jsonl');
const plural = (n: number): string => (n === 1 ? '' : 's');
const newPart = (pluginsFile: RollupOptions['pluginsFile']): Part =>
  ({ tally: newTally(), usd: 0, sessions: 0, corr: { saved: 0, total: 0 }, acc: newInventoryUse(loadPlugins(pluginsFile)), probes: newProbes() });

const HEADER = `  ${pad('session', 38)} ${pad('start', 12)} ${rpad('output', 8)} ${rpad('cache-read', 11)} ${rpad('msgs', 6)} ${rpad('ctx/msg', 8)} ${rpad('agents', 6)} ${rpad('agent-out', 9)} ${rpad('cost', 9)} ${rpad('mcp-err', 8)} ${rpad('corr-saved', 10)}`;
const sessionLine = (s: SessionRecord, seats: Tally): string =>
  `  ${pad(s.session, 38)} ${pad((s.start || '?').slice(0, 10), 12)} ${rpad(fmt(s.total.output), 8)} ${rpad(fmt(s.total.cacheRead), 11)} ${rpad(s.total.msgs, 6)} ${rpad(fmt(ctxOf(s.total)), 8)} ${rpad(s.agents, 6)} ${rpad(fmt(seats.output), 9)} ${rpad(fmtUsd(s.cost), 9)} ${rpad(s.mcp.calls ? `${s.mcp.errors}/${s.mcp.calls}` : '-', 8)} ${rpad(s.corrections.total ? `${s.corrections.saved}/${s.corrections.total}` : '-', 10)}`;
const excludedLine = (excluded: Excluded[]): string => {
  const label = (x: Excluded): string => `${x.session} (${x.why === SESSION_ENV ? `${SESSION_ENV} - the session running this analyzer` : x.why})`;
  return `\nexcluded ${excluded.length} session${plural(excluded.length)}: ${excluded.map(label).join(', ')}`;
};
const correctionsLine = (corr: Saved, sessions: number): string => {
  const unsaved = corr.total - corr.saved;
  return `\ncorrections saved to memory over ${sessions} session${plural(sessions)}: ${corr.total ? `${corr.saved} of ${corr.total}; ${unsaved} unsaved (${Math.round((100 * unsaved) / corr.total)}%)` : 'no correction turn'}`;
};

function recordOf(file: string, main: Stats, agents: AgentStats[]): SessionRecord {
  const all = [main, ...agents.map((a) => a.stats)];
  // MCP calls the server answered with an error, main and seats - the per-session number a server health check is judged
  // on across a corpus.
  const mcp = { calls: 0, errors: 0 };
  for (const x of all) for (const m of Object.values(x.mcp || {})) { mcp.calls += m.calls; mcp.errors += m.errors; }
  const { correctionsSaved, correctionsUnsaved } = main.efficiency;
  return {
    session: idOf(file), start: main.firstTs, total: main.total, agents: agents.length,
    // one cost per session - its own messages plus its seats, a fork prefix left to its parent
    cost: main.cost.error ? null : all.reduce((n, x) => n + ((x.cost && x.cost.usd) || 0), 0),
    mcp, corrections: { saved: correctionsSaved, total: correctionsSaved + correctionsUnsaved.length },
  };
}
function addSession(part: Part, record: SessionRecord, seats: Tally): void {
  mergeTally(part.tally, record.total); mergeTally(part.tally, seats);
  part.usd += record.cost ?? 0;
  part.sessions += 1;
  part.corr.saved += record.corrections.saved; part.corr.total += record.corrections.total;
}

// The folder is read RECURSIVELY, newest session first: a collected corpus nests one folder per project and one per
// session, and the flat history folder is the depth-0 case of the same walk. Sessions are read one at a time and never
// held as a list: the corpus answer must not cost the corpus. With more than one project in the scope each session is its
// project's: a project column, a SUBTOTAL and an inventory block each; one project prints every line as a folder does.
export async function rollup(options: RollupOptions): Promise<void> {
  const { scope, target, window, asJson, excludeWhy, blockDir, inventoryDir, pluginsFile } = options;
  const got = scope ? sessionsOf(scope) : null;
  const projects = got?.members ?? [];
  const many = projects.length > 1;
  const startRel = projects[0]?.rel;
  const ownerOf = new Map(projects.flatMap((m) => m.files.map((f): [string, string] => [f, m.rel])));
  const width = many ? Math.max(7, ...projects.map((m) => m.rel.length)) : 0;
  const lead = (cell: string | undefined): string => (many ? `${pad(cell, width)} ` : '');
  const parts = new Map(many ? projects.map((m): [string, Part] => [m.rel, newPart(pluginsFile)]) : []);
  const partOf = (f: string): Part | undefined => { const owner = ownerOf.get(f); return owner === undefined ? undefined : parts.get(owner); };
  // The start project's sessions read the flag's ledger folder. Another project's read the first of its own two that holds
  // the session's file - the second under the docs root its own settings name - else none: no measurement, never a zero
  // read off the start project's folder.
  const ledgerDirOf = (f: string): string | null | undefined => {
    if (!blockDir || !partOf(f) || ownerOf.get(f) === startRel) return blockDir;
    const root = projects.find((m) => m.rel === ownerOf.get(f))?.root ?? '';
    return blockDirsOf(root, settingIn(settingsEnvsOf(root), 'DOCS_PATH')).find((d) => fs.existsSync(path.join(d, path.basename(f)))) || null;
  };

  const excluded: Excluded[] = [];
  const files = (got ? projects.flatMap((m) => m.files) : findSessionFiles(target))
    .filter((f) => {
      const why = excludeWhy.get(idOf(f));
      if (why) excluded.push({ session: idOf(f), why });
      return !why;
    })
    .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);

  const grand = newPart(pluginsFile);
  const sessions: SessionRecord[] = [];
  if (!asJson) console.log(lead('project') + HEADER);
  for (const f of files) {
    const part = partOf(f);
    const ledgerDir = ledgerDirOf(f);
    if (ledgerDir) {
      const ledger = finishProbes(readBlockLedger(ledgerDir, idOf(f), f), f);
      for (const { probes } of part ? [grand, part] : [grand])
        for (const k of PROBE_KEYS) { const found = ledger[k]; if (found) addCounts(probes[k], found); }
    }
    const main = await analyzeTranscript(f, window);
    const agents = await analyzeSubagents(f, window);
    reconcileUntranscribed(main, agents);
    // Each session's installed set is resolved from its OWN cwd, because a corpus spans projects that installed different
    // things and one project's inventory would report the rest's names as unused.
    addSessionUse((part ?? grand).acc, main, agents, !part || ownerOf.get(f) === startRel ? inventoryDir : null, path.dirname(f));
    const seats = newTally();
    for (const a of agents) mergeTally(seats, a.stats.total);
    const record = recordOf(f, main, agents);
    for (const sum of part ? [grand, part] : [grand]) addSession(sum, record, seats);
    if (asJson) sessions.push(part ? { ...record, project: ownerOf.get(f) ?? '' } : record);
    else console.log(lead(ownerOf.get(f)) + sessionLine(record, seats));
  }

  const inventory = grand.acc.sessions ? finishInventoryUse(grand.acc) : null;
  // A project no session ran in is read from its own install, so its block still names what it holds.
  for (const m of projects) {
    const part = parts.get(m.rel);
    if (part && !part.acc.sessions) addInventoryOnly(part.acc, m.rel === startRel && inventoryDir ? inventoryDir : path.join(m.root, '.claude'));
  }
  const finished = [...parts].map(([rel, part]): [string, Part, InventoryUse] => [rel, part, finishInventoryUse(part.acc)]);

  if (asJson) {
    const priced = !priceTable().error;
    const scopeFacts: Dict<unknown> = scope && (many || scope.leftOut.length || got?.other || scope.notes.length)
      ? { leftOut: scope.leftOut, otherStartFolder: got?.other, notes: scope.notes } : {};
    const perProject = many ? { projects: finished.map(([rel, part, inv]) => ({ rel, sessions: part.sessions, total: part.tally, cost: priced ? part.usd : null, inventory: inv })) } : {};
    console.log(JSON.stringify({ sessions, ...scopeFacts, ...perProject, excludedSessions: excluded, total: grand.tally, cost: priced ? grand.usd : null, corrections: grand.corr, inventory, ...(blockDir ? { probes: grand.probes } : {}) }, null, 2));
    return;
  }
  for (const [rel, part] of parts) console.log(lead('') + sumRow(`SUBTOTAL ${rel}`, part.tally, part.usd, part.corr));
  console.log(lead('') + sumRow('TOTAL', grand.tally, grand.usd, grand.corr));
  if (scope && scope.leftOut.length) console.log(`left out: ${scope.leftOut.map((l) => `${l.rel} (${l.why})`).join(', ')}`);
  if (got && got.other) console.log(`other start folder: ${got.other}`);
  for (const n of scope ? scope.notes : []) console.log(n);
  if (excluded.length) console.log(excludedLine(excluded));
  console.log(correctionsLine(grand.corr, files.length));
  for (const lines of [finished.flatMap(([rel, part]) => probeLines(part.probes).map((l) => `${rel}: ${l}`)), probeLines(grand.probes)])
    if (lines.length) console.log('\n' + lines.join('\n'));
  printInventoryBlock(inventory);
  for (const [rel, , inv] of finished) printInventoryBlock(inv, rel);
  console.log('\nRun again with one session file for the full skills/MCP/tools/spikes report.');
}
