---
description: "Remove Alfred Code from THIS project and keep everything that is yours. Only what the install recorded goes: an item changed since is kept and named, and anything the install did not record is never touched. One confirmation comes first, and it asks separately before an unedited AGENTS.md or CLAUDE.md the stack seeded is deleted. What serves other projects too - a user-scope row, a third-party pick, the marketplace - is never removed: its command is printed for you to run. An install from before the ledger needs one /alfred-code:update first. NOT for dropping some items - that is /alfred-code:configure."
disable-model-invocation: true
---

# Uninstall Alfred Code - the stack out, the user's own config kept

The seed does the whole job from the stamp's ledger; you gate it, confirm it once, run it and report
its own lines. Nothing here is reasoning: keep to the calls below and never inspect or edit a
settings file, `.mcp.json` or a copy by hand - the ledger is what tells the stack's from the user's,
and a hand edit guesses.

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

## 2. Confirm once

First the instruction file, read only: `node "${CLAUDE_PLUGIN_ROOT}/scripts/install/uninstall.js" seed .` writes nothing
and prints one line per seed the ledger records (one on almost every install) - `instructions-seed: <path> unedited` (the
AGENTS.md or CLAUDE.md the stack seeded, still exactly as it wrote it), `instructions-seed: <path> edited` (the project's
own now, kept unasked) - or `instructions-seed: none`. The same call reads the workspace, also writing nothing: append
`; node "${CLAUDE_PLUGIN_ROOT}/scripts/workspace.js" children --root . ; node "${CLAUDE_PLUGIN_ROOT}/scripts/workspace.js"
status --root . | grep '^workspace: parent '`. Each `child: <rel><TAB>ok` is a project installed as this one's child, and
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

- Never run a printed command, never edit a settings file, `.mcp.json` or a copy by hand, and never
  delete anything the log does not name as removed.
- Never re-run the seed to feel sure - a second run over a finished uninstall only says there is
  nothing to uninstall.
- Do not commit anything on the user's behalf.
