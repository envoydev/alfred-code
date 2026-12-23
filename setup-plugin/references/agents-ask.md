# The agents ask - which agents alfred serves

Read by `/alfred-code:init` (install phase) in the same `cat` as the install file. The project saves its answer as
`Agents` in `.alfred/variables.json` (the env name is `ALFRED_CODE_AGENTS`), so it is the team's, not one developer's. Every write that serves one agent
alone - Cursor's `.cursor` folder and its `.cursor/rules` rule files, Claude Code's own tuning, the native rule copies - happens only when that agent is picked.

**Ask this before screen A** (the plugins scope, then the instruction file's name) and after the role ask.
Run `node "$TMP/repo/scripts/variables.js" agents --root .`. It
prints `agents: <value> (<source>)` and `cursor-folder: yes|no`. Where `cursor-folder:` says `yes`, add one clause to the
Cursor option's text: this project already has a `.cursor` folder. Where the line says `saved`, end the
question text with 'saved now: <value> - pick it to keep it'; the Recommended mark is the stack's default, never an override
of the saved value (lint 61 keeps the mark first).

```ask
Which agents should alfred serve in this project? Pick one or both - the choice is the project's, shared through .alfred/variables.json.
- 'Claude Code (Recommended)' - the plugin, hooks and copies, and Claude Code's own tuning; Cursor reads the same .claude files
- 'Cursor' - the .cursor folder, its rule files, and its .gitignore under local docs versioning; pick it too where this project has a .cursor folder
```

**One AskUserQuestion call, `multiSelect: true`**, two options and no 'both' option - picking both marks both. At least
one must be picked. An empty answer is asked once more; a second empty answer is passed as `--agents claude,cursor` - except
where the team's value is set or cannot be read (`team-file: yes - key set` or `key unknown` at init, `agents: invalid` on
update): there pass no agents flag, so the team's value stays.

**The answer goes to the installer as one flag**, `--agents claude|cursor|claude,cursor` - Claude Code only, Cursor only,
or both: the three literals, never another spelling. Init passes it on every run but that one.

**With Claude Code left out** (`--agents cursor`):

- screen B still asks the fresh-session trigger question, but without its 'Compact and go on' option, and the install passes
  no `--auto-compact` with any answer, since that flag only feeds Claude Code's own tuning;
- the name ask of `instructions-place.md` is skipped and `--instructions-file agents` is passed, since Cursor reads
  `AGENTS.md` and not `CLAUDE.md`. So this ask comes first: the name ask reads its answer.

Nobody answers this ask unattended: the install phase refuses `ALFRED_CODE_UNATTENDED`, so no value is guessed.

## In a team project (configure)

A team project is one where `variables.js agents` prints `team-file: yes`: git tracks the project's variables file. The team's
value stays there, and one developer can hold their own in `.claude/settings.local.json`. A value of the user's own is set
where the output has a `team:` line and its `agents:` line is neither `unknown` nor `invalid`. `/alfred-code:configure` asks
one of these in place of the team question, by the scope and by the line:

- `project` and `user` scope (both write the team's file):

```ask
Which agents serve you on this machine? The team's choice stays in .alfred/variables.json; yours lives in .claude/settings.local.json and is never committed.
- 'Keep as it is (Recommended)' - the value shown above keeps serving you; no choice of yours is written, and update asks no more
- 'Choose for this machine only' - then pick the agents; passed as --agents-mine, written to .claude/settings.local.json alone; a tracked .claude/alfred-code.stamp blocks Cursor's files for one developer
- 'Change the team's value' - then pick the agents; passed as --agents, written to .alfred/variables.json for the whole team to commit
- 'Use the team's value' - shown only where a value of yours is set; passed as --agents-mine team, which removes yours
```

- `local` scope (a `local` run changes no tracked file, so it has no team change):

```ask
Which agents serve you on this machine? The team's choice stays in .alfred/variables.json and changes only with the team; yours lives in .claude/settings.local.json and is never committed.
- 'Keep as it is (Recommended)' - the value shown above keeps serving you; no choice of yours is written, and update asks no more
- 'Choose for this machine only' - then pick the agents; passed as --agents-mine, written to .claude/settings.local.json alone; a tracked .claude/alfred-code.stamp blocks Cursor's files for one developer
- 'Use the team's value' - shown only where a value of yours is set; passed as --agents-mine team, which removes yours
```

- Where the `agents:` line starts `invalid` and the value is the user's own (a `team:` line is printed, or the line is
  `team-file: yes - key absent`), say in one line that every run stops until that line is fixed, and ask this at every
  scope. Keep and 'Use the team's value' are not offered there:

```ask
Your own agents line is invalid, and every run stops until it is fixed. Which agents serve you on this machine?
- 'Choose for this machine only (Recommended)' - then pick the agents; passed as --agents-mine, which writes over the invalid line
- 'Fix the line by hand' - nothing is passed and nothing is installed; edit the line the output names, then run configure again
```

- **Where the team's value is invalid** - the `team:` line starts `invalid`, or no `team:` line is printed, the `agents:`
  line starts `invalid` and the `!!` line names a team file (`.alfred/variables.json` or `.claude/settings.json`) - Keep is
  not offered. At `local` scope ask nothing: say that the team's line must be fixed by someone who may change it, and
  install nothing. Where the user's own line is invalid too, the team's line comes first: offer no `--agents-mine`, ask
  nothing at any scope, and say both lines, the team's first, to be fixed by hand. Else, at `project` and `user` scope:

```ask
The team's agents line is invalid, and every run stops until it is fixed. What do you want to do?
- 'Change the team's value (Recommended)' - then pick the agents; passed as --agents, written to .alfred/variables.json for the whole team to commit
- 'Fix the line by hand' - nothing is passed and nothing is installed; edit the line the output names, then run configure again
```

- **'Choose for this machine only' and 'Change the team's value'** then ask the team question above, the answer passed as
  `--agents-mine` or `--agents`, with no 'saved now' end. An empty answer is asked once more; a second empty answer passes no
  agents flag here.
  - For this machine only, the question is 'Which agents should alfred serve on this machine? Pick one or both - this
    answer is yours alone, not the team's.'
  - For the team's value, end it with 'the team's value now: <value>', taken from the `team:` line, or from the `agents:`
    line where no `team:` line is printed.
- **'Keep as it is'** never changes what serves the user, and never passes `--agents-mine`. On `team-file: yes - key set`
  it passes no agents flag. On `team-file: yes - key absent`, by the `agents:` line:
  - the `agents:` line reads a saved value (`(saved)` or `(yours, ...)`): pass no agents flag.
  - the line reads `(default - both)`: pass `--agents claude,cursor`. At `project` and `user` scope the team's file takes
    it, and the option's text there is 'both agents, as today; written to .alfred/variables.json for the team'. At `local`
    scope the run drops it and writes the `agents-asked` mark.
- **On `team-file: yes - key unknown`** the team's choice cannot be read: ask nothing about the agents, pass no agents flag,
  and say the output's `unknown - ...` line.

## On update

`/alfred-code:update` asks this once, on the preflight's `agents: absent, not asked` or `agents: invalid, not asked` only, before the name ask - the question in its own
AskUserQuestion call, ahead of the shared call. The answer is `--agents claude|cursor|claude,cursor` on the installer call, bracketed
there (optional on update). Unattended, it asks nothing and writes no mark. An answer that leaves Claude Code out acts as
`update=agents-only`: the name ask is skipped, and `--instructions-file agents` is passed unasked.

At `local` scope an `invalid` value of the team's (its `!!` line names a team file) is not asked: say the `!!` line, as
configure does, since only someone who may change that file can fix it.

On `agents: invalid, account` ask nothing about the agents and pass no agents flag: say the `!!` line, which names the file.

An `absent, not asked` line with a `yours` end is not asked: the user holds a value of their own, and it keeps serving them.
