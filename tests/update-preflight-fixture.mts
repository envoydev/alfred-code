// TEST HELPER (not shipped): the scaffold, the run of update-preflight.js and the fixture values the update-preflight-*.test.mts
// suites share. Nothing here asserts.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import test from 'node:test';
import { putWorkspace } from './workspace-fixture.mts';

export const SCRIPT = path.join(import.meta.dirname, '..', 'scripts', 'update-preflight.js');

// Every folder a case makes goes under os.tmpdir() through here, and the suite removes them all when its file ends.
const made: string[] = [];
test.after(() => { for (const dir of made) fs.rmSync(dir, { recursive: true, force: true }); });
export function tempDir(prefix: string): string
{
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
    made.push(dir);
    return dir;
}

export interface Fixture { files: { status: string; filename: string; previous_filename?: string }[] }
export interface ScaffoldOptions { migrations?: unknown[]; settings?: Record<string, unknown> | null; stamp?: string | null; fixture?: Fixture }
export interface RunResult { out: string; code: number }
export type WorkspaceInput = Parameters<typeof putWorkspace>[1];

export const FIXTURE: Fixture = { files: [
    { status: 'modified', filename: 'stack/skills/csharp/SKILL.md' },
    { status: 'modified', filename: 'stack/skills/dotnet/SKILL.md' },
    // a second file of the SAME skill is still one skill changed (measured: skills=108 against 78 shipped)
    { status: 'modified', filename: 'stack/skills/dotnet/references/testing.md' },
    { status: 'modified', filename: 'stack/hooks/model-windows.json' },
    { status: 'modified', filename: 'stack/hooks/guard-secret-value.js' },
    { status: 'added', filename: 'stack/hooks/guard-new-thing.js' },
    { status: 'removed', filename: 'stack/rules/web-conventions.md' },
    { status: 'modified', filename: 'README.md' },
] };

export function scaffold({ migrations = [], settings = null, stamp = 'sha: aaa111\nversion: 0.2.60\n', fixture = FIXTURE }: ScaffoldOptions = {})
{
    const root = tempDir('preflight-');
    const snap = path.join(root, 'repo');
    fs.mkdirSync(path.join(snap, 'scripts', 'install'), { recursive: true });
    fs.mkdirSync(path.join(snap, 'meta'), { recursive: true });
    ((from, to) => { fs.copyFileSync(from, to); const code = from.replace(/\.js$/, '-command.mts'); if (code !== from && fs.existsSync(code)) fs.copyFileSync(code, path.join(path.dirname(to), path.basename(code))); })(path.join(import.meta.dirname, '..', 'scripts', 'stamp-compare.js'), path.join(snap, 'scripts', 'stamp-compare.js'));
    // The compare's summary code is a folder beside it, which a release snapshot carries whole.
    fs.cpSync(path.join(import.meta.dirname, '..', 'scripts', 'stamp-compare'), path.join(snap, 'scripts', 'stamp-compare'), { recursive: true });
    for (const f of ['source.mts', 'source-constants.mts']) fs.copyFileSync(path.join(import.meta.dirname, '..', 'scripts', 'install', f), path.join(snap, 'scripts', 'install', f));
    fs.copyFileSync(path.join(import.meta.dirname, '..', 'scripts', 'install', 'brand.mts'), path.join(snap, 'scripts', 'install', 'brand.mts')); for (const f of ['node-floor.js', 'node-floor-constants.js']) fs.copyFileSync(path.join(import.meta.dirname, '..', 'scripts', 'install', f), path.join(snap, 'scripts', 'install', f));
    // The compare makes its stdio blocking through the prelude a release snapshot carries beside it.
    fs.mkdirSync(path.join(snap, 'stack', 'hooks'), { recursive: true });
    for (const file of fs.readdirSync(path.join(import.meta.dirname, '..', 'stack', 'hooks')).filter((name) => name.startsWith('hook-prelude') || name === 'quality-args.mts')) fs.copyFileSync(path.join(import.meta.dirname, '..', 'stack', 'hooks', file), path.join(snap, 'stack', 'hooks', file));
    fs.writeFileSync(path.join(snap, 'RELEASE-SOURCE'), 'sha: bbb222\nversion: 0.2.70\n');
    fs.writeFileSync(path.join(snap, 'meta', 'migrations.json'), JSON.stringify({ _comment: 'x'.repeat(2000), migrations }));

    const install = path.join(root, 'project');
    fs.mkdirSync(path.join(install, '.claude'), { recursive: true });
    if (stamp !== null) fs.writeFileSync(path.join(install, '.claude', 'alfred-code.stamp'), stamp);
    if (settings) fs.writeFileSync(path.join(install, '.claude', 'settings.json'), JSON.stringify(settings));
    const fixtureFile = path.join(root, 'compare.json');
    fs.writeFileSync(fixtureFile, JSON.stringify(fixture));
    return { snap, install, fixtureFile };
}

export function run(args: string[], env: NodeJS.ProcessEnv = process.env): RunResult
{
    try { return { out: execFileSync('node', [SCRIPT, ...args], { encoding: 'utf8', env }), code: 0 }; }
    catch (e) { const failure = e as { stdout: string; status: number }; return { out: failure.stdout, code: failure.status }; }
}
