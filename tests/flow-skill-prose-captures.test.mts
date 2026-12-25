// The flow and capture skills' prose facts, audit 2.1.5 Minors M77-M89: each block names the finding it holds, so a later edit that brings the wrong claim back goes red here.

import assert from 'node:assert';
import path from 'node:path';
import test from 'node:test';
import { read, exists, flat, body, skill, section, shared, copiesOf, part } from './flow-skill-prose-fixture.mts';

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

test('the usage batch writes the dump and the full report of each session, and the report closes on a heading of its own', () => {
    const mech = read('stack/skills/capture-usage-report/references/run-mechanics.md');
    const batches = [...mech.matchAll(/cat > "<tmp>\/run\.sh" <<'EOF'\n([\s\S]*?)\nEOF\n/g)].map((m) => m[1] ?? '');
    assert.strictEqual(batches.length, 2, 'the consent shape and the no-consent shape');
    const count = (text: string, part: string): number => text.split(part).length - 1;
    for (const batch of batches)
    {
        const skeletons = count(batch, '--out "$out/$sid/report-usage.md"');
        assert.ok(skeletons > 0, 'the batch writes the skeleton');
        assert.strictEqual(count(batch, '--out "$out/$sid/usage-$sid.json"'), skeletons, 'a dump beside each skeleton');
        assert.strictEqual(count(batch, '--out "<tmp>/$sid-full.txt"'), skeletons, 'a full report for each skeleton');
    }
    assert.match(read('stack/skills/capture-usage-report/references/bundle-brief.md'), /usage-<sid>\.json/, 'the brief names the file the batch writes');
    assert.match(flat(skill('capture-usage-report')), /`<tmp>\/<sid>-full\.txt` \([^)]*\), verbatim at the end under `## Full analyzer report`\./, 'the appended text has its own heading');
});

test('W2: SUMMARY.md carries the rollup, a Per project section and the three-level judgment', () => {
    const text = flat(skill('capture-usage-report'));
    assert.match(text, /a `## Per project` section/);
    assert.match(text, /a one-off is the session's finding, a repeat inside one project is that project's, a repeat across projects is the stack's/);
});

// ---- M86: the coverage loop keeps a declined set like its two siblings ----------------------------------------
test('M86: the quality loop keeps an in-run declined set', () => {
    // One loop holds the rule now, so no registry entry: its own words.
    const text = flat(read('stack/skills/loop-quality/references/substantial-tier.md'));
    assert.match(text, /\*\*decline or defer adds the entry to this run's declined set\*\*, .* - an in-context list only, never written to a file/);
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
        'loop-quality': {
            run: ['SKILL.md', 'references/test-coverage-quality.md'], pointer: 'references/staged-mode.md',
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
