// shell-writes-vars.mts - the variable expander: what a word names once the shell has expanded it (shellVars, VAR_BINDERS).
// A part of shell-writes.mts, which re-exports every name it exported; it loads once beside it. What the module is for: see its head.
import { type AssignEvent, type Cd, homeDir, nativePath, type Parsed, type Pwd, type ShellVars, type VarOpts, type VarRegion } from './shell-writes-constants.mts';
import { dequote, unquote } from './shell-writes-quote.mts';
import { anchorer } from './shell-writes-words.mts';

// ---- the variable expander: the ONE home (audit 2026-10-30 a0; HK-04, HK-10, HK-13) --------------------------------
// What a word names once the shell has expanded it, read from the command's own text: `$NAME` / `${NAME}` (its `:-`,
// `-`, `:?`, `?`, `:=` forms name the variable when it is set), a leading `~`, `$HOME` / `$USERPROFILE` (PowerShell's
// `$env:USERPROFILE`, cmd's `%USERPROFILE%` / `%HOMEDRIVE%%HOMEPATH%`), `$PWD` and `$(pwd)` - where the shell stands at
// that word, the cwd moved by every followed `cd` before it (a subshell's cd ends with it) - `$CLAUDE_PROJECT_DIR`, and
// `$(echo <words>)` as its words. A name the command assigned before the word, as a statement of its own, is its value,
// itself expanded at the assignment (`H=$HOME; rm -rf "$H"`); a prefix assignment (`H=/x rm $H`) is that command's
// environment and expands nothing in its own words. What cannot be known stays as written, for the caller to judge as
// unexpanded: an unset name, a loop / `read` / `+=` / arithmetic variable, a computed value, a `cd` past one. The word
// comes in dequoted, so a single-quoted `$` is expanded too - a guard reading it errs toward judging. Every shell guard
// expands through here (the rm, cross-project and secret guards each kept a partial copy: HOME but no PWD, `~` only).
// shellVars(P, opts): P is parseShell's result; `opts.cwd` the shell's start directory, `opts.home` (default the account
// home), `opts.project` ($CLAUDE_PROJECT_DIR), `opts.regions` ([{ from, to, cwd }], gitText's carried scripts, each
// starting from its own directory). Returns { expand(word, at), valueOf(name, at), pwdAt(at) }.
const VAR_BINDERS = [
  // `for D in;` loops over nothing and binds nothing
  /\bfor\s+([A-Za-z_]\w*)\s+in\b(?![ \t]*(?:;|\n|$))/g, /\bselect\s+([A-Za-z_]\w*)\s+in\b/g, /\b([A-Za-z_]\w*)\+=/g, /\blet\s+([A-Za-z_]\w*)/g,
  /\(\(\s*([A-Za-z_]\w*)/g, /\bgetopts\s+\S+\s+([A-Za-z_]\w*)/g, /\bprintf\s+-v\s+([A-Za-z_]\w*)/g,
];
const READ_WORDS = /\b(?:read|mapfile|readarray)\b([^;&|\n]*)/g;
const VAR_DEPTH = 4;
const CD_RESOLVE_MAX = 64;
export function shellVars(P: Pick<Parsed, 'command' | 'cds' | 'assignEvents' | 'bodyEnd'> | null, opts: VarOpts = {}): ShellVars {
  // a binder or a value inside a function body is not sure past it (the second reading takes it)
  const inBody = (at: number): boolean => P?.bodyEnd?.(at) !== undefined;
  const home = opts.home !== undefined ? opts.home : homeDir();
  const events = (P && P.assignEvents) || [];
  const bound = new Set<string>();
  const text = String((P && P.command) || '');
  if (/[$%`~]/.test(text)) {
    // a name set outside every body keeps that value past a body that binds it
    const outer = new Set(events.filter((e) => e.kind === 'set' && !inBody(e.at)).map((e) => e.name));
    const bind = (name: string, at: number): void => { if (!outer.has(name) || !inBody(at)) bound.add(name); };
    for (const re of VAR_BINDERS) for (const m of text.matchAll(re)) bind(m[1] as string, m.index);
    for (const m of text.matchAll(READ_WORDS)) for (const w of (m[1] as string).split(/\s+/)) if (/^[A-Za-z_]\w*$/.test(w)) bind(w, m.index);
  }
  const regions: VarRegion[] = opts.regions && opts.regions.length ? opts.regions : [{ from: 0, to: Infinity, cwd: opts.cwd || null }];
  const regionOf = (at: number): number => { let k = regions.length - 1; while (k > 0 && (regions[k] as VarRegion).from > at) k--; return k; };
  const anchors = new Map<number, (at: number) => string | null>();
  const norm = (t: unknown) => nativePath(unquote(String(t)));
  // a region's cds, each variable target expanded where it stands (a cd past CD_RESOLVE_MAX of them stays as written)
  const anchorOf = (k: number) => {
    if (anchors.has(k)) return anchors.get(k) as (at: number) => string | null;
    const r = regions[k] as VarRegion;
    const own = ((P && P.cds) || []).filter((c) => c.index >= r.from && c.index < r.to);
    const resolved: Cd[] = [];
    let budget = CD_RESOLVE_MAX;
    for (const c of own) {
      const t = c[1];
      if (c.popd || t === undefined || !/[$`~%]/.test(String(t)) || budget-- <= 0) { resolved.push(c); continue; }
      const before = resolved.slice();
      const x = expandWith(String(t), c.index, 1, (q: number) => (r.cwd ? anchorer(before, r.cwd, norm)(q) : null));
      const copy = Object.assign([], c);
      copy[1] = x;
      resolved.push(copy);
    }
    const f = r.cwd ? anchorer(resolved, r.cwd, norm) : () => null;
    anchors.set(k, f);
    return f;
  };
  const pwdAt = (at: number): string | null => anchorOf(regionOf(at))(at);
  // The statement assignments by name, each list in text order, built on the first lookup: a lookup is a binary search
  // for the newest one before the word, never a scan of every assignment - one scan per lookup and level made a 112KB
  // chain of `a=$b;b=$a` over 8,000 rm operands cost 10s (final review 2026-10-30, FB; 0.6s before the expander).
  let byName: Map<string, AssignEvent[]> | null = null;
  const sureBefore = new Map<AssignEvent[], AssignEvent[]>();
  const setBefore = (name: string, at: number): AssignEvent | null => {
    if (!byName) {
      byName = new Map();
      for (let i = 0, n = events.length; i < n; i++) {
        const e = events[i] as AssignEvent;
        if (e.kind !== 'set' || e.prefix) continue;
        const list = byName.get(e.name);
        if (list) list.push(e); else byName.set(e.name, [e]);
      }
      for (const list of byName.values()) for (let i = 1; i < list.length; i++) if ((list[i] as AssignEvent).at < (list[i - 1] as AssignEvent).at) { list.sort((x, y) => x.at - y.at); break; }
    }
    const list = byName.get(name);
    if (!list) return null;
    let lo = 0;
    let hi = list.length - 1;
    let hit: AssignEvent | null = null;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if ((list[mid] as AssignEvent).at < at) { hit = list[mid] as AssignEvent; lo = mid + 1; } else hi = mid - 1;
    }
    // a value set in a body that closed before the word is skipped for the newest sure one, found once per list
    if (hit && hit.until !== undefined && hit.until < at) {
      let sure = sureBefore.get(list);
      if (!sure) sureBefore.set(list, (sure = list.filter((e) => e.until === undefined)));
      let k = sure.length - 1;
      let top = 0;
      while (top <= k) { const mid = (top + k) >> 1; if ((sure[mid] as AssignEvent).at < at) top = mid + 1; else k = mid - 1; }
      return k < 0 ? null : sure[k] as AssignEvent;
    }
    return hit;
  };
  const valueWith = (name: string, at: number, depth: number, pwd: Pwd): string | null => {
    if (depth > VAR_DEPTH || bound.has(name)) return null;
    const ev = setBefore(name, at);
    if (ev) {
      const raw = String(ev.raw !== undefined ? ev.raw : ev.value);
      if (/^'[^']*'$/.test(raw)) return raw.slice(1, -1);
      const v = String(ev.value);
      const x = /[$`~%]/.test(v) ? expandWith(v, ev.at, depth + 1, pwd) : v;
      return /[$`]/.test(x) ? null : x;
    }
    const up = name.toUpperCase();
    if (name === 'HOME' || up === 'USERPROFILE') return home || null;
    if (name === 'PWD') return pwd(at);
    if (name === 'CLAUDE_PROJECT_DIR') return opts.project || null;
    return null;
  };
  // linear: one greedy class per alternative, trimmed in code (no lazy run beside an overlapping `\s*`)
  const SUBST = /\$\(([^()`$]*)\)|`([^`()$]*)`/g;
  const ECHO_SUBST = /\$\(\s*echo\s([^()`;&|<>]*)\)|`\s*echo\s([^`();&|<>]*)`/g;
  function expandWith(word: unknown, at: number, depth: number, pwd: Pwd): string {
    let s = String(word);
    if (!/[$`~%]/.test(s)) return s;
    // `$(echo <words>)`: its words, each expanded as a word of its own
    s = s.replace(ECHO_SUBST, (m: string, a: string | undefined, b: string | undefined) => {
      const words = String(a !== undefined ? a : b).match(/"[^"]*"|'[^']*'|\S+/g) || [];
      const out = words.map((w) => expandWith(dequote(w), at, depth + 1, pwd));
      return out.some((w) => /[$`]/.test(w)) ? m : out.join(' ');
    });
    s = s.replace(SUBST, (m: string, a: string | undefined, b: string | undefined) => {
      const body = String(a !== undefined ? a : b).trim();
      if (/^pwd(?:\s+-[LP])?$/.test(body)) { const d = pwd(at); return d === null ? m : d; }
      return m;
    });
    if (s[0] === '~' && (s.length === 1 || s[1] === '/' || s[1] === '\\')) {
      const h = valueWith('HOME', at, depth, pwd);
      if (h) s = h + s.slice(1);
    }
    s = s.replace(/\$\{([A-Za-z_]\w*)(?:(:?[-?=])[^}]*)?\}|\$([A-Za-z_]\w*)/g, (m: string, br: string | undefined, op: string | undefined, bare: string | undefined) => {
      const v = valueWith((br || bare) as string, at, depth, pwd);
      return v === null ? m : v;
    });
    s = s.replace(/\$\{?env:([A-Za-z_]\w*)\}?/gi, (m: string, name: string) => {
      const v = /^(?:userprofile|home)$/i.test(name) ? valueWith(name.toUpperCase() === 'HOME' ? 'HOME' : 'USERPROFILE', at, depth, pwd) : null;
      return v === null ? m : v;
    });
    s = s.replace(/%HOMEDRIVE%%HOMEPATH%|%(USERPROFILE|HOMEPATH)%/gi, () => valueWith('USERPROFILE', at, depth, pwd) || '%USERPROFILE%');
    return s;
  }
  // The newest statement assignment of `name` before `at` when it is a LITERAL - a single-quoted value as written, any
  // other with no `$` or backtick left once dequoted - else null: a substitution, an expansion, a loop or `read` name, a
  // prefix assignment and an unset name stay unknowable (final review 2026-10-30, FC: the runtime `-e` rule, on this index).
  const literalOf = (name: string, at: number): string | null => {
    if (bound.has(name)) return null;
    const ev = setBefore(name, at);
    if (!ev) return null;
    const raw = String(ev.raw !== undefined ? ev.raw : ev.value);
    if (/^'[^']*'$/.test(raw)) return raw.slice(1, -1);
    const v = String(ev.value);
    return /[$`]/.test(v) ? null : v;
  };
  return {
    expand: (word, at) => expandWith(word, at, 0, pwdAt),
    valueOf: (name, at) => valueWith(name, at, 0, pwdAt),
    literalOf,
    // the newest statement assignment of `name` before `at`: { bound: true } for a loop, `read` or similar name, null when none
    eventOf: (name, at) => (bound.has(name) ? { bound: true } : setBefore(name, at) || null),
    pwdAt,
  };
}
