import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { scopedFor, parse } from '../scripts/scope-agent-preloads.mts';
import * as placementLib from '../scripts/plugin-placement.mts';

const { placement, CORE } = placementLib;

const ROOT = path.join(import.meta.dirname, '..');
const rows = scopedFor();
const place = placement();

test('every agent with a preload list is placed, and every cite it makes is reachable', () => {
    assert.ok(rows.length >= 30, `expected the seats to declare preloads, got ${rows.length}`);
    for (const r of rows) assert.strictEqual(r.problem, null, `${r.file}: ${r.problem}`);
});

test('the shipped files are already scoped - the generator has nothing to do', () => {
    const stale = rows.filter(r => r.block !== r.wanted).map(r => r.file);
    assert.deepStrictEqual(stale, [], 'run `npm run scope-preloads` and commit the result');
});

// 2.1.0: every house skill is a project copy and every seat rides the core, so every house cite is
// BARE - the project copy (plugin-migration-evidence S6: a plugin seat's bare preload loaded the project
// copy). The graph closes a picked seat's preloads into its selection, so the copy is there whenever
// the seat is not denied.
test('every house cite is bare - the project copy - and names a library skill', () => {
    const library = new Set(place.library.skills);
    let bare = 0;
    for (const r of rows)
    {
        for (const line of r.wanted.split('\n').map(l => l.replace(/^\s*-\s*/, '').trim()).filter(Boolean))
        {
            if (line === 'skills:' || line.includes(':')) { assert.ok(!line.startsWith(`${CORE}:`), `${r.file}: ${line} is scoped to the core, which carries no skill`); continue; }
            bare++;
            assert.ok(library.has(line), `${r.file}: bare ${line} must be a library skill`);
        }
    }
    assert.ok(bare > 100, `the seats preload house skills (${bare})`);
});

// No shipped agent preloads a foreign skill since R72, so a fixture seat carries one.
test('a FOREIGN cite is left exactly as it is - this generator owns house skills only', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'preload-foreign-'));
    try
    {
        fs.writeFileSync(path.join(dir, 'issue-diagnoser-ci.md'),
            '---\nname: issue-diagnoser-ci\nskills:\n  - other-plugin:some-skill\n  - alfred-code:habits-root-cause\n---\n\nbody\n');
        const [row] = scopedFor({ agentsDir: dir });
        assert.ok(row, 'the fixture seat is read');
        assert.strictEqual(row.problem, null, row.problem ?? undefined);
        assert.strictEqual(row.wanted, 'skills:\n  - other-plugin:some-skill\n  - habits-root-cause\n',
            'the foreign cite is untouched, the house one bare');
    }
    finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// 'You can't preload skills that set disable-model-invocation: true, since preloading draws from the
// same set of skills Claude can invoke' (code.claude.com/docs/en/sub-agents) - such a cite is skipped
// silently at dispatch, so the generator refuses it.
test('a preload of a manual-only skill is a problem - Claude Code skips it silently', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'preload-dmi-'));
    try
    {
        fs.writeFileSync(path.join(dir, 'aspnet-implementer.md'), '---\nname: aspnet-implementer\nskills:\n  - task-solve\n  - csharp\n---\n\nbody\n');
        const [row] = scopedFor({ agentsDir: dir });
        assert.ok(row, 'the fixture seat is read');
        assert.match(String(row.problem), /task-solve is manual-only/);
    }
    finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('both diagnosers preload the house root-cause skill, bare', () => {
    for (const file of ['issue-diagnoser-ci.md', 'issue-diagnoser-runtime.md'])
    {
        const r = rows.find(x => x.file === file);
        assert.ok(r, `${file} declares preloads`);
        assert.match(r.block, /^\s*-\s*habits-root-cause$/m, `${file} preloads habits-root-cause`);
        assert.doesNotMatch(r.block, /superpowers/, `${file} still preloads a superpowers skill`);
    }
});

test('a flow-style skills: line is reported, never silently guessed at', () => {
    assert.throws(() => parse('---\nname: x\nskills: [a, b]\n---\nbody\n', 'x.md'), /not a YAML list/);
    assert.strictEqual(parse('---\nname: x\n---\nbody\n', 'x.md'), null, 'no list at all is simply nothing to do');
});

test('the graph still stores BARE skill names, or placement and the prefix would define each other', () => {
    const graph = JSON.parse(fs.readFileSync(path.join(ROOT, 'meta/stack-graph.json'), 'utf8')) as { agents: Record<string, { skills?: string[] }> };
    for (const [agent, node] of Object.entries(graph.agents))
        for (const s of node.skills || [])
            assert.ok(!s.includes(':'), `${agent} carries a scoped name in the graph: ${s}`);
});
