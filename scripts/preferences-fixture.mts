// The shared fixture of the preferences suites (preferences-*.test.mts): the C3 example, a git project builder and the script runner.

import assert from 'node:assert';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const ROOT = path.join(import.meta.dirname, '..');
export const SCRIPT = path.join(ROOT, 'stack', 'skills', 'capture-preferences', 'scripts', 'preferences.js');
// One hold's room: an entry past CAP fails lint, the edit hold's two docs past it only draw a note (the user's ruling of 2026-10-22); GIT_CAP caps the git doc alone.
export const CAP = 5000;
export const GIT_CAP = 5000;

export const C3 = [
    '## C3 - No static classes',
    '<!-- id: c3 -->',
    '- Rule: model behaviour as instances behind an interface; a static class only where the language requires one.',
    '- Scope: src/**/*.cs',
    '- Why: testable and replaceable without touching callers.',
    '- Except: extension-method holders; source-generator output.',
    '- Check: regex `\\bstatic class\\b` in `src/**/*.cs`, excluding `**/*Extensions.cs`',
].join('\n');
export const doc = (title: string, ...entries: string[]): string => `# ${title}\n\nUpdated: 2026-10-20\n\n${entries.join('\n\n')}\n`;

export function git(cwd: string, ...args: string[]): string
{
    const r = spawnSync('git', ['-c', 'user.email=t@example.com', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' });
    assert.strictEqual(r.status, 0, r.stderr);
    return r.stdout;
}

// A git project with `files` committed (by default one C# file, so the C3 example's Scope: reaches a file), then `prefs` ({ 'PERSONAL-CODE', ARCHITECTURE, GIT, 'PROJECT-CODE' } doc texts)
// under the docs root.
export function project({ files = { 'src/a.cs': 'class A {}\n' }, prefs = {}, docsRoot = '.alfred/docs', settings = null }: { files?: Record<string, string>; prefs?: Record<string, string>; docsRoot?: string; settings?: Record<string, unknown> | null } = {})
{
    const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'preferences-')));
    const put = (rel: string, text: string) => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), text); };
    git(dir, 'init', '-q', '-b', 'main');
    for (const [rel, text] of Object.entries(files)) put(rel, text);
    put('README.md', 'x\n');
    git(dir, 'add', '-A');
    git(dir, 'commit', '-qm', 'seed');
    if (settings) put('.claude/settings.json', JSON.stringify(settings));
    const prefDir = path.isAbsolute(docsRoot) ? path.join(docsRoot, 'preferences') : path.join(dir, docsRoot, 'preferences');
    for (const [area, text] of Object.entries(prefs))
    {
        fs.mkdirSync(prefDir, { recursive: true });
        fs.writeFileSync(path.join(prefDir, `${area}-PREFERENCES.md`), text);
    }
    return { dir, put, rm: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

export function run(dir: string, ...args: string[])
{
    const env = { ...process.env };
    for (const k of Object.keys(env)) if (k.startsWith('ALFRED_CODE_')) delete env[k];
    const r = spawnSync(process.execPath, [SCRIPT, ...args], { cwd: dir, encoding: 'utf8', env });
    return { code: r.status, out: r.stdout, err: r.stderr, lines: r.stdout.split('\n').filter(Boolean) };
}

// The seed the installer writes, as a project holds it: the date filled in.
const SEED = path.join(ROOT, 'stack', 'skills', 'capture-preferences', 'references', 'git-seed.md');
export const seeded = () => fs.readFileSync(SEED, 'utf8').replace(/__TODAY__/g, '2026-10-21');

// One CODE doc padded to exactly `n` chars: the edit hold's cap counts it with the architecture doc.
export const sized = (n: number) =>
{
    const base = doc('Code preferences', C3);
    return `${base}\n${'x'.repeat(n - base.length - 2)}\n`;
};
// The edit hold's two docs have no cap of their own since the user's ruling of 2026-10-22 - the hook caps what it hands
