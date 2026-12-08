// The parity test of the command scripts: each golden under scripts/fixtures/command-scripts/goldens/ is the output a
// command body (status.md, configure.md, validate.md) makes today on one fixture, written by hand with a comment column
// naming the body line that makes each line. A script that replaces a body step must print its golden. The cases run only
// for the parts in READY, which each task adds to as it lands its script (Task 2 `env`, Task 3 `status`, Task 6 `check`
// and `plan`, Task 7 `report`); until then they are skipped, and the checks below hold the fixtures and goldens themselves.
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { buildFixture, FIXTURE_NAMES, FIXTURES_DIR, fixtureEnv, fixtureInputs, goldenPath, normalize, stampLine, stripCitations, type Fixture, type FixtureName } from './command-scripts-fixture.mts';
import { POSIX_ONLY } from './seed-sandbox.mts';
import { envRows, formatEnv, type Runner } from './variables-env.mts';

// The parts whose scripts exist. A golden belongs to the group before its first dash, or its whole name.
const READY = new Set<string>(['env']);
const AREAS = ['skills', 'agents', 'rules', 'hooks', 'plugins', 'environment', 'usage', 'docs'];
const PARTS = [...AREAS.map((area) => `status-${area}`), 'env', 'check', 'plan', 'report-configure', 'report-validate'];
const groupOf = (part: string): string => part.split('-')[0] as string;
const BODIES = path.join(import.meta.dirname, '..', 'setup-plugin', 'commands');

const sandboxes: string[] = [];
const built = new Map<FixtureName, { dir: string; fixture: Fixture }>();
test.after(() => { for (const dir of sandboxes) fs.rmSync(dir, { recursive: true, force: true }); });
function fixtureOf(name: FixtureName): { dir: string; fixture: Fixture }
{
    const have = built.get(name);
    if (have) return have;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), `command-scripts-${name}-`));
    sandboxes.push(dir);
    const made = { dir, fixture: buildFixture(name, dir) };
    built.set(name, made);
    return made;
}

// The Runner every part's child calls go through: the fixture's stub.json answers each, keyed by the command as the body
// writes it - the plugin root and the project root dropped from the front of each path.
function stubRunner(name: FixtureName, fixture: Fixture, dir: string): Runner
{
    const stub = JSON.parse(fs.readFileSync(path.join(fixtureInputs(name), 'stub.json'), 'utf8')) as { children: Record<string, string> };
    return (argv) =>
    {
        const key = normalize(argv.join(' '), fixture, dir).replace(/<(root|plugin)>\//g, '');
        const out = stub.children[key];
        return out === undefined ? { status: 1, stdout: '', stderr: `no stub for ${key}` } : { status: 0, stdout: out, stderr: '' };
    };
}

// What a part's script prints for a fixture, with every absolute path spelled as the goldens spell it.
function outputOf(part: string, name: FixtureName): string
{
    const { dir, fixture } = fixtureOf(name);
    if (part === 'env')
    {
        const got = envRows({ root: fixture.root, catalog: path.join(FIXTURES_DIR, 'catalog', 'environment.json'), migrations: path.join(FIXTURES_DIR, 'catalog', 'migrations.json'),
            env: fixtureEnv(dir), run: stubRunner(name, fixture, dir) });
        return normalize(formatEnv(got), fixture, dir);
    }
    assert.fail(`no runner for ${part}: the task that adds '${groupOf(part)}' to READY writes it`);
}

for (const name of FIXTURE_NAMES)
{
    test(`fixture ${name}: builds and holds alfred-code.stamp`, POSIX_ONLY, () =>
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
        for (const file of files) if (fs.statSync(file).isFile()) assert.ok(!/\/(Users|private|var\/folders|home)\//.test(fs.readFileSync(file, 'utf8')), `${path.basename(file)} holds no absolute path`);
    });

    test(`goldens ${name}: every line cites a line of the body it follows from`, () =>
    {
        const bodyLines = new Map(['status', 'configure', 'validate'].map((b) => [b, fs.readFileSync(path.join(BODIES, `${b}.md`), 'utf8').split('\n').length]));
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
        test(`parity ${name} ${part}`, { ...POSIX_ONLY, skip: POSIX_ONLY.skip || (!READY.has(groupOf(part)) && `the ${groupOf(part)} script is not built yet`) }, () =>
        {
            const golden = stripCitations(fs.readFileSync(goldenPath(name, part), 'utf8'));
            assert.ok(golden.length > 0, 'the golden holds text');
            assert.strictEqual(outputOf(part, name).trimEnd(), golden.trimEnd());
        });
    }
}
