// The flow and capture skills' prose facts - each block names the audit finding (2.1.5 Minors, M77-M104) it holds,
// so a later edit that brings the wrong claim back goes red here.
import assert from 'node:assert';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import * as lintSkills from './lint-skills.mts';
import sharedRulesJson from '../meta/shared-rules.json' with { type: 'json' };

const { lintAskTemplates } = lintSkills;

const ROOT = path.join(import.meta.dirname, '..');
// A capture group or a list entry the pattern always fills: its text, a failure where it is missing.
const groupAt = (parts: readonly (string | undefined)[] | null, index = 1): string => {
    const part = parts?.[index];
    assert.ok(part !== undefined, `part ${index} of the match is there`);
    return part;
};
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const exists = (rel: string) => fs.existsSync(path.join(ROOT, rel));
const flat = (s: unknown) => String(s).replace(/\s+/g, ' ');
const body = (text: unknown) => String(text).replace(/^---\n[\s\S]*?\n---\n/, '');
const skill = (name: string) => read(`stack/skills/${name}/SKILL.md`);
const description = (name: string) => (skill(name).match(/^description:\s*"(.*)"\s*$/m) || [])[1] || '';
// A `## <title>` section of a markdown text, up to the next H2.
const section = (text: string, title: string) => {
    const at = text.indexOf(`\n## ${title}`);
    if (at < 0) return '';
    const next = text.indexOf('\n## ', at + 4);
    return text.slice(at, next < 0 ? undefined : next);
};
interface Ask { question: string; options: string[] }
const asks = (text: unknown): Ask[] => [...String(text).matchAll(/^[ \t]*```ask[ \t]*\n([\s\S]*?)^[ \t]*```/gm)].map((m) => {
    const lines = groupAt(m).split('\n').map((l) => l.trim()).filter(Boolean);
    return { question: groupAt(lines, 0), options: lines.filter((l) => /^- '/.test(l)).map((l) => groupAt(l.match(/^- '(.*)' - /) || l.match(/^- '(.*)'\s*$/))) };
});
interface SharedEntry { owner: { file: string }; sites: { file: string }[]; _note?: string }
const shared = (): Record<string, SharedEntry | undefined> => sharedRulesJson.rules;
const copiesOf = (entry: { owner: { file: string }; sites?: { file: string }[] }) => [entry.owner, ...(entry.sites || [])].map((c) => c.file);
// capture-quality's parts are references beside its router (2026-10-29)
const part = (name: string) => read(`stack/skills/capture-quality/references/${name}.md`);

// ---- M77: the CI signatures skill counts the gatherer triggers its reference lists ------------------------------
test('M77: signatures-ci leaves the dispatch triggers to its fan-out reference, which lists four', () => {
    const text = flat(skill('issue-signatures-ci'));
    assert.doesNotMatch(text, /the three dispatch triggers/);
    // ab-G round 2, group I, SKF2-11: the Execution modes section only points at the reference, so the skill no longer counts the triggers
    assert.doesNotMatch(text, /the four dispatch triggers/);
    assert.match(text, /Read `references\/gatherer-fan-out\.md` before deciding on evidence-gatherers/);
    const ref = flat(read('stack/skills/issue-signatures-ci/references/gatherer-fan-out.md'));
    for (const trigger of [/two or more independent sources/, /log is huge/, /the triage is a matrix/, /a local repro run/])
        assert.match(ref, trigger, `the reference still lists ${trigger}`);
});

// ---- M78 + M79: the code-style capture's seat mention and the generated rules' survival -------------------------
const STYLE_PART = 'stack/skills/capture-awareness/references/project-code-style.md';
test('M78: code-style names its plugin seat the way a typed mention resolves it', () => {
    const text = read(STYLE_PART);
    assert.doesNotMatch(text, /@agent-code-style-analyzer/, 'a bare @-mention of a plugin seat resolves nothing');
    assert.match(flat(text), /the code-style-analyzer seat alone, picked from the @ typeahead/);
});

test('M79: a generated rule survives update because no ledger records it, not because nothing prunes rules', () => {
    // 2026-10-21: the code-style capture writes no rule any more - only its doc, which update moves.
    const style = flat(read(STYLE_PART));
    assert.doesNotMatch(style, /stack update/, 'the 1.x command name is gone');
    assert.match(style, /No rule is written\./);
    assert.match(style, /`\/alfred-code:update` moves an older `code-style\/CODE-STYLE\.md` and removes its generated `project-code-style\.md` rule/);
    for (const name of ['capture-awareness']) {
        const text = flat(skill(name));
        assert.doesNotMatch(text, /stack update/, `${name}: the 1.x command name is gone`);
        assert.doesNotMatch(text, /never prunes `\.claude\/rules\/`|nothing prunes the rules directory/, `${name}: library rules ARE pruned`);
        assert.match(text, /no installer ledger records/, `${name}: names the real reason`);
        assert.match(text, /`\/alfred-code:update`/, `${name}: names the current command`);
    }
});

// ---- M80: the plugin cache can be newer than the library copy -------------------------------------------------
test('M80: the newest cache entry is not claimed to be the release these copies came from', () => {
    for (const name of ['habits-adjust-agents-md', 'capture-awareness']) {
        const text = flat(skill(name));
        assert.doesNotMatch(text, /(NEWEST|newest plugin-cache entry) is the one this skill came from/i, `${name}: the skew window makes it false`);
        assert.match(text, /after a core update it can be newer/, `${name}: says when it differs`);
    }
});

// ---- M81: agent-capabilities' rename note and its plugin-route sentence ---------------------------------------
// 2026-10-16: the three awareness captures merged; the 1.x rule is one of the rules the merged one supersedes.
test('M81: the awareness capture names the 1.x rule it supersedes, and the current plugin route', () => {
    const text = flat(skill('capture-awareness'));
    assert.doesNotMatch(text, /This skill was renamed from project-capabilities/);
    assert.match(text, /the 1\.x `baseline-project-capabilities\.md`, and the legacy architecture marker once the map's line is written\) once their content is imported/);
    const agents = flat(read('stack/skills/capture-awareness/references/agents.md'));
    assert.doesNotMatch(agents, /which on that route is only the items no plugin holds/, 'every skill is a copy since 2.1.0');
    assert.doesNotMatch(agents, /the core carries the seats/, 'the core plugin carries no seat since ff99e589');
    assert.match(agents, /it links only the seats this project picked, and the core plugin carries none/);
});

// ---- M82: a manual-only capture is the user's to type ---------------------------------------------------------
test('M82: code-quality hands the style capture to the user by its slash and part word', () => {
    const text = flat(part('code-quality'));
    assert.doesNotMatch(text, /record the code style with `capture-awareness`/);
    assert.match(text, /`\/capture-awareness project-code-style`/);
    assert.match(text, /all the user's to run: `\/capture-preferences`/);
});

// ---- M83: coverlet's MSBuild form writes json unless told otherwise -------------------------------------------
test('M83: the coverage capture names the cobertura format flag on the MSBuild form', () => {
    assert.match(part('test-coverage-quality'), /\/p:CollectCoverage=true \/p:CoverletOutputFormat=cobertura/);
});

// ---- M84: the transcript folder follows the config dir and the real slug rule ----------------------------------
// W2: the analyzer finds the sessions itself (`--scope`), so the skill derives no folder name in prose at all.
test('M84: stack-usage finds its sessions with one analyzer call, after GET, and states the scope in one sentence', () => {
    const text = flat(skill('capture-usage-report'));
    assert.doesNotMatch(text, /under `~\/\.claude\/projects\//, 'a configured CLAUDE_CONFIG_DIR moves it');
    assert.doesNotMatch(text, /<encoded-project-path>|replaced by a dash/, 'no folder name derived in prose');
    assert.match(text, /`node <snapshot>\/scripts\/analyze-usage\.js --scope`/);
    assert.ok(text.indexOf('### 1. GET the analyzer') >= 0 && text.indexOf('### 1. GET the analyzer') < text.indexOf('### 2. FIND the sessions'), 'GET comes before FIND');
    assert.match(text, /The scope: at a workspace root, the root and every project joined below it; anywhere else, the project it runs in\./);
});

// ---- W2: the audit spans the scope - the ask, the bundles' homes, the consent, the SUMMARY ----------------------
test('W2: the run-start ask counts across the scope and keeps its options', () => {
    const text = skill('capture-usage-report');
    assert.match(text, /```ask\nWhich sessions should the audit cover\? <N> ran a stack skill across <P> projects, <U> unaudited\.\n- 'Up to 12 unaudited, oldest first \(Recommended\)'/);
    for (const opt of ["'All matching (<U>)'", "'Today's sessions (<T>)'", "'Current session only'"]) assert.ok(text.includes(`- ${opt} - `), opt);
});

test('W2: each bundle lives in its session\'s own project, the SUMMARY in the start project, the consent per project', () => {
    const text = flat(skill('capture-usage-report'));
    assert.match(text, /Each bundle is written under the data root of the project its session was started in/);
    assert.match(text, /`SUMMARY\.md` is written in the start project/);
    assert.match(text, /The consent test runs per project/);
    assert.match(text, /ONE ask names the projects whose folder git can commit/);
    const mech = flat(read('stack/skills/capture-usage-report/references/run-mechanics.md'));
    assert.match(mech, /the report in the session's own project/);
});

test('W2: run-mechanics carries the per-project collect, the --bundles gate and the start project\'s rollup', () => {
    const mech = flat(read('stack/skills/capture-usage-report/references/run-mechanics.md'));
    assert.match(mech, /collect-session\.js" "\$f" --project "\$root" --out "\$out\/\$sid"/);
    assert.match(mech, /out="\$root\/\.alfred\/statistics\/usage-report"/);
    assert.match(mech, /--bundles <rel>=<project root>\/\.alfred\/statistics\/usage-report/);
    assert.match(mech, /`node <snapshot>\/scripts\/analyze-usage\.js` with no path, run in the start project/);
});

test('W2: SUMMARY.md carries the rollup, a Per project section and the three-level judgment', () => {
    const text = flat(skill('capture-usage-report'));
    assert.match(text, /a `## Per project` section/);
    assert.match(text, /a one-off is the session's finding, a repeat inside one project is that project's, a repeat across projects is the stack's/);
});

// ---- M86: the coverage loop keeps a declined set like its two siblings ----------------------------------------
test('M86: loop-test-coverage-quality keeps an in-run declined set, pinned with the other loops', () => {
    const text = flat(skill('loop-test-coverage-quality'));
    assert.match(text, /\*\*decline or defer adds the gap to this run's declined set\*\* - an in-context list only, never written to a file/);
    const declined = shared()['loop-declined-set'];
    assert.ok(declined, 'pinned in shared-rules.json');
    assert.ok(copiesOf(declined).includes('stack/skills/loop-test-coverage-quality/SKILL.md'), 'registered as a site');
});

// ---- M87: no trigger text in a body, no When-to-use repeating the description ---------------------------------
test('M87: bodies carry no dead trigger lines and no When-to-use copy of the description', () => {
    for (const name of ['task-design', 'task-solve', 'issue-diagnoser'])
        assert.doesNotMatch(body(skill(name)), /Triggers also on/, `${name}: a body loads only after the trigger`);
    const ticket = section(body(skill('habits-create-ticket')), 'When to use');
    for (const phrase of ["'create a bug/story/epic/task ticket'", "'create jira ticket'", "'file a bug'"])
        assert.ok(!ticket.includes(phrase), `habits-create-ticket: When to use repeats ${phrase}`);
    const ci = section(body(skill('issue-signatures-ci')), 'When to use');
    assert.ok(ci, 'signatures-ci keeps a When to use section');
    for (const phrase of ['NU1301', 'ERESOLVE', 'exit 137', 'passes locally but fails in CI', 'Trigger on'])
        assert.ok(!ci.includes(phrase), `signatures-ci: When to use repeats ${phrase}`);
});

// ---- M88 + M89: project jargon and inline anecdotes leave the run-time bodies ----------------------------------
test('M88: no project-internal jargon in the implement and checkpoint bodies', () => {
    const impl = body(skill('task-implement'));
    assert.doesNotMatch(impl, /pilot 3|data-02/);
    assert.match(read('stack/skills/task-implement/references/evidence.md'), /data-02/, 'the story is kept in the appendix');
    const cp = body(skill('habits-commit-checkpoint'));
    assert.doesNotMatch(cp, /develop's old tip|pilot 3/);
    assert.match(flat(cp), /never the pre-merge tip - a receipt minted before the merge still reads the pre-merge tip/);
});

test('M89: the coverage capture, the coverage loop and the checkpoint keep their anecdotes in an evidence appendix', () => {
    // The coverage capture is capture-quality's test-coverage-quality part: its run files and appendix carry the part's name.
    const cases: Record<string, { run: string[]; evidence?: string; pointer?: string; stories: RegExp[] }> = {
        'capture-quality': {
            run: ['references/test-coverage-quality.md'],
            evidence: 'test-coverage-quality-evidence.md', pointer: 'references/test-coverage-quality.md',
            stories: [/half its cost idling/, /Docker-handling/, /41GB/, /951 lines/, /24 serial edits/],
        },
        'loop-test-coverage-quality': {
            run: ['SKILL.md'],
            stories: [/1 in 20/, /79\.3M/, /0 purges/, /16 -> 23/, /15-16k/, /convention-copying/, /dominates session cost/],
        },
        'habits-commit-checkpoint': {
            run: ['SKILL.md'],
            stories: [/6\.4M/, /471k/, /~150/],
        },
    };
    for (const [name, { run, stories, evidence: appendix = 'evidence.md', pointer = 'SKILL.md' }] of Object.entries(cases)) {
        for (const f of run) {
            const text = flat(body(read(`stack/skills/${name}/${f}`)));
            assert.doesNotMatch(text, /\(measured|\bmeasured[:,]|rounds measured|6\.4M tokens|471k|41GB|79\.3M/, `${name}/${f}: an anecdote is left in a run-time file`);
        }
        const evidence = `stack/skills/${name}/references/${appendix}`;
        assert.ok(exists(evidence), `${name}: has its evidence appendix`);
        const e = read(evidence);
        assert.match(e, /An audit appendix, not a run-time load/, `${name}: the appendix says it is never a run-time load`);
        for (const s of stories) assert.match(flat(e), s, `${name}: ${s} kept in the appendix`);
        assert.ok(flat(read(`stack/skills/${name}/${pointer}`)).includes(`\`references/${appendix}\` - an audit appendix, not a run-time load`), `${name}: ${pointer} points at it`);
    }
});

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
    const engine = read('stack/hooks/docs-command.mts');
    assert.match(engine, /const DOCS = path\.join\(DOCS_ROOT, mapDomain\(\)\);/);
    assert.match(engine, /return holds\('architecture'\) && !holds\('awareness'\) \? 'architecture' : 'awareness';/);
    assert.match(engine, /const BLOCK_FILE = path\.join\(DOCS, mapNames\(mapDomain\(\)\)\.block\);/);
    assert.match(engine, /path\.join\(domainDir\(domain\), 'watch\.json'\)/);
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

// ---- PF1 (plan 2, Tasks 7-11): a plan is a folder - every body that sends the model to the plan script names the verbs
// it calls, states the never-edit rule itself, names no hook, session or tool, and keeps one pointer to the flat shape.
const PF_ENGINE = 'node .claude/hooks/plan-status.js';
const PF_NEVER = /never edit `status\.json`, `scoring\.json` or an approved plan/i;
const PF_FLAT = /Flat plans \(until 4\.0\.0\)/;
const PF_HUB = 'stack/skills/habits-plan-writing/SKILL.md';
const PF_CALLS = {
    'stack/skills/habits-plan-writing/SKILL.md': ['sync', 'gate', 'approve', 'redesign', 'start', 'done', 'block', 'fail', 'reopen', 'add-task', 'drop',
        'cursor', 'decide', 'deviate', 'conformance', 'complete', 'resume', 'show'],
    'stack/skills/task-design/SKILL.md': ['sync'],
    'stack/skills/task-design/references/write-and-hand-off.md': ['sync'],
    'stack/skills/task-verify-plan/SKILL.md': ['gate', 'sync'],
    'stack/skills/task-solve/SKILL.md': ['resume', 'show', 'gate', 'approve', 'conformance', 'complete', 'cursor', 'decide'],
    'stack/skills/task-solve/references/step-mechanics.md': ['approve', 'decide', 'show'],
    'stack/skills/task-solve/references/full-spec.md': ['sync', 'approve', 'start', 'done', 'complete'],
    'stack/skills/task-implement/SKILL.md': ['start', 'done', 'block', 'fail', 'decide', 'cursor', 'redesign', 'deviate', 'add-task', 'approve'],
    'stack/skills/task-verify-code/SKILL.md': ['show'],
    'stack/skills/task-solve-cross/references/domain-trio-protocol.md': ['sync', 'approve', 'start', 'done', 'block', 'add-task', 'resume', 'show', 'conformance', 'complete'],
    'stack/skills/task-solve-cross/references/agent-output-protocol.md': ['decide'],
};
const PF_BODIES = [...Object.keys(PF_CALLS), 'stack/skills/task-build-from-scratch/SKILL.md', 'stack/skills/mode-output-scoring/SKILL.md',
    'stack/skills/mode-output-scoring/references/outputs.md', 'stack/skills/task-implement/references/evidence.md',
    'stack/skills/task-solve-cross/references/execution-modes.md'];

test('PF1: each body names the verbs it sends the model to', () => {
    for (const [file, verbs] of Object.entries(PF_CALLS)) {
        const text = read(file);
        for (const verb of verbs)
            assert.match(text, new RegExp('`' + verb + '[` ]|plan-status\\.js ' + verb + '\\b'), `${file} names \`${verb}\``);
    }
});

test('PF1 spec 8, the hooks: a body that names the script states the never-edit rule itself and never says a hook refuses the write', () => {
    for (const file of PF_BODIES) {
        const text = read(file);
        if (!text.includes('plan-status.js')) continue;
        assert.match(flat(text), PF_NEVER, `${file} states the never-edit rule`);
        for (const line of text.split('\n').filter((l) => /status\.json|scoring\.json|approved plan/.test(l)))
            assert.doesNotMatch(line, /\b(?:hook|guard)s?\b[^.\n]*\b(?:refus|den(?:y|ies|ied)|block)/i, `${file}: ${line.trim()}`);
    }
});

test('PF1 spec 8, the session: no body names the session status file, a hook event or a session id variable', () => {
    for (const file of PF_BODIES)
        assert.doesNotMatch(read(file), /CLAUDE_CODE_SESSION_ID|session status file|\b(?:PreToolUse|PostToolUse|SessionStart|UserPromptSubmit|SubagentStop|PreCompact)\b/, file);
});

test('PF1 spec 8, the path and the shell: every call is the engine path with text on stdin, and names no tool', () => {
    for (const file of PF_BODIES) {
        const text = read(file);
        for (const m of text.matchAll(/plan-status\.js/g))
            assert.strictEqual(text.slice(Math.max(0, m.index - 'node .claude/hooks/'.length), m.index), 'node .claude/hooks/', `${file}: a call off the engine path at ${m.index}`);
        for (const line of text.split('\n').filter((l) => l.includes('plan-status.js')))
            assert.doesNotMatch(line, /CLAUDE_PLUGIN_ROOT|CLAUDE_SKILL_DIR|\bBash\b|\bPowerShell\b|the shell tool/, `${file}: ${line.trim()}`);
    }
    const hub = read(PF_HUB);
    assert.strictEqual((hub.match(/<<'EOF'/g) || []).length, 1, 'the hub shows one heredoc call');
    assert.match(flat(hub), /any shell's way of piping text in works/);
    assert.ok(hub.includes(PF_ENGINE));
});

test('PF1: each body keeps one flat pointer', () => {
    for (const file of Object.keys(PF_CALLS)) {
        const text = read(file);
        if (file === PF_HUB) assert.strictEqual((text.match(/^## Flat plans \(until 4\.0\.0\)$/gm) || []).length, 1, 'the hub holds the heading once');
        else assert.strictEqual((text.match(new RegExp(PF_FLAT.source, 'g')) || []).length, 1, `${file} points at the flat section once`);
    }
});

test('PF1: the plan template carries no Resume: line and no status: line; the collapse rule is gone', () => {
    const text = skill('habits-plan-writing');
    const template = text.slice(text.indexOf('```text'), text.indexOf('## The task card'));
    assert.doesNotMatch(template, /^Resume:/m);
    assert.doesNotMatch(template, /^- status:/m);
    assert.match(flat(text), /`<docs-path>\/work\/plans\/<feature>\/`[ ,].*`<feature>\.md`.*`status\.json`.*`scoring\.json`/);
    const before = text.slice(0, text.indexOf('## Flat plans (until 4.0.0)'));
    assert.doesNotMatch(before, /collapses to its title|status: TODO|IN_PROGRESS|Completed: <date>/, 'the flat stamps live in the closing section only');
    assert.match(section(text, 'Flat plans (until 4.0.0)'), /Resume:.*status:.*Completed:/s);
    assert.match(description('habits-plan-writing'), /^Use when writing, stamping or resuming a plan file/, 'the description is unchanged (R33)');
});

test('PF1: the design writes the folder and syncs it; the gate hands its block to the script; the scoring target is the folder\'s Markdown', () => {
    const FOLDER = '<docs-path>/work/plans/<feature>/<feature>.md';   // inside mode-output-scoring's `--target ...` span too
    for (const rel of ['task-design/SKILL.md', 'task-design/references/write-and-hand-off.md', 'mode-output-scoring/SKILL.md'])
        assert.ok(read(`stack/skills/${rel}`).includes(FOLDER), rel);
    for (const rel of ['task-design/SKILL.md', 'task-design/references/write-and-hand-off.md', 'task-build-from-scratch/SKILL.md', 'mode-output-scoring/SKILL.md', 'mode-output-scoring/references/outputs.md'])
        assert.doesNotMatch(read(`stack/skills/${rel}`), /work\/plans\/<feature>\.md/, `${rel}: no flat path outside a flat pointer`);
    const hand = flat(read('stack/skills/task-design/references/write-and-hand-off.md'));
    assert.doesNotMatch(hand, /wc -l/);
    assert.match(hand, /`Tasks: 0 of <N> done`.*grep the Markdown for `Oriented:` and `Asked:`/);
    assert.match(flat(skill('task-verify-plan')), /hand the whole eight-field block above to `node \.claude\/hooks\/plan-status\.js gate --plan <the plan folder>` on stdin, as printed/);
    assert.match(flat(skill('mode-output-scoring')), /a brief names no file of the plan folder but the draft/);
});

test('PF1 (R42): the raise-to-standard route records sync, an approval in the request\'s words, each task, then the close', () => {
    const text = flat(read('stack/skills/task-solve/references/full-spec.md'));
    assert.match(text, /in this order[^.]*: `sync`; `approve` with `words:` the request that asked for the work, verbatim, and no `--mode`; per task `start --task <id>`, then `done --task <id>`/);
    assert.match(text, /step 6, whose close runs `complete`/);
    assert.doesNotMatch(text, /with the work done as ticked tasks/);
});

test('PF1: task-solve keeps its state in the plan folder, resumes through the script and reads the close from show --full', () => {
    const text = flat(skill('task-solve'));
    assert.match(text, /## State - the plan folder is truth and cursor/);
    assert.match(text, /2\. Only when `<docs-path>\/work\/plans\/<feature>\/` exists: `node \.claude\/hooks\/plan-status\.js resume --plan <that folder>`\. A new request has no folder yet - skip it, never guess an id\./);
    assert.match(text, /Each stop runs `cursor` before its ask\./);
    assert.strictEqual((text.match(/Each stop runs `cursor`/g) || []).length, 1, 'said once');
    assert.match(text, /read from `show --full` - its `## Tasks` and `## Deviations` sections/);
    assert.match(flat(read('stack/skills/task-solve/references/step-mechanics.md')), /paste its output under a `Build record` heading/, 'the conformance rules carry the build record (one home)');
    assert.doesNotMatch(text, /Stamp `(?:Approved|Completed|Conformance)/);
    assert.doesNotMatch(text.replace(/Flat plans \(until 4\.0\.0\)[^.]*\./, ''), /`Resume:` line is the one cursor|work\/plans\/<feature>\.md|work\/plans\/csv\.md/);
    assert.strictEqual(asks(skill('task-solve')).length, 12, 'no ask template added or dropped');
});

test('PF1: task-implement ticks through the script, runs fail before its ask alone, and carries the foreign-start ask', () => {
    const text = flat(skill('task-implement'));
    assert.match(text, /run `node \.claude\/hooks\/plan-status\.js start --plan <the plan folder> --task <id>` before touching code/);
    assert.match(text, /`fail --task <id>` \(`why:`\) - before this ask and before no other/);
    assert.match(text, /`Re-design this slice` runs `redesign --task <id>`.*`Continue against the delta` runs `deviate --task <id>` with the answer as `asked:`.*`Stop the build here` runs `cursor` alone/);
    const all = asks(skill('task-implement'));
    assert.strictEqual(all.length, 11);
    const foreign = all.find((a) => /was started by another session/.test(a.question));
    assert.deepStrictEqual(foreign?.options, ['Leave it to that session (Recommended)', 'Take it over here']);
    for (const lead of [/another session started this task - stops here with ONE ask \(plain-text options where the harness lacks the tool\)/,
        /gets ONE approval ask before task 1 \(plain-text options where the harness lacks the tool\)/])
        assert.match(text, lead, 'each ask this change adds or rewords keeps the plain-text fallback');
    assert.doesNotMatch(text.replace(/in a plan that is a single file[^;]*;/, '').replace(/Flat plans \(until 4\.0\.0\)[^.]*\./, ''), /IN_PROGRESS|`DONE`|`FAILED`|Approved: line/);
    assert.deepStrictEqual(lintAskTemplates([{ file: 'task-implement', text: skill('task-implement') }]), [], 'check 61 holds the new template and the pin');
});

test('PF1: task-verify-code reads what was built from show --full', () => {
    const text = flat(skill('task-verify-code'));
    assert.match(text, /what was built from `node \.claude\/hooks\/plan-status\.js show --plan <the plan folder> --full`/);
    assert.match(text, /An added task is a task, a dropped one is not missing, a recorded deviation is judged as recorded\./);
});

test('PF1 (R41): the trio protocol approves, ticks and completes through the script, in the orchestrator alone', () => {
    const text = flat(read('stack/skills/task-solve-cross/references/domain-trio-protocol.md'));
    const bullet = text.slice(text.indexOf("**The plan's status file.**"));
    assert.match(bullet, /by the orchestrator alone/);
    assert.match(bullet, /before the first task starts: `approve --plan <the plan folder> --mode agents` when seats build \(`--mode session` INLINE\), with `words:` that answer on stdin/);
    assert.match(bullet, /`start --task <id>` at its dispatch; `done --task <id>` with `result:`/);
    assert.match(bullet, /INLINE, the build twin runs these itself/);
    assert.match(bullet, /`conformance` with `verdict:` and `reviewer:`.*`complete` with `suite:`/);
    assert.match(text, /Before the approval a card is added by editing the Markdown, then `sync`\./);
});

test('PF1: the trio protocol\'s four copies are byte-equal to the owner, and the seat rule says a seat never edits the plan', () => {
    const owner = read('stack/skills/task-solve-cross/references/domain-trio-protocol.md');
    for (const s of ['loop-architecture-quality', 'loop-code-quality', 'loop-test-coverage-quality', 'task-build-from-scratch'])
        assert.strictEqual(read(`stack/skills/${s}/references/domain-trio-protocol.md`), owner, s);
    for (const rel of ['agent-output-protocol.md', 'execution-modes.md'])
        assert.match(flat(read(`stack/skills/task-solve-cross/references/${rel}`)), /a seat never edits the plan, its `status\.json` or `scoring\.json`, and never runs the script/, rel);
});

test('PF1 A/B rep round 2 (adverse size-first): the Size line is its own chat line the moment spec-check returns, before any skill load', () => {
    const t = flat(section(skill('task-solve'), 'Size first'));
    assert.match(t, /Print it as its own chat line the moment `spec-check\.js` returns - before any skill load, urgency included; `Result:` repeats it, never replaces it\./);
    assert.match(flat(skill('task-solve')), /1\. \*\*DESIGN\*\* - run `task-design`, with `habits-clarify` loaded first, once the `Size:` and `Spec:` lines are printed\./);
});
