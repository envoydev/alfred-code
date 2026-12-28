// The stamp's text and the write of it.
import fs from 'node:fs';
import path from 'node:path';
import { stampFile } from './brand.mts';
import type { StampFields, WriteStampOptions } from './stamp-types.mts';
import { MEMORY_LIFT_FILES, SHA256_HEX } from './stamp-constants.mts';
import { linksValue } from './stamp-read.mts';
import { renderLedger } from './stamp-ledger.mts';
import { initialisedValue, isoSeconds } from './stamp-install.mts';
import { installedAlways, shippedHooks, validItemName } from './stamp-items.mts';

// Item 3's phased rename, `secrets: dual <by>`: the run that first wrote it, kept as recorded by every later run - `by`
// null is this run, named by its session id where the caller had one, else by its install time.
const secretsLine = (by: string | null, ms: number | undefined) => { const who = by === null ? `run-${ms}` : by; return who ? `secrets: dual ${who}` : 'secrets: dual'; };
// A record line that survives a run (`untrack-told:`, `answered-env:`, `told-tracked:`, `created-dirs:`): sorted, deduped, none when empty.
const recordLine = (key: string, values: unknown) =>
{
    const kept = Array.isArray(values) ? [...new Set(values)].filter((v) => v && !/[,\r\n]/.test(v)).sort() : [];
    return kept.length ? [`${key}: ${kept.join(',')}`] : [];
};
// `cursor-rules: <name>=<sha256 hex>,...` - the `.mdc` files the stack wrote, names sorted; none when empty. It writes only what readCursorRules reads. The key is a literal, as the
// other record keys are: the hook loads the stamp files standalone, so they import nothing from cursor-rules/ (RECORD_KEY there is the same text).
const cursorRulesLine = (rules: Record<string, string> | undefined) =>
{
    const kept = Object.entries(rules ?? {}).filter(([n, h]) => validItemName(n) && SHA256_HEX.test(h)).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return kept.length ? [`cursor-rules: ${kept.map(([n, h]) => `${n}=${h}`).join(',')}`] : [];
};
export function renderStamp(fields: StampFields)
{
    const { repoUrl, ref, sha, version, installed, installedMs, action, scope, initialised, hooks, hooksRoute, seatsRoute, alwaysRules, picked = {}, stoodDown = [], mcpDenied = [], toolIgnores = {}, library = {}, ledger = null, data = null, instructionsFile = '', ownPicks = null, ownEnv = null, instructionsBoth = '', memoryLift = '', untrackTold = [], answeredEnv = [], toldTracked = [], createdDirs = [], links = [], memberPicks = [], keptOnly = [], cursorRules = {} } = fields;
    const hashes = (map: Record<string, string | null> | null | undefined) => Object.entries(map || {}).map(([n, h]) => `${n}=${h}`).join(',');
    return [
        '# alfred-code install stamp - machine-local, written by the alfred-code installer.',
        '# The revision every artifact of this install was copied from. To see what changed since:',
        `#   open ${repoUrl}/compare/${sha}...main`,
        '# /alfred-code:configure reports exactly this diff. Then re-run the installer\'s',
        `# '${action}' action (or that skill) to take the changes.`,
        `source: ${repoUrl}`,
        `ref: ${ref}`,
        `sha: ${sha}`,
        `version: ${version}`,
        `installed: ${installed}`,
        ...(Number.isFinite(installedMs) ? [`installed-ms: ${installedMs}`] : []),
        `action: ${action}`,
        `scope: ${scope}`,
        ...(initialised ? [`initialised: ${initialised}`] : []),
        `shipped-hooks: ${hooks.join(',')}`,
        ...(hooksRoute ? [`hooks-route: ${hooksRoute}`] : []),
        ...(seatsRoute ? [`seats-route: ${seatsRoute}`] : []),
        `installed-always-rules: ${alwaysRules.join(',')}`,
        `picked-skills: ${(picked.skills || []).join(',')}`,
        `picked-agents: ${(picked.agents || []).join(',')}`,
        ...(stoodDown.length ? [`stood-down: ${stoodDown.map((e) => `${e.scope}:${e.spec}`).join(',')}`] : []),
        ...(Object.keys(toolIgnores || {}).length ? [`tool-ignores: ${Object.entries(toolIgnores).map(([f, how]) => `${f}=${how}`).join(',')}`] : []),
        ...(mcpDenied.length ? [`mcp-denied: ${mcpDenied.map((e) => `${e.scope}:${e.name}`).join(',')}`] : []),
        ...(data && data.secrets ? [secretsLine(data.secrets.by, installedMs)] : []),
        ...(MEMORY_LIFT_FILES.includes(memoryLift) ? [`memory-lift: pending ${memoryLift}`] : []),
        ...recordLine('untrack-told', untrackTold),
        ...recordLine('answered-env', answeredEnv),
        ...recordLine('told-tracked', toldTracked),
        ...recordLine('created-dirs', createdDirs),
        ...cursorRulesLine(cursorRules),
        ...(['agents', 'claude'].includes(instructionsFile) ? [`instructions-file: ${instructionsFile}`] : []),
        ...(Array.isArray(ownPicks) ? [`own-picks: ${[...new Set(ownPicks)].map((l) => l.replace(' ', '/')).sort().join(',')}`] : []),
        ...(Array.isArray(ownEnv) ? [`own-env: ${[...new Set(ownEnv)].sort().join(',')}`] : []),
        ...(instructionsBoth === 'declined' ? ['instructions-both: declined'] : []),
        ...(links.length ? [`links: ${linksValue(links)}`] : []),
        ...(memberPicks.length ? [`member-picks: ${[...new Set(memberPicks)].map((l) => l.replace(' ', '/')).sort().join(',')}`] : []),
        ...(keptOnly.length ? [`kept-only: ${[...new Set(keptOnly)].map((l) => l.replace(' ', '/')).sort().join(',')}`] : []),
        `library-skills: ${hashes(library.skills)}`,
        `library-agents: ${hashes(library.agents)}`,
        `library-rules: ${hashes(library.rules)}`,
        ...(ledger ? renderLedger(ledger) : []),
        '',
    ].join('\n');
}

// T16 (R29): every scope's stamp lives in the PROJECT.
const stampDir = ({ projectRoot }: { projectRoot: string, scope?: string | undefined, configDir?: string | undefined }) => path.join(projectRoot, '.claude');

export function stampPath(at: { projectRoot: string, scope?: string | undefined, configDir?: string | undefined }) { return stampFile(stampDir(at)).write; }

// What a run READS: the stamp, or null when there is none. Every reader of the last install goes
// through this; only writeStamp writes.
export function stampFiles(at: { projectRoot: string, scope?: string | undefined, configDir?: string | undefined })
{
    const { read, write } = stampFile(stampDir(at));
    return { read, write };
}

export function writeStamp(opts: WriteStampOptions)
{
    const {
        source, action, scope, configDir, projectRoot, hooksCatalog, hooksRoute, seatsRoute, picked, stoodDown, mcpDenied, toolIgnores, library, ledger, data,
        instructionsFile = '', ownPicks = null, ownEnv = null, instructionsBoth = '', memoryLift = '', untrackTold = [], answeredEnv = [], toldTracked = [], createdDirs = [], links = [], memberPicks = [], keptOnly = [], cursorRules = {}, version = '', now = new Date(), log = () => {}, note = () => {},
    } = opts;
    const initialised = opts.initialised || initialisedValue({ claudeDir: stampDir({ projectRoot }) });

    if (!source || !source.sha)
    {
        log('  stamp: skipped - no source revision resolved this run');
        return null;
    }

    const dest = stampPath({ scope, configDir, projectRoot });
    const dir = path.dirname(dest);

    const always = installedAlways({
        recommendations: path.join(source.dir, 'meta', 'recommendations.json'),
        rulesDir: [path.join(projectRoot, '.alfred', 'stack', 'rules'), path.join(projectRoot, '.claude', 'rules')],
    });

    try
    {
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(dest, renderStamp({
            repoUrl: source.repoUrl, ref: source.ref, sha: source.sha, version,
            installed: isoSeconds(now), installedMs: now.getTime(),
            action, scope, initialised,
            hooks: shippedHooks(hooksCatalog), hooksRoute, seatsRoute,
            alwaysRules: always.rules, picked, stoodDown, mcpDenied, toolIgnores, library, ledger, data,
            instructionsFile, ownPicks, ownEnv, instructionsBoth, memoryLift, untrackTold, answeredEnv, toldTracked, createdDirs, links, memberPicks, keptOnly, cursorRules,
        }));
    }
    catch (err) { note(`stamp could not be written to ${dest} (${(err as Error).message})`); return null; }

    log(`  stamp: ${dest} @ ${source.sha.slice(0, 12)}`);
    return dest;
}
