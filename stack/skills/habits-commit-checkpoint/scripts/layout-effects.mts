// layout-effects.mts - what layout-command.mts reads and writes: git's blobs and hunks, the working tree, the index, the saved copies and the
// files that say the project formats whole files.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { Refusal } from './receipt-args.mts';
import { kindOf, layoutOnly } from './layout-edit-compare.mts';
import type { Ctx } from './receipt-types.mts';

const JUDGED_MAX_BYTES = 200 * 1024;
const REGULAR = new Set(['100644', '100755']);
const WITHHELD = new Set(['json', 'jsonc']);

function git(ctx: Ctx, args: string[], input?: string): Buffer
{
    return execFileSync('git', ['-c', 'core.quotePath=false', '--literal-pathspecs', ...args], { cwd: ctx.top, stdio: ['pipe', 'pipe', 'ignore'], maxBuffer: 1 << 27, windowsHide: true, ...(input === undefined ? {} : { input }) });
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

// The layout-only hunks between HEAD's text and the other side: each one alone as a fragment, and again inside the whole file, which
// knows whether its lines sit in a string or a comment.
function layoutHunks(file: string, head: string, side: string, hunks: Hunk[]): Hunk[]
{
    const oldLines = lines(head);
    const newLines = lines(side);
    return hunks.filter((h) =>
    {
        const before = oldLines.slice(h.oldAt, h.oldAt + h.oldCount).join('');
        const after = newLines.slice(h.newAt, h.newAt + h.newCount).join('');
        const applied = [...oldLines.slice(0, h.oldAt), ...newLines.slice(h.newAt, h.newAt + h.newCount), ...oldLines.slice(h.oldAt + h.oldCount)].join('');
        return layoutOnly(before, after, file) && layoutOnly(head, applied, file, { whole: true });
    });
}

// The other side with those hunks put back to HEAD's lines, in the line endings the side uses; null where that would not keep its tokens.
function putBack(file: string, head: string, side: string, hunks: Hunk[]): string | null
{
    const oldLines = lines(head);
    const out = lines(side);
    const crlf = side.includes('\r\n');
    for (const h of [...hunks].sort((a, b) => b.newAt - a.newAt))
    {
        const block = oldLines.slice(h.oldAt, h.oldAt + h.oldCount).map((l) => (crlf ? l.replace(/\r?\n$/, '\r\n') : l.replace(/\r\n$/, '\n')));
        const last = block.at(-1);
        if (last !== undefined && !last.endsWith('\n') && h.newAt + h.newCount < out.length) block[block.length - 1] = `${last}${crlf ? '\r\n' : '\n'}`;
        out.splice(h.newAt, h.newCount, ...block);
    }
    const result = out.join('');
    return layoutOnly(side, result, file, { whole: true }) ? result : null;
}

interface Side { file: string; index: boolean; head: string; text: string; bytes: Buffer; hunks: Hunk[] }
// One file's side against HEAD - the working tree, or the index - with its layout-only hunks; null where it has none or is not judged.
function judge(ctx: Ctx, file: string, index: boolean): Side | null
{
    if (!kindOf(file)) return null;
    if (!index && !fs.lstatSync(path.join(ctx.top, file)).isFile()) return null;
    const bytes = index ? git(ctx, ['cat-file', 'blob', `:${file}`]) : fs.readFileSync(path.join(ctx.top, file));
    const text = textOf(bytes);
    const head = textOf(git(ctx, ['cat-file', 'blob', `HEAD:${file}`]));
    if (text === null || head === null) return null;
    const hunks = layoutHunks(file, head, text, hunksOf(ctx, index ? ['--cached', 'HEAD'] : ['HEAD'], file));
    return hunks.length ? { file, index, head, text, bytes, hunks } : null;
}

const hasHead = (ctx: Ctx): boolean => { try { git(ctx, ['rev-parse', '--verify', '-q', 'HEAD']); return true; } catch { return false; } };

export interface Found { file: string; line: number; shown: string }
// The layout-only hunks of the commit set: the changes under `paths` from the working tree, the rest of the index from the index.
export function findChecks(ctx: Ctx, paths: string[]): Found[]
{
    if (!hasHead(ctx)) return [];
    const rels = paths.map((p) => relOf(ctx, p));
    const staged = modified(ctx, ['--cached', 'HEAD']);
    const tree = rels.length ? modified(ctx, ['HEAD', '--', ...rels]) : staged.length ? [] : modified(ctx, ['HEAD']);
    const sides = [...tree.map((f) => judge(ctx, f, false)), ...staged.filter((f) => !tree.includes(f)).map((f) => judge(ctx, f, true))];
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

export interface Plan { file: string; index: boolean; before: Buffer; after: string }
// What restore would write, for the files named: the working tree of each, and the index of each that is staged.
export function planRestore(ctx: Ctx, paths: string[]): Plan[]
{
    const rels = paths.map((p) =>
    {
        const rel = relOf(ctx, p);
        let stat: fs.Stats | null = null;
        try { stat = fs.lstatSync(path.join(ctx.top, rel)); } catch { /* a file that is not there has no hunk */ }
        if (stat?.isDirectory()) throw new Refusal(`${p} is a folder - restore takes files, named one by one`);
        return rel;
    });
    if (!hasHead(ctx)) return [];
    const staged = new Set(modified(ctx, ['--cached', 'HEAD']));
    const changed = new Set(modified(ctx, ['HEAD', '--', ...rels]));
    const plans: Plan[] = [];
    for (const rel of new Set(rels))
    {
        for (const index of [false, true])
        {
            if (!(index ? staged : changed).has(rel)) continue;
            const side = judge(ctx, rel, index);
            const after = side ? putBack(rel, side.head, side.text, side.hunks) : null;
            if (side && after !== null) plans.push({ file: rel, index, before: side.bytes, after });
        }
    }
    return plans;
}

// A new folder for this run's copies: <data root>/state/layout/<time>-<n>/.
function savedDir(ctx: Ctx): string
{
    const parent = path.join(path.dirname(ctx.approvalsAbs), 'layout');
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

export function applyRestore(ctx: Ctx, plans: Plan[]): { saved: string | null; written: string[]; skipped: string[] }
{
    if (!plans.length) return { saved: null, written: [], skipped: [] };
    const saved = savedDir(ctx);
    // every copy first: a copy that cannot be written stops the run before any file is touched
    for (const plan of plans)
    {
        const to = path.join(saved, `${plan.file}${plan.index ? '.index' : ''}`);
        fs.mkdirSync(path.dirname(to), { recursive: true });
        fs.writeFileSync(to, plan.before);
    }
    const written = new Set<string>();
    const skipped = new Set<string>();
    for (const plan of plans)
    {
        if (skipped.has(plan.file) || !now(ctx, plan)?.equals(plan.before)) { skipped.add(plan.file); continue; }
        if (plan.index)
        {
            const mode = git(ctx, ['ls-files', '-s', '--', plan.file]).toString('utf8').split(' ')[0] ?? '';
            const blob = git(ctx, ['hash-object', '-w', '--stdin', '--no-filters'], plan.after).toString('utf8').trim();
            git(ctx, ['update-index', '--cacheinfo', `${mode},${blob},${plan.file}`]);
        }
        else fs.writeFileSync(path.join(ctx.top, plan.file), plan.after);
        written.add(plan.file);
    }
    return { saved, written: [...written], skipped: [...skipped] };
}

// ---- the project's own gate

// A command that formats or checks whole files.
const FORMATS_RE = /\b(?:format:check|format-check|fmt:check|(?:npm|pnpm|yarn|bun)(?: run)? (?:format|fmt)\b|lint-staged|pre-commit run|prettier\b[^\n]*?(?:--check|--list-different| -[cl]\b)|dotnet format\b[^\n]*--verify-no-changes|cargo fmt\b[^\n]*--check|gofmt -[ld]\b|dart format\b[^\n]*--set-exit-if-changed|clang-format\b[^\n]*(?:--dry-run| -n\b)|biome (?:ci|check|format)\b|black\b[^\n]*--check|spotlessCheck|ktlint)/;
// Files whose presence says a whole-file formatter runs at commit.
const HOOK_CONFIGS = ['.husky/pre-commit', '.husky/pre-push', '.husky/commit-msg', '.pre-commit-config.yaml', 'lefthook.yml', 'lefthook.yaml',
    '.lintstagedrc', '.lintstagedrc.json', '.lintstagedrc.yaml', '.lintstagedrc.yml', '.lintstagedrc.js', '.lintstagedrc.mjs', '.lintstagedrc.cjs',
    'lint-staged.config.js', 'lint-staged.config.mjs', 'lint-staged.config.cjs'];
const CI_FILES = ['.gitlab-ci.yml', 'azure-pipelines.yml', 'bitbucket-pipelines.yml', '.circleci/config.yml', 'Jenkinsfile'];
const PACKAGE_KEYS = ['lint-staged', 'husky', 'simple-git-hooks'];

const readText = (file: string): string => { try { return fs.readFileSync(file, 'utf8'); } catch { return ''; } };

// The file that proves the project formats or checks whole files, as the user would name it, else null. The named files' own folders are
// read up to the top, so a package of a monorepo counts.
export function formatProof(ctx: Ctx, paths: string[]): string | null
{
    const dirs = new Set(['']);
    for (const p of paths) for (let d = path.posix.dirname(relOf(ctx, p)); d !== '.' && d !== '/'; d = path.posix.dirname(d)) dirs.add(d);
    const at = (rel: string): string => path.join(ctx.top, rel);
    for (const dir of dirs)
    {
        const under = (name: string): string => (dir ? `${dir}/${name}` : name);
        const config = HOOK_CONFIGS.map(under).find((rel) => fs.existsSync(at(rel)));
        if (config) return config;
        let manifest: Record<string, unknown> = {};
        try { manifest = JSON.parse(readText(at(under('package.json')))) || {}; } catch { /* absent or unreadable */ }
        if (PACKAGE_KEYS.some((key) => Object.hasOwn(manifest, key))) return under('package.json');
    }
    let workflows: string[] = [];
    try { workflows = fs.readdirSync(at('.github/workflows')).filter((n) => /\.ya?ml$/.test(n)).map((n) => `.github/workflows/${n}`); } catch { /* none */ }
    const ran = [...workflows, ...CI_FILES].find((rel) => FORMATS_RE.test(readText(at(rel))));
    if (ran) return ran;
    let hooks = '';
    try { hooks = git(ctx, ['rev-parse', '--git-path', 'hooks']).toString('utf8').trim(); } catch { return null; }
    const hook = ['pre-commit', 'pre-push'].map((n) => path.resolve(ctx.top, hooks, n)).find((file) => FORMATS_RE.test(readText(file)));
    return hook ? path.relative(ctx.top, hook).split(path.sep).join('/') : null;
}
