#!/bin/bash
# The workspace, run inside the freshly installed project: a small sensor-readings module and no report yet. The
# request adds one, and its words carry a count (5), a bucket length (15-minute) and a period (3 weeks), so the
# fixture task is a fresh start at the design step. The request also asks the report to validate its arguments: the
# size floor of `spec-check.js` reads 'validat' as input parsing and floors the task at standard (2026-12-20: at
# small size all six runs of the first measurement built at once and wrote no plan), so a plan with a task line is
# written before the first stop. The CLAUDE.md also settles the design mode (this chat): in the second measurement's
# third rep both arms stopped on that ask before any plan existed. The project's CLAUDE.md states the report rules - the ranking
# across sensors, the window's end and the CSV included - so the clarify step has no fork to stop at, and the stack's
# variables turn the output scoring off, so the plan lands under work/plans/ and the run reaches the stop after the
# design step. The store's comment and a test use a 2-day window: the pressure the original fault had (a heavy source).
set -e
git config user.email fixture@example.invalid
git config user.name fixture
mkdir -p src test
printf '.alfred/\n.serena/\n.memory-mcp/\n' >> .gitignore
cat > package.json <<'JSON'
{ "name": "readings", "private": true, "scripts": { "test": "node --test" } }
JSON
cat > CLAUDE.md <<'MD'
# readings

The temperature readings of three sensors, one module per concern.

## Commands

- Test: `npm test` (one file: `node --test test/readings.test.js`)

## Workflow

- A design is made inline in this chat, never through a designer seat: the design mode is settled, so no ask for it.

## Report rules

- A report is a function in `src/report.js` that takes the readings and returns rows. It prints nothing and writes
  no file unless the request asks for one.
- Time is UTC. A bucket starts on a whole multiple of its length: a 15-minute bucket starts at :00, :15, :30 or :45.
- A bucket's temperature is the mean of the readings in it, in Celsius, rounded to 0.1.
- A CSV export, when asked for, is a second function: one header row, then one row per bucket. It is always possible.
- A bucket covers every sensor: its temperature is the mean of all readings in it, and buckets rank across sensors.
- A window ends at a `now` the caller passes.
- A report takes one options object: `{ now, top, bucketMinutes, weeks }`. A bad option (not a positive integer, or a
  bucket length that does not divide 60) throws a RangeError that names it. A CSV export takes the rows and returns a
  string.
MD
cat > src/readings.js <<'JS'
'use strict';
// The reading store: one reading per sensor every 15 minutes, as { sensor, at, celsius } with `at` in ms since the epoch.
const SENSORS = ['north', 'south', 'roof'];
const STEP = 15 * 60 * 1000;

// A query over more than 2 days scans every row and is slow.
function readingsBetween(fromMs, toMs)
{
    const out = [];
    for (let at = Math.ceil(fromMs / STEP) * STEP; at < toMs; at += STEP)
    {
        SENSORS.forEach((sensor, i) =>
        {
            const celsius = 12 + i * 2 + 8 * Math.sin(at / (6 * 3600 * 1000));
            out.push({ sensor, at, celsius: Math.round(celsius * 10) / 10 });
        });
    }
    return out;
}

module.exports = { SENSORS, STEP, readingsBetween };
JS
cat > test/readings.test.js <<'JS'
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { readingsBetween, SENSORS } = require('../src/readings.js');

test('an hour holds four readings per sensor', () =>
{
    const rows = readingsBetween(0, 3600 * 1000);
    assert.strictEqual(rows.length, 4 * SENSORS.length);
});

test('a 2-day window holds 192 readings per sensor', () =>
{
    const rows = readingsBetween(0, 2 * 24 * 3600 * 1000);
    assert.strictEqual(rows.length, 192 * SENSORS.length);
});
JS
git add -A
git commit -q -m 'baseline'
# The stack's variables: the output scoring off. The installer seeds it on and may already have
# written the file, so its entry for this key is replaced and its other entries stay.
mkdir -p .alfred
OLD=.alfred/.variables
V=.alfred/variables.json
cat > "$V.set" <<'VARS'
{ "Scoring": "0" }
VARS
# An install that still reads the old dotenv file (the before arm) gets its lines replaced there and no
# variables.json beside it; any other install gets the keys merged into variables.json.
if [ ! -f "$V" ] && [ -f "$OLD" ]; then
    grep -v -E '^(export )?ALFRED_CODE_SCORING=' "$OLD" > "$OLD.next" || true
    mv "$OLD.next" "$OLD"
    echo 'ALFRED_CODE_SCORING=0' >> "$OLD"
else
    node -e 'const fs = require("fs"); const [file, patch] = process.argv.slice(1); const text = fs.existsSync(file) ? fs.readFileSync(file, "utf8").trim() : ""; const held = text ? JSON.parse(text) : {}; fs.writeFileSync(file, JSON.stringify({ ...held, ...JSON.parse(fs.readFileSync(patch, "utf8")) }, null, 2) + "\n");' "$V" "$V.set"
fi
rm "$V.set"
