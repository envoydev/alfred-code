// guard-ungated-commit-steps-4.mts - the nested functions of `main`, lifted to module scope; each takes the call's context first.
// A part of guard-ungated-commit-command.mts, whose `main` it was lifted out of (Rule L). It holds no state of its own: the context of one call carries it. What the hook is for: see the command file head.
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import type { BarSet, CommitMatch, ReceiptOpts, Verdict } from './guard-ungated-commit-types.mts';
import { CONSENT_QUOTE_CAP, EMPTY_TREE_IDS, FOREIGN_HINT, MAX_RECEIPT_AGE_MS, QUOTED, SHA_RE, WAIVER_WORDS, consentIn, foreignQuote, prelude, proseOnly, receiptRoute } from './guard-ungated-commit-receipts.mts';
import type { UngatedCommitContext } from './guard-ungated-commit-context.mts';
import { transcriptScan, isOwnOptionLabel, answerHint, answeredWaiver, answeredAt, reviewsNotRun, codeReviewRan, lastCodeReviewMs, laterReviewsNotCounted } from './guard-ungated-commit-steps-2.mts';
import { git, layoutOf, receiptRead, receiptWrite, quoteTyped, reviewsNamed } from './guard-ungated-commit-steps-1.mts';
import { changedSince, editedAfterReview, batchProblem, receiptOpts, sessionStartMs, commitScope, commitSet, commitSetOn, barBase, emptyTree } from './guard-ungated-commit-steps-3.mts';
import { findingsProblem } from './guard-ungated-commit-findings.mts';

// A first-commit receipt names the branch it was written for (`unborn-branch:`), since `git checkout --orphan` brings the
// empty-tree head: back on another branch. A receipt with no such line comes from an older writer: it holds only while the
// repository has no ref with a commit. Each failed read refuses, naming the read; a timeout is the gate's refusal.
const unbornGit = (ctx: UngatedCommitContext, args: string[]): string => execFileSync(...ctx.gitSafe(args, { cwd: ctx.root, timeout: ctx.gitTimeout(), stdio: ['ignore', 'pipe', 'ignore'] })).toString().trim();
function unbornBranchProblem(ctx: UngatedCommitContext, named: string | null): string | null {
  let now = '';
  try { now = unbornGit(ctx, ['symbolic-ref', '--short', 'HEAD']); } catch (e) { if (ctx.gitTimedOut(e)) throw e; now = ''; }
  if (!now) return 'the branch HEAD names could not be read (git symbolic-ref --short HEAD failed) - the first-commit receipt cannot be matched to it';
  if (named !== null) {
    return named.trim() === now ? null : `unborn-branch: ${named.trim()} is not the branch HEAD names now (${now}) - this receipt was written for another first commit; write it again with scripts/receipt.js`;
  }
  let refs = '';
  try { refs = unbornGit(ctx, ['for-each-ref', '--count=1', 'refs/']); } catch (e) {
    if (ctx.gitTimedOut(e)) throw e;
    return 'the refs could not be read (git for-each-ref failed) - a receipt with no unborn-branch: line cannot be matched to this first commit';
  }
  return refs ? 'this receipt carries no unborn-branch: line and the repository already holds a commit - write the receipt again with scripts/receipt.js; if this refusal repeats, run /alfred-code:update to refresh the habits-commit-checkpoint skill' : null;
}

// One judge, two routes. The receipt written as its own file and the receipt written inside the
// same command as the act are the SAME document, so they answer to the same contract - otherwise
// the atomic shape (which this gate accepts by design) is a hole straight through every clause.
export function judgeReceipt(ctx: UngatedCommitContext, body: unknown, opts?: ReceiptOpts | undefined): Verdict {
  // A receipt written through `printf` carries LITERAL backslash-n, not newlines.
  const text = String(body).replace(/\\n/g, '\n');
  // The verdict token, and the rest of ITS line. Anchoring to the start of a line read the atomic
  // shape as having no verdict at all, because there the line begins `printf 'VERIFIED ...`.
  const first = ((/\b(VERIFIED|WAIVED)\b[^\n]*/i.exec(text) || [''])[0]).trim();
  // Fields are read by PREFIX from any line, not by line number: a receipt that carries its
  // head/spec lines in a different order is still a conformant receipt.
  // The key is a whole word: `head` never reads a `header:` line (audit 2026-10-08).
  const field = (key: string) => {
    const m = new RegExp(`^\\s*${key}\\b\\s*:?[ \\t]*(.*)$`, 'im').exec(text);
    return m ? (m[1] as string).trim() : null;
  };
  const waived = /^WAIVED\b/.test(first);
  const verified = /^VERIFIED\b/.test(first);
  const r: Verdict = { waived, verified, problem: null };
  if (!waived && !verified) return r;
  const bodyText = text;

  const quotedOf = (line: string | null | undefined) => {
    if (line == null) return null;
    if (/\bPENDING\b/i.test(line)) return null;
    const m = QUOTED.exec(line);
    return m ? ((m[1] ?? m[2] ?? m[3] ?? m[4]) as string).trim() : null;
  };
  const consents = (t: string) => consentIn(t, opts && opts.gate);
  // the findings line's waiver, one test for the commit and the push: the user's own quoted English waiver, or the label they picked
  const findingsWaived = (fnd: string | null, fndQuote: string | null) => (fndQuote && WAIVER_WORDS.test(fndQuote) && !foreignQuote(fndQuote) && !isOwnOptionLabel(ctx, fndQuote)) || (!fndQuote && answeredWaiver(ctx, fnd || '') && !answeredWaiver(ctx, fnd)?.problem);

  if (waived) {
    const w = quotedOf(first);
    const picked = answeredWaiver(ctx, first);
    if (!w && picked) { if (picked.problem) r.problem = picked.problem; return r; }
    if (!w) r.problem = 'the WAIVED line carries no quoted words - a waiver is the user\'s own sentence, in quotes, on that line, or `answered: <the label they picked>`';
    else if (foreignQuote(w)) r.problem = `the WAIVED quote (${JSON.stringify(w).slice(0, 60)}) is not in English${FOREIGN_HINT}`;
    // Any quote passed (audit 2026-10-08: `WAIVED - "what time is it?"` exit 0), the hole the authorized: clause closed.
    // A waiver names the review it skips; a plain 'commit it' is an instruction to commit, never a waiver
    // (habits-commit-checkpoint), and an option label this run wrote is the model's sentence, not the user's.
    else if (!WAIVER_WORDS.test(w)) r.problem = `the WAIVED quote (${JSON.stringify(w).slice(0, 60)}) waives nothing - a waiver is the user's own words skipping the review ('skip the review', 'just push', 'commit it without the check'); an instruction to commit is no waiver`;
    else if (isOwnOptionLabel(ctx, w)) r.problem = 'the WAIVED quote is character-identical to an option label THIS run wrote - that is the model\'s sentence, not the user\'s waiver';
    // O9 (burn-down 2026-11-04): a session whose reviews ran unseen went round the waiver words alone; name the route.
    const unseen = r.problem && opts && opts.gate === 'COMMIT-GATE' ? transcriptScan(ctx).unprovenFindings : [];
    if (unseen.length) r.problem += `. ${unseen.join(', ')} ran in this session but no result line reached the transcript - print ${unseen.length > 1 ? 'each report' : 'its report'} as text, or ${receiptRoute(unseen.length)}`;
    return r;
  }

  // --- VERIFIED: consent -------------------------------------------------------------------
  const authorized = quotedOf(field('authorized'));
  const answered = field('answered') || field('answer');
  if (authorized) {
    if (!consents(authorized)) {
      const verbs = opts && opts.gate === 'PUSH-GATE'
        ? "publish verb left standing (push, merge, release, ship) and opens no pull request - a commit-only answer ('commit it') consents to no push, and a generic yes counts only when no commit-only act is named"
        : 'commit verb left standing (commit, land, or a publish that takes the commit with it)';
      r.problem = authorized.length > CONSENT_QUOTE_CAP
        ? `the authorized: quote runs past ${CONSENT_QUOTE_CAP} characters - a consent is the user's own answer, quoted; this is no answer`
        : foreignQuote(authorized) ? `the authorized: quote (${JSON.stringify(authorized).slice(0, 60)}) is not in English${FOREIGN_HINT}`
        : `the authorized: quote (${JSON.stringify(authorized).slice(0, 60)}) carries no ${verbs} - a negation, a stop, a deferral or 'myself' in its clause refuses the verb; it records the user saying something, not the user asking for THIS act${answerHint(ctx)}`;
      return r;
    }
    if (isOwnOptionLabel(ctx, authorized)) {
      r.problem = `the authorized: quote is character-identical to an option label THIS run wrote - that is the model's sentence, not the user's. Consent given by picking an option is spelled \`answered: <the chosen label>\` instead${answerHint(ctx)}`;
      return r;
    }
    if (!quoteTyped(ctx, authorized, transcriptScan(ctx), opts && opts.gate)) {
      r.problem = `the authorized: quote (${JSON.stringify(authorized).slice(0, 60)}) is not in any message the user typed - quote the user's own words, or ask`;
      return r;
    }
  } else if (answered) {
    if (!answered.replace(/^option\s+\d+\s*/i, '').replace(/["'“‘”’]/g, '').trim()) {
      r.problem = `the answered: line names no option${answerHint(ctx)}`;
      return r;
    }
    // A commit ask answered before any review ran consented on 'suite and format pass' alone, the review then running
    // behind the answer (audit 2026-10-10, session 5e550044). It stands while the commit is the diff the user approved: no
    // file it takes in changed after the answer, so the review found nothing to fix. A file changed after it - a review
    // fix - asks again (feedback 2026-12-07: a publish the user had approved asked again for its commit after a clean
    // review). Judged only when the answer and a review are both in the transcript; a review before the answer passes.
    const at = answeredAt(ctx, answered);
    const reviews = transcriptScan(ctx).reviews.filter((t) => t > 0);
    let changed: string[] = [];
    let unmeasured = false;
    try { if (at && reviews.length && Math.min(...reviews) > at) changed = changedSince(ctx, at, !!opts && opts.gate === 'PUSH-GATE'); } catch (e) {
      // A timeout refuses the act through the caller. Any other failure - an unborn HEAD, no repo, a read past its buffer - leaves
      // the receipt's pick unmeasured, and an unmeasured pick is no consent to the act: refuse it, never let the throw end the hook.
      if (ctx.gitTimedOut(e)) throw e;
      unmeasured = true;
    }
    if (unmeasured) {
      r.problem = `the answered: ask (${answered.slice(0, 60)}) was answered before any review ran in this session, and the files changed since it could not be read here (no commit to measure from, or git failed) - ask again, naming what changed since the user's pick`;
      return r;
    }
    if (changed.length) {
      r.problem = `the answered: ask (${answered.slice(0, 60)}) was answered before any review ran in this session, and ${changed.slice(0, 3).join(', ')} changed after it - ask again, naming what changed since the user's pick`;
      return r;
    }
  } else {
    r.problem = 'no authorized: line carrying the user\'s quoted words, and no answered: line naming the option they picked';
    return r;
  }

  // --- VERIFIED: what was reviewed ---------------------------------------------------------
  const head = field('head');
  if (!head) {
    r.problem = 'no head: line - the review covered a TREE, and without its sha a receipt written before three more edits landed still reads as this diff\'s review';
    return r;
  }
  let realHead = '';
  // While the repository holds no commit yet, the review ran against the empty tree (`barBase`), and `receipt.js` writes that id as head:.
  let unborn = '';
  try { realHead = git(ctx, 'rev-parse HEAD'); } catch (e) {
    if (ctx.gitTimedOut(e)) throw e;
    realHead = '';
    // A failure other than a timeout leaves the first commit unmeasured: refuse it, never read it as a born HEAD (the head, branch and count checks below would be skipped).
    try { const base = barBase(ctx); if (base !== 'HEAD') unborn = base; } catch (e2) {
      if (ctx.gitTimedOut(e2)) throw e2;
      r.problem = 'the empty tree this first commit is measured against could not be read here (git failed) - the receipt cannot be matched to this commit; run the commit again, and if this refusal repeats, check that git runs in this repository';
      return r;
    }
  }
  // what a commit takes in, measured against HEAD, or against the empty tree on an unborn HEAD
  const takenIn = () => (unborn ? commitSetOn(ctx, unborn) : commitSet(ctx));
  // The sha is the first 7-64 hex WORD (40 in sha1, 64 in sha256) on the line, lower-cased: stripping every other character read `head: unknown`
  // as no sha at all (it passed), and `head: <sha> (main)` or an upper-case sha as a different one (audit 2026-10-08).
  const h = ((/\b[0-9a-f]{7,64}\b/i.exec(head) || [''])[0]).toLowerCase();
  if (!h) {
    r.problem = `head: ${head.slice(0, 40)} names no commit sha - write the output of git rev-parse HEAD`;
    return r;
  }
  const spec = field('spec');
  if (unborn && !unborn.startsWith(h)) {
    r.problem = `head: ${head} is not the empty tree (${unborn.slice(0, 12)}) this repo's first commit is measured against - the repository holds no commit yet, so write head: with scripts/receipt.js`;
    return r;
  }
  if (unborn) {
    const branchProblem = unbornBranchProblem(ctx, field('unborn-branch'));
    if (branchProblem) { r.problem = branchProblem; return r; }
  }
  if (realHead && !realHead.startsWith(h) && !h.startsWith(realHead)) {
    // One receipt covers a reviewed BATCH (habits-commit-checkpoint: clear it 'after the LAST commit'): commit 1 moves
    // HEAD, and demanding head: == HEAD sent three sessions to sed-rewrite head: to a sha the review never ran against
    // (audit 2026-10-10, sessions 5e550063, 5e550024, 5e550142). A head: that is an ANCESTOR of HEAD still names the
    // reviewed tree, and passes when every commit since it, plus what this act takes in, stays inside what the review
    // covered.
    const batch = batchProblem(ctx, h, spec, opts);
    if (batch) {
      r.problem = `head: ${head} is not this repo's HEAD (${realHead.slice(0, 12)}) - ${batch}`;
      return r;
    }
  }
  if (!spec) {
    r.problem = 'no spec: line naming the file set reviewed (measured: a receipt asserted a review of a 17-file diff in which 9 files had been read)';
    return r;
  }
  // The count is compared for a COMMIT only, against what THIS commit takes in (commitSet, 2.1.6 H2):
  // a publish's spec names the commit set leaving the machine, which has nothing to do with what is
  // uncommitted here.
  const claimed = (opts && opts.countAgainstTree) ? /(\d+)\s*files?\b/i.exec(spec) : null;
  if (claimed) {
    let actual = 0;
    let opaque = '';
    try { const cs = takenIn(); actual = cs.count; opaque = cs.opaqueWord || ''; } catch (e) {
      // A timeout refuses the act through the caller. Any other failure (a buffer past its cap, a missing object, exit 128) leaves the count unmeasured: refuse, never skip the over-count check.
      if (ctx.gitTimedOut(e)) throw e;
      r.problem = 'the files this commit takes in could not be measured here - git failed, so the spec: count cannot be held to them; run the commit again, and if this refusal repeats, check that git runs in this repository';
      return r;
    }
    if (actual && Number(claimed[1]) < actual) {
      // U26c: a path word built when the command runs (`${=G1}`, `$F`) cannot be read here, so the count is the whole tree
      const how = opaque ? ` - \`${opaque.slice(0, 60)}\` is built when the command runs, so the gate counts the whole uncommitted tree; name the paths literally`
        : ' (the index, plus what -a, a chained git add or the paths it names add)';
      r.problem = `spec: claims ${claimed[1]} file(s) but this commit takes in ${actual}${how} - review the rest, or narrow what this act commits`;
      return r;
    }
  }
  if (!/live[-\s_]?probe/i.test(bodyText)) {
    r.problem = 'no live-probe line - a VERIFIED review states what it actually ran, either the quoted output or `NOT RUN - <reason>` (spelled live-probe, live probe or live_probe)';
    return r;
  }
  // The formatter CHECK over what the commit takes in (COMMIT-GATE only): the checkpoint formatted only the files the
  // session edited, and a commit shipped an unformatted inherited file that held CI's format gate red for 29.5h (audit
  // 2026-10-10, session 5e550140). The receipt records the check and its verdict, `format: <check command> - clean over
  // <N> staged files`; a quoted user waiver on the line (`format: skipped - "<their words>"`) stands in for it.
  if (opts && opts.gate === 'COMMIT-GATE') {
    const fmt = field('format');
    const fmtQuote = quotedOf(fmt);
    const fmtWaived = (fmtQuote && WAIVER_WORDS.test(fmtQuote) && !foreignQuote(fmtQuote) && !isOwnOptionLabel(ctx, fmtQuote)) || (!fmtQuote && answeredWaiver(ctx, fmt || '') && !answeredWaiver(ctx, fmt)?.problem);
    if (!fmtWaived && (!fmt || !/\bclean\b/i.test(fmt))) {
      r.problem = `${fmt ? `format: ${fmt.slice(0, 60)} carries no clean verdict` : 'no format: line'} - a commit receipt records the formatter CHECK run over every staged file, \`format: <the check command> - clean over <N> staged files\` (a project with no formatter: \`format: none configured - clean over <N> staged files\`; the user's own waiver: \`format: skipped - "<their words>"\`)`;
      return r;
    }
    // The review's verdict travels with the receipt: two sessions' reviews closed in prose and no Findings field reached
    // the user (audit 2026-10-10, sessions 5e550006, 5e550044). `findings: <count by severity | none>`, or the user's
    // quoted waiver, the format: rule.
    const fnd = field('findings');
    const fndQuote = quotedOf(fnd);
    const fndWaived = findingsWaived(fnd, fndQuote);
    // a findings line that says the review was skipped is a waiver, and a waiver is the user's quoted words
    if (!fndWaived && (!(fnd && fnd.replace(/[-:\s]/g, '')) || /\b(?:skip(?:s|ped)?|waived?|not\s+run)\b/i.test(fnd))) {
      r.problem = `${fnd && fnd.replace(/[-:\s]/g, '') ? `findings: ${fnd.slice(0, 60)} skips the review with no quoted waiver` : 'no findings: line'} - a commit receipt carries the review's Findings field, copied: \`findings: <a count by severity, or none>\` (the user's own waiver: \`findings: skipped - "<their words>"\`)`;
      return r;
    }
    // The findings rule the receipt writer enforces: a count above 0 needs `answered:` equal to the commit label.
    const fProblem = findingsProblem({ gate: 'COMMIT-GATE', findings: fnd, answered, authorized: field('authorized') !== null, waived: !!fndWaived, ledgerFile: receiptWrite(ctx, 'COMMIT-FINDINGS') });
    if (fProblem) { r.problem = fProblem; return r; }
    // The security half covers what the commit takes in: a receipt claimed a review over the full 11-file diff while the
    // security diff read 4 (audit 2026-10-10, session 5e550038). `security: ... - over <N> files` is held to the set.
    const secOver = /\bover\s+(\d+)\s*files?\b/i.exec(field('security') || '');
    if (secOver) {
      let actual = 0;
      try { actual = takenIn().count; } catch (e) {
        if (ctx.gitTimedOut(e)) throw e;
        r.problem = 'the files this commit takes in could not be measured here - git failed, so the security: count cannot be held to them; run the commit again, and if this refusal repeats, check that git runs in this repository';
        return r;
      }
      if (actual && Number(secOver[1]) < actual) {
        r.problem = `security: covered ${secOver[1]} file(s) but this commit takes in ${actual} - the security half reads the FULL change set, untracked files included`;
        return r;
      }
    }
    // A staged file changed AFTER the receipt was written: the review never saw that version - a fix delta committed
    // under the review it was meant to get again (audit 2026-10-10, session 5e550037). The receipt's own write time is
    // the review's latest moment; 2s of clock slack.
    if (opts.receiptMtimeMs) {
      const later: string[] = [];
      try {
        const set = takenIn();
        for (const f of [...set.tracked.keys(), ...set.untracked]) {
          if (proseOnly([f])) continue;
          let m = 0;
          try { m = fs.statSync(path.resolve(set.top || ctx.gitTop || ctx.root, f)).mtimeMs; } catch { continue; }
          if (m > opts.receiptMtimeMs + 2000) later.push(f);
        }
      } catch (e) {
        if (ctx.gitTimedOut(e)) throw e;
        r.problem = 'the files this commit takes in could not be measured here - git failed, so the receipt time cannot be held against them; run the commit again, and if this refusal repeats, check that git runs in this repository';
        return r;
      }
      if (later.length) {
        r.problem = `${later.slice(0, 3).join(', ')}${later.length > 3 ? ` and ${later.length - 3} more` : ''} changed after this receipt was written - the review never saw that version; review the delta again (the same reviewer) and rewrite the receipt`;
        return r;
      }
    }
  }
  // A push carries at least the commits' open findings (the COMMIT-FINDINGS ledger) and, when any are open, the push label.
  if (opts && opts.gate === 'PUSH-GATE') {
    const fnd = field('findings');
    const fProblem = findingsProblem({ gate: 'PUSH-GATE', findings: fnd, answered, authorized: field('authorized') !== null, waived: !!findingsWaived(fnd, quotedOf(fnd)), ledgerFile: receiptWrite(ctx, 'COMMIT-FINDINGS') });
    if (fProblem) { r.problem = fProblem; return r; }
  }
  // The probe's SCOPE (push only - opts.touchedProjects is set only for PUSH-GATE): a receipt
  // naming one project's narrow run passed both gates once and CI broke right after the push.
  // Required only when the probe actually ran something AND the commit set going out touches
  // more than one identifiable project - a NOT RUN probe, a single-project push, or a pure docs
  // diff names nothing extra.
  const probeLine = (bodyText.match(/^\s*live[-\s_]?probe\s*:?[ \t]*(.*)$/im) || [])[1] || '';
  const probeRan = !/\bNOT RUN\b/i.test(probeLine);
  // More than one project: a single-project push names its scope by the project itself (audit 2026-10-10, sessions
  // 5e550064 and 5e550036: `length` alone demanded the line on three one-project pushes, against this comment).
  if (opts && opts.touchedProjects && opts.touchedProjects.length > 1 && probeRan) {
    const scope = field('scope');
    if (!scope) {
      r.problem = `this push touches ${opts.touchedProjects.join(', ')} - no scope: line names what the probe covered (workspace, or the project list it ran)`;
      return r;
    }
    if (!/\b(workspace|whole\s+repo|entire\s+repo|monorepo|all\s+projects?)\b/i.test(scope)) {
      const named = scope.toLowerCase();
      const missing = opts.touchedProjects.filter((p) => !named.includes(p.toLowerCase()));
      if (missing.length) {
        r.problem = `scope: ${scope} - this push also touches ${missing.join(', ')}, which the probe never ran`;
        return r;
      }
    }
  }
  // A security-flavored VERIFIED line must name what it checked - alfred-security.md's honesty
  // rule calls a one-line 'no findings' nod not a review. Skipped when the review is `carried:`
  // from an earlier session - the categories were named THEN, not now.
  if (/\bsecurity\b/i.test(first) && !field('carried')) {
    const sec = field('security');
    if (!sec || /^(no findings?|none|n\/a|clean|ok|0 findings?)\.?$/i.test(sec.trim())) {
      r.problem = 'the VERIFIED line claims a security review but no security: line names the categories checked (auth, secrets, injection, data-access, ...) - an empty list is not a review';
      return r;
    }
  }
  // A stamp minted from a CARRIED resume block must say so, or a 9h30m-old answer mints fresh
  // consent in 45 seconds and defeats the freshness check.
  // The loop arm names both spellings: the 1.x `quality-loop` and the 2.0.0 `alfred-loop-<name>` and the 2.2.0 `loop-<name>`
  // family - the rename left this arm matching nothing, so a receipt naming the loop minted consent.
  const notRun = field('carried') ? [] : reviewsNotRun(ctx, first);
  if (notRun.length) {
    // each review's own result line; a text block is one result line, and the receipt writer stands in for Findings only
    const kinds = new Set(notRun.map((n) => ctx.reviewProof(n)));
    const lineName = kinds.size > 1 ? 'result line (`Findings:`, a loop\'s `Outcome:`)' : kinds.has('outcome') ? '`Outcome:` line' : '`Findings:` line';
    const ask = notRun.length > 1
      ? `Reviews you finished: print each review's report as text in a reply of its own - its ${lineName}, never only in thinking - then commit again`
      : `A review you finished: print the review's report in your reply - its ${lineName} as text, never only in thinking - then commit again`;
    const route = kinds.size === 1 && kinds.has('findings') ? ` - or ${receiptRoute(notRun.length)}` : '';
    r.problem = `the VERIFIED line names ${notRun.join(', ')}, but no run of ${notRun.length > 1 ? 'them' : 'it'} in this session reached its result line (\`Findings:\`, a loop's \`Outcome:\`) - a launched, refused or unfinished review is not this review, nor another skill's load. ${ask}${route}. If this review is carried from an earlier cycle say so: \`carried: <cycle id>, reviewed <date>\``;
    r.branch = 'review-unproven';
    return r;
  }
  // A commit line that names NO review still needs one (2026-10-22, a side agent's note; the user's ruling 'Need any
  // review run'): free wording skipped the check above, so `VERIFIED the checkpoint` passed with no review in the session.
  // A line naming only the plan review names no review of the code. A whitespace-only diff is no exemption (the user's
  // 'Fix ALL left gaps', 2026-10-22): git's -w read `rm -rf / tmp` for `/tmp`, spacing inside a string and a Python
  // line moved out of its `if` as no change.
  const namesCodeReview = reviewsNamed(ctx, first).some((k) => k !== 'verify-plan');
  if (opts && opts.gate === 'COMMIT-GATE' && !field('carried') && !namesCodeReview && !codeReviewRan(ctx)) {
    r.problem = 'the VERIFIED line names no review and no review ran in this session - run review-code (task-verify-code for a planned build) and name it on the line; a review from an earlier cycle says `carried: <cycle id>, reviewed <date>`, and only the user can waive one';
    return r;
  }
  // And the review saw what is committed: a review early in a long session covered no file edited after it.
  if (opts && opts.gate === 'COMMIT-GATE' && !field('carried')) {
    const last = lastCodeReviewMs(ctx);
    let late: ReturnType<typeof editedAfterReview> = [];
    try { late = last ? editedAfterReview(ctx) : []; } catch (e) {
      // A timeout refuses the act through the caller. Any other git failure leaves the files unmeasured against the review: refuse, never let the throw end the hook.
      if (ctx.gitTimedOut(e)) throw e;
      r.problem = 'the files changed since the last review could not be read here (no commit to measure from, or git failed) - run review-code again, then write a new receipt with scripts/receipt.js commit';
      r.branch = 'review-unread';
      return r;
    }
    if (late.length) {
      const one = late.length === 1;
      const shown = late.slice(0, 5).map((f) => f.rel).join(', ') + (late.length > 5 ? `, and ${late.length - 5} more` : '');
      const at = Math.max(...late.map((f) => f.at));
      const hhmm = (t: number) => new Date(t).toTimeString().slice(0, 5);
      const why = at ? `changed after the last review of the code covering ${one ? 'it' : 'them'} started (${hhmm(at)})`
        : `${one ? 'is' : 'are'} in no review of the code this session ran (the last, at ${hhmm(last)}, was pointed at other paths, or was a seat whose brief named none of ${one ? 'it' : 'them'} and no \`git diff\` of the whole change)`;
      r.problem = `${shown} ${why} - no review saw that version; run review-code on ${one ? 'it' : 'those files'} and copy its Findings field into the receipt${laterReviewsNotCounted(ctx, at, hhmm)}`;
      r.next = `run review-code on ${shown}, then write a new receipt with scripts/receipt.js commit`;
      r.branch = 'review-stale';
      return r;
    }
  }
  return r;
}

export function readReceipt(ctx: UngatedCommitContext, name: string, notBeforeMs: number = 0) {
  const gate = receiptRead(ctx, name);
  const write = receiptWrite(ctx, name);
  let stale = false;
  let body = '';
  let mtimeMs = 0;
  try {
    mtimeMs = fs.statSync(gate).mtimeMs;
    const age = Date.now() - mtimeMs;
    if (age > MAX_RECEIPT_AGE_MS || (notBeforeMs && mtimeMs < notBeforeMs)) stale = true;
    else body = fs.readFileSync(gate, 'utf8');
  } catch {
    // absent or unreadable - no gate receipt
  }
  if (stale) return { gate, write, stale, waived: false, verified: false, problem: null };
  return { gate, write, stale, ...judgeReceipt(ctx, body, receiptOpts(ctx, name, mtimeMs)) };
}

// The trivial bar is cumulative per SESSION (2.1.6 review M2, its recommended fix): this commit's own set plus what the
// session's earlier TRIVIAL commits took in, so one small commit stays exempt and a change split into small commits
// crosses the bar at the slice that takes the session past it - measured per commit, all six slices of a 60-line
// feature walked under it; measured on the whole tree, a staged one-liner beside unrelated dirty work gated (T18).
// What counts is the guard's own ledger, <data root>/state/sessions/trivial-<session>: one row per commit it let through under the
// bar (the HEAD it was made on, its files and their churn; an amend's row sits on the amended commit's parent and names
// the commit it replaces). A commit a receipt covered writes no row, and commits a pull, a merge or a rebase brought in
// have none (review re-verify N1: summing every commit since the start made a typo after a reviewed feature, or a
// one-liner after a pull, need a receipt). Rows are read (re-verify 2 R2-M4):
//   - once per attempt: a retry of the same commit (same HEAD, files and amended commit) is one row, the last one;
//   - while any of the row's files still differs between the session's start and HEAD, so a rebase or an amend that
//     rewrote the commit keeps its row, and a branch switch drops what it took away (keyed by ancestry instead, an
//     amend loop built a 43-line commit 14 lines at a time and a rebase dropped every row after the first);
//   - never when made on today's HEAD, or as this same amend retried: that commit has not landed.
// An amend adds its own lines to the rows of the commit it replaces, so each amend is one more slice of that commit.
// The session's start is the sha history-session.js pins at its first SessionStart (<data root>/state/history/<session>.json,
// else the pre-2.8.0 <docs-path>/history/ one,
// kept across a resume or compaction of the same session); a new session has a ledger of its own, so it begins a new
// change. A start the branch rewrote (an amend of it, a rebase) is read from where it meets HEAD (`git merge-base`).
// With no record (the history hook off) the ledger pins its own start - HEAD at the session's first judged commit, a
// `{"start"}` row - so a staged one-liner beside unrelated work is still this commit alone (re-verify 3 R3-m9). With no
// session in the payload, or a start that shares no history with HEAD, the bar is the whole tree, as it always was.
// A session that began on an unborn HEAD has no start sha: its record holds `startSha: ''`, and the start is the empty tree
// when no commit reachable from HEAD is older than the record's `startedAt` (a record with no usable `startedAt` keeps the
// per-commit bar). With no record, the ledger pins the empty tree at the first judged commit (`pinUnbornStart`).
export function sessionStart(ctx: UngatedCommitContext) {
  const sid = String(ctx.payload.session_id || '').replace(/[^\w.-]/g, '_');
  if (!sid) return null;
  let sha = '';
  let startedAt = '';
  let recorded = false;
  try {
    const rec = JSON.parse(fs.readFileSync(historyRecord(ctx), 'utf8'));
    // A start that is no string (a number, null, an object) is no record, as `pinUnbornStart` reads it: the ledger's own start stands.
    if (typeof rec.startSha !== 'string') throw new Error('the record holds no start sha');
    sha = rec.startSha; startedAt = String(rec.startedAt || ''); recorded = true;
  } catch { sha = pinnedStart(ctx); }
  if (recorded && sha === '' && Number.isFinite(Date.parse(startedAt))) sha = unbornSessionStart(ctx, startedAt);
  if (!SHA_RE.test(sha)) return null;
  if (EMPTY_TREE_IDS.has(sha)) return sha;
  // A timeout in either read re-throws, so the gate refuses the commit with its retry text: no start would measure the bar without
  // the session's earlier trivial commits, a looser bar. The is-ancestor read otherwise only picks the path - the merge-base read
  // after it decides - so its other failures fall through. A merge-base that ran and found no common history exits 1: no start, the
  // whole-tree bar as before. Any other merge-base failure re-throws too, and the caller refuses the commit as unmeasured.
  // An is-ancestor read that exits 128 names a start this repo does not hold (the record is pinned from the project's HEAD, the commit runs
  // in a nested clone, a submodule or a workspace sibling): no start, the per-commit bar, as before.
  try { git(ctx, `merge-base --is-ancestor ${sha} HEAD`); return sha; } catch (e) {
    if (ctx.gitTimedOut(e)) throw e;
    if (e instanceof Error && 'status' in e && e.status === 128) return null;
    /* rewritten, or elsewhere */
  }
  try { const base = git(ctx, `merge-base ${sha} HEAD`); return SHA_RE.test(base) ? base : null; } catch (e) {
    if (e instanceof Error && 'status' in e && e.status === 1 && !ctx.gitTimedOut(e)) return null;
    throw e;
  }
}

// The record history-session.js pins for this session; findState takes its pre-2.8.0 spelling where an older hook wrote it.
export const historyRecord = (ctx: UngatedCommitContext): string => {
  const sid = String(ctx.payload.session_id || '').replace(/[^\w.-]/g, '_');
  return layoutOf(ctx).findState(ctx.projectDir || ctx.root, 'history', `${sid}.json`);
};

// The empty tree where the record's session began before every commit HEAD reaches, else '' (the per-commit bar). A read that
// fails leaves '' - today's bar - and one that timed out re-throws, so the gate refuses the call.
function unbornSessionStart(ctx: UngatedCommitContext, startedAt: string): string {
  try {
    const older = execFileSync(...ctx.gitSafe(['rev-list', '-1', `--before=${new Date(Date.parse(startedAt)).toISOString()}`, 'HEAD'], {
      cwd: ctx.root, timeout: ctx.gitTimeout(), stdio: ['ignore', 'pipe', 'ignore'],
    })).toString().trim();
    return older ? '' : emptyTree(ctx);
  } catch (e) { if (ctx.gitTimedOut(e)) throw e; return ''; }
}

const sessionId = (ctx: UngatedCommitContext) => String(ctx.payload.session_id || '').replace(/[^\w.-]/g, '_');

// A session an older hook started keeps its pre-2.8.0 ledger; a new one starts in state/sessions/.
const trivialLedger = (ctx: UngatedCommitContext) => layoutOf(ctx).findState(ctx.projectDir || ctx.root, 'sessions', `trivial-${sessionId(ctx)}`);

// The start the ledger pinned for itself, pinned now when it has none.
function pinnedStart(ctx: UngatedCommitContext) {
  let text = '';
  try { text = fs.readFileSync(trivialLedger(ctx), 'utf8'); } catch { /* no ledger yet */ }
  for (const line of text.split('\n')) {
    try { const row = JSON.parse(line); if (row && SHA_RE.test(String(row.start))) return row.start; } catch { /* a torn row */ }
  }
  let head = '';
  try { head = git(ctx, 'rev-parse HEAD'); } catch (e) { if (ctx.gitTimedOut(e)) throw e; return ''; } // a timeout refuses the commit; another failure keeps the whole-tree bar
  try {
    fs.mkdirSync(path.dirname(trivialLedger(ctx)), { recursive: true });
    fs.appendFileSync(trivialLedger(ctx), `${JSON.stringify({ start: head })}\n`);
    sweepLedgers(ctx);
    return head;
  } catch { return ''; }
}

// Pins the empty tree as this session's start in the trivial ledger, for a session that begins on an unborn HEAD: its first
// commit is measured against the empty tree, and the later ones count from it. Nothing is pinned with no session id, where the
// history record already names a start, or where the ledger already holds one. A write failure only loosens the bar back to
// the per-commit one, as `recordTrivial`'s does.
export function pinUnbornStart(ctx: UngatedCommitContext, tree: string): void {
  if (!sessionId(ctx)) return;
  try { if (typeof JSON.parse(fs.readFileSync(historyRecord(ctx), 'utf8')).startSha === 'string') return; } catch { /* no usable record */ }
  let text = '';
  try { text = fs.readFileSync(trivialLedger(ctx), 'utf8'); } catch { /* no ledger yet */ }
  for (const line of text.split('\n')) {
    try { const row = JSON.parse(line); if (row && SHA_RE.test(String(row.start))) return; } catch { /* a torn row */ }
  }
  try {
    fs.mkdirSync(path.dirname(trivialLedger(ctx)), { recursive: true });
    fs.appendFileSync(trivialLedger(ctx), `${JSON.stringify({ start: tree })}\n`);
    sweepLedgers(ctx);
  } catch { /* an unwritable ledger only loosens the bar */ }
}

export function ledgerRows(ctx: UngatedCommitContext, head: string, since: string) {
  let text = '';
  try { text = fs.readFileSync(trivialLedger(ctx), 'utf8'); } catch { return []; }
  const byKey = new Map();
  for (const line of text.split('\n')) {
    let row = null;
    try { row = JSON.parse(line); } catch { continue; }
    if (!row || !SHA_RE.test(String(row.head)) || !row.files || typeof row.files !== 'object' || Array.isArray(row.files)) continue;
    const amendOf = SHA_RE.test(String(row.amendOf || '')) ? row.amendOf : '';
    if (row.head === head || amendOf === head) continue;
    byKey.set(JSON.stringify([row.head, amendOf, Object.keys(row.files).sort()]), row);
  }
  if (!byKey.size) return [];
  // No catch: a timeout refuses the act through the caller's retry text, and any other git failure refuses it as unmeasured.
  // Leaving the rows out on a failure would measure the bar from this commit alone, looser than the ledger says.
  const still = new Set(execFileSync(...ctx.gitSafe(['-c', 'core.quotePath=false', 'diff', '--name-only', '-z', since, 'HEAD'], {
    cwd: ctx.root, timeout: ctx.gitTimeout(), maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'],
  })).toString('utf8').split('\0').filter(Boolean));
  return [...byKey.values()].filter((row) => Object.keys(row.files).some((f) => still.has(f)));
}

// A trivial pass writes its row: this commit's own files, each with its churn (an untracked file's line count) - unless
// a receipt covers the commit, which then adds nothing to the bar.
export function recordTrivial(ctx: UngatedCommitContext, set: BarSet) {
  if (!set.own || !set.base || !sessionId(ctx) || (!(ctx.commitMatch as CommitMatch).opaque && commitScope(ctx).dryRun)) return;
  try {
    const c = readReceipt(ctx, 'COMMIT-GATE', sessionStartMs(ctx));
    if ((c.waived || c.verified) && !c.problem) return;
  } catch { /* an unreadable receipt covers nothing */ }
  const files: Record<string, number> = {};
  for (const [p, churn] of set.own.tracked) files[p] = churn;
  for (const u of set.own.untracked) {
    try { files[u] = fs.readFileSync(path.join(set.top, u), 'utf8').split('\n').filter(Boolean).length; } catch { files[u] = 0; }
  }
  const row: { head: string | undefined, files: Record<string, number>, at: string, amendOf?: string } = { head: set.base, files, at: new Date().toISOString() };
  if (set.amendOf) row.amendOf = set.amendOf;
  try {
    fs.mkdirSync(path.dirname(trivialLedger(ctx)), { recursive: true });
    fs.appendFileSync(trivialLedger(ctx), `${JSON.stringify(row)}\n`);
  } catch { /* an unwritable ledger only loosens the next commit's bar to this one */ }
  sweepLedgers(ctx);
}

// When this guard writes its ledger, other sessions' ledgers past 7 days go (hook-prelude.mts sweepStale, audit
// 2026-10-08 S9) - the bar reads only this session's.
function sweepLedgers(ctx: UngatedCommitContext) {
  try { const pre = prelude(); if (typeof pre.sweepStale === 'function') pre.sweepStale(path.dirname(trivialLedger(ctx)), 'trivial-'); } catch { /* no prelude */ }
}
