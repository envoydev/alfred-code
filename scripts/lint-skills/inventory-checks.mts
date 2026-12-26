// The checks that hold the inventories to one another: backticked names, the page's rows, the headline counts, the versions, the usage
// policy's stamp, the secret words and the rule loader (checks 2, 3, 6, 8 to 14, 18, 21, 29, 31 and 73). Pure.
import crypto from 'crypto';
import { LOCKED_RULES, parts, pathGlob, pathsOf, render } from '../../stack/hooks/rules-session-command.mts';
import { MAX_SHIPPED_RULE_PARTS, NON_SKILL_TOKENS } from './constants.mts';
import { AGENT_CITE, NAME_TOKEN, VENDORED_LABEL } from './constants-patterns.mts';
import type { HtmlRows, KnownNames, LintContext, NameRows, TextFile } from './types.mts';

/** Every name of a manifest list, the rows switched off included. */
export const allNames = (rows: NameRows): Set<string> => new Set([...rows.active, ...rows.commented]);

/** Both directions of one set against another, each finding naming the side that lacks the entry. */
export function parityFindings(what: string, [leftLabel, left]: [string, ReadonlySet<string>], [rightLabel, right]: [string, ReadonlySet<string>]): string[]
{
    return [
        ...[...left].filter((name) => !right.has(name)).map((name) => `${what} '${name}' is in ${leftLabel} but not ${rightLabel}`),
        ...[...right].filter((name) => !left.has(name)).map((name) => `${what} '${name}' is in ${rightLabel} but not ${leftLabel}`),
    ];
}

/** Checks 2 and 3: every skill folder is an active manifest row, and every active row of this repo has its folder. */
export function registrationFindings(dirs: readonly string[], active: ReadonlyMap<string, string>, house: string): string[]
{
    return [
        ...dirs.filter((dir) => !active.has(dir)).map((dir) => `skills/${dir} is not registered in the installer SKILLS block`),
        ...[...active].filter(([skill, repo]) => repo === house && !dirs.includes(skill))
            .map(([skill]) => `SKILLS registers ${house}|${skill} but skills/${skill}/ does not exist`),
    ];
}

/**
 * Checks 6 and 18: every backticked hyphenated token resolves to a known name or to NON_SKILL_TOKENS.
 * A lower-case token nothing knows is a typo or rename rot. A capitalized one (`Content-Type`, a ticket id) is a finding only
 * when it collides with a known name in another casing.
 * @returns The findings, and the allowed tokens met on the way (check 11 reports the ones no file uses).
 */
export function tokenFindings(files: readonly TextFile[], { known, kinds, casing }: KnownNames): { findings: string[]; matched: Set<string> }
{
    const byLower = new Map([...known].map((name) => [name.toLowerCase(), name]));
    const findings: string[] = [];
    const matched = new Set<string>();
    for (const { file, text } of files)
        for (const m of text.matchAll(NAME_TOKEN))
        {
            const token = m[1] ?? '';
            if (NON_SKILL_TOKENS.has(token)) { matched.add(token); continue; }
            if (known.has(token)) continue;
            const collision = byLower.get(token.toLowerCase());
            if (token === token.toLowerCase())
                findings.push(`${file} references \`${token}\` - not a known ${kinds} (typo? add to NON_SKILL_TOKENS if intentional)`);
            else if (collision)
                findings.push(`${file} references \`${token}\` - wrong casing for ${casing}'${collision}'`);
        }
    return { findings, matched };
}

/** Check 11: an allowed token no scanned file backticks is a dead entry (a `dev-log` left behind after its trigger word went). */
export const deadTokenFindings = (matched: ReadonlySet<string>): string[] => [...NON_SKILL_TOKENS].filter((token) => !matched.has(token))
    .map((token) => `NON_SKILL_TOKENS lists '${token}' but no skill file / template / rule backticks it - dead allowlist entry, remove it`);

/** Check 13: a seat's backticked names. Tool names and code identifiers are single words, so the hyphen leaves them out. */
export function agentCiteFindings(label: string, text: string, known: ReadonlySet<string>): string[]
{
    return [...text.matchAll(AGENT_CITE)].map((m) => m[1] ?? '').filter((token) => !known.has(token) && !NON_SKILL_TOKENS.has(token))
        .map((token) => `${label} references skill \`${token}\` - not a local skill dir or a manifest selector`);
}

/** Checks 8 to 10: the page's skill, plugin and MCP rows against the manifest. */
export function pageRowFindings(html: HtmlRows, { dirs, primary, HOUSE_REPO, pluginsManifest, mcpsManifest }: Pick<LintContext, 'dirs' | 'primary' | 'HOUSE_REPO' | 'pluginsManifest' | 'mcpsManifest'>): string[]
{
    const thirdParty = [...primary.active].filter(([, repo]) => repo !== HOUSE_REPO).map(([name]) => name);
    const inventory = new Set([...thirdParty, ...primary.commented.keys()]);
    const plugins = allNames(pluginsManifest);
    const mcps = allNames(mcpsManifest);
    return [
        ...[...html.house].filter((name) => !dirs.includes(name)).map((name) => `HTML house row '${name}' has no skills/${name}/ directory`),
        ...dirs.filter((dir) => !html.house.has(dir)).map((dir) => `skills/${dir} is missing from the HTML house section`),
        ...thirdParty.filter((name) => !html.repoSkills.has(name)).map((name) => `manifest skill '${name}' is missing from the HTML repository section`),
        ...[...html.repoSkills].filter((name) => !inventory.has(name)).map((name) => `HTML repository row '${name}' is not in the installer manifests (active or commented)`),
        ...[...pluginsManifest.active].filter((name) => !html.plugins.has(name)).map((name) => `active plugin '${name}' is missing from the HTML inventory`),
        ...[...html.plugins].filter((name) => !plugins.has(name)).map((name) => `HTML references plugin '${name}' which is not in the installer PLUGINS block (active or commented)`),
        ...[...mcpsManifest.active].filter((name) => !html.mcps.has(name)).map((name) => `active MCP '${name}' is missing from the HTML inventory`),
        ...[...html.mcps].filter((name) => !mcps.has(name)).map((name) => `HTML lists MCP '${name}' which is not in the installer MCPS block (active or commented)`),
    ];
}

/** Check 12b: the page's hook rows and its hook count against the manifest's hook files. One hook wired on two tools is one hook. */
export function pageHookFindings(html: string, rows: ReadonlySet<string>, hookFiles: ReadonlySet<string>): string[]
{
    const hooks = new Set([...hookFiles].map((file) => file.replace(/\.js$/, '')));
    const count = /id="c-hooks">(\d+)</.exec(html)?.[1];
    const findings = [
        ...[...hooks].filter((name) => !rows.has(name)).map((name) => `active hook '${name}' is missing from the alfred-code.html Stack hooks section`),
        ...[...rows].filter((name) => !hooks.has(name)).map((name) => `alfred-code.html Stack hooks row '${name}' is not in the installer HOOKS block`),
    ];
    if (count === undefined) findings.push('alfred-code.html: no c-hooks count element found to verify against the HOOKS array');
    else if (Number(count) !== hookFiles.size) findings.push(`alfred-code.html: c-hooks count is ${count} but the installer holds ${hookFiles.size} hooks`);
    return findings;
}

/** Check 12: the README's headline counts, each a table cell ('| **Skills** | 67 |') or inline ('| **Skills** (67) |'). */
export function headlineFindings(readme: string, counts: readonly (readonly [string, number])[]): string[]
{
    return counts.flatMap(([label, expected]) =>
    {
        const m = new RegExp(`\\*\\*${label}[^*]*\\*\\*\\s*(?:\\((\\d+)\\)|\\|\\s*(\\d+))`).exec(readme);
        if (!m) return [`README.md: no headline '${label}' count found to verify against the manifests`];
        const got = Number(m[1] ?? m[2]);
        return got === expected ? [] : [`README.md: headline ${label} count is ${got} but the installer holds ${expected}`];
    });
}

/**
 * Check 14: no 'Vendored from' label on a house dotnet-* skill, in its files or on a dotnet-* line of the page. The ponytail row's
 * own note stands on a line that names no dotnet-* skill.
 */
export function vendoredFindings(files: readonly TextFile[], page: string): string[]
{
    return [
        ...files.filter(({ text }) => VENDORED_LABEL.test(text))
            .map(({ file }) => `${file} contains a 'Vendored from' label - house dotnet-* skills are original work, drop the provenance note`),
        ...page.split('\n').filter((line) => /dotnet-/.test(line) && VENDORED_LABEL.test(line))
            .map(() => `alfred-code.html has a dotnet-* line with a 'Vendored from' label - house dotnet-* skills are original work`),
    ];
}

/** Check 21: one version in setup-plugin's manifest, the generated root manifest and package.json. */
export function versionFindings(plugin: unknown, root: unknown, repoPackage: unknown): string[]
{
    if (!plugin) return ['setup-plugin/.claude-plugin/plugin.json has no version - the release workflow tags each release from it'];
    return [
        ...(plugin === root ? [] : [`version drift: setup-plugin plugin.json '${plugin}' vs .claude-plugin/plugin.json '${root}' - run \`npm run plugin-manifest\`; the plugin and the release must carry ONE version`]),
        ...(plugin === repoPackage ? [] : [`version drift: package.json '${repoPackage}' vs setup-plugin plugin.json '${plugin}' - package.json carries the plugin's version`]),
    ];
}

/** Check 31 over one hook file: its copy of the secret-key words is the catalog's, byte for byte. */
export function secretWordsFindings(file: string, source: string, pattern: unknown): string[]
{
    const copy = /const SECRET_KEY_SOURCE = '([^']*)'/.exec(source);
    if (!copy) return [`${file}: no \`const SECRET_KEY_SOURCE = '...'\` literal - the environment.json parity check has nothing to compare`];
    return copy[1] === pattern ? [] : [`${file} SECRET_KEY_SOURCE '${copy[1]}' differs from meta/environment.json secret_key_pattern '${pattern}'`];
}

/** Check 29, the stamp: the usage policy's `policy-rev` line is the hash of the block below it. */
export function policyStampFindings(text: string): string[]
{
    const label = 'capture-awareness/references/agents.md';
    const lines = text.split('\n');
    const start = lines.findIndex((line) => line.startsWith('## Usage policy (fixed'));
    if (start < 0) return [`${label} has no \`## Usage policy (fixed ...)\` heading - the stamped block moved or was renamed`];
    const declared = /policy-rev:\s*([0-9a-f]{8})/.exec(lines[start + 1] ?? '')?.[1];
    if (!declared) return [`${label}: the usage-policy block carries no \`<!-- policy-rev: ... -->\` line directly under its heading`];
    const rest = lines.slice(start + 2);
    const end = rest.findIndex((line) => line.startsWith('## '));
    const actual = crypto.createHash('sha1').update(rest.slice(0, end === -1 ? rest.length : end).join('\n').trim()).digest('hex').slice(0, 8);
    return declared === actual ? [] : [`${label}: policy-rev is ${declared} but the block hashes to ${actual} - the stamped policy changed, so bump the rev (projects compare their generated copy against it)`];
}

/** Check 73: the shipped pathless rules fit their parts of the loader, every shipped glob compiles, and the locked lists agree. */
export function ruleLoaderFindings(rules: readonly TextFile[], locked: readonly string[]): string[]
{
    const always = rules.filter(({ text }) => !pathsOf(text).length)
        .map(({ file, text }) => ({ name: file.replace(/\.md$/, ''), rel: `.alfred/stack/rules/${file}`, text: render(text) }));
    // Packed with the canary's natives line, as an install's part 1 carries it (2026-11-22: lint read 3 parts, an install 4).
    const count = parts(always, { natives: ['alfred-rules'] }).parts.length;
    const findings = count > MAX_SHIPPED_RULE_PARTS ? [`the shipped pathless rules take ${count} rule-loader parts, over ${MAX_SHIPPED_RULE_PARTS} of its 5 - trim a rule (check 73)`] : [];
    for (const { file, text } of rules)
        for (const glob of pathsOf(text))
            if (!pathGlob(glob)) findings.push(`${file}: glob '${glob}' opens with ! or leaves a [ or { open, which the rule loader cannot match (check 73)`);
    if ([...locked].sort().join() !== [...LOCKED_RULES].sort().join())
        findings.push(`rules-session-command.mts LOCKED_RULES (${LOCKED_RULES.join(', ')}) differs from recommendations.json always.rules (check 73)`);
    return findings;
}
