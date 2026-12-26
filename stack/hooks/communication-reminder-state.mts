// communication-reminder-state.mts - the payload of communication-reminder-command.mts, as one cell (Rule S of the file-splits plan).
// The command file parses the hook's stdin once, in its main block (`communicationReminderState.payload = JSON.parse(...)`), and the parts that read the transcript and the modes read it here.
import type { HookPayload } from './communication-reminder-types.mts';
export type CommunicationReminderState = {
  payload: HookPayload;
  harnessPrompt?: (prompt: unknown) => boolean;   // hook-prelude.mts harnessPrompt, set by the command file for the transcript rows
};
export const communicationReminderState = {} as CommunicationReminderState;
