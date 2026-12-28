// guard-fresh-session-start-mode.mts - the mode prompt: a typed mode command, a retired flag, the takeover notice and a message typed mid-run; and the live plan a snapshot names.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import nodePath from 'node:path';
import { layout, docsRootEnv, projectRoot } from './guard-fresh-session-start-base.mts';
import { addContext, ledgerRow } from './guard-fresh-session-start-block.mts';
import { MODE_TYPO_RE, PLAN_TAIL_BYTES, SCORING_GRAMMAR } from './guard-fresh-session-start-constants.mts';
import { readTail } from './guard-fresh-session-start-files.mts';
import { ASK_FIRST_LINE, AUTO_EXTRA, AUTO_SAID_LINE, AUTO_SAID_RE } from './mode-words-constants.mts';
import type { ModeHost } from './mode-apply.mts';
import type { Presence } from './hook-prelude-presence.mts';
import { guardFreshSessionStartState } from './guard-fresh-session-start-state.mts';
import { planStatusEngine } from './guard-fresh-session-start-ticks.mts';
import type { ApprovalStamp, Prelude, ModeFlags } from './guard-fresh-session-start-types.mts';
const require = createRequire(import.meta.url);
// THE MODE PROMPT (the mode-commands spec of 2026-11-12, section 3): a mode is switched by its command alone -
// `/alfred-code:mode:<auto-run|auto-compact|scoring> on|off`, typed on its own line (scoring is communication-reminder.js's to
// write and say). Auto-run lasts for the checkout until its off, so no other typed prompt ends it - neither a remark mid-run nor 'stop
// auto-mode' nor a new flow command (a stop asked in words ends the RUN: the model prints its close and the Stop hook removes the marker).
// A retired flag gets its pointer and switches nothing. While a run marker is open, a message that is no slash command
// is input to that run. A session whose stamp another session took (`taken-from:`) is told once. A seat's prompt and a
// harness prompt (hook-prelude.mts harnessPrompt, HK14) are nobody typing. Only this session's own AUTO stamp is read.
// Returns true when the prompt was a mode command or it wrote the prompt's context.
export const relToRoot = (root: string, file: string) => nodePath.relative(root, file).split(nodePath.sep).join('/') || file;
// The AUTO stamp an auto-run start writes, naming its session: the user's words on one line, and the transcript's size
// now - the reader proves the stamp by the typed row turning auto-run on near that offset (hook-prelude.mts
// autoStampVerified, audit 2026-10-30 HK-03), so a stamp the model wrote by hand carries none it can back.
export function writeAutoStamp({ root, sid, skill: name, words, current }: { root: string, sid: string, skill: string, words: string, current: ApprovalStamp | null }) {
  // written to <data root>/state/approvals/; approvalStamp reads it there, then the pre-2.8.0 flow/
  const file = layout ? layout.statePath(root, 'approvals', 'APPROVAL') : nodePath.resolve(root, docsRootEnv(), 'flow', 'APPROVAL');
  const from = current && current.session && current.session !== sid && /^AUTO\b/.test(current.first) ? current.session : '';
  let size = 0;
  try { size = fs.statSync(String(guardFreshSessionStartState.payload.transcript_path || '')).size; } catch { size = 0; }
  try {
    fs.mkdirSync(nodePath.dirname(file), { recursive: true });
    fs.writeFileSync(file, `AUTO - "${words.replace(/\s+/g, ' ').trim().replace(/"/g, "'").slice(0, 400)}"\nsession: ${sid}\nskill: ${name}\nat: ${new Date().toISOString()}\n${from ? `taken-from: ${from}\n` : ''}transcript-size: ${size}\n`);
  } catch { return null; }   // no stamp, no auto-run: the run asks as it always has
  // the stamp this one replaces, left in the pre-2.8.0 flow/, would be read again once the new one goes
  if (current && current.file !== file) try { fs.rmSync(current.file, { force: true }); } catch { /* the new one wins while it stands */ }
  if (from) ledgerRow({ mode: 'auto', kind: 'auto-takeover', reason: `auto-run: session ${sid.slice(0, 8)} took the stamp of idle session ${from.slice(0, 8)}`, detail: { from: from.slice(0, 8), to: sid.slice(0, 8) } });
  return { file, from };
}
// What follows the command: its `<command-args>` row, else the line after its name.
const modeArgs = (prompt: string): string => {
  const tagged = /<command-args>([\s\S]*?)(?:<\/command-args>|$)/.exec(prompt);
  return tagged ? (tagged[1] as string) : prompt.trim().replace(/^\S+/, '');
};
function modeTypoWord(prompt: string) {
  const [word, ...more] = modeArgs(prompt).match(/\S+/g) || [];
  return word && !more.length && MODE_TYPO_RE.test(word) ? word : '';
}
const scoringBadEnd = (prompt: string): boolean => /^\s*(?:on|off)[ \t]+\S/i.test(modeArgs(prompt)) && !/[\r\n]/.test(modeArgs(prompt).trim());
// The newest open plan's lines this session holds no approval of (mode-apply.mts), over this hook's payload.
export function closedHere(root: string): string
{
    try { return (require('./mode-apply.mts') as typeof import('./mode-apply.mts')).closedHere(root, guardFreshSessionStartState.payload); }
    catch { return ''; }
}
function modeCommand(pre: Prelude,flags: ModeFlags, root: string, stamp: ApprovalStamp | null, markerFile: string | null) {
  if (flags.mode === 'guard-level') return '';   // communication-reminder.js saves it and says the line, a wrong word included
  if (flags.extra) {
    if (flags.mode === 'scoring' && scoringBadEnd(String(guardFreshSessionStartState.payload.prompt || ''))) return SCORING_GRAMMAR;
    const word = modeTypoWord(String(guardFreshSessionStartState.payload.prompt || ''));
    if (word) return `[mode] '${word}' is not on or off - type \`${flags.commands[0]} on\` or \`off\``;
    return flags.mode === 'auto-run' ? AUTO_EXTRA : '[mode] type the command alone on its line, then on or off';
  }
  if (flags.mode !== 'auto-run' && flags.mode !== 'auto-compact') return '';   // scoring: communication-reminder.js saves it and says the line
  const done = (require('./mode-apply.mts') as typeof import('./mode-apply.mts')).applyPrompt(switchHost(pre, root, stamp, markerFile), flags, Date.now());
  // what waits is carried on once, by the word that was written or first said
  if (flags.mode !== 'auto-run' || !flags.autoRun || (done.outcome !== 'written' && done.outcome !== 'said')) return done.line;
  const next = (require('./mode-go-on.mts') as typeof import('./mode-go-on.mts')).goOn(guardFreshSessionStartState.payload as Record<string, unknown>, flags.autoRun as 'on' | 'off', flags.presence ?? '', root);
  return next ? `${done.line}\n${next}` : done.line;
}
// The status file after a typed auto-run switch: the state the mode file holds, since the reminder, which runs beside this
// hook, cannot know what became of the switch.
function statusAfter(pre: Prelude, root: string): void {
  try {
    const payload = guardFreshSessionStartState.payload;
    const scoring = pre.scoringState(root, payload.session_id, process.env);
    (require('./session-status.mts') as typeof import('./session-status.mts')).onPrompt(payload, { autoRun: Boolean(pre.autoRunStanding(root)), scoring }, () => !pre.standDown('history-session'));
  } catch { /* the status file never costs the prompt */ }
}
// What mode-apply.mts needs from this hook.
function switchHost(prelude: Prelude, root: string, stamp: ApprovalStamp | null, markerFile: string | null): ModeHost {
  const modelIdOf = () => { try { return guardFreshSessionStartState.fresh.sessionModelId(); } catch { return null; } };   // no engine: its own point
  return { payload: guardFreshSessionStartState.payload, root, prelude, ledgerRow, sessionModelId: modelIdOf, stamp, markerFile };
}
// Who is there under auto-run, for this hook's texts: a prelude that cannot say reads as the clock.
export function whoIsThere(): Presence {
  try { return (require('./hook-prelude.mts') as Prelude).presenceOf(guardFreshSessionStartState.payload); }
  catch { return 'clock'; }
}
// The typed prompt asks to be asked before a choice (the stop contract's own reading of it).
function wantsAsking(prompt: string): boolean {
  try { return (require('./guard-stop-contract-credentials.mts') as typeof import('./guard-stop-contract-credentials.mts')).asksForQuestions(prompt, true); }
  catch { return false; }
}
export function modePrompt() {
  const sid = String(guardFreshSessionStartState.payload.session_id || '');
  const prompt = String(guardFreshSessionStartState.payload.prompt || '');
  if (!sid || guardFreshSessionStartState.payload.agent_id || guardFreshSessionStartState.harnessPrompt(prompt)) return false;
  let pre;
  try { pre = (require('./hook-prelude.mts') as Prelude); } catch { return false; }
  const root = projectRoot();
  const markerFile = pre.runMarkerFile(root, sid);
  // Of the parked and the done lists only a seen list goes: each list is a close's to print, however old.
  if (markerFile) for (const prefix of ['AUTO-RUN-', 'AUTO-TAKEN-', 'AUTO-SAID-', 'AUTO-APPROVED-', 'PARKED-', 'AWAY-DONE-', 'AWAY-WAYS-', 'AWAY-ACT-', 'MODE-QUEUED-']) pre.sweepStale(nodePath.dirname(markerFile), prefix, prefix === 'PARKED-' || prefix === 'AWAY-DONE-' ? { suffix: '.seen' } : {});
  const flags = pre.modeFlags(prompt);
  // a command held during the turn is applied ahead of this prompt's own switch; this hook says its own two modes
  let held: string[] = [];
  try { held = (require('./mode-queue.mts') as typeof import('./mode-queue.mts')).applyQueued(guardFreshSessionStartState.payload as Record<string, unknown>, process.env, ['auto-run', 'auto-compact']); } catch { held = []; }
  let stamp = null;
  try { stamp = pre.approvalStamp({ ...guardFreshSessionStartState.payload, cwd: root }); } catch { stamp = null; }
  const own = flags.mode ? modeCommand(pre, flags, root, stamp, markerFile) : '';
  // the held command's own prompt says its mode once: the line of the switch just applied, which carries what waits
  const [head = ''] = own.split('\n');
  const lines = [...held.filter((line) => line !== own), held.some((line) => line.split('\n')[0] === head) ? '' : own].filter(Boolean);
  if ((flags.mode === 'auto-run' && flags.autoRun && !flags.extra) || held.length) statusAfter(pre, root);
  // a retired flag: the parser strips a flow command's leading run into `old`, and one typed with no command before
  // it is the prompt's first word. Each gets the pointer; with auto-run off for this prompt the run is said attended,
  // which outranks an older copied skill body that still reads the flag; with it on, a retired off flag is told it
  // ended nothing.
  const first = prompt.trim().split(/\s+/)[0] || '';
  const gone = flags.old.length ? flags.old : !flags.commands.length && pre.MODE_LIKE_RE.test(first) ? [first] : [];
  const autoOn = gone.length && pre.autoRunFor({ ...guardFreshSessionStartState.payload, cwd: root }, undefined, flags);
  const attended = gone.length && !autoOn ? ' - this run is attended: ask as usual and take no (Recommended) option unasked' : '';
  for (const flag of gone) {
    ledgerRow({ mode: 'auto', kind: 'mode-flag-old', reason: `the retired flag ${flag} switches nothing` });
    lines.push(`'${flag}' is gone: type /alfred-code:mode:auto-run on|off or /alfred-code:mode:scoring on|off on its own line${attended}${autoOn && flag === '--mode-auto-run-off' ? ' - auto-run is still ON: only /alfred-code:mode:auto-run off ends it' : ''}`);
  }
  if (!flags.mode) {
    // the takeover notice: this session's mode went to another session's start
    if (stamp && stamp.session && stamp.session !== sid) {
      let from = '';
      try { from = (/^taken-from:[ \t]*(\S+)/m.exec(fs.readFileSync(stamp.file, 'utf8').slice(0, 2048)) || [])[1] || ''; } catch { from = ''; }
      const said = markerFile ? nodePath.join(nodePath.dirname(markerFile), nodePath.basename(markerFile).replace(/^AUTO-RUN-/, 'AUTO-TAKEN-')) : '';
      // the mark names the taker it was said for, so a later takeover by another session is said once too (R091)
      let told = '';
      try { told = said ? fs.readFileSync(said, 'utf8').trim() : ''; } catch { told = ''; }
      if (from === sid && said && told !== stamp.session) {
        try {
          fs.mkdirSync(nodePath.dirname(said), { recursive: true });
          fs.writeFileSync(said, `${stamp.session}\n`);
          lines.push(`auto-run is OFF here - session ${stamp.session.slice(0, 8)} took it; \`/alfred-code:mode:auto-run on\` takes it back`);
        } catch { /* no mark, no notice: said next time */ }
      }
    }
    // a message typed mid-run is input to the run; a typed command opens its own run and gets the contract instead
    if (stamp && stamp.session === sid && /^AUTO\b/.test(stamp.first) && stamp.live && markerFile && fs.existsSync(markerFile) && !/^\s*\//.test(prompt)) {
      const rel = relToRoot(root, markerFile);
      ledgerRow({ mode: 'auto', kind: 'auto-input', reason: 'auto-run kept: a prompt typed mid-run is input to the run' });
      lines.push('auto-run stays ON: the user typed this message while the run goes on, so it is INPUT to the run - answer '
        + `or apply it, then carry on with the run's next step; ${whoIsThere() === 'present' ? 'put each choice of theirs through the question tool' : 'each ask takes its (Recommended) option or is parked, whoever is at the terminal'}. If this message `
        + `asks to stop or pause the run, print its close with its \`Done:\` and \`Left for you:\` lines - the Stop hook then removes ${rel}, which ends this run; never delete it yourself or ask the user to; auto-run stays on until /alfred-code:mode:auto-run off.`);
    }
  }
  if (wantsAsking(prompt) && whoIsThere() === 'present') lines.push(ASK_FIRST_LINE);
  // only a message that opens on it: a question or a quoted line is talk about the mode
  if (!flags.mode && AUTO_SAID_RE.test(prompt) && !pre.autoRunFor({ ...guardFreshSessionStartState.payload, cwd: root }, undefined, flags)) lines.push(AUTO_SAID_LINE);
  if (lines.length) addContext('UserPromptSubmit', lines.join('\n'));
  return Boolean(flags.mode) || lines.length > 0;
}
export function livePlan() {
  // The LAST plan file a tool call touched in the transcript tail, else the newest plan under the docs root.
  try {
    const p = guardFreshSessionStartState.payload.transcript_path;
    const lines = p ? readTail(p, PLAN_TAIL_BYTES).text.split('\n') : [];
    for (let i = lines.length - 1; i >= 0; i--) {
      const row = (lines[i] as string);
      if (!row.includes('"tool_use"') || !(/plans[\\/]/.test(row) || row.includes('plan-status.js'))) continue;
      let o;
      try { o = JSON.parse(row); } catch { continue; }
      const blocks = (o && o.message && Array.isArray(o.message.content)) ? o.message.content : [];
      for (let j = blocks.length - 1; j >= 0; j--) {
        const input = blocks[j] && blocks[j].type === 'tool_use' ? blocks[j].input || {} : {};
        // PF1: a call of the plan writer script names its plan's folder
        if (typeof input.command === 'string' && input.command.includes('plan-status.js')) {
          const S = planStatusEngine();
          const call = S && S.parseCall(input.command);
          const res = call && call.plan ? S.resolvePlan(call.plan, { cwd: projectRoot(), env: process.env }) : null;
          if (res && res.ok) return res.rel;
        }
        // PF1 flat plan - until 4.0.0
        if (typeof input.file_path === 'string' && /plans[\\/].+\.md$/.test(input.file_path)) return input.file_path;
        // a quoted path that opens as one may hold a space; any other word ends at a space or a quote
        const hits = [...String(input.command || '').matchAll(/(["'])((?:~|\.{1,2}|[A-Za-z]:)?[\\/][^"'\n;&|<>]*\.md)\1|[^\s'"]+/g)].map((m) => /^.*plans[\\/].+\.md/.exec(m[2] ?? m[0])?.[0]).filter(Boolean);
        if (hits.length) return hits[hits.length - 1];
      }
    }
  } catch { /* no transcript - fall through to the docs root */ }
  const root = projectRoot();
  // PF1: the newest folder plan under the plans folder, by its Markdown's or status.json's time
  let folder = null;
  try {
    for (const p of layout && layout.planFiles ? layout.planFiles(root) : []) {
      if (p.shape === 'folder' && (!folder || p.mtimeMs > folder.t)) folder = { rel: `${nodePath.relative(root, (p.dir as string)).split(nodePath.sep).join('/')}/`, t: p.mtimeMs };
    }
  } catch { /* none */ }
  let flat = null;
  try {
    // PF1 flat plan - until 4.0.0: work/plans/ since 2.8.0; plans/ (2.2.2) and superpowers/plans/ until an update moves
    // them (layout.mts LAYOUT_MOVES, docs.migratePlans).
    for (const sub of [['work', 'plans'], ['plans'], ['superpowers', 'plans']]) {
      const dir = nodePath.resolve(root, docsRootEnv(), ...sub);
      let names;
      try { names = fs.readdirSync(dir); } catch { continue; }
      const newest = names.filter((f) => f.endsWith('.md'))
        .map((f) => ({ f, t: fs.statSync(nodePath.join(dir, f)).mtimeMs })).sort((a, b) => b.t - a.t)[0];
      if (newest) { flat = { rel: nodePath.relative(root, nodePath.join(dir, newest.f)).split(nodePath.sep).join('/'), t: newest.t }; break; }
    }
  } catch { /* no plans folder */ }
  // a folder plan wins a tie
  const pick = folder && (!flat || folder.t >= flat.t) ? folder : flat;
  return pick ? `${pick.rel} (newest under the docs root)` : null;
}
// How long auto-run lasts here (hook-prelude.mts autoLasts); with no prelude, the session wording.
export const lasts = () => { try { return (require('./hook-prelude.mts') as Prelude).autoLasts(projectRoot()); } catch { return 'auto-run stays on for the session until'; } };
export const standingHere = () => { try { return (require('./hook-prelude.mts') as Prelude).autoRunStanding(projectRoot()); } catch { return false; } };
// Where the standing auto-run is held, for the run contract: this folder's own mode file, or - mode inheritance D3 - the member's it inherits.
export const standingFile = () => {
  try { const i = (require('./mode-settings.mts') as typeof import('./mode-settings.mts')).autoRunInherited(projectRoot(), process.env);
    if (i && i.held === 'own') return `${i.from}/.claude/settings.local.json holds ALFRED_CODE_AUTO_RUN=1 - this folder inherits it`; } catch { /* the own file's wording */ }
  return '.claude/settings.local.json holds ALFRED_CODE_AUTO_RUN=1';
};
