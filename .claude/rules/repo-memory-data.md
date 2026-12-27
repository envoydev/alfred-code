---
paths:
  - "stack/hooks/handoff.js"
  - "stack/mcp/data-root.mts"
  - "stack/mcp/data-root/**"
  - "scripts/install/docs.mts"
  - "scripts/install/docs-*"
  - "tests/data-root*"
---

# Memory, docs root and data root

The stores and what each holds, where the docs root and the data root live, and the durable-versus-ephemeral split. Moved here verbatim from the repo `AGENTS.md` so it loads only when you edit these files.

- **No memory server and no memory level** (2.10.1, the user's ruling of 2026-10-24: the stack depends on no MCP
  server). Claude Code's own memory stays ON - the stack switches it off only for a project on custom memory (`ALFRED_CODE_MEMORY=custom`, ledgered), in the file that holds the choice - `settings.local.json` when its env carries the key, else the run's own file - and a scope move keeps the two together (final review I1: a personal choice wrote the switch-off into the committed `settings.json`). A personal choice never takes the team's switch-off out of `settings.json` while that file's own env still says custom (fix-pass review I1: one developer's local key stripped it, and teammates' runs wrote it back). The first update or uninstall past
  2.10.1 lifts the `autoMemoryEnabled: false` an earlier release's memory level wrote, from the run's own settings file
  alone and only for a stamp before 2.10.1 (`alfred-code-mcps.mts liftMemorySwitchOff`); a switch-off set after that is the
  user's and stays. `--memory-level` is accepted and ignored with one line, `ALFRED_CODE_MEMORY_DB` leaves the settings,
  and the database the install pointed at stays on disk, named in the retire block beside its add-back line
  (`stack/mcp/original-mcps.json`, `repo-mcp.md`).

- **Four stores, don't conflate:**
  - Claude Code's OWN memory (`MEMORY.md` + `memory/*.md`, per project) - the lessons and project facts that outlast
    a session; `communication-reminder.js`'s correction line names it for a lesson or a fact a correction states.
  - The PREFERENCES docs (`<docs-path>/preferences/`, below) - how the user wants the work done; the correction line
    names them for a stated preference (`/capture-preferences`).
  - The seats' HANDOFF bus (`stack/hooks/handoff.js`, an engine copied beside `docs.js`) - one note per
    `<feature>/<contract_version>/<seat>[/<task>]`, in `<data root>/state/handoff/<feature>.jsonl` of the MAIN checkout
    (`layout-roots.mts projectRootOf`, so a linked worktree's seat writes where the next reads), read by exact name, purged at
    the run's close, never committed - the EPHEMERAL bus, never a place for what should outlast the run.
  - The session HISTORY (`<data root>/state/history/`, `history-session.js`) - machine-local and never shared: what
    each session did, what was asked and answered, and what the user ruled, script-written, read back at the next start
    on the same branch - a record, not memory. What was asked and answered is saved only where git ignores the record, or
    no repository is there (`history-reads.mts committable`, one `git check-ignore` per pass, `GIT_DIR`, `GIT_WORK_TREE`
    and `GIT_INDEX_FILE` dropped). Where git clearly says 'not ignored', the record is written without it, and a session
    start takes it out of every record in the folder. Where git cannot say (none installed, a broken repository, a
    timeout), a record that holds it stays as it is and nothing new is saved. A record is mode 600 from its next save.
    `history.js find <words>` searches the records beside the docs, the memory folders and the tracked Markdown.
  - What is saved and printed is masked first and cut after, one rule per place (`history-mask.mts`, its lists in
    `history-mask-constants.mts`). Every save masks the record's kept turns and rulings again, and `show`, `last`,
    `rulings` and `find` mask what they print; `find` ranks on the saved text and masks only its 12 rows.
    - **A chat turn**: a line with a credential word is not saved; '[a line about a credential, not saved]' stands there.
      The words: password, passwd, passphrase, passcode, pwd, pw, cred, secret, token, credential, DSN, requirepass,
      bearer, authorization, cookie, pin code, connection string, and key behind api, access, private, secret, signing,
      encryption, account or app - as a word or a part of an identifier, the long ones at a word's end too
      (`PGPASSWORD`), and the Ukrainian and Russian ones. 'pass' and 'pin' count only before `:` or `=` (`DBPASS=`,
      `pin:`), and 'pass' also before a word of 6 or more with letters and digits. The next line goes too after `:`,
      `=`, 'is', 'are' or a `\`, and the rows under a table or CSV header that held one. Also: the shapes below, a
      password on a command line (`curl -u`, `sshpass -p`, `mysql -p`, `docker login -p` and its kin), cards, IBANs,
      mail addresses and phone numbers. A line about a project's token feature is lost from the chat; the docs and the
      code hold it.
    - **Everything else** (rulings, `Resume:` lines, plans, labels, commit subjects, docs): the shapes alone - key blocks,
      known token prefixes, bearer values, a URL's user info, Slack, Discord and Teams webhook paths, secret-named query
      values, long random runs - and a ruled answer that is one value of 8 or more with letters and digits and a sign (`!@#$%^&*`), or
      both cases and two runs of digits, one between letters; a name at a version (`react@19.1.0`) is none. A password
      answered as 'Summer2024' or 'name@2024' stays.
    - What stays raw in a chat turn: 'the key:', an `X-Auth` header, `redis-cli -a`, `net use`, bare hex, one-time
      codes, German, Spanish and Polish words, a value on another line than its word, 'pass'
      or 'pin' with no `:` or `=` after it - a CSV or table column of that name and 'pin code' with a space too. Also a value with no word and no shape under 24 characters,
      a broken word or token, look-alike letters, other command flags (`openssl -k`), a URL password holding '/', a key
      block with its first line cut off, a card or phone number over two lines, 'name (at) host', passport and social
      security numbers.
    - A record of an earlier version holds its raw text on disk until that session's next save.
  Which repos are related lives in `<docs-path>/awareness/RELATED-PROJECTS-AWARENESS.md` (the `/capture-awareness`
  skill, imported by the generated `alfred-awareness.md`), not memory.
- **The docs root lives outside `.claude/`** (2.0.0, the user's decision of 2026-09-26). Claude Code
  protects `.claude/` (only `.claude/worktrees` is exempt): a write there is prompted in default and
  acceptEdits mode, denied in `dontAsk`, and no `permissions.allow` rule pre-approves it
  (code.claude.com/docs/en/permission-modes, 'Protected paths') - so every plan, capture and commit
  receipt the model writes cost a prompt, and a headless run could not write them at all. Since 2.8.0 it
  is always `<data root>/docs` (the user's ruling of 2026-10-20): `ALFRED_CODE_DOCS_PATH` is retired - no run writes it,
  every reader still reads a leftover one first for the 2.x line, and every code home of the fallback spells
  `<data root>/docs` (`tests/docs-root-default.test.mts` holds them to it). ONE `.gitignore` (the user's ruling of 2026-10-13): the data root's carries the docs rules
  by `ALFRED_CODE_DOCS_VERSIONING` (`data-root.mts dataIgnoreText`, `alfred-code-layers.mts ignoreStep`), and an update removes the
  docs root's own file and the nested ones earlier releases wrote (`history/`, the run book's `project-capabilities/`, the
  project memory folder) while each holds exactly the stack's text (`docs.pruneNestedIgnores`). A docs root OUTSIDE the data root, or under a data root whose file is
  the project's own, keeps its own (`docs.ensureDocsIgnore`, never under `.claude/`). `local` keeps the whole docs root out of
  git, `git` commits it but for the run book's old `credentials.local.env`, the awareness inventory and the hooks' pre-2.8.0
  state homes, which a session started before the update still writes and an unanswered hand-set root keeps (`data-root.mts
  DOCS_STATE_IGNORE`; the temp-project matrix of 2026-10-21 found them visible to git once dropped). The hooks' machine state and ledgers left the docs root in 2.8.0 (`stack/hooks/layout.mts`):
  `<data root>/state/` (approvals, session scratch, history, and `quality-runs/`: the units of a `/capture-quality` or `/loop-quality` run, written by `quality-run.js` at the root the command was typed in and swept after 7 days, beside a `claim.lock` held while a call judges and writes and a `<session id>.refused` naming the run a refusal named, of which `collect-session` takes counts, types, states and rounds alone) and `<data root>/statistics/` (block, tool-usage and docs ledgers,
  the usage audit's reports and raw transcript copies), both under the data root's `/*`, so never committed whatever the
  versioning; `docs.migrateLayout` moves an older project's folders there on update, file by file, `git mv` where tracked, a
  doc clash kept at the old path and named (so is a file standing where a folder moves, item 6), a ledger at both homes appended to the new file and any other state file left
  to the new home's copy, the one the hooks read (final review 2026-10-20b C2: kept, the pair clashed on every run). A file `git mv` kept tracked under the ignored `state/` or `statistics/` - or one a teammate committed there - is never untracked by the update (a committed `git rm --cached` deletes it from every teammate's checkout on their next pull): after the moves hold, each is named once with that command and recorded on the stamp's `untrack-told:` line (E-batch ab-C5). The usage audit's copy step still checks `git check-ignore` before it copies; the
  folder was `alfred-code-usage-report/` until 2.1.7 - `docs.migrateUsageReport`, run after this
  file is current, moves it straight to `statistics/usage-report/`, never moving raw copies to a path git would not ignore, never over a session folder the new
  one holds). A file holding a text an earlier release wrote (`DOCS_IGNORE_FORMER`) is the stack's
  and is rewritten; any other text is the project's and kept. THE DRAIN (2.8.0, `docs.docsMovePlan`,
  `alfred-code-layers.mts docsRootStep`): every run moves the stack's docs, unasked, to `<data root>/docs` - from the root a
  leftover key names (settings.local.json over settings.json, Claude Code's merge), else on a stamped install with no key
  from an older install's folder's `docs/` (the one-time move carries it) or the pre-2.0.0 `.claude/docs` - then removes the key from
  both settings files (`settings.mts applyEnv` 3b). A HAND-SET root (`handSet`: a value no release seeded - not `<data root>/docs`, `.alfred/docs`, `.claude/docs` or
  the earlier data root's `docs/` - and no ledger row records) holding the stack's docs is the one exception (the user's
  answer of 2026-10-20 to a side note: it may be the team's own `docs/`, and the entries are picked by name): the preflight
  prints `docs-move: offer <from> -> <to> moves=<names> stack=<n> own=<names>`, update asks it naming every moving entry, and
  it moves only on `--docs-root-move move`, `--docs-root-leave <entries>` naming the team's own, which stay (a name that is
  none of the stack's moves nothing). No keep - every docs file of the stack's belongs under the data root, which is always `.alfred`
  (the user's answers of 2026-10-20 and 2026-11-11); unattended takes the recommended move
  all; no answer (an installer run outside the walk) moves nothing yet, a `!!` line, and the next update asks.
  A kept key carries its ledger row as recorded. Only the stack's own top-level entries move (`STACK_DOCS`: the domains and work folders, every older home a
  migration still moves, the loose legacy `ORIENTATION.md`, `.branches`, any folder holding a `watch.json`): a hand-set root may be a
  folder the project uses too (`docs/`), so its other files stay and are named. One step: `git mv` for tracked files
  (history kept, staged as renames), a rename for the rest, every file put back on any failure, the rule re-stamped -
  with every generated pointer rule (`selection.mts` GENERATED_RULES, and an older install's `project-code-style`) that names the old root,
  which a capture baked in literally (`selection.respellDocsRoot`, M11) - and a restart named; the old root's own
  `.gitignore`, when it holds a text the stack wrote, goes with it (`git rm` where tracked). A move keeps what git
  saw: an old root git ignored, with nothing tracked, becomes a `local` root. A CLASH (a file at both places) moves
  nothing and keeps the key, so the hooks keep reading where the docs are until one side is cleared; so does a
  settings.json key under a local-scope run, which does not write that file (a `!!` line each). A settings.json root
  that settings.local.json hid is named, never moved. An unreadable settings file moves nothing, and the rule keeps the
  root it was stamped with. The launch environment is never read.
- **One data root for the project's data, always `.alfred`** (2.1.0, the user's decision of 2026-09-29; fixed by the
  user's ruling of 2026-11-11, so no settings file names a path) - `.alfred` at the project root, beside `.claude/`.
  A RUNTIME reader (a hook, a copied engine, a skill script, a repo tool) answers `.alfred` and reads no settings
  file; the env reader `layout-plans.mts dataRoot`, pinned as `data-root-reader` at 21 homes, keeps only an ABSOLUTE
  `ALFRED_CODE_DATA_PATH` (a test harness's scratch) and reads every relative value as `.alfred`. The INSTALLER
  SIDE (the installer, `update-preflight.js`, `scripts/workspace.js`, `install/variables.mts`, `init-plan.js`,
  `git-hygiene.js`, `stamp-docs-root.js`) asks the ONE reader `data-root.mts dataRootOf({ projectDir, stampFile })`:
  it reads no env and finds a folder an EARLIER release left elsewhere - named by the key in either settings file or
  the stamp's `data-root:` line, and holding a stack entry (`ROOT_ENTRIES`) - so the mover can bring it in (THE MOVE
  below). The root holds the docs (`<root>/docs`), the hooks' state and ledgers (`<root>/state`, `<root>/statistics`,
  `stack/hooks/layout.mts`), the stack's variables (`<root>/variables.json`, 3.29.0 - before it the old variables file, a dotenv, which the update converts and keeps as `.variables.bak`: every catalog `ALFRED_CODE_*` key but
  the guard key `HOOKS_OFF`, which stays in the settings files; written by the installer and
  `scripts/variables.js set`, ledgered as `variables.json` rows; tracked by git at project and user scope, whose
  `<root>/.gitignore` carries `!/variables.json` (and the old file's line where the project still keeps one) - D6, `data-root.mts dataIgnoreText` - and kept out at local scope; the
  hooks' loader `layout.variablesOf` reads it) and the project's sensitive data (`<root>/.secrets`, a dotenv the user fills by hand -
  2026-10-13; every install writes it absent-only with one comment line and no key, only where git keeps it out,
  `data-root.mts ensureSensitiveFile`; the secret guard keeps its values out of the chat, and `Read(.secrets)` and
  `Read(.sensitive-data)` are in the shipped deny, a bare name matching at any depth per code.claude.com/docs/en/permissions).
  THE RENAME (item 3, 2026-10-25): its name was `.sensitive-data`, and 2.x reads both, `.secrets` first (`data-root.mts
  SECRET_FILES` / `findSecretsFile`, pinned as `secret-file-names`). Two phases, so a session opened before the update
  never loses the store mid-run: the first run beside an old file writes `secrets: dual <by>` into the stamp (`by` the
  session id, else `run-<installed-ms>`, kept as first written) and no `.secrets`; a later run whose session is not `by`
  renames the file alone (`renameSecrets`, at the prior root and the current one, only where git ignores `.secrets`),
  re-points the run book (`repointRunBooks`) and prints the restart line. Both names present, a non-file at `.secrets` or
  an unignored target keeps the old file and says so with `!!`. A fresh install writes `.secrets` and the line at once.
  The way back after a release is a forward fix, never a revert: a reader of the old name alone leaves `.secrets` unguarded. What an older
  release's servers left there - the navigation index, browser profiles holding session cookies, a project memory
  database - is no longer the stack's: never moved or deleted, kept out of git by the root's `/*`. `stack/mcp/data-root.mts`
  is the one home of every place, read by the installer, init's plan and the preflight. `<root>/.gitignore` is `/*` plus
  `!/.gitignore` and, under `git` versioning, `!/docs/` with the docs' machine-state lines (`data-root.mts
  dataIgnoreText`, header-marked, a project's own text kept): a bare `*` would make `git check-ignore` answer yes for the
  docs and the versioning seed would read every fresh project as `local` (a `preferences/` domain holding only the git
  doc the install seeds casts no vote either - `docs.docsVersioningSeed`), and the file re-includes itself so it is
  committed and a teammate's clone has it - except at `local` scope with nothing under it committed (workspace stage 1,
  2026-11-12), where the text is `/*` alone, the run also writes `.claude/.gitignore` holding `*` (`agent-folders/constants.mts
  CLAUDE_IGNORE`, `agent-folders/effects.mts apply`: never over a file of the user's, never where git tracks a file
  under `.claude`, ledgered as the `managed-files` row `.gitignore`, taken back at another scope and by uninstall) and
  the stack's own line leaves `.git/info/exclude` (`git-hygiene/effects.mts rewriteOwnLine`, `drop`). WORKSPACE VERSIONING
  (D1-D7, `scripts/install/versioning/`, `agent-folders/`): `ALFRED_CODE_DOCS_VERSIONING` is read through the workspace
  chain, so a linked child with no value of its own inherits the nearest member's (`stack/hooks/layout.mts`: it left
  `MEMBER_NEVER`; `CHAIN_PRUNE_NEVER` keeps every join and W1 prune off a child's own value). Every installer step reads
  ONE ranked answer, `versioning/effectiveVersioning`: `--docs-versioning`, the carry and the leaving-`local` reseed,
  the project's own value, a FIRM seed (no repository, `local` scope, docs a rule of the repository's own keeps out, a
  docs domain git tracks, or `.branches/` overlays held), the chain, then `git`. A linked child is seeded only a firm
  answer that differs from the chain (never a non-firm one: R-T6-1, only a CHOSEN value chains, so a project outside any
  git repository gets no seed of the key and an existing stack seed there leaves); the one remover removes a stack seed
  at its ledger hash that is off the new stamp line `answered-env:` (`--docs-versioning`, `variables.js set`, a carry),
  and a typed value stays. Under versioning `local` the same pass (`agent-folders/effects.mts`, run twice: early and
  after `ignoreStep`) writes `.claude/.gitignore` = `CLAUDE_VERSIONING_IGNORE` and `.cursor/.gitignore` =
  `CURSOR_VERSIONING_IGNORE` (`*` under a head line; `.cursor` at every scope) inside a git repository only, and takes
  each back at `git`. A file of the project's own stays, and a folder git tracks files in gets one `!!` line (stamp
  `told-tracked:`); a `.cursor` the run made is on `created-dirs:` and goes with its file. A moved link home follows at
  the next run. `.alfred` is as before: at `project` / `user` scope `/.gitignore` and `/variables.json` stay committed (D6),
  and a linked child's `git` text also ignores `/<docs>/.branches/` (D5, `linkedChild`). A root's update names each
  lagging child (D7). The installer keeps it current (`docs.ensureDataIgnore`). THE MOVE
  (`scripts/install/fixed-root.mts`, deleted whole at the support floor): every installer run but `--print-plan` and
  `uninstall` plans from what the reader found and moves the stack's own entries of such a folder - `ROOT_ENTRIES`,
  plus a `.gitignore` carrying the stack's header - into `.alfred` before the run's first write. Entry by entry,
  never one rename of a folder onto `.alfred`; `state/` and `statistics/` merge file by file; `.alfred/.gitignore`
  is written first and the secrets file moves last, only where git ignores its target. Anything else stays in the
  old folder and the run's line names it; the old folder's `.gitignore` is then COPIED, not moved, so what it kept
  out of git (an older server's browser profile) stays out. Any other entry both folders hold is a clash and stops the run before its
  first write (`!! data root: ... merge them into .alfred by hand`); at local scope a folder the team owns (named in
  `.claude/settings.json`, or tracked by git) stops the same way. The run then removes the key from both settings
  files and writes no data line into the stamp. `--data-path`, `--data-move` and `--docs-move` are ignored with one
  line each (`args-constants.mts RETIRED_FLAGS`). THE SKEW WINDOW: until an older custom-root install runs
  `/alfred-code:update`, the new hooks read `.alfred` - defaults, no chain, the old folder's store known only by
  content - so a session left open across the update is restarted (the release note says so).
- **The two experience values** (`ALFRED_CODE_DEVELOPMENT_EXPERIENCE`, `ALFRED_CODE_PROJECT_EXPERIENCE`, 2026-12-27) are free text about one
  developer, which the `habits-dev-time` skill estimates for. A developer's own stands in the `env` of `settings.local.json` at EVERY scope
  (`settings-write.mts` sets the pair aside there, where it moves every other variable at `local` scope) and is written by that skill's
  `scripts/profile.js` alone - the first one into the top parent `show` can reach, so a workspace is asked once. A team's stands in
  `variables.json` and is written by `variables.js set --from <file.json>` alone. The time with one project is in `MEMBER_NEVER`: a parent's value
  says nothing of the child. `unknown` records a skip. One line of 1 to 200 characters (`layout-agents.mts experienceProblem`), and every report
  prints its length (`experienceShown`), never the text.
- **A data root reached through a link is written through** (the run's ruling of 2026-11-18). When `.alfred` or a
  folder under it is a link that leaves the project, the hooks still write their state there - the approval receipts,
  the agent-cap registry, the scoring files, history, snapshots - and trim what the same call just wrote. Why: the
  protective guards read their receipts from `<data root>/state/approvals/`, so refusing the link would leave a blocked
  act with no way to approve it and switch the stateful hooks off silently; an absolute `ALFRED_CODE_DATA_PATH` is the
  sanctioned way to put state elsewhere, and a hand-made link is the same intent. What a link may NOT do is let a
  scheduled sweep list and delete outside the project: `sweepStale`, `sweepScoringFolders` and docs-session
  `sweepRecords` stand down on a folder inside the project that resolves outside it (`hook-prelude-stop.mts leavesProject`).
  The status file alone refuses the link (`session-status.mts linkedState`): another program reads it, so a refusal
  costs only the mod's view.
- **The library skills and copy-route seats live in `<data root>/stack`** (workspace stage 3, 2026-11-12), beside the
  data: `.alfred/stack/skills/<name>/` and `.alfred/stack/agents/<name>/<name>.md`, each linked into `.claude` where git
  ignores that folder (`install/links.mts`, `repo-installer.md`). The store is the stack's copies and the project's own
  items there, never state - the data root's `/*` ignore keeps it out of git at every versioning. A workspace root's
  store also holds its members' picks (the stamp's `member-picks:` line). No hook names the store: each reads
  `.claude/skills` or `.claude/agents` and follows the link; only the installer and `scripts/workspace.js status` name it.
- **The workspace record and the load check live in the data root** (workspace layering, release 1, 2026-10-26;
  JSON since the workspace.json design, 2026-11-10): `<data root>/workspace.json` holds the project's `parent` (a `..`
  run) or `role` (`root` | `standalone`), `above` (a `..` run or `none` - the tree its role was asked against),
  `children`, `ignoredChildren` (W3: paths below a root that take nothing from it; an entry in both lists reads ignored)
  and `ignore` (category -> names; the five stack kinds are written plural - `skills`, `agents`, `rules`,
  `hooks`, `plugins` - and read in either spelling, `workspace-file.mts PLURAL`: a file with no plural key stays singular
  until an update's one rewrite in `refreshBelow`, held while a stamped project below is older than `PLURAL_SINCE`).
  ONE reader parses it for the installer and every hook on both routes:
  `stack/hooks/workspace-file.mts`, an engine copied beside `layout.mts` (`readRecord` -> `state` ok | absent | garbage).
  The 2.11-3.9 line file `<data root>/workspace` (`parent ..`, `child api`; `parent none` reads as standalone) is read
  until the support floor - alone, or beside the JSON as a union - and the installer's next write of the record
  converts it (`install/workspace-record.mts writeWorkspace`, through `workspace.lock` beside it), naming each older-release
  member that still reads the old file. A garbage `workspace.json` is never written over: the installer refuses, and
  the session start says it once (`docs-session.js`). Both files move into `.alfred` with the
  rest of an older folder (`fixed-root.mts`). The hooks read a member's record under `<member>/.alfred` alone; the
  installer's `chain()` reads a member through the reader, so a child's lone update still finds a parent whose data
  sits in its older folder, and an ancestor is read with an env that keeps only the account. `workspace.js check-loads` writes its last result, whatever the state, to `<data root>/state/
  workspace-check.json`, which `status` reads. Both stay out of git through the root's `/*`. `<data root>/agents.json`
  sits beside the record and is the user's alone: hand-edited, read by `stack/hooks/agent-models.mts` (the model a seat
  runs on, `repo-hooks.md`), never written, moved or removed by the installer. Uninstall takes out the
  `parent` and the `children` entry on both sides (`leaveParent`, `releaseChildren`, which first writes each child's
  inherited values into its own `variables.json`) and leaves the rest of the file, as it leaves the data root.
- **A child reads its ancestors' docs and memory, never writes them** (workspace layering, release 3, 2026-10-27). An
  ancestor's docs root is `layout.docsRootOf` - its own settings' leftover `ALFRED_CODE_DOCS_PATH`, else `<its data
  root>/docs`, never the child's env. Its memory folder is `layout.memoryDirsOf`, Claude Code's own rule: the first
  string `autoMemoryDirectory` (the managed drop-ins last first, the managed file, the member's `settings.local.json` -
  the one Claude Code reads, `layout.localSettingsFile`: the repo root's, a worktree's main checkout's, the start folder's
  on Windows - then a leftover in the start folder (E-batch 300-memdirs: a sub-folder start read only its own; the
  write guard still trusts only the root file, and a leftover that sets the key is named with the move - the install's
  `!! memory:` line, an audit row, the guard's `stale-local-memory` denial: R171, `layout.staleLocalMemoryFiles` - never a
  file the repository supplies, tracked or under a symlinked `.claude`, nor a folder holding the project or the home, and
  with the root file setting its own key the fix named is the leftover's removal, review 2026-11-05), its
  `settings.json`, the account's; a leading `~` is the home folder), else `<account>/projects/<name>/memory`, `<name>`
  its git top (a linked worktree's main checkout when the worktree's admin folder links back to it, a bare repository's
  worktree the bare folder - `layout.memoryKeyOf`, Claude Code's own rule; the top itself when the `.git` value, the
  `commondir` text or the back-link is a path 2.1.318 refuses - a UNC or device form, `/net` or another host's
  `/net/<host>`, a first part `network`, `.vol`, `.file`, `.nofollow` or `.resolve` - or walks through a link to one, past
  40 links included: `layout.unsafeLinkPath` / `unsafeLinkWalk`, G2; its darwin automount check is not mirrored) with
  every character outside `[A-Za-z0-9]` as `-`; past 200
  characters Claude Code appends `-<hash>`, which `layout.memoryNameHash` computes (R068, the A5 re-run in
  `docs/workspace-layering-evidence.md`; on Windows, where the hash is of the typed case - measured 2026-11-05 on 2.1.309, G5 - every `<first 200>-*` folder
  is listed beside it, an ancestor's computed folder left out), and `CLAUDE_CODE_PROJECT_DIR_NAME` set means none. The line a child's start
  shows is `layout.workspaceMemoryOf`: the top member's folder, none past an `ignore memory root`, unless exactly one
  folder matches, or when it is one of the child's own. The install opens the docs roots and denies their edit
  (`repo-installer.md`); the hooks read them and guard the memory (`repo-hooks.md`).
- **Two stores, split by durability** (hard rule). The committed architecture docs
  (`<docs-path>/awareness/ARCHITECTURE-AWARENESS.md` + `references/`, owned by
  `capture-awareness`'s architecture part; `architecture/` before 3.5.0, moved by `docs.migrateArchitecture`) are the DURABLE truth every seat reads to orient, refreshed
  deliberately (that part or `/loop-quality architecture`), never after each change. The
  preferences live in `<docs-path>/preferences/`: the code style in `PROJECT-CODE-PREFERENCES.md` (owned by
  `capture-awareness`'s project-code-style part), the user's own `PERSONAL-`, `PERSONAL-CODE-`, `ARCHITECTURE-` and `GIT-PREFERENCES.md`
  (owned by `capture-preferences`; the install seeds the git doc from `git-seed.md`, its consent, checkpoint, safety, attribution and
  checks entries `locked`, and an update restores an edited locked entry from the seed; nothing seeds the personal doc). The
  two personal docs (`PERSONAL-` and `PERSONAL-CODE-PREFERENCES.md`) are the user's own, never the team's: under git
  versioning the data root's ignore lines keep them out of git (`DOCS_STATE_IGNORE`, audit 2026-10-21 Q-1), so a linked
  worktree reads them from the main checkout (the hook and `preferences.js` alike). No rule carries their text: the shipped
  `alfred-preferences.md` names them and when each is read, and `preferences-session.js` pushes the personal doc (how the
  user wants the assistant to work) at every SessionStart, compaction included, and hands the others over at an actor's
  first edit and first git write (the user's rulings of
  2026-10-21; `code-style/CODE-STYLE.md`, `CODE-PREFERENCES.md`, the generated `project-code-style.md` and the retired
  `alfred-git.md` are moved, seeded or removed by `docs-preferences.mts migratePreferences` on update). The run book lives in
  `<docs-path>/awareness/RUN-AND-DEBUG-AWARENESS.md` (`PROJECT-AWARENESS.md`, its legacy name, until 3.5.0 split it into
  project info, run and debug, resources and the user's own `USER-AWARENESS.md`; owned by `capture-awareness`, repo facts first, the user's answers for
  the gaps; `project-capabilities/PROJECT-CAPABILITIES.md` through 2.5.0, moved by `docs.migrateDocsDomains` with its
  `watch.json`, then `docs-architecture.mts migrateAwareness` re-spells its section ids and moves its branch versions; the generated
  `alfred-awareness.md` `@`-imports it so every session loads it at its start): a
  credential appears there only as WHERE it lives - an env var, a vault item, or a key in the
  project's `<data root>/.secrets` (the capture writes its keys empty only when the file is absent) - never
  as a value. The capture's own `credentials.local.env` before 2026-10-13 is moved into that store by every install
  run (`data-root.mts adoptCredentials`, the user's call: one credential home, by update) - the values read and written
  by the installer, never printed, the run book's line re-pointed; a key the store holds with another value, a store
  git would commit (`git check-ignore`) or one that is not a file moves nothing and is said every run until fixed. The findings (`quality/ARCHITECTURE-ASSESSMENT.md`, `quality/CODE-ASSESSMENT.md`, owned by the
  two `*-quality` captures) are the opposite of durable - recomputed fresh every run, so
  `quality/` is a RECOMPUTED domain (`"recomputed": true` in its `watch.json`, written only by `capture-quality`'s architecture-quality part
  through `docs.js watch-merge`): the assessment's located entries are asked at a session's close, set in place on every
  branch, picked after the durable docs and never credited as a docs read; `CODE-ASSESSMENT.md` is `notOwned` there. An
  assessment older than its watch is named by update (`docs.assessmentWatchLine`), never given one by the installer. A doc an older capture left at a former home moves on
  update (`docs.migrateDocsDomains`, absent-only: `PROJECT-CODE-STYLE.md`, `architecture/ASSESSMENT.md`, and the
  orientation doc from `related-context/` or loose at the root, its pre-folder home), and each generated rule naming
  the old path is re-pointed whenever the doc sits only at its new home - the project's own AGENTS.md / CLAUDE.md is
  named, never rewritten (2026-10-10: a moved doc would leave the always-on pointer dangling). The seat handoff note (`<feature>/<contract_version>/<seat>`, a `handoff.js` note
  under `<data root>/state/handoff/`) is the EPHEMERAL inter-seat bus; anything that must survive a fresh clone
  belongs in the committed docs.
