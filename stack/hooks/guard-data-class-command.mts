// installer-managed - update overwrites local edits; put project policy in a separate hook file.
// The data-class guard. A Read of a data dump or a business document asks the user; an outside query that carries project
// code asks too and names the exact tokens to remove. Where nobody can answer, both are refused. The judges are pure
// (guard-data-class-pii.mts, guard-data-class-brief.mts); git, the files and the ledger are guard-data-class-effects.mts.

import fs, { existsSync, realpathSync } from 'fs';
import { createRequire } from 'node:module';
import path from 'path';
import { fileURLToPath } from 'node:url';
import { askText, deadlineMs, denyText, egressFindings, insideRel, isAbsoluteToken, judgedTexts, nameCandidates, namesArgv, namesFound, pathCandidates, pathsArgv, pathsFound, presentArgv, relativizeTokens, rewriteBrief, tokensOf } from './guard-data-class-brief.mts';
import { DATA_EXTS, DOC_EXTS, DUMP_MIN_BYTES, HOOK_NAME, LIST_FILE, PART, SERVERS_ENV, TEXT_DATA_EXTS } from './guard-data-class-constants.mts';
import { elapsedMs, isTracked, listFileOf, readHead, readLists, realOf, relativeTo, runGit, sessionStores, writeLedger } from './guard-data-class-effects.mts';
import { documentVerdict, dumpVerdict, pathState, piiCounts, sessionStore } from './guard-data-class-pii.mts';
import type { Ctx, GitResult, JudgeCtx, Outcome, Prelude, RepoFound } from './guard-data-class-types.mts';
// The guard's face: the replay script and the tests read its judges through this file.
export { HEAD_BYTES, PUBLIC_NAMES, TEXT_DATA_EXTS } from './guard-data-class-constants.mts';
export { readHead } from './guard-data-class-effects.mts';
export { sessionStore, piiCounts, parseSensitivePaths, globMatch, pathState, dumpVerdict, documentVerdict } from './guard-data-class-pii.mts';
export { serverOf, judgedTexts, tokensOf, pathCandidates, relativizeTokens, trackedArgv, pathsArgv, namesArgv, pathsFound, namesFound, codeLines, egressFindings, nameCandidates, rewriteBrief, askText, denyText } from './guard-data-class-brief.mts';
const ENTRY_FILE = fileURLToPath(new URL('./guard-data-class.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(ENTRY_FILE);
const require = createRequire(import.meta.url);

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

// A file outside the project has no relative path for a glob line: an absolute folder line (`!/abs/folder/`) clears what really lies in
// that folder. Real paths on both sides, so a link inside the folder clears nothing past it. A glob or a drive root is no folder line.
function clearedOutside(file: string, cleared: string[]): boolean {
  const real = realOf(file);
  return cleared.some((line) => {
    if (!/[\\/]$/.test(line) || /[*?[]/.test(line) || !path.isAbsolute(line)) return false;
    const folder = realOf(line);
    return folder !== path.parse(folder).root && insideRel(folder, real) !== null;
  });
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
  const lists = readLists(listFile);
  const state = pathState(rel, lists);
  if (state === 'cleared' || (rel === null && clearedOutside(file, lists.cleared))) return null;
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

export function searchRepo(text: unknown, cwd: string, budgetMs: number, root: string): RepoFound {
  const tokens = tokensOf(text);
  const relative = tokens.some(isAbsoluteToken) ? relativizeTokens(tokens, projectRoots(root, cwd, budgetMs)) : { tokens, aliases: [] };
  const found: RepoFound = { paths: [], names: [], aliases: relative.aliases, unjudged: false };
  let dir = cwd;
  // One git read in the budget that is left, null where it says nothing. A cwd in no repository, or one that is gone, is
  // read from the project root instead.
  const ask = (argv: string[], okStatuses: (number | null | undefined)[]): string | null => {
    for (;;) {
      const left = budgetMs - elapsedMs();
      const result: GitResult = left > 0 ? runGit(argv, dir, left) : { kind: 'timeout', stdout: '' };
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
    return { mode: 'deny', branch: 'egress', base: tool, counts, tokens: [...f.names, ...f.paths], text: rewriteBrief({ tool, text, paths: f.paths, names: f.names, codeLines: f.codeLines, aliases: found.aliases }) };
  }
  return unjudged ? { mode: 'unjudged', branch: 'egress-unjudged', base: tool, counts: { elapsedMs: elapsedMs() } } : null;
}

export function judgeCall(ctx: JudgeCtx): Outcome | null {
  const tool = String(ctx.payload.tool_name || '');
  if (tool === 'Read') return readOutcome(ctx);
  if (!ctx.prelude.partOff(HOOK_NAME, PART.egress)) return egressOutcome(ctx);
  return null;
}

// The judge of a harmless act while the user is away: a query answered with the words to take out. A module that is not there, or
// a throw on the way in, leaves the block as it was.
function clearedAway(ctx: Ctx, tokens: string[]): boolean {
  let settle: typeof import('./away-acts.mts').settleAway;
  let call: Parameters<typeof settle>[0];
  try {
    settle = (require('./away-acts.mts') as typeof import('./away-acts.mts')).settleAway;
    const judge = require('./away-acts-files.mts') as typeof import('./away-acts-files.mts');
    call = { payload: ctx.payload, guard: HOOK_NAME, kind: 'query', act: ctx.prelude.actOf(ctx.payload), judge: () => judge.queryWay(tokens) };
  }
  catch { return false; }
  return settle(call);
}

// The row follows the verdict, so it carries the decision, the class and the run; a mode with no block writes its row alone.
function deliver(ctx: Ctx, outcome: Outcome) {
  if (outcome.mode !== 'unjudged' && outcome.tokens && clearedAway(ctx, outcome.tokens)) return;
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

// main starts after the thin entry has set module.exports. runGuard (shell-guards-runner.mts, which file-guards-command.mts uses for the Read
// route) imports this module afresh per call and awaits `ran`; a process that started the thin entry leaves a throw unhandled, as a process
// whose main threw did, with exit code 1.
export const ran: Promise<void> | undefined = IS_MAIN ? Promise.resolve().then(main) : undefined;
