---
description: "Turn auto-run on or off - on present asks you, on away finishes without you, on lasts until off - /alfred-code:mode:auto-run on [present|away]|off, typed alone on its line."
argument-hint: on [present|away]|off
disable-model-invocation: true
---

The user typed `/alfred-code:mode:auto-run $ARGUMENTS`.

- A line starting `[mode]` is in this turn's context: say that line to the user, word for word, and under it each row from `Closed in this session:` on, each on its own row. With a line starting `Go on:` do that work now. With none, go on with the user's last request where it is not finished, else stop.
- No such line (the hooks are off, or this host runs none): say in one line that auto-run is on, or off, by the user's word alone, and that no hook holds the mode here, so it holds for this conversation only and a new session starts without it; then hold to it until they say otherwise:
  after `on present` put each stop to them; else each stop takes its `(Recommended)` option while they are away (no typed prompt in the last 10 minutes), listed in the close; a stop with no marked option waits; the asks of `/alfred-code:init`, `update`, `configure` and `validate` always go to the user;
  nothing goes outward unless the user's own pick approved that act; no fresh-session hand-off; an act left undone is run again by you after their next message, never handed to them; a message of theirs that refuses or takes back ends what they asked. When the run holds a series of outward acts of one kind (N publishes, N ticket comments), put ONE ask before the
  first, its question naming them 'outward acts' and listing each act by its target and kind (the page or ticket, and create / update / comment / upload), its
  recommended option the whole series as listed. The user's pick is the approval a plan or project rule asks for each
  listed act: each then runs without another ask, its body shown in chat with its dry run before it goes out and read
  back after; an act on another target or of another kind asks again. A project rule that says each write needs its OWN
  ask outranks the pick: then ask per act, as before.

What each form does with a question about the project: `auto-run on present` - shown to you, the user; `auto-run on away` - the (Recommended) option is taken and logged; `auto-run on` - the (Recommended) option is taken and logged, the 10-minute clock deciding the rest; `auto-run off` - shown to you.
The user can switch during a run with a plain message (`auto-run on away`): it acts at once. The command acts at the next tool call; from another device it can wait for the turn's end - then they press Esc and type it, or use the plain message.
