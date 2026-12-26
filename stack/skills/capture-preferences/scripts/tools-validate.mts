// tools-validate.mts - the `!!` rows validate prints about the tools and the memory of a project: what this machine holds, read and compared.
import path from 'node:path';
import type { Adapters, Env, Inventory } from './tools-types.mts';
import { readAdapters } from './tools-base.mts';
import { registrationHash } from './tools-classify.mts';
import { docsValidateRows, leftDocsLeakRows, staleDocsRow } from './tools-docs-memory.mts';
import { memoryChoice, memoryMode, memorySetting, stackSwitchOff, teamSwitchOff } from './tools-memory.mts';
import { jobOrder, mainReach } from './tools-order.mts';
import { parseToolsDoc, readToolsDoc } from './tools-prefs-doc.mts';
import { accountFileOf, readInventory, registrations, usableInventory } from './tools-registrations.mts';
import { changedRow, customMemoryRows, nativeMemoryRow, rankRows, UNREACHED_MEMORY_ROW } from './tools-validate-rows.mts';

function docRows(projectRoot: string, env: Env, adapters: Adapters, inventory: Inventory | null): string[]
{
    const doc = readToolsDoc(projectRoot);
    return doc ? rankRows(parseToolsDoc(doc.text, adapters).entries, { adapters, inventory, main: mainReach({ projectRoot, env, adapters, inventory }) }) : [];
}

// A registration changed since the inventory recorded it. The account file is read here - validate is asked for, not run
// at every start.
function registrationRows(projectRoot: string, env: Env, inventory: Inventory): string[]
{
    const regs = registrations({ projectRoot, accountFile: accountFileOf(env) });
    return Object.values(inventory.servers || {}).flatMap((server) =>
    {
        const reg = server?.registration ? regs[server.scope] : undefined;
        if (!reg || reg.state === 'unreadable') return [];
        return registrationHash(reg.servers[server.name]) === server.registration ? [] : [changedRow(server.prefix)];
    });
}

function memoryRows(projectRoot: string, env: Env): string[]
{
    const setting = memorySetting({ projectRoot, env });
    const mode = memoryMode({ projectRoot, env });
    const rows = mode === 'docs' ? docsValidateRows(projectRoot, env) : [...staleDocsRow(projectRoot, mode), ...leftDocsLeakRows(projectRoot, env)];
    if (mode === 'custom')
    {
        const isReached = jobOrder({ projectRoot, env, job: 'memory' }).ranks.length > 0;
        const isOutranked = setting !== null && path.basename(setting.abs) === 'settings.json' && memoryChoice(projectRoot, env)?.name === 'settings.local.json';
        return [...rows, ...(isReached ? [] : [UNREACHED_MEMORY_ROW]), ...customMemoryRows(setting, isOutranked)];
    }
    if (setting?.value !== false) return rows;
    return [...rows, nativeMemoryRow(setting.file, { whose: stackSwitchOff(projectRoot, setting), isTeams: Boolean(teamSwitchOff(projectRoot, setting, env)) })];
}

export function validateRows(projectRoot: string, env: Env = process.env): string[]
{
    const raw = readInventory(projectRoot);
    const inventory = usableInventory(raw);
    return [
        ...(raw === 'garbage' ? ['!! tools: tools-inventory.json is not valid JSON - re-run /capture-preferences tools'] : []),
        ...docRows(projectRoot, env, readAdapters(), inventory),
        ...(inventory ? registrationRows(projectRoot, env, inventory) : []),
        ...memoryRows(projectRoot, env),
    ];
}
