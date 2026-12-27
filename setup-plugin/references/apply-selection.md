# Applying a selection - steps 10 and 11

`/alfred-code:configure` and `/alfred-code:uninstall` read this file in one `cat`: the check, the plan, the installer
call and its report.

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
`files=none` / `none`, asked before the delta:** read `"$TMP/repo/setup-plugin/references/instructions-place.md"`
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
inside `permissions`; 'keep it as it is' writes nothing. For `acceptEdits` or `plan`, `configure.md`'s step 11 holds the call:
run that one instead. An exit 1 - a settings file that is no JSON object, or a link - ends the write: report the
line it printed and write nothing by hand.

### 11a. Plugin settings - apply the step-7 answer

walk.md's Plugins layer, run after the installer block and before the follow-through line: re-run
`node "$TMP/repo/scripts/plugin-settings.js" --catalog "$TMP/repo/meta/plugin-settings.json" --config-dir "<account dir>" --installed <kept plugins csv> --apply` (`<account dir>` as walk.md writes it; plus `--replace` for the
overwrite answer) and paste the closing `applied:` line, plus the `backup:` line right after it when
one is printed (the account `settings.json` was copied to `settings.json.bak.<time>` before this
run's first write to it). A run that dropped the plugin asked
nothing at step 7 and applies nothing here.
