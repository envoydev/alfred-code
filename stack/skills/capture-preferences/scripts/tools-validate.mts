// tools-validate.mts - the mode lines, the validate rows, another plugin's seat file and the language-server check.
import fs from 'node:fs';
import path from 'node:path';
import * as lsp from './lsp-coverage.mts';
import { pluginsRoot } from './plugins-root.mts';
import type { Env } from './tools-types.mts';
import { isOwn, readAdapters } from './tools-base.mts';
import { ownServer, parseToolsDoc, readToolsDoc } from './tools-prefs-doc.mts';
import { accountFileOf, enabledPlugins, readInventory, readJsonFile, realOf, registrations, scopeRank, usableInventory } from './tools-registrations.mts';
import { registrationHash, secretsLines } from './tools-inventory.mts';
import { jobOrder, mainReach, orderFor } from './tools-order.mts';
import { memoryChoice, memoryMode, memorySetting, stackSwitchOff, teamSwitchOff } from './tools-memory.mts';
import { docsValidateRows, leftDocsLeakRows, memoryLines, memoryPlanLines, staleDocsRow } from './tools-docs-memory.mts';

// The seat 'agents' stands for in the mode lines: a stack seat holds built-ins only since 2.10.1 (seatReach).
const AGENT_PROBE = '---\ntools: LSP, Read, Grep, Glob, Bash\n---\n';
// The memory mode, what navigation each actor gets and whether a language server answers here, one line each - the lines
// init, configure and status paste verbatim. `memory` previews that mode and names its copy offer (the plan lines).
export function modeLines({ projectRoot, env = process.env, memory = null }: { projectRoot: string; env?: Env; memory?: string | null }): string[]
{
    const ranks = (o: { ranks: string[] }): string => o.ranks.join(' > ') || 'none';
    const main = jobOrder({ projectRoot, env, job: 'navigation' });
    const agents = jobOrder({ projectRoot, env, job: 'navigation', seat: { frontmatter: AGENT_PROBE } });
    let nav: string;
    // A doc with problems states only its own entries, so a job it does not rank gets no order at all.
    if (!main.own && main.docRel && orderFor({ projectRoot, env }).problems.length) nav = `navigation: none stated - ${main.docRel} has problems the start line names; fix them with /capture-preferences tools`;
    else if (!main.own) nav = `navigation: the stack's order - ${ranks(main)}`;
    else if (main.fellBack) nav = `navigation: yours, from ${main.docRel}, reaches nothing here - the stack's order stands in: ${ranks(main)}`;
    else nav = `navigation: yours, from ${main.docRel} - main session: ${ranks(main)}; agents: ${ranks(agents)}${agents.fellBack ? " (the stack's order)" : ''}`;
    return [...memoryLines({ projectRoot, env, preview: memory }), ...memoryPlanLines({ projectRoot, env, target: memory }), nav, lsp.coverageLine(lsp.readCoverage(projectRoot)), ...secretsLines({ projectRoot, env })];
}
// Another plugin's seat `<plugin>:<seat>`: its definition under the plugin's install folder, from the install record that
// reaches this project (the narrowest scope first), or null - the hook then gives it the main session's reach (R040).
export function pluginAgentFile(projectRoot: string, plugin: string, seat: string, env: Env = process.env): string | null
{
    if (!/^[\w.-]+$/.test(String(plugin)) || !/^[\w.-]+$/.test(String(seat)) || seat === '.' || seat === '..') return null;
    const registry = readJsonFile<{ plugins?: Record<string, unknown> | null }>(path.join(pluginsRoot(env), 'installed_plugins.json'));
    const here = realOf(projectRoot);
    const records: { installPath: string; projectPath?: unknown; scope?: unknown }[] = [];
    for (const [key, list] of Object.entries((registry && typeof registry.plugins === 'object' && registry.plugins) || {}))
    {
        if (key.split('@')[0] !== plugin || !Array.isArray(list)) continue;
        for (const r of list as { installPath?: unknown; projectPath?: unknown; scope?: unknown }[])
            if (r && typeof r.installPath === 'string' && r.installPath && (!r.projectPath || realOf(String(r.projectPath)) === here)) records.push(r as { installPath: string; projectPath?: unknown; scope?: unknown });
    }
    records.sort((a, b) => scopeRank(a) - scopeRank(b));
    for (const r of records)
    {
        const file = path.join(r.installPath, 'agents', `${seat}.md`);
        try { if (fs.statSync(file).isFile()) return file; } catch { /* the next record */ }
    }
    return null;
}

// The `!! tools:` rows validate prints: a ranked type this machine cannot serve, and a registration changed since the
// inventory recorded it. The account file is read here - validate is asked for, not run at every start.
export function validateRows(projectRoot: string, env: Env = process.env): string[]
{
    const rows: string[] = [];
    const raw = readInventory(projectRoot);
    if (raw === 'garbage') rows.push('!! tools: tools-inventory.json is not valid JSON - re-run /capture-preferences tools');
    const inventory = usableInventory(raw);
    const adapters = readAdapters();
    const doc = readToolsDoc(projectRoot);
    if (doc)
    {
        const main = mainReach({ projectRoot, env, adapters, inventory });
        const named = new Set();
        for (const e of parseToolsDoc(doc.text, adapters).entries)
        {
            if (!e.id || e.job === 'deny') continue;
            for (const r of e.ranks)
            {
                if (r.kind === 'builtin' && r.name === 'LSP' && main.lspNone && !named.has(`${e.id} LSP`))
                {
                    named.add(`${e.id} LSP`);
                    rows.push(`!! tools: ${e.id} ranks LSP, but no language server covers this project's files - install the language's *-lsp plugin and its server, then /alfred-code:update checks again, or change the rank through /capture-preferences tools`);
                }
                if (r.kind !== 'server' || named.has(`${e.id} ${r.type}`)) continue;
                named.add(`${e.id} ${r.type}`);
                if (isOwn(r.type) && !ownServer(inventory, r.type)) rows.push(`!! tools: ${e.id} ranks ${r.type}, which has no inventory entry on this machine - run /capture-preferences tools`);
                else if ((adapters.types[r.type] || isOwn(r.type)) && !main.servers.has(r.type)) rows.push(`!! tools: ${e.id} ranks ${r.type}, which this machine does not reach - add the server or change the rank through /capture-preferences tools`);
            }
        }
    }
    if (inventory)
    {
        const regs = registrations({ projectRoot, accountFile: accountFileOf(env) });
        for (const sv of Object.values(inventory.servers || {}))
        {
            if (!sv || !sv.registration) continue;
            const reg = regs[sv.scope];
            if (!reg || reg.state === 'unreadable') continue;
            if (registrationHash(reg.servers[sv.name]) !== sv.registration) rows.push(`!! tools: ${sv.prefix} changed since the inventory was taken - run /alfred-code:update or /capture-preferences tools`);
        }
    }
    const setting = memorySetting({ projectRoot, env });
    const mode = memoryMode({ projectRoot, env });
    rows.push(...(mode === 'docs' ? docsValidateRows(projectRoot, env) : [...staleDocsRow(projectRoot, mode), ...leftDocsLeakRows(projectRoot, env)]));
    if (mode === 'custom')
    {
        if (!jobOrder({ projectRoot, env, job: 'memory' }).ranks.length) rows.push('!! memory: ALFRED_CODE_MEMORY is custom, but the tool order ranks no memory tool this machine reaches - rank one with /capture-preferences tools, or switch to native in /alfred-code:configure');
        // Final review M5: the user's own true in one of the project's files is kept by every update, so it stands until
        // they take it out (one in the account file is outranked by the switch-off the next update writes here). One in
        // settings.json under a choice in settings.local.json is outranked the same way (fix-pass review m3).
        const below = setting !== null && path.basename(setting.abs) === 'settings.json' && (memoryChoice(projectRoot, env) || {}).name === 'settings.local.json';
        if (setting && setting.project && setting.value === true) rows.push(below
            ? `!! memory: ALFRED_CODE_MEMORY is custom, but autoMemoryEnabled is true in ${setting.file} - Claude's own memory stays on beside your memory tool until /alfred-code:update writes the switch-off into .claude/settings.local.json`
            : `!! memory: ALFRED_CODE_MEMORY is custom, but autoMemoryEnabled is true in ${setting.file} - Claude's own memory stays on beside your memory tool; remove the key from ${setting.file} and /alfred-code:update switches it off`);
    }
    else if (setting && setting.value === false)
    {
        const whose = stackSwitchOff(projectRoot, setting);
        if (teamSwitchOff(projectRoot, setting, env)) rows.push(`!! memory: native memory is chosen in .claude/settings.local.json, but the team's ${setting.file} is on custom memory and its switch-off keeps Claude's own memory off for you - set autoMemoryEnabled: true in .claude/settings.local.json, or remove ALFRED_CODE_MEMORY there to follow the team`);
        else rows.push(whose ? `!! memory: native memory is chosen, but ${whose} is still in ${setting.file} - run /alfred-code:update to remove it`
            : `!! memory: native memory is chosen, but autoMemoryEnabled is false in ${setting.file} - Claude's own memory stays off until you remove it`);
    }
    return rows;
}

// The language-server check run and written. A data root the file cannot be written to is one line, never a stack trace in
// init's step 4 (final review M4): the last result stands.
export function checkLsp(projectRoot: string): { result: lsp.Coverage | null; changed: boolean }
{
    let result: lsp.Coverage | null = null;
    try
    {
        result = lsp.computeCoverage({ projectRoot, enabled: enabledPlugins(projectRoot) });
        return { result, changed: lsp.writeCoverage(projectRoot, result) };
    }
    catch (err)
    {
        console.log(`!! lsp: the language-server check ${result ? `could not write ${lsp.FILE}` : 'stopped'} (${(err as NodeJS.ErrnoException).code || (err as Error).message}) - the last result stands; the next run checks again`);
        return { result: null, changed: false };
    }
}
