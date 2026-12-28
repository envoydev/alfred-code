// guard-fresh-session-start-mode.mts - the mode prompt: a typed mode command, a retired flag, the takeover notice and a message typed mid-run; and the live plan a snapshot names.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import nodePath from 'node:path';
import { layout, docsRootEnv, projectRoot } from './guard-fresh-session-start-base.mts';
import { addContext, ledgerRow } from './guard-fresh-session-start-block.mts';
import { AUTO_ON, MODE_TYPO_RE, PLAN_TAIL_BYTES, SCORING_GRAMMAR } from './guard-fresh-session-start-constants.mts';
import { readTail } from './guard-fresh-session-start-files.mts';
import { ASK_FIRST_LINE, AUTO_EXTRA, AUTO_ON_AWAY, AUTO_ON_HINT, AUTO_ON_PRESENT, AUTO_SAID_LINE, AUTO_SAID_RE, closedText } from './mode-words-constants.mts';
import type { Presence } from './hook-prelude-presence.mts';
import { guardFreshSessionStartState } from './guard-fresh-session-start-state.mts';
import { planStatusEngine } from './guard-fresh-session-start-ticks.mts';
import type { ApprovalStamp, Prelude, ModeFlags, WriteResult } from './guard-fresh-session-start-types.mts';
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
// The newest open plan's lines that this session holds no approval of, on their own line; '' where there are none.
export function closedHere(root: string): string
{
    try
    {
        const { closedLines } = require('./away-acts-plan.mts') as typeof import('./away-acts-plan.mts');
        const closed = closedLines(root, guardFreshSessionStartState.payload);
        return closed.length ? `\n${closedText(closed)}` : '';
    }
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
  // required on use, never imported at the top: an update that runs this hook before mode-settings.mts lands (as with
  // fresh-session.mts in the command file) still answers every other route
  const ms = require('./mode-settings.mts') as typeof import('./mode-settings.mts');
  if (flags.mode === 'auto-compact' && flags.compact && !ms.claudeServed(root, process.env)) return ms.COMPACT_NOT_SERVED;   // Claude Code's own keys: nothing written
  const [input, held, envIs] = [{ ...guardFreshSessionStartState.payload, cwd: root }, ms.autoRunHeld(root), (k: string) => String(pre.envOf(process.env, k) ?? '').trim()];
  const inherited = flags.mode === 'auto-run' && !held ? ms.autoRunInherited(root, process.env) : null;   // D2: read before the write below, which it never sees
  const refusal = flags.autoRun === 'on' ? pre.autoRunRefusal(input, undefined, flags) : '';   // a seat: the prompt never gets here
  const r: { why?: string } | WriteResult | null = refusal ? { why: refusal }
    : flags.autoRun ? ms.writeModes(root, flags.autoRun === 'on' ? { ALFRED_CODE_AUTO_RUN: '1', ALFRED_CODE_AUTO_RUN_PRESENCE: flags.presence, ALFRED_CODE_AUTO_COMPACT: '1' }
      : { ALFRED_CODE_AUTO_RUN: '0', ALFRED_CODE_AUTO_RUN_PRESENCE: null })
      : flags.compact === 'off' && pre.autoRunFor(input, undefined, flags) ? { why: 'held' }   // D11: auto-run holds it on, nothing written
        : flags.compact ? ms.writeModes(root, { ALFRED_CODE_AUTO_COMPACT: flags.compact === 'on' ? '1' : '0' }) : null;
  const why = r && r.why ? ms.WHY[r.why] || r.why : '';
  if (flags.autoRun === 'on') ledgerRow({ mode: 'auto', kind: why ? 'auto-start-refused' : 'auto-start',
    reason: `auto-run: the mode command - ${why || 'the variable written'}` });
  if (why === 'held') return '[mode] auto-compact stays ON: auto-run is on - type /alfred-code:mode:auto-run off first';
  // D7: off ends it for the checkout - any session's hook-written stamp goes; a hand-written one (no session line) stays.
  // Off is the safe direction, so the run's stamp and marker go even when the file could not be saved (final review, 2).
  let ended = false;
  if (flags.autoRun === 'off') {
    const file = (stamp && stamp.file) || (layout ? layout.findState(root, 'approvals', 'APPROVAL', process.env) : '');
    try { const text = fs.readFileSync(file, 'utf8').slice(0, 4096);
      if (/^AUTO\b/.test(text) && /^session:/m.test(text)) { fs.rmSync(file); ended = true; } } catch { /* none, or left: an old reader */ }
    if (markerFile && fs.existsSync(markerFile)) try { fs.rmSync(markerFile); ended = true; } catch { /* left: the hold reads it */ }
    if (ended || (held && !why) || (inherited && inherited.held === 'own' && !why)) ledgerRow({ mode: 'auto', kind: 'auto-end', reason: 'auto-run ended: the user typed /alfred-code:mode:auto-run off' });
  }
  if (flags.autoRun === 'off' && inherited && inherited.held === 'own')   // D3: an off over an inherited on
    return why ? ms.offRefused(inherited.from, (r as { why: string }).why) : ms.offHere(inherited.from) + ms.said((r as WriteResult));
  if (why && ended) return `[mode] ${flags.mode} could not be saved: ${why} - this session's run is ended, the file is unchanged`;
  if (why) return `[mode] ${flags.mode} could not be saved: ${why} - nothing changed`;
  if (flags.autoRun === 'on') {
    const said = ms.said((r as WriteResult));
    if (flags.presence) return flags.presence === 'present' ? AUTO_ON_PRESENT + said : AUTO_ON_AWAY + said + closedHere(root);
    return AUTO_ON + said + AUTO_ON_HINT;
  }
  if (flags.autoRun === 'off')
    return `[mode] auto-run is OFF${envIs('AUTO_COMPACT') === '1' ? ' - auto-compact stays ON until /alfred-code:mode:auto-compact off' : ''}${ms.said((r as WriteResult))}`;
  if (held && held !== 'own' && flags.mode === 'auto-run')   // a 1 nobody vouches for is said, never taken
    return `[mode] auto-run is OFF: the file holds it, but ${ms.WHY[held === 'tracked' ? held : 'unvouched']} - asks stay with you`;
  if (!r && inherited && ['tracked', 'unvouched'].includes(inherited.held))   // the same, for the member's file
    return `[mode] auto-run is OFF: ${inherited.from}'s file holds it, but ${ms.WHY[inherited.held]} - asks stay with you`;
  if (!r) {
    const on = Boolean((flags.mode === 'auto-run' ? pre.autoRunFor : pre.compactCause)(input, undefined, flags));
    const word = on && flags.mode === 'auto-run' ? ms.presenceHeld(root, process.env) : '';
    return `[mode] ${flags.mode} is ${on ? 'ON' : 'OFF'}${word ? ` (${word})` : ''}${ms.fromTag(root, flags.mode === 'auto-run' ? 'ALFRED_CODE_AUTO_RUN' : 'ALFRED_CODE_AUTO_COMPACT', on, process.env)}`;
  }
  ledgerRow({ mode: 'auto', kind: 'compact-flag', reason: `auto-compact ${flags.compact}` });
  const allOff = ['FOR_1M', 'FOR_300K', 'FOR_200K', 'DEFAULT'].every((k: string) => envIs(`CONTEXT_WINDOW_${k}`) === '0');
  const windowNote = flags.window ? '. The window is not set here: Claude Code reads autoCompactWindow from your account settings (~/.claude/settings.json).' : '';   // D3
  if (flags.compact === 'off') return '[mode] auto-compact is OFF: fresh-session asks are back. From the next session Claude Code no longer compacts'
    + ` by itself here - /compact still works${allOff ? ' - the fresh-session offer is off here too, so nothing else relieves a full context' : ''}`
    + ms.said((r as WriteResult)) + windowNote;
  // Claude Code reads the window when claude launches: a /clear in the same process kept the old one (usage audit
  // 2026-11-19, 5e550105: the mode was saved 21 s before its /clear, and the session compacted at 967.6k of 1M).
  const id = (() => { try { return guardFreshSessionStartState.fresh.sessionModelId(); } catch { return null; } })();   // no engine: its own point
  const windowOf = id ? (r as WriteResult).windows[id] : undefined;
  return `[mode] auto-compact is ON: no fresh-session ask is made. From the next launch of claude - a /clear keeps the window this launch read - Claude Code compacts at ${
    windowOf ? `${Math.round(windowOf / 1000)}k on ${id}` : 'its own point'}${ms.said((r as WriteResult))}${windowNote}`;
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
  let stamp = null;
  try { stamp = pre.approvalStamp({ ...guardFreshSessionStartState.payload, cwd: root }); } catch { stamp = null; }
  const lines = flags.mode ? [modeCommand(pre, flags, root, stamp, markerFile)].filter(Boolean) : [];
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
