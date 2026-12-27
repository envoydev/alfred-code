---
description: "Remove Alfred Code from THIS project and keep everything that is yours. Only what the install recorded goes: an item changed since is kept and named, and anything the install did not record is never touched. One confirmation comes first, and it asks separately before an unedited AGENTS.md or CLAUDE.md the stack seeded is deleted. What serves other projects too - a user-scope row, a third-party pick, the marketplace - is never removed: its command is printed for you to run. An install from before the ledger needs one /alfred-code:update first. With item names after the command, those items alone go, with what needs them, after one confirmation, and the stack stays."
argument-hint: "[[drop] <names> [<layer>] ...]"
disable-model-invocation: true
---

# Uninstall Alfred Code - the stack out, the user's own config kept

The seed does the whole job from the stamp's ledger; you gate it, confirm it once, run it and report
its own lines. Nothing here is reasoning: keep to the calls below and never inspect or edit a
settings file, `.mcp.json` or a copy by hand - the ledger is what tells the stack's from the user's,
and a hand edit guesses.

**The words after the name, checked before any call.** With nothing after the name the whole stack goes, as below. With
item names - `/alfred-code:uninstall dotnet-wpf skill`, a `drop` or `remove` before them or not - only those go: 'A line
with items' is the run. **A line with words never becomes a whole uninstall.** A flag, an `add`, or a character outside
letters, digits, spaces and `. _ : @ , = + -` stop the run before the first tool call. Print this line:
`usage: /alfred-code:uninstall [[drop] <names> [<layer>] ...]`
then one line naming what was typed, and end the turn. An `add` is `/alfred-code:configure`'s.

**House voice in every line this run emits** - single dashes, never em-dashes, and single quotes
in prose.

## 1. Preconditions

`node "${CLAUDE_PLUGIN_ROOT}/scripts/install/stamp.js" state .` prints one word (two for a
worktree), before anything is downloaded:

- `not-installed` -> say there is no install here to remove, and stop.
- `worktree-of-installed <main>` -> print exactly 'This is a git worktree of <main>, which holds the install - run /alfred-code:uninstall from there' and stop - the installer refuses this tree too.
- `legacy-unstamped` -> a legacy copy-route install that never wrote a stamp: route to `/alfred-code:update` first (it writes the
  stamp and the ledger this command removes by - with neither it refuses), and stop.
- `installed` / `initialised` -> go on.

## A line with items - those go, the stack stays

Only where item names were typed: steps 2 to 4 below are not run. Every exit cleans up as step 5 says. Nothing is written
before the question of point 4 is answered.

1. **Resolve the snapshot** as step 3's first paragraph says, a `seed=shell` line included. Then check for
   the file point 5 reads, `head -1 "$TMP/repo/setup-plugin/references/apply-selection.md"`. On 'No such file', remove `$TMP`, print
   'The downloaded copy is older than the plugin - nothing was changed. Update the alfred-code plugin under
   /plugin, restart Claude Code and type /alfred-code:uninstall again', and end the turn.
2. **Read the install back.** The first call prints the scope word, `<scope>` below. The second writes nothing outside `$TMP`:

   ```bash
   node "$TMP/repo/scripts/install/stamp.js" scope .
   ```

   ```bash
   node "$TMP/repo/scripts/install/alfred-code.js" update --source "$TMP/repo" --scope <scope> --installed-only --print-plan --plan-out "$TMP/installed.json" > "$TMP/plan.out" 2>&1 ; grep -E '^(==> )?renamed: ' "$TMP/plan.out" ; node "$TMP/repo/scripts/workspace.js" status --root . > "$TMP/workspace.out" 2>&1 ; grep -E '^(workspace: parent |!!)' "$TMP/workspace.out"
   ```

   A `renamed: <kind> <old> -> <new>` line: the refresh takes `<old>` away and brings `<new>`, as on an older install; the
   question and the close name each pair.

   On `workspace: parent <rel>` this project is a joined child: read the parent's set too, `<scope>` being the word the first
   of these two calls prints:

   ```bash
   (cd "<rel>" && node "$TMP/repo/scripts/install/stamp.js" scope .)
   ```

   ```bash
   (cd "<rel>" && node "$TMP/repo/scripts/install/alfred-code.js" update --source "$TMP/repo" --scope <scope> --installed-only --print-plan --plan-out "$TMP/parent.json" > "$TMP/parent.out" 2>&1)
   ```

3. **The line.** Read `"$TMP/repo/setup-plugin/references/typed-change.md"` with one `cat`, and run its call as `--for uninstall`,
   in a child with `--inherited "$TMP/parent.json"`, by its 'A parent that cannot be read' in `typed-change.md` where point 2's
   read of the parent failed. Its `takes:` rows go with the drop and open no question. With `asks: 0` and
   no `drop:` line there is nothing to remove: say why, from the `already:` and `locked:` lines, and end. An answer that
   leaves no name ends the run too. Nothing was removed.
4. **One question.** First the copies that hold the user's own edits:

   ```bash
   node "$TMP/repo/scripts/library-check.js" --project . --source "$TMP/repo"
   ```

   Its `drift` rows, less the items that go, are `<items>` below; with none, the part between `<;` and `>` is left out. A
   check that fails is said in that place. `<n>` counts the `drop:` and `takes:` rows. The version now is the `version:` line
   of `.claude/alfred-code.stamp`, the snapshot's stands on the `RESOLVED` line; where the two are one, write 'the same version'.
   A plugin carries its scope from the read-back beside its name: '(uninstalled)' at project or local scope, '(switched
   off here, it stays for your other projects)' at user scope.

   `<the named items>` is each `drop:` and `takes:` row's name as the script prints it, and every one stands there: the plugin's
   gate reads the names, and a question without one confirms nothing. With more than 12 rows, print the rows in your message
   first and write 'the <n> listed above' there.

   ```ask
   Remove <n> items from this project? Goes: <the named items>, and with them <what requires them, or nothing more>. The rest of the stack stays and is refreshed: <version now> to <version of the snapshot><; renamed: <old> becomes <new>><; your edits in <items> are overwritten>.
   - 'Keep them (Recommended)' - nothing changes
   - 'Remove these <n>' - these go, and the installer writes every other installed item anew
   ```

   'Keep them' ends the run. Any answer but the label of an option is no yes: say so and put the question again. The plugin's
   `guard-layer-table.js` holds every writing step until 'Remove these' is picked.
5. **Remove.** The two steps that apply a selection, configure's 10 and 11, are one file of the snapshot. Read it with
   this call:

   ```bash
   cat "$TMP/repo/setup-plugin/references/apply-selection.md"
   ```

   Run its step 10 over `$TMP/raw.json`, with `--hooks-answered` where the line drops a hook; its pins ask takes 'Keep them', so
   `--keep-pins` goes on the plan call. A `blocker:` line there is a need of an item that stays, since a removal adds none:
   list it with its fix and go on, in place of that step's 'Never run past a blocker'. Then its step 11 from 'First, is there anything to do?' to
   the `report` call: the plan, a child's ignores, the installer call. No name, place or placement ask. The script of point 3
   is not called again.
   A `- from root` row and a dropped plugin go by 'What the installer call does not do' of `typed-change.md`, in place of that
   step's ignore call and its `claude plugin uninstall`.
6. **Report** what went, each `--drop <line> not applied` row with its reason, each `orphan:` row that stays, and the refresh in
   one line. Close with the restart line where a plugin went.

## 2. Confirm once

First the instruction file, read only: `node "${CLAUDE_PLUGIN_ROOT}/scripts/install/uninstall.js" seed .` writes nothing
and prints one line per seed the ledger records (one on almost every install) - `instructions-seed: <path> unedited` (the
AGENTS.md or CLAUDE.md the stack seeded, still exactly as it wrote it), `instructions-seed: <path> edited` (the project's
own now, kept unasked) - or `instructions-seed: none`. The same call reads the workspace, also writing nothing: append
`; node "${CLAUDE_PLUGIN_ROOT}/scripts/workspace.js" children --root . ; node "${CLAUDE_PLUGIN_ROOT}/scripts/workspace.js"
status --root .`. Each `child: <rel><TAB>ok` is a project installed as this one's child, and
`workspace: parent <rel>` the folder this one is a child of.

Then put ONE AskUserQuestion - the confirmation, and on any `unedited` line the seed question as a second question in the same
call (the user's ask of 2026-10-23: an uninstall asks before it deletes the file the project reads as its instructions):

```ask
Uninstall the stack from this project? Goes: <what goes>. Stays: <what stays>.
- 'Uninstall the stack from this project (Recommended)' - the seed removes what its ledger recorded, nothing of the user's
- 'Keep it' - nothing changes and nothing is downloaded
```

```ask
Delete <path> too? The stack seeded it and it is unedited since, so nothing of yours is in it.
- 'Delete it (Recommended)' - it only describes the stack's tools, which this uninstall removes
- 'Keep the file' - it stays, and Claude Code keeps loading it though the tools it names are gone
```

`<path>` names every `unedited` line's path. 'Delete it' -> `--instructions-seed remove` on step 3's call, 'Keep the
file' -> `--instructions-seed keep`. With no `unedited` line there is no second question and neither flag - an edited file
is kept either way, and with no answer the seed keeps an unedited one too.

The confirmation names what goes (the stack's plugin rows at this project's scope and any MCP registration an
earlier release recorded there, its settings entries, hook wirings and copied files, the stamp) and what stays
(anything the user added or changed since the stack wrote it, a user-scope plugin row or MCP registration, the
data root - `.alfred/` by default: the docs, and whatever an earlier release's servers left in it; at user scope also the seats denied here and `ALFRED_CODE_HOOKS_OFF`,
since the user-scope core stays loaded). In a workspace it names both sides: each `ok` child is released - every value it
read from this project is written into its own `variables.json` first, so nothing it reads changes, then its parent line
and its own-picks record go, and it keeps its install, every item it holds its own - and a `workspace: parent
<rel>` line means this project leaves `<rel>`, whose child line for it comes out. Its 'Keep it' -> end the turn, nothing downloaded, whatever the seed answer.

## 3. Resolve the snapshot, then run the seed

The shared contract is `${CLAUDE_PLUGIN_ROOT}/setup-plugin/references/source-protocol.md`, read in ONE Bash `cat`: resolve
the snapshot once into `$TMP/repo` from the plugin cache, exactly as it says, and remove `$TMP` on
every exit path (step 5). A resolve line reporting `seed=shell` (`ALFRED_CODE_SEED=shell`) is refused:
print `the shell installers were removed in 2.0.0 - unset ALFRED_CODE_SEED to use the Node installer` and stop.

`node "$TMP/repo/scripts/install/alfred-code.js" uninstall --source "$TMP/repo" [--instructions-seed remove|keep] 2>&1 | tee "$TMP/install.log"`

The flag is step 2's seed answer, and only when it was asked.

Open the call with `set -o pipefail;` and append `; echo "install exit: $?"`, then read that exit - the pipe
makes a bare `$?` `tee`'s, and `${PIPESTATUS[0]}` reads empty in zsh. Exit 1 carries one `error:` line and nothing was touched:

- `predates the install ledger` -> the stamp is from before the ledger, so the stack's entries
  cannot be told from the user's: run `/alfred-code:update` once (it records the ledger), then this
  command again.
- `no alfred-code install here` -> nothing to remove.
- `claude plugin list --json` -> the CLI's plugin listing did not answer, so the stack's rows could
  not be told apart: say so, name that command for the user to check, and run this command again
  once it prints a listing.

## 4. Report the seed's own lines

One `grep -E 'removed|uninstalled|kept|claude plugin|claude mcp|stamp|workspace:|!!' "$TMP/install.log"`, then a short
report in three parts, every `workspace:` line (a child's values kept in its own file, a child released, this project's
lines out of its parent) verbatim under Removed - a released child keeps its install and every value it read from here:

- **Removed** - a count per kind (plugin rows, env keys, deny entries, hook wirings, servers, files).
- **Kept as yours** - every `kept` line, verbatim: a value or file changed since the stack wrote it.
- **Commands to run yourself** - every printed `claude plugin ...` and `claude mcp remove ...` line,
  verbatim: a user-scope row or registration (it loads in every project on the account), a
  third-party pick, the marketplace registration.
  Never run a printed command - which of them the user wants is their call, and a user-scope
  uninstall takes the stack out of every other project too.

`stamp kept` means a step failed (its `!!` line says which): report it, and running this command
again finishes what is left. Close with the restart line: the plugins removed at this scope still
load in this session until Claude Code restarts.

## 5. Clean up the temp dir - ALWAYS

Remove `$TMP` per the source protocol (`rm -rf "$TMP" "$MARK"`), on every exit path: after the run,
after an exit 1, and after a `seed=shell` stop.

## Do not

- Never run a command the installer printed, never edit a settings file, `.mcp.json` or a copy by hand, and never
  delete anything the log does not name as removed.
- Never re-run the seed to feel sure - a second run over a finished uninstall only says there is
  nothing to uninstall.
- Do not commit anything on the user's behalf.
