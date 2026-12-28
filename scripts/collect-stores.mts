// THE STORE TABLE of scripts/collect-session.js - one row per store the stack keeps about a session. Each row's
// `find(ctx)` reads the sources and returns what to write (`items`), never writing; the collector gates and writes them.
//
//   Item     = { to: <posix path under the bundle>, from?: <abs file or dir>, body?: <text>, root?, rows?, cls? }
//
// `root` is the source root an item's real path must stay in, else the folder it was listed from. A row
// with `content` has each file checked for a credential, one with `caps` held to the docs caps, and a `ledger` row's
// <sid>.jsonl is merged into the bundle's copy, never written over it (collect-session.js).
//
// `held(ctx)` names the bundle paths that are the store's, so a store gone from the source but kept in the bundle reads
// `kept`. tests/collect-stores-drift.test.mts holds the rows to the hooks that write the stores.
import type { Stats } from 'node:fs';
import path from 'node:path';
import * as layout from '../stack/hooks/layout.mts';
import { APPROVAL_MAX_BYTES, HISTORY_DAYS_MS, HISTORY_KEEP, SESSION_PREFIXES, TMP_NEVER, TMP_PREFIXES, WINDOW_DAYS_MS, WINDOW_KEEP } from './collect-stores/constants.mts';
import { variables, wholeRow, contextBody } from './collect-stores/context.mts';
import { overlapOf } from './collect-stores/edges.mts';
import { ledger, redirectOf, rowsOf, dataItem, docsLogRows, readJson, rootsFor, otherRoot } from './collect-stores/find.mts';
import { sidDir, isDir, listDir, exists } from './collect-stores/io.mts';
import { prefixRow, unlistedRow, docsRel } from './collect-stores/rows.mts';
import type { StoreRow, Item } from './collect-stores/types.mts';
import { toPosix } from './core/paths.mts';

export const STORES: StoreRow[] = [
    {
        id: 'transcript', cls: 'text', match: 'folder',
        find: (ctx) => ({ items: [{ to: `${ctx.sid}.jsonl`, from: ctx.transcript }] }),
        held: (ctx) => [`${ctx.sid}.jsonl`],
    },
    {
        id: 'subagents', cls: 'text', match: 'folder',
        find: (ctx) =>
        {
            const dir = path.join(sidDir(ctx), 'subagents');
            return { items: isDir(ctx.fs, dir) ? [{ to: 'subagents', from: dir }] : [] };
        },
        held: () => ['subagents'],
    },
    {
        // The rest of the transcript's <sid>/ folder (tool-results/, custom-title.json, and whatever Claude Code adds
        // there next), entry for entry, so a new entry is collected without a row.
        id: 'session-folder', cls: 'text', match: 'folder',
        find: (ctx) => ({
            items: listDir(ctx.fs, sidDir(ctx)).filter((name) => name !== 'subagents')
                .map((name) => ({ to: name, from: path.join(sidDir(ctx), name) })),
        }),
        held: (ctx) => listDir(ctx.fs, sidDir(ctx)).filter((name) => name !== 'subagents'),
    },
    {
        id: 'hook-blocks', cls: 'meta', match: 'name', kind: 'statistics', name: 'hook-blocks', inData: true, ledger: true,
        find: (ctx) =>
        {
            const got = ledger(ctx, 'hook-blocks', `${ctx.sid}.jsonl`);
            return got ? { items: [got.item], why: got.legacy ? 'legacy home' : undefined, legacy: got.legacy } : { items: [] };
        },
        held: (ctx) => [`data/statistics/hook-blocks/${ctx.sid}.jsonl`, `hook-blocks-${ctx.sid}.jsonl`],
    },
    {
        id: 'tools-usage', cls: 'meta', match: 'name', kind: 'statistics', name: 'tools-usage', inData: true, ledger: true,
        find: (ctx) =>
        {
            const to = `data/statistics/tools-usage/${ctx.sid}.jsonl`;
            const redirect = redirectOf(ctx);
            if (redirect)
            {
                if (!exists(ctx.fs, redirect)) return { items: [], matched: 'redirect', why: `not written (redirected to ${redirect})` };
                const { kept, torn } = rowsOf(ctx, redirect, (o) => o && o.session === ctx.sid);
                if (!kept.length) return { items: [], matched: 'redirect', why: 'not written' };
                return { items: [{ to, body: kept.join('\n') + '\n', rows: kept.length }], filtered: true, matched: 'redirect', torn: torn || undefined, redirect };
            }
            const items: Item[] = [];
            let legacy = false;
            const main = ledger(ctx, 'tools-usage', `${ctx.sid}.jsonl`);
            if (main) { items.push(main.item); legacy = main.legacy; }
            // An older writer keyed a seat's rows by its agent id; read when there, never relied on.
            for (const name of listDir(ctx.fs, path.join(sidDir(ctx), 'subagents')))
            {
                const m = /^agent-(.+)\.jsonl$/.exec(name);
                const got = m ? ledger(ctx, 'tools-usage', `${m[1]}.jsonl`) : null;
                if (got) items.push(got.item);
            }
            if (items.length) return { items, why: legacy ? 'legacy home' : undefined, legacy };
            const on = String(variables(ctx).values.ALFRED_CODE_INSTRUMENT || '').trim() === '1';
            return { items, why: on ? 'not written' : 'instrumentation off' };
        },
        held: (ctx) => [`data/statistics/tools-usage/${ctx.sid}.jsonl`, `tool-usage-${ctx.sid}.jsonl`],
    },
    {
        id: 'history', cls: 'text', match: 'name', kind: 'history', inData: true, prunes: true,
        find: (ctx) =>
        {
            const file = layout.findState(ctx.project, 'history', `${ctx.sid}.json`, ctx.env);
            const to = `data/state/history/${ctx.sid}.json`;
            if (exists(ctx.fs, file))
            {
                // What the chat said (history-turns.mts) never leaves the machine: a record that cannot be read may hold
                // it, so it stays behind.
                const { value, error } = readJson(ctx, file);
                if (error || !value || typeof value !== 'object' || Array.isArray(value)) return { items: [], status: 'unreadable', why: error || 'not a JSON object' };
                if (!Object.hasOwn(value, 'turns') && !Object.hasOwn(value, 'transcript')) return { items: [{ to, from: file }] };
                const { turns: _turns, transcript: _transcript, ...kept } = value as Record<string, unknown>;
                return { items: [{ to, body: JSON.stringify(kept, null, 1) + '\n' }] };
            }
            // history-session-command.mts keeps the 200 newest records and 180 days (history-command.mts prune, by mtime).
            if (ctx.now - ctx.lastMs > HISTORY_DAYS_MS) return { items: [], why: 'pruned' };
            const dir = path.dirname(file);
            let newer = 0;
            for (const name of listDir(ctx.fs, dir))
            {
                if (!name.endsWith('.json')) continue;
                try { if (ctx.fs.statSync(path.join(dir, name)).mtimeMs > ctx.lastMs) newer += 1; }
                catch { /* gone meanwhile */ }
            }
            return { items: [], why: newer >= HISTORY_KEEP ? 'pruned' : 'not written' };
        },
        held: (ctx) => [`data/state/history/${ctx.sid}.json`],
    },
    {
        id: 'scoring', cls: 'text', match: 'name', kind: 'sessions', name: 'scoring', sweeps: true, inData: true,
        find: (ctx) =>
        {
            const dir = path.join(layout.statePath(ctx.project, 'sessions', 'scoring', ctx.env), ctx.sid);
            return { items: isDir(ctx.fs, dir) ? [dataItem(ctx, dir)] : [] };
        },
        held: (ctx) => [`data/state/sessions/scoring/${ctx.sid}`],
    },
    ...SESSION_PREFIXES.map(([prefix, cls]) => prefixRow('sessions', prefix, cls)),
    unlistedRow('sessions', SESSION_PREFIXES.map(([p]) => p), ['scoring']),
    {
        // session-status.mts writes <data root>/state/sessions/status/<sid>.json for session-inspector; through 3.12.1 it
        // wrote <cwd>/.claude/session-inspector/status/<sid>.json, still read for a session an older release left.
        id: 'session-inspector', cls: 'meta', match: 'name',
        find: (ctx) =>
        {
            const file = [
                layout.statePath(ctx.project, 'sessions', path.join('status', `${ctx.sid}.json`), ctx.env),
                path.join(ctx.project, '.claude', 'session-inspector', 'status', `${ctx.sid}.json`),
            ].find((candidate) => exists(ctx.fs, candidate));
            const to = 'context/session-inspector-status.json';
            if (!file) return { items: [] };
            if ((ctx.opts || {}).text !== 'withhold') return { items: [{ to, from: file }] };
            // A meta store kept under withhold, but its handoffPrompt quotes the open plan's Resume: line - conversation
            // text, so the withheld copy carries it as null.
            const { value, error } = readJson(ctx, file);
            if (error || !value || typeof value !== 'object' || Array.isArray(value)) return { items: [], status: 'unreadable', why: error || 'not a JSON object' };
            const kept = Object.hasOwn(value, 'handoffPrompt') ? { ...value, handoffPrompt: null } : value;
            return { items: [{ to, body: JSON.stringify(kept, null, 1) + '\n' }] };
        },
        held: () => ['context/session-inspector-status.json'],
    },
    {
        // A proof receipt (COMMIT-GATE, PUSH-GATE, APPROVAL) may name its session on a `session: <id>` line.
        id: 'approvals', cls: 'text', match: 'content', kind: 'approvals', inData: true,
        find: (ctx) =>
        {
            const dir = layout.statePath(ctx.project, 'approvals', '', ctx.env);
            const line = new RegExp(`^session:\\s*${ctx.sid.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`, 'm');
            const items: Item[] = [];
            const walk = (at: string): void =>
            {
                for (const name of listDir(ctx.fs, at))
                {
                    const full = path.join(at, name);
                    let st: Stats;
                    try { st = ctx.fs.lstatSync(full); }
                    catch { continue; }
                    if (st.isDirectory()) walk(full);
                    else if (st.isFile() && st.size <= APPROVAL_MAX_BYTES)
                    {
                        let text = '';
                        try { text = ctx.fs.readFileSync(full, 'utf8'); }
                        catch { continue; }
                        if (line.test(text)) items.push({ to: `data/state/approvals/${toPosix(path.relative(dir, full))}`, from: full, root: ctx.dataRoot });
                    }
                }
            };
            walk(dir);
            return { items, matched: 'content' };
        },
        held: () => ['data/state/approvals/'],
    },
    {
        // quality-run-store.mts - one file per quality run, its session inside. It holds the words the person typed and the paths of
        // their projects, so the copy carries counts, types, states and rounds alone: no argument, answer, note, name or path.
        id: 'quality-runs', cls: 'meta', match: 'content', kind: 'quality-runs', inData: true,
        find: (ctx) =>
        {
            const dir = layout.statePath(ctx.project, 'quality-runs', '', ctx.env);
            const items: Item[] = [];
            for (const name of listDir(ctx.fs, dir).filter((n) => n.endsWith('.json')))
            {
                const value = readJson(ctx, path.join(dir, name)).value as { skill?: unknown; session?: unknown; units?: unknown } | null | undefined;
                if (!value || value.session !== ctx.sid || !Array.isArray(value.units)) continue;
                const units = value.units as Array<{ project?: unknown; part?: unknown; state?: unknown; round?: unknown }>;
                const kept = { skill: value.skill, projects: new Set(units.map((u) => u.project)).size, units: units.map((u) => ({ type: u.part, state: u.state, round: u.round })) };
                items.push({ to: `data/state/quality-runs/${name}`, body: `${JSON.stringify(kept, null, 1)}\n`, rows: 1 });
            }
            return { items, filtered: items.length > 0, matched: 'content' };
        },
        held: () => ['data/state/quality-runs/'],
    },
    {
        // The one store that carries no session id: rows whose `at` falls in the session's window, from the project's
        // data root and the main checkout's (handoff.js storeDir), with the count of other transcripts whose span meets
        // the window - a linked worktree's session shares the store from another projects/ folder.
        id: 'handoff', cls: 'text', match: 'window', kind: 'handoff', inData: true,
        find: (ctx) =>
        {
            const items: Item[] = [];
            const taken = new Set<string>();
            let root: string | undefined;
            let files = 0;
            for (const at of rootsFor(ctx, 'handoff'))
            {
                const dir = layout.statePath(at, 'handoff', '', ctx.env);
                for (const name of listDir(ctx.fs, dir).filter((n) => n.endsWith('.jsonl') && !taken.has(n)))
                {
                    taken.add(name);
                    files += 1;
                    const { kept } = rowsOf(ctx, path.join(dir, name), (o) =>
                    {
                        const ms = o && typeof o.at === 'string' ? Date.parse(o.at) : NaN;
                        return ms >= ctx.window.fromMs && ms <= ctx.window.toMs;
                    });
                    if (!kept.length) continue;
                    items.push({ to: `data/state/handoff/${name}`, body: kept.join('\n') + '\n', rows: kept.length });
                    if (root === undefined) root = otherRoot(ctx, at);
                }
            }
            if (!files) return { items };
            const { overlap, overlapUnread } = overlapOf(ctx);
            return { items, filtered: true, matched: 'window', overlap, overlapUnread: overlapUnread || undefined, root };
        },
        held: () => ['data/state/handoff/'],
    },
    {
        // statistics/docs-log.jsonl - one file for every session, unbounded: streamed, this session's rows kept.
        id: 'docs-log', cls: 'meta', match: 'row', kind: 'statistics', name: 'docs-log.jsonl', inData: true,
        find: (ctx) =>
        {
            const rows = docsLogRows(ctx);
            if (rows === null) return { items: [] };
            const { kept, torn } = rows;
            if (!kept.length) return { items: [], torn };
            return { items: [{ to: 'data/statistics/docs-log.jsonl', body: kept.join('\n') + '\n', rows: kept.length }], filtered: true, matched: 'row', torn };
        },
        held: () => ['data/statistics/docs-log.jsonl'],
    },
    {
        // fresh-session-window.mts recordCompactPoint - the newest 40 compactions, 30 days, none under 50,000 tokens.
        id: 'compact-points', cls: 'meta', match: 'row', kind: 'sessions', name: 'compact-points.json', inData: true,
        find: (ctx) =>
        {
            const file = layout.statePath(ctx.project, 'sessions', 'compact-points.json', ctx.env);
            if (!exists(ctx.fs, file)) return { items: [] };
            const { value, error } = readJson(ctx, file);
            if (error || !Array.isArray(value)) return { items: [], status: 'unreadable', why: error || 'not a JSON array' };
            const kept = value.filter((r) => r && r.session === ctx.sid);
            if (kept.length) return { items: [{ to: 'data/state/sessions/compact-points.json', body: JSON.stringify(kept, null, 1) + '\n', rows: kept.length }], filtered: true, matched: 'row' };
            if (ctx.now - ctx.lastMs > WINDOW_DAYS_MS) return { items: [], why: 'aged out' };
            return { items: [], why: value.length >= WINDOW_KEEP ? 'trimmed' : undefined };
        },
        held: () => ['data/state/sessions/compact-points.json'],
    },
    {
        // fresh-session-window.mts recordSessionModel - { [sid]: { model, at } }, the newest 40 sessions.
        id: 'models', cls: 'meta', match: 'row', kind: 'sessions', name: 'models.json', inData: true,
        find: (ctx) =>
        {
            const file = layout.statePath(ctx.project, 'sessions', 'models.json', ctx.env);
            if (!exists(ctx.fs, file)) return { items: [] };
            const { value, error } = readJson(ctx, file);
            if (error || !value || typeof value !== 'object' || Array.isArray(value)) return { items: [], status: 'unreadable', why: error || 'not a JSON object' };
            if (Object.hasOwn(value, ctx.sid))
                return { items: [{ to: 'data/state/sessions/models.json', body: JSON.stringify({ [ctx.sid]: (value as Record<string, unknown>)[ctx.sid] }, null, 1) + '\n', rows: 1 }], filtered: true, matched: 'row' };
            return { items: [], why: Object.keys(value).length >= WINDOW_KEEP ? 'trimmed' : undefined };
        },
        held: () => ['data/state/sessions/models.json'],
    },
    wholeRow('stamp', (ctx) => path.join(ctx.project, '.claude', 'alfred-code.stamp'), 'context/alfred-code.stamp', false),
    {
        // workspace.json under its own name, else the old line file a release before 3.10 wrote.
        id: 'workspace', cls: 'meta', match: 'whole', inData: true,
        find: (ctx) =>
        {
            const name = ['workspace.json', 'workspace'].find((n) => exists(ctx.fs, path.join(ctx.dataRoot, n)));
            return name ? { items: [{ to: `context/${name}`, from: path.join(ctx.dataRoot, name) }], why: 'read at collect time' } : { items: [] };
        },
        held: () => ['context/workspace.json', 'context/workspace'],
    },
    wholeRow('tools-inventory', (ctx) => path.join(ctx.dataRoot, 'state', 'tools-inventory.json'), 'data/state/tools-inventory.json', true, 'tools-inventory.json'),
    wholeRow('lsp-coverage', (ctx) => path.join(ctx.dataRoot, 'state', 'lsp-coverage.json'), 'data/state/lsp-coverage.json', true, 'lsp-coverage.json'),
    wholeRow('workspace-check', (ctx) => path.join(ctx.dataRoot, 'state', 'workspace-check.json'), 'data/state/workspace-check.json', true, 'workspace-check.json'),
    {
        id: 'context', cls: 'meta', match: 'whole',
        find: (ctx) => ({ items: [{ to: 'context.json', body: contextBody(ctx) }] }),
        held: () => ['context.json'],
    },
    {
        // Every docs-root path the session's Write / Edit / MultiEdit / NotebookEdit calls name, and every one its
        // docs-log rows name (`target`, `files`, `refs`, and the docs engine's `wrote` and `file`, project-relative), as
        // they are NOW.
        id: 'docs', cls: 'text', match: 'docs', content: true, caps: true,
        find: (ctx) =>
        {
            const found = new Map<string, string>();
            const add = (p: unknown): void =>
            {
                if (typeof p !== 'string' || !p) return;
                const abs = path.resolve(ctx.project, p);
                const rel = docsRel(ctx, abs);
                if (rel === null || found.has(rel)) return;
                try { if (ctx.fs.lstatSync(abs).isDirectory()) return; }
                catch { return; }
                found.set(rel, abs);
            };
            for (const w of ctx.written) add(w);
            for (const o of docsLogRows(ctx)?.objs ?? [])
            {
                if (!o || typeof o !== 'object') continue;
                add(o.target);
                for (const f of ([] as unknown[]).concat(o.files || [], o.refs || [], o.wrote || [], o.file || [])) add(f);
            }
            const items = [...found.keys()].sort().map((rel) => ({ to: `docs/${rel}`, from: found.get(rel), root: ctx.docsRoot }));
            return { items, matched: 'docs', why: items.length ? 'read at collect time' : undefined };
        },
        held: () => ['docs/'],
    },
    {
        // A hook temp file directly in a searched dir, named by one of the prefixes and holding the sid, or the sid
        // with every non-alphanumeric as '_' (guard-fresh-session-start-command.mts keys its files by the transcript path).
        id: 'tmp', cls: 'text', match: 'tmp', sweeps: true, content: true, prefixes: TMP_PREFIXES,
        find: (ctx) =>
        {
            const keyed = ctx.sid.replace(/[^A-Za-z0-9]/g, '_');
            const items: Item[] = [];
            const taken = new Set<string>();
            for (const dir of ctx.tmpDirs)
            {
                for (const name of listDir(ctx.fs, dir))
                {
                    if (taken.has(name) || !TMP_PREFIXES.some((p) => name.startsWith(p))) continue;
                    if (!name.includes(ctx.sid) && !name.includes(keyed)) continue;
                    if (TMP_NEVER.some((re) => re.test(name))) continue;
                    try { if (ctx.fs.lstatSync(path.join(dir, name)).isDirectory()) continue; }
                    catch { continue; }
                    taken.add(name);
                    items.push({ to: `tmp/${name}`, from: path.join(dir, name), root: dir });
                }
            }
            if (items.length) return { items, matched: 'tmp' };
            return { items, matched: 'tmp', why: `no temp file in ${ctx.tmpDirs.join(', ')} - hooks write to their own process's temp dir; pass --tmp <dir>` };
        },
        held: () => ['tmp/'],
    },
];
