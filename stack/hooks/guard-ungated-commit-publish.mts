// guard-ungated-commit-publish.mts - the refusals of the publish half: an unread forge call, a pull request or a release the user's words refuse, a
// push with no receipt or a later no against it, and a merge of a tree the receipt never saw. A part of guard-ungated-commit-command.mts.
import fs from 'node:fs';
import { blockCall, refuseTimedOut } from './guard-ungated-commit-block.mts';
import { PREPARED_PR, PREPARE_HINT } from './guard-ungated-commit-consent-constants.mts';
import type { PublishVerb, ReceiptRead, UngatedCommitContext } from './guard-ungated-commit-context.mts';
import { callActs } from './guard-ungated-commit-git-words.mts';
import { prelude } from './guard-ungated-commit-receipts.mts';
import { receiptRead } from './guard-ungated-commit-places.mts';
import { runsFirst } from './guard-ungated-commit-shape.mts';
import { prRefusedLast, pushRefused } from './guard-ungated-commit-newest-word.mts';
import { transcriptScan } from './guard-ungated-commit-scan.mts';
import type { AskMatch, PublishMatch } from './guard-ungated-commit-types.mts';

// The ask for a forge call the lexicon cannot read: the user decides whether it publishes. Where nobody can answer an ask
// (hook-prelude.mts canAsk: dontAsk, bypassPermissions, print mode, an unattended run, Cursor, no prelude) it is a deny naming the act.
function forgeAsk(ctx: UngatedCommitContext, r: AskMatch): void {
  let nobody = true;
  try { nobody = !prelude().canAsk(ctx.payload); } catch { nobody = true; }
  const what = String(r.act || '').slice(0, 200);
  const fix = `If it merges, pushes or releases, run habits-commit-checkpoint's publish half first; if it\n` +
    `does not, add its verb to <data root>/forge-lexicon.json.`;
  if (nobody) {
    blockCall(ctx.payload, 'critical', `Blocked: ${what} - a forge call the stack cannot classify (${r.why}), and no prompt can show here to\n` +
      `confirm it publishes nothing. ${fix}`);
  }
  // The prompt is the helper's own (its label, its recommendation, the fix for the model on a decline); the sentence is ours.
  blockCall(ctx.payload, 'critical', `Blocked: ${what} - a forge call the stack cannot classify (${r.why}); approve only if it merges, pushes and ` +
    `releases nothing, since a publish needs the checkpoint's receipt.\n${fix}`);
}

// The end of a call that holds no act left to judge: a forge call nobody could read is asked about, everything else passes.
export function leave(ctx: UngatedCommitContext): never {
  if (ctx.askMatch) forgeAsk(ctx, ctx.askMatch);
  process.exit(0);
}

// Opening a pull request where the user's message refused one: judged by the act alone, with or without a push in it.
export function refuseUnwantedPr(ctx: UngatedCommitContext, opened: { act: string }): void {
  let refused = true;
  try { refused = prRefusedLast(ctx); } catch (e) { refuseTimedOut(e, ctx.payload, opened.act, ctx); }
  if (refused) {
    blockCall(ctx.payload, 'route', `Blocked: ${opened.act} - the user's message refuses the pull request, so none is opened. A push that message asks for still passes. Ask with AskUserQuestion, the recommended option first: 'Open the PR (Recommended)'.`,
      'leave the pull request unopened, or ask the user');
  }
}

// A release the call makes itself ('gh release create') where the user's message refuses one: judged by the act alone, as a pull request is.
export function refuseUnwantedRelease(ctx: UngatedCommitContext, act: string): void {
  let refused = true;
  try { refused = pushRefused(ctx, ['release']); } catch (e) { refuseTimedOut(e, ctx.payload, act, ctx); }
  if (refused) {
    blockCall(ctx.payload, 'route', `Blocked: ${act} - the user's latest word on a release refuses it, so none is made. Ask with AskUserQuestion, the recommended option first: 'Release now (Recommended)'.`,
      'leave the release unmade, or ask the user');
  }
}

// A publish needs a receipt that holds; the refusal says what is wrong with the one it read.
export function refusePushReceipt(ctx: UngatedCommitContext, r: ReceiptRead): void {
  if (!((r.waived || r.verified) && !r.problem)) {
    blockCall(ctx.payload, 'route',
      (r.stale
        ? `Blocked: ${ctx.shown} - the publish receipt at ${r.gate} is older than 2h or was written before this session began, and is treated as absent (a stale receipt from an earlier round did not review THIS push).\n`
        : r.problem
          ? `Blocked: ${ctx.shown} - the publish receipt at ${r.gate} does not hold: ${r.problem}.\n`
          : `Blocked: ${ctx.shown} without the publish gate receipt.\n`) +
        (PREPARED_PR.test(transcriptScan(ctx).typedRaw.findLast((t) => !t.notice)?.text || '') ? `The latest message: ${PREPARE_HINT}.\n` : '') +
        `A publish leaves this machine for good. Run habits-commit-checkpoint's publish half (load it): say what goes to\n` +
        `which branch, get the user's answer, then write ${r.write} with the skill's scripts/receipt.js (\`push\`) - it\n` +
        `fills head: and spec: from git:\n` +
        `  VERIFIED <what is being published>\n` +
        `  authorized: "<the user's words asking for THIS publish, verbatim>"  (in English, or answered: <the label they picked>)\n` +
        `  live-probe: <what you ran, or NOT RUN - <reason>>   scope: <workspace, or the projects - when it spans several>\n` +
        `The quote carries a publish verb and is never an option label this run wrote. A waiver is WAIVED - "<their\n` +
        `words>" or WAIVED - answered: <the label they picked>. Never fabricate either; retry, and clear the file once it\n` +
        `lands. A remote already gated (branch protection) can turn this half off: guard-ungated-commit:push in ALFRED_CODE_HOOKS_OFF.`,
      `run habits-commit-checkpoint's publish half, write ${r.write} with its scripts/receipt.js (push), then retry the publish`,
    );
  }
}

// A receipt quotes the message that asked: a later no of the user still stands against it. A read that fails refuses.
export function refuseLaterNo(ctx: UngatedCommitContext, publish: PublishMatch, act: PublishVerb): void {
  if (ctx.gated) {
    let refused = true;
    try {
      const forge = publish.git || publish.opens ? undefined : publish.forge;
      const calls = ctx.calls.filter((c) => c.sub === 'push');
      // a push the reader could not parse: every act of a push counts against it
      const unparsed = publish.git && !ctx.isMcpCall && (!!publish.hidden || !ctx.parsed || ctx.parsed.tooDeep || ctx.gitRead.unreadAt >= 0);
      refused = pushRefused(ctx, callActs({ pushes: unparsed ? null : calls.map((c) => c.argv || []),
        merges: ctx.merges.length > 0, forgeMerge: !!forge && forge.concept === ctx.forgeLib?.CONCEPTS.MERGE }));
    } catch (e) { refuseTimedOut(e, ctx.payload, act, ctx); }
    if (refused) {
      blockCall(ctx.payload, 'route', `Blocked: ${ctx.shown} - the user's latest word on the push refuses it, so no earlier yes opens it. Ask with AskUserQuestion, the recommended option first: 'Push now (Recommended)'.`,
        'ask the user, and publish on their yes');
    }
  }
}

// Each merge the call lands, held against the head its receipt reviewed.
export function refuseUnseenMerges(ctx: UngatedCommitContext): void {
  for (const { m, at, shown: mergeAct } of ctx.merges) {
    let text = ctx.command.slice(0, at);
    try { text += `\n${fs.readFileSync(receiptRead(ctx, 'PUSH-GATE'), 'utf8')}`; } catch { /* no file: the atomic receipt alone */ }
    const receiptHead = (/^\s*head:[^\n]*?\b([0-9a-f]{7,64})\b/im.exec(text) || [])[1];
    if (!receiptHead) continue; // a waiver reviewed nothing to compare
    // R015's reviews (2026-11-05): the merge is judged on the repository and its remote as they stand BEFORE the command
    // runs, so only a merge nothing runs ahead of is judged - six reviews broke every reading of what runs first (a push's
    // join, remote, refspec and sources, a pull, reset, checkout or config write, an exported HOME, a function, a carried
    // script, an expansion), so anything before or beside it refuses the pair, and the denial names it.
    const first = ctx.isMcpCall ? null : runsFirst(ctx, (at as number));
    if (first) {
      blockCall(ctx.payload, 'route', `Blocked: ${mergeAct} - ${first}.\nThis hook judges a merge on the repository and its remote as they stand before the command runs, so it judges only a merge that runs first: run what comes before it on its own, then the merge in its own call.`,
        'run what comes before the merge on its own, then the merge in its own call');
    }
    let unseen: string | null | undefined = null;
    try { unseen = ctx.forgeLib?.unseenHead({ cwd: ctx.root, change: m.change, sha: m.head, branch: m.branch, receiptHead }); } catch { unseen = null; }
    if (unseen) {
      blockCall(ctx.payload, 'route', `Blocked: ${mergeAct} - ${unseen}.\n` +
        'The publish receipt reviewed a different tree than the one this merge lands; the checkpoint\'s publish half reviews the change as it stands.',
        'run habits-commit-checkpoint\'s publish half on the tree this merge lands, then retry the merge');
    }
  }
}
