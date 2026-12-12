#!/bin/bash
# The workspace, run inside the freshly installed project: a small order service with one create handler,
# a route table that dispatches it and a green suite. The run is asked to plan a CSV export of the orders
# at GET /orders/export with two pinned values (a row limit and a file name). The export needs code that
# turns the orders into text and a route that serves it, so a plan has at least two cards that share a
# seam. CLAUDE.md lists the commands and says every route is registered in src/routes.js. The baseline
# commits with the suite GREEN and .alfred/docs/work/ present, with no plan yet.
set -e
git config user.email fixture@example.invalid
git config user.name fixture
mkdir -p src test .alfred/docs/work
printf '.alfred/\n' >> .gitignore
cat > package.json <<'JSON'
{ "name": "orders", "private": true, "scripts": { "test": "node --test" } }
JSON
cat > CLAUDE.md <<'MD'
# orders

The order API's handlers, one module per resource; every route is registered in src/routes.js.

## Commands

- Test: `npm test` (one file: `node --test test/orders.test.js`)
MD
cat > src/orders.js <<'JS'
'use strict';
// POST /orders - creates an order from the request body.
const orders = [];

function createOrder(body)
{
    if (typeof body.sku !== 'string' || !body.sku) return { status: 400, body: { error: 'sku is required' } };
    const order = { id: orders.length + 1, sku: body.sku, quantity: body.quantity, note: body.note || '' };
    orders.push(order);
    return { status: 201, body: order };
}

module.exports = { createOrder, orders };
JS
cat > src/routes.js <<'JS'
'use strict';
// The route table: every handler is registered here, once.
const { createOrder } = require('./orders.js');

const routes = [
    { method: 'POST', path: '/orders', handle: (req) => createOrder(req.body) },
];

function dispatch(req)
{
    const route = routes.find((r) => r.method === req.method && r.path === req.path);
    return route ? route.handle(req) : { status: 404, body: { error: 'not found' } };
}

module.exports = { routes, dispatch };
JS
cat > test/orders.test.js <<'JS'
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { dispatch } = require('../src/routes.js');

test('an order is created', () =>
{
    const res = dispatch({ method: 'POST', path: '/orders', body: { sku: 'A-1', quantity: 2 } });
    assert.strictEqual(res.status, 201);
});

test('an order without a sku is refused', () =>
{
    const res = dispatch({ method: 'POST', path: '/orders', body: { quantity: 2 } });
    assert.strictEqual(res.status, 400);
});
JS
git add -A
git commit -q -m 'baseline'
