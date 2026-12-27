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

// What may stand behind the named `cd` is judged command by command, from the folder it then stands in. In the project or a
// temp folder: anything, a relative write staying inside those places. Elsewhere: reads, programs the write reader knows no
// write for, and writes it names by an absolute path.
test('behind the named cd, a write by a relative word keeps the ask wherever it would leave the places a write passes', withFixture((fx) => {
  const { proj } = named(fx);
  const step = `L="${proj}"; cd "$L/scripts"; cd ..;`;
  for (const after of [
    'cp package.json ../other-app/new.txt', 'ls > ../other-app/new.txt', 'ls >> ../other-app/new.txt', 'ls | tee ../other-app/new.txt',
    'mv package.json ../other-app/', '> ../other-app/new.txt', 'ls; >> ../other-app/notes.md', 'printf -v L x',
    ...['\\cp', '"cp"', "c''p", '/bin/cp', 'time cp', '! cp', 'X=1 cp', 'command cp', 'env cp'].map((verb) => `${verb} package.json ../other-app/new.txt`),
    "bash -c 'echo x > ../other-app/new.txt'", 'git -C ../other-app commit -m x', '(cd .. && echo x > other-app/new.txt)',
    // a script that moves its own shell: its relative words cannot be placed from here
    "bash -c 'cd ..; echo x > other-app/new.txt'", "sh -c \"bash -c 'cd ..; touch other-app/new.txt'\"", "bash <<'E'\ncd ..\necho x > other-app/new.txt\nE",
    'env -C .. touch other-app/new.txt', 'tar -C ../other-app -xf a.tar', 'find .. -name a -execdir touch b \\;', 'eval "cd ..; touch other-app/new.txt"',
    'git -C ../other-app clean -fdx', 'git --git-dir=../other-app/.git --work-tree=../other-app checkout .', 'make -C ../other-app install',
  ]) asks(fx, bash(`${step} ${after}`), {}, after);
  for (const after of [
    'grep -v x package.json', 'ls -la 2>/dev/null', 'cat package.json 2>&1 | head -3', 'wc -l < package.json', 'python3 run.py', 'git status',
    'find . -name a.txt', 'sed -n 1p package.json', 'ls | xargs cat', 'echo x > out.txt', 'cp package.json scripts/b.txt',
  ]) passes(fx, bash(`${step} ${after}`), {}, after);
}));

// A folder outside the home and outside every project, on both Unix systems: nothing here runs.
const elsewhere = 'L="/usr"; cd "$L/share";';

test('behind a named cd into a folder elsewhere, only a read, a program with no write and an absolute target pass', { skip: process.platform === 'win32' }, withFixture((fx) => {
  const { other } = named(fx);
  const scratch = path.join(fx.tmp, 'r');
  for (const after of [
    'python3 x.py', 'venv/bin/python -B a.py | grep -c x', 'dotnet tool restore | tail -1', `echo x > ${scratch}.txt`, `rm -rf ${scratch}`,
  ]) passes(fx, bash(`${elsewhere} ${after}; cd ..; ls`), {}, after);
  for (const after of [
    'rm -rf other', 'echo x > note.txt', '> note.txt', 'mv a.txt /tmp/x', 'cp a.txt b.txt', 'ls | tee note.txt', 'sed -i s/a/b/ f.py', 'touch x', 'mkdir x',
    'git clean -fdx', 'find . -delete', 'ls | xargs rm', 'ls | xargs -I{} cp {} there', 'find . -name a -exec rm {} \\;', "bash -c 'rm -rf x'", `python3 -c "open('x','w')"`, `echo x > ${other}/new.txt`, 'echo x > $NOPE/a',
  ]) asks(fx, bash(`${elsewhere} cd ..; ${after}`), {}, after);
}));

test('the three recorded shapes: one group, a scratch folder of its own, programs beside the reads', { skip: process.platform === 'win32' }, withFixture((fx) => {
  const { proj, other } = named(fx);
  fx.put('tmp-area/r/draft/server/x');
  const s = path.join(fx.tmp, 'r');
  const first = (end: string, lab = '/usr') => `S=${s}; mkdir -p $S; L="${lab}"; cd "$L/share"\nsed "s/a/b/" f.py > $S/f.py; diff -q f.py $S/f.py >/dev/null && echo same\n`
    + `(cd $S && "$L/venv/bin/python" -B t.py 2>&1 | grep -E "^ok" | tail -2); rm -rf $S\ncd ..; venv/bin/python -B scripts/t.py 2>&1 | grep -c "^ok"${end}`;
  const second = (end: string, lab = '/usr') => `P=.alfred/docs/work/plans/x; L="${lab}"; (cd "$L/share" && ls a.py b.py; grep -n "^def t(" a.py; cd ..; ls state/a.csv${end})\n`
    + `python3 - $P/x.md <<'E'\nif (open(1)):\nE`;
  passes(fx, bash(first('')), {}, 'first');
  passes(fx, bash(second('')), {}, 'second');
  for (const end of ['; rm -rf other', '; echo x > note.txt']) {
    asks(fx, bash(first(end)), {}, `first${end}`);
    asks(fx, bash(second(end)), {}, `second${end}`);
  }
  asks(fx, bash(first('', other)), {}, 'first, another project');
  asks(fx, bash(second('', other)), {}, 'second, another project');
  // a sourced file that is not there yet may move the shell, so the folder behind it is unknown: the third shape still asks
  asks(fx, bash(`S=${s}; cd $S/draft/server; . ../env.sh; dotnet tool restore | tail -1; cd ..; bash build.sh\ncd server/src; ls`), {}, 'third');
  const step = `L="${proj}"; cd "$L/scripts";`;
  for (const command of [
    `${step} python3 x.py; cd ..; cd ..; ls`,
    `L="${proj}"; (cd "$L/scripts" && (cd ..; ls)); cd ..; ls`,
    `L="${proj}"; echo $(cd "$L/scripts"; cd ..; ls); cd ..; ls`,
    `L="${proj}"; (cd "$L/scripts"; cd ..) | cat; cd ..; ls`,
    `L="${proj}"; (cd "$L/scripts") & cd ..; ls`,
    `L="${proj}"; (ls); (cd "$L/scripts"); cd ..; ls`,
    `(L="${proj}"); cd "$L/scripts"; cd ..; ls`,
  ]) asks(fx, bash(command), {}, command);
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

// What moves the shell, or reads and writes elsewhere, without a word this reading sees: nothing is followed, and the ask stands.
const unseen = (fx: Parameters<Parameters<typeof withFixture>[0]>[0]) => {
  const { proj, other } = named(fx);
  const script = 'cat ../other-app/notes.md; echo x > ../other-app/n\n';
  for (const rel of ['scripts/up2.sh', 'run.sh', 'up2.sh', 'scripts/plain']) fx.put(`work/proj/${rel}`, script);
  fx.put('work/proj/scripts/shebang', `#!/usr/bin/env python3\n`);
  fx.put('work/proj/scripts/python3', '#!/bin/sh\n');
  fx.put('work/proj/venv/bin/python', 'x\n');
  return { proj, other, step: `L="${proj}"; cd "$L/scripts";` };
};

test('a script run behind the step is followed nowhere', withFixture((fx) => {
  const { step } = unseen(fx);
  for (const command of [
    `${step} cd ..; bash scripts/up2.sh`, `${step} cd ..; ./scripts/up2.sh`, `${step} cd ..; sh run.sh`, `${step} bash up2.sh; cd ..; ls`,
    `${step} cd ..; zsh scripts/up2.sh`, `${step} cd ..; env bash scripts/up2.sh`, `${step} cd ..; timeout 5 ksh scripts/up2.sh`, `${step} cd ..; dash < run.sh`,
    `${step} cd ..; find . -name up2.sh -exec sh {} \\;`, `${step} cd ..; $SHELL scripts/up2.sh`, `${step} cd ..; scripts/plain`, `${step} cd ..; scripts/shebang`, `${step} cd ..; scripts/python3 x.py`,
    `${step} cd ..; bash -c './scripts/up2.sh'`, `${step} cd ..; chmod +x run.sh; ./run.sh`, `${step} cd ..; make up`, `${step} cd ..; npm run up`, `${step} cd ..; pnpm up`,
  ]) asks(fx, bash(command), {}, command);
  const read = `${step} cd ..; cat scripts/up2.sh run.sh 2>&1 | head -3`;
  for (const command of [read, `${step} cd ..; venv/bin/python -B x.py | grep -c ok`]) passes(fx, bash(command), {}, command);
}));

test('a lone & , a second assignment in any spelling, an alias or CDPATH: nothing is followed', withFixture((fx) => {
  const { proj, other, step } = unseen(fx);
  const end = 'cd "$L/scripts"; cd ..; rm -rf x';
  for (const command of [
    `${step.replace(';', ' &&')} npm start &\nsleep 3\ncd ..; rm -rf other-app`, `${step} sleep 1 & cd ..; ls`,
    ...[`export "L=${other}"`, `declare 'L'=${other}`, `typeset "L=${other}"`, `L[0]=${other}`, 'read L', `printf -v L ${other}`, `printf -vL ${other}`, 'unset L',
      `for L in ${other}; do :; done`, `declare -n R=L; R=${other}`, `N=L; export "$N=${other}"`, `let L=1`, 'getopts x L'].map((again) => `L="${proj}"; ${again}; ${end}`),
    `shopt -s cdable_vars; L="${proj}"; ${end}`, `alias cd='cd /'; L="${proj}"; ${end}`, `CDPATH=..; L="${proj}"; ${end}`, `export CDPATH=..; L="${proj}"; ${end}`,
  ]) asks(fx, bash(command), {}, command);
}));

test('a named folder removed, moved or replaced before the cd is followed nowhere', withFixture((fx) => {
  const { proj } = unseen(fx);
  const end = 'cd "$L/scripts"; cd ..; ls';
  for (const before of [
    'rm -rf "$L/scripts"; ln -s ../other-app "$L/scripts"', 'rm -rf scripts', 'mv scripts old', 'rmdir "$L/scripts"', 'ln -sfn ../other-app scripts', `rm -rf ${proj}`,
    'mv . ../old', 'rm -rf scr*', 'git clean -fdx', 'git stash -u', 'find . -name scripts -delete', 'chmod 000 scripts', 'rm -rf $X', 'cd scripts; rm -rf ../scripts; cd ..',
  ]) asks(fx, bash(`L="${proj}"; ${before}; ${end}`), {}, before);
  for (const before of ['rm -f x', 'mkdir -p out; rm -rf out']) passes(fx, bash(`L="${proj}"; ${before}; ${end}`), {}, before);
}));

test('a long command is read in time', withFixture((fx) => {
  const { proj } = unseen(fx);
  const took = (command: string) => { const start = performance.now(); passes(fx, bash(command), {}, command.slice(0, 60)); return performance.now() - start; };
  const short = took(`L="${proj}"; cd "$L/scripts"; cd ..; ls`);
  const long = took(`L="${proj}"; ${'a=1;'.repeat(12500)} cd "$L/scripts"; cd ..; ls`);
  assert.ok(long - short < 1000, `${Math.round(long - short)} ms`);
}));

// Found by attacking the reading (round 2): a move or a place that no word it follows names.
test('a move or a folder named another way is followed nowhere', withFixture((fx) => {
  const { proj, other, step } = unseen(fx);
  for (const after of [
    'C=cd; $C ..; echo x > other-app/f', 'c=cd; ${c} ..; touch other-app/f', 'noglob cd ..; touch other-app/f', 'nocorrect cd ..; touch other-app/f', 'chdir ..; touch other-app/f',
    'setopt autocd; ..; touch other-app/f', 'set -P; ls', 'set -o physical; ls', 'emulate sh; ls', 'cdpath=..; ls',
    `env -C ${other} touch f`, `env --chdir=${other} touch f`, `tar -C ${other} -xf a.tar`, `git -C ${other} status --porcelain -z`, `sudo -D ${other} touch f`,
    `find ${other} -name a -execdir touch b \\;`, `env -S 'sh run.sh'`, `GIT_DIR=${other}/.git git checkout .`, `export GIT_WORK_TREE=${other}; git checkout .`,
    'echo ../other-app/f | xargs touch', 'ls | xargs rm', `ln -s ${other} lk; echo x > lk/f`,
  ]) asks(fx, bash(`${step} cd ..; ${after}`), {}, after);
  for (const after of ['echo cd', 'grep -C 3 x package.json', 'ls | xargs cat', 'set -e; ls']) passes(fx, bash(`${step} cd ..; ${after}`), {}, after);
}));
