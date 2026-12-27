// guard-ungated-commit-free.mts - which of an ask's answers may be the user's word for an act. A picked option is judged by the
// pick readers. Text the user typed instead counts only where its question asks about the act, or where the whole answer is a
// request for it. It narrows consent only: a reader of a refusal reads every answer.
// What the hook is for: see guard-ungated-commit-command.mts.
import { BARE_ACT, BARE_REQUEST, DELETE_QUESTION, HEADER_ACT, WH_QUESTION } from './guard-ungated-commit-free-constants.mts';
import { bareLabel, consentIn, straightText } from './guard-ungated-commit-consent.mts';
import { asksFor } from './guard-ungated-commit-refusal.mts';
import { DELETE_FLAG, PUSH_GATE } from './guard-ungated-commit-gate-constants.mts';
import type { UngatedCommitContext } from './guard-ungated-commit-context.mts';
import type { Act } from './guard-ungated-commit-reading-types.mts';
import type { Answer, AskedQuestion } from './guard-ungated-commit-types.mts';

type Wanted = Act | 'delete';

// The acts a whole answer or an option label asks for, or none where it is more than a request.
function requested(text: string): Wanted[] {
  const said = bareLabel(straightText(text)).replace(/\s+/g, ' ').trim();
  if (!BARE_REQUEST.test(said)) return [];
  return [...said.matchAll(BARE_ACT)].map((m) => {
    const verb = (m[0] as string).toLowerCase();
    if (/^(?:commit|merge)$/.test(verb)) return verb as Wanted;
    if (verb === 'delete') return 'delete';
    return /\b(?:pr|pull request)$/.test(verb) ? 'pr' : 'push';
  });
}

// The acts this command does, as a question may name them. A publish takes the commit with it, so it is asked about too.
function actsOf(ctx: UngatedCommitContext, gate: string | undefined): Wanted[] {
  const merges = ctx.calls.some((c) => String(c.sub).includes('merge'));
  if (gate !== PUSH_GATE) return merges ? ['commit', 'push', 'merge'] : ['commit', 'push'];
  const acts: Wanted[] = ['push', 'pr'];
  const gitPush = ctx.calls.some((c) => c.sub === 'push') && !ctx.createsPr && !ctx.createsRelease && !merges;
  if (!gitPush) acts.push('merge', 'release');
  if (ctx.calls.some((c) => c.sub === 'push' && (c.argv || []).map(String).some((a) => DELETE_FLAG.test(a) || a.startsWith(':')))) acts.push('delete');
  return acts;
}

// Does the question ask about one of these acts: by its header, by an option shown with it, or by its own words? A question
// that opens on 'what', 'which' or 'how' asks for a choice, so only its header and options can name the act.
function questionAsks(q: AskedQuestion, acts: readonly Wanted[]): boolean {
  const header = HEADER_ACT.exec(q.header.trim())?.[1]?.toLowerCase();
  const headed: Wanted | undefined = header === undefined ? undefined
    : /^(?:delete|deletion)$/.test(header) ? 'delete' : /^(?:publish|ship)$/.test(header) ? 'push' : header as Wanted;
  if (headed && acts.includes(headed)) return true;
  if (q.options.some((label) => requested(label).some((act) => acts.includes(act)))) return true;
  const sentences = straightText(q.question).replace(/\s+/g, ' ').split(/(?<=[.!?]) /);
  const asked = sentences.findLast((s) => /\?["')\]]*$/.test(s)) || sentences.at(-1) || '';
  if (WH_QUESTION.test(asked)) return false;
  if (acts.includes('delete') && DELETE_QUESTION.test(asked)) return true;
  return asksFor(q.question, acts.filter((act): act is Act => act !== 'delete'));
}

// Would the quote stand on words a person typed into a question that does not open this act? For the denial, which names
// why. `holds` reads one answer's text as a typed turn is read.
export function typedElsewhere(ctx: UngatedCommitContext, answers: readonly Answer[], gate: string | undefined, holds: (text: string) => boolean): boolean {
  return answers.some((a) => a.user && (a.asked || []).some((q) => !openAnswer(ctx, a, gate).texts.includes(q.answer) && holds(q.answer)));
}

// The answer as a consent reader may take it: the picks of the questions that open this act, with the other questions' typed
// words left out. `texts` holds one entry per question, so no quote spans two answers.
export function openAnswer(ctx: UngatedCommitContext, a: Answer, gate: string | undefined): Answer & { texts: string[] } {
  const acts = actsOf(ctx, gate);
  const picks: Array<[string, string]> = [];
  const texts: string[] = [];
  for (const q of a.asked || []) {
    const own = (a.picks || []).filter(([question]) => question === q.question);
    const whole = requested(q.answer).length > 0 && consentIn(q.answer, gate);
    const kept = whole || questionAsks(q, acts) ? own : own.filter(([, one]) => q.picked.includes(one));
    picks.push(...kept);
    if (kept.length) texts.push(kept.length === own.length ? q.answer : kept.map(([, one]) => one).join(', '));
  }
  return { ...a, picks, labels: picks.map(([, one]) => straightText(one)), text: texts.join(', '), texts };
}
