// lsp-coverage-report.mts - the language-server check worked out from what was read: the coverage, whether it changed and its line. Nothing here touches the file system.
import type { Coverage, CoverageServer, ScanResult } from './lsp-coverage-types.mts';
import { WALK_CAP } from './lsp-coverage-constants.mts';

// The declared servers against the file types the project holds.
export function coverageOf(servers: CoverageServer[], scan: ScanResult): Coverage
{
    const held = scan.exts;
    const covered = new Set<string>();
    for (const s of servers) if (s.onPath) s.exts.filter((e) => held.has(e)).forEach((e) => covered.add(e));
    // A server not on PATH is missing where it would serve a file type of the project's that nothing else covers.
    const missing = servers.filter((s) => !s.onPath && s.exts.some((e) => held.has(e) && !covered.has(e))).map((s) => ({ plugin: s.plugin, command: s.command }));
    // Final review I3: nothing covered in an empty project or a walk cut short is no finding - LSP stays until a check settles.
    const why = !scan.files ? 'empty' : scan.capped && !covered.size ? 'capped' : null;
    return { version: 1, servers, covered: [...covered].sort(), missing, settled: !why, ...(why ? { why } : {}) };
}

// What a kept result is compared by: everything but its date.
export const factsOf = (r: Coverage): string => JSON.stringify({ version: r.version, servers: r.servers, covered: r.covered, missing: r.missing || [], settled: r.settled !== false, why: r.why || null });

export function coverageLine(result: Coverage | null): string
{
    if (!result) return 'lsp: not checked yet - the next update or /alfred-code:init checks it';
    if (result.settled === false)
        return `lsp: not settled - ${result.why === 'capped' ? `the walk stopped at ${WALK_CAP} files before a covered one` : 'the project holds no files yet'}, so LSP stays in the order; /alfred-code:update checks again`;
    const missing = (result.missing || []).map((m) => `${m.plugin}'s ${m.command}`);
    const absent = missing.length ? `; ${missing.join(', ')} ${missing.length > 1 ? 'are' : 'is'} not on PATH` : '';
    if (!result.covered.length) return `lsp: none covers this project's files - navigation starts at the grep${absent}; /alfred-code:update checks again`;
    // Final review M7: a server missing beside one that covers is named too - a mixed repo's other language has no LSP.
    const plugins = [...new Set(result.servers.filter((s) => s.onPath && s.exts.some((e) => result.covered.includes(e))).map((s) => s.plugin))].sort();
    return `lsp: covers ${result.covered.join(', ')} (${plugins.join(', ')})${absent}`;
}
