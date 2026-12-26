// guard-read-whole-file-rules.mts - the cumulative range cap and the convention-rule notice of guard-read-whole-file-command.mts.
// A part of that command: it keeps no per-run state, reads the cell where it needs the run, and does no work at load.
import fs from 'node:fs';
import os from 'node:os';
import pathMod from 'node:path';
import { guardReadWholeFileState } from './guard-read-whole-file-state.mts';
import { createRequire } from 'node:module';
import { SMALL_RANGE_LINES } from './guard-read-whole-file-constants.mts';
import { navHint, treeState } from './guard-read-whole-file-heredoc.mts';
import { blockCall, docsRootEnv, isVar } from './guard-read-whole-file-base.mts';
import type { CdMatch } from './guard-read-whole-file-types.mts';
const require = createRequire(import.meta.url);

// One per-session state file, shared by the cumulative read cap and the convention-rule announcer.
const stateFileOf = (sessionId: unknown): string => pathMod.join(os.tmpdir(), `guard-read-${String(sessionId || 'nosession').replace(/[^\w-]/g, '')}.json`);
const sessionStateFile = (): string => stateFileOf(guardReadWholeFileState.payload.session_id);
const rangeLogOf = (stateFile: string): string => stateFile.replace(/\.json$/, '-ranges.jsonl');
// The main session was compacted, so what its earlier ranges read has left the context: a row that restarts its count.
// The session-start hook calls this, so it takes the session id and reads none of this guard's per-run state. A write
// that fails leaves the old count, which is the stricter one.
export function markRangesCompacted(sessionId: unknown): void {
  try { fs.appendFileSync(rangeLogOf(stateFileOf(sessionId)), JSON.stringify({ compact: true, ag: 'main' }) + '\n'); } catch { /* the old count stands */ }
}

// ---- the cumulative range cap, ONE rule for the Read tool and the shell's literal spans ---------------------------
// Merge this range into the coverage of the file; past CAP of its lines the remainder goes through the navigation
// server - two half-splits reconstructing the file are the whole-file read in two calls (measured). The ranges are ROWS
// appended to a per-session log before the verdict, never a read-merge-write of one object, which four parallel Reads
// of a file's quarters each passed against an empty state (8 of 10 trials, audit 2026-10-08). Each check replays the log
// up to its own row in append order, every earlier row judged by this same rule, so a row past the cap counts nothing
// and the last of a parallel batch sees the rows before it. The file is keyed by its real path (`./big.ts` reset the
// coverage `big.ts` had). Audit 2026-10-10 C11: a row counts only for the SAME actor (the main session, or one seat by
// its agent id - a seat's first read was blocked on its parent's and its siblings' rows, sessions 5e550118, 5e550047,
// 5e550116) and the SAME file version (mtime and line count - rows read before an edit, one past the new EOF, blocked a
// 15% read at 90%), and a shell span (`sed -n a,bp`, `head`, `tail`, `awk 'NR>=a && NR<=b'`) is a row like a Read's:
// the cap was per route, and `sed -n` / `awk NR` read the rest of a file the Read half had just refused (5e550065,
// 5e550025, 5e550039, 5e550066).
export const CAP = 0.6;
// Seats the cap does not bind (audit 2026-10-14 HK16, the user's ruling): code-quality-analyzer reads code to judge it,
// and over 2026-10-07..14 its 85 runs made 143 of the 277 range-cap blocks (and 290 of all 588 read-guard blocks), while
// the verifiers made 9. The size and sweep gates still bind it. Bare or the house's own prefix - another plugin's seat
// of that name is not ours.
const RANGE_CAP_EXEMPT_SEATS = new Set(['code-quality-analyzer']);
const rangeCapExempt = () => guardReadWholeFileState.payload.agent_id !== undefined && guardReadWholeFileState.payload.agent_id !== null
  && RANGE_CAP_EXEMPT_SEATS.has(String(guardReadWholeFileState.payload.agent_type || '').replace(/^alfred-code:/, ''));
const fileVersion = (abs: string, lineCount: number): string => { try { return `${Math.floor(fs.statSync(abs).mtimeMs)}:${lineCount}`; } catch { return `?:${lineCount}`; } };
export function rangeCap(abs: string, shown: string, lineCount: number, a: number, b: number) {
  let fileKey = abs;
  try { fileKey = fs.realpathSync(abs); } catch { /* as resolved */ }
  const ver = fileVersion(fileKey, lineCount);
  const rangeLog = rangeLogOf(sessionStateFile());
  const rowId = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  try { fs.appendFileSync(rangeLog, JSON.stringify({ f: fileKey, a, b, id: rowId, ag: guardReadWholeFileState.actorKey, v: ver }) + '\n'); } catch { /* best-effort */ }
  // State hygiene when this guard writes its state (hook-prelude.mts sweepStale, audit 2026-10-08 S9): its session files
  // past 7 days go.
  try { const pre = require('./hook-prelude.mts') as typeof import('./hook-prelude.mts'); if (typeof pre.sweepStale === 'function') pre.sweepStale(os.tmpdir(), 'guard-read-'); } catch { /* no prelude */ }
  const mergeIn = (merged: Array<[number, number]>, x: number, y: number): Array<[number, number]> => {
    const out = merged.concat(([[x, y]] as Array<[number, number]>)).sort((p, q) => p[0] - q[0]);
    const m: Array<[number, number]> = [];
    for (const iv of out) { const last = m[m.length - 1]; if (last && iv[0] <= last[1] + 1) last[1] = Math.max(last[1], iv[1]); else m.push([iv[0], iv[1]]); }
    return m;
  };
  const coverOf = (m: Array<[number, number]>) => m.reduce((n, [x, y]) => n + (y - x + 1), 0);
  let merged: Array<[number, number]> = [];
  let prior: Array<[number, number]> | null = null; // the coverage before this range - what the cap still leaves readable
  let mine = false;
  try {
    for (const line of fs.readFileSync(rangeLog, 'utf8').split('\n')) {
      let row;
      try { row = JSON.parse(line); } catch { continue; }
      if (row && row.compact === true && row.ag === guardReadWholeFileState.actorKey) merged = [];
      // a row written before 2026-10-10 carries no actor or version: the main session's, of this version
      if (!row || row.f !== fileKey || (row.ag || 'main') !== guardReadWholeFileState.actorKey || (row.v && row.v !== ver)) continue;
      if (Math.min(row.b, lineCount) < row.a) continue; // a range past the end of the file read nothing
      const next = mergeIn(merged, row.a, Math.min(row.b, lineCount));
      if (row.id === rowId) { prior = merged; merged = next; mine = true; break; }
      if (coverOf(next) <= lineCount * CAP) merged = next; // an earlier row past the cap was blocked, or was a short range the cap lets by: neither counts
    }
  } catch { /* no log - this range alone */ }
  if (!mine) { prior = merged; merged = mergeIn(merged, a, b); }
  const covered = coverOf(merged);
  if (covered <= lineCount * CAP || b - a + 1 <= SMALL_RANGE_LINES || rangeCapExempt()) return;
  // A file the working tree ADDS is under review whole - a verifier seat left half of a new 251-line test file unread
  // behind this cap (audit 2026-10-10, session 5e550060) - so its ranges complete it. A changed file names its diff.
  const state = treeState(fileKey);
  if (state === 'new') return;
  global.BLOCK_DETAIL = { branch: 'range-cap', covered: Math.round((100 * covered) / lineCount) };
  blockCall(guardReadWholeFileState.payload, 'route',
    `Blocked: ranged reads of ${shown} now cover ${Math.round((100 * covered) / lineCount)}% of its ${lineCount} lines in this ${guardReadWholeFileState.actorKey === 'main' ? 'session' : 'seat'} -\n` +
      `ranges of one file may cover at most ${Math.round(CAP * 100)}% of it, on the Read tool and the shell's sed -n / head / tail / awk NR\n` +
      `alike: reconstructing a large file from splits is the whole-file read the guard exists to stop\n` +
      `(measured: 2-3-call splits rebuilt 7 blocked files in one run). Read the located symbol's range, never halves.\n` +
      // the lines the cap still leaves (audit 2026-10-11 SD16, 5e550007: the denied Read held the decisive line, and a
      // targeted 24-line range would have passed at 31% - the denial never said how much was left)
      `${Math.max(0, Math.floor(lineCount * CAP) - coverOf(prior || []))} of its ${lineCount} lines are still readable by range here - spend them on the located\n` +
      `function's own lines (a grep -n of its name gives the start), not on the rest of this request.\n` +
      (state === 'changed' ? `Reviewing this change? Its diff is the review route: git diff HEAD -- '${shown}'\n` : '') +
      `A file with nothing to locate (a data table, a message map): grep -n '<the key you need>' '${shown}', then that range.\n` +
      `For the remainder:\n` + navHint(shown),
    `read the located symbol's range with offset and limit - grep -n '<symbol>' '${shown}' gives its start`,
  );
}

// The path-scoped convention rules attach on a Read / Write / Edit of a matching file and on a Bash command that counts as
// a READ of one (`cat` or `head` on a single file - code.claude.com/docs/en/memory, re-read 2026-10-14), never on a shell
// WRITE. Under a Bash-first working mode an edit therefore never attaches them: measured with a control for the first
// time, 19 Bash calls naming `.cs` files produced 0 attachments, while the session's single
// Read-tool call on a `.cs` file attached BOTH `.cs`-scoped rules 0.94 s later - so the C# rule was
// absent for the whole DESIGN, PLAN and GATE phase of a C# build. Corroborated at 0 attaches over
// 123 `.md` write targets and 54 authored docs. This hook already runs on every Bash call and
// already parses the extension, so it is the one place that can close the gap: it names the rule
// that governs the file, ONCE per rule per session, as non-blocking additionalContext.
const CONVENTION_RULES: Array<[RegExp, string]> = [
  // Twin of the rule's paths (Designer + *Form.cs + *Form.*.cs); case-SENSITIVE so Platform.cs / Transform.cs stay plain C#.
  // An EF migration's `*.Designer.cs` under Migrations/ is schema work, never a form (audit 2026-10-14 RU12).
  [/^(?!.*(?:^|\/)Migrations\/).*(?:\.Designer\.cs\b|\w*Form(\.[^\s\/]+)?\.cs\b)/, 'winforms-conventions.md'],
  // Twin of sql-conventions.md's `**/Migrations/**/*.cs`: an EF migration is schema work (audit 2026-10-14 RU12).
  [/(?:^|\/)Migrations\/(?:[^\s\/]+\/)*[^\s\/]+\.cs$/, 'sql-conventions.md'],
  [/\.cs\b/i, 'csharp-conventions.md'],
  [/\.xaml\b/i, 'wpf-conventions.md'],
  // Twin of the rule's own `paths:`. The suffixes are the pre-v20 spelling; the directory shapes are
  // the current one - the Angular style guide now recommends suffix-less names, and the rule matches
  // `**/src/app/**/*.ts` for exactly that reason, so a write to `src/app/user-profile.ts` was being
  // announced as typescript-conventions.md alone.
  // Audit 2026-10-30 RU-03: both rows widened to every glob of the two rules - a template (`*.component.html`, an Ionic
  // `home.page.html` under src/app), `angular.json`, `src/global.scss`, `src/theme/**/*.scss` and the src/app / src/lib
  // stylesheets were never named on the shell route.
  [/\.(component|service|directive|pipe|guard|resolver|module|routes)\.ts\b|\.component\.html\b|(?:^|[\s"'=\/])angular\.json$|(?:^|[\s"'=\/])src\/(?:app|lib)\/[^\s"';|&]*\.(?:tsx?|html)\b/i, 'angular-conventions.md'],
  [/\.(component|global)\.(scss|css)\b|\bstyles\.(scss|css)\b|(?:^|[\s"'=\/])src\/(?:global\.scss|theme\/[^\s"';|&]*\.scss|(?:app|lib)\/[^\s"';|&]*\.(?:scss|css))\b/i, 'angular-styling-conventions.md'],
  [/\.tsx?\b/i, 'typescript-conventions.md'],
  [/\.(jsx?|mjs|cjs)\b/i, 'javascript-conventions.md'],
  [/\.sql\b/i, 'sql-conventions.md'],
  // Twin of the rule's own `paths:` - containers, compose, the three pipeline families, deploy scripts and env templates.
  [/\bDockerfile\b|\b(docker-)?compose[^\s]*\.ya?ml\b|\.github\/workflows\/[^\s]+\.ya?ml\b|\.github\/actions\/(?:\S+\/)?action\.ya?ml$|(?:^|\/)azure-pipelines[^\s\/]*\.ya?ml$|(?:^|\/)\.gitlab-ci\.yml$|(?:^|\/)deploy[^\s\/]*\.(?:sh|ps1)$|(?:^|\/)[^\s\/]*\.env\.(?:example|template)$/i, 'devops-conventions.md'],
  [/\.md\b/i, 'markdown-docs.md'],
];
// The announcement is HELD until the call is allowed, and only then marked as said: a denial and an
// injection are two different answers to the same tool call, and a rule announced into a turn that
// was blocked would be spent on a command that never ran.
// A command that only READS governed files does not need the rule - and worse, announcing there
// SPENDS it: the announcement is once per rule per session, so an inventory `sed -n '1,20p'` over
// every SKILL.md marked markdown-docs said, and the authoring Write minutes later got nothing.
// Measured twice, on an `awk | head -c 900` and on a `sed -n '1,20p'` loop, each re-paid across
// the following messages. So: a write verb or a redirection into a file, or no announcement.
// And the extension is read off the write TARGET, never off the command line: matching anywhere in
// the text named javascript-conventions.md for `node <installer>/stamp-compare.js > out.txt` - the
// EXECUTED script, not a write - in 3 of 5 measured bundles, and `2>/dev/null` on a read-only `find`
// tested TRUE as 'a redirection into a path' and spent the once-per-session announcement.
export const shellWordsOf = (s: unknown): string[] => {
  const out: string[] = [];
  let cur = ''; let q = null; let started = false;
  for (let i = 0; i < String(s).length; i++) {
    const c = (String(s)[i] as string);
    if (q) { if (c === q) q = null; else cur += c; started = true; continue; }
    if (c === '"' || c === '\'') { q = c; started = true; continue; }
    if (/\s/.test(c)) { if (started) { out.push(cur); cur = ''; started = false; } continue; }
    cur += c; started = true;
  }
  if (started) out.push(cur);
  return out;
};
// A sed/perl SCRIPT is an argument, not a path - `sed -i '' 's/a/b/' f.cs` names ONE target.
const SED_SCRIPT_ARG = /^(?:[sy]\/|\/.*\/[a-z]*$|\d*,?\$?[dpq=]$)/;
const RUN = '[^|;&\\n]*';
function writeTargets(text: string): string[] {
  const out: string[] = [];
  const add = (t: unknown) => {
    const v = String(t).replace(/^["']|["']$/g, '');
    if (v && !v.startsWith('-') && !SED_SCRIPT_ARG.test(v) && !out.includes(v)) out.push(v);
  };
  const words = (s: unknown) => shellWordsOf(s).forEach(add);
  // A `>` inside a quoted span is text - a sed or perl script argument, a `<name>.spec.ts` placeholder in a quoted
  // `perl -e` - never a redirect (audit 2026-10-10, session 5e550034: the notice named typescript-conventions.md off one).
  let quoted: Array<[number, number]> = [];
  try { quoted = (require(pathMod.join(import.meta.dirname, 'shell-writes.mts')) as typeof import('./shell-writes.mts')).quotedSpans(text); } catch { quoted = []; }
  const inQuotes = (i: number) => quoted.some(([a, b]) => i >= a && i < b);
  // stdout into a path. A leading fd (`2>`, `&>`) and an fd target (`>&2`) are not a file write.
  for (const m of text.matchAll(/(?:^|[^>&\d])1?>>?\s*(?!&)("[^"]*"|'[^']*'|[^\s;|&()<>]+)/g)) if (!inQuotes(m.index + m[0].indexOf('>'))) add(m[1]);
  for (const m of text.matchAll(new RegExp(`\\btee\\b(${RUN})`, 'g'))) words(m[1]);
  for (const m of text.matchAll(new RegExp(`\\b(?:sed|perl)\\b((?=${RUN}\\s-[A-Za-z]*i\\b)${RUN})`, 'g'))) words(m[1]);
  for (const m of text.matchAll(new RegExp(`\\b(?:cp|mv|install|rsync)\\b(${RUN})`, 'g'))) {
    const w = shellWordsOf(m[1]).filter((x) => x && !x.startsWith('-'));
    if (w.length) add(w[w.length - 1]); // the DESTINATION is the write; the source is a read
  }
  for (const m of text.matchAll(new RegExp(`\\b(?:touch|patch)\\b(${RUN})`, 'g'))) words(m[1]);
  for (const m of text.matchAll(new RegExp(`\\bgit\\s+(?:apply|checkout|restore|mv)\\b(${RUN})`, 'g'))) words(m[1]);
  for (const m of text.matchAll(/(?:writeFileSync|appendFileSync)\s*\(\s*(["'][^"']*["'])/g)) add(m[1]);
  for (const m of text.matchAll(/\bopen\s*\(\s*(["'][^"']*["'])\s*,\s*["'][wax]/g)) add(m[1]);
  return out;
}
// A rule that is not INSTALLED cannot be read: one measured bundle was told to read
// `javascript-conventions.md` in a project that has no JS and never installed that rule. A COPIED hook's
// sibling directory is the install's rules dir (`.claude/hooks/` -> `.claude/rules/`); a plugin-launched
// one's sibling is the plugin's `stack/rules` - the whole catalog, which named `winforms-conventions.md` to
// a project that never installed it (the 2026-09-26 benchmark pilot) - so only a `.claude/hooks` sibling
// counts, beside the project's own `.claude/rules`. With no rules directory anywhere this cannot be told,
// and the announcement is made rather than dropped.
const copiedSibling = pathMod.basename(import.meta.dirname) === 'hooks' && pathMod.basename(pathMod.dirname(import.meta.dirname)) === '.claude';
const ruleInstalled = (rule: string): boolean => {
  let known = false;
  for (const d of [...(copiedSibling ? [pathMod.join(import.meta.dirname, '..', 'rules')] : []), ...guardReadWholeFileState.anchorDirs.map((a) => pathMod.join(a, '.claude', 'rules'))]) {
    if (!fs.existsSync(d)) continue;
    known = true;
    if (fs.existsSync(pathMod.join(d, rule))) return true;
  }
  return !known;
};
const ruleAt = (rule: string): string | null => {
  if (guardReadWholeFileState.loaded === undefined) {
    try {
      const r = (require('./rules-session-command.mts') as typeof import('./rules-session-command.mts')).rulesFor(guardReadWholeFileState.anchorDirs[0] || process.cwd());
      const served = [...r.scoped, ...r.always].map((x) => ([`${x.name}.md`, x.rel] as [string, string]));
      guardReadWholeFileState.loaded = r.hasStore ? new Map([...r.natives.map((n) => ([`${n}.md`, `.claude/rules/${n}.md`] as [string, string])), ...served]) : null;
    } catch { guardReadWholeFileState.loaded = null; }
  }
  return guardReadWholeFileState.loaded ? guardReadWholeFileState.loaded.get(rule) || null : ruleInstalled(rule) ? `.claude/rules/${rule}` : null;
};
// The generated docs root is not governed by markdown-docs.md - the rule's own body says so - and
// neither is the install's own `.claude/` tree, so a `.md` target there names no rule - not even one
// whose pattern its NAME happens to carry (`next.js-upgrade.md`, `Dockerfile.md`): that would spend the
// rule's once-per-session announcement on a docs note.
// The docs root is RESOLVED, not assumed: hard-coding `.claude/` meant that with a docs root of
// `docs` (a pre-2.8.0 ALFRED_CODE_DOCS_PATH an update has not drained yet) a write to
// a doc under `docs/` still drew the announcement the rule says does not apply.
export const escapeRe = (v: unknown): string => String(v).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export function announceRules(text: string, extra: Array<[string, number] | string> = [], cds: CdMatch[] = []) {
  const docsRel = docsRootEnv().replace(/^\.\//, '').replace(/\/+$/, '');
  const ungoverned = (t: string) => guardReadWholeFileState.UNGOVERNED_MD.test(` ${t}`) || t.includes('.claude/') || t.includes(`${docsRel}/`);
  // A write outside the project - the session scratchpad, a temp folder - is governed by no rule of this project's
  // (audit 2026-10-10, session 5e550053: a heredoc into the scratchpad drew javascript-conventions.md).
  const root = process.env.CLAUDE_PROJECT_DIR || guardReadWholeFileState.payload.cwd || '';
  const real = (p: string) => { try { return fs.realpathSync(p); } catch { return p; } };
  const roots = root ? [...new Set([pathMod.resolve(root), real(pathMod.resolve(root))])] : [];
  // A target is resolved where the shell stands when it is written: after `cd /tmp && cat > x.ts` the write is in /tmp,
  // never the project (audit 2026-10-10, session 5e550033). `cds` are shell-writes.mts's, indexed into the same text.
  const cdBefore = (at: number) => {
    let d = null;
    for (const c of cds) if (at >= 0 && c.index < at) d = c[1] || c[0];
    return d && d !== '-' && !String(d).includes('$') ? d : null;
  };
  const inProject = (t: string, at: number = -1) => {
    if (!roots.length || isVar(t)) return true;
    const cd = cdBefore(at);
    const base = cd ? pathMod.resolve(guardReadWholeFileState.anchorDirs[0] || root, guardReadWholeFileState.nativePath(cd)) : (guardReadWholeFileState.anchorDirs[0] || root);
    const abs = pathMod.resolve(base, guardReadWholeFileState.nativePath(t));
    const absReal = pathMod.join(real(pathMod.dirname(abs)), pathMod.basename(abs));
    return [abs, absReal].some((a) => roots.some((r) => a === r || a.startsWith(r + pathMod.sep)));
  };
  const targets = [...writeTargets(String(text)).map((t) => ([t, String(text).indexOf(t)] as [string, number])), ...extra.map((e) => (Array.isArray(e) ? e : ([e, -1] as [string, number])))]
    .filter(([t, at]) => inProject(t, at)).map(([t]) => t);
  if (!targets.length) return;
  const hit: string[] = [];
  for (const t of targets) for (const [re, rule] of CONVENTION_RULES)
    if (re.test(t) && !hit.includes(rule) && !(/\.md\b/i.test(t) && ungoverned(t))) hit.push(rule);
  if (!hit.length) return;
  let state: { __rules?: string[] } = {};
  const f = sessionStateFile();
  try { state = JSON.parse(fs.readFileSync(f, 'utf8')); } catch { /* fresh state */ }
  const said = state.__rules || [];
  const fresh = hit.filter((r) => !said.includes(r) && ruleAt(r));
  if (!fresh.length) return;
  const flush = () => {
    try {
      let cur: { __rules?: string[] } = {};
      try { cur = JSON.parse(fs.readFileSync(f, 'utf8')); } catch { /* fresh state */ }
      cur.__rules = (cur.__rules || []).concat(fresh);
      fs.writeFileSync(f, JSON.stringify(cur));
    } catch { /* best-effort */ }
    process.stdout.write(JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        additionalContext: `This command touches files governed by ${fresh.map((r) => `\`${ruleAt(r)}\``).join(' and ')}. `
          + `A path-scoped rule never attaches on a shell write, so this command did not load it - `
          + `read the rule and load the house-style skill it names before the next edit to those files.`,
      },
    }));
  };
  const exit: typeof process.exit = process.exit.bind(process);
  process.exit = ((code?: number | string | null) => { if (code === 0 && !global.BLOCK_VERDICT) flush(); exit(code); }) as typeof process.exit;
}
