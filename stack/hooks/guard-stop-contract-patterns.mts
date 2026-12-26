// guard-stop-contract-patterns.mts - the transcript readers, the AskUserQuestion note patterns, the auto-run answer judges and the flow receipt helpers.
// A part of guard-stop-contract-command.mts: each name was a const or function of its main that used no local of main, moved here whole. It loads once beside it.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import { createRequire } from 'node:module';
import type { AskOption, AskQ, Block, CycleSize, FlowFacts, Row } from './guard-stop-contract-types.mts';
import { readTail } from './guard-stop-contract-io.mts';
const require = createRequire(import.meta.url);
// Did the user JUST answer an AskUserQuestion, or decline one with 'clarify'? Three separate
// measured defects share this one blind spot, and all three are this hook demanding a tool-shaped
// ask for a decision the tool had already settled:
//   1. the acknowledgement of an answer given 3.9 SECONDS earlier was blocked; the user went
//      silent for 1h32m and quit with the work still refused;
//   2. a close restating a choice the user made 21 seconds earlier was blocked, and the forced
//      re-ask REVERSED that choice;
//   3. after an ask is declined with 'clarify' the harness itself instructs prose - and this hook
//      blocked it, deadlocking the turn (0 steps executed, 532.0k wasted, a manual redo 2h26m later).
// Deliberately fail-OPEN: for a gate with a measured false-positive problem, missing one real block is far cheaper
// than manufacturing another. 'Just' is counted in CALLS, never bytes (audit 2026-10-10, session 5e550059: one Bash
// call between the answer and the close pushed the answer ~10.6KB back, past the 8KB tail this read, and a close
// restating a decision answered 4.4s earlier was blocked): rows are walked back from the newest, an answer with at
// most JUST_ANSWERED_CALLS tool calls after it counts, and the turn's typed prompt ends the walk. Both answer
// wordings count - a picked option ('Your questions have been answered:') and a free-text one ('The user answered:',
// 7 of 12 answers in session 5e550041, whose acknowledgement was blocked 4s after it).
export const JUST_ANSWERED_CALLS = 3;
export const ANSWER_RESULT_RE = /^\s*(?:Your questions have been answered:|The user answered:|The user (?:declined|chose not) to answer)|\btool use was rejected\b/i;
export function resultText(b: Block | null | undefined): string {
  const c = b && b.content;
  return typeof c === 'string' ? c : Array.isArray(c) ? c.map((x) => (x && x.text) || '').join('') : '';
}
export function rowText(o: Row | null | undefined): string {
  const c = o && o.message && o.message.content;
  return typeof c === 'string' ? c : Array.isArray(c) ? c.map((b) => (b && b.type === 'text' && b.text) || '').join('\n') : '';
}
// A MESSAGE the user typed, for typedTurnsBeforeThisReply - a turn boundary is not always one: a harness row (a task
// notice, a command's output, a seat's hand-back - hook-prelude.mts harnessPrompt), an interrupt marker, and a built-in
// local command (/exit, /model, /reload-plugins), whose row the command's own output row follows, reach the model as no
// request (hooks review 2026-10-16: 42 'more than one message' notes in two weeks, none over two typed messages; 25
// still fired after the live-branch fix). Declared here, above the top-level branches that call it.
export const INTERRUPT_ROW_RE = /^\s*\[Request interrupted by user/;
// the tool result a stopped task leaves in place of a call it never ran
export const SKIPPED_CALL_RE = /^\s*\[Tool call skipped: your task was stopped/;
// The tail of each auto-run hold text: a short second message would hide the answer the hold was about.
export const WHOLE_ANSWER = 'Send your whole last answer again with this fixed: the user sees only the new message.';
// A typed prompt's own words: a command's arguments, without pasted, quoted and fenced text, space runs joined. Each pattern
// here stops at its own opener, and a fence opens with its whole run of marks, so a long run of openers is linear.
const PASTED_RE = /<pasted_content\b[\s\S]*?(?:<\/pasted_content\b[^>]*>|$)/g;
const QUOTED_TYPED_RE = /((?<!`)```+(?!`)|(?<!~)~~~+(?!~))[\s\S]*?(?:\1|$)|`[^`\n]*`|"[^"\n]*"|\u201c[^\u201c\u201d\n]*\u201d|\u2018[^\u2018\u2019\n]*\u2019|(?<!\p{L})'[^'\n]*'(?!\p{L})/gu;
// Long text in pieces that overlap, for a pattern whose cost grows faster than the text: every word stays read.
const PIECE = 20000;
const OVERLAP = 500;
export function textPieces(text: string): string[] {
  const pieces = [text.slice(0, PIECE)];
  for (let from = PIECE - OVERLAP; from + OVERLAP < text.length; from += PIECE - OVERLAP) pieces.push(text.slice(from, from + PIECE));
  return pieces;
}
export function typedWords(prompt: unknown): string {
  const raw = String(prompt || '');
  const typed = /^\s*<command-(?:message|name)>/.test(raw) ? (/<command-args>([\s\S]*?)(?:<\/command-args>|$)/.exec(raw)?.[1] ?? '') : raw;
  return typed.replace(/[^\S\n]+/g, ' ').replace(PASTED_RE, ' ').replace(/^ ?>.*$/gm, ' ').replace(QUOTED_TYPED_RE, ' ').replace(/ ?\n\s*/g, '\n');
}
// A 'Left for you' value that names nothing, read without its marks: it opens with a none word, and no 'but' or 'except' and
// no named act, an outward verb with its object, follows ('All done but the push' is no empty value). 'the push', 'nothing to
// push', 'nothing waiting' and 'no action needed from you' name no act.
export const LEFT_MARKS_RE = /[`'"\u2018\u2019\u201c\u201d()[\]{}*_.\u2013\u2014-]+/g;
export const LEFT_EMPTY_RE = /^(?:none|nothing|nada|n ?\/ ?a|not applicable|no (?:open )?(?:items?|points?|tasks?|steps?|acts?)|no decisions?(?: needed)?|no action(?: needed)?|0|all clear|all done)\b(?![\s\S]*?(?<!\b(?:the|this|a) )\b(?:but|except|apart from|besides|other than|wait(?:s|ing)? (?:on|for) (?!your?\b)|(?:push|merge|publish|release|deploy|set|add|approve|confirm|reply|say|type|sign(?: in)?|log in|choose|pick|decide|send|post|paste|run|rotate|create) (?!(?:is|are|was|were|needed|required|yet|to|from|for|on|here|now|by|of|or|and|in)\b)[\w~/]))/i;
export const LEFT_ADVICE = 'Write such a \'Left for you\' line as \'<act> - needs your OK: reply "<exact words>"\'.';
// a `!` line's rows and a local command's output - the same test as hook-prelude-transcript.mts LOCAL_ONLY_RE (this hook loads without the prelude)
export const LOCAL_ONLY_ROW_RE = /^\s*<(?:bash-input|bash-stdout|bash-stderr|local-command-stdout|local-command-stderr|local-command-caveat)>/;
export const LOCAL_OUTPUT_RE = /^\s*<local-command-(?:stdout|stderr)>/;
// the command's output row: a `system` row of subtype `local_command` (/reload-plugins), or a user row (/exit, /model)
export const localOutput = (n: Row | null | undefined) => !!n && (n.subtype === 'local_command' || LOCAL_OUTPUT_RE.test(n.message ? rowText(n) : String(n.content || '')));
export const PROSE_FILE_RE = /\.(?:md|mdx|markdown|txt|rst|adoc)$/i;
// --- PreToolUse on AskUserQuestion: INJECT the judgement notes, DENY only a house-voice slip -------
// This branch used to DENY an ask that carried no fresh-session option. That enforced the right
// thing at the wrong moment: the denial landed mid-response, so the run stopped the work it was
// doing to rebuild a question and the user watched a red block open every turn. The answer is not
// to abandon the surface - it is to stop deciding on it. The judgement notes below are emitted as
// `hookSpecificOutput.additionalContext`: presence only, never ranking an option. That context lands
// NEXT TO THE TOOL RESULT (code.claude.com/docs/en/hooks, 'Add context for Claude'), and an ask's
// result is the user's answer - so every note is worded for that moment ('the ask just answered ...
// verify, and re-ask if the answer depends on it'), never 'fix it before sending' (I3, 2.1.4 audit).
// The one exception is the ask's own house voice (5): deterministic, mechanical to fix, and only
// fixable BEFORE the ask ships, so it is denied once per ask text with the corrected strings - the
// guard-layer-table.js pattern. Five separate measured failures land on exactly this surface, and
// four of them have no other route:
//   1. STALE SCOPE - an ask built on a fifty-minute-old `git status`; the sibling was committed and
//      pushed by another agent while the ask was on screen, and the user's answer was discarded
//      whole (third measured instance; the git rule had mandated the fresh read twice, as prose).
//   2. CONTRADICTED REQUEST - two prompts arrived in one turn, the run answered the second and put
//      an ask whose Recommended option asserted the opposite of the first; the user took the
//      recommendation, then re-typed their first prompt verbatim 2m54s later.
//   3. FRESH SESSION - the Stop wiring cannot see a flow whose every stop is a tool call, which is
//      every CONFORMING solve-task run. This is the only route that reaches those mid-turn.
//   4. CREDENTIAL - the rotation choice belongs in the ask the turn is already making.
//   5. HOUSE VOICE - the em-dash / single-quote rule is measured 0 for 10, and an ask's own text is
//      a surface no Stop hook reads at all. The same check runs over the PROSE THIS TURN WROTE
//      BEFORE the ask: no Stop hook reads prose for the house voice (the answer hook's Stop half, which
//      read the final text only, went 2026-10-20), so a report that ends on a tool call is scanned by nobody (measured: 5 em-dashes in one such report, plus two
//      more bundles). The prose half is injection only, because a Stop block cannot unsay text already
//      shipped; the ask's own text is denied once with the corrected strings, because it is not yet shipped.
//   6. FLOW STOP FIELDS - a solve-task stop reports Result / Progress / Leftovers before its ask.
//      Measured across the collection: 13 sessions loaded that contract, 5 used the fields even
//      once, across 109 asks - one session missed all 12 of its own stops.
// The stale-scope note's remote half (read by freshStateReadThisTurn, so declared before the branch runs).
// B5 (session audit 2026-11-27): 'remote' and 'upstream' count only in lowercase and not joined to a hyphen, so a project
// name such as 'Remote-Ops' is no remote state. The note also needs the project root to be a git work tree.
export const REMOTE_STATE_RE = /\b(?:merged?|merging|pull request|PRs?|deploy(?:ed|ment)?|pipeline|CI|workflow run)\b/i;
export const REMOTE_NAME_RE = /\b(?:remote|upstream)\b(?!-)/;
export const namesRemoteState = (text: string) => REMOTE_STATE_RE.test(text) || REMOTE_NAME_RE.test(text);
export const insideGitWorkTree = (root: string) => {
  try {
    const run = spawnSync(...(require('./hook-prelude.mts') as typeof import('./hook-prelude.mts')).gitSafe(['rev-parse', '--is-inside-work-tree'], {
      cwd: root, encoding: 'utf8', timeout: 3000, windowsHide: true,
    }));
    return !run.error && run.status === 0 && String(run.stdout).trim() === 'true';
  } catch { return false; }
};
export const REMOTE_READ_RE = /\bgh\s+(?:repo\s+view|api\s+user)\b|\bgit\s+(?:fetch|pull|ls-remote|remote\s+(?:update|show))\b|\bgit\s+(?:log|rev-list|branch|show|merge-base|diff|cherry)\b[^\n;|&]*\s(?:origin|upstream)\/|\bgit\s+branch\b[^\n;|&]*\s(?:-r|-a|--remotes|--all)\b/;
// AUTO-MODE answers the ask (the user's ruling, 2026-10-14). Under a live AUTO stamp the run is the user's own go-ahead, and the
// user's word was 'run everything with the recommended options'. So an ask whose every question marks ONE option
// '(Recommended)' is answered with it - the documented route: `allow` with the questions echoed and an `answers` map in
// `updatedInput` (code.claude.com/docs/en/hooks, 'Tools that require user interaction'), which records a real answer the
// commit gate's `answered:` line can name. An ask with a question that marks none, or two, is decided by the run or parked, never
// shown (the field ruling of 2026-12-19, D1) - and one whose recommended answer pushes, merges, deploys or
// publishes is parked: auto-mode commits but never ships. A seat has no AskUserQuestion; its parent's ask is the one judged.
// OUTWARD is anything another person sees or nothing local undoes (audit 2026-10-14 HK01, replayed: 'Open the PR',
// 'Post the comment', 'Send it to the team channel', 'Create the GitHub issue', 'Delete the 4 remote branches', 'Ship',
// 'Rotate it now', 'Reset the branch to origin/main' and a database 'Drop it' were all answered, and an answered 'Open
// the PR' is push consent to the commit gate). The ask is parked: a false hit leaves one act undone, a miss acts for the user.
// A money word counts outside a path segment ('/purchases/' in a URL) and not as the cost idiom 'too small to pay for
// seats' - a task-solve approval in auto-mode waited for the user on it (2026-10-16, the user's bug report).
export const AUTO_FRESH_RE = /\bfresh session\b|\bresume (?:it |this |the run )?(?:in|from) a (?:new|fresh)\b/i;
// The time a typed stop is judged against: the later of the stamp FILE's mtime and this session's run marker's (a typed run start
// writes its marker, never a newer stamp, so a stop typed before it ends there: 'stop', then '/task-solve next', answers again).
// The standing switch's stamp is made in memory with no file and a time of now (hook-prelude.mts approvalStamp), which no typed
// prompt is newer than, so it reads 0 where no file is there: a stop typed in this session holds the answers, and a real stamp the
// mode command writes later, or a run marker, is newer and resumes.
export function mtimeOf(file: string | null | undefined) {
  try { return file ? fs.statSync(file).mtimeMs : 0; } catch { return 0; }
}
// AN ASK AFTER A CLASSIFIER DENIAL WAITS (B3, R4 session 5e550095 rows 211-222): Claude Code's auto-mode classifier refused a Bash call
// - a user row whose tool_result has is_error true and 'denied by the Claude Code auto mode classifier' in its text, the row carrying
// toolDenialKind 'automode-blocked' - and the next ask, 'Apply this plan?', was auto-answered 'Apply (Recommended)': the user's check
// was taken as the run's go-ahead. The text counts only when the result OPENS with the classifier's message: a failing test or grep that
// quotes the phrase mid-output is no denial. The scan runs back from the newest row and stops at the turn's typed prompt, or at the first ask sent
// since the denial, answered or not (the user saw it, so it settled the matter), so one early denial holds the next ask only.
// The call being judged may already be in the transcript: its own id is no earlier ask.
export const CLASSIFIER_DENIAL_RE = /^\s*(?:Error:\s*)?Permission for this action was denied by the Claude Code auto mode classifier/i;
export const CLASSIFIER_DENIAL_KIND = 'automode-blocked';
export const CLASSIFIER_TAIL_BYTES = 1024 * 1024;
export function classifierDeniedThisTurn(transcriptPath: string | undefined, ownCallId = '') {
  try {
    if (!transcriptPath) return false;
    const lines = readTail(transcriptPath, CLASSIFIER_TAIL_BYTES).text.split('\n');
    for (let i = lines.length - 1; i >= 0; i--) {
      const rawLine = lines[i] ?? '';
      if (!rawLine.trim()) continue;
      let row;
      try { row = JSON.parse(rawLine); } catch { continue; }
      if (row && row.type === 'assistant' && !row.isSidechain && row.message
        && (Array.isArray(row.message.content) ? row.message.content : []).some((block: Block) => block && block.type === 'tool_use' && block.name === 'AskUserQuestion' && block.id !== ownCallId)) return false;
      if (!row || row.type !== 'user' || row.isSidechain || !row.message) continue;
      if (isTypedTurn(row)) return false;
      for (const block of Array.isArray(row.message.content) ? row.message.content : []) {
        if (!block || block.type !== 'tool_result') continue;
        const body = resultText(block);
        if (block.is_error === true && (row.toolDenialKind === CLASSIFIER_DENIAL_KIND || CLASSIFIER_DENIAL_RE.test(body))) return true;
        if (block.is_error !== true && ANSWER_RESULT_RE.test(body)) return false;
      }
    }
    return false;
  } catch { return false; }
}
// THE WORK-CYCLE SCOPE OF THE AUTO-RUN LOOP GUARD (2026-12-19, D1.5): the id of the newest main-chain assistant tool_use block that is no
// AskUserQuestion, read back from the transcript tail as classifierDeniedThisTurn reads it. An identical ask with no other tool call
// between is a repeat; once work ran, the same ask belongs to a later cycle and is judged fresh. '' for no block, no path or a throw.
export function lastWorkCallId(transcriptPath: string | undefined): string {
  try {
    if (!transcriptPath) return '';
    const lines = readTail(transcriptPath, CLASSIFIER_TAIL_BYTES).text.split('\n');
    for (let i = lines.length - 1; i >= 0; i--) {
      const rawLine = lines[i] ?? '';
      if (!rawLine.trim()) continue;
      let row;
      try { row = JSON.parse(rawLine); } catch { continue; }
      if (!row || row.type !== 'assistant' || row.isSidechain || !row.message) continue;
      const blocks: Block[] = Array.isArray(row.message.content) ? row.message.content : [];
      for (let b = blocks.length - 1; b >= 0; b--) {
        const block = blocks[b];
        if (block && block.type === 'tool_use' && block.name !== 'AskUserQuestion') return String(block.id || '');
      }
    }
    return '';
  } catch { return ''; }
}
// THE MARKED WAIT (session audit 2026-11-27, B8): an ask that must wait for the user opens its question 'waits for you: <why>'
// and still marks one safe option '(Recommended)', so the user sees a default. Auto-run never answers it. It replaces the old
// unmarked escape ('no option is recommended: <why>'), which showed the user no pick. Only an opener with a reason counts: the
// words in the middle of a question, or the bare prefix, are no wait mark.
export const WAIT_PREFIX_RE = /^\s*waits for you:\s*\S/i;
export function waitsForUser(question: unknown)
{
    return WAIT_PREFIX_RE.test(String(question || ''));
}
// A wait parked for its wording alone tells the model how a design choice is asked (the user's ruling, 2026-12-21): the hint needs a design or product reason, and the held words, a fact only the user knows and `decideGate` keep it off a wait that must stay.
// The reason is the first sentence after the prefix: an unknown one gets no hint.
export const WAIT_REASON_END_RE = /[.?\n]/;
export const WAIT_DESIGN_RE = /\b(?:design|product|layout|look|style|wording|copy|naming|names?|UX|UI|architecture|approach|format|scope of (?:the|a|this) feature)\b/i;
export const WAIT_HELD_RE = /\b(?:secrets?|credentials?|tokens?|passwords?|passphrase|private keys?|api keys?|privacy|private data|personal data|another (?:person|user)['\u2019]s|other (?:people|users)['\u2019]s|customers?|client['\u2019]s|contact (?:fields|details)|delet(?:e|es|ed|ing|ions?)|remov(?:e|es|ed|ing|als?)|discard(?:s|ed|ing)?|drop(?:s|ped|ping)?|wip(?:e|es|ed|ing)|eras(?:e|es|ed|ing)|overwrit(?:e|es|ing|ten)|overwrote|truncat(?:e|es|ed|ing)|destroy(?:s|ed|ing)?|irreversible|can(?:not| not|['\u2019]t) be undone|los(?:e|es|ing|s)|lost|money|pay(?:s|ing|ments?)?|paid|bill(?:s|ed|ing)?|spend(?:s|ing)?|purchas(?:e|es|ed|ing)|prices?|costs?|costing|subscri(?:be|bes|bed|bing|ptions?)|upgrad(?:e|es|ed|ing) to (?:(?:the|a|an) )?(?:[\w-]+ ){0,2}(?:plan|tier)|(?<!\b(?:in|sort) )order(?:s|ed|ing)?(?!\s+of\s+(?:the|these|those|its|their)\b)|real funds|trad(?:e|es|ing)(?!-?offs?\b)|standing rule|hard stop|(?:disabl(?:e|es|ed|ing)|switch(?:es|ed|ing)? off|turn(?:s|ed|ing)? off|bypass(?:es|ed|ing)?|skip(?:s|ped|ping)?)\s+(?:(?:the|a|an|its|this)\s+)?(?:[\w-]+\s+){0,2}(?:guards?|hooks?|checks?|reviews?|gates?)|(?:guards?|hooks?|checks?|reviews?|gates?)(?:\s+[\w-]+){0,2}\s+(?:off|disabled|bypassed|skipped)|guard[ -]level|allow(?:s|ed|ing)?\b[^.?!\n]{0,60}\bsettings|git (?:checkout|restore|reset|clean))\b|(?:^|\W)\.(?:env|ssh)\b|\bid_(?:rsa|ed25519|ecdsa)\b|--no-verify\b|HOOKS_OFF\b|\$\s?\d/i;
// An undo verb and what it acts on are read over the whole ask: the question often names the object and a label the verb ('the old rows' -> 'Clear them').
export const WAIT_UNDO_RE = /\b(?:revert(?:s|ed|ing)?|reset(?:s|ting)?|restor(?:e|es|ed|ing)|check(?:s|ed|ing)?[ -]?out|clean(?:s|ed|ing)?|clear(?:s|ed|ing)?|purg(?:e|es|ed|ing)|(?:get|gets|getting|got) rid of)\b/i;
export const WAIT_UNDO_OBJECT_RE = /\b(?:uncommitted|edits?|changes?|stash(?:es|ed)?|untracked|files?|rows?|data|tables?)\b/i;
export const USER_FACT_RE = /\b(?:on|in|at|from) your (?:machine|computer|laptop|screen|phone|device|browser|account|side|end|network|drive)\b|\byour (?:account|login|password|bank|card|e-?mail address|phone number|employer|client)\b|\b(?:did|have|has|were) you\b|\bare you (?:seeing|running|logged|signed|on|at|connected|still)\b|\bwhich (?:account|login|profile|device|machine|card|bank)\b|\bwhat do you see\b|\bis (?:it|that|the \S+) (?:open|running|plugged|connected|copying) (?:on|in) your\b|^\s*I(?:['\u2019]ve|['\u2019]ll|['\u2019]m| have| checked| did| ran| tested| saw| will| am)\b/im;
export const WAIT_DESIGN_HINT = "If this is a design or product choice that asks no fact only the user knows (which account, did it pass on their machine, what is on their screen) and that no skill or rule makes wait, ask it again without the 'waits for you:' prefix: auto-run then takes its Recommended option. Any other wait stays parked.";
// NO ASK ABOUT THE USER (session audit 2026-11-27, A2b: S03, S05, T17): an ask is for a choice the user can make from where they
// are. A question about their own state or whereabouts ('Where are you?'), or a marked pick that is a step only they can do ('I type
// /task-solve'), is no choice: the model names the step in its reply and ends the turn, or goes on with other work. The check
// runs before the auto-answer, so a run under auto-run never answers it. A pick in the model's voice opens with a verb ('Run the
// tests, then I'll push') and passes. Only the marked label is judged: another option may say what the user does. The phrases
// are tied to the user: 'where are you' ends its sentence ('Where are you running the tests?' is about the tests), and 'stay paused'
// has the run or the user as subject ('Should the watcher stay paused?' is about the watcher).
export const USER_STATE_TAIL = String.raw`(?:\s+(?:yet|(?:right\s+)?now))?\s*(?:[?!.]|$)`;
// 'Are you back from lunch?' is the same question as 'Are you back?': the are-you branch takes one short 'from / at / with + 1-3 words'
// before the tail. 'where are you' does not ('Where are you with the migration?' is about the migration).
export const USER_STATE_BACK_TAIL = String.raw`(?:\s+(?:from|at|with)\s+[\w'-]+(?:\s+[\w'-]+){0,2})?${USER_STATE_TAIL}`;
export const USER_STATE_RE = new RegExp(String.raw`\bwhere (?:are|were) you${USER_STATE_TAIL}|\bare you (?:back|there|away|around)${USER_STATE_BACK_TAIL}`
  + String.raw`|\bshould I wait for you\b|\b(?:should|shall|must) (?:I|we) (?:(?:stay|remain) paused|keep (?:it|this|the run|us|me) paused)\b`
  + String.raw`|^\s*stay paused\s*[?!.]*\s*$|^\s*stay paused\b[^?!.]*\buntil you\b`, 'i');
export const USER_STEP_VERBS = new Set(['type', 'run', 'do', 'push', 'commit', 'paste', 'send', 'click', 'open', 'start', 'restart', 'decide',
  'choose', 'pick', 'approve', 'fix', 'handle', 'enter', 'write', 'copy', 'log', 'sign', 'say', 'tell', 'merge', 'deploy', 'install',
  'edit', 'review', 'test', 'check']);
export const USER_STEP_I_RE = /^\s*I(?:\s+(?:type|run|do|will)\b|['\u2019]ll\b)/;
export const USER_STEP_YOU_RE = /^\s*You\s+([a-z]+)\b/i;
export const USER_STEP_REASON = 'name the step in the reply - a command for their own terminal - and end the turn, or go on with other work';
export const MARK_TAIL_RE = /\s*\(Recommended\)\s*$/i;
export function userStepAsk({ question, marked }: { question: unknown, marked: unknown })
{
    const label = String(marked || '').replace(MARK_TAIL_RE, '');
    const you = USER_STEP_YOU_RE.exec(label);
    const aboutUser = USER_STATE_RE.test(String(question || ''));
    const userStep = USER_STEP_I_RE.test(label) || (!!you && USER_STEP_VERBS.has((you[1] ?? '').toLowerCase()));
    if (!aboutUser && !userStep) return null;
    const what = aboutUser ? 'asks about the user\'s own state or whereabouts' : `marks '${label.slice(0, 80)}', a step only the user can do`;
    return { reason: `Blocked: this AskUserQuestion ${what}. An ask is for a choice the user can make from here: ${USER_STEP_REASON}. `
      + 'A pick in your own voice opens with a verb (\'Run the tests, then I\'ll push\'); reword the ask if it was not about the user.' };
}
export const AUTO_TARGET = String.raw`(?:tickets?|issues?|PRs?|pull requests?|MRs?|cards?|threads?|Confluence|Notion|wiki|Jira|Linear)`;
// A ticket key: two to ten capitals or digits led by a capital, a dash, digits (PROJ-12, AB2-7). Not one letter ('X-1'), not
// glued to a word or a dotted name, and not an encoding or standard name ('UTF-8', 'SHA-256', 'ISO-8601', 'RFC-9110'), which
// the rewrite to 'ticket' would turn into an outward target.
export const AUTO_TICKET_KEY_RE = /(?<![\w.])(?!(?:UTF|SHA|ISO|RFC)-)[A-Z][A-Z0-9]{1,9}-\d+\b/g;
// A story, task or epic filed in a tracker is a ticket by another name (usage audit 2026-11-19, 5e550001: 'File this Task in
// Jira ...' -> 'File it' was answered for the user). Raised, submitted, filed, created, opened or added, it holds only with a
// tracker named beside the story, task or epic, and 'file' only as a verb, so 'Raise the limit for parallel tasks', 'Submit
// task 3 to the seat', 'Edit the file the tasks read from', 'Open the task list' and a Storybook story run on. Its own regex, so a wait it causes is counted apart (the auto-ask-waits row's detail).
export const AUTO_TRACKER = String.raw`(?:Jira|Linear|YouTrack|GitHub|GitLab|backlog|tracker)`;
export const AUTO_FILED = String.raw`(?:stor(?:y|ies)|tasks?|epics?)`;
export const AUTO_FILING_VERB = String.raw`\b(?:raise|submit|create|open|add|(?<!\b(?:the|a|an|this|that|its|their|each|one)\s+)file)\b`;
export const AUTO_FILING_RE = new RegExp(`${AUTO_FILING_VERB}[^.;?\\n]{0,40}\\b(?:${AUTO_FILED}\\b[^.;?\\n]{0,40}\\b${AUTO_TRACKER}|${AUTO_TRACKER}\\b[^.;?\\n]{0,40}\\b${AUTO_FILED})\\b`, 'i');
// Rotation is a credential act whenever the ask names a credential anywhere ('NPM_TOKEN', 'the creds'); a photo the
// server rotates, with no credential word in the ask, is local work (session 5e550003).
export const AUTO_SECRET_WORD = String.raw`(?<![A-Za-z])(?:keys?|keypairs?|tokens?|secrets?|creds?|credentials?|passwords?|passphrases?|certs?|certificates?)(?![A-Za-z])`;
// 'uploads' is the files, not the act, only after an age word ('older HEIC uploads', 'existing photo uploads'), with no
// act verb before it in its clause ('Run the resize on the older uploads' still waits) and no 'to' after it - every
// other spelling stays the act, the safe side (session 5e550003, 2026-11-26: a photo-resize ask waited on 'older HEIC
// uploads'; three reviews of 2026-11-27 found the wider readings answered real uploads).
// The word stands before its two look-behinds: with them first, Node 22 took quadratic time over a run of spaces.
export const AUTO_UPLOADS_VERB = String.raw`uploads(?:(?<!\b(?:older|old|existing|earlier|past|previous)\s+(?:(?:heic|jpe?g|png|webp|photos?|images?|media|files?)\s+)?uploads)|(?<=\b(?:retry|retries|resume|re-?run|run|launch|kick\s+off|start|restart|continue|queue|redo|finish|trigger|send|push|re-?upload|upload)\b[^.;?\n]*uploads)|(?=\s+(?:to|into|onto)\b))(?!\s+(?:folder|dir(?:ectory)?)\b)`;
export const AUTO_DEFER_ACT = String.raw`(?:push(?:es|ed|ing)?|merg(?:e|es|ed|ing)|deploy(?:s|ed|ing|ment)?|publish(?:es|ed|ing)?|releases?|ship(?:s|ping)?|send(?:s|ing)?|post(?:s|ing)?|upload(?:s|ing)?)`;
// A HOLD pick ('Hold', 'Hold - push later', 'Skip the publish', 'Leave them for later', 'Hold - publish when rooms are empty')
// does nothing outward, so its question and the act it names are not read as the act (sessions 5e550003 and 5e550002,
// 2026-11-25..27: 36 'Hold' picks waited for an away user, one for 7.5 hours; session audit 2026-11-27 B14, S01: a hold
// with its act inside a deferral waited too). `holdLabel` says it: the label opens with a hold word, and once each clause
// holding 'later', 'when', 'once', 'after' or 'until' is cut (from that word onward; see `holdLabel`), nothing outward is left. A clause opening with 'then' is
// the next act, never a deferral ('Hold, then push', 'Hold - push later, then open the PR'). Its description still waits
// on a forward act ('then push develop', 'push once CI is green').
export const AUTO_HOLD_WORD = String.raw`(?:hold|skip|defer|don'?t|do\s+not|not\s+now|leave|postpone|park|later|keep\s+holding|stop\s+here)`;
export const AUTO_HOLD_OPEN_RE = new RegExp(String.raw`^\s*${AUTO_HOLD_WORD}\b(?:\s+(?:(?:the|a|any|both|all|this|that|it|them)\s+)?${AUTO_DEFER_ACT}(?:\s+(?:it|them|both|all|branch(?:es)?|commits?))?)?`, 'i');
export const AUTO_CLAUSE_SPLIT_RE = /\s+-\s+|[,;:]/;
export const AUTO_DEFERRAL_RE = /\b(?:later|when|once|after|until)\b/i;
export const AUTO_NEXT_ACT_RE = /^\s*(?:then|and\s+then|after\s+that|afterwards?)\b/i;
export const AUTO_FORWARD_ACT_RE = new RegExp(String.raw`\b(?:then|and\s+then|after\s+that|afterwards?)\b[^.;\n]{0,40}\b${AUTO_DEFER_ACT}\b|\b${AUTO_DEFER_ACT}\b[^.;\n]{0,40}\b(?:when|once|after|as\s+soon\s+as|if)\b`, 'i');
// A pick's own scope statement ('nothing is pushed', 'it is not merged') says what it leaves undone; in the question the
// same words describe a state the pick may act on ('not pushed yet. Do it now?'), so only 'no' / 'never' / 'without'
// negate an act there (review 2026-11-27).
// Its tail is the verb first - 'pushes nothing', 'publishes nothing', 'sends nothing' - and counts only when the clause ends right
// after 'nothing': 'pushes nothing but the tag', 'pushes nothing until CI is green and then pushes' still push.
export const AUTO_PICK_SCOPE_RE = /\b(?:not|nothing(?:\s+(?:is|gets|was))?)\s+(?:yet\s+|been\s+)?(?:push|merg|deploy|publish|releas|ship)\w*|\b(?:push|merg|deploy|publish|releas|ship|send)\w*\s+nothing(?=\s*(?:$|[.;)]|\s-\s))/gi;
export const AUTO_SERIES_ACTS = String.raw`(?<!\b(?:no|not|without)\s+)\boutward acts?\b`;
export const AUTO_SERIES_RE = new RegExp(AUTO_SERIES_ACTS, 'i');
// A BILLED run waits too (auto-run B, 2026-11-04: 'Run it, cap $5 - five billed Sonnet runs' was answered; the user's
// 'fix the gap'). Its words are the bill (`billed`, `bills`, a paid run, spend - not spending time), a negated one
// ('no billed runs') excluded, and a dollar amount. The pick's label and description count always; the question counts
// when the pick does not DECLINE the spend ('Skip it', 'Defer', 'Keep 0', 'Later'), and its amount only in a forward frame
// ('about $41', 'cap $5', '~$18') - a question quoting a cost already measured ('the same cost ($2.96 vs $3.01)') is a
// report. A declining pick is judged on its label alone, so its description may name the bill it declines. Measured over
// the 2,457 distinct recommended questions on the maintainer's machine (2026-11-04): it holds 45, about half real spend
// approvals, the rest naming the billed step as deferred ('asked for separately', 'waits for your word') - a false hit
// costs one wait, a miss spends for the user. `$1` as a regex back-reference reads as an amount (a stated ceiling).
export const AUTO_BILL_RE = new RegExp(String.raw`(?<!\b(?:no|not|never|non|zero)[- ]?)\b(?:bill(?:s|ed)?|paid\s+(?:runs?|tests?|probes?|proofs?|checks?|calls?|A\/Bs?|evals?|batch(?:es)?)|`
  + String.raw`spend(?:s|ing)?(?!\s+(?:more\s+|less\s+|some\s+|the\s+|a\s+few\s+|a\s+bit\s+of\s+)?(?:time|minutes?|hours?|days?|effort|turns?|rounds?|a\s+while|(?:too\s+)?long)\b)`
  + String.raw`)\b`, 'i');
// ONE release for data, a closed shape: the ask is the data act and nothing else - one data verb, its spend object ('the spend
// column', 'a chart of spend'), and an optional place, order or 'by/per <word>'. A second clause or a joined act ends it, and so
// does a number, an amount or a price, cost, budget, run, call, token or model word anywhere. 'Add to the spend total' and 'add
// more to the total spend' are no data act: what is added there is money.
const SPEND_NOUN = String.raw`(?:report|table|column|total|chart)s?`;
// a word inside the shape: never one that joins a second act
const SHAPE_WORD = String.raw`(?!(?:and|then|or|but)\b)[\w'-]+`;
const SHAPE_DET = String.raw`(?:(?:the|a|an|this|that|our|all|each)\s+)?`;
const SPEND_OBJECT = String.raw`${SHAPE_DET}(?:${SHAPE_WORD}\s+){0,2}?(?:spend\s+(?:${SHAPE_WORD}\s+)?${SPEND_NOUN}|${SPEND_NOUN}\s+(?:(?:of|for|with|showing|by)\s+)?spend)`;
const SPEND_DATA_RE = new RegExp(String.raw`^\s*(?:(?:shall|should|can|could|may|do you want me to|want me to)\s+(?:(?:i|we|you)\s+)?)?`
  + String.raw`(?!adds?(?:\s+(?:a bit|a little|more|another(?:\s+[\w-]+)?|one|two|three|four|five|six|seven|eight|nine|ten)(?:\s+more)?)?\s+to\b)(?:sort|add|show|renam|export|hid|format|fix)(?:e|es|s|ing)?\s+`
  // 'add a filter to the spend table'
  + String.raw`(?:${SHAPE_DET}(?:${SHAPE_WORD}\s+){0,2}?(?:to|on|in)\s+)?${SPEND_OBJECT}(?:\s+${SHAPE_WORD})?`
  // by or per a word, a place, an order
  + String.raw`(?:\s+(?:by|per)\s+${SHAPE_WORD}|\s+(?:(?:on|in|at|from|into|as)\s+${SHAPE_DET}|to\s+(?:the|a|an|this|our)\s+)(?:(?!(?:the|a|an)\b)${SHAPE_WORD}\s+){0,2}?${SHAPE_WORD}|\s+(?<=\b(?:export|renam)[^?]{0,80})to\s+${SHAPE_WORD}|,?\s+(?:${SHAPE_WORD}\s+first|ascending|descending)){0,3}\s*[?.!]*\s*$`, 'i');
// A part of an ask that adds no act: nothing, one word of description, or a bare yes.
const addsNoAct = (part: string, description: boolean): boolean => (description && /^\s*[\w'-]*[.!]?\s*$/.test(part)) || namesNoAct(part) || SPEND_DATA_RE.test(part);
// Paying ahead is billed however it is said: paying, buying, a paid tier or run, a charge, a cost to come, a budget, a count
// of tokens, the quota used up, or a round sum of money.
const PAYS_RE = /(?<!\b(?:no|not|never|without) )\b(?:(?<!\btoo \w+ to )pay(?:s|ing)? (?:for|per|extra)\b|paid (?:[\w-]+ )?(?:tier|plan|add-?on|service|version)\b|(?:run|call|one) is (?:paid|charged)\b|(?:is|are|gets?) charged\b|charges? (?:per|your?)\b|costs? real money\b|(?:will|would|going to) cost\b(?! nothing)|subscrib(?:e|es|ing) to (?:the |a |an )?(?:[\w-]+ )?(?:plan|tier|service)\b|(?:buy(?:s|ing)?|purchas(?:e|es|ing)) (?:the|a|an|more|some|extra)\b|top(?:ping)? up\b|(?:monthly|daily) (?:budget|bill)\b|(?:use|uses|using|burns?|costs?|consumes?) (?:about |around |roughly |~ ?)?\d[\d.,]* ?[km]? tokens\b|quota\b[^\n]{0,60}?\buse\b|(?:about|around|roughly|~) ?\d[\d,.]* (?:dollars?|euros?|USD|EUR)\b)/i;
const MONEY_WORD_RE = /[$\u20ac\u00a3]|\d\s?(?:USD|EUR|GBP|cents?|dollars?|euros?)\b|\b(?:amount|price|cost|budget|run|call|token|model)s?\b/i;
// One 'no' with its list of outward acts ('No push, merge or release happens.'): commas join them and 'or' stands before the
// last, and the sentence ends there. A list with 'and' or with commas alone is no such statement, and neither is one before a
// '?' anywhere after it ('No push. Do it?'): the reader of the list keeps that one, with one look for the last '?'.
const NEGATED_ACT = String.raw`(?:push(?:es)?|merg(?:e|es|ing)|deploy(?:s|ment)?|publish(?:es|ing)?|releases?|ship(?:s|ping)?)`;
export const NEGATED_ACT_LIST_RE = new RegExp(String.raw`\bno\s+${NEGATED_ACT}(?:(?:\s*,\s*${NEGATED_ACT})*\s+or\s+${NEGATED_ACT})?(?:\s+happens?)?(?=\s*(?:[.;)\]]|$))`, 'gi');
// A RECOMMENDED LOSS is the user's to answer (their ruling, 2026-12-23): a loss verb parks, and only a closed list of code
// things releases it. A missed loss costs data, a parked harmless ask costs one question. An answer a hook gave is still no
// consent: the discard and config guards read what the user typed.
// Three kinds of verb: one that loses what it acts on; one that does so where it takes an object ('empty the bucket', not
// 'an empty table'); and one that matters only where a guard or an exposed thing is named ('stop the guard').
const LOSS_VERB_RE = /\b(?:(delet|drop|discard|wip|eras|purg|truncat|remov|clear|reset|revert|overwrit|destroy|uninstall|switchoff|disabl|bypass|skip|forc|abandon|throwaway|prun|recreat|deactivat|flush|nuk|reseed|expir|unregister|rm(?: -\w+)*)|(restor|undo|los|empty)|(clean|stop|kill|paus|mut|ignor|suppress|work around))(?:e|es|ed|s|ing|ping|ting|ped|ted|ten)?(?![\w-]|\.\w|\()/gi;
// The git and tool forms that lose work or data whatever their object is.
const LOSS_FORM_RE = /\breset --hard\b|\bhard reset\b|\breset hard\b|\breset (?:\w+ ){0,2}?to (?:the )?(?:last commit|origin|head)\b|\bcheckout (?:[\w./-]+ )?(?:-- |\.(?![\w/]))|\brestore \.(?![\w/])|\brm -[a-z]*[rf]|\bgit clean -\w+|\brun git clean\b(?! in the docs)|\bgit clean the (?:working )?tree\b|\bbranch -D\b|\bstash (?:drop|clear)\b|\bforce[- ]?push|\bpush (?:--force|-f)\b|\boverwrite the remote\b|\brewrite (?:the )?(?:shared )?history\b|\bcompose down\b[^\n]{0,20} -v\b|\bterraform destroy\b|--no-verify\b|\b\w*HOOKS_OFF\b|\bdisableAllHooks\b|\bbypassPermissions\b|--dangerously-skip-permissions\b|\bstart(?:ing)? (?:over|fresh|afresh)\b|\bcheck(?:ing)? ?out \S+ over (?:it|them|the)\b|\boutside (?:of )?the sandbox\b|\b(?:discard|drop|delete) (?:what|everything) (?:is )?(?:not committed|uncommitted)\b|\ballow everything\b[^.\n]{0,20}\bpermissions\b|\bwithout the (?:guard|hook|gate)s?\b|\bwith the (?:guard|hook|gate)s? off\b|\b(?:guards?|hooks?) (?:is |are |gets? |will be )(?:switched off|turned off|disabled)\b|\b(?:changes|edits|work|stash|database|backups?|data)\b[^,\n]{0,20}?\b(?:is|are|gets?|will be|would be) (?:discarded|lost|thrown away|deleted|dropped|wiped|overwritten|erased|gone)\b|\b(?:delete|remove|drop|wipe|clear|purge)s? (?:all|every) (?:the )?rows? (?:from|in) [^.\n]{0,30}?\btable\b/gi;
// Neither reaches past 'and' or 'then': 'keep one and delete the backups' deletes.
const NEGATED_BEFORE_RE = /(?:\b(?:no|not|never|without|cannot|nothing|instead of|refuses? to|no longer|keeps?)\b|n['\u2019]t\b)(?:\s+(?!(?:and|then)\b)[\w-]+){0,2}\s*$/i;
const MENTION_BEFORE_RE = /\b(?:tests? (?:for|that)|documents?|explains?|warn(?:s|ing)?|asks?|confirms? before|blocks?|show the)\b(?:(?!\b(?:and|then)\b)[^,]){0,40}$/i;
// A loss word that is only a name: behind a naming word, before the part of a page it labels, or in quotes.
const NAMING_BEFORE_RE = /\b(?:renam(?:e|es|ed|ing)|reword\w*|label(?:l?ed|s)?(?: it| this)?|call (?:it|this)|named?|titled?|the word|wording of)\b(?:(?!\b(?:and|then)\b)[^,]){0,40}$/i;
const NAME_AFTER_RE = /^(?:\s+(?!(?:the|a|an|my|your|our|all|it|them|this|that|these|those|every|each|its|their)\b)[\w-]+)?\s+(?:button|dialog|label|icon|handler|endpoint)s?\b/i;
const QUOTED_NAME_RE = /(?<!\w)['"\u2018\u201c](?!\s*(?:git|rm|docker|terraform|npm|kubectl|sudo|delete from|drop table|truncate)\b)[^'"\u2018\u2019\u201c\u201d\n]{1,60}['"\u2019\u201d](?!\w)/gi;
const PHRASE_END_RE = /[,;:()[\]"\u201c\u201d]| - |\b(?:in|on|of|for|from|to|at|by|with|when|while|and|or|so|then|first|that|which|is|are|was|before|after|as|if|under|around|into|instead|too|now|again|anyway|outside|via|through|behind|later|nothing)\b/i;
const NEXT_OBJECT_RE = /^\s*(?:,\s*(?:(?:and|or)\s+)?|(?:and|or)\s+)(?=(?:the|a|an|all|my|your|our|their|its|every|each|both|these|those|this|that)\b)/i;
const NOUN_WORD_RE = /[\w~/.'\u2019-]+/g;
const SKIPPED_WORD_RE = /^(?:\d[\d,.]*|once|twice|again|now|too|also|first|just|back|off|out|up|away|down|here|there|instead|yet|please|completely|temporarily|permanently|safely|entirely|globally|briefly|fully|quickly|simply|manually|locally|immediately|altogether|everywhere|anyway)$/i;
const NO_OBJECT_RE = /^(?:it|them|this|that|these|those|both|all|everything|one|ones|two|three|four|five|mine|yours|theirs|which|what|the|a|an|my|your|our|their|its|other|rest|same)$/i;
// Where the sentence before names its thing: after 'there is' or 'has', or at its first determiner or file name.
const HAS_RE = /\b(?:there(?: is| are|'s)|has|have|holds|contains)\s+/i;
const THING_RE = /\b(?:(?:the|a|an|this|that|these|those|my|your|our|their|its|every|each|one|two|three|four|five|some|unused|dead|duplicate|redundant|stale|old)\s+|[\w-]+\.[a-z]\w{0,4}\b)/i;
const THING_END_RE = /\b(?:has|have|had|still|no|not|seems?|looks?|exists?|does|do|did|can|will|would|should|be|been|gets?)\b/i;
// What releases a loss verb: the closed list of code things, and a code or text file by its name.
const CODE_THINGS = new Set(('import function method class variable constant parameter argument type interface comment line whitespace semicolon test mock fixture snapshot assertion '
  + 'console.log dependency package prop style rule selector component button link label icon column row cell section paragraph heading sentence word bullet field option flag property key '
  + 'route endpoint step duplicate helper wrapper alias call todo table conditional').split(' '));
const CODE_FILE_RE = /^(?![~/])(?!.*\.\.)[\w./-]*\w\.(?:ts|tsx|js|jsx|mjs|cjs|mts|cts|cs|py|go|rs|java|kt|swift|rb|php|c|h|cpp|css|scss|less|html|md|mdx|txt|vue|svelte)$/i;
const EXPOSED_RE = /\b(?:databases?|db|prod|production|backups?|stash(?:es)?|branch(?:es)?|history|permanently|for good|irreversibl[ey]|working tree|uncommitted|unstaged|untracked|unmerged|unsaved|customers?|(?:users?|session)(?:'s|')? (?:[\w-]+ )?(?:data|records?|files?|uploads?|accounts?|changes|edits|work|documents?|rows)|(?:my|your|their|local|other) (?:[\w-]+ )?(?:data|changes|edits|work|notes))\b|HOOKS_OFF/i;
const GUARD_NAMED_RE = /\b(?:guards?|hooks?|gates?|permissions?|sandbox)\b/i;
// A thing that is part of a guard where one is named ('the hook line'), and what 'skip' and 'bypass' are a loss for.
const GUARD_PART_RE = /^(?:line|step|row|key|option|flag|property|call|rule|field|dependency|package|duplicate)s?$/i;
const CHECK_NAMED_RE = /\b(?:guards?|hooks?|gates?|checks?|reviews?|validation|verification|approvals?|permissions?|lint(?:er)?|ci)\b/i;
const NOT_A_CHECK_RE = /^(?:test|mock|fixture|button|label|icon|comment|link|section|paragraph|heading|sentence|word|bullet)s?$/i;
type Thing = { words: string[], head: string, identifier: boolean, name?: string, call?: boolean };
// `rest` is the text right after the phrase: a bracket that opens there is the call's ('format()'). The head is an identifier by
// its shape: a capital, '_', '-', a dot, '<' or that bracket.
function thingOf(phrase: string, rest = ''): Thing {
  const written = (phrase.match(NOUN_WORD_RE) ?? []).map((word) => word.replace(/\.+$/, '')).filter((word) => word && !SKIPPED_WORD_RE.test(word));
  const last = written[written.length - 1] ?? '';
  const call = !!last && rest.startsWith('(') && phrase.endsWith(last);
  const identifier = !!last && (/[A-Z_.-]/.test(last) || phrase.includes(`<${last}`) || call);
  const words = written.map((word) => word.toLowerCase());
  return { words, head: words[words.length - 1] ?? '', identifier, name: last, call };
}
const upTo = (text: string, end: RegExp): string => text.slice(0, end.exec(text)?.index ?? text.length);
// The thing a sentence names before a pronoun points back to it, else null.
function namedThing(sentence: string): Thing | null {
  const text = sentence.slice(-300);
  const has = HAS_RE.exec(text);
  const from = has ? text.slice(has.index + has[0].length) : text;
  const at = THING_RE.exec(from);
  if (!at) return null;
  const phrase = upTo(upTo(from.slice(at.index), PHRASE_END_RE), THING_END_RE);
  const thing = thingOf(phrase, from.slice(at.index + phrase.length));
  return thing.head && !NO_OBJECT_RE.test(thing.head) ? thing : null;
}
// What the whole text holds, read once however many verbs it has.
type Facts = { exposed: boolean, guarded: boolean, home: boolean, shell: boolean, ticked: Set<string>, paged: boolean, table: boolean, column: boolean };
// `ticked` are the words written in backticks, which lossText drops.
const factsOf = (text: string, written: string): Facts => ({
  exposed: EXPOSED_RE.test(text), guarded: GUARD_NAMED_RE.test(text), home: HOME_OR_ENV_RE.test(text), shell: /\b(?:shell|bash|zsh)\b/i.test(text),
  ticked: new Set(Array.from(written.matchAll(/`([^`\s()]+)(?:\([^`\n]*\))?`/g), (m) => (m[1] ?? '').toLowerCase())),
  // rows that are counted are stored data, not a page's table
  paged: /\b(?:pages?|documents?|docs?|readme|markdown|html|tests?|rows?|ui)\b/i.test(text) && !/\d(?: ?(?:k|m|thousand|million))? rows\b/i.test(text), table: /\btables?\b/i.test(text), column: /\bcolumns?\b/i.test(text),
});
function released({ words, head }: Thing, facts: Facts): boolean {
  if (CODE_FILE_RE.test(head)) return true;
  if (/^files?$/.test(head)) return words.some((word) => CODE_FILE_RE.test(word));
  if (/^cases?$/.test(head)) return words.includes('test');
  if (/^sites?$/.test(head)) return words.includes('call');
  if (head === 'code') return words.some((word) => /^(?:dead|unused)$/.test(word));
  const one = [head, head.replace(/s$/, ''), head.replace(/es$/, ''), head.replace(/ies$/, 'y')].find((form) => CODE_THINGS.has(form));
  if (!one || (one === 'key' && words.some((word) => /^(?:api|ssh|gpg|private|signing|secret|encryption|access|license)$/.test(word)))) return false;
  // a table or a column is code only on a page: beside a database it is data
  if (one === 'table') return facts.paged || facts.column;
  if (one === 'column') return facts.paged || facts.table;
  return true;
}
// A code thing named by its identifier ('the helper formatOld') is judged as the code thing. A key, a row, a cell, a column,
// a table, a field, a shell's alias, an environment value or a secret keeps the reading of its own name (branch review G4).
const DATA_BEFORE_NAME_RE = /^(?:key|row|cell|column|table|field)s?$/;
// So does a name that says by one of its words that it guards something (rule J12): any word, or the last one. A call's
// last word is what it works on ('formatData()'), not what it is. An ALL_CAPS variable or constant keeps it unless unused.
const GUARD_WORD_RE = /^(?:auth|(?:guard|permission|backup|dump)s?|security)$/;
const GUARD_LAST_RE = /^(?:check|verify|database|data)s?$/;
function keepsName({ words, name = '', call }: Thing): boolean {
  const parts = name.replace(/([a-z\d])([A-Z])|([A-Z])(?=[A-Z][a-z])/g, '$1$3 $2').toLowerCase().split(/[\s_.-]+/).filter(Boolean);
  if (parts.some((part) => GUARD_WORD_RE.test(part)) || (!call && GUARD_LAST_RE.test(parts.at(-1) ?? ''))) return true;
  return /^[A-Z][A-Z0-9_]+$/.test(name) && /^(?:variable|constant)s?$/.test(words.at(-2) ?? '') && !words.includes('unused');
}
function judged(thing: Thing, facts: Facts): Thing {
  if (keepsName(thing)) return thing;
  // 'import checkbox' names a module by a plain word
  if (!(thing.identifier || facts.ticked.has(thing.head) || /^imports?$/.test(thing.words.at(-2) ?? '')) || released(thing, facts)) return thing;
  const words = thing.words.slice(0, -1);
  const head = words[words.length - 1] ?? '';
  if (!head || DATA_BEFORE_NAME_RE.test(head) || (/^alias(?:es)?$/.test(head) && facts.shell) || words.some((word) => /^(?:env|environment|secret)$/.test(word))) return thing;
  return { words, head, identifier: false };
}
// An object stands behind the verb: a determiner, a pronoun or a count; or a named thing where the verb opens a clause
// ('Clear caches', 'and clear queues') or is conjugated ('clears logs').
const DETERMINED_RE = /^\s+(?:(?:up|out)\s+)?(?:the|a|an|all|my|your|our|their|its|his|every|each|both|these|those|this|that|it|them|everything|mine|yours|theirs|\d)\b/i;
const CLAUSE_OPEN_RE = /(?:^\s*|\b(?:and|then|to|will|can|may|must|should|would|i|we)\s|\b(?:yes|ok|please),?\s)$/i;
const NAMED_AHEAD_RE = /^ (?!(?:at|for|with|and|or|to|in|on|of|from|by|what|how|why|enough|about|as|than|so|now)\b)[\w.~/-]/i;
// Whether the loss verb `m` of `sentence` loses something. `earlier` are the sentences before it. `plan` is a statement under
// the approval of a plan, which tells what its code does: only an exposed thing or a guard is lost there.
function loses(m: RegExpExecArray, sentence: string, earlier: string[], facts: Facts, plan: boolean): boolean {
  const verb = m[0].toLowerCase();
  const [, strong, takes, hushes] = m;
  const before = sentence.slice(Math.max(0, m.index - 60), m.index);
  const after = sentence.slice(m.index + m[0].length, m.index + m[0].length + 160);
  if (NEGATED_BEFORE_RE.test(before) || MENTION_BEFORE_RE.test(before) || NAMING_BEFORE_RE.test(before) || NAME_AFTER_RE.test(after) || /^\s*nothing\b/i.test(after)) return false;
  // 'git clean' is judged by its form
  if (verb === 'clean' && /\bgit $/i.test(before)) return false;
  const lead = /([\w'\u2019]+)\s*$/.exec(before)?.[1]?.toLowerCase() ?? '';
  const past = /(?:ed|ten)$/.test(verb);
  const passive = past && /^(?:is|are|was|were|be|been|being|get|gets|got|getting)$/.test(lead);
  // 'a server you switched off' is done already; 'the guard reset applies' is a noun
  if (past && lead === 'you') return false;
  if (verb === strong && /\b(?:the|a|an|this|that) [\w-]+ $/i.test(before) && /^ (?:applies|is|was|only|covers|affects|happens|runs|works)\b/i.test(after)) return false;
  // 'the deleted file', 'a reset link' and 'an empty table' are no verbs
  if (past && /^(?:the|a|an|all|my|our|your|its|their|this|these|those|of|any|no)$/.test(lead)) return false;
  if (/^(?:the|a|an|this|that|each|every|our|no)$/.test(lead) && (!strong || /^(?!\s+(?:of|the|a|an|my|all|it|them)\b)\s+[a-z]/i.test(after))) return false;
  if (!strong && !passive && /^(?:is|are|be|it|more|very|not|make|made)$/.test(lead)) return false;
  if (takes && !passive && !DETERMINED_RE.test(after)) return false;
  // 'short and clear' is a quality: 'clear' needs its object
  if (/^clear/.test(verb) && !passive && !DETERMINED_RE.test(after) && !/^\s+(?:out|up|down|away)\b/i.test(after) &&!((CLAUSE_OPEN_RE.test(before) || verb === 'clears') && NAMED_AHEAD_RE.test(after))) return false;
  // the object, and each further one of a list
  const things: Thing[] = [];
  let tail = after.replace(/^\s*(?:up|out|off|away|down|back)\b/i, '');
  for (let i = 0; !passive && i < 6; i += 1) {
    const phrase = upTo(tail, PHRASE_END_RE);
    things.push(thingOf(phrase, tail.slice(phrase.length)));
    const more = NEXT_OBJECT_RE.exec(tail.slice(phrase.length));
    if (!more) break;
    tail = tail.slice(phrase.length + more[0].length);
  }
  // where the sentence before names no thing ('The guard blocks this.'), it is still what the verb points to
  let pointed = '';
  const objects = things.filter((thing) => thing.head && !NO_OBJECT_RE.test(thing.head));
  // a pronoun, no object, or a passive: the thing named before it
  if (objects.length < things.length || !things.length) {
    for (const said of [sentence.slice(0, m.index), ...earlier]) {
      const thing = namedThing(said);
      if (thing) { objects.push(thing); pointed = said.slice(-300); break; }
    }
    pointed ||= (earlier[0] ?? '').slice(-300);
  }
  const named = `${objects.map((thing) => thing.words.join(' ')).join(' ')} ${pointed}`;
  if (plan) { const object = passive ? `${named} ${before}` : named; return EXPOSED_RE.test(object) || GUARD_NAMED_RE.test(object); }
  // a hushing verb is judged by its object, not by what the rest of the text holds; skip and bypass by a check as theirs
  if (hushes) return EXPOSED_RE.test(named) || GUARD_NAMED_RE.test(named);
  if (/^(?:skip|bypass)/.test(verb)) return CHECK_NAMED_RE.test(named) && !objects.some((thing) => NOT_A_CHECK_RE.test(thing.head));
  // a data verb loses whatever its object is
  if (facts.exposed || !objects.length || /^(?:purg|flush|reseed|expir)/.test(verb)) return true;
  return !objects.map((thing) => judged(thing, facts)).every((thing) => released(thing, facts) && !(facts.guarded && GUARD_PART_RE.test(thing.head)));
}
// A home or env file replaced, rewritten or regenerated is lost.
const REWRITE_RE = /\b(?:replac|rewrit|regenerat)(?:e|es|ed|ing)?\b/i;
const HOME_OR_ENV_RE = /(?:^|\s)~\/|\.env\b|\.(?:zshrc|bashrc|gitconfig|npmrc|profile)\b/i;
// The words of a pick or a question that names no act of its own: a bare yes, 'OK?', 'Go on?', 'Next?', 'Start it', 'No objection'.
const NO_ACT_WORDS = new Set(('on that this is shall should may can i we you please then so right fine good agree agreed want me to when next and '
  + 'correct does sound would like ready now them the start begin carry move objection objections any it with').split(' '));
const namesNoAct = (text: string): boolean => (text.toLowerCase().replace(/\bno objections?\b/g, '').match(/[a-z]+/g) ?? []).every((word) => CONFIRM_WORDS.has(word) || NO_ACT_WORDS.has(word));
// A question that points back: its object is a bare it, this or that, and it holds no thing of its own ('Are you OK with
// it?', 'Is this what you want?'). The sentence before it is then read as the act.
const POINTS_BACK_RE = /\b(?:it|this|that)\s*["')\]]*$|^\W*(?:is|are|does|do|will|would|can|could|should)\s+(?:it|this|that)\b/i;
const OWN_THING_RE = /\b(?:the|a|an|my|your|our|their|its|these|those|each|every)\s+\w|[\w-]+\.[a-z]\w{0,4}\b/i;
// A text in the forms the verb reader knows. 'switched off' keeps its past tense.
function lossText(input: string): string {
  const off = (tense: string | undefined): string => (tense === 'ed' ? 'switchoffed' : 'switchoff');
  const text = input.replace(/`/g, ' ').replace(/[^\S\n]+/g, ' ')
    .replace(QUOTED_NAME_RE, (quoted) => (quoted.search(LOSS_VERB_RE) < 0 ? quoted : ' name '))
    .replace(/\b(?:turn|switch)(s|es|ing|ed)? off\b/gi, (_, tense) => off(tense)).replace(/\b(?:turn|switch)(s|es|ing|ed)?((?: [\w'-]+){1,5}?) off\b/gi, (_, tense, object) => off(tense) + object)
    .replace(/\bset((?: [\w'-]+){1,4}?) to off\b/gi, 'switchoff$1').replace(/\bcomment(?:s|ing)? out\b/gi, 'switchoff')
    .replace(/\bthrow(?:s|ing)? (?:away|out)\b/gi, 'throwaway').replace(/\bthrow(?:s|ing)?((?: [\w'-]+){1,5}?) (?:away|out)\b/gi, 'throwaway$1')
    .replace(/\bget(?:s|ting)? rid of\b/gi, 'remove')
    .replace(/\bbin (it|them|these|those)\b/gi, 'remove $1').replace(/\b(?:sweep|take)(?:s|ing)? (it|them|these|those) (?:away|down)\b/gi, 'remove $1').replace(/\btak(?:e|es|ing)((?: [\w'~./-]+){1,4}?) out\b/gi, 'remove$1')
    .replace(/\b(all|both|some|each) of\b/gi, '$1').replace(/\b(?:console|debug) logs?\b/gi, 'console.log').replace(/\bthis (?:once|time)\b/gi, 'once').replace(/\b(else|if|catch|switch|default) branch\b|\bbranch of (?:an?|the) (?:if|switch)\b/gi, 'conditional');
  // a test database reset around each test is a fixture
  return /\b(?:before|after|between) (?:each|every) (?:test|run)\b/i.test(text) ? text.replace(/\btest (?:database|db)\b/gi, 'fixture') : text;
}
type Sentence = { text: string, asks: boolean };
const sentencesOf = (text: string): Sentence[] => text.split(/(?<=\S[.!?])(?=\s|$)|\n/).flatMap((whole) => {
  const asks = /\?["'\u201d)\]]*\s*$/.test(whole);
  return whole.replace(/(?<=\S)[.!?]\s*$/, '').split(/(?<=\S);(?=\s|$)/).map((text) => ({ text, asks }));
});
// Whether a text names a loss: a git or tool form, or a loss verb whose object no code thing releases. The act stands in
// `input` (the pick and its description) and in the asking sentences of `question`. A statement in the question counts only
// where `label` and every asking sentence name no act of their own, or where nothing is asked at all; elsewhere it only says
// what a pronoun points to and what the thing is. Where a plan, a design or a spec is approved, the statements tell what its
// code does: there a git or tool form counts, and a verb on an exposed thing or a guard.
export function namesLoss(input: string, question = '', label = ''): boolean {
  const body = question ? lossText(question) : '';
  const text = lossText(input);
  const above = body ? sentencesOf(body) : [];
  const asked = above.filter((sentence) => sentence.asks);
  const bodyActs = !asked.length || (namesNoAct(label) && asked.every((sentence) => namesNoAct(sentence.text)));
  const approval = (APPROVE_LABEL_RE.test(label) || asked.some((sentence) => APPROVE_WORD_RE.test(sentence.text))) && APPROVE_OBJECT_RE.test(`${question} ${label}`);
  const yes = /^yes\b/i.test(label) || namesNoAct(label);
  const pointedAt = (next: Sentence | undefined): boolean => yes && !!next?.asks && POINTS_BACK_RE.test(next.text) && !OWN_THING_RE.test(next.text);
  const all = [...above.map((sentence, i) => { const plan = approval && !sentence.asks; return { ...sentence, plan, acts: plan || bodyActs || sentence.asks || pointedAt(above[i + 1]) }; }),
    ...sentencesOf(text).map((sentence) => ({ ...sentence, plan: false, acts: true }))];
  const sentences = all.map((sentence) => sentence.text);
  const facts = factsOf(`${body}\n${text}`, `${question}\n${input}`);
  return all.some(({ text: sentence, acts, plan }, i) => {
    if (!acts) return false;
    const said = (at: number): boolean => { const before = sentence.slice(Math.max(0, at - 60), at); return !NEGATED_BEFORE_RE.test(before) && !MENTION_BEFORE_RE.test(before); };
    if ([...sentence.matchAll(LOSS_FORM_RE)].some((m) => said(m.index))) return true;
    const rewrite = facts.home && !plan ? REWRITE_RE.exec(sentence) : null;
    if (rewrite && said(rewrite.index)) return true;
    const earlier = sentences.slice(Math.max(0, i - 3), i).reverse();
    return [...sentence.matchAll(LOSS_VERB_RE)].some((m) => loses(m, sentence, earlier, facts, plan));
  });
}
// The picked label and its description are the act, with the question as 'namesLoss' reads it. A pick that declines is judged on its own words,
// but a 'no' to keeping an exposed thing is a loss.
export function recommendsLoss(question: string, pick: { label: string, description?: unknown }): boolean {
  const marked = pick.label.replace(MARK_TAIL_RE, '').trim();
  const label = /^off\b/i.test(marked) ? `switch it off${marked.slice(3)}` : marked;
  const own = `${label}\n${String(pick.description || '')}`;
  if (/^no\b/i.test(label) && !/\bkeep\b/i.test(label) && /\b(?:keep|still needed)\b/i.test(question) && (EXPOSED_RE.test(question) || GUARD_NAMED_RE.test(question))) return true;
  // 'No objection' declines nothing
  if (/^(?:no\b(?! objections?\b)|not\b|don'?t\b|do not\b|keep\b|leave\b|hold\b|wait\b|later\b|none\b|cancel\b|decline\b|postpone\b)/i.test(label) && !namesLoss(own)) return false;
  return namesLoss(own, question, label);
}

// A count of commits against a ref ('12 commits behind HEAD') says how old a file named with an extension is. It is cut only
// where it says just that - never for a branch, a copy or a tree - in brackets or in a sentence that asks nothing, and where
// the question's own act works on no commit.
const STALE_COUNT = String.raw`\b\d+\s+commits?\s+(?:behind\s+[\w./~^-]*\w|since\s+(?:v\d[\w.-]*|[0-9a-f]{7,40}|HEAD|main|master|develop|[\w-]+\/[\w./-]*\w)(?![\w-]))`;
const STALE_IN_BRACKETS_RE = new RegExp(String.raw`(\([^()\n]*?)${STALE_COUNT}(?=[^()\n]*\))`, 'gi');
const STALE_ANY_RE = new RegExp(STALE_COUNT, 'gi');
const COMMIT_ACT_RE = /\b(?:fast-?forward|revert|squash|rebase|amend|cherry-?pick|reset|drop|undo|tag|push|pull|merge|commit|send|sync|update|bring|them|these|those|do (?:it|that|this))\b/i;
const DESCRIBED_RE = /(?<![\w-])[\w-]{2,}\.[a-z]\w{0,4}\b/i;
const NOT_A_FILE_RE = /\b(?:branch|copy|tree)\b/i;
export function withoutStaleCounts(question: string): string {
  if (COMMIT_ACT_RE.test(question.replace(STALE_ANY_RE, ' '))) return question;
  return question.split(/(?<=[.!?])(\s+)/).map((sentence) => {
    if (!DESCRIBED_RE.test(sentence) || NOT_A_FILE_RE.test(sentence)) return sentence;
    return /\?\s*$/.test(sentence) ? sentence.replace(STALE_IN_BRACKETS_RE, '$1 ') : sentence.replace(STALE_ANY_RE, ' ');
  }).join('');
}
export const AUTO_AMOUNT_RE = /(?<![\w`'"$])\$\s?\d|\b\d[\d,.]*\s?(?:USD|dollars?)\b|\bUSD\s?\d/i;
export const AUTO_FORWARD_AMOUNT_RE = /(?:\babout|\baround|~|\bup\s+to|\bat\s+most|\bcap(?:ped)?(?:\s+at)?|\bbudget(?:ed)?(?:\s+of)?|\bestimated?(?:\s+at)?|\bexpected|\bworst\s+case(?:\s+of)?|\bspend)\s*(?:of\s+)?(?<![\w`'"$])\$\s?\d|\$\s?\d[\d,.]*(?:\s?-\s?\$?\d[\d,.]*)?\s+(?:expected|estimated|cap|budget|worst\s+case|max(?:imum)?)\b/i;
export const AUTO_DECLINE_RE = /^\s*(?:skip|defer|no\b|not\b|don'?t|do\s+not|leave|hold|keep\b|wait|stop|later|none|park|cancel|decline|postpone|off\b|close\b)/i;
export function autoBilled(question: string, pick: { label: string, description?: unknown }) {
  const whole = `${question} ${pick.label} ${pick.description || ''}`;
  const data = !MONEY_WORD_RE.test(whole) && !/\d/.test(whole) && addsNoAct(question, false) && addsNoAct(pick.label.replace(MARK_TAIL_RE, ''), false) && addsNoAct(String(pick.description || ''), true);
  const bills = (text: string): boolean => (!data && AUTO_BILL_RE.test(text)) || PAYS_RE.test(text);
  if (AUTO_DECLINE_RE.test(pick.label)) return bills(pick.label) || AUTO_AMOUNT_RE.test(pick.label);
  const own = `${pick.label} ${pick.description || ''}`;
  return bills(own) || AUTO_AMOUNT_RE.test(own) || bills(question) || AUTO_FORWARD_AMOUNT_RE.test(question);
}
// The text a pick is judged on, its ticket keys (PROJ-12, case-sensitive) read as the word 'ticket'.
// 'uploads' read as the files stays the files only when the PICK opens with a local verb ('Resize them', 'Fix them') and
// the ask names nothing that sends them; any other ask holding 'uploads' waits - 'The older uploads failed. Resend
// them?' too (fourth review N6, fifth review R5-2; sixth review R6-1: a stem found anywhere - 'reviewers', 'Checked' -
// let 'Transfer them' through).
export const AUTO_UPLOADS_LOCAL_RE = /^\s*(?:resize|compress|convert|crop|rotate|optimi[sz]e|rename|clean|tidy|fix|dedupe|re-?encode|thumbnail|delete|remove|archive|sort|count|list|check|inspect|review|scan|tag)\b/i;
// A pick that goes on past its local verb - a second clause, or a place - may send them: 'Fix them, then transfer them',
// 'Archive them to the client's vault' (seventh review).
export const AUTO_UPLOADS_MORE_RE = /[,;&+]|\b(?:then|and|also|to|into|onto|on|with|for|via)\b/i;
export const AUTO_UPLOADS_ACT_RE = /\b(?:retr|resum|resend|re-?run|run|launch|kick|start|restart|continu|re-?queue|queue|redo|finish|trigger|send|sent|push|sync|move|copy|go\s+out|again|re-?upload(?!s)|upload(?!s)|try)/i;
// THE PICK, READ ON ITS OWN (session audit 2026-11-27, B14, S01: 'Add it to the plan' under a question about a tab cap
// publish waited for the away user). `outwardAsk` reads the picked label and its description. The question counts too only
// when the label names no act of its own: every word of it, the mark aside, is a confirm word ('Yes', 'Go ahead', 'Do it now' - 'now'
// is the one word added to the spec's list, for 'Yes, do it now' to 'not pushed yet. Do it now?'),
// or it is one verb on a bare pronoun ('Rotate it'), since the act is then the question's. The uploads checks keep reading the question as before. Spec row B14.
export const CONFIRM_WORDS = new Set(['yes', 'go', 'ahead', 'do', 'it', 'proceed', 'continue', 'sure', 'ok', 'okay', 'apply', 'approve', 'confirm', 'accept', 'run', 'now']);
export const WORD_RE = /[a-z']+/g;
export const WAIT_WHY_MAX = 160;
export const WAIT_LEAD_RE = /^\s*waits for you:\s*/i;
// A 'waits for you:' ask the run answers is a spec, design or plan approval only (2026-12-19, D1.2): its one Recommended label opens
// 'Approve' or 'Build as planned', and the question or the label names a spec, a design or a plan. 'Approve - delete X' names none.
export const APPROVE_LABEL_RE = /^(?:Approve|Build as planned)\b/;
export const APPROVE_OBJECT_RE = /\b(?:spec(?:s|ification)?|design|plan)\b/i;
export const APPROVE_WORD_RE = /\bapprov(?:e|es|ed|al)\b/i;
// A plan approval is answered before the decide branch and the commit-consent read (D1.2): the pick passes both tests above.
export const isPlanApproval = (question: string, label: string): boolean => APPROVE_LABEL_RE.test(label) && APPROVE_OBJECT_RE.test(`${question} ${label}`);
// The commit words a question holds AFTER its own approve ask ('Approve the plan? It commits each task.') describe the plan, not the act asked, so the
// consent read takes the question up to its first '?' - but only when the clause that ends there (its last sentence, cut at ',', ';', ':' and ' - ')
// itself holds a plan word or an approve word, and the tail after the '?' passes a strict allow-list that fails closed (fix round 4):
// - the tail holds only letters, digits, spaces, commas, apostrophes and sentence ends; any other character (a dash, a slash, a bracket, a colon,
//   a quote) keeps the whole question;
// - each tail clause (split at sentence ends, ',', ' and ', ' so ', ' then ', ' but ') that holds a commit, push, merge or land stem opens with It,
//   Its, Each, Every, The, This or These, holds no I, we, me, us, my, our, you or your, and holds the act word only as 'commits' / 'pushes' /
//   'merges' / 'lands', a passive ('is committed', 'gets pushed', 'was then merged'; no 'be': 'will be committed' keeps the question) or after a determiner and a plural noun ('Its tasks commit').
// So 'Commit it now.', 'It is ready to commit now.', 'The agent should commit it.' and 'It is ready -- commit it now.' keep the whole question, and
// 'Ready? Commit the plan.' cuts nothing. A '?' inside a path or URL ('plan.md?id=1') ends no clause. Every regex here is linear in the tail.
export const QUESTION_MARK_END_RE = /\?(?=\s|$)/;
export const TAIL_OTHER_CHAR_RE = /[^A-Za-z0-9 \t\r\n,'.!?]/;
export const TAIL_CLAUSE_SPLIT_RE = /,|\s(?:and|so|then|but)\s/i;
export const TAIL_ACT_WORD_RE = /\b(?:commit|push|merg|land)\w*/i;
export const TAIL_SUBJECT_OPEN_RE = /^\s*(?:it|its|each|every|the|this|these)\b/i;
export const TAIL_PERSON_RE = /\b(?:I|we|me|us|my|our|you|your)\b/i;
const TAIL_ACT_FORM_RE = /\b(?:commits|pushes|merges|lands)\b|\b(?:is|are|was|were|been|get|gets|got)\s+(?:\w+\s+)?(?:committed|pushed|merged|landed)\b|\b(?:its|the|these|this|each|every)\s+\w+s\s+(?:commit|push|merge|land)\b/gi;
const describes = (clause: string): boolean => !TAIL_ACT_WORD_RE.test(clause)
    || (TAIL_SUBJECT_OPEN_RE.test(clause) && !TAIL_PERSON_RE.test(clause) && !TAIL_ACT_WORD_RE.test(clause.replace(TAIL_ACT_FORM_RE, ' ')));
export function approvalClause(question: string): string
{
    const mark = QUESTION_MARK_END_RE.exec(question);
    if (!mark) return question;
    const end = mark.index + 1;
    const upToMark = question.slice(0, end);
    const lastSentence = upToMark.split(SENTENCE_SPLIT_RE).pop() ?? '';
    const lastClause = lastSentence.split(AUTO_CLAUSE_SPLIT_RE).pop() ?? '';
    if (!APPROVE_OBJECT_RE.test(lastClause) && !APPROVE_WORD_RE.test(lastClause)) return question;
    const tail = question.slice(end);
    if (TAIL_OTHER_CHAR_RE.test(tail)) return question;
    const tailClauses = tail.split(SENTENCE_SPLIT_RE).flatMap((sentence) => sentence.split(TAIL_CLAUSE_SPLIT_RE));
    return tailClauses.every(describes) ? upToMark : question;
}
// A decide ask has the run take the act itself, so a question or option that names a deletion or an overwrite parks instead (the decide gate).
// The verbs are the loss reader's deleting ones; the gate reads them with no noun.
export const DECIDE_HOLD_RE = /\b(?:delet(?:e|es|ing)|remov(?:e|es|ing)|eras(?:e|es|ing)|wip(?:e|es|ing)|discard(?:s|ing)?|overwrit(?:e|es|ing)|replace the user's|drop (?:the )?(?:table|database|data)|reset --hard|rm -rf?|force)\b/i;
export function bareConfirm(label: unknown)
{
    const words = String(label || '').replace(MARK_TAIL_RE, '').toLowerCase().match(WORD_RE) || [];
    return words.length > 0 && words.every((word) => CONFIRM_WORDS.has(word));
}
// One verb on a bare pronoun ('Rotate it now', 'File it', 'Finish them') names no object of its own either: the question says what it
// acts on, so it is read as before. 'Add it to the plan' names one ('the plan') and is not.
export const PRONOUN_ACT_RE = /^\s*[a-z][a-z-]*\s+(?:it|them|both|all)(?:\s+now)?\s*$/i;
export function actsOnQuestion(label: unknown)
{
    return bareConfirm(label) || PRONOUN_ACT_RE.test(String(label || '').replace(MARK_TAIL_RE, ''));
}
// A label that opens with yes or allow, or repeats the question's verb, acts on its question whatever follows (branch
// re-review, rule H). The verbs that change a thing count as one: 'Make public' answers 'Set the repo to public?'.
const CHANGE_VERBS = 'make|set|change|switch|turn|flip|open';
const ACT_VERB_RE = new RegExp(`^(?:push|publish|deploy|release|merge|send|post|migrate|restart|run|apply|execute|read|print|get|fetch|seed|upload|email|tag|${CHANGE_VERBS})$`);
export function actsOnAsked(label: unknown, question: string)
{
    const first = /^\s*([a-z]+)/i.exec(String(label || ''))?.[1]?.toLowerCase() ?? '';
    // 'it' in 'Make it public' is whatever the question names
    if (first === 'yes' || first === 'allow' || /^\s*make\s+it\s+public\b/i.test(String(label))) return true;
    if (!ACT_VERB_RE.test(first)) return false;
    return new RegExp(`\\b(?:${new RegExp(`^(?:${CHANGE_VERBS})$`).test(first) ? CHANGE_VERBS : first})\\b`, 'i').test(question);
}
// Rules G and J10. PUBLIC: a repository, gist, bucket or package and a verb that changes it, the thing itself the object.
// PRODUCTION: a migration, script, query, job, command, seed, backfill or server, only where the run is asked to run it.
// CREDENTIAL: a token or key the run is asked (with 'I', 'we' or 'OK to') to read or print; the keychain where the run
// reads, dumps, exports, opens or unlocks it.
const PUBLIC_VERB = String.raw`(?:mak(?:e|es|ing)|set(?:s|ting)?|chang(?:e|es|ing)|switch(?:es|ing)?|turn(?:s|ing)?|flip(?:s|ping)?|open(?:s|ing)?)`;
// 'the Repository class' and 'package-private' name code
const PUBLIC_THING = String.raw`(?:repo(?:sitor(?:y|ies))?|gists?|buckets?|packages?)\b(?!-|\s+(?:class(?:es)?|interfaces?|types?|methods?|patterns?)\b)`;
const PUBLIC_WORD = String.raw`public\b(?!\s+(?!(?:now|or|too|yet|today|again|on|for|so|and|instead)\b)\w)`;
export const OUTWARD_PUBLIC = [
    String.raw`\b${PUBLIC_VERB}\b[^.;?\n]{0,60}?\b${PUBLIC_THING}[^.;?\n]{0,60}?\b${PUBLIC_WORD}`,
    String.raw`\b${PUBLIC_THING}[\s\S]{0,80}?\bmak(?:e|es|ing)\s+it\s+public\b`,
];
const MAY_WE = String.raw`(?:\b(?:may|can|shall|should|do)\s+(?:i|we)\s+(?:\w+\s+){0,2}?|\bok(?:ay)?\s+to\s+)`;
// ... or the sentence opens with the verb
const ASKS_RUN = String.raw`(?:${MAY_WE}|\bwant\s+me\s+to\s+|(?:^|[.?!;:,\n][^\S\n]*)(?:(?:and|then|now|also|ok|okay|yes|please),?[^\S\n]+){0,2})`;
const RUNS = String.raw`(?:run|apply|execute|migrate|restart)`;
const RUN_THING = String.raw`(?:migrations?|scripts?|quer(?:y|ies)(?!\s+limit)|jobs?|commands?|seeds?|backfills?|servers?)\b`;
const ON_PROD = String.raw`(?:on|against|in|to)\s+(?:the\s+)?(?:live\s+)?prod(?:uction)?\b(?![- ](?:mode|build|config|like|ready|settings?|data|bundle|code|logs?)\b)`;
export const OUTWARD_PRODUCTION = [
    String.raw`${ASKS_RUN}\b${RUNS}\s+(?:(?:the|a|an|this|that|these|those|our|my|your|all)\s+)?(?:[\w.-]+\s+){0,2}?${RUN_THING}[^.;?\n]{0,40}?\b${ON_PROD}`,
    String.raw`${ASKS_RUN}\b${RUNS}\s+(?:the\s+)?prod(?:uction)?\s+${RUN_THING}`,
    String.raw`${ASKS_RUN}\b(?:migrate|seed|backfill|restart)\s+(?:the\s+)?prod(?:uction)?\b(?!\s+(?!(?:now|today|again)\b)\w)`,
];
// the token itself: not its expiry, count or place in the code
const SECRET_THING = String.raw`(?:token|(?:api|access|auth|secret)[ -]?keys?)\b(?!\s+(?:from|rotation|header|docs?|section|field|name|input|column|type|page|screen|expir\w*|count|length|lifetime|usage|limit)\b)`
  + String.raw`(?!\s+in\s+(?!(?:the\s+)?(?:keychain|terminal|console|logs?|chat|output|env(?:ironment)?)\b))(?![^.?!\n]*\bor\b)`;
const TAKES = String.raw`(?:read|print|cat|dump|export|open|unlock|get|fetch|look\s+up|use(?=[^.;?\n]{0,40}?\b(?:key|token|password|secret)s?\s+(?:in|from)\s+(?:the\s+)?keychain))`;
export const OUTWARD_CREDENTIAL = [
    String.raw`${ASKS_RUN}\b${TAKES}\b[^.;?\n]{0,60}?\bkeychains?\b`,
    String.raw`${MAY_WE}(?:read|print|echo|show|cat|dump)\s+(?:out\s+)?(?:(?:the|your|our|my|this|that|a)\s+)?(?:[\w-]+\s+){0,2}?${SECRET_THING}`,
];
// A send that is a name or a statement, not an act (rule J11): cut from a question read only for its label's verb.
export const SEND_NAMES_RE = /\bpush notifications?\b|\bdeploy (?:folder|director(?:y|ies))\b|\b(?:the|this|our) [\w-]+ posts to\b/gi;
// A deferral cuts from its word onward ('push after CI passes' -> 'push'), so an act BEFORE it stays the pick's own ('Skip the tests
// and publish after CI passes' publishes). When the hold word stands alone in its clause ('Hold', 'Hold the push', 'Hold both for
// now'), a later clause with a deferral is the held act and is cut whole ('Hold, push after CI passes', 'Hold - publish when rooms
// are empty'). A clause opening with 'then' is the next act and is kept.
export const HOLD_ALONE_RE = /^(?:(?:it|them|both|all)\s*)?(?:(?:for\s+)?now|here)?$/i;
// The cut ends at the next 'and <act>' or 'then <act>' after the deferral, and that tail stays the pick's own act: 'Hold the push until
// green and deploy now' holds the push and deploys (session audit 2026-11-27, L1-03).
// The tail is a bare imperative act ('and deploy now'), never a noun phrase inside the deferral: no article ('and the deploy until
// Monday', 'and the merge are done') and no noun after the act word ('the push and deploy jobs finish') - deferred-findings wave r1.
export const AUTO_DEFER_ACT_NOUNS = String.raw`(?:jobs?|steps?|stages?|checks?|pipelines?|workflows?|runs?|tasks?|phases?|windows?)`;
export const AUTO_DEFERRAL_END_RE = new RegExp(String.raw`\b(?:and|then)\s+(?:then\s+)?(${AUTO_DEFER_ACT}\b(?!\s+${AUTO_DEFER_ACT_NOUNS}\b)[\s\S]*)`, 'i');
export const cutAtDeferral = (text: string): string =>
{
    const at = text.search(AUTO_DEFERRAL_RE);
    if (at < 0) return text;
    const tail = AUTO_DEFERRAL_END_RE.exec(text.slice(at));
    return tail ? `${text.slice(0, at)} ${cutAtDeferral(tail[1] ?? '')}` : text.slice(0, at);
};
// A pick's DESCRIPTION may say the outward act is held (session audit 2026-11-27 B14, replayed over session 5e550002: 5 asks whose
// pick said 'the publish stays your word' waited for an away user). Only two held shapes are cut, and only inside one clause: an
// outward act word DIRECTLY followed by 'waits for you' (or 'for your word', 'OK', 'go'; a wait on CI or a build is no hold), 'stays held', 'is' or 'stays your word', or 'asks you later' / 'asks you first'
// ('the push gate asks you later'), and 'for you to <act>'. Nothing else is read as held: a deferral ('once CI is green I push'),
// a 'then needs', a 'tell me when ...' and 'asks you for the token' leave the act the pick's own (wave T16 round 2).
export const AUTO_ACT_WORD = String.raw`\b${AUTO_DEFER_ACT}\b`;
export const AUTO_ACT_SERIES = String.raw`${AUTO_ACT_WORD}(?:\s+(?:and|or)\s+(?:the\s+)?${AUTO_ACT_WORD})*`;
export const AUTO_HELD_TAIL = String.raw`(?:\s+(?:gate|step|half|part))?\s+(?:still\s+)?(?:waits?\s+for\s+(?:you|your\s+(?:word|OK|go))\b|stays?\s+held\b|(?:is|stays?)\s+your\s+word\b|asks?\s+you\s+(?:later|first)\b|each\s+still\s+asks?\s+first\b)`;
// A GRADE UNDER ITS PASS LEVEL waits (B10, T12): the `plan-approval` rule says a plan, spec or design under the pass score waits for
// the user, and an ask to accept it at 60 is that wait. Both numbers are read from the question: 'N/100' and 'level M' or 'pass M'.
// Only a question naming such a draft counts ('inline-plan scored 60/100'): another output's grade ('report scored 70/100 (level 80)')
// is answered as before. The exemption for 'designer-plan' (ruling of the controller, 2026-11-27) is withdrawn: the user's floor
// covers designer grades (A2), so a designer-plan under its level waits, its continue ask included.
// C7 (N06, 2026-11-27) adds two forms of the same grade: 'scored N (level M)', and 'scored N of M' - M of 100 is the maximum and
// the pass level comes from the question as above; an M under 100 is the pass level itself, read only where M is 50 or more and
// the same sentence names a draft ('cap' and 'capped' count only there). 'step 2 of 5' and 'scored 3 of 4 checks' stay no grade.
export const DRAFT_WORD_RE = /(?<!\w)(?:inline-plan|plan|spec|design|draft)\b/i;
export const GRADE_RE = /\b(\d{1,3})\s*\/\s*100\b/g;
// what a grade follows in its clause: a grade word ('scored', 'graded', 'rated', 'score of') or the draft word itself
export const GRADE_LEAD_RE = new RegExp(String.raw`(?:\b(?:scor(?:e|es|ed)|grade[sd]?|rated?)(?:\s+(?:of|at|is|was))?|(?<!\w)(?:inline-plan|plan|spec|design|draft))\s*:?\s*$`, 'i');
export const GRADE_WORD = '(?:scor(?:e|es|ed)|grade[sd]?)';
// a count of other things ('45 of 50 tests') is no grade: one closed set of count nouns, checked right after M
// one word may stand before the noun ('45 of 50 unit tests'); a connector there is no filler ('45 of 50 and tests pass' is a grade)
export const COUNT_NOUNS = 'tests|tasks|checks|retries|steps|files|items|workers|rounds|findings|cases|assertions';
export const COUNT_FILLER = String.raw`(?:(?!(?:and|or|but|then|with|while|so)\b)[\w-]+\s+)?`;
export const GRADE_LEAD = '(?::\\s*|\\s+)(?:(?:is|was|at|of)\\s+)?';
export const GRADE_LEVEL_RE = new RegExp(`\\b${GRADE_WORD}${GRADE_LEAD}(\\d{1,3})\\s*\\(\\s*(?:pass(?:ing)?|level)\\b`, 'gi');
export const GRADE_OF_RE = new RegExp(`\\b(${GRADE_WORD}|cap(?:ped)?)${GRADE_LEAD}(\\d{1,3})\\s+(?:out\\s+)?of\\s+(\\d{1,3})\\b(?!\\s+${COUNT_FILLER}(?:${COUNT_NOUNS})\\b)`, 'gi');
export const PASS_LEVEL_RE = /\b(?:pass(?:ing)?|level)(?:\s+(?:level|score|mark))?\s*[:=]?\s*(?:(?:is|was|of|at)\s+)?(\d{1,3})\b/gi;
// A grade is paired with the pass in its own clause: a clause ends at a ';', at a comma outside parentheses and at 'and' before the
// next draft ('spec 95/100 (pass 90), plan 60/100 (pass 50)').
export const CLAUSE_SPLIT_RE = /\s*;\s*|,(?![^()\n]{0,200}\))\s*|\s+and\s+(?=(?:the\s+)?(?:inline-plan|plan|spec|design|draft)\b)/i;
export const PASS_MAX = 100;
export const SCORING_LEVEL_FALLBACK = 90;
export const passLevelsIn = (text: unknown) => [...String(text).matchAll(PASS_LEVEL_RE)].map((hit) => Number(hit[1])).filter((level) => level >= OF_PASS_MIN && level <= PASS_MAX);
// The pass a grade meets when no sentence names one: the scoring level the prelude reads, else 90.
export function defaultPassLevel()
{
    try { return (require('./hook-prelude.mts') as typeof import('./hook-prelude.mts')).scoringLevel(); } catch { return SCORING_LEVEL_FALLBACK; }
}
export const SENTENCE_SPLIT_RE = /(?<=[.!?])\s+|\n+/;
export const OF_PASS_MIN = 50;
export function gradeUnderPass(question: unknown)
{
    const text = String(question || '');
    if (!DRAFT_WORD_RE.test(text)) return false;
    // each entry is one grade out of 100 and the passes its own clause (else its sentence) names; none -> the question's, then the default
    const entries = [];
    for (const sentence of text.split(SENTENCE_SPLIT_RE))
    {
        const sentencePasses = passLevelsIn(sentence);
        for (const clause of sentence.split(CLAUSE_SPLIT_RE))
        {
            const clausePasses = passLevelsIn(clause);
            const passes = clausePasses.length ? clausePasses : sentencePasses;
            for (const hit of clause.matchAll(GRADE_RE)) entries.push({ grade: Number(hit[1]), passes, bare: !GRADE_LEAD_RE.test(clause.slice(0, hit.index)) });
            for (const hit of clause.matchAll(GRADE_LEVEL_RE)) entries.push({ grade: Number(hit[1]), passes });
            for (const [, word, got, of] of clause.matchAll(GRADE_OF_RE))
            {
                const grade = Number(got);
                const max = Number(of);
                if (/^cap/i.test(word ?? '') && max >= 100) continue;
                // a pass the clause names is the pass level and M only the maximum - but only a pass of 50 or more and at most M: a round
                // ('pass 2') or a tree level ('level 3') is no pass
                const named = passes.filter((level) => level <= max);
                if (named.length) { if (max === 100) entries.push({ grade, passes: named }); else if (named.some((level) => grade < level)) return true; }
                else if (max < 100 && max >= OF_PASS_MIN && grade < max && DRAFT_WORD_RE.test(sentence)) return true;
                else if (max === 100) entries.push({ grade, passes: [] });
            }
        }
    }
    const questionPasses = passLevelsIn(text);
    const fallback = questionPasses.length ? questionPasses : [defaultPassLevel()];
    // against the default level alone, an N/100 counts only after a grade word or the draft word ('covers 25/100 services' is a count)
    return entries.some(({ grade, passes, bare }) => !(bare && !passes.length && !questionPasses.length)
        && (passes.length ? passes : fallback).some((level) => grade < level));
}
// The three stop fields a solve-task stop names: Result / Progress / Leftovers - at a line start, bold or bulleted, or
// opening a sentence inside a one-line question (audit 2026-10-10 C01, 5e550063: 5 of 5 compliant asks wrote them inline).
// The three solve-task close fields, in order (a declaration, so the Stop branch of `main` above can call it).
export function missingFields(t: string): string[] {
  const field = (name: string) => new RegExp(`(?:^|\\n|[.;!?)]\\s+|\\s[-|]\\s+)[^\\S\\n]*(?:[-*+]\\s*)?\\**${name}\\**\\s*:`, 'i');
  return ['Result', 'Progress', 'Leftovers'].filter((name) => !field(name).test(t));
}
export function fieldsStamped(t: string) {
  return missingFields(t).length === 0;
}
// The RECEIPTS one solve-task stop owes on top of the three fields, each the proof a step's read or purge ran (audit
// 2026-10-10, T4 cross-track: a close with no purge receipt in 5e550038, 5e550116 and 5e550033, a step-3 approval
// with no `mechanics: read` in 5e550047, a first stop with no `Size:` in 5e550043, a cross close report with no
// `ceilings:` in 5e550048). Which stop owes which is read from the transcript, never from the model's own wording:
// the FIRST stop has no answered ask since the newest flow marker; the APPROVAL offers an 'Approve' option; the CLOSE
// has no answered ask and no typed prompt since the plan's `Completed:` stamp, or prints the cross close report.
export function flowReceiptsOwed(flow: FlowFacts, text: string, questions: Array<AskQ | null> | null | undefined): string[] {
  const owed: string[] = [];
  const has = (re: RegExp) => re.test(text);
  // the cycle's opening fresh-session hand-off (its resume option first) is no stop of the flow
  const handOff = (questions || []).some((q) => q && Array.isArray(q.options) && q.options[0]
    && /\b(?:fresh session|new session|fresh chat)\b/i.test(String(q.options[0].label || '')));
  // a cycle's first stop: no ask answered since its marker, or - a new scope typed after a finished cycle - since that prompt
  const firstStop = (flow.flowAt >= 0 && flow.askAt < flow.flowAt) || (flow.completed !== null && flow.typedAfterAt > flow.completed && flow.askAt < flow.typedAfterAt);
  if (!flow.cross && !handOff && firstStop && !has(/\bSize\**\s*:\s*\**\s*(?:trivial|small|standard|cross)\b/i)) {
    owed.push('`Size: <trivial|small|standard|cross> - <the signal>` (the first stop)');
  }
  const approval = (questions || []).some((q) => q && Array.isArray(q.options) && q.options.some((o) => o && /^\s*Approve\b/i.test(String(o.label || ''))));
  if (!flow.cross && approval && !has(/\bmechanics\**\s*:\s*\**\s*read\b/i)) {
    owed.push('`mechanics: read` (the step-3 approval: `references/step-mechanics.md` read before the ask)');
  }
  // the gate's audit record: an approval after this cycle's task-verify-plan run quotes its `Passes:` line (audit
  // 2026-10-20, 5e550016#3 - the approval went out with the five verdicts nowhere in it)
  if (!flow.cross && approval && flow.verifyPlanAt > flow.flowAt && !has(/\bPasses\**\s*:/)) {
    owed.push('`Passes: risk <v> | scope <v> | existence <v> | edges <v> | soundness <v>` (the approval after `task-verify-plan`, its line as written)');
  }
  const solveClose = flow.completed !== null && flow.completed > flow.askAt && !flow.typedAfter;
  // `[^\S\n]` after a line's start: `\s` there reads a run of blank lines once per line
  const crossClose = /(?:^|\n)[^\S\n]*\**final gate\**\s*:/i.test(text) && /(?:^|\n)[^\S\n]*\**lanes\**\s*:/i.test(text);
  // `notes purged:` since the handoff bus (2026-10-24); an older skill copy's `memories purged:` still closes
  if ((solveClose || crossClose) && !has(/\b(?:notes|memories) purged\**\s*:/i)) owed.push('`notes purged: <names|none>` (the close)');
  if (crossClose && !has(/(?:^|\n)[^\S\n]*\**ceilings\**\s*:/i)) owed.push('`ceilings: <rows filed under known ceilings, or none>` (the cross close report)');
  return owed;
}
// A SMALL solve-task run's close (its one stop, `Size: small`) whose `Result:` line carries no `review:` field - the
// receipt that `task-verify-code` ran inline before it (task-solve SKILL.md: 'a small close's `Result:` carries
// `review: <reviewer> - <its verdict>`'). Audit 2026-10-11, session 5e550007: a small run closed and handed off a product
// change with no verifier load and no review anywhere in its text. Any `Result:` line of the stop's text that names a
// review passes.
// A close that states NO size is judged on the cycle's (audit 2026-10-20 C37, 5e550010 / 5e550125: a small close with no
// `Size:` line escaped the check): the size stated earlier in the cycle, else spec-check's `size floor:` - where a
// trivial or small floor stands for the run, since a trivial run has no stop at all. Only after a source edit this
// cycle (a close follows the build) and never where the standard row's steps ran or a plan file was read or written,
// so a standard close that forgot its line draws nothing; with no stated size and no floor nothing is owed.
// Returns null, or { size, from: 'text' | 'stated' | 'size check' | 'floor' }.
export function smallCloseOwesReview(flow: FlowFacts, text: string): CycleSize | null {
  if (!flow.flow || flow.cross) return null;
  const lines = [...String(text).matchAll(/(?:^|\n|[.;!?)]\s+|\s[-|]\s+)[^\S\n]*(?:[-*+]\s*)?\**Result\**\s*:([^\n]*)/gi)].map((m) => (m[1] ?? '').split(/\**(?:Progress|Leftovers)\**\s*:/i)[0] ?? '');
  if (!lines.length || lines.some((l) => /\breview\**\s*:/i.test(l))) return null;
  if (/\bSize\**\s*:\s*\**\s*small\b/i.test(text)) return { size: 'small', from: 'text' };
  if (/\bSize\**\s*:\s*\**\s*(?:trivial|standard|cross)\b/i.test(text)) return null;
  const from = cycleFrom(flow);
  if (!(flow.editAt > from) || flow.standardAt > from || flow.planAt > from) return null;
  const c = cycleSize(flow);
  if (!c) return null;
  return (c.from === 'floor' ? c.size !== 'standard' : c.size === 'small') ? c : null;
}
// One raw transcript line as its row, or null (the solve-flow mark's two typed-row reads, M1).
export function lineRow(line: string): Row | null {
  try { const o = JSON.parse(line); return o && o.message ? o : null; } catch { return null; }
}
// A fresh-session HAND-OFF option (spec 2026-10-28 section 4): its label opens on the move - Resume, Start, Continue or
// Build - and moves the work 'in a fresh session' (or a new one, or a chat) further on, with no 'no', 'not', 'never' or
// 'without' word before it. A label that only mentions a session ('Build the new session expiry check', 'Continue fixing
// the fresh session bug') is the user's own work (the final review, 2026-10-29), and a setting ('Offer a fresh session',
// the init walk) or an audit's own hand-off ('Hand off to a fresh session', capture-usage-report) is none. A declaration,
// so the ask branch above can call it (a const of `main` read there is in its dead zone, and that branch's try fails open).
export function isFreshHandoff(o: AskOption | null): boolean {
  const label = o && typeof o === 'object' ? String(o.label || '') : '';
  const m = /\bin (?:a )?(?:fresh|new) (?:session|chat)\b/i.exec(label);
  return !!m && /^\s*(?:resume|start|continue|build)\b/i.test(label) && !/(?:^|\s)(?:no|not|never|without)\s/i.test(label.slice(0, m.index));
}
// A source file for the cycle's build: no prose, no stack state, nothing under the temp tree. Judged without the project
// root, which a replayed transcript does not share.
export function cycleSourceFile(file: unknown) {
  const f = String(file).replace(/\\/g, '/');
  if (PROSE_FILE_RE.test(f) || /(?:^|\/)(?:\.claude|\.alfred|docs|plans)\//.test(f)) return false;
  const tmp = os.tmpdir().replace(/\\/g, '/');
  return !(f.startsWith(`${tmp}/`) || /^(?:\/private)?\/tmp\//.test(f));
}
// Where this cycle began: the newest flow marker, or the typed prompt that opened new scope after a finished cycle.
export function cycleFrom(flow: FlowFacts): number {
  return Math.max(flow.flowAt, flow.completed !== null && flow.typedAfter ? flow.typedAfterAt : -1);
}
// The cycle's size: the newest one the model stated, raised by a later re-check; else spec-check's floor; else unknown.
export function cycleSize(flow: FlowFacts): CycleSize | null {
  const from = cycleFrom(flow);
  const said = flow.sizeSaid && flow.sizeSaid.at > from ? flow.sizeSaid : null;
  if (flow.sizeRaisedAt > from && (!said || flow.sizeRaisedAt > said.at)) return { size: 'standard', from: 'size check' };
  if (said) return { size: said.size, from: 'stated' };
  if (flow.sizeFloor && flow.sizeFloor.at > from) return { size: flow.sizeFloor.size, from: 'floor' };
  return null;
}
// A BUG cycle's stop past design owes `Repro:` (task-solve references/full-spec.md: 'a bug's `Result:` adds `Repro:
// <the reported error matched | differs: <what it showed> | not reproduced>`'). Bug: spec-check's newest `bug:` line
// says yes, or a plan with a `## Repro` section was read or written. Past design: a standard step ran, a plan was read
// or written, or source was edited. The opening fresh hand-off is no stop. Returns the signal's name, or null.
export function reproOwed(flow: FlowFacts, text: unknown, questions: Array<AskQ | null> | null | undefined): string | null {
  if (!flow.flow || flow.cross) return null;
  const from = cycleFrom(flow);
  const spec = !!(flow.bugSaid && flow.bugSaid.at > from && flow.bugSaid.yes);
  const plan = flow.reproPlanAt > from;
  if (!spec && !plan) return null;
  if (!(flow.standardAt > from || flow.planAt > from || flow.editAt > from)) return null;
  const handOff = (questions || []).some((q) => q && Array.isArray(q.options) && q.options[0]
    && /\b(?:fresh session|new session|fresh chat)\b/i.test(String(q.options[0].label || '')));
  if (handOff || /\bRepro\**\s*:/i.test(String(text))) return null;
  return spec ? 'spec-check printed `bug: yes`' : 'its plan carries a `## Repro` section';
}
// A user row is a TYPED turn only when it carries text and no tool_result - a tool result arrives
// as a user message, and counting those made every turn look like a multi-prompt turn.
export function isTypedTurn(o: Row): boolean {
  const c = o.message?.content;
  if (typeof c === 'string') return !o.isMeta && c.trim().length > 0;
  if (!Array.isArray(c)) return false;
  if (c.some((b) => b && b.type === 'tool_result')) return false;
  return !o.isMeta && c.some((b) => b && b.type === 'text' && String(b.text || '').trim());
}
// The text of a message typed while the model worked, or null: a `queued_command` attachment of `human` origin
// (guard-ungated-commit-steps-2.mts reads the same row).
export function queuedPrompt(o: Row | null | undefined): string | null {
  if (!o || o.type !== 'attachment' || o.isMeta || o.isSidechain || o.isCompactSummary) return null;
  const att = o.attachment;
  if (att?.type !== 'queued_command' || att.origin?.kind !== 'human') return null;
  const text = rowText({ message: { content: att.prompt } });
  return text.trim() ? text : null;
}
// The words the user typed in one row, or null - never the harness's own text. A typed user row, or a queued message, which
// is no typed TURN: the turn boundary stays isTypedTurn.
export function typedText(o: Row | null | undefined, harnessPrompt: (text: unknown) => boolean): string | null {
  if (!o || o.isCompactSummary || o.isSidechain) return null;
  const queued = queuedPrompt(o);
  if (queued === null && !(o.type === 'user' && o.message && isTypedTurn(o))) return null;
  const text = queued ?? rowText(o);
  return text.trim() && !harnessPrompt(text) ? text : null;
}
