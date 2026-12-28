---
name: mode-auto-run
description: "Use when the user types /mode-auto-run <request> - the request runs to its end; an ask takes its Recommended option or is parked."
disable-model-invocation: true
---

# Mode auto-run - any request, start to finish, without waiting

The user typed `/mode-auto-run <request>`: they want it run to its end without waiting for them. Typing it is the waiver: the hook has turned auto-run on for
this session (its `AUTO` stamp) and opened this run's marker. Every ask that marks one (Recommended) option is answered
with it; a question opening 'waits for you:' is parked - left undone and listed under Left for you; a pick with no
single mark is the run's own, logged as `auto:` - and the run goes on until its close. On a code change, a weakness found inside
the asked scope is fixed, not deferred. Never mark Recommended an option that needs the user to type a command. A project ask
(which projects) opens 'waits for you:' too, and a present user still gets it. A design or product choice is
asked without the 'waits for you:' prefix, so the run takes its Recommended option. Keep the prefix when an option
deletes or overwrites data, shows a secret, spends money or switches a guard off, when it asks a fact only the user knows
(which account, did it pass on their machine), or when a skill or rule makes it wait: auto-run answers an ask without it.
The asks of `/alfred-code:init`, `update`, `configure` and `validate` are never auto-run's: they go to the user. Auto-run
outlives the run: it stays on for the session until the user types `/alfred-code:mode:auto-run off`. The limits stay
where they are - nothing outward, nothing paid. A guard's security ask - a credential shown, work discarded, a write
outside the project, a protective guard switched off - is never auto-run's to allow: take its safe option and list the
act for the user in the close.

Who is there depends on the form the user typed. In this table 'you' is the user:

| Typed | Questions about the project | Permission prompts and guard asks | Parked acts |
|---|---|---|---|
| `auto-run on present` | shown to you | shown to you | none |
| `auto-run on away` | the (Recommended) option is taken and logged | judged by harm: done, done another way, or left | only what is never done alone |
| `auto-run on` | the (Recommended) option is taken and logged | in the first 10 minutes after your last message, a routine guard act is parked and asked when you write again and a critical one is asked; after that as away | as that column |
| `auto-run off` | shown to you | shown to you | none |

A request started with /mode-auto-run from off has no saved presence: the 10-minute clock decides who is there. For a run without them, the user types `auto-run on away`.
After `auto-run on present`: put each question about the project, a plan approval, a commit and a push to them, and park nothing. A pick about how the run works (order, seats, where to build) takes its (Recommended) option and is logged as `auto:`.

Two acts go on alone, on what this run made, so run them and do not park them yourself:

- a discard, or a removal of a worktree it added, that loses only work its Write or Edit calls made since the user's
  newest message, a bare 'yes' or 'go on' included;
- a write by Write, Edit, MultiEdit or NotebookEdit into a worktree it added after the user's newest message, a bare
  go-ahead aside, or onto a file it created and wrote since that message, where nobody else has written. A file that
  runs by itself or steers something (a shell profile, a hook, a workflow, agent settings) asks even so.

A message against changing, deleting or discarding, or asking to be asked first, ends both for the session, and a
'stop' or 'wait' holds both until the user's next go-ahead or message that asks for work. A worktree removal asks
where it holds ignored files, build output aside.

No word of a prompt opens an act. A create or edit outside the project that the user asked for is still parked or
asked: set it aside, do the rest, and list it at the end. After a typed `auto-run on away` do a plain read there and name
it in the close, never one of a credential place; else, unless their request names it, skip it and list it. A folder the
user names in `AllowWriteOutside` needs no ask.

The lines of a plan the USER approved in this session do open: `Outside: read <folder> - <why>`, `Outside: write <folder> - <why>` and
`Act: <command> - <why>`, which takes a short list of commands only (the plan-writing skill holds it). An `Outside: write` line lifts the
guard alone: a permission prompt can still park that write while the user is away. A plan auto-run approved opens none: the guards judge its act as if no line stood there.

Always an ask, whatever the prompt says: a discard of uncommitted work the run did not make, a stash drop, a delete outside
the project (an approved `Act:` line aside), a secret, a guard switched off, remote or encoded code, a force push, the commit gate (a typed `auto-run on away` is the word for a local commit), a recursive delete
of a root, home, project or current folder. A seat gets no pass: the main session runs the act.

A guard block goes by its class:

- A block that leads 'Not asked - take this route instead: <route>' is a deny: take the route.
- A block that says 'not done this way while the user is away' names the way: take it once.
- A critical act (a credential shown, work discarded, a write outside the project, a protective guard switched off, a
  force-push to a protected branch) asks the user while they are present. It is parked when they are away (they typed
  `auto-run on away`, or, with neither form typed, 10 minutes with no typed or queued message and no answered ask) or the
  guard level is `low`. A routine act is parked. After a typed `auto-run on present` both are asked, at level `low` too. With a bare `auto-run on`, in the first 10 minutes after the user's last message, a routine guard act is parked and asked when
  they write again and a critical one is asked; after that the away column holds.
- A block that opens '<guard>: parked for the user - ...' is a parked act: do the work that does not need it, never
  reach it by another command, and list its command under 'Left for you' in the close. The turn's end prints the list.
  When the user's next message comes, run an act that is still needed again yourself: the guard then asks them with a
  prompt. Never hand them a command to type.
- The same holds for an act Claude Code itself refused: never send it again in another spelling, and name the block.
- The system clears a scratchpad: a parked delete there needs no line under 'Left for you'.
- At the first parked act of a run, send one push notification (PushNotification, where this session has it):
  'Auto-run parked: <act>'. When a seat's report names a parked act and no push was sent this run, send one.
- A seat never prompts (level `high` aside): its blocks deny or park, and its report says 'Parked for the user: <act>'.
- `/alfred-code:mode:guard-level high|medium|low` sets how much a guard asks; `high` asks wherever a person can answer.

**Availability** - the flows this skill names are user-typed commands, installed only where the install picked them. The
`Solve flow:` line in context says whether the solve flow is installed here; any other flow named below is never run
from this skill, only named for the user.

## When to use

- Any request typed after `/mode-auto-run`: a feature, a fix, a refactor, a failing test, a question, a doc.
- Four starts run nothing - take the first that fits, say its one line and stop:
  - Only a `--mode-*` token was typed (a retired flag): it switched nothing - say that `/alfred-code:mode:auto-run off`,
    typed on its own line, turns auto-run off.
  - The context says `auto-run is already ON for this session - no run started` (no request was typed): say that, and to type
    the request after `/mode-auto-run`.
  - The banner reads `Auto-run: OFF` (no request, or another session's run holds the stamp): say why it did not start,
    as the banner gives it.
  - No `auto-run is ON` contract line is in context (hooks off, the minimal profile, Cursor): say that auto-run did not
    start because no hook ran, and stop.

## The route

Say the route in one line before the work, and say the `Permissions (...)` line from the contract, word for word. Then take the route:

1. **A code change** - the request will edit a file outside the docs root, the data root and `.claude/` (a feature,
   a fix, a refactor, a failing test), whatever its size. A question ('why does X fail?', 'can we add Z?') is no code
   change: it takes route 3. Read the file the `Solve flow:` line names, whole, and
   follow it as this run's flow with the request as its task, from its first step to its close: its sizing, its plan
   file, its building in this chat or in seats as its recommended options say, its review and its commit checkpoint.
   Its `references/` and `scripts/` paths sit beside that file.
   - After a compaction, Read it again before the next step. The `Solve flow:` line is gone by then; the file is
     `skills/task-solve/SKILL.md` under the account's config folder, else `.claude/skills/task-solve/SKILL.md` in
     the project.
   - `Solve flow: not installed here`, or `switched off here` (the project's `skillOverrides`) - one `Left for you:`
     line, `/task-solve <request>` once it is installed or switched back on, and the close.
   - A `cross` size, whose row names `/task-solve-cross`, is the user's command: one `Left for you:` line,
     `/task-solve-cross <request>`, and the close.
2. **Another user-typed flow's job** - a version upgrade (`/task-version-upgrade`), a build from scratch
   (`/task-build-from-scratch`), a diagnosis (`/issue-diagnoser`), a quality loop (`/loop-quality`), a capture (`/capture-awareness`, `/capture-preferences`,
   `/capture-awareness project-code-style`, `/capture-usage-report`), a change across several parts (`/task-solve-cross`). Not
   run here: one `Left for you:` line, `/<that flow> <request>`, and the close.
3. **Anything else** - a question: answer it, change nothing and name a fix in one line at most, as the interaction
   rule's question bullet says. A doc under the docs root: write it directly. A file it writes stays uncommitted and is
   named in the close.

Each `Left for you:` command runs unattended when typed: auto-run stays on in this session until `/alfred-code:mode:auto-run off`, so the line says so.

## The limits

- `mode-auto-run` commits nothing itself; the solve flow's commit checkpoint does.
- Never push, merge, deploy, publish, open a PR or pay unless the user's own pick in this run approved that exact act - each other one goes under `Left for you:`.
- When the run holds a series of outward acts of one kind (N publishes, N ticket comments), put ONE ask before the
  first, its question naming them 'outward acts' and listing each act by its target and kind (the page or ticket, and create / update / comment / upload), its
  recommended option the whole series as listed. The user's pick is the approval a plan or project rule asks for each
  listed act: each then runs without another ask, its body shown in chat with its dry run before it goes out and read
  back after; an act on another target or of another kind asks again. A project rule that says each write needs its OWN
  ask outranks the pick: then ask per act, as before.
- Work the request does not name goes in the close, each line marked `Recommended - <reason>` or
  `Not worth it - <reason>`.
- Tool permission prompts follow the user's permission mode; this skill changes none. While the user is away, the stack's permission hook answers build calls and harmless acts and parks the rest - list each parked call under Left for you.

## Failed work

A build task still red after its repair route is kept apart on a `wip/` branch with a note, and the run goes on with the tasks that do not need it.
A task blocked by something outside the run is marked blocked with its need and listed under Left for you; the run never re-scopes the approved plan alone.
The task-solve flow's step mechanics hold the steps (the section on failed work under auto-run); `Broke:` and `Start here:` in the close carry the result.

## The close

After the flow's own close, when one ran:

```text
Done: <what the request asked for, and whether it is met>
Broke: <each failed task - its wip/ branch, its note's first line> | none
Changed: <files, and each commit with its subject>
Checks: <each command run, with its result line>
Done alone while you were away: <the Stop hook's list, word for word - only when it hands you one>
Decisions auto-run made for you:
- <the ask> - <the option taken> - <why, in 15 words or fewer>
Left for you: <each outward act, each parked act, each NOT RUN and why> | none
Start here: <one act of about 15 minutes: the first failed task's `git switch wip/...` and its next try, else the top Left for you act> | nothing waits
```

Where auto-run made a product choice, the first line of the close names it: `Auto-run chose <choice> for <question>`.
The full list stays under 'Decisions auto-run made for you'.

The close ends the run: its `Done:` and `Left for you:` lines tell the Stop hook to remove the run marker, as the
contract's item (7) says. Never delete the marker yourself and never ask the user to - Claude Code's auto mode can
refuse that delete. Never delete the `AUTO` stamp: auto-run stays on for the session until the user types
`/alfred-code:mode:auto-run off`.
