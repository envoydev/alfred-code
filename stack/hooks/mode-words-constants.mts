// mode-words-constants.mts - the one home of auto-run's words: the four typed forms and what each does, and the `[mode]` lines a
// switch says. The command file, the skill and the run contract are held to this table.

// The four typed forms of auto-run and what each does.
export const AUTO_COLUMNS = Object.freeze({
    present: { typed: 'auto-run on present', questions: 'shown to you', acts: 'shown to you', parked: 'none' },
    away: { typed: 'auto-run on away', questions: 'the (Recommended) option is taken and logged', acts: 'judged by harm: done, done another way, or left', parked: 'only what is never done alone' },
    clock: { typed: 'auto-run on', questions: 'the (Recommended) option is taken and logged', acts: 'after 10 minutes with no word of yours as away, before that as present', parked: 'as that column' },
    off: { typed: 'auto-run off', questions: 'shown to you', acts: 'shown to you', parked: 'none' },
});
export const AUTO_ON_PRESENT = '[mode] auto-run is ON with you present until /alfred-code:mode:auto-run off, new sessions included: each question about the project and each guard prompt comes to you, and nothing is parked. auto-compact is ON with it';
export const AUTO_ON_AWAY = '[mode] auto-run is ON while you are away until /alfred-code:mode:auto-run off, new sessions included: each question takes its (Recommended) option and is logged, a harmless act is done and listed at the close, the rest waits for you - local commits included, nothing leaves this machine. auto-compact is ON with it';
export const AUTO_ON_HINT = ' - type auto-run on present to be asked, or auto-run on away for a run that finishes without you';
// Said for `auto-run` with a word it does not take; the other modes keep their own line.
export const AUTO_EXTRA = '[mode] type the command alone on its line, then on, on present, on away or off';
