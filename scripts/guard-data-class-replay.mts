#!/usr/bin/env node
// Replays local Claude Code transcripts through the data-class guard's judges and prints counts only.
import { run } from './guard-data-class-replay/effects.mts';
import { FLAG } from './guard-data-class-replay/constants.mts';
import * as prelude from '../stack/hooks/hook-prelude.mts';

function valueOf(argv: string[], flag: string): string | undefined {
  const at = argv.indexOf(flag);
  return at === -1 ? undefined : argv[at + 1];
}

prelude.blockingStdio();
const argv = process.argv.slice(2);
const limit = valueOf(argv, FLAG.sampleLimit);
run({ root: valueOf(argv, FLAG.root), samplesFile: valueOf(argv, FLAG.samples), sampleLimit: limit === undefined ? undefined : Number(limit) })
  .then((report) => process.stdout.write(JSON.stringify(report) + '\n'))
  .catch((error: Error) => {
    process.stderr.write(`replay failed: ${error.message}\n`);
    process.exit(1);
  });
