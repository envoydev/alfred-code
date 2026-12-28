# /alfred-code:update - the close: AGENTS.md, the post-check, the clean-up

Read in the same call as step 3's `--log` call (`update-walk.md`), on the fast path and the slow path alike - the
installer has run, and this is the rest of the run.

## 6. Reconcile the project's AGENTS.md

Run the check first and paste its output - its rows (a named path that no longer exists, a command that does
not resolve, the template's own text still live) are this step's facts, whatever the reading below finds:

```bash
node "$TMP/repo/scripts/agents-md-check.js" --root .
```

Then read `$TMP/repo/stack/skills/habits-adjust-agents-md/SKILL.md` - the whole body, never a heading
diff (measured: a run that skipped it and diffed the `## ` headings left every improve-mode check unrun) - and follow it inline with
`<stack>` = the `$TMP/repo` path, written as the literal `RESOLVED` path, no shell variable, and each command in a call of its own, exactly as the sibling `configure` command's step 12: its improve mode adds the
sections the template gained and OFFERS a fix for what its check reports (never in the recommended
option - a check row is heuristic, applied only when the user picks it), an older seed's rules list (a
`stack-rules` row) is offered for removal, the project's own prose is never overwritten, and every change is
shown before writing.
The installer touches the old names only where the stack wrote them: an instruction file it seeded and still
holds at its hash it rewrites from this release's template (`AGENTS.md: the unfilled seed refreshed ...`, `CLAUDE.md:`
on an install whose name answer was CLAUDE.md), and
the generated rules it re-spells (one `renamed: <file> - <n> ...` line per file) - report those lines. A file that is the project's own it only NAMES, and step 3's `--log` call carries
that as `warn: !! <file> is yours and names <n> old stack name(s) ...`. Never splice those by hand (audit
2026-10-11: a hand `sed -i` after an ask that showed no diff, on a file git did not track).
The re-spell is three numbered actions, in this order, never merged:

1. **Print the plan:** `node "$TMP/repo/scripts/update-preflight.js" --respell --root .` - `respell: none` asks nothing
   and ends here.
2. **Show the diff as reply TEXT** - its `respell:` / `-` / `+` lines verbatim in a fenced block in your own message,
   not left inside the tool result: the user sees a Bash result collapsed, and three re-spells were approved with the
   diff only there (audit 2026-10-20 C15). The ask goes out only after this message.
   The stop contract denies the ask when the chat has not shown the diff, and denies its re-send once more: print the diff first, never re-send a blind ask.
3. **Ask once:**

```ask
Re-spell the old stack names in <file>? The diff is in the message before this question, each line exactly as it will be written.
- 'Re-spell them (Recommended)' - each line exactly as the plan shows it, and nothing else in the file
- 'Leave them' - the file keeps the old names, which no longer resolve to a skill or seat
```

On a yes, the same call with `--apply` writes those lines alone and prints `respelled: <file> - <n> line(s)`
- report it. Unattended, take the Recommended option and log it.
The installer has also dealt with the file's name: on step 2's name answer (`--instructions-file`) it renamed each file
of the other name - root, `.claude/` and each part, `git mv` where git tracks it - and named any it left (a file of the
new name beside it); with no answer this run, an unedited `.claude/CLAUDE.md` an earlier release seeded moves to
`.claude/AGENTS.md` on an AGENTS.md install and an edited one is named. Report those lines, and never rename a file
outside that answer.

**Run the compare whatever the delta says** - the template being unchanged UPSTREAM says nothing about whether THIS
project's AGENTS.md still matches it (measured: a user asked it twice, verbatim, five and a half minutes apart, after
the old template-unchanged skip). When it comes back clean, say so in one clause and write nothing.

The step closes on ONE receipt line, which step 7 repeats verbatim: `agents-md: compare <clean|N additions> -
check <N rows>` - the sections the compare offered (`clean` when none) and the rows the check printed (`0
rows` when none). A close with no receipt is a step 6 that did not run (audit 2026-10-11).

## 7. Post-check

Every line below is READ from something already in context - step 2's output, the one post-install grep, and the
step-3 `--log` call. Nothing here is stated from memory, and nothing needs another call but the hygiene check and,
after a cascade, the load check.

Report the version delta, then what THIS install refreshed: step 2's `changed-here:` line (the release's own
`changed:` beside it when they differ - 'skills 9 here of the release's 10'), naming the paths from the compare's own
`status<TAB>path` rows - never the installer's `installed/refreshed this run` counts, which are the SELECTION size.
Then the `--log` call's `renamed:` and `pruned:` lines VERBATIM (never a count from memory - measured: a close said
'Renamed: 35' against 34 in the log), each `taking over a copy the stamp did not record` line (an older stack copy
the run refreshed), the PLUGINS line (the plugin version moves), the ENVIRONMENT line, the
NEW-ITEMS line (what arrived, what was taken, what stays off - say where that switch lives - or was left, and any
`unknown`), the release notes step 2 printed, step 6's `agents-md:` receipt, and the restart line.

- **COMPARE** - the signal step 2 named, one line: `no-stamp` or `compare-unreachable` (refreshed without a baseline),
  or on `TRUNCATED`: 'the compare was capped at 300 files - run /alfred-code:configure to reconcile what it may have
  missed', with configure on the suggestion card. No signal: no line.
- **REPORT** - the grep's `report: .:` line and its `new session needed:` line, each word for word, and nothing re-counted from the
  tree. The report line counts what this run added, updated, removed and kept as the user's own, with the names (the first 8). The
  `new session needed:` line comes only when the update changed rules or agents; a run that changed none has the report line alone,
  and no session line is said. Where it is there, say that rule files and agents load when a session starts: the user starts a new
  one (or `/clear`) to pick them up. A workspace run
  has one `report:` line per level: this project's carries `.`, and each updated child's comes under its row in WORKSPACE, below.
- **SEATS** - the grep's `seats:` line verbatim: where the agents come from on this route, so an absent
  `.claude/agents` reads as the plugin route, not a loss.
- **AGENTS** - the grep's every `agents:` line verbatim (`agents: <value> (saved|--agents|default - both)`, then `agents: <value> (yours, .claude/settings.local.json)` where a value of the user's own serves), each `!! agents:` line, and its `!! variables: ALFRED_CODE_AGENTS` line where present: a tracked `variables.json` at local scope held the team's value, so the answer was dropped - tell the user to change it with the team, or, to choose for themselves alone, to run `/alfred-code:configure` ('Choose for this machine only', the installer's `--agents-mine`). An `auto-compact: Claude Code is not served` line goes in too, verbatim.
- **CURSOR** - the grep's `instructions: Cursor ...` line verbatim: this project serves Cursor and its instruction file is one Cursor does not read. The line names what changes that; move and rename nothing from this run. An `instructions: git shows ...` line goes here verbatim too: a `local` install left that file for its user to commit or exclude. No line: say nothing.
- **ENVIRONMENT** - the installer prints one line per env change, named by the file the scope writes
  (`settings.local.json env: <old> renamed to <new>`, `<key> removed (retired ...)`,
  `<key> seeded (<value>)`, `<key> <old> -> '<new>'`). Report those lines; when there are none, say 'env: nothing
  renamed, removed or seeded this run' - a claim the silent log AND step 2's `env-keys:` before-state support. Never
  assert it from memory. The `settings.local.json: created ...` line also arrives as a `warn:` line - report it once,
  here.
- **DATA ROOT** - every `docs root:` / `docs move:` / `data root:` line the grep caught, verbatim.
- **SESSION STATUS** - every `session status:` and `.git/info/exclude:` line the grep caught, verbatim; a 'kept' line adds that the next session start finishes it.
- **LAYOUT** - every `layout:` line the grep caught, verbatim, or 'layout: current - nothing moved'; a `layout: kept`
  line goes on the follow-ups card with the one action its shape leaves - three shapes, three actions:
  - `layout: kept <old> - <new> already holds it`: a doc at both homes, the new file the live one; diff the two and delete the old
    (a ledger or state file at both homes settles itself - a `layout: merged` or `layout: removed` line - and leaves nothing).
  - `layout: kept .branches/ - it holds doc versions, prune them first`: those are live branch versions of the docs -
    fold or drop each with `node .claude/hooks/docs.js prune <branch>` and the next update removes the folder; never
    delete it by hand.
  - `!! layout: <folder> holds raw session copies ...`: nothing moved; keep the new folder out of git (the data root's
    `.gitignore`), then re-run `/alfred-code:update`. A session that started before 2.8.0 runs its old hooks until the restart and writes the old
  folders again; the next update moves what it wrote.
- **GIT HYGIENE** - the one extra call this step makes, after the installer and before `$TMP` goes:
  `node "$TMP/repo/scripts/git-hygiene.js" --root .`. A `git-hygiene: offer <root>/<TAB><why>` line
  means git lists the data root as untracked while nothing under it is meant to be committed; ask ONE
  AskUserQuestion (a write, so it is asked - not a follow-up):

  ```ask
  Ignore <root>/ in git? <why>.
  - 'The committed .gitignore (Recommended)' - one anchored line the team shares, so no clone lists it as untracked
  - '.git/info/exclude' - this clone only, no committed file touched
  - 'Leave it' - nothing is written, the next update asks again
  ```

  and apply the answer with `--apply gitignore` or `--apply exclude`, reporting its `applied` /
  `current` line. Where more than one project of this run has an offer, ONE ask names them all, and the answer is applied
  to each with its own `--root <rel>` - never one ask per child. Where git newly lists `<data root>/.gitignore` or
  `<data root>/variables.json` as untracked, say once that both are for the project's commit, on purpose. A `none (...)` line is not reported. A `refused <file> (<why>)` line (exit 1) means nothing was
  written: report it verbatim. The fix: make the file a regular writable file, or pick the other home in `/alfred-code:configure`. Unattended, take the Recommended option and log
  it.
- **NESTED** - read only when step 2 had a `nested:` row: each `remove-nested:` line its removal printed, verbatim. A nested
  install the user kept is one follow-ups line: '`<rel>` holds an install inside this repository; the next update asks again'.
- **LEGACY** - each `!! legacy install: <folder> - run /alfred-code:init there` line of `$TMP/plan.txt`, verbatim, and one follow-ups line for it: that folder holds an install an earlier release made, and nothing in it was changed. No such line: say nothing.
- **WORKSPACE** - read only when `update-workspace.md` ran the cascade or its hold call, which write `$TMP/cascade.txt`: append
  `; cat "$TMP/cascade.txt"` to the hygiene call. A `cascade.txt` with no
  `cascade: done` line is a cascade still running: wait for its completion notice and read it again. One row per
  project from its `cascade: <rel><TAB><state>` line - `<rel>`; its version from step 2's plan row, for a `held` row the
  stamped version alone (the left side of its `version=` field), and `-` for a project step 2's plan printed no row for,
  a `gone` or a newly joined one; and `updated` / `unchanged` / `failed` / `skipped` / `gone` / `held` / `gone-kept` / `nested` -
  each `!!` line, each `report: <rel>: ...` line and each `instructions: <rel>: ...` line under it verbatim, then the `cascade: done ...` line. A `nested` row is a child that is part of this repository now: it is not unfinished and puts nothing on the follow-ups card, and its `cascade: <rel> is part of this repository now` line is pasted as it stands. A `gone-kept` row is a folder that no longer
  holds an install: its line stays in this project's file until a cascade runs. After the rows, report each project
  joined or re-checked by this update and the ignores applied to it, one line each (`update-workspace.md` names them). Any `held` row puts ONE line on the
  follow-ups card: '`/alfred-code:update` here again, answering yes, updates the held projects' - and, where the core is
  installed for the whole account, that a held project already runs its new hooks and agents beside its older copies.
  A child whose plan row carried `policy-rev: stale` puts `/capture-awareness in <rel>` on the follow-ups card, run in that
  child: its AGENTS-AWARENESS.md predates this release's policy.
  Then ONE call,
  `node "$TMP/repo/scripts/workspace.js" check-loads --root <rel>` for each `updated` child (none: no call), joined by ` ; ` (each is
  one logged-out `claude -p` in a throwaway account, up to 90 s), and paste every `!!` line it prints. A `loaded twice`
  line, and each `failed` or `skipped` child, puts `/alfred-code:update in <rel>` on the follow-ups card.
- **SERVERS** - the `mcp servers:` block the grep caught (an install an earlier release gave MCP servers, on its
  first update onto 2.10.1 or later), verbatim: the removed line, each `add it back:` line, any `mcp <name>: kept` line and the
  `mcp data:` line. No block: say nothing.
- **RESTART / WARN** - the `--log` call's `restart: yes|no` (a report LINE, not a question) and every `warn: <line>` (a
  fail-soft that fell back and continued - not a re-run trigger), verbatim.
- **FOLLOW-UPS** - the `context7-local removed`, `node comes from one nvm version folder`,
  `node comes from nvm's current link` (the two Node-pin warnings, each with its whole fix text),
  `claude-hud has no status line yet` and `!! <spec> <version> is under its safe floor` lines (a plugin the pass left under its manifest row's `floor` - claude-hud below 0.15.0 carries two HIGH
  advisories; its update command is in the line), verbatim when caught, once each here (the last two also arrive as `warn:` lines).
- **VALIDATE** - step 2's `validate: yes` (the version delta spans more than one release) adds a
  `/alfred-code:validate` suggestion-card row with that reason. A line
  `policy-rev: stale ...` (the installed usage-policy rule's stamped revision is behind the shipped
  skill's, or carries none) adds a `/capture-awareness` suggestion-card row with that reason: validate never
  rewrites that rule. Both absent adds
  nothing. Update prunes only what upstream deleted; what this project stopped needing is validate's pass. The
  `/alfred-code:validate` suggestion row reads `in a new session (/clear first)` after an update in the same chat, since
  validate reads the install this run just changed.
- **AUTO-RUN** - when `<old>` is 3.28.0 or older, one report line, verbatim: 'Auto-run now does harmless acts by itself once you are away for 10 minutes, and lists them at the close. To keep them parked, add `permission-park:away-acts` to ALFRED_CODE_HOOKS_OFF.'
- **OWED** - the `--log` call's `owed: <n>` and `retired-kept: <n> - <kind> <name>, ...` lines. An `owed:` above 0 lists each `warn:` line under 'Owed',
  drops the verbatim 'Nothing is pending ...' line below and closes through the ask. Only on a `retired-kept:` line above 0, the ask carries:

  ```ask
  <n> retired copies stay as yours (the retired-kept line) - move them aside?
  - 'Move the retired copies aside (Recommended)' - each moves to <data root>/backup/<date>/<kind>/<name>; nothing is deleted
  - 'Keep them' - they stay as your own files, never refreshed
  ```

  On the yes, run `node "$TMP/repo/scripts/install/alfred-code.js" update --source "$TMP/repo" --scope <scope> --installed-only --move-aside '<kind> <name>'...`
  with one `--move-aside` per `retired-kept:` name, before step 8, and paste its `moved aside:` and `backup:` lines. Unattended, take 'Keep them'.

The run rewrote `alfred-code.stamp` - the next update or configure diffs from here. Name `/capture-awareness` (when
installed) as the USER's next step when step 2's `changed-here:` line shows `skills=` or `agents=` above 0 - gated on
THAT number alone (the installer re-copies every file every run, so any other gate is always true; the generated
inventory stamps each skill's first sentence, which drifts with content-only updates). A `changed-here: not counted`
line (a capped compare, which cannot say what moved) also names `/capture-awareness`, since a renamed seat or skill may
sit in the files it did not count, or on a `policy-rev: stale` line. Never invoke it from this run - the line is the user's to run, and no guard stops a
Skill call of it; the report line is the mechanism. Name `/capture-awareness project` as well when the log
holds `the run book is RUN-AND-DEBUG-AWARENESS.md` - the project info and resources docs are new, and only that part
writes them.

**The run closes on a suggestion card, never on a question.** After the report, list the follow-ups that are the
USER's to run - the restart, `/capture-awareness` (when the gate above fires), `/capture-awareness project` (the run
book line), a manual-only capture whose output is
stale, a server's data to delete (the `mcp data:` line) - as `Suggested next steps`, the recommended one first and each with the one reason it matters. **When step 3's `--log` call printed `restart: yes`, the RESTART is row one** - every other follow-up runs against the session still holding the OLD hooks and plugins. A follow-up that is
itself a deliberate run - any capture, a loop - carries a fresh-session note beside it: 'run it in a fresh session;
started here it re-sends this walk's history on every one of its turns'. Under a restart row the note reads 'run it
in the session the restart opens' instead - one action, not two the user can order wrongly. No AskUserQuestion over
them - and read that narrowly: **it forbids an ask about the FOLLOW-UPS, nothing else**; the asks the steps mandate
(new items, the prune confirm, a guard hook's adoption, git hygiene) are unaffected. Under the card, print
`Done: <old> -> <new>` and `Left for you: <the follow-ups, or none>`, each on its own line: an auto-run reads the two and
asks for no second close. Close with this line, verbatim,
as the LAST line of the message - nothing after it:
'Nothing is pending on this run - these are yours to run when you choose.' The stop-contract
guard reads that sentence as a finished close; without it a 'done + next step' card is blocked as a stall.
The line is CONDITIONAL: print it only when the card carries nothing OWED and step 3's `owed:` line reads 0. A still-required user action - revoke the old token, fill in a credential, run a rotation - IS pending, so name it and put the close through the ask instead.

## 8. Clean up the temp dir - ALWAYS

Remove `$TMP` per `$TMP/repo/setup-plugin/references/source-protocol.md`: `rm -rf "$TMP" "$MARK"`, a call of its OWN - never chained with another command - on EVERY exit path:
after the fast path, after refresh + prune, after refresh-only, after a blocker, and after a
user 'no'. Then, as a separate call after it (read-only, naming no run dir), confirm the project tree holds only installed artifacts by LOOKING, never with
`git status`: the stack's own gitignore advice ignores `.claude/` wholesale, so a porcelain status
over it is empty whatever is sitting there. `ls -a .claude` plus a check that no archive, extracted repo,
`raw.json`, `selection.txt` or `install.log` was left in the project - anything stray is named in
the close-out, not silently ignored.
