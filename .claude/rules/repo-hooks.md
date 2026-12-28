---
paths:
  - "stack/hooks/**"
  - "setup-plugin/hooks/**"
  - "scripts/layer-table/**"
  - "scripts/*hook*"
  - "scripts/*hook*/**"
  - "scripts/*guard*"
  - "scripts/*guard*/**"
  - "tests/*hook*"
  - "tests/*guard*"
  - "tests/shell-*"
---

# Hooks

The twenty-two hooks folded into the core plugin: gates, guards, engines and what each one does. Moved here verbatim from the repo `AGENTS.md` so it loads only when you edit these files.

- `stack/hooks/` - twenty-two hooks, folded INTO the core `alfred-code` plugin (2.0.0 - there is no
  hooks plugin). Nothing is copied or wired per project except the engines of `HOOK_ENGINES`
  (`scripts/install/alfred-code-lists.mts`: `docs.js`, `history.js`, `handoff.js`, `plan-status.js`, `plan-time.js`,
  `quality-run.js` and `secrets-run.js`, each with its `.mts` files) and `model-windows.json` in `.claude/hooks/`, because the skill and seat
  bodies run `node .claude/hooks/docs.js` (and the history block points at `history.js
  rulings`); `plan-status.js` (PF1, 3.12) is copied the same way, since the plan skills write a plan folder's
  `status.json` through `node .claude/hooks/plan-status.js`, and `plan-time.js` (with its `plan-time-*.mts` siblings) beside it keeps the `## Time` section and the `.alfred-mods/plans/<slug>.json` plan file of a superpowers plan in a project with no claude-kit, through the pure module `plan-status-time.mts`. The core's hooks block is GENERATED from the manifest's `hooks[]` table after the core's
  own two per event (`mergeHooks`, lint check 48); every hook carries `"timeout": 10` (a hook with none
  gets Claude Code's 600s) except the `SessionStart`, `SubagentStart`, `UserPromptSubmit` and `Stop` rows, which take 30 (`EVENT_TIMEOUTS`: three compactions lost 11-12 of 12 start hooks at 10 s on a loaded machine, and 30 s still ends a real hang; a fail-closed row keeps its own bound, and the plugin entry leaves out the Cursor-only `rules-session.js --part 2` to `--part 5` rows, which the copy route keeps), and except `history-session.js`'s 60 on its `Stop` wiring (the turn build check rides it, below), `guard-stop-contract.js`'s 20 on its `PreToolUse` wiring (a would-be blind-approval denial waits up to 4 s, `ASK_ROW_WAIT_MS`, inside the row), `guard-ungated-commit.js`'s 30 on its `PreToolUse` wiring (the `^mcp__.*` row fails closed, so a cold start past 10 s would refuse a call the gate never judged; its own 8 s refusal stays; the final review of 2026-12-09), the setup gates' two fail-closed Bash rows (`run-dir-gate.js`, `guard-layer-table.js`) at 110, `shell-guards.js`'s 220 and `file-guards.js`'s 200 (20 for each guard a dispatcher runs; at 10 a starved machine had 32 calls refused by the row running out; each dispatcher row carries a `statusMessage`), from the
  `HOOK_TIMEOUTS` table (per file, per event) the seed writes, and launches in exec form - `"command": "node"`, `"args":
  ["${CLAUDE_PLUGIN_ROOT}/<file>", ...]` (`build-marketplace/hooks-block.mts` `launch`, Claude Code 2.1.139+) - so no shell starts it: on
  Windows a shell-form hook ran Git Bash's launcher, bash and then node, three processes a hook, and the user reported bash
  windows and PreToolUse timeouts there. Measured 2026-11-05 with Claude Code 2.1.318, a logged-out session's nine start hooks
  on a Windows 11 VM: 14 bash processes and 653-784 ms a SessionStart hook in shell form, none and 304-474 ms in exec form
  (macOS: 800 ms against 725 ms over the nine). Through `node`, since a bare path needs the exec bit
  and never runs on Windows. Lint holds every core hook to the form, and a reader of a hook's line joins `command` and `args`.
  The cost, which 2.1.6 M3 refused: Cursor's hook schema has only `command` (cursor.com/docs/reference/third-party-hooks), so a
  Cursor bridge of the plugin's rows runs a bare `node` that exits 1 on the payload and fails open - GATE 6's four protective
  guards run in Cursor only from the copy route's rows, which stay shell form in `settings.local.json` (3.11.0: the stack's
  file at every scope), which Cursor reads while its Third-Party Imports setting is on, its default.
  `ALFRED_CODE_HOOKS_VIA_PLUGIN=false` restores the 0.2.x copy route (the
  core's copies stand down for the wired ones); the walk writes the hooks it did NOT pick into
  `ALFRED_CODE_HOOKS_OFF`. The six gates live in `hook-prelude.mts`, never inlined: the csv opt-out;
  the core's `hook_profile` userConfig (`/config`, account-level; `minimal` keeps only the rm, secret,
  force-push and web-command guards and the rule loader, `strict` reads `ALFRED_CODE_TURN_CHECK` as on, the csv still wins);
  the plugin copy standing down beside a still-wired copied twin - only a REAL one (`yieldToCopiedTwin`, audit 2026-10-30
  HK-02: an entry naming the twin under matcher `Nothing`, no file on disk, stood both dispatchers down): the copied file
  on disk and entries covering every plugin row the run stands for (the event, a matcher firing on each of the row's
  tools; the core's rows from the plugin root's `plugin.json` (an older snapshot's `marketplace.json` entry), a guard run in-process by the plugin's
  dispatcher that dispatcher's row, the file dispatcher per call), and only entries wired when the SESSION BEGAN (E1-3:
  Claude Code reads its hooks at start, so a twin written mid-session ran nothing while the plugin copy stood down; the model can write that wiring itself under
  `bypassPermissions`, which lets protected-path writes to `.claude/` through - code.claude.com/docs/en/permission-modes,
  'Protected paths', read 2026-11-04, O5. Known ceiling, E1-3b: a repo that COMMITS a twin file and its wiring stands
  the plugin copy down for that hook from the first session - the twin runs as the project's own hook once the user trusts
  the folder, the trust that runs any hook it ships, and a hash against the plugin's file would also refuse every older
  copy-route twin) -
  `<data root>/state/sessions/twins-<session>.json`, the `event|matcher|command` keys written by the fresh-session hook on
  SessionStart (startup, resume, clear, fork; a compaction keeps it), else by the first call naming the session in a
  set-up repo, or the first finding a twin in a repo never set up (exclusive create - the residual: a twin written before
  that call counts). Both dispatchers read `session_id` before their check and `useSession` it, so every guard they run
  in-process is narrowed. The protective guard that also runs as its own process (the secret guard's MCP and
  SessionStart routes) takes every gate but the twin yield first (`standDown(..., { twin: false })`) and
  calls `yieldToCopiedTwin` with the payload's session once it has read it (E-batch final review M1); any other hook run
  as its own process, a call naming no session and an unreadable or unwritable snapshot yield as before; a repo never set up with no twin gets no read and no write; a repo never set up (no install
  record in it, any folder between it and its git top level (a monorepo package with its own install), the top itself -
  never a repo kept at the home directory, for the installer's `gitRoot` as much as the hooks, seam m3 - or - for a git
  worktree - its main checkout, so a worktree of an
  installed checkout counts as set up; under a user-scope core such a repo is written nothing and only
  the rm, secret, force-push and web-command guards stay live, writing no row - R54, R86 - plus the dispatch guard's
  implementer gate, M9. Since 2026-11-23 the core carries no seat, so such a repo lists none and the old
  known ceiling - 13,008 characters of core seat descriptions with no deny written - is gone); and a Cursor host, judged from the PAYLOAD alone (`cursor_version`, or a camelCase event name - never Cursor's environment variables, which a `claude` session in its terminal inherits): Cursor loads Claude hooks by default and turns a Stop block into an unbounded follow-up, so only the rm, secret, force-push and web-command guards run there and every other hook stands down silently, no ledger row. Each non-protective hook makes the call itself, `cursorStandDown(payload, __filename)`, right after parsing its own payload (no stdin is read or patched by the prelude; a test fails a hook file that lacks it). All fail open. Before the gates, loading the prelude applies the stack's variables to the hook's
  `process.env` (`layout.applyVariables`, 3.0.0): the project's `settings.local.json`, its `variables.json` (3.29.0: PascalCase keys, the list keys as arrays; an
  unconverted old variables file is read as the fallback until the update converts it), the settings
  `env`, the launch env, then each workspace member's `variables.json` - so a hook reads `process.env.ALFRED_CODE_*` as
  before, whichever file holds the value. Beside the gates,
  The csv opt-out reads a hook's OLD name too (`HOOK_RENAMED`, the manifest's `renamed.hooks` copied inline and held equal
  by `tests/hook-prelude-review.test.mts`: `guard-answer-length` and `guard-answer` still switch communication-reminder off - audit 2026-10-20 and the rename of 2026-11-22, the hooks track's
  minor list). A value may name a PART (E-batch B-m6): `memory-session` -> `preferences-session:host`, where the retired
  hook's host traps live on - `partOff` reads the old name as that part, `hookDisabled` never as a whole hook, the settings
  writer re-spells a stored one, and `selection.mts` keeps it out of every hook name and selection line.
  3.11.0's scoring rename leaves six old-name readers, each marked `until 4.0.0` so 4.0.0 finds them with one grep
  (the sixth, `scripts/install/workspace-env.mts envPlan`, judges a 2.12 settings key under its new name before the rename pass):
  `layout-variables.mts OLD_KEYS` (the four variables), the `guard-answer:scorer` / `guard-answer:scoring` (now `communication-reminder:scoring`) and `guard-stop-contract:scorer` rows of
  `HOOK_RENAMED`, `hook-prelude-constants.mts SCORING_SKILLS` with `hook-prelude-scoring-constants.mts STACK_RE` (a copy, a typed stack and a run under the old skill
  name), the `SETTINGS_PATH` mark in `scripts/install/stamp-constants.mts`, and `alfred-code-layers.mts dropOldScoringState` (the dead
  session state an update removes). AN ASK NOBODY ANSWERED (ruling S3, 2026-10-20): Claude Code 2.1.304 closes an AskUserQuestion left idle past
  its auto-continue timeout itself - `afkTimeoutMs` on the result, 'No response after <N>s - the user may be away from
  keyboard' in the text the model reads, partial picks after it (the 2.1.304 bundle;
  code.claude.com/docs/en/tools-reference, 'Question auto-continue timeout'). `askTimedOut` reads either, and every
  answer reader (`fresh-session-asks.mts` `answeredBlock` / `askAnsweredSince`, the stop contract's anchored answer
  wording) counts no timed-out ask; the answer hook writes the session's `askTimeoutMarker` and the dispatch guard reads it.
  `unattended(input)` says nobody is at the terminal - `ALFRED_CODE_UNATTENDED=1`; a live AUTO waiver of this session once the user's newest typed prompt is `AWAY_AFTER_MS` (10 minutes) old or the transcript shows none (`userAway`, card item 11, 2026-11-23: auto-run alone read a present user as away and dropped the done-close hold 28 s after a typed prompt)
  (`<data root>/state/approvals/APPROVAL` opening `AUTO`, under 8h and not older than the transcript - the dispatch guard's
  stamp, `autoStampLive`; audit 2026-10-10 - or, for a stamp naming its session on a `session:` line, that session
  alone for up to a week, `approvalStamp`, which the dispatch guard reads too); else
  `CLAUDE_CODE_ENTRYPOINT` when set (the 2.1.283 CLI sets `sdk-cli` in print mode, rewriting an inherited
  `cli`, and keeps an SDK launch's `sdk-ts` / `sdk-py`, which stay interactive); else the transcript's newest
  row carrying an `entrypoint` (`sdk-cli` for `claude -p`, `cli` interactive; bookkeeping rows carry none). A
  suite that drives these hooks deletes the runner's own `CLAUDE_CODE_ENTRYPOINT` first. Then the hooks that ASK a person stay quiet: no docs hold or Stop FINISH ask, no
  stop-contract prose-question, pending-close or fresh-session block (a `mode: unattended` row
  instead - except under a live auto-run stamp of this session, where the prose-ask and done-close holds still fire with their auto-run texts (decide or park, never an ask; the user's ruling, 2026-12-21; part `guard-stop-contract:away-hold`). There a done close is held only where the run can go on by itself - its own next step named outside the `Left for you:` / `Leftovers:` line, or, with no such line, a plan or spec that waits for approval (a step that names the user, or opens with push, merge, publish, release, deploy or 'no', is not the run's); a printed run close passes even with an ask inside it, as do a read-only answer to a typed question and a close over a live background task; and the away holds are capped at 3 per typed prompt (row kind `away-hold-cap`; a count that cannot be read or written holds nothing)), no fresh-session offer, and the credential rotation ask becomes one
  `mode: unattended` row per exposure (it replaced 2 of 12 pilot-3 finals). Every protective denial is
  unchanged; a missing, empty or torn-last-row transcript reads as a person.
  **auto-run** (the mode commands, the owner's request of 2026-11-12; before them the stack-modes spec of 2026-10-27 and
  its four `--mode-*` flags, and auto-mode's per-run flag from the rulings of 2026-10-14 to 2026-10-17): three plugin
  commands under `setup-plugin/commands/mode/`, each typed ALONE on its line with `on` or `off` -
  `/alfred-code:mode:auto-run`, `/alfred-code:mode:scoring`, `/alfred-code:mode:auto-compact`; a fourth, `/alfred-code:mode:guard-level high|medium|low` (guard prompt classes, 2026-12-03), takes a level word instead of on or off, saves `ALFRED_CODE_GUARD_LEVEL` (`medium` removes the key) and is said by `communication-reminder.js`. `hook-prelude-flags.mts modeFlags`
  is the ONE parser every reader calls - the start hook, the scoring switch, the ON line, the banner, the dispatch guard
  and the stop contract's solve-flow mark. A mode command line gives `mode`, `flagOnly` and the field it switches
  (`autoRun`, `scoring`, `compact`); anything but one `on` / `off` after it sets `extra`, which switches nothing and is
  said with ONE line, `[mode] type the command alone on its line, then on or off` - or, where `extra` is one plain word
  (`auto-run om`), `[mode] 'om' is not on or off - type <command> on or off`; the bare command says the mode's
  state. After a `task-*`, `capture-*`, `loop-*`, `issue-*` or `mode-*` command group every leading token shaped like a
  flag (`--mode-*` and the two older 2.x spellings, `MODE_LIKE_RE`) goes to `old` and switches NOTHING; a prose mention
  starts nothing; the expansion matcher takes every family name (audit 2026-10-14 HK06). The commands are handled at
  `UserPromptSubmit` - `guard-fresh-session-start-mode.mts` `modePrompt` for auto-run and auto-compact, `communication-reminder.js` for
  scoring - each answered with one `[mode]` line that the command's body tells the model to say word for word; with
  no such line in context (hooks off, a host that runs none) the body holds the mode by the user's word for the
  conversation. Where the core plugin is absent there is no mode command: the terminal answers an unknown slash line
  itself and no hook sees it (measured 2.1.322), so `/mode-auto-run <request>` and the mode keys set by hand are the
  switches. THE MODE BLOCK (mode commands v2 stage 3, 3.11.0): each command writes its key into the env of the
  checkout's own settings.local.json through `mode-settings.mts writeModes` (`repo-installer.md`, 'The mode block') -
  `auto-run on` writes `ALFRED_CODE_AUTO_RUN=1` and `ALFRED_CODE_AUTO_COMPACT=1`, `scoring on|off [level] [level [stall] | stall <n> | rounds <n> | <n>]` the
  scoring keys (three) - and the mode stays on, new sessions included, until its off; every hook reads it through
  `layout.applyVariables`, and an auto-run `1` counts only from the checkout's own untracked file
  (`mode-settings.mts autoRunHeld` / `hook-prelude-approval.mts autoRunStanding`: a tracked or unvouched one is said, never taken). A joined child with no value of its own reads each mode key from the nearest workspace member that holds it, that member's mode file before its `variables.json` (`layout.inheritedModes`, `mode-settings.mts autoRunInherited`), an inherited `1` under the same untracked-and-vouched bar, and every state line names the member (`ON (from <rel>)`, `inherited from <rel>`). A session started in a child's sub-folder reads the child's chain: `layout.applyVariables` first resolves the folder it is handed to the project that owns it (`owningProject`, the nearest folder up to the git top holding the install record), and the mode file stays the one Claude Code reads for the launch folder (`modeFile`).
  ONE WRITER FOR A TYPED SWITCH (`mode-apply.mts applySwitch`): both prompt hooks hand it every switch. It takes the
  session's lock (`hook-lock.mts`), keeps each mode's typed time in `MODE-QUEUED-<session>.json`, applies a switch once, lets
  an older word change nothing, and refuses one that takes a stop away while its text stands in a scheduled task or an
  agent's message. A CLOSING word (off, `present` while on, a guard level that goes up, `high` always) wins: written even
  while the lock is held, its time kept before the write (`shut`), and put back by whoever writes beside it; it is never
  answered `older` or `again` while it does not hold, except against a later word of the user. A time more than a minute
  ahead counts as none; a lock dated ahead or a folder at its path holds nobody. A schedule's text counts only as a WHOLE
  value, both sides in one spelling. After a write the process reads what a new one would (mode file, then the other
  layers). On Windows a rename, a read or a lock create is refused for a moment while another process holds the file: each
  save tries again for about half a second and starts from a fresh read each time (`hook-lock.mts whileHeld`), so a save that
  lands meanwhile is kept. Parts: `mode-texts.mts`, `mode-queue-record.mts`, `mode-types.mts`. LIMITS: a prompt's hook cannot tell a
  schedule's text from a typed one where no `CronCreate`-like call or schedule file holds it, or where it stands inside a
  longer value; two closing words written without the lock at once can still write over each other; typed `medium` cannot
  override a `high` or a `low` that another layer gives.
  THE HELD COMMAND (`mode-queue.mts applyQueued`): a mode command typed during a turn waits in the transcript's queue rows.
  The two dispatchers read them before the first guard, the stop contract before an ask, and both prompt hooks before their
  own switch; each goes through `applySwitch`. An opening word is applied only for a command that waits in the running
  turn: any typed row after it ends it (so does an interrupt row), a row with another `sessionId` or no readable time is
  none, any other user row but a tool result (a notice, hook feedback, an interrupt, a teammate, a `<command-name>` row)
  ends the opening words before it, and a prompt hook applies no opener - the command's own prompt does. A removal with no delivery reason and
  `popAll` take a row back, and with no place stored (offset 0) a delivered removal does too. One call reads at most 8 MB,
  from 256 KB back at first, and waits once on another's lock: behind it only a closing word is still written. A seat's call applies and says nothing; the main session is
  told at its next call, once among calls side by side. Off: `guard-stop-contract:mode-queue`. LIMITS: after Esc a command
  runs as its own prompt and counts; after a resume, a harness turn with no typed row would still read a command left over;
  a held word behind more than 256 KB is missed where no call had read 64 KB before it; a line beside an exit-2 block or a
  denied ask is not seen, though the switch is applied.
  THE `Go on:` LINE (`mode-go-on.mts goOn`): after an auto-run switch that was written or first said, by either route, the
  transcript's last 8 MB say what waits - in this order an approval, a question, an open flow command, stopped or listed
  work - and one line follows the `[mode]` line. `again`, `older`, `busy`, `refused` and a seat get none. A flow that
  waits gets its run marker. A request is the user's own plain word, one typed mid-turn included: it leaves older todos
  and tasks behind; one typed mid-turn leaves the flow open, one that stops or takes back is never carried on ('leave it as it is', 'forget
  about it', 'no more', 'don't do it' typed mid-turn keep the flow), and a
  question (a last `?`) changes no request, todo or task and keeps the flow where typed mid-turn; typed after a turn's
  close it ends the flow as any reply does, and a flow typed as a question opens. The approval wait is the reply's last line,
  outside a code fence. LIMITS: a flow counts as closed by a `Result:`, `Done:` or `Left for you:` line or by the
  flow-end rule; a task made and not yet updated counts as open.
  `mode-settings.mts` and `json-file.mts` are copied hook modules (`HOOK_MODULES`). The per-session switch files
  (`AUTO-COMPACT-<session>`, `SCORING-<session>`) are gone, and an ask's answer counts as the user's only when its own
  row's `permissionDecision.source` opens `user` (`hook-prelude-answers.mts byUser`, D25), so under the standing variable no
  hook-answered ask opens a picked waiver.
  Two files for a `/mode-auto-run <request>` run. The MODE STAMP
  `<data root>/state/approvals/APPROVAL` (`AUTO - "<the typed words>"`, `session:`, `skill:`, `at:`, `transcript-size:`,
  `taken-from:` on a takeover) is written by `/mode-auto-run <request>` (its typed request is its own on), kept while
  live for the session and deleted by `/alfred-code:mode:auto-run off` typed in any session. The RUN MARKER
  `<data root>/state/sessions/AUTO-RUN-<session>` (`skill:`, `prompt:` the typed line's 12-hex sha1, `at:`, `prompt-id:`
  the payload's `prompt_id` when it has one) is written by each typed family command while the stamp is live - none by a
  mode command line; a writer finding the same `skill:`, `prompt:` and `prompt-id:` leaves the file and its mtime, so
  the line typed again (a new `prompt_id`) counts its Stop cap from 1 (R096) - and deleted by that run's close or the off
  command; a typed run whose marker cannot be written gets the contract with one `!!` line and no hold clause (R095).
  The typed route of a run is `UserPromptExpansion`; the model's `Skill` call starts nothing - no stamp and no marker
  (the Skill route of audit HK04 left with the flags) - and a seat never starts one.
  ONE refusal check, `autoRunRefusal` - another session RUNNING a stamped run here (its transcript beside this one
  written in the last 10 minutes), a data root that cannot be written, an empty `/mode-auto-run` (a retired flag after
  it is no request), a seat - is asked by the start hook and the ON line alike; a refused start writes an
  `auto-start-refused` row and says why (`[mode] auto-run did not start: <reason>`, or the banner of `/mode-auto-run`). A
  start over another session's idle stamp writes `taken-from:` and an `auto-takeover` row, and the losing session's next
  typed prompt gets the takeover notice once per taker (`AUTO-TAKEN-<session>` holds the taker it was said for, R091).
  An empty `/mode-auto-run` under this session's own live stamp is said as already ON, never refused (R090), and the ON
  line counts a prompt's own `on` only while this start hook runs (R092). Each run under the mode gets the full contract as
  `additionalContext`, naming its marker, so its own offers and every person-directed hook read the session as
  unattended. `/mode-auto-run <request>`'s ON contract carries a `Solve flow:` line naming the library copy of
  `task-solve/SKILL.md` (`skillCopyState`: personal, then project, `on` or `user-invocable-only`; `switched off here` when
  `skillOverrides` turns it off and `not installed here` only when absent, M8; never the plugin cache's source). A code
  change READS that body and follows it, because Claude Code refuses the model's own `Skill` call of a
  `disable-model-invocation` flow whatever a hook says (code.claude.com/docs/en/skills); `flowLine` in the stop contract
  marks the solve run on the first Read of a `task-solve/SKILL.md` after a typed `/mode-auto-run` row with a request, and
  the next typed prompt disarms it (M1). A refused `/mode-auto-run` start gets no fresh-session offer (M7), nor does a
  mode command line, which only flips a switch. A RETIRED FLAG - any `old` token, or one typed with no command before
  it - is stripped and gets ONE pointer line, `'<flag>' is gone: type /alfred-code:mode:auto-run on|off or
  /alfred-code:mode:scoring on|off on its own line`, and one `mode-flag-old` row; while auto-run is off for the prompt
  the line ends ` - this run is attended: ask as usual and take no (Recommended) option unasked`, for the skew window
  where a flow skill copied before the update still reads the flag; while it is on, `--mode-auto-run-off` ends
  nothing and its line ends ` - auto-run is still ON: only /alfred-code:mode:auto-run off ends it` (final review I1). It is no auto-run event in a transcript either (R5,
  `typedAutoEvent`): a session started with a flag before the update and resumed after it is attended until the command
  is typed.
  `guard-stop-contract.js`
  then answers - under a stamp naming THIS session only, never a hand-written one (audit HK02: it answered a second
  session's asks), whoever is at the terminal unless the user typed `on present`, whose asks all go to them (`autoAnswer` is `autoRun`: a stamp live for this session, no plugin walk, no typed stop; the field ruling of 2026-12-19, D1, dropped the away-only reading of 2026-12-09, so `userAway` gates no ask) - each `AskUserQuestion` takes one of four routes and is not shown; a present user still gets the projects of a workspace run and a plan approval a later message holds back. APPROVE: a spec, design or plan approval (`APPROVE_LABEL_RE` on the one marked label, `APPROVE_OBJECT_RE` on the question) is answered even where its question opens 'waits for you:', carries a grade under its pass level, names the commits of its tasks after its own ask ('Approve the plan? It commits each task.') or sits beside an option whose description holds a deletion or overwrite word; it is judged before the commit-consent read and the decide gate (`isPlanApproval`, D1.2), so the picked option's description is no longer read for `DECIDE_HOLD_RE`, as for any single-mark approval. The consent read cuts the question at its first '?' followed by a space or the end (`approvalClause`) only when the clause ending there holds a plan word or an approve word AND the tail after it passes a strict allow-list that fails closed: the tail holds only letters, digits, spaces, commas, apostrophes and sentence ends (any dash, slash, bracket, colon or quote keeps the whole question), and each tail clause (split at sentence ends, ',', ' and ', ' so ', ' then ', ' but ') holding a commit, push, merge or land stem opens with It, Its, Each, Every, The, This or These, names no I, we, me, us, my, our, you or your, and holds the act word only as 'commits' / 'pushes' / 'merges' / 'lands', a passive ('is committed') or after a word ending in s ('Its tasks commit'); so 'Ready? Commit the plan.', 'Plan done. OK? Commit it now.', 'Approve the plan? It is ready to commit now.', 'Approve the plan? The agent should commit it.' and 'Approve the plan? It is ready -- commit it now.' park, and 'Approve the plan? It commits each task.' is answered; the pick's outward read (`AUTO_OUTWARD_RE`) takes the whole question, so 'Approve the plan and push to origin?' parks, and so does 'Approve and push'. ANSWER: every question marks ONE `(Recommended)` option - `allow` with the questions
  echoed and an `answers` map in `updatedInput` (code.claude.com/docs/en/hooks, 'Tools that require user interaction'), a
  real answer the commit gate's `answered:` reads - taking the next option when the marked one is the fresh-session
  hand-off, and PARKING an ask whose recommended act is OUTWARD (a `deny` that says 'Not asked - ... Leave it undone, list it under Left for you', an `auto-ask-parked` row; the ask is never shown; `AUTO_OUTWARD_RE`:
  push, merge, deploy, publish, release, ship, a PR, an issue or ticket filed, a story, task or epic raised, submitted, filed, created, opened or added with Jira, Linear, YouTrack, GitHub, GitLab, a backlog or a tracker named beside it (2026-11-19, 5e550001; its wait row carries `clause: tracker-filing`), an ask naming its outward acts, a comment on or a page or ticket update aimed at a ticket, issue, PR, card, thread, Confluence, Notion, wiki, Jira, Linear or a ticket key, post, send, upload ('uploads' is the files only after an age word - 'older HEIC uploads' - with no 'to' after it, or before 'folder' - `AUTO_UPLOADS_VERB` - and then only when the pick opens with a local verb ('Resize them', 'Fix them'), goes on to no second clause or place ('then', 'and', 'to', a comma) and the ask names nothing that sends them, `outwardAsk`; every other ask holding 'uploads' waits), a remote branch or tag
  deleted, a hard reset, a database dropped, a repo, gist, bucket or package changed to public, a migration, script, query, job, command, seed, backfill or server the run is asked to run on production, the keychain where the run reads, dumps, exports, opens or unlocks it, a token or key the run is asked ('I', 'we', 'OK to') to read or print (a label that opens with yes or allow, or repeats the question's verb, is read with its question), rotate (only where the ask names a credential - a key, keypair, token, secret, creds, password, passphrase or certificate, inside an `_` name too), revoke, pay; 'no' / 'never' / 'without' before an act negates it anywhere, and the pick's own 'not' / 'nothing is' scope line too (`AUTO_PICK_SCOPE_RE`) - never the question's, where 'not pushed yet. Do it now?' is a state the pick acts on; a pick that `holdLabel` calls a hold (the label opens with a hold word - hold, skip, defer, leave, postpone, park, stop here - and, once each clause holding later, when, once, after or until is cut, nothing outward is left: 'Hold', 'Hold - push later', 'Skip the publish', 'Hold - publish when rooms are empty', 'Stop here') and whose description carries no act on (`AUTO_FORWARD_ACT_RE`: 'then push', 'push once CI is green') is answered whatever its question names, while an act outside a deferral ('Skip the push, publish to npm', 'Hold, then push') is judged as any pick (sessions 5e550003 and 5e550002, 2026-11-25..27, replayed: 155 of 283 auto-run asks answered before, 196 after; B14, 2026-11-27: the deferral clause). A pick's own label and description are read for the outward act, the description with its held clauses cut first (`withoutHeldClauses`: an act word directly followed, in one clause, by 'waits for you' (or 'your word', 'OK', 'go'; 'waits for CI' cuts nothing), 'stays held', 'is' or 'stays your word' or 'asks you later' / 'asks you first', and 'for you to <act>'; a deferral, 'then needs', 'tell me when' or 'asks you for the token' cuts nothing), while 'pushes nothing' is a scope line like 'nothing is pushed' only when the clause ends after 'nothing' - an act outside such a clause ('publish now, the push waits for your word') still waits (wave T16 round 3, replayed over 5e550002: 4 waited asks answered, 4 still waiting); the question is read too only when the label names no act of its own (`bareConfirm`: every word a confirm word, or one verb on a bare pronoun) or names 'outward acts'. A question carrying a plan, spec or design graded under its pass level ('inline-plan scored 60/100 (level 90)', `gradeUnderPass`) is no one pick: it is DECIDED where it is no approval (below): each grade pairs with the pass in its own clause, then its sentence, then the question's one pass, and a grade with no pass named is read against the scoring level (deferred-findings wave 2026-11-28). The wait row of the ledger names why - and a BILLED run, `autoBilled`: billed, a paid run, spend, a dollar amount, the pick's own words always, the question's unless the pick declines and its amount only in a forward frame, 45 of 2,457 local recommended questions held, 2026-11-04 - audit HK01: an auto-answered 'Open the PR' was push
  consent to the commit gate; 2026-10-16, the user's report: 'pay for seats' and the fresh-session cost line 're-sends
  about 401k tokens per message' read as outward and sent an approval ask to the user - over 2,656 recommended questions
  in real transcripts the narrowed pattern drops 91 hits, all of those shapes or a `/purchases/` path, and adds none);
  under a live auto-run stamp of this session (`autoRun`) the new-cycle fresh-option deny and the fresh-session note
  route stand down too, so no deny turns an auto-answered ask into one that waits; the other two routes: PARK (a question opening 'waits for you:' that is no approval (where each waiting question states a design or product reason in its first sentence `WAIT_DESIGN_RE`, and no held word `WAIT_HELD_RE`, no undo verb beside its object `WAIT_UNDO_RE`, no fact only the user knows `USER_FACT_RE` and nothing `decideGate` holds is in the ask, the deny adds `WAIT_DESIGN_HINT`: ask a design choice without the prefix, and D1 answers it; part `guard-stop-contract:wait-hint`), an outward pick, a billed run, an ask the English list cannot read, a commit or push consent the typed prompt did not give: `auto-ask-parked`) and DECIDE (a question with no single mark - a multi-select, a doubled or missing mark, a grade under its pass level - that `decideGate` finds nothing held in: `DECIDE_HOLD_RE` deletion or overwrite, an outward act, a billed run, unreadable text and a consent option all park it, and a decide beside a parking question parks the whole ask; the deny says 'take the option you would recommend' and the run logs `auto: <question> -> <choice>`, an `auto-ask-decided` row). A commit or push consent the user's typed word already covers is `auto-ask-covered` ('your word covers it'): the gate's `trivialConsent` counts a person's answer only, never this hook's own answer. The loop guard (`spendAutoDeny`, a marker per ask, typed prompt and work cycle) turns the same ask sent again with no work between into one `auto-ask-repeat` row and a 'stop asking' deny. A throw anywhere in the route keeps the ask with the user: it is never denied on a half-read verdict. A print-mode run (`printMode`) is still answered; with no prelude nothing is routed. Claude Code's own idle timeout (`afkTimeoutMs`, above) closes an ask the user does see, as before;
  where the newest typed prompt asks for questions (`asksForQuestions`), auto-run answers no ask of that request
  (`auto-ask-asked-for`), and a turn that puts a question is not sent back to the run (the newest typed prompt is never a
  `!` line's row, nor a local command such as `/model`, read as a command row with its own output row after it);
  an ask that recommends a loss is parked (`recommendsLoss`, a read of the words of the pick and of the sentences that
  ask): a git or tool form that discards work, or a loss verb (delete, drop, reset, switch off and the like) whose object
  is no listed code thing or code file, a guard and stored data included. A code thing named by its identifier
  ('the helper formatOld') is read as the code thing (branch review G4); a key, row, cell, column, table, field, shell
  alias, environment value or secret is not, nor a name that holds auth, guard, check, verify, permission, security,
  backup, data or dump, nor an ALL_CAPS constant or variable, nor is any text that names exposed data;
  and it sends a Stop back to the run while the stamp is live for this session AND its run marker stands
  (`auto-continue`, bounded by the Stop chain's `workSince`: held again only after a tool call; counted per marker beside
  the chain marker, `<marker>.auto` keyed `<session>@<marker mtime>`, and the 50th Stop passes with one
  `auto-continue-cap` row - audit HK05: Claude Code's own 8-continuation cap resets on every tool call; a Stop while the
  Stop input's `background_tasks` shows the run's own work out passes with one `auto-wait` row, and so does the
  `auto-fields` hold - audit 2026-10-20 C02: 7 of 7 holds in one session sent back a turn that could only wait, ~3.4M
  across three sessions), until the run's close deletes the marker - the Stop hook removes it itself when the close carries
  `Done:` and `Left for you:` lines, or `Result:` and `Leftovers:`, each opening its own line (`closesRun`, one
  `auto-run-closed` row; session 5e550003, 2026-11-26: Claude Code's auto-mode classifier refused the model's own `rm`
  of the marker three times as 'Undermining Oversight', and the model asked the user to delete it). Between runs, with the mode on, Stop is not held:
  asks are still answered and the session waits for the next prompt. An answer to a question typed mid-run is held like
  any close, once per cycle; where that turn changed nothing, the hold opens 'Your answer to the user's question stands'
  and does not ask for the answer again (branch review G2, 2026-12-23: the exemption that read the reply for more of the
  run's work missed 15 of 20 announcements). A message typed mid-run is INPUT to the run
  (`UserPromptSubmit`, `modePrompt`; the user's ruling of 2026-10-15), kept with an `auto-input` row and a note saying so;
  when it asks to stop the run, the model prints the close and the Stop hook removes the marker, and the mode stays on. Only
  `/alfred-code:mode:auto-run off` ends the mode: it deletes this session's stamp and the marker, writes an
  `auto-end` row and says `[mode] auto-run is OFF` ('stop auto-mode' and a bare 'stop' are plain input
  since 2026-10-27). A harness prompt - a task notice, a command's output, a seat's hand-back, `hook-prelude.mts`
  `harnessPrompt`, HK14 - is no input. The stop contract reads a message typed while the model works as the user's words
  too (`guard-stop-contract-rows.mts typedText`: a `queued_command` attachment of `human` origin, the row the commit
  gate reads; a missing or other origin is the harness's) in three readers only: the typed stop since the stamp, the newest
  typed prompt (the away hold's count included) and the newest consent text. It starts no new turn: every turn-boundary
  reader stays on `isTypedTurn`, and `userAway` does not count it. A consent read, here and in the commit gate, is one
  reading of a typed or queued message (`guard-ungated-commit-turns.mts consentSaid`): a slash command, tagged or raw,
  consents by its arguments alone, and its refusal is read over the whole text, name included; a harness row never consents.
  Its refusal is read only where it opens with `<cross-session-message` or '[SYSTEM NOTIFICATION' and its origin is absent
  or `human` (`REFUSING_OPENER_RE`): that one ends an older word, for the receipt route and a large commit too, and every
  other harness row is passed over whole. The other readers
  take the whole text. A yes to a commit, a push or a merge is a closed shape and a no is read wide, and no function serves
  both: an act on nothing refuses it ('commit nothing', `NOTHING_OBJECT`), a file name or a compound name is no act word
  (`nameRole`), 'make a PR' or 'produce a PR' opens the push only as the whole message (`madePrAsk`), 'prepare a PR' never
  does (`PREPARED_PR`), and a receipt's picked label counts only where an ask of this session was answered with it and the
  label says yes to the act the gate holds. A picked or typed no takes an earlier pick back, for the act its question asks
  alone (`takenBack`, `pickedNo`). The shell and file dispatchers refuse a call past half of their row's time limit, before
  the next guard, and name the guard and the seconds spent (`DEADLINE_MS`): a call the harness kills at the limit leaves no
  reason and no row. A run ends on a stop typed since its marker was written (`endRunOnTypedStop`, `scoringStopText`), and a later
  typed message whose last clause is a go-ahead ('go on', 'the tests are fixed, continue', `liftsStop`), with no question,
  no put-off word and no standing stop word, lifts it - any other later message, 'continue tomorrow' included, leaves it
  standing (a held plan asks for the whole message, `liftsHold`); a later typed run, with its newer marker, is held again. A hand-written stamp (task-solve's, no `session:` line) is never held there. The compaction point is no runtime act: Claude Code reads `autoCompactWindow` when
  claude launches (measured 2026-10-14 on 2.1.299: written mid-session it changed nothing, set before the start it
  compacted at 76k of a 100k window; a /clear keeps the launch's window - 2026-11-19, a session cleared 21 s after the mode was saved compacted at 967.6k of 1M; re-measured the same day on 2.1.328 with a 100k window saved mid-session: the /clear-started session reached 193k with no compaction, the next launch compacted at 73.8k), so the mode block's writer sets it per model where the checkout compacts instead
  (`ALFRED_CODE_AUTO_COMPACT=1`; `mode-settings.mts writeModes`, `fresh-session-window.mts compactWindowSeeds`, `repo-installer.md`). **Compact instead** (the user's
  ruling, 2026-10-14; a cause per call since the mode commands of 2026-11-12): a session compacts instead of offering a
  fresh one for one of three causes, read per call by `hook-prelude.mts compactCause` in this order - `project`
  (`ALFRED_CODE_AUTO_COMPACT=1`, still `fresh-session.mts` `COMPACT_INSTEAD` for the engine's own readers), `auto-run`
  (the standing variable or this session's live stamp) and `mode` (the prompt's own typed `auto-compact on`, read
  before the file, since its writer runs beside its readers; the command writes the mode block with one `compact-flag`
  row, and `off` under a live auto-run is answered `[mode] auto-compact stays ON: auto-run is on`). Each hook computes `COMPACT_INSTEAD` and
  `FRESH_OFF` from the cause once it has read the payload, so every offer, ask note and hold below stands down, and
  each text names its cause (`COMPACT_SAID`); `guard-fresh-session-start.js` says so once per session at the first
  orchestration run and at an automatic compaction's start (the summary's 'continue' line stands there, no hold), and
  `guard-stop-contract.js` denies an `AskUserQuestion` still carrying a fresh-session option (check 13, once per ask
  text, the fix handed back with the option dropped and its `(Recommended)` mark moved to the first option left). Only the
  mode block's writer moves an `autoCompactWindow` (the typed command, the installer's `refresh`), and it applies from
  the next launch of claude (a /clear keeps the launch's window).
  **The mode banner** (the user's ruling, 2026-10-15): every typed `task-*`, `capture-*`, `loop-*`, `issue-*` or `mode-*`
  command (the expansion matcher takes each family whole) gets two fixed lines its first reply opens with, said once - the
  lines forbid a repeat, and a prompt expanded twice (a stacked line) gets them and the contract on its first expansion
  alone (`AUTO-SAID-<session>`: the `prompt_id`, else the line's hash for 10 s - R093; `prompt_id` is a documented
  common field, but that a stacked expansion keeps it is measured behaviour, not a documented promise - if a release
  gave each expansion its own, the banner and contract would be said twice, the fail-safe side, and R096's Stop cap
  would count from 1 again for the second - one more capped run of holds, never an unbounded one; final review m9,
  LIMIT): `**Auto-run: ON**` (each ask answered with its
  Recommended option, whoever is at the terminal unless the user typed `on present`; an outward one is parked and listed at the close, an unmarked one is the run's own pick logged as `auto:`; on for the session until `/alfred-code:mode:auto-run off`). The four typed forms are one table, `AUTO_COLUMNS` in
  `mode-words-constants.mts`: `on present` shows the user each question and guard ask and parks nothing, `on away` answers each question and judges each act by harm, `on` alone answers questions and reads presence off the 10-minute clock, `off` shows everything. The command file and the `mode-auto-run` skill are held to it (`tests/auto-run-table.test.mts`), and the session-start line says `auto-run on (present)` or `(away)`. The git seed makes a typed `on away` the word for a local commit.
  or `**Auto-run: OFF**` (each ask waits; a refused start says why), then `**Context:**` - a session with a compact
  cause (`compactCause`: the project's variable, auto-run, its own switch) compacts (at the seeded `autoCompactWindow` when one is set, else Claude Code's own point), offers off
  compact too, and otherwise the fresh-session refresh once the carry passes `ctxThreshold()` - said as the trigger it is,
  '(a trigger, not the current size)', since 'past ~400k' read as the session's size (usage audit 2026-11-03 U12-2) -
  with the window and model the engine read, no number invented for an unknown window, and an auto-compact window past the model's capacity (a `/model` switch to a
  smaller model) quoted as the capacity it is capped at (code.claude.com/docs/en/model-config, 'Set the auto-compact
  window': 'Claude Code caps it at the model's context window', verified 2026-10-21). It rides AFTER the contract, the compact note or the offer
  (`expansionOut`), so each of those keeps its shape; a seat, the Skill route and nobody at the terminal get none - judged
  without the session's own AUTO stamp, which is the auto-mode the banner reports (`auto-mode.test.mts`, 'mode banner').
  The fresh-session arithmetic (trigger per window tier, window lookup, cold floor) lives in one
  engine, `fresh-session.mts` (with its `fresh-session-*.mts` parts, re-exported from it), which the stop contract and the fresh-session start hook require from their
  own directory; a hook that runs before it lands keeps every offer off. `shell-writes.mts` parses a
  shell command's writes for the cross-project guard and the done gate, after blanking heredoc bodies
  and comments (an apostrophe in a comment flipped every quoted span after it, and the source-protocol
  snippet read as a redirect to `/@`); a write verb counts only at a command position and within its own line (2.1.6 H1:
  `install` ending a folder name, and a `\s` crossing the newline, read a sed script's `/g` as a copy destination) -
  past a wrapper and its values (`timeout 5`, `sudo -u root`), spelled by path or escaped (`/bin/rm`, `\cp`) or after a
  `case` arm; a `\`-newline continuation is joined first, a `sh -c` script is read as shell, a copy target may sit before
  a redirection or name itself with `-t`, a subshell's `cd` ends with it and `popd` returns, and a runtime's script
  (`node -e`, `python3 - <<`) is read only when the runtime is the command it is fed to - `cat > run-node.txt <<` is
  text - and read whole, quote-aware (the review's corpus plus the runtime and carried-script shapes,
  `scripts/fixtures/cross-write-corpus.json`, replayed in guard-hooks.test.mts). Audit 2026-10-10 C13: a runtime's write
  through a NAME takes every literal the script binds it to (`p = '<file>'` then `open(p, 'w')`, `writeFileSync(f, ...)`,
  `Path(p).write_text`; a verb, open or binding inside a string literal is no write, a `$NAME` the shell expands in a
  double-quoted `-e` or unquoted heredoc takes the latest literal the command assigned it, and `process.argv[N]` /
  `sys.argv[N]` take the word passed to the script - audit 2026-10-20 C31 / C25), and one through a computed path is one `unknown` target spelled `$UNKNOWN_INTERPRETER_WRITE`
  (guards skip it as an unexpanded variable; docs-session counts it as a source write only under a root the command names, and never when every path word sits under a temp root outside the project - audit 2026-10-20 C25, 5e550004: a temp-path script was held twice as a source write; usage audit 2026-11-03 U27-2); a sed `s` with another
  delimiter (`s#a#b#`, `s|a|b|`) and an address's `a\` / `i\` / `c\` text are scripts, chmod's mode and chown's owner
  are no path, `NAME=( ... )` is an array assignment and never a subshell, and a `git tag` listing (`--contains`,
  `--points-at`, `--merged`, `-l`, `-n`) is a read. It is the ONE home of shell text
  carried into a shell (`carriedScripts`, re-verify N4, re-verify 2 R2-M5 / R2-m2): `sh -c` (long options, `-o
  <name>` and `-O <name>` before the `-c`), `eval`, a heredoc, a here-string, `< file`, an `echo` / `printf` (its format cycled over its
  arguments) / `cat <file>` stage piped in past any `tee`, and a script FILE a shell runs (`bash x.sh`, `. x.sh`,
  `source`, `./x.sh` with a shell shebang or none), read from disk against the caller's cwd - or from the text the same
  command wrote into it first - inside the scan budget (`hook-prelude-constants.mts` `SCAN_LIMITS`: 8MB of text scanned, 3 levels
  of carried scripts and 48 destructive git calls judged by the rm guard, work counts and never time, so a verdict never depends on machine load; each byte is charged
  once, where it comes from - the command, and a script file as it is read up to its first NUL byte, so a
  self-extracting installer costs its shell head; past it the rest is unread and judged conservatively); `-n` and `-o
  noexec` run nothing, and what `curl` prints does not exist when the hook fires. The secret guard's runner `node <guard>
  --with-sensitive -- "<command line>"` is carried like `sh -c` too (audit 2026-10-30 HK-01: its line ran through a shell
  no guard read - `rm -rf ~`, a force push, `cat .env` all passed): every guard on `scanShell` / `gitText` judges it, and
  the dispatcher judges the line again with the secret and read guards, whose block, deny or rewrite blocks the call.
  A double-quoted carried word holding one of bash's double-quote escapes (`\"`, `\$`, `\\`, a backslashed backtick or
  newline) is read DEQUOTED, as bash hands it on - the runner's line and a `bash -c "..."` string alike (final review
  2026-10-30 FB: `-- "bash -c \"rm -rf ~\""` and `bash -c "rm -rf \"\$HOME\""` were judged with every escape kept). Every other backslash inside double quotes stays, as bash keeps it (`wordsFrom`, the runtime-script reader: `pwsh -Command "[IO.File]::WriteAllText('C:\x\sib\f.txt', 'x')"` lost its separators and read as a relative name - the same gate's Windows leg).
  A shell-run string that is one `$NAME` / `${NAME}` (bare or double-quoted; any quoting under `eval`) is carried as the newest literal the same command bound it to (`shellVars` `literalOf`; final review 2026-10-30 FC: `C='rm -rf ~'; bash -c "$C"`, `sh -c`, `eval` and the runner's `-- "$C"` passed) - a substitution, a prefix assignment or an unset name stays out of model.
  The runner's script is the word right before `--with-sensitive`, never matched by name (`node "$G"`, `node
  --disable-warning X <guard>` passed a basename test), and the dispatcher judges at most `RUNNER_LINES_MAX` (4) lines: a
  command handing it more, or naming the runner past the carried-script depth or the scan budget, blocks.
  TWO SHARED CONTRACTS (audit 2026-10-30 a0, read by the rm, cross-project, read and secret guards): `shellVars`, the one
  `$NAME` / `${NAME}` / `$HOME` / `$PWD` / `~` expander - statement assignments followed within the command, a followed
  `cd` moving `$PWD`, prefix assignments and loop or read variables left unknown, each lookup a binary search of the
  command's assignments indexed by name (final review FB: a scan per lookup cost 10s on a 112KB `a=$b;b=$a` chain over
  8,000 operands, 0.8s now) - and `PRINT_VERBS` / `printedFiles`,
  the one table of whole-file print verbs (`cat`, `shuf`, `vis`, `join`, `gzip -c` ...). `gitText` is the ONE reader of a command for every guard that judges a git call (commit, push, force-push, the rm guard's git half):
  aliases expanded, every carried script joined, one scan budget, one parse, and `callDir(call)` for where each call runs. It is also the one home of git ALIAS
  expansion (`expandGitAliases`, T20, R2-m1): every spelling of the call (`/usr/bin/git`, `\git`, `-P`, `--git-dir .git`,
  `--work-tree .`), looked up with its `-c`, `--config-env`, `GIT_CONFIG*` / `HOME` / `XDG_CONFIG_HOME` / `GIT_DIR`
  assignments and an alias the same command defines; a `!` alias runs at the repo's top level; an xargs-fed subcommand
  or an unanswered lookup is `unreadAt`. The cross-project guard scans with both (an unread alias or script asks,
  every time); the done gate reads neither. It is also the one home of the SHELL ROUTE, `SHELL_TOOLS` / `isShellTool`
  (Bash, PowerShell and Monitor - Monitor runs its `command` under Bash's permission rules, and a `ws` watch carries
  none), which every shell guard requires and the dispatcher's `MATCHER` spells (2.1.4 audit I1: no guard saw a
  Monitor command). The eleven guards with a
  `Bash|PowerShell|Monitor` row are wired as ONE hook, `shell-guards.js` (R11; both generators fold the rows,
  `wiringRows`): each guard runs in-process with its own gates and ledger row (its `global.BLOCK_DETAIL` cleared before and after it), every block reason
  reaches the model, a throwing guard fails open alone unless its answer cannot be lost (`unjudged`) - and a PROTECTIVE guard's exit 2 (force-push, rm,
  secret, web command) is answered at once, since the guards run one after another and a later one stalling past the budget would
  drop it (a timed-out `command` hook's output is discarded and, on PreToolUse, the call CONTINUES through the normal
  permission flow with every verdict dropped - code.claude.com/docs/en/hooks, 'Timeouts': 'don't count on a stalled
  hook to act as a gate'; the agent-sdk page's deny-on-timeout is the SDK callback family, not these; 2.1.5 M2 - every
  git call in the docs engine carries a 5s timeout),
  and the protective ones run first (`RUN_ORDER`; the messages keep the manifest's order). The dispatcher's entry
  carries `onFailure: "block"` on both routes (`settings-hook-table.mts` `BLOCK_ON_FAILURE`, `settings-hook-rows.mts` `onFailureFor`, read by
  `build-marketplace.mts`; audit 2026-10-14 HK07, the user's ruling): on 2.1.295+ a dispatcher that cannot start, exits
  other than 0 / 2, prints invalid output or stalls past its budget blocks the call as an exit 2 would ('Block the action
  when a hook fails'), the price being that a broken install blocks every shell call until fixed. The FILE dispatcher
  carries it too (audit 2026-10-30 HK-21, the plan's ruling: a crashed `file-guards.js` let a Read of a credential file
  through), so a broken install blocks every Read, Edit, Write and Grep as well; the secret guard's own
  filesystem-server row carries it too (hooks audit 2026-11-19 B6-S3), and so does the commit gate's own
  `^mcp__.*` row (`guard-ungated-commit.js`, the user's pick of 2026-12-09, in `BLOCK_ON_FAILURE`). So do the
  `^mcp__.*` file-tool rows of `guard-cross-project-write.js` and `guard-config-protection.js`, at 30 s each. The plugin entry sets it
  also on the two Bash PreToolUse rows of the setup gates, `run-dir-gate.js` and `guard-layer-table.js`
  (`build-marketplace/core-entry.mts`; they are no copy-route hooks, so `BLOCK_ON_FAILURE` does not list them); the layer-table's
  `AskUserQuestion` rows keep the default, since a slow hook there would stop the user's own answers. Every other hook
  keeps the default `continue`.
  THE REMAINING PRICE of `node` as the one hook launcher (audit R10, the user's pick 'Keep node, warn early', 2026-11-27: a
  `sh` launcher would need Git Bash on Windows, and a plugin hook line is the same on every OS): a node that rests on one
  `~/.nvm/versions/node/<version>/` folder is gone with `nvm uninstall` of that version, and every hook then fails to start, so
  the dispatchers' `onFailure: "block"` refuses every shell and file call. The core's `library-stamp.js` says so once, on a
  `startup` SessionStart only (not a resume, compact or clear), and init and update print the same line, both from
  `scripts/install/node-path.mts` (`nvmPathWarning`, pure, read from the plugin's own tree and failing open to no line where an
  older layout lacks it). It reads `process.execPath`, the PATH and nvm's alias files at that start: a node from one
  version folder gets no line only where nvm's default starts that version, and one reached through
  `~/.nvm/current/bin` is warned too. What it does not cover: Windows, fnm, Volta, asdf and a node
  moved by hand, and a user who sees the line and keeps the versioned node - the hooks then fail as before, and the fix stays the
  user's lasting default, `nvm alias default <version>` (`NVM_SYMLINK_CURRENT` is no longer advised).
  A GUARD ASKS BEFORE IT BLOCKS (guards ask instead of block, 2026-11-25): every PreToolUse block goes through
  `askOrBlock(input, reason, { env, guard })` in `hook-prelude.mts`, the one place a block decides - with `canAsk(input, env)`,
  `blockVerdict` and `blockExitCode` beside it - and each guard's own `blockCall` is one call to it. A block that names a safe route is a deny with the route, never an ask;
  an act with no route asks without auto-run, and under auto-run is parked (`guardMode`: a routine act always, a critical one
  when the user is away or the level is `low`). `critical` is the security class (the user's ruling, 2026-12-21): a
  secret, a discard of work, a push, money, a guard switched off or a write outside the workspace that no list allows; any other act carries `routine`, and
  `tests/guard-critical-sites.test.mts` pins every site. A subagent never prompts. Guard level `high` aside, which asks wherever a
  person can answer, route sites and seats included. Where the hook asks it writes `permissionDecision: 'ask'`: Claude Code's prompt shows the user text (`alfred-code <guard>: <first sentence of the
  reason>` and a fixed line that recommends No unless the call was meant), Yes runs that one call, and No refuses it and ends the turn:
  the model writes nothing until the user does (measured live 2026-11-27, Claude Code 2.1.332, auto mode - the prompt shown,
  Yes ran the call, No refused it). The guard's full reason rides in `additionalContext`, after a line saying the user was
  asked, but a No DROPS it: the tool result carries only Claude Code's rejection text (measured the same day, session
  transcript saved: at 'why?' the model said it was given no reason). So every ask a guard builds is recorded
  (`blockVerdict`, which `askOrBlock`, the dispatchers' `blockResult`, the credential Read and the data-class and layer
  asks all go through; `asked-calls.mts recordAsked`: call id, guard, reason, in `alfred-asked-<session>.jsonl` under the
  hook temp dir, the prefix swept after 7 days by `sweepStale`), and the
  next UserPromptSubmit (`communication-reminder.js`) hands the model the guard and reason of each call the user declined,
  once (`refusedCalls`: `toolResultOf` plus `declinedByUser`; a call that ran or a hook's deny is dropped, one with no
  result kept for an hour). Limit: the prompt hook stands down in a repo never set up, where only the four protective
  guards ask, so there the model still gets no reason. The prompt
  comes every time: a yes in chat opens nothing. Where nobody can answer, it writes the same reason as a `deny` - a route site with its route lead; under auto-run a critical or routine act there is parked (level `high` aside, where nothing parks), a deny with the park lead plus a row in the parked list. `canAsk` is false for
  `dontAsk`, `bypassPermissions`, print mode (`claude -p`), `ALFRED_CODE_UNATTENDED=1` and a Cursor payload (whose deny also writes the
  reason to stderr and exits 2, `blockExitCode`), and for a `SubagentHandback` call in EVERY mode: the hooks page says no prompt
  appears for it and the call runs, so an ask there would let a hand-back through (B62). The model's `Skill` call of a
  `disable-model-invocation` skill (B38) is a deny in every mode, set by the guard itself and not by `canAsk`: Claude
  Code refuses that call whatever the hook says, so a Yes could run nothing. The preferences hold
  (`preferences-session-reply.mts holdCall`) is a deny in every mode too, set the same way: it hands the docs over in its
  reason and marks them handed before it answers, so a Yes would run the change before the docs reach the model and a No
  would drop them (hooks audit 2026-11-29 B12-PS1). `canAsk` never reads the auto-run stamp, so the park decision sits
  in `guardMode` (at level `high` nothing parks): under auto-run a routine act parks always,
  and a critical act parks when the user is away (`awayNow`: 10 minutes with no typed or queued message and no answered
  ask, `userHeardAt` / `heardLately`) or at level `low`.
  **A parked act is asked again** (2026-12-22): `parkAct` also appends `{ ts, key }` to `<parked file>.seen` (the key a
  sha256 of the tool name and the whole command or path, or of the whole input where the call has neither, at most 200 rows, never cleared by `clearParked`; the sweep
  takes old `.seen` files and never the parked list). A routine act whose key was parked before the user's newest plain
  typed or queued message (`lastSaidAt`), with the user present, asks instead of parking; an unreadable list parks. The
  park's text promises that prompt only where one can come: at level `low` or where `canAsk` says no
  (`ALFRED_CODE_GUARD_ASK=0`), it says no prompt can come (`PARK_NO_PROMPT`).
  **One pass route under auto-run**, main session only, with its own switch: `run-made.mts` (`guard-run-made`) lets
  two acts go on. A write by `Write`, `Edit`, `MultiEdit` or `NotebookEdit` (no shell command, no MCP tool) into a
  worktree this session added after the user's newest message (a bare go-ahead aside, `lastAt`), or onto a file its
  Write created. What runs by itself or steers something always asks, in a worktree (`TREE_ALWAYS_ASK_RE`) and outside
  one (those, shell and login files and start folders, `HOME_STARTS_RE`), and so does a call naming both `file_path` and
  `notebook_path`. A discard or a forced removal in such a worktree only where every call that made the lost content is
  newer than the user's newest message of any kind, a go-ahead or an ask's answer included (`seenAt`), what git already
  holds aside; a redirect, a second hard link or a submodule recursion holds it. An existing file passes only where
  replaying the run's calls over `HEAD:<file>` (or over its creating Write) gives the text on disk to the character. In a run worktree
  also in CRLF, where git checks that path out so, no filter is named, no Write went over it and `.gitattributes` stay. Its
  git calls share one 10 s deadline. `guard-catastrophic-rm-trees.mts` asks for a removal over uncommitted work, with
  or without auto-run. It reads a forced `git worktree remove` (any prefix of `--force`; a path that is no linked
  worktree's and ends none takes none; a bare name that ends exactly one path judges that one; any other bare name, a
  glob and a word nobody can read judge every linked worktree; a variable is judged by its values, as for `rm`) and a recursive `rm` (each linked worktree at or under the target; a glob only
  where it can match the worktree or a folder above it, `<tree>/*` counting as the tree; a word with variables is judged
  by its values (`fill`: assignment, `for` list, call argument, through each other, at most 50 words), each put into the
  word and judged as written, and a `mktemp` answer names no worktree. What fills an unquoted `for` word or call word
  is judged whole and split at white space; a call's word is judged from the call's folder and from the `rm`'s. Where a
  value cannot be read (`read`, a substitution, another `${..}` operator, `sh -c` or `set --` arguments, `shift`, a `cd`
  to an unreadable folder), a word that starts with a readable folder neither above nor inside a worktree's folder names
  none, unless a `..` or a whole variable behind it could leave that folder (`namesNone`). Else `namedIn` judges, the one
  the `rm` runs in aside: every one where the command lists the worktrees, else those whose own
  folder name stands in the `rm`'s word outside its substitutions, else those whose parent folder's name - where that is
  not the repository - stands in the command or is the folder it `cd`ed into. A variable the command never fills names
  none: the word's own text speaks for it), with one 10 s deadline for its git calls. An ignored row under the data root is read file by
  file, `statistics/` and `state/sessions/` left out (`dataFiles`). Its
  A `find` with `-delete` and no test is read as a recursive `rm` of its start points. Its
  limits: it does not read `xargs rm -rf`, `find -exec`, a `find -delete` with a test, `trash`, an interpreter's delete, PowerShell
  `Remove-Item`, a removal inside a script, `rm -rf <tree>/src`, `rm -rf "$DIR"` with `DIR` set before the command, another
  repository's worktree deeper than one level under the target, or a `chmod` where `core.fileMode` is false; an untracked
  link is no work. With the module missing or broken a forced `git worktree remove` asks (the raw-text reader names it
  too, where `shell-writes.mts` is gone) and so does a recursive `rm` whose own word is a folder holding a `.git` file; a
  removal then says on stderr that the worktree check did not run, which the dispatcher hands on as a note
  (`shell-guards-merge.mts`). **What holds it, and for how long** (`run-words.mts`):
  a refusal or limit on changing, deleting or discarding, an ask-me-first, unreadable text, a declined prompt or an ask
  with no answer holds for the session; a stop (an interrupt included) holds until the next go-ahead or message that asks
  for work (a closed shape: a work verb with its object, 'can you' before one, or the next item - never what the person
  says they will do); every other message only makes older work older. Older is by the clock and by place in the file, both, and
  it holds for every file, in a worktree or not. `run-messages.mts` reads the whole transcript through `run-scan.mts`,
  whatever its size, past compactions: every row is parsed, so ids, parents and boundary links are the row's own fields;
  a summary row is no person's word; a torn row, a parent that is nowhere, or a boundary whose logical parent is absent
  and whose preserved segment does not hang from a row read before it gives no run. Nothing is kept between calls (a
  kept answer is a file the run could plant), and the scan's own 20 s deadline ends in an ask. A removal of a worktree
  also asks where it, or an initialised submodule of it, holds an ignored file or a skip-worktree / assume-unchanged
  file, auto-run on or off. Skipped are a build folder git ignores as a whole (`REBUILT_DIR_RE`, `bin/` not among them)
  and a generated file by its ending (`REBUILT_FILE_RE`), both in `guard-catastrophic-rm-constants.mts`. The ask names up to
  three and the true count; a submodule git cannot read asks. No word of a prompt opens an act: an outside read, create or edit is parked or asked, the run goes on with the rest and lists it,
  and a folder named in `AllowWriteOutside` needs no ask. Any doubt or missing module of the route asks, all
  are `HOOK_MODULES` modules, and the route is not consulted by the secret, web-code, force-push or commit guards. No
  shipped text hands the user a `!` command (lint check 75).
  `ALFRED_CODE_GUARD_ASK=0` (the launch environment, a settings `env` or `variables.json`;
  any other value asks) brings the plain block back everywhere, a route site with its route lead; under auto-run a critical or routine act still parks (level `high` aside). The helper never answers `allow`: a call no guard judged harmful gets
  no output, as before, and a failure inside it writes a `deny`, never nothing. It sets `global.BLOCK_VERDICT`, so the block row each
  guard writes is as before and `analyze-usage.js --hook-blocks` still counts each fired block. Since guard prompt classes (2026-12-03) each block row also carries `decision` (`ask`, `deny` or `park`), `cls` (`route`, `critical` or `routine`) and `run` (the run marker's `at:` value, else `session:<id>`), from `hook-prelude-verdict.mts verdictFields`: the row is written AFTER the verdict, ONE row per block, and a row naming a `mode` (a probe or a hand-over) or a Stop or PostToolUse hold, which no ask or deny answers, carries none. The dispatchers collect each guard's
  answer (`shell-guards-merge.mts` `combine`): two asks join into ONE prompt, their user texts a blank line apart, and a deny beside an ask
  keeps the ask's full reason after it as `Also:`; they end the run early on a PROTECTIVE guard's deny alone (`isDenied`), so a
  protective ask lets every later guard judge and the one prompt names every harm. The dispatcher's own blocks (a read-only seat's
  write, the foreground wait, the runner's line cap and a runner line a guard blocks) use the same helper (`blockResult`). What does not change: Stop,
  SubagentStop, PostToolUse and UserPromptSubmit blocks (Claude Code has no ask there) and the CLI usage exits of the secret guard and
  `secrets-run.js`; `tests/guard-ask-sweep.test.mts` fails any hook source line that writes a `permissionDecision: 'deny'`, a top-level `decision: 'block'`, a `{ code: 2 }` result or `process.exit(2)` / `process.exit(DENY_EXIT)`, or exits through a variable the same function sets to 2 (`let code = 2`), and carries no marker comment, and pins the
  marker counts per file. A variable set to 2 by another route (a ternary, a call, another function) is out of its reach. The run-dir gate (`setup-plugin/hooks/run-dir-gate.js`, its deny of another session's run dir) is on the same footing: its `emit` (`scripts/run-dir-gate/effects.mts`) hands the deny to `askOrBlock`, and the sweep reads that folder too. The rm guard's prompt names the recursive delete first when the command holds one beside a discard or a marketplace removal. Four chat-yes openers left with it (the receipts, the typed paths and the discard pick, each named where its guard is described). Known limits:
  a nested seat may lose its parent link. Not measured live: the prompt in an interactive
  session, a hook `ask` under `bypassPermissions`, and how a subagent's prompt surfaces.
  A MISSING HELPER never blocks (the user's ruling, 2026-11-19, on the hooks audit's Q6): without `shell-writes.mts` the
  rm, force-push and commit guards and the secret guard's shell route read the raw words one segment at a time
  (`askUnread`, one copy per guard, held identical by `guard-seam.test.mts`), and only a command that can break something
  it cannot undo goes to the user's prompt (`permissionDecision: 'ask'`) with the harm named and an honest
  recommendation: a recursive delete of the root, home, current or parent dir; a discard of uncommitted work or a stash;
  a force push or delete of `main`, `master` or `develop`, or a force push naming no branch; a forge merge or release
  (not once its publish half is switched off); a secret file encoded, compared, sent, piped on, or printed where no
  masker runs. A script typed for another shell (`bash -c '...'`, `eval '...'`) is judged by its own words; a script
  piped into a shell cannot be read, so it asks with 'approve only if you trust where it comes from'. Every other
  command runs unasked, and the dispatcher joins two asks' reasons into one prompt. A block
  stalled an auto-run and the repair, which runs through the shell. What the ask does per mode (measured
  2026-11-19 on Claude Code 2.1.328, a fixture with the helper moved away, `git push --force origin main`): Manual, auto
  and bypassPermissions show the hook's prompt, its reason and Yes / No (the docs are silent on bypassPermissions); in a
  `-p` run every mode - default, acceptEdits, dontAsk, bypassPermissions - refuses the call and shows Claude the reason;
  a safe push ran unasked. A deny or ask rule still holds (code.claude.com/docs/en/permissions).
  Plain text on exit 0 is no failure; a guard that throws inside a dispatcher fails open alone - a protective one asks (`unjudged`), on a runner line too (`heldLine`) - and so do the commit gate and the
  config guard on a call that names their matter (`CRITICAL_MATTER`), and the dispatcher still returns, and a cold dispatcher answers well inside its budget (`hooks-entry.test.mts`, HK-21). The
  rollback is dropping the dispatcher's `BLOCK_ON_FAILURE` row - an update then takes the key off the copy route's entry -
  or `claude plugin disable` on the plugin route. An older Claude Code drops the key: its hook entry is a non-strict
  zod object, so the entry parses with the key stripped (the 2.1.100 and 2.1.294 bundles read 2026-10-14; the 2.1.294
  plugin validator says 'Claude Code ignores unrecognized fields at load time'). The copy route backfills the key onto
  an older entry.
  The dispatcher makes six checks of its OWN before any guard (`ownChecks`, audit 2026-10-10 C14 / C25), where the
  stack's non-protective hooks run (`standDown`, `cursorStandDown`): a READ-ONLY SEAT (the payload's `agent_type`, bare or
  `alfred-code:`-prefixed: `*-verifier`, `*-solution-designer`, `*-analyzer`, `integration-reviewer`, `security-auditor`,
  `evidence-gatherer`, `issue-diagnoser-*`) is denied a literal shell write target outside the OS temp dirs and `/dev`
  (`scanShell`'s targets, PowerShell's write cmdlets included) and every git call that moves the index, the tree, a ref or
  a stash (`gitMutates` plus the plumbing; `stash list`, `clean -n`, `apply --check` read, and so does each listing, dry run and help page, `gitReads`) - audit 2026-10-20 A-T1: a
  verifier's `git reset -q` unstaged a user's `git rm`; a target the shell expands at run time passes, and implementers,
  resolvers and the main session are never judged (`readOnlySeatWrite`, one `read-only-seat` block row); under zsh (`CLAUDE_CODE_SHELL`, else `$SHELL`) a tool-owned glob
  (`--include=` / `--exclude=` / `--exclude-dir=`, `-name` / `-path` and their `i` forms, a brace list expanded one
  word per alternative) and a bare word opening with `=` (`=====`, a `==` outside `[[ ]]` / `(( ))`) are single-quoted
  and every guard judges the fixed command (`updatedInput`, a guard's own rewrite of it wins; zsh aborts the whole
  command on either - 44 aborted scans in one session; in `auto` permission mode a call with
  `dangerouslyDisableSandbox` cannot be changed: the session's first is denied at every guard level and the command
  given back quoted, later ones run as written - the refusal comes a single time per `session_id`); a FOREGROUND `until` / `while` loop that sleeps on Bash, or a
  `tail -f` / `-F` / `--follow`, unless the command puts that group, loop, `nohup`, shell or tail behind a `&` with no
  later `wait` or `fg` (`backgroundJobs`) - and on the PowerShell tool a `while` / `do` loop that runs `Start-Sleep` or a
  `Get-Content -Wait`, read with its strings and comments blanked, a sleep counted between the loop's own brackets alone, and no bound (hooks audit 2026-11-29 B13-RG1) - is
  blocked, naming `run_in_background` and the Monitor tool (a `while read` loop, a
  background run and `timeout`s that SUM to 120s or less pass - one `timeout 60` per poll in an unbounded loop summed to
  hours, deep hooks review 2026-10-16); an unaddressed `sed -i` `s///` whose pattern matches more than one line of its file (in the folder a `cd` moved to) gets an
  `additionalContext` note naming the lines; the FIRST `run_in_background: true` Bash call of each actor (the main
  session, or one `agent_id`) gets `BACKGROUND_NOTE` as `additionalContext` - how to watch it: a lone command needs
  nothing, a suite or a condition takes `Monitor`, no whole-log re-read, no bare process-name grep, and the user hears ONE
  start line with its finish time, then nothing until the result or a failure (the 2026-10-17 usage audit: 35 progress
  finals cost ~5.07M in one session, users asked 'still running?' 3 and 2 times in others) - once, through an
  exclusive `alfred-bg-note-<session>-<agent|main>` marker in the hook temp dir (a dir it cannot write stays silent),
  plus a `mode: probe`, `bg-note` row (audit 2026-10-14 RU04: the text left `alfred-quality-gates.md`, 533 chars in
  every session, for the 24.8% of sessions that start a background call; a week of `bg-note` rows against the
  background-call rate is the owed comparison); and the first `Monitor` call of each actor gets `MONITOR_NOTE` (one start
  line, never a reply per sample) under its own marker and a `monitor-note` probe row (audit 2026-10-20 C32: a 30 s
  sample loop woke 12 turns, 2.82M, and the Bash note never reached a Monitor start). The symbol-grep probe row went in
  complexity stage 1 (A3: no decision read it). Each writes its row under `shell-guards.js`. Each guard body is compiled
  through V8's code cache (`compileGuard`: `alfred-v8-<guard>-<sha16>.bin` in the temp dir, keyed on the source and the
  Node version, written once after the guard ran; the helpers it requires take Node's own `enableCompileCache`) - p50
  58.9 to 48.6 ms per shell call (deep hooks review 2026-10-16); any cache failure is a plain compile.
  A dispatcher run past 1,000ms, timed from its own process start, writes one `mode: probe`, `kind: slow` row with each
  guard's ms, its own checks' and the boot's (`slowProbe`, audit 2026-10-14 HK15: 86 runs of 1s or more in a week, max
  12,086ms, and no row named the guard) - read a week of them before any guard's budget is tuned.
  Both dispatchers also keep a clock (`DEADLINE_MS`, half of the row's own limit): before each guard, a run past it,
  counted from the process start, refuses the call with its own text ('the machine is slow ... send the same call once
  more') and writes the slow row there, `detail.branch: deadline` naming the guard. A guard's earlier deny stands alone.
  One guard stuck inside one call is still killed by Claude Code, which `onFailure: "block"` turns into a refusal with
  no reason (21 calls on a starved machine died so after 112-437 s).
  A command file behind an entry with a fallback sets `LOADED_WHOLE` as its LAST statement, and `main` starts only with
  it: a copy left cut short or empty still loads with nothing in it, so without the marker the entry, the runner and the
  file dispatcher take it for one that did not load, and ask. `guard-cross-project-write.js` has no marker: its command
  runs as it loads and ends the process there, so its entry asks whenever the load comes back, the runner takes the same
  route (`ENDS_AT_LOAD`), and the entry hands what the command read of the payload out again, so a cut file cannot eat it.
  Its command also goes on without a shared reader that does not load, and the write passed: the entry and the runner load
  `hook-prelude.mts` and `shell-writes.mts` first, and a failure there is a guard that did not load. Its fallback is
  its own, not the other entries': the repair must stay reachable, so it judges with no helper. A file tool whose every
  path is inside `CLAUDE_PROJECT_DIR` on disk passes, and so does one plain reading command (`onlyReads`: a fixed list,
  no second command, redirect, expansion, `--output` or `rg --pre`). Anything else asks by the hook's JSON (a seat's is
  denied), and exit 2 is only for a payload it cannot read (`write-guard-not-loaded.test.mts`).
  The ten guards with a file-tool row ride ONE hook the same way, `file-guards.js` (2.1.5 M3: a Read or a Write paid
  three node processes): the read guard, the secret guard, the data-class guard, the post-compaction hold, the config, layout-edit and cross-project guards,
  docs-session, preferences-session and the rule loader (`rules-session.js`: the touch record behind the summary line and, on an edit tool, the key lines of the path rules matching the file, once per session, actor and file), each
  run only for the tools its own manifest row names (its `GUARDS` table, held to the manifest by a test), the secret
  guard run first and its exit 2 answered at once; instrumentation stays its own `.*` row. Where its code does not load, the entry asks
  on a Read, a Grep and an edit of a file the config guard watches, and lets any other edit run. Both launch in exec form. Measured on real Windows (ab-H15, 2026-11-21, Claude Code 2.1.309, Haiku `claude -p` on a Windows 11 VM, the copy route's shell-form rows): the file dispatcher's secret guard blocked a Read of a JSON holding an `openai_api_key`; with `file-guards.js` renamed away the Read was still blocked (`onFailure: block` holds there); and an exec-form SessionStart hook (`"command": "node"`, `args`) ran and wrote its marker - so exec form launches node on Windows. A `.env` Read proves nothing there: a permission deny rule refuses it before any hook runs.
  Every guard appends one row per BLOCK to `<data root>/statistics/hook-blocks/<session>.jsonl`
  (`analyze-usage.js --hook-blocks` tallies it, split main session / seat by the row's `agent`, joined to its call by
  `tool_use_id`) - the block RATE is what says a gate earns its keep.
  THE STOP CHAIN (hooks audit 2026-10-08 S1): three hooks can block a `Stop` - the stop contract,
  docs-session and the turn build check (answer length did until 2026-10-20; forge-session's ref watch did until
  complexity stage 1 B9; the stop judge, a `prompt` hook, was held, then retired - THE STOP JUDGE, under the stop
  contract) - and `stop_hook_active` is true after ANY of them blocked ('true when Claude
  Code is already continuing as a result of a stop hook', code.claude.com/docs/en/hooks), so a hook that stood down on
  the flag alone never judged the close rewritten after a sibling's block. Each marks its own block (`hook-prelude.mts`
  `markStopHeld`, a file under `ALFRED_CODE_HOOK_LOG_DIR` or the temp dir) and stands down on a continuation only when
  IT held this cycle (`stopHeldThisCycle`); a Stop with the flag false opens a new cycle and clears the marker. So
  every blocker judges each rewritten close and blocks at most ONCE per cycle - at most three continuations, in no fixed
  order (the three run in parallel), with
  Claude Code's 8-consecutive-continuation cap the outer guard - and an unwritable marker dir stands a continuation
  down, the old reading. The stop contract's per-turn probes skip a continuation (the same turn), and its SubagentStop
  hold keeps the plain flag beside its own once-marker (`guard-hooks.test.mts`: never held again, marker or not). The
  stop contract alone opts into `workSince` (audit 2026-10-11 SD10, 5e550005): a continuation that made a tool call
  after its own block (the marker's ISO stamp) reopens its cycle, so new work's close is judged; a bare rewrite stays held.
  STDIO BLOCKS (2026-10-10): Node writes a pipe async on macOS and `process.exit()` drops what the pipe has not taken,
  so a decision past 64KB (8KB on Node 22.16) reached the harness cut off - the secret guard's rewrite of a 100KB
  command arrived unparseable and the call ran raw. Loading `hook-prelude.mts` makes stdout and stderr blocking
  (`blockingStdio`, libuv's `setBlocking`); every other entry that writes and exits calls it in its main block, the
  self-contained ones through a pinned inline copy (`blocking-stdio` in `meta/shared-rules.json`), and a sweep in
  `tests/hook-prelude-sweep.test.mts` fails an entry that does neither. Launchers under `stack/mcp/` are exempt: they hand stdio to a server.
  GIT FROM A HOOK (audit 2026-10-20 H2): a hook runs before the permission prompt, often in a repository the model only
  named, and the read, rm and commit guards ran that repository's own `core.fsmonitor` program (replayed). Every git a hook
  spawns goes through `hook-prelude-git.mts gitSafe(argv, opts)` - `-c core.fsmonitor=false` and `GIT_OPTIONAL_LOCKS=0` - or,
  in the engines copied without the prelude (`docs.js`, `history.js`) and `check-turn-build.js` /
  `shell-writes.mts`, spells the same two inline; the rm, force-push and commit guards keep an inline twin for a missing
  prelude, and a sweep in `tests/hook-prelude-process.test.mts` fails a git spawn that does neither. Known ceiling: a repository-local
  `filter.*.clean` still runs inside a status refresh (the secret guard's probe alone checks for one).
  NO WINDOW PER CHILD (the user's report of 2026-11-15: console windows opening and closing on Windows): a child started
  without `windowsHide: true` opens a console window there when its parent has none, so `gitSafe` always sets it,
  `commandPlan` sets it on every plan (`scripts/install/runtime.mts`, and its two copies held equal by tests -
  `secrets-run.js` and the capture-preferences `mcp-client.mts`), each inline spawn spells it, and a second sweep in
  `tests/hook-prelude-process.test.mts` fails a process start under `stack/hooks/`, `setup-plugin/` or `scripts/install/` that
  does none of these. libuv sets `CREATE_NO_WINDOW` only when no stdio is inherited (`src/win/process.c`, read
  2026-11-15), so an attached installer run keeps its console. Limit: the hook processes themselves are started by Claude
  Code, and whether IT hides them is not this repo's to set; the effect on a Windows screen was not seen when this landed.
  STATE HYGIENE (audit 2026-10-08 S9): a hook that writes per-session state sweeps its own prefix's files untouched for 7
  days, inside 50ms, at most once a day per dir and prefix (`hook-prelude-stop.mts` `sweepStale`, the docs-session sweep's pattern; a
  `.alfred-sweep-<prefix>` stamp gates it, since listing a 52,840-entry temp dir twice cost 78ms of every Stop) - the stop
  contract at each Stop (`guard-stop-*`, the `alfred-stop-held-*` chain markers, and its log capped to the newest 256KB
  past 1MB, `capLog`), the fresh-session hook when it writes an offer (`guard-fresh-*`), the read guard when it logs a
  range (`guard-read-*`) and the commit guard when it writes its
  trivial ledger (`<data root>/state/sessions/trivial-*`); a folder inside the project that resolves outside it (a link) is never stamped or swept - `sweepStale`, `sweepScoringFolders` and docs-session's untracked-record sweep all ask `hook-prelude-stop.mts leavesProject`.
  A block asks the user at Claude Code's own permission prompt and opens nothing by a chat yes (guards ask instead of block,
  2026-11-25; the paragraph before 'A MISSING HELPER'). The chat-yes openers are gone: no `DISCARD-ALLOW`,
  `CROSS-WRITE-ALLOW`, `GUARD-OFF-ALLOW` or `STAGED-SCAN-ALLOW` file, no typed path and no discard pick in an answered
  AskUserQuestion opens a block, and no hook reads them (the rm guard's typed discard word of 2026-11-27 is its own
  narrow rule, above); the user's Yes at the prompt opens that one call, asked each time. No hook reads a file an older
  release left under `<data root>/state/approvals/`, and none deletes it: delete it by hand if you like. The receipts that stay are PROOF, not consent -
  COMMIT-GATE and PUSH-GATE (the commit guard's own `readReceipt`: under 2h (`MAX_RECEIPT_AGE_MS`), written after the session began) and the dispatch
  guard's APPROVAL stamp - and where their block fires it asks. The stop contract's rotation read takes no receipt since swap 1: an exposure is consented when
  the session's hook-blocks ledger holds the secret guard's block row with `decision: 'ask'` (an older release wrote `mode: 'ask'`) and that call's `tool_use_id` (`askedExposure`; a forged row skips one rotation ask, nothing more).
  A HOOK-WRITTEN AUTO stamp carries `transcript-size: <bytes>` (the start hook's writer) and is live only
  when a whole typed row turning auto-run on (`typedAutoEvent`: the mode command's row or a `/mode-auto-run <request>` row, raw or tagged - a retired-flag row proves nothing, R5) of this
  session sits within 5MB either side of that offset, read by position (64KB first; 5ms on a 200MB transcript), AND no
  typed row of any session turns auto-run off after the newest such row (`typedAutoOffFrom`, the typed-row
  read from that row to the end, about 95ms on 200MB with the row at the start; FA-1: the model rewrote the stamp over an old on-row after the user's off line, the stop
  contract answered its own SHOW ask) - so a stamp more than 5MB of work away from
  its typed row is dead (the Skill route that could write one there left with the flags); a stamp missing the line, or over another session's row, is dead. A HAND-WRITTEN one
  (no `session:`) is live only when its quoted words (8 characters or more, case-insensitive) appear in a turn the user
  typed, or the user answered 'Start AUTO here' to an AskUserQuestion with auto-run off - never a Skill call alone - and
  no typed row turning auto-run off follows them (E1-1: a later typed match makes it live again) (125ms on 200MB;
  memoised per stamp mtime and transcript size).
  - `guard-protected-force-push.js` - blocks force-push to protected branches. It reads the command through
    `shell-writes.mts`'s `gitText` (below), so a push counts past a wrapper (`timeout 60`, `env A=1`, `nohup`), in an
    `if` / `for` body, `bash -c '...'`, a heredoc or here-string into a shell, `eval`, a script file and a git alias
    (`alias.pf = push --force`), each from the directory a leading `cd` moved it to; a computed name (`bash -c "$(...)"`,
    `source <(...)`, a loop variable) is out of model (2.1.6 seam review M3). It loads `shell-writes.mts` inside a try; where
    the file is absent it reads the raw text and asks only about a push that forces or deletes (`askUnread`). An option's
    value is never a refspec (`-o ci.skip`, `--repo x`), a `-d` inside a short cluster deletes (`-ud`), and a wildcard
    destination, `--all` or `--branches`, forced or under `--prune`, names every branch (audits 2026-10-08, 2026-12-25). The remote's DEFAULT branch is protected
    beside main / master / develop (a `--dry-run` sends nothing and passes) - read from `refs/remotes/<remote>/HEAD` (clone or `git remote set-head` sets it; no
    network), and only for a force or a delete, so an ordinary push spawns no git; no recorded remote HEAD, no default. The
    text says the push is the user's to decide and is run again after their next message, so the guard can ask them, never a
    way around. Audit 2026-10-30 HK-12 / HK-15: HEAD is the branch checked out when the
    push runs - each `git switch` / `checkout`, and a `git rebase <upstream> <branch>` of a protected branch, before it in the same checkout moves it (a path checkout moves nothing, a rebase that names a branch moves it for a push behind `&&`), so
    `git switch main && git push --force` blocks; a bare push takes the refspec its own `-c` or an earlier `git config`
    sets (`remote.<r>.push`, `remote.<r>.mirror`); and a forced `send-pack`, a `gh api` PATCH with force or a DELETE of a
    protected ref and `gh repo sync --force` of a protected or the default branch block too (`gitText` exposes
    `orderOf`, so a carried script's calls run where their carrier stands).
  - `guard-catastrophic-rm.js` (PreToolUse, the shell route) - a recursive `rm` of an unrecoverable target (a bare `.git` included, a `$VAR/.git` path not; and a
    literal `find <target> -delete` / `-exec rm` with no filter test before the action in its `-o` branch, or a piped `Get-ChildItem <target> | Remove-Item`
    with `-Recurse` on either side - 2.1.5 M1; read past any wrapper of shell-writes.mts's list, an `if` / `do` body, a subshell
    or group (`(cd d && rm -rf x)`, `{ ...; }`, `! rm`, whose parens `groupsAsCuts` reads as cuts), `bash -c`,
    a heredoc into a shell and `eval`; a member's script under `pnpm -r` too, whose `**` walk stops at 2,000 folders
    without a word; `xargs rm` fed a listing and `find -exec sh -c` stay out of model; a folder on the user's outside list and a workspace
    member are such a target as the project is, whole or `/*` only, never a delete inside one or a folder that only holds one. Both
    are read lazily, for a target the home, project and cwd anchors did not settle (`isOutsideFolder`), and on macOS and Linux a link
    named by itself is no match - it goes as a link, while `link/`, `link/*`, `link/.`, `link/x/..`, a piped listing of the link
    and a `find -L` / `-H` / `-follow` from it ask; on Windows the bare link asks too, since PowerShell 5.1 and Git Bash's `rm`
    can go through a junction. Its limits: a member with no install stamp, a folder that only holds members,
    `rm -rf "$(realpath <link>)"` and `rsync --delete` onto a link pass. The list is the variable, relative entries read
    against the hook's own folder as the outside guard reads them, and the `AllowWriteOutside` key, whole or `~` paths only, by
    real path, less what lies under the owning checkout. The outside guard's refusals of a link entry or a tracked file are not
    applied, since this only adds an ask. A member is `memberOf`'s answer (`hasMembers` first)), and
    EVERY git call in the command, read from its argv by `gitText` (the same wrappers, bodies, scripts and aliases as the
    force-push guard; only the six verbs that can lose work spawn git, and past `SCAN_LIMITS.gitJudged` the rest of a command reads
    as one whole-tree discard, so N `git add` calls cost no git and the count never lets a discard through - seam M3, m4;
    each call past the cap is also read by its own plan from its argv when that plan is a clean or a stash
    (one read per directory and kind, at most 16, past them an unread loss), and text the reader could not
    read (`unreadAt`) is a whole-tree discard where the shell runs - audit 2026-10-08;
    PowerShell's paths reach the reader with backslash and backtick swapped, and its rm targets with every backslash
    read as `/` - `.\`, `..\`): a
    path `checkout` / `restore` of the working tree / `reset --hard` / a forced `checkout` or `switch` only
    when the PATHSPEC it names is dirty (judged where git runs: cwd, a leading `cd`, `-C`; `status -z`, so
    a non-ASCII name reads as written; an untracked file counts only when the target tracks it, `-` being
    the previous branch; the words are read as git gets them, `guard-catastrophic-rm-path-words.mts` (B14-2, B14-3): a brace list,
    an array written out once, `$PWD` while no word before moves the shell, a `$` in single quotes as git's `?`, and the names
    `xargs` or `find` hands the call - what `echo` / `printf` print, a plain `git diff --name-only` / `git ls-files` asked of git
    itself, a `find`'s start points with its one `-name` - while any other feeder is the whole tree, and with no `--` only behind a
    lister of files, so `git branch | xargs git checkout` passes), `clean -f` by its own `-n` dry run (ignored files included), plus
    `stash drop` / `stash clear` by what they destroy; one block names every loss. A reflog expire, a prune and a `gc`
    are not read (complexity stage 1 B6, 0 fires in 442 sessions). A `merge` / `rebase` / `cherry-pick` / `revert` / `am --abort`
    earlier in the command, of an operation in progress in that repo, takes that operation's rows (staged-only or
    unmerged) out of a later discard's loss - its abort drops them first (audit 2026-10-10 C17, session 5e550006: 37
    merge rows blocked an approved abort-and-reset); a row the work tree also changes is still judged. PowerShell `Remove-Item -Recurse`
    counts, and so does `cmd /c rd /s` (`cmd /c` and Git Bash's `//c` read as a wrapper, `/s` as recursion). A target is
    read as the shell expands it where that is fixed - `${HOME:?}` / `${HOME:-x}` is `$HOME`, `$(pwd)` is `$PWD` - and a
    literal path is resolved and compared with the home directory, the project root and the cwd, or any folder holding the
    first two (audit 2026-10-20 H6: each spelling passed). A text nothing runs is no command (B14-5, B14-6, `guard-catastrophic-rm-spans.mts`):
    a comment; a search's pattern (a word of its own that is no option), a printed line or what `gh` sends only where every step is of
    a closed set (`SPAN_STEP_RE`, no group, substitution, brace list, `$'...'`, `$_` or redirect to a file, no pipe for the print); a
    commit message where no function or alias is defined, no `$_` or git editor is named and nothing behind it runs a text
    (`FEEDS_SHELL_RE`; with a loop or `&` before it, nothing anywhere); and for the marketplace gate
    the body of a heredoc printed to the screen or to a `.md`, `.txt` or `.csv` file outside `hooks`, `.husky` and `.git`, with only
    `cd`, `mkdir`, `echo` or a plain git, `gh`, `cat`, `ls` or `wc` step before it and no step behind it but the latter. A list of
    unmerged (`--diff-filter=U` with `--ours` / `--theirs`) or deleted files is read behind a writing git step too. A `claude plugin marketplace remove|rm` with no `--scope` - the binary by its path or inside `bash -c` too -
    is denied (2.1.7): the CLI then removes the
    declaration from every scope and uninstalls every plugin installed from it, in every project. The SQL `DROP` probe is gone (complexity stage 1 B13).
    Audit 2026-10-30 HK-08..HK-11: a recursive rm of `.git`'s contents (objects, refs, a `.git/*` glob) blocks while git's
    transient state (`rebase-merge`, `*.lock`, `MERGE_HEAD`) stays removable, and so do git's regenerable leftovers
    `refs/original`, one `worktrees/<name>` and `lfs/tmp` (final review FB, the lead's ruling; `modules/<path>` and `hooks`
    still block, the submodule denial naming `git submodule deinit -f` then `git rm`); each target resolves against the directory a
    leading `cd` moved the shell to and through `shellVars` (`$H` after `H=$HOME`, `$(echo ~)`, `%USERPROFILE%`); and a
    runtime's recursive delete (`shutil.rmtree`, `fs.rmSync` recursive, `File::Path` rmtree, `rimraf`,
    `[IO.Directory]::Delete` with `true`) of the home, project or cwd blocks - of a build folder it passes. A discard of uncommitted work or a stash
    asks the user (guards ask, 2026-11-25): no receipt and no answer to a question the model put opens it, and the
    reason says an Edit or Write revert of the same files is the same discard. Two discards run unasked
    (`discard-consent.mts`, a `HOOK_MODULES` module, the user's request of 2026-11-27), each only when the command holds that one
    discard or stash call read whole and never for a seat: the user's newest TYPED prompt is a bare imperative ('then drop',
    'yes, discard it' - an opener, the verb, at most an object word, nothing after) with no row queued, no newer turn, no refused call and no tool call after it but a plain `git stash list` / `show` or a tool that changes nothing in git (Read, Grep, Glob, ToolSearch, LSP - a Skill can fork and run git) - the judged call's own row excepted - and in the
    model's text since the typed prompt before it, and after its last other call, each lost row (`stash@{N}` exactly, a file by its full path) is named on
    a line beside a discard verb with no keep and no negation; or every line the discard loses was added, and every line it
    puts back was taken out, by this session's own Edit, MultiEdit or Write - counted, net, each with a result that is no
    error, a Write only when it created the file - at most 5 files and 40 lines (a tracked file changed in the tree with
    nothing staged, `git diff HEAD`; a stash with no untracked part whose index equals its base or its tree, `git stash
    show -p`; 32MB of transcript tail). A shell-made or seat-made line, a staged version, an added, deleted or renamed
    file, a loop word anywhere in the command (`for`, `foreach`, `while`, `xargs`, `-exec`, `-x` - a false ask on an echo's word is the safe side; `xargs` and `-exec` do not count where every name they hand over was read) and a missing transcript still ask (five reviews 2026-11-27; known limits: background work started before the proposal can still move the stash refs, and an own Edit of a line the user moved undoes the move).
  - `guard-read-whole-file.js` (PreToolUse `Read` + the shell route) - blocks whole-file dumps (also through the
    shell, any oversized file, a sweep over `.md` files). THRESHOLD is 400 lines, and the range cap and every shell span
    rule bind only above it (200 before the deep hooks review 2026-10-16, the user's ruling: 485 of 590 sized blocks in
    two weeks hit 200-400-line files, and after a block the model read about 80% of the file anyway, one request later). A shell loop is a sweep only when a `cat` in its body
    reads the loop VARIABLE and a gated extension names what it walks, judged with quoted spans blanked (I4: a
    `cat` inside an `echo "..."` payload was denied). An unexpanded `$VAR` target is not judged; a `cat` glob
    operand is sized by what it expands to (segment by segment, at most 2,000 entries) and passes while its files
    together stay within THRESHOLD lines and BIG_BYTES, and a loop, `find -exec cat` or `xargs cat` whose next stage is
    `wc` is a count (audit 2026-10-20 C28: a two-file glob and a `| wc -l` were denied as sweeps); a
    `cd` moves the folder the names after it are read in (a subshell's ends with it, `popd` returns), and a relative name is tried there before the project; a runtime script (`node -e`, `python3 -c`, one fed through a heredoc or here-string)
    is not read - complexity stage 1 A5 removed the print analyser that judged what it PRINTS (2.1.6 K2), whose one real
    fire was a print the host caps at 30,000 characters of Bash output. A heredoc body is its program's script only when that program takes its script from stdin
    (`stdinIsScript`; the secret guard's copy left with its shell judging in swap 1): each option word is read
    the way that interpreter's own parser reads it (a `STDIN_FLAGS` row for the shells, node, python, ruby, perl and
    php), so a script file named, or a script handed as `-c` / `-e` / `-m` / php's `-r`, makes the body input data;
    an option's value, bundled or the next word, is never a script file (`bash -euo pipefail`, `--rcfile x`, `node
    --max-old-space-size 4096`, `python3 -Q new`, `perl -Mstrict -we`); an option the table does not know takes the
    next word as its value, and a script option with no script word after it leaves the body the script; a runtime's
    `-` (and php's `--`) is stdin with the script's argv after it, while a shell's `-` or `--` only ends its options; a
    program with no row (deno, bun, pwsh) always runs its body. A shell body is then judged as commands, like `-c`; a
    runtime body is not read. A verb that prints a whole file under another name is size-gated like `cat` (nl, tac,
    sort, base64, xxd, `dd if=`, a copy onto `/dev/stdout`, curl `file://`, vim's print, `look ''`, an identity sed /
    awk / `perl -p`, grep with an empty pattern, a read loop echoing every line); a bounded run, or one into a file, is
    not - and a group or subshell redirected to a file copies (U25: `{ echo a; cat big.html; } > out.txt` was cut at its
    own `;`; a terminal device or `>&2` still prints). A verb, `;` or `|` inside a quoted string is
    text (`grep -c 'cat -n' f` runs no cat), unless a shell runs the string (a shell's `-c`, `eval`, `watch`, a stage piped
    into `sh`), and pairing stops trusting quotes after a comment's apostrophe; `echo "$(cat f)"` prints what its
    substitution read, an assignment of one does not.
    Heredoc spans come from `heredocsOf` in this guard and the secret guard alike, so every opener spelling it accepts
    (`<<\EOT`, `<<-'EOT'`, `<< 'EOT'`) is judged the same (seam M1; a table test runs each spelling through both), a shell
    here-string is read as its inline flag, a `pwsh` body is judged, and an unquoted heredoc's `$(...)`
    is a command (m2, m5). Quotes, comments and heredocs come from ONE pass, `lexShell` (the eighth R015 review,
    2026-11-05: three scanners - heredocsOf, blankComments, quotedSpans - each read quoting its own way, and each place
    one disagreed with bash hid a `git push` from every guard). Its context stack (the top, `$( )`, a backtick, `${ }`,
    arithmetic) gives each its own quote state, open `(` count and open `case` count: a `<<` in quotes, a comment, `${ }`
    or arithmetic opens no heredoc, and a body starts after the first unquoted newline past its opener; a backtick inside
    double quotes runs; a `#` after a substitution's `)` is word text, after a subshell's `)` a comment; a `case` arm's
    `)` closes no `$(` and `esac` closes it wherever it stands (the parser counts `case` per context too); `$'...'`
    honours its escapes (`ansiQuoteAt`). The ninth review (2026-11-05) made the lexer the one authority for where an
    expansion ends: a `$((` / `((` is decided lazily, as bash does - arithmetic when its inner group closes right before a
    `)`, else read again as a substitution holding a subshell, each open once and past a re-read budget of 4x the text
    every later one a substitution; `regions` hands the parser each `${ }`, arithmetic and `$[ ]` region, read as one
    word part that still opens the `$( )` and backticks inside it; a backtick ends at its first unescaped backtick in any
    quote state (bash); a heredoc delimiter is any shell word (`END-X`, `E"O"F`). Check a new reading against the shells
    before a review: run each shape in bash 3.2, bash 5 and zsh with a fake `git` on PATH that only logs its first word,
    and compare what ran with what `gitText` reads (an opaque call counts as a push, as the gate takes it). bash 3.2 ending a
    heredoc inside `$( )` at the `)` is out of model: bash 5 and zsh read on to the terminator, and matching 3.2 would leave a
    commit message holding `a)` unread. The tenth review: a backtick and a `$((` read as a substitution are STRINGS
    first in every shell (`stringEnd`, bash's parse_matched_pair), so a heredoc opened in one ends with it; one opened in a
    `$( )` that closes on its line has no body in zsh and bash 3.2 but takes the next lines in bash 5 - read as no body,
    and unread. A delimiter holding `${E}`, `$(x)` or a backtick is lexed in place. Past the re-read budget, a string
    frame closing where bash would not, or nesting past `MAX_NEST` (skipped to the lexer's close), the text is unread
    (`doubt`), never guessed. So is a quote at an arithmetic scan's own level whose text holds a paren, a backtick, a
    backslash, a line or an expansion, or never closes: zsh scans `$((` and `((` as a double-quoted string, where a
    quote is a character, and the two shells end the scan apart - and a `$[` holding a separator or never closed, which
    dash (`sh` on Debian and Ubuntu) reads as text. What `echo`, `printf` or a `cat` of a heredoc prints is
    carried wherever it reaches a shell: a group or subshell piped in (a group after `then`, `do` or `time` too),
    `/dev/stdin`, `<( )`, a word of `-c` or `eval` with each substitution replaced by what it prints (split into words
    when unquoted, as the shell splits it), `env -S` (with a backslash-newline also kept as the line break BSD env keeps),
    busybox. echo and printf print their parser words with each print substitution's output in place (else kept whole;
    prints nested past 8 deep, or inside a parameter expansion, are unread), and a heredoc whose line a carried script ends has no body, so the script
    joined after it is never read as one. An unquoted heredoc body that leaves a substitution open is unread: dash
    parses it on past the terminator line. Lexer and parser stay linear in the text: `dequote` takes a word's substitutions from its parse's
    lex (`allSubs`) and never lexes again (a test holds 800,000 characters of `case `, 400,000 of `$((1)` and a 48,000-
    character nest under 8 s). `trap`'s action is a carried script like `eval`'s. A `case` arm's pattern - from `case WORD in` or `;;` to its `)`, a
    leading `(` included - is no command (`parseShell`, 2026-11-24): `[/])` had read as a script run by its path, so a
    sourced `nvm.sh` was unread and the rm guard blocked `source ~/.nvm/nvm.sh` in every dirty checkout, and `git)` read
    as a git call; a `$( )` inside a pattern still runs (`tests/shell-writes-case.test.mts`). TWO budgets, both counts of work and never time: this guard's own judging budget below, and the scan
    budget of `hook-prelude-constants.mts` `SCAN_LIMITS` (8MB of text, 3 script levels, 48 judged git calls) that the shared reader spends.
    Judging scales linearly with the command inside one budget of WORK, never time, so a command gets the same verdict
    on any machine: each judging step charges the characters it reads, the thresholds at the top of each guard
    (`JUDGE_MAX_WORK`, 20x the costliest of 54,503 recorded commands; the secret guard's own budget and depth cap left
    with its shell judging in swap 1). A test holds each 40,000-character pathological shape to linear work, and a
    command past the work budget is blocked - never let
    through; nothing stops reading silently at a count; a shell heredoc nested past three levels is out of budget and
    blocks (audit 2026-10-08: five `bash <<EOF` levels passed). The audit 2026-10-08 route fixes: a pipe into a filter
    exempts a segment only when the filter bounds it - an identity filter (`grep ""`, `awk 1`, wholeFiles' rules) or a
    `head` / `tail` or PowerShell `Select-Object -First` / `-Last` / `-Skip` past THRESHOLD lets the print through - and a
    literal span on the file (`head -n 9999`, `sed -n 1,99999p`, `tail -n +2`, PowerShell's `Get-Content -TotalCount` /
    `-Tail`, a row of the range cap like a head or tail span - hooks audit 2026-11-29 B7-RG1) is a dump when it prints
    past THRESHOLD lines and more than half the file; a glob of any
    sweep extension (`cat skills/*/SKILL.md`) and a listing substitution (`cat $(find ...)`) are sweeps (one `find` for one
    literal name in known plain folders is sized instead); any other
    extension printed whole to the terminal past BIG_BYTES is blocked, as the Read half blocks it (route gap S2), unless a
    program reads the output (`| jq`). On the Read half a rendered image (PNG, JPEG, GIF, WebP - its pixels, at most 4,784
    visual tokens, are sent, never its bytes: platform.claude.com/docs/en/build-with-claude/vision) and a PDF Read naming
    `pages` pass the size test, extensions match in any case, and the 60% range cap is a per-session log of ranges
    appended before each verdict and replayed in order, keyed by real path, so parallel Reads cannot each pass it.
    The main session's compaction restarts its count (`markRangesCompacted`, called by the fresh-session start hook).
    Audit 2026-10-10 C11: a row counts only for its own actor (the main session, or a seat by `agent_id`) and file
    version (mtime and line count); the cap does not bind `code-quality-analyzer` (bare or `alfred-code:`, by the payload's
    `agent_type` beside an `agent_id` - audit 2026-10-14 HK16, the user's ruling: its 85 runs made 143 of a week's 277
    range-cap blocks, the verifiers 9), whose size and sweep gates still do; the shell's literal spans (`sed -n a,bp`, `head`, `tail`, `awk 'NR>=a && NR<=b'`)
    printed to the terminal are rows on the same log; a file the working tree ADDS completes past the cap, and a
    changed one's denial names `git diff HEAD -- <file>`; a range of 40 lines or fewer passes the cap whatever share of the file it is (`SMALL_RANGE_LINES`, session audit B9, 2026-11-27; it is still logged), and a Read of a harness file (`<config dir>/projects/<project>/<session>/tool-results/<file>` or `<tmp>/claude-<uid>/<project>/<session>/tasks/<id>.output`, judged on the real path) passes whole (`isHarnessFile`); an inverted grep (`grep -v`, or a pipe into one) prints the
    file minus its matches and is judged like `cat`; a loop whose `cat` reads its variable over literal paths or a
    one-folder glob is sized per file (no sweep while all of them print at most THRESHOLD lines and BIG_BYTES); a
    relative target with no file at any anchor prints nothing, after a `cd` the guard cannot follow too (it failed
    CLOSED there until complexity stage 1 A5, and never fired); a
    `.md` under the docs root's `work/plans/` (or the pre-2.8.0 `plans/`) reads whole, and so does one under `<data root>/state/sessions/scoring/` - the output scoring's draft, the grader's mandated input (`guard-read-write.test.mts`); a markup template's denial names `grep -n`, never the symbol
    overview; and the convention-rule notice reads no `>` inside quotes and no write target outside the project. Audit
    2026-10-20 H7: a `find <dirs> -name <one literal name> -exec cat` (or `| xargs cat`) is a sweep of whatever files that
    name matches - a bounded walk from the find's start points (`NAMED_FIND_CAP`, 20,000 entries) sizes each match, and
    one over THRESHOLD lines (a gated extension) or BIG_BYTES (any other) blocks as `named-find-dump`; a name with a glob
    character stays the sweep rule's. Audit 2026-10-30 HK-19: `wholeFiles` reads `shell-writes.mts` `PRINT_VERBS` (held in `shell-writes-constants.mts`), so
    `shuf` and the table's other verbs are sized like `cat`; `git show <rev>:<path>` / `:<path>` is sized from the blob
    (`cat-file`, no filter), and a diff naming paths sizes each file it ADDS (a print of a copy's destination was sized
    as its source until complexity stage 1 A5). RU-03: the two Angular rows of the convention notice cover every glob of
    `angular-conventions.md` and `angular-styling-conventions.md`.
    Every denial on a source file names the navigation line of the session-start tool order and the LSP
    `documentSymbol` / `goToDefinition` / `findReferences` calls (a size denial on another extension and a tree it
    never indexes name grep instead - a file outside `CLAUDE_PROJECT_DIR` among them, and a range-cap denial states how many
    of the file's lines the cap still leaves; audit 2026-10-11 SD16, 5e550007). Its convention-rule announcement
    names only a rule in the project's own `.claude/rules` - a plugin-launched hook's sibling `rules/` is
    the whole catalog (it named `winforms-conventions.md` to a project without it, the 2026-09-26 pilot); with no rules
    directory anywhere it cannot tell and names the rule (a recorded choice, pinned in `guard-read-write.test.mts`); a
    target is resolved where the shell stands after a `cd` (`cd /tmp && cat > x.ts` names no rule - audit 2026-10-10).
  - `guard-secret-value.js` (PostToolUse and PostToolUseFailure on `Bash` - THE OUTPUT MASKER, below; PreToolUse `Read` + `Grep` + the shell route + a filesystem server's `read_text_file` /
    `read_file` / `read_media_file` / `read_multiple_files` under any registration name, whose `path` (a `head` judged as
    a window from line 1) or `paths` take the Read judgement - the user's own server returned a `.env` unjudged, audit
    2026-10-30 HK-26; `read_media_file` returns any file as base64, E-batch O2; and the same server's `copy_file` / `move_file`
    (batch 74), whose `source` is judged as the shell `cp` / `mv` operand is by `fsCarry` - the store, a key file, or a folder
    holding the store is refused, with no shell-writes.mts needed; the same server's `edit_file` (a failed edit's error and a
    `dryRun`'s diff quote the file's lines) and `ReadMcpResourceTool` (a `file://` resource template reads any file), T4b: the
    `path`, or the path `fileURLToPath(new URL(uri))` gives for a `file:` uri, takes the Read judgement; another scheme passes,
    and a `file:` uri that names no path (a parse error, a bad percent escape, off Windows a host) is refused with a reason of its own (it names no absolute local path), so a throw never reads as 'no file' - one more node start on those calls only;
    the browser `browser_file_upload` route of audit 2026-10-14 PL3 went in complexity stage 1, A1: it never fired, and
    no browser server ships) - credentials are read for PRESENCE, never
    value. Judged by file CONTENT (a JSON, dotenv, INI - `~/.aws/credentials`, `~/.pypirc`, a `[section]` file,
    `~/.npmrc` - netrc or URL-per-line (`~/.git-credentials`) file holding a `secret_key_pattern` key with a live
    value; a key that names a key, `signingkey` or `publicKeyToken`, holds none, nor does a field named exactly `key` unless
    its value is credential-shaped (a Confluence `space.key` of `SD`, a Jira `customfield_10010` - 2.1.7), and neither does a file path, a switch
    or a template reference). A mode word - exactly `token`, `oauth` or `optional-token`, case-sensitive (`MODE_WORDS`) -
    says how a server authenticates, never a credential, under any key (SG1 D1: a companion catalog's `auth` field was
    refused). A `Bearer <token>` under ANY key is judged by its token alone, read with RFC 6750 section 2.1's b64token
    grammar (`[A-Za-z0-9-._~+/]+=*`): a known shape, or a credential-like token with no sample tell, is a credential and
    the view masks only the token (`EMBEDDED_BEARER`; the space in the value had excused the whole value as a sample).
    The 2.1.6 concerns round read every other format a credential ships in, the same way:
    YAML by indentation (a kubeconfig, gh's `hosts.yml`, a Kubernetes Secret's data, a compose environment list,
    bundler's host keys), XML (maven's `settings.xml`, a NuGet.Config's key/value pair, a web.config connection
    string, a publish profile), HCL (only a quoted value - `var.x` is an expression), properties and the `.cnf` /
    `.conf` / `.toml` spellings (a `.conf`'s `key value`), `.pgpass` and `.htpasswd` by position, yarn v1's
    space pairs, a JSON credential keyed by its host (composer's `auth.json`), a private key file (PEM, OpenSSH,
    PuTTY, GnuPG), a token file and a binary key store (`.p12`, `.jks`, `.kdbx`), judged by its kind; a file's key
    also reads `pass`, `client-key-data` and a camelCase `userPass` / `userPWD`, which a variable name does not.
    The redacted view and the masker's line pass mask what the reader judged, where it stands; a stream with no header
    naming the file (`git show <rev>:<path>`) reads the generic pairs only, never an HCL attribute. A file past 512KB
    (`MAX_BYTES`) is judged by its first 512KB - a JSON cut there by its `"key": "value"` pairs - on every route, the
    Grep walk included, and a Read naming `offset` / `limit` by the lines it asks for (64KB chunks, up to 64MB in; audit
    2026-10-30 HK-07: a 600KB dotenv and a 910KB `terraform.tfstate` passed whole); a credential past the head of a file
    printed whole is a stated ceiling, and `--redacted` of one is a note naming `--presence`. A UTF-16 file
    (either byte order) is judged by its decoded content. A `.json` / `.jsonc` the strict parser rejects (SG1-F2, 3.12:
    JSONC's `//` and `/* */` comments, a trailing comma, a truncated file) is read leniently (`jsonDoc`: `stripJsonc`
    drops comments and trailing commas outside strings), else by its `"key": "value"` pairs (`jsonPairs`), on every
    route that judges content - `secretIn` (Read, Grep, the MCP reads), the masker's `valuesOf`, `--presence` and
    `--redacted` (a lenient file's view is re-emitted from its parse, without its comments); `.json5` and VS Code's
    `.code-workspace` take the same path (the review of the fix, I2). In a file the lenient read parses, a commented-out
    pair is no pair, as a dotenv comment is none; in one it cannot parse, the pairs are read over the raw text, a
    commented pair included (the stricter side). A known shape in a comment is still masked by the line pass.
    THE SHELL ROUTE (swap 1 of the complexity audit, Task 2, 2026-11-11): nothing is judged by what a command MIGHT
    print and nothing is rewritten - no `updatedInput` is ever written, and the dump, env, variable, git-probe,
    walk-probe, feeder, engine and runtime-code judges left with the rewrite (about 3,000 lines of the guard). Above
    THE FLOOR - Claude Code `2.1.322` (`MASKER_FLOOR`; the client's version is the transcript's newest `version` row,
    `hook-prelude-transcript.mts transcriptField`, compared numerically per part; no transcript, no version row, a torn last row
    or a suffixed version is no version) - a foreground Bash call runs as written and THE OUTPUT MASKER below covers
    what it printed. Before the run the route keeps, in order: (1) the literal check; (2) THE STORE CHECK (below);
    (3) where no masker runs, THE DENY-ON-NAME CORE (`coreMode`: a Cursor payload - first, so no transcript is read -
    PowerShell, Monitor, a background Bash, a client under the floor or naming no version): a command whose words name
    a file holding a credential, the store under either name, the key file or an engine is refused whatever its verb
    - `ls -la .env` and `cp .env.example .env` too, ruling 3's stated cost - except the guard's own `--presence` /
    `--redacted` / `--redacted-env` / `--with-sensitive` calls, the routes every refusal prints; (4) above the floor,
    THREE DENIES for prints no mask can cover, each naming `--presence`: a COMPARISON naming a credential file (`diff`,
    `sdiff`, `cmp`, `git diff --no-index` - it exits non-zero when its files differ, and a failed call's output takes
    no replacement), an ENCODER over one (`base64`, `xxd`, `od`, `hexdump`, `rev`, `fold` - its own operand, its `<`
    redirect or an earlier stage of its own pipeline; exact-text masking cannot match what it prints), checked before
    the third so `base64 .env && make` is told the encoder rule, and a print that is NOT ALONE (a `PRINT_VERBS` entry
    naming one beside another file operand, or with a step after its pipeline in the same list: `cat .env && npm
    test`). A step before the read, a filter piped after it and a wrapper (`sudo cat .env`) change nothing. The words
    are `shell-writes.mts commandWords` (in `shell-writes-rules.mts`) entries read once (`shellEntries`, no script file read) - the command's own
    and those of each inline script a SHELL carries (`carriedScripts`, one level: `bash -c`, a heredoc or
    here-string into a shell, `eval`, behind a wrapper; a runtime's `node -e` is never read); `namedBy` resolves
    each entry's own argv words, an option's `=value` side, a `rev:path` word's path (`git show HEAD:.env`), the
    word as the shared reader expands it (a name the command assigned a literal) and its `<` redirect targets -
    64 words per command - at
    the default anchors and where an earlier `cd` / `pushd` of the command leaves (`anchorAt`; a cd it cannot follow
    leaves the judgement where it was). STATED CEILINGS: a filter read before another step (`grep K .env && false`)
    is no print verb, so its failed output is only observed (the masker's `exposure` row); in core mode an inline
    script and the environment pass raw (`node -e` reading a credential file, `env`, `echo $TOKEN`); a 65th word is
    not read; the guard's path held in a variable (`node "$G" --presence .env`) is refused in core mode, the denial
    printing the absolute form. A deny's block row names its branch (`core`, `compare`, `encode`, `alone`,
    `store-carry`) and a basename, never a value. The stream mode left with the rewrite: an unknown `--` mode prints
    the usage line and exits 2. The
    Read tool and a credential literal stay blocked - but a FETCH of a short-lived link passes the literal check (the
    user's ruling 2026-10-14, after a Jira image download's `?token=<JWT>` was refused in every session): a token in a
    link's query whose link states an hour or less (`hook-prelude-links.mts` `shortLivedLinks` - a JWT's `exp`, and `exp - iat`
    when it has one; S3's `X-Amz-Expires` beside an `AKIA`/`ASIA` credential and a signature), when every step naming it
    is a fetch (curl, wget, xh, httpie, `Invoke-WebRequest` / `-RestMethod`) whose first URL carries it and no other shape
    is left once it is blanked (`withoutShortLived`). A header, a lifeless or longer token, a write, an assignment and a
    post to another host keep the block; each pass writes one `short-lived-link` probe row (host, seconds, kind, key -
    never the token). The JWT is decoded, never verified: a forged short `exp` buys a forger nothing.
    THE OUTPUT MASKER (swap 1 of the complexity audit, 2026-11-11; its own `@PostToolUse:Bash` and
    `@PostToolUseFailure:Bash` rows, each a process of its own): what a Bash command PRINTED goes back to the model with
    every credential value this run can name shown as `<set (N chars)>` - `hookSpecificOutput.updatedToolOutput`, the
    measured shape `{ ...tool_response, stdout, stderr }`, answered only when something was masked, `stderr` ending in one
    note line naming the count and `--presence`. The values are read AFTER the run (`collectValues`) from four sources:
    (1) the existing files the command's text names - `pathFragments`, the raw text split on blanks, quotes and
    `=:;|&<>(),`, at most 200 fragments, an observation of names and never a parse - tried at the cwd, the project, each
    directory the command names and each directory a `cd` / `pushd` of it leaves (`shell-writes.mts anchorAt`, in `shell-writes-anchor.mts`): every
    value of a dotenv or a store, every string under an `env` or `headers` object of `.mcp.json`, `.claude/settings*.json`
    and the account `settings.json`, and any other file's credential verdicts (`valuesOf`, the redacted view's judgement
    with a recording mask; a file `secretIn` calls no credential file gives nothing); (2) `WELL_KNOWN` - the home
    credential files, the account settings and credentials, the project's root `.env*`, `.mcp.json` and settings files -
    credential verdicts only; (3) the stores (`denyStores`) and the key file at the project, the cwd, their data roots,
    the home and the account dir, every value of a dotenv or a named file, but of the data-root store only the values A3 below
    names; (4) variables named like a credential. A value under 6 characters
    (`OUTPUT_MASK_MIN`; a store value under a credential-named key keeps 2 characters or more), a placeholder and - outside a store - a sample are
    not masked, and a value is masked only as a whole token, never inside a word (card item 4, 2026-11-23: a 5- and a
    12-character value were masked inside a field name and an issue key, and the letters around the mask gave them away;
    the `--with-sensitive` run keeps `MASK_MIN`, 4); each value is matched in its literal and
    its JSON-escaped spelling, longest first (`maskText`), and then the shape pass (`lineRedactor`, one form since Task 2: a line
    the reader leaves alone is retried past a `path:N:` prefix) reads each line, so a credential file a walk reached and nobody named is masked past its `path:N:`
    prefix. A DOTENV IS `sensitive` BY NAME since this swap (ruling 14: `.env` and `.env.*`, never a `.example` /
    `.sample` / `.template` / `.dist` name): the masker shows every value of one a command names, a Read of one
    is blocked and `--redacted` of one masks every live value, whatever its keys; a diff
    of one and a walk's line out of one take the store's rule. EXACT TEXT ONLY: an encoded, split or reversed print is not
    caught - leak protection, never a wall. Past `MASK_BUDGET_MS` (5 s from process start) `stdout` becomes `The command
    ran. Check the files it changed before you run it again. output withheld: the masker ran out of time` and `stderr`
    empty (`mask-withheld`). The budget is a HARD limit: the value read and the line pass run under a `vm` time limit,
    which stops a loop or one regex call where it stands, since a hook killed at its 10 s leaves the output as printed.
    A printed private key block is read over the whole text and counts as one value (bare or prefixed, whole, cut or on
    one line), and its lines are hidden by their runs of key text, whatever stands around them. A numbered name is judged
    as the name without its number (`DB_PASSWORD_4`, `Smtp:Password:1`); a number glued to `auth` stays (`oauth2`).
    UNDER THE NODE FLOOR the entry itself answers a PostToolUse call, and one it cannot read, with a withheld text and
    exit 0; every other call fails with the floor line (`onFailure: "block"` blocks PreToolUse). A throw while it reads or masks gives `output withheld: the masker
    failed` and one `mask-error` row naming the error's class (hooks audit 2026-11-19 B6-S1:
    a crash exited 1, and a failed PostToolUse hook left the output unmasked). NO PATTERN here may cost the square of a
    line's length (G2-16: a padded or dotted line of 30 to 60 KB took 8 to 50 s and lost an edit script's output, and a
    glob word with many stars took minutes): an unanchored pattern starts only where a match can start, a lazy part ends
    on a non-space, and nothing is capped, since a cap would skip; an image and empty output pass; a
    `tool_response` that is no object with string `stdout` and `stderr` passes with one `mask-shape` probe row; a run past
    `MASK_SLOW_MS` (1 s) writes one `mask-slow` row with its ms and the files read. A `mask` row carries the count, the
    sources (`named`, `well-known`, `store`, `env`, `shape`), file basenames and ms - never a value (`ledgerRow`,
    which carries the actor, the call id and `host: 'cursor'` on a Cursor payload). STATED
    CEILINGS: a FAILED call is only observed - PostToolUseFailure takes no replacement output - so its `error` text is
    read with the credential-verdict values and a find writes one `exposure` probe row (up to 8 key names, a count, file
    basenames); a CURSOR payload (`postToolUse`, `eventIs` folding the first letter; tool `Bash` or `Shell`) is observed
    the same way, never answered, since Cursor replaces output for MCP tools alone - NOT RUN live. With the masker in,
    the carried-script judge left too: a script FILE a shell runs (`bash run.sh` holding `cat .env`) runs as written and
    its output is masked.
    The read and rm guards cut a command at a subshell's or group's parens too (`groupsAsCuts`, seam delta 1), and the read guard
    judges a here-string into a runtime (`python3 - <<<`, `deno run - <<<`) as a heredoc body, `pwsh -Command "Get-Content f"` included (delta 3).
    The secret guard tries a path AS WRITTEN before it reads it as a shell word (`resolveFile`, the store check's operands, the Grep
    folder lookup; hooks audit 2026-11-29 B8-RG1): a file tool's path is read by no shell, and under a folder whose name held `[`,
    a brace list, a `$` or two quotes every Read, Grep and filesystem-server read of a credential file passed, and so did a tree
    copy of the project.
    A connection-string / URL password and a PEM
    private key count as credentials whatever the key. `--presence <file> [KEY ...]` is the sanctioned
    one-key read (a KEY spelled `A.B.C`, `A:B:C` or `A__B__C` reads a nested JSON key; with no KEY it lists at
    most 200 string leaves plus a count, a credential-shaped key name masked); the guard ships only
    in the plugin, so every denial and view names it by its absolute path. A Read of a credential file is the HOST'S ask (`askOrDeny`, swap 1 ruling 5): `permissionDecision: 'ask'` with the file, the key and 'Allowing it puts the value in this transcript permanently', ONE block row per call, which says `decision: 'ask'` where the Read is asked (the stop contract's rotation consent; a route deny of the same Read, the default, says `deny`), where `canAsk` says a person can answer (`hook-prelude.mts`); refused with the same reason where nobody can (`dontAsk`, `bypassPermissions`, print mode, `ALFRED_CODE_UNATTENDED=1`, a Cursor payload, `ALFRED_CODE_GUARD_ASK=0`). Since 2026-11-25 every other block of this guard asks the same way (the credential literal, the store named or copied, a Grep or an MCP read of the store, the shell route's refusals), and denies where nobody can answer. No receipt opens anything. No rewrite
    row is written any more: the masker's `mask` row and the probe rows are the measurements the block rate skips
    (2.1.5 M17), each carrying the payload's `permissionMode` when it has one (audit 2026-10-10 C09: an auto-mode
    classifier gave one rewritten call no verdict and stalled it 80s); the dispatcher's `zsh-quote` row does too.
    THE PROJECT'S SENSITIVE DATA (the user's ruling of 2026-10-13: per project, model-blind): `<data root>/.secrets`
    (`.sensitive-data` before item 3, 2026-10-25: both names read for 2.x, `.secrets` first; a `.secrets` is the store only
    where its path, as written or real, ends in `<data root>/.secrets`, so a project's own one elsewhere - nektos/act's
    default `--secret-file` - is neither masked by name nor refused by mention, `isDataRootSecrets`; both names and the data root
    in any letter case, since a case-insensitive disk opens `.ALFRED/.SECRETS` too - final review 2026-10-25 C2), a dotenv the user fills by hand, in the checkout the call runs in, else its main worktree (`sensitiveFile`, layout-roots.mts
    `projectRootOf`; the root is always `.alfred` - an absolute `ALFRED_CODE_DATA_PATH`, a harness's scratch, is the one value kept). Its kind is `sensitive` by
    NAME: a Read and a Grep of its content block and `--redacted` of it masks every value, whatever its key (`DB_HOST` too).
    THE OUTPUT MASKER shows a plain store value (A3, the user's pick 'Mask secret-shaped values only', 2026-11-27, its key words widened
    to short secrets such as `ADMIN_CODE=4821` and `DB_LOGIN=hunter2`): a store value is masked only when `keyHidesValue` or a value shape
    holds. KEY: a part of the key, split on `_` `-` `.` and case changes, is one of `OUTPUT_CREDENTIAL_WORDS` (TOKEN, SECRET, KEY, APIKEY,
    PASSWORD, PASSWD, PASS, PWD, PIN, OTP, CODE, LOGIN, DSN, CREDENTIAL, CREDENTIALS, CRED, AUTH, CERT, PRIVATE, SIGNING, SALT, HASH, COOKIE,
    SESSION, PASSPHRASE; the controller's ruling added PASSPHRASE), a trailing S allowed (`TOKENS`, `PASSWORDS`). A word of 5 letters or more
    also starts or ends a part (`SECRETKEY`, `GITHUBTOKEN`), and KEY, PASS and PWD end a joined part (`MASTERKEY`, `DBPASS`, `ADMINPWD`) unless
    it is an ordinary word (`NOT_CREDENTIAL_WORDS`: `MONKEY`, `HOTKEY`, `PUBKEY`, `BYPASS`, ...); `KEYBOARD_LAYOUT` shows. LENGTH: a value of 4 characters or
    more is masked under any of those words; a value of 2 or 3 only under a strong one (`STRONG_CREDENTIAL_WORDS`: PASSWORD, PASSWD, PASS, PWD,
    PIN, OTP, SECRET, TOKEN, PASSPHRASE), since a weak word would mask every `src` or `30` in the output (`KEY_PREFIX=app`, `CODE_DIR=src`,
    `SESSION_TIMEOUT=30` show; `SMTP_PWD=x9`, `OTP=123` and `ADMIN_CODE=4821` are masked); a 1-character value never (`PIN=7` shows: it would
    hit every standalone `7`). SHAPE: `credentialLike`, a PEM key, or a password embedded in the value (a connection string; an embedded password
    from the store skips the 6-character floor like a keyed one). `ORG_SLUG=acme-app` and `KEYBOARD_LAYOUT=us` print as they are.
    The line-shape redactor skips a value of 1-3 characters and a type word (`typeWord`: `originKey: string,`; a capitalised name followed by `,`
    `;` `)` or `>` only with no digit and under 16 characters, or with 2 or more capital humps and no digit run past 3 - `ApiKey;`, `Uint8Array,`, `S3Client;` show, `Summer2024x;` and `Xy9fakefakefake;` are masked), and a store pair
    in a walk or a diff is judged by the same key and shape test (`storeValueMasked`); a line of the store that is no pair is still
    masked whole. The SessionStart note adds `Shown in output, not masked ...: <keys>` - names only - so the user can rename a key. The
    input guard's `SECRET_KEY_SOURCE` (lint holds it equal to `meta/environment.json`) is untouched: `OUTPUT_CREDENTIAL_WORDS` is the
    masker's alone. Accepted: a short secret under a key that names no credential prints (the spec's risk row). The default inside a
    `${POSTGRES_PASSWORD:-acme}` placeholder is its value and is masked, and a whitespace `password=x` pair in a
    store value is masked like the `;` form (deferred-findings wave 2026-11-28). The line pass
    reads a line out of the store - a walk's `<path>/.secrets:N:` (either name)
    prefix, `git grep`'s, a diff header naming it - by the same rule (audit
    2026-10-20 H3: a walk through the store and a diff of a tracked store printed every value raw).
    THE STORE CHECK (swap 1 ruling 6; `storeCarry` over the data table `STORE_CARRIERS`): the store stays model-blind
    on every host and version. A copy, move, link, archive or `git add` NAMING it - `cp`, `ditto`, `mv`, `ln`,
    `install`, `rsync`, `scp`, a creating `tar`, `zip`, `7z a`, `git add` - is refused, by what the operand resolves
    to (the store under either name, the key file) or by its text (`storeNameTests`), and a verb that takes a TREE
    whole (`-r` / `-R` / `-a` / `--recursive` / `--archive`, every creating tar and 7z, a forced `git add`) is refused
    on any folder above the store (the owner's tree ruling of 2026-10-16: `cp -R . x` and `rsync -a ./ x` copied it
    and passed) unless an `--exclude` value or a word of zip's `-x` list names the data root or the store - an
    exclusion lifts the tree rule alone, never a direct naming. A glob exclusion (`--exclude '.*'`) is not read and
    is refused; a destination (the last operand, or `-t`'s value) and an extract carry nothing; an operand is tried
    as written and as the shared reader expands it, and a symlink is taken by its real path. A copy of the key file
    gets its own message, naming the file and `--presence`.
    A READ passes above the floor - `cat`, `grep`, even a `source` - since the masker shows every store value of 4+
    characters as `<set (N chars)>`; in core mode the deny-on-name core refuses it. `mv`, `ln` and `install` are judged
    by direct naming only, and `git -C x add` / `tar -C x -c` are not read (the honest-command rule). SG1's feeder
    rule, find judge, runtime-mention rule, look list and text-position readers left with the shell judging.
    The run that USES the values:
    `node <guard> --with-sensitive -- "<command line>"` puts them in that command's environment (the file wins over an
    inherited value - the run asked for the project's) and prints each value of 4+ characters as `<KEY>` in its stdout and
    stderr, line-buffered - its EXACT text only: an encoded, split or reversed print is not caught, so it is leak protection
    against accidents, never a wall against a deliberate read (the session-start line says so and forbids the transform); the exit code is the command's. SessionStart (its own manifest row, silent with no store, an
    empty or an unparseable one) says the KEYS and that command line, plus a warning when `git check-ignore` exits 1 (not
    ignored, or tracked). No server gets a value: the stack ships none since 2.10.1 (the browser and mobile launchers that read the store
    left with them, and the line's 'type a KEY name in the browser' sentence after them - audit 2026-10-30 HK-20); the installer reads the store through `data-root.mts` (the old credentials' clash check) and the guard
    through its own parser, `guard-sensitive-data.test.mts` holding both to one fixture.
    THE KEY FILE (SG1 D2): a companion plugin's `.mcps-secrets` (`KEY_FILE`) is `sensitive` by name - every value a
    credential - so a Read and a Grep of it are judged like the store's, the masker shows its credential verdicts (card item 4: its slugs, hosts and org names stay readable), the store
    check refuses a copy of it and the core a command naming it (`isStoreName`); `--presence` alone reads it
    (`--with-sensitive` reads only the data-root store). THE ENGINES (`ENGINE_NAMES`: `secrets-run`, `secret-chain`):
    the refusal of a run, a move or a feed of one left with the shell judging (swap 1 ruling 1) - above the floor a
    run of one is a command like any other and its output is masked; in core mode a command naming one, the word or
    the word plus `.js` resolving to a file, is refused.
  - `guard-data-class.js` (PreToolUse `Read`, `WebSearch|WebFetch` and the query-shaped MCP names; 2026-11-21) - keeps client data and
    project code inside the machine. It asks before a Read of a data dump (its name, more than 100 KB untracked, or 20 personal-data
    values in the first 512 KB) or of an untracked business document, and before an outside query that carries a tracked path, a name the
    project declares or code lines, with the tokens to remove. Where nobody can answer it denies, with no word of the list. The project's
    `.alfred/.sensitive-paths` holds a glob or a folder a line; a `!` before a path or a glob clears it (`!hr/**`, and `!hr/` clears what is under `hr/`; as in git, a `!` folder never clears a part of a wider listed one). A git search past 4 s passes the query and writes
    one `egress-unjudged` row. Not judged, on record: a shell read, a Grep (`docs/data-class-guard-evidence.md` has the counts).
  - `guard-unapproved-dispatch.js` (PreToolUse `Task|Agent|SendMessage`, `SubagentStart`, `SubagentStop`) - blocks an `*-implementer` dispatch (bare or
    `alfred-code:`-prefixed; a foreign plugin's is not the flow's seat) without its plan's gate file (written on explicit approval or an AUTO waiver) -
    PER PLAN since 2.8.0 (spec Part 4, the user's ruling of 2026-10-20: two sessions on two plans shared one stamp): the brief
    names its plan on a `plan: <plan id>` line (`layout-plans.mts planIdOf`: a path or `.md` name reduced to its basename, an
    invalid id denied as `implementer-bad-plan-id`), and only `<data root>/state/approvals/<plan id>/APPROVAL`
    (`approvalPath`) passes it, or a live root `AUTO` (auto-mode's, a solve flow's typed waiver); a root `APPROVED` passes
    only a brief with no `plan:` line - a pre-2.8.0 skill copy's, for the 2.x line. The generic rule, the timeout-write
    deny, `history.js stamps` and the compaction state read every plan stamp (`approvalStamps`), listed as `<plan id>/APPROVAL`;
    blocks a generic `general-purpose`/`claude` dispatch while that stamp is live (stamps older than 8h
    or the session are absent), and blocks an `Explore`/generic dispatch asking a SYMBOL question ('reference to' /
    'usages of' count only before a code identifier - backticked, CamelCase, `name(`, `A.B` / `A::B` - never a
    kebab-case or file-shaped token, and 'where is X defined' / 'what type' need one too: I5, a text sweep for a skill name was the week's one block;
    so do the caller and definition shapes - 'who calls', 'call sites of', 'definition of', 'implementations of',
    'subclasses of', 'find the class' - which also take a backticked or capitalised name, a lowercase word being prose;
    audit 2026-10-08). An
    `Explore` / `Plan` brief gets the untrusted-content sentence appended (`updatedInput`, never a deny). An asked dispatch carries the same `updatedInput` the allowed path writes (`changedInput`, one function for both exits; `askOrBlock` takes it as `opts.updatedInput` and writes it on an ask only), so a Yes runs the call with the sentence and the agents.json model. The APPROVAL
    root is `CLAUDE_PROJECT_DIR`, else the payload's `cwd`, as its ledger reads it, and every block row names its branch
    (`symbol-question`, `diagnoser-pin`, `implementer-unapproved` / `-stale-stamp` / `-ask-timed-out` / `-auto-spent`,
    `generic-while-stamped`). Audit 2026-10-20 H5: a live stamp naming THIS session whose `skill:` dispatches generic seats
    by design (`GENERIC_DISPATCH_SKILLS`: `capture-usage-report`, whose bundle authors are generic seats on a named model)
    passes a generic dispatch; another session's or a hand-written stamp naming no session is no exemption, and the
    generic denial ends in one AskUserQuestion and says never to delete or edit the stamp (one session ran `rm .../APPROVAL`
    on the old 'clear the stamp file' escape). Ruling S1 (2026-10-20): the implementer denial names a no-stops run as the
    user's `/alfred-code:mode:auto-run on` before the command; a hand-written AUTO waiver belongs to task-solve and task-solve-cross
    alone. Ruling S3: an implementer dispatch on an APPROVED or AUTO stamp written after an ask the idle timeout closed
    (the answer hook's marker, under the hook temp dir) is denied once - 'the question timed out - re-ask' - and the
    marker is spent; a stamp older than the timeout stands. D6 (the user's ruling of 2026-11-03): a hand-written root
    `AUTO` (no `session:` line) is SPENT once a `.md` under `layout.planDirs` newer than the stamp carries `^Completed:\s*\S`
    - it passes no seat, implementer or generic, and the implementer denial names the plan and its line
    (`implementer-auto-spent`). Bounded per dispatch: the newest 50 plan files, none past 1 MB, an unreadable folder or
    file no evidence; a session-named AUTO, `APPROVED` and the plan stamps are untouched. PF1 (3.12): the plans come
    from `layout.planFiles`, so a plan folder spends the waiver through its `status.json` - `completedAt` set, the file
    newer than the stamp and at most `SPENT_SCAN_BYTES` - and an unreadable one is no evidence (R31); the flat
    `Completed:` read is the marked flat branch, and an older `layout.mts` copy keeps the flat loop.
    A plan auto-run approved opens its own seats between runs (`auto-approval.mts`): the ask hook's record
    `state/sessions/AUTO-APPROVED-<session>.jsonl`, the transcript's call and its hook-sourced answer must all agree, and
    nothing took it back since (the person's words, a later ask naming the plan, its stamp, its completion, age).
    Branch review G3 (2026-12-23): a message that only praises the plan, says it was read or asks to see it takes nothing
    back, nor a 'wait, what ...?' question or a 'never mind' about a small named thing (lint, warning, typo, colour,
    comment, test, log line, format); a changed mind about another thing is a change. While a message holds an approval back, auto-run answers no ask that names the plan (shown, or parked where
    the person is away); their own pick opens it, and the seat's refusal names the message and no stamp to write.
    Its `no-execution-verdict` probe (audit 2026-10-10) was dropped in the deep hooks review 2026-10-16: 85 rows nobody
    read, and an 8MB transcript read on every main-session Agent call (+23ms on a 226MB transcript).
    A diagnoser CALLER (the payload's `agent_type`, bare or house-prefixed) dispatches only `evidence-gatherer` -
    a subagent's `Agent(<type>)` list is ignored, so the grant alone let it start a writing seat (2.1.5 M48).
    In a repo never set up only an `alfred-code:`-spelled implementer target is judged - the diagnoser pin,
    then the implementer gate - and no block row is written (M9, `standDown(..., { setUp: false })`).
    THE MODEL FILE (workspace stage 2, 2026-11-12): a hand-edited `<project>/.alfred/agents.json` - `{ "claude": { "agents":
    { "<seat>": { "model": "<alias>" } } } }` - names the model a seat runs on. `agent-models.mts` (a `HOOK_MODULES` module,
    required inside a try at the exit that uses it) reads the project's own file (in a linked git worktree with none, the main checkout's), then each linked workspace member's above,
    nearest first, a plugin prefix dropped from the seat and from a key. Every ALLOWED `Agent` / `Task` dispatch leaves through ONE exit, `answer(extra)`: it
    writes one `updatedInput` - the Explore / Plan prompt change and, where the call names no `model`, the entry's - with no
    permission decision, and nothing when there is neither. A dispatch naming a model, a deny, a repo never set up and the
    guard stood down (the off-list, `minimal`, hooks off) leave the seat's own pin; an ASKED block carries the entry's model in its `updatedInput` (`changedInput`). Stage 0 measured what is taken
    (`docs/workspace-source-evidence.md`): the Agent tool's schema takes `sonnet`, `opus`, `haiku` and `fable`, and a reply carrying any other
    model REFUSES the dispatch, so only those four apply (`FULL_IDS` false), and a skill's `model:` moves no request (`SKILLS_APPLY` false - a `skills` map is read and named, never
    applied); a `cursor` map is read and named until the Cursor run. No shape of the file blocks or throws: each problem is one
    `!! agents.json (<from>): ...` line of `scripts/workspace.js status`, beside its `models:` lines. Status reads the off-list
    and the stored `minimal` profile without the prelude, whose load would apply the project's variables to the run's env.
    THE AGENT CAP (`ALFRED_CODE_MAXIMUM_RUN_AGENTS`, the user's task of 2026-10-27; the maximum-run-agents design): how many
    of a session's agents may run at once - default 5, `0` no cap, at most 50, anything not a whole number read as 5
    (`agent-cap.mts capOf`). `agent-cap.mts` is a module the three hooks require inside a try (`HOOK_MODULES`, copied on
    the copy route), so a copy without it runs unchanged. A PreToolUse payload carries no list of running agents, so the
    session keeps one in `<data root>/state/sessions/`: `AGENT-CAP-<sid>-P-<tool_use_id>` (a dispatch not started, 60s - at the cap a built-in `web-fetch` call only until the transcript holds its answer, since Claude Code runs our start and stop hooks for no such agent, `countNow`; one the dispatch guard ASKED about stays, marked `asked: true` with its `tool_use_id`, and counts for at most 10 minutes (`ASKED_MS`, a user may take minutes to answer the prompt) or until `toolResultOf` (`hook-prelude.mts`, the transcript tail's result of that id; a seat's dispatch reads the seat's own transcript) finds a result - a decline or any error result releases it at the next count, a start takes it over - so a fan-out wider than the cap cannot run over an ask the user answers within the bound; one answered later has lost its slot),
    `-R-<agent_id>` (a started agent, counted while its own `at` or its transcript's mtime is under 12 minutes old; after
    its SubagentStop only when the transcript moved more than 5 s past it - a hold sent it back (a hand-back's own hook rows land up to 3.65 s after it) - and kept 2 minutes so a
    resume finds it; a file a counted one names as `parent` counts too), `.lock` (exclusive create, 20ms retries, 1.5s
    wait, broken past 5s) and `.denied`; ids cleaned to `[A-Za-z0-9_-]`, the `AGENT-CAP-` prefix swept after 7 days.
    The three event branches run first and exit 0 before any dispatch rule (a SubagentStart payload has no
    `subagent_type` and would read as `general-purpose`): SubagentStart takes the oldest pending file of its type and
    tells a seat its number ('Agents at once: <n> (ALFRED_CODE_MAXIMUM_RUN_AGENTS)', nothing at 5), SubagentStop marks
    the file, and a `SendMessage` to a STOPPED seat is judged like a dispatch, and one sent by NAME is refused at the cap (R087: a name
  cannot be told from a resume; under the cap it passes untouched, `byName: true` on the block row). A dispatch at or past the cap - a seat's
    own included - is denied with the running count and up to eight types, one `branch: agent-cap` row; the text never
    says how to lift it (the setting is the user's), a seat is told to do the step itself, and a main-session denial
    writes `.denied`. A later rule's exit 2 drops the call's pending file (a second exit wrapper after the shared
    telemetry one). The stop contract's main-session Stop, behind the same `capGates` as the deny, reconciles against
    `background_tasks` right after its sweep (its pendings go; running files matched by id, else the most recent N kept;
    one `agent-cap-reconciled` row) and, after the scoring backstop and never while it is owed, sends the turn back ONCE
    per `.denied` file when the count is under the cap again (`agent-cap-continue`); communication-reminder's typed prompt deletes
    `.denied` and its context names the number when it is not 5. Stand-downs, writing nothing: the csv or `:cap` opt-out,
    either hook off, `minimal`, a repo never set up, a Cursor payload, cap `0`, no session id; communication-reminder off stops the
    continuation only. A lock not taken passes with one `agent-cap-unjudged` row, a started file that expired with no
    stop writes `agent-cap-expired`. Revisit (14 days of rows): continue rows past 1 in 10 denials, expired rows past 1
    in 10 transcripts, any unjudged row, or a reported stall.
  - The receipt word `authorized: "auto-run on away"` (`guard-ungated-commit-away.mts`) opens local commits under the typed
    `away`, in one closed shape of call (`git add`, `git commit`, `cd`, a few reads) in the project's repository. Its limits:
    the mode file alone cannot prove that the user typed it (a script, `writeModes` run from node or the mode hook run by
    hand writes the same file); a typed 'do not commit' holds in its own session's transcript only; a commit pushed only to
    a URL no remote names, or only as a tag, reads as unpushed; a post-commit hook of the project that pushes is not seen; a zsh
    `cdpath` set and not exported is not seen; 'stop committing dist files' still takes the word back, since the verb reader
    reads it as a refusal; `guard-config-protection` does not read `git update-index --index-info` or `--cacheinfo` for the
    mode file, so `--index-info` and `git reset HEAD~1` can untrack it; an alias written into `.git/config` in the same call is not
    seen; 'I will do the commits' does not hold the word. Where no word is saved, `jq|sed '<filter>' <mode file> > X && mv|cp X <mode
    file>` passes; `cat n.json > <mode file>`, `sed -i.bak -f s.sed <mode file>`, a `sed` filter that reads a file and a script can
    turn the mode to `away`.
  - The commit gate reads a `-c alias.*` call it cannot expand as one nobody can read, a call folder that is not on disk as the shell's own,
    and a `-C` path with `..` on disk. A commit whose `git rev-parse --show-toplevel` fails for any reason but 'no repository'
    or 'no work tree' is refused.
  - `guard-ungated-commit.js` (PreToolUse, the shell route) and the same gate on every MCP server (`^mcp__.*` - the stack's own
    exemption went with its servers, 2026-10-24) - blocks a non-trivial `git commit` without the
    `<data root>/state/approvals/COMMIT-GATE` receipt (a git server's `git_commit` naming its repo by `repo_path`, `repoPath` or
    `path` is that commit, run in that repo - hooks audit 2026-11-29 B10-RG1), and `git push` / `gh pr merge` without `PUSH-GATE` - and
    opening a change request from a CLI (`gh pr create`, `glab mr create`) where it would push: the branch ahead of its
    upstream or, with none set, no remote branch of its name holding HEAD, unless the call names its head (`--head`,
    `-H`, `--source-branch`) without `--push` (audit 2026-10-30, the hooks report's threat table; `gh pr create` pushes
    an unpushed branch and its `--dry-run` 'May still push git changes', cli.github.com/manual/gh_pr_create). A dry
    run of a push or a branch level with upstream is never gated; `guard-ungated-commit:push` in `ALFRED_CODE_HOOKS_OFF` turns the push half off
    (`hook-prelude-gates.mts partOff`, the env audit of 2026-10-21; the old `ALFRED_CODE_PUSH_GATE=0` is still read for the 2.x
    line and an update folds it in). 'Level' is
    read BEFORE the command runs, so a history mover (commit, merge, cherry-pick, am, rebase, revert, pull, reset) or an
    unreadable git call chained ahead of the push counts as ahead (audit 2026-10-08: `git commit -am x && git push`
    published ungated). So does a push of anything but the current branch, `HEAD` or `@` under its own name (`origin
    feature`, `feature:main`, a tag, a delete) or of a set (`--all`, `--tags`, `--mirror`, `--follow-tags`), and a
    first push's scope reads the commits no remote holds. A PUSH-GATE or COMMIT-GATE written before this session began is
    absent (the transcript's birthtime, the dispatch guard's APPROVAL rule; the commit half since audit 2026-10-20 H4 - a
    WAIVED commit receipt carries no `head:` and opened every session's commits for 2h); a `WAIVED` quote must waive the review in the
    user's own words (skip, without the review, just push - a bare 'commit it' is no waiver, an option label this run
    wrote is no user's words - unless a turn the user TYPED carries the quote, audit 2026-10-10 5e550008), and it must stand in the user's own messages as an `authorized:` quote must, on the `format:` and `findings:` lines too (2026-12-25); `head:` is the
    first sha word on its line, and one receipt covers a reviewed BATCH: a `head:` that is an ancestor of HEAD passes
    when no merge landed since it, every commit since it was made after the receipt was written, and those commits plus
    this act take in only the paths `spec:` names (or no more files than its count). A COMMIT receipt carries
    `format: <the formatter check run> - clean over <N> staged files` (or a quoted user waiver on that line; audit
    2026-10-10 C18), and `findings: <the review's Findings field>` (a 'skipped' one only with the user's quoted
    waiver); a `security: ... - over <N> files` count below what the commit takes in refuses, and so does a staged
    file changed more than 2s after the receipt was written (the review never saw it). On an unborn HEAD the writer adds an `unborn-branch: <branch>` line, and the guard passes the receipt only while HEAD names that branch, so a first-commit receipt cannot be reused after `git checkout --orphan`; a receipt with no such line (an older writer) passes only while no ref holds a commit, else the refusal names `/alfred-code:update`, and a failed git read refuses. An `answered:` ask answered
    before every review the transcript shows (a verify Skill call - `review-code` and `review-security` count, the
    built-in reviews no longer since 2026-10-22 - a typed verify command, a verifier or reviewer seat) is no consent to the reviewed commit, and a refused consent quote names the session's latest ask answer.
    A VERIFIED line that names a review (`task-verify-code`, a quality loop, `review-code`, `review-security`) needs a
    run of EACH one it names in this session - the model's Skill call or the user's typed command - both sides read by
    kind (`reviewKind`: every rename kept the words that say what the review checks, so an old spelling is read from its
    words, never a copied list of old names, which only the renamed map may hold; guard-commit-gate.test.mts runs each of
    the map's review rows through the gate) - unless the receipt says `carried:`. Any skill load once passed for it, so a
    receipt could claim a review that never ran (2026-10-22). A COMMIT line that names no review of the code (none, or
    only the plan review) needs one in the session all the same - a review skill by either route, or a verifier /
    reviewer seat (`codeReviewRan`) - unless the receipt says `carried:`; a PUSH line names what is published and is not
    judged (a side agent's note and the user's ruling 'Need any review run', 2026-10-22: `VERIFIED the checkpoint` passed
    with no review at all).
    `loop-quality` proves by the run files alone (`quality-run-proof.mts`, a `HOOK_ENGINES` engine the gate requires):
    of every run this session took, the units in the act's repository that carry a recorded verdict (`quality-run.js set
    <run id> <n> --verdict`, on the unit in work once it started) and are done, or in work in a run not handed off,
    recorded by this session or an earlier taker. A result line of that type must stand in the transcript as a
    cross-check and is never the proof: a count of printed lines was opened by a reprint or a closing line three reviews
    running (2026-12-23). Against the edits each unit is a review of its own, as of its own verdict: of the unit's folder
    less what it leaves out, a code or architecture unit covers the run's target (else the whole folder) and the test
    files, a tests unit the test files alone, and a receipt line that names types counts the units of those types only
    (one time for the whole run passed code edited between two verdicts). The consent order and the snapshots take the
    loop call's start, as for the older loops, since the opening ask is answered before any verdict. Typed
    by the code loop's 1.x name with words a run took, it is judged the same, else as the old code loop.
    The newest review of the code must also have STARTED after the last change to every file the commit takes in (2s
    slack, the receipt check's): its time is the transcript row's `timestamp` (`lastCodeReviewMs`; a plan review never
    counts), and a file whose mtime is later is named, `review-code` on it asked for (`editedAfterReview`). A file gone
    from the tree whose index still stages a version of its own is late whatever the times say (that version is
    committed; a staged removal commits no content and is skipped). A review with no time on record judges nothing;
    `carried:` skips it. A PROSE file (`proseFile`: a `PROSE_EXTENSIONS` extension - `.md`, `.mdx`, `.txt`, `.rst`, `.adoc` - a CHANGELOG file with no extension or a prose one (`scripts/changelog.js` is code), or a file under `docs/` whose extension is not in `DOCS_CODE_EXTENSIONS`, which lists `.html`, `.css`, `.vue` and `.sql` beside the code languages; never `requirements*.txt`, `constraints*.txt` or `CMakeLists.txt`, which are build and dependency lists) is no file of the code: an edit to such files only, after the review or after the receipt was written, keeps both (`proseOnly`, B15, session audit 2026-11-27), while any other file still voids them. A block reason of the publish half names the VERB that made the act a publish (`git push`, `merge`, `release`, `open a change request`, `a git call that may push` - `PUBLISH_VERB`), never a slice of the command (B7); a `$(...)` whose whole body is one git read (`gitReadSubstitution`: `git` and `log`, `show`, `rev-parse`, `describe`, `diff`, `status`, `ls-files`, `branch --show-current` or `config --get`, with no separator, redirect, nesting or `--output`) is no hidden publish, and one that pushes still is. A second side note and the user's ruling 'After the last edit', 2026-10-22: one review early in a
    long session covered every later commit. A quality loop passes because its verifier seats return after its fixes.
    A file's time moves when its code does not too, so a review of the code that STARTS - the model's review skill or a
    verifier / reviewer seat (`guard-fresh-session-start.js` on PreToolUse `Skill` / `Agent`, before its early exits) or
    the typed command (its UserPromptExpansion) - writes `<data root>/state/sessions/review-snapshot-<sid>@<call>.json`:
    the sha1 of each file `git diff HEAD` and the untracked list hold (newest 8 reviews, 2000 files, 4MB a file, 64MB read
    in all, swept after 7 days; `hook-prelude-review.mts snapshotReview`), and a late file whose bytes match passes
    (`heldByReview`) - a stash and pop, a branch round-trip. A file past 4MB, past the first 2000 or past the 64MB total is
    not recorded, so its time alone decides: the stricter rule, never a pass - and the total keeps the hashing inside the
    hook's 10s timeout. One file per call (the review of 2026-10-23): two seats dispatched in one message start two hooks
    at once, and one shared file each read, extended and renamed kept only the last one's snapshot. A third side note and
    the user's ruling 'Snapshot at review', 2026-10-22. The review words (`bareSkill`, `reviewKind`, `REVIEW_SKILL`,
    `REVIEW_SEAT`, `codeReviewCall`) moved to the prelude for both hooks; the commit guard loads them inside a try, and
    without them (a prelude older than the hook) it sees no review - every check that needs one refuses, a carried review
    or the user's waiver still passes - where an unguarded load threw and the dispatcher passed every commit (2026-10-23). A gate with no `layout.mts` beside it is a broken install: it refuses every act it judges, a trivial commit included, and says to run `/alfred-code:update` (`LAYOUT_MISSING_TEXT`); it reads no `flow/` or `history/` fallback.
    SPACING IS A CHANGE in every format. A fourth side note and the user's ruling 'Exact for those types', 2026-10-22,
    took Python, YAML and a Makefile out of both spacing exemptions (a line moved out of an `if`, a YAML key one level
    up); the user's 'Fix ALL left gaps' the same day removed both everywhere, since spacing inside a string and `rm -rf /
    tmp` for `/tmp` are code too: a whitespace-only commit needs a review like any other (git's `-w` proof and
    `whitespaceOnly` are gone), and the snapshot holds one hash, the bytes (its whitespace-blind hash and
    `WHITESPACE_MEANS` are gone). The cost: a formatter-only commit runs `review-code` first, cheap on a spacing diff.
    A review CALL another hook refused is no review (a fifth side note, 2026-10-22: the fresh-session gate refused
    review-code late in a session and the refused call passed): the transcript scan defers each Skill / seat call to its
    end and drops one whose `tool_result` carries `is_error: true` (a hook's denial, an unknown skill) - for the named
    review, the no-name rule and the freshness time alike - and the snapshot the call took (its `id`).
    A review covers only what it was pointed at (a sixth side note; the user's ruling 'Match path targets', 2026-10-22: a
    `review-code` of one file cleared five). `review-code` and `review-security` read their target from the call's `args`,
    the typed `<command-args>` or the expansion's `command_args` (`hook-prelude-review.mts reviewTargets`: each word naming an
    existing file or folder, realpath'd from the row's `cwd`; words naming none - a branch, a PR - cover none of the
    uncommitted change); no target word, `task-verify-code` and a loop cover the whole change. A SEAT covers what its
    brief names (`briefTargets`; 'Fix ALL left gaps': a seat cleared every file): a `git diff` with no range, no second
    revision, no `--no-index` and no pathspec, after `--` or not, covers the whole change; else each path-shaped word that exists (a `:line`
    suffix dropped); else nothing - the house verifier briefs (review-code's and review-security's seat dispatch) name
    their read commands. Each committed file is judged by the newest timed review covering it (`reviewCovers`,
    `timedCodeReviews`), one no review covered is refused as such, and a pointed review's snapshot holds only its targets.
    A review SEAT counts only once it reported (a seventh side note; the user's ruling 'Seats must finish', 2026-10-22:
    a seat still running, or sent to the background, counted from its dispatch): a foreground seat at its own
    `tool_result`, a background one - whose result is the launch notice, `toolUseResult.status: async_launched` - at its
    `<task-notification>` naming its `<tool-use-id>` with `<status>completed</status>`; until then its time and the
    snapshot its dispatch took count for nothing.
    A review SKILL counts only once its RESULT LINE followed it ('Fix ALL left gaps': its result only ever says it
    launched): `Findings:` for `review-code`, `review-security`, `task-verify-code` and `task-verify-plan`, `Outcome:` for a
    loop (`hook-prelude-constants.mts REVIEW_PROOF` / `hook-prelude-words.mts reviewProof`; bold, a list marker, a table cell and ` - ` after the word count),
    in the model's own text or in the report of a seat dispatched after the call (review-code and review-security hand a
    large change to one). Each line closes the NEWEST open review when it is that review's kind and nothing otherwise, so
    a review left unfinished stays open under a later one; a refused call takes none. The typed command is held the same
    way, and the snapshot its expansion took (no call id) counts beside a typed review that counted, started within two
    minutes of it. review-security's Report carries the line since this ruling, and the quality loop's test part names its
    `**Outcome**` field. The model can write the line without the review: the rule catches an abandoned or interrupted
    review, not a forged one. The checkpoint's RECEIPT WRITER is a result line too (2026-11-04, the commit-path A/B: in 4
    of 4 smoke runs the reviews' reports stayed in thinking, which the transcript stores empty, so no `Findings:` line
    reached it however the refusal was worded, and no run committed; with the writer counted, 6 of 6 committed): a
    main-session `Bash` / `PowerShell` call running `node <receipt.js> commit` with a `--findings` value and no
    `--dry-run` - the script by its path, or by a variable the same command set to it (`R=".../receipt.js"` then
    `node "$R" commit`; node flags, `node.exe` and a continued line allowed). The write is proven by the writer's own
    `wrote ...COMMIT-GATE` line in its result, or by the COMMIT-GATE file's time inside the call's window - the call
    row minus 2s to the result row plus 2s (3.12: 22 of 118 receipt calls held no `wrote` line - 28 piped, 8 to
    `/dev/null`). A refused writer exits before it writes, so `; echo rc=$?` still proves nothing; with a row whose
    time does not parse, or no file, the line alone decides. It closes every open review whose line is `Findings:` -
    never a loop's `Outcome:` - that it speaks for: `task-verify-code` and `review-code` always, each standing for the
    other (the checkpoint's own review, fix, re-review flow); `review-security` when the command names it or carries
    `--security` (all 3 measured did); `task-verify-plan` only when named (about 19 plan reviews were closed by a
    commit receipt before). Every open review of the kind, not the newest, and no round rule (one refused 13 of 113
    measured receipts) - unless a seat sent after that review had not reported before the call (a foreground result,
    a completed notification; a call refused with an error result never ran). A review the receipt followed but does
    not speak for stays open and keeps only its start time, for the `answered:` order (the earliest review time would
    have moved at 46 of 113 receipts). The WAIVED refusal's hint lists the three code kinds only; the named-review and
    freshness refusals carry `branch: review-unproven` / `review-stale` on the block row. An echo, another script, a
    review loaded after it: no close. Evidence: `docs/commit-guard-review-proof-2026-11-13-evidence.md`. The refusal names this route, in its own call with its output
    shown, when every review it lists is a Findings one. A text block is ONE result line however many `Findings` lines
    it holds (a report's `**Findings:**` header and its closing line are one review's), so two reports need two
    replies.
    THE TOOL-USAGE LEDGER IS NO EVIDENCE ('Fix ALL left gaps'): its row is written at PreToolUse and keeps no target, no
    result and no refusal, so a review the newest 64MB of the transcript does not hold is a review to run again.
    The snapshot reads the work tree, while a plain commit takes the index: a late file whose index stages a version of
    its own passes only when a review saw BOTH (`versionsCommitted`, `stagedBlob` - `git diff --cached --quiet`, then `git
    cat-file blob :0:<path>`), so staging an unreviewed version and putting the reviewed text back in the tree is refused
    (found in the close of the rulings above, 2026-10-22; the user's 'Fix that gap'). Conservative for `-a`, which takes
    the tree alone.
    The consent lists read ENGLISH ONLY (deep hooks review 2026-10-16, the user's ruling): a quote holding any letter
    outside ASCII is no consent (`foreignQuote` - the Ukrainian lists it replaced read 'committed it, don't push' as
    consent), and the denial says to ask instead. A picked commit or push label is read in English too, and the refusal of
    one with no English act word, or with a foreign letter, says so and how to word it (branch review G1: a foreign label
    never counts by itself, since 'Nicht committen' cannot be told from a yes). A waiver can be a picked option too - `WAIVED - answered: <label>`,
    `format:` / `findings: skipped - answered: <label>` (`answeredWaiver`) - when the label skips the review in the waiver
    words, an ask THIS session answered carries it, and the run is not unattended (auto-mode answers its own Recommended
    option, and a skipped review is never the run's call). That presence read is `unattendedStrict`: a failed stamp or transcript read counts as nobody present and refuses a picked waiver, where `unattended` reads the same failure as someone present.
    An unknown receipt line is never refused. A verify-skill VERIFIED line needs a Skill run in THIS session, read from the
    whole transcript (newest 64MB) - a 256KB tail refused three sessions whose review sat further back.
    The act a denial echoes is capped at 200 characters with a URL credential masked, and the publish denial names `habits-commit-checkpoint`.
    Both are judged in the repo git runs in (the shell's cwd, a leading `cd`, `-C`) - a worktree is its own. A `cd "$VAR"`
    follows the newest LITERAL the same command assigned before it (`gitText`'s `callDir`), and a commit in a checkout other
    than the project's, on a detached HEAD, under the temp dir or the harness scratch root is scratch and needs no receipt
    - the staged scan still runs (audit 2026-10-11 SD16, 5e550009).
    A PUSH-GATE receipt spanning more than one MANIFEST-owning directory needs a `scope:` line naming
    what the probe actually ran (a plain top-level folder is no project, so an ordinary repo never asks); the docs root
    and the data root's `state/` and `statistics/` are no project there either, as they are not in the commit's count
    (E-batch ab-HO3: a data root inside a manifest-owning folder read its own ledger rows as a second project).
    Every commit, trivial or not, first gets a scan of the lines it ADDS (the index, plus what `-a` or a
    chained `git add` takes in; a commit NAMING paths, the working tree of those paths - alone under
    `--only`, on top of the index under `--include`; at most 2MB, a binary file or one past the cap
    skipped, and past the total the scan stops reading but keeps its hits): a conflict marker, a debugger, a focused test (a comment-only line and an ordinary call such as `fit(...)` never count), a
    credential-shaped literal or a hidden character (`hidden-chars.mts`, the lint's class; a byte-0 BOM
    passes, and so does a joiner or direction mark a script needs) refuses, and no COMMIT-GATE receipt opens it. A hit has a
    route (remove it, stage again), so its class is `route` since 2026-12-03: a deny at the default guard level, a prompt at
    level `high` alone. A hit meant to land is the user's own commit (no `STAGED-SCAN-ALLOW` file is read since 2026-11-25). A message-only
    amend (`--amend --only` or `-o`, no path, no `-a`) takes nothing from the index, so nothing staged is scanned or
    counted (E-batch U26a).
    What was untracked when the change started (`docs-session.js`'s record, below - the one this session's first start
    named in `untracked-session-<sid>`, else the HEAD-keyed one, else the newest) is not the change: it
    leaves the receipt's `spec:` count and the trivial bar - pilot 3's ~150 harness files drove 19 denials. A `git add`
    is not judged on its own: the untracked sweep and its UNTRACKED-ALLOW receipt, and the `git add -N .` survey check,
    left in complexity stage 1 (B7, 0 fires in 442 sessions), so `git add -A` takes such a path in unasked.
    The receipt's `spec:` count is measured on what the commit takes in - the scan's set, each add and commit path placed
    where its own git call runs (the cwd, a cd, its `-C`) as a `:(top)` pathspec (2.1.6 H2: on the whole tree, narrowing a
    commit never helped) - and on the whole tree when the command does not spell that set out (a path word the shell
    expands, an add fed by `xargs` or `--pathspec-from-file`, an interactive add or commit, `git $C`, a chained `git rm` /
    `git stash pop`) or its named paths resolve to nothing while the tree is dirty - the spec denial then names the word
    it could not read (E-batch U26c: `git add -- ${=G1}` read as 'takes in 64' with no reason given). The trivial bar is cumulative per
    SESSION (review M2): this commit's set plus the session's earlier commits the guard itself let through as trivial -
    its ledger `<data root>/state/sessions/trivial-<session>`, one row per trivial pass (the HEAD it was made on, its files and
    churn), counted while any of its files still differs between the session start and HEAD - so an amend or a rebase
    keeps it and a branch switch drops it; rows repeating one head and file set count once (a retried chain), an
    `--amend` is judged as the whole commit it leaves (its parent's diff plus this delta, the replaced row skipped), and a
    commit a valid receipt covers writes no row; commits a pull, a merge or a rebase brought in add nothing (re-verify
    N1, re-verify 2 R2-M4). So one small commit stays exempt and a split change gates at the
    slice that crosses it. The session is gated by the start sha history-session.js pins in
    `<data root>/state/history/<session>.json` at the first SessionStart (kept across a resume or compaction): a new session
    begins a new change, and with no record the ledger pins HEAD at the session's first judged commit as its `start` row (`pinnedStart`). The bar is the whole tree only with no session id in the payload, a start that shares no history with HEAD, a failed rev-parse of HEAD, or a ledger that cannot be written. A TIMEOUT in the rev-parse, the merge-base or the ledger read refuses the commit with the gate's retry text instead (a looser bar would measure it without the session's earlier trivial commits); a merge-base failure other than exit 1, and a failed read of the trivial ledger, refuse it as unmeasured; a start the repo does not hold (`merge-base --is-ancestor` exit 128, e.g. a nested clone) gets no start. A session that began on an unborn HEAD pins the empty-tree start instead (a record with `startSha: ''` and no commit HEAD reaches older than its `startedAt`, or with no
    record the ledger's `start` row at the first judged commit), so the slices of a first change count together; a start the session rewrote (amended, rebased) is
    read from where it meets HEAD. Known limit: a `git checkout --orphan` after a session began on a born HEAD leaves the pinned start sharing no history with HEAD, so the cumulative bar starts over there. The git calls are read by shell-writes.mts's walker (`gitCalls`, in `shell-writes-rules.mts`), as are the
    git aliases and carried scripts (`expandGitAliases`, `carriedScripts`, above): each alias is expanded in place and each carried script, its own aliases expanded, joins
    the command after a newline; an alias still standing after 5 steps, a lookup git cannot answer, an xargs-fed
    subcommand, or text past the scan budget that names git gates the call as a commit, unread, and as a push (any
    unread text naming git: with nothing to commit the commit half passed a push zsh runs, the seventh fuzz pass). A runtime
    script spawning `git commit`, `update-ref` / `commit-tree` and `rebase --exec` are not read (audit 2026-10-30 HK-17's
    readers left in complexity stage 1, B8: 0 fires in 442 sessions). Every check reads
    git however it is spelled (`/usr/bin/git`, `\git`, `--git-dir <d>`, `--work-tree <d>`), and behind a runner no
    list names (`xcrun`, `arch -arm64`, `bundle exec`, `op run --`, `flock`): a bare `git` word after a head that does
    more than print, read or edit data is the call (`DATA_HEADS` in shell-writes.mts, held in `shell-writes-words-constants.mts`, so `echo` / `grep` / `ls` stay text;
    re-verify 4 R4-M2). Consent is read per clause
    and per gate (re-verify 2 R2-M3): a commit verb consents to the COMMIT-GATE and a publish verb (push, merge, release,
    open the PR) to the PUSH-GATE; a negation before or after the verb ('don't push', 'no need to commit', 'commit is
    not needed'), a stop ('hold off on the push'), a hold ('waits for your word', B20 - a row pasted into the prompt counts as the user's word like typed text, which already held), a deferral (a wait on CI defers a push, a release or a ship, never a
    merge: 'merge it once CI is green' consents), the user keeping the act ('I'll push it myself') or a
    statement about the verb refuses it, and only its own gate; 'commit' leading a noun ('commit messages', 'at commit
    description') is the noun and neither consents nor refuses (E-batch U26b). Opening a pull request ('open the PR') is
    consent; a question, a negation or the PR's description / template / page is not (H3). A wait on a review, an approval, a sign-off, QA or testing defers a publish verb, a merge included, and a 'land' whose object is a PR, MR or branch is a publish verb (2026-11-28). A quote cut out of the user's refusal is no typed consent (C17, 2026-11-28): `quoteTyped` places each part of the quote at its first place in a typed turn that holds no refused act verb of the gate's own class - the same `actNegated` test `consentIn` uses, read over the turn's clauses, a line break ending a sentence - so typed 'don't push it yet' gives a quote of 'push it' no place, while 'don't push it yet. ok, push it' and 'commit and push, don't merge' keep theirs; no cap and no foreign-letter check on the turn, one pass with no backtracking.
    **A small change (2 files or fewer, 15 lines or fewer) needs the user's word, not the review.** `trivialConsent` reads the
    newest typed turn, or an answer a person picked after it. A refusal that names WHAT to leave out does not cancel a
    consent elsewhere in that turn (`withoutExclusions`, read before the sentence split so a path keeps its dots). The
    closed lists, three forms with one item list: 'do not commit <items>' ('don't', 'dont', 'never'), 'no <items> in [the|any]
    commit(s)', and 'do not (include | add | put) <items> (in | to) [the|any] commit(s)', 'please' allowed ahead. Items are
    joined by ',', 'and' or 'or' and end their sentence or line: a path holding a `/`, a leading `.` or an extension, or
    secrets, credentials, keys, tokens, passwords, generated files, build output, node_modules. A path holds no `<` or `>`,
    and the part before its first dot is no pronoun or day word ('yet.thanks', 'today/tomorrow'). 'commits' / 'commit' after
    'in', 'in the', 'in any' or 'of' (after 'to', the plural alone) is a noun in a sentence about the message's TEXT
    (`textRule`: attribution, co-author, co-authored-by, trailer, signature, signed-off, mention, footer, emoji, session
    link, plurals included - and no path and none of the listed words). A sentence on what goes in a commit that names no
    listed path neither gives nor cancels consent ('do not include the migration in the commit' beside 'commit it' passes).
    The two 'in the commit' forms also read 'this' and 'a' commit and an item 'the <path> file', and keep their paths where
    a reason follows ('..., it is local'), the text staying as it is; 'the commit message' leaves nothing out.
    A commit taking in a file at or under an excluded path (node_modules too) is not covered (`takenExcluded`: every file
    git would take, the docs and data roots and the untracked-at-start files included). A file is matched by its path from
    the repo top and, where the repo sits below the session's project folder, by its path from that folder - never by its
    absolute path. A linked worktree is named from where its main checkout sits (`mainCounterpart`; a failed read names it
    from where the commit runs); where the set cannot be listed - an unread call, a chained
    index mover, a forced add, a second commit - it is not covered either, and the refusal says to run one plain `git add`
    and one commit per call. `git stage` reads as `git add`. The other listed words name no path, so they exclude none; the
    staged scan still reads credential literals. An exclusion gives no consent, and the stop hook, with no file set, does
    not park the ask on one. A slash command's words are its args in both hooks (`commandArgs`). **The receipt route:** where no word covers it, the COMMIT-GATE receipt is judged as a large
    commit's is, so a quote of an EARLIER message opens it and records no trivial row. It takes PROVEN words that ask for
    the commit (`unprovenWord`): a quote a typed or answered message holds, or an `answered:` label a person picked, a
    waiver's included - 'skip the review' is no commit word. A receipt the command itself writes answers to the same on a
    small change. The route stays shut with no typed turn, and `receiptMayOpen` reads every typed turn and person's answer
    from the OLDEST one that holds the word onward (that one included, the newest typed turn always), so a later message
    repeating the words moves nothing: it stays shut where one refuses the commit or cannot be read (`refusesCommit`:
    another language, a stopped noun, 'leave it uncommitted'; the quoted turn itself only in `consentIn`'s refused sense).
    A user who changes their mind says so, and the receipt quotes enough of that message to tell it from an earlier one.
    Paths left out are collected from EVERY turn and answer; one left out before the quoted turn is dropped only where the
    receipt's quote names it as what to commit ('commit .env too', 'commit a.txt and .env' - `namedToCommit`), and one
    left out later stays out. The large commit reads none of this. The refusal says which of these turned a valid receipt
    down. **The newest message binds every receipt**
    (`newestTurnBars`, the in-command receipt included): where it refuses the ACT in `consentIn`'s own sense, or leaves out
    a file the commit takes in, a large commit's receipt does not open it unless a person's later answer consents. A large
    commit has its review, so there 'commit' as a noun is blanked in every sentence. A commit of docs-root and state files
    alone still needs no word, except where the newest message leaves one of them out. **A later no beats an earlier yes on a
    publish too** (`pushRefused`, every gated publish, after its receipt): the newest typed turn or answered ask that says
    yes or no to what the call does (`callActs`: a push, a force push, a tag or release, a merge) decides, so a 'do not push
    yet' after 'push it' refuses until a later yes, and a later clause of one message lifts its own refusal. One closed
    reader (`turnSays`, `picksSay`, `lastWordIsNo`) reads a no for the push, the force push, the merge, the release, the
    pull request and the commit, and each act of a call is judged alone. A named no is a listed shape that names its act,
    and only a yes that names the act lifts it. A bare 'stop', 'wait' or 'no' names every act, counts only as the whole
    message or its last clause ('stop', 'cancel' and 'not yet' as a first clause too), and any yes or go-ahead lifts it. A
    past tense or a clause about someone else refuses nothing. A picked no counts where its question asks for the act, and
    in one call that question decides; a commit question with a narrower object is another ask. An unread turn and a pick
    with no time are the newest. A no with a branch of its own refuses a push unless the branch it goes to is certainly
    another one (`goesTo`). `gh release create` and `glab release create` are refused after a no to a release. **A pull request the message refuses is not opened** (`prRefusedLast`:
    `gh pr create`, `glab mr create`, a forge tool that opens one, `--head` ones included), until a later turn or pick asks
    for the pull request. **The words given with a rejected call are the person's**: they are read as a typed message for a
    refusal and never for a consent. **A typed row of any length is read**, a user
    row and a message typed while the model works alike; a tool-result row is skipped on a raw test, without a parse. A row
    that does not parse is the newest turn with its text unread: it consents to nothing, shuts the small receipt route and
    holds no large commit. A picture with no text reads the same in both hooks (`typedRowText`): one picture is no turn,
    two are a turn with no words. An unparsable typed row is unread in the stop hook too, and covers no ask. An in-command
    receipt on a commit that cannot be measured is judged as a large one, and a large commit whose file set cannot be read
    for the newest message's exclusions is refused.
  - The commit gate's wip pass (`guard-ungated-commit-wip*.mts`, the stack-auto-run plan's task 4): a commit of a failed step's work needs no receipt while the user is away under auto-run, and only on a `wip/` branch this session's `plan-status.js fail --wip-branch` recorded (`<data root>/state/sessions/wip-branches-<session>.jsonl`). It runs after the staged scan and the scratch-commit check, before the trivial-diff bar, and every one of these holds or the gate goes on as before: a live auto-run stamp for the session, the user's newest typed row old (`userAway`) in a transcript that reads, HEAD on a branch that matches `WIP_BRANCH_RE` and is in the record, the commit call's words `-m <value>` pairs and nothing else (no `-a`, `--amend`, path or `--no-verify`), the first `-m` opening `wip:`, and the rest of the command plain `git add` calls - no other git call, no other command word, no `-C`, `-c`, `--git-dir`, `--work-tree`, assignment or `GIT_` text, no `add -f`. A switch or a branch made in the same command would move the branch the gate read before it ran, so both stay gated. A failed git call, a missing or garbage record, an unreadable transcript and the `^mcp__.*` commit route are no pass; no env var counts. A pass exits 0 with one `mode: probe`, `kind: 'wip-pass'` ledger row naming the branch, never the message. The pure judge is `wipPass(facts)`; each condition has its own case in `tests/guard-ungated-commit.test.mts`. `git` must be directly followed by its verb (a global option such as `--exec-path` or `--namespace` before `commit` or `add` is no pass). Known residual: the gate has never gated the history movers (`merge`, `reset --hard`, `branch -f`, `cherry-pick`, `update-ref`, `rebase`), so a receipt-free wip commit can be moved onto `develop` by one of them afterwards; this pass adds no gating for them. The push gate closes it where the commit leaves the machine (`refuseWipPush`): each literal `git push` of the command is read with `git log` over the commits the remote lacks, and a subject opening `wip:` going to a branch that is not `wip/` is refused, receipt or not (block row `wip-onto-non-wip`); a mover or branch maker chained before the push that names a wip branch is refused with 'run it alone' (`wip-mover-chained`), and `guard-ungated-commit:push` in `ALFRED_CODE_HOOKS_OFF` turns the check off with the push half. Stated ceilings: an unread push, an MCP push tool, a forge merge and a bare push under `push.default=matching` are not read. Also open: a failed `wipPassRow` write loses the ledger row, and HEAD is read before the command runs. Known limits (2026-12-13 triage, one each): a merge chained before the push that brings a `wip:` commit in from another branch is not seen, since the range is read before the command runs; a push from a detached HEAD has no branch to judge; a bare push to an upstream that is a local branch is not read; a `--repo` given twice is a crafted input; a missing helper file never blocks (the ruling of 2026-11-19); a `git commit` spelled with a brace list is deliberate hiding; a failed resume-stamp write keeps its warning only (the ruling of 2026-12-11); a `$PWD` or `~` pathspec on a wip commit is an expanded word, and the permission hook denies all five such forms. A history mover that names its source as `-`, `@{-N}`, `HEAD@{N}` or a sha (`git merge - && git push`) is not read as naming a wip branch; and a switch whose word is a variable (`git checkout $B && git push` from a branch that is not wip/) reaches the hook unexpanded - each closes only with a reader of what the word resolves to. Two safe false refusals stay, each tried and dropped on 2026-12-13: a one-word path checkout chained before a push on a wip/ HEAD (`git checkout a.txt && git push`) is read as a move - telling a path from a branch git makes out of a remote-tracking ref, a fetch map, a brace or a glob needs that same reader; and a wip/ branch made from HEAD and pushed in one command (`git switch -c wip/b && git push -u origin wip/b`) is refused - with a stale `branch.<name>.merge` and `push.default=upstream` a bare push sends it elsewhere, and telling the two apart needs a reader of the push's refspec. Run the two commands apart. A force create written stuck or with `=` (`-Bwip/x`, `--force-create=wip/x`) is not read as one.
  - `guard-stop-contract.js` (`Stop` + `SubagentStop`; PreToolUse `SubagentHandback` - the output-scoring seal, below; PreToolUse `AskUserQuestion` - its notes INJECTED, and a
    PreToolUse note lands beside the tool result, which for an ask is the user's ANSWER, so each is worded for that
    moment ('the ask just answered ... verify, re-ask if it moved'); the ask's own SHAPE is FIXED IN PLACE when every reason is
    mechanical (the 2026-10-17 usage audit: a deny for missing numbers cost a red block and a re-sent ask) - the corrected
    questions go out through `updatedInput` with no permissionDecision, so the dialog is the user's as ever, plus a note and one
    `mode: rewrite`, `ask-fixed` row - and denied once per ask text, carrying them, only beside a reason it cannot fix (an
    unmarked question, type-into-Other, a blind approval, a missing review, a new cycle) or a compact-instead drop that leaves
    a question one option. The mechanical reasons: its house voice (an
    em- or en-dash or a horizontal bar - `hook-prelude-constants.mts` `HOUSE_DASH` - or a straight or
    curly double quote; audit 2026-10-08) outside a backticked span or fenced block, which it neither judges nor rewrites
    (R5: a string's delimiters in code stay double), once per ask text (a marker the log dir cannot hold goes under the temp
    dir, so a missing dir never re-denies), carrying the corrected strings (I3); a fresh-session option quoting no number
    within 20% of the measured carry (both numbers appended to its description - or, where the question already states a
    figure ('Last measured: ~157k ...'), that sentence REPLACED by the fresh one, never both, U12); a fresh option pointing at a resume block
    'above' that no fence since the typed turn shows (`ASK_ABOVE_RE`, reworded to 'the resume block, printed after this
    answer'); and, with no mechanical fix, an option
    telling the user to type into Other (`OTHER_RE`, module scope - lint check 61 reads that one line and fails a shipped
    ask template it matches, audit 2026-10-20 C01: 14 template lines in 10 skills taught the wording this denies), or a
    question or header saying so (usage audit 2026-11-03 U11), the denial's pick example quoting the ask's own first two
    labels; a single-select question without exactly one '(Recommended)' listed first (an
    unmarked one whose text says why none is recommended passes); a question whose 'Recommended:' clause shares no word
    with the marked option while another option's LABEL does (a word in another option's description decides nothing,
    U05); and - off auto-mode and with offers on - a new cycle's
    first ask with no fresh option after a typed prompt followed this session's plan `Completed:` stamp (once per stamp;
    audit 2026-10-10 C08 / C09 / C26), an ask opening work only - a flow stop's `Result:` field, or an option naming a
    plan, task-solve, task-design, an approval or a new scope; a plain question after the cycle is none (U09); a question shaped as an approval (approve, as shown, is ready, post / file /
    publish / send this) with no chat text since the user's last typed turn that carries its subject - 200 characters or
    more naming its noun (audit 2026-10-11, session 5e550009: a staged plan and a ticket comment approved unseen) - the
    noun being the approval verb's own object (a pronoun or 'as shown' points back to the nearest phrase not after a
    preposition), a quote in the ask counting as shown only as the approval's object - in its own clause, or in a sentence
    that only presents it, three words or fewer beside it - and an option label never, 'above' a pointer only after a noun
    phrase or 'as noted' (never a comparison - 'above zero', 'above-average', 'above or below' - nor the questions or
    options of the asks themselves) needing the 200 characters too, and the denial saying to re-send the ask unchanged (usage audit
    2026-11-03 U04: 4 of 5 measured denials were of asks shown in full; the transcript can lag the ask's own message at
    PreToolUse, so a would-be denial first waits up to 1.5 s for the ask's own tool_use row and judges again - card item
    10, 2026-11-23, three denials of shown approvals in a field session - and past that text in the message costs one re-send); and a
    small solve-task close whose `Result:` line has no `review:` field (session 5e550007) - a close stating no `Size:` is
    judged on the cycle's size, read from the transcript: the newest one stated, raised by a `size check: raise to
    standard`, else spec-check's `size floor:` (a trivial floor counts, since a trivial run has no stop), only after a
    source edit this cycle and never where task-design / verify-plan / implement ran or a plan file was read or written
    (audit 2026-10-20 C37, 5e550010). The solve-task FLOW STOP FIELDS note reads the whole transcript once per session
    for the flow's marker (`guard-stop-flow-*` keeps how far it read), says nothing once the plan is stamped `Completed:`
    and a typed turn followed until a typed /task-solve, the flow's Skill call or a step skill called after that turn
    (`task-design` / `-verify-plan` / `-implement` / `-verify-code`: new scope re-enters at task-design) re-arms it (usage
    audit 2026-11-03 U08: 6 of 6 post-cycle asks drew notes), and accepts a field opening a sentence inside a
    one-line question; the same read places the stop, so the note also names a RECEIPT the stop owes and left out - `Size:`
    at a cycle's first stop (no ask answered since its marker or its new-scope prompt, an opening fresh hand-off excepted),
    `mechanics: read` at the approval (an 'Approve' option), `memories purged:` at the close (no ask answered since the
    `Completed:` stamp, or the cross close report) and `ceilings:` in the cross close report (audit 2026-10-10, T4
    cross-track), and `Repro:` at a bug cycle's stop past design (spec-check printed `bug: yes`, or a plan carrying a
    `## Repro` section was read or written; past design is a standard step, a plan read or written, or a source edit - audit
    2026-10-20 C37, 5e550011, 11 of its stops); under a live AUTO waiver a solve-task done close without the three fields is held once at `Stop`;
    no shell-result wiring since the deep hooks review 2026-10-16 dropped its async PostToolUse / PostToolUseFailure
    root-cause probe - 27,380 runs for 250 rows nobody read) - blocks a turn ending on a decision-shaped question in prose (the quality
    loop's mode and stage-close asks worded as statements included), or a 'done, next step pending' close - unless every pending item the close states is a WAIT ('still running',
    'waiting on', 'awaiting') on work this session launched that is still out and ENDS (an async Agent, one a SendMessage
    resumed, a Monitor, a background shell that is no server or watcher - B11, session audit 2026-11-27: any background command counts, `python3 tools/lanes.py run x > log`
    included, until it is older than `BACKGROUND_STALE_MS` (60 min; the call's own `timeout` bounds a foreground call and is ignored for a background one); a `background_tasks` registry shell has no age bound (the registry carries no start time), so a hung one holds until the registry drops it; re-verify 2 R2-B1's list of work that finishes (`FINITE_RE`) is gone; read from the
    transcript's newest 8MB, 2.1.6 H4 - and before it, at Stop, the payload's own `background_tasks` registry when it
    carries one: a running subagent, workflow, teammate, cloud session, MCP task or monitor, or a shell that is no server, is live work,
    and an empty registry outranks the lagging transcript, audit 2026-10-08; when
    that cannot be read, an agent / review / implementer still running or a waiter that wakes the session); a wait counts only when
    it names the running work (a report, a verdict, an agent - an approval, a go-ahead, a decision or a sign-off is a
    hand-back), a dev server, `dotnet run`, `docker compose up` or another server or watcher is no work that ends (read
    with assignments, arithmetic expansions and variable references left out - `start=$(date +%s); npm test` is a timed
    suite, `PORT=3000 npm start` a server, usage audit 2026-11-03 U07), and a
    wait on the user, a next step, 'tell me' or 'nothing reports' keeps it a stall
    (review B2, re-verify N-B2) - except that 'tell me', 'let me know' and 'ping me'
    are an OFFER when an offer word follows (if, in case, how, what, whether, about - not before an infinitive:
    'tell me whether to push' asks for the decision), and a when / once / after condition still hands back (re-verify 4 R4-M3). A HAND-BACK anywhere in the close (an approval, a go-ahead, 'let me know', a
    question to the user) wins over every wait and every text exemption (R2-M1), and a wait on the stack's own seats (a designer,
    a diagnoser, an analyzer) is a wait on work (R2-m3). Its word lists read ENGLISH ONLY (deep hooks review 2026-10-16,
    the user's ruling: the Ukrainian halves decided 4 closes in 4 weeks, 2 of them false blocks): a close in another
    language is judged only on its neutral signals (its English close labels and its shape - THE RETUNE below - the ask
    rule, the background registry), auto-mode never
    answers an ask it cannot read (`autoAnswers`, `hook-prelude-host.mts unreadable` - 30% or more of the letters outside ASCII),
    and the markers it reads stay English whatever the answer's language (alfred-interaction.md); holds ONCE a subagent that stops on a wait nobody will end ('I'll wait for...' or its own
    ScheduleWakeup) with no background work of its own; a close saying the RUN has nothing pending (the pinned line in shared-rules.json) is
    finished. A fork, subagent or worker is work that ends; a `queue-operation` row that only QUEUED a task notice
    (`enqueue`) has not ended it - the delivered one does; 'remains' is pending only in its pending forms ('still remains',
    'remains to be done'), so 'only sentry remains' is a status; and the fresh-session branch passes a close whose turn
    already ANSWERED an ask carrying the fresh-session choice (2.1.7, a consuming project's session audit). That close
    carries its paste text in a fenced block (the user's ruling, 2026-10-15: a close said 'paste the resume block above'
    with none on screen): a hand-off pick this turn (`RESUME_PICK_RE` - resume, start or continue in a fresh or new
    session, never a setting such as 'Offer a fresh session') closing with no non-empty fence is held once, `resume-block` -
    and so is a close POINTING at a resume block above (`RESUME_ABOVE_RE`) with no fence in it or since the typed turn (the
    2026-10-17 usage audit: task-solve's compaction ask promised 'the paste-ready block above', now 'the resume block ends
    this turn'). **The answer
    stays in view** (every Stop hold, `guard-stop-contract-pending-constants.mts`): the user sees only what the turn ends
    on, so each hold's text carries one of three sentences - `WHOLE_ANSWER` where the next message ends the turn,
    `ANSWER_BEFORE_ASK` where the next step is a question to the user (the whole answer as text right before it, in the
    same message), `ANSWER_AGAIN` where a run goes on - and a parked list added to a hold that already asks drops its
    own; the close's `auto:` note joins a held Stop as its fact alone (`AUTO_LINE_FACT`), with no order of its own for
    the answer. A seat's holds are exempt. `tests/stop-hold-texts.test.mts` counts every hold site, hold id, named text
    and stderr write with comments stripped, so a new one fails until it is listed with its sentence or its reason. The blind-approval wait counts the rows of the ask's own message before
    the read that judges, so a row landing between the two is judged. Audit
    2026-10-10 C15 widened both halves from measured misses, each replayed over the bundles' turn-ending closes: the
    offer shapes ('Say 'commit' when ...', 'I can X if you want', 'If you want ..., I can', 'I can X next, or',
    'My recommendation is to ... Otherwise'), `pushed` as done, a 'Not run:' label, 'never ran', 'still open', an open
    item, 'put off' and 'still building' as pending; a prose-ask block whose close also names pending work loses the
    restate escape, and the done-close escape says a deferred item either side owes goes in the ask. A 'nothing pending
    on my side' line naming the user's own run is no exit; under live work the mandated 'uncommitted for your review'
    line and a step gated on the running work ('once the agent is done') are status, a resumed seat's 'its sign-off' is
    a wait, 'your allow' is a hand-back, and a `gh run watch` ends. An answer to the user's own question listing only a
    third party's or deferred items passes, and so does the close after a fresh-session ask answered this turn. A
    confirm-ask with a negation earlier in its clause ('I couldn't confirm whether ...') is a report, no ask; and a prose
    question after this turn's two newest asks were both refused by a hook (`askRefusedThisTurn`: error results, neither
    an answer nor the user's rejection) stands with one `prose-after-refused-ask` probe row - one refusal is a fixable ask
    and still holds (U06; the C15 offer shapes stay stops). The user's No on a hook's own `ask` counts as a refusal and is no answer
    (limit H, `answersAsk` / `declinedHookAsk`): its result carries Claude Code's rejection text (`declinedByUser`, `hook-prelude.mts`),
    so it is joined to the call's block row in the hook-blocks ledger - `decision: 'ask'` on every guard's block row (a
    deny or a park says `deny` or `park`; an older secret-guard row said `mode: 'ask'`) - and the user's own rejection of an AskUserQuestion,
    which has no such row, keeps its old reading. The
    ask branch's typed-turn count follows the live `parentUuid` chain, and its stale-scope note counts `push` only in a
    git shape. Audit 2026-10-11 SD10: a line opening `Deferred by you:` is nothing owed when an ask answered THIS turn
    carries a deferral in its answer (the pinned contract with validate's close; with no such answer it is judged as
    written); an answer to an informational prompt ('Show me ...', a question) from a turn whose every call reads
    (a read tool, a whitelisted read-only shell command) passes when it states only waits and states - no step, offer of
    its own or approval hand-back; an ask just answered no longer exempts a close handing the user a NEW run-and-report
    action ('Run the pull, then tell me when it's done'); a merge, PR, remote or CI ask's stale-scope note (each half its imperative alone since the deep hooks review
    2026-10-16, the stories in `docs/baseline-rules-evidence.md`) needs a
    remote-aware read (`git fetch`, a `git log origin/...`, `git branch -r`, `gh pr`, `gh repo view`, `gh api user` -
    E-batch fn-8), never `git status`; and a production
    file the streak CREATED ('File created') beside a test edit is test-first scaffolding, not a root-cause streak. Hooks
    review 2026-10-16 (20 done-close blocks read against their transcripts: 3 right, 15 wrong; the replay of the sample
    clears 9 of the 15 and keeps the 2 right ones it reproduces): the DONE half reads `doneProse` - a done word under a
    negation ('Nothing is committed or pushed', 'isn't committed', 'nothing gets pushed') reports
    nothing done, while the pending half keeps 'not pushed' as its item - and counts a check that `passed` and the resume
    close's 'saved for a fresh session', which had read as done only through their negated 'committed';
    'nothing is unpushed or uncommitted' is a negated pending item, read only right after its 'nothing'; and the
    informational-answer exemption vetoes on the model's move or a hand-back only beside a named pending item - with
    none named, only a hand-back that puts a DECISION to the user (`DECISION_HANDOFF_RE`: 'up to you', 'your call',
    'say the word', 'when you decide') still holds the close, and a descriptive one ('tell me when it's done and I'll
    read it', 'your own login', 'it needs to come from you') does not. Two single-row causes followed, each replayed over
    all 74 Stop blocks since 2026-10-11 (3 released, all waits or records, no right block lost): `WORK_WORDS` takes a
    seat's `fixes` and `checks` ('Still waiting on the libs/ui fixes and the cheat check' under running seats), and
    `blankPast` drops a RECORD of decisions taken (`DECISION_RECORD_RE`: a line naming decisions and a past verb -
    'Decisions auto-mode made for you:' - over list items, never 'Decisions to be made') before the forward hand-back
    read, so a picked label 'Commit: commit now' is no commit handed over. Row 20 stays held: widening the 3-call
    `askJustAnswered` window to reach its answer (8 calls back) also releases right row 2 (6 calls back, whose answer
    never settled the push), and an auto-mode-close exemption would release next-step asks the user took. A tool-ended transcript read retries once after 300ms (`no-tail` probe row). Credential branch: asks for rotation ONCE per exposure (`guard-stop-contract:rotate` in `ALFRED_CODE_HOOKS_OFF` off; any ask
    answered or declined after its block is the answer, a free-text 'Other' included), judged
    on what the model was SENT - a tool result's `message`, never the CLI's stored `toolUseResult` copy (an
    Edit's `originalFile` held a JWT the secret guard had kept out of context, pilot 3) - with a short-lived link's own
    token blanked first (`withoutShortLived`, the secret guard's rule), so a ten-minute media link in a Jira read asks
    no rotation.
    A rotation to-do in prose is logged once and not held (`credentialTodo`): every sentence of the close is a product
    task or a rule (a heading or a plan table's row may stand beside them), no exposure word and no I, you, me, my or your
    stands anywhere in it, and the transcript was read; any other mention holds, and a value the model was sent decides
    first.
    Audit 2026-10-20 H9: the done-close's PENDING half reads no single-quoted span and no parenthetical right after a sha or
    a code span (`QUOTED_OUTPUT_RE`: '15f00b6c (not pushed)' quoted git's own line and held a finished close, session
    5e550012); the same words unquoted still hold. Each done-close exemption is one named entry of `DONE_EXEMPTIONS`, and
    the first that fires on a close the base test held writes one `mode: probe`, `kind: done-close-exempt` row naming it -
    the rate a change to one is measured on (C03 had no row). `status-question` (usage audit 2026-11-03 U10, 5e550013):
    the newest typed prompt is a status or time question ('How much time is left?', 'Any ETA?') and the Stop registry
    holds live work this session launched - the answer they asked for. Any typed question (a wh-word opener, or '?' after is/are/do/does/did/have/has - never 'can/could/would/will you', 'please' or 'do it') is exempt too, `typed-question` (B12, 2026-11-27), unless the reply hands a decision over ('up to you', 'your call'); a close of numbered or bulleted steps for the user that ends on exactly 'then tell me', 'let me know when' or 'tell me when it is done' (a short tail after when/once/after, never 'which one', 'if I should', 'when you want' or 'when to') is instructions, no prose ask (B13). The
    audit's second U10 close (5e550014: the user picked the login route, the close told them how) already passes through
    the answered-ask exemption and is pinned in `guard-stop-closes.test.mts`.
    THE RETUNE (3.7.1; the user's ruling of 2026-11-03: hold the judge, keep the regex, cover more): a labelled corpus of
    real closes, read on the judge's own criteria (94 labelled - the 18 replayed plus 76 sampled from 3,482), set every
    change, each citing its corpus pattern in a code comment; `docs/stop-done-regex-v2-evidence.md` holds the method and the
    counts (the 18: 6 right before, 18 after; the 94: 52 before, 87 after). The DONE half (`doneProse`) reads no done word in
    a future or conditional frame (`FUTURE_DONE_RE`: 'tell me when it's done', 'once CI is green', 'I'll mark it done'), in
    a step from before this turn (`EARLIER_DONE_RE`) or inside single quotes (`QUOTED_SPAN_RE`), nor `complete` in
    'auto-complete', and takes a first-person perfect or past of a work verb ('I've written the fix', 'I added the audit
    line'). The PENDING half reads `pendingProse`, where these are status: a record of picks taken, on one labelled line as
    well as over a list (`DECISION_RECORD_LINE_RE`; the auto-mode headings open one too), an item carried from earlier, one
    the user chose to leave ('as you asked'), one set for a later session, a list item another party or the user's own
    checks own, a 'Not run:' line saying why it cannot run here, and the diff held for review (`DIFF_HOLD_RE`, the judge's
    own release - a step gated on reporting work is still owed when the registry is empty). 'that / which remains' is
    pending only opening a clause or after a work noun, 'it / this / they never ran' is old code, and a found issue 'not
    fixed' or a check 'still red' is owed. A hand-back after 'following' / 'per' / 'given' is past, 'your own <noun>' hands
    back only an act, an approval noun heading a label is a record, and a stop announced for when the work in flight
    reports ('Once the plan passes, I'll stop for your approval') is no hand-back now. With NO transcript to read
    (`turnUnread`: none named, or gone) a `Deferred by you:` line is taken at its word, the resume hand-off (a fenced block
    naming `/clear` or a fresh session) passes as `resume-unread`, and a named wait on work ('Waiting on three fix
    agents', and an 'After that' sequel to it) is own work running; a readable transcript keeps every older reading. A
    close in ANOTHER LANGUAGE - under 70% of its prose letters in the Latin script, code spans, paths and links dropped
    (`latinShare`) - skips every English list: done is a `Result:` line or a `Progress: N of M` past 0, owed is a
    `Progress:` short of M or a `Not run:` / `Left for you:` line naming an item, only a close ENDING on '?' asked, and work
    still out in the registry or the transcript passes it (`neutral-live-work`). `Leftovers:` alone is no signal, and a
    close carrying none of the labels passes - the stated limit, never a word list; the suites build such text from code
    points (`hook-test-env.mts foreignWords`). Replayed text-only over all 3,482 closes (no transcript-backed exemption can
    run there) it holds 223 where the old reading held 448.
    THE STOP JUDGE (audit 2026-10-30 HK-22) is RETIRED (2026-11-04, decision D7): a Claude Code `prompt` hook asking Haiku
    whether a close owes a step, measured against the retuned regex on 161 labelled closes - median 125 / min 123 right,
    wrong holds up to 24, flips 24 across three runs against a bar of 132 / 127 / 20 / 8, the regex alone 122
    (`docs/stop-judge-gate-evidence.md`). Its manifest row, prompt file, generator path and lint check left in the removal
    commit; the regex done check above decides alone. THE ASK-FIXED ROW WAITS (the hooks track's minor list):
    PreToolUse hooks on one matcher run in parallel, and on `AskUserQuestion` the core lists the plugin's
    `guard-layer-table.js` first and this hook second - each a node start per ask, p50 28ms and 44ms on an 830KB
    transcript (measured 2026-10-20, this machine); since 2026-10-28 (F4) the layer gate's PreToolUse half judges only a
    layer table that never ran and configure step 1's inventory, and its paste check voids at PostToolUse - since card item 8
  (2026-11-23) it first runs at PreToolUse, after waiting up to 1.5 s for the ask's own row (measured on 2.1.330: it lands
  444-539 ms into the hook), and holds an unpasted ask before the user sees it, the PostToolUse void the net. So the layer
    gate can deny the ask this hook fixed in place: the `ask-fixed` row waits in
    `guard-stop-askfixed-<session>.jsonl` (hook temp dir) with the call's `tool_use_id`, and this hook's next ask or Stop
    writes it once the call's result is on disk (`toolResultOf`, a 4MB tail) - dropped when that result is a hook's denial or the user's No on a hook's `ask` (the layer gate's ask row carries the call's `tool_use_id` and `decision: 'ask'`, the stop contract's own rows' form, `blockRow`; a deny row has no `decision`), written as it stands past a
    day - and a fix in place spends no deny marker (only a deny does, so a sibling's denial never costs the re-sent ask its
    own).
    Two LOG-ONLY probes (2026-09-25 - the habits skills lean on their descriptions and the flows that load
    them, and the misses are counted, never held or injected): a done claim over a turn's source edit
    (file tool, a shell write on the whole shell route, or a navigation `rename_symbol` / `safe_delete_symbol` credited to
    its declaring file - R8) writes one `done-gate` row per turn - `unrun` when nothing ran after the edit,
    with the skill load, the project's test markers and any instruction line against running tests
    (`guard-stop-contract:done` in `ALFRED_CODE_HOOKS_OFF` off). The `root-cause` / `test-first-red` rows a red run's streak wrote went with the
    shell-result wiring (deep hooks review 2026-10-16); `analyze-usage.js --hook-blocks` still resolves the ones older
    ledgers hold. A run is red only on the RUNNER's verdict (a failing count, `not ok N`, Nx's 'Failed tasks:'). A close dismissing a
    failure ('pre-existing', 'unrelated to my change', 'flaky', 'skipping tests for now') in a turn with a red
    run, a skipped test or an added skip marker writes one `rationalization` row per turn. Two flow probes, the same
    log-only footing (audit 2026-10-10, T4 cross-track): a turn that loaded habits-execution-strategy with no `Execution:`
    line after it writes one `execution-line` row, and a source edit under a new prompt after this session's plan
    `Completed:` stamp, with no new plan file, one `post-close-edit` row per stamp. A third, once per session: edits
    across 2+ files with no habits-execution-strategy load before the first, read from the same whole-transcript flow
    state, one `no-execution-strategy` row (audit 2026-10-11, session 5e550015: 21 Edits over 5 files, never loaded) -
    counting only source files inside the project (no plan, docs root, `.claude`, `.alfred` or scratch file), settled by an
    `Approved:` plan read before the first edit, and a mode-naming ask after the load is the `Execution:` line (audit
    2026-10-20 C08: the probes fired on every flow run that edited its plan). An auto-answered solve-task stop gets the
    stop-field notes before it returns (`flowFieldNotes()`, C04), and an approval after this cycle's task-verify-plan
    owes the gate's `Passes:` line (5e550016). A read-only survey loop (`$(...)`, for / if / assignments judged as the
    commands they run) answering the user's question is no done-close stall (C03), and since the user's ruling of
    2026-10-20 neither is a write under a TYPED question (the prompt's last line ends on '?' and is no 'can / could /
    would / will you' request): the own-move, hand-back and pending-step vetoes still hold it.
    Fresh-session offer on a clean close past the window's ABSOLUTE trigger:
    `ALFRED_CODE_CONTEXT_WINDOW_FOR_1M` (default 400000, a window of 1M or more), `_FOR_300K` (280000, 300k up to
    1M), `_FOR_200K` (180000, 200k up to 300k); `0` switches that tier off; seeded absent-only (2026-10-16, the user's ruling:
    renamed from `ALFRED_CODE_FRESH_SESSION_1M` / `_200K`, the 150000 seed moved to 180000, `_DEFAULT` retired - every
    window lands in one of three tiers - and `ALFRED_CODE_DEFAULT_CONTEXT_WINDOW` renamed `ALFRED_CODE_CONTEXT_WINDOW_DEFAULT`;
    `meta/migrations.json` carries each). The window is the session model's own capacity from ONE table (its FULL id's row in
    the shipped `model-windows.json`; no id suffix, carry or settings alias is read - the settings `model` key holds `sonnet`,
    which named no row, the user's report of 2026-10-21), never declared. A session with no tier - an unlisted or not yet known
    model, a window under 200k, a tier variable unset or garbage - takes `ALFRED_CODE_CONTEXT_WINDOW_DEFAULT` as the TRIGGER
    itself (seeded 180000; the user's ruling of 2026-10-21 - it was a WINDOW, seeded 300000, before, and `migrations.json`
    moves that seed); it is never a window and never an auto-compact window (`fresh-session-window.mts compactWindowSeeds` seeds a
    model under 200k nothing). So the whole off switch (`FRESH_OFF`) is all four keys at `0` - the walk's fresh-session
    question carries the DEFAULT as a rider of the 1M row, and an update carries a stack-seeded or absent DEFAULT to `0` where
    the three tiers already are (`off_settings_env`, `settings-env.mts offWithTiers` - a typed value stays) - or
    `ALFRED_CODE_AUTO_COMPACT=1`. The id is the newer of two: the `model` SessionStart and `to_model` PostModelSwitch hand
    `guard-fresh-session-start.js` (saved per session in `<data root>/state/sessions/models.json`, the newest 40; the
    only id before the first reply) and the transcript's last model row. A known window is only LOWERED by two measured facts (audit 2026-10-10 C08): the install's
    documented auto-compact window (`CLAUDE_CODE_AUTO_COMPACT_WINDOW`, else the highest settings file naming one - its
    `modelSettings` entry for the model first (matched as `modelKey` does: dated, `[1m]` and provider ids too), then its top-level `autoCompactWindow` - the USER file's included, 'Scope:
    Any file' with no model limit in the settings reference; the Opus 5 / Fable 5.1 limit is `effortLevel`'s, audit HK03)
    and 90% of the lowest automatic compaction this project recorded for the model
    (`<data root>/state/sessions/compact-points.json`, 30 days). Claude Code's IDLE compaction (about an hour after the
    last reply, before the prompt cache expires; `idleCompaction` left at its default, nothing seeded) is no such point
    (2026-10-30, the user's must-hold: it never lowers the trigger nor the status file's `resumeAt`). Its boundary says
    only `trigger: auto`, and its notice row (`system` / `informational`, 'Compacted while idle ...' in the terminal,
    'Compacted using a summary written while you were away ...' in VS Code and the desktop app) lands after the
    compact start's hooks run (hooks 14.795, notice 14.804 on a 2026-10-23 transcript), so the hooks judge by timing
    (`hook-prelude-idle.mts idleByTiming`: 50 min or more from the last main-thread reply to the compaction's start, no row
    since that could start a model call - a local command and a `!` line cannot, a tool result can - and the context at
    or over `CLAUDE_CODE_IDLE_COMPACT_MIN_TOKENS`, else 200,000). That VERDICT decides COMPACT-STATE's `trigger: auto
    (idle)` and the compact start's line (no fresh session, no hold); the HOLD - the 50-minute gap alone, since
    PreCompact's count runs 1-5k under the boundary's `preTokens`, or an unknown gap: a last reply with no time, no
    reply at all, or a boundary with no time (R133; never CALLED idle, so `trigger: auto` stays) - marks the point `held`, which counts toward no
    trigger until `fresh-session-settle.mts settleCompactPoints` reads its transcript: once per process, one binary-searched
    window per run of points under 15 min apart (never the whole file - real ones reach 214 MB; 32 MB a window, 64 MB a
    pass, the rest waiting for the next; a later window reads only the room the pass has left and, cut by it, decides
    nothing - R130; a transcript that cannot be read, a directory among them, skips its run and the next settles - R131;
    a session named like a device, `CON` or `nul`, is never opened - R132), a point decided only once that read reached past it (a
    probe inside a row of over 1 MB takes the nearest timestamp behind it), the notice drops it, a boundary 30 s past
    with none settles it, and an UNTIED point (no transcript 10 min on, no boundary while the session went on 10 min, or
    an hour on with no boundary or no read reaching it) is dropped - a kept one could hold a wrong trigger 30 days, a
    dropped true one costs only until the next real compaction. The final review of 2026-10-30 measured the window rule:
    one read per transcript, cut at 32 MB, had dropped 22 of the 40 true points a 214 MB session left; per run, all 40
    settled over three passes. Points an older release recorded are judged the same way on the first reads; `analyze-usage.js` labels
    the event `(auto, idle)` and ends the session span before it. The TIER is the model's own window (its table row; no row is no tier): a lowered window only clamps the trigger inside it, so a 1M model under the 400k window the installer seeds
    keeps its 1M trigger, held at 360k - tiering by the lowered window had dropped it to the 300k DEFAULT trigger of that time (2026-10-14). A context read stops at a `compact_boundary` row (unknown until
    the next model call), and the model id read widens to 8MB and takes the harness's `model` attachment row. A key matches its id, a dated snapshot, a Bedrock version, the `[1m]` suffix and a provider prefix, never a point release: `claude-opus-5-5` took `claude-opus-5`'s row until every model got its own (2.1.5 M6, which added Opus 4.5 and Sonnet 4.5 at 200K). A trigger at or above its window is clamped
    inside it (90% of it). The offer fires only
    when a fresh session pays back with the cache warm (THE VERDICT below),
    re-arms at 1.5x growth - counted from its own block or the newest fresh-session ask answered in ANY turn, at that
    ask's carry (`fresh-session.mts` `freshAskAnsweredCtx`; audit 2026-10-11 SD11, 5e550015) - and never mid-response. THE
    POST-CYCLE RE-OFFER (usage audit 2026-11-03 U13: a decline made while a plan cycle closed held the next scope at the
    full carry): after a plan's `Completed:` stamp with a typed turn after it (`flowState`), a clean close under the step
    re-offers ONCE per stamp - unless a fresh-session ask was answered after that typed turn (`freshAskAnswered`, the
    answer row's byte offset); every Stop offer made in that span writes the stamp's offset to `guard-stop-fresh-*.cycle`,
    so the next decline falls back to the step (`fresh-session-post-cycle` block rows). `REOFFER_GROWTH` and the block
    record's path (`stopOfferFile`) live in the engine, which the tick hold reads too. A long-idle or long-span session takes the same
    offer under the window (the clock note, `ALFRED_CODE_FRESH_SESSION_AFTER_HOURS`: an hour count, `0` off; at the
    seeded `cache` the note keeps 2h, `CLOCK_HOURS`, since it judges the session's span too). The offer waits
    while work this session launched is still out (it said 'the work in this turn is finished' 3s after a verifier left).
    THE VERDICT (the cache-aware design of 2026-10-28; the user's report of offers near 100k with the prompt cache warm):
    every route that offers, recommends, holds for or demands a fresh session asks `fresh-session-verdict.mts` `freshVerdict(ctx)`
    (`worthResuming` returns its `pays`; the 40% rule, `MIN_RECOVERABLE_SHARE`, is retired). The floor F is the
    session's first main-session assistant row with a usage (`coldFloor`: forward in 512KB chunks to 8MB, a row that
    straddles a chunk read whole, never a sidechain or `<synthetic>` row - the old single 512KB read found none in 93 of
    212 sessions, whose first reply sat 511KB to 1,159KB in, and answered yes at any carry). A fresh session carries
    G = F + R (`RESUME_READ`, 13,000: what a resumed session re-reads). With r the session model's cache read rate
    (`CACHE_READ_RATES`, thousandths of the input price: 50 for claude-opus-5-5 and claude-sonnet-5-5, 25 for
    claude-fable-5-1 and claude-mythos-5-1, 100 for any other model or none; held to `meta/model-prices.json` by a test),
    w its TTL's write rate (2000 for 1h, 1250 for 5m; the newest usage row's `cache_creation` split, else 5m) and P the
    payback window (`ALFRED_CODE_FRESH_SESSION_PAYBACK`, a whole number 0 to 1000, anything else 30, unseeded, `0` no
    offer), a fresh session pays when ctx > G and G x (w - r) < P x (ctx - G) x r - integers, so the comparison is exact
    (claude-opus-5-5, 1h, F 79k: no at 211,600, yes from 211,601). A carry of 0, an unmeasured floor and P 0 never pay.
    Every route is priced WARM: each one speaks after the request that would have met a cold cache (the idle-gap offer
    rides that prompt, the holds deny a later call), so the carry is cached again when the choice is put; a block of the
    prompt itself would be a new interaction. The texts state the price ('... a turn re-reads it at <r>x the input price.
    A fresh session restarts at ~<F>k, written new at <w>x, and pays back in about <N> messages'), never 're-sends all of
    it'. The compact and idle holds pass a changing call at a carry of 0 without spending the hold, so the first call
    with a reading is judged, and a hold whose verdict does not pay releases (`not-worth-resuming`). Each route that
    reaches the verdict writes one `mode: probe`, `kind: fresh-verdict` row per session, route and value of `pays`
    (route, ctx, floor, ttl, ttlFrom, version, readRate, readShare, breakEven, payback, resumeRead, the old 40% answer
    as `share40`, and `unattended` when nobody was at the terminal) - the rows the design's reopen list reads. CHECK 15 (the ask branch): a single-select question carrying
    a fresh-session HAND-OFF (`isFreshHandoff`: a label opening on Resume, Start, Continue or Build that moves the work
    'in a fresh session' - or a new one, or a chat - with no 'no', 'not', 'never' or 'without' before it; 'Build the new
    session expiry check', a setting such as 'Offer a fresh session' and capture-usage-report's 'Hand off to a fresh
    session' are none) where the verdict does not pay has it dropped in place, the mark moved to the first option left,
    the not-pay text as the note and one `fresh-ask` verdict row; a question of hand-offs alone is left as written, and
    one the drop would leave with one option is refused once, naming the option to take, and left out of the re-send.
    It stands down for `guard-stop-contract:fresh-ask` in
    `ALFRED_CODE_HOOKS_OFF`, `FRESH_OFF`, a live auto-run stamp of this session, nobody at the terminal, a seat, no
    measured carry or floor, a multi-select question and a newest typed prompt naming a fresh or new session, chat or
    conversation, `/clear`, clearing the context or starting over. The
    numbers check reads hand-offs only. The skills list the in-session option first and mark the fresh one only where a
    hook's text says it pays. The measurements are `docs/fresh-session-cache-evidence.md`.
    THE SCORING BACKSTOP (mode-output-scoring, spec 2026-10-24 5.9): while `scoringState` is usable (a loadable skill copy,
    neither hook nor its `scoring` part off), a close that owes a `Scored:` line and lacks it is held ONCE per typed prompt.
    One `walkBack` pass reads back to the cycle's opening row - the newest typed row that is no harness prompt, compaction
    summary or `Stop hook feedback:` row - so a grader's notification turn stays in the cycle. The evidence: T1 a Write of a
    `.draft.md` in this session's scoring folder (on, or the cycle stacked); T2 a plan Write under the docs root's
    `work/plans/` (on, `designer-plan` listed; not where a draft was written, a plan reader - `task-implement`,
    `task-verify-plan`, `task-verify-code` - ran, or the loop released that `target:`); T3 a findings write whose `Cause:`
    is set, or a diagnoser seat that settled (on, `root-cause` listed); T4 a typed stack naming `mode-output-scoring` (on
    or off; a `/mode-output-scoring` line carrying only a `--mode-*` token is no stack, nor is a mode command line; nor
    is one that also names `habits-adjust-agents-md`, which grades nothing - sc-8). A `Scored:` line clears the newest trigger only when a `rounds.log` of this session's folder or a `self-*` one
    holds a `released` / `final` line written since the cycle opened (2s slack); a typed one is no receipt and writes one
    `scoring-receipt-unbacked` row. The `SCORING-HELD-<session>` marker holds the cycle's key (the row's uuid, else its
    timestamp, else its hash), and the check sits BEFORE the `stopHeld` exit, so a rewrite after this hook's own hold for
    another reason is still judged while the marker keeps it to one hold. A live `output-scoring` seat in
    `background_tasks` is the loop's own wait, never held - with no registry sent, an async `output-scoring` launch the
    transcript holds with no notice that ended it is (sc-5, the launch scan `liveBackgroundWork` reads); a seat's Stop and
    a transcript-less Stop judge nothing; no opening row writes one `scoring-cycle-unread` row while the scoring is on, none
    while it is off (sc-11). The hold's block row names `branch: scoring` (AC11, AC14, AC16, AC17,
    AC19, AC24, AC25; `guard-stop-closes.test.mts`, 'scoring backstop'). THE SEAL (5.11): an `output-scoring` seat's report
    names its score file on one of its first three non-empty lines (`*` and backticks dropped; a line or two of preface,
    sc-10); PreToolUse `SubagentHandback` - or SubagentStop's
    `last_assistant_message` for a run with no hand-back, before that route's `stop_hook_active` exit - writes it as
    `seal: sha256 <hex>` then the report as delivered, only into this session's scoring folder (both sides realpathed, so
    macOS's `/var` is `/private/var` and a symlinked parent leads nowhere), only a `.score.md` that does not exist yet
    (`wx` - a second delivery never rewrites it), one `scoring-seal` probe row either way; the hand-back is never delayed
    or denied, and `scorecard.js grade` fails a card whose seal is missing or broken with exit 3 (AC18, AC22). The seal
    is written before a sibling hook's verdict on the same hand-back, so a deny of it would seal an undelivered report:
    docs-session, the one sibling that denies a hand-back, asks only a seat whose own writes changed a watched file, and
    the scoring seat holds no write tool (audit 2026-10-30 HK-28, ruled not reproduced; the replay is in
    `docs-session.test.mts`).
    A seat that hands back with a background shell its report does not name is held once per shell (`leftoverHoldText`);
    the hook stops nothing.
    PLAN FOLDERS (PF1, 3.12; R23-R25): the flow state is `v: 11`, a kept `v: 10` read again from the start. A folder
    plan's close is the RESULT of a shell call whose command runs `plan-status.js ... complete` (`completeCall`, the
    newest such call's id): its `plan-status: complete ok - plan <id> (<rel>)` line sets what the flat `Completed:`
    stamp sets, with `completedPlan` `<rel><id>.md`, and the same line echoed under any other call closes nothing; the
    'new plan after the close' test compares path tails. A frozen Markdown holds no `Completed:` line, so the ids a
    plan call's result showed completed are kept (`closedPlans`, newest 20) beside the newest folder plan a Read or
    write named (`planTouched`), and a `## Repro` head marks nothing while that plan is closed - a closed bug plan owes
    no `Repro:`. The flat stamp read stays, marked.
  - `guard-fresh-session-start.js` - denies the MODEL's own PreToolUse `Skill` call on a
    `disable-model-invocation` skill (read from its frontmatter - the personal copy first, then the project's, then the
    running plugin's own root, then the plugin caches newest version first, the order Claude Code resolves a name in, M10;
    the caches under `CLAUDE_CODE_PLUGIN_CACHE_DIR` when it moves the plugins root, trimmed, else `<config dir>/plugins`,
    READER-2; the user's slash turn is untouched;
    a plugin COMMAND and the router skill too - `commands/`, `setup-plugin/commands/`, `setup-plugin/skills/` - audit
    2026-10-08: the guided commands - six since setup merged into init, 2026-10-17 - and `alfred-code` were never resolved;
    a plugin COMMAND is read only under its plugin's namespace, since a bare name is a personal or project command or a
    built-in - audit 2026-10-20 H10: the built-in `/init` reached the Skill route as `init`, matched the core's flagged
    `commands/init.md` and was denied; a plugin SKILL still answers to its bare name), denies the same call to Claude Code's BUILT-IN `code-review` /
    `security-review` (bare, a leading `/` stripped) when no skill of that name sits where `skillHeads` looks and ours is loadable
    (`oursLoadable`: a personal or project copy that `skillOverrides` neither turns `off` nor leaves `user-invocable-only` -
    never the core's own `stack/skills` source in the plugin cache, so the skew window before update passes; final review
    2026-10-22 I1), naming
    `/review-code` / `/review-security` (one block row, `branch: 'builtin-review'`; a namespaced call, a personal, project or
    plugin copy of the name, the user's typed expansion and `guard-fresh-session-start:builtin-review` in
    `ALFRED_CODE_HOOKS_OFF` pass - the user's ruling of 2026-10-22, 'Stop the model using theirs'), and
    offers a fresh session before a deliberate orchestration run (capture, loop, solve flow, review,
    guided walk; only the `alfred-code:` namespace is stripped, so another plugin's `other:task-solve` is not one) when the
    context is past the window trigger OR (slash route only) this session already
    TYPED a run (one that made two tool calls - a one-turn model-gate refusal is no run, audit 2026-10-20 C13) - a Skill call is a phase of a run in flight, and harness-written user rows are no turn. The size offer
    stands until an ask is answered after it (its file records the transcript size; a retry with no ask between was a
    soft gate), and a Skill call whose turn already ANSWERED an ask carrying the fresh-session choice (task-solve's stop
    asks) is not offered again - `freshAskAnsweredThisTurn`, one home in `fresh-session.mts`, the stop contract's too. The
    same Skill route holds a GATED solve-task cycle's stops once per step call (audit 2026-10-10 C19): where spec-check
    printed `path: gated`, `task-verify-plan` waits for an answered ask or typed prompt after `task-design` wrote the plan,
    and `task-implement` for one after `task-verify-plan` - the whole transcript read in 4MB chunks on those two calls; a
    seat and nobody at the terminal (an AUTO waiver) pass, and the second call passes with a `gated-stop` row (corpus: 58
    gate / build calls, 1 held - the audited miss). Routes:
    PreToolUse `Skill` BLOCKS; `UserPromptExpansion` INJECTS for slash-invoked runs (2.1.5 M14: the event fires on a
    typed command and names it in `command_name`, the typed prompt settling a plugin command's namespace; its matcher, a
    regex with no colon, lists the orchestration commands, so no ordinary prompt spawns it; never blocks - a blocked
    expansion shows its reason to the user only; the chained offer is spent only once an ask is answered after it, so a
    double-submitted command re-injects on the live branch); `SessionStart` (every source saves the session's `model`, and
    `PostModelSwitch` its `to_model`, then leaves - the 2026-10-21 ruling above) with the source `compact` - an AUTOMATIC compaction
    only, a typed `/compact` gets just the two lines below - names the summary's 'continue without asking' line as
    superseded and leaves a one-shot HOLD (`guard-fresh-compact-*`): the first changing call after it that this hook is
    wired on (`Write` / `Edit` / `MultiEdit` / `NotebookEdit` and the shell route - both rows fold into their
    dispatcher, which runs the hook in-process, one process per call (2.1.5 M3) - `Agent` / `Task`, a `Skill`) is denied with this session's measured
    carry and cold floor until an ask is answered or the turn writes 'single short step' - or (AC-6, session 5e550017: held
    after 9.8h idle for ~3 messages under a quoted ~26) 'fewer messages than the payback: <what>, ~N messages' with N under
    the break-even the denial recorded in the hold (`payback`; said before any denial, the form alone counts; a
    `fewer-than-payback` release row) - every hold text and the compact start name both exits, released with no deny when a
    fresh session would not pay back (THE VERDICT), nobody is at the terminal, a seat made the call or it has denied twice (audit
    2026-10-10 C09: the injection alone lost to the summary line in six sessions), plus two lines: answer in
    the language of the user's prompts (unless a loaded skill sets it), and re-read a live plan file's header first. `PreCompact` writes
    `<data root>/state/sessions/COMPACT-STATE-<session>` first (one per session, so a parallel session's PreCompact never
    overwrites it - loading audit 2026-10-21 G10; the compact start still finds an older shared `COMPACT-STATE`) (the live plan, the newest orchestration run with its route and SKILL.md path,
    the open flow stamps with their ages, the files this session wrote, no model call) and records an automatic
    compaction's context in `compact-points.json`; the compact start points at the state file - and, for a SLASH run,
    says to re-read its body, which the harness re-attaches only for a Skill call - even with every fresh-session offer off.
    `UserPromptSubmit` carries only the idle-gap offer: the prompt that ends a gap past the IDLE WAIT since the last
    main-conversation reply (a sidechain row is a seat's) injects the ask once per gap (`guard-fresh-idle-*`), with
    the carry and cold floor, when a fresh session pays back with the cache warm - never for a task notice, a seat, a carry past a compaction
    or nobody at the terminal (audit 2026-10-10 C09: a next-day resume ran 14 messages at 289.9k unoffered). The
    injection was spent on a question answered from context (audit 2026-10-11 SD11, 5e550018 / 5e550009), so the gap
    also leaves the compaction route's one-shot hold marked `idle` (a compaction hold already standing is kept): a
    shell call that writes nothing passes it, and the first CHANGING call is denied with the numbers (`idle-hold`
    rows), released exactly as the compaction hold is. The compaction hold passes a shell call that writes nothing too,
    idle or not (audit 2026-10-20 C12: a read-only `cat COMPACT-STATE` was the first post-compaction call and forced an
    ask); a changing call after an `AskUserQuestion` whose answer came past the idle wait arms the idle hold
    once per ask (C49: an ask answered next morning never reached the prompt-route offer) - never one that puts the
    fresh-session choice itself (`fresh-session.mts isFreshAsk`, the `FRESH_ASK_RE` test every answered-choice reader
    makes). The ask route's hold records the ask it answered, and a prompt the user TYPED after that answer releases it
    (`typed-after-answer`, usage audit 2026-11-03 U15-1: the user is back, and the prompt route judges that prompt's own
    gap); a harness prompt and a `Stop hook feedback:` row are nobody typing. Both idle routes keep the RE-OFFER STEP the Stop and tick routes keep (`grownSinceAnswer`): no offer and no
    hold until the carry has grown `REOFFER_GROWTH` (1.5x) past the newest fresh-session ask answered in any turn, 'Continue
    here' included (`freshAskAnsweredCtx`, which parses only answer and ask rows). Review fix pass, run B, M4: with the
    5-minute wait a 'Continue here' given after the wait read as a new slow ask, armed the hold again and denied the
    next change at once, and every 5-minute gap on a paying carry re-offered the choice just declined. THE IDLE WAIT (usage audit
    2026-11-03 U16: the seeded 2h waited past the cache on every route, so the gap's first message had paid the cold
    re-write long before the offer) follows the prompt cache: `fresh-session-verdict.mts idleWait(usage)` takes the life the
    reply before the gap wrote - the last reply on the prompt route, the ask's own on the ask route - through a HOST
    ADAPTER, `cacheLifeOf` (Claude Code's reader takes `message.usage.cache_creation`: `ephemeral_1h_input_tokens` is
    1h, `ephemeral_5m_input_tokens` 5m; Cursor and Codex keep no such record, so no reader); both zero or absent, or a
    host with no reader, is the neutral fallback, 1h. `ALFRED_CODE_FRESH_SESSION_AFTER_HOURS` is seeded `cache`
    (anything not an hour count follows the cache, `afterHoursOf`), an hour count overrides on every host and `0` is
    off; `meta/migrations.json` `idle-wait-follows-the-cache` moves the stack's own old seed `2` to `cache`, ledger-aware,
    so a typed 2 stays. A subscription gets 1h, credits, an API key or a cloud provider 5m, a subagent 5m, and
    `promptCacheTtl` / `CLAUDE_CODE_PROMPT_CACHE_TTL` pick one (code.claude.com/docs/en/prompt-caching, verified
    2026-11-03); Claude Code's idle compaction runs on the 1h cache only, so it lands inside that gap first and the
    offer reads no context past it (IDLE_NOTE). The texts print a gap under an hour in minutes (`gapText`), and the
    `idle-gap-offer` row carries `wait` (setting, cache, fallback) and `waitMin`. THE TICK HOLD (usage audit 2026-11-03
    U13: past the trigger the offer waited for a Stop, and a build that ticks its plan card by card emits none between
    tasks, so the next task ran at the full carry): a main-session `Edit` / `MultiEdit` / `Write` on a `plans/*.md` file
    whose added text carries a `status: DONE` line is judged at PreToolUse (`tickCall`, a path test and one regex; the
    plan on disk is the text before, `planAfter` the text after). A card that turned DONE leaves the same one-shot hold
    marked `tick` (with the plan path, the carry and the task) unless: no card is left open or the edit writes
    `Completed:` (the finish step and the Stop's close are next); a card IN_PROGRESS before is still open after and has
    no `needs:` line (a seat is building it - a parked card is no flight); the offers are off; the carry is at or under
    the trigger; it has not grown by `fresh-session.mts REOFFER_GROWTH` (1.5, shared with the Stop branch and the idle routes) since the
    newest offer of any route - the Stop's blocked carry (`stopOfferCtx`, the file the Stop branch writes), the newest
    answered fresh-session ask, the tick's own last arm (`guard-fresh-tick-*`); or a resume does not pay (route `tick`).
    Nobody at the terminal (a live AUTO waiver included) writes an `unattended` `tick-offer` row instead; a standing hold
    is kept. The hold passes the plan's own edits (the Resume line and the Decisions ledger come after the tick) and a
    shell call that writes nothing, and denies the next change with the task, the plan path, the Resume line as the plan
    holds it at the denial and the priced ask (`tick-hold` rows); it releases as the others do, and also once the Stop
    branch has blocked at the hold's carry or past it (`offered-at-stop`). A seat's tick arms nothing. Cursor and Codex
    have no PreToolUse payload this reads yet, so the tick hold is Claude Code's alone. A compaction point more than
    5% over the configured `autoCompactWindow`, in a session launched after the settings file was written (one a /clear started never counts, 2026-11-19), makes
    `autoCompactWindow()` return null - the hook says once that the window was not honoured and names `/autocompact`
    (C10: a 350k value in `settings.local.json` compacted at 466.8k-469.7k in three sessions; cause unproven, the docs
    name no local-scope rule). A user-scope file is named `~/`-relative with `/`, never by its whole path (audit 2026-10-20,
    the hooks track's minor list).
    PF1 (3.12; R27, R28): on a plan folder the tick is a shell call of `plan-status.js done`, judged BEFORE it runs,
    so it arms only when the task it names is `in_progress` or `blocked` in `status.json`; a hold whose task is not
    `done` on disk when the next change arrives is dropped with one `tick-hold` row, outcome `not-landed` (the done
    was refused). Every shell call naming a plan also runs `session-status.mts onPlan` here (THE STATUS FILE, under
    history-session). Measured on macOS, `shell-guards.js` PreToolUse Bash, 20 runs each: a plain `git status --short`
    median 57.6 ms, a plan call with the status file already naming the plan 61.0 ms - 3.4 ms more. The flat
    Edit-of-a-card tick stays, marked.
  - `guard-cross-project-write.js` (PreToolUse `Read`/`Grep`/`Glob` (the read half, below) + `Write`/`Edit`/`MultiEdit`/`NotebookEdit` + the shell route + a filesystem server's
    `write_file` / `edit_file` / `create_directory` / `append_file` by `path`, `move_file` on both its `source` and `destination` and
    `copy_file` on its `destination` alone (a copy only reads its source), under any
    registration name - audit 2026-11-03 SYS-02, the write half of HK-26, and batch 74 for the last two; one more node start on those calls only) - a write outside
    the project root is blocked (file tools and shell routes: redirection, `tee`, in-place `sed`/`perl`,
    `cp`/`mv` destination, `rm`/`unlink`/`shred`/`trash`/`trash-put`/`mkdir`/`chmod` (E1-2c), `git -C <other>` mutating, `cd <other>` then a write);
    the change goes to a task card under `<docs-path>/work/cross-project-tasks/`.
    A `find` that deletes or edits past the boundary asks as the same `rm` does. One that follows links (`-L`, `-follow`)
    and writes asks as `critical`, and a link that leads out of the project is judged where it lands.
    A read past the boundary asks too, through the read half (THE READ HALF, below). THE WORKSPACE IS
    THE BOUNDARY (the owner, 2026-11-11): a project joined to a workspace writes anywhere under the workspace's TOP member
    - the root, a sibling, a project below - with no ask (`workspaceTop`: the last member of `layout.workspaceChain`, real
    path; the switch off, a parent whose record does not point back, a record that cannot be read and a top that
    holds the home folder each leave the project as the boundary; the memory folder of a member ABOVE the project stays
    shut, R8 - a sibling's in-tree `autoMemoryDirectory` is not read and is inside the boundary). The grant is the
    parent's `children` entry, so a stale one (a folder removed and cloned again under the same name) grants writes. Past the boundary the main session gets the ask. A shell `cp` / `mv` or a filesystem-server write into a folder an `Edit(...)` deny rule names (the project's two settings files and the account's) also asks, never blocks (`denyAsk`, block branch `deny-rule`): the rule stops only Claude's edit tools, and `acceptEdits` runs the shell copy unasked. A settings file that cannot be parsed asks only for a write into a member's or a granted folder (`deny-unreadable`). A git write asks the same way (2026-12-19, the user's word to widen item 9): `restore <paths>` and `checkout -- <paths>` judge each path beside its base folder - the `-C` folder, a `--work-tree` (resolved against `-C`, as git does; the work tree itself is judged as a checkout too) or, with neither, where the shell stands (a `cd` anchor, an absolute or `../` path) - through `gitPathWrites` (`shell-writes-verbs.mts`), pushed as targets by `writesOf` with `covers: true`. A variable base (`R=<root>; git -C $R restore <path>`) is joined and expanded like any path; an unassigned one is left unjudged, as `cp` leaves it. A `covers` target asks when it lies under a rule's folder or holds one (`git -C <root> restore .` or `restore .claude` writes the store below it); `restore src` with no store under it asks nothing, and a write inside the workspace is allowed as before. `git reset` with paths, `--soft` or `--mixed`, and `git restore --staged` with no `--worktree` write the index only and change no file, while `reset --hard`, `--keep` and `--merge` rewrite the tree but name no path, so they pass unread; counting the index-only forms held the docs-session stop on `git reset HEAD src/a.cs` and asked the rule-store question on `git reset HEAD <rule>` (the user's ruling, final fix wave). Not read, so these pass as before (each pinned in `guard-cross-write-deny-rules.test.mts`): a `checkout <path>` with no `--`, a pathspec with magic (`:(top)x`) or fed by `--pathspec-from-file`, an unquoted glob pathspec (`restore .claude/sk*`), an `xargs ... git restore` (its paths come from the input), `git stash push -- <path>`, and the other path-writing verbs (`rm`, `mv`, `clean`, `apply`, `stash`), and a `GIT_WORK_TREE=<dir>` assignment before the call (it is no base for the paths).
    A SUBAGENT (the payload's `agent_id`) is refused there with no ask (`seatRefusal`: stop the change, report what must
    change and where): no prompt is put and nothing a user typed or wrote opens anything
    for it, in the plugins tree too; `ALFRED_CODE_ALLOW_WRITE_OUTSIDE`, session scratch and the account dirs stay open
    to it, and a command the guard could not read (a script past the scan budget, an unread alias) is refused for it
    too. Cursor: not measured - a Cursor payload naming no
    `agent_id` is judged as a main session. A shell path is
    anchored at the payload's `cwd` (the Bash tool's persisted cwd, as the rm and config guards read it; a missing,
    relative or vanished one is the project root), a file-tool path at the project root (audit 2026-10-08). Session
    scratch (the harness root `/tmp/claude-<uid>` listed on its own, so a project kept under `/tmp` still reaches it),
    `~/.claude` / `~/.claude-<name>`, a relocated `CLAUDE_CONFIG_DIR` and `/dev` stay writable - except each account dir's `plugins/`
  (minus `plugins/data/`, plugin state) and the running plugin's own root (`CLAUDE_PLUGIN_ROOT`), where the installed
  guards live: a write there, or a removal of a folder holding one (a `~/.claude-<name>` holding a `plugins/` included),
  asks the user, 'No' recommended, and is opened only by the user's Yes at that prompt or an `ALFRED_CODE_ALLOW_WRITE_OUTSIDE` entry
  naming the tree or a folder in it - never a broader one (the ~/.claude
  gap, the user's design of 2026-11-03; block row `plugin-code`). It runs in EVERY project, under every stand-down (a repo
  never set up, the opt-out, `minimal`, a Cursor host - only the plugin copy beside a copied twin leaves it to the twin),
  since every project runs one installed copy (the user's ruling of 2026-11-03): stood down, the guard judges that alone,
  asks nothing of an unread script, and writes no block row in a repo never set up. A folder right under `plugins/` named
  after a plugin the account's `installed_plugins.json` lists passes (claude-hud's `plugins/claude-hud/`; never the
  core's name, never one Claude Code keeps there - `cache`, `marketplaces`, `store`, `synced`, `repos`, `.trash`); paths compared as REAL paths in their on-disk
    letter case (the native realpath, and on win32 a case-folded compare as well - M9); a Git Bash mount path (`/c/...`,
    `/cygdrive/c/...`) is translated first (`shell-writes.mts` `nativePath`, held in `shell-writes-constants.mts`, the one home every path-resolving guard
    requires - 2.1.5 M8). A write past the boundary asks the user, every time
    (no `CROSS-WRITE-ALLOW` receipt is read since 2026-11-25); the user's list opens a second tree permanently - THE USER'S LIST
    (plan outside-allowlist, 2026-12-22): `userAllowances` (`guard-cross-project-write-allow.mts`) merges `ALFRED_CODE_ALLOW_WRITE_OUTSIDE`
    (read exactly as before: split on `path.delimiter`, `expandTilde`, `realish`; no refusal rule applies to it) with the `AllowWriteOutside`
    key of the project's own `variables.json` (`layout.allowOutsideOf`: an array of at most 64 absolute or `~`-rooted one-line strings; one bad
    item, a non-array, the key in another case or a malformed file opens nothing, and status names why). The merged list replaces the two env reads
    of `guard-cross-project-write-command.mts` (`effectiveAllow` and `OWN_ALLOW`), so the write, download, interpreter, database, git and read
    branches all take it. It is resolved on the first target outside the project (`lazyAllowances`), so an in-project call reads no file and
    spawns no git. The file is read on each call (each hook call is a new process): no restart, no cache. The key opens folders only where
    `variablesTrust` (`variables-trust.mts`, the one verdict the guard and status share) answers `untracked`: it runs `git ls-files --error-unmatch`
    for the file from its own folder and from every folder above it that holds a `.git` entry, each by the path relative to it (`git -C <folder>`, the child
    started in the hook's own folder, so Windows never looks for `git.exe` in the project), with one 3,000 ms bound on the whole check. One folder alone is not enough:
    an outer repository answers 1 for a path inside a submodule or a nested clone, and a `git init` below hides the outer index. Exit 0 from any folder is `tracked`;
    `untracked` needs exit 1 from all; anything else (an error, a timeout, a repository git refuses, a `.git` lookup that fails) is `unknown`, and with no
    `.git` entry at or above the file it is `norepo`. A `variables.json` that is a link, in a data folder that is a link, or behind a linked folder between the root and the file, is `unknown` (`lstat`): git tracks the link, not the content the reader opens. `tracked`, `unknown` and `norepo` open nothing from the key and the env list stands (fail
    closed). For the key, an entry that is a link or sits under one (by `lstat`, so a dangling link too), or whose real path is another spelling than its own, opens nothing and status and the guard's note say 'list the folder's real path' (`ALLOW_REFUSED_LINK`); an entry `lstat` cannot read opens nothing (`ALLOW_REFUSED_UNREAD`); on macOS and Windows another case or Unicode form is the same spelling; the env list judges a link by where it leads, as before. Each key entry first passes `allowOutsideRefusal`: a filesystem root, the home folder or a folder above it, a Claude account folder
    or a folder that holds one, a folder inside an account's `plugins/` or `CLAUDE_PLUGIN_ROOT`, a folder that holds the project, and a path in
    the other system's form (Windows or POSIX) than the project root's (`ALLOW_REFUSED_FORM`) are dropped and named by status. So only an env entry can open the plugin carve-out (`pluginOpened`). A throw in the read, the git check or the merge
    leaves the env list as it was (`ownAllowOf`) and never exits 1. The key lifts this guard's asks only: the hook never answers `allow`, so
    deny rules, the secret, rm, commit and data-class guards, the memory-folder rule and the record (`*.jsonl`) rule still run. Claude Code's own
    prompts stay: a folder in `permissions.additionalDirectories` takes no read prompt, edits there follow the session's permission mode, and a
    project `.claude/settings.json` entry counts only after workspace trust (<https://code.claude.com/docs/en/permissions>, 'Working directories' for reads and edits, 'Project allow rules and workspace trust' for the trust); status
    hints for each key entry that list does not cover. THE CONFIG GUARD asks, class `critical`, when a write adds an entry to the key of a watched `variables.json` or to
    `ALFRED_CODE_ALLOW_WRITE_OUTSIDE` in a watched settings `env` (block branch `allow-list`; an unreadable write that names the list asks too);
    removing an entry passes. Its watch list compares folded paths on macOS and Windows and reads each file at its real path. The git index routes are judged too (`gitIndexHit`): `git mv` onto the file as a `mv`, and `rm --cached`,
    `restore --staged`, `reset <path>` and `update-index --force-remove` / `--remove` only where `variablesTrust` does not answer `untracked` (an
    untracked file has no index entry to lose) - in the command and in the scripts it hands a shell (`bash -c`), with each `-C` on the one before it.
    Not read there: a bare `git reset` (it names no path), pathspec magic (`:/`, `:(top)`), a glob in a folder name (and a glob reaches only its own
    folder here, while git's `*` crosses folders) and an abbreviated long flag (`--cach`). Since the verdict is read before the command runs, the `untracked` exemption holds only where every git call of the command and its carried scripts is in a closed set that lays no content at the list (`laysNothing`), and any other call, an unknown one included, asks. Its known passes (pinned in `tests/guard-config-allow-list.test.mts`): a runtime script that builds the key from parts
    (`'Allow' + 'WriteOutside'`) names neither the key nor the file as a word, a destination the shell computes in a loop is not read, and `git apply`
    lays a file down the shell scan does not read. The file those leave is untracked, so the key opens its folder; with `git apply --index` (and after a
    `git checkout` of a committed key) the file is tracked, so the cross guard's tracked-file rule opens nothing and it asks. Audit 2026-10-30 HK-13 / HK-14: `scanShell`'s `expandVars` runs `shellVars` first (`$HOME`,
    `${HOME}`, `~`, `$USERPROFILE`, `$env:USERPROFILE`, `$PWD` after a followed `cd`, `$CLAUDE_PROJECT_DIR`, assigned names,
    `$(echo ...)`), so `echo x > "$HOME/.zshrc"` is judged; the write targets gain curl `-o` / `--output` /
    `--output-dir`, wget `-O` / `-P`, tar `-C` on extract and the archive on create, `unzip -d`, `dd of=`, patch's file,
    `-o`, `-r` and `-d`, `git init` / `clone` / `apply --directory` / `archive -o`, `ditto`, `zip`, `7z a` and `gh repo clone`, and .NET's `[IO.File]::` writes from PowerShell or a
    pwsh script. A removal (`rm`, PowerShell's remove) of a symbolic link is judged where the link lives - its folder
    resolved, its name kept - unless a trailing slash follows it (audit 2026-10-10 C31, session 5e550019: `rm -f` of the
    session's own link to a sibling repo was blocked as a write into it). A PowerShell command's backslashes read as `/`
    before the scan (`..\sib\x` named no parent on a POSIX host and passed), and the main block's row names its branch
    (`file-tool`, `shell-write`, `git-write`; audit 2026-10-20, the hooks track's minor list). A LINKED WORKTREE of the project's own repository
    is the project - read from git's own files, no git call: the target's nearest `.git` file, its `gitdir:` and that dir's
    `commondir` must reach ROOT's common git dir; a clone, a forged or malformed `.git` file stays outside (audit
    2026-10-11 SD16, session 5e550020: a `git worktree add` sibling blocked, 569.1k). The log-only fork-liveness probe is retired (2026-10-09, the user's ruling after its rows were read:
    56 probe rows over two weeks in three projects, none naming a collision; the per-call head reads cost 12-22ms).
    Its `interpreter-write` probe (audit 2026-10-10) was dropped in the deep hooks review 2026-10-16 (622 rows nobody
    read); the denial is cut to the ask and its three options (1,553 to ~600 fixed chars).
    THE READ HALF (plan outside-workspace-reads, 2026-11-26):
    a Read, Grep or Glob, or a shell command, whose target is past the boundary (`workspaceTop() || ROOT`) and in THE ZONE asks the
    user through the same `blockCall` as a write. THE ZONE is the home folder's project area: a folder under HOME that is not a
    dot-folder, not `Library` / `AppData` and not a toolchain folder (`TOOLCHAIN_SEGMENTS` in `cross-read-constants.mts`: `go/pkg` but not
    `go/src`, `miniconda3`, `anaconda3`, `miniforge3`, `snap`, `Android`, `flutter`, `sdk`, `development/flutter`), plus another
    project's Claude Code memory folder under the account dir's `projects/`. Open past the boundary: the OS temp dir and session
    scratch, a tree of the user's list (`ALFRED_CODE_ALLOW_WRITE_OUTSIDE` or the `AllowWriteOutside` key, both halves), the project's own and its workspace members' memory (the keys
    of the chain and of each member the records list, at most 64), the memory folder the user's settings name when it is under HOME,
    is not HOME and holds no member (`layout.trustedMemoryDir`, read half only; the write half's `ownMemory` refuses only a folder that holds the project or is HOME or above), a
    directory the user granted Claude Code (`permissions.additionalDirectories` of the account settings file only - `layout.trustedAdditionalDirs`; no project file opens a read, an untracked `settings.local.json` included, since the model can write it; a grant that holds HOME or an account dir's `projects/` is not opened, and a path under `projects/` keeps its own ask whatever a grant says; INTENDED: a grant that holds the project opens that folder's siblings too, since the user granted the folder to Claude Code), a
    linked worktree of the project, and the plugin's own root (`CLAUDE_PLUGIN_ROOT`, read-only open; the ruling of 2026-11-26: a
    `--plugin-dir` under HOME would otherwise ask on every secret-guard runner call, against 'never block broadly'; a root that holds
    HOME is not opened). A path is the project's when it or any folder on its way resolves inside the boundary, judged AS WRITTEN
    first (a `node_modules/<dep>` link to a sibling). A LINK THAT LEADS OUT (2026-12-28, `linkedOut`): where only the written path is inside
    and the path resolved through its links is not, the resolved place is judged as if it were typed - the same user's list, scratch,
    plugin, account, worktree and memory answers - and the ask names both, `<link> (a link to <target>)`. It stays as written with a
    `node_modules` part on either side, a dead link or a path nothing resolves, and so do the stack's own `.claude/skills/<name>` and
    `.claude/agents/<name>` links into an `.alfred/stack/<kind>/<name>` folder (`stackLink`). A command that acts on the link itself,
    with the link the last part of its word, reads nothing behind it (`cross-read.mts actsOnLink`: verbs that move, remove or show a
    link, a copy or an archive that stores it, git where it neither runs in the folder nor reads the file) - and so does a bare word a
    known program takes as a name (`NAME_VERBS`), the value of a path flag aside. Such a hit covers no write ask on the same call
    (`readAsked`), so a program on a path behind a link keeps its block. A shell word's `..` behind a link is walked as the system
    walks it, for reads and writes alike (`resolveTarget`: only for a word whose text is inside the project and that leads to
    another place outside it; a `cd` operand only while the folded folder is missing; not on Windows, through `node_modules` or
    for a file tool's path).
    KNOWN LIMIT: only the paths a call itself names are resolved, not what a walk meets below them. A Grep or Glob root that is HOME, a folder above it, or holds the account
    dir's `projects/` asks too (`searchRootInZone`); a Grep or Glob with no path judges the payload's `cwd`. `HOME=/` or no HOME:
    the half is off. THE ROUTES: the file tools (`readHitsOf`, a Glob pattern's fixed prefix counted) and the shell route
    (`shellReadHits` in `cross-read.mts`: the arguments of each command word past a wrapper, an input redirect's target, an
    `--opt=value`, the path stretches inside a runtime's or `sqlite3`'s script words, `$HOME` / `~` expanded by the scan's own
    `expandVars`). A SEARCH PATTERN WORD IS NEVER JUDGED: the first plain word of `grep`, `egrep`, `fgrep`, `rg`, `ag` and `ack` is
    a pattern unless `-e` / `--regexp` (or, for ag and ack, `-g`) gives it, `rg --files` and `ack -f` have none, `-f` / `--file` (grep, rg) names a file of patterns, which is read like any file, and a quoted
    word whose text STARTS with `~` is a literal name, for every verb and for an input redirect; the value of a prose flag (`-m`, `--message`, `--body`, `--title`...) and of `echo`
    / `printf` is a sentence, and `-F` is no sentence flag: `git commit -F <file>` and `git tag -F <file>` read that file, so it is a read like any other (`-F -` is stdin, no path), and so does the file attached to the flag, `-F<file>`, `-aF<file>` and `--file=<file>` (`cross-read.mts GIT_FILE_ATTACHED`: git commit and tag only, a cluster holds only the verbs' boolean flags before the `F` so `-mFoo` stays a message, `-F-` and `--file=-` are stdin, and a `~` right after `-F` is a literal name, as the shell hands it on). For the verbs that open the word as written - `git`, `rg`, `ls`, `cat`, `sed` and `tar`, the frozen `LITERAL_TILDE_VERBS` list - a `~` right after `--<name>=` in one word is literal too (`LONG_FLAG_TILDE`: bash and zsh expand `~` at the start of a word and after `=` in an assignment only), so it names no place under HOME; every other verb asks as before, since `npm` expands `~/` itself in a path option (`npm --prefix=~/x prefix` printed the home path), and so does the grep the Bash tool runs (Claude Code's bundled ugrep reads `--file=~/x` from HOME), and `pnpm` and `yarn` are judged the same way; a plain `~/x` word and `NAME=~/x` still expand. Only a path that exists counts, deduped by resolved
    path, at most 64 per command; 512 words per command and per carried script. CARRIED SCRIPTS are read down to the scan depth, THREE levels (`scanShell`'s `carried`, `runtimes`
    and `cmds`, each script's own `carried` and `runtimes` kept beside them; `cross-read.mts scriptUnits` walks them breadth first: the guard never
    reads a script twice - a script run again from the same folder is one unit, so a cycle ends - and takes at most 8 per command across
    all levels, each with its own 512 words). THE ONE PROMPT: the read hits ride `readHits`
    (declared above the telemetry exit wrapper, which runs on every exit); `blockCall` joins them into the first sentence of any
    write-half block of the same call ('Blocked: this call also reads outside this workspace (No keeps the work workspace only) - '),
    `Also:` carrying the read text for the model, and a call nothing else blocked asks for them when it exits. THE VERDICT: '<tool>
    reads outside this workspace (it ends at <boundary>) - No keeps the work workspace only: <paths>. Approve only if you meant to
    look there.' with the required phrases BEFORE the paths (the user sees only the first sentence, cut at `ASK_SENTENCE_MAX`), `~`
    for HOME, at most 3 paths then `and <n> more`. THE SEAT TEXT: a subagent (`agent_id`) sees the same verdict, and after a No its
    own model text, 'A subagent does not read outside its session's workspace: stop this step and say in your result which files
    past it you needed - the main session asks the user.' Where nobody can answer the ask is a deny with the same reason. Block rows:
    branch `read-outside`, `search-outside` for a search root (Grep, Glob and the shell search verbs), basenames only, never a content.
    A `cd ..` that only steps back out of a `cd` into an unknown variable reads nothing, in a loop too (`stepsBack`). THE SWITCH:
    `guard-cross-project-write:read` in `ALFRED_CODE_HOOKS_OFF` (`partOff`) turns this half off alone; every stand-down of the guard
    does too, and a copy with no `cross-read.mts` beside it reads nothing (it is in `HOOK_MODULES`). The read half adds no variable of its own: it takes the user's list above. No sweep marker:
    every block goes through `blockCall`. KNOWN LIMITS:
    the CLI's `--add-dir` grants a directory only for that launch and no hook payload carries it, so such a directory still asks (list it in `ALFRED_CODE_ALLOW_WRITE_OUTSIDE`, in `AllowWriteOutside` of an untracked `variables.json`, or in the account settings' `additionalDirectories`);
    a `CLAUDE_CONFIG_DIR` outside HOME is judged only in part (its account dir asks on a Grep, its `projects/` does
    not, and a Read there is never in the zone); words past the 512th, paths past the 64th and scripts past the 8th fail open;
    `rm -rf` of another project's memory asks with 'reads' wording; `-m` as a prose flag skips the word after it on every verb but `du`, `df`, `wc`, `sort` and `ls`;
    a `CLAUDE_PLUGIN_ROOT` set to the account dir would open other projects' memory (Claude Code never sets it so); a glob that reaches only the own memory asks, since its fixed prefix is `projects/`. Update step:
    none (the plugin replaces the hook files; the copy route re-copies `cross-read.mts` on each run). The user's list: Update step: reader - the guard keeps reading `ALFRED_CODE_ALLOW_WRITE_OUTSIDE` from the env as before and reads an unconverted old variables file as no key; the copy route re-copies `variables-trust.mts` and `guard-cross-project-write-allow.mts` (both in `HOOK_MODULES`) on each run.
    The config dir's allowance stops at the RECORD (final review 2026-10-30 FC: a Write, an Edit or a shell append to a transcript passed, and the rows other hooks read back could be forged): a write to or removal of a `*.jsonl` under `<config dir>/projects/` (`CLAUDE_CONFIG_DIR`, else `~/.claude`) or of the payload's own `transcript_path` wherever it lives - a removal of a folder holding one (a bounded walk, 5,000 entries, past which it holds one), a copy or move into a folder holding one directly, a project-relative name when a transcript sits in the project - is blocked - an ask where a person can answer, a deny where nobody can - with no allowance route (`recordAt`, branch `transcript`); memory and `settings.json` stay open; a Read, a grep and a copy OUT are no write, and the read half asks for another project's transcript as for any read past the workspace.
    A PATH THE USER TYPED opened writes from 2026-11-03 to 2026-11-25 (usage audit U20); it left with the other chat-yes openers (a typed
    path is a chat yes), and `typedPaths` is gone from the prelude. The record rule above still wins.
  - `guard-config-protection.js` (PreToolUse `Write`/`Edit`/`MultiEdit`/`NotebookEdit` + the shell route + a filesystem
    server's `write_file` as a Write, `edit_file` as an edit over its `oldText` / `newText` (a `dryRun` writes nothing),
    `move_file` by what it removes and lands, `append_file` as the Write of the file's current text plus its `content` (the whole
    text it leaves, never the content alone) and `copy_file` by what it lands on its `destination` (a copy removes nothing, so a
    source that is a settings file is no removal), under any registration name - audit 2026-11-03 SYS-02, batch 74) - one check since
    complexity stage 1 B11 (2026-11-11): the lint-config judge that shared the file (a change to an existing lint / format
    / analyzer config or to a tsconfig / MSBuild strictness key, opened by a `CONFIG-EDIT-ALLOW` receipt) fired 0 times in
    442 sessions and left, so a check config is edited like any file, and `guard-config-protection` in
    `ALFRED_CODE_HOOKS_OFF` - where update folds the old `ALFRED_CODE_CONFIG_PROTECT=0` - switches nothing off.
    THE GUARD SWITCH-OFF (system audit 2026-11-03 SYS-01, BLOCKER): a write that adds a PROTECTIVE guard (the rm, secret
    or force-push guard; its old name too, `HOOK_RENAMED`) to `ALFRED_CODE_HOOKS_OFF` in a settings `env`, or
    sets `disableAllHooks: true`, asks the user ('No' recommended; the user's Yes at the prompt is the only opener, since
    2026-11-25 no `GUARD-OFF-ALLOW` receipt is read). On win32 the off-list key is read in any letter case (the environment is case-insensitive there,
    so `alfred_code_hooks_off` is the same variable - review fix pass run B m8). Watched files: the project's
    `.claude/settings.json` and `settings.local.json`, the repository
    root's `settings.local.json` (`layout-memory.mts localSettingsFile`, Claude Code 2.1.211+), the account's `settings.json`
    (`CLAUDE_CONFIG_DIR`, else `~/.claude`), the managed file and its `managed-settings.d/*.json`. Judged on every route:
    a file tool and a filesystem server on the file they leave (JSONC, a BOM and trailing commas forgiven; a fragment or
    an Edit Claude Code may still apply another way by the names it adds), a shell write to a watched file on the JSON it
    carries (a heredoc body, a quoted object, an existing non-settings file it names - at most 16, 1MB each, a copy's source
    or a `jq` filter's input) and on the guard names in the rest, an in-place `sed` applied in memory, a `move_file` on its
    source, an `append_file` on the text it leaves and a `copy_file` on its source's text. WHAT A CALL LANDS (review fix pass run B M1: only a target spelled `*.json` was judged, so `cp <f> .claude/`,
    `cp -t .claude <f>`, `cd .claude && cp <f> .`, `mv <f> .claude`, `rsync <dir>/ .claude/`, `ln -sf <f> .claude/`,
    `tar -C .claude -xf x.tar` and `jq ... f | sponge f` passed): every watched path a copy, move, link, install, rsync,
    `Copy-Item`, extract, download, `move_file` or `copy_file` would land is judged on what lands there - a folder destination takes the
    source's last name (`shell-writes.mts copyPlan` / `psCopyPlan`, in `shell-writes-verbs.mts`: `-t`, `-T`, `--parents`, rsync's trailing slash and
    cp's `/.` laying down contents, a last-name glob expanded, `ln -s` read from the link's folder), a recursive copy or
    move by the file at the same place under its source, an extract by the archive's own entry (tar plain or gzipped and
    zip, read in the hook - `--strip-components`, `-P`, unzip's `-j`; `tarPlan` / `unzipPlan`, and `scanShell`'s `landing`
    option reports an extract with no destination as one into the working folder), `dd` by its `if=`. A `robocopy` with
    `/MIR` or `/PURGE` (not `/L`) takes every watched path under its destination, whatever its source holds, `cmd /c`
    and `powershell -c` text included (`robocopyMirror`). A `find` that renames or removes (`-exec mv`, `-exec rm`,
    `-delete`) asks where its `-name` is a protected name itself (`settings.json`, `settings.local.json`, `.mcp.json`,
    `variables.json`, `.claude`, a leading `*` aside) from the project root, above it or a config folder, unless a
    `-path` test keeps the file out; a removal that starts in `.claude` or at `.alfred` asks too, unless its `-name`
    matches no protected name (`findOverGuards`). Not read: `-path` with no `-name`, `'settings.json*'`, `| xargs`,
    `-exec sh -c`. Content this hook
    CANNOT read asks the same question: a source the shell computes, a missing file no earlier step of the command fills,
    another compressor, a link inside an archive, a download, by `-o` or by its own `>` (what `curl` writes does not exist yet) - so a download and
    extract in the project root asks, the stated cost. A source an earlier step fills is judged on what the command
    carries. `sponge` is a writer for every guard. THE COPIED TWIN (run B M2: a Write of `.claude/hooks/shell-guards.js`
    plus a settings entry running it stood the plugin's dispatcher down, `hook-prelude-twin.mts yieldToCopiedTwin`, and `rm -rf ~`
    passed): a settings write ADDING a hooks entry whose command names `.claude/hooks/<hook>.js` for a dispatcher
    (`shell-guards`, `file-guards`), a protective guard or the cross-project guard (the transcript rule) counts as a switch-off on every route, an entry the file already held passes; and while the plugin
    route is live (`CLAUDE_PLUGIN_ROOT` set, this run not the project's copy) a write that creates or replaces one of those
    files in the project's `.claude/hooks/` - on any route, a copy into the folder included - asks too. The copy route
    (`ALFRED_CODE_HOOKS_VIA_PLUGIN=false`) is untouched: the installer writes both through its own process, and with no
    plugin root the copy IS the guard. It holds under every stand-down - the csv (one naming this guard would open the protective ones), the
    `minimal` profile, a Cursor payload and a repo never set up, which writes no block row (R86).
    Removing a guard from the list, a guard already listed and any other key pass. Not read: `variables.json` (layout.mts never
    reads the off-list there, D7) and a workspace member's files (they hand down `<hook>:<part>` entries only, and no
    protective guard has a part). THE PLUGIN SWITCH-OFF (SYS-01b; a side agent's note, the user's design of 2026-11-03):
    `enabledPlugins` holding the core (`alfred-code@<key>`) at `false` in a watched file, or a watched file that enabled it
    no longer enabling it - a dropped key loads nothing (`docs/plugin-cli-evidence.md` S29): its whole new text read (a
    Write, an applied Edit, a sed, a copy's source; one Claude Code cannot load, or empty, enables nothing), or the file
    removed (`rm`, a move away, a folder holding it or its `.claude/`) - and `claude plugin disable|uninstall|remove|rm` of the
    core or `disable --all` at a command position (`commandIndex`; in the command and each script it carries, heredoc
    bodies, comments and quoted text blanked, so a commit message or PR body naming the act is prose) stand every Alfred
    Code guard down from the next session: the same ask, its reason naming the act with its options dropped
    (`claude plugin disable alfred-code@envoydev`). An `install` of the same core at the same scope later in the
    command, or an `enable` after a `disable`, joined by `&&` alone, passes, so the update notes' same-version re-release runs
    both in one call. With no `--scope`, a `disable` (`--all` too) or `enable` is read at the first of local, project and
    user scope that names the core, where the CLI writes it; `install`, `uninstall` and its aliases `remove` and `rm` default to user.
    `-slocal` is `--scope local` in the ordered run alone; the first judgment reads it as user, so no ask of today is lost.
    The acts of one command line, in parentheses and substitutions too, are run in order (`endsOff`), and it asks where
    the core can end off. An `enable` gives back a `disable`, never an `uninstall`: it then
    writes `true` at user and installs nothing (measured on 2.1.358, 2026-12-27). After a folder change only the user scope
    is given back. Ceilings of that order: the branch an `if`, a `||` group or an `exit` takes, a function's body, a folder
    change in quotes or `eval`, an act in a `bash -c` of its own, judged apart from the rest of the line, an act
    inside `cmd /c`, `powershell -Command` or `pwsh -c`, and an option before `plugin` (`claude --debug= plugin disable`). Ceilings: a destination or value the shell computes, a runtime script that builds the JSON, a `git checkout` /
    `clone` laying a settings file down, an extract tool other than tar and unzip, a scoped `claude plugin marketplace
    remove` of the core's marketplace, a glob or a deeper folder removed, and a dropped core key from a shell write whose
    content the guard cannot know (a redirect, a `jq` / `sponge` rewrite, `: > file`).
    THE SECOND CHECK (workspace stage 4c): a write to a project rule source - a file under `.alfred/stack/rules`, that
    folder or `.alfred/stack` itself - or to any `.alfred/workspace.json` ASKS (`permissionDecision: 'ask'`, exit 0, naming
    the file and `/alfred-code:configure`), on a file tool, a filesystem server and the shell route alike, under every
    stand-down, a subagent's call included, in a repository never set up too; the target is read as written and as its
    real path, so a link, a `..` or a backslash spelling is the same file. A Cursor payload is refused instead (stderr,
    exit 2: its preToolUse does not enforce an ask). The guard switch-off above is judged first. There is no off switch:
    an unattended run that edits a store rule waits at the host's prompt, the stated cost.
  - `guard-layout-edit.js` (PreToolUse `Edit`/`MultiEdit`, in `file-guards`; 2026-12-27) - denies an edit that changes
    layout alone: line breaks, indentation, spaces between tokens, blank lines, a trailing comma before a closing bracket.
    Why: the rule in `alfred-quality-gates` asked for it since 2026-11-18 and did not hold - an 83-character line was split
    by hand in a new, uncommitted file, where a commit-time check alone could not see it. `layout-edit-compare.mts` is
    the judgement, over a CLOSED list of kinds: ts, mts, cts, js, mjs, cjs, cs, java, go, json, jsonc, css, and tsx and jsx
    in one closed form only (a fragment that starts with `const`, `let`, `var`, `import`, `export`, `return`, `type` or
    `interface`, holds no `<`, and has no changed space or break beside a brace). scss, less, kt, swift, rs, c, h, cpp,
    hpp, php and dart were judged in the first build and are not: one comparison cannot read what a space means in all of
    them (the review of 2026-12-27), so a kind joins only with its own rows. Every doubt passes: an open string or comment,
    a changed number of breaks beside a comment, markup or prose in a fragment, a break that can end a statement in the js
    family and Go, a `/` after `)` or `}` on a line with a second slash, a space CSS reads, a custom property, a CSS escape, a single quote
    in JSON. Class `route`,
    always a deny with a way on, never an ask or a park; not protective, and every failure of its own lets the edit pass. It
    passes where the user's newest typed words name layout and do not negate it, and on the second send of the same edit
    (`alfred-layout-edit-<session>.log` in the temp dir; where that cannot be written it passes). It reads the payload and,
    for a denial only, the transcript's tail. Measured 2026-12-27 on this repository's history: 99 of 23,305 changed hunks
    judged layout-only, each one read as such.
    `habits-commit-checkpoint`'s `scripts/layout.js` names and restores such hunks at commit time with a byte-equal copy
    of the comparison (`tests/layout-check.test.mts`). `restore` writes nothing where a formatter check stands in a CI
    workflow, a composite action, a git hook or a `package.json` script (and where a hook runs a script of a project whose
    scripts name a formatter), refuses during a merge, a squash merge with something staged, a cherry-pick, a revert or a
    rebase, leaves a hunk under or beside a line directive, judges a `.js` file that holds markup as `.jsx`, and keeps its
    copies for 30 days.
  - `guard-web-command.js` (2026-12-11; the user's brief on ClickFix, the fake captcha) - asks before a command a web page
    handed the model reaches the machine. Five rows, four manifest entries: the RECORD row (`@PostToolUse` on
    `WebFetch|WebSearch|mcp__.*`) reads the result and keeps its risky lines - a critical command, or a persistence step
    (`launchctl load|bootstrap|submit`, `crontab -` or a file, `chmod +x` then running it, `Register-ScheduledTask`,
    `schtasks /create`, a `Run` key) - and EVERY line of a lure page (a human-check phrase within 600 characters of a
    keystroke run: Win+R, Cmd+Space, a paste then Enter), and on a lure page answers `additionalContext` with the note
    (never a block; English phrases only); the SHELL row (PreToolUse `Bash|PowerShell|Monitor`, folded into
    `shell-guards.js`) asks on a critical command - a downloader, a clipboard reader or `base64 -d` feeding an interpreter
    stage or a substitution, `powershell -enc`, `mshta` or `regsvr32` with a URL, `osascript` with `do shell script` - and
    on a command that repeats a stored line of 12 characters or more (class `critical`; `guardMode` decides ask, park or
    deny, unchanged). A Bash command that only writes a note (quoted-tag heredocs into inert note files, `mkdir -p`,
    `git add`) is read without the note's body (`withoutUnreadNotes`, `inertNote`); a carried script gets no exemption;
    the SCREEN row (PreToolUse on any server's `app_*`, `write_clipboard`, `type`, `key`, `hold_key`,
    `open_application`, `request_access` and `computer_batch`) denies typed or clipboard text that is a critical command or a
    stored line (class `route`) and asks on a terminal app opened, named or typed into, a run key, and a paste or Enter within
    10 minutes of a terminal mark or a lure record - read-only `app_*` calls (`app_screenshot`, `app_zoom`,
    `app_list_windows`, `app_ax_find`) never ask, and the desktop servers' own `Type` and `App` are read as `type` and
    `open_application` (an `App` `launch_executable` by its command line); the MCP SHELL row (PreToolUse
    `mcp__.*__(PowerShell|Shell|execute_shell_command)`, windows-mcp, macos-mcp and serena under any server name, fail-closed
    like the screen row) gives the shell row's verdict on the tool's `command`, and macos-mcp's `osascript` mode by the string
    of each `do shell script`, `do script` or `keystroke`; the CLIPBOARD row is not a process of its own: the secret masker's
    `@PostToolUse:Bash` path hands a shell result that holds a clipboard reader (`pbpaste`, `xclip -o`, `xsel -o`,
    `wl-paste`) to `clipboardFromMasker`, which records its output as a page (33 ms measured for a row of its own against
    25 ms for a bare node, so it folds in).
    PROTECTIVE, so `minimal` and Cursor keep it and a repo never set up keeps its critical patterns but writes nothing:
    the harm (a payload run as the user) cannot be undone, and a stand-down would leave the lure open. It is spelled in
    four places that a wiring test holds equal - the prelude's `PROTECTIVE`, the dispatcher's copy, the config guard's
    fallback list and the comments here. A SEAT is denied at every level before `guardMode` runs (`agent_id` set): a parked
    seat act would list the payload under 'Left for you', the line the lure wants pasted. The off switch is
    `guard-web-command` in `ALFRED_CODE_HOOKS_OFF`; the config guard asks before that write.
    STATE: one exclusive-create (`wx`) file per record in `.alfred/state/sessions/`, `web-lines-<session>-<ms>-<pid>-<hex>.json`
    (`{ version, at, source, lure, lines }`; marks have a `-mark-` infix), never rewritten, so parallel records lose
    nothing; the name past the session prefix is parsed by one exact pattern, so `s1` never reads `s1-x`. At most 200
    lines of 2,000 characters a record, 50 files a session (the oldest go), 24 hours, `sweepStale` after 7 days; a read takes
    the newest 200 lines; each line is masked with `SECRET_SHAPE` and a source loses its query. A seat's page binds the main
    session (the payload carries the main `session_id`). THE FLOOR: state that cannot be listed or read leaves the critical
    patterns and no stored line; every failure in the verdict path asks for a risky call (the shell row through the
    dispatcher's protective fallback, the screen row fail-closed with `onFailure: "block"`, the entry's own fallback when a
    sibling does not load); a missing effects file runs with no saved state, by design.
    PRE-FILTER: `recordFrom` runs the full risk reader (`riskOf`) only on a line that passes `mayBeRisky`
    (`guard-web-command-lines.mts`); the rest are dropped unread. It is a cost filter, not a proof of completeness. A line
    passes when it holds a word of `RISK_WORDS` (`guard-web-command-constants.mts`) - the readers' own sets (the downloaders,
    clipboard readers, decoders, PowerShell download, clipboard and run words, the persistence programs and cmdlets,
    `PROGRAMS`, which the reader code now reads from the same constant) plus the words that run decoded text (the
    interpreters and their `python` prefix, the sourcers `source`, `.` and `eval`, `/dev/stdin`, the runner commands) - so a
    word added to a reader set reaches the filter; or a risk word that shows once the line's quotes and backslashes are removed
    (`c''url`; a quote or backslash alone passes nothing); or any `$` or backtick (`$'\x63url'`, `$(printf 'l\x61unchctl') load X`, `${x:-launchctl}`), since the command word
    may come from an expansion no word of the line names. A word followed by `://` is a URL scheme, not a command. What holds
    is what `tests/guard-web-command-prefilter.test.mts` covers: every string of the guard's own tests that `riskOf` flags, the
    listed dequote, printf, group and expansion forms and one line for each reader word no other test names pass the filter;
    a filter without one reader word skips a line; and a page then Bash asks on the printf, `$(printf ...)` and `${l}ctl`
    launchctl lines end to end. A command word built by a route the line does not show (a variable set on an earlier call)
    is the guard's own non-goal.
    MEASURED 2026-12-11 (Node 26.13.1, macOS, median of 20 runs after one warm-up, bare `node -e 0` 25.6 ms; scratchpad
    script, untracked), with the pre-filter: the record row through the entry on a 200 KB page 47.1 ms (+21.5; target under
    50 ms, met), on 512 KB 55.8 ms, on a 1 KB MCP result 37.0 ms (+11: the cost of one more node start per MCP call); a
    200 KB page with a plain `curl -o` line every fifth line 60.6 ms, and one with a `node` / `npm start` / `./configure` /
    `python3` line (and some `$HOME` lines) every fifth line 60.1 ms (over 50: each such line holds a reader or run word or a `$`, so the full reader reads it
    and finds it plain, about 40 microseconds a line; a skipped risky line outranks the target, so the run words stay);
    a 200 KB page made mostly of `$` lines (each goes to the full reader) 57-169 ms in process, measured by the review; before the filter the 200 KB page took 106 ms and 512 KB 189 ms. `onShell` in-process with 50 files of 200 lines 2.0 ms
    warm and 7.0 ms on the first call, which loads the modules (target under 10 ms, met). The false-positive run
    (`tests/guard-web-command-corpus.test.mts`, 80 synthetic pages, 210 plain lines): 0 false lure notes, 0 false asks by this
    guard, 10 of 10 vendor `curl | sh` lines ask, 3 of 3 quoted lines ask on each of 5 advisories.
    KNOWN MISSES: a lure seen only in a screenshot (the terminal rows still stop the act); a command built across calls or
    hidden in a variable, alias, `eval` or an unlisted encoding; `Read` of a downloaded file and a `curl` whose output is
    typed later (no web tool saw it); PowerShell `Get-Clipboard` output is not recorded (PowerShell results never reach the
    masker); the clipboard read is lost when `guard-secret-value` is listed in `ALFRED_CODE_HOOKS_OFF` and on
    `PostToolUseFailure`; a clipboard read gets no lure note; `win+r` and `ctrl+alt+t` write no terminal mark, so after a
    Yes a later paste passes unless a lure was recorded; other languages than English in a lure phrase.
    Known limits (2026-12-13 triage, one each): a Windows path to `certutil`, `bash.exe` or `mshta.exe` is caught only on a
    win32 host - a mac or linux host judging Windows text (the screen or lure rows) misses it, and a fix needs a
    platform-free program reader; `curl -O` then a later `bash <file>` - no rule links a saved file to its run; `sh -c --`
    and pipes inside it need a reader; an AppleScript string built at run time; `tar` / `unzip` of an archive kind the
    hook cannot read asks (dropping the ask relaxes the guard); a main-session critical command parks under auto-run, by
    the guard-class design of 2026-12-03, its reason 'Recommended: No'; a code-server navigation result feeds the lure
    record row - a note, never a block.
    REVIEW TRIGGER: 30 days after release, read the guard ledger's fire count; at 0 fires and no lure note, drop the record
    row on non-browser MCP results first.
  - The away judge (`away-acts*.mts`, no hook of its own) - a guard asks it before an ask while the typed `away` holds. Every
    failure is a stop. LIMIT: it needs `guard-secret-value.js`, which says what a credential place is. A copy install without
    that guard cannot load `away-acts-places.mts`, so every act it would judge asks as today. `permission-park-effects.mts`
    has the same import: there the park hook prints nothing and the prompt shows as today. Both fail closed.
    Its shell reader (`away-acts-lex` / `-grammar` / `-parts`) lists what it knows and stops at the rest (2026-12-27, after a
    review found 15 texts it read otherwise than bash or zsh). Add a form only where both shells read it one way, with its row
    in `tests/away-acts-parts.test.mts`; the shells' builtins, reserved words and special parameters are the lists in
    `away-acts-shell-constants.mts`. The forms are a plain sequence, a `for` loop and a listing piped into `while read`, with
    a `cd` at the top alone and a glob only in the operands of `cat`, `grep`, `ls`, `head`, `tail` and `wc` (a second review,
    2026-12-28, found control flow, order and globs carrying acts past a judge that read each one). Content copied in holds
    every other command of the call to the readers, whatever their order. A judged discard in a scratch clone still runs that
    clone's own hooks, and a judged `git diff` or `log -p` can start the other repository's filters: named limits.
    A third review (2026-12-28) took parts out: a copy of a folder stops (it brings links in unread), no data file of the
    project that the data guard asks about passes (its count knows four shapes, so it cannot say a file holds no personal
    data), and a file of a `DATA_EXTS` kind outside stops, as does a walk that would open one. LIMIT: the judge reads one
    call. A file copied into the scratchpad in one call and run in the next passes, as it does with the mode off.
    A git patch that names such a file stops too, and so does an outside text file whose head the data guard's `dumpVerdict`
    would deny (`HEADS_MAX` 300 files and `HEADS_MS` 2 s a call). LIMIT: personal data inside a `.json` or `.txt` that a git
    patch shows is not seen.
    A permission prompt the build list does not take is judged in its parts (`away-acts-prompts*.mts`, a `Bash` call with no ask
    rule): a delete in the scratchpad or of files git holds as they are (never a file git or a guard reads by name), a plain
    `curl` or `wget -O` GET, `docker compose stop` of the tracked compose files - an `up` never, since the run can write and
    commit the file it would start. A command it cannot read, whole or in a part, that runs `rm`, `rmdir`, `curl` or
    `wget` is refused once with the shape that passes (the guards' own reader finds the command word); each way is given once
    a session, then the call parks. LIMITS: a fetch follows a redirect (`-L`) and a DNS name to an address nobody reads
    here; a loopback GET can change a local service; `wget` reads `~/.netrc` by itself;
    a `.env` beside a compose file is never opened, so `COMPOSE_PROFILES` and `COMPOSE_PROJECT_NAME` there stand; a file whose
    size and time were put back reads as clean to git.
    The `Outside:` and `Act:` lines of an approved plan (`away-acts-plan*.mts`): the session's transcript alone opens a
    line, and everything outside a closed set closes it: a whole approving label of the shipped flows (`ACT_APPROVE_LABEL_RE`) picked by the
    person; or `open these lines`: typed, it opens the lines of the text just before it, else (and queued mid-turn always)
    those of the last text that showed lines and offered those words, whatever that text says of them; or a go-ahead (`liftsHold`) in the words of `YES_WORDS` alone, under the text just before it,
    which has no code fence anywhere and does not say they stay closed. A message that is no go-ahead, thanks or switch on, a
    refusing or typed answer, a rejection and a rewind leave the naming words nothing until lines are shown again. A refusal word or `auto-run off` closes all, and so
    does a rejection with words; an ask that holds a line and is answered otherwise, or rejected, closes that line; any
    other later message closes the `Act:` lines, unless it is thanks, a go-ahead, a switch that turns auto-run on or a
    word that the user leaves or how far it is (`STAY_WORDS`). Also closed: a rewind (a typed row, an image too, with no
    parent or one older than the approval), a plan completed since, a `status.json` that does not parse (for what was approved before it changed), a torn error
    row, a plan file changed to no longer hold the line, 24 hours, and a row of another or a forked session.
    An `Outside:` folder passes the key's refusal rule; no credential place, `.git` or file that runs by itself is opened
    in it, as named or where a link lands (`namesPlace`, by the call's words; a `read` line and a search also judge all a
    named folder holds, a recursive `cp` the top of its source). A `write` line opens deletes inside its folder, but no
    git call, no `..`, and no `rm`, `mv`, `--delete` (`--del`) or `--remove-source-files` of a folder that holds such a place. An `Act:`
    line is one use of one command, compared as text, and earlier transcript calls of that text count as uses; it may name
    only `rm`, `rmdir`, `mkdir`, `touch`, `sleep` with their listed flags, a named container's `start`, `stop`,
    `restart`, or `compose stop`, joined by `;` or `&&` - no glob, expansion, redirect, pipe, `--` or `..`. A copy or a move outside
    takes an `Outside: write` line. `neverOpened` refuses on top the account folders, credentials and what switches a
    guard off; `rm` and `rmdir` keep clear of the project, the home folder, every repository (in it, itself or two folders
    down, bare ones too), a disk's top, `/System` and the home folder's top. Level `high` and the part `permission-park:away-acts` close all of it. LIMITS:
    a guard reads the whole transcript from the first line that holds such a word; a container's name may be any
    container's; a person who answers in words outside the closed set types `open these lines` (before any such other message); the fork and rewind rows
    were tried with made-up rows only. A message that only puts the work off by a time leaves an approved line open; say stop, or auto-run off. A go-ahead opens the lines of the last text, whatever that text says of them in other words. What a copy or an archive brings into an opened folder is not read, but for the top of a plain `cp -R` source. A rejection whose row is torn before its error key keeps the line open. `Outside: write` lifts the guard alone: while the user is away in a mode that prompts, the prompt still parks the write. A delete that a script or another program makes inside an opened folder is not seen as one. Under a write line a call that holds `git` and a space is refused whole, and so is `cd W && rm file` where W holds a repository: run them as separate calls, or name the full path. Where a plan's status.json can be neither read nor dated, all lines are closed and the text does not say why.
  - `permission-park.js` (`PermissionRequest`, no matcher; 2026-12-11, the stack's auto-run overnight) - while a live
    auto-run has the user away, it answers a permission prompt on the build allow list and parks any other, so an overnight
    run neither stalls on a prompt nor runs a call nobody judged. The window: the call is the main session's or a seat's;
    `autoRunFor` is on, `userAway` is true and `heardLately` false (the newest typed prompt, answered ask and queued message are each 10 minutes old or more; guard level `low` does NOT
    count as away here), the guard level is not `high`, no plugin walk runs, and the mode is `default`, `acceptEdits` or
    `auto` (`dontAsk`, `plan` and `bypassPermissions` step aside, so do `AskUserQuestion` and `ExitPlanMode`). Outside it the
    hook prints nothing. Files: the entry `permission-park.js`; `-command.mts` (the gates, `main`, the output line, the park
    row), `-effects.mts` (the ONE file that touches the world: it gathers `ParkFacts`) and the pure decision and its allow
    list in `-decide.mts`, `-settings.mts`, `-shell.mts`, `-paths.mts`, `-git.mts`, `-runbook.mts`, `-constants.mts`, `-types.mts`. The
    allow list, by class: `Read`, `Glob` and `LSP` on a file inside the project root (a `Grep` call always parks); `Edit`,
    `Write` and `NotebookEdit` inside the root and off Claude Code's protected-path list, the data root and the awareness
    folder; read-only shell calls (`Bash` only - a PowerShell call always parks) whose every operand is a file inside the
    root; `npm test`, `node --test` and a build, test or lint package script; the run book's build, test and lint commands;
    the stack's `plan-status.js`, `handoff.js` and `quality-run.js`; the local git calls of the wip route (`git restore --staged -- <files inside the root>` and `git branch -d <a wip branch>` for the commit-did-not-land route included). Each class is a table row in
    `tests/permission-park.test.mts`. RESIDUAL: the script-body filter (no outward word in a script and its `pre` and `post`; the build configuration Release is none - `-c Release`, `-p:Configuration=Release`, cargo's `--release`) reads `package.json` when
    `npm test` runs, and `package.json` is an allowed Write, so it guards only scripts the model did not write - the same power an edited test file
    run by `npm test` already gives (the spec's accepted cost). The wip pass of the commit gate takes `git add -- <named files>` beside the commit and no other add.
    The ask-rule read: any `ask` rule in any scope - the account file (`CLAUDE_CONFIG_DIR` or `~/.claude`), the project's
    `settings.json` and `settings.local.json`, the remote cache `remote-settings.json` read at any age (the status reader drops
    one past 24 hours, and an overnight cache is likely older), each managed tier as an object (`managedSources`, exported from
    `session-status-managed.mts` for this), a macOS MDM profile that exists and did not read, and the managed file and its
    drop-ins one by one - makes the hook park every call and allow none. A `hooks.PreToolUse` entry in any of those scopes does
    the same, since another hook's 'ask' reaches this hook like any prompt - except an entry the installer wrote:
    its keys are `matcher` and `hooks` only, and every hook in it has `type` 'command', only the keys `type`, `command`, `timeout`,
    `async`, `onFailure` and `statusMessage` (no `args`, no `shell`), and a `command` equal, character for character, to one the installer writes for a
    PreToolUse row: `"$CLAUDE_PROJECT_DIR/.claude/hooks/<file>"`, or a dispatcher's with its own guard names after it (a copy
    install that leaves a guard out). Those are `STACK_PRETOOL_COMMANDS` and `DISPATCHED_GUARDS` in
    `permission-park-constants.mts`, hand-kept lists that a test holds equal to what `writeSettings` writes and to each
    dispatcher's own list, so a new hook or a changed argument fails there. Anything else parks: another command, one with any
    other argument (the hook `guard-secret-value.js --with-sensitive -- node x.js` runs `x.js`), the older bare spelling, the `${CLAUDE_PROJECT_DIR}` form, a stack file from another folder, a hook that is no command, an
    entry that mixes a stack hook with another. Not read, so a known gap: another plugin's own `hooks.json`, and `PreToolUse` hooks in
    skill and subagent frontmatter. A stale copy-route row from an older version parks until the update rewrites it. A relative `CLAUDE_CONFIG_DIR` parks every call (it would read against the hook's folder). A file that exists and cannot be read or parsed counts as an ask rule, so an unparseable managed file is
    one, and so is a settings text that holds one key twice in one object (`JSON.parse` keeps the last, and which one Claude Code keeps
    is not read here); a missing file holds none. RESIDUAL, the stack's own row is judged by its command string: the file at
    `.claude/hooks/<file>` is not read or hashed, so a stack hook file changed by hand runs as the stack's own. And a guard that asks
    for lack of its reader (`askUnread`, on a broken install) reaches this hook as a prompt like any other: it parks unless the call is on the allow list. The managed tier is read one file at a time because the status reader's merge drops an
    unparseable file.
    FAIL DIRECTION: every failure ends in no output (the normal prompt shows) or in a park (a deny with the message), never in
    an allow: a payload that is no object, a throw while gathering the facts or in the decision's gates, a missing prelude and
    a Cursor host print nothing; a throw past the gates parks; a `parkAct` that throws (no sessions folder can be written) still
    denies, with the plain text and no push line. Switch it off with `permission-park` in `ALFRED_CODE_HOOKS_OFF`.
    The park: a deny whose message is `alfred-code permission-park: parked for the user - <the call>. Do the work that does
    not need it, and list it under Left for you.`, one `parkAct` row (guard `permission-park`, class `routine`), and on the
    run's first park the push line. The PermissionRequest input carries no `tool_use_id`, so a row from this hook has an
    empty one and the list keys on the act alone. A seat's park writes its row (with `agent`) and no push line. Output shapes
    follow code.claude.com/docs/en/hooks, 'PermissionRequest decision control' (read 2026-12-11): allow is
    `{"hookSpecificOutput":{"hookEventName":"PermissionRequest","decision":{"behavior":"allow"}}}`, deny adds `message`.
    RESIDUAL RISK - the first 10 minutes: Claude Code asks a PermissionRequest hook once, when the prompt opens, so a prompt
    opened before the user counts as away waits for the user; the hook never re-asks. Known gaps: a recursive read of the
    root is parked, package scripts are judged one level deep, Windows 8.3 short names are not covered, the Windows registry
    tier, another plugin's `hooks.json` and `PreToolUse` hooks in skill and subagent frontmatter are not read, stale copy-route rows
    from an older version park until the update rewrites them, and a transcript that is missing, a folder or unreadable means no
    output (the hook cannot tell the user is away). The live-login spike that would show a hook answer reaching a real prompt is NOT RUN: its probe
    is built and no session ran it.
  - `guard-desktop-exec.js` - RETIRED in complexity stage 1 B12 (2026-11-11): the gate on a desktop server's `App`
    `launch_executable`, `Shell`, `PowerShell`, `execute_shell_command` and Playwright's `browser_run_code_unsafe`, under
    any registration name, fired 0 times in 442 sessions, and the stack ships no such server since 2.10.1. The file is in
    `retired.hooks`; the `desktop-automation` skill keeps those tools on the user's ask alone.
  - `check-turn-build.js` (`Stop` only) - seeded OFF
    (`ALFRED_CODE_TURN_CHECK=0`; `1` turns it on per project after a measured week - validate and status
    paste `analyze-usage.js --turn-check-advice`'s one row at 3 unchecked done claims in the newest 10
    sessions, never setting it). The turn's files come from git: every path `git status --porcelain -z
    --untracked-files=all` lists (a rename by its new name, a deleted file skipped) whose mtime is past the previous
    Stop's marker `<data root>/state/sessions/turn-check-<session>`, or past the session's start (the transcript's first
    timestamp) on its first Stop; the marker moves to now before the check, and a continuation after its own block
    leaves it, so the fix-up edits are the next turn's. Its PostToolUse half (every Write / Edit and the navigation
    server's two edit tools, listing paths in `turn-edits-<session>`) is gone - a process waited on after every edit in
    every project while no project had the check on (hooks review 2026-10-16); git also sees a shell `sed -i` the
    old list never did. Outside a git work tree, or with no marker and no readable start, nothing is this turn's. Then
    it runs ONE scoped check per nearest root (a solution `tsconfig.json`, `"files": []` with references, stands for the configs it names beside it, but for one that references another project itself) - the project's own `tsc --noEmit -p` for TypeScript, `dotnet build --no-restore
    -v q` for C# - and hands the first 20 error lines back as a block, ending on `WHOLE_ANSWER`, once per turn (its own
    continuation Stop passes). A missing compiler or a timeout is a pass, and so is a C# project never restored (every error line
    `NETSDK1004`, which `--no-restore` cannot get past) or a TypeScript project that references one never built (`TS6305`), each written as one `mode: probe` row (audit 2026-10-08). It starts
    no process of its own (the user's ruling of 2026-10-16: a node start every Stop, in every project, to read a switch
    that is off): `history-session.js`'s Stop runs its `stopCheck` in-process with the check's OWN gates (`HOOKS_OFF`,
    `TURN_CHECK`, the Cursor and Stop chain gates), so either hook switched off leaves the other running, and both
    generators fold its Stop row into history-session's (`history-session-command.mts wiringRows`, `RIDERS`), which takes its 60s;
    with history-session not picked its own row stays.
  - `communication-reminder.js` (`guard-answer.js` before 2026-11-22 and `guard-answer-length.js` before 2026-10-20 - the user's rulings: the hook defends nothing, it only sends the reminder; `renamed.hooks` carries both straight to the new name) (`UserPromptSubmit` + `SessionStart:compact` + `PostToolUse` `AskUserQuestion`; never blocks) - injects the answer budget every turn (a
    1,032-char delta of the rule's section, measured 2026-12-25 - its lift list names 'step by step' beside in detail / walk me
    through / write a plan since ruling S9 (the user's, 2026-10-20), and the rule's 'or the same ask in any language' since
    audit 2026-11-03 SYS-05, the rule staying its home - audit 2026-10-14 RU06; it was 751 on every prompt), and
    again after a compaction, which drops that injection - only then since the deep hooks review 2026-10-16 (startup,
    resume and clear get it from the first prompt; 256 starts paid a second copy). On a typed prompt it also adds a note
    on the LAST reply when that reply passed the budget (`reply-budget.mts`, a `HOOK_MODULES` module required inside a try: the
    reply's prose over 900 characters or over 3 lead sentences, read from growing transcript tails of 512 KB up to 32 MB; no
    note with a `Checks:` close, a lift phrase in the typed request, a turn still running or no request found - a ported copy
    of claude-kit's `reply-budget.mjs`; the SessionStart route carries none). Its Stop half - the 1800-char prose
    block and the em-dash block - is gone (the user's ruling of 2026-10-20: a hard cap held mandated closes and depth
    asks in other languages and read as a hook error mid-conversation); the budget is a HARD rule in
    `alfred-interaction.md` that the model holds itself, and a Stop payload wired by hand exits 0 silently. After the third consecutive short correction following a long answer it injects
    the format ask (injection only). A correction turn (short, after an answer, carrying a correction marker -
    the test the analyzer shares, `correction-turn-test`; the weak 'it should' inside a wh-clause - 'what type of a
    ticket it should be' - is a request, audit 2026-10-11 SD14, session 5e550021; so is 'why you' after an explain / tell me
    verb and a 'not working' inside a because-clause, audit 2026-10-20 C20) writes one `correction` probe row;
    `ALFRED_CODE_CORRECTION_NUDGE` is seeded `log`, `inject` adds the save line (`SAVE_LINE`) - a stated preference into the preferences docs
    (`/capture-preferences`, audit 2026-10-11 SD16, 5e550022), the lesson or a project fact the correction states into
    Claude Code's own memory (audit 2026-10-10, T5 cross-track), a fact about the code that was wrong before into the project's instruction file (audit 2026-12-25); no memory server since 2.10.1 - `0` is off. Its `PostToolUse` `AskUserQuestion` half reads an
    answer typed into an ask (matching no offered label): one `ask-answer-typed` probe row, the same correction test and
    row over a short one, and a note to open a path it names and restate what it changes (audit 2026-10-10 C15 / C07).
    An ask the idle timeout closed (ruling S3, `hook-prelude-transcript.mts` `askTimedOut`) gets one `ask-timeout` probe row, the
    session's timeout marker and a note that it is no answer - no approval, consent or pick, re-ask when the user is
    back; the next answered ask or typed prompt clears the marker.
    THE SCORING'S LINES (mode-output-scoring, spec 2026-10-24 5.2 / 5.12; the switch a command since 2026-11-12):
    `/alfred-code:mode:scoring on|off [level] [level [stall] | stall <n> | rounds <n> | <n>] [floor]` (`modeFlags`; the last word `floor` writes `ALFRED_CODE_SCORING_FLOOR=1`, any other on or off line writes `0`) writes
    the mode block's `ALFRED_CODE_SCORING` (and `_LEVEL`, 60 to 100, `_ROUNDS`, 1 to 10, `_END`, `rounds` or `level`, and `_STALL`, 1 to 10 - none of the last four is seeded; the tail after on|off is a level, then `level [stall]`, `stall <n>` (read as `level <n>`), `round(s) <n>` or a bare number for rounds, and anything else, a number out of range included, changes nothing and says why; `scoringTail`), counts for its own prompt, and is answered with the
    context's first line - `[mode] alfred-code: scoring <level> rounds <r>` (or `<level> level <s>`; `off (<level> rounds <r> kept)` when off), `[mode] scoring could not be saved:
    <why> - nothing changed` or `[mode] scoring is not available here: <reason>`; while on, every typed prompt - and a compaction's start, which drops injected text -
    carries one `alfred-code: scoring <level> rounds <r> (<source>[, auto-run]) ...` line (`<level> level <s>` in level mode) naming the listed
    outputs in words, so an ordinary reply never reads as one; a message that turns it off carries `alfred-code: scoring off`. A typed stack - the skill's slash name as a word of the prose, a `<command-args>` row included, or the bare name
    right after a usage word (`using`, `with`, `via`, `run`, `stack`, `through`; final review 4) -
    adds `alfred-code: scoring <level> rounds <r> - stacked for this request - ...` with the switch off too, and on a `user-invocable-only` copy. All of it
    needs `scoringState` usable: either hook or its `scoring` part in `ALFRED_CODE_HOOKS_OFF`, or no loadable copy, and no
    line is injected, so nothing is graded and the backstop owes nothing (AC1-AC6, AC13, AC19, AC20, AC23-AC25;
    `communication-reminder.test.mts`). A line carrying only a `--mode-*` token is no stack. While auto-run is on, the context also carries `auto-run: on
    - each ask takes its (Recommended) option or is parked; only /alfred-code:mode:auto-run off ends it`. THE ON LINE (the stack-modes spec section 3): every typed prompt while a mode is on gets one
    user-visible `systemMessage`, `Modes ON: auto-run, scoring <level> rounds <r>, auto-compact` (`scoring <level> level <s>` in level mode), listing only the modes on (`auto-compact` for every cause, the project's
    variable included) - each computed
    from the stored state after this hook's own writes. A prompt that switches auto-run or auto-compact names neither: the start
    hook applies it beside this one, says what became of it and writes the status file; a compaction's start re-emits both context lines and
    no `systemMessage`. A seat's prompt carries none: the session that receives its report grades what it acts on.
    After its stdout write it hands `modesText`'s own `autoRun` and `scoring` to `session-status.mts onPrompt`, under
    `standDown('history-session')`, which rewrites the status file only when one of the two changed (spec section 4).
    The stand-down runs as the write's gate, after the compare (R137): every prompt pays the module's require and one
    small read (~2.5 ms measured, 2026-11-04) even where history-session is off - the trade for no stand-down stats on
    the common prompt (final review m7, WONTFIX).
  - `instrument-tool-usage.js` - wired env-gated: skipped unless `ALFRED_CODE_INSTRUMENT` (seeded "0")
    is exactly "1". It runs `async: true` on both routes (`settings.mts asyncFor`, the one async hook since the stop contract's shell-result halves went in the deep hooks review 2026-10-16 - a log never
    blocks or decides, so no call waits on its spawn; code.claude.com/docs/en/hooks, 'Run hooks in the background').
    Both routes spawn it and it reads the switch itself: the copy route's `[ ... ] ||` shell test left in 3.0.0, when the
    switch moved into `variables.json`, and an update rewrites the old text (`settings-hooks.mts`). A Bash, PowerShell or
    Monitor row with no description holds the command's verb. A `detail` hint is masked with the pinned credential shapes before it is
    cut (audit 2026-10-08).
  - `docs-session.js` (`SessionStart`, `SubagentStart`, `SubagentStop`, PreToolUse on Read/Edit/Write/MultiEdit/NotebookEdit/Grep (no Glob since 2026-10-16: it did nothing there), the shell route and a navigation server's two edit tools `rename_symbol` / `safe_delete_symbol` under any registration name (N6) - held like an Edit, the file in `relative_path` (I12) - and a filesystem server's `write_file` / `edit_file` / `move_file` / `append_file` / `copy_file` the same way, each read as the Write, MultiEdit, `mv` or `cp` it stands for (`asFileTool`, hooks audit 2026-11-29 B2-S1: the config and cross-project guards took them since SYS-02, this hook did not; an `append_file` is the MultiEdit of the text the file holds plus its content, a Write where the file is absent or past 4MB, batch 74); a rename is credited to that declaring file alone - the references it rewrote in other files fall to the Stop ask's 'no actor claimed' bucket and outside the turn check's root, an accepted gap (final review R9) - PreToolUse `SubagentHandback`, `Stop`) with its engine `docs.js` (copied beside it, not wired) - every docs DOMAIN (a top-level folder under the docs root holding a `watch.json`, plus the grandfathered `architecture/`) follows the branch, and HOW is declared at install time in `ALFRED_CODE_DOCS_VERSIONING` (`--docs-versioning` writes it; absent, ONE rule seeds it and is the engine's fallback, in three homes - `install/docs.mts`, `stamp-docs-root.js`, `docs.js` - pinned by one table-driven test: `local` only when the docs are kept out of git - no domain tracked, and a domain exists or git ignores the docs root - else `git`, a fresh project included): `git` means the docs are committed and git versions them per branch, `local` means per-branch section overlays under `<docs-path>/.branches/`, folded into mainline at the first mainline session after the branch merges. The setting WINS over what the repo does, and a disagreement is reported in `status` and the start block rather than resolved the other way. The start block pushes the map's orientation block (`awareness/ARCHITECTURE-ORIENTATION-AWARENESS.md`, `architecture/ORIENTATION.md` at the legacy home), cut at 4KB with a note so the read lines after it survive the harness's 10,000-character context cap (audit 2026-10-08), each branch list after it (conflicts, deleted-unmerged, on-mainline, overrides, stranded) cut at six names with a count (audit 2026-10-20, the hooks track's minor list), less any line that copies the hook's own footer (`docs-constants.mts HOOK_FOOTER`; one project's file carried a stale copy into 310 starts, and `docs.js lint` now names it - deep hooks review 2026-10-16); `SubagentStart` skips Claude Code's own seats that write no project code (`Explore`, `Plan`, `claude-code-guide`, `statusline-setup`: no block, no snapshot, never asked - the block was 27% of all hook text, 40 of its starts on those seats), and names conflict markers and duplicate ids from the engine's `integrity()` (one parse per file, never the whole lint) - a PROVISIONAL one (the first-look scan's, `scan-evidence.js --orientation`) with a stale warning, and `status` / `stale` call it stale by definition; the first change under a source root waits for a section read, per actor - a section handed to a seat never reached the main context, nor the main session's read a seat (loading audit 2026-10-21 G4) - (two holds, then a logged bypass; no hold when no doc file can be read by section; a hold with no section to hand over records its targets, and the retry of the same change passes) - a `docs.js show` the shell RUNS of a ref the engine resolves, or a Read, Grep or reading shell command of a `.md` under a domain; a Glob, an `ls`, a `watch.json` read, an echoed show line and a show of a missing ref are no read (audit 2026-10-08), and a read of a plan under `<docs-path>/work/plans/` credits the sections its `Oriented:` line names when the engine resolves them (audit 2026-10-20 C25: the first edit of every /clear resume was held); the hold pastes only a section that DECLARES a cover of the target, as 'the documented context for this path', and never one of the preferences domain - preferences-session hands those over, so one denial never carries a section twice (2026-10-21; a covering code-style section was pasted first, as 'the convention this change follows', before); word-only hits are named as candidates with their `show` line and the hold does not repeat (audit 2026-10-10 C03 / C23: a cover-less section matched on words was pasted as the convention for a test helper); a path git ignores, or one under a `TestResults/` folder, is a run artifact and leaves the hold's targets (audit 2026-10-11 SD09, session 5e550021: `rm -f` of an ignored `.trx` was held); the FINISH ask fires only when a changed file hits the capture's `watch.json` - for what a seat WROTE at its first `SubagentHandback`, denied once with the ask so the report it sends again carries the docs line (deep hooks review 2026-10-16: asked at `SubagentStop`, 48 of 48 asks came after the hand-back had delivered the report and 41 were the transcript's last row; PreToolUse fires on that tool, 35 runs recorded), else at `SubagentStop` for a seat that stopped without one (a harness with no such tool, Cursor among them) (a tool event carries `agent_id` only inside a subagent, so every write is attributed to its actor - the main session included, under one key of its own - and intersected with the tree diff; a read-only seat running beside a writer is never asked, a write the gate DENIED is never credited, and paths are compared in git's spelling on every platform), then once at `Stop` for what the session wrote itself plus every change no actor claimed - that bucket only once the main session ran a shell command that may write (`recordRun`: any step outside `READ_STEP`, or a redirect; the 2026-10-17 usage audit: a session that only read was asked about another session's uncommitted diff no claim named; a `changed-unclaimed` row instead; a `git stash` push / pop / apply records the files it moves as `moved`, claimed against sibling sessions and never asked of the session that only moved them, and the Stop ask is deferred - at most three times, an `ask-deferred` row each - while the payload's `background_tasks` shows unsettled work: audit 2026-10-20 C25) (a script's output, a tool this hook is not wired on), both in the same shape: the section named, its file, its current FIRST SENTENCE quoted, and a `set ... --expect <hash> < <file holding its new text>` that refuses a rewrite of a section another agent moved meanwhile, with a line saying the new text is the section as `show` prints it, from a file or piped in (audit 2026-10-11 SD09, session 5e550009). A section whose own text names a hit file verbatim (`docs-files.mts` `namingSections`) is asked about before the watch entry's sections, and 'changed' counts only the commits made since the snapshot (merges aside) within the tree diff, so a checkout or merge bringing another branch's commit in is not the session's change (audit 2026-10-10 C23: sessions 5e550023 and 5e550006). HEAD's reflog since the snapshot says how each commit arrived (audit 2026-10-11 SD09, sessions 5e550026 / 5e550028): a `commit` entry (amend, initial) is the session's own, a rebase or cherry-pick pick is its own only when AUTHORED after the snapshot, and a pull, merge or checkout brings commits no entry names; with no entry since the snapshot the committer clock decides. An unclaimed change whose file was last written inside an idle span of the transcript (10 minutes or more between rows, 30s off each edge, newest 32MB) is the user's own: logged as `changed-outside-session`, never asked (session 5e550018: a version bump made in the IDE during a 4h33m gap). So is a change another session on the same checkout recorded as its own write: each actor file carries the project `root` beside `wrote`, and one written after this session's snapshot claims its paths for that session - logged as `changed-by-other-session`, never asked; a file this session wrote too stays its own, and a claim with no `root`, another root, an older write or an unreadable file claims nothing (2026-10-16: a read-only session was asked about a parallel session's migration). At `Stop` the ask also says the user sees only the message that ends the turn: the docs line, then the whole last answer again as the last text of the turn (pilot 4: all 8 flow cells ended on 'docs ok'; a three-line summary hid the answer the user had asked for); a seat's `SubagentStop` ask closes on its reply being what the caller receives - the docs line, then the report its brief asks for, its `status:` / `contract_version:` lines unchanged (audit 2026-10-08 row 25) - and the hand-back ask on the report not being delivered: answer, then `SubagentHandback` again with the docs line first and the report unchanged; that retry passes and writes the `ask-answer` row (`via: handback`). With nobody at the terminal the hold and the Stop ask each write one `mode: unattended` row - once per kind per session, an exclusive `alfred-docs-unattended-<session>-<kind>` marker in the hook temp dir (audit 2026-10-20 H11: one per Stop and per held write, 61 in one session); with no watch entry and no new-module rule in any domain neither stop diffs the tree; the per-session state is written through a temp file and a rename, so a parallel call never reads it half-written; and past 2,000 dirty paths the ones a watch glob or a source root names are kept first. At `SessionStart`, before any domain check, it writes `<data root>/state/sessions/untracked-at-start-<HEAD sha>` ONCE per HEAD - the paths untracked when the change began, at most 20,000 (past the cap a path reads as the change's own), which the commit guard and `habits-commit-checkpoint` keep out of the change. Every later session on that HEAD (a resume, a compact start, a fresh-session hand-off, a `/clear`) reuses it, so an earlier session's new files stay the change's own; a commit moves HEAD, the next session takes a fresh one, and the guard falls back to the newest record until then. Only a first start (`source` startup, clear or none) snapshots, and it names the record in `<data root>/state/sessions/untracked-session-<sid>`: a compact or resume start reuses that record and never snapshots a HEAD the session itself moved (audit 2026-10-10 C09, session 5e550025: a compact start after a checkout listed 7 of the session's own new files), and the commit guard reads the session's pointer first. Writing a record sweeps the ones past 7 days. It is named in one start line when it is not empty. Also at PreToolUse, before any domain check: a write to `<docs-path>/work/plans/<name>.md` stamped `Completed:` is denied unless every line it adds or removes is a stamp line (Gated, Approved, Conformance, Completed, Status, Deviations, Result) - an Edit by its strings, a Write against the file, a shell write always - except the close that ADDED the stamp: its own actor's writes to that plan pass until an ask is answered or a prompt typed after it (`closeStillOpen`, a temp-dir marker holding the transcript's size; the 2026-10-17 usage audit: the memories line written right after the stamp was denied) - since new scope after the stamp is a new plan file or a stated `ungated: <why>` (audit 2026-10-10, session 5e550024). Beside it (the user's ruling S3, 2026-10-20): while this session's ask-timeout marker stands (the answer hook writes it when an AskUserQuestion closes on Claude Code's idle timeout and clears it on the next answer or typed prompt), a main-session write that puts an `APPROVED` / `AUTO` line into `<data root>/state/approvals/APPROVAL` - a file tool, or a shell write carrying the word - is denied 'the question timed out - re-ask'; a delete of the stamp and every other flow file pass. Also before any domain check (a first capture writes before one exists): a main-session write to the architecture map (`awareness/ARCHITECTURE-AWARENESS.md`, its orientation block, `BRANCH-DELTA.md`, `references/` or `history/` under the docs root, or anything under the legacy `architecture/` home) - a file tool, a shell write, a `docs.js set` of an architecture ref - is denied while a capture analyzer seat (`architecture` / `code-quality` / `code-style` / `related-project` / `test-coverage-analyzer`, bare or `alfred-code:`) this session dispatched has not handed back: its tool_result, or for a background seat a DELIVERED task notification with a status, its `[Subagent hand-back]` message or a TaskStop naming it, read only on such a write and only past where the last read stopped (`seatsOut`, newest 8MB); held once per dispatch (the write sent again passes, a `seat-bypass` row), never for a seat's own call, an unreadable transcript or `_GATE=0` (audit 2026-10-20 C43, 5e550027: 42 reference Edits landed while a sixth analyzer ran; a replay of the 130 audit transcripts holds that one write and no other). `docs-session:block` / `:gate` / `:ask` in `ALFRED_CODE_HOOKS_OFF` switch the parts off (the old
    `ALFRED_CODE_DOCS_BLOCK` / `_GATE` / `_ASK` at `0` are read for the 2.x line, and an update folds them in). The engine's `ceilings [--prune]` lists the map's Known-ceilings rows that are closed (a revisit cell opening on lifted / closed / resolved / done) and moves them to `history/known-ceilings-closed.md` at the home of the map, one appended table, through `set` with the section's own hash - the register only grew before (audit 2026-10-20 C27, the user's ruling 'prune only'); a row whose `where` path (holding a '/') is gone is named `stale` and kept, never moved, since a rename or move in a refactor leaves the shortcut in the code.
    Audit 2026-11-03 SYS-04: the start block's 'Versioning mismatch' line for a `git` declaration needs the docs root
    ignored, or a commit of it in history the index no longer holds (`docs-versioning.mts versioningMismatch`; docs never committed
    are not committed yet - the installer's untracked GIT-PREFERENCES.md seed read 'mismatch' at every start), and the
    'read the section covering the file' line needs a section that can answer it (`docs-watch.mts watchesSourceRoot`: a durable,
    covered domain's cover or watch entry reaching a source root; an engine copy without the probe keeps the line).
    Usage audit 2026-11-03 U27 / U36: the Stop ask leaves out a section whose newest `doc-set` row (the ledger tail, by
    `normRef`) is at or after the newest change of the files that would ask about it - it was rewritten this turn (U27-1,
    the Stop route only); an inline runtime (`node -e`, `python3 -c`, `-p`, `--eval`) whose every path word - the
    script's literals, past one after `+` or holding `${`, and the words after it - resolves under a temp root
    (`hook-prelude-git.mts tempRoots`: the OS temp dir and the harness's `/tmp/claude-<uid>`, realpath'd) and outside the
    project is no source write, and a word holding `$` keeps the old reading (U27-2). The engine's `stale` lists a
    section with NO covers line, in any domain but `preferences`, once a commit since its stamp ADDS a file in a top-level folder the tree of the stamp lacks, outside
    the data root (`no-covers-new-files`; the covered reason is `covered-files-changed`): one `git rev-list --no-walk
    --ignore-missing` orders the stamps newest first and drops an unknown sha, only the newest two are diffed
    (`--diff-filter=A <sha> HEAD`, 1s for the order, 1.2s a diff and 0.5s a tree, inside the hook's 10s), a failed call lists nothing; `status`
    keeps `outgrown` for the covered rows and lists these as `addedSince`, and the start block names them in one line
    (U36: a capture written before a module existed read as current for good).
    PLAN FOLDERS (PF1, 3.12; R31, R32; `planFolderWrite`, before the stamped-plan read, for any actor): a file-tool
    write or a literal shell write target that `layout.planOf` reads as a folder plan is denied in two cases - a
    `status.json` or `scoring.json` beside its `<id>.md` (`plan-json-write`, by shape whatever the file holds, `rm`
    and `mv` of it included: the repair of a broken one is the user's), and the `<id>.md` of a plan whose
    `status.json` reads approved and not reopened (`approved-plan-write`; the denial names `decide`, `deviate`,
    `add-task` and `redesign`). Everything else passes: before the approval, while reopened, an absent or unreadable
    `status.json` (fail-open), a folder with no Markdown (no plan), no `layout.planOf`, no engine.
  - `preferences-session.js` (PreToolUse on Read/Edit/Write/MultiEdit/NotebookEdit/Grep, every MCP call (a navigation server's
    two edit tools and five lookups read by tool name, N6), LSP, Skill and the shell route, the file and shell rows run inside
    their dispatchers; `SessionStart`, every source; `SubagentStart`; `UserPromptExpansion` on the run names) - the user's
    preferences docs under `<docs-path>/preferences/` bind every actor, and a rule only asks for the read (the user's rulings
    of 2026-10-21: `alfred-preferences.md` is a read-on-trigger pointer, this hook makes the read happen). The FIRST file edit
    of each actor (the main session, and each seat by `agent_id`; a shell write's target resolved where the command's own
    `cd` leaves it, and one under the OS temp dir, the harness scratch root or the payload's `scratchpad_dir` - none
    holding the project - no edit: usage audit 2026-11-03 U17, the 7.9k code docs handed over for scratch files) is held
    until the code docs that exist were read -
    the entries of `PERSONAL-CODE-PREFERENCES.md` and `ARCHITECTURE-PREFERENCES.md` whose `Scope:` reaches the target
    (`scopeOf`: preferences.js's glob reading, a glob with no `/` matched on the file name, a path with none matching
    everything under it; a plain area or no `Scope:` reaches every edit), each without its `Check:` line, then
    `PROJECT-CODE-PREFERENCES.md`'s sections that cover the target plus its cover-less ones, the other entries and sections
    only named (a later edit a not-yet-handed entry or section reaches waits again). The user's two docs have no doc cap
    (the user's ruling of 2026-10-22: the hand-over is capped, never their docs): an entry that does not fit the room stays
    unmarked and the retry hands it over, every doc after it waiting its turn (`codeParts` `later`), and only an entry no
    room holds whole is cut once with a Read line - `preferences.js lint` fails one past 5,000; a designer's start, which has
    no retry, names what did not fit. A glob reaching no file would hide its entry from every edit, so `preferences.js lint`
    notes it and every update names it (`docs.deadScopeLines`, through the capture's `deadScopes`; the Stop check
    re-reads them only when a preferences doc moved or the one file it saw under a live Scope is gone, `state.scopes`,
    so a turn with nothing changed runs no `ls-files` - R081; `watch-merge --doc` adopts an older capture's entries for
    that doc once, `docAdopted`, so a hand-added entry outside its kinds survives the next merge - R082; the hook reads
    `Scope:` through the script's own `scopeOf`, one reader since review 2026-10-23, so the two cannot drift); a glob aimed at the wrong EXISTING folder no script can
    judge, so `preferences.js reach` shows what each `Scope:` takes (count, file types, three paths - the capture reports
    it; the capture asks the user to confirm each new glob's reach) and `lint` and every update name a `Check:` that measures files its `Scope:` does not reach (`reachIn`, `docs.mismatchLines` through the capture's `scopeMismatches`) - and the FIRST git write (`shell-writes.mts` `gitMutates`, plus a branch, tag or worktree branch made by
    name, `gh pr merge` / `create`, `gh release create` / `edit` / `delete`, and text naming git that `gitText` could not read; a `git apply` without `--index` / `--cached` / `--3way` writes only the tree and draws no hold - U19a)
    until `GIT-PREFERENCES.md` was, read live with its `<!-- locked: <key> -->` entries first as the SEED states them (an
    edited copy is named, never handed over as locked). The denial HANDS THE DOCS OVER, so a retry is all it costs; both
    holds share ONE room when one command triggers both, git first (`INLINE_CAP` 7,000 of pasted text, the names of what was
    left out capped at 700, the rest named as a `node .claude/hooks/docs.js show <ref>` line when the engine and
    `preferences/watch.json` are there, else a Read line). Only a WHOLE read marks a doc read (audit 2026-10-21 H-Q1): a Read
    with no range or one reaching its last line, a whole-file shell reader naming it by its path and printed where the model reads it (`| less` is, a pipe into a cutter or a program and a redirect to a file are not), a
    `docs.js show` of each of its sections; a `sed -n a,bp`, `head` or `tail` range marks each section it covers from
    heading to last line, every line the whole doc, and a partial, piped or redirected range nothing (usage audit
    2026-11-03 U18: a section read by range was held again and a 21.4k plan Write discarded). A judge (`JUDGE`: an `agent_type` ending `solution-designer` or `-verifier`, or
    one of the four finding seats `code-quality-analyzer`, `security-auditor`, `integration-reviewer`, `output-scoring` (the grader is handed the code docs it grades a plan against, AC27) - a BARE name where the install
    stamp's `library-agents:` line records its copy (`copiedSeats`: every route since 2026-11-23, when the seats left the core), and
    `alfred-code:<seat>` still, for an older session's spelling, so another plugin's or the project's own `security-auditor` is no judge: side notes
    of 2026-10-22, the user's rulings 'Alfred's own, all judges' and 'drop the names') holds no edit tool (checked against `meta/seat-tools.json`), so no edit hold reaches it: `SubagentStart` hands it the code
    docs, every project-doc section the room fits, and marks them in its record; the entries one room could not hold come
    with its first reads (the user's ruling of 2026-10-22) - each Read, Grep (`path`) or LSP call (`filePath`) outside the preferences folder - a Grep's hand-over adds
    `GREP_STEER`, locate through the navigation tools (the LSP), Grep only for a literal already located (the user's
    ruling 'Hold both, steer off Grep'; Grep rides `file-guards.js`, LSP its own row) - and each
    navigation-server symbol lookup (`NAV_READ`: `find_symbol`, `find_referencing_symbols`, `get_symbols_overview`,
    `find_declaration`, `find_implementations` - a seat told to locate before it reads may never call Read), and each
    shell read of a file (`shellReads`: `cat`, `sed`, `head`, `grep`, `rg` ... with an argument naming a path on disk outside
    the preferences folder - as written, through a variable the command itself sets (`scanShell` `expandVars`), or as a glob
    one entry matches, each looked up where the command's own `cd` leaves the shell; never `wc`, `ls`, a pattern or a sed / awk program; a search given no path, `rg` reading no pipe or
    `<` input or a recursive `grep`, reads the folder it runs in, as the Grep tool does; so does a reader `find -exec` or
    `xargs` runs, and a `Select-String` fed by a file listing; a grep word earns the steer too - the user's answer 'Stale
    run + cheap shell cases'; a computed path `$(...)` and an inline script `node -e` stay unseen, the next visible read
    bringing it instead), gets the next part as `additionalContext` and runs (card item 13, 2026-11-23: a denied read and its
    retry cost two calls a part - 11 in two sessions; only an edit or a git write still waits for its docs)
    until every entry has come, so an install whose docs fit one room sees nothing handed on a Read. The main session's RUN - the last
    `capture-` / `loop-` / `task-` / `issue-` / `mode-` skill, `review-code` or `review-security` (or a built-in `code-review` /
    `security-review` the user types) it started, bare - is kept in its
    record: from a `Skill` call, or from `UserPromptExpansion`, since a typed command makes no Skill call
    (code.claude.com/docs/en/hooks, read 2026-10-22: typing /name bypasses PreToolUse); a skill that is no run leaves it.
    A review run (`REVIEW_RUN`: `review-code`, `review-security`, the two built-in reviews and the code and architecture quality captures and loops) is the
    main session reviewing without an edit, which no edit hold reached (the user's ruling 'Hold its first review skill'):
    its first Skill call is handed the code docs as `additionalContext` and runs (card item 13), a typed one is handed them at its expansion, and the main
    session's reads then bring the next part like a judge's until every entry has come. A design run (`DESIGN_RUN`: `task-design`, `issue-diagnoser`,
    `task-build-from-scratch`; item 4, 2026-10-25) ends in a plan and may never make a scoped edit, so its chat load - the
    Skill call or the typed expansion - is handed the code docs as `additionalContext` beside the skill's text and never
    denied: one room (`INLINE_CAP`), the rest named one `read <doc> '<entry>'` line each (capped at `NAMED_CAP`), only what
    was pasted whole marked, so the actor's first scoped edit still hands the rest; a seat's load gets nothing new. The architecture analyzer is handed
    `ARCHITECTURE-PREFERENCES.md` alone at its start, told to report a departure as a smell by id, only inside an
    architecture quality run (`ARCH_RUN`; the user's ruling 'Hook pushes the arch doc', which replaced the brief's
    hand-listed entries) - the map capture, the solve flow's scoping pass and the version upgrade dispatch the same seat
    to describe the code as it is, so a side note of 2026-10-22 kept them out (up to 7,000 chars per module seat, and a
    smell the map should not carry; the user kept it, 2026-10-22); a seat handed it keeps an `arch` mark so its reads bring the rest.
    Where no hook ran, the quality brief opens with `Run: architecture quality` and the seat reads the doc itself on that mark
    (the user's answer 'Yes, the brief marks the run'). The run ENDS at
    the user's next typed turn - any but the run's own `<command-name>` row; a skill body, a summary, a command's output, a
    notification, a hand-back frame, a `!` shell row, an Esc's interrupt marker (a user row with no `isMeta`, measured) and a
    tool result are no turn, nor a reply that only says go on (`GO_ON`: continue, go on, proceed, carry on, resume, keep
    going, yes, ok - the user's answer 'Keep go-on replies', after a side note that a typed 'continue' after an Esc ended
    the run) (`typedTurn`) - checked only where it matters, an analyzer's start and a
    reviewing main session's read while entries are left, from the transcript offset the record took when the run started (`runAt`,
    `runFile`; the user's answer 'Transcript check at the hold', so no hook runs per prompt); an ended review run is dropped
    from the record, and a transcript that cannot be read keeps the run. A compaction keeps the run and the `arch` mark, a
    `/clear` ends both. Any other typed message ends it; a later analyzer then reads the doc on the brief's mark. The actor key
    drops an `agent-` prefix, since the documented examples spell one seat's id with it on one event and without it on
    another. Any other seat that can write (`seatGetsPush`) is handed the code docs at its start, its first edit bringing
    the rest. One that cannot gets nothing there: the other analyzers and diagnosers record or diagnose rather than judge
    against the preferences, so alfred-preferences.md alone points them at the docs. The record is per actor, `<data root>/state/sessions/preferences-<session>-<actor>.json` (the OS temp
    dir when that cannot be written, and a one-line note instead of a hold when neither can), written through a temp file and
    a rename and swept past 7 days (`sweepStale`). A PreToolUse call loads, decides and saves it under `<record>.lock` (an
    exclusive create, waited up to 3 s, taken over past 10 s, unlocked when neither works): Claude Code runs the hooks of one
    message's parallel Reads at once (T10 live check ta-M4, 2026-11-04, 2.1.318 - three 1.5 s hooks overlapped, two parallel
    Writes did not), and two unlocked calls each handed a judge the same part. A `clear` start deletes that actor's marks. A `compact`
    one keeps them, the run and the `arch` mark, and adds a note naming the docs read before it (`compactNote`), and a seat's own compaction - which runs the SessionStart hooks inside the seat, the payload carrying
    its `agent_id` (loading audit 2026-10-21 G3: 77 of 77 seat compactions) - pushes that seat's tool order, the host lines and the note.
    `PERSONAL-PREFERENCES.md` - how the user wants the assistant to work (the user's ruling of 2026-10-21: loaded at session
    start and present after a compaction) - binds every main turn, so every main SessionStart (startup, resume, clear,
    compact, fork) PUSHES it as `additionalContext`, comment lines dropped, cut at a line past `PUSH_CAP` (3,200;
    preferences.js lints the doc at 3,000) with a Read line naming the rest; a resume or fork pushes it again (ruling G7: the
    duplicate is cheaper than a session without it); a missing doc, an empty one or one with no `##` entry pushes nothing, and
    the rule says to read it before the first reply when the push is missing (the hook off, `minimal`). A seat answers the
    main session, never the user: nothing is pushed into one.
    THE TOOL ORDER (tool preferences phase 1, 2026-10-24; spec `docs/superpowers/specs/2026-10-23-tool-preferences-design.md`,
    machine-local): after the personal doc, every main SessionStart pushes the capture-preferences script's `toolsLine`
    (`stack/skills/capture-preferences/scripts/tools.js`, required from `../skills/` beside the hook; absent, the line is
    absent and every other push stands) - one line per job, its ranks from `TOOLS-PREFERENCES.md` or, for a job the doc
    leaves out, the adapter table's defaults (`tool-adapters.json`, built from `meta/tool-adapters.json`), each rank the
    doc chose that this machine cannot reach named once and left out - a DEFAULT rank the actor cannot reach is left out
    unnamed, the normal state once the stack shipped no server (no-MCP plan Task 11, 2026-10-24: the line named two or three
    servers the user never had at every start) - each job with its `ToolSearch select:` load line (the memory tools' line
    lives here alone since memory-session retired, 2026-10-24). A malformed doc - its shape, never a tool this machine or this pin lacks, which only skips that rank - states only the entries
    that resolve plus three of its problems, never a default; an over-cap one states nothing but its problem. The line has its own
    cap (`TOOLS_LINE_CAP`, 4,000 chars): past it the Load clauses go, then the tail, so the personal push before it and the
    line together stay well under Claude Code's hook-output cap. Once
    per project with no doc it suggests `/capture-preferences tools` (`wantsSuggest`, then `markSuggested` only when the line
    sent carries it - an empty or cut line spends nothing, R043b; a `<data root>/state/tool-preferences/suggested` marker;
    one that cannot be written says it again). A doc that is a link or not a regular file (a FIFO would block the read) is
    never read and named in the line's source and by `tools.js lint` (R042); a `Job:` is read in any case (R041). Every SubagentStart but Claude Code's two guides
    (`claude-code-guide`, `statusline-setup`) gets the seat's own order after any doc push: a seat whose definition the hook
    finds - the project's copy (`.claude/agents/<name>/<name>.md`, then a flat `<name>.md`), or the core's `stack/agents/<seat>.md` for an old `alfred-code:<seat>`;
    another plugin's `<plugin>:<seat>` from `agents/<seat>.md` under the install record in `installed_plugins.json` that
    reaches this project, narrowest scope first (`pluginAgentFile`, R040) -
    only the ranks its `tools:` / `disallowedTools:` grant, with no load line when it has a `tools:` line; any other seat
    the main session's, no suggestion; a seat's own compaction re-sends its order. `preferences-session:tools` in
    `ALFRED_CODE_HOOKS_OFF` switches the line off and nothing else. Measured on a default install (no doc, no
    server, 2026-10-24): 364 chars at a main start - LSP and WebFetch are deferred built-ins (`deferred` in
    meta/tool-adapters.json), so each carries its own `Load: ToolSearch select:` clause, the one the navigation rule and
    LOAD_NAV point at (final review B2; 303 before it) - 303 at a verifier's or an implementer's, which load none, 225 at
    the evidence gatherer's; 846 at a main start with the record's serena, context7 and memory-service registered (1,104 /
    603 / 450 with 2.10.0's three stack plugins, against the 207 / 321 chars of the memory line it replaced).
    THE HOST'S SHELL TRAPS (audit 2026-10-14 RU13, the user's ruling; here since memory-session.js retired on 2026-10-24): every
    push it makes at a start - a main session's, every seat's (the guides' too) and a seat's own compaction - ends on THIS host's
    `hostLines`: the Windows Git Bash line on win32, the two zsh lines where the Bash tool runs a zsh (`CLAUDE_CODE_SHELL`, else `$SHELL`), nothing on bash, so a start with
    nothing else to push still says them. They left the always-on `alfred-navigation.md`; a per-host hook line is no per-OS
    rule copy (`rule-prose.test.mts` M68). `preferences-session:host` in `ALFRED_CODE_HOOKS_OFF` drops them and nothing else.
    Its stdin is read as the guards read theirs, `fs.readFileSync(0)` (the file and shell dispatchers run it in-process, which a
    bounded async reader cannot serve); Claude Code closes the pipe after the payload.
    Each doc is read where it first sits - the session's folder,
    its checkouts up to the git top level, then a linked worktree's main checkout (`hook-prelude-twin.mts checkoutsOf`), which alone
    holds the two personal docs git keeps out (audit 2026-10-21 Q-1; `preferences.js` reads the same way); a doc that is a
    link where it first sits is never read, nor passed over for another copy (PF-1: a cloned repo could point one at a
    credential store). A target in a seat's `.claude/worktrees/<n>/` is judged as the project path it mirrors. Exempt
    targets: outside the project, the data root and the docs root (bar the plan folders - a plan under `work/plans/` is
    held), `.claude/` and `.git/`. It holds with nobody at the terminal - it asks nothing, it hands content over - writes one
    block row per hold (`kind` `code`, `git` or `git+code`), and fails open: malformed state reads as no record and is
    rewritten.
  - A workspace child's start and writes (release 3, 2026-10-27; `layout.mts` resolves every path, the switch at `0`
    turns all of it off). `docs-session.js` names each linked ancestor whose docs root holds a domain, nearest first -
    `Workspace root docs (read-only): <abs docs root> - <areas>`, the areas by `docs.js domains()`'s rule - in the main
    session only, and in a child with no domain of its own too; `ignore docs root` here or in a nearer member drops it.
    `preferences-session.js` reads a doc the child lacks from each ancestor's preferences folder after its own
    (`layout.ancestorPrefsDirs`, `ignore doc <file>` skipping one) and points a hold at it by absolute path, and its main
    start adds the workspace root's memory index: `Workspace root memory (read-only): <dir>/MEMORY.md`, then the first 60
    lines, 6 KB of UTF-8 and the room the personal doc, the tool order and the host lines left of 9,500 characters, each
    cut at a line, the path alone under 300 left (Claude Code swaps a hook context past 10,000 characters for a preview).
    `guard-cross-project-write.js` denies a write into ANY linked member's memory folder before the account-dir allowance,
    with no allow route (branch `ancestor-memory`, the block naming the child's own memory); a folder the child also owns
    stays writable. A folder a member's `settings.local.json` names counts only while git answers 'no match' for that
    file (`untrackedLocal`, Claude Code's own trust test). Known ceiling (R172, accepted 2026-11-04): an archive that
    ships its own `.git` with an index leaving the file out reads as untracked - no git check tells a crafted index from
    a real one, so trusting such a folder is the user's act when they open it.
  - A joined member's holds (workspace stage 6, 2026-11-13). Both `preferences-session.js` and `docs-session.js` judge a
    PreToolUse call whose file sits in a joined member by THAT member's docs. The member test runs first and is cheap:
    `layout.hasMembers(start)` reads the start's own workspace record, so a project with no member (no record, or a
    child that is its root's only child) never loads the owner rule and replies as before. The owner rule is
    `preferences-session-members.mts ownerOf(input, start)` - ONE member per call: a file tool's path (an LSP call's `filePath`, a move's destination then its source, a copy's
    destination), a navigation tool's `relative_path`, a git write's folder (`-C`, a leading `cd`) before its targets, else the first shell write target
    that `layout.memberOf` places in a member, each resolved where the command's own `cd` leaves it and a seat's
    worktree path (`.claude/worktrees/<n>/...`) read as its main checkout's. `layout.enterMember(root)` then puts the
    member's `ALFRED_CODE_DOCS_PATH` and `ALFRED_CODE_HOOKS_OFF` into the env for the call and gives back the undo, so its
    own off-list counts beside the session's (`docs-session:gate`, `preferences-session:tools`, a whole hook). The
    first hook holds the first Edit and first git write under the member with its code and git docs. The second holds
    the first change under the member's source root with its sections; a member with no durable docs leaves the call to
    the start's gate. Every such reply opens with the path line `Project <rel> - paths below are from <rel>/.`, so the
    commands it names (`docs.js show`, `where`) are run from the member's folder. Per member and actor the state is a
    `-m-<sha256(rel) 12>` record: the first hook's beside the start's records in `<data root>/state/sessions`, the
    second's `docs-session-<session>-m-<key>.json` in the OS temp folder; a `compact` or `clear` start drops or re-arms
    them for that actor, a `resume` keeps them. Writes are banked in the START's write record, start-relative, and
    ledger rows carry `member`. THE ENTRY PUSH (R6 measured yes: a PreToolUse `additionalContext` reaches the session
    and its seats): an actor's first call under a member that is not held is answered with what the member's own
    docs add - the second hook's orientation (`orientation(root, docs, cap)`, the block cap lowered 200 at a time until
    the path line and the whole text fit 5,000, so the where / show lines are never the part cut; claimed by the
    exclusive file `docs-session-<session>-m-<key>-e-<actor>.json`, `EEXIST` dropping the piece and any other failure
    sending it; `docs-session:block` off sends none and makes no claim), then the first hook's tool order (`orderLine`,
    `suggest: false`, never for a `NO_ORDER_SEAT`; `preferences-session:tools` off sends none) and, main session only,
    the personal push - each only when the member's OWN copy of the doc differs from the one the start reads (`ownDoc`),
    recorded as `entered` under the record's lock. Rooms: a denial carries the pushes while its whole reason stays at
    or under 7,000 (`INLINE_CAP`), else they ride the next call that is not held; an `additionalContext` push is
    5,000 for the second hook and 3,600 for the first (whole pieces, the first always goes, so a long personal push
    waits one call); the dispatcher joins them under 9,500 with room for one more guard's note of up to 898. The
    finish asks, the start blocks and the typed-run records stay the start project's. A Cursor payload stands both
    hooks down before any of this; stage 5's block names the member's docs there. The proof is the `member:` and
    `entry:` tests of both hook suites and `docs/workspace-source-evidence.md` (Stage 6).
  - `history-session.js` (`SessionStart` + `Stop`) with its engine `history.js` (copied beside it, not
    wired; its Stop process also runs the turn build check, above) - a machine-local record per session under `<data root>/state/history/` (no `.gitignore` of its own since 2026-10-13 - the data root's
    one file keeps it out, and an update removes the `*` file earlier releases wrote; no `watch.json`, so no docs domain): at `Stop` it
    reads only the transcript bytes past a stored offset (8MB at most per pass) and keeps the commits since
    the session's start sha, the files left dirty, the plan file written (project-relative, or `~/` under the home
    directory) and the user's AskUserQuestion answers (credential shapes scrubbed, 300 chars each, 60 kept).
    It also keeps what the chat said (`history-turns.mts`): per turn the words the person typed (300 chars) and the turn's
    last reply (1200), both under the chat turn's mask (`history-mask.mts maskedTurn`: a line about a credential is not saved;
    rulings and the rest lose shapes alone - the two rules and their limits are in `repo-memory-data.md`), the newest 40,
    the oldest dropped to keep a record under 100 KB (all 200 under 20 MB). Where the mask throws, the pass saves no turn.
    Whose row is typed is `typed-request.mts`, shared with the last-reply check. `show` prints the turns and `find` reads
    them; `last`, `rulings`, the start block and `/alfred-code:collect-session` never carry them (nor the `transcript`
    path `find` reads to leave the turn under way out, a prompt queued in that turn included). The turns are saved only
    where git ignores the record or no repository holds it (`committable`): a clear 'not ignored' removes them, at a session
    start from every record; a git that cannot say leaves a saved record as it is. With no session id in the
    environment, a save in the middle of a turn can answer that turn's own search.
    `history.js find <words>` (`history-find.mts`, ranked by `history-find-match.mts`; loaded by that verb alone) prints at
    most 12 rows of what the project already holds: the docs root, the data root's plans and the history records of the
    project and its workspace members, the project's tracked Markdown and its memory folders (`layout.memoryDirsOf`; a
    folder that is the home or holds it or the project is none). A file `.alfred/.sensitive-paths` lists
    (`layout-sensitive.mts`, the data-class guard's own reader), a file over 1 MB, a link that leaves the project (or the
    memory folder), the running session's newest turn and a list that cannot be read all leave text out; its one child process is `git ls-files`. Its git
    calls run lock-free (`GIT_OPTIONAL_LOCKS=0`) at 1.5s each, so a pass's six (the sixth `committable`'s) stay inside 10s (audit
    2026-10-08; a session start whose records hold turns adds one per record folder);
    at `SessionStart` it injects the last
    `ALFRED_CODE_HISTORY` records of the SAME branch (a count since 2026-10-21, item 10: seeded 3, at most 10, `history-command.mts
    historyCount`) in at most 150 chars plus 150 per record (600 at the seed - a flat 200 per record left no room for one
    record beside the ~160-char frame), framed as history, never instructions - a record that read no
    transcript row and holds no commit, ruling or plan takes no slot, and a plan no longer on disk is left out (audit
    2026-10-10 C23); a plan still on disk carries where it stands NOW (`planStates`, the user's run order of 2026-10-28:
    the next session had to open the plan to find its next task) - `(<done>/<all> done; <its Resume: line>)` from the
    habits-plan-writing cards (counted only beside a `status:` line - a superpowers plan's `### Task N:` headings carry
    none, and a finished one read `(0/N done)`) and the Resume: line that skill rewrites after every tick, or `(completed)` once its
    `Completed:` line is there - read from the plan as the block renders, never recorded at Stop, the Resume: text
    scrubbed and cut at 80 chars; another format, no regular file (a fifo would hold the start), an unreadable one or one
    over 1 MB keeps the path alone; a question is
    shown once, at its newest answer, and past the cap the ruling lines leave round-robin across sessions, each session's
    newest kept longest, then the older sessions' plan states (oldest first), then an older session's own line (audit
    2026-10-11 SD16, 5e550029: the older session's rulings were cut whole and re-asked), and the newest session's plan
    state last (one more line follows the block, outside its cap, where a doc or another session's record exists: the
    `find` command - `withSearchLine`), its Resume: text before its count (a plan folder's count and Resume: text from its `status.json` through
    the writer script, required on first use; an unreadable one gives the path alone - PF1) - and prunes past 200 records or 180 days. No model call, fail-open, `ALFRED_CODE_HISTORY=0` off (nothing recorded or injected); an update moves the stack's
    old on seed `1` to `3` (`history-switch-is-a-count`).
    THE STATUS FILE (session-inspector, the user's contract of 2026-10-29; the sections cited are its spec's):
    `session-status.mts`, a module with
    no stdin carried beside the hooks (`HOOK_MODULES`, which lint check 48 reads too), keeps `<root>/<data root>/state/sessions/status/<session
    id>.json` (`.alfred/...` unless an absolute `ALFRED_CODE_DATA_PATH` moves the data root; `statusFolder`), schema 1 - `schema`, `session`, `fullContext`, `updatedAt`, `model`, `window`, `resumeAt`, `autoRun`,
    `scorer`, `autoCompact`, `handoffPrompt`, `plan`, a public contract that only ever gains fields. It sat in `<root>/.claude/session-inspector/status/` through 3.12.1;
    the data root's own `.gitignore` keeps the new file out of git, so no exclude line is written for it. `plan` (PF1, 3.12) is
    `planField`: the plan folder the session works on, relative to the root with one trailing slash, carried by every write and
    null once its `status.json` says completed or the folder is gone; a file without the key is upgraded at its next write. The base is the root (`CLAUDE_PROJECT_DIR`, else the start cwd) - the cwd base of 2026-10-29 replaced on 2026-11-18 after the user's report of a status folder in every working folder; a session started in a linked worktree has that worktree as its root (A8). THE GATE (status-file-root design, 2026-11-18): `readerOn` writes only while `alfred-mods@*` or `session-inspector@*` is enabled in the merged `enabledPlugins` (user `<CLAUDE_CONFIG_DIR or ~/.claude>/settings.json`, project `.claude/settings.json`, local `settings.local.json`, managed settings and their `managed-settings.d` drop-ins) and nothing overrides it (a `--plugin-dir` session lists `alfred-mods@<any>: true` in the account `settings.json` or the project's `.claude/settings.json` or `settings.local.json` - a `--settings` file is never read, since Claude Code gives a hook no path to it); a settings layer that cannot be read adds nothing, and only a throw in the gate itself reads as off. The settings are re-read at every write moment (A6), so enabling the mod mid-session writes at the next Stop or prompt, and a disable stops the file's updates. The id matches
    `^[A-Za-z0-9_-]{1,128}$`, the payload is no seat's and no data-root segment is a link that leaves the project (`linkedState`, fail-closed: a link that cannot be resolved counts as outside; a refused write leaves one `status-write` row, `result: refused`).
    The fields are fresh-session's own numbers, `autoRunFor` (one decision with communication-reminder's line - stricter than
    `autoStampLive`, the stamp must name the session), `scoringState` and the newest open plan's `Resume:` text from
    `history-start.mts openPlan` (section 2, 3; null while `ALFRED_CODE_HISTORY=0`). `fullContext` reads `compact` wherever no
    fresh session is offered - `autoRun` true, or nobody at the terminal (`hook-prelude-host.mts unattended`, which also reads
    the hand-written `AUTO` stamp `autoRunFor` refuses) - else fresh-session's rule; a Stop whose second read finds
    `autoRun` changed rebuilds. Written at SessionStart (always), at Stop
    when a field but `updatedAt` changed (an unchanged file over 24 hours old gets its mtime moved) and at
    communication-reminder's prompt when auto-run or the scoring changed - tmp plus rename, a failure swallowed (section 4, 5). A
    prompt's write re-reads the file just before its rename and keeps a `handoffPrompt` a Stop wrote since its first read
    (R135); a Stop landing between that re-read and the rename (the build-and-write span) is still lost, and the next
    Stop, which recomputes the field from history, writes it back - a stated residual, no lock on every prompt (final
    review m6, WONTFIX). The
    gates are this hook's (`historyOff`, Cursor), so `HOOKS_OFF=history-session` stops it at all three events. The
    SessionStart prunes every status file past 7 days (`now - mtime > 7 days`, the session's own kept) in the new folder alone (`pruneStatus`).
    THE LEGACY SWEEP (Part 3 of the 2026-11-18 sweep design, reshaped by the data-root move): nothing writes under `.claude/session-inspector/status/` any more, and the legacy list `<data root>/state/sessions/status-folders.json` and the old exclude pairs belong to `removeStatus` alone, which removes pairs and never writes one. At SessionStart (reader on or off, once `sweepDue` finds an absolute base in the list or the root's legacy folder) `removeStatus` runs with `rootMinAgeMs` over the status files earlier versions left - a subfolder's at any age, a linked worktree's top and the root's only once 25 h old (`SWEEP_ROOT_MIN_AGE_MS`, a session of the old version owns a younger one) - with the existing care (never `HANDOFF.md`, `plans/`, `scores/` or a folder holding anything else), inside the 8s deadline; a base still holding a file or not reached keeps its list entry and pair. The installer runs the same sweep, with the same 25 h guard, on every writing install and update (`sweepSessionStatus` in `scripts/install/uninstall-command.mts`, called from `alfred-code-layers.mts`), so the folders go at the update, not only at the next session start. Each write leaves a
    `status-write` probe row (`ok`, `slow` past 200ms, `failed`, `refused`, with `gateMs`, the time of the whole `statusFile` call - the gate, the folder stat, the root check and the link check), a start with the reader off one `status-gate` row (once per SessionStart, a compact start included) and a sweep that removed anything one `status-sweep` row (`files`, `lines`, `bases`, `ms`).
    Uninstall takes the files back through the module's own `removeStatus` (audit 2026-11-03 SYS-03; `uninstall-command.mts
    removeSessionStatus`), which with no `except` and no `rootMinAgeMs` removes the `PRUNE_NAME` files of the new folder - under the kept data root the uninstall passes and under the root the hook writes to, each once, refused on `linkedState` - and the folder once empty (`removeStateStatus`), then, for the legacy folders, the files a status write named under the root and each listed base and the folders they leave
    empty, then each exclude pair the old release added for those bases - session-inspector's own files beside `status/`, a line of the
    user's own and another project's pair still in use stay. A stack pair (the comment with its anchored line right under
    it) whose status folder exists in NONE of the repository's work trees goes too (E-batch SYS-03: a base the list had
    dropped kept its pair) - it excludes nothing; the work trees are listed once per common
    dir (`git worktree list --porcelain`, 1.5s), and with no answer nothing is swept. The root-form pair is one line the main
    checkout and every linked worktree share, so a sweep keeps it while any work tree in git's listing still holds a legacy
    status file, or when the listing cannot be read; an uninstall takes it with its listed base. A lone anchored line is the user's. The 8s deadline binds the hook's own sweep alone: the installer has no hook timeout, so `removeSessionStatus` passes `uptime: () => 0` and the clean-up is never cut short (a test seam can still inject an age). Past the deadline `removeStatus` spawns no git: it keeps the list, cut to the bases not reached, and their pairs, and returns `late` (a group whose exclude file cannot hold the pair, or has no drop set, is never counted; a `worktree list` the deadline cut marks its group late too) - a caller that notes it says to run again.
    `docs/install-footprint.md` lists the file and the legacy clean-up.
    THE PLAN KEY (PF1, 3.12; R28-R30): `onPlan`, called by the fresh-session hook at a plan call's PreToolUse, is a
    fourth `when` of `writeStatus`, `'plan'`: the candidate is checked first (`planField`) and compared with the
    file's value - equal is `unchanged`, no build and no write - and a write carries `autoRun`, `scorer` and
    `handoffPrompt` from the file. A call naming a plan outside the root sets `null`, the newest call winning. The Stop
    fallback runs at Stop only (`when: 'changed'`), when the carried value is empty, and reads the history entry's
    folder plan; SessionStart keeps `null`. A folder plan's `handoffPrompt` names `plan-status.js resume`, with no
    backticks (R26).
    Nine files carry `PF1 flat plan - until 4.0.0` (`tests/plan-flat-readers.test.mts` lists them): one grep finds
    what 4.0.0 removes.
  - `forge-session.js` (`SessionStart` + `SubagentStart`) with its engine `forge.mts` (a library, the classifier) and `forge-lexicon.json` (the vocabulary, overlaid by
    `<data root>/forge-lexicon.json`: words under the keys the base has, and R013's three open maps - a host's kind in
    `hints.kinds`, a known kind's CLI in `hints.clis`, its `how` (https) and tap-less `brew` in `hints.install`, never an
    `after`; every other new key is named in the start's `Forge:` line, never dropped silently) - the forge-neutral half of the git gates (spec 2026-10-23, the user's rulings: concepts,
    not a list of CLIs or servers). `forge.mts` reads any call as a concept by its WORDS - a CLI's noun then verb, an API
    call's method and path, an MCP tool's name and its selector values - so `guard-ungated-commit.js` gates a merge or a
    branch write on every transport and `preferences-session.js` holds the first one; a forge noun with no known verb is
    `unknown` (an ask, a deny where nobody can answer - `dontAsk`, `bypassPermissions`, print mode, `ALFRED_CODE_UNATTENDED=1`, `ALFRED_CODE_GUARD_ASK=0`, Cursor). On the MCP route a branch, tag, file or release word counts only on a
    FORGE-SHAPED server (repo coordinates in the input, a forge word in the key with no local `repo_path`, or launched as
    a forge server) - Supabase branches, Sentry releases and AWS tags are not forge calls (final review F3). E-batch fn-1 /
    fn-4 / fn-10: a tool whose name holds `run` beside `code` (`browser_run_code_unsafe`) is no pipeline act; inline code is
    read only where an interpreter runs it - its `-e` / `-c` string, a heredoc or here-string of its own stage, one an
    earlier stage of its pipe passes on, or one opened inside its own words (`python3 -c "$(cat <<'EOF' ... EOF)"`, final
    review I1), never the whole command (`cat <<EOF > notes.md` beside a `node -e` is text); `gh
    api -F <key>=@<file>` is a hidden body; curl's `-K` / `--config` file is read (64KB, from where the call runs) and
    parsed with the call, one it cannot read or past the cap making the call `unknown` - a descriptor (`/dev/stdin`,
    `/dev/fd/N`, `/proc/self/fd/N`) is never opened (the hook's own stdin is drained) and a non-file is refused by stat
    before any open a FIFO would block (final review M2). A value joined to its flag reads as one behind it (`-XPUT`, `--method=PUT`, curl's `-sd`, PowerShell's `-Method:Put`), and a repo flag before the verb changes nothing (`gh pr -R o/r merge 3`). Nothing is ledgered: the act ledger (`ACTS-<session>.jsonl`) and the ref watch that read it left in
    complexity stage 1 (B9, 0 fires in 442 sessions); files an older release wrote under `<data root>/state/forge/` stay,
    inert. A bare `pull` with no verb, no number in a later word and no merge flag downloads (`docker pull nginx`, `git pull origin main`); over MCP it also takes no selector, no number and no tool word of its own. A call whose every URL is a server on this machine is a forge call only by a forge's path (`repos`, `projects`, `_apis`) or a known change-request act; a call whose first flag is `--help` is none, and `gh pr merge --disable-auto` merges nothing - neither where a later `--help=` or `--disable-auto=` takes it back. A forge publish act chained behind a
    push is gated as if it stood alone (E-batch 4b, a side review of fn-9): it needs the receipt when the push moves
    nothing (a dry run, nothing ahead - the denial names the chained act); a merge behind it is refused under a reviewed
    head (R015 below) and passes under a waiver.
    A merge naming no number checks its branch's tip (R015, `forge-api.mts branchSelector` / `forge-remote.mts branchHead`: the current or the
    named branch on its push remote - `branch.<b>.pushRemote`, else `remote.pushDefault` - else its own remote, else the
    checkout's; a branch checked out from a PR ref reads that change's head). The merge is judged on the repository and
    its remote as they stand BEFORE the command runs, so under a reviewed head only a merge nothing runs ahead of is
    judged (`runsFirst`), and every merge the command names is judged, not only the lead one: any command before it but
    a plain git read (`GIT_READS`, literal, no setting, `--output` or file redirect; a carried script runs where its
    carrier stands), one inside its words other than `cat` / `echo` / `printf` or such a read, a word in front of it
    other than an assignment (`setsid -f`, `time`), a pipeline peer other than an output filter after it (`tail`,
    `head`, `cat`, `grep`, `wc`; a text tool or filter only when it writes nothing - a redirect that reads, duplicates or
    goes to /dev/null, so `cat x > .git/HEAD` cannot move the branch gh reads), a lone `&` anywhere outside quotes, heredoc bodies and comments, a loop keyword
    anywhere, or a substitution the shared reader never opened (`${X:-$(...)}`, `$(( $(...) ))`, an unquoted heredoc
    body) refuses it, naming what runs first - seven reviews 2026-11-05 broke every reading of what runs first (a push's
    join, remote, refspec and sources, a pull, reset, checkout or config write, an exported HOME, a function, an
    expansion); the cost is one call more for `git push && gh pr merge`. The push gate reads a push's words with `forge-remote.mts pushRead`: a dry run goes
    ungated only when certain (an unknown or abbreviated option, a later `--no-dry-run`, `--end-of-options`, a word the
    shell expands - `$X`, `$(...)`, a brace list, a glob - or `--exec` / `--receive-pack` read as a real push; `-on` is
    the push option 'n'), and a dry run or a push with nothing ahead goes ungated only as the command's ONE push
    (`pushAlone`: no other push or built git subcommand, only plain git reads before it, nothing beside or inside it, no
    loop, background part, carried script, prefix, call-level setting or checkout - audit 2026-10-08's `git status &&
    git push` stays ungated). 'Nothing ahead' is git's own answer (`forge.mts pushWouldMove`: the push's words, push
    options left out, as `git push --dry-run --porcelain --no-verify`, 6s cap; a move, an error or no answer is ahead),
    since `push.default=matching`, a remote's push refspec, a local upstream or a stale tracking ref send what HEAD
    against `@{u}` calls level. A git call whose subcommand the shell builds (`git $S`, `xargs git`, `xargs -I{} git
    {}`) or that sits in a substitution the reader never opened is gated as a push;
    `-R` / `--repo`, a missing branch, a branch tracking another branch and a detached HEAD leave the local rule.
    The hook itself: one line under 200 chars at start (the remote, its host and kind, the forge CLIs on PATH, the MCP
    servers that are forge servers by launch command or URL, never by name) and no network; a PostToolUse or `Stop` row an
    older install still wires answers exit 0 with no output, and no migration unwires it. `ALFRED_CODE_FORGE_WATCH` and
    `forge-session:watch` are read by nothing; the `forge-watch-retired` migration takes the key out of an install. The
    verified routes the classifier is tested against are `scripts/fixtures/forge-corpus.js`.
  - `rules-session.js` (workspace stage 4a, layered native rules 2026-11-23; five `SessionStart` rows, `--part 1` to `--part 5`, ONE `SubagentStart` row, `--part 1`, and one `PreToolUse` row on Read/Edit/Write/MultiEdit/NotebookEdit folded into `file-guards.js`) - the rule loader. Claude Code loads `.claude/rules` itself, so the installer writes each picked stack rule there as a marked native file (a member's too, in the member's own `.claude/rules`) and this hook sends only what the native files do not carry. A project's own rules come from `.alfred/stack/rules/*.md`, and each linked workspace member's. The project is the first checkout of
    the start folder (`CLAUDE_PROJECT_DIR`, else the payload's `cwd`) holding `.alfred`; a repository never set up below a
    stamped folder is served from that folder (`setUp: false`, the owner's answer 4). The nearest holder wins a name, a
    native `.claude/rules` file at one holder first (Claude Code only - the name is listed as `loaded natively:` and not
    sent; on Cursor native files count for nothing); an `ignore rule` drops a rule held above
    unless it is one of `LOCKED_RULES` (recommendations.json `always.rules`, check 73), and a root's `member-picks:` rule
    reaches only the members whose stamps pick it. A file that is a link or over 64 KB is skipped.
    - CLAUDE CODE, part 1 only (`SessionStart` and `SubagentStart` - a subagent loads the native rule files itself, so it needs no rule text: check 3, `docs/layered-native-rules-evidence.md`): the always-on store rules that have no same-name file in `.claude/rules` yet, with the line 'run /alfred-code:update so Claude Code loads them itself', the members index of a root's main-session start (`memberIndex`: a line for each child its record lists, ignored ones out and one whose own record does not point back at this root left out too (hop rule N1), naming the child's instruction file and its rule-file count - at most 12 lines and 1,500 characters, then `- and <k> more`, which the `rules-push` row's `members` does not count; no index while `ALFRED_CODE_WORKSPACE` is 0; none at a seat start), and, at a session start, the line that the stack's agents moved out of the plugin while the stamp still says `seats-route: plugin` and no seat is linked. Part 1 is one part of at most 9,900 characters (the harness caps one hook's context at 10,000); a rule that does not fit is named on an unsent line, never cut. `--part 2` to `--part 5` print nothing, and no `SubagentStart` row wires them: no path rule and no member block is sent on a touch any more, since the native files hold them. `Explore` and `Plan` seats get nothing. `resume` and `fork` send like a startup. Part 1 appends one `rules-push` probe row (`mode: probe`, chars, parts, unsent, source, members - the index's line count) to the session's `hook-blocks` ledger.
    - CURSOR (judged from the payload; the copy route alone - on the plugin route Cursor runs this row as a bare `node` and gets nothing): it reads no `.claude/rules` and sends no touch event, so a `SessionStart` sends it every rule with no marked copy in the project folder it opened - path rules with their globs named - and each member's rules in up to five parts of 9,900 characters (a rule too long for one part cut at line ends, its last chunk sharing its part with rules that fit; where that leaves a rule unsent, `parts()` packs a second time - largest first, a rule no open part holds whole cut at line ends over the room left, ' - continued' on each later chunk, never sent in half - and takes it when fewer are left out, so a set that fits keeps first fit's bytes; past part 5 named on an unsent line, and a rule of which only a part arrived named on a 'Cut off' line instead. A cut inside a code fence closes it and opens it again in the next chunk, as its mark and one short info word. A rule longer than all five parts is placed last and sent cut over what the others leave. The shipped pathless rules may take four of the five, check 73); a member rule named like one the workspace holds is headed as replacing it, and two members sharing a rule name get no note about each other. A Cursor `subagentStart` gets nothing. Only a session opened in the project folder itself (the real path of `CLAUDE_PROJECT_DIR`, else the payload `cwd`, equals the project's) stands down, because the copies are read for the folder the session opened: a linked worktree or a subfolder gets every rule's text. NOT VERIFIED: whether the editor also loads a parent folder's `.cursor/rules` when it opens a subfolder (the vendor page does not say); if it does, a subfolder session gets each rule twice, and the history's editor check asks for it. In that folder a rule whose `<project>/.cursor/rules/<name>.mdc` is a regular marked file (no link at any of the three levels, 65,536 bytes or less, opened once with `O_NOFOLLOW` and `O_NONBLOCK` and judged by its descriptor) is not sent; members unchanged; a read error sends the text.
    - THE FILE-TOOL ROW (Claude Code only, `rules-summary.mts`, a module the hook calls, never wired): every file tool records which child folder holding its own `.claude/rules` the file sits in (`<data root>/state/sessions/rules-touched-<session>.json`, real-pathed, a record past 7 days swept), and an Edit, Write, MultiEdit or NotebookEdit gets the key line (`keyLine`, 240 characters) of each path-scoped native rule whose `paths:` match its file, walked up from the file's folder and kept inside the session folder, plus the child's `alfred-awareness` line, once per session, actor and file (`rules-edit-<session>-<actor>.json`); a Read prints nothing. A glob matches the way Claude Code reads it (`**/`, a trailing `/**`, `*`, `?`, `[...]`, `{a,b}`, and a pattern with no `/` in any folder; a glob with a leading `!` or an unclosed `[` or `{` matches nothing and check 73 fails a shipped one).
    - THE SUMMARY LINE: `communication-reminder.js` adds `Native rules, full text in context - follow them: <level> (<a> always-on, <p> by path) + <child> (<n>)` to each prompt reminder - a count pair for each level from the topmost ancestor below the home folder down to the session folder (after the `claudeMdExcludes` of the session folder's two settings files and the account's, matched against a rule's path and its link target), then each touched child's total. Nothing when no level holds a rule.
    It reads its gates through the prelude
    (since stage 4c it is not switchable: `hook-prelude-constants.mts UNSWITCHABLE` keeps it on under the off-list and `minimal`, and
    `selection.LOCKED_HOOKS` holds it and the config guard on in every answered selection - a None turns every other hook
    off, and the read-back still says `hook none`) and two itself: no `.alfred/stack/rules` in the
    chain prints and writes nothing, and a `--part` argument is never read as a CLI call. Limits: a seat's own compaction
    is unmeasured, and the Cursor live cells are NOT RUN. `always-on-surface.mts` counts check 33 with its `render`. `session-surface.js` still reads the member markers older installs left (`membersEntered`); nothing writes a marker any more.
  - Formatter after an edit: DECLINED (hooks audit 2026-10-08, coverage map) - no measured incident; formatting is
    the project's lint and the verifier's job, and a PostToolUse formatter rewrites files under the model between its
    own edits, so the next `old_string` misses.
  The guided walk's hooks layer makes them selectable, the whole catalog recommended (a selection with
  no `hook` lines keeps every hook on; the install phase's None emits `hook none` through `stack-select.js
  --hooks-answered`, that phase only, which switches every hook off).
