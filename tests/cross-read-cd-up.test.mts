// A `cd ..` back up from a folder the guard does not know moves the shell and reads nothing, so it is no read outside
// the workspace - and the read ask says that `/add-dir` leaves this guard closed.
import test from 'node:test';
import assert from 'node:assert';
import path from 'node:path';
import { isolateHookSuite, blockText } from '../scripts/hook-test-env.mts';
import { asks, bash, passes, read, withFixture } from './cross-read-fixture.mts';
isolateHookSuite({ ownTmp: true });

test('a cd back up from an unknown folder is no read outside', withFixture((fx) => {
  for (const command of ['for r in api web; do cd $r; ls; cd ..; done', 'cd $r; cd ../; ls']) passes(fx, bash(command), {}, command);
}));

test('pin: a cd up from a known folder, and every read past the workspace, still asks', withFixture((fx) => {
  // `../other-app` from the project and `../../other-app` from it: both hold the file the commands name
  fx.put('work/other-app/notes.md');
  fx.put('other-app/notes.md');
  for (const command of [
    'cd ..; ls',
    'cd $X; ls ..',
    'cd $X; cd ../../other-app; cat notes.md',
    'cd $X; cd ..; cat ../other-app/notes.md',
    'cat ../../other-app/notes.md',
  ]) {
    asks(fx, bash(command), {}, command);
  }
}));

test('a step back out of a cd into a plain variable passes, with nothing but quiet commands after it', withFixture((fx) => {
  for (const command of [
    'for r in api web; do (cd $r; npm test); done',
    'for r in api web; do cd $r; npm test; cd ..; done',
    'for r in api web; do cd "$r"; cd ..; echo "done one"; pwd; ls -la; done',
    'cd $a; cd ..; cd ${b}; cd ..; true',
  ]) passes(fx, bash(command), {}, command);
}));

test('every other cd up from an unknown folder keeps the ask', withFixture((fx) => {
  fx.put('work/other-app/notes.md');
  for (const command of [
    'cd $X && cd .. && rm -rf other-app',
    'cd "$CLAUDE_PROJECT_DIR" && cd .. && rm -rf other-app',
    'cd "$CLAUDE_PROJECT_DIR"; cd ..; echo x > other-app/notes.md',
    'cd $X; cd ..; cd other-app; git commit -am x',
    "cd $X; cd ..; sed -i '' s/a/b/ other-app/notes.md",
    'cd "$PWD"; cd ..; cat other-app/notes.md',
    'cd -; cd ..; rm -rf other-app',
    'D=src; cd $D; cd ..; cd ..; ls',
    // no earlier cd for this `..`, a variable the line reads or loops over a way out, an operand, a redirect, a subshell's cd
    'cd $r; cd ..; cd ..; ls',
    'cd $r; cd sub; cd ..; ls',
    'read r; cd $r; cd ..; ls',
    'for r in ..; do cd $r; cd ..; ls; done',
    'cd $r; cd ..; ls "other-app"',
    'cd $r; cd ..; echo *',
    'cd $r; cd ..; ls > out.txt',
    'cd $r; cd ..; ls | xargs cat',
    'cd $a; (cd $b); cd ..; cd ..; ls',
    'cd $r; cd ..; cd $s; ls',
    'cd "$OLDPWD"; cd ..; ls',
    'cd "$HOME"; cd ..; ls',
  ]) asks(fx, bash(command), {}, command);
}));

test('a ${X:=..} or ${X=..} gives X a value, so its cd is no cd into a plain variable', withFixture((fx) => {
  for (const command of [
    'eval "X=.."; cd $X; cd ..; ls',
    ': ${r:=..}; cd $r; cd ..; ls',
    ': ${r=..}; cd $r; cd ..; ls',
    'echo "${r:=..}"; cd "$r"; cd ..; ls',
  ]) asks(fx, bash(command), {}, command);
  passes(fx, bash(': ${r:-..}; cd $r; cd ..; ls'), {}, 'a default that assigns nothing');
}));

test('an echo of plain words after the step back reads nothing', withFixture((fx) => {
  for (const command of [
    'for r in a b; do cd $r; ls; cd ..; done; echo finished',
    'cd $r; cd ..; printf done',
  ]) passes(fx, bash(command), {}, command);
  for (const end of ['npm run lint', 'git status', 'echo $X', 'echo *', 'echo a > out.txt', 'echo $(cat out.txt)', 'echo {a,b}']) {
    asks(fx, bash(`for r in a b; do cd $r; ls; cd ..; done; ${end}`), {}, end);
  }
}));

test('the read ask says that /add-dir does not open this guard', withFixture((fx) => {
  assert.match(blockText(asks(fx, read(fx.other), {}, 'a sibling project')), /`\/add-dir` does not open this guard/);
}));

// A folder the command names itself (`L=<folder>; cd "$L/sub"`) is not followed: a later `cd ..` is read from the project
// folder, so it asks, as on v3.28.0. Each way past a reading that did follow it stays here as a row.
test('a cd up after a cd into a folder the command named asks, as on v3.28.0', withFixture((fx) => {
  fx.put('work/proj/scripts/a.txt');
  fx.put('work/other-app/notes.md');
  const [proj, other] = [fx.proj, fx.at('work', 'other-app')];
  const step = `L="${proj}"; cd "$L/scripts";`;
  for (const command of [
    'L="$PWD"; cd "$L/scripts"; ls; cd ..; ls',
    `${step} cd ..; ls`, `${step} cd ..; git status`, `${step} cd ..; npm test`,
    `L="${other}"; cd "$L/a"; cd ..; cat notes.md`, `L="${proj}"; false && cd "$L/scripts"; cd ..; ls`,
    ...[
      'cat ../other-app/notes.md', 'echo x > ../other-app/notes.md', 'rm -rf ../other-app', 'C=cd; $C ..; echo x > other-app/f', 'noglob cd ..; touch other-app/f',
      `env -C ${other} touch f`, `GIT_DIR=${other}/.git git checkout .`, 'ls | xargs rm', `ln -s ${other} lk; echo x > lk/f`, "bash -c 'cd ..; echo x > other-app/f'",
      `npx rm -rf ${other}`, 'bash scripts/up2.sh',
    ].map((after) => `${step} cd ..; ${after}`),
    `${step.replace(';', ' &&')} npm start &\nsleep 3\ncd ..; rm -rf other-app`,
    `L="${proj}"; export "L=${other}"; cd "$L/scripts"; cd ..; rm -rf x`,
    `L="${proj}"; rm -rf scripts; cd "$L/scripts"; cd ..; ls`,
    `_="${proj}"; ls x; cd "$_/scripts"; cd ..; ls`,
  ]) asks(fx, bash(command), {}, command);
}));

test('the two recorded shapes of a named folder ask, as on v3.28.0', { skip: process.platform === 'win32' }, withFixture((fx) => {
  const s = path.join(fx.tmp, 'r');
  const first = `S=${s}; mkdir -p $S; L="/usr"; cd "$L/share"\nsed "s/a/b/" f.py > $S/f.py; diff -q f.py $S/f.py >/dev/null && echo same\n`
    + '(cd $S && "$L/venv/bin/python" -B t.py 2>&1 | grep -E "^ok" | tail -2); rm -rf $S\ncd ..; venv/bin/python -B scripts/t.py 2>&1 | grep -c "^ok"';
  const second = `P=.alfred/docs/work/plans/x; L="/usr"; (cd "$L/share" && ls a.py b.py; grep -n "^def t(" a.py; cd ..; ls state/a.csv)\n`
    + `python3 - $P/x.md <<'E'\nif (open(1)):\nE`;
  asks(fx, bash(first), {}, 'first');
  asks(fx, bash(second), {}, 'second');
}));
