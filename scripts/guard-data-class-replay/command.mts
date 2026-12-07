import { optionsOf } from './options.mts';
import { failReplay, run, writeReport } from './effects.mts';

export async function replayCommand(argv: readonly string[]): Promise<void> {
  try {
    writeReport(await run(optionsOf(argv)));
  } catch (error) {
    failReplay(error);
  }
}
