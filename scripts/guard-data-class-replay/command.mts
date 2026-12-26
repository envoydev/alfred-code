import { optionsOf } from './options.mts';
import { failReplay, replayRoot, writeReport } from './effects.mts';

export async function replayCommand(argv: readonly string[]): Promise<void> {
  try {
    writeReport(await replayRoot(optionsOf(argv)));
  } catch (error) {
    failReplay(error);
  }
}
