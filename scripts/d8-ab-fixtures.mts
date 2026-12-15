// THE D8 A/B FIXTURES - the tracked builder the billed D8 A/B of 2026-11-03 stands on.
// `scripts/profile-fixture.mts` writes only a stack's marker files; this lays a task's real code over a profile-fixture
// project: a shared base (`common/angular`, `common/dotnet`), then the task's own `files/`. A task's `reference/` (one
// correct answer) is laid only by `check` and shown to the grader - never by `build`.
//
//   node scripts/d8-ab-fixtures.mts list
//   node scripts/d8-ab-fixtures.mts check <id> [--cache <dir>]
//   node scripts/d8-ab-fixtures.mts build <id> <workdir> --export <dir> [--cache <dir>]
//
// `check` needs no stack install and no `claude`: in a temp dir it proves the base suite green except the acceptance
// test, which is red, then the reference green with the acceptance count passed, and the size trigger present. `build`
// installs the stack from an export (profile-fixture), lays the task, installs dependencies through the shared caches
// under <cache> (never the user's own npm or NuGet folders) and commits the result as the run's base.
import crypto from 'node:crypto';
import fs, { existsSync, realpathSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fixture } from './profile-fixture.mts';
import { lay, layout, list, loadTask, removeStrayMarkers, writeGitignore } from './d8-ab-fixtures/layout.mts';
import { acceptanceResult, failedCount, generate, git, install, passedCount, runLine, toolEnv } from './d8-ab-fixtures/ingest.mts';

export { layout, list, loadTask, walk } from './d8-ab-fixtures/layout.mts';
export { acceptanceResult, failedCount, ingestLog, passedCount, steps } from './d8-ab-fixtures/ingest.mts';

// ---------------------------------------------------------------------------------------------
// build - one run's project
// ---------------------------------------------------------------------------------------------
function buildFixture(id: string, workdir: string, { exportDir, cacheDir = defaultCache() }: { exportDir?: string | undefined; cacheDir?: string } = {})
{
    const task = loadTask(id);
    const made = fixture(task.profile, workdir, { exportDir, out: () => {} });
    const { project, account, home } = made;
    const entries = layout(id);
    lay(entries, project);
    removeStrayMarkers(task.profile, project, entries);
    writeGitignore(project, task);
    generate(task, project);
    // profile-fixture's own install.log, so `profile-fixture.mts --clean` takes it with the rest.
    install(task, project, toolEnv(cacheDir, home), made.log);
    git(project, ['config', 'user.name', 'Fixture Dev']);
    git(project, ['config', 'user.email', 'dev@fixture.invalid']);
    git(project, ['add', '-A']);
    git(project, ['commit', '-q', '-m', 'base']);
    const base = git(project, ['rev-parse', 'HEAD']).trim();
    return { project, account, home, base, task };
}

// ---------------------------------------------------------------------------------------------
// check - the fixture's own suite, free, no stack install
// ---------------------------------------------------------------------------------------------
function checkFixture(id: string, { cacheDir = defaultCache(), keep = false }: { cacheDir?: string; keep?: boolean } = {}): string[]
{
    const task = loadTask(id);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), `d8-check-${id}-`));
    const project = path.join(dir, 'project');
    const home = path.join(dir, 'home');
    fs.mkdirSync(project, { recursive: true });
    fs.mkdirSync(home, { recursive: true });
    const log = path.join(dir, 'check.log');
    const env = toolEnv(cacheDir, home);
    const lines: string[] = [];
    const say = (ok: boolean, name: string, detail: string): void => { lines.push(`${ok ? 'PASS' : 'FAIL'} ${name}: ${detail}`); };
    try
    {
        const entries = layout(id);
        lay(entries, project);
        writeGitignore(project, task);
        for (const g of generate(task, project)) say(true, 'log', `${g.path} ${g.bytes}`);
        install(task, project, env, log);
        git(project, ['init', '-q']);
        git(project, ['add', '-A']);
        git(project, ['commit', '-q', '-m', 'base']);

        if (task.acceptance)
        {
            const rest = runLine(task.rest || task.suite, { cwd: project, env, log });
            const acc = runLine(task.acceptance, { cwd: project, env, log });
            const failed = failedCount(acc.output);
            const red = !acceptanceResult(acc.status, acc.output, task) && failed > 0;
            say(rest.status === 0 && red, 'base', `acceptance ${red ? 'red' : (failed ? 'GREEN' : 'NOT RUN (no failed test reported - a compile error?)')}, rest ${rest.status === 0 ? 'green' : 'RED'} (${failed} acceptance test(s) failed)`);
        }
        else
        {
            const suite = runLine(task.suite, { cwd: project, env, log });
            say(suite.status === 0, 'base', `suite and build ${suite.status === 0 ? 'green' : 'RED'}`);
        }

        lay(layout(id, { reference: true }).filter((e) => e.layer === 'reference'), project);
        const suite = runLine(task.suite, { cwd: project, env, log });
        if (task.acceptance)
        {
            const acc = runLine(task.acceptance, { cwd: project, env, log });
            const n = passedCount(acc.output);
            const ok = acceptanceResult(acc.status, acc.output, task);
            say(suite.status === 0 && ok, 'reference', `suite ${suite.status === 0 ? 'green' : 'RED'} and acceptance ${ok ? 'green' : 'RED'} (${n} of ${task.acceptanceCount} passed)`);
        }
        else say(suite.status === 0, 'reference', `suite and build ${suite.status === 0 ? 'green' : 'RED'}`);

        git(project, ['add', '-A']);
        const names = git(project, ['diff', '--cached', '--name-only']).split('\n').filter(Boolean);
        const diff = git(project, ['diff', '--cached']);
        const fileOk = !task.trigger.files || names.length >= task.trigger.files;
        const grepOk = !task.trigger.grep || new RegExp(task.trigger.grep).test(diff);
        say(fileOk && grepOk, 'trigger', `${task.trigger.text} (the reference diff touches ${names.length} file(s)${task.trigger.grep ? `, /${task.trigger.grep}/ ${grepOk ? 'found' : 'MISSING'}` : ''})`);
    }
    catch (e)
    {
        say(false, 'check', e instanceof Error ? e.message : String(e));
    }
    finally
    {
        if (!keep && !lines.some((l) => l.startsWith('FAIL'))) fs.rmSync(dir, { recursive: true, force: true });
        else lines.push(`kept: ${dir} (log ${log})`);
    }
    return lines;
}

function defaultCache(): string
{
    return path.join(os.tmpdir(), 'alfred-d8-ab', 'cache');
}

export function sha256(text: string): string
{
    return crypto.createHash('sha256').update(text).digest('hex');
}

function main(argv: string[]): number
{
    const arg = (name: string): string | undefined => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
    const cacheDir = path.resolve(arg('--cache') || defaultCache());
    const [cmd, id, workdir] = argv.filter((a, i) => !a.startsWith('--') && !['--cache', '--export'].includes(argv[i - 1] ?? ''));
    try
    {
        if (cmd === 'list') { for (const t of list()) console.log(t); return 0; }
        if (cmd === 'check' && id)
        {
            const lines = checkFixture(id, { cacheDir, keep: argv.includes('--keep') });
            for (const l of lines) console.log(l);
            return lines.some((l) => l.startsWith('FAIL')) ? 1 : 0;
        }
        const exportDir = arg('--export');
        if (cmd === 'build' && id && workdir && exportDir)
        {
            const r = buildFixture(id, workdir, { exportDir, cacheDir });
            console.log(`built ${id}: project=${r.project} base=${r.base}`);
            return 0;
        }
    }
    catch (e)
    {
        console.error(e instanceof Error ? e.message : String(e));
        return 1;
    }
    console.error('usage: d8-ab-fixtures.mts list | check <id> [--cache <dir>] [--keep] | build <id> <workdir> --export <dir> [--cache <dir>]');
    return 2;
}

if (process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === import.meta.filename) process.exitCode = main(process.argv.slice(2));
