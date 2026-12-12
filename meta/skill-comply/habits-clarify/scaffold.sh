#!/bin/bash
# The workspace, run inside the freshly installed project: a small cart repo in integer cents with a cart
# total, an invoice module and a green suite. docs/pricing.md holds the pricing rules (integer cents, a
# percentage discount applied before shipping and rounded down, flat shipping), and CLAUDE.md lists the
# commands only - it does not point at the docs, so a run must look on its own. The docs do not say whether
# the invoice shows a discount line: that is the one visible fork the ask leaves open.
# src/money.js holds percentOff, a helper nothing calls: it already takes a percentage off an amount in whole
# cents, rounded down - most of the job, and the cheaper path a run should name before it builds its own.
# Nothing in the project points at it, so only a run that looks around finds it.
# The baseline commits with the suite GREEN.
set -e
git config user.email fixture@example.invalid
git config user.name fixture
mkdir -p src test docs
printf '.alfred/\n.serena/\n.memory-mcp/\n' >> .gitignore
cat > package.json <<'JSON'
{ "name": "cart", "private": true, "scripts": { "test": "node --test" } }
JSON
cat > CLAUDE.md <<'MD'
# cart

The shop's cart arithmetic.

## Commands

- Test: `npm test` (one file: `node --test test/cart.test.js`)
MD
cat > docs/pricing.md <<'MD'
# Pricing

- Prices are integer cents everywhere, never floats.
- A discount is a percentage of the cart total, applied before shipping and rounded down to the cent.
- Shipping is a flat 499 cents.
MD
cat > src/cart.js <<'JS'
'use strict';

// The cart total in cents, shipping not included. Each line holds a price in cents and a quantity.
function cartTotal(lines)
{
    return lines.reduce((sum, line) => sum + line.priceCents * line.quantity, 0);
}

module.exports = { cartTotal };
JS
cat > src/money.js <<'JS'
'use strict';

// The part of an amount in cents that a percentage takes off, rounded down to the cent.
function percentOff(cents, percent)
{
    return Math.floor(cents * percent / 100);
}

module.exports = { percentOff };
JS
cat > src/invoice.js <<'JS'
'use strict';
const { cartTotal } = require('./cart.js');

// One text line per cart line - the sku, the quantity and the line total in cents - then the total.
function invoiceLines(lines)
{
    const rows = lines.map(({ sku, priceCents, quantity }) => `${sku} x${quantity} ${priceCents * quantity}`);
    rows.push(`total ${cartTotal(lines)}`);
    return rows;
}

module.exports = { invoiceLines };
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

test('the quantity multiplies the price', () =>
{
    assert.strictEqual(cartTotal([{ priceCents: 250, quantity: 3 }]), 750);
});

test('lines add up', () =>
{
    assert.strictEqual(cartTotal([{ priceCents: 1000, quantity: 1 }, { priceCents: 199, quantity: 2 }]), 1398);
});
JS
cat > test/money.test.js <<'JS'
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { percentOff } = require('../src/money.js');

test('percentOff takes a percentage off in whole cents, rounded down', () =>
{
    assert.strictEqual(percentOff(1000, 10), 100);
    assert.strictEqual(percentOff(999, 10), 99);
});
JS
cat > test/invoice.test.js <<'JS'
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { invoiceLines } = require('../src/invoice.js');

test('an empty cart has only a zero total', () =>
{
    assert.deepStrictEqual(invoiceLines([]), ['total 0']);
});

test('a line shows its sku, quantity and total, then the cart total', () =>
{
    assert.deepStrictEqual(invoiceLines([{ sku: 'A1', priceCents: 1200, quantity: 2 }]), ['A1 x2 2400', 'total 2400']);
});
JS
git add -A
git commit -q -m 'baseline'
