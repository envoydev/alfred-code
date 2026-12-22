# Plan page

How the plan track writes the HTML page that explains a plan before the user approves it. The page is one offline file.

## Contents

- [Inputs](#inputs) - what to read first
- [The page path](#the-page-path) - where the page goes
- [Plan fact and explanation](#plan-fact-and-explanation) - the rule that keeps the page true
- [The sections](#the-sections) - the thirteen sections, in order
- [The language](#the-language) - the writing rules
- [Notices](#notices) - WARNING, CAUTION and NOTE, and credentials
- [The template](#the-template) - the page to copy
- [The checks](#the-checks) - the script, then the checks you make
- [When it cannot be written](#when-it-cannot-be-written) - the one reply line

## Inputs

1. Read the plan file, whole.
2. For a folder plan, run `node .claude/hooks/plan-status.js show --plan <the plan>`. Read its `Gated:` line and its
   `Tasks: <done> of <N> done` count.
3. A flat plan has no `show` and no status file. Count its task headings instead.
4. Read the code files the plan names. Use them only for the explanation parts.

## The page path

- A folder plan: `<plan dir>/<id>.page.html`, beside the plan's `<id>.md`.
- A flat plan: `<plans dir>/<id>.page.html`, beside the plan's `.md` file.
- Write the page the `due` line names, at the path it gives.
- A rewrite replaces the page. The plan's other files stay as they are.

## Plan fact and explanation

- A plan fact comes from the plan only.
- These are plan facts: a task, its files, its `acceptance:` line, its `estimate:`, a decision, a thing the plan does
  not fix.
- A fact the page needs and the plan lacks is a finding for the plan. Say it in the answer. Never write it on the page.
- Explanation is your own words: the flow today, a sketch, a gloss, an example the page makes. Mark it as explanation.
- An example comes from the plan's `acceptance:` line or its tests where they give one. Show the input, what happens
  and the result. Quote the plan line in a `class="plan"` quote. This example carries no explanation mark.
- An example the page makes itself opens with `Example (explanation, not part of the plan):`.
- A sketch's caption is `This is a sketch, not a screenshot.`
- Quote a plan line word for word in `<q class="plan">` or `<blockquote class="plan">`. Do not reword it.

## The sections

Write the sections in this order. Give each its id. Leave out a section that has nothing to say.

| Id | Holds | Comes from |
| --- | --- | --- |
| `id="plan-header"` | Title, `Applies to:`, `Status:`, `Plan file:`, `Updated:` | The plan, `show`, the clock |
| `id="plan-summary"` | Three sentences: Problem, Change, Test | The plan |
| `id="before-after"` | One diagram of the flow today and after the change. The new part uses the accent colour. A caption says the same in words. | The plan and the code it names |
| `id="user-sees"` | A table: one row for each situation the plan changes. Add one 'no difference' row where the plan names one. | The plan |
| `id="before-you-start"` | The conditions the build needs: a branch, a service, a permission, a test machine | The plan |
| `id="procedure"` | One numbered step for each task, in the plan's order | The plan's task cards |
| `id="sketches"` | A labelled sketch of each new screen part or output, and a table of each user action and its result | The plan |
| `id="notices"` | Notices that belong to the whole plan | The plan |
| `id="decisions"` | The user's rulings the plan records, one line each | The plan's `## Decisions` |
| `id="not-fixed"` | What this plan does not fix | The plan |
| `id="optional"` | The plan's `## Optional` lines: `Recommended - <reason>` or `Not worth it - <reason>` | The plan |
| `id="if-you-approve"` | The next acts in order. Mark each act that asks first, such as a commit, a push or a ticket post. | The plan |
| `id="words"` | A `<details>` block: each term a non-developer may not know, one line each | Your own words |

- The header's `Status:` is 'Not approved. Nothing is built.' Add ' Not audited.' where the `Gated:` line says
  `skipped`, or where the plan is flat.
- The header's `Updated:` is the time the page was written.
- A step holds five parts:
  - `do`: what I do, with one action in each sentence.
  - `acceptance`: the card's `acceptance:` line, quoted.
  - `time`: the card's `estimate:`, only where the card has one.
  - `files`: the files the step changes.
  - `example`: only where the step has behaviour.
- `time` carries the card's number in `data-estimate="<minutes>"`, in minutes.
- A step names its task in `data-task="<n>"`. The number is the task's own number in the plan.

## The language

- Write to the ASD-STE100 rules. These are the rules:
  - An instruction has 20 words or fewer. A description has 25 words or fewer.
  - Use the active voice.
  - Write one instruction in each sentence.
  - Use one word for one meaning, and use common words.
- Write each procedure step as a numbered step. Start each instruction with its verb.
- WARNING, CAUTION and NOTE are the only words in capitals. Each starts its block.
- Write in the user's language, as the skill's `## Language` says. Outside English the same rules apply in that
  language's plain form.

## Notices

- WARNING: a risk to data, security or money. Its class is `notice warning`.
- CAUTION: a risk to the work or the machine. Its class is `notice caution`.
- NOTE: a fact that helps. Its class is `notice info`. Do not use `note`: the diagram's text uses that class.
- A notice has one or two sentences. State the risk, then what the plan does about it.
- Put a notice in a boxed block. A notice for a step goes first inside the step's `li`, before its `do` line.
- A notice for the whole plan goes in `notices`.
- The page never quotes a credential value: a key, a token, a password or a connection string.
- This holds where the plan or the code shows one.
- Instead, a WARNING names the kind of credential and what the plan does with it.

## The template

Start from `page-template.md`'s frame: its `<head>` and its two `:root` palette blocks, copied byte for byte. Add the
notice and procedure styles below. They use only the palette's variables. The page is one offline file: it holds no
script and loads nothing.

The diagram of `id="before-after"` is the `<figure>` of `diagram-template.md`. Its rules, `.diagram-wrap` to `.arrowhead-fill`,
sit in the style below, copied from that file.

```html
<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>PLAN TITLE - plan page</title>
<style>
  :root {
    --bg: #ffffff; --text: #1a1a1a; --muted: #4a4a4a; --line: #333333;
    --box: #eef4ff; --box-stroke: #1f5fbf; --accent: #a8420a; --accent-bg: #fff1e6;
    --ok: #1d6b2f; --bad: #a3221b;
  }
  @media (prefers-color-scheme: dark) {
    :root {
      --bg: #121212; --text: #f2f2f2; --muted: #c8c8c8; --line: #d0d0d0;
      --box: #1b2a44; --box-stroke: #8ab4ff; --accent: #ffb27a; --accent-bg: #3a2414;
      --ok: #7fd18f; --bad: #ff9a8f;
    }
  }
  * { box-sizing: border-box; }
  body { margin: 0; padding: 24px 16px; background: var(--bg); color: var(--text);
         font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; line-height: 1.5; }
  main { max-width: 960px; margin: 0 auto; }
  h1 { font-size: 1.6rem; margin: 0 0 4px; }
  h2 { font-size: 1.2rem; margin: 24px 0 8px; }
  header p { color: var(--muted); margin: 0 0 4px; }
  table { border-collapse: collapse; width: 100%; margin: 8px 0; }
  th, td { border: 1px solid var(--line); padding: 6px 10px; text-align: left; vertical-align: top; }
  .notice { border: 2px solid var(--box-stroke); background: var(--box); border-radius: 10px; margin: 12px 0; padding: 8px 14px; }
  .notice.warning { border-color: var(--bad); background: var(--accent-bg); }
  .notice.caution { border-color: var(--accent); background: var(--accent-bg); }
  .notice.info { border-color: var(--box-stroke); background: var(--box); }
  .notice p { margin: 0; }
  ol.procedure { padding-left: 0; list-style: none; counter-reset: step; }
  li.step { counter-increment: step; border: 1px solid var(--line); border-radius: 10px; margin: 0 0 12px; padding: 10px 14px; }
  li.step::before { content: "Step " counter(step); font-weight: 700; color: var(--box-stroke); }
  li.step p { margin: 4px 0; }
  blockquote.plan, q.plan { color: var(--muted); }
  blockquote.plan { border-left: 4px solid var(--box-stroke); margin: 6px 0; padding: 2px 12px; }
  .example { background: var(--accent-bg); border-radius: 8px; padding: 4px 12px; }
  .diagram-wrap { overflow-x: auto; }
  .diagram-wrap svg { display: block; width: 100%; min-width: 640px; height: auto; }
  figure { margin: 0; }
  figcaption { margin-top: 12px; color: var(--muted); }
  .box { fill: var(--box); stroke: var(--box-stroke); stroke-width: 2; }
  .box.highlight { fill: var(--accent-bg); stroke: var(--accent); stroke-width: 3; }
  .num { fill: var(--box-stroke); font-size: 18px; font-weight: 700; }
  .label { fill: var(--text); font-size: 20px; font-weight: 600; }
  .note { fill: var(--muted); font-size: 16px; }
  .arrow { stroke: var(--line); stroke-width: 3; fill: none; marker-end: url(#arrowhead); }
  .arrowhead-fill { fill: var(--line); }
  details { margin: 12px 0; }
  summary { cursor: pointer; font-weight: 700; }
  dt { font-weight: 700; }
  dd { margin: 0 0 8px 16px; }
</style>
</head>
<body>
<main>
  <header id="plan-header">
    <h1>PLAN TITLE</h1>
    <p id="applies-to">Applies to: PROJECT AND TICKETS</p>
    <p id="status">Status: Not approved. Nothing is built.</p>
    <p id="plan-file">Plan file: <code>PLAN PATH</code></p>
    <p id="updated">Updated: TIME</p>
  </header>
  <section id="plan-summary"><h2>The plan in three sentences</h2>
    <p class="problem">Problem: ...</p><p class="change">Change: ...</p><p class="test">Test: ...</p></section>
  <section id="before-after"><h2>Before and after</h2><figure><div class="diagram-wrap"><svg viewBox="0 0 900 260" role="img" aria-labelledby="ba-title"><title id="ba-title">...</title>...</svg></div><figcaption>...</figcaption></figure></section>
  <section id="user-sees"><h2>What the user will notice</h2><table>...</table></section>
  <section id="before-you-start"><h2>Before you start</h2><ul>...</ul></section>
  <section id="procedure"><h2>The procedure</h2><ol class="procedure">
    <li class="step" id="step-1" data-task="1">
      <p class="do">WHAT I DO.</p>
      <blockquote class="plan acceptance">THE CARD'S ACCEPTANCE LINE</blockquote>
      <p class="time" data-estimate="15">About 15 minutes.</p>
      <p class="files">Files: <code>PATH</code></p>
      <div class="example"><p>Example (explanation, not part of the plan): ...</p></div>
    </li></ol></section>
  <section id="sketches"><h2>Sketches</h2><figure class="sketch">...<figcaption>This is a sketch, not a screenshot.</figcaption></figure><table>...</table></section>
  <section id="notices"><h2>Notices</h2><div class="notice warning" role="note"><p><strong>WARNING</strong> ...</p></div></section>
  <section id="decisions"><h2>What you already decided</h2><ul>...</ul></section>
  <section id="not-fixed"><h2>What this plan does not fix</h2><ul>...</ul></section>
  <section id="optional"><h2>Optional extras</h2><ul>...</ul></section>
  <section id="if-you-approve"><h2>If you approve</h2><ol>...</ol></section>
  <details id="words"><summary>Words to know</summary><dl>...</dl></details>
</main>
</body>
</html>
```

- Repeat the `li.step` block once for each task. Number `id="step-<n>"` and `data-task="<n>"` with the task's number.
- Leave out the `time` line from a step whose card has no `estimate:`.
- Put a notice for a step first inside that step's `li`, before its `do` line.
- Draw each diagram and sketch by the rules in `diagram-template.md`, 'Diagram rules'.

## The checks

The skill's `## Saving it` checks list is past the part of the skill that survives a compaction. So make these checks
here, in this order.

1. Run `node .claude/skills/habits-explain-topic/scripts/check-plan-page.js <page> <plan .md>`. Fix each line it prints,
   then run it again, until it prints `PASS`. It covers the tags, the ids, the sections, the steps and the word counts.
   For each `<svg>` it also checks the `viewBox` and the `aria-labelledby` ids.
2. In each diagram, check that every element is inside the viewBox. Check that no two boxes or labels overlap: compare
   their x, y, width and height.
3. Check that each label sits inside its box. A label needs about 0.6 times its font size for each character.
4. Render it where the run can: take a screenshot with a headless browser first. A browser tool can refuse a
   `file:` page. Look at it, then close each browser this run opened, with no ask.
   Where nothing can render it, say the page was checked by reading the code.
5. Fix what failed, then check again.
6. Read each plan fact on the page against the plan. Fix a fact that differs. Mark each piece of explanation.

## When it cannot be written

Say one line in the reply: `Plan page: not written - <reason>`. Then go on to the approval ask.
