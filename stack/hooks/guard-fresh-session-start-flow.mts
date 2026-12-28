// guard-fresh-session-start-flow.mts - what a session has open: its stamps, its writes, the flows its transcript shows, the gated stop between two steps, and the start of an auto-run.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import nodePath from 'node:path';
import { layout, projectRoot, legacyFlow, COMPACT_NAME, COMPACT_STATE } from './guard-fresh-session-start-base.mts';
import { ledgerRow, blockCall } from './guard-fresh-session-start-block.mts';
import { AUTO_SELF_RE, AUTO_SKILL_RE, BOUNDARY_TAIL_BYTES, FLOW_CHAIN, POINTER_MAX_AGE_MS, REATTACH_CHARS, REATTACH_LATER } from './guard-fresh-session-start-constants.mts';
import { markerDir, readTail, transcriptLines } from './guard-fresh-session-start-files.mts';
import { writeAutoStamp, relToRoot } from './guard-fresh-session-start-mode.mts';
import { guardFreshSessionStartState } from './guard-fresh-session-start-state.mts';
import { harnessPrompt, isTypedCandidate, rowOf, saidPlain, typedRowText } from './hook-prelude-transcript.mts';
import { isHumanTurn } from './guard-fresh-session-start-ticks.mts';
import type { Flow, Prelude, ContentBlock, PointerRow, ApprovalStamp } from './guard-fresh-session-start-types.mts';
import type { Row } from './hook-prelude-types.mts';
const require = createRequire(import.meta.url);
// The open stamps: every receipt in <data root>/state/approvals/, then one a pre-2.8.0 hook or skill copy left in the old
// flow/ - only a receipt's name there (layout.mts flowKind), never the session scratch it shared the folder with.
export function flowStamps() {
  const seen: Map<string, number> = new Map();
  const list = (dir: string, keep: (name: string) => boolean) => {
    try {
      for (const f of fs.readdirSync(dir)) {
        if (seen.has(f) || !keep(f)) continue;
        seen.set(f, Math.round((Date.now() - fs.statSync(nodePath.join(dir, f)).mtimeMs) / 60000));
      }
    } catch { /* no such folder */ }
  };
  const paths = layout;
  if (paths) {
    const approvals = nodePath.dirname(paths.statePath(projectRoot(), 'approvals', 'APPROVAL'));
    list(approvals, (f) => { try { return fs.statSync(nodePath.join(approvals, f)).isFile(); } catch { return false; } });
    // a plan's own stamp (per-plan approvals, 2026-10-20), named <plan id>/APPROVAL
    for (const file of paths.approvalStamps ? paths.approvalStamps(projectRoot()) : []) {
      const f = nodePath.relative(approvals, file).split(nodePath.sep).join('/');
      if (f === 'APPROVAL' || seen.has(f)) continue;
      try { seen.set(f, Math.round((Date.now() - fs.statSync(file).mtimeMs) / 60000)); } catch { /* gone meanwhile */ }
    }
  }
  // the retired monitor's state (its turn log and context marker) and the turn check's marker (an edit list before
  // 2026-10-16) are working state, not stamps
  list(legacyFlow(), paths ? (f) => paths.flowKind(f) === 'approvals'
    : (f) => !/^COMPACT-STATE/.test(f) && f !== 'compact-points.json' && !/^monitor-.*\.(?:json|jsonl|context)$/.test(f) && !/^turn-(?:edits|check)-/.test(f));
  return [...seen].map(([f, age]) => ({ f, age })).sort((a, b) => a.f.localeCompare(b.f));
}
export function sessionWrites() {
  const prefix = `docs-session-${String(guardFreshSessionStartState.payload.session_id || 'none').replace(/[^\w-]/g, '')}--`;
  const out = new Set();
  try {
    for (const f of fs.readdirSync(os.tmpdir())) {
      if (!f.startsWith(prefix) || !f.endsWith('.json')) continue;
      try { for (const w of JSON.parse(fs.readFileSync(nodePath.join(os.tmpdir(), f), 'utf8')).wrote || []) out.add(String(w)); } catch { /* one broken actor file */ }
    }
  } catch { /* no tmpdir */ }
  return [...out];
}
// --- a `disable-model-invocation` skill is the USER's to type, and this is what enforces it ---
// Every project's generated capabilities rule used to stamp 'the harness BLOCKS the Skill call'.
// Measured BOTH WAYS: one CLI build (2.1.229) denied the model's Skill call on a flagged skill
// with a tool_use_error, and in another session it did not - a user typed the command with a
// LEADING SPACE, so no `<command-name>` marker fired, and the model reached the flagged skill through a `Skill` tool call four seconds
// later - body injected, run started. An ASSERTED harness behaviour is the weakest form of a gate,
// and one that varies by build is no gate at all, so the assertion became this gate. Only the MODEL's own Skill call is denied: a slash turn
// arrives as UserPromptExpansion and never reaches here, so the user's own route is untouched. No env
// switch - the verdict is the skill's own frontmatter, not a judgment that can be wrong.
// A skill has TWO homes: copied into `.claude/skills/` (the 0.2.x route, and still where an EXTRA
// lands), or served from an enabled plugin's cache. Reading only the project copy made this gate
// silently stop firing for every skill a plugin carries - the catch below swallowed the missing
// file, and 13 skills carry the flag. So every home is tried, in the order Claude Code resolves a name:
// the PERSONAL copy (`<config dir>/skills/`) first - 'personal over project' (code.claude.com/docs/en/skills),
// so reading the project copy first judged the copy that never runs (2.1.5 M10) - then the project copy,
// then the plugin caches.
// A plugin COMMAND and the router skill carry the flag too - the seven guided commands and `alfred-code` itself, 8 of
// the 21 flagged entries, were never resolved, so a model's `Skill(alfred-code:setup)` ran (audit 2026-10-08). Each
// plugin root is read at every home its entries ship from: `stack/skills`, `skills`, `setup-plugin/skills`,
// `commands` and `setup-plugin/commands`. A command one folder down carries the folder in its name
// (`<plugin>:mode:scoring` is `commands/mode/scoring.md`): `folder` is the segments between the plugin and the name.
const pluginHeads = (base: string, bare: string, folder = '') => [
  nodePath.join(base, 'stack', 'skills', bare, 'SKILL.md'), nodePath.join(base, 'skills', bare, 'SKILL.md'),
  nodePath.join(base, 'setup-plugin', 'skills', bare, 'SKILL.md'), nodePath.join(base, 'commands', folder, `${bare}.md`),
  nodePath.join(base, 'setup-plugin', 'commands', folder, `${bare}.md`),
];
// The newest typed message OPENS, on its first line, with attached files (`@path`) and then `/<skill>`: Claude Code then
// runs no command, and the words are the user's. Nothing else counts - a name later in the message or in a framed paste,
// an older message, another session's, a seat's call, a message holding a second command. Named limit: an unframed paste
// that is the whole message and opens that way reads as typed.
export function typedAfterFiles(skill: string): boolean {
  try {
    if (guardFreshSessionStartState.payload.agent_id) return false;
    const bare = (name: string) => name.replace(/^\/?(?:alfred-code:)?/, '');
    const rows = readTail(guardFreshSessionStartState.payload.transcript_path as string, BOUNDARY_TAIL_BYTES).text.split('\n');
    for (let i = rows.length - 1; i >= 0; i--) {
      if (!isTypedCandidate(rows[i] as string) && !(rows[i] as string).includes('"queued_command"')) continue;
      const row = rowOf(rows[i] as string);
      const text = saidPlain(row);
      // a newer message of the user's that carries no plain words ends the search: the older one is not this call's
      if (!text) { if (personSent(row)) return false; continue; }
      const [first = '', ...rest] = text.replace(/^\s+/, '').split('\n');
      const found = /^(?:@(?:"[^"]*"|\S+)[ \t]+)+(\/\S+)/.exec(first);
      return Boolean(found && bare(found[1] as string) === bare(skill) && !SAME_LINE_COMMAND_RE.test(first.slice(found[0].length))
        && !rest.some((line) => SECOND_COMMAND_RE.test(line)));
    }
  } catch { /* no transcript - the plain refusal */ }
  return false;
}
// A row the person sent: typed words, an image, or a queued message that names no other sender.
function personSent(row: Row | null): boolean {
  if (typedRowText(row)) return true;
  if (!row || row.isMeta || row.isSidechain) return false;
  const att = row.type === 'attachment' ? row.attachment as { type?: string; origin?: unknown; prompt?: unknown } | undefined : undefined;
  if (att?.type === 'queued_command') return !att.origin && !harnessPrompt(att.prompt);
  const content = row.type === 'user' ? row.message?.content : null;
  return Array.isArray(content) && content.some((c) => c?.type === 'image') && !content.some((c) => c?.type === 'tool_result');
}
const SAME_LINE_COMMAND_RE = /(?:^|\s)\/[a-z][\w:-]*(?=\s|$)/;
// A line that is a command of its own: a command row, or `/name` at its start, attached files before it or not.
const SECOND_COMMAND_RE = /<command-name>|^\s*(?:@(?:"[^"]*"|\S+)[ \t]+)*\/[a-z][\w:-]*(?:\s|$)/;
export function skillHeads(root: string, skill: string): string[] {
  const bare = skill.replace(/^.*:/, '');
  const cfg = process.env.CLAUDE_CONFIG_DIR || nodePath.join(process.env.HOME || process.env.USERPROFILE || '', '.claude');
  const out = [nodePath.join(cfg, 'skills', bare, 'SKILL.md'), nodePath.join(root, '.claude', 'skills', bare, 'SKILL.md'),
    nodePath.join(cfg, 'commands', `${bare}.md`), nodePath.join(root, '.claude', 'commands', `${bare}.md`)];
  // CLAUDE_CODE_PLUGIN_CACHE_DIR moves the whole plugins root, the cache in its cache/ folder (READER-2;
  // code.claude.com/docs/en/plugins/loading) - hud-statusline.js reads it the same way; a hook cannot require a script.
  const cache = nodePath.join((process.env.CLAUDE_CODE_PLUGIN_CACHE_DIR || '').trim() || nodePath.join(cfg, 'plugins'), 'cache');
  // <cache>/<marketplace>/<plugin>/<version>/stack/skills/<bare>/SKILL.md - the plugin is known when the call carries a
  // scoped name, and is a short scan otherwise. A plugin's COMMANDS are read only under its namespace: a name with no
  // colon is a personal or project command or a built-in (audit 2026-10-20 H10: the built-in `init` matched the core's
  // `commands/init.md` and was denied as disable-model-invocation); a plugin SKILL still answers to its bare name.
  const want = skill.includes(':') ? skill.slice(0, skill.indexOf(':')) : null;
  const mid = skill.split(':').slice(1, -1);
  const folder = mid.length && mid.every((s: string) => /^[A-Za-z0-9_-]+$/.test(s)) ? nodePath.join(...mid) : '';
  const heads = (base: string) => pluginHeads(base, bare, folder).filter((f) => want || !/[\\/]commands[\\/][^\\/]+\.md$/.test(f));
  // The running plugin's own root is the copy that is loaded, so it is read before any cached one.
  const running = process.env.CLAUDE_PLUGIN_ROOT;
  if (running && (!want || nodePath.basename(nodePath.dirname(running)) === want)) out.push(...heads(running));
  let markets = [];
  try { markets = fs.readdirSync(cache); } catch { return out; }
  for (const market of markets) {
    let plugins = [];
    try { plugins = fs.readdirSync(nodePath.join(cache, market)); } catch { continue; }
    for (const plugin of plugins) {
      if (want && plugin !== want) continue;
      let versions = [];
      try { versions = fs.readdirSync(nodePath.join(cache, market, plugin)); } catch { continue; }
      for (const version of versions.sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))) {
        out.push(...heads(nodePath.join(cache, market, plugin, version)));
      }
    }
  }
  return out;
}
// The newest orchestration run this session started, and how: a SLASH command's body arrives once, as the expansion,
// and is not re-attached after a compaction (the harness's `invoked_skills` attachment carries Skill-TOOL bodies only),
// so a slash flow resumed from the summary alone - audit 2026-10-10 C09, 5e550102: the close ask dropped the
// template's 'Commit now' option and both verbatim close lines, then a clarify, a re-ask and a typed redo. The whole
// transcript is read in chunks (PreCompact is rare and the run's marker sits at its head).
// The flows open at the compaction: the newest typed slash flow and every orchestration run the Skill tool started after
// it (a slash /task-solve building through Skill(task-implement) - loading audit 2026-10-21 G2), the newest last, at most
// FLOW_CHAIN. Each Skill-route run carries how many Skill calls came after it: the harness re-attaches the newest skills'
// first 5,000 tokens each within 25,000 in all (code.claude.com/docs/en/skills, verified 2026-10-21), so an older run
// can come back cut or not at all.
export function activeFlow(): Flow | null {
  try {
    const open: { found: Flow | null, chain: Flow[] } = { found: null, chain: [] };
    let skillCalls = 0;
    // The one flow-end rule (hook-prelude.mts flowEndStep): a run the user's later prompt closed is no open flow (card item 5,
    // a field session: a validate run that closed hours before was named open). The newest assistant row is parsed only when a
    // typed row needs it, so the whole-transcript read stays cheap.
    const track: Parameters<Prelude['flowEndStep']>[0] = {};
    let lastAssistant: string | null = null;
    let ended: { found: Flow | null, chain: Flow[] } | null = null;
    transcriptLines((line) => {
      if (line.includes('"type":"assistant"')) lastAssistant = line;
      else if (line.includes('"type":"user"') && !line.includes('"tool_result"')) {
        if (lastAssistant) { try { guardFreshSessionStartState.flowEndStep(track, JSON.parse(lastAssistant)); } catch { /* a cut row */ } lastAssistant = null; }
        let row = null;
        try { row = JSON.parse(line); } catch { /* a cut row */ }
        const step = row ? guardFreshSessionStartState.flowEndStep(track, row) : '';
        if (step === 'end') { ended = open.found ? { ...open } : null; open.found = null; open.chain = []; }
        else if (step === 'undo' && ended && !open.found) { Object.assign(open, ended); ended = null; }
      }
      if (line.includes('<command-name>') && line.includes('"type":"user"') && !line.includes('"tool_result"') && isHumanTurn(line)) {
        const c = (JSON.parse(line).message || {}).content;
        const text = typeof c === 'string' ? c : Array.isArray(c) ? c.map((x: ContentBlock | null) => (x && x.type === 'text' && x.text) || '').join('\n') : '';
        const name = /<command-name>\s*\/?([A-Za-z0-9:_-]+)\s*<\/command-name>/.exec(text)?.[1];
        if (name && guardFreshSessionStartState.isOrchestration(name)) { open.found = { name, route: 'slash' }; open.chain = [open.found]; }
      } else if (line.includes('"Skill"') && line.includes('"tool_use"') && line.includes('"type":"assistant"')) {
        try {
          for (const b of JSON.parse(line).message.content || []) {
            const n = b && b.type === 'tool_use' && b.name === 'Skill' ? String((b.input || {}).skill || (b.input || {}).name || '') : '';
            if (!n) continue;
            skillCalls += 1;
            if (!guardFreshSessionStartState.isOrchestration(n)) continue;
            open.found = { name: n, route: 'skill', at: skillCalls };
            open.chain = [...open.chain.filter((r) => r.name !== n), open.found].slice(-FLOW_CHAIN);
          }
        } catch { /* a cut row */ }
      }
    });
    if (!open.found) return null;
    for (const run of open.chain) {
      run.body = skillHeads(projectRoot(), run.name).find((f) => { try { return fs.statSync(f).isFile(); } catch { return false; } }) || null;
      run.after = run.route === 'skill' ? skillCalls - (run.at as number) : 0;
      try { run.chars = run.body ? fs.statSync(run.body).size : 0; } catch { run.chars = 0; }
      run.reread = run.route === 'slash' || run.chars > REATTACH_CHARS || run.after >= REATTACH_LATER;   // a slash body is never re-attached
    }
    open.found.chain = open.chain;
    return open.found;
  } catch { return null; }
}
/** The newest compaction's boundary row in the transcript's tail: its measured tokens, its trigger and its time; null with none. */
export function boundaryPreTokens() {
  try {
    const p = guardFreshSessionStartState.payload.transcript_path;
    if (!p) return null;
    const lines = readTail(p, BOUNDARY_TAIL_BYTES).text.split('\n');
    for (let i = lines.length - 1; i >= 0; i--) {
      const row = (lines[i] as string);
      if (!row.includes('"compact_boundary"')) continue;
      try {
        const o = JSON.parse(row);
        if (o.subtype === 'compact_boundary') return { ...(o.compactMetadata || {}), timestamp: o.timestamp };
      } catch { /* a cut row */ }
    }
  } catch { /* unreadable */ }
  return null;
}
// The pointer the compact start carries: only to a snapshot of THIS session, written within the hour - plus, when the
// session's newest run was a SLASH flow, the line that puts its body back before the next step.
export function compactPointer() {
  try {
    const candidates = layout ? [layout.findState(projectRoot(), 'sessions', COMPACT_NAME()), layout.findState(projectRoot(), 'sessions', 'COMPACT-STATE')] : [COMPACT_STATE()];
    const file = candidates.find((f) => fs.existsSync(f)) || (candidates[0] as string);
    if (Date.now() - fs.statSync(file).mtimeMs > POINTER_MAX_AGE_MS) return '';
    const state = fs.readFileSync(file, 'utf8').split('\n');
    if (!guardFreshSessionStartState.payload.session_id || !state.includes(`session: ${guardFreshSessionStartState.payload.session_id}`)) return '';
    const rel = nodePath.relative(projectRoot(), file).split(nodePath.sep).join('/');
    // Every open flow the snapshot marks `re-read` (G2, G9); a snapshot without the block (an older hook) names the
    // newest run alone, re-read only when it was typed as a slash command.
    const open = state.slice(state.indexOf('open flows:') + 1).filter((l, i, a) => state.includes('open flows:') && /^ {2}\//.test(l) && a.slice(0, i).every((x) => /^ {2}\//.test(x)));
    const rows = open.length ? open.filter((l) => / - re-read$/.test(l)).map((l) => {
      const m = /^ {2}(\/\S+) - (slash command|Skill call)(?: - body (.+?))?(?: \((\d+) chars, (\d+) Skill calls after it\))? - re-read$/.exec(l) || [];
      return { name: m[1], slash: m[2] === 'slash command', body: m[3], chars: Number(m[4]) || 0, after: Number(m[5]) || 0 };
    }).filter((r) => r.name) : (() => {
      const flow = (state.find((l) => /^active flow: \/\S+ \(slash command/.test(l)) || '').match(/^active flow: (\/\S+)/);
      return flow ? [{ name: flow[1], slash: true, body: (state.find((l) => l.startsWith('flow body: ')) || '').slice('flow body: '.length).trim() }] : [];
    })();
    const read = (r: PointerRow) => (r.body ? `Read ${r.body} again before its next step` : 're-read its SKILL.md before its next step');
    const why = (r: PointerRow) => (r.slash ? `${r.name}, typed as a slash command, so its body was NOT carried through the compaction`
      : `${r.name}, a Skill call whose body the harness re-attaches only within 5,000 tokens each and 25,000 in all (${(r.chars as number) > REATTACH_CHARS ? `${r.chars} chars here` : `${r.after} Skill calls came after it`})`);
    const flowLine = rows.length
      ? ` This session's open ${rows.length > 1 ? 'flows are' : 'run is'} ${rows.map((r) => `${why(r)} - ${read(r)}`).join('; ')}`
        + ` (${rows.length > 1 ? 'their' : 'its'} stop asks and close lines are templates the summary does not keep).`
      : '';
    return `The PreCompact hook saved what this session had open at ${rel} - the live plan, the active flow, the flow stamps with their ages, the files it wrote. Read it before anything else.${flowLine}`;
  } catch { return ''; }
}
// THE GATED STOPS (audit 2026-10-10 C19, 5e550035: spec-check printed `path: gated`, the plan was written and
// task-verify-plan ran 8s later with no stop, the gate's stop folded into the approval ask, and the 5 gaps the audit
// fixed were never named - the one stop the user saw in 38 minutes was the approval). In a solve-task cycle whose spec
// check printed `path: gated`, the GATE skill waits for a stop after the DESIGN skill, and the BUILD skill for one after
// the GATE: an answered ask or a typed prompt since that step's own Skill call and its last plan-file write. Denied once per step call, then it
// passes with a row; a seat's call and nobody at the terminal (an AUTO waiver included - the flow waives its stops)
// are never held. The marker sits at the cycle's head - 14.6MB and a compaction before the gate call in 5e550035 - so
// the whole transcript is read, in 4MB chunks, on these two skill calls only.
// Under auto-run the typed words may still leave the ask to the user: a stop not taken back since, or a newest request
// that wishes to be asked. Read back to the typed auto-run command. It may throw: the caller then keeps the hold.
function userKeptTheAsk(): boolean {
  const { liftsStop } = require('./auto-approval.mts') as typeof import('./auto-approval.mts');
  const { stopsRun, asksForQuestions } = require('./guard-stop-contract-credentials.mts') as typeof import('./guard-stop-contract-credentials.mts');
  const rows: string[] = [];
  transcriptLines((line) => { if (line && (isTypedCandidate(line) || line.includes('"queued_command"'))) rows.push(line); });
  let newest = true;
  for (let i = rows.length - 1; i >= 0; i--) {
    const text = saidPlain(rowOf(rows[i] as string));
    if (!text) continue;
    if (stopsRun(text) || (newest && asksForQuestions(text))) return true;
    if (AUTO_COMMAND_RE.test(text) || liftsStop(text)) break;
    newest = false;
  }
  return false;
}
const AUTO_COMMAND_RE = /(?:<command-name>|^)\s*\/?(?:alfred-code:)?(?:mode:auto-run|mode-auto-run)\b/;
export function gatedStepHold() {
  const name = String(guardFreshSessionStartState.skill || '').replace(/^alfred-code:/, '').replace(/^alfred-/, '');
  const prev = name === 'task-verify-plan' ? 'task-design' : name === 'task-implement' ? 'task-verify-plan' : null;
  if (!prev || guardFreshSessionStartState.payload.agent_id || guardFreshSessionStartState.unattended(guardFreshSessionStartState.payload)) return;
  // Auto-run answers the stop's ask itself, so only a user who is present is asked. An unread mode keeps the hold.
  try {
    const pre = require('./hook-prelude.mts') as Prelude;
    if (pre.autoRunFor(guardFreshSessionStartState.payload) && pre.presenceOf(guardFreshSessionStartState.payload) !== 'present' && !userKeptTheAsk()) return;
  } catch { /* the hold stays */ }
  const MARK_RE = /<command-name>\s*\/?(?:alfred-code:)?(?:alfred-)?task-solve\s*<\/command-name>|"skill"\s*:\s*"(?:alfred-code:)?(?:alfred-)?task-solve"/;
  // spec-check.js's own two closing lines, never the skill body's backticked mention
  const PATH_RE = /(?:^|\\n)spec: [^"\n]*?\\npath: (gated|merged)\b/;
  const ANSWER_RE = /"(?:content|text)"\s*:\s*"(?:Your questions have been answered:|The user answered:|The user (?:declined|chose not) to answer)/;
  const STEP_RE = new RegExp(`"skill"\\s*:\\s*"(?:alfred-code:)?(?:alfred-)?${prev}"`);
  let gated = false;
  let stepId: string | null = null;
  let stopped = false;
  // The DESIGN's stop comes after its ARTIFACT: an ask answered before the plan reached disk is the design's own clarify
  // question (5e550035: its one ask before the gate was L122's, and the plan went to disk through `cat > $P <<'EOF'` at
  // L1503). The gate's stamp and step 3's `Approved:` line write the plan again, after the stop, and move nothing.
  const needsArtifact = prev === 'task-design';
  let artifact = !needsArtifact;
  try {
    transcriptLines((line) => {
      if (!line) return;
      const isUser = /"type"\s*:\s*"user"/.test(line);
      const isAssistant = !isUser && /"type"\s*:\s*"assistant"/.test(line);
      const result = isUser && line.includes('"tool_result"');
      if (MARK_RE.test(line) && (isUser ? !result : isAssistant && line.includes('"tool_use"'))) { gated = false; stepId = null; stopped = false; return; }
      if (result) {
        const m = PATH_RE.exec(line);
        if (m) gated = m[1] === 'gated';
        if (stepId && artifact && ANSWER_RE.test(line)) stopped = true;
        return;
      }
      if (isUser && stepId && artifact && isHumanTurn(line) && !/"content"\s*:\s*"\s*Stop hook feedback:/.test(line)) { stopped = true; return; }
      if (!isAssistant || !line.includes('"tool_use"')) return;
      const fileWrite = /"name"\s*:\s*"(?:Write|Edit|MultiEdit)"/.test(line) && /"file_path"\s*:\s*"[^"]*plans[\\/]+[^"]*\.md"/.test(line);
      const shellWrite = /"name"\s*:\s*"(?:Bash|PowerShell)"/.test(line) && /plans[\\/]+[^"\s\\]*\.md/.test(line) && /(?:>|\btee\b|Set-Content|Out-File)/.test(line);
      if (stepId && (fileWrite || shellWrite)) { artifact = true; return; }
      if (STEP_RE.test(line)) {
        try {
          const b = (JSON.parse(line).message.content || []).find((x: ContentBlock | null) => x && x.type === 'tool_use' && x.name === 'Skill' && STEP_RE.test(JSON.stringify(x.input || {})));
          if (b) { stepId = String(b.id || 'step'); stopped = false; artifact = !needsArtifact; }
        } catch { /* a cut row */ }
      }
    });
  } catch { return; }   // unreadable - never held
  if (!gated || !stepId || stopped) return;
  const key = String(guardFreshSessionStartState.payload.session_id || 'nosession').replace(/[^\w.-]/g, '_');
  const marker = nodePath.join(markerDir(), `guard-fresh-gated-${key}-${(stepId as string).replace(/[^\w-]/g, '_').slice(-40)}.denied`);
  if (fs.existsSync(marker)) {
    ledgerRow({ mode: 'probe', kind: 'gated-stop', reason: 'probe: a gated step ran after its once-deny with no stop', detail: { skill: name, after: prev } });
    return;
  }
  try { fs.writeFileSync(marker, new Date().toISOString()); } catch { return; }   // no marker, no deny - never a loop
  global.BLOCK_DETAIL = { branch: 'gated-stop', skill: name, after: prev };
  const step = prev === 'task-design' ? 'step 1 DESIGN' : 'step 2 GATE';
  blockCall(guardFreshSessionStartState.payload, 'route',
    `Held once: this solve-task cycle's spec check printed \`path: gated\`, so ${step} ends with a STOP before ${name} runs,\n`
    + `and none landed since ${prev} ran. Put the stop to the user now: \`Result:\` (the plan path${prev === 'task-verify-plan' ? ', and each fix the gate applied, named' : ''}), \`Progress:\`\n`
    + `and \`Leftovers:\`, then ONE AskUserQuestion with the next step recommended${prev === 'task-verify-plan' ? ' - on a gate pass with no open item, step 3\'s approval ask is this stop' : ''}.\n`
    + `Call ${name} after the answer.`,
    `put the stop to the user now: Result, Progress and Leftovers, then ONE AskUserQuestion with the next step recommended`,
  );
}
// --- AUTO-RUN: on for the CHECKOUT (stack-modes spec section 2, 2026-10-27; the mode-commands spec, 2026-11-12) ---
// `/alfred-code:mode:auto-run on` saves ALFRED_CODE_AUTO_RUN=1 to the checkout's mode file at its own prompt
// (guard-fresh-session-start-mode.mts modePrompt); a typed `/mode-auto-run <request>` is its own waiver and writes the AUTO stamp here, naming the session (hook-prelude.mts approvalStamp),
// BEFORE the run's first step. From there every hook that asks a person reads the session as unattended, and the stop
// contract answers each ask that marks a Recommended option. The variable or the stamp is the MODE; each typed family command under it
// opens a RUN - the marker `<data root>/state/sessions/AUTO-RUN-<session>` (hook-prelude.mts writeRunMarker), which the
// Stop hold and the dispatch guard read and the Stop hook deletes at the run's close. Only `/alfred-code:mode:auto-run off` ends the
// mode. The model never starts one (its Skill call is no typed word), nor does a seat: the session that dispatched it
// owns the run. A digit is part of a skill name (`task-migrate-v2`).
function autoArgs() {
  if (guardFreshSessionStartState.EVENT !== 'UserPromptExpansion') return '';
  if (typeof guardFreshSessionStartState.payload.command_args === 'string') return guardFreshSessionStartState.payload.command_args;
  return String(guardFreshSessionStartState.payload.prompt || '').replace(/^\s*\/[A-Za-z0-9:_-]+/, '');
}
// The typed line this expansion came from: the prompt as typed, else the command and its arguments.
export const typedLine = () => (typeof guardFreshSessionStartState.payload.prompt === 'string' && guardFreshSessionStartState.payload.prompt.trim() ? guardFreshSessionStartState.payload.prompt : `/${guardFreshSessionStartState.skill} ${autoArgs()}`);
export function autoModeStart() {
  const sid = String(guardFreshSessionStartState.payload.session_id || '');
  if (!sid || guardFreshSessionStartState.payload.agent_id || !AUTO_SKILL_RE.test(guardFreshSessionStartState.skill)) return null;
  let pre;
  try { pre = (require('./hook-prelude.mts') as Prelude); } catch { return null; }   // no prelude: the run asks as it always has
  const root = projectRoot();
  const flags = pre.modeFlags(typedLine());
  const current = pre.approvalStamp({ ...guardFreshSessionStartState.payload, cwd: root });
  const liveHere = Boolean(current && current.live && current.session === sid && /^AUTO\b/.test(current.first));
  if (AUTO_SELF_RE.test(guardFreshSessionStartState.skill) && !flags.request) {
    // an empty /mode-auto-run starts nothing, whatever the session's mode; under this session's live stamp it is said ON,
    // as communication-reminder's ON line says it, never as a refusal (R090)
    if (liveHere) guardFreshSessionStartState.autoAlreadyOn = true;
    else guardFreshSessionStartState.autoRefused = pre.autoRunRefusal({ ...guardFreshSessionStartState.payload, cwd: root }, undefined, flags);
    return null;
  }
  if (flags.autoRun !== 'on' && !liveHere) return null;
  let stampFile = liveHere ? (current as ApprovalStamp).file : '';
  if (!liveHere) {
    const refusal = pre.autoRunRefusal({ ...guardFreshSessionStartState.payload, cwd: root }, undefined, flags);
    if (refusal) {
      guardFreshSessionStartState.autoRefused = refusal;
      ledgerRow({ mode: 'auto', kind: 'auto-start-refused', reason: `auto-run: ${guardFreshSessionStartState.skill} - ${refusal}` });
      return null;
    }
    const written = writeAutoStamp({ root, sid, skill: guardFreshSessionStartState.skill, words: typedLine(), current });
    if (!written) return null;
    stampFile = written.file;
  }
  ledgerRow({ mode: 'auto', kind: 'auto-start', reason: `auto-run: ${liveHere ? 'the live stamp kept' : 'stamp written'} for ${guardFreshSessionStartState.skill}`, detail: { skill: guardFreshSessionStartState.skill, kept: liveHere } });
  // The run: a typed family command opens (or replaces) the marker.
  const markerFile = pre.runMarkerFile(root, sid);
  const runSkill = pre.runMarkerSkill(flags);
  const opened = runSkill ? pre.writeRunMarker(root, sid, runSkill, typedLine(), undefined, guardFreshSessionStartState.payload.prompt_id) : false;
  return { file: relToRoot(root, stampFile), marker: markerFile && opened ? relToRoot(root, markerFile) : '', run: runSkill || guardFreshSessionStartState.skill.replace(/^alfred-code:/, ''),
    // a typed run whose marker could not be written is said, never taken for a line that opens no run (R095)
    markerFailed: Boolean(runSkill) && !opened };
}
