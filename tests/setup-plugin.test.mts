import test from 'node:test';
import assert from 'node:assert';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import graph from '../meta/stack-graph.json' with { type: 'json' };
import { MODE_KEYS, VARIABLE_KEYS } from '../stack/hooks/layout.mts';
import { isolateHookSuite, legacyBlock } from '../scripts/hook-test-env.mts';
import { WARNING, CURRENT_LINK_WARNING } from '../scripts/install/node-path-constants.mts';
import * as plugins from '../scripts/install/plugins-command.mts';
import * as lintSkills from '../scripts/lint-skills.mts';
import { POSIX_ONLY, seedRun } from '../scripts/seed-sandbox.mts';
import * as stackSelect from '../scripts/stack-select-command.mts';
import { invalidReason, type EnvRow } from '../scripts/variables-env.mts';
import { configureView, validateView } from '../scripts/variables-env/view.mts';
import { askBlocks } from '../scripts/ask-blocks.mts';
import { configureText } from './configure-text-fixture.mts';

isolateHookSuite({ ownTmp: true });
const { foreignEntries } = plugins;
const { commandFiles } = lintSkills;

const ROOT = path.join(import.meta.dirname, '..');
const PLUGIN_DIR = path.join(ROOT, 'setup-plugin');
const MANIFEST = path.join(ROOT, '.claude-plugin', 'plugin.json');

// 2026-11-14: the envoydev catalog moved to envoydev/plugins-marketplaces, which lists the core from this repo. The
// repo root carries the core's own manifest, generated from the same entry the catalog used to hold inline.
test('the root plugin.json is the core manifest, and every path it lists exists', () => {
    const core = JSON.parse(fs.readFileSync(MANIFEST, 'utf8'));
    assert.strictEqual(core.name, 'alfred-code');
    assert.ok(!fs.existsSync(path.join(ROOT, '.claude-plugin', 'marketplace.json')), 'no catalog here - it lives in envoydev/plugins-marketplaces');
    assert.deepStrictEqual(core.commands, ['./setup-plugin/commands/'], 'the commands ship from the core as the commands FOLDER, so no command file can ship dead');
    const shipped = commandFiles(path.join(PLUGIN_DIR, 'commands'));
    assert.ok(shipped.includes('init.md') && shipped.includes('uninstall.md') && !shipped.includes('setup.md'), 'init and uninstall among them; setup merged into init (2026-10-17)');
    assert.ok(typeof core.description === 'string' && core.description.trim() !== '');
    for (const rel of [...(core.commands || []), ...(core.skills || []), ...(core.agents || [])])
        assert.ok(fs.existsSync(path.join(ROOT, rel)), `the core lists a path that does not exist: ${rel}`);
    assert.ok(JSON.stringify(core.hooks).includes('stack/hooks/shell-guards.js') && JSON.stringify(core.hooks).includes('stack/hooks/file-guards.js'), 'the core declares the stack hooks INLINE, so nothing sits at the shared root');
});

// alfred-mods and alfred-tools are the catalog's other entries, each from its own repo (the user's ruling of
// 2026-11-04: one marketplace for every plugin). The installer neither installs, updates nor removes them: only the
// core and the names the stack retired are its own, so an uninstall never takes a sibling plugin with it.
test('the stack owns the core and its retired names, never a sibling plugin of the catalog', () => {
    const foreign = foreignEntries(ROOT);
    for (const name of ['alfred-mods', 'alfred-tools', 'session-inspector']) assert.ok(foreign.has(name), `${name} is not the stack's`);
    for (const name of ['alfred-code', 'alfred-code-hooks']) assert.ok(!foreign.has(name), `${name} is the stack's`);
});

test('plugin.json is valid, the commands folder is listed (ten commands), and the router skill exists', () => {
    const pj = JSON.parse(fs.readFileSync(path.join(PLUGIN_DIR, '.claude-plugin', 'plugin.json'), 'utf8'));
    assert.strictEqual(pj.name, 'alfred-code');
    assert.ok(typeof pj.version === 'string' && pj.version.trim() !== '');
    assert.ok(typeof pj.description === 'string' && pj.description.trim() !== '');
    // Plugin COMMANDS display namespaced-only (/alfred-code:init); plugin SKILLS display bare -
    // so the workers must be commands and the router a skill named exactly like the plugin
    // (bare /alfred-code, no /alfred-code:alfred-code stutter). Empirically proven layout.
    // The FOLDER is listed (2026-11-12): a sub-folder is one more `:` segment of the name (/alfred-code:mode:scoring).
    assert.deepStrictEqual(pj.commands, ['./commands/']);
    assert.deepStrictEqual(commandFiles(path.join(PLUGIN_DIR, 'commands')),
        ['configure.md', 'init.md', 'mode/auto-compact.md', 'mode/auto-run.md', 'mode/guard-level.md', 'mode/scoring.md', 'status.md', 'uninstall.md', 'update.md', 'validate.md']);
    for (const name of ['init', 'update', 'configure', 'validate', 'status', 'uninstall'])
    {
        assert.ok(fs.existsSync(path.join(PLUGIN_DIR, 'commands', `${name}.md`)), `the /alfred-code:${name} command exists`);
    }
    assert.ok(!fs.existsSync(path.join(PLUGIN_DIR, 'commands', 'setup.md')), 'no setup command - it merged into init (2026-10-17)');
    assert.ok(fs.existsSync(path.join(PLUGIN_DIR, 'skills', 'alfred-code', 'SKILL.md')), 'the /alfred-code router skill exists');
    assert.ok(!fs.existsSync(path.join(PLUGIN_DIR, 'commands', 'alfred-code.md')), 'no router COMMAND - a command named like the plugin displays as the /alfred-code:alfred-code stutter');
});

// The mode commands (2026-11-12; guard-level, 2026-12-03): typed by the user alone, `on|off`, a short body that repeats the hook's
// `[mode]` line and names no stack skill (a command ships in the core, a skill may be absent).
test('the mode commands: user-typed only, on|off (a level word for guard-level), a short body around the [mode] line', () => {
    for (const name of ['scoring', 'auto-run', 'auto-compact', 'guard-level'])
    {
        const typed = name === 'guard-level' ? 'high\\|medium\\|low' : name === 'auto-run' ? 'on \\[present\\|away\\]\\|off' : 'on\\|off';
        const text = fs.readFileSync(path.join(PLUGIN_DIR, 'commands', 'mode', `${name}.md`), 'utf8');
        const fm = (/^---\n([\s\S]*?)\n---\n/.exec(text) || ['', ''])[1];
        const body = text.slice(text.indexOf('\n---\n', 4) + 5);
        assert.match(fm, /^disable-model-invocation: true$/m, `${name}: only the user types it`);
        // mode commands v2 stage 3: scoring takes a level, then the rounds, after on|off
        const hint = { scoring: /^argument-hint: on\|off \[level\] \[level \[stall\] \| stall <n> \| rounds <n> \| <n>\] \[floor\]$/m, 'guard-level': /^argument-hint: high\|medium\|low$/m, 'auto-compact': /^argument-hint: on\|off \[window\]$/m, 'auto-run': /^argument-hint: on \[present\|away\]\|off$/m }[name] || /^argument-hint: on\|off$/m;
        assert.match(fm, hint, `${name}: the argument hint`);
        assert.match(fm, new RegExp(`^description: .*/alfred-code:mode:${name} ${typed}`, 'm'), `${name}: the description names the typed form`);
        assert.ok(body.split('\n').filter((l) => l.trim()).length <= 12, `${name}: a body of at most 12 lines`);
        assert.ok(body.includes('[mode]'), `${name}: the body acts on the hook's [mode] line`);
        assert.ok(body.includes(`/alfred-code:mode:${name} $ARGUMENTS`), `${name}: the body shows what was typed`);
        assert.doesNotMatch(body, /mode-(auto-run|output-scoring)\b/, `${name}: names no stack skill`);
    }
});

test('the auto-run command with no hook line takes a stop\'s Recommended option only while the user is away', () => {
    const body = fs.readFileSync(path.join(PLUGIN_DIR, 'commands', 'mode', 'auto-run.md'), 'utf8').replace(/\s+/g, ' ');
    assert.match(body, /each stop takes its `\(Recommended\)` option while they are away \(no typed prompt in the last 10 minutes\), listed in the close/);
});

// Task 18a, then 2026-10-17: init is ONE command with two phases - the install (the selection walk and the install,
// ending on a restart) and the one-time bootstrap the user types in the session after it. init.md is the router;
// each phase is its own reference file, read whole by the run that is that phase.
// configure's steps 10 and 11 are a file of their own (references/apply-selection.md): its text is read with them in place.
const cmdBody = (name: string) => (name === 'configure' ? configureText() : fs.readFileSync(path.join(PLUGIN_DIR, 'commands', `${name}.md`), 'utf8'));
const refBody = (name: string) => fs.readFileSync(path.join(PLUGIN_DIR, 'references', `${name}.md`), 'utf8');
const installBody = () => refBody('init-install');
const bootstrapBody = () => refBody('init-bootstrap');
// What an init run can read: the router plus both phase files.
const initText = () => [cmdBody('init'), installBody(), bootstrapBody()].join('\n');
// Audit 2026-10-20 C15: update.md is a router too - the gate and the order of calls; steps 1-3 live in update-walk.md
// and steps 6-8 in update-close.md, each read in a call the run makes anyway. What an update run can read: all three.
const updateText = () => [cmdBody('update'), refBody('update-walk'), refBody('update-close')].join('\n');
const flat = (text: string) => text.replace(/\s+/g, ' ');
// Task 18b: the install phase (FRESH) and configure (DELTA) run ONE walk text, so the layer rules live there.
const walkBody = () => fs.readFileSync(path.join(PLUGIN_DIR, 'references', 'walk.md'), 'utf8');
// The one call status.md's step 4 holds: the area numbers are the chosen ones.
const STATUS_CALL = 'node "${CLAUDE_PLUGIN_ROOT}/scripts/status-tables.js" --root . --areas <the chosen area numbers, comma-separated, e.g. 1,2,3,4,5,6,7,8>';
const STATE_READ = /node "\$\{CLAUDE_PLUGIN_ROOT\}\/scripts\/install\/stamp\.js" state \./;
// The layer-table gate's code: its thin entry, the -command.mts the entry loads, and the paste check it judges by.
const layerTableGate = (): string => ['hooks/guard-layer-table.js', 'hooks/guard-layer-table-command.mts', '../scripts/layer-table/constants.mts', '../scripts/layer-table/paste.mts']
    .map((rel) => fs.readFileSync(path.join(PLUGIN_DIR, rel), 'utf8')).join('\n');

// The user's report of 2026-11-10: 'Stop suggesting gh during install or configure, user will select what to use on
// its own'. The installer still accepts --forge-cli for a hand-run install; the walk never asks it.
test('init asks no forge CLI question - the user picks their own tools', () => {
    const body = installBody();
    assert.doesNotMatch(body, /Reach <host> for the CI/);
    assert.doesNotMatch(body, /forge-session\.js" --profile/);
    assert.doesNotMatch(body, /--forge-cli/);
});

// Final review (2026-11-10, Important 2): the role is written at the install step, after the evidence scan, so a Root
// answer reaches the scan as a flag - else a first-time root's own children read as stray nested repos.
test('init\'s evidence scan takes a Root answer as --role root', () => {
    assert.match(flat(installBody()), /scan-evidence\.js" --root \. --catalog [^`]*`\. Add `--role root` when the role ask was answered Root/);
});

// 2026-11-10: the gate prints a decision table under the call that made it and says so in its note; a paste then
// shows the user the same table twice, so each paste mandate names that one case.
test('the paste mandates skip a table the gate printed', () => {
    const clause = /unless the gate's note under the table call says it printed the table for the user/;
    for (const [name, body] of [['walk.md', refBody('walk')], ['init install phase', installBody()], ['configure', cmdBody('configure')]] satisfies [string, string][])
        assert.match(flat(body), clause, name);
});

// 2026-11-10 (the user's report on 3.9.2): `${CLAUDE_PLUGIN_ROOT}` is expanded only in a command's own text, never in
// a reference file a body cats, and the Bash tool has no such variable - every path had to be rewritten by hand. A
// reference reads the snapshot (`$TMP/repo/...`); the only occurrences left are matched by their text, never a line.
test('the references never read ${CLAUDE_PLUGIN_ROOT} from the shell: each occurrence is one of the five kept', () => {
    const allowed: Record<string, RegExp[]> = {
        'init-bootstrap.md': [/\$\{CLAUDE_PLUGIN_ROOT\}\/setup-plugin\/references\/post-install\.md` \(the plugin root your command body shows/],
        'init-install.md': [/\$\{CLAUDE_PLUGIN_ROOT\}\/setup-plugin\/references\/post-install\.md` \(the plugin root your command body shows/],
        'source-protocol.md': [/^`\$\{CLAUDE_PLUGIN_ROOT\}\/setup-plugin\/references\/source-protocol\.md`; read it in ONE Bash `cat`/m, /Never read `\$\{CLAUDE_PLUGIN_ROOT\}` from the shell/],
        'source-protocol-notes.md': [/reading `\$\{CLAUDE_PLUGIN_ROOT\}` from the shell silently skipped/],
    };
    const dir = path.join(PLUGIN_DIR, 'references');
    const stray = [];
    let kept = 0;
    for (const name of fs.readdirSync(dir).filter((f) => f.endsWith('.md'))) {
        const text = fs.readFileSync(path.join(dir, name), 'utf8');
        for (let i = text.indexOf('${CLAUDE_PLUGIN_ROOT}'); i >= 0; i = text.indexOf('${CLAUDE_PLUGIN_ROOT}', i + 1)) {
            const around = text.slice(Math.max(0, i - 60), i + 120);
            const lineStart = text.lastIndexOf('\n', i) + 1;
            const line = text.slice(lineStart, text.indexOf('\n', i) < 0 ? text.length : text.indexOf('\n', i));
            if ((allowed[name] || []).some((re) => re.test(around) || re.test(line))) kept++;
            else stray.push(`${name}: ...${around.replace(/\s+/g, ' ')}...`);
        }
    }
    assert.deepStrictEqual(stray, [], 'a reference reads $TMP/repo/..., never the shell variable');
    assert.strictEqual(kept, 5, 'the five kept occurrences');
});

test('init\'s git hygiene ask says the data root\'s variables.json stays listed on purpose', () => {
    assert.match(flat(installBody()), /variables\.json stays listed in git status on purpose/);
});

test('init is one command with two phases: the router reads the state and loads ONE phase file - manual-only', () => {
    const init = cmdBody('init');
    assert.match(init, /^---\n[\s\S]*?^disable-model-invocation: true$[\s\S]*?^---$/m, 'init stays manual-only');
    assert.match(installBody(), /^## 10\. Install$/m, 'the walk lives in the install phase');
    assert.ok(!/^## \d+\. Install$/m.test(bootstrapBody()), 'the bootstrap never installs');
    assert.ok(!/^## \d+\. /m.test(init), 'the router holds no step of its own');
    // The phase is the install state, read the way the hooks read it - the stamp state.
    assert.match(init, STATE_READ);
    const f = flat(init);
    assert.match(f, /`not-installed` -> the INSTALL phase/);
    assert.match(f, /`installed` or `initialised` -> the BOOTSTRAP phase - unless the install phase ran in THIS session: then stop, name the restart/);
    assert.match(f, /INSTALL -> read `\$\{CLAUDE_PLUGIN_ROOT\}\/setup-plugin\/references\/init-install\.md` and `\$\{CLAUDE_PLUGIN_ROOT\}\/setup-plugin\/references\/stack-detection\.md` and `\$\{CLAUDE_PLUGIN_ROOT\}\/setup-plugin\/references\/agents-ask\.md` in ONE Bash `cat`/);
    assert.match(f, /BOOTSTRAP -> the same for `\$\{CLAUDE_PLUGIN_ROOT\}\/setup-plugin\/references\/init-bootstrap\.md`/);
    assert.match(f, /Read only the file of the phase this run is/);
    assert.ok(!/references\/init-(install|bootstrap)\.md/.test(installBody() + bootstrapBody()), 'neither phase reads the other');
    assert.ok(!/legacy-global/.test(initText()), 'no state for an account-dir install is left');
    assert.ok(!/alfred-code:setup/.test(initText()), 'nothing names the merged command');
});

// setup shows what the project needs, and why, BEFORE the walk: validate's two checks in their
// fresh-install mode (no --installed), plus the evidence scan's labels in the tables.
test('init install phase: the suggestions are validate\'s checks in fresh-install mode, pasted with their reasons', () => {
    const setup = installBody();
    const at = setup.indexOf('### 3a. Suggestions');
    assert.ok(at > setup.indexOf('## 3. Project analysis') && at < setup.indexOf('## The walk'), 'the suggestions close step 3, before the walk');
    const block = setup.slice(at, setup.indexOf('## The walk'));
    assert.match(block, /stack-select\.js" --missing --recs "\$TMP\/repo\/meta\/recommendations\.json" --stacks <confirmed,csv>/);
    assert.match(block, /stack-select\.js" --evidence-gaps --found "\$TMP\/found\.json" --catalog "\$TMP\/repo\/meta\/evidence\.json"/);
    const call = block.split('\n').find((l) => l.includes('stack-select.js" --missing'));
    assert.ok(call && !/--installed/.test(call), 'fresh-install mode: no inventory to diff against');
    assert.match(flat(block), /each already carries its reason/);
    assert.match(flat(block), /ONE `baseline: <n> item\(s\)` count line/, 'M1: the baseline is a count, not 59 rows');
    // M1: 3a names what the walk pre-selects - and, since R109, no plugin the stack stopped offering.
    assert.match(flat(block), /The walk pre-selects every row printed here \(`stack:<name>`, `evidence`, `required`\)\./);
    assert.doesNotMatch(flat(block) + flat(walkBody()), /superpowers/);
    assert.match(setup, /--found "\$TMP\/found\.json"/, 'the tables still carry the scan\'s evidence labels');
});

test('init install phase: no memory level, the bootstrap prerequisites deferred, and a close that ends on the restart and init again', () => {
    const setup = installBody();
    const install = setup.slice(setup.indexOf('## 10. Install'), setup.indexOf('## Post-check'));
    assert.match(install, /install\/alfred-code\.js" install --source "\$TMP\/repo" --scope <scope>/);
    const anyOsLine = install.split('\n').find((l) => l.includes('- **Any OS:**'));
    assert.ok(anyOsLine !== undefined, 'the install section carries its Any OS line');
    assert.ok(!/--memory-level/.test(anyOsLine), 'the level is init\'s question');
    assert.match(setup, /--check --defer-init/, 'the language servers are init\'s to install, never setup\'s blockers');
    const close = setup.slice(setup.indexOf('## Post-check'));
    assert.match(flat(close), /\*\*Restart, then `\/alfred-code:init` again\*\*/);
    assert.match(flat(close), /Nothing is pending on this run - these are yours to run when you choose\./);
    assert.ok(!/## \d+\. AGENTS\.md/.test(setup) && /## 6\. AGENTS\.md/.test(bootstrapBody()), 'the AGENTS.md fill is the bootstrap phase\'s');
});

// 2.10.1 (spec N5): the stack ships no MCP server, so no walk carries a server layer or a server ask, and no
// command passes a server flag; the FRESH / DELTA modes are unchanged.
test('the walk: no MCP layer, no server ask, no server flag', () => {
    const walk = walkBody();
    assert.ok(!walk.includes('\n## MCPs\n'), 'no MCPs section');
    for (const b of askLines(walk))
    {
        assert.ok(b[0] !== undefined, 'an ask block carries its question');
        assert.doesNotMatch(b[0], /browser|Playwright|mobile-control|windows-control|macos-control|memory level/i, b[0]);
    }
    for (const [cmd, body] of [['init install phase', installBody()], ['configure', cmdBody('configure')], ['validate', cmdBody('validate')]] satisfies [string, string][])
        assert.doesNotMatch(body, /--browser-enabled|--browsers |--memory-level|--table mcps/, `${cmd} passes no server flag`);
    assert.match(flat(installBody()), /references\/walk\.md` before step 4 and run it in \*\*FRESH\*\*/);
    assert.match(flat(cmdBody('configure')), /references\/walk\.md` AT step 3, never earlier - [^*]*and run it in \*\*DELTA\*\*/);
    assert.match(cmdBody('configure'), /--installed-only --print-plan --plan-out "\$TMP\/installed\.json"/, 'the DELTA walk reads the plan configure wrote');
});

test('init bootstrap phase: the order - read, plan, one machine ask, memory and navigation, captures inline, AGENTS.md; no sentry', async () => {
    const init = bootstrapBody();
    // 2.10.1: no server runtime to install and no memory import - the stack ships no MCP server.
    assert.doesNotMatch(init, /\buvx?\b|memory\.js|--level/, 'no uv, no memory step');
    // The hook count, stated once per table: the manifest ships twenty-two (guard-layout-edit after the rest; forge-session joined 2026-10-23, memory-session
    // retired 2026-10-24, guard-desktop-exec retired in complexity stage 1 B12, rules-session joined in workspace stage 4a, guard-data-class after it, guard-web-command after that, permission-park after it).
    assert.match(flat(walkBody()), /Recommended \(FRESH\) = all twenty-two:.*\*\*None\*\* names all twenty-two/);
    const order = ['## 1. Read the install', '## 2. The plan', '## 3. Machine installs - ONE ask', '## 4. Memory and navigation', '## 5. Captures', '## 6. AGENTS.md'].map((h) => init.indexOf(h));
    assert.ok(order.every((at, i) => at > 0 && (i === 0 || at > (order[i - 1] ?? -1))), `the six steps in order: ${order}`);
    // Spec P1 + P2: the step reads tools.js modes, asks the two templates, and applies a changed memory mode in one call.
    assert.match(init, /tools\.js" modes --project \. --lsp/);
    assert.match(init, /install\/alfred-code\.js" update --source "\$TMP\/repo" --installed-only --memory <mode>/);
    // Final review C1: the fall-back check previews custom's lines, since the mode is written only by the call after it,
    // and the ranking run asks the job's question even with one candidate.
    for (const body of [init, cmdBody('configure')])
    {
        assert.match(body, /tools\.js" modes --project \. --memory custom/);
        assert.match(flat(body), /even with one server candidate/);
    }
    assert.match(init, /install\/alfred-code\.js" update --source "\$TMP\/repo" --installed-only --print-plan --plan-out "\$TMP\/installed\.json"/);
    assert.match(init, /scripts\/init-plan\.js" --installed "\$TMP\/installed\.json" --root \./);
    // C-T4-01: no pre-selection exists, so the one ask is a single-select and 'Pick which' opens the multi-select.
    assert.match(flat(init), /Otherwise ONE AskUserQuestion - .*'Install all of them \(Recommended\)' - each line's exact command runs, in plan order - 'Pick which' - the next call is a multi-select/);
    // Task 24: claude-hud's status line + compact layout rides that same ask - no ask of its own.
    assert.match(flat(init), /`claude-hud status line \+ compact layout` is one of those lines: its command \(`hud-statusline\.js`\)/);
    assert.match(flat(init), /A `skip` line is not an option either/);
    // Fix round 1 (I-3, M-3): a stale line is a `refresh` option, backed up first; the keys the row adds are named.
    assert.match(flat(init), /one option per `missing` \/ `refresh` line/);
    assert.match(flat(init), /`# adds <n> claude-hud keys: <names>`/);
    assert.match(flat(init), /settings\.json\.bak\.<time>/);
    assert.match(flat(init), /follow it inline, start to finish - never a Skill call/);
    // The captures, in the brief's order, are the SCRIPT's table - the body cites the script. Since the capture-awareness
    // merge (2026-10-29) they are that skill's five parts, the seat parts first and the inventory last.
    // Loaded here, after isolateHookSuite: the thin entries it requires keep their compile cache under os.tmpdir().
    const { CAPTURES } = await import('../scripts/init-plan-command.mts');
    assert.deepStrictEqual(CAPTURES.map((c) => c.skill), Array(5).fill('capture-awareness'));
    assert.deepStrictEqual(CAPTURES.map((c) => c.topic), ['architecture', 'project-code-style', 'project', 'related-projects', 'agents']);
    assert.deepStrictEqual(CAPTURES.map((c) => c.seat), ['architecture-analyzer', 'code-style-analyzer', null, null, null]);
    assert.ok(!/sentry/i.test(init), 'no sentry step (R28)');
    const initFrontmatter = cmdBody('init').split('---')[1];
    assert.ok(initFrontmatter !== undefined, 'init has a frontmatter block');
    assert.ok(!/allowed-tools/.test(initFrontmatter), 'no command carries allowed-tools');
});

// The router's three states, each read from a file rather than inferred.
test('the router: nothing installed -> init (install phase), installed but never initialised -> init (bootstrap), initialised -> no bootstrap', async () => {
    const router = flat(fs.readFileSync(path.join(PLUGIN_DIR, 'skills', 'alfred-code', 'SKILL.md'), 'utf8'));
    assert.match(router, /\*\*Installed\*\* = an install record in this repo or its git top level: `alfred-code\.stamp` or a copied `hooks\/docs\.js`/);
    assert.ok(!/legacy-global|Legacy global/.test(router), 'no state for an account-dir install is left');
    assert.ok(!/project mode only/.test(router), 'validate runs at every scope');
    // I1: the state is ONE script read - the stamp's `initialised:` line only init writes - never the
    // memory switch alone, which an update or the user's own settings could flip.
    assert.match(router, /node "\$\{CLAUDE_PLUGIN_ROOT\}\/scripts\/install\/stamp\.js" state \./);
    assert.match(router, /\*\*Initialised\*\* = the stamp's `initialised:` line holds a date/);
    assert.match(router, /`initialised: pending`/);
    assert.match(router, /a stamp from\s+before that line reads as never initialised/);
    assert.doesNotMatch(router, /autoMemoryEnabled/, 'the memory switch is no sign of a bootstrap since 2.10.1');
    assert.match(router, /Not installed -> `\/alfred-code:init` \(its install phase/);
    assert.match(router, /Installed, never initialised -> `\/alfred-code:init`/);
    assert.match(router, /Initialised -> no bootstrap/);
    // The same record list the hook gate and init read - one definition of 'set up'.
    // Loaded here, after isolateHookSuite: hook-prelude applies a project's variables to process.env when it loads.
    const { INSTALL_RECORDS } = await import('../stack/hooks/hook-prelude.mts');
    assert.deepStrictEqual(INSTALL_RECORDS.map((r) => r.join('/')), ['alfred-code.stamp', 'hooks/docs.js']);
});

// `claude plugin eval` has no offline mode, so the checks it would run before billing are run here:
// every case parses, every grader compiles, and the two routing cases grade the command the body names.
test('the plugin evals pass their offline checks, and the routing graders match the bodies they grade', () => {
    const dir = path.join(PLUGIN_DIR, 'evals');
    const cases = fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory() && e.name !== 'results').map((e) => e.name);
    const readme = fs.readFileSync(path.join(dir, 'README.md'), 'utf8');
    const front = (text: string): string | undefined => (/^---\n([\s\S]*?)\n---\n/.exec(text) || [])[1];
    for (const name of cases)
    {
        assert.ok(readme.includes(`\`${name}\``), `the README table names ${name}`);
        const prompt = fs.readFileSync(path.join(dir, name, 'prompt.md'), 'utf8');
        assert.match(front(prompt) || '', /^max_turns: \d+$/m, `${name}/prompt.md has max_turns`);
        assert.ok(prompt.split(/\n---\n/).slice(1).join('').trim(), `${name}/prompt.md has a user turn`);
        const graders = fs.readdirSync(path.join(dir, name, 'graders')).filter((f) => f.endsWith('.md'));
        assert.ok(graders.length, `${name} has graders`);
        for (const g of graders)
        {
            const fm = front(fs.readFileSync(path.join(dir, name, 'graders', g), 'utf8'));
            assert.ok(fm, `${name}/${g} has frontmatter`);
            const type = (/^type: (\S+)$/m.exec(fm) || [])[1] ?? '';
            assert.ok(['regex', 'llm', 'tool_used'].includes(type), `${name}/${g}: type ${type}`);
            if (type === 'tool_used') assert.match(fm, /^tool: \S+$/m, `${name}/${g}: tool_used names its tool`);
            if (type !== 'regex') continue;
            assert.match(fm, /^target: (last_message|files)$/m, `${name}/${g}: a target the CLI accepts`);
            const pattern = JSON.parse((/^pattern: (".*")$/m.exec(fm) || [])[1] ?? '');
            assert.doesNotThrow(() => new RegExp(pattern), `${name}/${g}: the pattern compiles`);
        }
    }
    const pattern = (c: string, g: string) => JSON.parse(/^pattern: (".*")$/m.exec(fs.readFileSync(path.join(dir, c, 'graders', g), 'utf8'))?.[1] ?? '');
    assert.strictEqual(pattern('status-no-install', 'routes-to-init.md'), '/alfred-code:init');
    assert.match(flat(cmdBody('status')), /`not-installed` -> say so and route to `\/alfred-code:init`/);
    assert.strictEqual(pattern('router-hands-back-one-command', 'names-the-command.md'), '/alfred-code:init');
    assert.match(flat(fs.readFileSync(path.join(PLUGIN_DIR, 'skills', 'alfred-code', 'SKILL.md'), 'utf8')), /Not installed -> `\/alfred-code:init`/);
});

test('no tracked plugin file leaks an email address', () => {
    for (const rel of ['.claude-plugin/plugin.json', 'setup-plugin/.claude-plugin/plugin.json'])
    {
        const text = fs.readFileSync(path.join(ROOT, rel), 'utf8');
        assert.ok(!/@[a-z0-9.-]+\.[a-z]{2,}/i.test(text.replace(/@envoydev|@main/g, '')), `${rel} must not contain an email`);
    }
});

const { computeClosure } = stackSelect;

const RECS = path.join(ROOT, 'meta', 'recommendations.json');

test('every recommendation name resolves in the dependency graph', () => {
    const recs = JSON.parse(fs.readFileSync(RECS, 'utf8'));
    const agentKeys = new Set(Object.keys(graph.agents));
    const ruleKeys = new Set(Object.keys(graph.rules));
    const skillKeys = new Set(Object.keys(graph.skills));
    const seeds = [recs.always, recs.general, ...Object.values(recs.stacks)];
    for (const seed of seeds)
    {
        for (const a of seed.agents || []) assert.ok(agentKeys.has(a), `recommendation agent '${a}' not in graph`);
        for (const r of seed.rules || []) assert.ok(ruleKeys.has(r), `recommendation rule '${r}' not in graph`);
        for (const s of seed.skills || []) assert.ok(skillKeys.has(s), `recommendation skill '${s}' not in graph`);
        const pluginCatalog = new Set(graph.catalog.plugins);
        for (const p of seed.plugins || []) assert.ok(pluginCatalog.has(p), `recommendation plugin '${p}' not in catalog`);
        const mcpCatalog = new Set<string>(graph.catalog.mcps);
        for (const m of seed.mcps || []) assert.ok(mcpCatalog.has(m), `recommendation mcp '${m}' not in catalog`);
        const hookCatalog = new Set(graph.catalog.hooks);
        for (const h of seed.hooks || []) assert.ok(hookCatalog.has(h), `recommendation hook '${h}' not in catalog`);
    }
    // a walk-row note never outlives its opt-in item
    for (const [layer, notes] of Object.entries<Record<string, unknown>>((recs.general || {}).notes || {}))
        for (const name of Object.keys(notes))
            assert.ok(((recs.general || {})[layer] || []).includes(name), `general.notes.${layer}.${name} names no general ${layer} item`);
});

test('the aspnet seed installs the csharp LSP plugin', () => {
    const recs = JSON.parse(fs.readFileSync(RECS, 'utf8'));
    const closed = computeClosure(graph, { agents: recs.stacks.aspnet.agents, rules: recs.stacks.aspnet.rules, plugins: recs.stacks.aspnet.plugins });
    assert.ok(closed.plugins.includes('csharp-lsp'), 'aspnet installs csharp-lsp');
});

test('the aspnet seed closes to its .NET vertical', () => {
    const recs = JSON.parse(fs.readFileSync(RECS, 'utf8'));
    const seed = recs.stacks['aspnet'];
    assert.ok(seed, 'an aspnet stack recommendation exists');
    const closed = computeClosure(graph, { agents: [...(recs.always.agents || []), ...(seed.agents || [])], rules: [...(recs.always.rules || []), ...(seed.rules || [])] });
    assert.ok(closed.skills.includes('csharp'), 'aspnet closure pulls csharp');
    assert.ok(closed.skills.includes('dotnet-web-backend'), 'aspnet closure pulls the web hub');
});

test('the always block seeds the cross-cutting agents and baseline rules', () => {
    const recs = JSON.parse(fs.readFileSync(RECS, 'utf8'));
    for (const r of ['alfred-interaction', 'alfred-security', 'alfred-preferences'])
    {
        assert.ok((recs.always.rules || []).includes(r), `always seeds ${r}`);
    }
    // the entry-point orchestrator installs everywhere - previously only the four
    // repair-rule stacks pulled it, so a mobile/data/devops-only install shipped without
    // the skill that drives its own trio.
    assert.ok((recs.always.skills || []).includes('task-solve-cross'), 'always seeds the orchestrator');
});

// A capture skill fans out its own read-only seat, and the graph cannot express that edge
// (skills carry only mcp/plugin edges by design) - so the pairing lives in the seeds and nothing
// but this test keeps it honest. A seeded capture skill without its seat installs a flow that
// has no one to dispatch (how code-style-analyzer went unseeded).
test('every always-seeded capture skill seeds the seat it fans out', () => {
    const recs = JSON.parse(fs.readFileSync(RECS, 'utf8'));
    // capture-quality and capture-awareness fan out one seat per seat part (2026-10-29); the related part's seat is an
    // opt-in that is never seeded, so it pairs with nothing here
    const PAIRS = {
        'capture-awareness': ['architecture-analyzer', 'code-style-analyzer'],
        'capture-quality': ['architecture-analyzer', 'code-quality-analyzer', 'test-coverage-analyzer'],
    };
    for (const [skill, seats] of Object.entries(PAIRS))
    {
        for (const bucket of ['always', 'general'])
        {
            if (!((recs[bucket] || {}).skills || []).includes(skill)) continue;
            for (const seat of seats) assert.ok(((recs[bucket] || {}).agents || []).includes(seat), `${bucket} seeds ${skill} without ${seat}`);
        }
    }
});

// Sibling repos are a property of the PROJECT, not of a stack or of the baseline - a standalone
// repo has none, and no manifest signal can prove otherwise. So the sibling seat is opt-in: it sits
// in `general` (addable in any walk, never flagged redundant, never reported missing) instead of
// `always`, which would install it for everyone and have validate re-add it. The awareness capture
// itself is always (the user's ruling of 2026-10-16 merged the sibling capture into it), and maps the
// siblings in-session where the seat is absent.
test('the sibling seat is optional, never an always-baseline seed - the always awareness capture works without it', () => {
    const recs = JSON.parse(fs.readFileSync(RECS, 'utf8'));
    assert.ok((recs.always.skills || []).includes('capture-awareness'), 'always seeds the awareness capture');
    assert.ok(!(recs.always.agents || []).includes('related-project-analyzer'), 'always must not seed the seat');
    assert.ok((recs.general.agents || []).includes('related-project-analyzer'), 'general carries the seat');
    for (const sel of Object.values<{ agents?: string[] }>(recs.stacks))
        assert.ok(!(sel.agents || []).includes('related-project-analyzer'), 'no stack seeds the seat');
    const related = flat(fs.readFileSync(path.join(import.meta.dirname, '..', 'stack', 'skills', 'capture-awareness', 'references', 'related-projects.md'), 'utf8'));
    assert.match(related, /\*\*INLINE\*\* \(chosen - or forced, no question asked: no dispatch, or that seat is absent - it is an opt-in pick, so a project can carry this capture without it\)/);
});

// An always-baseline artifact installs into EVERY project, so it must be stack-neutral. A browser
// driver in a WinForms install is the same defect as an Angular skill there: the need has to be
// proven (a stack whose surface always has a browser, or the project's own manifests) - it is
// never assumed. playwright sat in `always.mcps` and shipped to every console/WPF/data install.
// MEASURED (a real 0.2.47 setup run on a WPF/WinForms project): every layer table was rendered
// into `$TMP/table.txt` by a redirect and then never shown - the redirect empties the tool result,
// so pasting it needed a read-back step the prescribed command never contained, and all six layer
// questions were asked with no catalog on screen. The table must come back in the tool result.
test('the layer table is never redirected to a file - the tool result is what gets pasted', () => {
    // The table command lives in the ONE walk text both walks read (Task 18b).
    const body = walkBody();
    const tableCmds = body.split('\n').filter(l => l.includes('--table <layer>'));
    assert.ok(tableCmds.length >= 2, 'the walk prescribes the table command for FRESH and DELTA');
    for (const line of tableCmds)
    {
        assert.ok(!/--table <layer>[^`]*>\s*"?\$TMP/.test(line), `the walk must not redirect the table into a file: ${line.trim().slice(0, 120)}`);
    }
    assert.match(body, /total: N <layer>/, 'the walk carries the footer self-check');
    for (const [name, cmd] of [['init install phase', installBody()], ['configure', cmdBody('configure')]] satisfies [string, string][])
    {
        assert.match(cmd, /(?:\$\{CLAUDE_PLUGIN_ROOT\}|\$TMP\/repo)\/setup-plugin\/references\/walk\.md/, `${name} runs the shared walk`);
        assert.ok(!cmd.split('\n').some((l) => l.includes('--table <layer>')), `${name} restates no table command of its own`);
    }
});

// A plugin's own defaults are not this stack's recommendation, and the stack must not force one:
// the ASK belongs to the plugins layer's own turn (that is where the user is deciding about
// plugins), the APPLY to the install step - the plugin has to be on disk first. Same shape as the
// environment choices, asked up front and merged once the installer has run. Both halves are found
// by NAME and tied together by the apply subsection's own number: the ladders renumber whenever a
// step is inserted, and what this pins is where the two halves sit, not what they are numbered.
test('both walks ask the plugin-settings question in the plugins layer and apply it after install', () => {
    // The ASK is the shared walk's Plugins layer; everything before its 'After the installer'
    // paragraph is the layer turn, which must not write.
    const walk = walkBody();
    const walkLayer = walk.slice(walk.indexOf('## Plugins'));
    const ask = walkLayer.slice(0, walkLayer.indexOf('After the installer'));
    assert.ok(ask.length > 0 && ask.length < walkLayer.length, 'the walk names the after-install apply');
    assert.match(ask, /Plugin settings - part of this layer's turn/, 'the walk asks inside the plugins layer');
    assert.match(ask, /plugin-settings\.js/, 'the walk reports with the tool, never a hand edit');
    assert.match(ask, /meta\/plugin-settings\.json/, 'the walk reads the snapshot catalog');
    assert.match(ask, /Apply recommended/, 'the walk offers apply');
    assert.match(ask, /Apply and replace differing/, 'the walk offers replace');
    assert.match(ask, /'Skip' - nothing changes/, 'the walk offers skip');
    assert.ok(!/--apply/.test(ask), 'the walk does not write before the plugin is installed');
    for (const [name, body] of [['init install phase', installBody()], ['configure', cmdBody('configure')]] satisfies [string, string][])
    {
        const pluginsAt = body.search(/^## \d+\. Plugins$/m);
        assert.ok(pluginsAt >= 0, `${name} has a numbered plugins layer`);
        const rest = body.slice(pluginsAt + 1);
        const nextHeading = rest.search(/^## /m);
        const layer = nextHeading >= 0 ? rest.slice(0, nextHeading) : rest;
        assert.match(layer, /walk\.md's Plugins layer, the plugin-settings ask included/, `${name} points its plugins step at the walk`);
        assert.ok(!/--apply/.test(layer), `${name} does not write before the plugin is installed`);

        const applyHeading = body.match(/^### (\d+)a\. Plugin settings.*$/m);
        assert.ok(applyHeading, `${name} carries the plugin-settings apply subsection`);
        assert.ok(body.indexOf(applyHeading[0]) > pluginsAt, `${name} applies after the plugins layer`);
        // the subsection rides the step that runs the installer - that is why the plugin is on disk
        assert.match(body, new RegExp(`^## ${applyHeading[1]}\\. (Install|Update)`, 'm'),
            `${name} hangs ${applyHeading[1]}a off its installer step`);
        const apply = body.slice(body.indexOf(applyHeading[0]));
        assert.match(apply, /--apply/, `${name} applies the answer at the install step`);
        assert.match(apply, /--replace/, `${name} carries the overwrite answer through`);
    }
});

test('no MCP server is seeded, proven or addable - the stack ships none, and every one it shipped is retired', () => {
    const recs = JSON.parse(fs.readFileSync(RECS, 'utf8'));
    const evidence = JSON.parse(fs.readFileSync(path.join(ROOT, 'meta', 'evidence.json'), 'utf8'));
    const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'meta', 'stack-manifest.json'), 'utf8'));
    // 2.10.1 (N1): no rule, skill, seat or hook needs a server, so none is locked in, seeded or offered.
    assert.deepStrictEqual(manifest.mcps, [], 'the catalog lists no server');
    assert.ok(!Object.hasOwn(recs.always, 'mcps'), 'no server locks in');
    const seededBy = Object.entries<object>(recs.stacks).filter(([, sel]) => Object.hasOwn(sel, 'mcps')).map(([st]) => st);
    assert.deepStrictEqual(seededBy, [], 'no stack seeds a server');
    assert.ok(!Object.hasOwn(recs.general || {}, 'mcps'), 'no server is addable');
    assert.deepStrictEqual(evidence.mcps, {}, 'no evidence proves a server');

    // every name the stack ever shipped stays retired, so update prunes an install that still holds one
    const cut = new Set(manifest.retired.mcps);
    for (const server of ['angular-cli', 'appium-mcp', 'chrome-devtools', 'context7-local', 'sentry', 'alfred-navigation', 'alfred-documentation',
        'alfred-memory', 'browser', 'windows-control', 'macos-control', 'mobile-control', 'chrome-control', 'msedge-control', 'firefox-control', 'webkit-control'])
        assert.ok(cut.has(server), `${server} is not in retired.mcps`); // mcp-fixture
});

test('every shipped plugin is suggested somewhere - validate cannot flag what nothing suggests', () => {
    const recs: { always: Record<string, string[]>; general?: Record<string, string[]>; stacks: Record<string, Record<string, string[]>> } = JSON.parse(fs.readFileSync(RECS, 'utf8'));
    // active:false rows are plugins every install carries beside the core - none since 2.2.0, when claude-hud
    // became an optional pick (recommendations.json always.plugins) - never a pick, so never part of the
    // selectable catalog a suggestion has to reach.
    const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'meta', 'stack-manifest.json'), 'utf8'));
    const shipped = manifest.plugins.filter((r: { active?: boolean; id: string }) => r.active !== false).map((r: { id: string }) => r.id.split('@')[0]).sort();
    assert.deepStrictEqual(shipped, ['claude-hud', 'csharp-lsp', 'typescript-lsp'], 'the manifest lists the shipped plugins - 2.0.0 retired the other two picks');

    // findStackMissing sources are the always baseline plus each DETECTED stack, both run through
    // the closure - so a plugin no seed reaches is invisible to validate's ADD side on every
    // install. Measured: three of the seven sat outside every seed, one of them the commit-time
    // security gate, and a validate run reported nothing missing while it was not installed.
    const reachable = new Set(computeClosure(graph, recs.always).plugins || []);
    for (const sel of Object.values(recs.stacks)) for (const p of computeClosure(graph, sel).plugins || []) reachable.add(p);

    // The `general` list is the DELIBERATE third route, the same treatment the memory MCP got at
    // zero measured use: offered in the plugins table, never pre-selected, and never flagged
    // missing OR redundant by validate (stack-select.js skips a general name in both directions).
    // So a general plugin is not invisible by accident - it is a decision, and it has to be in
    // this list to be one.
    const general = new Set<string>((recs.general || {}).plugins || []);
    for (const name of general) assert.ok(shipped.includes(name), `${name} is on the general list but the installer does not ship it`);
    // R27: the optional plugins are suggested on EVIDENCE - each one carries a meta/evidence.json row,
    // which validate's --evidence-gaps pass reads as MISSING when the scan matched and it is absent.
    // An evidence row pre-selects and flags, so a plugin carrying one leaves the general list, whose
    // contract is the opposite.
    const evidence = JSON.parse(fs.readFileSync(path.join(ROOT, 'meta', 'evidence.json'), 'utf8')).plugins || {};
    for (const name of Object.keys(evidence)) assert.ok(!general.has(name), `${name} has an evidence row and sits on the never-pre-selected general list`);
    for (const name of ['csharp-lsp', 'typescript-lsp'])
        assert.ok(shipped.includes(name) && evidence[name], `${name} is an optional pick with no evidence row`);
    for (const name of shipped) assert.ok(reachable.has(name) || general.has(name) || evidence[name], `${name} is reachable from a seed closure, suggested on evidence, or deliberately on the general opt-in list`);
});

test('every C# vertical closure carries the dotnet router its csharp baseline routes through', () => {
    const recs = JSON.parse(fs.readFileSync(RECS, 'utf8'));
    for (const st of ['aspnet', 'wpf', 'console'])
    {
        const closed = computeClosure(graph, recs.stacks[st]);
        assert.ok(closed.skills.includes('dotnet'), `${st} closure pulls the dotnet router`);
        assert.ok(closed.skills.includes('csharp'), `${st} closure pulls csharp`);
    }
});

test('the typescript pseudo-stack seeds the TS rule and LSP plugin for plain TS/Node repos', () => {
    const recs = JSON.parse(fs.readFileSync(RECS, 'utf8'));
    const ts = recs.stacks.typescript;
    assert.ok(ts, 'a typescript stack recommendation exists');
    assert.ok((ts.rules || []).includes('typescript-conventions'), 'seeds the conventions rule');
    assert.ok((ts.plugins || []).includes('typescript-lsp'), 'seeds the LSP plugin');
    assert.ok(computeClosure(graph, ts).skills.includes('typescript'), 'the closure pulls the typescript skill via the rule');
});

test('a single-stack (aspnet) recommendation does not pull cross-stack skills', () => {
    const recs = JSON.parse(fs.readFileSync(RECS, 'utf8'));
    const closed = computeClosure(graph, { agents: [...(recs.always.agents||[]), ...recs.stacks.aspnet.agents], rules: [...(recs.always.rules||[]), ...recs.stacks.aspnet.rules], plugins: recs.stacks.aspnet.plugins });
    // dotnet-wpf is left out of this list on purpose: it still reaches an aspnet
    // closure via the shared dotnet-build-error-resolver / dotnet-test-failure-resolver
    // (both part of aspnet's own seed, mentioning dotnet-wpf for mixed-solution build
    // errors) - a separate, pre-existing edge this always-roster trim does not touch.
    for (const cross of ['angular-security', 'ionic', 'ionic-security'])
    {
        assert.ok(!closed.skills.includes(cross), `aspnet setup must not pull ${cross}`);
    }
    assert.ok(closed.skills.includes('csharp') && closed.skills.includes('dotnet-web-backend'), 'still pulls its own vertical');
});

for (const name of ['init', 'update', 'configure', 'validate', 'status', 'uninstall'])
{
    test(`the ${name} command exists with valid manual-only frontmatter`, () => {
        const cmd = path.join(PLUGIN_DIR, 'commands', `${name}.md`);
        assert.ok(fs.existsSync(cmd), 'command file exists');
        const fm = fs.readFileSync(cmd, 'utf8').match(/^---\r?\n([\s\S]*?)\r?\n---/);
        assert.ok(fm, 'has frontmatter');
        assert.match(fm[1] ?? '', /description:\s*\S/, 'has a description (shown in the / picker)');
        assert.match(fm[1] ?? '', /disable-model-invocation:\s*true/, 'manual-only');
    });
}

// Phase 7, T5: the installer is ONE node command on every OS. From 2.0.0 ALFRED_CODE_SEED=shell is
// refused (D1, below): a body still typing the twin as its default installs from a script nobody
// edits any more; one that drops the switch's line strands the user who set it without a word.
// The rule is pinned as `seed-route-selection` in meta/shared-rules.json.
test('every command that runs the installer runs the SEED, and names the shell switch', () => {
    for (const name of ['init', 'update', 'configure', 'validate', 'uninstall'])
    {
        const body = name === 'init' ? initText() : name === 'update' ? updateText() : cmdBody(name);
        assert.match(body, /node "\$TMP\/repo\/scripts\/install\/alfred-code\.js" (install|update|uninstall)/,
            `${name} does not run the Node seed`);
        assert.match(body, /ALFRED_CODE_SEED=shell/, `${name} does not name the shell switch`);
        assert.ok(!/- Unix: `bash "\$TMP\/repo\/scripts\/os\/alfred-code\.sh"/.test(body),
            `${name} still offers the twin as a first-class route`);
    }
    // status runs no installer at all, so it names neither.
    const status = fs.readFileSync(path.join(PLUGIN_DIR, 'commands', 'status.md'), 'utf8');
    assert.ok(!/alfred-code\.(sh|ps1)|install\/alfred-code\.js/.test(status), 'status must stay read-only');
});

// The tool order: status shows the start line the next session gets, validate prints the inventory's rows - both from the
// capture skill's script, at a path this tree ships.
test('PF1: status shows a plans row from the engine\'s list and check --all', () =>
{
    // Step 2 is one call (D3 lift): the row rules are status-tables/general-rows.mts's, pinned by status-tables-general.test.mts; the calls are the effects file's.
    const status = fs.readFileSync(path.join(PLUGIN_DIR, 'commands', 'status.md'), 'utf8');
    assert.ok(status.includes('node "${CLAUDE_PLUGIN_ROOT}/scripts/status-tables.js" --root . --areas general'), 'status runs the general area');
    const scripts = path.join(import.meta.dirname, '..', 'scripts');
    const effects = fs.readFileSync(path.join(scripts, 'status-tables', 'general.mts'), 'utf8');
    assert.match(effects, /'\.claude', 'hooks', 'plan-status\.js'/);
    assert.match(effects, /\[engine, 'list'\]/);
    assert.match(effects, /\[engine, 'check', '--all'\]/);
    assert.match(fs.readFileSync(path.join(scripts, 'status-tables', 'constants.mts'), 'utf8'), /engine not installed - \/alfred-code:update copies it/);
    assert.doesNotMatch(status, /CLAUDE_PLUGIN_ROOT[^`]*plan-status/, 'the project\'s copy, as the skills call it');
});

test('status and validate run tools.js from a path this tree has', () => {
    const status = fs.readFileSync(path.join(PLUGIN_DIR, 'commands', 'status.md'), 'utf8');
    const validate = fs.readFileSync(path.join(PLUGIN_DIR, 'commands', 'validate.md'), 'utf8');
    // Step 4 is one call; status-tables (area 8) runs the tools.js order and modes calls.
    assert.ok(status.includes(STATUS_CALL), 'status runs status-tables');
    assert.ok(fs.readFileSync(path.join(import.meta.dirname, '..', 'scripts', 'status-tables', 'report.mts'), 'utf8').includes("'stack/skills/capture-preferences/scripts/tools.js'"), 'status-tables runs tools.js order and modes');
    assert.ok(validate.includes('node "$TMP/repo/stack/skills/capture-preferences/scripts/tools.js" validate --project .'), 'validate runs tools.js validate');
    assert.ok(fs.existsSync(path.join(import.meta.dirname, '..', 'stack', 'skills', 'capture-preferences', 'scripts', 'tools.js')));
});

// D1: from 2.0.0 the shell seed is refused. The frozen twin cannot resolve a 2.0.0 registration, so
// a body that still RUNS it on `seed=shell` installs a broken release. Every body names the refusal
// line the seed itself prints, and runs no twin.
const D1 = 'the shell installers were removed in 2.0.0 - unset ALFRED_CODE_SEED to use the Node installer';
test('D1: on seed=shell every command body prints the refusal and runs no twin', () => {
    for (const file of ['references/init-install.md', 'references/init-bootstrap.md', 'references/update-walk.md', 'commands/configure.md', 'commands/validate.md', 'commands/uninstall.md', 'references/source-protocol.md'])
    {
        const body = file === 'commands/configure.md' ? configureText() : fs.readFileSync(path.join(PLUGIN_DIR, file), 'utf8');
        assert.ok(body.includes(D1), `${file} does not print the D1 refusal`);
        assert.ok(!/(bash|pwsh -File) "\$TMP\/repo\/scripts\/os\//.test(body), `${file} still runs the frozen twin`);
    }
});

// A registered marketplace key is the user's own, so a body that READS the user's install never
// spells a stack entry `@envoydev`: it names the key the core is listed under - the resolve line's
// `key=`. The resolve line's own row filter (`@envoydev$`, the anchored match it derives `key=` from)
// is the one place the key is spelled.
// audit 2026-10-11 (sessions 5e550136, 5e550134, 5e550135): every downloading command reads the whole protocol first,
// through Bash; a 30,382-byte copy spilled past the Bash tool's output cap to a tool-results file and was read a second
// time (~8.0k result, +13.6k context carried on every later message), and 28,910 bytes fit by ~1.1k with nothing holding
// it there. The PowerShell route moved beside it, read only when bash cannot run; the cap keeps a third of headroom.
const PROTOCOL_CAP = 14000;
test('source-protocol.md keeps its narration rule for a failure: its consequence, never a stack trace', () => {
    const protocol = fs.readFileSync(path.join(PLUGIN_DIR, 'references', 'source-protocol.md'), 'utf8');
    assert.match(flat(protocol), /a failure: its consequence, never a stack trace/);
});
test(`source-protocol.md, read whole by every command, stays under ${PROTOCOL_CAP} chars; the PowerShell route lives beside it`, () => {
    const protocol = fs.readFileSync(path.join(PLUGIN_DIR, 'references', 'source-protocol.md'), 'utf8');
    assert.ok(protocol.length <= PROTOCOL_CAP, `source-protocol.md is ${protocol.length} chars, over the ${PROTOCOL_CAP} cap - move a branch out, as the PowerShell route was`);
    assert.doesNotMatch(protocol, /```powershell/, 'a PowerShell block belongs in source-protocol-powershell.md');
    assert.match(protocol, /`source-protocol-powershell\.md`/, 'the protocol names where the PowerShell route lives');
    const ps = fs.readFileSync(path.join(PLUGIN_DIR, 'references', 'source-protocol-powershell.md'), 'utf8');
    assert.match(ps, /```powershell\n\$TMP = Join-Path/, 'the PowerShell resolve');
    for (const name of ['init', 'update', 'configure', 'validate', 'uninstall'])
        assert.match(flat(cmdBody(name)), /source-protocol\.md`?[^.]*(?:ONE Bash `cat`|one Bash `cat`)/, `${name} reads the protocol in one Bash cat`);
});

test('the command bodies read stack entries under the key the core is listed under, never a literal @envoydev', () => {
    const files = ['references/source-protocol.md', 'references/source-protocol-powershell.md', ...commandFiles(path.join(PLUGIN_DIR, 'commands')).map((f) => `commands/${f}`)];
    assert.ok(files.includes('commands/mode/scoring.md'), 'a command one folder down is read too');
    for (const file of files)
    {
        const body = fs.readFileSync(path.join(PLUGIN_DIR, file), 'utf8');
        assert.ok(!/@envoydev\b(?!\$)/.test(body), `${file} spells a stack entry @envoydev: ${(/.{0,60}@envoydev\b(?!\$).{0,20}/.exec(body) || [''])[0]}`);
    }
    const protocol = fs.readFileSync(path.join(PLUGIN_DIR, 'references', 'source-protocol.md'), 'utf8');
    assert.match(protocol, /key=\$\{MKT:-\?\}/, 'the bash resolve line names the key (its variable is MKT - a KEY-shaped name is what the secret guard blocks)');
});

// Task 3 (2.1.0): a legacy copy-route install that never wrote a stamp read `not-installed`, so setup took
// the fresh ladder and update sent it back to setup - the same ping-pong. The state is its own now: update
// takes it on its normal path, init asks once (update recommended), every other gate routes it to update.
test('an unstamped legacy install routes to update from every gate; init asks once, update recommended', () =>
{
    const router = flat(fs.readFileSync(path.join(PLUGIN_DIR, 'skills', 'alfred-code', 'SKILL.md'), 'utf8'));
    assert.match(router, /prints `not-installed`, `legacy-unstamped`,/);
    assert.match(router, /Legacy unstamped -> `\/alfred-code:update`, whatever the ask/);
    const init = flat(cmdBody('init'));
    assert.match(init, /`legacy-unstamped` \([^)]*\) -> ONE AskUserQuestion/);
    const ask = askLines(cmdBody('init')).find((b) => /never wrote a stamp/.test(b[0] ?? ''));
    assert.ok(ask, 'the legacy ask is a template');
    assert.deepStrictEqual(ask.filter((l) => /^- '/.test(l)).map((l) => /^- '([^']*)'/.exec(l)?.[1]), ['Update this install (Recommended)', 'Fresh install anyway']);
    assert.match(init, /'Update this install' -> name `\/alfred-code:update` for the USER to type and end the turn/);
    assert.match(init, /'Fresh install anyway' -> the INSTALL phase/);
    assert.match(flat(updateText()), /`legacy-unstamped` [^;]*-> go on: this command is its route/);
    for (const name of ['configure', 'validate', 'status', 'uninstall'])
        assert.match(flat(cmdBody(name)), /`legacy-unstamped`[^`]*`\/alfred-code:update`/, `${name} routes it to update`);
});

// R95 (Task 18b fix round 1): the review measured a loop in a git worktree of an installed checkout -
// the state read named the main checkout's install, every reader after it read the worktree's empty
// `.claude`, so update named setup and setup named update (setup is init's install phase since 2026-10-17). Every gate now reads the worktree state and
// stops on ONE line naming the checkout to run its own command from; none goes on to a reader.
test('every command gate and the router stop in a worktree of an installed checkout, naming the main checkout (R95)', () =>
{
    const router = flat(fs.readFileSync(path.join(PLUGIN_DIR, 'skills', 'alfred-code', 'SKILL.md'), 'utf8'));
    assert.match(router, /`worktree-of-installed <main>`/);
    assert.match(router, /Worktree of an installed checkout -> no command here: 'This is a git worktree of <main>, which holds the install - run \/alfred-code:<the command the ask needs> from there'/);
    for (const name of ['init', 'update', 'configure', 'validate', 'status', 'uninstall'])
    {
        const body = flat(name === 'update' ? updateText() : cmdBody(name));
        assert.match(body, /node "(\$\{CLAUDE_PLUGIN_ROOT\}|\$TMP\/repo)\/scripts\/install\/stamp\.js" state \./, `${name} reads the state`);
        const line = new RegExp(`\`worktree-of-installed <main>\` -> print exactly 'This is a git worktree of <main>, which holds the install - run /alfred-code:${name} from there' and stop`);
        assert.match(body, line, `${name} stops in a worktree with its own command named`);
    }
    // M5: validate's scope comes from the same script, which reads either stamp name - never a grep.
    const validate = cmdBody('validate');
    assert.match(flat(validate), /Every installer call below carries its scope inline: its own call `node "\$TMP\/repo\/scripts\/install\/stamp\.js" scope \.`\s+runs first, and the word it prints is written as the `--scope` value/);
    assert.ok(!/grep -m1 '\^scope:'/.test(validate), 'no grep of one stamp name');
    // The installer refuses the same tree, so a gate skipped by hand cannot restart the loop either.
    assert.match(fs.readFileSync(path.join(ROOT, 'scripts', 'install', 'alfred-code-command.mts'), 'utf8'), /this is a git worktree of \$\{worktreeOf\}, which holds the install - run the installer from there/);
});

// Task 18b fix round 2. N5: 'Installed' no longer counts a worktree's main checkout - that tree prints
// its own state, defined in the next bullet. R99: at every scope the stack keys settings.local.json
// holds apply over settings.json, so status reads them that way, and configure reports a key the move
// kept by its length (N3), never its value.
// 2026-12-08: '/alfred-code:configure add angular-material skill only' stopped on the usage line. A typed change is the
// whole answer: the usage line names it, and every ask the change did not name takes its keep option.
test('configure takes a typed change after its name, and asks nothing the change did not name', () =>
{
    const body = cmdBody('configure');
    const text = flat(body);
    assert.match(body, /^argument-hint: "\[--docs-versioning git\|local\] \[add\|drop <names> \[<layer>\] \.\.\.\]"$/m);
    assert.match(body, /`usage: \/alfred-code:configure \[--docs-versioning git\|local\] \[add\|drop <names> \[<layer>\] \.\.\.\]`/);
    assert.match(body, /^## A typed change$/m);
    assert.match(text, /Its closing ask is not put: 'Adjust the selection' is the answer/);
    // A name with no row and a cascade nobody named ask through typed-change.md's templates (tests/typed-walk-configure.test.mts).
    assert.match(text, /Its questions are the only ones about items/);
    assert.match(text, /its pins ask takes 'Keep them'/);
    for (const step of ['## 2. Choose the areas', '## 9. Permission mode', '## 12. AGENTS.md - the user\'s call'])
        assert.match(body.slice(body.indexOf(step), body.indexOf(step) + 300), /A typed change/, step);
});

// The walk reads one argument off the invocation. The menu shows it, and anything else stops before the snapshot, not at the installer.
test('update shows its two arguments in the menu, and stops on anything else before the snapshot', () =>
{
    const body = cmdBody('update');
    const text = flat(body);
    assert.match(body, /^argument-hint: "\[--docs-versioning git\|local\] \[add\|drop <names> \[<layer>\] \.\.\.\]"$/m);
    assert.match(text, /words that ask for it \('switch docs versioning to git'\)/, 'a request in words still passes');
    assert.match(text, /Anything else ends the run here - another value of it, another flag, a lone `git` or `local`, the docs request in words beside an item, any other words that hold no `add`, `drop` or `remove` verb/);
    assert.match(text, /then `\/alfred-code:update <typed>` again, runs it for about a third; `\/alfred-code:update <typed>` again on this model runs it here', `<typed>` being what the user typed after the name, word for word/, 'the gate keeps the argument');
    assert.match(text, /\| fresh session \| give the paste-ready one-liner - `\/alfred-code:update <typed>`/, 'and so does the fresh-session one-liner');
    const check = body.indexOf('**The argument, checked before the snapshot is resolved.**');
    assert.ok(check > body.indexOf('**When the gate stops the run'), 'the model gate still comes first');
    assert.ok(check < body.indexOf('**THE PLUGIN CACHE IS THE SNAPSHOT'), 'the check comes before the snapshot');
});

test('router, status and configure read the local stack keys at every scope, and a worktree is its own state (N5, R99, N3)', () =>
{
    const router = flat(fs.readFileSync(path.join(PLUGIN_DIR, 'skills', 'alfred-code', 'SKILL.md'), 'utf8'));
    const installed = (/- \*\*Installed\*\* = ([^]*?)- \*\*Worktree/.exec(router) || [])[1] || '';
    assert.ok(installed, 'the Installed definition is there');
    assert.ok(!/worktree/i.test(installed), `Installed still counts a worktree's main checkout: ${installed}`);
    const status = flat(cmdBody('status'));
    assert.match(status, /The stack's keys live in `\.claude\/settings\.local\.json` at every scope \(it wins over `settings\.json` key by key\)/);
    // Step 4 is one call; the stack view reads are the script's (the environment golden shows ALFRED_CODE_HOOKS_OFF from settings.local.json,
    // the plugin-route hooks golden its `off (env)` row, status-tables/effects.mts `stackView`).
    assert.ok(status.includes(STATUS_CALL), 'status runs status-tables');
    const goldens = path.join(import.meta.dirname, '..', 'scripts', 'fixtures', 'command-scripts', 'goldens');
    assert.match(fs.readFileSync(path.join(goldens, 'plugin-route-status-environment.txt'), 'utf8'), /\| ALFRED_CODE_HOOKS_OFF \| instrument-tool-usage \(settings\.local\.json\)/);
    assert.match(fs.readFileSync(path.join(goldens, 'plugin-route-status-hooks.txt'), 'utf8'), /\| instrument-tool-usage\.js \| off \(env\) \|/);
    const configure = flat(cmdBody('configure'));
    assert.match(configure, /`<key> stays here \(your value, <n> chars\)/);
    assert.ok(!/your value <v>/.test(configure), 'configure still reports a kept value');
});

// Task 18b: status runs the RUNNING plugin's own scripts (no snapshot), finds the install by the
// stamp state, and reports health from the CLI's own error fields, usage, and credentials by presence.
test('status: read-only from the running plugin - stamp state, health columns, usage, presence only', async () =>
{
    const status = cmdBody('status');
    const f = flat(status);
    assert.match(status, STATE_READ, 'status finds the install by the stamp state');
    assert.ok(!/\$TMP\/repo/.test(status), 'status resolves no snapshot - every script is the running plugin\'s');
    assert.ok(!/global mode|project mode/i.test(status), 'status has no global mode');
    assert.match(f, /Never test for `\.claude\/skills` or `\.claude\/agents`: a plugin-route install can have neither/);
    assert.ok(!/legacy-global/.test(f), 'status has no account-dir install state');
    // Step 4 is one call (Task 4). The per-area rules it held are the script's, pinned by status-tables.test.mts and the parity goldens:
    // the library lines (invalid, blocked, unrecorded, stale), the usage tables per block, left out, note and caveat once, the health
    // column and the plugin goldens, and the area calls into library-check.js, analyze-usage.js (--scope, --inventory, --turn-check-advice).
    assert.ok(status.includes(STATUS_CALL), 'status runs status-tables');
    assert.doesNotMatch(status, /claude mcp list/, 'status lists no MCP server since 2.10.1');
    const areas = ['areas.mts', 'report.mts'].map((n) => fs.readFileSync(path.join(import.meta.dirname, '..', 'scripts', 'status-tables', n), 'utf8')).join('\n');
    for (const call of ["'scripts/library-check.js'", "'scripts/analyze-usage.js', '--scope'", "'scripts/analyze-usage.js', '--inventory', '.claude'", "'scripts/analyze-usage.js', '--turn-check-advice', '.'"])
        assert.ok(areas.includes(call), `status-tables makes the call ${call}`);
    assert.match(flat(cmdBody('validate')), /At a workspace root the advisory covers the root and each child, each row carrying its `<rel>: `/);
    assert.match(f, /Presence, never the value: the script reads a secret key only through `stack\/hooks\/guard-secret-value\.js --presence`/);
    // Step 2 is one call (D3 lift): the general table's rows are the script's, in status-tables/general-rows.mts.
    assert.ok(status.includes('--root . --areas general'), 'status runs the general area');
    const rowsFile = fs.readFileSync(path.join(import.meta.dirname, '..', 'scripts', 'status-tables', 'general-rows.mts'), 'utf8');
    for (const row of ['stack version (stamp)', 'running plugin', 'scope', 'docs root', 'initialised'])
        assert.ok(rowsFile.includes(`'${row}'`), `the general table has its ${row} row`);
    // Review finding 10: the transcript folder is derived by the analyzer from its own cwd, by Claude Code's rule - every
    // non-alphanumeric character a dash - and no body builds it with `pwd | sed` (Git Bash's `pwd` is not the native path
    // Claude Code names the folder from).
    // Loaded here, after isolateHookSuite, as every module that reads a project is.
    const { sessionsDirOf } = await import('../scripts/usage-scope.mts');
    for (const [sample, slug] of [['/Users/x/My Repo', '-Users-x-My-Repo'], ['C:\\work\\app.v2', 'C--work-app-v2'], ['/tmp/a_b-c', '-tmp-a-b-c']])
        assert.strictEqual(path.basename(sessionsDirOf(sample, '/acct')), slug, `the analyzer names ${sample}'s transcript folder by the rule`);
    for (const body of [status, cmdBody('validate')]) assert.ok(!/pwd \| sed/.test(body), 'no body derives the transcript folder in the shell');
    // validate reports the same invalid line.
    assert.match(flat(cmdBody('validate')), /An `invalid: N stamp name\(s\) \.\.\.` line is a finding too/);
});

test('the guided walks hold the layer order, the step banners, and the cascade machinery', () => {
    for (const [name, body] of [['init install phase', installBody()], ['configure', cmdBody('configure')], ['validate', cmdBody('validate')]] satisfies [string, string][])
    {
        assert.match(flat(body), /rules -> agents -> skills -> hooks -> plugins/, `${name} walks the layers in dependency order`);
        assert.match(body, /\[step \d+\/\d+ - /, `${name} announces every step with the n/total banner`);
    }
    const configure = cmdBody('configure');
    assert.match(configure, /--dropped/, 'configure drives the drop cascade through stack-select --dropped');
    assert.match(configure, /orphan:/, 'configure consumes the orphan: lines');
    // The shared walk text carries the same machinery for both modes.
    const walk = flat(walkBody());
    assert.match(walk, /rules -> agents -> skills -> hooks -> plugins/, 'the walk holds the layer order');
    assert.match(walk, /DELTA: `node "\$TMP\/repo\/scripts\/stack-select\.js" --selection "\$TMP\/raw\.json" --dropped "\$TMP\/dropped\.json"`/, 'the DELTA walk drives the drop cascade');
    assert.match(walk, /An `orphan: <category> <name> - <why> \(dropped\); nothing kept still needs it` line/, 'the DELTA walk consumes the orphan: lines');
    assert.match(walk, /a layer turn missing the fenced table is invalid/, 'the table-before-question rule rides the walk');
});

// Bug 1 of the complexity audit (2026-11-10): the walk prose drifted from its own ladders (65516e7e), and a model
// following validate's off-by-one list tripped the banner-gap note.
interface Ladder { total: number | undefined; numbers: number[]; items: string[] }
interface Banner { k: number; of: number; name: string }
const NUMBER_WORDS: Record<string, number> = { six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13 };
function ladderOf(body: string): Ladder
{
    const at = body.indexOf('## The ladder');
    const total = NUMBER_WORDS[((/(\w+) user-facing steps/i.exec(body.slice(at)) || [])[1] ?? '').toLowerCase()];
    const list = (/^1 [^\n]*·[^\n]*$/m.exec(body.slice(at))?.[0] ?? '').split(' · ').map((s) => /^(\d+) (.+)$/.exec(s.trim()));
    return { total, numbers: list.map((m) => Number(m?.[1])), items: list.map((m) => m?.[2] ?? '') };
}
const bannersOf = (body: string): Banner[] => [...body.matchAll(/\[step (\d+)\/(\d+) - ([^\]]+?)\]/g)].map((m) => ({ k: Number(m[1]), of: Number(m[2]), name: m[3] ?? '' }));
const bannerFits = (ladder: Ladder, b: Banner) => b.of === ladder.total && String(ladder.items[b.k - 1] || '').toLowerCase().startsWith(b.name.toLowerCase());

test('each walk ladder counts the same steps in its word, its list, its banners and its skeleton line', () => {
    const ladders: Array<Ladder & { name: string }> = [];
    for (const [name, body] of [['init install phase', installBody()], ['configure', cmdBody('configure')], ['validate', cmdBody('validate')]] satisfies [string, string][])
    {
        const ladder = ladderOf(body);
        assert.ok(ladder.total, `${name} says how many user-facing steps it has`);
        assert.deepStrictEqual(ladder.numbers, Array.from({ length: ladder.total }, (_, i) => i + 1), `${name}'s ladder line numbers 1..${ladder.total}`);
        for (const b of bannersOf(body)) assert.ok(bannerFits(ladder, b), `${name}: [step ${b.k}/${b.of} - ${b.name}] names step ${b.k} of its ${ladder.total}-step ladder (${ladder.items[b.k - 1]})`);
        const prints = /prints all (\d+) banners/.exec(flat(body));
        if (prints) assert.strictEqual(Number(prints[1]), ladder.total, `${name}'s skeleton line counts its ${ladder.total} banners`);
        ladders.push({ name, ...ladder });
    }
    for (const b of bannersOf(walkBody()))
    {
        const ladder = ladders.find((l) => l.total === b.of);
        assert.ok(ladder && bannerFits(ladder, b), `walk.md: [step ${b.k}/${b.of} - ${b.name}] fits no ladder`);
    }
    const init = flat(cmdBody('init'));
    const install = ladders.find((l) => l.name === 'init install phase');
    assert.ok(install, 'the install phase has a ladder');
    assert.strictEqual(NUMBER_WORDS[(/INSTALL ->.*?(\w+) banner steps/.exec(init) || [])[1] ?? ''], install.total, 'init.md counts the install phase\'s banner steps');
    const bootstrap = NUMBER_WORDS[((/^(\w+) steps, one banner line/m.exec(refBody('init-bootstrap')) || [])[1] ?? '').toLowerCase()];
    assert.strictEqual(NUMBER_WORDS[(/BOOTSTRAP ->.*?(\w+) banner steps/.exec(init) || [])[1] ?? ''], bootstrap, 'init.md counts the bootstrap phase\'s banner steps');
});

test("walk.md's rules example quotes the live rules table", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'walk-rules-'));
    const rawFile = path.join(dir, 'raw.json');
    fs.writeFileSync(rawFile, JSON.stringify({ skills: [], agents: [], rules: [], plugins: [] }));
    try
    {
        const r = spawnSync(process.execPath, [path.join(import.meta.dirname, '..', 'scripts', 'stack-select.js'), '--selection', rawFile, '--graph', path.join(ROOT, 'meta', 'stack-graph.json'),
            '--table', 'rules', '--recs', path.join(ROOT, 'meta', 'recommendations.json'), '--stacks', 'aspnet,web-angular'], { encoding: 'utf8' });
        assert.strictEqual(r.status, 0, r.stderr);
        const [, marked, locked, unmarked] = /counts: (\d+) marked \((\d+) locked\), (\d+) unmarked/.exec(r.stdout) || [];
        const [, total] = /total: (\d+) rules/.exec(r.stdout) || [];
        assert.ok(marked && total, `the table prints its counts and total lines:\n${r.stdout}`);
        const walk = flat(walkBody());
        for (const quote of [`(${total} rows on aspnet + web-angular: ${marked} marked, ${unmarked} unmarked)`, `install the ${marked} marked rows? ${unmarked} are unmarked`,
            `all ${total} rows of the catalog`, `the ${locked} baseline rules`])
            assert.ok(walk.includes(quote), `walk.md's FRESH rules example quotes the live table: ${quote}`);
    }
    finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// The install-time twin of validate's judgment gate: a typed add that conflicts with the
// project's stated conventions gets a quote-gated, non-blocking warning at the prereq step.
test('init\'s install phase and configure carry the brownfield convention-conflict warning gate', () => {
    for (const [name, body] of [['init install phase', installBody()], ['configure', cmdBody('configure')]] satisfies [string, string][])
    {
        assert.match(body, /Convention-conflict warnings/, `${name} has the conflict-warning gate`);
        assert.match(body, /No citable conflict, no\s+warning/, `${name} keeps the citation gate`);
        assert.match(body, /never blocks/, `${name} keeps the warning non-blocking`);
    }
});

test('validate reconciles both ways (--redundant + --missing), walks layers, runs at every scope', () => {
    const body = fs.readFileSync(path.join(PLUGIN_DIR, 'commands', 'validate.md'), 'utf8');
    assert.match(body, /--redundant/, 'validate drives the remove side through stack-select --redundant');
    assert.match(body, /--missing/, 'validate drives the add side through stack-select --missing');
    assert.match(body, /\[step \d+\/\d+ - /, 'validate announces every step with the n/total banner');
    // Task 18b: every scope keeps its install in the project, so validate refuses none of them.
    assert.ok(!/project mode only/i.test(body), 'validate runs at every scope');
    assert.match(flat(body), /\*\*Every scope\.\*\* A project, user or local install keeps its stamp, its library copies and its settings in the project's `\.claude\/`/);
    assert.match(flat(body), /Find the install with `node "\$TMP\/repo\/scripts\/install\/stamp\.js" state \.`/);
    // audit 2026-10-11, session 5e550050: a literal `<scope>` left the value to infer - the run guessed `project`,
    // read `user` back and re-ran the read-back. The stamp's own scope is read in its own call first, and its printed
    // word is written as the `--scope` value (literal-run-dir: no `$(...)` in a walk call).
    const SCOPE = '--scope <scope>';
    assert.match(body, new RegExp(`install\\/alfred-code\\.js" update --source "\\$TMP\\/repo" ${SCOPE} --installed-only --print-plan --plan-out`), 'validate reads the install back at its own scope');
    // The installer call is the `run:` line `apply-plan.js plan` prints (tests/apply-plan.test.mts holds its `--source`, `--scope` and `--installed-only`), so the body hands it the stamp's scope and runs what it prints.
    assert.match(body, new RegExp(`apply-plan\\.js" plan --repo "\\$TMP\\/repo" --installed "\\$TMP\\/installed\\.json" --selection "\\$TMP\\/selection\\.txt" --picked "\\$TMP\\/final\\.json" ${SCOPE} `), 'validate plans the accepted adds and removes over the read-back, at its own scope');
    assert.match(flat(body), /run the printed `run:` line from the snapshot/, 'and runs the line the plan prints');
    assert.match(body, new RegExp(`install\\/alfred-code\\.js" update --source "\\$TMP\\/repo" ${SCOPE} --installed-only \\[--add`), 'validate applies the accepted adds and removes via the seed, over the read-back, at its own scope');
    assert.match(flat(body), /the word it prints is written as the `--scope` value/, 'the scope is the printed word, never a guess');
    assert.doesNotMatch(body, /--scope "\$\(/, 'no command substitution is left in a scope');
    assert.ok(!/--scope project --installed-only/.test(body), 'no apply pinned to project scope');
    assert.match(body, /ALFRED_CODE_SEED=shell/, '... and still names the shell switch it refuses');
    // the judgment step: two gates (code-corroborated non-use, verbatim doc conflict), never
    // mixed with signal tiers
    assert.match(body, /JUDGMENT-DROP/, 'the judgment step exists with its labeled verdict');
    assert.match(body, /No gate evidence, no proposal/, 'judgment proposals are gate-evidence-gated');
    assert.match(body, /corroborate non-use in the code/, 'the advisory list is the judgment step\'s first input');
    assert.match(body, /read code and manifests,\s+not conventions/, 'no project docs skips only the doc path, not the corroboration path');
    // the data-driven judgment candidates: overlap/dormant lines + precomputed version conflicts
    assert.match(body, /JUDGMENT-ADD/, 'the corroborated-need gate exists');
    assert.match(body, /--judgment/, 'validate computes the judgment lines through the tool');
    assert.match(body, /`overlap:`/, 'overlap candidates come from the tool output');
    assert.match(body, /`dormant:`/, 'dormant advisories come from the tool output');
});

// `${CLAUDE_PLUGIN_ROOT}` is expanded into a body at injection time, to the root of the entry's
// SOURCE - and since Phase 3 every entry is sourced from the repo root, which is what the plugin cache
// holds (measured on an isolated install: no references/ or commands/ at its root). A body citing
// `${CLAUDE_PLUGIN_ROOT}/references/...` pointed at the old ./setup-plugin root, and a test pinning
// that spelling kept it dead through the move. So every concrete path a shipped body cites through
// the placeholder is resolved here against the layout the cache actually has.
test('every path a shipped body cites through ${CLAUDE_PLUGIN_ROOT} exists in the installed layout', () => {
    assert.ok(fs.existsSync(MANIFEST), 'the core is the repo root, its manifest at .claude-plugin/plugin.json - resolve paths against it');
    const bodies: string[] = [];
    const walk = (dir: string): void => {
        for (const e of fs.readdirSync(dir, { withFileTypes: true }))
        {
            const p = path.join(dir, e.name);
            if (e.isDirectory()) { if (e.name !== 'evals') walk(p); }
            else if (e.name.endsWith('.md')) bodies.push(p);
        }
    };
    walk(PLUGIN_DIR);
    walk(path.join(ROOT, 'stack'));
    let cited = 0;
    for (const file of bodies)
        for (const m of fs.readFileSync(file, 'utf8').matchAll(/\$\{CLAUDE_PLUGIN_ROOT\}\/([A-Za-z0-9_./-]+\.[a-z]+)/g))
        {
            cited++;
            assert.ok(fs.existsSync(path.join(ROOT, m[1] ?? '')), `${path.relative(ROOT, file)} cites \${CLAUDE_PLUGIN_ROOT}/${m[1]}, which the installed plugin does not have`);
        }
    assert.ok(cited >= 10, `expected the walks' protocol citations, found ${cited}`);
});

test('every command holds to the shared one-download protocol and the router skill names them all', () => {
    for (const name of ['init', 'update', 'configure', 'uninstall'])
    {
        const body = fs.readFileSync(path.join(PLUGIN_DIR, 'commands', `${name}.md`), 'utf8');
        assert.match(body, /\$\{CLAUDE_PLUGIN_ROOT\}\/setup-plugin\/references\/source-protocol\.md/, `${name} cites the shared source-protocol.md via the plugin root`);
    }
    const router = fs.readFileSync(path.join(PLUGIN_DIR, 'skills', 'alfred-code', 'SKILL.md'), 'utf8');
    assert.match((router.match(/^---\r?\n([\s\S]*?)\r?\n---/) ?? [])[1] ?? '', /name:\s*alfred-code/, 'router skill named like the plugin -> displays bare /alfred-code');
    for (const name of ['init', 'update', 'configure', 'validate', 'status', 'uninstall'])
    {
        assert.match(router, new RegExp('/alfred-code:' + name), `/alfred-code routes to /alfred-code:${name}`);
    }
});

// R10: uninstall runs the seed's own uninstall over the run's snapshot and reports its lines - what went,
// what was kept as the user's, and the commands it only PRINTED (a user-scope row, a third-party pick,
// the marketplace), which the command never runs. A stamp from before the ledger routes to update once.
test('uninstall runs the seed after one confirmation, and never runs a command the seed only printed (R10)', () => {
    const body = flat(cmdBody('uninstall'));
    assert.match(body, /node "\$TMP\/repo\/scripts\/install\/alfred-code\.js" uninstall --source "\$TMP\/repo" \[--instructions-seed remove\|keep\] 2>&1 \| tee "\$TMP\/install\.log"/);
    assert.match(body, /AskUserQuestion/);
    // the user's ask of 2026-10-23: the unedited seed gets its own question in the one confirmation call, from the
    // read-only preview, and the answer travels as the flag
    assert.match(body, /node "\$\{CLAUDE_PLUGIN_ROOT\}\/scripts\/install\/uninstall\.js" seed \./);
    assert.match(body, /'Delete it \(Recommended\)'.*'Keep the file'.*'Delete it' -> `--instructions-seed remove`.*'Keep the file' -> `--instructions-seed keep`/);
    // one label per answer in the one call: the confirmation's cancel and the seed's keep never read alike (review 2026-10-23)
    assert.doesNotMatch(body, /'Keep it' -> `--instructions-seed keep`/);
    assert.match(body, /predates the install ledger.*\/alfred-code:update/);
    assert.match(body, /never run a printed command/i);
    assert.match(body, /rm -rf "\$TMP" "\$MARK"|Clean up the temp dir/);
});

test('the walk and status REPORT the derivation - they never restate what the installer writes', () => {
    // Phase 8 R1: four prose descriptions of one pipeline is how a route change reached three of them
    // and not the fourth. init shows the derived off-state before installing; status takes the
    // stack's share of the floor, seats included, from the same script.
    const read = (name: string) => fs.readFileSync(path.join(PLUGIN_DIR, 'commands', `${name}.md`), 'utf8');
    assert.match(installBody(), /scripts\/derive-state\.js" --selection "\$TMP\/selection\.txt" --source "\$TMP\/repo"/);
    // Step 4 is one call; the floor line's own call to derive-state.js is status-tables/floor.mts's.
    assert.ok(read('status').includes(STATUS_CALL), 'status runs status-tables');
    assert.ok(fs.readFileSync(path.join(import.meta.dirname, '..', 'scripts', 'status-tables', 'floor.mts'), 'utf8').includes("'scripts/derive-state.js', '--floor', '--plugins'"), 'status-tables takes the stack share from derive-state --floor');
    assert.ok(fs.existsSync(path.join(ROOT, 'scripts', 'derive-state.js')), 'the script both cite ships in the snapshot');
});

// Phase 8 T3: update asks from the derivation's new-item verdicts and takes a yes as --add; its
// pruning path never rebuilds the selection from a disk inventory, which on the plugin routes
// holds only the extras and would switch every carried seat off.
test('update: new items come from the preflight\'s new: lines and a yes becomes --add', () =>
{
    const body = updateText();
    assert.match(body, /`new: <category> <name><TAB><verdict>/);
    assert.match(body, /--installed-only \[--add "<category> <name>"\]\.\.\./);
    assert.ok(!/FYI `added` items/.test(body), 'the FYI-only adoption is gone');
    // Audit 2026-10-20 C15: the pruning path is the slow path's, read only on a non-empty prune list.
    assert.match(flat(body), /\*\*Otherwise\*\* -> read `update-slow-path\.md` and run its step 4/);
    const slow = refBody('update-slow-path');
    const step4 = slow.slice(slow.indexOf('## 4. Pruning path'), slow.indexOf('## 5. Prune'));
    assert.match(step4, /run the installer exactly as in step 3 - its `--add` already carries every `renamed`/);
    assert.match(step4, /Never rebuild the\nselection from a disk inventory/);
    assert.ok(!/run the twin as in step 3/.test(step4), 'the dead shell-route reconstruction sentence survived');
});

// Phase 8 T4: configure and validate read the install through the installer's own read-back and
// apply as --add / --drop over it - a hand inventory re-enabled every seat the user switched off,
// and a --selection apply rebuilds the install from a disk that holds only the extras.
test('configure and validate inventory through --print-plan --plan-out and apply through the delta', () =>
{
    for (const name of ['configure', 'validate'])
    {
        const body = cmdBody(name);
        assert.match(body, /--installed-only --print-plan --plan-out "\$TMP\/installed\.json"/, `${name} inventories through the read-back`);
        assert.match(body, /plan answered:\s+hooks=<yes\|no>\s+agents=<yes\|no>/, `${name} reads the answered line`);
        // The --add / --drop delta is apply-plan's `plan` call in both bodies, its raw delta in delta.out.
        const pickedFile = name === 'validate' ? 'final' : 'raw';
        const planCall = name === 'validate'
            ? /apply-plan\.js" plan --repo "\$TMP\/repo" --installed "\$TMP\/installed\.json" --selection "\$TMP\/selection\.txt" --picked "\$TMP\/final\.json" --scope <scope> --delta-out "\$TMP\/delta\.out" --keep-pins/
            : /apply-plan\.js" plan --repo "\$TMP\/repo" --installed "\$TMP\/installed\.json" --selection "\$TMP\/selection\.txt" --picked "\$TMP\/raw\.json" --scope <scope> --root \. --delta-out "\$TMP\/delta\.out" \[--keep-pins\]/;
        assert.match(body, planCall, `${name} plans the --add / --drop delta through apply-plan`);
        assert.ok(!/derive-state\.js" --delta/.test(body), `${name} no longer derives the delta by hand`);
        assert.match(body, /Never\s+`--selection`\s+on this seed/, `${name} never applies a whole selection on the Node seed`);
        assert.match(body, /stays loaded/, `${name} reports a skill a kept entry still carries`);
        assert.match(body, /not applied/, `${name} reports a drop something kept requires`);
        assert.match(body, new RegExp(`--picked "\\$TMP/${pickedFile}\\.json"`), `${name} tells the delta what the walk picked`);
        assert.match(body, /kept-off/, `${name} reports what stays switched off`);
        assert.match(body, /keep-parked/, `${name} keeps a parked plugin parked`);
        assert.match(body, /\| tee "\$TMP\/install\.log"/, `${name} captures the run it greps`);
        assert.ok(!/plugin-scan\.mts/.test(body), `${name} no longer hand-filters the listing`);
    }
});

test('configure: the keep for a set-aside child comes before the plan call that takes --kept-for-child, both cases named', () =>
{
    const configure = flat(cmdBody('configure'));
    const placement = configure.indexOf('**Before the call, the placement answer.**');
    const keep = configure.indexOf('**At a root with a set-aside child, the keep before the call.**');
    const plan = configure.indexOf('apply-plan.js" plan --repo');
    assert.ok(placement >= 0 && keep > placement && plan > keep, 'placement answer, then the keep, then the plan call');
    assert.match(configure, /a `!!` keep, or a user-scope plugin row, which takes no keep call[^`]*is one `--kept-for-child '<line>'`/, 'both cases leave the drop set through --kept-for-child');
    assert.match(configure, /`--other-changes <n>` is the number of env, permission-mode and plugin-settings changes chosen/, 'the counting sentence');
});

test('validate: both --kept-for-child cases leave the drop set through the plan call, in configure\'s words', () =>
{
    const validate = flat(cmdBody('validate'));
    assert.match(validate, /a `!!` keep, or a user-scope plugin row, which takes no keep call[^`]*is one `--kept-for-child '<line>'`/, 'a !! keep and a user-scope plugin row both reach --kept-for-child');
    assert.match(validate, /--kept-for-child '<line>'`, the row's drop line from the walk table, such as `'skill npm'`/, 'the line comes from the walk table');
    const configure = flat(cmdBody('configure'));
    assert.match(configure, /--kept-for-child '<line>'`, the row's drop line from the walk table, such as `'skill npm'`/, 'configure names the same source');
});

test('a renamed mode key is acted on as a rename first, then named with its mode command', () =>
{
    // The two walks read the rename from `variables.js env --for`: the move first, then the mode command for the renamed key.
    const renamed = { rows: [{ key: 'ALFRED_CODE_SCORING', state: 'renamed-from', detail: 'ALFRED_CODE_SCORER; mode /alfred-code:mode:scoring', value: '1', source: 'own', ridesWith: '-', what: 'grades', old: { key: 'ALFRED_CODE_SCORER', value: '0', source: 'own' } } satisfies EnvRow], notes: [] };
    const validateRow = validateView(renamed).split('\n').find((l) => l.includes('OLD NAME')) ?? '';
    assert.match(validateRow, /move ALFRED_CODE_SCORER -> ALFRED_CODE_SCORING.*then type \/alfred-code:mode:scoring on\|off \[level\] \[level \[stall\] \| stall <n> \| rounds <n> \| <n>\]/, 'validate offers the move, then names the mode command');
    assert.doesNotMatch(validateView(renamed), /^mode: ALFRED_CODE_SCORING = /m, 'validate: an old name is no mode-first row');
    const configure = configureView(renamed);
    assert.match(configure, /old name ALFRED_CODE_SCORER - the installer moves it on its next run; type \/alfred-code:mode:scoring on\|off \[level\] \[level \[stall\] \| stall <n> \| rounds <n> \| <n>\]/, 'configure reports the move and names the mode command');
    assert.match(configure, /^asks: 0 in 0 calls/m, 'configure asks nothing for it');
    for (const name of ['configure', 'validate']) assert.ok(!flat(cmdBody(name)).includes('is a mode row first'), `${name}: no mode-first wording`);
});

test('configure emits hook none when its Hooks area was walked, and update has no global mode', () =>
{
    const configure = cmdBody('configure');
    assert.match(configure, /apply-plan\.js" check --repo "\$TMP\/repo" --selection "\$TMP\/raw\.json" \[--hooks-answered\]/, 'step 10 checks through apply-plan, with the flag');
    // R51 / I8: the preflight reads the project's stamp only - update has no global mode.
    const update = flat(updateText());
    assert.ok(!/Global mode:/.test(update), 'update has no global mode left');
    assert.ok(!/legacy-stamp:/.test(update), 'no account-stamp baseline line is left to read');
    assert.match(update, /`settings\.local\.json`, the stack's file at every scope, laid over `settings\.json`/);
});

// A hand-edited library copy is overwritten by the next installer run - never silently: validate
// reports the drift BEFORE its own apply writes anything, and every report filter over the run log
// carries the overwrite line (the log itself is deleted with $TMP).
test('a hand-edited library copy is reported before an apply overwrites it, and the overwrite is shown', () =>
{
    const read = (n: string) => cmdBody(n.slice(0, -3));
    const validate = read('validate.md');
    const step1 = validate.slice(validate.indexOf('## 1. Find the install'), validate.indexOf('## 2. Detect'));
    assert.match(step1, /library-check\.js" --project \. --source "\$TMP\/repo"/, 'validate checks the copies at inventory time');
    for (const [name, body] of [['update.md', updateText()], ['validate.md', validate], ['configure.md', read('configure.md')]] satisfies [string, string][])
    {
        // validate's and configure's report filter is `apply-plan report --for <body>`: its pattern set holds the overwrite line (apply-plan.test.mts pins it).
        if (name === 'validate.md' || name === 'configure.md') { assert.ok(body.includes(`apply-plan.js" report --for ${name.slice(0, -3)} --log "$TMP/install.log" --delta "$TMP/delta.out"`), `${name} reports through apply-plan`); continue; }
        const filters = body.split('\n').filter((l) => /grep -a?E '[^']*' "\$TMP\/install\.log"/.test(l));
        assert.ok(filters.length > 0, `${name} has a report filter`);
        assert.ok(filters.some((l) => /overwriting a hand-edited copy/.test(l)), `${name}: no report filter shows the overwrite`);
    }
});

// update.md's ONE post-install grep is all the close-out ever reads of the installer log, so every
// retirement line the installer writes - the removal, its add-back line, and a row KEPT at another
// scope, with the uninstall command the user runs - must pass that pattern. The lines
// come from a real seed run, so a reworded log line or a narrowed pattern turns this red.
test('update: the post-install grep passes every retirement line the installer writes', { skip: process.platform === 'win32' && 'the seed sandbox is POSIX only' }, () =>
{
    const body = updateText();
    const m = body.match(/grep -E '([^']+)' "\$TMP\/install\.log"/);
    assert.ok(m, 'update.md carries no post-install grep');
    const pattern = new RegExp(m[1] ?? '');
    const listing = JSON.stringify([
        { id: 'alfred-code@envoydev', version: '1.3.0', scope: 'project', enabled: true },
        { id: 'sentry@envoydev', version: '1.3.0', scope: 'project', enabled: true },
        { id: 'angular-cli@envoydev', version: '1.3.0', scope: 'user', enabled: true },
    ]);
    const prepare = (repo: string) =>
    {
        fs.mkdirSync(path.join(repo, '.claude'), { recursive: true });
        fs.writeFileSync(path.join(repo, '.claude', 'alfred-code.stamp'), 'source: test\nversion: 1.3.0\n');
        fs.writeFileSync(path.join(repo, '.mcp.json'), `${JSON.stringify({ mcpServers: { 'angular-cli': { type: 'stdio', command: 'npx', args: ['-y', '@angular/cli', 'mcp'], env: {} } } }, null, 2)}\n`);
    };
    const { out } = seedRun('update', 'skill markdown-style\nrule markdown-docs\n', { plugins: listing, prepare });
    const kinds = {
        'plugin removal': /plugin pruned \(retired upstream\)/,
        'registration removal': /mcp pruned: /,
        'add-back line': /add it back: claude mcp add /,
        'kept at another scope': /is installed at user scope, not this run's - kept/,
    };
    for (const [kind, re] of Object.entries(kinds))
    {
        const lines = out.split('\n').filter((l) => re.test(l));
        assert.ok(lines.length > 0, `the seed run wrote no ${kind} line - the fixture or the log wording moved:\n${out}`);
        for (const line of lines) assert.match(line, pattern, `update.md's grep drops the ${kind} line`);
    }
});

// 2.8.0 (the user's ruling D5, 2026-10-20): update moves an older project's folders onto the current layout and says so.
// Every `layout:` line the installer writes - a move, a clash kept, a .branches/ kept - passes the ONE post-install grep,
// and the close reports them under its LAYOUT line, a kept one on the follow-ups card with the one action it leaves.
test('update: the post-install grep passes every layout: line, and the close reports them as its LAYOUT line', { skip: process.platform === 'win32' && 'the seed sandbox is POSIX only' }, () =>
{
    const body = updateText();
    const pattern = new RegExp((body.match(/grep -E '([^']+)' "\$TMP\/install\.log"/) ?? [])[1] ?? '');
    const put = (repo: string, rel: string) => { const f = path.join(repo, ...rel.split('/')); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, `${rel}\n`); };
    const prepare = (repo: string) =>
    {
        fs.mkdirSync(path.join(repo, '.claude'), { recursive: true });
        fs.writeFileSync(path.join(repo, '.claude', 'alfred-code.stamp'), 'source: test\nversion: 2.7.0\n');
        for (const rel of ['flow/APPROVAL', 'hook-blocks/s.jsonl', 'plans/a.md', 'plans/b.md', '.branches/feature/x.md']) put(repo, `.alfred/docs/${rel}`);
        put(repo, '.alfred/docs/work/plans/b.md');
        for (const rel of ['state/approvals/APPROVAL', 'statistics/hook-blocks/s.jsonl']) put(repo, `.alfred/${rel}`);
    };
    const { out } = seedRun('update', 'skill markdown-style\nrule markdown-docs\n', { prepare });
    const kinds = {
        move: /layout: \S+ -> \S+ \(\d+ files?\)/, clash: /layout: kept \S+ - \S+ already holds it/, branches: /layout: kept \.branches\/ - it holds doc versions/,
        merged: /layout: merged \S+ into \S+/, removed: /layout: removed \S+ - \S+ is the copy the hooks read/,
    };
    for (const [kind, re] of Object.entries(kinds))
    {
        const lines = out.split('\n').filter((l) => re.test(l));
        assert.ok(lines.length > 0, `the seed run wrote no ${kind} line:\n${out}`);
        for (const line of lines) assert.match(line, pattern, `update's grep drops the ${kind} line`);
    }
    const close = flat(refBody('update-close'));
    assert.match(close, /\*\*LAYOUT\*\* - every `layout:` line the grep caught, verbatim/, 'the close names the LAYOUT line');
    assert.match(close, /'layout: current - nothing moved'/);
    assert.match(close, /a `layout: kept` line goes on the follow-ups card/);
    // The installer's docs step (scripts/install/docs.mts) prints three held shapes; 'delete the old' is right for one only - said for `.branches/` it deleted live
    // local-versioning overlays (final review 2026-10-20b).
    assert.match(close, /`layout: kept <old> - <new> already holds it`[^.]*diff the two and delete the old/, 'the clash shape');
    assert.match(close, /`layout: kept \.branches\/ - it holds doc versions, prune them first`: [^`]*`node \.claude\/hooks\/docs\.js prune <branch>`[^`]*never delete it by hand/, 'the branch-versions shape');
    assert.match(close, /`!! layout: <folder> holds raw session copies \.\.\.`: nothing moved; keep the new folder out of git/, 'the raw-copies shape');
    // The hand-set docs-root ask: a multi-select needs 2-4 options, so a root holding ONE stack entry has no 'Some are
    // the team's own' question to build; and an unattended move of a team's folder names the way back (final review
    // 2026-10-20b).
    const walk = flat(refBody('update-walk'));
    assert.match(walk, /With one `moves=` entry there is nothing to pick from: ask it as a yes \/ no - 'Move it \(Recommended\)' or 'It is the team's own'/, 'the one-entry ask');
    assert.match(walk, /`git mv <to>\/<entry> <from>\/<entry>`/, 'the way back after an unattended move');
    const history = flat(refBody('update-history'));
    assert.doesNotMatch(history, /a `layout: kept` line means a file already sat at the new path, so the old one is the user's to diff and delete/, 'the history names each shape');
    assert.match(flat(cmdBody('update')), /moves an older project's folders onto the current layout/, 'update.md says what the run does');
});

// A 1.x install's FIRST 2.0.0 run is driven by the 1.x update command's own body (v1.3.0), which no
// release can edit. It reports from ONE grep of the installer log - the pattern below, frozen as it
// shipped - and pastes verbatim every `warn:` line `update-preflight.js --log` prints: one per `!!` line
// of the log, from the snapshot the run installs from (this repo's script). A line only the 2.0.0 grep
// carries is never seen on that run, so each line a user must act on carries the `!!` marker both read.
const GREP_1X = /installed\/refreshed this run|mcp repaired:|plugin [A-Za-z0-9_.-]+:|plugin pruned|installed-only: (required|adopting|keeping|adding|dropping|every hook)|names nothing this release ships|was dropped from this install|settings\.json env:|docs (migration|domain)|memory:|memory import:|autoMemoryEnabled|=set \(|=absent|serena project index|!!|overwriting a hand-edited copy/;
const COPY_ENV = { ALFRED_CODE_HOOKS_VIA_PLUGIN: 'false', ALFRED_CODE_SKILLS_VIA_PLUGIN: 'false', ALFRED_CODE_MCPS_VIA_PLUGIN: 'false' };

// What each update body shows of one installer log: `first` - the 1.x body's grep and the `warn:` lines
// the preflight prints over the log; `current` - the lines update.md's own grep keeps.
interface Report { lines: string[]; first: { grep: string[]; warn: string[] }; current: string[] }
function reportOf(out: string): Report
{
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'update-report-'));
    try
    {
        const log = path.join(dir, 'install.log');
        fs.writeFileSync(log, out);
        const warn = execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'update-preflight.js'), '--log', log], { encoding: 'utf8' })
            .split('\n').filter((l) => l.startsWith('warn: ')).map((l) => l.slice('warn: '.length));
        const body = updateText();
        const current = new RegExp((body.match(/grep -E '([^']+)' "\$TMP\/install\.log"/) ?? [])[1] ?? '');
        const lines = out.split('\n');
        return { lines, first: { grep: lines.filter((l) => GREP_1X.test(l)), warn }, current: lines.filter((l) => current.test(l)) };
    }
    finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

// The line of `out` carrying `text` reaches the user through both bodies - the 1.x one's grep AND its
// pasted `warn:` lines - with the wording after the marker unchanged (`start` is the line's own first
// words when `text` is only its tail). `firstRun: false` is a line the 1.x body cannot meet, checked
// against the current grep alone.
function assertSurfaced(report: Report, text: string, { firstRun = true, start = text }: { firstRun?: boolean; start?: string } = {}): void
{
    const line = report.lines.find((l) => l.includes(text));
    assert.ok(line, `no log line carries '${text}':\n${report.lines.join('\n')}`);
    assert.ok(report.current.includes(line), `update.md's grep drops: ${line}`);
    if (!firstRun) return;
    const marked = line.indexOf('!! ') > -1 ? line.slice(line.indexOf('!! ') + 3).trimEnd() : '';
    assert.ok(marked.startsWith(start) && marked.endsWith(text), `not marked for the 1.x body, or reworded after the marker: ${line}`);
    assert.ok(report.first.grep.includes(line), `the 1.x body's grep drops: ${line}`);
    assert.ok(report.first.warn.includes(line.trim()), `update-preflight --log does not forward: ${line}\nwarn: ${report.first.warn.join('\nwarn: ')}`);
}

// N1 (re-review): A-M2's kept and unreadable lines reached neither body without a marker (C10's stale-registration
// and C11's here-only lines left with the registrations in 2.10.1). C12's move
// off local scope cannot meet the 1.x body: 1.x wrote no local scope (its --scope took project or
// global), and the move fires only on a stamp that says local - so the current grep alone carries it.
test('update: the kept and unreadable lines reach both update bodies; the local move reaches the current one (N1)', { skip: process.platform === 'win32' && 'the seed sandbox is POSIX only' }, () =>
{
    const account = (work: string, text: string) => { fs.mkdirSync(path.join(work, 'acct'), { recursive: true }); fs.writeFileSync(path.join(work, 'acct', '.claude.json'), text); };
    const stale = seedRun('install', 'skill markdown-style\nrule markdown-docs\n', {
        env: COPY_ENV, args: ['--scope', 'user'],
        // `navigation`, a name the 2.2.0 rename left behind, is judged on the first run past its successor's retirement
        // (a 2.10.0 stamp): this one is the user's own server.
        prepare: (repo, work) =>
        {
            account(work, JSON.stringify({ mcpServers: { navigation: { type: 'stdio', command: 'node', args: ['my-nav.js'], env: {} } } }));
            fs.mkdirSync(path.join(repo, '.claude'), { recursive: true });
            fs.writeFileSync(path.join(repo, '.claude', 'alfred-code.stamp'), 'sha: abc\nversion: 2.10.0\n');
        },
    }).out;
    // An install a 2.10.0 release stamped, so the retired servers are due - the only run that reads the account file for them
    // (a fresh one has nothing to take out, and since the final review's A4 never reaches the line through `browser`).
    const unreadable = seedRun('install', 'skill markdown-style\nrule markdown-docs\n', {
        env: COPY_ENV, args: ['--scope', 'user'],
        prepare: (repo, work) =>
        {
            account(work, '{not json');
            fs.mkdirSync(path.join(repo, '.claude'), { recursive: true });
            fs.writeFileSync(path.join(repo, '.claude', 'alfred-code.stamp'), 'sha: abc\nversion: 2.10.0\n');
        },
    }).out;
    const logs: string[] = [];
    const row = (scope: string, enabled = true) => ({ name: 'alfred-code', marketplace: 'envoydev', version: '2.0.0', scope, enabled });
    plugins.moveLocalRows({ plugins: ['alfred-code@envoydev'], rows: [row('local')], scope: 'project', cli: () => true, log: (m) => logs.push(m) });
    const report = reportOf([stale, unreadable, ...logs.map((m) => `==> ${m}`)].join('\n'));
    // M-F5-1: no name is live since 2.10.1 - the stack wants no server - so the kept line is plain, for update.md's grep alone.
    assertSurfaced(report, 'mcp navigation: the user-scope registration is not the stack\'s (another server under the same name) - kept; if it should go: claude mcp remove navigation -s user', { firstRun: false });
    assertSurfaced(report, '.claude.json could not be read - no user-scope registration was removed; fix the file and re-run', { start: 'mcp: /' });
    assertSurfaced(report, 'plugin moved [local -> project]: alfred-code@envoydev', { firstRun: false });
});

// F7 (observation 1): C8's line naming a settings.local.json this run created and git would commit - a
// machine path in the repo unless the user acts - matched neither the 1.x body's grep (`settings\.json
// env:` only) nor its `warn:` lines, so the advice never showed there. Since 2.10.1 no memory database path
// makes a project install write the file, so a local-scope update - whose own file it is - carries the case.
test('update: a local install\'s update shows the settings.local.json gitignore advice through both update bodies (F7)', { skip: process.platform === 'win32' && 'the seed sandbox is POSIX only' }, () =>
{
    const { out } = seedRun('update', 'skill markdown-style\nrule markdown-docs\n', {
        args: ['--scope', 'local'],
        plugins: JSON.stringify([{ id: 'alfred-code@envoydev', version: '1.3.0', scope: 'local', enabled: true }]),
        prepare: (repo) =>
        {
            fs.mkdirSync(path.join(repo, '.claude', 'hooks'), { recursive: true });
            fs.writeFileSync(path.join(repo, '.claude', 'alfred-code.stamp'), 'sha: abc\nversion: 1.3.0\nscope: local\n');
            fs.writeFileSync(path.join(repo, '.claude', 'hooks', 'docs.js'), '');
            // Since stage 1 a local run hides `.claude` whole - except where git tracks a file in it, the case left for the advice.
            fs.writeFileSync(path.join(repo, '.claude', 'team-notes.md'), 'ours\n');
            execFileSync('git', ['add', '-f', '.claude/team-notes.md'], { cwd: repo });
        },
    });
    assertSurfaced(reportOf(out), 'settings.local.json: created for this machine\'s own values - git does not ignore it here; add .claude/settings.local.json to .gitignore');
});

// The way back from the 2.0.0 cut is printed text the user runs as-is, at whatever scope the install
// has. A retired-plugins row's add-back is substituted per run; a migration's `then` is not, so one
// naming a project scope names the global install's user scope beside it. A local-mode context7 user
// who ran the old `/mcp disable context7` line is told how to switch the hosted one back on.
test('the 2.0.0 add-back lines fit every install scope', () =>
{
    const rows = JSON.parse(fs.readFileSync(path.join(ROOT, 'meta', 'retired-plugins.json'), 'utf8')).plugins;
    for (const row of rows.filter((r: { retiredIn?: string; addBack?: string; name: string }) => r.retiredIn === '2.0.0'))
        assert.match(row.addBack || '', /--scope <scope>/, `${row.name}'s add-back is not substituted per scope`);
    assert.match(rows.find((r: { name: string }) => r.name === 'context7-local').why, /\/mcp enable context7\b/);
    const migrations = JSON.parse(fs.readFileSync(path.join(ROOT, 'meta', 'migrations.json'), 'utf8')).migrations;
    for (const m of migrations.filter((x: { then: string }) => /claude mcp add /.test(x.then || '') && /--scope project\b/.test(x.then)))
        assert.match(m.then, /--scope user\b/, `${m.id}'s add-back names only the project scope - a global install registers at user scope`);
});

// R109: superpowers left every stack selection surface. It belongs to another marketplace, so this is
// no retirement - the seed tests (install-plugins.test.mts) pin that no run touches an installed copy.
test('superpowers is on no stack selection surface', () => {
    const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
    const manifest = JSON.parse(read('meta/stack-manifest.json'));
    assert.ok(!manifest.plugins.some((p: { id: string }) => /^superpowers@/.test(p.id)), 'the manifest plugin catalog');
    for (const rel of ['meta/recommendations.json', 'meta/evidence.json'])
        assert.doesNotMatch(read(rel), /superpowers/, rel);
    assert.ok(!JSON.parse(read('meta/stack-graph.json')).catalog.plugins.includes('superpowers'), 'the graph catalog');
    for (const f of commandFiles(path.join(PLUGIN_DIR, 'commands')).map((c) => `setup-plugin/commands/${c}`).concat('setup-plugin/references/walk.md', 'setup-plugin/references/apply-selection.md'))
        assert.doesNotMatch(read(f), /`superpowers`/, f);
    const html = read('docs/alfred-code.html');
    assert.doesNotMatch(html, /pluginOrder = \[[^\]]*superpowers/, 'the HTML plugin order');
    assert.doesNotMatch(html, /"superpowers":\s*\{/, 'the HTML plugin card');
    assert.doesNotMatch(html, /\["superpowers:/, 'the HTML skill rows');
});

// 2.10.1: the memory level left configure with the memory server, and the HTML catalog keeps no stale refusal claim.
test('N2: configure carries no memory level, and the HTML catalog no user-scope refusal claim', () => {
    assert.doesNotMatch(cmdBody('configure'), /--memory-level|memory level/i, 'configure asks no memory level');
    const html = fs.readFileSync(path.join(ROOT, 'docs', 'alfred-code.html'), 'utf8');
    assert.doesNotMatch(html, /only the full copy route refuses it at user scope/, 'the HTML memory row must not repeat the stale refusal claim');
});

// F4 re-review N9: hudStatusLineMissing (plugins-command.mts) fires whenever claude-hud is installed - this
// run OR already - and the account has no statusLine, not only on a fresh install this run.
test('N9: update.md states the claude-hud status-line line prints on every run, not only when installed this run', () => {
    const body = updateText();
    assert.doesNotMatch(body, /When claude-hud is installed this run and the account has no/, 'update.md must not narrow the trigger to a fresh install this run');
    assert.match(body, /claude-hud is installed - this run or already/, 'update.md must say the line fires on every run while claude-hud is installed and statusLine is missing');
});

// ---- layer asks: every walk layer offers pickable options, never only whole-layer verdicts --------
const { lintAskTemplates, setupAskFiles } = lintSkills;
const SETUP_ASK_TEMPLATES: Record<string, number> = lintSkills.SETUP_ASK_TEMPLATES;
const askLines = (text: string): string[][] => askBlocks(text).map((b) => b.body.split('\n').map((l) => l.trim()).filter(Boolean));
const sectionOf = (text: string, heading: string) =>
{
    const at = text.indexOf(`\n## ${heading}\n`);
    assert.ok(at >= 0, `walk.md has a '## ${heading}' section`);
    const next = text.indexOf('\n## ', at + 4);
    return text.slice(at, next < 0 ? undefined : next);
};

test('lint check 61 reads setup-plugin: a template with no recommended option is a finding', () =>
{
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'alfred-ask-'));
    try
    {
        fs.mkdirSync(path.join(tmp, 'setup-plugin', 'references'), { recursive: true });
        fs.mkdirSync(path.join(tmp, 'setup-plugin', 'commands'), { recursive: true });
        fs.writeFileSync(path.join(tmp, 'setup-plugin', 'references', 'walk.md'), "```ask\nKeep the rows?\n- 'Keep' - why\n- 'Drop' - why\n```\n");
        fs.writeFileSync(path.join(tmp, 'setup-plugin', 'commands', 'init.md'), "```ask\nGo?\n- 'Go (Recommended)' - why\n- 'Stop' - why\n```\n");
        const files = setupAskFiles(tmp);
        assert.deepStrictEqual(files.map((f) => f.file).sort(), ['setup-plugin/commands/init.md', 'setup-plugin/references/walk.md']);
        const findings = lintAskTemplates(files);
        assert.strictEqual(findings.length, 1);
        assert.match(findings[0] ?? '', /walk\.md.*no option marked '\(Recommended\)'/);
    }
    finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('every layer ask in walk.md offers 2-4 options with the recommended one first', () =>
{
    const walk = fs.readFileSync(path.join(PLUGIN_DIR, 'references', 'walk.md'), 'utf8');
    const blocks = askLines(walk);
    assert.strictEqual(blocks.length, SETUP_ASK_TEMPLATES['setup-plugin/references/walk.md'], 'the walk.md template count is pinned');
    for (const b of blocks)
    {
        const opts = b.filter((l) => /^- '/.test(l));
        assert.ok(opts.length >= 2 && opts.length <= 4, `'${(b[0] ?? '').slice(0, 50)}' offers ${opts.length} options - AskUserQuestion takes 2-4`);
        assert.match(opts[0] ?? '', /\(Recommended\)'/, `'${(b[0] ?? '').slice(0, 50)}' lists the recommended option first`);
        assert.strictEqual(opts.filter((l) => /\(Recommended\)'/.test(l)).length, 1);
    }
    for (const layer of ['Rules', 'Agents', 'Skills', 'Hooks', 'Plugins'])
        assert.ok(askLines(sectionOf(walk, layer)).length >= 1, `the ${layer} layer carries its own ask template`);
    assert.match(walk, /one AskUserQuestion call of up to 4 multi-select questions/i, 'the Pick follow-up is one call of up to 4 questions');
});

// F22 (the 2026-10-28 workspace run): the Pick call is dealt by `stack-select.js --deal`, and a DELTA side of exactly one
// row offers no Pick (the deal would have nothing to ask) - its step-1 'Add all 1' / 'Drop all droppable' covers it.
test('a one-row DELTA side offers no Pick, and the Pick step names --deal', () =>
{
    const walk = flat(fs.readFileSync(path.join(PLUGIN_DIR, 'references', 'walk.md'), 'utf8'));
    assert.match(walk, /--deal fresh <layer>/, 'the FRESH Pick step runs the deal');
    assert.match(walk, /`--deal add <layer>` or `--deal drop <layer>`/, 'the DELTA Pick runs the deal per side');
    assert.match(walk, /When the table's `counts:` line gives a side exactly 1 row \(1 droppable, or 1 not installed\), that side's question omits its 'Pick rows to add' \/ 'Pick rows to drop' option/);
});

// Group D (the 2026-10-28 workspace run): the templates say what is true in a no-repo root, a local child and a root
// with children - F1, F2, F6, F16, F20, F23.
test('group D wording: the no-repo root, the scope, git hygiene, nothing to offer, the rename, the children note', () =>
{
    const ref = (rel: string) => fs.readFileSync(path.join(PLUGIN_DIR, ...rel.split('/')), 'utf8');
    const install = ref('references/init-install.md');
    assert.ok(install.includes("- 'Install here (Recommended)' - this directory is the project root, or a workspace root above the projects; move the mark to Stop when this directory sits inside the project you meant"), 'F1');
    const localLine = "- 'local (Recommended)' - this checkout only; the plugins are enabled for you alone, and .alfred and .claude stay out of git";
    const sharedLine = "- 'project' - the plugins are enabled in .claude/settings.json - shared: committed with the repo; the stack's settings still stay in your .claude/settings.local.json";
    assert.ok(install.includes(localLine) && install.includes(sharedLine) && install.indexOf(localLine) < install.indexOf(sharedLine), 'F2, and local first since stage 1');
    assert.ok(install.includes(`variables.js" recommend --root . --scope <screen A's scope>`), 'the versioning advice is read again once the scope is known');
    for (const rel of ['references/init-install.md', 'references/post-install.md'])
        assert.match(flat(ref(rel)), /no-repo mode[^.]*`git hygiene: skipped - no git repository`, and nothing about `\.claude\/AGENTS\.md`/, `F6 ${rel}`);
    assert.ok(flat(ref('references/walk.md')).includes('No kept plugin with a row, or a report whose last line reads `plugin-settings: nothing to offer`: skip this silently, ask nothing.'), 'F16');
    const place = ref('references/instructions-place.md');
    assert.ok(place.includes("- 'Rename to <other>' - git mv at the root, in .claude/ and in each part that holds one, so history follows; a file already named <other> is never overwritten"), 'F20');
    assert.ok(!place.includes('(web/<have>)'), 'F20 example path gone');
    const configure = ref('commands/configure.md');
    assert.ok(configure.includes("grep -E '^(workspace: parent |role: |!!)'"), 'F23 step 1');
    assert.match(flat(configure), /`role:` line matching `root of \(\\d\+\)`/, 'F23 step 1 names the match');
    const note = 'The <n> project(s) below get this change when /alfred-code:update runs here.';
    const close = "'Nothing is pending on this run - these are yours to run when you choose.'";
    assert.ok(configure.includes(note), 'F23 note');
    assert.ok(configure.indexOf(note) < configure.lastIndexOf(close), 'F23 note sits before the pinned close');
});

// The data root is always .alfred (the fixed root, 2026-11-11): no body asks where the data goes, and none hands the
// installer or workspace.js a folder.
test('no body asks for a data folder or passes one', () =>
{
    for (const rel of ['references/init-install.md', 'references/init-child.md', 'references/init-role.md', 'references/update-workspace.md', 'commands/configure.md',
        'references/update-walk.md', 'references/update-slow-path.md', 'references/apply-selection.md'])
    {
        const text = fs.readFileSync(path.join(PLUGIN_DIR, rel), 'utf8');
        assert.deepStrictEqual(askLines(text).filter((b) => /keep this project's data/i.test(b[0] ?? '')), [], `${rel} asks where the data goes`);
        assert.doesNotMatch(text, /--data-path|--data-move/, `${rel} passes a retired flag`);
        assert.doesNotMatch(text, /data-move:/, `${rel} reads a line the preflight no longer prints`);
    }
});

test('init\'s install phase and configure name option asks, not typed numbers, for stacks and the add/drop rounds', () =>
{
    const setup = installBody();
    const configure = cmdBody('configure');
    assert.strictEqual(askLines(setup).length, SETUP_ASK_TEMPLATES['setup-plugin/references/init-install.md']);
    assert.strictEqual(askLines(cmdBody('init')).length, SETUP_ASK_TEMPLATES['setup-plugin/commands/init.md']);
    assert.doesNotMatch(setup, /Recommended \/ All \/ None, or typed numbers/);
    assert.doesNotMatch(configure, /an ADD round and a DROP round/);
    assert.match(configure, /walk\.md's DELTA/);
});

// ------------------------------------------------------------------ audit 2026-10-11 SD06 / SD04 / SD09 (update)

const updateBody = updateText;
const stepOf = (body: string, from: string, to: string) => flat(body.slice(body.indexOf(from), body.indexOf(to)));

// 5e550136: step 0 said 'continue either way' and the Never list 'never run on the expensive tier'; the run went on on
// Opus and the user redid it on Sonnet. 5e550049: a measured-in-prose step 0 narrated its own skip. One rule each.
test('update step 0: the tier hint is a stop the Never list agrees with, and the fresh-session ask is the hook note alone', () =>
{
    const body = updateBody();
    // step 0 is the router's (audit 2026-10-20 C15): the only text a refused run reads.
    const router = cmdBody('update');
    const zero = stepOf(router, '## 0. Where to run it', '## The run');
    assert.doesNotMatch(flat(body), /continue either way/, 'the tier hint no longer lets the run go on');
    assert.match(zero, /step 0 is a STOP, not an ask/);
    assert.match(zero, /the turn ends before the snapshot is resolved/);
    assert.match(zero, /A second `\/alfred-code:update` in this session goes ahead/);
    assert.match(zero, /unattended: tier -> run here/, 'an unattended launch never stops on it');
    // The Never list is read only once the gate passed, so it carries no second tier rule to drift from step 0's.
    assert.doesNotMatch(flat(body.slice(body.indexOf('## Do not'))), /expensive tier/, 'the tier rule has one home, step 0');
    assert.doesNotMatch(zero, /cache_read \+ cache_creation|Measure before you ask/, 'no model-side measurement is left');
    assert.match(zero, /the measuring is the hook's, never yours/);
    assert.match(zero, /Without it, step 0 does not exist: never measure, never mention it/);
    // the note step 0 keys on is the hook's own text
    const hook = fs.readFileSync(path.join(ROOT, 'stack', 'hooks', 'guard-fresh-session-start-command.mts'), 'utf8');
    const quoted = zero.match(/says '([^']+)'/);
    assert.ok(quoted && hook.includes(quoted[1] ?? ''), `step 0 quotes '${quoted && quoted[1]}', which the hook's note must carry`);
});

// 5e550049: after a docs move the hooks kept writing the OLD root until the restart; the body said the new one.
test('update: the docs move says the hooks keep the old root until the restart', () =>
{
    const body = flat(updateBody());
    assert.doesNotMatch(body, /this session writes the docs under the NEW root/);
    assert.match(body, /until that restart this session's hooks keep writing under the OLD root/);
    // 2.8.0: the hooks write state/ and statistics/; a session started on an older release still writes flow/.
    assert.match(body, /a file under the old root's `state\/` or `statistics\/` - or, from a session that started before 2\.8\.0, its `flow\/` or `hook-blocks\/` - is this session's record and safe to delete/);
});

// 5e550051: the project's own AGENTS.md was spliced by hand after an ask with no diff. 5e550052: the compare never ran
// and nothing in the close showed it.
test('update step 6: the own-file re-spell goes through the preflight plan and one ask, and the step closes on a receipt', () =>
{
    const body = updateBody();
    const six = body.slice(body.indexOf('## 6. Reconcile'), body.indexOf('## 7. Post-check'));
    assert.doesNotMatch(flat(six), /leave the names to it/, 'the installer does not re-spell the project\'s own file');
    assert.match(six, /update-preflight\.js" --respell --root \./);
    assert.match(flat(six), /the same call with `--apply` writes those lines alone/);
    const ask = askLines(six);
    assert.strictEqual(ask.length, 1, 'one ask template for the re-spell');
    assert.match((ask[0] ?? []).filter((l) => /^- '/.test(l))[0] ?? '', /^- 'Re-spell them \(Recommended\)'/);
    assert.match(flat(six), /`agents-md: compare <clean\|N additions> - check <N rows>`/);
    assert.match(flat(body.slice(body.indexOf('## 7. Post-check'))), /step 6's `agents-md:` receipt/);
    const pinned = ['commands/update.md', 'references/update-walk.md', 'references/update-close.md']
        .reduce((n: number, rel: string) => n + Number(SETUP_ASK_TEMPLATES[`setup-plugin/${rel}`]), 0);
    assert.strictEqual(askLines(body).length, pinned, 'update\'s asks are pinned across the router and its two references');
    assert.strictEqual(askLines(cmdBody('update')).length, 0, 'a gate-refused run carries no ask template');
});

// ------------------------------------------------------------------ audit 2026-10-11 SD06 / SD10 (validate)

// 5e550050 / 5e550122: a credential rotation the user deferred through the run's own ask was listed as 'Still owed',
// and the stop guard blocked the close. The pinned contract: a `Deferred by you:` line, which the guard never counts.
test('validate: an item the user deferred through this run\'s ask closes on a Deferred by you: line, not as owed', () =>
{
    const body = flat(fs.readFileSync(path.join(PLUGIN_DIR, 'commands', 'validate.md'), 'utf8'));
    assert.match(body, /An item the user DEFERRED through an AskUserQuestion answer in this run[^.]*is not owed: list it on ONE line that starts `Deferred by you:` and close with the line above/);
});

// The pinned agents-md contract: validate's ask over the check rows lists its (Recommended) option first, as a template.
// 5e550050: 'Review' first and unmarked was taken, ~825k on 4 false-positive rows - 'Leave them' takes the mark.
test('validate: the AGENTS.md check rows get one ask template, Leave them recommended and first (5e550050)', () =>
{
    const body = fs.readFileSync(path.join(PLUGIN_DIR, 'commands', 'validate.md'), 'utf8');
    const ask = askLines(body).filter((b) => /^Review the AGENTS\.md check rows/.test(b[0] ?? ''));
    assert.strictEqual(ask.length, 1, 'one template for the check rows');
    assert.match((ask[0] ?? []).filter((l) => /^- '/.test(l))[0] ?? '', /^- 'Leave them \(Recommended\)'/);
    assert.doesNotMatch(flat(body), /NO option marked recommended/);
    assert.strictEqual(askLines(body).length, SETUP_ASK_TEMPLATES['setup-plugin/commands/validate.md'], 'validate.md\'s asks are pinned');
});

// D5.1: the walks keep the answers the user gave - a confirmed stack set, the check rows left, a 'Run here' answer.
test('validate and configure keep the user\'s answers through walk-answers.js', () =>
{
    const validate = fs.readFileSync(path.join(PLUGIN_DIR, 'commands', 'validate.md'), 'utf8');
    const configure = cmdBody('configure');
    const flatValidate = flat(validate);
    assert.ok(validate.includes('- \'Leave them (Recommended)\' - these rows are not asked again; a changed row is'), 'the Leave them option line');
    const check = flatValidate.indexOf('walk-answers.js" check --root . --found "$TMP/found.json"');
    assert.ok(check > flatValidate.indexOf('scan-evidence.js" --root .'), 'the stacks check follows the scan');
    assert.ok(check < flatValidate.indexOf('Detected stacks: <the detected set, or none>. Treat every other stack as absent?'), 'and comes before the stacks ask');
    assert.ok(flatValidate.includes('Detected stacks: <set> - as you confirmed on <date>.'), 'the confirmed line');
    assert.ok(flatValidate.includes('walk-answers.js" record --root . --found "$TMP/found.json"'), 'a correct detection is recorded');
    assert.ok(flatValidate.includes('<n> rows you left before are not asked again'), 'the check-rows count line');
    assert.ok(flatValidate.includes('walk-answers.js" check --root . --rows "$TMP/agents-md.out"') && flatValidate.includes('walk-answers.js" record --root . --rows "$TMP/agents-md.out"'), 'the rows are checked and recorded');
    assert.ok(flatValidate.includes('<!-- agents-md-check: keep -->'), 'the keep marker stays');
    for (const [name, text] of [['validate.md', validate], ['configure.md', configure]] satisfies [string, string][])
        assert.ok(flat(text).includes('walk-answers.js" record --root . --run-here'), `${name} records a 'Run here' answer`);
});

// `auto` and `bypassPermissions` never give their mode from a project or local settings file (code.claude.com/docs/en/permission-modes,
// 'Which mode a session starts in'), so neither walk offers one for the project or writes a typed one.
test('configure and init offer and write the four permission modes a project file gives, never auto or bypassPermissions', () =>
{
    for (const [name, body] of [['configure.md', cmdBody('configure')], ['init-install.md', installBody()]] satisfies [string, string][])
    {
        const asks = askLines(body).filter((ask) => /^Permission mode for this project\?/.test(ask[0] ?? ''));
        assert.strictEqual(asks.length, 1, `${name}: one ask`);
        const options = (asks[0] ?? []).filter((line) => /^- '/.test(line));
        assert.match(options[0] ?? '', /^- 'Keep it as it is \(Recommended\)'/, `${name}: keeping is recommended and first`);
        assert.match(options[1] ?? '', /the next ask offers default \/ plan \/ acceptEdits \/ dontAsk/, `${name}: the four modes`);
        for (const option of options) assert.doesNotMatch(option, /\bauto\b|bypassPermissions/, `${name}: no option names the other two`);
    }
    const configure = flat(cmdBody('configure'));
    assert.match(configure, /`auto` and `bypassPermissions` are never offered or written here/);
    assert.match(configure, /`bypassPermissions` -> '[^']*a terminal session here starts in Manual/, 'a stored value is explained');
    assert.match(configure, /`auto` -> 'auto does not take effect from this file/);
    assert.match(configure, /delete `permissions\.defaultMode` from `\.claude\/settings\.local\.json` by hand/, 'and the way back to the built-in default');
    const written = [...configure.matchAll(/permission-mode\.js" set --root \. ([A-Za-z|]+)`/g)].flatMap((call) => (call[1] ?? '').split('|'));
    assert.deepStrictEqual(written.sort(), ['acceptEdits', 'default', 'dontAsk', 'plan'], 'the write calls name the same four');
    const install = flat(installBody());
    assert.match(install, /answer of `default`, `plan`, `acceptEdits` or `dontAsk`, merge it as `permissions\.defaultMode`/);
    assert.match(install, /'Keep it as it is' writes nothing; so does a typed `auto` or `bypassPermissions`/);
});

// Git for Windows ships no jq (SUMMARY premise check): every JSON read a setup text runs is `node -e`.
test('setup texts read JSON with node -e, never jq', () =>
{
    const files = [];
    for (const dir of ['commands', 'references']) for (const f of fs.readdirSync(path.join(PLUGIN_DIR, dir))) if (f.endsWith('.md')) files.push(path.join(dir, f));
    for (const rel of files)
    {
        const text = fs.readFileSync(path.join(PLUGIN_DIR, rel), 'utf8');
        const runs = text.split('\n').filter((l) => /(^|[`$(|;&]\s*)jq\s+-/.test(l));
        assert.deepStrictEqual(runs, [], `${rel} runs jq`);
    }
});

// ------------------------------------------------------------------ audit 2026-10-11 SD06 (configure step 1)

// 5e550055: step 1 printed none of its blocks, asked an improvised question with the marked stop listed last, and read
// walk.md at the start of a run that stopped at step 1.
test('configure step 1: the inventory comes from the preflight, the close is one of two templates, walk.md waits for step 3', () =>
{
    const body = fs.readFileSync(path.join(PLUGIN_DIR, 'commands', 'configure.md'), 'utf8');
    const one = body.slice(body.indexOf('## 1. Install status'), body.indexOf('## 2. Choose the areas'));
    assert.match(one, /node "\$TMP\/repo\/scripts\/update-preflight\.js" --inventory "\$TMP\/installed\.json"/);
    assert.doesNotMatch(one, /Show the inventory grouped by category, with counts/, 'no hand table');
    const asks = askLines(one);
    assert.strictEqual(asks.length, 2, 'one template per case');
    for (const a of asks) assert.match(a[0] ?? '', /^Adjust the installed selection\?/, 'the question the layer-table gate keys on');
    assert.match((asks[0] ?? []).filter((l) => /^- '/.test(l))[0] ?? '', /^- 'Adjust the selection \(Recommended\)'/);
    assert.match((asks[1] ?? [])[0] ?? '', /No upstream changes/);
    assert.match((asks[1] ?? []).filter((l) => /^- '/.test(l))[0] ?? '', /^- 'Stop here \(Recommended\)'/, 'an empty delta: stopping takes the mark, first');
    const gate = layerTableGate();
    assert.match(gate, /const STEP1_ASK = \/\^\\s\*Adjust the installed selection\\\?\/i;/, 'the gate keys on the same question');
    assert.match(flat(body), /walk\.md` AT step 3, never earlier/);
    assert.strictEqual(askLines(body).length, SETUP_ASK_TEMPLATES['setup-plugin/commands/configure.md'], 'configure.md\'s asks are pinned');
});

// Audit 2026-10-11 (SD01, session 5e550021): configure step 10's settings read went through `jq` (absent on Git for
// Windows, exit 127) and `--presence` (a length, never the mode), and the step's 'account: <mode>' line never appeared.
// Init's text names its in-script reader; configure's call is `permission-mode.js show` since the D3 lift, which opens the
// file inside the script the same way (tests/permission-mode.test.mts reads the files). Since swap 1 (2026-11-11) the secret guard rewrites nothing, and where no masker runs it
// refuses a command whose words name a credential file - so the reader opens the file INSIDE its script: it passes on
// every host, prints the mode and no value, and prints `unset` for an absent key or file.
test('init\'s install phase reads permissions.defaultMode with an in-script reader, configure calls permission-mode.js, and both pass the secret guard on every host', { skip: process.platform === 'win32' && 'sh pipeline' }, () => {
    const reader = (rel: string): string => {
        const m = fs.readFileSync(path.join(PLUGIN_DIR, rel), 'utf8').replace(/\s*\n\s*/g, ' ').match(/`(node -e '[^']+')`/);
        assert.ok(m, `${rel} names the in-script reader`);
        return m[1] ?? '';
    };
    const cmd = reader('references/init-install.md');
    assert.match(cmd, /readFileSync\("<file>","utf8"\)/, 'the file is read inside the script');
    assert.match(fs.readFileSync(path.join(PLUGIN_DIR, 'references/init-install.md'), 'utf8').replace(/\s*\n\s*/g, ' '), /never as an argument or through `cat`: the secret guard refuses a credential file named as a command word on hosts it cannot mask/, 'init says why');
    // configure: the one call, the script opens the files, and the body says why no file is named
    const configure = cmdBody('configure').replace(/\s*\n\s*/g, ' ');
    const showCall = 'node "$TMP/repo/scripts/permission-mode.js" show --root .';
    assert.ok(configure.includes(`\`${showCall}\``) || configure.includes(showCall), 'configure calls permission-mode.js show');
    assert.match(configure, /The script opens each file itself and prints no other value, since the secret guard refuses a credential file named as a command word on hosts it cannot mask/, 'configure says why');
    assert.ok(!/node -e/.test(configure), 'configure has no node -e read left');
    const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'setup-reader-')));
    const home = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'setup-reader-home-')));
    try {
        const token = 'sntrys_' + 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8S9t0';
        const f = path.join(dir, 'settings.json');
        const env = { ...process.env, CLAUDE_PROJECT_DIR: dir, HOME: home, USERPROFILE: home, CLAUDE_CONFIG_DIR: path.join(home, '.claude') };
        const transcript = (version: string) => { const p = path.join(home, `t-${version}.jsonl`); fs.writeFileSync(p, JSON.stringify({ type: 'user', entrypoint: 'cli', version }) + '\n'); return p; };
        const HOSTS: Record<string, Record<string, string>> = { 'above the floor': { transcript_path: transcript('2.1.322') }, 'an older Claude Code': { transcript_path: transcript('2.1.321') },
            Cursor: { cursor_version: '2.1.0', hook_event_name: 'preToolUse' } };
        const guard = (payload: Record<string, unknown>) => legacyBlock(spawnSync(process.execPath, [path.join(ROOT, 'stack', 'hooks', 'guard-secret-value.js')],
            { input: JSON.stringify({ session_id: 'suite', cwd: dir, ...payload }), encoding: 'utf8', env }));
        const before = (host: string, command: string) => guard({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, ...HOSTS[host] });
        const read = (host: string) => {
            const command = cmd.replace('<file>', 'settings.json');
            const g = before(host, command);
            assert.strictEqual(g.status, 0, `${host}: ${g.stderr}`);
            assert.ok(!/updatedInput/.test(String(g.stdout)), `${host}: nothing is rewritten`);
            const r = spawnSync('sh', ['-c', command], { cwd: dir, encoding: 'utf8' });
            // what the model gets: the run's output after the masker (above the floor), which has no value to mask here
            const after = guard({ hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command },
                tool_response: { stdout: r.stdout, stderr: r.stderr, interrupted: false, isImage: false, noOutputExpected: false } });
            const out = after.stdout ? JSON.parse(String(after.stdout)).hookSpecificOutput.updatedToolOutput.stdout : r.stdout;
            assert.ok(!`${out}${r.stderr}`.includes(token), `${host}: no credential value printed`);
            return out;
        };
        for (const host of Object.keys(HOSTS)) {
            // configure's call names no credential file as a command word, so no host refuses or rewrites it
            for (const call of ['node "$TMP/repo/scripts/permission-mode.js" show --root .', 'node "$TMP/repo/scripts/permission-mode.js" set --root . default']) {
                const g = before(host, call);
                assert.strictEqual(g.status, 0, `${host}: ${call}: ${g.stderr}`);
                assert.ok(!/updatedInput/.test(String(g.stdout)), `${host}: nothing is rewritten`);
            }
            fs.writeFileSync(f, JSON.stringify({ permissions: { defaultMode: 'acceptEdits' }, env: { SENTRY_ACCESS_TOKEN: token } }, null, 2));
            assert.strictEqual(read(host), 'acceptEdits\n', `${host}: a credential-bearing file still yields its mode`);
            fs.writeFileSync(f, JSON.stringify({ env: { SENTRY_ACCESS_TOKEN: token } }));
            assert.strictEqual(read(host), 'unset\n', `${host}: an absent key`);
            fs.writeFileSync(f, '{ not json');
            assert.strictEqual(read(host), 'unset\n', `${host}: an unreadable file`);
            fs.rmSync(f);
            assert.strictEqual(read(host), 'unset\n', `${host}: a missing file`);
        }
        // the old form names the file as a command word: refused where no masker runs, naming the presence read
        fs.writeFileSync(f, JSON.stringify({ permissions: { defaultMode: 'acceptEdits' }, env: { SENTRY_ACCESS_TOKEN: token } }, null, 2));
        for (const host of ['an older Claude Code', 'Cursor']) {
            const old = before(host, 'cat "settings.json" | node -e \'process.stdin.resume()\'');
            assert.strictEqual(old.status, 2, `${host}: the old stdin form`);
            assert.match(String(old.stderr), /--presence/, host);
        }
    } finally { for (const d of [dir, home]) fs.rmSync(d, { recursive: true, force: true }); }
});

// Audit 2026-10-20 C16 / C46: validate reset every pin unasked, cleaned up by a glob zsh aborted on, skipped six
// banners and a rotate ask; configure ran its installer before the placement ask its --scope-of flags come from;
// the protocol rode every message at 17.8k chars and a run picked its temp dir with `ls -dt` past the marker.
test('C16: validate applies with --keep-pins, cleans up by name, prints every banner and asks the rotate row', () => {
    const v = flat(cmdBody('validate'));
    assert.match(v, /run the printed `run:` line from the snapshot with `2>&1 \| tee "\$TMP\/install\.log"` after it/, 'the apply call is the plan\'s printed line (tests/apply-plan.test.mts: --keep-pins rides on it)');
    assert.match(v, /--installed-only \[--add '<line>'\]\.\.\. \[--drop '<line>'\]\.\.\. --keep-pins /, 'the apply call keeps pins');
    assert.match(v, /`--keep-pins` stays on it: a reconcile never resets a deliberate local model\/effort pin/);
    assert.match(v, /by name, `rm -rf "\$TMP" "\$MARK"` after the resolve block, never a glob/);
    assert.match(v, /a step with nothing to do prints its banner with ONE line saying why/);
    assert.match(v, /skips the ask only when it names THIS credential in THIS file/);
    assert.match(v, /--delta-out "\$TMP\/delta\.out" --keep-pins/, 'the plan call writes the delta to a file and keeps pins');
});

test('C46: configure runs its installer only after the placement ask, and names which in the narration line', () => {
    const c = flat(cmdBody('configure'));
    const pre = c.indexOf('**Before the call, the placement answer.**');
    assert.ok(pre > 0, 'the precondition is there');
    assert.ok(pre < c.indexOf('- **Any OS:** `node "$TMP/repo/scripts/install/alfred-code.js" update'), 'and it comes before the installer call');
    assert.match(c, /`placement: answered` \/ `placement: not asked - <why>`/);
});

test('C46: the protocol holds only what every run uses; the why and the rare branches live beside it', () => {
    const protocol = refBody('source-protocol');
    const notes = refBody('source-protocol-notes');
    assert.match(flat(protocol), /`source-protocol-notes\.md` for the why and the rare branches/);
    assert.match(flat(protocol), /The run dir comes from the newest `RESOLVED` \/ `REUSING` line of this run, and from nowhere else\*\* - never an `ls -dt`/);
    assert.match(flat(protocol), /by name, never a glob/);
    for (const branch of ['## Fallbacks - no cache, or the download fails', 'A same-version re-release', 'Old version dirs in the cache'])
        assert.ok(notes.includes(branch) && !protocol.includes(branch), `${branch} is a notes-only branch`);
    assert.doesNotMatch(notes, /```bash/, 'no runnable block moves to the notes - the tests run the protocol\'s own');
});

// Audit 2026-10-20 C15: a 72.5k-char update body loaded whole before its model gate, so a refused run carried it on
// every later message and the re-run carried it twice (5e550109 ~410k, 5e550115 ~237k); its respell diff was approved
// three times unseen (5e550128); a TRUNCATED compare was never named (5e550133); and '~10k' was 50-70% low (5e550115).
// The residual: a refused run still carried the 35.7k-char body (~9k tokens); update.md is a router now (6.8k body chars
// measured), and each step reference rides a Bash call the run already makes, so it must fit the Bash tool's output
// cap with headroom (a 30,382-byte protocol copy spilled past it, see PROTOCOL_CAP).
const UPDATE_ROUTER_CAP = 10000;
const UPDATE_REF_CAP = 24000;
test(`C15: update is a ${UPDATE_ROUTER_CAP}-char router that opens on its model gate; its steps ride calls the run makes anyway`, () => {
    const router = cmdBody('update');
    assert.ok(router.length <= UPDATE_ROUTER_CAP, `update.md is ${router.length} chars, over ${UPDATE_ROUTER_CAP} - a refused run carries all of it; move a step to update-walk.md or update-close.md`);
    for (const ref of ['update-walk', 'update-close'])
    {
        const text = refBody(ref);
        assert.ok(text.length <= UPDATE_REF_CAP, `${ref}.md is ${text.length} chars, over ${UPDATE_REF_CAP} - its cat would spill past the Bash output cap`);
    }
    const flatRouter = flat(router);
    assert.ok(flatRouter.indexOf('## The run') > flatRouter.indexOf('**When the gate stops the run'), 'the call order comes after the gate');
    assert.match(flatRouter, /two calls, each with no chain[^`]*first `node "\$TMP\/repo\/scripts\/install\/stamp\.js" state \.`, then `cat "\$\{CLAUDE_PLUGIN_ROOT\}\/setup-plugin\/references\/update-walk\.md"`/, 'the stamp read and the walk read are two calls, so each passes the run-dir gate');
    assert.doesNotMatch(flatRouter, /state \. ; cat/, 'no call chains the stamp read with a plugin-root cat');
    assert.match(flatRouter, /step 3's `--log` call as `update-walk\.md` writes it, which also reads `update-close\.md` from `\$TMP\/repo`/, 'the close rides the --log call, read from the run dir');
    // The `?` is quoted: unquoted it is a glob in zsh.
    assert.match(refBody('update-walk'), /--running <RESOLVED's running=, else '\?'> ; cat "\$TMP\/repo\/setup-plugin\/references\/update-close\.md"/, 'the walk\'s --log call reads the close');
    const body = updateBody();
    const afterTitle = body.slice(body.indexOf('# Update Alfred Code'));
    assert.match(afterTitle, /^# Update Alfred Code[^\n]*\n\n## 0\. Where to run it\n\n\*\*The model gate comes first - before any tool call and before reading further\.\*\*/, 'the gate is the body\'s first section');
    assert.match(flat(body), /\*\*When the gate stops the run, that line is the turn: no tool call, nothing below is read or summarised, and the turn ends on it\.\*\*/);
    assert.doesNotMatch(body, /~10k|near 10k/, 'no unmeasured walk-size claim');
    assert.match(flat(body), /measured at ~15-17k tokens of tool results in two audited runs/);
    assert.match(body, /node "\$TMP\/repo\/scripts\/update-preflight\.js" --snapshot "\$TMP\/repo" --root \. ; node "\$TMP\/repo\/scripts\/install\/release-notes\.js" --root \./, 'the release notes come from the script, in the preflight call');
    for (const [ref, read] of [['update-slow-path', /`update-slow-path\.md`/], ['update-history', /update-history\.md/]] satisfies [string, RegExp][])
    {
        assert.ok(fs.existsSync(path.join(PLUGIN_DIR, 'references', `${ref}.md`)), `${ref}.md exists`);
        assert.match(body, read, `update.md names ${ref}.md`);
    }
    assert.doesNotMatch(body, /\*\*Renamed in 2\.\d\.\d\.\*\*/, 'the release history left the body');
    // every heading of the history file is one the release-notes script reads
    const history = refBody('update-history');
    const headings = history.match(/^## .*$/gm);
    assert.ok(headings, 'the history file has headings');
    for (const h of headings) assert.match(h, /^## (?:(?:in|after) \d+\.\d+\.\d+|table) - /, `a heading release-notes.js cannot place: ${h}`);
});

test('C15: the re-spell diff is printed as reply text before its ask, and the ask says so without pointing above', () => {
    const body = updateBody();
    const six = body.slice(body.indexOf('## 6. Reconcile'), body.indexOf('## 7. Post-check'));
    const show = six.indexOf('**Show the diff as reply TEXT**');
    assert.ok(show > six.indexOf('**Print the plan:**') && show < six.indexOf('```ask'), 'print, show, then ask');
    const ask = askLines(six)[0];
    assert.ok(ask, 'the re-spell carries an ask template');
    assert.ok(ask[0] !== undefined, 'the ask template carries its question');
    assert.doesNotMatch(ask[0], /above/, 'the question points at no diff above');
    assert.match(ask[0], /The diff is in the message before this question/);
});

test('C15: a TRUNCATED compare is named at step 2 and routes the reconcile to configure in step 7', () => {
    const body = flat(updateBody());
    assert.match(body, /1\. \*\*Name the compare signal\*\*/);
    assert.match(body, /\*\*COMPARE\*\* - the signal step 2 named, one line: [^.]*on `TRUNCATED`: 'the compare was capped at 300 files - run \/alfred-code:configure to reconcile what it may have missed', with configure on the suggestion card/);
});

// Audit 2026-10-20 C21 (5e550108): configure's post-check prescribed content but no shape, so the answer-length cap
// held it as a long answer; a table plus fixed labels is the shape the cap leaves alone.
test('C21: configure reports in a fixed shape - one table, then labelled lines', () => {
    const c = cmdBody('configure');
    const post = c.slice(c.indexOf('## Post-check'), c.indexOf('**Git hygiene'));
    assert.match(post, /\| category \| refreshed \| added \| dropped \| kept \(orphan or required\) \|/);
    for (const label of ['AGENTS.md:', 'Deferred by you:', 'Warnings:', 'Restart:']) assert.ok(post.includes(`\`${label}\``), label);
});

// Review 2026-10-23: an unattended update never writes over the user's AGENTS.md answer - ask-local's Recommended option
// does, so that verdict takes the option that changes nothing.
test('update-walk: unattended, ask-local keeps the AGENTS.md answer instead of the Recommended option', () =>
{
    const body = flat(fs.readFileSync(path.join(PLUGIN_DIR, 'references', 'update-walk.md'), 'utf8'));
    assert.match(body, /Unattended, take the Recommended option.*except on `update=ask-local`, which takes 'Keep the AGENTS\.md answer'/);
});

// Workspace layering (spec section 3): each new stop is a template whose Recommended option is listed first - lint 61
// holds the counts and the mark; these hold the option each one recommends.
const firstOption = (text: string, question: string): string | null =>
{
    const m = text.match(new RegExp(`^[ \\t]*\`\`\`ask[ \\t]*\\n[ \\t]*${question}[^\\n]*\\n[ \\t]*- '([^\\n]*?)' - `, 'm'));
    return m ? (m[1] ?? null) : null;
};
test('setup-plugin: every new ask is a template with one Recommended option, listed first', () =>
{
    const walk = refBody('update-walk');
    assert.strictEqual(firstOption(walk, '<the case\'s question above>'), '<the first ask: label up to its mark> (Recommended)');
    assert.strictEqual(firstOption(walk, 'Load CLAUDE\\.md and AGENTS\\.md both'), 'Load both (Recommended)');
    const cascade = refBody('update-workspace');
    assert.strictEqual(firstOption(cascade, 'Update the <n> project\\(s\\) below this one as well\\? <each project: its rel and its asks'), 'Yes, their questions the recommended way (Recommended)');
    assert.strictEqual(firstOption(cascade, 'Update the <n> project\\(s\\) below this one as well\\? <each project\'s rel>'), 'Yes, update them too (Recommended)');
    assert.strictEqual(firstOption(cascade, '<rel> joined this workspace as a child'), 'Ignore the <k> suggested (Recommended)');
    assert.strictEqual(firstOption(cascade, 'Join these installed projects'), null, 'the join ask is gone');
    assert.strictEqual(firstOption(refBody('init-bootstrap'), 'Load CLAUDE\\.md and AGENTS\\.md both'), 'Load both (Recommended)');
    // U01 of the 2026-11-03 usage audit: the auto-update ask rides step 4's call, and each answer is one script call.
    const boot = refBody('init-bootstrap');
    assert.strictEqual(firstOption(boot, 'Let Claude Code keep the stack up to date by itself\\?'), 'Turn it on (Recommended)');
    assert.match(boot, /On step 2's `auto-update: ask` line, the same call carries one more question/);
    assert.match(boot, /'Turn it on' runs `node "\$TMP\/repo\/scripts\/install\/marketplace-autoupdate\.js" --apply --root \.` and 'Leave it off' the\s+same with `--decline`/);
    const child = refBody('init-child');
    assert.strictEqual(firstOption(child, 'Where should the stack\'s plugins be enabled in this child'), 'local (Recommended)');
    assert.strictEqual(firstOption(child, 'Ignore these machine-local paths in this clone'), '.git/info/exclude (Recommended)');
    // the child text is read only on the role ask's Child answer, so a standalone install carries none of it
    assert.ok(!/cat "(?:\$\{CLAUDE_PLUGIN_ROOT\}|\$TMP\/repo)\/setup-plugin\/references\/init-child\.md"/.test(refBody('init-install')), 'init-install reads init-child.md unasked');
    assert.match(flat(refBody('init-role')), /\*\*Child of `<rel>`\*\* - read `\$TMP\/repo\/setup-plugin\/references\/init-child\.md` now/);
});

test('init-child: the local-scope hygiene lines come from git-hygiene.js --local-child, read and applied (AC8)', () =>
{
    const child = refBody('init-child');
    const hy = child.slice(child.indexOf('## Git hygiene at `local` scope'));
    assert.match(hy, /`node "\$TMP\/repo\/scripts\/git-hygiene\.js" --root \. --local-child`/);
    assert.match(hy, /`node "\$TMP\/repo\/scripts\/git-hygiene\.js" --root \. --local-child --apply exclude\|gitignore`/);
    assert.match(hy, /\.prettierignore/);
    assert.match(hy, /no `!\.claude\/AGENTS\.md` re-include/);
});

// git-hygiene.js --apply prints `refused <file> (<why>)` and exits 1 where it would write through a link: every walk that applies an answer names that line.
test('every walk that runs git-hygiene --apply reports a refused line verbatim, says nothing was written and names the fix as a statement', () =>
{
    const walks: [string, string][] = [['update-close', refBody('update-close')], ['configure', cmdBody('configure')], ['update-workspace', refBody('update-workspace')], ['init-install', refBody('init-install')], ['init-child', refBody('init-child')]];
    for (const [name, text] of walks)
    {
        const at = flat(text).indexOf('--apply');
        assert.ok(at > -1, `${name} applies an answer`);
        const from = flat(text).slice(at);
        assert.match(from, /`refused <file> \(<why>\)` line \(exit 1\)[^.]{0,20}nothing was written[^.]*verbatim/, name);
        // The fix is a statement: no question is asked, since no ask template or unattended rule stands behind one.
        assert.match(from, /fix: (make the file )?a regular writable file, or (pick )?the other home (in `\/alfred-code:configure`|with this command)/i, name);
        assert.doesNotMatch(from, /offer the other home/, name);
    }
});

// The two walks that write `.claude/*` by hand set the order: the hand write comes after the apply's `applied` or `current` line, and a `refused` line skips it.
test('init-install and init-child write .claude/* only after an applied or current line, and a refused line skips the hand write', () =>
{
    for (const [name, text] of [['init-install', refBody('init-install')], ['init-child', refBody('init-child')]] as const)
    {
        const flatText = flat(text);
        const apply = flatText.indexOf('git-hygiene.js" --root . --apply') > -1 ? flatText.indexOf('git-hygiene.js" --root . --apply') : flatText.indexOf('git-hygiene.js" --root . --local-child --apply');
        assert.ok(apply > -1, `${name} runs the apply`);
        const order = /after (?:its|that call's) `applied` or `current` line/.exec(flatText.slice(apply));
        assert.ok(order, `${name} writes \`.claude/*\` after the apply's applied or current line`);
        assert.match(flatText.slice(apply), /`refused <file> \(<why>\)` line \(exit 1\)[^.]*nothing was written and skips the hand write/, `${name}: refused skips the hand write, said in the same sentence as nothing was written`);
        // With no line offered the apply does not run, or prints `none`: `.claude/*` is still written, so the order never leaves it out.
        assert.match(flatText, /where the apply ran|[Ww]ith no offered line, or a `none` result, skip the call and still write `\.claude\/\*`/, `${name}: the no-apply and none case still writes .claude/*`);
    }
});

// R063 (burn-down 2026-11-04): in a linked child, a 'no' to an offer the parent holds passed nothing, and the parent's
// set added it back. The walk turns it into a --drop, which the installer records as the child's ignore line.
test('R063: the new-items ask names a parent-held offer and a no to it becomes a --drop', () =>
{
    const walk = flat(refBody('update-walk'));
    assert.match(walk, /and one not taken becomes one `--drop "<category> <name>"` too, recorded as this project's ignore line/);
    assert.match(walk, /'held by the parent - a no ignores it here'/);
    assert.match(walk, /A `parent-held` offer is marked `take` - it arrives from the parent either way/);
});

// R066 (burn-down 2026-11-04): the parent read gated on the read-back's exit code alone, so one that exited 0 while
// reporting failures marked `from root` rows the install then never inherited.
test('R066: both parent reads check the read-back before the walk marks a row from root', () =>
{
    const CHECK = /--plan-out "\$TMP\/parent\.json" > "\$TMP\/parent\.out" 2>&1\) && node "\$TMP\/repo\/scripts\/stack-select\.js" --inherited-check "\$TMP\/parent\.json" ; echo "parent-read: \$\?"/;
    assert.match(flat(refBody('init-child')), CHECK);
    assert.match(flat(cmdBody('configure')), CHECK);
    assert.match(flat(refBody('init-child')), /paste its `!! inherited:` line when it printed one/);
});

test('update-workspace.md is cat only behind a workspace line', () =>
{
    const walk = flat(refBody('update-walk'));
    const cats = walk.match(/[^;]*cat "\$TMP\/plan\.txt" "\$TMP\/repo\/setup-plugin\/references\/update-workspace\.md"/g) || [];
    assert.strictEqual(cats.length, 1, 'one read of update-workspace.md, in step 2\'s call');
    assert.match(cats[0], /^ grep -E '\^workspace-plan: \(\[2-9\]\|\[0-9\]\{2,\}\) \|\^set-aside: \|\^gone: \|\^rescan: \|\^nested: \|\^!! legacy install: ' "\$TMP\/plan\.txt" && cat /, 'only behind a second project, a set-aside row, a gone child, a rescan row, a nested row or a legacy folder');
    assert.match(walk, /node "\$TMP\/repo\/scripts\/workspace\.js" plan --root \. --rescan --source "\$TMP\/repo" > "\$TMP\/plan\.txt" ;/);
});

test('validate at a workspace root carries its reconcile to the joined children instead of reaching none of them', () =>
{
    const walk = flat(cmdBody('validate'));
    const cats = walk.match(/[^;]*cat "\$TMP\/plan\.txt" "\$TMP\/repo\/setup-plugin\/references\/validate-workspace\.md"/g) || [];
    assert.strictEqual(cats.length, 1, 'one read of validate-workspace.md, in step 10');
    assert.match(cats[0], /^ grep -E '\^workspace-plan: \(\[2-9\]\|\[0-9\]\{2,\}\) \|\^set-aside: ' "\$TMP\/plan\.txt" && cat /, 'only behind a second project or a set-aside row');
    assert.match(walk, /node "\$TMP\/repo\/scripts\/workspace\.js" plan --root \. --rescan --source "\$TMP\/repo" > "\$TMP\/plan\.txt" ;/);
    assert.ok(walk.indexOf('validate-workspace.md') < walk.indexOf('## 11. Post-check'), 'the children are carried before the post-check');

    const ref = flat(refBody('validate-workspace'));
    assert.match(ref, /--redundant --ignored-in <rel> --installed "\$TMP\/parent\.json" --found "\$TMP\/found-<n>\.json"/, 'the fit check reads the set this run just wrote');
    assert.match(ref, /node "\$TMP\/repo\/scripts\/workspace\.js" cascade --root \. --source "\$TMP\/repo" --answers "\$TMP\/answers\.json"/);
    assert.match(ref, /workspace\.js" answer --file "\$TMP\/answers\.json" --hold/, 'only this project is a hold, never a skipped call');
    assert.match(ref, /nobody answers a fit ask .* take 'Keep everything inherited'/, 'an unanswered run never ignores what a child may own');
    assert.match(ref, /validate joins no project/);
    assert.match(ref, /Paste the plan's table in your message verbatim, its `total:` line included/, 'the layer-table gate proves the plan by its total line');
    assert.match(ref, /`\/alfred-code:validate` in `<rel>` - this run checked only what `<rel>` inherits, not its own picks/, 'the close says what was not checked');
});

test('a fit check with nothing to ignore still prints the word the layer-table gate proves a --redundant call by', () =>
{
    const gate = layerTableGate();
    const proofSource = /const AUDIT_PROOF = \/(.+)\/;/.exec(gate)?.[1];
    assert.ok(proofSource, 'the gate defines AUDIT_PROOF');
    const proof = new RegExp(proofSource);
    for (const name of ['validate-workspace', 'update-workspace'])
    {
        const ref = flat(refBody(name));
        assert.match(ref, /one row per line with the state word `REDUNDANT`/, `${name}: each child's lines are shown with the proof word`);
        const none = [...ref.matchAll(/`(<rel>: no REDUNDANT row[^`]*)`/g)].map((m) => m[1] ?? '');
        assert.ok(none.length >= 1, `${name}: a child with no line still says so`);
        for (const line of none) assert.match(line, proof, `${name}: '${line}' carries the gate's proof word`);
    }
});

test('the stack\'s auto-run answers no ask of the plugin\'s own walks: no walk file counts it as nobody answering (3.14.1)', () =>
{
    const files = fs.readdirSync(path.join(PLUGIN_DIR, 'commands')).filter((f) => f.endsWith('.md')).map((f) => cmdBody(f.slice(0, -3)))
        .concat(fs.readdirSync(path.join(PLUGIN_DIR, 'references')).filter((f) => f.endsWith('.md') && f !== 'update-history.md').map((f) => refBody(f.slice(0, -3))));
    for (const text of files.map(flat))
    {
        assert.doesNotMatch(text, /nobody answers[^.]*auto-run/i);
        assert.doesNotMatch(text, /takes the Recommended options \(auto-run\)/);
    }
    assert.match(flat(refBody('validate-workspace')), /The stack's auto-run answers no ask of this walk: each goes to the user/);
});

test('update offers to remove an install nested in the same repository: one ask per nested row, a removal that never joins or counts it', () =>
{
    const workspace = refBody('update-workspace');
    const flatWorkspace = flat(workspace);
    const asks = askLines(workspace).filter((b) => /holds an install of its own inside this repository/.test(b[0] ?? ''));
    assert.strictEqual(asks.length, 1, 'one nested-install ask template');
    assert.deepStrictEqual((asks[0] ?? []).slice(1).map((l) => (/^- '(.*)' - /.exec(l) || [])[1]), ['Remove the nested install (Recommended)', 'Keep it']);
    assert.match(flatWorkspace, /## Installs nested in this repository - on `nested:` rows/);
    assert.match(flatWorkspace, /- `nested: <rel>` - an install inside this repository[\s\S]*?never joined, never counted as a project below/);
    assert.match(flatWorkspace, /node "\$TMP\/repo\/scripts\/workspace\.js" remove-nested --root \. --path <rel>/);
    assert.match(flatWorkspace, /once the answers are applied and before the installer call/);
    assert.match(flatWorkspace, /Whenever nobody answers this ask - `unattended: on` or no ask tool - take 'Keep it', never 'Remove the nested install': an unanswered run never removes what a project may own/);
    assert.match(flatWorkspace, /A joined child whose `\.git` is gone is one too: it prints only as `nested:`, never as a `project:` row, and the cascade counts it `nested`[^.]*and never runs the installer there/);
    const slow = flat(refBody('update-slow-path'));
    assert.match(slow, /with a `rescan:` row run `update-workspace\.md`'s joins first, and with a `nested:` row answered 'Remove the nested install' its removal, as step 3 does; then run the installer/);
    assert.match(slow, /The joins and a `nested:` removal ran before the installer call above/);
    assert.match(flat(refBody('update-walk')), /With a `nested:` row answered 'Remove the nested install', run its removal first too/);
    assert.match(flat(refBody('update-close')), /\*\*NESTED\*\* - read only when step 2 had a `nested:` row: each `remove-nested:` line its removal printed, verbatim/);
    assert.match(flat(refBody('update-history')), /## after 3\.13\.0 - update offers to remove an install nested in the same repository/);
});

test('the plan and the cascade calls carry the 10-minute budget, and a cascade that outruns it is waited for, never re-run', () =>
{
    const walk = flat(refBody('update-walk'));
    assert.match(walk, /Pass `timeout: 600000` to this call: `plan` reads each parent back/, 'step 2 gives the plan call the budget its read-backs need');
    const cascade = flat(refBody('update-workspace'));
    assert.match(cascade, /ONE call with `timeout: 600000`/);
    assert.match(cascade, /A cascade that outruns it comes back BACKGROUNDED and keeps running: never start it again \(two cascades would update the same children at once\)\. Wait for its completion notice, then go on/);
    const close = flat(refBody('update-close'));
    assert.match(close, /A `cascade\.txt` with no `cascade: done` line is a cascade still running: wait for its completion notice and read it again/);
});

// T16 W4.3: after the cascade, each updated child's git hygiene is asked, four questions to an AskUserQuestion call.
test('update-workspace.md asks each updated child\'s git hygiene after the cascade, four questions a call', () =>
{
    const text = refBody('update-workspace');
    const at = text.indexOf('## The cascade - after this project\'s own installer run');
    const hygiene = text.indexOf('## Git hygiene of the updated children');
    assert.ok(at > -1 && hygiene > at, 'the hygiene step comes after the cascade');
    const step = flat(text.slice(hygiene));
    assert.match(step, /For each child whose `cascade: <rel>` line in `\$TMP\/cascade\.txt` is `updated`, in cascade order: `node "\$TMP\/repo\/scripts\/git-hygiene\.js" --root "\.\/<rel>"`/);
    assert.match(step, /A `git-hygiene: offer <root>\/<TAB><why>` line is one question for that child\..*Four questions go in one AskUserQuestion call, and more children take more calls \(six offers: two calls, 4 then 2\)/);
    assert.match(step, /The ask goes to the user: auto-run never answers it\. Where nobody can answer \(`unattended: on` or no ask tool\), take the Recommended option and log it/);
    assert.match(step, /--apply gitignore --root "\.\/<rel>"/);
    assert.match(step, /\.git\/info\/exclude/);
    assert.ok(!/git-hygiene\.js" --root \./.test(text.slice(hygiene)), 'the step names a child, never this project (the close does that)');
    assert.ok(!/git-hygiene/.test(text.slice(0, at)), 'no hygiene call before the cascade');
});

test('validate and configure never offer a seed:false row', () =>
{
    // A `no-seed` row (set only in the launch environment or by hand, `ALFRED_CODE_WORKSPACE`) is no row of either view.
    const noSeed = { rows: [{ key: 'ALFRED_CODE_WORKSPACE', state: 'no-seed', detail: '', value: '1', source: 'default', ridesWith: '-', what: 'workspace layering', fix: '1' } satisfies EnvRow], notes: [] };
    assert.strictEqual(validateView(noSeed), 'environment: nothing to reconcile\ntotal: 0 environment\n');
    assert.ok(!configureView(noSeed).includes('ALFRED_CODE_WORKSPACE'), 'configure neither asks nor reports it');
    for (const name of ['configure', 'validate']) assert.ok(flat(cmdBody(name)).includes('--migrations "$TMP/repo/meta/migrations.json" --for ' + name), `${name} reads its rows through the view`);
});

// The user's ask of 2026-10-28: update asks whether the projects joined below update too; 'only this project' holds them.
test('update asks whether the children update too, and \'only this project\' runs the hold call instead of the cascade', () =>
{
    const cascade = refBody('update-workspace');
    for (const q of ['<each project: its rel and its asks', '<each project\'s rel>'])
    {
        const block = cascade.slice(cascade.indexOf(`as well? ${q}`)).split('```')[0];
        assert.match(block ?? '', /\n- 'No, only this project' - nothing below runs; each keeps its own copies and settings until it is updated\n$/, `the last option holds the children (${q})`);
    }
    const flatCascade = flat(cascade);
    assert.match(flatCascade, /a plan whose only rows below are `gone:` asks nothing and runs the cascade, which only removes their lines/);
    // Review 2026-10-28: the No is written at the ask, and the cascade call is ONE line on either answer.
    assert.match(flatCascade, /On 'No, only this project', record it now, in step 2, and write no child's answers: ```bash node "\$TMP\/repo\/scripts\/workspace\.js" answer --file "\$TMP\/answers\.json" --hold ```/);
    assert.strictEqual((cascade.match(/workspace\.js" cascade /g) || []).length, 1, 'one cascade call, the same on either answer');
    assert.ok(!/cascade --root \. --hold/.test(cascade), 'no second call for the hold');
    assert.match(flatCascade, /on 'No, only this project' no child's root: nothing below is written/, 'a held child gets no account-instructions write');
    assert.ok(!/'Answer each project|'Leave them all'/.test(cascade), 'the children\'s own asks are options of the one scope question now');
    const close = flat(refBody('update-close'));
    assert.match(close, /`updated` \/ `unchanged` \/ `failed` \/ `skipped` \/ `gone` \/ `held` \/ `gone-kept`/);
    // Minors of the 2026-10-28 review: a held row did not move, a gone-kept row is only its line, and a row step 2 never
    // printed has no version.
    assert.match(close, /for a `held` row the stamped version alone \(the left side of its `version=` field\), and `-` for a project step 2's plan printed no row for, a `gone` or a newly joined one;/);
    assert.match(close, /A `gone-kept` row is a folder that no longer holds an install: its line stays in this project's file until a cascade runs\./);
    // A side note of 2026-10-28: a hold leaves the folders below as they are, but a core installed for the whole account
    // moves for every project - the ask, the close and the release notes say so instead of 'as it is'.
    assert.match(flat(cascade), /A held child is not frozen whole: its folder is left as it is, but a core plugin installed for the whole account moves for every project, so its sessions run the new hooks and agents beside its older copies until its own update\./);
    assert.match(close, /updates the held projects' - and, where the core is installed for the whole account, that a held project already runs its new hooks and agents beside its older copies\./);
    const notes = flat(refBody('update-history'));
    assert.ok(!/leaves every project below as it is/.test(notes), 'the notes no longer say a hold freezes everything');
    assert.match(notes, /Where the core plugin is installed for your whole account, it still moves for every project/);
    assert.ok(!/The scope ask and the join ask go in one call/.test(flatCascade), 'no join ask rides beside the scope ask');
    assert.ok(!/joined below this one as well/.test(cascade), 'a rescan row is not joined yet');
    assert.match(close, /Any `held` row puts ONE line on the follow-ups card: '`\/alfred-code:update` here again, answering yes, updates the held projects'/);
    assert.match(flat(refBody('update-walk')), /With `\$TMP\/plan\.txt` naming a child, or a `rescan:` row that joined, run `update-workspace\.md`'s cascade call now - the same call on either answer/);
    // Review 2026-10-28: the slow path ran no cascade at all - it now points at the same call before the close.
    assert.match(flat(refBody('update-slow-path')), /With `\$TMP\/plan\.txt` naming a child, or a `rescan:` row that joined, run `update-workspace\.md`'s cascade call now - the same call on either answer\. Then step 6 of `update-close\.md`\./);
    assert.match(flat(cmdBody('update')), /whether the projects joined below update too/);
});

// The user's ruling of 2026-11-19: every update looks below for installed projects, joins each one found with no ask,
// then checks it with validate's --redundant against what it now inherits and asks once per child with removals.
test('update rescans every time, joins each found project with no ask and asks once per child about its ignores', () =>
{
    const walk = flat(refBody('update-walk'));
    assert.match(walk, /workspace\.js" plan --root \. --rescan --source "\$TMP\/repo" > "\$TMP\/plan\.txt" ;/, 'the plan call always carries --rescan');
    assert.ok(!/Add `--rescan`/.test(walk), 'no longer something the user asks for');
    assert.match(walk, /Pass `timeout: 600000` to this call: `plan` reads each parent back/);
    const cascade = refBody('update-workspace');
    const flatCascade = flat(cascade);
    assert.ok(!/Join these installed projects|'Join as children|'Leave them standalone'|'Ignore them'/.test(cascade), 'no join ask');
    assert.match(flatCascade, /node "\$TMP\/repo\/scripts\/workspace\.js" join --root <rel> --answer join/);
    assert.match(flatCascade, /`\/alfred-code:configure` in that project \('Leave and become standalone'\) takes it out again/);
    assert.match(flatCascade, /It prints `workspace: parent <up> written\|kept`/);
    // the check: validate's own commands, the parent's set from the plan-out, the child's own scan
    assert.match(flatCascade, /--print-plan --plan-out "\$TMP\/parent\.json"/, 'the parent is read once, for every joined child');
    assert.match(flatCascade, /node "\$TMP\/repo\/scripts\/stack-select\.js" --inherited-check "\$TMP\/parent\.json"/);
    assert.strictEqual((flatCascade.match(/--print-plan --plan-out/g) || []).length, 1, 'one parent read');
    assert.ok(!/parent-<n>/.test(flatCascade), 'no parent file per child');
    assert.ok(!/<rel>\/<up>|a row below another/.test(flatCascade), 'the parent of a rescan row is always this project');
    assert.match(flatCascade, /scan-evidence\.js" --root <rel> --catalog "\$TMP\/repo\/meta\/evidence\.json" --out "\$TMP\/found-<n>\.json"/);
    assert.match(flatCascade, /stack-select\.js" --redundant --ignored-in <rel> --installed "\$TMP\/parent\.json" --found "\$TMP\/found-<n>\.json" --recs "\$TMP\/repo\/meta\/recommendations\.json" --graph "\$TMP\/repo\/meta\/stack-graph\.json" --stacks "<the child's stacks, csv>"/);
    assert.match(flatCascade, /cat "\$TMP\/repo\/setup-plugin\/references\/stack-detection\.md"/);
    assert.match(flatCascade, /no REDUNDANT row to offer - it keeps what it inherits, beside what it already ignores/);
    assert.ok(!/its fit is checked at its own next update/.test(flatCascade), 'it has no own next update to wait for');
    assert.match(flatCascade, /`\/alfred-code:validate` in that project offers the same check/);
    // the order: the joins after step 2's answers (this project's own role answer first) and before the installer call;
    // the fit check after this project's installer run and before the cascade
    const order = /The joins run after step 2's AskUserQuestion answers are applied - this project's own `role --answer` first - and before the installer call/;
    assert.match(flatCascade, order);
    assert.match(walk, order);
    assert.match(flatCascade, /The check runs after this project's own installer run \(step 3\) and before the cascade/);
    assert.match(flatCascade, /A join that prints `!!` is reported and skipped/);
    assert.match(flatCascade, /Whenever nobody answers this ask - `unattended: on` or no ask tool - take 'Keep everything inherited', never 'Ignore the <k> suggested': an unanswered run never drops what a project may own/);
    assert.match(flatCascade, /The cascade runs when the plan names a child or a `rescan:` row joined/);
    // the fit ask: three labels, the Recommended one first, one per joined child with a `redundant:` line
    const fitAsks = askLines(cascade).filter((b) => /joined this workspace as a child/.test(b[0] ?? ''));
    const labelsOf = (b: string[]) => b.slice(1).map((l) => (/^- '(.*)' - /.exec(l) || [])[1]);
    assert.strictEqual(fitAsks.length, 2, 'the fit ask for k >= 2 and its one-item variant');
    assert.deepStrictEqual(labelsOf(fitAsks[0] ?? []), ['Ignore the <k> suggested (Recommended)', 'Keep everything inherited', 'Pick']);
    assert.deepStrictEqual(labelsOf(fitAsks[1] ?? []), ['Ignore it (Recommended)', 'Keep it'], 'one item: no Pick');
    assert.match(flatCascade, /into groups of 2 to 4 options, never a group of 1: with a remainder of 1, the previous group gives one up \(17 items split 4, 4, 4, 3, 2\)/);
    assert.match(flatCascade, /at most four questions go in one AskUserQuestion call, and more groups take a call right after/);
    assert.match(flatCascade, /workspace\.js" ignore --root <rel> --add "<category> <name>"/);
    assert.match(flatCascade, /ONE per joined child that has at least one `redundant:` line/);
    assert.match(flatCascade, /A hold answer stops neither: each join and each ignore is still written/);
    // the unchanged asks stay
    assert.match(flatCascade, /'No, only this project' - nothing below runs/);
    assert.match(flatCascade, /answer --file "\$TMP\/answers\.json" --hold/);
    const close = flat(refBody('update-close'));
    assert.match(close, /each project joined or re-checked by this update and the ignores applied to it, one line each/);
    const notes = flat(refBody('update-history'));
    assert.match(notes, /## after 3\.13\.0 - update finds the projects below, joins them and suggests what each leaves out/);
});

// Review of 2026-11-19: the sweep's exclude line never reached the report - the post-install grep did not catch it.
test('the post-install grep catches the status sweep\'s exclude line and the close reports it', () =>
{
    assert.match(refBody('update-walk'), /\|session status:\|\\\.git\/info\/exclude: \|/, 'the one grep names both lines of the sweep');
    assert.match(flat(refBody('update-close')), /\*\*SESSION STATUS\*\* - every `session status:` and `\.git\/info\/exclude:` line the grep caught, verbatim/);
});

test('update-close reads the cascade rows and runs check-loads only when cascade.txt exists', () =>
{
    const close = flat(refBody('update-close'));
    assert.match(close, /only when `update-workspace\.md` ran the cascade or its hold call, which write `\$TMP\/cascade\.txt`: append `; cat "\$TMP\/cascade\.txt"`/, 'the rows are read only when the cascade ran, by a plain cat');
    assert.doesNotMatch(close, /\[ -f /, 'no test command the run-dir gate refuses');
    assert.match(close, /node "\$TMP\/repo\/scripts\/workspace\.js" check-loads --root <rel>/, 'check-loads per updated child');
    assert.match(close, /`updated` \/ `unchanged` \/ `failed` \/ `skipped` \/ `gone`/);
});

// ALFRED_CODE_MAXIMUM_RUN_AGENTS (2026-10-27): the AskUserQuestion tool takes four questions a call, so configure's
// environment step asks its rows in calls of at most four, as init's screen B does (init-env-more.md holds its second).
test('configure step 8 and init screen B ask the environment rows in calls of at most four', () => {
    assert.match(flat(cmdBody('configure')), /in calls of at most four questions, in catalog order/);
    const install = flat(fs.readFileSync(path.join(PLUGIN_DIR, 'references', 'init-install.md'), 'utf8'));
    assert.match(install, /in calls of at most four in catalog order - the rows past the first four in a second call, from `cat "\$TMP\/repo\/setup-plugin\/references\/init-env-more\.md"`/);
    const more = fs.readFileSync(path.join(PLUGIN_DIR, 'references', 'init-env-more.md'), 'utf8');
    assert.match(more, /^How many of a session's agents may run at once\?$/m);
});

// Workspace roles and variables (T16): the role asks at init and configure, the env steps through variables.js, and no
// body that still places a moved key in a settings env.
test('init reads init-role.md before screen A and its template marks the first option', () =>
{
    const install = refBody('init-install');
    const detect = install.indexOf('workspace.js" role --root . --when init');
    assert.ok(detect >= 0, 'the detection call runs workspace.js role --when init');
    const read = install.indexOf('init-role.md', detect);
    assert.ok(read > detect && read < install.indexOf('**Screen A'), 'init-role.md is read in the same call, before screen A');
    assert.doesNotMatch(install, /workspace\.js" parent --root/, 'the silent parent check is gone');
    const role = refBody('init-role');
    const blocks = askLines(role);
    assert.strictEqual(blocks.length, SETUP_ASK_TEMPLATES['setup-plugin/references/init-role.md']);
    assert.strictEqual(blocks.length, 1);
    assert.match((blocks[0] ?? [])[1] ?? '', /\(Recommended\)/);
    assert.ok((blocks[0] ?? []).slice(2).every((l) => !/\(Recommended\)/.test(l)), 'only the first option is marked');
    assert.match(role, /before screen A/i);
    assert.match(role, /workspace\.js" role --root \. --answer/);
    assert.match(role, /init-child\.md/);
    assert.match(refBody('init-child'), /workspace\.js" role --root \. --answer child/, 'a child joins through the role verb');
});

test('configure\'s Role templates list Keep (Recommended) first', () =>
{
    const body = cmdBody('configure');
    const blocks = askLines(body).filter((b) => /^This project's workspace role/.test(b[0] ?? ''));
    assert.strictEqual(blocks.length, 3, 'one template per role: standalone, root, child');
    for (const b of blocks) assert.match(b[1] ?? '', /^- 'Keep \(Recommended\)' - /, b[0]);
    const labels = blocks.map((b) => b.slice(1).map((l) => /^- '([^']*)'/.exec(l)?.[1]));
    assert.deepStrictEqual(labels, [
        ['Keep (Recommended)', 'Join <rel> (<name>)', 'Become a root'],
        ['Keep (Recommended)', 'Join <rel> (<name>)', 'Become standalone'],
        ['Keep (Recommended)', 'Leave and become standalone', 'Leave and become a root'],
    ], 'the labels are the ones workspace.js role prints');
    assert.match(body, /workspace\.js" role --root \. --answer/);
    assert.strictEqual(askLines(body).length, (SETUP_ASK_TEMPLATES['setup-plugin/commands/configure.md'] ?? 0) + (SETUP_ASK_TEMPLATES['setup-plugin/references/apply-selection.md'] ?? 0));
});

test('no body hand-merges a settings env: init and configure set the stack\'s values through variables.js set', () =>
{
    for (const [name, body] of [['init-install', refBody('init-install')], ['configure', cmdBody('configure')], ['validate', cmdBody('validate')]] satisfies [string, string][])
    {
        assert.match(body, /scripts\/variables\.js" set --root \./, `${name} names variables.js set`);
        assert.doesNotMatch(body, /a merge on the scope's settings(?: file|\.json) touching ONLY the chosen keys/, `${name} still hand-merges the env`);
    }
    assert.ok(cmdBody('status').includes(STATUS_CALL), 'status reads the values with their sources through status-tables (area 6, variables-env)');
    for (const name of ['configure', 'validate'])
        assert.ok(flat(cmdBody(name)).includes('node "$TMP/repo/scripts/variables.js" env --root . --catalog "$TMP/repo/meta/environment.json" --migrations "$TMP/repo/meta/migrations.json"'), `${name} step 8 reads the states from variables.js env`);
});

test('no body places a moved key in a settings env', () =>
{
    // a mode key's home IS the mode file's env (mode commands v2 stage 3), so it is no moved key here
    const moved = VARIABLE_KEYS.filter((k) => k !== 'ALFRED_CODE_WORKSPACE' && !MODE_KEYS.includes(k)).map((k) => new RegExp(`${k}(?![A-Z0-9_])`));
    const hits: string[] = [];
    const walk = (dir: string): void =>
    {
        for (const e of fs.readdirSync(dir, { withFileTypes: true }))
        {
            const p = path.join(dir, e.name);
            if (e.isDirectory()) walk(p);
            else if (e.name.endsWith('.md'))
                fs.readFileSync(p, 'utf8').split('\n').forEach((line, i) =>
                {
                    // A line naming the values file (variables.json, or the old variables file) describes the move itself (the history entry, the way back, a key's home).
                    if (moved.some((re) => re.test(line)) && /settings(\.local)?\.json|the settings file|settings env/.test(line) && /\benv\b/.test(line) && !/\.variables|variables\.json/.test(line))
                        hits.push(`${path.relative(ROOT, p)}:${i + 1}`);
                });
        }
    };
    for (const top of ['setup-plugin', 'stack']) walk(path.join(ROOT, top));
    assert.deepStrictEqual(hits, []);
});

test('the 3.0.0 history entry opens with the update-together contract and the way back', () =>
{
    const history = refBody('update-history');
    const at = history.indexOf('\n## in 3.0.0 - ');
    assert.ok(at >= 0, 'a section owed below 3.0.0');
    const next = history.indexOf('\n## ', at + 4);
    const entry = history.slice(at, next < 0 ? undefined : next);
    const first = entry.split('\n\n')[1];
    assert.match(first ?? '', /update together/i, 'its first paragraph is the team contract');
    assert.match(first ?? '', /2\.12\.0 or older reads none of them/);
    assert.match(entry, /settings\.json by hand/, 'the way back');
    for (const key of ['ALFRED_CODE_SCORER_LEVEL', 'ALFRED_CODE_DOCS_VERSIONING', 'ALFRED_CODE_MAXIMUM_RUN_AGENTS']) assert.ok(entry.includes(key), `${key} named`);
});

test('the capture-quality history entry tells an account-file override to be re-keyed by hand (spec 5.4)', () =>
{
    const history = refBody('update-history');
    const at = history.indexOf('\n## after 3.2.1 - the three quality captures become capture-quality');
    assert.ok(at >= 0, 'the capture-quality section');
    const next = history.indexOf('\n## ', at + 4);
    const entry = history.slice(at, next < 0 ? undefined : next).replace(/\s+/g, ' ');
    assert.match(entry, /`~\/\.claude\/settings\.json`/, 'the account file named');
    assert.match(entry, /by hand/, 'the re-key is the user\'s');
});

// validate's INVALID rows come from `variables.js env`, which judges each catalog row's `validate` shape in code, so a row
// whose shape names a `follow` word (the idle wait's `cache`, U16 of the 2026-11-03 usage audit) must pass there - else the
// value this release seeds lists as INVALID and its fix writes the hour count back.
test('validate: a catalog row\'s follow word passes the env script\'s shape check, and the body reads `invalid` from it', () => {
    const rows = JSON.parse(fs.readFileSync(new URL('../meta/environment.json', import.meta.url), 'utf8')).env.filter((r: { validate?: { follow?: string } }) => r.validate && r.validate.follow);
    assert.ok(rows.some((r: { key: string; validate: { follow: string } }) => r.key === 'ALFRED_CODE_FRESH_SESSION_AFTER_HOURS' && r.validate.follow === 'cache'), 'the idle wait follows the cache');
    for (const row of rows) assert.strictEqual(invalidReason(row.validate, row.validate.follow), null, `${row.key}: '${row.validate.follow}' is a valid value`);
    const invalid = { rows: [{ key: 'K', state: 'invalid', detail: 'expected 0 or 1', value: '2', source: 'own', ridesWith: '-', what: 'w', fix: '0' } satisfies EnvRow], notes: [] };
    assert.match(validateView(invalid), /\| K +\| INVALID \| 2 +\| K=0 +\| expected 0 or 1/, 'the validate view reads INVALID from the env state');
});

// A probe that fails or times out leaves no detected value, so the docs versioning row must offer nothing - never the catalog
// default, which step 10 would write over a project whose docs are kept out of git. Both states the script emits are handled by
// the two views of `variables.js env`, and the validate body keeps the rule for the row.
test('validate and configure: a failed or timed-out probe offers nothing, and INVALID reads its default from the catalog', () => {
    for (const detail of ['probe failed - exit 3', 'probe timed out']) {
        const probe = { rows: [{ key: 'ALFRED_CODE_DOCS_VERSIONING', state: 'invalid', detail, value: 'git', source: 'default', ridesWith: '-', what: 'versioning', fix: 'git' } satisfies EnvRow], notes: [] };
        assert.match(validateView(probe), new RegExp(`\\| MISSING \\| - +\\| - +\\| not set - ${detail} - no value offered`), `validate offers no value on '${detail}'`);
        assert.ok(!validateView(probe).includes('ALFRED_CODE_DOCS_VERSIONING=git'), 'never the catalog default');
        assert.match(configureView(probe), new RegExp(`ALFRED_CODE_DOCS_VERSIONING +\\| ${detail} - nothing offered`), `configure offers nothing on '${detail}'`);
        assert.match(configureView(probe), /^asks: 0 /m, 'and asks nothing');
    }
    const invalid = { rows: [{ key: 'K', state: 'invalid', detail: 'expected 0 or 1', value: '2', source: 'own', ridesWith: '-', what: 'w', fix: '0' } satisfies EnvRow], notes: [] };
    assert.ok(validateView(invalid).includes('K=0'), 'an INVALID row\'s fix is the catalog default, read by the script');
    for (const name of ['validate', 'configure']) {
        const text = flat(cmdBody(name));
        assert.match(text, /`probe failed - <why>` or `probe timed out`[^.]*read that probe's `mode:` line yourself, and where it gives none, (say why|show the row with the reason) and offer (no value|nothing for that row)/, `${name} keeps the failed-probe fallback`);
    }
    for (const name of ['validate', 'configure']) assert.match(flat(cmdBody(name)), /Where its `mode:` line gives a value, name that value (in your reply )?beside the reason: this walk writes nothing for the row/, `${name} routes a probe's mode value nowhere but the reply`);
    assert.match(flat(cmdBody('validate')), /`accept` reads `add <entry> to <into>, then drop`, and its `reason` names `fold <into>=<entry>`/, 'validate names the cell that carries the fold');
    assert.match(flat(cmdBody('validate')), /a `secret: <key> - set \(N chars\)` or `secret: <key> - absent` line per credential-shaped key/, 'validate lists the secret lines');
    assert.match(flat(cmdBody('validate')), /never an INVALID fix and never takes the catalog default/, 'validate keeps the probe row out of the INVALID fix');
    assert.match(flat(cmdBody('validate')), /never the catalog's `git`/, 'validate keeps the probe rule');
    assert.match(flat(cmdBody('validate')), /A stack entry enabled at a broader scope is switched off for this scope alone\. A narrower-scope or managed row is named, never switched/, 'validate says what the report does with a broader-scope entry');
    assert.match(flat(cmdBody('configure')), /node "\$TMP\/repo\/scripts\/variables\.js" show --root \./, 'configure keeps the show call a hand comparison may use');
});

// variables.js set refuses a mode key and drops the whole call, so validate reports each `mode` row as a mode with its
// command in step 8 (the view prints it), and where step 10 builds the one set call names the ten MODE keys and keeps each out of it (configure.md does the same).
test('validate: the ten mode keys are reported as modes with their command and kept out of the variables.js set call', () => {
    const body = cmdBody('validate');
    const step8 = flat((/## 8\. Environment[\s\S]*?\n## 9\./.exec(body) ?? [])[0] ?? '');
    const step10 = flat((/## 10\. Apply[\s\S]*?apply-plan\.js/.exec(body) ?? [])[0] ?? '');
    for (const key of MODE_KEYS) assert.ok(step10.includes(`\`${key}\``), `step 10 names ${key}`);
    assert.match(step10, /mode key[^.]*(is|are) (reported|a mode)/i, 'step 10 reports them as modes');
    const modes = MODE_KEYS.map((key) => ({ key, state: 'mode', detail: `/alfred-code:mode:${/GUARD_LEVEL/.test(key) ? 'guard-level' : /AUTO_COMPACT/.test(key) ? 'auto-compact' : /AUTO_RUN/.test(key) ? 'auto-run' : 'scoring'}`, value: '1', source: 'own', ridesWith: '-', what: 'w' }) satisfies EnvRow);
    const printed = validateView({ rows: [{ key: 'K', state: 'introduced', detail: '', value: '1', source: 'default', ridesWith: '-', what: 'w', fix: '1' }, ...modes], notes: [] });
    for (const key of MODE_KEYS) assert.match(printed, new RegExp(`^mode: ${key} = 1 - `, 'm'), `the view reports ${key} as a mode`);
    for (const command of ['/alfred-code:mode:auto-run on [present|away]|off', '/alfred-code:mode:auto-compact on|off', '/alfred-code:mode:scoring on|off [level] [level [stall] | stall <n> | rounds <n> | <n>]', '/alfred-code:mode:guard-level high|medium|low'])
        assert.ok(printed.includes(command), `the view names ${command}`);
    assert.match(step8, /`variables\.js set` refuses a mode key, and one refused key drops the whole call/, 'step 8 says one refused key drops the call');
    assert.match(step10, /never in that `variables\.js set`/, 'step 10 keeps every mode key out of the set call');
});

test('validate step 10: a RETIRED key that folds adds its entry to the into csv before the key is dropped', () => {
    const step10 = flat((/## 10\. Apply[\s\S]*?apply-plan\.js/.exec(cmdBody('validate')) ?? [])[0] ?? '');
    assert.match(step10, /an OLD NAME or RETIRED key as a merge on the settings file that holds it, touching ONLY those keys[^.]*fold[^.]*adds the entry to its `into` csv first/);
});

// R115 (burn-down 2026-11-04): Claude Code reads a multi-select submitted with nothing ticked as unanswered, so an
// area ask that promised 'None ticked walks all four' left the default pick unreachable. The whole walk is now the
// ask's own first option, marked Recommended, and no ask promises anything for an empty pick.
test('configure\'s and status\'s area asks offer the whole walk as their Recommended first option, never an empty pick', () =>
{
    const askOf = (body: string, q: string): { q: string; opts: string[] } =>
    {
        const m = new RegExp('```ask\\n(' + q + '[^\\n]*)\\n((?:- .*\\n)+)```').exec(body);
        assert.ok(m, `the '${q}' ask`);
        const [, question, optionLines] = m;
        assert.ok(question !== undefined && optionLines !== undefined, `the '${q}' ask has its question and options`);
        return { q: question, opts: optionLines.trim().split('\n') };
    };
    const configure = askOf(cmdBody('configure'), 'Which areas to adjust this run\\?');
    assert.match(configure.opts[0] ?? '', /^- 'All six areas \(Recommended\)' - /);
    const status = askOf(cmdBody('status'), 'What else to show\\?');
    assert.match(status.opts[0] ?? '', /^- 'All eight areas \(Recommended\)' - /);
    for (const [name, a] of [['configure', configure], ['status', status]] satisfies [string, { q: string; opts: string[] }][])
    {
        assert.strictEqual(a.opts.length, 4, `${name}: the tool's four-option cap`);
        assert.strictEqual(a.opts.filter((o) => o.includes('(Recommended)')).length, 1, `${name}: one mark`);
        assert.doesNotMatch(a.q, /None ticked/, `${name}: no promise for an empty pick`);
    }
    for (const name of ['configure', 'status']) assert.doesNotMatch(cmdBody(name), /None ticked|an empty pick (?:shows|walks|means)/, `${name}: no body text relies on an empty pick`);
    // R068's review: the re-ask needs an end - a second answer naming no area takes the Recommended row.
    for (const name of ['configure', 'status']) assert.match(cmdBody(name).replace(/\s+/g, ' '), /a second answer naming no area takes the Recommended row/, `${name}: the re-ask ends`);
});

// An absent .claude/agents after an update read as a loss on the plugin route: the installer's `seats:` line says where
// the agents come from, the walk's one grep catches it and the close reports it.
test('update reads the installer\'s seats: line in its one grep and reports it as the SEATS item', () => {
    const grep = /grep -E '([^']*)' "\$TMP\/install\.log"/.exec(refBody('update-walk'));
    assert.ok(grep, 'the post-install grep');
    assert.ok((grep[1] ?? '').split('|').includes('seats:'), 'the grep\'s alternation names seats:');
    assert.match(flat(refBody('update-close')), /- \*\*SEATS\*\* - the grep's `seats:` line verbatim: where the agents come from on this route, so an absent `\.claude\/agents` reads as the plugin route, not a loss\./);
});

// Task 10 of the agents route switch: configure's Environment area puts one ask, `Where your agents come from`, whose first
// option is the install's CURRENT route; the route is read from step 1's `plan routes:` line, and `--seats-route` rides
// step 11's installer call only when the answer changes it.
test('configure: the agents-route ask is a template per current route, each marking its own route first', () =>
{
    const configure = cmdBody('configure');
    assert.strictEqual(firstOption(configure, 'Where your agents come from'), 'Keep them linked (Recommended)', 'the plugin-route variant');
    assert.ok(configure.includes("- 'Keep them as files in .claude/agents (Recommended)' - "), 'the copy-route variant');
    const variants = askLines(configure).filter((b) => (b[0] ?? '').startsWith('Where your agents come from'));
    assert.strictEqual(variants.length, 2, 'one template per route');
    for (const b of variants)
    {
        const opts = b.filter((l) => /^- '/.test(l));
        assert.strictEqual(opts.length, 2, 'the current route and the other one');
        assert.match(opts[0] ?? '', /\(Recommended\)'/);
        assert.strictEqual(opts.filter((l) => /\(Recommended\)'/.test(l)).length, 1);
    }
    assert.ok((variants[0] ?? []).some((l) => l.startsWith("- 'Files in .claude/agents' - ")), 'plugin variant: the other route');
    assert.ok((variants[1] ?? []).some((l) => l.startsWith("- 'Back to linked' - ")), 'copy variant: the other route');
});

test('configure: the route is read from the plan routes line, the ask is skipped on seats-switch, and the flag rides step 11 on a change only', () =>
{
    const configure = flat(cmdBody('configure'));
    assert.match(configure, /`plan routes: skills=<plugin\|copy> hooks=<plugin\|copy> skills-from=<flag\|shared\|ledgered\|env> seats-switch=<open\|shared\|local\|workspace>`/);
    assert.match(configure, /`local` - `agents: your \.claude\/settings\.local\.json cannot be written - not switched here`/);
    assert.match(configure, /`seats-switch=` other than `open` puts no ask and says why in one line/);
    assert.match(configure, /never from a settings file by hand/);
    assert.match(configure, /`--seats-route copy` \('Files in \.claude\/agents'\) or `--seats-route plugin` \('Back to linked'\)/);
    assert.match(configure, /\[--seats-route plugin\|copy\]/, 'step 11\'s installer call carries the flag');
    assert.match(configure, /\[--seats-route plugin\|copy\] \[--kept-for-child/, 'the plan call carries the flag, and apply-plan.test.mts pins that a route change runs the installer');
});

test('update-history: an after 3.12.1 section names the switch, the kept copies and the bare seat names', () =>
{
    const history = fs.readFileSync(path.join(PLUGIN_DIR, 'references', 'update-history.md'), 'utf8');
    const at = history.indexOf('## after 3.12.1 - the agents route can be switched from configure');
    assert.ok(at >= 0, 'the section');
    const next = history.indexOf('\n## ', at + 4);
    const section = flat(history.slice(at, next < 0 ? undefined : next));
    for (const part of ['overwriting a hand-edited copy', '--seats-route', '/alfred-code:configure', 'is kept on either route', 'A project\'s own seat file', 'bare names'])
        assert.ok(section.includes(part), part);
});

// ---- the walks ask once which joined children they include (workspace child stacks, Task 6) ----
const INCLUDE_CALL = 'node "$TMP/repo/scripts/workspace.js" include --root . > "$TMP/include.txt" 2>&1 ; grep -E \'^(included|set-aside|unasked|below|unattended|!!)\' "$TMP/include.txt" && cat "$TMP/include.txt" "$TMP/repo/setup-plugin/references/workspace-include.md"';
const countOf = (text: string, part: string) => text.split(part).length - 1;

test('the four walks run the one include call, ahead of what reads the children', () =>
{
    const walks: [string, string, string][] = [
        ['validate', cmdBody('validate'), 'setup-plugin/references/stack-detection.md'],
        ['init install', installBody(), 'scripts/scan-evidence.js" --root . --catalog'],
        ['configure', cmdBody('configure'), 'installed-only --print-plan --plan-out "$TMP/installed.json"'],
        ['update walk', refBody('update-walk'), 'node "$TMP/repo/scripts/update-preflight.js" --snapshot'],
    ];
    for (const [name, text, later] of walks)
    {
        assert.strictEqual(countOf(text, INCLUDE_CALL), 1, `${name}: the call, once`);
        assert.ok(text.indexOf(INCLUDE_CALL) < text.indexOf(later.replace('setup-plugin/references/', '')), `${name}: the call comes before ${later}`);
    }
    const validate = cmdBody('validate');
    assert.ok(validate.indexOf(INCLUDE_CALL) < validate.indexOf('stack-detection.md'), 'validate: before its first stack-detection.md read');
    assert.ok(validate.indexOf(INCLUDE_CALL) < validate.indexOf('node "$TMP/repo/scripts/stack-select.js"'), 'validate: before any stack-select.js call');
});

test('workspace-include.md: the one ask, the unattended and !! cases, the scans and the keep call', () =>
{
    const ref = refBody('workspace-include');
    const asks = askLines(ref);
    assert.strictEqual(asks.length, 1, 'one ask template');
    const opts = (asks[0] ?? []).filter((l) => /^- '/.test(l));
    assert.strictEqual(opts.length, 3);
    assert.ok((opts[0] ?? '').startsWith("- 'Include the <n> new one(s) (Recommended)' - "), 'the first option is the marked one');
    assert.ok((opts[1] ?? '').startsWith("- 'Pick which to include' - ") && (opts[2] ?? '').startsWith("- 'Set them aside' - "));
    assert.strictEqual(opts.filter((l) => /\(Recommended\)'/.test(l)).length, 1);
    const text = flat(ref);
    for (const part of [
        "The stack's auto-run answers none of it",
        '`unattended: on`',
        '`!!`',
        'node "$TMP/repo/scripts/workspace.js" include --root . --include <csv> --set-aside <csv>',
        '`--children none`',
        'kept for <rels>',
        "include --root . --keep '<category> <name>'",
        'One report line each: `set aside <rel>`',
        '`included: <rel>`', '`set-aside: <rel>`', '`unasked: <rel>`', '`below: <rel>`',
        'cross-check',
        'kept lines of <rel> rewritten: ...',
        "`<category> <name>` stays at the root: its keep was not written",
        'plugin <name> stays on at user scope: <rel> uses it',
    ]) assert.ok(text.includes(part), part);
    assert.match(text, /--children <[^>]+> --out "\$TMP\/found\.json"/, 'the root scan names its children');
    assert.ok(text.includes('node "$TMP/repo/scripts/workspace.js" include --root . --keep'), 'the keep call is a real gated call');
});

test('validate: the keep covers REDUNDANT and accepted JUDGMENT-DROP rows, never a retired row, and runs before the apply', () =>
{
    const validate = flat(cmdBody('validate'));
    assert.match(validate, /kept for <rels>/);
    assert.match(validate, /REDUNDANT and accepted JUDGMENT-DROP rows/);
    assert.match(validate, /never a (migration|retired) row/);
    assert.match(validate, /each keep call runs before step 10's apply/);
    assert.ok(validate.includes('--children'), 'the audit block scans the included children');
    assert.match(flat(cmdBody('configure')), /scan-evidence\.js" --root \. --catalog "\$TMP\/repo\/meta\/evidence\.json" --children <csv\|none> --out/, 'configure: the evidence scan carries --children');
    assert.match(flat(installBody()), /scan-evidence\.js" --root \. --catalog [^`]*`\. Add `--role root`[^.]*and `--children <csv\|none>` as `workspace-include\.md` says/, 'init install: the evidence scan carries --children');
    assert.match(flat(validate), /--judgment "\$TMP\/repo\/meta\/judgment\.json" --children "<csv\|none>" --out/, 'validate scan carries --children');
    assert.match(validate, /leave that row's `--drop` flag off the installer call/, 'a failed keep and a user-scope plugin leave the drop set');
    const configureText = flat(cmdBody('configure'));
    assert.match(configureText, /'Keep' makes no call\. Any other answer is ONE call[^.]*run at once, before step 11's installer/, 'configure: the include answer is written before the installer');
    const include = flat(refBody('workspace-include'));
    assert.match(include, /root scan takes `--children none` and the close says the children were not read/, 'the !! case names the scan value');
    assert.match(include, /`below:` folder under those children/, 'detection reads the below folders');
    assert.match(include, /No `included:`, `set-aside:` or `unasked:` line printed: this project's own record is the bad one[^.]*\. Take every joined child as included for the cascade/, 'the !! case applies to a garbage root record alone, and the cascade reads it as included');
    assert.match(include, /Any of those lines printed: the bad record is a child's or a grandchild's\. Follow sections 2 to 4 on the lines printed/, 'a child\'s !! line never stops the scan of the rest');
    for (const name of ['workspace-include', 'update-workspace', 'validate-workspace'])
        assert.ok(!/left out of the count|counted|left out/.test(refBody(name).replace(/never counted\n?\s*as a project below/, '')), `${name}: no forbidden state word`);
    const configure = flat(cmdBody('configure'));
    assert.match(configure, /at a root with a set-aside child[^.]*take the same keep call before (its|the) apply/i);
});

test('the workspace greps carry the set-aside row, and the two workspace references name it', () =>
{
    assert.ok(cmdBody('validate').includes("grep -E '^workspace-plan: ([2-9]|[0-9]{2,}) |^set-aside: '"), 'validate step 10');
    assert.ok(refBody('update-walk').includes('|^set-aside: '), 'update step 2');
    for (const name of ['validate-workspace', 'update-workspace'])
    {
        const text = flat(refBody(name));
        assert.match(text, /`set-aside: <rel>`[^.]*no child for the fit check, the carry ask or the cascade/, name);
        assert.ok(text.includes('`/alfred-code:update` in `<rel>` brings it up to date'), `${name}: the close line`);
    }
});

// A stale usage-policy rule is fixed by a re-capture, which validate never does; and the report names its own 'Done' and
// 'Left for you' lines, so an auto-run's close is not asked for a second time.
test('update-close sends a stale policy to /capture-awareness and prints Done and Left for you above the last line', () => {
    const close = flat(refBody('update-close'));
    const bullet = close.slice(close.indexOf('- **VALIDATE**'), close.indexOf('- **OWED**'));
    assert.match(bullet, /`policy-rev: stale \.\.\.`[^.]*`\/capture-awareness` suggestion-card row/, 'the stale rule names the re-capture');
    assert.match(bullet, /`validate: yes`[^.]*`\/alfred-code:validate` suggestion-card row/, 'the version span keeps the validate row');
    assert.match(close, /also names `\/capture-awareness`[^.]*or on a `policy-rev: stale` line/, 'the close gate names the stale line too');
    assert.doesNotMatch(bullet, /each add a `\/alfred-code:validate`/);
    const last = close.indexOf("'Nothing is pending on this run - these are yours to run when you choose.'");
    for (const line of ['`Done: <old> -> <new>`', '`Left for you: <the follow-ups, or none>`'])
    {
        const at = close.indexOf(line);
        assert.ok(at >= 0 && at < last, `${line} stands above the last line`);
    }
    assert.match(close, /as the LAST line of the message - nothing after it: 'Nothing is pending/, 'the pinned sentence stays last');
});

// Triage D 9b: a capped compare prints `changed-here: not counted`, so the close cannot tell whether skills or seats moved.
// It names /capture-awareness for that line too, as the user's own next step.
test('update-close names /capture-awareness for a `changed-here: not counted` line, and the workspace plan names a stale child policy', () => {
    const close = flat(refBody('update-close'));
    assert.match(close, /`not counted`[^.]*`\/capture-awareness`|`changed-here: not counted`[^.]*`\/capture-awareness`/, 'a not-counted line names the re-capture');
    assert.doesNotMatch(close, /a `not counted` line\s+suggests nothing/, 'the old "suggests nothing" wording is gone');
    const ws = flat(refBody('update-workspace'));
    assert.ok(ws.includes('`policy-rev: stale installed=<hex> snapshot=<hex>`'), 'the plan row list names the stale-policy ask');
    assert.match(ws, /`policy-rev: stale`[^.]*no answer through the answers file[^.]*`\/capture-awareness in <rel>`/, 'its Recommended-answer paragraph names the follow-up');
    assert.doesNotMatch(ws, /capped compare/, 'no comparison with the root trigger');
    assert.match(close, /child whose plan row carried `policy-rev: stale`[^.]*`\/capture-awareness in <rel>`/, 'the close names the re-capture for each child with a stale policy row');
});

// Triage D 13a: the installer logs the Node-pin warning with no `!!`, and the walk's one grep kept only `!!` lines.
test('the update walk grep keeps the Node-pin warning line, and the close lists it as a follow-up', () => {
    const grep = /grep -E '([^']*)' "\$TMP\/install\.log"/.exec(refBody('update-walk'));
    assert.ok(grep, 'the post-install grep');
    for (const line of [`==>   ${WARNING('v1.0.0')}`, `==>   ${CURRENT_LINK_WARNING('v1.0.0')}`])
        assert.match(line, new RegExp(grep[1] ?? ''), 'the grep matches the warning line');
    assert.match(flat(refBody('update-close')), /\*\*FOLLOW-UPS\*\*[^*]*`node comes from one nvm version folder`/, 'the FOLLOW-UPS list names the warning');
    assert.match(flat(refBody('update-close')), /\*\*FOLLOW-UPS\*\*[^*]*`node comes from nvm's current link`/, 'and its current-link twin');
});

// Triage D 13c: every `claude plugin` call of the resolve step is bounded, and the bound's `!!` line shows past a call's own redirect.
const protocolBash = () => [...refBody('source-protocol').matchAll(/```bash\n([\s\S]*?)```/g)][0]?.[1] ?? '';
const protocolPs = () => [...refBody('source-protocol-powershell').matchAll(/```powershell\n([\s\S]*?)```/g)][0]?.[1] ?? '';
const ROW = '[{"id":"alfred-code@envoydev","scope":"user","version":"1.0.0"}]';
// How long a stalled stub sleeps. A run the bound ended stays under half of it however slow the machine starts a shell; a run that
// waited the stall out cannot.
const STALL_S = 200;
const ENDED_AT_THE_BOUND_MS = STALL_S * 1000 / 2;
// Past the limit above, so a run that waits reaches the time check and fails there.
const SPAWN_TIMEOUT_MS = 150000;
function watchdogRun(shell: string, stub: 'stall' | 'row-fast' | 'row-stall', bound: number | string, noPerl = false, extra: Record<string, string> = {}): { ms: number; stderr: string; stdout: string; status: number | null }
{
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wd-'));
    try
    {
        const entry = path.join(dir, 'plugins', 'cache', 'm', 'alfred-code', '1.0.0');
        fs.mkdirSync(path.join(entry, 'stack', 'skills'), { recursive: true });
        fs.mkdirSync(path.join(entry, 'stack', 'agents'), { recursive: true });
        fs.mkdirSync(path.join(entry, 'setup-plugin', '.claude-plugin'), { recursive: true });
        fs.writeFileSync(path.join(entry, 'setup-plugin', '.claude-plugin', 'plugin.json'), '{"version":"1.0.0"}');
        const bin = path.join(dir, 'bin'); fs.mkdirSync(bin);
        // `exec sleep`: one process, so the alarm that ends it also closes the pipe a `$(...)` reads.
        const body = stub === 'stall' ? `exec sleep ${STALL_S}`
            : stub === 'row-fast' ? `case "$2" in list) echo '${ROW}';; esac; exit 0`
                : `case "$2" in list) echo '${ROW}'; exit 0;; esac; exec sleep ${STALL_S}`;
        fs.writeFileSync(path.join(bin, 'claude'), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
        const work = path.join(dir, 'work'); fs.mkdirSync(work);
        const file = path.join(dir, shell === 'pwsh' ? 'step.ps1' : 'step.sh');
        fs.writeFileSync(file, shell === 'pwsh' ? protocolPs() : protocolBash());
        let rest = process.env['PATH'];
        if (noPerl)
        {
            // Symlinks to the tools the block needs, perl left out: the only PATH the run sees besides the stub.
            const tools = path.join(dir, 'tools'); fs.mkdirSync(tools);
            for (const t of ['git', 'tr', 'cut', 'mktemp', 'node', 'sed', 'head', 'awk', 'sort', 'tail', 'basename', 'cp', 'rm', 'mkdir', 'cat', 'sh', 'bash', 'zsh'])
            {
                const found = spawnSync('sh', ['-c', `command -v ${t}`], { encoding: 'utf8' }).stdout.trim();
                if (found) fs.symlinkSync(found, path.join(tools, t));
            }
            rest = tools;
        }
        const env: NodeJS.ProcessEnv = { ...process.env, PATH: `${bin}${path.delimiter}${rest}`, HOME: dir, CLAUDE_CONFIG_DIR: dir, TMPDIR: dir, CLAUDE_CODE_PLUGIN_CACHE_DIR: path.join(dir, 'plugins'), ALFRED_CODE_BOUND: String(bound), ...extra };
        delete env['CLAUDE_CODE_SESSION_ID'];
        const args = shell === 'pwsh' ? ['-NoProfile', '-File', file] : [file];
        const t0 = Date.now();
        const r = spawnSync(shell, args, { cwd: work, env, encoding: 'utf8', timeout: SPAWN_TIMEOUT_MS });
        return { ms: Date.now() - t0, stderr: `${r.stderr}`, stdout: `${r.stdout}`, status: r.status };
    }
    finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
const ROW_STALL_BOUND = 8;
const PWSH_ROW_STALL_BOUND = 12;
const haveShell = (name: string) => spawnSync('sh', ['-c', `command -v ${name}`]).status === 0;
for (const shell of ['bash', 'zsh'])
{
    test(`13c: the resolve block under ${shell} ends at the bound on a stalled claude, with the !! line visible`, { ...POSIX_ONLY, skip: POSIX_ONLY.skip || (!haveShell(shell) && `no ${shell}`) }, () => {
        const stalled = watchdogRun(shell, 'stall', 3);
        assert.match(stalled.stderr, /!! claude plugin list --json did not answer in 3s/, stalled.stderr);
        assert.match(stalled.stderr, /!! claude plugin marketplace update envoydev did not answer in 3s/, stalled.stderr);
        assert.ok(stalled.ms < 3000 + 2 * 2000 + 4000, `two stalled calls took ${stalled.ms} ms`);
        assert.match(stalled.stdout, /^RESOLVED /m, stalled.stdout);
        // The `list` call answers at once and must still answer inside the bound, so a loaded machine's slow start of the stub
        // cannot turn it into a stall: this run gets a wider bound than the all-stalled one (two stalls, so twice the bound).
        const row = watchdogRun(shell, 'row-stall', ROW_STALL_BOUND);
        assert.match(row.stderr, new RegExp(`!! claude plugin update alfred-code@envoydev --scope user -y did not answer in ${ROW_STALL_BOUND}s`), row.stderr);
        assert.ok(row.ms < 2 * ROW_STALL_BOUND * 1000 + 5000, `the stalled update took ${row.ms} ms`);
    });
    test(`13c: the resolve block under ${shell} does not wait out the bound for a claude that answers at once`, { ...POSIX_ONLY, skip: POSIX_ONLY.skip || (!haveShell(shell) && `no ${shell}`) }, () => {
        const fast = watchdogRun(shell, 'row-fast', 120);
        // The bound is 120 s: a run that waited it out is far past this, and a machine under load is not.
        assert.ok(fast.ms < 30000, `a fast claude took ${fast.ms} ms`);
        assert.doesNotMatch(fast.stderr, /did not answer/);
        assert.match(fast.stdout, /^RESOLVED .* running=1\.0\.0 key=envoydev/m, fast.stdout);
    });
}
test('13c: the PowerShell resolve bounds each claude plugin call through a job', () => {
    const ps = protocolPs();
    const code = ps.split('\n').filter((l) => !/^\s*#/.test(l));
    assert.deepStrictEqual(code.filter((l) => /(^|[\s{|;(])claude plugin\b/.test(l)), [], 'no plugin call outside the Bnd job');
    assert.strictEqual(code.filter((l) => /\bBnd plugin\b/.test(l)).length, 3, 'the three plugin calls go through Bnd');
    assert.match(ps, /\$B = 120; \$n = 0; if \("\$env:ALFRED_CODE_BOUND" -match '\^\[0-9\]\+\$' -and \[int\]::TryParse\(\$env:ALFRED_CODE_BOUND, \[ref\]\$n\) -and \$n -ge 1 -and \$n -le 3600\) \{ \$B = \$n \}/, 'a bound that is no ASCII number in range is ignored');
    assert.match(ps, /Start-Job \{ param\(\$a\) & claude @a 2>\$null \} -ArgumentList \(,\$args\)/);
    assert.match(ps, /Wait-Job \$j -Timeout \$B/);
    assert.match(ps, /!! claude \$args did not answer in \$\{B\}s/);
});
const pwshHere = spawnSync('sh', ['-c', 'command -v pwsh']).status === 0;
test('13c: the PowerShell resolve ends at the bound on a stalled claude and parses a fast one', { ...POSIX_ONLY, skip: POSIX_ONLY.skip || (!pwshHere && 'no pwsh on PATH') }, () => {
    const stalled = watchdogRun('pwsh', 'stall', 3);
    const seen = `${stalled.stdout}${stalled.stderr}`;
    assert.match(seen, /!! claude plugin list --json did not answer in 3s/, seen);
    assert.match(seen, /!! claude plugin marketplace update envoydev did not answer in 3s/, seen);
    assert.ok(stalled.ms < ENDED_AT_THE_BOUND_MS, `took ${stalled.ms} ms`);
    // A job starts a new PowerShell, slow on a loaded machine: the answering `list` call gets the wider bound (see the bash runs above).
    const stuck = watchdogRun('pwsh', 'row-stall', PWSH_ROW_STALL_BOUND);
    assert.match(`${stuck.stdout}${stuck.stderr}`, new RegExp(`!! claude plugin update alfred-code@envoydev --scope user -y did not answer in ${PWSH_ROW_STALL_BOUND}s`));
    assert.ok(stuck.ms < ENDED_AT_THE_BOUND_MS, `the stalled update took ${stuck.ms} ms`);
    const fast = watchdogRun('pwsh', 'row-fast', 120);
    assert.ok(fast.ms < 60000, `a fast claude took ${fast.ms} ms`);   // the bound is 120 s: a PowerShell start is slow on a loaded machine, a wait of the bound is not
    assert.match(fast.stdout, /running=1\.0\.0 key=envoydev/, `the fast list reached ConvertFrom-Json: ${fast.stdout}${fast.stderr}`);
});
for (const shell of ['bash', 'zsh'])
{
    test(`13c: with no perl on PATH the resolve block under ${shell} still runs its plugin calls, unbounded`, { ...POSIX_ONLY, skip: POSIX_ONLY.skip || (!haveShell(shell) && `no ${shell}`) }, () => {
        const run = watchdogRun(shell, 'row-fast', 120, true);
        assert.match(run.stdout, /^RESOLVED .* running=1\.0\.0 key=envoydev/m, `${run.stdout}${run.stderr}`);
        assert.doesNotMatch(run.stderr, /did not answer/);
    });
}
// The bound is read from ALFRED_CODE_BOUND alone: a stray `B` in the environment (a loop counter, a size) must not shorten every bound.
for (const shell of ['bash', 'zsh'])
{
    test(`13c: a stray B in the environment does not set the bound of the resolve block under ${shell}`, { ...POSIX_ONLY, skip: POSIX_ONLY.skip || (!haveShell(shell) && `no ${shell}`) }, () => {
        const stalled = watchdogRun(shell, 'stall', 3, false, { B: '1' });
        assert.match(stalled.stderr, /!! claude plugin list --json did not answer in 3s/, stalled.stderr);
        assert.doesNotMatch(stalled.stderr, /did not answer in 1s/, stalled.stderr);
    });
}
// .NET's `\d` takes every Unicode digit and an int cast throws past its range: only an ASCII whole number from 1 to 3600 is a bound.
for (const [name, value] of [['no number', 'abc'], ['an Arabic-Indic digit', '\u0663'], ['past the int range', '99999999999'], ['zero', '0'], ['over the range', '3601'], ['a sign', '+5']] as const)
{
    test(`13c: a bound that is ${name} is ignored by the PowerShell resolve`, { ...POSIX_ONLY, skip: POSIX_ONLY.skip || (!pwshHere && 'no pwsh on PATH') }, () => {
        const run = watchdogRun('pwsh', 'row-fast', value);
        assert.match(run.stdout, /running=1\.0\.0 key=envoydev/, `${run.stdout}${run.stderr}`);
        assert.doesNotMatch(`${run.stdout}${run.stderr}`, /Exception|Cannot convert|did not answer/, `${run.stdout}${run.stderr}`);
    });
}
// The bash bound takes the PowerShell rule: ASCII digits only, 1 to 3600, else 120. perl's `alarm` reads `abc` as 0, which is no alarm at all.
for (const shell of ['bash', 'zsh'])
{
    for (const [name, value, want] of [['no number', 'abc', '120'], ['zero', '0', '120'], ['over the range', '3601', '120'], ['past the integer range', '99999999999999999999', '120'], ['five digits', '12345', '120'], ['a sign', '+5', '120'], ['digits with a tail', '5s', '120'], ['empty', '', '120'], ['unset', undefined, '120'], ['one', '1', '1'], ['the top of the range', '3600', '3600']] as const)
    {
        test(`13c: the bash resolve under ${shell} reads a bound that is ${name} as ${want}`, { ...POSIX_ONLY, skip: POSIX_ONLY.skip || (!haveShell(shell) && `no ${shell}`) }, () => {
            const block = protocolBash().split('\n');
            const upto = block.findIndex((l) => l.startsWith('bnd()'));
            assert.ok(upto > 0, 'the block defines bnd()');
            const env: NodeJS.ProcessEnv = { ...process.env };
            delete env['ALFRED_CODE_BOUND'];
            if (value !== undefined) env['ALFRED_CODE_BOUND'] = value;
            const r = spawnSync(shell, ['-c', `${block.slice(0, upto).join('\n')}\nprintf 'B=%s\\n' "$B"`], { env, encoding: 'utf8' });
            assert.strictEqual(r.stdout.trim(), `B=${want}`, `${r.stdout}${r.stderr}`);
            assert.strictEqual(r.stderr, '', 'the bound check writes no error line');
        });
    }
}
test('13c: a stray B in the environment does not set the bound of the PowerShell resolve', { ...POSIX_ONLY, skip: POSIX_ONLY.skip || (!pwshHere && 'no pwsh on PATH') }, () => {
    const run = watchdogRun('pwsh', 'row-fast', 120, false, { B: '1' });
    assert.match(run.stdout, /running=1\.0\.0 key=envoydev/, `${run.stdout}${run.stderr}`);
    assert.doesNotMatch(run.stderr, /did not answer/);
});

test('a narrower-scope or managed row is named, never switched, in both walks', () => {
    for (const body of ['configure', 'validate']) {
        const text = cmdBody(body).replace(/\s*\n\s*/g, ' ');
        assert.match(text, /A narrower-scope (or managed )?row is named, never switched/, `${body}.md says a narrower row is never switched`);
    }
});

// D5.2: a user's own copy of a stack name is taken over only on a yes. Validate's layer ask carries a second question
// for the MISSING (yours) rows, and the apply call passes one --move-aside per yes row.
test('validate asks the second question for MISSING (yours) rows, passes --move-aside per yes row and restates kept rows', () => {
    const body = cmdBody('validate');
    const text = flat(body);
    assert.match(text, /When the `counts:` line shows `yours`, the same AskUserQuestion call carries a second question/);
    const ask = /```ask\n(<k> of these adds are your own copies[^\n]*)\n((?:- [^\n]*\n)+)```/.exec(body.replace(/^ +/gm, ''));
    assert.ok(ask, 'the second question is an ask block');
    const options = (ask?.[2] ?? '').trim().split('\n');
    assert.strictEqual(options.length, 2);
    assert.match(options[0] ?? '', /^- 'Move mine aside and link the maintained ones \(Recommended\)' - /, 'the recommended option is first');
    assert.match(options[1] ?? '', /^- 'Keep mine' - /);
    assert.match(ask?.[1] ?? '', /MISSING \(yours\) rows\) - move them aside and link the maintained ones\?$/);
    assert.match(text, /`--move-aside '<kind> <name>'` each/, 'each yes row goes to the apply call');
    assert.match(text, /\[--move-aside '<kind> <name>'\]\.\.\./, 'the apply form names the flag');
    assert.match(text, /[Aa] row the installer log names `kept` is said kept, never 'taken over'/);
    assert.match(text, /The close names the `backup:` line/);
    assert.match(text, /'Keep mine' adds nothing for those rows/, 'a Keep mine answer drops the add of those rows');
});

// D5.5: a no-stamp compare knows no delta, and a close with anything owed does not say that nothing is pending.
test('update-walk: an unknown delta never takes the fast path', () =>
{
    const walk = flat(refBody('update-walk'));
    assert.match(walk, /Prune list EMPTY and step 2's `changed:` line is not `unknown`\*\* -> step 3, the fast path\. \*\*Otherwise\*\* -> read `update-slow-path\.md` and run its step 4/, 'route 2');
    assert.match(walk, /`changed: unknown`[^.]*never the fast path/, 'the no-stamp text says so');
    assert.doesNotMatch(walk, /prints `no-stamp` \(the fast path\)/, 'no-stamp is no longer the fast path');
});

test('update-close: an owed line closes through the ask, and retired copies are offered a move aside', () =>
{
    const close = flat(refBody('update-close'));
    assert.match(close, /An `owed:` above 0 lists each `warn:` line under 'Owed', drops the verbatim 'Nothing is pending \.\.\.' line below and closes through the ask/, 'owed above 0');
    assert.match(close, /print it only when the card carries nothing OWED and step 3's `owed:` line reads 0/, 'the close line is conditional on owed 0');
    assert.match(close, /Only on a `retired-kept:` line above 0, the ask carries/, 'the retired ask is conditional');
    assert.match(close, /'Move the retired copies aside \(Recommended\)' - each moves to <data root>\/backup\/<date>\/<kind>\/<name>; nothing is deleted/);
    assert.match(close, /'Keep them' - they stay as your own files, never refreshed/);
    assert.match(close, /--installed-only --move-aside '<kind> <name>'/, 'the yes runs the installer with the flag');
    assert.match(close, /`\/alfred-code:validate` suggestion row reads `in a new session \(\/clear first\)` after an update in the same chat/, 'the validate row');
});

// An empty prune list with an unknown delta skips only the ask: the joins, the installer call, step 3's `--log` call (the close's
// `owed:`, `retired-kept:`, `restart:` and `renamed:` lines), the fit check and the cascade all still run.
test('update-slow-path: an unknown delta with nothing to prune skips the ask and keeps step 3\'s post-install steps', () =>
{
    const slow = refBody('update-slow-path');
    const step4 = flat(slow.slice(slow.indexOf('## 4. Pruning path'), slow.indexOf('## 5. Prune')));
    assert.match(step4, /skip the ask and go on as on 'proceed'/, 'the joins and the installer call come from the proceed text');
    assert.match(step4, /continue as step 3 does after its installer call - the post-install read \(the log passthrough and its one grep\), its `--log` call, the fit check and the cascade, and the copy route's `installed-only: adopting hook` lines - and then step 6/, 'the post-install read and the --log step are named');
    assert.doesNotMatch(step4, /close from step 6/, 'the old route skipped the --log call');
});

// D9: configure's step 9 puts one ask on the exit-3 line of `variables.js set` (git versioning over ignored docs).
test('configure step 9 asks once what to do when git ignores the docs, one option per flag', () =>
{
    const body = cmdBody('configure');
    const ask = askLines(body).find((b) => /^git versioning needs the docs tracked/.test(b[0] ?? ''));
    assert.ok(ask, 'configure carries the docs-ignored ask');
    const opts = ask.filter((l) => /^- '/.test(l));
    assert.strictEqual(opts.length, 3);
    assert.match(opts[0] ?? '', /^- 'Track only the docs folder \(Recommended\)'/);
    assert.match(opts[1] ?? '', /^- 'Keep local versioning'/);
    assert.match(opts[2] ?? '', /^- 'Set git anyway'/);
    const text = flat(body);
    for (const flag of ['--track-docs', '--anyway']) assert.ok(text.includes(flag), `the walk maps an answer to ${flag}`);
    assert.match(text, /exits 3/, 'the ask is tied to the exit-3 line');
});

// agent targets (2026-12-20): init's install phase asks which agents alfred serves, before the instruction-file name ask.
test('agents ask: init reads agents-ask.md in the install-phase cat and passes --agents on the install call', () =>
{
    assert.match(cmdBody('init'), /init-install\.md`.*stack-detection\.md`.*agents-ask\.md` in ONE Bash `cat`/s);
    const install = refBody('init-install');
    // Bracketed: a second empty answer over a set or unreadable team value passes no flag (agents-ask.md).
    assert.match(install, /alfred-code\.js" install [^`]*\[--agents claude\|cursor\|claude,cursor\]/);
    assert.ok(Buffer.byteLength(install) <= 30491);
    assert.match(install, /agents-ask\.md/, 'the install phase names the ask file');
    assert.match(install, /'Compact and go on' passes `--auto-compact on` to the installer and every other answer `--auto-compact off` \(without Claude Code: no such option, no flag - `agents-ask\.md`\), never/, 'one reading of the Cursor-only trigger question, the flags first');
    assert.doesNotMatch(install, /Skipped without Claude Code/);
    assert.ok(install.indexOf('agents-ask.md') < install.indexOf('**Screen A'), 'the agents ask comes before screen A');
    assert.strictEqual(SETUP_ASK_TEMPLATES['setup-plugin/references/agents-ask.md'], 5);
});

test('agents ask: agents-ask.md holds the one multi-select template and the rules around its answer', () =>
{
    const text = refBody('agents-ask');
    assert.match(text, /multiSelect: true/);
    const asks = askLines(text);
    // The team question first; configure's four team-project asks follow it (agents-ask-templates.test.mts pins those).
    assert.strictEqual(asks.length, 5);
    const [question, ...options] = asks[0] ?? [];
    assert.match(question ?? '', /^Which agents should alfred serve in this project\? Pick one or both - the choice is the project's, shared through \.alfred\/variables\.json\.$/);
    assert.strictEqual(options.length, 2, 'two options, no both option');
    assert.match(options[0] ?? '', /^- 'Claude Code \(Recommended\)' - the plugin, hooks and copies, and Claude Code's own tuning; Cursor reads the same \.claude files$/);
    assert.match(options[1] ?? '', /^- 'Cursor' - the \.cursor folder, its rule files, and its \.gitignore under local docs versioning; pick it too where this project has a \.cursor folder$/);
    const flat = text.replace(/\s*\n\s*/g, ' ');
    assert.match(flat, /variables\.js" agents --root \./);
    assert.match(flat, /cursor-folder:/);
    assert.match(flat, /asked once more.*--agents claude,cursor/);
    assert.match(flat, /--agents claude\|cursor\|claude,cursor/);
    assert.match(flat, /--instructions-file agents/);
    assert.doesNotMatch(flat, /ALFRED_CODE_AUTO_COMPACT/, 'no such question exists: the trigger group is one question');
    assert.match(flat, /still asks the fresh-session trigger question, but without its 'Compact and go on' option.*no `--auto-compact` with any answer/);
    assert.match(flat, /UNATTENDED/);
    assert.match(flat, /end the question text with 'saved now: <value> - pick it to keep it'; the Recommended mark is the stack's default, never an override of the saved value/, 'a saved value is named and kept by picking it');
});

// agent targets (2026-12-20): update asks once, configure gets a row, the instruction file's name follows the answer.
test('agents ask: update asks only on absent, not asked, before the name verdict, and carries --agents in brackets', () =>
{
    const walk = refBody('update-walk');
    const flat = walk.replace(/\s*\n\s*/g, ' ');
    assert.match(walk, /^- `agents: <claude\|cursor\|claude,cursor> \(saved\)`/m, 'the preflight bullet names the line');
    assert.match(flat, /agents: absent, not asked/);
    assert.match(flat, /agents: absent, asked/);
    // A malformed team value reads `invalid` with the same mark, and the ask that repairs it still fires.
    assert.match(flat, /ONE ask, on `agents: absent, not asked` or `agents: invalid, not asked` only/);
    assert.match(refBody('agents-ask').replace(/\s*\n\s*/g, ' '), /`agents: absent, not asked` or `agents: invalid, not asked` only/);
    assert.match(walk, /cat "\$TMP\/repo\/setup-plugin\/references\/agents-ask\.md"/);
    assert.match(walk, /alfred-code\.js" update [^`]*\[--agents claude\|cursor\|claude,cursor\]/);
    assert.doesNotMatch(walk, /alfred-code\.js" update [^`]*(?<!\[)--agents/, 'optional on update: brackets, so update mode never requires it');
    assert.match(flat, /Unattended[^.]*asks nothing/i);
    assert.ok(walk.indexOf('**The agents - ONE ask') < walk.indexOf("**The instruction file's name"), 'the agents ask comes before the name verdict is read');
    assert.match(flat, /update=agents-only/);
    assert.match(flat, /--instructions-file agents/);
    assert.match(flat, /ask its template in its own AskUserQuestion call, ahead of the shared call; its 'On update' section holds the rest/);
    const ask = refBody('agents-ask').replace(/\s*\n\s*/g, ' ');
    assert.match(ask, /## On update .*Unattended, it asks nothing and writes no mark\. An answer that leaves Claude Code out acts as `update=agents-only`/);
    assert.match(flat, /say the `docs root: moved` line and that `git mv <to>\/<entry> <from>\/<entry>` command in the close/);
});

test('update-workspace: a child under a root answered Cursor is not asked the name', () =>
{
    const flat = refBody('update-workspace').replace(/\s*\n\s*/g, ' ');
    assert.match(flat, /a child under a root whose agents answer this run left Claude Code out takes `--instructions-file agents` unasked, as `update=agents-only`/);
});

test('agents ask: update-close reports the agents line and the team-value drop', () =>
{
    const flat = refBody('update-close').replace(/\s*\n\s*/g, ' ');
    assert.match(flat, /`agents:` line verbatim/);
    assert.match(flat, /`!! variables: ALFRED_CODE_AGENTS`/);
});

test('agents ask: configure shows the value, asks the template and carries --agents through apply-plan and the run line', () =>
{
    const configure = cmdBody('configure');
    const flat = configure.replace(/\s*\n\s*/g, ' ');
    assert.match(configure, /node "\$TMP\/repo\/scripts\/variables\.js" agents --root \./);
    assert.match(configure, /cat "\$TMP\/repo\/setup-plugin\/references\/agents-ask\.md"/);
    assert.match(configure, /apply-plan\.js" plan [^`]*\[--agents claude\|cursor\|claude,cursor\]/);
    assert.match(configure, /alfred-code\.js" update [^`]*\[--agents claude\|cursor\|claude,cursor\]/);
    assert.doesNotMatch(configure, /(?<!\[)--agents claude\|cursor/, 'optional on every configure call');
    assert.match(flat, /configure adds Claude Code|adds Claude Code back/);
    assert.match(flat, /`no question:` row[^.]*auto-compact[^.]*Claude Code is not served/);
    assert.match(flat, /keeping a saved value passes nothing; keeping the default[^.]*`default - both`[^.]*passes `--agents claude,cursor`[^.]*saved/, 'a keep on an absent value is an answer: it is saved');
    assert.match(flat, /`ALFRED_CODE_AGENTS` is listed under `no question:`/, 'the catalog row asks nothing');
    for (const m of configure.matchAll(/--print-plan[^\n]*/g)) assert.doesNotMatch(m[0], /--agents/, 'the inventory calls stay prompt-free');
});

test('agents ask: instructions-place names update=agents-only and the Cursor-only answer', () =>
{
    const flat = refBody('instructions-place').replace(/\s*\n\s*/g, ' ');
    assert.match(flat, /update=agents-only/);
    assert.match(flat, /--instructions-file agents/);
    assert.match(flat, /Claude Code left out/);
    assert.match(flat, /Cursor does not read/);
});

// 2026-12-21 (variables-json, Task 16): the walk and the commands show the values file as variables.json. The old file is named
// 'the old variables file (.variables)' only where the update converts it; this check holds the files this task moved.
test('the walk names variables.json, never .variables', () =>
{
    const files = [
        'references/init-install.md', 'references/agents-ask.md', 'references/post-install.md', 'references/update-close.md',
        'references/update-slow-path.md', 'commands/configure.md', 'commands/validate.md', 'commands/uninstall.md', 'references/apply-selection.md',
    ];
    const pattern = /(^|[^\w.])\.variables\b/;
    for (const rel of files)
    {
        const lines = fs.readFileSync(path.join(PLUGIN_DIR, rel), 'utf8').split('\n');
        lines.forEach((line, index) =>
        {
            // The exempt phrases are cut out first, so a stray name on the same line still fails.
            const rest = line.replaceAll('the old variables file (.variables)', '').replaceAll('.variables.bak', '');
            assert.ok(!pattern.test(rest), `${rel}:${index + 1} names .variables: ${line.slice(0, 120)}`);
        });
    }
    for (const rel of ['references/agents-ask.md', 'references/init-install.md', 'commands/configure.md'])
        assert.ok(fs.readFileSync(path.join(PLUGIN_DIR, rel), 'utf8').includes('variables.json'), `${rel} names variables.json`);
});
