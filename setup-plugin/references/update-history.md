# What each release changed for an install - read through `release-notes.js`, never whole

`/alfred-code:update` prints only the sections THIS install owes - those for the releases between its stamp's
version and the snapshot - with `node "$TMP/repo/scripts/install/release-notes.js" --root .` (step 2), so a run
carries none of the releases its install already passed. Report what a printed section says alongside the
installer's own lines for it. A heading names its release: `## in <version>` is owed below that version,
`## after <version>` at or below it (the next release carries it), and the `## table` section prints only with
`--table`. A new section goes at the end of its release's group, under one of those two forms.

## in 2.0.0 - the project-* skills and the diagnosers take grouped names

The `project-*` skills and the two failure diagnosers take grouped `alfred-*`
names. Update carries every pick, seat deny, `skillOverrides` value and selection line across and
prunes the old copies, printing one `renamed: <kind> <old> -> <new>` line each - report them. The
docs they write keep their paths (`<docs-path>/architecture/`, `code-style/`, `test-coverage/`,
`related-projects/`, `quality/`, `loops/`).

## in 2.1.0 - three more habits-* names; the plugin authoring skill leaves the catalog

Three more skills took `habits-*` names (the last skill rows of the table below); the plugin
authoring skill left the shipped catalog, and a retired copy git tracks in a project is kept and named, never pruned.

## in 2.1.6 - the rules drop baseline- for alfred-

The seven shipped rules and the generated ones lost their `baseline-` prefix for
`alfred-` (`baseline-git.md` -> `alfred-git.md`, `baseline-project-related-context.md` ->
`alfred-related-context.md`). Update prunes each old library copy (`rule pruned (retired
upstream)`), writes the new one, and MOVES each generated file with its content kept (`moved: rule ...`) -
their captures do not re-run by themselves. Report both kinds of line; a `!!` line means the old and the new
generated file both exist, and the old one is the user's to remove.

## in 2.2.0 - skills and diagnoser seats drop alfred-, the locked servers take it

The library skills and the two diagnoser seats drop the `alfred-` prefix and keep
their family (`/alfred-<family>-<name>` -> `/<family>-<name>`, the same for a seat; the table below gives each
old name its current one); the rules keep it. The three locked MCP servers take it (`navigation` -> `alfred-navigation`, `documentation` ->
`alfred-documentation`, `memory` -> `alfred-memory`): each plugin is installed under its new id before the old one
goes, and on the copy route each `.mcp.json` key is re-keyed with its memory database kept. Update carries every
pick, seat deny, `skillOverrides` value and instruction file across, prunes each old copy (`skill pruned (retired
upstream)`) - a copy edited since the stack wrote it is kept and named, the user's to merge - and prints one
`renamed:` line each. An optional item (a browser engine, a desktop server, mobile-control, an LSP, claude-hud) stays at the scope
it is installed at; only configure moves it. Report the `renamed:`, `pruned` and `!!` lines.

## in 2.4.0 - the generated rules take awareness names; the control servers are renamed

The generated rules take their awareness names - `alfred-project-architecture.md` ->
`alfred-architecture.md`, `alfred-project-related-context.md` -> `alfred-related-context.md`,
`alfred-project-agent-capabilities.md` -> `alfred-agent-awareness.md`, `alfred-project-run-book.md` ->
`alfred-project-awareness.md` - each MOVED with its content kept.
The desktop servers are `windows-control` and
`macos-control` (were `windows-desktop` / `macos-desktop`): update swaps the plugin with its on/off kept, re-spells
their tools in the generated rules, and `ALFRED_CODE_WINDOWS_CONTROL_EXCLUDE` is the gate key - the old
`ALFRED_CODE_WINDOWS_DESKTOP_EXCLUDE` is still read while the new one is unset, with a line saying to rename it.
Each browser server is `<engine>-control` (was `browser-<engine>`): update swaps the plugin with its on/off kept,
and the profile moves from `.alfred/browser/<engine>` to `.alfred/<engine>-control` at that server's next start,
unasked - `.alfred/browser` goes once its last engine has moved.

## in 2.5.0 - the code-quality loop, one .gitignore, auto-mode, the tools skip the data root

The code-quality loop is `/loop-quality code` (its row is in the table below): update
carries its pick and `skillOverrides` value, prunes the old copy and prints its `renamed: skill` line.
The architecture assessment is `<docs-path>/quality/ARCHITECTURE-ASSESSMENT.md`: update moves an existing
`quality/ASSESSMENT.md` there (`docs migration (architecture quality)`) and re-points a generated rule naming it.
`/loop-quality code` now works a code-quality assessment by tier, with the `loops/`
prompts as its rules; `/loop-quality code staged` is the stage-by-stage run a project may rely on.

**One `.gitignore`.** The data root's file carries every rule, the docs' included: update rewrites it and
removes the stack's own nested ones (`docs root: ... removed`, `gitignore: ... removed`) - the docs root's, `history/`'s,
the run book's and the project memory folder's - while each holds exactly the stack's text; a file the user edited is
kept and named, and serena's own `.alfred/serena/.gitignore` stays (serena writes it). A docs root outside the data root
keeps its own. Every install also writes the project's sensitive data, `.alfred/.sensitive-data`, when absent - one
comment line, no key (`sensitive data: ... written`); report the line.

**auto-mode.** `--auto-mode` as the first word after a `/task-*`, `/capture-*`, `/loop-*` or `/issue-*` command runs it unattended (each stop's Recommended
answer, nothing pushed, merged, deployed or sent out). `ALFRED_CODE_AUTO_COMPACT` (seeded `0`) chooses what a long session does at its
fresh-session trigger: `0` offers a fresh session as before, `1` compacts there instead - no fresh-session ask, and each
model's `modelSettings.<model>.autoCompactWindow` set in the project's own settings file, add-only (a top-level
`autoCompactWindow` the user set anywhere wins, and a model another settings file names is left alone). Configure
switches it; report the `autoCompactWindow per model` line when one prints.

**The project's tools skip the data root.** Prettier reads no nested `.gitignore`, so `prettier --check .`
walked `.alfred/` and the stack's copies in `.claude/`: every run now writes one marked block naming both (the data
root's path, and a folder the project's own lines already ignore left out) into `.prettierignore` - made where Prettier
is in use - and into an existing `.eslintignore`, `.stylelintignore` or `.markdownlintignore`. Report each
`tool ignores:` line; a block the user takes out stays out.

## after 2.5.0 - one awareness capture; --auto-mode is a flag

The three awareness captures are one, `/capture-awareness`, and their docs share one
domain, `<docs-path>/awareness/`: the run book moves there from `project-capabilities/PROJECT-CAPABILITIES.md` (or
`project-awareness/PROJECT-AWARENESS.md`) with its `watch.json` and branch versions, the section ids re-spelled; the
sibling doc from `related-projects/RELATED-PROJECTS.md` as `RELATED-PROJECTS-AWARENESS.md`; and the inventory rule's
body becomes `AGENTS-AWARENESS.md`. ONE generated rule, `alfred-awareness.md`, `@`-imports them, so every session
loads them at its start; it replaces `alfred-agent-awareness.md`, `alfred-project-awareness.md` and
`alfred-related-context.md`, each removed only while it still holds the capture's own text - one the user changed is
named and kept. Report the `docs migration (awareness)` and `awareness:` lines.

auto-mode starts with the flag `--auto-mode` as the first word after the command
(`/task-solve --auto-mode <the request>`); the bare `auto-mode` of 2.4.0-2.5.0 starts nothing now, and the run's
banner says so. `/capture-*` commands run in auto-mode too. Say both in the close - nothing on disk changes.

## in 2.8.0 - the folders move to state/, statistics/, work/ and quality/; /capture-preferences

Update moves an older project's folders onto the 2.8.0 layout, with no ask: `flow/` splits into
`<data root>/state/approvals/` and `state/sessions/`, `history/` goes to `state/history/`; `hook-blocks/`,
`tools-usage/`, `usage-report/` and `docs-log.jsonl` to `<data root>/statistics/` (machine-local, kept out of git);
`plans/`, `specs/`, `diagnoses/` and `cross-project-tasks/` - `related-context/`'s files with them - to
`<docs-path>/work/`; `test-coverage/` and `loops/` to `<docs-path>/quality/`; an empty `.branches/` goes. A tracked
doc moves as a git rename. Report every `layout:` line; each held shape leaves its own action (the close's LAYOUT
bullet): a file already at the new path is the live one, a kept `.branches/` holds live doc versions to prune first,
and raw session copies wait until the new folder is out of git.

The docs root is always `<data root>/docs`: `ALFRED_CODE_DOCS_PATH` is retired, and this update moves the stack's docs
from a root the stack wrote (or from the pre-2.0.0 `.claude/docs`) with no ask, then takes the key out of the settings.
A root the user set by hand is asked once, naming every folder that would move: they all move (recommended), or the
user marks the team's own, which stay. There is no keep - to put the docs elsewhere, change the data root. The project's own files there stay - report the `docs root: ... keeps` line; a `!!` docs-root line means nothing moved and names what
the user decides or clears first. The docs are no longer part of the data-move ask.

An approval belongs to its plan: the stamp is `<data root>/state/approvals/<plan id>/APPROVAL`, and a brief names its
plan on a `plan:` line, so two sessions on two plans no longer share one approval.

`/capture-preferences` is new and always shipped, so this update adopts it: it records the user's code, architecture
and git preferences under `<docs-path>/preferences/` and generates `alfred-preferences.md`, which carries them inline
into every session and every seat it dispatches, ahead of every other source. A hand-off to a sibling repo now prints
the task card's absolute path. Say each in the close.

The navigation server moves to serena-agent 2.1.0 and the memory server to mcp-memory-service 12.1.1; the memories
need no migration, and both start on the new pin at the next session. The `typescript-lsp` plugin's language server is
now a prerequisite `/alfred-code:init` offers - `typescript-language-server` with TypeScript 6, since TypeScript 7 ships
no `tsserver.js` - and `csharp-lsp`'s `csharp-ls` 0.28 needs the .NET 10 SDK. An empty `settings.json` is read as no
settings yet and written, never refused as bad JSON. Say the two plugin prerequisites in the close only where the
project picked that plugin.

## in 2.9.0 - the code style joins the preferences docs; a personal doc; the fresh-session trigger follows the model

Update moves the code style into the preferences docs, with no ask: `code-style/CODE-STYLE.md` becomes
`<docs-path>/preferences/PROJECT-CODE-PREFERENCES.md`, `CODE-PREFERENCES.md` becomes `PERSONAL-CODE-PREFERENCES.md`,
their section ids and `watch.json` entries are re-spelled, and `code-style/` goes once empty. The code-style capture is
`/capture-awareness project-code-style` now (the table below). The generated `project-code-style.md` goes when it holds the capture's text; one the user
wrote is kept and named. A doc already at the new path wins: the old one stays where it is, named, for the user to merge.
Report every `docs migration (preferences)`, `renamed:` and `!!` line.

`alfred-git.md` and the generated `alfred-preferences.md` give way to a shipped `alfred-preferences.md` that names each
preferences doc and when to read it, nothing inlined. The install seeds `GIT-PREFERENCES.md` from the former git rule,
its consent, scope, checkpoint and safety entries locked: a git doc the user already has keeps its entries and gains the
locked ones it lacks, and an edited locked entry is restored from the seed, the replaced text logged. Report the
`preferences:` line.

`/capture-preferences` also writes `PERSONAL-PREFERENCES.md` now - how the user wants the assistant to work. A new hook
pushes it into every main session's start, again after each compaction, and hands the other preferences docs over at an
actor's first edit and first git write. Under git versioning the two personal docs stay out of git. The hook takes effect
from the next session - name the restart.

The env switches fold into `ALFRED_CODE_HOOKS_OFF`: a `0` for `ALFRED_CODE_PUSH_GATE`, `ALFRED_CODE_DOCS_GATE` and the
like becomes a `<hook>:<part>` entry, a `1` is dropped, and `ALFRED_CODE_CONFIG_PROTECT` goes. A stack-seeded
`ALFRED_CODE_HISTORY` of 1 becomes 3 (the sessions read back; 0 is off, at most 10). The fresh-session trigger follows the
session model's capacity tier, and `ALFRED_CODE_CONTEXT_WINDOW_DEFAULT` is the trigger of a session with no tier (seeded
180000): the old 300000 seed moves, and where the three tiers are already 0 the DEFAULT is set to 0 too, so all four at 0
stays the off switch. Say the env changes in the close.

## after 2.9.0 - the git doc keeps only the crucial lines

The seeded `GIT-PREFERENCES.md` keeps only the crucial git lines, each locked: ask before any commit or push, run the
commit checkpoint first, never lose work (no discard or history rewrite without asking, `--force-with-lease` only), no AI
attribution, and never bypass a check (`--no-verify` and the like). Update removes each entry an earlier seed wrote and
this one dropped - the commit scope, branch names, pull request size and the commit message shape with its `Critical:`
line - while it is still as seeded, its id joining `Retired:`; it locks the attribution entry in place, moves the safety
entry to the new text and adds the bypass entry. An entry the user changed stays theirs, and a changed scope entry loses
its lock, named with `!!`. Report the `preferences:` lines; branch, pull request and commit-message rules are the user's
to add through `/capture-preferences`.

## after 2.9.0 - AGENTS.md lists no rules

The AGENTS.md template has no `## Rules` section now: every file in `.claude/rules/` loads itself, so the list only
repeated them in every session. Update refreshes a seed nobody filled from the new template. In a filled file the
AGENTS.md check names the old list as a `stack-rules` row, and the improve step offers its removal like any other
change, shown first - the project's own lines under that heading stay.

## after 2.9.0 - the instruction file can be CLAUDE.md

Init's install and `/alfred-code:configure` (step 12) now ask which name the project's instruction file carries -
AGENTS.md or CLAUDE.md - beside the place ask (root or `.claude/`). The seed, the fill, its check and each part's own
file follow the answer, and the stamp keeps it. A switch renames the root, `.claude/` and part files with `git mv`, since
Claude Code reads no AGENTS.md at all while a CLAUDE.md sits at or above the working directory. The first update asks
the name once, since an install from 2.9.0 or earlier never answered it - 'Rename to AGENTS.md' recommended where the
file is still `.claude/CLAUDE.md`, as before, and 'Keep CLAUDE.md' where a root CLAUDE.md sits, which no update renamed -
and CLAUDE.md is recorded unasked beside a CLAUDE.local.md, which keeps any AGENTS.md unread, while no name was answered.
An AGENTS.md answer there is never written over: the update asks to keep CLAUDE.md, or to keep the answer and rename
nothing. The old 'rename .claude/CLAUDE.md' ask and its `--rename-claude-md` flag are gone: the name ask does both.

## after 2.9.0 - the code and architecture preferences have no size cap

`PERSONAL-CODE-PREFERENCES.md` and `ARCHITECTURE-PREFERENCES.md` lose their shared 5,000-char cap: the first edit's hold
hands each entry over where its `Scope:` reaches, without its `Check:` line, and what does not fit one denial comes with
the retry; a seat that judges without an edit tool - a solution designer, a verifier, the code-quality analyzer, the
security auditor, the integration reviewer - is handed them at its start and what one room cannot hold with its first reads (a Read, a Grep, an LSP call, a symbol lookup or a shell `cat` / `grep` of a file); the architecture analyzer is handed the architecture doc alone, and only inside an architecture quality run, never the map capture's; a review run of the main session - `/review-code`, `/review-security`, Claude Code's built-in reviews when the user types one, a quality capture or loop - is handed the code docs first, typed or called; a run ends at the user's next typed message other than a go-on reply such as continue. A copied seat counts by the install stamp's record, so a project's own agent of the same name is handed nothing. `preferences.js lint` prints a `note:` line past 5,000 together instead of a problem, and fails only one entry
past 5,000. Nothing changes on disk; an entry cut earlier to fit can be written in full again through
`/capture-preferences`. The git doc keeps its 5,000 and the personal doc its 3,000. Since a `Scope:` glob now decides
which edits see an entry, every update names one that reaches no file in the project (`!! preferences: ... reaches no
file`) - report each; a typo is fixed through `/capture-preferences`, a glob for files still to come stays. `preferences.js reach`
shows what each entry's `Scope:` takes (a count, the file types, a few paths), so one aimed at the wrong existing folder
shows, `/capture-preferences` asks you to confirm each new glob's reach, and `lint` and every update name a `Check:` that measures files its `Scope:` does not reach (`!! preferences: ... Check: reaches N files its Scope: does not`) - report each; it is fixed through `/capture-preferences`.

## table - every renamed command, was -> now

The installer's `renamed:` lines name each rename this install carried; this table is the whole list, for a user
who asks about a name the log did not print.

| was | now |
|---|---|
| `/project-solve-task` | `/task-solve` |
| `/project-solve-cross-task` | `/task-solve-cross` |
| `/project-build-from-scratch` | `/task-build-from-scratch` |
| `/project-solution-design` | `/task-design` |
| `/project-implementer` | `/task-implement` |
| `/project-verify-plan` | `/task-verify-plan` |
| `/project-verify-code` | `/task-verify-code` |
| `/project-version-upgrade` | `/task-version-upgrade` |
| `/project-diagnose-failure` | `/issue-diagnoser` |
| `/project-ci-failure-signatures` | `/issue-signatures-ci` |
| `/project-runtime-failure-signatures` | `/issue-signatures-runtime` |
| `/project-architecture-analyzer` | `/capture-awareness architecture` |
| `/project-architecture-quality-analyzer` | `/capture-quality architecture-quality` |
| `/project-code-style-analyzer` | `/capture-awareness project-code-style` |
| `/project-test-coverage-analyzer` | `/capture-quality test-coverage-quality` |
| `/project-related-context` | `/capture-awareness` |
| `/project-agent-capabilities` | `/capture-awareness` |
| `/project-stack-usage-analyzer` | `/capture-usage-report` |
| `/project-first-look` | `/capture-first-look` |
| `/project-quality-loop` | `/loop-quality code-quality` |
| `/project-architecture-quality-loop` | `/loop-quality architecture-quality` |
| `/project-test-coverage-loop` | `/loop-quality test-coverage-quality` |
| `/project-commit-checkpoint` | `/habits-commit-checkpoint` |
| `/alfred-capture-claude-md` | `/habits-adjust-agents-md` |
| `/alfred-habits-adjust-claude-md` | `/habits-adjust-agents-md` |
| `/alfred-capture-stack-usage` | `/capture-usage-report` |
| `/create-ticket` | `/habits-create-ticket` |
| `/explain-code-tutor` | `/habits-explain-topic` |
| seat `ci-failure-diagnoser` | seat `issue-diagnoser-ci` |
| seat `runtime-failure-diagnoser` | seat `issue-diagnoser-runtime` |
| `/capture-agent-capabilities` | `/capture-awareness` |
| `/capture-project-capabilities` | `/capture-awareness` |
| `/alfred-capture-agent-capabilities` | `/capture-awareness` |
| `/alfred-capture-architecture` | `/capture-awareness architecture` |
| `/alfred-capture-architecture-quality` | `/capture-quality architecture-quality` |
| `/alfred-capture-code-quality` | `/capture-quality code-quality` |
| `/alfred-capture-code-style` | `/capture-awareness project-code-style` |
| `/capture-code-style` | `/capture-awareness project-code-style` |
| `/alfred-capture-first-look` | `/capture-first-look` |
| `/alfred-capture-project-capabilities` | `/capture-awareness` |
| `/alfred-capture-related-projects` | `/capture-awareness` |
| `/alfred-capture-test-coverage` | `/capture-quality test-coverage-quality` |
| `/alfred-capture-usage-report` | `/capture-usage-report` |
| `/alfred-habits-adjust-agents-md` | `/habits-adjust-agents-md` |
| `/alfred-habits-clarify` | `/habits-clarify` |
| `/alfred-habits-code-comments` | `/habits-code-comments` |
| `/alfred-habits-commit-checkpoint` | `/habits-commit-checkpoint` |
| `/alfred-habits-create-ticket` | `/habits-create-ticket` |
| `/alfred-habits-done-gate` | `/habits-done-gate` |
| `/alfred-habits-execution-strategy` | `/habits-execution-strategy` |
| `/alfred-habits-explain-code` | `/habits-explain-topic` |
| `/alfred-habits-plan-writing` | `/habits-plan-writing` |
| `/alfred-habits-root-cause` | `/habits-root-cause` |
| `/alfred-habits-test-first` | `/habits-test-first` |
| `/alfred-issue-diagnoser` | `/issue-diagnoser` |
| `/alfred-issue-signatures-ci` | `/issue-signatures-ci` |
| `/alfred-issue-signatures-runtime` | `/issue-signatures-runtime` |
| `/alfred-loop-architecture-quality` | `/loop-quality architecture-quality` |
| `/alfred-loop-quality` | `/loop-quality code-quality` |
| `/alfred-loop-test-coverage` | `/loop-quality test-coverage-quality` |
| `/alfred-task-build-from-scratch` | `/task-build-from-scratch` |
| `/alfred-task-design` | `/task-design` |
| `/alfred-task-implement` | `/task-implement` |
| `/alfred-task-solve` | `/task-solve` |
| `/alfred-task-solve-cross` | `/task-solve-cross` |
| `/alfred-task-verify-code` | `/task-verify-code` |
| `/alfred-task-verify-plan` | `/task-verify-plan` |
| `/alfred-task-version-upgrade` | `/task-version-upgrade` |
| `/capture-agent-awareness` | `/capture-awareness` |
| `/capture-project-awareness` | `/capture-awareness` |
| `/capture-related-projects` | `/capture-awareness` |
| seat `alfred-issue-diagnoser-ci` | seat `issue-diagnoser-ci` |
| seat `alfred-issue-diagnoser-runtime` | seat `issue-diagnoser-runtime` |
| `/habits-explain-code` | `/habits-explain-topic` |
| `/task-auto` | `/mode-auto-run` |
| `/habits-output-scorer` | `/mode-output-scoring` |
| `/mode-output-scorer` | `/mode-output-scoring` |
| seat `output-scorer` | seat `output-scoring` |

## after 2.9.0 - the stack's own code and security reviews

Two skills join the always-installed set: `/review-code` (a change set, branch, PR or path - eight passes, a refute
pass, one ranked table) and `/review-security` (the project's own helpers first, a taint trace, confidence bands - 8-10
a finding, 5-7 a lead - and a refute pass against its not-a-finding list). The commit checkpoint runs them -
`task-verify-code` for a planned build, else `review-code`; `review-security` is its security half, the verdict the
receipt's `security:` line - and the commit guard counts both as the review. The model's call to Claude Code's built-in
`code-review` / `security-review` is denied with a pointer to ours once this update has copied them (until then, or with
ours switched off in `skillOverrides`, the built-in still runs); a project skill of that name passes, and
`guard-fresh-session-start:builtin-review` in `ALFRED_CODE_HOOKS_OFF` switches the denial off. Typing a built-in review
yourself still works. A commit receipt whose `VERIFIED` line names a review now needs a run of that review in the
session that reached its result line - `Findings:` (a loop's `Outcome:`), in the answer or in the report of an agent it
dispatched - so a launched, refused or abandoned review, or another skill's load, no longer passes for one, and the
tool-usage log is no evidence. A commit `VERIFIED` line that names no review needs some review of the code in the
session (a review skill or a verifier or reviewer agent), unless the review is `carried:` or you waived it - a
formatting-only sweep above the trivial bar included, since spacing inside a string or between two shell words is code.
That review must have started after the last edit to every committed file: a fix made after it gets a short
`review-code` over the fixed files first. A file rewritten since with its bytes unchanged (a stash and pop) still
passes: the review records what each changed file held when it started, and a staged copy must match it too - a
formatter's spacing is a change. A review pointed at files or folders covers those alone, and a verifier or reviewer
agent covers what its brief names - `git diff HEAD` in the brief for the whole change; the rest still need a review that
read them. An agent counts once it has reported - one still running, or in the background, does not.

## after 2.9.0 - explain any topic

The code explainer is `habits-explain-topic` now (the rename table above names its old name). A depth ask still
fires it - 'teach me', 'ELI5', 'in detail', 'step by step', 'walk me through', and 'teach me' and 'ELI5' now lift the
answer budget too; a bare 'explain X' or 'what is X' stays a short answer. This project's code keeps the real-file walkthrough; any other topic gets a layered
answer - the short answer, an analogy and where it breaks, steps, a worked example, the common mix-ups, a recap,
check-yourself questions and a glossary - and, when the topic has a shape, one offline HTML diagram under
`<docs root>/tutorial/`. Update carries a pick and a `skillOverrides` key to the new name and prunes the old copy.

## after 2.9.0 - skill writing leaves the stack

The skill-writing habit and its `skill-authoring.md` rule no longer ship: they serve authoring the stack itself, which
happens in its own repo, and a project that writes skills of its own keeps nothing from them but the cost of a listed
description. Update prunes both copies as retired upstream; a copy edited since the stack wrote it stays
and is named, to merge what you need and remove by hand. Report those lines.

## after 2.9.0 - uninstall asks before deleting the instruction file

`/alfred-code:uninstall` asks before it deletes the AGENTS.md or CLAUDE.md the stack seeded, and only while that file is
still exactly as the stack wrote it - an edited one is kept unasked, as before. 'Delete it' is recommended, since an
unedited seed only describes the tools the uninstall removes. Run without the command, the installer keeps it and names
`--instructions-seed remove`. Nothing changes for an update.

## after 2.10.0 - the tools start line, /capture-preferences tools and its refresh

Every session and seat start carries a tool order now: for each job (navigation, library docs, memory, the browser) the
tools to use first, from the stack's defaults or from `preferences/TOOLS-PREFERENCES.md` once `/capture-preferences tools`
ranks them. The defaults are `LSP` and `Grep` for navigation and `WebFetch` for library docs, with a known server type
ranked first where this machine registers one (serena, context7, memory-service - the record's add-back lines below
register each); a type it does not register is left out unnamed. An update from v2.10.0 writes no doc and takes no
inventory, so the order is the stack's defaults until the capture runs.
Every update after a capture refreshes its inventory (`<data root>/state/tools-inventory.json`): a known type at its pin
is re-read from the table and never started, a registration whose launch changed is listed again
(at most a minute), and one that is gone leaves. Report every `tools:` and `!! tools:` line; a `!!` line names a server
that could not be re-listed or a ranked tool that is gone, and `/capture-preferences tools` settles both.

## after 2.10.0 - the stack ships no MCP server

No skill, seat, rule or hook depends on an MCP server now. The session-start tool order's defaults are the `LSP` tool
and a scoped grep for navigation and the vendor's own page (`WebFetch`) for library docs; the seats' handoff notes
are files under `<data root>/state/handoff/`, and lessons go into Claude Code's own memory.
The first update onto 2.10.1 or later takes out what an earlier release's servers left - their plugins at this run's scope, the stack's registrations, the memory tool denies, `alfred-memory.md` and the memory
hook - and prints ONE `mcp servers:` block: what it removed, where each server is recorded as it shipped
(`stack/mcp/original-mcps.json`), and one `add it back:` line per server, which registers the upstream server under its
original name. A registration changed since the stack wrote it is the user's and stays (`mcp <name>: kept`). The
servers' data stays where it was (the `mcp data:` line) - the stack no longer reads it, but a server added back does,
and so may another project still on an older release. Where the stack had switched Claude Code's own memory off, the
update switches it back on; a switch-off the user set stays. Report the block verbatim, and put the add-back lines on
the card as the user's to run - only when they want that server again.

## after 2.10.1 - grade before release: the output scorer

A designer's plan file, a diagnoser's root-cause verdict and an inline plan can be graded by a fresh, read-only
`output-scoring` seat before they are released (the `mode-output-scoring` skill, always installed). It was seeded OFF
until 3.6.0 (the section after 3.6.0 says what changed): `ALFRED_CODE_SCORER=1` turns it on, `ALFRED_CODE_SCORER_LEVEL` sets the pass mark (60-100, default 80),
`ALFRED_CODE_SCORER_ROUNDS` the grades per attempt (1-10, default 3) and `ALFRED_CODE_SCORER_OUTPUTS` narrows the three
outputs (a csv; list all three names to grade every output). `--mode-output-scorer-on` / `--mode-output-scorer-off` right after a flow command switch it for the session (the modes section below). A typed
stack - `/habits-explain-topic /mode-output-scoring <request>` - grades that one request's output even while it is off,
an explainer answer, a ticket, an upgrade plan or a pick included. An output that cannot reach the level is withheld and
the user decides: answer the open decisions, accept it marked, one more revision, or keep it withheld.
`guard-answer:scorer` or `guard-stop-contract:scorer` in `ALFRED_CODE_HOOKS_OFF` switches the whole scorer off. Update
seeds the four keys absent-only, so a value the project set stays; report the seeded lines.

## after 2.10.1 - .sensitive-data becomes .secrets

The project's secrets file is `<data root>/.secrets` now (`.alfred/.secrets` by default); `.sensitive-data` was its
name. Every 2.x release reads both, `.secrets` first, and the shipped deny carries `Read(.secrets)` beside
`Read(.sensitive-data)`. The rename takes two updates, so a session opened before it never loses the file mid-run: the
first update beside an old file records `secrets: dual` in the stamp, writes no `.secrets` and prints
`sensitive: .sensitive-data becomes .secrets at the next update` - only once the core plugin reads back at this release
or later (or the hooks are copies), else it prints `sensitive: .sensitive-data stays - the core plugin reads back at
<version>, ...` and records nothing, since an older guard knows only the old name; the next update, from another session, renames the
file (its bytes unchanged), re-points the run book's path and prints `sensitive: renamed .sensitive-data -> .secrets -
restart any session opened before this update`. Report that line and tell the user to restart those sessions. An `!!`
line - both files present, `.secrets` not a file, or a `.secrets` git would not ignore - keeps the old file: report it,
since the next update tries again only once the user has merged the two and deleted the old one, cleared the path or
ignored it. A project's own `.secrets` outside the data root is not touched. There is no way back by downgrading: an
older release reads only `.sensitive-data`, so a renamed file would sit unguarded under it - the way back is a forward
fix in a later release.
The guard judges the store behind a computed prefix too - a print through `"$(pwd)/..."` or `"$(git rev-parse
--show-toplevel)/..."` is masked like the literal path's, `$R/...` and a script's own string are refused - and a `find`
that hands it to a reader, and its name or the data root in any letter case; a refusal there is the guard working - the
command that needs the values runs through `--with-sensitive`. `cat "$(pwd)/.env"` is the dotenv it names, masked too.

## after 2.10.1 - capture-first-look leaves the stack

The provisional-map skill no longer ships: `/alfred-code:init` runs the architecture capture, which writes the real
map, and the scan behind the old skill stays - `node <stack>/scripts/scan-evidence.js --orientation --root .` prints
the same provisional `ORIENTATION.md` for a project with no capture yet. Update prunes an unchanged copy as retired
upstream; a copy edited since the stack wrote it stays and is named with `!!`, to merge what you need and remove by
hand. Report those lines.

## after 2.10.1 - a drafted ticket is also a file

`habits-create-ticket` also writes each ticket to `<docs root>/tickets/<slug>.md` (`.alfred/docs/tickets/` by default) -
the title, `Type:`, `Created:`, `Status: draft` (`filed <ID or URL>` once filed through the connector) and the
Description - and names the file on a `Saved:` line below the chat block. `tickets/` is a stack docs folder: it moves
with the data root, and in a hand-set docs root a team's own `tickets/` is named among the moves and stays only with
`--docs-root-leave tickets`. Update refreshes the skill copy; nothing else to report.

## after 2.10.1 - the explainer gains a child level and saves every walkthrough

`habits-explain-topic` has a child level now ('like I'm six': a short story in sentences of about 8-10 words, an
everyday name before every technical word). Every run saves two files under `<docs root>/explanations/`:
`<topic-slug>.<level>.md`, the walkthrough as sent, and `<topic-slug>.<level>.html`, an offline page with the
steps, the diagram when the topic has a shape and Check yourself as questions to click - no script, nothing loaded.
Update moves an older `<docs root>/tutorial/` there (a `layout:` line); a file already at its path under
`explanations/` stays where it was and is named. Report the layout line.

## after 2.10.1 - designers read the recorded weaknesses, and a design load is handed the preferences

A plan card's `traps:` names each recorded weakness in the files its slice touches (the assessment entry's title and
`path:line`), so the implementer meets it without reading the assessments. `task-design` orients on the related-projects
awareness doc for a sibling-repo seam, the ten designer seats name all four doc families, and a greenfield design
reads `PERSONAL-CODE-PREFERENCES.md` and `ARCHITECTURE-PREFERENCES.md` before drawing its options. A design run loaded
in the chat (`task-design`, `issue-diagnoser`, `task-build-from-scratch`) is handed the code preferences beside the
skill's text - nothing is held or asked. Update refreshes the skill copies; the core brings the seats and the hook.
Nothing to report.

## after 2.10.1 - the usage report grades the stack's claims

`capture-usage-report`'s skeleton gains a machine-written `## Conformance - expected vs observed` section: each claim
the stack makes (`meta/conformance.json` - navigation, scoring, preferences, awareness, questions, answers, flow,
decisions) and every graded skill step, counted applied, held, violated or not visible over the session, with the
transcript locators of each violation. The batch copies each session's history record, scorer folder and block ledger
into its bundle's `data/` and points the analyzer at the copy (`--data-root`), so a state claim still reads after the
scorer folder is swept; a session with none of the three prints those claims `not visible`, never held. The verdict
cites the rows and never recounts them. A `--from` / `--to` report grades the same window and says so in the section's
note, and task-solve's design steps are graded only for a run that stated `Size: standard`. Update refreshes the skill
copy; nothing else to report.

## after 2.10.1 - modes: four flags that last the session

Auto-run and the output scorer are modes now, each switched by a flag right after a `/task-*`, `/capture-*`,
`/loop-*`, `/issue-*` or `/mode-*` command, before the request: `--mode-auto-run-on`, `--mode-auto-run-off`,
`--mode-output-scorer-on` and `--mode-output-scorer-off`. `--auto-mode` is now `--mode-auto-run-on`. A mode once on
stays on for the rest of the session - every later typed flow command runs unattended too - until its `-off` flag; a
new session starts with both off. The old flag switches nothing: typed, it gets a one-line pointer to the new one and
that run is attended, so a flow skill copied before this update never runs unattended by it. `/mode-auto-run <request>`
turns auto-run on and runs the request start to finish; `/mode-auto-run --mode-auto-run-off` switches it off and runs
nothing. While a mode is on, each prompt shows `Modes ON: ...`. Update refreshes the flow skill copies; nothing else
to report.

## in 3.0.0 - the stack's values move to .variables; the workspace is on, with a role

Update together: every teammate on a project moves to 3.0.0 in the same sitting. The stack's values - every catalog key
but `ALFRED_CODE_DATA_PATH` and the guard key `ALFRED_CODE_HOOKS_OFF`, `ALFRED_CODE_SCORER_LEVEL`,
`ALFRED_CODE_DOCS_VERSIONING` and `ALFRED_CODE_MAXIMUM_RUN_AGENTS` among them - leave the settings `env` for
`<data root>/.variables`, and 2.12.0 or older reads none of them: a teammate who has not updated runs on the stack's
defaults until they do. The way back, for anyone who must stay on 2.12.0 a while, is the values copied into their
settings.json by hand.

The update moves each key out of `settings.json` into `.variables`, one `.variables env:` line per key, and keeps
`ALFRED_CODE_HOOKS_OFF` and `ALFRED_CODE_DATA_PATH` where they were. At project and user scope git tracks the file
(the data root's `.gitignore` gains `!/.variables`) - commit it with the update; at local scope it stays out of git,
and a key typed into `settings.local.json` still wins over it. Configure and validate write values through
`scripts/variables.js set`, and status shows each value with the file it came from.

The workspace is on by default: `ALFRED_CODE_WORKSPACE` unset now reads on, and only `0` turns it off. Each project
has a role - standalone, a root that projects below can join, or a child of the installed folder above - asked at
init, offered in configure's Environment area, and asked by an update only when the installed folders around the
project change. A child holds no copies of its parent's values or local MCP servers any more: the hooks read the
values through the chain, and the update prints one `mcp <name>:` line per parent's local-scope server the child
cannot see; a copy an earlier release made stays as your own registration. A parent's uninstall writes every value
each child read from it into the child's own `.variables` first, so nothing a child reads changes.

A project 2.12.0's init installed below an installed folder was registered as its child then (its `.alfred/workspace`
names a `parent`), and the switch kept the link idle. From 3.0.0 it is a live child with no new ask: every value it
held stays its own, the chain fills only the keys it never set, and each update brings the parent's later set changes.
To keep such a project apart, take configure's 'Leave and become standalone' (it keeps every value), or set
`ALFRED_CODE_WORKSPACE=0` with `scripts/variables.js set` in that project.

A child now reads what sits above it, read-only. Each session start names the workspace root's docs (`Workspace root
docs (read-only):`, the folders and their areas) and pushes the root's memory index (`Workspace root memory
(read-only):`, its first 60 lines inside the start's budget); a preference doc the child does not have is read from
the root's preferences folder after its own. The update adds the root's docs folder to the child's
`settings.local.json` `permissions.additionalDirectories` and an Edit deny over it and over every member's memory
folder, and the write guard refuses a write into a member's memory. `ignore docs root` or `ignore memory root` in the
child's workspace file takes either out; status prints the child's `docs:` and `memory:` lines.

A memory folder you choose with `autoMemoryDirectory` outside the account folder is now writable by the write guard -
when your account `settings.json` or the managed settings name it. The same setting in a project's `settings.json` or
`settings.local.json` opens nothing, since a repo can commit either file to name any folder: set a per-project folder in
the account settings or in `ALFRED_CODE_ALLOW_WRITE_OUTSIDE`, or memory saves there still stop at the guard's ask.

## after 3.0.0 - the memory folder in an untracked settings.local.json

The write guard now also opens the `autoMemoryDirectory` named in the `.claude/settings.local.json` Claude Code reads
for the project - the repository root's, the main checkout's in a linked worktree, the project folder's on Windows -
when that file is your own: git does not track it and `.claude` is a real folder, not a link or a nested repository.
A tracked or staged file, a sub-folder's own file, a project outside any git repository and the project's
`settings.json` still open nothing; the managed settings still outrank the local file, and a folder holding the
project or the home folder opens nothing.

## after 3.0.0 - the output scorer revises from its best round

When a revised draft scores lower than an earlier round and the scorer asks for one more revision, its `revise` line
now names the best round's draft and that round's findings to revise from, so the lower draft is not built on.

## after 3.1.0 - update asks whether the projects joined below update too

With projects joined below this one, `/alfred-code:update` now asks once whether they update too (recommended, as
before) or only this project. Where a child has questions of its own, the same question carries them. 'No, only this
project' changes nothing in the folders below: the close lists each one as `held`, and `/alfred-code:update` here
again, answering yes, updates them. Where the core plugin is installed for your whole account, it still moves for every
project, so a held one runs the new hooks and agents beside its older skill and rule copies - and may say its copies
are older than the stack - until it is updated. An unattended run updates them, as before.

## after 3.1.0 - the output scorer meets an unasked guard with a Decision

When a graded designer plan's finding would add a guard or rule the request did not ask for, the revision now keeps
today's behaviour as a Decision and puts the guard on one `## Optional` line, marked Recommended or Not worth it - a
card only when you asked for it or the request cannot be met safely without it.

## after 3.2.0 - a held child keeps its folder, not an account-wide core

'No, only this project' changes nothing in the folders below, but the core plugin moves wherever it is installed: where
it is installed for your whole account, a held project runs the new hooks and agents beside its older skill and rule
copies, and may say its copies are older than the stack, until `/alfred-code:update` runs there. The close now lists a
held child whose folder no longer holds an install as `gone-kept`, apart from the held count.

## after 3.2.1 - the three quality captures become capture-quality

The architecture assessment, the code assessment and the coverage capture are now the three parts of ONE skill,
`capture-quality`, and the coverage loop takes the `-quality` ending. Update carries every pick, `skillOverrides` value
and selection line across and prunes the old copies, one `renamed:` line each - report them.

| Before | Now |
|---|---|
| `/capture-architecture-quality` | `/capture-quality architecture-quality` |
| `/capture-code-quality` | `/capture-quality code-quality` |
| `/capture-test-coverage` | `/capture-quality test-coverage-quality` |
| `/loop-test-coverage` | `/loop-quality test-coverage-quality` |

A part runs by its topic word: `/capture-quality architecture-quality`, `/capture-quality code-quality` and
`/capture-quality test-coverage-quality` (`architecture`, `code` and `coverage` work too). `/capture-quality` alone runs
all three behind one question per part. A `skillOverrides` value is carried only when every part's old names agree;
otherwise update names each one it left, and you set `capture-quality` yourself. Update never writes your account's
`~/.claude/settings.json`: an override there under an old name stops matching anything, so re-key it to
`capture-quality` or `loop-quality` by hand.

The coverage doc moves with it: `quality/test-coverage/COVERAGE.md` (and a `test-coverage/` folder an older install kept)
becomes `quality/COVERAGE-QUALITY.md`, its `raw/` results `quality/coverage-raw/`, one `layout:` line each; a file of your
own in that folder stays where it is, named.

## after 3.2.1 - session-inspector status files

Each session now keeps `.claude/session-inspector/status/<session id>.json` under its working directory - what the stack
does at a full context (a fresh session, a compaction or nothing), the model and its window, the trigger, auto-run, the
scorer and a prompt that resumes the open plan - for the session-inspector mod to read. A file past 7 days is pruned at
the next session start. The folder is kept out of git by an anchored line under `# alfred-code: session-inspector status
files` in the repository's `info/exclude`, never a `.gitignore`. `ALFRED_CODE_HOOKS_OFF=history-session` stops it
together with history. To remove it by hand, delete the `.claude/session-inspector/` folders, the
`# alfred-code: session-inspector status files` lines (and the line under each) in `info/exclude`, and
`<data root>/state/sessions/status-folders.json`.

## after 3.3.0 - the status file says compact under auto-run

A session's status file (`.claude/session-inspector/status/<session id>.json`) now reads `fullContext: "compact"`
while auto-run is on or nobody is at the terminal (`ALFRED_CODE_UNATTENDED=1`, print mode, a hand-written `AUTO`
stamp) - no fresh session is offered there, the session compacts. A file 3.3.0 wrote in such a session said
`fresh-session` (or `off`); the session's next Stop rewrites it. Nothing to do by hand.

## after 3.4.0 - an idle compaction no longer lowers the fresh-session trigger

Claude Code compacts an idle session on its own about an hour after the last reply, before the prompt cache expires.
That compaction is no full context, so the stack no longer counts it as one: it never lowers the fresh-session trigger
nor the status file's `resumeAt`, offers no fresh session after it, and says 'compacted while idle' to the model. A
compaction after a 50-minute gap waits for its transcript to say which kind it was (about 30 seconds), and the first
reads after the update check each point an older release recorded in the last 30 days against its transcript: an idle
one is dropped, a true one kept, and one whose transcript is gone dropped too. Nothing to do by hand.

## after 3.4.1 - one awareness capture

The code-style capture and the architecture capture are now parts of `capture-awareness`, beside its project,
related-projects and agents parts. Update carries every pick, `skillOverrides` value and selection line across and
prunes the old copies, one `renamed:` line each - report them.

| Before | Now |
|---|---|
| `/capture-project-code-style` | `/capture-awareness project-code-style` |
| `/capture-architecture` | `/capture-awareness architecture` |

A part runs by its topic word: `/capture-awareness project-code-style` (or `code-style`) and `/capture-awareness
architecture` (a target path may follow); `project`, `related-projects` (or `related`) and `agents` pick the other
three. `/capture-awareness` alone runs the chain of all five parts behind one ask. The skill is model-invocable now:
a request in words loads the part it names. Update never writes your account's `~/.claude/settings.json`: an override there
under an old name stops matching anything, and `capture-awareness` has no per-part switch - setting it `off` switches
all five parts off, so drop the old key rather than re-key it unless that is what you want.

The architecture docs move into the awareness domain, one `layout:` line for the move:

| Before (under `<docs-path>/`) | Now |
|---|---|
| `architecture/ARCHITECTURE.md` | `awareness/ARCHITECTURE-AWARENESS.md` |
| `architecture/ORIENTATION.md` | `awareness/ARCHITECTURE-ORIENTATION-AWARENESS.md` |
| `architecture/BRANCH-DELTA.md`, `references/`, `history/` | the same names under `awareness/` |
| `architecture/watch.json` | merged into `awareness/watch.json`, each entry's kind prefixed `architecture: ` |
| `awareness/PROJECT-AWARENESS.md` (the run book) | `awareness/RUN-AND-DEBUG-AWARENESS.md` |

The run book split: it keeps how to build, start, reach, log into and hand-check the app, and two new docs take the
rest - `PROJECT-INFO-AWARENESS.md` (what the project is, its stack, where it runs) and `RESOURCES-AWARENESS.md` (the
issue tracker, the wiki, the error monitor, the git host and CI). Only `/capture-awareness project` writes them, so the
update names it as a next step; it also creates `USER-AWARENESS.md` once, a free-form file of your own that no run
rewrites. `alfred-awareness.md` imports each doc and points at the map in one line; the 3.3.0 marker rule
`alfred-architecture.md` goes, unless you edited it (then it stays, named). Every section ref the stack wrote follows
the new keys (`ARCHITECTURE#modules` becomes `ARCHITECTURE-AWARENESS#modules`, `PROJECT-AWARENESS#build`
`RUN-AND-DEBUG-AWARENESS#build`) - the docs, their `watch.json`, the generated rules and the branch versions under
`.branches/`. A file of your own (AGENTS.md, CLAUDE.md, a plan, `USER-AWARENESS.md`) is never rewritten: each line is
named with `!!`, and `node "$TMP/repo/scripts/update-preflight.js" --respell --root .` shows the change, `--apply`
writes it. A sibling's `first_read:` line in `RELATED-PROJECTS-AWARENESS.md` is a path in that repo and stays as it is.

A move that clashes (a file at both homes) keeps both and names each; a move that stops part way says which step,
and the next update finishes it. To finish one by hand: move each file left in `architecture/` to its new name above,
add its `watch.json` entries to `awareness/watch.json` with the `architecture: ` prefix, respell its refs, then remove
`architecture/`. To go back to an older release: move the files back to their old names under `architecture/`, move the
`architecture: ` entries out of `awareness/watch.json` into `architecture/watch.json`, rename
`RUN-AND-DEBUG-AWARENESS.md` back to `PROJECT-AWARENESS.md`, respell the keys back, and run that release's
architecture capture to write its marker rule again - which restores the orientation doc at session start and the
known-ceilings register.

## after 3.5.0 - old map refs a branch brings back, and session-inspector in the catalog

A branch cut before the architecture move and merged after it brings the old map refs back with no `architecture/`
left. Every update now re-spells them in the stack's own docs (`architecture/ARCHITECTURE#x`, `ARCHITECTURE#x`,
`ORIENTATION#x`, `architecture/references/<file>#x`) and names each line of a file of your own with `!!`, on every update
while it stands. A ref that a file of that name answers stays as written - one beside the doc, at the project or docs
root, in a docs-root folder, or anywhere else in the project (`docs/ARCHITECTURE.md`, named in the stack's docs) - and so
does a `references/` ref that a project folder of that name answers. A kept 3.3.0 marker rule `alfred-architecture.md`
keeps its text (3.5.0 rewrote its description), and uninstall removes it in either spelling. The architecture
`watch.json`'s move and removal are staged in git like the doc moves, so no unstaged delete is left. An old
`skillOverrides` key with no key after the merge now says which value `capture-awareness` takes. Nothing to do by hand.

The catalog also lists `session-inspector`, a standalone mod from `envoydev/alfred-mods` pinned to its release. The
stack never installs, updates or removes it; install it from one marketplace only.

## after 3.5.1 - the 2026-10-30 audit: the guards close their gaps, receipts need your answer

The guards read more of what a command really does. The rm guard expands globs and variables (`rm -rf "$H"` after
`H=$HOME`, `rm -rf /tmp/*` when it holds the project). The cross-project guard sees the other write verbs (`curl -o`,
`wget -O`, `tar -C`, `unzip -d`, `dd of=`, `patch`, `git apply`, `git clone`, PowerShell's `[IO.File]` calls), and the
secret guard reads a script file a command runs, a backslash the shell drops (`cat .e\nv`) and a shell string carried
in a variable. A session transcript is no longer a write target from inside a session.

An approval receipt now opens a gate only after you answered the guard's ask with its allow option. `DISCARD-ALLOW` and
`CROSS-WRITE-ALLOW` also need a `session:` line naming the session, and
each denial prints the exact lines. A receipt left from an older release does not open anything: the next denial asks
again. Under auto-run a guard's security ask always takes its safe option and lists the act for you in the close.
Nothing to do by hand.

## after 3.6.0 - the output scorer is on, for designer plans only

The output scorer is now on by default: `ALFRED_CODE_SCORER=1` and `ALFRED_CODE_SCORER_OUTPUTS=designer-plan`, so a
designer's plan file is graded before it is released, a root-cause verdict and an inline plan are not. Where a plan
file was written, scored plans won 14 of 15 pairs; inline plans lost 3 of 3. This update moves the stack's own old
seeds - `0` and the empty list - to the new ones and prints `reset to 1 (the old stack seed 0)` and `reset to
designer-plan (the old stack seed empty)`; a value you set yourself stays, and so does a `0` or an empty list the stamp
does not record as the stack's. An empty list now reads as unset, plan files only: list all three names
(`designer-plan,root-cause,inline-plan`) to grade every output. To keep it off, set `ALFRED_CODE_SCORER=0` in
`/alfred-code:configure`'s environment area.

## after 3.6.0 - init offers Claude Code's auto-update for the stack's marketplace

`/alfred-code:init` now asks once per account whether Claude Code may update the stack's marketplace by itself: a yes
writes `autoUpdate: true` on its entry in your account's `settings.json`, a no writes `false` so no project asks
again. An install already initialised is not asked by this update: turn it on under `/plugin` > Marketplaces > the
stack's marketplace > Enable auto-update. `/alfred-code:update` still moves this project's own copies.

## after 3.6.0 - a guard is switched off only with your answer, and a path you type opens writes

A settings write that switches a protective guard off - `ALFRED_CODE_HOOKS_OFF` naming one, or `disableAllHooks` -
now asks first, whatever route it takes: an edit, a shell redirect, or a copy, move, link or extract that lands a
settings file. Content the guard cannot read before it lands asks too. With the plugin installed, a settings entry
that wires a hand-copied twin of a stack guard also asks.

An absolute path you type in your own message opens writes to it for the session: a file opens that file, a folder
what is under it. A folder that holds the project opens nothing. In the discard guard's ask, picking the revert now
counts as the allow.

`/alfred-code:status` and update flag `claude-hud` below 0.15.0. The stop contract still holds a close that reports a
step done and leaves the next one pending as a statement; a model-judged version of that check is built but held.
Nothing to do by hand.

## after 3.7.0 - the done check holds fewer finished closes, and the plugins' own code asks first

The stop check for a close that reports a step done and leaves the next one pending was retuned on a labelled set of
real closes. It now passes a close that only records what was decided, a wait on work still running or an item you
chose to leave, and still holds one that leaves a step owed and unasked. A close in another language is judged only by
its English labels (`Result:`, `Left for you:`, `Not run:`) and its shape.

A change that would write into the installed plugins' code (`~/.claude/plugins`, outside its `data/` folder) now asks
first in every project, set up or not; a plugin working in its own folder passes. Switching the core plugin off -
through `enabledPlugins`, a removed settings file that enables it, or the `claude plugin` command - asks too.

`/alfred-code:init` now finds a stack installed from a local folder when it offers marketplace auto-update. Nothing to
do by hand.

## after 3.7.1 - Claude's memory can live in the docs, and the commit checkpoint's receipt counts

A project can keep Claude Code's own memory in its docs root's `memory/` folder, beside the docs and committed with
them where the docs are: init's memory question recommends it for a project still on the default, and configure's
Environment area switches it either way. The switch writes `autoMemoryDirectory` into `.claude/settings.local.json`
(taken back on a switch away), offers to copy the memory already kept, and under git docs versioning lets `MEMORY.md` merge by union, so
lessons added on two branches merge clean; each session start says so when docs memory is chosen but not in effect.

A commit through the checkpoint is no longer refused when the reviews' reports stayed out of the reply: the receipt,
written with the checkpoint's `receipt.js` in its own call after the reviews - its output shown, no seat the reviews
sent still running - carries their findings and counts as their result line.

Skills and rules carry the trims a billed round measured not worse: task-solve's approve ask offers 'Resume in a fresh
session' where the session is past its fresh-session trigger, and stops on an empty request; a diagnosed plan's close
carries its Execution line; a commit's VERIFIED line says what ran on what; a background wait says when it should
finish; a correction you give goes to the preferences doc; and a new branch follows the repo's own branch names. A
skill's approval stamp path reads `${CLAUDE_PROJECT_DIR}` in every installed copy, and the installer and the usage
scripts follow a plugins root moved with `CLAUDE_CODE_PLUGIN_CACHE_DIR`.

Under auto-run, an ask that recommends a billed run waits for you, and a hand-written AUTO waiver ends at the off flag
or once a plan completes after it. The guards close the gaps the 2026-11-03 batch review named (the secret guard's
cwd-built paths, a redirected group read as a copy, per-session commit receipts, a forge publish chained behind a push).
Nothing to do by hand.

## after 3.7.1 - session-inspector and preferred-tools follow their own main branch

The catalog's `session-inspector` entry now follows `envoydev/alfred-mods` on its `main` branch instead of a pinned
release, and its `preferred-tools` entry follows `envoydev/preferred-tools` on its `main` branch instead of a pinned
commit. A release of either reaches you on your next plugin update with no stack release in between. The stack still
never installs, updates or removes either. Nothing to do by hand.

## after 3.9.0 - session-inspector is now alfred-mods

The mod from `envoydev/alfred-mods` is now the plugin `alfred-mods` (0.5.0), following that repo's `main` branch. Since
3.9.2 the catalog no longer lists `session-inspector`, so an install still on it stops loading without a warning. To
move, at the scope it was installed: `claude plugin uninstall session-inspector@envoydev`, then
`claude plugin install alfred-mods@envoydev`. Its project files stay under
`.claude/session-inspector/`, where the stack still writes the status file. The stack never installs, updates or
removes the mod.

## after 3.9.1 - the catalog no longer lists session-inspector

`session-inspector`, the mod's old name, left the catalog: Discover shows only `alfred-mods`. An install still on the
old id stops loading without a warning (`claude plugin list --json` shows the error). Move it as the note above says:
`claude plugin uninstall session-inspector@envoydev`, then `claude plugin install alfred-mods@envoydev`.

## after 3.10.0 - guard checks that never fired are gone

Checks that fired once or never in 442 measured sessions were removed; each guard keeps its core. What is no longer
judged:

- The desktop exec guard is gone: a desktop server's `App` with `launch_executable`, its `Shell` and `PowerShell`, and
  a browser server's `browser_run_code_unsafe` run with no stack check. If you register such a server, deny those
  tools in your own `permissions.deny`. Its `DESKTOP-EXEC-ALLOW` receipt is no longer read, and the `minimal` hook
  profile now keeps three guards: rm, secret and force-push.
- The secret guard no longer judges a browser server's `browser_file_upload`. A Read, a shell print and a filesystem
  server's reads of a credential file are judged as before.
- The config guard no longer holds a loosened lint, type-check or analyzer config, and its `CONFIG-EDIT-ALLOW` receipt
  is no longer read. A settings write that switches a guard off still asks first; naming `guard-config-protection` in
  `ALFRED_CODE_HOOKS_OFF` now turns nothing off.
- The commit guard no longer refuses a `git add -A` that takes in a file untracked before the session (its
  `UNTRACKED-ALLOW` receipt is no longer read) or a `git add -N`, and it no longer reads a commit made from a script
  (`node -e`, `python3 -c`), `git commit-tree` or `git rebase --exec`. A credential in the staged lines is still refused
  at `git commit`.
- The rm guard no longer reads `git reflog expire`, `git prune` or `git gc`. A recursive delete of the home, the project
  or `.git`, and a discard of uncommitted work, are refused as before.
- The read guard judges a literal print only: a script's print, a copy then a print, and a print after a `cd` it cannot
  follow are not judged.
- The forge ref watch and its act ledger are gone. This update removes `ALFRED_CODE_FORGE_WATCH` from `.alfred/.variables`
  and the settings env and prints the line; the session's `Forge:` line stays, and files the watch wrote under
  `state/forge/` stay, unread.

Nothing to do by hand. Restart a session left open across the update, so it reads the new hook rows.

## after 3.10.0 - a local-scope install no longer adds a second copy of the plugin

A project set up at local scope used to get its own local row of `alfred-code` even when the account already had the
plugin at user scope (or the project at project scope), so `/plugin` listed it twice. A local-scope run now leaves a
plugin that is installed and switched on at a broader scope where it is, and only updates it there. A project- or
user-scope run installs at its own scope as before, and so does a local run when the broader row is switched off.

A row doubled by an earlier release is not removed. This update names it once per run, with the command that drops
it: `claude plugin uninstall alfred-code@<marketplace> --scope local`. Running it is optional. While the local row is
there it is the one that loads; without it this project runs the account's copy, which any project's update moves.

## after 3.10.0 - a workspace is the write boundary, and a subagent never crosses it

The cross-project write guard used to stop every write outside the session's own project. A project joined to a
workspace now writes anywhere in that workspace - the root, a sibling, a project below it - with no ask; the
boundary is the workspace's top member. A project in no workspace keeps its own folder as the boundary, and so does
one whose workspace switch is off or whose parent does not list it.

Past the boundary the main session is asked, as before. A subagent is not: it is refused with no ask, and neither
your 'allow for this session' answer nor a folder you typed opens anything for it, and a script the guard could not
read is refused for it too. It reports what must change and the main session hands it off or asks you. `ALFRED_CODE_ALLOW_WRITE_OUTSIDE` still opens a tree for both.

Nothing to do by hand. A project that relied on a subagent writing into a tree you allowed for the session: add that
tree to `ALFRED_CODE_ALLOW_WRITE_OUTSIDE`, or let the main session make that write.

## after 3.10.0 - the data root is always .alfred

The data root is always `.alfred`, beside `.claude/` - the docs, the hooks' `state/` and `statistics/`, the variables
file and the secrets file all live there, and no settings file names a path any more. An update removes
`ALFRED_CODE_DATA_PATH` from `.claude/settings.json` and `.claude/settings.local.json` and the stamp's data lines.

A project that had moved its data to another folder: the update moves the stack's own entries of that folder into
`.alfred` once, before its first write, and prints `data root: moved <folder> to .alfred`. What is not the stack's stays
in the old folder, still kept out of git by that folder's own `.gitignore`, and the line names it. `state/` and `statistics/` merge file by file. Any other entry both folders
hold is a clash: the update stops with nothing changed and a `!! data root:` line that says to merge the two into
`.alfred` by hand, then run `/alfred-code:update` again. A folder git tracks for the team moves on a project-scope
update only; a local-scope run says so and changes nothing.

`--data-path` and `--data-move` are ignored (one line says so), and configure asks no data-root question.

Restart a session left open across the update: its hooks already read `.alfred`, so until the update has moved the
folder they see none of the old one's state, variables or workspace record.

## after 3.10.0 - modes are commands

The four mode flags are gone. A mode is switched by its own command, typed alone on its line, with `on|off` after it:

| Command | What it does |
|---|---|
| `/alfred-code:mode:auto-run` | Auto-run: each question takes its recommended option, and no fresh-session question is asked |
| `/alfred-code:mode:scoring` | A fresh grader scores plans and root-cause verdicts before they are released |
| `/alfred-code:mode:auto-compact` | No fresh-session question: the session compacts instead |

```text
/alfred-code:mode:auto-run on
/task-solve add paging to GET /api/loans
```

A mode stays on until its `off`, new sessions included; the command with no word after it says whether the mode is
on, and `/alfred-code:mode:scoring on 80` sets the grader's level (60 to 100) too. `auto-run on` also stops the
fresh-session question, and `auto-compact on` stops it alone. In a new session the first notice of a mode left on is
the session-start line, then the `Modes ON:` line on each prompt.

The commands keep four keys - `ALFRED_CODE_AUTO_RUN`, `ALFRED_CODE_AUTO_COMPACT`, `ALFRED_CODE_SCORING`,
`ALFRED_CODE_SCORING_LEVEL` - in the `env` of the checkout's own `.claude/settings.local.json`, which git never shares:
a project below its repository's top uses the top's file, a worktree the main checkout's. `auto-run on` puts every
session in the checkout under auto-run. An answer to a guard's ask opens its gate only when Claude Code's own row says
a person gave it, so on a client older than 2.1.296 no receipt, discard or picked waiver opens. `auto-compact on` also
writes Claude Code's `autoCompactEnabled: true` and a compaction window per model; only a typed `auto-compact off`
writes `autoCompactEnabled: false`, so Claude Code stops compacting by itself there (`/compact` still works).
`/alfred-code:configure` no longer offers the four keys, and `variables.js set` refuses them and names the command.

`ALFRED_CODE_AUTO_COMPACT` is no longer seeded. This update removes a seeded `0` from `settings.json` and
`.alfred/.variables`; a `1` there is copied into the local file once, and from then on the local file is the switch. A
`0` already in the local file from before switches nothing until you type `/alfred-code:mode:auto-compact off`.

`--mode-auto-run-on`, `--mode-auto-run-off`, `--mode-output-scorer-on` and `--mode-output-scorer-off` now print a
pointer to the commands and switch nothing. While auto-run is off the run is attended, so each question waits for
you; while it is on, a retired off flag ends nothing - type `/alfred-code:mode:auto-run off`. A session started
with a flag before the update and resumed after it is attended again - type `/alfred-code:mode:auto-run on`.

`/mode-auto-run <request>` is unchanged: it turns auto-run on and runs the request in one go. An install with no core
plugin has no mode command: set the keys by hand in the local file's `env` (with `"autoCompactEnabled": false` beside a
hand-set `ALFRED_CODE_AUTO_COMPACT` of `0`), and `/mode-auto-run <request>` starts auto-run for its session. A headless
run (`claude -p`) in the checkout runs under the modes the local file holds. Going back to 3.10.0 leaves the mode keys
in the local file, where only `ALFRED_CODE_AUTO_COMPACT` is read; remove `autoCompactEnabled` and `modelSettings` there
by hand.

## after 3.10.0 - a local install stays out of git; local is the default scope; ignore keys are plural

**A local install leaves nothing in `git status`.** At `local` scope `.alfred/.gitignore` no longer re-includes
itself, and the run writes `.claude/.gitignore` holding `*` - one small file inside each folder, nothing outside the
project. The stack's line in `.git/info/exclude` goes once the folder's own file hides it. `.claude/.gitignore` is
left alone where you wrote one yourself, and is not written where git already tracks a file under `.claude`.

- A local install whose docs versioning is stored as `git` keeps its docs committed, so `.alfred/` still shows;
  `ALFRED_CODE_DOCS_VERSIONING=local` (in `/alfred-code:configure`, the Environment area) hides the folder.
- A move from `local` to `project` scope removes the stack's `.claude/.gitignore`. One you edited stays, and it hides
  `.claude/settings.json` from git: delete `.claude/.gitignore` when `git status` shows no `.claude` change after the move.
- Going back to 3.10.0 leaves `.claude/.gitignore` in place - that release does not know the file. Delete it by hand,
  or `.claude` stays hidden from git at every scope.
- `git clean -fdx` removes `.alfred` whole. The hooks write its ignore file back with the self re-include, so
  `.alfred/` shows in `git status` until the next `/alfred-code:update`.

**`local` is the scope a new install takes.** The scope question lists `local` first, and an install given no
`--scope` runs at `local`. An installed project keeps its scope: an update, and an install run again, read it from
the stamp. A new local install keeps its docs out of git too; pick `project` at the scope question, or `git` at the
docs-versioning question, to commit them. A local install moved to `project` scope later keeps that answer: set
`ALFRED_CODE_DOCS_VERSIONING=git` in `/alfred-code:configure` (the Environment area) to commit the docs for the team.

**`workspace.json` spells its `ignore` keys in the plural** - `skills`, `agents`, `rules`, `hooks`, `plugins`:

```json
{ "ignore": { "rules": ["csharp-conventions"], "hooks": ["guard-answer"], "skills": ["markdown-style"] } }
```

Both spellings are read. An update rewrites a file that still holds the old keys, once. Update the projects below
before the root: while a project up to five folders below runs a release that reads only the old keys, the root
keeps them and the update prints `workspace.json keeps its singular keys: <project> is at <version>`. A project
deeper than that, or one that joins later on an older release, names each key it cannot read - update it.

## after 3.10.0 - a seat's model can be set per project in .alfred/agents.json

**A file you write by hand names the model a seat runs on.** `.alfred/agents.json`, beside `workspace.json`:

```json
{
  "claude": {
    "agents": {
      "aspnet-verifier": { "model": "opus" },
      "Explore": { "model": "haiku" }
    }
  }
}
```

- The seat files keep their own model. An entry overrides it for this project only, at the moment the seat is
  dispatched; a dispatch that names a model itself keeps that model.
- In a workspace a child takes its root's entries too. The nearest file naming the seat wins: the project's own, then
  each project above it. A linked git worktree with no file of its own reads the main checkout's.
- A seat is named bare (`aspnet-verifier`); a key written with the plugin prefix (`alfred-code:aspnet-verifier`) means
  the same seat.
- The value is one of `sonnet`, `opus`, `haiku`, `fable` - the names Claude Code's Agent tool takes. Any other
  value, a full model id included, is skipped and named in status: the Agent tool would refuse the dispatch.
- `/alfred-code:status` lists what applies - `models: agents aspnet-verifier = opus (here)` - and names each entry it
  skipped and why. A file that is not JSON, an unknown key or a bad value never blocks a dispatch: what cannot be
  read is skipped, and the seat takes the next file's entry or its own model.
- The dispatch guard applies the entries, so with `guard-unapproved-dispatch` in `ALFRED_CODE_HOOKS_OFF`, or the
  `minimal` hook profile, none applies and status says so. Status cannot see three other ways the guard is off -
  `disableAllHooks`, a managed policy that switches hooks off, and a copied-hooks install whose settings lost the
  guard's row: there it still lists the entries while the seats run on their own models.
- A `skills` map is read and reported, not applied: on this Claude Code release a skill's `model` field does not
  change the request. A `cursor` map is read and reported too; it waits for the Cursor run.
- The installer never writes, moves or removes the file - an update and an uninstall leave it as it is.

Nothing to do by hand.

## after 3.10.0 - skills and agents live once in .alfred/stack, linked into .claude

**Each library skill now lives in `.alfred/stack/skills/<name>`, and on the copy route each seat in
`.alfred/stack/agents/<name>.md`.** `.claude/skills` and `.claude/agents` hold a link per item, and the stamp's
`links:` line lists them. The first update moves each copy it recorded into the store (`skill moved to the store:
<name>`) and links it back (`link: .claude/skills/<name> -> .alfred/stack/skills/<name>`); Claude Code lists each item
once, as before. On the plugin route the seats still ship in the plugin, so no agent is linked.

- **Where git would commit a link, nothing moves.** A project whose `.claude/skills` or `.claude/agents` git does not
  ignore - files of that folder tracked, or a `.claude` with no ignore line, as at `project` scope - keeps its copies
  there, and the run names the two ways to the store: the `local` scope, or an ignore line for the folder plus
  `git rm -r --cached .claude/<kind>`. Where git cannot be run, the copies stay too.
- **A workspace root holds its members' picks.** A skill or seat a project below picked lands once, in the root's
  store; the stamp's `member-picks:` line names it and `/alfred-code:status` prints `held for members: <names>`. A child
  links the root's own picks and its own, never a sibling's, and leaves out what it or a project between ignores.
  A root whose `.claude` git does not ignore holds none and says `member pick <kind>/<name> not held`.
- **On Windows a seat is a copy** - linking a file needs admin rights there - written again from the store at each
  run. A copy you edited stays: `agent kept: .claude/agents/<name>.md - edited since it was copied from the store, so
  it is yours`.
- **What is yours stays.** A real folder or file of yours under a link's name, or a link the stamp does not list, is
  left and named (`link skipped: ...`); an item of yours in `.alfred/stack` stays the project's own. An uninstall takes
  only the links and the store items still at the hash the stack wrote; a project below a root that is uninstalled,
  or one that leaves its workspace, keeps every item it linked as its own, in its own store.
- **An edit asks nothing under `acceptEdits`.** The skills and seats now sit in `.alfred/stack`, outside `.claude`,
  so a session in that mode edits them without the prompt Claude Code shows for a `.claude` file.
- `/alfred-code:status` prints `links: <n> whole`, or one `!! link <path>: <state>` line per link that is dangling,
  missing, edited here or behind the store.

Nothing to do by hand.

## after 3.10.0 - a workspace session is sent a child's own rules on the first file touch under it

A session started at a workspace root, or in one member, now gets another joined member's own rules and pointers
the first time it reads or edits a file under that member: its instructions file, rule files, docs root and
preferences named, its always-on rules sent, and the root's rules it leaves out listed. A large member arrives over
up to five touches. `/alfred-code:status` lists the members the newest session entered.

Nothing to do by hand.

## after 3.10.0 - a workspace child's own docs hold its first edit

In a session started at a workspace root, the first edit and the first git write under a joined child are now held
with THAT child's preference docs and documented sections, each reply opening with `Project <child> - paths below are
from <child>/.`; before, the root's docs were used. The first call under a child that is not held also brings the
child's docs orientation, its tool order and the user's personal preferences, where the child's own copy differs
from the root's. Expect one more hold per child per session, and again after a compaction or `/clear`. A child's own
`ALFRED_CODE_HOOKS_OFF` switches its parts off as it does at its own start.

Nothing to do by hand.

## after 3.10.0 - the grader's names say scoring

The output grader is named for what it does: the skill is `/mode-output-scoring` and its seat `output-scoring` (the
upgrade table above lists the old names). The settings, the switches and the session state follow:

| Before | Now |
| --- | --- |
| `ALFRED_CODE_SCORER` | `ALFRED_CODE_SCORING` |
| `ALFRED_CODE_SCORER_LEVEL` | `ALFRED_CODE_SCORING_LEVEL` |
| `ALFRED_CODE_SCORER_OUTPUTS` | `ALFRED_CODE_SCORING_OUTPUTS` |
| `ALFRED_CODE_SCORER_ROUNDS` | `ALFRED_CODE_SCORING_ROUNDS` |
| `guard-answer:scorer` in `ALFRED_CODE_HOOKS_OFF` | `guard-answer:scoring` |
| `guard-stop-contract:scorer` in `ALFRED_CODE_HOOKS_OFF` | `guard-stop-contract:scoring` |
| `state/sessions/SCORER-*` and `state/sessions/scorer/` | `state/sessions/SCORING-*` and `state/sessions/scoring/` |

`/alfred-code:update` renames the four variables in `.variables` and both settings `env` blocks, re-keys a
`skillOverrides` entry, re-spells a seat deny and a stored part switch, moves the skill copy and removes the old
session state - so a session's own scoring on / off from before the update is forgotten and the variable decides.
Until 4.0.0 the old spellings still act where an update has not run yet: the four old keys in a file a teammate has
not updated, the two old part names, a skill copy under the old folder and the old name typed in a request. A skill
copy made before the update dispatches a seat the updated plugin no longer has, so its grade does not run - run
`/alfred-code:update`. The session status file keeps its `scorer` field (schema 1).

## after 3.10.0 - the stack's settings live in settings.local.json

The stack writes its settings to `.claude/settings.local.json` at every scope, so nothing it writes reaches git. The
first `/alfred-code:update` at project or user scope carries every row the stamp's ledger records in
`.claude/settings.json` - the seat denies, the secret-file deny rows, the copy route's hook wiring, the stack's `env`
keys, the attribution keys - into the local file, and says so in one line: `settings: <n> rows moved from
settings.json to settings.local.json - teammates and cloud sessions no longer get them`. A row you changed since the
stack wrote it is yours: it stays in `settings.json`, still applies, and the run names it. A docs path row stays
where it is too.

When the local file cannot take the rows the run writes nothing and moves nothing, and says why on one `!! settings:`
line: the file is not valid JSON, git tracks it (`git rm --cached .claude/settings.local.json`), or the run cannot
write it. Fix that, then run the update again.

A teammate who clones the project gets the plugin (at project scope), the tracked `.variables` and the copies, and
none of the stack's settings. Their own first update writes the deny rows, the seat denies and the seeded keys into
their local file. The hooks your team switched off in `ALFRED_CODE_HOOKS_OFF` are recorded in no tracked file, so
they run for a teammate until that teammate switches them off in `/alfred-code:configure`. A cloud session reads no
local file and gets none of the settings. Cursor reads the hook rows from the same file while its Third-Party Imports
setting is on, which is its default.

## after 3.10.0 - a joined child's .variables keeps only its own values

Every init and update that writes `.variables` in a project joined to a workspace removes from that file each
value equal to the one the workspace hands it, and prints one `workspace: <n> values equal to the workspace's
removed from ...` line naming the keys - report it. Nothing the project reads changes: the value comes through
the workspace from then on and follows a later change there. A value that differs stays. A key that must hold
whatever the workspace says takes an `ignore env <KEY>` line in the project's workspace record. A key the line
names as `stays` is equal to the workspace's but sits over another value in a settings file or the launch
environment; it is left alone. A run that does not write the file - a local-scope run in a project whose
`.variables` git tracks, or a project whose data folder another ignore rule hides - removes nothing from it and
prints no line; the next run that writes the file does.

## after 3.10.0 - a root can ignore a project below it

A workspace root can mark a project below it ignored (`/alfred-code:configure`'s workspace role, or update's ask about
projects installed below): nothing of the workspace reaches it - its values and the rules it read are kept as its own
first, and its next update releases it. Nothing to do by hand.

## after 3.10.0 - the usage audit and status cover a whole workspace

At a workspace root the usage audit (`capture-usage-report`) and status's usage table cover the root and every project
joined below it - a subtotal and an inventory block per project, the advisory one row per project, and a line naming
each project the workspace leaves out. Each session's bundle is written in its own project's data root, so a child's
bundles stay in the child; the root's `SUMMARY.md` lists them all. In a child or a standalone project nothing changes.
Nothing to do by hand.

## after 3.11.0 - a browser server started without --secrets is named

A Playwright browser server you registered yourself (the stack ships none since 2.10.1) fills a login from the
project's `.alfred/.secrets` only when it was started with `--secrets <that file>`; without it the key name is typed as
literal text. While the store exists, `/alfred-code:status` and `/capture-preferences tools` now print one
`browser: <server> (<scope>, <file>) was started without --secrets ...` line per such registration, with the exact two
args to add to its `args`; add them and reconnect the server with `/mcp`. Nothing is written for you: Playwright reads
the file when it starts and fails to start once the file is gone.

## after 3.11.0 - an update re-spells a renamed hook in settings.json's off-list

An update over 3.10.0 left `guard-answer:scorer` in `ALFRED_CODE_HOOKS_OFF` in `.claude/settings.json` when the stack
had written its own settings there before 3.11.0 moved them to `settings.local.json`. The hooks still read the old
name until 4.0.0, so nothing switched back on; the update now re-spells it as `guard-answer:scoring` in both files.
Nothing to do by hand.

## after 3.11.0 - the usage scope's loose ends

The usage audit and status's usage table read a workspace a little more exactly. A run started in a sub-folder of a
project with no git repository reads that project, as one started in a repository's sub-folder already did. The session
you run the audit from is left out of the scope's counts and session list, as the rollup already left it out. A project
in the workspace with no session yet still gets its inventory block, every name it installed listed unused. A project
is named as ignored only by the workspace that holds it, and only where the mark stands. A child's older block ledgers
are found under the docs folder its own settings name. Nothing to do by hand.

## after 3.11.0 - a sibling's files keep the start project's path rules

A session started in one workspace child that touches a file of a sibling child gets the sibling's block and its path
rules as before, and now the start project's own path rules as well, unless the sibling leaves one out
(`ignore rule <name>`) or holds a rule of the same name. Nothing to do by hand.

## after 3.11.0 - the fresh-session hold lets short work go on

When a session is held for a fresh-session choice (after an automatic compaction, a long idle gap or a plan task ticked
done), the hold now names a second way on beside 'a single short step': work that takes fewer messages than the
payback the hold quotes - one line, 'fewer messages than the payback: <what>, ~N messages', then the same call again.
Nothing to do by hand.

## after 3.11.0 - the secret guard reads a .json with comments or a trailing comma

A `.json`, `.jsonc`, `.json5` or VS Code `.code-workspace` file the strict JSON parser rejects - a `//` or `/* */`
comment (a tsconfig, `.vscode/settings.json`, a devcontainer), a trailing comma, a truncated file - is now judged like a valid one: a Read of one holding a credential
asks (or is refused where nobody can answer), a content Grep of it is refused, `--presence` answers for its keys and
`--redacted` masks its values. Such a file with no credential reads as before. Nothing to do by hand.

## after 3.11.0 - a local-scope run names the workspace's values in a tracked .variables

A local-scope init or update in a joined project whose `.variables` git tracks still leaves that file as it is - it
is the team's - but now prints one `workspace: <n> values equal to the workspace's stay in ...` line naming each key
a project-scope run would remove. Report it; nothing changes until a project-scope update or the team removes them.
A `.variables` git does not track is trimmed at local scope as at project scope.

## after 3.11.0 - a joined project keeps a hook its own off-list switches off

A hook named whole in a joined project's own `ALFRED_CODE_HOOKS_OFF` (typed by hand, beside any `<hook>:<part>` entry)
stays off through its updates; before, the workspace's set added the hook back and the update emptied that entry. The
update prints `workspace: hook <name> stays off here - this project's ALFRED_CODE_HOOKS_OFF names it` - report it.
Turning the hook back on in `/alfred-code:configure` still works.

## after 3.11.0 - a local install moved to project or user scope commits its docs again

A run that moves a `local`-scope install to `project` or `user` scope now reseeds `ALFRED_CODE_DOCS_VERSIONING` from
the local scope's own `local` to `git` when the project is a git repository whose own rules do not keep the docs out,
with one `ALFRED_CODE_DOCS_VERSIONING 'local' -> 'git' (the local scope's own seed, reseeded for <scope> scope)` line -
report it. Before, the docs stayed out of git after the move. A value typed by hand, or `--docs-versioning`, stays.

## after 3.11.0 - ignore-child's lines say what happened

`workspace.js ignore-child` now prints a failed child update's own `!!` reasons under its failure line, names a failure
in the cascade below a child as the cascade's (`... but a project below it did not`), says when a child's
`ALFRED_CODE_WORKSPACE` is 0 that its update released nothing, and under a plain folder names each installed project
that never joined. On a disk that folds case, a `children` entry spelled in another case leaves with the mark. An
update that cannot release an ignored project says the next update retries, and a first install over a record that
still names a parent says why it leaves the workspace part as it is. An `ignore instructions <folder>` row now covers
every file below the folder, so `check-loads` stops naming them. Report each line.

## after 3.11.0 - a receipt write counts whatever the shell did with its output

The commit gate now counts the checkpoint's receipt write when its output was piped or hidden (`| tail -n 3`,
`>/dev/null`): the receipt file's own time, inside that call, proves the write. A receipt also closes only the reviews
it speaks for - the review of the code always, `review-security` when the command names it or carries `--security`,
`task-verify-plan` only when the command names it. A commit refused with 'the VERIFIED line names verify-plan' or
'names review-security' after a receipt was written means that review's report never reached the transcript and the
receipt did not speak for it: print its report, or name it in the receipt - report the refusal as it reads. Nothing
to do in an installed project; no file of it changes shape.

## after 3.12.1 - the session status file moves into the data root

The session status file moves from `.claude/session-inspector/status/<session id>.json` to
`<data root>/state/sessions/status/<session id>.json` (`.alfred/state/sessions/status/` by default); the data root's own
`.gitignore` keeps it out of git, so no exclude line is written for it. The old folder's files and the exclude lines the
stack added for them go at the next session start (the root's own files once they are 25 h old, so a session of the old
version keeps its file). alfred-mods must be updated first: it reads the new path, then the old ones. Nothing to do in
an installed project beyond the update; report the clean-up if the installer's lines name it.

## after 3.12.1 - the agents route can be switched from configure

`/alfred-code:configure` (Environment) now asks where your agents come from: the plugin, or files in `.claude/agents`.
An answer that changes the route runs the installer with `--seats-route plugin|copy`, which writes
`ALFRED_CODE_SKILLS_VIA_PLUGIN` into `.claude/settings.local.json` (this machine's choice, never the shared
`settings.json`). The ask is left out where `settings.json` already holds the key, and in a workspace, whose top and
members share one route. Read the installer's lines as they print:

- On the copy route an edited skill or seat copy that the update would refresh is named first -
  `overwriting a hand-edited copy: <skill|agent> <name>` - and an edited copy of a skill or seat you did not pick, or one the
  stack retired, is kept on either route with `<skill|agent> kept: <name>` (delete it to drop it).
- A project's own seat file named like a core seat is kept and named with `!! agent kept: <name>.md`; on the plugin route
  it lists beside the core's `alfred-code:<name>`, so rename or remove it.
- On the copy route every core seat's namespaced name is denied, so the seats are dispatched by their bare names; on the
  plugin route they carry the `alfred-code:` prefix again.
- The `seats:` line on the copy route ends with the step that moves the agents back into the plugin.

Nothing to do in an installed project beyond the update; report the lines the installer prints for it.

## after 3.12.1 - a guard whose helper is missing asks instead of letting everything through

When `shell-writes.js` is missing beside a shell guard, the guard no longer lets every command run unread. It reads the
command text and asks you only where the command can break something it cannot undo - a recursive delete of `/`, `~`
or the project, a force push or delete of `main`, `master` or `develop`, a merge or release through `gh` / `glab`, a
secret value sent or encoded - with the harm named and an honest recommendation. Every other command runs with no
prompt. In a `-p` run the ask is a refusal. `/alfred-code:update` puts the helper back.

## after 3.12.1 - the explainer is installed everywhere and changes approach on a second try

`habits-explain-topic` is now part of every install. The first explanation stays in chat. When you say you did not
understand it ('I don't get it', 'explain it simpler'), the skill loads, asks the format - a page with diagrams, chat
or a video - and leads with the picture. After a status, a plan or a design answer, the same words get a plainer reply
instead.

## after 3.13.0 - the update removes the old status folders itself

The old session status folders (`.claude/session-inspector/status/`, and the exclude lines the stack added for them) no
longer wait for the next session start: the update removes them in the same run, in every project the update or its
cascade runs in. One exception stays: a file in the project's own folder that is under 25 hours old may belong to a
session still running, so it stays and the next session start removes it. The update prints a `session status:` line
for what it removed and for what it kept.

## after 3.13.0 - update finds the projects below, joins them and suggests what each leaves out

Every `/alfred-code:update` now looks below the project for installed projects that never joined it and recorded no
role (a project that stayed standalone, or whose workspace switch is 0, is left alone). Each one found joins as a child,
with no question, once the update's own questions are answered. The update then checks each new child, with the check `/alfred-code:validate` runs,
against the set it now inherits. When some of that set fits none of the child's stacks, it asks once for that child:
ignore the suggested items (recommended), keep everything inherited, or pick. A child with nothing to leave out is only
named. `/alfred-code:configure` in that project ('Leave and become standalone') takes it out again.

## after 3.13.0 - update offers to remove an install nested in the same repository

An install in a plain subfolder of the same git repository (its own `.claude/` and stamp, no `.git` of its own) is not a
project of its own: this repository's install already reaches that folder. `/alfred-code:update` now names each one and
asks: remove the nested install (recommended), or keep it. The removal takes only the files that folder's own stamp
records - its stack copies, links, generated rules, the stack's settings keys and its stamp - and leaves its AGENTS.md, any
copy you edited, its `.alfred` folder and your own files. Keep it and nothing changes; the next update asks again.

## after 3.13.0 - the update finds the installs below the project and offers to tidy them

`/alfred-code:update` now looks below the project for other installs. A project with its own git repository can join
this one as a child: the update writes both sides, suggests what each should ignore, and updates the children with the
root. An install in a plain subfolder of the same repository is no project of its own: the update lists it as
`nested` and offers to remove its stack files, touching only that folder - its docs, data and your own files stay.
Children joined earlier are checked again, but only on the items this update added. The old session status folders
are removed as well; files under 25 hours old are left to the next session.

## after 3.13.0 - replies keep to an exact budget and label their confidence

The interaction rule gives replies an exact budget: at most 900 characters of prose, near 150 words, bullets
included, with 3 lead sentences or fewer and no process talk. A reply that gives a result, a cause or a
recommendation labels it in its first sentence: '(high confidence)', '(medium confidence - <what is not verified>)' or
'(low confidence - <why>)'. Your own words lift the budget ('in detail', 'step by step', 'teach me'). The per-turn
hook line says the same.

## after 3.13.0 - a project spelled in another case is still the project

On a disk that ignores case, as macOS does by default, the hooks now read a folder inside the project as inside even
where the project path is spelled in another case.

Nothing to do in an installed project beyond the update; report the lines the installer prints for it.

## after 3.14.0 - update and the seats ask fewer approvals outside auto mode

The update's shell blocks no longer trip two of Claude Code's own checks, so they ask for approval less often outside
auto mode. One check asked about a brace before a quote; the other asked about a PATH change. A Git Bash shell that
gets a Windows-form PATH now stops on one `MISSING <tool>` line, and the protocol gives the line that heals it. The
seats now store their handoff notes as one quoted argument, not a heredoc, so a note with a brace and a quote no longer
asks for approval.

Nothing to do in an installed project beyond the update.

## after 3.14.1 - the plugin's own commands are never auto-run's

The stack's auto-run (`/alfred-code:mode:auto-run on`) no longer answers the questions of `/alfred-code:init`, `update`,
`configure` and `validate`: their asks go to you, and the per-turn line says auto-run is not for those turns. A walk runs
from its typed command to your next slash command or to its close. The update that installs this release still runs
on the old hook copies, so with auto-run on, that one update answers its own questions one last time.

Nothing to do in an installed project beyond the update.

## after 3.14.2 - fewer walk approvals, a stricter answer budget, and the data-class guard

The walks of `/alfred-code:init`, `update`, `configure` and `validate` write their run folder literally, and a new hook
approves those calls when they match what the walk bodies write, so a walk asks for approval less often. The per-turn
answer budget also keeps a short reply's lead to 3 sentences and leaves out what the question did not ask.

A new hook, `guard-data-class`, guards what leaves the project:

- a whole Read of a large data file, a dump-named file or one holding personal data, or of an untracked PDF, DOCX,
  XLSX or PPTX, asks you first;
- a path you list in `.alfred/.sensitive-paths` (glob lines; `!` clears a path) asks too;
- a WebSearch, a WebFetch URL's query string or a documentation-server query that carries a tracked project path, a
  name the project declares or code lines is refused, and Claude is told what to remove and what to keep.

Switch it off with `ALFRED_CODE_HOOKS_OFF=guard-data-class`, or one part with `guard-data-class:dumps`, `:documents`
or `:egress`. The documentation-server rows start one more `node` process per query-shaped MCP call.

Nothing to do in an installed project beyond the update.

## after 3.15.0 - the data-class guard asks less often by mistake

`guard-data-class` reads card numbers only in a real card grouping (4-4-4-4, Amex 4-6-5, Diners 4-6-4, 4-4-4-1), so a log
line such as a status code beside a millisecond timestamp no longer counts as a card; UnionPay and RuPay numbers that
open with 81 or 82 now count. A Read of your own session transcripts or of the data root's `statistics/` and `state/`
no longer asks as a data dump. The outside-query check searches your own code under `public/` again, and still skips
`public/vendor/`, `public/js/` and `public/build/`.

Nothing to do in an installed project beyond the update.

## after 3.15.1 - the answer hook is now communication-reminder

The hook that sends the answer budget with each typed prompt is renamed from `guard-answer` to `communication-reminder`:
it guards nothing, it only reminds. It binds replies to the user alone, never code, code comments, tickets or dev-log
data, and asks for a list of items as a table. When the last reply ran over the budget, it adds one line saying by how
much. An `ALFRED_CODE_HOOKS_OFF` naming `guard-answer`, `guard-answer-length` or `guard-answer:scoring` still switches
the hook or its part off, and the update writes the new name in its place.

Nothing to do in an installed project beyond the update.

## after 3.15.1 - an update keeps a hook you switched off by hand

On the copy route, a hook you named in `ALFRED_CODE_HOOKS_OFF` by hand after its copy was made came back on after each
update. The update now reads it as off: its copy and wiring go, the way a dropped hook's do, and moving to the plugin
route keeps it in the off-list. An update from 2.8 to 3.10 no longer leaves an empty `.claude/settings.json` behind; a
`{}` file git tracks and the update did not change stays, and the update names it.

Nothing to do in an installed project beyond the update.

## after 3.15.1 - designers at medium effort, end-to-end suites in the main session

The ten Opus solution designers run at medium effort. A verifier runs its own integration suite in its seat and names
an end-to-end or device suite for the main session to run, instead of starting it itself.

Nothing to do in an installed project beyond the update.

## after 3.16.0 - a question gets an answer, not the work

The interaction rule now says a question is answered and starts nothing on its matter: no edit, commit, sync or push,
and no agent that edits; reads and read-only checks are fine. A request in question form ('can you fix X?') is still a
request. The answer names a fix in one line at most, and work starts on your word, a command that starts work, or a pick
on the recommendation. A how-to answer offers to run a step the session can do instead of running it, and
`/mode-auto-run` answers a question rather than starting the solve flow. The per-prompt reminder carries the same line.
The rule loader also lets other rules share the last part of a rule too long for one part, so a short tail no longer
takes a whole part, which leaves more room for your project's own always-on rules.

Nothing to do in an installed project beyond the update.

## after 3.17.0 - rules load natively, agents are linked like skills, and the update reports what it did

The update writes each rule you picked to `.claude/rules/<name>.md`, so Claude Code loads it itself, at the session
folder and at every folder above it. A file whose first line after the frontmatter is `<!-- generated by alfred-code ... -->` belongs to
the stack and is rewritten on each update. A file without that line is yours: it is kept and named `kept, yours`. The
start hook now sends only a rule with no native file yet, and the prompt reminder carries one line that counts the
native rules in context. An edit of a file also gets the key line of each path rule that matches it.

The agents left the plugin. Each agent you pick is a folder in `.alfred/stack/agents`, linked into `.claude/agents`
like a skill (a junction on Windows; an older copy you did not edit becomes one), and its name is the bare one (`security-auditor`, not `alfred-code:security-auditor`). The
update removes every `Agent(alfred-code:<name>)` row that names a stack seat, whoever wrote it; a row for another name stays. An agent
file of yours in `.claude/agents` is kept and named.

The update also prunes the leftovers of the old delivery, and prints one `report:` line for each level (added,
updated, removed, kept) and one line saying a new session is needed. Report these lines word for word. Validate
checks the same layout: marked rule files, links, and leftover seat rows.

Start a new session after the update, so Claude Code loads the rule files and lists the linked agents.

## after 3.18.0 - tested on Node 26, and nvm loads past the rm guard

The release is now tested on Node 26: the CI runs on macOS, Linux and Windows, the lint run and the local gate all use
it, and the repository pins it in `.nvmrc`. Update your Node to 26. Node 22.12 or newer still runs the stack, untested.

The rm guard no longer blocks a command that loads a shell script with a `case` pattern holding a `/` - such as
`source ~/.nvm/nvm.sh` - in a checkout with uncommitted changes. The shell reader took the pattern for a script to run.

Nothing to do in an installed project beyond the update.

## after 3.18.0 - a workspace child inherits docs versioning, and local hides .claude and .cursor

**A linked child follows its workspace's `ALFRED_CODE_DOCS_VERSIONING`.** A child with no value of its own reads the
nearest member's, so a root at `local` makes every linked child `local` at its next update. A value you typed or answered
in the child wins, `git` included, and `ignore env ALFRED_CODE_DOCS_VERSIONING` in its `workspace.json` stops the
inheritance. The update removes a child's own value only when it is the stack's own seed - still as the install wrote it, not an
answer, and no settings file or launch environment holds the key - and either the child's layout does not decide it, or
it equals the workspace's value (the child reads the same value through the workspace). Report each such removal. A
project outside any git repository is seeded no value, and a stack seed there leaves whatever the workspace holds. A child
whose layout decides (local scope, docs a rule of the repository keeps out, docs git tracks) keeps a value that differs
from the root's.

**`local` also hides `.claude` and `.cursor`.** Where versioning is `local` and the project is a git repository, the run
writes `.claude/.gitignore` and `.cursor/.gitignore`, each `*` under a head line naming `local`, and creates `.cursor` when
absent (`.cursor` at every scope; a `local`-scope install already hides `.claude`). At `project` scope the `.claude` files git does not yet track stop being shared with the team: set
`git` to share them. A folder git already tracks files in gets one `!!` line and no file, so nothing in it is hidden;
untrack it with `git rm -r --cached <folder>` to hide it. A file you wrote yourself stays and is named once. A move to `git` removes the
stack's two files and a `.cursor` folder the stack made. Skills and agents move to the store (`.alfred/stack`) under
`local` and become copies again at `git`. Report the `!!` and file lines.

- `.alfred` is as before under `local`: at `project` and `user` scope `.alfred/.gitignore` and `.alfred/.variables` stay
  committed, because `.variables` is how a team shares the choice. An inheriting child holds no versioning line, so a
  teammate without the workspace reads the default; the update says so when a tracked `.alfred/.gitignore` changes
  because of an inherited value (set the value in the child to share it).
- A linked `git` child's tracked `.alfred/.gitignore` gains one line, `/<docs>/.branches/`, at its first update. Commit it.
- A root's update names each child whose `.gitignore` still reflects the old value (`workspace: <rel> reads versioning <v>
  from here - ...`); the child's own next update rewrites it.
- Going back to an earlier release leaves the two new `.gitignore` files in place; delete them by hand.

## after 3.19.1 - a guard asks you before it blocks

**Every guard that stopped a tool call now shows Claude Code's permission prompt first.** The prompt names the guard and
its reason. Yes runs that one call. No refuses it, and Claude gets the guard's full reason and its fix. The prompt comes
each time: a yes typed in chat opens nothing, and a Yes at the prompt opens only the call it shows.

Where no one can answer, the guard still blocks as before: in `dontAsk` and `bypassPermissions` mode, in `claude -p`, with
`ALFRED_CODE_UNATTENDED=1`, in Cursor, and for a seat's hand-back in every mode. To get the plain block back everywhere,
set `ALFRED_CODE_GUARD_ASK=0` in the launch environment, a settings `env` or `.alfred/.variables`. One more refusal shows
no prompt: when Claude tries to call a skill that only you may start, it is refused at once, since Claude Code would not
run that call even after a Yes.

**The chat-yes openers are gone.** The `DISCARD-ALLOW`, `CROSS-WRITE-ALLOW`, `GUARD-OFF-ALLOW` and `STAGED-SCAN-ALLOW`
files, a path you typed, and a discard picked in an answered question open no block now. No hook reads those files, and no hook deletes
one an older release left under `.alfred/state/approvals/`: delete it by hand if you like. The `COMMIT-GATE`, `PUSH-GATE` and
`APPROVAL` files stay as proof, and where their block fires it asks.

Nothing to do in an installed project beyond the update. Report that the prompt replaces the block and that
`ALFRED_CODE_GUARD_ASK=0` restores it.

## after 3.19.1 - the scoring command takes the rounds

**`/alfred-code:mode:scoring on 90 3` saves level 90 and 3 grading rounds.** Type it alone on its line. The rounds are a
whole number from 1 to 10. `on 90` saves the level only and keeps the stored rounds, and `on` alone changes neither. The
same holds for `off`.

The command's rounds outrank `ALFRED_CODE_SCORING_ROUNDS` in `.alfred/.variables`, as the level does. A `.variables` value
an older install holds is still read until you type a rounds value. `variables.js set` now refuses
`ALFRED_CODE_SCORING_ROUNDS`, as it does the level: type the scoring command instead. A rounds value the stack seeded
into an older install's `settings.local.json` loses its ledger row on update and stays as typed (default 3); uninstall
still removes it.

Nothing to do in an installed project beyond the update. Report that the scoring command takes the rounds.

## after 3.19.1 - a root validate no longer re-offers what a child ignores

**A root's fit check now leaves out an item a child project already ignores.** At a workspace root, `/alfred-code:validate`
and the update's fit check list what each child inherits that fits none of its stacks. An item you answered 'Ignore' for
is in that child's `workspace.json` already, and it no longer comes back as a removal on the next root validate.

The check reads each child's own record and skips the items it names. A child with no record, or a record that cannot be
read, is offered everything as before. 'Keep everything inherited' still writes nothing, so the next validate offers the
same removals.

Nothing to do in an installed project beyond the update. Report that a root validate skips what a child ignores.

## after 3.19.1 - a joined child inherits its workspace's modes

**A joined child now takes a mode its workspace root turned on or off, so a root that once typed `/alfred-code:mode:scoring off` turns scoring off in every joined child that holds no scoring value of its own (a join drops the stack's own seed of it), and the child's own `/alfred-code:mode:scoring on` keeps it on there.** A child reads
each of the five mode keys from its own files first, then from the nearest workspace member's mode file
(`.claude/settings.local.json`). Its own value always wins, `0` included.

An inherited auto-run `1` counts only from a member file git does not track and that is your machine's alone. A tracked
or unvouched file is said and never taken. After the update, a child under a root that already has auto-run on runs with
it from its first new session: each prompt carries `auto-run: on, inherited from <rel>`, and the bare commands say
`ON (from <rel>)` or `OFF (from <rel>)`. `/alfred-code:mode:auto-run off` typed in the child writes `0` there and leaves the
root on. Where git tracks the child's own mode file, the off cannot be kept, and the command names `workspace.js ignore
--root . --add 'env ALFRED_CODE_AUTO_RUN'` instead.

The update copies no inherited value into a child's file. A child that leaves its workspace keeps what it read in its own
mode file, never in its tracked `.variables`, and an inherited auto-run ends there.

Nothing to do in an installed project beyond the update. Report that a joined child inherits its workspace's modes and
that its own `off` or `on` wins.

## after 3.19.1 - a read past the workspace asks first

**Every Read, Grep and Glob past the workspace now asks first, and so does a shell command that reads there.
`guard-cross-project-write:read` in `ALFRED_CODE_HOOKS_OFF` turns the read half off.** Before, the cross-project guard
asked only for a write. Now it also asks before a read of another project's files.

The ask covers the project zone: the folders under your home folder that hold projects, and another project's Claude Code
memory folder. These stay open: dot-folders, `Library` and `AppData`, the toolchain folders (`go/pkg`, `miniconda3`,
`snap`, `Android`, `flutter`, `sdk` and the like), the temp dir, this project's own memory and its workspace members', and
the plugin's own root. A workspace member's folder is inside the boundary and never asks. `ALFRED_CODE_ALLOW_WRITE_OUTSIDE`
opens a tree for both halves.

- A search pattern word, such as the first word of `grep`, is never judged as a path.
- A script a command runs is read one level deep.
- A command that reads and also writes past the boundary gets ONE prompt for both.
- A subagent gets the same prompt. After a No, it stops and reports which files it needed.

Known limits, said once here:
- A directory you granted Claude Code in `permissions.additionalDirectories` of your account settings file stays open (a project's own settings files open nothing). A grant that holds the project opens that folder's siblings too. The CLI's `--add-dir` is not seen by a hook, so such a directory still asks.
- A `CLAUDE_CONFIG_DIR` outside your home folder is judged only in part.
- Words past the 512th, paths past the 64th and scripts past the 8th in one command are not judged.
- A `CLAUDE_PLUGIN_ROOT` set to the account folder would open other projects' memory. Claude Code never sets it so.
- `rm` of another project's memory folder asks with 'reads' wording.

The plugin's own root (`CLAUDE_PLUGIN_ROOT`) is open for reads. A plugin loaded with `--plugin-dir` from a folder under
your home folder would otherwise ask on every guard call, since the secret guard's runner reads files there.

Nothing to do in an installed project beyond the update. Report that a read past the workspace now asks first and that
`guard-cross-project-write:read` in `ALFRED_CODE_HOOKS_OFF` turns it off.

## after 3.19.2 - a sub-folder session inherits the modes, and `git commit -F` asks

**A session started in a sub-folder of a project, such as `child/src`, now reads that project's settings and the modes
its workspace passes down, as a session at the project's top folder does.** Before, it looked for the settings in the
sub-folder, found none, and ran without the project's variables or an inherited scoring mode. A sub-folder with its own
install is still its own project. On Windows, a sub-folder's own `.claude/settings.local.json` keeps its place as the
mode file, since Claude Code reads it there, and the project's own `off` still wins over an inherited `on`.

Three guard changes come with it:
- `git commit -F <file>` and `git tag -F <file>` read that file, so a file past the workspace asks like any read. `-F -`
  (standard input) and `-m` text ask nothing.
- When Claude tries to call a skill that only you may start, the call is refused without a prompt, since Claude Code
  would not run it even after a Yes.
- Scripts a command runs are read up to three levels deep, so a script that runs another script, which reads another
  project's files, now asks. Before, only the first level was read.

Nothing to do in an installed project beyond the update. Report that a sub-folder session now reads its project's
settings.

## after 3.19.3 - the guard prompt says what a No does

A guard's prompt now ends 'Recommended: No, unless you meant this call - after a No, Claude stops until you write.' It
used to say Claude then gets the guard's fix, but Claude Code ends the turn on a No, and Claude writes nothing until
you do. Yes is picked in advance at that prompt, so Enter runs the command: press 2 or Esc to refuse it. Claude Code
also drops the guard's reason on a No, so your next message now hands it to Claude: ask 'why?' and it can explain the
refusal and the guard's fix.
`ALFRED_CODE_GUARD_ASK=0` brings back the plain refusal with no prompt.

Nothing to do in an installed project beyond the update.

## after 3.19.10 - a guard prompts only for harm that cannot be undone

**Each guard block now has a class, and the class decides whether it prompts.** A block whose text names a safe route
(a redacted view of a secret file, a ranged read, a narrower scope) is no prompt: it is a deny that opens 'Not asked -
take this route instead: ...', in every mode but level `high`, and Claude takes the route alone. A block with no such
route asks as before without auto-run, whether the act can be undone or not (the ones that cannot: a force-push to a
protected branch, work discarded, a credential value shown, a write outside the project, a protective guard switched
off). A subagent never prompts, level `high` aside.

Under auto-run the asks narrow further. An act that can be undone is parked, and so is one that cannot while you are away
(10 minutes with no typed message) or the guard level is `low`. A parked act is not allowed: it is written to the run's
list, Claude sends one push notification at the first park, and the turn's end prints the list under 'Left for you'.

`/alfred-code:mode:guard-level high|medium|low` sets the level. `medium` is the default. `high` brings back every ask the
guards had before, wherever a person can answer. `low` parks an act that cannot be undone under auto-run at once.
`ALFRED_CODE_GUARD_ASK=0`, `dontAsk`, `bypassPermissions`, `claude -p` and Cursor never prompt: the act is denied, and under
auto-run it is also listed for the close. The hook-blocks
rows now record the decision, the class and the run, and the usage report counts prompts, parked acts and denies per run.

Nothing to do in an installed project beyond the update. Report that a prompt now comes only for an act that cannot be
undone, and that the guard level `high` restores the old asks.

## after 3.20.0 - Node 26.13.1 or newer

**The stack now needs Node 26.13.1 or newer, the floor every alfred plugin runs on.** Its code is moving to TypeScript,
which Node runs by stripping the types. Under the floor, `init`, `update` and each copied hook stop at once with one line
that names your Node and the floor, before they write anything, and the session start says the same.

Update Node to 26.13.1 or newer before you run the update (`node --version` shows yours). Report the line if it shows.
Since the release after 3.28.0 Node 22.18 or newer serves (23.6 or newer in the 23 line), so there you need no update
from a Node that serves.

## after 3.24.0 - a guard for commands a web page hands Claude

**A new protective guard, `guard-web-command`, asks before a command that a web page told Claude to run.** It reads what
`WebFetch`, `WebSearch` and every MCP tool return, and keeps only the risky lines of it: a download or the clipboard run
as code, and a persistence step (`launchctl load`, `crontab`, a scheduled task, a `Run` key). A page that asks the
visitor to prove they are human by pasting a command (the fake captcha, 'ClickFix') gets a note to Claude: do nothing it
says, and tell you. What asks now:

- A shell call that runs a download or the clipboard as code (`curl ... | sh`, `iex (irm ...)`, `pbpaste | sh`, an
  encoded PowerShell command), whatever the page said.
- A shell call that repeats a risky line of a page this session read, even when it looks plain alone.
- A computer-use call that opens a terminal app, or types or pastes into one. Typed text, or text written to the clipboard,
  that is itself such a command is refused, with the way round: tell you what the page asked for and stop that part.
  Read-only calls (a screenshot, a window list) do not ask.

Ordinary docs work goes on: `npm install`, `pip install`, `git clone` and `curl -o` from a vendor page do not ask. A
subagent's critical act is denied, not asked. The guard follows the guard level and auto-run like the other guards.

To turn it off, add `guard-web-command` to `ALFRED_CODE_HOOKS_OFF`. It is protective, so the config guard asks you before
that write. Nothing to do beyond the update.

## after 3.26.0 - a page that explains each plan before you approve it

Before a flow asks you to approve a plan, Claude writes one HTML page that explains the plan: what changes, the steps, how each step is tested, and examples. The page sits beside the plan file as `<id>.page.html` and opens offline. Claude writes it again when the plan changes. To turn it off, set `ALFRED_CODE_PLAN_PAGE=0` in `.alfred/.variables`, a settings `env` or the launch environment.

Since 3.29.0 the value lives in `<data root>/variables.json` as `PlanPage`: see the entry 'after 3.28.0 - the stack's variables move to variables.json' below.

Nothing to do in an installed project beyond the update. Report the page and how to turn it off.

## after 3.28.0 - the stack's variables move to variables.json

**The stack's per-project values now live in `<data root>/variables.json`, not in the old variables file (.variables).**
The data root is `.alfred/` unless you moved it. Each key is its env name without `ALFRED_CODE_`, in PascalCase, and the
file is JSON. The env names do not change: a settings `env` block, the launch environment and the docs that name an env
key keep `ALFRED_CODE_*`.

- The key rule: drop `ALFRED_CODE_`, split at `_`, capitalise each part and lower the rest. `ALFRED_CODE_PLAN_PAGE` is
  `PlanPage`, `ALFRED_CODE_DOCS_VERSIONING` is `DocsVersioning`, and `ALFRED_CODE_SCORING_ROUNDS` is `ScoringRounds`. A
  part that starts with a digit stays as written.
- A list is a JSON array: `ALFRED_CODE_AGENTS=claude,cursor` becomes `"Agents": ["claude", "cursor"]`. `Agents` and
  `ScoringOutputs` are the list keys. Every other value is a string, as before: `"ScoringRounds": "3"`.
- `/alfred-code:update` converts the old file. It writes `variables.json`, reads it back and compares each key, and only
  then renames the old file to `.variables.bak`. It never removes the backup. Comment lines cannot move into JSON: the
  run counts them, and the backup keeps them. A line it cannot read, or a mismatch, leaves the old file in place and
  names the problem.
- A project that skips the update keeps working: 3.29.0 reads the old file until the update converts it.
- A `.variables` left beside `variables.json` (an open session on the old hooks wrote it, or a teammate on 3.28.0 or
  older did) merges into it on the next update and is kept as `.variables.bak`, or `.variables.bak.<n>` where that name
  is taken. Each key it moves in is named. A key that differs keeps the `variables.json` value, unless that value is the
  stack's own seed; the run names it.
- To go back to 3.28.0: `mv <data root>/.variables.bak <data root>/.variables`, then install 3.28.0.
- Also delete `<data root>/variables.json` when you go back. 3.28.0 ignores it, but a later upgrade merges the old file into it and keeps its older values.

What you do after the update: at every scope, restart open sessions, since they read the old file until then. At project
and user scope, commit `variables.json` and the removal of the old file. The backup stays on your machine (git ignores
it). A teammate on 3.28.0 or older reads defaults until they update, because 3.28.0 does not read `variables.json`.

## after 3.28.0 - Cursor reads the stack's rules from .cursor/rules

**A project that serves Cursor now gets each stack rule as a Cursor rule file, `.cursor/rules/<name>.mdc`.** A rule with
`paths:` becomes a file with `globs` and `alwaysApply: false`. A rule with no `paths:` becomes a file with
`alwaysApply: true`. The file starts with the stack's marker line, so the stack can tell its own copy from yours.

- Only a project whose saved `Agents` names `cursor` gets the files. The run reads that pick from its own choice, and
  never from a default. A project with no saved `Agents` keeps today's behaviour: the update writes no file and removes
  none, until someone picks Cursor once - in the update's agents ask, or in `/alfred-code:configure`'s agents row.
- Only the copy route (`ALFRED_CODE_HOOKS_VIA_PLUGIN=false`) has a session hook that sends Cursor a rule's text. On the
  default route a Cursor session gets the rule files and nothing else. So there a project with no saved `Agents`, a rule
  with no file and a linked worktree get no rule text. Picking Cursor once fixes the first of the three alone: a rule
  with no file and a linked worktree get no rule text there.
- On the copy route the hook sends Cursor the text of every rule with no marked file, at each session start. A session
  opened in the project folder itself gets no text for a rule whose marked file is there. A linked worktree or a
  subfolder gets the text of every rule, because the files are read only for the folder the session opened. Not
  verified: whether the editor also loads the `.cursor/rules` of a parent folder when it opens a subfolder; if it does,
  a subfolder session gets each rule twice. The file must be a real regular file of 65,536 bytes or less. A link, a
  larger file or a file you made without the marker does not count, and the hook sends that rule's text as before.
- The next update writes a copy you deleted again. To drop one rule's copy, put your own file of that name in
  `.cursor/rules`: the stack keeps it and names it once. To drop all of them, set `Agents` to `["claude"]`: the next run
  removes the stack's copies, and so does an uninstall. A copy that git tracks stays where it is at every scope, and its
  record goes.
- A rule whose `paths:` pattern holds a comma, or whose file would pass 65,536 bytes, gets no file: the stack removes its
  own copy of it. The session hook sends the rule's text on the copy route alone.
- A file you edited is yours: the update keeps it and names it once. A link at `.cursor`, `.cursor/rules` or a rule file
  is left alone, and nothing is written through it.
- A local install keeps each file out of git through `.git/info/exclude`. A file the project's own tracked install wrote
  is not excluded. A linked worktree shares the main checkout's exclude file, so a run in a worktree adds a line
  for each of its files the file does not hold yet and takes none out. The main checkout's run may take out a line it
  does not hold itself, and the next run in the worktree adds it again.
- Grok Build's Terminal UI reads both `.claude/rules` and `.cursor/rules`. In a project that serves both agents it
  reads each always-on rule twice.

What you do after the update: nothing, where `Agents` is saved with `cursor`. Check once, by hand: open a project that
serves both agents in the editor, and ask which rules apply to a `.ts` file. Then open a subfolder of the project and
ask the same: each rule must appear once. The update reports this check as left to you.

## after 3.28.0 - a folder you list outside the workspace opens without an ask

**A folder you list in `AllowWriteOutside` is read and written with no outside-workspace ask from the stack.** The key is
an array in `<data root>/variables.json`, for example `"AllowWriteOutside": ["~/work/shared-lib"]`. Each item is a whole
path or starts with `~`, and the key holds at most 64 items. One bad item makes the guard ignore the whole key, and
status and validate name the item.

- It is read on the next tool call. No restart is needed.
- It counts only in a `variables.json` that git does not track, in a git repository - so in a `local` install. A tracked
  file is a teammate's, and a clone can carry any list. In a project that commits `variables.json`, or has no git
  repository, list the folders in `ALFRED_CODE_ALLOW_WRITE_OUTSIDE` in `.claude/settings.local.json` instead. Where git
  cannot say the file is untracked, the key opens nothing. Status and validate say which case applies. A file tracked by
  a submodule or a nested repository counts as tracked. A `variables.json` that is a link, or sits in or behind a linked
  folder, opens nothing either.
- The config guard asks before a command takes a tracked `variables.json` out of git's index (`git rm --cached`,
  `git restore --staged`, `git reset <path>`, `git update-index --force-remove`), since an untracked file opens its
  folders. On an ignored, untracked file these commands run with no ask.
- It merges with `ALFRED_CODE_ALLOW_WRITE_OUTSIDE`, which keeps working unchanged. One list serves reads and writes.
- It lifts only the stack's asks about reading and writing outside the workspace: the cross-project write guard and its
  read half. The secret, rm, commit and data-class guards, your deny rules, and the memory-folder and record rules still
  run on a listed folder. Claude Code's own prompts stay too. A folder in `permissions.additionalDirectories` (for
  example in `.claude/settings.local.json`) takes no prompt for reads, while edits there still follow the session's
  permission mode. An entry in a project's `.claude/settings.json` counts only after you trust the folder.
- It refuses an item that is a filesystem root, the home folder or a folder above it, a Claude account folder or a
  folder that holds one, a folder inside the installed plugins' code, a folder that holds the project, or a path in
  the other system's form (Windows or POSIX) than this project's. An item that is a link or sits under one - a link to a
  folder not made yet too - opens nothing, and status says to list the folder's real path. On macOS and Windows another
  case of the name is the same folder. The
  `ALFRED_CODE_ALLOW_WRITE_OUTSIDE` variable keeps its old handling, judges a link by where it leads, and is the only way
  to open the plugins' tree.
- A write by Claude that adds a folder to either list asks you first, 'No' recommended. Removing a folder passes.
- To turn it off, remove the key. `guard-cross-project-write` in `ALFRED_CODE_HOOKS_OFF` stands the guard down; a write into the installed plugins' code still asks.

A listed folder is also protected from a whole delete, as the project is: a recursive delete of the folder itself or of
everything in it asks you, and a subagent is denied. This holds for both lists, and for a whole workspace member. A
delete inside such a folder runs as before, except of a folder you list in its own right. On macOS and Linux a link to
one is removed as a link with no ask; on Windows it asks.

Nothing to do in an installed project beyond the update.

## after 3.28.0 - one developer's own agents choice in a team project

**In a project whose `variables.json` git tracks, one developer can choose which agents serve them alone.** The team's
choice stays in that file.

- In `/alfred-code:configure`, pick 'Choose for this machine only' at the agents question. By hand, run the installer's
  `update` with `--agents-mine claude`, `cursor` or `claude,cursor`.
- The value lives in `.claude/settings.local.json` and is never committed. It is not written where git does not ignore
  that file.
- To go back to the team's value, pick 'Use the team's value', or pass `--agents-mine team`.
- 'Change the team's value' at `project` scope still writes the team's key, for everyone to commit.
- A value you set by hand in `.claude/settings.local.json` before now shows as 'yours'.
- A limit: where git tracks `.claude/alfred-code.stamp`, your own choice writes and removes no Cursor rule file, and the
  run says so.

Nothing to do in an installed project beyond the update.

## after 3.28.0 - a workspace root no longer loses its rules

**Who is hit: a workspace root whose child ran an update while `claude plugin list` failed or printed nothing useful.**
The child took the root's rules as its own, and the root's next update removed every one, the security rule included.
Later updates did not bring them back.

- A root that lost them gets the always-on rules back from its update or its install, which says so. That holds with no
  child joined any more, or with the workspace switched off.
- A root that lost them while its `workspace.json` cannot be read and no child is named gets nothing until that file is
  fixed.
- A stack rule the root had picked beyond those is not put back. The update names it where a record still does. Add it
  again with `/alfred-code:configure`.
- A root that has not run its own update since the child's run keeps all its rules, a stack rule included.
- A child updated before such a root keeps its always-on rule files until the root holds them.
- A rule you dropped stays dropped. A project that is no workspace root is left as it is.

What you do after the update: run `/alfred-code:update` at the workspace root, then in each child.

## after 3.28.0 - a commit your prompt asked for no longer stops on what it told the run to leave out

- A message that asks for commits now keeps its consent beside 'do not commit <path>', 'no <path> in the commit' or 'do not
  include <path> in commits'. A commit that takes in that path still asks. The same forms with secrets, credentials, keys,
  tokens, passwords, generated files, build output or node_modules, and rules about the message's text ('no attribution in
  commits'), keep the consent too.
- A small commit (2 files and 15 lines or fewer) now also passes on a COMMIT-GATE receipt that quotes an earlier message
  of yours, where the quote or the picked label asks for the commit and is found in the session. A receipt written inside
  the commit command needs the same proof on a small commit. A refusal in that message or a later one
  still holds for that receipt, and so does a path you left out in any message: ask for the commit again, naming the
  path ('commit .env too'), and the receipt quotes that message.
- A review waiver ('skip the review') no longer counts as your word to commit a small change.
- Your newest message now binds a large commit too. A receipt no longer opens it where that message refuses the commit or
  leaves out a file it takes in.
- A long message, such as one with a pasted screenshot, is now read like any other. Before, an older message was read in
  its place.

Nothing to do in an installed project beyond the update.

## after 3.28.0 - auto-run goes on with its own work

- Under auto-run the run now discards, or removes with `--force`, its own work in a worktree it added: work its Write or
  Edit calls made since your newest message, a bare 'yes' or 'go on' included.
- It also writes there, and onto a file it created, with Write, Edit, MultiEdit or NotebookEdit. A file that runs by
  itself or steers something (a shell profile, a hook, a workflow, agent settings) asks even so. A refusal in the words
  the guard knows ends both.
- A request in a prompt opens no outside act by itself. An outside read, create or edit is set aside and listed at the end,
  and the run goes on with the rest. Three cases differ, all told below: `on present` asks you, a harmless read is done
  while you are away, and the lines of a plan you approved are open. A folder you name in `AllowWriteOutside` needs no ask.
- With or without auto-run: a forced `git worktree remove` and a recursive `rm` of a worktree that holds uncommitted work
  now ask. A removal by a bare name that fits no single worktree judges them all, one by a path that is no worktree's
  judges none, and a variable the command only fills from `mktemp` judges none. A glob asks only where it can match a
  worktree or a folder above it. An `rm` of a variable is judged by the variable's values, so
  `rm -rf "$d/node_modules"` over every worktree asks nothing. Where a value cannot be read, it asks about every worktree where the command lists them, else about none for a word under a folder away from
  every worktree, else about those whose own folder the `rm`'s word names, else about those whose folder above the command
  names. Not read: `xargs`, `find` with a test or `-exec`, `trash`, an interpreter's delete, PowerShell
  `Remove-Item`, a script, `rm -rf <tree>/src`, a `$DIR` set before the command, another repository's worktree deeper than
  one level, and a `chmod` where `core.fileMode` is false.
- The stack's own `.alfred/statistics/` and `.alfred/state/sessions/` in a worktree are no work. Any other ignored file
  under `.alfred/` still asks, by name.
- A broken install asks where it used to pass: a write past the workspace when the write guard's own code does not load,
  and a forced `git worktree remove` or an `rm -r` of a worktree when the worktree check does not load. Where the write
  guard's code or a shared reader (`shell-writes*`, `hook-prelude*`) does not load, a file tool inside the project and
  one plain reading command (`ls`, `cat`, `grep`, `git status` and the like) still pass, and the rest asks, naming the
  file. Say yes to the plugin update: it repairs the install. With an empty reader file the secret guard also holds
  shell and file calls.
- A question you type mid-run is answered, and the run then goes on. A 'stop' you take back with a message whose last part
  says go on or continue no longer ends the run; 'continue tomorrow' lifts nothing. `/model` or a `!` line leaves your
  'ask me questions' standing.
- Removing unused code stays answered when the code has a name, except a name with a guard word in it (auth, guard,
  permission, security, backup), or an ALL_CAPS constant. Praise keeps a plan approval, and so does 'never mind' about a lint, a typo or a comment. A held approval is
  shown to you, and a no to the build beside a seat pick in one ask holds it.
- Changing a repo, gist, bucket or package to public, and an ask whether I may run a migration, script or server
  command on production or read a token or the keychain, now wait for you. A label that opens with 'yes' or 'allow' counts as its question.
- A park no longer promises a prompt where none can come: guard level low, or `ALFRED_CODE_GUARD_ASK=0`.
- A picked label in another language still opens no commit or push; the refusal now says to add an English act word.

## after 3.28.0 - asking to produce or make a pull request now opens its push

- 'produce a PR' and 'make a PR' count as your request to publish, like 'open the PR', when the whole message is that
  request: 'make a PR', 'commit and make a PR', 'can you make a PR?', with at most a 'thanks' or 'looks good' beside
  it. Any other sentence, a quote or a condition keeps the push closed. A picked 'Make the PR' counts too.
  'prepare a PR' still does not: it can mean the text only, and the refusal names what to say instead.
- 'do not produce a PR' and 'make no PR' open no pull request; a plain 'push' beside them still counts. `gh pr create`
  and `glab mr create` are now refused then too, until you ask for the pull request.
- Your newest no stands where it names what the call does: 'do not push yet' after 'push it' refuses until you say push
  again, and 'don't merge' refuses only a merge. A past tense or a remark about someone else refuses nothing. A bare
  'stop', 'wait' or 'no' refuses all when it is your whole message or its last part, until you say yes or go on.
  'don't push to main' refuses only a push that can reach main, and 'no release' refuses `gh release create` too. A reason you type when you reject a call counts as your words, for a no only.
- A 'yes' or 'go ahead' beside a commit word asks for no push. 'do not commit' refuses whatever follows it
  with no space ('do not commit.ts files').
- A 'Hold', 'No' or 'Not yet' you pick on a question that asks for the act takes an earlier yes back, a question that
  only mentions it does not, and a hook's own pick never lifts your no. A message the gate cannot read counts as a no
  to a push or a pull request.

Nothing to do in an installed project beyond the update.

## after 3.28.0 - a write through a filesystem server is refused when its guard cannot run

- The write guard's and the config guard's rows for a filesystem server's file tools now block the call when the hook
  fails: it cannot start, crashes or runs out of time. Before, the write went through. Both rows get 30 seconds, up
  from 10, so a slow start refuses nothing. The update puts both on a copy-route install's rows; your own hooks stay
  as they are.

Nothing to do in an installed project beyond the update.

## after 3.28.0 - Node 22.18 or newer

**The stack now runs on Node 22.18 or newer (23.6 or newer in the 23 line). Before, it needed 26.13.1 or newer.** If your
Node serves, you have nothing to do. Node 22.17 and older, and 23.0 to 23.5, still stop, with one line that names the
floor, your Node and the path of the Node that ran. An `nvm use` in another terminal can move
the Node under an open session, and then each hook refuses its call. So that line says that tool calls stay blocked, and
that you act in your own terminal: `nvm use 26`, or install Node 26. A command already running then has its output
withheld, never printed unmasked. The guards on web calls and on subagent calls are wired with `onFailure: "block"`
(the rows in tests/floor-blocks.test.mts). A very long output or data file that the masker cannot read in time is
withheld too.

What you do after the update: 3.28.0 told nvm users to set `NVM_SYMLINK_CURRENT=true` and put `~/.nvm/current/bin` on PATH.
That advice is reversed: take both out of your shell profile and run `nvm alias default <version>`, as the run's warning now says.

The update copies the hooks and skill scripts an install holds again, so they take the new check, and wires the two
guards again.

## after 3.28.0 - the three quality loops become loop-quality

**One command runs the quality loops, by type and by project.** Both `/capture-quality` and `/loop-quality` take `[types] [projects] [target]`.

| Before | Now |
|---|---|
| `/loop-code-quality` | `/loop-quality code-quality` |
| `/loop-architecture-quality` | `/loop-quality architecture-quality` |
| `/loop-test-coverage-quality` | `/loop-quality test-coverage-quality` |

- The short words `code`, `architecture` and `tests` name the same three types, and a target follows the type: `/loop-quality code src`. The staged run is `/loop-quality code staged`.
- **`/loop-quality` with no type runs all three.** Before 2.5.0 that name was the code loop alone; type `/loop-quality code` for it.
- A code run first draws the architecture map where it is missing or stale (`capture-awareness architecture`). The old code loop never did.
- In a workspace root the command asks for the projects, or takes them typed: `/loop-quality code app, backend`. `all` is every included project.
- `.` is the root's own code, for a root that holds source beside its projects: `/loop-quality code .`. `all` does not hold it.
- It commits only where you type it or say yes: `/loop-quality all commit after each type`.
- An open RESUME BLOCK of an old loop: type the new command with the same target. It starts at round 1 again: the old block's round count is not carried. For a staged one type `/loop-quality code staged`, then say in a message of its own to go on from `RUN-STATE.md`. Your quality docs, decision log and `loops/` prompts are unchanged.
- `skillOverrides` for the three carry over only where all three held the same value. A key whose old skill stays on disk (yours, or tracked in git) stays too. The value is carried only by the update that first installs `loop-quality`: a key you delete later stays deleted. Beside your own `loop-quality`, at any scope, no key is written under that name. An override in your account settings is yours to rename.
- A `permissions` row such as `Skill(<old loop>)` is named with its new spelling and left as it is: edit it yourself. A row whose old skill stays on disk is not named.
- A copy of a renamed or retired skill or seat that the stamp lists, or that carries the stack's heading, with no hash of it, is moved to `<data root>/backup/<date>/`, not deleted, and the log names both places. Where the live copy cannot be removed after the copy, the log names the backup. Your own skill or seat under such a name stays, and so does any copy the stamp does not record under a retired name.
- `/capture-quality <word>` where the word is no type and no path is now refused with the types named, in place of a run of all three.

## after 3.28.0 - two permission modes are no longer set for a project

**`/alfred-code:configure` and `/alfred-code:init` no longer offer or write `auto` or `bypassPermissions` for a project.** Neither mode takes effect from a project or local settings file. Set one in your account's `settings.json`.

An earlier run may have left one in this project's `.claude/settings.local.json`. The update leaves it as it is. What it does now:

- `bypassPermissions` - it does not take effect from that file, but it still acts. Where no other settings file sets a mode, a terminal session here starts in Manual, not in the built-in default.
- `auto` - it does not take effect from that file. A session here starts in the mode another settings file sets, else in the built-in default.

To change it, run `/alfred-code:configure` and at step 9 choose `default`, `plan`, `acceptEdits` or `dontAsk`. To drop it, delete `permissions.defaultMode` from `.claude/settings.local.json` by hand.

**`/alfred-code:update` now takes three things after its name:** `--docs-versioning git|local`, a request for it, and `add` or `drop` with item names. It stops on anything else.

## after 3.28.0 - switching the core plugin off now asks on a project or local install

**`claude plugin disable alfred-code` with no `--scope`, and `claude plugin disable --all`, now ask on a project or local
install.** So do `claude plugin rm`, an `uninstall` that only an `enable` follows, and any of these in brackets or in `$(...)`.
Before, the config guard read a missing scope as user and said that the guards stay up, and the CLI then switched them off.
Answer the ask: yes only where you want every guard off. A `disable` and an `enable` of the core in one command, joined by
`&&`, still pass, and so does a reinstall at one scope.

Nothing to do in an installed project beyond the update.

## after 3.28.0 - the guards see what they missed, and a linked settings file stays a link

**Some commands that passed with no word now ask, or are denied, as their plain spelling already was:**

- a push in a Makefile of up to 1,000 targets (256 before), and a recipe that deletes `$(HOME)` or a folder in it. A
  recipe that writes there (`cp x $(HOME)/.local/bin/x`) asks as `~/.local/bin/x` does;
- a `printf` of more than 1,000 words into a shell or into a script that then runs, and text behind a `\c`;
- a release or merge call by `curl` with `--data-ascii`, `--url-query`, `--proxy`, `--preproxy` or `--referer`;
- while you are away, an edit of the file your `settings.json` links to.

**Some settings now work as written:** a `watch.json` source root spelled `.`, `./` or `./src`, a server name with
capitals in `.alfred/forge-lexicon.json`, and a settings file saved with a byte order mark.

**The update and the uninstall keep a `settings.json`, `settings.local.json`, `variables.json` or `.mcp.json` that is a
link,** and write to the file behind it. A file they cannot write is named. A move from `local` to `project` scope that
cannot write one of its files now stops and says which; free the file and run it again to finish the move.

Nothing to do in an installed project beyond the update. A link an earlier update replaced with a file does not come back:
make it again by hand.

## after 3.28.0 - a project that serves Cursor gets its instruction file where Cursor reads it

**Cursor reads the root `AGENTS.md` as the project's instructions.** It reads no `.claude/AGENTS.md` for the whole
project and no `CLAUDE.md` at all. Claude Code reads an `AGENTS.md` at either place. The place is the project's: its
agents answer (`--agents`), or its saved `Agents`, names `cursor`. A default is no pick, one developer's own choice
(`--agents-mine`) moves nothing, and a project that serves Claude Code alone sees no change.

- A new install with no place answer now seeds `AGENTS.md` at the root, not in `.claude/`, in such a project.
  `--instructions-at claude` keeps `.claude/`. At `local` scope, a run that puts an instruction file at the root says
  that git shows it: it is yours to commit or to exclude.
- The place question of `/alfred-code:init` and `/alfred-code:configure` then recommends the root, and recommends moving
  files that are in `.claude/`, where the file is or will be an `AGENTS.md`.
- Where Cursor serves you and the project has an instruction file and no root `AGENTS.md`, each install and update
  prints one `instructions: Cursor ...` line with what changes that. Where the project does not name `cursor`, it says
  that the place is the team's choice. `/alfred-code:update` passes it on, a workspace child's too. Nothing is moved or
  renamed unasked.
- A child in a workspace still gets `.claude/AGENTS.md`, so its run prints the line.
- A seed is no longer written through a link, a move or a rename no longer replaces one, and a relative link is no longer
  moved: the run says so.

What you do after the update: nothing, unless the line shows. Then do what the line names. The flags it names are the
installer's own `update`, not `/alfred-code:update`.

## after 3.28.0 - time estimates for your own work, made for your experience

**A new library skill, `habits-dev-time`.** `/habits-dev-time`, or words such as 'estimate my work', asks one round of four questions and prints
the hours the work would have taken you: a table per ticket without AI help and with 25%, 50% and 75%, a dev-log, and a commit message where
asked. It writes to no tracker and commits nothing. `/alfred-code:update` offers it once with the other new items.

- It estimates for you by two lines of free text, `ALFRED_CODE_DEVELOPMENT_EXPERIENCE` and `ALFRED_CODE_PROJECT_EXPERIENCE`. The skill asks once,
  at its first use, and a skip is kept as `unknown`. `/alfred-code:init` and `/alfred-code:configure` ask too.
- Your own values stand in `.claude/settings.local.json`, at every scope, and no update moves them. A team can keep its values in
  `.alfred/variables.json`. `status`, `validate` and `variables.js show` print the length of a value, never the text.
- The time with a project is that project's alone: a joined child never reads its parent's.
- `dev-log-convert` makes no estimate from a repository any more. It takes the notes of an estimate as they are.

What you do after the update: nothing. Pick the skill in the update's ask, or later with `/alfred-code:configure`.

## after 3.28.0 - auto-run takes `on present` and `on away`, and a mode command acts during a run

**`/alfred-code:mode:auto-run on present` shows you each question about the project and each guard ask, and parks nothing. `on away`
finishes without you.** A plain `on` still answers the project's questions, and reads whether you are there from your last 10 minutes: in the
first 10 minutes a routine guard act is parked and asked when you write again, and a critical one is asked.

- With auto-run on and you away, the stack now does a harmless act by itself, such as a plain read in another project, and lists it
  at the close. Before, each such act was parked. A credential place, a settings file, a push, a merge and a publish still wait.
- A typed `on away` is also your word for local commits: never for a push, a merge, a tag or an amend of a pushed commit.
- A plan can name what it needs outside the project, in `Outside: read`, `Outside: write` and `Act:` lines. Your own approval in this
  session opens those lines for a day at most, never the run's. An `Act:` line is one run of that exact command, and most later
  messages of yours close it. `Outside: write` lifts the stack's guard alone: while you are away, a permission prompt still parks
  the write.
- The four mode commands act at the next tool call while Claude works. From another device a command can wait for the turn's end.
  Typed as a plain message, such as `auto-run off`, a mode acts at once. After auto-run is switched on, the run goes on with what waited.

What you do after the update: nothing. To keep harmless acts parked, add `permission-park:away-acts` to `ALFRED_CODE_HOOKS_OFF`.

## after 3.28.0 - say what to change after a setup command

**`/alfred-code:configure add angular-material skill` makes that change and asks only about it.** The same words work after `init`,
`update` and `validate` (`add` or `drop`, names, and a kind such as `skill` where a name is in two). `uninstall` takes names to drop,
and `status` takes the part you want to see. A name the stack does not know, or a drop that something else needs, is asked about with
the names in it. An uninstall by name still asks before it removes anything.

What you do after the update: nothing. A command with no words walks its areas as before.

## after 3.28.0 - a child project reads its workspace with no prompt

**A project joined to a workspace no longer asks before it reads the workspace's files.** The update writes one allow row for the
workspace root into the child's `.claude/settings.local.json`, with a deny for each secret file pattern and for each `Read` deny the
settings of a folder above the child hold. It grants no write.

- No row is written where the root is or holds your home folder. None is written where a folder above asks before a read, or has a
  deny that cannot be carried exactly; the run then prints one line.
- A deny you add to the root later reaches the child at the child's next update.

What you do after the update: restart sessions that are open in a child.

## after 3.28.0 - an edit that changes layout alone is refused

**A new hook, `guard-layout-edit`, refuses an edit that only moves line breaks, spaces or a trailing comma.** It refuses once: the
same edit sent again passes. It judges Edit and MultiEdit, not Write. It reads TypeScript,
JavaScript, C#, Java, Go, JSON and CSS, and passes whatever it is not sure of. Ask for the layout in your own words and it passes. At
a commit, `habits-commit-checkpoint` names such changes and can put them back.

To turn it off, add `guard-layout-edit` to `ALFRED_CODE_HOOKS_OFF`.

## after 3.28.0 - Claude looks at what is saved before it proposes or agrees

**Before a proposal, or when you doubt an answer, Claude now searches what the project already holds.** For that search each session
record keeps what you asked and the turn's last reply, for the newest 40 turns.

- The record stays on your machine. No chat words are saved where git does not ignore the records folder.
- A line that holds a credential word is not saved, and known token shapes are masked. A secret in plain words with none of these can
  stay: do not type one into a chat.

What you do after the update: nothing.

## after 3.28.0 - the guards ask for less, and read a yes more exactly

**Everyday commands that asked for no reason now pass:** a delete named in a comment, a search pattern, a printed line or a commit
message, and the dry run of a force push. On a slow machine the shell and file guards refuse a call after 10 seconds for each guard in
their set, 110 for a shell call and 100 for a file call, and Claude Code cuts them off at twice that.

**A yes opens only what was asked.** A picked option or a typed answer opens a commit, a push or a merge only where the question,
the option you picked or your own words name it. A pick opens a deletion on a remote only where the question names the branch.
A push question that names a branch opens that branch alone.

**Some commands now ask that passed before:** a discard of changed files handed over through `xargs`, `find -exec` or a list, a download
redirected into the project's settings file, and a `cd` into a folder that is not there before a discard. The password guard also
withholds a `.env` file printed from a folder that the command moved into through a variable or `$(...)`.

**A path is judged by where it really leads:** a read or a write through a link in the project that leads outside now asks, as the
same path typed out does. On a Mac a path under `/System/Volumes/Data` is read as the plain path it is. A command that names a `.env`
through a folder, a glob or a finder has its values hidden, and is refused in the background, where nothing can hide them.

What you do after the update: nothing.
