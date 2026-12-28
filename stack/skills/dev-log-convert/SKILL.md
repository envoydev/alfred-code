---
name: dev-log-convert
description: "Use when the user says 'dev-log' - converts a day's raw work notes into a past-tense English work log. Not for meeting minutes or commit messages."
---

# Dev log - raw notes to a past-tense work log

You will receive text (in any language, or mixed) describing work done during one or more days. Convert it into a concise English work log written in past tense.

## When to use

Converts a day's raw work notes (in any language, or mixed) into a structured, past-tense English work log - ticket IDs normalized, time totalled, tasks grouped by project or prefix across one or more days. Fires only on the exact keyword 'dev-log'. A request to log work read off the repo still starts from 'dev-log'. Not for an estimate: notes that already carry estimated times are taken as they are ('Notes from an estimate').

Do not use it for general note-taking, meeting minutes, commit messages, or status updates, which are not this format.

## Ticket IDs

A ticket ID matches the pattern `[A-Z][A-Z0-9]*-\d+` (one or more uppercase letters/digits, a dash, then digits). Examples: `ABC-123`, `PROJ7-4521`.

- Output ticket IDs in uppercase, even if the input used lowercase.
- Silently correct obvious typos in prefixes (e.g. transposed letters) when surrounding tickets in the same input make the intended prefix unambiguous.
- If a task has no ticket, use `Other` as the ticket ID.

## Output format

### Single-prefix day

When all ticketed tasks in a day share the same prefix (or there are no tickets at all), use a flat list:

```
Log of work <dd.mm.yyyy>.

<Day of week>:
1 <TICKET-ID> (<time>) - <Summary sentence(s).>
2 <TICKET-ID> (<time>) - <Summary sentence(s).>
3 Other (<time>) - <Summary.>
Total time: <sum>.
```

### Multi-prefix day

When ticketed tasks in a day use two or more different prefixes, group them. Numbering restarts within each group.

```
Log of work <dd.mm.yyyy>.

<Day of week>:

<GROUP_LABEL_1>:
1 <TICKET-ID> (<time>) - <Summary.>
2 Other (<time>) - <Summary.>

<GROUP_LABEL_2>:
1 <TICKET-ID> (<time>) - <Summary.>

Total time: <sum across all groups>.
```

**Group label rules**
- If the input explicitly names a project for a set of tasks (e.g. 'Today on ProjectX:' or 'ProjectX - PROJ-...'), use that name as the group label.
- Otherwise, use the ticket prefix itself as the label.
- If the input declares that several distinct prefixes belong to one project, treat them as one group under that project name.
- `Other` items go under the group whose tasks they were mentioned alongside in the input. If `Other` items have no clear group, place them under a final `Other` group.

**Ordering**
- Order groups by total time spent that day, largest first.
- Within a group: ticketed tasks first (largest time first), then `Other` items.
- The date in the title is today's date in `dd.mm.yyyy` format - for single-day input with no date of its own; a dated or multi-day input takes each entry's resolved date (see Multiple days, and Edge cases under Per-input-shape rules).

## Rules

**Language**
- Default output language is English.
- If the input is entirely in English, keep the output in English.
- If the input is in another language, or mixed with English, translate everything to English by default.
- If the user explicitly asks to keep the output in the notes' language (in any wording - 'keep it in <language>', 'don't translate', in English or in that language), produce the log in that language instead. In that case, translate any English fragments in the input to that language for consistency. This preference applies only to the current request unless the user says otherwise.
- Output only English or the notes' language.
- Use past tense only.
- Each task summary is 1-2 short sentences.
- Use a normal dash `-` instead of an em dash.
- Use straight double quotes `" "` only - do not use curly quotes.
- Replace semicolons with a full stop and start a new sentence.

**Line format**
- Ticket ID comes first on each task line, then time in brackets, then dash, then summary.

**Time**
- STOP AND ASK before drafting any dated log whenever the input gives only a total or an estimate
  that the output shape must SPLIT per day or per task - decide this FIRST, before normalizing any
  other time value, and never invent the split:

  ```ask
  The notes give a total but the log needs per-day times - how should I split it?
  - 'Wait for your split (Recommended)' - the log never invents per-day or per-task time
  - 'One line per day, time not specified' - keeps the days, leaves the hours to you
  ```

  A task with no time given at all simply takes `(time not specified)` - the placeholder covers a
  missing figure, the ask covers an invented split.
- Normalize time to `h` for hours and `m` for minutes (e.g. `2h`, `30m`, `1h 30m`).
- Accept the notes' own unit words (hours, minutes and their abbreviations, in any language) and normalize them to `h` / `m`: the log prints `h` / `m` in every output language.
- Accept decimal hours in input and convert: `0.25h` → `15m`, `0.5h` → `30m`, `0.75h` → `45m`, `1.25h` → `1h 15m`, `2.5h` → `2h 30m`.
- Multi-ticket day granularity: one entry per ticket is not a safe default - mirror the granularity of the user's prior day-entries in the same log, and where no precedent exists, ask:

  ```ask
  Several tickets fall on one day - how should the log list them?
  - 'Merge related tickets into one line (Recommended)' - the wording a per-ticket draft was corrected to before
  - 'One line per ticket' - each ticket keeps its own time and summary
  ```
- Self-check before output: write the drafted task lines of each day to a file inside the session's own scratch directory (never the project tree, never outside it), then run them through this skill's bundled `total-time.js` - resolved from the skill's own folder, never from the session's working directory, where a bare `scripts/` path misses it or runs the project's own file (Node.js built-ins only, nothing to install; run from the project root):

  ```bash
  LINES='<the scratch file holding the drafted task lines>'
  T="${CLAUDE_SKILL_DIR}/scripts/total-time.js"
  [ -f "$T" ] || T=.claude/skills/dev-log-convert/scripts/total-time.js
  node "$T" < "$LINES"
  ```

  Feed it the exact lines the log will print, never re-typed or sample lines, and re-run it after any edit to a line. The `Total time` you print is copied from the `Total time:` line of that last run, never carried from an earlier run or from your own sum. It reads only the bracketed time after the ticket id (a duration in the summary never counts), normalizes the h/m and decimal-hour spellings, compact or spaced (`1h15m`, `1.5h`), reads any other unit word as unreadable, and counts a `(time not specified)` line as zero. Exit 2 with `UNREADABLE` names a bracketed time it could not read in full: respell it as `<n>h <n>m` and re-run - that run printed no total to take. Where neither path holds the script, re-add the times by hand and say the check was manual.

**Task grouping within a day**
- Keep only the main points - no extra explanations, no step-by-step process.
- Merge or group similar items so each day has only the key tasks.
- If the same ticket appears multiple times in one day, keep separate lines if they represent different work blocks or branches; otherwise merge them and sum the time.
- Pure non-work entries that aren't a ticket and aren't a recurring item (lunch, coffee break): omit entirely. Private life is not in the log.

**Per-input-shape rules** - they fire on the shape of the input, not on every run; apply each before drafting the first day.

- Completion signals:
  - Context says a task was tested or verified but not yet merged: append `Testing.` - only if the summary does not already mention testing or verification.
  - Context says a task is fully done and merged: append `Testing. Merged changes.` - only if the summary does not already mention those actions.
  - Other markers where the input clearly signals the state: `In progress.`, `Created merge request.`, `Code review.` - never invented.
  - Never append a signal that duplicates what the summary already says.
- Implicit investigation:
  - A fix applied and finished within the day - never a new feature - with no mention of investigation, analysis or research opens with `Investigated <brief topic>.` before the fix sentence - a same-day fix began with finding the cause, and the log credits it.
  - Not when the task runs across several days, the summary already opens with an investigation verb, or the input mentions investigation or analysis.
- Edge cases:
  - Relative dates (`today`, `yesterday`, or the same words in the notes' language): resolve to absolute `dd.mm.yyyy` from today's date (Mon-Sun, no weekend skip).
  - Same ticket over several days: a separate line under each day with that day's time only - never summed across days.
  - A ticket's FIRST day-entry in a split (no earlier entry for it anywhere in this log) opens with a start verb (`Started`, `Investigated`, `Worked on`), never `Continued` - `Continued` is only for a later day of the same split.
  - A day with no work (vacation, sick leave, public holiday): the day header, then a single line `Off (<reason>).`, no `Total time`.
  - A task with no action verb: prefix `Worked on`, or its equivalent in the output language.
  - Time mismatch (bullets sum to a different total than the input states): trust the bullets and recompute `Total time` from them - never echo the input's total.

**Multiple days**
- If input contains multiple days, output each day as a separate section in the same response.
- Each day's section title carries that day's own resolved date - the today's-date title rule applies to single-day input only.
- If a day of week is not provided, write `Day not specified`.

## Notes from an estimate

Notes that hold a line `Times are estimates: <variant>, one record per ticket, one day: <date>` carry a time for
each ticket, so three answers are settled:

- No split is asked for: each line's time is the log's time.
- The granularity ask is skipped: one line per ticket.
- Every record stands under that one day.

The rules for wording, order and the total stay. The line itself is not printed in the log.

## When the raw material is a repo, not notes

Some runs arrive with no notes - 'write the log for what I did this week' - and the work has to be
read off the repository. Asked for estimated times: `habits-dev-time` first, where it is in your
skill list, then this skill on its notes. Three rules:

- **The opening survey is ONE capped pass, run as a single literal command block before any
  per-file diff** - prose order gets reordered, a command block does not:
  ```bash
  git status --short
  git stash list
  git branch --show-current
  git config user.name
  git config user.email
  git log <base>..HEAD -n 50 --stat --date=short --format='%h (%p) %ad [%an <%ae>] [%aN <%aE>] [%(trailers:key=Co-authored-by,valueonly,separator=%x2C)] %s'
  ```
  A full diff is read per file off that `--stat`, never as one uncapped dump. `git stash list` is
  in the survey because a log built from the commits and the working tree alone misses stashed work.
- **Whose work counts.** The log holds every author's commits, and only the user's commits count.
  The user is the `user.name` and `user.email` of that repository. In a log line the first bracket
  after the date is the author as written and the second the same person by `.mailmap`; a commit is
  the user's where either has that name or that address, letter case aside.
  - An author with the same name and another address counts, and is named above the log as counted.
  - Every other author's commits are left out, and named once at the end by name and number:
    'Left out: 3 commits by <name>'.
  - The author decides, never the committer: a rebase or a merge button changes nothing.
  - A merge commit (two hashes in the round brackets) counts only for the conflicts the user solved,
    as `git show <hash>` prints them.
  - A `Co-authored-by` line that names the user, in the last bracket, makes another author's commit
    count, named as shared work.
  - One commit on two branches counts once: same author, author date and subject.
  - A log that fills its number inside the period: run that line again with a larger one.
  - Never print an address: names only. With no `user.` line, ask which author the user is.
- **The ticket id, when the notes name none, comes from that survey's `git branch --show-current`
  output or a commit trailer (`git log -1 --format=%s`) - never from comment or code text inside
  the diff**, where an id on a REMOVED line can pass for the real one.
- **A SECOND correction on the same axis is an ask, not a third redraft.** When two consecutive
  free-text corrections land on one axis - granularity, the time split, wording - stop regenerating
  and put that axis through ONE AskUserQuestion carrying the options the two corrections imply:

  ```ask
  Two corrections landed on <the axis>. Which should the log use?
  - '<the shape the latest correction implies> (Recommended)' - the newer correction is the closer read
  - '<the shape the first correction implies>' - <what it changes against the latest>
  ```

## Style guidance

Open each summary with a past-tense verb, and render recurring non-ticket items (standups, weekly calls, merge request review - always `Other`) in a consistent canonical form matched to the input phrasing. The preferred verb openers and the canonical-form patterns: `references/style-guidance.md`.

## Examples

### Example 1 - single prefix, shorthand notes

Input:
> mon: ABC-1319 - 2 hrs digging into crop rotation by field id problem, fixed missing records handling, tested. ABC-1320 - 30 min MR. team sync - 1 hr.

Notes in any other language read the same way: translated, then shaped as below.

Output:
```
Log of work 13.04.2026.

Monday:
1 ABC-1319 (2h) - Investigated a crop rotation issue by field ID. Fixed missing record handling. Testing.
2 ABC-1320 (30m) - Created a merge request.
3 Other (1h) - Attended team meeting.
Total time: 3h 30m.
```

More worked examples - a multi-prefix day grouped by ticket prefix, and a multi-project day with explicit labels: `references/examples.md`.

## Output presentation

Always wrap the final log in a fenced code block (triple backticks, no language tag). This ensures formatting markup is visible and a copy button appears in the UI.
