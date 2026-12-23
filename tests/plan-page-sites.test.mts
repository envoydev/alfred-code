// The plan-page sentence at the ten approval sites (spec 2026-12-17-plan-page, D7): nine ask blocks and the
// protocol's DESIGN stop in its five vendored copies. Each site runs the plan page check right before its ask.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const REPO = path.join(import.meta.dirname, '..');
const SKILLS = path.join(REPO, 'stack', 'skills');
const PIN = 'Before the ask, run `node .claude/hooks/plan-status.js page --plan <the plan>`. On `due`, load `habits-explain-topic` and write the page by its plan track. On `current` or `off`, write nothing. On any other exit, say `Plan page: not written - <its line>` and go on. Name the page path in the question when a page exists.';
const LINES_ABOVE_ASK = 10;
const squash = (text: string): string => text.replace(/\s+/g, ' ').trim();
const read = (rel: string): string => fs.readFileSync(path.join(REPO, rel), 'utf8');
const countOf = (text: string, part: string): number => text.split(part).length - 1;

const ASK_SITES: [string, string][] = [
    ['stack/skills/task-solve/SKILL.md', 'Full spec - designed and audited in one step (<the Passes: line>'],
    ['stack/skills/task-solve/SKILL.md', 'The plan is gated. Build it'],
    ['stack/skills/task-solve-cross/SKILL.md', 'The plan passed the audit'],
    ['stack/skills/task-solve-cross/SKILL.md', 'Full spec - designed and audited in one step (<the five audit verdicts>)'],
    ['stack/skills/task-build-from-scratch/SKILL.md', '<slice> plan, <N> tasks. Build it?'],
    ['stack/skills/loop-architecture-quality/SKILL.md', '<plan id>, <N> tasks. Build it?'],
    ['stack/skills/loop-code-quality/SKILL.md', '<plan id>, <N> tasks. Build it?'],
    ['stack/skills/loop-test-coverage-quality/SKILL.md', '<plan id>, <N> tasks. Build it?'],
    ['stack/skills/task-implement/SKILL.md', '<plan> is not approved. Build it?'],
    ['stack/skills/loop-quality/references/substantial-tier.md', '<plan id>, <N> tasks. Build it?'],
];
const PROTOCOLS = [
    'task-solve-cross', 'loop-architecture-quality', 'loop-code-quality', 'loop-test-coverage-quality', 'task-build-from-scratch', 'loop-quality',
].map((skill) => `stack/skills/${skill}/references/domain-trio-protocol.md`);
const SITE_FILES = [...new Set(ASK_SITES.map(([file]) => file)), ...PROTOCOLS.slice(1)];
const OWNER = 'stack/skills/task-solve/SKILL.md';
const COPIES: Record<string, number> = { [OWNER]: 2, 'stack/skills/task-solve-cross/SKILL.md': 2 };
const NON_SITES: [string, RegExp][] = [
    ['stack/skills/issue-diagnoser/SKILL.md', /Build it from that file|Build it here: \/task-solve|Build it in a fresh session/],
    ['stack/skills/task-implement/SKILL.md', /Build it here\?/],
    ['stack/skills/habits-explain-topic/SKILL.md', /Build it as one self-contained HTML file/],
    ['stack/skills/dotnet-hosted-services/references/resilience-and-io.md', /Build it:/],
];
const APPROVAL_LABEL = /Approve and build|Approve - build|Build as planned|Build it/;

const walk = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true })
    .flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : e.name.endsWith('.md') ? [path.join(dir, e.name)] : []));

/** The line of the ask fence whose next non-blank line starts with the question. */
const askFenceLine = (lines: string[], question: string): number =>
    lines.findIndex((l, i) => /^```ask\s*$/.test(l.trim()) && (lines[i + 1] ?? '').trim().startsWith(question));

test('each ask site holds the sentence in the ten lines before its ask block', () =>
{
    for (const [file, question] of ASK_SITES)
    {
        const lines = read(file).split(/\r?\n/);
        const fence = askFenceLine(lines, question);
        assert.ok(fence > 0, `${file}: no ask block opens with '${question}'`);
        const above = squash(lines.slice(Math.max(0, fence - LINES_ABOVE_ASK), fence).join(' '));
        assert.ok(above.includes(squash(PIN)), `${file}: the ten lines above '${question}' lack the plan page sentence`);
    }
});

test('each protocol copy holds the sentence in its DESIGN step, before its STOP', () =>
{
    const owner = read(PROTOCOLS[0] as string);
    for (const file of PROTOCOLS)
    {
        const text = read(file);
        assert.equal(text, owner, `${file}: not byte-equal to the owner copy`);
        const design = text.split(/\r?\n/).find((l) => l.startsWith('1. **DESIGN**')) ?? '';
        const at = design.indexOf(PIN);
        assert.ok(at > 0, `${file}: the DESIGN line lacks the plan page sentence`);
        assert.ok(at < design.indexOf('Then STOP: present the gated plan'), `${file}: the sentence sits after the STOP`);
    }
});

test('the sentence count per file', () =>
{
    let total = 0;
    for (const file of [OWNER, ...SITE_FILES.filter((f) => f !== OWNER), PROTOCOLS[0] as string])
    {
        const n = countOf(squash(read(file)), squash(PIN));
        assert.equal(n, COPIES[file] ?? 1, `${file}: ${n} copies of the sentence`);
        total += n;
    }
    assert.equal(total, 16, 'sixteen copies in all');
});

test('no approval label outside the ten sites and the non-sites', () =>
{
    const askOpenings = new Map<string, string[]>();
    for (const [file, question] of ASK_SITES) askOpenings.set(file, [...(askOpenings.get(file) ?? []), question]);
    const bad: string[] = [];
    for (const abs of walk(SKILLS))
    {
        const rel = path.relative(REPO, abs).split(path.sep).join('/');
        const lines = fs.readFileSync(abs, 'utf8').split(/\r?\n/);
        // the line span of each ask block whose question is a site's
        const spans: [number, number][] = [];
        for (const question of askOpenings.get(rel) ?? [])
        {
            const start = askFenceLine(lines, question);
            if (start < 0) continue;
            let end = start + 1;
            while (end < lines.length && !/^```\s*$/.test((lines[end] as string).trim())) end++;
            spans.push([start, end]);
        }
        lines.forEach((line, i) =>
        {
            if (!APPROVAL_LABEL.test(line)) return;
            if (spans.some(([a, b]) => i >= a && i <= b)) return;
            if (PROTOCOLS.includes(rel) && line.startsWith('1. **DESIGN**')) return;
            if (NON_SITES.some(([file, re]) => file === rel && re.test(line))) return;
            bad.push(`${rel}:${i + 1} - rule it a site or a non-site`);
        });
    }
    assert.deepEqual(bad, []);
});

test('the pin is registered', () =>
{
    const rule = JSON.parse(read('meta/shared-rules.json')).rules['plan-page-before-approval'];
    assert.ok(rule, 'plan-page-before-approval is missing from meta/shared-rules.json');
    assert.deepEqual(rule.owner, { file: OWNER, marker: PIN });
    const sites: { file: string; marker: string }[] = rule.sites;
    const expected = [...new Set(ASK_SITES.map(([file]) => file))].filter((f) => f !== OWNER).concat(PROTOCOLS);
    assert.deepEqual(sites.map((s) => s.file).sort(), expected.sort());
    assert.equal(sites.length, 13);
    for (const s of sites) assert.equal(s.marker, PIN, `${s.file}: marker`);
});

test('no ask put: the waiver lines name the page', () =>
{
    const mech = squash(read('stack/skills/task-solve/references/step-mechanics.md'));
    assert.ok(mech.includes('its `Result:` line carries `page: <the page path>`'));
    assert.ok(mech.includes('The plan approval stop (step 3, or the merged-path ask) can take its recommended option without an ask. It still runs the plan page check first.'), 'the waiver bullet names the stop');
    assert.ok(squash(read('stack/skills/task-solve-cross/references/execution-modes.md')).includes('`plan_review: waived - page: <the page path>`'));
});

test('two plans, two pages', () =>
{
    const text = read('stack/skills/task-solve-cross/references/cross-domain-run.md');
    const at = text.indexOf('run the `plan-status.js page` check once for each plan folder');
    assert.ok(at > 0);
    assert.ok(at < text.indexOf('## Example - one routed run'), 'the rule sits in the sequence, before the example');
});

test('no site holds the sentence as a paragraph of its own', () =>
{
    for (const [file] of ASK_SITES)
        for (const line of read(file).split(/\r?\n/)) assert.notEqual(line.trim(), PIN, `${file}: the sentence stands alone`);
});
