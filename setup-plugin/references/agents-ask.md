# The agents ask - which agents alfred serves

Read by `/alfred-code:init` (install phase) in the same `cat` as the install file. The project saves its answer as
`ALFRED_CODE_AGENTS` in `.alfred/.variables`, so it is the team's, not one developer's. Every write that serves one agent
alone - Cursor's `.cursor` folder, Claude Code's own tuning, the native rule copies - happens only when that agent is picked.

**Ask this before screen A** (the plugins scope, then the instruction file's name) and after the role ask.
Run `node "$TMP/repo/scripts/variables.js" agents --root .`. It
prints `agents: <value> (<source>)` and `cursor-folder: yes|no`. Where `cursor-folder:` says `yes`, add one clause to the
Cursor option's text: this project already has a `.cursor` folder. Where the line says `saved`, name that value in the
question text, keep the template's Recommended mark, and never override it silently.

```ask
Which agents should alfred serve in this project? Pick one or both - the choice is the project's, shared through .alfred/.variables.
- 'Claude Code (Recommended)' - the plugin, hooks and copies, and Claude Code's own tuning; Cursor reads the same .claude files
- 'Cursor' - the .cursor folder and its .gitignore under local docs versioning; pick it too where this project has a .cursor folder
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
