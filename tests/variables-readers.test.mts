// AC22: every hook, engine and script reads the stack's variables through the one loader (`layout.variablesOf` /
// `applyVariables`), never a moved key straight out of a settings env. This is the inventory: a hit outside ALLOWED
// and PENDING fails, and so does a PENDING row that no longer hits, so the list only shrinks - each task that converts
// a reader deletes its rows, and the last one leaves PENDING empty.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import environment from '../meta/environment.json' with { type: 'json' };
import { isTestFixture } from '../scripts/test-paths.mts';

const require = createRequire(import.meta.url);
const ROOT = path.join(import.meta.dirname, '..');
// The keys that move into `.variables`: the catalog minus the one that stays in the settings (spec D3).
const MOVED = environment.env.map((r) => r.key)
    .filter((k) => k !== 'ALFRED_CODE_HOOKS_OFF' && !k.startsWith('ALFRED_CODE_AUTO_RUN'))   // auto-run and who answers under it are a mode, never a variable
    .map((k) => k.slice('ALFRED_CODE_'.length));

// Readers still to convert, as `<file>:<key suffix | env-lookup>` - none since T12c: every reader goes through the loader.
const PENDING: string[] = [];

// No read of a moved key in a settings file. Only the loader and the writer are allowed whole.
// The loader's own parts (`layout-*.mts`, split from layout.mts) are the loader too, and are exempt the same way.
const WHOLE = new Set(['stack/hooks/layout.mts', 'scripts/install/variables.mts', 'scripts/variables.js']);
const ALLOWED: Record<string, string> = {
    'scripts/install/alfred-code-mcps.mts:MEMORY': 'merged view (settings env with the .variables values laid over it), held by AC23 test "AC23: at <scope> scope AUTO_COMPACT=1 and MEMORY=custom keep every autoCompactWindow row and autoMemoryEnabled false byte-identical; 0 in .variables removes the rows"',
    'scripts/install/alfred-code-command.mts:env-lookup': 'main reads its own env parameter through ctx.env (the SEED refusal and the session-file check), not a settings view - the Rule L rename of that parameter made both hits',
    'scripts/install/alfred-code-hooks.mts:env-lookup': 'stage 6 M6 reads HOOKS_OFF out of the settings view - the guard key that stays in the settings files (spec D3), no moved key, held by "M6: an update of a joined child keeps a whole hook its off-list names by hand, a part entry too, and the re-run changes nothing"',
    'scripts/install/alfred-code-closure-step.mts:env-lookup': 'reads HOOKS_OFF out of the settings read back - the guard key that stays in the settings files (spec D3), no moved key',
    'scripts/install/mcp-account.mts:env-lookup': 'compares the env of an MCP server entry with the wanted one - no stack variable',
    'stack/hooks/session-status-base.mts:env-lookup': 'envOf reads the env its caller hands it - the hook\'s env, which applyVariables fills',
    ...Object.fromEntries(['AUTO_COMPACT', 'MEMORY', 'DOCS_VERSIONING']
        .map((k) => [`scripts/install/alfred-code-variables.mts:${k}`, 'the keys whose flags the run compares with the loader\'s values - no settings read'])),
    'scripts/install/versioning/constants.mts:DOCS_VERSIONING': 'the key name as a constant - no settings read',
    'stack/hooks/docs-constants.mts:DOCS_VERSIONING': 'the key name as a constant - no settings read',
    'stack/hooks/hook-prelude-scoring-constants.mts:TURN_CHECK': 'the switches strict mode turns on, by name - no settings read',
    'stack/hooks/hook-prelude-scoring-constants.mts:SCORING': 'the switches an unset key reads as on, by name - no settings read',
    ...Object.fromEntries(['CONTEXT_WINDOW_FOR_1M', 'CONTEXT_WINDOW_FOR_300K', 'CONTEXT_WINDOW_FOR_200K']
        .map((k) => [`stack/hooks/fresh-session-types.mts:${k}`, 'the key names of a shape - no settings read'])),
    ...Object.fromEntries(['CONTEXT_WINDOW_DEFAULT', 'CONTEXT_WINDOW_FOR_1M', 'CONTEXT_WINDOW_FOR_300K', 'CONTEXT_WINDOW_FOR_200K']
        .map((k) => [`stack/hooks/fresh-session.mts:${k}`, 'freshAt reads the process env, which applyVariables fills'])),
    'stack/hooks/check-turn-build-command.mts:TURN_CHECK': 'switchOn reads the hook\'s env, which applyVariables fills',
    'stack/hooks/communication-reminder-modes.mts:SCORING': 'fromTag names the member whose mode file holds the state the line says - no moved variable is read',
    'stack/hooks/hook-prelude-ask.mts:GUARD_ASK': 'reads the env it is handed - the hook\'s env, which applyVariables fills',
    'stack/hooks/session-status-build.mts:HISTORY': 'envOf reads the env its caller hands it - the hook\'s env, which applyVariables fills',
    'scripts/install/docs-domains.mts:DOCS_VERSIONING': 'docsVersioningOnLeavingLocal compares the values its caller hands it (.variables and settings.local.json, each with its ledger env) against the ledger hash - no settings read, held by "install-scope: a move off local to <scope> reseeds the stack\'s local docs seed as git, with a line; the re-run changes nothing"',
    'scripts/install/settings-env.mts:DOCS_VERSIONING': 'merged view (settings env with the .variables values laid over it): the seed and --docs-versioning decide in it before the move writes .variables, held by "a fresh install with --docs-versioning <mode> writes the <mode>-shaped data ignore (<scope> scope)" and the AC7 fresh-install tests',
    'scripts/install/settings-write.mts:DOCS_VERSIONING': 'merged view (settings env with the .variables values laid over it): the seed and --docs-versioning decide in it before the move writes .variables, held by "a fresh install with --docs-versioning <mode> writes the <mode>-shaped data ignore (<scope> scope)" and the AC7 fresh-install tests',
    'scripts/install/settings-write-steps.mts:DOCS_VERSIONING': 'merged view (settings env with the .variables values laid over it): the seed and --docs-versioning decide in it before the move writes .variables, held by "a fresh install with --docs-versioning <mode> writes the <mode>-shaped data ignore (<scope> scope)" and the AC7 fresh-install tests',
    'scripts/install/settings-env.mts:AUTO_COMPACT': 'merged view (settings env with the .variables values laid over it), held by AC23 test "AC23: at <scope> scope AUTO_COMPACT=1 and MEMORY=custom keep every autoCompactWindow row and autoMemoryEnabled false byte-identical; 0 in .variables removes the rows"',
    'scripts/install/settings-write.mts:AUTO_COMPACT': 'merged view (settings env with the .variables values laid over it), held by AC23 test "AC23: at <scope> scope AUTO_COMPACT=1 and MEMORY=custom keep every autoCompactWindow row and autoMemoryEnabled false byte-identical; 0 in .variables removes the rows"',
    'scripts/install/settings-env.mts:MEMORY': 'merged view (settings env with the .variables values laid over it), held by AC23 test "AC23: at <scope> scope AUTO_COMPACT=1 and MEMORY=custom keep every autoCompactWindow row and autoMemoryEnabled false byte-identical; 0 in .variables removes the rows"',
    'scripts/install/settings-env.mts:AGENTS': 'applyEnv step 3f writes the --agents answer into the settings env or the overlay, the same merged view as MEMORY (3e) - the answer lands where the key already is, the old value gates the write, the changed flag and the log line (settings-env.mts `decide`, as the 3e of MEMORY), held by tests/install-agents.test.mts "--agents=claude,cursor over a saved cursor writes claude,cursor"',
    'scripts/install/settings-write.mts:AGENTS': 'the D5 pass asks whether settings.local.json holds a key the --agents answer decided (the `decided` list, as for MEMORY), the overlay being the merged view - no value read, held by tests/install-agents.test.mts "agents: --agents cursor is saved, recorded as answered, and named"',
    'scripts/install/settings-write.mts:MEMORY': 'merged view (settings env with the .variables values laid over it), held by AC23 test "AC23: at <scope> scope AUTO_COMPACT=1 and MEMORY=custom keep every autoCompactWindow row and autoMemoryEnabled false byte-identical; 0 in .variables removes the rows"',
    'scripts/install/settings-leave.mts:env-lookup': 'applyEnv\'s migration and the uninstall read the settings env to move or remove it; `prior.env` is the stamp\'s ledger',
    'scripts/install/settings-write.mts:env-lookup': 'applyEnv\'s migration and the uninstall read the settings env to move or remove it; `prior.env` is the stamp\'s ledger',
    'scripts/install/settings-write-steps.mts:env-lookup': 'applyEnv\'s migration and the uninstall read the settings env to move or remove it; `prior.env` is the stamp\'s ledger',
    'scripts/install/children-only-constants.mts:ROOT_SKILLS': 'the key name as a constant; children-only-read.mts switchOf reads it through layout.variablesOf with the launch env - no settings read, held by "ALFRED_CODE_ROOT_SKILLS=all after a trim removes exactly the trim keys and leaves the hide keys"',
    'scripts/lint-skills/constants.mts:DOCS_VERSIONING': 'the keys a lint check holds the seed to - no settings read',
    'stack/skills/mode-output-scoring/scripts/scorecard-effects.mts:SCORING_LEVEL': 'setting() reads layout.variablesOf at the project root, held by "the scorecard reads SCORING_LEVEL=90 from the root\'s .variables in a child"',
    'stack/skills/mode-output-scoring/scripts/scorecard-effects.mts:SCORING_ROUNDS': 'setting() reads layout.variablesOf at the project root, held by "the scorecard reads SCORING_LEVEL=90 from the root\'s .variables in a child"',
    'stack/skills/mode-output-scoring/scripts/scorecard-effects.mts:SCORING_END': 'setting() reads layout.variablesOf at the project root, held by "the scorecard reads SCORING_LEVEL=90 from the root\'s .variables in a child"',
    'stack/skills/mode-output-scoring/scripts/scorecard-effects.mts:SCORING_STALL': 'setting() reads layout.variablesOf at the project root, held by "the scorecard reads SCORING_LEVEL=90 from the root\'s .variables in a child"',
    'stack/skills/mode-output-scoring/scripts/scorecard-effects.mts:SCORING_FLOOR': 'setting() reads layout.variablesOf at the project root, held by "the scorecard reads SCORING_LEVEL=90 from the root\'s .variables in a child"',
    ...Object.fromEntries(['DEVELOPMENT_EXPERIENCE', 'PROJECT_EXPERIENCE']
        .map((k) => [`stack/skills/habits-dev-time/scripts/profile-constants.mts:${k}`, 'the key names profile.js writes: it is the one writer of a developer\'s own value, and reads the shared one through layout.variablesOf'])),
    'stack/hooks/mode-settings.mts:AUTO_COMPACT': 'writeModes writes the mode file itself - the mode block is the user\'s typed mode, read there by design (mode commands v2), held by mode-settings.test.mts',
    'stack/hooks/mode-settings.mts:env-lookup': 'autoRunHeld and writeModes read the mode file\'s own env - the mode file is the mode\'s one home, held by mode-settings.test.mts',
    'scripts/install/modes.mts:AUTO_COMPACT': 'refresh reads the mode file\'s own key to copy a team 1 once, the loader\'s values (layout.variablesOf) for the team\'s, held by install-modes.test.mts',
    'scripts/install/modes.mts:env-lookup': 'setAside, refresh and remove handle the mode block in the mode file itself, held by install-modes.test.mts',
    'stack/hooks/hook-prelude.mts:AUTO_COMPACT': 'compactCause reads the env it is handed - the hook\'s env, which applyVariables fills',
    'stack/hooks/mode-apply.mts:AUTO_COMPACT': 'a typed switch writes the mode file\'s own key through writeModes and reads it back through resolved (the mode file, else what applyVariables gives); the other hits name the key to refresh',
    'stack/hooks/mode-apply.mts:GUARD_LEVEL': 'levelNow reads through resolved - the mode file, else what applyVariables gives; the other hit names the key to refresh',
    'stack/hooks/mode-apply.mts:SCORING': 'standsNow reads through resolved - the mode file, else what applyVariables gives',
    ...Object.fromEntries(['CONTEXT_WINDOW_FOR_1M', 'CONTEXT_WINDOW_FOR_300K', 'CONTEXT_WINDOW_FOR_200K', 'CONTEXT_WINDOW_DEFAULT']
        .map((k) => [`stack/hooks/mode-apply.mts:${k}`, 'commandLine\'s envIs reads envOf(process.env, k), which applyVariables fills'])),
    ...Object.fromEntries(['SCORING', 'SCORING_LEVEL', 'SCORING_ROUNDS', 'SCORING_END', 'SCORING_STALL', 'SCORING_FLOOR']
        .map((k) => [`stack/hooks/mode-queue-constants.mts:${k}`, 'the names of the keys refreshed after a write - no settings read'])),
    'stack/hooks/hook-prelude-scoring.mts:SCORING': 'switchOn reads the hook\'s env, which applyVariables fills',
    'stack/hooks/hook-prelude-scoring.mts:SCORING_LEVEL': 'reads the hook\'s env, which applyVariables fills',
    'stack/hooks/hook-prelude-scoring.mts:SCORING_OUTPUTS': 'reads the hook\'s env, which applyVariables fills',
    'stack/hooks/hook-prelude-scoring.mts:SCORING_ROUNDS': 'reads the hook\'s env, which applyVariables fills',
    'stack/hooks/hook-prelude-scoring.mts:SCORING_END': 'reads the hook\'s env, which applyVariables fills',
    'stack/hooks/hook-prelude-scoring.mts:SCORING_STALL': 'reads the hook\'s env, which applyVariables fills',
    'stack/hooks/hook-prelude-scoring.mts:SCORING_FLOOR': 'reads the hook\'s env, which applyVariables fills',
    'stack/hooks/fresh-session-window.mts:CONTEXT_WINDOW_DEFAULT': 'freshAt reads the process env, which applyVariables fills',
    'stack/hooks/fresh-session-window.mts:CONTEXT_WINDOW_FOR_1M': 'freshAt reads the process env, which applyVariables fills',
    'stack/hooks/fresh-session-window.mts:CONTEXT_WINDOW_FOR_300K': 'freshAt reads the process env, which applyVariables fills',
    'stack/hooks/fresh-session-window.mts:CONTEXT_WINDOW_FOR_200K': 'freshAt reads the process env, which applyVariables fills',
    'stack/hooks/fresh-session-window.mts:FRESH_SESSION_PAYBACK': 'paybackOf reads the env it is handed - the process env applyVariables fills',
    'stack/hooks/fresh-session-window.mts:FRESH_SESSION_AFTER_HOURS': 'afterHoursOf reads the env it is handed - the process env applyVariables fills',
};

// Every tracked file is read, whatever it names: a file whose settings path moved to a constants file reads the same settings.
function scanned(): string[]
{
    return execFileSync('git', ['ls-files', '*.js', '*.mts'], { cwd: ROOT, encoding: 'utf8' }).split('\n').filter(Boolean)
        // the release matrices are test harnesses: they write 2.12.0-shaped settings on purpose, to update over them
        .filter((f) => !(f.endsWith('.test.js') || f.endsWith('.test.mts') || isTestFixture(f, fs.readFileSync(path.join(ROOT, f), 'utf8'))) && !f.startsWith('scripts/fixtures/') && !f.startsWith('docs/workspace-layering-matrix/') && !WHOLE.has(f) && !/^stack\/hooks\/layout-[a-z-]+\.mts$/.test(f));
}

// The rows one line hits. A process env read is no hit: the loader fills the process env, so those see the winner. A
// read of the loader's own values (`envOf(variablesOf(...).values, 'K')`) is no hit either: it is the loader.
function rowsOn(line: string): Set<string>
{
    const rest = line.replace(/process\.env\.ALFRED_CODE_\w+/g, '').replace(/process\.env\[[^\]]*\]/g, '')
        .replace(/envOf\((?:[\w.]+\s*\|\|\s*)?process\.env\s*,[^)]*\)/g, '')
        .replace(/envOf\(\s*[\w.]*variablesOf\([^)]*\)\.values\s*,\s*(['"`])\w+\1\s*\)/g, '');
    const found = new Set<string>();
    for (const s of MOVED)
    {
        // (a) `.env.ALFRED_CODE_<K>`, or a literal that is exactly the key (`[...]`, `Object.hasOwn(x, ...)` included);
        // (b) a literal that is exactly the suffix
        if (new RegExp(`\\.env\\.ALFRED_CODE_${s}\\b`).test(rest) || new RegExp(`(['"\`])(ALFRED_CODE_)?${s}\\1`).test(rest)) found.add(s);
        // (c) a settingFrom of the suffix
        const from = /settingFrom\(\{[^}]*suffix:\s*(['"`])([A-Z0-9_]+)\1/.exec(rest);
        if (from && from[2] === s) found.add(s);
    }
    // (b) a template literal whose head is a moved suffix's start, up to an underscore (`SCORING_${x}`)
    for (const m of rest.matchAll(/`([A-Z0-9_]+_)\$\{/g))
    {
        const head = m[1];
        if (head === undefined) continue;
        for (const s of MOVED) if (s.startsWith(head)) found.add(s);
    }
    // (c) a lookup into some object's env by a computed key
    if (/envOf\((?!process\.env)[^,()]*\.env\b/.test(rest) || /[\w)\]]\.env\[(?!['"`])/.test(rest)) found.add('env-lookup');
    return found;
}

function hits(): Map<string, number[]>
{
    const out = new Map<string, number[]>();
    for (const f of scanned())
    {
        fs.readFileSync(path.join(ROOT, f), 'utf8').split(/\r?\n/).forEach((line, i) =>
        {
            if (/^\s*(\/\/|\/\*|\*)/.test(line)) return;
            for (const k of rowsOn(line))
            {
                const row = `${f}:${k}`;
                if (!out.has(row)) out.set(row, []);
                out.get(row)?.push(i + 1);
            }
        });
    }
    return out;
}

test('no tracked .js outside the tests reads or writes a moved key in a settings env', () =>
{
    const found = hits();
    const stray = [...found].filter(([row]) => !ALLOWED[row] && !PENDING.includes(row)).map(([row, lines]) => `${row} (line ${lines.join(', ')})`);
    assert.deepStrictEqual(stray, [], 'read through layout.variablesOf, or list the row in ALLOWED with its reason');
    const gone = PENDING.filter((row) => !found.has(row));
    assert.deepStrictEqual(gone, [], 'a converted reader leaves PENDING in the same step');
});

test('PENDING is empty and every ALLOWED row still names a read the scan finds (AC22)', () =>
{
    assert.strictEqual(PENDING.length, 0);
    const found = hits();
    assert.deepStrictEqual(Object.keys(ALLOWED).filter((row) => !found.has(row)), [], 'a reader that no longer reads leaves ALLOWED in the same step');
});

test('the scan sees each access shape and passes over a process env read, a message and a comment', () =>
{
    const rows = (line: string) => [...rowsOn(line)].sort();
    assert.deepStrictEqual(rows('const v = data.env.ALFRED_CODE_MEMORY;'), ['MEMORY']);
    assert.deepStrictEqual(rows('if (Object.hasOwn(own, \'ALFRED_CODE_SCORING\')) x();'), ['SCORING']);
    assert.deepStrictEqual(rows('const v = envOf(view, \'DOCS_VERSIONING\');'), ['DOCS_VERSIONING']);
    assert.deepStrictEqual(rows('const k = `SCORING_${name}`;'), ['SCORING_END', 'SCORING_FLOOR', 'SCORING_LEVEL', 'SCORING_OUTPUTS', 'SCORING_ROUNDS', 'SCORING_STALL']);
    assert.deepStrictEqual(rows('const v = settingFrom({ env, projectDir, suffix: \'DOCS_VERSIONING\' });'), ['DOCS_VERSIONING']);
    assert.deepStrictEqual(rows('const v = settings.env[row.key];'), ['env-lookup']);
    assert.deepStrictEqual(rows('const v = envOf(data.env, suffix);'), ['env-lookup']);
    assert.deepStrictEqual(rows('const v = envOf(process.env, \'MEMORY\') || process.env.ALFRED_CODE_SCORING;'), []);
    assert.deepStrictEqual(rows('const v = envOf(env || process.env, \'HOOK_LOG_DIR\');'), []);
    assert.deepStrictEqual(rows('const on = envOf(variablesOf(root, { env: process.env }).values, \'TURN_CHECK\') === \'1\';'), [], 'the loader\'s own values');
    assert.deepStrictEqual(rows('return envOf(layout.variablesOf(root, { env: {}, layers: \'team\' }).values, \'DOCS_VERSIONING\');'), []);
    assert.deepStrictEqual(rows('const v = envOf(variablesOf(root).values, \'X\') || data.env.ALFRED_CODE_MEMORY;'), ['MEMORY'], 'a settings read beside it still hits');
    assert.deepStrictEqual(rows('log(\'set ALFRED_CODE_MEMORY in settings.json\');'), [], 'a key inside a longer string is no access');
    assert.deepStrictEqual(rows('const T = `T${n}`;'), [], 'a head that is no key fragment');
    assert.deepStrictEqual(rows('const CONFIG = /(?:\\.env[^/]*)$/;'), [], 'a regex naming .env files');
});

// Workspace versioning D10: `recommend --child` names the workspace root's value, so the walk shows it as the default.
function linkedChild(rootText: string | null)
{
    const { putWorkspace } = require('./workspace-fixture.mts') as typeof import('./workspace-fixture.mts');
    const top = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'recommend-ws-')));
    const root = path.join(top, 'ws');
    const child = path.join(root, 'api');
    for (const dir of [child, root]) fs.mkdirSync(path.join(dir, '.claude'), { recursive: true });
    for (const dir of [child, root]) fs.writeFileSync(path.join(dir, '.claude', 'alfred-code.stamp'), 'sha: x\nmanaged-env: \n');
    execFileSync('git', ['init', '-q', '-b', 'develop', '.'], { cwd: child });
    putWorkspace(root, { children: ['api'] });
    putWorkspace(child, { parent: '..' });
    const variables = path.join(root, '.alfred', '.variables');
    if (rootText !== null) fs.writeFileSync(variables, rootText);
    const recommend = (env: Record<string, string>, ...flags: string[]) => execFileSync('node', [path.join(ROOT, 'scripts', 'variables.js'), 'recommend', '--root', child, '--child', ...flags],
        { encoding: 'utf8', env: { ...process.env, CLAUDE_CONFIG_DIR: path.join(top, 'acct'), ...env } }).trim();
    return { top, variables, recommend };
}
const WORKSPACE_ON = { ALFRED_CODE_WORKSPACE: '1' };

test('recommend --child names the root\'s value', () =>
{
    const at = linkedChild('ALFRED_CODE_DOCS_VERSIONING=local\n');
    try
    {
        assert.strictEqual(at.recommend(WORKSPACE_ON), 'docs-versioning: from root local');
        assert.match(at.recommend({ ALFRED_CODE_WORKSPACE: '0' }), /^docs-versioning: recommend git - /, 'the switch off: no chain, as today');
        fs.writeFileSync(at.variables, 'ALFRED_CODE_DOCS_VERSIONING=maybe\n');
        assert.match(at.recommend(WORKSPACE_ON), /^docs-versioning: recommend git - /, 'a garbage root value is no answer');
        fs.rmSync(at.variables);
        assert.match(at.recommend(WORKSPACE_ON), /^docs-versioning: recommend git - /, 'a root with no value: as today');
    }
    finally { fs.rmSync(at.top, { recursive: true, force: true }); }
});

test('recommend --child keeps the firm local of a local-scope child over a git root', () =>
{
    const at = linkedChild('ALFRED_CODE_DOCS_VERSIONING=git\n');
    try
    {
        assert.match(at.recommend(WORKSPACE_ON, '--scope', 'local'), /^docs-versioning: recommend local - a local-scope child keeps its data root out of git$/,
            'a firm layout answer that differs from the root\'s is the default');
        assert.strictEqual(at.recommend(WORKSPACE_ON), 'docs-versioning: from root git', 'project scope is not firm: the root\'s value');
        fs.writeFileSync(at.variables, 'ALFRED_CODE_DOCS_VERSIONING=local\n');
        assert.strictEqual(at.recommend(WORKSPACE_ON, '--scope', 'local'), 'docs-versioning: from root local', 'a firm answer equal to the root\'s reads from root');
    }
    finally { fs.rmSync(at.top, { recursive: true, force: true }); }
});

// `variables.js agents`: the saved choice as the installer reads it, and whether a `.cursor` folder is there - read-only, for the walks.
test('variables.js agents: the value and the cursor-folder fact', () =>
{
    const top = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'variables-agents-')));
    try
    {
        const root = path.join(top, 'repo');
        fs.mkdirSync(path.join(root, '.claude'), { recursive: true });
        const agents = (extra: string[] = []): string => execFileSync('node', [path.join(ROOT, 'scripts', 'variables.js'), 'agents', '--root', root, ...extra],
            { encoding: 'utf8', env: { ...process.env, CLAUDE_CONFIG_DIR: path.join(top, 'acct'), ALFRED_CODE_AGENTS: '' } });
        assert.strictEqual(agents(), 'agents: claude,cursor (default - both)\ncursor-folder: no\nteam-file: no\n');
        fs.mkdirSync(path.join(root, '.alfred'));
        fs.writeFileSync(path.join(root, '.alfred', '.variables'), 'ALFRED_CODE_AGENTS=cursor\n');
        fs.mkdirSync(path.join(root, '.cursor'));
        assert.strictEqual(agents(), 'agents: cursor (saved)\ncursor-folder: yes\nteam-file: no\n');
        fs.writeFileSync(path.join(root, '.alfred', '.variables'), 'ALFRED_CODE_AGENTS=claude, cursor\n');
        assert.match(agents(), /^agents: invalid - ALFRED_CODE_AGENTS is 'claude, cursor' - it takes claude, cursor or claude,cursor; read as claude,cursor until fixed\n!! ALFRED_CODE_AGENTS is [^\n]+ \(in \.alfred\/\.variables\)\ncursor-folder: yes\nteam-file: no\n$/);
        fs.rmSync(path.join(root, '.cursor'), { recursive: true });
        fs.writeFileSync(path.join(root, '.cursor'), 'a file, no folder');
        assert.match(agents(), /cursor-folder: no\nteam-file: no\n$/, 'a .cursor that is a file is no folder');
        fs.writeFileSync(path.join(root, '.alfred', '.variables'), '');
        assert.throws(() => agents(['--scope', 'local']), /usage/, 'agents takes --root alone');
        const writes = fs.readdirSync(path.join(root, '.alfred'));
        assert.deepStrictEqual(writes, ['.variables'], 'read-only: nothing new written');
    }
    finally { fs.rmSync(top, { recursive: true, force: true }); }
});

// Task 3 (variables.json): the ledger names the variables rows under one label and reads the old label too.
const ledgerStamp = createRequire(import.meta.url)('../scripts/install/stamp-command.mts') as typeof import('../scripts/install/stamp-command.mts');
const ledgerLayout = createRequire(import.meta.url)('../stack/hooks/layout.mts') as typeof import('../stack/hooks/layout.mts');
const hashOf = (v: string) => ledgerStamp.valueHash(v);

test('readLedger folds .variables rows into variables.json; the new label wins a shared key', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ledger-fold-'));
    try {
        const file = path.join(dir, 'alfred-code.stamp');
        const [h1, h2, h3] = [hashOf('1'), hashOf('2'), hashOf('3')];
        fs.writeFileSync(file, `sha: x\nmanaged-env: .variables:ALFRED_CODE_HISTORY=${h1},.variables:ALFRED_CODE_MEMORY=${h2},variables.json:ALFRED_CODE_MEMORY=${h3}\n`);
        const env = ledgerStamp.readLedger(file)!.env!;
        assert.deepStrictEqual(env[ledgerLayout.VARIABLES_LEDGER], { ALFRED_CODE_HISTORY: h1, ALFRED_CODE_MEMORY: h3 });
        assert.strictEqual(env[ledgerLayout.OLD_VARIABLES_LEDGER], undefined);
    }
    finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('the stamp ledger spells the two variables labels as the loader does', () => {
    const text = fs.readFileSync(path.join(ROOT, 'scripts', 'install', 'stamp-ledger.mts'), 'utf8');
    const spelled = (name: string, value: string): RegExp => new RegExp(`const ${name} = ['"]${value.replace(/\./g, '\\.')}['"];`);
    assert.match(text, spelled('VARIABLES_LEDGER', ledgerLayout.VARIABLES_LEDGER));
    assert.match(text, spelled('OLD_VARIABLES_LEDGER', ledgerLayout.OLD_VARIABLES_LEDGER));
});

test('a ledger with rows under the old label alone reads them under the new one and renders the new label', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ledger-fold-'));
    try {
        const file = path.join(dir, 'alfred-code.stamp');
        const h = hashOf('5');
        fs.writeFileSync(file, `sha: x\nmanaged-env: .variables:ALFRED_CODE_HISTORY=${h}\n`);
        const read = ledgerStamp.readLedger(file)!;
        assert.deepStrictEqual(read.env![ledgerLayout.VARIABLES_LEDGER], { ALFRED_CODE_HISTORY: h });
        const text = ledgerStamp.renderLedger({ env: read.env ?? {} }).join('\n');
        assert.match(text, new RegExp(`variables\\.json:ALFRED_CODE_HISTORY=${h}`));
        assert.doesNotMatch(text, /\.variables:/);
    }
    finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
