#!/usr/bin/env node
// Replays local Claude Code transcripts through the data-class guard's judges and prints counts only.
import { blockingStdio } from '../stack/hooks/hook-prelude.mts';
import { replayCommand } from './guard-data-class-replay/command.mts';

blockingStdio();
await replayCommand(process.argv.slice(2));
