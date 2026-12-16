#!/usr/bin/env node
// Repo lint: keep the registration surfaces and all cross-skill references in
// sync. The installer's six lists - skills, agents, rules, hooks, plugins, MCPs - live in ONE
// hand-edited file, meta/stack-manifest.json (Phase 7b, R33, deleted the frozen shell and
// PowerShell installers that used to carry them).
// Catches the failure modes that actually happen:
//   1. a skill directory exists but is missing from a manifest or the HTML
//      inventory (it would silently never install);
//   2. a SKILL.md references a skill name that does not exist anywhere (typo or
//      rename rot, e.g. `vertical-slice` vs `vertical-slice-architecture`);
//   3. a SKILL.md frontmatter block that a strict YAML parser (js-yaml here)
//      cannot load, which silently drops the skill from the registry, e.g. an
//      unquoted `description:` containing `Companion: ` (colon-space);
//   4. drift between the two manifests, or between them and the stack HTML;
//   5. headline Skills/Plugins/MCP/Hooks/Agents/Rules counts in the
//      README drifting from the actual installer/on-disk set sizes (those prose
//      numbers can no longer lie);
//   6. a backticked skill name that resolves to nothing - scanned in skill files,
//      agents/*.md subagents, AND the base template + claude rules
//      (AGENTS.template.md / rules/*.md), where a renamed skill would
//      otherwise rot silently; tokens there resolve against
//      skills + plugins + MCPs + agent names + NON_SKILL_TOKENS;
//   7. a false 'Vendored from' label on a house dotnet-* skill (they are
//      original work; honest 'Adapted from'/attribution is allowed);
//   8. the two installers listing the SKILLS block in a DIFFERENT
//      ORDER (not just a different set);
//   9. the on-disk agents/*.md set diverging from the agents the
//      installers fetch (the AGENTS manifest array);
//  10. a LOAD directive naming a skill the install can legitimately lack - an
//      optional skill (evidence-gated or opt-in, so unreachable from any seed
//      closure) cited with no availability guard, which makes the model call a
//      skill that is not there and take an 'Unknown skill' error;
//  11. the CROSS-STACK case of the same defect - a load directive naming a skill
//      absent from a stack the CITING artifact itself ships into (an always-on
//      agent naming `angular-security`, which a .NET-only install never has);
//  12. the four classes of named cite that same machinery used to walk past - a
//      directive with no load verb (`Companions:`, `Points at`, `routes to`), an
//      AGENT name, a bare `<plugin>:<skill>` name, and any cite in a file whose
//      one `**Availability**` callout was blanketing sections it never spoke for;
//  13. an agent `tools:` entry that is not a real tool name (a dead grant is silent),
//      and a reference over 100 lines that opens with no table of contents.
// Also verifies that every NON_SKILL_TOKENS allowlist entry is still actually used (no dead
// config), that rules/*.md + agents/*.md frontmatter parses as
// strict YAML with the required keys (an unquoted ': ' scalar breaks GitHub
// rendering and strict parsers - the skills already get this via check 1),
// that every copy of a deliberate multi-home rule still matches its marker in
// meta/shared-rules.json (edit one copy without syncing the others = red),
// and fails an over-long description (check 15: 1,000 chars; 15b: an agent's 300; 15c: a skill's 160).
// Needs js-yaml (run `npm install` once). Run: node scripts/lint-skills.mts
//   -> exit 0 clean, 1 with findings.
import crypto from 'crypto';
import fs from 'fs';
import { createRequire } from 'node:module';
import { existsSync, realpathSync } from 'node:fs';
import * as yaml from 'js-yaml';
import path from 'path';
import { alwaysOnParts, alwaysOnSurface } from './always-on-surface.mts';
import * as buildMod from './build-marketplace.mts';
import { lintConformance, loadClaims } from './conformance.mts';
import { BRAND } from './install/brand.mts';
import { loadManifest } from './install/manifest.mts';
import { lintMcpToolNames, lintServerFreeBodies, lintStaleMcpToolNames } from './lint-mcp-tools.mts';  // checks 54, 59, 67
import { drift as seatToolsDrift } from './seat-tools.mts';
import { drift as toolAdaptersDrift } from './tool-adapters.mts';
import * as fileGuards from '../stack/hooks/file-guards-command.mts';
// Characters a reader cannot see - the class lives in stack/hooks/hidden-chars.mts, where the commit
// gate scans a commit's added lines with it too. A BOM at byte 0 of a .ps1 is kept (the default).
import { hiddenChars } from '../stack/hooks/hidden-chars.mts';
import { RIDERS } from '../stack/hooks/history-session-command.mts';
import { blockingStdio, QUALITY_TOPICS } from '../stack/hooks/hook-prelude.mts';
import * as rulesSession from '../stack/hooks/rules-session-command.mts';
import * as shellGuards from '../stack/hooks/shell-guards-command.mts';
import { type SharedRules, type ClosureKind, type CiteOptions, ROOT, SKILLS_DIR, MANIFEST_JSON, README, STACK_HTML, AGENTS_DIR, AGENTS_TEMPLATE, CLAUDE_RULES_DIR, NON_SKILL_TOKENS, ASK_FLOW_SKILLS } from './lint-skills/constants.mts';
import { lintOptionalCites, lintPluginCites, lintPreloadClaims } from './lint-skills/cites.mts';
import { lintPluginPlacement, lintRepoRootReserved, lintCoreDependencies, lintNoPluginBin, lintMcpEntries, lintAgentPreloads, lintMarketplaceEntries, lintMarketplaceSchema, lintEnvironmentCatalog } from './lint-skills/hooks.mts';
import { realpathPinsFor, lintRealpathPins } from './lint-skills/pins.mts';
import { errorMessage, yamlFailure, isObject, readStackManifest, manifestSkillMap, manifestFileList, localSkillDirs, manifestFlatSet, lintEvidenceCatalog, lintJudgmentCatalog, lintCapabilityClaims, capabilityClaimFiles, voiceSweep, lintOrchestrationRoster, lintPluginSettings, lintSharedRules } from './lint-skills/checks-1.mts';
import { optionalSkills, seedClosures, optionalAgents, closureOf, hostStacks, absentSkillsFor, absentAgentsFor, lintWorkflows, workflowFiles, lintAgentDescription, lintAgentShape, lintAgentTurnCap, lintSkillDescription, lintReferencePointers, lintAgentTools, lintSkillHeadings, checkSkillScriptMarkers, lintAgentServerFree, lintSeatRowsServerFree, lintReferenceContents } from './lint-skills/checks-2.mts';
import { commandFiles, setupAskFiles, lintSetupAskPresence, lintAskTemplates, lintFlowAskPresence, lintPluginComponents, lintInvocationFlags, parseStackHtml, lintPageScripts, lintHtmlSeatPins } from './lint-skills/checks-3.mts';
import { lintRetiredNames, stackTextFiles, lintLegacyNames, lintOldLocations, lintSuperpowersCites, lintRetiredQuality, lintUmbrellaTopics, repoTextFiles } from './lint-skills/checks-4.mts';
export { NON_SKILL_TOKENS, TOOL_NAMES, ASK_FLOW_TEMPLATES, ASK_FLOW_SKILLS, SETUP_ASK_TEMPLATES, REALPATH_PINS } from './lint-skills/constants.mts';
export type { StackManifest } from './lint-skills/constants.mts';
export { availabilityCoverage, lintOptionalCites, lintPluginCites, lintPreloadClaims } from './lint-skills/cites.mts';
export { lintPluginPlacement, RESERVED_ROOT_NAMES, lintRepoRootReserved, lintCoreDependencies, lintNoPluginBin, lintMarketplaceEntries, validateFindings, lintEnvironmentCatalog } from './lint-skills/hooks.mts';
export { nonNativeRealpathCalls, realpathPinsFor, lintRealpathPins } from './lint-skills/pins.mts';
export { readStackManifest, manifestSkillMap, manifestFileList, localSkillDirs, manifestFlatSet, lintEvidenceCatalog, lintJudgmentCatalog, lintCapabilityClaims, capabilityClaimFiles, voiceSweep, lintOrchestrationRoster, lintPluginSettings, lintSharedRules } from './lint-skills/checks-1.mts';
export { optionalSkills, seedClosures, optionalAgents, hostStacks, absentSkillsFor, absentAgentsFor, lintWorkflows, lintAgentDescription, lintAgentShape, lintAgentTurnCap, SKILL_DESC_LIMIT, lintSkillDescription, lintReferencePointers, lintAgentTools, lintSkillHeadings, checkSkillScriptMarkers, lintAgentServerFree, lintSeatRowsServerFree, lintReferenceContents } from './lint-skills/checks-2.mts';
export { commandFiles, setupAskFiles, lintSetupAskPresence, hookOtherRe, lintAskTemplates, lintFlowAskPresence, lintPluginComponents, lintInvocationFlags, lintPageScripts, lintHtmlSeatPins } from './lint-skills/checks-3.mts';
export { lintRetiredNames, stackTextFiles, lintLegacyNames, lintOldLocations, lintSuperpowersCites, lintRetiredQuality, lintUmbrellaTopics, repoTextFiles } from './lint-skills/checks-4.mts';

const require = createRequire(import.meta.url);
// --- CRLF normalization, once, at the boundary --------------------------------------------------
// A Windows checkout has CRLF line endings (git's autocrlf converts on the way out), and JS treats
// `\r` as a LINE TERMINATOR: `.` does not match it. So a pattern ending `(#.*)?$` fails on every
// commented line - measured, when the installers were still text (the frozen `.ps1` twin, deleted
// Phase 7b): eight false findings on a repo where the source was in perfect sync. Text read here is
// never sensitive to which bytes end a line, so normalize every utf8 read and let every regex below
// stay written for `\n`.
const _readFileSync = fs.readFileSync;
fs.readFileSync = ((p: fs.PathOrFileDescriptor, o?: fs.ReadFileSyncOptions | BufferEncoding | null) =>
{
    if (typeof o === 'string') return o === 'utf8' ? String(_readFileSync(p, o)).replace(/\r\n/g, '\n') : _readFileSync(p, o);
    if (o === undefined || o === null) return _readFileSync(p, o);
    return o.encoding === 'utf8' ? String(_readFileSync(p, o)).replace(/\r\n/g, '\n') : _readFileSync(p, o);
}) as typeof fs.readFileSync;

const findings: string[] = [];

function flag(message: string): void
{
    findings.push(message);
}

// 27. No artifact may put a skill into a project's install by NAMING it. The `suggests:`
// frontmatter did exactly that: the guided walk offered `dotnet-aspire` on a devops project with
// no Aspire in it, `dotnet-authentication` on a browser extension, `angular-security` on a
// WinForms install. The mechanism is removed - a need is proven, never suggested. What a project
// actually uses comes from meta/evidence.json matched against ITS OWN manifests; what a stack
// always needs is a meta/recommendations.json seed. What a seat loads at RUNTIME stays a body
// matter, by description (checks 25 and 26), and reaches no install decision.
export function lintSuggestionEdges(label: string, text?: string): string[]
{
    const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text || '');
    if (!fm || !/^suggests:/m.test((fm[1] ?? ''))) return [];

    return [`${label} declares \`suggests:\` in its frontmatter - that mechanism is removed, because an `
        + `artifact naming a skill must never put it into a project's install (measured: dotnet-aspire offered `
        + `to a project with no Aspire). Prove the need with a meta/evidence.json signal against the project's `
        + `own manifests, or seed it per stack in meta/recommendations.json`];
}

// Every manifest in `manifests` ({label -> Set}) must hold the same entries as
// the reference (the first). Flags both-direction diffs against the reference,
// which transitively proves all four agree.
function assertSameSet(what: string, manifests: Record<string, Set<string>>): void
{
    const labels = Object.keys(manifests);
    const refLabel = labels[0] ?? '';
    const refSet = manifests[refLabel] ?? new Set<string>();
    for (const label of labels.slice(1))
    {
        const set = manifests[label] ?? new Set<string>();
        for (const name of refSet)
        {
            if (!set.has(name))
            {
                flag(`${what} '${name}' is in ${refLabel} but not ${label}`);
            }
        }

        for (const name of set)
        {
            if (!refSet.has(name))
            {
                flag(`${what} '${name}' is in ${label} but not ${refLabel}`);
            }
        }
    }
}

function main(): void
{
    const dirs = localSkillDirs();

    // The one Node-side source is meta/stack-manifest.json.
    const raw = readStackManifest();
    const primary = manifestSkillMap(raw.skills);   // canonical SKILLS view
    // The manifest's SKILLS rows name this repo's own skills by its GitHub slug.
    const HOUSE_REPO = BRAND.slug;

    // 1. Every skill dir has a SKILL.md whose YAML frontmatter loads cleanly,
    //    names the skill after its directory, and carries a non-empty description.
    //    Also collects the manual-only set (disable-model-invocation) and the model-only set
    //    (user-invocable: false) for check 19.
    const manualSkills = new Set<string>();
    const modelOnlySkills = new Set<string>();
    for (const dir of dirs)
    {
        const skillFile = path.join(SKILLS_DIR, dir, 'SKILL.md');
        if (!fs.existsSync(skillFile))
        {
            flag(`skills/${dir}/ has no SKILL.md`);
            continue;
        }

        const fm = fs.readFileSync(skillFile, 'utf8').match(/^---\r?\n([\s\S]*?)\r?\n---/);
        if (!fm)
        {
            flag(`skills/${dir}/SKILL.md has no YAML frontmatter block`);
            continue;
        }

        let meta: unknown;
        try
        {
            meta = yaml.load(fm[1] ?? '');
        }
        catch (err)
        {
            flag(`skills/${dir}/SKILL.md frontmatter is not valid YAML: ${yamlFailure(err)}`);
            continue;
        }

        if (!isObject(meta) || Array.isArray(meta))
        {
            flag(`skills/${dir}/SKILL.md frontmatter did not parse to a mapping`);
            continue;
        }

        if (meta.name !== dir)
        {
            flag(`skills/${dir}/SKILL.md frontmatter name is '${meta.name}', expected '${dir}'`);
        }

        if (typeof meta.description !== 'string' || meta.description.trim() === '')
        {
            flag(`skills/${dir}/SKILL.md frontmatter has no non-empty 'description'`);
        }

        if (meta['disable-model-invocation'] === true)
        {
            manualSkills.add(dir);
        }

        if (meta['user-invocable'] === false)
        {
            modelOnlySkills.add(dir);
        }
    }

    // 2. Every local skill is registered (uncommented) in the manifests. (The README no
    //    longer carries a skills list - the HTML inventory is the browsable catalog and
    //    its own checks below keep it in sync; the README keeps only the headline counts.)
    for (const dir of dirs)
    {
        if (!primary.active.has(dir))
        {
            flag(`skills/${dir} is not registered in the installer SKILLS block`);
        }
    }

    // 3. Every active envoydev manifest entry has a local directory.
    for (const [skill, repo] of primary.active)
    {
        if (repo === HOUSE_REPO && !dirs.includes(skill))
        {
            flag(`SKILLS registers ${HOUSE_REPO}|${skill} but skills/${skill}/ does not exist`);
        }
    }

    // 4/4b/5 retired: those checked the two frozen twins agreed with each other (same active set,
    // same order) and that the ps1 twin's own inventory comment matched its count. Phase 7b (R33)
    // deleted both twins - meta/stack-manifest.json is the only copy of the SKILLS list left, so
    // there is nothing left to diverge from.

    // 6. Every backticked hyphenated token in skill files resolves to a known
    //    skill (any manifest entry, active or commented, or a local dir) or the
    //    explicit non-skill allowlist. The regex now also accepts a leading
    //    uppercase letter and PascalCase/UPPER segments, so a real skill like
    //    `OpenTelemetry-NET-Instrumentation` is validated instead of skipped.
    //    Capitalized tokens unrelated to any skill (HTTP headers like
    //    `Content-Type`, ticket IDs like `PROJ7-4521`) are left alone; a
    //    capitalized token is only flagged when it case-insensitively COLLIDES
    //    with a known skill but the exact casing is wrong (a real reference typo).
    const known = new Set(dirs);
    for (const k of primary.active.keys()) known.add(k);
    for (const k of primary.commented.keys()) known.add(k);
    // A catalog MCP server is a known name too: the locked three carry the `alfred-` prefix since 2.2.0, so a body's
    // backticked `alfred-documentation` names the server, never a missing skill.
    for (const row of readStackManifest().mcps || []) if (row && row.name) known.add(row.name);
    const knownLower = new Map([...known].map(k => [k.toLowerCase(), k]));
    const matchedNonSkill = new Set<string>();   // for check 11 (dead-allowlist reverse check)
    for (const dir of dirs)
    {
        const files = [path.join(SKILLS_DIR, dir, 'SKILL.md')];
        const refsDir = path.join(SKILLS_DIR, dir, 'references');
        if (fs.existsSync(refsDir))
        {
            files.push(...fs.readdirSync(refsDir).filter(f => f.endsWith('.md')).map(f => path.join(refsDir, f)));
        }

        for (const file of files)
        {
            if (!fs.existsSync(file))
            {
                continue;
            }

            const text = fs.readFileSync(file, 'utf8');
            for (const m of text.matchAll(/`([A-Za-z][A-Za-z0-9]*(?:-[A-Za-z0-9]+)+)`/g))
            {
                const token = (m[1] ?? '');
                if (NON_SKILL_TOKENS.has(token))
                {
                    matchedNonSkill.add(token);
                    continue;
                }

                if (known.has(token))
                {
                    continue;   // exact match - a real skill reference, incl. PascalCase names
                }

                // Not an exact known skill. A lowercase token that is not known
                // is a typo/rename-rot. A capitalized token is only a finding
                // when it collides case-insensitively with a real skill (a
                // casing typo); otherwise it is an unrelated identifier/header.
                const collision = knownLower.get(token.toLowerCase());
                if (token === token.toLowerCase())
                {
                    flag(`${path.relative(ROOT, file)} references \`${token}\` - not a known skill (typo? add to NON_SKILL_TOKENS if intentional)`);
                }
                else if (collision)
                {
                    flag(`${path.relative(ROOT, file)} references \`${token}\` - wrong casing for skill '${collision}'`);
                }
            }
        }
    }


    // 8-10. The agent scripts are the source of truth for EVERYTHING in use: skills, plugins, and
    // MCPs. The stack HTML must agree with meta/stack-manifest.json.
    const html = parseStackHtml();
    const pluginsManifest = manifestFlatSet(raw.plugins, (r) => (r.id.split('@')[0] ?? ''));
    const mcpsManifest = manifestFlatSet(raw.mcps, (r) => r.name);

    // 18. Backticked skill names in the base template + claude rules must
    //     resolve too, or a renamed skill rots silently there (the gap check 6
    //     left open). Unlike a skill file, a template/rule legitimately names
    //     plugins (`csharp-lsp`, `claude-hud`), MCPs (`playwright`,
    //     `serena`), subagents (`ng-build-error-resolver`), and the
    //     superpowers workflow skills - so resolve against the full registration
    //     surface (skills + plugins + MCPs + agent names) plus NON_SKILL_TOKENS,
    //     and only flag a token that matches NONE of them. The same case-collision
    //     rule as check 6: a capitalized token is a finding only when it
    //     case-insensitively collides with a known skill (a casing typo).
    const resolvable = new Set(known);   // all skills (dirs + every manifest selector)
    for (const s of [...pluginsManifest.active, ...pluginsManifest.commented]) resolvable.add(s);
    for (const s of [...mcpsManifest.active, ...mcpsManifest.commented]) resolvable.add(s);
    if (fs.existsSync(AGENTS_DIR))
    {
        for (const f of fs.readdirSync(AGENTS_DIR).filter(f => f.endsWith('.md'))) resolvable.add(f.replace(/\.md$/, ''));
    }

    const resolvableLower = new Map([...resolvable].map(k => [k.toLowerCase(), k]));
    const templateFiles = [AGENTS_TEMPLATE];
    if (fs.existsSync(CLAUDE_RULES_DIR))
    {
        templateFiles.push(...fs.readdirSync(CLAUDE_RULES_DIR).filter(f => f.endsWith('.md')).map(f => path.join(CLAUDE_RULES_DIR, f)));
    }

    for (const file of templateFiles.filter(fs.existsSync))
    {
        const text = fs.readFileSync(file, 'utf8');
        for (const m of text.matchAll(/`([A-Za-z][A-Za-z0-9]*(?:-[A-Za-z0-9]+)+)`/g))
        {
            const token = (m[1] ?? '');
            if (NON_SKILL_TOKENS.has(token))
            {
                matchedNonSkill.add(token);
                continue;
            }

            if (resolvable.has(token))
            {
                continue;
            }

            const collision = resolvableLower.get(token.toLowerCase());
            if (token === token.toLowerCase())
            {
                flag(`${path.relative(ROOT, file)} references \`${token}\` - not a known skill/plugin/MCP/agent (typo? add to NON_SKILL_TOKENS if intentional)`);
            }
            else if (collision)
            {
                flag(`${path.relative(ROOT, file)} references \`${token}\` - wrong casing for '${collision}'`);
            }
        }
    }

    // 8. HTML skills vs manifests (house section vs dirs; repo rows vs third-party inventory).
    for (const name of html.house)
    {
        if (!dirs.includes(name))
        {
            flag(`HTML house row '${name}' has no skills/${name}/ directory`);
        }
    }

    for (const dir of dirs)
    {
        if (!html.house.has(dir))
        {
            flag(`skills/${dir} is missing from the HTML house section`);
        }
    }

    const thirdPartyActive = new Set([...primary.active.keys()].filter(s => primary.active.get(s) !== HOUSE_REPO));
    const inventory = new Set([...thirdPartyActive, ...primary.commented.keys()]);
    for (const name of thirdPartyActive)
    {
        if (!html.repoSkills.has(name))
        {
            flag(`manifest skill '${name}' is missing from the HTML repository section`);
        }
    }

    for (const name of html.repoSkills)
    {
        if (!inventory.has(name))
        {
            flag(`HTML repository row '${name}' is not in the installer manifests (active or commented)`);
        }
    }

    // 9. Plugins: every active plugin appears in the HTML (and vice versa). Twin-vs-twin parity
    //    retired with the twins (Phase 7b, R33) - one manifest, nothing left to compare it against.
    for (const name of pluginsManifest.active)
    {
        if (!html.plugins.has(name))
        {
            flag(`active plugin '${name}' is missing from the HTML inventory`);
        }
    }

    for (const name of html.plugins)
    {
        if (!pluginsManifest.active.has(name) && !pluginsManifest.commented.has(name))
        {
            flag(`HTML references plugin '${name}' which is not in the installer PLUGINS block (active or commented)`);
        }
    }

    // 10. MCPs: the HTML MCP rows equal the manifest set exactly.
    for (const name of mcpsManifest.active)
    {
        if (!html.mcps.has(name))
        {
            flag(`active MCP '${name}' is missing from the HTML inventory`);
        }
    }

    for (const name of html.mcps)
    {
        if (!mcpsManifest.active.has(name) && !mcpsManifest.commented.has(name))
        {
            flag(`HTML lists MCP '${name}' which is not in the installer MCPS block (active or commented)`);
        }
    }

    // 11. Reverse allowlist check: every NON_SKILL_TOKENS entry must actually
    //     appear as a backtick in some scanned surface - a skill file (check 6)
    //     or the base template / a claude rule (check 18), both of which
    //     record matches. A never-matched entry is dead config (e.g. a `dev-log` left
    //     behind after the trigger word stopped being backticked) - prune it.
    for (const token of NON_SKILL_TOKENS)
    {
        if (!matchedNonSkill.has(token))
        {
            flag(`NON_SKILL_TOKENS lists '${token}' but no skill file / template / rule backticks it - dead allowlist entry, remove it`);
        }
    }

    // 12. The active manifest set sizes (and the installer's HOOKS/AGENTS/RULES
    //     arrays) are the single source of truth; the headline counts in the
    //     claude README must equal them so the prose cannot silently drift.
    //     The README spells the count two ways: a table cell ('| 67 |') and an
    //     inline '(67)'. Hook / agent / rule counts come from the installer
    //     array sizes; the Rules count is validated against CLAUDE_RULES.
    const skillCount = primary.active.size;
    const pluginCount = pluginsManifest.active.size;
    // Count unique hook FILES, not matcher entries - one hook wired on two tools
    // (guard-read-whole-file on Read + Bash) is still one hook.
    const claudeHookCount = new Set(manifestFileList(raw.hooks)).size;
    const claudeAgentCount = manifestFileList(raw.agents).length;
    const claudeRuleCount = manifestFileList(raw.rules).length;

    // 12b. Stack hooks in alfred-code.html: the 'Stack hooks' section rows and the
    //      c-hooks count must match the manifest's `hooks` list (names stripped of
    //      their .js, both directions; count tied to the array size - same rigor as
    //      the README hook count above).
    const installerHooks = new Set(manifestFileList(raw.hooks).map((f) => f.replace(/\.js$/, '')));
    for (const name of installerHooks)
    {
        if (!html.hooks.has(name))
        {
            flag(`active hook '${name}' is missing from the alfred-code.html Stack hooks section`);
        }
    }

    for (const name of html.hooks)
    {
        if (!installerHooks.has(name))
        {
            flag(`alfred-code.html Stack hooks row '${name}' is not in the installer HOOKS block`);
        }
    }

    const htmlHookCount = (fs.readFileSync(STACK_HTML, 'utf8').match(/id="c-hooks">(\d+)</) || [])[1];
    if (htmlHookCount == null)
    {
        flag('alfred-code.html: no c-hooks count element found to verify against the HOOKS array');
    }
    else if (Number(htmlHookCount) !== claudeHookCount)
    {
        flag(`alfred-code.html: c-hooks count is ${htmlHookCount} but the installer holds ${claudeHookCount} hooks`);
    }

    const readmeCount = (file: string, label: string, rowLabel: string): number | null =>
    {
        const text = fs.readFileSync(file, 'utf8');
        // '| **Skills** | 67 |' (table cell) or '| **Skills** (67) |' (inline).
        const m = text.match(new RegExp(`\\*\\*${rowLabel}[^*]*\\*\\*\\s*(?:\\((\\d+)\\)|\\|\\s*(\\d+))`));
        if (!m)
        {
            flag(`${label}: no headline '${rowLabel}' count found to verify against the manifests`);
            return null;
        }

        return Number(m[1] ?? m[2]);
    };

    const headlineCounts: [string, number][] = [
        ['Skills', skillCount],
        ['Plugins', pluginCount],
        ['Hooks', claudeHookCount],
        ['Agents', claudeAgentCount],
        ['Rules', claudeRuleCount],
    ];
    for (const [rowLabel, expected] of headlineCounts)
    {
        const got = readmeCount(README, 'README.md', rowLabel);
        if (got !== null && got !== expected)
        {
            flag(`README.md: headline ${rowLabel} count is ${got} but the installer holds ${expected}`);
        }
    }

    // 12b. The on-disk agents/*.md set must equal the agents the manifest carries. A drift means a
    //      committed subagent never installs, or the seed fetches an agent that no longer exists.
    const agentManifest = new Set(manifestFileList(raw.agents));
    const agentDiskSet = fs.existsSync(AGENTS_DIR)
        ? new Set(fs.readdirSync(AGENTS_DIR).filter(f => f.endsWith('.md')))
        : new Set<string>();
    assertSameSet('agent file', { 'agents/': agentDiskSet, 'stack-manifest.json agents': agentManifest });

    // 12d. Same parity for the CLAUDE rules: the on-disk rules/*.md set must equal the manifest's
    //      `rules` list. A drift means a committed rule never installs, or the seed fetches a rule
    //      that no longer exists.
    const ruleManifest = new Set(manifestFileList(raw.rules));
    assertSameSet('rule file', {
        'rules/': new Set(fs.existsSync(CLAUDE_RULES_DIR) ? fs.readdirSync(CLAUDE_RULES_DIR).filter(f => f.endsWith('.md')) : []),
        'stack-manifest.json rules': ruleManifest,
    });

    // 13. The Claude subagents reference house skills by backticked name (e.g.
    //     `csharp`, `dotnet-testing`). Each backticked hyphenated token must
    //     resolve to a local skill dir or a manifest selector. Tool names
    //     (`Edit`, `Read`) and code identifiers (`fakeAsync`, `setTimeout`) are
    //     single words, not hyphenated, so they are not scanned here.
    if (fs.existsSync(AGENTS_DIR))
    {
        for (const agentFile of fs.readdirSync(AGENTS_DIR).filter(f => f.endsWith('.md')))
        {
            const text = fs.readFileSync(path.join(AGENTS_DIR, agentFile), 'utf8');
            for (const m of text.matchAll(/`([a-z][a-z0-9]*(?:-[a-z0-9]+)+)`/g))
            {
                const token = (m[1] ?? '');
                if (!known.has(token) && !NON_SKILL_TOKENS.has(token))
                {
                    flag(`agents/${agentFile} references skill \`${token}\` - not a local skill dir or a manifest selector`);
                }
            }
        }
    }

    // 13b. Preload claims must match the frontmatter skills: block (see
    //      lintPreloadClaims for the measured regression this guards).
    if (fs.existsSync(AGENTS_DIR))
    {
        const skillDirSet = new Set(dirs);
        for (const agentFile of fs.readdirSync(AGENTS_DIR).filter(f => f.endsWith('.md')))
        {
            const text = fs.readFileSync(path.join(AGENTS_DIR, agentFile), 'utf8');
            for (const finding of lintPreloadClaims(agentFile, text, skillDirSet))
            {
                flag(finding);
            }
        }
    }

    // 14. House dotnet-* skills are original work, not vendored copies. Guard
    //     against the CONTRADICTORY 'Vendored from <kit>' inventory label
    //     reappearing on a dotnet-* SKILL.md (or its references) or the stack
    //     HTML in a dotnet-* context. Scoped to the false 'vendored from' label
    //     only - an honest 'Adapted from' / third-party notice is NOT blocked, so
    //     a future genuinely-incorporated skill can still carry its MIT credit.
    //     (The ponytail row's vendoring note is unrelated and lives on a
    //     non-dotnet row, so scope the HTML scan to dotnet-* lines.)
    const provenance = /\bvendored from\b/i;
    for (const dir of dirs.filter(d => d.startsWith('dotnet')))
    {
        const files = [path.join(SKILLS_DIR, dir, 'SKILL.md')];
        const refsDir = path.join(SKILLS_DIR, dir, 'references');
        if (fs.existsSync(refsDir))
        {
            files.push(...fs.readdirSync(refsDir).filter(f => f.endsWith('.md')).map(f => path.join(refsDir, f)));
        }

        for (const file of files.filter(fs.existsSync))
        {
            if (provenance.test(fs.readFileSync(file, 'utf8')))
            {
                flag(`${path.relative(ROOT, file)} contains a 'Vendored from' label - house dotnet-* skills are original work, drop the provenance note`);
            }
        }
    }

    for (const line of fs.readFileSync(STACK_HTML, 'utf8').split('\n'))
    {
        if (/dotnet-/.test(line) && provenance.test(line))
        {
            flag(`alfred-code.html has a dotnet-* line with a 'Vendored from' label - house dotnet-* skills are original work`);
        }
    }

    // 15. A description over 1,000 chars FAILS the build - skills and agents alike. Every
    //     description is loaded into every session before a single message (check 33 sums them),
    //     so past that bar the routing prose is paid for on every turn of every install. This was a
    //     warning at 1,100: nine descriptions sat between 1,004 and 1,146 and it fired on none of
    //     them. It is the backstop now: 15b caps an agent at 300 and 15c a skill at 160 (2.1.2 moved
    //     the Companions, version floors and negative scope into each skill's '## When to use').
    const DESC_LIMIT = 1000;
    const descriptionFiles: [string, string][] = [
        ...dirs.map((dir): [string, string] => [`skills/${dir}/SKILL.md`, path.join(SKILLS_DIR, dir, 'SKILL.md')]),
        ...fs.readdirSync(AGENTS_DIR).filter(f => f.endsWith('.md')).sort().map((f): [string, string] => [`agents/${f}`, path.join(AGENTS_DIR, f)]),
    ];
    for (const [label, file] of descriptionFiles)
    {
        if (!fs.existsSync(file))
        {
            continue;
        }

        const source = fs.readFileSync(file, 'utf8');
        const fm = source.match(/^---\r?\n([\s\S]*?)\r?\n---/);
        if (!fm)
        {
            continue;
        }

        let meta: unknown;
        try
        {
            meta = yaml.load(fm[1] ?? '');
        }
        catch
        {
            continue;   // checks 1 and 18 already flagged the YAML failure
        }

        const description = isObject(meta) ? meta['description'] : undefined;
        const whenToUse = isObject(meta) ? meta['when_to_use'] : undefined;
        if (typeof description === 'string' && description.length > DESC_LIMIT)
        {
            flag(`${label} description is ${description.length} chars (> ${DESC_LIMIT}) - trim it; every description is always-on context in every install`);
        }
        if (label.startsWith('agents/')) for (const finding of [...lintAgentDescription(label, description), ...lintAgentShape(label, description, source.slice(fm[0].length)), ...lintAgentTurnCap(label, meta, source.slice(fm[0].length))]) flag(finding);
        if (label.startsWith('skills/')) for (const finding of lintSkillDescription(label, description, whenToUse)) flag(finding);
    }

    // 16. An agent told to invoke the Skill tool must carry 'Skill' in its tools:
    //     allowlist - otherwise it deadlocks on the very convention gate the
    //     instruction exists to satisfy (the exact regression this guards against).
    if (fs.existsSync(AGENTS_DIR))
    {
        for (const agentFile of fs.readdirSync(AGENTS_DIR).filter(f => f.endsWith('.md')))
        {
            const text = fs.readFileSync(path.join(AGENTS_DIR, agentFile), 'utf8');
            const toolsLine = text.match(/^tools:\s*(.+)$/m);
            const tools = toolsLine ? (toolsLine[1] ?? '').split(',').map(t => t.trim()) : [];
            if (/invoke the Skill tool/i.test(text) && !tools.includes('Skill'))
            {
                flag(`agents/${agentFile} tells the agent to invoke the Skill tool but 'Skill' is not in its tools: allowlist - it would deadlock on the convention gate`);
            }

            // 40. ... and every name in that allowlist resolves to a real tool.
            for (const finding of lintAgentTools(`agents/${agentFile}`, text)) flag(finding);

            // 43. ... and no allowlist names an MCP server, and a seat running the handoff bus holds Bash.
            for (const finding of lintAgentServerFree(`agents/${agentFile}`, text)) flag(finding);
        }
    }

    // 18. rules/*.md and agents/*.md frontmatter must be strict
    //     YAML - the same failure mode check 1 guards for skills: an unquoted
    //     scalar containing ': ' breaks GitHub rendering AND any strict
    //     frontmatter parser. Rules need a non-empty description (pathless
    //     baseline) or a paths string array (path-scoped). Agents need
    //     name (= filename) plus the house keys: description, model, effort, tools.
    let rulesChecked = 0;
    let agentsChecked = 0;
    for (const target of [
        { dir: path.join(ROOT, 'stack', 'rules'), kind: 'rule' },
        { dir: path.join(ROOT, 'stack', 'agents'), kind: 'agent' },
    ])
    {
        for (const file of fs.readdirSync(target.dir).filter(f => f.endsWith('.md')).sort())
        {
            const rel = `${target.kind === 'rule' ? 'rules' : 'agents'}/${file}`;
            if (target.kind === 'rule') rulesChecked++; else agentsChecked++;
            const fm = fs.readFileSync(path.join(target.dir, file), 'utf8').match(/^---\r?\n([\s\S]*?)\r?\n---/);
            if (!fm)
            {
                flag(`${rel} has no YAML frontmatter block`);
                continue;
            }

            let meta: unknown;
            try
            {
                meta = yaml.load(fm[1] ?? '');
            }
            catch (err)
            {
                flag(`${rel} frontmatter is not valid YAML: ${yamlFailure(err)}`);
                continue;
            }

            if (!isObject(meta) || Array.isArray(meta))
            {
                flag(`${rel} frontmatter did not parse to a mapping`);
                continue;
            }

            if (target.kind === 'rule')
            {
                const hasDesc = typeof meta.description === 'string' && meta.description.trim() !== '';
                const hasPaths = Array.isArray(meta.paths) && meta.paths.length > 0 && meta.paths.every((p: unknown) => typeof p === 'string');
                if (!hasDesc && !hasPaths)
                {
                    flag(`${rel} frontmatter needs a non-empty 'description' (pathless) or a 'paths' string array (path-scoped)`);
                }
            }
            else
            {
                const expected = file.replace(/\.md$/, '');
                if (meta.name !== expected)
                {
                    flag(`${rel} frontmatter name is '${meta.name}', expected '${expected}'`);
                }

                for (const key of ['description', 'model', 'effort', 'tools'])
                {
                    if (typeof meta[key] !== 'string' || meta[key].trim() === '')
                    {
                        flag(`${rel} frontmatter has no non-empty '${key}'`);
                    }
                }
            }
        }
    }

    // 19. The HTML house-skills invocation column must match frontmatter (lintInvocationFlags).
    for (const msg of lintInvocationFlags({ manual: manualSkills, modelOnly: modelOnlySkills }, html))
    {
        flag(msg);
    }

    // 20. The committed dependency graph (meta/stack-graph.json) must match a
    //     fresh build from the current skills/agents/rules/manifests. Lazy-require
    //     avoids a load-time cycle (stack-graph.mts requires this module back).
    const stackGraph = require('./stack-graph.mts') as typeof import('./stack-graph.mts');
    if (stackGraph.readCommitted() !== stackGraph.serialize(stackGraph.buildStackGraph()))
    {
        flag('stack-graph: meta/stack-graph.json is stale - run `node scripts/stack-graph.mts --write` and commit it');
    }

    // 21. ONE version everywhere: setup-plugin's plugin.json (the release workflow tags each
    //     release v<version> from it) and the root plugin.json the catalog serves from main
    //     must agree, so a release never ships a manifest naming another version.
    const pluginManifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'setup-plugin', '.claude-plugin', 'plugin.json'), 'utf8'));
    let rootManifestVersion;
    try { rootManifestVersion = JSON.parse(fs.readFileSync(path.join(ROOT, '.claude-plugin', 'plugin.json'), 'utf8')).version; }
    catch { rootManifestVersion = undefined; }
    if (!pluginManifest.version)
    {
        flag('setup-plugin/.claude-plugin/plugin.json has no version - the release workflow tags each release from it');
    }
    else if (pluginManifest.version !== rootManifestVersion)
    {
        flag(`version drift: setup-plugin plugin.json '${pluginManifest.version}' vs .claude-plugin/plugin.json '${rootManifestVersion}' - run \`npm run plugin-manifest\`; the plugin and the release must carry ONE version`);
    }

    //     package.json carries the same version: it is the repo's own metadata, and a
    //     third number would read as a release nobody cut.
    const repoPackage = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
    if (pluginManifest.version && repoPackage.version !== pluginManifest.version)
    {
        flag(`version drift: package.json '${repoPackage.version}' vs setup-plugin plugin.json '${pluginManifest.version}' - package.json carries the plugin's version`);
    }

    // 42. What the manifest ENUMERATES must equal what is on disk - see lintPluginComponents.
    const pluginComponentDirs: Record<string, string[]> = {};
    for (const field of ['commands', 'agents', 'hooks'])
    {
        const dir = path.join(ROOT, 'setup-plugin', field);
        if (fs.existsSync(dir)) pluginComponentDirs[field] = field === 'commands' ? commandFiles(dir) : fs.readdirSync(dir).filter(f => f.endsWith('.md')).sort();
    }

    for (const finding of lintPluginComponents(pluginManifest, pluginComponentDirs)) flag(finding);

    // 22. The evidence catalog names only real artifacts, and every regex signal
    //     carries a display label. Rosters: skill dirs; MCPs/plugins from the
    //     installer blocks (active + commented - a commentable entry is still real).
    const evidencePath = path.join(ROOT, 'meta', 'evidence.json');
    let evidenceCatalog = null;
    try
    {
        evidenceCatalog = JSON.parse(fs.readFileSync(evidencePath, 'utf8'));
    }
    catch (err)
    {
        flag(`meta/evidence.json is unreadable: ${errorMessage(err)}`);
    }

    if (evidenceCatalog)
    {
        const rosters = {
            skills: new Set(dirs),
            mcps: new Set([...mcpsManifest.active, ...mcpsManifest.commented]),
            plugins: new Set([...pluginsManifest.active, ...pluginsManifest.commented]),
        };
        for (const finding of lintEvidenceCatalog(evidenceCatalog, rosters))
        {
            flag(finding);
        }

        // 28. The plugin-settings catalog - rows must name an installed plugin and carry a why.
        const pluginSettingsPath = path.join(ROOT, 'meta', 'plugin-settings.json');
        try
        {
            const pluginSettings = JSON.parse(fs.readFileSync(pluginSettingsPath, 'utf8'));
            for (const finding of lintPluginSettings(pluginSettings, rosters.plugins)) flag(finding);
        }
        catch (err)
        {
            flag(`meta/plugin-settings.json is unreadable: ${errorMessage(err)}`);
        }

        // 30. Capability sentences in the stack's own source carry their probe.
        try
        {
            for (const finding of lintCapabilityClaims(capabilityClaimFiles())) flag(finding);
        }
        catch (err)
        {
            flag(`the capability-claim sweep could not run: ${errorMessage(err)}`);
        }

        // 32. House voice in the SHIPPED text: no em-dash. The guided walks and the rules are the
        //     only voice source on a fresh install (the alfred-interaction rule is not there yet),
        //     so a dash that reaches a project teaches the wrong one - measured, a first-run
        //     narration line opened with an em-dash on exactly that surface.
        //     The same walk flags characters nobody can see (hiddenChars), over scripts/ too (voiceSweep).
        try
        {
            const { dashed, hidden } = voiceSweep();
            for (const site of dashed) flag(`house voice: an em-dash in shipped text at ${site} - single dashes only`);
            for (const line of hidden) flag(line);
        }
        catch (err)
        {
            flag(`the em-dash sweep could not run: ${errorMessage(err)}`);
        }

        // 29. The deliberate-only roster vs the fresh-session hook's ORCHESTRATION list.
        try
        {
            const deliberate = localSkillDirs()
                .filter((d) => /^\s*disable-model-invocation:\s*true\s*$/m.test(fs.readFileSync(path.join(SKILLS_DIR, d, 'SKILL.md'), 'utf8')));
            const hookSrc = fs.readFileSync(path.join(ROOT, 'stack', 'hooks', 'guard-fresh-session-start-command.mts'), 'utf8');
            for (const finding of lintOrchestrationRoster(deliberate, hookSrc)) flag(finding);
        }
        catch (err)
        {
            flag(`the deliberate-only roster check could not run: ${errorMessage(err)}`);
        }

        // 23. The judgment catalog (meta/judgment.json) - same silent-miss
        //     class: refs must resolve, overlaps carry both gaps, thresholds parse.
        const judgmentPath = path.join(ROOT, 'meta', 'judgment.json');
        let judgmentCatalog = null;
        try
        {
            judgmentCatalog = JSON.parse(fs.readFileSync(judgmentPath, 'utf8'));
        }
        catch (err)
        {
            flag(`meta/judgment.json is unreadable: ${errorMessage(err)}`);
        }

        if (judgmentCatalog)
        {
            const agentNames = fs.readdirSync(AGENTS_DIR).filter(f => f.endsWith('.md')).map(f => f.replace(/\.md$/, ''));
            for (const finding of lintJudgmentCatalog(judgmentCatalog, { ...rosters, agents: new Set(agentNames) }))
            {
                flag(finding);
            }
        }
    }

    // 31. guard-secret-value-words.mts (a part of guard-secret-value-command.mts) judges a key by meta/environment.json's `secret_key_pattern`, and layout-variables.mts names a
    //     `.variables` key by it (D7); both ship into projects without meta/, so each carries a copy - and the copy
    //     must be byte-identical, or a key the catalog calls secret is one the guard lets through.
    try
    {
        const envCatalog = JSON.parse(fs.readFileSync(path.join(ROOT, 'meta', 'environment.json'), 'utf8'));
        for (const file of ['guard-secret-value-words.mts', 'layout-variables.mts'])
        {
            const hookSrc = fs.readFileSync(path.join(ROOT, 'stack', 'hooks', file), 'utf8');
            const m = hookSrc.match(/const SECRET_KEY_SOURCE = '([^']*)'/);
            if (!m)
            {
                flag(`${file}: no \`const SECRET_KEY_SOURCE = '...'\` literal - the environment.json parity check has nothing to compare`);
            }
            else if (m[1] !== envCatalog.secret_key_pattern)
            {
                flag(`${file} SECRET_KEY_SOURCE '${m[1]}' differs from meta/environment.json secret_key_pattern '${envCatalog.secret_key_pattern}'`);
            }
        }
    }
    catch (err)
    {
        flag(`the secret_key_pattern parity check (guard-secret-value-words.mts, layout-variables.mts) could not read its inputs: ${errorMessage(err)}`);
    }

    // 29. The capabilities usage policy carries a content stamp, and the stamp matches the block.
    //     That block ships VERBATIM into every project's generated awareness/AGENTS-AWARENESS.md,
    //     and nothing could tell a project carrying a two-release-old copy from a current one - the
    //     generated rule is never re-fetched, only re-generated by a user re-run. The stamp is what
    //     `/alfred-code:validate` compares a project's copy against, so it has to be true here first.
    try
    {
        const capPath = path.join(SKILLS_DIR, 'capture-awareness', 'references', 'agents.md');
        const capLines = fs.readFileSync(capPath, 'utf8').split('\n');
        const start = capLines.findIndex((l) => l.startsWith('## Usage policy (fixed'));
        if (start < 0) { flag('capture-awareness/references/agents.md has no `## Usage policy (fixed ...)` heading - the stamped block moved or was renamed'); }
        else
        {
            const revLine = capLines[start + 1] || '';
            const declared = (revLine.match(/policy-rev:\s*([0-9a-f]{8})/) || [])[1];
            let end = start + 2;
            while (end < capLines.length && !(capLines[end] ?? '').startsWith('## ')) end += 1;
            const block = capLines.slice(start + 2, end).join('\n').trim();
            const actual = crypto.createHash('sha1').update(block).digest('hex').slice(0, 8);
            if (!declared) flag('capture-awareness/references/agents.md: the usage-policy block carries no `<!-- policy-rev: ... -->` line directly under its heading');
            else if (declared !== actual) flag(`capture-awareness/references/agents.md: policy-rev is ${declared} but the block hashes to ${actual} - the stamped policy changed, so bump the rev (projects compare their generated copy against it)`);
        }
    }
    catch (err)
    {
        flag(`capture-awareness/references/agents.md is unreadable: ${errorMessage(err)}`);
    }

    // 24. The shared-rules registry (meta/shared-rules.json) - the sanctioned multi-home
    //     rules. Any copy edited without its marker (and its sibling copies) updated fails
    //     here, so the multi-home sync is mechanical, not remembered.
    const sharedRulesPath = path.join(ROOT, 'meta', 'shared-rules.json');
    let sharedRules: SharedRules | null = null;
    try
    {
        sharedRules = JSON.parse(fs.readFileSync(sharedRulesPath, 'utf8'));
    }
    catch (err)
    {
        flag(`meta/shared-rules.json is unreadable: ${errorMessage(err)}`);
    }

    // 58. The environment catalog (meta/environment.json) against what the Node seed actually
    //     seeds - scripts/install/settings.mts, the one place that writes an ALFRED_CODE_ key into
    //     settings.json - plus the rename targets migrations.json names. (25 and 26 are the
    //     optional-cite checks CLAUDE.md names by number - do not renumber those; this was itself
    //     mislabeled 27, the suggests-edge check's own number, until F4.)
    try
    {
        const envCatalog = JSON.parse(fs.readFileSync(path.join(ROOT, 'meta', 'environment.json'), 'utf8'));
        // The writer is settings.mts and the settings-*.mts files it re-exports from.
        const installDir = path.join(ROOT, 'scripts', 'install');
        const seedSrc = fs.readdirSync(installDir).filter((name) => /^settings(-[a-z-]+)?\.mts$/.test(name)).sort()
            .map((name) => fs.readFileSync(path.join(installDir, name), 'utf8')).join('\n');
        let migrationsCatalog = null;
        try { migrationsCatalog = JSON.parse(fs.readFileSync(path.join(ROOT, 'meta', 'migrations.json'), 'utf8')); }
        catch { /* its own lint reports an unreadable migrations.json */ }
        const commandSrc: Record<string, string> = {};
        // init's install phase lives in a reference file it reads (2026-10-17: setup merged into init).
        for (const rel of ['references/init-install.md', 'commands/configure.md', 'commands/validate.md'])
        {
            commandSrc[rel] = fs.readFileSync(path.join(ROOT, 'setup-plugin', rel), 'utf8');
        }
        for (const finding of lintEnvironmentCatalog(envCatalog, seedSrc, migrationsCatalog, commandSrc))
        {
            flag(finding);
        }
    }
    catch (err)
    {
        flag(`meta/environment.json is unreadable: ${errorMessage(err)}`);
    }

    let sharedRuleCount = 0;
    let sharedRuleCopies = 0;
    if (sharedRules)
    {
        sharedRuleCount = Object.keys(sharedRules.rules || {}).length;
        sharedRuleCopies = Object.values(sharedRules.rules || {}).reduce((n, r) => n + (r.owner ? 1 : 0) + (r.sites || []).length, 0);
        for (const finding of lintSharedRules(sharedRules, f => fs.readFileSync(path.join(ROOT, f), 'utf8')))
        {
            flag(finding);
        }
    }

    // 25. Cross-skill LOAD directives must not name a skill the install can lack.
    //     Optional skills (not reachable from any seed closure - evidence-gated or
    //     opt-in only) are absent in most projects, so an unguarded 'load `x`' makes
    //     the model call a skill that is not there and take an 'Unknown skill' error.
    try
    {
        const recs = JSON.parse(fs.readFileSync(path.join(ROOT, 'meta', 'recommendations.json'), 'utf8'));
        const graph = JSON.parse(fs.readFileSync(path.join(ROOT, 'meta', 'stack-graph.json'), 'utf8'));
        const skillDirs = new Set(dirs);
        const agentNames = new Set(fs.existsSync(AGENTS_DIR)
            ? fs.readdirSync(AGENTS_DIR).filter(f => f.endsWith('.md')).map(f => f.replace(/\.md$/, ''))
            : []);
        const optional = optionalSkills(recs, graph, skillDirs);
        const optionalSeats = optionalAgents(recs, graph, agentNames);
        const closures = seedClosures(recs, graph);
        const pluginNames = new Set([...pluginsManifest.active, ...pluginsManifest.commented]);
        // each scanned file with the artifact that OWNS it, so check 26 can ask which stacks
        // ship it: a skill's references belong to the skill, an agent/rule to itself.
        const scanned: ([string, string, null, null] | [string, string, ClosureKind, string])[] = [];
        for (const dir of dirs)
        {
            const skillFile = path.join(SKILLS_DIR, dir, 'SKILL.md');
            if (fs.existsSync(skillFile)) scanned.push([`skills/${dir}/SKILL.md`, skillFile, 'skills', dir]);
            const refDir = path.join(SKILLS_DIR, dir, 'references');
            if (fs.existsSync(refDir))
            {
                for (const f of fs.readdirSync(refDir).filter(f => f.endsWith('.md')))
                {
                    scanned.push([`skills/${dir}/references/${f}`, path.join(refDir, f), 'skills', dir]);
                }
            }
        }

        if (fs.existsSync(AGENTS_DIR))
        {
            for (const f of fs.readdirSync(AGENTS_DIR).filter(f => f.endsWith('.md')))
            {
                scanned.push([`agents/${f}`, path.join(AGENTS_DIR, f), 'agents', f.replace(/\.md$/, '')]);
            }
        }

        if (fs.existsSync(CLAUDE_RULES_DIR))
        {
            for (const f of fs.readdirSync(CLAUDE_RULES_DIR).filter(f => f.endsWith('.md')))
            {
                scanned.push([`rules/${f}`, path.join(CLAUDE_RULES_DIR, f), 'rules', f.replace(/\.md$/, '')]);
            }
        }

        scanned.push(['AGENTS.template.md', AGENTS_TEMPLATE, null, null]);

        for (const [label, file, kind, owner] of scanned)
        {
            const text = fs.readFileSync(file, 'utf8');
            for (const finding of lintOptionalCites(label, text, optional, { agents: optionalSeats, self: owner }))
            {
                flag(finding);
            }

            // 27. No install edge from a name: the removed `suggests:` frontmatter must not return.
            for (const finding of lintSuggestionEdges(label, text)) flag(finding);

            // 37. A plugin-qualified name carries its content clause or it teaches nothing.
            for (const finding of lintPluginCites(label, text, pluginNames)) flag(finding);

            // 26 + 36. Cross-stack coupling: a load directive naming a skill (26) or a seat (36)
            //     that is absent from at least one stack the CITING artifact itself ships into.
            //     Check 25 is the special case where the target reaches no stack at all; this is the
            //     one that bit in practice - a cross-cutting agent installed in every project naming
            //     `angular-security`, which a .NET-only install never has.
            if (!kind) continue;
            const absent = absentSkillsFor(closures, kind, owner, skillDirs);
            for (const s of absent) if (optional.has(s)) absent.delete(s);   // already reported above
            const absentSeats = absentAgentsFor(closures, kind, owner, agentNames);
            for (const a of absentSeats) if (optionalSeats.has(a)) absentSeats.delete(a);
            const host = [...hostStacks(closures, kind, owner)];
            const opts: CiteOptions = {
                agents: absentSeats,
                self: owner,
                citerKind: kind === 'skills' ? 'skill' : kind.replace(/s$/, ''),
                absentIn: (name: string, layer: 'agents' | 'skills'): string[] => host.filter(t => !closureOf(closures, t)[layer].has(name)),
            };
            for (const finding of lintOptionalCites(label, text, absent, opts)) flag(finding);
        }
    }
    catch (err)
    {
        flag(`optional-cite check could not run: ${errorMessage(err)}`);
    }

    // 34. Every `references/<file>.md` a skill names resolves - own folder, the sibling named beside
    //     it, or some skill folder for a capability-described owner. A sibling rename used to dangle
    //     these locating pointers silently (surface-4 audit: 69 cross-skill pointers, none checked).
    for (const finding of lintReferencePointers(SKILLS_DIR, localSkillDirs())) flag(finding);

    // 41. A reference over 100 lines opens with a table of contents in its first 15.
    for (const finding of lintReferenceContents(SKILLS_DIR, localSkillDirs())) flag(finding);
    // 61. Every ask template marks exactly one option (Recommended), and the flow skills keep theirs.
    {
        const askFiles = [];
        for (const d of localSkillDirs())
        {
            const files = [path.join(SKILLS_DIR, d, 'SKILL.md')];
            const refDir = path.join(SKILLS_DIR, d, 'references');
            if (fs.existsSync(refDir)) for (const r of fs.readdirSync(refDir)) if (r.endsWith('.md')) files.push(path.join(refDir, r));
            for (const f of files) if (fs.existsSync(f)) askFiles.push({ skill: d, file: path.relative(ROOT, f), text: fs.readFileSync(f, 'utf8') });
        }
        const setupFiles = setupAskFiles(ROOT);
        for (const finding of lintAskTemplates([...askFiles, ...setupFiles])) flag(finding);
        for (const finding of lintSetupAskPresence(setupFiles)) flag(finding);
        const flowTexts: Record<string, string | undefined> = {};
        for (const d of ASK_FLOW_SKILLS) { const f = path.join(SKILLS_DIR, d, 'SKILL.md'); flowTexts[d] = fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : undefined; }
        for (const finding of lintFlowAskPresence(flowTexts)) flag(finding);
    }

    // 33. The ALWAYS-ON surface has a budget, and the number is printed every run. Everything here
    //     is re-sent on EVERY message of every session and every subagent of an install that takes
    //     it: the pathless baseline rules load like CLAUDE.md, each agent's and model-invocable skill's
    //     `description` rides the dispatch/skill inventory, and every generated capabilities rule carries
    //     the same fixed text. An audit of 164 sessions measured the standing floor at 87k-134k tokens per
    //     message and the stack-owned share at roughly a third of it, with nothing in the repo measuring -
    //     so a paragraph added here costs more than the same paragraph anywhere else, and it used to cost
    //     it invisibly. What is counted is what the model is SENT (alwaysOnSurface, below).
    let alwaysOn = null;
    try
    {
        alwaysOn = alwaysOnSurface({ rulesDir: CLAUDE_RULES_DIR, agentsDir: AGENTS_DIR, skillsDir: SKILLS_DIR });
        // A budget to DEFEND, not a target to grow into; raising it is a deliberate edit with a reason, which is the
        // point. 70,000 sat about 40% over the measured surface (48,977 on 2026-09-30); 80,000 since the seats'
        // '(Tools: ...)' listing counts (the user's 2026-10-13 ruling, 'Count them, cap 80k': 76,449 measured, the
        // tools lists 21,955 of it after the navigation server's memory tools left every grant).
        const ALWAYS_ON_MAX = 80000;
        if (alwaysOn.total > ALWAYS_ON_MAX)
        {
            flag(`always-on surface ${alwaysOn.total} chars (~${Math.round(alwaysOn.total / 4000)}k tokens) is over the ${ALWAYS_ON_MAX} budget`
                + ` - ${alwaysOnParts(alwaysOn)}.`
                + ` Every one of those characters is re-sent on every message of every session and subagent: trim, or raise the budget deliberately.`);
        }
    }
    catch (err)
    {
        flag(`the always-on surface measurement could not run: ${errorMessage(err)}`);
    }

    // 73. The rule loader (rules-session-command.mts) carries what ships: the shipped pathless rules fit three of its five parts,
    //     every shipped glob compiles, and its locked list is recommendations.json's `always.rules`.
    try
    {
        const files = fs.readdirSync(CLAUDE_RULES_DIR).filter((f) => f.endsWith('.md')).sort();
        const texts = files.map((f): [string, string] => [f, fs.readFileSync(path.join(CLAUDE_RULES_DIR, f), 'utf8')]);
        const always = texts.filter(([, t]) => !rulesSession.pathsOf(t).length)
            .map(([f, t]) => ({ name: f.replace(/\.md$/, ''), rel: `.alfred/stack/rules/${f}`, text: rulesSession.render(t) }));
        // Packed with the canary's natives line, as an install's part 1 carries it (2026-11-22: lint read 3 parts, an install 4).
        const n = rulesSession.parts(always, { natives: ['alfred-rules'] }).parts.length;
        if (n > 3) flag(`the shipped pathless rules take ${n} rule-loader parts, over 3 of its 5 - trim a rule (check 73)`);
        for (const [f, t] of texts)
            for (const g of rulesSession.pathsOf(t))
                if (!rulesSession.pathGlob(g)) flag(`${f}: glob '${g}' uses ? [ { or !, which the rule loader cannot match (check 73)`);
        const locked = JSON.parse(fs.readFileSync(path.join(ROOT, 'meta', 'recommendations.json'), 'utf8')).always.rules;
        if ([...locked].sort().join() !== [...rulesSession.LOCKED_RULES].sort().join())
            flag(`rules-session-command.mts LOCKED_RULES (${rulesSession.LOCKED_RULES.join(', ')}) differs from recommendations.json always.rules (check 73)`);
    }
    catch (err)
    {
        flag(`the rule-loader check could not run: ${errorMessage(err)} (check 73)`);
    }

    // 44 + 45. Plugin placement is computed: the core is the only plugin, and the generated entries are current.
    // 46. The repo root carries no default component path the plugin would auto-discover (spike S9c).
    // 47. The root plugin manifest passes `claude plugin validate`, warnings included.
    for (const finding of lintPluginPlacement()) flag(finding);
    for (const finding of lintRepoRootReserved()) flag(finding);
    // 48. The core's hooks block matches the manifest's own wiring table.
    for (const finding of lintHooksEntry()) flag(finding);
    // 49. The LIVE root plugin.json matches the generated core entry - a hand edit is drift, not a change - and no
    // marketplace.json is back at the root: the catalog lives in BRAND.catalog since 2026-11-14.
    for (const finding of lintMarketplaceEntries()) flag(finding);
    // 50. Every agent's `skills:` preload is spelled as the placement homes it - bare, the project copy.
    for (const finding of lintAgentPreloads()) flag(finding);
    // 51. The seed's CORE_DEP_PLUGINS mirrors the manifest's parked cross-marketplace dependencies.
    for (const finding of lintCoreDependencies()) flag(finding);
    // 52. Nothing the plugin ships depends on a plugin `bin/` entry (spike S4: Windows NOT RUN).
    for (const finding of lintNoPluginBin()) flag(finding);
    // 53. The plugin declares no MCP server and the manifest lists none.
    for (const finding of lintMcpEntries()) flag(finding);
    // 54. No shipped file names an MCP tool by its BARE server spelling - it would never resolve.
    for (const finding of lintMcpToolNames()) flag(finding);
    // 59. No shipped file names a plugin tool whose plugin carries no server - a renamed server's old spelling.
    for (const finding of lintStaleMcpToolNames()) flag(finding);
    // 67. No shipped skill, rule, seat or command body names an MCP tool or a server the stack retired (spec N8).
    for (const finding of lintServerFreeBodies()) flag(finding);
    // 63. Every seat's tools: / disallowedTools: lines are what meta/seat-tools.json generates (scripts/seat-tools.mts):
    // a server granted whole, the tools the seat must not hold removed - so a hand edit, a new seat with no row, or a
    // pin that adds a tool (which reaches no seat until the json names it) is a finding until --write runs.
    let seatDrift: string[];
    try { seatDrift = seatToolsDrift(); }
    catch (err) { seatDrift = [`meta/seat-tools.json or meta/mcp-tools.json could not be read (${errorMessage(err)}), so no seat's tool lines were checked`]; }
    for (const finding of seatDrift) flag(finding);
    // 43, the rows' side: a row names serena's navigation tools and no other server tool, and an LSP row names all of them.
    let rowFindings: string[];
    try { rowFindings = lintSeatRowsServerFree(); }
    catch (err) { rowFindings = [`meta/seat-tools.json or meta/tool-adapters.json could not be read (${errorMessage(err)}), so no row was checked for server tools`]; }
    for (const finding of rowFindings) flag(finding);
    // 66. The adapter table the capture skill and the hooks read is what meta/tool-adapters.json builds
    // (scripts/tool-adapters.mts): a stale copy, or a job or edit tool its pinned server does not have, is a finding.
    let adapterDrift: string[];
    try { adapterDrift = toolAdaptersDrift(); }
    catch (err) { adapterDrift = [`meta/tool-adapters.json or meta/mcp-tools.json could not be read (${errorMessage(err)}), so the adapter table was not checked`]; }
    for (const finding of adapterDrift) flag(finding);
    // 68. Every claim of meta/conformance.json cites the line that states its behaviour (scripts/conformance.mts): a marker
    // that left its file sends the claim to review with the change that moved it.
    let conformanceDrift: string[];
    try { conformanceDrift = lintConformance(loadClaims()); }
    catch (err) { conformanceDrift = [`meta/conformance.json could not be read (${errorMessage(err)}), so no claim's marker was checked (check 68)`]; }
    for (const finding of conformanceDrift) flag(finding);
    // 69. Each skill's scripts/ folder carries the CommonJS marker.
    for (const finding of checkSkillScriptMarkers()) flag(finding);
    // 64. meta/skill-headings.json holds every stack skill's CURRENT heading, so the next description change still knows
    // this one (the installer's M3 claim of an older copy the stamp does not record, scripts/install/skill-headings.mts).
    for (const finding of lintSkillHeadings()) flag(finding);
    // 60. The inventory page's inline script parses - a broken string there renders an empty page.
    for (const finding of lintPageScripts()) flag(finding);
    // 60b. The inventory page shows every seat at its frontmatter pin.
    for (const finding of lintHtmlSeatPins()) flag(finding);
    // 55. Our own workflows: no event field spliced into run, no floating third-party action, no
    //     pull_request_target checkout of the PR head.
    for (const finding of lintWorkflows(workflowFiles())) flag(finding);
    // 56. No retired plugin's name is left in shipped stack text.
    for (const finding of lintRetiredNames(stackTextFiles())) flag(finding);
    // 57. No tracked line spells the retired 1.x name.
    for (const finding of lintLegacyNames(repoTextFiles())) flag(finding);
    // 65. No text names a home the 2.8.0 layout moved (stack/hooks/layout.mts LAYOUT_MOVES).
    for (const finding of lintOldLocations(repoTextFiles())) flag(finding);
    // 70. No tracked text names a retired quality name.
    for (const finding of lintRetiredQuality(repoTextFiles())) flag(finding);
    // 70b. Each umbrella's parts have one home.
    {
        const { renamed } = loadManifest(ROOT);
        const umbrellas = Object.entries(renamed.parts).map(([name, parts]) =>
        {
            let routerText = '';
            try { routerText = fs.readFileSync(path.join(SKILLS_DIR, name, 'SKILL.md'), 'utf8'); }
            catch { flag(`umbrellaParts ${name}: no stack/skills/${name}/SKILL.md (check 70b)`); }
            return { name, routerText, parts, ...(name === 'capture-quality' ? { topics: QUALITY_TOPICS } : {}) };
        });
        for (const finding of lintUmbrellaTopics({ umbrellas, renamedTopics: renamed.topics, renamedSkills: renamed.skills })) flag(finding);
    }
    // 71. A test compares paths through scripts/test-paths.mts; the older non-native realpath calls stay pinned.
    for (const finding of lintRealpathPins(repoTextFiles())) flag(finding);
    // 72. No tracked comment cites a file under the machine-local docs/superpowers/.
    for (const finding of lintSuperpowersCites(repoTextFiles())) flag(finding);
    for (const finding of lintMarketplaceSchema()) flag(finding);

    if (findings.length > 0)
    {
        for (const finding of findings)
        {
            console.error(`LINT: ${finding}`);
        }

        console.error(`\n${findings.length} finding(s).`);
        process.exit(1);
    }

    console.log(`lint-skills: clean (${dirs.length} skills, ${primary.active.size} active manifest entries, `
        + `${pluginsManifest.active.size} plugins, ${mcpsManifest.active.size} MCPs; manifest + HTML in sync; `
        + `${rulesChecked} rules + ${agentsChecked} agents frontmatter-clean; `
        + `${sharedRuleCount} shared rule(s), ${sharedRuleCopies} copies in sync; `
        + `always-on surface ~${Math.round((alwaysOn ? alwaysOn.total : 0) / 4000)}k tokens${alwaysOn ? ` - ${alwaysOnParts(alwaysOn)} = ${alwaysOn.total} chars` : ''}).`);
}

// 48. The stack hooks ride the CORE entry (2.0.0, 'Fold into core'), GENERATED from the manifest's
// own hooks[] wiring table, so the plugin route and the settings.json route cannot drift while both
// exist. A matcher edited in one place and not the other is exactly the bug this catches: the copied
// hook would still gate a tool the plugin hook no longer sees, or the reverse. `liveIn` is a parsed
// plugin manifest for a test; the lint reads the committed file.
export function lintHooksEntry(liveIn?: Record<string, unknown>): string[]
{
    const out: string[] = [];
    let wanted;
    let stack;
    try { wanted = buildMod.coreEntry(); stack = buildMod.hooksBlock(buildMod.parseHookWirings()); }
    catch (err) { return [`the core's hooks could not be generated: ${errorMessage(err)}`]; }

    let live = liveIn;
    if (!live)
    {
        try { live = JSON.parse(fs.readFileSync(path.join(ROOT, '.claude-plugin/plugin.json'), 'utf8')); }
        catch (err) { return [`.claude-plugin/plugin.json could not be read: ${errorMessage(err)}`]; }
    }

    if (!live || live.name !== wanted.name) return [`.claude-plugin/plugin.json is not the \`${wanted.name}\` manifest - run \`npm run plugin-manifest\`.`];
    if (JSON.stringify(live.hooks) !== JSON.stringify(wanted.hooks))
        out.push(`the \`${wanted.name}\` plugin manifest's hooks are STALE against the manifest's hooks table - run \`npm run plugin-manifest\` (\`node scripts/build-marketplace.mts --hooks-entry\` prints the wanted block).`);

    // Every wired hook file exists, and every hook file that exists is either wired or an engine.
    const ENGINES = new Set(['docs.js', 'docs-command.mts', 'docs-base.mts', 'docs-sections.mts', 'history.js', 'layout.mts', 'handoff.js', 'secret-chain.mts', 'secrets-run.js', 'secrets-run-command.mts', 'hook-prelude.mts', 'hook-prelude-constants.mts', 'hook-prelude-layout.mts', 'hook-prelude-gates.mts', 'hook-prelude-twin.mts', 'hook-prelude-transcript.mts', 'hook-prelude-approval.mts', 'hook-prelude-modes.mts', 'hook-prelude-flow.mts', 'hook-prelude-host.mts', 'hook-prelude-park.mts', 'hook-prelude-verdict.mts', 'hook-prelude-stop.mts', 'hook-prelude-scoring.mts', 'hook-prelude-review.mts', 'fresh-session.mts', 'fresh-session-types.mts', 'fresh-session-state.mts', 'fresh-session-window.mts', 'fresh-session-settle.mts', 'fresh-session-verdict.mts', 'shell-writes.mts', 'shell-writes-state.mts', 'shell-writes-constants.mts', 'shell-writes-lex.mts', 'shell-writes-quote.mts', 'shell-writes-walk.mts', 'shell-writes-words.mts', 'shell-writes-rules.mts', 'shell-writes-verbs.mts', 'shell-writes-interp.mts', 'shell-writes-carried.mts', 'shell-writes-scripts.mts', 'shell-writes-make.mts', 'shell-writes-vars.mts', 'shell-writes-alias.mts', 'shell-writes-git.mts', 'shell-writes-carried-context.mts', 'shell-writes-carried-steps.mts', 'shell-writes-carried-steps-2.mts', 'shell-writes-carried-of.mts', 'hidden-chars.mts', 'forge.mts', 'forge-types.mts', 'forge-vocab.mts', 'forge-api.mts', 'forge-shell.mts', 'forge-mcp.mts', 'forge-remote.mts', 'agent-cap.mts', 'agent-models.mts', 'session-status.mts', 'session-status-types.mts', 'session-status-constants.mts', 'session-status-base.mts', 'session-status-managed.mts', 'session-status-remove.mts', 'workspace-file.mts', 'plan-status.js', 'history-command.mts',
        'mode-settings.mts', 'json-file.mts', 'reply-budget.mts', 'rules-summary.mts', 'rules-session-read.mts', 'cross-read.mts', 'asked-calls.mts', 'discard-consent.mts', 'check-turn-build-command.mts', 'instrument-tool-usage-command.mts', 'plan-status-command.mts', 'plan-status-model.mts', 'plan-status-store.mts', 'plan-status-plan.mts', 'plan-status-mutate.mts', 'plan-status-verbs.mts', 'plan-status-view.mts', 'plan-status-time.mts', 'file-guards-command.mts', 'forge-session-command.mts', 'handoff-command.mts', 'history-session-command.mts', 'communication-reminder-command.mts', 'communication-reminder-types.mts', 'communication-reminder-state.mts', 'communication-reminder-turns.mts', 'communication-reminder-modes.mts', 'guard-unapproved-dispatch-command.mts', 'guard-unapproved-dispatch-context.mts', 'guard-unapproved-dispatch-steps.mts', 'shell-guards-command.mts', 'shell-guards-types.mts', 'shell-guards-base.mts', 'shell-guards-merge.mts', 'shell-guards-runner.mts', 'shell-guards-wait.mts', 'shell-guards-checks.mts', 'shell-guards-runner-line.mts', 'rules-session-command.mts', 'guard-data-class-command.mts', 'guard-data-class-types.mts', 'guard-data-class-pii.mts', 'guard-data-class-brief.mts', 'guard-protected-force-push-command.mts', 'guard-protected-force-push-types.mts', 'guard-protected-force-push-refs.mts', 'guard-protected-force-push-git.mts', 'guard-protected-force-push-head.mts', 'guard-protected-force-push-judge.mts', 'guard-catastrophic-rm-command.mts', 'guard-catastrophic-rm-types.mts', 'guard-catastrophic-rm-base.mts', 'guard-catastrophic-rm-target.mts', 'guard-catastrophic-rm-runtime.mts', 'guard-catastrophic-rm-loss.mts', 'guard-config-protection-command.mts', 'guard-config-protection-helpers.mts', 'guard-config-protection-base.mts', 'guard-config-protection-state.mts', 'guard-config-protection-types.mts', 'guard-config-protection-switches.mts', 'guard-config-protection-landed.mts', 'guard-cross-project-write-command.mts', 'guard-cross-project-write-helpers.mts', 'guard-cross-project-write-base.mts', 'guard-cross-project-write-state.mts', 'guard-cross-project-write-types.mts', 'guard-cross-project-write-roots.mts', 'guard-cross-project-write-plugin.mts', 'guard-cross-project-write-reads.mts', 'guard-read-whole-file-command.mts', 'guard-read-whole-file-types.mts', 'guard-read-whole-file-state.mts', 'guard-read-whole-file-base.mts', 'guard-read-whole-file-constants.mts', 'guard-read-whole-file-heredoc.mts', 'guard-read-whole-file-rules.mts', 'guard-read-whole-file-size.mts', 'guard-read-whole-file-verbs.mts', 'guard-read-whole-file-spans.mts', 'guard-fresh-session-start-command.mts', 'guard-fresh-session-start-state.mts', 'guard-fresh-session-start-types.mts', 'guard-fresh-session-start-base.mts', 'guard-fresh-session-start-ticks.mts', 'guard-fresh-session-start-hold.mts', 'guard-fresh-session-start-mode.mts', 'guard-fresh-session-start-flow.mts', 'guard-fresh-session-start-banner.mts', 'guard-fresh-session-start-block.mts', 'guard-secret-value-command.mts', 'guard-secret-value-types.mts', 'guard-secret-value-state.mts', 'guard-secret-value-base.mts', 'guard-secret-value-words.mts', 'guard-secret-value-pairs.mts', 'guard-secret-value-text.mts', 'guard-secret-value-paths.mts', 'guard-secret-value-mask.mts', 'guard-secret-value-stores.mts', 'guard-secret-value-collect.mts', 'guard-secret-value-scan.mts', 'guard-secret-value-context.mts', 'guard-secret-value-steps.mts', 'guard-secret-value-steps-2.mts', 'preferences-session-command.mts', 'preferences-session-types.mts', 'preferences-session-base.mts', 'preferences-session-consts.mts', 'preferences-session-paths.mts', 'preferences-session-docs.mts', 'preferences-session-needs.mts', 'preferences-session-marks.mts', 'preferences-session-shell.mts', 'preferences-session-seats.mts', 'preferences-session-push.mts', 'guard-stop-contract-command.mts', 'guard-stop-contract-types.mts', 'guard-stop-contract-io.mts', 'guard-stop-contract-runs.mts', 'guard-stop-contract-closes.mts', 'guard-stop-contract-credentials.mts', 'guard-stop-contract-patterns.mts', 'guard-stop-contract-context.mts', 'guard-stop-contract-steps-1.mts', 'guard-stop-contract-steps-2.mts', 'guard-stop-contract-steps-3.mts', 'guard-stop-contract-steps-4.mts', 'guard-stop-contract-steps-5.mts', 'guard-stop-contract-steps-6.mts', 'guard-stop-contract-stop-1.mts', 'guard-stop-contract-stop-2.mts', 'guard-stop-contract-stop-3.mts', 'guard-ungated-commit-command.mts', 'guard-ungated-commit-types.mts', 'guard-ungated-commit-receipts.mts', 'guard-ungated-commit-context.mts', 'guard-ungated-commit-steps-1.mts', 'guard-ungated-commit-steps-2.mts', 'guard-ungated-commit-steps-3.mts', 'guard-ungated-commit-steps-4.mts', 'guard-ungated-commit-steps-5.mts', 'guard-ungated-commit-runs-1.mts', 'docs-session-command.mts', 'docs-session-types.mts', 'docs-session-state.mts', 'docs-session-base.mts', 'docs-session-constants.mts', 'docs-session-store.mts', 'docs-session-record.mts', 'docs-session-start.mts', 'docs-session-ledger.mts', 'docs-session-seats.mts', 'docs-session-writes.mts', 'docs-session-hold.mts', 'docs-session-pretool.mts', 'docs-session-finish.mts', 'guard-web-command-types.mts', 'guard-web-command-constants.mts', 'guard-web-command-critical.mts', 'guard-web-command-forms.mts', 'guard-web-command-powershell.mts', 'guard-web-command-lines.mts', 'guard-web-command-effects.mts', 'guard-web-command-screen.mts', 'guard-web-command-command.mts', 'permission-park-types.mts', 'permission-park-constants.mts', 'permission-park-paths.mts', 'permission-park-git.mts', 'permission-park-effects.mts', 'permission-park-command.mts', 'permission-park-decide.mts', 'permission-park-shell.mts', 'permission-park-runbook.mts', 'guard-fresh-session-start-permissions.mts', 'guard-fresh-session-start-permissions-constants.mts', 'plan-status-wip.mts', 'plan-status-wip-store.mts', 'plan-time.js', 'plan-time-command.mts', 'plan-time-steps.mts', 'plan-time-constants.mts', 'plan-time-types.mts', 'guard-ungated-commit-wip.mts', 'guard-ungated-commit-wip-types.mts', 'guard-ungated-commit-wip-constants.mts', 'layout-plans.mts', 'layout-chain.mts', 'layout-variables.mts', 'layout-memory.mts', 'layout-docs-memory.mts', 'workspace-file-types.mts', 'workspace-file-checks.mts', 'workspace-file-legacy.mts', 'history-base.mts', 'history-start.mts']);
    const wired = new Set<string>();
    for (const [event, blocks] of Object.entries(stack))
        for (const block of blocks)
            for (const entry of block.hooks)
            {
                // The launcher shape is part of the contract: exec form, `node` itself with the script its first
                // argument - no shell, so Windows starts one process per hook and never a Git Bash console; a bare
                // script path needs the exec bit, which git carries into the plugin cache as committed.
                const m = entry.command === 'node' && Array.isArray(entry.args) ? String(entry.args[0] || '').match(/^\$\{CLAUDE_PLUGIN_ROOT\}\/stack\/hooks\/([a-z-]+\.js)$/) : null;
                if (!m)
                {
                    out.push(`the core's stack hooks run \`${[entry.command, ...(entry.args || [])].join(' ')}\` - every hook launches in exec form: command node, args ["\${CLAUDE_PLUGIN_ROOT}/stack/hooks/<file>"].`);
                    continue;
                }
                const file = (m[1] ?? '');
                wired.add(file);
                if (!fs.existsSync(path.join(ROOT, 'stack/hooks', file)))
                    out.push(`the core wires ${file}, which is not in stack/hooks/.`);
            }
    // The shell- and file-guard dispatchers run their guards in-process: a guard one lists is wired through it.
    if (wired.has(`${shellGuards.SELF}.js`))
        for (const guard of shellGuards.GUARDS) wired.add(`${guard}.js`);
    if (wired.has(`${fileGuards.SELF}.js`))
        for (const guard of fileGuards.NAMES) wired.add(`${guard}.js`);
    // So does history-session's Stop process, for the hooks that ride it (the turn build check, 2026-10-16).
    if (wired.has('history-session.js'))
        for (const rider of RIDERS) wired.add(`${rider}.js`);
    for (const file of fs.readdirSync(path.join(ROOT, 'stack/hooks')))
    {
        if (!/\.(js|mts)$/.test(file) || ENGINES.has(file) || wired.has(file)) continue;
        out.push(`stack/hooks/${file} is wired by nothing - add it to the installer's HOOKS table or name it an engine.`);
    }

    // The two gates belong to every wired hook, and to no engine.
    for (const file of wired)
    {
        const text = ((p) => [p, p.replace(/\.js$/, '-command.mts')].filter((q, i) => i === 0 || (q !== p && fs.existsSync(q))).map((q) => fs.readFileSync(q, 'utf8')).join('\n'))(path.join(ROOT, 'stack/hooks', file));
        if (!text.includes('STACK HOOK GATES'))
            out.push(`stack/hooks/${file} carries no stand-down gate - a plugin copy would fire beside a still-wired project copy.`);
        else if (file === `${shellGuards.SELF}.js` || file === `${fileGuards.SELF}.js`)
        {
            // Its guards gate themselves; its own gate is the copied-twin stand-down alone.
            const self = file.replace(/\.js$/, '');
            if (!text.includes(`yieldToCopiedTwin('${self}')`))
                out.push(`stack/hooks/${file} does not step aside for its copied twin - yieldToCopiedTwin('${self}').`);
        }
        // Options may follow the name (the dispatch guard's `{ setUp: false }`, M9); the name is what is held.
        else if (!new RegExp(`standDown\\('${file.replace(/\.js$/, '').replace(/[-]/g, '\\-')}'[,)]`).test(text))
            out.push(`stack/hooks/${file} names another hook in standDown() - the gate must name itself.`);
    }
    return out;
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
        // After module evaluation: check 20 requires stack-graph.mts, which imports this module back, and a require of an
        // ES module that is still evaluating is a cycle error.
        Promise.resolve().then(main).catch((err: unknown) =>
        {
            process.stderr.write(`${err instanceof Error ? err.stack : String(err)}\n`);
            process.exit(1);
        });
    }
}
