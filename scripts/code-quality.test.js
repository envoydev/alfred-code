// @ts-check
'use strict';
// Task 23: the code-quality capture and its seat mirror the architecture-quality pair, judged against
// the rules the quality loop already carries - the numbered prompts under <docs-path>/quality/loops/, the
// convention rules and the recorded code style. The quality loop takes the architecture loop's shape
// (analyze -> fix by tier -> loop), and an existing loops/ folder keeps working both ways: as the
// capture's rule source, and through the numbered-prompt run kept as the STAGED mode.
const test = require('node:test');
// 2.1.5 M5: no inherited stack env, entrypoint or project dir, and the suite fails on a write under os.tmpdir()'s docs root.
require('./hook-test-env.mts').isolateHookSuite();
const { verdictResult } = require('./hook-test-env.mts');
delete process.env.CLAUDE_CODE_ENTRYPOINT; // the runner's own entrypoint (sdk-cli under claude -p) never decides a case - hook-prelude.mts unattended()
const assert = require('node:assert');
const { readClaudeDocs } = require('./claude-docs.mts');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { placement, CORE } = require('./plugin-placement.mts');

/** @typedef {{ name: string, model: string, description: string, tools: string, disallowedTools: string } & Record<string, string>} Frontmatter */
/** @typedef {{ skills: string[], agents: string[] }} Placed */
/** @typedef {{ library: Placed, plugins: Record<string, Placed> }} Placement */

const ROOT = path.join(__dirname, '..');
/** @param {string} rel */
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
/** @param {string} rel */
const exists = (rel) => fs.existsSync(path.join(ROOT, rel));
/** @param {string} s */
const squash = (s) => s.replace(/\s+/g, ' ');
/**
 * @param {string} text
 * @returns {Frontmatter}
 */
const frontmatter = (text) =>
{
    const block = /^---\n([\s\S]*?)\n---\n/.exec(text);
    assert.ok(block, 'a frontmatter block');
    const keys = /** @type {Frontmatter} */ ({});
    for (const line of /** @type {string} */ (block[1]).split('\n'))
    {
        const m = /^([a-z-]+):\s*(.*)$/.exec(line);
        if (m) keys[/** @type {string} */ (m[1])] = /** @type {string} */ (m[2]).replace(/^"(.*)"$/, '$1');
    }
    return keys;
};
/** @param {string} text */
const body = (text) => text.replace(/^---\n[\s\S]*?\n---\n/, '');

// 2026-10-29: the capture is capture-quality's code-quality part - a reference beside the router skill.
const ROUTER = 'stack/skills/capture-quality';
const CAPTURE = `${ROUTER}/references/code-quality.md`;
const ARCH_CAPTURE = `${ROUTER}/references/architecture-quality.md`;
const LOOP = 'stack/skills/loop-code-quality';
const SEAT = 'stack/agents/code-quality-analyzer.md';

// A loops/ folder exactly as the 1.x bootstrap seeded it, plus what a project adds over time: a stage
// of its own (numbered 10, so a lexical sort would misplace it), the run's own records, and a note.
function seededLoops()
{
    const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'code-quality-loops-')));
    const loops = path.join(dir, '.claude', 'docs', 'quality', 'loops');
    fs.mkdirSync(loops, { recursive: true });
    for (const f of ['0.fix-discipline.md', '1.structure.md', '2.code-quality.md', '3.naming.md', '4.logging.md', '5.comments.md',
        '10.security.md', 'RUN-STATE.md', 'DECISIONS.md', 'notes.md'])
        fs.writeFileSync(path.join(loops, f), `# ${f}\n`);
    return { dir, loops, rm: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

// The shipped command, run as written - the text a session copies is the thing under test.
/** @param {string} text */
const bashBlocks = (text) => [...text.matchAll(/```bash\n([\s\S]*?)```/g)].map((m) => /** @type {string} */ (m[1]));
/**
 * @param {string} script
 * @param {string} cwd
 */
const runBash = (script, cwd) => spawnSync('bash', ['-c', script], { cwd, encoding: 'utf8' });

test('the capture and its seat are copies, placed by the rule that places the architecture-quality pair', () =>
{
    // Every skill and every seat is a project copy; the core carries neither.
    const p = /** @type {Placement} */ (placement());
    const core = /** @type {Placed} */ (p.plugins[CORE]);
    for (const s of ['capture-quality', 'loop-architecture-quality', 'loop-code-quality'])
    {
        assert.ok(p.library.skills.includes(s), `${s} is a project copy`);
        assert.ok(!core.skills.includes(s), `${s} rides no plugin`);
    }
    for (const a of ['architecture-analyzer', 'code-quality-analyzer'])
    {
        assert.ok(p.library.agents.includes(a), `${a} is a project copy`);
        assert.ok(!core.agents.includes(a), `${a} rides no plugin`);
    }

    const recs = JSON.parse(read('meta/recommendations.json'));
    assert.ok(recs.always.skills.includes('capture-quality'), 'seeded where the quality loop is');
    assert.ok(recs.always.skills.includes('loop-code-quality'));
    assert.ok(recs.always.agents.includes('code-quality-analyzer'), 'the capture seeds the seat it fans out');

    const manifest = JSON.parse(read('meta/stack-manifest.json'));
    assert.ok(manifest.skills.some((/** @type {{ name: string, note: string }} */ s) => s.name === 'capture-quality' && /CODE-ASSESSMENT\.md/.test(s.note)), 'manifest skill row');
    assert.ok(manifest.agents.some((/** @type {{ file: string, note: string }} */ a) => a.file === 'code-quality-analyzer.md' && /read-only/.test(a.note)), 'manifest agent row');

    const graph = JSON.parse(read('meta/stack-graph.json'));
    assert.ok(graph.skills['capture-quality'], 'graph skill node');
    assert.ok(graph.agents['code-quality-analyzer'], 'graph agent node');

    const entries = JSON.stringify(JSON.parse(read('meta/plugin-entries.json')));
    assert.ok(!entries.includes('./stack/skills/capture-quality"'), 'the skill is a project copy - no entry lists it');
    assert.ok(!entries.includes('./stack/agents/code-quality-analyzer.md"'), 'the seat is a project copy - no entry lists it either');

    // The loop invokes the capture as a Skill call, so it carries no disable-model-invocation - and the
    // generated usage policy lists it with the orchestration skills, marked as the by-design exception.
    const inventory = read('stack/skills/capture-awareness/scripts/awareness-state-command.mts');
    const set = /const MODEL_INVOCABLE_BY_DESIGN = new Set\(\[([^\]]*)\]\)/.exec(inventory);
    assert.ok(set && /** @type {string} */ (set[1]).includes("'capture-quality'"), 'the capture is model-invocable by design');
});

test('the seat is a read-only sonnet support seat whose findings each name a file:line and a rule', () =>
{
    const text = read(SEAT);
    const fm = frontmatter(text);
    assert.strictEqual(fm.name, 'code-quality-analyzer');
    assert.strictEqual(fm.model, 'sonnet', 'pinned like the other support seats');
    assert.match(fm.description, /^Use /);
    // what the seat holds as Claude Code resolves it: a whole-server grant minus its removals (scripts/seat-tools.mts)
    const tools = [...require('./seat-tools.mts').effectiveTools(fm.tools, fm.disallowedTools)];
    for (const banned of ['Edit', 'Write', 'MultiEdit', 'NotebookEdit', 'Agent', 'Task'])
        assert.ok(!tools.includes(banned), `a read-only seat carries no ${banned}`);
    // built-in tools only since 2026-10-24: the LSP and grep locate, Bash reads git
    for (const need of ['Read', 'Grep', 'Glob', 'Bash', 'Skill', 'LSP'])
        assert.ok(tools.includes(need), `the seat is granted ${need}`);
    assert.ok(!tools.some((t) => t.startsWith('mcp__')), 'no MCP server');

    const b = squash(body(text));
    assert.match(b, /status: CHARACTERIZED \| PARTIAL \| BLOCKED/, 'a routable status line');
    assert.match(b, /`F \| <severity> \| <file:line> \| <rule> \| <what breaks[^`]*> \| <smallest fix>`/, 'one finding per line, in the pinned shape');
    assert.match(b, /never trimmed/, 'every finding is listed');
    assert.match(b, /Read-only/);
    assert.match(b, /says it covers/, 'loads the convention skills by description');
    assert.match(b, /deterministic scan/, 'an enumerable class pairs the audit with a scan');

    // It judges only what it was handed: a convention skill loads because a handed rule names it,
    // never because the module happens to hold that file family.
    assert.match(b, /Judge only the rules the dispatch handed you/);
    assert.match(b, /only when a handed convention rule names it/);
    assert.doesNotMatch(b, /for each file family the module holds/, 'no skill loaded by file family alone');
    // N modules' reports all land in the judging session, so each has a ceiling like the architecture seat's.
    const report = squash(text.slice(text.indexOf('## Report')));
    assert.match(report, /the whole report under ~1\.5k tokens/);
    assert.match(report, /fold by rule/);
    // The description names where each thing it does not do goes.
    for (const dest of ['architecture-analyzer', 'test-coverage-analyzer', 'code-style-analyzer'])
        assert.ok(fm.description.includes(dest), `the seat's description sends its neighbour's work to ${dest}`);
});

test('the capture writes only quality/CODE-ASSESSMENT.md, fresh every run, and ORIENT -> GATHER -> JUDGE -> RE-GATHER -> WRITE -> REPORT', () =>
{
    const fm = frontmatter(read(`${ROUTER}/SKILL.md`));
    assert.strictEqual(fm.name, 'capture-quality');
    assert.match(fm.description, /^Use when /);
    assert.match(fm.description, /Not for /);
    assert.ok(!('disable-model-invocation' in fm), 'the loop invokes it');
    assert.ok(fm.description.length <= 160, 'lint 15c cap');

    const text = read(CAPTURE);
    assert.ok(!/^---\n/.test(text), 'a part reference carries no frontmatter');
    const b = squash(text);
    let at = -1;
    for (const step of ['### 1. ORIENT', '### 2. GATHER', '### 3. JUDGE', '### 4. RE-GATHER', '### 5. WRITE', '### 6. REPORT'])
    {
        const i = b.indexOf(step);
        assert.ok(i > at, `${step} follows the step before it`);
        at = i;
    }
    assert.match(b, /`<docs-path>\/quality\/CODE-ASSESSMENT\.md`/);
    assert.match(b, /The only file you write/);
    assert.match(b, /recomputed domain[^.]*`notOwned`/);
    assert.match(b, /code-quality-analyzer/, 'the seat it fans out');
    assert.match(b, /`<docs-path>\/quality\/loops\/`/, 'rule source: the numbered prompts');
    assert.match(b, /`<docs-path>\/preferences\/PROJECT-CODE-PREFERENCES\.md`/, 'rule source: the recorded style');
    assert.match(b, /convention rules/, 'rule source: the stack convention rules');
    assert.match(b, /No `loops\/` folder[^.]*: say so[^.]*judge against the other sources alone \(`PERSONAL-CODE-PREFERENCES\.md`, `PROJECT-CODE-PREFERENCES\.md`, the convention rules\)/, 'the fallback is said, not silent, and keeps the preferences');
    // Skill audit 2026-10-20b P3: an ARCHITECTURE-PREFERENCES breach is the architecture-quality capture's - one fact, one doc.
    assert.match(b, /check --all --area code` once/);
    assert.match(b, /An `ARCHITECTURE-PREFERENCES\.md` entry is the architecture-quality capture's to record: one a seat meets is a `handoff:` line here/);
    assert.match(b, /Hard cap: 3 gather rounds/);
    assert.match(b, /Deliberate only, never mid-build|deliberate only, never mid-build/i);
    for (const field of ['`References:`', '`Rules:`', '`Decisions:`', '`Findings gate:`', '`Write:`', '`Model:`'])
        assert.ok(b.includes(field), `the REPORT receipt carries ${field}`);
    assert.match(b, /Read `references\/code-quality-doc-shape\.md` before JUDGE/);

    // GATHER fans out ONE seat PER MODULE, in parallel - judged on the step's body, not its heading.
    const raw = text;
    const gatherAt = raw.indexOf('### 2. GATHER');
    const gather = squash(raw.slice(raw.indexOf('\n', gatherAt), raw.indexOf('### 3. JUDGE')));
    assert.match(gather, /Dispatch code-quality-analyzer per module/, 'one seat per module');
    assert.match(gather, /in a single message/, 'the module seats go out in parallel');
    // The decision log is read, never written - the rule stated as the hard rule it is.
    assert.match(b, /\*\*Reads decisions, never writes them - hard rule\.\*\*/);
    // No rule source at all: stop, write nothing - a doc judged against nothing reads as clean code.
    assert.match(b, /\*\*No rule source at all - stop\.\*\*[^*]*writing nothing/);
    assert.match(b, /No rule source at all - stop\.\*\*[^*]*`\/capture-preferences`[^*]*`\/capture-awareness project-code-style`[^*]*`\/loop-code-quality`/, 'and names the three ways to get rules, all slash-typed');
    // A remediation is checked against the OTHER handed rules, or the loop oscillates between them.
    const judge = squash(raw.slice(raw.indexOf('### 3. JUDGE'), raw.indexOf('### 4. RE-GATHER')));
    assert.match(judge, /Cross-check every Must-fix remediation against the other rules/);
    assert.match(judge, /Cross-check[^]*precedence[^]*tiered structural/);
    // The neighbours with their destinations live in the body's When to use (the 160-char description cannot hold them).
    const whenToUse = raw.slice(raw.indexOf('## When to use'), raw.indexOf('## Execution modes'));
    assert.ok(whenToUse.length > 0, 'the body has a When to use section before Execution modes');
    for (const dest of ['/loop-code-quality', 'the architecture-quality part', '/capture-awareness project-code-style', 'review-security', 'task-verify-code'])
        assert.ok(whenToUse.includes(dest), `Not for ... (${dest})`);
    assert.match(squash(read(ARCH_CAPTURE).slice(read(ARCH_CAPTURE).indexOf('## When to use'))), /the code-quality part/,
        'the architecture-quality part sends code quality to its neighbour');
});

test('the doc shape ties every finding to file:line and to the rule it breaks, outside the docs engine', () =>
{
    const shape = read(`${ROUTER}/references/code-quality-doc-shape.md`);
    const head = shape.split('\n').slice(0, 15).join('\n');
    assert.match(head, /## Contents/, 'a reference over 100 lines opens with its contents');
    const s = squash(shape);
    for (const section of ['## Rule sources', '## The findings gate', '## The count rule', '## The three buckets', '## The shape', '## Format discipline', '## Write mechanics'])
        assert.ok(s.includes(section), `doc-shape carries ${section}`);
    assert.match(s, /pass all four questions or it is not a finding/);
    assert.match(s, /an output, never a target/);
    assert.match(s, /recomputed domain[^.]*`notOwned`/);
    assert.match(s, /Target: ~300 lines/);
    assert.match(s, /As of: <branch>@<short-sha>, <YYYY-MM-DD>/);
    assert.match(s, /All three absent[^.]*stops[^.]*writes nothing/, 'no rule source at all is a stop, not a clean result');
    // The worked entry is the shape a run copies: a rule, a file:line, a severity, a tier, a remediation.
    const entry = /> \*\*C\d+ - [\s\S]*?\*\*Tier\*\* - (small|substantial|structural)\./.exec(shape);
    assert.ok(entry, 'one worked Must-fix entry');
    assert.match(entry[0], /\*\*Rule\*\* - `loops\/\d+\.[a-z-]+\.md`/, 'the entry names the loops prompt it breaks');
    assert.match(entry[0], /`[\w/.-]+\.\w+:\d+`/, 'the entry is located at file:line');
    assert.match(entry[0], /\*\*Severity\*\* - (BLOCKER|MAJOR|MINOR)/);
    assert.match(entry[0], /\*\*Remediation\*\* - /);
});

test('a quality/ folder with no watch.json is no docs domain - the engine never sections or versions it', () =>
{
    const { repo, HOOKS } = require('./docs-fixture.mts');
    const r = repo();
    const ENGINE = require.resolve(path.join(HOOKS, 'docs.js'));
    const saved = { dir: process.env.CLAUDE_PROJECT_DIR, docs: process.env.ALFRED_CODE_DOCS_PATH };
    try
    {
        r.write('.claude/docs/architecture/watch.json', '{}');
        r.write('.claude/docs/quality/ARCHITECTURE-ASSESSMENT.md', '# x');
        r.write('.claude/docs/quality/CODE-ASSESSMENT.md', '# x');
        delete require.cache[ENGINE];
        process.env.CLAUDE_PROJECT_DIR = r.root;
        process.env.ALFRED_CODE_DOCS_PATH = '.claude/docs';
        assert.deepStrictEqual(require(ENGINE).domains(), ['architecture']);
    }
    finally
    {
        delete require.cache[ENGINE];
        if (saved.dir === undefined) delete process.env.CLAUDE_PROJECT_DIR; else process.env.CLAUDE_PROJECT_DIR = saved.dir;
        if (saved.docs === undefined) delete process.env.ALFRED_CODE_DOCS_PATH; else process.env.ALFRED_CODE_DOCS_PATH = saved.docs;
        r.rm();
    }
    // audit 2026-10-30 RU-05 moved this pin: the docs-root rule names the `quality/` domain, and the capture that writes
    // both assessments names them beside each other in its parts table
    assert.match(squash(read('stack/rules/alfred-docs-root.md')), /each capture in the domain folder its skill names \([^)]*`quality\/`[^)]*\)/);
    const capture = read('stack/skills/capture-quality/SKILL.md');
    assert.match(capture, /`<docs-path>\/quality\/ARCHITECTURE-ASSESSMENT\.md`[^\n]*\n[^\n]*`<docs-path>\/quality\/CODE-ASSESSMENT\.md`/, 'capture-quality names both beside each other');
});

test('capture-quality names the coverage doc and its raw folder in quality/, and no home names the old test-coverage/ folder', () =>
{
    // audit 2026-10-30 RU-05 moved the two names from the docs-root rule to the capture that writes them
    const capture = read('stack/skills/capture-quality/SKILL.md');
    assert.ok(capture.includes('`<docs-path>/quality/COVERAGE-QUALITY.md`, `<docs-path>/quality/coverage-raw/`'));
    for (const text of [squash(read('stack/rules/alfred-docs-root.md')), capture])
        assert.doesNotMatch(text, /`test-coverage\/`/);
});

test('an existing loops folder is the capture\'s rule source: numbered stages in numeric order, never the fix discipline or the run records', () =>
{
    const block = bashBlocks(read(CAPTURE)).find((b) => b.includes('<docs-path>/quality/loops'));
    assert.ok(block, 'the capture ships its rule-source command');
    const script = block.replace(/<docs-path>/g, '.claude/docs');

    const f = seededLoops();
    try
    {
        const out = runBash(script, f.dir);
        assert.strictEqual(out.status, 0, out.stderr);
        assert.deepStrictEqual(out.stdout.trim().split('\n'),
            ['loops: present', '1.structure.md', '2.code-quality.md', '3.naming.md', '4.logging.md', '5.comments.md', '10.security.md']);

        for (const x of fs.readdirSync(f.loops)) fs.rmSync(path.join(f.loops, x));
        assert.deepStrictEqual(runBash(script, f.dir).stdout.trim().split('\n'), ['loops: present'], 'an empty folder lists no rule');

        fs.rmSync(f.loops, { recursive: true });
        assert.deepStrictEqual(runBash(script, f.dir).stdout.trim().split('\n'), ['loops: absent'], 'absence is said, never an empty list');
    }
    finally { f.rm(); }
});

test('the numbered-prompt run stays reachable as the STAGED mode, over the same folder', () =>
{
    const loop = squash(body(read(`${LOOP}/SKILL.md`)));
    assert.match(loop, /\*\*STAGED\*\*/, 'the mode is named');
    assert.match(loop, /`\/loop-code-quality staged/, 'reached by naming it in the invocation');
    assert.match(loop, /`RUN-STATE\.md`/, 'a staged run in progress resumes staged');
    assert.match(loop, /Read `references\/staged-mode\.md`/);

    const staged = read(`${LOOP}/references/staged-mode.md`);
    const s = squash(staged);
    for (const part of ['## DISCOVERY', '## OUTER LOOP', '## INNER LOOP', '## STOP CONDITIONS', '## OUTPUT'])
        assert.ok(s.includes(part), `the staged run keeps ${part}`);
    for (const ref of new Set([...staged.matchAll(/`references\/([a-z-]+\.md)`/g)].map((m) => m[1])))
        assert.ok(exists(`${LOOP}/references/${ref}`), `staged-mode names references/${ref}, which ships`);
    assert.match(read(`${LOOP}/references/stage-close.md`), /staged-mode\.md/, 'the stage close points at the staged run, not the default body');

    // DISCOVERY's own order command, run over a 1.x folder: every numbered file in numeric order.
    const cmd = /`(ls "<LOOP_DIR>" \| sort -t\. -k1,1n)`/.exec(staged);
    assert.ok(cmd, 'the staged run keeps its order command');
    const f = seededLoops();
    try
    {
        const out = runBash(/** @type {string} */ (cmd[1]).replace('<LOOP_DIR>', f.loops), f.dir);
        assert.strictEqual(out.status, 0, out.stderr);
        assert.deepStrictEqual(out.stdout.split('\n').filter((l) => /^\d+\./.test(l)),
            ['0.fix-discipline.md', '1.structure.md', '2.code-quality.md', '3.naming.md', '4.logging.md', '5.comments.md', '10.security.md']);
    }
    finally { f.rm(); }
});

test('the loop runs the capture each round and routes its findings by tier', () =>
{
    const text = read(`${LOOP}/SKILL.md`);
    const fm = frontmatter(text);
    assert.strictEqual(fm['disable-model-invocation'], 'true', 'still /-only');
    assert.match(fm.description, /^Use when /);
    assert.match(fm.description, /Not for /);
    assert.match(fm.description, /staged/, 'the description says where the numbered-prompt run went');

    const b = squash(body(text));
    let at = -1;
    for (const step of ['### 1. ANALYZE', '### 2. TRIAGE + FIX by tier', '### 3. LOOP or STOP'])
    {
        const i = b.indexOf(step);
        assert.ok(i > at, `${step} follows the step before it`);
        at = i;
    }
    assert.match(b, /`capture-quality` with `code-quality <DELEGATED\|INLINE> <target>`/, 'ANALYZE runs the capture part');
    assert.match(b, /`<docs-path>\/quality\/CODE-ASSESSMENT\.md`/);
    // Each tier is judged on its OWN bullet - a match that may span the whole body proves nothing.
    const raw = body(text);
    const region = raw.slice(raw.indexOf('\n- **small**'), raw.indexOf('### 3. LOOP or STOP'));
    const bullets = region.split(/\n- (?=\*\*)/).filter((x) => x.trim());
    /** @param {string} name */
    const tier = (name) =>
    {
        const t = bullets.find((x) => x.startsWith(`**${name}**`));
        assert.ok(t, `the ${name} tier has its own bullet`);
        return squash(t);
    };
    const small = tier('small');
    assert.match(small, /dispatch the matching domain implementer/, 'small goes to a domain implementer, never inline');
    assert.match(small, /batched into one scoped brief/);
    const substantial = tier('substantial');
    let from = -1;
    for (const step of ['domain solution-designer', '`task-verify-plan`', "the user's approval on that plan before building", 'domain implementers', 'domain verifier'])
    {
        const i = substantial.indexOf(step);
        assert.ok(i > from, `substantial: '${step}' comes after the step before it`);
        from = i;
    }
    const structural = tier('structural');
    assert.match(structural, /do NOT auto-apply/);
    assert.match(structural, /```ask [^]*- 'Defer \(Recommended\)'/, 'structural is the user\'s call, an ask template (audit 2026-10-14 SKF-06)');
    // Past the trigger the STOP reconcile offers the fresh session before the capture runs again.
    const stop = squash(raw.slice(raw.indexOf('### 3. LOOP or STOP')));
    assert.match(stop, /reconcile ONCE[^]*When this session is already past the fresh-session trigger, the same fresh-session choice above applies before the capture runs/);
    for (const v of ['SATISFIED', 'PLATEAU', 'CAPPED', 'BLOCKED']) assert.ok(b.includes(`**${v}**`), `verdict ${v}`);
    assert.match(b, /Hard cap: 3 improve rounds/);
    assert.match(b, /references\/anti-gaming-sweep\.md/, 'the never-weaken sweep survives the rework');
    assert.match(b, /references\/bootstrap\.md/, 'a missing folder is still seeded');
    assert.match(b, /never seed[^.]*around/, 'a user-authored folder is never seeded around');

    const mech = squash(read(`${LOOP}/references/loop-mechanics.md`));
    assert.match(mech, /RESUME - loop-code-quality/);
    assert.match(mech, /\*\*Mechanics\*\* - `loop-mechanics\.md: read`/);
    assert.match(mech, /\*\*Anti-gaming\*\*/);

    // The substantial tier is the domain-trio vertical, vendored like the other two loops' copies.
    assert.strictEqual(read(`${LOOP}/references/domain-trio-protocol.md`), read('stack/skills/task-solve-cross/references/domain-trio-protocol.md'));

    // The starter set still ships, so a project without a loops folder is seeded as before. It is a copy
    // source, never a read, so it sits in assets/ rather than references/ (2.1.5 audit M85).
    for (const f of ['fix-discipline.md', 'structure.md', 'code-quality.md', 'naming.md', 'logging.md', 'comments.md'])
    {
        assert.ok(exists(`${LOOP}/assets/loops-starter/${f}`), `starter prompt ${f}`);
        assert.ok(!exists(`${LOOP}/references/${f}`), `starter prompt ${f} left references/`);
    }
    assert.match(squash(read(`${LOOP}/SKILL.md`)), /`assets\/loops-starter\/`/, 'SKILL.md names the starter folder');
    assert.match(squash(read(`${LOOP}/references/bootstrap.md`)), /`assets\/loops-starter\/`/, 'bootstrap copies from it');
    assert.match(squash(read(`${LOOP}/references/staged-mode.md`)), /`assets\/loops-starter\/`/, 'the staged run seeds from it');
});

// The fresh-session guard's roster, read the way lint 29 reads it.
function orchestration()
{
    const m = /^const ORCHESTRATION = \/(.*)\/([a-z]*);$/m.exec(read('stack/hooks/guard-fresh-session-start-command.mts'));
    assert.ok(m, 'the hook carries its ORCHESTRATION line');
    return new RegExp(/** @type {string} */ (m[1]), m[2]);
}

test('every skill the inventory calls orchestration is on the fresh-session guard\'s roster', () =>
{
    const inventory = read('stack/skills/capture-awareness/scripts/awareness-state-command.mts');
    const set = /const MODEL_INVOCABLE_BY_DESIGN = new Set\(\[([^\]]*)\]\)/.exec(inventory);
    assert.ok(set, 'the inventory names its model-invocable orchestration skills');
    const names = [.../** @type {string} */ (set[1]).matchAll(/'([^']+)'/g)].map((x) => /** @type {string} */ (x[1]));
    assert.ok(names.includes('capture-quality'));
    const roster = orchestration();
    for (const name of names)
        assert.match(name, roster, `${name} is orchestration in the inventory, so the guard gates it too`);
});

test('a code-quality capture started past the fresh-session trigger is offered a fresh session first', () =>
{
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cq-fresh-'));
    try
    {
        const env = { ...process.env };
        for (const k of Object.keys(env)) if (k.startsWith('ALFRED_CODE_')) delete env[k];
        env.ALFRED_CODE_GUARD_LEVEL = 'high'; // guard prompt classes (2026-12-03): the fresh-session block is a route block, a deny at the default level; 'high' keeps the ask this case reads
        for (const [k, dir] of /** @type {[string, string][]} */ ([['CLAUDE_CONFIG_DIR', 'acct'], ['CLAUDE_PROJECT_DIR', 'root'], ['ALFRED_CODE_HOOK_LOG_DIR', 'log']]))
        {
            env[k] = path.join(tmp, dir);
            fs.mkdirSync(env[k]);
        }
        // 450k proves the 1M tier and sits past its 400k trigger; 50k is under every trigger.
        /**
         * @param {string} name
         * @param {number} ctx
         */
        const transcript = (name, ctx) =>
        {
            const p = path.join(tmp, `${name}.jsonl`);
            /**
             * @param {string} id
             * @param {Record<string, number>} usage
             */
            const row = (id, usage) => ({ type: 'assistant', message: { id, content: [{ type: 'text', text: 'ok' }], usage } });
            fs.writeFileSync(p, [row(`${name}-floor`, { cache_creation_input_tokens: 20000 }), row(name, { cache_read_input_tokens: ctx })].map((r) => JSON.stringify(r)).join('\n') + '\n');
            return p;
        };
        /**
         * @param {string} skill
         * @param {string} tp
         */
        const call = (skill, tp) => verdictResult(spawnSync(process.execPath, [path.join(ROOT, 'stack', 'hooks', 'guard-fresh-session-start.js')],
            { input: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Skill', tool_input: { skill }, transcript_path: tp }), encoding: 'utf8', env }));
        const hot = call('alfred-code:capture-quality', transcript('hot-code', 450000));
        assert.strictEqual(hot.status, 'ask', 'blocked past the trigger');
        assert.match(/** @type {string} */ (hot.stderr), /^Blocked: alfred-code:capture-quality/);
        assert.match(squash(/** @type {string} */ (hot.stderr)), /ONE AskUserQuestion: start it in a fresh session \(recommended/);
        assert.strictEqual(call('capture-quality', transcript('hot-bare', 450000)).status, 'ask', 'the bare name too');
        assert.strictEqual(call('alfred-code:capture-quality', transcript('cold', 50000)).status, 0, 'under the trigger it runs');
    }
    finally
    {
        fs.rmSync(tmp, { recursive: true, force: true });
    }
});

test('the CLAUDE.md seat counts match the agents on disk', () =>
{
    const n = fs.readdirSync(path.join(ROOT, 'stack', 'agents')).filter((f) => f.endsWith('.md')).length;
    const doc = readClaudeDocs();
    assert.match(doc, new RegExp(`\`stack/agents/\` - ${n} subagents`));
    assert.match(doc, /library items like skills/);
});

test('the shared-rules registry pins the new homes of the loop and capture rules', () =>
{
    const rules = JSON.parse(read('meta/shared-rules.json')).rules;
    /** @param {string} id */
    const sites = (id) => [rules[id].owner, ...(rules[id].sites || [])].map((x) => x.file);
    for (const id of ['findings-gate-four-questions', 'finding-count-is-output'])
        assert.ok(sites(id).includes(CAPTURE), `${id} pins the capture`);
    for (const id of ['loop-round-receipt', 'small-tier-dispatch-consent', 'loop-close-commit-ask', 'mode-ask-at-start', 'fresh-session-at-boundaries'])
        assert.ok(sites(id).includes(`${LOOP}/SKILL.md`), `${id} pins the loop`);
    for (const id of ['domain-trio-protocol-vendored', 'implementer-worktree-step-zero', 'memories-purge-count'])
        assert.ok(sites(id).includes(`${LOOP}/references/domain-trio-protocol.md`), `${id} pins the vendored trio copy`);
    for (const id of ['report-lean', 'serena-overview-file-not-directory', 'on-demand-skill-availability'])
        assert.ok(sites(id).includes(SEAT), `${id} pins the seat`);
});

// 2026-10-13, a consuming project's loop: the architecture loop called the findings capture with 'W2 and W3 built, W1 remains',
// and the capture re-checked those three and patched the old ASSESSMENT.md (two Edits and a sed deletion) instead of
// recomputing it. Both captures write the whole file every run whatever the brief, and both loops hand them no status.
test('the two quality captures write the whole file whatever the brief, and the loops hand them no findings status', () =>
{
    /** @param {string} t */
    const flat = (t) => t.replace(/\s+/g, ' ');
    for (const cap of [ARCH_CAPTURE, CAPTURE])
    {
        const step5 = /** @type {string} */ (/** @type {string} */ (flat(read(cap)).split('### 5. WRITE')[1]).split('### 6.')[0]);
        assert.match(step5, /one Write of the whole file - (?:never a per-claim edit stream: )?no Edit, no `sed`, no patch of the old text, the spill pass included/, cap);
        assert.match(step5, /A calling flow's brief that names what shipped or what remains is context for the (?:REPORT|report), never the scope: a 'reconcile' run still/, cap);
        assert.doesNotMatch(step5, /one batched edit pass/, `${cap}: a recomputed doc has no edit pass`);
    }
    for (const loop of ['stack/skills/loop-architecture-quality/SKILL.md', `${LOOP}/SKILL.md`])
        assert.match(flat(read(loop)), /mode and TARGET only - never a status of the findings \(which shipped, which remain\)/, loop);
});

// 2026-10-22: the preferences hook now hands the code entries to the code-quality analyzer at its start, so the capture
// pasting them too sent them twice; the architecture analyzer was handed no entry at all, so a breach of one with no
// Check: line surfaced only by chance; and the quality loop's line left the preferences out of what the capture judges.
// Then (the user's answer 'Hook pushes the arch doc'): the hook hands the architecture entries too, inside an
// architecture quality run only - the map capture dispatches the same seat to describe the code as it is.
test('the preferences reach each quality seat once: the hook hands the code and the architecture entries, the loop names them', () =>
{
    const capture = squash(read(CAPTURE));
    assert.ok(!capture.includes('hand them to every seat'), 'the capture no longer pastes the entries');
    assert.match(capture, /the preferences hook hands them to each code-quality-analyzer at its start[^.]*so a brief never pastes them/, 'the hook is the one hand-over');
    const seat = squash(read('stack/agents/code-quality-analyzer.md'));
    assert.match(seat, /come at your start from the preferences hook, not in the brief; when none came and `PERSONAL-CODE-PREFERENCES\.md` exists, Read it whole/, 'the seat reads the doc where no hook ran');
    assert.match(seat, /an `A<n>` entry handed beside them is the architecture pair's - a breach of one is a `handoff:` line/, 'an architecture entry stays a hand-off');
    const archCapture = squash(read(ARCH_CAPTURE));
    assert.ok(!archCapture.includes('each brief lists the'), 'the brief no longer lists the entries');
    assert.match(archCapture, /the preferences hook hands each architecture-analyzer the `ARCHITECTURE-PREFERENCES\.md` entries at its start during this run[^.]*so a brief never lists them/, 'the hook is the one hand-over');
    const archSeat = squash(read('stack/agents/architecture-analyzer.md'));
    assert.ok(!archSeat.includes('The dispatch may list'), 'no brief list');
    assert.match(archSeat, /The user's architecture preference entries come at your start from the preferences hook, inside an architecture quality run only[^.]*report each place the code departs from one as a smell naming its id/, 'the analyzer reports a departure by id');
    assert.match(archSeat, /With none handed, leave preferences out of the verdict - a map describes the code as it is/, 'the map run stays a description');
    // Hooks off (the user's answer 'Yes, the brief marks the run'): the quality brief marks the run, and the seat reads the doc itself.
    assert.match(archCapture, /Open each brief with the line `Run: architecture quality`/, 'the brief marks the run');
    assert.match(archSeat, /unless the brief opens with `Run: architecture quality`: then Read `<docs-path>\/preferences\/ARCHITECTURE-PREFERENCES\.md` whole when it exists/, 'the seat reads the doc where no hook handed it');
    assert.match(squash(read('stack/skills/loop-code-quality/SKILL.md')), /`capture-quality` with `code-quality <DELEGATED\|INLINE> <target>` \(the run's mode, then the target\), which judges the code against the user's code preferences, the loops prompts, the convention rules and the recorded code style/, 'the loop names the preferences first');
});

// 2026-10-22: the hook's start push pastes the recorded style's sections as far as its room allows, so a brief that
// pasted the relevant ones too sent them twice; the brief now names them, and the seat reads one its start did not bring.
test('the recorded style reaches the analyzer once: the brief names its sections by id, the seat reads one its start did not bring', () =>
{
    const capture = squash(read(CAPTURE));
    assert.ok(!capture.includes('sections pasted rather than the whole doc'), 'the brief no longer pastes the sections');
    assert.match(capture, /the RELEVANT `PROJECT-CODE-PREFERENCES\.md` sections named by id \(`PROJECT-CODE-PREFERENCES\.md#<id>`\), never pasted - the preferences hook pastes the doc at the seat's start as far as its room allows and names the rest/, 'named, the hook pastes');
    const seat = squash(read('stack/agents/code-quality-analyzer.md'));
    assert.ok(!seat.includes('the pasted sections of the recorded code style'), 'the seat no longer expects them pasted in the brief');
    assert.match(seat, /the recorded code style's sections the brief names by id - one your start did not paste, read with `node \.claude\/hooks\/docs\.js show PROJECT-CODE-PREFERENCES#<id>` \(or a ranged Read of that section\)/, 'the seat reads a named section its start did not bring');
});

// R127: an unstamped doc is asked about as one whose state is unknown, never as one that does not exist.
test('capture-quality asks an absent and an unstamped doc with their own templates', () =>
{
    const text = read('stack/skills/capture-quality/SKILL.md');
    const asks = [...text.matchAll(/```ask\n([^\n]*)\n/g)].map((m) => m[1]);
    assert.ok(asks.includes('Run the <part> capture? <DOC> does not exist yet.'), 'absent');
    assert.ok(asks.includes('<DOC> has no stamp, so its state is unknown. Refresh it?'), 'unstamped');
    assert.ok(text.includes('For `absent`, any part:') && text.includes('For `unstamped`, any part:'), 'one template each');
});
