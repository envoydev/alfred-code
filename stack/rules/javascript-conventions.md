---
paths: ["**/*.js", "**/*.jsx", "**/*.mjs", "**/*.cjs"]
---

Editing JavaScript - load `javascript`: the FIRST action after this rule attaches is that Skill call, before the NEXT edit lands (a path-scoped rule attaches ON the touch, so it can never precede its own trigger) - skip the load when it is
already in context (some seats preload it); conventions are the source of truth, not recall. Name the skill you loaded, or say it was already in context - the receipt is what makes the load happen. A compaction ends the already-in-context skip - a loaded skill outlives one only within a shared budget. It is the
base-language layer; the type layer (the skill covering TypeScript strictness and typing - checked
JS included) and framework layers stack on top of it. Writing or changing a `*.test.*` / `*.spec.*` file
outside Angular loads the skill covering plain TS/JS tests in the same action, before the first test edit
lands, where installed. Skip one-line tweaks.
