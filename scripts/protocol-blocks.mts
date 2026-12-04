#!/usr/bin/env node
// Writes setup-plugin/hooks/protocol-blocks.json, the table run-dir-gate.js reads; `--check` only reports.
import path from 'node:path';
import { writeTable } from './run-dir-gate/effects.mts';

const check = process.argv.includes('--check');
const result = writeTable(path.join(import.meta.dirname, '..'), { check });
console.log(`${result.file}: ${result.current ? 'current' : check ? 'STALE - run npm run protocol-blocks' : 'written'}`);
process.exitCode = check && !result.current ? 1 : 0;
