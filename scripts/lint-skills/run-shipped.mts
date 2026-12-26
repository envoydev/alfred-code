// The lint's last runs: the references and the asks, the rule loader, the plugin, the seats' tools and the sweeps over the repo's text
// (checks 34, 41, 43 to 47, 49 to 57, 59 to 61, 63 to 67 and 69 to 76). Each run reads through effects.mts, asks a pure check and flags.
import { loadManifest } from '../install/manifest.mts';
import { lintMcpToolNames, lintServerFreeBodies, lintStaleMcpToolNames } from '../lint-mcp-tools.mts';
import { drift as seatToolsDrift } from '../seat-tools/effects.mts';
import { drift as toolAdaptersDrift } from '../tool-adapters.mts';
import { QUALITY_TOPICS } from '../../stack/hooks/quality-args.mts';
import { lintFlowAskPresence, lintSetupAskPresence } from './ask-checks.mts';
import { ASK_FLOW_SKILLS, QUALITY_UMBRELLAS, ROOT, SKILLS_DIR } from './constants.mts';
import { checkSkillScriptMarkers, lintAgentPreloads, lintAskTemplates, lintCoreDependencies, lintHtmlSeatPins, lintMarketplaceEntries, lintMarketplaceSchema, lintMcpEntries, lintNoPluginBin, lintPageScripts, lintPluginPlacement, lintReferenceContents, lintReferencePointers, lintRepoRootReserved, lintRetiredQuality, lintSeatRowsServerFree, lintSkillHeadings, localSkillDirs, repoJson, repoRel, repoTextFiles, ruleFiles, setupAskFiles, skillBody, skillTexts, stackTextFiles, workflowFiles } from './effects.mts';
import { flag, flagAll } from './findings.mts';
import { ruleLoaderFindings } from './inventory-checks.mts';
import { lintRealpathPins } from './pins.mts';
import { lintBangHandoff, lintSuperpowersCites } from './prose-checks.mts';
import { lintLegacyNames, lintOldLocations, lintRetiredLive, lintRetiredNames, lintUmbrellaTopics } from './retired-checks.mts';
import { lintOldVariablesDocs, lintOldVariablesName } from './retired-variables.mts';
import { errorMessage } from './values.mts';
import { lintWorkflows } from './workflow-checks.mts';

/** Checks 34, 41 and 61: reference pointers, reference contents and the ask templates. */
export function referencesAndAsks(): void
{
    const dirs = localSkillDirs();
    flagAll(lintReferencePointers(SKILLS_DIR, dirs));
    flagAll(lintReferenceContents(SKILLS_DIR, dirs));
    const setupFiles = setupAskFiles(ROOT);
    flagAll(lintAskTemplates([...skillTexts(dirs).map(({ skill, file, text }) => ({ skill, file: repoRel(file), text })), ...setupFiles]));
    flagAll(lintSetupAskPresence(setupFiles));
    flagAll(lintFlowAskPresence(Object.fromEntries(ASK_FLOW_SKILLS.map((name) => [name, skillBody(name)]))));
}

/** Checks 73 and 44 to 46: the rule loader, plugin placement and the reserved root names. */
export function ruleLoaderAndPlacement(): void
{
    try { flagAll(ruleLoaderFindings(ruleFiles(), repoJson<{ always: { rules: string[] } }>('meta/recommendations.json').always.rules)); }
    catch (err) { flag(`the rule-loader check could not run: ${errorMessage(err)} (check 73)`); }
    flagAll(lintPluginPlacement());
    flagAll(lintRepoRootReserved());
}

/** What `check` finds, or the one finding that its inputs could not be read, so that `unchecked`. */
function checkedOr(inputs: string, unchecked: string, check: () => string[]): string[]
{
    try { return check(); }
    catch (err) { return [`${inputs} could not be read (${errorMessage(err)}), so ${unchecked}`]; }
}

/** Checks 49 to 54, 59, 67, 63, 43 and 66: marketplace entries, preloads, dependencies, MCP names, seat tools and adapters. */
export function seatsAndAdapters(): void
{
    flagAll(lintMarketplaceEntries());
    flagAll(lintAgentPreloads());
    flagAll(lintCoreDependencies());
    flagAll(lintNoPluginBin());
    flagAll(lintMcpEntries());
    // 54, 59 and 67. No shipped file names an MCP tool by its bare server spelling, a renamed server's old one, or a retired server.
    flagAll(lintMcpToolNames());
    flagAll(lintStaleMcpToolNames());
    flagAll(lintServerFreeBodies());
    // 63. Every seat's tool lines are what meta/seat-tools.json generates, so a hand edit, a seat with no row or a pin that adds a tool
    // is a finding until `--write` runs. 43, the rows' side. 66. The adapter table is what meta/tool-adapters.json builds.
    flagAll(checkedOr('meta/seat-tools.json or meta/mcp-tools.json', 'no seat\'s tool lines were checked', () => seatToolsDrift()));
    flagAll(checkedOr('meta/seat-tools.json or meta/tool-adapters.json', 'no row was checked for server tools', () => lintSeatRowsServerFree()));
    flagAll(checkedOr('meta/tool-adapters.json or meta/mcp-tools.json', 'the adapter table was not checked', () => toolAdaptersDrift()));
}

/** Checks 69, 64, 60, 60b, 55 to 57, 65, 74, 74b, 70, 70b, 71, 72, 75, 76 and 47: the shipped files and the sweeps over the repo's text. */
export function tailChecks(): void
{
    flagAll(checkSkillScriptMarkers());
    flagAll(lintSkillHeadings());
    flagAll(lintPageScripts());
    flagAll(lintHtmlSeatPins());
    flagAll(lintWorkflows(workflowFiles()));
    flagAll(lintRetiredNames(stackTextFiles()));
    const files = repoTextFiles();
    flagAll(lintLegacyNames(files));
    flagAll(lintOldLocations(files));
    flagAll(lintOldVariablesName(files));
    flagAll(lintOldVariablesDocs(files));
    flagAll(lintRetiredQuality(files));
    const { catalogs, renamed, retired } = loadManifest(ROOT);
    const umbrellas = Object.entries(renamed.parts).map(([name, parts]) =>
    {
        const routerText = skillBody(name);
        if (routerText === undefined) flag(`umbrellaParts ${name}: no stack/skills/${name}/SKILL.md (check 70b)`);
        return { name, routerText: routerText ?? '', parts, ...(QUALITY_UMBRELLAS.includes(name) ? { topics: QUALITY_TOPICS } : {}) };
    });
    flagAll(lintUmbrellaTopics({ umbrellas, renamedTopics: renamed.topics, renamedSkills: renamed.skills }));
    flagAll(lintRealpathPins(files));
    flagAll(lintSuperpowersCites(files));
    flagAll(lintBangHandoff(files));
    flagAll(lintRetiredLive(catalogs.skills.map((row) => row.split('|').pop() ?? ''), retired.skills));
    flagAll(lintMarketplaceSchema());
}
