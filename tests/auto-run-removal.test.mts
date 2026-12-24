// The removal check's everyday spellings, and its quiet where nothing is lost (T13 fix pass 3, the third review's D1).
// Every command here is judged as text; none is run.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { askText, isolateHookSuite } from '../scripts/hook-test-env.mts';
import { MANY, RM, bash, fixture, gitDid, holds, passes, repo, session, verdict, type Fixture } from './auto-run-acts-fixture.mts';
import { git } from './cross-read-fixture.mts';

isolateHookSuite({ ownTmp: true });

let trees = 0;
function tree(fx: Fixture, under = '.worktrees'): { dir: string; app: string; name: string }
{
    const name = `w${++trees}`;
    const dir = path.join(fx.proj, ...under.split('/'), name);
    gitDid(fx.proj, ['worktree', 'add', '-b', `run-${name}`, dir]);
    return { dir, app: path.join(dir, 'app.js'), name };
}
const change = (file: string, text = MANY): void => fs.writeFileSync(file, text);
const off = (fx: Fixture): ReturnType<typeof session> => session(fx, [], { auto: false });
const judged = (fx: Fixture, command: string, env: Record<string, string> = {}): string => verdict(fx, RM, off(fx), bash(command), { env });
const spellings = (name: string): string[] => [
    `git worktree remove --force ${name}`, `git worktree remove --forc .worktrees/${name}`, `git worktree remove --f .worktrees/${name}`,
    'for w in .worktrees/*; do git worktree remove --force $w; done', 'for w in .worktrees/*; do rm -rf "$w"; done',
    'rm -rf .worktrees/w*', `rm -rf .worktrees/{${name},none}`, `rm --recur .worktrees/${name}`, 'rm -rf .worktrees', 'rm -rf .worktrees/*',
    `rm -rf "$SOMEWHERE/${name}"`, 'git worktree remove --force "$(cat list)"', 'for w in $LIST; do git worktree remove --force "$w"; done',
];
// An `rm` with a word that cannot be read, in a command that names no worktree's folder.
const UNNAMED = ['rm -rf "$BUILD_DIR"', 'rm -rf "$TMP/x"', 'rm -rf $(mktemp -d)', 'd=$(mktemp -d); rm -rf "$d"', 'rm -rf "$SOMEWHERE/x"'];

test('a dirty worktree asks in every everyday spelling', () =>
{
    const fx = fixture();
    const t = tree(fx);
    change(t.app);
    for (const command of spellings(t.name)) holds(judged(fx, command), command);
    const deep = tree(fx, '.claude/worktrees/deep');
    change(deep.app);
    holds(judged(fx, 'rm -rf .claude'), 'two levels down');
});

test('a clean worktree stays quiet in every spelling, and so does what loses no work', () =>
{
    const fx = fixture();
    change(path.join(fx.proj, '.gitignore'), '*.tmp\n.worktrees/\nnode_modules/\ndist/\n');
    git(fx.proj, 'add', '.gitignore');
    git(fx.proj, 'commit', '-qm', 'ignore');
    const t = tree(fx);
    change(path.join(t.dir, 'build.log.tmp'), 'x\n');
    fs.mkdirSync(path.join(fx.proj, 'node_modules'));
    fs.symlinkSync(path.join(fx.proj, 'node_modules'), path.join(t.dir, 'node_modules'), 'dir');
    for (const command of spellings(t.name)) passes(judged(fx, command), command);
    const many = path.join(fx.proj, 'many');
    fs.mkdirSync(many);
    for (let i = 0; i < 5000; i++) fs.writeFileSync(path.join(many, `f${i}`), 'x');
    const temp = repo(fx.at('tmp-area', 'x'));
    for (const command of ['rm -rf dist node_modules', 'rm -rf many', `rm -rf ${temp}`]) passes(judged(fx, command), command);
    const dirty = tree(fx);
    change(dirty.app);
    passes(judged(fx, `rm -rf .worktrees/${t.name}`), 'only another worktree is dirty');
    passes(judged(fx, `git worktree remove --force .worktrees/${t.name}`), 'the clean one named');
});

test('an rm of a word that cannot be read judges only the worktrees the command names', () =>
{
    const fx = fixture();
    const t = tree(fx);
    change(t.app);
    for (const command of UNNAMED) passes(judged(fx, command), command);
    for (const command of [`rm -rf "$ROOT/${t.name}"`, 'cd .worktrees && rm -rf "$w"']) holds(judged(fx, command), command);
    // A worktree beside the repository: its parent folder's name counts, the repository's own does not.
    const beside = fx.at('trees', 'feature');
    gitDid(fx.proj, ['worktree', 'add', '-b', 'beside', beside]);
    change(path.join(beside, 'app.js'));
    holds(judged(fx, 'rm -rf "$HOME/trees/$b"'), 'the parent folder stands');
    const top = path.join(fx.proj, 'inside');
    gitDid(fx.proj, ['worktree', 'add', '-b', 'inside', top]);
    change(path.join(top, 'app.js'));
    passes(judged(fx, 'rm -rf "$BUILD/proj/out"'), 'the repository\'s own name counts for nothing');
    holds(judged(fx, 'rm -rf "$BUILD/inside"'), 'the folder name stands');
});

test('a glob asks only where it can match a worktree or a folder above it', () =>
{
    const fx = fixture();
    const t = tree(fx);
    change(t.app);
    const n = t.name;
    for (const command of ['rm -rf *.egg-info', 'rm -rf dist*', 'rm -rf {dist,build}', 'rm -rf */node_modules', 'rm -rf **/dist', 'rm -rf [Bb]in [Oo]bj',
        'rm -rf .worktrees/*/node_modules', `rm -rf .worktrees/${n}/dist*`, `rm -rf .worktrees/${n}/*.log`, 'rm -rf src/*', 'rm -rf .cache*'])
        passes(judged(fx, command), command);
    for (const command of ['rm -rf .w*', `rm -rf .work*/${n}`, 'rm -rf .worktrees/*', `rm -rf .worktrees/${n}/*`, `rm -rf .worktrees/${n}/{*,.*}`, `rm -rf ${fx.proj}/.w*`,
        'rm -rf .*', 'rm -rf [!x]*', 'rm -rf .worktrees/[^x]*', 'cd .worktrees && rm -rf w*'])
        holds(judged(fx, command), command);
    if (process.platform === 'darwin' || process.platform === 'win32') holds(judged(fx, 'rm -rf .Work*'), 'the file system takes either case');
});

test('matching a glob prints nothing on this Node', () =>
{
    const run = spawnSync(process.execPath, ['-e', 'require("node:path").matchesGlob("a/b", "a/*")'], { encoding: 'utf8' });
    assert.deepStrictEqual([run.status, run.stderr], [0, '']);
});

test('a worktree the rm runs in is left out of an unread word, and a listing of the worktrees judges every one', () =>
{
    const fx = fixture();
    const t = tree(fx);
    change(t.app);
    const scratch = `cd ${t.dir} && T=$(mktemp -d) && cp app.js "$T" && rm -rf "$T"`;
    passes(judged(fx, scratch), scratch);
    passes(verdict(fx, RM, off(fx), bash('T=$(mktemp -d) && rm -rf "$T"'), { cwd: t.dir }), 'the shell stands in the worktree');
    for (const command of ['for w in $(git worktree list --porcelain | cut -c10-); do rm -rf "$w"; done',
        'git worktree list | while read w rest; do rm -rf "$w"; done', `cd ${t.dir} && for w in $(git -C ${fx.proj} worktree list); do rm -rf "$w"; done`])
        holds(judged(fx, command), command);
});

// A `git` on PATH that fails, or sleeps before `status`.
function fakeGit(fx: Fixture, body: string): Record<string, string>
{
    const bin = fx.at('bin');
    fs.mkdirSync(bin, { recursive: true });
    const real = String(process.env.PATH).split(path.delimiter).map((dir) => path.join(dir, 'git')).find((file) => fs.existsSync(file)) as string;
    fs.writeFileSync(path.join(bin, 'git'), `#!/bin/sh\n${body.split('REAL').join(real)}\n`, { mode: 0o755 });
    return { PATH: `${bin}${path.delimiter}${process.env.PATH}` };
}

test('a broken git asks only for a removal of a worktree, and a hanging one is bounded', { skip: process.platform === 'win32' }, () =>
{
    const fx = fixture();
    const t = tree(fx);
    change(t.app);
    const broken = fakeGit(fx, 'exit 1');
    passes(judged(fx, 'rm -rf dist', broken), 'no worktree named');
    holds(judged(fx, `git worktree remove --force .worktrees/${t.name}`, broken), 'a worktree removal');
    holds(judged(fx, `rm -rf .worktrees/${t.name}`, broken), 'a target with a .git file');
    holds(judged(fx, 'rm -rf .worktrees/*', broken), 'the folder of worktrees by a glob');
    const silent = fakeGit(fx, 'case "$*" in *"worktree list"*) exit 0;; esac\nexec REAL "$@"');
    holds(judged(fx, `git worktree remove --force ${t.name}`, silent), 'a listing that prints nothing, by name');
    holds(judged(fx, 'rm -rf .worktrees/*', silent), 'a listing that prints nothing, by a glob');
    for (let i = 0; i < 4; i++) tree(fx);
    const slow = fakeGit(fx, 'case "$*" in *status*) sleep 4;; esac\nexec REAL "$@"');
    const started = Date.now();
    holds(judged(fx, 'rm -rf .worktrees', slow), 'past the deadline');
    assert.ok(Date.now() - started < 18000, `${Date.now() - started} ms`);
});

test('a variable that only ever holds a mktemp answer is no worktree', () =>
{
    const fx = fixture();
    const t = tree(fx);
    const u = tree(fx);
    change(t.app);
    change(u.app);
    const w = `.worktrees/${t.name}`;
    for (const command of [`T=$(mktemp -d) && cp ${w}/app.js "$T" && rm -rf "$T"`, `git -C ${w} status; T=$(mktemp -d); rm -rf "$T"`,
        `cd ${w} && T=$(mktemp -d) && rm -rf "$T"`, `d="$(mktemp -d)"; ls ${w}; rm -rf "\${d}"`])
        passes(judged(fx, command), command);
    for (const command of [`T=$(mktemp -d); T=${w}; rm -rf "$T"`, `T=${w}; rm -rf "$T"; T=$(mktemp -d)`, `ls ${w}; rm -rf "$T"; T=$(mktemp -d)`,
        `T=$(mktemp -d); eval T=${w}; rm -rf "$T"`, `T=$(mktemp -d); read T < ${w}/name; rm -rf "$T"`, `T=$(mktemp -d); for T in ${w}; do rm -rf "$T"; done`,
        `T=$(mktemp -d; echo ${w}); rm -rf "$T"`, `T=$(mktemp -u ${w}); rm -rf "$T"`, `T=$(mktemp "--dry-run" ${w}); rm -rf "$T"`,`T=$(mktemp -d) rm -rf "$T" ${w}/app.js; rm -rf "$T" ${w}`])
        holds(judged(fx, command), command);
});

test('a worktree named by its own folder is the only one judged', () =>
{
    const fx = fixture();
    const clean = tree(fx);
    const dirty = tree(fx);
    change(dirty.app);
    const w = `.worktrees/${clean.name}`;
    for (const command of [`rm -rf "$(git rev-parse --show-toplevel)/${w}"`, `gone() { rm -rf "$1"; }; gone ${w}`,
        `for w in ${clean.name}; do rm -rf ".worktrees/$w"; done`, `cp ${w}/app.js src/ && rm -rf "$BUILD_DIR"`, `rm -rf ${w}`, `W=${clean.name}; rm -rf ".worktrees/$W"`,
        'ls .worktrees; rm -rf "$TMPOUT"', 'ls .worktrees; rm -rf "$TMPOUT"/*', 'd() { rm -rf "$1"; }; ls .worktrees; d "$TMPOUT"',
        'ls .worktrees; for f in $LIST; do rm -rf "$f"; done', 'ls .worktrees; D=build; rm -rf "$D/$X"'])
        passes(judged(fx, command), command);
});

test('the folder above the worktrees counts where the rm or what fills its variable names it', () =>
{
    const fx = fixture();
    const t = tree(fx);
    change(t.app);
    for (const command of ['for d in .worktrees/*; do rm -rf "$d"; done', 'ls .worktrees | while read w; do rm -rf ".worktrees/$w"; done',
        'D=.worktrees; rm -rf "$D/$X"', 'git worktree list | while read w rest; do rm -rf "$w"; done', 'A=.worktrees; B="$A"; rm -rf "$B/$X"',
        'D=$(pick); ls .worktrees; rm -rf "$D"', 'for d in $(ls -d .worktrees/*); do rm -rf "$d"; done', 'ls .worktrees; read -r d; rm -rf "$d"',
        'ls .worktrees; read; rm -rf "$REPLY"', 'set -- .worktrees/*; rm -rf "$1"', 'd() { rm -rf "$1"; }; d .worktrees/*',
        ': ${D:=.worktrees}; rm -rf "$D"','ls .worktrees; D=$(pick); rm -rf "$D/x"', 'cd .worktrees && rm -rf "$w"'])
        holds(judged(fx, command), command);
});

// One clean worktree and one dirty one. v3.28.0 passes every row of the two tests below: it judges no `rm` of a worktree.
test('a word is judged by the values its variables are filled with', () =>
{
    const fx = fixture();
    const clean = tree(fx);
    const dirty = tree(fx);
    change(dirty.app);
    const w = `.worktrees/${clean.name}`;
    const one = `.worktrees/${dirty.name}`;
    const all = '.worktrees/*';
    const loop = (body: string): string => `for d in ${all}; do ${body}; done`;
    for (const command of [
        // a loop that keeps one worktree names only that one
        loop(`[ "$d" = ${w} ] || rm -rf "$d"`), loop(`case "$d" in */${clean.name}) continue;; esac; rm -rf "$d"`),
        `for d in $(ls .worktrees | grep -v ${clean.name}); do rm -rf ".worktrees/$d"; done`,
        `cd .worktrees && rm -rf $(ls | grep -v ${clean.name})`, `cp ${w}/app.js . ; ${loop('rm -rf "$d"')}`, loop('rm -rf "$d"'),
        `for d in ${w} ${all}; do rm -rf "$d"; done`,
        // a positional handed down, an assignment from one, a script's own arguments
        'f() { rm -rf "$1"; }; g() { f "$1"; }; g .worktrees', 'f() { rm -rf "$1"; }; g() { f "$@"; }; g .worktrees',
        'f() { D="$1"; }; f .worktrees; rm -rf "$D"', `bash -c 'for d in "$@"; do rm -rf "$d"; done' _ ${all}`,
        `sh -c 'rm -rf "$1"' _ ${one}`, `bash -s .worktrees <<'E'\nrm -rf "$1"\nE`, `for d in \\\n${all}; do rm -rf "$d"; done`,
        'n=D; D=.worktrees; rm -rf "${!n}"', 'cd "$ROOT/.worktrees" && rm -rf "$X"',
        // a default that names the folder, of the variable itself
        'D=${D:-.worktrees}; rm -rf "$D"',
        // a call's word is read where the call stands
        `d() { rm -rf "$1"; }; cd .worktrees && d ${dirty.name}`])
        holds(judged(fx, command), command);
});

test('a path below a worktree, or one with nothing to do with it, is no removal of the worktree', () =>
{
    const fx = fixture();
    const clean = tree(fx);
    const dirty = tree(fx);
    change(dirty.app);
    const w = `.worktrees/${clean.name}`;
    const one = `.worktrees/${dirty.name}`;
    const loop = (body: string): string => `for d in .worktrees/*; do ${body}; done`;
    for (const command of [loop('rm -rf "$d/node_modules"'), loop('rm -rf "$d"/dist'), `clean() { rm -rf "$1/node_modules"; }; clean ${one}`,
        `cat ${one}/app.js; for d in a b; do rm -rf "$d/dist"; done`, `diff -r ${one} ${w}; rm -rf "$TMP/x"`,
        'rm -rf .worktrees/*/node_modules', `W=${one}; rm -rf "$W/dist"`,
        // the seven rows of the first review
        `rm -rf "$(git rev-parse --show-toplevel)/${w}"`, `gone() { rm -rf "$1"; }; gone ${w}`, `for w in ${clean.name}; do rm -rf ".worktrees/$w"; done`,
        `cp ${w}/app.js src/ && rm -rf "$BUILD_DIR"`, 'ls .worktrees; rm -rf "$TMPOUT"', `rm -rf ${w}`, `W=${clean.name}; rm -rf ".worktrees/$W"`,
        `for d in ${w}; do rm -rf "$d"; rm -rf "$d.bak"; done`, 'set -e; D=build; rm -rf "$D"'])
        passes(judged(fx, command), command);
});

// The last check's four tables. v3.28.0 passes every row of them and of the near misses but the bare-name removal.
test('a list held in a variable, and a function that goes into the folder, still name the dirty worktree', () =>
{
    const fx = fixture();
    const clean = tree(fx);
    const dirty = tree(fx);
    change(dirty.app);
    const [c, d] = [clean.name, dirty.name];
    const names = `${d} ${c}`;
    const paths = `.worktrees/${d} .worktrees/${c}`;
    const each = 'for w in $WTS; do rm -rf ".worktrees/$w"; done';
    for (const command of [
        `WTS="${names}"; ${each}`, `WTS="${names}"\nfor w in $\{WTS}; do\n  rm -rf ".worktrees/$w"\ndone`, `WTS="${d}\n${c}"; ${each}`,
        `WTS="${names}"; for w in $WTS; do git worktree remove ".worktrees/$w" || rm -rf ".worktrees/$w"; done`,
        `WTS="${paths}"; for d in $WTS; do rm -rf "$d"; done`, `f() { for w in $1; do rm -rf ".worktrees/$w"; done; }; f "${names}"`,
        `A="${d}"; B="${c}"; for w in $A $B; do rm -rf ".worktrees/$w"; done`, `WTS="${names}"; f() { rm -rf ".worktrees/$1"; }; f $WTS`,
        // a function that goes into the folder and deletes its argument
        `rmw() { (cd .worktrees && rm -rf "$1"); }; rmw ${d}`, `rmw() { cd .worktrees && rm -rf "$1" && cd ..; }; rmw ${d}`,
        `rmw() { pushd .worktrees; rm -rf "$1"; popd; }; rmw ${d}`, `rmw() { local w=$1; cd .worktrees; rm -rf "$w"; cd ..; }; rmw ${d}`,
        `cd src; f() { (cd .. && rm -rf ".worktrees/$1"); }; f ${d}`, `rmw() { cd .worktrees && rm -rf "$1"; }; rmw ${d}`,
        // the near misses that ask
        `git worktree remove --force .worktrees/${d}`, `git worktree remove --force ${d}`, `W=.worktrees/${d}; git worktree remove --force "$W"`,
        'W=$(pick); git worktree remove --force "$W"', `git worktree add .worktrees/w99 -b w99; rm -rf .worktrees`,
        `W=/var/made-up; for W in .worktrees/${d}; do git worktree remove --force "$W"; done`])
        holds(judged(fx, command), command);
    for (const command of [`WTS="${names}"; for w in "$WTS"; do rm -rf ".worktrees/$w"; done`, `for w in "${names}"; do rm -rf ".worktrees/$w"; done`,
        `f() { rm -rf ".worktrees/$1"; }; f "${names}"`])
        passes(judged(fx, command), command);
});

test('a worktree the command makes, and a word under a folder away from every worktree, ask for no other one', () =>
{
    const fx = fixture();
    const dirty = tree(fx);
    change(dirty.app);
    const d = dirty.name;
    const away = '/var/alfred-made-up';
    for (const command of [
        'W=$(mktemp -d); git worktree add --detach "$W" HEAD; npm test; git worktree remove --force "$W"',
        `git worktree add ${away}/cmp HEAD; (cd ${away}/cmp && npm test); git worktree remove --force ${away}/cmp`,
        'git worktree add ../cmp main && (cd ../cmp && npm test); git worktree remove --force ../cmp',
        'git worktree add .worktrees/w9 -b w9; (cd .worktrees/w9 && npm test); git worktree remove --force .worktrees/w9',
        'W=$(mktemp -d); git worktree add "$W/a" HEAD; git worktree remove --force "$W/a"',
        `T=${away}/x.$$; mkdir -p "$T"; trap 'rm -rf "$T"' EXIT; cp .worktrees/${d}/app.js "$T"`,
        `O=out/$(date +%F); mkdir -p "$O"; cp .worktrees/${d}/app.js "$O"; rm -rf "$O"`,
        `W=${away}/wt-$$; git worktree add "$W" HEAD; git worktree remove --force "$W"; ls .worktrees`])
        passes(judged(fx, command), command);
    const up = `../..${fx.proj.replace(/\\/g, '/')}/.worktrees/${d}`;
    for (const command of [`T=${away}; X=${up}; rm -rf "$T/$X"`, `T=${away}; X=$(pick); ls .worktrees; rm -rf "$T/$X"`,
        `T=${away}; X=${up}; rm -rf "$T/$X/$(pick)"; ls .worktrees`, 'T=.worktrees; rm -rf "$T/$(pick)"', 'rm -rf "./$(pick)"; ls .worktrees'])
        holds(judged(fx, command), command);
});

test('the ask counts the files of the worktree it judged, not of its sibling', () =>
{
    const fx = fixture();
    const one = tree(fx);
    const two = tree(fx);
    change(one.app);
    for (const extra of ['more.js', 'other.js']) change(path.join(one.dir, extra));
    change(two.app);
    const command = `for w in ${two.name}; do rm -rf ".worktrees/$w"; done`;
    const run = spawnSync(process.execPath, [RM], {
        cwd: fx.proj, encoding: 'utf8', env: { ...process.env, HOME: fx.home, USERPROFILE: fx.home, CLAUDE_PROJECT_DIR: fx.proj },
        input: JSON.stringify({ cwd: fx.proj, session_id: off(fx).sid, hook_event_name: 'PreToolUse', ...bash(command) }),
    });
    assert.match(askText(run), /in 1 file\(s\)/);
});

// A worktree with `.alfred/` ignored, holding the files given.
function withData(fx: Fixture, files: string[]): ReturnType<typeof tree>
{
    change(path.join(fx.proj, '.gitignore'), '.alfred/\n.worktrees/\n');
    git(fx.proj, 'add', '.gitignore');
    git(fx.proj, 'commit', '-qm', `ignore ${trees}`, '--allow-empty');
    const t = tree(fx);
    for (const file of files) put(t.dir, file);
    return t;
}
const put = (dir: string, file: string): void =>
{
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    fs.writeFileSync(path.join(dir, file), 'x\n');
};
const LOGS = ['.alfred/statistics/hook-blocks/s1.jsonl', '.alfred/statistics/docs-log.jsonl', '.alfred/state/sessions/status/s1.json'];
const asked = (fx: Fixture, command: string): string => askText(spawnSync(process.execPath, [RM], {
    cwd: fx.proj, encoding: 'utf8', env: { ...process.env, HOME: fx.home, USERPROFILE: fx.home, CLAUDE_PROJECT_DIR: fx.proj },
    input: JSON.stringify({ cwd: fx.proj, session_id: off(fx).sid, hook_event_name: 'PreToolUse', ...bash(command) }),
}));

test('the stack\'s own logs and session files hold no work; the rest of the data root does', () =>
{
    const fx = fixture();
    const logs = withData(fx, LOGS);
    fs.mkdirSync(path.join(logs.dir, '.alfred', 'state', 'approvals'));
    for (const command of [`rm -rf .worktrees/${logs.name}`, `git worktree remove --force .worktrees/${logs.name}`])
        passes(judged(fx, command), command);
    for (const file of ['.alfred/docs/work/plans/p1.md', '.alfred/docs/note.md', '.alfred/memory/m.md', '.alfred/state/approvals/APPROVAL', '.alfred/state/history/h.json'])
    {
        const t = withData(fx, [...LOGS, file]);
        const text = asked(fx, `rm -rf .worktrees/${t.name}`);
        assert.ok(text.includes(`${file} (ignored or hidden)`), `${file}: ${text}`);
    }
});

test('a tracked file in the data root leaves the ignored logs beside it no work', () =>
{
    const fx = fixture();
    put(fx.proj, '.alfred/docs/kept.md');
    git(fx.proj, 'add', '.alfred/docs/kept.md');
    const t = withData(fx, LOGS);
    passes(judged(fx, `rm -rf .worktrees/${t.name}`), 'logs beside a tracked file');
    put(t.dir, '.alfred/docs/new.md');
    holds(judged(fx, `rm -rf .worktrees/${t.name}`), 'an ignored doc beside a tracked one');
});

test('a submodule\'s own data root is read the same way', () =>
{
    const fx = fixture();
    const sub = repo(fx.at('subrepo'));
    put(sub, '.gitignore');
    change(path.join(sub, '.gitignore'), '.alfred/\n');
    git(sub, 'add', '.gitignore');
    git(sub, 'commit', '-qm', 'ignore');
    gitDid(fx.proj, ['-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', sub, 'vendor']);
    git(fx.proj, 'commit', '-qm', 'vendor');
    const t = tree(fx);
    gitDid(t.dir, ['-c', 'protocol.file.allow=always', 'submodule', 'update', '--init', '-q']);
    for (const file of LOGS) put(path.join(t.dir, 'vendor'), file);
    passes(judged(fx, `rm -rf .worktrees/${t.name}`), 'logs in the submodule');
    put(path.join(t.dir, 'vendor'), '.alfred/docs/note.md');
    assert.match(asked(fx, `rm -rf .worktrees/${t.name}`), /vendor\/\.alfred\/docs\/note\.md/);
});

test('a data root that cannot be listed still asks', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, (c) =>
{
    const fx = fixture();
    const t = withData(fx, [...LOGS, '.alfred/docs/locked/a.md']);
    const locked = path.join(t.dir, '.alfred', 'docs', 'locked');
    fs.chmodSync(locked, 0);
    c.after(() => { fs.chmodSync(locked, 0o755); });
    holds(judged(fx, `rm -rf .worktrees/${t.name}`), 'unlisted');
});

test('a removal by a name judges the one worktree it fits', () =>
{
    const fx = fixture();
    const t = tree(fx);
    const u = tree(fx);
    change(u.app);
    passes(judged(fx, `git worktree remove --force ${t.name}`), 'the clean one by its name');
    holds(judged(fx, `git worktree remove --force ${u.name}`), 'the dirty one by its name');
    holds(judged(fx, 'git worktree remove --force nope'), 'a name that fits none');
    holds(judged(fx, `git worktree remove --force ${t.name} ${u.name}`), 'both');
    for (const under of ['a', 'b']) gitDid(fx.proj, ['worktree', 'add', '-b', `twin-${under}`, path.join(fx.proj, '.worktrees', under, 'twin')]);
    holds(judged(fx, 'git worktree remove --force twin'), 'a name that fits two');
});
