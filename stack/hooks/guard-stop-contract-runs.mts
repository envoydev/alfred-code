// guard-stop-contract-runs.mts - the build and test run classifier, the red-run patterns, the prose and background-work patterns and the done gate's run readers.
// A part of guard-stop-contract-command.mts: each name was a const or function of its main that used no local of main, moved here whole. It loads once beside it.
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import type { Block, Edit, Row, StrategyFacts, ToolInput } from './guard-stop-contract-types.mts';
import { resultText, typedWords } from './guard-stop-contract-patterns.mts';
const require = createRequire(import.meta.url);
// --- build and test runs: one classifier for the two method triggers -----------------------------
// A command is a build or test run when one of its segments STARTS with a known runner, after env
// assignments and wrappers (npx, time, env). Quoted strings and heredoc bodies are arguments, never
// the command: `grep -rn "npm test" docs` is a search. The KIND names the runner; the KEY is the run
// as typed, less its wrappers and redirections - `npm test` piped to `tail` is the same run as
// `npm test`, and `npm test -- -t cart` is a scoped run of it. This list is NARROW on purpose: a
// runner it misses costs the rationalization probe one row. The done gate asks a wider question below.
export const SHELL_TOOL_RE = /^(?:Bash|PowerShell)$/;
export const RUNNERS: Array<[RegExp, (m: RegExpExecArray) => string]> = [
  [/^(jest|vitest|mocha|ava|karma|pytest|tsc|playwright\s+test|cypress\s+run)(?=\s|$)/, (m) => (m[1] ?? '').replace(/\s+/g, ' ')],
  [/^(npm|pnpm|yarn|bun)\s+(?:run\s+)?(?!lint)(t|test|build|[\w:.-]*(?:test|build|check|typecheck|compile)[\w:.-]*)(?=\s|$)/, (m) => `${m[1]} ${m[2]}`],
  [/^node\s+(?:--[\w-]+(?:=\S+)?\s+)*--test(?=\s|$)/, () => 'node --test'],
  [/^(?:python3?|py)\s+-m\s+(pytest|unittest)(?=\s|$)/, (m) => m[1] ?? ''],
  [/^dotnet\s+(build|test)(?=\s|$)/, (m) => `dotnet ${m[1]}`],
  [/^(ng|nx)\s+(build|test)(?=\s|$)/, (m) => `${m[1]} ${m[2]}`],
  [/^go\s+(build|test|vet)(?=\s|$)/, (m) => `go ${m[1]}`],
  [/^cargo\s+(build|test|check|clippy|nextest)(?=\s|$)/, (m) => `cargo ${m[1]}`],
  [/^(?:\.[\\/])?(mvnw?|gradlew?)(?:\.bat|\.cmd)?(?:\s+-[\w.=:-]+)*(?:\s+[\w:-]+)*?\s+(test|verify|package|install|compile|build|check|assemble)(?=\s|$)/, (m) => `${(m[1] ?? '').replace(/w$/, '')} ${m[2]}`],
];
export const WRAPPER_RE = /^(?:[A-Za-z_]\w*=\S*|time|timeout\s+\S+|command|exec|nice|sudo|env(?:\s+-u\s+\S+|\s+-\w+)*|npx(?:\s+-[-\w]+)*|bunx|(?:pnpm|yarn)\s+(?:exec|dlx))\s+/;
export const stripWrappers = (seg: string, re: RegExp): string => { for (let prev = ''; prev !== seg;) { prev = seg; seg = seg.replace(re, ''); } return seg; };
export function buildTestRun(command: unknown): { kind: string, key: string } | null {
  const cmd = String(command || '')
    .replace(/<<-?\s*['"]?(\w+)['"]?[\s\S]*?\n\s*\1(?=\s|$)/g, ' ')
    .replace(/'[^'\n]*'|"(?:[^"\\\n]|\\.)*"/g, ' ')
    .replace(/\d*[<>]&\d*-?|&>>?/g, ' ');
  for (const raw of cmd.split(/&&|\|\||[;|&\n]/)) {
    const seg = stripWrappers(raw.trim().replace(/^[({]+\s*/, ''), WRAPPER_RE);
    for (const [re, name] of RUNNERS) {
      const m = re.exec(seg);
      if (m) return { kind: name(m), key: seg.replace(/\s*\d*>>?\s*\S+/g, '').replace(/\s+/g, ' ').trim() };
    }
  }
  return null;
}
export const buildTestKind = (command: unknown) => buildTestRun(command)?.kind || null;
// --- a red build or test run, as the runner reports it ------------------------------------------------
// Read by the rationalization probe of the Stop branch, in guard-stop-contract-stop-1.mts. A piped run (`npm test | tail`) exits 0 whatever the tests
// did, so the runner's own red summary is read too. Nx's own verdict joins the list (audit 2026-10-10 C02, 5e550019:
// 'Running target test for 25 projects failed' and 'Failed tasks:' were a real red run the probe never saw). The
// PostToolUse root-cause probe that also read it was dropped in the deep hooks review 2026-10-16 (27,380 async runs for
// 250 rows nobody read).
export const RED_SUMMARY_RE = /(?:^|\n)\s*(?:ℹ|#)\s*fail\s+[1-9]|\b[1-9]\d*\s+(?:failed|failing)\b|\bFailed:\s*[1-9]|\bBuild FAILED\b|\bBUILD (?:FAILED|FAILURE)\b|\berror (?:TS|CS|NG|MSB|NETSDK)\d+|(?:^|\n)npm (?:ERR!|error)\s|(?:^|\n)\s*FAIL\s|(?:^|\n)--- FAIL:|test result: FAILED|✘ \[ERROR\]|\berror\[E\d{4}\]|\berror: could not compile\b|\bRunning targets? \S+ for \d+ projects? failed\b|(?:^|\n)\s*Failed tasks:|(?:^|\n)\s*not ok \d+\b/;
// The Angular CLI's own verdict is a bare `Error:` line - too common in a passing run's logs to read
// as red for any other runner.
export const NG_RED_RE = /(?:^|\n)Error: /;
// A run that SKIPPED tests says so in its own summary (node --test, jest, vitest, pytest, mocha's
// 'pending', dotnet's 'Skipped:'); an edit that adds a skip marker skips one at the source. Both are
// what that rationalization probe counts as something to dismiss, beside a red run.
export const SKIPPED_RE = /(?:^|\n)\s*(?:ℹ|#)\s*(?:skipped|skip)\s+[1-9]|\b[1-9]\d*\s+(?:skipped|pending)\b|\bSkipped:\s*[1-9]/;
export const SKIP_MARKER_RE = /\b(?:it|test|describe|context)\.skip\s*\(|\bx(?:it|test|describe)\s*\(|\bSkip\s*=\s*["']|@pytest\.mark\.skip|\bt\.skip\s*\(|\[Ignore\b|@Disabled\b|\{\s*skip\s*:\s*true/;
// The CLOCK the same offer is judged against in the AskUserQuestion branch (never in the Stop
// branch, which blocks). Context is not the only thing that makes a resume worth it: 63.5% of the
// audited collection's cache-read was paid under the 1M window's own trigger, and the flows' stop
// contracts already say 'spans hours, or resumes after an idle gap' - as prose, which slipped in 3
// of 3 bundles that tested it. Hours, not tokens, and `0` switches this route off. Since the idle
// offer's wait follows the prompt cache (usage audit 2026-11-03 U16, fresh-session.mts idleWait), the
// knob's default is 'follow the cache' - and this route keeps its own 2h then: it judges how long the
// SESSION has been open as well as its longest gap, and a 5m cache life would put the note on nearly
// every ask. An explicit hour count still sets both routes.
export const CLOCK_HOURS = 2;
// `/clear` is NOT in this list. It matched the token quoted as report CONTENT - a turn merely
// describing session hygiene ('every <=130k session opened with `/clear` + resumed from a file')
// silenced the offer at PEAK context (A/B replay: with the token exit 0, with the same sentence in
// prose exit 2). A report about session hygiene will always contain the words; only an OFFER counts.
// ...and a close that MENTIONS a fresh session is not a close that OFFERS one. Measured: a turn
// recommending a future audit of ITSELF 'from a fresh session' silenced its own overdue offer at
// ~561k, which then fired 9 messages and 5,080,000 cache-read later. So the exemption needs the
// phrase AND a continuation cue in the same sentence - the mandated resume block, or the offer to
// carry THIS work on somewhere else. Cues that merely recommend something ('worth', 'recommend')
// are deliberately NOT in the list: they are what the missed close was made of.
export const FRESH_PHRASE = '(?:fresh session|new session|fresh chat)';
// `run` only as the imperative opening a clause ('Run `/x` in a new session', 5e550124) - the noun ('a separate run
// from a fresh session') recommends, like 'worth'.
export const FRESH_CUE = '(?:continu\\w+|resum\\w+|carry(?:ing)? (?:it|this|on)|pick(?:ing)? (?:it|this|the work) up'
  + '|restart\\w*|hand(?:ing)? (?:it|this) (?:off|over)|paste|plan file|resume block|move (?:it|this)|switch(?:ing)? to'
  + '|(?<=^|[.!?:;,\\n]\\s{0,3})(?:please\\s+|just\\s+)?run\\b)';
export const FRESH_RE = new RegExp(`${FRESH_CUE}[^.!?\\n]{0,80}${FRESH_PHRASE}|${FRESH_PHRASE}[^.!?\\n]{0,80}${FRESH_CUE}`, 'i');
// Decision-shaped prose endings measured in the corpus. Deliberately narrow: a plain
// clarifying question is not matched - only the offer-and-wait shapes that stalled sessions.
// The object class admits a dot that is NOT sentence-ending (`\.(?!\s|$)`): the plain
// `[^.?!\n]` excluded every dotted path, so 'Want me to update CLAUDE.md?' and the same offer
// naming `.gitignore` / `package.json` / `settings.json` / `SKILL.md` all escaped the gate - the
// offers most likely to be made in THIS repo were exactly the ones it could not see (measured
// across the audited corpus). A dot followed by space or end still terminates, so the match
// cannot span a sentence boundary.
// `your call` carries a negative lookbehind for `not `/`never `: the bare token matched inside a
// NEGATION, so 'the closure is held here, not your call' - a sentence stating that nothing is
// being asked - was blocked as an ask (measured: one step-12 post-check, 174,321 cache-read on the
// retried turn). A negated 'your call' is the opposite of an offer, and this hook's own denial
// texts prescribe that phrasing.
// The IMPERATIVE offer is the same stall without a question mark: 'Confirm you want that dropped,
// or I can stash it instead' held a real decision for 11.5 minutes and matched nothing here, since
// every shape above is either a question or a hand-back idiom (measured). An imperative addressed
// to the user, and an 'or I can X instead' alternative, are offers - they wait exactly like a '?'.
// The measured additions (7 findings, 7 bundles, each tested FALSE against the regex as it stood):
//   - the model QUOTES its own token, so the literal `say go` missed `say 'go'` and `Say 'allowed'`
//     five times in one session while the user's anger visibly escalated. The quoted form lives in
//     the CLAUSE-anchored pattern below, over the tokens the corpus actually asked for ('go',
//     'yes', 'allowed', 'proceed').
//   - 'if you say yes', 'Say yes and I'll build it' - the conditional hand-back; 52s later the user
//     asked 'Have you implemented?'.
//   - 'tell me to push and I'll run the push gate first' and a bare '...then tell me.' - the
//     imperative hand-back with no qualifier. Both live in the CLAUSE-anchored pattern below.
//   - 'Or let me do it: ...' - the bulleted two-path offer with no question mark; the 'or i can X
//     instead' alternative added earlier did not reach it.
// The audit 2026-10-10 additions (C15, each line tested FALSE against the regex as it stood, then replayed over every
// turn-ending close in the audited bundles before it went in): the quoted hand-back token followed by its condition
// ('Say 'commit' when you want them committed.' - the user asked 64 minutes later whether anything was left, 5e550037);
// the conditional offer either way round ('If you want a real confirmation, I can re-check...', 'I can do it if you
// want.', 'I can run that manual check now if you want;', 'I can start the M2 plan ... whenever you want' - 5e550040,
// 5e550032, 5e550118); the two-path offer with no question mark ('I can draft a plan for #9 and #10 next, or go
// through...') and the recommendation with its alternative ('My recommendation is to skip a full triage ... Otherwise
// this parity scope can stop here.' - the user typed 'Do recommendation' 2 minutes later, 5e550102).
// ...and the front-loaded offer 'Next I can drive the wizard in the browser, or pull the attachment first.' (audit 2026-10-20
// C45, 5e550123 L275: a decision left in prose, answered 18 s later with no ask).
// ...and 'May I <act>?' and 'If yes, type go' (the user's ruling, 2026-12-21). Both skip a match inside a quote opened on its line,
// right after a report's 'says:' / 'asked,' / 'prompt:', or on a line that opens with '>' or '|': printed output and another
// party's question ask the user nothing.
export const PROSE_ASK_RE = /\b(say the word|say go|if you say (?:yes|go|ok|so)\b|just say so|or let me [a-z]|want me to (?:[^.?!\n]|\.(?!\s|$)){0,80}\?|shall i (?:[^.?!\n]|\.(?!\s|$)){0,80}\?|should i (?:[^.?!\n]|\.(?!\s|$)){0,80}\?|(?<!\bnot )(?<!\bnever )your call\b|let me know (?:when\b|(?:if|whether)\s+(?:(?:i|we)\s+(?:should(?!\s+have\b)|shall)\b|to\b|you(?:'d|\s+would)\s+rather\b|you(?:'re|\s+are)\s+(?:happy|ok|okay|fine)\s+(?:with|for)\b|you(?:'d|\s+would)?\s+(?:want|like|prefer)\b|[^.?!\n]{0,120}?(?:\b(?:and|then)\s+i'?ll\s+(?:push|merge|commit|deploy|release|ship|publish)\b|\bbefore\s+(?:i|we)\s+(?:push|merge|commit|deploy|release|ship|publish)\b|\bshould\s+go\s+out\b)))|give me the word|tell me (if|when|whether) you want|tell me which\b|(?:tell|let) me (?:know )?(?:if|whether) (?:i|we) (?:should(?!\s+have\b)|shall)\b|confirm (you want|whether|if|that you)\b|or i can [^.\n]{0,60}\binstead\b|paste (this|that|it) and i'?ll|run this to unblock|i'?ll [^.\n]{0,60}(the moment|as soon as|once) you\b|worth your decision|say ['"‘’“”][^'"‘’“”\n]{1,24}['"‘’“”],? (?:when|whenever|once|if|and i)\b|if you(?:'d)? (?:want|like|prefer)\b[^.\n]{0,100}, i (?:can|could)\b|i (?:can|could) [^.\n]{0,100}\b(?:if|whenever) you(?:'d)? (?:want|like|prefer)\b|i can [^.\n]{0,80}\bnext,? or\b|(?<=(?:^|[.!?\n])\s{0,3})next,? i (?:can|could) [^.\n]{0,160}\bor\b|my recommendation is to\b[^\n]{0,240}\botherwise\b|may i (?<!(?:^|[\s(\[:])['"‘“`][^'"’”`\n]{0,80}may i )(?<!\b(?:asks|asked|says|said|wrote|writes|reads|prompts|shows|prompt)(?: (?:me|us|them))?[,:] may i )(?<!(?:^|\n)[ \t]{0,20}[>|][^\n]{0,300}may i )(?:[^.?!\n]|\.(?!\s|$)){0,120}\?|if (?<!(?:^|[\s(\[:])['"‘“`][^'"’”`\n]{0,80}if )(?<!\b(?:asks|asked|says|said|wrote|writes|reads|prompts|shows|prompt)(?: (?:me|us|them))?[,:] if )(?<!(?:^|\n)[ \t]{0,20}[>|][^\n]{0,300}if )(?:yes|so),? (?:type|reply|say|send) ['"‘’“”]?(?:go|yes|ok)\b)/i;
// A RETROSPECTIVE '(your call)' is a note about a decision the user already took, not an offer of
// one: 'Requirement recorded: 90% line coverage after exclusions (your call).' was blocked as an
// ask on a close that held no question at all (measured). The discriminator is narrow on purpose -
// the parenthetical AND a record verb in the same sentence - so a genuine 'keep both or drop one
// (your call)' still blocks.
// The closed `(your call)` was too literal: '(your call, environment-sensitive)' - the same
// retrospective note with one clause inside the parenthesis - was blocked on a close holding no
// question mark at all, and the forced retry cost 298,289 cache-read and ~6 minutes. The paren may
// carry a trailing clause; it still has to be a parenthetical beside a record verb.
export const RETRO_YOUR_CALL_RE = /\b(record(ed)?|noted?|logged|captured|set|chosen|decided|kept|applied|confirmed|excluded?|skipped|ran|run)\b[^.\n]{0,120}\(your call[^)\n]{0,60}\)/i;
// The imperative hand-backs, both anchored to a CLAUSE START, which is what keeps them off ordinary
// narration. Measured unheld: '...then tell me. From there I drive Task 4' (the user asked 'Why you
// stopped?' five minutes later) and 'tell me to push and I'll run the push gate first'. An offline
// replay over 348 real turn-ending closes in this account's transcripts is what set the two
// exclusions: without the clause anchor 'Did anything tell me to change how I read?' and 'the docs
// say yes to both spellings' block, and without the if/when/whether lookahead the closing courtesy
// 'Tell me if it happens again on 0.2.80' does - three false blocks bought for nothing, since
// 'tell me if/when/whether you want' is already an alternative above.
// The quoted token is the other measured half: the model writes its own hand-back word in quotes,
// so the literal `say go` saw none of the five asks it made in one session.
export const PROSE_ASK_CLAUSE_RE = /(?:^|[\n.;:,!?)\]-]\s*|\b(?:then|and|or|so|when|otherwise)\s+)(?:(?:just |please )?tell me\b(?!\s+(?:if|when|whenever|whether|why|what|how)\b)|(?:just |then )?say\s+['"‘’“”]?(?:go|yes|ok|okay|allowed|proceed|approved?)['"‘’“”]?\b)/i;
// loop-quality's two structural pauses - the run-start mode ask and the stage-close
// fresh-session ask - live in its SKILL.md as sentences, so the loop can word them as a statement
// that ends on no '?' ('Continue in a fresh session from the loops folder (recommended), or
// continue here.') and the question shape never sees them (improvement plan 2.5). Each needs the
// alternative offered, or a clause start, so a RECORD of the answer ('Mode: DELEGATED - the user
// chose to dispatch...', 'continue: fresh') and narration ('I'll close this stage once...') pass.
export const LOOP_ASK_RES = [
  /(?:^|[\n.;:!?]\s*)which mode\b/i,
  /\brun (?:the pipeline |it |this )?(?:inline|here|in (?:this|the current) session)\b[^.\n?]{0,80}\bor\b[^.\n?]{0,40}\bdispatch\b/i,
  /\b(?:inline|in this session)\s+or\s+(?:delegated|dispatch(?:ed)?)\b/i,
  /(?:^|[\n.;:!?]\s*)(?:shall i |should i |do we |ok to )?close this stage\b[^.\n?]{0,80}\bor\b/i,
  /\b(?:continue|resume|start) (?:in )?a fresh session\b[^.\n?]{0,100}\bor\b[^.\n?]{0,40}\b(?:continue|stay|keep going|carry on)(?: \w+){0,2} here\b/i,
  /\b(?:continue|stay|keep going|carry on) here\b[^.\n?]{0,60}\bor\b[^.\n?]{0,40}\b(?:a )?fresh session\b/i,
];
export const TYPED_VALUE_RE = /^\s+(?:the |your |its |their )?(?:[\w-]+ ){0,3}?(?:ids?|urls?|links?|paths?|ports?|e-?mails?|(?:ip )?address(?:es)?|hosts?|hostnames?|usernames?|account names?|error (?:messages?|output|lines?)|log lines?)\b(?![^.\n]*\bor\b)/i;
// A report of what could not be confirmed ('I couldn't confirm whether the cache was warm') asks nothing: a confirm-ask
// match with a negation earlier in its own clause is skipped (usage audit 2026-11-03 U06). The C15 offer shapes are not.
export const NEGATED_CONFIRM_RE = /\b(?:couldn['’]?t|can['’]?t|cannot|could not|did not|didn['’]?t|wasn['’]?t able to|not able to|unable to)\b/i;
// Steps the user is to do, closing on 'then tell me', 'let me know when ...' or 'tell me when it is done' (session audit
// 2026-11-27 B13, S05), are instructions, not a prose ask: the close line is read only as the LAST line of a reply that lists
// steps (a numbered or bulleted line) before it. A decision, an offer or a 'say go' earlier in the reply still asks.
// Only the three closings the audit named: 'then tell me' (bare), and 'tell me' / 'let me know' + when/once/after with a short
// tail ('when it is deployed', 'once it is in'). A tail that asks ('when you want me to', 'when to push', 'which', 'if I should',
// 'I can') is a decision put to the user, and holds.
export const INSTRUCTION_ASK_TAIL = String.raw`(?![^.\n?]*\b(?:you (?:want|would like|need|prefer|wish)|would you|need me|i (?:should|shall|can)|we (?:should|shall|can)|which|whether|if)\b)(?![ \t]+to\b)[^.\n?]{0,60}`;
export const INSTRUCTION_CLOSE_RE = new RegExp(String.raw`(?:^|[.!?\n])[ \t]*(?:(?:and )?then,? (?:just )?(?:tell me|let me know)(?:[ \t]+(?:when|once|after)${INSTRUCTION_ASK_TAIL})?|(?:just )?(?:tell me|let me know)[ \t]+(?:when|once|after|as soon as)${INSTRUCTION_ASK_TAIL})[ \t]*[.!]?\s*$`, 'i');
export const INSTRUCTION_STEP_RE = /^[ \t]*(?:\d+[.)]|[-*])[ \t]+\S/m;
export function userInstructions(text: string) {
  const at = String(text || '').search(INSTRUCTION_CLOSE_RE);
  return at > 0 && INSTRUCTION_STEP_RE.test(text.slice(0, at));
}
export function proseAskMatch(text: string): string | null {
  if (userInstructions(text)) text = text.replace(INSTRUCTION_CLOSE_RE, ' ');
  let m = '';
  for (const mm of text.matchAll(new RegExp(PROSE_ASK_RE.source, 'gi'))) {
    if (/^confirm\b/i.test(mm[0]) && NEGATED_CONFIRM_RE.test(text.slice(0, mm.index).split(/[.!?;:\n]/).pop() ?? '')) continue;
    m = mm[0];
    break;
  }
  if (m && /^your call$/i.test(m.trim()) && RETRO_YOUR_CALL_RE.test(text)) return null;
  if (m) return m;
  // 'tell me THE <value>' asks for a value only the user can type - a farm id after their own login - which no option
  // can carry (an ask's pick returns its label; type-into-Other is denied), so it is asked in prose and is no decision
  // (audit 2026-10-20 C45, 5e550094 L1746: the forced ask was rejected and the turn re-ended on the same wait)
  for (const cm of text.matchAll(new RegExp(PROSE_ASK_CLAUSE_RE.source, 'gi'))) {
    if (/tell me$/i.test(cm[0].trim()) && TYPED_VALUE_RE.test(text.slice(cm.index + cm[0].length))) continue;
    return cm[0].trim();
  }
  for (const re of LOOP_ASK_RES) { const l = (text.match(re) || [])[0]; if (l) return l.trim(); }
  return null;
}
// A STEP ONLY THE USER CAN DO (feedback 2026-12-07, a publish under auto-run): a command that asks for their password, a
// login or a code they hold is handed over, not decided - a fenced command they run with Claude Code's `!` prefix, or in
// their own terminal. Its 'then say done' is no decision either: the hold turned that hand-off into an AskUserQuestion, and
// the user was asked four times around one password prompt. A question mark in the prose beside it still holds the close.
// Only the LAST fenced block counts, closing the reply (at most 400 characters after it), and only as a hand-off: every
// line a `! ` command, or the paragraph that introduces it naming their own terminal. The '?' test reads that paragraph
// and the text after the block, with inline code and URLs blanked ('`$?`', '/?setup=1' ask nothing). Fences pair as the
// close's `prose` pairs them, so a '~~~' block reads the same as a '```' one.
export const HANDOFF_FENCE_RE = /((?<!`)```+(?!`)|(?<!~)~~~+(?!~))[^\n`~]*\n([\s\S]*?)\1/g;
export const USER_RUN_RE = /\b(?:run|create|type|enter|execute|log\s?in|sign\s+in)\b[^.\n]{0,80}\b(?:in your (?:own )?terminal|with (?:the |a )?`?!`? prefix)\b|\bin your (?:own )?terminal\b[^.\n]{0,40}\b(?:run|type|enter|execute)\b/i;
export const QUESTION_NOISE_RE = /`[^`\n]*`|\bhttps?:\/\/\S+/g;
// ...and only a step the model's tools cannot do: a password, a login, a code or an interactive terminal named in the lead
// or the block ('run the tests in your own terminal' is the model's own step, review 2026-12-07).
export const USER_ONLY_RE = /\b(?:password|passphrase|sudo|log-?in|log\s+in(?:to|\s+to)|sign\s+in|2fa|otp|one-time|verification code|interactive|tty)\b|(?:^|\s)-it\b/i;
// Bash's own negation opens a line with '! ' too ('! grep -q password config.yml'), so a `!` block is a hand-off only where
// its lead speaks to the user: 'you' / 'your', or a run, type, enter, paste, execute or sign-in verb opening a sentence
// (deferred round 3, 2026-12-08). 'Run this check:' over a negation stays ambiguous and passes.
export const BANG_LEAD_RE = /\byou(?:r|rs)?\b|(?:^|[.!:;]\s+|\n\s*)(?:please\s+)?(?:run|type|enter|paste|execute|sign\s+in|log\s?in)\b/i;
// The hand-off's own wait for the user's report ('Then say 'done', and I run the import', 'tell me when it is done') is
// blanked before the prose-ask read; every other ask in the close is still read ('or tell me which registry you want').
export const USER_DONE_RE = /\b(?:(?:then\s+)?say\s+['"‘’“”]?(?:done|finished|ready)['"‘’“”]?|(?:tell|let)\s+me\s+(?:know\s+)?(?:when|once)\s+(?:it(?:'s|\s+is|\s+has)?|that(?:'s|\s+is)?|you(?:'ve|\s+have)?)\s+(?:done|finished|ran|run|created)\b)(?:(?!\s+or\s|\s+-\s)[^,.;?\n])*(?:,?\s+(?:and|then)\s+I\b(?:(?!\s+or\s|\s+-\s)[^,.;?\n])*)?/gi;
// A sentence that offers another choice right after the wait ('or' first, 'which takes a minute or two' is no choice) ('..., or 'skip' and I stop here', '- or to the private registry if
// you prefer') is a decision: its wait is kept for the prose-ask read.
export const USER_CHOICE_RE = /^\s*(?:,\s*)?(?:-\s+)?or\b|\bif you (?:prefer|want|like|rather)\b/i;
export function blankUserDone(text: string): string {
  return text.replace(USER_DONE_RE, (m: string, at: number, all: string) => {
    const rest = all.slice(at + m.length).split(/[.!?\n]/)[0] ?? '';
    return USER_CHOICE_RE.test(rest) ? m : ' ';
  });
}
// A close with NO question of any shape: the named step is done and a next action sits
// un-taken, stated as fact. Measured in 4 projects - the user answers it with 'are you
// finished?' after 2-22 minutes, so the shape is a stop, not a status line. Both halves must
// hit: something finished, and something still pending on the user or on a running job.
// `pushed` (audit 2026-10-10 C15, 5e550032: 'I pushed the change to origin/develop ... Not run: the card's manual check'
// read no done word) - a negated or un- form is no report of one. A check that `passed` and the resume close's 'saved for a
// fresh session' (hooks review 2026-10-16): with negated done words read as negations (NEGATED_DONE_RE), 'The full gate
// passed ... Nothing is committed; the diff stays uncommitted for your review' and the resume close printed with no fresh
// pick had read as done only through their 'Nothing is committed'.
// `complete` inside 'auto-complete' names a feature, not a report (retune 3.7.1: a report about a merge's 'arm
// auto-complete' read as a done step and held a wait on three running reports). A first-person perfect or past of a work
// verb ('I've written the fix', 'I added the audit line') is the judge's 'a file written, a fix landed': with the when /
// once frame and a quoted label read for what they are (FUTURE_DONE_RE, QUOTED_SPAN_RE), the done half lost the accidental
// done words that had carried such closes - C15's measured stall (5e550038) among them. Over the whole corpus the verbs
// hold 24 closes the old reading passed, about 13 of them stalls by the judge's criteria.
export const DONE_RE = /\b(done|(?<!\bauto-)complete[d]?|finished|committed|landed|green|all tests pass|ready|(?:gate|checks?|suite|tests?|build|review|verification|lint|ci)\s+(?:(?:has|have|all)\s+)?passed|saved for a fresh session|(?<!\b(?:not|nothing|never)(?: (?:yet|is|was|been|has been|got))? )(?<!\bun-?)pushed|(?:I|we)(?:(?:'ve|\u2019ve| have)\s+(?:now\s+|just\s+|also\s+)?(?:written|fixed|added|updated|made|applied|implemented|changed|built|wired|created|rewritten)|\s+(?:just\s+|also\s+|then\s+)?(?:wrote|fixed|added|updated|applied|implemented|changed|built|wired|created|rewrote)))\b/i;
// `next steps?`: the plural is what a mandated close header actually reads ('Next steps:'), and the
// singular-only pattern let every card carrying it past the gate (measured: the doneClose check
// could not fire on the one shape it was written for). `when you say so` is the same hand-back the
// prose branch knows as 'just say so' - measured on 'everything is staged and ready to commit when
// you say so', which stalled 2h20m and then re-cached 146.8k.
// `remains` only in its pending forms ('what remains', 'remains to be done'): the bare verb read a status line as a
// stall - 'Done - `playwright-chrome` removed; only `sentry` remains.' was blocked (a 2.1.7 session audit).
// The audit 2026-10-10 additions (C15): a check that never ran - 'not run' as a LABEL only, since 'was not run (your
// call, ...)' records a decision already taken - and the open item a close names ('Not run: the card's
// manual check', 'The only open item ... never ran', 'closing public port 8080 is still put off', 'Your invite diff is
// still held for review' - each passed, and the user asked 'have you started?' or 'is everything finished?' after it,
// 5e550038, 5e550032), and the run-state words a close uses for its own seats ('Three agents are still building',
// 5e550039 - a wait like 'still running', see RUNNING_ITEM_RE).
// ENGLISH ONLY (deep hooks review 2026-10-16, the user's ruling): the Ukrainian halves decided 4 things in 4 weeks, 2 of them
// false blocks. A close in any other language is not judged here - its neutral signals (the close labels, a closing '?',
// the ask rule, the background registry) still are, in the main block - and the markers this hook reads stay English
// whatever language the answer is in (alfred-interaction.md).
// 'that / which remains' is pending only where it opens a clause ('- that remains before the PR') or follows a work noun
// ('the steps that remain'): after any other noun it is a relative clause describing a state (retune 3.7.1: 'the 4 GB limit
// that remains is marked' held an explainer page's close).
// Retune 3.7.1 widened the half with two owed items a finished-sounding close left (2 corpus closes held right, both
// passed): a found issue left 'not fixed' ('Review: one minor issue, not fixed'), and a check 'still red' after the work.
// 'it / this / they never ran' describes old code ('the condition was inverted, so it never ran'), never an open check.
export const PENDING_RE = /\b(not pushed|nothing pushed|awaiting|waiting (on|for)|still (?:running|building|working|going)|pending your|next steps?|(?:what|still) remains?|(?<=(?:^|[.;:!?\n]\s*|\s[-\u2013]\s))(?:that|which) remains?|(?:work|steps?|items?|tasks?|things?|parts?|pieces?|bits?|fix(?:es)?|changes?|todos?) (?:that|which) remains?|remains? (?:to|open|pending|outstanding|undone|unpushed|uncommitted)|left to do|yet to|whenever you|when you'?re ready|(when|whenever|once) you say so|un-?pushed|not (?:yet )?(?:run|verified)(?=\**\s*[:\u2013-])|(?<!\b(?:I|it|this|they) )never ran|still open|still held for (?:your )?review|(?<!\bno )(?<!\bzero )open items?|put off|(?:issues?|findings?|bugs?|problems?|defects?|gaps?)\b[^.\n;:]{0,40}?\b(?:not|never|left un|still un) ?fixed|(?:checks?|tests?|specs?|suites?|builds?|ci|gates?)\b[^.\n;:]{0,30}?\bstill (?:red|failing|broken))\b/i;
// A done word under a negation reports nothing done (hooks review 2026-10-16: 5 of 20 sampled done-close blocks read
// 'Nothing is committed', 'isn't committed', 'nothing gets pushed', 'Nothing is committed or pushed' as a done report -
// DONE_RE's own lookbehind guards only `pushed`, after a short list). Blanked on the DONE half alone (doneProse): the
// pending half keeps 'not pushed', which is its item ('Committed, not pushed' stays a stall).
export const DONE_WORDS = 'committed|pushed|merged|landed|done|finished|complete[d]?|ready|green|passed';
export const NEGATED_DONE_RE = new RegExp(`\\b(?:not|nothing|never|neither|nor|(?:is|are|was|were|has|have|had|did|do|does|wo)n['\u2019]t|before anything)\\b(?:\\s+[\\w'\u2019]+){0,2}?\\s+(?:${DONE_WORDS})\\b(?:\\s+(?:or|nor|and)\\s+(?:${DONE_WORDS})\\b)?`, 'gi');
// The retune of 3.7.1 (the user's ruling: keep the regex, cover more; a labelled corpus of real closes, counts in
// docs/stop-done-regex-v2-evidence.md). A done word in a FUTURE or CONDITIONAL frame reports nothing done: a hand-off
// whose only done word sat in 'tell me when it's done', 'once the CI run is green', 'before stamping Completed' or 'I'll
// mark the task done' was held as a done close (5 corpus closes, each a wait or a hand-off with no step done). The frame
// runs to the clause's end - punctuation stops it, so 'after the fix, the suite passed' still reports.
export const FUTURE_DONE_RE = new RegExp(String.raw`\b(?:when(?:ever)?|once|after|until|till|before|if|as soon as)\s+(?:[\w'\u2019.-]+\s+){0,5}?(?:${DONE_WORDS})\b|\b(?:I(?:'ll|\u2019ll| will| would|'d)|we(?:'ll| will)|then)\s+(?:then\s+)?(?:mark|stamp|set|flag|move|call)\b[^.\n;]{0,60}?\b(?:${DONE_WORDS})\b`, 'gi');
// ...and one about work before this turn ('its run finished green long ago, so it needs nothing') reports nothing done here.
export const EARLIER_DONE_RE = new RegExp(String.raw`\b(?:${DONE_WORDS})\b(?:\s+[\w'\u2019-]+){0,2}?\s+(?:long ago|earlier(?: today| on)?|yesterday|last (?:night|week|time|session))\b`, 'gi');
// ...and a done word inside single quotes is a label or quoted output, not the close's own report (a picked option
// 'Wait for green, then push' read as a green report). An apostrophe inside a word opens no quote.
export const QUOTED_SPAN_RE = /(?<![\w'\u2019])'[^'\n]{1,200}'(?![\w'\u2019])/g;
export const doneProse = (text: string) => text.replace(QUOTED_SPAN_RE, ' ').replace(NEGATED_DONE_RE, ' ').replace(FUTURE_DONE_RE, ' ').replace(EARLIER_DONE_RE, ' ');
// DONE_RE and PENDING_RE judge PROSE, and three measured false positives came from reading
// something else. A block costs the whole turn, so the two halves are tested against a SCRUBBED
// copy of the close:
//   - an inline code span is payload, not talk;
//   - a PATH is not a claim: '/health/ready' made DONE_RE read a readiness report into an endpoint
//     list;
//   - a NEGATION says the opposite of a pending item: 'Nothing I started is still running' was read
//     as a stall and blocked a genuinely clean close at ~505k context - one extra round trip, ~1.01M
//     tokens, the most expensive single false positive in the audited collection.
// Only the matched span is removed, so a real pending item later in the same sentence still counts. 'nothing is unpushed or
// uncommitted' is a negation too (hooks review 2026-10-16) - read only right after its 'nothing', so 'Nothing is committed;
// the diff stays uncommitted for your review' keeps its hold line.
export const NEGATED_PENDING_RE = /\b(?:nothing|none of (?:it|them|those|the \w+)|no (?:jobs?|tasks?|runs?|steps?|work|processes?|background work))\b[^.\n]{0,60}?\b(?:is|are|'s|remains?|stays?)\s+(?:still\s+|currently\s+)?(?:running|executing|pending|waiting|queued|in progress|outstanding|left|open)\b(?:\s+(?:on|from|for)\s+(?:you|your side|me|my side|my end|the user)\b)?|\bnothing(?: else)?(?: is| are|'s)? (?:left )?(?:un-?pushed|uncommitted)\b(?:\s+(?:or|nor|and)\s+(?:un-?pushed|uncommitted)\b)?|\bno longer (?:running|pending|waiting|queued|in progress)\b|\bno (?:open |further |more |other )?next steps?\b/gi;
// Output an earlier step printed, quoted in the close (doneBase's pending half, audit 2026-10-20 H9): a single-quoted span
// (an apostrophe inside a word opens none), and a parenthetical right after a sha or a code span.
export const QUOTED_OUTPUT_RE = /(?<![\w'])'[^'\n]{1,200}'(?![\w'])|`[^`\n]*`\s*\([^()\n]{0,80}\)|\b(?=[0-9a-f]*\d)[0-9a-f]{7,40}\b\s*\([^()\n]{0,80}\)/g;
export function closeProse(text: string) {
  return text
    .replace(/`[^`\n]*`/g, ' ')
    .replace(/(?:^|\s)(?:~|\.{1,2})?\/[^\s`)\]]*/g, ' ')
    .replace(/\b\w[\w.-]*\/[\w.-]+\/[\w.-]*/g, ' ')
    .replace(NEGATED_PENDING_RE, ' ');
}
export const WAITER_RE = /\b(will notify|notify (on|when)|i'?ll (report back|update you|come back|merge|check)|report back|monitor is armed|watching (it|the run|for)|in the background|backgrounded|on completion|when it (finishes|completes|goes green|lands))\b/i;
export const NOTHING_PENDING_RE = /\bnothing(?: (?:else|more))?(?: is)? pending (?:on|from) (?:me|my side|my end|this run|the run|this turn)\b/i;
// ...and the disclaimer is no exit when the same close names an act the USER still owes: 'Nothing is pending on my side ...
// the two open items wait on the customer's ids and on your device run' stood, and the user came back 25 minutes later to
// ask why the device check was theirs (audit 2026-10-10 C15, 5e550071).
export const OWED_BY_YOU_RE = /\byour (?:own |manual |device |local )?(?:run|check|test|verification|device run)\b|\bon your side\b|\byou (?:need|have|still need) to\b/i;
export const nothingPending = (tail: string, closeTail: string) => NOTHING_PENDING_RE.test(tail) && !OWED_BY_YOU_RE.test(closeTail.replace(NOTHING_PENDING_RE, ' '));
// --- 2.1.6 H4: the main session's OWN background work ------------------------------------------------
// A close that reports a step done while work THIS session launched is still out - an async Agent, a
// run_in_background shell, a Monitor still watching - is a status line: that work's completion notice is what
// re-invokes the session, so nothing waits on the user. Two such closes were blocked in one orchestrating
// session (2026-09-29), each naming the agents still running and that their reports would wake it. The
// SubagentStop branch of the command file asks the same question of a subagent (`reportsBack`); here it is asked of the
// transcript's newest 8MB. A launch is a tool_use whose result says it went to the background (an Agent's
// `async_launched`, a shell's background task id, a Monitor's task id); it ends when a <task-notification>
// naming its tool-use id or task id carries a <status> - a Monitor also on its expiry - or a TaskStop names it.
// A SendMessage to an agent this window has seen (launched, or named by a notice) relaunches it (review m3). A
// `run_in_background` dev server, preview or watcher (`dev`, `serve`, `start`, `watch`, `preview`, `--watch`,
// `tail -f`) never completes, so it is no work that reports back (review B2).
// true: live work; false: none; null: unknown - no transcript, a window short of the file's start that holds
// none (a launch may sit before it), or a notice for work this transcript never launched: a hand-off session
// inherits its predecessor's agents (measured: the orchestrator whose closes were blocked was one).
// A background shell that serves or watches never completes, so it is no work whose notice will wake the session (review
// B2; re-verify N-B2 added `dotnet run`, `docker compose up` without `-d`, `uvicorn --reload`, `hugo server`). A `dev`
// between two slashes is a path segment, never a server: `2>/dev/null` made a finite `docker info ... sleep 5` poll a
// server, and its live wait was blocked as a done-close (audit 2026-10-20 C02, 5e550016); `bin/dev` stays one.
export const NEVER_ENDS_RE = /\b(?:(?<!\/)dev|dev(?!\/)|serve|server|start|watch|preview)\b|--(?:watch|reload)\b|\btail\s+-[fF]\b|\bdotnet\s+(?:run|watch)\b|\bdocker(?:-compose|\s+compose)\s+up\b(?![^;&|]*\s(?:-d|--detach)\b)|\b(?:uvicorn|gunicorn|hypercorn|nodemon|live-server|http-server)\b|\bflask\s+run\b|\brails\s+s(?:erver)?\b|\bhttp\.server\b/;
// ...and the list of servers is never complete (re-verify 2 R2-B1: `runserver`, `port-forward`, `ngrok`, `node app.js`,
// `docker run -p` each held the exemption open), but the list of work that finishes is longer still: a script no list names
// (`python3 tools/lanes.py run x > log`) held a wait blocked for 20 minutes (session audit 2026-11-27 B11, S02). So a
// background shell counts as live work unless it serves or watches (`serverShell`), and it stops counting once it is older
// than BACKGROUND_STALE_MS (`backgroundStale`; the call's `timeout` is no bound for it): a server nobody listed, or a hung
// command, then holds only until that limit. FINITE_RE, the old gate, is gone.
export const BACKGROUND_STALE_MS = 60 * 60 * 1000;
export const NEVER_ENDS_EXTRA_RE = /\s-w\b|--watch\w*|\bdocker\s+run\b[^;&|\n]*\s(?:-p|--publish)\b|\bvite\b(?!\s+build)|(?:(?:^|[;&|]\s*|\b(?:npx|bunx|dlx|exec)\s+)storybook\b|\bstorybook\s+dev\b|(?<![\w-])start-storybook\b|\b(?:npm|pnpm|yarn)\b(?![^;&|\n]*\s(?:install|i|add|ci|remove|uninstall|update|up)\b)[^;&|\n]*?\s(?:run\s+)?storybook\b(?![-\w])|\b(?:nx|turbo)\s+run\s+(?:\S*:)?storybook\b(?![-\w]))(?![\s:-]build\b)|\bjupyter\s+(?:notebook|lab)\b|\bkubectl\s+proxy\b|\bssh\b[^;&|\n]*\s-N\b|\bng\s+test\b(?![^;&|]*--watch=false)|\blogs?\s+-f\b|port-forward|\bngrok\b|runserver/;
// A CI watch ENDS with the run it watches (`gh run watch`, `gh pr checks --watch`): read as a never-ending watcher, a close
// waiting on an armed one was blocked while it ran for 9 more minutes (audit 2026-10-10 C15, 5e550036).
// On any forge it is the concept (forge.mts `pipeline.watch`: `gh run watch`, `glab ci status --live`, a CLI nobody
// listed); the regex is the reading when the classifier is missing.
export const FINITE_WATCH_RE = /\bgh\s+(?:run\s+watch|pr\s+checks\b[^;&|\n]*--watch)\b/;
// A shell variable named like a server word is no server (usage audit 2026-11-03 U07: `start=$(date +%s); npm test; echo
// $(( $(date +%s) - start ))` read as `start`): assignments, arithmetic expansions and variable references are left out
// of the server read - `PORT=3000 npm start` still names its server.
export const SHELL_ARITH_RE = /\$\(\((?:[^()]|\([^()]*\))*\)\)/g;
export const SHELL_ASSIGN_RE = /(?:^|[;&|\s])[A-Za-z_]\w*=(?:\$\([^)]*\)|"[^"]*"|'[^']*'|\S+)/g;
export const SHELL_VAR_RE = /\$\{?[A-Za-z_]\w*\}?/g;
// A folder a call runs in ('--prefix packages/server', '-C', '--cwd', 'cd') and the stack's own plan and receipt scripts are no
// server's name either ('plan-status.js start').
export const SHELL_FOLDER_RE = /((?:(?<![\w-])(?:--prefix|--cwd)(?:=|\s+))|(?<![\w-])-C\s+|(?<![\w./-])cd\s+)(?:"[^"]*"|'[^']*'|[^\s;&|)]+)/g;
export const OWN_SCRIPT_RE = /(?<![^\s;&|])[^\s;&|]*\b(?:plan-status|receipt)\.js\b[^;&|\n]*/g;
export const serverText = (c: unknown) => String(c || '').replace(SHELL_ARITH_RE, ' ').replace(SHELL_ASSIGN_RE, ' ').replace(SHELL_VAR_RE, ' ')
  .replace(SHELL_FOLDER_RE, '$1.').replace(OWN_SCRIPT_RE, ' ');
// A background shell launched at `launchedAtMs` is stale past BACKGROUND_STALE_MS; a launch with no readable time is never
// stale. The call's `timeout` bounds a foreground call and no background shell (a 600000 ms ceiling at 15 min is no end), so a
// background launch ignores it; a launch that is no background one keeps its own timeout.
export function backgroundStale(input: ToolInput | null | undefined, launchedAtMs: number, nowMs: number) {
  if (!Number.isFinite(launchedAtMs)) return false;
  const timeoutMs = input && input.run_in_background !== true && typeof input.timeout === 'number' && Number.isFinite(input.timeout) && input.timeout > 0 ? input.timeout : 0;
  return nowMs - launchedAtMs > (timeoutMs || BACKGROUND_STALE_MS);
}
// The user's own status or time question ('How much time is left?', 'Any ETA?') - read by the done-close's status-question release.
export const STATUS_QUESTION_RE = /\b(?:how (?:long|much (?:longer|time))|time (?:is )?left|eta|status|still (?:running|going|working)|done yet|how far)\b[^?\n]*\?\s*$/i;
// The user's own typed QUESTION, and nothing but one (session audit 2026-11-27 B12; the review of 2026-12-23): past a lead word
// ('so', 'but', 'well') each sentence opens with a wh-word, an auxiliary or 'can we' / 'could we', ends on '?' and orders no work.
// A request in question form ('could you fix the build?'), 'please ...' and 'Fix it, ok?' are the user's word for the work
// (the `communication` rule's section 3), so what is in doubt is no question.
export const TYPED_LEAD_RE = /^(?:\W*(?:so|but|and|ok|okay|well)\b)+\W*/i;
export const TYPED_OPEN_RE = /^\W*(?:what|why|how|where|when|which|who|is|are|was|were|do|does|did|have|has|(?:can|could|should|shall) we)\b/i;
// One sentence of a wh-word alone, or one whose verb follows it, asks without its '?' ('why does it fail').
export const TYPED_BARE_RE = /^\W*(?:what|why|how|where|when|which|who)(?:['\u2019]s)?(?:\W*$|\s+(?:is|are|was|were|do|does|did|has|have|can|could|should|would|will)\b)/i;
export const TYPED_ASKS_RE = /\?[^\p{L}\p{N}?]*$/u;
export const TYPED_ORDER_RE = /\b(?:can|could|would|will) you\b|\bplease\b|(?:[,;:]|\b(?:and|then)\b) ?(?:go|fix|run|add|build|write|make|update|remove|delete|push|commit|continue|check|show|tell|change|use|create|load|start|finish|apply|merge|test)\b|(?<!\b(?:to|i|we|you|they|should|would|can|could|does|did) )\bdo it[\s.!]*$/i;
export const TYPED_WH_RE = /^\W*(?:what|why|how|where|when|which|who)\b/i;
export const TYPED_REQUEST_RE = /^\W*(?:please\b|(?:can|could|would|will)\s+you\b|do\s+it\b)/i;
export const DECISION_OFFER_RE = /\b(?:your call|up to you|over to you|say the word)\b/i;
// A close that hands the user a finished deliverable to send, post or paste ('copy below', 'ready to send', 'paste it into
// the thread') - field fixes W2.1. It is no pending decision: its clause may carry the next step ('Next step: paste it into
// the thread') and a send or post line ('Send it whenever you like'), and nothing else may stay pending beside it.
export const DELIVERABLE_HANDOFF_RE = /\b(?:copy (?:it |this |that )?below|ready to (?:send|post|paste)|paste (?:it|this|that) into|the (?:draft|text|reply|message|note) is below)\b/i;
const HANDOFF_ACT_RE = /^\W*(?:then |and |now )?(?:send|post|paste|copy|share|forward) (?:it|this|that|them|the [\w-]+)\b/i;
const HANDOFF_TIMING_RE = /\b(?:whenever|when|once) you(?:'re| are)? (?:ready|like|want|wish|please)\b/gi;
// True when the close holds a hand-off and every other sentence of it is free of a pending item and a hand-back. A hand-off
// sentence is read with its hand-off phrase and a leading 'next step:' label blanked: what is left may hold no pending item
// and no hand-back (an approval or a decision asked of the user). A send line may name only its timing.
export function onlyHandoffPending(closeTail: string) {
  const sentences = closeTail.split(/(?<=[.!?])\s+|\n+|;\s*/).filter((s) => s.trim());
  let handed = false;
  for (const raw of sentences) {
    if (DELIVERABLE_HANDOFF_RE.test(raw)) {
      handed = true;
      const rest = raw.replace(new RegExp(DELIVERABLE_HANDOFF_RE.source, 'gi'), ' ').replace(/^\W*next steps?\s*:/i, ' ');
      if (PENDING_RE.test(rest) || handsBack(rest)) return false;
      continue;
    }
    const sentence = HANDOFF_ACT_RE.test(raw) ? raw.replace(HANDOFF_TIMING_RE, ' ') : raw;
    if (PENDING_RE.test(sentence) || handsBack(sentence)) return false;
  }
  return handed;
}
// A question in another script holds none of the English words below: a letter of that script before the closing mark says it.
// Every caller asks for a read-only turn too, so a request worded as a question keeps a turn that changed something judged.
const OTHER_SCRIPT_QUESTION_RE = /(?!\p{Script=Latin})\p{L}["')\]\u300d\u300f\uff09]*\s*[?\uff1f\u061f]["')\]\u300d\u300f\uff09]*\s*$/u;
export function typedQuestion(prompt: unknown) {
  if (OTHER_SCRIPT_QUESTION_RE.test(typedWords(prompt))) return true;
  const sentences = typedWords(prompt).split(/(?<=[.!?])\s+|\n+/).map((s) => s.replace(TYPED_LEAD_RE, '')).filter((s) => /\w/.test(s));
  const asks = (s: string): boolean => TYPED_ASKS_RE.test(s) || (sentences.length === 1 && TYPED_BARE_RE.test(s));
  return sentences.length > 0 && sentences.every((s) => TYPED_OPEN_RE.test(s) && asks(s) && !TYPED_ORDER_RE.test(s));
}
// The narrow reading, for the one release that asks for no read-only turn (the done close's 'typed-question'): the prompt's
// first word opens the question. A bare '?' at the end ('Anything left?') releases no done close that names a pending step.
export const TYPED_AUX_RE = /^\W*(?:is|are|do|does|did|have|has)\b/i;
export function openingQuestion(prompt: unknown) {
  const text = String(prompt || '').trim();
  if (!text || TYPED_REQUEST_RE.test(text)) return false;
  return TYPED_WH_RE.test(text) || (TYPED_AUX_RE.test(text) && TYPED_ASKS_RE.test(text));
}
// A forge READ - a change request's or a pipeline's state, through any CLI, API call or MCP tool - backs remote state.
export const FORGE_READ_RE = /\bgh\s+(?:pr|run|api|repo)\b/;
export const MONITOR_END_RE = /\bMonitor (?:expired|stopped|ended|exited)\b|\bexpired after\b/i;
// The harness's own task registry is read before the transcript, which lags the turn: a Stop payload's `background_tasks`
// (code.claude.com/docs/en/hooks, 'Stop input': present when the registry is reachable, empty when nothing is in flight;
// at SubagentStop it is the PARENT's, so it is read at Stop only - audit 2026-10-08). A subagent, workflow, teammate, cloud
// session, MCP task or monitor ends and reports; a shell counts on the same terms as above, never a server or watcher.
// null: no registry in the payload.
export const SETTLED_STATUS = /^(?:completed?|done|failed|killed|stopped|cancell?ed|error|finished)$/i;
// The words a close uses for such work when the transcript cannot be read: an agent, a review or an
// implementer as the running noun, or a waiter that wakes the session. Read ONLY when liveBackgroundWork()
// answers null - a readable transcript with nothing out keeps the measured stall ('done, and the X is still
// running') blocking whatever it is called.
// Retune 3.7.1: the seats and checks a close names as running are the same work ('Seat B ... is still running', 'The backend
// Measurements check is still running', 'The idle-compaction audit is running' - 4 corpus closes held with no registry).
export const RUNNING_NOUN_RE = /\b(?:agents?|reviews?|reviewers?|implementers?|seats?|subagents?|forks?|workers?|verifiers?|designers?|analy[sz]ers?|checks?|checkers?|suites?|audits?|scans?|matrix|loops?|builds?|jobs?)\b[^.\n]{0,40}\b(?:(?:still |now |currently )?(?:running|executing|in progress|queued)|(?:still |currently )(?:building|working)|in the background|backgrounded)\b/i;
export const WAKE_RE = /\b(?:wakes? me|(?:when|once|as soon as) (?:it|they|either|both|each) (?:reports?|lands?|finish(?:es)?|completes?))\b/i;
// The close is a status line over that work only when every pending item it states is a WAIT on running work -
// 'still running', 'waiting on / for', 'awaiting' - and none is a step (a next step, what remains, what is left, a
// hand-back). A wait whose object is the user ('awaiting your go-ahead', 'waiting on you') is a hand-back whatever
// else is running, and 'nothing reports' names no waiter (review B2: under any live work 21 of 27 true stalls passed,
// among them 'The refactor is done and the dev server is running. Next step: ...' and 'The review agent is queued;
// next step is task 5.', whose pending item is a step, not the running work).
// A WAIT is on the running work only when it names that work (review re-verify N-B2): of the first 6 words after
// 'awaiting' / 'waiting on / for', an approval-shaped noun makes it a hand-back
// ('awaiting approval to commit', 'waiting for the go-ahead'), and only a work noun makes it
// a wait ('waiting on its report', 'awaiting its verdict') - a wait the lists do not know blocks, the safe side.
// 'still running' stays a wait. A hand-back also says so outright: 'tell me', 'let me
// know', 'your call', 'up to you', or a wait on 'you' / 'your'.
// Re-verify 3 R3-m2 adds the hand-backs no list named ('over to you', 'the push is yours', 'your move'), and R3-m3 narrows 'tell me' / 'let me know' to the imperative -
// opening a clause or after 'please' / 'just' / 'and' - since 'the verifier will tell me if anything is off' reports.
export const HANDBACK_RE = /\b(?:awaiting|waiting (?:on|for)) (?:you|your|the user'?s?)\b|\bnothing reports\b|(?:^|[.!;:,(]\s*|\n\s*|\s[-\u2013]\s+|\b(?:please|just|and|so|then)\s+)(?:tell me|let me know)\b(?!,?\s+(?:if|in case|how|what|whether|about)\b(?!\s+to\b))|\b(?:your call|up to you|over to you|on you|(?:is|are|'s) yours|yours to|your (?:move|court|signal|nod|turn)|ping me\b(?!,?\s+(?:if|in case|how|what|whether|about)\b(?!\s+to\b)))\b/i;
export const APPROVAL_WORDS = /\b(?:approval|allow|go-?ahead|sign-?off|confirmation|decision|answer|input|reply|ok|okay|green light|call|choice|pick|permission|feedback|instructions?)\b/i;
// forks, subagents and workers are the async agents by another name ('Waiting on the other 3 forks', 5e550073); a
// seat's fixes and checks are its work too ('Still waiting on the libs/ui fixes and the cheat check', hooks review
// 2026-10-16, 5e550144); a seat set's checkers and a background poll's daemon too ('Still waiting on 5 of the 9
// checkers', 'waiting on the Docker daemon' over a running poll - audit 2026-10-20 C02, 5e550080, 5e550016)
export const WORK_WORDS = /\b(?:tracks?|forks?|subagents?|workers?|designers?|diagnosers?|analy[sz]ers?|resolvers?|gatherers?|plans?|findings|digests?|agents?|reviews?|reviewers?|implementers?|verifiers?|auditors?|seats?|jobs?|runs?|builds?|tests?|suites?|ci|pipelines?|workflows?|deploys?|reports?|verdicts?|results?|notices?|watchers?|monitors?|packages?|fix(?:es)?|checks?|checkers?|daemons?|it|its|them|their)\b/i;
export const RUNNING_ITEM_RE = /^(?:still (?:running|building|working|going))$/i;
// A hand-back needs no pending word (re-verify 2 R2-B1): 'Push when you approve', 'I need your go-ahead', 'awaiting a
// review from you', 'waiting for it to be approved', 'Confirm and I push' each hand the next act to a person. The
// real closes' own disclaimer ('Nothing needs your decision') is scrubbed first, and so is a negated one ('not your call').
// Retune 3.7.1: so is a FUTURE stop gated on work in flight ('Once the plan passes, I'll stop for your approval' over a
// running reviewer, 1 sampled close) - the ask is announced for a later turn, not handed over in this one.
export const NO_HANDBACK_RE = /\b(?:once|when|after|as soon as)\b[^.\n;]{1,80}?,?\s*I(?:'ll|\u2019ll| will) (?:stop|pause|come back|return|ask)(?: you)?(?: once)? (?:for|to ask for|with|to)\b[^.\n;]*|\b(?:nothing|no (?:[\w-]+ )?(?:decision|input|action|answer)s?)(?: (?:else|more))? (?:needs?|requires?|is (?:needed|required|pending|owed) (?:from|of|on)|(?:is |are )?wait(?:s|ing)? (?:on|for)) (?:you|your)\b[^.\n;]*|\b(?:not|never) (?:your|the user'?s) (?:call|decision|choice)\b/gi;
// A possessive is a hand-back only before an APPROVAL noun that heads its phrase (re-verify 3 R3-m3): 'your test
// suite', 'your input handling' and 'your review checklist' name the project's things, 'your approval to push' asks.
// 'by the user' asks only after an approval passive ('approved by the user', never 'requested by the user'), and a
// sentence-initial 'Confirm' / 'Pick' only as a word ('Pick-up of task 4' reports).
// Retune 3.7.1: 'your own <noun>' hands back only an act ('your own run / check / test'), never a thing ('your own login no
// longer plays the sound', 'Your own hooks ... survived' - 2 corpus closes held), and an approval noun heading a label
// ('**Your new instruction:** recorded') is a record, not an ask (1 close); so is one after 'following' / 'per' / 'given'
// ('Following your answer (...), managers and admins see the same list' held a finished run - 1 close).
// The leading look-ahead and the '\n' alternative's look-behind keep it linear over runs of spaces and of newlines.
export const PERSON_ASK_RE = /(?=[yt])(?<!\b(?:following|per|given|using|based on|according to)\s+)\b(?:your|the user'?s)\s+(?:[\w-]+\s+){0,2}?(?:approval|allow|go-?ahead|sign-?off|confirmation|decision|answer|input|reply|ok|okay|green light|choice|pick|permission|feedback|instructions?|say-?so|word|call|signal|nod|look|move|turn|court)\b(?!\s+(?!(?:to|before|on|for|and|or|so|then|is|was|are|were|first|here|now|please|in|at|from|with|by|if|when|once|after|of|i)\b)[a-z])(?![*_]*\s*:)|\byour manual\s+[\w-]+|\byour own\s+(?:[\w-]+\s+)?(?:runs?|checks?|tests?|testing|verification|reviews?|calls?|decisions?|steps?|actions?)\b(?![*_]*\s*:)|\b(?:for|after|pending|until) your (?:review|look|check|test(?:ing)?)\b|\bfrom (?:you|the user)\b|\b(?:approved|confirmed|signed off|reviewed|decided|authori[sz]ed|accepted|ok'?e?d) by (?:you|the user)\b|\b(?:when(?:ever)?|once|if|after|until|as soon as) you(?:'ve| have)? (?:approve|confirm|decide|say|choose|pick|review|sign|give|agree|check|test|ok|look|read|see)\w*|\bwhen(?:ever)? you(?:'re| are) ready\b|\bsay the word\b|(?:^|[.!;:]\s+|\n(?<!\n[^\S\n]*\n)\s*)(?:please\s+)?(?:confirm|approve|decide|choose|pick)(?![-\w])|\byou (?:need to|have to|should|can|may|must) (?:approve|confirm|decide|review|sign|check|test|run|merge|push)\b|\bto be (?:approved|reviewed|confirmed|signed off)\b|\b(?:them|it) to (?:approve|sign|confirm|review)\b|\bI need (?:your|you|a|an|the) (?:[\w-]+ )?(?:approval|go-?ahead|sign-?off|confirmation|decision|answer|ok|okay|input)\b/i;
// A pending act handed over in the imperative or the infinitive (re-verify 3 R3-m2): a clause that OPENS on the act
// verb, followed by what the act takes ('Push once you have looked it over', 'Merge when ready'), is the user's to do -
// the model's own future is 'I push'. A compound noun ('Merge
// conflicts resolved', 'Release notes updated') opens on no act.
export const OPEN_ACT_RE = /(?:^|[.!;:,]\s+|\n\s*|\s[-–]\s+)(?:please\s+|just\s+)?(?:push|merge|commit|deploy|release|ship|publish)\s+(?:it|this|that|them|the|to|when|whenever|once|after|if|on|now|as soon)\b/i;
// A past report is no hand-back ('Pushed after your approval.'): a clause opening on
// the act or a done verb in the past is blanked before the future-frame read (re-verify 3 R3-M2).
// A match starts at a whitespace run's head, or at its first newline after a match that took the spaces before it, never
// at each of its characters: that was quadratic. Group 1 is what stands before the clause and is kept.
export const PAST_REPORT_CLAUSE = /(?:(?<!\s)|(?=\n)(?<=\S[^\S\n]*))((?<=^|[.!?;:,])|(?<=\s[-–])\s|(?=\n)(?<=(?:[.!?;:,]|\s[-–]\s)[^\S\n]*)|[^\S\n]*\n)\s*(?:(?:I|we|it)\s+)?(?:(?:have|has|had|was|were)\s+)?(?:pushed|merged|committed|deployed|released|shipped|published|landed|opened|created|applied|finished|completed)\b[^.!?;\n]*/gi;
// A list of decisions already taken is a record, not a hand-off (hooks review 2026-10-16, 5e550145): an auto-mode close
// listed the options it picked - 'Decisions auto-mode made for you:' over '- Commit: commit now.' - and OPEN_ACT_RE read
// the picked label as a commit handed to the user. A line naming decisions AND a past verb opens the record, and the
// list items under it are blanked up to the first line that is not one. A heading still owing them ('Decisions to be
// made:', 'Decisions still open, made by you:') opens none.
// Retune 3.7.1: the auto-mode closes' own headings name the record without both words ('Auto-mode answers:', 'Picked
// automatically (auto-mode):', 'Questions taken on the recommended option while you were away:'), and a picked 'Next step ->
// close' under them held a finished run (2 corpus closes) - so an auto-answer word beside an auto marker opens one too.
export const DECISION_RECORD_RE = /^[ \t]*(?=[^\n]*(?:\b(?:decisions?|choices?|answers?|questions?)\b[^\n]*\b(?:made|taken|took|picked|chosen|chose|answered|settled)\b|\b(?:made|taken|took|picked|chosen|chose|answered|settled)\b[^\n]*\b(?:decisions?|choices?|answers?|questions?)\b|\b(?:auto-?mode|automatically|auto)\b[^\n]*\b(?:answers?|answered|picked|picks|chose|chosen|took|taken)\b|\b(?:answers?|answered|picked|picks|chose|chosen|took|taken)\b[^\n]*\b(?:auto-?mode|automatically|auto)\b))(?![^\n]*(?:\b(?:to be|to make|still|pending|open|needs?|needed|waiting|left|owed|remaining|by you|your)\b))[^\n]*\n(?:[ \t]*(?:[-*\u2022]|\d+[.)])[^\n]*(?:\n|$))+/gimu;
// ...and the same record held INLINE on one labelled line ('- **Answered automatically under auto-mode:** build in this
// session, ..., commit now', 1 corpus close): the label names the record, the picks follow its colon.
export const DECISION_RECORD_LINE_RE = /^[ \t]*(?:[-*+\u2022][ \t]+|\d+[.)][ \t]+)?(?:\*\*|__)?(?=[^:\n]*(?:\b(?:auto-?mode|automatically|auto)\b[^:\n]*\b(?:answers?|answered|picked|picks|chose|chosen|took|taken)\b|\b(?:answers?|answered|picked|picks|chose|chosen|took|taken)\b[^:\n]*\b(?:auto-?mode|automatically|auto)\b))(?![^:\n]*\b(?:to be|to make|still|pending|open|needs?|needed|waiting|left|owed|remaining|by you|your)\b)[^:\n]{1,80}:[^\n]*/gim;
export const blankRecords = (t: string) => t.replace(DECISION_RECORD_RE, (m) => m.replace(/[^\n]/g, ' '))
  .replace(DECISION_RECORD_LINE_RE, (m) => ' '.repeat(m.length));
// What the pending half reads no further (retune 3.7.1, each from corpus closes the regex held and the labels release):
//   - open items carried over from before this turn ('Still open from earlier: ... not pushed', 'These remain open from
//     before:' over a list) - a record of a state this turn did not create (2 closes);
//   - an item the user chose to leave ('... are unpushed, as you asked', 'which is what you chose') (1 close);
//   - an open item set for a later session ('Still open: next session, read the log to confirm the nightly restart') (1);
//   - a list item another party owns ('Task 7, which waits for <name>'s numbers') or the user's own checks named as such
//     ('Your own checks: ...'), and a bare 'Still open:' heading left with no item under it (1);
//   - a 'Not run:' / 'Not verified:' line that says why the check cannot run here or need not ('with a live seat in a
//     real session', 'covered by tests instead', 'a billed A/B', 'no code changed') - a scope record, not a step the turn
//     could take now (2 closes; 'Not run: the card's manual check against the local backend' gives no such reason and
//     stays an item). A need-not reason is habits-done-gate's own 'not run - <why>' result line: a small close's
//     'review: task-verify-code not run - no code changed' was held as a stall (2026-11-17, one recorded session).
//   - the diff held for the user's review (DIFF_HOLD_RE, below) - the tree's standing state, the judge's own release (7
//     sampled closes held on it alone, each over a finished run).
export const NOT_RUN_SPAN_RE = /\bnot (?:yet )?(?:run|verified)\**\s*[:\u2013-][^\n]*/gi;
export const CANNOT_RUN_HERE_RE = /\b(?:real|live) (?:session|seat|device|phone|hardware)s?\b|\bon (?:a |the )?real (?:device|phone)\b|\bbilled\b|\bpaid\b|\bcovered by\b|\binstead\b|\bby design\b|\bon (?:Windows|Linux|macOS)\b|\bon this machine\b|\bcan(?:'|\u2019|no)t\b|\bunavailable\b|\bnot available\b|\bout of scope\b|\bno (?:code|source)(?: files?)? (?:was |were )?(?:changed|edited|touched)\b/i;
export const CARRIED_OPEN_RE = /^[^\n]*\b(?:still open|(?:remains?|stays?) open|open|left)\s+from\s+(?:earlier|before|an? (?:earlier|previous) \w+|the (?:last|previous|earlier) \w+)\b[^\n]*(?:\n[ \t]*(?:[-*+\u2022]|\d+[.)])[^\n]*)*/gim;
export const USER_CHOSE_RE = /[^.\n;]*\b(?:as you (?:asked|chose|wanted|said|decided|instructed|requested)|(?:which|that) is what you (?:chose|asked for|wanted|picked|decided)|per your (?:instruction|request|choice|answer)|at your request)\b[^.\n;]*/gi;
export const LATER_ITEM_RE = /^[ \t]*(?:[-*+][ \t]+)?(?:\*\*|__)?(?:still open|open|next|leftovers?|still to do|to do)(?:\*\*|__)?[ \t]*:(?:\*\*|__)?[ \t]*(?:in |at )?(?:the |a )?(?:next|later|following|tomorrow'?s?) session\b[^\n]*/gim;
export const OTHERS_ITEM_RE = /\bwaits? (?:on|for) (?!you\b|your\b|me\b|my\b|the user\b)(?:[a-z][\w.-]*'s\b|the (?:customer|client|vendor|owner|backend|designer|ops)\b)|^\s*(?:[-*+]|\d+[.)])\s+(?:\*\*|__)?your own (?:[\w-]+ )?(?:checks?|tests?|runs?)(?:\*\*|__)?\s*:/i;
export const OPEN_HEADING_RE = /^\s*(?:[-*+]\s+)?(?:\*\*|__)?(?:still open|open items?|still to do|left to do|remaining)(?:\*\*|__)?\s*:(?:\*\*|__)?\s*$/i;
export const LIST_ITEM_RE = /^\s*(?:[-*+\u2022]|\d+[.)])\s+/;
export function blankOthersItems(text: string) {
  const lines = text.split('\n');
  const out = lines.map((l) => (LIST_ITEM_RE.test(l) && OTHERS_ITEM_RE.test(l) ? ' '.repeat(l.length) : l));
  for (let i = 0; i < out.length; i += 1) {
    if (!OPEN_HEADING_RE.test(out[i] ?? '')) continue;
    let j = i + 1;
    while (j < lines.length && LIST_ITEM_RE.test(lines[j] ?? '') && (lines[j] ?? '').search(/\S/) > (lines[i] ?? '').search(/\S/)) j += 1;
    if (j === i + 1) while (j < lines.length && LIST_ITEM_RE.test(lines[j] ?? '')) j += 1;
    if (j > i + 1 && out.slice(i + 1, j).every((l) => !l.trim())) out[i] = ' '.repeat((out[i] ?? '').length);
  }
  return out.join('\n');
}
export const blankLines = (m: string) => m.replace(/[^\n]/g, ' ');
export function pendingProse(text: string) {
  return blankOthersItems(blankRecords(text).replace(DIFF_HOLD_RE, blankLines).replace(CARRIED_OPEN_RE, blankLines)
    .replace(LATER_ITEM_RE, blankLines).replace(USER_CHOSE_RE, blankLines)
    .replace(NOT_RUN_SPAN_RE, (m) => (CANNOT_RUN_HERE_RE.test(m) ? blankLines(m) : m)));
}
export function handsBack(closeTail: string) {
  const t = closeTail.replace(NO_HANDBACK_RE, ' ').replace(NOTHING_PENDING_RE, ' ');
  return HANDBACK_RE.test(t) || PERSON_ASK_RE.test(t) || OPEN_ACT_RE.test(t);
}
// What a forward read leaves out: a parenthetical aside records a call already made ('not run (your call,
// environment-sensitive)'), a past report clause, a record of decisions taken.
export const blankPastClauses = (closeTail: string) => closeTail.replace(/\([^()\n]*\)/g, (m) => ' '.repeat(m.length))
  .replace(PAST_REPORT_CLAUSE, (m: string, kept: string) => kept + ' '.repeat(m.length - kept.length));
export const blankPast = (closeTail: string) => blankRecords(blankPastClauses(closeTail)).replace(DIFF_HOLD_RE, (m) => ' '.repeat(m.length));
// The pending half of a done close also takes a FUTURE-frame hand-back with no pending word ('Push when you approve',
// 'The push is yours'), never a past report (re-verify 3 R3-M2).
export function handsBackAhead(closeTail: string) {
  return handsBack(blankPast(closeTail));
}
// The words that made it a hand-back, for the ledger row: with no PENDING_RE word its pending half read the literal
// 'undefined' (audit 2026-10-10 C15, 5e550031: 'committed + undefined' over 'held for your review').
export function handBackText(closeTail: string) {
  const t = blankPast(closeTail).replace(NO_HANDBACK_RE, ' ').replace(NOTHING_PENDING_RE, ' ');
  for (const re of [HANDBACK_RE, PERSON_ASK_RE, OPEN_ACT_RE]) { const m = t.match(re); if (m) return m[0].trim(); }
  return 'hand-back';
}
export function pendingItems(closeTail: string) {
  return [...closeTail.matchAll(new RegExp(PENDING_RE.source, 'gi'))];
}
export function itemIsAWait(closeTail: string, m: RegExpExecArray) {
  if (RUNNING_ITEM_RE.test(m[0])) return true;
  if (!/^(?:awaiting|waiting (?:on|for))$/i.test(m[0])) return false; // a step, not a wait
  const object = closeTail.slice(m.index + m[0].length).split(/\s+/).filter(Boolean).slice(0, 6).join(' ');
  // a bare 'awaiting review' names no running seat, and the FIRST noun decides: work before approval is a wait on the
  // work ('awaiting the verifier's answer'), approval first is a hand-back (re-verify 2 R2-B1, R2-m3); the running
  // work's own possessive is the work ('waiting for its sign-off' - a resumed verifier, audit 2026-10-10 C15, 5e550060)
  if (/^reviews?\b/i.test(object)) return false;
  const a = object.search(APPROVAL_WORDS);
  const w = object.search(WORK_WORDS);
  return w >= 0 && (a < 0 || w < a);
}
// Two shapes of a status line over live work the lists above missed (audit 2026-10-10 C15). The close's mandated hold line
// ('the diff stays uncommitted for your review') read as a hand-back and short-circuited this test (5e550102: blocked 3s
// after an async verifier launched) - it is the standing state of the tree, not the next act, so it is blanked here. And
// a step GATED on the running work ('Only tasks 4-5 remain to start, once the orders agent is done') is the model's own
// next move after that work reports, not one handed to anybody (5e550039: three implementer seats running); a step with no
// such condition ('The review agent is queued; next step is task 5.') stays a stall, as review B2 measured.
export const DIFF_HOLD_RE = /\b(?:the |this |that |your )?(?:diff|change|changes|work|tree)\b[^.\n;]{0,40}?\b(?:stays?|is|are|remains?|kept|left|held)\s+(?:\w+\s+)?(?:uncommitted\s+)?(?:for|pending) (?:your|the user'?s) review\b|\b(?:still )?held for (?:your |the user'?s )?review\b|\buncommitted for your review\b/gi;
export const GATED_STEP_RE = /\b(?:once|when|after|as soon as)\s+(?:the\s+|its\s+|their\s+)?(?:[\w-]+\s+){0,2}?(?:agents?|seats?|reviewers?|verifiers?|implementers?|builds?|runs?|suites?|jobs?|ci|pipelines?|workers?|forks?|it|they|each|both)\s+(?:is |are |has |have )?(?:done|finish(?:es|ed)?|complete[sd]?|reports?|reported|lands?|landed|returns?|returned|green)\b/i;
export const AFTER_WAIT_RE = /^\s*(?:[-*+]\s+)?(?:\*\*|__)?(?:after that|after this|after which|then|once (?:that|those|they|it)(?:'s| is| are)? (?:done|in))\b/i;
export function sentenceAt(text: string, index: number) {
  const before = text.slice(0, index);
  const from = Math.max(before.lastIndexOf('.'), before.lastIndexOf('\n'), before.lastIndexOf('!'), before.lastIndexOf(';')) + 1;
  const m = /[.!;\n]/.exec(text.slice(index));
  return text.slice(from, m ? index + m.index : text.length);
}
// An ANSWER to the user's own question is no stall when what it lists as open belongs to somebody else or was deferred
// by the user: 'Is there something we need to pass for backend?' got 'No ... Waiting on the customer: the Google client
// ids. Still open but deferred: item 7 ... You said that comes later.', and the done-close block forced a ~136k restate
// of the same facts (audit 2026-10-10 C15, 5e550037). Any hand-back, or an item that is the model's own step, still blocks.
export const THIRD_PARTY_RE = /^(?:the |a |an |our |their )?(?:customers?|clients?|vendors?|backend|ops|operations|designers?|design|product|legal|support|qa|apple|google|app store|play store|store review|app review|stripe|another team|other team|[\w-]+ team|third[- ]party)\b/i;
export const DEFERRED_RE = /\b(?:deferred|later|postponed|parked|out of scope)\b/i;
// ...unless the answer ends on an offer of the model's own next move ('I can start the plan for those 42 now.' - the
// corpus replay's one such answer, 5e550039), which is a decision whatever else the list says.
export const OFFER_TAIL_RE = /\bI (?:can|could) [^.\n]{0,120}\b(?:now|next|from here|for you|today)\b[^.\n]*\.?\s*$/i;
// An ANSWER to a request for information, from a turn that changed nothing, reports the state and the steps the user
// asked for (audit 2026-10-11 SD10, session 5e550009: 'Show me the merge order as sentences' got a read-only git survey
// and a list opening on a ticket 'committed ... waiting for its PR'; the done-close block forced a 'Nothing is waiting
// on me' retry at 338k). The model's own next move, an approval hand-back or any changing call keeps the close judged.
export const INFO_PROMPT_RE = /^\s*(?:please\s+|can you\s+|could you\s+)?(?:show|list|explain|describe|summari[sz]e|tell me|give me|walk me through|what|which|how|why|where|who|whose|is|are|was|were|does|do|did|has|have)\b|\?\s*$/i;
export const READ_ONLY_TOOL_RE = /^(?:Read|Grep|Glob|LS|LSP|WebFetch|WebSearch|ToolSearch|TodoWrite|TaskOutput|BashOutput|TaskList|TaskGet|ListMcpResourcesTool|ReadMcpResourceTool)$|^mcp__.+__(?:find|get|search|list|read|query|resolve|fetch)[\w-]*$/i;
// PowerShell's read verbs stand beside the POSIX heads, in the capitals its cmdlets carry: `test-all` is a project script.
export const READ_HEAD_RE = /^(?:ls|cat|head|tail|grep|egrep|fgrep|rg|wc|cut|sort|uniq|tr|column|echo|printf|pwd|cd|true|stat|file|du|df|which|whoami|date|uname|tree|jq|diff|cmp|realpath|basename|dirname|nl|awk|(?:Get|Select|Measure|Sort|Test|Resolve)-[A-Z][A-Za-z]+|Format-(?:Table|List|Wide|Hex)|Write-(?:Output|Host))$/;
export const GIT_SAFE_SUB = /^(?:status|log|show|diff|rev-parse|rev-list|ls-files|ls-tree|ls-remote|describe|blame|shortlog|merge-base|cat-file|for-each-ref|show-ref|grep|name-rev|check-ignore|cherry|fetch)$/;
export const GIT_LIST_FORM: Record<string, RegExp> = { branch: /^(?:--show-current|-[arvl]+|-vv|--all|--remotes|--list|--merged|--no-merged|--no-color)$/, tag: /^(?:-l|--list|-n\d*)$/, remote: /^-v$/ };
export const GIT_LIST_SUB = /^(?:stash (?:list|show)|worktree list|reflog(?: show)?|remote (?:show|get-url))(?:\s|$)/;
export const OWN_MOVE_RE = /\b(?:I(?:'ll| will| can| could| am going to| plan to|'d (?:suggest|recommend))|let me|shall I|want me to)\b/i;
// The hand-backs that put a decision to the user, as against those that only describe ('tell me when it's done', 'your own
// login', 'from you') - answersInfoRequest's veto when the close names nothing pending.
export const DECISION_HANDOFF_RE = /\b(?:your call|up to you|over to you|your (?:move|turn|court|decision|choice|pick|go-?ahead|approval|sign-?off|green light|say-?so)|say the word|(?:when(?:ever)?|once|if|after|until|as soon as) you(?:'ve| have)? (?:approve|confirm|decide|say|choose|pick|sign|give|agree|ok)\w*)\b/i;
export const STATE_ITEM_RE = /^(?:awaiting|waiting (?:on|for)|still (?:running|building|working|going)|not pushed|nothing pushed|un-?pushed|still open|still held for (?:your )?review)$/i;
// A survey loop is a read too (audit 2026-10-20 C03, 5e550097: 'is there any unfinished tasks left?' was answered from
// four `for f in $(find ...); do s=$(grep ...); echo ...; done | sort` reads, every one judged a change, so the answer
// was held as a done-close and a manufactured ask followed, ~2.2M re-sent). A command substitution is judged as the
// command it runs and stands in as one word; `$((...))` is arithmetic; a `<(` / `>(` process substitution stays out.
// The shell's own grammar words (for ... in, do, done, if, then, fi, set -o, a bare assignment) change nothing.
export const SHELL_GRAMMAR_RE = /^(?:do|then|else|elif|if|while|until|!|\{|\()\s+/;
// A typed QUESTION is answered, whatever the turn wrote on the way (the user's ruling of 2026-10-20 on audit C03: 5e550084
// asked whether one task was the only one left for a sibling app, the turn sed-edited two card statuses, and the held
// answer became a 'What next?' ask answered 'Stop here', ~100k re-sent; 5e550012 drew 'I haven't understood what you want
// from me'). A request worded as a question ('can you fix it?') is an instruction and keeps the turn judged.
export const REQUEST_QUESTION_RE = /^\s*(?:please\s+)?(?:can|could|would|will)\s+you\b/i;
export function askedQuestion(prompt: string) {
  const last = prompt.split('\n').map((l) => l.trim()).filter(Boolean).pop() || '';
  return /\?["')\]]*$/.test(last) && !REQUEST_QUESTION_RE.test(last);
}
// THE OPEN DECISION MET WITH A QUESTION (2026-11-10, the user's report on 2.9.0, task-solve): a stop's ask answered through
// Other with 'Tell me what issues you have found here?', then rejected with 'Tell me about issues', then a typed 'why do
// you keep asking' - and each answer came back with the same ask attached, the last close held as a prose decision. The
// newest ask the USER settled (an answer or their rejection; a hook's denial decided nothing) is read: an option label
// picked closes it; Other text, the text given with a rejection, or the one typed message after it is the input, and a
// question there means the turn answers it and ends - the ask comes back when a later message picks, approves or says go
// on. Returns { text, fromRow (rows back from the newest), kind: 'other' | 'rejected' | 'typed', askText } or null.
// `guard-stop-contract:question` in ALFRED_CODE_HOOKS_OFF switches it off.
export const INFO_OPEN_RE = /^\s*(?:(?:please\s+)?(?:can|could)\s+you\s+)?(?:show|list|explain|describe|summari[sz]e|tell me|give me|walk me through|what|which|how|why|where|who)\b/i;
export const REJECTED_SAID_RE = /\btool use was rejected\b[\s\S]*?the user said:[ \t]*\n([\s\S]*)$/i;
// the harness's own words in the said-slot carry no question of the user's: the 'clarify' button, a bare deny
export const HARNESS_SAID_RE = /^\s*(?:Denied by user\b|The user wants to clarify these questions\b)/i;
export function isQuestionInput(text: unknown) {
  const t = String(text || '').replace(/\n\s*Note: The user's next message[\s\S]*$/i, '').trim();
  const last = t.split('\n').map((l) => l.trim()).filter(Boolean).pop() || '';
  if (!last) return false;
  const info = INFO_OPEN_RE.test(last);
  if (REQUEST_QUESTION_RE.test(last) && !info) return false;
  return info || askedQuestion(t);
}
export function askAnswerValues(r: { block: Block, row: Row, at: number }) {
  const result: unknown = r.row.toolUseResult;
  const answers = result && typeof result === 'object' && 'answers' in result ? result.answers : undefined;
  if (answers && typeof answers === 'object') return Object.values(answers).map((a) => String(a));
  return [...resultText(r.block).matchAll(/"((?:[^"\\]|\\.)*)"="((?:[^"\\]|\\.)*)"/g)].map((m) => m[2] ?? '');
}
// --- Stop: the done-gate probe - a done claim over a turn's source edit, measured ---------------------
// 'Fixed' typed over a change nothing ran is the claim `habits-done-gate` exists to stop. LOG-ONLY
// since 2026-09-25: a close claiming the change done, fixed, passing, works or ready over a turn with a
// source edit writes one probe row per turn - `unrun` when the edit landed after the turn's last run, or
// none ran - and the analyzer counts the misses; it never holds the close.
// The CLAIM is a claim shape, never the word: 'how it works', 'a fixed trigger', 'the done gate', a
// second-person 'when you're ready' and a colour ('the header is green') pass, and a sentence saying
// it did not run disarms itself - only the skill's own 'not run - <why>' result line (a dash or colon
// after 'not run') disarms the close; 'Not tested on Windows.' is a caveat, never that line (C1).
// A source edit is a write that landed inside the project, outside `.claude/` and the docs root, on no
// prose file and none of git's own (`.gitignore`, `.gitattributes`, `.git/`): a file tool's, or a shell
// write (redirection, `tee`, in-place `sed`/`perl`, a copy or move destination, `rm`, an interpreter
// script's literal path) read through shell-writes.mts - under a Bash-first harness the shell IS the
// write route. What a rule-following close writes after its check is none either (C2): a path git
// ignores (one `git check-ignore`, at a Stop that holds a claim over edits past the last run), and a
// path this turn created and then deleted - the scratch the quality-gates baseline says to delete.
// A RUN is wider than the RUNNERS list above,
// because here a miss counts an honest close as unrun: any shell command that is not a read, a write, git or a
// package install counts, and so does a dispatched agent (its own runs are in its own transcript).
// A run's own output file is no edit. A call a hook denied before it ran counts as neither.
export const EDIT_TOOL_RE = /^(?:Edit|Write|MultiEdit|NotebookEdit)$/;
// A navigation server's two edit tools (the I12 ruling), by name under any registration: a rename or a safe
// delete changes source, credited to its declaring file (`relative_path`) - the references it rewrote elsewhere
// are not named in the call (2.1.5 final review R8/R9).
export const NAV_EDIT_RE = /^mcp__.+__(?:rename_symbol|safe_delete_symbol)$/;
export const DONE_GATE_SKILL_RE = /(?:^|:)(?:alfred-)?habits-done-gate$/;
export const DISPATCH_TOOL_RE = /^(?:Agent|Task)$/;
// git's own bookkeeping, never a build input: the install phase's git-hygiene write lands here (B-M5)
export const GIT_OWN_RE = /(?:^|[\\/])\.git(?:[\\/]|$|ignore$|attributes$)/i;
// a shell write that makes the whole file, so deleting that path later in the turn undoes it (C2)
export const MAKES_WHAT_RE = /^(?:a shell redirection|a `tee` write|a copy\/move destination|an interpreter write)$/;
// what a run leaves behind, never a source file: `make test > test.log`, `| tee run.out`
export const RUN_OUTPUT_RE = /\.(?:log|out|err|tmp|temp|bak|orig|rej|pid|trx)$/i;
// a shell write that changes no source content: a directory, a mode, an empty file
export const NO_CONTENT_VERB_RE = /^(?:mkdir|rmdir|touch|chmod|chown)$/;
export const DONE_NOISE_RE = /\bdone[- ](?:gate|word|claim)s?\b|\bdefinition of done\b/gi;
export const NOT_RUN_RE = /\b(?:could ?n[o']?t|can ?n[o']?t|cannot|unable to|did ?n[o']?t|was ?n[o']?t able to|ha(?:ve|s) ?n[o']?t)\s+(?:yet\s+)?(?:be(?:en)?\s+)?(?:run|ran|build|built|test|tested|verif(?:y|ied)|execut(?:e|ed))\b|\bnot (?:yet )?(?:run|built|tested|verified)\b|\b(?:untested|unverified)\b/i;
// the result line `habits-done-gate` asks for in place of a claim: 'not run - <why>' (C1)
export const NOT_RUN_LINE_RE = /^not (?:yet )?run\**\s*[-:\u2013\u2014]/i;
// 'when you're ready', 'once you are done reviewing' - the user's state, not the change's
export const YOU_CLAUSE_RE = /\byou(?:'re|\u2019re|\s+are|\s+were|'ve been|\s+have been)\b[^,;]*/gi;
// 'once the cache warms', 'if it works for you' - a condition, never a claim
export const COND_CLAUSE_RE = /\b(?:when|whenever|once|until|unless|if|as soon as)\b[^,;]*/gi;
export const CLAIM_RES = [
  /^(?:all |now |everything(?:'s| is) )?(done|fixed|ready|works|passing|resolved)\b/i,
  /\b(?:is|are|'s|'re|was|were|be|been|now|looks?|seems?)\s+(?:now\s+|all\s+|fully\s+|already\s+)?(done|fixed|ready|working|passing|resolved)\b(?!\s+(?:by|at|on)\b)/i,
  /(?<!\b(?:how|what|why|where|whether|if)\s)\b(?:tests?|suites?|specs?|builds?|checks?|it|this|that|everything|all)\s+(?:now\s+|all\s+|should\s+|will\s+)?(pass(?:es|ing)?|works?|succeeds?)\b/i,
  /\b(works|passes)\s+(?:now|again|fine|correctly|as expected)\b/i,
  /\bI(?:'ve| have)?\s+(?:now\s+|just\s+)?(fixed)\b/i,
  // green only over a build or test subject - 'the header is green' is a colour
  /\b(?:tests?|suites?|specs?|builds?|ci|checks?|pipelines?|runs?)\s+(?:(?:is|are|'s|'re|was|were|looks?|seems?|stays?|now)\s+)*(?:all\s+)?(green)\b/i,
  /^all\s+(green)\b/i,
  // the signs `habits-done-gate` names: 'this fixes it', 'should be good to go', 'all set'
  /(?<!\b(?:how|what|why|whether|if)\s)\b(?:this|that|it|which)\s+(?:should\s+|will\s+|now\s+)?(fix(?:es)?)\s+(?:it|this|that|the|a|an)\b/i,
  /\b(good to go)\b/i,
  /(?:^|\b(?:is|are|'s|'re)\s+)all\s+(set)\b/i,
];
export function doneClaim(text: unknown) {
  const sentences = String(text || '').replace(DONE_NOISE_RE, ' ').split(/(?<=[.!?])\s+|\n+/)
    .map((raw) => raw.trim().replace(/^(?:[-*>]|\d+\.)\s+/, '').replace(/^\*\*|\*\*$/g, ''));
  if (sentences.some((s) => NOT_RUN_LINE_RE.test(s))) return null; // the honest close the skill asks for
  for (const whole of sentences) {
    if (!whole || /\?["')\]*]*$/.test(whole)) continue; // a question claims nothing
    if (NOT_RUN_RE.test(whole)) continue; // this sentence says it did not run
    const s = whole.replace(YOU_CLAUSE_RE, ' ').replace(COND_CLAUSE_RE, ' ').replace(/^[\s,;:-]+/, '');
    for (const re of CLAIM_RES) {
      const m = re.exec(s);
      if (m && !/\b(?:not|never|no|nothing|yet to)\s+(?:\w+\s+)?$|n't\s+(?:\w+\s+)?$/i.test(s.slice(Math.max(0, m.index - 30), m.index + m[0].length - (m[1] ?? '').length))) return m[1];
    }
  }
  return null;
}
// a package manager fetching or listing, never building or testing
export const NOT_A_RUN_CMD_RE = /^(?:(?:npm|pnpm|yarn|bun)\s+(?:install|i|ci|add|remove|rm|uninstall|un|view|info|ls|list|outdated|why|config|init|link|login|whoami|pack|publish|version)|pip3?\s+(?:install|uninstall|list|show|freeze|download)|(?:python3?|py)\s+-m\s+pip|dotnet\s+(?:restore|add|new|tool|nuget|remove|list|sln)|(?:uv|poetry|pdm)\s+(?:add|remove|sync|lock|install|pip|show)|cargo\s+(?:add|remove|install|update|fetch)|go\s+(?:get|mod)|brew|apt(?:-get)?)(?=\s|$)/i;
export const RUN_WRAPPER_RE = /^(?:[A-Za-z_]\w*=\S*|time|timeout\s+\S+|command|exec|nice|sudo|env(?:\s+-u\s+\S+|\s+-\w+)*|npx(?:\s+-[-\w]+)*|bunx|(?:pnpm|yarn)\s+(?:exec|dlx)|(?:uv|poetry|pipenv|hatch|pdm|rye)\s+run|bundle\s+exec|xvfb-run|then|do|else|if|while|until|!)\s+/;
// C2: the edits git ignores, asked ONCE for every candidate. A deleted directory no longer says it was
// one, and `node_modules/` matches only the slash form, so a removal is asked both ways (a deleted
// TRACKED file an ignore pattern also matches answers to the slash form too - the one miss, accepted).
// Git echoes each ignored path as asked. No git, no repo (exit 128) or a timeout ignores nothing,
// which is the gate as it was.
export function ignoredEdits(root: string, edits: Edit[]): Set<Edit> {
  const byQuery = new Map<string, Edit[]>();
  const ask = (q: string, e: Edit) => { const list = byQuery.get(q); if (list) list.push(e); else byQuery.set(q, [e]); };
  for (const e of edits) {
    const q = e.rel.split(/[\\/]/).join('/');
    ask(q, e);
    if (e.del) ask(`${q}/`, e);
  }
  let out = '';
  try {
    const r = spawnSync(...(require('./hook-prelude.mts') as typeof import('./hook-prelude.mts')).gitSafe(['check-ignore', '-z', '--stdin'], {
      cwd: root, input: [...byQuery.keys()].join('\0') + '\0', encoding: 'utf8', timeout: 3000, windowsHide: true,
    }));
    if (!r.error && r.status === 0) out = String(r.stdout || '');
  } catch { /* no git: nothing is ignored */ }
  const hit = new Set<Edit>();
  for (const q of out.split('\0')) for (const e of byQuery.get(q) || []) hit.add(e);
  return hit;
}
// The NO-STRATEGY probe (audit 2026-10-11, session 5e550015: 21 Edits over 5 files, habits-execution-strategy never
// loaded, against the always-on clause that makes its Skill call the first action of a multi-file task, before the
// first edit). Read from flowState's whole-transcript facts: the session edited 2+ files and loaded the skill never, or
// only after its first edit.
// Audit 2026-10-20 C08: 3 of 3 conforming flow runs logged it - the PLAN written at step 2 counted as the first edit
// (5e550129, 5e550097, 5e550087), a generated doc (5e550093), scratch scripts under the session scratchpad (5e550130,
// 5e550088), and a resumed step-4 session whose plan already carried its approved mode (5e550062, 5e550131). Only a
// SOURCE edit counts (probeSourceFile), and a plan read back with its `Approved:` stamp before the first one settles it.
export function strategySkippedOverFiles(f: StrategyFacts | null | undefined) {
  if (!f || f.noStrategyLogged || !Array.isArray(f.editFiles) || f.editFiles.length < 2) return null;
  if (f.strategyAt >= 0 && f.strategyAt < f.firstEditAt) return null;
  if (f.approvedReadAt >= 0 && f.approvedReadAt < f.firstEditAt) return null;
  return { loaded: f.strategyAt >= 0 ? 'after-first-edit' : 'never', files: f.editFiles.map((x: string) => x.split(/[\\/]/).pop()) };
}
