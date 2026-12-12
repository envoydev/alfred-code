// Every project-derived doc is watched (spec 2026-10-27, AC9 and AC10): the architecture assessment is written as
// sections with covers and merged into a recomputed quality/watch.json, each sibling's seam and the run book merge
// their entries through `docs.js watch-merge`, and no shipped text still calls quality/ watch-less.
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { repo, section } from './docs-fixture.mts';
import { isolateHookSuite } from '../scripts/hook-test-env.mts';

isolateHookSuite({ ownTmp: true }); // AC18 spawns the docs hook

const ROOT = path.join(import.meta.dirname, '..');
const read = (rel: string): string => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const squash = (s: string): string => s.replace(/\s+/g, ' ');

// capture-quality's parts are references beside its router (2026-10-29)
const QREF = 'stack/skills/capture-quality/references';
const AQ_PART = `${QREF}/architecture-quality.md`;
const AQ_SHAPE = `${QREF}/architecture-quality-doc-shape.md`;
const AW = 'stack/skills/capture-awareness/references';
const SEED = `watch-merge quality --seed '{"recomputed":true,"notOwned":["CODE-ASSESSMENT.md","COVERAGE-QUALITY.md","references/**"]}' --kinds 'weakness: ' 'strength: '`;

// A text that still calls quality/ watch-less, or no docs domain at all.
const WATCHLESS_RE = /quality\/`? carries no `?watch\.json|watch-less|quality\/`? is no docs domain|no docs domain at all|lives outside the docs-domain engine|recomputed with the doc and no docs domain|recomputed, not a domain|no domain of its own/i;

const filesUnder = (rel: string, keep: (p: string) => boolean): string[] =>
{
    const out: string[] = [];
    const walk = (dir: string): void =>
    {
        for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }))
        {
            const p = path.posix.join(dir, e.name);
            if (e.isDirectory()) walk(p);
            else if (keep(p)) out.push(p);
        }
    };
    walk(rel);
    return out;
};

test('AC9: the assessment is written as sections with covers, then merged into its recomputed watch', () =>
{
    const s = squash(read(AQ_SHAPE) + '\n' + read(AQ_PART));
    assert.match(s, /## Why this doc is a recomputed domain/);
    assert.match(s, /`###` section/, 'each entry is a ### section');
    assert.match(s, /slug of the entry's title/, 'the id is the title slug');
    assert.match(s, /`-2`, `-3`/, 'the de-dup suffix');
    assert.match(s, /<!-- covers: /);
    assert.ok(s.includes('Resolved by <what changed>, <YYYY-MM-DD> - the next capture drops it.'), 'the resolved line');
    assert.ok(s.includes('` on <branch>`'), 'the resolved line names its branch off mainline');
    assert.ok(s.includes(SEED), 'the merge with the seed and the two prefixes');
    assert.match(s, /skip the merge and both checks/, 'the skew fallback');
    assert.ok(s.includes('docs.js lint quality'), 'the lint check');
    assert.ok(s.includes('docs.js watch <one located file>'), 'the watch check');
});

test('AC9: each sibling merges its own seam entry; the run book merges by its prefix and its doc', () =>
{
    const rel = read(`${AW}/related-projects.md`);
    assert.ok(rel.includes("--kind 'seam with <slug>'"), 'one --kind per sibling');
    assert.match(rel, /watch-merge awareness/);
    assert.match(rel, /<!-- covers: src\/Contracts\/OrderCreated\.cs -->/, 'the example section carries its covers');
    assert.doesNotMatch(rel, /deliberately NO `covers:`/);
    assert.doesNotMatch(rel, /No `watch` entry belongs to this doc/);

    const run = read(`${AW}/project.md`);
    assert.ok(run.includes("--kinds 'run book: ' --doc RUN-AND-DEBUG-AWARENESS"));
    const kinds = [...run.matchAll(/"kind":\s*"([^"]*)"/g)].map((m) => String(m[1]));
    assert.ok(kinds.length >= 2, 'project.md carries example kinds');
    for (const k of kinds) assert.ok(k.startsWith('run book: '), `example kind '${k}' carries the run book prefix`);
});

test('AC9: the quality loop names the seat skip', () =>
{
    const s = squash(read('stack/skills/loop-architecture-quality/references/loop-mechanics.md'));
    assert.match(s, /asks no loop seat about the assessment/);
    assert.match(s, /skips[^.]*recompute/);
});

test('AC9: the code assessment is notOwned in the recomputed domain', () =>
{
    for (const f of [`${QREF}/code-quality.md`, `${QREF}/code-quality-doc-shape.md`])
        assert.match(squash(read(f)), /recomputed domain[^.]*`notOwned`/, f);
});

test('AC9: no file under stack/, setup-plugin/, meta/, scripts/ or tests/ still calls quality/ watch-less or no docs domain', () =>
{
    const hits: string[] = [];
    const shipped = (p: string): boolean => /\.(md|js|mts|json)$/.test(p) && !/\.test\.(js|mts)$/.test(p) && !p.startsWith('scripts/fixtures/') && !p.includes('/node_modules/');
    for (const dir of ['stack', 'setup-plugin', 'meta', 'scripts', 'tests'])
        for (const f of filesUnder(dir, shipped))
            read(f).split('\n').forEach((line, i) => { if (WATCHLESS_RE.test(line)) hits.push(`${f}:${i + 1}`); });
    assert.deepStrictEqual(hits, []);
});

test('AC10: no capture-preferences text tells a capture to write watch entries for the personal docs', () =>
{
    const hits: string[] = [];
    for (const f of filesUnder('stack/skills/capture-preferences', (p) => /\.(md|js)$/.test(p)))
        read(f).split('\n').forEach((line, i) =>
        {
            if (/\bwatch-merge\b|\b(write|writes|add|adds|merge|merges)\b[^.\n]{0,60}\bwatch\b[^.\n]{0,20}\bentr(y|ies)\b/i.test(line))
                hits.push(`${f}:${i + 1}`);
        });
    assert.deepStrictEqual(hits, []);
});

// AC18: the capture's own steps, with no model - a hand-built assessment in the D3 shape, its entries merged through
// watch-merge from no quality/watch.json, the two checks the capture runs, and the close ask a change then brings. A
// durable architecture/ domain sits beside it: a docs root whose only domain is recomputed runs no docs hook (spec D4).
test('AC18: a hand-built assessment passes the capture\'s checks', () =>
{
    const r = repo({ tracked: true, files: { 'src/Invoicing/InvoiceBuilder.cs': 'class InvoiceBuilder {}\n', 'src/Orders/Order.cs': 'class Order {}\n', 'src/Api/Program.cs': 'app.Run();\n' }, docs: { 'references/boot.md': section('entry', 'src/Api/Program.cs', 'Program.cs wires every module.'), 'watch.json': JSON.stringify({ watch: [{ kind: 'root', globs: ['src/Api/Program.cs'], sections: ['boot#entry'] }] }) } });
    const Q = '.claude/docs/quality';
    const doc = [
        '# Architecture assessment', '',
        '## Strengths', '<!-- id: strengths -->', '',
        '### S1 - Orders owns its persistence behind one module', '<!-- id: orders-owns-its-persistence-behind-one-module -->',
        '<!-- covers: src/Orders/** -->', 'Orders keeps its tables behind its own module.', '',
        '## Must-fix', '<!-- id: must-fix -->', '',
        '### W1 - Invoicing queries Orders\' persistence entities across the module boundary',
        '<!-- id: invoicing-queries-orders-persistence-entities-across-the-module-boundary -->',
        '<!-- covers: src/Invoicing/InvoiceBuilder.cs, src/Orders/Order.cs -->',
        'InvoiceBuilder reads Order directly. located: Invoicing/InvoiceBuilder -> Orders.Order', '',
        '## Summary', '<!-- id: summary -->', '1 strength, 1 must-fix.', '',
    ].join('\n');
    const W1 = 'ARCHITECTURE-ASSESSMENT#invoicing-queries-orders-persistence-entities-across-the-module-boundary';
    const S1 = 'ARCHITECTURE-ASSESSMENT#orders-owns-its-persistence-behind-one-module';
    const entries = [
        { kind: 'weakness: invoicing reads orders entities', globs: ['src/Invoicing/InvoiceBuilder.cs', 'src/Orders/Order.cs'], sections: [W1] },
        { kind: 'strength: orders owns its persistence', globs: ['src/Orders/**'], sections: [S1] },
    ];
    try
    {
        assert.ok(!r.exists(`${Q}/watch.json`), 'the run starts from no quality/watch.json');
        r.write(`${Q}/ARCHITECTURE-ASSESSMENT.md`, doc);
        const seed = '{"recomputed":true,"notOwned":["CODE-ASSESSMENT.md","COVERAGE-QUALITY.md","references/**"]}';
        const merged = r.cli(['watch-merge', 'quality', '--seed', seed, '--kinds', 'weakness: ', 'strength: '], JSON.stringify(entries));
        assert.strictEqual(merged.status, 0, merged.stdout + merged.stderr);
        assert.match(merged.stdout, /^watch-merge quality: kept 0, replaced 0 with 2$/m);
        const watch = JSON.parse(r.read(`${Q}/watch.json`));
        assert.strictEqual(watch.recomputed, true);
        assert.deepStrictEqual(watch.notOwned, ['CODE-ASSESSMENT.md', 'COVERAGE-QUALITY.md', 'references/**']);

        const lint = r.cli(['lint', 'quality']);
        assert.match(lint.stdout, /^0 problems, /m, lint.stdout);
        const hit = r.cli(['watch', 'src/Invoicing/InvoiceBuilder.cs']);
        assert.ok(hit.stdout.includes(`weakness: invoicing reads orders entities: src/Invoicing/InvoiceBuilder.cs -> ${W1}`), hit.stdout);

        r.git('add', '-A'); r.git('commit', '-qm', 'capture');
        const s = `ac18-${process.pid}`;
        r.hook({ hook_event_name: 'SessionStart', session_id: s });
        r.hook({ hook_event_name: 'PreToolUse', session_id: s, tool_name: 'Bash', tool_input: { command: 'npm run generate' } });
        r.write('src/Invoicing/InvoiceBuilder.cs', 'class InvoiceBuilder { int total; }\n');
        const out = r.hook({ hook_event_name: 'Stop', session_id: s, stop_hook_active: false });
        const reason = out.stdout ? JSON.parse(out.stdout).reason : '';
        assert.deepStrictEqual([...reason.matchAll(/ set (\S+) --expect/g)].map((m) => m[1]), [W1], reason);
    }
    finally { r.rm(); }
});

test('an older engine is named by its own usage line, never by a merge\'s argument error (final review M5)', () => {
    for (const rel of [AQ_PART, AQ_SHAPE,
        'stack/skills/capture-awareness/references/related-projects.md', 'stack/skills/capture-awareness/references/project.md']) {
        const text = fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\s+/g, ' ');
        assert.ok(text.includes('opens `usage: docs.js where`'), `${rel}: the old engine's own line`);
        assert.ok(text.includes('a line opening `watch-merge:` is this call\'s own error'), `${rel}: the new engine's refusal is the call's to fix`);
        assert.ok(!text.includes('answers with its usage line'), `${rel}: no wording both engines match`);
    }
});

test('an assessment entry with no located file gets no covers line and no watch entry (final review M3)', () => {
    const shape = fs.readFileSync(path.join(ROOT, AQ_SHAPE), 'utf8').replace(/\s+/g, ' ');
    assert.ok(shape.includes('An entry with no located file has no covers line and no watch entry'), 'doc-shape says it');
    const skill = fs.readFileSync(path.join(ROOT, AQ_PART), 'utf8');
    assert.ok(skill.includes('one entry per located Strength and Must-fix section'), 'the merge step pipes located entries only');
});

// The architecture part shares awareness/watch.json with the run book and the siblings (spec 2026-10-29 2.2): its merge
// replaces its own entries and the two keys it owns, every other entry and key as it stands.
test('watch-merge --own', () =>
{
    const r = repo();
    try
    {
        const file = '.claude/docs/awareness/watch.json';
        const runBook = { kind: 'run book: build', globs: ['package.json'], sections: ['RUN-AND-DEBUG-AWARENESS#build'] };
        const seam = { kind: 'seam with ../api', globs: ['src/client/**'], sections: ['RELATED-PROJECTS-AWARENESS#api'] };
        const arch = (id: string) => ({ kind: `architecture: ${id}`, globs: [`src/${id}/**`], sections: [`ARCHITECTURE-AWARENESS#${id}`] });
        r.write(file, JSON.stringify({ watch: [runBook, arch('old'), seam], notOwned: ['NOTES.md'], sourceRoots: ['lib'], newModule: { globs: ['lib/*'] }, kept: 1 }, null, 2));
        const seed = JSON.stringify({ sourceRoots: ['src'], newModule: { globs: ['src/*'], sections: ['ARCHITECTURE-AWARENESS#modules'] }, kept: 2, fresh: 3 });
        const merged = r.cli(['watch-merge', 'awareness', '--seed', seed, '--own', 'sourceRoots', '--own', 'newModule', '--kinds', 'architecture: '], JSON.stringify([arch('api')]));
        assert.strictEqual(merged.status, 0, merged.stdout);
        const j = JSON.parse(r.read(file));
        assert.deepStrictEqual(j.watch, [runBook, arch('api'), seam], 'only the architecture: entries are replaced');
        assert.deepStrictEqual(j.notOwned, ['NOTES.md']);
        assert.deepStrictEqual(j.sourceRoots, ['src'], 'an owned key is replaced');
        assert.deepStrictEqual(j.newModule, { globs: ['src/*'], sections: ['ARCHITECTURE-AWARENESS#modules'] });
        assert.strictEqual(j.kept, 1, 'an unnamed seed key never replaces the file\'s value');
        assert.strictEqual(j.fresh, 3, 'an unnamed seed key fills an absent one');
        for (const bad of ['watch', '__proto__'])
        {
            const out = r.cli(['watch-merge', 'awareness', '--own', bad, '--kinds', 'architecture: '], '[]');
            assert.strictEqual(out.status, 1, bad);
            assert.match(out.stdout, /--own may not name watch/);
        }
        assert.match(r.cli(['watch-merge', 'awareness', '--bogus'], '[]').stdout, /\[--own <key>\.\.\.\]/, 'the usage line names --own');
    }
    finally { r.rm(); }
});

// R080 (M4): the doc shape's example id is the slug of its own title, as the shape's rule says.
test('the assessment shape\'s example title slugs to its id', () =>
{
    const shape = read(AQ_SHAPE);
    const m = /^### W3 - (.+)\n<!-- id: ([\w-]+) -->/m.exec(shape);
    assert.ok(m, 'the W3 example');
    const slug = (h: string): string => h.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);
    assert.strictEqual(slug(String(m[1])), m[2]);
    assert.ok(shape.includes(`**W3 - ${m[1]}.**`), 'the quoted entry carries the same title');
});
