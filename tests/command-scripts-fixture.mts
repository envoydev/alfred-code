// TEST HELPER (not shipped): the five fixture installs the command-script parity tests share. Each one is laid out in a
// temp folder by the seed sandbox (`seedRun`, scripts/seed-sandbox.mts) from this working tree, then frozen: the
// volatile parts of the shipped stack (skill, rule and seat text, the environment catalog, the install stamp's lists)
// are replaced by fixed ones, so a golden under scripts/fixtures/command-scripts/goldens/ does not drift with the
// release. The goldens are written by hand from setup-plugin/commands/{status,configure,validate}.md; the inputs the
// parity test feeds (stub.json, raw.json, ...) sit in scripts/fixtures/command-scripts/<fixture>/.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { cleanExport } from '../scripts/clean-export.mts';
import * as rt from '../scripts/install/runtime.mts';
import { putWorkspace } from './workspace-fixture.mts';
import { realLong } from '../scripts/test-paths.mts';
import { scrubStackEnv, seedRun } from '../scripts/seed-sandbox.mts';
import type { Runner } from '../scripts/variables-env.mts';
import { write as writeVariables } from '../scripts/install/variables.mts';

export const FIXTURE_NAMES = ['plugin-route', 'copy-route', 'workspace-child', 'no-transcripts', 'older-install'] as const;
export type FixtureName = (typeof FIXTURE_NAMES)[number];
export interface Fixture { root: string; pluginRoot: string }
// The file format of the variables a fixture holds: the 3.28.0 dotenv file (an old-state fixture, the default) or the 3.29.0 variables.json.
export const VARIABLE_FORMATS = ['dotenv', 'json'] as const;
export type VariableFormat = (typeof VARIABLE_FORMATS)[number];

const REPO = path.join(import.meta.dirname, '..');
export const FIXTURES_DIR = path.join(import.meta.dirname, '..', 'scripts', 'fixtures', 'command-scripts');
export const fixtureInputs = (name: FixtureName): string => path.join(FIXTURES_DIR, name);
export const goldenPath = (name: FixtureName, part: string): string => path.join(FIXTURES_DIR, 'goldens', `${name}-${part}.txt`);

// What each fixture keeps of the shipped stack: the picks the install is trimmed to.
const KEEP_SKILLS = ['dotnet-testing', 'npm'];
const KEEP_AGENTS = ['aspnet-implementer'];
const KEEP_RULES = ['alfred-preferences', 'markdown-docs'];
const KEEP_HOOKS = ['guard-protected-force-push', 'guard-catastrophic-rm', 'instrument-tool-usage'];
const SELECTION = 'skill dotnet-testing\nskill npm\nagent aspnet-implementer\nrule markdown-docs\n';
const COPY_ROUTE = { ALFRED_CODE_HOOKS_VIA_PLUGIN: 'false', ALFRED_CODE_SKILLS_VIA_PLUGIN: 'false' };
const NOON = Date.parse('2026-07-24T12:00:00.000Z');

const fixedSkill = (name: string): string => `---\nname: ${name}\ndescription: "Use when working on ${name} in the fixture project. Not for anything else."\n---\n\n# ${name}\n\nFixture body.\n`;
const FIXED_AGENT = '---\nname: aspnet-implementer\ndescription: "Use to build one task of an ASP.NET Core plan in the fixture project."\ntools: Read, Edit\nmodel: opus\neffort: xhigh\n---\n\nFixture seat.\n';
const FIXED_RULES: Record<string, string> = {
    'alfred-preferences': '# Preferences\n\nFixture pathless rule.\n',
    'markdown-docs': '---\ndescription: Fixture path-scoped rule.\npaths: ["**/*.md"]\n---\n\nFixture markdown rule.\n',
};
const FIXED_AGENTS_MD = '# Fixture project\n\nFixture instructions.\n';

let SOURCE: string | null = null;

// The one snapshot every fixture installs from and every script runs from: this tree's tracked files, with the volatile
// shipped text replaced. Removed at exit.
function source(): string
{
    if (SOURCE) return SOURCE;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'command-scripts-source-'));
    process.on('exit', () => { fs.rmSync(dir, { recursive: true, force: true }); });
    cleanExport(REPO, dir);
    const put = (rel: string, text: string): void => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), text); };
    fs.copyFileSync(path.join(FIXTURES_DIR, 'catalog', 'environment.json'), path.join(dir, 'meta', 'environment.json'));
    fs.copyFileSync(path.join(FIXTURES_DIR, 'catalog', 'migrations.json'), path.join(dir, 'meta', 'migrations.json'));
    for (const name of KEEP_SKILLS) put(`stack/skills/${name}/SKILL.md`, fixedSkill(name));
    for (const name of KEEP_AGENTS) put(`stack/agents/${name}.md`, FIXED_AGENT);
    for (const [name, text] of Object.entries(FIXED_RULES)) put(`stack/rules/${name}.md`, text);
    put('stack/AGENTS.template.md', FIXED_AGENTS_MD);
    SOURCE = dir;
    return dir;
}

export const stampLine = (text: string, key: string): string | undefined => text.split('\n').find((l) => l.startsWith(`${key}:`));
// Rewrites one `key: a,b=h,...` list line of a stamp to the entries `keep` accepts (by the name before `=`).
function filterStamp(file: string, edits: Record<string, (name: string) => boolean>): void
{
    const lines = fs.readFileSync(file, 'utf8').split('\n').map((line) =>
    {
        for (const [key, keep] of Object.entries(edits))
        {
            if (!line.startsWith(`${key}:`)) continue;
            const items = line.slice(key.length + 1).split(',').map((s) => s.trim()).filter(Boolean).filter((s) => keep(s.split('=')[0] as string));
            return `${key}: ${items.join(',')}`;
        }
        return line;
    });
    fs.writeFileSync(file, lines.join('\n'));
}

// The install cut down to the fixed picks: every other skill, rule and canary file goes, with its stamp entry.
function trim(repo: string): void
{
    const stamp = path.join(repo, '.claude', 'alfred-code.stamp');
    for (const kind of ['skills', 'agents'])
    {
        const keep = kind === 'skills' ? KEEP_SKILLS : KEEP_AGENTS;
        const dir = path.join(repo, '.claude', kind);
        for (const name of fs.existsSync(dir) ? fs.readdirSync(dir) : []) if (!keep.includes(name)) fs.rmSync(path.join(dir, name), { recursive: true, force: true });
    }
    for (const dir of [path.join(repo, '.alfred', 'stack', 'rules'), path.join(repo, '.claude', 'rules')])
        for (const file of fs.existsSync(dir) ? fs.readdirSync(dir) : []) if (!KEEP_RULES.includes(file.replace(/\.md$/, ''))) fs.rmSync(path.join(dir, file), { force: true });
    filterStamp(stamp, {
        'picked-skills': (n) => KEEP_SKILLS.includes(n), 'library-skills': (n) => KEEP_SKILLS.includes(n),
        'picked-agents': (n) => KEEP_AGENTS.includes(n), 'library-agents': (n) => KEEP_AGENTS.includes(n),
        'library-rules': (n) => KEEP_RULES.includes(n), 'installed-always-rules': (n) => KEEP_RULES.includes(n),
        'shipped-hooks': (n) => KEEP_HOOKS.includes(n), 'managed-files': (n) => n !== 'rules/alfred-rules.md',
    });
}

// The copy route's hooks cut down to the fixed three, so the hooks table holds a fixed set: the files not named go (an
// engine stays), and the settings `hooks` block wires two of the three.
const COPY_HOOKS = KEEP_HOOKS;
function trimCopyHooks(repo: string): void
{
    const dir = path.join(repo, '.claude', 'hooks');
    const engines = /^(docs|handoff|layout|history|plan-status|quality-run|workspace-file)$/;
    for (const file of fs.readdirSync(dir))
    {
        const base = file.replace(/(-command)?\.(js|mts)$/, '');
        if (/\.js$/.test(file) && !engines.test(base) && !COPY_HOOKS.includes(base)) { fs.rmSync(path.join(dir, file)); fs.rmSync(path.join(dir, `${base}-command.mts`), { force: true }); }
    }
    const settingsFile = path.join(repo, '.claude', 'settings.local.json');
    const settings = readJson(settingsFile);
    const wire = (command: string, matcher?: string): unknown => ({ ...(matcher ? { matcher } : {}), hooks: [{ type: 'command', command: `"$CLAUDE_PROJECT_DIR/.claude/hooks/${command}"`, timeout: 10 }] });
    settings.hooks = { PreToolUse: [wire('guard-catastrophic-rm.js', 'Bash|PowerShell|Monitor'), wire('instrument-tool-usage.js', '.*')] };
    fs.writeFileSync(settingsFile, `${JSON.stringify(settings, null, 2)}\n`);
}

const write = (file: string, text: string): void => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
const dated = (file: string, at: number = NOON): void => { fs.utimesSync(file, new Date(at), new Date(at)); };

// The generated docs: what each capture wrote, with a fixed `Captured:` line and a fixed mtime.
function layDocs(repo: string): void
{
    const docs = path.join(repo, '.alfred', 'docs');
    const doc = (rel: string, text: string): void => { write(path.join(docs, rel), text); dated(path.join(docs, rel)); };
    doc('awareness/ARCHITECTURE-AWARENESS.md', '# Architecture awareness\n\nCaptured: main@a1b2c3d, 2026-07-24\n');
    doc('awareness/watch.json', '{}\n');
    doc('preferences/PROJECT-CODE-PREFERENCES.md', '# Preferences\n\nCaptured: master@9a68219, 2026-07-24\n');
    doc('preferences/GIT-PREFERENCES.md', '# Git preferences\n');
    doc('quality/ARCHITECTURE-ASSESSMENT.md', '# Assessment\n\nAs of: main@a1b2c3d, 2026-07-24 (recomputed domain)\n');
    for (const n of ['one', 'two', 'three']) doc(`quality/loops/${n}.md`, `# Loop ${n}\n`);
}

// A generated pathless rule and a user-authored skill, the two rows a library check never names.
function layExtras(repo: string): void
{
    write(path.join(repo, '.claude', 'rules', 'alfred-awareness.md'), '# Awareness\n\nGenerated fixture rule.\n');
    write(path.join(repo, '.claude', 'skills', 'my-team-notes', 'SKILL.md'), fixedSkill('my-team-notes'));
}

// A session transcript of the project that used one skill and no seat, under the sandbox's account.
const encode = (dir: string): string => dir.replace(/[^a-zA-Z0-9]/g, '-');
function layTranscript(dir: string, project: string): void
{
    const folder = path.join(dir, 'acct', 'projects', encode(realLong(project)));
    const stamp = '2026-07-20T10:00:00.000Z';
    const row = (o: unknown): string => JSON.stringify(o);
    write(path.join(folder, 'fx-session-1.jsonl'), [
        row({ type: 'user', timestamp: stamp, cwd: realLong(project), sessionId: 'fx1', uuid: 'u1', parentUuid: null, message: { role: 'user', content: 'start' } }),
        row({ type: 'assistant', timestamp: stamp, cwd: realLong(project), sessionId: 'fx1', uuid: 'a1', parentUuid: 'u1',
            message: { role: 'assistant', model: 'claude-opus-5-5', id: 'msg-fx1', content: [{ type: 'tool_use', id: 't1', name: 'Skill', input: { skill: 'npm' } }],
                usage: { input_tokens: 10, output_tokens: 20, cache_read_input_tokens: 100, cache_creation_input_tokens: 0 } } }),
        '',
    ].join('\n'));
}

// The three plugin folders the listing points at: the core carries nothing, the others one description each, so the
// plugin floor of status counts them by name.
// The plugin-route core declares one SessionStart hook inline in its plugin.json, a `node` launch: a computed injection, which the
// plugin floor line names as unknown (status.md:203-204). The other fixtures' core declares none.
const INLINE_HOOKS = ', "hooks": { "SessionStart": [{ "hooks": [{ "type": "command", "command": "node", "args": ["${CLAUDE_PLUGIN_ROOT}/hooks/start.js"] }] }] }';
function layPlugins(dir: string, coreHooks: boolean): void
{
    const plugin = (name: string, extra: [string, string][] = [], hooks = ''): void =>
    {
        write(path.join(dir, 'plugins', name, '.claude-plugin', 'plugin.json'), `{ "name": "${name}", "version": "1.0.0"${hooks} }\n`);
        for (const [rel, text] of extra) write(path.join(dir, 'plugins', name, rel), text);
    };
    plugin('alfred-code', [], coreHooks ? INLINE_HOOKS : '');
    plugin('typescript-lsp', [['commands/lsp.md', '---\ndescription: "Fixture LSP command."\n---\n\nBody.\n']]);
    plugin('claude-hud', [['skills/hud/SKILL.md', '---\nname: hud\ndescription: "Fixture HUD skill, shown in the status line."\n---\n\nBody.\n']]);
}

// What `claude plugin list --json` answers for a fixture: the core row first, then the fixture's own.
function listing(name: FixtureName, root: string, dir: string): unknown[] | null
{
    const installPath = (plugin: string): string => path.join(dir, 'plugins', plugin);
    const core = (version: string, enabled: boolean): unknown => ({ id: 'alfred-code@envoydev', version, scope: 'project', enabled, projectPath: root, installPath: installPath('alfred-code') });
    const elsewhere = { id: 'alfred-code@envoydev', version: '3.0.0', scope: 'local', enabled: true, projectPath: path.join(path.dirname(root), 'elsewhere'), installPath: installPath('alfred-code') };
    if (name === 'copy-route') return [core('3.0.0', false)];
    if (name === 'older-install') return [core('2.0.0', true)];
    if (name === 'workspace-child') return [core('3.0.0', true), { id: 'claude-hud@claude-hud', version: '0.15.1', scope: 'user', enabled: true, installPath: installPath('claude-hud') }];
    return [core('3.0.0', true),
        { id: 'typescript-lsp@claude-plugins-official', version: '1.0.0', scope: 'project', enabled: true, projectPath: root, installPath: installPath('typescript-lsp'),
            errors: ['plugin not found'], errorDetails: [{ type: 'plugin-not-found', message: 'plugin not found in its marketplace' }] },
        { id: 'claude-hud@claude-hud', version: '0.14.0', scope: 'user', enabled: true, installPath: installPath('claude-hud') },
        elsewhere];
}

const readJson = (file: string): Record<string, unknown> => JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>;
// Merges keys into the `env` block of the project's local settings file (the stack's file at every scope).
function setEnv(repo: string, env: Record<string, string>, extra: Record<string, unknown> = {}): void
{
    const file = path.join(repo, '.claude', 'settings.local.json');
    const settings = readJson(file);
    settings.env = { ...((settings.env as Record<string, string> | undefined) ?? {}), ...env };
    Object.assign(settings, extra);
    fs.writeFileSync(file, `${JSON.stringify(settings, null, 2)}\n`);
}

// The `.alfred/.variables` file the fixture holds: exactly the lines given. The install left a variables.json, which would be the held file
// and hide these lines, so it goes: the fixture stands for an install that still holds the dotenv file.
// `format` 'json' is its twin: the same lines as the installer's own writer lays them into a variables.json, with no `.variables` beside it, so the
// readers answer from the 3.29.0 file. The goldens hold for both, except where one names the held file (`heldName`).
const setVariables = (repo: string, lines: string[], format: VariableFormat = 'dotenv'): void =>
{
    const dir = path.join(repo, '.alfred');
    fs.rmSync(path.join(dir, 'variables.json'), { force: true });
    if (format === 'dotenv') { write(path.join(dir, '.variables'), `${lines.join('\n')}\n`); return; }
    fs.rmSync(path.join(dir, '.variables'), { force: true });
    const updates: Record<string, string> = {};
    for (const line of lines) updates[line.slice(0, line.indexOf('='))] = line.slice(line.indexOf('=') + 1);
    const done = writeVariables(path.join(dir, 'variables.json'), updates);
    if (done.why) throw new Error(`the fixture's variables.json could not be written (${done.why})`);
};
// The name of the file a fixture of `format` holds its variables in, as a golden spells it.
export const heldName = (format: VariableFormat): string => (format === 'json' ? 'variables.json' : '.variables');

// Lays one fixture out under `dir` and returns where its project and its plugin snapshot are.
export function buildFixture(name: FixtureName, dir: string, format: VariableFormat = 'dotenv'): Fixture
{
    const pluginRoot = source();
    const child = name === 'workspace-child';
    const copy = name === 'copy-route';
    const rel = child ? 'repo/child' : 'repo';
    seedRun(child ? ['install', 'install'] : 'install', SELECTION, {
        plugins: '[]', source: pluginRoot, env: copy ? COPY_ROUTE : {}, cwds: child ? ['repo', 'repo/child'] : [],
        prepare: child ? (repo) => { fs.mkdirSync(path.join(repo, 'child')); rt.execCommand('git', ['init', '-q', path.join(repo, 'child')]); } : () => {},
        inspect(repo)
        {
            fs.mkdirSync(dir, { recursive: true });
            fs.cpSync(path.dirname(repo), dir, { recursive: true, verbatimSymlinks: true });
            return null;
        },
    });
    const top = path.join(dir, 'repo');
    const root = path.join(dir, ...rel.split('/'));
    for (const project of child ? [top, root] : [top]) { trim(project); layExtras(project); layDocs(project); }
    layPlugins(dir, name === 'plugin-route');
    fs.writeFileSync(path.join(dir, 'plugins.json'), JSON.stringify(listing(name, realLong(root), realLong(dir))));

    // The values each fixture's variables hold: the states `variables.js env` tells apart.
    const base = ['ALFRED_CODE_DOCS_VERSIONING=git', 'ALFRED_CODE_INSTRUMENT=0', 'ALFRED_CODE_SCORING=1', 'ALFRED_CODE_SCORING_LEVEL=80',
        'ALFRED_CODE_CONTEXT_WINDOW_FOR_1M=400000', 'ALFRED_CODE_CONTEXT_WINDOW_FOR_300K=280000'];
    if (name === 'plugin-route' || name === 'no-transcripts')
    {
        setVariables(root, base, format);
        setEnv(root, { ALFRED_CODE_HOOKS_OFF: 'instrument-tool-usage', ALFRED_CODE_AUTO_RUN: '1' });
    }
    if (copy)
    {
        trimCopyHooks(root);
        setVariables(root, ['ALFRED_CODE_INSTRUMENT=0', 'ALFRED_CODE_SCORING=1', 'ALFRED_CODE_SCORING_LEVEL=80', 'ALFRED_CODE_HISTORY=3',
            'ALFRED_CODE_CONTEXT_WINDOW_FOR_1M=0', 'ALFRED_CODE_CONTEXT_WINDOW_FOR_300K=0'], format);
        setEnv(root, { ALFRED_CODE_HOOKS_OFF: '' });
    }
    if (child)
    {
        putWorkspace(top, { role: 'root', children: ['child'] });
        putWorkspace(root, { parent: '..', role: null });
        setVariables(top, [...base, 'ALFRED_CODE_HISTORY=3'], format);
        setVariables(root, ['ALFRED_CODE_DOCS_VERSIONING=git', 'ALFRED_CODE_SCORING=1', 'ALFRED_CODE_SCORING_LEVEL=80'], format);
        setEnv(root, { ALFRED_CODE_HOOKS_OFF: '' });
        setEnv(top, { ALFRED_CODE_HOOKS_OFF: '' });
        fs.appendFileSync(path.join(root, '.claude', 'alfred-code.stamp'), 'own-picks: skill/npm\n');
    }
    if (name === 'older-install')
    {
        setVariables(root, ['ALFRED_CODE_DOCS_VERSIONING=git', 'ALFRED_CODE_INSTRUMENT=2', 'ALFRED_CODE_SCORING_LEVEL=150', 'ALFRED_CODE_CONTEXT_WINDOW_FOR_1M=400000', 'ALFRED_CODE_CONTEXT_WINDOW_FOR_300K=280000'], format);
        setEnv(root, { ALFRED_CODE_SCORER: '1', ALFRED_CODE_MONITOR: 'log', ALFRED_CODE_PUSH_GATE: '0', ALFRED_CODE_DOCS_PATH: '.alfred/docs', ALFRED_CODE_ALLOW_WRITE_OUTSIDE: '1', ALFRED_CODE_HOOKS_OFF: '' }, { enabledPlugins: { 'csharp-lsp@claude-plugins-official': true } });
    }
    if (name !== 'no-transcripts' && name !== 'older-install') layTranscript(dir, root);
    if (name === 'plugin-route')
    {
        for (const note of ['one', 'two']) execFileSync(process.execPath, [path.join(root, '.claude', 'hooks', 'handoff.js'), 'put', `feature/1/seat/${note}`, '--text', `note ${note}`], { cwd: root, env: fixtureEnv(dir) });
    }
    return { root: realLong(root), pluginRoot: realLong(pluginRoot) };
}

// The environment a callee runs in against a fixture: the sandbox as HOME and account, its stub `claude` first on PATH, no
// stack variable from the machine.
export function fixtureEnv(dir: string): NodeJS.ProcessEnv
{
    const env = scrubStackEnv({ ...process.env });
    for (const key of Object.keys(env)) if (key.startsWith('CLAUDE_CODE_')) delete env[key];
    return { ...env, HOME: dir, USERPROFILE: dir, CLAUDE_CONFIG_DIR: path.join(dir, 'acct'), PATH: `${path.join(dir, 'bin')}${path.delimiter}${process.env.PATH ?? ''}`,
        CLAUDE_STUB_LOG: path.join(dir, 'claude-calls.log'), CLAUDE_STUB_PLUGINS: path.join(dir, 'plugins.json') };
}

// A script's output with every absolute path of the fixture spelled as the goldens spell it: the project as `<root>`,
// the plugin snapshot as `<plugin>`, the sandbox as `<sandbox>`, and a CRLF as a LF.
export function normalize(text: string, fixture: Fixture, dir: string): string
{
    let out = text.replace(/\r\n/g, '\n');
    const pairs: [string, string][] = [[encode(fixture.root), '<root-encoded>'], [encode(realLong(dir)), '<sandbox-encoded>'], [fixture.root, '<root>'], [fixture.pluginRoot, '<plugin>'], [realLong(dir), '<sandbox>'], [dir, '<sandbox>']];
    for (const [from, to] of pairs.sort((a, b) => b[0].length - a[0].length)) out = out.split(from).join(to);
    return out;
}

// A golden as the parity test compares it: its comment column (`  # status.md:57`) stripped, blank lines kept.
export function stripCitations(text: string): string
{
    return text.replace(/[ \t]+# (status|configure|validate)\.md:\d+([-,]\d+)*[ \t]*$/gm, '');
}

// The Runner every part's child calls go through: the fixture's stub.json answers each, keyed by the command as the body
// writes it - the plugin root and the project root dropped from the front of each path.
// The key a call has in stub.json: the argv as the body writes it, with the plugin root and the project root dropped from the
// front of each path and, in that path, a Windows backslash turned into the `/` the key spells.
export function stubKey(argv: readonly string[], fixture: Fixture, dir: string): string
{
    return normalize(argv.join(' '), fixture, dir).replace(/<(?:root|plugin)>[\\/](\S*)/g, (_all, rest: string) => rest.replace(/\\/g, '/'));
}

// What `claude plugin list --json` answers for a fixture's stub listing: its `<root>` and `<sandbox>` put back as the paths
// they stand for. The paths go in as JSON strings, so a Windows backslash is escaped and the text still parses.
export function stubListing(plugins: unknown[], fixture: Fixture, dir: string): string
{
    const escaped = (p: string): string => JSON.stringify(p).slice(1, -1);
    return JSON.stringify(plugins).split('<root>').join(escaped(fixture.root)).split('<sandbox>').join(escaped(realLong(dir)));
}

export function stubRunner(name: FixtureName, fixture: Fixture, dir: string): Runner
{
    const stub = JSON.parse(fs.readFileSync(path.join(fixtureInputs(name), 'stub.json'), 'utf8')) as { plugins: unknown[] | null; children: Record<string, string> };
    return (argv) =>
    {
        const key = stubKey(argv, fixture, dir);
        // The plugin CLI: the stub's listing with its paths put back, or no CLI at all.
        if (key === 'claude plugin list --json')
        {
            if (stub.plugins === null) return { status: 1, stdout: '', stderr: 'claude: command not found' };
            return { status: 0, stdout: stubListing(stub.plugins, fixture, dir), stderr: '' };
        }
        // A long call (derive-state's --floor and its settings files) is keyed by its first words, as the stub writes it.
        const exact = Object.hasOwn(stub.children, key) ? key : Object.keys(stub.children).filter((k) => key.startsWith(`${k} `)).sort((a, b) => b.length - a.length)[0];
        const out = exact === undefined ? undefined : stub.children[exact];
        return out === undefined ? { status: 1, stdout: '', stderr: `no stub for ${key}` } : { status: 0, stdout: out, stderr: '' };
    };
}
