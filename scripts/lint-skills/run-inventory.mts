// The lint's first runs: the skill folders, the names their files carry, the inventory page and the headline counts (checks 1 to 3, 6,
// 8 to 12d and 18). Each run reads through effects.mts, asks a pure check and flags what it found; skillsAndTokens fills the context.
import path from 'path';
import { BRAND } from '../install/brand.mts';
import { AGENTS_TEMPLATE } from './constants.mts';
import { localSkillDirs, parseStackHtml, readStackManifest, repoRel, repoText, ruleFiles, seatFiles, skillBody, skillTexts } from './effects.mts';
import { flag, flagAll } from './findings.mts';
import { skillFrontmatter } from './frontmatter-checks.mts';
import { allNames, deadTokenFindings, headlineFindings, pageHookFindings, pageRowFindings, parityFindings, registrationFindings, tokenFindings } from './inventory-checks.mts';
import { manifestFileList, manifestFlatSet, manifestSkillMap } from './manifest.mts';
import type { LintContext } from './types.mts';

/** Checks 1, 2, 3 and 6: every skill folder loads, is registered, and every backticked name in a skill file resolves. */
export function skillsAndTokens(ctx: LintContext): void
{
    ctx.dirs = localSkillDirs();
    ctx.raw = readStackManifest();
    ctx.primary = manifestSkillMap(ctx.raw.skills);
    // The manifest's SKILLS rows name this repo's own skills by its GitHub slug.
    ctx.HOUSE_REPO = BRAND.slug;
    ctx.manualSkills = new Set();
    ctx.modelOnlySkills = new Set();
    for (const dir of ctx.dirs)
    {
        const text = skillBody(dir);
        if (text === undefined) { flag(`skills/${dir}/ has no SKILL.md`); continue; }
        const { findings, manual, modelOnly } = skillFrontmatter(dir, text);
        flagAll(findings);
        if (manual) ctx.manualSkills.add(dir);
        if (modelOnly) ctx.modelOnlySkills.add(dir);
    }
    flagAll(registrationFindings(ctx.dirs, ctx.primary.active, ctx.HOUSE_REPO));

    // A catalog MCP server is a known name too, so a body's backticked server name is never a missing skill.
    ctx.known = new Set([...ctx.dirs, ...ctx.primary.active.keys(), ...ctx.primary.commented.keys(), ...(ctx.raw.mcps || []).map((row) => row.name)]);
    const files = skillTexts(ctx.dirs).map(({ file, text }) => ({ file: repoRel(file), text }));
    const { findings, matched } = tokenFindings(files, { known: ctx.known, kinds: 'skill', casing: 'skill ' });
    ctx.matchedNonSkill = matched;
    flagAll(findings);
}

/** Checks 8 to 11 and 18: the inventory page agrees with the manifest, and the base template and the rules name only known names. */
export function htmlInventory(ctx: LintContext): void
{
    ctx.html = parseStackHtml();
    ctx.pluginsManifest = manifestFlatSet(ctx.raw.plugins, (row) => row.id.split('@')[0] ?? '');
    ctx.mcpsManifest = manifestFlatSet(ctx.raw.mcps, (row) => row.name);

    // A template or a rule rightly names plugins, MCPs and seats as well as skills.
    const known = new Set([...ctx.known, ...allNames(ctx.pluginsManifest), ...allNames(ctx.mcpsManifest), ...seatFiles().map(({ file }) => file.replace(/\.md$/, ''))]);
    const template = repoRel(AGENTS_TEMPLATE);
    const files = [{ file: template, text: repoText(template) }, ...ruleFiles().map(({ file, text }) => ({ file: path.join('stack', 'rules', file), text }))];
    const { findings, matched } = tokenFindings(files, { known, kinds: 'skill/plugin/MCP/agent', casing: '' });
    for (const token of matched) ctx.matchedNonSkill.add(token);
    flagAll(findings);
    flagAll(pageRowFindings(ctx.html, ctx));
    flagAll(deadTokenFindings(ctx.matchedNonSkill));
}

/** Checks 12, 12b and 12d: the page's hooks, the README's headline counts, and the seat and rule files against the manifest. */
export function countsAndManifests(ctx: LintContext): void
{
    const hookFiles = new Set(manifestFileList(ctx.raw.hooks));
    const seats = manifestFileList(ctx.raw.agents);
    const rules = manifestFileList(ctx.raw.rules);
    flagAll(pageHookFindings(repoText('docs/alfred-code.html'), ctx.html.hooks, hookFiles));
    flagAll(headlineFindings(repoText('README.md'), [
        ['Skills', ctx.primary.active.size],
        ['Plugins', ctx.pluginsManifest.active.size],
        ['Hooks', hookFiles.size],
        ['Agents', seats.length],
        ['Rules', rules.length],
    ]));
    // A drift here is a committed seat or rule that never installs, or a seed that fetches one that is gone.
    flagAll(parityFindings('agent file', ['agents/', new Set(seatFiles().map(({ file }) => file))], ['stack-manifest.json agents', new Set(seats)]));
    flagAll(parityFindings('rule file', ['rules/', new Set(ruleFiles().map(({ file }) => file))], ['stack-manifest.json rules', new Set(rules)]));
}
