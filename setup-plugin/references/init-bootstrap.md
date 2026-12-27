# The bootstrap phase - `/alfred-code:init` after the install's restart

`/alfred-code:init` reads this file when the install records read `installed` or `initialised`, in a session
started AFTER the install phase's restart - the plugins and seats it installed load at session start, and
this run uses them. Its preamble - the fresh-session measurement, the snapshot protocol, the AskUserQuestion rule, the
house voice and the Bash-only reads of the stack's own files - holds for every line below. A run after an earlier one
reads what is already in place and skips it (`present`, `done`), so it only finishes what the earlier one left.

Six steps, one banner line before each: `[step n/6 - <name>] <what> · next: <name>` - 1 read the
install · 2 the plan · 3 machine installs · 4 memory and navigation · 5 captures · 6 AGENTS.md.

## 1. Read the install

One call, nothing changed: `node "$TMP/repo/scripts/install/alfred-code.js" update --source "$TMP/repo" --installed-only --print-plan --plan-out "$TMP/installed.json" > "$TMP/plan.out" 2>&1` - the installer's own read-back (skills, agents, plugins, `left_out`), under the scope the stamp records. `--installed-only found nothing installed` means there is no install after all: stop, and name `/alfred-code:init` for a fresh session - its first call then reads `not-installed` and runs the install phase.

**`ALFRED_CODE_SEED=shell`** - the resolve line reported `seed=shell`: print `the shell installers were removed in 2.0.0 - unset ALFRED_CODE_SEED to use the Node installer` and stop.

## 2. The plan - a script states it, never you

`node "$TMP/repo/scripts/init-plan.js" --installed "$TMP/installed.json" --root . --plugin-root "$TMP/repo"` - paste its lines byte-for-byte in ONE fenced block. It probes this machine and names, in order (unattended, followed by one `unattended:` line per ask of steps 3 to 6 - the answers, taken exactly):

- `machine: <what> - present | missing: <command> | refresh: <command> | blocked: <why> | skip: <why>` -
  `csharp-ls` when `csharp-lsp` is kept, `typescript-language-server` (with the TypeScript 6 it reads) when
  `typescript-lsp` is kept, then claude-hud's status line and compact
  layout (the account's, or this project's `settings.local.json` for a claude-hud installed for this project alone). The command is the exact one to run.
- `capture: capture-awareness <topic> - run: read <SKILL.md> | done: <output> exists | skip: <why>` - one row per
  awareness part in its fixed order, each only when the install lists the skill AND the part's seat (`project`,
  `related-projects` and `agents` have none, and run whenever the skill is installed - each decides from disk); a
  workspace root with no repository of its own skips the two seat parts.
- `auto-update: ask <key>` - Claude Code's auto-update for the stack's marketplace, which nothing on this account has
  answered yet; step 4 asks it. `auto-update: on|off for <key> (<where>)` and `auto-update: not asked - <why>` are said
  in one line and ask nothing.
- `instructions-both: ask` - a joined child with a CLAUDE.md above it, while the account loads only one of the two
  files there; step 4 asks it. `instructions-both: not asked - ...` is said in one line and asks nothing.

Nothing is inferred beyond those lines: a machine item the plan does not name is not this run's.

## 3. Machine installs - ONE ask

No `missing` or `refresh` line: one narration line, next step. Otherwise ONE AskUserQuestion - the plugins that
need these cannot start without them; AskUserQuestion has no pre-selection, so a pick goes through a second call
(audit 2026-10-21 C-T4-01):

```ask
Install the <n> machine items the plan names? <each item's label>.
- 'Install all of them (Recommended)' - each line's exact command runs, in plan order
- 'Pick which' - the next call is a multi-select, one option per `missing` / `refresh` line, the label the item and the description its exact command
- 'Skip' - nothing is installed; a language server that needs one stays down until it is
```
 A `blocked` line is not an
option: name its fix once (the .NET SDK for csharp-ls, Node and npm for typescript-language-server) -
the user installs it; never attempt one. `claude-hud status line + compact layout` is one of those
lines: its command (`hud-statusline.js`) writes the `statusLine` claude-hud's own setup would - into the
account `settings.json`, or into this project's `.claude/settings.local.json` when claude-hud is installed for
this project alone (2.2.0: the user picks its scope, this project by default) - then claude-hud's row of `meta/plugin-settings.json`, add-only - a status line that is not
claude-hud's is kept and reported with claude-hud's own setup route (`/claude-hud:hud` from claude-hud 0.15.0,
`/claude-hud:setup` before - the line names the one the cached version has). Its command ends in
`# adds <n> claude-hud keys: <names>`, a shell comment the description keeps, so keys an install-phase Skip
left out are named before they land; a node under the cached claude-hud's own floor is named there too
(`; node <version> is under claude-hud <version>'s <range>`), and the run prints it as a `hud: runtime too old` line. `refresh` is claude-hud's own line in a stale shape: the description says it
is replaced, after the command copies the account `settings.json` to `settings.json.bak.<time>`. A
`skip` line is not an option either: one narration line (claude-hud absent or switched off, or the
user's own status line with nothing else to add).

Run the picked commands in plan order and report each as installed, failed (its error line quoted) or skipped
by the answer. A language server this session started before its binary existed connects only after a restart - the
close names it.

## 4. Memory and navigation

One call, nothing changed but the language-server check it re-runs: `node "$TMP/repo/stack/skills/capture-preferences/scripts/tools.js" modes --project . --lsp` - paste its lines byte-for-byte in ONE fenced block. They say which memory the project uses, what navigation each actor gets and whether a language server covers the project's files - and, in a `memory-docs:` line, whether Claude's own memory can be kept in this repo's docs (a `memory-copy:` line follows a docs preview, below).

Each question is asked only while its mode is the stack's default: a `memory: custom` or `memory: docs` line, or a navigation line reading `yours`, is a choice already made - one narration line each (`<memory | navigation>: kept - /alfred-code:configure changes it`), no question. The rest go in ONE AskUserQuestion call. The memory question is the first template below on a `memory-docs: can be written` line:

```ask
Memory for this project?
- 'Native, in this repo's docs (Recommended)' - Claude Code keeps its own memory in <the memory-docs folder>, <committed with the docs | kept out of git> as that line says; from the next session.
- 'Native, Claude's default place' - Claude Code keeps its own memory where it always does; nothing is written.
- 'Custom, your memory server through the tool order' - Claude's own memory goes off and the memory tool you rank holds the lessons; ranks one now if none is.
```

and the second on a `memory-docs: cannot be written` line, after one narration line quoting that line's reason:

```ask
Memory for this project?
- 'Native, Claude's default place (Recommended)' - Claude Code keeps its own memory where it always does; nothing is written.
- 'Custom, your memory server through the tool order' - Claude's own memory goes off and the memory tool you rank holds the lessons; ranks one now if none is.
```

```ask
Navigation in files?
- 'Agent decides, the stack's order (Recommended)' - every session and agent starts with the order the modes line shows (LSP then a scoped grep, or the grep alone where no language server covers the project).
- 'Custom, rank your own tools now' - your ranking leads the main session; a server you rank reaches the main session only, and the agents use your built-in ranks.
```

On step 2's `instructions-both: ask` line, the same call carries a third question:

```ask
Load CLAUDE.md and AGENTS.md both, in every project of this account? A parent folder holds a CLAUDE.md, so this child's AGENTS.md is skipped there.
- 'Load both (Recommended)' - one key in the account's settings.json, removed again by the last uninstall that recorded it
- 'Leave it' - nothing is written and no project of this account asks again
```

'Load both' runs `node "$TMP/repo/scripts/workspace.js" account-instructions --root . --apply` and 'Leave it' the same
with `--decline` - report its `instructions-both:` line verbatim.

On step 2's `auto-update: ask` line, the same call carries one more question:

```ask
Let Claude Code keep the stack up to date by itself? Auto-update for the <key> marketplace is off on this account.
- 'Turn it on (Recommended)' - `autoUpdate: true` on its entry in the account's settings.json: the core's hooks and agents update in the background from the next session, and /alfred-code:update still moves this project's copies
- 'Leave it off' - `autoUpdate: false` is written there, so no project of this account asks again; /alfred-code:update stays the only way
```

'Turn it on' runs `node "$TMP/repo/scripts/install/marketplace-autoupdate.js" --apply --root .` and 'Leave it off' the
same with `--decline` - report its `auto-update:` line verbatim. Neither touches another marketplace or key.

- **Custom navigation:** read `$TMP/repo/stack/skills/capture-preferences/references/tools-area.md` (through Bash) and follow it inline for the navigation job alone - its step 4 asks navigation's question only, even with one server candidate, since the user chose Custom - start to finish, its `lint` and `order` included.
- **Custom memory:** follow the same file for the memory job alone, the same way, then run `node "$TMP/repo/stack/skills/capture-preferences/scripts/tools.js" modes --project . --memory custom` - the mode is written only by the call below, so this previews what custom would use. A memory line saying `no memory tool is reachable` means nothing would hold the lessons: apply `default` instead and say `No memory tool is ranked and reachable, so memory stays native (Claude's default place).`
- **Docs memory:** run `node "$TMP/repo/stack/skills/capture-preferences/scripts/tools.js" modes --project . --memory docs`. A `memory-copy:` line in it means ONE more AskUserQuestion call, `<n>` its count:

```ask
Copy your <n> memory files to the new place?
- 'Copy them (Recommended)' - the old ones stay where they are.
- 'Start empty' - the new place starts with no memory; the old files stay where they are.
```

- **Apply:** a memory answer other than the `memory:` line's mode is ONE call - `node "$TMP/repo/scripts/install/alfred-code.js" update --source "$TMP/repo" --installed-only --memory <mode>` (`default`, `docs` or `custom`; 'Copy them' adds `--memory-copy`) - whose `ALFRED_CODE_MEMORY`, `autoMemoryEnabled`, `autoMemoryDirectory`, `memory: copied` and `.gitattributes` lines are reported verbatim; it applies from the next session. The same answer is no call, and so is 'Agent decides'.

## 5. Captures - each SKILL.md followed inline

For every `capture: ... - run: read <path>` line, in plan order: read that `SKILL.md` (through Bash), with that
topic as its argument, and follow it inline, start to finish - never a Skill call: the reads stay in this run, and a
capture's Skill call meets the fresh-session gate of `guard-fresh-session-start.js`. It is this step's instructions for that capture:
its relative `references/` and `scripts/` paths resolve from the SKILL.md's own directory, and a
plugin-root placeholder in it arrives unexpanded - read it as the plugin root the plan's path
carries. Its seat is installed (the plan checked), so a dispatch it names is made as written. A
`done` or `skip` line is one narration line each - a done capture is re-run later by the user, never
here.

The `agents` part runs LAST, so its inventory reflects everything the parts above added. The parts ask their own
questions on the way - the run book's gaps, and the sibling repos (typed via Other, or 'None' for a standalone
repo) - and the router's script decides what needs rewriting.

## 6. AGENTS.md - the user's call

Not required - open with WHERE it lives and WHAT a yes changes, then AskUserQuestion (fill it in -
recommended / skip); a 'no' ends the step cleanly. The installer seeded `.claude/AGENTS.md` from
`stack/AGENTS.template.md` when the project had none - `CLAUDE.md`, and the root, where the install's name and place
answers said so, or at the root for a project that names Cursor with no place answer; an instruction file with the project's own text (root, `.claude/` or a part's own) is NEVER overwritten. On a yes, read
`$TMP/repo/stack/skills/habits-adjust-agents-md/SKILL.md` (through Bash) and follow it inline, start to finish,
with `<stack>` = the `$TMP/repo` path, written as the literal `RESOLVED` path, no shell variable, and each command in a call of its own - it is this step's instructions, the one home of the fill: its script picks
create (the seed is still unfilled) or improve (every change shown before it is written), and the
check closes it. The captures just run are what it cites for structure. Never offer skill, agent or
plugin changes here - that is `/alfred-code:configure`.

## Close - one card

First, one call marks the bootstrap done - `node "$TMP/repo/scripts/install/stamp.js" mark .` dates the stamp's
`initialised:` line (the router reads it) and prints it; a step skipped by the answer is still this run's, so it marks
too. Its one line goes in the card.

**The card restates the OUTCOME of every step** - one line each, in step order: each machine item
(installed, failed with its reason, skipped, blocked with its fix), each capture (ran and what it wrote, done, skipped
and why), the modes, as `memory: <default | docs | custom> · navigation: <the stack's order | yours>`, step 4's `auto-update:` line, AGENTS.md (created, improved or skipped,
with the check's last line), then the `initialised:` line. Then the
user's own next steps as suggestions, each with its one reason: a restart when step 3 installed a language server
binary; `${CLAUDE_PLUGIN_ROOT}/setup-plugin/references/post-install.md` (the plugin root your command body shows - never read from the shell) as the durable copy. Close the card
with this line, verbatim: 'Nothing is pending on this run - these are yours to run when you choose.'
The line is CONDITIONAL: print it only when the card carries nothing OWED - a blocked item a
kept plugin needs IS owed: name it and put the close through the ask instead
(unattended: name it in the card, list every `unattended:` line under it, and end the run - no ask).

## Unattended - `ALFRED_CODE_UNATTENDED=1`

`/alfred-code:init`'s first call printed `unattended: on`: nobody answers this run (a print-mode session, a benchmark
cell, a CI job). Every ask it would put - its own, and each one a SKILL.md followed inline reaches -
is answered by the run itself, never AskUserQuestion, by one rule:

- Take the option marked Recommended, unless it is destructive or needs a person.
- **Destructive** means the option deletes, overwrites or rewrites something this run did not create
  and the project or the account owns: a file or a line the project wrote, a doc an earlier capture
  wrote, a setting or status line already set. Adding is never destructive - a new
  file, a new line, a new install, a setting where none was - and neither is moving what the stack
  itself manages with every byte and its git history kept (update's docs-root move). A machine line in
  `refresh` state is destructive (its command replaces the account's existing status line); a
  `missing` one is not.
- **Needs a person** means the option works only with free text typed via Other (a sibling list, a
  name), or it ends the run on something a person must do (paste a fresh-session one-liner, restart),
  or it would commit files nobody has read (the memory copy where git versions the docs: 'Start empty').
- Then, and on an ask with no option marked Recommended, take the option that changes nothing (skip,
  none, stop here, run here); an ask with no such option is skipped with its step, and the close names
  it. A multi-select ask takes the options its question names as the default, a destructive one left out.
- Log each answer as one line, `unattended: <question> -> <choice>`, with `(<why>)` when the choice is
  not the Recommended option. Step 2's plan already carries the lines for init's own asks (machine
  installs, memory and its copy, navigation, both instruction files, auto-update, AGENTS.md) - apply exactly those, never re-judge them; an ask with no line is one step 4
  does not put.
- The stack's files are read through the Bash tool, never the Read tool (above): outside the working
  directory the Read tool asks first, and here nobody answers.


## Do not

- Do not install anything the plan did not name, or run a machine command the answer did not pick.
- Do not call a capture skill - read its SKILL.md and follow it; do not re-run a `done` capture.
- Do not reinstall or re-select - no `install`, no `--selection`, no `--add` / `--drop`: that is the install phase (a project with nothing installed) and `/alfred-code:configure`.
- Do not write the snapshot or working files into the project tree, and do not commit anything on the user's behalf.

