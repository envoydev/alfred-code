// guard-stop-contract-work.mts - what a tool call does: a build or test run, a read, a forge read.
// A part of guard-stop-contract-command.mts, whose head says what the hook is for.
import type { StopContractContext } from './guard-stop-contract-context.mts';
import type { Block, ToolInput } from './guard-stop-contract-types.mts';
import { ASK_TOOL } from './guard-stop-contract-rows-constants.mts';
import { FIND_ACTS_RE, FORGE_READ_RE, GIT_LIST_FORM, GIT_LIST_SUB, GIT_SAFE_SUB, GIT_VALUE_FLAG_RE, NULL_DEVICE_RE, QUIET_REDIRECT_RE, READ_HEAD_RE, READ_ONLY_TOOL_RE, RUNNERS, SED_IN_PLACE_RE, SHELL_ASSIGNS_RE, SHELL_CLOSER_RE, SHELL_FOR_RE, SHELL_GRAMMAR_RE, SHELL_SET_RE, SHELL_TESTS, SHELL_TOOL_RE, SUBSTITUTION_DEPTH_MAX, SYSTEM_BIN_RE, WRAPPER_RE } from './guard-stop-contract-work-constants.mts';

export const stripWrappers = (seg: string, re: RegExp): string => { for (let prev = ''; prev !== seg;) { prev = seg; seg = seg.replace(re, ''); } return seg; };

// The build or test run a command holds: the runner's kind, and the run as typed for the key. Null where it holds none.
export function buildTestRun(command: unknown): { kind: string, key: string } | null {
  const cmd = String(command || '')
    .replace(/<<-?\s*['"]?(\w+)['"]?[\s\S]*?\n\s*\1(?=\s|$)/g, ' ')
    .replace(/'[^'\n]*'|"(?:[^"\\\n]|\\.)*"/g, ' ')
    .replace(/\d*[<>]&\d*-?|&>>?/g, ' ');
  for (const raw of cmd.split(/&&|\|\||[;|&\n]/)) {
    const seg = stripWrappers(raw.trim().replace(/^[({]+\s*/, ''), WRAPPER_RE);
    for (const [re, name] of RUNNERS) {
      const m = re.exec(seg);
      if (m) return { kind: name(m), key: seg.replace(/\s*\d*>>?\s*\S+/g, '').replace(/\s+/g, ' ').trim() };
    }
  }
  return null;
}

export const buildTestKind = (command: unknown) => buildTestRun(command)?.kind || null;

// Whether a call reads the state of a change request or a pipeline, through any CLI, API call or MCP tool.
export const forgeRead = (ctx: StopContractContext, block: Block | null | undefined) => {
  const name = String((block && block.name) || '');
  const input: ToolInput = (block && block.input) || {};
  if (!ctx.forgeLib) return SHELL_TOOL_RE.test(name) && FORGE_READ_RE.test(String(input.command || ''));
  try {
    const r = ctx.forgeLib.classify({ tool_name: name, tool_input: input });
    return !!r && (r.concept === ctx.forgeLib.CONCEPTS.READ || r.concept === ctx.forgeLib.CONCEPTS.WATCH);
  } catch { return false; }
};

// The command with each substitution it holds judged as the command it runs and written as one word; null where one is no read
// or does not close.
function substitutionsRead(ctx: StopContractContext, cmd: string, depth: number): string | null {
  let out = '';
  let dq = false;
  for (let i = 0; i < cmd.length; i += 1) {
    const ch = cmd[i];
    if (ch === "'" && !dq) { const j = cmd.indexOf("'", i + 1); if (j < 0) return null; out += cmd.slice(i, j + 1); i = j; continue; }
    if (ch === '"') dq = !dq;
    if (ch === '`') {
      const j = cmd.indexOf('`', i + 1);
      if (j < 0 || !readOnlyCommand(ctx, cmd.slice(i + 1, j), depth + 1)) return null;
      out += 'SUBST'; i = j; continue;
    }
    if (ch === '$' && cmd[i + 1] === '(') {
      const arith = cmd[i + 2] === '(';
      let level = 0;
      let j = i + 1;
      for (; j < cmd.length; j += 1) { if (cmd[j] === '(') level += 1; else if (cmd[j] === ')' && --level === 0) break; }
      if (j >= cmd.length) return null;
      if (!arith && !readOnlyCommand(ctx, cmd.slice(i + 2, j), depth + 1)) return null;
      out += 'SUBST'; i = j; continue;
    }
    out += ch;
  }
  return out;
}

// Whether every segment of a shell command only reads. One this cannot read is no read.
export function readOnlyCommand(ctx: StopContractContext, command: unknown, depth = 0): boolean {
  const raw = String(command || '');
  if (!ctx.shellWrites || !raw.trim() || depth > SUBSTITUTION_DEPTH_MAX || /[<>]\(/.test(raw)) return false;
  const cmd = substitutionsRead(ctx, raw, depth);
  if (cmd === null) return false;
  const scan = ctx.shellWrites.scanShell(cmd);
  if (scan.targets.some((t) => !NULL_DEVICE_RE.test(t.raw)) || (scan.unread && scan.unread.length)) return false;
  const chars = scan.command.split('');
  for (const [a, b] of scan.quoted) for (let i = a; i < b; i += 1) if (chars[i] !== '\n') chars[i] = ' ';
  return chars.join('').replace(QUIET_REDIRECT_RE, ' ').split(/&&|\|\||[;|&\n]/).every((seg) => {
    let s = seg.trim();
    while (SHELL_GRAMMAR_RE.test(s)) s = s.replace(SHELL_GRAMMAR_RE, '');
    if (SHELL_CLOSER_RE.test(s) || SHELL_FOR_RE.test(s)) return true;
    if (SHELL_SET_RE.test(s)) return true;
    if (SHELL_ASSIGNS_RE.test(s)) return true; // assignments alone; a substitution in one was judged above
    const words = s.replace(/^(?:\w+=\S*\s+)+/, '').split(/\s+/).filter(Boolean);
    // a system binary spelled by its path is that binary (`/usr/bin/grep`); a project script is not
    const head = (words[0] || '').replace(SYSTEM_BIN_RE, '');
    if (!head) return true;
    if (SHELL_TESTS.has(head)) return true;
    if (head === 'git') {
      let i = 1;
      while (i < words.length && (words[i] ?? '').startsWith('-')) i += GIT_VALUE_FLAG_RE.test(words[i] ?? '') ? 2 : 1;
      const sub = words[i] || '';
      if (GIT_SAFE_SUB.test(sub) || GIT_LIST_SUB.test(words.slice(i).join(' '))) return true;
      const form = GIT_LIST_FORM[sub];
      return !!form && words.slice(i + 1).every((w) => form.test(w));
    }
    if (head === 'sed') return !words.some((w) => SED_IN_PLACE_RE.test(w));
    if (head === 'find') return !words.some((w) => FIND_ACTS_RE.test(w));
    // a script block or a parenthesis after a cmdlet can hold any command
    return READ_HEAD_RE.test(head) && !(head.includes('-') && /[({]/.test(s));
  });
}

// Does one assistant row's content hold a call that is not a read? A read-only tool, a shell command that only reads and
// (bounded) an ask pass; any other tool - or a shell command not proven read-only - is work.
export function rowWorks(ctx: StopContractContext, content: unknown[], bounded: boolean): boolean {
  for (const b of content as Array<Block | null>) {
    if (!b || b.type !== 'tool_use') continue;
    const name = String(b.name || '');
    if (READ_ONLY_TOOL_RE.test(name) || (bounded && name === ASK_TOOL)) continue;
    if ((ctx.shellWrites ? ctx.shellWrites.isShellTool(name) : SHELL_TOOL_RE.test(name)) && name !== 'Monitor' && readOnlyCommand(ctx, (b.input || {}).command)) continue;
    return true;
  }
  return false;
}
