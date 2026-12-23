// The stop and commit guards' patterns stay linear over a long run of one thing. Node 22 and 23 run a look-behind at
// every position before they look at the next character, so one that walks back over a run costs quadratic time there,
// and a hook that runs out of time lets its call through. By CPU, not the wall clock: a loaded machine stretches that.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ASK_WISH_RE } from '../stack/hooks/guard-stop-contract-credentials.mts';
import { AUTO_UPLOADS_VERB } from '../stack/hooks/guard-stop-contract-patterns.mts';
import { PAST_REPORT_CLAUSE, PERSON_ASK_RE } from '../stack/hooks/guard-stop-contract-runs.mts';
import { entryRun5 } from '../stack/hooks/guard-stop-contract-stop-2.mts';
import { EXCLUSION } from '../stack/hooks/guard-ungated-commit-receipts.mts';

const LENGTH = 100_000;
// A linear scan of LENGTH characters takes milliseconds; the quadratic forms took seconds.
const LIMIT_MS = 1000;
const SHAPES = [' ', '\t', '\n', ' \n', 'a', 'ab ', '1', '-', '.', '/a', '"', "'", '`', 'a, ', 'commit ', 'and ', '* '];

const ctx = { payload: {} } as unknown as Parameters<typeof entryRun5>[0];
entryRun5(ctx);
const PATTERNS: Record<string, RegExp> = {
    ASK_WISH_RE, AUTO_UPLOADS_VERB: new RegExp(AUTO_UPLOADS_VERB, 'i'), AUTO_OUTWARD_RE: ctx.AUTO_OUTWARD_RE,
    PERSON_ASK_RE, PAST_REPORT_CLAUSE, EXCLUSION,
};

for (const [name, pattern] of Object.entries(PATTERNS))
    test(`${name}: a long run costs linear time`, () =>
    {
        const every = new RegExp(pattern.source, pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`);
        for (const shape of SHAPES)
        {
            const text = shape.repeat(Math.ceil(LENGTH / shape.length));
            const before = process.cpuUsage();
            text.replace(every, '');
            const used = process.cpuUsage(before);
            const ms = (used.user + used.system) / 1000;
            assert.ok(ms < LIMIT_MS, `${JSON.stringify(shape)}: ${ms} ms of CPU`);
        }
    });
