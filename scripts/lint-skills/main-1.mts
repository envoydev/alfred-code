// main-1.mts - the first statement runs of the repo lint's main, lifted to module scope (Rule L2 of the file-splits plan, task H9).
// A run that reads or writes a context field takes the context of one main call first. This part holds no state of its own, and the context lives for one call.

import fs from 'fs';
import * as yaml from 'js-yaml';
import path from 'path';
import { BRAND } from '../install/brand.mts';
import { ROOT, SKILLS_DIR, README, STACK_HTML, AGENTS_DIR, AGENTS_TEMPLATE, CLAUDE_RULES_DIR, NON_SKILL_TOKENS } from './constants.mts';
import { yamlFailure, isObject, readStackManifest, manifestSkillMap, manifestFileList, localSkillDirs, manifestFlatSet } from './checks-1.mts';
import { parseStackHtml } from './checks-3.mts';
import { flag } from './findings.mts';
import type { LintContext } from './context.mts';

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

// Checks 1, 2, 3 and 6: every skill folder loads, is registered, and every backticked name in a skill file resolves.
export function skillsAndTokens(ctx: LintContext): void
{
    ctx.dirs = localSkillDirs();

    // The one Node-side source is meta/stack-manifest.json.
    ctx.raw = readStackManifest();
    ctx.primary = manifestSkillMap(ctx.raw.skills);   // canonical SKILLS view
    // The manifest's SKILLS rows name this repo's own skills by its GitHub slug.
    ctx.HOUSE_REPO = BRAND.slug;

    // 1. Every skill dir has a SKILL.md whose YAML frontmatter loads cleanly,
    //    names the skill after its directory, and carries a non-empty description.
    //    Also collects the manual-only set (disable-model-invocation) and the model-only set
    //    (user-invocable: false) for check 19.
    ctx.manualSkills = new Set<string>();
    ctx.modelOnlySkills = new Set<string>();
    for (const dir of ctx.dirs)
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
            ctx.manualSkills.add(dir);
        }

        if (meta['user-invocable'] === false)
        {
            ctx.modelOnlySkills.add(dir);
        }
    }

    // 2. Every local skill is registered (uncommented) in the manifests. (The README no
    //    longer carries a skills list - the HTML inventory is the browsable catalog and
    //    its own checks below keep it in sync; the README keeps only the headline counts.)
    for (const dir of ctx.dirs)
    {
        if (!ctx.primary.active.has(dir))
        {
            flag(`skills/${dir} is not registered in the installer SKILLS block`);
        }
    }

    // 3. Every active envoydev manifest entry has a local directory.
    for (const [skill, repo] of ctx.primary.active)
    {
        if (repo === ctx.HOUSE_REPO && !ctx.dirs.includes(skill))
        {
            flag(`SKILLS registers ${ctx.HOUSE_REPO}|${skill} but skills/${skill}/ does not exist`);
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
    ctx.known = new Set(ctx.dirs);
    for (const k of ctx.primary.active.keys()) ctx.known.add(k);
    for (const k of ctx.primary.commented.keys()) ctx.known.add(k);
    // A catalog MCP server is a known name too: the locked three carry the `alfred-` prefix since 2.2.0, so a body's
    // backticked `alfred-documentation` names the server, never a missing skill.
    for (const row of readStackManifest().mcps || []) if (row && row.name) ctx.known.add(row.name);
    const knownLower = new Map([...ctx.known].map(k => [k.toLowerCase(), k]));
    ctx.matchedNonSkill = new Set<string>();   // for check 11 (dead-allowlist reverse check)
    for (const dir of ctx.dirs)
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
                    ctx.matchedNonSkill.add(token);
                    continue;
                }

                if (ctx.known.has(token))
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
}

// Checks 8-11 and 18: the stack HTML agrees with the manifests, and the base template and rules name only known skills.
export function htmlInventory(ctx: LintContext): void
{
    // 8-10. The agent scripts are the source of truth for EVERYTHING in use: skills, plugins, and
    // MCPs. The stack HTML must agree with meta/stack-manifest.json.
    ctx.html = parseStackHtml();
    ctx.pluginsManifest = manifestFlatSet(ctx.raw.plugins, (r) => (r.id.split('@')[0] ?? ''));
    ctx.mcpsManifest = manifestFlatSet(ctx.raw.mcps, (r) => r.name);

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
    const resolvable = new Set(ctx.known);   // all skills (dirs + every manifest selector)
    for (const s of [...ctx.pluginsManifest.active, ...ctx.pluginsManifest.commented]) resolvable.add(s);
    for (const s of [...ctx.mcpsManifest.active, ...ctx.mcpsManifest.commented]) resolvable.add(s);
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
                ctx.matchedNonSkill.add(token);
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
    for (const name of ctx.html.house)
    {
        if (!ctx.dirs.includes(name))
        {
            flag(`HTML house row '${name}' has no skills/${name}/ directory`);
        }
    }

    for (const dir of ctx.dirs)
    {
        if (!ctx.html.house.has(dir))
        {
            flag(`skills/${dir} is missing from the HTML house section`);
        }
    }

    const thirdPartyActive = new Set([...ctx.primary.active.keys()].filter(s => ctx.primary.active.get(s) !== ctx.HOUSE_REPO));
    const inventory = new Set([...thirdPartyActive, ...ctx.primary.commented.keys()]);
    for (const name of thirdPartyActive)
    {
        if (!ctx.html.repoSkills.has(name))
        {
            flag(`manifest skill '${name}' is missing from the HTML repository section`);
        }
    }

    for (const name of ctx.html.repoSkills)
    {
        if (!inventory.has(name))
        {
            flag(`HTML repository row '${name}' is not in the installer manifests (active or commented)`);
        }
    }

    // 9. Plugins: every active plugin appears in the HTML (and vice versa). Twin-vs-twin parity
    //    retired with the twins (Phase 7b, R33) - one manifest, nothing left to compare it against.
    for (const name of ctx.pluginsManifest.active)
    {
        if (!ctx.html.plugins.has(name))
        {
            flag(`active plugin '${name}' is missing from the HTML inventory`);
        }
    }

    for (const name of ctx.html.plugins)
    {
        if (!ctx.pluginsManifest.active.has(name) && !ctx.pluginsManifest.commented.has(name))
        {
            flag(`HTML references plugin '${name}' which is not in the installer PLUGINS block (active or commented)`);
        }
    }

    // 10. MCPs: the HTML MCP rows equal the manifest set exactly.
    for (const name of ctx.mcpsManifest.active)
    {
        if (!ctx.html.mcps.has(name))
        {
            flag(`active MCP '${name}' is missing from the HTML inventory`);
        }
    }

    for (const name of ctx.html.mcps)
    {
        if (!ctx.mcpsManifest.active.has(name) && !ctx.mcpsManifest.commented.has(name))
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
        if (!ctx.matchedNonSkill.has(token))
        {
            flag(`NON_SKILL_TOKENS lists '${token}' but no skill file / template / rule backticks it - dead allowlist entry, remove it`);
        }
    }
}

// Checks 12, 12b and 12d: the headline counts, the hook rows, and the agent and rule sets against the manifest.
export function countsAndManifests(ctx: LintContext): void
{
    // 12. The active manifest set sizes (and the installer's HOOKS/AGENTS/RULES
    //     arrays) are the single source of truth; the headline counts in the
    //     claude README must equal them so the prose cannot silently drift.
    //     The README spells the count two ways: a table cell ('| 67 |') and an
    //     inline '(67)'. Hook / agent / rule counts come from the installer
    //     array sizes; the Rules count is validated against CLAUDE_RULES.
    const skillCount = ctx.primary.active.size;
    const pluginCount = ctx.pluginsManifest.active.size;
    // Count unique hook FILES, not matcher entries - one hook wired on two tools
    // (guard-read-whole-file on Read + Bash) is still one hook.
    const claudeHookCount = new Set(manifestFileList(ctx.raw.hooks)).size;
    const claudeAgentCount = manifestFileList(ctx.raw.agents).length;
    const claudeRuleCount = manifestFileList(ctx.raw.rules).length;

    // 12b. Stack hooks in alfred-code.html: the 'Stack hooks' section rows and the
    //      c-hooks count must match the manifest's `hooks` list (names stripped of
    //      their .js, both directions; count tied to the array size - same rigor as
    //      the README hook count above).
    const installerHooks = new Set(manifestFileList(ctx.raw.hooks).map((f) => f.replace(/\.js$/, '')));
    for (const name of installerHooks)
    {
        if (!ctx.html.hooks.has(name))
        {
            flag(`active hook '${name}' is missing from the alfred-code.html Stack hooks section`);
        }
    }

    for (const name of ctx.html.hooks)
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
    const agentManifest = new Set(manifestFileList(ctx.raw.agents));
    const agentDiskSet = fs.existsSync(AGENTS_DIR)
        ? new Set(fs.readdirSync(AGENTS_DIR).filter(f => f.endsWith('.md')))
        : new Set<string>();
    assertSameSet('agent file', { 'agents/': agentDiskSet, 'stack-manifest.json agents': agentManifest });

    // 12d. Same parity for the CLAUDE rules: the on-disk rules/*.md set must equal the manifest's
    //      `rules` list. A drift means a committed rule never installs, or the seed fetches a rule
    //      that no longer exists.
    const ruleManifest = new Set(manifestFileList(ctx.raw.rules));
    assertSameSet('rule file', {
        'rules/': new Set(fs.existsSync(CLAUDE_RULES_DIR) ? fs.readdirSync(CLAUDE_RULES_DIR).filter(f => f.endsWith('.md')) : []),
        'stack-manifest.json rules': ruleManifest,
    });
}
