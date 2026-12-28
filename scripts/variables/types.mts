// The shapes of the variables command.
import type { agentsShown } from '../install/agents-mine.mts';
import type { COMMANDS } from './constants.mts';
import type { View } from '../variables-env/types.mts';

export type Command = (typeof COMMANDS)[number];
/** One parsed call. An empty word stands for a flag the call did not give. */
export interface Args
{
    cmd: Command;
    root: string;
    scope: string;
    pairs: string[];
    child: boolean;
    trackDocs: boolean;
    anyway: boolean;
    mine: boolean;
    /** The JSON file `set --from` takes the two experience values from. */
    from: string;
    /** `recommend --experience`: whether a team can get an experience value here. */
    experience: boolean;
    catalog: string;
    migrations: string;
    view: View | '';
}
export type AgentsShown = ReturnType<typeof agentsShown>;
