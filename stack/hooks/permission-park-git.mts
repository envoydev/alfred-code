// The git flags and branch names the permission-park lists judge, apart from the shell reader so the run book filter can use them.
import { GIT_ABBREV_MIN, GIT_BAD_FLAGS } from './permission-park-constants.mts';
import { WIP_BRANCH_RE } from './plan-status-constants.mts';

// Git takes an unambiguous prefix of a long flag, so `--out` and `--ext` count as the flags they abbreviate.
export const badGitFlag = (flag: string): boolean => GIT_BAD_FLAGS.some((bad) =>
{
    const name = flag.split('=')[0] as string;
    return name === bad || (name.startsWith('--') && name.length - 2 >= GIT_ABBREV_MIN && bad.startsWith(name));
});

// A wip branch name: the stack's shape, no `..`, no part ending in `.lock`.
export const wipName = (name: string): boolean => WIP_BRANCH_RE.test(name) && !name.includes('..') && name.split('/').every((s) => !s.endsWith('.lock'));
