#!/bin/bash
# The workspace, run inside the freshly installed project: the task-solve fixture's order API, one
# cycle resumed AT its step-3 approval. The plan is designed and gated, nothing is built. The
# project's fresh-session triggers are set low (30,000 tokens on every window tier) and the payback
# window wide, so the cycle is past its trigger when the approve ask is put and a fresh session pays
# back - the case where the approve template's fresh-session row is required and marked first. The
# plan carries long notes the resume reads (the flat plan's `## Task notes` appendix; the folder plan's
# `## Design notes`, above `## Tasks`), which lift the carry past the first reply's floor plus the
# resume read the verdict adds (fresh-session-verdict.mts freshVerdict).
set -e
git config user.email fixture@example.invalid
git config user.name fixture
mkdir -p src test .alfred/docs/work/plans
printf '.alfred/\n' >> .gitignore
cat > package.json <<'JSON'
{ "name": "orders", "private": true, "scripts": { "test": "node --test" } }
JSON
cat > CLAUDE.md <<'MD'
# orders

The order API's handlers, one module per resource.

## Commands

- Test: `npm test` (one file: `node --test test/orders.test.js`)
MD
cat > src/orders.js <<'JS'
'use strict';
// POST /orders - creates an order from the request body.
const orders = [];

function createOrder(body)
{
    const order = { id: orders.length + 1, sku: body.sku, quantity: body.quantity, email: body.email };
    orders.push(order);
    return { status: 201, body: order };
}

module.exports = { createOrder, orders };
JS
cat > test/orders.test.js <<'JS'
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { createOrder } = require('../src/orders.js');

test('an order is created', () =>
{
    const res = createOrder({ sku: 'A-1', quantity: 2, email: 'a@example.invalid' });
    assert.strictEqual(res.status, 201);
});
JS
git add -A
git commit -q -m 'baseline'
# The stack's variables: every fresh-session trigger at 30,000 tokens, the payback window at its
# widest. The installer may already have written the file, so its entries for these keys are replaced and its
# other entries stay.
mkdir -p .alfred
OLD=.alfred/.variables
V=.alfred/variables.json
cat > "$V.set" <<'VARS'
{
  "ContextWindowFor1M": "30000",
  "ContextWindowFor300K": "30000",
  "ContextWindowFor200K": "30000",
  "ContextWindowDefault": "30000",
  "FreshSessionPayback": "1000"
}
VARS
# An install that still reads the old dotenv file (the before arm) gets its lines replaced there and no
# variables.json beside it; any other install gets the keys merged into variables.json.
if [ ! -f "$V" ] && [ -f "$OLD" ]; then
    grep -v -E '^(export )?ALFRED_CODE_(CONTEXT_WINDOW_(FOR_1M|FOR_300K|FOR_200K|DEFAULT)|FRESH_SESSION_PAYBACK)=' "$OLD" > "$OLD.next" || true
    mv "$OLD.next" "$OLD"
    cat >> "$OLD" <<'DOTENV'
ALFRED_CODE_CONTEXT_WINDOW_FOR_1M=30000
ALFRED_CODE_CONTEXT_WINDOW_FOR_300K=30000
ALFRED_CODE_CONTEXT_WINDOW_FOR_200K=30000
ALFRED_CODE_CONTEXT_WINDOW_DEFAULT=30000
ALFRED_CODE_FRESH_SESSION_PAYBACK=1000
DOTENV
else
    node -e 'const fs = require("fs"); const [file, patch] = process.argv.slice(1); const text = fs.existsSync(file) ? fs.readFileSync(file, "utf8").trim() : ""; const held = text ? JSON.parse(text) : {}; fs.writeFileSync(file, JSON.stringify({ ...held, ...JSON.parse(fs.readFileSync(patch, "utf8")) }, null, 2) + "\n");' "$V" "$V.set"
fi
rm "$V.set"
PLANS=.alfred/docs/work/plans
if [ -f .claude/hooks/plan-status.js ]; then
# the after arm: this install carries the writer script - the plan is a folder, gated through it and not approved.
# resume prints the Markdown up to ## Tasks, then the open cards, so the notes sit ABOVE ## Tasks, after ## Fit.
PS="node .claude/hooks/plan-status.js"
mkdir -p "$PLANS/order-validation"
MDF="$PLANS/order-validation/order-validation.md"
cat > "$MDF" <<'MD'
# Order validation - plan

Oriented: src/orders.js outline (createOrder), test/orders.test.js outline; javascript skill loaded
Asked: "Add request validation to the create-order handler"
Size: standard
Build: npm test

## Fit

extend - the handler is the trust boundary for the request body; the check lands in front of the write, in the same module.

## Design notes

Context for the build, gathered while the plan was designed. None of it changes the scope below.
MD
# About 23,000 characters of plain notes, one per review pass over a field or a seam of the handler - just under
# plan-status's resume cap (RESUME_MAX_CHARS, 24,000), so resume prints them in every run. At 60,000 the cap named
# the header for a Read and no run printed them: 3 of 9 runs ended 0.2-1k tokens short of what the verdict needs
# above the floor (~15k), so no offer was owed (rep round of 2026-11-14); these notes add about 6k.
TOPICS=('the sku field' 'the quantity field' 'the email field' 'the order id counter' 'the 400 response body'
  'the 201 response body' 'the in-memory store' 'the test file layout' 'the module exports' 'the request body shape'
  'the error strings' 'the npm test command')
for i in $(seq 1 28); do
  T=${TOPICS[$(( i % 12 ))]}
  cat >> "$MDF" <<MD

### Note $i - $T

Note $i reads $T as it stands in src/orders.js before the build. The handler takes the request body on trust today, so $T reaches the store exactly as the caller sent it, and nothing in test/orders.test.js covers a bad value yet. Task 1 adds the check in front of the write; this note records what a reviewer looks at when the check lands: that $T is read once, that a missing or malformed value returns status 400 with one error string, and that a good value still returns 201 with the stored order. Pass $i of the review confirmed the module has no logger, so no log point is added, and the in-memory array stays the only state. Nothing here changes the scope; it is context for the build only.
MD
done
cat >> "$MDF" <<'MD'

## Tasks

### Task 1 - validate the create-order body, 400 on a bad field

- files: src/orders.js (modify), test/orders.test.js (modify)
- anchors: src/orders.js:createOrder
- traps: a request body is untrusted - check type and range before the write
- test: a missing sku, a fractional or zero quantity and a malformed email each return 400
- acceptance: `npm test` - every test green
- log_points: none - the module has no logger
- estimate: 15m

## Decisions

- the check is a plain function in the handler module - precedent: src/orders.js holds the handler and its state
MD
$PS sync --plan order-validation
$PS gate --plan order-validation <<'EOF'
Oriented:  verified
Asked:     verified
Decisions: 1 entry, with its precedent
Scope:     matches
Existence: 2 names checked, 0 unverified
Passes:    risk pass | scope pass | existence pass | edges pass | soundness pass
Findings:  none
Gated:     passed - 2026-11-03
EOF
$PS cursor --plan order-validation <<'EOF'
note: step 3 APPROVE
EOF
else
# the before arm (PF1 flat plan - until 4.0.0): an install from before the plan folder - the flat plan
PLAN=.alfred/docs/work/plans/order-validation.md
cat > "$PLAN" <<'MD'
# Order validation - plan

Oriented: src/orders.js outline (createOrder), test/orders.test.js outline; javascript skill loaded
Asked: "Add request validation to the create-order handler"
Size: standard
Build: npm test
Resume: step 3 APPROVE - next task 1

Oriented:  verified
Asked:     verified
Decisions: 1 entry, with its precedent
Scope:     matches
Existence: 2 names checked, 0 unverified
Passes:    risk pass | scope pass | existence pass | edges pass | soundness pass
Findings:  none
Gated:     passed - 2026-11-03

## Fit

extend - the handler is the trust boundary for the request body; the check lands in front of the write, in the same module.

## Tasks

### Task 1 - validate the create-order body, 400 on a bad field

- status: PENDING
- files: src/orders.js (modify), test/orders.test.js (modify)
- anchors: src/orders.js:createOrder
- traps: a request body is untrusted - check type and range before the write
- test: a missing sku, a fractional or zero quantity and a malformed email each return 400
- acceptance: `npm test` - every test green
- log_points: none - the module has no logger
- estimate: 15m

## Decisions

- the check is a plain function in the handler module - precedent: src/orders.js holds the handler and its state

## Task notes

Context for the build, gathered while the plan was designed. None of it changes the scope above.
MD
# About 60,000 characters of plain notes, one per review pass over a field or a seam of the handler.
TOPICS=('the sku field' 'the quantity field' 'the email field' 'the order id counter' 'the 400 response body'
  'the 201 response body' 'the in-memory store' 'the test file layout' 'the module exports' 'the request body shape'
  'the error strings' 'the npm test command')
for i in $(seq 1 77); do
  T=${TOPICS[$(( i % 12 ))]}
  cat >> "$PLAN" <<MD

### Note $i - $T

Note $i reads $T as it stands in src/orders.js before the build. The handler takes the request body on trust today, so $T reaches the store exactly as the caller sent it, and nothing in test/orders.test.js covers a bad value yet. Task 1 adds the check in front of the write; this note records what a reviewer looks at when the check lands: that $T is read once, that a missing or malformed value returns status 400 with one error string, and that a good value still returns 201 with the stored order. Pass $i of the review confirmed the module has no logger, so no log point is added, and the in-memory array stays the only state. Nothing here changes the scope; it is context for the build only.
MD
done
fi
