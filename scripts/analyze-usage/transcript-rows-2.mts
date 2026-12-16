// analyzeTranscript's row steps (Rule L2) - the assistant-message steps: usage, tool calls and the answer side.

import { bindingsOf, claimsGreen, classifyChecks, commandHeads, expandBound, isBuildDirRead, isShellTool, locateClass, readsCheckLog, rmVerifyTail, shellReadTarget } from './classify-checks.mts';
import { ANSWER_BUDGET, ARGV_READ_RE, CHECK_WINDOW, COMPLETED_STAMP_RE, DOCS_JS_HEAD_RE, DOC_PROBE_HEAD_RE, FLOW_SKILL_RE, IN_PLACE_HEAD_RE, LONG_ANSWER, MEMORY_STORE_RE, NAV_WINDOW, RECEIPT_PROBE_RE, RECEIPT_RE, RUNTIME_HEAD_RE, SCRIPT_WRITE_RE, SOURCE_EXT_RE } from './constants.mts';
import { bashDocRoots, docRelPath, foreignDocPath, grepPatternSpans, loopOnlyProbes, maskHeredocs, maskQuoted, maskQuotedShell, pipeStages, resolveAt, segmentHead } from './doc-touch.mts';
import { approxTok, isToolUse, maskSecrets } from './format.mts';
import { houseBare } from './inventory-use.mts';
import { summarizeCauses } from './report-lines.mts';
import { ledgerDetailOf, mcpServerOf, proseOf } from './text.mts';
import type { TranscriptContext } from './transcript-context.mts';
import { cut } from './transcript-steps.mts';
import type { Row, ToolInfo } from './types.mts';

// an assistant message's usage: first sighting, peak and floor context, cache continuity, image carry, spikes, the folded maxima.
export function assistantUsage(ctx: TranscriptContext, o: Row, m: NonNullable<Row['message']>, foreign: boolean): void {
  // usage: fold as max per field per message.id (duplicate lines repeat identical
  // usage in main sessions but progressive streaming snapshots in subagent files)
  if (m.usage && m.id && m.model !== '<synthetic>') {
    if (o.attributionSkill) {
      if (o.attributionSkill !== ctx.lastSkill) ctx.s.skillTimeline.push({ ts: o.timestamp || null, skill: o.attributionSkill });
      ctx.lastSkill = o.attributionSkill;
    }
    let r = ctx.msgReg.get(m.id);
    if (!r) {
      r = { model: m.model, skill: o.attributionSkill || ctx.lastSkill || null, carried: !o.attributionSkill && !!ctx.lastSkill, foreign, u: { in: 0, cc: 0, cr: 0, out: 0 }, split: false, c1h: 0, fast: false };
      ctx.msgReg.set(m.id, r);
      if (ctx.activeInvoke) ctx.activeInvoke.msgs += 1;
      // context size is fixed at message start, so first sighting is exact for spikes
      const ctxSize = (m.usage.input_tokens || 0) + (m.usage.cache_read_input_tokens || 0) + (m.usage.cache_creation_input_tokens || 0);
      // PEAK context, not just the last one: every threshold in the stack keys off the largest
      // per-message context a session carried, and reports that quoted the final message
      // understated it by 17-43% (10 confirmations).
      if (ctxSize > ctx.s.peakCtx) { ctx.s.peakCtx = ctxSize; ctx.s.peakCtxAt = o.timestamp || null; }
      // The COLD FLOOR: the smallest context any message carried is the standing inventory -
      // system prompt, tool schemas, CLAUDE.md, the always-on rules - paid on every single
      // message and re-paid in full after every compaction. Measured at 3.7%-86.8% of a
      // session's cache-read and 23-48% of its own floor, and no report had a row for it.
      if (ctxSize > 0 && (ctx.s.floorCtx === 0 || ctxSize < ctx.s.floorCtx)) ctx.s.floorCtx = ctxSize;
      if (ctxSize > 0 && !foreign && !ctx.s.firstMsgCtx) ctx.s.firstMsgCtx = ctxSize;
      // Cache continuity, by Claude Code's OWN definition (its `Prompt cache (main)` status
      // line): a request is a MISS when it re-processed more than 5% and at least 2,000 tokens
      // of what the previous request had cached; the first request after a compaction is an
      // EXPECTED rebuild, counted apart. What a miss cost is the tokens it wrote back.
      if (ctxSize > 0) {
        const cc = m.usage.cache_creation_input_tokens || 0;
        const cr = m.usage.cache_read_input_tokens || 0;
        if (ctx.prevCache && !foreign) {
          const couldRead = ctx.prevCache.cr + ctx.prevCache.cc;
          const reprocessed = Math.max(0, couldRead - cr);
          if (couldRead > 0 && reprocessed > 0.05 * couldRead && reprocessed >= 2000) {
            const e = ctx.s.efficiency;
            if (ctx.afterCompaction) { e.expectedRebuilds += 1; e.expectedRebuildTokens += cc; }
            else {
              e.cacheMisses += 1; e.cacheMissTokens += cc;
              if (e.cacheMissAt.length < 10) e.cacheMissAt.push({ ts: o.timestamp || null, reprocessed, recached: cc });
            }
          }
        }
        ctx.prevCache = { cr, cc };
        ctx.afterCompaction = false;
      }
      // An image result is billed as pixels, never as its base64 text: what it cost is the context growth of the turn
      // that carried it, net of the text results and the previous answer's output (audit 2026-10-10, 5e550035: 70
      // screenshots read as 'Read ~933' and a spike cause '~2 tok', where the growth said ~64k).
      // The CARRY: every image already in context is re-sent as cache-read on this message too, until a compaction
      // or a /clear drops it - priced on arrival only, 29 screenshots read '~78.2k tok' where the carry was ~6.5M
      // (audit 2026-10-11, session 5e550015, 12.6% of its cache-read), and no waste analysis named them.
      if (!foreign && ctx.liveImgTok && ctxSize > 0) ctx.s.imageCarryTok = (ctx.s.imageCarryTok || 0) + ctx.liveImgTok;
      const imgN = ctx.pending.reduce((n, p) => n + (p.images || 0), 0);
      let imgTok = 0;
      if (imgN && ctx.prevCtx != null && ctxSize - ctx.prevCtx > 0) {
        const textTok = approxTok(ctx.pending.reduce((n, p) => n + p.chars, 0));
        imgTok = Math.max(0, ctxSize - ctx.prevCtx - textTok - (ctx.prevMsgReg ? ctx.prevMsgReg.u.out : 0));
        // a copied fork prefix is the parent's bill: its spike still names the cause, the total does not take it
        if (!foreign) { ctx.s.imageTok = (ctx.s.imageTok || 0) + imgTok; ctx.s.imagesMeasured = (ctx.s.imagesMeasured || 0) + imgN; ctx.liveImgTok += imgTok; }
      }
      if (ctx.prevCtx != null && ctxSize - ctx.prevCtx > 0) {
        ctx.s.spikes.push({ ts: o.timestamp, delta: ctxSize - ctx.prevCtx, ctx: ctxSize, causes: summarizeCauses(ctx.pending, imgTok) });
      } else if (ctx.prevCtx != null && (m.usage.cache_creation_input_tokens || 0) > 20000) {
        // Right after a compaction the context DROPS, so a re-cache of the rebuilt prompt has a
        // negative delta and never entered the accumulator - 279,885 tokens, 17.2% of one
        // session's whole cache-write, invisible. Keyed on the write itself, not the delta.
        ctx.s.spikes.push({
          ts: o.timestamp,
          delta: m.usage.cache_creation_input_tokens || 0,
          ctx: ctxSize,
          kind: 'cache-write',
          causes: summarizeCauses(ctx.pending, null) || 'prompt re-cached after a context reset',
        });
      }
      ctx.s.spikes.sort((a, b) => b.delta - a.delta);
      if (ctx.s.spikes.length > 5) ctx.s.spikes.length = 5;
      ctx.prevCtx = ctxSize; ctx.pending = []; ctx.prevMsgReg = r;
    }
    r.u.in = Math.max(r.u.in, m.usage.input_tokens || 0);
    r.u.cc = Math.max(r.u.cc, m.usage.cache_creation_input_tokens || 0);
    r.u.cr = Math.max(r.u.cr, m.usage.cache_read_input_tokens || 0);
    r.u.out = Math.max(r.u.out, m.usage.output_tokens || 0);
    // what the price depends on beyond the four counts: the write's TTL split and fast mode
    const ccs = m.usage.cache_creation;
    if (ccs && typeof ccs === 'object') { r.split = true; r.c1h = Math.max(r.c1h, ccs.ephemeral_1h_input_tokens || 0); }
    if (m.usage.speed === 'fast') r.fast = true;
    if (o.attributionSkill && (!r.skill || r.carried)) { r.skill = o.attributionSkill; r.carried = false; }
  }
}

// an assistant message's tool calls: tallies, reads, checks, git acts, doc touches, labels.
export function assistantTools(ctx: TranscriptContext, o: Row, m: NonNullable<Row['message']>, foreign: boolean): void {
  if (Array.isArray(m.content)) for (const c of m.content) {
    if (!isToolUse(c) || ctx.seenToolUse.has(c.id)) continue;
    ctx.seenToolUse.add(c.id);
    if (foreign) ctx.s.forkPrefix.toolCalls += 1;
    else if (o.timestamp) {
      ctx.s.toolCallTs.push(o.timestamp);
      const ix = { ts: o.timestamp, tool: c.name, id: c.id || null, detail: ledgerDetailOf(c.name, c.input), resultTs: null };
      ctx.s.toolCallIdx.push(ix);
      if (c.id) ctx.callIdxById.set(c.id, ix);
    }
    const t = ctx.s.toolCalls[c.name] || (ctx.s.toolCalls[c.name] = { calls: 0, resultChars: 0, errors: 0, firstTs: o.timestamp || null });
    t.calls += 1;
    if (c.input && typeof c.input.file_path === 'string') {
      const rel = foreignDocPath(c.input.file_path, ctx.s.cwd) ? null : docRelPath(c.input.file_path);
      if (rel) {
        const d = ctx.s.docTouches[rel] || (ctx.s.docTouches[rel] = { reads: 0, writes: 0 });
        if (c.name === 'Read') d.reads += 1;
        else if (['Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(c.name)) d.writes += 1;
      }
    }
    const info: ToolInfo = { name: c.name };
    ctx.toolSeq += 1;
    if (MEMORY_STORE_RE.test(c.name)) {
      ctx.s.efficiency.correctionsSaved += ctx.pendingSaves.length;
      ctx.pendingSaves = [];
    }
    {
      // What the call READS, on both routes - the scorecard's build-dir and re-read rows.
      const i = c.input || {};
      let readTarget = null;
      if (c.name === 'Read' && typeof i.file_path === 'string') readTarget = i.file_path;
      else if (isShellTool(c.name) && typeof i.command === 'string') readTarget = shellReadTarget(maskHeredocs(i.command));
      if (readTarget) {
        info.readTarget = readTarget;
        if (isBuildDirRead(readTarget)) info.buildDir = true;
        // One file, one key: a relative shell read and an absolute Read of it are the same file (5e550063 keyed
        // OrderCompletionHandler.cs twice), resolved against the call's own cwd.
        const key = resolveAt(typeof o.cwd === 'string' && o.cwd ? String(o.cwd).replace(/\\/g, '/') : null, readTarget) || readTarget;
        const cur = ctx.rereadTrackers[ctx.rereadTrackers.length - 1];
        if (cur && cur.before.has(key) && !cur.seen.has(key)) { cur.seen.add(key); info.reread = true; }
        ctx.readPaths.add(key);
      }
      // A copied fork prefix is the parent's navigation, counted in the parent's transcript.
      if (!foreign) {
        const nav = ctx.s.efficiency.navigation;
        const cls = locateClass(c.name, i);
        if (cls === 'symbol') nav.symbolCalls += 1;
        else if (cls === 'grep') nav.grepCalls += 1;
        if (readTarget && !info.buildDir && SOURCE_EXT_RE.test(readTarget)) {
          nav.reads += 1;
          const win = cls ? ctx.navRecent.concat(cls) : ctx.navRecent;
          if (win.includes('symbol')) { nav.located += 1; nav.symbolLocated += 1; }
          else if (win.includes('grep')) { nav.located += 1; nav.grepLocated += 1; }
        }
        ctx.navRecent.push(cls);
        if (ctx.navRecent.length > NAV_WINDOW) ctx.navRecent.shift();
      }
      // a dispatched seat may have run the check in its own transcript - the turn is covered
      if (c.name === 'Agent' || c.name === 'Task') ctx.turnHadCheck = true;
      if (/^(?:Edit|Write|MultiEdit)$/.test(c.name) && COMPLETED_STAMP_RE.test([i.new_string, i.content, ...(Array.isArray(i.edits) ? i.edits.map((x) => x && x.new_string) : [])].filter((x) => typeof x === 'string').join('\n'))) ctx.stopFlowOpen = false;
      // Every file the session TOUCHED, on both routes - the deterministic proxy for a
      // path-scoped rule attach. A Read is both a file tool and a read target, so the two
      // spellings are deduped before counting.
      const touched = new Set<string>();
      if (['Read', 'Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(c.name) && (i.file_path || i.notebook_path)) touched.add(String(i.file_path || i.notebook_path));
      if (readTarget) touched.add(readTarget);
      for (const p of touched) {
        const e = ctx.s.fileTouches[p] || (ctx.s.fileTouches[p] = { n: 0, firstTs: o.timestamp || null });
        e.n += 1;
      }
    }
    if (c.name === 'Skill' && c.input && c.input.skill) {
      info.skill = c.input.skill;
      ctx.skillCallIds.set(c.id, c.input.skill);
      const sk = ctx.s.skillInvocations[c.input.skill] || (ctx.s.skillInvocations[c.input.skill] = { calls: 0, injectedChars: 0, firstTs: o.timestamp || null });
      sk.calls += 1;
      if (FLOW_SKILL_RE.test(houseBare(c.input.skill))) ctx.stopFlowOpen = true;
      // While a FLOW skill's cycle is open, a reference skill loaded for it - after the flow's own clarify ask, many
      // messages in - serves that cycle; only another flow skill opens a phase of its own (audit 2026-10-10,
      // 5e550035: a plugin reference loaded after the design step's ask took 148 of 180 msgs from task-solve).
      const flowOpen = ctx.activeInvoke && FLOW_SKILL_RE.test(houseBare(ctx.activeInvoke.skill)) && !FLOW_SKILL_RE.test(houseBare(c.input.skill));
      if (ctx.activeInvoke && ctx.activeInvoke.skill !== c.input.skill && (flowOpen || (ctx.activeInvoke.msgs <= 5 && !ctx.askSinceInvoke))) {
        if (!ctx.companionOf[c.input.skill]) ctx.companionOf[c.input.skill] = ctx.activeInvoke.skill;
      } else {
        ctx.activeInvoke = { skill: c.input.skill, msgs: 0 };
        ctx.askSinceInvoke = false;
      }
    } else if (c.name.startsWith('mcp__')) {
      const server = mcpServerOf(c.name);
      const mc = ctx.s.mcp[server] || (ctx.s.mcp[server] = { calls: 0, resultChars: 0, errors: 0, tools: {}, firstTs: o.timestamp || null });
      mc.calls += 1;
      const tool = c.name.split('__').slice(2).join('__') || '?';
      mc.tools[tool] = (mc.tools[tool] || 0) + 1;
      // The plugin a server came from is in the name itself; a bare registration of the same
      // server name is a different server, never the plugin's use.
      const seg = c.name.split('__')[1] || '';
      if (seg.startsWith('plugin_')) {
        const plugin = seg.slice(7).split('_')[0] ?? '';
        const pm = ctx.s.pluginMcp[plugin] || (ctx.s.pluginMcp[plugin] = { calls: 0, servers: {}, firstTs: o.timestamp || null });
        pm.calls += 1;
        pm.servers[server] = (pm.servers[server] || 0) + 1;
      }
    } else if ((c.name === 'Agent' || c.name === 'Task') && c.input) {
      ctx.s.agentDispatches.push({ id: c.id, desc: c.input.description ? maskSecrets(c.input.description) : null, subagentType: c.input.subagent_type || null, ts: o.timestamp || null });
    }
    if (isShellTool(c.name) && c.input && typeof c.input.command === 'string') {
      const cmdStr = c.input.command;
      // Deterministic counters the report's protocol sweeps previously had no number for
      // (measured: '0 git commits' shipped against 3 commits + a PR merge; occurrence
      // counting, not per-call, since one Bash call can carry two commits).
      // A heredoc body is DATA: a plan file or receipt that merely describes `git commit`
      // is not an invocation. Counting it reported 13 commits where 8 ran, 4 where 1 ran,
      // and 4 where NONE ran (measured across 3 bundles) - blank the payload before counting.
      const cmdShell = maskHeredocs(cmdStr);
      // The COUNTERS need the quoted spans gone too, and the match has to OPEN a segment: every
      // phantom commit in the corpus was a quoted string, one of them inside a command the
      // harness had DENIED (worst case: 12 commits reported against 0 real). Held until the
      // paired tool_result proves the call ran, the same way the doc touches are.
      const cmdCode = maskQuoted(cmdShell);
      info.rmVerifyTail = rmVerifyTail(cmdCode);
      const bindings = bindingsOf(cmdShell);
      const checkCode = maskQuotedShell(cmdShell);
      const checks = classifyChecks(checkCode, cmdShell, bindings);
      if (checks.kinds.length) {
        // One call can be several kinds (`nx run-many -t test,lint`): each kind counts the call once, and the
        // result volume is charged to the first, so the shell-volume share never counts one result twice.
        const firstKind = checks.kinds[0];
        if (firstKind) info.check = firstKind.kind;
        ctx.lastCheckSeq = ctx.toolSeq; ctx.turnHadCheck = true;
        for (const ck of checks.kinds) {
          const k = ctx.s.efficiency.checks[ck.kind];
          k.calls += 1;
          if (ck.kind === 'test') { info.scoped = ck.scoped; if (ck.scoped) ctx.s.efficiency.checks.test.scoped += 1; else ctx.s.efficiency.checks.test.whole += 1; }
        }
        for (const p of checks.logs) ctx.checkLogs.add(p);
      } else if (readsCheckLog(checkCode, cmdShell, bindings, ctx.checkLogs)) {
        // the read of a log a check wrote: that check's result reaching the session now
        ctx.lastCheckSeq = ctx.toolSeq; ctx.turnHadCheck = true;
        ctx.s.efficiency.checkLogReads = (ctx.s.efficiency.checkLogReads || 0) + 1;
      }
      // A newline opens a command as `;` does: `cd <repo>` / `git add ...` / `git commit -F - <<'EOF'` on three lines
      // counted 0 and printed 'git commits 0' over a receipted commit (audit 2026-10-10 C05: 5e550038, 5e550033, 5e550023).
      const commits = (cmdCode.match(/(?:^|[;&|(\n]\s*)git\s+(?:-[\w-]+(?:[= ]\S+)?\s+)*commit\b/g) || []).length;
      const merges = (cmdCode.match(/(?:^|[;&|(\n]\s*)gh\s+pr\s+merge\b/g) || []).length;
      if (COMPLETED_STAMP_RE.test(cmdStr)) ctx.stopFlowOpen = false;
      if (/plan-status\.js["']?\s+complete\b/.test(cmdStr)) ctx.planCompleteCalls.add(c.id);
      const probe = RECEIPT_PROBE_RE.exec(cmdStr);
      if (probe && RECEIPT_RE.test(cmdStr)) ctx.receiptProbed = !/^\s*NOT RUN\b/i.test(probe.slice(1).find((x) => x != null) || '');
      if (commits || merges) {
        ctx.pendingGitActs.set(c.id, { commits, merges, checked: (ctx.lastCheckSeq >= 0 && ctx.toolSeq - ctx.lastCheckSeq <= CHECK_WINDOW) || (commits > 0 && ctx.receiptProbed), ts: o.timestamp || null });
        if (commits) ctx.receiptProbed = false;
      }
      // Doc traffic routed through Bash (heredocs, printf >, rm -f) is real doc I/O the
      // Write/Edit-only counter missed - a receipt written+cleared via Bash showed
      // writes:0, and batched python doc writes showed writes:0 across 3 rewrites (measured).
      // Classified PER OCCURRENCE against its own command segment, write only when the
      // redirect/rm/tee TARGETS that path, once per call per doc - the whole-command
      // check stamped every doc in a `cat A && rm B` as written, counted a `2>/dev/null`
      // as the write signal, and re-counted one doc per prose mention (measured: a
      // single receipt write reported as 5 writes across 2 docs).
      {
        // A write the harness DENIED never happened: the classifier-blocked attempts still
        // counted, reporting 3 writes where 1 executed (measured). The result for this call
        // decides - an is_error result means nothing was written.
        const touched = new Map();
        const roots = bashDocRoots();
        const rootAlt = roots.map((r) => r.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
        const docPathRe = new RegExp(`(?:^|[\\s"'\`=(])((?:[^\\s"'\`;|&)]*/)?(?:${rootAlt})[^\\s"'\`;|&)]+)`, 'g');
        // The command's own bindings are read as the literals they stand for: `P=<plan>; cat > $P` wrote the
        // session's one plan and the table never listed it (audit 2026-10-10, 5e550035).
        const docShell = expandBound(cmdShell, bindings);
        const docStr = expandBound(cmdStr, bindings);
        // Where each segment runs: the row's cwd, moved by a literal `cd` - so `cd <parent>` then
        // `<sibling>/.alfred/docs/...` is the sibling's doc (audit 2026-10-10, 5e550033).
        let anchor = typeof o.cwd === 'string' && o.cwd ? String(o.cwd).replace(/\\/g, '/') : null;
        for (const seg of docShell.split(/&&|\|\||;|\n/)) {
          const head = segmentHead(seg);
          const cd = /^cd\s+(["']?)([^\s"'$`]+)\1\s*$/.exec(head.trim());
          if (cd) { anchor = resolveAt(anchor, cd[2]); continue; }
          // An existence test names a path and reads none of it: `[ -e "$p" ]`, `test -f`, `ls`, and a `for` list
          // feeding only such tests (audit 2026-10-10, 5e550034: seven docs scored a read by one existence loop).
          const probe = DOC_PROBE_HEAD_RE.test(head) || loopOnlyProbes(seg, docShell);
          // An in-place edit is a write, never a read (`sed -i '' 's/.../' <plan>`, `perl -0pi -e ...`).
          const inPlace = IN_PLACE_HEAD_RE.test(head);
          // A grep's PATTERN is text it searches for, never a file it reads: `grep -c '<a line naming a doc>'
          // AGENTS.md` read AGENTS.md and scored the named doc a read (audit 2026-10-11, session 5e550049).
          const patterns = pipeStages(seg).flatMap(([from, stage]) => {
            const sh = segmentHead(stage);
            const off = from + stage.length - sh.length;
            return grepPatternSpans(sh).map(([a, b]): [number, number] => [a + off, b + off]);
          });
          for (const pm of seg.matchAll(docPathRe)) {
            const at = pm.index + pm[0].length - (pm[1] ?? '').length;
            if (patterns.some(([a, b]) => at >= a && at < b)) continue;
            const p = (pm[1] ?? '').replace(/[/:,.]+$/, ''); // a trailing separator is punctuation, not the name
            if (p.includes('$')) continue; // unexpanded variable - not a literal doc path
            if (/[*?\[]/.test(p)) continue; // a GLOB names no one document
            const hit = roots.find((r) => p.includes(r));
            if (!hit) continue;
            // Another project's docs are not this project's (audit 2026-10-10, 5e550033: `../<sibling>/...` cards).
            if (foreignDocPath(resolveAt(anchor, p) || p, ctx.s.cwd)) continue;
            const rel = p.slice(p.indexOf(hit) + hit.length);
            // Only a DOCUMENT: keying on every token under the docs root produced 79 rows for
            // ~6 real documents - directories, globs and trailing punctuation each got a row.
            if (!rel || !/\.md$/i.test(rel)) continue;
            // An ASSIGNMENT is neither a read nor a write; it was counted as a read in 35 of 72
            // occurrences. Only the varWrite check below can turn a binding into a write.
            const assigned = pm[0][0] === '=';
            const esc = p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            // A python write reaches the file three ways and only one names the path inside
            // open(): `open("<path>","w")`, `p = "<path>" ... open(p,"w")`, and
            // `Path("<path>").write_text(...)`. Counting only the first read a real write as a
            // READ in 3 audited bundles (a doc reported 0 writes against 6 real edits), so the
            // variable binding and the pathlib form are matched too.
            // The binding and its use sit on DIFFERENT lines of a python heredoc, so both
            // checks run against the whole command, not the segment the path appeared in.
            const varBound = new RegExp(`(\\w+)\\s*=\\s*(?:pathlib\\.)?(?:Path\\()?["'\`][^"'\`]*${esc}`).exec(docStr);
            const varWrite = varBound
              ? new RegExp(`open\\(\\s*${varBound[1]}\\s*,[^)]*["']w["']|\\b${varBound[1]}\\.write_(text|bytes)\\(|\\bio\\.open\\(\\s*${varBound[1]}\\s*,[^)]*["']w["']`).test(docStr)
              : false;
            // A runtime handed the path as an ARGUMENT whose script reads its argv and writes a file:
            // `python3 - "$P" <<'PY' ... open(p,'w')` - the plan edits of 5e550035 and 5e550071 read as reads.
            const argvWrite = !assigned && RUNTIME_HEAD_RE.test(head) && ARGV_READ_RE.test(docStr) && SCRIPT_WRITE_RE.test(docStr);
            // `rm` CLEARS a receipt - counting it as a write reported a written document that
            // was in fact deleted; and `mkdir -p <dir>` is neither read nor write of a document.
            const cleared = new RegExp(`\\brm\\s+(?:-\\w+\\s+)*["']?${esc}`).test(seg);
            const made = new RegExp(`\\bmkdir\\s+(?:-\\w+\\s+)*["']?${esc}`).test(seg);
            const isWrite = varWrite || argvWrite || inPlace || new RegExp(`(>>?\\s*["']?${esc})|(\\btee\\s+(?:-a\\s+)?["']?${esc})|(open\\([^)]*${esc}[^)]*["']w["'])|(${esc}["'\`]?\\s*\\)?\\.write_(text|bytes)\\()`).test(seg);
            const e = touched.get(rel) || { r: false, w: false, c: false, p };
            if (isWrite) e.w = true;
            else if (cleared) e.c = true;
            else if (!made && !assigned && !probe) e.r = true;
            touched.set(rel, e);
          }
        }
        // Held until the paired tool_result proves the command actually ran (below).
        if (touched.size) ctx.pendingDocTouch.set(c.id, [...touched.entries()]);
        // The stack's own section route names no doc path: `docs.js show <file>#<id>` resolves the file itself, so
        // the RESULT says which document was read or written (audit 2026-10-10 C03: 18 sessions read their
        // architecture this way and the table listed no architecture row).
        const djs = new Set<string>();
        for (const h of commandHeads(checkCode, cmdShell)) {
          const dm = DOCS_JS_HEAD_RE.exec(h.shell);
          if (dm) djs.add(dm[1] ?? '');
        }
        if (djs.size) ctx.pendingDocsJs.set(c.id, djs);
      }
    }
    if (c.name === 'AskUserQuestion') ctx.askSinceInvoke = true;
    // An ask is an ANSWER surface too: a flow's stop reports its `Result:` inside the question, never as end_turn
    // prose, so a conforming run's green claims were never scored (audit 2026-10-11, session 5e550007: 9 asks).
    if (c.name === 'AskUserQuestion' && !foreign && c.input && Array.isArray(c.input.questions)) {
      const asked = proseOf(c.input.questions.map((q) => String((q && q.question) || '')).join('\n'));
      if (asked && claimsGreen(asked)) {
        const e = ctx.s.efficiency;
        e.greenClaims += 1; e.greenClaimsInAsks = (e.greenClaimsInAsks || 0) + 1;
        if (!ctx.turnHadCheck) e.unverifiedGreenClaims.push(o.timestamp || null);
      }
    }
    // What the call was FOR, in the call's own words - the Bash description the model wrote,
    // the file a Read named, the seat a dispatch went to. The report used to print result
    // SIZES with no call beside them, so whoever wrote it hand-mapped char counts back onto
    // calls by eye (measured: eight results re-derived by hand for one bundle's report).
    // Masked before it is stored, so all three renderers print the same redacted argument -
    // and masked BEFORE the cut, because a slice through a token leaves a prefix the shape
    // regex can no longer see.
    info.label = (() => {
      const i = c.input || {};
      if (isShellTool(c.name)) return cut(ctx, String(i.description || i.command || '').replace(/\s+/g, ' '), 70);
      if (i.file_path || i.notebook_path) return cut(ctx, String(i.file_path || i.notebook_path).split(/[/\\]/).pop(), 120);
      if (c.name === 'Agent' || c.name === 'Task') return cut(ctx, [i.subagent_type, i.description].filter(Boolean).join(': '), 70);
      if (c.name === 'Skill') return cut(ctx, String(i.skill || ''), 120);
      if (i.pattern) return cut(ctx, String(i.pattern), 70);
      if (i.query) return cut(ctx, String(i.query), 70);
      if (c.name.startsWith('mcp__')) return c.name.split('__').slice(2).join('__');
      return '';
    })();
    if (c.name === 'AskUserQuestion' && c.input && Array.isArray(c.input.questions)) info.questions = c.input.questions;
    ctx.toolById.set(c.id, info);
    ctx.lastToolName = c.name;
  }
}

// an assistant message's answer side: green claims, answer length, the turn view, the unheld-stop candidate.
export function assistantAnswer(ctx: TranscriptContext, o: Row, m: NonNullable<Row['message']>, foreign: boolean): void {
  // The ANSWER side of the scorecard: green claims, long answers, and the assistant half of the
  // correction-streak view. One API message arrives as several rows; they merge by message.id.
  if (!foreign && m.model !== '<synthetic>' && Array.isArray(m.content)) {
    const txt = m.content.filter((b) => b && b.type === 'text').map((b) => b.text || '').join('\n');
    if (txt) ctx.msgText.set(m.id, (ctx.msgText.get(m.id) || '') + '\n' + txt);
    const len = proseOf(txt).length;
    const prev = ctx.turns[ctx.turns.length - 1];
    if (m.id && m.id === ctx.lastAsstId && prev && prev.role === 'assistant') prev.len += len;
    else ctx.turns.push({ role: 'assistant', len });
    ctx.lastAsstId = m.id || null;
    if (m.stop_reason === 'end_turn') {
      const prose = proseOf(ctx.msgText.get(m.id) || '');
      if (prose) {
        const e = ctx.s.efficiency;
        e.finalAnswers += 1;
        if (prose.length > ANSWER_BUDGET) e.overBudget += 1;
        if (prose.length > LONG_ANSWER) e.longAnswers += 1;
        if (claimsGreen(prose)) { e.greenClaims += 1; if (!ctx.turnHadCheck) e.unverifiedGreenClaims.push(o.timestamp || null); }
      }
      ctx.msgText.delete(m.id);
    }
  }
  const hasToolUse = Array.isArray(m.content) && m.content.some((c) => c.type === 'tool_use');
  if (hasToolUse) ctx.prevAssistantNoTool = null;
  else if (m.stop_reason === 'end_turn') ctx.prevAssistantNoTool = o.timestamp || ctx.prevAssistantNoTool;
}
