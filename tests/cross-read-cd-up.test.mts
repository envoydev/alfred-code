// A `cd ..` back up from a folder the guard does not know moves the shell and reads nothing, so it is no read outside
// the workspace - and the read ask says that `/add-dir` leaves this guard closed.
import test from 'node:test';
import assert from 'node:assert';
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

// The project with a `scripts` folder, and another project beside it.
const named = (fx: Parameters<Parameters<typeof withFixture>[0]>[0]) => {
  fx.put('work/proj/scripts/a.txt');
  fx.put('work/proj/package.json', '{}');
  fx.put('work/proj/my lab/scripts/a.txt');
  fx.put('work/other-app/notes.md');
  fx.put('work/other-app/a/x');
  return { proj: fx.proj, other: fx.at('work', 'other-app') };
};

test('a step back up from a folder the command named is read from where it stands', withFixture((fx) => {
  const { proj } = named(fx);
  for (const command of [
    'L="$PWD"; cd "$L/scripts"; ls; cd ..; ls',
    'L=$PWD; cd $L/scripts; cd ..; ls my\\ lab',
    `L="${proj}"; cd "$L/scripts" && cat a.txt; cd ..; cat package.json`,
    `L='${proj}/my lab'\ncd "\${L}/scripts"\nls\ncd ..\nls scripts`,
  ]) passes(fx, bash(command), {}, command);
}));

test('a named folder that is another project still asks, and so does what is read past the project after the step', withFixture((fx) => {
  const { proj, other } = named(fx);
  const first = `L="${other}"; cd "$L/a"; cd ..; cat notes.md`;
  assert.match(blockText(asks(fx, bash(first), {}, first)), /other-app/);
  for (const command of [
    `L="${proj}"; cd "$L/scripts"; cd ..; cat ../other-app/notes.md`,
    `L="${proj}"; cd "$L/scripts"; cd ..; cd ..; ls`,
    `L="${proj}"; cd "$L/scripts"; cd ..; echo x > ../other-app/notes.md`,
    `L="${proj}"; cd "$L/scripts"; cd ..; rm -rf ../other-app`,
    `L="${proj}"; cd "$L/../other-app"; cd ..; ls`,
  ]) asks(fx, bash(command), {}, command);
}));

test('a command that can write after the named cd is followed nowhere: the write half cannot place its target', withFixture((fx) => {
  const { proj } = named(fx);
  const step = `L="${proj}"; cd "$L/scripts"; cd ..;`;
  for (const after of [
    'cp package.json ../other-app/new.txt', 'ls > ../other-app/new.txt', 'ls >> ../other-app/new.txt', 'ls | tee ../other-app/new.txt',
    'mv package.json ../other-app/', 'python3 run.py', 'git status', 'find . -name a.txt', 'sed -n 1p package.json', 'ls | xargs cat',
    'rg --pre ./run.sh x', 'printf -v L x', '> ../other-app/new.txt', 'ls; >> ../other-app/notes.md',
    // a command named by a variable, a path, a quote or behind a prefix word
    ...['$C', '"$C"', '${C}', '\\cp', '"cp"', "c''p", '/bin/cp', './run.sh', 'time cp', '! cp', 'X=1 cp', 'command cp', 'env cp'].map((verb) => `${verb} package.json ../other-app/new.txt`),
    'ls; X=1 $C ../other-app/new.txt', '[ -f a ] && $C ../other-app/new.txt',
  ]) asks(fx, bash(`${step} ${after}`), {}, after);
  for (const after of ['grep -v x package.json', 'ls -la 2>/dev/null', 'cat package.json 2>&1 | head -3', 'wc -l < package.json']) passes(fx, bash(`${step} ${after}`), {}, after);
}));

test('a folder the command may not have set, or a cd that may not have moved, is followed nowhere', withFixture((fx) => {
  const { proj, other } = named(fx);
  for (const command of [
    `L="${proj}"; L="${other}"; cd "$L/a"; cd ..; ls`,
    `if true; then L="${proj}"; fi; cd "$L/scripts"; cd ..; ls`,
    `L="${proj}"; false && cd "$L/scripts"; cd ..; ls`,
    `L="${proj}"; false &&\ncd "$L/scripts"; cd ..; ls`,
    `L="${proj}"; cd "$L/nowhere"; cd ..; ls`,
    `L="${proj}"; cd "$L/package.json"; cd ..; ls`,
    `L="${proj}"; cd "$L/scripts" | cat; cd ..; ls`,
    `L="${proj}"; cd "$L/scripts" & cd ..; ls`,
    `L="${proj}"; (cd "$L/scripts"); cd ..; ls`,
    `L="${proj}" cd "$L/scripts"; cd ..; ls`,
    `L="${proj}"; cd "$L/scripts"; false && cd ..; cd ..; ls`,
    `L="${proj}"; read L; cd "$L/scripts"; cd ..; ls`,
    `L="${proj}"; . ./env.sh; cd "$L/scripts"; cd ..; ls`,
    `L="${proj}"; unset L; cd "$L/scripts"; cd ..; ls`,
    `cd scripts; L="$PWD"; cd "$L/x"; cd ..; cd ..; ls`,
    `for L in a b; do cd "$L/scripts"; cd ..; ls; done`,
    `L="${proj}"; cd "$L/scripts"; cd -; cd ..; ls`,
  ]) asks(fx, bash(command), {}, command);
}));
