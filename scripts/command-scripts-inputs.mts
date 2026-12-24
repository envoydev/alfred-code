// Writes the committed inputs of the command-script parity fixtures (scripts/fixtures/command-scripts/<fixture>/): the
// Runner answers, the inventory, the picked selection, its delta and the installer's log. Run it again when a fixture
// or a callee's output changes, then re-read the goldens against the new inputs:
//
//   node scripts/command-scripts-inputs.mts [<fixture>...]
//
// The goldens (scripts/fixtures/command-scripts/goldens/) and answers.flags are written by hand, never by this file.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildFixture, FIXTURE_NAMES, fixtureEnv, fixtureInputs, normalize, type Fixture, type FixtureName } from '../tests/command-scripts-fixture.mts';

// The child processes the three bodies run, keyed by the command as the body writes it with the plugin root dropped.
const CHILDREN: [string, string[]][] = [
    ['scripts/install/stamp.js state .', ['scripts/install/stamp.js', 'state', '.']],
    ['scripts/workspace.js status --root .', ['scripts/workspace.js', 'status', '--root', '.']],
    ['scripts/workspace.js children --root .', ['scripts/workspace.js', 'children', '--root', '.']],
    ['.claude/hooks/plan-status.js list', ['.claude/hooks/plan-status.js', 'list']],
    ['.claude/hooks/plan-status.js check --all', ['.claude/hooks/plan-status.js', 'check', '--all']],
    ['scripts/selection-plugins.js --items alfred-code', ['scripts/selection-plugins.js', '--items', 'alfred-code']],
    ['scripts/library-check.js --project . --source <plugin> --json', ['scripts/library-check.js', '--project', '.', '--source', '<plugin>', '--json']],
    ['scripts/derive-state.js --floor', ['scripts/derive-state.js', '--floor', '--plugins', 'alfred-code@envoydev', '--skills-dir', '.claude/skills', '--agents-dir', '.claude/agents',
        '--settings', '.claude/settings.json', '--settings', '.claude/settings.local.json']],
    ['scripts/install/plugins.js unreached .', ['scripts/install/plugins.js', 'unreached', '.']],
    ['scripts/install/plugins.js floor .', ['scripts/install/plugins.js', 'floor', '.']],
    ['scripts/variables.js show --root .', ['scripts/variables.js', 'show', '--root', '.']],
    ['scripts/session-surface.js .', ['scripts/session-surface.js', '.']],
    ['scripts/analyze-usage.js --scope', ['scripts/analyze-usage.js', '--scope']],
    ['scripts/analyze-usage.js --inventory .claude', ['scripts/analyze-usage.js', '--inventory', '.claude']],
    ['scripts/analyze-usage.js --turn-check-advice .', ['scripts/analyze-usage.js', '--turn-check-advice', '.']],
    ['stack/skills/capture-preferences/scripts/tools.js order --project .', ['stack/skills/capture-preferences/scripts/tools.js', 'order', '--project', '.']],
    ['stack/skills/capture-preferences/scripts/tools.js modes --project .', ['stack/skills/capture-preferences/scripts/tools.js', 'modes', '--project', '.']],
    ['.claude/hooks/handoff.js left', ['.claude/hooks/handoff.js', 'left']],
    ['.claude/hooks/docs.js status', ['.claude/hooks/docs.js', 'status']],
];
// The inventory step 1 reads back, as the installer's own read-back writes it minus the fields that name this machine.
const VOLATILE = ['root', 'before', 'blind', 'failures', 'unreadable'];

// What an installer log says about this machine and this checkout, not about the fixture: the warning about where `node` comes from, which
// only some machines print, the branch and hash of the source it was given, and the run's own temp folder, which an exclude spells as a
// letter-by-letter glob no path replacement meets.
export function cleanLog(text: string): string
{
    return text
        .replace(/(claudeMdExcludes )[^,\r\n]*?\/\[rR\]\[eE\]\[pP\]\[oO\]\//g, '$1<root-glob>/')
        .replace(/^.*node comes from (?:nvm's current link|one nvm version folder).*\r?\n/gm, '')
        .replace(/(\(provided\) @ )[^\r\n]+ [0-9a-f]{12}/g, '$1<branch> <hash>')
        .replace(/(alfred-code\.stamp @ )[0-9a-f]{12}/g, '$1<hash>');
}

const run = (fixture: Fixture, dir: string, args: string[], cwd: string = fixture.root): { out: string; code: number | null } =>
{
    const got = spawnSync(process.execPath, args.map((a) => (a === '<plugin>' ? fixture.pluginRoot : a.startsWith('scripts/') || a.startsWith('stack/') ? path.join(fixture.pluginRoot, a) : a)),
        { cwd, env: fixtureEnv(dir), encoding: 'utf8' });
    return { out: `${got.stdout}${got.stderr}`, code: got.status };
};

// The selection a walk picked: the installed set plus one add (a skill) and one drop (a plugin on the plugin-route fixtures,
// else a skill).
function picked(name: FixtureName, installed: Record<string, unknown>): { selection: Record<string, unknown>; add: string; drop: string }
{
    const out = structuredClone(installed);
    const plugins = out.plugins as { name: string; scope: string }[];
    const dropPlugin = plugins.some((p) => p.name === 'claude-hud') && name !== 'workspace-child';
    out.skills = [...(out.skills as string[]).filter((n) => dropPlugin || n !== 'npm'), 'dotnet-realtime'];
    if (dropPlugin) out.plugins = plugins.filter((p) => p.name !== 'claude-hud');
    return { selection: out, add: 'skill dotnet-realtime', drop: dropPlugin ? 'plugin claude-hud' : 'skill npm' };
}

export function writeInputs(name: FixtureName, dir: string, fixture: Fixture): void
{
    const inputs = fixtureInputs(name);
    fs.mkdirSync(inputs, { recursive: true });
    const norm = (text: string): string => normalize(text, fixture, dir);
    const listing = fs.readFileSync(path.join(dir, 'plugins.json'), 'utf8');
    const children: Record<string, string> = {};
    for (const [key, args] of CHILDREN) children[key] = norm(run(fixture, dir, args).out);
    const stub = { plugins: JSON.parse(norm(listing)) as unknown, children };
    fs.writeFileSync(path.join(inputs, 'stub.json'), `${JSON.stringify(stub, null, 2)}\n`);

    // The inventory step 1 reads back, then the walk's picked selection and its delta.
    const installedFile = path.join(dir, 'installed.json');
    const installer = path.join(fixture.pluginRoot, 'scripts', 'install', 'alfred-code.js');
    run(fixture, dir, [installer, 'update', '--source', fixture.pluginRoot, '--scope', 'project', '--installed-only', '--print-plan', '--plan-out', installedFile]);
    const installed = JSON.parse(fs.readFileSync(installedFile, 'utf8')) as Record<string, unknown>;
    for (const key of VOLATILE) delete installed[key];
    fs.writeFileSync(path.join(inputs, 'installed.json'), `${JSON.stringify(installed, null, 2)}\n`);
    fs.writeFileSync(installedFile, JSON.stringify(installed));
    const pick = picked(name, installed);
    const raw = `${JSON.stringify(pick.selection, null, 2)}\n`;
    fs.writeFileSync(path.join(inputs, 'raw.json'), raw);
    fs.writeFileSync(path.join(inputs, 'final.json'), raw);
    const rawFile = path.join(dir, 'raw.json');
    fs.writeFileSync(rawFile, raw);
    const selection = path.join(dir, 'selection.txt');
    const stackSelect = path.join(fixture.pluginRoot, 'scripts', 'stack-select.js');
    fs.writeFileSync(path.join(dir, 'select.out'), norm(run(fixture, dir, [stackSelect, '--selection', rawFile, '--graph', path.join(fixture.pluginRoot, 'meta', 'stack-graph.json'), '--emit', selection, '--check']).out));
    const delta = run(fixture, dir, [path.join(fixture.pluginRoot, 'scripts', 'derive-state.js'), '--delta', '--installed', installedFile, '--selection', selection, '--picked', rawFile]).out;
    fs.writeFileSync(path.join(inputs, 'delta.out'), norm(delta));
    // The installer's own log for that delta, run on a copy so the fixture stays as built; Windows spells its line ends CRLF.
    const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'command-scripts-log-'));
    try
    {
        fs.cpSync(dir, copy, { recursive: true, verbatimSymlinks: true });
        const there: Fixture = { root: fixture.root.replace(dir, copy), pluginRoot: fixture.pluginRoot };
        const adds = delta.split('\n').filter((l) => l.startsWith('add ')).flatMap((l) => ['--add', l.slice(4)]);
        const drops = delta.split('\n').filter((l) => l.startsWith('drop ') || l.startsWith('keep-parked ')).flatMap((l) => ['--drop', l.startsWith('drop ') ? l.slice(5) : l]);
        if (!adds.length || !drops.length) throw new Error(`${name}: the delta holds no add or no drop:\n${delta}\n${pick.add} / ${pick.drop}`);
        const log = run(there, copy, [installer, 'update', '--source', fixture.pluginRoot, '--scope', 'project', '--installed-only', ...adds, ...drops, '--keep-pins']).out;
        const text = cleanLog(normalize(log, there, copy));
        fs.writeFileSync(path.join(inputs, 'install.log'), name === 'copy-route' ? text.replace(/\n/g, '\r\n') : text);
    }
    finally { fs.rmSync(copy, { recursive: true, force: true }); }
}

if (process.argv[1] !== undefined && path.resolve(process.argv[1]) === import.meta.filename)
{
    const wanted = process.argv.slice(2);
    for (const name of FIXTURE_NAMES)
    {
        if (wanted.length && !wanted.includes(name)) continue;
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), `command-scripts-${name}-`));
        try { writeInputs(name, dir, buildFixture(name, dir)); console.log(`inputs written: ${name}`); }
        finally { fs.rmSync(dir, { recursive: true, force: true }); }
    }
}
