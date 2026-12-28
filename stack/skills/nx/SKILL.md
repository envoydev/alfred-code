---
name: nx
description: "Use when working in an Nx monorepo - nx.json, project.json, running nx test/lint/build, 'what does this change affect', nx generate. Not for non-Nx repos."
---

# Nx Monorepo

Nx is the project-graph and task layer over a JavaScript / TypeScript monorepo, whatever its framework. Use it the token-cheap
way: orient through the CLI's derived graph, and scope every task to the projects a change actually
touches - never dump the whole workspace or run every target.

## When to use

Use when working in an Nx monorepo - an `nx.json` / `project.json` workspace, or `nx` commands - for the token-efficient way to navigate the project graph and scope work.

Orient through the CLI's derived graph (`nx show projects`, `nx graph`, `nx show project`) rather than reading config, scope every build/test/lint to `nx affected` instead of the whole tree, scaffold with `nx generate`, and enforce module boundaries with tags. Nx answers project-graph and affected questions, the navigation tools answer symbol-level ones, and a framework's own conventions skill answers its code style - this is the workspace layer above them.

Not for a monorepo without Nx (pnpm or npm workspaces, Turborepo).

## Navigate the project graph, do not read it
- Map the workspace through the CLI, not by opening config files: `nx show projects` lists every
  project; `nx show project <name> --json` gives one project's targets, tags, and dependencies;
  `nx graph` (interactive) or `nx graph --file=graph.json` is the dependency graph. Read these
  instead of opening a pile of `project.json` / `nx.json` files to reconstruct the structure by hand.
- Do not hand the whole graph dump into context to answer a narrow question - query the one project
  (`nx show project <name>`) or the affected set (below). The full graph is large; pull only the slice
  the task needs.
- What the cheap call buys, so you can decide before paying for it - `nx show project my-app --json`
  prints the project's resolved configuration itself, inferred targets included:

  ```json
  { "name": "my-app", "root": "apps/my-app", "sourceRoot": "apps/my-app/src",
    "projectType": "application", "tags": [], "implicitDependencies": [],
    "targets": { "build": { "executor": "nx:run-commands", "cache": true,
                            "dependsOn": ["^build"], "outputs": ["{projectRoot}/dist"] } } }
  ```

  An inferred target has no `project.json` entry - `nx show project <name> --web` shows each target's
  source (the file or plugin that added it); verify the view at use instead of grepping for a config
  file that may not exist.

## Scope every gate with `nx affected`
- Run build, test, and lint over the affected set, not the whole tree: `nx affected -t build`,
  `nx affected -t test`, `nx affected -t lint`, against the workspace's `defaultBase` (nx.json), or
  `--base=<branch>` when the change targets another branch. This is the biggest
  token and wall-clock win in a large monorepo - a change to one library tests only that library and
  its dependents, not every project.
- Verification and CI gate on `nx affected`, not `nx run-many` over everything. `nx affected --graph`
  shows exactly what a change touches before you run it.

## The navigation tools vs Nx - route each question to the cheaper tool
Nx and the navigation tools do not overlap; they answer different questions at different altitudes. Route correctly
or you pay for the wrong tool:
- **Nx = project graph and task scoping** (macro): which projects exist, how they depend on each
  other, what is affected, what targets a project has. Use `nx show projects` / `nx graph` /
  `nx affected` - and only these - for those.
- **The navigation tools = code symbols** (micro): where a symbol is defined, who calls it, its type. Use
  their symbol and reference lookups, which resolve across projects because the workspace links them - package-manager
  workspaces with `tsconfig` project references, or `tsconfig` path mappings in an older workspace - so the
  language server follows `@org/lib` imports.
- Never reach for the graph to find a caller (that is the navigation tools' job), and never grep code to compute the
  affected set (that is Nx). Nx knows implicit dependencies and the task pipeline no language server
  sees; the navigation tools know symbol callers Nx has no concept of.

## Scaffold and enforce boundaries
- Generate with `nx generate`, using the plugin for the project's own framework (`nx list` shows the
  installed ones: `nx g @nx/js:lib`, or `nx g @nx/angular:library` in an Angular workspace) rather than
  hand-authoring boilerplate - the generator wires the project's configuration (`project.json`, or
  `package.json` alone in a workspace on project references), its link to the other projects and its tags correctly,
  and is far cheaper than emitting the files by hand. Preview first - `nx g <generator> <name> --dry-run`
  lists the files it would write; then run it and close on `nx affected -t lint` with its result line.
- Enforce module boundaries with tags: set `tags` on each project and turn on the
  `@nx/enforce-module-boundaries` ESLint rule so a forbidden cross-project import fails lint - the
  boundary is a build-failing rule, not a convention.

## The CLI is the lever; the Nx MCP is optional
- Prefer teaching the CLI (this skill) over the Nx MCP server - `nx show` / `nx affected` output is
  leaner than large JSON payloads over MCP. If you do run the MCP, keep it in minimal mode
  (`--minimal` is the default and hides the workspace-analysis tools on purpose - do that analysis
  with the CLI above rather than passing `--no-minimal` to expose them) and prune tools with
  `--tools` globs so its schemas do not bloat every request; reserve it for Nx Cloud connectivity
  and running processes, not workspace analysis.
- Never run `npx nx configure-ai-agents` yourself: it edits the agent files this project owns. It adds a third-party plugin marketplace, plugins that carry skills and an MCP server, and sandbox entries to `.claude/settings.json`, and it takes the Nx block an older version wrote out of `CLAUDE.md` / `AGENTS.md`. Name it to the user, who reads the diff it leaves before keeping it.

## Keep the output quiet
- Nx output is context you pay for: a recent Nx already runs `--output-style=summary` when it detects
  an agent - run counts and one line per failing task, naming the file that holds its full output - so
  pass no style there and read that file to its first real error. Where `nx affected --help` lists no
  `summary` style, run with `--output-style=static` so the captured log is plain lines rather than a
  stream of live spinners, and window a failing task's log to the first real error, not the whole run.
  Reach for `--skip-nx-cache` only when a genuinely cold run is needed.
- Filtering task output: it carries ANSI colour codes and bytes that make `grep` treat the stream
  as binary and print nothing - strip the codes first (`sed 's/\x1b\[[0-9;]*m//g'`) and grep with
  `-a`, so the first filter returns the lines instead of an empty result and a retry.
