// The first five areas of `status-tables`, each from status.md step 4's rules for it: skills, agents, rules (with the always-on and
// plugin floors and the library table), hooks and plugins. One function per area; each returns the lines under its banner and
// throws Unavailable where a child it needs fails. Areas 6-8 are in status-tables-report.mts.
import fs from 'node:fs';
import path from 'node:path';
import { readJson } from './install/json-file.mts';
import { MARKER } from './install/native-rules-constants.mts';
import { HOOK_EXCLUDE } from './install/selection.mts';
import * as variables from './install/variables.mts';
import { floorBundle } from './status-tables-floor.mts';
import { Unavailable, frontmatter, ignoredNames, isDir, names, pathsOf, read, stackView, stampList, stampText, table, total, withFrom, type Ctx } from './status-tables-context.mts';

const GENERATED = new Set(['alfred-awareness', 'alfred-architecture']);
// An area with no row shows its banner and `none installed`, never silence (status.md of aa009ed2, section 3: 'an empty area shows the banner + `none installed`').
export const NONE = 'none installed';
const dash = (s: string | undefined): string => (s === undefined || s === '' ? '-' : s);
const lib = (ctx: Ctx, key: string): Set<string> => new Set(stampList(stampText(ctx.root), key).map((s) => s.split('=')[0] as string));
const denyRules = (root: string): string[] => ['settings.json', 'settings.local.json'].flatMap((f) =>
{
    const deny = ((readJson(path.join(root, '.claude', f)) as { permissions?: { deny?: unknown } }).permissions ?? {}).deny;
    return Array.isArray(deny) ? deny.map(String) : [];
});

// 1 skills: what the plugins carry unioned with the library copies on disk; without the core, the disk alone.
export function skills(ctx: Ctx): string[]
{
    const view = ctx.workspace();
    const dir = path.join(ctx.root, '.claude', 'skills');
    const disk = names(dir).filter((n) => isDir(path.join(dir, n)));
    const carried = ctx.carried().skills;
    const copies = lib(ctx, 'library-skills');
    const all = [...new Set([...disk, ...carried])].sort();
    const rows = all.map((n) => [n, copies.has(n) && disk.includes(n) ? 'library' : carried.includes(n) ? 'plugin' : 'user-authored']);
    rows.push(...ignoredNames(view, 'skill', all).map((n) => [n, '-']));
    if (rows.length === 0) return [NONE];
    const t = withFrom(view, ['skill', 'origin'], rows, 'skill');
    return [...table(t.head, t.rows), ...total(rows.length)];
}

// 2 agents: the same union; a library seat is the folder `<name>/<name>.md`, a user's own seat a flat `<name>.md`.
export function agents(ctx: Ctx): string[]
{
    const view = ctx.workspace();
    const dir = path.join(ctx.root, '.claude', 'agents');
    const fileOf = (n: string): string | null => [path.join(dir, n, `${n}.md`), path.join(dir, `${n}.md`)].find((f) => fs.existsSync(f)) ?? null;
    const disk = [...new Set(names(dir).map((f) => f.replace(/\.md$/, '')))].filter((n) => fileOf(n) !== null);
    const carried = ctx.carried().agents;
    const copies = lib(ctx, 'library-agents');
    const denied = denyRules(ctx.root);
    const homes = (ctx.plugins() ?? []).filter((r) => r.enabled && r.market === ctx.core().key && r.installPath !== '');
    const carriedFile = (n: string): string | null => homes.map((r) => path.join(r.installPath, 'agents', `${n}.md`)).find((f) => fs.existsSync(f)) ?? null;
    const all = [...new Set([...disk, ...carried])].sort();
    const rows = all.map((n) =>
    {
        const onDisk = disk.includes(n);
        const isDenied = !onDisk && carried.includes(n) && denied.some((d) => new RegExp(`^Agent\\((?!alfred-code:)[^:)]+:${n}\\)$`).test(d));
        const origin = isDenied ? 'denied' : onDisk ? (copies.has(n) ? 'library' : 'user-authored') : 'plugin';
        const pin = frontmatter(read(fileOf(n) ?? carriedFile(n) ?? ''));
        return [n, origin, dash(pin.model), dash(pin.effort)];
    });
    rows.push(...ignoredNames(view, 'agent', all).map((n) => [n, '-', '-', '-']));
    if (rows.length === 0) return [NONE];
    const t = withFrom(view, ['agent', 'origin', 'model', 'effort'], rows, 'agent');
    return [...table(t.head, t.rows), ...total(rows.length)];
}

// The library table of area 3: library-check's rows, with the lines under it. `library: no library stamp` skips the table.
function libraryTable(ctx: Ctx): string[]
{
    const got = ctx.go(ctx.script('scripts/library-check.js', '--project', '.', '--source', ctx.pluginRoot, '--json'));
    if (got.why) throw new Unavailable(got.why);
    if (/^library: no library stamp/m.test(got.out)) return ['', 'library: no library stamp - the copies are not checked'];
    let data: { version?: string; sourceVersion?: string; rows?: { kind: string; name: string; state: string; mode?: string }[]; invalid?: number; stale?: boolean; blocked?: { skill: string; mode: string; rules: string[] }[]; unrecorded?: string[] };
    try { data = JSON.parse(got.out); }
    catch { throw new Unavailable(`failed - ${got.err.trim().split(/\r?\n/)[0] || 'the library check printed no JSON'}`); }
    const view = ctx.workspace();
    const rows = (data.rows ?? []).map((r) => [r.name, r.kind, r.state, r.kind === 'skill' ? (r.mode ?? 'on') : '-']);
    const t = view.child
        ? { head: ['name', 'from', 'kind', 'state', 'mode'], rows: rows.map((r) => [r[0] as string, view.own.has(`${r[1]} ${r[0]}`) ? 'own' : view.ignored.includes(`${r[1]} ${r[0]}`) ? 'ignored' : 'from root', ...r.slice(1)]) }
        : { head: ['name', 'kind', 'state', 'mode'], rows };
    const under: string[] = [];
    if (data.stale) under.push(`the project copies are from \`${data.version}\`, the stack is \`${data.sourceVersion}\` - /alfred-code:update takes them`);
    if ((data.invalid ?? 0) > 0) under.push(`invalid: ${data.invalid} stamp name(s) are not valid item names - skipped, never read`);
    for (const b of data.blocked ?? []) under.push(`blocked: skill ${b.skill} is '${b.mode}' in skillOverrides, but ${b.rules.map((r) => `${r}.md`).join(', ')} send the model to it`);
    for (const n of data.unrecorded ?? []) under.push(`unrecorded: skill ${n} - an older stack copy the stamp does not record; /alfred-code:update takes it over (the model reads that older text, description included, until it does)`);
    return ['', ...table(t.head, t.rows), ...under, ...total(rows.length)];
}

// 3 rules: the library store and the project's rules folder, one row a name; the floors; then the library table.
export function rules(ctx: Ctx): string[]
{
    const view = ctx.workspace();
    const store = path.join(ctx.root, '.alfred', 'stack', 'rules');
    const native = path.join(ctx.root, '.claude', 'rules');
    const stamped = lib(ctx, 'library-rules');
    const all = [...new Set([...names(store), ...names(native)].filter((f) => f.endsWith('.md')).map((f) => f.slice(0, -3)))].sort();
    const rows = all.map((n) =>
    {
        const text = read(path.join(store, `${n}.md`)) ?? read(path.join(native, `${n}.md`));
        const marked = (read(path.join(native, `${n}.md`)) ?? '').includes(MARKER);
        const ours = stamped.has(n) || fs.existsSync(path.join(store, `${n}.md`)) || marked;
        const globs = pathsOf(text);
        return [n, globs.length ? `paths: ${globs.map((g) => `\`${g}\``).join(', ')}` : 'always-on', GENERATED.has(n) ? 'GENERATED' : ours ? 'stack' : 'user-authored'];
    });
    rows.push(...ignoredNames(view, 'rule', all).map((n) => [n, '-', '-']));
    // No rule row: `none installed` stands in for the rule table alone; the lines, floors, total and library table under it stay (the old body shows them whatever the rule count).
    const t = withFrom(view, ['rule', 'scope', 'origin'], rows, 'rule');
    const pasted = [...view.ruleLines];
    if (view.inWorkspace)
    {
        const out = ctx.must(ctx.script('scripts/session-surface.js', '.'));
        const at = out.split(/\r?\n/).findIndex((l) => l.startsWith('MEMBERS ENTERED'));
        if (at >= 0) pasted.push(...out.split(/\r?\n/).slice(at).filter((l, i, a) => l !== '' || a.slice(i).some((x) => x !== '')));
    }
    return [...(rows.length === 0 ? [NONE] : table(t.head, t.rows)), '', ...pasted, ...floorBundle(ctx), ...total(rows.length), ...libraryTable(ctx)];
}

// 4 hooks: the plugin route lists the release's hook catalog less the off-list; the copy route joins `.claude/hooks/*.js` to the scope file's `hooks` block.
export function hooks(ctx: Ctx): string[]
{
    const view = ctx.workspace();
    const stack = stackView(ctx.root);
    const manifest = readJson(path.join(ctx.pluginRoot, 'meta', 'stack-manifest.json')) as { hooks?: { file: string; matcher?: string; note?: string }[] };
    const catalog = manifest.hooks ?? [];
    const matchers = (file: string): string => dash([...new Set(catalog.filter((h) => h.file === file).map((h) => h.matcher ?? ''))].filter(Boolean).join(', '));
    const off = new Set((stack.ALFRED_CODE_HOOKS_OFF ?? '').split(',').map((s) => s.trim().replace(/\.js$/, '')).filter((s) => s !== '' && !s.includes(':')));
    // The route: the core enabled in the listing and the variable not `false`; with no CLI, the route the stamp recorded.
    const listed = ctx.plugins() !== null;
    const viaPlugin = (listed ? ctx.core().on : /^hooks-route:\s*plugin\s*$/m.test(stampText(ctx.root) ?? '')) && stack.ALFRED_CODE_HOOKS_VIA_PLUGIN !== 'false';
    let rows: string[][];
    if (viaPlugin)
    {
        const shipped = stampList(stampText(ctx.root), 'shipped-hooks');
        rows = shipped.map((n) => [`${n}.js`, off.has(n) ? (n === 'rules-session' || n === 'guard-config-protection' ? 'locked' : 'off (env)') : 'plugin', matchers(`${n}.js`)]);
    }
    else
    {
        const dir = path.join(ctx.root, '.claude', 'hooks');
        const wired = new Map<string, string>();
        const block = (readJson(path.join(ctx.root, '.claude', 'settings.local.json')) as { hooks?: Record<string, { matcher?: string; hooks?: { command?: string }[] }[]> }).hooks ?? {};
        for (const groups of Object.values(block))
            for (const g of Array.isArray(groups) ? groups : [])
                for (const h of g.hooks ?? []) { const m = /\.claude\/hooks\/([\w.-]+\.js)/.exec(h.command ?? ''); if (m && !wired.has(m[1] as string)) wired.set(m[1] as string, g.matcher ?? '-'); }
        const shown = variables.show(ctx.root, { env: ctx.env });
        const gate = (file: string): string | null => /unless (ALFRED_CODE_[A-Z_]+)=1/.exec(catalog.find((h) => h.file === file && /env-gated/.test(h.note ?? ''))?.note ?? '')?.[1] ?? null;
        rows = names(dir).filter((f) => f.endsWith('.js') && !HOOK_EXCLUDE.test(f.slice(0, -3))).map((f) =>
        {
            const at = wired.get(f);
            const key = gate(f);
            const gated = key !== null && String(shown.find((s) => s.key === key)?.value ?? stack[key] ?? '') !== '1';
            return [f, at === undefined ? 'no' : gated ? 'yes (env-gated, off)' : 'yes', at ?? '-'];
        });
    }
    if (rows.length === 0) return [NONE];
    const t = withFrom(view, ['hook', 'wired', 'matcher'], rows, 'hook', (cell) => cell.replace(/\.js$/, ''));
    return [...table(t.head, t.rows), ...total(rows.length)];
}

// 5 plugins: one `claude plugin list --json`; another project's rows left out; unreached and under-floor lines from the installer's own readers.
export function plugins(ctx: Ctx): string[]
{
    const listing = ctx.plugins();
    if (listing === null) return ['plugin CLI unavailable - skipped'];
    const view = ctx.workspace();
    const floor = ctx.must(ctx.script('scripts/install/plugins.js', 'floor', '.'));
    const reach = ctx.must(ctx.script('scripts/install/plugins.js', 'unreached', '.'));
    const lines = (text: string): string[] => text.split(/\r?\n/).filter((l) => l.trim() !== '');
    const health = (r: { errors: string[]; details: string[] }): string => (r.errors.length === 0 && r.details.length === 0 ? 'ok' : r.details.length ? r.details.join(', ') : r.errors.join(', '));
    const under = lines(floor).filter((l) => l.startsWith('!! '));
    const rows = listing.map((r) =>
    {
        const hit = under.find((l) => l.startsWith(`!! ${r.id} ${r.version} is under its safe floor`));
        const at = hit ? /safe floor (\d+\.\d+\.\d+)/.exec(hit)?.[1] : undefined;
        return [r.id, r.version, dash(r.scope), r.enabled ? 'yes' : 'no', at ? `!! under safe floor ${at}` : health(r)];
    });
    const notes: string[] = [];
    for (const l of lines(reach))
    {
        const [head = '', file = ''] = l.split('\t');
        if (head.startsWith('unreached: ') && head !== 'unreached: none' && head !== 'unreached: unknown') rows.push([head.slice('unreached: '.length), '-', '-', `yes (${file})`, 'not installed for this project']);
        else if (head === 'unreached: unknown' || l.startsWith('unreached: unknown')) notes.push(l);
    }
    for (const l of lines(floor)) if (l.startsWith('!! ') || (l.startsWith('floor: ') && l !== 'floor: none')) notes.push(l);
    if (rows.length === 0 && notes.length === 0) return [NONE];
    const t = withFrom(view, ['plugin', 'version', 'scope', 'enabled', 'health'], rows, 'plugin', (cell) => cell.split('@')[0] as string);
    return [...table(t.head, t.rows), ...notes, ...total(rows.length)];
}
