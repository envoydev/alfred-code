# /alfred-code:update - the slow path and the rare branches

`update-walk.md` holds the fast path every run takes (steps 1-3) and `update-close.md` steps 6-8; this file is read -
in ONE Bash `cat` - only when one of its cases applies: a non-empty prune list (steps 4 and 5), a `--docs-versioning`
value in the user's own invocation, an unknown delta (`changed: unknown`), or a `guard-*` hook still absent after a copy-route run. Each section says when it applies; the rest of the run
stays in those two.

## 4. Pruning path - confirm once, then refresh + prune

An empty prune list reaches this step on `changed: unknown` alone (no stamp, so no delta to count). With nothing to prune there is nothing to confirm: say the file delta is unknown, skip the ask and go on as on 'proceed' below, then continue as step 3 does after its installer call - the post-install read (the log passthrough and its one grep), its `--log` call, the fit check and the cascade, and the copy route's `installed-only: adopting hook` lines - and then step 6.

The installer reads the install back itself (`--installed-only`), so the ask below needs only the compare.

Show the version delta, the refresh counts by category (step 2's `changed-here:`), and the NAMED prune
list - each detected migration with its why. Ask ONE question through AskUserQuestion:

```ask
Refresh and prune? <the version delta and refresh counts>; prune: <each migration's path and why>. The copies the release retired or renamed go either way.
- 'Refresh and prune (Recommended)' - the installer refreshes, then step 5 removes what the migrations name
- 'Refresh only' - no migration removal; the stack's own retired and renamed copies still go
```

The answer governs those removals alone: 'refresh only'
means step 3's installer run and no migration removal, while the copies the release retired or renamed go
either way - the installer prunes the stack's own on both answers, so the ask says so in one clause and
never offers to keep them. For example:

```
alfred-code 0.1.0 -> 0.2.0 - refresh: 12 skills, 9 agents, 6 rules, 3 hooks
prune: .claude/hooks/inject-code-style.js (migration: style delivery moved to a generated rule)
```

On 'proceed': with a `rescan:` row run `update-workspace.md`'s joins first, and with a `nested:` row answered 'Remove the nested
install' its removal, as step 3 does; then run the installer exactly as in step 3 - its `--add` already carries every `renamed`
row's new name (the old copy is on disk, the new one is not yet, so the read-back alone would lose
it) and every offer the step-2 ask took. A removed name needs no flag - this release
does not ship it, so the read-back cannot carry it - and the installer prunes its copy; step 5 deletes only
what the migrations name. Never rebuild the
selection from a disk inventory on the Node seed: on the plugin routes `.claude/` holds only the
library copies, and a selection built from it switches off every seat an enabled entry carries (the Phase 8
read-back exists for exactly that). The first update past 2.1.0 is the one that moves an install
across (history, from 2.0.x; since 2026-11-23 no core carries a seat, and every route links or copies the picked ones):
its stamp has no `seats-route:` line, so the read-back goes by what the 2.0.x core carried -
the always skills become copies and the seats it ran become copies too, with no seat denied (an edited seat copy is kept and named, and so
is a tuned one - a `model` / `effort` other than the stack's); the installer says it in one `installed-only: the stamp
predates 2.1.0` line (and one `agent kept:` line per kept seat copy, naming its pins and that it is
dispatched by its bare name - the capabilities rule's seats line is re-spelled to match, and every seat is named
bare, as each picked seat is a linked copy). Quote each `agent kept:` line in the report: deleting the copy is how the
user takes the stack's seat back. A `required:` line (a dependency the new release introduced) is auto-kept and
reported. An `unknown:` line is NEVER prune evidence: a skill, agent, rule or hook the user wrote
prints exactly that way, and the installer leaves every one of them in place (it only replaces the names it ships; a hand-added `.mcp.json` server is never
touched). It is excluded from the emitted selection and nothing more - list it in the report as
`kept - not a stack item`. Only the compare list and the migrations prune. Blockers stop the run with their fixes -
never update past one; warnings are listed and passed.

## 5. Prune

Delete each item on the confirmed list, showing every command before running it. A deleted hook
also loses its wiring (`.claude/settings.local.json`, or `settings.json` on an older install) in the same pass - show that edit too (a
migration entry's `unwire_settings_hook` names exactly which entry goes - `<file>::<Matcher>`
scopes it to ONE matcher when the file stays wired for its other events, and a
`settings_hook_wired` detect matches on that wiring being present rather than on a file;
parse-edit-rewrite,
never regex, never touching other wiring). A migration's `then` line goes in the step-7 report
as a next step - run nothing on the user's behalf. The joins and a `nested:` removal ran before the installer call above. With a
`rescan:` row in the plan, run `update-workspace.md`'s fit check now. With a joined child below that this run did not join and a non-empty `$TMP/added.txt`, run its re-check on the added items too. With `$TMP/plan.txt` naming a child, or a `rescan:` row that joined, run `update-workspace.md`'s cascade call now -
the same call on either answer. Then step 6 of `update-close.md`.

## Flags the user's own invocation names - `--docs-versioning`

`--docs-versioning` is passed ONLY when the user's own invocation names a value (`/alfred-code:update
--docs-versioning local`, or 'switch docs versioning to git') - never asked for, never inferred. The
installer writes it into `<data root>/variables.json` (key `DocsVersioning`) over the current value and prints one `variables.json env:
ALFRED_CODE_DOCS_VERSIONING <old> -> '<new>'` line; any other value is refused before anything is written. Without it, the key is
only seeded when missing. `--memory-level` left with the memory server in 2.10.1: the installer accepts it and
ignores it in one line.

## A guard hook still absent after a copy-route run

Hooks are an all-or-nothing layer on the `--installed-only` path: an install that HAS hooks receives every
hook the release ships, and the run logs `installed-only: adopting hook <name>` for each one. A hook the user
DROPPED is not resurrected - the stamp records the catalog each run shipped, so 'shipped then, absent now' reads
as a deliberate drop and is left out, logged as such. Put adoption through AskUserQuestion only when the installer
did NOT adopt it - a `guard-*` ENFORCEMENT hook still absent after the run (the derivation fell back, or it was
dropped before):

```ask
Adopt <hook>? <what it blocks, from its header's first lines>. The update did not add it.
- 'Adopt now (Recommended)' - copied into .claude/hooks/ and wired as the installer wires it
- 'Leave it off' - it stays absent; /alfred-code:configure adds it later
```

On 'Adopt now' copy it from `$TMP/repo/stack/hooks/` into `.claude/hooks/` and wire its
matcher entries into `.claude/settings.local.json` exactly as the installer's hook step does. To author that ask, read the hook's
own header comment and nothing else (`head -8 "$TMP/repo/stack/hooks/<file>"`) - every guard states what it blocks
in its first lines; reading the hook to understand it cost 3.6k tokens and the session's largest context spike in
one audited run, for a one-sentence question. (Measured, and the reason the layer became all-or-nothing: the
v0.2.20 commit gate reached zero of three consuming projects - every update surfaced it as an FYI the user exited
past, while the same updates refreshed the rule text the hook exists to enforce.)
