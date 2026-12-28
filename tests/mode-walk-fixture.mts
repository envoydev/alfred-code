// The walk of the typed switches, as data and the world it is played in: each line is one (state before, words and routes, end
// state) over made-up transcript rows and prompts. tests/mode-apply.test.mts plays the lines that need no queue reader; the
// lines with a held word or with another session's write are for tests/mode-queue.test.mts.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const HOOKS = path.join(import.meta.dirname, '..', 'stack', 'hooks');
export const apply = require(path.join(HOOKS, 'mode-apply.mts')) as typeof import('../stack/hooks/mode-apply.mts');
export const prelude = require(path.join(HOOKS, 'hook-prelude.mts')) as typeof import('../stack/hooks/hook-prelude.mts');

export type Mode = 'auto-run' | 'scoring' | 'guard-level';
export type State = 'off' | 'on' | 'away' | 'present' | 'low' | 'medium' | 'high';
export type Route = 'idle' | 'mid-turn' | 'held' | 'scheduled';
export type Outcome = 'written' | 'refused' | 'older';
export const AUTO_BEFORE: State[] = ['off', 'on', 'away', 'present'];
export const LEVELS: State[] = ['low', 'medium', 'high'];

// One route, one word: the end state and the outcome from a state before. The held rows are played with the queue reader.
export interface Single { mode: Mode; route: Route; word: string; end: (before: State) => State; outcome: (before: State) => Outcome }
const to = (state: State) => (): State => state;
const same = (before: State): State => before;
const written = (): Outcome => 'written';
const refused = (): Outcome => 'refused';
const AUTO_END: [string, State][] = [['on', 'on'], ['on away', 'away'], ['on present', 'present'], ['off', 'off']];
export const SINGLES: Single[] = [
    ...(['idle', 'mid-turn'] as Route[]).flatMap((route): Single[] => [
        ...AUTO_END.map(([word, end]): Single => ({ mode: 'auto-run', route, word, end: to(end), outcome: written })),
        ...['on', 'off'].map((word): Single => ({ mode: 'scoring', route, word, end: to(word as State), outcome: written })),
        ...LEVELS.map((word): Single => ({ mode: 'guard-level', route, word, end: to(word), outcome: written })),
    ]),
    { mode: 'auto-run', route: 'scheduled', word: 'on', end: same, outcome: refused },
    { mode: 'auto-run', route: 'scheduled', word: 'on away', end: same, outcome: refused },
    { mode: 'auto-run', route: 'scheduled', word: 'on present', end: (before) => (before === 'off' ? 'off' : 'present'), outcome: (before) => (before === 'off' ? 'refused' : 'written') },
    { mode: 'auto-run', route: 'scheduled', word: 'off', end: to('off'), outcome: written },
    { mode: 'scoring', route: 'scheduled', word: 'on', end: to('on'), outcome: written },
    { mode: 'scoring', route: 'scheduled', word: 'off', end: to('off'), outcome: written },
    // only a level that goes down opens: the scheduled word for the level that stands, or for a higher one, is written
    { mode: 'guard-level', route: 'scheduled', word: 'low', end: same, outcome: (before) => (before === 'low' ? 'written' : 'refused') },
    { mode: 'guard-level', route: 'scheduled', word: 'medium', end: (before) => (before === 'high' ? 'high' : 'medium'), outcome: (before) => (before === 'high' ? 'refused' : 'written') },
    { mode: 'guard-level', route: 'scheduled', word: 'high', end: to('high'), outcome: written },
];

// Two or more words: each step is `<route> <words>`, `run` is the turn's end running what is held, `other <state>` is another
// session writing the mode file.
export interface Many { mode: Mode; steps: string[]; end: State; outcome: Outcome }
const many = (mode: Mode, end: State, outcome: Outcome, ...steps: string[]): Many => ({ mode, end, outcome, steps });
export const MANY: Many[] = [
    many('auto-run', 'off', 'written', 'mid-turn off', 'mid-turn on away', 'idle off'),
    many('auto-run', 'off', 'written', 'held off', 'held on away', 'run', 'idle off'),
    many('auto-run', 'away', 'older', 'held off', 'mid-turn on away', 'run'),
    many('auto-run', 'off', 'older', 'held on away', 'mid-turn off', 'run'),
    many('auto-run', 'present', 'older', 'held on away', 'mid-turn on present', 'run'),
    many('auto-run', 'off', 'written', 'mid-turn off', 'other away', 'idle off'),
    many('auto-run', 'off', 'written', 'held off', 'run', 'other away', 'idle off'),
    many('auto-run', 'away', 'written', 'mid-turn on away', 'other off', 'idle on away'),
    many('auto-run', 'off', 'written', 'idle on away', 'scheduled off'),
    many('auto-run', 'off', 'refused', 'idle off', 'scheduled on away'),
    many('scoring', 'off', 'written', 'mid-turn off', 'mid-turn on', 'idle off'),
    many('scoring', 'off', 'written', 'mid-turn off', 'other on', 'idle off'),
    many('scoring', 'on', 'older', 'held off', 'mid-turn on', 'run'),
    many('scoring', 'off', 'older', 'held on', 'mid-turn off', 'run'),
    many('guard-level', 'high', 'written', 'mid-turn high', 'mid-turn low', 'idle high'),
    many('guard-level', 'high', 'written', 'mid-turn high', 'other low', 'idle high'),
    many('guard-level', 'low', 'older', 'held high', 'mid-turn low', 'run'),
    many('guard-level', 'high', 'older', 'held low', 'mid-turn high', 'run'),
    many('guard-level', 'high', 'refused', 'idle high', 'scheduled low'),
];
export const needsReader = (line: Many): boolean => line.steps.some((step) => /^(?:held|other|run)\b/.test(step));

// How a line is changed; no change moves an end state.
export interface Change { plain?: boolean; blankFirst?: boolean; rowFirst?: number; toolCall?: boolean }
export const CHANGES: [string, Change][] = [['as it stands', {}], ['plain words', { plain: true }], ['a textless row in front', { blankFirst: true }],
    ['the queue row before the hook', { rowFirst: 0 }], ['the queue row 5 ms after the hook', { rowFirst: 5 }], ['a tool call after each word', { toolCall: true }]];

const ENV_KEYS: Record<Mode, string> = { 'auto-run': 'ALFRED_CODE_AUTO_RUN', scoring: 'ALFRED_CODE_SCORING', 'guard-level': 'ALFRED_CODE_GUARD_LEVEL' };
const envFor = (mode: Mode, state: State): Record<string, string> =>
    mode === 'auto-run' ? { ALFRED_CODE_AUTO_RUN: state === 'off' ? '0' : '1', ...(state === 'away' || state === 'present' ? { ALFRED_CODE_AUTO_RUN_PRESENCE: state } : {}) }
        : mode === 'scoring' ? { ALFRED_CODE_SCORING: state === 'on' ? '1' : '0' } : state === 'medium' ? {} : { ALFRED_CODE_GUARD_LEVEL: state };

let worlds = 0;
export interface World
{
    root: string;
    session: string;
    transcript: string;
    file(): Record<string, string>;
    set(env: Record<string, string>): void;
    state(mode: Mode): State;
    row(row: Record<string, unknown>): { offset: number; rowAt: number };
    host(prompt: string): import('../stack/hooks/mode-apply.mts').ModeHost;
    ledger: Record<string, unknown>[];
}
export function world(base: string, mode: Mode = 'auto-run', before: State = mode === 'guard-level' ? 'medium' : 'off'): World
{
    const root = fs.realpathSync.native(fs.mkdtempSync(path.join(base, 'w-')));
    const settings = path.join(root, '.claude', 'settings.local.json');
    const transcript = path.join(root, 't.jsonl');
    const session = `walk-${process.pid}-${++worlds}`;
    fs.mkdirSync(path.dirname(settings), { recursive: true });
    fs.writeFileSync(transcript, '');
    // Each world starts from the mode file alone, never from what an earlier world's write left in this process.
    for (const key of Object.values(ENV_KEYS)) delete process.env[key];
    delete process.env.ALFRED_CODE_AUTO_RUN_PRESENCE;
    prelude.forgetPresence();
    const set = (env: Record<string, string>): void => fs.writeFileSync(settings, JSON.stringify({ env }));
    set(envFor(mode, before));
    const file = (): Record<string, string> => (JSON.parse(fs.readFileSync(settings, 'utf8')) as { env?: Record<string, string> }).env ?? {};
    const ledger: Record<string, unknown>[] = [];
    return {
        root, session, transcript, ledger, file, set,
        state: (of) =>
        {
            const env = file();
            if (of === 'scoring') return env.ALFRED_CODE_SCORING === '1' ? 'on' : 'off';
            if (of === 'guard-level') return (env.ALFRED_CODE_GUARD_LEVEL ?? 'medium') as State;
            return env.ALFRED_CODE_AUTO_RUN !== '1' ? 'off' : (env.ALFRED_CODE_AUTO_RUN_PRESENCE ?? 'on') as State;
        },
        row: (row) =>
        {
            const rowAt = fs.statSync(transcript).size;
            fs.appendFileSync(transcript, `${JSON.stringify(row)}\n`);
            return { rowAt, offset: fs.statSync(transcript).size };
        },
        host: (prompt) => ({
            payload: { session_id: session, cwd: root, transcript_path: transcript, prompt, hook_event_name: 'UserPromptSubmit' }, root, prelude,
            ledgerRow: (row) => { ledger.push(row); }, sessionModelId: () => null, stamp: null, markerFile: null,
        }),
    };
}
export const scratchBase = (): string => fs.mkdtempSync(path.join(os.tmpdir(), 'mode-walk-'));

export const promptOf = (mode: Mode, word: string, plain: boolean): string => (plain ? `${mode} ${word}` : `/alfred-code:mode:${mode} ${word}`);
export const stamp = (ms = Date.now()): string => new Date(ms).toISOString();

// One step of a line that needs no queue reader: the outcome of its prompt.
export function play(w: World, mode: Mode, step: string, change: Change): string
{
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 3);   // two words are never typed in one millisecond
    const route = step.split(' ')[0] as Route;
    const word = step.slice(route.length + 1);
    // A plain message is the only way to type mid-turn; the other routes take either spelling.
    const prompt = promptOf(mode, word, route === 'mid-turn' || Boolean(change.plain));
    if (change.blankFirst && route === 'idle')
    {
        w.row({ type: 'queue-operation', operation: 'enqueue', timestamp: stamp() });
        w.row({ type: 'queue-operation', operation: 'dequeue', timestamp: stamp() });
    }
    if (route === 'scheduled') w.row({ type: 'assistant', timestamp: stamp(), message: { role: 'assistant', content: [{ type: 'tool_use', id: `cron-${word}`, name: 'CronCreate', input: { cron: '* * * * *', prompt } }] } });
    const queued = { type: 'queue-operation', operation: 'enqueue', content: prompt };
    if (route === 'mid-turn' && change.rowFirst !== undefined) w.row({ ...queued, timestamp: stamp(Date.now() + change.rowFirst) });
    const got = apply.applyPrompt(w.host(prompt), prelude.modeFlags(prompt), Date.now());
    if (route === 'mid-turn')
    {
        if (change.rowFirst === undefined) w.row({ ...queued, timestamp: stamp() });
        w.row({ type: 'queue-operation', operation: 'remove', timestamp: stamp(), content: prompt });
        w.row({ type: 'attachment', timestamp: stamp(), attachment: { type: 'queued_command', origin: { kind: 'human' }, prompt } });
    }
    if (change.toolCall) w.row({ type: 'assistant', timestamp: stamp(), message: { role: 'assistant', content: [{ type: 'tool_use', id: `call-${word}`, name: 'Bash', input: { command: 'ls' } }] } });
    return got.outcome;
}
