#!/usr/bin/env node
// total-time-command.mts - normalizes the time token on each drafted task line and totals the day, run through total-time.js.
// Dependencies: none - Node.js built-ins only (no install, no network).
// Usage: node "<skill dir>/scripts/total-time.js" < lines.txt      (one task line per input line)
//        printf '%s\n' '1 ABC-1 (1h 30m) - Fixed x.' | node "<skill dir>/scripts/total-time.js"
// Output: one row per line with its normalized time, then the day total in `Xh Ym`.
// The time of a line is its bracketed token after the ticket id - `<n> <TICKET-ID> (<time>) - <summary>`.
// A duration in the summary ('raised the TTL to 30m') is never counted. A line whose head carries
// no bracketed time is reported as `(time not specified)` and counts as zero. A bracketed token holding a
// digit the units do not account for ('30 min', '2-3h') is UNREADABLE: the run names the line, prints
// no total and exits 2 - a silent drop once printed a day 1h short (audit 2026-10-11, session 5e550021).
import { existsSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dayReport } from './total-time-lines.mts';
import { print, readStdin } from './total-time-effects.mts';

const ENTRY_FILE = fileURLToPath(new URL('./total-time.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(ENTRY_FILE);

if (IS_MAIN) readStdin((text) => { print(dayReport(text)); });
