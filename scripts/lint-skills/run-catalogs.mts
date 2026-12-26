// The lint's middle runs: the seats' and descriptions' checks, the graph, the versions, and the hand-edited catalogs in meta/ (checks 13
// to 16, 18 to 24, 28 to 32, 40, 42, 43 and 58). Each run reads through effects.mts, asks a pure check and flags what it found.
import { lintPreloadClaims } from './cites.mts';
import { lintEnvironmentCatalog, lintEvidenceCatalog, lintJudgmentCatalog, lintPluginSettings, lintSharedRules } from './catalog-checks.mts';
import { capabilityClaimFiles, envSeedSource, lintAgentServerFree, pluginComponentDirs, repoJson, repoRel, repoText, ruleFiles, seatFiles, skillBody, skillTexts, voiceSweep } from './effects.mts';
import { flag, flagAll } from './findings.mts';
import { descriptionFindings, ruleFrontmatterFindings, seatFrontmatterFindings, skillGrantFindings } from './frontmatter-checks.mts';
import { agentCiteFindings, allNames, policyStampFindings, secretWordsFindings, vendoredFindings, versionFindings } from './inventory-checks.mts';
import { lintInvocationFlags } from './page-checks.mts';
import { lintPluginComponents } from './plugin-checks.mts';
import { lintCapabilityClaims, lintOrchestrationRoster } from './prose-checks.mts';
import { lintAgentTools } from './seat-checks.mts';
import type { EnvCatalog, EnvMigrations, EvidenceCatalog, JudgmentCatalog, LintContext, PluginSettingsCatalog } from './types.mts';
import { errorMessage } from './values.mts';

/** Flags what `check` finds, or `<failed>: <why>` where one of its inputs cannot be read. */
function flagOr(failed: string, check: () => string[]): void
{
    try { flagAll(check()); }
    catch (err) { flag(`${failed}: ${errorMessage(err)}`); }
}

/** A catalog in meta/, or null with the finding that it cannot be read. */
function catalogOrFlag<T>(rel: string): T | null
{
    try { return repoJson<T>(rel); }
    catch (err) { flag(`${rel} is unreadable: ${errorMessage(err)}`); return null; }
}

/** Checks 13 to 16, 18, 19, 40 and 43: what the seats cite, claim, hold and declare, the provenance label and every description. */
export function citesAndDescriptions(ctx: LintContext): void
{
    const seats = seatFiles();
    const rules = ruleFiles();
    const skillDirs = new Set(ctx.dirs);
    for (const { file, text } of seats) flagAll(agentCiteFindings(`agents/${file}`, text, ctx.known));
    for (const { file, text } of seats) flagAll(lintPreloadClaims(file, text, skillDirs));

    const dotnet = skillTexts(ctx.dirs.filter((dir) => dir.startsWith('dotnet'))).map(({ file, text }) => ({ file: repoRel(file), text }));
    flagAll(vendoredFindings(dotnet, repoText('docs/alfred-code.html')));

    for (const dir of ctx.dirs) flagAll(descriptionFindings('skill', `skills/${dir}/SKILL.md`, skillBody(dir) ?? ''));
    for (const { file, text } of seats) flagAll(descriptionFindings('seat', `agents/${file}`, text));
    for (const { file, text } of seats)
    {
        const label = `agents/${file}`;
        flagAll(skillGrantFindings(label, text));
        flagAll(lintAgentTools(label, text));
        flagAll(lintAgentServerFree(label, text));
    }

    ctx.rulesChecked = rules.length;
    ctx.agentsChecked = seats.length;
    for (const { file, text } of rules) flagAll(ruleFrontmatterFindings(file, text));
    for (const { file, text } of seats) flagAll(seatFrontmatterFindings(file, text));
    flagAll(lintInvocationFlags({ manual: ctx.manualSkills, modelOnly: ctx.modelOnlySkills }, ctx.html));
}

/** Checks 20 to 23, 28 to 30, 32 and 42: the dependency graph, the one version, the plugin's components, and the catalogs with the sweeps. */
export function graphVersionsAndEvidence(ctx: LintContext): void
{
    if (ctx.stackGraph.readCommitted() !== ctx.stackGraph.serialize(ctx.stackGraph.buildStackGraph()))
        flag('stack-graph: meta/stack-graph.json is stale - run `node scripts/stack-graph.mts --write` and commit it');

    // The release workflow tags each release v<version> from setup-plugin's plugin.json, and the catalog serves the root one.
    const plugin = repoJson<Record<string, unknown>>('setup-plugin/.claude-plugin/plugin.json');
    flagAll(versionFindings(plugin['version'], rootVersion(), repoJson<{ version?: unknown }>('package.json').version));
    flagAll(lintPluginComponents(plugin, pluginComponentDirs()));

    const evidence = catalogOrFlag<EvidenceCatalog>('meta/evidence.json');
    if (!evidence) return;
    const rosters = { skills: new Set(ctx.dirs), mcps: allNames(ctx.mcpsManifest), plugins: allNames(ctx.pluginsManifest) };
    flagAll(lintEvidenceCatalog(evidence, rosters));
    flagOr('meta/plugin-settings.json is unreadable', () => lintPluginSettings(repoJson<PluginSettingsCatalog>('meta/plugin-settings.json'), rosters.plugins));
    flagOr('the capability-claim sweep could not run', () => lintCapabilityClaims(capabilityClaimFiles()));
    // The guided walks and the rules are the only voice source on a fresh install, so a dash that reaches a project teaches the wrong one.
    flagOr('the em-dash sweep could not run', () =>
    {
        const { dashed, hidden } = voiceSweep();
        return [...dashed.map((site) => `house voice: an em-dash in shipped text at ${site} - single dashes only`), ...hidden];
    });
    flagOr('the deliberate-only roster check could not run', () => lintOrchestrationRoster(
        ctx.dirs.filter((dir) => /^\s*disable-model-invocation:\s*true\s*$/m.test(repoText(`stack/skills/${dir}/SKILL.md`))),
        repoText('stack/hooks/guard-fresh-session-start-command.mts')));
    const judgment = catalogOrFlag<JudgmentCatalog>('meta/judgment.json');
    if (judgment) flagAll(lintJudgmentCatalog(judgment, { ...rosters, agents: new Set(seatFiles().map(({ file }) => file.replace(/\.md$/, ''))) }));
}

/** The generated root manifest's version, undefined where it cannot be read - then it differs from the plugin's, and check 21 says so. */
function rootVersion(): unknown
{
    try { return repoJson<{ version?: unknown }>('.claude-plugin/plugin.json').version; }
    catch { return undefined; }
}

/** Checks 31, 29 (the stamp) and 24 (the read): the secret-key words, the usage policy's stamp and the shared-rules registry. */
export function secretWordsStampAndRegistry(ctx: LintContext): void
{
    // 31. Both files ship into projects without meta/, so each carries a copy of the catalog's pattern: a key the catalog calls
    // secret and a copy misses is one the guard lets through.
    flagOr('the secret_key_pattern parity check (guard-secret-value-words.mts, layout-variables.mts) could not read its inputs', () =>
    {
        const { secret_key_pattern: pattern } = repoJson<{ secret_key_pattern?: unknown }>('meta/environment.json');
        return ['guard-secret-value-words.mts', 'layout-variables.mts'].flatMap((file) => secretWordsFindings(file, repoText(`stack/hooks/${file}`), pattern));
    });
    // 29. The usage policy ships verbatim into every project's AGENTS-AWARENESS.md, which only a user re-run regenerates. The stamp is
    // what `/alfred-code:validate` compares a project's copy with, so it has to be true here first.
    flagOr('capture-awareness/references/agents.md is unreadable', () => policyStampFindings(repoText('stack/skills/capture-awareness/references/agents.md')));
    ctx.sharedRules = catalogOrFlag('meta/shared-rules.json');
}

/** Check 58: the environment catalog against what the Node seed writes. */
export function environmentCatalog(): void
{
    flagOr('meta/environment.json is unreadable', () =>
    {
        const catalog = repoJson<EnvCatalog>('meta/environment.json');
        // init's install phase lives in a reference file it reads (2026-10-17: setup merged into init).
        const commands = Object.fromEntries(['references/init-install.md', 'commands/configure.md', 'commands/validate.md'].map((rel) => [rel, repoText(`setup-plugin/${rel}`)]));
        return lintEnvironmentCatalog(catalog, envSeedSource(), migrationsCatalog(), commands);
    });
}

/** The migrations catalog, null where it cannot be read: tests/install-env-migrations.test.mts loads the same file and fails on it. */
function migrationsCatalog(): EnvMigrations | null
{
    try { return repoJson('meta/migrations.json'); }
    catch { return null; }
}

/** Check 24 (the count and the copies): every shared-rule copy matches its marker. */
export function sharedRulesInSync(ctx: LintContext): void
{
    const rules = Object.values(ctx.sharedRules?.rules || {});
    ctx.sharedRuleCount = rules.length;
    ctx.sharedRuleCopies = rules.reduce((count, rule) => count + (rule.owner ? 1 : 0) + (rule.sites || []).length, 0);
    if (ctx.sharedRules) flagAll(lintSharedRules(ctx.sharedRules, repoText));
}
