// What every area shares: the bounded child runner (20 s a child, 60 s for the usage children, one 100 s deadline for the whole
// call), the plugin listing read once, and the workspace view that adds the `from` column.
import path from 'node:path';
import { projectKey } from '../install/plugins-command.mts';
import { CHILD_MS, DEADLINE_MS } from './constants.mts';
import { failure, lines } from './text.mts';
import type { Ctx, CtxOptions, PluginRow, WorkspaceView } from './types.mts';
import { coreOf } from './view.mts';

// An area that cannot be read: its message is the why, printed as `<area>: unavailable - <why>`.
export class Unavailable extends Error {}

// A value read once; a failure is kept too, so the areas after a hung child fail at once and do not each wait their own bound.
function once<T>(read: () => T): () => T
{
    let done: { ok: true; value: T } | { ok: false; error: unknown } | undefined;
    return () =>
    {
        if (!done) { try { done = { ok: true, value: read() }; } catch (error) { done = { ok: false, error }; } }
        if (!done.ok) throw done.error;
        return done.value;
    };
}

export function makeCtx(o: CtxOptions): Ctx
{
    const start = o.now();
    const left = (): number => DEADLINE_MS - (o.now() - start);
    let listing: PluginRow[] | null | undefined;
    const ctx: Ctx = {
        root: o.root, pluginRoot: o.pluginRoot, env: o.env, left,
        script: (rel, ...args) => [path.join(o.pluginRoot, rel), ...args],
        go(argv, bound = CHILD_MS)
        {
            const timeoutMs = Math.min(bound, left());
            if (timeoutMs <= 0) return { status: null, out: '', err: '', why: 'timed out' };
            const got = o.run(argv, { timeoutMs, cwd: o.root });
            return { status: got.status, out: got.stdout, err: got.stderr, why: got.status === null ? 'timed out' : '' };
        },
        must(argv, bound)
        {
            const got = ctx.go(argv, bound);
            if (got.why) throw new Unavailable(got.why);
            if (got.status !== 0) throw new Unavailable(`failed - ${failure(got)}`);
            return got.out;
        },
        plugins()
        {
            if (listing !== undefined) return listing;
            listing = null;
            const got = ctx.go(['claude', 'plugin', 'list', '--json']);
            if (got.why || got.status !== 0) return listing;
            try
            {
                const data: unknown = JSON.parse(got.out);
                if (!Array.isArray(data)) return listing;
                const here = projectKey(o.root);
                listing = data.flatMap((raw: Record<string, unknown>): PluginRow[] =>
                {
                    if (!raw || typeof raw !== 'object') return [];
                    const [name = '', market = ''] = String(raw.id ?? '').split('@');
                    if (!name) return [];
                    if (typeof raw.projectPath === 'string' && raw.projectPath && projectKey(raw.projectPath) !== here) return [];
                    const details = Array.isArray(raw.errorDetails) ? (raw.errorDetails as { type?: unknown }[]).map((d) => String(d?.type ?? '')).filter(Boolean) : [];
                    const errors = Array.isArray(raw.errors) ? (raw.errors as unknown[]).map(String) : [];
                    return [{ id: String(raw.id), name, market, version: String(raw.version ?? '?'), scope: String(raw.scope ?? ''), enabled: raw.enabled !== false, errors, details, installPath: String(raw.installPath ?? '') }];
                });
            }
            catch { listing = null; }
            return listing;
        },
        core()
        {
            const { row, on } = coreOf(ctx.plugins() ?? []);
            return { key: row?.market ?? '', on };
        },
        workspace: once((): WorkspaceView =>
        {
            const text = ctx.must(ctx.script('scripts/workspace.js', 'status', '--root', '.'));
            const printed = lines(text);
            const field = (key: string): string => (printed.find((l) => l.startsWith(`${key}: `)) ?? '').slice(key.length + 2).trim();
            const role = field('role');
            const names = (value: string): string[] => (value === '' || value === '-' ? [] : value.split(',').map((s) => s.trim()).filter(Boolean));
            return { child: /^child of/.test(role), inWorkspace: /^(child of|root)/.test(role), own: new Set(names(field('own'))), ignored: names(field('ignored')), ruleLines: printed.filter((l) => l.startsWith('rules: ')), lines: printed };
        }),
        carried: once((): { skills: string[]; agents: string[] } =>
        {
            const { key, on } = ctx.core();
            const items = [...new Set((ctx.plugins() ?? []).filter((r) => r.enabled && r.market === key && key !== '').map((r) => r.name))];
            const out = on && items.length ? ctx.must(ctx.script('scripts/selection-plugins.js', '--items', items.join(','))) : '';
            const pick = (kind: string): string[] => lines(out).flatMap((l) => { const m = new RegExp(`^${kind} (\\S+)$`).exec(l.trim()); return m ? [m[1] as string] : []; });
            return { skills: pick('skill'), agents: pick('agent') };
        }),
    };
    return ctx;
}
