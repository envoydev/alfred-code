import crypto from 'node:crypto';
import fs from 'node:fs';
import type { Dirent } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ROUTES } from './constants.mts';
import type { Block, Counts, Job, ReplayArgs, TranscriptRow } from './types.mts';

// The slash route's matcher, read from the manifest row that wires it - the commands Claude Code would spawn
// the hook for (a regex: its characters are past the exact-list set). Unreadable: every command is replayed.
const UPE_MATCHER = (() => {
  try {
    const manifest: { hooks: { file: string; matcher: string }[] } = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', '..', 'meta', 'stack-manifest.json'), 'utf8'));
    const row = manifest.hooks
      .find((h) => h.file === 'guard-fresh-session-start.js' && /^@UserPromptExpansion:/.test(h.matcher || ''));
    return row ? new RegExp(row.matcher.slice('@UserPromptExpansion:'.length)) : null;
  } catch { return null; }
})();
export const routeId = (r: { hook: string; event: string }, tool?: string) => `${r.hook}::${r.event}${tool ? ':' + tool : ''}`;

export function parseArgs(argv: string[]): ReplayArgs {
  const a: ReplayArgs = { corpus: 'docs/session-investigation', jobs: os.cpus().length, stops: 10, limit: 0 };
  for (let i = 2; i < argv.length; i++) {
    const k = argv[i];
    if (k === '--corpus') a.corpus = argv[++i] ?? '';
    else if (k === '--out') a.out = argv[++i];
    else if (k === '--jobs') a.jobs = Number(argv[++i]) || 1;
    else if (k === '--hook') a.hook = argv[++i];
    else if (k === '--stops-per-transcript') a.stops = Number(argv[++i]) || 0;
    else if (k === '--limit') a.limit = Number(argv[++i]) || 0;
    else if (k === '--extract-only') a.extractOnly = true;
  }
  return a;
}

export function walk(dir: string, out: string[] = []): string[] {
  let entries: Dirent[];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    // AUDIT/ holds the audit's own write-ups, not collected sessions.
    if (e.isDirectory()) { if (e.name !== 'AUDIT') walk(p, out); }
    else if (e.name.endsWith('.jsonl')) out.push(p);
  }
  return out;
}
export const sha = (s: string) => crypto.createHash('sha256').update(s).digest('hex').slice(0, 16);

// A subagent's final text: its last assistant row's text blocks (the answer rows above keep only long
// ones, and a subagent's close - the one the SubagentStop gate judges - is often a single short line).
function lastAssistantLine(lines: string[]): string {
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i] as string;
    if (line.includes('"type":"assistant"') && line.includes('"text"')) return line;
  }
  return '';
}
function lastAssistantText(line: string): string {
  try {
    const row: { message: { content: unknown } } = JSON.parse(line);
    const c = row.message.content;
    return Array.isArray(c) ? (c as (Block | null)[]).filter((b) => b && b.type === 'text').map((b) => b?.text || '').join('\n') : '';
  } catch { return ''; }
}

// Even spacing that always keeps the LAST point: the final assistant text of a transcript is the
// turn that really ended, and it is the one a Stop gate exists to judge.
function sample(arr: number[], n: number): number[] {
  if (!n || arr.length <= n) return arr;
  const step = (arr.length - 1) / (n - 1);
  const out: number[] = [];
  for (let i = 0; i < n; i++) out.push(arr[Math.round(i * step)] as number);
  return [...new Set(out)];
}

// ---------------------------------------------------------------------------
// Extraction. One pass per transcript; nothing but the extracted jobs is kept,
// so a 500MB corpus never lands in memory at once.
// ---------------------------------------------------------------------------
export function extract(files: string[], opts: { stops: number }): { jobs: Job[]; counts: Counts } {
  const jobs = new Map<string, Job>();          // dedupe key -> job
  const counts: Counts = { rows: 0, toolUse: 0, stops: 0, prompts: 0, files: 0, subagentStops: 0 };

  for (const file of files) {
    let txt: string;
    try { txt = fs.readFileSync(file, 'utf8'); } catch { continue; }
    counts.files++;
    const lines = txt.split('\n');
    const answerRows: number[] = [];   // every long assistant text
    const typedUserRows: number[] = []; // where the user actually took the turn back
    let cwd = '';
    // A subagent's transcript, and the seat it ran from its sibling .meta.json - what the harness sends as agent_type.
    const sub = /[\\/]subagents[\\/](agent-[^\\/]+)\.jsonl$/.exec(file);
    let agentType: string = '';
    if (sub) { try { agentType = JSON.parse(fs.readFileSync(file.replace(/\.jsonl$/, '.meta.json'), 'utf8')).agentType || ''; } catch {} }

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i] as string;
      if (!line.trim()) continue;
      let o: TranscriptRow;
      try { o = JSON.parse(line); } catch { continue; }
      counts.rows++;
      if (o.cwd) cwd = o.cwd;
      const content = o.message && o.message.content;

      if (o.type === 'assistant' && Array.isArray(content)) {
        for (const b of content) {
          if (b && b.type === 'tool_use') {
            counts.toolUse++;
            for (const r of ROUTES) {
              if (r.event !== 'PreToolUse' || !r.tools.includes(b.name)) continue;
              // A probe route fires on its own ledger row, filed under the payload's session; the seal logs one only in a seat.
              const probe = r.probe ? { session_id: sha(file), agent_type: agentType } : {};
              const payload = { hook_event_name: 'PreToolUse', tool_name: b.name, tool_input: b.input || {}, cwd, ...probe };
              const key = routeId(r, b.name) + '|' + sha(JSON.stringify([b.name, b.input, cwd]));
              if (!jobs.has(key)) jobs.set(key, { key, route: routeId(r, b.name), hook: r.hook, deny: r.deny, probe: r.probe, payload, cwd, prefix: r.needsTranscript ? { file, upto: i } : null });
            }
          }
          // A text block long enough to be a real answer is a Stop point: the turn ended there.
          if (b && b.type === 'text' && String(b.text || '').length > 200) answerRows.push(i);
        }
      }

      const slash = o.type === 'user' && typeof content === 'string' ? /<command-name>\s*\/?([A-Za-z0-9:_-]+)\s*<\/command-name>/.exec(content) : null;
      if (slash && (!UPE_MATCHER || UPE_MATCHER.test(slash[1] as string))) {
        for (const r of ROUTES) {
          if (r.event !== 'UserPromptExpansion') continue;
          const payload = { hook_event_name: 'UserPromptExpansion', expansion_type: 'slash_command', command_name: slash[1], command_args: '', prompt: `/${slash[1]}`, cwd };
          const key = routeId(r) + '|' + sha(JSON.stringify([slash[1], cwd, i]));
          if (!jobs.has(key)) jobs.set(key, { key, route: routeId(r), hook: r.hook, deny: r.deny, payload, cwd, prefix: r.needsTranscript ? { file, upto: i } : null });
        }
      }
      if (o.type === 'user' && typeof content === 'string' && content.trim() && !content.startsWith('<')) {
        counts.prompts++;
        typedUserRows.push(i);
        for (const r of ROUTES) {
          if (r.event !== 'UserPromptSubmit') continue;
          const payload = { hook_event_name: 'UserPromptSubmit', prompt: content, cwd };
          const key = routeId(r) + '|' + sha(JSON.stringify([content, cwd]));
          if (!jobs.has(key)) jobs.set(key, { key, route: routeId(r), hook: r.hook, deny: r.deny, always: r.always, payload, cwd, prefix: r.needsTranscript ? { file, upto: i } : null });
        }
      }
    }

    // A Stop fires when the TURN ends, not on every long paragraph: the last answer before the
    // user takes the turn back, plus the final answer of the transcript. Treating every long text
    // block as a stop point fed the gate mid-turn prose - prose that legitimately ends on a
    // question, with work still pending, which is precisely what the gate blocks. The first full
    // run read 45% on that definition; it was measuring the harness, not the hook.
    const stopPoints: number[] = [];
    for (const u of typedUserRows) {
      const prev = answerRows.filter((a) => a < u).pop();
      if (prev !== undefined && !stopPoints.includes(prev)) stopPoints.push(prev);
    }
    const last = answerRows[answerRows.length - 1];
    if (last !== undefined && !stopPoints.includes(last)) stopPoints.push(last);

    const lastText = lastAssistantText(lastAssistantLine(lines));
    if (sub && lastText) {
      counts.subagentStops++;
      for (const r of ROUTES) {
        if (r.event !== 'SubagentStop') continue;
        const payload = { hook_event_name: 'SubagentStop', agent_id: (sub[1] as string).replace(/^agent-/, ''), agent_type: agentType, agent_transcript_path: file, last_assistant_message: lastText, cwd };
        const key = routeId(r) + '|' + sha(file);
        if (!jobs.has(key)) jobs.set(key, { key, route: routeId(r), hook: r.hook, deny: r.deny, payload, cwd });
      }
    }

    for (const idx of sample(stopPoints, opts.stops)) {
      counts.stops++;
      for (const r of ROUTES) {
        if (r.event !== 'Stop') continue;
        const key = routeId(r) + '|' + sha(file + ':' + idx);
        if (!jobs.has(key)) jobs.set(key, { key, route: routeId(r), hook: r.hook, deny: r.deny, prefix: { file, upto: idx }, cwd });
      }
    }
  }
  return { jobs: [...jobs.values()], counts };
}
