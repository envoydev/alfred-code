---
paths:
  - "scripts/install/**"
  - "setup-plugin/**"
  - "stack/skills/habits-adjust-agents-md/**"
  - "scripts/run-dir-gate/**"
  - "scripts/layer-table/**"
  - "scripts/protocol-blocks*"
  - "tests/install*"
  - "tests/source*"
  - "tests/run-dir-gate*"
  - "tests/walk-commands*"
---

# Installer, plugin commands and delivery

The one installer route, the plugin commands, the delivery surfaces and the snapshot / stamp maintenance gotchas. Moved here verbatim from the repo `AGENTS.md` so it loads only when you edit these files.

- `scripts/install/` - THE INSTALLER, and the ONLY route: `alfred-code.js` is the entry, one module
  per layer beside it (`args`, `brand`, `source`, `manifest`, `selection`, `library`, `copy`,
  `settings`, `env-migrations`, `plugins`, `mcp` (the retire path alone), `docs`, `seeds`, `pins`,
  `stamp`, `uninstall`, `tool-ignores`, `fixed-root` (the one-time move of an older custom data root into `.alfred`),
  `runtime`, `json-file` - the one JSON reader, below). One `node` command on every OS, so no OS branch in the command bodies. The
  frozen shell twins are deleted (2.0.0) and `ALFRED_CODE_SEED=shell` refuses with one line.
  `meta/stack-manifest.json`, hand-edited, is the one source of the six lists the seed reads;
  `docs/alfred-code.html` is the browser inventory (lint check 60 runs `node --check` over its inline
  script: an unescaped quote in one row string left the page with no tables; check 60b holds every seat's
  `mdl` pin badge and row 'Pinned <model>/<effort>' to its frontmatter - 2.1.5 M57 - and a row's ', max <n> turns'
  to its `maxTurns`, 2.1.6 M59).

- `setup-plugin/` - the Alfred Code plugin: ten COMMANDS - the six guided ones below and the four mode switches under
  `commands/mode/` (`/alfred-code:mode:auto-run`, `:scoring`, `:auto-compact`, `:guard-level`; the manifest lists the commands FOLDER, so
  the sub-folder becomes the name's `mode:` segment; their mechanics are the auto-run passage of `repo-hooks.md`) - and one router SKILL.
  - `/alfred-code:init` is ONE command in two phases (setup merged into it, the user's ruling of 2026-10-17): its first
    call (`stamp.js state`) routes. `not-installed` runs the INSTALL phase (`references/init-install.md` - the selection
    walk and the install, reporting `derive-state.js`'s `written` block first), which ends on 'restart, then
    /alfred-code:init again'; `installed` / `initialised` runs the BOOTSTRAP phase (`references/init-bootstrap.md`) - the
    one-time set-up in the new session (`init-plan.js`: the machine installs behind one ask, `stamp.js mark` dating the stamp's
    `initialised:` line - Claude's own memory is left as it is - the captures, the AGENTS.md fill through
    `habits-adjust-agents-md`, and once per account Claude Code's auto-update for the stack's marketplace - U01 of the
    2026-11-03 usage audit: `install/marketplace-autoupdate.js` - the stack's marketplace being the one the account's
    `installed_plugins.json` records the core from, a local folder one too (D10), else the one `brand.marketOf` matches - reads it in the docs' order (a settings file's
    `extraKnownMarketplaces` entry, the highest file's whole, then `known_marketplaces.json` - it and `installed_plugins.json`
    under the plugins root `CLAUDE_CODE_PLUGIN_CACHE_DIR` may move, `source.mts pluginsBase` (E-batch READER-3) - then off; the DISABLE_* env
    switches), and the answer writes `autoUpdate` true or false on the stack's entry in the ACCOUNT settings.json alone, a
    no too so no later init asks; through `workspace-account.mts writeLike`, which, like D5's apply and remove, writes a LINKED
    file's real target - the temp file and the rename in that file's folder, the link kept, review fix pass, run B, m7: a
    dotfiles link had become a plain file). `ALFRED_CODE_UNATTENDED=1` in the launch environment (never seeded - a
    settings value would apply over a launcher's) runs init's bootstrap with nobody answering (the install phase
    refuses it): each ask takes its
    Recommended option unless it is destructive (loses or replaces what the project or account owns - a
    claude-hud `refresh` line) or needs a person (typed text, a restart), then the option that changes
    nothing, one `unattended: <question> -> <choice>` line each (init-bootstrap.md 'Unattended'; `init-plan.js`
    prints the bootstrap's own five answers, `update-preflight.js` prints `unattended: on` for update's asks). Init
    reads the stack's files through the Bash tool, never the Read tool, which asks before a read outside
    the working directory. `/alfred-code:update`
    refreshes and prunes from the stamp compare (its ONE ask offers what the release ADDED -
    `update-preflight.js`'s `new:` lines, classified by `derive-state.classifyNew`; a yes is
    `--add '<category> <name>'` on `--installed-only`; its body is a router - the model gate and the order of calls -
    with steps 1-3 in `references/update-walk.md`, cat in the same call as `stamp.js state`, and steps 6-8 in
    `references/update-close.md`, cat in the same call as the `--log` call, so a gate-refused run carries 6.8k body
    chars instead of 35.7k and a run that goes ahead pays no extra call - audit 2026-10-20 C15), `/alfred-code:configure` adds or drops through
    the walk it shares with init's install phase (`setup-plugin/references/walk.md`), `/alfred-code:status` (read-only, no snapshot: general info, a
    health column from the CLI's own error fields plus a `not installed for this project` row per `plugins.js unreached`
    line - a plugin the settings switch on that no install record reaches, another project's record left out (usage
    audit 2026-10-10) - and a `!!` health per row under its safe floor (`plugins.js floor`: a `meta/stack-manifest.json`
    plugin row's `floor` - claude-hud 0.15.0, two HIGH advisories; update logs the same line after its plugin pass,
    PL-04 of the 2026-11-03 plugins audit) - usage from `analyze-usage.js --inventory`, at a workspace root one table
    per project with the left-out ones named from `--scope` (W2), plus the
    install's always-on FLOOR, the stack's share counted by `derive-state.js --floor`), `/alfred-code:validate`
    (project-relative two-way reconcile via `stack-select.js --redundant` / `--missing` /
    `--evidence-gaps`, plus the settings `env` layer against `environment.json`, and a read-only
    install audit at its post-check - `scripts/audit-install.js` rows on unpinned launches, wide shell
    grants, hook wirings and credential literals, pasted before one ask, never auto-fixed, and the
    AGENTS.md check - `agents-md-check.js` rows offered to the skill's improve mode, 'Leave them' recommended and first), `/alfred-code:uninstall`
    (the seed's `uninstall` over the stamp's ledger, below; user-scope plugin rows and an older release's MCP registrations printed, never run; the
    unedited instruction-file seed goes only on its own question, the user's ask of 2026-10-23 - `uninstall.js seed .` previews
    it, `--instructions-seed remove|keep` carries the answer, and with none the seed stays and the log names the flag). In a git
    worktree of an installed checkout every command stops and names the main checkout. A legacy copy-route install that never
    wrote a stamp reads `legacy-unstamped` (`stamp-install.mts legacySignature`: no install record, and TWO of the stack's hook files, a
    stack env key, three or more skill / seat / rule names only the stack uses - its `alfred-` / `project-` prefixes or a renamed
    item's old name, `manifest.mts stackOwnName`, M3: a catalog name like `typescript` or `npm` is a project's own as often -
    never skills alone); update takes it as a pre-ledger install
    (picks off disk, old names renamed, docs move offered), init asks once with update recommended, the rest route to update, and
    the hooks' record list is NOT extended, so they stay down until that update writes the stamp.
  - A `--selection` file on INSTALL is closed from its own picks before it is applied (`selection.closeSelection`, each
    added line logged `selection: required: ...`; E-batch O4: a hand-written partial one waited for the next update's
    closure) - the walk's own selection gains nothing. The locked always-on rules and skills join it too (`adoptAlways`,
    `label: 'selection'`, `coreOn: false` - an always seat stays the file's word), so the first update adopts nothing more
    (burn-down Task 5's finding: a partial file left 149 files to that update). `--github-cli`, the old spelling of `--forge-cli`, reads as it with
    one note line (E-batch fn-11).
  - An install with NO `--selection`, `--installed-only` or `--all` (H4, 2026-12-08; `scripts/default-selection/`) selects what init would
    recommend: `meta/recommendations.json` `always` plus the stacks `scan-evidence` detects (`scripts/scan-evidence-stacks/`, the
    marker list's ONE home: built on `dotnetProjects`, which tells a test project from an app; `scan-evidence.js` prints it
    as `stacks:` and in `found.json`, and init and validate read that) over `applyConditions`, plus the skills and plugins its
    `found` map reports - the evidence rows init pre-selects - written as a selection text and run through the
    `--selection` branch (closure, `adoptAlways`). It logs `selection: always + <stacks> [+ evidence <names>] (<n> skills,
    <m> agents) - --all installs the whole library`; a repo of .NET libraries only picks no .NET stack and says so (init asks
    which surface); `--all` is the old whole-library install and refuses `--selection` / `--installed-only`. A project that
    already holds a stamp (or a legacy install) takes the `--installed-only` read-back instead, logged `selection: kept`, so
    an update or a re-run never drops a skill an older no-selection install put there; a stamp whose read-back finds nothing
    installed takes the default of a new install, with one line that names `--all`. Before it the form installed all 89 skills and 45 seats - a 15,495-char skill
    listing against a budget near 8,000.
  - configure and validate never inventory by hand: `update --installed-only --print-plan --plan-out`
    writes the installer's own read-back as their `--installed` JSON (with `left_out` - items of a parked retired entry and, on a stamp still on the old core route, denied seats - and `parked_plugins`, so the walk's closure cannot switch either
    back on), and they apply as `derive-state.js --delta` lines turned into `--add` / `--drop` over the same
    read-back. A drop runs BEFORE the closure: one something kept requires, or a locked always-on rule,
    is logged 'not applied'; a dropped hook named off, a
    dropped library copy deleted (a seat's link and store folder included) (a copy-route hook unwired too) - never the core, which carries the hooks.
  - The seed prunes only the names in `meta/stack-manifest.json`'s `retired` block (skills, agents,
    rules, hooks, mcps, plugins), and a skill, seat, rule or hook copy only where the stack's own record holds it
    (the stamp's library hash, the ledger's row, or a name only the stack uses) and it still hashes to it - any other is the
    project's, kept and named with `!!` (`retiredKeep`) - add a name there when any of the six is renamed or removed (a
    stamp compare only names what left after the stamped commit). A renamed skill or seat also gets
    a `renamed` row (old -> new; a rule too since 2.1.6): update maps picks, denies, `skillOverrides` and selections by it.
    A hook too since 2026-10-20 (`renamed.hooks`, `guard-answer-length` -> `guard-answer`, and since 2026-11-22 both spellings -> `communication-reminder`, every old spelling straight to the new one, no chain): its old FILES are also in
    `retired.hooks` (copy and wiring go), and the read-back maps a copied file, the stamp's shipped list and a stored
    `ALFRED_CODE_HOOKS_OFF` (`selection.mts readBack`), while `settings.mts applyEnv` re-spells a stored off-list the walk did
    not answer - left as it was, the prelude stopped matching it and a switched-off hook ran again (plugin route, measured).
    A retired PLUGIN also gets a
    `meta/retired-plugins.json` row (`retiredIn`, `addBack`): update uninstalls it only as
    `name@<row's marketplace>`, else `name@<stack key>` (`retiredSpec`), keeps a row at another scope
    and prints the add-back line - the path the five cut MCP servers took. On the plugin routes the
    seed also prunes every shipped COPY a plugin now carries. A retired pathless rule, hook wiring, MCP
    registration or plugin costs every session until pruned; a shipped-but-unneeded one is validate's
    whole-stack-absent pass, not a retirement.
  - A retired skill or seat whose copy git TRACKS in the project is the project's own commit: the retired prune
    and the ledger prune (`pruneCopies` / `pruneDroppedCopies`, `gitTracks`) keep it and name it. This repo
    relied on it - `plugin-authoring` left the shipped catalog in 2.1.0 (`retired.skills`) and lived on as this
    repo's own tracked copy until claude-kit took it over as `plugin-packaging` (2026-11-14), tracked through the
    `.gitignore` negation (`.claude/*`, `!.claude/skills/`, `.claude/skills/*`, `!.claude/skills/plugin-packaging/`).
  - The `/alfred-code` router is a SKILL and the workers are COMMANDS on purpose (commands list
    namespaced, skills list bare) - do not convert either back.
  - Table before question: `hooks/guard-layer-table.js` voids, at PostToolUse `AskUserQuestion`, the answer to an ask
    (up to 3 times per table since the last answered ask; fails open, and on a `tool_response` with no answers object) whose decision table was run but never pasted - a `stack-select.js
    --table` catalog, the `plugin-settings.js` report or validate's install audit. Since card item 8 (2026-11-23) the paste check runs first at PreToolUse, where the ask's own message lands
    444-539 ms into the hook on Claude Code 2.1.330, so an unpasted ask is held before the user sees it; the PostToolUse void stays
    as the net for a row that comes late (`docs/workspace-layering-evidence.md`, 'Fix run'). In an interactive session of Claude Code 2.1.358 the row
    is not there 6 s into the hook (measured 2026-12-28), so there the void alone acts, after the answer; the void is `decision: block` plus `updatedToolOutput`, each answer
    replaced by the denial line, so the stored result carries the marker every reader counts, a void Claude Code did not
    apply is read from its `hook_blocking_error` row and writes one `void-not-applied` probe row, and
    `guard-layer-table:void` in `ALFRED_CODE_HOOKS_OFF` switches it off. F27, the same run: Sonnet answered six voids with
    the table written in thinking only, so a void whose table output was read back prints it in the block reason, which
    the user sees in full under 'hook returned blocking error' - a plain line for the user, the table alone (`tableAlone`:
    a layer table to its `total:` line, the workspace plan from its header row), then the model's line - and the re-ask
    after that one void passes unpasted (`PRINTED`); a table call a hook denied or that failed (`is_error`) is never the
    latest table (the final review's I1). At PreToolUse it denies, inside an init / configure walk
    holding a `stack-select.js` call, a layer's own selection ask (`Agents: ...`, `Add to the installed skills?`) whose `--table <layer>` never ran (validate's `<Layer>: ...` consent asks are no walk ask - commands track
    T2-03, 2026-10-21) (2.1.7, the user's report of 2026-10-06; its own valve of three per layer). Audit 2026-10-11 added
    configure step 1's `update-preflight.js --inventory` table (proof: its `total:` line) with its closing ask, which needs that
    call to have run, and - inside a typed init / configure / validate run that printed a banner - a gap in the `[step n/N`
    numbers (a note at PostToolUse since 2026-11-10, never a void), each with its own valve. A table the gate printed under its own call at PostToolUse Bash (`systemMessage`, five `if` handlers, `guard-layer-table:print`) is never voided (2026-11-10), and the hold then answers with no wait for the ask's row. The print also covers what the call's result does not show (2026-12-28: a validate walk sent its audits to files and lost the judgment answer twice): an audit's rows, with their state words, read from the files it wrote - a regular file, no link, up to 256 KB, straight inside a run dir holding this session's `run-session` - or from its stdout; a table redirected into the run dir; validate's `--reconcile` table, which is never voided for; and a table past 9,000 characters (the host keeps 10,000 of a `systemMessage`), cut with its last line and a line naming a file that holds it whole - a cut audit leads with the judgment rows, and the model is told to paste the rows past the cut that a question rests on. An audit with an empty set prints nothing, needs no paste and does not stand for an earlier table. A set is empty only where the call said nothing the reader does not know: an empty file beside any other output keeps the void, and a background or interrupted call shows nothing. So do an unreadable source and an error or unknown line in a file. Named limits: a crash that says nothing (`timeout 1 ...; true`), and a path not written out in the call (a variable set there, or `cd` with a relative target). Validate's step 9 judgment table is the model's own and is never printed, so its question carries the row (validate.md's ask template) and, after a printed or empty audit or reconcile table, a validate question that names no item is held BEFORE it is shown (`named.mts`, three denials; typed asks and the own-copies question pass, and so does a layer or environment round in any wording, known by its counts or its header). A one-word catalog name is a row only after a word for its kind or as a whole option. Any later `/alfred-code:` command ends the walk. An empty audit file beside harmless output (`wc -l`, `echo done`) keeps the void. Not printed: a table made through the PowerShell tool, and the environment table (never judged). A walk that never ASKS gave it nothing to judge (2026-10-21: a real init run narrated
    the hooks table and moved on, and rendered the plugins table through `node -e`), so it also rides PreToolUse `Bash`
    behind `if: Bash(node *)` and judges the walk's NEXT step - a `stack-select.js`, `plugin-settings.js` or installer
    call - inside a typed init / configure run: denied while the latest `--table` has no answered ask after it (a re-run
    of that same table passes), and in init, which walks all five layers in order, while an earlier layer's table never
    ran before a later table, `--emit` or `install`; configure skips areas by design, so only the first check. A TYPED SELECTION (2026-12-27: `/alfred-code:configure add sqlite skill`, and the same in init, update, validate and uninstall; `scripts/layer-table/typed.mts`) is read by one grammar, `scripts/typed-selection/parse.mts`, in the gate and in the script the walk calls (`scripts/typed-selection.js`, which writes the run's files and prints `ask <kind>:` lines and `asks: <n>`): the naming answers after the line are applied, a settled layer owes no table and no ask, `settled: none` and 'Walk the areas instead' end the state, and step 2's area ask is read as before. The typed walk (`typedWalk`) ends at `/clear` or a setup command alone: a compaction, `/model`, a skill's command and `/alfred-code:mode:*` leave its holds standing, where the untyped walk ends at any slash command. Over it stands the consent hold, in the five commands that write: a writing step waits for a readable `asks: 0` (in update and validate that of a call with `--accepted`), `--agreed` and `--refused <kind>` for that kind's own answered option, `--words` for the typed words, and in a typed uninstall every writing step for 'Remove these <n>', `<n>` being the newest result's `drop:` and `takes:` rows and each `--drop` one of them or a plugin the plan keeps parked, while the seed's whole `uninstall` is denied for any line with words. Both yeses are read with their question: each row's name stands in the question or the picked option (typed uninstall's confirmation and `--agreed takes`), and past 12 rows the number stands for them. `--agreed takes` and the two uninstall holds have no valve, since past them an item goes that nobody agreed to. Known ceilings: a compound command can echo a false `asks: 0`, nothing is judged past the 2MB tail, a whole uninstall spelled through a variable (`V=un; "${V}install"`) or as `alfred-code` without `.js` is not read, and `update`, `init` and `validate` compare no `--drop` value, since their walk drops rows no result prints (a typed `configure` is compared as `uninstall` is). Each other check has
    its own valve of three; any other node call leaves before the prelude loads. Step 6.5 (2026-10-21): both walk checks
    read the span back to the newest typed init / configure command (a 2MB tail; past it nothing is judged) - a typed
    reply is the user's answer where it stands, a harness prompt (`hook-prelude-transcript.mts harnessPrompt`, a `! ` shell row) is
    neither, another typed slash command ends the walk, a compaction summary restarts it only when it names it, and an ask
    the idle timeout closed is no answer; one typed reply had switched the gate off for every later layer. Known ceilings (audit 2026-10-21 H7): a walk run through the
    PowerShell tool is not judged on this path, and neither is a step the `if: Bash(node *)` rule never matches - a node
    spelled by path (`/usr/local/bin/node ...`), behind `env` or inside `bash -c '...'` (the permission rule's matching
    table: only a `VAR=` prefix is stripped); the 2MB tail above covered every real walk measured (455K-1,552K from the
    typed prompt to `--emit`). The walk's own snippets always spell `node "$TMP/..."`, so no code change. It ships in the plugin because a fresh install
    has no stack hooks yet; the rule text is pinned as `table-before-question`. It and `library-stamp.js` run the
    core's prelude gates from the plugin root (2.1.5 M4: the csv, `hook_profile: minimal`, the alias and a Cursor payload
    stand them down; GATE 4 is skipped, `setUp: false`, since the gate serves init's install phase), and a layer-table denial writes a
    block row where the repo is set up; the Cursor-gate test takes its file list from the commands the core launches.
  - None of the ten carries `allowed-tools` - settled: it is a per-turn permission pre-approval, not a
    restriction or a context saving.

## The stack's delivery surfaces

All surfaces come from ONE source snapshot per run, so an install is a single revision (the one
`alfred-code.stamp` records).

| Surface | Delivery |
|---|---|
| Skills | LIBRARY copies of every pick in `.claude/skills`, the always ones included (2.1.0 - no plugin carries a stack skill; the core carries only the `/alfred-code` router), hashed in the stamp; `library-check.js` reports drift and staleness. A SKILL.md's approval stamp path is the source's `<project root>`, written back as `${CLAUDE_PROJECT_DIR}` in every copy (`library.renderSkillFile`, on both the library and the copy route; the hash and `library-check`'s comparison take the rendered text) - Claude Code substitutes it in a SKILL.md alone, the user's ruling of 2026-11-03 |
| MCP | none since 2.10.1 - the stack ships, registers and launches no server; the first update onto 2.10.1 or later takes out what an earlier release left (its server plugins, its copy-route registrations, Claude's memory switch-off, the `deniedMcpServers` rows) and prints one add-back line per server (`repo-mcp.md`) |
| Plugins | 2 OPTIONAL third-party picks (`claude plugin install`), the `*-lsp` pair, each suggested on evidence (`meta/evidence.json`) (`superpowers` left them in 2.0.0, never touched - R109; claude-md-management and security-guidance were RETIRED in 2.0.0 on the user's call, 2026-09-26, superseding R27 - `meta/retired-plugins.json`: the first update past 2.0.0 uninstalls each as `name@claude-plugins-official` at this run's scope and prints its add-back line, a row at another scope kept and named; a row put back after it is the user's own, `plugins.retirementDue`) - plus `claude-hud`, an OPTIONAL pick every walk marks recommended - except where `alfred-mods` is enabled, which `meta/recommendations.json` `unless_enabled` leaves it out for (2.2.0, the user's ruling of 2026-10-06 - it was required and user-scope before; `CORE_DEP_PLUGINS` is empty, lint 51 accepts that), never re-enabled once the user disables it (`install` would - measured on 2.1.282), statusLine + compact layout set by `/alfred-code:init` (`hud-statusline.js` - the account `settings.json` for a user-scope claude-hud, the project's `settings.local.json` for one installed for this project alone) - plus the core. **Per-item scope (2.2.0):** every optional item - the LSP pair and claude-hud (`args-constants.mts SCOPED_ITEMS`; a server's `--scope-of` from an older walk is ignored with a line, `RETIRED_SCOPED`) - goes where the user chose, `--scope-of <item>=<global|project|local>` (default: this project, the run's scope; `project` on a user-scope run); the core follows `--scope`. An existing row is KEPT where it is on every run (`scopeFor` reads the listing first) - only an explicit `--scope-of` that names another scope moves it (`plugins.moveScoped`: installed at the new scope first, then the row this project loads uninstalled, plus any narrower than the target; a broader row at a third scope stays and is named; leaving `user` said `!!` with the line that puts it back); the read-back's `scopes` map (`selection.itemScopes`: `global`, `project`, `local`, `managed`, the narrowest where an item sits at several) is what configure's walk shows. The core declares NO `dependencies`: `plugin update` installs none a release adds, a plugin missing one is disabled at load (measured on 2.1.280). Every run refreshes each marketplace its specs name once, reads each plugin as `name@marketplace`; install updates one already listed, update installs an absent one, enables a parked one, then updates, at EVERY scope `claude plugin list --json` reports (`plugins.scopesOf`); `--installed-only` reads back only ENABLED stack entries (the core always is), each row's on/off the narrowest settings file that names it (`plugins.withEffective`) |
| Hooks | folded into the core `alfred-code@envoydev` plugin (all twenty-two, generated from the manifest's `hooks[]`; the rule loader `rules-session.js` among them); only the engines `docs.js` / `history.js` / `handoff.js` / `plan-status.js` (PF1) / `plan-time.js` / `quality-run.js` / `secrets-run.js`, their `.mts` files (`layout.mts` among them) and `model-windows.json` are copied (`HOOK_ENGINES`); instrumentation off via ALFRED_CODE_INSTRUMENT=0 |
| Rules | LIBRARY copies of every pick in `.alfred/stack/rules` (workspace stage 4c: an update moves the stamped `.claude/rules` copies there once, `links.moveIn`), hashed in the stamp, PLUS one NATIVE copy of each in `.claude/rules/<name>.md` that Claude Code loads itself (layered native rules, 2026-11-23; `native-rules.mts`): the store text under the marker line as the first line after the frontmatter. A file there without the marker is the user's - kept, named `kept, yours`, never written over, an `alfred-` name included; only a legacy install with no stamp, or a stamp with no `library-rules:` line at all (an empty line is a record), lets the stack claim an unrecorded copy, by its `alfred-` name or by an opening line the stack shipped (`ruleClaim`) - and a marked file of a dropped or retired pick is removed; a joined child writes natively only its own picks no chain root holds (an older install's `<child>.<rule>.md` is only PRUNED, never written: removed when it carries the marker or the stack's own text, else kept and named - `native-rules.mts pruneNative`), and the generated awareness rule carries the line that a child's rule of a name wins. `rules-session.js` sends a store rule only while no same-name native file exists (for Cursor, which reads none, on the copy route alone and only while the project folder it opened holds no marked `.cursor/rules` copy of it); the generated rules stay in `.claude/rules`, and so does the canary `alfred-rules.md`, seeded where no stamped folder is above, which says when the native files are missing. The native copies are gated on `ALFRED_CODE_AGENTS` (agent targets, 2026-12-20): written only while Claude Code is served on this machine (`ctx.agentsServed`: the run's choice, or in a team project the developer's own `--agents-mine` value), since only Claude Code loads them; where that differs from the team's, a copy is written only where git ignores its path (one line counts the rest) and no tracked copy is removed, and where nothing is served a marked copy git tracks, or cannot speak for, stays in every project; with it left out `rules-session.js` sends a Claude Code session the always-on store rules and, on the copy route, Cursor each rule with no marked copy, and the walks ask the agents question first (`setup-plugin/references/agents-ask.md`); in a team project (`team-file: yes`) configure asks its two asks there instead, so one developer's answer goes as `--agents-mine`, and a `.claude/settings.json` that does not parse, with no key above it, reads as an unknown choice like an unread variables file (both agents, nothing removed). Cursor rule files (2026-12-21): where the value served on this machine names `cursor` (`ctx.agentsServed`; with the key never saved anywhere, `default - both`, the pass is skipped and changes no file, its record and told entries carried; a developer's own value that differs from the team's writes only past an untracked stamp, with an exclude pair a file at every scope, and uninstall takes the stack's own pairs at every scope; where the developer's value cannot be known - git cannot say whether the variables file is the team's, or a team project's `settings.local.json` cannot be read - the pass is skipped with one line, the native pass removes nothing and the `tuning-left:claude` entry stays), each store rule the project holds is also `.cursor/rules/<name>.mdc` (`scripts/install/cursor-rules/`), owned by the marker plus the stamp's `cursor-rules:` hash, and `rules-session.js` stands down per marked copy; a link at `.cursor`, `.cursor/rules` or the file gets no rule file written through it; the agent-folder pass writes and removes no `.gitignore` through a linked `.claude` or `.cursor`, or a linked `.gitignore`, and names a linked `.cursor` or `.cursor/.gitignore` it drops once (a `link:<path>` told entry; a linked `.claude`, or a linked `.cursor` while Cursor is served, is named on every run where the stack would write its `.gitignore` there); with Cursor left out, and at uninstall, a copy git tracks is left in place at every scope (the picked column asks at local scope only; where Cursor is left out a git probe with no clear answer keeps the copy and its record and names it, and at uninstall it names each copy it left and keeps the stamp), and a link at `.cursor` or `.cursor/rules` over recorded copies is told once, as `cursor-rules:link-unpicked` (the picked column's line is `cursor-rules:link`; a switch of mode drops the other's), unless that `link:.cursor` entry, or a `.cursor` in `created-dirs` that the agent-folder pass names, already covers it; uninstall leaves each alone (the stamp, the skills and the `.claude/rules` copies still go through a linked `.claude`) |
| Agents | all 45 are LIBRARY items like skills (seats left the core plugin, 2026-11-23): a folder `<seat>/<seat>.md` in `.alfred/stack/agents`, linked into `.claude/agents/<seat>` for each pick (a folder copy where git cannot commit a link; a junction on Windows since `AGENT_JUNCTION_ON_WIN32` turned on, 2026-11-24; the full copy route writes the folder into `.claude/agents` itself), hashed in the stamp. A seat is dispatched by its bare frontmatter `name`, never `alfred-code:<seat>`. No `Agent(alfred-code:<seat>)` deny row is written: update removes every one it finds whose name is a shipped, retired or renamed seat (any other `Agent(...)` row is the user's), and a seat no pick lists is not linked. A user's own flat `.claude/agents/<seat>.md` is kept and named. Claude Code follows a symlinked agent folder on macOS and a junction on Windows (check 1, both legs, `docs/layered-native-rules-evidence.md`). An update reads the seats off the stamp's picks and the links, so a seat a release adds is offered, never on by itself |
| Installer | `node scripts/install/alfred-code.js <install|update|uninstall>` from the snapshot, one command on every OS |
| Install stamp | `alfred-code.stamp` in the project's `.claude/` at EVERY scope - source commit, `installed:` and `installed-ms:` (the write to the millisecond, which the account-file loss check compares a CLI backup with), `picked-skills` / `picked-agents` (only the PICKS, as `name@home` - a skill plain since 2.1.0, a seat `@alfred-code`: `--installed-only` unions them back so an item a release moves is kept; a stamp with neither line takes what the enabled entries carry), `seats-route` (`library` on a plugin route - the seats are linked copies, the core carries none - or `copy` on the full copy route; `plugin` only on a stamp written before the seats left the core: its first update reads every seat that install ran as picked, copies it and removes the seat deny rows, and a stamp WITHOUT the line, from before 2.1.0, reads the same way - a seat copy edited since, or TUNED (a `model` / `effort` other than the stack's), is kept and named), `library-skills` / `library-agents` / `library-rules` (`name=<sha256>` of each copy as written), `stood-down` (what the full copy route switched off here, `<scope>:<spec>` - the one thing a switch back enables), the LEDGER `managed-env` / `-deny` / `-hooks` / `-mcp` / `-files` (what the run wrote, each at its hash and in the FILE it was recorded for - a move off `local` leaves every row in settings.local.json, and with no ledger a secret-file deny is never claimed; `-mcp` holds an older release's copy-route registrations with their scope, read only by the retire path and uninstall (no run writes a row since 2.10.1; `mcp-held:` and `installed-always-mcps:` are dropped on the next write); a settings or account file the run could not read keeps its rows as recorded. The account `.claude.json` an earlier release registered into is read the retire path's way (`mcp.accountLoss`, `repo-mcp.md`). Update removes what the release stopped writing, a value changed since is the user's and kept; uninstall removes only these - an older release's local-scope registration through the CLI, a user-scope one printed; over an account file unreadable at its start, or replaced since the stamp, it refuses before any change while the file holds none of the recorded registrations, naming the backup that holds them and `/alfred-code:update` as the other way out - the update drops the record of rows the file no longer holds - and a copy put back ends the refusal (review 2.1.6 m3, re-verify N1); at user scope the seat denies and `ALFRED_CODE_HOOKS_OFF` stay, the core still loading - and refuses a stamp with none, or a plugin listing it cannot read, before any change), no data line since the fixed root (an older stamp's `data-root:` and `data-pending:` are read once by `stamp-read.mts readDataLines`, so the mover finds that folder, and dropped by the next write - `repo-memory-data.md`), `memory-lift: pending <settings file>` (the 2.10.1 lift of Claude's own memory switch-off could not read that file; a run at the scope that writes it retries and drops the line, a run at another scope carries it - `repo-mcp.md`), `untrack-told: <path>,...` (the tracked state files under the ignored data root a run named with their `git rm --cached` command, so each is named once; a path no longer tracked leaves it - `repo-memory-data.md`), the workspace-versioning records, each sorted, deduped and written only when non-empty (`stamp-write.mts recordLine`, read by `readAnsweredEnv` / `readToldTracked` / `readCreatedDirs` and passed forward like `untrack-told:`; an older release's rewrite drops them) - `answered-env: <KEY>,...` (a docs versioning the user chose: `--docs-versioning`, `variables.js set`, a carry; a seed adds none, which is how the one remover tells a seed from an answer), `told-tracked: <entry>,...` (what the run already said once: `<folder>` for a tracked `.claude` / `.cursor`, `own:<folder>` for a file of the project's own there, `versioning:<v>` and `versioning-pulled:<v>` for the two tracked-file notices, `agents-asked` when a tracked `variables.json` at local scope held the team's value and dropped a differing `--agents` (the preflight then reads `agents: absent, asked`, so update asks no more), `tuning-left:claude` once the tuning keys an earlier run wrote were named after Claude Code was left out, `link:<path>` for a linked `.cursor` or `.gitignore` the agent-folder pass left alone and named) and `created-dirs: <folder>,...` (a `.cursor` the stack made, removed with its file; also the `.cursor/rules` folder the stack made, removed once empty) - and `cursor-rules: <name>=<sha256>,...` (the `.mdc` copies the run wrote, each at its hash; `remove-nested` keeps the stamp when it cannot remove the stack's `.cursor` file or folder) - and `initialised:` - `pending` until init dates it (or the next run, on an older stamp with memory already off); configure diffs it against `main`. Scopes are `project`, `user` and `local` (`global` is read as `user`; with no `--scope` a run takes the stamp's scope, an `install` with no stamp `local` - the default since workspace stage 1, 2026-11-12 - and anything else `project`; the test sandbox's `scopeDefault` keeps `project` for an install step naming none): the stamp and every copy stay in the project, the scope says where plugin rows are enabled (`user` makes every plugin / MCP call user-scoped), and the stack's settings go to `settings.local.json` at every scope (mode v2 stage 2, 3.11.0: the first update carries each ledgered `settings.json` row there, a row changed since it was written stays and is named; a teammate's clone gets none of them until its own update). The local file is read over `settings.json` key by key. A run that moves an install off `local` reseeds `ALFRED_CODE_DOCS_VERSIONING` to `git` while every copy of the key is the local scope's own `local` at its ledger hash and no rule of the project's own keeps the docs out (`docs.docsVersioningOnLeavingLocal`, stage 1 I2, 3.12: the data root's `/*` the local scope wrote read every such project as kept out); a typed value or `--docs-versioning` stays. In a linked child whose chain holds a value the reseed is not written (workspace versioning D2 rank 2): the stack's own seed leaves through the one remover, so the git files change once. No reader looks for a stamp in the account dir. |
| Convention gate | nine path-scoped convention rules in `.alfred/stack/rules/` |
| Code review | `/review-code` (always installed; a change no plan built) + `task-verify-code` (a planned build) + the `<stack>-verifier` seats; Claude Code's built-in `/code-review` is denied to the model (`guard-fresh-session-start.js`) |
| Security review | `/review-security` (always installed) + the `security-auditor` agent + the pre-commit checkpoint's security half (`habits-commit-checkpoint`), which runs `review-security`; the built-in `/security-review` is denied to the model |
| Project instructions | `AGENTS.md` (seeded to `.claude/AGENTS.md`, or the root on init's place answer or, with no answer, where the project names Cursor; at `local` scope a run that puts a file at the root says git shows it, and writes no exclude line, since a pull writes over an excluded file; `--instructions-at root\|claude` moves an existing AGENTS.md / CLAUDE.md between the two - `seeds.placeInstructionFiles`) - or `CLAUDE.md` on the name answer (`--instructions-file agents\|claude`, kept as the stamp's `instructions-file:` line - none on an install never asked, whose first update asks, from the `update=` verdict of `seeds.instructionsFileLine`; a switch renames the root, `.claude/` and part files, `seeds.renameInstructionFiles`, only while no root or `.claude/` file carries the answer - a root CLAUDE.md stops every AGENTS.md loading). Both asks in `setup-plugin/references/instructions-place.md` |
| LSP | `csharp-lsp` / `typescript-lsp` plugins |

- **The scope rules (the user's spec of 2026-10-08, checked against code.claude.com/docs/en/plugins/cli-reference,
  /plugins/loading, /mcp and /managed-mcp; `tests/install-scope-rules.test.mts`).** Every scope Claude Code
  offers - `local`, `project`, `user`, and `managed` (the admin's). (1) The core installs at the run's scope (the three `alfred-` servers that followed it until 2.10.1 are retired) - except on a `local` run that finds it at `project` or `user` scope with no local row here and ON in this project - by the settings files' word (`effectiveOn`), else the narrowest broader row's own listing flag, never a user row reached past a project row that is off: that row serves the project, so it is only updated there (`plugins.servedBroader`, the owner's report of 2026-11-11 - every local-scope workspace and child listed the core twice); on a local run a local row that is on beside such a row is named with its uninstall command, never removed (`doubledLine`). (2) A plugin at several scopes reads its narrowest row
  (`parsePluginList` ranks local, project, user, managed). (3) An uninstall or a move takes one scope's row; a
  broader row stays, named. (4) An update refreshes every scope a plugin is installed at (`updateEvery`) - a stack
  row already at the snapshot's release is skipped (`atRelease`, `plugin current [<scope>]`: the source step updated
  it, audit 2026-10-11). (5) A narrower scope switches a
  broader row off for itself alone: a plugin through `claude plugin disable --scope <run scope>`
  (`plugins.overrideScope` - configure's drop and both copy-route stand-downs), and the `deniedMcpServers` `{ serverName }` rows an earlier release wrote for an MCP server (the stamp's `mcp-denied:`
  line) are only lifted now - by the retire step and by uninstall (`settings.applyMcpDeny`) - never the account
  `.claude.json`, which the installer does not hand-edit. (6) Moves and removals come from init and configure; update removes
  only what the release retired or renamed. (7) Every mutating `claude plugin` / `claude mcp` call names its
  scope - plugins default to `user`, MCP servers to `local` (the retire path's removes). (8) A managed row is updated (`--scope managed`,
  the one call that scope takes) and never installed beside, uninstalled, disabled, moved or named with a
  `--scope managed` command (`plugins.leftAt`).
- **The typed off-list (3.25; `install/hooks-off-merge.mts`, `install-update-settings.test.mts`).** A name the user types
  into `ALFRED_CODE_HOOKS_OFF` survives the hooks copy route; the merge tells it from the stack's names by the
  `ALFRED_CODE_HOOKS_OFF_BY_STACK` record. Known limits (2026-12-13 triage, one each): with no install record a hook
  named in `settings.json` loses its copy on the second run, while it stays off on both; a `settings.json` list from
  before mode v2 is read as typed (the ruling of 2026-12-12); three crafted inputs - a local `''` beside a record `''`,
  an `--add` and a `--drop` of one hook in one run, an env value that is not a string; the no-record row changes the
  files once while the effective list stays the same; a list that settles only on the second update keeps the hook off
  on every run; the record is not dropped when an install leaves the copy route, so a user who switches routes twice
  and types a name the old record lists sees it dropped once - a safe fix keeps the record in step on the plugin route,
  a design change. Beside it: `scripts/variables-env/view.mts` splits a value on `\n` and `\r` only - `\v`, `\f`, U+0085,
  U+2028 and U+2029 nobody types into a variable value; and the habits A/B grader's matchers (`skill-comply`) each need
  a new matcher in the grader, not shipped code.
- **The mode block (mode commands v2 stage 3, 3.11.0; before it the auto-compact window per model of 2026-10-14).**
  The ten mode keys (`layout.MODE_KEYS`: `ALFRED_CODE_AUTO_RUN`, `_AUTO_RUN_PRESENCE`, `_AUTO_COMPACT`, `_SCORING`, `_SCORING_LEVEL`, `_SCORING_ROUNDS`, `_SCORING_END`, `_SCORING_STALL`, `_SCORING_FLOOR`, `_GUARD_LEVEL`) in the
  env of the checkout's own settings file (`layout.modeFile`: `<root>/.claude/settings.local.json`; a same-repository
  child and a worktree resolve to the top's) are the user's typed modes, and ONE writer holds them, `stack/hooks/
  mode-settings.mts writeModes(root, updates, env)`, which also writes Claude Code's `autoCompactEnabled` and
  `modelSettings.<id>.autoCompactWindow` from the compact key (`1`: `true` and a window per `model-windows.json` row at
  its tier's fresh-session trigger, `compactWindowSeeds`; `0`: `false`; removed: neither) and refuses a file that is
  not valid JSON, tracked by git or unwritable. The installer (`scripts/install/modes.mts`): the settings pass sets the
  block aside before its env passes and puts it back as typed (`setAside` - a 3.10 name held under its new one, a value
  still at the stack's own ledger hash taking its reseed row), and seeds no mode key into a local file with no
  `variables.json`; after the pass one `refresh` call runs `writeModes` - `--auto-compact on` writes `1`, `off` removes the
  key, else a team's `1` (`variables.json`, a chain member's included) is copied once into a file without the key; a
  refused flag (`ctx.compactHeld`) copies nothing - and uninstall's `remove` takes the ten keys out (an emptied file
  goes). `ALFRED_CODE_AUTO_COMPACT` is never seeded since 3.11.0 (`seed: false`, its `flag` the installer's own), and
  the `auto-compact-seed-retired` migration takes a seeded `0` out of `settings.json` and `variables.json` (or the old variables file, where it is not yet converted). The settings
  pass writes no window any more: rows an earlier release ledgered (`managed-settings: <file>:modelSettings.<id>.
  autoCompactWindow=<hash>`) leave at their hash, a hand-changed one stays. `scripts/variables.js set` refuses a mode
  key and names its command. Nothing is written for a model while this file, the sibling project file or the account
  file sets a top-level `autoCompactWindow`, and a model the sibling or the account file names is left to it.
- **The project's own tools skip the data root (the user's ruling of 2026-10-14; `install/tool-ignores.mts`).** A tool
  that walks the tree reads its own ignore file and at most the ROOT `.gitignore`, never the data root's nested one:
  `prettier --check .` flagged 272 files under a project's `.alfred/` (measured on Prettier 3.9.1 - a browser profile,
  the docs, serena's memories), and the config guard keeps the model out of an existing ignore file. `.claude/` too (the
  user's call, same day): a fresh install's Prettier run flagged 13 of the stack's library copies there, and `prettier
  --write .` rewrote them for the next update to write back and validate to call drift. So every run writes one marked
  block - `/<data root>/` and `/.claude/` between `# alfred-code:` mark and end lines - into `.prettierignore` (made
  where Prettier is in use - a config file, a `package.json` `prettier` key or dependency) and into an existing
  `.eslintignore`, `.stylelintignore` or `.markdownlintignore`, re-pointed when an older install's folder moves into `.alfred`. The stamp's
  `tool-ignores:` line (`<file>=created|appended`) is what it wrote: a block the user took out stays out, a file the user
  deleted is not made again, a folder a line of the project's own already ignores leaves the block (both, and the block
  leaves the file), an edit inside the block is rewritten, and uninstall takes the block back - and a file the stack
  made, once nothing else is left in it. An ESLint flat config is code the installer never edits: `/loop-quality code`
  leaves a finding under either folder out of its gate and report instead.
- **`.mcp.json` is never written since 2.10.1** - the stack registers no server. The retire path only takes an older
  release's rows out, where the ledger or the exact shipped shape vouches for them, and gives the file back its bytes
  (`repo-mcp.md`). Every JSON file the installer parses
  that a person may edit (`.mcp.json`, `settings*.json`, the account's `.claude.json`) goes through ONE reader,
  `stack/hooks/json-file.mts` since 3.11.0 (the hooks read the mode file through it; `install/json-file.mts` re-exports it) (`parseJson` / `readJson`; the scripts that read the same files - `plugin-settings.js`,
  `analyze-usage.js`, `library-check.js`, `audit-install.js`, `hud-statusline.js`, `agents-md-check.js` - use it too, and all run from
  the whole tree, so it ships beside them): a leading BOM is stripped, and anything else wrong - a BOM plus
  garbage included - still throws, so it is still unreadable. Every installer WRITE of such a file goes back through the
  same module's `formatOf` / `stringifyLike`, handed the text it read (BOM included - a reader that strips it hands it back,
  as `memory-dir.mts readLocal` does): its BOM, line ends and indent kept, a file with no indented line written with two
  spaces (bug 4 of the complexity audit, 2026-11-10 - seventeen writers re-laid out a CRLF or 4-space settings.json), and so
  do the two init scripts that write a person's settings file, `plugin-settings.js` and `hud-statusline.js`;
  `install-json-shape.test.mts` fails an indented `JSON.stringify` write in `scripts/install/` or those two. Claude Code's own
  `claude plugin install` still re-lays out a settings file it writes `enabledPlugins` into (probed 2.1.322). A BOM'd `.mcp.json` read as empty before (a bare
  `JSON.parse`), and once `keepMcpOrder` kept the BOM every update dropped a pick and its `enabledMcpjsonServers` entry
  (matrix F-BOM, 2.1.6); a new reader of such a file uses the helper, never a bare parse. At project scope, after the retire step's `claude mcp remove` writes `.mcp.json`, the file gets its own bytes back when
  its content did not change, and otherwise keeps its BOM, line ending, indent and key order and every top-level key
  besides `mcpServers` (`mcp.keepMcpOrder`, re-verify 4 T4). `tests/install-mcp-retire.test.mts` pins it.

- **Workspace layering (2026-10-26, on by default from 3.0.0).** A project installed inside an installed folder can join it as a CHILD: it takes the parent's set and
  the variables it reads through the chain, adds its own picks and can ignore any inherited item. Every project has a
  ROLE - `role` (`root` | `standalone`) in its record, or a `parent` (`roleOf`; neither reads `standalone (no role
  recorded)`) - and `above` (a `..` run or `none`) records the tree it was asked against, so the role ask (`roleAsk`) comes back only when that
  changes: init asks it before screen A, configure offers it in the Environment area, and update's preflight prints
  `workspace: role-ask <case> <rel>` for the walk to ask. The record is `<data root>/workspace.json`, read
  through `stack/hooks/workspace-file.mts` (`repo-memory-data.md`) - `parent` here and a `children` entry in the parent;
  a parent counts only while its `children` entry points back (hop
  rule N1, `install/workspace-chain.mts chain`), and the walk stops at depth 8. The installer touches it at TWO points:
  `workspace.prepare` before the run reads its own set (the parent's lines from `--parent-plan`, or from the parent's own
  `update --installed-only --print-plan`; any doubt - a failed or blind read-back, a plan from another folder - leaves
  `parentLines` null, so nothing inherited is added or dropped) with `envPlan` (`ctx.childEnv`) telling the settings
  pass what a child seeds - only the defaults of its `ignore env` keys; the hook loader (`layout.variablesOf`) reads
  the rest from each member's `variables.json` at load, never `MEMBER_NEVER` (the switch, and the time with one project) nor a member's
  whole-hook `HOOKS_OFF` entry, and a 2.12 child's copies still at their ledger hash go - and `workspaceStep` after the settings pass -
  the `claudeMdExcludes` rows for every stamped folder above (linked or not) in `settings.local.json`, ledgered as array
  members - and, after the stamp, `refreshBelow` (2026-11-10: a child installed before its root, or a rule the root
  added later, loaded the root's rules twice until its own next run) writes the same rows into every stamped project
  below whose own switch is on (depth 5, `RESCAN_SKIP`, no link followed), against that project's own ledger under its
  `workspace.lock`: only that array moves, the rest of its `managed-settings` line re-renders byte for byte through
  `stamp.settingsLine`, a failed stamp write puts the settings file back, `--print-plan` never reaches it - and the
  stamp's `own-picks:` / `own-env:` lines that tell a child's own from what it inherits; in a linked
  child it syncs `permissions.additionalDirectories` to the ancestor docs roots (none past an `ignore docs root` here or
  in a nearer member) and to each member's stack store `<data root>/stack` and its `.claude/skills` and `.claude/agents` folders where git shows them, which are the homes a link points at (`memberFolders`; 2026-12-16: the child's
  skill, agent and rule folders are links into a member's store, and a read through a link whose target is outside the
  allowed directories prompts; the store row is kept past an `ignore docs root`, and skipped where the folder is missing,
  sits in the project itself, or really lies outside its member - nothing outside the chain is granted) and
  `permissions.deny` to an `Edit(//<path>/**)` row over each of them (the store too, so the child reads it and never edits
  it through a link) and over every member's
  memory folder that is not the child's own (`ancestorAccess`, `editDenyRule`, `//c/...` on Windows; release 3 - such a
  deny matches the requested path or the file it resolves to, and on macOS and Linux one written through a symlinked
  folder matches its real location too from Claude Code 2.1.268: the permissions docs, 'Symlinks', G4). Those rows open
  the linked folders alone, so it also syncs `permissions.allow` to ONE row, `Read(//<workspace root>/**)` for the
  topmost linked member, any file under it read with no prompt, and `permissions.deny` to a
  `Read(//<root>/**/<pattern>)` row per `SECRET_DENY` pattern (`readRules`; a project's own secret rows reach no folder
  above it), plus the `Read` denies of every folder above the child up to that root, linked or not, each spelled from
  its own folder (`parentDenies`, `workspace-read-rules.mts`; the forms were measured, the file says how). The rule:
  the row adds reading outside the child's folder, takes nothing from what the child reads inside it, and opens nothing
  a folder above denies - so a deny wholly inside the child is left out, one that covers the child or reaches into it
  from above ends the grant, and an any-depth one is carried. Never the root as an additional directory: in acceptEdits mode that writes
  there unasked. No row where there is no linked member, the root is a file system root or is or holds the home folder or
  `CLAUDE_CONFIG_DIR`, its path holds `*?[]{}()!` (or a `\` outside Windows), it cannot be resolved, or the settings
  of a folder above end the grant (a `Read` ask, a deny not carried, a file not read). Order in: the denies, then the allow row, only beside
  them. Order out: a recorded allow row no longer wanted, or of another root, leaves first with its denies in one write
  (`dropReadGrant`, `workspace-read-grant.mts`), as when a child leaves, moves or is ignored. The grant's denies are
  ledgered `permissions.deny[r<hash>]`, a label 3.28.0 drops, so a downgrade leaves them beside the row. A whole set
  standing with no record is ledgered again by the next update (`unrecordedGrant`). Then
  `mcpHint` prints one `mcp <name>:` line per member's local-scope server this project cannot see - a hint, never a
  copy (D8; an earlier release's copies stay as the user's registrations, only their record goes). Joining prunes
  the child's own seeds a member answers, and every installer run in a joined child that writes `variables.json` (and the
  join) removes each value equal to the one the chain hands it (`pruneChained`: after the stamp, since the run
  rewrites the ledger; a line stays, named, where the project's `settings.json`, the account's or the launch
  environment holds another value; never a `MEMBER_NEVER`, `CHAIN_PRUNE_NEVER` (`ALFRED_CODE_DOCS_VERSIONING`: it
  reaches members, and no join or W1 prune removes a child's own value) or `ignore env` key; a run that does not write a
  `variables.json` git tracks - a local-scope one - removes nothing and names each equal key in one line, `write: false`,
  3.12); leaving - configure's leave, or the parent's uninstall
  (`releaseChildren`) - first writes every value the child read through the chain into its own `variables.json`
  (`keepOnLeave`, which now also copies the docs versioning), so nothing it reads changes. DOCS VERSIONING in a child
  (the mechanism is in `repo-memory-data.md`): `settings-write.mts childSeeds` seeds the key only for a FIRM answer that
  differs from the chain, `workspace-role-leave.mts pruneVersioningSeed` is the one remover (`versioning/rank.mts seedLeaves`: a
  stack seed at its ledger hash, off `answered-env:`; at `local` scope it is named, not removed), and a project outside
  any git repository gets no stack seed of it (a seed there leaves). The root's `refreshBelow` writes nothing into a
  child's git files: it names each child whose `.gitignore` head marker lags the effective versioning (`workspace: <rel>
  reads versioning <v> from here - ...`). The child's own run prints the D6b notices (a tracked `.alfred/.gitignore`
  changed by an inherited value; a pulled line that outranks the workspace's). The walks pass `--docs-versioning` only
  for an answer that differs from the parent's value, and `variables.js recommend --child` and `stamp-docs-root.js
  --seed-versioning` read the same ranked answer (a key the chain answers is no MISSING row). A child's
  `--drop` of a line its parent holds writes that `ignore` line and an `--add` of an ignored one lifts it
  (`recordWord`, never on `--print-plan`), so validate and a hand-run update stick; a whole hook the child's own
  `ALFRED_CODE_HOOKS_OFF` names by hand is never added back from the parent's set (3.12, stage 6 M6) unless this run's
  `--add` names it; an install with `--parent-plan`
  adds the parent's set minus the ignores itself, whatever rows the walk's selection kept. It never
  writes a `child` line into a parent: only `workspace.js register` / `join` do, the back-reference being the consent.
  `scripts/workspace.js` is the one CLI the bodies call (`parent`, `register`, `unregister`, `join`, `role`, `ignore`,
  `children`, `status`, `account-instructions`, `plan`, `answer`, `cascade`, `check-loads`, `ignore-child`, `remove-nested`): init reads
  `references/init-role.md` beside `role --when init` and `references/init-child.md` only on its Child answer,
  every role change runs `role --answer <answer>`, update's step 2 reads `references/update-workspace.md` only when `plan` names a second project, a gone
  child, a rescan row or a `nested:` row (every update's `plan` carries `--rescan`; a `nested:` row - a stamped plain subfolder of this repository, `workspace-walks.mts nestedInstalls`, which `rescan` leaves out - is offered a removal, 'Remove the nested install' or 'Keep it', an ask nobody answers (unattended, no ask tool, auto-run) takes 'Keep it', and a joined child that lost its `.git` prints only as `nested:` and is counted `nested` by the cascade (no `!!`, rows below it `skipped`, the summary `cascade: done <u> updated, <f> failed, <s> skipped, <k> nested` with the suffix only when k > 0; 2026-11-19): `workspace.js remove-nested --root . --path <rel>` (`install/nested.mts`; `nested-guard.mts` refuses a folder whose `.claude`, `.alfred`, settings, `.mcp.json` or ignore files are a link, a hard-linked file or resolve outside it, and gates every delete and write; a skipped path keeps the stamp and the run ends `not done`) takes only that folder's own stamped links, copies, generated rules, settings keys, `.mcp.json` entries, `mcp-denied` rows, tool-ignore blocks and stamp, through no `uninstall` call - which would resolve to the repository's top - and never a `claude` call, the account, git's exclude file, a workspace record, its instruction file, an edited copy or its `.alfred` data; a `rescan:` row - no parent, no role recorded, its switch not 0 - is joined with no ask, 2026-11-19, after step 2's answers and before the installer call,
  then checked after this project's installer run with validate's `stack-select.js --redundant` against ONE `--plan-out` read of this project, one fit ask per
  joined child with `redundant:` lines whose Recommended answer writes each as a `workspace.js ignore`; a child an earlier update joined gets the same check again on the items this update added only - `$TMP/added.txt`, the `arrives` rows and the offers taken, read through `stack-select.js --redundant --only <file>` - the user's ruling of 2026-11-19), and `cascade` runs each child top-down from its parent's fresh read-back (a failed project
  skips its subtree, a run is failed on its summary line since the installer exits 0). Update asks first whether the projects below
  run at all (the user's ask of 2026-10-28): 'only this project' is written at the ask as `answer --hold` (the answers
  file's `.` entry), so the one `cascade` line then reads nothing back, runs nothing and names each project below
  `held`, a gone one `gone-kept` and out of the count (`cascade --hold` does the same by flag). `workspace.js` writes each
  line as it is made, so a cascade that outruns the Bash call's 10 minutes leaves the rows it finished, and the walk
  waits for a backgrounded one instead of starting a second. `check-loads` proves the excludes
  with one logged-out `claude -p` in a throwaway account: rules by the `InstructionsLoaded` events, AGENTS.md by the
  built-in plugin's debug lines - a `', '`-separated `loaded:` list in the default mode, and with the account key set
  only a kept count, checked against the files on disk (`docs/workspace-layering-evidence.md`). A local-scope child's
  init hygiene ask passes `git-hygiene.js --local-child`, which offers the data root whatever the docs mode and a
  `.prettierignore` the run created; update and configure pass no flag. Every workspace spawn of `process.execPath`
  goes through `rt.spawnCommand`, which on Windows takes a full path as that file (`resolveWin`, the release 1
  matrix). D5, the account's `instructionFiles` key, is asked once per
  account and ledgered as `managed-account:`; the last uninstall that records it removes it (`lastHolder`). The switch
  is `ALFRED_CODE_WORKSPACE` (`seed: false`, never written), ON by default from 3.0.0 (D9, `layout.switchValueOn`): a
  launch `0` freezes it whatever the files say, else the project's own value decides (settings.local.json, its
  `variables.json`, the settings `env`, so a file `0` beats a launch `1`), else the launch value, and only a `0` turns it
  off; off freezes everything - no lookup, ask, cascade or delta, and nothing it wrote is removed.
- **A root hides what its children also load (2026-11-25; `install/child-hide.mts`, `settings-keys.mts`, `workspace-include/hide.mts`, `install-root-hides.test.mts`).** Claude Code lists a child's `.claude/skills/<name>` in a root session as `<rel>:<name>` once it works there, so a root saw `npm` and `web-app:npm`. The run's last step (`child-hide.mts syncSkillKeys`, after the stamp and after `refreshBelow` re-links the children, so the keys read the links as the run leaves them) writes into the root's own `settings.local.json` one `skillOverrides` key `"<rel>:<name>": "off"` (`<rel>` as the disk spells the child's path) for each skill a child below it (the record's `children` walked down, set-aside ones too, ignored and gone ones not) holds as the stack's - its stamp's `links:` or `library-skills:` line names it and the folder exists - that the root links into its own `.claude/skills` this run (the link step's want: a held member pick counts, a store item kept for a set-aside child alone does not); a child's own folder is never hidden. The ledger row is `skillOverrides{<sha256 of the key>}` at the hash of `"off"` (`settings-keys.mts`; `stamp-constants.mts SETTINGS_PATH` reads it; `workspaceStep` carries the rows still in the file, the last step re-renders the root's `managed-settings` line through `stamp.settingsLine` and puts the file back when that write fails; `carryMemberRows`, `removeManagedSettings` and `refreshBelow` treat it as a member row): a key already in the file with no row, or a value the user changed, is theirs. `workspaceStep` adds the root's native `.claude/rules/<name>.md` of each rule it keeps for a set-aside child alone (`held.keepOnly`) to the `claudeMdExcludes` sync, unless a child that keeps it shares the root's repository (`sameRepo`: such a child reads the root's settings), then the rule stays and one line names it and the child. Known limit: a child's own later run that adds a link leaves the root's key missing until the root's next run. Measured in `docs/workspace-layering-evidence.md`, 'A child's skills seen from the root'.
- **A root trims its child-only skills to their names (2026-11-25; `install/children-only.mts`, `children-only-read.mts`, `child-skills.mts`, `install-root-trims.test.mts`).** A root keeps every skill its children need linked, since its own agents preload them (`skills:` in `stack-graph.json`) and a root session never loads a child's agents. The same last step merges `"<name>": "name-only"` keys into its want map for each skill the top root links that a joined child also links, that no same-repository child holds, that is not locked, and that has a signal - its `evidence.json` entry, the paths of a rule that loads it, or the rule paths of a stack that seeds it - with no hit in the root's own files. Those files are one `walk()` with every joined child excluded and every other repository of its own pruned (`pruneRepos`), handed to `scan` as `files`. A walk stopped at the depth cap, an unreadable catalog or `ALFRED_CODE_ROOT_SKILLS=all` trims nothing, and the step then removes the trim keys it wrote. Why `name-only`: `off` and `user-invocable-only` also take the skill from every agent that preloads it, and `name-only` keeps the preload (`docs/workspace-layering-evidence.md`, d72dc516). The keys share the hide keys' ledger rows, so a user's `"on"` is theirs. A trimmed skill's `<rel>:<name>` key is wanted at `"on"` instead of `"off"` while the bare key is in effect (absent, or `name-only` under the stack's row), so a root session working in that child sees the child's copy in full: a `<rel>:<name>` key outranks the bare key for that copy (1344eea9, same evidence file). A bare key the user set keeps the child key `"off"`, and `settings-keys.mts syncKeys` rewrites a key it owns when its wanted value changes. Before a revert of that step run the root once with `ALFRED_CODE_ROOT_SKILLS=all`, which puts the child keys back to `"off"`; the older `syncKeys` keeps a still-wanted key at its recorded value.
- **A root's start names its members (`rules-session-members.mts memberIndex`).** The main-session start at a workspace root opens
  rules part 1 with a short index - one line a child the root's record lists (ignored ones out, and one whose own record does not point back at the root, rule N1; none while the workspace switch is 0), naming the child's
  instruction file and its `.claude/rules` count - so a session reads each child's instructions before it plans there.
  A child's rule files load natively when the session works in that folder, and the prompt reminder's summary line counts
  them; no block is sent on a touch any more. A resume or fork sends like a startup. `repo-hooks.md`
  holds the caps.
- **A project the workspace ignores (W3, 3.11.0; `install-workspace-ignored.test.mts`, `workspace-cli.test.mts`).** A root's
  `ignoredChildren` (`workspace.json`) marks a path below it: `workspace-file.mts covered` is the one predicate, the
  walkers (`subtree`, `refreshBelow`, the rescan) cut at a covered folder, and `ignoredBy` answers from the TWO holders -
  the folder the project's record names as `parent` (with none, as `above`: a released project whose root sat past a
  nearer stamped folder keeps that root there, the between tree), then the nearest stamped one. `stampedAncestors` carries the cut:
  an ignored project writes no ancestor rows for the folders the mark cuts and instead the six names per folder of the
  range from the ignored path's parent up to the topmost stamped ancestor (`WIDE`: `CLAUDE.md`, `CLAUDE.local.md`,
  `.claude/CLAUDE.md`, `AGENTS.md`, `.claude/AGENTS.md`, `.claude/rules/` as `<path>/**`), and `mcpJsonIgnores` disables
  every `.mcp.json` server of that range less the project's own names. `workspace.js ignore-child --add <rel>` (configure's
  workspace role ask; update's rescan ask went with the 2026-11-19 auto-join) refuses through `markRefusal` (no path below, another spelling on disk, a
  folder of the root's repository or a no-checkout project under a no-checkout root, a folder another stamped folder
  holds), keeps each joined child's values (`keepOnLeave`) and the rules the loader sends it (`keepRules`, [F12]: copied
  into its store, `addToStore mine`), writes the mark, then runs each child's own update, whose `prepare` releases it
  (`releaseChildren({ only, keepRules })`: its record written before its links move), and the cascade below it. Three
  limits: the walkers read the parent's list alone; a root's run refreshes an ignored project's exclude rows, never its
  server rows, which its own run writes; the lift is a hand edit (the entry out of `ignoredChildren`), after which the
  project stays standalone until its role ask joins it. The verb's closing lines (3.12): a failed child update's `!!` reasons, a cascade failure below named apart (its summary's failed or skipped count - the cascade exits 0), a child whose switch is 0 named as released nothing, and under a plain folder each stamped project `stampedUnder` finds; the mark folds `children` by the disk's own rule (`diskFolds`), never the platform's.
- **The store and the links (workspace stage 3, 2026-11-12; `install/links.mts`, `install-store-*.test.mts`, `links.test.mts`).**
  A kind's HOME (`links.homeOf`) is `<project>/.alfred/stack/<kind>` when git cannot commit a link there, else
  `.claude/<kind>` as before. The git state of `.claude/<kind>` (`gitState`): `none` (no repository) and `ignored` are
  linkable; `visible` (git does not ignore it, or tracks a file in it) and `unknown` (git cannot be run) keep the
  copies, with one `<kind> stay as copies` line naming the two ways (the local scope, or an ignore line plus
  `git rm -r --cached`). The first run on a linkable kind renames each recorded copy into the store (`moveIn`; the
  first rename that throws puts back what it moved and the kind runs on copies that run), then `syncLinks` makes one
  link per item - a relative directory symlink for a skill (a junction on Windows) and the same for an agent, which is
  a folder `<name>/<name>.md` in the store (on Windows a junction too since `links.AGENT_JUNCTION_ON_WIN32` turned on,
  2026-11-24: an older Windows copy at its recorded hash is replaced by a junction, an edited one is kept; an older install's flat `<name>.md` at its recorded hash moves
  into a folder, `links.migrateFlatAgents`, and any other flat file is the user's, kept and named) - and the stamp's
  `links:` line records each (`<kind>/<name>=symlink|junction|copy[@<hash>]`; a ledger row stays `agents/<name>.md`, and a
  folder hashes as the flat file did). A link points at the nearest HOLDER: the
  project's own store, else a chain member's. Anything at a link path the stamp does not list - a real folder or file,
  a link of the user's - is left and named. The library hashes (`library-*`, or the copy route's `managed-files`) are
  of the store copies. TWO WRITERS of one store: a workspace root's run, and a child's run adding its own pick
  (`workspace.addToStore`), each under the root's `workspace.lock`; a pick a child adds lands on the root's
  `member-picks:` line, so the root's next read-back holds it (`membersHeld`: a `member pick ... not held` line where
  the root's own kind is not linkable); no seat deny row exists to lift. The root's `refreshBelow` walk re-links
  each moved child (`relink`, under the child's lock); a released or leaving child copies every linked item into its own
  store first (`copyIn`). Uninstall takes the listed links and the store items still at their hash. Readers follow a
  link (`links-readers.test.mts`): the listers turn a symlink dirent into what it points at, and the four skill scripts
  that look for a hook engine beside the skills folder fall back to `<project>/.claude/hooks`.
- **Everything installs from ONE source snapshot** per run (`install/source.mts`, `createSource`), resolved in
  this order: a handed `--source`; the PLUGIN CACHE; the release archive
  (`releases/latest/download`, with a `RELEASE-SOURCE` file naming commit + version); a shallow clone
  of `main`. A change ships only once merged to `main`; until then the per-file fail-soft keeps
  existing copies. Never reintroduce a raw fetch of a repo-owned file (per-file, stale, mixes
  revisions).
- **The plugin cache IS the snapshot, so the common run downloads nothing but a newer release**
  (`pluginCache`, `scripts/install/source.mts`): `<config>/plugins/cache/<marketplace>/alfred-code/<version>/` - under the
  plugins root `CLAUDE_CODE_PLUGIN_CACHE_DIR` moves (`pluginsBase`, through the snapshot's own
  `capture-preferences/scripts/plugins-root.mts`; a snapshot without it reads `<config>/plugins`, E-batch READER-1; the
  protocol's two snippets read the same root, `${CLAUDE_CODE_PLUGIN_CACHE_DIR:-$CFG/plugins}`, run C item 4) -
  is the whole repo, because every marketplace entry is sourced from the repo ROOT (measured on a real
  install) - but with NO `RELEASE-SOURCE` and no `.git`, so its revision is the `v<version>` tag of its
  own `plugin.json` (`readRevision`, shared with `stamp-compare.js`). The NEWEST valid entry across
  marketplaces wins (`sort -V`); one counts only with `stack/skills` + `stack/agents`, so a
  half-written one is rejected. It is by construction the revision the enabled plugins run from. The
  stack writes no cache of its own (the old `stack-source` cache, its promote, the release probe and
  `STACK_SOURCE_CACHE` are RETIRED). A shape change is a THREE-site edit (`scripts/install/source.mts`,
  the protocol's two snippets), covered by `tests/source-cache.test.mts` and
  `tests/install-source.test.mts`. A first run BOOTSTRAPS: no cache on a plugin route installs the
  core first so its cache serves the same run. Every run takes the LATEST: the seed (no `--source`)
  and both protocol snippets refresh the catalog and `plugin update` the installed CORE at each of
  its scopes BEFORE the cache is read - a refreshed catalog alone never moves the cache. Only the core:
  every other entry the stack shipped is retired, and another plugin the catalog lists (alfred-tools,
  session-inspector) is the user's, never updated by the stack (the user's ruling of 2026-10-27). `--print-plan` changes no
  plugin.
- **One download per RUN.** The plugin commands resolve the snapshot themselves and pass it with
  `--source`; the script never deletes a borrowed source (`owned` in `scripts/install/source.mts` is
  false for `--source` and the plugin cache), and the commands remove their `$TMP` on every exit path.
  Standalone (no `--source`) still resolves and cleans up what it fetched; keep that path working.
  Never `rm -rf` a plugin-cache entry: that is the CLI's own plugin install. The bash snippet keeps its
  run marker and `$TMP` under `$TMPDIR` (`mktemp -d "$TD/alfred-code.XXXXXX"` - macOS `mktemp -d` alone
  ignores `$TMPDIR`): a sandboxed command writes only there and in the project.
- **The install is versioned, not the file.** `version:` exists only in plugin.json - a `version:` key on
  a skill/agent/rule is ignored; don't add one. Each run writes `alfred-code.stamp` (source commit, or
  the `v<version>` tag when the snapshot names none, + release version); configure diffs it via the GitHub compare API. A run whose source never resolved
  writes NO stamp.

## The walk text is the run-dir gate's allow list

- `setup-plugin/hooks/run-dir-gate.js` skips the Bash permission prompt in a typed `/alfred-code:init`, `update`,
  `configure` or `validate` walk. What it passes is `setup-plugin/hooks/protocol-blocks.json`, which
  `npm run protocol-blocks` generates from the walk text: every `node "$TMP/repo/..."` call in a fenced block or an
  inline code span of the commands, the references they reach, and the stack skills they follow inline
  (`scripts/run-dir-gate/calls.mts`). Only the hand-kept `NOT_CALLS` skip list stands between the two.
- So an edit to those files is a security change. A new call, flag or value spelling there widens what runs with no
  prompt, and the next release ships it. Why: the user's ruling, 2026-11-20.
- After such an edit, run `npm run protocol-blocks` and read the `protocol-blocks.json` diff before the commit. Name
  each widened entry - script, mode, flag and value kind - in the commit message body. A table that only narrows
  needs no note.
- A backticked `node "$TMP/repo/..."` span in prose becomes an allow, even where the prose says never to run it.
  Write such an example without the `$TMP/repo` path, or list it in `NOT_CALLS` (`scripts/run-dir-gate/constants.mts`)
  with its reason.
- Never widen a value template toward the project folder to stop a prompt. A real call that prompts stays a prompt,
  or gets a body spelling the gate already passes.
- `tests/walk-commands.test.mts` holds every walk call to the gate, and its `EXPECTED_PROMPTS` keeps each walk at 3
  prompts or fewer. A change that adds a prompt fails it; raise the bar only on the user's word.
