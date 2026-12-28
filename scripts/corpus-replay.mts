#!/usr/bin/env node
// Corpus replay - Tier 1b of docs/regression-corpus.plan.md.
//
// The wired guards ship with ~240 hand-written fixtures. Every one of them was invented by the
// same author who wrote the hook, in the same sitting, so they encode the hook's assumptions -
// including the wrong ones. This replays the guards against REAL collected session payloads and
// answers the one question no fixture can: does each gate ever fire on real traffic, and how often.
//
// A gate that blocks 0 of tens of thousands of real payloads is DEAD (the 203-session audit's worst
// finding was exactly that shape). A gate whose rate jumps without a code reason is a false-positive
// engine, and a false positive is worse than a miss: it teaches the model a bypass it then uses on
// the turn that mattered.
//
// The corpus is private session data and is never tracked. This script reads it, and everything it
// writes carries payload HASHES, never payload text - so its output is safe in a public repo.
//
//   node scripts/corpus-replay.mts --corpus docs/session-investigation [--out report.json]
//
// Flags: --jobs N (default: cpus), --hook <substr> (limit), --stops-per-transcript N (default 10),
//        --extract-only (count, do not replay), --limit N (cap replays per route, for a smoke run).

import { blockingStdio } from '../stack/hooks/hook-prelude.mts';
import { replayCorpus } from './corpus-replay/command.mts';

blockingStdio();
process.exitCode = await replayCorpus(process.argv.slice(2));
