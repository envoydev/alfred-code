---
description: "Set how much a guard asks - high, medium or low - until you change it, new sessions included - /alfred-code:mode:guard-level high|medium|low, typed alone on its line."
argument-hint: high|medium|low
disable-model-invocation: true
---

The user typed `/alfred-code:mode:guard-level $ARGUMENTS`.

- A line starting `[mode]` is in this turn's context: say that line to the user, word for word, and stop.
- No such line (the hooks are off, or this host runs none): say in one line that the guard level is
  the user's word alone, and that no hook holds it here, so it holds for this conversation only and a new
  session starts at medium. Then hold to it until they say otherwise: high asks wherever a person can
  answer, medium asks only for an act that cannot be undone, low parks such an act under auto-run at once, unless they typed `auto-run on present`.

The user can switch during a run with a plain message (`guard-level high`): it acts at once. The command acts at the next tool call; from another device it can wait for the turn's end - then they press Esc and type it, or use the plain message.
