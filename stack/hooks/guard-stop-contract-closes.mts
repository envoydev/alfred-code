// guard-stop-contract-closes.mts - the close patterns: the scoring backstop, a close in another language, the SubagentStop wait claim, the seal and the rationalization phrases.
// A part of guard-stop-contract-command.mts: each name was a const or function of its main that used no local of main, moved here whole. It loads once beside it.
import fs, { type Dirent } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import type { Row, Subject } from './guard-stop-contract-types.mts';
// --- the scoring backstop (mode-output-scoring, spec 5.9) ----------------------------------------------
// What the cycle owes a grade for, read in ONE walk back to the row that opened it: the newest row the user typed (no
// harness prompt, compaction summary or sibling hook's `Stop hook feedback:` row). The evidence triggers: T1 a draft the
// loop wrote in this session's scoring folder (on, or the cycle stacked); T2 a plan file under the docs root's
// work/plans/ (on, designer-plan listed); T3 a findings-file verdict or a diagnoser seat that settled (on, root-cause
// listed) - neither where a draft was written, T2 not where a plan reader ran or the loop released that target; T4 the
// cycle stacked /mode-output-scoring. A `Scored:` line after the newest trigger clears it only when a rounds.log the
// script wrote holds a release or a final since the cycle opened (R34). Returns the owed trigger's words or null, the
// cycle's key, and whether the receipt was there but unbacked.
export const SCORED_RE = /(?:^|\n)[^\S\n]*\**Scored\**:\s*\d+\/100/;
export const DIAGNOSER_RE = /(?:^|:)issue-diagnoser-(?:ci|runtime)$/;
// a plan file under work/plans/: the folder's own Markdown, `<feature>/<feature>.md`
export const PLAN_FILE_RE = /^([^/]+)\/\1\.md$/i;
// A typed stack naming habits-adjust-agents-md grades nothing (mode-output-scoring SKILL.md), so it owes no T4 (sc-8): the
// slash form, a `<command-name>` row, or the bare name after a usage word - the shape of hook-prelude.mts STACK_RE.
export const ADJUST_STACK_RE = /(?:^|[\s(>])(?:\/(?:alfred-code:)?|(?:using|with|via|run|stack|through)\s+(?:the\s+)?)habits-adjust-agents-md(?=[\s.,;:)!?<]|$)/i;
// a placeholder in bold or backticks (`Cause: **<pending>**`) is no verdict either (final review 2)
export const VERDICT_RE = /^\s*Cause:\s*[*_`]*(?!<pending>)[^\s*_`]/m;
// The verdict lines an edit adds: a Cause line already in old_string is the stamp being kept, not a new verdict.
export const addsVerdict = (next: unknown, prev: unknown) => {
  const kept = new Set(String(prev || '').split('\n').map((l) => l.trim()));
  return String(next || '').split('\n').some((l) => VERDICT_RE.test(l) && !kept.has(l.trim()));
};
export const SCORING_TRIGGERS = {
  T1: 'a scoring draft was written',
  T2: 'a plan file was written under work/plans/',
  T3: 'a root-cause verdict was written or a diagnoser seat reported',
  T4: 'the request stacked /mode-output-scoring',
};
// Did the user PICK the fresh-session option in this turn? The done-close branch passes the close that answer asks for
// - the paste-ready resume block over 'Nothing is committed or pushed' (audit 2026-10-10 C15, 5e550070: blocked, the
// resume block forced out again at 132.4k). An ask that only OFFERED the option, answered another way, is no such pick.
export const FRESH_PICK_RE = /"="[^"\n]*\b(?:fresh session|new session|fresh chat)\b/i;
// THE RESUME BLOCK (the user's ruling, 2026-10-15): a close after the user picked the fresh-session hand-off told them to
// 'type /clear, then paste the resume block above' with no block anywhere on screen. So that close must carry what to
// paste in a fenced block, which copies whole. The pick is a hand-off label (resume / start / continue ... in a fresh or
// new session), never a setting that merely names one ('Offer a fresh session', the install walk's trigger answer).
export const RESUME_PICK_RE = /"="\s*(?:resume|start|continue|run|open|move|hand)\b[^"\n]*\b(?:fresh|new) (?:session|chat)\b/i;
// A text that POINTS at a resume block 'above' (the 2026-10-17 usage audit: task-solve's compaction ask said 'the
// paste-ready block above', no block was on screen, and the close after the pick printed none). The block is printed
// AFTER the pick (the ruling above), so an ask's pointer is rewritten to say so, and a close that points at one is held
// like a pick when nothing since the user's last typed turn carries a fence.
export const RESUME_ABOVE_RE = /\b(?:paste(?:-ready)?|resume)\s+(?:block|command|prompt)\s+above\b|\bpaste\b[^.;:\n]{0,40}\b(?:block|command|prompt)\s+above\b/i;
export const ASK_ABOVE_RE = /\b(?:the\s+)?(?:(?:paste(?:-ready)?|resume)\s+)?(?:block|command|prompt)\s+above\b/gi;
export function fencedPasteShown(t: unknown) {
  // the tag stops at the next mark, so a long line of fence marks is read once
  const re = /((?<!`)```+(?!`)|(?<!~)~~~+(?!~))[^\n`~]*\n([\s\S]*?)\n[ \t]*\1/g;
  for (let m = re.exec(String(t || '')); m; m = re.exec(String(t || ''))) if ((m[2] ?? '').trim()) return true;
  return false;
}
// The resume hand-off's own words: `/clear`, or a fresh or new session or chat to paste the block into.
export const RESUME_HANDOFF_RE = /\/clear\b|\b(?:fresh|new) (?:session|chat|conversation)\b/i;
// --- a close in another language (retune 3.7.1) --------------------------------------------
// The share of a text's letters in the Latin script, over prose only: fenced blocks, code spans, links and paths are
// dropped first, since a path or an identifier is Latin in any reply language. Under 40 letters there is no reading
// (null). Below NEUTRAL_LATIN_SHARE the close is read on its neutral signals alone - 0.7 mirrors the prelude's 30% rule.
export const NEUTRAL_LATIN_SHARE = 0.7;
export function latinShare(text: unknown) {
  const prose = String(text || '').replace(/((?<!`)```+(?!`)|(?<!~)~~~+(?!~))[\s\S]*?(?:\1|$)/g, ' ').replace(/`[^`\n]*`/g, ' ')
    .replace(/\b[a-z][\w+.-]*:\/\/\S+/gi, ' ').replace(/(?:[\w.~-]*[/\\])+[\w.-]+/g, ' ');
  const letters = prose.match(/\p{L}/gu) || [];
  if (letters.length < 40) return null;
  return letters.filter((c) => /\p{Script=Latin}/u.test(c)).length / letters.length;
}
// 'Deferred by you:' (the pinned contract with validate's close): the line names an item the user deferred through an
// ask, so it is nothing owed - but only when an ask answered in THIS turn carries a deferral in its ANSWER (a picked
// option's `"="...` part or a free-text answer), so a line the model writes on its own authority is judged as written.
export const DEFERRED_BY_YOU_LINE_RE = /^\s*(?:[-*+]\s+|\d+[.)]\s+)?(?:\*\*|__)?Deferred by you(?:\*\*|__)?:/i;
export const DEFERRED_BY_YOU_RE = new RegExp(DEFERRED_BY_YOU_LINE_RE.source, 'im');
export const DEFER_WORD = String.raw`\b(?:defer\w*|later|postpone\w*|not now|park\w*|leave (?:it|that|them|as is)|hold off|skip\w*)\b`;
export const DEFER_ANSWER_RE = new RegExp(String.raw`"="[^"\n]*${DEFER_WORD}|^\s*The user answered:[^\n]*${DEFER_WORD}`, 'i');
// A close handing the user a NEW action to run and report back on ('Run the pull, then tell me when it's done'), which
// an ask answered just before it did not settle (audit 2026-10-11 SD10, 5e550057). A wait on a decision the answer
// already made ('tell me when you want it pushed') is not one.
export const USER_RUN = String.raw`(?:run|pull|install|restart|rebuild|reload|re-?run|test|try|execute|apply|deploy|sync)`;
export const USER_RUN_WAIT_RE = new RegExp(String.raw`(?:^|[.!;:]\s+|\n\s*)(?:please\s+|just\s+)?${USER_RUN}\b[^.\n]{0,120}\b(?:then|and)\s+(?:tell|let) me\b`
  + String.raw`|\b(?:tell|let) me (?:know )?(?:when|once|after) (?:it|that|this|they|the [\w-]+)(?:'s| is| are| has| have)? (?:done|finished|complete[d]?|through|passed|working)\b`
  + String.raw`|\bonce you(?:'ve| have)? (?:ran|run|pulled|installed|restarted|rebuilt|re-?run|tested|tried|applied|executed|deployed|synced)\b`, 'i');
// An ask that asks to APPROVE, post, file, send or execute something, and the thing it names (audit 2026-10-11, session
// 5e550009: 'The staged plan is ready ... Execute it stage by stage?' with no text block since the prompt, and 'Post this
// simplified comment ... as shown' after the user's edit request - both approved blind).
// The finding's own shapes - approve, as shown, is ready, post / file / publish / send this - never a bare action
// ('Run it?' approves a step, not a text the user must read).
// Audit 2026-10-20 C45: a referent counts too - 'Apply the diff above', 'the AGENTS.md fixes shown above' - since rewording
// 'as shown' into it passed the blind approval it had just been denied (5e550128, 5e550109); and 'send it back to the build'
// is a review verdict, never a send-this approval (5e550094).
export const APPROVAL_ASK_RE = /\b(?:approve|as shown|shown above|(?:is|are) ready|(?:post|file|publish|send) (?:this|these|it|them|the (?:above |drafted |simplified |new )?(?:comment|draft|message|reply|description|summary|note|email|post))\b(?!\s+back\b)|(?:the|this|these|those) (?:[\w.-]+ ){0,3}?(?:diff|patch|changes|edits|fixes|plan|draft|comment|message|reply|wording|stages) above\b)/i;
// The things an approval names, plurals included (audit 2026-11-03 U04, 5e550146: 'the 2 drafts' named none, so the noun
// came from a later clause - 'the proposed ... description' - and an ask over drafts the chat showed was denied twice;
// 5e550111: 'groups' named none, so 'Commit the five groups above' passed over a chat that showed no group).
export const SUBJECT_NOUN = String.raw`(?:plan|comment|draft|message|description|ticket|issue|change|diff|stage|spec|design|report|wording|version|email|note|edit|post|group|commit)s?|patch(?:es)?|repl(?:y|ies)|summar(?:y|ies)`;
export const SUBJECT_PHRASE = String.raw`\b(?:this|these|the|that|those|all|both|each|my|your|our)\s+(?:[\w.-]+\s+){0,3}?(${SUBJECT_NOUN})\b`;
export const SHOWN_MIN = 200;
// A pointer at the asks just answered or at this ask's own options shows the user nothing new to read.
export const ASKED_HEAD_RE = /^(?:questions?|answers?|options?|choices?|asks?)$/i;
export const POINTER_VERB_RE = /\s+(?:shown|listed|printed|written|quoted|described|drafted|proposed)\s*$/i;
// Text the ask QUOTES - a fenced block, a code span, double or curly quotes, or single quotes whose opening one follows no
// letter (an apostrophe inside 'it's' stays in the span). A curly span ends at the next opening mark and a single-quoted one is
// bounded, so a long run of openers is read once.
export const QUOTED_RE = /```[\s\S]*?```|`[^`\n]+`|"[^"\n]+"|“[^“”\n]+”|‘[^‘’\n]+’|(?<![\w'])'(?:[^'\n]|'(?=\w)){1,1000}'(?!\w)/g;
export const stemOf = (w: unknown) => String(w).toLowerCase().replace(/ies$/, 'y').replace(/(?<=(?:s|x|ch|sh))es$/, '').replace(/s$/, '');
// The nearest phrase a pronoun or 'as shown' points back at - never one after a preposition ('sub-tasks of the parent
// ticket' places the drafts, it is not what is approved).
export const lastPhrase = (t: unknown) => {
  let noun: string | null = null;
  const s = String(t);
  for (const m of s.matchAll(new RegExp(SUBJECT_PHRASE, 'gi')))
    if (!/\b(?:of|in|into|to|for|from|on|onto|with|under|at|by|about|after|before|than|under)\s+$/i.test(s.slice(0, m.index))) noun = m[1] ?? null;
  return noun;
};
export const clauseStart = (t: string, at: number, commas?: boolean) => { let s = 0; for (const m of t.slice(0, at).matchAll(commas ? /[.?!;:\n,(]|\s-\s/g : /[.?!;:\n]|\s-\s/g)) s = m.index + m[0].length; return s; };
// A verb addressed to the user or said by the assistant - an imperative opening its clause, or one after 'I' / 'we' /
// 'you', a modal asking it, 'please', 'then', 'to' - is an approval; 'the page may send it differently' is a symptom (5e550127).
export function addressed(t: string, at: number) {
  const lead = t.slice(clauseStart(t, at, true), at).trim().toLowerCase();
  return lead === '' || /\b(?:please|then|and|or|now|so|i|i'll|i'd|we|we'll|let's|you|to)$/.test(lead)
    || /\b(?:i|we|you)\s+(?:will|can|could|should|would|shall|may|might)$/.test(lead) || /\b(?:shall|should|can|could|may|do)\s+(?:i|we)$/.test(lead);
}
const APPROVAL_CONDITION_RE = /\b(?:until|unless|before|once)\s+you\s+$/i;
// The thing an approval names, from the approval verb's OWN object (U04): after 'approve' / 'post ...', or before 'as
// shown' / 'shown above' / 'is ready' / '<the thing> above' in the same clause; a pronoun object ('posting them as
// shown') takes the nearest thing named before it. { noun } or null when the text holds no addressed approval.
export function approvalSubject(t: string): Subject | null {
  for (const m of t.matchAll(new RegExp(APPROVAL_ASK_RE.source, 'gi'))) {
    const word = m[0].toLowerCase();
    if (/^(?:approve|post|file|publish|send)\b/.test(word)) {
      // 'until you approve' says when something happens; a later match may still ask
      // the condition first, on its last words alone: `addressed` reads the whole text before the match
      if (APPROVAL_CONDITION_RE.test(t.slice(Math.max(0, m.index - 20), m.index)) || !addressed(t, m.index)) continue;
      const after = t.slice(m.index + (/^\w+/.exec(m[0])?.[0] ?? '').length);
      const end = after.search(/[.?!;:\n]/);
      const rest = end < 0 ? after : after.slice(0, end);
      const obj = new RegExp(`^\\s+${SUBJECT_PHRASE}`, 'i').exec(rest);
      if (obj) return { noun: obj[1] ?? null, at: m.index };
      return { noun: /^\s+(?:it|them|this|these|that|those)\b/i.test(rest) || !rest.trim() ? lastPhrase(t.slice(0, m.index)) : null, at: m.index };
    }
    if (/^(?:as shown|shown above|(?:is|are) ready)$/.test(word)) {
      const start = clauseStart(t, m.index);
      return { noun: lastPhrase(t.slice(start, m.index)) || lastPhrase(t.slice(0, start)), at: m.index };
    }
    const head = /([\w-]+)\s+above$/i.exec(m[0]);
    return { noun: head && new RegExp(`^(?:${SUBJECT_NOUN})$`, 'i').test(head[1] ?? '') ? (head[1] ?? null) : null, at: m.index };
  }
  return null;
}
// How long a would-be blind-approval denial waits for the message in flight to reach the transcript (card item 10), and
// how often it looks (W2.4: 4 s, inside the 10 s PreToolUse row).
export const ASK_ROW_WAIT_MS = 4000;
export const ASK_ROW_STEP_MS = 100;
// --- SubagentStop: a subagent that stops on a wait nobody will end ------------------------------
// Field report (2026-09-19, win32, v2.1.268): a fork with a multi-step brief made 2 tool calls in 18s,
// wrote nothing, and closed on "That wakeup wasn't the right tool here (no /loop in play) - cancelled
// it. I'll just wait for the pilot fork's completion notification." The pilot fork, the wakeup and the
// wait were the PARENT's: a fork inherits the parent's whole history, and the harness's own
// <fork-boilerplate> ('you are NOT a continuation of that agent') did not stop it reading that history
// as its own situation. A subagent that ends its turn with no background work of its own is never
// notified or re-invoked, so the stop was final and the brief silently dropped. Exit 2 on SubagentStop
// continues the subagent's conversation (hooks reference, exit-code table), so it is held ONCE when
// BOTH hold:
//   - its close claims a first-person wait, or it called ScheduleWakeup itself (the main session's
//     /loop pacing - never a subagent's job);
//   - its OWN rows (after the fork boilerplate; every row for a plain subagent) launched nothing that
//     could report back: no run_in_background call, no Agent / Task, no Monitor.
// No readable transcript is no proof it started nothing, so that passes.
export const WAIT_CLAIM_RE = /\b(?:I(?:['’]ll| will| am going to|['’]m going to|['’]m| am)|let me)\s+(?:just\s+|now\s+|simply\s+)?(?:wait|waiting|hold(?:ing)? off)\b|\bwaiting\s+(?:for|on)\s+(?:the|its|their|a|an|that)\b[^.]{0,80}\b(?:notification|to (?:finish|complete|report|land|return))\b/i;
export function subagentOwnTools(file: string | undefined) {
  let rows;
  try {
    if (!file || fs.statSync(file).size > 50 * 1024 * 1024) return null;
    rows = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean)
      .map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  } catch { return null; }
  const textOf = (r: Row | null | undefined) => {
    const c = r && r.message && r.message.content;
    if (typeof c === 'string') return c;
    return Array.isArray(c) ? c.map((b) => (b && typeof b.text === 'string' ? b.text : '')).join('\n') : '';
  };
  let start = 0;
  rows.forEach((r, i) => { if (r.type === 'user' && textOf(r).includes('<fork-boilerplate>')) start = i + 1; });
  const tools = [];
  for (const r of rows.slice(start)) {
    const c = r.type === 'assistant' && r.message && r.message.content;
    if (Array.isArray(c)) for (const b of c) if (b && b.type === 'tool_use') tools.push(b);
  }
  return tools;
}
// --- rationalization phrases (ECC comparison R8; LOG-ONLY - never holds, never injects) --------
// ECC's delivery gate warns on a regex over the close: 'skipping tests for now', 'pre-existing bug',
// 'tests are failing but I'll fix', 'leaving the failing tests'. Its four, plus the dismissals the
// local corpus replay found after a red run ('unrelated to this change', 'not related to this change',
// 'flaky', 'transient ... failures'). A phrase counts only beside something to dismiss in the SAME
// turn (the Stop branch checks that), so the replay wrote no row on any other close; a negated
// 'not a pre-existing failure' says the opposite and is no match.
export const RATIONALIZATION_RE = /\b(?:this|that|it|these|those)(?:'s| is| are| was| were) (?:a |an )?pre[- ]?existing\b|(?<!\bnot (?:a |an )?)\bpre[- ]?existing\b[^.\n]{0,30}?\b(?:issue|bug|failure|problem|error|flak\w*)s?\b|\b(?:skip(?:ping|ped)?|disabl(?:e|ed|ing)|comment(?:ed|ing)? out) (?:the |this |that |these |those )?(?:\w+ )?(?:tests?|lint|coverage|type[- ]?check|specs?)\b[^.\n]{0,30}\bfor now\b|\b(?:tests?|coverage|build)\s+(?:are|is)\s+(?:still )?(?:failing|broken|red)\s+but\s+(?:i|we)\s*(?:'ll|can|will)\s+(?:fix|address|resolve|handle)|\b(?:not addressing|won'?t fix|leaving|ignoring) the (?:failing|broken|red|flaky) (?:tests?|builds?|specs?|integration tests?)\b|\bunrelated to (?:my|this|the|our) (?:change|changes|edit|edits|fix|work|diff|pr)\b|\b(?:not|isn'?t|aren'?t|wasn'?t|weren'?t) (?:caused by|related to|from|introduced by) (?:my|this|the|our) (?:change|changes|edit|edits|fix|diff)\b|\b(?:a |the |this |that |is |are |was |were |seems |looks |likely |probably |just )flaky\b|\bgood enough for now\b|\b(?:transient|intermittent)(?:ly)?\b[^.\n]{0,40}?\b(?:fail\w*|error\w*|flak\w*)\b/i;
export function rationalization(text: unknown) {
  const m = String(text || '').replace(/`[^`\n]*`/g, ' ').replace(/[‘’]/g, "'").match(RATIONALIZATION_RE);
  return m ? m[0].replace(/\s+/g, ' ').slice(0, 60) : null;
}
// What the analyzer splits an unrun claim by - the user's two named exceptions. Both read the disk
// only when a row is written, at most once per turn.
// Does the project declare tests at all: a package.json test script other than npm init's
// placeholder, a runner config or a pytest config at the root, a Go module or a Cargo crate (their
// toolchain's test runner is always there), a test folder at the root or under src/, and a .NET test
// project or a test file (`*_test.go`, `*.test.*`, `*.spec.*`) up to two folders down.
export const TEST_DIR_RE = /^(?:tests?|specs?|__tests__)$/i;
export const TEST_CONFIG_RE = /^(?:(?:vitest|jest|playwright|cypress)\.config\.[cm]?[jt]s|karma\.conf\.[cm]?js|pytest\.ini|conftest\.py|tox\.ini|go\.mod|Cargo\.toml)$/i;
export const TEST_FILE_RE = /test[\w.]*\.csproj$|_test\.go$|\.(?:test|spec)\.[cm]?[jt]sx?$/i;
export function testsDeclared(root: string) {
  try {
    const t = ((JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')) || {}).scripts || {}).test;
    if (typeof t === 'string' && t.trim() && !/no test specified/i.test(t)) return 'declared';
  } catch { /* no package.json, or not JSON */ }
  const list = (dir: string) => { try { return fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; } };
  const walkable = (d: Dirent) => d.isDirectory() && !d.name.startsWith('.') && d.name !== 'node_modules';
  const top = list(root);
  if (top.some((d) => d.isFile() && (TEST_CONFIG_RE.test(d.name) || TEST_FILE_RE.test(d.name)))) return 'declared';
  if ([...top, ...list(path.join(root, 'src'))].some((d) => d.isDirectory() && TEST_DIR_RE.test(d.name))) return 'declared';
  for (const d of top.filter(walkable)) {
    const inner = list(path.join(root, d.name));
    if (inner.some((e) => e.isFile() && TEST_FILE_RE.test(e.name))) return 'declared';
    for (const e of inner.filter(walkable))
      if (list(path.join(root, d.name, e.name)).some((f) => f.isFile() && TEST_FILE_RE.test(f.name))) return 'declared';
  }
  return 'none-found';
}
// Does an instruction file forbid running tests: the project's CLAUDE.md, CLAUDE.local.md, AGENTS.md,
// .claude/AGENTS.md, .claude/CLAUDE.md and .claude/rules/*.md, then the account CLAUDE.md. The first matching line, named
// with its file. A line about HOW or WHEN to run them - which tests, how often, in which mode - is no
// rule against running them ('never run the full suite while iterating'), and the account file is read
// for every project, so one such line there would excuse every claim everywhere.
export const NO_TEST_RULE_RE = /\b(?:do not|don['\u2019]?t|never|must not|should not|avoid)\b[^.\n]{0,40}\b(?:run|execut|launch)\w*\b[^.\n]{0,30}\btests?\b|\btests?\b[^.\n]{0,30}\b(?:must not|should not|are not to|cannot|can['\u2019]t) be (?:run|executed)\b/i;
export const TEST_RULE_QUALIFIER_RE = /\b(?:full|whole|entire|all the|every|each|watch|while|until|before|after|only|again|twice|more than|in parallel)\b/i;
export function noTestRule(root: string) {
  const files = ['CLAUDE.md', 'CLAUDE.local.md', 'AGENTS.md', path.join('.claude', 'AGENTS.md'), path.join('.claude', 'CLAUDE.md')].map((f) => path.join(root, f));
  for (const dir of [path.join(root, '.claude', 'rules'), path.join(root, '.alfred', 'stack', 'rules')]) {   // the native and the store rules
    try { for (const f of fs.readdirSync(dir).sort()) if (f.endsWith('.md')) files.push(path.join(dir, f)); } catch { /* no rules folder */ }
  }
  files.push(path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'CLAUDE.md'));
  for (const f of files) {
    let text;
    try { text = fs.readFileSync(f, 'utf8'); } catch { continue; }
    const line = text.split('\n').find((l) => NO_TEST_RULE_RE.test(l) && !TEST_RULE_QUALIFIER_RE.test(l));
    if (line) return `${path.basename(f)}: ${line.trim().slice(0, 160)}`;
  }
  return null;
}
