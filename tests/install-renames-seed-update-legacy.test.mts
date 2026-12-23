// install-renames suite, part 'seed-update-legacy' - the setup the parts share is in install-renames-fixture.mts.
import assert from 'node:assert';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { ruleAt } from '../scripts/install/copy.mts';
import * as library from '../scripts/install/library.mts';
import { openingOf, openingHash, pastOpenings } from '../scripts/install/rule-openings.mts';
import * as selection from '../scripts/install/selection.mts';
import { headingOf, headingHash, pastHeadings } from '../scripts/install/skill-headings.mts';
import { installState } from '../scripts/install/stamp-command.mts';
import { seedRun, POSIX_ONLY, outAt, present, stepAt, skipWithout } from '../scripts/seed-sandbox.mts';
import { hashItem, ROOT, RENAMED, write, skill, shipped, shippedSkill, renamedLines, inspect, V21, naming } from './install-renames-fixture.mts';

const COPY_ROUTE = { ALFRED_CODE_SKILLS_VIA_PLUGIN: 'false', ALFRED_CODE_HOOKS_VIA_PLUGIN: 'false', ALFRED_CODE_MCPS_VIA_PLUGIN: 'false' };
// M1: at local scope the shared settings.json is a file the run never writes - an old seat name only
// it holds is no rename this run made, so it gets a note on every run, never a `renamed:` line.
test('seed update --installed-only --scope local (M1): an old seat deny only settings.json holds is noted, never reported as renamed, and the seat stays off (not copied)', POSIX_ONLY, () =>
{
    const listing = JSON.stringify(['alfred-code', 'serena', 'context7', 'memory'].map((n) => ({ id: `${n}@envoydev`, version: '2.0.0', scope: 'local', enabled: true })));
    const shared = JSON.stringify({ permissions: { deny: ['Agent(alfred-code:ci-failure-diagnoser)'] } }, null, 2);
    const prepare = (repo: string) =>
    {
        write(repo, '.claude/rules/alfred-interaction.md');
        write(repo, '.claude/alfred-code.stamp', 'version: 2.0.0\nsha: 0000000\npicked-skills: markdown-style@alfred-code\npicked-agents: security-auditor@alfred-code\n');
        write(repo, '.claude/settings.json', shared);
    };
    const each = (repo: string) => ({
        sharedRaw: fs.readFileSync(path.join(repo, '.claude', 'settings.json'), 'utf8'),
        local: JSON.parse(fs.readFileSync(path.join(repo, '.claude', 'settings.local.json'), 'utf8')),
    });
    const { steps, outs } = seedRun(['update', 'update'], 'skill markdown-style\n', { plugins: listing, args: ['--installed-only', '--scope', 'local'], prepare, each });
    for (const [i, out] of outs.entries())
    {
        assert.deepStrictEqual(renamedLines(out), [], `run ${i + 1}: nothing this run wrote was renamed\n${out}`);
        assert.match(out, /settings\.json still names Agent\(alfred-code:ci-failure-diagnoser\) - read as issue-diagnoser-ci/, `run ${i + 1}`);
        assert.strictEqual(stepAt(steps, i).sharedRaw, shared, 'a local-scope run never writes the shared file');
        assert.deepStrictEqual((stepAt(steps, i).local.permissions.deny || []).filter((d: string) => /^Agent\(/.test(d)), [], `run ${i + 1}: the run writes no seat row: ${JSON.stringify(stepAt(steps, i).local.permissions)}`);
    }
});
// Shape 3: the full copy route - every skill and seat is a project copy under its old name.
test('seed update --installed-only on the copy route: the old copies become new copies and none is left behind', skipWithout('v1.3.0'), () =>
{
    const prepare = (repo: string) =>
    {
        write(repo, '.claude/rules/alfred-interaction.md');
        for (const n of ['project-solve-task', 'project-verify-code']) write(repo, `.claude/skills/${n}/SKILL.md`, shippedSkill(n));
        write(repo, '.claude/skills/markdown-style/SKILL.md', skill('markdown-style'));
        write(repo, '.claude/agents/ci-failure-diagnoser.md', shipped('agents/ci-failure-diagnoser.md'));
        write(repo, '.claude/agents/security-auditor.md', '---\nname: security-auditor\n---\n');
        write(repo, '.claude/alfred-code.stamp', 'version: 1.3.0\nsha: 0000000\nhooks-route: copy\n');
    };
    const { result: r, out } = seedRun('update', 'skill markdown-style\n', { env: COPY_ROUTE, args: ['--installed-only'], prepare, inspect });
    for (const n of ['task-solve', 'task-verify-code', 'markdown-style']) assert.ok(r.skills.includes(n), `${n} is copied: ${r.skills.join(' ')}`);
    assert.ok(r.agents.includes('issue-diagnoser-ci') && r.agents.includes('security-auditor'), r.agents.join(' '));
    assert.ok(!r.skills.includes('project-solve-task') && !r.skills.includes('project-verify-code'), `an old skill copy survived: ${r.skills.join(' ')}`);
    assert.ok(!r.agents.includes('ci-failure-diagnoser.md'), `an old seat copy survived: ${r.agents.join(' ')}`);
    const names = (list: string[]) => list.map((e) => e.split('@')[0]);
    assert.ok(names(r.pickedSkills).includes('task-solve') && names(r.pickedAgents).includes('issue-diagnoser-ci'), `${r.pickedSkills} | ${r.pickedAgents}`);
    assert.ok(!names(r.pickedSkills).includes('project-solve-task') && !names(r.pickedAgents).includes('ci-failure-diagnoser'), 'the stamp names no old item');
    assert.strictEqual(renamedLines(out).length, 3, renamedLines(out).join('\n'));
});
test('seed update --installed-only over a 2.0.0 copy install: the three renamed skills arrive under their new names, the old copies go, and a re-run changes nothing', POSIX_ONLY, () =>
{
    const prepare = (repo: string) =>
    {
        write(repo, '.claude/rules/alfred-interaction.md');
        for (const n of Object.keys(V21)) write(repo, `.claude/skills/${n}/SKILL.md`, skill(n));
        write(repo, '.claude/alfred-code.stamp', ['version: 2.0.0', 'sha: 0000000', 'hooks-route: copy', `picked-skills: ${Object.keys(V21).join(',')}`, ''].join('\n'));
    };
    const { steps, outs } = seedRun(['update', 'update'], '', { env: COPY_ROUTE, args: ['--installed-only'], prepare, each: inspect });
    const first = stepAt(steps, 0);
    const second = stepAt(steps, 1);
    for (const [from, to] of Object.entries(V21))
    {
        assert.ok(first.skills.includes(to), `${to} is copied: ${first.skills.join(' ')}`);
        assert.ok(!first.skills.includes(from), `${from} is pruned: ${first.skills.join(' ')}`);
        assert.ok(first.pickedSkills.map((e) => e.split('@')[0]).includes(to), `the stamp picks ${to}: ${first.pickedSkills.join(',')}`);
        assert.ok(!first.pickedSkills.map((e) => e.split('@')[0]).includes(from), `the stamp names no ${from}`);
        assert.strictEqual(renamedLines(outAt(outs, 0)).filter((l) => l === `==> renamed: skill ${from} -> ${to}`).length, 1, renamedLines(outAt(outs, 0)).join('\n'));
    }
    assert.deepStrictEqual(renamedLines(outAt(outs, 1)), []);
    assert.deepStrictEqual([second.pickedSkills, second.skills], [first.pickedSkills, first.skills], 'the re-run changes nothing');
});
test('seed update --installed-only: a seat deny and a skillOverrides key under an old 2.1.0 skill name follow it to the new name', POSIX_ONLY, () =>
{
    const prepare = (repo: string) =>
    {
        write(repo, '.claude/rules/alfred-interaction.md');
        write(repo, '.claude/alfred-code.stamp', 'version: 2.0.0\nsha: 0000000\nhooks-route: copy\n');
        write(repo, '.claude/skills/create-ticket/SKILL.md', skill('create-ticket'));
        write(repo, '.claude/settings.json', JSON.stringify({ skillOverrides: { 'explain-code-tutor': 'off' }, env: { MY_OWN_KEY: 'mine' } }, null, 2));
    };
    const { result: r } = seedRun('update', '', { env: COPY_ROUTE, args: ['--installed-only'], prepare, inspect });
    assert.strictEqual((r.settings.skillOverrides || {})['habits-explain-topic'], 'off', JSON.stringify(r.settings.skillOverrides));
    assert.ok(!('explain-code-tutor' in (r.settings.skillOverrides || {})), JSON.stringify(r.settings.skillOverrides));
    assert.strictEqual(r.settings.env.MY_OWN_KEY, 'mine');
});
test('seed update: a retired skill name whose copy is git-tracked is kept and named, an untracked one is pruned', skipWithout('v1.3.0'), () =>
{
    const prepare = (repo: string) =>
    {
        write(repo, '.claude/rules/alfred-interaction.md');
        write(repo, '.claude/skills/plugin-authoring/SKILL.md', skill('plugin-authoring'));
        // the ledger names the copy too: a second route prunes what the last run wrote and this release no longer ships
        write(repo, '.claude/alfred-code.stamp', `version: 2.0.0\nsha: 0000000\nhooks-route: copy\nmanaged-files: skills/plugin-authoring=${hashItem(path.join(repo, '.claude/skills/plugin-authoring'))}\n`);
        write(repo, '.claude/skills/create-ticket/SKILL.md', shippedSkill('create-ticket'));
        execFileSync('git', ['add', '-f', '.claude/skills/plugin-authoring/SKILL.md'], { cwd: repo });
    };
    const { steps, outs } = seedRun(['update', 'update'], '', { env: COPY_ROUTE, args: ['--installed-only'], prepare, each: inspect });
    assert.ok(stepAt(steps, 0).skills.includes('plugin-authoring'), `the tracked copy is kept: ${stepAt(steps, 0).skills.join(' ')}`);
    assert.ok(!stepAt(steps, 0).skills.includes('create-ticket'), 'the untracked retired copy is pruned');
    assert.match(outAt(outs, 0), /skill kept \(retired upstream, tracked in git\): plugin-authoring/, outAt(outs, 0));
    assert.ok(stepAt(steps, 1).skills.includes('plugin-authoring'), 'a re-run keeps it too');
    assert.doesNotMatch(outAt(outs, 0), /plugin-authoring removed/, 'the ledger route keeps it as well');
    assert.match(outAt(outs, 0), /skills\/plugin-authoring: kept - .*git tracks it here/, 'and names it');
});
// M3, 2026-10-16: a stack skill copied before the stamp recorded skills carries an OLDER stack heading - the pre-2.1.2
// javascript one below, as 14 and 28 such copies in two installs still held - and was read as the project's own, so no
// update ever touched it. Its heading is in meta/skill-headings.json, so update takes it over; a project's own skill
// under a catalog name, in words of its own, is still kept and never recorded.
const OLD_JAVASCRIPT = '---\nname: javascript\ndescription: "JavaScript language conventions, framework-agnostic - the base layer for all JS-family code. Load before writing or editing any .js, .jsx, .mjs, or .cjs file in any runtime - browser, Node, build script, service worker, extension. Covers ES modules only, named exports and boundary barrels, async/await discipline with cancellation, the two failure channels (returned result vs thrown Error), modern-feature adoption (structuredClone, iterator helpers, Temporal), untrusted-input rules, naming and shape. The type layer (TypeScript, and checked JS via JSDoc) stacks on this baseline in the type-conventions skill where the project has one; frameworks add their own layer above that. Not for C#/.NET or other languages."\n---\n\nan older body that names context7\n';
test('seed update: an unrecorded skill copy under an OLDER stack heading is taken over and recorded; the project\'s own is kept (M3)', POSIX_ONLY, () =>
{
    assert.ok(pastHeadings(ROOT).get('javascript')?.has(headingHash(present(headingOf(OLD_JAVASCRIPT), 'the heading'))), 'the old heading is in meta/skill-headings.json');
    const own = skill('typescript');
    const unrecord = (stamp: string) => fs.writeFileSync(stamp, fs.readFileSync(stamp, 'utf8').replace(/^(library-skills|picked-skills): (.*)$/gm,
        (_: string, k: string, v: string) => `${k}: ${v.split(',').filter((e) => !/^(javascript|typescript)\b/.test(e)).join(',')}`));
    const each = (repo: string, i: number) =>
    {
        const dir = path.join(repo, '.claude', 'skills');
        if (i === 0)
        {
            fs.writeFileSync(path.join(dir, 'javascript', 'SKILL.md'), OLD_JAVASCRIPT);
            fs.writeFileSync(path.join(dir, 'typescript', 'SKILL.md'), own);
            unrecord(path.join(repo, '.claude', 'alfred-code.stamp'));
        }
        return { ...inspect(repo), js: fs.readFileSync(path.join(dir, 'javascript', 'SKILL.md'), 'utf8'), ts: fs.readFileSync(path.join(dir, 'typescript', 'SKILL.md'), 'utf8') };
    };
    const { steps, outs } = seedRun(['install', 'update', 'update'], 'skill javascript\nskill typescript\n', { args: [[], ['--installed-only'], ['--installed-only']], each });
    const first = stepAt(steps, 1);
    const second = stepAt(steps, 2);
    assert.strictEqual(first.js, fs.readFileSync(path.join(ROOT, 'stack', 'skills', 'javascript', 'SKILL.md'), 'utf8'), 'the older copy is the stack\'s current one now');
    assert.ok(first.librarySkills.includes('javascript'), `and recorded: ${first.librarySkills.join(',')}`);
    assert.match(outAt(outs, 1), /taking over a copy the stamp did not record: skill javascript/, outAt(outs, 1));
    assert.strictEqual(first.ts, own, 'the project\'s own typescript is not rewritten');
    assert.ok(![...first.librarySkills, ...first.pickedSkills].some((e) => /^typescript\b/.test(e)), `nor recorded: ${first.librarySkills.join(',')}`);
    assert.match(outAt(outs, 1), /skill kept[^\n]*typescript/, outAt(outs, 1));
    assert.deepStrictEqual([second.js, second.ts, second.librarySkills, second.pickedSkills], [first.js, first.ts, first.librarySkills, first.pickedSkills], 'a re-run changes nothing');
    assert.doesNotMatch(outAt(outs, 2), /taking over a copy/, 'and takes nothing over again');
});
// Audit 2026-10-20 C23: the rule twin of M3. A stack RULE copied before the stamp recorded rules opens with an OLDER
// sentence (markdown-docs has shipped seven openings) and was kept as 'yours', so no update refreshed it and the report
// told the user to rename or remove it. Its opening is in meta/rule-openings.json, so update takes it over; a project's
// own rule under the same file name, in words of its own, is still kept and never recorded.
const OLD_MARKDOWN_DOCS = '---\ndescription: Trigger patch - a content edit to any .md misses the doc skills\' keyword triggers, so this glob routes it.\npaths: ["**/*.md"]\n---\n\nAuthoring or restructuring any .md (README, ADR, runbook) - the FIRST action after this rule attaches is the `markdown-style` Skill call, before the write lands (measured: one session regenerated a generated doc with this rule attached and never loaded it) - skip only when it is already in context this session; its\nan older body\n';
test('seed update: an unrecorded rule copy under an OLDER stack opening is taken over and recorded; the project\'s own rule is kept (C23)', POSIX_ONLY, () =>
{
    assert.ok(pastOpenings(ROOT).get('markdown-docs')?.has(openingHash(present(openingOf(OLD_MARKDOWN_DOCS), 'the opening'))), 'the old opening is in meta/rule-openings.json');
    const own = '---\npaths: ["**/Dockerfile"]\n---\n\nOur own container notes: pin every base image by digest.\n';
    // The state this case protects: a stamp from before library rules, which has no `library-rules:` line at all.
    const unrecord = (stamp: string) => fs.writeFileSync(stamp, fs.readFileSync(stamp, 'utf8').replace(/^library-rules: .*\r?\n/m, ''));
    const rule = (repo: string, name: string) => { try { return fs.readFileSync(ruleAt(repo, name), 'utf8'); } catch { return null; } };
    const libraryRules = (repo: string) => ((/^library-rules: (.*)$/m.exec(fs.readFileSync(path.join(repo, '.claude', 'alfred-code.stamp'), 'utf8')) || [])[1] || '').split(',').map((e) => e.split('=')[0]);
    const each = (repo: string, i: number) =>
    {
        if (i === 0)
        {
            assert.ok(rule(repo, 'markdown-docs') && rule(repo, 'devops-conventions'), 'the install wrote both rules');
            // A pre-stamp install held its rules in .claude/rules (workspace stage 4c moved them to the store).
            const st = path.join(repo, '.alfred', 'stack', 'rules');
            fs.mkdirSync(path.join(repo, '.claude', 'rules'), { recursive: true });
            for (const f of fs.readdirSync(st)) fs.renameSync(path.join(st, f), path.join(repo, '.claude', 'rules', f));
            fs.writeFileSync(path.join(repo, '.claude', 'rules', 'markdown-docs.md'), OLD_MARKDOWN_DOCS);
            fs.writeFileSync(path.join(repo, '.claude', 'rules', 'devops-conventions.md'), own);
            unrecord(path.join(repo, '.claude', 'alfred-code.stamp'));
        }
        return { md: rule(repo, 'markdown-docs'), devops: rule(repo, 'devops-conventions'), lib: libraryRules(repo) };
    };
    const { steps, outs } = seedRun(['install', 'update', 'update'], 'skill markdown-style\nskill devops\nrule markdown-docs\nrule devops-conventions\n', { args: [[], ['--installed-only'], ['--installed-only']], each });
    const first = stepAt(steps, 1);
    const second = stepAt(steps, 2);
    assert.strictEqual(first.md, fs.readFileSync(path.join(ROOT, 'stack', 'rules', 'markdown-docs.md'), 'utf8'), 'the older copy is the stack\'s current one now');
    assert.ok(first.lib.includes('markdown-docs'), `and recorded: ${first.lib.join(',')}`);
    assert.match(outAt(outs, 1), /taking over a copy the stamp did not record: rule markdown-docs/, outAt(outs, 1));
    assert.doesNotMatch(outAt(outs, 1), /rule kept: markdown-docs/, outAt(outs, 1));
    assert.strictEqual(first.devops, own, 'the project\'s own devops-conventions is not rewritten');
    assert.ok(!first.lib.includes('devops-conventions'), `nor recorded: ${first.lib.join(',')}`);
    assert.match(outAt(outs, 1), /!! rule kept: devops-conventions/, outAt(outs, 1));
    assert.deepStrictEqual(second, first, 'a re-run changes nothing');
    assert.doesNotMatch(outAt(outs, 2), /taking over a copy/, 'and takes nothing over again');
});
// installer:F2 - a retired name is pruned only where the stack's own record holds it: a project's own untracked copy under one
// of the generic retired names (skill `frontend`, seat `mobile-implementer.md`, hook `inject-code-style.js`) survives, and a
// copy the ledger records at its hash still goes.
test('seed update (audit F2): a retired skill, seat or hook the record does not hold is the project\'s own and is kept; a recorded, unedited one is pruned', POSIX_ONLY, () =>
{
    const prepare = (repo: string) =>
    {
        write(repo, '.claude/rules/alfred-interaction.md');
        write(repo, '.claude/skills/frontend/SKILL.md', skill('frontend'));
        write(repo, '.claude/agents/mobile-implementer.md', '---\nname: mobile-implementer\n---\nmine\n');
        write(repo, '.claude/hooks/inject-code-style.js', '// mine\n');
        write(repo, '.claude/hooks/require-convention-skill.js', '// the stack wrote this\n');
        write(repo, '.claude/alfred-code.stamp', `version: 2.0.0\nsha: 0000000\nhooks-route: copy\nmanaged-files: hooks/require-convention-skill.js=${hashItem(path.join(repo, '.claude/hooks/require-convention-skill.js'))}\n`);
    };
    const each = (repo: string) => ({
        skill: fs.existsSync(path.join(repo, '.claude/skills/frontend')), agent: fs.existsSync(path.join(repo, '.claude/agents/mobile-implementer.md')),
        mine: fs.existsSync(path.join(repo, '.claude/hooks/inject-code-style.js')), theirs: fs.existsSync(path.join(repo, '.claude/hooks/require-convention-skill.js')),
    });
    const { steps, outs } = seedRun(['update', 'update'], '', { env: COPY_ROUTE, args: ['--installed-only'], prepare, each });
    assert.deepStrictEqual(stepAt(steps, 0), { skill: true, agent: true, mine: true, theirs: false }, outAt(outs, 0));
    assert.match(outAt(outs, 0), /!! skill kept: frontend/, outAt(outs, 0));
    assert.match(outAt(outs, 0), /!! hook kept: inject-code-style\.js/, outAt(outs, 0));
    assert.deepStrictEqual(stepAt(steps, 1), stepAt(steps, 0), 'a re-run changes nothing');
});
// Shape 4 (2.1.0 Task 3): a legacy copy-route install that never wrote a stamp - old-name copies, the stack's
// hooks copied and wired, an old seat, a rule, the stack's env key - and beside them a project's own skill. The
// state is `legacy-unstamped`, update's to take: its picks come off disk under their new names, the old
// copies go, the stamp is written, and the project's own skill is neither touched nor recorded.
function unstampedLegacy(repo: string)
{
    for (const n of ['project-solve-task', 'project-commit-checkpoint', 'project-stack-usage-analyzer']) write(repo, `.claude/skills/${n}/SKILL.md`, shippedSkill(n));
    write(repo, '.claude/skills/markdown-style/SKILL.md', skill('markdown-style'));
    // M3: a generic catalog name carrying the stack's own heading (its shipped name and description) is the
    // stack's copy; `markdown-style` above, in words of its own, is the project's (a legacy tree cannot tell).
    write(repo, '.claude/skills/typescript/SKILL.md', fs.readFileSync(path.join(import.meta.dirname, '..', 'stack', 'skills', 'typescript', 'SKILL.md'), 'utf8').replace(/\n---\n[\s\S]*$/, '\n---\nan older body\n'));
    write(repo, '.claude/skills/my-own-helper/SKILL.md', skill('my-own-helper'));
    for (const n of ['guard-catastrophic-rm', 'guard-read-whole-file', 'hook-prelude']) write(repo, `.claude/hooks/${n}.js`, '// old\n');
    write(repo, '.claude/agents/ci-failure-diagnoser.md', shipped('agents/ci-failure-diagnoser.md'));
    write(repo, '.claude/rules/alfred-interaction.md');
    write(repo, '.claude/settings.json', JSON.stringify({
        env: { ALFRED_CODE_DOCS_PATH: '.claude/docs', MY_OWN_KEY: 'mine' },
        hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: '"$CLAUDE_PROJECT_DIR/.claude/hooks/guard-catastrophic-rm.js"' }] },
            { matcher: 'Bash', hooks: [{ type: 'command', command: 'node my-own-check.js' }] }] },
    }, null, 2));
}
test('seed update --installed-only over an UNSTAMPED legacy install: picks under their new names, old copies gone, the project\'s own skill untouched, and a re-run is quiet', skipWithout('v1.3.0'), () =>
{
    const before = { state: null as string | null };
    // The first run installs the core and the locked three, so the re-run's listing names them - with no
    // listing at all the read is blind, and a blind read carries the stamp's picks verbatim at the end.
    const listed = JSON.stringify(['alfred-code', 'alfred-navigation', 'alfred-documentation', 'alfred-memory'].map((n) => ({ id: `${n}@envoydev`, version: '2.1.0', scope: 'project', enabled: true })));
    const { steps, outs } = seedRun(['update', 'update'], '', {
        args: ['--installed-only'],
        prepare: (repo: string) => { unstampedLegacy(repo); before.state = installState(repo); },
        each: (repo: string, i: number) =>
        {
            if (i === 0) fs.writeFileSync(path.join(path.dirname(repo), 'plugins.json'), listed);
            return { ...inspect(repo), mine: fs.readFileSync(path.join(repo, '.claude', 'skills', 'my-own-helper', 'SKILL.md'), 'utf8'),
                markdownStyle: fs.readFileSync(path.join(repo, '.claude', 'skills', 'markdown-style', 'SKILL.md'), 'utf8'),
                state: installState(repo) };
        },
    });
    assert.strictEqual(before.state, 'legacy-unstamped');
    const first = stepAt(steps, 0);
    const second = stepAt(steps, 1);
    assert.strictEqual(first.state, 'installed', 'the update wrote the stamp');
    const names = (list: string[]) => list.map((e) => e.split('@')[0]);
    for (const n of ['task-solve', 'habits-commit-checkpoint', 'capture-usage-report', 'typescript'])
        assert.ok(names(first.pickedSkills).includes(n), `${n} is a pick: ${first.pickedSkills.join(',')}`);
    // M3: the generic name in words of its own is never taken over: not a pick, not rewritten, not recorded.
    assert.ok(![...first.pickedSkills, ...first.librarySkills].some((e) => /^markdown-style\b/.test(e)), `markdown-style is recorded: ${first.pickedSkills.join(',')}`);
    assert.strictEqual(first.markdownStyle, skill('markdown-style'), 'the project\'s own markdown-style is not rewritten');
    assert.match(outAt(outs, 0), /skill kept[^\n]*markdown-style/, outAt(outs, 0));
    assert.ok(names(first.pickedAgents).includes('issue-diagnoser-ci'), first.pickedAgents.join(','));
    const old = new Set([...Object.keys(RENAMED.skills), ...Object.keys(RENAMED.agents)]);
    assert.deepStrictEqual([...first.skills, ...first.agents.map((f) => f.replace(/\.md$/, ''))].filter((n) => old.has(n)), [], 'every old copy is pruned');
    assert.ok(first.skills.includes('my-own-helper'), `the project's own skill stays: ${first.skills.join(' ')}`);
    assert.strictEqual(first.mine, skill('my-own-helper'), 'and is not rewritten');
    assert.ok(![...first.pickedSkills, ...first.librarySkills].some((e) => /my-own-helper/.test(e)), 'nor recorded as a stack pick');
    // The key held the old default over no docs at all - nothing moves, and the retired key goes (2.8.0).
    assert.strictEqual(first.settings.env.ALFRED_CODE_DOCS_PATH, undefined, 'the retired key goes');
    assert.match(outAt(outs, 0), /env: ALFRED_CODE_DOCS_PATH '\.claude\/docs' removed \(the docs root is \.alfred\/docs\)/, outAt(outs, 0));
    assert.strictEqual(first.settings.env.MY_OWN_KEY, 'mine');
    const wired = JSON.stringify(first.settings.hooks || {});
    assert.ok(!wired.includes('.claude/hooks/guard-'), `the old copy's wiring goes with its file: ${wired}`);
    assert.ok(wired.includes('node my-own-check.js'), `the project's own hook stays wired: ${wired}`);
    assert.strictEqual(renamedLines(outAt(outs, 0)).length, 4, renamedLines(outAt(outs, 0)).join('\n'));
    assert.deepStrictEqual(renamedLines(outAt(outs, 1)), [], 'the re-run has nothing left to rename');
    assert.deepStrictEqual([second.pickedSkills, second.pickedAgents, second.skills, second.agents, second.settings], [first.pickedSkills, first.pickedAgents, first.skills, first.agents, first.settings], 'the re-run changes nothing');
});
// A project's own skill alone is no install to update: --installed-only refuses it as it refuses an empty tree.
test('seed update --installed-only: a project holding only its own skills is not installed', POSIX_ONLY, () =>
{
    const { code, err, result } = seedRun('update', '', {
        args: ['--installed-only'], failOk: true,
        prepare: (repo: string) => { for (const n of ['my-own-helper', 'another-one']) write(repo, `.claude/skills/${n}/SKILL.md`, skill(n)); },
        inspect: (repo: string) => ({ stamp: fs.existsSync(path.join(repo, '.claude', 'alfred-code.stamp')), skills: fs.readdirSync(path.join(repo, '.claude', 'skills')).sort() }),
    });
    assert.strictEqual(code, 1, err);
    assert.match(err, /--installed-only found nothing installed/);
    assert.deepStrictEqual(result, { stamp: false, skills: ['another-one', 'my-own-helper'] });
});
// A selection line - a walk's file or an --add / --drop - naming an old item names the new one.
test('seed install --selection and update --add: a line naming an old item installs the new one', POSIX_ONLY, () =>
{
    const { result: r, out } = seedRun('install', 'skill markdown-style\nskill project-stack-usage-analyzer\nagent ci-failure-diagnoser\nrule markdown-docs\n', { inspect });
    assert.ok(r.pickedSkills.includes('capture-usage-report') && r.skills.includes('capture-usage-report'), `${r.pickedSkills} | ${r.skills}`);
    assert.ok(r.pickedAgents.includes('issue-diagnoser-ci') && r.agents.includes('issue-diagnoser-ci'), `${r.pickedAgents} | ${r.agents}`);
    assert.ok(renamedLines(out).includes('==> renamed: skill project-stack-usage-analyzer -> capture-usage-report'), out);

    const listing = JSON.stringify([{ id: 'alfred-code@envoydev', version: '2.0.0', scope: 'project', enabled: true }]);
    const prepare = (repo: string) =>
    {
        write(repo, '.claude/rules/alfred-interaction.md');
        write(repo, '.claude/alfred-code.stamp', 'version: 2.0.0\nsha: 0000000\npicked-skills: markdown-style@alfred-code\npicked-agents: security-auditor@alfred-code\n');
    };
    const add = seedRun('update', 'skill markdown-style\n', { plugins: listing, args: ['--installed-only', '--add', 'skill project-stack-usage-analyzer'], prepare, inspect });
    assert.ok(add.result.skills.includes('capture-usage-report'), add.result.skills.join(' '));
    assert.ok(!add.out.includes('names nothing this release ships'), 'an old name is carried, never reported as unknown');

    // M3: a --drop naming the old item drops the new one - its copy, its pick, a seat's switch-off.
    const drop = seedRun(['install', 'update'], 'skill markdown-style\nskill capture-usage-report\nagent issue-diagnoser-ci\nrule markdown-docs\n', {
        plugins: listing, args: [[], ['--installed-only', '--drop', 'skill project-stack-usage-analyzer', '--drop', 'agent ci-failure-diagnoser']], each: inspect,
    });
    const before = stepAt(drop.steps, 0);
    const after = stepAt(drop.steps, 1);
    assert.ok(before.skills.includes('capture-usage-report') && before.pickedAgents.includes('issue-diagnoser-ci'), 'the install carries both');
    assert.ok(!after.skills.includes('capture-usage-report') && !after.pickedSkills.includes('capture-usage-report'), `the dropped copy and pick are gone: ${after.skills} | ${after.pickedSkills}`);
    assert.ok(!after.pickedAgents.some((e) => /diagnoser/.test(e)), after.pickedAgents.join(','));
    assert.ok(!after.agents.includes('issue-diagnoser-ci'), `the dropped seat's copy is gone: ${after.agents}\n${outAt(drop.outs, 1)}`);
    assert.deepStrictEqual(((after.local.permissions || {}).deny || []).filter((d: string) => /^Agent\(/.test(d)), [], 'and no row names it');
});
