---
description: "Turn output scoring on or off - on lasts until off, new sessions included - /alfred-code:mode:scoring on|off [level] [level [stall] | stall <n> | rounds <n> | <n>] [floor], typed alone on its line. Level grades until the output passes; floor makes the level a minimum."
argument-hint: on|off [level] [level [stall] | stall <n> | rounds <n> | <n>] [floor]
disable-model-invocation: true
---

The user typed `/alfred-code:mode:scoring $ARGUMENTS`.

- A line starting `[mode]` is in this turn's context: say that line to the user, word for word, and stop.
- No such line (the hooks are off, or this host runs none): say in one line that scoring is
  on, or off, by the user's word alone, and that no hook holds the mode here, so it holds for this conversation only and a
  new session starts without it; then hold to it until they say otherwise:
  grade each plan, ticket, verdict or final answer with the skill that covers output scoring before
  handing it over.

One case says one line more, after the first: the arguments turn scoring on with a level and without `floor` - then say
'The level is a target: auto-run may release under it. End the line with floor to make it a minimum.'

The user can switch during a run with a plain message (`scoring on`): it acts at once. The command acts at the next tool call; from another device it can wait for the turn's end - then they press Esc and type it, or use the plain message.
