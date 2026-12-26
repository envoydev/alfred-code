// The parity lint's inventory decisions on plain values: names, page rows, counts, versions, stamps, frontmatter and the page's scripts.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import { descriptionFindings, ruleFrontmatterFindings, seatFrontmatterFindings, skillFrontmatter, skillGrantFindings } from '../scripts/lint-skills/frontmatter-checks.mts';
import { frontmatterMapping, preloadedSkills } from '../scripts/lint-skills/frontmatter-yaml.mts';
import { agentCiteFindings, deadTokenFindings, headlineFindings, pageHookFindings, pageRowFindings, parityFindings, policyStampFindings, registrationFindings, ruleLoaderFindings, secretWordsFindings, tokenFindings, vendoredFindings, versionFindings } from '../scripts/lint-skills/inventory-checks.mts';
import { inlineScripts, rowStringFindings, scriptParseFinding, stackHtmlRows } from '../scripts/lint-skills/page-checks.mts';
import { coreDependencyFindings, manifestEntryFindings, mcpEntryFindings } from '../scripts/lint-skills/plugin-checks.mts';
import { preloadScopeFindings } from '../scripts/lint-skills/seat-checks.mts';
import { LOCKED_RULES } from '../stack/hooks/rules-session-command.mts';

const names = (...list: string[]): Set<string> => new Set(list);

test('checks 2 and 3: a folder with no row and a row with no folder are findings, another repo\'s row is none', () =>
{
    const active = new Map([['here', 'us/repo'], ['gone', 'us/repo'], ['theirs', 'other/repo']]);
    assert.deepEqual(registrationFindings(['here', 'new'], active, 'us/repo'), [
        'skills/new is not registered in the installer SKILLS block',
        'SKILLS registers us/repo|gone but skills/gone/ does not exist',
    ]);
});

test('checks 6 and 18: an unknown lower-case token and a wrong casing are findings, an unrelated capitalized one is none', () =>
{
    const text = '`known-one` `Known-One` `no-such-name` `Content-Type` `auto-mode` `single`';
    const { findings, matched } = tokenFindings([{ file: 'a.md', text }], { known: names('known-one'), kinds: 'skill', casing: 'skill ' });
    assert.deepEqual(findings, [
        "a.md references `Known-One` - wrong casing for skill 'known-one'",
        'a.md references `no-such-name` - not a known skill (typo? add to NON_SKILL_TOKENS if intentional)',
    ]);
    assert.deepEqual([...matched], ['auto-mode']);
    assert.ok(!deadTokenFindings(matched).some((line) => line.includes("'auto-mode'")), 'a token some file uses is alive');
    assert.ok(deadTokenFindings(names()).some((line) => line.includes("'auto-mode'")), 'one no file uses is dead');
});

test('check 13: a seat cites known skills only', () =>
{
    assert.deepEqual(agentCiteFindings('agents/a.md', '`known-one` `gone-one` `Edit`', names('known-one')),
        ['agents/a.md references skill `gone-one` - not a local skill dir or a manifest selector']);
});

test('checks 8 to 10: the page and the manifest name each other\'s missing rows', () =>
{
    const html = { house: names('ours', 'ghost'), houseManual: names(), houseModelOnly: names(), repoSkills: names('stray'), plugins: names('p-off', 'p-ghost'), mcps: names('m-ghost'), hooks: names() };
    const found = pageRowFindings(html, {
        dirs: ['ours', 'unlisted'],
        primary: { active: new Map([['ours', 'us/repo'], ['theirs', 'other/repo']]), commented: new Map() },
        HOUSE_REPO: 'us/repo',
        pluginsManifest: { active: names('p-on'), commented: names('p-off') },
        mcpsManifest: { active: names('m-on'), commented: names() },
    });
    assert.deepEqual(found, [
        "HTML house row 'ghost' has no skills/ghost/ directory",
        'skills/unlisted is missing from the HTML house section',
        "manifest skill 'theirs' is missing from the HTML repository section",
        "HTML repository row 'stray' is not in the installer manifests (active or commented)",
        "active plugin 'p-on' is missing from the HTML inventory",
        "HTML references plugin 'p-ghost' which is not in the installer PLUGINS block (active or commented)",
        "active MCP 'm-on' is missing from the HTML inventory",
        "HTML lists MCP 'm-ghost' which is not in the installer MCPS block (active or commented)",
    ]);
});

test('check 12b: hook rows and the hook count, with and without a count on the page', () =>
{
    assert.deepEqual(pageHookFindings('<b id="c-hooks">2</b>', names('a', 'b'), names('a.js', 'b.js')), []);
    assert.deepEqual(pageHookFindings('<b id="c-hooks">1</b>', names('a', 'c'), names('a.js', 'b.js')), [
        "active hook 'b' is missing from the alfred-code.html Stack hooks section",
        "alfred-code.html Stack hooks row 'c' is not in the installer HOOKS block",
        'alfred-code.html: c-hooks count is 1 but the installer holds 2 hooks',
    ]);
    assert.deepEqual(pageHookFindings('', names('a'), names('a.js')), ['alfred-code.html: no c-hooks count element found to verify against the HOOKS array']);
});

test('check 12: a headline count is read from a table cell or inline, and a missing one is a finding', () =>
{
    const readme = '| **Skills** | 67 |\n| **Hooks** (21) |\n';
    assert.deepEqual(headlineFindings(readme, [['Skills', 67], ['Hooks', 20], ['Rules', 3]]), [
        'README.md: headline Hooks count is 21 but the installer holds 20',
        "README.md: no headline 'Rules' count found to verify against the manifests",
    ]);
});

test('check 12d: parity names the side that lacks the entry', () =>
{
    assert.deepEqual(parityFindings('rule file', ['rules/', names('a.md', 'b.md')], ['the manifest', names('b.md', 'c.md')]), [
        "rule file 'a.md' is in rules/ but not the manifest",
        "rule file 'c.md' is in the manifest but not rules/",
    ]);
});

test('check 14: the label is refused on a dotnet file and a dotnet line, an honest credit is not', () =>
{
    const files = [{ file: 'dotnet-a.md', text: 'Vendored from a kit' }, { file: 'dotnet-b.md', text: 'Adapted from a kit' }];
    const found = vendoredFindings(files, 'ponytail, vendored from x\ndotnet-a, vendored from x\n');
    assert.equal(found.length, 2, found.join('\n'));
    assert.match(found[0] ?? '', /^dotnet-a\.md contains/);
    assert.match(found[1] ?? '', /^alfred-code\.html has a dotnet-\* line/);
});

test('check 21: three files, one version', () =>
{
    assert.deepEqual(versionFindings('1.0.0', '1.0.0', '1.0.0'), []);
    assert.match(versionFindings(undefined, '1.0.0', '1.0.0').join('\n'), /^setup-plugin\/\.claude-plugin\/plugin\.json has no version/);
    const drift = versionFindings('1.0.1', undefined, '1.0.0');
    assert.match(drift[0] ?? '', /plugin\.json '1\.0\.1' vs \.claude-plugin\/plugin\.json 'undefined'/);
    assert.match(drift[1] ?? '', /package\.json '1\.0\.0' vs setup-plugin plugin\.json '1\.0\.1'/);
});

test('check 31: a hook file\'s copy of the secret-key words', () =>
{
    assert.deepEqual(secretWordsFindings('x.mts', "const SECRET_KEY_SOURCE = '(A|B)$';", '(A|B)$'), []);
    assert.match(secretWordsFindings('x.mts', "const SECRET_KEY_SOURCE = '(A)$';", '(A|B)$').join(), /differs from meta\/environment\.json/);
    assert.match(secretWordsFindings('x.mts', '', '(A|B)$').join(), /nothing to compare/);
});

test('check 29: the policy stamp is the hash of its block', () =>
{
    const rev = crypto.createHash('sha1').update('one\ntwo').digest('hex').slice(0, 8);
    const page = (stamp: string, tail = ''): string => `# x\n## Usage policy (fixed text)\n${stamp}\n\none\ntwo\n${tail}`;
    assert.deepEqual(policyStampFindings(page(`<!-- policy-rev: ${rev} -->`)), [], 'the block runs to the end of the file');
    assert.deepEqual(policyStampFindings(page(`<!-- policy-rev: ${rev} -->`, '\n## Next\nmore\n')), [], 'or to the next heading');
    assert.match(policyStampFindings(page('<!-- policy-rev: 00000000 -->')).join(), new RegExp(`the block hashes to ${rev}`));
    assert.match(policyStampFindings(page('no stamp')).join(), /carries no `<!-- policy-rev/);
    assert.match(policyStampFindings('# x\n').join(), /has no `## Usage policy/);
});

test('check 73: a glob the loader cannot match and a locked list that differs', () =>
{
    const rule = { file: 'r.md', text: "---\npaths:\n  - '!src/**'\n---\nbody\n" };
    assert.deepEqual(ruleLoaderFindings([], LOCKED_RULES), []);
    const found = ruleLoaderFindings([rule], LOCKED_RULES.slice(1));
    assert.equal(found.length, 2, found.join('\n'));
    assert.match(found[0] ?? '', /^r\.md: glob '!src\/\*\*'/);
    assert.match(found[1] ?? '', /differs from recommendations\.json/);
});

test('checks 1 and 18: a file with no block, no YAML or no mapping gives one finding', () =>
{
    const finding = (text: string): string => { const read = frontmatterMapping('x.md', text); return 'finding' in read ? read.finding : ''; };
    assert.equal(finding('body\n'), 'x.md has no YAML frontmatter block');
    assert.match(finding('---\ndescription: a: b\n---\n'), /^x\.md frontmatter is not valid YAML: /);
    assert.equal(finding('---\n- a\n---\n'), 'x.md frontmatter did not parse to a mapping');
    assert.deepEqual(preloadedSkills('---\nskills:\n  - csharp\n  - superpowers:tdd\n---\n'), ['csharp', 'tdd']);
    assert.deepEqual(preloadedSkills('---\ndescription: a: b\n---\n'), []);
});

test('check 1: a skill is named after its folder, and its two flags are read', () =>
{
    assert.deepEqual(skillFrontmatter('a', '---\nname: a\ndescription: Use when x\ndisable-model-invocation: true\n---\n'), { findings: [], manual: true, modelOnly: false });
    assert.deepEqual(skillFrontmatter('a', "---\nname: b\ndescription: ' '\nuser-invocable: false\n---\n"), {
        findings: ["skills/a/SKILL.md frontmatter name is 'b', expected 'a'", "skills/a/SKILL.md frontmatter has no non-empty 'description'"],
        manual: false,
        modelOnly: true,
    });
});

test('check 18: a rule needs a description or globs, a seat its name and the house keys', () =>
{
    assert.deepEqual(ruleFrontmatterFindings('r.md', "---\npaths:\n  - 'a'\n---\n"), []);
    assert.match(ruleFrontmatterFindings('r.md', '---\npaths: []\n---\n').join(), /^rules\/r\.md frontmatter needs a non-empty 'description'/);
    assert.deepEqual(seatFrontmatterFindings('s.md', '---\nname: s\ndescription: d\nmodel: sonnet\neffort: high\ntools: Read\n---\n'), []);
    assert.deepEqual(seatFrontmatterFindings('s.md', '---\nname: t\ndescription: d\nmodel: sonnet\neffort: high\n---\n'), [
        "agents/s.md frontmatter name is 't', expected 's'",
        "agents/s.md frontmatter has no non-empty 'tools'",
    ]);
});

test('checks 15 and 16: the backstop cap, the kind\'s own cap, and the Skill grant', () =>
{
    const long = descriptionFindings('skill', 'skills/a/SKILL.md', `---\nname: a\ndescription: ${'x'.repeat(1001)}\n---\n`);
    assert.equal(long.length, 2, long.join('\n'));
    assert.match(long[0] ?? '', /is 1001 chars \(> 1000\)/);
    assert.match(long[1] ?? '', /is 1001 chars \(> 160\)/);
    assert.deepEqual(descriptionFindings('skill', 'skills/a/SKILL.md', 'no block\n'), []);
    const told = 'Invoke the Skill tool first.\n';
    assert.equal(skillGrantFindings('agents/s.md', `---\ntools: Read\n---\n${told}`).length, 1);
    assert.deepEqual(skillGrantFindings('agents/s.md', `---\ntools: Read, Skill\n---\n${told}`), []);
});

test('check 60: a script\'s place on the page, and a placeholder the browser would drop', () =>
{
    const page = '<script src="x.js"></script>\n<script>\nconst a = "<b>ok</b> <data root>";\n</script>\n';
    const scripts = inlineScripts(page);
    assert.equal(scripts.length, 1, 'a src= script has no body here');
    const [script] = scripts;
    assert.ok(script);
    assert.match(scriptParseFinding('p.html', page, script, { status: 1, stderr: '[stdin]:2\nSyntaxError: x\n' }), /^p\.html:3 - its inline script fails node --check \(SyntaxError: x\)/);
    assert.match(scriptParseFinding('p.html', page, script, { status: null, stderr: '' }), /^p\.html:2 - .*\(exit null\)/);
    assert.deepEqual(rowStringFindings('p.html', page), ['p.html:3 - a row string holds `<data root>`, which the browser drops as an element - write &lt;data root&gt;']);
});

test('the page\'s tables read as name sets', () =>
{
    const rows = stackHtmlRows([
        'const house = {', '["a","x"],', '["b","y","manual"],', '["c","z","model-only"]', '};',
        'const repository = [', '["d","x","https://github.com/other/repo"],', '["claude-hud","x","https://github.com/jarrodwatts/claude-hud"]', '];',
        'const otherTools = [', '["m-one", "MCP server", "x", "y"],', '["p-tool", "plugin", "x", "/plugin install p-tool@market"]', '];',
        'const hooks = [', '["h-one", "x"]', '];',
    ].join('\n'));
    assert.deepEqual(rows, { house: names('a', 'b', 'c'), houseManual: names('b'), houseModelOnly: names('c'), repoSkills: names('d'), plugins: names('claude-hud', 'p-tool'), mcps: names('m-one'), hooks: names('h-one') });
});

test('checks 49, 50, 51 and 53: the generated manifest, the preloads, the companions and the server ban', () =>
{
    assert.deepEqual(manifestEntryFindings({ name: 'x' }, { name: 'x' }, false), []);
    assert.equal(manifestEntryFindings({ name: 'x', renames: {} }, { name: 'x' }, true).length, 3);
    assert.deepEqual(preloadScopeFindings([{ file: 'a.md', block: 'x', wanted: 'x' }, { file: 'b.md', block: 'x', wanted: 'y' }, { file: 'c.md', problem: 'no block' }]),
        ['agent preload: b.md is not scoped to the placement - run `npm run scope-preloads`', 'agent preload: c.md - no block']);
    assert.match(coreDependencyFindings([], []).join(), /has no plugins\[\]/);
    assert.deepEqual(coreDependencyFindings([{ id: 'a@m', active: false }], ['a@m']), []);
    assert.equal(coreDependencyFindings([{ id: 'a@m', active: false }], ['b@m']).length, 2);
    assert.deepEqual(mcpEntryFindings({ name: 'core' }, []), []);
    assert.equal(mcpEntryFindings({ name: 'core', mcpServers: {} }, [{ name: 'one' }]).length, 2);
});
