#!/usr/bin/env node
// Corpus replay - Tier 1b of docs/regression-corpus.plan.md.
//
// The wired guards ship with ~240 hand-written fixtures. Every one of them was invented by the
// same author who wrote the hook, in the same sitting, so they encode the hook's assumptions -
// including the wrong ones. This replays the guards against REAL collected session payloads and
// answers the one question no fixture can: does each gate ever fire on real traffic, and how often.
//
// A gate that blocks 0 of tens of thousands of real payloads is DEAD (the 203-session audit's worst
// finding was exactly that shape). A gate whose rate jumps without a code reason is a false-positive
// engine, and a false positive is worse than a miss: it teaches the model a bypass it then uses on
// the turn that mattered.
//
// The corpus is private session data and is never tracked. This script reads it, and everything it
// writes carries payload HASHES, never payload text - so its output is safe in a public repo.
//
//   node scripts/corpus-replay.mts --corpus docs/session-investigation [--out report.json]
//
// Flags: --jobs N (default: cpus), --hook <substr> (limit), --stops-per-transcript N (default 10),
//        --extract-only (count, do not replay), --limit N (cap replays per route, for a smoke run).

import { spawn } from 'node:child_process';
import fs, { existsSync, realpathSync } from 'node:fs';
import type { Dirent } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { blockingStdio } from '../stack/hooks/hook-prelude.mts';
import { ROUTES, UNEXERCISED } from './corpus-replay/constants.mts';
import { extract, parseArgs, routeId, sha, walk } from './corpus-replay/extract.mts';
import type { Job, Result, RouteStats } from './corpus-replay/types.mts';

export { ROUTES, UNEXERCISED } from './corpus-replay/constants.mts';
export { extract } from './corpus-replay/extract.mts';

const HOOKS_DIR = path.join(import.meta.dirname, '..', 'stack', 'hooks');

// ---------------------------------------------------------------------------
// Replay. Each job is the shipped hook, spawned exactly as the harness spawns
// it. The isolation matters: ALFRED_CODE_DOCS_PATH goes to scratch so no state
// file or hook-block row lands in a real project, and CLAUDE_CONFIG_DIR is empty
// so a real account settings.json model id cannot move a context threshold.
// ---------------------------------------------------------------------------
function makeEnv(scratch: string, cwd: string | undefined): NodeJS.ProcessEnv {
  return {
    ...process.env,
    CLAUDE_PROJECT_DIR: cwd || scratch,
    ALFRED_CODE_DOCS_PATH: path.join(scratch, 'docs'),
    // 2.8.0: the hooks' state and ledgers sit in the data root (stack/hooks/layout.mts) - kept in scratch too
    ALFRED_CODE_DATA_PATH: scratch,
    CLAUDE_CONFIG_DIR: path.join(scratch, 'config'),
    ALFRED_CODE_INSTRUMENT: '0',
    // Once-markers and latches (the SubagentStop hold, the fresh-session latch) land in scratch: in the
    // default os.tmpdir() a second replay would read the first run's markers and pass every repeat.
    ALFRED_CODE_HOOK_LOG_DIR: scratch,
  };
}

function runOne(job: Job, scratch: string): Promise<Result> {
  return new Promise((resolve) => {
    let payload = job.payload;
    let prefixPath = '';
    if (job.prefix) {
      // The transcript the hook would have read at that moment: the real bytes up to this row.
      // Three of the guards size the session's context off it, so a payload WITHOUT it can never
      // fire - the first full run reported two of them dead for exactly that reason.
      const lines = fs.readFileSync(job.prefix.file, 'utf8').split('\n');
      prefixPath = path.join(scratch, 'transcripts', sha(job.key) + '.jsonl');
      fs.writeFileSync(prefixPath, lines.slice(0, job.prefix.upto + 1).join('\n') + '\n');
      payload = payload
        ? { ...payload, transcript_path: prefixPath }
        : { hook_event_name: 'Stop', transcript_path: prefixPath, cwd: job.cwd };
    }
    const child = spawn(process.execPath, [path.join(HOOKS_DIR, job.hook)], {
      env: makeEnv(scratch, job.cwd), stdio: ['pipe', 'pipe', 'pipe'],
    });
    let out = '', err = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    child.on('error', () => resolve({ ...job, status: -1, fired: false, error: 'spawn' }));
    child.on('close', (status) => {
      if (prefixPath) { try { fs.unlinkSync(prefixPath); } catch {} }
      // A deny route fires on exit 2, or on an ask or a deny the guard prints (guards ask where a person can answer). A probe route fires when its row landed in the job's own
      // session ledger. An injection route fires when it actually emitted additionalContext - a
      // silent exit 0 is the hook deciding there was nothing to say.
      const probed = () => {
        try {
          return fs.readFileSync(path.join(scratch, 'statistics', 'hook-blocks', `${payload?.session_id}.jsonl`), 'utf8').split('\n')
            .some((l) => { try { const o = JSON.parse(l); return o.mode === 'probe' && o.kind === job.probe; } catch { return false; } });
        } catch { return false; }
      };
      const fired = job.deny ? status === 2 || /"permissionDecision":"(?:ask|deny)"/.test(out) : job.probe ? probed() : /additionalContext/.test(out);
      resolve({ key: job.key, route: job.route, status, fired, error: status !== 0 && status !== 2 ? err.slice(0, 200) : '' });
    });
    child.stdin.end(JSON.stringify(payload));
  });
}

async function pool(jobs: Job[], n: number, scratch: string, onTick?: (done: number, total: number) => void): Promise<Result[]> {
  const results: Result[] = [];
  let i = 0;
  const workers = Array.from({ length: Math.max(1, n) }, async () => {
    while (i < jobs.length) {
      const job = jobs[i++] as Job;
      results.push(await runOne(job, scratch));
      if (onTick && results.length % 500 === 0) onTick(results.length, jobs.length);
    }
  });
  await Promise.all(workers);
  return results;
}

// The rows `<data root>/statistics/hook-blocks/<session>.jsonl` (`<docs-path>/hook-blocks/` before 2.8.0) accumulated in the field, collected with the
// bundles. Small - the ledger shipped recently, so most bundles predate it - but it is ground truth.
function fieldBlocks(corpus: string): Record<string, number> {
  const out: Record<string, number> = {};
  const files: string[] = [];
  (function find(dir: string): void {
    let entries: Dirent[];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) find(p);
      else if (e.name.endsWith('.jsonl') && (e.name.startsWith('hook-blocks') || path.basename(dir) === 'hook-blocks')) files.push(p);
    }
  })(corpus);
  for (const f of files) {
    let txt: string;
    try { txt = fs.readFileSync(f, 'utf8'); } catch { continue; }
    for (const line of txt.split('\n')) {
      if (!line.trim()) continue;
      let o: { hook?: string; event?: string; tool?: string };
      try { o = JSON.parse(line); } catch { continue; }
      const k = `${o.hook || '?'}::${o.event || o.tool || '?'}`;
      out[k] = (out[k] || 0) + 1;
    }
  }
  return out;
}

async function main(): Promise<void> {
  const a = parseArgs(process.argv);
  if (!a.corpus) { console.error('corpus-replay: --corpus needs a folder'); process.exit(1); }
  const corpus = path.resolve(a.corpus);
  if (!fs.existsSync(corpus)) { console.error(`corpus not found: ${corpus}`); process.exit(1); }

  const files = walk(corpus);
  process.stderr.write(`extracting from ${files.length} transcripts...\n`);
  const { jobs: all, counts } = extract(files, a);
  const hook = a.hook;
  let jobs = hook ? all.filter((j) => j.route.includes(hook)) : all;

  if (a.limit) {
    const perRoute = new Map<string, number>();
    jobs = jobs.filter((j) => {
      const n = (perRoute.get(j.route) || 0) + 1;
      perRoute.set(j.route, n);
      return n <= a.limit;
    });
  }

  process.stderr.write(`rows ${counts.rows} | tool_use ${counts.toolUse} | stop points ${counts.stops} | prompts ${counts.prompts} | subagent stops ${counts.subagentStops}\n`);
  process.stderr.write(`unique replay jobs: ${jobs.length}\n`);
  if (a.extractOnly) {
    const byRoute: Record<string, number> = {};
    for (const j of jobs) byRoute[j.route] = (byRoute[j.route] || 0) + 1;
    for (const [r, n] of Object.entries(byRoute).sort((x, y) => y[1] - x[1])) console.log(String(n).padStart(7), r);
    return;
  }

  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'corpus-replay-'));
  fs.mkdirSync(path.join(scratch, 'transcripts'), { recursive: true });
  fs.mkdirSync(path.join(scratch, 'config'), { recursive: true });

  const t0 = Date.now();
  const results = await pool(jobs, a.jobs, scratch, (done, total) =>
    process.stderr.write(`  ${done}/${total} (${Math.round((Date.now() - t0) / 1000)}s)\n`));
  const elapsed = Math.round((Date.now() - t0) / 1000);

  const ALWAYS = new Set(ROUTES.filter((r) => r.always).map((r) => routeId(r)));
  const byRoute = new Map<string, RouteStats>();
  for (const r of results) {
    const s = byRoute.get(r.route) || { route: r.route, always: ALWAYS.has(r.route), replayed: 0, fired: 0, errors: 0, firedKeys: [] };
    s.replayed++;
    if (r.fired) { s.fired++; if (s.firedKeys.length < 25) s.firedKeys.push(r.key.split('|')[1] as string); }
    if (r.error) s.errors++;
    byRoute.set(r.route, s);
  }
  const rows = [...byRoute.values()].sort((x, y) => x.route.localeCompare(y.route));

  console.log('');
  console.log('| route | replayed | fired | rate | errors | verdict |');
  console.log('|---|---:|---:|---:|---:|---|');
  for (const s of rows) {
    const rate = s.replayed ? (s.fired / s.replayed) * 100 : 0;
    const verdict = s.always ? 'by design (always injects)'
      : s.fired === 0 && UNEXERCISED[s.route] ? 'unexercised (declared)'
      : s.fired === 0 ? '**DEAD**'
      : rate > 5 ? '**REVIEW** - high rate for real traffic'
      : 'live';
    console.log(`| ${s.route} | ${s.replayed} | ${s.fired} | ${rate.toFixed(2)}% | ${s.errors} | ${verdict} |`);
  }
  const dead = rows.filter((s) => s.fired === 0 && !s.always && !UNEXERCISED[s.route]);

  // Cross-check against what the guards actually recorded in the FIELD. The replay is a model of
  // how the hooks run; the ledger is what happened. A route the replay calls dead that the field
  // shows firing means the harness has drifted, not that the gate is dead.
  const field = fieldBlocks(corpus);
  if (Object.keys(field).length) {
    console.log('');
    console.log('Field ledger (hook-blocks rows collected with the bundles):');
    for (const [h, n] of Object.entries(field).sort((a, b) => b[1] - a[1])) console.log(`  ${String(n).padStart(4)}  ${h}`);
  }
  console.log('');
  console.log(`${rows.length} routes, ${results.length} replays in ${elapsed}s. ${dead.length} dead.`);

  if (a.out) {
    // Hashes only - this file is safe to track. A moved verdict names a hash; look it up locally.
    fs.writeFileSync(a.out, JSON.stringify({
      generated: new Date().toISOString().slice(0, 10),
      corpusTranscripts: counts.files, replays: results.length,
      routes: rows.map((s) => ({ route: s.route, replayed: s.replayed, fired: s.fired, errors: s.errors, sampleFiredHashes: s.firedKeys })),
      fieldLedger: field,
    }, null, 2) + '\n');
    process.stderr.write(`wrote ${a.out}\n`);
  }
  try { fs.rmSync(scratch, { recursive: true, force: true }); } catch {}
  process.exitCode = dead.length ? 1 : 0;
}

// The test pins ROUTES against the installer's wiring; running as a script still calls main().
if (process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === import.meta.filename) {
  blockingStdio();
  // A rejection reaches Node's unhandled-rejection handler, which prints it and exits 1.
  void main();
}
