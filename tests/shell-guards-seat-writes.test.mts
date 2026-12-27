// shell-guards suite, part 'seat-writes' - the setup the parts share is in shell-guards-fixture.mts.
import assert from 'node:assert';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { blockText, verdictOf } from '../scripts/hook-test-env.mts';
import { HOOKS, DISPATCH, TMP, git, project, run, bashPayload, ledgerRows, r, own, ZSH } from './shell-guards-fixture.mts';

// Audit 2026-10-20 A-T1: a read-only seat carries Bash, and a verifier's `git reset -q` unstaged a user's `git rm` (audit
// 2026-10-10). The dispatcher's own check denies such a seat - by the payload's agent_type, bare or house-prefixed - a
// file write outside the OS temp dirs and any git call that moves the index, the tree, a ref or a stash; a read, a build,
// a scratch write and every writing seat pass.
test('A-T1: a read-only seat may not write through the shell; a writing seat, the main session and a scratch write may', () => {
  const dir = project('seat-');
  const scratch = fs.realpathSync(fs.mkdtempSync(path.join(TMP, 'seat-tmp-')));
  const fire = (command: string, agent_type?: string, tool = 'Bash') => spawnSync(process.execPath, [DISPATCH], {
    input: JSON.stringify({ tool_name: tool, tool_input: { command }, session_id: 'seat', cwd: dir, ...(agent_type ? { agent_id: 'a1', agent_type } : {}) }),
    encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: dir, TMPDIR: scratch, TEMP: scratch, TMP: scratch },
  });
  for (const seat of ['alfred-code:aspnet-verifier', 'wpf-solution-designer', 'code-quality-analyzer', 'integration-reviewer', 'security-auditor',
    'evidence-gatherer', 'alfred-code:issue-diagnoser-ci']) {
    for (const c of ['git reset -q', 'git restore --staged a.txt', 'git checkout -- a.txt', 'git stash', 'git rm --cached a.txt', 'git add .',
      'git commit -m x', 'git switch main', 'git clean -fd', 'echo x > notes.txt', 'sed -i s/a/b/ a.txt', 'cp a.txt b.txt', 'rm a.txt']) {
      const r = fire(c, seat);
      // the seat rule asks where a person can answer (guards ask, D1), and so does the commit gate
      assert.equal(verdictOf(r), 'ask', `${seat}: ${c} must block`);
      assert.match(blockText(r), /read-only seat/, `${seat}: ${c} names the seat rule`);
    }
  }
  const verifier = 'alfred-code:web-angular-verifier';
  const denied = fire('git reset -q', verifier);
  assert.match(blockText(denied), /read-only seat/);
  assert.match(blockText(denied), /report/, 'the denial routes the change to the report');
  for (const c of ['git status', 'git diff', 'git stash list', 'git clean -n', 'git log -p -1', 'npm test', `echo x > ${path.join(scratch, 'out.txt')}`,
    'echo x > /dev/null', 'out=$(mktemp); echo x > "$out"']) {
    assert.equal(verdictOf(fire(c, verifier)), 0, `${verifier}: ${c} must pass`);
  }
  assert.equal(verdictOf(fire('Set-Content -Path notes.txt -Value x', verifier, 'PowerShell')), 'ask', 'PowerShell: a write cmdlet');
  const passes: [string, string | undefined][] = [['git reset -q', 'alfred-code:aspnet-implementer'], ['echo x > notes.txt', undefined], ['git add .', 'dotnet-build-error-resolver'],
    ['git reset -q', 'other-plugin:aspnet-verifier']];
  for (const [c, a] of passes) {
    assert.equal(verdictOf(fire(c, a)), 0, `${a || 'the main session'}: ${c} must pass`);
  }
  // a project that itself lives in a temp dir is never scratch (the gate's Linux leg: /tmp held the project, and every
  // write in it passed as a temp-dir write)
  const inTmp = fs.realpathSync(fs.mkdtempSync(path.join(scratch, 'proj-')));
  const fireIn = (command: string) => spawnSync(process.execPath, [DISPATCH], {
    input: JSON.stringify({ tool_name: 'Bash', tool_input: { command }, session_id: 'seat', cwd: inTmp, agent_id: 'a1', agent_type: verifier }),
    encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: inTmp, TMPDIR: scratch, TEMP: scratch, TMP: scratch },
  });
  assert.equal(verdictOf(fireIn('echo x > notes.txt')), 'ask', 'a write into a project under the temp dir is the seat\'s write');
  const beside = fireIn(`echo x > ${path.join(scratch, 'out2.txt')}`);
  assert.doesNotMatch(blockText(beside), /read-only seat/, `a scratch write beside that project is no seat write: ${blockText(beside).slice(0, 200)}`);
});
// Audit 2026-10-21 agents T1-2 / A-Q2: `git bisect` moves HEAD and the tree, so a read-only seat's bisect in the shared
// checkout is a write; its log / visualize / terms read. A git call whose directory is a clone of its own under the OS
// temp dir (a `.git` directory there, never a `.git` file that may point back at the project's repository) is scratch,
// so the seat can bisect or reproduce there.
test('agents T1-2: a read-only seat may not bisect the project; a bisect read and a scratch clone may', () => {
  const dir = project('seat-bisect-');
  const scratch = fs.realpathSync(fs.mkdtempSync(path.join(TMP, 'seat-bisect-tmp-')));
  const seat = 'alfred-code:issue-diagnoser-runtime';
  const fire = (command: string, cwd = dir) => spawnSync(process.execPath, [DISPATCH], {
    input: JSON.stringify({ tool_name: 'Bash', tool_input: { command }, session_id: 'seat', cwd, agent_id: 'a1', agent_type: seat }),
    encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: dir, TMPDIR: scratch, TEMP: scratch, TMP: scratch },
  });
  for (const c of ['git bisect start', 'git bisect good HEAD~1', 'git bisect bad', 'git bisect reset', 'git bisect run npm test',
    'git bisect skip', 'git bisect replay log.txt']) {
    assert.equal(verdictOf(fire(c)), 'ask', `${c} in the project must block`);
  }
  for (const c of ['git bisect log', 'git bisect visualize', 'git bisect view', 'git bisect terms']) {
    assert.equal(verdictOf(fire(c)), 0, `${c} reads`);
  }
  const clone = path.join(scratch, 'clone');
  git(scratch, 'clone', '-q', dir, clone);
  for (const c of [`git -C ${clone} bisect start`, `cd ${clone} && git bisect run npm test`, `git -C ${clone} checkout -q HEAD~0`]) {
    assert.equal(verdictOf(fire(c)), 0, `${c} works in a scratch clone`);
  }
  assert.equal(verdictOf(fire('git bisect start', clone)), 0, 'a seat whose cwd is the scratch clone');
  // a worktree of the project under the temp dir shares its refs: a `.git` file is never scratch
  const wt = path.join(scratch, 'wt');
  git(dir, 'worktree', 'add', '-q', '--detach', wt);
  assert.equal(verdictOf(fire(`git -C ${wt} bisect start`)), 'ask', 'a worktree of the project is the project');
  assert.equal(verdictOf(fire(`git -C ${wt} commit -m x`)), 'ask', 'a commit in a worktree of the project');
  assert.equal(verdictOf(fire(`git -C ${path.join(dir, '.claude')} bisect start`)), 'ask', 'a subdirectory of the project');
});
// hooks audit 2026-12-25 B13-1, B13-2: the review skills send a seat to `git symbolic-ref` for the default branch, and the
// denial itself names a dry run as the read form.
test('a read-only seat may run the read form of a git verb that writes', () => {
  const dir = project('seat-reads-');
  const fire = (command: string) => verdictOf(run(DISPATCH, { ...bashPayload(command, dir), agent_id: 'a1', agent_type: 'alfred-code:security-auditor' }, { cwd: dir, env: { CLAUDE_PROJECT_DIR: dir } }));
  for (const c of ['git symbolic-ref --short refs/remotes/origin/HEAD', 'git symbolic-ref -q HEAD', 'git notes', 'git notes show HEAD', 'git notes --ref=review list', 'git notes --ref review show',
    'git replace', 'git replace -l', 'git prune -n', 'git worktree prune --dry-run', 'git add -n .', 'git add -A --dry-run', 'git commit --dry-run', 'git commit -a --dry-run', 'git rm -n a.txt',
    'git rm -rn .', 'git mv -n a.txt z.txt', 'git push --dry-run', 'git push -n origin feature', 'git rebase --show-current-patch', 'git am --show-current-patch=diff', 'git checkout --help', 'git reset -h'])
    assert.equal(fire(c), 0, `${c} reads`);
  for (const c of ['git symbolic-ref HEAD refs/heads/x', 'git symbolic-ref -d HEAD', 'git symbolic-ref --delete HEAD', 'git symbolic-ref -m why HEAD refs/heads/x', 'git notes add -m x', 'git notes --ref=review add -m x',
    'git notes --ref show add -m x', 'git replace a b', 'git replace -d a', 'git prune', 'git worktree prune', 'git worktree add -n ../x', 'git commit -n -m x', 'git commit -m --dry-run', 'git commit -am --dry-run',
    'git push -o --dry-run', 'git push --dry-run --no-dry-run', 'git commit --dry-run --no-dry -m x', 'git push -n $EXTRA', 'git push -n {--no-dry-run,origin}', 'git push -n --exec=./run.sh', 'git symbolic-ref $EXTRA', 'git symbolic-ref {HEAD,refs/heads/x}', 'git add -n $EXTRA', 'git add -- -n', 'git merge -n feature', 'git reset -h HEAD', 'git rebase --abort', 'git stash'])
    assert.equal(fire(c), 'ask', `${c} writes`);
  // git clean takes the last of -n, --dry-run and --no-dry-run, cut short too, and -e eats the rest of its cluster or the next word
  for (const c of ['git clean -nfd --no-dry-run', 'git clean -fd -en', 'git clean -f -e -n', 'git clean -f --exclude -n', 'git clean --dry-run --no-dry-run -f',
    'git clean -n --no-d -f', 'git clean -n $EXTRA', 'git clean -n {--no-dry-run,-f}', 'git clean -f -n -e $EXTRA', 'git clean -fn *.log --no-dry-run',
    'git clean -n `cat flag`'])
    assert.equal(fire(c), 'ask', `${c} writes`);
  for (const c of ['git add -n --no-d .', 'git rm -n --no-d a.txt', 'git mv -n --no-d a.txt z.txt', 'git prune -n --no-d', 'cat f | xargs git rm -n', 'ls | xargs git add -n',
    'ls | parallel git push -n', 'ls | xargs git clean -n -f', 'ls | parallel git clean -n'])
    assert.equal(fire(c), 'ask', `${c} writes`);
  for (const c of ['git clean -fn *.log','git clean -fdn src/*', "git clean -n '*.tmp'", 'git clean -fn a?.[ch]'])
    assert.equal(fire(c), 0, `${c} reads`);
  for (const c of ['git clean -n', 'git clean -nd', 'git clean -fdn', 'git clean --dry-run', 'git clean -f --dry', 'git clean -n -e x', 'git clean -fnex',
    'git clean --no-dry-run --dry-run', "git clean -n -e '*.env'", 'git clean -n -- "$dir"'])
    assert.equal(fire(c), 0, `${c} reads`);
});
// audit 2026-10-21 H5: the `[[ ]]` / `(( ))` scan ran a lazy match from every opener to the end of the text when no
// closer followed - 64 / 105 / 260 ms at 10K / 20K / 40K openers, past the 100 s dispatcher budget near 400K (and
// `onFailure: block` then blocks the call). With no closer in the text there is no test to find.
test('audit 2026-10-21 H5: the zsh test scan stays linear when the openers have no closer', () => {
  const dir = project('h5-');
  const t = process.hrtime.bigint();
  const r = own(dir, `echo "a${'('.repeat(320000)}b"`, ZSH);
  const ms = Number(process.hrtime.bigint() - t) / 1e6;
  assert.ok(ms < 3000, `320,000 openers judged in ${Math.round(ms)}ms`);
  assert.notEqual(r.status, null, 'the dispatcher finished');
  assert.equal(own(dir, '(( 1 == 1 )) && [[ $a == b ]] && echo y', ZSH).command, null, 'a closed test is still left as written');
});
// audit 2026-10-30 HK-01 (BLOCKER): the sanctioned runner `node <guard> --with-sensitive -- "<command line>"` ran its line
// through a shell no guard read - `rm -rf ~`, a force push to main, `cat .env`, a write outside the project and an ungated
// commit all passed. The line is a carried script now: every guard judges it, the masked legitimate use still runs.
test('audit 2026-10-30 HK-01: the --with-sensitive runner carries its command line to every shell guard', () => {
  const dir = project('hk01-');
  fs.writeFileSync(path.join(dir, '.env'), 'API_KEY=sk-live-abcdef1234567890abcdef12\n');
  const other = fs.realpathSync(fs.mkdtempSync(path.join(TMP, 'hk01-other-')));
  const runner = (line: string) => `node "${path.join(HOOKS, 'guard-secret-value.js')}" --with-sensitive -- ${line}`;
  const fire = (command: string) => run(DISPATCH, bashPayload(command, dir), { env: { CLAUDE_PROJECT_DIR: dir } });
  const blocked = (command: string, why: string, re?: RegExp) => {
    const r = fire(command);
    assert.strictEqual(verdictOf(r), 'ask', `${why}: ${command} -> ${verdictOf(r)}\n${r.stderr}${r.stdout}`);
    if (re) assert.match(`${r.stderr}${r.stdout}`, re, why);
  };
  blocked(runner('"rm -rf ~"'), 'a recursive rm of home', /recursive rm/);
  blocked(runner('rm -rf ~'), 'the argv form: several words are one command line');
  blocked(runner("'rm -rf ~'"), 'a single-quoted line');
  blocked(runner('"git push --force origin main"'), 'a force push to main');
  // swap 1: this payload names no transcript, so the secret guard's core reads the carried line and refuses the name
  blocked(runner('"cat .env"'), 'a raw credential file read: refused by name where no masker runs', /--presence/);
  // the read guard keeps a reader of its own, so the dispatcher judges the runner's line with it and writes the runner's row
  fs.writeFileSync(path.join(dir, 'big.ts'), 'const a = 1;\n'.repeat(500));
  blocked(runner('"cat big.ts"'), 'a whole-file dump inside the runner', /with-sensitive/);
  blocked(runner(`"echo x > ${other}/f.txt"`), 'a write outside the project');
  blocked(runner('"git commit -am x"'), 'an ungated commit');
  blocked(`bash -c '${runner('"rm -rf ~"')}'`, 'a runner inside a carried script');
  blocked(`node ${path.join(HOOKS, 'guard-secret-value.js')} --with-sensitive 'rm -rf ~'`, 'no `--` before the line');
  // the legitimate, masked use still runs
  for (const ok of ['"npm run deploy"', '\'curl -s -H "Authorization: Bearer $API_KEY" https://api.example.invalid/x\'', '"node scripts/deploy.js --env prod"', 'psql "$DATABASE_URL" -c "select 1"']) {
    const r = fire(runner(ok));
    assert.equal(r.status, 0, `${ok} runs: ${r.stderr}${r.stdout}`);
    assert.ok(!/permissionDecision":"deny/.test(r.stdout), `${ok} is not denied`);
  }
  const rows = ledgerRows(dir).filter((r) => r.detail && r.detail.branch === 'sensitive-runner');
  assert.ok(rows.length >= 1, 'the runner block writes its own ledger row');
});
