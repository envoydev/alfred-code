// guard-stop-contract-prose-ask.mts - whether a close puts a decision to the user in prose, or hands them a command only they can run.
// A part of guard-stop-contract-command.mts, whose head says what the hook is for.
import type { StopContractContext } from './guard-stop-contract-context.mts';
import { BANG_LEAD_RE, HANDOFF_AFTER_MAX, HANDOFF_FENCE_RE, INSTRUCTION_CLOSE_RE, INSTRUCTION_STEP_RE, LOOP_ASK_RES, NEGATED_CONFIRM_RE, OWN_ACT_CLAUSE_RE, PAIRED_FENCE_RE, PROSE_ASK_CLAUSE_RE, PROSE_ASK_RE, QUESTION_NOISE_RE, RETRO_YOUR_CALL_RE, TYPED_VALUE_RE, USER_CHOICE_RE, USER_DONE_RE, USER_ONLY_RE, USER_RUN_RE } from './guard-stop-contract-prose-ask-constants.mts';

function userInstructions(text: string) {
  const at = String(text || '').search(INSTRUCTION_CLOSE_RE);
  return at > 0 && INSTRUCTION_STEP_RE.test(text.slice(0, at));
}

// The words by which a text puts a decision to the user in prose, or null.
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

function blankUserDone(text: string): string {
  return text.replace(USER_DONE_RE, (m: string, at: number, all: string) => {
    const rest = all.slice(at + m.length).split(/[.!?\n]/)[0] ?? '';
    return USER_CHOICE_RE.test(rest) ? m : ' ';
  });
}

// Whether a close ends on a command only the user can run (HANDOFF_FENCE_RE); it keeps the text before that hand-off in
// `ctx.userStepRest`.
export function userCommandHandoff(ctx: StopContractContext, text: string): boolean {
  const raw = String(text || '');
  const last = [...raw.matchAll(HANDOFF_FENCE_RE)].at(-1);
  if (!last || last.index === undefined) return false;
  const after = raw.slice(last.index + last[0].length);
  if (after.trim().length > HANDOFF_AFTER_MAX) return false;
  const head = raw.slice(0, last.index).trimEnd();
  const lead = head.split(/\n[ \t]*\n/).pop() ?? '';
  const lines = (last[2] ?? '').split('\n').filter((l) => l.trim());
  const bang = lines.length > 0 && lines.every((l) => /^[ \t]*! \S/.test(l)) && BANG_LEAD_RE.test(lead);
  if (!bang && !USER_RUN_RE.test(lead)) return false;
  if (!USER_ONLY_RE.test(`${lead}\n${last[2] ?? ''}`)) return false;
  if (/\?/.test(`${lead}\n${after}`.replace(QUESTION_NOISE_RE, ' '))) return false;
  ctx.userStepRest = head.slice(0, head.length - lead.length).replace(PAIRED_FENCE_RE, ' ');
  return true;
}

// Whether a close puts a decision to the user in prose, read without the user's own step and the run's own wait.
export function proseAsk(ctx: StopContractContext, text: string) {
  const said = ctx.userStepClose ? blankUserDone(text) : text;
  return proseAskMatch(ctx.ownActWait ? said.replace(OWN_ACT_CLAUSE_RE, ' ') : said) !== null;
}
