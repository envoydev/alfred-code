// layout-effects.mts - what layout-command.mts reads and writes: git's blobs and hunks, the working tree, the index, the saved copies and the
// files that say the project formats whole files.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { Refusal } from './receipt-args.mts';
import { holdsCustomProperty, kindOf, layoutOnly, readable } from './layout-edit-compare.mts';
import type { Ctx } from './receipt-types.mts';

const JUDGED_MAX_BYTES = 200 * 1024;
const REGULAR = new Set(['100644', '100755']);
const WITHHELD = new Set(['json', 'jsonc']);

function git(ctx: Ctx, args: string[], input?: string): Buffer
{
    return execFileSync('git', ['-c', 'core.quotePath=false', '--literal-pathspecs', ...args], { cwd: ctx.top, stdio: ['pipe', 'pipe', 'pipe'], maxBuffer: 1 << 27, windowsHide: true, ...(input === undefined ? {} : { input }) });
}
const lines = (text: string): string[] => text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
// A blob or a file as text, or null where it is no text this can rewrite byte for byte.
function textOf(bytes: Buffer): string | null
{
    if (bytes.length > JUDGED_MAX_BYTES || bytes.includes(0)) return null;
    const text = bytes.toString('utf8');
    return Buffer.from(text, 'utf8').equals(bytes) ? text : null;
}
const real = (p: string): string => { try { return fs.realpathSync.native(p); } catch { return p; } };

// A named path as git names it, from the top. A path outside the repository is refused.
function relOf(ctx: Ctx, named: string): string
{
    const abs = path.resolve(real(process.cwd()), named);
    const rel = path.relative(ctx.top, path.join(real(path.dirname(abs)), path.basename(abs)));
    if (rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) throw new Refusal(`${named} is outside the repository`);
    return rel.split(path.sep).join('/') || '.';
}

// The files `git diff --raw` calls modified, as regular files on both sides: a new, deleted, renamed or linked file is never judged.
function modified(ctx: Ctx, args: string[]): string[]
{
    const fields = git(ctx, ['diff', '--raw', '-z', '--no-renames', ...args]).toString('utf8').split('\0');
    const out: string[] = [];
    for (let i = 0; i + 1 < fields.length; i += 2)
    {
        const [from = '', to = '', , , status = ''] = (fields[i] ?? '').replace(/^:/, '').split(' ');
        if (status === 'M' && REGULAR.has(from) && REGULAR.has(to)) out.push(fields[i + 1] ?? '');
    }
    return out;
}

interface Hunk { oldAt: number; oldCount: number; newAt: number; newCount: number }
function hunksOf(ctx: Ctx, args: string[], file: string): Hunk[]
{
    const diff = git(ctx, ['diff', '-U0', '--no-color', '--no-ext-diff', '--no-textconv', '--no-renames', ...args, '--', file]).toString('utf8');
    return [...diff.matchAll(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/gm)].map((m) =>
    {
        const oldCount = m[2] === undefined ? 1 : Number(m[2]);
        const newCount = m[4] === undefined ? 1 : Number(m[4]);
        // a side with no line names the line BEFORE the place
        return { oldAt: oldCount ? Number(m[1]) - 1 : Number(m[1]), oldCount, newAt: newCount ? Number(m[3]) - 1 : Number(m[3]), newCount };
    });
}

// A directive speaks of its own line or the next, so a line under or beside one stays as it is.
const DIRECTIVE_RE = /@ts-expect-error|@ts-ignore|eslint-disable|prettier-ignore|biome-ignore|#pragma|\/\/go:|\/\/\s*nolint/;
// A .js file that holds markup is judged as a .jsx one: its lines may be the text of an element.
const PLAIN_JS_RE = /\.[mc]?js$/i;
const MARKUP_RE = /<\/|\/>/;

// The layout-only hunks between HEAD's text and the other side: each one alone as a fragment, and again inside the whole file, which
// knows whether its lines sit in a string or a comment.
function layoutHunks(file: string, head: string, side: string, hunks: Hunk[]): Hunk[]
{
    const oldLines = lines(head);
    const newLines = lines(side);
    const asMarkup = PLAIN_JS_RE.test(file) && (MARKUP_RE.test(head) || MARKUP_RE.test(side));
    return hunks.filter((h) =>
    {
        const near = [...oldLines.slice(Math.max(h.oldAt - 1, 0), h.oldAt + h.oldCount), ...newLines.slice(Math.max(h.newAt - 1, 0), h.newAt + h.newCount)];
        if (near.some((line) => DIRECTIVE_RE.test(line))) return false;
        const before = oldLines.slice(h.oldAt, h.oldAt + h.oldCount).join('');
        const after = newLines.slice(h.newAt, h.newAt + h.newCount).join('');
        const applied = [...oldLines.slice(0, h.oldAt), ...newLines.slice(h.newAt, h.newAt + h.newCount), ...oldLines.slice(h.oldAt + h.oldCount)].join('');
        return layoutOnly(before, after, file, { edgesSeen: true, asMarkup }) && layoutOnly(head, applied, file, { whole: true });
    });
}

// The other side with those hunks put back to HEAD's own lines, each with its ending; null where that would not keep its tokens.
function putBack(file: string, head: string, side: string, hunks: Hunk[]): string | null
{
    const oldLines = lines(head);
    const out = lines(side);
    for (const h of [...hunks].sort((a, b) => b.newAt - a.newAt))
    {
        const block = oldLines.slice(h.oldAt, h.oldAt + h.oldCount);
        const last = block.at(-1);
        // HEAD's last line had no ending, and lines follow it now
        if (last !== undefined && !last.endsWith('\n') && h.newAt + h.newCount < out.length) block[block.length - 1] = `${last}${side.includes('\r\n') ? '\r\n' : '\n'}`;
        out.splice(h.newAt, h.newCount, ...block);
    }
    const result = out.join('');
    return layoutOnly(side, result, file, { whole: true }) ? result : null;
}

interface Side { file: string; index: boolean; head: string; text: string; bytes: Buffer; hunks: Hunk[] }
// One file's side against HEAD - the working tree, or the index - with its layout-only hunks; null where it has none or is not judged. A file
// that cannot be read whole, or breaks the comparison, is added to `unjudged`.
function judge(ctx: Ctx, file: string, index: boolean, unjudged: Set<string>): Side | null
{
    if (!kindOf(file)) return null;
    if (!index && !fs.lstatSync(path.join(ctx.top, file)).isFile()) return null;
    const bytes = index ? git(ctx, ['cat-file', 'blob', `:${file}`]) : fs.readFileSync(path.join(ctx.top, file));
    const text = textOf(bytes);
    // the working tree is compared with HEAD as a checkout writes it, line endings included
    const head = textOf(git(ctx, ['cat-file', index ? 'blob' : '--filters', `HEAD:${file}`]));
    if (text === null || head === null) return null;
    const found = hunksOf(ctx, index ? ['--cached', 'HEAD'] : ['HEAD'], file);
    try
    {
        if (holdsCustomProperty(head, file) || holdsCustomProperty(text, file))
        {
            unjudged.add(`${file} - it holds a CSS custom property, whose spaces are text`);
            return null;
        }
        if (readable(head, file) && readable(text, file))
        {
            const hunks = layoutHunks(file, head, text, found);
            return hunks.length ? { file, index, head, text, bytes, hunks } : null;
        }
    }
    catch { /* named below */ }
    unjudged.add(file);
    return null;
}

const hasHead = (ctx: Ctx): boolean => { try { git(ctx, ['rev-parse', '--verify', '-q', 'HEAD']); return true; } catch { return false; } };

export interface Found { file: string; line: number; shown: string }
// The layout-only hunks of the commit set: the changes under `paths` from the working tree, the rest of the index from the index.
export function findChecks(ctx: Ctx, paths: string[], unjudged: Set<string> = new Set()): Found[]
{
    if (!hasHead(ctx)) return [];
    const rels = paths.map((p) => relOf(ctx, p));
    const staged = modified(ctx, ['--cached', 'HEAD']);
    const tree = rels.length ? modified(ctx, ['HEAD', '--', ...rels]) : staged.length ? [] : modified(ctx, ['HEAD']);
    const sides = [...tree.map((f) => judge(ctx, f, false, unjudged)), ...staged.filter((f) => !tree.includes(f)).map((f) => judge(ctx, f, true, unjudged))];
    return sides.filter((s): s is Side => s !== null).sort((a, b) => a.file.localeCompare(b.file)).flatMap((side) =>
    {
        const oldLines = lines(side.head);
        const newLines = lines(side.text);
        const marked = (mark: string, block: string[]): string => block.map((l) => `${mark}${l.replace(/\r?\n$/, '')}\n`).join('');
        return side.hunks.map((h) => ({ file: side.file, line: h.newAt + 1,
            // a JSON file can hold a credential: its text is never printed
            shown: WITHHELD.has(kindOf(side.file) ?? '') ? `  (${h.oldCount} lines at HEAD, ${h.newCount} now - text withheld)\n`
                : marked('-', oldLines.slice(h.oldAt, h.oldAt + h.oldCount)) + marked('+', newLines.slice(h.newAt, h.newAt + h.newCount)) }));
    });
}

// Git's marks of an operation that is still open, each in this worktree's own git folder.
const OPEN_MARKS = ['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'rebase-merge', 'rebase-apply'];
// A file restored in the middle of one of these would change what the finished commit holds.
function refuseOpenOperation(ctx: Ctx): void
{
    const marks = git(ctx, ['rev-parse', ...OPEN_MARKS.flatMap((m) => ['--git-path', m])]).toString('utf8').split('\n');
    const there = (mark: string): boolean => fs.existsSync(path.resolve(ctx.top, mark));
    // `merge --squash` leaves only SQUASH_MSG. Git keeps it after `restore --staged` too, so it counts only while something is staged.
    const squash = there(git(ctx, ['rev-parse', '--git-path', 'SQUASH_MSG']).toString('utf8').trim()) && hasHead(ctx) && git(ctx, ['diff', '--cached', '--raw', 'HEAD']).length > 0;
    const open = OPEN_MARKS.find((_, i) => there(marks[i] ?? '')) ?? (squash ? 'SQUASH_MSG' : undefined);
    if (open) throw new Refusal(`a merge, cherry-pick, revert or rebase is in progress (${open}) - finish or abort it first; nothing written`);
}

export interface Plan { file: string; index: boolean; before: Buffer; after: string }
// What restore would write, for the files named: the working tree of each, and the index of each that is staged.
export function planRestore(ctx: Ctx, paths: string[], unjudged: Set<string> = new Set()): Plan[]
{
    const rels = paths.map((p) =>
    {
        const rel = relOf(ctx, p);
        let stat: fs.Stats | null = null;
        try { stat = fs.lstatSync(path.join(ctx.top, rel)); } catch { /* a file that is not there has no hunk */ }
        if (stat?.isDirectory()) throw new Refusal(`${p} is a folder - restore takes files, named one by one`);
        return rel;
    });
    refuseOpenOperation(ctx);
    if (!hasHead(ctx)) return [];
    const staged = new Set(modified(ctx, ['--cached', 'HEAD']));
    const changed = new Set(modified(ctx, ['HEAD', '--', ...rels]));
    const plans: Plan[] = [];
    for (const rel of new Set(rels))
    {
        for (const index of [false, true])
        {
            if (!(index ? staged : changed).has(rel)) continue;
            const side = judge(ctx, rel, index, unjudged);
            const after = side ? putBack(rel, side.head, side.text, side.hunks) : null;
            if (side && after !== null) plans.push({ file: rel, index, before: side.bytes, after });
        }
    }
    return plans;
}

// ---- the saved copies

const savedParent = (ctx: Ctx): string => path.join(path.dirname(ctx.approvalsAbs), 'layout');
const KEPT_MS = 30 * 86_400_000;

// Removes this script's own folders of copies past 30 days, told by the time in their names; nothing else in that folder.
export function sweepSaved(ctx: Ctx): void
{
    const parent = savedParent(ctx);
    let entries: fs.Dirent[] = [];
    try { entries = fs.readdirSync(parent, { withFileTypes: true }); } catch { return; }
    for (const entry of entries)
    {
        const at = /^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)-\d+$/.exec(entry.name);
        if (!at || !entry.isDirectory()) continue;
        const [, y, mo, d, h, mi, s] = at.map(Number) as number[];
        if (Date.now() - Date.UTC(y as number, (mo as number) - 1, d, h, mi, s) <= KEPT_MS) continue;
        try { fs.rmSync(path.join(parent, entry.name), { recursive: true, force: true }); } catch { /* the next run tries again */ }
    }
}

// A new folder for this run's copies: <data root>/state/layout/<time>-<n>/.
function savedDir(ctx: Ctx): string
{
    const parent = savedParent(ctx);
    fs.mkdirSync(parent, { recursive: true });
    const stamp = new Date().toISOString().replace(/[-:]/g, '').slice(0, 15);
    for (let n = 1; ; n++)
    {
        const dir = path.join(parent, `${stamp}-${n}`);
        try { fs.mkdirSync(dir); return dir; }
        catch (e) { if ((e as NodeJS.ErrnoException).code !== 'EEXIST' || n > 999) throw new Refusal(`no folder for the saved copies under ${parent} - nothing written`); }
    }
}

// What the file holds now: its bytes in the working tree, or the index's.
function now(ctx: Ctx, plan: Plan): Buffer | null
{
    try { return plan.index ? git(ctx, ['cat-file', 'blob', `:${plan.file}`]) : fs.readFileSync(path.join(ctx.top, plan.file)); }
    catch { return null; }
}

function writePlan(ctx: Ctx, plan: Plan): void
{
    if (!plan.index) { fs.writeFileSync(path.join(ctx.top, plan.file), plan.after); return; }
    const mode = git(ctx, ['ls-files', '-s', '--', plan.file]).toString('utf8').split(' ')[0] ?? '';
    const blob = git(ctx, ['hash-object', '-w', '--stdin', '--no-filters'], plan.after).toString('utf8').trim();
    git(ctx, ['update-index', '--cacheinfo', `${mode},${blob},${plan.file}`]);
}

// Why a write failed, in one line: git's own where git said one.
const reasonOf = (e: unknown): string => (String((e as { stderr?: Buffer }).stderr ?? '').trim() || (e as Error).message).split('\n')[0] ?? '';

export interface Outcome { written: { file: string; sides: string }[]; skipped: string[]; failed: { file: string; side: string; reason: string }[] }
// Writes each plan whose file is as it was read. `announce` gets the folder of the copies before the first write; a write that fails is
// reported and the others go on.
export function applyRestore(ctx: Ctx, plans: Plan[], announce: (saved: string) => void = () => {}): Outcome
{
    const outcome: Outcome = { written: [], skipped: [], failed: [] };
    if (!plans.length) return outcome;
    let saved = '';
    // every copy first: a copy that cannot be written stops the run before any file is touched
    try
    {
        saved = savedDir(ctx);
        for (const plan of plans)
        {
            const to = path.join(saved, `${plan.file}${plan.index ? '.index' : ''}`);
            fs.mkdirSync(path.dirname(to), { recursive: true });
            fs.writeFileSync(to, plan.before);
        }
    }
    catch (e)
    {
        if (e instanceof Refusal) throw e;
        throw new Refusal(`the copies cannot be saved: ${reasonOf(e)} - nothing written`);
    }
    announce(saved);
    const written = new Map<string, string[]>();
    const skipped = new Set<string>();
    for (const plan of plans)
    {
        const side = plan.index ? 'index' : 'tree';
        if (skipped.has(plan.file) || !now(ctx, plan)?.equals(plan.before)) { skipped.add(plan.file); continue; }
        try { writePlan(ctx, plan); }
        catch (e) { outcome.failed.push({ file: plan.file, side, reason: reasonOf(e) }); continue; }
        written.set(plan.file, [...(written.get(plan.file) ?? []), side]);
    }
    outcome.written = [...written].map(([file, sides]) => ({ file, sides: sides.join(' and ') }));
    outcome.skipped = [...skipped];
    return outcome;
}

// ---- the project's own gate

// A formatter check, as CI or a package script runs one.
const CHECK_RE = new RegExp([
    String.raw`\b(?:format:check|format-check|fmt:check|check:format|check-format|prettier:check|lint:format)\b`,
    String.raw`\b(?:npm|pnpm|yarn|bun)(?: run)? (?:format|fmt)\b`,
    String.raw`\bprettier\b[^\n&|;]*?\s(?:--check|--list-different|-c|-l)\b`,
    String.raw`\bbiome\s+(?:ci|check|format)\b`,
    String.raw`\bdprint\s+check\b`,
    String.raw`\bdotnet\s+format\b`,
    String.raw`\bcsharpier\b[^\n&|;]*?(?:\s|--)check\b`,
    String.raw`\bspotless(?::?check|Check)\b`,
    String.raw`\bgoogle-java-format\b`,
    String.raw`\b(?:gofmt|goimports)\b[^\n&|;)]*?\s-[ld]\b`,
    String.raw`\blint-staged\b`,
    String.raw`\bpre-commit(?: run\b|\/action)`,
].join('|'));
// A formatter at all: with a diff that fails on a change it is a check, and in a commit hook it rewrites whole files.
const FORMATTER = String.raw`\b(?:prettier|biome|dprint|csharpier|spotless\w*|google-java-format|gofmt|goimports|lint-staged|dotnet\s+format)\b`;
const WRITER_RE = new RegExp(FORMATTER);
const DIFF_FAILS_RE = /\bgit\s+(?:diff\b[^\n]*--exit-code|status\s+--porcelain)/;
const HOOK_RE = new RegExp(`${CHECK_RE.source}|${FORMATTER}|\\b(?:eslint|stylelint)\\b[^\\n&|;]*--fix\\b`);
// Files whose presence says a whole-file formatter runs at commit, and commit hooks read for what they run. A commit-msg hook judges a message.
const HOOK_CONFIGS = ['.pre-commit-config.yaml', '.lintstagedrc', '.lintstagedrc.json', '.lintstagedrc.yaml', '.lintstagedrc.yml', '.lintstagedrc.js',
    '.lintstagedrc.mjs', '.lintstagedrc.cjs', 'lint-staged.config.js', 'lint-staged.config.mjs', 'lint-staged.config.cjs'];
const GIT_HOOKS = ['pre-commit', 'pre-merge-commit', 'pre-push'];
const HOOK_FILES = [...GIT_HOOKS.map((n) => `.husky/${n}`), 'lefthook.yml', 'lefthook.yaml'];
const CI_FILES = ['.gitlab-ci.yml', 'azure-pipelines.yml', 'bitbucket-pipelines.yml', '.circleci/config.yml', 'Jenkinsfile'];
const PACKAGE_KEYS = ['lint-staged', 'husky', 'simple-git-hooks'];

const readText = (file: string): string => { try { return fs.readFileSync(file, 'utf8'); } catch { return ''; } };
// A script, a workflow or a hook without its comments: a formatter named in one runs nothing.
// A line that ends in a backslash is read with the next one, as a shell reads it.
const uncommented = (text: string): string => text.replace(/(^|\s)#.*$/gm, '$1').replace(/^[ \t]*\/\/.*$/gm, '').replace(/\\\r?\n/g, ' ');
const checks = (text: string): boolean => CHECK_RE.test(text) || (WRITER_RE.test(text) && DIFF_FAILS_RE.test(text));

// The workflows and the composite actions under .github, and the other CI files.
function ciFiles(ctx: Ctx): string[]
{
    const out: string[] = [];
    const walk = (dir: string, depth: number, wanted: RegExp): void =>
    {
        let entries: fs.Dirent[] = [];
        try { entries = fs.readdirSync(path.join(ctx.top, dir), { withFileTypes: true }); } catch { return; }
        for (const entry of entries)
        {
            if (entry.isDirectory()) { if (depth > 0) walk(`${dir}/${entry.name}`, depth - 1, wanted); }
            else if (wanted.test(entry.name)) out.push(`${dir}/${entry.name}`);
        }
    };
    walk('.github/workflows', 0, /\.ya?ml$/);
    walk('.github/actions', 4, /^action\.ya?ml$/);
    return [...out, ...CI_FILES];
}

// The file that proves the project formats or checks whole files, as the user would name it, else null. The named files' own folders are
// read up to the top, so a package of a monorepo counts. A script is read as written, never resolved.
export function formatProof(ctx: Ctx, paths: string[]): string | null
{
    const dirs = new Set(['']);
    for (const p of paths) for (let d = path.posix.dirname(relOf(ctx, p)); d !== '.' && d !== '/'; d = path.posix.dirname(d)) dirs.add(d);
    const at = (rel: string): string => path.join(ctx.top, rel);
    // the package scripts by name, and whether any of them names a formatter: a hook that runs one may run it
    const names: string[] = [];
    let writes = false;
    for (const dir of dirs)
    {
        const under = (name: string): string => (dir ? `${dir}/${name}` : name);
        const found = HOOK_CONFIGS.map(under).find((rel) => fs.existsSync(at(rel))) ?? HOOK_FILES.map(under).find((rel) => HOOK_RE.test(uncommented(readText(at(rel)))));
        if (found) return found;
        let manifest: Record<string, unknown> = {};
        try { manifest = JSON.parse(readText(at(under('package.json')))) || {}; } catch { /* absent or unreadable */ }
        const scripts = Object.values((manifest.scripts ?? {}) as Record<string, unknown>).map(String).join('\n');
        if (PACKAGE_KEYS.some((key) => Object.hasOwn(manifest, key)) || checks(scripts)) return under('package.json');
        names.push(...Object.keys((manifest.scripts ?? {}) as Record<string, unknown>));
        writes ||= HOOK_RE.test(scripts);
    }
    const ran = ciFiles(ctx).find((rel) => checks(uncommented(readText(at(rel)))));
    if (ran) return ran;
    let hooks = '';
    // core.hooksPath is honoured by --git-path
    try { hooks = git(ctx, ['rev-parse', '--git-path', 'hooks']).toString('utf8').trim(); } catch { return null; }
    const gitHooks = GIT_HOOKS.map((n) => path.resolve(ctx.top, hooks, n));
    const runs = (text: string): boolean => names.some((name) => new RegExp(`\\b(?:npm|pnpm|yarn|bun)\\s+(?:run(?:-script)?\\s+)?${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w:.-])`).test(text));
    const gates = (file: string): boolean => { const text = uncommented(readText(file)); return HOOK_RE.test(text) || (writes && runs(text)); };
    const hook = [...[...dirs].flatMap((dir) => HOOK_FILES.map((rel) => at(dir ? `${dir}/${rel}` : rel))), ...gitHooks].find(gates);
    return hook ? path.relative(ctx.top, hook).split(path.sep).join('/') : null;
}
