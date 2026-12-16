// main-2.mts - the second group of statement runs of the repo lint's main, lifted to module scope (Rule L2 of the file-splits plan, task H9).
// A run that reads or writes a context field takes the context of one main call first. This part holds no state of its own, and the context lives for one call.

import fs from 'fs';
import * as yaml from 'js-yaml';
import path from 'path';
import { ROOT, SKILLS_DIR, STACK_HTML, AGENTS_DIR, NON_SKILL_TOKENS } from './constants.mts';
import { lintPreloadClaims } from './cites.mts';
import { errorMessage, yamlFailure, isObject, localSkillDirs, lintEvidenceCatalog, lintJudgmentCatalog, lintCapabilityClaims, capabilityClaimFiles, voiceSweep, lintOrchestrationRoster, lintPluginSettings } from './checks-1.mts';
import { lintAgentDescription, lintAgentShape, lintAgentTurnCap, lintSkillDescription, lintAgentTools, lintAgentServerFree } from './checks-2.mts';
import { commandFiles, lintPluginComponents, lintInvocationFlags } from './checks-3.mts';
import { flag } from './findings.mts';
import type { LintContext } from './context.mts';

// Checks 13-16 and 18-19: skill cites, preload claims, provenance labels, description caps, the Skill grant and frontmatter.
export function citesAndDescriptions(ctx: LintContext): void
{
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
                if (!ctx.known.has(token) && !NON_SKILL_TOKENS.has(token))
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
        const skillDirSet = new Set(ctx.dirs);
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
    for (const dir of ctx.dirs.filter(d => d.startsWith('dotnet')))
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
        ...ctx.dirs.map((dir): [string, string] => [`skills/${dir}/SKILL.md`, path.join(SKILLS_DIR, dir, 'SKILL.md')]),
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
    ctx.rulesChecked = 0;
    ctx.agentsChecked = 0;
    for (const target of [
        { dir: path.join(ROOT, 'stack', 'rules'), kind: 'rule' },
        { dir: path.join(ROOT, 'stack', 'agents'), kind: 'agent' },
    ])
    {
        for (const file of fs.readdirSync(target.dir).filter(f => f.endsWith('.md')).sort())
        {
            const rel = `${target.kind === 'rule' ? 'rules' : 'agents'}/${file}`;
            if (target.kind === 'rule') ctx.rulesChecked++; else ctx.agentsChecked++;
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
    for (const msg of lintInvocationFlags({ manual: ctx.manualSkills, modelOnly: ctx.modelOnlySkills }, ctx.html))
    {
        flag(msg);
    }
}

// Checks 20, 21, 42 and 22: the dependency graph, the one version, the plugin components and the evidence catalog.
export function graphVersionsAndEvidence(ctx: LintContext): void
{
    if (ctx.stackGraph.readCommitted() !== ctx.stackGraph.serialize(ctx.stackGraph.buildStackGraph()))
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
            skills: new Set(ctx.dirs),
            mcps: new Set([...ctx.mcpsManifest.active, ...ctx.mcpsManifest.commented]),
            plugins: new Set([...ctx.pluginsManifest.active, ...ctx.pluginsManifest.commented]),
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
}
