// communication-reminder-state.mts - the payload of communication-reminder-command.mts, as one cell (Rule S of the file-splits plan).
// The command file parses the hook's stdin once, at the place its `let` stood, and the parts that read the transcript and the modes read it here.
import type { HookPayload } from './communication-reminder-types.mts';
export type CommunicationReminderState = {
  payload: HookPayload;
};
export const communicationReminderState = {} as CommunicationReminderState;
