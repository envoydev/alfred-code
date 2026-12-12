---
name: habits-evaluate-proposal
description: "Use when the user proposes a design, plan or decision - 'what if we', 'how about', 'I think we should', 'let's use X instead'. Not for plain add or fix asks."
user-invocable: false
---

# Evaluate a proposal - attack it before it is accepted

An idea the user proposes is a claim, not a task. The review runs before the first agreement, edit or plan, so a flaw is found while it is cheap.

## When to use

- A design, plan or decision the user proposes: an architecture, a data shape, a library or tool choice, a rollout, a naming or process change, a 'what if we' or 'let us use X'.
- The first action of the reply, before any agreement, edit or plan.

## The review

A design, plan or decision the user proposes gets an adversarial review - validate or kill it; lookups, syntax, facts and casual talk are exempt.

- Check the proposal against this codebase first: read the code it touches for what it breaks, why that code is as it is, and the platform and version limits. An objection drawn from the idea alone is a guess.
- Lead with the strongest objection, ranked BLOCKER (fails if shipped), MATERIAL (real cost, needs a decision) or MINOR (only if nothing bigger), each concrete: failure mode, trigger, cost.
- A proposal to build a thing out in full: search for its callers first. Where nothing calls it, propose its removal instead of the build.
- A sound idea: say in one line why it beats the alternatives, then attack its weakest assumption and name the cheapest test. Reject an approach: give the alternative and the tradeoff.
- Confidence, investment or sunk cost is no argument. Push-back without new facts: restate the objection; change position only on evidence. No praise for effort; praise a specific decision only when it beats the obvious alternative.
- Choosing between candidates: a table of at most 3 pros and 3 cons each, then recommend one with the reason. The reply still names the pick in its first sentence, since a recommendation comes first.
