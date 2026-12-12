---
paths:
  - "stack/**"
  - "setup-plugin/**"
  - "meta/**"
  - "scripts/**"
  - "tests/**"
  - ".claude-plugin/**"
  - "package.json"
---

# Plugin handling

Adding, changing, renaming or removing anything the plugin ships. `AGENTS.md` holds the why; this is the order of work.

## One home per item

- No MCP server ships (2.10.1): a server comes back only through a new spec, never as a manifest row added in passing; `repo-mcp.md` holds the record and the retire path.
- A skill is `stack/skills/<name>/SKILL.md`, an agent `stack/agents/<seat>.md` plus its `meta/seat-tools.json` row (its tool lines are generated), a rule `stack/rules/alfred-<job>.md`, a hook `stack/hooks/<name>.js` plus its `hooks[]` row, a command `setup-plugin/commands/<name>.md`.
- `meta/stack-manifest.json` is hand-edited and lists every one of them. Change the item and its manifest row in the same step.
- A rename adds a `renamed` row (old to new), a removal a `retired` row, or installed projects keep the old copy or prune it wrongly.
- New names are `alfred-code` / `ALFRED_CODE_`. The 1.x name is gone: lint 57 fails on it in any tracked file.

## Generated files are regenerated, never edited

- `meta/plugin-entries.json`, the root `.claude-plugin/plugin.json` and `meta/stack-graph.json` come from `npm run plugin-manifest` and `npm run graph`.
- The catalog is not here: the `envoydev` marketplace lives in envoydev/plugins-marketplaces and lists the core from this repo. A catalog change (a description, a category, a new plugin) is a commit there.
- `meta/skill-headings.json` comes from `npm run skill-headings`: run it after a skill's `name` or `description` changes (lint 64), so update still knows the copies made under the old heading.
- Run them after any item is added, renamed or removed, then `npm run lint`. A stale generated file fails lint; fixing the output by hand is overwritten by the next run.
- The repo root is a plugin source. Never add `skills/`, `commands/`, `agents/`, `hooks/hooks.json`, `bin/` or another reserved root name (`AGENTS.md` lists them); declare hooks and servers inline in the entry.

## One version

- The version lives in `setup-plugin/.claude-plugin/plugin.json`, the generated root `.claude-plugin/plugin.json` and `package.json`. Bump the first and the last, run `npm run plugin-manifest`, all together on `develop` with any release-worthy change; lint fails on drift.
- The release tags `v<version>` from `plugin.json`. A version whose tag already names another commit fails the release job, so bump before merging, never after.

## Release

- `develop` is where work lands and `main` is the release branch. Never commit feature work to `main`.
- Merging `develop` into `main` is the release: do it only on the user's explicit word, after the proof below, and report what was not run.

## Proof

- A change to any shipped item runs `npm run lint` and the tests that cover it per batch, the full `npm test` once at the end, and is exercised from this working tree in a throwaway project (`--source <repo>`), never a real consuming project. Read the written files, not the exit code.
- A description stays inside its cap (agent 300, skill 160 characters) and the always-on budget of lint check 33; a longer trigger goes in the body.
- The repo is public: no private project names or absolute local paths in a tracked file.
