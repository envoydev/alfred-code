// guard-ungated-commit-verbs.mts - the names the commit gate gives an act: the verb of a publish, and the harm of a forge command read off the raw text.
// What the hook is for: see guard-ungated-commit-command.mts.
import type { ForgeAct, PublishMatch } from './guard-ungated-commit-types.mts';
import type { UngatedCommitContext } from './guard-ungated-commit-context.mts';
import { PUBLISH_VERB } from './guard-ungated-commit-constants.mts';
import { FORGE_CLI, RELEASE_CHANGES } from './guard-ungated-commit-gate-constants.mts';
import { prelude } from './guard-ungated-commit-receipts.mts';

// What a forge command breaks that a revert does not take back, with the advice, or null. Read off the raw text, where the shell reader is missing.
export function commitHarm(ctx: UngatedCommitContext, command: string): { why: string, advice: string } | null {
  // the publish half switched off (`guard-ungated-commit:push` in ALFRED_CODE_HOOKS_OFF) asks nothing, as it gates nothing
  try { if (prelude().partOff('guard-ungated-commit', 'push')) return null; }
  catch { if (ctx.envOf(process.env, 'PUSH_GATE') === '0') return null; }
  for (const [cli = '', sub, verb] of ctx.segmentsOf(command)) {
    if (!FORGE_CLI.test(cli)) continue;
    if (((sub === 'pr' || sub === 'mr') && verb === 'merge') || (sub === 'release' && RELEASE_CHANGES.includes(verb ?? '')) || (sub === 'repo' && verb === 'delete'))
      return { why: 'This merges, releases or deletes on the forge, which a revert does not take back', advice: 'Recommended: approve if the change was reviewed, else deny.' };
  }
  return null;
}

// The PUBLISH verbs, found as command words the way the commit verb is, so a `git push` inside a report's prose or a
// commit message is text, not an act - the false-positive pair this gate MUST not reproduce cost 430,740 tokens when a
// report write was denied for quoting a merge command. `--dry-run` / `-n` publishes nothing, and neither does a push
// with nothing ahead of its upstream.
// Past `git push`, a publish is read by CONCEPT on every transport (forge.mts): a merge or a branch write through any CLI
// (`gh pr merge`, `glab mr merge`, `az repos pr update --status completed`, one nobody listed), a raw API call, or an
// MCP tool (`accept_merge_request`, `repo_pull_request_write {autoComplete: true}`, `push_files`) needs the same receipt.
// A forge call whose verb the lexicon does not know is an ask - a deny where no prompt can show (dontAsk, bypassPermissions, print mode, an unattended run, ALFRED_CODE_GUARD_ASK=0, Cursor).
// With the publish half off nothing is gated or asked.
export const forgeVerb = (ctx: UngatedCommitContext, found: ForgeAct | null | undefined) => {
  const concept = found?.concept;
  const names: Record<string, string | undefined> = ctx.forgeLib ? ctx.forgeLib.CONCEPTS : {};
  if (concept && concept === names.MERGE) return PUBLISH_VERB.merge;
  if (concept && concept === names.BRANCH) return PUBLISH_VERB.branch;
  if (concept && concept === names.RELEASE) return PUBLISH_VERB.release;
  if (concept && concept === names.CREATE) return PUBLISH_VERB.openRequest;
  return PUBLISH_VERB.other;
};

export const publishVerb = (ctx: UngatedCommitContext, match: PublishMatch) => {
  if (match.git) return match.hidden ? PUBLISH_VERB.unreadGit : PUBLISH_VERB.push;
  return forgeVerb(ctx, match.forge);
};
