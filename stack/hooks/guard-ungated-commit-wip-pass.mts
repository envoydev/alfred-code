// guard-ungated-commit-wip-pass.mts - the facts of the commit gate's wip pass, gathered from the command, the repo, the stamp and the transcript; guard-ungated-commit-wip.mts
// judges them. What the hook is for: see guard-ungated-commit-command.mts.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import type { UngatedCommitContext } from './guard-ungated-commit-context.mts';
import { readGitText } from './guard-ungated-commit-git.mts';
import { blockLedger } from './guard-ungated-commit-places.mts';
import { prelude } from './guard-ungated-commit-receipts.mts';

const require = createRequire(import.meta.url);

// The wip pass (stack-auto-run plan, task 4): while the user is away under auto-run, a commit of a failed step's work onto a wip
// branch this session's `plan-status.js fail --wip-branch` recorded passes with no receipt. The staged scan above already ran.
// Every fact is read from the command, the repo, the stamp and the transcript as they are; one that cannot be read - git, a
// record file, the transcript, a sibling module - is no pass and the gate goes on as before. The MCP commit tool never passes.
export function wipPassBranch(ctx: UngatedCommitContext): string | null {
  const { commitCall: call, layout, gitTop } = ctx;
  const sid = String(ctx.payload.session_id || '');
  const transcript = ctx.payload.transcript_path;
  if (!call || ctx.isMcpCall || !layout || !gitTop || !sid || typeof transcript !== 'string' || ctx.gitRead.unreadAt >= 0) return null;
  if (ctx.payload.tool_name !== 'Bash' && ctx.payload.tool_name !== 'PowerShell') return null;
  if (!fs.statSync(transcript).isFile()) return null;
  const wip = require('./guard-ungated-commit-wip.mts') as typeof import('./guard-ungated-commit-wip.mts');
  const p = prelude();
  const branch = readGitText(ctx, ['symbolic-ref', '-q', '--short', 'HEAD'], { cwd: gitTop }).trim();
  // The engine roots its record where the Bash tool's cwd finds the install (the main checkout, for a session in a linked worktree,
  // where the Bash env carries no CLAUDE_PROJECT_DIR) and this hook's own project dir may be the worktree: read both files.
  const rootsOfRecord = [...new Set([ctx.projectDir || ctx.root, layout.projectRootOf(String(ctx.payload.cwd || ctx.root)).project])];
  const recorded = rootsOfRecord.flatMap((at) => {
    let text = '';
    try { text = fs.readFileSync(layout.wipBranchesFile(at, sid), 'utf8'); } catch { return []; }
    return text.split('\n').flatMap((line) => {
      try { const row = JSON.parse(line); return row && [row.branch, row.plan, row.task, row.at].every((v) => typeof v === 'string' && v) ? [row.branch as string] : []; } catch { return []; }
    });
  });
  const words = ctx.sw.commandWords(ctx.command, ctx.parsed).map((w) => (w.via === null ? w.name : `${w.via}:${w.name}`));
  const rawCommand = String((ctx.payload.tool_input || {}).command || '');
  const facts = {
    autoRun: p.autoRunFor(ctx.payload), away: p.userAway(ctx.payload), branch, recorded, argv: call.argv,
    othersOnlyAdd: wip.onlyAddsBesideCommit(ctx.calls, call, words, ctx.parsed?.assignEvents?.length ?? 1, { raw: rawCommand, expanded: ctx.command }),
  };
  return wip.wipPass(facts) ? branch : null;
}

// One `mode: probe` row in the block ledger: the branch, never the message.
export function wipPassRow(ctx: UngatedCommitContext, branch: string): void {
  try {
    const consts = require('./guard-ungated-commit-wip-constants.mts') as typeof import('./guard-ungated-commit-wip-constants.mts');
    const file = blockLedger(ctx);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.appendFileSync(file, JSON.stringify({
      ts: new Date().toISOString(), hook: path.basename(ctx.ENTRY_FILE), event: ctx.payload.hook_event_name || ctx.payload.tool_name || '', tool: ctx.payload.tool_name || '',
      agent: ctx.payload.agent_id || null, mode: 'probe', kind: consts.WIP_PASS_KIND, reason: consts.WIP_PASS_REASON, detail: { branch },
    }) + '\n');
  } catch { /* a lost row is a lost measurement */ }
}
