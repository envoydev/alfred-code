// The flow and capture skills' prose facts, audit 2.1.5 Minors M90-M104 and the review findings after them: each block names the finding it holds.

import assert from 'node:assert';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import * as lintSkills from '../scripts/lint-skills.mts';
import { ROOT, read, flat, body, skill, description, section, asks, shared, copiesOf, part } from './flow-skill-prose-fixture.mts';
import { groupAt } from '../scripts/test-assert.mts';

const { lintAskTemplates } = lintSkills;

// ---- M90: the publish step is an ask, and the receipt's extra lines are not both 'the sixth' --------------------
test('M90: the checkpoint publish step asks through a template, and names its extra receipt lines as extra', () => {
    const text = skill('habits-commit-checkpoint');
    assert.doesNotMatch(flat(text), /and get the answer\./, 'the publish stop is a prose stop');
    const publish = asks(text).find((a) => /^Publish /.test(a.question));
    assert.ok(publish, 'the publish confirmation is an ask template');
    assert.deepStrictEqual(lintAskTemplates([{ file: 'commit-checkpoint', text }]), []);
    assert.match(groupAt(publish.options, 0), /\(Recommended\)$/);
    assert.doesNotMatch(text, /sixth line/);
    assert.strictEqual((flat(text).match(/adds an extra line/g) || []).length, 2, 'security: and scope: are each an extra line');
});

// ---- M91: headings ----------------------------------------------------------------------------------------------
test('M91: adjust-agents-md is titled as the habit it is, and explain-topic opens with an H1', () => {
    const adjust = body(skill('habits-adjust-agents-md')).trimStart();
    assert.doesNotMatch(adjust, /^# CLAUDE\.md capture/);
    assert.match(adjust, /^# Adjust AGENTS\.md - /);
    assert.match(body(skill('habits-explain-topic')).trimStart(), /^# Explain a topic - /);
});

// ---- M92: the greenfield close names every missing capture in the template's order -------------------------------
test('M92: build-from-scratch Next run names each awareness part, the whole capture last', () => {
    const line = (skill('task-build-from-scratch').match(/^Next run: .*$/m) || [''])[0];
    const order = ['/capture-awareness architecture', '/capture-awareness project-code-style', '/capture-awareness LAST'];
    const at = order.map((c) => line.indexOf(c));
    assert.ok(at.every((i) => i > 0), `every capture named: ${line}`);
    assert.deepStrictEqual([...at].sort((a, b) => a - b), at, 'in the template\'s post-install order, the awareness capture last');
    assert.match(line, /alfred-awareness\.md/);
    assert.match(line, /\/capture-preferences \(no PERSONAL-CODE- or ARCHITECTURE-PREFERENCES\.md in <docs-path>\/preferences\/\)/);
    assert.match(line, /`none` when all four exist/);
});

// ---- M93: the over-build tags are this capture's own ---------------------------------------------------------
test('M93: architecture-quality names the five over-build tags as its own', () => {
    const text = flat(part('architecture-quality'));
    assert.doesNotMatch(text, /the verifier's five tags/);
    assert.match(text, /the five over-build tags \(delete \/ stdlib \/ native \/ yagni \/ shrink\)/);
});

// ---- M94: the preloaded design skill carries only what a seat runs ---------------------------------------------
test('M94: task-design keeps the seat method in SKILL.md and the orchestrator half plus the example in a reference', () => {
    const text = skill('task-design');
    const b = body(text);
    assert.doesNotMatch(b, /^## Example/m, 'the worked example is a reference');
    assert.doesNotMatch(b, /wc -l` the plan file/, 'the write verification is the orchestrator\'s');
    assert.match(flat(b), /A DISPATCHED designer seat has no Write tool/, 'the seat\'s own handoff rule stays');
    assert.match(flat(b), /a design flow writes it as its handoff/, 'the pinned carve-out stays');
    assert.match(flat(b), /Read `references\/write-and-hand-off\.md`/);
    const ref = read('stack/skills/task-design/references/write-and-hand-off.md');
    for (const piece of [/plan-status\.js sync/, /Brief: 'Add data export to the records list\.'/, /task-verify-plan/, /task-implement/])
        assert.match(ref, piece);
    assert.ok(b.length < 12000, `the preloaded body is ${b.length} chars`);
    // Every designer seat still preloads it by the bare name of a skill that exists.
    const seats = fs.readdirSync(path.join(ROOT, 'stack/agents')).filter((f) => f.endsWith('-solution-designer.md'));
    assert.strictEqual(seats.length, 10);
    for (const f of seats) assert.match(read(`stack/agents/${f}`), /^\s*-\s*task-design$/m, `${f} preloads it`);
});

// ---- M95: explain-code's language rule states the fallback language -------------------------------------------
test('M95: explain-topic says which language answers a request in another language', () => {
    const lang = flat(section(body(skill('habits-explain-topic')), 'Language'));
    // the user's task of 2026-10-27: no language is hardcoded - a request is answered in its own language, whatever it is
    assert.match(lang, /Answer in the language the user asked in, whatever it is/);
});

// ---- M96: task-design and verify-plan agree on a missing header ------------------------------------------------
test('M96: task-design states verify-plan\'s own grades for a missing Oriented: and Asked:', () => {
    const design = flat(body(skill('task-design')));
    assert.doesNotMatch(design, /fails a plan without/);
    assert.match(design, /a missing `Oriented:` is a MAJOR finding, a missing `Asked:` a MINOR one/);
    const plan = flat(skill('task-verify-plan'));
    assert.match(plan, /a plan missing the line[^.]*is itself a MAJOR finding/);
    assert.match(plan, /the missing line is a MINOR finding/);
});

// ---- M97: the docs-root rule lists every capture domain folder ------------------------------------------------
test('M97: alfred-docs-root names diagnoses/ and awareness/ (the run book\'s home since 2026-10-16)', () => {
    const line = read('stack/rules/alfred-docs-root.md').split('\n').find((l) => /EVERY doc the assistant creates/.test(l)) || '';
    assert.match(line, /`diagnoses\/`/);
    assert.match(line, /`awareness\/`/);
    assert.match(flat(skill('issue-diagnoser')), /diagnoses\//, 'the folder the diagnoser writes');
    assert.match(flat(skill('capture-awareness')), /`<docs-path>\/awareness\/RUN-AND-DEBUG-AWARENESS\.md` \| the run book/);
});

// ---- M98: the vendored trio protocol's pointers into the owner's folder are the pinned exception ----------------
test('M98: every pointer a vendored trio protocol makes into the orchestrator\'s references carries its fallback', () => {
    const entry = shared()['domain-trio-protocol-vendored'];
    assert.ok(entry, 'pinned in shared-rules.json');
    assert.match(entry._note ?? '', /pointers into the owner's references\/ are a sanctioned cross-folder read, like every sibling pointer check 34 resolves/);
    for (const file of copiesOf(entry).filter((f) => !f.includes('task-solve-cross/'))) {
        const text = read(file);
        const pointers = [...text.matchAll(/`task-solve-cross`'s `references\/[a-z-]+\.md`/g)];
        assert.ok(pointers.length > 0, `${file}: the check reads something`);
        for (const p of pointers) {
            const after = text.slice(p.index + p[0].length, p.index + p[0].length + 40);
            assert.match(after, /where installed|absent it/, `${file}: '${p[0]}' names no fallback`);
        }
    }
});

// ---- M99: the cross-task orchestrator fits the compaction re-attach window ---------------------------------------
test('M99: task-solve-cross\'s body is under 18,000 chars with its stops, ledger and rules still in SKILL.md', () => {
    const b = body(skill('task-solve-cross'));
    assert.ok(b.length < 18000, `body is ${b.length} chars`);
    for (const h of ['## Progress ledger', '## Rules', '## The seam is law'])
        assert.ok(b.includes(h), `${h} stays in the body`);
    assert.match(flat(b), /The main session is the only orchestrator/);
    assert.match(flat(b), /A causal claim about a dispatched seat's actions/);
    assert.doesNotMatch(b, /pilot 3/, 'the anecdotes left the run-time body');
    assert.match(read('stack/skills/task-solve-cross/references/evidence.md'), /18 of 40/);
    // Nothing was deleted: the close-out detail and the lookup moved to references the body names at their step.
    assert.match(flat(b), /Before the close report, Read `references\/close-out\.md`/);
    const close = flat(read('stack/skills/task-solve-cross/references/close-out.md'));
    for (const piece of [/## Doc-drift/, /`\/capture-awareness architecture` named in the close report/, /docs\.js set awareness\/ARCHITECTURE-AWARENESS\.md#known-ceilings/, /notes purged: <names\|none>/])
        assert.match(close, piece);
    assert.match(read('stack/skills/task-solve-cross/references/full-spec.md'), /node "\$SPEC" <<'REQUEST'/);
});

// ---- M100: the orchestrator runs its own copy of the full-spec script ----------------------------------------
test('M100: solve-cross reads spec-check.js from its own folder, never task-solve\'s', () => {
    const cross = 'stack/skills/task-solve-cross';
    const own = [`${cross}/SKILL.md`, ...fs.readdirSync(path.join(ROOT, cross, 'references')).map((f) => `${cross}/references/${f}`)];
    for (const f of own) assert.doesNotMatch(read(f), /task-solve\/scripts\/spec-check\.js/, `${f} reads into a sibling's folder`);
    assert.match(read(`${cross}/SKILL.md`), /task-solve-cross\/scripts\/spec-check\.js/);
});

// ---- M101 + M102: the two descriptions ------------------------------------------------------------------------
test('M101: verify-code\'s description is the plan-bound review, clear of review-code and the done gate', () => {
    const d = description('task-verify-code');
    assert.match(d, /against its plan/);
    assert.match(d, /review-code/, 'an unplanned change is review-code\'s (2026-10-22, the user\'s ruling \'use ours\')');
    assert.match(d, /done gate/);
    assert.doesNotMatch(d, /'check the code'/, 'the phrase /code-review owns');
    assert.ok(d.length <= 160, `${d.length} chars`);
});

test('M102: version-upgrade\'s description spends nothing on its manual-only flag', () => {
    const d = description('task-version-upgrade');
    assert.doesNotMatch(d, /Manual, \/-only\./);
    assert.match(skill('task-version-upgrade'), /^disable-model-invocation: true$/m, 'the frontmatter still carries it');
});

// ---- M103: the upgrade approval gate is templated, one mark per state ------------------------------------------
test('M103: version-upgrade\'s approval gate is two ask templates, the mark fixed in each', () => {
    const text = skill('task-version-upgrade');
    assert.doesNotMatch(flat(text), /\(recommended when no user-level question is open\)/, 'a conditional mark leaves one state unmarked');
    const all = asks(text);
    const approve = all.find((a) => a.options[0] === 'Approve - execute through the seats (Recommended)');
    const plan = all.find((a) => a.options[0] === 'Just the plan (Recommended)');
    assert.ok(approve, 'no open question: approve is recommended');
    assert.ok(plan, 'a user-level question open: just the plan is recommended');
    assert.match(plan.question, /user-level/);
    assert.deepStrictEqual(lintAskTemplates([{ file: 'version-upgrade', text }]), []);
});

// ---- M104: one load line for the Angular conventions ---------------------------------------------------------
test('M104: the Angular playbook says to load the Angular conventions skill once', () => {
    const text = read('stack/skills/task-version-upgrade/references/upgrade-playbooks.md');
    assert.strictEqual((text.match(/Load the Angular conventions skill/g) || []).length, 1);
});

// ---- review-215-flow MINOR 1: a lookup that finds no script never runs the request as code --------------------
// `node ""` reads its program from stdin, so an empty $SPEC executed the user's request text as JavaScript.
test('the full-spec lookup with no script in either home prints the gated line and runs nothing', { skip: process.platform === 'win32' }, () => {
    // task-solve's lookup moved to its own references/full-spec.md (2026-10-08 audit), the cross-task flow's twin of it.
    for (const f of ['stack/skills/task-solve/references/full-spec.md', 'stack/skills/task-solve-cross/references/full-spec.md']) {
        const block = (read(f).match(/```bash\n(SPEC=[\s\S]*?)```/) || [])[1];
        assert.ok(block, `${f} carries the lookup block`);
        const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'spec-lookup-'));
        try {
            const script = block.replace("<the user's request, verbatim>", "process.stdout.write('REQUEST-EXECUTED')");
            const r = spawnSync('bash', ['-c', script], { cwd: empty, encoding: 'utf8', env: { PATH: process.env.PATH, HOME: empty, CLAUDE_CONFIG_DIR: empty } });
            assert.doesNotMatch(r.stdout, /REQUEST-EXECUTED/, `${f}: the request ran as code`);
            assert.match(r.stdout, /path: gated - spec-check not found/, `${f}: the gated line`);
        } finally {
            fs.rmSync(empty, { recursive: true, force: true });
        }
    }
});

// ---- review-215-flow MINOR 3: the diagnose flow and the plan-bound review keep their stories in an appendix ----
test('the diagnoser and verify-code bodies carry no pilot anecdote, and each story is kept in its evidence appendix', () => {
    for (const [name, story] of [['issue-diagnoser', /both diagnose runs/], ['task-verify-code', /\$6\.64/]] as const) {
        const b = body(skill(name));
        assert.doesNotMatch(b, /pilot 3/, `${name}: the anecdote left the run-time body`);
        assert.match(b, /`references\/evidence\.md` - an audit appendix, not a run-time load/, `${name}: the body names the appendix`);
        assert.match(read(`stack/skills/${name}/references/evidence.md`), story, `${name}: the story is kept`);
    }
});

// 2.1.6 review A1: a seat stopped at its maxTurns cap (or killed) returns cut-off output with no closing status
// line, and the CLI offers to message it on - a resume hands a runaway a fresh budget, so the cap is only a pause.
// Every orchestrator that routes a seat's return treats a status-less return as a seat death: one scoped
// re-dispatch, then BLOCKED to the user.
test('a status-less seat return is a seat death in every orchestrator that routes a return', () =>
{
    const entry = shared()['seat-statusless-return'];
    assert.ok(entry, 'pinned in meta/shared-rules.json');
    const homes = copiesOf(entry);
    for (const f of ['stack/skills/task-solve-cross/references/domain-trio-protocol.md', 'stack/skills/loop-code-quality/references/delegated-mode.md',
        'stack/skills/task-solve/references/step-mechanics.md', 'stack/rules/dotnet-repair-agents.md', 'stack/rules/angular-repair-agents.md'])
    {
        assert.ok(homes.includes(f), `${f} is a pinned home`);
        const text = flat(read(f));
        assert.match(text, /A return with no closing status line - a seat stopped at its `maxTurns` \(Claude Code marks the output partial from 2\.1\.246\) or killed mid-task - is never DONE and never resumed as-is/, f);
        assert.match(text, /a second status-less return from that task goes to the user as BLOCKED/, f);
    }
    const routing = groupAt(groupAt(flat(read('stack/skills/task-solve-cross/references/domain-trio-protocol.md')).split('- **Status routing.**'), 1).split('- **Seat death.**'), 0);
    assert.match(routing, /route it as a seat death/, 'the routing bullet itself carries the route');
});

// 2.1.6 review B3: a solve run lists its own feature's notes at resume, never the whole store, and its close
// purges the whole feature and counts what is left with the trio protocol's own line, kept in the step mechanics
// (read at step 3) since the body sits at its cap. Since 2026-10-24 the notes live on the handoff bus, so the resume
// and the purge go by the feature through `node .claude/hooks/handoff.js`.
test('solve resumes by the feature and closes on the counted purge', () =>
{
    const solve = flat(skill('task-solve'));
    // the PF1 A/B rep round (2026-11-14): the handoff lookup first and always, so 'urgent' never skips it
    assert.match(solve, /\*\*On invocation, resume before starting\*\* - both before step 1, in this order: 1\. `node \.claude\/hooks\/handoff\.js left <feature>` - always, a new request included/);
    assert.doesNotMatch(solve, /Delete or archive the cycle note|memory_list|memory_delete/);
    assert.match(solve, /Purge the notes - `node \.claude\/hooks\/handoff\.js purge <feature>` - then the purge count and the doc-drift close line \(`references\/step-mechanics\.md`\)/);
    // Usage audit 2026-10-10 (C20): the receipt rides the close stop's Result field, where the stop check reads.
    assert.match(solve, /The close stop's `Result:` line carries the receipts - `Completed <date>, notes purged: <names\|none>`/);
    const line = (text: string) => (/The purge is counted, not claimed\.\*\* At close, from the project root: `([^`]+)`/.exec(text) || [])[1];
    const own = line(flat(read('stack/skills/task-solve/references/step-mechanics.md')));
    assert.strictEqual(own, 'node .claude/hooks/handoff.js left <feature>', 'the step mechanics carry the purge count line');
    assert.strictEqual(own, line(flat(read('stack/skills/task-solve-cross/references/domain-trio-protocol.md'))), 'the same line as the trio protocol');
});

// Real architecture captures: one wrote ORIENTATION.md to .claude/docs/ and spent 8 messages on lint, a docs.js
// diagnosis, a delete and a rewrite; one met another domain's lint row on all 6 runs and could never clear it; one
// skipped the write gate on an earlier session's `ruled:` line from a run that wrote nothing.
test('the architecture part names where its orientation block and watch entries go, lints its own map, and re-asks the write gate', () =>
{
    const text = flat(read('stack/skills/capture-awareness/references/architecture.md'));
    assert.match(text, /writes `<docs-path>\/awareness\/ARCHITECTURE-ORIENTATION-AWARENESS\.md` to its shape there - the path the docs hook pushes it from - merges its own `architecture: ` entries into `<docs-path>\/awareness\/watch\.json`/);
    assert.match(text, /run `node \.claude\/hooks\/docs\.js lint awareness --map`: fix every PROBLEM row before the report\. Another part's row \(a plain `lint` prints every part and domain\) is named in the report, never fixed here\./);
    assert.doesNotMatch(text, /docs\.js lint` after the write - a PROBLEM line is fixed before the report/, 'the unscoped lint the run could never clear is gone');
    assert.match(text, /An earlier session's answer is not consent for this run - a `ruled:` line in the injected session history included - so ask again: the ruling it would rely on came from a capture that never landed\./);
    const shapes = flat(read('stack/skills/capture-awareness/references/architecture-doc-shapes.md'));
    assert.match(shapes, /### The orientation block Written to `<docs-path>\/awareness\/ARCHITECTURE-ORIENTATION-AWARENESS\.md` - the only path the docs hook pushes/);
    assert.match(shapes, /### watch\.json The map's entries live in the awareness domain's one `<docs-path>\/awareness\/watch\.json`/);
    // The paths the skill names are the ones the engine reads: the awareness domain, the legacy home only while it alone holds the map.
    const engine = ['docs-command.mts', ...fs.readdirSync(path.join(ROOT, 'stack', 'hooks')).filter((name) => /^docs-(?!session|command)[a-z]+\.mts$/.test(name))].map((name) => read(`stack/hooks/${name}`)).join('\n');
    assert.match(engine, /const DOCS = path\.join\(DOCS_ROOT, mapDomain\(\)\);/);
    assert.match(engine, /return holds\('architecture'\) && !holds\('awareness'\) \? 'architecture' : 'awareness';/);
    assert.match(engine, /const BLOCK_FILE = path\.join\(DOCS, mapNames\(mapDomain\(\)\)\.block\);/);
    assert.match(engine, /path\.join\(domainDir\(ctx, domain\), 'watch\.json'\)/);
});

// ---- item 4 (2026-10-25): the card carries recorded weaknesses, task-design orients on awareness ------------------
test('item 4: the card names recorded weaknesses by title and path:line; task-design orients on awareness; M94 holds', () => {
    assert.match(flat(skill('habits-plan-writing')), /each recorded weakness in the files this slice touches - the assessment entry's title and its path:line/);
    const b = body(skill('task-design'));
    assert.match(flat(b), /related-projects awareness doc/);
    assert.match(flat(section(b, 'Output')), /`Oriented:`[^.]*awareness/);
    assert.match(flat(b), /or a bug seen only on the customer's side - read `references\/design-rules\.md` before writing the tasks/);
    assert.match(read('stack/skills/task-design/references/design-rules.md'), /A bug seen only on the customer's side/);
    assert.ok(b.length < 12000, `${b.length}`);
});

test('item 4: designers orient per task-design step 1; the greenfield design reads the two preference docs first', () => {
    const seats = fs.readdirSync(path.join(ROOT, 'stack', 'agents')).filter((n) => n.endsWith('-solution-designer.md'));
    assert.strictEqual(seats.length, 10);
    for (const f of seats) assert.match(flat(read(`stack/agents/${f}`)), /orient per task-design step 1 \(architecture, preferences, assessments, awareness\), then judge the fit/, f);
    const b = body(skill('task-build-from-scratch'));
    const design = b.slice(b.indexOf('### 1. DESIGN'), b.indexOf('### 2.'));
    assert.ok(design.length > 0, 'the DESIGN step is found');
    assert.match(flat(design), /`PERSONAL-CODE-PREFERENCES\.md` and `ARCHITECTURE-PREFERENCES\.md`[^.]*before/);
});
