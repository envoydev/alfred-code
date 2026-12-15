// The installer command's data-root and credential steps.
import fs from 'node:fs';
import path from 'node:path';
import { compareVersions } from './source.mts';
import * as plugins from './plugins-command.mts';
import * as dataRoot from '../../stack/mcp/data-root.mts';
import { CORE } from '../plugin-placement.mts';
import * as stampLayer from './stamp-command.mts';
import * as toolIgnoresLayer from './tool-ignores.mts';
import { scanOldNameReferences } from './old-name-hold/effects.mts';
import { holdLines, holdsRename } from './old-name-hold/references.mts';
import type { installedPaths } from './old-name-hold/installed.mts';
import { MAX_SCAN_FILES } from './old-name-hold/constants.mts';
import type { Ctx, DataInfo, Log, SecretsRecord } from './alfred-code-types.mts';
import { releaseVersion } from './alfred-code-ledger.mts';

// The run book's old credentials file goes into the project's sensitive data (data-root.mts adoptCredentials): one line,
// keys by name and never a value; a clash or a store git would commit moves nothing and is said every run until fixed.
// Two docs roots are looked in: this run's (settings.json's at project scope, R98) and the one a session reads, where
// settings.local.json wins - a capture writes the run book under the latter.
function adoptCredentials(ctx: Ctx, root: string, docsPath: string): void
{
    const norm = (p: unknown) => String(p || '').trim().replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '');
    const session = dataRoot.settingFrom({ env: process.env, projectDir: ctx.projectRoot, suffix: 'DOCS_PATH' });
    for (const at of [...new Set([docsPath, session].map(norm).filter(Boolean))]) adoptCredentialsAt(ctx, root, at);
}
function adoptCredentialsAt(ctx: Ctx, root: string, docsPath: string): void
{
    const { projectRoot, log } = ctx;
    const r = dataRoot.adoptCredentials({ projectDir: projectRoot, root, docsPath });
    const { added = [], keys = [] } = r;
    if (r.state === 'moved')
        log(`  sensitive data: ${r.from} -> ${r.to} (${added.length ? `${added.join(', ')} added` : 'every key already there'}${added.length < keys.length ? `, ${keys.filter((k) => !added.includes(k)).join(', ')} already there` : ''})${r.repointed ? '; the run book names it now' : ''}`);
    else if (r.state === 'clash')
        log(`  !! sensitive data: ${r.from} not moved - ${r.to} holds ${keys.join(', ')} with another value; keep one value per key (drop it from one file), then run /alfred-code:update`);
    else if (r.state === 'exposed')
        log(`  !! sensitive data: ${r.from} not moved - git would commit ${r.to}; ignore it (the data root's .gitignore is the project's own), then run /alfred-code:update`);
    else if (r.state === 'empty') log(`  sensitive data: ${r.from} holds no KEY=value line - left as it is`);
    else if (r.state === 'blocked' || r.state === 'failed') log(`  !! sensitive data: ${r.from} not moved (${r.why}) - the next run tries again`);
}

// The project's sensitive data exists from the first install on (data-root.mts ensureSensitiveFile): one comment line,
// written only where git keeps it out; a store git would commit is said, never made.
function sensitiveFile(ctx: Ctx, root: string): void
{
    let r;
    try { r = dataRoot.ensureSensitiveFile({ projectDir: ctx.projectRoot, root }); }
    catch (err) { ctx.note(`${root}/${dataRoot.SECRETS_FILE} could not be written (${(err as NodeJS.ErrnoException).code || (err as Error).message}) - create it by hand, one KEY=value per line`); return; }
    if (r === 'written') ctx.log(`  sensitive data: ${root}/${dataRoot.SECRETS_FILE} written - empty, gitignored; put KEY=value lines in it by hand`);
    else if (r === 'exposed') ctx.log(`  !! sensitive data: ${root}/${dataRoot.SECRETS_FILE} not written - git would commit it (the data root's .gitignore is the project's own); ignore it, then run /alfred-code:update`);
    else if (r === 'blocked') ctx.log(`  !! sensitive data: ${root}/${dataRoot.SECRETS_FILE} is not a file - nothing written`);
}

// THE STORE'S RENAME, in two phases (item 3, 2026-10-25): `.sensitive-data` becomes `.secrets`. The first run on this
// release only records `secrets: dual <by>` and says the rename is next; the rename runs once the stamp holds that line
// AND this run is another session's than the one that wrote it (an unset or empty session id differs from every `by`) - a
// session opened before the update may still run a guard that knows only the old name, so the session that updated never
// renames under it. Returns the stamp's { by }: as recorded, else this run's, marked `fresh` for secretsRecord.
export function secretsStep({ projectRoot, info, log, stackFiles }: { projectRoot: string, info: DataInfo, log: Log, stackFiles: ReturnType<typeof installedPaths> })
{
    const sid = process.env.CLAUDE_CODE_SESSION_ID || '';
    const rec = info.recorded.secrets;
    const roots = [info.root];
    if (rec && (!sid || rec.by !== sid))
    {
        // B4: a file the user owns that still names the old store - or a scan cut at the file cap - holds the rename; the old
        // file stays and both names stay readable.
        const scan = legacyStoreAt(projectRoot, roots) ? scanOldNameReferences({ projectRoot, root: info.root, installed: stackFiles }) : null;
        const held = scan !== null && holdsRename(scan.files, scan.capped);
        if (held) for (const line of holdLines(info.root, scan.files, scan.capped, MAX_SCAN_FILES)) log(line);
        if (!held) for (const r of dataRoot.renameSecrets({ projectDir: projectRoot, roots }))
        {
            const at = (name: string) => `${r.root}/${name}`;
            if (r.state === 'renamed') log(`  sensitive: renamed .sensitive-data -> .secrets - restart any session opened before this update (${r.root})`);
            else if (r.state === 'both') log(`  !! sensitive: ${at('.sensitive-data')} and ${at('.secrets')} both exist - merge by hand, then delete the old`);
            else if (r.state === 'exposed') log(`  !! sensitive: ${at('.secrets')} would not be ignored - ${at('.sensitive-data')} kept`);
            else if (r.state === 'blocked') log(`  !! sensitive: ${at('.secrets')} is not a file - ${at('.sensitive-data')} kept`);
            else if (r.state === 'failed') log(`  !! sensitive: ${at('.sensitive-data')} not renamed (${r.why}) - the next update tries again`);
        }
    }
    else if (rec && legacyStoreAt(projectRoot, roots)) log('  sensitive: .sensitive-data becomes .secrets at the next update');
    return rec ? { by: rec.by } : { by: sid || null, fresh: true };
}

const legacyStoreAt = (projectRoot: string, roots: string[]): boolean => roots.some((root) =>
{
    try { return fs.lstatSync(path.join(projectRoot, ...root.split('/'), dataRoot.LEGACY_SECRETS_FILE)).isFile(); }
    catch { return false; }
});

// M9 (final review): a FIRST `secrets: dual` line is written only where the guard this project runs knows both names -
// hooks copied from this snapshot, or the core plugin read back after the plugin step at the snapshot's release or later.
// An update that left the core behind (a managed row, a failed update, no CLI) records nothing, or the next run would
// rename the store under a guard that knows only `.sensitive-data`. Returns the stamp's secrets value, or null.
export function secretsRecord(ctx: Ctx, secrets: SecretsRecord)
{
    if (!secrets.fresh) return secrets;
    const want = releaseVersion(ctx.source.dir);
    const semver = (v: unknown) => /^\d+\.\d+\.\d+/.test(String(v || ''));
    let at = '';
    if (ctx.routes.hooks)
    {
        const listing = ctx.pluginsAfter || (ctx.readPlugins ? ctx.readPlugins() : []);
        at = plugins.fieldOf(listing, `${CORE}@${ctx.market}`, 'version') || '';
    }
    const ok = !ctx.routes.hooks || (semver(at) && semver(want) && compareVersions(at, want) >= 0);
    if (legacyStoreAt(ctx.projectRoot, [ctx.dataInfo.root]))
        ctx.log(ok ? '  sensitive: .sensitive-data becomes .secrets at the next update'
            : `  sensitive: .sensitive-data stays - the core plugin reads back at ${at || 'nothing'}, not ${want || 'this release'} or later; the rename waits for an update that finds it there`);
    return ok ? { by: secrets.by } : null;
}

// The data root's own files, once the docs root is settled: its `.gitignore` (written by ignoreStep - the
// docs follow their versioning, everything else is machine state), serena's project.yml seeded where serena
// reads it this run (the root, or a 2.0.0 .serena its launcher has not moved yet) and its home config
// pointing serena at the folder (the launcher writes it too - the installer's copy serves the copy route,
// which runs no launcher, and a `serena project index` run before any start). A 2.0.0 place still in use
// keeps its own `.gitignore`; a root the data left is removed once only its `.gitignore` remains.
export function dataRootLayer(ctx: Ctx, docsPath: string): void
{
    const { projectRoot, log, note } = ctx;
    const root = ctx.dataInfo.root;
    if (ctx.dataIgnoreOk !== false)
    {
        adoptCredentials(ctx, root, docsPath);
        sensitiveFile(ctx, root);
        // a store renamed to `.secrets` (this run or an earlier one) is named so in the run book, wherever the docs root is
        let n = 0;
        try { n = dataRoot.repointRunBooks({ projectDir: projectRoot, docsPath, root }); }
        catch (err) { note(`the run book could not be re-pointed at ${root}/${dataRoot.SECRETS_FILE} (${(err as NodeJS.ErrnoException).code || (err as Error).message}) - edit its credentials line by hand`); }
        if (n) log(`  sensitive: run book re-pointed at ${root}/${dataRoot.SECRETS_FILE} (${n})`);
    }
    // The project's own tree-walking tools skip the data root (tool-ignores.mts): one marked line per ignore file. A joined
    // child at local scope never edits a file its team tracks.
    const tracked = (file: string) => ctx.rt.spawnCommand('git', ['ls-files', '--error-unmatch', '--', path.relative(projectRoot, file)], { cwd: projectRoot, stdio: 'ignore' }).status === 0;
    ctx.toolIgnores = toolIgnoresLayer.ensureToolIgnores({ projectRoot, root, prior: stampLayer.readToolIgnores(ctx.stampFile), log, note,
        skipTracked: ctx.args.scope === 'local' && Boolean(ctx.workspace && ctx.workspace.members.length), tracked });
}
