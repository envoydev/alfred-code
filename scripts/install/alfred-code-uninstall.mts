// The uninstall action: it takes out what the stamp's ledger says the stack manages here, and nothing else. The order is the
// plugin rows, the .mcp.json and local- and user-scope registrations, the settings entries, the copies, then the stamp - last,
// and only when nothing failed. What each removal may take is decided in uninstall-command.mts.
import fs from 'node:fs';
import path from 'node:path';
import { ENUMS } from './args-constants.mts';
import { compareVersions } from './source.mts';
import { loadManifest } from './manifest.mts';
import * as plugins from './plugins-command.mts';
import * as mcp from './mcp.mts';
import * as copy from './copy.mts';
import * as settings from './settings.mts';
import type { LedgerRows } from './settings-types.mts';
import * as stampLayer from './stamp-command.mts';
import * as nativeRules from './native-rules.mts';
import * as runtime from './runtime.mts';
import { removeCursorRules } from './cursor-rules/remove.mts';
import * as uninstallLayer from './uninstall-command.mts';
import * as toolIgnoresLayer from './tool-ignores.mts';
import * as workspace from './workspace.mts';
import * as links from './links.mts';
import * as variables from './variables.mts';
import * as modes from './modes.mts';
import { readJson } from './json-file.mts';
import { marketOf } from './brand.mts';
import { releaseVersion } from './release-version.mts';
import * as layout from '../../stack/hooks/layout.mts';
import type { Kind, Log, UninstallOptions } from './alfred-code-types.mts';
import { CORE_DEP_PLUGINS, SHIPPED_DENY } from './alfred-code-lists.mts';
import { listingRead, liftMemorySwitchOff } from './alfred-code-mcps.mts';
import { relPosix } from '../core/paths.mts';

const SOURCE_DIR = path.join(import.meta.dirname, '..', '..');

/** Runs the uninstall of one stamped project and answers its exit code: 1 where it refused before any change. */
export function runUninstall(o: UninstallOptions): number
{
    const { stamp: { file, ledger }, dataInfo, projectRoot, claudeDir, configDir, accountFile, env, log, note, failures } = o;
    const raw = stampLayer.readStampScope(file).toLowerCase();
    const scope = raw === 'global' ? 'user' : ENUMS.scope.values.includes(raw) ? raw : 'project';
    log(`action: uninstall [scope=${scope}, account=${configDir}]`);
    const before = new Set(mcp.accountBackups(o.backupDirs).map((b) => b.file));
    const rawList = o.hasClaude ? o.readRaw() : '';
    if (accountRefusal(o, rawList, before) || filesRefusal(o)) return 1;

    removePluginRows(o, rawList, scope);
    const mcpRemoved = removeRegistrations(o);
    // The folder the data is in, read before the settings pass removes the key that named it. Uninstall never moves the
    // user's data, and with the key and the stamp gone no later run would know a folder outside `.alfred`.
    const keptRoot = dataInfo.root;
    for (const r of dataInfo.sources) log(`data root: ${r} is left where it is - a later install uses .alfred`);
    // The docs root the generated rules name, read before removeManagedFiles takes the docs-root rule that holds it.
    const docsPath = copy.stampedDocsRoot(projectRoot) || `${keptRoot}/docs`;
    // Server copies an earlier release made stay as the user's registrations: only their record goes.
    const copied = Object.keys((ledger.workspaceMcp || {}).local || {}).sort();
    if (copied.length) log(`  ${workspace.keptCopiesLine(copied)}`);
    fs.rmSync(path.join(projectRoot, ...keptRoot.split('/'), 'state', 'workspace-mcp.json'), { force: true });
    liftMemorySwitchOff({ sourceDir: SOURCE_DIR, stampFile: file, claudeDir, scope, ledger, log, note });
    // A parent's children read as standalone, each keeping the values it read from here - so before the settings pass below
    // takes this project's seeds out of its `variables.json`.
    workspace.releaseChildren({ projectRoot, env, dataRoot: keptRoot, log: (m) => log(`  ${m}`), note });
    settings.removeManagedSettings({ claudeDir, ledger, shippedDeny: SHIPPED_DENY, mcpRemoved, scope, log, note,
        variablesFile: variables.fileOf(projectRoot, { env: {}, dataRoot: keptRoot }) });
    modes.remove({ projectRoot, log });
    removeCopies(o, scope, docsPath);
    // A child leaves its parent, and the account key goes with the last project on the account that records it. This
    // project's own file sits under the root the reader found (`keptRoot`).
    workspace.leaveParent({ projectRoot, env, dataRoot: keptRoot, log: (m) => log(`  ${m}`), note });
    for (const line of workspace.olderProjectLines({ conversions: workspace.takeConversions(), release: releaseVersion(SOURCE_DIR), compare: compareVersions, env })) log(`  ${line}`);
    const accountHash = ((ledger.account || {})['settings.json'] || {})[workspace.INSTRUCTION_KEY];
    if (accountHash) dropAccountKey({ projectRoot, configDir, accountFile, hash: accountHash, log, note });
    sayKept(o, docsPath);
    if (failures()) { log(`  stamp kept - ${path.basename(file)} still lists what is left; run uninstall again to finish`); return 0; }
    fs.rmSync(file, { force: true });
    log(`  stamp removed: ${path.basename(file)} - every item the ledger listed is gone, or named above as kept`);
    try { if (!fs.readdirSync(claudeDir).length) fs.rmdirSync(claudeDir); } catch { /* the project's own .claude stays */ }
    return 0;
}

// Whether the account side holds the run back before any change. A listing that did not answer is no empty list: acted on, it
// removes no plugin row and then deletes the stamp that lists them. `before`: the CLI's backups before that listing was read.
function accountRefusal(o: UninstallOptions, rawList: string, before: Set<string>): boolean
{
    const lost = lostRegistrations(o, before);
    if (o.hasClaude && !listingRead(rawList))
    {
        o.err('error: `claude plugin list --json` did not answer with a plugin listing, so the stack\'s plugin rows cannot be told apart - nothing was removed; fix what that command prints, then run uninstall again\n');
        if (lost) o.err(lost);
        return true;
    }
    if (lost) o.err(lost);
    return lost !== '';
}

// The refusal over an account file the claude CLI moved into its backup, or ''. The stack's local- and user-scope registrations
// live in that file: with the stamp deleted, a copy put back later would hold them with no record. It is due only while the
// account file holds none of the registrations the ledger records, so a copy put back ends it.
function lostRegistrations({ stamp: { file, ledger }, projectRoot, accountFile, accountUnread, backupDirs }: UninstallOptions, before: Set<string>): string
{
    const made = accountUnread ? mcp.accountBackups(backupDirs).filter((b) => !before.has(b.file)).pop() : null;
    const noneHeld = (at: string, rows: Record<string, unknown>) => { const held = mcp.registrationsAt({ scope: at, mcpFile: path.join(projectRoot, '.mcp.json'), accountFile, projectRoot }).servers; return !Object.keys(rows).some((n) => Object.hasOwn(held, n)); };
    const stamped = stampLayer.readInstalledAt(file);
    const lostAt = Object.entries(ledger.mcpAt || {}).filter(([at, rows]) => Object.keys(rows).length && noneHeld(at, rows))
        .map(([at, rows]) => [at, mcp.accountLoss({ backups: mcp.accountBackups(backupDirs), stamped, recorded: rows, held: {}, entry: false })] as const)
        .filter(([, loss]) => loss.backup);
    const backup = made ? made.file : lostAt[0]?.[1].backup ?? '';
    if (!backup) return '';
    const at = Number((/\.(\d+)$/.exec(backup) || [])[1]);
    const good = mcp.accountBackups(backupDirs, 'good').filter((b) => b.ms < at).pop();
    return `error: ${accountFile} ${made ? 'could not be read' : 'was replaced since the last run'} - the claude CLI kept the old one as ${backup}, and the stack's local- and user-scope registrations are in it; nothing was removed - put a whole copy back over ${accountFile} (that one fixed${good ? `, or the CLI's last good copy ${good.file}` : ''}), or run /alfred-code:update, which drops the record of the registrations it no longer holds, then run uninstall again\n`;
}

// Whether a file of the project holds the run back before any change, said on stderr.
function filesRefusal({ stamp: { ledger }, dataInfo, projectRoot, claudeDir, env, err }: UninstallOptions): boolean
{
    // workspace.json: a record the release of the children would write that reads garbage holds uninstall back before any change -
    // run past it, a garbage child would be filed as stale and a garbage parent fail after the files were removed.
    const garbled = workspace.garbageOnLeave({ projectRoot, env, dataRoot: dataInfo.root });
    if (garbled.length)
    {
        for (const rel of garbled) err(`error: ${rel} is not valid JSON - the workspace links it records cannot be released; nothing was removed - fix it by hand, then run uninstall again\n`);
        return true;
    }
    // A settings file that cannot be read may hold anything of the stack's, so it holds uninstall back before any change.
    const closed = ['settings.json', 'settings.local.json'].filter((name) => unreadableFile(path.join(claudeDir, name)));
    if (closed.length)
    {
        for (const name of closed) err(`error: .claude/${name} cannot be read - nothing was removed and the stamp stays; make it readable and writable, then run uninstall again\n`);
        return true;
    }
    // A settings file the ledger has rows in and no write can reach holds uninstall back before any change too.
    const locked = ['settings.json', 'settings.local.json'].filter((name) => lockedRows(path.join(claudeDir, name), ledger, name));
    if (locked.length)
    {
        for (const name of locked) err(`error: .claude/${name} cannot be written and holds entries the stack wrote - nothing was removed and the stamp stays; make it writable, then run uninstall again\n`);
        return true;
    }
    return false;
}

function removePluginRows({ projectRoot, env, hasClaude, claudeBroken, cli, readMarkets, log, note }: UninstallOptions, rawList: string, scope: string): void
{
    if (!hasClaude)
    {
        if (!claudeBroken) note('the claude CLI is not on PATH - no plugin row was removed; run uninstall again where it is');
        return;
    }
    const market = marketOf({ listing: plugins.parsePluginList(rawList, projectRoot, { byMarketplace: true }), marketplaces: readMarkets(), env }).key;
    const manifest = loadManifest(SOURCE_DIR);
    uninstallLayer.removePlugins({
        rows: plugins.parsePluginList(rawList, projectRoot, { everyScope: true }), market, scope,
        thirdParty: [...manifest.catalogs.plugins, ...CORE_DEP_PLUGINS], foreign: plugins.foreignEntries(SOURCE_DIR), cli, log, note,
    });
    // Never the bare form: with no --scope the CLI removes the declaration from EVERY scope and uninstalls every
    // plugin installed from it.
    log(`  the marketplace registration is the account's, kept for other projects: claude plugin marketplace remove ${market} --scope user (once no project uses it - without --scope it is removed at every scope and every plugin installed from it goes too)`);
}

// The stack's MCP registrations and the entries that switched a broader-scope one off here. Answers the .mcp.json names it removed.
function removeRegistrations({ stamp: { file, ledger }, projectRoot, claudeDir, accountFile, cli, log, note }: UninstallOptions): ReturnType<typeof mcp.removeManagedMcp>['removed']
{
    const { removed } = mcp.removeManagedMcp({ mcpFile: path.join(projectRoot, '.mcp.json'), managed: ledger.mcp || {}, log, note });
    uninstallLayer.removeScopedMcp({
        mcpAt: ledger.mcpAt || {}, cli, log, note,
        readAt: (scope) => mcp.registrationsAt({ scope, mcpFile: path.join(projectRoot, '.mcp.json'), accountFile, projectRoot }),
    });
    // The deniedMcpServers entries the stack wrote to switch a broader-scope server off here (the stamp's mcp-denied:
    // line) go with it - a row of the user's own shape stays.
    for (const at of ['local', 'project'])
    {
        const names = stampLayer.readMcpDenied(file).filter((e) => e.scope === at).map((e) => e.name);
        if (names.length) settings.applyMcpDeny({ file: path.join(claudeDir, at === 'local' ? 'settings.local.json' : 'settings.json'), lift: names, log, note });
    }
    return removed;
}

// The links, the copies, the generated rules and the blocks in the tools' ignore files.
function removeCopies({ stamp: { file, ledger }, dataInfo, projectRoot, claudeDir, instructionsSeed = '', log, note }: UninstallOptions, scope: string, docsPath: string): void
{
    const homeDir = (k: Kind) => links.homeOf(projectRoot, k, { write: false }).dir;
    links.removeLinks({ projectRoot, record: stampLayer.readLinks(file), log });
    uninstallLayer.removeManagedFiles({ claudeDir, skillsDir: homeDir('skills'), agentsDir: homeDir('agents'), library: stampLayer.readLibrary(file) || {}, files: ledger.files || {}, instructionsKind: stampLayer.readInstructionsFile(file), seed: instructionsSeed, log });
    // The stack's `.mdc` copies go before `.cursor`, which the agent-folder removal takes once it is empty.
    const left = removeCursorRules({ projectRoot, record: stampLayer.readCursorRules(file), created: stampLayer.readCreatedDirs(file), scope, rt: runtime, excludes: true, log });
    if (left.failed) note('a Cursor rule file or its folder could not be removed - the stamp stays; run uninstall again to finish');
    uninstallLayer.removeAgentFolders({ projectRoot, claudeDir, created: left.created, log, note });
    nativeRules.removeNative({ projectRoot, log });
    uninstallLayer.removeGeneratedRules({ claudeDir, projectRoot, sourceDir: SOURCE_DIR, docsPath, log });
    toolIgnoresLayer.removeToolIgnores({ projectRoot, record: stampLayer.readToolIgnores(file), log, note });
    uninstallLayer.removeSessionStatus({ projectRoot, dataRoot: dataInfo.root, log, note });
}

// Names what stays: the user's own files and the data.
function sayKept({ dataInfo, projectRoot, claudeDir, log }: UninstallOptions, docsPath: string): void
{
    const keptRoot = dataInfo.root;
    const stillOff = ['settings.json', 'settings.local.json'].filter((n) => (readJson(path.join(claudeDir, n)) || {}).autoMemoryEnabled === false);
    // Docs memory: the folder is the user's lessons, kept whole; with the row gone Claude Code reads its default place.
    const memoryAt = path.resolve(projectRoot, docsPath, 'memory');
    const memoryKept = layout.memoryFiles(memoryAt).length ? `, the docs memory ${relPosix(projectRoot, memoryAt)}/ (Claude Code reads its default place again)` : '';
    // A variables.json still holding the user's own values after the stack's rows went is named.
    const heldVars = variables.fileOf(projectRoot, { env: {}, dataRoot: keptRoot });
    const varsLeft = Object.keys((layout.readVariables(heldVars) || {}).values || {}).length;
    const varsKept = varsLeft ? `, ${keptRoot}/${path.basename(heldVars)} (${varsLeft} of your keys - nothing reads them once the stack is gone)` : '';
    log(`  kept, yours or your data: the instruction file (AGENTS.md or CLAUDE.md) if you filled it in or kept it, and the data root ${keptRoot}/ - the docs${memoryKept}${varsKept}, and whatever an earlier release's servers left there${stillOff.length ? `; autoMemoryEnabled: false stays in ${stillOff.join(' and ')} - yours, so Claude's own memory stays off until you remove it` : ''}`);
}

// There, and closed to a read. An absent file is not closed, and one that does not parse reads.
function unreadableFile(file: string): boolean
{
    try { fs.readFileSync(file); return false; }
    catch (err) { return (err as NodeJS.ErrnoException).code !== 'ENOENT'; }
}

// A settings file closed to a write that still holds something a ledger row names: an env key, a deny entry, a hook wiring or
// another setting.
function lockedRows(file: string, ledger: LedgerRows, name: string): boolean
{
    if (!fs.existsSync(file)) return false;
    try { fs.accessSync(file, fs.constants.W_OK); return false; }
    catch { /* closed to a write: what it holds decides */ }
    const data = (readJson(file) || {}) as { env?: Record<string, unknown>; permissions?: { deny?: unknown[] } };
    if (Object.keys(ledger.env?.[name] || {}).some((key) => Object.hasOwn(data.env || {}, key))) return true;
    if ((ledger.deny || []).some((row) => row.file === name && data.permissions?.deny?.includes(row.entry))) return true;
    const elsewhere = Object.keys(data).some((key) => key !== 'env' && key !== 'permissions');
    return elsewhere && (Object.keys(ledger.settings?.[name] || {}).length > 0 || (ledger.hooks || []).some((row) => row.file === name));
}

// The account's `instructionFiles` key: removed at its hash only while no other project the account file lists records it. An account
// file that cannot be read tells no other holder apart, so the key stays and the line names the way to take it later.
function dropAccountKey({ projectRoot, configDir, accountFile, hash, log, note }: { projectRoot: string, configDir: string, accountFile: string, hash: string, log: Log, note: Log }): void
{
    const held = workspace.lastHolder({ accountFile, projectRoot });
    if (held.state === 'unreadable')
    {
        log(`  !! workspace: the account's instructionFiles key kept - ${accountFile} could not be read, so the other projects that record it cannot be told; once none does, remove ${workspace.INSTRUCTION_KEY} from ${path.join(configDir, 'settings.json')}, or run workspace.js account-instructions --root ${projectRoot} --remove --hash ${hash} from the Alfred Code snapshot`);
        return;
    }
    if (!held.last)
    {
        const roots = held.others.map((f) => path.dirname(path.dirname(f)));
        log(`  workspace: the account's instructionFiles key kept - ${roots.length} other project${roots.length === 1 ? ' still records' : 's still record'} it: ${roots.join(', ')}`);
        return;
    }
    const r = workspace.removeAccountInstructions({ configDir, hash });
    if (r.removed) log("  workspace: the account's instructionFiles key removed - no other project records it");
    else if (r.why !== undefined && /not valid JSON|could not be written/.test(r.why)) note(`workspace: the account's instructionFiles key was not removed - ${r.why}`);
    else if (r.why !== 'absent') log(`  workspace: the account's instructionFiles key kept - ${r.why}`);
}
