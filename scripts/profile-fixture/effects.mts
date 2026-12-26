// The one file of the profile fixture that touches the outside world: it writes a fixture, runs its commands and deletes the
// test data a run left.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { BRAND } from '../install/brand.mts';
import { spawnCommand } from '../install/runtime.mts';
import { EXPORT_DIR, FIXTURE_PARTS, HOME_DIR, LOG_FILE, STEP_TIMEOUT_MS } from './constants.mts';
import { MARKERS } from './markers.mts';
import { checkedMarkers, environmentOf, installSteps, pathsOf, selectionFor } from './plan.mts';
import type { Files, Fixture, FixtureOptions, FixturePaths, Print, Recommendations, Step, StepPlace } from './types.mts';
import { isStackSource } from '../core/stack-source.mts';

const ROOT = path.join(import.meta.dirname, '..', '..');
const printLine: Print = (line) => { process.stdout.write(`${line}\n`); };
const catalogFile = (exportDir: string): string => path.join(exportDir, '.claude-plugin', 'marketplace.json');
const spelled = ({ program, args }: Step): string => [program, ...args].join(' ');

function writeFiles(root: string, files: Files): void
{
    for (const [relative, body] of Object.entries(files))
    {
        const file = path.join(root, relative);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, body);
    }
}

// Runs one step with the fixture's env and keeps its output in the step's log for the report.
function run(step: Step, { cwd, env, log }: StepPlace): void
{
    // Node itself is started as itself; anything else through the one spawn route (M6), where a Windows `claude.cmd` is
    // resolved and escaped, never handed to a shell. That route resolves a bare name on PATH, so an absolute node.exe
    // would come back 'not found' (the gate's Windows leg, 2026-10-16).
    const options = { cwd, env, encoding: 'utf8' as const, timeout: STEP_TIMEOUT_MS };
    const result = step.program === process.execPath ? spawnSync(process.execPath, step.args, options) : spawnCommand(step.program, step.args, options);
    fs.appendFileSync(log, `$ ${spelled(step)}\n${result.stdout || ''}${result.stderr || ''}\n[exit ${result.status}]\n\n`);
    if (result.status === 0) return;
    const cause = result.error ? `, ${(result.error as NodeJS.ErrnoException).code || result.error.message}` : '';
    throw new Error(`profile-fixture: ${step.name} failed (exit ${result.status}${cause}) - see ${log}`);
}

/**
 * Writes a one-entry `envoydev` catalog over the export's own root and returns its path. The export is a throwaway copy, so the
 * file lands nowhere that ships.
 * @throws on a git checkout handed in as the export: lint 49 fails a marketplace.json in the repo.
 */
export function standInCatalog(exportDir: string): string
{
    const file = catalogFile(exportDir);
    if (fs.existsSync(file)) return file;
    if (fs.existsSync(path.join(exportDir, '.git'))) throw new Error(`profile-fixture: ${exportDir} is a git checkout - hand a clean export (scripts/clean-export.mts), the stand-in catalog is written into it`);
    const catalog = { name: BRAND.marketplace, owner: { name: 'profile-fixture' }, plugins: [{ name: BRAND.core, source: './', description: 'this working tree' }] };
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `${JSON.stringify(catalog, null, 2)}\n`);
    return file;
}

// The export is made once per workdir, from this tree; one handed in must hold an installer.
function ensureExport({ source, log }: FixturePaths, exportDir: string): void
{
    if (isStackSource(source)) return;
    if (exportDir) throw new Error(`profile-fixture: --export ${exportDir} holds no scripts/install/alfred-code.js`);
    run({ name: 'clean-export', program: process.execPath, args: [path.join(ROOT, 'scripts', 'clean-export.mts'), ROOT, source] }, { cwd: ROOT, env: process.env, log });
}

/**
 * Writes one profile's project and selection, and installs the export into it.
 * @param options - `dryRun` prints the two external commands instead of running them.
 * @throws on an unknown profile or scope, a project that is there already, and a step that fails.
 */
export function fixture(profile: string, workdir: string, { exportDir = '', scope = '', dryRun = false, out = printLine }: FixtureOptions = {}): Fixture
{
    const recs = JSON.parse(fs.readFileSync(path.join(ROOT, 'meta', 'recommendations.json'), 'utf8')) as Recommendations;
    const markers = checkedMarkers(recs, profile, scope);
    const paths = pathsOf(profile, workdir, exportDir);
    const { project, account, home, source, log, raw, selection } = paths;
    if (fs.existsSync(project)) throw new Error(`profile-fixture: ${project} exists - a fixture is installed fresh; remove it first`);
    for (const dir of [project, account, home]) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(log, '');
    ensureExport(paths, exportDir);

    const place: StepPlace = { cwd: project, env: environmentOf(process.env, paths), log };
    writeFiles(project, markers);
    run({ name: 'git init', program: 'git', args: ['init', '-q'] }, place);
    fs.writeFileSync(raw, JSON.stringify(selectionFor(recs, profile), null, 2));
    run({ name: 'stack-select', program: process.execPath, args: [path.join(source, 'scripts', 'stack-select.js'), '--selection', raw, '--emit', selection] }, place);

    const steps = installSteps(paths, scope);
    if (dryRun)
    {
        out(`would write: a one-entry envoydev catalog at ${catalogFile(source)}`);
        for (const step of steps) out(`would run: HOME=${home} CLAUDE_CONFIG_DIR=${account} ${spelled(step)}  (in ${project})`);
    }
    else
    {
        standInCatalog(source);
        for (const step of steps) run(step, place);
    }
    out(`fixture: ${profile} project=${project} config-dir=${account} home=${home}`);
    out(`map it: HOME=${home} node scripts/session-surface.js ${project} --config-dir ${account} --run-hooks --listing-fraction <from the skills docs> --json`);
    return { profile, project, account, home, source, log, selection };
}

// A link (an --export handed in as one, a Windows junction) goes as the link - never a walk into what it points at.
function removeEntry(entry: string): void
{
    if (!fs.lstatSync(entry).isSymbolicLink()) { fs.rmSync(entry, { recursive: true, force: true }); return; }
    try { fs.unlinkSync(entry); }
    catch { fs.rmdirSync(entry); }
}

// A file of anyone else's in the profile folder is left, and the folder with it.
function removeFixture(dir: string): void
{
    for (const part of FIXTURE_PARTS) fs.rmSync(path.join(dir, part), { recursive: true, force: true });
    if (!fs.readdirSync(dir).length) fs.rmdirSync(dir);
}

/**
 * Deletes what fixture() writes, and nothing else: a profile folder holding its install.log, the export (it carries the
 * installer) and the shared home - the home only in a workdir that also holds a fixture or an export, so a folder that merely
 * has a `home` in it is never taken for one. What is left is named.
 * @throws on a filesystem root, the home dir or a git checkout.
 */
export function clean(workdir: string, { out = printLine }: { out?: Print } = {}): { removed: string[]; left: string[] }
{
    const root = path.resolve(workdir);
    if (!fs.existsSync(root)) { out('removed: none'); out('left: none'); return { removed: [], left: [] }; }
    if (root === path.parse(root).root || root === path.resolve(os.homedir()) || fs.existsSync(path.join(root, '.git')))
        throw new Error(`profile-fixture: --clean refuses ${root} - a filesystem root, the home dir or a git checkout is no fixture workdir`);

    const names = fs.readdirSync(root, { withFileTypes: true }).filter((entry) => entry.isDirectory() || entry.isSymbolicLink()).map((entry) => entry.name);
    const fixtures = names.filter((name) => Boolean(MARKERS[name]) && fs.existsSync(path.join(root, name, LOG_FILE)));
    const exports = names.filter((name) => name === EXPORT_DIR && isStackSource(path.join(root, name)));
    const homes = names.filter((name) => name === HOME_DIR && fixtures.length + exports.length > 0);
    for (const name of fixtures) removeFixture(path.join(root, name));
    for (const name of [...exports, ...homes]) removeEntry(path.join(root, name));

    const removed = names.filter((name) => [...fixtures, ...exports, ...homes].includes(name));
    const left = fs.readdirSync(root);
    if (!left.length) fs.rmdirSync(root);
    out(`removed: ${removed.join(', ') || 'none'}`);
    out(`left: ${left.join(', ') || 'none'}`);
    return { removed, left };
}
