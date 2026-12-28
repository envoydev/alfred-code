// guard-ungated-commit-judge-consent.mts - whose word a receipt rests on: the waiver, the quoted consent or the picked option, each held to the session's transcript.
// What the hook is for: see guard-ungated-commit-command.mts.
import type { Call, Receipt, ReceiptWord, Scan } from './guard-ungated-commit-types.mts';
import type { UngatedCommitContext } from './guard-ungated-commit-context.mts';
import { CONSENT_QUOTE_CAP, DELETE_ASK, FOREIGN_HINT, KEEP_PICK, KEPT_BRANCH, PREPARED_PR, PREPARE_HINT, QUOTED, WAIVER_WORDS } from './guard-ungated-commit-consent-constants.mts';
import { AWAY_WORDS, GIT_READS } from './guard-ungated-commit-constants.mts';
import { allowsAct, consentIn, foreignQuote, matchKey } from './guard-ungated-commit-consent.mts';
import { ANSWERED_WORDS, DELETE_FLAG, DELETE_PUSH_FLAG, ENGLISH_ACT, HEAD, MADE_PR, OPTION_NUMBER, ORIGIN_REFS, PENDING, PICK_ROUTE_FILE, PLAIN_REF, PUSH_GATE, QUOTE_MARKS, SHOWN_QUOTE } from './guard-ungated-commit-gate-constants.mts';
import { typedElsewhere } from './guard-ungated-commit-free.mts';
import { deletionAlone } from './guard-ungated-commit-shape.mts';
import { readGitText } from './guard-ungated-commit-git.mts';
import { commitArgs } from './guard-ungated-commit-git-words.mts';
import { changedSince } from './guard-ungated-commit-late.mts';
import { commitHeld, cutFromConsent, quoteTakenBack } from './guard-ungated-commit-newest-word.mts';
import { pickRouteLoads } from './guard-ungated-commit-pick-route.mts';
import { answerHint, answeredWaiver, isOwnOptionLabel, noAskProblem, pickedAt } from './guard-ungated-commit-picks.mts';
import { quoteTyped, wordsOnly } from './guard-ungated-commit-quote.mts';
import { prelude, receiptRoute } from './guard-ungated-commit-receipts.mts';
import { transcriptScan } from './guard-ungated-commit-scan.mts';

// The words in quote marks on a line, or null: no line, no quote, or a line still PENDING.
function quotedOf(line: string | null): string | null {
  if (line === null || PENDING.test(line)) return null;
  const m = QUOTED.exec(line);
  return m ? (m[1] ?? m[2] ?? m[3] ?? m[4] ?? '').trim() : null;
}

const shownQuote = (words: string): string => JSON.stringify(words).slice(0, SHOWN_QUOTE);
const userTyped = (ctx: UngatedCommitContext, receipt: Receipt, quote: string): boolean => quoteTyped(ctx, quote, transcriptScan(ctx), receipt.gate);

// The user's waiver of what one line records, one test for the format and the findings: their own quoted English waiver, or the label they picked.
export function lineWaived(ctx: UngatedCommitContext, receipt: Receipt, line: string | null): boolean {
  const quote = quotedOf(line);
  if (quote) return WAIVER_WORDS.test(quote) && !foreignQuote(quote) && !isOwnOptionLabel(ctx, quote) && userTyped(ctx, receipt, quote);
  const picked = answeredWaiver(ctx, line);
  return picked !== null && !picked.problem;
}

// A WAIVED receipt: the user's own sentence on that line, or the label they picked.
export function judgeWaiver(ctx: UngatedCommitContext, receipt: Receipt): ReceiptWord {
  const { first } = receipt;
  const quote = quotedOf(first);
  if (!quote) {
    const picked = answeredWaiver(ctx, first);
    if (picked) return { answered: ANSWERED_WORDS.exec(first)?.[1] ?? '', problem: picked.problem || null };
  }
  let problem: string | null = null;
  if (!quote) problem = 'the WAIVED line carries no quoted words - a waiver is the user\'s own sentence, in quotes, on that line, or `answered: <the label they picked>`';
  else if (foreignQuote(quote)) problem = `the WAIVED quote (${shownQuote(quote)}) is not in English${FOREIGN_HINT}`;
  // Any quote passed (audit 2026-10-08: `WAIVED - "what time is it?"` exit 0), the hole the authorized: clause closed.
  // A waiver names the review it skips; a plain 'commit it' is an instruction to commit, never a waiver
  // (habits-commit-checkpoint), and an option label this run wrote is the model's sentence, not the user's.
  else if (!WAIVER_WORDS.test(quote)) problem = `the WAIVED quote (${shownQuote(quote)}) waives nothing - a waiver is the user's own words skipping the review ('skip the review', 'just push', 'commit it without the check'); an instruction to commit is no waiver`;
  else if (isOwnOptionLabel(ctx, quote)) problem = 'the WAIVED quote is character-identical to an option label THIS run wrote - that is the model\'s sentence, not the user\'s waiver';
  else if (!userTyped(ctx, receipt, quote)) problem = `the WAIVED quote was not found in the user's messages (${shownQuote(quote)}) - quote the user's own words as typed, or ask and write \`WAIVED - answered: <the label they picked>\``;
  // O9 (burn-down 2026-11-04): a session whose reviews ran unseen went round the waiver words alone; name the route.
  const unseen = problem && receipt.forCommit ? transcriptScan(ctx).unprovenFindings : [];
  if (problem && unseen.length) problem += `. ${unseen.join(', ')} ran in this session but no result line reached the transcript - print ${unseen.length > 1 ? 'each report' : 'its report'} as text, or ${receiptRoute(unseen.length)}`;
  return quote ? { quote, problem } : { problem };
}

// A VERIFIED receipt's word: its authorized: quote, else its answered: pick.
export function judgeConsent(ctx: UngatedCommitContext, receipt: Receipt): ReceiptWord {
  const quote = quotedOf(receipt.field('authorized'));
  if (quote) return { quote, problem: quoteRefusal(ctx, receipt, quote) };
  const label = receipt.field('answered') || receipt.field('answer');
  if (label) return { answered: label, problem: pickRefusal(ctx, receipt, label) };
  return { problem: 'no authorized: line carrying the user\'s quoted words, and no answered: line naming the option they picked' };
}

// The branches this command deletes on a remote, or null where the command is anything but that deletion (deletionAlone),
// or where a deleted name is no branch this clone has seen on that remote.
function deletedBranches(ctx: UngatedCommitContext): string[] | null {
  const act = ctx.publishMatch;
  if (!act || !act.git || act.hidden || ctx.chainedPublish.length || ctx.createsPr || ctx.createsRelease || !deletionAlone(ctx, act.call)) return null;
  const out: string[] = [];
  for (const push of ctx.calls.filter((c) => c.sub === 'push')) {
    const argv = (push.argv || []).map(String);
    if (push.opaque || push.xargs || push.config.length || push.configEnv.length || argv.some((a) => a.startsWith('-') && !DELETE_PUSH_FLAG.test(a))) return null;
    const [remote, ...specs] = argv.filter((a) => !a.startsWith('-'));
    const flagged = argv.some((a) => DELETE_FLAG.test(a));
    // 'origin' alone: the words cannot say which of two remotes is meant
    if (remote !== 'origin' || !specs.length || (!flagged && !specs.every((spec) => spec.startsWith(':')))) return null;
    for (const spec of specs) {
      const name = spec.replace(/^:/, '').replace(/^refs\/heads\//, '');
      if (!PLAIN_REF.test(name) || !hasRef(ctx, push, `refs/remotes/${remote}/${name}`)) return null;
      out.push(name);
    }
  }
  return out.length ? out : null;
}

// a push that deletes a branch on the remote, by its flag or an empty source
const deletes = (c: Call): boolean => c.sub === 'push' && (c.argv || []).map(String).some((a) => DELETE_FLAG.test(a) || a.startsWith(':'));

// Git's exit 1 alone says the ref is not there; every other failure, and an exit 0 that prints nothing, throws, and the
// deletion is refused. Accepted limit: git exits 1 on a corrupt local ref file too.
function hasRef(ctx: UngatedCommitContext, push: Call, ref: string): boolean {
  let printed: string;
  try { printed = readGitText(ctx, ['rev-parse', '--verify', '--quiet', ref], { cwd: ctx.callDir(push) }).trim(); } catch (e) {
    if ((e as { status?: number }).status === 1) return false;
    throw e;
  }
  if (!printed) throw new Error(`git printed nothing for ${ref}`);
  return true;
}

// The branches on origin that are no main line: 'the remote branch' with no name stands only where there is one.
const sideBranches = (ctx: UngatedCommitContext, push: Call): string[] => readGitText(ctx, ['for-each-ref', '--format=%(refname)', ORIGIN_REFS], { cwd: ctx.callDir(push) })
  .split('\n').map((ref) => ref.trim().slice(ORIGIN_REFS.length)).filter((name) => name && name !== HEAD && !KEPT_BRANCH.test(name));

// 'delete the remote branch' and 'delete the <name> branch' hold no publish verb. They are the word for a push that only
// deletes that branch, where the quote is the whole of the newest typed message, no picked answer since keeps the branch,
// and the remote branch is the one meant: the message says so, or no local branch of the name stands without an upstream.
// A main line is never opened. 'name' where the message names no branch and origin holds more than one it could mean,
// 'alone' where the command does more than delete.
function deletionAsked(ctx: UngatedCommitContext, quote: string): 'yes' | 'name' | 'alone' | 'no' {
  const scan = transcriptScan(ctx);
  const turn = scan.typedRaw.findLast((t) => !t.notice);
  if (!turn || turn.unread || turn.rejected || matchKey(turn.text) !== matchKey(quote)) return 'no';
  const asked = DELETE_ASK.exec(turn.text.trim())?.groups;
  if (!asked || (asked['end'] === '?' && !asked['ask'])) return 'no';
  const since = turn.ts || Infinity;
  if (scan.answers.some((a) => a.user && a.ts > since && a.labels.some((label) => KEEP_PICK.test(label)))) return 'no';
  if (ctx.calls.some(deletes) && !deletionAlone(ctx, ctx.publishMatch?.call)) return 'alone';
  try {
    const deleted = deletedBranches(ctx);
    if (!deleted || deleted.some((branch) => KEPT_BRANCH.test(branch))) return 'no';
    const push = ctx.publishMatch?.call as Call;
    const name = (asked['after'] || asked['before'] || asked['only'] || '').replace(/^origin\//, '');
    if (!name) return deleted.length === 1 && sideBranches(ctx, push).join() === deleted[0] ? 'yes' : 'name';
    if (deleted.some((branch) => branch !== name)) return 'no';
    return asked['far'] || asked['where'] || !hasRef(ctx, push, `refs/heads/${name}`) || hasRef(ctx, push, `${name}@{upstream}`) ? 'yes' : 'no';
  } catch (e) {
    if (ctx.gitTimedOut(e)) throw e;
    return 'no';
  }
}

// The typed `auto-run on away` is the user's word for local commits, as its [mode] line says. It is proven from the vouched mode file, so
// it holds in a new session with no typed row. Every read that fails leaves the commit blocked.
function awayRefusal(ctx: UngatedCommitContext, quote: string): string | null {
  let typed: string | undefined;
  try { typed = prelude().typedPresence?.(ctx.payload); } catch { typed = ''; }
  if (typed !== 'away') return `the authorized: quote (${shownQuote(quote)}) counts only while auto-run on away stands as the user typed it`;
  // the word opens `git commit` alone: a call the reader cannot read may be any git call, and a publish beside it is its own act
  if (ctx.commitMatch?.opaque || ctx.publishMatch || ctx.createsPr || ctx.createsRelease || ctx.chainedPublish?.length || ctx.calls.some((c) => c.opaque || c.sub === 'push'))
    return 'auto-run on away covers git commit alone - run the commit in its own command, with nothing that publishes beside it';
  if (amendsPushed(ctx)) return 'auto-run on away covers no amend of a pushed commit - make a new commit';
  return commitHeld(ctx) ? `the authorized: quote (${shownQuote(quote)}) was taken back by a newer answer of the user - ask again before the commit` : null;
}

// Does the command amend a commit a remote holds? HEAD is read before the command runs, so a git call beside the amend that may move HEAD
// counts as one, and so does a read that fails or times out.
function amendsPushed(ctx: UngatedCommitContext): boolean {
  const amends = ctx.calls.filter((c) => c.sub === 'commit' && commitArgs(c.argv).flags.has('--amend'));
  if (!amends.length) return false;
  if (ctx.calls.some((c) => c.sub !== 'commit' && c.sub !== 'add' && !GIT_READS.has(c.sub))) return true;
  try {
    return amends.some((call) => readGitText(ctx, ['branch', '-r', '--contains', 'HEAD'], { cwd: ctx.callDir(call) }).trim() !== '');
  } catch { return true; }
}

// Why the authorized: quote is no consent to this act, or null where it is.
function quoteRefusal(ctx: UngatedCommitContext, receipt: Receipt, quote: string): string | null {
  const { gate, forPush } = receipt;
  if (!forPush && AWAY_WORDS.test(quote)) return awayRefusal(ctx, quote);
  const deletion = forPush ? deletionAsked(ctx, quote) : 'no';
  if (deletion === 'yes') return null;
  if (deletion === 'name') return `the authorized: quote (${shownQuote(quote)}) does not say which branch - origin holds more than one it could mean, so ask the user to name the branch`;
  const madeHint = forPush && MADE_PR.test(quote)
    ? ' - \'make a PR\' counts only where the whole message asks for it: ask the user to say \'open the PR\'' : '';
  if (!consentIn(quote, gate)) {
    if (deletion === 'alone') return `the authorized: quote (${shownQuote(quote)}) asks for a deletion, so the deletion must stand alone - run the push that deletes as the whole command, then the rest`;
    if (quote.length > CONSENT_QUOTE_CAP) return `the authorized: quote runs past ${CONSENT_QUOTE_CAP} characters - a consent is the user's own answer, quoted; this is no answer`;
    if (foreignQuote(quote)) return `the authorized: quote (${shownQuote(quote)}) is not in English${FOREIGN_HINT}`;
    const verbs = forPush
      ? "publish verb left standing (push, merge, release, ship) and opens no pull request - a commit-only answer ('commit it') consents to no push, and a generic yes counts only when no commit-only act is named"
      : 'commit verb left standing (commit, land, or a publish that takes the commit with it)';
    return `the authorized: quote (${shownQuote(quote)}) carries no ${verbs} - a negation, a stop, a deferral or 'myself' in its clause refuses the verb; it records the user saying something, not the user asking for THIS act${forPush && PREPARED_PR.test(quote) ? ` - ${PREPARE_HINT}` : ''}${madeHint}${answerHint(ctx)}`;
  }
  if (isOwnOptionLabel(ctx, quote)) {
    return `the authorized: quote is character-identical to an option label THIS run wrote - that is the model's sentence, not the user's. Consent given by picking an option is spelled \`answered: <the chosen label>\` instead${answerHint(ctx)}`;
  }
  if (!userTyped(ctx, receipt, quote)) {
    if (typedElsewhere(ctx, transcriptScan(ctx).answers, gate, (text) => quoteTyped(ctx, quote, { typedRaw: [{ text, ts: 0 }], answers: [] }, gate))) return `the authorized: quote (${shownQuote(quote)}) is the user's answer to a question that did not ask about this act - ask with AskUserQuestion whether to ${forPush ? 'push' : 'commit'}, then write \`answered: <the chosen label>\``;
    if (cutApproval(transcriptScan(ctx), quote, gate)) return `the authorized: quote (${shownQuote(quote)}) is cut from a longer message - words like these approve the act only as the whole message, and this one does not: ask the user with AskUserQuestion, then write \`answered: <the chosen label>\``;
    const only = typedStart(transcriptScan(ctx), quote);
    // the advice names a quote only where that quote would pass here
    const passing = only && consentIn(only, gate) && !isOwnOptionLabel(ctx, only) && userTyped(ctx, receipt, only) && (!forPush || cutFromConsent(ctx, only, PUSH_GATE));
    return `the authorized: quote (${shownQuote(quote)}) is not in any message the user typed - ${passing ? `the user typed only "${only}" - write authorized: "${only}" and put the question on the VERIFIED line`
      : only ? 'the words the user did type ask for no such act - ask the user with AskUserQuestion' : 'quote the user\'s own words, or ask'}${madeHint}`;
  }
  // a quote that pushes is read in the message it is cut from, so a cut can leave no refusal behind
  if (forPush && !cutFromConsent(ctx, quote, PUSH_GATE)) {
    return `the authorized: quote (${shownQuote(quote)}) is cut from a message that, read whole, does not ask for this push - ask the user with AskUserQuestion, then write \`answered: <the chosen label>\`${madeHint}`;
  }
  // older words stand only until the user says no to the act, as with an `answered:` pick
  if (quoteTakenBack(ctx, gate)) return `the authorized: quote (${shownQuote(quote)}) was taken back by a newer answer of the user - ask again before the commit`;
  return null;
}

// Was this approval in words typed, but inside a message that does not give it as a whole?
function cutApproval(scan: Scan, quote: string, gate: string | undefined): boolean {
  if (!wordsOnly(quote, gate)) return false;
  const key = matchKey(quote).toLowerCase();
  return scan.typedRaw.some((t) => !t.notice && !t.unread && matchKey(t.text).toLowerCase().includes(key) && !allowsAct(t.text, gate));
}

// The typed message a quote starts with whole, where the rest of the quote is a note added inside the marks: one line,
// cut at a word within SHOWN_QUOTE characters. '' where no typed message starts it.
function typedStart(scan: Scan, quote: string): string {
  const key = matchKey(quote).toLowerCase();
  const said = scan.typedRaw.findLast((t) => {
    const own = t.notice || t.unread ? '' : matchKey(t.text).toLowerCase();
    return own !== '' && key.startsWith(`${own} `);
  });
  if (!said) return '';
  const line = said.text.replace(/\s+/g, ' ').trim();
  return line.length <= SHOWN_QUOTE ? line : line.slice(0, SHOWN_QUOTE + 1).replace(/\s+\S*$/, '').slice(0, SHOWN_QUOTE);
}

// Why the answered: pick is no consent to this act, or null where it is.
function pickRefusal(ctx: UngatedCommitContext, receipt: Receipt, label: string): string | null {
  if (!label.replace(OPTION_NUMBER, '').replace(QUOTE_MARKS, '').trim()) return `the answered: line names no option${answerHint(ctx)}`;
  const { asked, at, takenBack } = pickedAt(ctx, label, receipt.gate);
  if (!asked) return noAskProblem(ctx, 'pick', label);
  const picked = `the picked option (${shownQuote(label)})`;
  if (!at && !pickRouteLoads()) return `${picked} could not be read: ${PICK_ROUTE_FILE} could not be loaded beside this hook - run /alfred-code:update, or quote the user's typed words`;
  if (!at) {
    const act = receipt.forPush ? 'push' : 'commit';
    // A label in another language names no act the reader knows ('Jetzt committen'): the cause and the way out are said.
    const english = ENGLISH_ACT.test(label) && !foreignQuote(label) ? ''
      : ` - the gate reads English only, so put an English act word in the label, in Latin letters alone, as in '${act === 'push' ? 'Push now - Jetzt pushen' : 'Commit now - Jetzt committen'}'`;
    return takenBack ? `${picked} was taken back by a newer answer or message of the user - ask again before the ${act}`
      : `${picked} was not a yes to this ${act} - ask again with an option that names the ${act}, or quote the user's typed words${english}`;
  }
  return changedBehindPick(ctx, receipt, label, at);
}

// A commit ask answered before any review ran consented on 'suite and format pass' alone, the review then running
// behind the answer (audit 2026-10-10, session 5e550044). It stands while the commit is the diff the user approved: no
// file it takes in changed after the answer, so the review found nothing to fix. A file changed after it - a review
// fix - asks again (feedback 2026-12-07: a publish the user had approved asked again for its commit after a clean
// review). Judged only when the answer and a review are both in the transcript; a review before the answer passes.
function changedBehindPick(ctx: UngatedCommitContext, receipt: Receipt, label: string, at: number): string | null {
  const reviews = transcriptScan(ctx).reviews.filter((ts) => ts > 0);
  if (!reviews.length || reviews.some((ts) => ts <= at)) return null;
  const answeredFirst = `the answered: ask (${label.slice(0, SHOWN_QUOTE)}) was answered before any review ran in this session, and`;
  let changed: string[];
  try { changed = changedSince(ctx, at, receipt.forPush); } catch (e) {
    // A timeout refuses the act through the caller. Any other failure - an unborn HEAD, no repo, a read past its buffer - leaves
    // the receipt's pick unmeasured, and an unmeasured pick is no consent to the act: refuse it, never let the throw end the hook.
    if (ctx.gitTimedOut(e)) throw e;
    return `${answeredFirst} the files changed since it could not be read here (no commit to measure from, or git failed) - ask again, naming what changed since the user's pick`;
  }
  return changed.length ? `${answeredFirst} ${changed.slice(0, 3).join(', ')} changed after it - ask again, naming what changed since the user's pick` : null;
}
