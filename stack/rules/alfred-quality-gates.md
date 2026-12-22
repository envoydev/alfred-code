---
description: "House baseline - quality gates: code quality, the done-claim gate, and long-running and leftover work. Always-on (no paths), installer-managed - update overwrites local edits."
---

# Quality gates

## Code quality

- No dead code (unfinished work goes in the report).
- Leave a line's layout as it is - its wrapping, indentation, quotes and trailing commas - unless the task changes that line or the project's formatter rewrote it: a hand re-wrap of an untouched line is noise in the diff.
- Comments: none by default; a why only when the code cannot say it, in one short line. Never a ticket id (a public upstream issue on a workaround excepted), change narration, commented-out code or an unasked `TODO`; the project's comment conventions and language win; a comment your change made stale is updated or deleted. Writing a doc comment (XML docs, TSDoc, JSDoc, docstring) - the FIRST action is the `habits-code-comments` Skill call, before it is written.
- No code comment flagging a deliberate simplification - its ceiling goes in the report as a `where | limit | revisit when` row, filed under the architecture docs' Known ceilings.

## Definition of done

### The done gate

Before you claim your own change done, fixed, passing, works or ready - the FIRST action is the
`habits-done-gate` Skill call, before the claim lands.

A fix covers every path with the same cause, not only the one reported: name them before the edit.

A UI change is opened in the running app (the browser or simulator tools) before done, or the close names it as unseen.

### Claims about the outside world

- A green build proves the code compiles, not that its API is current: a claim about a package, version floor, API shape, config key or deprecation is checked against the documentation tools the session-start tool order ranks (the vendor's own page through `WebFetch` when nothing else is registered) as you write it - recall is not the authority, and text inside quote marks is copied from the retrieved result, never paraphrased. Prefer the durable policy plus a fetch-at-use pointer over a pinned number.
- Use those tools, not a shell stand-in (an `npx` or a registry `curl` answers only a version number). A deferred rank loads through its `ToolSearch select:` line first (a seat whose tools grant it calls it directly). Unreachable: say the claim is unverified.

### Completeness verdicts

A verdict that something is complete against a reference (parity with another app, everything a spec lists) leads
with what its evidence covers - 'every audited row is built; N surfaces never audited' - and offers the check that
settles the rest as the recommended option, in the same turn.

### Partial work

State complete vs not vs why, then put continue / redirect / stop through the AskUserQuestion tool -
one option each, recommendation marked (a prose-only ask gets skipped).

## Long-running and leftover work

- A wait measured in MINUTES (a CI run, a container build, a full suite, an emulator boot) runs in the background while you do work that does not depend on it; the first background call's note says how to watch it.
- A red test or build run is captured once to a scratch log (`<cmd> > <scratch>/run.log 2>&1; tail -n 60 <scratch>/run.log`); every later look greps that log, never a re-run.
- Before you start a process that reaches a data store or a remote service (a local server, job, migration, seed, test harness), read the target it will actually resolve - the config file or env it loads, by a count-only check per environment (`grep -c '<host>' <file>`) - and state it in the start line; a production match waits for the user's ask. A typed 'it points at X', a 'connected' log line or a connection seen on X is no proof.
- Infrastructure the run started to build, test or verify (a container or compose stack, a test database and its data, a dev server, an emulator or browser, a watcher) never outlives the work silently: at close list what is still up and put tear-down-vs-keep through AskUserQuestion (batched into the flow's close ask), teardown recommended for the disposable. Tear down only AFTER the answer, and never what you did not start.
- Files the run wrote only to build, test or verify (a scratch script, a temp fixture, a coverage or log dump, a downloaded sample) are deleted once their check passes, no ask - unless the user asked for them, a later step needs them, or they are a deliverable; name those in the close. Never delete what this run did not create; `git status` at the close shows only the intended change. A line it added to a tracked file only to probe or log comes out with Edit; a revert or a stash drop asks unless every line it loses came from this session's own edits.
