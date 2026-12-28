// guard-ungated-commit-free.mts - which of an ask's answers may be the user's word for an act. A picked option is judged by the
// pick readers. Text the user typed instead counts only for the acts its question asks permission for, or the whole answer
// requests; everything else opens nothing. It narrows consent only: a reader of a refusal reads every answer.
// What the hook is for: see guard-ungated-commit-command.mts.
import {
  ANY_VERB, BARE_REQUEST, CONDITION, FIRST_VERB, HEADER_ACT, LONE_VERBS, NEXT_STEP, PERMISSION_QUESTIONS, PHRASE_SPLIT, WH_QUESTION,
} from './guard-ungated-commit-free-constants.mts';
import { NO_PICK } from './guard-ungated-commit-consent-constants.mts';
import { bareLabel, consentIn, straightText } from './guard-ungated-commit-consent.mts';
import { DELETE_FLAG, PUSH_GATE } from './guard-ungated-commit-gate-constants.mts';
import type { UngatedCommitContext } from './guard-ungated-commit-context.mts';
import type { Act } from './guard-ungated-commit-reading-types.mts';
import type { Answer, AskedQuestion, Call } from './guard-ungated-commit-types.mts';

type Wanted = Act | 'delete';
type Command = { acts: Wanted[], deleted: string[] };

// What a word for one act also opens: a publish takes the commit under it, never another kind of act.
const OPENS: Readonly<Record<string, readonly Wanted[]>> = {
  commit: ['commit'], land: ['commit'], push: ['push', 'commit'], publish: ['push', 'release', 'merge', 'commit'], ship: ['push', 'release', 'merge', 'commit'],
  release: ['release', 'push', 'commit'], merge: ['merge'], delete: ['delete'], remove: ['delete'], deletion: ['delete'], pr: ['pr', 'push', 'commit'],
};
// the verbs a whole typed answer asks for on its own, with no question behind it
const OWN_WORD = /^(?:commit|push|publish|ship|release|land|pr)$/;
const nameOf = (verb: string): string => (/\b(?:pr|pull request)$/.test(verb) ? 'pr' : verb);
const verbsOf = (phrase: string): string[] => phrase.split(PHRASE_SPLIT).flatMap((part) => {
  const verb = FIRST_VERB.exec(part)?.[0];
  return verb ? [nameOf(verb.toLowerCase())] : [];
});
const opened = (verbs: readonly string[]): Wanted[] => verbs.flatMap((verb) => OPENS[verb] || []);
const flat = (text: string): string => straightText(text).replace(/\s+/g, ' ').trim();

// The verbs a whole answer or an option label asks for, or none where it is more than a request.
function requested(text: string): string[] {
  const phrase = BARE_REQUEST.exec(flat(bareLabel(text)))?.groups?.['phrase'];
  return phrase ? verbsOf(phrase) : [];
}

// The acts this command does, each of which needs a word of its own, and the branches it deletes.
function commandOf(ctx: UngatedCommitContext, gate: string | undefined): Command {
  const concepts = [ctx.publishMatch?.forge?.concept, ...ctx.chainedPublish.map((a) => a.concept), ...ctx.calls.map((c) => c.sub)];
  const merges = concepts.some((concept) => String(concept).includes('merge'));
  if (gate !== PUSH_GATE) {
    const commits = !merges || ctx.calls.some((c) => c.sub === 'commit');
    return { acts: [...(commits ? ['commit' as const] : []), ...(merges ? ['merge' as const] : [])], deleted: [] };
  }
  const acts = new Set<Wanted>();
  const deleted: string[] = [];
  for (const push of ctx.calls.filter((c: Call) => c.sub === 'push')) {
    const argv = (push.argv || []).map(String);
    const flagged = argv.some((a) => DELETE_FLAG.test(a));
    const specs = argv.filter((a) => !a.startsWith('-')).slice(1);
    const gone = specs.filter((spec) => flagged || spec.startsWith(':'));
    if (gone.length) acts.add('delete');
    if (gone.length < specs.length || !specs.length) acts.add('push');
    deleted.push(...gone.map((spec) => spec.replace(/^:/, '').replace(/^refs\/(?:heads|tags)\//, '')));
  }
  if (merges) acts.add('merge');
  if (ctx.createsPr) acts.add('pr');
  if (ctx.createsRelease) acts.add('release');
  return { acts: [...acts], deleted };
}

const askedSentence = (question: string): string => {
  const sentences = flat(question).split(/(?<=[.!?]) /);
  return sentences.findLast((s) => /\?["')\]]*$/.test(s)) || sentences.at(-1) || '';
};

// The verbs the question asks permission for: its asked sentence in a closed shape, its header, or the one option beside holds.
function questionVerbs(q: AskedQuestion): string[] {
  const asked = askedSentence(q.question);
  const out: string[] = [];
  for (const shape of PERMISSION_QUESTIONS) {
    const phrase = shape.exec(asked)?.groups?.['phrase'];
    if (phrase) out.push(...verbsOf(phrase.toLowerCase()));
  }
  // a header counts beside a plain question, or where the answer itself names its act
  const header = HEADER_ACT.exec(q.header.trim())?.[1]?.toLowerCase();
  if (header && (!WH_QUESTION.test(asked) || Array.from(flat(q.answer).toLowerCase().match(ANY_VERB) || [], String).includes(header))) out.push(header);
  const offers = q.options.filter((label) => !NO_PICK.test(flat(bareLabel(label))));
  if (offers.length === 1 && q.options.length > 1) out.push(...requested(offers[0] as string));
  return out;
}

// The acts the answer to one question is a word for. A whole request names its own: a commit, a push and a pull request
// stand by themselves, a merge and a deletion only where the question asks too. A deletion names each branch it deletes.
function answerActs(q: AskedQuestion, gate: string | undefined, command: Command): Wanted[] {
  const answer = flat(q.answer);
  const request = requested(answer);
  if (CONDITION.test(answer) || (NO_PICK.test(answer) && !request.length)) return [];
  const sentence = askedSentence(q.question);
  // a lone verb answers 'what next?', and no other question of choice
  const lone = LONE_VERBS.test(answer) && WH_QUESTION.test(sentence) && !NEXT_STEP.test(sentence);
  if (lone) return [];
  const asked = opened(questionVerbs(q));
  const named = request.length && consentIn(q.answer, gate) ? request : [];
  const acts = named.length
    ? [...opened(named.filter((verb) => OWN_WORD.test(verb))), ...asked.filter((act) => named.some((verb) => OPENS[verb]?.includes(act)))]
    : asked;
  const said = `${q.question} ${q.answer}`;
  const names = (branch: string) => new RegExp(`(?<![\\w./-])(?:origin/)?${branch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w-]|[./]\\w)`).test(said);
  return command.deleted.every(names) ? acts : acts.filter((act) => act !== 'delete');
}

// Would the quote stand on words a person typed into a question that does not open this act? For the denial, which names
// why. `holds` reads one answer's text as a typed turn is read.
export function typedElsewhere(ctx: UngatedCommitContext, answers: readonly Answer[], gate: string | undefined, holds: (text: string) => boolean): boolean {
  return answers.some((a) => a.user && (a.asked || []).some((q) => !openAnswer(ctx, a, gate).texts.includes(q.answer) && holds(q.answer)));
}

// The answer as a consent reader may take it: the picks, and the typed words where the answers of the call are between
// them a word for every act of the command. `texts` holds one entry per question, so no quote spans two answers.
export function openAnswer(ctx: UngatedCommitContext, a: Answer, gate: string | undefined): Answer & { texts: string[] } {
  const command = commandOf(ctx, gate);
  const read = (a.asked || []).map((q) => ({ q, acts: answerActs(q, gate, command) }));
  const granted = new Set(read.flatMap((one) => one.acts));
  const covered = command.acts.every((act) => granted.has(act));
  // a call whose act no reader names (a merge by an MCP tool) takes a word for a push or a merge
  const wanted: readonly Wanted[] = command.acts.length ? command.acts : ['push', 'merge'];
  const picks: Array<[string, string]> = [];
  const texts: string[] = [];
  for (const { q, acts } of read) {
    const own = (a.picks || []).filter(([question]) => question === q.question);
    const kept = covered && acts.some((act) => wanted.includes(act)) ? own : own.filter(([, one]) => q.picked.includes(one));
    picks.push(...kept);
    if (kept.length) texts.push(kept.length === own.length ? q.answer : kept.map(([, one]) => one).join(', '));
  }
  return { ...a, picks, labels: picks.map(([, one]) => straightText(one)), text: texts.join(', '), texts };
}
