# AGENTS.md - Alfred Code repo

## What this repo is

The single source of truth for the house coding-agent setup - Claude Code in full, Cursor in part - not an
application. It holds what is applied to *other* projects: house-style skills, the base instruction
template, hook scripts, convention rules, agents, and the installer that wires skills / hooks /
plugins into each project. A project names the agents it serves (`--agents`, saved as `Agents`); where that
names `cursor`, the installer also writes each picked rule as `.cursor/rules/<rule>.mdc`
(`scripts/install/cursor-rules/`). No other repo mirrors this one. Consuming projects pull from here; a change
made only inside a consuming project is throwaway.

**The goal every change serves: Sonnet at high / xhigh effort, run through this stack, does better
work than Opus at high effort without it.** Skills, rules, hooks, agents, docs structures and scripts
exist to close that gap - pre-digested context, deterministic scripts and hooks doing the navigation
and checking, small pushed slices instead of broad reads. Judge every design by that yardstick: does
it make Sonnet more correct, cheaper or more reliable? A feature that only pays off on Opus, or needs
the model to infer what a script could state, works against the goal. Prove it like any behavioral
change (see the invariants below).

**This repo's own instruction file is `AGENTS.md`, at the root** (the user's ruling, 2026-11-15). Never add a
`CLAUDE.md`, `.claude/CLAUDE.md` or `CLAUDE.local.md` beside it: Claude Code reads `AGENTS.md` only while none of
the three exists and says nothing when one switches it off (<https://code.claude.com/docs/en/memory>), and
`claude plugin validate` warns on a root `CLAUDE.md`. `npm run kit:check` and lint check 47 fail when one appears.

## Commands

```bash
nvm use                                # Node 26, from .nvmrc - what CI, lint and the gate run
npm install                            # first in a fresh clone
npm run lint                           # scripts/lint-skills.mts - manifest, parity, house voice, the always-on budget
npm test                               # scripts/run-tests.mts - the whole suite, minutes; run it in the background
npm run typecheck                      # tsc over the roots: the .mts code and the // @ts-check JavaScript
npm test -- tests/<name>.test.mts      # one test file, in the environment the runner sets (tests in tests/, helpers in scripts/)
npm run kit:check                      # the files claude-kit manages are unedited, and no CLAUDE.md hides this file
npm run gate                           # lint and test on the committed tree: macOS, Linux (Docker), Windows (a VM)
npm run plugin-manifest                # regenerate the root .claude-plugin/plugin.json after a version bump
```

## Layout - one home per concern

The mechanism notes for each part live in a path-scoped rule in `.claude/rules/` and load when you edit its files. Read the named rule before you change that part; it holds the why, the measurements and the edge cases this file leaves out.

- `stack/skills/` (library skills, each copied per pick), `stack/agents/` (45 seats, stored per project and linked like skills - the core carries none), `stack/rules/` (eighteen shipped rules) and `stack/AGENTS.template.md` (the per-project instruction skeleton): `repo-catalog.md`.
- `stack/hooks/` - twenty-one hooks (the rule loader `rules-session.js` among them) folded into the core `alfred-code` plugin, generated from the manifest's `hooks[]`: `repo-hooks.md`.
- `scripts/install/` - THE INSTALLER, the ONLY route, one `node` command on every OS - and `setup-plugin/`, the ten commands (the six guided ones and the four `mode/` switches) and the router skill. The delivery-surfaces table, the install stamp and the snapshot gotchas are there too: `repo-installer.md`.
- `stack/mcp/` - the record of the MCP servers the stack shipped until 2.10.1 and the retire path that takes them out of an older install: `repo-mcp.md`.
- Memory levels, the docs root, the data root and the two stores: `repo-memory-data.md`.
- `meta/` (never installed) and the repo scripts (`lint-skills.mts`, `analyze-usage.js`, `scan-evidence.js`): `repo-meta.md`.
- `docs/` holds the browser inventory `docs/alfred-code.html` and the evidence files; `assets/` the logo and banner.

**No MCP server ships** (2.10.1, the user's ruling of 2026-10-24): no skill, seat, rule or hook depends on one. A body names the JOB - the navigation tools, the documentation tools - and the session-start tool order ranks the tools for it: the `LSP` tool then a scoped grep, and the vendor's page through `WebFetch`, unless `/capture-preferences tools` ranked a server the user registered. The seats' handoff notes are files (`handoff.js`), and lint check 67 fails a body that names an MCP tool or a retired server. **One lift (the user's ruling, 2026-12-10, 'Read-only grant'):** a seat that holds `LSP` also holds serena's three read-only navigation tools (`jobs.navigation` in `meta/tool-adapters.json`) as exact names on its `tools:` line, generated from its `meta/seat-tools.json` row; lint checks 43, 54 and 67 allow those names there and nowhere else, and the grant is a no-op where serena is absent or registered under another name. **Never `Read` a whole file to find a symbol**: locate it through the navigation tools (`LSP` `workspaceSymbol` / `findReferences`); `Read` is for code already located.

## Working in THIS repo - invariants

- **`develop` is where work lands; `main` is the release branch.** Merging `develop` -> `main` IS the
  release: the workflow rebuilds the archive and tags `v<version>` from
  `setup-plugin/.claude-plugin/plugin.json`. Bump it (plus `package.json`, then `npm run plugin-manifest` for the root
  `.claude-plugin/plugin.json`; lint enforces equality) on `develop` with any release-worthy change - a merge that reuses a version whose tag names another
  commit FAILS the release job (2.1.5 M27; only a manual run with `replace_tag` moves it). Never commit feature work to `main`; keep `main`
  the GitHub default branch. Lint + test workflows gate every push and PR; `npm run gate` runs both here on
  the committed tree, on macOS, Linux (Docker) and Windows (a Parallels VM) in parallel - run it by hand before
  a push that changes Windows path or process handling. The pre-push hook is off (the user's ruling of
  2026-11-03: GitHub CI runs all three OSes on every push); `node scripts/gate.mts --install-hook` turns it back on.
- **CI's commands run here first** (the user's ruling, 2026-11-15). Before a push, run `npm run lint` and
  `npm test` here and push only when both pass; then watch the remote lint and test runs to their end - they are
  what proves Linux and Windows. This is the session's own step: the pre-push hook stays off.
- **Commits carry no trace of the agent** - no co-author trailer, session link or 'Generated with' line. The rule is
  `.claude/rules/commits.md`, shared by every repo claude-kit serves.
- **Security lens.** Before you brief a reviewer - a task review or a whole-branch review - run
  `git diff --name-only <base>`. Where it names `stack/hooks/`, `setup-plugin/hooks/`, `scripts/install/`, `scripts/run-dir-gate/` or `scripts/layer-table/`, paste
  the block below verbatim into the brief; a seat never finds it alone. Where the seat has no Bash, run the
  `git ls-files` line yourself and paste its output under the block. Why: the A/B of 2026-12-10 replayed two guard
  bugs this repo shipped - a timeout fail-open its comment called intended, graded Minor even by a full security
  lens, and a read guard blind to the repo's own `.mts` - and the full lens cost 9% more tokens for one weak hit.

  ```text
  Security lens - this diff touches a guard, a hook or the installer.
  - Fail-open: for each call the code makes that can fail (git, a child process, the file system, a JSON parse, a timeout, a missing helper file), state what happens when it throws, times out or returns empty. A path that lets the guarded action through is Critical, whatever the code's comment says - a 'never block on our own failure' included.
  - File kinds: list the kinds the guard keys on (extensions, tool names, matchers). Compare them with the kinds the repo holds (git ls-files | sed 's/.*\.//' | sort | uniq -c) and the kinds the diff adds. A kind in the repo or the diff that reaches the guarded action without the check is Critical.
  - Each Critical names the input that reaches it.
  ```
- **Public repo.** No private project names or absolute local paths in tracked files.
- **The 1.x name is gone, never reused.** Every install moved onto `alfred-code` (the user's ruling of
  2026-10-07), so no reader of the old spellings is left - not the env prefix, the stamp, the marketplace
  key, the plugin cache dir nor the seat-deny spelling. Lint check 57 fails on any of them in any tracked
  file, history included, with no marker or exemption. Everything is `alfred-code` / `ALFRED_CODE_`.
- **The repo root is the plugin root, so twelve names are RESERVED there.** The `envoydev` marketplace is served from
  [plugins-marketplaces](https://github.com/envoydev/plugins-marketplaces) (2026-11-14), which lists the core from this
  repo; its manifest is the generated root `.claude-plugin/plugin.json` (`npm run plugin-manifest`), and no
  `marketplace.json` comes back here (lint 49). The manifest lists the paths it ships, but a root is auto-discovered
  whatever a manifest lists (measured, spike S9c in `docs/plugin-migration-evidence.md`): a root
  `agents/` or `commands/` loads once PER ENTRY, a root `.mcp.json` or `hooks/hooks.json` loads once
  and is attributed to a different entry each time. So `skills/`, `commands/`, `agents/`,
  `hooks/hooks.json`, `monitors/`, `settings.json` and `.lsp.json` never appear at the root, nor the other
  default locations the plugin reference names - `bin/` (it would sit on every entry's Bash PATH),
  `output-styles/`, `workflows/`, `themes/` and a root `SKILL.md` (a single-skill plugin) (lint
  check 46), and hooks and MCP servers are declared INLINE in each entry instead. `.mcp.json` is the
  one exception, because this repo is also a consuming project: it stays machine-local and
  gitignored, and the temp-project matrix installs from `scripts/clean-export.mts` so it cannot leak
  into a case.
- **Parity / source-of-truth.** Behaviour lands only in `scripts/install/`, the one route.
  `meta/stack-manifest.json` is hand-edited and carries the six lists the seed reads (`npm run lint`
  holds it to disk, the HTML and the skill count). Never patch only a consuming project's copy - the
  installer wipes it.
- **Select a skill by DESCRIPTION, not by name.** Naming works only for a skill guaranteed alongside its
  citer (a frontmatter preload, an own-stack skill). Anything else - a skill no stack seeds, or one from a
  DIFFERENT stack - is described by what it covers. A guard phrase beside the name is not the remedy.
  Lint checks 25 and 26 block a named cite that can be absent; a router hub opts out with an
  `**Availability**` callout. Naming a skill never installs it: `suggests:` is removed (check 27) and the
  graph emits no body-mention edge. Install need is PROVEN via `meta/evidence.json` or a per-stack seed.
- **One home per piece, no duplication.** A deterministic gate -> a hook. A per-file-type convention -> a
  path-scoped rule attaching its skill. A keyword capability -> the skill's description. Cross-cutting
  guidance -> the always-on `alfred-*.md` set. The base template carries only per-project structure + platform routing. Never state one trigger twice.
- **Prove a behavioral change, don't assert it.** A model / effort pin, routing rule or plugin-set change
  ships only with evidence: run the build + tests yourself and read the code, measure the token delta when
  the claim is about cost, and commit the evidence BEFORE any reset. Verify outside-world claims
  (package, version, API shape, CLI flag) through the documentation server in the same sitting and cite it.
- **Every change is proven on a TEMP PROJECT before it is committed - MANDATORY, no exceptions.** Unit
  tests and a green `npm run lint` / `npm test` are necessary, never sufficient. Each change or feature
  (installer, hook, command, skill, rule, agent, MCP, manifest - a one-line or prose-only edit included)
  is exercised end to end from THIS working tree (`--source <repo>`) inside throwaway projects created
  under the session scratchpad (or `os.tmpdir()`), never a real consuming project, and removed after.
  A throwaway run sets `CLAUDE_CONFIG_DIR` beside `HOME`, both into the throwaway folder, since a session
  may export `CLAUDE_CONFIG_DIR` (`seed-sandbox.mts` and `nested-sandbox.mts` already do).
  - Edge cases are REQUIRED, not optional: a fresh install; an update over an older install; a re-run
    (idempotent - a second run changes nothing); a project holding the user's own config the change must
    not clobber (hand-added MCP server, settings key, hook); missing, empty or malformed input (absent
    file, garbage JSON, unset env); every scope the change touches (`project`, `user`, `local`); and
    every boundary the change introduces (at, one under, one over).
  - Read the RESULT, never the exit code alone: open the written `.mcp.json` / `settings.json` / copied
    files and hook output, and assert they are what the change claims.
  - A bug found blocks the commit AND the release: fix it, add a regression test, re-run the whole
    temp-project matrix. A case not run is reported as NOT RUN, never implied as passing. No 'done',
    commit, version bump or `develop` -> `main` merge until the matrix is green and its commands plus
    results are in the report.
- **House voice:** direct, lean, single dashes not em-dashes, single quotes in prose, recommend one
  option with a reason. Lint check 32 sweeps `stack/`, `setup-plugin/`, `meta/` for em-dashes, and
  those plus `scripts/` for characters nobody can see (zero-width, bidi, a BOM past byte 0 outside a
  `.ps1`, the tag block) - write one as an escape. A joiner or direction mark a script needs is text:
  a ZWJ between two emoji parts or two non-ASCII letters, a ZWNJ between two non-ASCII letters, either right after an Indic virama, an
  LRM / RLM / Arabic letter mark (U+061C) beside one.
- **The always-on surface has a BUDGET.** Lint check 33 (`scripts/always-on-surface.mts`) sums what the model is sent - the pathless
  `alfred-*.md` rules as injected (frontmatter and HTML comments stripped), every agent DESCRIPTION and its
  `(Tools: ...)` listing suffix,
  every skill DESCRIPTION plus `when_to_use` (a `disable-model-invocation` skill's is not in context, so
  its description is skipped), and the fixed text every generated capabilities rule carries (the usage
  policy and the locked-server row) - prints each part, and fails over 80,000 chars (raised from 70,000 on
  2026-10-13 when the seats' tools lists began to count - 76,449 measured, 21,955 of it the lists, 9,109 once the lists
  were generated as one grant per server on 2026-10-14, `scripts/seat-tools.mts`; lowered from
  160,000 on 2026-09-29, about 40% over the measured total; 63,484 on 2026-12-27 (3.29.0): pathless rules 29,266, agent
  descriptions 13,122, their tools lists 6,920, skill descriptions 11,976 with 9 manual-only skipped, capabilities
  fixed text 2,200 - lint prints today's; the pilot-3
  trim cut each rule clause to its imperative plus a one-line reason, the stories
  moving to `docs/baseline-rules-evidence.md`, and the 2.1.2 cap below cut the skill descriptions from
  50,719; the whole-file count it replaced read 51,473 and missed the generated rule). A rule moved into the
  baseline set or a grown description is costed against it. `/alfred-code:status` reports an install's
  own floor. An AGENT description is capped at 300 chars (check 15b): the 'Use when...' sentence and its
  'Do NOT use' (or 'Not for') clause, the rest in the agent's ONE `## Scope` body section (both held by 15b since
  2.1.5, M55) - the dispatcher's listing carries
  every enabled seat's description in every session's first call. A SKILL description (plus any
  `when_to_use`) is capped at 160 chars (check 15c): 'Use when' / 'Load when' with the strongest trigger
  phrases and at most one short 'Not for', the rest in the body's `## When to use` section. Claude Code
  lists every model-invocable skill's description on every turn inside ONE budget that scales with the
  context window, and past it drops the least-used skills' descriptions whole
  (<https://code.claude.com/docs/en/skills> - read the figure at use, never pin it here). Measured on a
  TypeScript install, 200K window, Claude Code 2.1.284: '39 skills, 19901 chars > 8000 budget' before the cap,
  '39 skills, 10781 chars' after it (the drop is exactly the 9,120 chars the stack's 24 listed descriptions
  lost), the other 15 entries (~6.5K) not the stack's to trim. The stack's share there is 4,610 chars in 27 entries on
  2026-12-27, and the installer seeds `skillListingBudgetFraction: 0.02`, twice Claude Code's default. The authoring
  method is this repo's own `skill-authoring` skill.

## Maintenance gotchas

- Editing a consuming project's installed copy is local-only; mirror it into `scripts/install/` here.
- Authoring a skill in `stack/skills/`: the method is this repo's own `skill-authoring` skill (`.claude/skills/`,
  beside `plugin-packaging`; this repo's `skill-authoring.md` rule loads it; its A/B is `scripts/skill-comply.mts`). It
  left the stack on 2026-10-22 - it serves authoring the stack, so no install carries it. Both skills, with
  the rest of the shared set and their rules, come from
  [claude-kit](https://github.com/envoydev/claude-kit) (`.claude/kit/lock.json` lists them): change them there and
  sync, never here - `npm run kit:check` fails on a local edit. On top of it here - the
  parity lint, HTML + count sync, house voice. A stop's question is written as an ASK TEMPLATE - a
  fenced `ask` block, the question on its first line, then one `- '<label>' - <why>` line per option -
  and lint check 61 fails one that marks no option `(Recommended)`, or two, or lists the marked one anywhere
  but first (a label runs to its last quote before ` - `, so an apostrophe stays in it); the three flow skills
  (`task-solve`, `-cross`, `issue-diagnoser`) carry theirs in SKILL.md at a count pinned in
  `ASK_FLOW_TEMPLATES`, so one stop dropped back to prose goes red (pilot 3: 18 of 40 flow asks had no mark,
  and the approver took the first option each time). The init / configure walk's layer asks are templates too (`setup-plugin/references/walk.md` and `references/init-install.md`, pinned in `SETUP_ASK_TEMPLATES`): each layer's first ask is a single-select (keep the marked rows / pick / add every / only the locked rows) and 'Pick' opens ONE call of up to 4 multi-select questions grouped from the table's own labels, so no per-row change is typed.
- Skills serve Cursor too: a skill body stays platform-neutral (conditionals like 'INLINE when no
  dispatch'), never forked per platform.
