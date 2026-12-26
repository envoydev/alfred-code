// ONE rule, THREE homes (Phase 7b, R33, dropped the two frozen shell twin homes, which are
// deleted). When ALFRED_CODE_DOCS_VERSIONING is absent, the docs are versioned 'local' only when they are kept OUT
// of git - no domain is tracked AND either (a) a domain exists or (b) git ignores the docs root - and 'git'
// otherwise, a fresh project whose docs root is not ignored included. The rule is written in three languages: the
// engine's fallback (stack/hooks/docs-versioning.mts keptOutOfGit), the re-probe (scripts/stamp-docs-root.js), and the Node
// seed's own (scripts/install/docs.mts, composed with the settings writer that stores it). Nothing but this table
// makes them one rule: every scenario is built from scratch for every home, run through it end to end, and the value
// each home lands on is READ back - from the engine's own resolver, and from settings.json for the other two.
import test from 'node:test';
import assert from 'node:assert';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { isolateHookSuite } from '../scripts/hook-test-env.mts';
import * as installDocs from '../scripts/install/docs.mts';
import ENV_CATALOG from '../meta/environment.json' with { type: 'json' };
import MIGRATIONS from '../meta/migrations.json' with { type: 'json' };
// 2.1.5 M5: no inherited stack env, entrypoint or project dir, and the suite fails on a write under os.tmpdir()'s docs root.
isolateHookSuite();
const require = createRequire(import.meta.url);
// settings.mts loads the hook modules, whose prelude applies the stack's variables to process.env at load: it stays a call after isolateHookSuite().
const { applyEnv } = require('../scripts/install/settings.mts') as typeof import('../scripts/install/settings.mts');

const ROOT = path.join(import.meta.dirname, '..');
const DOCS_JS = path.join(ROOT, 'stack', 'hooks', 'docs.js');
const STAMP = path.join(ROOT, 'scripts', 'stamp-docs-root.js');

interface Scenario
{
    name: string;
    want: string;
    ignore?: string;
    docsPath?: string;
    committed?: Record<string, string>;
    untracked?: Record<string, string>;
    declared?: string;
}
type Home = 'engine' | 'stamp' | 'seed';
type SetOptions = Parameters<typeof import('../scripts/install/variables.mts').set>[2];
interface Held { value: string | undefined; rows: Record<string, string> | null }

const ARCH = { 'architecture/ARCHITECTURE.md': '# Map\n' };
const STYLE = { 'code-style/CODE-STYLE.md': '# Style\n', 'code-style/watch.json': '{}\n' };
const QUALITY = { 'quality/ARCHITECTURE-ASSESSMENT.md': '# Findings\n' };   // no watch.json: no domain, no vote
// A RECOMPUTED domain (the docs-watch-every-domain spec, AC13): a domain, watched, yet no vote either way.
const RQUALITY = { 'quality/ARCHITECTURE-ASSESSMENT.md': '# Findings\n', 'quality/watch.json': '{ "recomputed": true, "watch": [] }\n' };

// committed / untracked are paths UNDER the docs root. `declared` is a value already in settings.json.
const SCENARIOS: Scenario[] = [
    { name: 'fresh project, docs root not ignored', want: 'git' },
    { name: 'fresh project, docs root ignored by its parent (.claude/)', ignore: '.claude/\n', want: 'local' },
    { name: 'fresh project, docs root ignored by a directory-only pattern', ignore: '.claude/docs/\n', want: 'local' },
    { name: 'fresh project, contents ignored (.claude/docs/*)', ignore: '.claude/docs/*\n', want: 'local' },
    { name: 'fresh project, only a subfolder ignored', ignore: '.claude/docs/.branches/\n', want: 'git' },
    { name: 'fresh project, a committed custom root', docsPath: 'docs/generated', want: 'git' },
    { name: 'fresh project, an ignored custom root', docsPath: 'docs/generated', ignore: 'docs/\n', want: 'local' },
    // the folder-only pattern naming the root ITSELF, before the root exists: git cannot tell a missing path is a folder,
    // so only the trailing-slash probe matches it - without it this row reads 'git', the silent switch the rule forbids
    { name: 'fresh project, a folder-only pattern on the root itself, root not created', docsPath: 'docs', ignore: 'docs/\n', want: 'local' },
    { name: 'committed docs in architecture/', committed: ARCH, want: 'git' },
    { name: 'committed docs in code-style/ alone', committed: STYLE, want: 'git' },
    { name: 'a domain exists, none tracked, root not ignored', untracked: ARCH, want: 'local' },
    { name: 'a domain exists, none tracked, root ignored', ignore: '.claude/\n', untracked: STYLE, want: 'local' },
    { name: 'one tracked domain beside an untracked one', committed: ARCH, untracked: STYLE, want: 'git' },
    { name: 'a committed watch-less folder only (quality/)', committed: QUALITY, want: 'git' },
    { name: 'a committed watch-less folder beside an untracked domain', committed: QUALITY, untracked: ARCH, want: 'local' },
    { name: 'a committed recomputed domain beside an untracked domain', committed: RQUALITY, untracked: ARCH, want: 'local' },
    { name: 'the same with a byte order mark in its watch.json', committed: { ...RQUALITY, 'quality/watch.json': `\ufeff${RQUALITY['quality/watch.json']}` }, untracked: ARCH, want: 'local' },
    { name: 'a memory/ folder holding a watch.json is no domain', untracked: { 'memory/MEMORY.md': '# Memory\n', 'memory/watch.json': '{}\n' }, want: 'git' },
    { name: 'an untracked recomputed domain alone, root ignored', ignore: '.claude/\n', untracked: RQUALITY, want: 'local' },
    // git answers check-ignore 'not ignored' for a folder holding a tracked file, so a force-added recomputed doc reads as
    // a root the project commits - the same answer in every home, the ignore state as git reports it
    { name: 'a force-added recomputed domain alone under an ignored root', ignore: '.claude/\n', committed: RQUALITY, want: 'git' },
    { name: 'a committed recomputed domain alone, root not ignored', committed: RQUALITY, want: 'git' },
    { name: 'an untracked recomputed domain alone, root not ignored', untracked: RQUALITY, want: 'git' },
    { name: 'a tracked domain force-added under an ignored root', ignore: '.claude/\n', committed: ARCH, want: 'git' },
    { name: 'declared local over committed docs', committed: ARCH, declared: 'local', want: 'local' },
    { name: 'declared git over an ignored root', ignore: '.claude/\n', untracked: ARCH, declared: 'git', want: 'git' },
];

const WORK = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'versioning-rule-')));
test.after(() => fs.rmSync(WORK, { recursive: true, force: true }));

const git = (repo: string, ...args: string[]): string => execFileSync('git', ['-c', 'user.email=t@e.com', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', ...args], { cwd: repo, encoding: 'utf8' });

// A fresh repo per (scenario, home): every home writes, so no two may share one.
function build(sc: Scenario, home: string): { repo: string; docsPath: string }
{
    const repo = path.join(WORK, `${SCENARIOS.indexOf(sc)}-${home}`);
    const docsPath = sc.docsPath || '.claude/docs';
    fs.mkdirSync(repo, { recursive: true });
    git(repo, 'init', '-q', '-b', 'develop', '.');
    fs.writeFileSync(path.join(repo, 'README.md'), '# repo\n');
    if (sc.ignore) fs.writeFileSync(path.join(repo, '.gitignore'), sc.ignore);
    git(repo, 'add', '-A');
    git(repo, 'commit', '-qm', 'seed');
    const put = (files?: Record<string, string>): void => Object.entries(files || {}).forEach(([rel, text]) => {
        const p = path.join(repo, docsPath, rel);
        fs.mkdirSync(path.dirname(p), { recursive: true });
        fs.writeFileSync(p, text);
    });
    put(sc.committed);
    if (sc.committed) { git(repo, 'add', '-f', '--', docsPath); git(repo, 'commit', '-qm', 'docs'); }
    put(sc.untracked);
    return { repo, docsPath };
}
const settingsFile = (repo: string): string => path.join(repo, '.claude', 'settings.json');
const writeEnv = (repo: string, env: Record<string, string>): void => { fs.mkdirSync(path.join(repo, '.claude'), { recursive: true }); fs.writeFileSync(settingsFile(repo), `${JSON.stringify({ env }, null, 2)}\n`); };
// Since 3.0.0 the decision lives in the data root's .variables (the variables writer picks the file); the stamp reads it
// through the team layers, so the test writes and reads it the same way.
const writeHeld = (repo: string, value: string) => (require('../scripts/install/variables.mts') as typeof import('../scripts/install/variables.mts')).set(repo, [`ALFRED_CODE_DOCS_VERSIONING=${value}`], { scope: 'project', team: true, log: () => {} } as SetOptions);
const readValue = (repo: string) => ((require('../stack/hooks/layout.mts') as typeof import('../stack/hooks/layout.mts')).variablesOf(repo, { env: {}, layers: 'team' }).values as Record<string, string | undefined>).ALFRED_CODE_DOCS_VERSIONING;

// The engine: its own resolver, the declared value (if any) handed in the environment exactly as the hook gets it.
function viaEngine(sc: Scenario): string
{
    const { repo, docsPath } = build(sc, 'engine');
    const env = { ...process.env, CLAUDE_PROJECT_DIR: repo, ALFRED_CODE_DOCS_PATH: docsPath, ALFRED_CODE_DOCS_VERSIONING: sc.declared || '' };
    const r = spawnSync(process.execPath, ['-e', `process.stdout.write(require(${JSON.stringify(DOCS_JS)}).docsMode())`], { cwd: repo, env, encoding: 'utf8' });
    return r.status === 0 ? r.stdout : `error: ${r.stderr}`;
}

// The re-probe: it only ever re-reads a value its own run SEEDED. Undeclared, the file holds that seed ('git' here,
// either answer would do) and the re-probe replaces it with the rule's answer; declared, the file holds the decision and
// the run claims to have seeded the other value - which the script must refuse, leaving the decision in place.
function viaStamp(sc: Scenario): string | undefined
{
    const { repo, docsPath } = build(sc, 'stamp');
    const held = sc.declared || 'git';
    writeEnv(repo, { ALFRED_CODE_DOCS_PATH: docsPath });
    writeHeld(repo, held);
    const seeded = sc.declared ? (sc.declared === 'git' ? 'local' : 'git') : held;
    execFileSync(process.execPath, [STAMP, repo, '--reprobe-versioning', seeded], { encoding: 'utf8' });
    return readValue(repo);
}

// The NODE SEED: its own probe, composed with the settings writer that stores the answer - which is
// the only way the seed value ever reaches a project, and the place a declared value wins over it.
function viaSeed(sc: Scenario): string | undefined
{
    const { repo, docsPath } = build(sc, 'seed');
    const env = { ALFRED_CODE_DOCS_PATH: docsPath, ...(sc.declared ? { ALFRED_CODE_DOCS_VERSIONING: sc.declared } : {}) };
    applyEnv(env, {
        catalog: ENV_CATALOG.env, migrations: (MIGRATIONS as { env?: Record<string, unknown> }).env || {},
        docsVersioning: { value: '', seed: installDocs.docsVersioningSeed({ projectRoot: repo, docsPath }) },
        hooksOff: [], hooksAnswered: false, log: () => {},
    } as Parameters<typeof applyEnv>[1]);
    return env.ALFRED_CODE_DOCS_VERSIONING;
}

test('the docs-versioning rule: one table, three homes, one answer', async (t) => {
    const homes: Record<Home, (string | undefined)[]> = { engine: SCENARIOS.map(viaEngine), stamp: SCENARIOS.map(viaStamp), seed: SCENARIOS.map(viaSeed) };
    const table = SCENARIOS.map((sc, i) => `${sc.want.padEnd(6)} | ${(Object.keys(homes) as Home[]).map((h) => `${h}=${homes[h][i]}`).join(' ')} | ${sc.name}`).join('\n');
    for (const home of ['engine', 'stamp', 'seed'] as const)
    {
        await t.test(home, () => {
            SCENARIOS.forEach((sc, i) => assert.strictEqual(homes[home][i], sc.want, `${home}: ${sc.name}\n${table}`));
        });
    }
});

// Stage 1 I2 (3.12): the move off local scope reads the stack's own `local` seed past the data root's local-scope ignore.
test('docsVersioningOnLeavingLocal: the stack\'s local seed takes git past the stack\'s own ignore; a typed value, no repository or a project rule keep it', () =>
{
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'docs-leave-'));
    try
    {
        execFileSync('git', ['init', '-q'], { cwd: root });
        fs.mkdirSync(path.join(root, '.alfred'), { recursive: true });
        const { DATA_IGNORE_HEAD } = require('../stack/mcp/data-root.mts') as typeof import('../stack/mcp/data-root.mts');
        fs.writeFileSync(path.join(root, '.alfred', '.gitignore'), `${DATA_IGNORE_HEAD}; the docs under it are too (ALFRED_CODE_DOCS_VERSIONING=local)\n/*\n`);
        const seedRow = (require('../scripts/install/stamp-command.mts') as typeof import('../scripts/install/stamp-command.mts')).valueHash('local');
        const ask = (held: Held[], more: { git?: { inRepo: () => boolean } } = {}) => installDocs.docsVersioningOnLeavingLocal({ projectRoot: root, dataRoot: '.alfred', docsPath: '.alfred/docs', held, ...more } as Parameters<typeof installDocs.docsVersioningOnLeavingLocal>[0]);
        const rows = { ALFRED_CODE_DOCS_VERSIONING: seedRow };
        assert.strictEqual(ask([{ value: 'local', rows }, { value: undefined, rows: {} }]), 'git');
        assert.strictEqual(ask([{ value: 'local', rows: null }]), 'git', 'no ledger: an install from before it, read as the seed');
        assert.strictEqual(ask([{ value: 'local', rows: {} }]), null, 'no row for it: the user typed it');
        assert.strictEqual(ask([{ value: 'local', rows }, { value: 'local', rows: {} }]), null, 'a typed copy in settings.local.json');
        assert.strictEqual(ask([{ value: 'git', rows }]), null);
        assert.strictEqual(ask([]), null, 'nothing held: the seed rule answers as before');
        assert.strictEqual(ask([{ value: 'local', rows }], { git: { inRepo: () => false } }), null, 'no repository keeps local');
        fs.writeFileSync(path.join(root, '.gitignore'), '.alfred/\n');
        assert.strictEqual(ask([{ value: 'local', rows }]), null, 'the project\'s own rule keeps the docs out');
    }
    finally { fs.rmSync(root, { recursive: true, force: true }); }
});
