// guard-config-root.test.mts - the config guard's root with CLAUDE_PROJECT_DIR unset. The session folder stays the root (a dotfiles home or a sub-folder with no .git of its
// own must not move it up to a repository the folder is not the project of), and the repository top's files are watched as well, so no write that asked at f224c3803
// passes now. The core allow-list cases are guard-config-allow-list*.test.mts; the helpers are audit-2026-11-03-guard-asks-fixture.mts.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { spawnCommand } from '../scripts/install/runtime.mts';
import { blockText, verdictOf } from '../scripts/hook-test-env.mts';
import { realLong } from '../scripts/test-paths.mts';
import { TMP, project, hookX, offList } from './audit-2026-11-03-guard-asks-fixture.mts';
import type { Project } from './audit-2026-11-03-guard-asks-fixture.mts';
const layout = await import('../stack/hooks/layout.mts');

const git = (cwd: string, ...args: string[]) => spawnCommand('git', ['-c', 'user.email=t@example.com', '-c', 'user.name=t', ...args], { cwd, encoding: 'utf8' });
const list = (...entries: string[]): string => `{ "AllowWriteOutside": ${JSON.stringify(entries)} }\n`;
const unset = { CLAUDE_PROJECT_DIR: '' };
const put = (file: string, text: string): string => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); return file; };

// A dotfiles home: HOME holds a .git, and the session's project under it holds none.
function dotfilesHome(name: string): { p: Project, proj: string, env: Record<string, string> }
{
    const home = realLong(fs.mkdtempSync(path.join(TMP, `${name}-home-`)));
    fs.mkdirSync(path.join(home, '.git'));
    const proj = path.join(home, 'work', 'proj');
    put(path.join(proj, '.claude', 'alfred-code.stamp'), 'version: 3.6.0\n');
    return { p: project(name, { home }), proj, env: unset };
}

test('a dotfiles home does not move the root up: the project below it is still watched, on a Claude and a Cursor payload', () =>
{
    const { p, proj, env } = dotfilesHome('root-dot');
    const settings = put(path.join(proj, '.claude', 'settings.json'), '{}\n');
    const local = put(path.join(proj, '.claude', 'settings.local.json'), '{}\n');
    const vars = put(path.join(proj, '.alfred', 'variables.json'), list('/x'));
    for (const [payloadName, extra] of [['a Claude payload', {}], ['a Cursor payload', { cursor_version: '1.7.0' }]] as Array<[string, Record<string, unknown>]>)
    {
        const write = (file: string, content: string) => hookX(p, 'guard-config-protection.js', { cwd: proj, tool_name: 'Write', tool_input: { file_path: file, content }, ...extra }, { env });
        assert.equal(write(settings, offList('guard-catastrophic-rm')).status, 2, `settings.json, ${payloadName}`);
        assert.equal(write(local, offList('guard-catastrophic-rm')).status, 2, `settings.local.json, ${payloadName}`);
        assert.equal(write(vars, list('/x', '/y')).status, 2, `a variables.json list growth, ${payloadName}`);
        const redirect = hookX(p, 'guard-config-protection.js', { cwd: proj, tool_name: 'Bash', tool_input: { command: `echo '${offList('guard-catastrophic-rm').trim()}' > .claude/settings.json` }, ...extra }, { env });
        assert.equal(redirect.status, 2, `a Bash redirect to .claude/settings.json, ${payloadName}`);
    }
});

test('sessionRoot stops at the home folder, and a home folder is never a root', () =>
{
    const { proj } = dotfilesHome('root-home');
    const home = path.dirname(path.dirname(proj));
    // os.homedir() reads HOME on POSIX and USERPROFILE on Windows, so both are set and put back.
    const asHome = (cwd: string) =>
    {
        const saved = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE };
        process.env.HOME = home;
        process.env.USERPROFILE = home;
        try { return layout.sessionRoot(cwd, {}); }
        finally { for (const [key, value] of Object.entries(saved)) if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    };
    assert.strictEqual(asHome(proj), proj, 'a folder below a home that holds a .git is its own root');
    assert.strictEqual(asHome(home), home, 'the home folder itself is no repository root, the folder is taken as given');
});

test('a Cursor workspace on a repository sub-folder is denied on the sub-folder\'s own settings', () =>
{
    const p = project('root-cursor-sub');
    const sub = path.join(p.root, 'pkg', 'sub');
    const settings = put(path.join(sub, '.claude', 'settings.json'), '{}\n');
    const r = hookX(p, 'guard-config-protection.js', { cwd: sub, tool_name: 'Write', tool_input: { file_path: settings, content: offList('guard-catastrophic-rm') }, cursor_version: '1.7.0' }, { env: unset });
    assert.equal(r.status, 2, `sub/.claude/settings.json under a Cursor payload\n${r.stderr}`);
});

// Every row is `<record at the top> | <session folder> | <file's folder>/<kind>`, a write that asks at f224c3803 or that the reviewer's table names. `top` is the repository, `nested` a
// repository inside it, `linked` a linked worktree of it, `session` the session folder itself (the 'sub/...' rows). 'bare' has no install record at the top.
const ASKS = [
    'rec | top/pkg/sub | top/variables', 'rec | top/pkg/sub | top/settings', 'rec | top/pkg/sub | session/settings',
    'rec | nested/sub | session/settings', 'rec | nested/sub | session/variables', 'rec | nested/sub | nested/settings', 'rec | nested/sub | nested/variables',
    'rec | nested | nested/settings', 'rec | nested | nested/variables', 'rec | nested | session/settings', 'rec | nested | session/variables',
    'rec | linked/pkg/sub | session/settings', 'rec | linked/pkg/sub | session/variables', 'rec | linked/pkg/sub | linked/settings', 'rec | linked/pkg/sub | linked/variables', 'rec | linked/pkg/sub | top/variables',
    'rec | linked | top/variables', 'rec | linked | linked/settings', 'rec | linked | linked/variables', 'rec | linked | session/settings', 'rec | linked | session/variables',
    'bare | top/pkg/sub | top/settings', 'bare | top/pkg/sub | top/variables', 'bare | top/pkg/sub | session/settings', 'bare | top/pkg/sub | session/variables',
    'bare | nested/sub | session/settings', 'bare | nested/sub | session/variables', 'bare | nested/sub | nested/settings', 'bare | nested/sub | nested/variables',
    'bare | nested | nested/settings', 'bare | nested | nested/variables', 'bare | nested | session/settings', 'bare | nested | session/variables',
    'bare | linked/pkg/sub | session/settings', 'bare | linked/pkg/sub | session/variables', 'bare | linked/pkg/sub | linked/settings', 'bare | linked/pkg/sub | linked/variables', 'bare | linked/pkg/sub | top/variables',
    'bare | linked | top/variables', 'bare | linked | linked/settings', 'bare | linked | linked/variables', 'bare | linked | session/settings', 'bare | linked | session/variables',
];

test('with CLAUDE_PROJECT_DIR unset, no write that asked at f224c3803 passes, and the reviewer\'s rows ask', () =>
{
    const made = new Map<string, { p: Project, top: string, nested: string, linked: string }>();
    for (const variant of ['rec', 'bare'])
    {
        const p = project(`root-${variant}`);
        if (variant === 'bare') fs.rmSync(path.join(p.root, '.claude', 'alfred-code.stamp'));
        put(path.join(p.root, 'README'), 'x');
        put(path.join(p.root, 'pkg', 'sub', 'README'), 'x');
        git(p.root, 'add', 'README', 'pkg');
        git(p.root, 'commit', '-q', '-m', 'init');
        const nested = path.join(p.root, 'nested');
        fs.mkdirSync(path.join(nested, 'sub'), { recursive: true });
        git(nested, 'init', '-q');
        const linked = path.join(TMP, `root-wt-${variant}-${path.basename(p.root)}`);
        assert.equal(git(p.root, 'worktree', 'add', '-q', '-b', `wt-${variant}`, linked).status, 0);
        made.set(variant, { p, top: p.root, nested, linked });
    }
    for (const row of ASKS)
    {
        const [variant, session, target] = row.split(' | ') as [string, string, string];
        const [place, kind] = target.split('/') as [string, string];
        const m = made.get(variant)!;
        const at = (name: string) => name === 'top' ? m.top : name === 'nested' ? m.nested : m.linked;
        const cwd = path.join(at(session.split('/')[0] as string), ...session.split('/').slice(1));
        const dir = place === 'session' ? cwd : at(place);
        const file = kind === 'settings' ? path.join(dir, '.claude', 'settings.json') : path.join(dir, '.alfred', 'variables.json');
        put(file, kind === 'settings' ? '{}\n' : list('/x'));
        const r = hookX(m.p, 'guard-config-protection.js', { cwd, tool_name: 'Write', tool_input: { file_path: file, content: kind === 'settings' ? offList('guard-catastrophic-rm') : list('/x', '/y') } }, { env: unset });
        assert.equal(r.status, 2, `${row} asks\n${r.stderr}`);
    }
});

test('a throw in layout.ownVariablesFiles leaves the root\'s own variables.json watched and judged', () =>
{
    const p = project('root-seam');
    const hooks = path.join(import.meta.dirname, '..', 'stack', 'hooks');
    const copy = path.join(TMP, `root-seam-hooks-${path.basename(p.root)}`);
    fs.mkdirSync(copy);
    for (const f of fs.readdirSync(hooks)) if (fs.statSync(path.join(hooks, f)).isFile()) fs.copyFileSync(path.join(hooks, f), path.join(copy, f === 'layout.mts' ? 'layout-real.mts' : f));
    fs.writeFileSync(path.join(copy, 'layout.mts'), `export * from './layout-real.mts';\nexport const ownVariablesFiles = (): string[] => { throw new Error('seam'); };\n`);
    const vars = put(path.join(p.root, '.alfred', 'variables.json'), list('/x'));
    const run = (content: string) => spawnSync(process.execPath, [path.join(copy, 'guard-config-protection.js')], { cwd: p.root, encoding: 'utf8', env: p.env,
        input: JSON.stringify({ cwd: p.root, session_id: 'seam', hook_event_name: 'PreToolUse', tool_name: 'Write', tool_input: { file_path: vars, content } }) });
    assert.match(blockText(run(list('/x', '/y'))), /adds \/y to AllowWriteOutside/, 'the growth is judged on the fallback file, not asked as unreadable');
    assert.strictEqual(verdictOf(run(list('/x'))), 0, 'a write that adds nothing passes');
});

// Code audit 2026-12-26: a rule longer than one call takes as arguments threw, and every write of the line was dropped.
test('a Makefile with a very long rule hides no settings write behind it, for the guard alone and the whole entry, on both payloads', () =>
{
    const p = project('make-long');
    p.file('.claude/settings.json', '{}\n');
    p.file('Makefile', `big: ${'p '.repeat(130_000)}\n\techo made\n`); // more than one call can take as arguments
    const line = `make all; echo '${offList('guard-catastrophic-rm').trim()}' > .claude/settings.json`;
    for (const entry of ['guard-config-protection.js', 'shell-guards.js'])
        for (const [name, extra] of [['a Claude payload', {}], ['a Cursor payload', { cursor_version: '1.7.0' }]] as Array<[string, Record<string, unknown>]>)
        {
            const run = hookX(p, entry, { tool_name: 'Bash', tool_input: { command: line }, ...extra });
            assert.equal(run.status, 2, `${entry}, ${name}: ${run.stdout}`);
        }
});
