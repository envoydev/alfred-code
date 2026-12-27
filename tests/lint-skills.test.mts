import assert from 'node:assert';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { QUALITY_TOPICS } from '../stack/hooks/hook-prelude.mts';
import * as build from '../scripts/build-marketplace.mts';
import { readClaudeDocs } from '../scripts/claude-docs.mts';
import { lintConformance, loadClaims } from '../scripts/conformance.mts';
import { loadManifest } from '../scripts/install/manifest.mts';
import * as lint from '../scripts/lint-skills.mts';
import {
    absentAgentsFor,
    absentSkillsFor,
    availabilityCoverage,
    checkSkillScriptMarkers,
    commandFiles,
    hiddenChars,
    hostStacks,
    lintAgentDescription,
    lintAgentServerFree,
    lintSeatRowsServerFree,
    lintAgentShape,
    lintAgentTools,
    lintAgentTurnCap,
    lintCoreDependencies,
    lintEnvironmentCatalog,
    lintEvidenceCatalog,
    lintHooksEntry,
    lintHtmlSeatPins,
    lintInvocationFlags,
    lintJudgmentCatalog,
    lintLegacyNames,
    lintMarketplaceEntries,
    lintMcpToolNames,
    lintNoPluginBin,
    lintOldLocations,
    lintOldVariablesName,
    lintOldVariablesDocs,
    lintOptionalCites,
    lintPageScripts,
    lintPluginCites,
    lintPluginComponents,
    lintPluginPlacement,
    lintPluginSettings,
    lintPreloadClaims,
    lintRealpathPins,
    lintReferenceContents,
    lintReferencePointers,
    lintRepoRootReserved,
    lintRetiredNames,
    lintRetiredQuality,
    lintServerFreeBodies,
    lintSetupAskPresence,
    lintSkillDescription,
    lintStaleMcpToolNames,
    lintSuggestionEdges,
    lintSuperpowersCites,
    lintUmbrellaTopics,
    lintWorkflows,
    nonNativeRealpathCalls,
    optionalAgents,
    optionalSkills,
    paths,
    REALPATH_PINS,
    realpathPinsFor,
    repoTextFiles,
    RESERVED_ROOT_NAMES,
    seedClosures,
    SETUP_ASK_TEMPLATES,
    setupAskFiles,
    SKILL_DESC_LIMIT,
    stackTextFiles,
    TOOL_NAMES,
    validateFindings,
} from '../scripts/lint-skills.mts';
import * as yaml from 'js-yaml';
import { placement } from '../scripts/plugin-placement.mts';
import { SIGNAL_KINDS } from '../scripts/scan-evidence-command.mts';
import { navigationGrants, navigationTools, REGISTERED_SERVER } from '../scripts/seat-tools.mts';

const require = createRequire(import.meta.url);
// The registered-name spelling, built from the adapter row's name so the sweep (checks 54, 67) stays strict on scripts/.
const SERENA = ['mcp', REGISTERED_SERVER, ''].join('__');

// F4 item 4: two UNRELATED checks each carried a '// 27.' header - the real check 27 (the removed
// `suggests:` edge, its rationale and its call site 'No install edge from a name...') and the
// environment-catalog check (meta/environment.json vs the Node seed), which is its own check and must
// carry its own number. This pins both: check 27 stays the suggests-edge check, and the
// environment-catalog check keeps 58, the id it took when the two were split.
test('lint-skills.mts: the environment-catalog check and the suggests-edge check no longer share the id 27', () => {
    const src = fs.readFileSync(path.join(import.meta.dirname, '..', 'scripts', 'lint-skills.mts'), 'utf8');
    const envCatalogHeader = /\/\/ (\d+)\. The environment catalog \(meta\/environment\.json\) against what the Node seed actually/.exec(src);
    assert.ok(envCatalogHeader, 'the environment-catalog check header must still be findable by its own text');
    assert.strictEqual(envCatalogHeader[1], '58', 'the environment-catalog check must keep its own id, 58, not 27');

    const sweep = (file: string): string => fs.readFileSync(path.join(import.meta.dirname, '..', 'scripts', 'lint-cite-sweep', file), 'utf8');
    const suggestsRationale = /\/\/ (\d+)\. No artifact may put a skill into a project's install by NAMING it\./.exec(sweep('suggestion-edges.mts'));
    const suggestsCallSite = /\/\/ (\d+)\. No install edge from a name: the removed `suggests:` frontmatter must not return\./.exec(sweep('effects.mts'));
    assert.ok(suggestsRationale && suggestsCallSite, 'the suggests-edge check must keep both its rationale and call-site headers');
    assert.strictEqual(suggestsRationale[1], '27');
    assert.strictEqual(suggestsCallSite[1], '27');
});

// F4 re-review N8: docs/install-footprint.md's 'In your account' section must name the account writes every
// `claude plugin install` makes (the plugin cache and installed_plugins.json under the plugins root -
// code.claude.com/docs/en/plugins/loading, 'Find plugins on disk') and ~/.claude.json, which the stack never writes
// and an update clears of an earlier release's registrations, or the 'nothing else is written' sentence lies.
test('N8: the install footprint names installed_plugins.json/the plugin cache and .claude.json among the account-dir writes', () => {
    const readme = fs.readFileSync(path.join(import.meta.dirname, '..', 'docs', 'install-footprint.md'), 'utf8');
    const acctRow = /## In your account\n[^]*?\n## /.exec(readme);
    assert.ok(acctRow, 'the account-dir writes section must still exist');
    assert.match(acctRow[0], /installed_plugins\.json/, 'the plugin-install bookkeeping file must be named');
    assert.match(acctRow[0], /plugins\/cache/, 'the plugin cache directory must be named');
    assert.match(acctRow[0], /~\/\.claude\.json/, '~/.claude.json, the account file an update clears of an earlier release\'s registrations, must be named');
    assert.match(acctRow[0], /Nothing is written outside the project and the account-dir writes named above/, 'the closing claim must still close this section');
    assert.match(fs.readFileSync(path.join(import.meta.dirname, '..', 'README.md'), 'utf8'), /\(docs\/install-footprint\.md\)/, 'the README links the footprint');
});

// F4 re-review M-F4-1: the instrument hook is a plain node launch that exits at its switch check (its
// own header, instrument-tool-usage.js), yet the catalog row the walks print to the user still said a
// shell test - the claim item 5 removed everywhere else.
test('M-F4-1: meta/environment.json describes ALFRED_CODE_INSTRUMENT=0 as a node start, never a shell test', () => {
    const rows: { key: string; what: string }[] = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', 'meta', 'environment.json'), 'utf8')).env;
    const row = rows.find((r) => r.key === 'ALFRED_CODE_INSTRUMENT');
    assert.ok(row, 'the instrument row must still exist');
    assert.doesNotMatch(row.what, /shell/, row.what);
    assert.match(row.what, /node start per call/, row.what);
});

// F4 re-review M-F4-3: the preload clause is its own sentence, never folded into the MCP-route one. The MCP copy route
// left with the servers in 2.10.1, so the docs no longer describe it, and the preload spelling keeps its own sentence
// in the catalog rule: a seat's preloads are bare in the source since 2.1.0.
test('M-F4-3: the docs describe no MCP copy route, and the preload spelling keeps its own sentence', () => {
    const claudeMd = readClaudeDocs();
    assert.doesNotMatch(claudeMd, /`ALFRED_CODE_MCPS_VIA_PLUGIN=false` restores/, 'the MCP copy-route sentence came back');
    assert.match(claudeMd, /`skills:` preloads are BARE - the project copy/, 'the preload spelling names its own rule');
});

test('requiring lint-skills does not run the linter and exposes parsers', () => {
    assert.strictEqual(typeof lint.manifestFlatSet, 'function');
    assert.strictEqual(typeof lint.manifestSkillMap, 'function');
    assert.strictEqual(typeof lint.manifestFileList, 'function');
    assert.strictEqual(typeof lint.readStackManifest, 'function');
    assert.strictEqual(typeof lint.localSkillDirs, 'function');
    assert.strictEqual(typeof lint.lintEvidenceCatalog, 'function');
    assert.ok(lint.NON_SKILL_TOKENS instanceof Set);
    assert.ok(lint.paths && typeof lint.paths.SKILLS_DIR === 'string');
    // localSkillDirs reads the real skills/ dir - proves the paths resolve.
    assert.ok(lint.localSkillDirs().length > 0);
});

test('lintEvidenceCatalog passes a clean catalog and flags unknown names, unlabeled regex signals, and unknown layers', () => {
    const rosters = {
        skills: new Set(['dotnet-performance']),
        mcps: new Set(['playwright']),
        plugins: new Set<string>(),
    };

    const clean = {
        _comment: 'x',
        skills: { 'dotnet-performance': { packages: ['BenchmarkDotNet'], content: [{ glob: 'Program.cs', regex: 'x', label: 'x wiring' }] } },
        mcps: { playwright: { packages: ['@playwright/'] } },
        plugins: {},
    };
    assert.deepStrictEqual(lintEvidenceCatalog(clean, rosters), []);

    const bad = {
        rules: { 'alfred-git': {} },   // the scan reads only skills/mcps/plugins
        skills: {
            'dotnet-perf': { packages: ['BenchmarkDotNet'] },   // typo'd name - would silently never match
            'dotnet-performance': { csprojContent: [{ regex: '<X>' }], content: [{ glob: 'a', regex: 'b', label: '  ' }] },
        },
    };
    const findings = lintEvidenceCatalog(bad, rosters);
    assert.strictEqual(findings.length, 4);
    assert.ok(findings.some(f => f.includes("unknown layer 'rules'")));
    assert.ok(findings.some(f => f.includes("skill 'dotnet-perf'")));
    assert.ok(findings.some(f => f.includes('csprojContent signal without a label')));
    assert.ok(findings.some(f => f.includes('content signal without a label')));
});

test('lintEvidenceCatalog flags a signal kind the scanner does not read - a typo never matches', () => {
    // `tracked` left with its one row (claude-md-management, retired in 2.0.0): a kind no row reads is dead code.
    assert.deepStrictEqual([...SIGNAL_KINDS].sort(), ['content', 'csprojContent', 'files', 'packages']);
    const rosters = { skills: new Set<string>(), mcps: new Set<string>(), plugins: new Set(['typescript-lsp', 'csharp-lsp']) };
    const every = { plugins: { 'csharp-lsp': Object.fromEntries(SIGNAL_KINDS.map((k) => [k, /content/i.test(k) ? [{ glob: 'a', regex: 'b', label: 'c' }] : ['x']])) } };
    assert.deepStrictEqual(lintEvidenceCatalog(every, rosters), [], 'every kind the scanner reads passes');
    const typo = { plugins: { 'typescript-lsp': { tracked: ['tsconfig.json'] }, 'csharp-lsp': { file: ['*.csproj'], _note: 'x' } } };
    const findings = lintEvidenceCatalog(typo, rosters);
    assert.strictEqual(findings.length, 2, findings.join('\n'));
    assert.ok(findings.some(f => f.includes("plugin 'typescript-lsp' has unknown signal kind 'tracked'")), findings.join('\n'));
    assert.ok(findings.some(f => f.includes("plugin 'csharp-lsp' has unknown signal kind 'file'")), findings.join('\n'));
});

test('lintPreloadClaims flags body-claimed preloads missing from frontmatter skills:', () => {
    const skillDirs = new Set(['typescript', 'angular-conventions', 'ionic', 'angular-styling']);

    // the measured regression shape: body claims four, frontmatter carries one
    const lying = '---\nname: x\nskills:\n  - ionic\n---\n\n- `typescript`, `angular-conventions`, `ionic`, and `angular-styling` are preloaded in frontmatter - the source of truth, not recall.\n';
    const findings = lintPreloadClaims('x.md', lying, skillDirs);
    assert.strictEqual(findings.length, 3);
    assert.ok(findings.every(f => f.includes('is preloaded but the frontmatter')));
    assert.ok(findings.some(f => f.includes('`typescript`')));
    assert.ok(!findings.some(f => f.includes('`ionic`')), 'the declared skill is not flagged');

    // honest file: all named skills declared -> clean
    const honest = lying.replace('skills:\n  - ionic', 'skills:\n  - typescript\n  - angular-conventions\n  - ionic\n  - angular-styling');
    assert.deepStrictEqual(lintPreloadClaims('x.md', honest, skillDirs), []);

    // a non-skill backticked token on the claim line is ignored; no claim line -> clean
    const noClaim = '---\nname: x\nskills:\n  - ionic\n---\n\n- Load `typescript` before the first edit.\n';
    assert.deepStrictEqual(lintPreloadClaims('x.md', noClaim, skillDirs), []);

    // shape A without 'in frontmatter' is still a claim; on-demand loads AFTER the keyword are not
    const bare = '---\nname: x\nskills:\n  - ionic\n---\n\n- `typescript` and `ionic` are preloaded - judge against them directly. Load `angular-styling` on demand.\n';
    const bareFindings = lintPreloadClaims('x.md', bare, skillDirs);
    assert.strictEqual(bareFindings.length, 1);
    assert.ok((bareFindings[0] ?? '').includes('`typescript`'));

    // shape B ('the preloaded `x` skill') is a claim; namespaced frontmatter entries count as declared
    const shapeB = '---\nname: x\nskills:\n  - superpowers:ionic\n---\n\n- The method is the preloaded `ionic` skill. Also per the preloaded `typescript` hub.\n';
    const bFindings = lintPreloadClaims('x.md', shapeB, skillDirs);
    assert.strictEqual(bFindings.length, 1);
    assert.ok((bFindings[0] ?? '').includes('`typescript`'));
});

test('lintJudgmentCatalog passes a clean catalog and flags bad refs, missing gaps, bad thresholds', () => {
    const rosters = {
        skills: new Set(['capacitor-release']),
        agents: new Set(['security-auditor']),
        mcps: new Set(['playwright', 'serena']),
        plugins: new Set<string>(),
    };
    const clean = {
        _comment: 'x',
        overlaps: [{ items: ['mcp:playwright', 'mcp:serena'], shared: 'read the page structure', gaps: { 'mcp:playwright': 'a', 'mcp:serena': 'b' } }],
        versionConflicts: [{ item: 'mcp:serena', package: '@angular/core', below: '17', conflict: 'newer-major guidance', survives: 'docs lookups' }],
        occasionBound: { 'skill:capacitor-release': 'release-time', 'agent:security-auditor': 'audit-time' },
    };
    assert.deepStrictEqual(lintJudgmentCatalog(clean, rosters), []);

    const bad = {
        overlaps: [{ items: ['mcp:playwright', 'mcp:serenaa'], shared: '', gaps: { 'mcp:playwright': 'a' } }],
        versionConflicts: [{ item: 'skill:nope', package: '@angular/core', below: 'seventeen', conflict: 'x', survives: 'y' }],
        occasionBound: { 'skill:capacitor-release': '  ' },
    };
    const findings = lintJudgmentCatalog(bad, rosters);
    assert.ok(findings.some(f => f.includes("'mcp:serenaa'")), 'unknown ref flagged');
    assert.ok(findings.some(f => f.includes('no gap')), 'overlap item without its gap flagged');
    assert.ok(findings.some(f => f.includes('shared')), 'empty shared flagged');
    assert.ok(findings.some(f => f.includes("'skill:nope'")), 'unknown versionConflicts item flagged');
    assert.ok(findings.some(f => f.includes("below 'seventeen'")), 'non-integer threshold flagged');
    assert.ok(findings.some(f => f.includes('empty cadence')), 'blank occasionBound cadence flagged');
});

test('optionalSkills is every skill no seed closure reaches', () => {
    const recs = {
        always: { skills: ['task-solve'], agents: ['security-auditor'] },
        stacks: {
            aspnet: { skills: ['dotnet-architecture'], agents: ['aspnet-implementer'] },
        },
    };
    const graph = {
        agents: {
            'aspnet-implementer': { skills: ['csharp', 'dotnet-testing'] },
            'security-auditor': { skills: [] },
        },
        rules: {},
    };
    const dirs = new Set(['task-solve', 'dotnet-architecture', 'csharp', 'dotnet-testing', 'dotnet-architecture-tests', 'postgres']);
    const optional = optionalSkills(recs, graph, dirs);

    // seeded directly, or pulled through a seeded agent -> always installed
    for (const reached of ['task-solve', 'dotnet-architecture', 'csharp', 'dotnet-testing'])
    {
        assert.ok(!optional.has(reached), `${reached} is reachable from a seed`);
    }

    // evidence-gated / opt-in only -> an install can lack them
    assert.deepStrictEqual([...optional].sort(), ['dotnet-architecture-tests', 'postgres']);
});

test('absentSkillsFor is the cross-stack case: a skill missing where the citing artifact still ships', () => {
    const recs = {
        always: { agents: ['security-auditor'], skills: ['docs-as-code'] },
        general: { skills: ['frontend'] },
        stacks: {
            aspnet: { agents: ['aspnet-implementer'] },
            'web-angular': { skills: ['angular-security'], agents: [] },
        },
    };
    const graph = { agents: { 'aspnet-implementer': { skills: ['csharp'] } }, rules: {} };
    const closures = seedClosures(recs, graph);
    const skills = new Set(['csharp', 'angular-security', 'docs-as-code', 'frontend']);

    // an ALWAYS agent ships into every stack, so anything stack-scoped is absent somewhere
    assert.deepStrictEqual([...hostStacks(closures, 'agents', 'security-auditor')].sort(), ['aspnet', 'web-angular']);
    const absent = absentSkillsFor(closures, 'agents', 'security-auditor', skills);
    assert.ok(absent.has('angular-security'), 'the measured shape: a cross-cutting seat naming an Angular skill');
    assert.ok(absent.has('csharp'), 'and the mirror case in the other direction');
    assert.ok(!absent.has('docs-as-code'), 'an always-on skill is present in every stack closure');
    assert.ok(absent.has('frontend'), "the opt-in `general` list seeds no stack, so it is never guaranteed");

    // a stack-scoped seat may name its own stack's skills freely
    const own = absentSkillsFor(closures, 'agents', 'aspnet-implementer', skills);
    assert.ok(!own.has('csharp'), 'its own stack ships csharp');
    assert.ok(own.has('angular-security'), 'but not another stack\'s');

    // 39. An artifact NO seed installs is checked like every other citer, not exempted. It used to
    // return an empty set, which made a citer with no closure the one shape that could name
    // anything; such an artifact can land in ANY project, so only what ships everywhere is
    // guaranteed beside it.
    const optIn = absentSkillsFor(closures, 'agents', 'not-seeded-anywhere', skills);
    assert.ok(optIn.has('csharp') && optIn.has('angular-security') && optIn.has('frontend'),
        'an opt-in citer may not name a stack skill either');
    assert.ok(!optIn.has('docs-as-code'), 'an always-on skill is still guaranteed beside it');
});

test('lintSuggestionEdges blocks the removed `suggests:` frontmatter from coming back', () => {
    // the measured shapes: dotnet-aspire offered to a project with no Aspire, angular-security
    // to a WinForms one - an artifact naming a skill must never reach an install decision
    const withEdge = '---\nname: devops-implementer\nmodel: sonnet\nsuggests:\n  - dotnet-aspire\n---\n\nbody';
    const found = lintSuggestionEdges('agents/devops-implementer.md', withEdge);
    assert.strictEqual(found.length, 1);
    assert.match((found[0] ?? ''), /agents\/devops-implementer\.md declares `suggests:`/);
    assert.match((found[0] ?? ''), /meta\/evidence\.json/, 'the message names the mechanism that replaces it');

    // a clean agent, and the word in prose or in a body line, are not findings
    assert.deepStrictEqual(lintSuggestionEdges('agents/x.md', '---\nname: x\n---\n\nthe log suggests: a stale base'), []);
    assert.deepStrictEqual(lintSuggestionEdges('skills/y/SKILL.md', 'no frontmatter here'), []);
});

test('lintOptionalCites flags a NAMED load of a skill that can be absent; a description passes', () => {
    const optional = new Set(['dotnet-architecture-tests', 'angular-material']);

    // the measured regression: an unconditional 'add `x`' in a second sentence
    const bare = 'Load the router first. In .NET, add `dotnet-architecture-tests` when judging a boundary.\n';
    const flagged = lintOptionalCites('skills/x/SKILL.md', bare, optional);
    assert.strictEqual(flagged.length, 1);
    assert.match((flagged[0] ?? ''), /skills\/x\/SKILL\.md:1/);
    assert.match((flagged[0] ?? ''), /BY NAME/);

    // A GUARD PHRASE next to the name is no longer the remedy. It made the cite safe to skip,
    // but a project without that skill still learned nothing about what to do instead - and the
    // name is what invites the Skill call in the first place.
    assert.strictEqual(
        lintOptionalCites('f.md', 'Load `dotnet-architecture-tests` only when it is in your skill list.\n', optional).length, 1,
        'naming it and guarding it is still naming it');

    // The remedy: describe what the skill covers, so it is matched from the installed inventory
    // and a seat without it reads what to do anyway.
    assert.deepStrictEqual(
        lintOptionalCites('f.md', 'Load the skill covering architecture fitness tests, if your skill list has one.\n', optional), []);

    // a router-table row under a 'Load' column is a directive too
    const table = '| You are about to... | Load |\n|---|---|\n| build Material UI | `angular-material` |\n';
    assert.strictEqual(lintOptionalCites('f.md', table, optional).length, 1);

    // the header cell only has to END in the word 'load' ('Also load' measured unflagged in 11 rows);
    // 'Payload' is a different word and not a routing column
    const alsoLoad = '| Situation | Also load |\n|---|---|\n| Material UI | `angular-material` |\n';
    assert.strictEqual(lintOptionalCites('f.md', alsoLoad, optional).length, 1, 'an Also-load column is a Load column');
    const payload = '| Field | Payload |\n|---|---|\n| material | `angular-material` |\n';
    assert.deepStrictEqual(lintOptionalCites('f.md', payload, optional), [], 'Payload is not a load column');

    // the flow twins' spelling is a directive; a pointer ('see `x`') and domain prose ('Run migrations') are not
    assert.strictEqual(lintOptionalCites('f.md', 'Re-enter `dotnet-architecture-tests` after the plan changes.\n', optional).length, 1);
    assert.deepStrictEqual(lintOptionalCites('f.md', 'Never bake secrets into the image (see `dotnet-architecture-tests`).\n', optional), []);
    assert.deepStrictEqual(lintOptionalCites('f.md', 'Run migrations before the roll (mechanics in `dotnet-architecture-tests`).\n', optional), []);

    // ... and the one escape: a router hub's explicit Availability callout blankets its table
    const blanketed = '**Availability** - a row whose skill is not installed means the area is absent here.\n' + table;
    assert.deepStrictEqual(lintOptionalCites('f.md', blanketed, optional), []);
    const qualified = '**Availability - required vs optional.** A row not in your skill list means the area is absent.\n' + table;
    assert.deepStrictEqual(lintOptionalCites('f.md', qualified, optional), []);

    // a pointer is not a directive - no load verb in the token's own sentence
    assert.deepStrictEqual(
        lintOptionalCites('f.md', 'Boundary enforcement lives in `dotnet-architecture-tests`.\n', optional), []);

    // The blanket must be DELIBERATE. It used to fire on any line pairing a guard phrase with a
    // common word ('every', 'rows', 'below'), which silenced 13 of 263 files by accident.
    const accidental = 'Every seat reads the docs; a skill not installed is simply absent.\nLoad `angular-material` for Material work.\n';
    assert.strictEqual(lintOptionalCites('f.md', accidental, optional).length, 1);
});

// The usage-policy block ships VERBATIM into every project's generated capabilities rule and is
// never re-fetched, so a project can carry a two-release-old policy with nothing able to notice.
// The stamp is what /alfred-code:validate compares a project's copy against - so it has to be
// true in the source first, and the lint is what keeps it true.
test('check 29: the capabilities usage policy carries a stamp that matches its own block', () =>
{
    const file = path.join(paths.SKILLS_DIR, 'capture-awareness', 'references', 'agents.md');
    const lines = fs.readFileSync(file, 'utf8').split('\n');
    const start = lines.findIndex((l) => l.startsWith('## Usage policy (fixed'));
    assert.ok(start >= 0, 'the stamped block is still where the lint and the skill both look for it');
    const declared = ((lines[start + 1] ?? '').match(/policy-rev:\s*([0-9a-f]{8})/) || [])[1];
    assert.ok(declared, 'the rev line sits directly under the heading, inside the copy target');
    let end = start + 2;
    while (end < lines.length && !(lines[end] ?? '').startsWith('## ')) end += 1;
    const actual = crypto.createHash('sha1')
        .update(lines.slice(start + 2, end).join('\n').trim()).digest('hex').slice(0, 8);
    assert.strictEqual(declared, actual, 'the shipped rev is the block\'s own hash - bump it when the policy moves');
    // and the preflight both validate and update read must look for the same token, or the comparison finds nothing
    const preflight = path.join(paths.ROOT, 'scripts', 'update-preflight');
    const parts = fs.readdirSync(preflight).sort().map((name) => path.join(preflight, name));
    const pre = [`${preflight}.js`, `${preflight}-command.mts`, ...parts].map((p) => fs.readFileSync(p, 'utf8')).join('\n');
    assert.ok(pre.includes('/policy-rev: ([0-9a-f]+)/'), 'the preflight reads the token this lint maintains');
    const val = fs.readFileSync(path.join(paths.ROOT, 'setup-plugin', 'commands', 'validate.md'), 'utf8');
    assert.match(val, /The preflight's `policy-rev:` row is the one comparison/, 'validate reads that row');
});

test('check 34: a references/ pointer at a sibling skill must resolve in that sibling; a capability-described one in some skill', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lint-refs-'));
    try
    {
        const mk = (skill: string, rel: string, body: string): void =>
        {
            fs.mkdirSync(path.dirname(path.join(root, skill, rel)), { recursive: true });
            fs.writeFileSync(path.join(root, skill, rel), body);
        };
        mk('csharp', 'SKILL.md', '# csharp\n');
        mk('csharp', 'references/concurrency.md', '# c\n');
        mk('dotnet', 'SKILL.md', [
            'own file: `references/own.md`.',
            'good sibling: `csharp` (its `references/concurrency.md`).',
            'dangling sibling: `csharp` (its `references/renamed-away.md`).',
            'described owner, resolves somewhere: the C# skill\'s `references/concurrency.md`.',
            'described owner, nowhere: the C# skill\'s `references/never-existed.md`.',
        ].join('\n'));
        mk('dotnet', 'references/own.md', '# o\n');
        const findings = lintReferencePointers(root, ['csharp', 'dotnet']);
        assert.strictEqual(findings.length, 2, findings.join('\n'));
        assert.match((findings[0] ?? ''), /renamed-away\.md.*csharp.*dangled/);
        assert.match((findings[1] ?? ''), /never-existed\.md.*no skill folder/);
    }
    finally { fs.rmSync(root, { recursive: true, force: true }); }
});

// 35. The directive shapes that carry no load verb. Each of these was measured passing the
// load-verb scan in the 2026-09-12 audits while routing the reader BY NAME to an absent artifact.
test('check 35: a Companions list, a Points-at line, a routes-to sentence and a route column are directives', () => {
    const optional = new Set(['dotnet-architecture-tests', 'angular-material', 'dotnet-migrate']);

    // a `Companions:` list in a description - two names, no verb anywhere in the sentence
    const companions = 'Companions: dotnet-migrate (migration mechanics), angular-material (the component library).\n';
    assert.strictEqual(lintOptionalCites('f.md', companions, optional).length, 2);
    assert.strictEqual(lintOptionalCites('f.md', 'Companion skills: dotnet-migrate.\n', optional).length, 1);

    assert.strictEqual(lintOptionalCites('f.md', 'Points at dotnet-migrate and angular-material.\n', optional).length, 2);
    assert.strictEqual(lintOptionalCites('f.md', 'A red routes to dotnet-architecture-tests for the boundary rule.\n', optional).length, 1);
    assert.strictEqual(lintOptionalCites('f.md', 'Migrations route through dotnet-migrate.\n', optional).length, 1);
    assert.strictEqual(lintOptionalCites('f.md', 'That mechanism is dotnet-migrate, which owns the workflow.\n', optional).length, 1);
    assert.strictEqual(lintOptionalCites('f.md', 'The verifier hands off to angular-material for the component review.\n', optional).length, 1);
    assert.strictEqual(lintOptionalCites('f.md', 'The loop dispatches dotnet-architecture-tests on every boundary change.\n', optional).length, 1);

    // a route column is a load column, and the column need not be the last one
    const routeTable = '| Situation | Route |\n|---|---|\n| Material UI | `angular-material` |\n';
    assert.strictEqual(lintOptionalCites('f.md', routeTable, optional).length, 1);
    const firstCol = '| Load | Why |\n|---|---|\n| `angular-material` | Material work |\n';
    assert.strictEqual(lintOptionalCites('f.md', firstCol, optional).length, 1, 'the header cell carries the meaning, not the position');

    // a plain pointer with none of the shapes is still not a directive
    assert.deepStrictEqual(lintOptionalCites('f.md', 'Boundary enforcement lives in dotnet-architecture-tests.\n', optional), []);
    // a single-word roster name is ordinary English unless it is backticked
    const single = new Set(['mobile']);
    assert.deepStrictEqual(lintOptionalCites('f.md', 'Points at mobile work on the device.\n', single), []);
    assert.strictEqual(lintOptionalCites('f.md', 'Points at `mobile` for the shell.\n', single).length, 1);
});

// 36. Seat names follow the skill rule: name a seat only from an artifact installed in every unit
// that installs the seat. The measured shape is an ALWAYS skill routing a red to four per-stack
// resolvers, so every install is missing at least two of them.
test('check 36: an agent name is cited under the same absence rule as a skill name', () => {
    const recs = {
        always: { skills: ['loop-quality'] },
        general: { agents: ['related-project-analyzer'] },
        stacks: {
            aspnet: { agents: ['dotnet-build-error-resolver'] },
            'web-angular': { agents: ['ng-build-error-resolver'] },
        },
    };
    const graph = { agents: {}, rules: {} };
    const seats = new Set(['dotnet-build-error-resolver', 'ng-build-error-resolver', 'related-project-analyzer']);

    // the `general` list seeds no stack, so its seat is optional exactly like an opt-in skill
    assert.deepStrictEqual([...optionalAgents(recs, graph, seats)], ['related-project-analyzer']);

    const closures = seedClosures(recs, graph);
    const absent = absentAgentsFor(closures, 'skills', 'loop-quality', seats);
    assert.ok(absent.has('dotnet-build-error-resolver') && absent.has('ng-build-error-resolver'));

    const body = 'A red routes to the matching resolver (dotnet-build-error-resolver / ng-build-error-resolver).\n';
    const found = lintOptionalCites('skills/x/SKILL.md', body, new Set(), { agents: absent });
    assert.strictEqual(found.length, 2);
    assert.match((found[0] ?? ''), /seat can be absent here/, 'the message says seat, not skill');

    // a seat inside the citer's own stack closure passes; another stack's does not
    const own = absentAgentsFor(closures, 'agents', 'dotnet-build-error-resolver', seats);
    assert.ok(!own.has('dotnet-build-error-resolver'), 'its own stack ships it');
    assert.ok(own.has('ng-build-error-resolver'), "but not the other stack's seat");

    // an artifact never names ITSELF into a finding, and a frontmatter preload is a guarantee
    assert.deepStrictEqual(lintOptionalCites('skills/x/SKILL.md', 'Points at dotnet-build-error-resolver.\n', new Set(),
        { agents: absent, self: 'dotnet-build-error-resolver' }), []);
    const preloaded = '---\nname: x\nskills:\n  - dotnet-migrate\n---\n\nLoad dotnet-migrate before the first edit.\n';
    assert.deepStrictEqual(lintOptionalCites('agents/x.md', preloaded, new Set(['dotnet-migrate'])), []);
    // ... and the frontmatter's own keys are a registration, never a directive
    const declaration = '---\nname: x\nskills:\n  - dotnet-migrate\n---\n\nbody\n';
    assert.deepStrictEqual(lintOptionalCites('agents/x.md', declaration, new Set(['dotnet-migrate'])), []);
});

// 37. A plugin-qualified name is a skill the stack does not own and cannot guarantee. Named bare it
// teaches a seat without the plugin nothing at all; the house form pairs it with what it contains.
test('check 37: a plugin-qualified cite carries a content clause, or it is bare', () => {
    const plugins = new Set(['superpowers', 'claude-hud']);

    // the golden form (alfred-quality-gates.md's until R72 folded the gate in) - the name, then the clause
    const golden = 'satisfy `superpowers:verification-before-completion` - build + relevant tests run, output quoted - before any done word.\n';
    assert.deepStrictEqual(lintPluginCites('rules/alfred-quality-gates.md', golden, plugins), []);
    assert.deepStrictEqual(lintPluginCites('f.md', 'Use `superpowers:writing-plans`: the plan format the house writes to.\n', plugins), []);
    assert.deepStrictEqual(lintPluginCites('f.md', 'Localize with `superpowers:systematic-debugging` (one hypothesis at a time, re-run before the next).\n', plugins), []);
    assert.deepStrictEqual(lintPluginCites('f.md', 'The loop is one hypothesis at a time - root cause before symptom, and the method is `superpowers:systematic-debugging`.\n', plugins), []);

    // the measured shapes: a name and nothing else
    const bare = lintPluginCites('agents/x.md', '- Follow `superpowers:verification-before-completion` before any done word.\n', plugins);
    assert.strictEqual(bare.length, 1);
    assert.match((bare[0] ?? ''), /agents\/x\.md:1 cites `superpowers:verification-before-completion` BARE/);
    assert.strictEqual(lintPluginCites('f.md', 'Run the method (superpowers:systematic-debugging) first.\n', plugins).length, 1);
    assert.strictEqual(lintPluginCites('f.md', 'the `superpowers:verification-before-completion` gate per task: run it.\n', plugins).length, 1);

    // only real plugin namespaces, and only where the stack has some
    assert.deepStrictEqual(lintPluginCites('f.md', 'status:blocked is not a plugin skill.\n', plugins), []);
    assert.deepStrictEqual(lintPluginCites('f.md', 'Follow `superpowers:writing-plans`.\n', new Set()), []);

    // a frontmatter `skills:` preload is the GUARANTEE shape, not a cite: the skill is injected whole
    // at seat start, a YAML list item cannot carry a content clause, and there is nothing to teach a
    // seat that already holds it. Two seats were permanently red on this line.
    const preload = '---\nname: issue-diagnoser-ci\ntools: Read\nskills:\n  - superpowers:systematic-debugging\n  - issue-signatures-ci\n---\n\nYou are a diagnostician.\n';
    assert.deepStrictEqual(lintPluginCites('agents/issue-diagnoser-ci.md', preload, plugins), []);
    // ... and the BODY of that same seat is still scanned
    assert.strictEqual(lintPluginCites('agents/x.md', preload.replace('You are a diagnostician.', 'Run `superpowers:systematic-debugging` and report.'), plugins).length, 1);
    // the description stays in scope - it is shipped prose a router reads, not a registration
    const inDesc = '---\nname: x\ndescription: Use for a red build. Follow `superpowers:systematic-debugging` and report.\nskills:\n  - superpowers:systematic-debugging\n---\n\nbody\n';
    assert.strictEqual(lintPluginCites('agents/x.md', inDesc, plugins).length, 1);
});

// R72: superpowers is an optional pick, so nothing the stack ships may rest on one of its skills -
// each one it leaned on has a house home now (the done gate, the plan format, the test-first line,
// the clarify gate, habits-root-cause). History keeps its words; the optional plugin row names the
// plugin, never a skill of it. A `<docs-path>/superpowers/plans/` PATH is the stack's own folder.
test('no shipped text cites a superpowers skill - by qualified name or in prose', () => {
    const root = path.join(import.meta.dirname, '..');
    const history = new Set(['meta/migrations.json', 'meta/retired-plugins.json']);
    const cite = /superpowers:[a-z]/;
    const prose = /superpowers['’]?s? +(systematic-debugging|brainstorm\w*|writing-plans|verification|verify|test-driven|tdd|plan-format|dispatch\w*|subagent-driven|executing-plans)/i;
    const hits: string[] = [];
    const walk = (rel: string): void =>
    {
        for (const entry of fs.readdirSync(path.join(root, rel), { withFileTypes: true }))
        {
            const file = `${rel}/${entry.name}`;
            if (entry.isDirectory())
            {
                walk(file);
                continue;
            }
            if (history.has(file) || !/\.(md|json|js|ya?ml)$/.test(entry.name)) continue;
            fs.readFileSync(path.join(root, file), 'utf8').split('\n').forEach((line, i) =>
            {
                if (cite.test(line) || prose.test(line)) hits.push(`${file}:${i + 1}: ${line.trim().slice(0, 120)}`);
            });
        }
    };
    for (const dir of ['stack', 'setup-plugin', 'meta']) walk(dir);
    assert.deepStrictEqual(hits, [], 'a shipped cite of a superpowers skill');
});

// 38. The Availability blanket covers its own section, never the whole file.
test('check 38: an Availability callout blankets its section only', () => {
    const callout = '**Availability** - a row whose skill is not installed means the area is absent here.';

    // under the file's own `# title` there is no higher heading, so the hub keeps its whole file
    const hub = ['# dotnet (router)', '', callout, '', '## Area', 'row', '## Notes', 'note'];
    assert.deepStrictEqual(availabilityCoverage(hub).filter(Boolean).length, hub.length - 2);

    // under a `##` section it stops at the next `##`
    const scoped = ['# Title', '', '## Routing', callout, 'row', '', '## Elsewhere', 'other'];
    const cov = availabilityCoverage(scoped);
    assert.ok(cov[3] && cov[4] && cov[5], 'its own section is covered');
    assert.ok(!cov[6] && !cov[7], 'the next section of the same level is not');
    assert.ok(!cov[0] && !cov[1] && !cov[2], 'and nothing before the callout is');

    const optional = new Set(['angular-material']);
    const text = ['# Title', '', '## Routing', callout, 'Load `angular-material` for Material work.', '',
        '## Elsewhere', 'Load `angular-material` for Material work.', ''].join('\n');
    const found = lintOptionalCites('f.md', text, optional);
    assert.strictEqual(found.length, 1, 'only the cite outside the blanketed section');
    assert.match((found[0] ?? ''), /f\.md:8/);
});

// 40. Every `tools:` entry resolves to a real tool - a dead grant is silent, so nothing else would
// ever notice it. Names checked against https://code.claude.com/docs/en/tools-reference.
test('check 40: an agent tools: entry must be a real tool name or an mcp__ grant', () => {
    assert.ok(TOOL_NAMES.has('LSP'), 'LSP is in the tools reference - the audit left this unverified');

    const clean = 'tools: Read, Grep, Glob, LSP, Skill, mcp__plugin_alfred-navigation_alfred-navigation__find_symbol, mcp__plugin_chrome-control_chrome-control__*, mcp__github\n'; // mcp-fixture
    assert.deepStrictEqual(lintAgentTools('agents/x.md', clean), []);
    assert.deepStrictEqual(lintAgentTools('agents/x.md', 'no frontmatter tools line here\n'), []);

    const bad = lintAgentTools('agents/x.md', 'tools: Read, Task, Reed, mcp_serena\n');
    assert.strictEqual(bad.length, 3, bad.join('\n'));
    assert.ok(bad.some(f => f.includes("grants tool 'Task'")), 'a retired spelling is a finding, not an alias');
    assert.ok(bad.some(f => f.includes("grants tool 'Reed'")));
    assert.ok(bad.some(f => f.includes("grants tool 'mcp_serena'")), 'one underscore is not the mcp__ grant shape');
    assert.match((bad[0] ?? ''), /tools-reference/, 'the message names the authority');
});

// 41. A reference over 100 lines opens with a table of contents inside its first 15.
test('check 41: a long reference opens with a table of contents', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lint-toc-'));
    try
    {
        const body = (head: string): string => `${head}\n${'line\n'.repeat(120)}`;
        const mk = (skill: string, rel: string, text: string): void =>
        {
            fs.mkdirSync(path.dirname(path.join(root, skill, rel)), { recursive: true });
            fs.writeFileSync(path.join(root, skill, rel), text);
        };
        mk('a', 'references/no-toc.md', body('# Long reference\n\nStraight into the prose.'));
        mk('a', 'references/named-toc.md', body('# Long reference\n\n## Contents\n\n- one\n- two'));
        mk('a', 'references/anchor-toc.md', body('# Long reference\n\n- [One](#one)\n- [Two](#two)'));
        mk('a', 'references/bold-toc.md', body('# Long reference\n\n**Contents**\n\n- one'));
        mk('b', 'references/short.md', `# Short\n${'line\n'.repeat(20)}`);

        const findings = lintReferenceContents(root, ['a', 'b']);
        assert.strictEqual(findings.length, 1, findings.join('\n'));
        assert.match((findings[0] ?? ''), /a\/references\/no-toc\.md: 12[0-9] lines with no table of contents/);
    }
    finally { fs.rmSync(root, { recursive: true, force: true }); }
});

// 42. An ENUMERATED component array and its directory are two lists that must say the same thing.
test('check 42: an enumerated component array equals its directory', () => {
    const onDisk = { agents: ['setup.md', 'status.md', 'update.md'] };

    const clean = lintPluginComponents({ agents: ['./agents/setup.md', './agents/status.md', './agents/update.md'] }, onDisk);
    assert.deepStrictEqual(clean, [], clean.join('\n'));

    const missing = lintPluginComponents({ agents: ['./agents/setup.md', './agents/status.md', './agents/update.md', './agents/gone.md'] }, onDisk);
    assert.strictEqual(missing.length, 1, missing.join('\n'));
    assert.match((missing[0] ?? ''), /names 'agents\/gone\.md', which is not on disk/);

    const dead = lintPluginComponents({ agents: ['./agents/setup.md', './agents/status.md'] }, onDisk);
    assert.strictEqual(dead.length, 1, dead.join('\n'));
    assert.match((dead[0] ?? ''), /setup-plugin\/agents\/update\.md is not in plugin\.json's `agents` array/);
    assert.match((dead[0] ?? ''), /ships dead in every install/, 'the message says what the cost of the miss is');

    // A field the manifest leaves out is the default directory scan - nothing to reconcile.
    assert.deepStrictEqual(lintPluginComponents({}, onDisk), []);
    // The `./` prefix is the manifest's own spelling, not a difference.
    assert.deepStrictEqual(lintPluginComponents({ agents: ['agents/setup.md', 'agents/status.md', 'agents/update.md'] }, onDisk), []);
});

// 42, the commands half (2026-11-12): the manifest lists the commands FOLDER, so a new command file - one folder down
// too (`commands/mode/scoring.md` is /alfred-code:mode:scoring) - is found with no list to keep.
test('check 42: the commands key is the folder, so no command file can ship dead', () => {
    const nine = ['configure.md', 'init.md', 'mode/auto-compact.md', 'mode/auto-run.md', 'mode/scoring.md', 'status.md', 'uninstall.md', 'update.md', 'validate.md'];
    assert.deepStrictEqual(lintPluginComponents({ commands: ['./commands/'] }, { commands: nine }), []);
    const listed = lintPluginComponents({ commands: ['./commands/init.md'] }, { commands: nine });
    assert.strictEqual(listed.length, 1, listed.join('\n'));
    assert.match((listed[0] ?? ''), /lists files, not the folder/);
    assert.strictEqual(lintPluginComponents({ commands: ['./commands/', './commands/mode/'] }, { commands: nine }).length, 1, 'the folder alone: a second entry would list a command twice');
});

test('commandFiles: every .md under the folder, one level of sub-folders, sorted with forward slashes', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'alfred-cmdfiles-'));
    try
    {
        const dir = path.join(tmp, 'setup-plugin', 'commands');
        fs.mkdirSync(path.join(dir, 'mode', 'deeper'), { recursive: true });
        for (const rel of ['init.md', 'notes.txt', 'mode/scoring.md', 'mode/auto-run.md', 'mode/deeper/too-deep.md']) fs.writeFileSync(path.join(dir, rel), "```ask\nGo?\n- 'Go (Recommended)' - why\n- 'Stop' - why\n```\n");
        assert.deepStrictEqual(commandFiles(dir), ['init.md', 'mode/auto-run.md', 'mode/scoring.md']);
        assert.deepStrictEqual(commandFiles(path.join(tmp, 'absent')), [], 'a missing folder is no command');
        const asks = setupAskFiles(tmp).map((f) => f.file).sort();
        assert.deepStrictEqual(asks, ['setup-plugin/commands/init.md', 'setup-plugin/commands/mode/auto-run.md', 'setup-plugin/commands/mode/scoring.md'], 'setupAskFiles reads a command one folder down');
    }
    finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

// 37 (extension). A BARE plugin name is the same class as a bare plugin skill, one level up.
test('check 37: a backticked bare plugin name needs the clause saying what it gives', () => {
    const plugins = new Set(['superpowers', 'typescript-lsp', 'csharp-lsp']);

    const flagged = lintPluginCites('skills/x/references/capability-reuse.md', 'Wire the `csharp-lsp` plugin in.\n', plugins);
    assert.strictEqual(flagged.length, 1, flagged.join('\n'));
    assert.match((flagged[0] ?? ''), /names the plugin `csharp-lsp` BARE/);

    // The same content clause that clears a `plugin:skill` cite clears a bare one, either side.
    assert.deepStrictEqual(lintPluginCites('f.md', 'Wire `csharp-lsp` - inline Roslyn diagnostics as each edit lands - into the seat.\n', plugins), []);
    assert.deepStrictEqual(lintPluginCites('f.md', 'Use `typescript-lsp` (the TypeScript server\'s diagnostics on each edit) here.\n', plugins), []);
    assert.deepStrictEqual(lintPluginCites('f.md', 'A type error is paid for by every seat - catch it on the edit with `typescript-lsp`.\n', plugins), []);

    // Unbackticked prose is not a cite: stack-graph.mts reads the backticked token, and the word
    // 'superpowers' is English before it is a plugin.
    assert.deepStrictEqual(lintPluginCites('f.md', 'You have superpowers in this session.\n', plugins), []);
    // A qualified cite is judged once, by the qualified rule, not twice.
    assert.strictEqual(lintPluginCites('f.md', 'Follow `superpowers:writing-plans`.\n', plugins).length, 1);
});

// 28. The verified note must name the plugin its keys were read from, not just any version.
test('check 28: a verified note copied from another plugin is a finding', () => {
    const roster = new Set(['claude-hud', 'superpowers']);
    const row = (verified: string) => ({ plugins: { 'claude-hud': { verified, scope: 'account', targets: [{ file: 'plugins/claude-hud/config.json', settings: { display: { a: 1 } }, why: { display: 'x' } }] } } });

    assert.deepStrictEqual(lintPluginSettings(row('claude-hud 0.8.0 - dist/config.js DEFAULT_CONFIG'), roster), []);
    const wrongPlugin = lintPluginSettings(row('superpowers 6.3.0 - dist/config.js'), roster);
    assert.strictEqual(wrongPlugin.length, 1, wrongPlugin.join('\n'));
    assert.match((wrongPlugin[0] ?? ''), /opening with 'claude-hud <version>'/);
    assert.strictEqual(lintPluginSettings(row('0.8.0'), roster).length, 1, 'a bare version does not say which plugin');

    // PL-06: an `on_platform` row changes a value the target already sets, on a platform Node names - never a new key
    // (it would carry no why) and never a misspelt platform (it would silently never apply).
    const plat = (on: unknown) => ({ plugins: { 'claude-hud': { verified: 'claude-hud 0.15.0 - src/schema.ts', scope: 'account', targets: [{ file: 'settings.json', settings: { statusLine: { refreshInterval: 5 } }, why: { statusLine: 'x' }, on_platform: on }] } } });
    assert.deepStrictEqual(lintPluginSettings(plat({ win32: { statusLine: { refreshInterval: 30 } } }), roster), []);
    assert.ok(lintPluginSettings(plat({ windows: { statusLine: { refreshInterval: 30 } } }), roster).some((f) => /on_platform names 'windows'/.test(f)));
    assert.ok(lintPluginSettings(plat({ win32: { statusLine: { padding: 2 } } }), roster).some((f) => /on_platform\.win32 sets 'statusLine\.padding', which its settings do not/.test(f)));
    assert.ok(lintPluginSettings(plat([1]), roster).some((f) => /on_platform must be an object/.test(f)));
});

// 35b. The load verb can come AFTER the name, and only a back-reference makes it a directive.
test('check 35: a trailing load verb with a back-reference is a directive too', () => {
    const optional = new Set(['dotnet-aspire', 'angular-security']);
    const fires = (t: string): number => lintOptionalCites('x.md', t + '\n', optional).length;

    // The two shapes the 2026-09-12 skills audit measured walking past the scan.
    assert.strictEqual(fires('The boundary rules belong to `dotnet-aspire` - load both alongside this one.'), 1);
    assert.strictEqual(fires('That surface is owned by `angular-security`; reach for it before the edit.'), 1);

    // A pointer is still a pointer: no verb, or a verb whose object is something else.
    assert.strictEqual(fires('Boundary rules live in `dotnet-aspire`.'), 0);
    assert.strictEqual(fires('Mechanics live in `dotnet-aspire`. Load the migration tool first.'), 0,
        'a fresh object in the NEXT sentence is a different artifact, not a back-reference');

    // And the leading form is untouched.
    assert.strictEqual(fires('Load `angular-security` before the edit.'), 1);
});

// 43. A seat grants no MCP server (the user's ruling of 2026-10-24: the stack depends on none), and a seat whose body
// runs the handoff bus holds the Bash it runs through.
test('check 43: a seat names no MCP server, and one that runs the handoff bus holds Bash', () => {
    const granted = 'tools: mcp__plugin_alfred-memory_alfred-memory, Read, Bash\n'; // mcp-fixture
    const found = lintAgentServerFree('agents/fixture.md', granted);
    assert.strictEqual(found.length, 1, found.join('\n'));
    assert.match((found[0] ?? ''), /agents\/fixture\.md/);
    assert.match((found[0] ?? ''), /mcp__plugin_alfred-memory_alfred-memory/); // mcp-fixture

    const removal = 'tools: Read, Bash\ndisallowedTools: mcp__other__thing\n';
    assert.strictEqual(lintAgentServerFree('agents/fixture.md', removal).length, 1, 'a removal names a server too');

    const noBash = 'tools: Read, Grep\n---\nAt HAND-OFF, `node .claude/hooks/handoff.js put a/v1/seat`.\n';
    const bashFound = lintAgentServerFree('agents/fixture.md', noBash);
    assert.strictEqual(bashFound.length, 1, bashFound.join('\n'));
    assert.match((bashFound[0] ?? ''), /handoff\.js/);
    assert.match((bashFound[0] ?? ''), /Bash/);

    const held = navigationGrants().join(', ');
    assert.deepStrictEqual(lintAgentServerFree('agents/fixture.md', `tools: LSP, ${held}, Read, Bash, WebFetch\n---\nnode .claude/hooks/handoff.js list a/v1\n`), []);
    // No tools: line at all = every tool inherited, Bash included - nothing to report.
    assert.deepStrictEqual(lintAgentServerFree('agents/fixture.md', 'no frontmatter tools line here\nhandoff.js put x\n'), []);
});

// The one lift of the 2026-10-24 ruling (2026-12-10, 'Read-only grant'): a seat may name serena's `jobs.navigation`
// tools (meta/tool-adapters.json), as exact names, and a seat that holds LSP must hold all of them.
test('check 43: a seat may name serena\'s navigation tools and no other server tool; an LSP seat lacking one fails', () => {
    const [first = '', ...rest] = navigationGrants();
    const held = navigationGrants().join(', ');
    const nav = (text: string): string[] => lintAgentServerFree('agents/fixture.md', text);
    assert.deepStrictEqual(nav(`tools: LSP, ${held}, Read\n`), [], 'the three after LSP pass');
    assert.deepStrictEqual(nav(`tools: Read, ${held}\n`), [], 'a seat with no LSP may hold them too');
    assert.strictEqual(nav(`tools: LSP, ${rest.join(', ')}, Read\n`).length, 1, 'an LSP seat missing one');
    assert.match(nav(`tools: LSP, ${rest.join(', ')}, Read\n`).join(), new RegExp(first));
    assert.strictEqual(nav('tools: LSP, Read\n').length, 1, 'an LSP seat with none');
    assert.strictEqual(nav(`tools: LSP, ${held}, ${SERENA}rename_symbol\n`).length, 1, 'an edit tool of serena');
    assert.strictEqual(nav(`tools: LSP, ${held}, ${SERENA}create_text_file\n`).length, 1, 'an off tool of serena');
    assert.strictEqual(nav(`tools: LSP, ${held}, ${SERENA}*\n`).length, 1, 'serena whole, as a wildcard');
    assert.strictEqual(nav(`tools: LSP, ${held}, mcp__serena\n`).length, 1, 'serena whole, as the server'); // mcp-fixture
    assert.strictEqual(nav(`tools: LSP, ${held}, mcp__context7__query-docs\n`).length, 1, 'another server'); // mcp-fixture
    assert.strictEqual(nav(`tools: LSP, ${held}\ndisallowedTools: ${first}\n`).length, 1, 'a removal names a server tool too');
});

test('check 43: a meta/seat-tools.json row may name serena\'s navigation tools only, and an LSP row holds them all', () => {
    const rows = (seats: Record<string, string[]>): string[] => lintSeatRowsServerFree(seats);
    const three = navigationTools().map((tool) => `${REGISTERED_SERVER}:${tool}`);   // the adapter row's names, as the lint reads them
    assert.deepStrictEqual(rows({ a: ['LSP', ...three, 'Read'], b: ['Read', 'Bash'] }), []);
    assert.strictEqual(rows({ a: ['LSP', 'Read'] }).length, 1, 'an LSP row with none');
    assert.strictEqual(rows({ a: ['LSP', ...three.slice(1), 'Read'] }).length, 1, 'an LSP row missing find_symbol');
    assert.strictEqual(rows({ a: ['LSP', ...three, 'serena:rename_symbol'] }).length, 1, 'an edit tool');
    assert.strictEqual(rows({ a: ['LSP', ...three, 'serena:*'] }).length, 1, 'serena whole');
    assert.strictEqual(rows({ a: ['LSP', ...three, 'context7:query-docs'] }).length, 1, 'another server');
    assert.deepStrictEqual(lintSeatRowsServerFree(), [], 'the live rows pass');
});

test('checks 44 + 45: the real repo passes placement and its entries are current', () => {
    assert.deepStrictEqual(lintPluginPlacement(), [],
        'the committed meta/plugin-entries.json must be current');
});

test('check 44: a second plugin, a double home and a lost item are all findings', () => {
    const second = placement();
    second.plugins['alfred-code-aspnet'] = { skills: [], agents: [], dependencies: [] };
    assert.ok(lintPluginPlacement(second).some(f => /ships plugins other than alfred-code/.test(f)), 'a per-stack plugin is caught');

    const doubled = placement();
    doubled.plugins['alfred-code'].skills.push('dotnet');   // already library
    assert.ok(lintPluginPlacement(doubled).some(f => /skill:dotnet has two homes/.test(f)), 'a duplicated item is caught');

    const lost = placement();
    lost.library.agents = lost.library.agents.filter(a => a !== 'angular-test-resolver');
    assert.ok(lintPluginPlacement(lost).some(f => /agent angular-test-resolver is in no plugin/.test(f)), 'a lost item is caught');

    const seated = placement();
    seated.plugins['alfred-code'].agents.push('angular-test-resolver');
    assert.ok(lintPluginPlacement(seated).some(f => /carries agent angular-test-resolver - it carries no skill and no seat/.test(f)), 'a seat in the core is caught');
    assert.ok(lintPluginPlacement(seated).some(f => /agent:angular-test-resolver has two homes/.test(f)), 'and it is a double home');

    assert.deepStrictEqual(lintPluginPlacement(placement()), [], 'the live placement is clean');
});

test('check 46: the repo root reserves every name a shared-source entry auto-discovers', () => {
    assert.deepStrictEqual(lintRepoRootReserved(), [], 'this repo root is clean');

    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rootlint-'));
    try
    {
        execFileSync('git', ['-C', tmp, 'init', '-q']);
        assert.deepStrictEqual(lintRepoRootReserved(tmp), [], 'an empty root is clean');

        fs.mkdirSync(path.join(tmp, 'agents'));
        assert.ok(lintRepoRootReserved(tmp).some(f => /`agents`/.test(f)), 'a root agents/ is a finding');

        fs.mkdirSync(path.join(tmp, 'hooks'));
        assert.strictEqual(lintRepoRootReserved(tmp).filter(f => /`hooks`/.test(f)).length, 0,
            'a hooks/ folder with no hooks.json is not auto-discovered');
        fs.writeFileSync(path.join(tmp, 'hooks', 'hooks.json'), '{}');
        assert.ok(lintRepoRootReserved(tmp).some(f => /`hooks`/.test(f)), 'hooks/hooks.json is');

        fs.writeFileSync(path.join(tmp, '.mcp.json'), '{}');
        assert.strictEqual(lintRepoRootReserved(tmp).filter(f => /TRACKED/.test(f)).length, 0,
            'an untracked .mcp.json is this repo\'s own, and fine');
        execFileSync('git', ['-C', tmp, 'add', '.mcp.json']);
        // the caller's commit.gpgsign would sign this commit and fail where no key answers
        execFileSync('git', ['-C', tmp, '-c', 'user.email=t@t', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'x']);
        assert.ok(lintRepoRootReserved(tmp).some(f => /TRACKED `\.mcp\.json`/.test(f)), 'a tracked one is a finding');

        assert.ok(RESERVED_ROOT_NAMES.includes('commands') && RESERVED_ROOT_NAMES.includes('skills'));
    }
    finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

// M21: the plugin reference's standard layout auto-loads more default locations than check 46 listed: `bin/` (on
// the Bash PATH of every entry), `output-styles/`, `workflows/`, `themes/`, and a root SKILL.md (a single-skill
// plugin) - code.claude.com/docs/en/plugins-reference, 'Standard layout'. Nothing sits there today.
test('M21 check 46 reserves the default bin, output-styles, workflows and themes folders and a root SKILL.md', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rootlint46-'));
    try
    {
        for (const name of ['bin', 'output-styles', 'workflows', 'themes', 'SKILL.md'])
        {
            assert.ok(RESERVED_ROOT_NAMES.includes(name), `${name} is reserved`);
            const full = path.join(tmp, name);
            if (name.endsWith('.md')) fs.writeFileSync(full, '---\nname: x\n---\n');
            else fs.mkdirSync(full);
            assert.ok(lintRepoRootReserved(tmp).some((f) => f.includes(`\`${name}\``)), `a root ${name} is a finding`);
        }
        assert.deepStrictEqual(lintRepoRootReserved(), [], 'this repo root is clean');
    }
    finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('check 48: the core carries the manifest\'s hook wiring, and every wired hook carries the gate', () => {
    assert.deepStrictEqual(lintHooksEntry(), [],
        'the committed core entry\'s hooks must match `build-marketplace.mts --hooks-entry`');
});

// The fixtures below are the live manifest with one thing changed, so each finding is that change's.
interface LiveHookGroup { hooks: { type?: string; [field: string]: unknown }[] }
interface LiveManifest { name?: string; description?: string; renames?: Record<string, string>; hooks: Record<string, LiveHookGroup[] | undefined>; [field: string]: unknown }
const liveManifest = (): LiveManifest => JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', '.claude-plugin', 'plugin.json'), 'utf8'));

test('check 48: a core missing a stack wiring, or a manifest that is not the core, is a finding', () => {
    const lost = liveManifest();
    const lostStop = lost.hooks.Stop;
    assert.ok(lostStop, 'the live core wires Stop');
    lost.hooks.Stop = lostStop.slice(1);
    assert.ok(lintHooksEntry(lost).some((f) => /hooks are STALE/.test(f)), 'a dropped Stop hook is caught');
    const other = liveManifest();
    other.name = 'someone-else';
    assert.ok(lintHooksEntry(other).some((f) => /is not the `alfred-code` manifest/.test(f)), 'a manifest of another name is caught');
});

// HK-22 retired (2026-11-04): the stop judge left with its manifest row and the generator's prompt path, so a prompt
// hook added to the core by hand is no wiring the manifest makes - a stale entry.
test('check 48: a prompt hook added to the core by hand is a stale entry', () => {
    const drifted = liveManifest();
    const stop = drifted.hooks.Stop;
    assert.ok(stop, 'the live core wires Stop');
    assert.ok(!stop.flatMap((g) => g.hooks).some((h) => h.type === 'prompt'), 'the live core carries no prompt hook');
    const firstStop = stop[0];
    assert.ok(firstStop, 'the live core wires a Stop group');
    firstStop.hooks.push({ type: 'prompt', prompt: 'Judge $ARGUMENTS', timeout: 30 });
    assert.ok(lintHooksEntry(drifted).some((f) => /hooks are STALE/.test(f)), 'a prompt hook wired by hand is caught');
});

// 2026-11-14: the catalog moved to envoydev/plugins-marketplaces; the root carries the core's generated manifest alone.
test('check 49: the live manifest is clean, and a hand edit, a renames key or a marketplace file back at the root fail', () => {
    assert.deepStrictEqual(lintMarketplaceEntries(), [], 'the live manifest is clean');

    const edited = liveManifest();
    edited.description = 'edited by hand';
    assert.ok(lintMarketplaceEntries(edited).some((f) => /does not match the generated core entry/.test(f)), 'a hand edit is a finding');

    const renamed = liveManifest();
    renamed.renames = { serena: 'alfred-navigation' };
    assert.ok(lintMarketplaceEntries(renamed).some((f) => /`renames` key/.test(f)), 'a renames map is a finding');

    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lint49-'));
    try
    {
        fs.mkdirSync(path.join(tmp, '.claude-plugin'));
        fs.writeFileSync(path.join(tmp, '.claude-plugin', 'marketplace.json'), '{}');
        assert.ok(lintMarketplaceEntries(liveManifest(), tmp).some((f) => /marketplace\.json is back at the root - the catalog lives in envoydev\/plugins-marketplaces/.test(f)), 'a catalog back at the root is a finding');
    }
    finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('check 48: a drifted matcher, a missing file and a missing gate are all findings', () => {
    const wirings = build.parseHookWirings();
    const drifted = build.hooksBlock(wirings.map(w => (w.file === 'guard-unapproved-dispatch.js' && w.matcher === 'Task|Agent|SendMessage'
        ? { ...w, matcher: 'Task|Agent|SendMessage|Glob' } : w)));
    assert.notStrictEqual(JSON.stringify(drifted), JSON.stringify(build.hooksBlock(wirings)),
        'a changed matcher must change the generated block, which is what check 48 compares');

    const ghost = build.hooksBlock([{ file: 'guard-not-here.js', event: 'Stop' }]);
    const ghostHook = ghost.Stop?.[0]?.hooks[0];
    assert.ok(ghostHook, 'a wiring naming a missing file still generates a hook');
    assert.deepStrictEqual([ghostHook.command, ...(ghostHook.args ?? [])], ['node', '${CLAUDE_PLUGIN_ROOT}/stack/hooks/guard-not-here.js'],
        'a wiring naming a missing file still generates, so the lint is what catches it');
});

// Check 51. The seed's core companions (install/plugins-command.mts CORE_DEP_PLUGINS, none since 2.2.0) and the
// manifest's PARKED (active: false) plugin rows must agree - a name added to the seed and not parked in the manifest
// is a companion the catalog never promised; a row parked for no reason the seed acts on installs nothing extra but
// misleads the walk.
test('check 51: the manifest\'s parked plugins are clean today, and drift in either direction is a finding', () => {
    assert.deepStrictEqual(lintCoreDependencies(), [], 'the shipped manifest already agrees with the seed');

    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'coredep-'));
    try
    {
        const manifestFile = path.join(tmp, 'stack-manifest.json');
        const write = (plugins: unknown): void => fs.writeFileSync(manifestFile, JSON.stringify({ plugins }));
        const seed = ['superpowers@m'];

        write([{ id: 'superpowers@m', active: false }, { id: 'other@n' }]);
        assert.deepStrictEqual(lintCoreDependencies(manifestFile, seed), [], 'a matching pair is clean');

        write([{ id: 'superpowers@m' }, { id: 'other@n' }]);   // superpowers no longer parked
        assert.match((lintCoreDependencies(manifestFile, seed)[0] ?? ''), /manifest parks \[nothing\]/, 'an un-parked companion is a finding');

        write([{ id: 'superpowers@m', active: false }, { id: 'other@n', active: false }]);
        assert.match((lintCoreDependencies(manifestFile, seed)[0] ?? ''), /manifest parks \[other, superpowers\]/, 'an extra parked row the seed never names is a finding');

        write([{ id: 'other@n', active: false }]);   // the seed names a plugin the manifest never lists
        assert.match(lintCoreDependencies(manifestFile, seed).find((f) => /has no row/.test(f)) ?? '', /CORE_DEP_PLUGINS names 'superpowers'.*has no row/);

        fs.writeFileSync(manifestFile, 'not json');
        assert.match((lintCoreDependencies(manifestFile, seed)[0] ?? ''), /could not be read/, 'unreadable JSON is a finding, not a crash');

        // 2.2.0: no companion at all (claude-hud became a pick) is clean while the manifest parks nothing either.
        write([{ id: 'other@n' }]);
        assert.deepStrictEqual(lintCoreDependencies(manifestFile, []), []);
        write([{ id: 'other@n', active: false }]);
        assert.match((lintCoreDependencies(manifestFile, [])[0] ?? ''), /manifest parks \[other\]/, 'a parked row with no companion is a finding');
    }
    finally { fs.rmSync(tmp, { recursive: true, force: true }); }
    assert.ok(paths, 'paths stays exported');
});

// Check 52. Spike S4 proved a plugin bin/ entry lands on PATH on macOS and recorded Windows as NOT
// RUN. The plan's condition is that nothing shipped may depend on one until that check runs.
test('check 52: the repo ships no plugin bin/, and one would be a finding wherever it sits', () => {
    assert.deepStrictEqual(lintNoPluginBin(), [], 'nothing shipped depends on a bin/ entry today');

    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nobin-'));
    try
    {
        fs.mkdirSync(path.join(tmp, 'stack', 'bin'), { recursive: true });
        assert.match((lintNoPluginBin(tmp)[0] ?? ''), /unproven on Windows/, 'a bin/ under stack is a finding');

        fs.rmSync(path.join(tmp, 'stack', 'bin'), { recursive: true });
        fs.mkdirSync(path.join(tmp, '.claude-plugin'), { recursive: true });
        fs.writeFileSync(path.join(tmp, '.claude-plugin', 'plugin.json'),
            JSON.stringify({ name: 'x', commands: ['./stack/bin/tool.md'] }));
        assert.match((lintNoPluginBin(tmp)[0] ?? ''), /lists .*bin.*under commands/, 'a manifest reaching a bin/ path is a finding');
    }
    finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('hiddenChars flags zero-width, bidi, mid-file BOM and tag characters with their line, and keeps a .ps1 BOM', () => {
    const at = (text: string, file = 'x.md'): string[] => hiddenChars(text, file).map((h) => `${h.line}:${h.hex}`);
    assert.deepStrictEqual(at('one\ntwo\u200Bthree\n'), ['2:200B'], 'zero-width space');
    assert.deepStrictEqual(at('a\u202Eb\n'), ['1:202E'], 'right-to-left override');
    assert.deepStrictEqual(at('a\nb\nmid\uFEFFfile\n'), ['3:FEFF'], 'a BOM mid-file');
    assert.deepStrictEqual(at('tag \u{E0041} here\n'), ['1:E0041'], 'a tag-block character');
    assert.deepStrictEqual(at('\uFEFFfirst line\n', 'script.ps1'), [], 'a BOM at byte 0 of a .ps1 is PowerShell encoding, kept');
    assert.deepStrictEqual(at('\uFEFFfirst line\n', 'script.js'), ['1:FEFF'], 'a BOM at byte 0 anywhere else is flagged');
    assert.deepStrictEqual(at('plain text with an escape \\u200B written out\n'), [], 'an escape spelled out is not the character');
});

test('hiddenChars keeps a joiner or direction mark a script needs, and flags the rest of the class wherever it sits', () => {
    // A README emoji built with a ZWJ, or a Persian word with its ZWNJ, was flagged 'write it as an
    // escape', which Markdown and JSON prose cannot do (the 2026-09-26 hooks review).
    const at = (text: string, file = 'x.md'): string[] => hiddenChars(text, file).map((h) => `${h.line}:${h.hex}`);
    const ZWJ = '\u200D';
    const ZWNJ = '\u200C';
    assert.deepStrictEqual(at(`dev \u{1F468}${ZWJ}\u{1F4BB} here\n`), [], 'a ZWJ emoji sequence is text');
    assert.deepStrictEqual(at(`\u{1F3F3}\uFE0F${ZWJ}\u{1F308}\n`), [], 'a ZWJ after a variation selector too');
    assert.deepStrictEqual(at(`\u{1F469}\u{1F3FD}${ZWJ}\u{1F4BB}\n`), [], 'and after a skin tone');
    assert.deepStrictEqual(at(`می${ZWNJ}خواهم\n`, 'fa.json'), [], 'a Persian ZWNJ between letters is text');
    assert.deepStrictEqual(at(`שלום\u200F ok\n`), [], 'an RLM beside a Hebrew letter is text');
    assert.deepStrictEqual(at(`a${ZWJ}b\n`), ['1:200D'], 'a ZWJ between ASCII letters is hidden');
    assert.deepStrictEqual(at(`1${ZWJ}2 #${ZWJ}#\n`), ['1:200D', '1:200D'], 'ASCII digits and # are no emoji part');
    assert.deepStrictEqual(at(`\u{1F468}${ZWJ}a\n`), ['1:200D'], 'an emoji on one side only is no sequence');
    assert.deepStrictEqual(at(`\u{1F468}${ZWNJ}\u{1F4BB}\n`), ['1:200C'], 'a ZWNJ between emoji is hidden');
    assert.deepStrictEqual(at('x\u200Ey\n'), ['1:200E'], 'a mark between ASCII letters is hidden');
    assert.deepStrictEqual(at('م\u202Eم\n'), ['1:202E'], 'an override is hidden even between Arabic letters');
    assert.deepStrictEqual(at('é\u200Bé\n'), ['1:200B'], 'a zero-width space is hidden between any letters');
    assert.deepStrictEqual(at(`\u{1F468}${ZWJ}${ZWJ}\u{1F4BB}\n`), ['1:200D', '1:200D'], 'a hidden character never vouches for its neighbour');
    assert.deepStrictEqual(at(`\u{1F3F4}${ZWJ}\u{E0067}\n`), ['1:200D', '1:E0067'], 'nor does a tag character');
});

test('hiddenChars keeps a joiner right after an Indic virama, and no other mark vouches for one', () => {
    const at = (text: string): string[] => hiddenChars(text, 'hi.json').map((h) => `${h.line}:${h.hex}`);
    assert.deepStrictEqual(at('\u0915\u094D\u200D\u0937\n'), [], 'Hindi: a ZWJ keeps the half form');
    assert.deepStrictEqual(at('\u0995\u09CD\u200C\u09B7\n'), [], 'Bengali: a ZWNJ keeps the virama in sight');
    assert.deepStrictEqual(at('\u0DC1\u0DCA\u200D\u0DBB\u0DD3\n'), [], 'Sinhala: a ZWJ builds the conjunct');
    assert.deepStrictEqual(at('\u0D28\u0D4D\u200D \n'), [], 'Malayalam: at the end of a word');
    assert.deepStrictEqual(at('\u0915\u094D\u200D\u200D\u0937\n'), ['1:200D'], 'a second joiner is hidden');
    assert.deepStrictEqual(at('e\u0301\u200Db\n'), ['1:200D'], 'an accent is no virama');
    assert.deepStrictEqual(at('\u0915\u094D\u200B\u0937\n'), ['1:200B'], 'a zero-width space stays hidden');
});

test('lintWorkflows flags script injection, floating third-party actions and a pull_request_target head checkout', () => {
    const dir = path.join(import.meta.dirname, '..', 'scripts', 'fixtures', 'workflows');
    const of = (f: string): string[] => lintWorkflows([{ file: f, text: fs.readFileSync(path.join(dir, f), 'utf8') }]);
    const injection = of('a-run-injection.yml');
    assert.strictEqual(injection.length, 1, 'an event field spliced into run');
    assert.match((injection[0] ?? ''), /a-run-injection\.yml.*github\.event\.pull_request\.title/);
    assert.deepStrictEqual(of('b-env-passthrough.yml'), [], 'the value through env: is clean');
    const floating = of('c-uses.yml');
    assert.strictEqual(floating.length, 1, 'only the third-party tag floats');
    assert.match((floating[0] ?? ''), /some\/action@v3/);
    const headCheckout = of('d-pr-target.yml');
    assert.strictEqual(headCheckout.length, 1, 'pull_request_target checking out the PR head');
    assert.match((headCheckout[0] ?? ''), /pull_request_target/);
    assert.deepStrictEqual(lintWorkflows([{ file: 'bad.yml', text: 'jobs: [unclosed' }]).length, 1, 'unparseable YAML is one finding, not a crash');
});

test('lintRetiredNames flags a retired plugin name left in shipped stack text, and the live stack/ carries none', () => {
    const hit = lintRetiredNames([{ file: 'stack/agents/x.md', text: 'one\n- Build lean - the Ponytail full discipline\n' }]);
    assert.strictEqual(hit.length, 1, 'one line, one finding');
    assert.match((hit[0] ?? ''), /stack\/agents\/x\.md:2 .*ponytail.*build lean/i, 'the finding names file:line and the house term');
    assert.deepStrictEqual(lintRetiredNames([{ file: 'stack/agents/y.md', text: '- Build lean: implement the smallest correct version\n' }]), [], 'the house term is clean');
    // 2.0.0 retired two third-party picks; a skill still pointing at their hooks or commands points at nothing.
    const cut = lintRetiredNames([{ file: 'stack/skills/a/SKILL.md', text: 'pairs with the runtime security-guidance plugin\nkeep it current with claude-md-management\n' }]);
    assert.deepStrictEqual(cut.map((f) => f.replace(/ names .*/, '')), ['stack/skills/a/SKILL.md:1', 'stack/skills/a/SKILL.md:2'], cut.join('\n'));
    assert.match((cut[0] ?? ''), /security-guidance.*\/security-review/, 'the finding names what took its place');
    assert.match((cut[1] ?? ''), /claude-md-management.*AGENTS\.md skill/, 'the finding names what took its place');
    assert.ok(stackTextFiles().length > 100, 'the walk reaches the shipped tree');
    assert.deepStrictEqual(lintRetiredNames(stackTextFiles()), [], 'no retired plugin name is left under stack/');
});

// Check 57. The retired 1.x spellings are built from parts, so no line of this file spells one out.
const OLD = ['claude', 'stack'].join('-');
const OLD_ENV = `${['CLAUDE', 'STACK'].join('_')}_`;
const OLD_DOCS = ['CLAUDE', 'DOCS', 'PATH'].join('_');
const MARK = ['legacy', 'name'].join('-');

test('check 57: a retired 1.x name in any file is a finding, named file:line', () => {
    const of = (file: string, text: string): string[] => lintLegacyNames([{ file, text }]);
    const skill = of('stack/skills/x/SKILL.md', `intro\nrun /${OLD}:update first\n`);
    assert.strictEqual(skill.length, 1, 'one line, one finding');
    assert.match((skill[0] ?? ''), /^stack\/skills\/x\/SKILL\.md:2 /, 'the finding names file:line');
    assert.match((skill[0] ?? ''), /use alfred-code \/ ALFRED_CODE_/, 'the finding names the way out');
    assert.strictEqual(of('stack/hooks/h.js', `const v = env.${OLD_ENV}MONITOR;\n`).length, 1, 'the env prefix is a 1.x name too');
    assert.strictEqual(of('stack/hooks/h.js', `const v = env.${OLD_DOCS};\n`).length, 1, 'the older docs-path key is a 1.x name too');
    assert.strictEqual(of('stack/hooks/h.js', `a ${OLD}\nb ${OLD_ENV}X\nc\n`).length, 2, 'every line is its own finding');
    assert.deepStrictEqual(of('README.md', 'the tech-stack page\n'), [], 'another -stack name never matches');
    // No file is exempt: evidence, history and the installer's own brand file are checked like any other.
    for (const file of ['docs/plugin-migration-evidence.md', 'docs/notes.md', 'meta/migrations.json', 'meta/stack-manifest.json', 'scripts/install/brand.mts', 'scripts/x.test.js', 'CLAUDE.md'])
        assert.strictEqual(of(file, `${OLD} and ${OLD_ENV}X\n`).length, 1, `${file} is checked`);
});

test('check 57: the match ignores case and separator, and the old marker exempts nothing', () => {
    const of = (file: string, text: string): string[] => lintLegacyNames([{ file, text }]);
    const [first, second] = ['claude', 'stack'];
    for (const spelling of [`${first}-${second}`, `${first}_${second}`, `${first} ${second}`, `${first}${second}`, `${first.toUpperCase()}-${second.toUpperCase()}`, `Claude ${(second[0] ?? '').toUpperCase()}${second.slice(1)}`, OLD_DOCS.toLowerCase()])
        assert.strictEqual(of('docs/notes.md', `see ${spelling} here\n`).length, 1, `'${spelling}' is a finding`);
    assert.strictEqual(of('stack/hooks/h.js', `const old = env.${OLD_ENV}X; // ${MARK}\n`).length, 1, 'a marked code line is still a finding');
    assert.strictEqual(of('CLAUDE.md', `the 1.x \`${OLD}.stamp\` <!-- ${MARK} -->\n`).length, 1, 'a marked markdown line is still a finding');
    assert.strictEqual(of('.github/workflows/w.yml', `cp a ${OLD}.zip # ${MARK} - the 1.x fallback\n`).length, 1, 'a marked shell / yaml line is still a finding');
    assert.deepStrictEqual(of('scripts/x.js', `const a = 'claude'; const b = 'stack';\n`), [], 'the two words apart are no spelling');
});

test('check 57: in the plugin manifest every line is checked - its paths included', () => {
    const of = (text: string): string[] => lintLegacyNames([{ file: '.claude-plugin/plugin.json', text }]).map((f) => f.split(' ')[0] ?? '');
    const manifest = [
        '{',
        '  "name": "alfred-code",',
        '  "author": {',
        `    "url": "https://github.com/envoydev/${OLD}"`,
        '  },',
        '  "agents": [',
        `    "./stack/agents/${OLD}.md",`,
        '    "./stack/agents/integration-reviewer.md"',
        '  ]',
        '}',
        '',
    ].join('\n');
    assert.deepStrictEqual(of(manifest), ['.claude-plugin/plugin.json:4', '.claude-plugin/plugin.json:7'], 'author.url and a path entry are both findings');
    const live = fs.readFileSync(path.join(import.meta.dirname, '..', '.claude-plugin', 'plugin.json'), 'utf8');
    assert.deepStrictEqual(of(live), [], 'the committed manifest is clean');
});

test('check 57: the walk reads tracked text files, and the live tree carries no 1.x name', () => {
    // A tree with no .git (the clean export the gate runs in) is walked: node_modules and binary
    // files are skipped, a text file is read.
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lint57-'));
    try
    {
        fs.writeFileSync(path.join(dir, 'a.md'), `${OLD}\n`);
        fs.mkdirSync(path.join(dir, 'node_modules'));
        fs.writeFileSync(path.join(dir, 'node_modules', 'b.js'), `${OLD}\n`);
        fs.writeFileSync(path.join(dir, 'c.bin'), Buffer.concat([Buffer.from([0, 1, 2]), Buffer.from(OLD)]));
        const files = repoTextFiles(dir);
        assert.deepStrictEqual(files.map((f) => f.file), ['a.md'], 'only the text file outside node_modules');
        assert.strictEqual(lintLegacyNames(files).length, 1);
    }
    finally { fs.rmSync(dir, { recursive: true, force: true }); }

    const live = repoTextFiles();
    assert.ok(live.length > 300, `the walk reaches the tree (${live.length} files)`);
    assert.deepStrictEqual(lintLegacyNames(live), [], 'no tracked file spells a retired 1.x name');
});

// Check 58. lintEnvironmentCatalog diffs the catalog against the names the seed writes literally (settings.mts's
// `written:true` rows plus the two special-cased decision keys). Pin every mismatch shape the function checks, plus
// one clean pass, the way check 51's test does.
test('check 58: lintEnvironmentCatalog catches catalog/seed/command/migration drift, and a clean set passes', () => {
    const commandSrcOk = { init: 'reads meta/environment.json here', configure: 'meta/environment.json', validate: 'meta/environment.json' };
    const baseRows = () => ([
        { key: 'ALFRED_CODE_FOO', default: 'bar', what: 'does foo', written: true },
        { key: 'ALFRED_CODE_DOCS_VERSIONING', default: 'git', what: 'docs versioning' },
        { key: 'ALFRED_CODE_HOOKS_OFF', default: '', what: 'hooks off csv' },
    ]);
    const seedSrcOk = 'ALFRED_CODE_FOO ALFRED_CODE_DOCS_VERSIONING ALFRED_CODE_HOOKS_OFF';
    const migrationsOk = { migrations: [] };

    // Clean pass: consistent catalog, seed, commands and migrations report nothing.
    assert.deepStrictEqual(
        lintEnvironmentCatalog({ env: baseRows() }, seedSrcOk, migrationsOk, commandSrcOk),
        [], 'a fully consistent catalog/seed/migrations/commands set is clean');

    // A guided command that never reads the catalog.
    const badCommandSrc = { ...commandSrcOk, status: 'no catalog mention here' };
    assert.match(
        lintEnvironmentCatalog({ env: baseRows() }, seedSrcOk, migrationsOk, badCommandSrc).find((f) => /^status/.test(f)) ?? '',
        /status does not read meta\/environment\.json/);

    // `env` is not an array at all.
    assert.deepStrictEqual(
        lintEnvironmentCatalog({ env: 'nope' }, seedSrcOk, migrationsOk, commandSrcOk),
        ['environment.json has no `env` array - the guided commands would read an empty environment layer']);

    // A row with no `key`.
    assert.ok(lintEnvironmentCatalog({ env: [...baseRows(), { default: 'x', what: 'y' }] }, seedSrcOk, migrationsOk, commandSrcOk)
        .includes('environment.json has a row with no `key`'));

    // The same key listed twice.
    assert.ok(lintEnvironmentCatalog({ env: [...baseRows(), { key: 'ALFRED_CODE_FOO', default: 'x', what: 'y' }] }, seedSrcOk, migrationsOk, commandSrcOk)
        .includes('environment.json lists ALFRED_CODE_FOO twice'));

    // No string `default`.
    const noDefault = baseRows().map((r) => (r.key === 'ALFRED_CODE_FOO' ? { key: r.key, what: r.what, written: r.written } : r));
    assert.ok(lintEnvironmentCatalog({ env: noDefault }, seedSrcOk, migrationsOk, commandSrcOk)
        .some((f) => /ALFRED_CODE_FOO has no string `default`/.test(f)));

    // No `what`.
    const noWhat = baseRows().map((r) => (r.key === 'ALFRED_CODE_FOO' ? { key: r.key, default: r.default, written: r.written } : r));
    assert.ok(lintEnvironmentCatalog({ env: noWhat }, seedSrcOk, migrationsOk, commandSrcOk)
        .some((f) => /ALFRED_CODE_FOO has no `what`/.test(f)));

    // written:true but the seed's own source never names the key literally.
    assert.ok(lintEnvironmentCatalog({ env: baseRows() }, 'ALFRED_CODE_DOCS_VERSIONING ALFRED_CODE_HOOKS_OFF', migrationsOk, commandSrcOk)
        .some((f) => /ALFRED_CODE_FOO is marked written, but scripts\/install\/settings\.mts never names it literally/.test(f)));

    // A decision key missing from the catalog.
    const noDocsVersioningRow = baseRows().filter((r) => r.key !== 'ALFRED_CODE_DOCS_VERSIONING');
    assert.ok(lintEnvironmentCatalog({ env: noDocsVersioningRow }, seedSrcOk, migrationsOk, commandSrcOk)
        .some((f) => /settings\.mts special-cases ALFRED_CODE_DOCS_VERSIONING, which environment\.json does not list/.test(f)));

    // A decision key missing from the seed's own source.
    assert.ok(lintEnvironmentCatalog({ env: baseRows() }, 'ALFRED_CODE_FOO ALFRED_CODE_HOOKS_OFF', migrationsOk, commandSrcOk)
        .some((f) => /ALFRED_CODE_DOCS_VERSIONING is a catalog row, but scripts\/install\/settings\.mts does not name it/.test(f)));

    // init asks screen B in calls of four, at most two calls (2026-10-27): five asked rows pass, nine fail.
    const askRows = (n: number): { key: string; default: string; what: string; ask?: boolean }[] => 'ABCDEFGHI'.slice(0, n).split('').map((k): { key: string; default: string; what: string; ask?: boolean } => ({ key: `ALFRED_CODE_${k}`, default: '', what: k, ask: true }))
        .concat([{ key: 'ALFRED_CODE_DOCS_VERSIONING', default: 'git', what: 'x' }, { key: 'ALFRED_CODE_HOOKS_OFF', default: '', what: 'y' }]);
    const screenB = (n: number): string[] => lintEnvironmentCatalog({ env: askRows(n) }, 'ALFRED_CODE_DOCS_VERSIONING ALFRED_CODE_HOOKS_OFF', migrationsOk, commandSrcOk)
        .filter((f) => /environment screen/.test(f));
    assert.deepStrictEqual(screenB(5), [], 'five asked rows go in two calls');
    assert.deepStrictEqual(screenB(8), [], 'eight fill both calls');
    assert.ok(screenB(9).some((f) => /asks 9 questions on init's environment screen - init asks them in calls of four, at most two calls \(8 rows\)/.test(f)));

    // A migration renaming to a key the catalog does not list.
    const migrationsMissing = { migrations: [{ id: 'm1', rename_settings_env: { from: 'OLD_KEY', to: 'ALFRED_CODE_MISSING' } }] };
    assert.ok(lintEnvironmentCatalog({ env: baseRows() }, seedSrcOk, migrationsMissing, commandSrcOk)
        .some((f) => /migrations\.json 'm1' renames OLD_KEY to ALFRED_CODE_MISSING, which environment\.json does not list/.test(f)));

    // A migration landing on a real key whose row disagrees on `renamed_from`.
    const migrationsMismatch = { migrations: [{ id: 'm2', rename_settings_env: { from: 'OLD_FOO', to: 'ALFRED_CODE_FOO' } }] };
    assert.ok(lintEnvironmentCatalog({ env: baseRows() }, seedSrcOk, migrationsMismatch, commandSrcOk)
        .some((f) => /ALFRED_CODE_FOO does not record renamed_from 'OLD_FOO'/.test(f)));
});

test('lint 58 accepts a boolean seed and rejects any other value', () => {
    const commandSrc = { init: 'meta/environment.json', configure: 'meta/environment.json', validate: 'meta/environment.json' };
    const rows = (seed: unknown) => ([
        { key: 'ALFRED_CODE_DOCS_VERSIONING', default: 'git', what: 'docs versioning' },
        { key: 'ALFRED_CODE_HOOKS_OFF', default: '', what: 'hooks off csv' },
        { key: 'ALFRED_CODE_SWITCH', default: '1', what: 'a switch', ask: false, seed },
    ]);
    const seedSrc = 'ALFRED_CODE_DOCS_VERSIONING ALFRED_CODE_HOOKS_OFF';
    for (const ok of [false, true]) assert.deepStrictEqual(lintEnvironmentCatalog({ env: rows(ok) }, seedSrc, { migrations: [] }, commandSrc), []);
    for (const bad of ['false', 0, null])
        assert.ok(lintEnvironmentCatalog({ env: rows(bad) }, seedSrc, { migrations: [] }, commandSrc)
            .some((f) => /ALFRED_CODE_SWITCH has a `seed` that is not true or false/.test(f)), `seed ${JSON.stringify(bad)} passed`);
    const asked = rows(false).map((r) => (r.key === 'ALFRED_CODE_SWITCH' ? { ...r, ask: true } : r));
    assert.ok(lintEnvironmentCatalog({ env: asked }, seedSrc, { migrations: [] }, commandSrc)
        .some((f) => /ALFRED_CODE_SWITCH is never written \(seed: false\), so it cannot be asked/.test(f)));
});

// M31 (check 54): the bare registration spelling of a server the stack RENAMED or RETIRED resolves to nothing too,
// and the check built its pattern from today's names only - the old serena spelling passed it. The fixture lines below
// carry the marker the check skips, which is what a deliberate old spelling in a test does.
test('M31 check 54 flags a renamed or retired server\'s bare spelling, and skips a marked fixture line', () => {
    for (const text of ['x mcp__serena__find_symbol y\n', 'mcp__context7__query-docs\n', 'mcp__playwright__browser_navigate\n', // mcp-fixture
        'mcp__playwright-chrome__browser_snapshot\n', 'mcp__sentry__find_issues\n', 'mcp__alfred-navigation__find_symbol\n']) // mcp-fixture
    {
        const hit = lintMcpToolNames({ files: [{ file: 'stack/agents/a.md', text }] });
        assert.strictEqual(hit.length, 1, `${text.trim()}: ${JSON.stringify(hit)}`);
        assert.match((hit[0] ?? ''), /stack\/agents\/a\.md:1 /);
    }
    assert.deepStrictEqual(lintMcpToolNames({ files: [{ file: 'scripts/t.test.js', text: 'mcp__serena__find_symbol // mcp-fixture\n' }] }), [], 'a marked fixture line passes'); // mcp-fixture
    assert.deepStrictEqual(lintMcpToolNames(), [], 'the live tree carries none');
});

// The 2026-12-10 lift (check 54): serena's navigation tools in the bare spelling pass on the `tools:` line of a stack seat
// and nowhere else; every other bare serena tool, and the same tool on any other line or file, still fails.
test('check 54 lets a stack seat\'s tools: line name serena\'s navigation tools, and nothing else', () => {
    const held = navigationGrants().join(', ');
    const front = (text: string): string => `---\nname: a\n${text}---\nbody\n`;
    const hits = (file: string, text: string): number => lintMcpToolNames({ files: [{ file, text: front(text) }] }).length;
    assert.strictEqual(hits('stack/agents/a.md', `tools: LSP, ${held}, Read\n`), 0, 'the three on the tools: line');
    assert.strictEqual(hits('stack/agents/a.md', `tools: LSP, ${held}, ${SERENA}rename_symbol\n`), 1, 'an edit tool beside them');
    assert.strictEqual(hits('stack/agents/a.md', `tools: LSP, ${SERENA}find_symbol_by_name\n`), 1, 'a longer name is not the grant');
    assert.strictEqual(hits('stack/agents/a.md', `tools: LSP, ${SERENA}*\n`), 1, 'the wildcard');
    assert.strictEqual(hits('stack/agents/a.md', `disallowedTools: ${held}\n`), 1, 'the removal line');
    const rawHits = (file: string, text: string): number => lintMcpToolNames({ files: [{ file, text }] }).length;
    assert.strictEqual(hits('stack/agents/a.md', `Call ${held}.\n`), 1, 'a body line of a seat');
    assert.strictEqual(hits('stack/agents/a.md', ` tools: ${held}\n`), 1, 'an indented line is no frontmatter key');
    assert.strictEqual(hits('stack/skills/x/SKILL.md', `tools: ${held}\n`), 1, 'a skill');
    assert.strictEqual(hits('scripts/t.test.mts', `tools: ${held}\n`), 1, 'a script');
    assert.strictEqual(hits('stack/agents/sub/a.md', `tools: ${held}\n`), 1, 'not directly under stack/agents');
    // the exception is the frontmatter line alone: a `tools:` line in a seat's body, or in a file with no frontmatter, fails
    const [one = ''] = navigationGrants();
    assert.strictEqual(rawHits('stack/agents/a.md', `---\nname: a\ntools: LSP, Read\n---\nExample:\n\ntools: ${one}\n`), 1, 'a tools: line in the body');
    assert.strictEqual(rawHits('stack/agents/a.md', `tools: ${one}\n`), 1, 'no frontmatter at all');
    assert.strictEqual(rawHits('stack/agents/a.md', `---\nname: a\ntools: LSP, ${one}\n`), 1, 'a frontmatter never closed');
    assert.strictEqual(rawHits('stack/agents/a.md', `---\nname: a\ntools: LSP, ${one}\n---\nbody\n`), 0, 'the frontmatter line passes');
    // only a token that EQUALS a grant name is dropped
    assert.strictEqual(rawHits('stack/agents/a.md', `---\ntools: LSP, ${one}*\n---\n`), 1, 'a wildcard on a grant name');
    assert.strictEqual(rawHits('stack/agents/a.md', `---\ntools: LSP, ${one}_x\n---\n`), 1, 'a longer name');
    assert.strictEqual(rawHits('stack/agents/a.md', `---\ntools: LSP, 'x ${one}'\n---\n`), 1, 'a name inside a longer token');
});

// M35 (check 59): through 2.2.0 the renamed MCP ids were LISTED as aliases and the seats granted their old spellings, on
// a `tools:` / `disallowedTools:` line only; 2.2.1 unlisted them, so the live run passes no alias. The `aliases` input
// keeps the rule: a listed alias passes on a seat's grant line, and nowhere else.
test('M35 check 59 lets a seat\'s grant line name a listed alias, and nothing else', () => {
    const entries = [{ name: 'alfred-navigation', mcpServers: { 'alfred-navigation': {} } }];
    const aliases = [{ name: 'serena', mcpServers: { serena: {} } }];
    const grant = 'tools: mcp__plugin_alfred-navigation_alfred-navigation__find_symbol, mcp__plugin_serena_serena__find_symbol\n'; // mcp-fixture
    assert.deepStrictEqual(lintStaleMcpToolNames({ entries, aliases, files: [{ file: 'stack/agents/a.md', text: grant }] }), []);
    assert.strictEqual(lintStaleMcpToolNames({ entries, aliases, files: [{ file: 'stack/agents/a.md', text: 'Call `mcp__plugin_serena_serena__find_symbol`.\n' }] }).length, 1, 'a body line'); // mcp-fixture
    assert.strictEqual(lintStaleMcpToolNames({ entries, aliases, files: [{ file: 'stack/skills/x/SKILL.md', text: grant }] }).length, 1, 'a skill'); // mcp-fixture
    assert.strictEqual(lintStaleMcpToolNames({ entries, aliases: [], files: [{ file: 'stack/agents/a.md', text: grant }] }).length, 1, 'an id no alias lists');
});

// Check 67 (2026-10-24, spec N8): the stack ships no MCP server, so no shipped skill, rule, seat or command body names a
// concrete MCP tool spelling or a server id the stack retired with its servers. A placeholder (`mcp__<server>__<tool>`,
// `mcp__plugin_<server>_<server>__*`, a connector's own `mcp__*`) names none; the rule file `alfred-navigation.md` and a
// data folder (`.alfred-memory/`) are no server; update-history.md is the release record, naming what each release
// changed; a deliberate example carries `mcp-fixture` in a comment. Check 62 (a tool at its pin) is gone: with no
// shipped server every concrete plugin spelling is already check 59's finding.
test('check 67 flags an MCP tool spelling or a retired server id in a shipped body, and the live tree carries none', () => {
    const names = ['alfred-memory', 'alfred-navigation', 'chrome-control'];
    const hits = (file: string, text: string): string[] => lintServerFreeBodies({ names, files: [{ file, text }] });
    assert.strictEqual(hits('stack/skills/x/SKILL.md', 'Call `mcp__github__create_issue`.\n').length, 1, 'a concrete bare spelling'); // mcp-fixture
    assert.strictEqual(hits('stack/agents/a.md', 'x\nuse mcp__plugin_foo_foo__bar\n').length, 1, 'a concrete plugin spelling'); // mcp-fixture
    assert.match((hits('stack/rules/r.md', 'the alfred-memory server\n')[0] ?? ''), /stack\/rules\/r\.md:1 .*alfred-memory/, 'a retired server id');
    assert.strictEqual(hits('setup-plugin/commands/c.md', 'chrome-control drives a browser\n').length, 1, 'a command body');
    for (const text of ['per `.claude/rules/alfred-navigation.md`\n', 'the folders `.alfred-memory/` stay\n', 'a `<engine>-control/` folder\n',
        'its `mcp__plugin_<server>_<server>__<tool>` spelling, or `mcp__<server>__<tool>`\n', 'that connector\'s own `mcp__*` tools\n',
        'matched by `^mcp__.+__App$`\n', 'the alfred-memory server <!-- mcp-fixture -->\n'])
        assert.deepStrictEqual(hits('stack/skills/x/SKILL.md', text), [], text.trim());
    assert.deepStrictEqual(hits('stack/skills/x/scripts/t.json', 'mcp__plugin_foo_foo__bar alfred-memory\n'), [], 'only .md bodies are read'); // mcp-fixture
    assert.deepStrictEqual(hits('setup-plugin/references/update-history.md', 'alfred-memory left\n'), [], 'the release record names what left');
    assert.deepStrictEqual(lintServerFreeBodies(), [], 'no shipped body names one');
});

// The 2026-12-10 lift (check 67): the frontmatter `tools:` line of a seat is a grant, not body prose - it may name serena's
// navigation tools; the seat's body, a skill, a rule and a command still fail on the same names.
test('check 67 lets a seat\'s tools: line name serena\'s navigation tools, and still fails any body line', () => {
    const held = navigationGrants().join(', ');
    const hits = (file: string, text: string): number => lintServerFreeBodies({ names: ['alfred-memory'], files: [{ file, text }] }).length;
    assert.strictEqual(hits('stack/agents/a.md', `---\ntools: LSP, ${held}, Read\n---\nbody\n`), 0, 'the tools: line');
    assert.strictEqual(hits('stack/agents/a.md', `---\ntools: LSP, ${held}, ${SERENA}rename_symbol\n---\n`), 1, 'another serena tool on it');
    assert.strictEqual(hits('stack/agents/a.md', `---\ntools: LSP\n---\nCall ${SERENA}find_symbol first.\n`), 1, 'the body of a seat');
    assert.strictEqual(hits('stack/agents/a.md', `---\ndisallowedTools: ${held}\n---\n`), 1, 'the removal line');
    assert.strictEqual(hits('stack/skills/x/SKILL.md', `tools: ${held}\n`), 1, 'a skill');
    assert.strictEqual(hits('stack/rules/r.md', `tools: ${held}\n`), 1, 'a rule');
    const [one = ''] = navigationGrants();
    assert.strictEqual(hits('stack/agents/a.md', `---\nname: a\ntools: LSP, Read\n---\nExample:\n\ntools: ${one}\n`), 1, 'a tools: line in the body of a seat');
    assert.strictEqual(hits('stack/agents/a.md', `---\ntools: LSP, ${one}*\n---\n`), 1, 'a wildcard on a grant name');
    assert.strictEqual(hits('setup-plugin/commands/c.md', `tools: ${held}\n`), 1, 'a command');
});

// Check 59. A renamed MCP server leaves its old plugin spelling behind in every `tools:` allowlist and
// `ToolSearch select:` line - a spelling check 54 cannot see, since it only bans the BARE form. The
// stale spellings below are fixtures, so each line carries the marker the check skips.
test('lintStaleMcpToolNames flags a plugin tool spelling no shipped server answers, and the live tree carries none', () => {
    const entries = [
        { name: 'alfred-memory', mcpServers: { 'alfred-memory': {} } },
        { name: 'chrome-control', mcpServers: { 'chrome-control': {} } },
    ];
    const clean = 'tools: mcp__plugin_alfred-memory_alfred-memory__memory_store, mcp__plugin_chrome-control_chrome-control__browser_navigate\n'; // mcp-fixture
    assert.deepStrictEqual(lintStaleMcpToolNames({ entries, files: [{ file: 'stack/agents/a.md', text: clean }] }), [], 'shipped spellings pass');
    const stale = 'line one\ntools: mcp__plugin_gone_gone__find_symbol\n'; // mcp-fixture
    const hit = lintStaleMcpToolNames({ entries, files: [{ file: 'stack/agents/b.md', text: stale }] });
    assert.strictEqual(hit.length, 1, 'one stale spelling, one finding');
    assert.match((hit[0] ?? ''), /stack\/agents\/b\.md:2 .*mcp__plugin_gone_gone__.*'gone'/, 'the finding names file:line, the spelling and the plugin'); // mcp-fixture
    const wrongServer = 'mcp__plugin_alfred-memory_other__x\n'; // mcp-fixture
    assert.match((lintStaleMcpToolNames({ entries, files: [{ file: 'meta/x.json', text: wrongServer }] })[0] ?? ''), /'alfred-memory' carries no server 'other'/, 'a server the plugin does not declare');
    const marked = 'mcp__plugin_gone_gone__x // mcp-fixture\n'; // mcp-fixture
    assert.deepStrictEqual(lintStaleMcpToolNames({ entries, files: [{ file: 'scripts/t.test.js', text: marked }] }), [], 'a marked fixture line passes');
    assert.deepStrictEqual(lintStaleMcpToolNames(), [], 'no stale plugin tool spelling under stack/, setup-plugin/, meta/ or scripts/');
});

// Check 60. The inventory page is ONE inline script building every table; a string that does not parse
// (an unescaped double quote in a row) leaves the page blank in the browser, and no other check reads
// the script as code. The check runs `node --check` over each inline script and names the page line.
test('lintPageScripts flags an inline page script node --check refuses, and the live inventory page parses', () => {
    const page = (body: string): string => `<!doctype html>\n<html><body>\n<p>x</p>\n<script>\n${body}\n</script>\n<script src="https://cdn.example.invalid/x.js"></script>\n</body></html>\n`;
    assert.deepStrictEqual(lintPageScripts({ file: 'docs/p.html', html: page('const rows = [\n  ["a", "fine"],\n];') }), [], 'a script that parses passes');
    const broken = lintPageScripts({ file: 'docs/p.html', html: page('const rows = [\n  ["a", "says "quoted" words"],\n];') });
    assert.strictEqual(broken.length, 1, broken.join('\n'));
    assert.match((broken[0] ?? ''), /docs\/p\.html:6 .*node --check.*SyntaxError/, 'the finding names the page line, the tool and the error');
    assert.deepStrictEqual(lintPageScripts({ file: 'docs/p.html', html: '<html><body>no script</body></html>' }), [], 'no inline script, nothing to check');
    // R139: a raw `<word>` in a row string is an element the browser drops; the escaped form is text and passes
    const raw = lintPageScripts({ file: 'docs/p.html', html: page('const rows = [\n  ["h", "under <data root>/state and <id>"],\n];') });
    assert.strictEqual(raw.length, 2, raw.join('\n'));
    assert.match((raw[0] ?? ''), /docs\/p\.html:6 .*`<data root>`.*&lt;data root&gt;/, 'the finding names the line, the token and its escape');
    assert.deepStrictEqual(lintPageScripts({ file: 'docs/p.html', html: page('const rows = [\n  ["h", "under &lt;data root&gt;/state, <code>x</code> and <a href=\\"y\\">z</a>"],\n];') }), [], 'escaped placeholders and real tags pass');
    assert.deepStrictEqual(lintPageScripts(), [], 'docs/alfred-code.html: its script parses');
});

// Pilot 2 (2026-09-27): the dispatcher's agent listing carried 13.5k chars of descriptions for 30 seats
// in every session's first call. A description is the 'Use when...' sentence plus its 'Do NOT use' clause;
// anything longer belongs in the agent's own body, which only a dispatched seat pays for.
test('an agent description is capped at 300 chars', () =>
{
    assert.deepStrictEqual(lintAgentDescription('agents/a.md', 'x'.repeat(299)), [], 'one under');
    assert.deepStrictEqual(lintAgentDescription('agents/a.md', 'x'.repeat(300)), [], 'at the cap');
    const over = lintAgentDescription('agents/a.md', 'x'.repeat(301));
    assert.strictEqual(over.length, 1, 'one over');
    assert.match((over[0] ?? ''), /agents\/a\.md description is 301 chars \(> 300\)/);
    assert.deepStrictEqual(lintAgentDescription('agents/a.md', undefined), [], 'no description is check 1\'s finding, not this one');
});

// 2.1.5 M55: the 300-char shape is a 'Use when...' sentence plus its 'Do NOT use' clause, the rest in ONE
// `## Scope` section - code-style-analyzer had no clause, test-coverage-analyzer two Scope headings,
// dotnet-test-failure-resolver none.
test('an agent keeps the 15b shape: a Do NOT use / Not for clause and exactly one ## Scope', () =>
{
    const scope = '## Scope\n\nUse when x.\n\n## Conventions\n- y\n';
    assert.deepStrictEqual(lintAgentShape('agents/a.md', 'Use when x. Do NOT use for y.', scope), [], 'the shape');
    assert.deepStrictEqual(lintAgentShape('agents/a.md', 'Use when x. Not for y.', scope), [], "'Not for' is the other form");
    const noClause = lintAgentShape('agents/a.md', 'Use when x; the capture is its caller.', scope);
    assert.strictEqual(noClause.length, 1);
    assert.match((noClause[0] ?? ''), /agents\/a\.md description has no 'Do NOT use' or 'Not for' clause/);
    const none = lintAgentShape('agents/a.md', 'Use when x. Do NOT use for y.', '## Conventions\n- y\n');
    assert.match((none[0] ?? ''), /agents\/a\.md has 0 '## Scope' sections \(want exactly 1\)/);
    const two = lintAgentShape('agents/a.md', 'Use when x. Do NOT use for y.', `${scope}\n## Scope\n- inputs\n`);
    assert.match((two[0] ?? ''), /has 2 '## Scope' sections/);
    assert.deepStrictEqual(lintAgentShape('agents/a.md', 'Use when x. Do NOT use for y.', '### Scope\n## Scope notes\n'), [
        "agents/a.md has 0 '## Scope' sections (want exactly 1) - the 'Use when...' paragraph and what the 300-char description left out live there",
    ], 'only an exact H2 counts');
    assert.deepStrictEqual(lintAgentShape('agents/a.md', undefined, scope), [], 'no description is check 1\'s finding');
});

// 2.1.5 M57: the inventory page showed architecture-analyzer as 'sonnet · low' for two weeks after its
// frontmatter moved to medium - nothing compared the page's pin badges with the seats.
test('the inventory page shows every seat at its frontmatter pin', () =>
{
    const pins = new Map([['a-seat', { model: 'sonnet', effort: 'medium' }], ['b-seat', { model: 'opus', effort: 'xhigh' }]]);
    const badge = (seat: string, model: string, text: string): string => `<span class="agent x">${seat}<span class="role">r</span><span class="mdl ${model}">${text}</span></span>`;
    const row = (seat: string, pinned: string): string => `["${seat}", "subagent", "k", "home", "url", "Does a thing. Pinned ${pinned}. More."],`;
    const good = [badge('a-seat', 'sonnet', 'sonnet · medium'), badge('b-seat', 'opus', 'opus · xhigh'), row('a-seat', 'sonnet/medium')].join('\n');
    assert.deepStrictEqual(lintHtmlSeatPins(good, pins), []);
    const stale = lintHtmlSeatPins([badge('a-seat', 'sonnet', 'sonnet · low'), badge('b-seat', 'opus', 'opus · xhigh')].join('\n'), pins);
    assert.strictEqual(stale.length, 1);
    assert.match((stale[0] ?? ''), /badge for 'a-seat' reads 'sonnet · low' but its frontmatter pins sonnet · medium/);
    assert.match((lintHtmlSeatPins(badge('b-seat', 'sonnet', 'opus · xhigh'), pins)[0] ?? ''), /class 'mdl sonnet'/, 'the tier class follows the model');
    assert.match((lintHtmlSeatPins(row('a-seat', 'sonnet/low'), pins)[0] ?? ''), /row for 'a-seat' says 'Pinned sonnet\/low' but its frontmatter pins sonnet\/medium/);
    assert.match((lintHtmlSeatPins(badge('ghost', 'sonnet', 'sonnet · low'), pins)[0] ?? ''), /names 'ghost', which is no seat/);
    assert.deepStrictEqual(lintHtmlSeatPins(), [], 'docs/alfred-code.html: every badge and row at its pin');
});

// 2.1.6 M59: a seat's turn cap is frontmatter too, so the row that states the pin states the cap, and 60b holds
// both ways - a cap the row does not show, a row cap the frontmatter does not set, and a changed number.
test('the inventory row states a seat\'s maxTurns cap exactly when the frontmatter sets one', () =>
{
    const pins = new Map([['a-seat', { model: 'sonnet', effort: 'medium', maxTurns: 250 }], ['b-seat', { model: 'opus', effort: 'xhigh' }]]);
    const row = (seat: string, pinned: string): string => `["${seat}", "subagent", "k", "home", "url", "Does a thing. Pinned ${pinned}. More."],`;
    assert.deepStrictEqual(lintHtmlSeatPins([row('a-seat', 'sonnet/medium, max 250 turns'), row('b-seat', 'opus/xhigh')].join('\n'), pins), []);
    assert.match((lintHtmlSeatPins(row('a-seat', 'sonnet/medium'), pins)[0] ?? ''), /row for 'a-seat' shows no turn cap but its frontmatter sets maxTurns: 250/);
    assert.match((lintHtmlSeatPins(row('a-seat', 'sonnet/medium, max 200 turns'), pins)[0] ?? ''), /row for 'a-seat' says 'max 200 turns' but its frontmatter sets maxTurns: 250/);
    assert.match((lintHtmlSeatPins(row('b-seat', 'opus/xhigh, max 100 turns'), pins)[0] ?? ''), /row for 'b-seat' says 'max 100 turns' but its frontmatter sets no maxTurns/);
});

// 2.1.6 M59 (AG M15's check): a seat with a `## Loop` section runs until a gate turns green, so its prose bound
// ('5 cycles', '3 attempts') gets a runaway backstop the runtime enforces - a positive integer maxTurns.
test('a loop seat carries a positive integer maxTurns (15d)', () =>
{
    const loop = '## Scope\n\nx\n\n## Loop (bounded)\n1. build\n';
    assert.deepStrictEqual(lintAgentTurnCap('agents/a.md', { maxTurns: 250 }, loop), [], 'a loop seat with its cap');
    assert.deepStrictEqual(lintAgentTurnCap('agents/a.md', {}, '## Scope\n\nx\n## Method (bounded)\n'), [], 'no Loop section, no cap needed');
    assert.deepStrictEqual(lintAgentTurnCap('agents/a.md', { maxTurns: 100 }, '## Scope\n'), [], 'a cap on a seat with no loop is allowed');
    const missing = lintAgentTurnCap('agents/a.md', {}, loop);
    assert.strictEqual(missing.length, 1);
    assert.match((missing[0] ?? ''), /agents\/a\.md has a '## Loop' section but no maxTurns/);
    for (const bad of [0, -5, 12.5, '250', null])
        assert.match((lintAgentTurnCap('agents/a.md', { maxTurns: bad }, loop)[0] ?? ''), /agents\/a\.md maxTurns must be a positive integer/, String(bad));
    assert.deepStrictEqual(lintAgentTurnCap('agents/a.md', {}, '### Loop\n## Loop notes\n'), [], 'only an exact `## Loop` H2 counts');
});

// 2.1.2 (live check F3, 2026-09-29): a 200K-window session logged 'Skill listing over budget: 39 skills,
// 19901 chars > 8000' - the listing budget is 1% of the context window, so Claude Code dropped the
// descriptions that carry the trigger words. A skill description (plus any `when_to_use`, which the listing
// appends to it) is capped at 160 chars; the rest lives in the skill body.
test('a skill description plus its when_to_use is capped at 160 chars', () =>
{
    assert.strictEqual(SKILL_DESC_LIMIT, 160);
    assert.deepStrictEqual(lintSkillDescription('skills/a/SKILL.md', 'x'.repeat(159)), [], 'one under');
    assert.deepStrictEqual(lintSkillDescription('skills/a/SKILL.md', 'x'.repeat(160)), [], 'at the cap');
    const over = lintSkillDescription('skills/a/SKILL.md', 'x'.repeat(161));
    assert.strictEqual(over.length, 1, 'one over');
    assert.match((over[0] ?? ''), /skills\/a\/SKILL\.md description is 161 chars \(> 160\)/);
    assert.match((over[0] ?? ''), /## When to use/, 'the finding says where the rest goes');
    assert.deepStrictEqual(lintSkillDescription('skills/a/SKILL.md', 'x'.repeat(100), 'y'.repeat(60)), [], 'description + when_to_use at the cap');
    const both = lintSkillDescription('skills/a/SKILL.md', 'x'.repeat(100), 'y'.repeat(61));
    assert.strictEqual(both.length, 1, 'the listing appends when_to_use, so the pair is what is capped');
    assert.match((both[0] ?? ''), /description \+ when_to_use is 161 chars \(> 160\)/);
    assert.deepStrictEqual(lintSkillDescription('skills/a/SKILL.md', undefined), [], 'no description is check 1\'s finding, not this one');
});

// Review A, M7: the 300-char cut dropped the seat to use instead from three 'Do NOT use' clauses; where the cap has
// room, the alternative is named.
test('a capped agent description still names the seat to use instead', () =>
{
    const desc = (seat: string): string =>
    {
        const fm = /^---\n([\s\S]*?)\n---/.exec(fs.readFileSync(path.join(import.meta.dirname, '..', 'stack', 'agents', `${seat}.md`), 'utf8'));
        assert.ok(fm, `${seat}: no frontmatter`);
        const meta = yaml.load(fm[1] ?? '');
        assert.ok(typeof meta === 'object' && meta !== null && 'description' in meta, `${seat}: no description`);
        return String(meta.description);
    };
    for (const [seat, alternative] of ([
        ['console-solution-designer', 'windows-service-solution-designer'],
        ['devops-solution-designer', 'issue-diagnoser-ci'],
        ['data-implementer', "the app stack's implementer"], // audit 2026-10-14 AG03: any app stack's, never aspnet-implementer alone
    ] satisfies [string, string][]))
    {
        const description = desc(seat);
        assert.ok(description.slice(description.indexOf('Do NOT use')).includes(alternative), `${seat}: its Do NOT use clause names ${alternative}`);
        assert.ok(description.length <= 300, `${seat}: ${description.length} chars`);
    }
});

// Check 19 holds BOTH non-default invocation states of the HTML house rows to their frontmatter: "manual" =
// disable-model-invocation, "model-only" = user-invocable false (2.1.6 M128 part 3 - review-216-ab MINOR 3: the
// legend had no word for a skill with no / entry).
test('check 19: the house rows\' "manual" and "model-only" flags match the frontmatter, both ways', () => {
    const skills = { manual: new Set(['task-solve']), modelOnly: new Set(['typescript']) };
    assert.deepStrictEqual(lintInvocationFlags(skills, { houseManual: new Set(['task-solve']), houseModelOnly: new Set(['typescript']) }), []);
    const missing = lintInvocationFlags(skills, { houseManual: new Set(['task-solve']), houseModelOnly: new Set() });
    assert.strictEqual(missing.length, 1);
    assert.match((missing[0] ?? ''), /'typescript' misses the "model-only" invocation flag \(its SKILL\.md sets user-invocable: false\)/);
    const stale = lintInvocationFlags(skills, { houseManual: new Set(['task-solve']), houseModelOnly: new Set(['typescript', 'npm']) });
    assert.strictEqual(stale.length, 1);
    assert.match((stale[0] ?? ''), /marks 'npm' model-only but its SKILL\.md does not set user-invocable: false/);
    assert.strictEqual(lintInvocationFlags(skills, { houseManual: new Set(), houseModelOnly: new Set(['typescript']) }).length, 1, 'the manual half still holds');
});

test('check 19: the live HTML legend names the model-only state and every flagged skill\'s row carries it', () => {
    const html = fs.readFileSync(path.join(import.meta.dirname, '..', 'docs', 'alfred-code.html'), 'utf8');
    assert.match(html, /model-only = fires on its description, no \/-command \(user-invocable: false\)/);
    const house = ((html.split('const house = {')[1] ?? '').split('};')[0] ?? '');
    const flagged = [...house.matchAll(/\["([a-z0-9-]+)",[^\n]*"model-only"\]/g)].map((m) => m[1]).sort();
    // the rows follow the SKILL.md frontmatter (audit 2026-10-30 SKD-14 / S16 grew the set past the first four)
    const skillsDir = path.join(import.meta.dirname, '..', 'stack', 'skills');
    const fromSkills = fs.readdirSync(skillsDir).filter((d) => fs.existsSync(path.join(skillsDir, d, 'SKILL.md')))
        .filter((d) => /^user-invocable:\s*false\s*$/m.test((/^---\n([\s\S]*?)\n---/.exec(fs.readFileSync(path.join(skillsDir, d, 'SKILL.md'), 'utf8')) || [])[1] || '')).sort();
    assert.deepStrictEqual(flagged, fromSkills);
    // + the four rule-forced or preloaded habits (audit 2026-10-30 SKC-24, the user's ruling on menu visibility).
    for (const name of ['dotnet-winforms', 'dotnet-wpf', 'habits-code-comments', 'habits-done-gate', 'habits-root-cause', 'habits-test-first', 'javascript', 'typescript']) assert.ok(flagged.includes(name), `${name} stays model-only`);
});

// 2.8.0 moved the hooks' state and ledgers into the data root and the flow docs under work/ and quality/
// (stack/hooks/layout.mts LAYOUT_MOVES). A text naming an old home sends the model to a folder the update emptied.
test('check 65 flags <docs-path>/flow/APPROVAL in a skill and passes state/approvals/APPROVAL', () => {
    const of = (file: string, text: string): string[] => lintOldLocations([{ file, text }]);
    const hit = of('stack/skills/x/SKILL.md', 'intro\nwrite `<docs-path>/flow/APPROVAL` first\n');
    assert.strictEqual(hit.length, 1, 'one line, one finding');
    assert.match((hit[0] ?? ''), /^stack\/skills\/x\/SKILL\.md:2 names the moved location <docs-path>\/flow - use <data root>\/state\/approvals or <data root>\/state\/sessions \(stack\/hooks\/layout\.mts LAYOUT_MOVES\)$/);
    assert.deepStrictEqual(of('stack/skills/x/SKILL.md', 'write `<data root>/state/approvals/APPROVAL` first\n'), [], 'the new home passes');
    assert.match((of('stack/rules/r.md', 'the plan at `<docs-path>/plans/x.md`\n')[0] ?? ''), /<docs-path>\/plans - use <docs-path>\/work\/plans /);
    assert.match((of('setup-plugin/references/r.md', 'see .alfred/docs/hook-blocks/s.jsonl\n')[0] ?? ''), /\.alfred\/docs\/hook-blocks - use <data root>\/statistics\/hook-blocks /);
    assert.match((of('stack/agents/a.md', 'append to <docs-path>/docs-log.jsonl\n')[0] ?? ''), /use <data root>\/statistics\/docs-log\.jsonl /);
    assert.match((of('stack/skills/x/SKILL.md', 'the <docs>/related-context/ drop-box\n')[0] ?? ''), /use <docs-path>\/work\/cross-project-tasks /);
    assert.strictEqual(of('docs/alfred-code.html', 'writes the &lt;docs-path&gt;/flow/SECRET-READ-ALLOW receipt\n').length, 1, 'the page spells the placeholder as entities');
    assert.strictEqual(of('stack/hooks/h.js', "const d = path.resolve(root, docsRootEnv(), 'hook-blocks');\n").length, 1, 'a hook writing the old home is a finding');
    assert.strictEqual(of('stack/hooks/h.js', "const d = path.resolve(R, '.alfred/docs', 'flow', 'APPROVAL');\n").length, 1, 'the default root spelled out too');
    assert.deepStrictEqual(of('stack/skills/x/SKILL.md', 'the <docs-path>/work/plans/ folder and <docs-path>/quality/loops/\n'), [], 'a new home that ends in an old name passes');
    assert.deepStrictEqual(of('stack/skills/x/SKILL.md', 'a <docs-path>/plansmith/ folder\n'), [], 'a longer name is not the old folder');

    // capture-quality (2026-10-29): both coverage homes move to quality/, a rename row naming what it renames.
    const renamed = 'use <docs-path>/quality (COVERAGE.md -> COVERAGE-QUALITY.md, raw/ -> coverage-raw/) (stack/hooks/layout.mts LAYOUT_MOVES)';
    assert.strictEqual(of('stack/skills/x/SKILL.md', 'reads <docs-path>/quality/test-coverage/raw/dotnet\n')[0], `stack/skills/x/SKILL.md:1 names the moved location <docs-path>/quality/test-coverage - ${renamed}`);
    assert.strictEqual(of('stack/agents/a.md', 'the <docs-path>/test-coverage/ folder\n')[0], `stack/agents/a.md:1 names the moved location <docs-path>/test-coverage - ${renamed}`);
    assert.deepStrictEqual(of('stack/skills/x/SKILL.md', 'writes <docs-path>/quality/COVERAGE-QUALITY.md and <docs-path>/quality/coverage-raw/\n'), [], 'the new home passes');
});

// Final fix wave M8: the exemption named every present and future scripts/install/docs-*.mts file; it names the four that hold the old homes now.
test('check 65 exempts the four installer docs files that name the old homes and no other docs-*.mts', () => {
    const text = "const d = path.resolve(root, docsRootEnv(), 'hook-blocks');\n";
    for (const name of ['docs', 'docs-preferences', 'docs-architecture', 'docs-domains', 'docs-root']) {
        assert.deepStrictEqual(lintOldLocations([{ file: `scripts/install/${name}.mts`, text }]), [], `${name}.mts is exempt`);
    }
    for (const name of ['docs-extra', 'docs-layout', 'docs-plans']) {
        assert.strictEqual(lintOldLocations([{ file: `scripts/install/${name}.mts`, text }]).length, 1, `${name}.mts is judged`);
    }
});

test('lint 65 flags the old map home with its renames', () => {
    const hit = lintOldLocations([{ file: 'stack/skills/x/SKILL.md', text: 'read `<docs-path>/architecture/ARCHITECTURE.md` first\n' }]);
    assert.deepStrictEqual(hit, ['stack/skills/x/SKILL.md:1 names the moved location <docs-path>/architecture - use <docs-path>/awareness (ARCHITECTURE.md -> ARCHITECTURE-AWARENESS.md, ORIENTATION.md -> ARCHITECTURE-ORIENTATION-AWARENESS.md, BRANCH-DELTA.md -> BRANCH-DELTA.md, references/ -> references/, history/ -> history/) (stack/hooks/layout.mts LAYOUT_MOVES)']);
    assert.deepStrictEqual(lintOldLocations([{ file: 'stack/skills/x/SKILL.md', text: 'read `<docs-path>/awareness/ARCHITECTURE-AWARENESS.md` and <docs-path>/architecture-quality/\n' }]), [], 'the new home and a longer name pass');
});

test('check 65 passes layout.mts, the migration code, the tests, the history and a hook\'s skew-window read', () => {
    const of = (file: string, text: string): string[] => lintOldLocations([{ file, text }]);
    const old = "path.resolve(root, docsRootEnv(), 'flow', 'APPROVAL') and <docs-path>/plans/\n";
    for (const file of ['stack/hooks/layout.mts', 'scripts/install/docs.mts', 'scripts/x.test.js', 'setup-plugin/references/update-history.md', 'docs/plugin-migration-evidence.md', 'docs/superpowers/plans/p.md', 'docs/ecc-comparison-2026-09-20.md', 'scripts/fixtures/retired-rules.js'])
        assert.deepStrictEqual(of(file, old), [], `${file} is exempt`);
    assert.deepStrictEqual(of('stack/hooks/h.js', "const f = layout ? layout.findState(root, 'approvals', 'APPROVAL') : path.resolve(root, docsRootEnv(), 'flow', 'APPROVAL');\n"), [], 'the fallback of a layout.mts read is the skew window');
    assert.deepStrictEqual(of('stack/hooks/h.js', "const legacyDir = (root) => path.resolve(root, docsRootEnv(), 'history');\n"), [], 'a legacy-named read is the skew window');
    assert.deepStrictEqual(of('stack/hooks/h.js', "const dirs = [`${docsRel}/work/plans/`, `${docsRel}/plans/`]; // the pre-2.8.0 plans/ is still read\n"), [], 'a line that says pre-2.8.0 is the skew window');
    assert.deepStrictEqual(of('scripts/h.js', '// the rows (`<docs-path>/hook-blocks/` before 2.8.0)\n'), [], 'a line that says before 2.8.0 is history');
    assert.strictEqual(of('docs/guide.md', 'writes .alfred/docs/plans/x.md\n').length, 1, 'an undated doc is checked');
    assert.strictEqual(of('stack/skills/x/SKILL.md', 'the legacy <docs-path>/flow/APPROVAL\n').length, 1, 'markdown gets no skew-window pass');
});

test('check 74: a stray .variables string fails; ctx.cache.variables and the constants pass', () => {
    const of = (file: string, text: string) => lintOldVariablesName([{ file, text }]);
    assert.strictEqual(of('scripts/install/x.mts', "const f = '.variables';\n").length, 1);
    assert.strictEqual(of('scripts/install/x.mts', '// reads the .variables file\n').length, 1);
    assert.strictEqual(of('scripts/install/x.mts', 'const re = /^!\\/\\.variables$/m;\n').length, 1);
    assert.deepStrictEqual(of('scripts/collect-stores/context.mts', 'if (ctx.cache.variables) return;\n'), []);
    assert.deepStrictEqual(of('stack/hooks/layout-variables-json.mts', "export const OLD_VARIABLES_FILE = '.variables';\n"), []);
    assert.deepStrictEqual(of('scripts/install/stamp-ledger.mts', "const OLD_VARIABLES_LEDGER = '.variables';\n"), [], 'the standalone ledger label is exempt');
    assert.strictEqual(of('scripts/install/x.mts', "const bak = '.variables.bak';\n").length, 1, 'a backup literal outside its homes is judged');
    assert.deepStrictEqual(of('scripts/install/variables-convert.mts', "export const BACKUP_NAME = '.variables.bak';\n"), [], 'the backup constant is at home in variables-convert.mts');
    assert.deepStrictEqual(of('tests/x.test.mts', "'.variables'\n"), [], 'tests are out of scope');
    assert.deepStrictEqual(of('stack/skills/x/SKILL.md', '.variables\n'), [], 'docs are 74b');
    assert.strictEqual(of('setup-plugin/hooks/x.js', "const f = '.variables';\n").length, 1, 'hook scripts are in scope');
});

test('check 74: each exemption holds only in its home file and full line shape', () => {
    const of = (file: string, text: string) => lintOldVariablesName([{ file, text }]);
    const home = 'stack/hooks/layout-variables-json.mts';
    assert.deepStrictEqual(of(home, "export const OLD_VARIABLES_FILE = '.variables';\n"), []);
    assert.deepStrictEqual(of(home, "export const OLD_VARIABLES_LEDGER = '.variables';\n"), []);
    assert.deepStrictEqual(of('scripts/install/stamp-ledger.mts', "const OLD_VARIABLES_LEDGER = '.variables';\n"), []);
    const probes = [
        "const OLD_VARIABLES_FILE = '.variables';\n",
        "export const OLD_VARIABLES_FILE = '.variables';\n",
        "const { OLD_VARIABLES_FILE = '.variables' } = mod;\n",
        "OLD_VARIABLES_FILE == base ? x : path.join(d, '.variables')\n",
        "const OLD_VARIABLES_NAME = path.join(dir, '.variables');\n",
        "let OLD_VARIABLES_EXEMPT = '.variables';\n",
        "const OLD_VARIABLES_LEDGER = '.variables';\n",
    ];
    for (const line of probes) assert.strictEqual(of('scripts/install/x.mts', line).length, 1, `another file is judged: ${line.trim()}`);
    assert.strictEqual(of('scripts/install/stamp-ledger.mts', "const OLD_VARIABLES_FILE = '.variables';\n").length, 1, 'stamp-ledger holds the ledger label only');
    assert.strictEqual(of('scripts/install/stamp-ledger.mts', "const OLD_VARIABLES_LEDGER = '.variables'; x('.variables');\n").length, 1, 'the full line shape');
    assert.strictEqual(of(home, "export const OLD_VARIABLES_FILE == '.variables';\n").length, 1, 'a comparison is no definition');
    assert.strictEqual(of('scripts/install/x.mts', "const OLD_VARIABLES_NAME = /(^|[^\\w.])\\.variables\\b/;\n").length, 1, 'the own-pattern lines belong to constants-patterns.mts');
    assert.strictEqual(of('scripts/install/x.mts', "const bak = '.variables.bak';\n").length, 1, 'the backup literal is judged away from its homes');
    const entries = "export const ROOT_ENTRIES = Object.freeze(['docs', VARIABLES_FILE, OLD_VARIABLES_FILE, '.variables.bak', 'workspace.json', 'workspace', 'state', 'statistics', ...SECRET_FILES]);\n";
    assert.strictEqual(of('stack/mcp/data-root.mts', entries).length, 1, 'data-root.mts has no home exemption: it reads BACKUP_NAME');
    assert.deepStrictEqual(of('stack/mcp/data-root.mts', entries.replace("'.variables.bak'", 'BACKUP_NAME')), [], 'the constant, not the literal, stands there');
    assert.strictEqual(of('scripts/install/variables-convert.mts', "export const BACKUP_NAME = '.variables.bak'; const f = '.variables';\n").length, 1, 'the constant line shape is exact');
    assert.strictEqual(of('scripts/install/variables-convert.mts', "const other = '.variables.bak';\n").length, 1, 'any other backup line of the home file is judged');
});

test('check 74: a backup name hides nothing on a code line, and a comment line may name it', () => {
    const of = (text: string) => lintOldVariablesName([{ file: 'scripts/install/x.mts', text }]).length;
    // the hole: a stray old name beside a backup name, or one cut out of it
    assert.strictEqual(of("path.join(d,'.variables'); path.join(d,'.variables.bak')\n"), 1, 'the old name beside a backup name');
    assert.strictEqual(of("path.join(d,'.variables.bak'); path.join(d,'.variables')\n"), 1, 'the same, backup first');
    assert.strictEqual(of("'.variables.bak'.slice(0,-4)\n"), 1, 'the old name cut out of the backup name');
    // the false positives of the earlier cut check: a backup literal on a code line is judged as it stands - once, never twice
    assert.strictEqual(of('`${root}/.variables.bak`.replace(/x/, \'y\')\n'), 1, 'a replace on a backup template is one finding');
    assert.strictEqual(of("path.join(d,'.variables.bak').split(path.sep)\n"), 1, 'a split on a backup path is one finding');
    assert.strictEqual(of("path.join(d,'.variables.bak.1')\n"), 1, 'a numbered backup literal on a code line');
    // a comment line names the backup freely, and only the backup
    assert.strictEqual(of('// the update keeps .variables.bak and .variables.bak.1 beside the file\n'), 0, 'a backup-only comment');
    assert.strictEqual(of(' * the first of .variables.bak, .variables.bak.1 that does not exist\n'), 0, 'a backup-only block comment line');
    assert.strictEqual(of('// the update renames .variables to .variables.bak\n'), 1, 'a comment that also names the old file');
    assert.strictEqual(of("const f = 1; // keeps .variables.bak\n"), 1, 'a trailing comment on a code line is code');
    assert.strictEqual(of("class A { #bak = '.variables.bak'; }\n"), 1, 'a private field on a class line is code');
    assert.strictEqual(of("  #bak = '.variables.bak';\n"), 1, 'a line that opens with # is a private field in these file kinds, not a comment');
    assert.strictEqual(of('/* keeps .variables.bak */\n'), 0, 'a block comment opener is a comment');
    assert.strictEqual(of('  /** the .variables.bak name */\n'), 0, 'a doc comment opener is a comment');
});

test('check 74: its own two files hold no exemption - their source lints clean and any stray name there is judged', () => {
    for (const file of ['scripts/lint-skills/constants-patterns.mts', 'scripts/lint-skills/retired-variables.mts'])
    {
        const src = fs.readFileSync(path.join(import.meta.dirname, '..', file), 'utf8');
        assert.deepStrictEqual(lintOldVariablesName([{ file, text: src }]), [], `no line of ${file} spells the old name`);
    }
    const of = (text: string) => lintOldVariablesName([{ file: 'scripts/lint-skills/constants-patterns.mts', text }]).length;
    assert.strictEqual(of("const f = '.variables';\n"), 1, 'any line there is judged');
    assert.strictEqual(of("const OLD_VARIABLES_NAME = /x/; const f = '.variables';\n"), 1, 'a line that starts like an own line is judged');
    assert.strictEqual(of("const OLD_VARIABLES_BACKUP = /x/; const f = '.variables';\n"), 1);
    assert.strictEqual(of("const OLD_VARIABLES_EXEMPT = {}; const f = '.variables';\n"), 1);
});

test('check 74: no file is skipped - stack/hooks/secret-chain.mts is scanned like any other', () => {
    const of = (file: string) => lintOldVariablesName([{ file, text: "const f = '.variables';\n// reads the .variables file\n" }]).length;
    for (const file of ['stack/hooks/secret-chain.mts', 'stack/hooks/secret-chain-x.mts', 'stack/hooks/other.mts', 'scripts/secret-chain.mts'])
        assert.strictEqual(of(file), 2, `${file} is judged`);
});

test('check 74: the live tree is clean', () => {
    assert.deepStrictEqual(lintOldVariablesName(repoTextFiles()), []);
});

test('check 74: .mjs and .cjs files are in scope', () => {
    for (const ext of ['mjs', 'cjs'])
        assert.strictEqual(lintOldVariablesName([{ file: `scripts/x.${ext}`, text: "const f = '.variables';\n" }]).length, 1, ext);
});

test('check 74b: a doc naming .variables fails; the records and the history entry pass', () => {
    const of = (file: string, text: string) => lintOldVariablesDocs([{ file, text }]);
    const heading = "## after 3.28.0 - the stack's variables move to variables.json";
    const history = 'setup-plugin/references/update-history.md';
    assert.strictEqual(of('README.md', 'The file is `.alfred/.variables`.\n').length, 1, 'a README line');
    assert.match(of('README.md', 'ok\nThe file is .variables.\n')[0] ?? '', /^README\.md:2 /, 'the finding names the line');
    for (const file of ['docs/x.html', 'meta/x.json', 'scripts/x.sh', 'stack/skills/x/SKILL.md', '.claude/rules/x.md'])
        assert.strictEqual(of(file, 'reads .variables\n').length, 1, file);
    assert.deepStrictEqual(of('docs/x-evidence.md', 'reads .variables\n'), [], 'an evidence file is a Record');
    assert.deepStrictEqual(of('docs/workspace-layering-matrix.md', 'reads .variables\n'), [], 'the layering matrix is a Record');
    assert.strictEqual(of('docs/x-evidence.txt', 'reads .variables\n').length, 0, 'a .txt is out of scope');
    assert.strictEqual(of('docs/notes.md', 'reads .variables\n').length, 1, 'any other doc is judged');
    assert.strictEqual(of('xdocs/x-evidence.md', 'reads .variables\n').length, 1, 'the evidence pattern is anchored under docs/');
    assert.deepStrictEqual(of('docs/superpowers/specs/x.md', 'reads .variables\n'), [], 'superpowers files are machine-local');
    assert.deepStrictEqual(of('tests/x.md', 'reads .variables\n'), [], 'tests are out of scope');
    assert.deepStrictEqual(of('scripts/fixtures/command-scripts/older-install/stub.json', '".variables"\n'), [], 'an old-state fixture');
    assert.deepStrictEqual(of('scripts/fixtures/command-scripts/bodies/x.sh', 'cat .variables\n'), [], 'a frozen body is a Record');
    assert.strictEqual(of('scripts/fixtures/command-scripts/other/x.sh', 'cat .variables\n').length, 1, 'only the two named fixture folders pass');
    assert.deepStrictEqual(of('docs/x.md', 'see ctx.cache.variables and my.variables\n'), [], 'a member access is no file name');
    assert.strictEqual(of('docs/x.md', '(.variables) and "[.variables]"\n').length, 1, 'one finding per line');
    assert.strictEqual(of('docs/x.md', 'the .variablesfile\n').length, 0, 'word boundary');
    // the history: every line before the 3.29.0 heading is a Record, and the entry's own lines pass
    const both = "- A `.variables` left beside `variables.json` (an open session on the old hooks wrote it, or a teammate on 3.28.0 or";
    const mv = '- To go back to 3.28.0: `mv <data root>/.variables.bak <data root>/.variables`, then install 3.28.0.';
    const lead = "**The stack's per-project values now live in `<data root>/variables.json`, not in the old variables file (.variables).**";
    const backup = '  then renames the old file to `.variables.bak`. It never removes the backup. Comment lines cannot move into JSON: the';
    assert.deepStrictEqual(of(history, `## in 3.0.0\nvalues move to .variables\n\n${heading}\n\n${lead}\n${backup}\n${both}\n${mv}\n`), [], 'the four own line shapes');
    assert.strictEqual(of(history, `## in 3.0.0\nok\n\n${heading}\n\nfine\n\n## after 3.29.0 - later\nreads .variables\n`).length, 1, 'a later entry is judged');
    assert.match(of(history, `${heading}\nx\n\n## after 3.29.0 - later\nok\nreads .variables\n`)[0] ?? '', /:6 /, 'the finding sits on the later line');
    assert.strictEqual(of(history, 'values move to .variables\n').length, 1, 'with no 3.29.0 heading nothing is exempt');
    assert.strictEqual(of('setup-plugin/references/other.md', `${heading}\nreads .variables\n`).length, 1, 'the history exemption holds for that file only');
});

test('check 74b: the 3.29.0 entry exempts only its own line shapes; a stray name inside it fails', () => {
    const history = 'setup-plugin/references/update-history.md';
    const heading = "## after 3.28.0 - the stack's variables move to variables.json";
    const both = "- A `.variables` left beside `variables.json` (an open session on the old hooks wrote it, or a teammate on 3.28.0 or";
    const mv = '- To go back to 3.28.0: `mv <data root>/.variables.bak <data root>/.variables`, then install 3.28.0.';
    const inside = (...body: string[]) => lintOldVariablesDocs([{ file: history, text: `## in 3.0.0\nold .variables line\n\n${heading}\n${body.join('\n')}\n\n## after 3.29.0 - later\nok\n` }]);
    assert.deepStrictEqual(inside(both, mv), []);
    assert.strictEqual(inside(both, 'A new line that reads .variables again.').length, 1, 'a stray line inside the entry');
    assert.match(inside(both, 'A new line that reads .variables again.')[0] ?? '', /:6 /);
    assert.strictEqual(inside(`${both} and also .variables`).length, 1, 'a stray name on the both-files line');
    assert.strictEqual(inside(`${mv} See .variables`).length, 1, 'a stray name on the rollback line');
    assert.strictEqual(inside('- To go back: `mv <data root>/.variables.bak <data root>/.variables`').length, 1, 'a near copy of the rollback line');
    assert.strictEqual(inside('- A `.variables` file is merged').length, 1, 'a near copy of the both-files line');
    assert.strictEqual(inside(both.replace('- A', '* A')).length, 1, 'the shape is exact');
    // the shapes hold with CRLF line ends, the heading included
    const crlf = `## in 3.0.0\r\nold .variables line\r\n\r\n${heading}\r\n${both}\r\n${mv}\r\nstray .variables\r\n`;
    assert.strictEqual(lintOldVariablesDocs([{ file: history, text: crlf }]).length, 1, 'a CRLF file: only the stray line');
    assert.match(lintOldVariablesDocs([{ file: history, text: crlf }])[0] ?? '', /:7 /);
    assert.deepStrictEqual(lintOldVariablesDocs([{ file: history, text: crlf.replace('stray .variables', 'fine') }]), []);
});

test('check 74b: a history with no 3.29.0 heading gives one finding that names the heading', () => {
    const history = 'setup-plugin/references/update-history.md';
    const text = Array.from({ length: 21 }, (_, i) => `line ${i} reads .variables`).join('\n') + '\n';
    const found = lintOldVariablesDocs([{ file: history, text }]);
    assert.strictEqual(found.length, 1, 'one finding, not one per line');
    assert.match(found[0] ?? '', /after 3\.28\.0 - the stack's variables move to variables\.json/);
    assert.match(found[0] ?? '', /^setup-plugin\/references\/update-history\.md /);
    assert.strictEqual(lintOldVariablesDocs([{ file: history, text: 'no name here\n' }]).length, 1, 'the missing heading is a finding even with no name');
    assert.strictEqual(lintOldVariablesDocs([{ file: history, text: `## after 3.28.0 - other\n.variables\n` }]).length, 1, 'a changed heading');
});

test('check 74b: a scaffold names the old file in one line shape only', () => {
    const of = (file: string, text: string) => lintOldVariablesDocs([{ file, text }]);
    const scaffold = 'meta/skill-comply/task-solve/scaffold.sh';
    assert.deepStrictEqual(of(scaffold, 'OLD=.alfred/.variables\n'), []);
    assert.deepStrictEqual(of(scaffold, 'OLD=.alfred/.variables\r\n'), [], 'a CRLF line end');
    assert.deepStrictEqual(of('meta/skill-comply/task-solve-approve-fresh/scaffold.sh', 'OLD=.alfred/.variables\n'), []);
    for (const line of ['V=.alfred/.variables', 'OLD=.alfred/.variables # x', ' OLD=.alfred/.variables', 'OLD=.alfred/.variables.x', 'OLD=other/.variables', 'echo .alfred/.variables', 'touch "$OLD" .variables'])
        assert.strictEqual(of(scaffold, `${line}\n`).length, 1, line);
    assert.strictEqual(of(scaffold, 'OLD=.alfred/.variables\nV=.alfred/.variables\n').length, 1, 'the second line is judged');
    for (const file of ['scripts/x.sh', 'meta/skill-comply/task-solve/expect.json', 'meta/skill-comply/a/b/scaffold.sh', 'meta/skill-comply/scaffold.sh', 'meta/skill-comply/task-solve/scaffold.sh.md', 'xmeta/skill-comply/task-solve/scaffold.sh'])
        assert.strictEqual(of(file, 'OLD=.alfred/.variables\n').length, 1, `${file}: the exemption is for the scaffolds only`);
});

test('check 74b: the exempt phrase and the backup name are stripped, a stray name on the same line still fails', () => {
    const of = (text: string) => lintOldVariablesDocs([{ file: 'setup-plugin/references/init-install.md', text }]).length;
    assert.strictEqual(of('the old variables file (.variables) holds the values\n'), 0, 'the Task 16 phrase');
    assert.strictEqual(of('the old variables file (.variables) and also .variables\n'), 1, 'a stray name beside the phrase');
    assert.strictEqual(of('the old variables file (.variables) the old variables file (.variables)\n'), 0, 'the phrase twice');
    assert.strictEqual(of('the old variables file .variables\n'), 1, 'a near copy of the phrase is judged');
    assert.strictEqual(of('The Old Variables File (.variables)\n'), 1, 'the phrase is exact');
    assert.strictEqual(of('mv .variables.bak back\n'), 0, 'the backup');
    assert.strictEqual(of('mv .variables.bak.2 back\n'), 0, 'the numbered backup');
    assert.strictEqual(of('mv .variables.bak.12 .variables\n'), 1, 'a stray name beside a numbered backup');
    assert.strictEqual(of('mv .variables.bak .variables\n'), 1, 'a stray name beside the backup');
    assert.strictEqual(of('a.variables.bak.variables\n'), 1, 'stripping leaves a boundary, so a name after the backup is judged');
    assert.strictEqual(of('.variables.bakx\n'), 1, 'a longer name is no backup');
    assert.strictEqual(of('.variables.backup\n'), 1, 'a longer name is no backup');
});

test('check 74b: the live tree is clean', () => {
    assert.deepStrictEqual(lintOldVariablesDocs(repoTextFiles()), []);
    assert.deepStrictEqual(lintOldVariablesName(repoTextFiles()), []);
});

test('check 65: the live tree is clean', () => {
    assert.deepStrictEqual(lintOldLocations(repoTextFiles()), []);
});

test('check 65: a sentence may end on an old home; an extension is another name', () => {
    const of = (text: string): string[] => lintOldLocations([{ file: 'stack/rules/r.md', text }]);
    assert.strictEqual(of('the receipts live in <docs-path>/flow.\n').length, 1, 'a full stop is punctuation');
    assert.deepStrictEqual(of('a <docs-path>/plans.md file\n'), [], 'plans.md is not the plans/ folder');
});

// 2026-10-29: capture-quality holds the three quality captures, and loop-quality the three loops; a
// text naming an old name sends the model to a skill the update pruned, or to the coverage doc's old home. The skill
// tokens come from the rename map, so these tests feed a map of invented names (the real old names live only there).
const RETIRED_MAP = {
    renamedSkills: { 'old-cov-capture': 'capture-quality', 'old-code-capture': 'capture-quality', 'old-cov-loop': 'loop-quality', 'old-other': 'task-solve' },
    renamedTopics: { 'old-cov-capture': 'test-coverage-quality', 'old-cov-loop': 'test-coverage-quality' },
    umbrellaParts: { 'capture-quality': ['architecture-quality', 'code-quality', 'test-coverage-quality'], 'loop-quality': ['architecture-quality', 'code-quality', 'test-coverage-quality'] },
};
test('check 70 flags each retired token', () => {
    const of = (text: string): string[] => lintRetiredQuality([{ file: 'stack/skills/x/SKILL.md', text }], RETIRED_MAP);
    const hit = of('intro\nrun /old-cov-capture now\n');
    assert.strictEqual(hit.length, 1);
    assert.match((hit[0] ?? ''), /^stack\/skills\/x\/SKILL\.md:2 names the retired old-cov-capture - use `capture-quality test-coverage-quality` \(check 70\)$/);
    assert.match((of('the old-code-capture skill\n')[0] ?? ''), /use `capture-quality` \(check 70\)$/, 'a merged name with no topic row');
    assert.match((of('run /old-cov-loop\n')[0] ?? ''), /use `loop-quality test-coverage-quality` \(check 70\)$/);
    assert.deepStrictEqual(of('run /old-other\n'), [], 'a rename into another skill is not check 70\'s');
    assert.deepStrictEqual(of('run /loop-quality and /capture-quality\n'), [], 'the new names pass');
    assert.strictEqual(of('writes COVERAGE.md\n').length, 1);
    assert.deepStrictEqual(of('writes COVERAGE-QUALITY.md\n'), [], 'the new doc name passes');
    assert.strictEqual(of('reads quality/test-coverage/COVERAGE\n').length, 1);
    assert.match((of('the quality docs (`loops/`, `test-coverage/`)\n')[0] ?? ''), /use `quality\/COVERAGE-QUALITY\.md` and `quality\/coverage-raw\/` \(check 70\)$/, 'the old folder, backticked');
    assert.strictEqual(of('raw output in `<docs-path>/quality/test-coverage/raw/`\n').length, 1);
    assert.deepStrictEqual(of('the test-coverage-quality part, and test-coverage/ unquoted\n'), [], 'a bare folder word is not a path cite');
});

test('check 70 reads its skill tokens from the shipped rename map by default', () => {
    const { renamed } = loadManifest(path.join(import.meta.dirname, '..'));
    const merged = Object.keys(renamed.skills).filter((k) => ['capture-quality', 'loop-quality'].includes((renamed.skills[k] ?? '')));
    assert.ok(merged.length >= 4, `the map merges the quality names: ${merged}`);
    for (const name of merged)
    {
        const hit = lintRetiredQuality([{ file: 'stack/rules/r.md', text: `run /${name}\n` }]);
        assert.strictEqual(hit.length, 1, name);
        const use = `${renamed.skills[name]}${renamed.topics[name] ? ` ${renamed.topics[name]}` : ''}`;
        assert.ok((hit[0] ?? '').endsWith(`use \`${use}\` (check 70)`), hit[0]);
    }
});

test('check 70 keeps the exemptions', () => {
    const of = (file: string, text: string): string[] => lintRetiredQuality([{ file, text }], RETIRED_MAP);
    const manifest = JSON.stringify({ renamed: { skills: { 'old-cov-capture': 'capture-quality' } }, renamedTopics: { 'old-code-capture': 'code-quality' }, retired: { skills: ['old-cov-loop'] }, skills: [{ name: 'capture-quality' }] }, null, 2);
    assert.deepStrictEqual(of('meta/stack-manifest.json', manifest), [], 'the renamed, renamedTopics and retired blocks are exempt');
    const flagged = JSON.stringify({ renamed: {}, skills: [{ name: 'old-cov-capture' }] }, null, 2);
    const hit = of('meta/stack-manifest.json', flagged);
    assert.strictEqual(hit.length, 1, 'a hit under skills is flagged');
    assert.match((hit[0] ?? ''), /^meta\/stack-manifest\.json:5 /, 'with its line');
    assert.deepStrictEqual(of('meta/conformance.json', JSON.stringify({ matchers: { review_load: { text_match: 'old-code-capture|capture-quality' } } })), [], 'the review_load matcher is exempt, where the file keeps it');
    assert.strictEqual(of('meta/conformance.json', JSON.stringify({ review_load: { text_match: 'old-code-capture' } })).length, 1, 'a review_load outside matchers is not');
    assert.deepStrictEqual(lintRetiredQuality([{ file: 'meta/conformance.json', text: fs.readFileSync(path.join(import.meta.dirname, '..', 'meta', 'conformance.json'), 'utf8') }]), [], 'the shipped file passes');
    assert.strictEqual(of('meta/conformance.json', JSON.stringify({ claims: [{ text: 'old-code-capture' }] })).length, 1, 'the rest of conformance.json is not');
    const old = 'the old-cov-capture skill writes quality/test-coverage/COVERAGE.md\n';
    for (const file of ['stack/hooks/layout.mts', 'setup-plugin/references/update-history.md', 'scripts/x.test.js', 'scripts/fixtures/a.md', 'docs/x-evidence.md', 'docs/report-2026-10-01.md', 'docs/superpowers/a.md', 'scripts/lint-skills.mts'])
        assert.deepStrictEqual(of(file, old), [], `${file} is exempt`);
    for (const word of ['older copy', 'renamed', 'retired', 'layout', 'legacy'])
    {
        assert.deepStrictEqual(of('scripts/install/docs.mts', `const OLD = 'old-code-capture'; // ${word}\n`), [], `an installer line saying ${word}`);
        assert.deepStrictEqual(of('stack/hooks/x.js', `const OLD = /old-code-capture/; // ${word}\n`), [], `a hook line saying ${word}`);
    }
    assert.strictEqual(of('stack/hooks/x.js', "const OLD = 'old-code-capture';\n").length, 1, 'a hook line saying none of them');
    assert.strictEqual(of('stack/skills/x/SKILL.md', 'the older copy of old-code-capture\n').length, 1, 'markdown gets no word pass');
});

// The awareness merge (2026-10-29) renamed FILES, which no skill token reaches: the map's two root files, the run book and
// the retired marker rule, each flagged once with its new name; 'legacy' on the line, the movers and the two-name readers
// exempt (spec 2.3).
test('check 70\'s file tokens', () => {
    const of = (file: string, text: string): string[] => lintRetiredQuality([{ file, text }], RETIRED_MAP);
    for (const [file, text, use] of ([
        ['stack/skills/x/SKILL.md', 'read ARCHITECTURE.md first\n', '`awareness/ARCHITECTURE-AWARENESS.md`'],
        ['stack/skills/x/SKILL.md', 'then ORIENTATION.md\n', '`awareness/ARCHITECTURE-ORIENTATION-AWARENESS.md`'],
        ['stack/rules/r.md', 'the run book is PROJECT-AWARENESS.md\n', '`awareness/RUN-AND-DEBUG-AWARENESS.md`'],
        ['stack/agents/x.md', '- At start, read `<docs-path>/architecture/ORIENTATION` first\n', '`awareness/ARCHITECTURE-ORIENTATION-AWARENESS`'],
        ['setup-plugin/references/r.md', 'the marker rule alfred-architecture.md\n', '`alfred-awareness.md`'],
    ] satisfies [string, string, string][]))
    {
        const hit = of(file, text);
        assert.strictEqual(hit.length, 1, `${text}: ${hit.join(' | ')}`);
        assert.ok((hit[0] ?? '').endsWith(`use ${use} (check 70)`), hit[0]);
    }
    assert.strictEqual(of('stack/skills/x/SKILL.md', 'see architecture/ARCHITECTURE.md#modules\n').length, 1, 'a path is flagged once, by its folder token');
    assert.deepStrictEqual(of('stack/agents/x.md', '- `<docs-path>/awareness/ARCHITECTURE-AWARENESS.md` - ARCHITECTURE.md, the legacy home\n'), [], 'markdown saying legacy');
    assert.deepStrictEqual(of('scripts/x.js', "const OLD = 'ORIENTATION.md'; // legacy\n"), [], 'code outside scripts/install/ and stack/hooks/ saying legacy');
    assert.deepStrictEqual(of('meta/shared-rules.json', `${JSON.stringify({ rules: [{ marker: 'ARCHITECTURE.md, the legacy home' }] }, null, 2)}\n`), [], 'a JSON value saying legacy');
    assert.strictEqual(of('stack/agents/x.md', '- read ARCHITECTURE.md first\n').length, 1, 'the same seat line without the word');
    for (const file of ['stack/mcp/data-root.mts', 'stack/skills/mode-output-scoring/scripts/scorecard.js', 'stack/skills/capture-awareness/scripts/awareness-state.js', 'scripts/scan-evidence.js', 'meta/conformance.json', 'meta/skill-comply/x/fixtures/a.md', 'scripts/install/docs.mts'])
        assert.deepStrictEqual(of(file, file.endsWith('.json') ? JSON.stringify({ a: 'PROJECT-AWARENESS.md, ORIENTATION.md' }) : 'PROJECT-AWARENESS.md and ORIENTATION.md\n'), [], `${file} is exempt`);
    assert.deepStrictEqual(of('stack/skills/x/SKILL.md', 'ARCHITECTURE-AWARENESS.md, ARCHITECTURE-ORIENTATION-AWARENESS.md, ARCHITECTURE-PREFERENCES.md, ARCHITECTURE-ASSESSMENT.md, RUN-AND-DEBUG-AWARENESS.md, alfred-awareness.md\n'), [], 'the new and the -suffixed names never');
    assert.strictEqual(of('stack/skills/x/SKILL.md', 'the legacy old-code-capture\n').length, 1, 'the word exempts the file tokens alone');
});

// Invented names again: `old-arch` is a prefix of `old-arch-quality`, the boundary the real pair has.
test('check 70 reads umbrellaParts', () => {
    const map = {
        renamedSkills: { 'old-arch': 'capture-awareness', 'old-plain-awareness': 'capture-awareness', 'old-arch-quality': 'capture-quality' },
        renamedTopics: { 'old-arch': 'architecture', 'old-arch-quality': 'architecture-quality' },
        umbrellaParts: { 'capture-quality': ['architecture-quality', 'code-quality', 'test-coverage-quality'], 'capture-awareness': ['project-code-style', 'architecture', 'project', 'agents', 'related-projects'] },
    };
    const of = (text: string): string[] => lintRetiredQuality([{ file: 'stack/skills/x/SKILL.md', text }], map);
    const part = of('run /old-arch src\n');
    assert.strictEqual(part.length, 1);
    assert.ok((part[0] ?? '').endsWith('use `capture-awareness architecture` (check 70)'), part[0]);
    const longer = of('run /old-arch-quality src\n');
    assert.strictEqual(longer.length, 1, 'never the shorter token too');
    assert.ok((longer[0] ?? '').endsWith('use `capture-quality architecture-quality` (check 70)'), longer[0]);
    assert.ok((of('the old-plain-awareness skill\n')[0] ?? '').endsWith('use `capture-awareness` (check 70)'), 'an older plain name');
});

test('check 70b over two umbrellas', () => {
    const topics = QUALITY_TOPICS;
    const table = (rows: [string, readonly string[]][]): string => ['| Part | Topic words | Writes |', '|---|---|---|', ...rows.map(([part, words]) => `| ${part} | ${words.map((w) => `\`${w}\``).join(', ')} | a |`)].join('\n') + '\n';
    const qualityParts = Object.keys(topics);
    const awarenessParts = ['project-code-style', 'architecture', 'project', 'agents', 'related-projects'];
    const quality = { name: 'capture-quality', routerText: table(Object.entries(topics)), parts: qualityParts, topics };
    const awareness = { name: 'capture-awareness', routerText: table(awarenessParts.map((p) => [p, [p]])), parts: awarenessParts };
    const renamedTopics = { 'old-code-capture': 'code-quality', 'old-arch-capture': 'architecture' };
    const renamedSkills = { 'old-code-capture': 'capture-quality', 'old-arch-capture': 'capture-awareness' };
    const ok = { umbrellas: [quality, awareness], renamedTopics, renamedSkills };
    assert.deepStrictEqual(lintUmbrellaTopics(ok), [], 'the matching inputs');
    const noAgents = lintUmbrellaTopics({ ...ok, umbrellas: [quality, { ...awareness, routerText: table(awarenessParts.filter((p) => p !== 'agents').map((p) => [p, [p]])) }] });
    assert.strictEqual(noAgents.length, 1, 'a part with no row');
    assert.match((noAgents[0] ?? ''), /capture-awareness's topic table has no row for agents .*\(check 70b\)$/);
    const otherUmbrella = lintUmbrellaTopics({ ...ok, renamedTopics: { ...renamedTopics, 'old-arch-capture': 'architecture-quality' } });
    assert.strictEqual(otherUmbrella.length, 1, 'a part of the OTHER umbrella');
    assert.match((otherUmbrella[0] ?? ''), /renamedTopics old-arch-capture: architecture-quality is no capture-awareness part/);
    assert.strictEqual(lintUmbrellaTopics({ ...ok, renamedSkills: { ...renamedSkills, 'old-arch-capture': 'task-solve' } }).length, 1, 'a target that is no umbrella');
    for (const f of lintUmbrellaTopics({ ...ok, renamedSkills: { ...renamedSkills, 'old-arch-capture': 'task-solve' } })) assert.ok(f.endsWith('(check 70b)'), f);
});

test('check 70b holds the router and renamedTopics to QUALITY_TOPICS', () => {
    const lintQualityTopics = ({ routerText, topics, renamedTopics, renamedSkills }: { routerText: string; topics: Readonly<Record<string, readonly string[]>>; renamedTopics: Record<string, string>; renamedSkills: Record<string, string> }): string[] => lintUmbrellaTopics({ umbrellas: [{ name: 'capture-quality', routerText, parts: Object.keys(topics), topics }], renamedTopics, renamedSkills });
    const topics = QUALITY_TOPICS;
    const router = (coverage: string | null): string => ['| Part | Topic words | Writes | Seats |', '|---|---|---|---|',
        '| architecture-quality | `architecture-quality`, `architecture` | a | b |',
        '| code-quality | `code-quality`, `code` | a | b |',
        ...(coverage === null ? [] : [`| test-coverage-quality | ${coverage} | a | b |`])].join('\n') + '\n';
    const renamedTopics = { 'old-code-capture': 'code-quality', 'old-cov-capture': 'test-coverage-quality' };
    const renamedSkills = { 'old-code-capture': 'capture-quality', 'old-cov-capture': 'capture-quality', 'old-cov-loop': 'loop-quality' };
    const ok = { routerText: router('`test-coverage-quality`, `test-coverage`, `coverage`, `tests`, `test`'), topics, renamedTopics, renamedSkills };
    assert.deepStrictEqual(lintQualityTopics(ok), [], 'the matching inputs');
    const missing = lintQualityTopics({ ...ok, routerText: router('`test-coverage-quality`, `test-coverage`') });
    assert.strictEqual(missing.length, 1, 'a word missing from the router');
    assert.match((missing[0] ?? ''), /test-coverage-quality/);
    assert.strictEqual(lintQualityTopics({ ...ok, routerText: router(null) }).length, 1, 'a part with no row');
    assert.strictEqual(lintQualityTopics({ ...ok, renamedTopics: { ...renamedTopics, 'old-cov-capture': 'test-coverage' } }).length, 1, 'a topic that is no part');
    assert.strictEqual(lintQualityTopics({ ...ok, renamedTopics: { ...renamedTopics, 'capture-x-quality': 'code-quality' } }).length, 1, 'a key that is no renamed.skills key');
    assert.strictEqual(lintQualityTopics({ ...ok, renamedSkills: { ...renamedSkills, 'old-code-capture': 'task-solve' } }).length, 1, 'a key renamed to another skill');
});

test('check 70 is no substring match', () => {
    const of = (text: string): string[] => lintRetiredQuality([{ file: 'stack/rules/r.md', text }], RETIRED_MAP);
    assert.deepStrictEqual(of('preold-cov-captures and my-old-code-capture-notes, old-cov-loop-quality\n'), []);
});

// Item 7 (2026-10-25): each claim of meta/conformance.json cites the line that states its behaviour; check 68 sends a
// claim to review when that line leaves its file.
test('check 68: lint-skills.mts runs the conformance marker check, and the live claims are clean', () => {
    const src = fs.readFileSync(path.join(import.meta.dirname, '..', 'scripts', 'lint-skills.mts'), 'utf8');
    assert.match(src, /\/\/ 68\. [^\n]*meta\/conformance\.json/);
    assert.match(src, /lintConformance\(/);
    assert.deepStrictEqual(lintConformance(loadClaims()), []);
});

// init-install.md is already past the Bash output cap init's one `cat` of it meets, so it is pinned at its size (first
// on 2026-10-27; lowered on 2026-11-12, when the data-root question left it) and screen B's second call lives in
// init-env-more.md (ALFRED_CODE_MAXIMUM_RUN_AGENTS, AC10).
test('check 61: init-install.md is held at 30,491 bytes, and init-env-more.md carries one ask template', () =>
{
    const rel = 'setup-plugin/references/init-install.md';
    const sized = (bytes: number): string[] => lintSetupAskPresence([{ skill: 'setup-plugin', file: rel, text: 'x'.repeat(bytes) }])
        .filter((f) => /bytes/.test(f));
    assert.deepStrictEqual(sized(30491), []);
    assert.ok(sized(30492).some((f) => /init-install\.md is 30492 bytes, past its pin of 30491/.test(f)));
    assert.strictEqual(SETUP_ASK_TEMPLATES['setup-plugin/references/init-env-more.md'], 1);
    assert.strictEqual(SETUP_ASK_TEMPLATES[rel], 7);
});

// F12 (2026-10-28 workspace run): a skill script copied into a "type": "module" project died on its first require, so
// each skill's scripts/ folder ships the CommonJS marker, and check 69 fails a folder of .js files without it.
test('check 69 flags a skill script folder with no CommonJS marker', () =>
{
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lint-69-'));
    try
    {
        const scripts = path.join(root, 'stack', 'skills', 'a', 'scripts');
        fs.mkdirSync(scripts, { recursive: true });
        fs.writeFileSync(path.join(scripts, 'x.js'), 'module.exports = 1;\n');
        const found = checkSkillScriptMarkers(root);
        assert.strictEqual(found.length, 1, found.join(' | '));
        assert.match((found[0] ?? ''), /stack\/skills\/a\/scripts\/package.json: .*check 69/);
        fs.writeFileSync(path.join(scripts, 'package.json'), '{"type":"commonjs"}');
        assert.strictEqual(checkSkillScriptMarkers(root).length, 1, 'other bytes are no marker');
        fs.writeFileSync(path.join(scripts, 'package.json'), '{ "type": "commonjs" }\n');
        assert.deepStrictEqual(checkSkillScriptMarkers(root), []);
        const plain = path.join(root, 'stack', 'skills', 'b', 'scripts');
        fs.mkdirSync(plain, { recursive: true });
        fs.writeFileSync(path.join(plain, 'data.json'), '{}');
        assert.deepStrictEqual(checkSkillScriptMarkers(root), [], 'a folder with no .js needs no marker');
        assert.deepStrictEqual(checkSkillScriptMarkers(path.join(import.meta.dirname, '..')), [], 'every shipped skill script folder carries it');
    }
    finally { fs.rmSync(root, { recursive: true, force: true }); }
});

// O1 (burn-down 2026-11-04): Windows path spelling broke tests again and again (a drive-less root in 3.7.1, CI's 8.3
// RUNNER~1 temp in bdf3b1c1) - each time a test compared a JS-resolver realpath with a path production spelled another
// way. Check 71 pins each test file's count of non-native realpath calls: a new one goes through scripts/test-paths.mts.
// The call is built from parts so this file holds none itself.
const REALPATH_CALL = 'fs.realpath' + 'Sync(p)';

test('nonNativeRealpathCalls counts every non-native call, two on one line twice, and never a native one', () =>
{
    assert.strictEqual(nonNativeRealpathCalls(`a(${REALPATH_CALL}, ${REALPATH_CALL});\n`), 2);
    assert.strictEqual(nonNativeRealpathCalls('fs.realpathSync.native(p); (fs.realpathSync.native || fs.realpathSync)(p);\n'), 0);
    assert.strictEqual(nonNativeRealpathCalls(''), 0);
});

test('a test file gaining a non-native realpathSync call over its pin is flagged', () =>
{
    const files = [{ file: 'scripts/x.test.js', text: `a();\n${REALPATH_CALL};\n${REALPATH_CALL};\n` }];
    const found = lintRealpathPins(files, { 'scripts/x.test.js': 1 });
    assert.strictEqual(found.length, 1, found.join(' | '));
    assert.match((found[0] ?? ''), /^scripts\/x\.test\.js:3 .*2 .*pin is 1.*samePath.*\(check 71\)$/);
    assert.deepStrictEqual(lintRealpathPins(files, { 'scripts/x.test.js': 2 }), [], 'at its pin passes');
});

test('a test fixture file is pinned like a test file', () =>
{
    const files = [{ file: 'scripts/x-fixture.mts', text: `${REALPATH_CALL};\n` }];
    const found = lintRealpathPins(files, {});
    assert.strictEqual(found.length, 1, 'a split moves a call into a fixture, which the pins still count');
    assert.deepStrictEqual(lintRealpathPins(files, { 'scripts/x-fixture.mts': 1 }), [], 'at its pin passes');
});

test('a file under its pin is told to lower it', () =>
{
    const found = lintRealpathPins([{ file: 'scripts/x.test.js', text: `${REALPATH_CALL};\n` }], { 'scripts/x.test.js': 3 });
    assert.strictEqual(found.length, 1, found.join(' | '));
    assert.match((found[0] ?? ''), /^scripts\/x\.test\.js .*lower its pin from 3 to 1 .*\(check 71\)$/);
    const gone = lintRealpathPins([], { 'scripts/gone.test.js': 2 });
    assert.match(gone.join(' | '), /scripts\/gone\.test\.js .*lower its pin from 2 to 0/, 'a pinned file that left the tree is told too');
});

test('a file not in the pin table holding one is flagged', () =>
{
    const files = [
        { file: 'scripts/y.test.js', text: `${REALPATH_CALL};\n` },
        { file: 'scripts/helper.js', text: `${REALPATH_CALL};\n` },
        { file: 'scripts/z.test.js', text: 'fs.realpathSync.native(p);\n' },
    ];
    const found = lintRealpathPins(files, {});
    assert.strictEqual(found.length, 1, found.join(' | '));
    assert.match((found[0] ?? ''), /^scripts\/y\.test\.js:1 .*1 .*pin is 0.*\(check 71\)$/);
});

test('check 71: the pin table matches the tree, as --print-realpath-pins prints it', () =>
{
    const files = repoTextFiles();
    assert.deepStrictEqual(lintRealpathPins(files), []);
    assert.deepStrictEqual(realpathPinsFor(files), REALPATH_PINS);
});

// R167 (burn-down 2026-11-04): docs/superpowers/ is git-ignored and machine-local, so a tracked comment citing a spec,
// plan or ledger there points nowhere for every other reader of a public repo. The path is built from parts so this
// file holds none itself.
test('a comment line citing a spec, plan or sdd file under docs/superpowers is flagged', () =>
{
    const docsDir = 'docs/super' + 'powers/';
    const files = [
        { file: 'scripts/a.js', text: `'use strict';\n// spec 4.4 of ${docsDir}specs/2026-01-01-x-design.md\n` },
        { file: 'stack/hooks/b.js', text: ` * the plan (${docsDir}plans/2026-01-01-y.md)\n` },
        { file: 'setup-plugin/c.sh', text: `# ledger ${docsDir}sdd/2026-01-01-y/progress.md\n` },
        { file: 'scripts/d.test.js', text: `const fixture = '${docsDir}plans/2026-01-01-y.md';\n` },
        { file: 'scripts/e.js', text: `// the stack's own .alfred/${docsDir}plans/x.md\n` },
        { file: 'scripts/run-tests.mts', text: `// never ${docsDir}sdd/ - a folder, no file\n` },
        { file: 'docs/f.js', text: `// ${docsDir}specs/z.md\n` },
        { file: 'stack/skills/g/SKILL.md', text: `# ${docsDir}specs/z.md\n` },
    ];
    const found = lintSuperpowersCites(files);
    assert.deepStrictEqual(found.map((f) => f.split(' ')[0]), ['scripts/a.js:2', 'stack/hooks/b.js:1', 'setup-plugin/c.sh:1']);
    assert.match((found[0] ?? ''), /git-ignored.*\(check 72\)$/);
    assert.deepStrictEqual(lintSuperpowersCites(repoTextFiles()), [], 'the tree holds none');
});

// Check 47 read every `❯` line above the 'Plugin directory checks' header as a finding, and Claude Code 2.1.327
// prints a 'Provides:' block of the plugin's components with the same marker - 119 false findings. The fixture is the
// real 2.1.327 output with the repo path as <repo> and the directory-checks block trimmed to its first row.
function check47Fixture() {
    const lines = fs.readFileSync(path.join(import.meta.dirname, '..', 'scripts', 'fixtures', 'plugin-validate-2.1.327.txt'), 'utf8').split('\n');
    const dirAt = lines.findIndex((l) => /^Plugin directory checks/.test(l));
    const last = lines.map((l, i) => (/^\s*\u276f/.test(l) && i < dirAt ? i : -1)).filter((i) => i >= 0).pop();
    assert.ok(last !== undefined, 'the fixture has a listing row before the directory checks');
    const insert = (at: number, add: string[]): string => lines.slice(0, at).concat(add, lines.slice(at)).join('\n');
    return { validateFindings, text: lines.join('\n'), dirAt, last, insert };
}

test('lint-skills.mts check 47: the Provides listing is no warning', () => {
    const { validateFindings, text } = check47Fixture();
    assert.deepStrictEqual(validateFindings(text), []);
});

test('lint-skills.mts check 47: a finding under any other header still counts', () => {
    const { validateFindings, dirAt, insert } = check47Fixture();
    const found = validateFindings(insert(dirAt, ['\u26a0 Found 1 warning:', '  \u276f name: bad', '']));
    assert.strictEqual(found.length, 1);
    assert.match((found[0] ?? ''), /name: bad$/);
});

test('lint-skills.mts check 47: a line outside the listing still counts', () => {
    const { validateFindings, insert } = check47Fixture();
    const found = validateFindings(insert(1, ['  \u276f stray: x']));
    assert.strictEqual(found.length, 1);
    assert.match((found[0] ?? ''), /stray: x$/);
});

test('lint-skills.mts check 47: CRLF output (Windows) reads the same: no finding in the fixture, a stray row still counts', () => {
    const { validateFindings, text } = check47Fixture();
    const crlf = text.split('\n').join('\r\n');
    assert.deepStrictEqual(validateFindings(crlf), []);
    const lines = crlf.split('\r\n');
    const found = validateFindings(lines.slice(0, 1).concat('  \u276f stray: x', lines.slice(1)).join('\r\n'));
    assert.strictEqual(found.length, 1);
    assert.match((found[0] ?? ''), /stray: x$/);
});

test('lint-skills.mts check 47: a header line ends the skip', () => {
    const { validateFindings, last, insert } = check47Fixture();
    const found = validateFindings(insert(last + 1, ['\u26a0 Found 1 warning:', '  \u276f late: y']));
    assert.strictEqual(found.length, 1);
    assert.match((found[0] ?? ''), /late: y$/);
});
