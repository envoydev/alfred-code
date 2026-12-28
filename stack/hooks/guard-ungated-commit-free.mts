// guard-ungated-commit-free.mts - which of an ask's answers may be the user's word for an act. A picked option is judged by the
// pick readers where its label names an act. A label that names none ('Yes') and text the user typed count only for the acts
// their question asks permission for, or the whole answer requests; everything else opens nothing. It narrows consent only: a reader of a refusal reads every answer.
// What the hook is for: see guard-ungated-commit-command.mts.
import {
  ANY_VERB, BARE_REQUEST, CONDITION, FIRST_VERB, HEADER_ACT, LONE_VERBS, MERGE_PART, NAMES_ACT, NEXT_STEP, PERMISSION_QUESTIONS, PHRASE_SPLIT, PUSH_PART,
  TO_TARGET, WH_QUESTION,
} from './guard-ungated-commit-free-constants.mts';
import { NO_PICK } from './guard-ungated-commit-consent-constants.mts';
import { bareLabel, consentIn, straightText } from './guard-ungated-commit-consent.mts';
import { DELETE_FLAG, PUSH_GATE } from './guard-ungated-commit-gate-constants.mts';
import { readGitText } from './guard-ungated-commit-git.mts';
import type { UngatedCommitContext } from './guard-ungated-commit-context.mts';
import type { Act } from './guard-ungated-commit-reading-types.mts';
import type { Answer, AskedQuestion, Call } from './guard-ungated-commit-types.mts';

type Wanted = Act | 'delete';
type Command = { acts: Wanted[], deleted: string[], push: string[], merge: string[] };
type Grant = { acts: Wanted[], branches: string[] | null };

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

// The request a whole answer or an option label makes, or '' where it is more than a request.
const requestOf = (text: string): string => BARE_REQUEST.exec(flat(bareLabel(text)))?.groups?.['phrase'] || '';
const requested = (text: string): string[] => verbsOf(requestOf(text));

// What git says stands here: the current branch, and every branch of this repository and its remotes, in lower case.
// Where git cannot say, nothing stands, so a branch no question can prove opens nothing.
function branchesHere(ctx: UngatedCommitContext): { current: string, all: Set<string> } {
  const read = (args: string[]) => {
    try { return readGitText(ctx, args, { cwd: ctx.gitCwd }).trim(); } catch (e) {
      if (ctx.gitTimedOut(e)) throw e;
      return '';
    }
  };
  const current = read(['rev-parse', '--abbrev-ref', 'HEAD']).toLowerCase();
  const refs = read(['for-each-ref', '--format=%(refname)', 'refs/heads', 'refs/remotes']).toLowerCase().split('\n');
  return { current, all: new Set([current, ...refs.map((ref) => ref.replace(/^refs\/(?:heads|remotes\/[^/]+)\//, ''))].filter(Boolean)) };
}

// The branches the phrases name for a push or a merge: null where they name none, false where a word stands where a branch
// would and no branch of that name exists ('push harder'). A name followed by 'to <remote>' needs no branch of its own here.
function namedBranches(phrases: readonly string[], here: () => Set<string>): string[] | null | false {
  const out: string[] = [];
  for (const part of phrases.flatMap((phrase) => phrase.toLowerCase().split(PHRASE_SPLIT))) {
    const pushed = PUSH_PART.exec(part)?.groups?.['name'];
    if (pushed && !/ to /.test(part) && !here().has(pushed)) return false;
    if (pushed) out.push(pushed);
    const merged = MERGE_PART.exec(part)?.groups;
    if (merged?.['name'] && !merged['into'] && !here().has(merged['name'])) return false;
    out.push(...[merged?.['name'], merged?.['into']].filter((name): name is string => !!name));
    if (part.startsWith('push')) out.push(...[...part.matchAll(TO_TARGET)].map((m) => (m[1] as string).replace(/^origin\//, '')).filter((name) => here().has(name)));
  }
  return out.length ? out : null;
}

// The branches a push sends to: each refspec's destination, the current branch where it names none, '*' where it sends more
// than it names.
function pushTargets(argv: readonly string[], specs: readonly string[], current: string): string[] {
  if (argv.some((a) => /^--(?:all|mirror|tags|branches)$/.test(a))) return ['*'];
  const sent = specs.length ? specs : ['HEAD'];
  return sent.map((spec) => (spec.replace(/^\+/, '').split(':').at(-1) as string).replace(/^refs\/heads\//, '').toLowerCase()).map((to) => (to === 'head' ? current : to));
}

// The acts this command does, each of which needs a word of its own, the branches it deletes, and the branches its push
// and its merge take (none where a merge names a pull request, whose branches are not read here).
function commandOf(ctx: UngatedCommitContext, gate: string | undefined, current: () => string): Command {
  const concepts = [ctx.publishMatch?.forge?.concept, ...ctx.chainedPublish.map((a) => a.concept), ...ctx.calls.map((c) => c.sub)];
  const merges = concepts.some((concept) => String(concept).includes('merge'));
  if (gate !== PUSH_GATE) {
    const commits = !merges || ctx.calls.some((c) => c.sub === 'commit');
    return { acts: [...(commits ? ['commit' as const] : []), ...(merges ? ['merge' as const] : [])], deleted: [], push: [], merge: mergeTargets(ctx, current) };
  }
  const acts = new Set<Wanted>();
  const deleted: string[] = [];
  const pushed: string[] = [];
  for (const push of ctx.calls.filter((c: Call) => c.sub === 'push')) {
    const argv = (push.argv || []).map(String);
    const flagged = argv.some((a) => DELETE_FLAG.test(a));
    const specs = argv.filter((a) => !a.startsWith('-')).slice(1);
    const gone = specs.filter((spec) => flagged || spec.startsWith(':'));
    if (gone.length) acts.add('delete');
    if (gone.length < specs.length || !specs.length) {
      acts.add('push');
      pushed.push(...pushTargets(argv, specs.filter((spec) => !gone.includes(spec)), current()));
    }
    deleted.push(...gone.map((spec) => spec.replace(/^:/, '').replace(/^refs\/(?:heads|tags)\//, '')));
  }
  if (merges) acts.add('merge');
  if (ctx.createsPr) acts.add('pr');
  if (ctx.createsRelease) acts.add('release');
  return { acts: [...acts], deleted, push: pushed, merge: mergeTargets(ctx, current) };
}

// what each `git merge` takes and where it goes: its sources and the current branch
function mergeTargets(ctx: UngatedCommitContext, current: () => string): string[] {
  return ctx.calls.filter((c) => c.sub === 'merge').flatMap((c) => [...(c.argv || []).map(String).filter((a) => !a.startsWith('-')).map((a) => a.toLowerCase().replace(/^origin\//, '')), current()]);
}

const askedSentence = (question: string): string => {
  const sentences = flat(question).split(/(?<=[.!?]) /);
  return sentences.findLast((s) => /\?["')\]]*$/.test(s)) || sentences.at(-1) || '';
};

// The verbs the question asks permission for (its asked sentence in a closed shape, its header, or the one option beside
// holds) and the phrases they stand in, which may name a branch.
function questionWords(q: AskedQuestion): { verbs: string[], phrases: string[] } {
  const asked = askedSentence(q.question);
  const out: string[] = [];
  const phrases: string[] = [];
  for (const shape of PERMISSION_QUESTIONS) {
    const phrase = shape.exec(asked)?.groups?.['phrase'];
    if (phrase) phrases.push(phrase);
  }
  out.push(...phrases.flatMap((phrase) => verbsOf(phrase.toLowerCase())));
  // a header counts beside a plain question, or where the answer itself names its act
  const header = HEADER_ACT.exec(q.header.trim())?.[1]?.toLowerCase();
  if (header && (!WH_QUESTION.test(asked) || Array.from(flat(q.answer).toLowerCase().match(ANY_VERB) || [], String).includes(header))) out.push(header);
  const offers = q.options.filter((label) => !NO_PICK.test(flat(bareLabel(label))));
  if (offers.length === 1 && q.options.length > 1) {
    const offered = requestOf(offers[0] as string);
    phrases.push(offered);
    out.push(...verbsOf(offered));
  }
  return { verbs: out, phrases };
}

// The acts the answer to one question is a word for. A whole request names its own: a commit, a push and a pull request
// stand by themselves, a merge and a deletion only where the question asks too. A deletion names each branch it deletes.
function answerGrant(q: AskedQuestion, gate: string | undefined, command: Command, here: () => Set<string>): Grant {
  const none: Grant = { acts: [], branches: null };
  const answer = flat(q.answer);
  const request = requested(answer);
  if (CONDITION.test(answer) || (NO_PICK.test(answer) && !request.length)) return none;
  const sentence = askedSentence(q.question);
  // a lone verb answers 'what next?', and no other question of choice
  const lone = LONE_VERBS.test(answer) && WH_QUESTION.test(sentence) && !NEXT_STEP.test(sentence);
  if (lone) return none;
  const words = questionWords(q);
  const asked = opened(words.verbs);
  const named = request.length && consentIn(q.answer, gate) ? request : [];
  const branches = namedBranches([...words.phrases, ...(named.length ? [requestOf(answer)] : [])], here);
  if (branches === false) return none;
  const acts = named.length
    ? [...opened(named.filter((verb) => OWN_WORD.test(verb))), ...asked.filter((act) => named.some((verb) => OPENS[verb]?.includes(act)))]
    : asked;
  const said = `${q.question} ${q.answer}`;
  const names = (branch: string) => new RegExp(`(?<![\\w./-])(?:origin/)?${branch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w-]|[./]\\w)`).test(said);
  // a push or a merge the question names a branch for is no word for one that takes other branches
  const elsewhere = (targets: readonly string[]) => !!branches && targets.length > 0 && !targets.some((target) => branches.includes(target));
  const kept = acts.filter((act) => !(act === 'delete' && !command.deleted.every(names)) && !(act === 'push' && elsewhere(command.push)) && !(act === 'merge' && elsewhere(command.merge)));
  return { acts: kept, branches };
}

// Is every branch the command's push or merge takes one the questions granting it named (or did one of them name none)?
function takes(grants: readonly Grant[], act: 'push' | 'merge', targets: readonly string[]): boolean {
  const own = grants.filter((grant) => grant.acts.includes(act));
  return own.some((grant) => !grant.branches) || targets.every((target) => own.some((grant) => grant.branches?.includes(target)));
}

// Would the quote stand on words a person typed into a question that does not open this act? For the denial, which names
// why. `holds` reads one answer's text as a typed turn is read.
export function typedElsewhere(ctx: UngatedCommitContext, answers: readonly Answer[], gate: string | undefined, holds: (text: string) => boolean): boolean {
  return answers.some((a) => a.user && (a.asked || []).some((q) => !openAnswer(ctx, a, gate).texts.includes(q.answer) && holds(q.answer)));
}

// The answer as a consent reader may take it: the picks, and the typed words where the answers of the call are between
// them a word for every act of the command. `texts` holds one entry per question, so no quote spans two answers.
export function openAnswer(ctx: UngatedCommitContext, a: Answer, gate: string | undefined): Answer & { texts: string[] } {
  let branches: ReturnType<typeof branchesHere> | undefined;
  const here = () => (branches ??= branchesHere(ctx));
  const command = commandOf(ctx, gate, () => here().current);
  const read = (a.asked || []).map((q) => ({ q, ...answerGrant(q, gate, command, () => here().all) }));
  const granted = new Set(read.flatMap((one) => one.acts));
  const covered = command.acts.every((act) => granted.has(act)) && (!command.acts.includes('push') || takes(read, 'push', command.push))
    && (!command.acts.includes('merge') || takes(read, 'merge', command.merge));
  // a call whose act no reader names (a merge by an MCP tool) takes a word for a push or a merge
  const wanted: readonly Wanted[] = command.acts.length ? command.acts : ['push', 'merge'];
  const picks: Array<[string, string]> = [];
  const texts: string[] = [];
  for (const { q, acts } of read) {
    const own = (a.picks || []).filter(([question]) => question === q.question);
    const kept = covered && acts.some((act) => wanted.includes(act)) ? own : own.filter(([, one]) => q.picked.includes(one) && NAMES_ACT.test(one));
    picks.push(...kept);
    if (kept.length) texts.push(kept.length === own.length ? q.answer : kept.map(([, one]) => one).join(', '));
  }
  return { ...a, picks, labels: picks.map(([, one]) => straightText(one)), text: texts.join(', '), texts };
}
