// Areas 6-8: the environment (through `variables-env.mts`, the one catalog read), the usage block of the analyzer, and the generated
// docs with the tool order. A credential-shaped key reaches no output by value, in any area.
import path from 'node:path';
import { resolveDocsRoot } from '../install/copy.mts';
import { envRows, type EnvRow } from '../variables-env.mts';
import { CHILD_MS, DOCS, HANDOFF_ROW, USAGE_MS } from './constants.mts';
import { Unavailable } from './context.mts';
import { exists, modifiedAt, read } from './effects.mts';
import { cut, dateOf, firstLine, lines, table, total } from './text.mts';
import type { CapturedFrom, Ctx } from './types.mts';
import { withFrom } from './view.mts';
import { errorText } from '../core/values.mts';
import { sortedNamesIn } from '../core/disk-reads.mts';

// One clause of a catalog `what`: cut at the first of '; ', ' - ', ' (' or the sentence end (an 'e.g.' or 'i.e.' ends none), never with '...'.
export function oneClause(what: string | undefined): string
{
    const flat = (what ?? '').replace(/\s+/g, ' ').trim();
    const ends = [flat.indexOf('; '), flat.indexOf(' - '), flat.indexOf(' ('), flat.search(/(?<!\be\.g|\bi\.e)\.(?=\s|$)/)].filter((i) => i >= 0);
    return (ends.length ? flat.slice(0, Math.min(...ends)) : flat).trim();
}

// 6 environment: one row per catalog key, then every other ALFRED_CODE_* key a file holds, and each old spelling a row renamed.
export function environment(ctx: Ctx): string[]
{
    let got: ReturnType<typeof envRows>;
    try
    {
        got = envRows({ root: ctx.root, catalog: path.join(ctx.pluginRoot, 'meta', 'environment.json'), migrations: path.join(ctx.pluginRoot, 'meta', 'migrations.json'), env: ctx.env,
            run: (argv, opts) => { const r = ctx.go(argv, Math.min(opts.timeoutMs, CHILD_MS)); return { status: r.status, stdout: r.out, stderr: r.err }; } });
    }
    catch (err) { throw new Unavailable(`failed - ${errorText(err)}`); }
    const cell = (r: { value: string; source: string; what?: string }): string => `${r.value === '' ? 'none' : r.value} (${r.source})${r.what && r.what !== '-' ? ` - ${oneClause(r.what)}` : ''}`;
    const listed = got.rows.filter((r: EnvRow) => !r.extra);
    const others = [...got.rows.filter((r) => r.extra), ...got.rows.flatMap((r) => (r.old ? [{ ...r, ...r.old, what: '-' }] : []))].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
    const rows = [...listed, ...others].map((r) => [r.key, cell(r)]);
    const view = ctx.workspace();
    const t = withFrom(view, ['item', 'value'], rows, 'env');
    return [...table(t.head, t.rows), ...(got.notes.length ? ['', ...got.notes] : []), ...total(rows.length)];
}

// 7 usage: the scope lines, the INVENTORY vs USE block(s) as one row a layer, and the Stop build check advisory.
export function usage(ctx: Ctx): string[]
{
    const scope = ctx.go(ctx.script('scripts/analyze-usage.js', '--scope'), USAGE_MS);
    const inventory = ctx.go(ctx.script('scripts/analyze-usage.js', '--inventory', '.claude'), USAGE_MS);
    const advice = ctx.go(ctx.script('scripts/analyze-usage.js', '--turn-check-advice', '.'), USAGE_MS);
    const late = [scope, inventory, advice].find((r) => r.why);
    if (late) throw new Unavailable(late.why);
    const under: string[] = [];
    for (const l of scope.status === 0 ? lines(scope.out) : [])
    {
        const left = /^left-out: ([^\t]*)\t(.*)$/.exec(l);
        if (left) under.push(`left out: ${left[1]} (${left[2]})`);
        else if (l.startsWith('note: ') || (/^other-start-folder: (\d+)/.exec(l)?.[1] ?? '0') !== '0') under.push(l);
    }
    const heads = lines(inventory.out).flatMap((l, i) => (l.startsWith('INVENTORY vs USE') ? [i] : []));
    // One `turn-check: ...` line, or at a workspace root one per project, each carrying its `<rel>: ` (`.: turn-check: ...`, `api: turn-check: ...`).
    const advisory = (advice.status === 0 ? lines(advice.out) : []).filter((l) => /^(?:[^:]+: )?turn-check: /.test(l));
    if (heads.length === 0) return ['usage: no session transcripts for this project on this machine', ...under, ...advisory, ...total(0)];
    const out: string[] = [];
    const always: string[] = [];
    let caveat = '';
    let count = 0;
    heads.forEach((from, n) =>
    {
        const block = lines(inventory.out).slice(from, heads[n + 1] ?? undefined);
        const rel = /^INVENTORY vs USE \[(.*?)\]/.exec(block[0] ?? '')?.[1];
        const rows: string[][] = [];
        let layer: string[] | null = null;
        for (const l of block.slice(1))
        {
            const head = /^  ([A-Z][A-Za-z ]*?) - used (\d+ of \d+ installed)/.exec(l);
            const unused = /^\s+unused \((\d+)\): (.*)$/.exec(l);
            const fixed = /^\s+always-on - .*\((\d+)\): (.*)$/.exec(l);
            if (head) { layer = [(head[1] as string).toLowerCase(), head[2] as string, '0']; rows.push(layer); }
            else if (unused && layer) layer[2] = `${unused[1]}: ${cut((unused[2] as string).split(',').map((s) => s.trim()))}`;
            else if (fixed) always.push(...(fixed[2] as string).split(',').map((s) => s.trim()));
            else if (/^  \S/.test(l) && !/^  source:/.test(l) && !/^  [A-Z][A-Za-z ]* - used/.test(l)) caveat = l.trim();
        }
        if (heads.length > 1 && rel !== undefined) out.push(rel);
        out.push(...table(['layer', 'used', 'never used'], rows), '');
        count += rows.length;
    });
    return [...out, ...(always.length ? [`always-on: ${always.join(', ')}`] : []), ...(caveat ? [caveat] : []), ...under, ...advisory, ...total(count)];
}

// The newest `Captured:` stamp of a doc (a doc that stamps per entry has several), else its `As of:` line, else its coverage bar.
function capturedOf(text: string, mode: Exclude<CapturedFrom, 'dir'>): string
{
    const bar = mode === 'bar' ? /bar (\d+%)/.exec(text)?.[1] : undefined;
    if (bar) return `(bar ${bar})`;
    const stamps = [...text.matchAll(/^Captured:[ \t]*(.+?)[ \t]*$/gm)].map((m) => m[1] as string);
    if (stamps.length) return [...stamps].sort((a, b) => ((/\d{4}-\d{2}-\d{2}/.exec(a)?.[0] ?? '') < (/\d{4}-\d{2}-\d{2}/.exec(b)?.[0] ?? '') ? -1 : 1)).pop() as string;
    const asOf = /^As of:[ \t]*(.+?)[ \t]*$/m.exec(text)?.[1];
    return asOf ? `as of ${asOf}` : '-';
}

// 8 generated docs & data: the fixed capture rows under the docs root, the seat handoff notes, and the tool order the next session start is told.
export function docs(ctx: Ctx): string[]
{
    const root = path.resolve(ctx.root, resolveDocsRoot(ctx.root));
    const rows: string[][] = DOCS.map(({ file, captured }) =>
    {
        const at = path.join(root, file);
        if (captured === 'dir')
        {
            const files = sortedNamesIn(at).filter((n) => n.endsWith('.md')).map((n) => path.join(at, n));
            if (files.length === 0) return [file, 'no', '-', '-'];
            return [file, 'yes', `${files.length} prompt files`, dateOf(Math.max(...files.map(modifiedAt)))];
        }
        const text = read(at);
        return text === null ? [file, 'no', '-', '-'] : [file, 'yes', capturedOf(text, captured), dateOf(modifiedAt(at))];
    });
    const left = ctx.go([path.join(ctx.root, '.claude', 'hooks', 'handoff.js'), 'left']);
    // A failed `left` (exit 1: no engine here) prints no row.
    if (left.why) rows.push([HANDOFF_ROW, 'unknown', `unavailable - ${left.why}`, '-']);
    else if (left.status === 0)
    {
        const n = Number.parseInt(firstLine(left.out), 10);
        rows.push([HANDOFF_ROW, n > 0 ? 'yes' : 'no', `${Number.isFinite(n) ? n : 0} notes`, '-']);
    }
    const stale = exists(path.join(root, 'architecture', 'BRANCH-DELTA.md')) ? ['note: architecture/BRANCH-DELTA.md is left over from an older capture - kept, never deleted'] : [];
    const tools = ['order', 'modes'].map((verb) => ctx.must(ctx.script('stack/skills/capture-preferences/scripts/tools.js', verb, '--project', '.')).replace(/\s+$/, ''));
    return [...table(['artifact', 'present', 'captured', 'file updated'], rows), ...stale, '', '```', ...tools, '```', ...total(rows.length)];
}
