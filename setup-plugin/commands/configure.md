---
description: "ADJUST an existing Alfred Code install - see what an update would bring, then add or drop rules, agents, skills, hooks and plugins and change the stack's settings, area by area, each change on your consent (a drop's dependents included); any scope, or a move between scopes. NOT for a first install - that is the sibling init command; a plain refresh is the sibling update command."
argument-hint: "[--docs-versioning git|local] [add|drop <row> ...]"
disable-model-invocation: true
---

# Configure Alfred Code - adjust an existing install

You are adjusting an Alfred Code install that already exists. Same discipline and the same walk as
`init`'s install phase: drive it interactively, walk the selection one layer at a time, always show the
prerequisite report before running, never run past an unmet blocker. `stack-select.js` does the
deterministic work; you orchestrate. Two differences from that install phase: the walk runs in DELTA mode -
the baseline selection is what is INSTALLED, not the recommendations, so every layer is a straight
modify with no recommended phase - and the action is `update`, not `install`. (For a no-questions refresh that also prunes what upstream removed, the
sibling `update` command is the shorter path - this command is for CHOOSING what changes.)

**The arguments, checked before any call.** This command reads two things after its name, in any order. One is the
docs versioning flag, spelled `--docs-versioning <value>` or `--docs-versioning=<value>`, its value `git` or `local` in
any letter case - lower-case it, as the installer does (`scripts/install/args.mts`); step 11 passes it on. A bare
`--docs-versioning` with no value passes nothing, as before. The other is a typed change: the words that do not start
with `--`, read as 'A typed change' below says. Any other flag value, another flag, or words that hold no `add`, `drop`
or `remove` verb stop the run before the first tool call, so nothing is read or written. Print this line:
`usage: /alfred-code:configure [--docs-versioning git|local] [add|drop <row> ...]`
then one line naming what was typed, and end the turn. Why here: the installer refuses such a value before it writes,
but it runs only at step 11, after step 8 may have written through `variables.js set`.

## A typed change

`/alfred-code:configure add angular-material skill only` is the user's whole answer: make that change and ask
nothing they did not name. Why: such a request once stopped on the usage line, and the user was told to walk three
asks by hand to add one skill (2026-12-08).

- **Read it.** A verb - `add`, or `drop` / `remove` - then one or more row names, each with an optional layer word
  (`rule`, `agent`, `skill`, `hook`, `plugin`, or its plural). A second verb starts a new group: `add sqlite skill and
  drop devops-conventions`. `only`, `just`, `the`, `and` and `please` carry no meaning.
- **Step 1 runs as written** - find the install, the include call, the inventory and its table. Its closing ask is
  not put: 'Adjust the selection' is the answer.
- **Resolve each name** against the rows of the `stack-select.js --table` call of its layer - or of every layer, where
  no layer word is given - by exact name in any letter case. Read `references/walk.md` first, as step 3 says, for the
  `raw.json` and `dropped.json` those calls read. A name with no row, or with rows in two layers and no layer word,
  takes ONE AskUserQuestion before anything is written - its table pasted first, as every ask's is: the closest rows
  as options, then 'Walk the areas instead', which goes on at step 2 as a run with no typed change.
- **A row already in the asked state** - an add of an installed row, a drop of one not installed - gets one line and
  changes nothing. When every name is such a row, the run says so and goes to 'Clean up'.
- **Step 2 is not asked:** the areas are the layers the names fall in. Each of those layers prints its banner, its
  recompute and one line naming the change, `[step 5/12 - skills] add angular-material (your request) · next: hooks`;
  every other step prints its banner with its one skip line, as a skipped layer does. Its ADD and DROP ask is not put,
  since the typed change is the answer, so its table is pasted only before an ask that follows it. The plugin's `guard-layer-table.js` reads the typed change the same way and holds no next step for that ask.
- **A cascade the user did not name keeps its ask:** a row the closure adds as required, a locked drop's dependents and
  an orphan each take walk.md's consent ask, with its table, as in a walked layer.
- **The asks the change did not name take their keep option:** step 8 is skipped and step 9 keeps the permission mode;
  step 10's check runs - a blocker still stops the run - and its pins ask takes 'Keep them'; step 11's place and name
  asks keep the `answer=` of step 1's lines; step 12 is skipped. Step 1's offers are not put.
- **The close** names each ask not put with the option it took, in one line, and that `/alfred-code:configure` with
  nothing after it walks every area.

**THE PLUGIN CACHE IS THE SNAPSHOT - the common run downloads nothing** - the shared contract lives at
`${CLAUDE_PLUGIN_ROOT}/setup-plugin/references/source-protocol.md`; read it first, in ONE Bash `cat`, and hold the whole run to
it: resolve the snapshot once into `$TMP/repo` - copied from the newest valid plugin-cache entry, downloaded only when there is none (the reference owns the fallback), use every tool
from that snapshot, hand it back with `--source` in step 11, and remove `$TMP` per the 'Clean up'
section on every exit path. The protocol's 'Narrate, don't trace' section governs every tool
call: one quiet call per recompute, no pasted tool output except the decision tables, one narration line between steps.
This command's extra stake in the snapshot: its revision is what step 1 compares the stamp against
to report what an update would bring - an archive's `RELEASE-SOURCE` commit, or the `v<version>` tag of
a plugin-cache copy, which carries no `RELEASE-SOURCE` (never probe for one there).

**Table before question - no exceptions.** Any table or report the user decides from (step 1's `--inventory` table, every layer's `stack-select.js --table` catalog, the `plugin-settings.js` report) is pasted into YOUR message, byte-for-byte in a fenced block, BEFORE the AskUserQuestion that asks about it, unless the gate's note under the table call says it printed the table for the user - never after, never only in the ask's preview panel, never replaced by 'shown above' or a prose summary. A tool result is collapsed in the UI, so a table you only ran is a table the user never saw. This is the one sanctioned exception to 'no pasted tool output', and the plugin's `guard-layer-table.js` hook voids the answer to an ask whose table is missing and prints the table itself.

**Every ask in this run goes through the AskUserQuestion tool** - concrete options, the recommended one
marked, free text via Other; a prose question or a bare stop-and-wait is invalid. A plain-text option list is
the fallback only where the harness lacks the tool.

**House voice in every line this run emits** - narration, tables and the asks alike: single
dashes, never em-dashes, and single quotes in prose. A fresh or refreshed install may have no
`alfred-interaction.md` rule loaded at all, so this command's own text is the only place
the voice can come from.

## The ladder - announce every step

Twelve user-facing steps; the machinery between them runs silently. Before EVERY question, one
banner line so the user always knows where they are, what is being decided, and what comes next:

```
[step 3/12 - rules] adjust the installed rules · next: agents
```

1 install status · 2 areas · 3 rules · 4 agents · 5 skills · 6 hooks · 7 plugins · 8 environment · 9 permission mode · 10 prerequisite check · 11 update · 12 AGENTS.md (optional)

**The skeleton is INVARIANT - the stability contract.** Every run prints all 12 banners, in this
order, exactly once each. A step that does not apply THIS run still prints its banner followed by
ONE line naming why it is a no-op (`[step 7/12 - plugins] skipped - area not selected`,
`[step 12/12 - AGENTS.md] skipped - the user declined`), then moves on - a step never silently
vanishes, and steps are never merged, reordered, renumbered, or invented. Two runs must be
comparable banner by banner; the content varies, the skeleton never does.

## Do not

- Do not fall back to a full re-install - this is the update path; a from-scratch install is the
  sibling `init` command's install phase. Never present a layer question without its
  `[step n/12 - <name>] ... · next: <name>` banner or without the full-catalog table.
- Never drop a locked row on the user's behalf, never remove an orphan silently, and never
  re-offer an orphan the user chose to keep - the reason column is the answer, the dependent's
  layer is the remedy.
- Do not paste tool output other than the decision tables, or run chatty per-file commands - the 'Narrate, don't trace' contract
  holds for the whole run.
- Do not skip the area pick, the walked layers, the add/drop rounds, the prerequisite gate, or the explicit-removal
  pass ('A typed change' names what it skips). Do not write the archive, the extracted repo, or the working files into the project
  tree, and do not leave `$TMP` behind on any exit path. Do not commit anything on the user's
  behalf.

## 1. Install status - find it, inventory it, diff it

- **Find the install.** `node "$TMP/repo/scripts/install/stamp.js" state .` prints one word (two for a worktree), read
  from the install records the hooks read (`alfred-code.stamp`, a
  copied `hooks/docs.js`) in this repo, its git top level or a worktree's main checkout - never
  from `.claude/skills` or `.claude/agents`, which a plugin-route install may not have.
  `not-installed` -> stop and route to the sibling `/alfred-code:init` command (its install phase); there is nothing
  to configure yet. `worktree-of-installed <main>` -> print exactly 'This is a git worktree of <main>, which holds the install - run /alfred-code:configure from there' and stop - a worktree shares that checkout's install, and nothing is written into this tree, or into that one from here. `legacy-unstamped` (a legacy copy-route install that never wrote a stamp) -> stop and route to `/alfred-code:update`,
  which reads its picks off disk and writes the stamp; configure runs after it. `installed` / `initialised` -> go on. Every scope keeps the stamp, the library copies and the
  settings in the project's `.claude/`, so there is one mode.
- **The context gate.** This run needs no conversation context, so a loaded session is worth leaving. Run the state call with the gate behind it, in one Bash call: `; node "$TMP/repo/scripts/context-gate.js" --walk configure`. After the state word it prints one `context:` line. Read the line only on `installed` / `initialised`.
  - On `ask`, put the ask through AskUserQuestion, quoting the line's figure: run in a fresh session (Recommended), or run here. A turn where the fresh-session hook already injected that ask gets the ask whatever the line says.
  - On `skip`, start step 1 with no word about it.
  - Every answer names its next action. Fresh session: remove `$TMP` as the 'Clean up' section says, give the paste-ready one-liner and end the turn. Run here: run `node "$TMP/repo/scripts/walk-answers.js" record --root . --run-here`, then start step 1 now - the gate then skips for this session. Not now: remove `$TMP`, say what is owed and end the turn. If a redirect displaces the ask, re-offer it once.

- **Which joined children this run includes** - one call, before the inventory call below, so the ask (if any) comes before
  the inventory table is printed:

  ```bash
  node "$TMP/repo/scripts/workspace.js" include --root . > "$TMP/include.txt" 2>&1 ; grep -E '^(included|set-aside|unasked|below|unattended|!!)' "$TMP/include.txt" && cat "$TMP/include.txt" "$TMP/repo/setup-plugin/references/workspace-include.md"
  ```

  Nothing printed: no child is joined - go on. Otherwise follow `workspace-include.md`, printed with it.

- **Inventory the installed set through the installer's own read-back** - never by hand, from disk
  or from memory. It is the SAME read an `update` writes back, so an item the user switched
  off stays out of it; a hand inventory misses what the stamp's picks and the links record, and the next apply
  would undo what the user chose. One call from the snapshot, on every OS and seed - a
  `--print-plan` run writes nothing:

  ```bash
  node "$TMP/repo/scripts/install/alfred-code.js" update --source "$TMP/repo" --scope <scope> --installed-only --print-plan --plan-out "$TMP/installed.json" > "$TMP/plan.out" 2>&1 ; node "$TMP/repo/scripts/workspace.js" status --root . > "$TMP/workspace.out" 2>&1 ; grep -E '^(workspace: parent |role: )' "$TMP/workspace.out"
  ```

  A `role:` line matching `root of (\d+)` means that many projects below - a root or a middle project (the Post-check's
  note). `workspace: parent none` - a standalone install, nothing more. `workspace: parent <rel>` - a child: read the parent's
  set once, in two calls, `<rel>` written as the `..`-shaped path the workspace line prints. First `(cd "<rel>" && node "$TMP/repo/scripts/install/stamp.js" scope .)` prints the scope word;
  then `(cd "<rel>" && node "$TMP/repo/scripts/install/alfred-code.js" update --source "$TMP/repo" --scope <scope>
  --installed-only --print-plan --plan-out "$TMP/parent.json" > "$TMP/parent.out" 2>&1) && node
  "$TMP/repo/scripts/stack-select.js" --inherited-check "$TMP/parent.json" ; echo "parent-read: $?"` with that word as
  `<scope>`. Every `--table` call of the walk adds `--inherited
  "$TMP/parent.json"`, so its rows read `from root` and `ignored` (`references/walk.md`). A `parent-read:` other than 0
  walks without it and says the inherited rows could not be marked.

  Then read the two offers this run may ask about, with no compare: `node "$TMP/repo/scripts/update-preflight.js"
  --offers --root .` prints an
  `instructions:` line and an `instructions-file:` line (step 11's place and name asks). It prints no
  `docs-move:` line: a docs root set by hand is moved by `/alfred-code:update` alone, never here.

  `$TMP/installed.json` is the walk's inventory (`--installed`): `{rules, agents, skills, hooks,
  plugins, plugins_disabled, parked_plugins, left_out, answered}` in catalog names. Each plugin carries the SCOPE the listing printed,
  because an uninstall is scope-addressed. A plugin the listing marks disabled sits in
  `plugins_disabled` (`parked_plugins` is its catalog part): parked, never proposed for install or
  removal. `left_out` lists what the user switched off - an item of a parked retired entry (and, on a stamp still on the old core route, a denied seat) -
  as selection lines; the walk leaves it off unless the user picks it. Three signals in
  `$TMP/plan.out`, none printed to the user: `error: --installed-only found nothing installed` means
  there is nothing to configure - route to `/alfred-code:init`; `plan routes: skills=<plugin|copy> hooks=<plugin|copy> skills-from=<flag|shared|ledgered|env> seats-switch=<open|shared|local|workspace>`
  names the routes (`skills=` is where the agents come from now; `seats-switch=` is step 8's agents-route ask); `plan answered: hooks=<yes|no>
  agents=<yes|no>` says which off-states the read found evidence of. `agents=no` with
  `skills=plugin` means the plugin listing could not be read or the core entry is parked - stop and
  report which, since every carried seat would read as dropped. `hooks=no` means the hooks layer is
  not walked this run: its table would be a guess.
- Show the inventory from the read-back, never a hand table:

  ```bash
  node "$TMP/repo/scripts/update-preflight.js" --inventory "$TMP/installed.json"
  ```

  It prints the fixed `| category | count | items |` table, the five rows in order, and a `total: <n> installed` line -
  block (1) below, pasted byte-for-byte in a fenced block. The plugin's `guard-layer-table.js` denies the step-1 ask
  until this call ran and its `total:` line is in your message. Also run the evidence scan quietly -
  `node "$TMP/repo/scripts/scan-evidence.js" --root . --catalog "$TMP/repo/meta/evidence.json"
  --children <csv|none> --out "$TMP/found.json"` (the value is `workspace-include.md`'s) - so the walk's tables can label what the project provably uses
  (`--found`).
- **Report what changed since the install.** `.claude/alfred-code.stamp` records the commit every artifact of the current install was copied from - the stack versions
  the INSTALL, not the file. Use it to tell the user what an update would actually bring, BEFORE
  they choose:

```bash
node "$TMP/repo/scripts/stamp-compare.js" --snapshot "$TMP/repo" --stamp .claude/alfred-code.stamp --summary
```

(A fork install passes `--repo <owner/name>`; the script reads the snapshot's `RELEASE-SOURCE`,
falling back to the clone's git HEAD, then to the `v<version>` tag of its `plugin.json`.) It prints the version delta first (`version: 0.1.0 ->
0.2.0` - the plugin/marketplace version; `unknown` when either side lacks one), then
`status<TAB>path` lines (`modified`/`added`/`removed`, and `renamed` with `<- old-path`)
filtered to stack-owned paths, then one `<category>: <n> - <names>` line per category (`--summary`). Paste those
lines - they are the honest answer to 'what does updating get me'. The diff is what has been RELEASED since the stamp
(merges to `main`, the release branch) - work still on `develop` is invisible here by design,
so never diff against or mention `develop`. Two signal lines to handle, neither an error:

- **`no-stamp`** (exit 2) - an install predating stamping, or one whose source never resolved.
  Say the baseline is unknown, so an update's effect cannot be previewed; the update itself is
  unaffected and will write a stamp.
- **`compare-unreachable`** (exit 3) - the commit is gone (history rewritten, or a
  fork install (`--repo`) that never had it), or the API is unreachable. Report that the
  baseline is unreachable and move on; never guess a diff, and never treat this as a reason to
  skip the update.

A `TRUNCATED` line (the third, after the version and base lines) means the preview may be missing files - say so alongside the summary.

**This step's output has ONE fixed shape** - the `[step 1/12 - install status]` banner, then three blocks, nothing
else: (1) the `--inventory` output in a fenced block (note excluded generated files in one trailing line under it,
not per-row prose); (2) the update-preview verdict - one line leading with the version delta or 'no
upstream changes', then the category summary only when there IS a diff; (3) the closing question.
Detection detail, tool notes, and narration beyond these three blocks is the chaos this shape
exists to prevent.

Close the step with ONE AskUserQuestion, the template for the case. Upstream changed something:

```ask
Adjust the installed selection? <the update-preview line>
- 'Adjust the selection (Recommended)' - continue to the area pick at step 2
- 'Refresh as-is' - nothing to change; skip to step 10 and take the release in step 11
```

Upstream changed nothing (`no upstream changes`, or `no-stamp` / `compare-unreachable` with nothing to name) - a
refresh would be a no-op, so stopping takes the mark:

```ask
Adjust the installed selection? No upstream changes since the install.
- 'Stop here (Recommended)' - nothing to refresh; the sibling /alfred-code:update is the no-questions path when a release lands
- 'Adjust the selection' - continue to the area pick at step 2
```

A typed change puts neither ask: 'A typed change' answers it with 'Adjust the selection'.

'Stop here' prints the remaining banners with their one skip line each, then the cleanup.

## 2. Choose the areas

A typed change is not asked this: its areas are the layers its names fall in ('A typed change').

One multi-pick: which areas to adjust this run - rules, agents, skills, hooks, plugins, environment (default: all). The AskUserQuestion tool caps a question at 4 options, so present exactly this fixed grouping rather than improvising one per run. AskUserQuestion has no pre-selection and Claude Code reads a submit with nothing ticked as unanswered, so the whole walk is its own first option:

```ask
Which areas to adjust this run?
- 'All six areas (Recommended)' - rules, agents, skills, hooks, plugins and environment, in that order
- 'Rules + Agents + Skills' - the three catalog layers, walked first
- 'Hooks + Plugins' - the hook layer, the status line and the LSP picks
- 'Environment' - the stack's values, the agents, the memory mode, navigation and the workspace role
```
 'All six areas' ticked beside another walks all six; an answer naming no area is no pick - put the same ask once more; a second answer naming no area takes the Recommended row. Only the chosen areas are walked, in the fixed dependency order rules -> agents -> skills -> hooks -> plugins -> environment; every skipped layer keeps its installed SET untouched - its files are still refreshed by the
installer run at step 11, which works from the whole selection - and gets one narration line naming it. Cascades still cross area lines - the closure owns consistency, the picker only decides which tables you page through: a consent-drop's dependents are handled wherever they land, and orphans that fall in a SKIPPED layer are collected and presented in one combined drop round after the last walked layer, never silently kept or removed.

## The walk - steps 3-7, one layer at a time

Read `${CLAUDE_PLUGIN_ROOT}/setup-plugin/references/walk.md` AT step 3, never earlier - a run that stops at step 1 or
skips to step 10 never needs it - and run it in **DELTA**
mode - the install phase's own walk, over the installer's read-back instead of the recommendations, so the two
cannot drift. The layers run in dependency order, rules -> agents -> skills -> hooks -> plugins
(only the areas picked at step 2), over `raw.json` and `dropped.json` seeded from step 1's
`$TMP/installed.json`, and every layer has the same three beats: recompute quietly (`stack-select.js
--selection "$TMP/raw.json" --dropped "$TMP/dropped.json"`, reading its `required:` and `orphan:` lines), paste the
tool's full-catalog table in a fenced block after the `[step n/12 - <layer>]` banner, then ONE call
of two option questions (ADD and DROP - walk.md's DELTA templates, 'Pick' opening a grouped multi-select call), a locked drop running the consent cascade. The file owns the table rules,
the asks and each layer's notes; the steps below add only what is this command's own.

## 3. Rules

walk.md's Rules layer - where cascades start.

## 4. Agents

walk.md's Agents layer.

## 5. Skills

walk.md's Skills layer.

## 6. Hooks

walk.md's Hooks layer - a drop is named in `ALFRED_CODE_HOOKS_OFF`, re-adding removes it; step 8
is where the same value can also be edited by hand.

## 7. Plugins

walk.md's Plugins layer, the plugin-settings ask included - applied at step 11a.

## 8. Environment - the stack env values (when picked)

The values come from the snapshot's `$TMP/repo/meta/environment.json` - the ONE list of what this release owns, each kept in the project's `<data root>/variables.json`, under its PascalCase key (`DocsVersioning` for `ALFRED_CODE_DOCS_VERSIONING`; `ALFRED_CODE_HOOKS_OFF` stays in the `env` of `.claude/settings.local.json`, the stack's settings file at every scope; a key
that file also holds under its env name is read from, and written back to, it, since it applies over `variables.json`). Run ONE call, paste its output as it is, and ask what it prints - never assume a default:

```bash
node "$TMP/repo/scripts/variables.js" env --root . --catalog "$TMP/repo/meta/environment.json" --migrations "$TMP/repo/meta/migrations.json" --for configure
```

It prints the ask rows - `# | call | ask | now | answers` - in catalog order, four asks to a call: a row that rides with another (`asked_with`) is folded into its owner's ask, and a feature row (`group_off`) is ONE ask for the whole feature with its three answers. Under `no question:` come the rows it only reports, then the `variables:` notes. `node "$TMP/repo/scripts/variables.js" show --root .` reads the same values and sources, for a hand comparison. Put each `what` in front of the user in its own words; do not carry a copy of the rows here, or the walk shows five
values on the day the catalog holds six. **Never print, echo back, or ask for a credential VALUE.** A key matching the catalog's `secret_key_pattern`, or a row flagged `secret: true`, is reported as `set (N chars)` or `absent` and nothing else - not as a shown default, not in a table, not in a question. A value that must be set is set by the user in the file itself, or with a copy-ready command they run in their own terminal; it never travels through the chat. The installer seeds every row only when ABSENT, so this
step is the one place they change deliberately.

The data root is no row here: it is always `.alfred`, no question offers another folder, and the docs root is always
`.alfred/docs`. Claude Code's own
`CLAUDE_AUTOCOMPACT_PCT_OVERRIDE` is NOT one of these rows - the stack does not own that key and
this step neither offers nor touches it.

**The agents row - asked first, its own call, not a catalog row.** Run `node "$TMP/repo/scripts/variables.js" agents --root .` and `cat "$TMP/repo/setup-plugin/references/agents-ask.md"` in ONE call, show the value it prints (every `agents: ...`, `team: ...` and `variables: ...` line, and the `.cursor` fact) and ask by its `team-file:` line. On `team-file: no`, ask the template, keep-or-change like any row: keeping a saved value passes nothing; keeping the default (the line says `default - both`) passes `--agents claude,cursor`, so the keep is saved and no update asks again. On `team-file: yes`, the reference's 'In a team project (configure)' section replaces that: ask its `project`-scope ask at `project` and `user` scope, its `local`-scope ask at `local` scope, its invalid-line ask where the user's own line is `invalid`, and its invalid-team ask where the team's value is `invalid`. There 'Keep as it is' passes `--agents claude,cursor` only on `team-file: yes - key absent` with a `(default - both)` line, else no agents flag; on `team-file: yes - key unknown` pass no agents flag, ask nothing about the agents and say the `unknown - ...` line. An answer for this machine only rides step 11 as `[--agents-mine claude|cursor|claude,cursor|team]`, on the `plan` call and on the installer's `run:` line, like `--agents` and never beside it; report each `!! agents:` line the run prints. `ALFRED_CODE_AGENTS` is listed under `no question:` in the catalog view, since this row owns it. A team answer is not written here - the installer writes it, saved in `.alfred/variables.json` (key `Agents`) and shared by the team - so it rides step 11 as `[--agents claude|cursor|claude,cursor]`, on the `plan` call and on the installer's `run:` line, each a change on its own, so the installer runs. This row is also how configure adds Claude Code: the update message 'Claude Code is not served here' names it, and picking Claude Code here brings its rows back. A tracked `variables.json` at local scope drops a differing answer with a `!! variables:` line - report it and say to change it with the team. The answer comes before step 11's name ask, since a team answer that leaves Claude Code out skips that ask; an answer for this machine only skips no ask and passes no `--instructions-file` (`instructions-place.md`).

**The experience ask - its own call, after the agents row, not a catalog row.** Only where `habits-dev-time` is installed or the environment view shows either experience key set. Run `node "$TMP/repo/scripts/variables.js" recommend --root . --scope <scope> --experience ; node "$TMP/repo/stack/skills/habits-dev-time/scripts/profile.js" show --root . ; cat "$TMP/repo/setup-plugin/references/experience-ask.md"` in ONE call, show the user the profile's lines and put its configure ask. It writes on its own, so nothing of it rides step 11, and both keys stay under `no question:` below.

Then the keep-or-change consent: one AskUserQuestion per `ask` row, in calls of at most four questions, in catalog order (the `call` column), each carrying its `now` and offering its `answers` as printed, the new values via Other - never an answer the row does not list. A `no question:` row is told to the user as printed and nothing is written for it. With Claude Code left out, a `no question:` row for the auto-compact keys reads as 'Claude Code is not served' with its reason: show it as printed and offer no ask for it. On a `probe failed - <why>` or `probe timed out` row (the old `invalid probe` states), read that probe's `mode:` line yourself, and where it gives none, say why and offer nothing for that row, never the catalog default. Where its `mode:` line gives a value, name that value beside the reason: this walk writes nothing for the row. A mode key is typed by the user, alone on its line, which keeps it in this checkout's `.claude/settings.local.json` until its off: `variables.js set` refuses a mode key. An old name that is a mode key is a rename first - the installer makes the move on its next run. Nothing else needs editing. Apply on consent with ONE
`node "$TMP/repo/scripts/variables.js" set --root . --scope <scope> <KEY>=<value> ...` naming ONLY the chosen keys - it
writes each where it takes effect and prints the file; a refused key is named with its reason. The one EXCEPTION is the
`ALFRED_CODE_DOCS_VERSIONING` ask whose `now` reads `probed` (the call ran the read-only probe `node .claude/hooks/docs.js status` itself), accepted at its probed (recommended) value: write that one by running
`node "$TMP/repo/scripts/stamp-docs-root.js" <project root> --seed-versioning` instead, so the write re-probes at
write time rather than trusting a probe a few turns stale, and report its printed line. A typed override (Other)
for that same row is a deliberate decision like any other row's and goes through `variables.js set` as-is. Area
skipped, or nothing changed: one narration line, nothing written.

**Git versioning over ignored docs.** A `set` that carries `ALFRED_CODE_DOCS_VERSIONING=git` while git ignores the docs root
prints one line, writes nothing - none of the call's keys - and exits 3. Show that line, then ONE AskUserQuestion:

```ask
git versioning needs the docs tracked, and git ignores <docs root>. Which way?
- 'Track only the docs folder (Recommended)' - un-ignores <docs root> alone; the rest of the data root stays out of git
- 'Keep local versioning' - nothing changes in git; the docs stay machine-local
- 'Set git anyway' - the setting says git; the docs stay unversioned until you un-ignore them
```

The answers run the same `set` again, its keys and the docs-versioning pair as before. 'Track only the docs folder' runs
`node "$TMP/repo/scripts/variables.js" set --root . --scope <scope> <KEY>=<value> ... --track-docs`, and 'Set git anyway' runs
`node "$TMP/repo/scripts/variables.js" set --root . --scope <scope> <KEY>=<value> ... --anyway`. 'Keep local versioning'
changes the pair to `ALFRED_CODE_DOCS_VERSIONING=local` and adds no flag. A `--track-docs` call that exits 3 again names the rule it cannot edit - tell the user that rule and that nothing was written.

**Memory and navigation** ride this area. First `node "$TMP/repo/stack/skills/capture-preferences/scripts/tools.js" modes --project .` - paste its lines in ONE fenced block - then ONE AskUserQuestion with the questions this step puts (three with the agents ask below), each carrying its current line:

```ask
Memory for this project? (now: <the modes memory: line>)
- 'Keep it (Recommended)' - nothing changes.
- 'Native, in this repo's docs' - Claude Code keeps its own memory in <the memory-docs folder>, <committed with the docs | kept out of git>; what custom memory wrote goes.
- 'Native, Claude's default place' - Claude Code keeps its own memory where it always does; the switch-off custom memory wrote goes.
- 'Custom, your memory server through the tool order' - Claude's own memory goes off and the memory tool you rank holds the lessons; ranks one now if none is.
```

```ask
Navigation in files? (now: <the modes navigation: line>)
- 'Keep it (Recommended)' - nothing changes.
- 'Agent decides, the stack's order' - every session and agent starts with the stack's order (LSP then a scoped grep, or the grep alone where no language server covers the project); your own navigation entry, if there is one, is removed.
- 'Custom, rank your own tools now' - your ranking leads the main session; a server you rank reaches the main session only, and the agents use your built-in ranks.
```

'Custom' follows `$TMP/repo/stack/skills/capture-preferences/references/tools-area.md` (read through Bash) inline for that job alone, start to finish - its step 4 asks that job's question even with one server candidate, since the user chose Custom; 'Agent decides' over an own navigation entry removes that entry through the same file's Write step (the id goes on its `Retired:` line), then its `lint`. After a custom memory answer run `node "$TMP/repo/stack/skills/capture-preferences/scripts/tools.js" modes --project . --memory custom`, which previews custom while the mode on disk is still the old one: a memory line saying `no memory tool is reachable` applies `default` instead, said as `No memory tool is ranked and reachable, so memory stays native (Claude's default place).` The docs option is left out on a `memory-docs: cannot be written` line, whose reason is narrated in one line. After a Native answer that changes the place, run the same `modes --project . --memory <docs|default>`; a `memory-copy:` line in it means ONE more AskUserQuestion call, `<n>` its count:

```ask
Copy your <n> memory files to the new place?
- 'Copy them (Recommended)' - the old ones stay where they are.
- 'Start empty' - the new place starts with no memory; the old files stay where they are.
```

A memory answer other than the current mode rides step 11's ONE installer call as `--memory <default|docs|custom>` ('Copy them' adds `--memory-copy`) - a change on its own, so that call runs - and applies from the next session; its `autoMemoryDirectory`, `memory: copied` and `.gitattributes` lines are reported verbatim.

**Where the agents come from** rides this area too. The current route is `skills=` of step 1's `plan routes:` line in `$TMP/plan.out` - never from a settings file by hand. `seats-switch=` other than `open` puts no ask and says why in one line: `shared` - `agents: settings.json decides where they come from - change it there`; `local` - `agents: your .claude/settings.local.json cannot be written - not switched here`; `workspace` - `agents: a workspace's top and members share one route - not switched here`. On `open`, ask the template for the current route in the same call as the memory and navigation asks (an unattended run takes its Recommended option, so it keeps the route and writes nothing):

```ask
Where your agents come from? (now: linked from the stack's library)
- 'Keep them linked (Recommended)' - each picked agent is a folder in .alfred/stack/agents, linked into .claude/agents like a skill; the plugin carries none; nothing changes.
- 'Files in .claude/agents' - each picked agent is a folder copied into .claude/agents with no link; /alfred-code:update refreshes it, and an edit of yours is overwritten with a line saying so; this machine's choice.
```

```ask
Where your agents come from? (now: files in .claude/agents)
- 'Keep them as files in .claude/agents (Recommended)' - nothing changes.
- 'Back to linked' - each picked agent is a folder in .alfred/stack/agents, linked into .claude/agents like a skill; your edited copies stay.
```

An answer that keeps the route passes nothing. The other route adds `--seats-route copy` ('Files in .claude/agents') or `--seats-route plugin` ('Back to linked') to step 11's ONE installer call - a change on its own, so that call runs - and the installer's `seats:` line and its `!!` lines are reported as they are. The switch is this machine's: the installer writes it into `.claude/settings.local.json` and never into the shared file.

**The workspace role** rides this area too. `node "$TMP/repo/scripts/workspace.js" role --root .` prints `role:
<current>` and one `ask: <label><TAB><answer>` line per option; ask the template for the current role, its `Join <rel> (<name>)`
option only when an `ask:` line offers it. `role: workspace off` (`ALFRED_CODE_WORKSPACE=0`) prints no `ask:` line:
show the role line, ask nothing.

```ask
This project's workspace role is standalone - change it?
- 'Keep (Recommended)' - nothing changes
- 'Join <rel> (<name>)' - a child of <rel> (<name>): it takes that install's set and values, and its own picks and values stay its own
- 'Become a root' - projects below can join this one as children
```

```ask
This project's workspace role is root of <n> children - change it?
- 'Keep (Recommended)' - nothing changes
- 'Join <rel> (<name>)' - it becomes a child of <rel> (<name>) and stays the root of its own children
- 'Become standalone' - refused while a child line stands: each child leaves first (its own configure), or /alfred-code:uninstall here releases them
```

```ask
This project's workspace role is child of <rel> (<name>) - change it?
- 'Keep (Recommended)' - nothing changes
- 'Leave and become standalone' - every value it reads from the workspace is written into its own variables.json first, so nothing changes
- 'Leave and become a root' - the same, and projects below can join it
```

A change runs now, before step 11: `node "$TMP/repo/scripts/workspace.js" role --root . --answer <the chosen ask:
line's answer>`, its lines pasted as they are; a `!!` line (a refusal naming the children, a locked file) means
nothing changed. A join's values reach the project at once; the parent's set reaches it at the next
`/alfred-code:update`.

When the role line reads a root and `include`'s call printed an `included:`, `set-aside:` or `unasked:` line, the Environment
table carries the row `Children included from this root: <csv>` (the `included:` and `unasked:` rels, `none` when there is
none), and the change ask:

```ask
Children included from this root: <csv>. Change that?
- 'Keep <csv> (Recommended)' - nothing changes
- 'Pick the children' - up to 4 multi-select questions list every joined child; the ones picked are included, the rest are set aside
- 'Include all' - every joined child is included, so this project reads, scans and updates all of them
- 'Set all aside' - this project leaves every joined child alone: each stays joined and keeps what it has
```

'Keep' makes no call. Any other answer is ONE call naming every joined child, run at once, before step 11's installer as the role change above is, so the installer's backstop sees it; its lines are pasted: `node "$TMP/repo/scripts/workspace.js" include --root . --include <csv> --set-aside <csv>`, either flag left off when its list is empty. A set-aside child kept what it had when the last run dropped something, and a child included again reads that keep at its next update.

When the role line reads a root and `workspace.js children` or `status`'s `ignored-children:` line names at least one
project below (`<n>` is the `child:` rows plus the listed entries, `<m>` the listed entries), ask:

```ask
This root ignores <m> of the <n> projects below it - change that?
- 'Keep (Recommended)' - nothing changes
- 'Ignore a project' - it takes nothing from this workspace: what it links becomes its own copy and its values stay as they read today
```

'Ignore a project' is ONE multi-select call of up to 4 questions grouped from the `child:` rows, as the walk's 'Pick'
is. Each pick runs `node "$TMP/repo/scripts/workspace.js" ignore-child --root . --add <rel> --source "$TMP/repo"`
with `timeout: 600000` (each is one installer run and a cascade), its lines pasted as they are; a `!!` line names what
was refused or did not finish. Taking a project back is a hand edit - its entry out of `ignoredChildren` in this
root's `workspace.json`; it stays standalone until its own role ask joins it.

## 9. Permission mode

A typed change skips this ask and keeps the mode ('A typed change').

Runs regardless of which areas were chosen at step 2 - it is not part of that picker (the tool caps a
question there at 4 options, already spent on rules+agents+skills / hooks / plugins /
environment). ONE call reads the account's `permissions.defaultMode` and the project's own scope file
(`.claude/settings.local.json`, the stack's settings file at every scope):

```bash
node "$TMP/repo/scripts/permission-mode.js" show --root .
```

It prints the one line the ask quotes (`account: auto · project: unset`); `unset` is an absent key or a missing or unreadable
file. The script opens each file itself and prints no other value, since the secret guard refuses a credential file named
as a command word on hosts it cannot mask. Ask ONE AskUserQuestion:

```ask
Permission mode for this project? <account: <mode> · project: <mode | unset>>. <the line below, where the project holds bypassPermissions or auto>
- 'Keep it as it is (Recommended)' - the project's permissions block stays untouched, whatever it holds
- 'Set the default for this project' - writes permissions.defaultMode in that scope file only; the next ask offers default / plan / acceptEdits / dontAsk, the account's value first where it is one of them
```

`auto` and `bypassPermissions` are never offered or written here: neither gives its mode from a project or local settings
file (code.claude.com/docs/en/permission-modes, 'Which mode a session starts in'). The account's `settings.json` is where
a user sets them, and this run never writes it. A user who types one gets those two sentences and no write. An earlier run may have left
one in the project's file. Then the question also says what it does now, and 'Set the default for this project' is the
way to change it. No option goes back to the built-in default: for that, delete `permissions.defaultMode` from
`.claude/settings.local.json` by hand, and the question says so too:

- `bypassPermissions` -> 'bypassPermissions does not take effect from this file, but it still acts: where no other
  settings file sets a mode, a terminal session here starts in Manual, not in the built-in default.'
- `auto` -> 'auto does not take effect from this file: a session here starts in the mode another settings file sets, else
  in the built-in default.'

Applied at step 11 (Update + removals), the same merge-only-this-key discipline as the
Environment step - every other key in `permissions` (`allow` / `deny` / `ask` /
`additionalDirectories`) and the rest of the file stay untouched.

## 10. Prerequisite check

Run, with `--hooks-answered` whenever the Hooks area was walked this run, so a walk that switched every hook off emits `hook none` rather than no hook line - which reads as 'every hook':

```bash
node "$TMP/repo/scripts/apply-plan.js" check --repo "$TMP/repo" --selection "$TMP/raw.json" [--hooks-answered] --grouped
```

It closes the selection, writes `$TMP/selection.txt` beside `raw.json` and prints the `unknown:` and `required:` lines, the prereq report, then one `blocker: <need>` line per unmet blocker (exit 1 when there is one), then the `--grouped` lines. **Fixed shape, three blocks:** (1) one
verdict line - `blockers: N · warnings: N`; (2) the `selection <category>` lines the `--grouped` flag prints - the closed
selection by category, closure adds marked `(added: <reason>)` - pasted as they are, then the final drop list (incl. accepted orphans) named; (3) each
blocker with its fix, each warning listed. Never run past a blocker
(fix now, or reopen the owning layer and drop the affected items). Warnings are listed and
passed. **Convention-conflict warnings:** when the project carries stated
conventions (a root or `.claude/` AGENTS.md or CLAUDE.md, the architecture docs in `<docs-path>/awareness/`), check THIS RUN'S
typed adds (never locked rows or kept installed items) against them - a conflicting add gets one
warning line quoting the rule verbatim plus a keep-or-drop consent. No citable conflict, no
warning; no project docs, skip silently; a conflict warning never blocks the run. Also ask here:

```ask
Keep this install's own model and effort pins? An existing install often carries deliberate pin edits.
- 'Keep them (Recommended)' - --keep-pins: a seat or skill whose pin was edited here keeps it
- 'Take the release's pins' - every pin goes back to the stack's value
```


## 11. Update + removals

**The instruction file's name and place - on step 1's `instructions-file:` and `instructions:` lines unless they read
`files=none` / `none`, asked before the delta:** read `${CLAUDE_PLUGIN_ROOT}/setup-plugin/references/instructions-place.md`
and ask its templates for the lines in one call, or in two calls where the reference says so (its `local=yes` rule may leave the name unasked). A name answer that
differs from the line's `answer=` (any, on `answer=none`) adds `--instructions-file agents|claude` and a move
`--instructions-at root|claude` to the installer call below, each a change on its own, so the installer runs.
On `update=agents-only`, or where the agents row's team answer left Claude Code out, the name is not asked: pass `--instructions-file agents` and leave a `CLAUDE.md` the project keeps as it is. An answer for this machine only passes no `--instructions-file` and skips no ask. Both go to the `plan` call below as they were answered: it reads those two lines itself, for the project at `--root .`, and
prints each on the installer call only where it differs.

**Before the call, the placement answer.** The installer runs only after the walk's last ask - 'Where each
optional item installs' (`references/walk.md`) - was answered, or when the walk asked none (nothing optional
kept, or the plugins layer not walked); the narration line before the call names which (`placement: answered` /
`placement: not asked - <why>`). That answer is where the `--scope-of` flags come from, so an installer run
before it owes a second run when the answer moves an item.

**At a root with a set-aside child, the keep before the call.** Each drop line shows `kept for <rels>` in the walk's tables. Its drops at a root with a set-aside child take the same keep call before its apply, once per item, as validate does: the call printed with the `include` output, whose `!!` case and user-scope plugin case apply here too.

**First, is there anything to do?** Plan the run, once the placement answer is in, with ONE call:

```bash
node "$TMP/repo/scripts/apply-plan.js" plan --repo "$TMP/repo" --installed "$TMP/installed.json" --selection "$TMP/selection.txt" --picked "$TMP/raw.json" --scope <scope> --root . --delta-out "$TMP/delta.out" [--keep-pins] [--scope-of <item>=<global|project|local>]... [--docs-versioning git|local] [--instructions-file agents|claude] [--instructions-at root|claude] [--memory default|docs|custom [--memory-copy]] [--seats-route plugin|copy] [--kept-for-child '<line>']... [--other-changes <n>] [--agents claude|cursor|claude,cursor] [--agents-mine claude|cursor|claude,cursor|team]
```

It derives each change against step 1's read-back, writes the raw delta to `$TMP/delta.out` (one `add <line>` or
`drop <line>` per change, or `none`, then the `kept-off` and `keep-parked` lines) and prints `nothing to apply` or
`run: <the installer call>`, then the lines the run leaves OFF: `kept-off <line>` is a switched-off item the closure
re-requires but the user never picked - report it as 'stays switched off; pick it in the walk to turn it on', never
as added; `keep-parked plugin <name>` is a parked plugin the read-back would otherwise enable - the printed call passes
it as a `--drop` whenever the installer runs, but it is no reason to run it. Every answer the call rests on is one flag
of it, passed as the Any OS line below shows it: `--keep-pins` on the pins ask's 'Keep them', one `--scope-of` per item the
placement answer moved, `--docs-versioning` and the rest as that line's notes say. `--other-changes <n>` is the number of
env, permission-mode and plugin-settings changes chosen, plus each removal the installer does not make. Each drop line the keep
above took out of the drop set - a `!!` keep, or a user-scope plugin row, which takes no keep call (that file's two cases)
- is one `--kept-for-child '<line>'`, the row's drop line from the walk table, such as `'skill npm'`, so that row's `--drop` flag is left off. When it prints `nothing to apply`, print ONE line - `unchanged - nothing to
install, nothing to remove` - and skip to step 12 (a rename or place answer is a change: the installer runs). Do not run the installer to prove it.

Otherwise, run the printed `run:` line **from the snapshot**; it passes `--source`, so the run
lands the same revision step 1 previewed. One fixed capture form, always - `2>&1 | tee
"$TMP/install.log"` after the printed line, so the post-install read below has a file that was actually
written (the shared contract is in `source-protocol.md`'s 'Capture the installer's own output').

**In a child, the ignores before the call.** A dropped `from root` item is an ignore of the parent's item and an
added `ignored` one takes its ignore back: one call before the installer, `node "$TMP/repo/scripts/workspace.js" ignore
--root . --add '<category> <name>'` per dropped `from root` row and `--remove` per added `ignored` row, joined by ` ; `,
its lines reported. The delta's own `--drop` / `--add` lines still go on the installer call.

- **Any OS:** `node "$TMP/repo/scripts/install/alfred-code.js" update --source "$TMP/repo" --scope <scope> --installed-only [--add '<line>']... [--drop '<line>']... [--keep-pins] [--scope-of <item>=<global|project|local>]... [--docs-versioning git|local] [--instructions-file agents|claude] [--instructions-at root|claude] [--memory default|docs|custom [--memory-copy]] [--seats-route plugin|copy] [--agents claude|cursor|claude,cursor] [--agents-mine claude|cursor|claude,cursor|team] 2>&1 | tee "$TMP/install.log"` - the `run:` line the plan prints. Its `--scope-of` flags are the placement answer's, plus one per newly added item made global - none for 'Keep each where it is'. The call runs over the SAME read-back step 1 showed, so an unwalked layer and a seat or hook switched off before this run stay as they were. Never `--selection` on this seed: that route neither removes nor disables what the walk dropped, and it stamps every carried item as a pick.
- **`ALFRED_CODE_SEED=shell`** - the resolve line reported `seed=shell` (`ALFRED_CODE_SEED` set to `shell`). The frozen OS twin is gone, so it no longer runs: print `the shell installers were removed in 2.0.0 - unset ALFRED_CODE_SEED to use the Node installer` and stop.
- `--docs-versioning` only when the user's own invocation names a value (`/alfred-code:configure
  --docs-versioning local`): the installer writes it over the current value and prints the old and new
  value in one line. A value changed at step 8 is already in the file, and the installer never re-seeds a
  key that is present - so it needs no flag.
- `--scope` is the stamp's own `scope:` line (`project`, `user` or `local`) - pass it unchanged unless
  the user asked to MOVE the install.
  Moving a `local` install to `project` or `user` keeps the stack's entries in `settings.local.json`,
  its settings file at every scope - nothing moves into the committed settings.json. A stack variable
  there still holding the stack's seed is removed, so `variables.json` or its seed applies (`<n> stack
  variable(s) removed - each held the stack's own seed ...`); a value the user set stays and keeps
  applying (`<key> stays here (your value, <n> chars) - it applies over variables.json ...`) - report each
  kept key by name and length, as logged, never its value.

The run refreshes EVERY installed item, in every category, whether or not its area was walked this
run - the area picker decides which tables you page through, never which files the installer
rewrites. So an unwalked layer is untouched IN THE SELECTION and refreshed on disk, and a post-check
that calls it 'untouched' is wrong. On the Node seed a `--drop` is applied BY the installer, which never touches a `managed` row or
uninstalls a plugin. A narrower-scope row is named, never switched. A `--drop` logged `not applied` is a kept item - report it as kept, with the reason the report prints.

Where the installer ran, read what it did with ONE call - with 'nothing to apply' there is no log:

```bash
node "$TMP/repo/scripts/apply-plan.js" report --for configure --log "$TMP/install.log" --delta "$TMP/delta.out"
```

It prints the log's `installed/refreshed this run` line first, then the removal lines, each `--drop <line> not applied - something kept requires it`
followed by its reason line; a `dropping plugin <name>` for a `keep-parked` name is already left out. A `skill <name> stays loaded`
line is a skill the core plugin goes on carrying - report it as carried, never as removed.

**Fixed order, three blocks:** (1) the installer run, summarized in ONE line (what landed, the
stamp action) - never paste its output, and take the counts from that `installed/refreshed this run` line; (2) removals - what the drops did, from
the removal lines of that report (a `plugin moved` line is a scope move the walk asked for, reported as one: `<item>: <old> -> <new>`, the `!!` one with the line it names) - a `dropping plugin <name>` for a `keep-parked` name is no removal and the report leaves it out -
one line per item, never deleted a second time by hand; then each removal the installer does not
make, with its command shown before running it:
`claude plugin uninstall <name> --scope <the scope step 1's inventory carries for it>` for a plugin -
and the removal ask that proposed it NAMES that scope ('enabled at USER scope - removing it removes
it for every project'), since account-wide and project-local are different consents and the wrong
`--scope` fails with `not installed in project scope`. 'removals: none' when nothing was dropped;
(3) the follow-through line - telling the USER to re-run `/capture-awareness` (when
installed, and ONLY when this run added or removed a skill, agent or plugin - the
inventory that rule lists; a run that changed only env or settings names none) so the generated inventory reflects the new install (the line is addressed to the
user, never acted on), and any environment writes from step 8. On a step-9 'set the default for
this project' answer, run `node "$TMP/repo/scripts/permission-mode.js" set --root . default|dontAsk` here too, with the chosen value - it merges
`permissions.defaultMode` into the scope file step 9 named, never the account file, touching ONLY that key
inside `permissions`; 'keep it as it is' writes nothing. For `acceptEdits` or `plan` run
`node "${CLAUDE_PLUGIN_ROOT}/scripts/permission-mode.js" set --root . acceptEdits|plan` instead: it prompts by design, since those
modes widen what runs unasked (`acceptEdits` runs file edits and filesystem commands unasked; `plan` can run classifier-approved commands). An exit 1 - a settings file that is no JSON object, or a link - ends the write: report the
line it printed and write nothing by hand.

### 11a. Plugin settings - apply the step-7 answer

walk.md's Plugins layer, run after the installer block and before the follow-through line: re-run
`node "$TMP/repo/scripts/plugin-settings.js" --catalog "$TMP/repo/meta/plugin-settings.json" --config-dir "<account dir>" --installed <kept plugins csv> --apply` (`<account dir>` as walk.md writes it; plus `--replace` for the
overwrite answer) and paste the closing `applied:` line, plus the `backup:` line right after it when
one is printed (the account `settings.json` was copied to `settings.json.bak.<time>` before this
run's first write to it). A run that dropped the plugin asked
nothing at step 7 and applies nothing here.

## 12. AGENTS.md - the user's call

A typed change skips this step ('A typed change').

Not required - open with WHERE it lives and WHAT a yes changes, then AskUserQuestion (reconcile -
recommended / skip); a 'no' ends the run cleanly. The location: the project's own AGENTS.md - `.claude/AGENTS.md` where the installer
seeded it, or the root `AGENTS.md` where the project already had one or step 11's place answer put it; name which one you found.
On a yes, read `$TMP/repo/stack/skills/habits-adjust-agents-md/SKILL.md` and follow it inline
with `<stack>` = the `$TMP/repo` path, written as the literal `RESOLVED` path, no shell variable, and each command in a call of its own - the one home of the fill: its improve mode adds the sections the template
gained, offers a fix for what its check reports (applied only when the user picks it) and shows every
change before writing, never overwriting the
project's own prose. This run's own part is the selection-tied lines - any capability mentions - for
what it added or dropped. Never offer skill/agent/plugin additions here -
the walk owned the selection.

## Post-check

The report has ONE fixed shape - a table, then labelled lines - so the answer budget, which leaves tables and
fixed labels alone, never squeezes it. One row per category this run touched, names in the cells, `-` for none:

```
| category | refreshed | added | dropped | kept (orphan or required) |
|---|---|---|---|---|
| skills | 3 | `sql-conventions` | `devops` | - |
```

Then only the labelled lines that apply, one each: `AGENTS.md:` the decision and the reconcile result; `Deferred by you:` what
an answer put off; `Warnings:` the installer's `!!` lines; `Restart:` when a plugin was added, dropped or moved. The run
rewrites `alfred-code.stamp` to the revision it installed, so the next configure diffs from here.

**Git hygiene - before `$TMP` goes.** Run `node "$TMP/repo/scripts/git-hygiene.js" --root .`. A
`git-hygiene: offer <root>/<TAB><why>` line means git lists the data root as untracked while nothing
under it is meant to be committed - ask once (a write, so it is asked):

```ask
Ignore <root>/ in git? <why>.
- 'The committed .gitignore (Recommended)' - one anchored line the team shares, so no clone lists it as untracked
- '.git/info/exclude' - this clone only, no committed file touched
- 'Leave it' - nothing is written
```

and apply it with `--apply gitignore` or `--apply exclude`, reporting the `applied` / `current` line. A
`none (...)` line is not reported. A `refused <file> (<why>)` line (exit 1) means nothing was written: report it
verbatim. The fix: make the file a regular writable file, or pick the other home with this command.

**The run closes on a suggestion card, never on a question.** After the report, list the
follow-ups that are the USER's to run - restart for a plugin change, `/capture-awareness`
(when installed and this run changed the inventory it lists), a manual-only capture whose output this
run made stale, a credential to rotate or set by
hand - as `Suggested next steps`, the recommended one first and each with the one reason it
matters ('`/capture-awareness` - the selection changed, so the generated inventory still
names what this project dropped'). No AskUserQuestion over them: the walk's asks end with the
installer (a write still gets its consent ask where it happens - step 12's AGENTS.md reconcile),
and the reason rides beside
every step. When step 1's `role:` line matched `root of (\d+)` and the run changed anything, the card's next-to-last
line is 'The <n> project(s) below get this change when /alfred-code:update runs here.' Close with this line, verbatim:
'Nothing is pending on this run - these are yours to run when you choose.' The stop-contract
guard reads that sentence as a finished close; without it a 'done + next step' card is blocked
as a stall and the guard demands the very ask this paragraph removes.
The line is CONDITIONAL: print it only when the card carries nothing OWED. A still-required user action - revoke the old token, fill in a credential, run a rotation - IS pending, so name it and put the close through the ask instead.


## Clean up the temp dir - ALWAYS

Remove `$TMP` per `${CLAUDE_PLUGIN_ROOT}/setup-plugin/references/source-protocol.md`, on EVERY exit path of
THIS command: after a successful update, after an abort, after a blocker, and after the step-1
'nothing changed, stop here' case. Then confirm the project tree holds only installed artifacts.
