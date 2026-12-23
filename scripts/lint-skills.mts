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
import fs from 'fs';
import { createRequire } from 'node:module';
import { existsSync, realpathSync } from 'node:fs';
import path from 'path';
import { alwaysOnParts, alwaysOnSurface } from './always-on-surface.mts';
import * as buildMod from './build-marketplace.mts';
import { lintConformance, loadClaims } from './conformance.mts';
import { lintMcpToolNames, lintServerFreeBodies, lintStaleMcpToolNames } from './lint-mcp-tools.mts';  // checks 54, 59, 67
import * as fileGuards from '../stack/hooks/file-guards-command.mts';
// Characters a reader cannot see - the class lives in stack/hooks/hidden-chars.mts, where the commit
// gate scans a commit's added lines with it too. A BOM at byte 0 of a .ps1 is kept (the default).
import { hiddenChars } from '../stack/hooks/hidden-chars.mts';
import { RIDERS } from '../stack/hooks/history-session-command.mts';
import { blockingStdio } from '../stack/hooks/hook-prelude.mts';
import * as shellGuards from '../stack/hooks/shell-guards-command.mts';
import { type ClosureKind, type CiteOptions, ROOT, SKILLS_DIR, MANIFEST_JSON, AGENTS_DIR, AGENTS_TEMPLATE, CLAUDE_RULES_DIR } from './lint-skills/constants.mts';
import { lintOptionalCites, lintPluginCites } from './lint-skills/cites.mts';
import { realpathPinsFor } from './lint-skills/pins.mts';
import { errorMessage } from './lint-skills/checks-1.mts';
import { optionalSkills, seedClosures, optionalAgents, closureOf, hostStacks, absentSkillsFor, absentAgentsFor } from './lint-skills/checks-2.mts';
import { repoTextFiles } from './lint-skills/checks-4.mts';
import type { LintContext } from './lint-skills/context.mts';
import { flag, findings } from './lint-skills/findings.mts';
import { skillsAndTokens, htmlInventory, countsAndManifests } from './lint-skills/main-1.mts';
import { citesAndDescriptions, graphVersionsAndEvidence } from './lint-skills/main-2.mts';
import { secretWordsStampAndRegistry, environmentCatalog, sharedRulesInSync, referencesAndAsks, ruleLoaderAndPlacement, seatsAndAdapters, tailChecks } from './lint-skills/main-3.mts';
export { NON_SKILL_TOKENS, TOOL_NAMES, ASK_FLOW_TEMPLATES, ASK_FLOW_SKILLS, SETUP_ASK_TEMPLATES, REALPATH_PINS } from './lint-skills/constants.mts';
export type { StackManifest } from './lint-skills/constants.mts';
export { availabilityCoverage, lintOptionalCites, lintPluginCites, lintPreloadClaims } from './lint-skills/cites.mts';
export { lintPluginPlacement, RESERVED_ROOT_NAMES, lintRepoRootReserved, lintCoreDependencies, lintNoPluginBin, lintMarketplaceEntries, validateFindings, lintEnvironmentCatalog } from './lint-skills/hooks.mts';
export { nonNativeRealpathCalls, realpathPinsFor, lintRealpathPins } from './lint-skills/pins.mts';
export { readStackManifest, manifestSkillMap, manifestFileList, localSkillDirs, manifestFlatSet, lintEvidenceCatalog, lintJudgmentCatalog, lintCapabilityClaims, capabilityClaimFiles, voiceSweep, lintOrchestrationRoster, lintPluginSettings, lintSharedRules } from './lint-skills/checks-1.mts';
export { optionalSkills, seedClosures, optionalAgents, hostStacks, absentSkillsFor, absentAgentsFor, lintWorkflows, lintAgentDescription, lintAgentShape, lintAgentTurnCap, SKILL_DESC_LIMIT, lintSkillDescription, lintReferencePointers, lintAgentTools, lintSkillHeadings, checkSkillScriptMarkers, lintAgentServerFree, lintSeatRowsServerFree, lintReferenceContents } from './lint-skills/checks-2.mts';
export { commandFiles, setupAskFiles, lintSetupAskPresence, hookOtherRe, lintAskTemplates, lintFlowAskPresence, lintPluginComponents, lintInvocationFlags, lintPageScripts, lintHtmlSeatPins } from './lint-skills/checks-3.mts';
export { lintRetiredNames, stackTextFiles, lintLegacyNames, lintOldLocations, lintOldVariablesName, lintOldVariablesDocs, lintSuperpowersCites, lintBangHandoff, lintRetiredQuality, lintUmbrellaTopics, repoTextFiles, lintRetiredLive } from './lint-skills/checks-4.mts';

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

function main(): void
{
    const ctx = {} as LintContext;
    skillsAndTokens(ctx);

    htmlInventory(ctx);

    countsAndManifests(ctx);

    citesAndDescriptions(ctx);

    // 20. The committed dependency graph (meta/stack-graph.json) must match a
    //     fresh build from the current skills/agents/rules/manifests. Lazy-require
    //     avoids a load-time cycle (stack-graph.mts requires this module back).
    ctx.stackGraph = require('./stack-graph.mts') as typeof import('./stack-graph.mts');
    graphVersionsAndEvidence(ctx);

    secretWordsStampAndRegistry(ctx);

    // 58. The environment catalog (meta/environment.json) against what the Node seed actually
    //     seeds - scripts/install/settings.mts, the one place that writes an ALFRED_CODE_ key into
    //     settings.json - plus the rename targets migrations.json names. (25 and 26 are the
    //     optional-cite checks CLAUDE.md names by number - do not renumber those; this was itself
    //     mislabeled 27, the suggests-edge check's own number, until F4.)
    environmentCatalog();

    sharedRulesInSync(ctx);

    // 25. Cross-skill LOAD directives must not name a skill the install can lack.
    //     Optional skills (not reachable from any seed closure - evidence-gated or
    //     opt-in only) are absent in most projects, so an unguarded 'load `x`' makes
    //     the model call a skill that is not there and take an 'Unknown skill' error.
    try
    {
        const recs = JSON.parse(fs.readFileSync(path.join(ROOT, 'meta', 'recommendations.json'), 'utf8'));
        const graph = JSON.parse(fs.readFileSync(path.join(ROOT, 'meta', 'stack-graph.json'), 'utf8'));
        const skillDirs = new Set(ctx.dirs);
        const agentNames = new Set(fs.existsSync(AGENTS_DIR)
            ? fs.readdirSync(AGENTS_DIR).filter(f => f.endsWith('.md')).map(f => f.replace(/\.md$/, ''))
            : []);
        const optional = optionalSkills(recs, graph, skillDirs);
        const optionalSeats = optionalAgents(recs, graph, agentNames);
        const closures = seedClosures(recs, graph);
        const pluginNames = new Set([...ctx.pluginsManifest.active, ...ctx.pluginsManifest.commented]);
        // each scanned file with the artifact that OWNS it, so check 26 can ask which stacks
        // ship it: a skill's references belong to the skill, an agent/rule to itself.
        const scanned: ([string, string, null, null] | [string, string, ClosureKind, string])[] = [];
        for (const dir of ctx.dirs)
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

    referencesAndAsks();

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

    ruleLoaderAndPlacement();
    // 48. The core's hooks block matches the manifest's own wiring table.
    for (const finding of lintHooksEntry()) flag(finding);
    seatsAndAdapters();
    // 68. Every claim of meta/conformance.json cites the line that states its behaviour (scripts/conformance.mts): a marker
    // that left its file sends the claim to review with the change that moved it.
    let conformanceDrift: string[];
    try { conformanceDrift = lintConformance(loadClaims()); }
    catch (err) { conformanceDrift = [`meta/conformance.json could not be read (${errorMessage(err)}), so no claim's marker was checked (check 68)`]; }
    for (const finding of conformanceDrift) flag(finding);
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
    const ENGINES = new Set(['quality-args.mts', 'quality-run.js', 'quality-run-command.mts', 'quality-run-store.mts', 'quality-run-units.mts', 'quality-run-proof.mts', 'docs.js','docs-command.mts', 'docs-base.mts', 'docs-sections.mts', 'docs-ctx.mts', 'docs-bind.mts', 'docs-repo.mts', 'docs-files.mts', 'docs-versioning.mts', 'docs-read.mts', 'docs-write.mts', 'docs-refs.mts', 'docs-promote.mts', 'docs-watch.mts', 'docs-scan.mts', 'history.js', 'layout.mts', 'handoff.js', 'secret-chain.mts', 'secrets-run.js', 'secrets-run-command.mts', 'hook-prelude.mts', 'hook-prelude-constants.mts', 'hook-prelude-layout.mts', 'hook-prelude-gates.mts', 'hook-prelude-twin.mts', 'hook-prelude-transcript.mts', 'hook-prelude-approval.mts', 'hook-prelude-modes.mts', 'hook-prelude-flow.mts', 'hook-prelude-host.mts', 'hook-prelude-park.mts', 'hook-prelude-verdict.mts', 'hook-prelude-stop.mts', 'hook-prelude-scoring.mts', 'hook-prelude-review.mts', 'fresh-session.mts', 'fresh-session-types.mts', 'fresh-session-state.mts', 'fresh-session-window.mts', 'fresh-session-settle.mts', 'fresh-session-verdict.mts', 'shell-writes.mts', 'shell-writes-state.mts', 'shell-writes-constants.mts', 'shell-writes-lex.mts', 'shell-writes-quote.mts', 'shell-writes-walk.mts', 'shell-writes-words.mts', 'shell-writes-rules.mts', 'shell-writes-find.mts', 'shell-writes-verbs.mts', 'shell-writes-interp.mts', 'shell-writes-carried.mts', 'shell-writes-scripts.mts', 'shell-writes-make.mts', 'shell-writes-vars.mts', 'shell-writes-alias.mts', 'shell-writes-git.mts', 'shell-writes-carried-context.mts', 'shell-writes-carried-steps.mts', 'shell-writes-carried-steps-2.mts', 'shell-writes-carried-of.mts', 'hidden-chars.mts', 'forge.mts', 'forge-types.mts', 'forge-vocab.mts', 'forge-api.mts', 'forge-shell.mts', 'forge-mcp.mts', 'forge-remote.mts', 'agent-cap.mts', 'agent-models.mts', 'session-status.mts', 'session-status-types.mts', 'session-status-constants.mts', 'session-status-base.mts', 'session-status-managed.mts', 'session-status-remove.mts', 'workspace-file.mts', 'plan-status.js', 'history-command.mts',
        'mode-settings.mts', 'json-file.mts', 'reply-budget.mts', 'rules-summary.mts', 'rules-session-read.mts', 'cross-read.mts', 'asked-calls.mts', 'discard-consent.mts', 'auto-approval.mts', 'run-made.mts', 'run-messages.mts', 'run-made-rows.mts', 'run-scan.mts', 'run-words.mts', 'own-lines.mts', 'guard-catastrophic-rm-trees.mts', 'check-turn-build-command.mts', 'instrument-tool-usage-command.mts', 'plan-status-command.mts', 'plan-status-model.mts', 'plan-status-store.mts', 'plan-status-plan.mts', 'plan-status-mutate.mts', 'plan-status-verbs.mts', 'plan-status-view.mts', 'plan-status-time.mts', 'file-guards-command.mts', 'forge-session-command.mts', 'handoff-command.mts', 'history-session-command.mts', 'communication-reminder-command.mts', 'communication-reminder-types.mts', 'communication-reminder-state.mts', 'communication-reminder-turns.mts', 'communication-reminder-modes.mts', 'communication-reminder-settings.mts', 'guard-unapproved-dispatch-command.mts', 'guard-unapproved-dispatch-context.mts', 'guard-unapproved-dispatch-steps.mts', 'shell-guards-command.mts', 'shell-guards-types.mts', 'shell-guards-base.mts', 'shell-guards-merge.mts', 'shell-guards-runner.mts', 'shell-guards-wait.mts', 'shell-guards-checks.mts', 'shell-guards-runner-line.mts', 'rules-session-command.mts', 'guard-data-class-command.mts', 'guard-data-class-types.mts', 'guard-data-class-pii.mts', 'guard-data-class-brief.mts', 'guard-protected-force-push-command.mts', 'guard-protected-force-push-types.mts', 'guard-protected-force-push-refs.mts', 'guard-protected-force-push-git.mts', 'guard-protected-force-push-head.mts', 'guard-protected-force-push-judge.mts', 'guard-catastrophic-rm-command.mts', 'guard-catastrophic-rm-types.mts', 'guard-catastrophic-rm-base.mts', 'guard-catastrophic-rm-target.mts', 'guard-catastrophic-rm-runtime.mts', 'guard-catastrophic-rm-loss.mts', 'guard-config-protection-command.mts', 'guard-config-protection-helpers.mts', 'guard-config-protection-base.mts', 'guard-config-protection-state.mts', 'guard-config-protection-types.mts', 'guard-config-protection-switches.mts', 'guard-config-protection-landed.mts', 'guard-cross-project-write-command.mts', 'guard-cross-project-write-helpers.mts', 'guard-cross-project-write-base.mts', 'guard-cross-project-write-state.mts', 'guard-cross-project-write-types.mts', 'guard-cross-project-write-roots.mts', 'guard-cross-project-write-plugin.mts', 'guard-cross-project-write-reads.mts', 'guard-cross-project-write-allow.mts', 'variables-trust.mts', 'guard-read-whole-file-command.mts', 'guard-read-whole-file-types.mts', 'guard-read-whole-file-state.mts', 'guard-read-whole-file-base.mts', 'guard-read-whole-file-constants.mts', 'guard-read-whole-file-heredoc.mts', 'guard-read-whole-file-rules.mts', 'guard-read-whole-file-size.mts', 'guard-read-whole-file-verbs.mts', 'guard-read-whole-file-spans.mts', 'guard-read-whole-file-entry.mts', 'guard-fresh-session-start-command.mts', 'guard-fresh-session-start-state.mts', 'guard-fresh-session-start-types.mts', 'guard-fresh-session-start-base.mts', 'guard-fresh-session-start-ticks.mts', 'guard-fresh-session-start-hold.mts', 'guard-fresh-session-start-mode.mts', 'guard-fresh-session-start-flow.mts', 'guard-fresh-session-start-banner.mts', 'guard-fresh-session-start-block.mts', 'guard-secret-value-command.mts', 'guard-secret-value-types.mts', 'guard-secret-value-state.mts', 'guard-secret-value-base.mts', 'guard-secret-value-words.mts', 'guard-secret-value-pairs.mts', 'guard-secret-value-text.mts', 'guard-secret-value-paths.mts', 'guard-secret-value-mask.mts', 'guard-secret-value-stores.mts', 'guard-secret-value-collect.mts', 'guard-secret-value-scan.mts', 'guard-secret-value-context.mts', 'guard-secret-value-steps.mts', 'guard-secret-value-steps-2.mts', 'preferences-session-command.mts', 'preferences-session-types.mts', 'preferences-session-base.mts', 'preferences-session-consts.mts', 'preferences-session-paths.mts', 'preferences-session-docs.mts', 'preferences-session-needs.mts', 'preferences-session-marks.mts', 'preferences-session-shell.mts', 'preferences-session-seats.mts', 'preferences-session-push.mts', 'guard-stop-contract-command.mts', 'guard-stop-contract-types.mts', 'guard-stop-contract-io.mts', 'guard-stop-contract-runs.mts', 'guard-stop-contract-closes.mts', 'guard-stop-contract-credentials.mts', 'guard-stop-contract-patterns.mts', 'guard-stop-contract-context.mts', 'guard-stop-contract-steps-1.mts', 'guard-stop-contract-steps-2.mts', 'guard-stop-contract-steps-3.mts', 'guard-stop-contract-steps-4.mts', 'guard-stop-contract-steps-5.mts', 'guard-stop-contract-steps-6.mts', 'guard-stop-contract-stop-1.mts', 'guard-stop-contract-stop-2.mts', 'guard-stop-contract-stop-3.mts', 'guard-ungated-commit-command.mts', 'guard-ungated-commit-types.mts', 'guard-ungated-commit-receipts.mts', 'guard-ungated-commit-context.mts', 'guard-ungated-commit-steps-1.mts', 'guard-ungated-commit-steps-2.mts', 'guard-ungated-commit-steps-3.mts', 'guard-ungated-commit-steps-4.mts', 'guard-ungated-commit-steps-5.mts', 'guard-ungated-commit-start.mts', 'guard-ungated-commit-runs-1.mts', 'docs-session-command.mts', 'docs-session-types.mts', 'docs-session-state.mts', 'docs-session-base.mts', 'docs-session-constants.mts', 'docs-session-store.mts', 'docs-session-record.mts', 'docs-session-start.mts', 'docs-session-ledger.mts', 'docs-session-seats.mts', 'docs-session-writes.mts', 'docs-session-hold.mts', 'docs-session-pretool.mts', 'docs-session-finish.mts', 'guard-web-command-types.mts', 'guard-web-command-constants.mts', 'guard-web-command-critical.mts', 'guard-web-command-forms.mts', 'guard-web-command-powershell.mts', 'guard-web-command-lines.mts', 'guard-web-command-effects.mts', 'guard-web-command-screen.mts', 'guard-web-command-command.mts', 'permission-park-types.mts', 'permission-park-constants.mts', 'permission-park-paths.mts', 'permission-park-git.mts', 'permission-park-effects.mts', 'permission-park-command.mts', 'permission-park-decide.mts', 'permission-park-shell.mts', 'permission-park-runbook.mts', 'guard-fresh-session-start-permissions.mts', 'guard-fresh-session-start-permissions-constants.mts', 'guard-fresh-session-start-entry.mts', 'plan-status-wip.mts', 'plan-status-wip-store.mts', 'plan-time.js', 'plan-time-command.mts', 'plan-time-steps.mts', 'plan-time-constants.mts', 'plan-time-types.mts', 'guard-ungated-commit-wip.mts', 'guard-ungated-commit-wip-types.mts', 'guard-ungated-commit-wip-constants.mts', 'guard-ungated-commit-findings.mts', 'layout-plans.mts', 'layout-chain.mts', 'layout-variables.mts', 'layout-variables-json.mts', 'layout-memory.mts', 'layout-docs-memory.mts', 'workspace-file-types.mts', 'workspace-file-checks.mts', 'workspace-file-legacy.mts', 'history-base.mts', 'history-start.mts']);    const wired = new Set<string>();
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
