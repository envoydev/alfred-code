// update-preflight-respell.test.mts - --respell plans, --inventory, --offers and the name and instructions lines.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { isolateHookSuite } from '../scripts/hook-test-env.mts';
import { putWorkspace } from './workspace-fixture.mts';
import { run, scaffold, tempDir, type WorkspaceInput } from './update-preflight-fixture.mts';

// No inherited stack env decides a case, and every scaffold and log folder lands in the suite's own temp dir, removed
// when the suite ends.
isolateHookSuite({ ownTmp: true });

// audit 2026-10-11, session 5e550051: the installer only NAMES an old stack name in the project's own AGENTS.md, and
// step 6 spliced it with a hand `sed -i` after an ask that showed no diff. `--respell` prints that edit line by line
// from the snapshot's own renamed map, and `--apply` writes exactly those lines - the same hits the `!!` line counted.
test('--respell: the project\'s own instruction file gets a per-line plan, and --apply writes only those lines', async () => {
    const dir = tempDir('preflight-respell-');
    try {
        const renamed = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', 'meta', 'stack-manifest.json'), 'utf8')).renamed;
        const renamedSkill = Object.entries(renamed.skills).find(([, n]) => n === 'capture-usage-report');
        assert.ok(renamedSkill !== undefined);
        const [from, to] = renamedSkill;   // a one-to-one rename: a merged one takes a topic form
        const own = [`# Notes`, `Run /${from} after a big change.`, `Keep scripts/${from}.sh as it is.`, `Untouched line.`, ''].join('\r\n');
        fs.mkdirSync(path.join(dir, '.claude'));
        fs.writeFileSync(path.join(dir, '.claude', 'AGENTS.md'), own);
        const dry = run(['--respell', '--root', dir]).out;
        assert.match(dry, new RegExp(`^respell: \\.claude/AGENTS\\.md:2  ${from} -> ${to}$`, 'm'), dry);
        assert.match(dry, new RegExp(`^- Run /${from} after a big change\\.$`, 'm'));
        assert.match(dry, new RegExp(`^\\+ Run /${to} after a big change\\.$`, 'm'));
        assert.match(dry, /^respell: 1 line\(s\) in 1 file\(s\)$/m, 'a name inside a path is no hit');
        assert.strictEqual(fs.readFileSync(path.join(dir, '.claude', 'AGENTS.md'), 'utf8'), own, 'a dry run writes nothing');
        // the installer's `!!` line counts the same hits the plan lists
        const logs: string[] = [];
        // Loaded here, after the suite's isolation: selection.mts loads the prelude, which applies a project's variables on load.
        const { respellRenamed } = await import('../scripts/install/selection.mts');
        respellRenamed({ projectRoot: dir, renamed, log: (m) => logs.push(m), note: () => {} });
        assert.ok(logs.some((l) => l.includes('.claude/AGENTS.md is yours and names 1 old stack name(s)') && l.includes('update-preflight.js --respell')), logs.join('\n'));
        const applied = run(['--respell', '--apply', '--root', dir]).out;
        assert.match(applied, /^respelled: \.claude\/AGENTS\.md - 1 line\(s\)$/m, applied);
        assert.strictEqual(fs.readFileSync(path.join(dir, '.claude', 'AGENTS.md'), 'utf8'), own.replace(`/${from} `, `/${to} `), 'that line alone, CRLF kept');
        assert.match(run(['--respell', '--root', dir]).out, /^respell: none$/m, 'a second run has nothing to do');
        fs.rmSync(path.join(dir, '.claude', 'AGENTS.md'));
        assert.match(run(['--respell', '--root', dir]).out, /^respell: none$/m, 'no instruction file is nothing to do');
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// 2026-10-29 (spec 5.3): the plan the user approves is the edit written, so a merged name's command form shows its topic
// word - read from the snapshot's top-level renamedTopics, which the raw `renamed` block does not carry. Invented names:
// the real old ones live in install-renames-quality-respell.test.mts.
test('--respell shows the topic form of a merged name', () => {
    const dir = tempDir('preflight-respell-topic-');
    try {
        const snap = path.join(dir, 'snap');
        fs.mkdirSync(path.join(snap, 'meta'), { recursive: true });
        fs.writeFileSync(path.join(snap, 'meta', 'stack-manifest.json'), JSON.stringify({
            renamed: { skills: { 'capture-alpha-part': 'capture-merged' } }, renamedTopics: { 'capture-alpha-part': 'alpha-part' },
        }));
        fs.mkdirSync(path.join(dir, 'root', '.claude'), { recursive: true });
        fs.writeFileSync(path.join(dir, 'root', '.claude', 'AGENTS.md'), 'Run /capture-alpha-part src first.\n');
        const dry = run(['--respell', '--snapshot', snap, '--root', path.join(dir, 'root')]).out;
        assert.match(dry, /^respell: \.claude\/AGENTS\.md:1 {2}capture-alpha-part -> capture-merged alpha-part$/m, dry);
        assert.match(dry, /^\+ Run \/capture-merged alpha-part src first\.$/m, dry);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// spec 2026-10-29 2.1 step 4 (D5): a section ref in a file the stack does not own - a plan, the user's notes - is named by
// the update and planned here, never rewritten unasked; the key rows ride the same plan and apply as the name rows.
test('--respell plans a section-key row', () => {
    const dir = tempDir('preflight-respell-keys-');
    try {
        const put = (rel: string, text: string) => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), text); };
        put('.alfred/docs/awareness/ARCHITECTURE-AWARENESS.md', '# Architecture\n\n## Modules\n<!-- id: modules -->\n');
        put('.alfred/docs/awareness/watch.json', '{}\n');
        const plan = '# Plan\n\nSee ARCHITECTURE#modules and docs/ARCHITECTURE.md#deploy.\n';
        put('.alfred/docs/work/plans/p.md', plan);
        const dry = run(['--respell', '--root', dir]).out;
        assert.match(dry, /^respell: \.alfred\/docs\/work\/plans\/p\.md:3 {2}ARCHITECTURE -> ARCHITECTURE-AWARENESS$/m, dry);
        assert.match(dry, /^\+ See ARCHITECTURE-AWARENESS#modules and docs\/ARCHITECTURE\.md#deploy\.$/m, 'a path-qualified ref to another file is no hit');
        assert.strictEqual(fs.readFileSync(path.join(dir, '.alfred/docs/work/plans/p.md'), 'utf8'), plan, 'a dry run writes nothing');
        const applied = run(['--respell', '--apply', '--root', dir]).out;
        assert.match(applied, /^respelled: \.alfred\/docs\/work\/plans\/p\.md - 1 line\(s\)$/m, applied);
        assert.strictEqual(fs.readFileSync(path.join(dir, '.alfred/docs/work/plans/p.md'), 'utf8'), plan.replace('See ARCHITECTURE#', 'See ARCHITECTURE-AWARENESS#'));
        assert.match(run(['--respell', '--root', dir]).out, /^respell: none$/m, 'a second run has nothing to do');
        // the map back at its old home: the key is not complete, so no row
        put('.alfred/docs/architecture/ARCHITECTURE.md', '# old\n');
        put('.alfred/docs/work/plans/q.md', 'ARCHITECTURE#modules\n');
        assert.match(run(['--respell', '--root', dir]).out, /^respell: none$/m);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// final review C1: a ref whose spelled file exists beside the citing file or at the project root names THAT file - a
// team's own root ARCHITECTURE.md / ORIENTATION.md - so a fresh install with a captured map plans nothing for it; the
// 'Re-spell them (Recommended)' ask had offered to break those links on every update, and auto-run applied it.
test('--respell leaves a ref to a project\'s own ARCHITECTURE.md or ORIENTATION.md', () => {
    const dir = tempDir('preflight-respell-own-');
    try {
        const put = (rel: string, text: string) => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), text); };
        put('.alfred/docs/awareness/ARCHITECTURE-AWARENESS.md', '# Architecture\n\n## Modules\n<!-- id: modules -->\n');
        put('.alfred/docs/awareness/ARCHITECTURE-ORIENTATION-AWARENESS.md', '# Orientation\n\n## Start\n<!-- id: start -->\n');
        put('.alfred/docs/awareness/watch.json', '{}\n');
        put('ARCHITECTURE.md', '# Team architecture\n\n## Overview\n');
        put('ORIENTATION.md', '# Team orientation\n\n## Start\n');
        const agents = '# Agents\n\n- see ARCHITECTURE.md#overview\n- [x](ORIENTATION.md#start)\n';
        put('AGENTS.md', agents);
        assert.match(run(['--respell', '--root', dir]).out, /^respell: none$/m, 'the root files are the team\'s own');
        put('docs/notes.md', 'the map: ARCHITECTURE.md#overview\n');
        assert.match(run(['--respell', '--root', dir]).out, /^respell: none$/m, 'the project root\'s file is found from a nested citer too');
        // with no such file, the bare docs key is still the stack's old map and is planned
        fs.rmSync(path.join(dir, 'ARCHITECTURE.md'));
        put('AGENTS.md', '# Agents\n\n- read ARCHITECTURE#modules\n- [x](ORIENTATION.md#start)\n');
        const dry = run(['--respell', '--root', dir]).out;
        assert.match(dry, /^respell: AGENTS\.md:3 {2}ARCHITECTURE -> ARCHITECTURE-AWARENESS$/m, dry);
        assert.doesNotMatch(dry, /AGENTS\.md:4/, 'ORIENTATION.md still exists at the root');
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// audit 2026-10-11, session 5e550055: configure step 1's inventory, rendered from the read-back so its shape is fixed and
// the layer-table gate can prove the paste by its last line.
test('--inventory: the five rows in order with counts, plugins with their scope, and the total line last - an mcps key is no row', () => {
    const dir = tempDir('preflight-inv-');
    try {
        const file = path.join(dir, 'installed.json');
        fs.writeFileSync(file, '\uFEFF' + JSON.stringify({ skills: ['b', 'a'], agents: [], rules: ['r1'], hooks: ['h1', 'h2'], mcps: ['browser'],
            plugins: [{ name: 'claude-hud', scope: 'user' }], plugins_disabled: ['x'], left_out: ['agent y'] }));
        const lines = run(['--inventory', file]).out.trim().split('\n');
        assert.deepStrictEqual(lines, [
            '| category | count | items |', '|---|---|---|',
            '| rules | 1 | r1 |', '| agents | 0 | - |', '| skills | 2 | b, a |', '| hooks | 2 | h1, h2 |',
            '| plugins | 1 | claude-hud [user] |',
            'total: 6 installed, 1 switched off, 1 plugin(s) parked',
        ]);
        fs.writeFileSync(file, 'garbage');
        const bad = run(['--inventory', file]);
        assert.strictEqual(bad.code, 1);
        assert.match(bad.out, /^inventory: .* could not be read - re-run the step-1 read-back$/m);
        assert.strictEqual(run(['--inventory', path.join(dir, 'missing.json')]).code, 1, 'a missing file is no empty inventory');
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('--offers: the instructions line says where the instruction files are, for the place question - an account install has none', () => {
    const root = tempDir('preflight-place-');
    try
    {
        fs.mkdirSync(path.join(root, '.claude'), { recursive: true });
        const offers = () => run(['--offers', '--root', root]).out.split('\n').filter((l) => /^instructions: /.test(l));
        assert.deepStrictEqual(offers(), ['instructions: none']);
        fs.writeFileSync(path.join(root, '.claude', 'AGENTS.md'), '# x\n');
        assert.deepStrictEqual(offers(), ['instructions: claude .claude/AGENTS.md']);
        fs.writeFileSync(path.join(root, 'CLAUDE.md'), '# y\n');
        assert.deepStrictEqual(offers(), ['instructions: split CLAUDE.md .claude/AGENTS.md']);
    }
    finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('the name line: the full read and --offers both print it from the stamp\'s answer; the agents-md line is gone', () => {
    const { snap, install, fixtureFile } = scaffold({ stamp: 'sha: aaa111\nversion: 0.2.60\ninstructions-file: claude\n' });
    fs.writeFileSync(path.join(install, '.claude', 'AGENTS.md'), '# x\n');
    const full = run(['--snapshot', snap, '--root', install, '--fixture', fixtureFile]).out;
    assert.match(full, /^instructions-file: claude files=agents answer=claude local=no update=ask$/m, full);
    assert.doesNotMatch(full, /^agents-md:/m);
    const offers = run(['--offers', '--root', install]).out;
    assert.match(offers, /^instructions-file: claude files=agents answer=claude local=no update=ask$/m, offers);
    assert.doesNotMatch(offers, /^agents-md:/m);
});

test('the name line: Claude Code left out of ALFRED_CODE_AGENTS reads update=agents-only in the full read and --offers; both agents keep the ask', () => {
    const { snap, install, fixtureFile } = scaffold({ stamp: 'sha: aaa111\nversion: 0.2.60\n' });
    fs.writeFileSync(path.join(install, 'CLAUDE.md'), '# team\n');
    const lines = () => [run(['--snapshot', snap, '--root', install, '--fixture', fixtureFile]).out, run(['--offers', '--root', install]).out];
    for (const out of lines()) assert.match(out, /^instructions-file: agents files=claude answer=none local=no update=ask$/m, out);
    fs.mkdirSync(path.join(install, '.alfred'), { recursive: true });
    fs.writeFileSync(path.join(install, '.alfred', '.variables'), 'ALFRED_CODE_AGENTS=cursor\n');
    for (const out of lines()) assert.match(out, /^instructions-file: agents files=claude answer=none local=no update=agents-only$/m, out);
    fs.writeFileSync(path.join(install, '.alfred', '.variables'), 'ALFRED_CODE_AGENTS=claude,cursor\n');
    for (const out of lines()) assert.match(out, /update=ask$/m, out);
});

// D5 (workspace layering): an update in a joined child with a CLAUDE.md above it asks the account question.
test('update-preflight prints instructions-both: ask in a child', () =>
{
    const { snap, install, fixtureFile } = scaffold();
    const parent = path.dirname(install);
    fs.mkdirSync(path.join(parent, '.claude'), { recursive: true });
    fs.writeFileSync(path.join(parent, '.claude', 'alfred-code.stamp'), 'sha: aaa111\nversion: 0.2.60\n');
    for (const [dir, record] of [[parent, { children: ['project'] }], [install, { parent: '..' }]] satisfies [string, WorkspaceInput][]) putWorkspace(dir, record);
    fs.writeFileSync(path.join(parent, 'CLAUDE.md'), '# team\n');
    const env: NodeJS.ProcessEnv = { ...process.env, CLAUDE_CONFIG_DIR: path.join(parent, 'acct'), ALFRED_CODE_WORKSPACE: '1' };   // on by default since 3.0.0; pinned so a launch 0 in the caller's env cannot freeze it
    delete env.ALFRED_CODE_UNATTENDED;
    const { out } = run(['--snapshot', snap, '--root', install, '--fixture', fixtureFile], env);
    assert.match(out, /^instructions-both: ask$/m, out);
    fs.rmSync(path.join(parent, '.alfred'), { recursive: true });
    assert.doesNotMatch(run(['--snapshot', snap, '--root', install, '--fixture', fixtureFile], env).out, /instructions-both/, 'a standalone project is never asked');
});
