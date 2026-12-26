// The 2.1.5 audit Minors, rules package (merged.md M62, M64-M69, M71-M73): each case pins one rule's
// prose fix - a seat told to do what its tools cannot, a hint that arrives too late to help, repo
// trivia shipped to every project, an attach contract that differs rule to rule, a rationale that can
// never reach the run it describes, subset and generic lines in the always-on set, first actions with
// no order, a generated rule restating a baseline, and glob gaps.
import assert from 'node:assert';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { injectedRuleText } from '../scripts/always-on-surface.mts';
import { frontmatterOf } from '../scripts/core/frontmatter.mts';

const require = createRequire(import.meta.url);

const ROOT = path.join(import.meta.dirname, '..');
const read = (rel: string): string => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const squash = (text: string): string => text.replace(/\s+/g, ' ');
const rule = (name: string): string => read(`stack/rules/${name}.md`);
const injected = (name: string): string => squash(injectedRuleText(rule(name)));
// The git lines alfred-git.md carried until 2026-10-21, now the seeded GIT-PREFERENCES.md's.
const GIT_SEED = 'stack/skills/capture-preferences/references/git-seed.md';
const registry = () => JSON.parse(read('meta/shared-rules.json')).rules;
interface Home { file: string; marker: string }
const homes = (entry: { owner: Home; sites?: Home[] }): Home[] => [entry.owner, ...(entry.sites || [])];
const pathsOf = (name: string): string[] => JSON.parse((/^paths:\s*(\[.*\])\s*$/m.exec(frontmatterOf(rule(name))) ?? [])[1] ?? '');

// ------------------------------------------------------------------ M62

test('M62: both repair routers give a read-only seat its action - report the red, name the resolver', () =>
{
    const line = 'A read-only seat (a verifier, a designer, a reviewer, an analyzer) has no Edit to loop with: it reports the red and names the resolver';
    for (const name of ['dotnet-repair-agents', 'angular-repair-agents'])
        assert.ok(squash(rule(name)).includes(line), `${name}.md`);
    const entry = registry()['repair-router-delegation-protocol'];
    for (const home of homes(entry))
        assert.ok(squash(home.marker).includes('it reports the red and names the resolver'), `the pinned marker covers the new sentence in ${home.file}`);
});

// ------------------------------------------------------------------ M64

// 2026-10-24: the C# depth hint was the navigation server's `depth` parameter; with no server shipped the outline line names
// the built-in `documentSymbol`, and no rule carries a parameter of a server the install may not have.
test('M64: the outline line names one file per call, and no rule carries a server\'s depth parameter', () =>
{
    const nav = injected('alfred-navigation');
    assert.match(nav, /`documentSymbol` takes ONE file, never a directory - list the directory first/, 'the outline bullet');
    assert.ok(!nav.includes('depth: 2') && !injected('csharp-conventions').includes('depth: 2'), 'no server parameter in a rule');
});

// ------------------------------------------------------------------ M65

// 2026-10-22: skill-authoring.md left the stack for this repo's own .claude/rules (the user's ruling), so no install
// carries it and the repo trivia M65 kept out of it is no concern of a consuming project.
test('M65: skill-authoring.md ships in no install', () =>
{
    assert.ok(!fs.existsSync(path.join(ROOT, 'stack', 'rules', 'skill-authoring.md')), 'no stack copy');
});

// ------------------------------------------------------------------ M66

test('M66: every FIRST-action rule carries the whole attach contract, and both halves are pinned in the same files', () =>
{
    const reg = registry();
    const first = homes(reg['convention-rule-first-action']).map((h) => h.file).sort();
    const receipt = homes(reg['convention-rule-load-receipt']).map((h) => h.file).sort();
    assert.deepStrictEqual(receipt, first, 'the load receipt is pinned wherever the first action is');
    assert.strictEqual(first.length, 10, 'nine convention rules and markdown-docs');
    for (const file of first)
    {
        const text = squash(read(file));
        assert.ok(text.includes('the FIRST action after this rule attaches is'), `${file}: the pinned first action`);
        assert.ok(/(?:before the NEXT (?:edit|write|touch)[^.]*lands)/.test(text), `${file}: before the next edit`);
        assert.ok(text.includes('a path-scoped rule attaches ON the touch'), `${file}: why the load is owed after the attach`);
        assert.ok(/already in context/.test(text), `${file}: the in-context exemption`);
        assert.ok(text.includes('the receipt is what makes the load happen'), `${file}: the receipt`);
    }
});

// ------------------------------------------------------------------ M67

test('M67: the shell-no-attach rationale is a maintainer comment in the path rules, and stays live only where a shell run reads it', () =>
{
    for (const name of ['csharp-conventions', 'markdown-docs'])
    {
        const live = injected(name);
        assert.ok(!/through the shell|first shell write/.test(live), `${name}.md: the injected text still explains the shell route: ${live}`);
        assert.match(squash(rule(name)), /<!--[^>]*shell[^>]*guard-read-whole-file\.js[^>]*-->/, `${name}.md keeps the rationale as a comment`);
    }
    // audit 2026-11-29 C-2: each rule is also a native .claude/rules file, which Claude Code attaches on a one-file shell view
    const nav = injected('alfred-navigation');
    assert.ok(nav.includes('The stack\'s path-scoped rules attach on a Read, Edit or Write, and on a one-file shell view with no pipe or redirect (`cat`, `head`, `tail`, `sed -n \'a,bp\'`, `grep`); any other shell read and every shell write attach none, so the read guard names the governing rule on the first shell write.'), 'the always-on copy reaches the shell run and stays');
    assert.ok(!nav.includes('a shell view or write attaches none'), 'the file-tool-only claim the native copies made stale');
    assert.ok(!nav.includes('do not attach on the shell route'), 'the drifted claim');
    for (const name of ['csharp-conventions', 'markdown-docs'])
        assert.ok(squash(rule(name)).includes('gets no attach on a shell write'), `${name}.md: the comment names the shell write`);
});

// ------------------------------------------------------------------ M68

test('M68: the browser-only screenshot line leaves the always-on navigation rule, the browser row keeps the discipline', () =>
{
    const nav = injected('alfred-navigation');
    assert.ok(!/screenshot/i.test(nav), 'the browser row owns screenshot readback');
    const row = read('stack/skills/capture-awareness/references/agents.md').split('\n').find((l) => l.startsWith('- `playwright` - '));
    assert.ok(row && row.includes('never the iteration loop'), 'the browser row carries the mid-loop rule');
    // The M68 ruling stands - one rule text for every teammate, never a per-OS rule COPY. Audit 2026-10-14 RU13 (the
    // user's ruling): a per-host hook line is no copy, so the Windows line rides preferences-session.js (memory-session.js until
    // 2026-10-24) on win32 only, and the
    // rule kept one pointer at it (the hook's own cases: preferences-session-host.test.mts, RU13) - until stack audit 2026-10-20 rules
    // row 6 dropped the pointer as a no-op: the hook line arrives on its own, where it applies.
    assert.ok(!nav.includes('The traps of this host\'s own shell'), 'the no-op pointer is gone');
    assert.ok(!nav.includes('cygpath'), 'the Windows line left the always-on rule');
    const { hostLines } = require('../stack/hooks/preferences-session-push.mts') as typeof import('../stack/hooks/preferences-session-push.mts');
    assert.ok(hostLines('win32', 'C:\\Program Files\\Git\\usr\\bin\\bash.exe').some((l) => l.startsWith('- On Windows (Git Bash): pass a `/tmp/x` path')), 'the hook carries it on win32');
});

// ------------------------------------------------------------------ M69

test('M69: the quality gates drop the generic simplicity line and name Monitor as the wait tool', () =>
{
    const gates = injected('alfred-quality-gates');
    assert.ok(!gates.includes('Keep it simple') && !gates.includes('speculative'), 'a generic line with no measured miss');
    assert.ok(gates.includes('Comments: none by default; a why only when the code cannot say it'), 'the implementer bar cites this comments line by name');
    assert.ok(!gates.includes('the wait tool is deferred'), 'the tool is named');
    // audit 2026-10-14 RU04: the Monitor load line moved to the first background call's note (shell-guards-own-checks.test.mts RU04)
    assert.ok(!gates.includes('select:Monitor'), 'the load line left the always-on rule');
});

// ------------------------------------------------------------------ M71

test('M71: several FIRST actions due at once load together', () =>
{
    const text = injected('alfred-interaction');
    assert.match(text, /Several FIRST actions due at once[^.]*load in the same call/);
});

// ------------------------------------------------------------------ M72

// The capture-awareness merge (2026-10-29) retired the architecture marker rule: the map reaches a session through the
// awareness rule's one pointer line, which the script writes - no part hand-writes a rule or bakes a path into one.
test('M72: the architecture part writes no rule of its own - the awareness script carries the map\'s pointer line', () =>
{
    const shapes = read('stack/skills/capture-awareness/references/architecture-doc-shapes.md');
    assert.ok(!shapes.includes('## .claude/rules/alfred-architecture.md'), 'no marker rule template is left');
    assert.ok(!squash(read('stack/skills/capture-awareness/references/architecture.md')).includes('with `<docs-path>` baked to the LITERAL resolved root'), 'no step bakes a path');
    assert.match(read('stack/skills/capture-awareness/scripts/awareness-rule-constants.mts'), /`Architecture map: \\`<docs-path>\/\$\{AWARENESS_DIR\}\/\$\{MAP_DOC\}\\` - only pointed at, never imported: read it by section before a structural change\.`/);
});

// ------------------------------------------------------------------ M73

test('M73: the devops rule attaches on every delivery surface its skill claims', () =>
{
    const paths = pathsOf('devops-conventions');
    for (const glob of ['**/.github/actions/**/action.yml', '**/.github/actions/**/action.yaml', '**/azure-pipelines*.yml',
        '**/azure-pipelines*.yaml', '**/.gitlab-ci.yml', '**/.env.example', '**/.env.template', '**/*.env.example', '**/*.env.template'])
        assert.ok(paths.includes(glob), `devops-conventions.md paths: ${glob}`);
    const graph = JSON.parse(read('meta/stack-graph.json'));
    assert.ok(JSON.stringify(graph).includes('**/azure-pipelines*.yml'), 'the graph was regenerated');
});

// 2.1.6 review A1: the repair routers dispatch the resolvers from the main session, so they route a capped
// resolver's status-less return too (the sentence is pinned as seat-statusless-return).
test('the repair routers route a status-less resolver return as a seat death', () =>
{
    for (const name of ['dotnet-repair-agents', 'angular-repair-agents'])
    {
        const text = squash(rule(name));
        assert.match(text, /A return with no closing status line - a seat stopped at its `maxTurns` \(Claude Code marks the output partial from 2\.1\.246\) or killed mid-task - is never DONE and never resumed as-is/, name);
        assert.ok(homes(registry()['seat-statusless-return'] || { owner: {} }).some((h) => h.file === `stack/rules/${name}.md`), `${name}: a pinned home`);
    }
});

// ------------------------------------------------------------------ 2026-10-08 audit (rules.md F3-F16, hooks.md #14)
// Each case names the report row it holds, so a regression reads as the audit line it reopens.

// 2026-10-21, the user's ruling: every rule loads itself (the always-on set each session, a path-scoped one on its own
// `paths:`), so the template lists none - the GENERATED rows it kept until then went with the section.
test('rules F3: the AGENTS template restates and lists none of the rules - each loads itself', () =>
{
    const text = read('stack/AGENTS.template.md');
    assert.ok(!text.includes('\n## Rules'), 'no Rules section');
    assert.ok(!/^\| `\.claude\/rules\//m.test(text), 'no rules row');
    assert.ok(text.includes('never restate or list them in this file'), 'the fill-in block says why');
    assert.ok(!text.includes('project-code-style.md'), 'no row or note for the retired generated rule');
});

test('hooks #14: an ask with no options to name still goes through the tool - the stop contract blocks a prose question', () =>
{
    const text = injected('alfred-interaction');
    assert.ok(!text.includes('free-form prose only when no options can be named'), 'the prose carve-out the hook blocks');
    assert.ok(text.includes('with no options to name, offer the likeliest answers. An approval ask follows the text it approves in the same reply.'));
    assert.ok(text.includes('A step only the user can take (a manual-only command, `/clear`, an input only they hold) goes in the reply as a command, never as the marked option.'));
});

test('rules F4: background output is polled from one home, the quality gates', () =>
{
    assert.ok(!/Monitor/.test(injected('alfred-navigation')), 'the navigation copy is folded away');
    // audit 2026-10-14 RU04: the polling line rides the first background call's note now (shell-guards-own-checks.test.mts RU04)
    assert.ok(!/whole-log/.test(injected('alfred-quality-gates')), 'one home: the dispatcher note');
    assert.match(injected('alfred-quality-gates'), /runs in the background while you do work that does not depend on it; the first background call's note says how to watch it\./);
});

test('rules F5 + F16: the navigation rule says one thing per line, in plain words', () =>
{
    const nav = injected('alfred-navigation');
    assert.ok(!nav.includes("A language serena's"), 'the ungrammatical fused line');
    // 2026-10-24: the server's project.yml line left with the server; a missing language server is now a run-level fact.
    assert.ok(!/project\.yml|serena/.test(nav), 'no line about one server\'s config');
    assert.match(nav, /A tool that reports no language server for the file is a run-level fact/);
    assert.match(nav, /- A large JSON \/ YAML \/ lock \/ fixture file is queried/);
    assert.ok(!nav.includes('check the tool list before an edit call'), 'F16');
    // F16's edit-tool line named the server's memory edit tools; they are off since the user's 2026-10-13 ruling, and
    // the memory rule is the one home of that line (stack audit 2026-10-20 rules row 6).
    assert.ok(!/memory tools are off/.test(nav), 'F16 superseded, the duplicate gone');
});

test('rules F6: the compaction section carries the name the docs give it', () =>
{
    assert.match(rule('alfred-navigation'), /^## Compact Instructions$/m);
    assert.doesNotMatch(rule('alfred-navigation'), /^## Compaction$/m);
});

test('rules F7 + skills habits-code-comments: the inline-comment floor admits the upstream-issue link and is pinned to the comments skill', () =>
{
    const gates = injected('alfred-quality-gates');
    assert.ok(gates.includes('Never a ticket id (a public upstream issue on a workaround excepted), change narration, commented-out code or an unasked `TODO`'));
    const entry = registry()['inline-comment-never-list'];
    assert.ok(entry, 'registered');
    assert.strictEqual(entry.owner.file, 'stack/skills/habits-code-comments/SKILL.md');
    assert.ok(homes(entry).some((h) => h.file === 'stack/rules/alfred-quality-gates.md'));
});

test('rules F8: the execution-strategy trigger list is pinned in the rule and the skill it routes to', () =>
{
    const entry = registry()['execution-strategy-trigger-list'];
    assert.ok(entry, 'registered');
    assert.strictEqual(entry.owner.file, 'stack/rules/alfred-interaction.md');
    assert.ok(homes(entry).some((h) => h.file === 'stack/skills/habits-execution-strategy/SKILL.md'));
});

test('rules F9: the simplification-ceiling line sits with the comment rules and is pinned with the implementers\' copies', () =>
{
    assert.ok(!injected('alfred-interaction').includes('deliberate simplification'), 'moved out of Formatting and privacy');
    const gates = injected('alfred-quality-gates');
    const comments = gates.indexOf('Comments: none by default');
    const ceiling = gates.indexOf('No code comment flagging a deliberate simplification');
    assert.ok(comments >= 0 && ceiling > comments, 'right after the comments line');
    assert.ok(homes(registry()['implementer-ceilings-row']).some((h) => h.file === 'stack/rules/alfred-quality-gates.md'));
});

// Audit 2026-10-30 RU-02: the always-on 'Code fails - the FIRST action is the habits-root-cause Skill call' and the routers'
// resolver ask were two first steps on one red build; the routers now state the one order - the ask, then the load.
test('rules F10 / RU-02: on a broken build the resolver ask comes first, and an in-session pick starts at the root-cause habit, in both routers', () =>
{
    for (const name of ['dotnet-repair-agents', 'angular-repair-agents'])
    {
        const text = squash(rule(name));
        assert.ok(text.includes('resolver recommended) - that ask comes before the `habits-root-cause` Skill call `alfred-interaction.md` puts first for failing code, and an in-session pick then starts at that call:'), name);
        assert.ok(homes(registry()['repair-router-ask-first']).some((h) => h.file === `stack/rules/${name}.md`), `${name}: the order is pinned`);
        assert.ok(text.includes('offer the resolver through AskUserQuestion'), `${name}: the pinned ask stays`);
    }
    const graph = JSON.parse(read('meta/stack-graph.json'));
    for (const name of ['dotnet-repair-agents', 'angular-repair-agents'])
        assert.ok((graph.rules[name].skills || []).includes('habits-root-cause'), `${name}: the graph pulls the named skill`);
});

test('rules F11: the docs root exempts instruction files and drops capture-internal trivia', () =>
{
    const line = read('stack/rules/alfred-docs-root.md').split('\n').find((l) => /EVERY doc the assistant creates/.test(l)) || '';
    assert.ok(line.includes('EVERY doc the assistant creates - an instruction file (AGENTS.md, a rule, a skill) excepted - lives under ONE root'));
    assert.ok(!line.includes('watch.json'));
});

// 2026-10-29 merge: the map lives in awareness/, so the domain list names no architecture/ folder - the billed probe
// saw three 'document the module boundaries' sessions and 'document the architecture of src' write a free-form
// .alfred/docs/architecture/<NAME>.md, citing this list, instead of loading /capture-awareness.
test('rules F11b: the domain list puts the architecture map under awareness/, with no architecture/ domain', () =>
{
    const line = read('stack/rules/alfred-docs-root.md').split('\n').find((l) => /EVERY doc the assistant creates/.test(l)) || '';
    assert.ok(!/`architecture\/`/.test(line), 'no architecture/ domain folder');
    // audit 2026-10-30 RU-05: the line keeps the structural-doc route beside the `awareness/` domain; the awareness docs'
    // own list (the run book, the sibling repos) moved to capture-awareness's table, which writes them
    assert.match(line, /each capture in the domain folder its skill names \([^)]*`awareness\/`[^)]*; a structural doc such as the module boundaries goes into the architecture map as a section through `\/capture-awareness architecture`\)/);
    const capture = read('stack/skills/capture-awareness/SKILL.md');
    assert.match(capture, /\| `<docs-path>\/awareness\/RUN-AND-DEBUG-AWARENESS\.md` \| the run book \|/);
    assert.match(capture, /\| `<docs-path>\/awareness\/RELATED-PROJECTS-AWARENESS\.md` \| the sibling repos and their seams \|/);
});

test('rules F12: the git seed states no commit header shape', () =>
{
    // 2026-10-21: the seed keeps only the crucial git lines - the commit message shape is the user's to capture.
    // F13's memory verify clause went with alfred-memory.md (2026-10-24).
    const vcs = squash(read(GIT_SEED));
    assert.strictEqual((vcs.match(/Conventional[- ]Commits|Commit message shape|Critical:/g) || []).length, 0, vcs);
});

// audit 2026-10-14 AG01: ec2f0027 granted every seat whole servers; the 2026-10-14 probe (docs/baseline-rules-evidence.md)
// saw a whole-server-granted seat with no ToolSearch call the tools on its first try, so the clause names both grant shapes.
test('agents F03 + AG01: a seat whose tools grant a locked server\'s tools - by name or whole - calls them directly - live probes 2026-10-09, 2026-10-14', () =>
{
    // 2026-10-24: the seats hold no server until tool preferences phase 4, so the clause is the short form.
    assert.ok(injected('alfred-navigation').includes('a seat whose tools grant them calls them directly'), 'alfred-navigation');
    // RU10 moved the memory line into the memory hook's SubagentStart push, carve-out and all; the tool order's start
    // line carries both since 2026-10-24 - a seat with a tools: line is told its ranks with no load line.
    assert.ok(((p) => [p, p.replace(/\.js$/, '-command.mts'), p.replace(/\.js$/, '-order.mts')].filter((q, i) => i === 0 || (q !== p && fs.existsSync(q))).map((q) => fs.readFileSync(q, 'utf8')).join('\n'))(path.join(ROOT, 'stack', 'skills', 'capture-preferences', 'scripts', 'tools.js'))
        .includes("'Call them directly - your tools grant them.'"), 'tools.js');
    assert.ok(injected('alfred-quality-gates').includes('(a seat whose tools grant it calls it directly)'));
    for (const name of ['alfred-navigation', 'alfred-quality-gates'])
        assert.ok(!injected(name).includes('list names them'), `${name}: the exact-name-only clause`);
});

// ------------------------------------------------------------------ audit 2026-10-10 C14

// The Bash tool runs zsh on macOS: `${PIPESTATUS[0]}` reads empty there, so a shipped instruction that prescribes it
// loses every exit status it was meant to read (measured in 9 sessions, 22 of 22 reads blank).
test('C14: no shipped instruction prescribes the bash-only PIPESTATUS read; the navigation rule teaches the zsh-safe forms', () =>
{
    const hits: string[] = [];
    const walk = (dir: string): void =>
    {
        for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }))
        {
            const rel = `${dir}/${e.name}`;
            if (e.isDirectory()) walk(rel);
            else if (/\.md$/.test(e.name) && /PIPESTATUS/.test(read(rel).split('`${PIPESTATUS[0]}` reads empty').join(''))) hits.push(rel);
        }
    };
    for (const dir of ['stack', 'setup-plugin']) walk(dir);
    assert.deepStrictEqual(hits, [], 'a shipped text tells the model to read ${PIPESTATUS[0]}');
    const nav = injected('alfred-navigation');
    assert.match(nav, /Read `\$\?` on the very next line, with `set -o pipefail` before a pipe/);
    // audit 2026-10-14 RU05: shell-guards.js quotes a tool-owned glob and a bare `=word` under zsh (shell-guards-own-checks.test.mts C14), so the rule drops both
    assert.ok(!/opening with `=`|a glob the TOOL owns/.test(nav), 'a hook-held clause left the rule');
    // audit 2026-10-14 RU13: the two zsh traps ride preferences-session.js on a zsh host only
    assert.ok(!/word-splits|bare path glob/.test(nav), 'the zsh lines left the always-on rule');
    const zsh = (require('../stack/hooks/preferences-session-push.mts') as typeof import('../stack/hooks/preferences-session-push.mts')).hostLines('darwin', '/bin/zsh').join('\n');
    assert.match(zsh, /never word-splits `\$VAR`/);
    assert.match(zsh, /a path glob that may match nothing with `find <dir> -name '<pat>'`/);
});

// ------------------------------------------------------------------ audit 2026-10-10 C22

test('C22: Angular specs route to angular-testing, EF migrations attach the SQL rule, and the markdown carve-out leads', () =>
{
    const ng = injected('angular-conventions');
    assert.match(ng, /Writing or changing a spec file \(`\*\.spec\.ts`\) loads `angular-testing` in the same action/);
    const graph = JSON.parse(read('meta/stack-graph.json'));
    assert.ok(graph.rules['angular-conventions'].skills.includes('angular-testing'), 'the rule pulls the skill it names');
    // audit 2026-10-14 RU12: nested `Migrations/<Context>/` folders attach too
    assert.deepStrictEqual(pathsOf('sql-conventions'), ['**/*.sql', '**/Migrations/**/*.cs']);
    // audit 2026-10-30 RU-15: the cite matches the skill's DESCRIPTION ('Use when running an EF Core migration'), not its body
    assert.match(injected('sql-conventions'), /An EF migration \(`Migrations\/\*\*\/\*\.cs`\) is schema work: the same first action adds the skill covering running an EF Core migration/);
    assert.match(read('stack/skills/dotnet-migrate/SKILL.md'), /^description: "Use when running an EF Core migration/m, 'the described skill still says so');
    assert.match(injected('winforms-conventions'), /an EF migration's `\*\.Designer\.cs` \(generated, under `Migrations\/`\) is not WinForms - skip/);
    const md = injected('markdown-docs');
    const carve = md.indexOf('The generated docs root is NOT governed here');
    assert.ok(carve >= 0 && carve < md.indexOf('the FIRST action after this rule attaches'), 'the carve-out comes before the first action');
    assert.match(md, /A plan, flow note or capture anywhere under `<data root>` \(the docs root `<docs-path>` and the hooks' `state\/` and `statistics\/` beside it\)[^:]*a generated rule under `\.claude\/rules\/` \(`alfred-awareness\.md`\)[^:]*a `\.md` you only READ take no load/);
});

// ------------------------------------------------------------------ audit 2026-10-10 C23

// The Bash tool's `grep` is a shell function running ugrep with `--ignore-files`; a `local` docs root's own
// .gitignore is `*`, so a recursive grep over it printed nothing (5e550036, three dead calls, ~0.92M).
test('C23: the docs-root rule names the ignore-honouring grep and the two searches that see the root', () =>
{
    assert.match(injected('alfred-docs-root'), /Search the root with `docs\.js` or `\/usr\/bin\/grep -r`, never a bare `grep -r`: the Bash tool's `grep` honours `\.gitignore`/);
});

// ------------------------------------------------------------------ audit 2026-10-10 C29

// 5e550061: the restart verdict needs the release the session loaded; its step 6 ran the AGENTS.md compare as a
// `## ` heading diff, never the check. 5e550132: 'a fresh session' beside a separate restart row let /clear satisfy it.
test('C29: update passes the running plugin root, runs the AGENTS.md check itself, and folds the capture into the restart', () =>
{
    const update = squash(['setup-plugin/commands/update.md', 'setup-plugin/references/update-walk.md', 'setup-plugin/references/update-close.md'].map(read).join('\n'));
    // 2026-11-10: the Bash tool has no CLAUDE_PLUGIN_ROOT, so the running version is RESOLVED's `running=` line
    assert.match(update, /update-preflight\.js" --log "\$TMP\/install\.log" --hooks <step 2's changed: hooks=N> --running <RESOLVED's running=, else '\?'>/);
    const six = update.slice(update.indexOf('## 6. Reconcile'), update.indexOf('## 7. Post-check'));
    const check = six.indexOf('agents-md-check.js" --root .');
    assert.ok(check >= 0 && check < six.indexOf('habits-adjust-agents-md/SKILL.md'), 'the check runs before the skill read');
    assert.match(update, /When step 3's `--log` call printed `restart: yes`, the RESTART is row one/);
    assert.match(update, /Under a restart row the note reads 'run it in the session the restart opens' instead/);
});

// ------------------------------------------------------------------ audit 2026-10-10 C26 / C13

// 5e550038: a recommended option the session could not carry out ('Open a new gated cycle' - a command only the user
// runs) was picked and handed back, a stop block and two messages later. 5e550037: a two-option ask marked neither.
test('C26: a blocking ask marks one option (Recommended), lists it first, and puts a user-only step in the reply, never as the marked option', () =>
{
    assert.match(injected('alfred-interaction'), /concrete options, the recommended one marked \(Recommended\) and listed first\. The question text carries the recommendation and its one reason/);
    assert.match(injected('alfred-interaction'), /A step only the user can take \(a manual-only command, `\/clear`, an input only they hold\) goes in the reply as a command, never as the marked option/);
});

// 5e550040 / 5e550039: implementer seats made 85% and 96% of their source edits as shell writes, which the Write|Edit
// hooks never see; the navigation rule sanctioned any anchor-counted splice beside 'every other edit goes through Edit / Write'.
test('C13: a splice is for a mechanical rename, and every implementer routes source edits through Edit / Write', () =>
{
    assert.match(injected('alfred-navigation'), /A splice \(`sed -i`, an in-place python or perl replace\) is for a mechanical rename across many sites, never an edit Edit \/ Write can make/);
    const entry = registry()['implementer-edit-route'];
    assert.ok(entry, 'the bullet is pinned');
    const seats = fs.readdirSync(path.join(ROOT, 'stack', 'agents')).filter((f) => f.endsWith('-implementer.md')).map((f) => `stack/agents/${f}`);
    assert.deepStrictEqual(homes(entry).map((h) => h.file).sort(), seats.sort(), 'every implementer seat, and only those, carries it');
    for (const seat of seats)
    {
        const lines = read(seat).split('\n');
        const at = lines.findIndex((l) => l.includes(entry.owner.marker));
        assert.ok(at > 0 && lines[at - 1]?.startsWith('- You usually share ONE working tree'), `${seat}: the bullet follows the shared-tree bullet`);
    }
});

// ------------------------------------------------------------------ audit 2026-10-10 C17

// 5e550008: the scope survey `git add -N . && git diff HEAD --stat; git reset -q` unstaged the session's own `git rm`
// deletions, so the commit took 1 of 3 files. The survey the rule names is RUN here, over a staged deletion, a staged
// edit and an untracked file: the index must come out as it went in, and the untracked file must be listed.
test('C17: the commit-ask scope survey lists untracked files and leaves the index as it found it', { skip: process.platform === 'win32' && 'runs the survey through sh' }, () =>
{
    const survey = (/scope derived fresh, `([^`]+)`/.exec(squash(read('stack/skills/habits-commit-checkpoint/SKILL.md'))) || [])[1];
    assert.ok(survey, 'the checkpoint names its survey command');
    const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'c17-survey-'));
    try
    {
        const git = (...a: string[]): string => execFileSync('git', ['-c', 'user.email=t@example.com', '-c', 'user.name=t', ...a], { cwd: repo, encoding: 'utf8' });
        git('init', '-q');
        for (const f of ['a.md', 'b.md', 'c.md']) fs.writeFileSync(path.join(repo, f), `${f}\n`);
        git('add', '.');
        git('commit', '-qm', 'base');
        git('rm', '-q', 'a.md', 'b.md');
        fs.writeFileSync(path.join(repo, 'c.md'), 'changed\n');
        git('add', 'c.md');
        fs.writeFileSync(path.join(repo, 'new.md'), 'new\n');
        const staged = git('diff', '--cached', '--name-status');
        const out = execFileSync('sh', ['-c', survey], { cwd: repo, encoding: 'utf8' });
        assert.strictEqual(git('diff', '--cached', '--name-status'), staged, 'the survey moved the index');
        assert.match(out, /^new\.md$/m, 'the untracked file is listed');
        assert.match(out, /a\.md/, 'the staged deletion is in the survey');
    }
    finally { fs.rmSync(repo, { recursive: true, force: true }); }
});

// ------------------------------------------------------------------ audit 2026-10-10 C12

// 5e550041: 'a pasted one may still do the job asked' beside 'Never ... pass a pasted secret to a tool' - the session
// took the first, dug the value out of its own transcript after compaction and wrote it to a file. 5e550024: a seed
// password from the project's docs was echoed unprompted, and a password the run created was echoed again.
test('C12: a pasted secret serves its one call only, and a documented seed is cited, never echoed', () =>
{
    const sec = injected('alfred-security');
    assert.match(sec, /a pasted one may do the job it was pasted for, inline in that one call, and is never written to a file or recovered from the transcript later/);
    assert.ok(!sec.includes('pass a pasted secret to a tool'), 'the contradicting clause is gone');
    assert.match(sec, /A documented dev seed is cited by file:line and key, never echoed; an account the run creates at the user's ask is reported once, when made\./);
});

// ------------------------------------------------------------------ audit 2026-10-10 C25 / C07 / C31

// 5e550044: Monitor loaded for a single background suite whose exit re-invoked the model anyway (~168k cache read).
// 5e550043: a foreground `until ... sleep` loop on a sentinel that never matched ran its full 600 s.
// 5e550045: one red spec run took six calls to read - three re-runs and empty greps (~886k cache read).
// 5e550042: a parity question answered 'Yes' from three ledger greps; the user re-asked, and the check found a regression.
test('C25 / C31 / C07: one background command needs no Monitor, a red run is logged once, a completeness verdict scopes itself', () =>
{
    const gates = injected('alfred-quality-gates');
    // audit 2026-10-14 RU04: the one-command / Monitor split rides the first background call's note (shell-guards-own-checks.test.mts RU04)
    assert.match((require('../stack/hooks/shell-guards-command.mts') as typeof import('../stack/hooks/shell-guards-command.mts')).BACKGROUND_NOTE, /one command whose end is all that matters needs nothing more - its exit re-invokes you\. .*a condition inside a run or across several arms takes the `Monitor` tool when you start it/);
    // audit 2026-10-14 RU05: shell-guards.js blocks a foreground sleep loop (shell-guards-own-checks.test.mts poll-loop), so the rule drops the clause
    assert.ok(!gates.includes('sleep loop'), 'a hook-held clause left the rule');
    assert.match(gates, /A red test or build run is captured once to a scratch log \(`<cmd> > <scratch>\/run\.log 2>&1; tail -n 60 <scratch>\/run\.log`\); every later look greps that log, never a re-run\./);
    assert.match(gates, /A verdict that something is complete against a reference \(parity with another app, everything a spec lists\) leads with what its evidence covers/);
});

// ------------------------------------------------------------------ audit 2026-10-10, T4 cross-track (seats)

// 5e550047: 0 docs reads in 18 of 18 seat transcripts under an unconditional START clause; the brief now carries the
// card's docs anchors. 5e550048: 'lint + typecheck green' over 2 prettier-dirty specs the project's CI fails on.
test('T4 cross-track: every seat\'s START reads the brief\'s docs anchors first, and every verifier runs the format check', () =>
{
    const agents = fs.readdirSync(path.join(ROOT, 'stack', 'agents')).filter((f) => f.endsWith('.md')).map((f) => `stack/agents/${f}`);
    const start = registry()['seat-start-docs-anchors'];
    const orienting = agents.filter((f) => read(f).includes('Orient from the project docs at START'));
    assert.strictEqual(orienting.length, 24);
    assert.deepStrictEqual(homes(start).map((h) => h.file).sort(), orienting.sort(), 'every orienting seat reads the anchors first');
    assert.ok(!orienting.some((f) => read(f).includes('Orient from the project docs at START - `<docs-path>')), 'no unconditional clause is left');
    const format = registry()['verifier-format-check'];
    assert.deepStrictEqual(homes(format).map((h) => h.file).sort(), agents.filter((f) => f.endsWith('-verifier.md')).sort());
    for (const f of agents.filter((a) => a.endsWith('-verifier.md')))
        assert.ok(read(f).split('\n').some((l) => /^1\. /.test(l) && l.includes(format.owner.marker)), `${f}: the format check rides check 1`);
});

// ------------------------------------------------------------------ audit 2026-10-14 RU09 / SKC02

// RU09: docs-session.js hands every session and seat the read-by-section route whenever a docs domain exists, so the
// always-on rule keeps only the case the hook cannot speak to - no docs block at all.
test('RU09: the navigation rule leaves the docs route to the session-start block and keeps the no-docs fallback', () =>
{
    const nav = injected('alfred-navigation');
    // audit 2026-10-30 RU-14: docs-session.js pushes no block when its part is off, and a header with no capture, so the
    // absence proves nothing about a capture - the rule keeps only the action.
    assert.ok(nav.includes('- No docs block at session start: say so once and navigate from code.'), nav);
    assert.ok(!nav.includes('means no capture ran'), nav);
    assert.ok(!nav.includes('docs.js where'), 'the where / show route is the hook\'s block');
    assert.match(fs.readdirSync(path.join(ROOT, 'stack', 'hooks')).filter((name) => /^docs-session-.+\.mts$/.test(name)).map((name) => read(`stack/hooks/${name}`)).join('\n'), /names the sections covering a file; .*show <file>#<id>.* prints one/, 'the hook still carries the route');
});

// SKC02: the user's ruling 2026-10-13 (76d40e53) - a commit ask naming anything still owed marks 'Show the diff first';
// the git rule had marked Hold, and the stop-contract hook asks for one mark in every home.
test('SKC02: the git rule and the checkpoint mark the same option on an owed commit ask, pinned in the registry', () =>
{
    const git = squash(read(GIT_SEED));
    assert.ok(git.includes("when it names anything still owed, 'Show the diff first' takes the mark, and every push or publish ask marks holding unless the user's typed words in this exchange asked for that push or publish, a go-ahead to it included."), git);
    assert.ok(!git.includes('holding takes the mark'), 'the old owed-case mark');
    const cp = squash(read('stack/skills/habits-commit-checkpoint/SKILL.md'));
    assert.ok(cp.includes("when the question names anything still owed, 'Show the diff first' takes the mark instead"), 'the checkpoint home');
    const entry = registry()['commit-ask-owed-mark'];
    assert.ok(entry, 'a commit-ask-owed-mark pin');
    assert.deepStrictEqual(homes(entry).map((h) => h.file).sort(), [GIT_SEED, 'stack/skills/habits-commit-checkpoint/SKILL.md']);
});

// ------------------------------------------------------------------ audit 2026-10-14 RU03

// RU03: the credentials section restated the guards' own block texts - the value ask with its receipt (guard-secret-value.js
// askLine, on every denial; since swap 1 the host's own Read ask, askOrDeny, and no receipt) and the rotate ask's once-per-exposure switch (guard-stop-contract.js) - which arrive exactly when
// they apply. The rule keeps every constraint; the Read-deny coverage line, which changes no model action, is a maintainer note.
test('RU03: the credentials section keeps its constraints and leaves the ask, the receipt and the switch to the guards', () =>
{
    const sec = injected('alfred-security');
    for (const gone of ['ROTATE_ASK', 'once per exposure', 'SECRET-READ-ALLOW', 'When the VALUE', 'nested key', 'Read rules cover'])
        assert.ok(!sec.includes(gone), `the always-on copy still carries '${gone}'`);
    for (const kept of ['End the turn on the ask (rotate now / acknowledge and defer), never on prose.', "(the secret guard's `--presence` view - its denial prints the command)",
        'a pasted one may do the job it was pasted for, inline in that one call', '`.secrets`', '`--with-sensitive`', 'never a fragment of the value',
        'Each rotation option names its site, action and command itself'])
        assert.ok(sec.includes(kept), `the constraint '${kept}' stays`);
    assert.ok(squash(rule('alfred-security')).includes('`guard-secret-value.js` covers those by content'), 'the coverage line is a maintainer note');
    // the command file and every part split out of it (a negative read must reach the parts too)
    const guardFiles = fs.readdirSync(path.join(ROOT, 'stack/hooks')).filter((f) => /^guard-secret-value-[a-z0-9-]+\.mts$/.test(f));
    assert.ok(guardFiles.includes('guard-secret-value-steps-2.mts'), 'a part named with a digit is read too');
    const guard = guardFiles.map((f) => read(`stack/hooks/${f}`)).join('\n');
    assert.ok(guard.includes('in this transcript permanently') && !guard.includes('SECRET-READ-ALLOW'), 'the Read ask says what allowing costs, and no receipt is named (swap 1)');
    const stop = read('stack/hooks/guard-stop-contract-command.mts');
    assert.ok(stop.includes('This ask comes once') && stop.includes('guard-stop-contract:rotate in ALFRED_CODE_HOOKS_OFF turns it off'), 'the rotate ask names its switch');
    assert.strictEqual(registry()['secret-read-allow-receipt'], undefined, 'the registry entry went with the receipt');
});

// 2026-11-10 (the user's report on 2.9.0, task-solve): a stop's ask met with a question came back with the same ask
// attached, three times. The rule: a question at an open ask is answered in prose and the turn ends.
test('alfred-interaction: a question at an open ask is answered and the turn ends', () =>
{
    assert.ok(injected('alfred-interaction').includes(squash('When the user meets an open ask with a question - typed into Other, or given with a rejection, or typed after one - answer it in prose and end the turn: no AskUserQuestion that turn and no offer, the decision stays open, and its ask comes back when their next message picks, approves or says go on. A clarifying question back is fine.')));
});

// Workspace stage 4c: the canary is native, so check 33 counts it, and it quotes the loader's own block lines.
test('surface: check 33 counts the canary\'s text', () =>
{
    const { alwaysOnSurface } = require('../scripts/always-on-surface.mts') as typeof import('../scripts/always-on-surface.mts');
    const without = alwaysOnSurface({ canaryFile: path.join(ROOT, 'no-such-canary.md') });
    const withIt = alwaysOnSurface();
    assert.strictEqual(withIt.rules - without.rules, injectedRuleText(read('stack/alfred-rules.canary.md')).length);
    assert.strictEqual(withIt.total - without.total, withIt.rules - without.rules);
});

test('canary: the text names where the rules are, the marker and the two commands that fix a missing rule', () =>
{
    const text = squash(read('stack/alfred-rules.canary.md'));
    for (const phrase of ['.claude/rules', 'alfred-code marker', '/alfred-code:update', '/alfred-code:status'])
        assert.ok(text.includes(phrase), `the canary names '${phrase}'`);
});

test('quality gates: a line keeps its layout unless the task or the formatter changes it', () =>
{
    const bullet = '- Leave a line\'s layout as it is - its wrapping, indentation, quotes and trailing commas - unless the task changes that line or the project\'s formatter rewrote it: a hand re-wrap of an untouched line is noise in the diff.';
    assert.ok(rule('alfred-quality-gates').includes(bullet));
});

// 2026-11-19, the user's ask: answers in ASD-STE100 style - its writing rules (20 words an instruction, 25 a description,
// active voice, one instruction a sentence, one word one meaning), never its dictionary - beside the answer budget, which
// stays; in another language the same rules as plain-language principles.
test('alfred-interaction: answers follow the ASD-STE100 writing rules, the answer budget kept', () => {
    const style = (injected('alfred-interaction').split('## Communication style')[1] ?? '').split('## Asking the user')[0] ?? '';
    assert.match(style, /\*\*Write in the style of ASD-STE100 \(Simplified Technical English\): use its writing rules, not its dictionary\.\*\*/);
    assert.match(style, /Keep an instruction to 20 words or fewer and a description to 25 or fewer\./);
    assert.match(style, /Use the active voice\. Give one instruction in each sentence, in the command form; a condition goes first, then a comma\./);
    assert.match(style, /Prefer a common word to a rare one\./);
    assert.match(style, /Code, commands, quotes and a fixed report line keep their own form\./, 'a report contract keeps its wording');
    assert.match(style, /Use one word for one meaning, and the same word each time\./);
    assert.match(style, /In another language, apply the same rules as plain-language principles\./);
    assert.match(style, /at most 900 characters of prose, near 150 words, and bullets count\./, 'the answer budget is exact');
    assert.match(style, /Lead with 3 sentences or fewer; the rest is bullets\./);
    assert.match(style, /the rest is bullets\. A short reply too: a fourth sentence becomes a bullet\./, 'a short reply keeps the lead limit');
    assert.match(style, /Write no process talk\. Answer the question asked\. Leave out the parts it did not ask for, such as size, risks and other ways\./, 'unasked sections stay out');
    assert.match(style, /Cut an over-budget draft in this order\. The order: facts an earlier reply gave, parts the question did not ask for, what did not change\. Count again before you send/);
    assert.ok(style.indexOf('900 characters of prose') < style.indexOf('ASD-STE100'), 'the budget is stated first');
    assert.doesNotMatch(style, /about 900 characters of prose|3 sentences plus bullet points/, 'the old soft wording is gone');
    assert.match(style, /labels it in the first sentence, in parentheses\. The label is '\(high confidence\)', '\(medium confidence - <what is not verified>\)' or '\(low confidence - <why>\)'\./);
    assert.match(style, /one from memory or another session is labeled recalled\./, 'the source rule stays');
});

// The verbs the interaction rule's instructions open on; a sentence opening on one of them is an instruction.
const INSTRUCTION_VERBS = /^(?:Lead|Cut|Count|Never|Verify|Keep|Use|Give|Write|Name|Put|Label|Say|State|Ask|Add|Drop|Fit|Trim|Read|Run|Check|Make|Take|Leave|Send|End|Open|Close|Start|Do|Don't)\b/;
const opensOnVerb = (sentence: string): boolean => INSTRUCTION_VERBS.test(sentence.trim());

test('alfred-interaction: every budget and confidence sentence keeps the house limits', () => {
    const style = (rule('alfred-interaction').split('## Communication style')[1] ?? '').split('## Asking the user')[0] ?? '';
    const lines = style.split('\n').filter((l) => l.startsWith('- **Answer budget') || l.startsWith('- Confidence:'));
    assert.strictEqual(lines.length, 2, 'the budget bullet and the confidence bullet are found');
    const text = lines.map((l) => l.replace(/^- /, '')).join(' ').replace(/\*\*/g, '');
    for (const raw of text.split(/(?<=[.!?])\s+(?=[A-Z'(])/)) {
        // A quoted list is a quote, and quotes keep their own form (the ASD-STE100 bullet), so it counts as one word.
        const sentence = raw.replace(/\([^()]*'[^()]*\)/g, 'LIST');
        const words = sentence.trim().split(/\s+/).length;
        assert.ok(words <= 25, `${words} words, over 25: ${sentence.slice(0, 80)}`);
        // An instruction - a sentence that opens on its verb - keeps to 20 words (the ASD-STE100 bullet).
        if (opensOnVerb(sentence)) assert.ok(words <= 20, `an instruction of ${words} words, over 20: ${sentence.slice(0, 80)}`);
    }
    assert.ok(opensOnVerb('Cut an over-budget draft in this order.') && opensOnVerb('Never trim a field.'), 'an imperative is found');
    assert.ok(!opensOnVerb('Code, tables and command output do not count.') && !opensOnVerb('Only the user\'s own message lifts it.'), 'a description is not an instruction');
});

// Session audit 2026-11-27 (A2c, T01): the auto-run picks follow the user's stated rules, and a read past the workspace needs a yes.
test('A2c: the Recommended option follows the user, a wait is marked and kept, and an unchecked claim is low confidence', () => {
    const text = injected('alfred-interaction');
    for (const clause of [
        "Check a Recommended option against every rule the user stated this conversation and any unactioned request: an option against one is never marked, and a contradiction marks the safe option.",
        "A push or a publish the user's prompt asked for is the Recommended option, not a hold - unless the fresh review left a BLOCKER or MATERIAL open.",
        'While a wait runs, recommend the next work, never idling.',
        "An ask that must wait opens 'waits for you: <why>' and keeps its mark - only for a hard stop, a standing rule, privacy or another person's data or access (a client's or a customer's contact fields, a role that sees another user's records), money, deleting data on the user's machine that the user did not name and this run did not make (simulators, app data), an act that cannot be undone, or a project ask (which projects).",
        "A claim that no tool could check this session is labelled '(low confidence - <why>)'.",
    ]) assert.ok(text.includes(squash(clause)), clause.slice(0, 60));
});

test('T01: a read or a write past the workspace needs the yes first', () => {
    assert.ok(injected('alfred-security').includes("A read or a write past the workspace - another project's files or its database included - needs the user's yes first, unless AllowWriteOutside lists the folder."));
});

// Session audit 2 (C9, N07, N08): the two cases that wait are named outright, since an auto-run pick showed a client's
// contact fields and another auto-run deleted simulators the user had not named.
test('C9: the waits-for-you kinds name another person\'s data or access and an unnamed delete', () =>
{
    const text = injected('alfred-interaction');
    const from = text.indexOf("An ask that must wait opens 'waits for you: <why>'");
    assert.ok(from >= 0, 'the wait bullet is found');
    const line = text.slice(from, text.indexOf(' - The markers hooks read', from));
    assert.ok(line.includes("privacy or another person's data or access (a client's or a customer's contact fields, a role that sees another user's records)"), 'N07: another person\'s data or access, with no lone privacy');
    assert.ok(line.includes("deleting data on the user's machine that the user did not name and this run did not make (simulators, app data)"), 'N08: an unnamed delete, never the run\'s own files');
    // final review M2: regenerable data (a cache) is no critical moment
    assert.ok(!/caches/.test(line), 'M2: caches are not named as an unnamed delete');
    assert.ok(!/privacy, another person/.test(line), 'privacy does not stand alone');
    assert.ok(line.includes('an act that cannot be undone, or a project ask'), 'the old closing kind stays');
});

// Session audit 2 (C12, N09): a UI change was called done without being opened in the running app.
test('C12: a UI change is opened in the running app before done, or the close names it as unseen', () =>
{
    assert.ok(injected('alfred-quality-gates').toLowerCase().includes('a ui change is opened in the running app (the browser or simulator tools) before done, or the close names it as unseen'));
});

// Session audit 2 (C13, N15): a typed instruction met a standing project rule and the agent followed one without asking.
test('C13: when a typed instruction meets a standing project rule, ask once which wins, the typed side marked (Recommended), then name the ruling back as a preference to save', () =>
{
    const t = injected('alfred-preferences').toLowerCase();
    // final review M1: the ask names a recommended side - the typed instruction's - unless the rule guards a hard stop
    assert.ok(t.includes("when a typed instruction meets a standing project rule, ask once which wins, the typed instruction's side marked (recommended) unless the rule guards a hard stop, security, privacy, money or an act that cannot be undone, then name the ruling back as a preference to save"));
});

// Field fixes W3.3, W3.1, W3.8, W3.5: the ask rules the guard enforces, a repeated shape named for capture, a picked flow run in place.
test('W3.3: alfred-interaction carries no via-Other wording', () =>
{
    const text = injected('alfred-interaction');
    assert.doesNotMatch(text, /via Other/);
    assert.ok(text.includes('An approval ask follows the text it approves in the same reply.'));
    assert.ok(text.includes('goes in the reply as a command, never as the marked option'));
});

test('W3.8: a repeated deliverable shape is named back for capture on its second ask', () =>
{
    assert.ok(injected('alfred-interaction').includes("kept as the session default and named back as `/capture-preferences <the shape>` on its second ask"));
});

test('W3.5: habits-execution-strategy runs a picked flow in place', () =>
{
    const skill = squash(fs.readFileSync(path.join(import.meta.dirname, '..', 'stack', 'skills', 'habits-execution-strategy', 'SKILL.md'), 'utf8'));
    assert.match(skill, /A pick of 'Start' is the user's consent: Read the flow's SKILL\.md \(`skills\/<flow>\/SKILL\.md` under the account's config folder, else `\.claude\/skills\/<flow>\/SKILL\.md` in the project\) and run it in this chat, as `mode-auto-run` route 1 does\./);
    assert.match(skill, /When the flow sizes the task `cross`, or the pick is `\/task-solve-cross`, that command stays the user's to type\./);
    assert.doesNotMatch(skill, /A flow whose size row names another command/);
    assert.match(skill, /Give the typed command also where the user asks for a new chat\./);
    assert.doesNotMatch(skill, /'Start' hands the user the command to type/);
});

test('A command only the user can run is handed over once, and a seeming failure is checked, not asked about', () =>
{
    assert.match(injected('alfred-interaction'), /Hand a user-only command over once; if it seems to fail, check the state yourself\./);
});

// ------------------------------------------------------------------ field-fixes W3.9

// 2026-12-17: the markdown rule's second paragraph is shorter; the carve-out, the first action,
// the docs-as-code line, the receipt and the one-line skip stay. The M66 and shared-rules pins (the receipt, the
// compaction clause, the attach reason) hold the paragraph to 170 chars saved (213 before the in-context skip came back), not the plan's 300.
test('W3.9: the markdown-docs rule is 170 chars shorter and keeps its pinned parts', () =>
{
    const md = injected('markdown-docs');
    assert.ok(md.length <= 1555 - 170, `markdown-docs injects ${md.length} chars`);
    assert.ok(md.includes('The generated docs root is NOT governed here'), 'the carve-out');
    assert.ok(md.includes('the FIRST action after this rule attaches is the `markdown-style` Skill call'), 'the first action');
    assert.match(md, /`docs-as-code`/);
    assert.match(md, /Name the skill you loaded, or say it was already in context/);
    assert.match(md, /or the edit is a one-line tweak/);
    assert.match(md, /superpowers plan/);
});

test('W3.9: the markdown-docs rule states the in-context skip its compaction clause refers to', () =>
{
    assert.match(injected('markdown-docs'), /skip it when it is already in context or the edit is a one-line tweak/);
});

// D1.4 (kg-findings, 2026-12-19): under auto-run a waiting act is parked and an approval is never a wait.
test('D1.4: under auto-run a waiting act is parked and an approval is never a wait', () =>
{
    const text = injected('alfred-interaction');
    assert.ok(text.includes('Under auto-run a present user gets that one; the others are parked and listed under Left for you.'));
    assert.ok(text.includes('A spec, design or plan approval is never written as waits for you under auto-run: auto-run approves it.'));
    assert.ok(text.includes('`Approve` or `Build as planned`'), 'the markers bullet names the approval labels');
});
