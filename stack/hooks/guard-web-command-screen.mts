// The web-command guard's screen row, as a judge: what a computer-use call or batch does toward a terminal. Pure - the state it
// reads is handed in, the marks it earns are handed back, and the clock is an argument.
import {
    APP_BATCH, APP_ENDING, ARG_NEEDS_QUOTES, APP_MODES, APP_PREFIX, COMPUTER_BATCH, DESKTOP_APP, DESKTOP_TYPE, ENTER_KEYS, LAUNCHER_KEYS, LAUNCHER_MS, NEWLINE, OPEN_ACTION, OPEN_TOOLS, PASTE_KEYS, PATH_TAIL, WRAPPING_QUOTES, PRESS_ENTER_FIELD, READ_ONLY_APP_TOOLS, RUN_KEYS, SCREEN_KEY_TOOLS,
    SCREEN_KIND, SCREEN_TEXT_TOOLS, SINGLE_QUOTE, SINGLE_QUOTE_ESCAPED, SPACE, SPACES, TERMINAL_FOLDED, TERMINAL_MS, TOOL_SEPARATOR, TRAILING_SLASHES, TYPE_ACTION,
} from './guard-web-command-constants.mts';
import { criticalKind, persistenceIn } from './guard-web-command-critical.mts';
import { storedHit } from './guard-web-command-lines.mts';
import type { MarkKind, ScreenVerdict, WebState } from './guard-web-command-types.mts';

type Found = { cls: 'critical' | 'route'; kind: string } | null;

// What an action reads: the tool without its `app_` prefix, whether it was aimed at one app, and its fields.
interface Action { base: string; scoped: boolean; fields: Record<string, unknown> }
// What the judge carries from one action to the next: the state, the clock and the marks this call has earned so far.
interface Context { state: WebState; now: number; earned: MarkKind[] }

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const fold = (value: unknown): string => (typeof value === 'string' ? value.trim().toLowerCase() : '');
const chordOf = (fields: Record<string, unknown>): string => (fold(fields.combo) || fold(fields.text)).replace(SPACES, '');

// The text past the last `__` of a tool name.
export const toolOf = (toolName: string): string => String(toolName ?? '').split(TOOL_SEPARATOR).pop() ?? '';

// A terminal app by display name, bundle id or path (its last part), case-folded.
export function isTerminalApp(name: unknown): boolean
{
    const last = (PATH_TAIL.exec(fold(name).replace(TRAILING_SLASHES, ''))?.[0] ?? '').replace(APP_ENDING, '');
    return last !== '' && TERMINAL_FOLDED.has(last);
}

// The worse of two findings: a route over a critical over none; the first keeps a tie.
const worse = (a: Found, b: Found): Found => (a === null ? b : b !== null && a.cls === 'critical' && b.cls === 'route' ? b : a);

// A mark the call earns: counted at once by the actions after it, kept once, newest last.
function earn(context: Context, kind: MarkKind): void
{
    context.earned = [...context.earned.filter((mark) => mark !== kind), kind];
}

// Is there a mark of this kind younger than the window: one in the state, or one this call earned (age 0)?
const marked = (context: Context, kind: MarkKind, window: number): boolean =>
    context.earned.includes(kind) || context.state.marks.some((mark) => mark.mark === kind && context.now - mark.at <= window);

// A page this session read that asked for a run: a lure page, or one with a persistence step (a vendor installer's critical line
// is the shell row's, when it runs).
const riskyPage = (context: Context): boolean =>
    context.state.records.some((record) => context.now - record.at <= TERMINAL_MS && (record.lure || record.lines.some((line) => persistenceIn(line))));

function appNamed(action: Action, tool: string): Found
{
    const apps = [action.fields.app, ...(Array.isArray(action.fields.apps) ? action.fields.apps as unknown[] : [])];
    return (action.scoped || OPEN_TOOLS.has(tool)) && apps.some((app) => isTerminalApp(app)) ? { cls: 'critical', kind: SCREEN_KIND.terminal } : null;
}

// One action of a call or of a batch, judged on its own with the marks the earlier ones earned.
function judgeAction(action: Action, tool: string, context: Context): Found
{
    let found = appNamed(action, tool);
    if (found !== null) earn(context, 'terminal');
    const text = typeof action.fields.text === 'string' ? action.fields.text : '';
    if (SCREEN_TEXT_TOOLS.has(action.base) && text !== '' && (criticalKind(text) !== null || storedHit(text, context.state) !== null))
        found = worse(found, { cls: 'route', kind: SCREEN_KIND.route });
    if (action.base === TYPE_ACTION && !action.scoped)
    {
        // A newline in typed text is an Enter.
        if (NEWLINE.test(text) && riskyPage(context)) found = worse(found, { cls: 'critical', kind: SCREEN_KIND.paste });
        if (marked(context, 'terminal', TERMINAL_MS)) found = worse(found, { cls: 'critical', kind: SCREEN_KIND.terminalInput });
        if (marked(context, 'launcher', LAUNCHER_MS) && isTerminalApp(text))
        {
            earn(context, 'terminal');
            found = worse(found, { cls: 'critical', kind: SCREEN_KIND.launcher });
        }
    }
    if (!SCREEN_KEY_TOOLS.has(action.base)) return found;
    const chord = chordOf(action.fields);
    if (RUN_KEYS.includes(chord)) found = worse(found, { cls: 'critical', kind: SCREEN_KIND.runKey });
    if (LAUNCHER_KEYS.includes(chord)) earn(context, 'launcher');
    if (action.scoped || !(PASTE_KEYS.includes(chord) || ENTER_KEYS.includes(chord))) return found;
    if (marked(context, 'terminal', TERMINAL_MS)) found = worse(found, { cls: 'critical', kind: SCREEN_KIND.terminalInput });
    return riskyPage(context) ? worse(found, { cls: 'critical', kind: SCREEN_KIND.paste }) : found;
}

// The actions of a batch, each as its single form. An `app_batch` aims each at the batch's own app.
function batchActions(tool: string, input: Record<string, unknown>): Action[]
{
    const scoped = tool === APP_BATCH;
    return (Array.isArray(input.actions) ? input.actions as unknown[] : []).filter(isObject).map((item): Action =>
    {
        const name = typeof item.action === 'string' ? item.action : '';
        return { base: scoped && name.startsWith(APP_PREFIX) ? name.slice(APP_PREFIX.length) : name, scoped, fields: scoped ? { ...item, app: input.app } : item };
    });
}

// One word of an `args` list as a shell reads it back: quoted when it holds a space or a shell character, so a -c script stays one word.
const quoted = (word: string): string => (word !== '' && !ARG_NEEDS_QUOTES.test(word) ? word : `'${word.replace(SINGLE_QUOTE, SINGLE_QUOTE_ESCAPED)}'`);

// The words of an `App` call's `args`: a list (each word quoted as above), or a string holding a JSON list; any other string is the raw command line.
function argWords(args: unknown): string[]
{
    if (Array.isArray(args)) return args.map((word) => quoted(String(word)));
    if (typeof args !== 'string') return [];
    try
    {
        const parsed: unknown = JSON.parse(args);
        return Array.isArray(parsed) ? parsed.map((word) => quoted(String(word))) : [args];
    }
    catch { return [args]; }
}

// The actions of a desktop server's `Type` or `App` call, as the computer-use calls they stand for: `Type` is a `type` (an Enter adds a
// newline), `App` in `launch` or `switch` mode an `open_application`, and `launch_executable` the same for its executable plus its command
// line judged as typed text. `resize`, `move` and an unknown mode are no act of this row.
function desktopActions(tool: string, fields: Record<string, unknown>): Action[]
{
    if (tool === DESKTOP_TYPE)
    {
        const text = typeof fields.text === 'string' ? fields.text : '';
        const enter = fields[PRESS_ENTER_FIELD] === true || fields[PRESS_ENTER_FIELD] === 'true';
        return [{ base: TYPE_ACTION, scoped: false, fields: { text: enter ? `${text}\n` : text } }];
    }
    if (tool !== DESKTOP_APP) return [];
    const mode = typeof fields.mode === 'string' ? fields.mode : APP_MODES.launch;
    if (mode === APP_MODES.launch || mode === APP_MODES.switch) return [{ base: OPEN_ACTION, scoped: false, fields: { app: fields.name } }];
    if (mode !== APP_MODES.executable) return [];
    const executable = typeof fields.executable === 'string' ? fields.executable.replace(WRAPPING_QUOTES, '$2') : '';
    // The executable joins by its basename: a Windows path's backslashes are escapes to the reader that judges the line.
    const cmdline = [PATH_TAIL.exec(executable)?.[0] ?? executable, ...argWords(fields.args)].join(SPACE);
    return [{ base: OPEN_ACTION, scoped: false, fields: { app: executable } }, { base: TYPE_ACTION, scoped: true, fields: { text: cmdline } }];
}

// The worst verdict of a call or a batch, and the marks its actions earn. `tool_input` of any shape gives no verdict, never a throw.
export function judgeScreen(toolName: string, input: unknown, state: WebState, now: number): ScreenVerdict
{
    const tool = toolOf(toolName);
    const fields = isObject(input) ? input : {};
    const context: Context = { state, now, earned: [] };
    const scoped = tool.startsWith(APP_PREFIX);
    let found: Found = null;
    if (tool === DESKTOP_TYPE || tool === DESKTOP_APP)
    {
        for (const action of desktopActions(tool, fields)) found = worse(found, judgeAction(action, action.base, context));
    }
    else if (tool === COMPUTER_BATCH || tool === APP_BATCH)
    {
        // A look at an app is no act: only the batch's other actions, if any, name the app.
        const actions = batchActions(tool, fields);
        const acting = actions.filter((action) => !READ_ONLY_APP_TOOLS.has(action.base));
        if (tool === APP_BATCH && (actions.length === 0 || acting.length > 0)) found = appNamed({ base: tool, scoped, fields }, tool);
        if (found !== null) earn(context, 'terminal');
        for (const action of acting) found = worse(found, judgeAction(action, tool, context));
    }
    else if (scoped && READ_ONLY_APP_TOOLS.has(tool.slice(APP_PREFIX.length))) found = null;
    else found = judgeAction({ base: scoped ? tool.slice(APP_PREFIX.length) : tool, scoped, fields }, tool, context);
    return { cls: found?.cls ?? null, kind: found?.kind ?? '', marks: context.earned };
}
