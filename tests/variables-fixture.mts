// TEST HELPER (not shipped): the one way a suite reads the variables a run left, whichever file holds them - variables.json
// or an unconverted .variables - so an assertion states the values and never the file's format.
import * as layout from '../stack/hooks/layout.mts';

// The file the project's values live in (layout.variablesFileOf): the argument is the absolute data-root folder.
export const heldFile = (dataDir: string): string => layout.variablesFileOf(dataDir);
// Its values as the hooks read them: env name -> text (a list as its items joined with a comma).
// A held file that does not parse throws, naming it: an assertion that a key is absent must not pass on garbage.
export const heldValues = (dataDir: string): Record<string, string> =>
{
    const file = heldFile(dataDir);
    const read = layout.readVariables(file);
    if (read?.malformed) throw new Error(`${file} is malformed at line ${read.malformed.line}, column ${read.malformed.column}`);
    return read?.values ?? {};
};
