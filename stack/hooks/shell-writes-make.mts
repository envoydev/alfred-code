// shell-writes-make.mts - make recipes: a Makefile's rules and variables (makefileOf) and the shell text a `make` call runs (makeRun).
// A part of shell-writes.mts, whose head says what the reader is for and which re-exports the names its callers use.
import path from 'node:path';
import type { MakefileInfo, MakeRule, Run, ScriptCwd, UnreadFile } from './shell-writes-types.mts';
import { MAKE_DEPTH, MAKE_EXPANSIONS, MAKE_INCLUDES, MAKE_TARGETS, MAKEFILES } from './shell-writes-constants.mts';
import { exists, makefileText, normPath } from './shell-writes-effects.mts';
import { isVar } from './shell-writes-quote.mts';
import { ASSIGN } from './shell-writes-words-constants.mts';

// A Makefile: its rules { targets -> { prereqs, recipe[] } }, its first target, and its simple variables. `include`
// lines are followed (literal paths, 3 deep); a file the budget cannot hold, or the parse cannot, is unread.
function makefileOf(run: Run, file: string, depth = 0): MakefileInfo | null {
  if (run.makefiles.has(file)) return run.makefiles.get(file) as MakefileInfo | null;
  const read = makefileText(run, file);
  let res: MakefileInfo | null;
  // a parse that throws leaves this Makefile unread, never the line that runs it
  try { res = read === null || read.unread ? read : makefileRules(run, file, read.text, depth); }
  catch { res = { unread: true, path: file, why: 'a Makefile the reader could not parse' }; }
  run.makefiles.set(file, res);
  return res;
}
// What a Makefile's text holds; an include is read as a file of its own.
function makefileRules(run: Run, file: string, source: string, depth: number): MakefileInfo {
  const lines = source.replace(/\\\r?\n/g, ' ').split(/\r?\n/);
  const rules = new Map<string, MakeRule>();
  const vars = new Map<string, string>();
  let first: string | null = null;
  let current: MakeRule[] | null = null;
  let includesUnread = false;
  for (const line of lines) {
    if (line.startsWith('\t')) { if (current) for (const r of current) r.recipe.push(line.slice(1)); continue; }
    const text = line.replace(/(^|[^\\])#.*$/, '$1');
    if (!text.trim()) continue;
    current = null;
    const inc = /^[ \t]*-?include[ \t]+(.+)$/.exec(text);
    if (inc) {
      for (const f of (inc[1] as string).trim().split(/[ \t]+/)) {
        if (/[$*?[]/.test(f) || depth >= MAKE_INCLUDES) { includesUnread = true; continue; }
        const sub = makefileOf(run, path.resolve(path.dirname(file), f), depth + 1);
        if (!sub || sub.unread) { if (sub && sub.unread) includesUnread = true; continue; }
        for (const [t, r] of sub.rules) if (!rules.has(t)) rules.set(t, r);
        for (const [k, v] of sub.vars) if (!vars.has(k)) vars.set(k, v);
        if (!first) first = sub.first;
      }
      continue;
    }
    const v = /^[ \t]*(?:override[ \t]+|export[ \t]+)?([A-Za-z_][\w.-]*)[ \t]*(?:::=|:=|\?=|\+=|!=|=)[ \t]*(.*)$/.exec(text);
    if (v && !/^[^=]*:[^=]/.test(text.slice(0, text.indexOf('=')) + ' ')) { vars.set(v[1] as string, (v[2] as string).trim()); continue; }
    const r = /^([^:=#\t][^:=#]*?)[ \t]*::?(?!=)(.*)$/.exec(text);
    if (!r) continue;
    const semi = (r[2] as string).indexOf(';');
    const prereqs = (semi < 0 ? (r[2] as string) : (r[2] as string).slice(0, semi)).trim().split(/[ \t]+/).filter(Boolean).filter((p) => p !== '|');
    current = [];
    for (const t of (r[1] as string).trim().split(/[ \t]+/)) {
      if (!t) continue;
      const rule: MakeRule = rules.get(t) || { prereqs: [], recipe: [] };
      for (const item of prereqs) rule.prereqs.push(item);
      if (semi >= 0) rule.recipe.push((r[2] as string).slice(semi + 1));
      rules.set(t, rule);
      current.push(rule);
      if (!first && !t.startsWith('.') && !t.includes('%')) first = t;
    }
  }
  return { rules, vars, first, includesUnread, dir: path.dirname(file), path: file };
}
const FILE_VALUES: ReadonlyMap<string, string> = new Map(); // no variable given: the file's own values
// The shell text `make` runs: each recipe line in its own subshell, prerequisites first, `$(VAR)` read from the command
// line's `VAR=value` and from the file's simple variables, `$$` a dollar, `$@` / `$<` / `$^` the rule's own names. A
// recipe the two values read apart is given once for each. `make -n` runs nothing.
export function makeRun(run: Run, argv: string[], cwd: string): ScriptCwd[] | UnreadFile {
  let dir = cwd;
  let file: string | null | undefined = null;
  const goals: string[] = [];
  const set = new Map<string, string>(); // `make NAME=value`: the command line's value wins over the file's; the file's is judged too
  for (let k = 0; k < argv.length; k++) {
    const a = argv[k] as string;
    if (a === '-C' || a === '--directory') { const v = argv[++k]; if (v && !isVar(v)) dir = path.resolve(dir, normPath(v)); continue; }
    if (a.startsWith('--directory=')) { dir = path.resolve(dir, normPath(a.slice(12))); continue; }
    if (a.startsWith('-C') && a.length > 2 && !a.startsWith('--')) { dir = path.resolve(dir, normPath(a.slice(2))); continue; }
    if (a === '-f' || a === '--file' || a === '--makefile') { file = argv[++k]; continue; }
    if (/^--(?:file|makefile)=/.test(a)) { file = a.slice(a.indexOf('=') + 1); continue; }
    if (/^-f./.test(a)) { file = a.slice(2); continue; }
    if (/^-[bBdeikLmpqrRsStvw]*n/.test(a) || /^--(?:just-print|dry-run|recon)$/.test(a)) return [];
    if (a === '-I' || a === '-o' || a === '-W' || a === '--include-dir' || a === '--old-file' || a === '--what-if') { k++; continue; }
    if (a === '-j' || a === '-l') { if (/^\d+$/.test(argv[k + 1] || '')) k++; continue; }
    if (a.startsWith('-')) continue;
    if (ASSIGN.test(a)) { const eq = a.indexOf('='); set.set(a.slice(0, eq).replace('+', ''), a.slice(eq + 1)); continue; }
    goals.push(a);
  }
  let mf: MakefileInfo | null = null;
  if (file) mf = makefileOf(run, path.resolve(dir, normPath(file)));
  else for (const f of MAKEFILES) if (exists(run, path.join(dir, f))) { mf = makefileOf(run, path.join(dir, f)); break; }
  if (!mf) return [];
  if (mf.unread) return { unread: true, path: mf.path, why: mf.why };
  if (!goals.length && mf.first) goals.push(mf.first);
  const lines: string[] = [];
  const seen = new Set<string>();
  let missing = false;
  const expand = (text: string, target: string, rule: MakeRule, given: ReadonlyMap<string, string> = set): string => {
    let t = text.replace(/\$\$/g, '\u0000');
    for (let pass = 0; pass < MAKE_EXPANSIONS && /\$[({@<^]/.test(t); pass++) {
      t = t.replace(/\$@/g, target).replace(/\$</g, rule.prereqs[0] || '').replace(/\$\^/g, rule.prereqs.join(' '))
        .replace(/\$\(([A-Za-z_][\w.-]*)\)|\$\{([A-Za-z_][\w.-]*)\}/g, (m: string, a: string | undefined, b: string | undefined) => {
          const k = (a || b) as string;
          if (k === 'MAKE' || k === 'MAKE_COMMAND') return 'make';
          if (k === 'CURDIR') return mf.dir;
          if (given.has(k)) return given.get(k) as string;
          // the environment gives a variable the file does not set, and HOME always stands there: the shell's own form, which each guard reads
          return mf.vars.has(k) ? (mf.vars.get(k) as string) : k === 'HOME' && !set.has(k) ? '${HOME}' : m;
        });
    }
    return t.replace(/\u0000/g, '$');
  };
  const walk = (target: string, d: number): void => {
    if (seen.has(target) || seen.size >= MAKE_TARGETS || d > MAKE_DEPTH) return;
    seen.add(target);
    const rule = mf.rules.get(target);
    if (!rule) { if (mf.includesUnread) missing = true; return; }
    for (const p of rule.prereqs) walk(p, d + 1);
    for (const line of rule.recipe) {
      const body = line.replace(/^[ \t@+-]+/, '');
      if (!body.trim()) continue;
      const run = expand(body, target, rule);
      lines.push(`( ${run} )`);
      const own = set.size ? expand(body, target, rule, FILE_VALUES) : run;
      if (own !== run) lines.push(`( ${own} )`);
    }
  };
  for (const g of goals) walk(g, 0);
  if (missing) return { unread: true, path: mf.path, why: 'a target from an include it could not read' };
  return lines.length ? [{ text: lines.join('\n'), cwd: mf.dir }] : [];
}
