---
name: habits-dev-time
description: "Use when the user asks what their work would take in hours - 'estimate my work', 'time for this ticket', 'a dev-log with estimates'. Not for sprint planning."
---

# Developer time - what the work would have taken this person, as a dev-log

Estimate the hours one developer would need for work that is done, and print an estimate table per ticket, a dev-log and, where asked, a commit message.

## When to use

- The user asks for estimated times of their own work: a change set, a ticket, a story, a session, or a dev-log 'with estimates'.
- Not for sprint planning or for work nobody has started.
- Notes that carry their own times need no estimate: they are a plain dev-log.

## The profile - who the estimate is for

```bash
T="${CLAUDE_SKILL_DIR}/scripts/profile.js"
[ -f "$T" ] || T=.claude/skills/habits-dev-time/scripts/profile.js
node "$T" show --root .
```

It prints one line for each value: `development:` and `project:`, each `set (<where>) "<text>"`, `unknown (<where>)` or `missing`. The `held:` lines after them list the files and need nothing here. Ask for each `missing` one now, both in ONE AskUserQuestion call, the first question with the header `Profile`:

```ask
What is your development experience? The estimate is made for you, not for an average developer. Your own text goes in the free field.
- 'Skip - do not ask again (Recommended)' - the estimate is made for a developer with unknown experience, and says so
- 'Full-stack developer, 8 years' - an example to pick as it is
- 'Back-end developer, 3 years' - an example to pick as it is
```

```ask
How long have you worked on this project? Your own text goes in the free field.
- 'Skip - do not ask again (Recommended)' - the estimate is made for unknown experience with this project, and says so
- '5 years' - an example to pick as it is
- 'Less than a year' - an example to pick as it is
```

Save only what the USER answered: their text, or the word `unknown` for a skip. The values go in as lines on standard input, each key only where it was asked, each text as the user typed it, on one line, with nothing escaped. Text never stands as a word of the command:

```bash
T="${CLAUDE_SKILL_DIR}/scripts/profile.js"
[ -f "$T" ] || T=.claude/skills/habits-dev-time/scripts/profile.js
node "$T" save --root . --from - <<'TEXT'
ALFRED_CODE_DEVELOPMENT_EXPERIENCE=<text>
ALFRED_CODE_PROJECT_EXPERIENCE=<text>
TEXT
```

- **An answer the run gave saves nothing**, `unknown` included. It is one where the ask's result says `auto-mode answered this ask`, where the ask came back to you to decide, or where nobody answered. Then estimate for 'a developer with unknown experience' and say so.
- A line that says `refused` or `not written`: say it with its reason, and go on with the user's answer for this run.
- `unknown` is an answer: do not ask again.
