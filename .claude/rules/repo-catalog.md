---
paths:
  - "stack/skills/**"
  - "stack/agents/**"
  - "stack/rules/**"
  - "stack/AGENTS.template.md"
  - "stack/skills/**/SKILL.md"
---

# Catalog items - skills, agents, rules, the AGENTS template

How the skills, the 45 agents, the shipped rules and the per-project AGENTS template are delivered and held to each other. Moved here verbatim from the repo `AGENTS.md` so it loads only when you edit these files.

- `stack/skills/` - the house-style skills (`SKILL.md` each), auto-activating on their keywords /
  file types. `habits-plan-writing` is the one home of the plan folder's shape and of the flat section kept until
  4.0.0 (PF1). Every one is LIBRARY (2.1.0) - listed by no marketplace entry, copied into
  `.claude/skills` per pick, the always ones included (locked: adopted by every update, a drop
  refused; `skillOverrides` is the per-project lever, and `library-check.js` flags a `blocked` row where
  one set `off` or `user-invocable-only` hits a skill a shipped rule still sends the model to - 2.1.5 audit
  M75) - and every rule is a library copy in
  `.alfred/stack/rules` the same way (`scripts/install/library.mts`, each copy's hash in the stamp; workspace stage 4c moved
  it from `.claude/rules`), with a marked native copy in `.claude/rules` that Claude Code loads itself (2026-11-23), because a
  plugin skill is locked on and only a project copy can be switched off per project (measured, the
  2026-09-24 library test). `scripts/library-check.js` reports drift and staleness for validate and
  status. A folder already under a catalog skill name that the stamp does not record (a library hash or a
  pick), whose name a project uses too and whose SKILL.md heading (frontmatter `name` + `description`) is not
  one the stack has shipped under that name, is the project's own (M3): never overwritten, pruned, dropped or
  read back as a pick - named once with `!!` where it was picked, and left out of the stamp. 'Shipped' is the
  current heading or a past one in `meta/skill-headings.json` (every heading in git history, `npm run
  skill-headings`, lint 64 holds the current ones to it): checking only the current heading read every copy made
  before the stamp recorded skills as the project's own, so no update touched it (2026-10-16: 14 and 28 such copies
  in two installs, still naming `context7`, ~700-char descriptions on every call). Update now takes such a copy
  over and says so (`taking over a copy the stamp did not record`); `library-check.js` names it `unrecorded`
  before then. The core's SessionStart line
  (`setup-plugin/hooks/library-stamp.js`, at a startup, a `/clear`, a resume and a fork - never a compaction, loading audit 2026-10-21 G12; the fork, audit 2026-10-30 HK-24) says when the copies
  are older than the stack - and, for a stamp from before 2.1.0 (no `seats-route:`) under a core at or
  past it, that the skills and seat copies wait for `/alfred-code:update` (the skew window: the core
  updates itself, the copies do not). `ALFRED_CODE_SKILLS_VIA_PLUGIN=false` restores the 0.2.x copy
  route: the skills and the seats are copied into `.claude/skills` and `.claude/agents`.

- `stack/AGENTS.template.md` - the stack-neutral per-project skeleton a consuming project's
  `AGENTS.md` is filled in from (seeded to `.claude/AGENTS.md`, only when the project has no AGENTS.md or CLAUDE.md - the root
  `AGENTS.md` on init's place answer, `--instructions-at root`, or with no answer where the project names Cursor; the flag, which with `claude` also moves an existing AGENTS.md /
  CLAUDE.md between the two places on init's or configure's ask; the ledger's `AGENTS.md` row is read where the seed sits,
  `seeds.seededAgentsMdPath`; a root AGENTS.md the project owns is checked and improved in place, never overwritten; an unedited `.claude/CLAUDE.md` an
  earlier release seeded is moved by a flag-less `update`, an edited one named with its `mv` command (a run carrying the name
  answer renames instead) - never on an install whose name answer was CLAUDE.md, where the seed, the fill and a part's own file all take that name (the user's ask of 2026-10-21); Claude Code reads AGENTS.md
  natively from 2.1.277, and only while no CLAUDE.md or CLAUDE.local.md sits beside or above it). Conventions ship separately in `stack/rules/*-conventions.md`. Its
  authoring outline (Setup and Key files among it) and keep-out list say WHAT an AGENTS.md holds; the
  always-on `habits-adjust-agents-md` skill is HOW, the one home of the fill (create, or improve with
  every change shown first, a separate part getting its own `<part>/AGENTS.md`) - `/alfred-code:init`,
  `update` and `configure` follow it inline; and `scripts/agents-md-check.js` (AGENTS.md and any CLAUDE.md the project keeps) is the verdict it closes
  on: every named path exists, every command's program resolves on PATH or in the project, no
  placeholder, `TODO` or template text is left, no `## Rules` section still lists the stack's rules (a `stack-rules`
  row: the template lists none since the user's ruling of 2026-10-21 - every rule loads itself - and improve offers an
  older seed's list for removal), and an installer seed still unfilled is named (`--list` marks it). A name in a list of glob patterns is a
  pattern, a path its own line places in the parent directory is read from there, and a line pointing at a generated
  rule is no template text (audit 2026-10-11 SD04: 4 of 4 rows false in six sessions); `--outline` lists each outline
  section a file holds or lacks, the improve pass's compare. Validate runs the check for drift. Its rows are heuristic (measured 2026-09-26
  over four real projects: 39 rows with 1 true, 7 rows once the shapes behind the rest were fixed), so
  no ask marks a check-driven fix recommended - the skill offers each one and the user picks; a stale path whose new
  target the run confirmed on disk is a verified fix, not a check row, and joins the recommended option (usage audit
  2026-10-10).

- `stack/agents/` - 45 subagents, library items like skills (they left the core plugin on 2026-11-23): each picked seat
  is a folder `<seat>/<seat>.md` in the project's `.alfred/stack/agents`, linked into `.claude/agents`, and no
  `Agent(alfred-code:<seat>)` deny row is written (a seat whose preloaded skills were not copied is never picked);
  each seat's `tools:` / `disallowedTools:` lines are GENERATED from its row in `meta/seat-tools.json` by
  `node scripts/seat-tools.mts --write` (lint check 63; 2026-10-14), because the dispatcher lists the `tools:` value
  verbatim in every session's first call. Since 2.10.1 no row grants an MCP server - the stack ships none - so every
  seat holds built-in tools (`LSP`, `Read`, `Grep`, `Glob`, `Bash`, `WebFetch` where it checks outside-world
  claims); the one lift is the user's ruling of 2026-12-10, 'Read-only grant': a row that holds `LSP` also holds
  `serena:find_symbol`, `serena:find_referencing_symbols` and `serena:get_symbols_overview` (serena's `jobs.navigation`
  in `meta/tool-adapters.json`), which the generator writes as three exact tool names, never `serena:*`. Lint check 43
  fails any other server or serena tool and an `LSP` row without the three; checks 54 and 67 pass the bare spelling
  on a `stack/agents/*.md` `tools:` line only. The grant is a no-op where serena is absent or registered under another
  name; a seat body stays MCP-neutral. The generator's whole-server grant form (`<server>:*`, one `mcp__plugin_<n>_<n>` with the rest removed)
  stays for a row that names one;
  their `skills:` preloads are BARE - the project copy (`npm run scope-preloads`, lint check 50).
  A linked seat answers to its bare name (the frontmatter `name`; `alfred-code:<seat>` was the plugin seat's spelling
  until 2026-11-23, spike S1), so every
  body that dispatches a named seat says to dispatch it exactly as the roster spells it (pinned as
  `seat-dispatch-spelling`; `tests/seat-dispatch-spelling.test.mts` fails a new site without it):
  - resolvers: `dotnet-build-error-resolver`, `dotnet-test-failure-resolver`, `ng-build-error-resolver`,
    `angular-test-resolver`;
  - cross-cutting: `issue-diagnoser-ci`, `issue-diagnoser-runtime`, `security-auditor` (read-only
    OWASP/CWE posture audit), `integration-reviewer` (mandatory read-only cross-domain final gate
    against the frozen contract);
  - 30 per-domain seats - `<stack>-solution-designer` -> `<stack>-implementer` -> `<stack>-verifier`
    across 10 stacks (ASP.NET, web Angular, WPF, WinForms, console, Windows Service, Ionic Angular, data,
    DevOps, browser extension); the ten implementers record an in-chat decision through `plan-status.js decide` and
    the ten verifiers read a `Build record` from their brief (PF1, pinned in `seat-prose-audit.test.mts`);
  - seven read-only support seats: `evidence-gatherer`, `test-coverage-analyzer`,
    `architecture-analyzer`, `code-quality-analyzer`, `code-style-analyzer`, `related-project-analyzer`,
    `output-scoring` (mode-output-scoring's grader; both mode skills took their names in the stack-modes rename of
    2026-10-27, and the manifest's `renamed` rows hold the old ones).
  Every seat that judges or writes code holds `WebFetch` (alfred-quality-gates sends its outside-world claims to the
  documentation tools the start line ranks, the vendor's own page when nothing else is registered); the five read-only
  gatherers do not. A seat reports through
  SubagentHandback when its tools include it, else its last message (`verifier-memory-before-report`);
  `tests/seat-grants.test.mts` holds the grants. No seat names a server since 2.10.1; check 59 fails any plugin spelling, and check 67 a retired server id in a seat
  body.
  Pins: resolvers `sonnet`/`high`, designers `opus`/`medium` (the user's choice of 2026-11-21, no A/B yet), verifiers `sonnet`/`xhigh`, implementers
  `sonnet`/`medium`, support seats `sonnet`, and three read-only reasoners on `opus` - `issue-diagnoser-ci`
  `high`, `issue-diagnoser-runtime` and `security-auditor` `xhigh` (the reasons, and the A/B the designer and reasoner pins still lack, in
  `stack/skills/task-solve-cross/references/model-routing.md`). Turn caps (`maxTurns`, 2.1.6 M59 - a runaway
  backstop at twice the most turns measured for the seat's kind over 802 local subagent transcripts, rounded up to
  the next 50; at the cap Claude Code returns the output marked partial (2.1.246+), with no closing status line, which
  every orchestrator routes as a seat death - one scoped re-dispatch, then BLOCKED to the user, pinned as
  `seat-statusless-return`): implementers 250 (max seen 116), verifiers
  350 (152), `architecture-analyzer` 100 (30), and the four resolvers the implementers' 250 (one run seen) since an
  until-green loop is the runaway the cap is for; `code-quality-analyzer` 150 (max 75 over 119 runs, re-measured
  2026-10-30, audit AG-06) and `integration-reviewer` the verifiers' 350 by kind (no run yet, the widest gate); every
  other seat had too few runs, so none. Lint check 15d fails a
  seat with a `## Loop` section and no cap. Captures are deliberate-only
  (`capture-awareness`'s architecture part writes `awareness/ARCHITECTURE-AWARENESS.md` and its line in
  `alfred-awareness.md` - 3.5.0 took the map and code-style captures in as parts; the findings go to `capture-quality`'s architecture-quality part
  (`quality/ARCHITECTURE-ASSESSMENT.md`), the code's to its code-quality part (`quality/CODE-ASSESSMENT.md`), the coverage to its
  test-coverage-quality part (`quality/COVERAGE-QUALITY.md`, 2026-10-29: one skill, a topic word per part, a chain of all three behind one ask), and the awareness to `capture-awareness` (the user's ruling of 2026-10-16 merged the three captures that wrote
  the inventory rule, the run book and the sibling doc: `awareness/AGENTS-AWARENESS.md`, `awareness/RUN-AND-DEBUG-AWARENESS.md` (`PROJECT-AWARENESS.md`, its legacy name)
  and `awareness/RELATED-PROJECTS-AWARENESS.md`, plus ONE rule `alfred-awareness.md` whose `@` imports load all three at
  every session start - an older install's docs and rules are moved by `docs-architecture.mts migrateAwareness`; the run book says how to build, start, reach, log into and hand-check the app, which the
  ten verifiers, `issue-diagnoser-runtime`, `evidence-gatherer` and `integration-reviewer` follow
  before they run it, reading the file only when it is not in context, pinned as `run-book-read-first`); never in a build flow).
  `task-solve-cross` is the single entry-point orchestrator (single-stack vertical per
  `references/domain-trio-protocol.md`; cross-domain runs freeze the contract and end at
  `integration-reviewer`; two tasks sharing a directory run as `isolation: "worktree"` seats, which
  branch from HEAD because the installer seeds `worktree.baseRef: "head"` add-only, and fan in as an
  uncommitted `git apply`).
- `stack/rules/` - eighteen single-job rules, each a library copy in `.alfred/stack/rules/` (stage 4c) plus a marked
  native copy in `.claude/rules/` that Claude Code loads itself (`scripts/install/native-rules.mts`); the loader sends an
  always-on rule only while it has no native copy. On the copy route alone (Cursor runs the plugin's rows as a bare `node`), a Cursor start gets every rule, path rules included, that has no marked
  `.cursor/rules/<name>.mdc` copy in the opened project. The generated rules and the canary seed
  `.claude/rules/alfred-rules.md` (a native rule saying when a stack rule is missing) are in `.claude/rules/` alone. Six always-on `alfred-*.md`
  (no `paths:`): interaction, quality-gates, security, preferences (a pointer to the five preferences docs and
  when each is read - the git lines live in the seeded `GIT-PREFERENCES.md`, the commit checkpoint itself is the
  `habits-commit-checkpoint` skill; the installer stamps the root over its `__DOCS_ROOT__` too), navigation, docs-root (always `<data root>/docs` since 2.8.0 - `ALFRED_CODE_DOCS_PATH` is retired, a leftover
  read first for the 2.x line and moved and removed by update; the installer stamps the root over `__DOCS_ROOT__` on
  every run). `alfred-memory.md` left in 2.10.1 with the memory server (`retired.rules`).
  Skill/agent usage policy + MCP routing live in the GENERATED
  `<docs-path>/awareness/AGENTS-AWARENESS.md`, which the generated `alfred-awareness.md` imports.
  Twelve path-scoped: `markdown-docs.md`, the repair routers
  (`dotnet-repair-agents.md`, `angular-repair-agents.md`) and nine convention rules, each
  glob-attaching ONE file family to its house-style skill. Every convention rule uses the imperative form pinned as
  `convention-rule-first-action` in shared-rules.json, and the load receipt pinned as `convention-rule-load-receipt`
  in the same ten files (`tests/rule-prose.test.mts` fails a mismatch; `skill-authoring.md` left the stack for this repo's own `.claude/rules/` on 2026-10-22) - a new one copies both, never paraphrases them.
  The `baseline-` prefix is retired (2.1.6, the user's ruling): the seven shipped rules and the generated
  `project-*` ones are `alfred-*` (`alfred-git` - retired 2026-10-21 into `alfred-preferences` -, `alfred-awareness`, ...), and `baseline-*` names live only in
  `retired.rules`, `renamed.rules`, the migration code and its tests, and the `docs/*-evidence.md` history. An update over
  an older install prunes the seven old library copies by the `retired` list (the existing policy: by name, hand-edited
  or not, one `rule pruned (retired upstream)` line each) and writes the new ones - an old copy the stamp holds no hash
  for goes only when its successor is recorded and its text is one the stack shipped (`scripts/install/retired-rules.mts`,
  audit 2026-10-10 C10), so an edited one stays. A successor renamed since counts as recorded under its older name
  (`baseline-git` maps to `alfred-preferences`, and a 2.8.0 stamp records `alfred-git`; `renamedRuleClaim`), and with no
  rule recorded a shipped text goes too, whatever the successor opens with. The disk read-back maps a leftover old
  name to the new one through `renamed.rules` (`selection.renameLines`), so no `not found in the stack source` note. The four generated files
  (`agent-capabilities`, `related-context`, `architecture`, `run-book`) are MOVED with their content kept
  (`selection.moveGeneratedRules`, before the docs-root re-stamp) because their captures never re-run by themselves - a
  file already there under the new name wins and the old one is named; `meta/migrations.json` is not the route, its file
  entries are remove-only and applied by the update command. A reader that outlives the update carries both names for
  the 2.x line (the preflight's policy-rev row). A new rule is named `alfred-<job>.md`.
