---
description: "RECONCILE an existing Alfred Code install to THIS project - detect its stacks, then offer to remove what an absent stack brought and add what a detected stack is missing, layer by layer and on your consent, with a cited judgment review and an install audit at the end. Takes item names to add or drop; picking by area is the sibling configure command; a refresh is update, a first install init."
argument-hint: "[add|drop <names> [<layer>] ...]"
disable-model-invocation: true
---

# Validate Alfred Code - reconcile the install to this project

You are reconciling an Alfred Code install against the project it sits in: removing artifacts whose
framework is absent and offering the detected stacks' artifacts that are not yet installed. Same
discipline as the sibling commands - drive it interactively, walk one layer at a time, show the
evidence/prerequisite before acting, never add or remove without consent. `stack-select.js` does
the deterministic work; you orchestrate.

**The words after the name, checked before any call.** `/alfred-code:validate drop dotnet-testing skill` answers the
layers it names; the run reconciles the others. A flag, words that hold no `add`, `drop` or `remove` verb, or a character
outside letters, digits, spaces and `. _ : @ , = + -` stop the run before the first tool call. Print this line:
`usage: /alfred-code:validate [add|drop <names> [<layer>] ...]`
then one line naming what was typed, and end the turn. A script reads the rest of the line at the end of step 1, and stops
on the same line.

**THE PLUGIN CACHE IS THE SNAPSHOT - the common run downloads nothing but a newer release** - read `${CLAUDE_PLUGIN_ROOT}/setup-plugin/references/source-protocol.md`
in ONE Bash `cat` before step 1 and hold the whole run to it: resolve the snapshot once into `$TMP/repo` - copied from the newest valid plugin-cache entry, downloaded only when there is none, use
`stack-select.js` / the graph / `recommendations.json` / the installer from that snapshot, hand
the installer `--source "$TMP/repo"` in step 10, and remove `$TMP` per the 'Clean up' section on
EVERY exit path. Its 'Narrate, don't trace' section governs every tool call: one quiet call per
recompute, no pasted tool output except the step-11 reports pasted verbatim, one narration line between steps.

**Every scope.** A project, user or local install keeps its stamp, its library copies and its
settings in the project's `.claude/`, so validate reconciles all three the same way - there is no
account-only install to refuse. Find the install with `node "$TMP/repo/scripts/install/stamp.js"
state .`, which reads the install records the hooks read (`alfred-code.stamp`, a copied
`hooks/docs.js`) in this repo, its git top level or a worktree's main
checkout - never `.claude/skills` or `.claude/agents`, which a plugin-route install may not have:
`not-installed` -> stop and route to `/alfred-code:init`; `worktree-of-installed <main>` -> print exactly 'This is a git worktree of <main>, which holds the install - run /alfred-code:validate from there' and stop - a worktree shares that checkout's install, and nothing is written into this tree, or into that one from here; `legacy-unstamped` (a legacy copy-route install that never wrote a stamp) -> stop and route to
`/alfred-code:update`, which reads its picks off disk and writes the stamp first; `installed` / `initialised` -> go on. Every installer call below carries its scope inline: its own call `node "$TMP/repo/scripts/install/stamp.js" scope .`
runs first, and the word it prints is written as the `--scope` value - the same script, reading the stamp, a `global` line as `user`, anything else as `project` - passed to every
installer call so the read-back and the apply read and write the settings file that scope uses
(`.claude/settings.local.json`, the stack's settings file at every scope, laid over `.claude/settings.json`;
a stack row is written back to the local file). One installer on
every OS.

**The context gate.** This run needs no conversation context, so a loaded session is worth leaving. Run the state call with the gate behind it, in one Bash call: `; node "$TMP/repo/scripts/context-gate.js" --walk validate`. After the state word it prints one `context:` line. Read the line only on `installed` / `initialised`.
- On `ask`, put the ask through AskUserQuestion, quoting the line's figure (the line `context: earlier guided walk - ask` has none: say that an earlier guided walk ran in this chat): run in a fresh session (Recommended), or run here. A turn where the fresh-session hook already injected that ask gets the ask whatever the line says.
- On `skip`, start step 1 with no word about it.
- Every answer names its next action. Fresh session: remove `$TMP` as the 'Clean up' section says, give the paste-ready one-liner and end the turn. Run here: run `node "$TMP/repo/scripts/walk-answers.js" record --root . --run-here`, then start step 1 now - the gate then skips for this session. Not now: remove `$TMP`, say what is owed and end the turn. If a redirect displaces the ask, re-offer it once.

**Every ask in this run goes through the AskUserQuestion tool** - concrete options, the recommended one
marked, free text via Other; a prose question or a bare stop-and-wait is invalid. A plain-text option list is
the fallback only where the harness lacks the tool.

**House voice in every line this run emits** - narration, tables and the asks alike: single
dashes, never em-dashes, and single quotes in prose. A fresh or refreshed install may have no
`alfred-interaction.md` rule loaded at all, so this command's own text is the only place
the voice can come from.

## The ladder - announce every step

Eleven user-facing steps; the machinery between them runs silently. One banner line before each - all
eleven, every run, in order: a step with nothing to do prints its banner with ONE line saying why
(`[step 6/11 - hooks] nothing to reconcile`), never a skipped one. The layer-table guard denies
the next ask after a gap in the numbers:

```
[step 3/11 - rules] reconcile the rule layer · next: agents
```

1 find + inventory · 2 detect stacks · 3 rules · 4 agents · 5 skills · 6 hooks · 7 plugins · 8 environment · 9 judgment review · 10 apply · 11 post-check

## Do not

- Do not add or remove on a detection the user disputes, and never act on a layer without its
  consent round - the evidence line and the per-layer consent are the whole safety model.
- Do not touch a deliberate non-stack extra, an always-baseline item already installed, or a shared
  item whose owning stack IS present - the tool already excludes these; never second-guess it.
- Do not act on a `no-evidence:` advisory - it is information, not a removal candidate; package
  absence is weak proof (vendored code, a preinstalled skill for planned work, a scan miss).
- Do not act on a DORMANT advisory without an explicit user request, and never present dormancy
  as a removal argument - occasion-bound machinery earns its place on the occasion; cite the
  item's own description, not an invented usage frequency.
- Do not propose a judgment drop or add without its gate evidence - the corroboration trail
  (named greps with their zero or quoted-positive hits, the skill's own exclusion check) or the
  verbatim-quoted conflicting rule with its source - and never put a JUDGMENT row in a signal-tier
  table - the two have different reliability and the user must always see which is which. A
  judgment add additionally needs a trail the run itself surfaced - never a speculative catalog
  sweep - and an overlap drop additionally needs the survivor's gap named: a 'redundant' claim
  that cannot say what the drop candidate uniquely does has not finished the analysis.
- Do not skip the prerequisite gate before an install, and never remove what a kept item still
  needs. Do not paste tool output (except the step-11 reports, verbatim) or leave `$TMP` behind on any exit path. Do not commit anything.

## 1. Find the install and inventory it

Confirm the install (above), then **inventory the installed set through the
installer's own read-back**, exactly as configure does - never by hand, from disk or from memory.
It is the SAME read an `update` writes back, so a seat or hook the user switched off stays out of
it (a hand inventory unioned what the plugin entries carry, and the apply switched every such seat
back on). One call from the snapshot, on every OS and seed - a `--print-plan` run writes nothing:

```bash
node "$TMP/repo/scripts/install/alfred-code.js" update --source "$TMP/repo" --scope <scope> --installed-only --print-plan --plan-out "$TMP/installed.json" > "$TMP/plan.out" 2>&1
```

`$TMP/installed.json` is the `--installed` input for the walk: `{rules, agents, skills, hooks,
plugins, plugins_disabled, answered}` in catalog names. **Each plugin carries its SCOPE** (`{name,scope}`), because an uninstall is
scope-addressed: a removal ask naming only the plugin lets the user consent to a project-local drop
and get an account-wide one, and the wrong `--scope` fails with `not installed in project scope`.
**A plugin the listing marks `disabled` is a THIRD state, not an absence:** it sits in
`plugins_disabled` and OUT of `plugins`, so the walk neither proposes installing what is already on
disk nor removing what the user parked; `parked_plugins` is
its catalog part. `left_out` lists what the user switched off - an item of a parked
retired entry (and, on a stamp still on the old core route, a denied seat) - as selection lines, which `--missing` counts as present: never proposed back. Three
signals in `$TMP/plan.out`, never printed to the user: `error: --installed-only found nothing
installed` means there is no install - route to `/alfred-code:init`; `plan routes:
skills=<plugin|copy> hooks=<plugin|copy>` names the routes; `plan answered:
hooks=<yes|no> agents=<yes|no>` says which off-states the read found evidence of - `agents=no` with
`skills=plugin` means the plugin listing could not be read or the core entry is parked: stop and
report which, since every carried seat would read as missing; `hooks=no` means the hooks layer is
not reconciled this run.

Then check the LIBRARY copies now, before anything writes - every skill, agent and RULE copy the
stamp hashed (no plugin carries a rule, so the whole rules layer is library). The apply in step 10 is
an installer run, and it overwrites a copy edited in the project:

```bash
node "$TMP/repo/scripts/library-check.js" --project . --source "$TMP/repo"
```

Paste a `drift` row to the user in this step's report, with what it means: the step-10 apply and
every update overwrite that copy, so the edit belongs upstream or in a skill of the project's own.
An `invalid: N stamp name(s) ...` line is a finding too (the check exits 1 on it): the stamp names
an item that failed the name check - a hand edit or a bad merge - and the check withholds the name
rather than joining it into a path. Report the count and route it to `/alfred-code:update`, whose
next stamp rewrite drops it; never go looking for the withheld name. An `unrecorded: skill <name>`
line is a stack copy made before the stamp recorded skills (its heading is one the stack shipped):
the step-10 apply takes it over, so name it with the drift rows. The layout rows (`native-rule-*`,
`link-*`, `seat-deny-left`, `exclude-drift`, `agents-shared-repo`) print here too: step 11 says what each
means, and this report names them with the drift rows. Step 11 runs the same check again
over the result.

### A line with items - read before step 2

Only where items were typed after the command's name. Read `"$TMP/repo/setup-plugin/references/typed-change.md"` with one
`cat`, and run its call as `--for validate`, in a joined child after that file's read of the parent and with
`--inherited "$TMP/parent.json"`. At `asks: 0` it has written `$TMP/accepted.txt` with the line's own rows. On `settled: none`
say that nothing of the line is left, and go on as with nothing typed. The line changes four things below:

- **A layer on the `settled:` line** prints its banner and its table as a report, then one line,
  `<its add: and drop: rows> (your request)`: its reconcile ask is not put, and nothing else of that layer is added or
  removed. A judgment row of such a layer is reported and not offered. The close names its other rows. Every other layer is
  reconciled as written.
- **Step 9:** No judgment row undoes the line - neither a drop of an item it adds nor an add of one it drops.
- **Step 10** adds the later answers under the lines the script wrote, never over them, and then runs the call again with
  `--accepted "$TMP/accepted.txt"`. The second call is always made, whatever was accepted: the guard holds step 10 until
  it has printed `asks: 0`.
- **A dropped plugin and a `- from root` row** go by 'What the installer call does not do' of `typed-change.md`, in place of
  the `claude plugin uninstall` of step 10's 'Removes'.

## 2. Detect the project's stacks - and show the evidence

First, which joined children this run includes - ONE call, before the detection read and before any `stack-select.js` call:

```bash
node "$TMP/repo/scripts/workspace.js" include --root . > "$TMP/include.txt" 2>&1 ; grep -E '^(included|set-aside|unasked|below|unattended|!!)' "$TMP/include.txt" && cat "$TMP/include.txt" "$TMP/repo/setup-plugin/references/workspace-include.md"
```

Nothing printed: no child is joined - go on. Otherwise follow `workspace-include.md`, printed with it: the one ask on `unasked:` lines, the detection over `.` and the included folders, and the scan below with its `--children` value.

The install phase's step-3 artifact scan, run first and once: its `stacks:` line is the detected set (never a hand reading of the files), and `stack-detection.md` - what each signal means, init's too - is read with it in the same call. The scan also writes the evidence and judgment rows the audits below read. `--children` takes the value `workspace-include.md` gives: every `included:` and `unasked:` rel, or `none`. A set-aside child is never scanned.

```
cat "$TMP/repo/setup-plugin/references/stack-detection.md" ; node "$TMP/repo/scripts/scan-evidence.js" --root . --catalog "$TMP/repo/meta/evidence.json" --judgment "$TMP/repo/meta/judgment.json" --children "<csv|none>" --out "$TMP/found.json"
```

Then check the set against the one the user confirmed before:

```bash
node "$TMP/repo/scripts/walk-answers.js" check --root . --found "$TMP/found.json"
```

On `stacks: confirmed <date> - <set>` say `Detected stacks: <set> - as you confirmed on <date>.` and skip the ask below - go on to the walk. On `stacks: ask - <set>` go on here: Report the detected set AND, for every stack you will treat as ABSENT, the exact signal you looked
for and did not find (`wpf -> *.csproj <UseWPF>: none`). **This is the veto point** - a
mis-detection (a WPF app on a non-standard SDK, SQL in an odd path) is corrected HERE, before the
walk removes anything on it. Detecting nothing is valid; confirm through AskUserQuestion, and put the CONSEQUENCE in each option's
description, not just the stack list - the answer authorizes removals, and a user who cannot see that
asks about a stack that was never at risk:

```ask
Detected stacks: <the detected set, or none>. Treat every other stack as absent? Its installed artifacts become removal candidates, each still asked about one at a time.
- 'Detection correct (Recommended)' - every detected stack keeps its artifacts; only the absent stacks' artifacts are offered for removal
- 'Dispute' - the next ask names the stack the scan missed; it is treated as present and nothing of it is proposed
```

On 'Detection correct' run `node "$TMP/repo/scripts/walk-answers.js" record --root . --found "$TMP/found.json"`, so the next run does not ask again while the set stays the same. 'Dispute' records nothing.

A 'Dispute' asks which stack, never in plain text:

```ask
Which stack did the scan miss? Each one picked is treated as present, and nothing of it is proposed for removal.
- '<the first absent stack with installed artifacts> (Recommended)' - its artifacts are the ones the walk would offer to remove
- '<each other absent stack>' - one option per catalog key the scan left absent
```

Then walk. Stack names are the catalog keys of
`$TMP/repo/meta/recommendations.json` (`web-angular`, never `angular`) - the tool names an unknown one on
stderr (`unknown-stack`) instead of silently flagging nothing.

Compute the audits ONCE here, right after detection, against the current inventory, quietly - the
two stack-level passes, the evidence gaps, and the judgment lines (the evidence scan, with the
judgment catalog, ran above). This is the only place any of it runs: whatever layer or question comes up later -
plugins included - is answered from the four files this prints, never by hand-reading
`recommendations.json` / `stack-graph.json` / `evidence.json` again:

```
node "$TMP/repo/scripts/stack-select.js" --redundant --installed "$TMP/installed.json" \
  --found "$TMP/found.json" \
  --recs "$TMP/repo/meta/recommendations.json" --graph "$TMP/repo/meta/stack-graph.json" \
  --stacks "<detected,csv>" > "$TMP/redundant.out"
node "$TMP/repo/scripts/stack-select.js" --missing   --installed "$TMP/installed.json" \
  --recs "$TMP/repo/meta/recommendations.json" --graph "$TMP/repo/meta/stack-graph.json" \
  --stacks "<detected,csv>" > "$TMP/missing.out"
node "$TMP/repo/scripts/stack-select.js" --evidence-gaps --found "$TMP/found.json" \
  --catalog "$TMP/repo/meta/evidence.json" --installed "$TMP/installed.json" \
  --recs "$TMP/repo/meta/recommendations.json" --graph "$TMP/repo/meta/stack-graph.json" \
  --stacks "<detected,csv>" > "$TMP/evidence.out"
node "$TMP/repo/scripts/stack-select.js" --judgment "$TMP/repo/meta/judgment.json" \
  --installed "$TMP/installed.json" > "$TMP/judgment.out"
```

A hook prints the rows of these four files for the user under the call, with their state words. Where its note says so, do not paste them again. With no note, paste the rows an ask rests on.

`redundant:` lines = installed, whole owning stack absent, no evidence signal (remove candidates). `missing:` lines =
detected-stack + baseline closure not installed (add candidates), each with `needed by <stack|baseline>`.
`evidence-missing:` lines = the scan found a signal for an artifact that is not installed (add
candidates, the signal as the reason - already deduped against the `missing:` lines by the tool).
`no-evidence:` lines = installed, catalog-listed, no signal found - ADVISORY ONLY, never an action.
`overlap:` / `dormant:` lines (judgment.out) + the scan's `judgment.versionConflicts` rows
(found.json) = step 9's precomputed candidates - carried there, never acted on in the walk.
The tool already excludes shared items, deliberate non-stack extras, already-installed baseline,
anything the scan matched, and the curated `general` set in recommendations.json (artifacts no stack owns: cross-stack skills a
narrow seat happens to preload - e.g. dotnet-data-access - and the project-conditional opt-ins whose
applicability no manifest can prove, e.g. the `related-project-analyzer`
seat, which applies only where the project has sibling repos) - present its output as printed above.

One addition of your own, in ONE call - never by opening the catalog, which is a maintainer file
whose comment alone is 2,000 characters:

```bash
node "$TMP/repo/scripts/update-preflight.js" --snapshot "$TMP/repo" --root . > "$TMP/preflight.out"
```

Read its lines from `$TMP/preflight.out`, as you read the other audit outputs. Its `migration:` lines are the retired GENERATED artifacts (e.g. the legacy inject-code-style
hook) that the stack-ownership model cannot flag, because generated output belongs to no stack.
Each fired entry prints its own indented `why:` / `then:` / `remove:` / `unwire:` /
`env-rename:` / `env-remove:` lines and an entry that did not fire prints nothing. Each detected
entry joins the matching layer's REDUNDANT rows labeled `(migration: <why>)` - the table call below builds that row; removing one also
applies its `unwire:` edit and puts its `then:` follow-up in the report. (The version and diff
lines the same call prints are update's business, not validate's - ignore them here; its `policy-rev:` row is the
post-check's.) An entry acting
on the settings `env` (`rename_settings_env`, `remove_settings_env`) belongs to the ENVIRONMENT
layer instead: a retired key still on disk is a RETIRED row there, reported with its `why`, and
accepting it drops the key - the installers' own env pass does the same on their next run.

## The walk - steps 3-7, one layer at a time

The layer order is the dependency order rules -> agents -> skills -> hooks -> plugins. Per
layer, announce its banner and run the SAME shape:

1. **Show one table**, from ONE call per layer, under the step banner. A hook prints it for the user under the call: where its note says so, do not paste it. With no note, paste it as printed in a code fence:

```bash
node "$TMP/repo/scripts/stack-select.js" --reconcile <layer> --reconcile-redundant "$TMP/redundant.out" --reconcile-missing "$TMP/missing.out" --reconcile-evidence "$TMP/evidence.out" --reconcile-migrations "$TMP/preflight.out" --reconcile-installed "$TMP/installed.json"
```

   It numbers this layer's actionable rows - REDUNDANT (installed, remove?), the fired `migration:` rows, MISSING (not installed, add?; the `evidence-missing:` signal is the reason) and, on the plugins layer, DISABLED - each with its reason. Under the table come this layer's `no-evidence:` lines as PLAIN TEXT - no row numbers, no consent. A line carrying `held by <cat> <name>` is NOT your-call: the kept closure requires it, so present it as locked-by-holder info - its real drop path is dropping the holder via the sibling configure, never a promise this walk can keep. The walk itself never acts on an advisory - step 9 revisits each one with code corroboration and may propose the drop there. The `counts:` line gives the `<n>` and `<m>` of the ask below. A MISSING agents or skills row whose name is one of the user's own copies (the read-back's `own_copies`) reads `MISSING (yours)` and counts apart (`, <k> yours`): the installer keeps that copy and installs the stack's one only on the second question below. A layer with no row prints `<layer>: nothing to reconcile`, any advisory lines and `total: 0`: give its banner the one line `nothing to reconcile` (the ladder's form), skip the consent ask below, and move straight on - do not invent rows.

2. **One consent round through AskUserQuestion** - four options (the tool's cap); a typed answer (`add 2 3`,
   `remove 1`) picks rows by number:

   ```ask
   <Layer>: <n> MISSING, <m> REDUNDANT - apply the reconcile?
   - 'Accept all (Recommended)' - add every MISSING row and remove every REDUNDANT one in this layer
   - 'Add only' - add the MISSING rows; every REDUNDANT one is kept
   - 'Remove only' - remove the REDUNDANT rows; nothing is added
   - 'Skip' - this layer stays as it is
   ```
 Never bulk-act without an explicit choice; a REDUNDANT removal the user
   declines is simply kept. Restate the outcome in one line and carry this layer's accepted adds +
   removes forward.

   `<n>` counts the plain MISSING rows: a `MISSING (yours)` row is never added by this question, whatever the answer. When the `counts:` line shows `yours`, the same AskUserQuestion call carries a second question (the tool caps a question at 4 options, and the layer ask already has 4); with no other row in the layer it carries that question alone:

   ```ask
   <k> of these adds are your own copies of the same name (the MISSING (yours) rows) - move them aside and link the maintained ones?
   - 'Move mine aside and link the maintained ones (Recommended)' - each copy moves to <data root>/backup/<date>/<kind>/<name>, nothing is deleted, and the stack's copy is linked
   - 'Keep mine' - your copies stay and the stack's are not installed; the next run lists them again
   ```

   On the first option each yours row joins this layer's accepted adds and goes to the apply call as `--move-aside '<kind> <name>'` each (`<kind>` is `agent` or `skill`). 'Keep mine' adds nothing for those rows. A typed answer (`move 2`) picks yours rows by number the same way.

## 3-7 per-layer notes

- **Rules** first - a rule's closure pulls agents/skills, so accepting a MISSING rule here means
  its pulled agents/skills already appear as MISSING in their own later layers; the apply step
  re-closes the union, so you never double-add.
- **Hooks** are leaf - REDUNDANT never appears (hooks are always-baseline or deliberate); MISSING
  only if a baseline hook is absent - a removed guard, or the env-gated `instrument-tool-usage`
  on an install predating its catalog entry. On the PLUGIN route
  an accepted add is not an install at all: the name is removed from `ALFRED_CODE_HOOKS_OFF` in the
  `env` of `.claude/settings.local.json`, and the apply step reports it as that edit, not as a copied file.
- **Plugins** - `claude-hud` is an optional pick, never MISSING (the table prints an advisory naming `/alfred-code:configure` where it is absent), and a `claude-hud` the user disabled stays off. The two optional LSP plugins show MISSING only on evidence or when their stack is detected but they were dropped; an LSP plugin with neither a signal nor a detected owning stack is REDUNDANT; any other optional plugin without a signal is a `no-evidence:` advisory, never a removal.
  A DISABLED row's accept action is `claude plugin enable <name> --scope <the install's scope>`, never an install and never an uninstall. A DISABLED plugin the user leaves alone is a deliberate choice and is not re-raised in the close.

## 8. Environment - the stack's values against this release

The one layer that is not an artifact: the values this stack owns - each catalog variable in the project's
`.alfred/variables.json`, and `ALFRED_CODE_HOOKS_OFF` in the scope's settings `env`. Run ONE call and paste its output as it is:

```bash
node "$TMP/repo/scripts/variables.js" env --root . --catalog "$TMP/repo/meta/environment.json" --migrations "$TMP/repo/meta/migrations.json" --for validate
```

It prints the table of the actionable rows - `# | variable | state | now | accept | reason` - as MISSING, OLD NAME, RETIRED, INVALID and LEFTOVER rows, where `accept` is what step 10 writes for the row (`-` where nothing is written). Under it come a `mode:` line per mode key, a `secret: <key> - set (N chars)` or `secret: <key> - absent` line per credential-shaped key, the `variables:` notes (a HOOKS_OFF key in `variables.json` that is not read, a key the loader never reads, a key named like a credential with the `.secrets` to keep it in), then the `counts:`, `to write:` and `total:` lines. Paste every note, never a value. An install whose env already matches prints the single line `environment: nothing to reconcile` (with a `secret:` line under it per credential-shaped key): you move on. **Never print, echo back, or ask for a credential VALUE.** A key matching the catalog's `secret_key_pattern`, or a row flagged `secret: true`, is reported as `set (N chars)` or `absent` and nothing else - not as a shown default, not in a table, not in a question. A value that must be set is set by the user in the file itself, or with a copy-ready command they run in their own terminal; it never travels through the chat.

A `mode:` line is a mode key, reported with its state and command (typed alone on its line): never a value to fix. `variables.js set` refuses a mode key, and one refused key drops the whole call. A LEFTOVER row is never written or removed from here: its reason names `/alfred-code:update`. The MISSING `ALFRED_CODE_DOCS_VERSIONING` row's value is DETECTED, not constant: the call ran the read-only probe `node .claude/hooks/docs.js status` itself, so the row shows the probed value, never the catalog's `git`. On a `probe failed - <why>` or `probe timed out` row (the old `invalid probe` states), read that probe's `mode:` line yourself, and where it gives none, show the row with the reason and offer no value: such a row is never an INVALID fix and never takes the catalog default. Where its `mode:` line gives a value, name that value in your reply beside the reason: this walk writes nothing for the row - its `accept` stays `-`, so `to write` never counts it.

Consent exactly like the artifact layers - one AskUserQuestion round, a typed answer picking rows by number, `<n>` the `to write:` count (`to write: 0` asks nothing) - then
restate the outcome in one line:

```ask
Environment: <n> rows to write - apply them?
- 'Accept all (Recommended)' - every listed row is written in step 10, only those keys touched
- 'Add missing only' - only the absent keys are written; a key already set is kept
- 'Skip' - the values stay as they are
```
 Accepted rows
are written in step 10: MISSING and INVALID rows through `variables.js set`, an OLD NAME or RETIRED key as a merge on
the settings file that holds it, touching ONLY those keys.

## 9. Judgment review - corroborated non-use, convention conflicts, corroborated need

The mechanical tiers stop at what signals can prove; this step carries the judgment they cannot -
a skill whose PURPOSE conflicts with the project's stated conventions, whose domain the code
provably never touches, or whose domain the code provably DOES touch without any catalog signal,
is invisible to every scanner. Drop scope: installed artifacts still untouched
this run that nothing kept requires (probe first - `node "$TMP/repo/scripts/stack-select.js" --selection
"$TMP/installed.json" --graph "$TMP/repo/meta/stack-graph.json" --dependents <skill|agent|plugin>:<name>`,
the inventory being the remaining selection - a closure-held item is NOT in scope; at most note the
finding and name the holder, its drop path is the sibling configure).
Add scope: release-shipped artifacts the walk left unproposed. **Every grep below runs INLINE in
this session** - the corroboration for one item is a handful of bounded greps, and dispatching them
costs more than running them. If a seat is dispatched anyway, wait on its completion notification - never spend a
turn polling for it. Four inputs, four gates:

1. **The advisory list FIRST - corroborate non-use in the code.** Every `no-evidence:` item is a
   prime drop candidate the package scan alone cannot judge. For each: derive the skill's domain
   markers from its own description (for `dotnet-realtime`: SignalR, hubs, a web host) and grep
   the code for them - bounded, NAMED greps, mindful of substring noise (`SignalRedraw` is not
   SignalR); check the skill's own do-NOT-load exclusions against what the code actually does (an
   outbound `ClientWebSocket` bot is the realtime skill's own exclusion case); and check whether
   the project docs cite the skill - a load-by-artifact table naming it is a KEEP corroboration,
   never propose against the project's documented intent. Zero code hits + no doc citation ->
   propose JUDGMENT-DROP with the trail as the citation: the greps run, their zero results, the
   matching exclusion.
2. **The rest vs the project's stated conventions - version pins included.** Review the remaining
   scope against the project's OWN docs - the project's AGENTS.md or CLAUDE.md, `<docs-path>/awareness/ARCHITECTURE-AWARENESS.md` /
   `quality/ARCHITECTURE-ASSESSMENT.md`, `preferences/PROJECT-CODE-PREFERENCES.md`, where they exist - and propose a drop on a cited
   conflict: quote the conflicting rule verbatim and name its source. Version pins count as
   conventions, and the scan PRECOMPUTES the known cases: the `judgment.versionConflicts` rows in
   found.json arrive with the package, the found version, the threshold, the conflict text, and
   the item's surviving half - present them as-is, adding the project-doc side where one exists.
   A version conflict the catalog misses may still be proposed by hand with the full citation
   (the pin next to the item's conflicting guidance) - and is worth an entry in
   `meta/judgment.json` upstream. No project docs -> the prose-conventions path
   is skipped (say so); path 1 and the precomputed rows still run - they read code and manifests,
   not conventions.
3. **Corroborated need - the uninstalled mirror of gate 1.** An uninstalled skill whose domain the
   code provably touches but no manifest signal covers (BCL-only cryptography, a hand-rolled
   background-job loop) is gate 1's blind spot in reverse. Work ONLY from trails this run already
   surfaced - a domain the detection or gate-1 greps tripped over, a topic the project's own docs
   name - never a speculative sweep of the whole catalog. For each candidate: confirm with bounded
   NAMED greps (quote the positive hits and their files), and check the skill's own do-NOT-load
   exclusions do not match this project (an exclusion hit kills the proposal). Propose
   JUDGMENT-ADD with the trail as the citation: the greps run, the quoted hits, the exclusion
   check. No surfaced trail, no proposal - 'the project might grow into it' passes no gate.
4. **Functional overlap among kept items.** The candidates are the tool's `overlap:` lines
   (judgment.out) - pairs from the shipped catalog where BOTH sides are installed, each side's
   unique gap precomputed on the line. Your judgment adds the third part: which one the
   project's own docs or config actually cite - and the proposal drops the uncited one, its
   precomputed gap stated so the user keeps it by needing exactly that. An overlapping pair the
   catalog misses may still be proposed by hand, but then the citation carries all three parts
   yourself (the overlap, the cited preference, the survivor's gap) - and it is worth an
   upstream `judgment.json` entry. No gap named = the analysis is not finished.

No gate evidence, no proposal: unused-looking, stale-feeling, or 'probably never needed' passes
no gate. Present the findings RANKED, each verdict carrying its severity - MATERIAL (a real
per-session cost, or guidance that actively fights the project) above MINOR (marginal value at
near-zero cost - trim only if the user wants lean) - and each proposal readable as four parts:
what the item does, why it is marginal or wrong in THIS project (the citation), the exception
that would justify keeping it, and the recommendation. Close the step with one 'correct as-is'
line naming what the review cleared and why in a clause - the user must see the reasoning
covered everything, not only the cuts. One table, VISIBLY separate from the signal tiers, then
the usual per-item consent round:

```
[step 9/11 - judgment] corroborated non-use + conflicts + corroborated need + overlap · next: apply
 # | artifact                   | verdict                  | citation
---+----------------------------+--------------------------+--------------------------------------------------
 1 | skill dotnet-architecture  | JUDGMENT-DROP · MATERIAL | AGENTS.md: 'keep the layered factory pattern; it is NOT Clean Architecture / DDD / VSA'
 2 | skill dotnet-realtime      | JUDGMENT-DROP · MINOR    | advisory, corroborated: 0 hits for SignalR/hub/web-host across src/ (3 greps); outbound ClientWebSocket is the skill's own do-not-load case
 3 | skill dotnet-cryptography  | JUDGMENT-ADD             | corroborated: AesGcm in src/Vault/Sealer.cs, Rfc2898DeriveBytes in src/Auth/Hasher.cs (2 greps, hits quoted); no crypto package = no scanner signal; no exclusion match
```

The consent question carries its row, since the user may not have your table on screen. One question per proposal, up to four in a call:

```ask
JUDGMENT-DROP: skill <name> - <citation in a few words>. Drop it?
- 'Keep it (Recommended)' - nothing changes; put 'Drop it' first and mark it instead for a MATERIAL row
- 'Drop it' - step 10 removes it
```

An add reads `JUDGMENT-ADD: <kind> <name> - <citation>. Add it?` with 'Add it' and 'Skip it'. A question that names no row is held before the user sees it.

This step is model judgment, not a signal: it is non-deterministic and can be confidently wrong,
which is exactly why every row carries its quotation and nothing here ever auto-applies. A
decline is final for this run - never re-litigate it. Accepted judgment drops join step 10's
removal set and accepted judgment adds its install set, both reported there under their
JUDGMENT label. While a child is set aside, a JUDGMENT-DROP row shows `kept for <rels>` too.

**The dormant advisory - fine to keep, fires rarely, by requirement.** Under the judgment table,
as PLAIN TEXT (no row numbers, no consent - like the walk's `no-evidence:` lines), print the
tool's `dormant:` lines (judgment.out) - the installed occasion-bound items from the shipped
catalog, each line's cadence text being the citation. The list is the catalog's, not yours:
never re-derive dormancy from descriptions or claim a frequency you cannot observe; an
occasion-bound item the catalog misses is an upstream `judgment.json` entry, not an ad-hoc
advisory. Name each item's idle cost and off lever honestly, per layer:
a manual `/`-skill costs nothing until it is typed (say so, so working machinery is not pruned for phantom savings);
an agent and an auto-firing skill each cost their description line per
session (lever: remove, or accept it); a plugin can be switched off in place
(`claude plugin disable <name> --scope <the install's scope>` - from a narrower scope it switches a broader row off there alone). Act on a lever only on an explicit user request in this run -
dormancy alone is never a removal argument.

## 10. Apply - the same paths init's install phase and configure use

Step 8's accepted environment rows
are applied here too - the `accept` value of each MISSING and INVALID one with ONE `node "$TMP/repo/scripts/variables.js" set --root . --scope
<scope> <KEY>=<value> ...`, which writes each where it takes effect and names the file (an `accept` that ends `--mine` is the developer's own value, never in that call: run `node "$TMP/repo/scripts/variables.js" set --root . --scope <scope> <KEY>=<value> ... --mine` for those rows alone); an OLD NAME or RETIRED key as a
merge on the settings file that holds it, touching ONLY those keys (a RETIRED key that folds - its `accept` reads `add <entry> to <into>, then drop`, and its `reason` names `fold <into>=<entry>` - adds the entry to its `into` csv first, so the switch it held stays off) - and named in the post-check the same way an added
artifact is. An accepted
MISSING `ALFRED_CODE_DOCS_VERSIONING` row is the one exception: never fold it into that
`variables.js set` - write it by running `node "$TMP/repo/scripts/stamp-docs-root.js" <project root> --seed-versioning`
(it reads and writes the stamp's scope file, as the installer does), which re-probes at the write instead of trusting the
table's preview a step stale, and report its printed line. Every other accepted row still goes
through `variables.js set` or that merge. A mode key (`ALFRED_CODE_AUTO_RUN`, `ALFRED_CODE_AUTO_RUN_PRESENCE`, `ALFRED_CODE_AUTO_COMPACT`,
`ALFRED_CODE_SCORING`, `ALFRED_CODE_SCORING_LEVEL`, `ALFRED_CODE_SCORING_ROUNDS`, `ALFRED_CODE_SCORING_END`, `ALFRED_CODE_SCORING_STALL`, `ALFRED_CODE_SCORING_FLOOR`, `ALFRED_CODE_GUARD_LEVEL`) is a mode, never in that `variables.js set`:
step 8 named its command, and the user types it.

Write every accepted add and remove of steps 3-7 and 9 to `$TMP/accepted.txt`, one line each: `+ <category> <name>` and `- <category> <name>`.
On a line with items keep the lines the script wrote there, and make the second call of 'A line with items' now.
An accepted DISABLED row is no line there: it stays its own `claude plugin enable <name> --scope <the install's scope>` call.
An accepted migration row is no line either: its removal and `unwire:` come from the preflight entry's own `remove:` / `unwire:` lines. Then build the final selection - the installed
set, PLUS every add, MINUS every remove - with ONE call:

```bash
node "$TMP/repo/scripts/apply-plan.js" final --installed "$TMP/installed.json" --accepted "$TMP/accepted.txt" --out "$TMP/final.json"
```

It prints one `skipped:` line for an add already installed or a remove of an absent item, and exits 2 on a malformed line, naming it.
A `back: <category> <name> - <why>` line is a removed item that something kept brings back: say so now, and again in step 11's
report. A `back: not checked - <why>` line is said once.

Emit + prereq-check the final selection with ONE call -

```bash
node "$TMP/repo/scripts/apply-plan.js" check --repo "$TMP/repo" --selection "$TMP/final.json"
```

It closes the selection, writes `$TMP/selection.txt` beside `final.json`, and prints the prereq report, then one `blocker: <need>` line per unmet blocker (exit 1 when there is one) - then:

- **Keep, before the apply.** While `include` printed a `set-aside:` line, REDUNDANT and accepted JUDGMENT-DROP rows
  show `kept for <rels>`. The keep covers REDUNDANT and accepted JUDGMENT-DROP rows and never a retired row: a migration row goes
  everywhere. On a yes, each `drop` of such a row gets `workspace-include.md`'s keep call once, and each keep call runs
  before step 10's apply. A `!!` keep and a user-scope plugin (that file's two cases) leave the drop set: leave that row's `--drop` flag off the installer call.
- **Apply**: plan the run, then run the installer from the snapshot. ONE call:

  ```bash
  node "$TMP/repo/scripts/apply-plan.js" plan --repo "$TMP/repo" --installed "$TMP/installed.json" --selection "$TMP/selection.txt" --picked "$TMP/final.json" --scope <scope> --delta-out "$TMP/delta.out" --keep-pins [--kept-for-child '<line>']... [--other-changes <n>]
  ```

  It derives each accepted change against step 1's read-back, writes the raw delta to `$TMP/delta.out` (one `add <line>` /
  `drop <line>` per change, or `none`, then the `kept-off` and `keep-parked` lines) and prints `nothing to apply` - say so,
  run nothing - or `run: <the installer call>`. `--other-changes <n>` is the number of environment rows accepted in step 8 - a count,
  or none (a `none` delta with no environment row accepted means there is nothing to apply). Each drop line the keep above took out of
  the drop set - a `!!` keep, or a user-scope plugin row, which takes no keep call (that file's two cases) - is one
  `--kept-for-child '<line>'`, the row's drop line from the walk table, such as `'skill npm'`, so that row's
  `--drop` flag is left off. After it come the lines the run leaves OFF: `kept-off <line>` (a switched-off item the
  closure re-requires but no accepted add names - report it as staying off) and `keep-parked plugin <name>` (a parked
  plugin the read-back would enable - a `--drop` whenever the installer runs, no reason on its own to run it). Otherwise
  run the printed `run:` line from the snapshot with `2>&1 | tee "$TMP/install.log"` after it, the form
  `node "$TMP/repo/scripts/install/alfred-code.js" update --source "$TMP/repo" --scope <scope> --installed-only [--add '<line>']... [--drop '<line>']... --keep-pins [--move-aside '<kind> <name>']... 2>&1 | tee "$TMP/install.log"`, where each `--move-aside` is a yes row of the second question and sits beside its `--add` (`apply-plan.js` does not print it; add it to the `run:` line). Never `--selection` on this seed:
  that route neither removes nor disables what the reconcile dropped, and it stamps every carried item as a pick. `--keep-pins`
  stays on it: a reconcile never resets a deliberate local model/effort pin, and resetting one is configure's ask. On
  `ALFRED_CODE_SEED=shell` the frozen twin no longer runs: print `the shell installers were removed in 2.0.0 - unset ALFRED_CODE_SEED to use the Node installer` and stop.
  Show the prereq report first; never install past a blocker.
- **Own copies**: after the run, read the `moved aside:`, `move-aside:` and `backup:` lines of `$TMP/install.log`. A row the installer log names `kept` is said kept, never 'taken over' (a `move-aside:` line says why: it was not an own copy any more, or the run did not install it). A moved copy is said moved, with its backup path, whatever an earlier `kept` line of the same run said. The close names the `backup:` line, which carries the command that removes that folder; nothing is deleted by this walk.
- **Removes**: on the Node seed the `--drop` lines ARE the removal, applied by that run. Report them from the lines `apply-plan report` prints in step 11, as printed: `skill <name> stays loaded` is carried, never removed; `--drop
  <line> not applied` is kept, with the reason. One removal the installer never makes, its command shown first:
  `claude plugin uninstall <name> --scope <the scope step 1 recorded for it>`. The removal ask that proposed it
  NAMES that scope ('enabled at USER scope - removing it removes it for every
  project'), since account-wide and project-local are different consents.
- **Check the inventory's stamped policy against this release, mechanically.** The usage-policy
  block inside `<docs-path>/awareness/AGENTS-AWARENESS.md` ships verbatim from the skill
  and is never re-fetched, so a project can carry a two-release-old policy with nothing to notice it.
  The preflight's `policy-rev:` row is the one comparison (the doc against the snapshot's
  `stack/skills/capture-awareness/references/agents.md`, an older install's awareness rule while update has
  not moved it): `current` - say `capabilities policy: current`. `stale installed=<a> snapshot=<b>` -
  report it as a finding with both values and name the re-run as the fix (`installed=none`: written before
  the stamp existed). `none` is not a finding here; it is the capture never having run.
- Then name `/capture-awareness` (when installed) in the post-check report as the
  USER's next step, so the generated inventory reflects the reconciled install - the
  line is the user's to run: never attempt it. `alfred-code.stamp` is rewritten ONLY by an installer invocation - the apply step's
  own run writes it. A validate run that added nothing leaves the stamp exactly as it found it and never
  hand-edits it: the file's own header says the installers write it, and a hand-written one carries a
  fabricated install time that every later stamp compare then trusts.

**The projects below - every run, after the apply or its 'nothing to apply'.** A child joined to this project reads
its set only at its own update, so this reconcile reaches none of them unless it is carried. ONE call:

```bash
node "$TMP/repo/scripts/workspace.js" plan --root . --rescan --source "$TMP/repo" > "$TMP/plan.txt" ; grep -E '^workspace-plan: ([2-9]|[0-9]{2,}) |^set-aside: ' "$TMP/plan.txt" && cat "$TMP/plan.txt" "$TMP/repo/setup-plugin/references/validate-workspace.md"
```

Nothing printed: no project is joined below, and none is set aside - go on to step 11. Otherwise follow `validate-workspace.md`, printed
with the plan: the fit check per child, its asks and the cascade, before step 11.

## 11. Post-check

Where the installer ran in step 10 (with 'nothing to apply' there is no log), read what it did first:

```bash
node "$TMP/repo/scripts/apply-plan.js" report --for validate --log "$TMP/install.log" --delta "$TMP/delta.out"
```

It prints the log's removal lines - what the `--drop` lines removed, kept or switched off - and nothing when the run removed
nothing; step 10's 'Removes' says how to report each. A stack entry enabled at a broader scope is switched off for this scope alone. A narrower-scope or managed row is named, never switched.

Report per category what was added, removed - signal-backed and JUDGMENT-labeled separately -
and left as-is (disputed detections, deliberate extras, declined suggestions, declined
judgment proposals), plus one ENVIRONMENT line naming every key seeded, renamed or corrected (or
saying the block already matched). Remind that a restart picks up plugin changes, and surface
the installer's gitignore reminder.

Then audit the config the install left, on every path that reaches this step (a clean bill
included), before `$TMP` goes:

```bash
node "$TMP/repo/scripts/audit-install.js" .
```

It reads this project's own agent config - an unpinned package launch in `.mcp.json`, an
unrestricted shell grant, a hook with no timeout or one splicing tool input into a shell string, a
credential-shaped literal in `AGENTS.md`, `CLAUDE.md` or a settings file - and fixes nothing. Paste its output
byte-for-byte in a fenced block (`install audit: nothing to report` is the whole paste on a clean
project). A `high` row gets ONE AskUserQuestion:

```ask
The install audit found <n> high rows: <each in a few words>. Fix the stack-owned ones?
- 'Fix the stack-owned rows (Recommended)' - an update re-run rewrites what the stack wrote; a row the user added is never edited
- 'Leave them' - nothing changes; the rows stay in the report
```
 A row on a server, hook or grant the user added
by hand is reported with its line and never edited; a credential row is the rotate ask
`alfred-security.md` owns, never a fix here - put through AskUserQuestion in the same turn as the paste, never
closed as 'your call' in prose. A ruling recorded earlier (memory, an answer in this run) skips the ask only
when it names THIS credential in THIS file; then the row is one report line, 'rotation: left as you ruled',
and any other credential row is still the ask (a ruling about a different file does not skip it).

Then, below an installed folder - joined or not, since the excludes are written for every stamped folder above - the
load check: one logged-out `claude -p` in a throwaway account dir, which names every file above this project that
loads twice:

```bash
node "$TMP/repo/scripts/workspace.js" status --root . | grep -qE '^installed-above: [1-9]' && node "$TMP/repo/scripts/workspace.js" check-loads --root .
```

Nothing printed is a project with no installed folder above it. Paste every `check-loads:` line in the same fenced block, with no ask; a `!!
check-loads: <file> loaded twice` row's fix is `/alfred-code:update`, on the close.

Then the tool order's rows, from the preferences capture's own script:

```bash
node "$TMP/repo/stack/skills/capture-preferences/scripts/tools.js" validate --project .
```

Paste its rows byte for byte in the same fenced block, with no ask; nothing printed means no rows. Each row names its
fix: a rank this machine has no inventory entry for, or does not reach, is `/capture-preferences tools`; a registration
changed since the inventory was taken is `/alfred-code:update` (or the capture again); an inventory that is not valid
JSON is the capture again.

Then run the step 1 library check again, over the result:

```bash
node "$TMP/repo/scripts/library-check.js" --project . --source "$TMP/repo"
```

Paste the output byte-for-byte in the same fenced block. A `drift` row means what step 1 said. `behind` rows, the
`stale stamp` line and an `invalid:` line (exit 1) are what `/alfred-code:update` takes. A `blocked:` row (exit 1) is a skill switched to `off` or
`user-invocable-only` in `skillOverrides` that a shipped rule still sends the model to - a baseline's
FIRST-action pointer or a convention rule's load - so that Skill call fails every time it is due: name
the rule and the skill, and say the fix is the user's - `name-only` hides the description and keeps
the call, `on` restores it, or the rule goes through `/alfred-code:configure` (a locked baseline cannot).
Never edit the override here. The check reads the project's `settings.json` and `settings.local.json`
only: an `off` in the account settings is not seen, so no `blocked:` row is no proof of none there.
`library: no library stamp` is the whole paste on an install older
than the library route.

The same check reads the layered layout, one row each, `<row>: <path> - <why>`. These rows fail the
check (exit 1), and `/alfred-code:update` fixes each unless its row says otherwise:

- `native-rule-missing` - a rule this project picks has no file in `.claude/rules`, so Claude Code does not load it.
- `native-rule-unpicked` - a marked rule file of a rule this project no longer picks.
- `link-missing` - a picked skill or seat has no link in `.claude/skills` or `.claude/agents` (a recorded copy counts, as
  on Windows agent folders and in a git-visible `.claude/<kind>`).
- `link-dangling` - a link into `.alfred/stack/` whose target is gone.
- `link-unpicked` - a link the stamp records, into `.alfred/stack/`, for an item this project does not pick.
- `seat-deny-left` - a seat deny row of the old plugin spelling, for a shipped or retired seat, in `settings.json` or
  `settings.local.json`; it does nothing, and a project-scope update removes it.
- `exclude-drift` - a joined child's `claudeMdExcludes` differs from the chain's (the root's rules would load twice, or a
  stale row stays).

Three rows are notes only: named, never failed, and counted on the last line as `N note(s) that fail nothing`.
`native-rule-unmarked` means a file of the user's stands at a picked rule's name, so the stack's rule does not load
there - say so and leave it; the user decides. `link-yours` means a link into `.alfred/stack/` that the stamp does
not record and no pick lists: it is the user's, kept and named, and update leaves it. `agents-shared-repo` means a
child with no repository of its own sits under a root that links agents, so a session there also lists the root's
seats. A fallback install with no
`.alfred/stack/rules` folder gets no rule rows.

Then hold the project's instruction files (AGENTS.md, and a CLAUDE.md the project keeps) to the tree they describe - the drift a release never
touches, since those files are the project's own:

```bash
node "$TMP/repo/scripts/agents-md-check.js" --root . > "$TMP/agents-md.out" 2>&1 ; node "$TMP/repo/scripts/walk-answers.js" check --root . --rows "$TMP/agents-md.out"
```

Paste the output byte-for-byte in the same fenced block, in place of the raw rows: the rows you did not leave before, then
`left-before: <n>`. Where `<n>` is above 0, add the line `<n> rows you left before are not asked again` under the paste
(`agents-md-check: clean (...)` or `no AGENTS.md or CLAUDE.md in this project` is the whole paste, with no such line).
Each row is `<file>:<line> <kind>: ...` - a named path
that is gone, a command whose program is not on PATH, a placeholder or TODO left, a line still
carrying the template's authoring text, the stack's old rules list (`stack-rules`), or a CLAUDE.md that keeps an AGENTS.md
from loading (`shadowed`, the import it needs named in the row). Rows listed on the paste get ONE ask - none listed, no ask - leaving them marked and first - the check is
heuristic, a row can be correct text it could not resolve (a folder under a prefixed name, a program a
script installs), and the approver takes the first option:

```ask
Review the AGENTS.md check rows listed in this reply?
- 'Leave them (Recommended)' - these rows are not asked again; a changed row is listed again
- 'Review them with /habits-adjust-agents-md' - its improve mode shows every change before writing, and a row you keep gets the keep marker
```

On 'Leave them' run `node "$TMP/repo/scripts/walk-answers.js" record --root . --rows "$TMP/agents-md.out"`: each row is kept in the
walk-answers record and is not listed again, unless its text changes (a moved line is the same row). Never edit an instruction file from this command; a `command` row on a program only another OS runs is the
user's call, not a fix. A line the user keeps for good, on every machine, carries
`<!-- agents-md-check: keep -->` at its end (the skill's improve mode writes it on the user's word), and
the check raises no row on it again.

Then the Stop build check advisory, from this project's session transcripts and its done-gate probe
rows:

```bash
node "$TMP/repo/scripts/analyze-usage.js" --turn-check-advice .
```

It prints ONE `turn-check: advise - ...` line (done claims over an edit with nothing run after it
reached 3 in the newest 10 sessions) or nothing. At a workspace root the advisory covers the root and each child, each
row carrying its `<rel>: `. Paste each printed line as-is in the same fenced block; nothing printed means no row. It is advisory: never write `ALFRED_CODE_TURN_CHECK` from this command -
the user sets it through `/alfred-code:configure` or by hand.

**The run closes on a suggestion card, never on a question.** After the report, list the
follow-ups that are the USER's to run - restart for a plugin change, `/capture-awareness`
(when installed and this run added or removed something it lists), a manual-only capture whose
output this run made stale, a credential to rotate or set by
hand - as `Suggested next steps`, the recommended one first and each with the one reason it
matters ('`/capture-awareness` - validate added 3 skills, so the generated
inventory is short'). No AskUserQuestion over them: the walk's asks end with the installer (a
write still gets its consent ask where it happens), and the reason rides beside every step. Close with this line, verbatim:
'Nothing is pending on this run - these are yours to run when you choose.' The stop-contract
guard reads that sentence as a finished close; without it a 'done + next step' card is blocked
as a stall and the guard demands the very ask this paragraph removes.
The line is CONDITIONAL: print it only when the card carries nothing OWED. A still-required user action - revoke the old token, fill in a credential, run a rotation - IS pending, so name it and put the close through the ask instead. An item the user DEFERRED through an AskUserQuestion answer in this run ('Acknowledge and defer') is not owed: list it on ONE line that starts `Deferred by you:` and close with the line above - the stop-contract guard does not count that line as pending.

## Clean up the temp dir - ALWAYS

Remove `$TMP` per `${CLAUDE_PLUGIN_ROOT}/setup-plugin/references/source-protocol.md` - by name, `rm -rf "$TMP"
"$MARK"` after the resolve block, never a glob such as `alfred-code-run.*` (zsh aborts the whole line on a glob
that matches nothing) - on EVERY exit path of THIS command: after apply, after an abort, after a disputed-detection stop, and after a clean bill
(nothing redundant or missing). Then confirm the project tree holds only installed artifacts.
