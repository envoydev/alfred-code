// guard-ungated-commit-free-ask.mts - what an answered ask leaves unsaid of the command, and what a refusal tells the run to
// ask instead: the question written so that guard-ungated-commit-free.mts takes its marked pick.
// What the hook is for: see guard-ungated-commit-command.mts.
import { ADMIN_MERGE, DELETION_WORD, MERGE_REPO, PUSH_ALL, PUSH_PART } from './guard-ungated-commit-free-constants.mts';
import type { Command, Here } from './guard-ungated-commit-free.mts';

/** What the command does beyond the words of a question and its answer. */
export type Unsaid = { deleted: string[], force: boolean, all: boolean, tags: boolean, admin: boolean, repo: string };

const RETRY = "Asking the same question again is refused again; the user's own typed request for exactly this in the chat is read without these checks.";

export function unsaidOf(command: Command, said: string): Unsaid {
  const lacks = (need: boolean, word: RegExp) => need && !word.test(said);
  const names = (branch: string) => new RegExp(`(?<![\\w./-])(?:origin/)?${branch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w-]|[./]\\w)`).test(said);
  const repo = MERGE_REPO.exec(command.line)?.[1] || '';
  return {
    deleted: command.deleted.filter((branch) => !names(branch)),
    force: lacks(command.force, /\bforce/i), all: lacks(command.all, PUSH_ALL), tags: lacks(command.tags, /\btags?\b/i),
    admin: lacks(ADMIN_MERGE.test(command.line), /\badmin\b/i),
    repo: repo && !said.toLowerCase().includes(repo.toLowerCase()) ? repo : '',
  };
}

// a long flag cut short still says which question the push needs, once written in full
const meant = (command: Command, ...flags: string[]): boolean => command.oddFlags.some((odd) => odd.startsWith('--') && flags.some((flag) => flag.startsWith(odd.split('=')[0] as string)));

// The question that names everything the command does, with the pick to offer first; '' where one question cannot hold it.
function questionFor(command: Command, here: Here): { question: string, label: string } | null {
  const force = command.force || meant(command, '--force-with-lease', '--force-if-includes');
  const all = command.all || meant(command, '--all', '--branches');
  const tagged = command.tags || meant(command, '--tags', '--follow-tags');
  const parts: Array<[string, string]> = [];
  if (command.acts.includes('push')) {
    const [only = ''] = command.push.length === 1 && !all ? command.push : [];
    const branch = here.branches.has(only) && PUSH_PART.exec(`push ${only}`)?.groups?.['name'] === only ? only : '';
    const tagsAlone = tagged && command.push.every((target) => target.startsWith('refs/tags/'));
    const object = all ? ' all branches' : branch ? ` ${branch}` : tagsAlone ? ' the tags' : '';
    const [remote = '', ...others] = [...new Set(command.remotes)];
    const to = !others.length && here.remotes.has(remote) ? ` to ${remote}` : '';
    const tags = tagged && object !== ' the tags' ? ' with the tags' : '';
    parts.push([`${force ? 'force-push' : 'push'}${object}${to}${tags}`, 'Push']);
  }
  if (command.acts.includes('delete')) {
    // one branch is named with its remote; two are not, since the reader takes no target after a list
    const [remote = '', ...others] = [...new Set(command.remotes)];
    const [branch = '', ...more] = command.deleted;
    const far = !more.length && !others.length && here.remotes.has(remote);
    parts.push([far ? `delete ${branch} on ${remote}` : `delete the branch ${command.deleted.join(' and ')}`, 'Push']);
  }
  if (command.acts.includes('merge')) {
    const number = command.merge.find((merge) => merge.startsWith('#'));
    parts.push([number ? `merge pull request ${number.slice(1)}` : 'merge the pull request', 'Merge']);
  }
  if (command.acts.includes('pr')) parts.push(['open a pull request', 'Open the pull request']);
  if (command.acts.includes('release')) parts.push(['release', 'Release']);
  if (!parts.length || parts.length > 2) return null;
  const phrase = parts.map(([text]) => text).join(' and ');
  const repo = MERGE_REPO.exec(command.line)?.[1];
  const context = `${ADMIN_MERGE.test(command.line) ? 'It needs admin. ' : ''}${repo ? `It lives in ${repo}. ` : ''}`;
  return { question: `${context}${phrase.charAt(0).toUpperCase()}${phrase.slice(1)}?`, label: `${parts[0]?.[1]} (Recommended)` };
}

// Why a yes to a question does not open this push, and what opens it.
export function askText(command: Command, here: Here, said: string, elsewhere: boolean): string {
  if (command.twoSided.length) {
    return `the push holds a refspec with two sides (${command.twoSided.join(', ')}), which no question opens: push the branch under its own name, or ask the user for a typed message that names both. ${RETRY}`;
  }
  if (command.deleted.includes('*')) return `--mirror and --prune delete branches they do not name, which no question opens: push and delete each branch by its name. ${RETRY}`;
  const unsaid = unsaidOf(command, said);
  const missing = [
    command.oddFlags.length ? `the flag ${command.oddFlags.join(', ')}, which the gate does not read` : '',
    command.beside.length ? `another git call runs beside the push (git ${command.beside.join(', git ')})` : '',
    unsaid.deleted.length ? `the branch the deletion removes (${unsaid.deleted.join(', ')})` : '',
    command.acts.includes('delete') && !unsaid.deleted.length && !DELETION_WORD.test(said) ? "the word 'delete' or 'remove'" : '',
    unsaid.force ? 'the forced push' : '', unsaid.all ? "'push all branches'" : '', unsaid.tags ? 'the tags' : '',
    !elsewhere ? '' : command.merge.some((merge) => merge.startsWith('#')) ? 'the pull request number it merges' : 'the branch or the remote it goes to',
    unsaid.admin ? "'admin'" : '', unsaid.repo ? `the repository '${unsaid.repo}'` : '',
  ].filter(Boolean).join('; ') || 'a question that asks permission for this act';
  const steps = [
    command.oddFlags.length ? 'Write the flag in full, as git documents it. ' : '',
    command.beside.length ? 'Run the other git call on its own first and send the push alone. ' : '',
  ].join('');
  const ask = questionFor(command, here);
  const then = ask ? `Ask with AskUserQuestion, the question written as "${ask.question}" and '${ask.label}' first.` : 'Send each act as a call of its own and ask for each.';
  return `missing: ${missing}. ${steps}${then} ${RETRY}`;
}
