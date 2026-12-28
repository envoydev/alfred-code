// guard-ungated-commit-git-words.mts - what the words of a git, forge or MCP call say it does: a push's dry run, a commit's arguments, a
// pull request or a release it opens, the acts a no is read against. A part of guard-ungated-commit-command.mts. It reads words alone and runs no git.
import { createRequire } from 'node:module';
import { COMMIT_FLAGS, COMMIT_VALUE_LONG, COMMIT_VALUE_SHORT, GIT_OUTPUT_OPTION, GIT_READ_LIST, GIT_READ_SUBSTITUTION, MCP_REPO_KEYS, RELEASE_RE } from './guard-ungated-commit-constants.mts';
import type { Call, Cmd, RedirTarget } from './guard-ungated-commit-types.mts';
import type { Act, Opener } from './guard-ungated-commit-reading-types.mts';
const require = createRequire(import.meta.url);

// A push's dry run, only when git certainly reads its words as one (forge.mts pushDryRun: `-on` is a push option, an
// abbreviation or a shell expansion reads as a real push); without forge.mts every push is gated.
export const pushDry = (argv: string[]) => { try { return (require('./forge.mts') as typeof import('./forge.mts')).pushDryRun(argv); } catch { return false; } };
export const pushPlain = (argv: string[]) => { try { return (require('./forge.mts') as typeof import('./forge.mts')).pushPlain(argv); } catch { return false; } };

export const gitReadSubstitution = (text: unknown) => {
  const body = String(text).trim();
  return GIT_READ_SUBSTITUTION.test(body) && !GIT_OUTPUT_OPTION.test(body);
};

// A list of git reads and of filters they pipe into, in one closed shape (GIT_READ_LIST): no expansion, redirect but to
// /dev/null, group, second line or other program fits it.
export const gitReadList = (text: unknown) => {
  const body = String(text).trim();
  return GIT_READ_LIST.test(body) && !GIT_OUTPUT_OPTION.test(body);
};

export const plainCall = (x: Call) => !x.opaque && !x.xargs && !x.dirs.length && !x.config.length && !x.configEnv.length && !x.gitDir && !x.workTree;
export const targetText = (t: RedirTarget | null | undefined) => (t && t.src ? t.src.slice(t.s, t.e) : '');

// A text tool or filter beside a merge writes nothing only when every redirect it carries reads, duplicates a stream or
// goes to /dev/null: `cat x > .git/HEAD` in its words or after it in its pipe moves the branch gh reads (the eighth
// review's retry).
export const writesNothing = (k: Cmd) => (k.redirs || []).every((r) => (/^[<>]&$/.test(r.op) ? /^(\d+|-)$/.test(targetText(r.target))
  : r.op === '<' || r.op === '<<' || r.op === '<<-' || r.op === '<<<' || targetText(r.target) === '/dev/null'));

export function commitArgs(args: string[]) {
  const known = [...COMMIT_VALUE_LONG, ...COMMIT_FLAGS];
  const flags: Set<string> = new Set();
  const paths: string[] = [];
  let rest = false;
  for (let i = 0; i < args.length; i++) {
    const a = args[i] ?? '';
    if (rest) { paths.push(a); continue; }
    if (a === '--') { rest = true; continue; }
    if (a.startsWith('--')) {
      const eq = a.indexOf('=');
      const typed = eq < 0 ? a.slice(2) : a.slice(2, eq);
      const hits = known.filter((n) => n.startsWith(typed));
      const name = known.includes(typed) ? typed : (typed && hits.length === 1 ? hits[0] ?? typed : typed);
      flags.add(`--${name}`);
      if (eq < 0 && COMMIT_VALUE_LONG.includes(name)) i++;
      continue;
    }
    if (a.length > 1 && a.startsWith('-')) {
      for (let k = 1; k < a.length; k++) {
        flags.add(`-${a[k]}`);
        if (COMMIT_VALUE_SHORT.includes((a[k] as string))) { if (k === a.length - 1) i++; break; }
        if ('uS'.includes((a[k] as string))) break;
      }
      continue;
    }
    paths.push(a);
  }
  return { flags, paths };
}

export function mcpCommitCall(input: Record<string, unknown> | null | undefined) {
  const named = input && typeof input === 'object' ? MCP_REPO_KEYS.map((key) => input[key]).find((dir) => typeof dir === 'string' && dir.trim()) : null;
  return named ? { at: 0, stop: 0, sub: 'commit', argv: [], dirs: [named], config: [], configEnv: [], gitDir: null, workTree: null, opaque: false, xargs: false } : null;
}

// A name from a `+++ ` header: git ends a name holding a space with a TAB, and C-quotes one holding a
// quote, a backslash or a control character (core.quotePath=false keeps every other byte as written).
export function headerName(raw: string) {
  let s = raw.replace(/\t$/, '');
  if (s.length > 1 && s.startsWith('"') && s.endsWith('"')) {
    const ESC: Record<string, number> = { a: 7, b: 8, t: 9, n: 10, v: 11, f: 12, r: 13 };
    const bytes: number[] = [];
    const body = s.slice(1, -1);
    for (let i = 0; i < body.length; i++) {
      if (body[i] !== '\\') {
        const ch = String.fromCodePoint((body.codePointAt(i) as number));
        i += ch.length - 1;
        bytes.push(...Buffer.from(ch));
        continue;
      }
      const octal = /^[0-7]{3}/.exec(body.slice(i + 1));
      if (octal) { bytes.push(parseInt(octal[0], 8)); i += 3; continue; }
      const c = body[++i] ?? '';
      bytes.push(ESC[c] ?? c.charCodeAt(0));
    }
    s = Buffer.from(bytes).toString('utf8');
  }
  return s.replace(/^b\//, '');
}

// What a call does, as the no is read against it, from each push's parsed words. null: a push the reader could not
// parse, so every act counts.
export function callActs(call: { pushes: ReadonlyArray<ReadonlyArray<string>> | null, merges: boolean, forgeMerge: boolean }): Act[] {
  if (!call.pushes) return ['push', 'force', 'release', 'merge'];
  const words = call.pushes.flat();
  const acts: Act[] = call.pushes.length || !call.forgeMerge ? ['push'] : [];
  if (call.merges || call.forgeMerge) acts.push('merge');
  if (words.some((w) => /^(?:--force(?:-with-lease|-if-includes)?(?:=|$)|--mirror$|-[A-Za-z]*f|\+)/.test(w))) acts.push('force');
  if (words.some((w) => /^(?:--tags|--follow-tags|--mirror|tag)$|refs\/tags\/|^\+?v?\d+\.\d+/.test(w))) acts.push('release');
  return acts;
}

export function createdRelease(command: string, parsed: { cmds: ReadonlyArray<{ words: ReadonlyArray<{ s: number, e: number }> }> } | null | undefined): string {
  const texts = parsed ? parsed.cmds.filter((k) => k.words.length).map((k) => command.slice(k.words[0]!.s, k.words.at(-1)!.e)) : command.split(/[;&|\n]+/);
  return texts.map((t) => t.replace(/\s+/g, ' ').trim()).find((t) => RELEASE_RE.test(t))?.slice(0, 80) || '';
}

// The pull request a call opens. A parse that throws counts as a call that may open one, so a refused one stays refused.
export function createdPr(forge: unknown, call: { mcp: boolean, payload: { tool_name?: unknown }, command: string, cwd: string, parsed: unknown }): { at: number, act: string } | null {
  const lib = forge as Opener;
  const tool = String(call.payload.tool_name).replace(/^mcp__/, '');
  try {
    const found = call.mcp ? lib.classify(call.payload) : call.parsed ? lib.classifyCommand(call.command, call.cwd, { parsed: call.parsed }).find((r) => r.concept === lib.CONCEPTS.CREATE) : null;
    if (!found || found.strength !== 'known' || found.concept !== lib.CONCEPTS.CREATE) return null;
    return call.mcp ? { at: 0, act: tool } : { at: found.at as number, act: call.command.slice(found.at, found.end).trim().replace(/\s+/g, ' ') };
  } catch {
    if (call.mcp) return { at: 0, act: tool };
    return /(?:^|[\s;&|(/])(?:gh|glab|az|tea)\s/.test(call.command) ? { at: 0, act: 'a forge call the gate could not read' } : null;
  }
}
