// THE DATA ROOT, END TO END THROUGH THE SEED - `.alfred`, always, holds the stack's own data: the docs, the state and the
// project's sensitive data. A fresh install lays them there; an update over a 2.0.0 layout moves the docs from
// .claude/docs unasked; an older install's custom root is carried into .alfred once (the fixed-root block at the end).
// No server ships since 2.10.1, so an older release's server data (.serena, .playwright/<engine>,
// .memory-mcp, or their folders under the root) is the user's: it stays where it is, no move is offered or owed for it,
// and a `data-pending:` line an earlier release recorded for its launcher goes. The docs root is always <data root>/docs
// (2.8.0): a leftover ALFRED_CODE_DOCS_PATH is drained unasked - the stack's docs move from the root it names, the
// project's own files there stay, the key goes.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { heldFile, heldValues } from './variables-fixture.mts';
import { resolveDocsRoot, ruleAt } from '../scripts/install/copy.mts';
import { readDataLines, valueHash } from '../scripts/install/stamp-command.mts';
import { POSIX_ONLY, plantOlderRoot, plantSharedInstall, seedRun, outAt, present, stepAt } from '../scripts/seed-sandbox.mts';

// The settings and manifest files these cases read back, and one repository snapshot.
interface JsonFile { env: Record<string, string>; permissions?: { deny?: string[] }; version: string }
type Snapshot = Map<string, string | null>;
interface Look
{
    env: Record<string, string>; local: Record<string, string>; stamp: string; rule: string | undefined; ignore: string | null;
    has(rel: string): boolean; text(rel: string): string | null; repo: string;
}

const COPY_ENV = { ALFRED_CODE_HOOKS_VIA_PLUGIN: 'false', ALFRED_CODE_SKILLS_VIA_PLUGIN: 'false' };
const SELECTION = 'rule alfred-docs-root\n';
const read = (file: string): string | null => { try { return fs.readFileSync(file, 'utf8'); } catch { return null; } };
const json = (file: string): JsonFile => JSON.parse(read(file) || '{}') as JsonFile;
const readOk = (file: string): string => present(read(file), file);
const put = (file: string, text = 'x'): void => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
const ignored = (repo: string, rel: string): boolean => { try { execFileSync('git', ['check-ignore', '-q', rel], { cwd: repo, stdio: 'ignore' }); return true; } catch { return false; } };
// A snapshot of the tree, taken before the sandbox is removed: every file outside .git with its text.
function snapshot(repo: string): Snapshot
{
    const files: Snapshot = new Map();
    const walk = (dir: string, rel: string): void =>
    {
        for (const e of fs.readdirSync(dir, { withFileTypes: true }))
        {
            if (e.name === '.git' && !rel) continue;
            const r = rel ? `${rel}/${e.name}` : e.name;
            if (e.isDirectory()) { files.set(`${r}/`, null); walk(path.join(dir, e.name), r); }
            else files.set(r, read(path.join(dir, e.name)));
        }
    };
    walk(repo, '');
    return files;
}
const look = (repo: string): Look =>
{
    const files = snapshot(repo);
    return {
        env: json(path.join(repo, '.claude', 'settings.json')).env || {},
        local: json(path.join(repo, '.claude', 'settings.local.json')).env || {},
        stamp: read(path.join(repo, '.claude', 'alfred-code.stamp')) || '',
        rule: (/This install's root: `([^`]*)`/.exec(read(ruleAt(repo, 'alfred-docs-root')) || '') || [])[1],
        ignore: read(path.join(repo, '.alfred', '.gitignore')),
        has: (rel: string) => files.has(rel) || files.has(`${rel}/`),
        text: (rel: string) => files.get(rel) ?? null,
        repo,
    };
};
const pendingOf = (stamp: string): string[] => stamp.split('\n').filter((l) => l.startsWith('data-pending: ')).sort();
const addStampLines = (repo: string, lines: string[]): void =>
{
    const stampFile = path.join(repo, '.claude', 'alfred-code.stamp');
    fs.writeFileSync(stampFile, `${readOk(stampFile).replace(/\n*$/, '')}\n${lines.join('\n')}\n`);
};

// A 2.0.0 install's data, laid over what the current seed just installed: the docs at the old default with the stack's
// own ledger entry for it, no DATA_PATH key, and every server's folder at its 2.0.0 place.
function twoZeroLayout(repo: string): null
{
    const claude = path.join(repo, '.claude');
    // A 2.0.0 install wrote its rows to settings.json (mode v2 stage 2 moved them to settings.local.json).
    plantSharedInstall(repo);
    const settings = json(path.join(claude, 'settings.json'));
    delete settings.env.ALFRED_CODE_DATA_PATH;
    settings.env.ALFRED_CODE_DOCS_PATH = '.claude/docs';
    // Before 3.0.0 the stack's variables sat in settings.json, ledgered there (workspace roles and variables, D5).
    Object.assign(settings.env, heldValues(path.join(repo, '.alfred')));
    fs.writeFileSync(path.join(claude, 'settings.json'), JSON.stringify(settings, null, 2));
    const stampFile = path.join(claude, 'alfred-code.stamp');
    const stamp = readOk(stampFile)
        .replace(/settings\.json:ALFRED_CODE_DOCS_PATH=[0-9a-f]{64}/, `settings.json:ALFRED_CODE_DOCS_PATH=${valueHash('.claude/docs')}`)
        .replace(/(^|,)(\.variables|variables\.json):/gm, '$1settings.json:')
        .split('\n').filter((l) => !/^data-/.test(l)).join('\n');
    fs.writeFileSync(stampFile, stamp);
    // A 2.0.0 install held its rules in .claude/rules (workspace stage 4c moved them into the store this removes).
    const store = path.join(repo, '.alfred', 'stack', 'rules');
    for (const f of fs.existsSync(store) ? fs.readdirSync(store) : []) put(path.join(claude, 'rules', f), readOk(path.join(store, f)));
    fs.rmSync(path.join(repo, '.alfred'), { recursive: true, force: true });
    put(path.join(repo, '.claude', 'docs', 'architecture', 'ARCHITECTURE.md'), '# arch\n');
    put(path.join(repo, '.serena', 'project.yml'), 'project_name: repo\nlanguage_servers: ["typescript"]\n');
    put(path.join(repo, '.serena', '.gitignore'), '*\n');
    put(path.join(repo, '.playwright', 'chrome', 'Default', 'Cookies'), 'session');
    put(path.join(repo, '.playwright', '.gitignore'), '*\n');
    put(path.join(repo, '.memory-mcp', 'memory.db'), 'PROJ');
    put(path.join(repo, '.memory-mcp', '.gitignore'), '*\n');
    return null;
}
const SERVER_DATA_2_0 = ['.serena/project.yml', '.playwright/chrome/Default/Cookies', '.memory-mcp/memory.db'];
const SERVER_DATA_IN_ROOT = ['serena', 'chrome-control', 'browser', '.alfred-memory'];
const UPDATE = ['--scope', 'project', '--installed-only'];

test('fresh install: the docs, the state and the sensitive data land under .alfred, git keeps the machine state out but the docs in, and no server folder is made', POSIX_ONLY, () =>
{
    const { result: r, out } = seedRun('install', SELECTION, {
        args: ['--scope', 'project'],
        inspect: (repo) => ({ ...look(repo), self: ignored(repo, '.alfred/.gitignore'), state: ignored(repo, '.alfred/state/x.json'), docs: ignored(repo, '.alfred/docs/architecture/ARCHITECTURE.md') }),
    });
    assert.strictEqual(r.env.ALFRED_CODE_DATA_PATH, undefined, out);
    assert.strictEqual(r.env.ALFRED_CODE_DOCS_PATH, undefined, 'no run writes a path key');
    assert.strictEqual(r.local.ALFRED_CODE_MEMORY_DB, undefined, 'no memory database is named - no server ships');
    assert.strictEqual(r.rule, '.alfred/docs');
    assert.match(present(r.ignore), /^\/\*$/m);
    assert.match(present(r.ignore), /^!\/docs\/$/m, 'the docs stay visible to git, or the versioning seed reads them as kept out');
    // I1: the root's .gitignore re-includes itself - with `/*` alone it ignored its own file, so it never reached a clone.
    assert.deepStrictEqual([r.self, r.state, r.docs], [false, true, false], r.ignore ?? undefined);
    assert.match(present(r.text('.alfred/.secrets')), /^# alfred-code: this project's sensitive data/);
    assert.doesNotMatch(r.stamp, /^data-root:/m);
    assert.deepStrictEqual(pendingOf(r.stamp), []);
    for (const made of [...SERVER_DATA_IN_ROOT.map((n) => `.alfred/${n}`), '.serena', '.playwright', '.memory-mcp', '.claude/docs'])
        assert.ok(!r.has(made), `${made} was created`);
});

for (const [label, answer] of [['no answer', []]] as [string, string[]][])
{
    test(`update over a 2.0.0 layout, ${label}: the docs move, the servers' data stays where it is with no move offered or owed, and a re-run is quiet`, POSIX_ONLY, () =>
    {
        const { result: r, outs, steps } = seedRun(['install', 'update', 'update'], SELECTION, {
            args: [['--scope', 'project'], [...UPDATE, ...answer], UPDATE],
            each: (repo, i) => (i === 0 ? twoZeroLayout(repo) : { pending: pendingOf(look(repo).stamp), settings: read(path.join(repo, '.claude', 'settings.json')) }),
            inspect: look,
        });
        assert.match(outAt(outs, 1), /docs root: moved \.claude\/docs -> \.alfred\/docs/, outAt(outs, 1));
        assert.strictEqual(r.env.ALFRED_CODE_DOCS_PATH, undefined, 'the retired key goes once the docs moved');
        assert.strictEqual(r.env.ALFRED_CODE_DATA_PATH, undefined);
        assert.strictEqual(r.rule, '.alfred/docs');
        assert.ok(r.has('.alfred/docs/awareness/ARCHITECTURE-AWARENESS.md') && !r.has('.claude/docs'));
        for (const rel of SERVER_DATA_2_0) assert.ok(r.has(rel), `${rel} was moved or removed:\n${outAt(outs, 1)}`);
        for (const n of SERVER_DATA_IN_ROOT) assert.ok(!r.has(`.alfred/${n}`), `.alfred/${n} was created`);
        assert.deepStrictEqual(pendingOf(r.stamp), []);
        for (const i of [1, 2]) assert.doesNotMatch(outAt(outs, i), /offers the move|next start|not moved yet|still holds data/, outAt(outs, i));
        assert.deepStrictEqual(stepAt(steps, 2), stepAt(steps, 1), 'a re-run changed settings.json or the pending lines');
        assert.doesNotMatch(outAt(outs, 2), /docs root: moved/);
    });
}

// Task 6: the variables step judges the file the values are in (variablesFileOf), never the name an unconverted install used.
const gitIn = (repo: string, ...args: string[]): void => { execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { cwd: repo, stdio: 'ignore' }); };
const OWN_PAIR = (name: string): string => `/.alfred/*\n!/.alfred/${name}\n`;
// An old-state `.variables` is converted by the install (the conversion step, before the variables step), so the file the values end in is variables.json;
// a variables.json that stands is the held file already. Either way the user's own pair is judged on that file and the values do not go to settings.local.json.
for (const [name, text] of [['.variables', 'ALFRED_CODE_HISTORY=4\n'], ['variables.json', '{\n  "History": "4"\n}\n']] as const)
{
    test(`a project-scope install over a ${name} re-included by a user's own pair writes to variables.json, not to settings.local.json`, POSIX_ONLY, () =>
    {
        const { result: r, out } = seedRun('install', SELECTION, {
            args: ['--scope', 'project', '--memory', 'custom'],
            prepare: (repo) => { put(path.join(repo, '.gitignore'), OWN_PAIR(name)); put(path.join(repo, '.alfred', name), text); },
            inspect: (repo) => ({ ...look(repo), hidden: ignored(repo, '.alfred/variables.json') }),
        });
        assert.strictEqual(r.hidden, false, 'variables.json is re-included (the stack\'s data-root .gitignore, the user\'s pair beside it)');
        assert.strictEqual((JSON.parse(present(r.text('.alfred/variables.json'))) as Record<string, unknown>).Memory, 'custom', `variables.json holds the value:\n${r.text('.alfred/variables.json')}\n${out}`);
        assert.strictEqual(r.local.ALFRED_CODE_MEMORY, undefined, 'the values are not pushed to settings.local.json');
        assert.ok(!r.has('.alfred/.variables'), 'the old file is gone');
        assert.strictEqual(r.has('.alfred/.variables.bak'), name === '.variables', 'the backup stands where there was an old file to move');
    });
}

// The held file is the team's when git tracks it - at local scope, whichever name it has.
for (const name of ['variables.json', '.variables'])
{
    test(`a local-scope install over a tracked ${name} (no other variables file) writes nothing there and names it`, POSIX_ONLY, () =>
    {
        const { result: r, out } = seedRun('install', SELECTION, {
            args: ['--scope', 'local', '--memory', 'custom'],
            prepare: (repo) =>
            {
                put(path.join(repo, '.alfred', name), name === 'variables.json' ? '{\n  "History": "4"\n}\n' : 'ALFRED_CODE_HISTORY=4\n');
                gitIn(repo, 'add', '-f', `.alfred/${name}`);
                gitIn(repo, 'commit', '-q', '-m', 'team');
            },
            inspect: look,
        });
        assert.strictEqual(r.text(`.alfred/${name}`), name === 'variables.json' ? '{\n  "History": "4"\n}\n' : 'ALFRED_CODE_HISTORY=4\n', `the team's file is byte for byte:\n${out}`);
        assert.ok(!r.has(`.alfred/${name === 'variables.json' ? '.variables' : 'variables.json'}`), 'no second variables file appears');
        assert.match(out, new RegExp(`!! variables: ALFRED_CODE_MEMORY - ${name.replace('.', '\\.')} is tracked here`), out);
    });
}

// An earlier release recorded each server-data move it owed a launcher (`data-pending: serena .serena -> .alfred/serena`).
// No launcher ships since 2.10.1, so the next update drops the lines and leaves the data where it is.
test('update: a server-data pending line an earlier release recorded goes, and its data stays where it is', POSIX_ONLY, () =>
{
    const { result: r, outs } = seedRun(['install', 'update'], SELECTION, {
        args: [['--scope', 'project'], UPDATE],
        each: (repo, i) =>
        {
            if (i !== 0) return null;
            put(path.join(repo, '.serena', 'project.yml'), 'project_name: repo\n');
            put(path.join(repo, '.playwright', 'chrome', 'Cookies'), 'c');
            addStampLines(repo, [
                'data-pending: serena .serena -> .alfred/serena',
                'data-pending: chrome-control .playwright/chrome -> .alfred/chrome-control',
                'data-pending: memory .memory-mcp -> .alfred/.alfred-memory',
            ]);
            return null;
        },
        inspect: look,
    });
    assert.deepStrictEqual(pendingOf(r.stamp), [], outAt(outs, 1));
    assert.ok(r.has('.serena/project.yml') && r.has('.playwright/chrome/Cookies'), outAt(outs, 1));
    assert.ok(!r.has('.alfred/serena') && !r.has('.alfred/chrome-control') && !r.has('.alfred/.alfred-memory'));
    assert.doesNotMatch(outAt(outs, 1), /not moved yet|next start|restart/i, outAt(outs, 1));
});

// 2.1.0-2.3.x kept the browser profiles at <root>/browser/<engine>, and 2.4.0-2.10.0 at <root>/<engine>-control. No engine
// ships since 2.10.1: an update over either moves nothing and owes nothing, and the root's .gitignore still keeps the
// profiles - session cookies - out of git.
test('update over an older release\'s browser profiles under the root: nothing moves, nothing is owed, and git still keeps them out', POSIX_ONLY, () =>
{
    const PROFILES = ['.alfred/browser/chrome/Default/Cookies', '.alfred/firefox-control/Default/Cookies'];
    const { result: r, outs, steps } = seedRun(['install', 'update', 'update'], SELECTION, {
        args: [['--scope', 'project'], UPDATE, UPDATE],
        each: (repo, i) =>
        {
            if (i === 0) for (const rel of PROFILES) put(path.join(repo, rel), `session ${rel}`);
            return pendingOf(look(repo).stamp);
        },
        inspect: (repo) => ({ ...look(repo), ignored: PROFILES.map((rel) => ignored(repo, rel)) }),
    });
    for (const rel of PROFILES) assert.strictEqual(r.text(rel), `session ${rel}`, outAt(outs, 1));
    assert.ok(!r.has('.alfred/chrome-control'), 'the shared folder was relaid out');
    assert.deepStrictEqual(r.ignored, [true, true], 'a profile reached git');
    for (const i of [1, 2]) assert.doesNotMatch(outAt(outs, i), /data root: moved|next start|offers the move/, outAt(outs, i));
    assert.deepStrictEqual([stepAt(steps, 1), stepAt(steps, 2)], [[], []]);
});

test('a docs root the user set, moved on the answer to update\'s ask: the stack\'s docs go to <data root>/docs, the project\'s own files stay, the key goes', POSIX_ONLY, () =>
{
    const { result: r, outs } = seedRun(['install', 'update'], SELECTION, {
        env: COPY_ENV, args: [['--scope', 'project'], [...UPDATE, '--docs-root-move', 'move']],
        each: (repo, i) =>
        {
            if (i !== 0) return null;
            twoZeroLayout(repo);
            const file = path.join(repo, '.claude', 'settings.json');
            const s = json(file);
            s.env.ALFRED_CODE_DOCS_PATH = 'docs';
            fs.writeFileSync(file, JSON.stringify(s, null, 2));
            put(path.join(repo, 'docs', 'architecture', 'ARCHITECTURE.md'), '# mine\n');
            put(path.join(repo, 'docs', 'README.md'), '# the project\'s own\n');
            return null;
        },
        inspect: look,
    });
    assert.match(outAt(outs, 1), /docs root: moved docs -> \.alfred\/docs/, outAt(outs, 1));
    assert.match(outAt(outs, 1), /docs root: docs keeps README\.md - not the stack's, left in place/, outAt(outs, 1));
    assert.strictEqual(r.env.ALFRED_CODE_DOCS_PATH, undefined);
    assert.strictEqual(r.rule, '.alfred/docs');
    assert.strictEqual(r.text('.alfred/docs/awareness/ARCHITECTURE-AWARENESS.md'), '# mine\n', 'moved, then on to the awareness home');
    assert.ok(r.has('docs/README.md') && !r.has('docs/architecture'), 'the project\'s own file stays, the stack\'s left');
    assert.ok(r.has('.serena/project.yml') && !r.has('.alfred/serena'), 'a server\'s data was moved');
    assert.match(present(r.ignore), /^!\/docs\/$/m, 'the docs live under the root now');
});

// Final review M8: the language-server check sat inside the docs block, which a hand-set docs root still waiting on
// update's ask skips - so it ran on no run until the ask was answered. It writes into the data root and runs on every run.
test('a docs root still waiting on update\'s ask: the language-server check runs all the same', POSIX_ONLY, () =>
{
    const coverage = '.alfred/state/lsp-coverage.json';
    const { result: r, outs } = seedRun(['install', 'update'], SELECTION, {
        env: COPY_ENV, args: [['--scope', 'project'], UPDATE],
        each: (repo, i) =>
        {
            if (i !== 0) return null;
            twoZeroLayout(repo);
            const file = path.join(repo, '.claude', 'settings.json');
            const s = json(file);
            s.env.ALFRED_CODE_DOCS_PATH = 'docs';
            fs.writeFileSync(file, JSON.stringify(s, null, 2));
            put(path.join(repo, 'docs', 'architecture', 'ARCHITECTURE.md'), '# mine\n');
            fs.rmSync(path.join(repo, ...coverage.split('/')), { force: true });
            return null;
        },
        inspect: look,
    });
    assert.match(outAt(outs, 1), /docs root: docs was set by hand - nothing moved yet/, outAt(outs, 1));
    assert.ok(r.has(coverage), `the update wrote the check's result:\n${outAt(outs, 1)}`);
});

// M11: the captures bake the LITERAL docs root into their generated pointer rules (the run book, the
// architecture docs, the code style), since a rule cannot resolve a setting at load. A data move that
// carries the docs elsewhere re-stamps each of them with the new root, as it re-stamps alfred-docs-root;
// a rule of the project's own is never touched, and a re-run changes nothing.
const OLD_ARCH_CMD = ['/capture', 'architecture'].join('-');
const POINTERS: Record<string, (root: string) => string> = {
    'alfred-project-awareness.md': (root) => `---\ndescription: Project run book pointer - generated by /capture-awareness; edit via a re-run.\n---\n\nRun book: \`${root}/project-capabilities/PROJECT-CAPABILITIES.md\` - read it before you build.\n`,
    // the retired marker keeps its command as written (3.5.1, M4: removed, never re-spelled); only its root is re-stamped
    'alfred-architecture.md': (root) => `---\ndescription: Project architecture docs pointer - generated by ${OLD_ARCH_CMD}; edit via a re-run.\n---\n\nArchitecture docs: \`${root}/architecture/\` - read them before a structural change.\n`,
    'project-code-style.md': (root) => `---\npaths:\n  - "**/*.ts"\n---\n# Project code style (generated)\n\nFull capture: \`${root}/code-style/CODE-STYLE.md\`.\n`,
};
const MINE = (root: string): string => `# my rule\n\nOld notes sit in \`${root}/notes/\` - keep them there.\n`;
const writePointers = (repo: string, root: string): void =>
{
    for (const [name, text] of Object.entries(POINTERS)) put(path.join(repo, '.claude', 'rules', name), text(root));
    put(path.join(repo, '.claude', 'rules', 'my-own-rule.md'), MINE(root));
};
const rulesOf = (repo: string) => Object.fromEntries([...Object.keys(POINTERS), 'my-own-rule.md'].map((n) => [n, read(path.join(repo, '.claude', 'rules', n))]));

test('M11 a data move re-stamps every generated rule that names the docs root - an older custom root, and the 2.0.0 move', POSIX_ONLY, () =>
{
    const custom = seedRun(['install', 'update', 'update'], SELECTION, {
        args: [['--scope', 'project'], UPDATE, UPDATE],
        each: (repo, i) =>
        {
            if (i === 0)
            {
                plantR(repo);
                const rule = ruleAt(repo, 'alfred-docs-root');
                fs.writeFileSync(rule, readOk(rule).split('.alfred/docs').join('var/data/docs'));   // as the older run stamped it
                writePointers(repo, 'var/data/docs');
            }
            return rulesOf(repo);
        },
        inspect: (repo) => ({ ...look(repo), rules: rulesOf(repo) }),
    });
    assert.strictEqual(custom.result.rule, '.alfred/docs', outAt(custom.outs, 1));
    for (const [name, text] of Object.entries(POINTERS))
        assert.strictEqual(custom.result.rules[name], text('.alfred/docs'), `${name} still names the old root:\n${outAt(custom.outs, 1)}`);
    assert.strictEqual(custom.result.rules['my-own-rule.md'], MINE('var/data/docs'), 'a rule of the project\'s own is never rewritten');
    assert.match(outAt(custom.outs, 1), /generated rule\(s\) re-stamped: var\/data\/docs -> \.alfred\/docs/, outAt(custom.outs, 1));
    assert.deepStrictEqual(stepAt(custom.steps, 2), stepAt(custom.steps, 1), 'a re-run rewrote a rule');
    assert.doesNotMatch(outAt(custom.outs, 2), /re-stamped/);

    const twoZero = seedRun(['install', 'update'], SELECTION, {
        args: [['--scope', 'project'], UPDATE],
        each: (repo, i) =>
        {
            if (i !== 0) return null;
            twoZeroLayout(repo);
            const rule = ruleAt(repo, 'alfred-docs-root');
            fs.writeFileSync(rule, readOk(rule).split('.alfred/docs').join('.claude/docs'));   // as 2.0.0 stamped it
            writePointers(repo, '.claude/docs');
            return null;
        },
        inspect: (repo) => ({ ...look(repo), rules: rulesOf(repo) }),
    });
    assert.strictEqual(twoZero.result.rule, '.alfred/docs', outAt(twoZero.outs, 1));
    for (const [name, text] of Object.entries(POINTERS))
        assert.strictEqual(twoZero.result.rules[name], text('.alfred/docs'), `${name} still names .claude/docs:\n${outAt(twoZero.outs, 1)}`);
    assert.strictEqual(twoZero.result.rules['my-own-rule.md'], MINE('.claude/docs'));
});

// The orientation doc's pre-folder home, loose at the docs root (a 0.2.x capture, carried to .alfred/docs/ by the
// data move): an update moves it on to awareness/ (through related-projects/, in the same run) and re-points the generated
// rule that names it to that last home.
test('an update moves the loose orientation doc into awareness/ and re-points its rule; a re-run is quiet', POSIX_ONLY, () =>
{
    const RULE = (p: string): string => `---\ndescription: generated\n---\n\nThe evidence lives in the committed \`${p}\`.\n`;
    const files = (repo: string) => ({
        loose: read(path.join(repo, '.alfred', 'docs', 'PROJECT-RELATED-CONTEXT.md')),
        doc: read(path.join(repo, '.alfred', 'docs', 'awareness', 'RELATED-PROJECTS-AWARENESS.md')),
        watch: read(path.join(repo, '.alfred', 'docs', 'awareness', 'watch.json')),
        passing: fs.existsSync(path.join(repo, '.alfred', 'docs', 'related-projects')),
        rule: read(path.join(repo, '.claude', 'rules', 'alfred-related-context.md')),
    });
    const r = seedRun(['install', 'update', 'update'], SELECTION, {
        args: [['--scope', 'project'], UPDATE, UPDATE],
        each: (repo, i) =>
        {
            if (i === 0)
            {
                put(path.join(repo, '.alfred', 'docs', 'PROJECT-RELATED-CONTEXT.md'), '# Related projects\n');
                put(path.join(repo, '.claude', 'rules', 'alfred-related-context.md'), RULE('.alfred/docs/PROJECT-RELATED-CONTEXT.md'));
            }
            return files(repo);
        },
    });
    assert.deepStrictEqual(stepAt(r.steps, 1), { loose: null, doc: '# Related projects\n', watch: '{\n  "notOwned": [\n    "AGENTS-AWARENESS.md"\n  ]\n}\n', passing: false,
        rule: RULE('.alfred/docs/awareness/RELATED-PROJECTS-AWARENESS.md') }, outAt(r.outs, 1));
    assert.match(outAt(r.outs, 1), /docs migration: \.claude\/rules\/alfred-related-context\.md - 1 path\(s\) re-pointed/);
    assert.deepStrictEqual(stepAt(r.steps, 2), stepAt(r.steps, 1), 'a re-run changed something');
    assert.doesNotMatch(outAt(r.outs, 2), /docs migration/);
});

// The project's sensitive data (<root>/.secrets, `.sensitive-data` before item 3 - the user's ruling of 2026-10-13) is the user's file, not a server's:
// a root change takes it along inline on EVERY route - no launcher owes it a move - into a root whose .gitignore is
// written first, and every install denies the Read tool on it.
test('sensitive data: an older custom root\'s store is carried to .alfred on the plugin and the copy route; a re-run is quiet; the Read deny is written', POSIX_ONLY, () =>
{
    for (const [route, env] of [['plugin', {}], ['copy', COPY_ENV]] as [string, Record<string, string>][])
    {
        const { result: r, outs, steps } = seedRun(['install', 'update', 'update'], SELECTION, {
            env, args: [['--scope', 'project'], UPDATE, UPDATE],
            each: (repo, i) =>
            {
                if (i === 0) { put(path.join(repo, '.alfred', '.secrets'), 'API_TOKEN=tok-abcdef123456\n'); plantR(repo); }
                return { settings: read(path.join(repo, '.claude', 'settings.json')), local: read(path.join(repo, '.claude', 'settings.local.json')), stamp: pendingOf(read(path.join(repo, '.claude', 'alfred-code.stamp')) || '') };
            },
            // the stack's deny rows land in settings.local.json at every scope (mode v2 stage 2)
            inspect: (repo) => ({ ...look(repo), deny: (json(path.join(repo, '.claude', 'settings.local.json')).permissions || {}).deny || [] }),
        });
        assert.strictEqual(r.text('.alfred/.secrets'), 'API_TOKEN=tok-abcdef123456\n', `${route}: moved as it was\n${outAt(outs, 1)}`);
        assert.ok(!r.has('var/data'), `${route}: the emptied folder is gone`);
        assert.doesNotMatch(r.stamp, /^data-root:/m, route);
        assert.ok(!/data-pending: sensitive/.test(r.stamp), `${route}: nothing is owed`);
        assert.ok(r.deny.includes('Read(.secrets)') && r.deny.includes('Read(.sensitive-data)'), `${route}: ${JSON.stringify(r.deny)}`);
        assert.ok(!outs.join('\n').includes('tok-abcdef123456'), `${route}: a value was printed`);
        assert.deepStrictEqual(stepAt(steps, 2), stepAt(steps, 1), `${route}: a re-run changed settings.json or the pending lines`);
    }
});

// The run book's credentials file from before 2026-10-13 moves into the store on any run, both routes - keys named,
// values never printed - and the run book names the store; a re-run says nothing; a clash is said and moves nothing.
test('old credentials: an update moves credentials.local.env into the store and re-points the run book; a re-run is quiet', POSIX_ONLY, () =>
{
    const CAP = (repo: string): string => path.join(repo, '.alfred', 'docs', 'project-capabilities');
    const old = (repo: string): void =>
    {
        put(path.join(CAP(repo), 'credentials.local.env'), 'ADMIN_EMAIL=me@x.io\nADMIN_PASSWORD=pa55-w0rd-xyz\n');
        put(path.join(CAP(repo), '.gitignore'), 'credentials.local.env\n');
        put(path.join(CAP(repo), 'PROJECT-CAPABILITIES.md'), '- Credentials live in: `.alfred/docs/project-capabilities/credentials.local.env`, key `ADMIN_PASSWORD`\n');
    };
    for (const [route, env] of [['plugin', {}], ['copy', COPY_ENV]] as [string, Record<string, string>][])
    {
        const { steps, outs } = seedRun(['install', 'update', 'update'], SELECTION, {
            env, args: [['--scope', 'project'], UPDATE, UPDATE],
            each: (repo, i) =>
            {
                if (i === 0) old(repo);
                // the update also moves the run book to awareness/, and the credentials line is re-pointed there
                return { store: read(path.join(repo, '.alfred', '.secrets')), cred: fs.existsSync(path.join(CAP(repo), 'credentials.local.env')),
                    book: read(path.join(repo, '.alfred', 'docs', 'awareness', 'RUN-AND-DEBUG-AWARENESS.md')), oldBook: fs.existsSync(path.join(CAP(repo), 'PROJECT-CAPABILITIES.md')) };
            },
        });
        // The install itself already moves a file present before it ran; here the file lands after it, so the first update moves it.
        assert.ok(stepAt(steps, 0).cred, route);
        assert.match(outAt(outs, 1), /sensitive data: \.alfred\/docs\/project-capabilities\/credentials\.local\.env -> \.alfred\/\.secrets \(ADMIN_EMAIL, ADMIN_PASSWORD added\); the run book names it now/, `${route}:\n${outAt(outs, 1)}`);
        assert.match(present(stepAt(steps, 1).store), /^ADMIN_PASSWORD=pa55-w0rd-xyz$/m, route);
        assert.ok(!stepAt(steps, 1).cred, route);
        assert.strictEqual(stepAt(steps, 1).book, '- Credentials live in: `.alfred/.secrets`, key `ADMIN_PASSWORD`\n', route);
        assert.ok(!stepAt(steps, 1).oldBook, `${route}: the run book left project-capabilities/`);
        assert.match(outAt(outs, 1), /docs migration \(project awareness\): PROJECT-CAPABILITIES\.md -> /, `${route}:\n${outAt(outs, 1)}`);
        assert.ok(!outs.join('\n').includes('pa55-w0rd-xyz') && !outs.join('\n').includes('me@x.io'), `${route}: a value was printed`);
        assert.doesNotMatch(outAt(outs, 2), /sensitive data:/, `${route}: the re-run says nothing`);
        assert.deepStrictEqual(stepAt(steps, 2), stepAt(steps, 1), route);
    }
    const clash = seedRun(['install', 'update', 'update'], SELECTION, {
        env: COPY_ENV, args: [['--scope', 'project'], UPDATE, UPDATE],
        each: (repo, i) => { if (i === 0) { old(repo); put(path.join(repo, '.alfred', '.secrets'), 'ADMIN_PASSWORD=another\n'); } return read(path.join(repo, '.alfred', '.secrets')); },
    });
    for (const i of [1, 2]) assert.match(outAt(clash.outs, i), /!! sensitive data: \.alfred\/docs\/project-capabilities\/credentials\.local\.env not moved - \.alfred\/\.secrets holds ADMIN_PASSWORD with another value/, outAt(clash.outs, i));
    assert.strictEqual(stepAt(clash.steps, 2), 'ADMIN_PASSWORD=another\n');
});

// Found by the temp-project matrix: a docs root only settings.local.json names is the one a session (and so the capture)
// writes the run book under, while this run's docs root was settings.json's at project scope (R98). Since 2.8.0 that root
// is a hand-set one, kept until update's ask is answered, so the run book is adopted from where it is.
test('old credentials: a run book under a docs root only settings.local.json names is moved too', POSIX_ONLY, () =>
{
    const { steps, outs } = seedRun(['install', 'update'], SELECTION, {
        env: COPY_ENV, args: [['--scope', 'project'], UPDATE],
        each: (repo, i) =>
        {
            if (i === 0)
            {
                put(path.join(repo, '.claude', 'settings.local.json'), JSON.stringify({ env: { ALFRED_CODE_DOCS_PATH: 'handbook' } }));
                put(path.join(repo, 'handbook', 'project-capabilities', 'credentials.local.env'), 'ADMIN_PASSWORD=pa55-w0rd-xyz\n');
            }
            return read(path.join(repo, '.alfred', '.secrets'));
        },
    });
    assert.match(outAt(outs, 1), /!! docs root: handbook was set by hand - nothing moved/, outAt(outs, 1));
    assert.match(outAt(outs, 1), /sensitive data: handbook\/project-capabilities\/credentials\.local\.env -> \.alfred\/\.secrets \(ADMIN_PASSWORD added\)/, outAt(outs, 1));
    assert.match(stepAt(steps, 1) || '', /^ADMIN_PASSWORD=pa55-w0rd-xyz$/m);
});

// Item 3, the phased rename. A 2.10.1 install laid over what this tree's install wrote: the store under its old name, no
// `secrets:` line.
const oldSecrets = (repo: string, text = 'K=v\n'): void =>
{
    fs.rmSync(path.join(repo, '.alfred', '.secrets'), { force: true });
    put(path.join(repo, '.alfred', '.sensitive-data'), text);
    const stampFile = path.join(repo, '.claude', 'alfred-code.stamp');
    fs.writeFileSync(stampFile, readOk(stampFile).replace(/^secrets: .*\n/m, ''));
};
const setStamper = (repo: string, by: string): void =>
{
    const stampFile = path.join(repo, '.claude', 'alfred-code.stamp');
    fs.writeFileSync(stampFile, readOk(stampFile).replace(/^secrets: .*$/m, `secrets: dual ${by}`));
};
// the stack's deny rows land in settings.local.json at every scope (mode v2 stage 2)
const denyRows = (repo: string): string[] => (json(path.join(repo, '.claude', 'settings.local.json')).permissions || {}).deny || [];
const NO_SESSION = { CLAUDE_CODE_SESSION_ID: '' };   // the suite may run inside a session: each run here is its own
// M9: on the plugin route the dual line waits for the core read back at this release, so the listing carries it.
const RELEASE = json(path.join(import.meta.dirname, '..', 'setup-plugin', '.claude-plugin', 'plugin.json')).version;
const coreAt = (version?: string): string => JSON.stringify([{ id: 'alfred-code@envoydev', scope: 'user', enabled: true, ...(version ? { version } : {}) }]);
const CORE_HERE = coreAt(RELEASE);

test('the rename waits one update: dual first, renamed second, nothing third (item 3, Review Focus 2)', POSIX_ONLY, () =>
{
    const { outs, steps } = seedRun(['install', 'update', 'update', 'update'], SELECTION, {
        env: NO_SESSION,
        plugins: CORE_HERE,
        args: [['--scope', 'project'], UPDATE, UPDATE, UPDATE],
        each: (repo, i) => { if (i === 0) oldSecrets(repo); const l = look(repo); return { stamp: l.stamp, oldText: l.text('.alfred/.sensitive-data'), newText: l.text('.alfred/.secrets'), deny: denyRows(repo) }; },
        inspect: look,
    });
    assert.match(stepAt(steps, 1).stamp, /^secrets: dual run-\d+$/m);
    assert.deepStrictEqual([stepAt(steps, 1).oldText, stepAt(steps, 1).newText], ['K=v\n', null], 'phase 1 renames nothing and writes no .secrets');
    assert.match(outAt(outs, 1), /\.sensitive-data becomes \.secrets at the next update/);
    assert.deepStrictEqual([stepAt(steps, 2).oldText, stepAt(steps, 2).newText], [null, 'K=v\n']);
    assert.match(outAt(outs, 2), /renamed \.sensitive-data -> \.secrets - restart any session opened before this update/);
    assert.deepStrictEqual(stepAt(steps, 2).deny.filter((d) => /secrets|sensitive-data/.test(d)).sort(), ['Read(.secrets)', 'Read(.sensitive-data)']);
    assert.doesNotMatch(outAt(outs, 3), /renamed|becomes \.secrets/);
    const strip = (s: string): string => s.replace(/^installed(?:-ms)?: .*$/gm, '');
    assert.strictEqual(strip(stepAt(steps, 3).stamp), strip(stepAt(steps, 2).stamp));
    assert.strictEqual(present(/^secrets: .*$/m.exec(stepAt(steps, 3).stamp))[0], present(/^secrets: .*$/m.exec(stepAt(steps, 1).stamp))[0], 'the stamper is kept as first written');
});

test('a second run in the session that wrote the dual stamp renames nothing; another session renames (item 3)', POSIX_ONLY, () =>
{
    const { outs, steps } = seedRun(['install', 'update', 'update', 'update'], SELECTION, {
        env: { CLAUDE_CODE_SESSION_ID: 'S1' },
        plugins: CORE_HERE,
        args: [['--scope', 'project'], UPDATE, UPDATE, UPDATE],
        each: (repo, i) => { if (i === 0) oldSecrets(repo); if (i === 2) setStamper(repo, 'S0'); return { has: look(repo).has }; },
        inspect: look,
    });
    assert.ok(stepAt(steps, 1).has('.alfred/.sensitive-data') && !stepAt(steps, 1).has('.alfred/.secrets'));
    assert.ok(stepAt(steps, 2).has('.alfred/.sensitive-data') && !stepAt(steps, 2).has('.alfred/.secrets'), 'S1 wrote the stamp: its own second run waits');
    assert.doesNotMatch(outAt(outs, 2), /renamed/);
    assert.ok(stepAt(steps, 3).has('.alfred/.secrets') && !stepAt(steps, 3).has('.alfred/.sensitive-data'), 'a stamp of S0 read by S1 renames');
});

test('the one-time move carries the store under the name it has (item 3)', POSIX_ONLY, () =>
{
    const { result: r, outs } = seedRun(['install', 'update'], SELECTION, {
        env: NO_SESSION,
        plugins: CORE_HERE,
        args: [['--scope', 'project'], UPDATE],
        each: (repo, i) => { if (i === 0) { oldSecrets(repo, 'K=v\n'); plantR(repo); } return null; },
        inspect: look,
    });
    assert.strictEqual(r.text('.alfred/.sensitive-data'), 'K=v\n', outAt(outs, 1));
    assert.ok(!r.has('.alfred/.secrets') && !r.has('var/data'), 'the move renames nothing, and the emptied folder is gone');
});

// M9 (final review): a first dual line on the plugin route needs the core read back at this release or later - an update
// that left the core behind (a managed row, a failed update, no CLI) must not let the next run rename under an old guard.
test('M9: the dual stamp waits until the core plugin reads back at this release, then the rename runs as before', POSIX_ONLY, () =>
{
    const { outs, steps } = seedRun(['install', 'update', 'update', 'update'], SELECTION, {
        env: NO_SESSION,
        plugins: coreAt('2.10.0'),
        args: [['--scope', 'project'], UPDATE, UPDATE, UPDATE],
        each: (repo, i) =>
        {
            if (i === 0) oldSecrets(repo);
            const l = look(repo);
            if (i === 1) fs.writeFileSync(path.join(path.dirname(repo), 'plugins.json'), CORE_HERE);
            return { stamp: l.stamp, has: l.has };
        },
        inspect: look,
    });
    assert.doesNotMatch(stepAt(steps, 1).stamp, /^secrets:/m, 'a core at 2.10.0 records no dual line');
    assert.ok(stepAt(steps, 1).has('.alfred/.sensitive-data') && !stepAt(steps, 1).has('.alfred/.secrets'));
    assert.match(outAt(outs, 1), /sensitive: \.sensitive-data stays - the core plugin reads back at 2\.10\.0, not [\d.]+ or later; the rename waits for an update that finds it there/, outAt(outs, 1));
    assert.doesNotMatch(outAt(outs, 1), /becomes \.secrets at the next update/);
    assert.match(stepAt(steps, 2).stamp, /^secrets: dual run-\d+$/m, 'the core at this release records it');
    assert.ok(stepAt(steps, 2).has('.alfred/.sensitive-data') && !stepAt(steps, 2).has('.alfred/.secrets'), 'and still renames nothing that run');
    assert.match(outAt(outs, 2), /\.sensitive-data becomes \.secrets at the next update/);
    assert.ok(stepAt(steps, 3).has('.alfred/.secrets') && !stepAt(steps, 3).has('.alfred/.sensitive-data'));
});

test('M9: no core row, or one with no version, records no dual line; the copy route needs no read-back', POSIX_ONLY, () =>
{
    for (const [label, plugins] of [['no core row', '[]'], ['no version', coreAt('')]] as [string, string][])
    {
        const { outs, result } = seedRun(['install', 'update'], SELECTION, {
            env: NO_SESSION, plugins,
            args: [['--scope', 'project'], UPDATE],
            each: (repo, i) => { if (i === 0) oldSecrets(repo); return null; },
            inspect: look,
        });
        assert.doesNotMatch(result.stamp, /^secrets:/m, label);
        assert.match(outAt(outs, 1), /\.sensitive-data stays - the core plugin reads back at (nothing|\?), not/, `${label}: ${outAt(outs, 1)}`);
    }
    const copy = seedRun(['install', 'update'], SELECTION, {
        env: { ...COPY_ENV, ...NO_SESSION },
        args: [['--scope', 'project'], UPDATE],
        each: (repo, i) => { if (i === 0) oldSecrets(repo); return null; },
        inspect: look,
    });
    assert.match(copy.result.stamp, /^secrets: dual run-\d+$/m, 'hooks copied from this snapshot are this release');
    assert.match(outAt(copy.outs, 1), /\.sensitive-data becomes \.secrets at the next update/);
});

// ------------------------------------------------------------------ the fixed root (2026-11-11)
// The data root is always `.alfred`. An older install whose data sits under R is this seed's own install with its folder
// renamed to R, the key and the stamp's line naming it - what a 3.10.0 run with a custom root left.
function plantR(repo: string, R = 'var/data', { docsKey = null }: { docsKey?: string | null } = {}): null
{
    const to = plantOlderRoot(repo, R);
    if (docsKey)
    {
        const file = path.join(repo, '.claude', 'settings.json');
        const settings = json(file);
        settings.env.ALFRED_CODE_DOCS_PATH = docsKey;
        fs.writeFileSync(file, JSON.stringify(settings, null, 2));
    }
    put(path.join(to, 'docs', 'awareness', 'NOTES.md'), '# notes\n');
    put(path.join(to, 'state', 'approvals', 'a.json'), '{}\n');
    return null;
}
const under = (snap: Snapshot, prefix: string): string[] => [...snap].filter(([k]) => k.startsWith(`${prefix}/`)).map(([k, v]) => `${k}=${v}`).sort();
const withoutDates = (snap: Snapshot): string[] => [...snap].map(([k, v]) => `${k}=${k.endsWith('alfred-code.stamp') ? String(v).replace(/^installed(-ms)?: .*$/gm, '') : v}`).sort();

test('fixed root: an update over a custom root moves it and prints the line', POSIX_ONLY, () =>
{
    const { result: r, outs } = seedRun(['install', 'update', 'update'], SELECTION, {
        args: [['--scope', 'project'], UPDATE, UPDATE],
        each: (repo, i) => (i === 0 ? plantR(repo) : i === 1 ? withoutDates(snapshot(repo)) : null),
        inspect: (repo) => ({ ...look(repo), held: path.relative(repo, heldFile(path.join(repo, '.alfred'))).split(path.sep).join('/') }),
    });
    assert.match(outAt(outs, 1), /^==> {3}data root: moved var\/data to \.alfred$/m, outAt(outs, 1));
    for (const rel of ['.alfred/docs/awareness/NOTES.md', '.alfred/state/approvals/a.json', r.held, '.alfred/.secrets', '.alfred/.gitignore'])
        assert.ok(r.has(rel), `${rel} under .alfred`);
    assert.ok(!r.has('var/data'), 'the old folder is gone');
    assert.notStrictEqual(r.env.ALFRED_CODE_DATA_PATH, 'var/data', 'the key no longer names the old folder');
    assert.doesNotMatch(r.stamp, /^data-root: var\/data$/m);
    assert.strictEqual(r.rule, '.alfred/docs');
    assert.doesNotMatch(outAt(outs, 2), /data root: moved/, 'a second run moves nothing');
});

// Review C1, end to end: what the old folder keeps stays ignored, and no later step of the run reads that folder as the
// data root again (its ignore file is the only thing of the stack's left in it).
test('fixed root: an update over a custom root that keeps an older server\'s folder leaves it ignored and writes nothing back', POSIX_ONLY, () =>
{
    const { result: r, outs } = seedRun(['install', 'update', 'update'], SELECTION, {
        args: [['--scope', 'project'], UPDATE, UPDATE],
        each: (repo, i) => { if (i === 0) { plantR(repo); put(path.join(repo, 'var', 'data', 'serena', 'project.yml'), 'p\n'); } return null; },
        inspect: (repo) => ({
            left: fs.readdirSync(path.join(repo, 'var', 'data')).sort(),
            ignored: spawnSync('git', ['check-ignore', '-q', '--', 'var/data/serena/project.yml'], { cwd: repo }).status,
            docs: fs.existsSync(path.join(repo, '.alfred', 'docs', 'awareness', 'NOTES.md')),
        }),
    });
    assert.match(outAt(outs, 1), /^==> {3}data root: moved var\/data to \.alfred, var\/data keeps serena - not the stack's, still under its \.gitignore$/m, outAt(outs, 1));
    assert.deepStrictEqual(r.left, ['.gitignore', 'serena'], 'no later step wrote into the old folder');
    assert.strictEqual(r.ignored, 0, 'git still ignores what the old folder keeps');
    assert.ok(r.docs, 'the docs are under .alfred');
    assert.doesNotMatch(outAt(outs, 2), /data root:/, outAt(outs, 2));
});

test('fixed root: --print-plan and uninstall over a custom root move nothing and print their line', POSIX_ONLY, () =>
{
    const { result, steps, outs } = seedRun(['install', 'update', 'uninstall'], SELECTION, {
        args: [['--scope', 'project'], [...UPDATE, '--print-plan'], []],
        each: (repo, i) => { if (i === 0) plantR(repo); return { tree: under(snapshot(repo), 'var/data'), alfred: fs.existsSync(path.join(repo, '.alfred')), held: path.basename(heldFile(path.join(repo, 'var', 'data'))) }; },
        inspect: (repo) => under(snapshot(repo), 'var/data'),
    });
    assert.match(outAt(outs, 1), /^==> data root: var\/data moves to \.alfred at the next update$/m, outAt(outs, 1));
    assert.deepStrictEqual(stepAt(steps, 1).tree, stepAt(steps, 0).tree, 'a plan moves nothing');
    assert.strictEqual(stepAt(steps, 1).alfred, false, 'a plan makes no .alfred');
    assert.match(outAt(outs, 2), /^==> data root: var\/data is left where it is - a later install uses \.alfred$/m, outAt(outs, 2));
    // The uninstall takes back the values its ledger records in .variables, under this folder as under .alfred; the rest
    // of the folder - the docs, the state, the store, the ignore file - is the user's and stays byte for byte.
    const held = stepAt(steps, 0).held;
    const kept = (tree: string[]): string[] => tree.filter((row) => !row.startsWith(`var/data/${held}=`));
    assert.deepStrictEqual(kept(result), kept(stepAt(steps, 0).tree), 'the uninstall leaves the folder where it is');
    assert.ok(result.some((row) => row.startsWith('var/data/docs/awareness/NOTES.md=')));
});

test('fixed root: --data-path and --data-move are ignored with one line each', POSIX_ONLY, () =>
{
    const run = (extra: string[]) => seedRun(['install', 'update'], SELECTION, {
        args: [['--scope', 'project'], [...UPDATE, ...extra]],
        inspect: (repo) => withoutDates(snapshot(repo)),
    });
    const flagged = run(['--data-path', 'x', '--data-move', 'move']);
    assert.match(outAt(flagged.outs, 1), /--data-path ignored - the data root is always \.alfred/);
    assert.match(outAt(flagged.outs, 1), /--data-move ignored - the data root is always \.alfred/);
    assert.strictEqual(flagged.code, 0);
    assert.deepStrictEqual(flagged.result, run([]).result, 'the tree equals a run without them');
});

test('fixed root: validate\'s checks, init\'s plan and --print-plan over a custom root read R/docs', POSIX_ONLY, () =>
{
    const { steps, outs } = seedRun(['install', 'update'], SELECTION, {
        args: [['--scope', 'project'], [...UPDATE, '--print-plan']],
        each: (repo, i) =>
        {
            if (i === 0) plantR(repo);
            // library-check, agents-md-check, init-plan, the preflight and stamp-docs-root all resolve through this one.
            return resolveDocsRoot(repo, 'project');
        },
    });
    assert.deepStrictEqual(steps, ['var/data/docs', 'var/data/docs']);
    assert.doesNotMatch(outAt(outs, 1), /\.alfred\/docs/);
});

test('fixed root: a leftover docs key under a moved source is drained from its new place', POSIX_ONLY, () =>
{
    const { result: r, outs } = seedRun(['install', 'update'], SELECTION, {
        args: [['--scope', 'project'], UPDATE],
        each: (repo, i) => (i === 0 ? plantR(repo, 'var/data', { docsKey: 'var/data/docs' }) : null),
        inspect: look,
    });
    assert.ok(r.has('.alfred/docs/awareness/NOTES.md'), outAt(outs, 1));
    assert.strictEqual(r.env.ALFRED_CODE_DOCS_PATH, undefined, 'the docs key goes');
    assert.strictEqual(r.rule, '.alfred/docs');
    assert.ok(!r.has('var/data'));
});

// The key's writes are gone: no run puts a path into a settings file, an update takes the retired key out of both
// project files, and the stamp names no folder.
const PATH_KEYS = ['ALFRED_CODE_DATA_PATH', 'ALFRED_CODE_DOCS_PATH'];
const SCOPES = ['project', 'user', 'local'];
const settingsOf = (repo: string) => ({
    shared: read(path.join(repo, '.claude', 'settings.json')),
    local: read(path.join(repo, '.claude', 'settings.local.json')),
    account: read(path.join(path.dirname(repo), 'acct', 'settings.json')),
});
// A settings file's parsed object without the retired key - and without an `env` the key was alone in.
const minusKey = (text: string | null): object =>
{
    const data = JSON.parse(text || '{}') as { env?: Record<string, string> };
    if (data.env) { delete data.env.ALFRED_CODE_DATA_PATH; if (!Object.keys(data.env).length) delete data.env; }
    return data;
};

test('fixed root: no installer run writes a path key', POSIX_ONLY, () =>
{
    for (const scope of SCOPES)
    {
        const { result } = seedRun('install', SELECTION, { args: ['--scope', scope], inspect: settingsOf });
        for (const [name, text] of Object.entries(result))
            for (const key of PATH_KEYS) assert.ok(!String(text || '').includes(key), `${scope}: ${name} holds ${key}`);
    }
});

test('fixed root: an update removes the key from both project files at every scope', POSIX_ONLY, () =>
{
    for (const scope of SCOPES)
    {
        const { steps, result } = seedRun(['install', 'update'], SELECTION, {
            args: [['--scope', scope], ['--scope', scope, '--installed-only']],
            each: (repo, i) =>
            {
                if (i !== 0) return null;
                for (const name of ['settings.json', 'settings.local.json'])
                {
                    const file = path.join(repo, '.claude', name);
                    const data = json(file);
                    data.env = { ...(data.env || {}), ALFRED_CODE_DATA_PATH: '.alfred' };
                    fs.writeFileSync(file, JSON.stringify(data, null, 2));
                }
                return settingsOf(repo);
            },
            inspect: settingsOf,
        });
        for (const name of ['shared', 'local'] as const)
        {
            assert.ok(!String(result[name] || '').includes('ALFRED_CODE_DATA_PATH'), `${scope}: ${name} still holds the key`);
            assert.deepStrictEqual(minusKey(result[name]), minusKey(stepAt(steps, 0)[name]), `${scope}: ${name} - every other key and hook as it was`);
        }
    }
});

// Review I1: the update routes pass no --scope, so the scope is the stamp's - and it must be read before the move, or a
// local-scope update takes the folder the team's settings file names.
test('fixed root: an update with no --scope takes the stamp\'s scope before the move - a local install leaves the team\'s folder', POSIX_ONLY, () =>
{
    const { steps, result, outs, code } = seedRun(['install', 'update'], SELECTION, {
        args: [['--scope', 'local'], ['--installed-only']],
        each: (repo, i) => { if (i === 0) plantR(repo); return under(snapshot(repo), 'var/data'); },
        inspect: (repo) => ({ tree: under(snapshot(repo), 'var/data'), alfred: fs.existsSync(path.join(repo, '.alfred')), stamp: read(path.join(repo, '.claude', 'alfred-code.stamp')) }),
        failOk: true,
    });
    assert.match(present(result.stamp), /^scope: local$/m, 'the install under test is a local-scope one');
    assert.match(outAt(outs, 1), /!! data root: var\/data is the team's \(named in \.claude\/settings\.json\) - a project-scope update moves it; nothing changed/, outAt(outs, 1));
    assert.notStrictEqual(code, 0, 'the run stops');
    assert.deepStrictEqual(result.tree, stepAt(steps, 0), 'the folder is byte-identical');
    assert.strictEqual(result.alfred, false, 'and no .alfred was made');
});

test('fixed root: the stamp carries no data line', POSIX_ONLY, () =>
{
    const { result } = seedRun('install', SELECTION, { args: ['--scope', 'project'], inspect: look });
    assert.doesNotMatch(result.stamp, /^data-(root|pending|move):/m);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'older-stamp-'));
    try
    {
        const older = path.join(dir, 'alfred-code.stamp');
        fs.writeFileSync(older, 'version: 3.10.0\ndata-root: var/data\ndata-move: kept\n');
        const lines = readDataLines(older);
        assert.strictEqual(lines.root, 'var/data', 'an older stamp\'s line is still read');
        assert.ok(!('kept' in lines), 'the kept line names no root and is dropped unread');
    }
    finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// Review Focus 1: once the move ran nothing names the old folder, so a file that appears there later is the user's.
test('fixed root: a folder nothing names is never a source', POSIX_ONLY, () =>
{
    const { steps, result, outs } = seedRun(['install', 'update', 'update'], SELECTION, {
        args: [['--scope', 'project'], UPDATE, UPDATE],
        each: (repo, i) =>
        {
            if (i === 0) return plantR(repo);
            put(path.join(repo, 'var', 'data', 'state', 'x.json'), '{}\n');
            return under(snapshot(repo), 'var/data');
        },
        inspect: (repo) => under(snapshot(repo), 'var/data'),
    });
    assert.match(outAt(outs, 1), /data root: moved var\/data to \.alfred/, outAt(outs, 1));
    assert.doesNotMatch(outAt(outs, 2), /data root:/, outAt(outs, 2));
    assert.deepStrictEqual(result, stepAt(steps, 1), 'the folder is byte-identical');
    assert.ok(result.some((row) => row.startsWith('var/data/state/x.json=')));
});
