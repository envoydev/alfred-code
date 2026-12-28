// The one file of the fixture inputs' writer that runs the scripts and writes the files.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildFixture, fixtureEnv, fixtureInputs, normalize, type Fixture, type FixtureName } from '../../tests/command-scripts-fixture.mts';
import { CHILDREN, CRLF_FIXTURE, VOLATILE } from './constants.mts';
import { cleanLog, installerItems, picked } from './inputs.mts';

const jsonText = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`;

// A word that names a script of the plugin is spelled as its path there.
function wordFor(fixture: Fixture, word: string): string
{
    if (word === '<plugin>') return fixture.pluginRoot;
    return word.startsWith('scripts/') || word.startsWith('stack/') ? path.join(fixture.pluginRoot, word) : word;
}
function run(fixture: Fixture, dir: string, args: readonly string[]): string
{
    const { stdout, stderr } = spawnSync(process.execPath, args.map((word) => wordFor(fixture, word)), { cwd: fixture.root, env: fixtureEnv(dir), encoding: 'utf8' });
    return `${stdout}${stderr}`;
}
const updateArgs = (fixture: Fixture, flags: readonly string[]): string[] =>
    ['scripts/install/alfred-code.js', 'update', '--source', fixture.pluginRoot, '--scope', 'project', '--installed-only', ...flags];

// The installer's own log for a delta, run on a copy so the fixture stays as built.
function installLog(name: FixtureName, dir: string, fixture: Fixture, delta: string): string
{
    const { adds, drops } = installerItems(delta);
    if (adds.length === 0 || drops.length === 0) throw new Error(`${name}: the delta holds no add or no drop:\n${delta}`);
    const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'command-scripts-log-'));
    try
    {
        fs.cpSync(dir, copy, { recursive: true, verbatimSymlinks: true });
        const there: Fixture = { root: fixture.root.replace(dir, copy), pluginRoot: fixture.pluginRoot };
        const text = cleanLog(normalize(run(there, copy, updateArgs(fixture, [...adds, ...drops, '--keep-pins'])), there, copy));
        return name === CRLF_FIXTURE ? text.replace(/\n/g, '\r\n') : text;
    }
    finally { fs.rmSync(copy, { recursive: true, force: true }); }
}

function writeFixtureInputs(name: FixtureName, dir: string, fixture: Fixture): void
{
    const inputs = fixtureInputs(name);
    fs.mkdirSync(inputs, { recursive: true });
    const write = (file: string, text: string): void => fs.writeFileSync(path.join(inputs, file), text);
    const portable = (text: string): string => normalize(text, fixture, dir);

    const children = Object.fromEntries(CHILDREN.map(([key, args]) => [key, portable(run(fixture, dir, args))]));
    write('stub.json', jsonText({ plugins: JSON.parse(portable(fs.readFileSync(path.join(dir, 'plugins.json'), 'utf8'))) as unknown, children }));

    // The inventory step 1 reads back, then the walk's picked selection and its delta.
    const installedFile = path.join(dir, 'installed.json');
    run(fixture, dir, updateArgs(fixture, ['--print-plan', '--plan-out', installedFile]));
    const installed = JSON.parse(fs.readFileSync(installedFile, 'utf8')) as Record<string, unknown>;
    for (const key of VOLATILE) delete installed[key];
    write('installed.json', jsonText(installed));
    fs.writeFileSync(installedFile, JSON.stringify(installed));
    const raw = jsonText(picked(name, installed));
    write('raw.json', raw);
    write('final.json', raw);
    const rawFile = path.join(dir, 'raw.json');
    fs.writeFileSync(rawFile, raw);
    const selection = path.join(dir, 'selection.txt');
    run(fixture, dir, ['scripts/stack-select.js', '--selection', rawFile, '--graph', path.join(fixture.pluginRoot, 'meta', 'stack-graph.json'), '--emit', selection, '--check']);
    const delta = run(fixture, dir, ['scripts/derive-state.js', '--delta', '--installed', installedFile, '--selection', selection, '--picked', rawFile]);
    write('delta.out', portable(delta));
    write('install.log', installLog(name, dir, fixture, delta));
}

/** Builds the fixture in a temp folder and writes its committed inputs. */
export function writeInputs(name: FixtureName): void
{
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), `command-scripts-${name}-`));
    try { writeFixtureInputs(name, dir, buildFixture(name, dir)); }
    finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
