#!/usr/bin/env node
// The repo lint: it keeps the registration surfaces and every cross-skill reference in sync. The installer's six lists -
// skills, agents, rules, hooks, plugins, MCPs - live in ONE hand-edited file, meta/stack-manifest.json, and each check holds
// a surface to it or to the tree: the skill, seat and rule files, the inventory page, the README's counts, the generated
// plugin manifest and graph, the shared-rules registry (one copy edited without the others is red), the always-on budget.
// A check has a number, written where it runs and beside the function that judges it. The checks are in
// scripts/lint-skills/, scripts/lint-cite-sweep/, scripts/lint-hooks-entry/, scripts/lint-mcp-tools.mts and
// scripts/conformance.mts; this file runs them in order, prints the findings and re-exports the judges for the tests.
//
// Needs js-yaml (run `npm install` once). Run: node scripts/lint-skills.mts
//   -> exit 0 clean, 1 with findings.
import './core/crlf-reads.mts';
import { existsSync, realpathSync } from 'node:fs';
import { alwaysOnParts, alwaysOnSurface } from './always-on-surface.mts';
import { lintConformance, loadClaims } from './conformance.mts';
import { lintMcpToolNames, lintServerFreeBodies, lintStaleMcpToolNames } from './lint-mcp-tools.mts';  // checks 54, 59, 67
// Characters a reader cannot see - the class lives in stack/hooks/hidden-chars.mts, where the commit
// gate scans a commit's added lines with it too. A BOM at byte 0 of a .ps1 is kept (the default).
import { hiddenChars } from '../stack/hooks/hidden-chars.mts';
import { blockingStdio } from '../stack/hooks/hook-prelude.mts';
import { lintHooksEntry } from './lint-hooks-entry/effects.mts';
import { sweepCites } from './lint-cite-sweep/effects.mts';
import { AGENTS_DIR } from './core/repo-paths.mts';
import { ROOT, SKILLS_DIR, MANIFEST_JSON, CLAUDE_RULES_DIR } from './lint-skills/constants.mts';
import { repoTextFiles } from './lint-skills/effects.mts';
import { flag, findings } from './lint-skills/findings.mts';
import { realpathPinsFor } from './lint-skills/pins.mts';
import { citesAndDescriptions, environmentCatalog, graphVersionsAndEvidence, secretWordsStampAndRegistry, sharedRulesInSync } from './lint-skills/run-catalogs.mts';
import { countsAndManifests, htmlInventory, skillsAndTokens } from './lint-skills/run-inventory.mts';
import { referencesAndAsks, ruleLoaderAndPlacement, seatsAndAdapters, tailChecks } from './lint-skills/run-shipped.mts';
import type { LintContext } from './lint-skills/types.mts';
import { errorText } from './core/values.mts';
import * as stackGraph from './stack-graph.mts';
export { lintFlowAskPresence, lintSetupAskPresence } from './lint-skills/ask-checks.mts';
export { lintEnvironmentCatalog, lintEvidenceCatalog, lintJudgmentCatalog, lintPluginSettings, lintSharedRules } from './lint-skills/catalog-checks.mts';
export { availabilityCoverage, lintOptionalCites, lintPluginCites, lintPreloadClaims } from './lint-skills/cites.mts';
export { ASK_FLOW_SKILLS, ASK_FLOW_TEMPLATES, NON_SKILL_TOKENS, REALPATH_PINS, RESERVED_ROOT_NAMES, SETUP_ASK_TEMPLATES, SKILL_DESC_LIMIT, TOOL_NAMES } from './lint-skills/constants.mts';
export { capabilityClaimFiles, checkSkillScriptMarkers, commandFiles, hookOtherRe, lintAgentServerFree, lintAskTemplates, lintCoreDependencies, lintHtmlSeatPins, lintMarketplaceEntries, lintNoPluginBin, lintPageScripts, lintPluginPlacement, lintReferenceContents, lintReferencePointers, lintRepoRootReserved, lintRetiredQuality, lintSeatRowsServerFree, lintSkillHeadings, localSkillDirs, readStackManifest, repoTextFiles, setupAskFiles, stackTextFiles, voiceSweep } from './lint-skills/effects.mts';
export { manifestFileList, manifestFlatSet, manifestSkillMap } from './lint-skills/manifest.mts';
export { lintInvocationFlags } from './lint-skills/page-checks.mts';
export { lintRealpathPins, nonNativeRealpathCalls, realpathPinsFor } from './lint-skills/pins.mts';
export { lintPluginComponents, validateFindings } from './lint-skills/plugin-checks.mts';
export { lintBangHandoff, lintCapabilityClaims, lintOrchestrationRoster, lintSuperpowersCites } from './lint-skills/prose-checks.mts';
export { lintLegacyNames, lintOldLocations, lintRetiredLive, lintRetiredNames, lintUmbrellaTopics } from './lint-skills/retired-checks.mts';
export { lintOldVariablesDocs, lintOldVariablesName } from './lint-skills/retired-variables.mts';
export { lintAgentDescription, lintAgentShape, lintAgentTools, lintAgentTurnCap } from './lint-skills/seat-checks.mts';
export { absentAgentsFor, absentSkillsFor, hostStacks, optionalAgents, optionalSkills, seedClosures } from './lint-skills/seed-closures.mts';
export { lintSkillDescription } from './lint-skills/skill-checks.mts';
export type { StackManifest } from './lint-skills/types.mts';
export { lintWorkflows } from './lint-skills/workflow-checks.mts';

export { lintSuggestionEdges } from './lint-cite-sweep/suggestion-edges.mts';
export { lintHooksEntry };

// A budget to DEFEND, not a target to grow into; raising it is a deliberate edit with a reason, which is the point. 70,000 sat
// about 40% over the measured surface (48,977 on 2026-09-30); 80,000 since the seats' '(Tools: ...)' listing counts (the user's
// 2026-10-13 ruling, 'Count them, cap 80k': 76,449 measured, the tools lists 21,955 of it after the navigation server's memory
// tools left every grant). It stays on this line: scripts/session-surface/surface.mts reads it from this file's text.
const ALWAYS_ON_MAX = 80000;

// 33. The ALWAYS-ON surface has a budget, and the number is printed every run. Everything here is re-sent on EVERY message of
//     every session and every subagent of an install that takes it: the pathless baseline rules load like CLAUDE.md, each
//     agent's and model-invocable skill's `description` rides the dispatch/skill inventory, and every generated capabilities
//     rule carries the same fixed text. An audit of 164 sessions measured the standing floor at 87k-134k tokens per message
//     and the stack-owned share at roughly a third of it, with nothing in the repo measuring - so a paragraph added here costs
//     more than the same paragraph anywhere else. What is counted is what the model is SENT (always-on-surface.mts).
function measureAlwaysOn(): ReturnType<typeof alwaysOnSurface> | null
{
    try
    {
        const surface = alwaysOnSurface({ rulesDir: CLAUDE_RULES_DIR, agentsDir: AGENTS_DIR, skillsDir: SKILLS_DIR });
        if (surface.total > ALWAYS_ON_MAX)
        {
            flag(`always-on surface ${surface.total} chars (~${Math.round(surface.total / 4000)}k tokens) is over the ${ALWAYS_ON_MAX} budget`
                + ` - ${alwaysOnParts(surface)}.`
                + ` Every one of those characters is re-sent on every message of every session and subagent: trim, or raise the budget deliberately.`);
        }
        return surface;
    }
    catch (err)
    {
        flag(`the always-on surface measurement could not run: ${errorText(err)}`);
        return null;
    }
}

// 68. Every claim of meta/conformance.json cites the line that states its behaviour (scripts/conformance.mts): a marker that
// left its file sends the claim to review with the change that moved it.
function conformanceFindings(): string[]
{
    try { return lintConformance(loadClaims()); }
    catch (err) { return [`meta/conformance.json could not be read (${errorText(err)}), so no claim's marker was checked (check 68)`]; }
}

function main(): void
{
    const ctx = {} as LintContext;
    skillsAndTokens(ctx);

    htmlInventory(ctx);

    countsAndManifests(ctx);

    citesAndDescriptions(ctx);

    // 20. The committed dependency graph (meta/stack-graph.json) must match a
    //     fresh build from the current skills/agents/rules/manifests.
    ctx.stackGraph = stackGraph;
    graphVersionsAndEvidence(ctx);

    secretWordsStampAndRegistry(ctx);

    // 58. The environment catalog (meta/environment.json) against what the Node seed actually
    //     seeds - scripts/install/settings.mts, the one place that writes an ALFRED_CODE_ key into
    //     settings.json - plus the rename targets migrations.json names. (25 and 26 are the
    //     optional-cite checks AGENTS.md names by number - do not renumber those.)
    environmentCatalog();

    sharedRulesInSync(ctx);

    // 25, 26, 27, 36 and 37: every named cite in the shipped text.
    try { sweepCites(ctx.dirs, new Set([...ctx.pluginsManifest.active, ...ctx.pluginsManifest.commented])); }
    catch (err) { flag(`optional-cite check could not run: ${errorText(err)}`); }

    referencesAndAsks();
    const alwaysOn = measureAlwaysOn();
    ruleLoaderAndPlacement();
    // 48. The core's hooks block matches the manifest's own wiring table.
    for (const finding of lintHooksEntry()) flag(finding);
    seatsAndAdapters();
    for (const finding of conformanceFindings()) flag(finding);
    tailChecks();

    if (findings.length > 0)
    {
        for (const finding of findings)
        {
            console.error(`LINT: ${finding}`);
        }

        console.error(`\n${findings.length} finding(s).`);
        process.exit(1);
    }

    console.log(`lint-skills: clean (${ctx.dirs.length} skills, ${ctx.primary.active.size} active manifest entries, `
        + `${ctx.pluginsManifest.active.size} plugins, ${ctx.mcpsManifest.active.size} MCPs; manifest + HTML in sync; `
        + `${ctx.rulesChecked} rules + ${ctx.agentsChecked} agents frontmatter-clean; `
        + `${ctx.sharedRuleCount} shared rule(s), ${ctx.sharedRuleCopies} copies in sync; `
        + `always-on surface ~${Math.round((alwaysOn ? alwaysOn.total : 0) / 4000)}k tokens${alwaysOn ? ` - ${alwaysOnParts(alwaysOn)} = ${alwaysOn.total} chars` : ''}).`);
}

export const paths = { ROOT, SKILLS_DIR, MANIFEST_JSON, AGENTS_DIR, CLAUDE_RULES_DIR };
export { hiddenChars, lintMcpToolNames, lintStaleMcpToolNames, lintServerFreeBodies };

if (process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === import.meta.filename)
{
    if (process.argv.includes('--print-realpath-pins'))
    {
        const pins = realpathPinsFor(repoTextFiles());
        process.stdout.write(Object.entries(pins).map(([file, n]) => `    '${file}': ${n},\n`).join(''));
    }
    else
    {
        blockingStdio();
        try { main(); }
        catch (err)
        {
            process.stderr.write(`${err instanceof Error ? err.stack : String(err)}\n`);
            process.exit(1);
        }
    }
}
