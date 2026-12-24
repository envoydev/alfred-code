// guard-ungated-commit-receipts.mts - the consent, review-proof and receipt patterns, the commit-argument readers and the pure helpers beside them.
// A part of guard-ungated-commit-command.mts: each name was a const or function of its main that used no local of main, moved here whole. It loads once beside it.
import path from 'node:path';
import { createRequire } from 'node:module';
import type { ActSlices, Answer, Call, Cmd, Prelude, RedirTarget, Scan, TurnView } from './guard-ungated-commit-types.mts';
const require = createRequire(import.meta.url);
// A push's dry run, only when git certainly reads its words as one (forge.mts pushDryRun: `-on` is a push option, an
// abbreviation or a shell expansion reads as a real push); without forge.mts every push is gated.
export const pushDry = (argv: string[]) => { try { return (require('./forge.mts') as typeof import('./forge.mts')).pushDryRun(argv); } catch { return false; } };
export const pushPlain = (argv: string[]) => { try { return (require('./forge.mts') as typeof import('./forge.mts')).pushPlain(argv); } catch { return false; } };
export const LOOP_WORDS = new Set(['for', 'while', 'until', 'select', 'coproc']);
// B7 (session audit 2026-11-27): a substitution whose whole body is one git read - `$(git diff --name-only)`, `$(git ls-files)`,
// `$(git status --porcelain)` - only prints text for the command around it, so it is no hidden publish. A plain test of the
// body, never a shell reader: it starts with `git` and a read subcommand, and holds no separator, redirect, nesting or
// `--output`, so `$(git log; git push)` and `$(git diff | xargs git push)` stay gated.
export const GIT_READ_SUBSTITUTION = /^git\s+(?:log|show|rev-parse|describe|diff|status|ls-files|branch\s+--show-current|config\s+--get)(?=\s|$)[^;&|<>`\n()]*$/;
export const GIT_OUTPUT_OPTION = /(?:^|\s)--output(?:[=\s]|$)/;
export const gitReadSubstitution = (text: unknown) => {
  const body = String(text).trim();
  return GIT_READ_SUBSTITUTION.test(body) && !GIT_OUTPUT_OPTION.test(body);
};
// The git subcommands that only read - no ref, config or index write - so a command made only of them may run before a push
// the gate lets out ungated (audit 2026-10-08: `git status && git push` on a level branch moves nothing): a literal call
// with no prefix, no call-level setting or other checkout, no `--output` and no redirect but a dup or /dev/null.
export const GIT_READS = new Set((['status', 'log', 'diff', 'show', 'rev-parse', 'ls-files', 'describe', 'shortlog', 'rev-list', 'cat-file', 'show-ref', 'for-each-ref', 'blame'] as Array<string | null | undefined>));
export const plainCall = (x: Call) => !x.opaque && !x.xargs && !x.dirs.length && !x.config.length && !x.configEnv.length && !x.gitDir && !x.workTree;
export const targetText = (t: RedirTarget | null | undefined) => (t && t.src ? t.src.slice(t.s, t.e) : '');
export const MERGE_TEXT_TOOLS = new Set(['cat', 'echo', 'printf']);
export const MERGE_PIPE_TOOLS = new Set(['tail', 'head', 'cat', 'grep', 'wc']);
// A text tool or filter beside a merge writes nothing only when every redirect it carries reads, duplicates a stream or
// goes to /dev/null: `cat x > .git/HEAD` in its words or after it in its pipe moves the branch gh reads (the eighth
// review's retry).
export const writesNothing = (k: Cmd) => (k.redirs || []).every((r) => (/^[<>]&$/.test(r.op) ? /^(\d+|-)$/.test(targetText(r.target))
  : r.op === '<' || r.op === '<<' || r.op === '<<-' || r.op === '<<<' || targetText(r.target) === '/dev/null'));
// `git commit`'s own argv: the options whose value is the next word (short letters, long names -
// a long one may be cut to a unique prefix, as git's parser allows), the flags this scan reads, and
// the paths it names, with or without `--`. `-u` and `-S` take an attached value only.
export const COMMIT_VALUE_SHORT = 'mFCct';
export const COMMIT_VALUE_LONG = ['message', 'file', 'author', 'date', 'cleanup', 'fixup', 'squash', 'template', 'reuse-message', 'reedit-message', 'trailer', 'pathspec-from-file'];
export const COMMIT_FLAGS = ['all', 'only', 'include', 'dry-run', 'interactive', 'amend'];
export function commitArgs(args: string[]) {
  const known = [...COMMIT_VALUE_LONG, ...COMMIT_FLAGS];
  const flags: Set<string> = new Set();
  const paths: string[] = [];
  let rest = false;
  for (let i = 0; i < args.length; i++) {
    const a = args[i] ?? '';
    if (rest) { paths.push(a); continue; }
    if (a === '--') { rest = true; continue; }
    if (a.startsWith('--')) {
      const eq = a.indexOf('=');
      const typed = eq < 0 ? a.slice(2) : a.slice(2, eq);
      const hits = known.filter((n) => n.startsWith(typed));
      const name = known.includes(typed) ? typed : (typed && hits.length === 1 ? hits[0] ?? typed : typed);
      flags.add(`--${name}`);
      if (eq < 0 && COMMIT_VALUE_LONG.includes(name)) i++;
      continue;
    }
    if (a.length > 1 && a.startsWith('-')) {
      for (let k = 1; k < a.length; k++) {
        flags.add(`-${a[k]}`);
        if (COMMIT_VALUE_SHORT.includes((a[k] as string))) { if (k === a.length - 1) i++; break; }
        if ('uS'.includes((a[k] as string))) break;
      }
      continue;
    }
    paths.push(a);
  }
  return { flags, paths };
}
// A git server's own commit tool (`git_commit {repo_path, message}`) commits the index of the repo it names, and it passed
// with nothing judged while the shell's `git commit` asked (hooks audit 2026-11-29 B10-RG1): it is judged as a plain
// `git commit` run in that repo. One naming no repo is left to forge.mts, which asks about it as a forge call it cannot read.
export const MCP_COMMIT_TOOL = /^mcp__.+__git_commit$/;
export const MCP_REPO_KEYS = Object.freeze(['repo_path', 'repoPath', 'path']);
export function mcpCommitCall(input: Record<string, unknown> | null | undefined) {
  const named = input && typeof input === 'object' ? MCP_REPO_KEYS.map((key) => input[key]).find((dir) => typeof dir === 'string' && dir.trim()) : null;
  return named ? { at: 0, stop: 0, sub: 'commit', argv: [], dirs: [named], config: [], configEnv: [], gitDir: null, workTree: null, opaque: false, xargs: false } : null;
}
// The verb a publish block names (B7): a fixed word for the act, picked by what made it a publish.
export const PUBLISH_VERB = Object.freeze({
  push: 'git push', unreadGit: 'a git call that may push', openRequest: 'open a change request', other: 'publish',
  merge: 'merge', branch: 'branch write', release: 'release',
});
export const HISTORY_MOVER = new Set((['commit', 'merge', 'cherry-pick', 'am', 'rebase', 'revert', 'pull', 'reset'] as Array<string | null>));
export const MANIFESTS = ['package.json', 'pom.xml', 'go.mod', 'Cargo.toml', 'pyproject.toml', 'build.gradle', 'build.gradle.kts'];
export const MAX_RECEIPT_AGE_MS = 2 * 60 * 60 * 1000; // 2h - the gate runs right before the act; re-stamping is one Write
// The RECEIPT CONTRACT. Every clause here was bought with a receipt that passed the gate and
// recorded nothing: `authorized: "what time is it?"` exit 0, `authorized: ""` exit 0 - the only
// discriminator the first version applied was the presence of a quote character.
//   auth   - the quoted span must be non-empty AND carry a consent verb. A question, a filename or
//            an empty pair of quotes is not somebody asking for this commit.
//   label  - a span CHARACTER-IDENTICAL to an option label in this transcript is the MODEL's own
//            words, not the user's (measured: `authorized: "Commit now (Recommended)"`, marker and
//            all, prescribed by a skill while the denial text demanded 'their words, verbatim').
//            Consent given by picking an option has its own spelling: `answered: <label>`.
//   head   - the review covered a TREE. Without the sha, a receipt written before three more edits
//            landed still reads as this diff's review.
//   spec   - and it covered a SET of files: one measured receipt asserted a review of a 17-file diff
//            in which 9 files had been read.
//   probe  - a VERIFIED line that names a review must carry its live-probe result: one receipt
//            asserted a passing review with no build/test output and no probe at all. Spelled
//            case-insensitively with an optional hyphen or space - `live probe = ...` is conformant.
//   scope  - and a PUSH whose probe ran something must say what it covered: `workspace` (or the
//            project list it ran). One project's narrow test run passed both gates once, CI broke
//            right after the push, and 6.4M tokens of triage followed. Required only when the
//            commit set going out touches more than one identifiable project - a docs-only or
//            single-project push names nothing extra.
//   security- a VERIFIED line that claims a security review must carry a `security:` line naming
//            the categories checked (auth, secrets, injection, data-access, ...) - the honesty rule
//            alfred-security.md sets. Twice measured: a receipt read 'inline security review (0
//            findings)' with zero category text anywhere in the turn.
//   carried- a stamp minted from a carried resume block says so, or the freshness check is
//            silently satisfied by a re-mint of a 9h30m-old answer.
// A PENDING draft placeholder matches the bare prefix, so the prefix alone is never the test
// (measured: a PENDING draft sat gate-passing for ~2 minutes).
export const CONSENT_VERB = /\b(commit|commits|committing|push|pushes|pushing|land|lands|landing|ship|ships|shipping|merge|merges|merging|publish|publishes|publishing|release|releases|releasing|go ahead|do it|approve[ds]?|yes)\b/i;
// A WAIVED quote names the review it skips (audit 2026-10-08): skip / waive, without or no review / check / tests, 'just
// <act>', 'anyway', 'as is'.
export const WAIVER_WORDS = /\b(?:skip|skips|skipping|skipped|waive[sd]?|waiving|anyway|regardless|as[\s-]is|without\s+(?:the\s+|a\s+|any\s+)?(?:review|check|verification|verify|tests?|testing|probe)|no\s+(?:review|check|verification|tests?|probe)|(?:don'?t|do\s+not|no\s+need\s+to)\s+(?:review|check|verify|test)|just\s+(?:commit|push|merge|ship|land|publish|release|do\s+it|go))\b/i;
// Opening a pull request asks for the publish under it (2.1.6 H3): the checkpoint skill fires on 'open the PR', and the
// user's own words were refused as consent. The verb and the PR noun count only together - a bare 'PR' or 'look at the
// PR' asks for nothing - and only as an ask (review m1 / m2): the verb opens, creates, raises or submits the PR ('make'
// and 'file' edit one), 'up' may follow it and one word may sit before the noun ('open up a draft PR'), no question or
// negation leads it ('did you', 'never'), and the noun is not followed by what is ABOUT the PR (its description,
// template, comment, review, title, body, link or page) or by 'in the browser'.
// 'produce' and 'make' ask too (a user's 'produce a PR' was refused for seven hours), in one closed shape (madePrAsk).
// 'prepare a PR' asks for its text alone.
const PR_NOUN = String.raw`(?:PR|pull[\s-]?request)s?\b`;
const PR_OPENED_VERBS = String.raw`(?:open|opens|opening|create|creates|creating|raise|raises|raising|submit|submits|submitting)(?:\s+up)?\s+(?:(?:a|an|the)\s+)?(?:[\w-]+\s+)?${PR_NOUN}(?!\s+(?:description|template|comment|review|title|body|link|page)s?\b|\s+in\s+(?:the\s+)?browser\b)`;
const PR_SIZING = String.raw`(?:smaller|shorter|bigger|longer|larger|easier|clearer|better|simpler|tidier|more|less|readable|reviewable|ready|green|pass)`;
const PR_ARTICLE = String.raw`(?:(?:a|an|the)\s+)?`;
export const CONSENT_PR = new RegExp(String.raw`(?<!\b(?:did|didn't|do|does|don't|never|not|no)\s+(?:you\s+|we\s+|i\s+)?)\b(?:${PR_OPENED_VERBS})`, 'i');
// The made pull request: one closed shape the WHOLE message holds, never a pattern searched for in running text. One sentence
// is the request (a filler word or 'can you' may lead it), alone or behind one short imperative clause, with a listed tail
// behind the noun; every other sentence is filler. A comma, a colon, a quote, an indented or quoted line, a letter of
// another script, or a question other than 'can you ...?' leaves the shape.
// The request, with what asks it as a question ('can you') and the object of the clause it may stand behind.
const MADE_PR_SHAPE = new RegExp(String.raw`^(?:(?:ok|okay|yes|please|now|then|great)[ \t]+){0,3}((?:can|could)[ \t]+you[ \t]+(?:please[ \t]+)?)?`
  + String.raw`(?:(?:commit|push|stage|add|fix|finish|update)(?![\w-])((?:[ \t]+[\w./-]+){0,4})[ \t]+and[ \t]+(?:then[ \t]+)?)?`
  + String.raw`(?:make|produce)[ \t]+(?:(?:a|an|the)[ \t]+)?(?:pr|pull[ -]request)`
  + String.raw`(?:[ \t]+(?:about (?:it|this)|for (?:it|this|these changes|this branch)|with (?:these changes|it)|please|now|(?:to|into|against)[ \t]+(?!(?:the|a|an|be|review)(?![\w-]))[\w./-]+))*[ \t]*$`, 'i');
// what that object never holds: another act, a second purpose, a condition or a negation
const MADE_OBJECT_STOP = /(?<![\w-])(?:(?:commit|push|merge|release|deploy|publish)\w*|prs?|for|to|that|which|who|so|how|if|when|once|after|before|unless|until|not|no|never|or|dont)(?!\w)/i;
const FILLER_WORD = '(?:ok|okay|yes|great|thanks|thank you|perfect|looks good|nice|please)';
const MADE_FILLER = new RegExp(`^(?:${FILLER_WORD}(?:[ ,]+|$))+$`, 'i');
// a block the editor adds beside a message is no text of the user's
const IDE_BLOCK = /<(ide_opened_file|ide_selection)>[\s\S]*?<\/\1>/g;
const NOT_PLAIN = /["'`:~\u2018\u2019\u201c\u201d]|(?![\x00-\x7f])\p{L}|^[ \t]*>|^(?: {2}|\t)[ \t]*\S/mu;
// sentence ends, line ends, and a comma beside a filler word ('ok, make a PR', 'make a PR, please')
const MADE_SPLIT = new RegExp(String.raw`((?:[.!?]+(?=\s|$)|\n|(?<=(?:^|[.!?,\n])[ \t]*${FILLER_WORD}),|,(?=[ \t]*${FILLER_WORD}[ \t]*(?:[.!?]|$)))+)`, 'im');
// a message past this holds more than a request and its filler
const MADE_CAP = 400;
const SENTENCE_PARTS = /((?:[!?\n]|\.{2,}|\.(?![\p{L}\\/]))+)/u;
export function madePrAsk(text: string): boolean {
  const own = text.includes('<ide_') ? text.replace(IDE_BLOCK, '\n') : text;
  if (own.length > MADE_CAP || NOT_PLAIN.test(own)) return false;
  const parts = own.split(MADE_SPLIT);
  let requests = 0;
  for (let i = 0; i < parts.length; i += 2) {
    const sentence = (parts[i] as string).trim();
    const asked = (parts[i + 1] || '').includes('?');
    if (!sentence) { if (asked) return false; continue; }
    const request = MADE_PR_SHAPE.exec(sentence);
    if (request && (!asked || request[1]) && !MADE_OBJECT_STOP.test(request[2] || '')) requests++;
    else if (asked || !MADE_FILLER.test(sentence)) return false;
  }
  return requests === 1;
}
// A typed turn past twice this is judged for a consent at its head and its tail alone, a whole sentence at either; a refusal
// is read through the whole of it. What the middle holds consents to nothing.
export const CONSENT_WINDOW = 20000;
export const inWindow = (total: number, at: number, length: number) => total <= 2 * CONSENT_WINDOW || at + length <= CONSENT_WINDOW || at >= total - CONSENT_WINDOW;
// The pull request refused: 'do not produce a PR', 'make no PR'. It takes the push's consent, never the commit's.
export const PR_REFUSED = new RegExp(String.raw`\b(?:not|never|don'?t)\s+(?:open|create|raise|submit|produce|make)(?:\s+up)?\s+(?:(?:a|an|the|any)\s+)?(?:[\w-]+\s+)?${PR_NOUN}(?![^.!?;,:\n]*\b${PR_SIZING}\b|\s+(?:description|template|comment|review|title|body|link|page)s?\b)|\b(?:open|create|raise|submit|produce|make)(?:\s+up)?\s+no\s+(?:[\w-]+\s+)?${PR_NOUN}`, 'i');
export const PREPARED_PR = new RegExp(String.raw`\bprepar(?:e|es|ing)\s+${PR_ARTICLE}(?:[\w-]+\s+)?${PR_NOUN}`, 'i');
export const PREPARE_HINT = 'preparing a pull request asks for its text, not the publish - to open the gate, say \'open the PR\'';
// A quote is read to its OWN closing mark: an apostrophe inside double quotes ("let's open a PR", "don't push") is text,
// not the end (review re-verify N3). Consent is then read per CLAUSE and per GATE (re-verify 2 R2-M3: a deferral
// anywhere refused 'commit now, push later', a clause ran across ' - ' and 'but', and 'push is not needed', 'stop
// committing', 'why did you push?' and 'hold the commit' read as consent):
//   - a clause ends at . ! ? ; , :, a spaced dash, or 'but / then';
//   - positive idioms are blanked first ('don't forget to', 'no need to', 'no problem', 'never mind');
//   - a consent verb is refused by a negation before it in its clause, 'stop / hold / wait with' right before it, a
//     negation right after it ('is not needed'), a deferral in its own clause ('later', 'tomorrow', 'after I'), a next
//     clause that only answers no ('open a PR? not yet'), or the user keeping the act ('I will push it myself');
//   - a verb after an article or a possessive is a noun ('the commit message') unless an act verb leads it ('do the
//     commit'), a noun followed by a state is a statement ('commit is broken'), a why / who / 'did you' clause asks
//     nothing;
//   - a bare answer word closing the verb's clause refuses it ('commit yes, push no' - re-verify 3 R3-M1);
//   - a publish conditioned on CI ('push after CI', 'when CI is green') consents to nothing now: CI runs on the push;
//   - a refused verb of the gate's OWN class refuses that gate ('commit it, don't push' opens the commit, not the
//     push);
//   - each gate consents on its OWN act (re-verify 3 R3-M1: 'commit it' in a PUSH-GATE receipt published): the
//     COMMIT-GATE on any act verb left standing (a push takes the commit with it), the PUSH-GATE on a publish verb or
//     a PR opened, and a generic yes ('go ahead', 'yes') counts for a gate only when the quote names no act
//     of the other class ('go ahead and commit' consents to no push);
//   - a quote past 1,000 characters is no answer (R3-m10), and each clause is found by a binary search over the
//     sorted clause bounds, so the reader stays linear in the quote;
//   - ENGLISH ONLY (deep hooks review 2026-10-16, the user's ruling): a quote holding any letter outside ASCII is no
//     consent - the Ukrainian lists it replaced read 'committed it, don't push' and 'I committed the changes, check them'
//     (written in Ukrainian) as consent. A picked option is `answered: <label>`, and its label is read in English too: the
//     refusal of one with no English act word says so and how to word it ('Commit now - Jetzt committen'). A foreign label
//     never counts by itself, since 'Nicht committen' cannot be told from a yes (branch review G1).
export const QUOTED = /"([^"\n]*)"|“([^”\n]*)”|'([^'\n]*)'|‘([^’\n]*)’/;
export const CLAUSE_END = /[!?;,:]|\.(?![\\/])|\s[-\u2013\u2014]\s|\s(?:but|then)\s/gi;
export const POSITIVE_IDIOM = /\b(?:don'?t forget(?: to)?|no (?:need|problem|issues?|worries|rush)(?: to \w+)?|never mind|not sure [^,.;]*? but|(?:i )?don'?t mind)\b/gi;
export const NEGATION_BEFORE = /\b(?:not|no|never|don'?t|doesn'?t|didn'?t|won'?t|shouldn'?t|can'?t|cannot|without)\b/i;
export const STOP_BEFORE = /\b(?:stop|quit|hold off(?: on)?|hold|wait with|wait on)\s+(?:(?:the|with the)\s+)?$/i;
export const BARE_NO_AFTER = /^[^\p{L}\p{N}]*(?:no|nope)[^\p{L}\p{N}]*$/iu;
export const NEGATION_AFTER = /^[^\p{L}\p{N}]*(?:[\p{L}'-]+\s+){0,2}?(?:is(?:n'?t| not)|are(?:n'?t| not)|was(?:n'?t| not)|not (?:needed|necessary|required|now|yet|today)|would be a mistake)(?!\p{L})/iu;
export const STATEMENT_AFTER = /^\s+(?:is|was|are|were|has been|looks|seems)\s+(?!(?:fine|ok|okay|good|allowed|approved|welcome|alright|all right|safe)\b)/i;
export const DEFERRAL_CLAUSE = /\b(?:not yet|not now|later|hold off|tomorrow|after (?:i|you|we)\b|once (?:i|you)\b|when i\b|(?:waits?|waiting|awaits?|awaiting)\s+(?:for\s+)?(?:your|my|the user'?s?)\s+(?:word|go|ok|okay|approval|say|answer|green light))/i;
// A wait on CI defers a push, a publish, a release or a ship, but not a MERGE: 'merge it once CI is green' is the ordinary
// way to ask for the merge CI gates (2.1.6 re-verify 4 R4-m1).
export const CI_DEFERRAL = /\b(?:after|once|when|until|till|as soon as) (?:the )?(?:ci|checks?|pipeline)\b/i;
export const MERGE_VERB = /^merge/i;
// A wait on a review, an approval, a sign-off, QA or testing defers a publish verb too, a merge included ('We land the PR after review').
export const REVIEW_DEFERRAL = /\bafter (?:the )?(?:review|approval|sign-?off|QA|testing)\b/i;
export const USER_KEEPS = /\bmyself\b/i;
export const NOUN_BEFORE = /\b(?:the|a|an|this|that|my|your|its|our|last|first|previous|next)\s+$/i;
// U26b (usage audit 2026-11-03): 'commit' leading a noun ('commit messages', 'at commit description') is the noun, never the act -
// a 'not' earlier in its clause refused 'Commit now but edit commit messages not to have ... at commit description'.
export const NOUN_AFTER = /^\s+(?:messages?|descriptions?|titles?|subjects?|bod(?:y|ies)|hash(?:es)?|histor(?:y|ies)|logs?|ids?|shas?|summar(?:y|ies)|texts?|lines?|lists?|graph|range|author)\b/i;
export const ACT_BEFORE = /\b(?:do|make|create|go ahead with|proceed with|run|finish|approve)\s+(?:the|a|an|this|that|your)\s+$/i;
export const WHY_CLAUSE = /^\s*(?:why|who|did you|have you|what)\b/i;
export const ANSWERED_NO = /^[^\p{L}\p{N}]*(?:no|nope|not yet|not now|later)[^\p{L}\p{N}]*$/iu;
export const CLASS_COMMIT = /^(?:commit|land)/i;
export const CLASS_PUSH = /^(?:push|publish|release|ship|merge|land)|\bPR\b|pull|^(?:open|create|raise|submit)/i;
// L2-05: a 'land' whose object is a PR, MR, pull request or branch publishes, so it is a push-class verb and its deferral ('land the PR later') refuses the push only.
export const LAND_VERB = /^land/i;
export const LAND_PUBLISH_OBJECT = /^\s+(?:(?:the|a|an|this|that|my|our|your)\s+)?(?:[\w-]+\s+)?(?:PRs?|MRs?|pull[\s-]?requests?|merge[\s-]?requests?|branch(?:es)?)\b/i;
export const isOwnAct = (gate: string | undefined, word: string, after: string) => (gate === 'PUSH-GATE'
  ? CLASS_PUSH.test(word)
  : CLASS_COMMIT.test(word) && !(LAND_VERB.test(word) && LAND_PUBLISH_OBJECT.test(after)));
export const GENERIC_CONSENT = /^(?:go ahead|do it|approve[ds]?|yes)/i;
export const CONSENT_QUOTE_CAP = 1000;
export const LINE_BREAKS = / ?[\r\n][\r\n ]*/g;
export const SPACE_RUN = /[^\S\r\n]+/g;
// A typed turn is judged one sentence at a time, so the cap above bounds a sentence and not a long message (N01, 2026-11-27).
// A dot followed by a letter ends no sentence: it is the dot of a file name ('commit.ts').
export const SENTENCE_END = /(?:[!?\n]|\.{2,}|\.(?![\p{L}\\/]))+/u;
// A slash command the user typed opens with its tags; its words are the `<command-args>` ('' with none). Null for any other text.
export function commandArgs(text: string): string | null {
  if (!/^\s*<(?:command-message|command-name)>/.test(text)) return null;
  return ((/<command-args>([\s\S]*?)<\/command-args>/.exec(text) || [])[1] || '').trim();
}
// One reading of a message for consent, typed or queued, for the gate and the stop hook alike. `words` may consent. A slash
// command, tagged or raw, consents by its arguments alone ('' with none, and '' where the command read whole refuses): the
// first word that opens with '/' is its name, never the user's word. `said` is what the refusal readers take instead of the
// words - a command whole, its name included. A `notice` is a harness row that refuses: it never consents and only ends an
// older word. Only a row that may be the user's own makes one: it opens with a `REFUSING_OPENER_RE` opener and its origin is
// absent or `human`. Null is every other harness row, passed over whole - a side agent's note says 'do not commit' of its own
// work, and nobody refused anything.
export const RAW_COMMAND_RE = /^\s*\/\S*/;
export const REFUSING_OPENER_RE = /^\s*(?:<cross-session-message\b|\[SYSTEM NOTIFICATION\b)/;
export function consentSaid(text: string, harness: boolean, origin?: unknown): { words: string, said?: string, notice?: true } | null {
  if (harness) {
    const mayBeTheUsers = REFUSING_OPENER_RE.test(text) && (origin === undefined || origin === 'human');
    return mayBeTheUsers && refusesCommit(text) ? { words: '', said: text, notice: true } : null;
  }
  const args = commandArgs(text);
  const raw = args === null ? RAW_COMMAND_RE.exec(text) : null;
  if (args === null && !raw) return { words: text };
  const name = (/<command-name>\s*\/?([^<]*?)\s*<\/command-name>/.exec(text) || [])[1] || '';
  const said = raw ? text : `/${name} ${args}`;
  const refusal: { refused?: boolean } = {};
  for (const part of withoutExclusions(said).rest.split(SENTENCE_END)) consentIn(normQuote(part), 'COMMIT-GATE', refusal);
  return { words: refusal.refused ? '' : args ?? text.slice((raw as RegExpExecArray)[0].length).trim(), said };
}
// A transcript line that does not parse and may be a turn the user typed: both hooks count it as the newest turn, unread.
export const unreadTypedLine = (line: string) => (/"type"\s*:\s*"user"/.test(line) || line.includes('"queued_command"')) && !/"type"\s*:\s*"tool_result"/.test(line);
// The words of a user row's content, for the gate and the stop hook alike; null where the row is no typed turn: it holds a
// tool_result block, or its blocks join to nothing (a picture alone - two join to a line break: a turn with no words).
export function typedRowText(content: unknown): string | null {
  if (typeof content === 'string') return content || null;
  if (!Array.isArray(content) || content.some((b) => b && b.type === 'tool_result')) return null;
  return content.map((b) => (b && typeof b.text === 'string' ? b.text : '')).join('\n') || null;
}
// The match key of a quote and of a typed turn (C3): curly quotes straight, the ellipsis sign as three dots, every non-word
// character a space. A quote cut at '...' is held when each part is, in order, whole words of one typed turn.
export const CURLY_APOSTROPHE = /[\u2018\u2019\u201B]/g;
export const CURLY_QUOTE = /[\u201C\u201D]/g;
export const ELLIPSIS_SIGN = /\u2026/g;
export const ELLIPSIS_GAP = /\.{3,}/;
export const NON_WORD = /[^\p{L}\p{N}]+/gu;
export const straightText = (text: unknown) => normQuote(text).replace(CURLY_APOSTROPHE, "'").replace(CURLY_QUOTE, '"').replace(ELLIPSIS_SIGN, '...');
export const matchKey = (text: unknown) => straightText(text).replace(NON_WORD, ' ').trim();
// The first bound past `i` in the sorted bounds, by binary search.
export function boundAfter(bounds: number[], i: number) {
  let lo = 0;
  let hi = bounds.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if ((bounds[mid] as number) <= i) lo = mid + 1; else hi = mid; }
  return lo;
}
// A quote holding any letter outside ASCII: the lists cannot read it, so it is no consent (the header, ENGLISH ONLY).
export const foreignQuote = (text: unknown) => /[^\x00-\x7f]/.test(String(text).replace(/[^\p{L}]/gu, ''));
export const FOREIGN_HINT = ' - the gate reads a quote in English only; ask with AskUserQuestion (English labels) and write the picked option as `answered: <the chosen label>`';
// The sorted clause bounds of a text, the clause around an index, and the slices of one act verb match - shared by consentIn and the
// quote reader, so one negation test reads both.
export function clauseBoundsOf(clean: string): number[] {
  const bounds = [0];
  for (const b of clean.matchAll(CLAUSE_END)) bounds.push((b.index as number) + b[0].length);
  bounds.push(clean.length + 1);
  return bounds;
}
export function actSlices(clean: string, bounds: number[], m: RegExpExecArray): ActSlices {
  const k = boundAfter(bounds, m.index);
  const a = bounds[k - 1] || 0;
  const z = Math.min(k < bounds.length ? (bounds[k] as number) : clean.length, clean.length);
  return { z, clause: clean.slice(a, z), before: clean.slice(a, m.index), after: clean.slice(m.index + m[0].length, z) };
}
// Is this match no act: the verb used as a noun ('the push', 'commit messages') or in a question about the past ('why did you push').
export function actIsNoun({ clause, before, after }: ActSlices, m: RegExpExecArray) {
  const near = before.slice(-BEFORE_REACH);
  if ((NOUN_BEFORE.test(near) && !ACT_BEFORE.test(near)) || WHY_CLAUSE.test(clause)) return true;
  return /^commit$/i.test(m[0].trim()) && NOUN_AFTER.test(after);
}
// An act verb whose object is nothing ('commit nothing', 'push none of it', 'merge no branch') refuses the act it names, like
// 'do not push', and only that act. 'nothing else' and 'nothing more' say what the act leaves out, not that it takes nothing;
// 'no matter what' and 'no questions asked' are no object.
export const NOTHING_OBJECT = /^\s+(?:(?:absolutely|literally|exactly|strictly|precisely)\s+)?(?:nothing\b(?!\s+(?:else|more|but|except|other\s+than)\b)|none\b|neither\b|no\s+(?!matter\b|questions?\s+asked\b|push(?:es|ing)?\b|PRs?\b|pull[\s-]?requests?\b)\p{L}|not\s+an?\s+\p{L})/iu;
// Is this act verb match refused: a negation, a stop, a deferral, the user keeping the act, a bare 'no' answer after it,
// or a commit of nothing.
export function actNegated(clean: string, bounds: number[], m: RegExpExecArray, slices: ActSlices) {
  const { z, clause, before, after } = slices;
  const nk = boundAfter(bounds, z);
  const nextEnd = nk < bounds.length ? bounds[nk] : undefined;
  const answeredNo = nextEnd !== undefined && ANSWERED_NO.test(clean.slice(z, nextEnd));
  if (answeredNo || NOTHING_OBJECT.test(after) || NEGATION_BEFORE.test(before) || STOP_BEFORE.test(before.slice(-BEFORE_REACH)) || NEGATION_AFTER.test(after) || BARE_NO_AFTER.test(after)) return true;
  const said = clauseTests(clause);
  return said.deferred || (said.ci && !MERGE_VERB.test(m[0].trim())) || (said.review && CLASS_PUSH.test(m[0].trim())) || said.kept;
}
// The tests that read the text right before an act word ('the ', 'stop ') look this far back, and no further.
const BEFORE_REACH = 300;
// What the clause as a whole says. The last clause's answers are kept: a long one holds many act words.
let clauseRead = { clause: '', deferred: false, ci: false, review: false, kept: false };
function clauseTests(clause: string) {
  if (clause !== clauseRead.clause) clauseRead = { clause, deferred: DEFERRAL_CLAUSE.test(clause), ci: CI_DEFERRAL.test(clause), review: REVIEW_DEFERRAL.test(clause), kept: USER_KEEPS.test(clause) };
  return clauseRead;
}
// Is this act word part of a name? A file or a compound ('fix src/commit.ts', 'hooks/commit-gate', 'commit-api') asks for
// nothing and refuses nothing. 'name': it touches '/', '\', a hyphen or a dot followed by a letter, or stands in a quoted
// path. 'tail': a hyphen compound it ends ('auto-commit'), which asks for nothing while 'never auto-commit' still refuses.
// 'word': a word of its own, 're-commit' and act words joined to each other ('commit/push') included.
export const JOINED_ACTS = /^(?:(?:commit(?:s|ting)?|push(?:es|ing)?|land|ship|merge|publish|release|pr|and|or|then|re|auto|force|squash|add|stage|build|test|fix|bump|rebase|review)(?:[\\/-]|$))+$/i;
export const QUOTED_SPAN = /(?<![\p{L}\p{N}])(["'`])((?:(?!\1)[^\n])*)\1(?![\p{L}\p{N}])/gu;
// The text round a match is read through this many characters either side, so a long unbroken run costs no more per match.
const TOKEN_REACH = 200;
// a quoted or back-quoted span whose first word holds a slash is a path, spaces and all. The spans of the last text read are
// kept, so a long turn is searched once and not at every act word.
let spanText = '';
let spans: Array<[from: number, to: number]> = [];
const inQuotedPath = (text: string, from: number, end: number) => {
  if (text !== spanText) {
    spanText = text;
    spans = [...text.matchAll(QUOTED_SPAN)].filter((q) => /^[^\s\\/]*[\\/]/.test(q[2] as string)).map((q) => [q.index, q.index + q[0].length]);
  }
  let lo = 0;
  let hi = spans.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if ((spans[mid] as [number, number])[0] < from) lo = mid + 1; else hi = mid; }
  return lo > 0 && end < (spans[lo - 1] as [number, number])[1];
};
// an act word with a space or an end either side: no name rule but the quoted path reaches it
const BARE_EDGE = /^[\s,;!?]?$/;
export function nameRole(text: string, m: RegExpExecArray): 'word' | 'name' | 'tail' {
  const end = m.index + m[0].length;
  if (/^\s?$/.test(text.charAt(m.index - 1)) && BARE_EDGE.test(text.charAt(end))) return inQuotedPath(text, m.index, end) ? 'name' : 'word';
  const lead = text.slice(Math.max(0, m.index - TOKEN_REACH), m.index);
  const tail = text.slice(end, end + TOKEN_REACH);
  const before = (/(?<![\p{L}\p{N}_\\/-])[\p{L}\p{N}_\\/-]*$/u.exec(lead) as RegExpExecArray)[0];
  const behind = (/^[\p{L}\p{N}_\\/-]*/u.exec(tail) as RegExpExecArray)[0];
  const token = before + m[0] + behind;
  // a typed '/commit' that follows 'run' or 'use' is the act, not a path; a message that is the command alone asks for none
  if (before.startsWith('/') && /\b(?:run|use)\s+$/i.test(lead.slice(0, lead.length - before.length)) && JOINED_ACTS.test(token.slice(1)) && !/^\.\p{L}/u.test(tail.slice(behind.length))) return 'word';
  // a sentence's dot with no space behind it ('Done.Commit it'): a word, where a space or the end follows the act word
  const sentenceDot = /[\p{L}\p{N}]\.$/u.test(lead) && /^(?:\s|$)/.test(tail) && !/[\\/]\S*$/.test(lead);
  const dotted = !sentenceDot && (/^\.\p{L}/u.test(tail) || /(?:^|[\p{L}\p{N}\s])\.$/u.test(lead));
  if (!dotted && ((/[\\/-]/.test(token) && JOINED_ACTS.test(token)) || /(?<![\p{L}\p{N}_.\\/-])re-$/iu.test(lead))) return 'word';
  if (dotted || /[\\/]/.test(token) || tail.startsWith('-')) return 'name';
  if (inQuotedPath(text, m.index, end)) return 'name';
  // a dash that opens a list item ends no compound
  return lead.endsWith('-') && !/(?:^|\s)-$/.test(lead) ? 'tail' : 'word';
}
// A negated act word is a no, whatever stands round it, but for a clear file: the name carries a file extension, starts with
// './' or '../', or stands in quotes as a path. So 'do not touch src/commit' refuses and 'do not touch src/commit.ts' does not.
// The rule holds only where another word stands between: an act word right behind its negation is refused whatever is glued
// to it ('do not commit.go on', 'never push.ts').
const FILE_EXTENSION = /\.(?:[cm]?[jt]sx?|json|md|mdx|txt|ya?ml|toml|sh|ps1|py|rb|go|rs|java|cs|html|css|vue|sql|xml|lock|cfg|ini)(?![\p{L}\p{N}_])/u;
const NEGATION_DIRECT = /(?:(?<![\w-])(?:not|never|don'?t|no|stop|hold off(?: on)?(?: the)?)|\bcannot|\bcan'?t)[ \t]+(?:ever[ \t]+)?[("'`*_[]*(?:[\w.-]*\/[\w./-]*[ \t]+)?(?:[\w.\\/-]*[\\/.-])?$/i;
export function clearFile(text: string, m: RegExpExecArray): boolean {
  const end = m.index + m[0].length;
  // the dot of the file name ends the clause, so a second act joined behind it is read from here ('... commit.ts or commit',
  // '... commit.ts, stage or commit', and '... commit.ts and commit' where that closes the sentence)
  if (NEGATION_DIRECT.test(text.slice(Math.max(0, m.index - TOKEN_REACH), m.index))) return false;
  const next = text.slice(end, end + TOKEN_REACH);
  if (/^\S*(?:[ \t]+[\w-]+,?){0,3}?[ \t]+n?or[ \t]+(?:commit|push)/i.test(next) || /^\S*[ \t]+and[ \t]+(?:commit|push)[ \t]*(?:[.!?\n]|$)/i.test(next)) return false;
  const token = (/(?<!\S)\S*$/.exec(text.slice(Math.max(0, m.index - TOKEN_REACH), m.index)) || [''])[0] + m[0] + (/^\S*/.exec(text.slice(end, end + TOKEN_REACH)) as RegExpExecArray)[0];
  return FILE_EXTENSION.test(token) || /^["'`(]*\.{1,2}[\\/]/.test(token) || inQuotedPath(text, m.index, end);
}
// What one reading found beside its yes or no. `refused`: an act of this gate is refused. `prRefused`: a pull request is,
// which takes the PR words and a generic yes and leaves a plain 'push' standing. `voided`: a clear file's name stood under
// a negation, which leaves a generic yes no consent. `pr` / `generic`: the yes came from the PR words / a generic word only.
// `turn`: the caller reads a whole turn, so the made-PR shape is its own to judge over the whole of it.
// `only`: the act families a refusal counts for (actFamily), where a quote names its own: 'push it, don't merge' refuses no push.
// `other`: a commit word stood in a push reading, in any role, which leaves a generic yes no push.
export type Reading = { refused?: boolean, prRefused?: boolean, voided?: boolean, pr?: boolean, generic?: boolean, other?: boolean, turn?: boolean, only?: Set<string> | undefined };
export const actFamily = (word: string) => (/^(?:commit|land)/i.test(word) ? 'commit' : /^merge/i.test(word) ? 'merge' : /\bPRs?\b|pull|^(?:open|create|raise|submit)/i.test(word) ? 'pr' : 'push');
// A drive letter and its colon: the colon ends a clause, so a no before such a path would not reach its act word.
const DRIVE_COLON = /(?<![\w.\\/])[a-z]:(?=[\\/])/gi;
// A yes counts only where the words read as one without the drive letter too, and a no or a void of either reading stands.
export function consentIn(text: string, gate: string | undefined, detail?: Reading | null | undefined) {
  const said = consentRead(text, gate, detail);
  const joined = text.replace(DRIVE_COLON, '');
  return joined === text ? said : consentRead(joined, gate, detail) && said;
}
function consentRead(text: string, gate: string | undefined, detail?: Reading | null | undefined) {
  if (text.length > CONSENT_QUOTE_CAP || foreignQuote(text)) return false;
  const clean = text.replace(POSITIVE_IDIOM, (m) => ' '.repeat(m.length));
  const bounds = clauseBoundsOf(clean);
  const push = gate === 'PUSH-GATE';
  const noPr = push && PR_REFUSED.test(clean);
  if (noPr && detail) detail.prRefused = true;
  let ownHit = false;
  let prHit = false;
  let otherHit = false;
  let genericHit = false;
  let voided = false;
  let other = false;
  for (const re of noPr ? [CONSENT_VERB] : [CONSENT_VERB, CONSENT_PR]) {
    for (const m of clean.matchAll(new RegExp(re.source, `${re.flags.replace('g', '')}g`))) {
      const slices = actSlices(clean, bounds, m);
      const { after } = slices;
      const role = re === CONSENT_VERB ? nameRole(clean, m) : 'word';
      if (actIsNoun(slices, m)) continue;
      // a commit word beside a generic yes names what the yes is for, whatever role it plays; a noun ('the commit') names none
      if (push && /^commit/i.test(m[0])) other = true;
      const negated = actNegated(clean, bounds, m, slices);
      if (role === 'name') {
        if (!negated) continue;
        // a negated name leaves a generic yes no consent: on a push whatever the name, on a commit where it names one
        if (push || isOwnAct(gate, m[0].trim(), after)) voided = true;
        if (clearFile(clean, m)) continue;
      }
      const word = m[0].trim();
      if (negated && isOwnAct(gate, word, after) && (!detail?.only || detail.only.has(actFamily(word)))) { if (detail) detail.refused = true; return false; }
      if (negated || role !== 'word' || STATEMENT_AFTER.test(after)) continue;
      if (GENERIC_CONSENT.test(word)) genericHit = true;
      else if (re === CONSENT_PR) prHit = true;
      else if (!push || CLASS_PUSH.test(word)) ownHit = true;
      else otherHit = true;
    }
  }
  if (push && !noPr && !detail?.turn && madePrAsk(text)) prHit = true;
  const generic = genericHit && !otherHit && !other && !voided && !noPr;
  if (detail) {
    if (voided) detail.voided = true;
    if (other) detail.other = true;
    if (!ownHit && prHit) detail.pr = true;
    if (!ownHit && !prHit && generic) detail.generic = true;
  }
  return ownHit || prHit || generic;
}
// A sentence past the cap read in pieces that overlap, so a negation and its verb share one.
const PIECE = 900;
const pieces = (sentence: string) => {
  const out: string[] = [];
  for (let at = 0; at < sentence.length; at += PIECE - 200) out.push(sentence.slice(at, at + PIECE));
  return out;
};
// A whole typed turn (or a person's free answer) read for one gate, a sentence at a time: a consent from its head or tail
// (inWindow), a refusal from anywhere in it. `quote`: the turn is read behind a receipt quote cut from it - a refusal
// counts for the acts that quote names, a later consent lifts an earlier sentence's refusal, a sentence past the cap is
// read in pieces and a letter of another script is a plain letter, as the quote itself is what the gate reads in English.
export function readTurn(text: string, gate: string | undefined, quote?: string): { asks: boolean, refused: boolean, prRefused: boolean } {
  const cut = quote !== undefined;
  const named = cut ? [...quote.matchAll(new RegExp(CONSENT_VERB.source, 'gi')), ...quote.matchAll(new RegExp(CONSENT_PR.source, 'gi'))].map((m) => m[0]).filter((w) => !GENERIC_CONSENT.test(w)).map(actFamily) : [];
  const only = named.length ? new Set(named) : undefined;
  const words = cut ? matchKey(quote) : '';
  const { rest } = withoutExclusions(cut ? text.replace(/[^\x00-\x7f]/g, (c) => (/\p{L}/u.test(c) ? 'x' : c)) : text);
  const parts = rest.split(SENTENCE_PARTS);
  let verb = false;
  let pr = false;
  let generic = false;
  let refused = false;
  let prRefused = false;
  let voided = false;
  let other = false;
  let at = 0;
  for (let i = 0; i < parts.length; i += 2) {
    const raw = parts[i] as string;
    const sentence = normQuote(raw);
    let said = false;
    let no = false;
    for (const piece of cut && sentence.length > CONSENT_QUOTE_CAP ? pieces(sentence) : [sentence]) {
      const read: Reading = { turn: true, only };
      const yes = !!piece && consentIn(piece, gate, read);
      no ||= !!read.refused;
      prRefused ||= !!read.prRefused;
      voided ||= !!read.voided;
      other ||= !!read.other;
      if (yes && inWindow(rest.length, at, raw.length)) {
        said = true;
        if (read.pr) pr = true;
        else if (read.generic) generic = true;
        else verb = true;
      }
    }
    if (no) refused = true;
    // a later sentence lifts a refusal only where it says the quoted words again
    else if (said && cut && matchKey(sentence).includes(words)) refused = false;
    at += raw.length + (parts[i + 1] || '').length;
  }
  if (gate === 'PUSH-GATE' && !prRefused && madePrAsk(text)) pr = true;
  // 'make a PR' quoted stands only where the whole turn is that request, never beside a yes to something else
  else if (cut && gate === 'PUSH-GATE' && madePrAsk(quote)) return { asks: false, refused, prRefused };
  // a quote that names the pull request does not stand where the turn refuses one, whatever else it asks for
  let quoteRefused = false;
  if (cut && prRefused && /\b(?:PRs?|pull[\s-]?requests?)\b/i.test(quote)) {
    // a quote that itself says no to the pull request asks for something else: 'push it, do not open a PR'
    const own: Reading = {};
    consentIn(quote, gate, own);
    quoteRefused = !own.prRefused;
  }
  return { asks: !refused && !quoteRefused && (verb || (!prRefused && (pr || (generic && !voided && !other)))), refused, prRefused };
}
export const TRANSCRIPT_SCAN_MAX = 64 * 1024 * 1024;
export const NEVER = /(?!)/;
// Whitespace collapses first: a pattern opening on `\s*` or `\s+` and tied to the end is quadratic on a long run of spaces.
export const normQuote = (t: unknown) => String(t).replace(/\s+/g, ' ').trim().toLowerCase().replace(/ ?\(recommended\)$/, '');
// A refusal that names WHAT to leave out is no refusal of the commit (a real run stopped on a prompt that consented and said
// 'Do not commit .alfred/. No AI attribution in commits or PR text'). The lists are CLOSED and read before the sentence
// split, so a path is not cut at its dots; any form not listed stays in the text and cancels as before. An excluded path
// covers that path and everything under it (the caller holds the commit's files to it); an exclusion never gives consent.
export const EXCLUSION_PATH_ITEM = String.raw`[\x60'"]?[^\s,;!?'"\x60()]*[^\s,;!?'"\x60().:][\x60'"]?`;
export const EXCLUSION_ITEM = String.raw`(?:generated files|build output|${EXCLUSION_PATH_ITEM})`;
// in the two 'in the commit' forms an item may also read 'the <path> file'
export const EXCLUSION_PLACED_ITEM = String.raw`(?:the[ \t]+${EXCLUSION_PATH_ITEM}[ \t]+file\b|${EXCLUSION_ITEM})`;
export const exclusionList = (item: string) => String.raw`${item}(?:(?:[ \t]*,[ \t]*(?:(?:and|or)[ \t]+)?|[ \t]+(?:and|or)[ \t]+)${item})*`;
export const EXCLUSION_LIST = exclusionList(EXCLUSION_ITEM);
export const EXCLUSION_PLACED_LIST = exclusionList(EXCLUSION_PLACED_ITEM);
export const EXCLUSION_VERB = String.raw`(?:do not|don'?t|never)`;
export const EXCLUSION_PLACE = String.raw`(?:(?:the|any|this|a)[ \t]+)?commits?\b`;
// Three forms, one item list: 'do not commit <items>', 'no <items> in the commit', 'do not include <items> in the commit'.
// The leading look-ahead is the first letter of 'please', 'do', "don't", 'never' and 'no': Node 22 and 23 otherwise walk
// the look-behind back over a run of spaces from every position of it, and the hook passed its time limit.
export const EXCLUSION = new RegExp(String.raw`(?=[pdn])(?<=(?:^|[.!?;,\n]|\b(?:and|but))[ \t]*(?:[-*\u2022][ \t]+)?)(?:please[ \t]+)?(?:${EXCLUSION_VERB}[ \t]+commit[ \t]+(${EXCLUSION_LIST})|no[ \t]+(${EXCLUSION_PLACED_LIST})[ \t]+in[ \t]+${EXCLUSION_PLACE}|${EXCLUSION_VERB}[ \t]+(?:include|add|put)[ \t]+(${EXCLUSION_PLACED_LIST})[ \t]+(?:in|to)[ \t]+${EXCLUSION_PLACE})`, 'gi');
// the list ends its sentence or its line: a next line that reads as the same sentence ('...\nor anything') is no end
export const EXCLUSION_END = /^[ \t]*(?:$|[.!?;](?=\s|$)|\n(?=\s*(?:$|\n|[-*\u2022]\s|\d+[.)]\s|[A-Z])))/;
export const EXCLUSION_SPLIT = /[ \t]*,[ \t]*(?:(?:and|or)[ \t]+)?|[ \t]+(?:and|or)[ \t]+/i;
export const EXCLUSION_CLASS = /^(?:secrets|credentials|keys|tokens|passwords|generated files|build output|node_modules)$/i;
export const EXCLUSION_NOT_A_PATH = new Set(['it', 'this', 'that', 'these', 'those', 'anything', 'everything', 'the', 'change', 'changes', 'yet', 'now', 'and', 'or', 'all', 'any', 'today', 'tomorrow', 'later']);
// The words of a sentence about the message's text ('no attribution in commits'); only there is 'commits' read as a noun
// after 'in' or 'of' ('to': the plural alone, since 'not to commit' is the act), with no path and no listed class in it.
export const MESSAGE_TEXT_WORD = /\b(?:attributions?|co-authors?|co-authored-by|trailers?|signatures?|signed-off|mentions?|footers?|emojis?|session links?)\b/i;
export const CLASS_WORD_IN = /\b(?:secrets|credentials|keys|tokens|passwords|generated files|build output|node_modules)\b/i;
export const SENTENCE_KEEP = /((?<=[.!?])[ \t]+|\n)/;
export const textRule = (sentence: string) => MESSAGE_TEXT_WORD.test(sentence) && !CLASS_WORD_IN.test(sentence)
  && !sentence.split(/[\s,;:()"'\x60]+/).some((w) => { const word = w.replace(/[.!?]+$/, ''); return !!exclusionPath(word) || /^[~/.]\w|\*\.\w/.test(word); });
export const COMMIT_NOUN = /\b(?:(in(?:\s+(?:the|any))?|of)(\s+)(commits?)|(to)(\s+)(commits))\b/gi;
// The path one list item names, '' for a listed class with no path, null for anything else.
export function exclusionPath(item: string): string | null {
  const word = item.replace(/^the[ \t]+(\S+)[ \t]+file$/i, '$1').replace(/^[\x60'"]|[\x60'"]$/g, '');
  if (EXCLUSION_CLASS.test(word)) return /^node_modules$/i.test(word) ? word : '';
  const rel = word.replace(/^(?:\.\/)+/, '');
  if (!/[a-z0-9]/i.test(rel) || /^[/~]|\.\.|[\\:*?[\]{}$<>]/.test(rel)) return null;
  if (!(word.includes('/') || word.startsWith('.') || /\.[a-z][a-z0-9]{0,7}$/i.test(word))) return null;
  if (rel.toLowerCase().split('/').some((part) => EXCLUSION_NOT_A_PATH.has(part.split('.')[0] as string))) return null;
  return rel.replace(/\/+$/, '');
}
export const blankNoun = (text: string) => text.replace(COMMIT_NOUN, (_hit: string, a?: string, gap?: string, word?: string, b?: string, gap2?: string, word2?: string) => `${a ?? b}${gap ?? gap2}${' '.repeat(String(word ?? word2).length)}`);
// A typed turn with its listed exclusions and noun 'commits' blanked, and the paths the exclusions name.
export function withoutExclusions(text: string): { rest: string, excluded: string[] } {
  const excluded: string[] = [];
  const plain = String(text).replace(/\r\n?/g, '\n').replace(CURLY_APOSTROPHE, "'").replace(CURLY_QUOTE, '"');
  const blanked = plain.replace(EXCLUSION, (hit: string, committed: string | undefined, placed: string | undefined, added: string | undefined, at: number) => {
    const list = String(committed ?? placed ?? added);
    const after = plain.slice(at + hit.length);
    const ends = EXCLUSION_END.test(after);
    // 'X in the commit' keeps its paths when a reason follows; 'the commit message' names the message, not the commit
    if (!ends && (committed !== undefined || NOUN_AFTER.test(after))) return hit;
    const paths = list.split(EXCLUSION_SPLIT).map(exclusionPath);
    if (paths.some((p) => p === null)) return hit;
    excluded.push(...(paths as string[]).filter(Boolean));
    return ends ? ' '.repeat(hit.length) : hit;
  });
  const rest = blanked.split(SENTENCE_KEEP).map((sentence) => (textRule(sentence) ? blankNoun(sentence) : sentence)).join('');
  return { rest, excluded };
}
// Is this repo-relative file at or under an excluded path? A path with no leading folder matches at any depth, and case is
// ignored: each doubt leaves the commit refused.
export const underExcluded = (file: string, excluded: string[]) => excluded.some((p) => `/${file.toLowerCase()}/`.includes(`/${p.toLowerCase()}/`));
// a 'Hold', 'No' or 'Not yet' picked on a question that names the act refuses it, whatever question the yes answered
const NO_PICK = /^\s*(?:hold|no|not yet|not now|cancel)(?![\w-])/i;
const QUESTION_LEAD = String.raw`^\s*(?:(?:and|also|so|ok|now|then)[\s,]+)*(?:(?:shall|should|can|may)\s+(?:i|we)\s+|(?:do you want|want|would you like)\s+(?:me\s+)?to\s+)?(?:(?:also|now|then)\s+)?`;
// 'create the commit', 'add a new commit': the object is the commit itself, so making, creating or adding it is the commit
const COMMIT_MADE = String.raw`(?!\s+(?:(?:a|an|the|this|that|one|another|new|single)\s+){0,2}commits?(?![\w-]|${NOUN_AFTER.source.slice(1)}))`;
// Does the question's asking sentence open with another act than this gate's ('Force push?', 'Include it in the commit?'), with
// no act of this gate joined to it ('Commit and push?')? `picked` is the label taken back: the pull request or the merge it
// names is its own act too. Where that cannot be told, the question asks this act.
function asksOtherAct(question: string, gate: string | undefined, picked: string) {
  const asked = question.split(/(?<=[.!?])\s+/).filter(Boolean).at(-1) || '';
  const push = gate === 'PUSH-GATE';
  const opens = push && namesPr(picked) ? '|open|create|make' : '';
  const merges = !push || !/\bmerge/i.test(picked) ? '|merge' : '';
  const makes = opens ? '' : push ? '|open|create|make' : `|open|(?:create|make|add)${COMMIT_MADE}`;
  const other = `${push ? 'commit|add' : 'push|release|publish'}${merges}|force|include|squash|amend|bump|split|reword|update|delete|tag|rebase${makes}`;
  const own = push ? `push|publish|release|ship|merge${opens}` : 'commit|land';
  return new RegExp(`${QUESTION_LEAD}(?:${other})\\b`, 'i').test(asked) && !new RegExp(String.raw`(?:\b(?:and|then)|[&+,/])\s*(?:(?:then|also)\s+)?(?:${own})\b`, 'i').test(asked);
}
// A label that names a pull request, opened or made.
export const bareLabel = (label: unknown) => String(label).replace(/(?<!\s)\s*\(recommended\)\s*$/i, '');
export const namesPr = (label: unknown) => CONSENT_PR.test(String(label)) || madePrAsk(bareLabel(label));
export function pickedNo(question: string, label: string, gate: string | undefined, picked = '') {
  const said = normQuote(label).replace(CURLY_APOSTROPHE, "'");
  const act = gate === 'PUSH-GATE' ? 'push' : 'commit';
  // 'Leave everything uncommitted' is the commit ask's own no
  if (!NO_PICK.test(said) && !leftUncommitted(said) && !new RegExp(String.raw`^(?:don'?t|do\s+not)\s+${act}(?![\w-])`, 'i').test(said)) return false;
  return (gate === 'PUSH-GATE' ? /\b(?:push|publish|release|ship|merge|PR\b|pull[\s-]?request)/i : /\b(?:commit|land)/i).test(question)
    && !asksOtherAct(question, gate, picked) && !consentIn(said, gate);
}
// The trivial-diff exit skips the verify receipt only, never the user's word (N01, 2026-11-27: a one-line commit went through
// with none). Consent is read from the LATEST typed turn alone - a sentence the commit reading takes - or from a picked
// option label it takes that landed after that turn (the controller's ruling: an old 'commit it' never covers a later change).
// The raw text is split at sentence ends, since normQuote joins the lines of a message into one. `takesExcluded` says
// whether the commit takes in a path the turn leaves out; the stop hook knows no file set and passes none.
export function trivialConsent(scan: Scan, takesExcluded: (excluded: string[]) => boolean = () => false) {
  // a kept row that is no turn (a harness row, the words of a rejected call) is the latest one only where it refuses the commit
  const last = scan.typedRaw.findLast((t) => !t.notice || refusesCommit(t.said ?? t.text));
  if (last) {
    // a sentence that refuses the commit ('do not commit yet') takes the whole turn's consent: a later 'commit it' in it is a plan, not the word
    const { excluded } = withoutExclusions(last.text);
    if (readTurn(last.text, 'COMMIT-GATE').asks && !(excluded.length && takesExcluded(excluded))) return true;
  }
  const since = last ? (last.ts || Infinity) : -1;   // a typed turn with no time is the newest: no earlier answer counts
  // the apostrophe straight, or a picked 'Don\u2019t commit' reads as a yes
  const yes = (label: string) => consentIn(label.replace(CURLY_APOSTROPHE, "'"), 'COMMIT-GATE');
  // only a person's answer is their word: a hook's own answer (auto-run's pick) is nobody's consent, as quoteTyped and answeredWaiver already read it (a.user: byUser)
  const refusedAfter = (ts: number) => scan.answers.some((a) => a.user && a.ts > ts && a.picks?.some(([question, label]) => pickedNo(question, label, 'COMMIT-GATE')));
  return scan.answers.some((a) => a.user && a.ts > since && !refusedAfter(a.ts) && (a.picks
    ? a.picks.some(([question, label]) => yes(normQuote(label)) && !takenBack(scan.answers, question, (_q, newer) => yes(normQuote(newer))))
    : a.labels.some(yes)));
}
// The newest answer to a question is the one that stands: a later pick on the same question that is no yes takes the earlier
// yes back. The newest answer a person gave counts too: a hook's later pick never lifts a person's no.
export function takenBack(answers: Answer[], question: string, yes: (question: string, label: string) => boolean): boolean {
  const on = answers.filter((a) => a.picks?.some(([q]) => q === question));
  return [on.at(-1), on.findLast((a) => a.user)].some((a) => !!a && !a.picks!.some(([q, label]) => q === question && yes(q, label)));
}
// The receipt route of a small change reads refusals more widely than the typed consent does, since here the receipt's quote
// is an OLDER message: a stopped noun ('hold off on the commit'), a change to be left uncommitted, and a sentence the gate
// cannot read (another language, or past the cap while it names the act) each keep the route shut.
export const leftUncommitted = (sentence: string) => { const keep = /\b(?:leave|keep)\b/i.exec(sentence); return !!keep && /\buncommitted\b/i.test(sentence.slice(keep.index)); };
function refusingAct(sentence: string): boolean {
  const clean = sentence.replace(POSITIVE_IDIOM, (m) => ' '.repeat(m.length));
  const bounds = clauseBoundsOf(clean);
  for (const m of clean.matchAll(new RegExp(CONSENT_VERB.source, 'gi'))) {
    const slices = actSlices(clean, bounds, m);
    if (!isOwnAct('COMMIT-GATE', m[0].trim(), slices.after) || (actIsNoun(slices, m) && !STOP_BEFORE.test(slices.before))) continue;
    if (actNegated(clean, bounds, m, slices) && !(nameRole(clean, m) === 'name' && clearFile(clean, m))) return true;
  }
  return false;
}
export function refusesCommit(text: string): boolean {
  for (const part of text.split(SENTENCE_END)) {
    const sentence = normQuote(part);
    if (!sentence) continue;
    if (foreignQuote(sentence) || leftUncommitted(sentence)) return true;
    if (sentence.length > CONSENT_QUOTE_CAP) { if (/\b(?:commit|land)/.test(sentence)) return true; continue; }
    // the colon of a drive letter ends a clause: the sentence is also read without the letter, and a no from either holds
    const joined = sentence.replace(DRIVE_COLON, '');
    if (refusingAct(sentence) || (joined !== sentence && refusingAct(joined))) return true;
  }
  return false;
}
// The paths a quote names as what to commit ('commit .env too', 'commit a.txt and .env'): a whole item list right after
// 'commit', paths and classes alone, ending its sentence or line.
export const QUOTE_OBJECT = new RegExp(String.raw`\bcommit[ \t]+(${EXCLUSION_LIST})(?=[ \t]*(?:(?:too|also|as well)\b)?[ \t]*(?:$|[.!?;](?=\s|$)|\n))`, 'gi');
export function namedToCommit(quote: string): Set<string> {
  const named = new Set<string>();
  for (const m of withoutExclusions(quote).rest.matchAll(QUOTE_OBJECT)) {
    const paths = (m[1] as string).split(EXCLUSION_SPLIT).map(exclusionPath);
    if (!paths.includes(null)) for (const p of paths) if (p) named.add(p.toLowerCase());
  }
  return named;
}
// May a gate receipt open a small commit with no word in the newest turn? '' where it may, else why not. From the OLDEST
// turn or person's answer that holds the receipt's word onward (`holds`; the newest typed turn always), none may refuse
// the commit or be unreadable - the quoted turn itself only in consentIn's own sense. A path ANY turn or answer leaves out
// stays out; one left out before the quoted turn is dropped where the quote names it as what to commit.
export function receiptMayOpen(scan: Scan, takesExcluded: (excluded: string[]) => boolean, holds: (text: string, answer: Answer | null) => boolean, quote: string = ''): string {
  const last = scan.typedRaw.findLast((t) => !t.notice);   // a harness row's refusal is read below, and is no turn
  if (!last || last.unread) return 'the latest message cannot be read';
  const turns = [...scan.typedRaw.map((t) => ({ at: t.at || 0, text: t.text, said: t.said ?? t.text, unread: !!t.unread, answer: null as Answer | null })),
    ...scan.answers.filter((a) => a.user).map((a) => { const text = [a.text, ...a.labels].join('\n'); return { at: a.at || 0, text, said: text, unread: false, answer: a as Answer | null }; })].sort((a, b) => a.at - b.at);
  const held = turns.findIndex((t) => holds(t.answer ? t.answer.text : t.text, t.answer));
  if (held < 0) return 'it quotes no message the gate can hold it to';
  const start = Math.min(held, turns.findIndex((t) => !t.answer && t.at === (last.at || 0)));
  const named = namedToCommit(quote);
  const excluded: string[] = [];
  for (const [i, turn] of turns.entries()) {
    if (turn.unread) {
      if (i >= start) return 'a message at or after the quoted one cannot be read';
      continue;
    }
    const read = withoutExclusions(turn.said);
    excluded.push(...(i < held ? read.excluded.filter((p) => !named.has(p.toLowerCase())) : read.excluded));
    if (i < start) continue;
    const refusal: { refused?: boolean } = {};
    if (i === held) for (const part of read.rest.split(SENTENCE_END)) consentIn(normQuote(part), 'COMMIT-GATE', refusal);
    else refusal.refused = refusesCommit(read.rest);
    if (refusal.refused) return 'the quoted message, or one after it, refuses the commit';
  }
  return excluded.length && takesExcluded(excluded) ? 'a message of the user leaves out a file this commit takes in' : '';
}
// Does the newest typed turn bar a commit a receipt would pass: it leaves out a path the commit takes in, or - with
// `refusals` - refuses the commit in consentIn's own sense (never the wider refusesCommit: a turn in another language must
// not start holding large commits)? A large commit has its review, so 'commit' as a noun is blanked in EVERY sentence and
// only a refusal of the act holds it. A person's later answer that consents is the newer word and lifts both. A harness
// row's refusal after the newest turn bars too, and never lifts that turn's own bar.
export function newestTurnBars(scan: Scan, takesExcluded: (excluded: string[]) => boolean, refusals: boolean): boolean {
  const from = scan.typedRaw.findLastIndex((t) => !t.notice);
  return scan.typedRaw.slice(Math.max(from, 0)).some((turn) => {
    const { rest, excluded } = withoutExclusions(turn.said ?? turn.text);
    const refusal: { refused?: boolean } = {};
    // a past tense ('you didn't commit it') reports, and refuses nothing (J6)
    if (refusals) for (const part of blankNoun(rest).split(SENTENCE_END)) if (!DIDNT_RE.test(normQuote(part).trim().replace(/[.!]+$/, ''))) consentIn(normQuote(part), 'COMMIT-GATE', refusal);
    if (!refusal.refused && !(excluded.length && takesExcluded(excluded))) return false;
    const since = turn.ts || Infinity;
    return !scan.answers.some((a) => a.user && a.ts > since && a.labels.some((label) => consentIn(label, 'COMMIT-GATE')));
  });
}
// The part's key words with any run of non-word characters between them, whole words only: the key holds letters and digits.
export const partPlace = (part: string) => new RegExp(`(?<![\\p{L}\\p{N}])${part.split(' ').join('[^\\p{L}\\p{N}]+')}(?![\\p{L}\\p{N}])`, 'giu');
// A line break ends a sentence here, since the clause reader would otherwise run two lines into one.
export const turnView = (text: unknown, gate: string | undefined): TurnView => ({ raw: straightText(String(text).replace(SPACE_RUN, ' ').replace(LINE_BREAKS, '. ')), gate, clean: null, bounds: null });
export const REVIEW_NAMED_RE = /(?<![\w-])[\w-]*?(?:verify-(?:code|plan)|quality-loop|coverage-loop|loop-(?:quality|code-quality|architecture-quality|test-coverage(?:-quality)?)|review-(?:code|security))(?![\w-])/gi;   // older copy: the coverage loop's first name
// The receipt writer as a result line (8889292a), said once for every refusal that names it.
export const receiptRoute = (n: number) => (n > 1
  ? 'write the receipt with the checkpoint\'s receipt.js in its own call after the reviews, its output shown and no seat they sent still running: that call\'s `wrote` line is their result line; then commit in the next call'
  : 'write the receipt with the checkpoint\'s receipt.js in its own call after the review, its output shown and no seat it sent still running: that call\'s `wrote` line is its result line; then commit in the next call');
// The files this commit takes in that changed after the newest review COVERING each started, or that no review covered
// - a version no review saw (2026-10-22, a side agent's note; the user's ruling 'After the last edit'; a review pointed at
// paths covers those alone, the ruling 'Match path targets'), each as { rel, at }. The 2s slack is the receipt check's.
// A file gone from the tree whose index still stages a version of its own is late whatever the times say: that version is
// committed and its time is unknown (a staged removal commits no content and is skipped). A file a review's snapshot saw
// with the content it holds now passes whatever its time says: a stash and pop or a branch round-trip moved the time,
// not the code (a third side note; the user's ruling 'Snapshot at review' - hook-prelude.mts snapshotReview).
// B15 (session audit 2026-11-27): prose is a closed list. An edit to prose files only after the review, or after the receipt,
// leaves the review standing - a README or a changelog holds no code to review. Prose is a file with a prose extension, a
// CHANGELOG file with no extension or a prose one (`scripts/changelog.js` is code), and a file under `docs/` whose extension is
// not code (a page in html, css, vue or sql is). A code or test file still voids it,
// and so does a dependency or build list that only looks like text (`requirements*.txt`, `constraints*.txt`, `CMakeLists.txt`).
export const PROSE_EXTENSIONS = Object.freeze(['.md', '.mdx', '.txt', '.rst', '.adoc']);
export const DOCS_CODE_EXTENSIONS = Object.freeze(['.js', '.cjs', '.mjs', '.ts', '.tsx', '.jsx', '.py', '.rb', '.go', '.rs', '.java', '.cs', '.sh', '.ps1', '.json', '.yml', '.yaml', '.toml', '.html', '.css', '.vue', '.sql']);
export const CODE_SHAPED_TEXT = /^(?:requirements|constraints)[^/]*\.txt$|^CMakeLists\.txt$/i;
export const CHANGELOG_NAME = /^CHANGELOG/i;
export const proseFile = (file: unknown) => {
  const rel = String(file).replace(/\\/g, '/');
  const name = path.posix.basename(rel);
  const extension = path.posix.extname(name).toLowerCase();
  if (CODE_SHAPED_TEXT.test(name)) return false;
  if (CHANGELOG_NAME.test(name)) return extension === '' || PROSE_EXTENSIONS.includes(extension);
  if (rel.startsWith('docs/')) return !DOCS_CODE_EXTENSIONS.includes(extension);
  return PROSE_EXTENSIONS.includes(extension);
};
export const proseOnly = (files: string[]) => files.every(proseFile);
// The paths a spec: line names (`spec: 2 files - src/a.cs, src/b.cs`), as written: a word carrying a `/` or a file
// extension. A count-only spec (`spec: 3 files - the fixtures`) names none.
export function specPaths(spec: unknown) {
  return String(spec || '').split(/[\s,;()]+/).map((w) => w.replace(/^[`'"]+|[`'".:]+$/g, ''))
    .filter((w) => w && !/^\d+$/.test(w) && (/[\w*-]\/[\w*.-]|\/$/.test(w) || /^[\w.*-]+\.[A-Za-z][A-Za-z0-9]{0,7}$/.test(w)));
}
export const PUSH_SET_FLAG = /^--(?:all|branches|tags|mirror|follow-tags)$/;
export const PUSH_VALUE_OPT = new Set(['-o', '--push-option', '--repo', '--receive-pack', '--exec']);
export const SCAN_LIMIT = 2 * 1024 * 1024;
export const TEST_FILE = /(^|\/)(__tests__|e2e|cypress)\/|\.(spec|test|cy|e2e)\.[cm]?[jt]sx?$/;
export function prelude(): Prelude { return (require('./hook-prelude.mts') as typeof import('./hook-prelude.mts') as unknown as Prelude); }
// A prompt the harness wrote (hook-prelude.mts harnessPrompt); an install without the prelude judges by the gate's own openers alone.
export function harnessRow(text: string) { try { return prelude().harnessPrompt(text) === true; } catch { return false; } }
export const INDEX_MOVER = new Set((['rm', 'mv', 'apply', 'am', 'stash', 'checkout', 'restore', 'reset', 'read-tree', 'update-index', 'merge', 'pull',
  'rebase', 'cherry-pick', 'revert'] as Array<string | null>));
export const SHA_RE = /^[0-9a-f]{7,64}$/;
// The refusal for a copy of the gate with no layout.mts beside it (a broken install: every route ships the module), and its route.
export const LAYOUT_MISSING_TEXT = "Blocked: the commit gate's layout module is missing beside it - run /alfred-code:update";
export const LAYOUT_MISSING_ROUTE = 'run /alfred-code:update';
// The block row's branch for that refusal (`BLOCK_DETAIL.branch`).
export const LAYOUT_MISSING_BRANCH = 'layout-missing';
// The empty tree's id in each object format (sha1, then sha256): what a session that began on an unborn HEAD measures from.
// Source: `git hash-object -t tree --stdin </dev/null`, run in a repository of each format.
export const EMPTY_TREE_IDS: ReadonlySet<string> = new Set([
  '4b825dc642cb6eb9a060e54bf8d69288fbee4904',
  '6ef19b41225c5369f1c104d45d8d85efa9b057b53b14b4b9b939dd74decc5321',
]);
// A name from a `+++ ` header: git ends a name holding a space with a TAB, and C-quotes one holding a
// quote, a backslash or a control character (core.quotePath=false keeps every other byte as written).
export function headerName(raw: string) {
  let s = raw.replace(/\t$/, '');
  if (s.length > 1 && s.startsWith('"') && s.endsWith('"')) {
    const ESC: Record<string, number> = { a: 7, b: 8, t: 9, n: 10, v: 11, f: 12, r: 13 };
    const bytes: number[] = [];
    const body = s.slice(1, -1);
    for (let i = 0; i < body.length; i++) {
      if (body[i] !== '\\') {
        const ch = String.fromCodePoint((body.codePointAt(i) as number));
        i += ch.length - 1;
        bytes.push(...Buffer.from(ch));
        continue;
      }
      const octal = /^[0-7]{3}/.exec(body.slice(i + 1));
      if (octal) { bytes.push(parseInt(octal[0], 8)); i += 3; continue; }
      const c = body[++i] ?? '';
      bytes.push(ESC[c] ?? c.charCodeAt(0));
    }
    s = Buffer.from(bytes).toString('utf8');
  }
  return s.replace(/^b\//, '');
}

// ---- Does the user's no name the call's own act? ----
// One closed reader for the push, the pull request and the commit (branch re-review, rules J1 to J7). Each act of a call
// is judged alone. A NAMED no is one of the shapes below; a BARE one is a stop word that is the whole message or its
// whole last clause. A past tense, a question and a clause about someone else match no shape, so they refuse nothing.
export type Act = 'push' | 'merge' | 'release' | 'force' | 'pr' | 'commit';
// Does a no with a target of its own ('don't push to main') reach this call?
export type Goes = (branch: string) => boolean;

const APOSTROPHE_RE = /[\u2018\u2019\u201B]/g;
// text the user carries, not says: a pasted block, a quoted or coded span, a quoted line
const CARRIED_RE = /<pasted_content\b[\s\S]*?<\/pasted_content[^>]*>|```[\s\S]*?```|`[^`\n]*`|"[^"\n]*"|\u201C[^\u201C\u201D\n]*\u201D|^[ \t]*>[^\n]*$/gm;
const SENTENCES_RE = /(?:[!?\n]|\.{2,}|\.(?![\p{L}\\/]))+/u;
const CLAUSES_RE = /[,;:()[\]]| [-\u2013\u2014]+ | (?:but|then) | and (?=(?:do not|don'?t|never|no|not|open|push|merge)\b)/i;
// runs of blanks are folded first: the split patterns are quadratic over a long one
export const clausesOf = (text: string): string[] => String(text).replace(APOSTROPHE_RE, "'").replace(CARRIED_RE, ' x ').replace(/[^\S\n]+/g, ' ')
  .split(SENTENCES_RE).flatMap((sentence) => sentence.split(CLAUSES_RE)).map((c) => c.trim()).filter(Boolean);

const STOPS = String.raw`(?:no thanks|nope|no|stop(?: there| here| it| that| please)?|wait(?: a (?:sec|second|minute|moment))?|hold (?:on(?: a (?:sec|second|minute))?|off|it)|hold|hang on(?: a (?:sec|second|minute))?|not yet|not now|don'?t(?: do (?:it|that))?|do not(?: do (?:it|that))?|cancel(?: (?:it|that))?|abort|halt|pause|never ?mind)`;
const FILL = String.raw`(?:ok|okay|oh|hmm|actually|please|pls|sorry|hey|yes|and|but|so|just|for now|yet|now|then|thanks|thank you)`;
// a clause of stop words and filler alone
const BARE_RE = new RegExp(String.raw`^(?:${FILL} )*${STOPS}(?: (?:${STOPS}|${FILL}))*$`, 'i');
const FILL_ONLY_RE = new RegExp(String.raw`^${FILL}(?: ${FILL})*$`, 'i');
// the words that count as a first clause with other words after it, in a typed message
const FIRST_RE = /^(?:(?:ok|okay|oh|hmm|please|actually) )*(?:stop|cancel|abort|halt|not yet|hold off)(?: please)?$/i;
const LATER_RE = /^\W*(?:later|let me look first)\W*$/i;
const FILLER_RE = /^(?:(?:(?:ok|okay|and|but|so|also|actually|please|then|just|now|oh|hmm|yes|sorry|hey|wait(?! (?:before|with|on)\b))\b|no(?= (?:do not|don'?t|never|wait)\b)) ?)+(?=\S)/i;
export const bareNo = (clause: string): boolean => BARE_RE.test(clause);
// Is the message's last clause, or the whole of it, a bare no? 'push it, then stop' asks for the push first.
const tailBare = (said: string, clauses: readonly string[]): boolean => {
  if (/\bthen stop\W*$/i.test(said)) return false;
  for (let i = clauses.length - 1; i >= 0; i -= 1) {
    if (bareNo(clauses[i] as string)) return true;
    if (!FILL_ONLY_RE.test(clauses[i] as string)) return false;
  }
  return false;
};

const VERB = String.raw`(?:(?<force>force[ -]?push(?:ing)?)|(?<verb>push(?:ing)?|publish(?:ing)?|ship(?:ping)?|merg(?:e|ing)|land(?:ing)?|releas(?:e|ing)|tag(?:ging)?|commit(?:ting)?))`;
const PR = String.raw`(?:PR|pull[ -]?request|MR|merge request)(?!\s+(?:description|title|body|template|comment|review|text|link|page)s?\b)`;
const OPENS = String.raw`(?:open|create|raise|submit|make|file|publish)(?:ing)?`;
const A_PR = String.raw`(?:(?:a|an|the|any|this)\s+)?(?:(?:new|draft|second)\s+)?${PR}\b`;
// who is told: the reader of the message, never a third party and never the past
const NEG = String.raw`(?:(?:please\s+)?(?:don'?t|do not|never)|you (?:should not|shouldn'?t|must not|mustn'?t|can'?t|cannot|may not|don'?t|do not|are not to|will not)`
  + String.raw`|we (?:(?:should |must )?not|don'?t|do not|won'?t|will not|aren'?t|are not|shouldn'?t)|we're not|i (?:don'?t|do not) want (?:you |us )?to|i'?d rather (?:you )?not`
  + String.raw`|let'?s not|let us not|better not|should not|shouldn'?t|must not|not ready to|i'?m not ready to|not)`;
const ADV = String.raw`(?:(?:ever|yet|be|just|actually|even|automatically|to|go ahead and|try to|start to|start)\s+){0,2}`;
const TAIL = String.raw`(?=\s*$|\s+(?:yet|for|today|tonight|tomorrow|please|now|until|till|before|to|on|of|this|thanks|at all|needed|required|necessary)\b)`;
const WORD_NOUN = String.raw`(?:push(?:ing)?|merg(?:e|ing)|releas(?:e|ing)|publish(?:ing)?|commit(?:ting)?|tag(?:ging)?)`;
const ME = String.raw`i(?:'ll| will)`;

// each shape that says no to a verb of VERB
const ACT_SHAPES = [
  new RegExp(String.raw`^${NEG}\s+${ADV}${VERB}(?![\w-])`, 'i'),
  new RegExp(String.raw`^${NEG}\s+${ADV}\w+\s+(?:or|nor)\s+${VERB}(?![\w-])`, 'i'),
  new RegExp(String.raw`^neither\s+${VERB}(?![\w-])`, 'i'),
  new RegExp(String.raw`^neither\s+\w+\s+nor\s+${VERB}(?![\w-])`, 'i'),
  new RegExp(String.raw`^(?:please\s+)?(?:stop|hold(?: off)?(?: on| with)?|wait (?:with|on)|cancel|skip|abort|halt|pause|forget(?: about)?)\s+(?:(?:the|that|this)\s+)?${VERB}${TAIL}`, 'i'),
  new RegExp(String.raw`^(?:no|not)\s+(?:(?:a|the|any)\s+)?(?<verb>${WORD_NOUN})${TAIL}`, 'i'),
  /^no (?<force>force[ -]?push(?:ing|es)?|--force)(?![\w-])/i,
  /\bwithout (?<force>(?:--)?forc(?:e|ing)(?:[ -]?push(?:ing)?)?)\b/i,
  new RegExp(String.raw`^(?:the\s+)?(?<verb>${WORD_NOUN})\s+(?:is|stays|should be)\s+(?:off|on hold|not (?:needed|necessary|required|wanted|allowed|yet|now|today))\b`, 'i'),
  new RegExp(String.raw`^(?:the\s+)?(?<verb>${WORD_NOUN})\s+(?:can|has to|must|should)\s+wait\b`, 'i'),
  new RegExp(String.raw`^nothing (?:gets|is|should be|goes) (?<verb>push|merg|releas|publish|committ?)(?:ed)\b`, 'i'),
  /^i don'?t want (?:this|it|that|them) (?<verb>push|merg|releas|publish|committ)ed\b/i,
  new RegExp(String.raw`^(?:wait |let me \w+ )before (?:you )?${VERB}(?![\w-])`, 'i'),
  new RegExp(String.raw`^leave (?:the )?(?<verb>${WORD_NOUN}) (?:to|for) me\b`, 'i'),
  new RegExp(String.raw`^${VERB}(?:\s+(?:it|this|that))?(?:\s+to \S+)?\s+(?:later|tomorrow|tonight|after (?:i|we)|once i|when i)\b`, 'i'),
  new RegExp(String.raw`^${ME} (?:do (?:the )?)?(?<verb>push|merge|commit|release|tag)(?: (?:it|this|that))?$`, 'i'),
  new RegExp(String.raw`^(?:i(?:'ll| will| am going to| want to)?\s+(?:\w+ and )?)?${VERB}\b.*\bmyself\b`, 'i'),
  new RegExp(String.raw`\bwithout\s+(?<verb>pushing|merging|releasing|publishing|committing)\b`, 'i'),
];
// each shape that says no to the pull request
const PR_SHAPES = [
  new RegExp(String.raw`^${NEG}\s+${ADV}${OPENS}\s+(?:up\s+)?${A_PR}`, 'i'),
  new RegExp(String.raw`^(?:please\s+)?(?:open|create|make|raise|submit)\s+no\s+(?:new\s+)?${PR}\b`, 'i'),
  new RegExp(String.raw`^(?:please\s+)?(?:stop|hold(?: off)?(?: on| with)?|wait (?:with|on)|cancel|skip|forget(?: about)?)\s+(?:(?:opening|creating|making|raising)\s+)?${A_PR}`, 'i'),
  new RegExp(String.raw`^(?:no|not)\s+(?:(?:a|the|any)\s+)?${PR}${TAIL}`, 'i'),
  new RegExp(String.raw`^(?:the\s+)?${PR}\s+(?:(?:is not (?:needed|necessary|required|wanted)|(?:can|should) wait)\b|(?:later|tomorrow)$)`, 'i'),
  new RegExp(String.raw`^${ME} (?:open|create|make|raise)\s+${A_PR}`, 'i'),
  new RegExp(String.raw`^leave\s+${A_PR}\s+(?:for later|to me|for me)\b`, 'i'),
  new RegExp(String.raw`\bwithout\s+(?:opening\s+|creating\s+|making\s+)?${A_PR}`, 'i'),
  new RegExp(String.raw`\b(?:(?:we|i) (?:don'?t|do not) need|no need for)\s+${A_PR}`, 'i'),
];
const LOCAL_RE = /^(?:leave|keep) (?:it|this|them|the branch) (?:unpushed|local|unmerged)\b|^(?:pushing|publishing) is off\b/i;
// the whole change left uncommitted; one file left so is no no
const LEFT_ALL_RE = /\b(?:leave|keep) (?:it|this|that|them|everything|all(?: of it)?|the (?:changes|work|diff)) uncommitted\b/i;
// a push named for a registry or for tags is not this push
const OTHER_PUSH_RE = /^\s*(?:(?:the\s+)?(?:tags?|package)\b|(?:\S+\s+){0,3}?to (?:the\s+)?(?:npm|pypi|nuget|crates|maven|registry|marketplace|docker ?hub|app ?store|play store)\b)/i;
// 'ship' and 'commit' take an object of their own ('do not commit the .env file'), so only a bare or a pointing one counts
const OWN_OBJECT_RE = /^\s*$|^\s+(?:it|this|that|them|anything|yet|now|today|tonight|tomorrow|later|for|until|till|before|unless|without|because|so|at all|to|on|please|just|there|here|myself|or|nor|the (?:branch|commits?|changes|code|work)|my (?:changes|branch|commits|work))\b/i;
// a branch a no names: after 'to', a main branch, or a name with a slash
const TARGET_RE = /^\s*(?:(?:it|this|that|anything|directly|straight)\s+){0,2}(?<to>(?:to|into|onto)\s+)?(?:(?:origin|upstream)[/ ])?(?:the\s+)?(?<name>[\w./-]*[\w-])/i;
const NO_BRANCH_RE = /^(?:origin|upstream|remote|github|gitlab|it|this|that|them|anything|yet|now|today|tonight|tomorrow|branch|tags?|package|a|an|my|our|your)$/i;
function targetOf(after: string): string {
  const { to, name = '' } = TARGET_RE.exec(after)?.groups || {};
  if (!name || NO_BRANCH_RE.test(name)) return '';
  return to || /^(?:main|master|develop|trunk)$|\//i.test(name) ? name : '';
}

// `asking`: the verb is in a question, so any object of it is what the question asks about.
function actsNamed(clause: string, match: RegExpExecArray, asking = false): Act[] {
  if (match.groups?.['force']) return ['force'];
  const verb = (match.groups?.['verb'] || '').toLowerCase();
  const after = clause.slice(match.index + match[0].length);
  if (/^(?:merg|land)/.test(verb)) return ['merge'];
  if (/^(?:releas|tag)/.test(verb)) return ['release'];
  if (/^commit/.test(verb)) return asking || OWN_OBJECT_RE.test(after) ? ['commit'] : [];
  if (/^ship/.test(verb)) return OWN_OBJECT_RE.test(after) ? ['push', 'release'] : [];
  if (/^publish/.test(verb)) return OTHER_PUSH_RE.test(after) ? [] : ['push', 'release'];
  return /^\s*(?:the\s+)?tags?\b/i.test(after) ? ['release'] : OTHER_PUSH_RE.test(after) ? [] : ['push'];
}
// Does this clause say no to one of these acts, by name? A bare word is not read here.
export function namesNo(clause: string, acts: readonly Act[], goes?: Goes): boolean {
  const said = clause.replace(FILLER_RE, '');
  if (acts.includes('pr') && PR_SHAPES.some((shape) => shape.test(said))) return true;
  if (acts.includes('push') && LOCAL_RE.test(said)) return true;
  if (acts.includes('commit') && LEFT_ALL_RE.test(said)) return true;
  return ACT_SHAPES.some((shape) => {
    const match = shape.exec(said);
    if (!match || !actsNamed(said, match).some((act) => acts.includes(act))) return false;
    const target = goes && /^(?:push|publish)/i.test(match.groups?.['verb'] || '') ? targetOf(said.slice(match.index + match[0].length)) : '';
    return !target || goes!(target);
  });
}
const DIDNT_RE = /^(?:(?:you|it|that|this)\s+)(?:didn'?t|did not|haven'?t|have not|hasn'?t|has not)\s+(?:get\s+)?(?:commit(?:ted)?|(?:push|publish|ship)(?:ed)?)(?:\s+(?:it|this|that|yet|last time))*$/i;
// Is a message still an ask for a push once the clauses are dropped that only say what did not happen, or say no to
// another act ('never force push', 'do not merge it')? Every other clause stays, and `asks` judges what is left.
export function asksDespite(text: string, asks: (said: string) => boolean, goes?: Goes): boolean {
  const clauses = clausesOf(text);
  // a no of another act, of a registry or of a branch this push does not go to
  const elsewhere = (c: string) => [...ACT_SHAPES, ...PR_SHAPES].some((shape) => shape.test(c.replace(FILLER_RE, ''))) && !namesNo(c, ['push'], goes);
  const rest = clauses.filter((c) => !DIDNT_RE.test(c) && !elsewhere(c));
  return rest.length > 0 && rest.length < clauses.length && !bareNo(clauses[0] as string) && asks(rest.join(', '));
}
// --- what one message says of one act
const gateOf = (act: Act) => (act === 'commit' ? 'COMMIT-GATE' : 'PUSH-GATE');
const NAMES: Record<Act, RegExp> = { push: /push|publish|ship/i, force: /forc/i, merge: /merg|land/i, release: /releas|tag/i, commit: /commit|land/i, pr: /\b(?:PR|MR|pull[ -]?request|merge request)\b/i };
const ACT_WORD_RE = /commit|push|publish|releas|ship|merg|land|tag|\bPR\b|\bMR\b|pull[ -]?request/i;
const asksIn = (text: string, gate: string): boolean => ACT_WORD_RE.test(text) && readTurn(text, gate).asks;
const PR_NOW_RE = /^(?:(?:ok|okay|yes|now|and|so|fixed|then) )*(?:(?:the )?(?:PR|pull request)(?: (?:please|now|too|time))?|PR it|(?:go ahead with|time for|let'?s open|open|create) (?:(?:the|a) )?(?:PR|pull request|one|it)(?: now)?)$/i;
const namesYes = (part: string, act: Act): boolean => (act === 'pr'
  ? PR_NOW_RE.test(part) || (namesPr(part) && asksIn(part, 'PUSH-GATE'))
  : NAMES[act].test(part) && asksIn(part, gateOf(act)));
const anyYes = (part: string): boolean => asksIn(part, 'PUSH-GATE') || asksIn(part, 'COMMIT-GATE');
// the words that lift a named no without naming the act again
const liftsNamed = (part: string, act: Act): boolean => {
  const m = /^(?:(?:ok|okay|yes|fine|so|and|good|sorry) )*(?:now you can|you can now|ok(?:ay)? now|now|go ahead with (?:the )?(?<what>\w+(?: request)?))$/i.exec(part);
  return !!m && (!m.groups?.['what'] || NAMES[act].test(m.groups['what']));
};
const GO_RE = new RegExp(String.raw`^(?:(?:${FILL}|fine|good|better|great|alright) )*(?:go on|go ahead(?: and do it)?|go for it|continue|carry on|resume|proceed|keep going|do it|yes|yep|ok(?:ay)? now|now you can|you can now)(?: ${FILL})*$`, 'i');
const goAhead = (clauses: readonly string[]) => clauses.some((c) => GO_RE.test(c)) && clauses.every((c) => GO_RE.test(c) || /^(?:ok|okay|fine|good|better|great|alright|sorry|thanks)$/i.test(c));
// A message that holds none of these words says no to nothing, so it is read for a yes alone.
const MAY_REFUSE_RE = /\b(?:no|nope|not|nothing|cannot|don'?t|won'?t|can'?t|shouldn'?t|mustn'?t|aren'?t|never|stop|wait|hold|hang|cancel|skip|abort|halt|pause|forget|without|later|leave|keep|myself|neither|off|uncommitted|tomorrow|tonight|i'?ll|i will|before|after|once|when|can|has to|must|should)\b/i;
export const mayRefuse = (said: string): boolean => MAY_REFUSE_RE.test(said.replace(APOSTROPHE_RE, "'"));

// true: a no stands. false: a yes to this act. 'lift': a yes or a go-ahead, which lifts an older BARE no only. null: neither.
export function turnSays(said: string, act: Act, kind: 'typed' | 'notice' | 'rejected', lifted: boolean, goes?: Goes): boolean | 'lift' | null {
  if (kind === 'typed' && !mayRefuse(said)) {
    const clauses = clausesOf(said);
    if (clauses.some((c) => liftsNamed(c, act)) || (NAMES[act].test(said) && asksIn(said, gateOf(act))) || (act === 'pr' && clauses.some((c) => PR_NOW_RE.test(c)))) return false;
    return anyYes(said) || goAhead(clauses) ? 'lift' : null;
  }
  const clauses = clausesOf(said);
  const named = (c: string) => namesNo(c, [act], goes);
  if (kind === 'notice') return clauses.some(named) || FIRST_RE.test(clauses[0] || '') ? true : null;
  if (kind === 'rejected') {
    const whole = LATER_RE.test(said) || (tailBare(said, clauses) && clauses.every((c) => bareNo(c) || FILL_ONLY_RE.test(c)));
    return whole || clauses.some(named) ? true : null;
  }
  if (!lifted && tailBare(said, clauses)) return true;
  let lifts = false;
  for (let i = clauses.length - 1; i >= 0; i -= 1) {
    const part = clauses[i] as string;
    if (named(part)) return true;
    if (liftsNamed(part, act) || namesYes(part, act)) return false;
    lifts ||= anyYes(part);
  }
  if (!lifted && !lifts && FIRST_RE.test(clauses[0] || '')) return true;
  // an ask a clause split cut in two
  if (NAMES[act].test(said) && asksIn(said, gateOf(act))) return false;
  return lifts || goAhead(clauses) ? 'lift' : null;
}

// Does the question ask for one of these acts itself? 'Run the suite before the push?' only mentions it, and a commit
// question with a narrower object than the change ('Commit the lockfile too?') asks for no commit.
const LEAD = String.raw`^(?:(?:and|also|so|ok|okay|now|then)\s+)*(?:(?:shall|should|can|may)\s+(?:i|we)\s+|(?:do you want|want|would you like)\s+(?:me\s+)?to\s+|(?:ready|is it (?:ok|okay)|ok|okay|happy for me) to\s+|(?:proceed|go ahead|ok|okay) with\s+(?:(?:the|a)\s+)?)?(?:(?:also|now|then)\s+)?`;
const ASKS_VERB_RE = new RegExp(String.raw`${LEAD}${VERB}(?![\w-])`, 'i');
const ASKS_PR_RE = new RegExp(String.raw`${LEAD}${OPENS}\s+(?:up\s+)?${A_PR}`, 'i');
// making, creating or adding the commit is the commit; with another object it is another act
const ASKS_MADE_RE = new RegExp(String.raw`${LEAD}(?:create|make|add)\s+(?:(?:a|an|the|this|that|one|another|new|single)\s+){0,2}commit(?![\w-]|${NOUN_AFTER.source.slice(1)})`, 'i');
const NARROWER_RE =/\b(?:too|also|as well|new branch|separately|per)\b/i;
export function asksFor(question: string, acts: readonly Act[]): boolean {
  const whole = String(question).replace(/\s+/g, ' ');
  // the stack's own push asks that end on no question mark
  if (acts.includes('push') && /\bnot pushed to\b|^You asked for this push\b/i.test(whole)) return true;
  const sentences = whole.split(/(?<=[.!?]) /).filter(Boolean);
  const asked = sentences.findLast((s) => /\?["')\]]*$/.test(s)) || sentences.at(-1) || '';
  return asked.split(/[,:]| (?:and|then|or) | [&+\u2013\u2014-]+ /i).map((c) => c.trim().replace(/\?+$/, '')).some((clause) => {
    if (acts.includes('pr') && ASKS_PR_RE.test(clause)) return true;
    if (acts.includes('commit') && ASKS_MADE_RE.test(clause) && !NARROWER_RE.test(clause)) return true;
    const match = ASKS_VERB_RE.exec(clause);
    return !!match && actsNamed(clause, match, true).some((act) => acts.includes(act) && !(act === 'commit' && NARROWER_RE.test(clause)));
  });
}
// A picked or free answer that is a no to the act its question asks for, however it goes on.
const NO_ANSWER_RE = /^\s*(?:(?:hold|no|not yet|not now|cancel|wait|later|stop|don'?t|do not|leave it for me|leave it uncommitted|i'?ll do it)(?![\w-])|skip(?=\s*$|\s+(?:it|this|that|for now)\b))/i;
const PR_YES_RE = /^\s*(?:yes|ok(?:ay)?|sure|go ahead|do it|open|create)(?![\w-])/i;
const EVERY_ACT: readonly Act[] = ['push', 'merge', 'release', 'force', 'pr', 'commit'];
// What one ask call's answers say of one act, in turnSays' terms. A no counts on a question that asks for the act, or
// where the answer names it. A no on the asking question wins; a yes there wins over a no elsewhere.
export function picksSay(picks: ReadonlyArray<readonly [string, string]>, act: Act, user: boolean,
  consents: (question: string, label: string, gate: string) => boolean, goes?: Goes): boolean | 'lift' | null {
  let yesAsked = false;
  let noElsewhere = false;
  let yesElsewhere = false;
  let yes = false;
  for (const question of new Set(picks.map(([q]) => q))) {
    const ones = picks.filter(([q]) => q === question).map(([, one]) => one);
    const whole = (ones[0] as string).replace(APOSTROPHE_RE, "'");
    const asked = asksFor(question, [act]);
    const clauses = clausesOf(whole);
    // 'Don't push' on 'Commit and push?' names its own act: a no to that one alone
    const other = clauses.some((c) => namesNo(c, EVERY_ACT) && !namesNo(c, [act]));
    const no = clauses.some((c) => namesNo(c, [act], goes)) || (asked && !other && (NO_ANSWER_RE.test(whole) || bareNo(clauses[0] || '')));
    if (no && asked) return true;
    if (no) { noElsewhere = true; continue; }
    if (!user) continue;
    const consented = ones.some((one) => consents(question, one, gateOf(act)));
    const mine = act === 'pr' ? (asked && PR_YES_RE.test(whole)) || (namesPr(whole) && consented) : consented && (asked || NAMES[act].test(whole));
    if (mine && asked) yesAsked = true;
    else if (mine) yesElsewhere = true;
    yes ||= consented || ones.some((one) => consents(question, one, 'PUSH-GATE') || consents(question, one, 'COMMIT-GATE'));
  }
  if (yesAsked) return false;
  return noElsewhere ? true : yesElsewhere ? false : yes ? 'lift' : null;
}

// What a call does, as the no is read against it, from each push's parsed words. null: a push the reader could not
// parse, so every act counts.
export function callActs(call: { pushes: ReadonlyArray<ReadonlyArray<string>> | null, merges: boolean, forgeMerge: boolean }): Act[] {
  if (!call.pushes) return ['push', 'force', 'release', 'merge'];
  const words = call.pushes.flat();
  const acts: Act[] = call.pushes.length || !call.forgeMerge ? ['push'] : [];
  if (call.merges || call.forgeMerge) acts.push('merge');
  if (words.some((w) => /^(?:--force(?:-with-lease|-if-includes)?(?:=|$)|--mirror$|-[A-Za-z]*f|\+)/.test(w))) acts.push('force');
  if (words.some((w) => /^(?:--tags|--follow-tags|--mirror|tag)$|refs\/tags\/|^\+?v?\d+\.\d+/.test(w))) acts.push('release');
  return acts;
}

// The release a call makes with a forge CLI (J8), read per parsed command; the whole text where the parse fails.
const RELEASE_RE = /^(?:\w+=\S* )*(?:\S*[\\/])?(?:gh|glab)(?:\.exe)? (?:(?:-R|--repo)[ =]\S+ )?release create(?![\w-])/;
export function createdRelease(command: string, parsed: { cmds: ReadonlyArray<{ words: ReadonlyArray<{ s: number, e: number }> }> } | null | undefined): string {
  const texts = parsed ? parsed.cmds.filter((k) => k.words.length).map((k) => command.slice(k.words[0]!.s, k.words.at(-1)!.e)) : command.split(/[;&|\n]+/);
  return texts.map((t) => t.replace(/\s+/g, ' ').trim()).find((t) => RELEASE_RE.test(t))?.slice(0, 80) || '';
}

type Opened = { concept: string, at?: number, end?: number, strength?: string };
type Opener = { CONCEPTS: { CREATE: string }, classify: (p: unknown) => Opened | null, classifyCommand: (c: string, cwd: string, o: object) => Opened[] };
// The pull request a call opens. A parse that throws counts as a call that may open one, so a refused one stays refused.
export function createdPr(forge: unknown, call: { mcp: boolean, payload: { tool_name?: unknown }, command: string, cwd: string, parsed: unknown }): { at: number, act: string } | null {
  const lib = forge as Opener;
  const tool = String(call.payload.tool_name).replace(/^mcp__/, '');
  try {
    const found = call.mcp ? lib.classify(call.payload) : call.parsed ? lib.classifyCommand(call.command, call.cwd, { parsed: call.parsed }).find((r) => r.concept === lib.CONCEPTS.CREATE) : null;
    if (!found || found.strength !== 'known' || found.concept !== lib.CONCEPTS.CREATE) return null;
    return call.mcp ? { at: 0, act: tool } : { at: found.at as number, act: call.command.slice(found.at, found.end).trim().replace(/\s+/g, ' ') };
  } catch {
    if (call.mcp) return { at: 0, act: tool };
    return /(?:^|[\s;&|(/])(?:gh|glab|az|tea)\s/.test(call.command) ? { at: 0, act: 'a forge call the gate could not read' } : null;
  }
}
