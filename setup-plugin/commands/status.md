---
description: "SHOW what an Alfred Code install holds in THIS project and whether it runs - read-only, no download, no changes: general info (version, stamp, scope, docs root), what is enabled, a health column per plugin from the CLI's own error fields, env values with credentials by presence only, which installed skills, agents and plugins this project's sessions used and never used, and the generated docs with their capture dates; the user picks which areas or all. NOT for changing anything - adding/dropping is configure, refreshing is update, project reconcile is validate."
disable-model-invocation: true
---

# Show the installed stack - read-only, per-area tables

You are showing what an Alfred Code install holds and whether it runs, nothing else. This command
resolves NO snapshot: no source download, no `$TMP`, no writes, no deltas computed. Every script
it runs is the RUNNING plugin's own copy under `${CLAUDE_PLUGIN_ROOT}` - the plugin cache holds the
whole repo, `scripts/` and `stack/` included - written into the command exactly as this file shows
it (the path is expanded into this text; the shell never has the variable). The network is never
touched. Quiet machinery - read, render the tables, one
narration line per area at most. Anything the user wants CHANGED routes to the sibling commands
(`configure` to add/drop, `update` to refresh, `validate` to reconcile).

## Do not

- Never download the source, resolve a snapshot, compute an upstream delta, or name what an update
  would bring - that is `configure`'s opening. Never write or delete anything, `$TMP` included.
- Never decide an install exists from `.claude/skills` or `.claude/agents` - the stamp state is the
  one test.
- Never render a chosen area without its banner, merge areas into one table, or reorder them.
- Never emit a table in fragments - all reads done, then the block in one piece.
- Never paste file bodies (a doc's stamp line is the exception) - tables only.

## 1. Find the install

Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/install/stamp.js" state .` - one word (two for a worktree), read from the same
install records the hooks read (`alfred-code.stamp`, a copied
`hooks/docs.js`) in this repo, its git top level or a worktree's main checkout. Never test for
`.claude/skills` or `.claude/agents`: a plugin-route install can have neither.

- `not-installed` -> say so and route to `/alfred-code:init`.
- `worktree-of-installed <main>` -> print exactly 'This is a git worktree of <main>, which holds the install - run /alfred-code:status from there' and stop - every table below reads this tree's own `.claude`, which holds nothing.
- `legacy-unstamped` -> say so and route to `/alfred-code:update`: a legacy copy-route install that never
  wrote a stamp (no install record, but two of the stack's own signatures in `.claude/`), whose picks
  update reads off disk before it writes the stamp. Render nothing else - with no stamp every table below
  reads nothing.
- `installed` or `initialised` -> go on.

Every install lives in the PROJECT at every scope: the stamp, the library copies, the rules, the
copied hook engines and the settings are under `<root>/.claude/` (`<root>` = the git top level,
else the current directory); the scope says only where the plugin rows are enabled. The stack's keys
live in `.claude/settings.local.json` at every scope (it wins over `settings.json` key by key) - call
that file the SCOPE FILE below. A key an older install left in `settings.json` (a value changed since
the stack wrote it) still applies under it, as Claude Code lays the two files, so the env reads below
use the STACK VIEW: `settings.json`'s `env` with the local `env` laid over it.

## 2. General info - always, before the question

One table, no ask - it is eight rows and every other area reads against it:

| item | value |
|---|---|
| stack version (stamp) | 2.0.0 @ <short-sha> |
| running plugin | 2.0.0 - `alfred-code@<key>`, enabled at project scope |
| scope | project |
| data root | .alfred |
| docs root | .alfred/docs |
| initialised | 2026-09-24 |
| workspace | child of .. (ws) - own 3, ignored 1 - load check clean 2026-10-25 |
| plans | 2 plans, 1 flat |

- `stack version`: the stamp's version and commit - `alfred-code.stamp` (`no stamp - source never
  resolved at install time` when it is not there).
- `running plugin`: the `alfred-code` row of `claude plugin list --json` - its version, its
  marketplace key (the part after `@`) and its
  scope. No CLI: `claude CLI unavailable`.
- `scope`: the stamp's `scope:` line; absent = `project`.
- `data root`: always `.alfred` - the one folder for this project's docs and the hooks' state. A leftover
  `ALFRED_CODE_DATA_PATH` in a settings file (retired in 3.11.0) shows the folder it names instead, marked `(leftover -
  /alfred-code:update moves it into .alfred and removes the key)`.
- `docs root`: `.alfred/docs`; a leftover `ALFRED_CODE_DOCS_PATH` (retired in 2.8.0) shows instead, marked `(leftover - /alfred-code:update moves the docs and removes it)`.
- `initialised`: the stamp's `initialised:` line - a date, or `pending` (run `/alfred-code:init`).
- `workspace`: one call, `node "${CLAUDE_PLUGIN_ROOT}/scripts/workspace.js" status --root . ; node
  "${CLAUDE_PLUGIN_ROOT}/scripts/workspace.js" children --root .`. Its first line, `role: <role>`, opens the row:
  `child of <rel> (<folder name>)`, `root of <n> children`, `root, no child yet`, `standalone`, `standalone (no role recorded)` or
  `workspace off`. A child adds ` - own <n>, ignored <n> - load check <state> <at>` (the counts of its `own:` and
  `ignored:` lines, its `check:` line, `never` when none ran); a `gone` child line adds `, <n> gone`. Pasted under the
  table as they are: a child's `docs:` and `memory:` lines (the ancestor docs roots it reads and the workspace root's
  memory index, `ignored` where its file takes them out, `-` for none), each `secrets: <KEY> own|from <rel>` line (the
  secrets chain by key and source, never a value), each `models:` line (`models: <kind> <name> = <model> (<from>)` - a
  model `.alfred/agents.json` sets here or in a project above, `models: none`, or `models: not applied - ...` with the
  dispatch guard off) and each `!! agents.json (<from>): ...` line (an entry that was skipped, and why),
  the `links: <n> whole` line or each `!! link <path>: <state>` line (a skill or seat linked from `.alfred/stack`
  that is `dangling`, `missing`, `edited` here or `stale` behind the store), the `held for members: <names>` line (the
  picks a root holds in its store for the projects below), each `mcp <name>:` line (a member's local-scope server this project cannot see) and each `!!` line.
- `plans`: one call, `node .claude/hooks/plan-status.js list ; node .claude/hooks/plan-status.js check --all`. The row
  is the `list` output's second line when there is one plan, else `<n> plans` (the count of plan lines) plus `, <n>
  flat` from its `flat:` line; `no plan` as printed. The `list` lines are pasted under the table as they are, then
  each `!! <id>: <problem>` line of `check --all`. With no `.claude/hooks/plan-status.js` the row reads `engine not
  installed - /alfred-code:update copies it`.

## 3. One question - what else to show

One AskUserQuestion multi-select (the tool caps a question at four options, so the areas ship in
this FIXED grouping; AskUserQuestion has no pre-selection - audit 2026-10-21 C-T4-01 - and Claude Code reads a submit
with nothing ticked as unanswered, R115, so showing every area is its own first option); a typed answer names single
area numbers:

```ask
What else to show?
- 'All eight areas (Recommended)' - areas 1-8
- 'Skills + Agents + Rules' - areas 1-3
- 'Hooks + Plugins' - areas 4-5, where the health column lives
- 'Environment + Usage + Generated docs & data' - areas 6-8
```
 'All eight areas' ticked beside another shows all eight; an answer naming no area is no pick - put the same ask once
more; a second answer naming no area takes the Recommended row. Render only the chosen areas, in this fixed order:

```
 1 skills   2 agents   3 rules   4 hooks   5 plugins
 6 environment   7 usage   8 generated docs & data
```

Where the harness lacks the tool, the same list as a plain-text prompt (`a` = all, numbers = just
those) is the stated fallback. Every chosen area prints its banner even when empty - an empty area
shows the banner + `none installed`, never silence.

## 4. The tables - one call, pasted as printed

Run ONE call with the chosen area numbers, comma-separated, in the fixed order above:

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/status-tables.js" --root . --areas <the chosen area numbers, comma-separated, e.g. 1,2,3,4,5,6,7,8>
```

Paste its output as printed: each chosen area's banner, its tables, the lines under them and its `total: N` line, in the
fixed order, with nothing added, merged, reordered or cut. The script reads every area from disk at that moment and writes
nothing. An area it cannot read prints its banner and one `<area>: unavailable - <why>` line - paste it, and name the
why in the close.

Presence, never the value: the script reads a secret key only through `stack/hooks/guard-secret-value.js --presence`
and prints `set (N chars)`, `empty` or `absent`. Never read a settings file another way.

## 5. Close

One line, no summary prose: point unfinished captures at their skills (`architecture not
captured - /capture-awareness architecture`), a health failure or a `drift` / `behind` library row
at the sibling command that fixes it, and changes at the sibling commands. Nothing else - this
command's output IS the tables.
