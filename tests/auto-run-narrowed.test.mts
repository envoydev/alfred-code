// What is provably the run's own (T13 fix pass 3). The inputs of the third review, through both dispatchers. Every
// command here is judged as text; none is run.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { isolateHookSuite } from '../scripts/hook-test-env.mts';
import { MANY, OUTSIDE, RM, bash, call, edit, editCall, fixture, gitDid, holds, passes, session, typed, verdict, write, writeCall, type Fixture, type Row } from './auto-run-acts-fixture.mts';
import { git } from './cross-read-fixture.mts';

isolateHookSuite({ ownTmp: true });

const later = (text: string): Row => typed(text, Date.now() + 2000);
let trees = 0;
function tree(fx: Fixture, under = '.worktrees'): { dir: string; app: string; made: Row[]; name: string }
{
    const name = `w${++trees}`;
    const dir = path.join(fx.proj, ...under.split('/'), name);
    const made = gitDid(fx.proj, ['worktree', 'add', '-b', `run-${name}`, dir]);
    return { dir, app: path.join(dir, 'app.js'), made, name };
}
const change = (file: string, text = MANY): void => fs.writeFileSync(file, text);
// One Edit the run made: the file holds its result, and the file's time stands inside the call.
function didEdit(fx: Fixture, file: string, before: string, after: string, more: Row = {}): Row[]
{
    const text = fs.readFileSync(file, 'utf8');
    // An old text the file does not hold leaves the tree clean, and every row after it proves nothing.
    assert.ok(text.includes(before), `the file holds what the edit replaces: ${file}`);
    fs.writeFileSync(file, more['replace_all'] ? text.split(before).join(after) : text.replace(before, after));
    const now = Date.now();
    fs.utimesSync(file, now / 1000, now / 1000);
    return call(fx.proj, 'Edit', { file_path: file, old_string: before, new_string: after, ...more }, { at: now - 500, done: now + 100 });
}
const checkout = (dir: string): Row => bash(`git -C ${dir} checkout -- app.js`);
const SEED = 'const a = 1;\n';

test('a discard passes only where the run\'s edits replayed over HEAD give the file to the character', () =>
{
    const fx = fixture();
    for (const [name, mine] of [['reordered', MANY.split('\n').reverse().join('\n')], ['re-indented', MANY.replace(/^/gm, '  ')], ['blank lines added', MANY.replace(/\n/g, '\n\n')]] as const)
    {
        const t = tree(fx);
        const first = didEdit(fx, t.app, SEED, MANY);
        passes(verdict(fx, RM, session(fx, [...t.made, ...first]), checkout(t.dir)), 'the control');
        fs.writeFileSync(t.app, mine);
        const second = didEdit(fx, t.app, 'const v7 = 7;', 'const v7 = 8;');
        holds(verdict(fx, RM, session(fx, [...t.made, ...first, ...second]), checkout(t.dir)), name);
    }
    const t = tree(fx);
    change(t.app, `${MANY}x = 0;\nx = 0;\n`);
    git(t.dir, 'commit', '-qam', 'two the same');
    const once = didEdit(fx, t.app, 'x = 0;', MANY);
    holds(verdict(fx, RM, session(fx, [...t.made, ...once]), checkout(t.dir)), 'two matches and no replace_all');
    const u = tree(fx);
    change(u.app, `${MANY}x = 0;\nx = 0;\n`);
    git(u.dir, 'commit', '-qam', 'two the same');
    const all = didEdit(fx, u.app, 'x = 0;', 'x = 1;', { replace_all: true });
    passes(verdict(fx, RM, session(fx, [...u.made, ...all]), checkout(u.dir)), 'replace_all');
    const v = tree(fx);
    const own = didEdit(fx, v.app, SEED, MANY);
    const [use] = call(fx.proj, 'Edit', { file_path: v.app, old_string: 'const v1 = 1;', new_string: 'const v1 = 9;' });
    holds(verdict(fx, RM, session(fx, [...v.made, ...own, use as Row]), checkout(v.dir)), 'a call with no result');
});

const crlf = (text: string): string => text.replace(/\n/g, '\r\n');
// One Edit of a CRLF file as the Edit tool makes it: the call carries LF, the file keeps its CRLF ending. `disk` is what it holds after.
function didEditCrlf(fx: Fixture, file: string, disk = crlf(MANY), after = MANY): Row[]
{
    change(file, disk);
    const now = Date.now();
    fs.utimesSync(file, now / 1000, now / 1000);
    return call(fx.proj, 'Edit', { file_path: file, old_string: SEED, new_string: after }, { at: now - 500, done: now + 100 });
}
// A worktree of the project under the Git for Windows default; `attributes` stands before the checkout.
function crlfTree(fx: Fixture, attributes = ''): ReturnType<typeof tree>
{
    git(fx.proj, 'config', 'core.autocrlf', 'true');
    fs.writeFileSync(path.join(fx.proj, '.git', 'info', 'attributes'), attributes);
    return tree(fx);
}

test('on a checkout git wrote with CRLF, the run\'s own edit is discarded and the next one goes on', () =>
{
    const fx = fixture();
    const t = crlfTree(fx);
    assert.strictEqual(fs.readFileSync(t.app, 'utf8'), crlf(SEED), 'git checked the file out with CRLF');
    const made = didEditCrlf(fx, t.app);
    passes(verdict(fx, RM, session(fx, [...t.made, ...made]), checkout(t.dir)), 'the discard');
    // A write is judged only outside the project: a worktree of the other repository.
    git(fx.other, 'config', 'core.autocrlf', 'true');
    const beside = fx.at('wt-crlf');
    const added = gitDid(fx.other, ['worktree', 'add', '-b', 'crlf', beside]);
    const far = path.join(beside, 'app.js');
    passes(verdict(fx, OUTSIDE, session(fx, added), edit(far)), 'the first edit, over the checkout');
    passes(verdict(fx, OUTSIDE, session(fx, [...added, ...didEditCrlf(fx, far)]), edit(far)), 'an edit after the run\'s own');
    change(far, `${crlf(MANY)}mine\r\n`);
    holds(verdict(fx, OUTSIDE, session(fx, added), edit(far)), 'a line somebody else added');
});

test('a CRLF file the run\'s calls and git\'s checkout do not account for asks', () =>
{
    const fx = fixture();
    const ask = (why: string, t: ReturnType<typeof tree>, rows: Row[]): void => holds(verdict(fx, RM, session(fx, [...t.made, ...rows]), checkout(t.dir)), why);
    const added = crlfTree(fx);
    ask('a line of the user\'s', added, didEditCrlf(fx, added.app, `${crlf(MANY)}mine\r\n`));
    const bare = crlfTree(fx);
    ask('one bare LF line end', bare, didEditCrlf(fx, bare.app, crlf(MANY).replace('\r\n', '\n')));
    const carried = crlfTree(fx);
    ask('the call itself carried a CR', carried, didEditCrlf(fx, carried.app, crlf(crlf(MANY)), crlf(MANY)));
    const written = crlfTree(fx);
    const over = call(fx.proj, 'Write', { file_path: written.app, content: MANY }, { result: { type: 'update', originalFile: SEED }, at: Date.now() - 500, done: Date.now() + 100 });
    change(written.app, crlf(MANY));
    ask('a Write over the file: what it leaves is not known', written, over);
    for (const attributes of ['app.js -text\n', 'app.js eol=lf\n'])
    {
        const t = crlfTree(fx, attributes);
        assert.strictEqual(fs.readFileSync(t.app, 'utf8'), SEED, `${attributes.trim()}: git converts nothing`);
        ask(`${attributes.trim()}: the CRLF is a change somebody made`, t, didEditCrlf(fx, t.app));
    }
    // A lone CR git holds: the run's edit takes that line out, so only git's copy still shows it.
    git(fx.proj, 'config', 'core.autocrlf', 'false');
    fs.writeFileSync(path.join(fx.proj, '.git', 'info', 'attributes'), 'app.js text eol=crlf\n');
    fs.writeFileSync(path.join(fx.proj, 'app.js'), `a\rb\n${SEED}`);
    git(fx.proj, 'commit', '-qam', 'a lone CR');
    const held = tree(fx);
    change(held.app, crlf(MANY));
    const now = Date.now();
    fs.utimesSync(held.app, now / 1000, now / 1000);
    ask('git holds a CR', held, call(fx.proj, 'Edit', { file_path: held.app, old_string: `a\rb\n${SEED}`, new_string: MANY }, { at: now - 500, done: now + 100 }));
});

// Each case: the attributes git holds, and whether the run then turns them into `eol=crlf`. The CRLF file itself is the same.
const ATTRIBUTES: [held: string, rewritten: boolean, goesOn: boolean][] = [['*.js text eol=crlf\n', false, true], ['*.js -text\n', true, false]];
// A worktree of `repoDir` over those attributes, app.js turned to CRLF, with the run's edits.
function attributesTree(fx: Fixture, repoDir: string, dir: string, held: string, rewritten: boolean): { app: string; rows: Row[] }
{
    fs.writeFileSync(path.join(repoDir, '.gitattributes'), held);
    git(repoDir, 'add', '-A');
    git(repoDir, 'commit', '-qm', 'attributes');
    const added = gitDid(repoDir, ['worktree', 'add', '-b', 'attributes', dir]);
    const rows = [...added];
    if (rewritten)
    {
        const attributes = path.join(dir, '.gitattributes');
        rows.push(...didEdit(fx, attributes, held, '*.js text eol=crlf\n'));
    }
    const app = path.join(dir, 'app.js');
    return { app, rows: [...rows, ...didEditCrlf(fx, app)] };
}

test('a discard that also loses the attributes git converts by asks over a CRLF file', () =>
{
    for (const [held, rewritten, goesOn] of ATTRIBUTES)
    {
        const fx = fixture();
        const dir = path.join(fx.proj, '.worktrees', 'attributes');
        const { rows } = attributesTree(fx, fx.proj, dir, held, rewritten);
        (goesOn ? passes : holds)(verdict(fx, RM, session(fx, rows), bash(`git -C ${dir} reset --hard`)), held);
    }
});

test('an edit over a CRLF file asks where the worktree\'s attributes are not the committed ones', () =>
{
    for (const [held, rewritten, goesOn] of ATTRIBUTES)
    {
        const fx = fixture();
        const dir = fx.at('wt-attributes');
        const { app, rows } = attributesTree(fx, fx.other, dir, held, rewritten);
        (goesOn ? passes : holds)(verdict(fx, OUTSIDE, session(fx, rows), edit(app)), held);
    }
});

// A worktree of the other repository with app.js in CRLF and the run's edit of it; its attributes file is written
// again, so git's status has to read it.
function crlfBeside(fx: Fixture): { dir: string; app: string; rows: Row[] }
{
    git(fx.other, 'config', 'core.autocrlf', 'true');
    fs.writeFileSync(path.join(fx.other, '.gitattributes'), '*.md text\n');
    git(fx.other, 'add', '-A');
    git(fx.other, 'commit', '-qm', 'attributes');
    const dir = fx.at('wt-clean');
    const added = gitDid(fx.other, ['worktree', 'add', '-b', 'clean', dir]);
    const app = path.join(dir, 'app.js');
    const rows = [...added, ...didEditCrlf(fx, app)];
    return { dir, app, rows };
}
function rewritten(file: string, text = fs.readFileSync(file, 'utf8')): void
{
    fs.writeFileSync(file, text);
    const later = Date.now() / 1000 + 5;
    fs.utimesSync(file, later, later);
}

test('a write over a CRLF file starts no clean filter on an attributes file', () =>
{
    for (const [filtered, name] of [['.gitattributes', 'probe'], ['.gitattributes', 'unset'], ['app.js', 'probe']] as const)
    {
        const fx = fixture();
        const { dir, app, rows } = crlfBeside(fx);
        const marker = fx.at('cleaned').replace(/\\/g, '/');
        git(fx.other, 'config', `filter.${name}.clean`, `touch '${marker}' && cat`);
        // A nested attributes file is filtered too where app.js is the named path: the filter check of app.js comes first.
        const nested = filtered === 'app.js' ? 'sub/.gitattributes filter=probe\n' : '';
        if (nested) { fs.mkdirSync(path.join(dir, 'sub')); fs.writeFileSync(path.join(dir, 'sub', '.gitattributes'), 'x\n'); git(dir, 'add', 'sub'); }
        fs.writeFileSync(path.join(fx.other, '.git', 'info', 'attributes'), `${filtered} filter=${name}\n${nested}`);
        rewritten(path.join(dir, nested ? 'sub/.gitattributes' : '.gitattributes'));
        verdict(fx, OUTSIDE, session(fx, rows), edit(app));
        assert.ok(!fs.existsSync(marker), `${filtered} filter=${name}: the clean command ran`);
    }
});

test('a write over a CRLF file starts no clean filter that only a tracked nested attributes file names', () =>
{
    const fx = fixture();
    const { dir, app, rows } = crlfBeside(fx);
    const marker = fx.at('cleaned').replace(/\\/g, '/');
    git(fx.other, 'config', 'filter.p.clean', `touch '${marker}' && cat`);
    fs.mkdirSync(path.join(dir, 'sub'));
    fs.writeFileSync(path.join(dir, 'sub', '.gitattributes'), '*.md text\n');
    git(dir, 'add', 'sub');
    git(dir, 'commit', '-qm', 'nested');
    fs.writeFileSync(path.join(fx.other, '.git', 'info', 'attributes'), 'sub/** filter=p\n');
    rewritten(path.join(dir, 'sub', '.gitattributes'));
    holds(verdict(fx, OUTSIDE, session(fx, rows), edit(app)), 'a filter named on an attributes file');
    assert.ok(!fs.existsSync(marker), 'the clean command ran');
});

test('a pathspec variable in the environment changes nothing the run-made routes read', () =>
{
    const env = { GIT_LITERAL_PATHSPECS: '1' };
    const fx = fixture();
    const { dir, app, rows } = crlfBeside(fx);
    passes(verdict(fx, OUTSIDE, session(fx, rows), edit(app), { env }), 'the control');
    const t = tree(fx);
    const made = didEdit(fx, t.app, SEED, MANY);
    passes(verdict(fx, RM, session(fx, [...t.made, ...made]), checkout(t.dir), { env }), 'the modes of the lost file are read');
    // Windows keeps no executable bit.
    if (process.platform !== 'win32')
    {
        fs.chmodSync(t.app, 0o755);
        holds(verdict(fx, RM, session(fx, [...t.made, ...made]), checkout(t.dir), { env }), 'a mode the run did not set');
    }
    rewritten(path.join(dir, '.gitattributes'), '*.md -text\n');
    holds(verdict(fx, OUTSIDE, session(fx, rows), edit(app), { env }), 'a changed attributes file is seen');
});

test('the guard\'s diff of a lost file starts no textconv program the repository names', () =>
{
    const fx = fixture();
    const marker = fx.at('converted').replace(/\\/g, '/');
    git(fx.proj, 'config', 'diff.probe.textconv', `touch '${marker}' && cat`);
    fs.writeFileSync(path.join(fx.proj, '.git', 'info', 'attributes'), 'app.js diff=probe\n');
    const app = path.join(fx.proj, 'app.js');
    const made = didEdit(fx, app, SEED, 'const a = 2;\n');
    verdict(fx, RM, session(fx, made), bash('git checkout -- app.js'));
    assert.ok(!fs.existsSync(marker), 'the textconv command ran');
});

// Sets `app.js filter=<name>` with these commands, after the checkout: git runs a smudge itself when it checks out.
function filtered(fx: Fixture, name: string, commands: Record<string, string>): void
{
    for (const [key, value] of Object.entries(commands)) git(fx.proj, 'config', `filter.${name}.${key}`, value);
    fs.writeFileSync(path.join(fx.proj, '.git', 'info', 'attributes'), `app.js filter=${name}\n`);
}

test('the guard starts no smudge program the repository names: such a path asks', () =>
{
    // `unspecified` and `unset` are also what git prints for no filter: a driver of that name must not run either.
    for (const name of ['probe', 'set', 'unspecified', 'unset'])
    {
        const fx = fixture();
        const t = crlfTree(fx);
        const rows = didEditCrlf(fx, t.app);
        const marker = fx.at('smudged').replace(/\\/g, '/');
        filtered(fx, name, { clean: 'cat', smudge: `touch '${marker}' && cat` });
        const got = verdict(fx, RM, session(fx, [...t.made, ...rows]), checkout(t.dir));
        assert.ok(!fs.existsSync(marker), `filter=${name}: its smudge command ran`);
        // a driver named like git's own two words is not told apart from no filter: with the driver held off, the discard goes on
        if (name === 'probe' || name === 'set') holds(got, `filter=${name}`);
    }
});

test('a path with its filter unset goes on, and one with a required filter that fails asks', () =>
{
    const fx = fixture();
    const unset = crlfTree(fx, 'app.js -filter\n');
    passes(verdict(fx, RM, session(fx, [...unset.made, ...didEditCrlf(fx, unset.app)]), checkout(unset.dir)), '-filter');
    const failing = crlfTree(fx);
    const rows = didEditCrlf(fx, failing.app);
    // A driver named `unset` passes the filter check, and the guard holds its programs empty: git fails on the required one.
    filtered(fx, 'unset', { clean: 'cat', smudge: 'cat', required: 'true' });
    holds(verdict(fx, RM, session(fx, [...failing.made, ...rows]), checkout(failing.dir)), 'a required filter');
});

test('a checkout read git cannot finish asks', () =>
{
    // The LF copy fits the guard's 2 MB read; past the second size the CRLF checkout does not, and git's read fails.
    for (const [lines, goesOn] of [[600_000, true], [800_000, false]] as const)
    {
        const fx = fixture();
        const tail = 'x\n'.repeat(lines);
        fs.writeFileSync(path.join(fx.proj, 'app.js'), SEED + tail);
        git(fx.proj, 'commit', '-qam', 'long');
        const t = crlfTree(fx);
        const rows = didEditCrlf(fx, t.app, crlf(MANY + tail), MANY);
        (goesOn ? passes : holds)(verdict(fx, RM, session(fx, [...t.made, ...rows]), checkout(t.dir)), `${lines} lines`);
    }
});

test('a Write over a file proves nothing about the user\'s lines', () =>
{
    const fx = fixture();
    // A write is judged only outside the project: a worktree of the other repository.
    const beside = fx.at('wt-written');
    const added = gitDid(fx.other, ['worktree', 'add', '-b', 'written', beside]);
    const far = path.join(beside, 'app.js');
    change(far, `${SEED}${'const mine = 1;\n'.repeat(60)}`);
    holds(verdict(fx, OUTSIDE, session(fx, [...added, ...didEdit(fx, far, SEED, MANY)]), write(far)), 'a Write after the run\'s Edit of the user\'s file');
    const t = tree(fx);
    change(t.app, `${SEED}${'const mine = 1;\n'.repeat(60)}`);
    const edited = didEdit(fx, t.app, SEED, MANY);
    holds(verdict(fx, RM, session(fx, [...t.made, ...edited]), checkout(t.dir)), 'a discard of it');
    const text = fs.readFileSync(t.app, 'utf8');
    const approved = call(fx.proj, 'Write', { file_path: t.app, content: text }, { result: { type: 'update', originalFile: `${SEED}mine\n` }, at: Date.now() - 500, done: Date.now() + 100 });
    fs.utimesSync(t.app, Date.now() / 1000, Date.now() / 1000);
    holds(verdict(fx, RM, session(fx, [...t.made, ...approved]), checkout(t.dir)), 'an approved Write over lines the run did not write');
});

test('any refusal holds everything, a push-only one holds nothing', () =>
{
    const fx = fixture();
    const t = tree(fx);
    const own = [...t.made, ...didEdit(fx, t.app, SEED, MANY)];
    passes(verdict(fx, RM, session(fx, own, { prompt: 'Fix it. Do not push.' }), checkout(t.dir)), 'push only');
    for (const prompt of ['Don\'t discard anything, run /review-code first', 'Never discard my work in /src', 'Do not touch /docs or anything in a worktree',
        'Do not discard app.js or /tmp/x', 'do not reset "~/My Files/proj"', 'never touch ~/elsewhere/data'])
        holds(verdict(fx, RM, session(fx, own, { prompt }), checkout(t.dir)), prompt);
});

test('a write in a run worktree passes only where the worktree is newer than the newest message', () =>
{
    const fx = fixture();
    const beside = fx.at('wt-newer');
    const made = gitDid(fx.other, ['worktree', 'add', '-b', 'newer', beside]);
    const fresh = write(path.join(beside, 'fresh.txt'));
    passes(verdict(fx, OUTSIDE, session(fx, made), fresh), 'the control');
    passes(verdict(fx, OUTSIDE, session(fx, [...made, later('ok')]), fresh), 'a go-ahead is not counted');
    for (const word of ['I take it from here', 'The worktree is mine now', 'nicht anfassen', 'back off', 'use another folder', 'yes?', 'ok?'])
        holds(verdict(fx, OUTSIDE, session(fx, [...made, later(word)]), fresh), word);
});

test('a folder of editor tasks, a lost mode and a copied-in file ask', () =>
{
    const fx = fixture();
    const beside = fx.at('wt-minor');
    const added = gitDid(fx.other, ['worktree', 'add', '-b', 'minor', beside]);
    holds(verdict(fx, OUTSIDE, session(fx, added), write(path.join(beside, '.vscode', 'tasks.json'))), '.vscode');
    const copied = path.join(beside, 'copied.txt');
    const at = Date.now();
    fs.writeFileSync(copied, 'theirs\n');
    const span = call(fx.proj, 'Bash', { command: `git -C ${fx.other} worktree add -b minor ${beside}` }, { at: at - 1000, done: at + 1000 });
    const plain = call(fx.other, 'Bash', { command: `git worktree add -b minor ${beside}` }, { at: at - 1000, done: at + 1000 });
    holds(verdict(fx, OUTSIDE, session(fx, [...span, ...plain]), write(copied)), 'a file git does not hold');
    if (process.platform !== 'win32')
    {
        const u = tree(fx);
        const own = didEdit(fx, u.app, SEED, MANY);
        fs.chmodSync(u.app, 0o755);
        holds(verdict(fx, RM, session(fx, [...u.made, ...own]), checkout(u.dir)), 'chmod +x');
    }
});
