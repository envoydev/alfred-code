// The force-push judge with plain values: the shared reader reads the command, and a stand-in answers what git and the disk would.
import assert from 'node:assert';
import test from 'node:test';
import { protectedPushRoute } from '../stack/hooks/guard-protected-force-push-judge.mts';
import type { RepoReads, ShellWrites } from '../stack/hooks/guard-protected-force-push-types.mts';
import { gitText, commandWords } from '../stack/hooks/shell-writes.mts';

const SHELL = { gitText, commandWords } as unknown as ShellWrites;
const CWD = '/work/repo';
// One checkout on `branch`, whose remote's default branch is `trunk`; every call of a read is counted.
function repoOn(branch: string | null)
{
    const asked: string[] = [];
    const repo: RepoReads = {
        currentBranch: () => { asked.push('current'); return branch; },
        previousBranch: () => { asked.push('previous'); return 'main'; },
        namesBranch: (_cwd, name) => { asked.push(`names ${name}`); return ['feature', 'main'].includes(name); },
        remoteDefault: () => { asked.push('default'); return 'trunk'; },
        checkoutOf: () => CWD,
    };
    return { asked, route: (command: string) => protectedPushRoute(command, CWD, SHELL, repo) };
}

const ROUTES: Array<[command: string, branch: string, route: string | null]> = [
    ['git push --force origin main', 'feature', 'refspec'],
    ['git push origin +main', 'feature', 'refspec'],
    ['git push origin :develop', 'feature', 'refspec'],
    ['git push -f origin HEAD', 'main', 'refspec'],
    ['git push -f origin trunk', 'feature', 'refspec'],
    ['git push --force', 'main', 'bare'],
    ['git push -f -o ci.skip origin', 'main', 'bare'],
    ['git push --mirror origin', 'feature', 'mirror-or-all'],
    ["git push -f origin 'refs/heads/*:refs/heads/*'", 'feature', 'wildcard'],
    ['git -c remote.origin.push=+HEAD:main push', 'feature', 'config-refspec'],
    ['git send-pack --force ../remote.git', 'feature', 'send-pack'],
    ['gh api -X DELETE repos/o/r/git/refs/heads/main', 'feature', 'gh-api'],
    ['gh repo sync --force', 'feature', 'gh-repo-sync'],
    ['git push --force', 'feature', null],
    ['git push -f origin feature', 'main', null],
    ['git push origin main', 'main', null],
];
for (const [command, branch, route] of ROUTES)
    test(`on ${branch}, \`${command}\` is ${route ?? 'let through'}`, () => assert.strictEqual(repoOn(branch).route(command), route));

test('the branch HEAD names is the one the command switched to', () =>
{
    assert.strictEqual(repoOn('feature').route('git switch main && git push --force'), 'bare');
    assert.strictEqual(repoOn('main').route('git checkout feature && git push --force'), null);
    assert.strictEqual(repoOn('feature').route('git checkout - && git push --force'), 'bare');
    assert.strictEqual(repoOn('main').route('git checkout notes.txt && git push --force'), 'bare', 'a path moves nothing');
});

test('a rename or a symbolic-ref that moves HEAD onto a protected branch is one the push names', () =>
{
    for (const command of [
        'git symbolic-ref HEAD refs/heads/main && git push -f',
        'git symbolic-ref -q HEAD refs/heads/main && git push -f origin HEAD',
        'git symbolic-ref -m why HEAD refs/heads/develop; git push --force',
        'git branch -M main && git push -f',
        'git branch -m main && git push --force-with-lease',
        'git branch --move --force feature main && git push -f',
    ]) assert.strictEqual(repoOn('feature').route(command) !== null, true, command);
    for (const command of [
        'git symbolic-ref HEAD && git push -f',
        'git symbolic-ref HEAD refs/heads/feature && git push -f',
        'git branch -M other main && git push -f',
        'git branch -M spare && git push -f',
        'git branch -c main && git push -f',
        'git branch main && git push -f',
        'git push -f && git branch -M main',
    ]) assert.strictEqual(repoOn('feature').route(command), null, command);
    // a move away from a protected branch is left as it was read before
    assert.strictEqual(repoOn('main').route('git branch -m main old && git push -f'), 'bare');
});

test('a branch held in a variable is read as its value', () =>
{
    assert.strictEqual(repoOn('feature').route('b=main; git push -f origin "$b"'), 'refspec');
    assert.strictEqual(repoOn('main').route('b=feature; git push -f origin "$b"'), null);
});

test('a push that forces and deletes nothing asks git nothing', () =>
{
    const { asked, route } = repoOn('main');
    assert.strictEqual(route('git push origin HEAD'), null);
    assert.strictEqual(route('git push'), null);
    assert.deepStrictEqual(asked, []);
});
