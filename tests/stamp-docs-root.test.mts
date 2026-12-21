import assert from 'node:assert';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import * as library from '../scripts/install/library.mts';
import * as stampLib from '../scripts/install/stamp-command.mts';
import { putWorkspace } from './workspace-fixture.mts';
import { heldFile, heldValues } from './variables-fixture.mts';

const { hashItem } = library;
const { renderStamp } = stampLib;

const SCRIPT = path.join(import.meta.dirname, '..', 'scripts', 'stamp-docs-root.js');
const SOURCE_RULE = path.join(import.meta.dirname, '..', 'stack', 'rules', 'alfred-docs-root.md');

// A minimal install stamp naming ONE library rule hash, so a test can assert whether this script
// re-records it after it rewrites the rule the stamp is naming.
function writeStamp(claudeDir: string, rulesHash: Record<string, string | null>): void
{
    fs.writeFileSync(path.join(claudeDir, 'alfred-code.stamp'), renderStamp({
        repoUrl: 'https://example.invalid/r', ref: 'main', sha: 'a'.repeat(40), version: '1.0.0', installed: '2026-09-24T00:00:00Z',
        action: 'install', scope: 'project', hooks: [], alwaysRules: [], picked: {},
        library: { skills: {}, agents: {}, rules: rulesHash },
    }));
}
const libraryRulesLine = (claudeDir: string): string | undefined => (/^library-rules: (.*)$/m.exec(fs.readFileSync(path.join(claudeDir, 'alfred-code.stamp'), 'utf8')) || [])[1];

// Every temp root a case makes, removed once the file's tests end: five cases keep no finally of their own.
const ROOTS: string[] = [];
test.after(() => { for (const root of ROOTS) fs.rmSync(root, { recursive: true, force: true }); });
const tempRoot = (prefix: string): string =>
{
    const root = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
    ROOTS.push(root);
    return root;
};

function makeProject(settings: string | null): string
{
    const root = tempRoot('stamp-');
    fs.mkdirSync(path.join(root, '.claude', 'rules'), { recursive: true });
    fs.copyFileSync(SOURCE_RULE, path.join(root, '.claude', 'rules', 'alfred-docs-root.md'));
    if (settings !== null) fs.writeFileSync(path.join(root, '.claude', 'settings.json'), settings);
    return root;
}

const run = (root: string): string => execFileSync('node', [SCRIPT, root], { encoding: 'utf8' });
const stampLine = (root: string): string => fs.readFileSync(path.join(root, '.claude', 'rules', 'alfred-docs-root.md'), 'utf8')
    .split('\n').find(l => l.includes("This install's root")) ?? '';

test('stamps the placeholder with the settings env value', () => {
    const root = makeProject('{"env":{"ALFRED_CODE_DOCS_PATH":"docs"}}');
    run(root);
    assert.match(stampLine(root), /This install's root: `docs`/);
});

test('missing settings, missing key, and broken JSON all stamp the default', () => {
    for (const settings of [null, '{"env":{}}', '{broken'])
    {
        const root = makeProject(settings);
        run(root);
        assert.match(stampLine(root), /This install's root: `\.alfred\/docs`/, `settings=${settings}`);
    }
});

test('re-stamps an already stamped value after an env change (the configure path)', () => {
    const root = makeProject('{"env":{"ALFRED_CODE_DOCS_PATH":"docs"}}');
    run(root);
    fs.writeFileSync(path.join(root, '.claude', 'settings.json'), '{"env":{"ALFRED_CODE_DOCS_PATH":"team/docs"}}');
    run(root);
    assert.match(stampLine(root), /This install's root: `team\/docs`/);
});

test('missing rule file is a fail-soft no-op with exit 0', () => {
    const root = tempRoot('stamp-');
    const out = run(root);
    assert.match(out, /nothing to stamp/);
});

// R29: the installer hashes alfred-docs-root.md AFTER it substitutes the placeholder - this
// script does the same substitution again, LATER (init's step 11, a re-stamp after the walk
// applied a different docs root than the install ran with), so it must re-record the hash too, or
// the very next library check reads the rule as drift for a rewrite the installer's own protocol
// asked for.
test('re-records the stamp\'s library-rules hash for alfred-docs-root when it re-stamps the rule', () => {
    const root = makeProject('{"env":{"ALFRED_CODE_DOCS_PATH":"docs"}}');
    const claudeDir = path.join(root, '.claude');
    const rulePath = path.join(claudeDir, 'rules', 'alfred-docs-root.md');
    try
    {
        run(root);
        writeStamp(claudeDir, { 'alfred-docs-root': hashItem(rulePath) });
        // The applied docs root differs from what the install ran with - init's own trigger.
        fs.writeFileSync(path.join(claudeDir, 'settings.json'), '{"env":{"ALFRED_CODE_DOCS_PATH":"team/docs"}}');
        run(root);
        assert.match(stampLine(root), /This install's root: `team\/docs`/, 'the rule itself was re-stamped');
        assert.strictEqual(libraryRulesLine(claudeDir), `alfred-docs-root=${hashItem(rulePath)}`,
            'the stamp must carry the hash of the rule AS RE-STAMPED, not the value recorded before this run touched it');
    }
    finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('a stamp naming no other rule, or none at all, is left alone beyond the one key it owns', () => {
    const root = makeProject('{"env":{"ALFRED_CODE_DOCS_PATH":"docs"}}');
    const claudeDir = path.join(root, '.claude');
    try
    {
        run(root);
        writeStamp(claudeDir, { 'alfred-docs-root': 'deadbeef', 'alfred-git': 'cafef00d' });
        fs.writeFileSync(path.join(claudeDir, 'settings.json'), '{"env":{"ALFRED_CODE_DOCS_PATH":"team/docs"}}');
        run(root);
        const recorded = libraryRulesLine(claudeDir);
        assert.ok(recorded !== undefined, 'the stamp still carries a library-rules line');
        assert.match(recorded, /alfred-git=cafef00d/, 'a sibling rule\'s recorded hash is untouched');
        assert.doesNotMatch(recorded, /alfred-docs-root=deadbeef/, 'the owned key was updated');
    }
    finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('no stamp, or a stamp with no library-rules line, is left alone - nothing to correct yet', () => {
    const root = makeProject('{"env":{"ALFRED_CODE_DOCS_PATH":"docs"}}');
    try
    {
        run(root); // no stamp on disk at all
        assert.ok(!fs.existsSync(path.join(root, '.claude', 'alfred-code.stamp')));
        fs.writeFileSync(path.join(root, '.claude', 'alfred-code.stamp'), 'sha: abc\nversion: 1.0.0\npicked-skills: demo\n');
        const before = fs.readFileSync(path.join(root, '.claude', 'alfred-code.stamp'), 'utf8');
        fs.writeFileSync(path.join(root, '.claude', 'settings.json'), '{"env":{"ALFRED_CODE_DOCS_PATH":"team/docs"}}');
        run(root);
        assert.strictEqual(fs.readFileSync(path.join(root, '.claude', 'alfred-code.stamp'), 'utf8'), before, 'a stamp with nothing to correct is byte-for-byte untouched');
    }
    finally { fs.rmSync(root, { recursive: true, force: true }); }
});

// --reprobe-versioning: the docs-versioning seed is probed at the path the file held when the INSTALL ran, and on
// the setup route the user's chosen docs root is applied afterwards. The walk that moves the path re-probes at the
// new one - and only when its own run seeded the key, so a decision an earlier install wrote is never re-probed.
const gitIn = (root: string, ...args: string[]): string => execFileSync('git', ['-c', 'user.email=t@e.com', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', ...args], { cwd: root, encoding: 'utf8' });
// The flag carries the value the install SEEDED, and the script refuses when the file holds anything else: the
// condition that an existing install is never switched silently is then machine-checked, not advisory prose.
const reprobe = (root: string, seeded = 'local'): string => execFileSync('node', [SCRIPT, root, '--reprobe-versioning', seeded], { encoding: 'utf8' });
const envOf = (root: string): Record<string, string | undefined> => JSON.parse(fs.readFileSync(path.join(root, '.claude', 'settings.json'), 'utf8')).env;
// Since 3.0.0 the key is one of the stack's variables (workspace roles and variables, D5): the seed and the re-probe
// write the variables file in <data root>, and the decision they guard is the team's - that file, then settings.json beneath it.
const varsFile = (root: string): string => heldFile(path.join(root, '.alfred'));
// An older install's file, planted on purpose: the run under test must keep it as the dotenv file it is.
const oldVarsFile = (root: string): string => path.join(root, '.alfred', '.variables');
const varsIn = (root: string): Record<string, string | undefined> => heldValues(path.join(root, '.alfred'));
// The line a seed prints names the file it wrote, as `.alfred/<file>`: a regex for it, whichever file holds the values.
const seededAt = (root: string, rest: string): RegExp => new RegExp(`${`.alfred/${path.basename(varsFile(root))}`.replace(/\./g, '\\.').replace('/', '\\/')}: ${rest}`);
const teamOf = (root: string): string | undefined => varsIn(root).ALFRED_CODE_DOCS_VERSIONING ?? envOf(root).ALFRED_CODE_DOCS_VERSIONING;

// `domain` names the ONE folder the committed docs live in - 'architecture' carries no watch.json (it is
// grandfathered in), any other folder is a domain only because of the watch.json written beside its doc.
function projectWithCommittedDocs(docsPath: string, versioning: string, domain = 'architecture')
{
    const root = makeProject(JSON.stringify({ env: { ALFRED_CODE_DOCS_PATH: docsPath, ALFRED_CODE_DOCS_VERSIONING: versioning } }));
    gitIn(root, 'init', '-q', '-b', 'develop', '.');
    fs.mkdirSync(path.join(root, docsPath, domain), { recursive: true });
    fs.writeFileSync(path.join(root, docsPath, domain, 'ARCHITECTURE.md'), '# Map\n');
    if (domain !== 'architecture') fs.writeFileSync(path.join(root, docsPath, domain, 'watch.json'), '{}\n');
    gitIn(root, 'add', '-A');
    gitIn(root, 'commit', '-qm', 'docs');
    return root;
}

test('--reprobe-versioning re-reads the mode at the docs path that ended up in the file', () => {
    const root = projectWithCommittedDocs('docs', 'local');   // seeded against .alfred/docs, then the path moved
    try
    {
        assert.match(reprobe(root), /docs versioning re-probed at docs\/: 'git'/);
        assert.strictEqual(teamOf(root), 'git');
        assert.match(reprobe(root, 'git'), /docs versioning already 'git' at docs\//, 'a second run says so and rewrites nothing');
        assert.match(reprobe(root), /holds 'git', not the 'local'/, 'and the same command twice stops at the guard');
        assert.strictEqual(teamOf(root), 'git');
    }
    finally { fs.rmSync(root, { recursive: true, force: true }); }
});

// Task 14 / whole-branch review finding 2: the re-probe is the mechanism that CORRECTS a wrong seed, and it
// carried the same architecture-only blind spot - so a project documented in code-style/ alone kept the 'local'
// a fresh install always seeds, and wrote branch overlays into a docs root git versions. Any DOMAIN counts now
// (a watch.json is what makes one), and a committed folder that is no domain still counts for nothing.
test('--reprobe-versioning reads committed docs in any domain, and a watch-less folder is no domain', () => {
    const style = projectWithCommittedDocs('docs', 'local', 'code-style');
    const quality = projectWithCommittedDocs('docs', 'local', 'quality');
    try
    {
        assert.match(reprobe(style), /docs versioning re-probed at docs\/: 'git'/, 'code-style/ alone is committed docs');
        assert.strictEqual(teamOf(style), 'git');
        fs.rmSync(path.join(quality, 'docs', 'quality', 'watch.json'));   // the findings folder never carries one
        fs.mkdirSync(path.join(quality, 'docs', 'architecture'));
        fs.writeFileSync(path.join(quality, 'docs', 'architecture', 'ARCHITECTURE.md'), '# Map\n');   // an UNTRACKED domain beside it
        assert.match(reprobe(quality), /docs versioning already 'local' at docs\//, 'a folder with no watch.json is no domain, so the untracked architecture/ decides');
        assert.strictEqual(teamOf(quality), 'local');
    }
    finally { for (const d of [style, quality]) fs.rmSync(d, { recursive: true, force: true }); }
});

test('--reprobe-versioning refuses when the file holds a value this run did not seed', () => {
    const root = projectWithCommittedDocs('docs', 'local');   // a decision already in the file
    try
    {
        const out = reprobe(root, 'git');                     // ... and an install that seeded something else
        assert.match(out, /holds 'local', not the 'git'/);
        assert.strictEqual(envOf(root).ALFRED_CODE_DOCS_VERSIONING, 'local', 'a decision is never re-probed away');
        assert.match(execFileSync('node', [SCRIPT, root, '--reprobe-versioning'], { encoding: 'utf8' }),
            /needs the value the install seeded/, 'and the flag without its value probes nothing');
        assert.strictEqual(envOf(root).ALFRED_CODE_DOCS_VERSIONING, 'local');
    }
    finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('--reprobe-versioning is a no-op where there is no key, no repo or no project root', () => {
    const noKey = makeProject('{"env":{"ALFRED_CODE_DOCS_PATH":"docs"}}');
    const noRepo = makeProject('{"env":{"ALFRED_CODE_DOCS_PATH":"docs","ALFRED_CODE_DOCS_VERSIONING":"git"}}');
    const acct = fs.mkdtempSync(path.join(os.tmpdir(), 'stamp-acct-'));
    try
    {
        assert.match(reprobe(noKey), /no ALFRED_CODE_DOCS_VERSIONING/);
        assert.strictEqual(envOf(noKey).ALFRED_CODE_DOCS_VERSIONING, undefined, 'a key nobody set is never introduced here');
        assert.match(reprobe(noRepo, 'git'), /not a git repository/);
        assert.strictEqual(envOf(noRepo).ALFRED_CODE_DOCS_VERSIONING, 'git', 'and the value is left alone');
        fs.mkdirSync(path.join(acct, 'rules'), { recursive: true });
        fs.copyFileSync(SOURCE_RULE, path.join(acct, 'rules', 'alfred-docs-root.md'));
        fs.writeFileSync(path.join(acct, 'settings.json'), '{"env":{"ALFRED_CODE_DOCS_VERSIONING":"git"}}');
        const out = execFileSync('node', [SCRIPT, '--claude-dir', acct, '--reprobe-versioning'], { encoding: 'utf8' });
        assert.match(out, /needs a project root/, 'a global install has no repo to probe');
    }
    finally { for (const d of [noKey, noRepo, acct]) fs.rmSync(d, { recursive: true, force: true }); }
});

// --seed-versioning: the MISSING-row case validate.md (and any other reader) uses instead of the environment.json
// catalog constant - the value is DETECTED, not asked, so a reader offering the catalog default would write 'git'
// over a project whose docs are kept out of git, the exact switch the rule forbids.
const seed = (root: string): string => execFileSync('node', [SCRIPT, root, '--seed-versioning'], { encoding: 'utf8' });

test('--seed-versioning writes the probed value when the key is absent', () => {
    const uncommitted = makeProject(JSON.stringify({ env: { ALFRED_CODE_DOCS_PATH: 'docs' } }));
    const fresh = makeProject(JSON.stringify({ env: { ALFRED_CODE_DOCS_PATH: 'docs' } }));
    const ignored = makeProject(JSON.stringify({ env: { ALFRED_CODE_DOCS_PATH: 'docs' } }));
    try
    {
        // absent + uncommitted docs (a domain exists, none tracked) -> local
        gitIn(uncommitted, 'init', '-q', '-b', 'develop', '.');
        fs.mkdirSync(path.join(uncommitted, 'docs', 'architecture'), { recursive: true });
        fs.writeFileSync(path.join(uncommitted, 'docs', 'architecture', 'ARCHITECTURE.md'), '# Map\n');
        assert.match(seed(uncommitted), seededAt(uncommitted, "ALFRED_CODE_DOCS_VERSIONING seeded 'local' at docs\\/ - the docs are kept out of git"));
        assert.strictEqual(varsIn(uncommitted).ALFRED_CODE_DOCS_VERSIONING, 'local');

        // absent + a fresh, non-ignored root -> git
        gitIn(fresh, 'init', '-q', '-b', 'develop', '.');
        fs.writeFileSync(path.join(fresh, 'README.md'), '# repo\n');
        gitIn(fresh, 'add', '-A');
        gitIn(fresh, 'commit', '-qm', 'seed');
        assert.match(seed(fresh), /ALFRED_CODE_DOCS_VERSIONING seeded 'git' at docs\/ - the docs are not kept out of git/);
        assert.strictEqual(varsIn(fresh).ALFRED_CODE_DOCS_VERSIONING, 'git');

        // absent + a folder-only ignore pattern naming the root itself, root not created -> local (the trailing-slash probe)
        gitIn(ignored, 'init', '-q', '-b', 'develop', '.');
        fs.writeFileSync(path.join(ignored, '.gitignore'), 'docs/\n');
        fs.writeFileSync(path.join(ignored, 'README.md'), '# repo\n');
        gitIn(ignored, 'add', '-A');
        gitIn(ignored, 'commit', '-qm', 'seed');
        assert.match(seed(ignored), /ALFRED_CODE_DOCS_VERSIONING seeded 'local' at docs\/ - the docs are kept out of git/);
        assert.strictEqual(varsIn(ignored).ALFRED_CODE_DOCS_VERSIONING, 'local');
        assert.ok(!fs.existsSync(path.join(ignored, 'docs')), 'the probe never creates the root it is checking');
    }
    finally { for (const d of [uncommitted, fresh, ignored]) fs.rmSync(d, { recursive: true, force: true }); }
});

// Mode v2 stage 2 (Task 7): where git ignores the data root the seed lands in settings.local.json, the stack's file at every
// scope, and the line names it; settings.json is left as it was.
test('--seed-versioning under an ignored data root writes and names settings.local.json env', () => {
    const root = makeProject(JSON.stringify({ env: { ALFRED_CODE_DOCS_PATH: 'docs' } }));
    try
    {
        gitIn(root, 'init', '-q', '-b', 'develop', '.');
        fs.writeFileSync(path.join(root, '.gitignore'), '.alfred/\n');
        const before = fs.readFileSync(path.join(root, '.claude', 'settings.json'), 'utf8');
        assert.match(seed(root), /^stamp-docs-root: settings\.local\.json env: ALFRED_CODE_DOCS_VERSIONING seeded/m);
        assert.strictEqual(fs.readFileSync(path.join(root, '.claude', 'settings.json'), 'utf8'), before);
        assert.ok(JSON.parse(fs.readFileSync(path.join(root, '.claude', 'settings.local.json'), 'utf8')).env.ALFRED_CODE_DOCS_VERSIONING);
    }
    finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('--seed-versioning leaves an existing value untouched, byte for byte', () => {
    const root = makeProject('{"env":{"ALFRED_CODE_DOCS_PATH":"docs","ALFRED_CODE_DOCS_VERSIONING":"local"}}');
    const before = fs.readFileSync(path.join(root, '.claude', 'settings.json'));
    try
    {
        assert.match(seed(root), /already 'local' - nothing seeded/);
        assert.deepStrictEqual(fs.readFileSync(path.join(root, '.claude', 'settings.json')), before, 'a decision is never rewritten, not even reformatted');
    }
    finally { fs.rmSync(root, { recursive: true, force: true }); }
});

// Workspace versioning D10: a linked child whose workspace root answers the key holds no seed of its own.
function linkedChild(rootText: string | null, childText?: string)
{
    const top = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'stamp-ws-')));
    const ws = path.join(top, 'ws');
    const child = path.join(ws, 'api');
    for (const dir of [ws, child]) fs.mkdirSync(path.join(dir, '.claude'), { recursive: true });
    for (const dir of [ws, child]) fs.mkdirSync(path.join(dir, '.alfred'), { recursive: true });
    fs.writeFileSync(path.join(child, '.claude', 'settings.json'), '{"env":{"ALFRED_CODE_DOCS_PATH":"docs"}}');
    for (const dir of [ws, child]) fs.writeFileSync(path.join(dir, '.claude', 'alfred-code.stamp'), 'sha: x\nmanaged-env: \n');
    fs.mkdirSync(path.join(child, '.claude', 'rules'), { recursive: true });
    fs.copyFileSync(SOURCE_RULE, path.join(child, '.claude', 'rules', 'alfred-docs-root.md'));
    gitIn(child, 'init', '-q', '-b', 'develop', '.');
    putWorkspace(ws, { children: ['api'] });
    putWorkspace(child, { parent: '..' });
    if (rootText !== null) fs.writeFileSync(path.join(ws, '.alfred', '.variables'), rootText);
    if (childText !== undefined) fs.writeFileSync(path.join(child, '.alfred', '.variables'), childText);
    return { top, child };
}
const seedIn = (root: string, acct: string): string => execFileSync('node', [SCRIPT, root, '--seed-versioning'], { encoding: 'utf8', env: { ...process.env, ALFRED_CODE_WORKSPACE: '1', CLAUDE_CONFIG_DIR: acct } });
const lastLine = (text: string): string | undefined => text.trim().split('\n').pop();

test('--seed-versioning writes nothing when the chain answers', () => {
    const at = linkedChild('ALFRED_CODE_DOCS_VERSIONING=local\n');
    try
    {
        const acct = path.join(at.top, 'acct');
        assert.strictEqual(lastLine(seedIn(at.child, acct)), 'stamp-docs-root: docs versioning: local from the workspace - nothing seeded');
        assert.ok(!fs.existsSync(heldFile(path.join(at.child, '.alfred'))), 'no own line is written');
        assert.ok(!fs.existsSync(path.join(at.child, '.claude', 'settings.local.json')), 'and no settings.local.json value');
        assert.strictEqual(lastLine(seedIn(at.child, acct)), 'stamp-docs-root: docs versioning: local from the workspace - nothing seeded', 'a re-run says the same');
    }
    finally { fs.rmSync(at.top, { recursive: true, force: true }); }
});

test('--seed-versioning does not say \'from the workspace\' to a firm local-scope child whose value differs from the workspace\'s', () => {
    const at = linkedChild('ALFRED_CODE_DOCS_VERSIONING=git\n');
    try
    {
        fs.writeFileSync(path.join(at.child, '.claude', 'alfred-code.stamp'), 'sha: x\nscope: local\nmanaged-env: \n');
        const out = seedIn(at.child, path.join(at.top, 'acct'));
        assert.doesNotMatch(out, /from the workspace/, out);
        assert.match(out, /ALFRED_CODE_DOCS_VERSIONING (seeded|not written)/, out);
    }
    finally { fs.rmSync(at.top, { recursive: true, force: true }); }
});

test('--seed-versioning under a chain keeps an own value as it is, and a garbage chain value is no answer', () => {
    const own = linkedChild('ALFRED_CODE_DOCS_VERSIONING=local\n', 'ALFRED_CODE_DOCS_VERSIONING=git\n');
    const garbage = linkedChild('ALFRED_CODE_DOCS_VERSIONING=maybe\n');
    try
    {
        assert.match(seedIn(own.child, path.join(own.top, 'acct')), /already 'git' - nothing seeded/);
        assert.strictEqual(fs.readFileSync(path.join(own.child, '.alfred', '.variables'), 'utf8'), 'ALFRED_CODE_DOCS_VERSIONING=git\n');
        assert.match(seedIn(garbage.child, path.join(garbage.top, 'acct')), /ALFRED_CODE_DOCS_VERSIONING seeded '(git|local)'/);
    }
    finally { for (const d of [own.top, garbage.top]) fs.rmSync(d, { recursive: true, force: true }); }
});

test('--seed-versioning is a fail-soft no-op on malformed settings.json, exit 0', () => {
    const root = makeProject('{broken');
    const before = fs.readFileSync(path.join(root, '.claude', 'settings.json'));
    try
    {
        const out = seed(root);   // execFileSync throws on a non-zero exit - reaching here proves exit 0
        assert.match(out, /cannot read.*nothing seeded/);
        assert.deepStrictEqual(fs.readFileSync(path.join(root, '.claude', 'settings.json')), before);
    }
    finally { fs.rmSync(root, { recursive: true, force: true }); }
});

// JSON that PARSES but has the wrong shape. Each of these used to get past the object check: a top-level []
// and an `env: []` printed 'seeded' while the key was silently dropped on write, and a string env threw,
// exiting 1. A false 'seeded' is the worse half - validate reads that line as the outcome.
test('--seed-versioning refuses JSON of the wrong shape: no write, a message, exit 0', () => {
    for (const body of ['[]', '{"env":"x"}', '{"env":[]}', '{"env":null}', '"text"', '42'])
    {
        const root = makeProject(body);
        const before = fs.readFileSync(path.join(root, '.claude', 'settings.json'));
        try
        {
            const out = seed(root);   // execFileSync throws on a non-zero exit - reaching here proves exit 0
            assert.match(out, /not a JSON object - nothing seeded/, `${body}: ${out}`);
            assert.doesNotMatch(out, /seeded '/, `${body} must not report a seed it never wrote`);
            assert.deepStrictEqual(fs.readFileSync(path.join(root, '.claude', 'settings.json')), before, body);
        }
        finally { fs.rmSync(root, { recursive: true, force: true }); }
    }
});

test('--seed-versioning keeps every other .variables line and adds only the one it owns', () => {
    const root = makeProject(JSON.stringify({ env: { ALFRED_CODE_DOCS_PATH: 'docs' } }));
    try
    {
        gitIn(root, 'init', '-q', '-b', 'develop', '.');
        fs.writeFileSync(path.join(root, 'README.md'), '# repo\n');
        gitIn(root, 'add', '-A');
        gitIn(root, 'commit', '-qm', 'seed');
        fs.mkdirSync(path.dirname(oldVarsFile(root)), { recursive: true });
        fs.writeFileSync(oldVarsFile(root), '# mine\nALFRED_CODE_INSTRUMENT=1\n');
        seed(root);
        assert.strictEqual(fs.readFileSync(oldVarsFile(root), 'utf8'), '# mine\nALFRED_CODE_INSTRUMENT=1\nALFRED_CODE_DOCS_VERSIONING=git\n');
        assert.deepStrictEqual(varsIn(root), { ALFRED_CODE_INSTRUMENT: '1', ALFRED_CODE_DOCS_VERSIONING: 'git' });
    }
    finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('--seed-versioning skips a global install (no project repo to probe)', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stamp-acct-'));
    try
    {
        fs.mkdirSync(path.join(dir, 'rules'), { recursive: true });
        fs.copyFileSync(SOURCE_RULE, path.join(dir, 'rules', 'alfred-docs-root.md'));
        fs.writeFileSync(path.join(dir, 'settings.json'), '{"env":{}}');
        const out = execFileSync('node', [SCRIPT, '--claude-dir', dir, '--seed-versioning'], { encoding: 'utf8' });
        assert.match(out, /--seed-versioning needs a project root - skipped for a global install/);
        assert.strictEqual(JSON.parse(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8')).env.ALFRED_CODE_DOCS_VERSIONING, undefined);
    }
    finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// A global install keeps rules/ + settings.json in the account dir (no <root>/.claude between).
test('--claude-dir stamps a global install from the account dir itself', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stamp-acct-'));
    try
    {
        fs.mkdirSync(path.join(dir, 'rules'), { recursive: true });
        fs.copyFileSync(SOURCE_RULE, path.join(dir, 'rules', 'alfred-docs-root.md'));
        fs.writeFileSync(path.join(dir, 'settings.json'), '{"env":{"ALFRED_CODE_DOCS_PATH":"global/docs"}}');
        execFileSync('node', [SCRIPT, '--claude-dir', dir], { encoding: 'utf8' });
        const line = fs.readFileSync(path.join(dir, 'rules', 'alfred-docs-root.md'), 'utf8').split('\n').find(l => l.includes("This install's root")) ?? '';
        assert.match(line, /This install's root: `global\/docs`/);
    }
    finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// R87 / R89 (R83 b): the between-runs re-stamp and the versioning seed read the settings the way the
// installer does at the install's scope. A local-scope install (the stamp's `scope: local`) lays
// settings.local.json over settings.json, so a docs path set only in the personal file is the root, and
// a seeded decision goes to the file that scope writes. Any other scope never reads the personal file.
test('a local-scope install: the root comes from settings.local.json and the versioning seed goes to its untracked .variables (R87)', () => {
    const root = makeProject(JSON.stringify({ env: { ALFRED_CODE_DOCS_PATH: 'docs/shared' } }));
    const claudeDir = path.join(root, '.claude');
    const localFile = path.join(claudeDir, 'settings.local.json');
    const stampScope = (scope: string): void => fs.writeFileSync(path.join(claudeDir, 'alfred-code.stamp'), renderStamp({
        repoUrl: 'https://example.invalid/r', ref: 'main', sha: 'a'.repeat(40), version: '2.0.0', installed: '2026-09-25T00:00:00Z',
        action: 'install', scope, hooks: [], alwaysRules: [], picked: {}, library: { skills: {}, agents: {}, rules: {} },
    }));
    try
    {
        fs.writeFileSync(localFile, JSON.stringify({ env: { ALFRED_CODE_DOCS_PATH: 'docs/mine' } }));
        stampScope('project');
        run(root);
        assert.match(stampLine(root), /This install's root: `docs\/shared`/, 'project scope never reads the personal file');

        stampScope('local');
        run(root);
        assert.match(stampLine(root), /This install's root: `docs\/mine`/);

        gitIn(root, 'init', '-q', '-b', 'develop', '.');
        fs.writeFileSync(path.join(root, 'README.md'), '# repo\n');
        gitIn(root, 'add', 'README.md');
        gitIn(root, 'commit', '-qm', 'seed');
        const shared = fs.readFileSync(path.join(claudeDir, 'settings.json'), 'utf8');
        const personal = fs.readFileSync(localFile, 'utf8');
        assert.match(seed(root), seededAt(root, "ALFRED_CODE_DOCS_VERSIONING seeded 'git' at docs\\/mine\\/"));
        assert.strictEqual(varsIn(root).ALFRED_CODE_DOCS_VERSIONING, 'git', 'a local install keeps its variables in its untracked .variables');
        assert.strictEqual(fs.readFileSync(path.join(claudeDir, 'settings.json'), 'utf8'), shared, 'settings.json untouched');
        assert.strictEqual(fs.readFileSync(localFile, 'utf8'), personal, 'settings.local.json untouched');
        assert.match(seed(root), /already 'git' - nothing seeded/, 'the seeded value is the decision now');

        // A decision held in settings.json beneath is a decision at local scope too: nothing seeded over it.
        fs.rmSync(varsFile(root));
        fs.writeFileSync(path.join(claudeDir, 'settings.json'), JSON.stringify({ env: { ALFRED_CODE_DOCS_PATH: 'docs/shared', ALFRED_CODE_DOCS_VERSIONING: 'local' } }));
        assert.match(seed(root), /already 'local' - nothing seeded/);

        // The re-probe reads the local view and writes where the value is: settings.local.json holds it, so there.
        fs.writeFileSync(localFile, JSON.stringify({ env: { ALFRED_CODE_DOCS_PATH: 'docs/mine', ALFRED_CODE_DOCS_VERSIONING: 'local' } }));
        assert.match(reprobe(root), /docs versioning re-probed at docs\/mine\/: 'git'/);
        assert.strictEqual(JSON.parse(fs.readFileSync(localFile, 'utf8')).env.ALFRED_CODE_DOCS_VERSIONING, 'git');
        assert.strictEqual(envOf(root).ALFRED_CODE_DOCS_VERSIONING, 'local', 'the shared value is left as it was');
        assert.ok(!fs.existsSync(varsFile(root)), 'and no .variables is written beside it');
    }
    finally { fs.rmSync(root, { recursive: true, force: true }); }
});

// C7 (R101 N9): at project scope the stored decision is read from the team's files ALONE - .variables, then
// settings.json (the loader's 'team' layers). A personal ALFRED_CODE_DOCS_VERSIONING in settings.local.json must not make
// --seed-versioning answer 'already decided': the committed file would never get the key, and every
// teammate would run on the fallback. The personal value is left as it is.
test('--seed-versioning at project scope seeds the team\'s .variables even when settings.local.json holds a value (C7)', () => {
    const root = makeProject(JSON.stringify({ env: { ALFRED_CODE_DOCS_PATH: 'docs' } }));
    const claudeDir = path.join(root, '.claude');
    const localFile = path.join(claudeDir, 'settings.local.json');
    try
    {
        writeStamp(claudeDir, {});
        fs.writeFileSync(localFile, JSON.stringify({ env: { ALFRED_CODE_DOCS_VERSIONING: 'local' } }));
        gitIn(root, 'init', '-q', '-b', 'develop', '.');
        fs.writeFileSync(path.join(root, 'README.md'), '# repo\n');
        gitIn(root, 'add', 'README.md');
        gitIn(root, 'commit', '-qm', 'seed');
        const out = seed(root);
        assert.doesNotMatch(out, /already 'local'/, 'the personal value answered for the committed file');
        assert.match(out, seededAt(root, "ALFRED_CODE_DOCS_VERSIONING seeded 'git' at docs\\/"));
        assert.strictEqual(varsIn(root).ALFRED_CODE_DOCS_VERSIONING, 'git');
        assert.deepStrictEqual(JSON.parse(fs.readFileSync(localFile, 'utf8')), { env: { ALFRED_CODE_DOCS_VERSIONING: 'local' } }, 'the personal file is untouched');
    }
    finally { fs.rmSync(root, { recursive: true, force: true }); }
});

// T12c (AC22): the seed and the re-probe write the project's .variables through the variables writer - settings.json,
// where the key lived before 3.0.0, is left byte for byte.
test('stamp-docs-root --seed-versioning writes .variables and leaves settings.json byte-identical', () => {
    const root = makeProject(JSON.stringify({ env: { ALFRED_CODE_DOCS_PATH: 'docs' }, permissions: { allow: ['Bash(ls)'] } }, null, 2));
    try
    {
        gitIn(root, 'init', '-q', '-b', 'develop', '.');
        fs.writeFileSync(path.join(root, 'README.md'), '# repo\n');
        gitIn(root, 'add', 'README.md');
        gitIn(root, 'commit', '-qm', 'seed');
        const before = fs.readFileSync(path.join(root, '.claude', 'settings.json'));
        assert.match(seed(root), seededAt(root, "ALFRED_CODE_DOCS_VERSIONING seeded 'git' at docs\\/"));
        assert.deepStrictEqual(varsIn(root), { ALFRED_CODE_DOCS_VERSIONING: 'git' });
        assert.deepStrictEqual(fs.readFileSync(path.join(root, '.claude', 'settings.json')), before);
        assert.match(seed(root), /already 'git' - nothing seeded/, 'the .variables value is the decision on the next run');
    }
    finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('stamp-docs-root --reprobe-versioning writes .variables and leaves settings.json byte-identical', () => {
    const root = projectWithCommittedDocs('docs', 'local');
    try
    {
        // The 3.0.0 shape: the decision in .variables, settings.json with no copy of it.
        fs.writeFileSync(path.join(root, '.claude', 'settings.json'), `${JSON.stringify({ env: { ALFRED_CODE_DOCS_PATH: 'docs' } }, null, 2)}\n`);
        fs.mkdirSync(path.dirname(oldVarsFile(root)), { recursive: true });
        fs.writeFileSync(oldVarsFile(root), 'ALFRED_CODE_DOCS_VERSIONING=local\n');
        const before = fs.readFileSync(path.join(root, '.claude', 'settings.json'));
        assert.match(reprobe(root), /docs versioning re-probed at docs\/: 'git'/);
        assert.strictEqual(fs.readFileSync(oldVarsFile(root), 'utf8'), 'ALFRED_CODE_DOCS_VERSIONING=git\n');
        assert.deepStrictEqual(fs.readFileSync(path.join(root, '.claude', 'settings.json')), before);
    }
    finally { fs.rmSync(root, { recursive: true, force: true }); }
});

// 2.1.5 audit M61: the stamped line states where the root comes from and carries no installer narration. Since the
// fixed root that is `.alfred` - no key and no settings file is named.
test('the stamped root line names the data root it sits under, and no installer narration (M61)', () => {
    const root = makeProject('{"env":{"ALFRED_CODE_DATA_PATH":".data"}}');
    try
    {
        // An older install's folder: the key names it and it holds the stack's docs, so it is read until an update moves it.
        fs.mkdirSync(path.join(root, '.data', 'docs'), { recursive: true });
        fs.writeFileSync(path.join(root, '.data', 'docs', 'x.md'), 'x\n');
        run(root);
        const line = stampLine(root);
        assert.match(line, /This install's root: `\.data\/docs`/);
        assert.match(line, /always `<data root>\/docs`, where `<data root>` is `\.alfred`/, line);
        assert.doesNotMatch(line, /ALFRED_CODE_DOCS_PATH|ALFRED_CODE_DATA_PATH|settings\.local\.json/, line);
        assert.doesNotMatch(line, /stamped by every install|where every write prompts/, line);
    }
    finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('a docs-root rule in the store (workspace stage 4c) is the one re-stamped', () => {
    const root = makeProject('{"env":{"ALFRED_CODE_DOCS_PATH":"docs"}}');
    const store = path.join(root, '.alfred', 'stack', 'rules');
    fs.mkdirSync(store, { recursive: true });
    fs.renameSync(path.join(root, '.claude', 'rules', 'alfred-docs-root.md'), path.join(store, 'alfred-docs-root.md'));
    run(root);
    assert.match(fs.readFileSync(path.join(store, 'alfred-docs-root.md'), 'utf8'), /This install's root: `docs`/);
    assert.ok(!fs.existsSync(path.join(root, '.claude', 'rules', 'alfred-docs-root.md')));
});
