// alfred-code-steps.mts - the nested functions of the installer's main (alfred-code-command.mts) and one statement run, lifted to module scope (Rules L1 and L2 of the file-splits plan, task H8).
// Each takes the context of one main call first; this part holds no state of its own, and the context lives for one call.

import fs from 'node:fs';
import path from 'node:path';
import * as selection from './selection.mts';
import * as plugins from './plugins-command.mts';
import * as mcp from './mcp.mts';
import * as copy from './copy.mts';
import * as settings from './settings.mts';
import * as docs from './docs.mts';
import { splitPick } from '../derive-state-command.mts';
import * as stampLayer from './stamp-command.mts';
import * as nativeRules from './native-rules.mts';
import * as links from './links.mts';
import * as variables from './variables.mts';
import { readJson } from './json-file.mts';
import { envMigrations } from './env-migrations.mts';
import { projectDefaultSelection } from '../default-selection/effects.mts';
import { NO_RECOMMENDATIONS_LINE } from '../default-selection/constants.mts';
import type { Ctx, EnvRow, Kind, LinkRow, ListedRow, Log } from './alfred-code-types.mts';
import { readText } from './alfred-code-copy.mts';
import { engineOn } from './alfred-code-mcps.mts';
import type { InstallerContext } from './alfred-code-context.mts';
import * as layout from '../../stack/hooks/layout.mts';

export const KINDS = links.KINDS;
export const log = (ctx: InstallerContext, m: string) => ctx.out(`==> ${m}\n`);
export const plain = (ctx: InstallerContext, m: string) => ctx.out(`${m}\n`);
export const note = (ctx: InstallerContext, m: string) => { ctx.failures += 1; ctx.out(`==>   !! ${m}\n`); };
export const readRaw = (ctx: InstallerContext) => (ctx.hasClaude ? ctx.rt.capture('claude', ['plugin', 'list', '--json'], { cwd: ctx.projectRoot, env: ctx.cliEnv }) : '');
export const readMarkets = (ctx: InstallerContext) => (ctx.hasClaude ? plugins.parseMarketplaces(ctx.rt.capture('claude', ['plugin', 'marketplace', 'list', '--json'], { cwd: ctx.projectRoot, env: ctx.cliEnv })) : []);
export const ledgerRowsOf = (ctx: InstallerContext, f: string) => (ctx.priorLedger ? (ctx.priorLedger.env || {})[f] || {} : null);
export const unmarked = (ctx: InstallerContext, n: string) => !nativeRules.hasMarker(readText(path.join(ctx.claudeDir, 'rules', `${n}.md`)));   // a marked file is the stack's native copy, never moved into the store
export const lineOfLink = (ctx: InstallerContext, e: LinkRow) => `${(e.path.split('/')[0] ?? '').slice(0, -1)} ${(e.path.split('/')[1] ?? '').replace(/\.md$/, '')}`;
export const takeDefault = (ctx: InstallerContext): void =>
{
    const chosen = projectDefaultSelection({ sourceDir: ctx.resolved.dir, projectRoot: ctx.projectRoot, env: ctx.env });
    if (chosen) { ctx.defaultText = chosen.text; ctx.defaultStacks = chosen.stacks; ctx.defaultEvidence = chosen.evidence; ctx.defaultSurface = chosen.needsSurface; }
    else log(ctx, NO_RECOMMENDATIONS_LINE);
};
// Each row's on/off as this project loads it - a narrower scope's off over a broader row (a configure
// drop at this scope) reads off, so the entry stays parked rather than coming back on.
export const effective = (ctx: InstallerContext, rows: ListedRow[]) => plugins.withEffective(rows, engineOn({ configDir: ctx.configDir, claudeDir: ctx.claudeDir }));
export const denyOf = (ctx: InstallerContext, seen: Record<string, string[]>, f: string) => (seen[f] ??= ([] as string[]).concat(((readJson(path.join(ctx.claudeDir, f)) || {}).permissions || {}).deny || []));
export const close = (ctx: InstallerContext, back: selection.ReadBack, graph: any, closeDeny: unknown[], lines: string[], from: string[], say: Log) => selection.closeLines(lines, { from, graph: graph.catalog ? graph : null, parked: back.parked, deny: closeDeny, log: say });
export const unseen = (ctx: InstallerContext, picks: Set<string>, applied: string[], line: string) => (e: string) => !picks.has(`${line} ${splitPick(e).name}`) && !applied.includes(`${line} ${splitPick(e).name}`);
export const flatHere = (ctx: InstallerContext, name: string) => path.join(ctx.projectRoot, '.claude', 'agents', `${name}.md`);
export const stillHeld = (ctx: InstallerContext, recordedAt: Record<string, string>, atScope: ReturnType<typeof mcp.registrationsAt> | null, n: string) => Boolean(recordedAt[n]) && atScope !== null && (atScope.state === 'unreadable' || (Boolean(atScope.servers[n]) && recordedAt[n] === stampLayer.entryHash(atScope.servers[n])));
export const storeList = (ctx: InstallerContext, k: Kind) => { try { return fs.readdirSync(ctx.homes[k].dir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name); } catch { return []; } };
export const copied = (ctx: InstallerContext, layerCtx: Ctx, k: Kind) => (k === 'skills' ? ctx.lists.skills.map((e) => e.split('|').pop() ?? '') : layerCtx.routes.skills ? Object.keys((layerCtx.library && layerCtx.library.agents) || {}) : ctx.lists.agents.map((a) => a.replace(/\.md$/, '')));
// a run that moves an install off the local scope: the docs versioning reseed and the local file's env seeds.
export function leavingLocalReseed(ctx: InstallerContext): void
{
    ctx.docsReseed = null;
    if (ctx.leavingLocal && !ctx.args.printPlan)
    {
        const rows: EnvRow[] = readJson(path.join(ctx.resolved.dir, 'meta', 'environment.json')).env || [];
        const seeds = Object.fromEntries(rows.filter((r: EnvRow) => r.seed !== false).map((r: EnvRow) => [r.key, [r.default, ...(r.former_defaults || [])]]));
        const docsAt = copy.resolveDocsRoot(ctx.projectRoot, ctx.args.scope);
        const varsFile = variables.fileOf(ctx.projectRoot, { env: {}, dataRoot: ctx.dataInfo.root });
        // Over an unread variables file a reseed would outrank the answer that file holds.
        if (!ctx.args.docsVersioning && !ctx.heldUnread)
        {
            try
            {
                // An unreadable settings.local.json throws here: leaveLocalScope names it, and nothing is reseeded.
                const localEnv = ((readJson(path.join(ctx.claudeDir, 'settings.local.json')) || {}).env) || {};
                ctx.docsReseed = docs.docsVersioningOnLeavingLocal({ projectRoot: ctx.projectRoot, dataRoot: ctx.dataInfo.root, docsPath: docsAt, held: [
                    { value: variables.read(varsFile).values.ALFRED_CODE_DOCS_VERSIONING, rows: ledgerRowsOf(ctx, layout.VARIABLES_LEDGER) },
                    { value: typeof localEnv === 'object' && !Array.isArray(localEnv) ? localEnv.ALFRED_CODE_DOCS_VERSIONING : undefined, rows: ledgerRowsOf(ctx, 'settings.local.json') }] });
            }
            catch (e) { note(ctx, `the docs versioning could not be read for the scope move (${(e as Error).message}) - it stays as it is`); }
        }
        // The local scope's own seed is `local` whatever the rule answers now: it never reads as the user's value.
        seeds.ALFRED_CODE_DOCS_VERSIONING = [docs.docsVersioningSeed({ projectRoot: ctx.projectRoot, docsPath: docsAt }), 'local'];
        const migrations = envMigrations(readJson(path.join(ctx.resolved.dir, 'meta', 'migrations.json')));
        for (const [key, shippedSeed] of migrations.reseed) (seeds[key] ??= []).push(shippedSeed);
        settings.leaveLocalScope({
            claudeDir: ctx.claudeDir, seeds, renames: migrations.renames, log: (m: string) => log(ctx, m), note: (m: string) => note(ctx, m),
            // R10: the ledger says exactly which local keys the stack wrote; the seeds are the fallback.
            ledgerEnv: ctx.priorLedger && ctx.priorLedger.env ? ctx.priorLedger.env['settings.local.json'] || {} : null,
            variablesFile: variables.fileOf(ctx.projectRoot, { env: {}, dataRoot: ctx.dataInfo.root }),
            ledgerVariables: ctx.priorLedger && ctx.priorLedger.env ? ledgerRowsOf(ctx, layout.VARIABLES_LEDGER) : null,
        });
    }
}
