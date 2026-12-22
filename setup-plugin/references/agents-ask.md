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
one must be picked. An empty answer is asked once more; a second empty answer is passed as `--agents claude,cursor`.

**The answer goes to the installer as one flag**, `--agents claude|cursor|claude,cursor` - Claude Code only, Cursor only,
or both: the three literals, never another spelling. Init passes it on every run.

**With Claude Code left out** (`--agents cursor`):

- screen B still asks the fresh-session trigger question, but without its 'Compact and go on' option, and the install passes
  no `--auto-compact` with any answer, since that flag only feeds Claude Code's own tuning;
- the name ask of `instructions-place.md` is skipped and `--instructions-file agents` is passed, since Cursor reads
  `AGENTS.md` and not `CLAUDE.md`. So this ask comes first: the name ask reads its answer.

Nobody answers this ask unattended: the install phase refuses `ALFRED_CODE_UNATTENDED`, so no value is guessed.

## On update

`/alfred-code:update` asks this once, on the preflight's `agents: absent, not asked` or `agents: invalid, not asked` only, before the name ask - the question in its own
AskUserQuestion call, ahead of the shared call. The answer is `--agents claude|cursor|claude,cursor` on the installer call, bracketed
there (optional on update). Unattended, it asks nothing and writes no mark. An answer that leaves Claude Code out acts as
`update=agents-only`: the name ask is skipped, and `--instructions-file agents` is passed unasked.
