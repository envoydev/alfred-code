// installer-managed - update overwrites local edits; put project policy in a separate hook file.
// The data-class guard. The judges are pure functions with no effects. A Read of a data dump or a business document asks
// the user; an outside query that carries project code asks too and names the exact tokens to remove. Where nobody can
// answer, both are refused. `main` holds the effects: stdin, the file system, git and the ledger.

import fs, { existsSync, realpathSync } from 'fs';
import { createRequire } from 'node:module';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'node:url';
import { askText, deadlineMs, denyText, egressFindings, elapsedMs, insideRel, isAbsoluteToken, isTracked, judgedTexts, nameCandidates, namesArgv, namesFound, pathCandidates, pathsArgv, pathsFound, presentArgv, readHead, realOf, relativeTo, relativizeTokens, rewriteBrief, runGit, tokensOf } from './guard-data-class-brief.mts';
import { DATA_EXTS, DEFAULT_DATA_ROOT, DOC_EXTS, DUMP_MIN_BYTES, HOOK_BLOCKS_DIR, HOOK_NAME, LIST_FILE, LIST_NAME, PART, SERVERS_ENV, SESSION_STORES, TEXT_DATA_EXTS, documentVerdict, dumpVerdict, parseSensitivePaths, pathState, piiCounts, sessionStore } from './guard-data-class-pii.mts';
import type { Ctx, JudgeCtx, Outcome, Prelude, RepoFound, SensitiveLists, SessionStores } from './guard-data-class-types.mts';
export { DUMP_MIN_BYTES, PII_MIN, HEAD_BYTES, EGRESS_DEADLINE_MS, DATA_EXTS, TEXT_DATA_EXTS, DOC_EXTS, PUBLIC_NAMES, DOC_SERVERS, cardDigits, sessionStore, piiCounts, parseSensitivePaths, globMatch, pathState, dumpVerdict, documentVerdict } from './guard-data-class-pii.mts';
export { serverOf, judgedTexts, tokensOf, pathCandidates, relativizeTokens, trackedArgv, pathsArgv, namesArgv, pathsFound, namesFound, codeLines, egressFindings, nameCandidates, readHead, rewriteBrief, askText, denyText } from './guard-data-class-brief.mts';
const ENTRY_FILE = fileURLToPath(new URL('./guard-data-class.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(ENTRY_FILE);
const require = createRequire(import.meta.url);

// The data root's folder name: layout.mts's reading, else the default where an older copy route has no layout.mts.
function dataRootName(): string {
  try {
    return (require('./layout.mts') as typeof import('./layout.mts')).dataRoot();
  } catch {
    return DEFAULT_DATA_ROOT;
  }
}

function listFileOf(root: string): string {
  return path.resolve(root, dataRootName(), LIST_NAME);
}

function sessionStores(root: string): SessionStores {
  const configDir = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), SESSION_STORES.accountDir);
  return { configDir, root, dataRoot: dataRootName() };
}

function readLists(listFile: string): SensitiveLists {
  try {
    return parseSensitivePaths(fs.readFileSync(listFile, 'utf8'));
  } catch {
    return parseSensitivePaths(null);
  }
}

function readFacts(ctx: JudgeCtx, file: string, stat: import('fs').Stats) {
  const ext = path.extname(file).toLowerCase();
  const dumpsOn = !ctx.prelude.partOff(HOOK_NAME, PART.dumps);
  const docsOn = !ctx.prelude.partOff(HOOK_NAME, PART.documents);
  const needsTracked = (dumpsOn && DATA_EXTS.includes(ext) && stat.size > DUMP_MIN_BYTES) || (docsOn && DOC_EXTS.includes(ext));
  const head = dumpsOn && TEXT_DATA_EXTS.includes(ext) ? readHead(file, stat.size) : undefined;
  return { ext, base: path.basename(file), bytes: stat.size, head, dumpsOn, docsOn, tracked: needsTracked ? isTracked(file) : true };
}

// The prelude's own mode for a critical block, so the text fits the verdict: a seat, or a user away under auto-run, gets no ask.
function nobodyAnswers(ctx: JudgeCtx): boolean {
  return ctx.prelude.guardMode(ctx.payload, process.env, 'critical') !== 'ask';
}

function readOutcome(ctx: JudgeCtx): Outcome | null {
  const input = ctx.payload.tool_input;
  if (!input || typeof input.file_path !== 'string' || !input.file_path) return null;
  const file = path.resolve(ctx.payload.cwd || ctx.root, input.file_path);
  let stat;
  try {
    stat = fs.statSync(file);
  } catch {
    return null;
  }
  if (!stat.isFile()) return null;
  const rel = relativeTo(ctx.root, file);
  const listFile = listFileOf(ctx.root);
  const state = pathState(rel, readLists(listFile));
  if (state === 'cleared') return null;
  if (state !== 'listed' && sessionStore(file, sessionStores(ctx.root))) return null;
  const facts = readFacts(ctx, file, stat);
  const dump = facts.dumpsOn ? dumpVerdict(facts) : null;
  const doc = facts.docsOn ? documentVerdict({ ext: facts.ext, tracked: facts.tracked, listed: state === 'listed' }) : null;
  const verdict = doc || dump;
  if (!verdict) return null;
  const route = doc ? 'document' : 'dump';
  const parts: string[] = [];
  if (doc) parts.push(doc.kind);
  if (dump) parts.push(doc ? `(${dump.why})` : dump.why);
  const detail = parts.join(' ');
  const shown = rel === null ? file : rel;
  const counts = { bytes: facts.bytes, ...(dump && dump.branch === 'dump-pii' ? piiCounts(facts.head) : {}) };
  const mode = nobodyAnswers(ctx) ? 'deny' : 'ask';
  const listShown = insideRel(realOf(ctx.root), listFile) || insideRel(ctx.root, listFile) || listFile;
  const text = mode === 'deny' ? denyText(route, shown, detail) : askText(route, shown, detail.split(LIST_FILE).join(listShown), rel === null ? null : listShown);
  return { mode, text, branch: verdict.branch, base: facts.base, counts };
}

function projectRoots(root: string, cwd: string, budgetMs: number): string[] {
  const roots = [root, realOf(root)];
  const top = runGit(['rev-parse', '--show-toplevel'], cwd, Math.max(budgetMs - elapsedMs(), 1));
  const topLevel = top.kind === 'done' && top.status === 0 ? top.stdout.trim() : '';
  if (topLevel) roots.push(topLevel, realOf(topLevel));
  return Array.from(new Set(roots));
}

function searchRepo(text: unknown, cwd: string, budgetMs: number, root: string): RepoFound {
  const tokens = tokensOf(text);
  const relative = tokens.some(isAbsoluteToken) ? relativizeTokens(tokens, projectRoots(root, cwd, budgetMs)) : { tokens, aliases: [] };
  const found: RepoFound = { paths: [], names: [], aliases: relative.aliases, unjudged: false };
  let dir = cwd;
  // One git read in the budget that is left, null where it says nothing. A cwd in no repository, or one that is gone, is
  // read from the project root instead.
  const ask = (argv: string[], okStatuses: (number | null | undefined)[]): string | null => {
    for (;;) {
      const left = budgetMs - elapsedMs();
      const result = left > 0 ? runGit(argv, dir, left) : { kind: 'timeout', stdout: '' };
      if (result.kind === 'done' && okStatuses.includes(result.status)) return result.stdout;
      if (result.kind !== 'norepo' && result.kind !== 'absent') found.unjudged = true;
      else if (dir !== root) {
        dir = root;
        continue;
      }
      return null;
    }
  };
  const paths = pathCandidates(relative.tokens);
  if (paths.length) found.paths = pathsFound(ask(pathsArgv(paths), [0]) ?? '', paths);
  const names = nameCandidates(tokens);
  if (!names.length) return found;
  // The fixed-string pass is 20 times as fast as the declaration search, which then takes the names the repository holds.
  const held = ask(presentArgv(names), [0, 1]);
  const present = held === null ? names : namesFound(held, names);
  if (present.length) found.names = namesFound(ask(namesArgv(present), [0, 1]) ?? '', present);
  return found;
}

function egressOutcome(ctx: JudgeCtx): Outcome | null {
  const tool = String(ctx.payload.tool_name);
  const extra = String(process.env[SERVERS_ENV] || '').split(',').map((s) => s.trim()).filter(Boolean);
  const texts = judgedTexts(tool, ctx.payload.tool_input, extra);
  if (!texts || !texts.length) return null;
  const budgetMs = deadlineMs(process.env);
  let unjudged = false;
  for (const text of texts) {
    const found = searchRepo(text, ctx.payload.cwd || ctx.root, budgetMs, ctx.root);
    unjudged = unjudged || found.unjudged;
    const f = egressFindings(text, found);
    if (!f.any) continue;
    const counts = { paths: f.paths.length, names: f.names.length, codeLines: f.codeLines };
    return { mode: 'deny', branch: 'egress', base: tool, counts, text: rewriteBrief({ tool, text, paths: f.paths, names: f.names, codeLines: f.codeLines, aliases: found.aliases }) };
  }
  return unjudged ? { mode: 'unjudged', branch: 'egress-unjudged', base: tool, counts: { elapsedMs: elapsedMs() } } : null;
}

export function judgeCall(ctx: JudgeCtx): Outcome | null {
  const tool = String(ctx.payload.tool_name || '');
  if (tool === 'Read') return readOutcome(ctx);
  if (!ctx.prelude.partOff(HOOK_NAME, PART.egress)) return egressOutcome(ctx);
  return null;
}

// The decision, class and run of the block just delivered; {} where the prelude holds no verdict.
function verdictFieldsOf(prelude: Prelude): object {
  try { return prelude.verdictFields(); } catch { return {}; }
}

// `detail.mode` is the judge's reading; `decision`, from the prelude, is what the call got: an outside query is 'deny' there and 'ask' here
// where a person can answer.
function writeLedger(ctx: Ctx, outcome: Outcome) {
  const { payload } = ctx;
  try {
    let dir;
    try {
      dir = (require('./layout.mts') as typeof import('./layout.mts')).statsPath(ctx.root, [HOOK_BLOCKS_DIR]);
    } catch {
      dir = path.resolve(ctx.root, DEFAULT_DATA_ROOT, SESSION_STORES.statsDir, HOOK_BLOCKS_DIR);
    }
    fs.mkdirSync(dir, { recursive: true });
    const row = {
      ts: new Date().toISOString(),
      hook: path.basename(ENTRY_FILE),
      event: payload.hook_event_name || payload.tool_name || '',
      tool: payload.tool_name || '',
      agent: payload.agent_id || null,
      tool_use_id: payload.tool_use_id || null,
      reason: `data-class ${outcome.branch}`,
      detail: { branch: outcome.branch, mode: outcome.mode, base: outcome.base, counts: outcome.counts },
      ...verdictFieldsOf(ctx.prelude),
    };
    fs.appendFileSync(path.join(dir, `${String(payload.session_id || 'nosession').replace(/[^\w.-]/g, '_')}.jsonl`), JSON.stringify(row) + '\n');
  } catch {
    /* a lost row is a lost measurement, never a changed verdict */
  }
}

// The row follows the verdict, so it carries the decision, the class and the run; a mode with no block writes its row alone.
function deliver(ctx: Ctx, outcome: Outcome) {
  if (outcome.mode === 'ask') {
    // The helper's own prompt (its label, its recommendation, the model's context on a decline) around this guard's sentence.
    const verdict = ctx.prelude.blockVerdict(ctx.payload, outcome.text, { guard: HOOK_NAME, cls: 'critical' });
    writeLedger(ctx, outcome);
    process.stdout.write(JSON.stringify({ hookSpecificOutput: verdict.hookSpecificOutput }));
  } else if (outcome.mode === 'deny') {
    const verdict = ctx.prelude.askOrBlock(ctx.payload, outcome.text, { guard: HOOK_NAME, cls: 'critical' });
    writeLedger(ctx, outcome);
    process.exit(ctx.prelude.blockExitCode(ctx.payload, verdict));
  } else {
    writeLedger(ctx, outcome);
  }
}

// STACK HOOK GATES - they live in hook-prelude.mts, whose header lists them, never inlined in every hook. Fail-open: no
// prelude leaves this hook silent.
function main() {
  let prelude: Prelude;
  try {
    prelude = require('./hook-prelude.mts') as typeof import('./hook-prelude.mts');
  } catch {
    return;
  }
  if (prelude.standDown('guard-data-class')) return;
  let payload;
  try {
    payload = JSON.parse(fs.readFileSync(0, 'utf8'));
  } catch {
    return;
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return;
  if (prelude.cursorStandDown(payload, ENTRY_FILE)) return;
  const root = process.env.CLAUDE_PROJECT_DIR || payload.cwd || process.cwd();
  const ctx = { prelude, payload, root };
  let outcome;
  try {
    outcome = judgeCall(ctx);
  } catch {
    return;
  }
  if (outcome) deliver(ctx, outcome);
}

// main starts after the thin entry has set module.exports. runGuard (shell-guards-command.mts, which file-guards-command.mts uses for the Read
// route) imports this module afresh per call and awaits `ran`; a process that started the thin entry leaves a throw unhandled, as a process
// whose main threw did, with exit code 1.
export const ran: Promise<void> | undefined = IS_MAIN ? Promise.resolve().then(main) : undefined;
