// Validate's per-layer reconcile table: the audit outputs of step 2 in, the table the walk pastes out. Pure - no file, no process.
import {
    AUDIT_LINE, CATEGORY_LAYER, CLAUDE_HUD, CLAUDE_HUD_ADVISORY, DISABLED_REASON, HEADER_CELLS, HOOK_FILE_EXTENSION, LAYER_CATEGORY, MIGRATION_FIELD, MIGRATION_HEAD,
    MIGRATION_PATH, MIGRATION_PATH_LAYER, NOT_INSTALLED_TAIL, OWN_COPY_KIND, STATE, TRUNCATION_NOTE, UNWIRE_MATCHER_SUFFIX,
} from './reconcile-constants.mts';
import type { AuditLine, MigrationEntry, ReconcileInput, ReconcileLayer, ReconcileRow, RowState } from './reconcile-types.mts';

const linesOf = (text: string): string[] => text.split(/\r?\n/);
const isLayerCategory = (word: string): word is keyof typeof CATEGORY_LAYER => Object.hasOwn(CATEGORY_LAYER, word);

/** The audit lines of one kind (`redundant`, `missing`, `evidence-missing`, `no-evidence`) that belong to `layer`, with the line's own text for a verbatim paste. */
function auditLines(text: string, layer: ReconcileLayer): { kind: string; line: string; parsed: AuditLine }[]
{
    const out: { kind: string; line: string; parsed: AuditLine }[] = [];
    for (const line of linesOf(text))
    {
        const m = AUDIT_LINE.exec(line);
        if (!m || !isLayerCategory(m[2] as string) || CATEGORY_LAYER[m[2] as keyof typeof CATEGORY_LAYER] !== layer) continue;
        out.push({ kind: m[1] as string, line, parsed: { category: m[2] as string, name: m[3] as string, reason: m[4] as string } });
    }
    return out;
}

/** The fired entries of the preflight's output: a `migration:` line and the indented `why:` / `remove:` / `unwire:` lines under it. */
function migrationEntries(text: string): MigrationEntry[]
{
    const entries: MigrationEntry[] = [];
    let current: MigrationEntry | null = null;
    for (const line of linesOf(text))
    {
        if (MIGRATION_HEAD.test(line)) { current = { why: '', remove: [], unwire: '' }; entries.push(current); continue; }
        const field = MIGRATION_FIELD.exec(line);
        if (!current || !field) { if (!/^\s/.test(line)) current = null; continue; }
        if (field[1] === 'why') current.why = field[2] as string;
        else if (field[1] === 'remove') current.remove = (field[2] as string).split(',').map((p) => p.trim()).filter(Boolean);
        else current.unwire = field[2] as string;
    }
    return entries;
}

/** The layer and name a fired entry's file or wiring belongs to; an entry that acts on the settings `env` alone has none. */
function migrationTarget(entry: MigrationEntry): { layer: ReconcileLayer; name: string } | null
{
    for (const file of entry.remove)
    {
        const m = MIGRATION_PATH.exec(file);
        if (m) return { layer: MIGRATION_PATH_LAYER[m[1] as keyof typeof MIGRATION_PATH_LAYER], name: m[2] as string };
    }
    if (entry.unwire) return { layer: 'hooks', name: entry.unwire.replace(UNWIRE_MATCHER_SUFFIX, '').replace(HOOK_FILE_EXTENSION, '') };
    return null;
}

/** The names the read-back's `plugins_disabled` holds: a bare name or an object with a `name`. */
export function disabledNames(installed: unknown): string[]
{
    const list = typeof installed === 'object' && installed !== null && 'plugins_disabled' in installed ? (installed as { plugins_disabled: unknown }).plugins_disabled : [];
    if (!Array.isArray(list)) return [];
    return list.map((e: unknown) => (typeof e === 'object' && e !== null && 'name' in e ? (e as { name: unknown }).name : e)).filter((n) => n !== null && n !== undefined && n !== '').map(String);
}

/** The names of one layer's kind in the read-back's `own_copies` (`{ kind, name }` rows); a layer that cannot hold an own copy has none. */
export function ownCopyNames(installed: unknown, layer: ReconcileLayer): string[]
{
    if (!Object.hasOwn(OWN_COPY_KIND, layer)) return [];
    const kind = OWN_COPY_KIND[layer as keyof typeof OWN_COPY_KIND];
    const list = typeof installed === 'object' && installed !== null && 'own_copies' in installed ? (installed as { own_copies: unknown }).own_copies : [];
    if (!Array.isArray(list)) return [];
    return list.flatMap((e: unknown): string[] =>
    {
        if (typeof e !== 'object' || e === null) return [];
        const { kind: rowKind, name } = e as { kind?: unknown; name?: unknown };
        return rowKind === kind && typeof name === 'string' && name !== '' ? [name] : [];
    });
}

/** A MISSING row of the agents or skills layer whose name the user's own copy holds reads `MISSING (yours)`; any other stays MISSING. */
const mineOrMissing = (layer: ReconcileLayer, name: string, input: ReconcileInput): RowState =>
    (Object.hasOwn(OWN_COPY_KIND, layer) && input.ownCopies.includes(name) ? STATE.yours : STATE.missing);

/** The rows of one layer in the body's order: REDUNDANT (the tool's, then the migrations), MISSING (the closure's, then the evidence's), DISABLED. */
function rowsOf(layer: ReconcileLayer, input: ReconcileInput): { rows: ReconcileRow[]; notes: string[] }
{
    const rows: ReconcileRow[] = [];
    const notes: string[] = [];
    for (const { parsed } of auditLines(input.redundant, layer).filter((l) => l.kind === 'redundant')) rows.push({ name: parsed.name, state: STATE.redundant, reason: parsed.reason });
    for (const entry of migrationEntries(input.migrations))
    {
        const target = migrationTarget(entry);
        if (target && target.layer === layer && !rows.some((r) => r.name === target.name)) rows.push({ name: target.name, state: STATE.redundant, reason: `(migration: ${entry.why})` });
    }
    for (const { parsed } of auditLines(input.missing, layer).filter((l) => l.kind === 'missing'))
    {
        // claude-hud is an optional pick: never a row to add, at most the advisory under the table.
        if (layer === 'plugins' && parsed.name === CLAUDE_HUD) { notes.push(CLAUDE_HUD_ADVISORY); continue; }
        rows.push({ name: parsed.name, state: mineOrMissing(layer, parsed.name, input), reason: parsed.reason.replace(NOT_INSTALLED_TAIL, '') });
    }
    for (const { parsed } of auditLines(input.evidence, layer).filter((l) => l.kind === 'evidence-missing'))
        if (!rows.some((r) => r.name === parsed.name && (r.state === STATE.missing || r.state === STATE.yours))) rows.push({ name: parsed.name, state: mineOrMissing(layer, parsed.name, input), reason: parsed.reason.replace(NOT_INSTALLED_TAIL, '') });
    if (layer === 'plugins') for (const name of input.disabled) rows.push({ name, state: STATE.disabled, reason: DISABLED_REASON });
    return { rows, notes: [...auditLines(input.evidence, layer).filter((l) => l.kind === 'no-evidence').map((l) => l.line), ...notes] };
}

/** The layer's table as `emitTable` lays it out, the `no-evidence:` lines under it, then the counts and `total:` lines. A layer with no row prints `nothing to reconcile`, its notes and `total: 0`. */
export function buildReconcile(layer: ReconcileLayer, input: ReconcileInput): string
{
    const { rows, notes } = rowsOf(layer, input);
    if (rows.length === 0) return [`${layer}: nothing to reconcile`, ...notes, `total: 0 ${layer}`].join('\n') + '\n';
    const cells = rows.map((r, i): [string, string, string, string] => [String(i + 1), r.name, r.state, r.reason]);
    const header: [string, string, string, string] = [HEADER_CELLS.number, LAYER_CATEGORY[layer], HEADER_CELLS.state, HEADER_CELLS.reason];
    const width = (c: 0 | 1 | 2): number => Math.max(header[c].length, ...cells.map((r) => r[c].length));
    const [w0, w1, w2] = [width(0), width(1), width(2)];
    const wReason = Math.max(header[3].length, ...cells.map((r) => r[3].length));
    const line = (r: [string, string, string, string]): string => `${r[0].padStart(w0)} | ${r[1].padEnd(w1)} | ${r[2].padEnd(w2)} | ${r[3]}`;
    const rule = `${'-'.repeat(w0)}-+-${'-'.repeat(w1)}-+-${'-'.repeat(w2)}-+-${'-'.repeat(wReason)}`;
    const count = (state: string): number => rows.filter((r) => r.state === state).length;
    const counts = `counts: ${count(STATE.missing)} MISSING, ${count(STATE.redundant)} REDUNDANT${layer === 'plugins' ? `, ${count(STATE.disabled)} DISABLED` : ''}${count(STATE.yours) > 0 ? `, ${count(STATE.yours)} yours` : ''}`;
    return [line(header), rule, ...cells.map(line), rule, ...notes, counts, `total: ${rows.length} ${layer} - ${TRUNCATION_NOTE}`].join('\n') + '\n';
}
