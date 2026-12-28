// guard-ungated-commit-free.mts - which of an ask's answers may be the user's word for an act. A picked label that names its
// act is judged by the pick readers. A label that names none ('Yes') and text the user typed count only for the acts their
// question asks permission for, or the whole answer requests, and only where every word is in a closed set. What the word
// opens is what the question names. It narrows consent only: a reader of a refusal reads every answer.
// What the hook is for: see guard-ungated-commit-command.mts.
import {
  ANSWER_WORDS, BARE_REQUEST, BESIDE_PUSH, DELETING_FLAG, DELETION_WORD, EVERY_BRANCH_FLAG, FIRST_VERB, FORCE_FLAG, HANGING, KNOWN_PUSH_FLAG, LONE_VERBS,
  MERGE_PART, NAMES_ACT, NAMES_PUBLISH, NEXT_STEP, PERMISSION_QUESTIONS, PHRASE_SPLIT, PULL_NUMBER, PUSH_PART, TAGS_FLAG,
  TAGS_TOO, TARGET, VALUE_FLAG, WH_QUESTION, YES_WORDS,
} from './guard-ungated-commit-free-constants.mts';
import { askText, unsaidOf } from './guard-ungated-commit-free-ask.mts';
import { KEEP_PICK, NO_PICK } from './guard-ungated-commit-consent-constants.mts';
import { bareLabel, consentIn, straightText } from './guard-ungated-commit-consent.mts';
import { DELETE_FLAG, PUSH_GATE } from './guard-ungated-commit-gate-constants.mts';
import { readGitText } from './guard-ungated-commit-git.mts';
import { movesHead } from './guard-ungated-commit-wip.mts';
import type { UngatedCommitContext } from './guard-ungated-commit-context.mts';
import type { Act } from './guard-ungated-commit-reading-types.mts';
import type { Answer, AskedQuestion, Call } from './guard-ungated-commit-types.mts';

type Wanted = Act | 'delete';
/** What the command does: its acts, and what each of them takes. */
export type Command = {
  acts: Wanted[], deleted: string[], push: string[], remotes: string[], merge: string[],
  force: boolean, all: boolean, tags: boolean, oddFlags: string[], twoSided: string[], beside: string[], line: string,
};
/** What a question names for a push and a merge. */
type Named = { push: Set<string>, remotes: Set<string>, merge: Set<string> };
type Grant = { acts: Wanted[], named: Named, elsewhere: boolean };
export type Here = { current: string, branches: Set<string>, remotes: Set<string> };

// What a word for one act also opens: a publish takes the commit under it, never another kind of act.
const OPENS: Readonly<Record<string, readonly Wanted[]>> = {
  commit: ['commit'], land: ['commit'], push: ['push', 'commit'], publish: ['push', 'release', 'merge', 'commit'], ship: ['push', 'release', 'merge', 'commit'],
  release: ['release', 'push', 'commit'], merge: ['merge'], delete: ['delete'], remove: ['delete'], deletion: ['delete'], pr: ['pr', 'push', 'commit'],
};
// the verbs a whole typed answer asks for on its own, with no question behind it
const OWN_WORD = /^(?:commit|push|publish|ship|release|land|pr)$/;
const SENDS = /^(?:push|publish|ship)$/;
const nameOf = (verb: string): string => (/\b(?:pr|pull request)$/.test(verb) ? 'pr' : verb.replace(/^force[- ]/, ''));
const verbOf = (part: string): string => nameOf((FIRST_VERB.exec(part)?.[0] || '').toLowerCase());
const partsOf = (phrase: string): string[] => phrase.toLowerCase().replace(TAGS_TOO, '').split(PHRASE_SPLIT);
const verbsOf = (phrase: string): string[] => partsOf(phrase).map(verbOf).filter(Boolean);
const opened = (verbs: readonly string[]): Wanted[] => verbs.flatMap((verb) => OPENS[verb] || []);
const flat = (text: string): string => straightText(text).replace(/\s+/g, ' ').trim();
const noNames = (): Named => ({ push: new Set(), remotes: new Set(), merge: new Set() });

// The request a whole answer or an option label makes, or '' where it is more than a request.
const requestOf = (text: string): string => BARE_REQUEST.exec(flat(bareLabel(text)))?.groups?.['phrase'] || '';

// What git says, in lower case unless `raw`, or '' where it cannot say; its timeout is the hook's.
function gitSays(ctx: UngatedCommitContext, args: string[], raw = false): string {
  try {
    const said = readGitText(ctx, args, { cwd: ctx.gitCwd }).trim();
    return raw ? said : said.toLowerCase();
  } catch (e) {
    if (ctx.gitTimedOut(e)) throw e;
    return '';
  }
}

// The value of one config key: '' where it is unset (git ends with 1), '?' where git cannot say.
function configOf(ctx: UngatedCommitContext, key: string): string {
  try { return readGitText(ctx, ['config', '--get', key], { cwd: ctx.gitCwd }).trim().toLowerCase(); } catch (e) {
    if (ctx.gitTimedOut(e)) throw e;
    return (e as { status?: number }).status === 1 ? '' : '?';
  }
}

// What stands here, in lower case: the current branch, every branch of this repository and its remotes, and the remotes.
// Where git cannot say, nothing stands, so a name no question can prove opens nothing.
function standing(ctx: UngatedCommitContext): Here {
  const current = gitSays(ctx, ['rev-parse', '--abbrev-ref', 'HEAD']);
  const refs = gitSays(ctx, ['for-each-ref', '--format=%(refname)', 'refs/heads', 'refs/remotes']).split('\n');
  return {
    current,
    branches: new Set([current, ...refs.map((ref) => ref.replace(/^refs\/(?:heads|remotes\/[^/]+)\//, ''))].filter(Boolean)),
    remotes: new Set(gitSays(ctx, ['remote']).split('\n').filter(Boolean)),
  };
}

// Where one part of a phrase sends its act, added to `out`; false where the word is nowhere that act can go. A publish goes
// 'to <remote>' or 'to <remote>/<branch>' alone, a push to a remote or a branch, every other act to a branch that stands.
function addTarget(out: Named, verb: string, prep: string, to: string, here: () => Here): boolean {
  if (prep === 'on' && to === 'this machine') return true;
  const at = to.indexOf('/');
  const remote = here().remotes.has(to) ? to : at > 0 && here().remotes.has(to.slice(0, at)) ? to.slice(0, at) : '';
  const branch = remote ? to.slice(remote.length + 1) : to;
  const stands = !!branch && here().branches.has(branch);
  if (verb === 'publish' || verb === 'ship') {
    if (prep !== 'to' || !remote || (branch && !stands)) return false;
  } else if (verb === 'push') {
    if (branch ? !stands : prep !== 'to') return false;
  } else if (verb === 'delete' || verb === 'remove') {
    return !!remote || stands;
  } else if (!stands || remote) return false;
  if (remote) out.remotes.add(remote);
  if (branch && SENDS.test(verb)) out.push.add(branch);
  if (branch && verb === 'merge') out.merge.add(branch);
  return true;
}

// The branches, remotes and pull request numbers the phrases and the words name, or false where a phrase holds a word
// where a branch or a remote would stand and it is neither.
function namesIn(phrases: readonly string[], said: string, here: () => Here): Named | false {
  const out = noNames();
  for (const part of phrases.flatMap(partsOf)) {
    const verb = verbOf(part);
    const pushed = PUSH_PART.exec(part)?.groups?.['name'];
    if (pushed) {
      if (!here().branches.has(pushed)) return false;
      out.push.add(pushed);
    }
    const merged = MERGE_PART.exec(part)?.groups;
    if (merged?.['name']) {
      if (!merged['into'] && !here().branches.has(merged['name'])) return false;
      for (const name of [merged['name'], merged['into']]) if (name) out.merge.add(name);
    }
    for (const { groups } of part.matchAll(TARGET)) {
      const { prep = '', to = '' } = groups || {};
      // a merge's 'into' is read just above
      if (!(verb === 'merge' && prep === 'into') && !addTarget(out, verb, prep, to.replace(/\.+$/, ''), here)) return false;
    }
  }
  for (const m of said.matchAll(PULL_NUMBER)) out.merge.add(`#${m[1]}`);
  return out;
}

// Is every word of the answer in its closed set, or for a request a branch, a remote or a pull request number the question names?
function closedWords(answer: string, question: string, here: () => Here): boolean {
  const asked = flat(question).toLowerCase();
  const numbers = new Set([...asked.matchAll(PULL_NUMBER)].map((m) => m[1] as string));
  const inQuestion = new Set(asked.split(/[^\w./#-]+/).map((word) => word.replace(/\.+$/, '')).filter(Boolean));
  const named = (word: string) => {
    if (numbers.size && (word === 'pr' || word === 'pull' || word === 'request' || numbers.has(word.replace(/^#/, '')))) return true;
    if (!inQuestion.has(word)) return false;
    const [first = '', ...rest] = word.split('/');
    return here().remotes.has(word) || here().branches.has(word) || (here().remotes.has(first) && here().branches.has(rest.join('/')));
  };
  const words = flat(bareLabel(answer)).toLowerCase().split(/[\s,;:!?"'()]+/).map((word) => word.replace(/^[.-]+|[.-]+$/g, '')).filter(Boolean);
  // a whole request may name its branch and its remote; any other answer is a yes, and a question back is none
  const request = !!requestOf(answer);
  return words.length > 0 && !answer.includes('?') && words.every((word) => (request ? ANSWER_WORDS.has(word) || named(word)
    : YES_WORDS.has(word) || (numbers.size > 0 && numbers.has(word.replace(/^#/, '')))));
}

// The remote a push with none written sends to, as git picks it for the branch as it is written; '?', which no question
// names, where git cannot say.
function ownRemote(ctx: UngatedCommitContext): string {
  const current = gitSays(ctx, ['rev-parse', '--abbrev-ref', 'HEAD'], true);
  return configOf(ctx, `branch.${current}.pushremote`) || configOf(ctx, 'remote.pushdefault') || configOf(ctx, `branch.${current}.remote`) || 'origin';
}

// One `git push` added to what the command does.
function addPush(ctx: UngatedCommitContext, command: Command, argv: readonly string[], here: () => Here): void {
  const words: string[] = [];
  const repos: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] as string;
    if (arg.startsWith('--repo=')) repos.push(arg.slice('--repo='.length));
    else if (arg === '--repo') repos.push(argv[++i] || '');
    else if (VALUE_FLAG.test(arg)) i++;
    else if (!arg.startsWith('-')) words.push(arg);
  }
  const [remote, ...specs] = words;
  const remotes = remote ? [...repos, remote] : repos;
  command.remotes.push(...(remotes.length ? remotes : [ownRemote(ctx)]).map((r) => r.toLowerCase()));
  const flagged = argv.some((a) => DELETE_FLAG.test(a));
  const gone = specs.filter((spec) => flagged || spec.startsWith(':'));
  const sent = specs.filter((spec) => !gone.includes(spec));
  command.deleted.push(...gone.map((spec) => spec.replace(/^:/, '').replace(/^refs\/(?:heads|tags)\//, '')));
  // a mirror or a prune deletes what it finds missing, and names none of it
  if (argv.some((a) => DELETING_FLAG.test(a))) command.deleted.push('*');
  command.force ||= argv.some((a) => FORCE_FLAG.test(a)) || sent.some((spec) => spec.startsWith('+'));
  command.all ||= argv.some((a) => EVERY_BRANCH_FLAG.test(a));
  command.tags ||= argv.some((a) => TAGS_FLAG.test(a)) || sent.some((spec) => spec.includes('refs/tags/'));
  // a flag the gate does not read, and a refspec whose two sides differ
  command.oddFlags.push(...argv.filter((a) => a.startsWith('-') && !KNOWN_PUSH_FLAG.test(a)));
  command.twoSided.push(...sent.filter((spec) => {
    const [from = '', to = from] = spec.replace(/^\+/, '').split(':').map((side) => side.replace(/^refs\/heads\//, ''));
    return from !== to && !/^head$/i.test(from);
  }));
  if (gone.length || argv.some((a) => DELETING_FLAG.test(a))) command.acts.push('delete');
  if (gone.length && gone.length === specs.length) return;
  command.acts.push('push');
  // the branch each refspec lands on; none written is the current one, unless the call sends tags or every branch
  if (argv.some((a) => EVERY_BRANCH_FLAG.test(a))) { command.push.push('*'); return; }
  const to = sent.length ? sent : argv.includes('--tags') ? [] : ['HEAD'];
  command.push.push(...to.map((spec) => (spec.replace(/^\+/, '').split(':').at(-1) as string).replace(/^refs\/heads\//, '').toLowerCase())
    .map((branch) => (branch === 'head' ? here().current : branch)));
}

// The merges of a pull request the call makes: its number ('#5'), else its branch ('@' is the current one), else '?', which
// no question names.
function forgeMerges(ctx: UngatedCommitContext, here: () => Here): string[] {
  return [ctx.publishMatch?.forge, ...ctx.chainedPublish].filter((act) => String(act?.concept).includes('merge'))
    .map((act) => (act?.change ? `#${act.change}` : act?.branch === '@' ? here().current : act?.branch?.toLowerCase() || '?'));
}

// The acts this command does, each of which needs a word of its own, and what each of them takes. A `git merge` takes its
// sources and the current branch.
function commandOf(ctx: UngatedCommitContext, gate: string | undefined, here: () => Here): Command {
  const gitMerge = ctx.calls.filter((c) => c.sub === 'merge').flatMap((c) => [...(c.argv || []).map(String).filter((a) => !a.startsWith('-')).map((a) => a.toLowerCase().replace(/^origin\//, '')), here().current]);
  const command: Command = { acts: [], deleted: [], push: [], remotes: [], merge: gitMerge, force: false, all: false, tags: false, oddFlags: [], twoSided: [], beside: [], line: ctx.command };
  if (gate !== PUSH_GATE) {
    if (!gitMerge.length || ctx.calls.some((c) => c.sub === 'commit')) command.acts.push('commit');
    if (gitMerge.length) command.acts.push('merge');
    return command;
  }
  for (const call of ctx.calls.filter((c: Call) => c.sub === 'push')) addPush(ctx, command, (call.argv || []).map(String), here);
  const forge = forgeMerges(ctx, here);
  command.merge.push(...forge);
  if (command.merge.length) command.acts.push('merge');
  if (ctx.createsPr) command.acts.push('pr');
  if (ctx.createsRelease) command.acts.push('release');
  command.beside = ctx.calls.filter((c) => !BESIDE_PUSH.test(String(c.sub)) || movesHead(c.sub, (c.argv || []).map(String))).map((c) => String(c.sub));
  command.acts = [...new Set(command.acts)];
  return command;
}

// The asked sentence, the last one that ends in '?', and whether the sentences before it leave it a permission question.
function askedSentence(question: string): { asked: string, plain: boolean } {
  const sentences = flat(question).split(/(?<=[.!?]) /);
  const at = sentences.findLastIndex((s) => /\?["')\]]*$/.test(s));
  return { asked: sentences[at] || '', plain: sentences.slice(0, Math.max(at, 0)).every((s) => s.endsWith('.') && !HANGING.test(s)) };
}

// The phrases the question asks permission with: its asked sentence in a closed shape, or the one option beside holds. A
// header names nothing.
function questionPhrases(q: AskedQuestion): string[] {
  const { asked, plain } = askedSentence(q.question);
  const out = plain ? PERMISSION_QUESTIONS.map((shape) => shape.exec(asked)?.groups?.['phrase'] || '') : [];
  const offers = q.options.filter((label) => !NO_PICK.test(flat(bareLabel(label))));
  if (offers.length === 1 && q.options.length > 1) out.push(requestOf(offers[0] as string));
  return out.filter(Boolean);
}

// Does the command's push or merge take another branch or remote than the one named, or move HEAD under a named push?
function goesElsewhere(named: Named, command: Command): boolean {
  const misses = (names: Set<string>, targets: readonly string[]) => names.size > 0 && targets.length > 0 && !targets.some((target) => names.has(target));
  return misses(named.push, command.push) || misses(named.merge, command.merge)
    || (named.remotes.size > 0 && !command.remotes.every((remote) => named.remotes.has(remote)))
    || (command.beside.length > 0 && (named.push.size > 0 || named.remotes.size > 0));
}

// The acts the answer to one question is a word for. A whole request names its own: a commit, a push and a pull request
// stand by themselves, a merge and a deletion only where the question asks too. A deletion names each branch it deletes.
function answerGrant(q: AskedQuestion, gate: string | undefined, command: Command, here: () => Here): Grant {
  // a picked label that names its act is judged by the pick readers; every other answer by the closed words
  const own = q.picked.includes(q.answer) && NAMES_ACT.test(q.answer);
  const answer = flat(q.answer);
  const request = verbsOf(requestOf(answer));
  const phrases = questionPhrases(q);
  const said = `${q.question} ${q.answer}`;
  const named = namesIn([...phrases, ...(own || request.length ? [requestOf(answer)] : [])], said, here);
  const elsewhere = !named || goesElsewhere(named, command);
  const none: Grant = { acts: [], named: noNames(), elsewhere };
  if (!named || (!own && !closedWords(q.answer, q.question, here))) return none;
  const { asked: sentence } = askedSentence(q.question);
  // a lone verb answers 'what next?', and no other question of choice
  if (LONE_VERBS.test(answer) && WH_QUESTION.test(sentence) && !NEXT_STEP.test(sentence)) return none;
  const asked = opened(phrases.flatMap(verbsOf));
  const wants = request.length && consentIn(q.answer, gate) ? request : [];
  const acts = wants.length
    ? [...opened(wants.filter((verb) => OWN_WORD.test(verb))), ...asked.filter((act) => wants.some((verb) => OPENS[verb]?.includes(act)))]
    : asked;
  const unsaid = unsaidOf(command, said);
  const pushHeld = command.oddFlags.length > 0 || command.twoSided.length > 0 || unsaid.force || unsaid.all || unsaid.tags;
  // a forge merge past its branch's rules, or in a repository the call writes, needs that said too
  const mergeHeld = unsaid.admin || !!unsaid.repo;
  const kept = acts.filter((act) => !(act === 'delete' && unsaid.deleted.length) && !(act === 'push' && (elsewhere || pushHeld)) && !(act === 'merge' && (elsewhere || mergeHeld)));
  return { acts: kept, named, elsewhere: elsewhere || pushHeld || mergeHeld };
}

// A deletion on a remote is a pick's only where the user said yes to a question that, with the label, says delete or remove
// and names the branch: each branch the command removes, and none where it removes branches it does not name.
function deletionSaid(asked: readonly AskedQuestion[], command: Command, here: () => Here): boolean {
  if (!command.acts.includes('delete')) return true;
  const yes = asked.filter((q) => {
    const answer = flat(bareLabel(q.answer));
    return q.picked.includes(q.answer) && !NO_PICK.test(answer) && !KEEP_PICK.test(answer) && (NAMES_ACT.test(q.answer) || closedWords(q.answer, q.question, here));
  }).map((q) => `${q.question} ${q.answer}`).filter((said) => DELETION_WORD.test(said));
  return command.deleted.every((branch) => branch !== '*' && yes.some((said) => !unsaidOf(command, said).deleted.includes(branch)));
}

// Is every branch the command's push or merge takes one the questions granting it named (or did one of them name none)?
function takes(grants: readonly Grant[], act: 'push' | 'merge', targets: readonly string[]): boolean {
  const own = grants.filter((grant) => grant.acts.includes(act));
  return own.some((grant) => !grant.named[act].size) || targets.every((target) => own.some((grant) => grant.named[act].has(target)));
}

// The held answer a refusal speaks of, the newest one `match` takes: null where none is held, '' where there is nothing to
// name (a commit), else what is missing and what to ask.
export function heldAnswer(ctx: UngatedCommitContext, answers: readonly Answer[], gate: string | undefined, match: (q: AskedQuestion, open: Answer & { texts: string[] }) => boolean): string | null {
  for (const a of [...answers].reverse()) {
    if (!a.user) continue;
    const open = openAnswer(ctx, a, gate);
    const q = (a.asked || []).find((one) => match(one, open));
    if (!q) continue;
    if (gate !== PUSH_GATE) return '';
    // a yes to a question about something else is told only the plain route: advice there would ask for a push nobody spoke of
    if (!NAMES_ACT.test(q.answer) && !questionPhrases(q).flatMap(verbsOf).some((verb) => verb !== 'commit')) return '';
    let found: Here | undefined;
    const here = () => (found ??= standing(ctx));
    const command = commandOf(ctx, gate, here);
    const said = `${q.question} ${q.answer}`;
    const named = namesIn([...questionPhrases(q), requestOf(flat(q.answer))].filter(Boolean), said, here);
    return askText(command, here(), said, !named || goesElsewhere(named, { ...command, beside: [] }));
  }
  return null;
}

// The answer as a consent reader may take it: the picks, and the other words where the answers of the call are between
// them a word for every act of the command. `texts` holds one entry per question, so no quote spans two answers.
export function openAnswer(ctx: UngatedCommitContext, a: Answer, gate: string | undefined): Answer & { texts: string[] } {
  let found: Here | undefined;
  const here = () => (found ??= standing(ctx));
  const command = commandOf(ctx, gate, here);
  const read = (a.asked || []).map((q) => ({ q, ...answerGrant(q, gate, command, here) }));
  const granted = new Set(read.flatMap((one) => one.acts));
  const covered = command.acts.every((act) => granted.has(act)) && (!command.acts.includes('push') || takes(read, 'push', command.push))
    && (!command.acts.includes('merge') || takes(read, 'merge', command.merge));
  // a call whose act no reader names (a merge by an MCP tool) takes a word for a push or a merge
  const wanted: readonly Wanted[] = command.acts.length ? command.acts : ['push', 'merge'];
  const deletes = deletionSaid(a.asked || [], command, here);
  const picks: Array<[string, string]> = [];
  const texts: string[] = [];
  for (const { q, acts, elsewhere } of read) {
    const own = (a.picks || []).filter(([question]) => question === q.question);
    // a picked label that names its act stands by itself, but not for a push or a merge that goes elsewhere than named
    const may = covered && acts.some((act) => wanted.includes(act)) ? own
      : own.filter(([, one]) => q.picked.includes(one) && NAMES_ACT.test(one) && !(elsewhere && NAMES_PUBLISH.test(one)));
    // a picked label opens no deletion the words do not say; a typed answer is held to its own grant above
    const kept = deletes ? may : may.filter(([, one]) => !q.picked.includes(one));
    picks.push(...kept);
    if (kept.length) texts.push(kept.length === own.length ? q.answer : kept.map(([, one]) => one).join(', '));
  }
  return { ...a, picks, labels: picks.map(([, one]) => straightText(one)), text: texts.join(', '), texts };
}
