// text readers: ledger details, MCP names, prose, corrections, front matter, skill bodies.

import { createHash } from 'node:crypto';
import { SECRET_SHAPE_G } from './constants.mts';
import type { AskQuestion, Dict, Row, ToolInput } from './types.mts';

// The `detail` instrument-tool-usage.js writes for a call, derived from the call's own input the same way, so a ledger
// row that carries no tool_use_id (every row before the field) still joins by what it names: the skill, the server,
// the seat, the file's basename, the pattern, the Bash description or its verb. Masked the hook's way, cut at its cap.
export function ledgerDetailOf(tool: string, input: ToolInput | null | undefined): string | null {
  const i: ToolInput = input || {};
  const hint = (v: unknown, cap = 60): string => String(v).replace(SECRET_SHAPE_G, '[redacted]').slice(0, cap);
  let d: string | null = null;
  if (tool === 'Skill') d = i.skill || i.name || null;
  else if (String(tool).startsWith('mcp__')) {
    const seg = String(tool).split('__')[1] || null;
    d = seg && seg.startsWith('plugin_') ? (seg.slice(7).split('_').slice(1).join('_') || seg) : seg;
  } else if (tool === 'Task' || tool === 'Agent') d = i.subagent_type || i.subagentType || (i.description ? hint(i.description) : null);
  else if (i.file_path) d = String(i.file_path).split(/[/\\]/).pop() ?? null;
  else if (i.pattern) d = hint(i.pattern);
  else if (tool === 'Bash') {
    if (i.description) d = hint(i.description);
    else {
      const tok = String(i.command || '').trim().split(/\s+/).filter(Boolean);
      const verb = tok[0] && /^[A-Za-z][\w.-]*$/.test(tok[0]) ? tok[0] : null;
      const sub = verb && tok[1] && /^[a-z][a-z0-9:._-]*$/.test(tok[1]) ? tok[1] : null;
      d = verb ? (sub ? `${verb} ${sub}` : verb) : null;
    }
  }
  return d == null ? null : hint(d, 200);
}

// ---------- the efficiency scorecard's classifiers ----------
// The scorecard measures each session against the practices the official Claude Code guidance and
// the stack's own audits agree on, as NUMBERS with denominators - the report judges them. Every
// classifier here is a measurement, never a gate: a hook grows a class only after these rows have
// shown its rate for a week.
// Prose as communication-reminder.js defines it (fences, tables, quotes, inline code stripped), so
// the analyzer counts what the hook would see.
// A PLUGIN server's tools are `mcp__plugin_<plugin>_<server>__<tool>`, so the segment between the
// double underscores is `plugin_<plugin>_<server>`. Server names carry no underscore, so dropping
// `plugin_<plugin>_` is one split; a bare `mcp__<server>__` row from a pre-1.0.0 transcript reads
// the same way, which is what keeps an old session comparable with a new one.
export function mcpServerOf(toolName: string): string
{
    const seg = String(toolName).split('__')[1] || '?';
    return seg.startsWith('plugin_') ? (seg.slice(7).split('_').slice(1).join('_') || seg) : seg;
}

export function proseOf(text: unknown): string {
  return String(text || '')
    .replace(/```[\s\S]*?```/g, '')
    .replace(/^\s*\|.*$/gm, '')
    .replace(/^\s*>.*$/gm, '')
    .replace(/`[^`\n]*`/g, '')
    .replace(/\]\([^)\s]*\)/g, ']')
    .replace(/\s+/g, ' ')
    .trim();
}
// Its single-turn correction test, copied verbatim (shared-rules.json `correction-turn-test`): a
// short typed turn that follows an answer of any length and carries a correction marker - the
// turns the corrections-saved row counts.
// --- correction-turn test
const CORRECTION_STRONG_RE = /^\W*(?:no|nope|nah|wrong|incorrect|not (?:that|this|what|quite|like that|right|correct)|undo|revert|roll ?back)\b|(?:^|[.,;:!?]\s*|\b(?:but|and|please|pls|so|then|also|just)\s+)(?:do not|don'?t|dont|never|stop \w+ing)\b|\byou (?:did not|didn'?t|didnt|have not|haven'?t|havent|should not|shouldn'?t|forgot|missed|ignored|broke|skipped|removed|deleted|dropped|lost|said|told)\b|(?<!\b(?:explain|describe|tell me|show me|clarify|walk me through)\b[^.!?\n]{0,40})\bwhy (?:did |do |are |have |haven'?t |didn'?t |would |were )?you\b(?! (?:cannot|can'?t|can not|couldn'?t)\b)|\bi (?:said|asked|told you|meant|wanted|did not ask|didn'?t ask|never asked|already (?:said|told|asked))\b|\b(?:still|again) (?:there|broken|fail\w*|wrong|the same|red|happen\w*|error\w*|doesn'?t|does not|isn'?t|is not|not)\b|\bsame (?:error|issue|problem|bug)\b|\b(?:that'?s|that is|this is|it'?s|it is) (?:wrong|incorrect|not (?:right|correct|what|how|it))\b|\bnot what i\b|\bi (?:do not|don'?t|dont|did not|didn'?t) (?:want|need|like)\b|(?<!\b(?:because|cause|coz|cuz)\b[^.,!?\n]{0,40})(?:\b(?:does not|doesn'?t|did not|didn'?t) (?:fit|work|help|make sense)\b|\bnot working\b)|\b(?:too (?:long|much text|verbose|many words|complicated|complex)|a lot of text|less text|shorter|simpler|more concise)\b/i;
const CORRECTION_WEAK_RE = /^\W*but\b|^\W*(?:ok(?:ay)?|yes|yeah|fine|sure|good|right)\b\W*but\b|^\W*stop\b|\binstead\b|(?<!\b(?:what|which|how|whether|where|when|who|why)\b[^.,;:!?\n]{0,60})\b(?:it|this|that|they|these|those|there) should(?:n'?t| not| have| be| stay| use| go)\b/i;
function correctionMarker(text: unknown): string | null {
  const turn = String(text || '').replace(/[‘’]/g, "'").trim();
  const found = turn.match(CORRECTION_STRONG_RE) || (!turn.includes('?') && turn.match(CORRECTION_WEAK_RE));
  return found ? found[0].trim().slice(0, 40) : null;
}
// --- end correction-turn test
// The answers an AskUserQuestion result carries that match none of the offered labels - typed into the Other field.
// The structured toolUseResult first, else the text form `"Q"="A"`; a multi-select answer is its labels joined by ', '.
export function typedAskAnswers(questions: AskQuestion[] | undefined, result: Row['toolUseResult'], text: string): string[] {
  let answers: Dict<unknown> | null = result && typeof result === 'object' && result.answers && typeof result.answers === 'object' ? result.answers : null;
  if (!answers) {
    answers = {};
    for (const m of String(text || '').replace(/\\"/g, '"').matchAll(/"((?:[^"\\]|\\.)*)"="((?:[^"\\]|\\.)*)"/g)) answers[m[1] ?? ''] = m[2];
  }
  const out: string[] = [];
  for (const [q, a] of Object.entries(answers)) {
    const answer = String(a || '').trim();
    if (!answer) continue;
    const spec = (questions || []).find((x) => x && String(x.question || '').trim() === q.trim());
    const labels = new Set(((spec && spec.options) || []).map((x) => String((x && x.label) || '').trim()));
    const parts = spec && spec.multiSelect ? answer.split(/,\s*/) : [answer];
    if (labels.size && parts.every((x) => labels.has(x.trim()))) continue;
    out.push(answer);
  }
  return out;
}

// ---------- installed inventory: what the project HAS, against what a session USED ----------
// The report measured consumption and never its complement: a 79-skill install could show three
// skills used and say nothing at all about the other 76, so 'unused in this corpus' was an ad-hoc
// script every time it was asked. The inventory side is read off DISK - the project's own
// `.claude` directory when this machine has it, the stack's own catalog otherwise, and a catalog
// row is labeled as such because it proves the stack SHIPS the artifact, never that this project
// installed it.

// `paths:` takes globs and brace expansion only - no negation form, and an invalid pattern matches
// nothing (the maintainer note in markdown-docs.md records the same reading of the Claude Code
// memory docs). This is that subset, so the proxy matches what the harness would have attached.
export function globToRe(glob: unknown): RegExp {
  const g = String(glob).replace(/\\/g, '/');
  let re = '';
  let depth = 0;
  for (let i = 0; i < g.length; i += 1) {
    const c = g.charAt(i);
    if (c === '*') {
      if (g[i + 1] === '*') {
        i += 1;
        if (g[i + 1] === '/') { i += 1; re += '(?:.*/)?'; } else re += '.*';
      } else re += '[^/]*';
    } else if (c === '?') re += '[^/]';
    else if (c === '{') { depth += 1; re += '(?:'; }
    else if (c === '}' && depth) { depth -= 1; re += ')'; }
    else if (c === ',' && depth) re += '|';
    else re += c.replace(/[.+^$()|[\]\\/{},]/g, '\\$&');
  }
  while (depth > 0) { re += ')'; depth -= 1; }   // a malformed pattern must not kill the run
  try { return new RegExp(`^${re}$`); } catch { return /$^/; }
}

// A frontmatter subset - `key: value`, an inline `["a", "b"]` array, and the indented `- item`
// block list the agent seats write their `skills:` preload as. Enough for `paths:`, `skills:` and
// `name:`; a full YAML parser is a dependency this repo does not carry for three keys.
export function parseFrontmatter(text: unknown): Dict<string | string[]> {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(String(text || ''));
  if (!m) return {};
  const out: Dict<string | string[]> = {};
  const lines = (m[1] ?? '').split(/\r?\n/);
  const unquote = (v: string): string => v.trim().replace(/^['"]|['"]$/g, '');
  for (let i = 0; i < lines.length; i += 1) {
    const kv = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(lines[i] ?? '');
    if (!kv) continue;
    const key = kv[1] ?? '';
    const val = (kv[2] ?? '').trim();
    if (val === '') {
      const items: string[] = [];
      while (i + 1 < lines.length && /^\s+-\s+/.test(lines[i + 1] ?? '')) { items.push(unquote((lines[i + 1] ?? '').replace(/^\s+-\s+/, ''))); i += 1; }
      out[key] = items;
    } else if (val.startsWith('[')) {
      // Quoted items first: `paths: ["**/*.{ts,tsx}"]` carries a comma INSIDE a brace group, and
      // a plain split on commas tore that glob in half (which then threw on the RegExp).
      const inner = val.replace(/^\[|\]$/g, '');
      const quoted = [...inner.matchAll(/'([^']*)'|"([^"]*)"/g)].map((q) => (q[1] !== undefined ? q[1] : (q[2] ?? '')));
      out[key] = quoted.length ? quoted : inner.split(',').map(unquote).filter(Boolean);
    } else {
      out[key] = unquote(val);
    }
  }
  return out;
}

// A skill BODY as the two sides spell it: the transcript's copy opens with the harness's own
// `Base directory` line and carries no frontmatter, the file on disk carries frontmatter and no
// such line. The HEADING sequence is the part that survives both - the loaded copy has its
// `${CLAUDE_PROJECT_DIR}`-style placeholders already expanded, so a byte compare reports a
// difference that is only the expansion (measured: 22 chars over 12k against the same file).
export const skillBodyOf = (text: unknown): string => String(text || '')
  .replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '')
  .replace(/^Base directory for this skill:.*\r?\n/, '')
  .trim();
// The copy a session LOADED: the harness appends the run's arguments as `\n\nARGUMENTS: ...` after the body, and a
// heading in them (a pasted brief) read as a section the source lacks (audit 2026-10-10, 5e550067: a false 'DIFFERS -
// same sections, -4977 chars' for task-solve). No stack body spells that line, so the first one ends the body.
export const loadedBodyOf = (text: unknown): string => skillBodyOf(String(text || '').replace(/\n\nARGUMENTS: [\s\S]*$/, ''));
export const headingFingerprint = (text: unknown): string => String(text || '').split('\n')
  .filter((l) => /^#{1,6}\s/.test(l)).map((l) => l.trim().replace(/\s+/g, ' ')).join(' | ');
// One short hash per PARAGRAPH, with what the harness expands read as one token on both sides: a `${VAR}` placeholder
// and any absolute path (the expansion of one) become `<P>`, so only an edit moves a hash. The heading list and the
// char count missed offsetting edits - a body that lost a sentence, gained a clause and had a line rewritten, 50 chars
// net, read 'same' (audit 2026-10-11, session 5e550058).
const EXPANDED_RE = /\$\{[A-Za-z_][A-Za-z0-9_]*\}[^\s`'"()<>\]]*|(?<![\w.~-])(?:[A-Za-z]:)?[\\/][^\s`'"()<>\]]*/g;
export const paraFingerprint = (text: unknown): string[] => String(text || '').replace(/\r\n?/g, '\n').split(/\n[ \t]*\n/)
  .map((p) => p.replace(EXPANDED_RE, '<P>').replace(/\s+/g, ' ').trim()).filter(Boolean)
  .map((p) => createHash('sha1').update(p).digest('hex').slice(0, 12));
// Paragraphs one side has and the other lacks, counted as a multiset.
export function paraDelta(a: string[] | null | undefined, b: string[] | null | undefined): { onlyA: number; onlyB: number } {
  const left = new Map<string, number>();
  for (const h of a || []) left.set(h, (left.get(h) || 0) + 1);
  let onlyB = 0;
  for (const h of b || []) { const n = left.get(h) || 0; if (n) left.set(h, n - 1); else onlyB += 1; }
  const onlyA = [...left.values()].reduce((n, k) => n + k, 0);
  return { onlyA, onlyB };
}
export { correctionMarker };

