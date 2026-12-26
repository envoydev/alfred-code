#!/usr/bin/env node
// `npm test`: node's test runner over the repo's own test files: `scripts/**/*.test.js` and, for the TypeScript
// conversion, `scripts/**/*.test.mts` and `tests/**/*.test.mts`.
//
// Why a script and not the pattern in package.json: a bare `node --test` walks every `*.test.js` under the repo,
// the git-ignored plan copies in docs/superpowers/sdd/ included - 2,113 files, 84 of them failing, about 15 minutes
// on 2026-10-28 against the 175 tracked ones in under 5. And npm appends `npm test -- <flags>` AFTER the script, where
// node ignores a flag that follows the pattern (measured on node 24: `--test-shard=1/2` after it ran every file), so
// CI's shards would each run the whole suite. Here the flags go first and the pattern last, passed with no shell, so
// no quoting reaches it (cmd.exe once kept single quotes, node matched nothing and the run passed on zero tests).
//
//   npm test [-- <node --test flags, as --flag=value>] [<test file or glob> ...]
//
// A test path given replaces the default patterns. No test file under scripts/ or tests/ fails the run.
//
// The run gets a temp dir of its own (TMPDIR, TEMP and TMP), removed when it ends, pass or fail: a full run left 330
// folders and files in the machine's temp dir (measured 2026-11-03 - mkdtemp folders a suite never removed, hook
// markers, the V8 cache), and every hook's stale sweep lists that dir (52,840 entries once).
//
// The code is in scripts/run-tests/.
import { blockingStdio } from '../stack/hooks/hook-prelude.mts';
import { main } from './run-tests/command.mts';

blockingStdio();
process.exit(main(process.argv.slice(2)));
