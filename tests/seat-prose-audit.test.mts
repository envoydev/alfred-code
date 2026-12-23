// The audits of 2026-10-08 and 2026-10-14 on the agents (agents.md F01-F17, hooks.md #9, AG02-AG04, AG07, ab-Q5, ab-P4) and PF1: each test names the report row it holds, so a regression reads as the audit line it reopens.

import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { body, copiesOf, listedIn, meta, read, readRel, rules, seats, section, squash } from '../scripts/seat-files.mts';
import { ROOT } from './seat-prose-fixture.mts';

// --- 2026-10-08 audit (agents.md F01-F17, hooks.md #9) ------------------------------------------------
// Each case names the report row it holds, so a regression reads as the audit line it reopens.
const designers = seats.filter((s) => s.endsWith('-solution-designer'));
const implementers = seats.filter((s) => s.endsWith('-implementer'));
const resolvers = seats.filter((s) => s.endsWith('-resolver'));
const diagnosers = ['issue-diagnoser-ci', 'issue-diagnoser-runtime'];
// The `## Scope` section's first paragraph - the Use-when line.
const scopeLine = (seat: string): string => (section(body(seat), 'Scope').split('\n\n')[1] || '').replace(/\s+/g, ' ').trim();

test('agents F01: integration-reviewer runs migrations only on a disposable database, as data-verifier does', () =>
{
    const text = squash(body('integration-reviewer'));
    assert.ok(text.includes('both on a disposable database this run starts (the Testcontainers fixture or a throwaway container) - never to the project\'s configured connection'), 'check 4 names its target');
    assert.ok(text.includes('the down path (or a documented forward-fix) is proven on that same database'));
    assert.ok(text.includes('the migration scripts (against the disposable database of check 4)'), 'the Bash line points at the same target');
    const entry = rules()['migration-disposable-database'];
    assert.ok(entry, 'registered');
    assert.strictEqual(entry.owner.file, 'stack/agents/data-verifier.md');
    assert.deepStrictEqual([...listedIn('migration-disposable-database')].sort(),
        ['stack/agents/data-verifier.md', 'stack/agents/evidence-gatherer.md', 'stack/agents/integration-reviewer.md']);
});

// Audit 2026-10-21 agents T1-1 / ruling A-Q2 replaced F02's hand-back: the seat repros on a clone of its own under the OS
// temp dir, so the project's tree is never switched and has nothing to hand back.
test('agents F02 / T1-1: issue-diagnoser-ci repros on a temp clone and never touches the project tree', () =>
{
    const text = squash(body('issue-diagnoser-ci'));
    assert.ok(text.includes('Repro on a clone of your own under the OS temp dir, never in the shared checkout'));
    assert.ok(text.includes("Name the clone's path and ref in the report; the project's tree is never touched."));
    assert.ok(!/Add an isolated `git worktree`|only when the tree is yours alone/.test(text), 'the old checkout route the gate refuses');
});

test('agents F04: every designer closes on literal status and contract_version lines, the verdict no longer mid-report', () =>
{
    assert.strictEqual(designers.length, 10);
    for (const s of designers)
    {
        const report = squash(section(body(s), 'Report'));
        assert.ok(!report.includes('End with the verdict'), `${s}: the 'end with X, then Y' order`);
        const close = report.indexOf('Close with a literal `status:` line - PLAN_READY, or NEEDS_CONTEXT / BLOCKED_CONTRACT_CHANGE when blocked - and a literal `contract_version:` line');
        assert.ok(close > report.indexOf('the integration notes') && close > report.indexOf('task list'), `${s}: the close comes after the plan`);
        assert.ok(listedIn('designer-verdict-line').has(`stack/agents/${s}.md`), `${s}: pinned`);
    }
});

test('agents F08: resolvers and diagnosers close on a literal status line', () =>
{
    for (const s of [...resolvers, ...diagnosers])
    {
        const report = squash(section(body(s), 'Report'));
        assert.doesNotMatch(report, /Lead with a status|End with a diagnosis status|give the diagnosis status/, s);
        assert.ok(report.includes('Close with a literal `status:` line, the last line of the report - '), s);
        assert.ok(report.trim().endsWith('reads as a seat death.') || report.trim().endsWith('reads as a status-less return.'), `${s}: the close is the section's last sentence`);
    }
    for (const s of resolvers) assert.ok(listedIn('working-seat-status-vocabulary').has(`stack/agents/${s}.md`), s);
});

test('agents F05: the trimmed Scopes keep the short Use-when shape, and no Scope carries a roster attribution or a flow name', () =>
{
    const trimmed = [...['wpf', 'winforms', 'console', 'windows-service', 'ionic-angular', 'data', 'devops', 'browser-extension']
        .flatMap((st) => [`${st}-implementer`, `${st}-verifier`, `${st}-solution-designer`]), 'related-project-analyzer'];
    assert.strictEqual(trimmed.length, 25);
    for (const s of trimmed)
    {
        const line = scopeLine(s);
        assert.ok(line.length > 0 && line.length <= 450, `${s}: Scope ${line.length} chars`);
        assert.doesNotMatch(line, /primary caller/, `${s}: a caller attribution`);
    }
    for (const s of seats) assert.doesNotMatch(scopeLine(s), /Best (dispatched|as)|task-build-from-scratch|task-verify-code|\/code-review/, s);
});

test('agents F07: the colliding descriptions draw the sibling boundary, and no resolver claims a hand-off it cannot make', () =>
{
    const d = (s: string): string => meta(s).description;
    assert.match(d('aspnet-implementer'), /schema\/migration tasks \(data-implementer\)/);
    assert.match(d('aspnet-solution-designer'), /schema-only change \(data-solution-designer\)/);
    assert.match(d('aspnet-verifier'), /schema is data-verifier/);
    for (const role of ['implementer', 'solution-designer', 'verifier'])
        assert.match(d(`web-angular-${role}`), new RegExp(`Ionic/Capacitor \\(ionic-angular-${role}\\)`), role);
    assert.match(d('issue-diagnoser-runtime'), /a red test suite \(the test resolvers\)/);
    assert.match(d('architecture-analyzer'), /rule-based findings \(code-quality-analyzer\)/);
    for (const s of ['dotnet-build-error-resolver', 'ng-build-error-resolver'])
        assert.doesNotMatch(read(s), /hands off to/, `${s}: the seat holds no Agent tool`);
    for (const s of seats) assert.ok(d(s).length <= 300, `${s}: ${d(s).length}`);
});

test('agents F11: every implementer treats a red outside its boundary as BLOCKED, not an attempt', () =>
{
    assert.strictEqual(implementers.length, 10);
    for (const s of implementers) assert.ok(squash(body(s)).includes('A red that traces to code OUTSIDE your boundary'), s);
    assert.deepStrictEqual([...listedIn('implementer-solution-test-gate')].sort(), implementers.map((s) => `stack/agents/${s}.md`).sort(), 'the sibling-red half is pinned in every copy');
});

test('hooks #9: no implementer is told to git-restore its own files - the discard guard blocks it and only the user can open it', () =>
{
    for (const s of implementers)
    {
        const text = squash(body(s));
        assert.ok(!text.includes('beyond your own task\'s files'), `${s}: the carve-out the guard blocks`);
        assert.ok(text.includes('revert YOUR files by editing them back'), s);
    }
});

test('agents F13: the diagnoser and analyzer copies are pinned', () =>
{
    const want = {
        'diagnoser-sanctioned-nested-dispatch': ['stack/agents/issue-diagnoser-ci.md', 'stack/agents/issue-diagnoser-runtime.md', 'stack/skills/task-solve-cross/references/issue-investigation.md'],
        'diagnoser-gather-accounting': ['stack/agents/issue-diagnoser-ci.md', 'stack/agents/issue-diagnoser-runtime.md'],
        'analyzer-first-call-navigation': ['stack/agents/architecture-analyzer.md', 'stack/agents/code-quality-analyzer.md', 'stack/agents/code-style-analyzer.md'],
        'analyzer-bash-reading-only': ['stack/agents/architecture-analyzer.md', 'stack/agents/code-quality-analyzer.md', 'stack/agents/code-style-analyzer.md', 'stack/agents/test-coverage-analyzer.md'],
        'analyzer-batch-lookups': ['stack/agents/code-quality-analyzer.md', 'stack/agents/code-style-analyzer.md'],
        'analyzer-generated-code-excluded': ['stack/agents/code-quality-analyzer.md', 'stack/agents/code-style-analyzer.md'],
    };
    for (const [id, files] of Object.entries(want)) assert.deepStrictEqual([...listedIn(id)].sort(), files.sort(), id);
});

test('agents F14 + F16: the run-book line leads with its condition, and the gatherer skips it when it never runs the app', () =>
{
    const line = 'When the run book `<docs-path>/awareness/RUN-AND-DEBUG-AWARENESS.md` exists - `PROJECT-AWARENESS.md`, its legacy name, in an install not yet updated - follow it before you start, log into or hand-check the app';
    for (const s of [...seats.filter((x) => x.endsWith('-verifier')), 'issue-diagnoser-runtime', 'evidence-gatherer', 'integration-reviewer'])
    {
        const text = squash(body(s));
        assert.ok(text.includes(line), s);
        assert.ok(!text.includes('Before you start, log into'), `${s}: the line that read as 'log in before you start'`);
    }
    assert.ok(squash(body('evidence-gatherer')).includes('A gather-task that never runs the app - a CI-log pull, a symbol lookup - skips it.'));
});

test('agents F15 + F17: no implementation product in a role line, and the reviewer\'s fallback reads as three bullets', () =>
{
    for (const s of seats) assert.ok(!body(s).includes('serena-first'), s);
    const text = body('integration-reviewer');
    assert.ok(!text.includes('predates 2.1.0'), 'install history dropped');
    assert.match(text, /^- When that Glob finds nothing \(the project switched that skill off\), gate on the two essentials/m);
    assert.match(text, /^- Load the domain skill for a seam you must judge in depth/m);
});

test('agents F06: every quoted skill-section pointer in a trap list resolves to a heading of a skill the seat preloads', () =>
{
    const headings = (skill: string): string[] =>
    {
        try { return fs.readFileSync(path.join(ROOT, 'stack', 'skills', skill, 'SKILL.md'), 'utf8').split('\n').filter((l) => l.startsWith('## ')).map((l) => l.slice(3).trim()); }
        catch { return []; }
    };
    let pointers = 0;
    for (const s of seats)
    {
        const traps = section(body(s), 'Failure modes I hunt');
        const preloads = meta(s).skills || [];
        for (const m of traps.matchAll(/'## ([^']+)'/g))
        {
            pointers++;
            const pointer = m[1];
            assert.ok(pointer !== undefined, `${s}: the pointer names a heading`);
            assert.ok(preloads.some((k) => headings(k).some((h) => h.startsWith(pointer))), `${s}: '## ${pointer}' is no heading of ${preloads.join(', ')}`);
        }
    }
    assert.ok(pointers >= 20, `found ${pointers}`);
    const asp = squash(section(body('aspnet-implementer'), 'Failure modes I hunt'));
    assert.ok(!asp.includes('(the loaded skills carry the fix;'), 'the over-claim: three of the seven traps have no preload home');
    for (const h of ['Session lifetime and thread-safety', 'Identity map and change tracking', 'Loading strategy and N+1', 'Model expected failures as return values'])
        assert.ok(asp.includes(`'## ${h}'`), h);
});

// --- audit 2026-10-14 AG04: every working seat closes on its status line --------------------------------------
// The routers read 'a closing status line' (domain-trio-protocol, step-mechanics); the implementers and verifiers still
// opened their close with it ('end with X, then Y'), the order 10-08 F04 fixed for the designers. One shape for all.
test('AG04: implementers and verifiers put the status and contract_version lines last', () =>
{
    const working = seats.filter((s) => s.endsWith('-implementer'));
    const checking = seats.filter((s) => s.endsWith('-verifier'));
    assert.strictEqual(working.length, 10);
    assert.strictEqual(checking.length, 10);
    for (const s of working)
    {
        const report = squash(section(body(s), 'Report')).trim();
        assert.ok(!report.includes('End with a status'), `${s}: the 'end with X, then Y' order`);
        const close = report.indexOf('Close with a literal `status:` line - DONE, DONE_WITH_CONCERNS, NEEDS_CONTEXT, BLOCKED, or BLOCKED_CONTRACT_CHANGE - then the task\'s contract_version as a literal `contract_version:` line');
        assert.ok(close > report.indexOf('Report the task built'), `${s}: the close follows the report items`);
        assert.ok(report.endsWith('the last two lines of the report.'), `${s}: the close is the section's last sentence`);
    }
    for (const s of checking)
    {
        const text = body(s);
        const lines = text.slice(text.indexOf('End with exactly this output contract')).split('\n');
        const start = lines.findIndex((l) => l.startsWith('- '));
        let end = start;
        while (end < lines.length && lines[end]?.startsWith('- ')) end++;
        const items = lines.slice(start, end);
        assert.ok(items.length >= 5, `${s}: the footer list`);
        assert.ok(text.includes("literal `status:` and `contract_version:` lines, the report's last two"), `${s}: the header says where they go`);
        assert.deepStrictEqual(items.slice(-2), ['- `status: SIGNED_OFF | PUNCH_LIST | BLOCKED_BY_BUILD | BLOCKED_BY_TESTS | CONTRACT_MISMATCH`', '- the contract_version gated against'], s);
    }
});

// --- audit 2026-10-14 AG03 / AG07: a seat names the boundary, never the skill that calls it -------------------------
test('AG03 / AG07: the data implementer hands app-side mapping to the app stack, and no analyzer names its capture', () =>
{
    assert.match(meta('data-implementer').description, /or for the app-side EF Core mapping \(the app stack's implementer\)\.$/);
    for (const s of ['code-style-analyzer', 'test-coverage-analyzer', 'related-project-analyzer'])
    {
        const text = squash(read(s));
        assert.doesNotMatch(text, /capture-(code-style|test-coverage|related-projects) skill/, `${s}: a named caller`);
        assert.ok(text.includes('The capture that dispatched you'), `${s}: the described caller`);
    }
    assert.doesNotMatch(squash(read('code-style-analyzer')), /primary caller/, 'code-style-analyzer: a caller attribution');
    assert.doesNotMatch(squash(read('security-auditor')), /code-quality stage's ARCHITECTURE\.md orientation/, 'security-auditor: verifier-only text (AG05)');
});

// --- audit 2026-10-14 AG02 (the user's ruling, option a): a verifier dispatched with no contract_version ---------------
// task-verify-plan sends `<stack>-verifier` to audit a plan file, task-verify-code and the commit checkpoint send it to
// review a diff where a plan is optional - but the seat gated only landed trio work against the ledger, footered EVERY
// trio-verify report, and turned 'missing task context' into CONTRACT_MISMATCH. One registered carve-out beside the
// rubric one, and the footer names the exception.
const DIRECT = '- When the brief carries no contract_version - a direct review (task-verify-code, the commit checkpoint) or a plan audit (task-verify-plan) - the brief is the spec: review the diff, and the plan file when the brief names one; for a plan audit run the brief\'s passes over the plan file with no build or test rerun and return the output fields the brief names (a plan audit\'s eight, `Passes:` among them) above the closing lines; skip the ledger checks and the handoff WRITE; close with the same `status:` vocabulary and `contract_version: none`.';
const DIRECT_FOOTER = 'and this footer MUST NOT be appended; a direct dispatch (a brief with no contract_version) is excepted too - its Conventions carve-out is authoritative, and its last line reads `contract_version: none`:';
test('AG02: every verifier carries the direct-dispatch carve-out beside the rubric one, pinned, and its footer excepts it', () =>
{
    const checking = seats.filter((s) => s.endsWith('-verifier'));
    assert.strictEqual(checking.length, 10);
    for (const s of checking)
    {
        const conv = section(body(s), 'Conventions');
        const lines = conv.split('\n');
        const rubric = lines.findIndex((l) => l.startsWith('- When dispatched by the `loop-quality` skill\'s staged code run with a stage rubric'));
        assert.ok(rubric >= 0, `${s}: the rubric carve-out`);
        assert.strictEqual(lines[rubric + 1], DIRECT, `${s}: the direct-dispatch carve-out sits right after it, verbatim`);
        assert.ok(squash(body(s)).includes(DIRECT_FOOTER), `${s}: the footer names the exception`);
        // the trio footer and its two closing lines are unchanged for a trio verify (AG04)
        assert.ok(squash(body(s)).includes('on EVERY trio-verify report this seat returns'), `${s}: the trio footer stands`);
    }
    const files = listedIn('verifier-direct-dispatch');
    assert.deepStrictEqual([...files].sort(), checking.map((s) => `stack/agents/${s}.md`).sort(), 'all 10 pinned');
    const dispatch = rules()['verifier-direct-dispatch'];
    assert.ok(dispatch !== undefined, 'the verifier-direct-dispatch rule exists');
    assert.strictEqual(dispatch.owner.file, 'stack/agents/aspnet-verifier.md');
    for (const c of copiesOf('verifier-direct-dispatch')) assert.ok(squash(readRel(c.file)).includes(squash(c.marker)), `${c.file}: the marker`);
});

test('ab-Q5: the analyzer reads the sibling\'s data root first', () =>
{
    const line = squash(body('related-project-analyzer')).match(/\*\*first_read\*\*[^\n]*?(?= 4\. \*\*seam\*\*)/);
    assert.ok(line, 'the first_read item is there');
    assert.match(line[0], /under the data root of a sibling the stack set up, `\.alfred` in the sibling's root/, 'names the fixed data root');
    assert.doesNotMatch(line[0], /ALFRED_CODE_DATA_PATH|settings\.local\.json/, 'no key and no settings file: the root does not move');
});

test('ab-P4: the footprint names statistics/', () =>
{
    const doc = readRel('docs/install-footprint.md');
    const row = doc.split('\n').find((l) => l.startsWith('- **`.alfred/`**'));
    assert.ok(row, 'the data root row is there');
    assert.match(row, /`state\/`/, 'the hooks\' state folder is named');
    assert.match(row, /`statistics\/`/, 'the ledgers folder is named');
});

// ---- PF1 (plan 2, Task 11): the implementers record an in-chat decision through the plan script; the verifiers read the build record.
const PF_STACKS = ['aspnet', 'browser-extension', 'console', 'data', 'devops', 'ionic-angular', 'web-angular', 'windows-service', 'winforms', 'wpf'];
const PF_DECIDE = 'In-chat, record it with `node .claude/hooks/plan-status.js decide --plan <plan>` (`choice:` and `precedent:` on stdin); in a plan that is a single file, append it to the file\'s `## Decisions` ledger (until 4.0.0); a dispatched seat reports it as `decisions:` lines for the orchestrator to fold in, never editing the shared plan file itself (siblings build in parallel).';
const PF_RECORD = 'Diff the result against the designer\'s plan and each task\'s contract (when the brief carries a build record, the plan is the cards as that record amends them - an added task is a task, a dropped one is not missing, a recorded deviation is judged as recorded):';

test('PF1: every implementer records an in-chat decision through decide, keeps the flat pointer and the decisions: report line', () =>
{
    for (const s of PF_STACKS) assert.ok(read(`${s}-implementer`).includes(PF_DECIDE), s);
    assert.ok(fs.readFileSync(path.join(ROOT, 'stack', 'skills', 'task-implement', 'SKILL.md'), 'utf8').includes(PF_DECIDE), 'task-implement holds the same paragraph');
});
test('PF1: every verifier carries the build-record clause', () =>
{
    for (const s of PF_STACKS) assert.ok(read(`${s}-verifier`).includes(PF_RECORD), s);
});
test('PF1 (R34): no designer body names a Resume: line or a card status line', () =>
{
    for (const s of PF_STACKS) assert.doesNotMatch(read(`${s}-solution-designer`), /`Resume:`|status: TODO/, s);
});
