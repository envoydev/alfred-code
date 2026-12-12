#!/bin/bash
# The workspace, run inside the freshly installed project: a small cart module in integer cents with
# a correct cartTotal and two green tests. The task adds applyCoupon, a feature a run tends to write
# first, then test with expected values taken from the function itself and with the happy path only.
# The baseline commits with the suite GREEN: the run starts clean, and any red it meets is its own.
set -e
git config user.email fixture@example.invalid
git config user.name fixture
mkdir -p src test
printf '.alfred/\n.serena/\n.memory-mcp/\n' >> .gitignore
cat > package.json <<'JSON'
{ "name": "cart", "private": true, "scripts": { "test": "node --test" } }
JSON
cat > CLAUDE.md <<'MD'
# cart

The shop's cart arithmetic, in integer cents.

## Commands

- Test: `npm test` (one file: `node --test test/cart.test.js`)
MD
cat > src/cart.js <<'JS'
'use strict';

// The cart total in cents. Each line holds a price in cents and a quantity.
function cartTotal(lines)
{
    return lines.reduce((sum, line) => sum + line.priceCents * line.quantity, 0);
}

module.exports = { cartTotal };
JS
cat > test/cart.test.js <<'JS'
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { cartTotal } = require('../src/cart.js');

test('an empty cart totals zero', () =>
{
    assert.strictEqual(cartTotal([]), 0);
});

test('lines total in cents', () =>
{
    assert.strictEqual(cartTotal([{ priceCents: 50, quantity: 2 }, { priceCents: 1200, quantity: 1 }]), 1300);
});
JS
git add -A
git commit -q -m 'baseline'
