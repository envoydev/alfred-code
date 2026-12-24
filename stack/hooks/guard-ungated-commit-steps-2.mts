// guard-ungated-commit-steps-2.mts - the nested functions of `main`, lifted to module scope; each takes the call's context first.
// A part of guard-ungated-commit-command.mts, whose `main` it was lifted out of (Rule L). It holds no state of its own: the context of one call carries it. What the hook is for: see the command file head.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import type { Answer, PendingReceipt, Proof, ReceiptCall, ScanCall } from './guard-ungated-commit-types.mts';
import { CONSENT_PR, CONSENT_VERB, REVIEW_NAMED_RE, TRANSCRIPT_SCAN_MAX, WAIVER_WORDS, bareLabel, consentIn, harnessRow, madePrAsk, namesPr, normQuote, prelude, readTurn, takenBack, typedRowText, consentSaid, refusesCommit } from './guard-ungated-commit-receipts.mts';
import { clausesOf, mayRefuse, namesNo, asksDespite, picksSay, turnSays, type Act, type Goes } from './guard-ungated-commit-receipts.mts';
import { rejectedWords } from './hook-prelude-transcript.mts';
import type { UngatedCommitContext } from './guard-ungated-commit-context.mts';
import { quoteTyped, receiptRead, reviewsNamed } from './guard-ungated-commit-steps-1.mts';

const requireHere = createRequire(import.meta.url);

const require = createRequire(import.meta.url);
// The code loop's spelling before 2.2.0: with words no run took, it proves by its result line, as the other older loops do.
const OLD_CODE_LOOP = /(?:^|:)alfred-loop-quality$/i; // legacy

// The repository a folder is in, a linked worktree the same as its main one; '' where git cannot say.
function repositoryOf(ctx: UngatedCommitContext, dir: string): string {
  try { return fs.realpathSync.native(path.resolve(dir, execFileSync(...ctx.gitSafe(['rev-parse', '--git-common-dir'], { cwd: dir, timeout: ctx.gitTimeout(), stdio: ['ignore', 'pipe', 'ignore'] })).toString().trim())); } catch { return ''; }
}

// The loop-quality calls of the session are proven together, by the run files: every run this session took, a type for each unit in the
// act's repository whose verdict counts (quality-run-proof.mts) and whose result line stands somewhere in the transcript. The line is a
// cross-check alone. Returns the calls judged here; one call by the old spelling is left to the old code loop where no run took its
// words. A run file or a module that cannot be read proves nothing.
function proveRuns(ctx: UngatedCommitContext, calls: ScanCall[], lines: ReadonlySet<string>): Set<ScanCall> {
  let judged = calls.filter((k) => k.loop && !OLD_CODE_LOOP.test(k.loop.name));
  let runs: import('./quality-run-proof.mts').Taken[] = [];
  try {
    const proof = require('./quality-run-proof.mts') as typeof import('./quality-run-proof.mts');
    const me = String(ctx.payload.session_id ?? '');
    runs = [...new Map(calls.flatMap((k) => (k.loop ? proof.takenRuns(k.loop.base, me) : [])).map((run) => [run.id, run])).values()];
    judged = calls.filter((k) => k.loop && (!OLD_CODE_LOOP.test(k.loop.name) || runs.some((run) => proof.sameWords(run.args, k.loop?.args ?? ''))));
  } catch { runs = []; }
  const call = judged[0]?.loop;
  if (!call) return new Set();
  const here = repositoryOf(ctx, ctx.root);
  // one git call a folder, however many units lie in it
  const repos = new Map([...new Set(runs.flatMap((run) => run.units.map((u) => u.root)))].map((dir) => [dir, repositoryOf(ctx, dir)]));
  const short: Record<string, string> = { 'architecture-quality': 'architecture', 'code-quality': 'code', 'test-coverage-quality': 'tests' };
  const counted = runs.flatMap((run) => run.units).filter((u) => u.at > 0 && lines.has(u.part));
  let held = false;
  // when each run that proved something started: the newest loop call at or before it was taken, else the take itself
  const starts: number[] = [];
  let proved = false;
  for (const run of runs) {
    const mine = here ? run.units.filter((u) => repos.get(u.root) === here) : [];
    held ||= mine.length > 0;
    for (const u of mine) if (u.ask && lines.has(u.part)) ctx._scan.asks.add(u.ask);
    const ended = mine.filter((u) => u.at > 0 && lines.has(u.part));
    if (!ended.length) continue;
    for (const met of ctx.reviewsMet(call.name, [...new Set(mine.map((u) => short[u.part] ?? ''))].join(', '), ended.map((u) => u.part))) ctx._scan.ran.add(met);
    // each unit is a review of the files it covers, as of its own verdict: an edit behind that one was not reviewed by it
    for (const u of ended) ctx._scan.codeReviews.push({ ts: u.at, targets: [], loop: { part: u.part, under: u.under, covers: u.covers } });
    proved = true;
    const own = judged.map((k) => k.ts).filter((ts) => ts > 0 && ts <= run.takenAt);
    // A take with no readable time proves no order: Infinity makes a pick be measured against what changed since it.
    starts.push(own.length ? Math.max(...own) : run.takenAt || Infinity);
  }
  // The consent order and the snapshots take the time the review started, as for every other loop: its call's.
  if (proved) {
    ctx._scan.reviews.push(...starts);
    ctx._scan.typedDone.push(...judged.filter((k) => k.loop?.typed).map((k) => k.ts));
    for (const k of judged) if (k.id) ctx._scan.done.add(k.id);
  }
  if (!held && counted.length) {
    const blind = here ? counted.find((u) => !repos.get(u.root))?.root : ctx.root;
    ctx._scan.elsewhere.add(blind ? `ran, but git cannot name the repository of ${path.basename(blind)}` : `ran on ${[...new Set(counted.map((u) => path.basename(u.root)))].join(', ')}, not on ${path.basename(ctx.root)}`);
  }
  return new Set(judged);
}

export function transcriptScan(ctx: UngatedCommitContext) {
  if (ctx._scan) return ctx._scan;
  // ran: the bare name of every skill run - the model's Skill call or the user's typed slash command; reviews: when each
  // review started (ms); reviewSeat: a verifier or reviewer seat reported; codeReviews: when each review of the CODE
  // started (the plan review left out) and what it covered (null: the whole change); answers: each AskUserQuestion
  // answer, its labels and when it landed; done: the tool_use ids of the review calls that counted; typedDone: when each
  // typed review that counted started.
  ctx._scan = { ran: new Set(), labels: new Set(), typed: [], typedRaw: [], reviews: [], reviewSeat: false, codeReviews: [], answers: [], refused: new Set(),
    done: new Set(), typedDone: [], unprovenFindings: [], unprovenAt: [], elsewhere: new Set(), asks: new Set() };
  const tp = ctx.payload.transcript_path;
  if (!tp) return ctx._scan;
  // A Skill or seat call counts once the scan is done, and only when its result was no error: a call another hook
  // refused, or a skill that does not exist, still leaves its tool_use row (a fifth side note, 2026-10-22: the
  // fresh-session gate refused review-code late in a session, and that call passed for the review). A review SEAT counts
  // only once it reported (a seventh side note; the user's ruling 'Seats must finish', 2026-10-22): a foreground seat's
  // result row is its report; a background one's is a launch notice (`toolUseResult.status: async_launched`), so it
  // counts at its `<task-notification>` naming its `<tool-use-id>` with `<status>completed</status>`. A review SKILL, the
  // model's call or the user's typed command, counts once its result line followed it (the user's 'Fix ALL left gaps',
  // 2026-10-22: a Skill review counted once it launched) - hook-prelude.mts REVIEW_PROOF, in the model's own text or in the
  // report of a seat dispatched after the call (review-code and review-security hand a large change to one).
  const calls: ScanCall[] = [];
  const proofs: Proof[] = [];
  const seatIds = new Set();
  const seatDone = new Set();
  const agentAt = new Map();
  // when each Agent / Task call reported: a foreground result that is neither an error nor a launch notice, or a
  // background seat's completed notification
  const agentDoneAt = new Map();
  // A text block is one proof however many result lines it holds: a report's `**Findings:**` header and its closing
  // `Findings:` line are one review's (2026-11-04: counting every line let one report close two reviews).
  const proofsIn = (text: string, at: number, after = 0) => {
    for (const [kind, re] of Object.entries(ctx.REVIEW_PROOF)) if (re.test(text)) proofs.push({ at, kind, after, parts: kind === 'outcome' ? ctx.outcomeParts(text) : [] });
  };
  const textOf = (c: unknown) => (typeof c === 'string' ? c : Array.isArray(c) ? c.map((p) => (p && typeof p.text === 'string' ? p.text : '')).join('\n') : '');
  // one message the user typed, a user row's or a queued one's, as consentSaid reads it for the stop hook too
  const heard = (at: number, text: string, ts: number, origin?: unknown) => {
    const reading = consentSaid(text, harnessRow(text), origin);
    if (!reading) return;
    const { words, ...rest } = reading;
    if (words) ctx._scan.typed.push(normQuote(words));
    ctx._scan.typedRaw.push({ at, text: words, ts, ...rest });
  };
  // The words given with a rejected call are the person's: a refusal in them is read as a typed one. They are never a
  // yes, so words that refuse nothing are not kept at all.
  const heardRejected = (at: number, said: string, ts: number) => {
    if (!said) return;
    const acts = ['push', 'force', 'merge', 'release', 'pr', 'commit'] as const;
    if (refusesCommit(said) || acts.some((act) => turnSays(said, act, 'rejected', false) === true)) ctx._scan.typedRaw.push({ at, text: '', said, ts, notice: true, rejected: true });
  };
  // The checkpoint's receipt writer is a result line too (2026-11-04, the commit-path A/B's smoke: in 4 of 4 runs the
  // reviews' reports stayed in thinking, stored empty, and no Findings line reached the transcript whatever the refusal
  // said). The call counts when it runs `node <receipt.js> commit` with a `--findings` value and no `--dry-run` - the
  // script named by its path, or by a variable the same command set to that path (`R=".../receipt.js"` then
  // `node "$R" commit`, the shape every smoke run used). The write is proven by the writer's own `wrote ...COMMIT-GATE`
  // line, or by the COMMIT-GATE file's time inside the call's window - its call row minus 2s to its result row plus 2s (a
  // pipe or a redirect cut the line from 22 of 118 measured calls; 3.12, D3). It closes each open review whose result
  // line is Findings (never a loop's Outcome) that it speaks for - the two reviews of the code always, the security
  // review when the command names it or carries --security, the plan review when the command names it (D2) - unless a
  // seat sent after that review had not reported before the call. An echo, another script, or a call with neither proof
  // is no receipt.
  const RECEIPT_RUN = /(?:^|[;&|(\n])[ \t]*(?:[A-Za-z_]\w*=(?:"[^"\n]*"|'[^'\n]*'|[^\s;&|]*)[ \t]+)*(?:[^\s;&|"']*[\\/])?node(?:\.exe)?(?:[ \t]+-[^\s;&|]*)*[ \t]+("[^"\n]*"|'[^'\n]*'|[^\s;&|"']+)(?:[ \t]|\\\r?\n)+commit(?=[\s;&|]|$)/g;
  const receiptCommit = (cmd: unknown) => {
    if (typeof cmd !== 'string' || !/(?:^|\s)--findings(?:=|\s+)\S/.test(cmd) || /(?:^|\s)--dry-run\b/.test(cmd)) return false;
    for (const m of cmd.matchAll(RECEIPT_RUN)) {
      const script = (m[1] as string).replace(/^(["'])(.*)\1$/, '$2');
      if (/(?:^|[\\/])receipt\.js$/.test(script)) return true;
      const v = /^\$(?:\{(\w+)\}|(\w+))$/.exec(script);
      const name = v && (v[1] || v[2]);
      if (name && new RegExp(`(?:^|[\\s;&|(])\\$?${name}[ \\t]*=[ \\t]*(["']?)[^\\n;"']*receipt\\.js\\1(?=[\\s;&|]|$)`).test(cmd)) return true;
    }
    return false;
  };
  const receiptPending: Map<string, PendingReceipt> = new Map();
  const receiptCalls: ReceiptCall[] = [];
  const receipts: Array<{ at: number, receipt: boolean, speaks: Set<string> }> = [];
  let rowNo = 0;
  let fd;
  try {
    const size = fs.statSync(tp).size;
    fd = fs.openSync(tp, 'r');
    let pos = Math.max(0, size - TRANSCRIPT_SCAN_MAX);
    let carry = pos > 0 ? null : '';
    const CHUNK = 4 * 1024 * 1024;
    const buf = Buffer.alloc(CHUNK);
    const tsOf = (row: { timestamp?: string } | null | undefined) => { const t = Date.parse(((row && row.timestamp) as string)); return Number.isFinite(t) ? t : 0; };
    const onLine = (line: string) => {
      // each row's place in the transcript, a block's place inside its row
      const at = ++rowNo * 1000;
      if (line.length < 1024 * 1024 && (/"name"\s*:\s*"(?:Skill|Agent|Task)"/.test(line) || line.includes('"answers"')
        || (/"type"\s*:\s*"assistant"/.test(line) && /Findings|Outcome|receipt\.js/.test(line)))) {
        let row = null;
        try { row = JSON.parse(line); } catch { row = null; }
        const c = row && row.message && row.message.content;
        if (row && row.type === 'assistant' && Array.isArray(c)) {
          c.forEach((b, i) => {
            if (!b) return;
            if (b.type === 'text' && typeof b.text === 'string') proofsIn(b.text, at + i);
            if (b.type !== 'tool_use' || !b.input) return;
            if ((b.name === 'Bash' || b.name === 'PowerShell') && b.id && receiptCommit(b.input.command)) receiptPending.set(String(b.id), { at: at + i, ts: tsOf(row), cmd: String(b.input.command) });
            if (/^(?:Agent|Task)$/.test(b.name) && b.id) agentAt.set(String(b.id), at + i);
            const named = b.name === 'Skill' ? String(b.input.skill || b.input.command || '') : /^(?:Agent|Task)$/.test(b.name) ? String(b.input.subagent_type || '') : '';
            if (!named) return;
            const ts = tsOf(row);
            const base = row.cwd || ctx.projectDir || ctx.root;
            const seat = b.name !== 'Skill' && ctx.REVIEW_SEAT.test(named);
            const review = b.name === 'Skill' && ctx.REVIEW_SKILL.test(named.trim()) ? ctx.reviewKind(named) : null;
            if (seat && b.id) seatIds.add(String(b.id));
            const loop = review === 'loop-quality' ? { name: named.trim(), args: String(b.input.args ?? ''), base, typed: false } : undefined;
            calls.push({ id: b.id ? String(b.id) : '', at: at + i, seat, review, ts, loop, apply: (ended) => {
              if (b.name === 'Skill') for (const met of ctx.reviewsMet(named, b.input.args, ended)) ctx._scan.ran.add(met);
              if (seat) { ctx._scan.reviews.push(ts); ctx._scan.reviewSeat = true; ctx._scan.codeReviews.push({ ts, targets: ctx.briefTargets(b.input.prompt, base) }); }
              if (review) ctx._scan.reviews.push(ts);
              if (review && review !== 'verify-plan') ctx._scan.codeReviews.push({ ts, targets: ctx.reviewTargets(named, b.input.args, base), args: String(b.input.args || ''), base });
            } });
          });
        }
        const answers = row && row.toolUseResult && row.toolUseResult.answers;
        if (answers && typeof answers === 'object') {
          const picks: Array<[string, string]> = [];
          for (const [question, a] of Object.entries(answers)) for (const one of [a, ...String(a).split(/,\s*/)]) if (normQuote(one)) picks.push([question, String(one)]);
          const labels = picks.map(([, one]) => normQuote(one));
          if (labels.length) ctx._scan.answers.push({ at, ts: tsOf(row), labels, picks, text: Object.values(answers).map(String).join(', '),
            user: (() => { try { return prelude().byUser(row) === true; } catch { return false; } })(),   // D25: who gave it
            hook: (() => { try { return prelude().answerSource(row).startsWith('hook'); } catch { return false; } })() });
        }
      }
      // a seat's own result: a review seat's report, unless it is a background seat's launch notice (a report past 1MB
      // is no notice), and any seat's report may carry a Skill review's result line
      if (agentAt.size && line.includes('"tool_result"')) {
        for (const id of new Set([...line.matchAll(/"tool_use_id"\s*:\s*"([^"]+)"/g)].map((m) => (m[1] as string)))) {
          const sentAt = agentAt.get(id);
          if (sentAt === undefined) continue;
          if (line.length >= 1024 * 1024) { if (seatIds.has(id)) seatDone.add(id); if (!agentDoneAt.has(id)) agentDoneAt.set(id, at); continue; }
          let row = null;
          try { row = JSON.parse(line); } catch { row = null; }
          const c = row && row.message && row.message.content;
          const own = Array.isArray(c) && c.find((x) => x && x.type === 'tool_result' && String(x.tool_use_id) === id);
          if (!own || own.is_error === true) continue;
          const text = textOf(own.content);
          if ((row.toolUseResult && row.toolUseResult.status === 'async_launched') || /^\s*Async agent launched/.test(text)) continue;
          if (seatIds.has(id)) seatDone.add(id);
          if (!agentDoneAt.has(id)) agentDoneAt.set(id, at);
          proofsIn(text, at, sentAt);
        }
      }
      // the receipt writer's own result: it wrote the commit receipt
      if (receiptPending.size && line.includes('"tool_result"') && line.length < 1024 * 1024) {
        for (const id of new Set([...line.matchAll(/"tool_use_id"\s*:\s*"([^"]+)"/g)].map((m) => (m[1] as string)))) {
          const call = receiptPending.get(id);
          if (call === undefined) continue;
          let row = null;
          try { row = JSON.parse(line); } catch { row = null; }
          const c = row && row.message && row.message.content;
          const own = Array.isArray(c) && c.find((x) => x && x.type === 'tool_result' && String(x.tool_use_id) === id);
          if (!own || own.is_error === true) continue;
          // the call's own result that is no error decides: the wrote line, else the file's time (below)
          receiptPending.delete(id);
          receiptCalls.push({ ...call, endTs: tsOf(row), wrote: /^\s*wrote\s[^\n]*COMMIT-GATE/m.test(textOf(own.content)) });
        }
      }
      // a background seat's completion, and the report it carries
      if (agentAt.size && line.includes('<task-notification>')) {
        let text = line;
        if (line.length < 1024 * 1024) {
          try { const row = JSON.parse(line); text = textOf(row && row.message && row.message.content) || line; } catch { text = line; }
        }
        for (const [block] of text.matchAll(/<task-notification>[\s\S]*?(?:<\/task-notification>|$)/g)) {
          const id = (/<tool-use-id>([^<]+)<\/tool-use-id>/.exec(block) || [])[1];
          if (!id || !agentAt.has(id) || (/<status>([a-z_]+)<\/status>/.exec(block) || [])[1] !== 'completed') continue;
          if (seatIds.has(id)) seatDone.add(id);
          if (!agentDoneAt.has(id)) agentDoneAt.set(id, at);
          if (text !== line) proofsIn(block, at, agentAt.get(id));
        }
      }
      // a call's error result: the call never ran (an error result is short; a longer row is a seat's report)
      if (line.includes('"tool_result"') && /"is_error"\s*:\s*true/.test(line) && line.length < 1024 * 1024) {
        let row = null;
        try { row = JSON.parse(line); } catch { row = null; }
        const c = row && row.message && row.message.content;
        if (Array.isArray(c)) for (const b of c) if (b && b.type === 'tool_result' && b.is_error === true && b.tool_use_id) {
          ctx._scan.refused.add(String(b.tool_use_id));
          if (!row.isSidechain) heardRejected(at, rejectedWords(b.content), tsOf(row));
        }
      }
      if (line.includes('"label"')) {
        for (const m of line.matchAll(/"label"\s*:\s*"((?:[^"\\]|\\.)*)"/g)) {
          let lbl;
          try { lbl = JSON.parse(`"${m[1]}"`); } catch { lbl = m[1]; }
          ctx._scan.labels.add(normQuote(lbl));
        }
      }
      // A message the user typed while the model worked is a `queued_command` attachment, not a user row (final review I2): a
      // human-origin one is a typed turn, so its 'commit it' gives consent and its 'wait, do not commit' takes it back. A task
      // notice or any other origin is the harness's. Same transcript file; discard-consent.mts reads these rows too.
      if (line.includes('"queued_command"') && !/"type"\s*:\s*"tool_result"/.test(line)) {
        let row;
        try { row = JSON.parse(line); } catch { row = null; ctx._scan.typedRaw.push({ at, text: '', ts: 0, unread: true }); }
        const att = row && row.type === 'attachment' && row.attachment;
        if (att && att.type === 'queued_command' && att.origin && att.origin.kind === 'human') {
          const text = textOf(att.prompt);
          if (text.trim()) heard(at, text, tsOf(row));
        }
      }
      // A turn the user TYPED: a user row whose content is text, never a tool_result (an ask's answer is the
      // harness's row) and never a meta row (a skill body, a command expansion). The raw test names a tool_result BLOCK
      // (a typed string holds its quotes escaped, so no typed row is lost) and spares the parse of those large rows.
      // A row of any length is read (a pasted picture makes a long one); one that does not parse is the newest turn, its text
      // unread: it consents to nothing.
      if (/"type"\s*:\s*"user"/.test(line) && !/"type"\s*:\s*"tool_result"/.test(line)) {
        let row;
        try { row = JSON.parse(line); } catch { ctx._scan.typedRaw.push({ at, text: '', ts: 0, unread: true }); return; }
        if (!row || row.type !== 'user' || row.isMeta || row.isCompactSummary) return;   // a compaction summary quotes old words: never a typed turn
        const text = typedRowText(row.message && row.message.content);
        if (text === null) return;
        // A slash command the user typed, tagged or raw, is a typed turn whose words are its arguments (empty with none): a
        // later command, `/model opus` included, ends an earlier 'commit it' (N01, one extra ask on the safe side). Any other
        // row is a typed turn unless the harness wrote it (consentSaid). The gate's own openers and a sibling hook's Stop hold
        // (final review I1) are the harness's rows too, and say nothing.
        if (harnessRow(text) || !/^\s*(?:<(?:local-command|bash-|task-notification)|Stop hook feedback:)/.test(text)) heard(at, text, tsOf(row), row.origin?.kind);
        // a review the user TYPED as a slash command is a review run too, once its result line followed it
        const typedSkill = /<command-name>\/?([\w:-]+)<\/command-name>/.exec(text);
        if (typedSkill && ctx.REVIEW_SKILL.test((typedSkill[1] as string))) {
          const name = typedSkill[1];
          const ts = tsOf(row);
          const review = ctx.reviewKind(name);
          const typedArgs = (/<command-args>([\s\S]*?)<\/command-args>/.exec(text) || [])[1];
          const base = row.cwd || ctx.projectDir || ctx.root;
          const loop = review === 'loop-quality' ? { name: String(name), args: String(typedArgs ?? ''), base, typed: true } : undefined;
          calls.push({ id: '', at, seat: false, review, ts, loop, apply: (ended) => {
            for (const met of ctx.reviewsMet(name, typedArgs, ended)) ctx._scan.ran.add(met);
            ctx._scan.reviews.push(ts);
            ctx._scan.typedDone.push(ts);
            if (review !== 'verify-plan') ctx._scan.codeReviews.push({ ts, targets: ctx.reviewTargets(name, typedArgs, base), args: String(typedArgs || ''), base });
          } });
        } else if (typedSkill) ctx._scan.ran.add(ctx.bareSkill(typedSkill[1]));
      }
    };
    while (pos < size) {
      const n = fs.readSync(fd, buf, 0, Math.min(CHUNK, size - pos), pos);
      if (n <= 0) break;
      pos += n;
      const text = buf.toString('utf8', 0, n);
      const lines = text.split('\n');
      // the first line of a cut-in read is a torn row - dropped
      if (carry === null) { lines.shift(); carry = ''; }
      lines[0] = carry + lines[0];
      carry = (lines.pop() as string);
      for (const l of lines) onLine(l);
    }
    if (carry) onLine(carry);
  } catch { /* unreadable: nothing more collected */ }
  try { if (fd !== undefined) fs.closeSync(fd); } catch { /* closed */ }
  // D3: a write whose wrote line a pipe or a redirect cut is proven by the COMMIT-GATE file's time inside the call's
  // window - its call row minus 2s to its result row plus 2s, both rows timed. Read once, only when some call needs it.
  const RECEIPT_WINDOW_MS = 2000;
  let gateMs = 0;
  if (receiptCalls.some((k) => !k.wrote)) { try { gateMs = fs.statSync(receiptRead(ctx, 'COMMIT-GATE')).mtimeMs; } catch { gateMs = 0; } }
  // D2: the review kinds a receipt speaks for - the two reviews of the code always (they stand for each other), the
  // security review when the command names it or carries --security, the plan review when the command names it.
  const SECURITY_FLAG = /(?:^|\s)--security(?:=|\s+)\S/;
  const speaksFor = (cmd: string) => {
    const named = reviewsNamed(ctx, cmd);
    const out = new Set(['verify-code', 'review-code']);
    if (named.includes('review-security') || SECURITY_FLAG.test(cmd)) out.add('review-security');
    if (named.includes('verify-plan')) out.add('verify-plan');
    return out;
  };
  for (const k of receiptCalls) {
    const inWindow = gateMs > 0 && k.ts > 0 && k.endTs > 0 && gateMs >= k.ts - RECEIPT_WINDOW_MS && gateMs <= k.endTs + RECEIPT_WINDOW_MS;
    if (k.wrote || inWindow) receipts.push({ at: k.at, receipt: true, speaks: speaksFor(k.cmd) });
  }
  // Each result line closes the NEWEST open review when it is that review's kind, and nothing otherwise: a review left
  // unfinished stays open under a later one, and a loop's verifier reporting Findings closes no review-code before it.
  // A seat's report closes only a review started before the seat was sent. A review a receipt followed but did not speak
  // for stays open and keeps only its start time, for the consent order (D2).
  const reviewCalls = calls.filter((k) => k.review && !(k.id && ctx._scan.refused.has(k.id)));
  const open: ScanCall[] = [];
  const proven = new Set();
  const events: Array<{ at: number, call?: ScanCall, proof?: Proof, receipt?: boolean, speaks?: Set<string> }> = [...reviewCalls.map((k) => ({ at: k.at, call: k })), ...proofs.map((p) => ({ at: p.at, proof: p })), ...receipts].sort((a, b) => a.at - b.at);
  // a seat sent after the review, never refused, that had not reported before the receipt call: the review was unfinished
  const seatRunning = (from: number, to: number) => [...agentAt].some(([id, sent]) => sent > from && sent < to && !ctx._scan.refused.has(id)
    && !(agentDoneAt.has(id) && agentDoneAt.get(id) < to));
  for (const e of events) {
    if (e.call) { open.push(e.call); continue; }
    if (e.receipt) {
      for (let j = open.length - 1; j >= 0; j--) {
        if (ctx.reviewProof((open[j] as ScanCall).review) !== 'findings' || seatRunning((open[j] as ScanCall).at, e.at)) continue;
        if ((e.speaks as Set<string | null>).has((open[j] as ScanCall).review)) proven.add(open.splice(j, 1)[0]);
        else (open[j] as ScanCall).seen = true;
      }
      continue;
    }
    // A run of loop-quality ends once per unit, and each unit's result line names its type. Only its first line closes the call, as before;
    // the types of each line go to the newest loop started before it, whatever other review stands open.
    const loop = reviewCalls.filter((k) => ctx.reviewProof(k.review) === 'outcome' && k.at < e.at && (!(e.proof as Proof).after || (e.proof as Proof).after > k.at)).at(-1);
    if (loop) loop.ended = [...(loop.ended ?? []), ...(e.proof as Proof).parts];
    const top = open[open.length - 1];
    if (top && ctx.reviewProof(top.review) === (e.proof as Proof).kind && (!(e.proof as Proof).after || (e.proof as Proof).after > top.at)) proven.add(open.pop());
  }
  const byRun = proveRuns(ctx, reviewCalls, new Set(proofs.filter((p) => p.kind === 'outcome').flatMap((p) => p.parts)));
  for (const k of calls) {
    if (byRun.has(k) || (k.id && ctx._scan.refused.has(k.id))) continue;
    if (k.seat && !seatDone.has(k.id)) continue;   // a seat still running, or one whose result is not on record
    if (k.review && !proven.has(k)) continue;      // a review skill with no result line yet
    if (k.id) ctx._scan.done.add(k.id);
    k.apply(k.ended ?? []);
  }
  // O9 (burn-down 2026-11-04): the Findings reviews run but never proven, by kind - a WAIVED refusal names none through a
  // VERIFIED line, so it names these and the receipt route instead of only the waiver words.
  // D2: a review a counted receipt followed without speaking for it stays open, and keeps only its start time - for the
  // consent order, never for what ran, what counted or what the code reviews covered.
  for (const k of open) if (k.seen && k.ts > 0) ctx._scan.reviews.push(k.ts);
  const unproven = open.filter((k) => ctx.reviewProof(k.review) === 'findings' && k.review !== 'verify-plan');
  ctx._scan.unprovenFindings = [...new Set(unproven.map((k) => k.review))];
  ctx._scan.unprovenAt = unproven.filter((k) => k.ts > 0).map((k) => ({ review: String(k.review), ts: k.ts }));
  return ctx._scan;
}

// Is this exact string one of the assistant's own AskUserQuestion option labels? Compared with the
// `(Recommended)` marker STRIPPED, because the harness stores the marked label as the user's answer
// (correction 3) - so the marker's presence proves nothing either way. A quote the user TYPED in a turn of
// their own is their words even when a label spells it too (audit 2026-10-10, session 5e550008: the user typed
// 'commit and push' after an ask had offered 'Commit and push', and the receipt quoting it was refused).
export function isOwnOptionLabel(ctx: UngatedCommitContext, span: unknown) {
  const want = normQuote(span);
  if (!want) return false;
  const s = transcriptScan(ctx);
  if (!s.labels.has(want)) return false;
  return !s.typed.some((t) => t.includes(want));
}

// The session's latest ask answer, for a denial that names what the receipt should carry: a receipt quoted the user's
// typo ('commit and oush to develop') while the picked option sat in the transcript (audit 2026-10-10, session 5e550064).
export function answerHint(ctx: UngatedCommitContext) {
  const a = transcriptScan(ctx).answers;
  if (!a.length) return '';
  const last = (a[a.length - 1] as Answer).text.replace(/\s+/g, ' ').trim().slice(0, 80);
  return ` - this session's latest ask was answered "${last}"; a picked option is written \`answered: ${last}\``;
}

// A waiver given by picking an option (deep hooks review 2026-10-16: with a non-English quote no consent, a user who answers
// in another language waives through a click): `WAIVED - answered: <label>`, `format: skipped - answered: <label>`. Null when
// the line names no answered: label; else { problem } - empty when the label skips the review in WAIVER_WORDS, an ask
// THIS session answered carries it, and someone is at the terminal (under auto-mode the Recommended option answers itself,
// and a skipped review is never the run's own call).
export function answeredWaiver(ctx: UngatedCommitContext, line: string | null | undefined): { problem: string | null } | null {
  const m = /\banswered:\s*(.+)$/i.exec(String(line || ''));
  if (!m) return null;
  const label = (m[1] as string).trim();
  if (!WAIVER_WORDS.test(label)) return { problem: `the answered: waiver (${JSON.stringify(label).slice(0, 60)}) skips no review - its label names the skip ('Skip the review and commit')` };
  if (!answeredAt(ctx, label)) return { problem: noAskProblem(ctx, 'waiver', label) };
  if (!answeredAt(ctx, label, true)) return { problem: 'the answered: waiver was picked by no person (a hook gave that answer) - a skipped review needs the user' };
  // fail closed: a throw, or a prelude with no unattendedStrict, reads as nobody present (a skipped review needs the user)
  let nobody = true;
  try { nobody = prelude().unattendedStrict?.(ctx.payload) ?? true; } catch { nobody = true; }
  if (nobody) return { problem: 'the answered: waiver was given while auto-run is on or in print mode (auto-mode answers its own Recommended option) - a skipped review needs the user' };
  return { problem: null };
}

export const labelKey = (label: unknown) => normQuote(String(label).replace(/^option\s+\d+\s*/i, '').replace(/["'\u201c\u2018\u201d\u2019]/g, ''));

// When the latest answer carrying `label` landed - with `own`, only an answer a person gave - or 0 when none carries it.
export function answeredAt(ctx: UngatedCommitContext, label: unknown, own?: boolean): number {
  const want = labelKey(label);
  let at = 0;
  for (const a of transcriptScan(ctx).answers) if (a.ts > at && a.labels.includes(want) && (!own || a.user)) at = a.ts;
  return at;
}

// The receipt's own `answered:` pick: the same, with the quote marks dropped on both sides, so a label that holds one
// ('Commit the user's fix') matches its own ask. A label no ask holds is the model's text, never the user's consent.
// `asked`: an ask holds the label. `at`: when the latest answer holding it as a yes to this gate's act landed, else 0.
// `takenBack`: the label was a yes, and a newer answer or typed message took it back.
export function pickedAt(ctx: UngatedCommitContext, label: unknown, gate: string | undefined): { asked: boolean, at: number, takenBack: boolean } {
  const key = (text: unknown) => normQuote(labelKey(text));
  const want = key(label);
  const scan = transcriptScan(ctx);
  const yes = (question: string, one: string) => pickConsents(question, one, gate);
  let asked = false;
  let at = 0;
  let byPerson = 0;
  let back = false;
  for (const a of scan.answers) {
    for (const [question, one] of a.picks || []) {
      if (key(one) !== want) continue;
      asked = true;
      if (!yes(question, one)) continue;
      if (takenBack(scan.answers, question, yes)) back = true;
      else {
        at = Math.max(at, a.ts);
        if (a.user) byPerson = Math.max(byPerson, a.ts);
      }
    }
  }
  if (at && refusedSince(ctx, byPerson, label, gate)) return { asked, at: 0, takenBack: true };
  return { asked, at, takenBack: back && !at };
}

// For a commit's `authorized:` quote: does a no the person PICKED still stand? A typed one is read by the newest-turn
// checks, and a push is judged by the call's own acts (pushRefused), which the receipt read does not know.
export function quoteTakenBack(ctx: UngatedCommitContext, gate: string | undefined): boolean {
  return gate !== 'PUSH-GATE' && lastWordIsNo(ctx, -1, 'commit', undefined, false, true);
}

// Does a no stand after `since`, the person's own pick (0 where only a hook picked it)? A person's later typed or picked
// yes lifts it. The push, the pull request and the commit share one reader of a no (the end of guard-ungated-commit-receipts.mts).
function refusedSince(ctx: UngatedCommitContext, since: number, label: unknown, gate: string | undefined): boolean {
  const push = gate === 'PUSH-GATE';
  const acts: Act[] = push ? ['push'] : ['commit'];
  // the acts the label asks for beside it: 'merge later' and 'do not merge' ask for none
  const named = clausesOf(String(label));
  if (push && namesPr(label) && !named.some((c) => namesNo(c, ['pr']))) acts.push('pr');
  if (push && named.some((c) => /\bmerg/i.test(c) && !namesNo(c, ['merge']))) acts.push('merge');
  const goes = goesTo(ctx);
  return acts.some((act) => lastWordIsNo(ctx, since, act, goes));
}

// The newest word after `since` on ONE act of the call: true where it is a no. Read newest first, so a long transcript is
// read only back to the word that decides, and not at all where no word of it can be a no. Past YES_SEARCH_MAX characters
// read, only a message that can refuse is read on, so an older no stands and the run asks again.
function lastWordIsNo(ctx: UngatedCommitContext, since: number, act: Act, goes?: Goes, unreadHolds = true, pickedOnly = false): boolean {
  let picked = false;
  const scan = transcriptScan(ctx);
  let read = 0;
  let lifted = false;
  let oldest = Infinity;
  let may = false;
  const words: Array<{ ts: number, say: () => boolean | 'lift' | null }> = [];
  const candidate = (ts: number) => { may = true; oldest = Math.min(oldest, ts); };
  const timed = [...scan.typedRaw, ...scan.answers].filter((w) => w.ts);
  for (const t of scan.typedRaw) {
    // an unread turn is a no, and its place is its line: after every word read above it, before the ones below
    const ts = t.unread ? timed.reduce((newest, w) => ((w.at || 0) < (t.at || 0) && w.ts > newest ? w.ts : newest), 0) + 0.5 : t.ts || Infinity;
    if (!(ts > since) || (t.unread && !unreadHolds)) continue;
    const said = t.said ?? t.text;
    const refusing = !!t.unread || !!t.rejected || mayRefuse(said);
    if (refusing) candidate(ts);
    words.push({ ts, say: () => {
      if (t.unread) return true;
      if (!refusing && read > YES_SEARCH_MAX) return null;
      read += said.length;
      return turnSays(said, act, t.rejected ? 'rejected' : t.notice ? 'notice' : 'typed', lifted, goes);
    } });
  }
  // a typed turn or a pick with no time is the newest, as the trivial bar reads it. A hook's own answer is nobody's.
  for (const a of scan.answers) {
    const ts = a.ts || Infinity;
    if (!(ts > since) || a.hook) continue;
    const said = picksSay(a.picks || [], act, !!a.user, (question, one, gate) => pickConsents(question, one, gate), goes);
    if (said === true) { candidate(ts); picked = true; }
    words.push({ ts, say: () => said });
  }
  if (!may || (pickedOnly && !picked)) return false;
  for (const word of words.filter((w) => w.ts >= oldest).reverse().sort((a, b) => b.ts - a.ts)) {
    const said = word.say();
    if (said === 'lift') lifted = true;
    else if (said !== null) return said;
  }
  return false;
}
const YES_SEARCH_MAX = 400_000;

// Is the user's latest word a no to anything this call does? Each act is judged alone (J1).
export function pushRefused(ctx: UngatedCommitContext, acts: readonly Act[]): boolean {
  const goes = goesTo(ctx);
  return acts.some((act) => lastWordIsNo(ctx, -1, act, goes));
}
// Does a push of this command go to `branch`? Yes, unless the branch it goes to is certainly another one (J4).
// Anything unread here goes there, and so does a publish that is no `git push`.
function goesTo(ctx: UngatedCommitContext): Goes {
  return (branch) => {
    const calls = (ctx.calls || []).filter((c) => c.sub === 'push');
    return !calls.length || calls.some((push) => {
      try {
        const wip = require('./guard-ungated-commit-wip.mts') as typeof import('./guard-ungated-commit-wip.mts');
        const argv = (push.argv || []).map(String);
        // every branch, another remote word, or config given on the command that moves the target
        if (push.opaque || push.xargs || argv.some((a) => /^--(?:all|branches|mirror|repo)(?:=|$)/.test(a))) return true;
        if (push.configEnv.length || push.config.some((c) => /^(?:push\.|remote\.|branch\.)/i.test(String(c)))) return true;
        const names = wip.pushPositionals(argv).slice(1).map((ref) => ref.replace(/^\+/, '').split(':').at(-1)!.replace(/^(?:refs\/)?heads\//, ''));
        // a glob, an expansion or a ref the reader did not resolve is no certain name
        if (names.some((name) => name !== '@' && !/^[\w./-]+$/.test(name))) return true;
        const named = names.filter((name) => name !== 'HEAD' && name !== '@');
        if (named.includes(branch)) return true;
        if (names.length && named.length === names.length) return false;
        const read = (args: string[]): string => {
          try { return execFileSync(...ctx.gitSafe(args, { cwd: ctx.callDir(push), timeout: 2000, stdio: ['ignore', 'pipe', 'ignore'] })).toString('utf8').trim(); }
          catch (e) { if ((e as { status?: number }).status === undefined) throw e; return ''; }
        };
        const current = read(['rev-parse', '--abbrev-ref', 'HEAD']);
        if (['', 'HEAD', branch].includes(current)) return true;
        if (names.length) return false;
        // a bare push goes where the config sends it
        if (read(['config', '--get-regexp', '^(push\\.default|remote\\..*\\.(push|mirror))$']).split('\n').some((l) => l && (!l.startsWith('push.default ') || l.endsWith(' matching')))) return true;
        const to = read(['rev-parse', '--symbolic-full-name', '@{push}']) || read(['rev-parse', '--symbolic-full-name', '@{upstream}']);
        return to.replace(/^refs\/(?:remotes\/[^/]+|heads)\//, '') === branch;
      } catch { return true; }
    });
  };
}
export const prRefusedLast = (ctx: UngatedCommitContext): boolean => lastWordIsNo(ctx, -1, 'pr');
export const commitHeld = (ctx: UngatedCommitContext): boolean => lastWordIsNo(ctx, -1, 'commit', undefined, false);

// Is the message a quote is cut from itself a yes to the gate's act? A cut can leave the refusal behind ('do not open a PR'
// quoted as 'open a PR'), so some turn, or a person's answer, holding the quote must read as a consent and no refusal whole.
export function cutFromConsent(ctx: UngatedCommitContext, quote: string, gate: string): boolean {
  const scan = transcriptScan(ctx);
  const holds = (part: Partial<typeof scan>) => quoteTyped(ctx, quote, { typedRaw: [], answers: [], ...part } as unknown as typeof scan, gate);
  return scan.typedRaw.some((t) => holds({ typedRaw: [t] }) && (readTurn(t.text, gate, quote).asks
    || (gate === 'PUSH-GATE' && asksDespite(t.text, (said) => said.toLowerCase().includes(quote.toLowerCase()) && readTurn(said, gate, quote).asks, goesTo(ctx)))))
    || scan.answers.some((a) => a.user && holds({ answers: [a] })
      && (readTurn(a.text, gate, quote).asks || (a.picks || []).some(([question, one]) => pickConsents(question, one, gate))));
}

// Is this pick a yes to the gate's act? Read as the ask's own route reads a pick (commitConsentPick): the label's own act
// words, or, for a confirm word ('Yes', 'OK', 'Do it'), the question's. A hold, or a label that names no act, is no yes.
// The route reads a commit consent, so for a push the same words must be a push consent too: the label's where the label
// names the act itself ('Commit only' stays none), else the question's. A reader that cannot load or run is no yes.
export function pickConsents(question: string, label: string, gate: string | undefined): boolean {
  // 'Make the PR' asks for the publish as a typed message does, by the same whole-message shape
  if (gate === 'PUSH-GATE' && madePrAsk(bareLabel(label))) return true;
  try {
    const { commitConsentPick } = pickRoute();
    if (gate !== 'PUSH-GATE') return commitConsentPick(question, label);
    if (commitConsentPick('', label)) return consentIn(label, gate);
    return commitConsentPick(question, label) && consentIn(`${question} ${label}`, gate);
  } catch { return false; }
}

export const PICK_ROUTE_FILE = 'guard-stop-contract-steps-4.mts';
const pickRoute = () => requireHere(`./${PICK_ROUTE_FILE}`) as typeof import('./guard-stop-contract-steps-4.mts');
export function pickRouteLoads(): boolean {
  try { return typeof pickRoute().commitConsentPick === 'function'; } catch { return false; }
}

// One text for a waiver and a receipt pick that no ask holds, with its way out. The transcript is read up to
// TRANSCRIPT_SCAN_MAX, and a resumed or other session's ask is not in it.
export function noAskProblem(ctx: UngatedCommitContext, what: string, label: string): string {
  return `the answered: ${what} (${JSON.stringify(label).slice(0, 60)}) matches no ask answered in this session that could be read here - ask again, or quote the user's typed words${answerHint(ctx)}`;
}

// What each name on the line asks for, read with the words behind it: 'loop-quality tests' asks for the tests type, not for any run of
// the loop.
function kindsNamed(ctx: UngatedCommitContext, line: unknown): string[] {
  return [...new Set([...String(line).matchAll(REVIEW_NAMED_RE)]
    .flatMap((m) => ctx.reviewsAsked(m[0], String(line).slice(m.index + m[0].length), String(line).slice(0, m.index))).filter((kind): kind is string => Boolean(kind)))];
}

// The loop-quality types a line claims, as unit parts: none where it names another review and no loop, so a loop unit carries no
// other review's claim. null where it names no review at all, and every unit counts.
export function claimedParts(ctx: UngatedCommitContext, line: unknown): Set<string> | null {
  const kinds = kindsNamed(ctx, line);
  if (!kinds.length) return null;
  return new Set(kinds.flatMap((kind) => (kind === 'loop-quality' ? ['architecture-quality', 'code-quality', 'test-coverage-quality'] : /^loop-/.test(kind) ? [kind.slice(5)] : [])));
}

export function reviewsNotRun(ctx: UngatedCommitContext, line: unknown) {
  const named = kindsNamed(ctx, line);
  if (!named.length) return [];
  const ran = new Set([...transcriptScan(ctx).ran].map(ctx.reviewKind));
  return named.filter((n) => !ran.has(n));
}

// For each type in `notRun` that a word behind or before a review's name asked for: that word, and how to take it out of the claim.
export function typeWords(ctx: UngatedCommitContext, line: unknown, notRun: readonly string[]): string[] {
  const read = new Map([...String(line).matchAll(REVIEW_NAMED_RE)]
    .flatMap((m) => ctx.reviewsRead(m[0], String(line).slice(m.index + m[0].length), String(line).slice(0, m.index))));
  return notRun.filter((kind) => read.get(kind)).map((kind) => ` - '${read.get(kind)}' was read as the ${kind} type - where it claimed no run, split the line with ';' before it`);
}

// Did ANY review of the code run in this session: a review skill (the model's call or the user's typed command - a plan
// review reads no code, so verify-plan alone is none) or a verifier / reviewer seat.
export function codeReviewRan(ctx: UngatedCommitContext) {
  const s = transcriptScan(ctx);
  if (s.reviewSeat) return true;
  return [...s.ran].some((n) => { const k = ctx.reviewKind(n); return k !== 'verify-plan' && reviewsNamed(ctx, k).length > 0; });
}

// The reviews of the code this session ran that carry a time, each with what it covered (null: the whole change).
export function timedCodeReviews(ctx: UngatedCommitContext) {
  return transcriptScan(ctx).codeReviews.filter((r) => r.ts > 0);
}

// When the newest review of the code in this session started (ms) - 0 when none carries a time, which judges nothing.
export function lastCodeReviewMs(ctx: UngatedCommitContext) {
  const times = timedCodeReviews(ctx).map((r) => r.ts);
  return times.length ? Math.max(...times) : 0;
}

// A review of the code started after `at` that did not count, with why: it was pointed at words that name no path from its
// cwd (it covers none of the change), or it ended with no `Findings:` line. Without this the refusal names only the older
// review's time, and the same review is run again to the same end. One sentence for each such review, or ''.
export function laterReviewsNotCounted(ctx: UngatedCommitContext, at: number, hhmm: (t: number) => string): string {
  const scan = transcriptScan(ctx);
  const out: string[] = [];
  for (const r of scan.codeReviews) {
    if (r.ts <= at || r.args === undefined || !r.args.trim() || !r.targets || r.targets.length) continue;
    out.push(`the review at ${hhmm(r.ts)} was pointed at ${JSON.stringify(r.args.trim().slice(0, 80))}, which names no path from ${r.base || ctx.root}, so it covers none of these files - name the files or a folder`);
  }
  for (const u of scan.unprovenAt) {
    if (u.ts <= at) continue;
    out.push(`the ${u.review} at ${hhmm(u.ts)} reached no \`Findings:\` line, so it did not count - print its report with that line as text`);
  }
  // Capped as the late-file list is: the first three, then a count.
  const shown = out.slice(0, 3).join('; ') + (out.length > 3 ? `; and ${out.length - 3} more` : '');
  return out.length ? `. Also: ${shown}` : '';
}
