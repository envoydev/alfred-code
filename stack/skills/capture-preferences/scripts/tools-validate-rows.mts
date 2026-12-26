// tools-validate-rows.mts - the texts of the `!! tools:` and `!! memory:` rows, from what validate read.
import type { MemorySetting, Rank, RankReads, ToolsEntry } from './tools-types.mts';
import { isOwn, ownServer } from './tools-doc-rules.mts';

function rankRow(id: string, rank: Rank, { adapters, inventory, main }: RankReads): string | null
{
    if (rank.kind === 'builtin')
    {
        if (rank.name !== 'LSP' || !main.lspNone) return null;
        return `!! tools: ${id} ranks LSP, but no language server covers this project's files - install the language's *-lsp plugin and its server, then /alfred-code:update checks again, or change the rank through /capture-preferences tools`;
    }
    const own = isOwn(rank.type);
    if (own && !ownServer(inventory, rank.type)) return `!! tools: ${id} ranks ${rank.type}, which has no inventory entry on this machine - run /capture-preferences tools`;
    if ((!adapters.types[rank.type] && !own) || main.servers.has(rank.type)) return null;
    return `!! tools: ${id} ranks ${rank.type}, which this machine does not reach - add the server or change the rank through /capture-preferences tools`;
}

// A ranked tool this machine cannot serve, one row per entry id and tool type.
export function rankRows(entries: ToolsEntry[], reads: RankReads): string[]
{
    const rows = entries.flatMap(({ id, job, ranks }) => (!id || job === 'deny' ? [] : ranks.map((rank) => rankRow(id, rank, reads)).filter((row) => row !== null)));
    return [...new Set(rows)];
}

export const changedRow = (prefix: string): string => `!! tools: ${prefix} changed since the inventory was taken - run /alfred-code:update or /capture-preferences tools`;
export const UNREACHED_MEMORY_ROW = '!! memory: ALFRED_CODE_MEMORY is custom, but the tool order ranks no memory tool this machine reaches - rank one with /capture-preferences tools, or switch to native in /alfred-code:configure';

// Final review M5: the user's own true in one of the project's files is kept by every update, so it stands until they take
// it out (one in the account file is outranked by the switch-off the next update writes here). One in settings.json under a
// choice in settings.local.json is outranked the same way (fix-pass review m3), which `isOutranked` says.
export function customMemoryRows(setting: MemorySetting | null, isOutranked: boolean): string[]
{
    if (!setting || !setting.project || setting.value !== true) return [];
    const lead = `!! memory: ALFRED_CODE_MEMORY is custom, but autoMemoryEnabled is true in ${setting.file} - Claude's own memory stays on beside your memory tool`;
    return [isOutranked ? `${lead} until /alfred-code:update writes the switch-off into .claude/settings.local.json` : `${lead}; remove the key from ${setting.file} and /alfred-code:update switches it off`];
}

// `whose` names the stack's own switch-off, null where the user's stands; `isTeams` where the team's file holds it.
export function nativeMemoryRow(file: string, { whose, isTeams }: { whose: string | null; isTeams: boolean }): string
{
    if (isTeams) return `!! memory: native memory is chosen in .claude/settings.local.json, but the team's ${file} is on custom memory and its switch-off keeps Claude's own memory off for you - set autoMemoryEnabled: true in .claude/settings.local.json, or remove ALFRED_CODE_MEMORY there to follow the team`;
    return whose ? `!! memory: native memory is chosen, but ${whose} is still in ${file} - run /alfred-code:update to remove it`
        : `!! memory: native memory is chosen, but autoMemoryEnabled is false in ${file} - Claude's own memory stays off until you remove it`;
}
