#!/usr/bin/env node
// receipt.js - write the COMMIT-GATE / PUSH-GATE receipt the guard-ungated-commit hook reads, with every field git
// can state filled from git: `head:` is the live HEAD (the empty tree's id while the repository holds no commit yet), `spec:` counts and names the files the act takes in, and the
// `format:` / `security:` lines carry that same count. Only the judgment lines come from the caller. Hand-written
// receipts were refused 37 times in 3 weeks for those mechanical fields alone - a spec count off by the files the
// commit takes in (12), a review claiming security with no security: line (16), a head: another commit had moved
// past (about 9) - each a blocked act and a re-written file (hooks review 2026-10-16).
// Dependencies: none - Node.js built-ins and git.
// Usage, from the project (any folder of its repo):
//   node receipt.js commit --verified "<what was reviewed>" (--authorized "<user's words>" | --answered "<label>")
//        --probe "<what ran, or NOT RUN - reason>" --format "<format check command, or none>" --findings "<count or none>"
//        [--security "<categories checked and verdicts>"] [--carried "<cycle id>, reviewed <date>"]
//        [--paths <path>... | --all | --tree] [--dry-run]
//   node receipt.js push --verified "<what is published>" (--authorized | --answered) --probe "<...>" --findings "<count or none>" [--scope "<...>"]
//   node receipt.js commit|push --waived "<the user's words skipping the review>"
//   node receipt.js clear commit|push
// --findings reads `none` or `<n> BLOCKER, <m> MATERIAL, <k> MINOR`; free text is refused. A BLOCKER or MATERIAL count above 0 is
// written only on --answered with the exact label `Commit with the findings named` (commit) or `Push with the findings named`
// (push); typed words (--authorized) never waive a finding. A commit with such a count appends `<ISO time> <blocker> <material>` to
// COMMIT-FINDINGS beside the receipts; a push sums that ledger and refuses a --findings below the sum; `clear push` empties it once nothing is ahead of the upstream.
// The commit set: the index, plus the changes under --paths (a `git add <paths>` or `git commit <paths>` the act runs),
// or plus every tracked change with --all (`git commit -a`); with nothing staged and no flag, the whole tree. The
// docs root, the data root's state/ (where the receipt lives, `<data root>/state/approvals/`) and statistics/, and what
// was untracked when the session began are left out, as the guard leaves them out. Exit 0 = written (or printed with
// --dry-run); 2 = refused, with the reason on stderr.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const ENTRY_FILE = fileURLToPath(new URL('./receipt.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(ENTRY_FILE);

const SHOWN = 8;
// The only consent that carries an open BLOCKER or MATERIAL, per gate; the ledger of the commits' open counts sits beside the receipts.
const FINDINGS_LABEL: Record<string, string> = { commit: 'Commit with the findings named', push: 'Push with the findings named' };
const LEDGER = 'COMMIT-FINDINGS';
const MANIFESTS = ['package.json', 'pom.xml', 'go.mod', 'Cargo.toml', 'pyproject.toml', 'build.gradle', 'build.gradle.kts'];

// The flags of a call: the named ones the code reads, and any other `--name value` the parser keeps under its name.
interface Args
{
    _: string[];
    paths: string[];
    all?: boolean;
    tree?: boolean;
    'dry-run'?: boolean;
    verified?: string;
    probe?: string;
    format?: string;
    findings?: string;
    security?: string;
    carried?: string;
    authorized?: string;
    answered?: string;
    waived?: string;
    scope?: string;
    [flag: string]: string | boolean | string[] | undefined;
}
// Where a call reads and writes: the repo top, the project root, and the folders the guard measures against.
interface Ctx
{
    top: string;
    root: string;
    docsAbs: string;
    approvalsAbs: string;
    sessionsAbs: string;
    ownPrefixes: string[];
    git: (args: string[]) => string;
    docsPrefix?: string;
}

function parseArgs(argv: string[]): Args {
  const out: Args = { _: [], paths: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === undefined) continue;
    if (a === '--paths') { for (let next = argv[i + 1]; next !== undefined && !next.startsWith('--'); next = argv[i + 1]) { out.paths.push(next); i++; } continue; }
    if (a === '--all' || a === '--tree' || a === '--dry-run') { out[a.slice(2)] = true; continue; }
    if (a.startsWith('--')) { out[a.slice(2)] = i + 1 < argv.length ? argv[++i] : ''; continue; }
    out._.push(a);
  }
  return out;
}

// The stack's setting ALFRED_CODE_<suffix>, '' read as unset (env-reader in meta/shared-rules.json pins the copies).
const envOf: (env: Record<string, string | undefined>, suffix: string) => string | undefined = function envOf(env, suffix)
{
    const value = env[`ALFRED_CODE_${suffix}`];
    return value === '' ? undefined : value;
};
// data-root-reader (meta/shared-rules.json): the data root is always .alfred. An absolute ALFRED_CODE_DATA_PATH is a
// harness's scratch and is kept; anything else is .alfred.
const dataRoot = (env = process.env) => { const raw = String(envOf(env, 'DATA_PATH') || '').trim().replace(/\\/g, '/'); return /^(?:\/|[A-Za-z]:\/)/.test(raw) ? raw.replace(/\/+$/, '') || '.alfred' : '.alfred'; };

function fail(msg: string): never { process.stderr.write(`receipt: ${msg}\n`); process.exit(2); }
const gitIn = (cwd: string) => (args: string[]): string => execFileSync('git', ['-c', 'core.quotePath=false', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 * 1024 * 1024 });
const lines = (s: string, sep = '\n'): string[] => s.split(sep).map((l) => l.trim()).filter(Boolean);
const real = (p: string): string => { try { return fs.realpathSync.native(p); } catch { return p; } };
const topOf = (dir: string): string | null => { try { return real(gitIn(dir)(['rev-parse', '--show-toplevel']).trim()); } catch { return null; } };

// The project root and docs root the guard uses: CLAUDE_PROJECT_DIR when it is in this repo, else the repo top.
function locate(): Ctx {
  const top = topOf(process.cwd());
  if (!top) fail('not inside a git repository');
  const projectDir = process.env.CLAUDE_PROJECT_DIR;
  const root = projectDir && topOf(projectDir) === top ? real(projectDir) : top;
  // the environment first, then the project's settings files, as the hooks get them
  const setting = (suffix: string): string | undefined => {
    let value = envOf(process.env, suffix);
    for (const f of ['settings.local.json', 'settings.json']) {
      if (value) break;
      try { value = envOf(JSON.parse(fs.readFileSync(path.join(root, '.claude', f), 'utf8')).env || {}, suffix); } catch { /* absent or unreadable */ }
    }
    return value;
  };
  // the docs root is <data root>/docs (2.8.0); a leftover ALFRED_CODE_DOCS_PATH is still read first for the 2.x line
  const dataRel = dataRoot();
  const docsAbs = path.resolve(root, setting('DOCS_PATH') || `${dataRel}/docs`);
  const dataAbs = path.resolve(root, dataRel);
  // 2.8.0: the receipts live in <data root>/state/approvals/ (stack/hooks/layout.mts), where the guard reads them first
  const approvalsAbs = path.join(dataAbs, 'state', 'approvals');
  const inTop = (abs: string): string | null => { const r = path.relative(top, real(abs)).split(path.sep).join('/'); return r && !r.startsWith('..') && !path.isAbsolute(r) ? `${r}/` : null; };
  const ownPrefixes = [docsAbs, path.join(dataAbs, 'state'), path.join(dataAbs, 'statistics')].map(inTop).filter((p): p is string => Boolean(p));
  return { top, root, docsAbs, approvalsAbs, sessionsAbs: path.join(dataAbs, 'state', 'sessions'), ownPrefixes, git: gitIn(top) };
}

// What was untracked when the session began (docs-session.js writes it per HEAD): this HEAD's record, else the newest -
// in <data root>/state/sessions/, then the pre-2.8.0 <docs-path>/flow/ an older hook wrote it to.
function preExisting(ctx: Ctx, head: string): Set<string> {
  const dirs = [ctx.sessionsAbs, path.join(ctx.docsAbs, 'flow')];
  let file: string | null = dirs.map((d) => path.join(d, `untracked-at-start-${head || 'unborn'}`)).find((f) => fs.existsSync(f)) || null;
  if (!file) {
    let newest = 0;
    for (const dir of dirs) {
      try {
        for (const f of fs.readdirSync(dir)) {
          if (!f.startsWith('untracked-at-start-')) continue;
          const m = fs.statSync(path.join(dir, f)).mtimeMs;
          if (m > newest) { newest = m; file = path.join(dir, f); }
        }
      } catch { /* no such folder */ }
    }
  }
  if (file === null) return new Set();
  const rootRel = path.relative(ctx.top, ctx.root).split(path.sep).join('/');
  try { return new Set(lines(fs.readFileSync(file, 'utf8')).map((f) => (rootRel ? `${rootRel}/${f}` : f))); } catch { return new Set(); }
}

// The files this commit takes in, repo-relative, as the guard's measure() reads them.
function commitFiles(ctx: Ctx, args: Args, from: { base: string, head: string }): string[] {
  const keep = (f: string) => f && !ctx.ownPrefixes.some((p) => f.startsWith(p));
  const before = preExisting(ctx, from.head);
  const set = new Set<string>();
  const diff = (base: string[], paths: string[]): void => { for (const f of lines(ctx.git(['diff', ...base, '--name-only', '-z', ...(paths.length ? ['--', ...paths] : [])]), '\0')) if (keep(f)) set.add(f); };
  const others = (paths: string[]): void => { for (const f of lines(ctx.git(['ls-files', '-z', '--full-name', '--others', '--exclude-standard', ...(paths.length ? ['--', ...paths] : [])]), '\0')) if (keep(f) && !before.has(f)) set.add(f); };
  // against the cwd's REAL path, as ctx.top is: Windows keeps an 8.3 or junction spelling in process.cwd()
  const cwd = real(process.cwd());
  const paths = args.paths.map((p) => path.relative(ctx.top, path.resolve(cwd, p)).split(path.sep).join('/') || '.');
  diff(['--cached'], []);
  if (args.tree || (!set.size && !args.all && !paths.length)) { diff([from.base], []); others([]); }
  else if (args.all) diff([from.base], []);
  else if (paths.length) { diff([from.base], paths); others(paths); }
  return [...set].sort();
}

// The files and commits a push takes out, as the guard's pushTouchedProjects() reads them.
function pushFiles(ctx: Ctx): { files: string[]; commits: number } {
  let files: string[];
  let commits = 0;
  try {
    files = lines(ctx.git(['diff', '@{u}..HEAD', '--name-only']));
    commits = Number(ctx.git(['rev-list', '--count', '@{u}..HEAD']).trim()) || 0;
  } catch {
    try {
      files = [...new Set(lines(ctx.git(['log', '--name-only', '--format=', 'HEAD', '--not', '--remotes'])))];
      commits = Number(ctx.git(['rev-list', '--count', 'HEAD', '--not', '--remotes']).trim()) || 0;
    } catch { files = []; }
  }
  return { files: files.filter((f) => !(ctx.docsPrefix && f.startsWith(ctx.docsPrefix))).sort(), commits };
}

function projectOf(ctx: Ctx, f: string): string | null {
  const parts = f.split('/');
  if (parts.length < 2) return null;
  const [first = '', second = ''] = parts;
  if (parts.length >= 3 && /^(apps|libs|packages|projects|services|modules)$/i.test(first)) return second;
  try {
    const entries = fs.readdirSync(path.join(ctx.top, first));
    return entries.some((e) => MANIFESTS.includes(e) || /\.(csproj|sln|fsproj|vbproj)$/i.test(e)) ? first : null;
  } catch { return null; }
}

// A findings value as counts: `none`, or each `<n> BLOCKER|MATERIAL|MINOR` read (case-insensitive, the number before the word).
// Null (refused) for free text, and for a digit the severities do not explain (`2 CRITICAL` is not 0 open).
export function parseFindings(v: string): { blocker: number; material: number } | null {
  const text = String(v ?? '').trim();
  if (/^none$/i.test(text)) return { blocker: 0, material: 0 };
  const sum = { blocker: 0, material: 0 };
  let seen = false;
  const rest = text.replace(/(\d+)\s*(BLOCKER|MATERIAL|MINOR)S?\b/gi, (_all, n: string, word: string) => {
    seen = true;
    const w = word.toLowerCase();
    if (w === 'blocker' || w === 'material') sum[w] += Number(n);
    return ' ';
  });
  // a severity word left over (a count in words or other digits) is a count this parse missed: refuse, never read it as 0
  return seen && !/\d|BLOCKER|MATERIAL/i.test(rest) ? sum : null;
}
const openOf = (c: { blocker: number; material: number }): string => `${c.blocker} BLOCKER, ${c.material} MATERIAL`;

// The commits' open counts since the last push: one `<ISO time> <blocker> <material>` row each. Only a file that is truly
// absent (ENOENT) reads as none; any other read error or a row that does not parse refuses, as a guard must.
function ledgerSum(ctx: Ctx): { blocker: number; material: number } {
  const file = path.join(ctx.approvalsAbs, LEDGER);
  let text: string;
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return { blocker: 0, material: 0 };
    return fail(`${LEDGER} cannot be read (${(e as NodeJS.ErrnoException).code ?? 'error'}) - fix or remove ${file}; the push cannot know the open findings`);
  }
  const sum = { blocker: 0, material: 0 };
  for (const row of lines(text)) {
    const m = /^\S+ (\d+) (\d+)$/.exec(row);
    if (!m) return fail(`${LEDGER} holds a row that does not read '<time> <blocker> <material>' - fix or remove ${file}; the push cannot know the open findings`);
    sum.blocker += Number(m[1]); sum.material += Number(m[2]);
  }
  return sum;
}

const named = (files: string[]): string => (files.length ? ` - ${files.slice(0, SHOWN).join(', ')}${files.length > SHOWN ? `, and ${files.length - SHOWN} more` : ''}` : '');
// The user's words in quotes the guard reads: double quotes, or curly ones when the words hold a double quote.
const quote = (words: string): string => (words.includes('"') ? `“${words}”` : `"${words}"`);

function build(gate: string, args: Args, ctx: Ctx): { body: string; files: string[] } {
  const lead = (s: unknown): string => String(s || '').trim();
  if (args.waived !== undefined) {
    if (!lead(args.waived)) fail('--waived needs the user\'s own words that skip the review');
    return { body: `WAIVED - ${quote(lead(args.waived))}\n`, files: [] };
  }
  const missing = ['verified', 'probe', 'findings', ...(gate === 'commit' ? ['format'] : [])].filter((k) => !lead(args[k]));
  if (!lead(args.authorized) && !lead(args.answered)) missing.push('authorized (or answered)');
  if (missing.length) fail(`missing ${missing.map((k) => `--${k.split(' ')[0]}`).join(', ')} - the guard refuses a receipt without ${missing.length > 1 ? 'them' : 'it'}`);
  const counts = parseFindings(lead(args.findings));
  if (!counts) fail(`--findings ${JSON.stringify(lead(args.findings))} is free text - the review's Findings field is copied: 'none', or '<n> BLOCKER, <m> MATERIAL, <k> MINOR'`);
  // A push carries the open counts of the commits going out (the ledger); a lower --findings than their sum is refused.
  const carried = gate === 'push' ? ledgerSum(ctx) : { blocker: 0, material: 0 };
  if (counts.blocker < carried.blocker || counts.material < carried.material)
    fail(`--findings ${openOf(counts)} is below the commits' open ${openOf(carried)} (${LEDGER}) - name at least those`);
  if (counts.blocker + counts.material > 0) {
    const label = FINDINGS_LABEL[gate] ?? '';
    if (lead(args.authorized)) fail(`${openOf(counts)} open - typed words (--authorized) never waive a finding; fix them, or put the findings ask and write the receipt with --answered '${label}'`);
    if (args.answered !== label) fail(`${openOf(counts)} open - --answered must be exactly '${label}' (the user's pick of that option); any other consent is refused`);
  }
  let head = '';
  // A first commit is reviewed against the empty tree, which the guard measures it against too; a push has no commit to name.
  let unborn = false;
  let unbornBranch = '';
  try { head = ctx.git(['rev-parse', 'HEAD']).trim(); } catch {
    if (gate !== 'commit') fail('this repository has no commit yet - the receipt names the HEAD the review ran against');
    try { head = execFileSync('git', ['hash-object', '-t', 'tree', '--stdin'], { cwd: ctx.top, input: '', encoding: 'utf8', stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true }).trim(); } catch { head = ''; }
    if (!head) fail('this repository has no commit yet and the empty tree could not be read - the receipt names the HEAD the review ran against');
    unborn = true;
    // The branch the first commit lands on: an orphan checkout leaves the empty-tree head: true again on another branch, so the guard matches this name.
    try { unbornBranch = ctx.git(['symbolic-ref', '--short', 'HEAD']).trim(); } catch { unbornBranch = ''; }
    if (!unbornBranch) fail('this repository has no commit yet and git symbolic-ref --short HEAD could not be read - the receipt names the branch of the first commit');
  }
  // a verdict that brings its own ` - over <N> files` loses it: the line ends with the commit's own count, once
  const security = lead(args.security).replace(/\s*-\s*over\s+\d+\s+files?\s*$/i, '');
  if (/\bsecurity\b/i.test(lead(args.verified)) && !lead(args.carried) && (!security || /^(no findings?|none|n\/a|clean|ok|0 findings?)\.?$/i.test(security)))
    fail('--verified claims a security review, so --security must name each category checked and its verdict (auth ok, secrets ok, injection ok, data-access n/a)');
  const out = [`VERIFIED ${lead(args.verified)}`];
  out.push(lead(args.authorized) ? `authorized: ${quote(lead(args.authorized))}` : `answered: ${lead(args.answered)}`);
  out.push(`head: ${head}`);
  if (unborn) out.push(`unborn-branch: ${unbornBranch}`);
  let files: string[];
  if (gate === 'commit') {
    files = commitFiles(ctx, args, unborn ? { base: head, head: '' } : { base: 'HEAD', head });
    if (!files.length) fail('this commit takes in no file - stage the change, or name it with --paths, --all or --tree');
    out.push(`spec: ${files.length} file${files.length === 1 ? '' : 's'}${named(files)}`);
    out.push(`live-probe: ${lead(args.probe)}`);
    const fmt = lead(args.format);
    out.push(/^none$/i.test(fmt) ? `format: none configured - clean over ${files.length} staged files, nothing to check` : `format: ${fmt} - clean over ${files.length} staged files`);
    out.push(`findings: ${lead(args.findings)}`);
    if (security) out.push(`security: ${security} - over ${files.length} files`);
  } else {
    const going = pushFiles(ctx);
    files = going.files;
    out.push(`spec: ${going.commits} commit${going.commits === 1 ? '' : 's'}, ${files.length} file${files.length === 1 ? '' : 's'} going out${named(files)}`);
    out.push(`live-probe: ${lead(args.probe)}`);
    out.push(`findings: ${lead(args.findings)}`);
    const projects = [...new Set(files.map((f) => projectOf(ctx, f)).filter((p): p is string => Boolean(p)))];
    const scope = lead(args.scope);
    if (projects.length > 1 && !/\bNOT RUN\b/i.test(lead(args.probe))) {
      if (!scope) fail(`this push touches ${projects.join(', ')} - --scope must name what the probe covered (workspace, or every one of them)`);
      const missed = /\b(workspace|whole\s+repo|entire\s+repo|monorepo|all\s+projects?)\b/i.test(scope) ? [] : projects.filter((p) => !scope.toLowerCase().includes(p.toLowerCase()));
      if (missed.length) fail(`--scope ${scope} misses ${missed.join(', ')}, which this push also touches`);
    }
    if (scope) out.push(`scope: ${scope}`);
    if (security) out.push(`security: ${security}`);
  }
  if (lead(args.carried)) out.push(`carried: ${lead(args.carried)}`);
  return { body: `${out.join('\n')}\n`, files };
}

function main(): void {
  const args = parseArgs(process.argv.slice(2));
  const [verb, which] = args._;
  const GATES: Record<string, string> = { commit: 'COMMIT-GATE', push: 'PUSH-GATE' };
  const gateOf = (w: string | undefined): string | undefined => (w === undefined ? undefined : GATES[w]);
  if (verb === 'clear') {
    const clearing = gateOf(which);
    if (!clearing) fail('usage: receipt.js clear commit|push');
    const ctx = locate();
    const file = path.join(ctx.approvalsAbs, clearing);
    fs.rmSync(file, { force: true });
    // and the pre-2.8.0 flow/ one, which the guard reads once the new one is gone
    fs.rmSync(path.join(ctx.docsAbs, 'flow', clearing), { force: true });
    // a push that lands also settles the commits' open counts it carried: only where git says nothing is ahead of the upstream
    // (a rejected push, no upstream or a git failure keeps the ledger)
    if (which === 'push') {
      let ahead = '';
      try { ahead = ctx.git(['rev-list', '--count', '@{u}..HEAD']).trim(); } catch { /* no upstream or git failed: the ledger stays */ }
      if (ahead === '0') { try { fs.rmSync(path.join(ctx.approvalsAbs, LEDGER), { force: true }); } catch (e) { fail(`${LEDGER} could not be emptied (${(e as NodeJS.ErrnoException).code ?? 'error'})`); } }
    }
    process.stdout.write(`cleared ${path.relative(process.cwd(), file) || file}\n`);
    return;
  }
  const writing = gateOf(verb);
  if (verb === undefined || !writing) fail('usage: receipt.js commit|push --verified ... | --waived ... (or clear commit|push) - see the header');
  const ctx = locate();
  const { body } = build(verb, args, ctx);
  const file = path.join(ctx.approvalsAbs, writing);
  if (!args['dry-run']) {
    // the ledger row first: a failed append refuses the receipt, so a commit never lands with its open count unrecorded
    const open = verb === 'commit' && args.waived === undefined ? parseFindings(String(args.findings)) : null;
    if (open && open.blocker + open.material > 0) {
      try {
        fs.mkdirSync(ctx.approvalsAbs, { recursive: true });
        fs.appendFileSync(path.join(ctx.approvalsAbs, LEDGER), `${new Date().toISOString()} ${open.blocker} ${open.material}\n`);
      } catch (e) { fail(`${LEDGER} could not be written (${(e as NodeJS.ErrnoException).code ?? 'error'}) - no receipt written`); }
    }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, body);
  }
  process.stdout.write(`${args['dry-run'] ? 'would write' : 'wrote'} ${path.relative(process.cwd(), file) || file}:\n${body}`);
}

// The stream handle blockingStdio reads, which Node has and its typings leave out.
declare global
{
    namespace NodeJS
    {
        interface WriteStream
        {
            _handle?: { setBlocking?: (blocking: boolean) => void };
        }
    }
}

// stdout and stderr block, so a pipe gets every byte before process.exit (macOS writes a pipe async) - the
// prelude's blockingStdio, inline because a skill copy has no prelude beside it (blocking-stdio in meta/shared-rules.json).
function blockingStdio(streams = [process.stdout, process.stderr])
{
    for (const s of streams)
    {
        try { if (s && s._handle && typeof s._handle.setBlocking === 'function') s._handle.setBlocking(true); }
        catch { /* a stream that cannot block keeps Node's default */ }
    }
}

if (IS_MAIN) { blockingStdio(); main(); }
