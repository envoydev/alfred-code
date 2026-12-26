// classifying a shell command as a test, build, lint or CI check.

import { isShellTool } from '../../stack/hooks/shell-writes.mts';
import { BINDING_G, BUILD_DIR_RE, CHECK_KINDS, CHECK_RES, DEPENDENCY_TREE_RE, FAILED_AFTER_RE, GREEN_NAMED_RE, GREEN_RE, LOG_READ_HEAD_RE, LOOP_TEST_G, NAVIGATION_SERVERS, NODE_VAR_RE, NX_OWN_COMMANDS, NX_RE, NX_SCOPED_RE, REDIRECT_TARGET_G, SCOPED_RE, SCRIPT_EXT_RE, SEGMENT_SEP_G, SERENA_SYMBOL_TOOLS, SHELL_GREP_RE, SSH_VALUE_OPTS, SUITE_FILE_RE } from './constants.mts';
import { maskHeredocs, maskQuoted, maskQuotedShell, segmentHead } from './doc-touch.mts';
import { mcpServerOf } from './text.mts';
import type { Bindings, CheckHit, CheckKind, CommandHead, ToolInput } from './types.mts';

export const isBuildDirRead = (p: string): boolean => BUILD_DIR_RE.test(p) && !(SCRIPT_EXT_RE.test(p) && !DEPENDENCY_TREE_RE.test(p));
// The first file a dump verb names - the same read routed through the shell.
// A pipe's `| tail -40` or `| head -n +5` names no file: the option itself was taken as the path, and one compaction
// re-read row printed '7 file(s)' for 1 (audit 2026-10-10, 5e550063: `-30`, `-20`, `-40` keyed as files). An option
// value may be signed, and a capture that is still an option is no target - the next reading verb is tried.
export function shellReadTarget(cmd: string): string | null {
  const res = [/(?:^|[;&|(]\s*)(?:cat|head|tail|less|more|bat)\s+(?:-[\w-]+(?:\s+[+-]?\d+)?\s+)*["']?([^\s"'|;&<>)]+)/g,
    /(?:^|[;&|(]\s*)sed\s+-n\s+(?:-e\s+)?["']?[\d,$p;]+["']?\s+["']?([^\s"'|;&<>)]+)/g];
  for (const re of res) {
    for (const m of String(cmd).matchAll(re)) {
      const p = m[1] ?? '';
      if (/^[-+]/.test(p) || p.includes('$') || /[*?\[]/.test(p)) continue;
      return p;
    }
  }
  return null;
}
function nxTargetKind(target: unknown): CheckKind | null {
  const t = String(target || '').toLowerCase();
  if (/^(?:test|e2e|component-test|unit|unit-test|jest|vitest|test[:-][\w:-]+|[\w-]+[:-]test)$/.test(t)) return 'test';
  if (/^(?:build|typecheck|type-check|tsc|compile|build[:-][\w:-]+)$/.test(t)) return 'build';
  if (/^(?:lint|stylelint|format-check|format:check|lint[:-][\w:-]+)$/.test(t)) return 'lint';
  return null;
}
// -> [{ kind, scoped }] for one Nx command head (code spelling for the words, shell spelling for the scope markers).
function nxChecks(head: string, shellHead: string): CheckHit[] | null {
  const m = NX_RE.exec(head);
  if (!m) return null;
  const arg = m[1] ?? '';
  const words = arg.trim().split(/\s+/).filter(Boolean);
  const out: CheckHit[] = [];
  const projectsOf = (): string[] => {
    const pm = /(?:^|\s)(?:-p|--projects?)(?:=|\s+)(\S+)/.exec(arg);
    return pm ? (pm[1] ?? '').split(',').filter(Boolean) : [];
  };
  const fileScoped = NX_SCOPED_RE.test(shellHead || head);
  if (arg.trim() === 'format:check' || words[0] === 'format:check') return [{ kind: 'lint' }];
  if (words[0] === 'run-many' || words[0] === 'affected' || /^affected:/.test(words[0] || '')) {
    let targets: string[] = [];
    if (/^affected:/.test(words[0] ?? '')) targets = [(words[0] ?? '').slice('affected:'.length)];
    const tm = /(?:^|\s)(?:-t|--targets?)(?:=|\s+)((?:[^\s-][^\s]*)(?:\s+(?![-\d]|\S*[<>&])[^\s]+)*)/.exec(arg);
    if (tm) targets = targets.concat((tm[1] ?? '').split(/[\s,]+/).filter((t) => /^[\w:-]+$/.test(t)));
    const one = projectsOf().length === 1 && !/[*!]/.test(projectsOf()[0] ?? '');
    for (const t of targets) {
      const kind = nxTargetKind(t);
      if (kind && !out.some((x) => x.kind === kind)) out.push({ kind, scoped: kind === 'test' ? (fileScoped || one) : undefined });
    }
    return out;
  }
  if (words[0] === 'run') {
    const parts = String(words[1] || '').split(':');
    const kind = parts.length >= 2 ? nxTargetKind(parts[1]) : null;
    return kind ? [{ kind, scoped: kind === 'test' ? true : undefined }] : [];
  }
  if (!words[0] || words[0].startsWith('-') || NX_OWN_COMMANDS.has(words[0])) return [];
  const kind = nxTargetKind(words[0]);
  if (!kind) return [];
  const project = words[1] && !words[1].startsWith('-') && /^[\w@./:-]+$/.test(words[1]);
  return [{ kind, scoped: kind === 'test' ? (fileScoped || !!project) : undefined }];
}
// Each segment's command word and what follows it, in the masked spelling and the shell's own.
export function commandHeads(cmdCode: string, cmdShell?: string | null): CommandHead[] {
  const code = String(cmdCode);
  const shell = String(cmdShell == null ? cmdCode : cmdShell);
  const out: CommandHead[] = [];
  let start = 0;
  let sep = '';
  const take = (end: number, nextSep: string): void => {
    const off = end - segmentHead(code.slice(start, end)).length;
    const head = code.slice(off, end).trimEnd();
    if (head) out.push({ code: head, shell: shell.slice(off, off + head.length), sepBefore: sep });
    sep = nextSep;
  };
  SEGMENT_SEP_G.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = SEGMENT_SEP_G.exec(code))) { take(m.index, m[0]); start = m.index + m[0].length; }
  take(code.length, '');
  return out;
}
// A removal's own VERIFICATION tail: `rm -rf "$TMP" && ls "$TMP"`, `rm x; test -f x` - the tail
// exits non-zero BECAUSE the removal worked, and the whole call's result then arrives as
// `is_error`. Counting that as a tool error put a clean cleanup step in the errors column, where a
// report then had to explain a failure that never happened (measured in 2 bundles). The tail must
// name something the `rm` named: an unrelated trailing `ls` is a real failure.
export function rmVerifyTail(cmd: unknown): boolean {
  const segs = String(cmd).split(/&&|\|\||;|\n/).map((x) => x.trim()).filter(Boolean);
  if (segs.length < 2) return false;
  const tail = segs[segs.length - 1] ?? '';
  if (!/^!?\s*(?:ls|test|\[)\s/.test(tail)) return false;
  const targets: string[] = [];
  for (const seg of segs.slice(0, -1)) {
    const m = /^rm\s+((?:-[\w-]+\s+)*)(.+)$/.exec(seg);
    if (!m) continue;
    for (const tok of (m[2] ?? '').split(/\s+/)) {
      const t = tok.replace(/^["']|["']$/g, '').replace(/[;&|)]+$/, '');
      if (t && !t.startsWith('-')) targets.push(t);
    }
  }
  return targets.some((t) => tail.includes(t));
}
// How a call locates code: through a symbol tool, by a grep, or not at all.
export function locateClass(name: string, input: ToolInput | null | undefined): 'symbol' | 'grep' | null {
  if (name === 'LSP') return 'symbol';
  if (name === 'Grep') return 'grep';
  if (String(name).startsWith('mcp__') && NAVIGATION_SERVERS.has(mcpServerOf(name))) {
    const tool = String(name).split('__').slice(2).join('__');
    if (SERENA_SYMBOL_TOOLS.has(tool)) return 'symbol';
    return tool === 'search_for_pattern' ? 'grep' : null;
  }
  if (isShellTool(name) && input && typeof input.command === 'string') {
    const code = maskQuoted(maskHeredocs(input.command));
    if (code.split(/&&|\|\||;|\n/).some((seg) => SHELL_GREP_RE.test(seg))) return 'grep';
  }
  return null;
}
// The remote command of an `ssh` line, or null (O4, burn-down 2026-11-04). Read as ssh's own getopt does: a value option
// (`-p 2222`, `-p2222`, `-vp 2222`) takes the rest of its word or the next word, other letters are flags, `--` ends the
// options, the first other word is the host, and what follows it is the remote command, a wholly quoted one unwrapped. A
// word may hold quoted spaces (`-o 'ProxyJump a b'`). A walk, not a regex: two regexes misread an option's value as the
// host and backtracked exponentially on a long failing line. No remote command, or a quote the line leaves open, is null.
function sshRemote(shell: string): string | null {
  const s = String(shell);
  if (!/^ssh\s/.test(s)) return null;
  let i = 3;
  const word = (): string | null => {
    while (i < s.length && /\s/.test(s.charAt(i))) i++;
    const start = i;
    while (i < s.length && !/\s/.test(s.charAt(i))) {
      if (s[i] === '"' || s[i] === "'") { const end = s.indexOf(s.charAt(i), i + 1); if (end < 0) return null; i = end + 1; } else i++;
    }
    return i > start ? s.slice(start, i) : null;
  };
  for (;;) {
    const w = word();
    if (w === null) return null;
    if (w === '--') { const host = word(); if (host === null || /^["']/.test(host)) return null; break; }
    if (!w.startsWith('-') || w === '-') { if (/^["']/.test(w)) return null; break; }
    for (let k = 1; k < w.length; k++) {
      if (!SSH_VALUE_OPTS.has(w.charAt(k))) continue;
      if (k === w.length - 1 && word() === null) return null;
      break;
    }
  }
  const rest = s.slice(i).trim();
  if (!rest) return null;
  const quoted = /^("|')([\s\S]*)\1$/.exec(rest);
  if (quoted) return quoted[2] ?? '';
  return /^["']/.test(rest) ? null : rest;
}
// Every check kind one shell call ran, in the scorecard's order, each once. A test call is scoped when every test head in
// it is. `logs` are the files a check head redirected its output into - read later, they are that check's result.
export function classifyChecks(cmdCode: string, cmdShell?: string | null, bindings?: Bindings | null): { kinds: CheckHit[]; logs: string[] } {
  const found = new Map<CheckKind, CheckHit>();
  const logs: string[] = [];
  let checkBefore = false;
  const loopTests = new Set<string>();
  for (const m of String(cmdShell == null ? cmdCode : cmdShell).matchAll(LOOP_TEST_G)) if (SUITE_FILE_RE.test(m[2] ?? '')) loopTests.add(m[1] ?? '');
  for (const h of commandHeads(cmdCode, cmdShell)) {
    const hits: CheckHit[] = [];
    const nx = nxChecks(h.code, h.shell);
    if (nx) hits.push(...nx);
    else {
      for (const kind of CHECK_KINDS) {
        if (CHECK_RES[kind].test(h.code)) hits.push({ kind, scoped: kind === 'test' ? SCOPED_RE.test(` ${h.shell} `) : undefined });
      }
      const nv = !hits.length && loopTests.size ? NODE_VAR_RE.exec(h.shell) : null;
      if (nv && loopTests.has(nv[2] ?? '')) hits.push({ kind: 'test', scoped: false });
      const remote = !hits.length ? sshRemote(h.shell) : null;
      if (remote) hits.push(...classifyChecks(maskQuotedShell(remote), remote, bindings).kinds);
    }
    if (hits.length) {
      for (const x of hits) {
        const cur = found.get(x.kind);
        if (!cur) found.set(x.kind, { kind: x.kind, scoped: x.scoped });
        else if (x.kind === 'test') cur.scoped = cur.scoped && x.scoped;
      }
      for (const r of h.shell.matchAll(REDIRECT_TARGET_G)) logs.push(expandBound(r[1] ?? '', bindings));
      checkBefore = true;
    } else if (checkBefore && h.sepBefore === '|' && /^tee\s/.test(h.code)) {
      for (const w of h.shell.split(/\s+/).slice(1)) if (w && !w.startsWith('-')) logs.push(expandBound(w, bindings));
    } else checkBefore = false;
  }
  return {
    kinds: CHECK_KINDS.flatMap((k) => { const hit = found.get(k); return hit ? [hit] : []; }),
    logs: logs.map(unquoteWord).filter((p) => p && p !== '/dev/null' && !p.startsWith('&')),
  };
}
// Whether a command reads a file an earlier check wrote its output into.
export function readsCheckLog(cmdCode: string, cmdShell: string | null | undefined, bindings: Bindings | null | undefined, checkLogs: Set<string>): boolean {
  if (!checkLogs.size) return false;
  for (const h of commandHeads(cmdCode, cmdShell)) {
    if (!LOG_READ_HEAD_RE.test(h.code)) continue;
    for (const w of h.shell.split(/\s+/).slice(1)) {
      const p = unquoteWord(expandBound(w, bindings));
      if (p && checkLogs.has(p)) return true;
    }
  }
  return false;
}
const unquoteWord = (w: unknown): string => String(w || '').replace(/^["']|["']$/g, '').replace(/[;,)]+$/, '');
export function bindingsOf(cmd: string): Bindings {
  const out: Bindings = new Map();
  for (const m of String(cmd).matchAll(BINDING_G)) out.set(m[1] ?? '', expandBound(unquoteWord(m[2]), out));
  return out;
}
export function expandBound(text: unknown, bindings: Bindings | null | undefined): string {
  if (!bindings || !bindings.size) return String(text);
  return String(text).replace(/\$\{?([A-Za-z_]\w*)\}?/g, (all: string, name: string) => (bindings.has(name) ? bindings.get(name) ?? all : all));
}
// Whether prose claims a check passed: a green phrase that is not negated, conditional or followed by a failure count.
export function claimsGreen(prose: string): boolean {
  const negated = (m: RegExpExecArray, re: RegExp): boolean => {
    const before = prose.slice(Math.max(0, m.index - 24), m.index);
    if (/\b(?:not|no|never|n't|until|if|when|once|should|will|would|must|before|fail\w*)\b[^.]{0,20}$/i.test(before)) return true;
    if (/\b(?:not|n't|never|fail)/i.test(m[0])) return true;
    return re === GREEN_NAMED_RE && FAILED_AFTER_RE.test(prose.slice(m.index + m[0].length));
  };
  for (const re of [GREEN_RE, GREEN_NAMED_RE]) {
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(prose))) if (!negated(m, re)) return true;
  }
  return false;
}
