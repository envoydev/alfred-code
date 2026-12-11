#!/usr/bin/env node
// `/alfred-code:status` step 4 as one call: prints each chosen area's banner, table, the lines under it and `total: N`, in the
// fixed order, read-only (no file is written, no `$TMP`). An area that cannot be read prints its banner and one
// `<area>: unavailable - <why>` line. Each child gets 20 s (60 s for the usage area's), and the whole call ends by 100 s: a child's
// bound is the smaller of its own and the time left, and an area that would start with none left is `timed out`.
//
//   node scripts/status-tables.js --root <dir> --areas <general|1-8>[,<general|1-8>...]
//     general  the step 2 table of eight rows and the lines under it; it prints first, with no banner, whatever its place in the list
//     1 skills  2 agents  3 rules  4 hooks  5 plugins  6 environment  7 usage  8 generated docs & data
import { existsSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import type { Runner } from './variables-env.mts';
import { agents, hooks, plugins, rules, skills } from './status-tables-areas.mts';
import { general } from './status-tables-general.mts';
import { AREAS, Unavailable, defaultRun, makeCtx, type Ctx } from './status-tables-context.mts';
import { docs, environment, usage } from './status-tables-report.mts';

const require = createRequire(import.meta.url);
const ENTRY_FILE = fileURLToPath(new URL('./status-tables.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(ENTRY_FILE);
const USAGE = 'usage: node scripts/status-tables.js --root <dir> --areas <general|1-8>[,<general|1-8>...]  (general, 1 skills, 2 agents, 3 rules, 4 hooks, 5 plugins, 6 environment, 7 usage, 8 generated docs & data)';
const RENDER: ((ctx: Ctx) => string[])[] = [skills, agents, rules, hooks, plugins, environment, usage, docs];

// The general-info block: no banner, and a failed read prints its one `general: unavailable - <why>` line.
function generalBlock(ctx: Ctx): string
{
    try { return general(ctx).join('\n'); }
    catch (err) { return `general: unavailable - ${err instanceof Unavailable ? err.message : `failed - ${(err as Error).message}`}`; }
}

export function renderAreas(opts: { root: string; pluginRoot: string; areas: number[]; general?: boolean; run?: Runner; env?: NodeJS.ProcessEnv; now?: () => number }): string
{
    const ctx = makeCtx({ root: path.resolve(opts.root), pluginRoot: path.resolve(opts.pluginRoot), run: opts.run ?? defaultRun, env: opts.env ?? process.env, now: opts.now ?? Date.now });
    const first = opts.general ? [generalBlock(ctx)] : [];
    const blocks = [...new Set(opts.areas)].sort((a, b) => a - b).map((n) =>
    {
        const label = AREAS[n - 1] as string;
        const banner = [`[area ${n} - ${label}]`, ''];
        try
        {
            if (ctx.left() <= 0) throw new Unavailable('timed out');
            return [...banner, ...(RENDER[n - 1] as (c: Ctx) => string[])(ctx)].join('\n');
        }
        catch (err)
        {
            return [...banner, `${label}: unavailable - ${err instanceof Unavailable ? err.message : `failed - ${(err as Error).message}`}`].join('\n');
        }
    });
    return [...first, ...blocks].join('\n\n');
}

// The area list: digits 1-8 separated by commas, each once or more; anything else is null.
export function parseAreas(text: string | undefined): number[] | null
{
    if (text === undefined || !/^[1-8](,[1-8])*$/.test(text)) return null;
    return text.split(',').map(Number);
}

// The `--areas` value: `general` anywhere in the list, and the digits as `parseAreas` reads them; anything else is null.
export function parseSelection(text: string | undefined): { general: boolean; areas: number[] } | null
{
    if (text === undefined) return null;
    const words = text.split(',');
    if (!words.every((w) => w === 'general' || /^[1-8]$/.test(w))) return null;
    const rest = words.filter((w) => w !== 'general').join(',');
    const areas = rest === '' ? [] : parseAreas(rest);
    const general = words.includes('general');
    return areas === null || (areas.length === 0 && !general) ? null : { general, areas };
}

export function main(argv: string[], env: NodeJS.ProcessEnv = process.env): number
{
    const arg = (flag: string): string | undefined => { const i = argv.indexOf(flag); return i >= 0 ? argv[i + 1] : undefined; };
    const selection = parseSelection(arg('--areas'));
    const root = arg('--root');
    if (selection === null || root === undefined || argv.length !== 4)
    {
        console.error(USAGE);
        return 2;
    }
    console.log(renderAreas({ root, pluginRoot: path.join(import.meta.dirname, '..'), areas: selection.areas, general: selection.general, env }));
    return 0;
}

if (IS_MAIN)
{
    const launch = { ...process.env };
    // A pipe's write is async on POSIX: blocking first, so process.exit never cuts the output short.
    (require('../stack/hooks/hook-prelude.mts') as typeof import('../stack/hooks/hook-prelude.mts')).blockingStdio();
    process.exit(main(process.argv.slice(2), launch));
}
