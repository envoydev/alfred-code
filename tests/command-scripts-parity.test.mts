// The parity test of the command scripts: each golden under scripts/fixtures/command-scripts/goldens/ is the output a
// command body (status.md, configure.md, validate.md) makes today on one fixture, written by hand with a comment column
// naming the body line that makes each line. A script that replaces a body step must print its golden. The cases run only
// for the parts in READY, which each task adds to as it lands its script (Task 2 `env`, Task 3 `status`, Task 6 `check`
// and `plan`, Task 7 `report`); until then they are skipped, and the checks below hold the fixtures and goldens themselves.
import assert from 'node:assert';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { buildFixture, FIXTURE_NAMES, FIXTURES_DIR, fixtureEnv, fixtureInputs, goldenPath, heldName, normalize, stampLine, stripCitations, stubKey, stubListing, stubRunner, type Fixture, type FixtureName, type VariableFormat } from './command-scripts-fixture.mts';
import { cleanLog } from '../scripts/command-scripts-inputs/inputs.mts';
import { check, parseArgs, plan, report } from '../scripts/apply-plan-command.mts';
import { renderAreas } from '../scripts/status-tables-command.mts';
import { envRows, formatEnv } from '../scripts/variables-env.mts';

// The parts whose scripts exist. A golden belongs to the group before its first dash, or its whole name.
const READY = new Set<string>(['env', 'status', 'check', 'plan', 'report']);
const AREAS = ['skills', 'agents', 'rules', 'hooks', 'plugins', 'environment', 'usage', 'docs'];
const PARTS = [...AREAS.map((area) => `status-${area}`), 'env', 'check', 'plan', 'report-configure', 'report-validate'];
const groupOf = (part: string): string => part.split('-')[0] as string;

const sandboxes: string[] = [];
const built = new Map<string, { dir: string; fixture: Fixture }>();
test.after(() => { for (const dir of sandboxes) fs.rmSync(dir, { recursive: true, force: true }); });
function fixtureOf(name: FixtureName, format: VariableFormat = 'dotenv'): { dir: string; fixture: Fixture }
{
    const have = built.get(`${name}/${format}`);
    if (have) return have;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), `command-scripts-${name}-${format}-`));
    sandboxes.push(dir);
    const made = { dir, fixture: buildFixture(name, dir, format) };
    built.set(`${name}/${format}`, made);
    return made;
}

// The work folder of `apply-plan` for a fixture: its inputs copied in, as the bodies' `$TMP` holds them. Every bin is there, so the
// prereq report reads the same on any machine. configure's check takes raw.json, validate's final.json; the golden cites which.
const ALL_BINS = { bins: { node: true, git: true, claude: true, dotnet: true, 'csharp-ls': true, 'typescript-language-server': true }, envs: {}, forgeCli: null };
function applyPlanOutput(part: 'check' | 'plan', name: FixtureName): string
{
    const { dir, fixture } = fixtureOf(name);
    const work = path.join(dir, 'apply-plan');
    fs.mkdirSync(work, { recursive: true });
    for (const file of ['raw.json', 'final.json', 'installed.json', 'delta.out']) fs.copyFileSync(path.join(fixtureInputs(name), file), path.join(work, file));
    const checked = check({ repo: fixture.pluginRoot, selection: path.join(work, name === 'copy-route' ? 'raw.json' : 'final.json'), hooksAnswered: true, detected: ALL_BINS });
    if (part === 'check') return normalize(checked.report, fixture, dir);
    const flags = fs.readFileSync(path.join(fixtureInputs(name), 'answers.flags'), 'utf8').split(/\s+/).filter(Boolean);
    const parsed = parseArgs(['plan', '--repo', fixture.pluginRoot, '--installed', path.join(work, 'installed.json'), '--selection', checked.selectionTxt, '--picked', path.join(work, 'final.json'),
        '--scope', 'project', '--delta-out', path.join(work, 'delta.got'), ...flags]);
    assert.ok(typeof parsed !== 'string' && parsed.mode === 'plan', `answers.flags of ${name} parse`);
    if (typeof parsed === 'string' || parsed.mode !== 'plan') return '';
    const got = plan(parsed);
    assert.strictEqual(fs.readFileSync(path.join(work, 'delta.got'), 'utf8'), fs.readFileSync(path.join(work, 'delta.out'), 'utf8'), 'the raw delta is the fixture delta.out');
    return normalize(got.lines.join('\n'), fixture, dir);
}

// What a part's script prints for a fixture, with every absolute path spelled as the goldens spell it.
function outputOf(part: string, name: FixtureName, format: VariableFormat = 'dotenv'): string
{
    const { dir, fixture } = fixtureOf(name, format);
    if (part === 'env')
    {
        const got = envRows({ root: fixture.root, catalog: path.join(FIXTURES_DIR, 'catalog', 'environment.json'), migrations: path.join(FIXTURES_DIR, 'catalog', 'migrations.json'),
            env: fixtureEnv(dir), run: stubRunner(name, fixture, dir) });
        return normalize(formatEnv(got), fixture, dir);
    }
    if (part.startsWith('status-'))
    {
        const area = AREAS.indexOf(part.slice('status-'.length)) + 1;
        return normalize(renderAreas({ root: fixture.root, pluginRoot: fixture.pluginRoot, areas: [area], env: fixtureEnv(dir), run: stubRunner(name, fixture, dir) }), fixture, dir);
    }
    if (part === 'check' || part === 'plan') return applyPlanOutput(part, name);
    if (part === 'report-configure' || part === 'report-validate')
    {
        const inputs = fixtureInputs(name);
        return normalize(report({ log: path.join(inputs, 'install.log'), delta: path.join(inputs, 'delta.out'), for: part === 'report-configure' ? 'configure' : 'validate' }).join('\n'), fixture, dir);
    }
    assert.fail(`no runner for ${part}: the task that adds '${groupOf(part)}' to READY writes it`);
}

// A fixture as win32 lays it out, spelled with backslashes: the pure helpers below take it on any OS.
const WIN_DIR = 'C:\\Users\\u\\AppData\\Local\\Temp\\command-scripts-x';
const WIN_FIXTURE: Fixture = { root: `${WIN_DIR}\\repo`, pluginRoot: `${WIN_DIR}\\plugin` };

test('stubKey: a win32 path token is keyed with / and its root dropped, as the stub.json writes it', () =>
{
    const at = (...argv: string[]): string => stubKey(argv, WIN_FIXTURE, WIN_DIR);
    assert.strictEqual(at(`${WIN_FIXTURE.pluginRoot}\\scripts\\workspace.js`, 'status', '--root', '.'), 'scripts/workspace.js status --root .');
    assert.strictEqual(at(`${WIN_FIXTURE.pluginRoot}\\stack\\skills\\capture-preferences\\scripts\\tools.js`, 'order', '--project', '.'), 'stack/skills/capture-preferences/scripts/tools.js order --project .');
    assert.strictEqual(at(`${WIN_FIXTURE.root}\\.claude\\hooks\\docs.js`, 'status'), '.claude/hooks/docs.js status');
    assert.strictEqual(at('claude', 'plugin', 'list', '--json'), 'claude plugin list --json');
    assert.strictEqual(at(`${WIN_FIXTURE.pluginRoot}\\scripts\\library-check.js`, '--source', WIN_FIXTURE.pluginRoot), 'scripts/library-check.js --source <plugin>');
});

test('stubKey: a POSIX path keeps its key, a backslash outside a root path stays', () =>
{
    const fixture: Fixture = { root: '/tmp/sb/repo', pluginRoot: '/tmp/sb/plugin' };
    assert.strictEqual(stubKey(['/tmp/sb/plugin/scripts/workspace.js', 'status', '--root', '.'], fixture, '/tmp/sb'), 'scripts/workspace.js status --root .');
    assert.strictEqual(stubKey(['x', 'a\\b'], fixture, '/tmp/sb'), 'x a\\b');
});

test('cleanLog: the node lines of this machine go, the branch and hash of the source are placeholders, with LF and CRLF', () =>
{
    const made = [
        '==> source: <plugin> (provided) @ feat/some-branch 0123456789ab',
        "==>   node comes from nvm's current link (/h/.nvm/current/bin). Each 'nvm use' moves that link.",
        '==>   node comes from one nvm version folder (/h/.nvm/versions/node/v26.0.0). The fix: none.',
        '==> stamp: <root>/.claude/alfred-code.stamp @ 0123456789ab',
        '==> report: removed 2 (claudeMdExcludes /[tT]/[xX]-9[aA]/[rR][eE][pP][oO]/.[cC]/[aA].[mM][dD], claudeMdExcludes /[tT]/[xX]-9[aA]/[rR][eE][pP][oO]/[bB].[mM][dD])',
        '==> done',
        '',
    ];
    const clean = ['==> source: <plugin> (provided) @ <branch> <hash>', '==> stamp: <root>/.claude/alfred-code.stamp @ <hash>',
        '==> report: removed 2 (claudeMdExcludes <root-glob>/.[cC]/[aA].[mM][dD], claudeMdExcludes <root-glob>/[bB].[mM][dD])', '==> done', ''];
    for (const end of ['\n', '\r\n']) assert.strictEqual(cleanLog(made.join(end)), clean.join(end));
});

test('command-scripts-inputs: a mistyped fixture name is a usage error that lists the fixtures, never a silent run', () =>
{
    const script = path.join(import.meta.dirname, '..', 'scripts', 'command-scripts-inputs.mts');
    const typed = spawnSync(process.execPath, [script, 'copy-rout'], { encoding: 'utf8' });
    assert.strictEqual(typed.status, 2, typed.stderr);
    assert.match(typed.stderr, /no fixture named copy-rout\n/);
    for (const name of FIXTURE_NAMES) assert.ok(typed.stderr.includes(name), `the usage lists ${name}`);
});

test('stubListing: a win32 root and sandbox go into the listing as JSON, which parses back to the paths', () =>
{
    const rows = [{ id: 'alfred-code@envoydev', projectPath: '<root>', installPath: '<sandbox>/plugins/alfred-code' }];
    const parsed = JSON.parse(stubListing(rows, WIN_FIXTURE, WIN_DIR)) as { projectPath: string; installPath: string }[];
    assert.strictEqual(parsed[0]?.projectPath, WIN_FIXTURE.root);
    assert.ok(parsed[0]?.installPath.endsWith('/plugins/alfred-code'));
});

for (const name of FIXTURE_NAMES)
{
    test(`fixture ${name}: builds and holds alfred-code.stamp`, () =>
    {
        const { fixture } = fixtureOf(name);
        const stamp = path.join(fixture.root, '.claude', 'alfred-code.stamp');
        assert.ok(fs.existsSync(stamp), 'the stamp is there');
        assert.ok(stampLine(fs.readFileSync(stamp, 'utf8'), 'picked-skills'), 'the stamp names its picks');
    });

    test(`fixture ${name}: holds every input and every golden`, () =>
    {
        for (const file of ['stub.json', 'raw.json', 'final.json', 'delta.out', 'installed.json', 'answers.flags', 'install.log'])
            assert.ok(fs.existsSync(path.join(fixtureInputs(name), file)), `${name}/${file} is there`);
        for (const part of PARTS) assert.ok(fs.existsSync(goldenPath(name, part)), `${name}-${part}.txt is there`);
        const stub = JSON.parse(fs.readFileSync(path.join(fixtureInputs(name), 'stub.json'), 'utf8')) as { plugins: unknown; children: Record<string, string> };
        assert.ok(stub.plugins === null || Array.isArray(stub.plugins), 'the plugin listing is a list, or null for no CLI');
        assert.ok(Object.keys(stub.children).length > 0, 'the stub answers each child');
        const log = fs.readFileSync(path.join(fixtureInputs(name), 'install.log'), 'utf8');
        assert.strictEqual(log.includes('\r\n'), name === 'copy-route', 'only the copy-route log has CRLF line ends');
    });

    test(`fixture ${name}: no committed file names a local path`, () =>
    {
        const files = [...fs.readdirSync(fixtureInputs(name)).map((f) => path.join(fixtureInputs(name), f)), ...PARTS.map((part) => goldenPath(name, part))];
        for (const file of files)
        {
            if (!fs.statSync(file).isFile()) continue;
            const text = fs.readFileSync(file, 'utf8');
            assert.ok(!/\/(Users|private|var\/folders|home)\//.test(text), `${path.basename(file)} holds no absolute path`);
            assert.doesNotMatch(text, /node comes from (nvm's current link|one nvm version folder)/, `${path.basename(file)} holds no line of this machine's node`);
            assert.doesNotMatch(text, /\(provided\) @ (?!<branch> <hash>)/, `${path.basename(file)} holds no branch or hash of the source`);
            assert.doesNotMatch(text, /alfred-code\.stamp @ [0-9a-f]{12}/, `${path.basename(file)} holds no hash of the source`);
            assert.doesNotMatch(text, /claudeMdExcludes [/A-Za-z]:?\/?\[/, `${path.basename(file)} holds no spelled temp folder`);
        }
    });

    test(`goldens ${name}: every line cites a line of the body it follows from`, () =>
    {
        // The goldens cite each body as it was before its steps became script calls (Task 4 status step 4, Task 5 the step 8s): the lines live on in the frozen copies.
        const bodyFile = (b: string): string => path.join(FIXTURES_DIR, 'bodies', `${b}.md.txt`);
        const bodyLines = new Map(['status', 'configure', 'validate'].map((b) => [b, fs.readFileSync(bodyFile(b), 'utf8').split('\n').length]));
        for (const part of PARTS)
        {
            const lines = fs.readFileSync(goldenPath(name, part), 'utf8').split('\n').filter((l) => l !== '');
            assert.ok(lines.length > 0, `${name}-${part} is not empty`);
            for (const line of lines)
            {
                const cite = /[ \t]+# (status|configure|validate)\.md:(\d+(?:[-,]\d+)*)[ \t]*$/.exec(line);
                assert.ok(cite, `${name}-${part}: a line ends in its citation: ${line.slice(0, 60)}`);
                const body = cite[1] as string;
                for (const n of (cite[2] as string).split(/[-,]/).map(Number)) assert.ok(n >= 1 && n <= (bodyLines.get(body) as number), `${name}-${part}: ${body}.md:${n} is a line of the body`);
            }
        }
    });

    for (const part of PARTS)
    {
        test(`parity ${name} ${part}`, { skip: !READY.has(groupOf(part)) && `the ${groupOf(part)} script is not built yet` }, () =>
        {
            const golden = stripCitations(fs.readFileSync(goldenPath(name, part), 'utf8'));
            assert.ok(golden.length > 0, 'the golden holds text');
            assert.strictEqual(outputOf(part, name).trimEnd(), golden.trimEnd());
        });
    }

    // The json twin (3.29.0): the same fixture with its variables in a variables.json. The two rows that read the variables print the same golden, with the held
    // file's name spelled as the fixture's format holds it.
    for (const part of ['env', 'status-environment'])
    {
        test(`parity ${name} ${part} (variables.json twin)`, () =>
        {
            const golden = stripCitations(fs.readFileSync(goldenPath(name, part), 'utf8')).replaceAll(heldName('dotenv'), heldName('json'));
            assert.ok(golden.length > 0, 'the golden holds text');
            assert.strictEqual(outputOf(part, name, 'json').trimEnd(), golden.trimEnd());
        });
    }
}
