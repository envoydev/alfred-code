// No script that reads the variables prints an experience text or writes it into a file of its own: one marker text in every home of the two
// keys, then the output of the installer, of each report and of the session collector's bundle searched for it.
import assert from 'node:assert';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { POSIX_ONLY, outAt, stepAt } from '../scripts/seed-sandbox.mts';
import { at, scenario, setEnv, setVar, update } from './install-workspace-fixture.mts';
import { makeSession } from './collect-fixture.mts';
import { grepBundle, run as collect, type ContextJson } from './collect-session-fixture.mts';

const DEV = 'ALFRED_CODE_DEVELOPMENT_EXPERIENCE';
const PROJECT = 'ALFRED_CODE_PROJECT_EXPERIENCE';
const MARK = 'EXPMARK';
const REPO = path.join(import.meta.dirname, '..');
const script = (name: string): string => path.join(REPO, 'scripts', name);

// The homes of the two values, and the answers file the `set` call below is handed: the text belongs there.
const HOMES = /^(variables\.json|settings\.json|settings\.local\.json|answers\.json)$/;
// Every other file under `dir`, with its text.
function filesOf(dir: string, out: Map<string, string> = new Map()): Map<string, string>
{
    for (const entry of fs.readdirSync(dir, { withFileTypes: true }))
    {
        const file = path.join(dir, entry.name);
        if (entry.isDirectory()) { if (entry.name !== '.git') filesOf(file, out); }
        else if (entry.isFile() && !HOMES.test(entry.name)) out.set(file, fs.readFileSync(file, 'utf8'));
    }
    return out;
}

// Each report, run in the project the installer left: its whole output, and every file it wrote or changed, the homes apart.
function reports(work: string): Record<string, string>
{
    const root = at(work, '.');
    const base = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(ALFRED_CODE_|CLAUDE_)/.test(name)));
    const env = { ...base, HOME: path.join(work, 'home'), USERPROFILE: path.join(work, 'home'), CLAUDE_CONFIG_DIR: path.join(work, 'acct'), PATH: `${path.join(work, 'bin')}${path.delimiter}${process.env.PATH}` };
    const vars = (...args: string[]): string[] => [script('variables.js'), ...args, '--root', '.'];
    const calls: Record<string, string[]> = {
        show: vars('show'),
        agents: vars('agents'),
        recommend: vars('recommend', '--experience'),
        env: vars('env', '--catalog', path.join(REPO, 'meta', 'environment.json'), '--migrations', path.join(REPO, 'meta', 'migrations.json'), '--for', 'validate'),
        configure: vars('env', '--catalog', path.join(REPO, 'meta', 'environment.json'), '--migrations', path.join(REPO, 'meta', 'migrations.json'), '--for', 'configure'),
        status: [script('status-tables.js'), '--root', '.', '--areas', 'general,1,2,3,4,5,6,7,8'],
        preflight: [script('update-preflight.js'), '--snapshot', REPO, '--root', '.'],
        audit: [script('audit-install.js'), '.'],
        set: vars('set', '--from', path.join(work, 'answers.json')),
    };
    fs.writeFileSync(path.join(work, 'answers.json'), JSON.stringify({ [DEV]: `${MARK}-set-developer`, [PROJECT]: `${MARK}-set-project` }));
    return Object.fromEntries(Object.entries(calls).map(([name, args]) =>
    {
        const before = filesOf(work);
        const r = spawnSync(process.execPath, args, { cwd: root, env, encoding: 'utf8' });
        const wrote = [...filesOf(work)].filter(([file, text]) => before.get(file) !== text).map(([file, text]) => `\n--- wrote ${file}\n${text}`);
        return [name, `${r.stdout}${r.stderr}${wrote.join('')}`];
    }));
}

test('no installer run and no report prints an experience text', POSIX_ONLY, () =>
{
    const lay = (work: string) =>
    {
        setVar(work, '.', { [DEV]: `${MARK}-team-developer`, [PROJECT]: `${MARK}-team-project` });
        setEnv(work, '.', 'settings.json', { [DEV]: `${MARK}-shared-developer`, [PROJECT]: `${MARK}-shared-project` });
        setEnv(work, '.', 'settings.local.json', { [DEV]: `${MARK}-own-developer`, [PROJECT]: `${MARK}-own-project` });
    };
    const r = scenario([{ at: '.' }, update('.', { before: lay }), update('.', { args: ['--print-plan'] }), update('.', { after: reports }),
        { at: '.', act: 'uninstall' }], { failOk: true });
    r.outs.forEach((out, i) => assert.ok(!`${out}${r.errs[i] ?? ''}`.includes(MARK), `installer step ${i}: ${outAt(r.outs, i)}`));
    const seen = stepAt(r.steps, 3);
    for (const name of ['show', 'env', 'status', 'preflight']) assert.match(seen[name] ?? '', /DEVELOPMENT_EXPERIENCE/, `${name} ran over the values`);
    for (const [name, text] of Object.entries(seen)) assert.ok(!text.includes(MARK), `${name}: ${text}`);
});

test('the session collector\'s bundle holds no experience text', (t) =>
{
    const fx = makeSession({ git: true }); t.after(fx.cleanup);
    fx.write(path.join(fx.dataRoot, 'variables.json'), JSON.stringify({ DevelopmentExperience: `${MARK}-team-developer`, ProjectExperience: 'unknown' }));
    fx.write(path.join(fx.project, '.claude', 'settings.local.json'), JSON.stringify({ env: { [PROJECT]: `${MARK}-own-project` } }));
    collect(fx);
    const { variables } = JSON.parse(fs.readFileSync(path.join(fx.out, 'context.json'), 'utf8')) as ContextJson;
    assert.deepStrictEqual([variables[DEV], variables[PROJECT]], [{ value: 'set (22 chars)', from: 'own' }, { value: 'set (19 chars)', from: 'settings.local.json' }]);
    assert.ok(!grepBundle(fx.out, MARK));
});
