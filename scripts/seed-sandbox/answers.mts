// What a case reads out of a seeded run. The suites share these (S15-1, S38-1 and S47-1 of the 2026-12-04 code audit: each kept its own copy).
import assert from 'node:assert';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { STAMP_NAME } from './constants.mts';

// One step's answer of a seeded run, or any list a case reads by index: a failure where there is no such step or it
// answered nothing. A tuple keeps each index's own type.
export const stepAt = <Steps extends readonly unknown[], Index extends number>(steps: Steps, index: Index): NonNullable<Steps[Index]> =>
{
    const step = steps[index];
    assert.ok(step !== undefined && step !== null, `step ${index} answered`);
    return step;
};

// One step's output of a seeded run: a failure where the run has no such step.
export const outAt = (outs: readonly string[], index: number): string =>
{
    const out = outs[index];
    assert.ok(out !== undefined, `step ${index} printed`);
    return out;
};

// A value the case needs: a failure where it is missing.
export const present = <Value,>(value: Value, what = 'the value'): NonNullable<Value> =>
{
    assert.ok(value !== null && value !== undefined, `${what} is there`);
    return value;
};

// Every file under `dir` with its size and sha256, a stamp read without its two run times.
export function treeHash(dir: string, skip: string[] = []): string
{
    const rows: string[] = [];
    const walk = (d: string): void =>
    {
        for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name)))
        {
            const p = path.join(d, e.name);
            if (e.name === '.git' || skip.includes(p)) continue;
            if (e.isDirectory()) { walk(p); continue; }
            // A link (a skill or agent in the store, workspace stage 3) is its target, never read as a file.
            if (e.isSymbolicLink()) { rows.push(`${path.relative(dir, p)} -> ${fs.readlinkSync(p)}`); continue; }
            let body = fs.readFileSync(p);
            if (e.name === STAMP_NAME) body = Buffer.from(String(body).replace(/^installed(-ms)?: .*$/gm, ''));
            rows.push(`${path.relative(dir, p)} ${body.length} ${crypto.createHash('sha256').update(body).digest('hex')}`);
        }
    };
    walk(dir);
    return rows.join('\n');
}
