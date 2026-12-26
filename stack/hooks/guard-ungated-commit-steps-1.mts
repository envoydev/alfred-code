// guard-ungated-commit-steps-1.mts - the nested functions of `main`, lifted to module scope; each takes the call's context first.
// A part of guard-ungated-commit-command.mts, whose `main` it was lifted out of (Rule L). It holds no state of its own: the context of one call carries it. What the hook is for: see the command file head.
import fs from 'node:fs';
import { execFileSync, execSync } from 'node:child_process';
import path from 'node:path';
import type { Call, Cmd, ForgeAct, Heredoc, PublishMatch, Scan, TurnView, Word } from './guard-ungated-commit-types.mts';
import { ELLIPSIS_GAP, GENERIC_CONSENT, GIT_READS, LAYOUT_MISSING_TEXT, LOOP_WORDS, MANIFESTS, MERGE_PIPE_TOOLS, MERGE_TEXT_TOOLS, POSITIVE_IDIOM, PUBLISH_VERB, REVIEW_NAMED_RE, STOP_BEFORE, actIsNoun, actNegated, actSlices, clauseBoundsOf, clearFile, gitReadSubstitution, isOwnAct, matchKey, nameRole, partPlace, plainCall, prelude, pushPlain, straightText, targetText, turnView, writesNothing } from './guard-ungated-commit-receipts.mts';
import type { UngatedCommitContext } from './guard-ungated-commit-context.mts';

export const COMMIT_HARM = (ctx: UngatedCommitContext, c: string): { why: string, advice: string } | null =>
{
    // the publish half switched off (`guard-ungated-commit:push` in ALFRED_CODE_HOOKS_OFF) asks nothing, as it gates nothing
    try { if (prelude().partOff('guard-ungated-commit', 'push')) return null; }
    catch { if (ctx.envOf(process.env, 'PUSH_GATE') === '0') return null; }
    for (const w of ctx.segmentsOf(c))
    {
        if (!/^(?:gh|glab)$/.test(w[0] ?? '')) continue;
        const [sub, verb] = [w[1], w[2]];
        if (((sub === 'pr' || sub === 'mr') && verb === 'merge') || (sub === 'release' && ['create', 'delete', 'upload', 'edit'].includes(verb ?? ''))
            || (sub === 'repo' && verb === 'delete'))
            return { why: 'This merges, releases or deletes on the forge, which a revert does not take back', advice: 'Recommended: approve if the change was reviewed, else deny.' };
    }
    return null;
};

// The text of the simple command a call stands in, one line - what a denial names.
export const actText = (ctx: UngatedCommitContext, c: Call) => ctx.command.slice(c.at, c.stop).trim().replace(/\s+/g, ' ');

// The shape both one-act rules read: a loop runs its body again after what follows, and a part sent to the background
// runs beside what follows it.
// The seventh review (2026-11-05): a loop keyword need not lead its command (`{ until ...`, `! until`, `time until`), and a
// `&` after a subshell's `)` ends no list element - so both read the text: any word that is a loop keyword, and any lone
// `&` outside quotes, heredoc bodies and comments.
const wordAt = (ctx: UngatedCommitContext, k: Cmd, i: number = 0) => (k.words[i] ? ctx.command.slice(k.words[i].s, k.words[i].e) : '');

const loops = (ctx: UngatedCommitContext, cmds: Cmd[]) => cmds.find((k) => k.words.some((w) => LOOP_WORDS.has(ctx.command.slice(w.s, w.e))));

const bare = (ctx: UngatedCommitContext): string => { if (ctx.bareText === null) { try { ctx.bareText = ctx.sw.blankComments(ctx.sw.blankHeredocs(ctx.command)); } catch { ctx.bareText = ctx.command; } } return ctx.bareText; };

const backgrounds = (ctx: UngatedCommitContext) => {
  const t = bare(ctx);
  const spans = ctx.sw.quotedSpans(t);
  for (let i = t.indexOf('&'); i >= 0; i = t.indexOf('&', i + 1)) {
    const prev = t[i - 1] || '', next = t[i + 1] || '';
    if (prev === '&' || next === '&' || next === '>' || prev === '>' || prev === '<' || prev === '|' || prev === '\\') continue;
    if (!spans.some(([a, b]) => i > a && i < b)) return true;
  }
  return false;
};

// The first command substitution the shell runs that the shared reader never opened - inside `${X:-$(...)}`, `$(( $(...) ))`
// or an unquoted heredoc body (the seventh review, 2026-11-05) - at its `$(` or backtick, or -1. Single-quoted text, a
// quoted heredoc's body and a comment are literal (heredoc bodies are blanked before comments are found, so a body's `#`
// is no comment); arithmetic `$((` and a file read `$(< f)` run nothing. `gitNamed` keeps only one whose own text, up to
// its closing `)` or backtick, names git.
export function unopenedAt(ctx: UngatedCommitContext, gitNamed: boolean = false) {
  if (!ctx.parsed) return -1;
  let docs: Heredoc[] = [];
  let noDocs = ctx.command;
  try { docs = ctx.sw.heredocsOf(ctx.command); noDocs = ctx.sw.blankHeredocs(ctx.command); } catch { docs = []; }
  const t = bare(ctx);
  const comment = (i: number) => noDocs[i] !== t[i];
  const singles = ctx.sw.quotedSpans(t).filter(([a]) => t[a] === "'");
  const literal = (i: number) => comment(i) || singles.some(([a, b]) => i > a && i < b)
    || docs.some((h) => i >= h.bodyStart && i < h.bodyEnd && /['"\\]/.test(ctx.command.slice(h.index + 2, h.openEnd)));
  const starts = new Set(ctx.parsed.cmds.filter((k) => k.words.length).map((k) => k.words[0].s));
  const opened = (p: number) => { let q = p; while (q < ctx.command.length && /[\s(]/.test(ctx.command[q] ?? '')) q++; return starts.has(q) || ctx.command[q] === '<'; };
  const closeOf = (open: number, tickOpen: boolean) => {
    if (tickOpen) { let j = open; while (j < ctx.command.length && !(ctx.command[j] === '`' && ctx.command[j - 1] !== '\\')) j++; return j; }
    let depth = 1, j = open;
    for (; j < ctx.command.length && depth; j++) { if (ctx.command[j] === '(') depth++; else if (ctx.command[j] === ')') depth--; }
    return j;
  };
  let tick = false;
  for (let i = 0; i < ctx.command.length; i++) {
    const c = ctx.command[i];
    if (c !== '\\' && c !== '$' && c !== '`') continue;
    if (literal(i)) continue;
    if (c === '\\') { i++; continue; }
    let open = -1;
    if (c === '$' && ctx.command[i + 1] === '(' && ctx.command[i + 2] !== '(') open = i + 2;
    else if (c === '`') { tick = !tick; if (tick) open = i + 1; }
    if (open < 0 || opened(open)) continue;
    if (!gitNamed) return i;
    const end = closeOf(open, c === '`');
    const closed = c === '`' || ctx.command[end - 1] === ')';
    const body = ctx.command.slice(open, closed && c !== '`' ? end - 1 : end);
    if (/\bgit\b/.test(body) && !(closed && gitReadSubstitution(body))) return i;
  }
  return -1;
}

// `xargs -I {}` / `-i` / `--replace`: the subcommand word may be the replace-string, so the call's subcommand is the input's
export const xargsReplaces = (ctx: UngatedCommitContext, c: Call) => {
  if (!c.xargs || !ctx.parsed) return false;
  const k = ctx.parsed.cmds.filter((x) => x.words.length && x.words[0].s <= c.at).pop();
  if (!k) return true;
  const before = k.words.filter((w) => w.s < c.at).map((w) => ctx.command.slice(w.s, w.e));
  const from = before.lastIndexOf('xargs');
  return before.slice(from + 1).some((w) => /^-(?!-)\S*[Ii]/.test(w) || /^--re/.test(w));
};

const plainRead = (ctx: UngatedCommitContext, k: Cmd) => {
  const x = ctx.calls.find((y) => y.at === k.words[0].s);
  return !!x && GIT_READS.has(x.sub) && plainCall(x) && !x.argv.some((w) => /^--output(=|$)/.test(w))
    && (k.redirs || []).every((r) => (/^[<>]&$/.test(r.op) ? /^(\d+|-)$/.test(targetText(r.target)) : targetText(r.target) === '/dev/null'));
};

// A push the gate may let out ungated (a certain dry run, nothing ahead) is the command's ONE push: a literal `git push`
// with certain words (forge.mts pushPlain - no program named, no abbreviation), nothing in front of `git` (a variable,
// `env`), no call-level setting or other checkout; no other push or git call whose subcommand the shell builds anywhere;
// before it only plain git reads; nothing inside its words or beside it, no loop, no background part, no carried script
// and nothing the reader could not read. The sixth review (2026-11-05): `git push -n origin x; git push -f origin wip:x`,
// a level push before another, `GIT_SSH_COMMAND=... git push -n` and `git config remote.origin.push ... && git push` each
// went out with no receipt.
export const pushAlone = (ctx: UngatedCommitContext, c: Call | undefined | null) => {
  if (!c || c.sub !== 'push' || !plainCall(c) || !pushPlain(c.argv) || !ctx.parsed || ctx.parsed.tooDeep || ctx.gitRead.unreadAt >= 0 || ctx.gitRead.regions.length !== 1) return false;
  if (unopenedAt(ctx) >= 0) return false;
  if (ctx.calls.some((x) => x !== c && (x.sub === 'push' || x.opaque || (x.xargs && (!x.sub || xargsReplaces(ctx, x)))))) return false;
  const cmds = ctx.parsed.cmds.filter((k) => k.words.length);
  const own = cmds.find((k) => k.words[0].s === c.at);
  if (!own || loops(ctx, cmds) || backgrounds(ctx)) return false;
  return cmds.every((k) => k === own || (k.elem.to <= own.elem.from && plainRead(ctx, k)) || k.elem.from >= own.elem.to);
};

// What runs before the merge at `at` or beside it in this command - its text and how - or null when nothing does (R015's
// sixth review). Before it: any command the shell runs first but a plain git read (a carried script runs where its carrier
// stands, gitText orderOf), or one inside its own words (a substitution) other than `cat`, `echo`, `printf` or a plain
// git read building its text;
// beside it: a pipeline peer or a command sent to the background; around it: a loop, which runs it again after what follows.
export function runsFirst(ctx: UngatedCommitContext, at: number) {
  if (!ctx.parsed || ctx.parsed.tooDeep || ctx.gitRead.unreadAt >= 0 || unopenedAt(ctx) >= 0) return 'part of this command is one the hook could not read';
  const cmds = ctx.parsed.cmds.filter((k) => k.words.length);
  const textOf = (k: Cmd) => `\`${ctx.command.slice(k.words[0].s, (k.words[k.words.length - 1] as Word).e).replace(/\s+/g, ' ').slice(0, 80)}\``;
  const own = cmds.filter((k) => k.words[0].s <= at && at < k.elem.to).pop();
  if (!own) return 'the hook could not place the merge in this command';
  // only variable assignments may stand in front of the merge on its own line: a wrapper (`setsid -f`, `time`, `nohup`) can
  // fork it or run it again (the seventh review)
  const wrap = own.words.filter((w) => w.s < at && !/^[A-Za-z_][A-Za-z0-9_]*=/.test(ctx.command.slice(w.s, w.e)));
  if (wrap.length) return `it runs under \`${wrap.map((w) => ctx.command.slice(w.s, w.e)).join(' ').slice(0, 60)}\``;
  const loop = loops(ctx, cmds);
  if (loop) return `${textOf(loop)} loops, so what follows the merge can run before it again`;
  if (backgrounds(ctx)) return 'the command sends a part of it to the background';
  for (const k of cmds) {
    if (k === own) continue;
    const s = k.words[0].s;
    const within = s > own.words[0].s && s < own.elem.to;
    if (within && ((MERGE_TEXT_TOOLS.has(wordAt(ctx, k)) && writesNothing(k)) || plainRead(ctx, k))) continue; // building its text: `cat`, `echo`, `printf`, a git read
    if (k.elem.from === own.elem.from && k.elem.to === own.elem.to) {
      // an output filter reading the merge's output after it in the pipeline (`| tail -5`) moves nothing
      if (s > (own.words[own.words.length - 1] as Word).e && MERGE_PIPE_TOOLS.has(wordAt(ctx, k)) && writesNothing(k)) continue;
      return `${textOf(k)} runs beside it in a pipeline`;
    }
    if (within) return `${textOf(k)} runs inside its words`;
    if (ctx.gitRead.orderOf(s, at) < 0 && !plainRead(ctx, k)) return `${textOf(k)} runs before it in this command`;
  }
  return null;
}

// The PUBLISH verbs, found as command words the way the commit verb is, so a `git push` inside a report's prose or a
// commit message is text, not an act - the false-positive pair this gate MUST not reproduce cost 430,740 tokens when a
// report write was denied for quoting a merge command. `--dry-run` / `-n` publishes nothing, and neither does a push
// with nothing ahead of its upstream.
// Past `git push`, a publish is read by CONCEPT on every transport (forge.mts): a merge or a branch write through any CLI
// (`gh pr merge`, `glab mr merge`, `az repos pr update --status completed`, one nobody listed), a raw API call, or an
// MCP tool (`accept_merge_request`, `repo_pull_request_write {autoComplete: true}`, `push_files`) needs the same receipt.
// A forge call whose verb the lexicon does not know is an ask - a deny where no prompt can show (dontAsk, bypassPermissions, print mode, an unattended run, ALFRED_CODE_GUARD_ASK=0, Cursor).
// With the publish half off nothing is gated or asked.
export const forgeVerb = (ctx: UngatedCommitContext, found: ForgeAct | null | undefined) => {
  const concept = found && found.concept;
  const names: Record<string, string | undefined> = ctx.forgeLib ? ctx.forgeLib.CONCEPTS : {};
  if (concept && concept === names.MERGE) return PUBLISH_VERB.merge;
  if (concept && concept === names.BRANCH) return PUBLISH_VERB.branch;
  if (concept && concept === names.RELEASE) return PUBLISH_VERB.release;
  if (concept && concept === names.CREATE) return PUBLISH_VERB.openRequest;
  return PUBLISH_VERB.other;
};

export const publishVerb = (ctx: UngatedCommitContext, match: PublishMatch) => {
  if (match.git) return match.hidden ? PUBLISH_VERB.unreadGit : PUBLISH_VERB.push;
  return forgeVerb(ctx, match.forge);
};

// The diff and the receipt belong to the repo git runs in. When that is the project's own repo, the
// project dir stays the anchor: a subfolder cwd, or a project that is a subfolder of its repo, reads
// the receipt where the session writes it.
export const topOf = (ctx: UngatedCommitContext, dir: string) => {
  try { return fs.realpathSync.native(execFileSync(...ctx.gitSafe(['rev-parse', '--show-toplevel'], { cwd: dir, timeout: ctx.gitTimeout(), stdio: ['ignore', 'pipe', 'ignore'] })).toString().trim()); } catch { return null; }
};

// git's own stderr stays out of the hook's: the @{u} probes print `fatal: no upstream` on every
// first push, and the harness shows the model the hook's stderr as the denial reason.
export const git = (ctx: UngatedCommitContext, args: string) => execSync(`git -c core.fsmonitor=false ${args}`, { cwd: ctx.root, timeout: ctx.gitTimeout(), stdio: ['ignore', 'pipe', 'ignore'], env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' }, windowsHide: true }).toString().trim();

// The files this act would commit. The stack's own docs root is excluded: the receipt is written
// INTO it moments before the act, so counting it inflated both the trivial-diff bar and the spec
// check - a conformant `spec: 3 files` read as covering 3 of 4 because the fourth was the receipt.
const docsPrefix = (ctx: UngatedCommitContext) => {
  let d = ctx.docsRootEnv().replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '');
  if (!d) return null;
  // An ABSOLUTE docs root can still sit INSIDE the repo, and then the receipt this gate is reading
  // counts as one of the changed files its own `spec:` line is measured against - so a conformant
  // receipt fails its own count and the gate blocks the commit it just authorized. Relativize
  // against the repo root and exclude it whenever it lands inside; a root genuinely outside the
  // tree has nothing to exclude.
  if (path.isAbsolute(d)) {
    const rel = path.relative(ctx.root, d).replace(/\\/g, '/');
    if (!rel || rel.startsWith('..')) return null;
    d = rel;
  }
  return `${d}/`;
};

// What was untracked when this change started (docs-session.js writes it once per HEAD at session start,
// root-relative, spelled with core.quotePath=false) is not the change: out of the count and the trivial bar. The record
// for this HEAD first; a commit made since the session started has none yet, so the newest record stands - a path it lists that is still untracked is still not the change,
// and one it lists that got committed no longer matters. No record at all - an older install, no SessionStart - is an
// empty set. Before either: the record this session's first start used, named in `untracked-session-<sid>` (audit
// 2026-10-10 C09), so a HEAD the session moved never hands it another session's snapshot.
// 2.8.0: state/sessions/ first, then the pre-2.8.0 <docs-path>/flow/ an older hook wrote them to.
function preExistingRecord(ctx: UngatedCommitContext) {
  const dirs = [...new Set(([ctx.layout && ctx.layout.statePath(ctx.root, 'sessions', ''), path.resolve(ctx.root, ctx.docsRootEnv(), 'flow')].filter(Boolean) as string[]))];
  const sid = String((ctx.payload && ctx.payload.session_id) || '').replace(/[^\w.-]/g, '_');
  if (sid) {
    for (const dir of dirs) {
      try {
        const named = path.basename(fs.readFileSync(path.join(dir, `untracked-session-${sid}`), 'utf8').trim());
        const hit = dirs.map((d) => path.join(d, named)).find((f) => fs.existsSync(f));
        if (named.startsWith('untracked-at-start-') && hit) return hit;
      } catch { /* no pointer here - an older start */ }
    }
  }
  let head = '';
  try { head = git(ctx, 'rev-parse --verify -q HEAD'); } catch { head = ''; }
  const name = `untracked-at-start-${/^[0-9a-f]{7,64}$/.test(head) ? head : 'unborn'}`;
  const own = dirs.map((d) => path.join(d, name)).find((f) => fs.existsSync(f));
  if (own) return own;
  let newest: { f: string, m: number } | null = null;
  for (const dir of dirs) {
    try {
      for (const f of fs.readdirSync(dir)) {
        if (!f.startsWith('untracked-at-start-')) continue;
        const m = fs.statSync(path.join(dir, f)).mtimeMs;
        if (!newest || m > newest.m) newest = { f: path.join(dir, f), m };
      }
    } catch { /* no such folder - no record */ }
  }
  return newest ? newest.f : null;
}

export function preExisting(ctx: UngatedCommitContext) {
  if (ctx.preExistingCache) return ctx.preExistingCache;
  const file = preExistingRecord(ctx);
  try { ctx.preExistingCache = new Set(file ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean) : []); } catch { ctx.preExistingCache = new Set(); }
  return ctx.preExistingCache;
}

// The project a changed file belongs to, for the push-scope check: the name under a common
// monorepo container (apps/libs/packages/projects/services/modules - the shape `nx test auth`
// names), else the top-level directory. A root-level file names no project - it is workspace-wide
// by construction, which is why a doc or single-file push never needs a scope: line.
// A plain top-level directory is a project only when it carries its OWN build manifest: in an
// ordinary repo `scripts/`, `docs/` and `src/` are folders, not projects, and counting them would
// demand a scope: line on every push that spans two directories.
const ownsManifest = (ctx: UngatedCommitContext, dir: string) => {
  try {
    const entries = fs.readdirSync(path.join(ctx.root, dir));
    return entries.some((e) => MANIFESTS.includes(e) || /\.(csproj|sln|fsproj|vbproj)$/i.test(e));
  } catch { return false; }
};

function projectOf(ctx: UngatedCommitContext, f: string) {
  const parts = f.replace(/\\/g, '/').split('/');
  if (parts.length < 2) return null;
  if (parts.length >= 3 && /^(apps|libs|packages|projects|services|modules)$/i.test(parts[0] ?? '')) return parts[1];
  return ownsManifest(ctx, (parts[0] as string)) ? parts[0] : null;
}

// The projects a PUBLISH is taking out: the commits ahead of upstream, not the working tree (a
// push's spec already draws that distinction). Docs-root and data-root state files are excluded the same way
// commitSet() excludes them - the receipt lives there and names no project of its own.
// A FIRST push has no upstream to diff against, and the scope check read no project at all (audit 2026-10-08): its
// commits are the ones no remote branch holds yet.
export function pushTouchedProjects(ctx: UngatedCommitContext) {
  let files: string[] = [];
  // A read the budget cut off is no 'no projects': the timeout goes up to the retry refusal, as the commit half's reads do.
  try { files = git(ctx, '-c core.quotePath=false diff @{u}..HEAD --name-only').split('\n').filter(Boolean); }
  catch (e) {
    if (ctx.gitTimedOut(e)) throw e;
    try { files = git(ctx, '-c core.quotePath=false log --name-only --format= HEAD --not --remotes').split('\n').filter(Boolean); } catch (e2) { if (ctx.gitTimedOut(e2)) throw e2; files = []; }
  }
  const pre = docsPrefix(ctx);
  // ab-HO3: what an act never commits is no project either - the data root's state/ and statistics/ beside the docs root
  // (ownPrefixes, the set commitSet() leaves out): a data root in a manifest-owning folder read its ledger rows as one.
  let own: string[] = [];
  try { own = ownPrefixes(ctx, ctx.gitTop || ctx.root); } catch { own = []; }
  const out: Set<string> = new Set();
  for (const f of files) {
    const rel = f.replace(/\\/g, '/');
    if ((pre && rel.startsWith(pre)) || own.some((p) => rel.startsWith(p))) continue;
    const p = projectOf(ctx, f);
    if (p) out.add(p);
  }
  return [...out];
}

// The layout module, or a throw: a null layout is a broken install, which the command refuses (refuseNoLayout) before any
// path below is asked for, so this throw is never the first to run.
export const layoutOf = (ctx: UngatedCommitContext): typeof import('./layout.mts') => {
  if (!ctx.layout) throw new Error(LAYOUT_MISSING_TEXT);
  return ctx.layout;
};

// 2.8.0: every receipt lives in <data root>/state/approvals/ (layout.mts); the pre-2.8.0 flow/ one a 2.7.0 skill copy writes
// is still read for the 2.x line (preExistingRecord, carriesOwnReceipt), but a missing layout.mts is refused, not served from
// flow/. A read takes the new file, else the old one; a denial says to write the new one.
export const receiptRead = (ctx: UngatedCommitContext, name: string) => layoutOf(ctx).findState(ctx.root, 'approvals', name);

export const receiptWrite = (ctx: UngatedCommitContext, name: string) => layoutOf(ctx).statePath(ctx.root, 'approvals', name);

// What an act never commits, as prefixes relative to the repo top `top` (each only when inside it): the docs root, and from
// 2.8.0 the data root's state/ and statistics/ - the receipt is written into state/approvals/ moments before the act, and
// counting it would inflate the trivial bar and the spec: check (git ignores both through the data root's .gitignore, which
// a repo set up by hand may lack).
export function ownPrefixes(ctx: UngatedCommitContext, top: string) {
  const real = (p: string) => { try { return fs.realpathSync.native(p); } catch { return p; } };
  const base = real(ctx.root);
  const dirs = [path.resolve(base, ctx.docsRootEnv())];
  if (ctx.layout) dirs.push(path.resolve(base, ctx.layout.dataRoot(), 'state'), path.resolve(base, ctx.layout.dataRoot(), 'statistics'));
  return dirs.map((d) => path.relative(top, real(d)).split(path.sep).join('/'))
    .filter((r) => r && r !== '..' && !r.startsWith('../') && !path.isAbsolute(r)).map((r) => `${r}/`);
}

// Is this quote the user's own words (C3, N02)? Its parts (the quote cut at '...') are whole words of one turn the user typed
// (a slash command's args included; a side agent's note, a peer message and a compaction summary are no typed turn) or of
// an ask answer a person gave - an answer a hook gave (`user` false) is nobody's words. The quote's own consent is judged
// apart by consentIn. A part's place in the turn is read too (C17): an act verb of the gate's own class inside the place,
// refused by the turn's own clause around it ('don't push it yet'), makes it no place - a quote cut out of a refusal is not
// the user's yes. The turn has no cap and no foreign-letter check: those stay on the quote.
export function quoteTyped(ctx: UngatedCommitContext, quote: string, scan: Scan, gate: string | undefined) {
  const parts = straightText(quote).split(ELLIPSIS_GAP).map(matchKey).filter(Boolean);
  if (!parts.length) return false;
  const places = parts.map(partPlace);
  const turns = [...scan.typedRaw.map((t) => t.text), ...scan.answers.filter((a) => a.user).map((a) => a.text)];
  return turns.some((text) => turnHolds(ctx, turnView(text, gate), places));
}

// True when an own-class act verb or a generic yes that lies whole inside [from, to) of the turn is refused by its clause.
function actRefusedIn(ctx: UngatedCommitContext, view: TurnView, from: number, to: number) {
  if (view.clean === null) {
    view.clean = view.raw.replace(POSITIVE_IDIOM, (m) => ' '.repeat(m.length));
    view.bounds = clauseBoundsOf(view.clean);
  }
  // act words of a name ('src/commit.ts') are no place for a quoted word, unless a word of its own stands in the place too
  let names = 0;
  let words = 0;
  for (const scanner of ctx.ACT_SCANNERS) {
    scanner.lastIndex = from;
    for (let m = scanner.exec(view.clean); m && m.index + m[0].length <= to; m = scanner.exec(view.clean)) {
      const slices = actSlices(view.clean, (view.bounds as number[]), m);
      // 'hold off on the push' names the noun after a stop word: that is the refusal, not a noun use
      const word = m[0].trim();
      const role = nameRole(view.clean, m);
      if (role === 'word') words++; else names++;
      if (!(isOwnAct(view.gate, word, slices.after) || GENERIC_CONSENT.test(word)) || (actIsNoun(slices, m) && !STOP_BEFORE.test(slices.before))) continue;
      if (actNegated(view.clean, (view.bounds as number[]), m, slices) && !(role === 'name' && clearFile(view.clean, m))) return true;
    }
  }
  return names > 0 && words === 0;
}

// Each part sits at its first place that no refusal covers, after the end of the one before it: one pass, no backtracking.
function turnHolds(ctx: UngatedCommitContext, view: TurnView, places: RegExp[]) {
  let from = 0;
  for (const place of places) {
    place.lastIndex = from;
    let end = -1;
    let m = place.exec(view.raw);
    while (m && end === -1) {
      if (!actRefusedIn(ctx, view, m.index, m.index + m[0].length)) end = m.index + m[0].length;
      else { place.lastIndex = m.index + 1; m = place.exec(view.raw); }
    }
    if (end === -1) return false;
    from = end;
  }
  return true;
}

// Which skills ran in THIS session, by bare name, is the whole-session transcript scan's to say: the model's Skill call,
// or the harness's `<command-name>` row a skill the user TYPED leaves (measured: slash-run loops, zero Skill events). Only
// the NAME proves a review: any skill load once passed for one, so a receipt could claim a review that never ran
// (2026-10-22). The tool-usage ledger is no evidence (the user's 'Fix ALL left gaps', 2026-10-22): its row is written at
// PreToolUse and carries no target, no result and no refusal, so a review past the transcript scan is a review to run again.
// The reviews a VERIFIED line names, and of those the ones no run in this session meets, both sides read by kind -
// `verify-code` is met by `task-verify-code`, never by another skill.
// a name with no kind is none: a prelude without the review words gives every name null, and null matched null (review 2026-10-23)
export const reviewsNamed = (ctx: UngatedCommitContext, line: unknown) => [...new Set(([...String(line).matchAll(REVIEW_NAMED_RE)].map((m) => ctx.reviewKind(m[0])).filter(Boolean) as string[]))];
