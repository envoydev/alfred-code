// guard-unapproved-dispatch-constants.mts - the seats, the question shapes and the bounds the dispatch guard judges by.
// A part of guard-unapproved-dispatch-command.mts.

// `fork` belongs in BOTH sets, and it is the seat that most needs to: a fork inherits the ENTIRE
// parent context, so it is the most expensive dispatch the harness offers and it was the only one
// no gate looked at (measured: a fork taken for a read-only grep job cost 869,483 cache-read over
// 6 messages and 4 Bash calls, while a named or read-only seat would have started from its own
// floor). The gates stay what they are for every generic seat - a symbol question goes back to
// the navigation tools, and a generic dispatch is refused only while a flow is actively stamped.
export const GENERIC_SEATS = new Set(['general-purpose', 'claude', 'fork']);
export const SEARCH_SEATS = new Set(['Explore', 'general-purpose', 'claude', 'fork']);
// A plugin agent is addressable ONLY as `<plugin>:<agent>` (measured, spike S1 run 4: the bare
// name returns 'Agent type not found'), so from the release that ships the seats as plugins every
// house dispatch arrives prefixed. Two spellings are therefore the same seat - bare, which is the
// copy route, and `alfred-code[-<group>]:<seat>`. A FOREIGN
// plugin's `x-implementer` is not this flow's seat: it has no APPROVAL convention behind it, so
// gating it would block a tool the user chose with a message about a flow that does not apply to it.
export const HOUSE_PREFIX = /^alfred-code(?:-[a-z0-9-]+)?:/;
// The seats that may dispatch one seat alone, the evidence gatherer (diagnoserRefusal).
export const DIAGNOSER_SEAT = /^(?:alfred-)?issue-diagnoser-(?:ci|runtime)$/;
export const EVIDENCE_SEAT = 'evidence-gatherer';

// The patterns are the QUESTION shapes alfred-navigation names, not tool words - a
// sweep brief ('map the auth module', 'which files configure logging') carries none.
// 'reference to' / 'usages of' describe a TEXT sweep as often as a symbol hunt (the 2026-09-28 block was
// 'every reference to plugin-authoring' over the manifest, the graph and the docs), so they count only when a
// CODE IDENTIFIER follows: backticked, CamelCase or camelCase, a call `name(`, or a member `A.B` / `A::B` -
// never a kebab-case, path or file-shaped token, which no symbol lookup can resolve anyway.
const FILE_EXT = '(?:json[c5]?|md|mdx|mdc|ya?ml|toml|ini|html?|txt|xml|csv|lock|[cm]?[jt]sx?|cs|csproj|sln|props|targets|py|sh|ps1|css|scss|env)';
const IDENT = [
  `\`(?![^\`\\n]*\\.${FILE_EXT}\`)[A-Za-z_$][\\w$]*(?:(?:\\.|::|#)[A-Za-z_$][\\w$]*)*(?:\\(\\))?\``,
  `(?![\\w$]*(?:(?:\\.|::)[\\w$]+)*\\.${FILE_EXT}(?![\\w$-]))[A-Za-z_$][\\w$]*(?:\\.|::)[A-Za-z_$][\\w$]*(?:(?:\\.|::)[A-Za-z_$][\\w$]*)*(?![\\w$/-])`,
  '[A-Za-z_$][\\w$]*\\(',
  '(?:[A-Z][a-z0-9]+|[a-z][a-z0-9]*)[A-Z][A-Za-z0-9]*(?![\\w$/-])',
].join('|');
// Case-SENSITIVE, unlike the shapes below: under the `i` flag every word reads as CamelCase.
export const REFERENCE_QUESTION = new RegExp(`\\b(?:[Rr]eferences?\\s+[Tt]o|[Uu]sages?\\s+[Oo]f)\\s+(?:[Tt]he\\s+)?(?:${IDENT})`);
// 'where are the env vars defined' and 'what type of database' are text questions, so these two carry the same identifier
// test. The identifier may follow a leading capital of its own token (ISocketFactory reads as I + SocketFactory).
const NAMED = `[\\w$.:]*?(?:${IDENT})`;
// The caller and definition shapes carry the same test (audit 2026-10-08 row 39): 'find the definition of done in the
// CONTRIBUTING docs', 'locate the component responsible for the page header' and 'list the call sites of the deprecated
// logger' were denied as symbol hunts. The lead is matched without case; what follows it is read case-sensitively - a
// NAMED identifier, or a backticked or capitalised name ('who calls Foo', 'find the class Order', 'implementations of
// IRepository'); a lowercase word is prose.
export const SYMBOL_LEAD = new RegExp(
  [
    '\\bwho\\s+calls\\b',
    '\\bcall(?:ers|[- ]sites)\\s+(?:of|for)\\b',
    '\\b(?:find|locate|get)\\s+(?:the\\s+)?(?:definition|declaration|implementation|signature|body)\\s+of\\b',
    '\\b(?:implementations?|subclasses)\\s+of\\b',
    '\\b(?:find|locate)\\s+(?:the\\s+)?(?:class|interface|method|function|component|service|enum|record|struct)\\b',
  ].join('|'),
  'gi',
);
export const NAMED_AFTER = new RegExp(`^\\s+(?:[Tt]he\\s+)?${NAMED}`);
export const TYPE_NAME_AFTER = /^[^\S\n]+(?:[Tt]he\s+)?(?:named\s+|called\s+)?(?:`[A-Za-z_$][^`\n]*`|[A-Z][\w$]*)/;

export const WHERE_QUESTION = new RegExp(`\\b[Ww]here\\s+(?:is|are|Is|Are)\\s+(?:[Tt]he\\s+)?${NAMED}.{0,60}?\\b(?:defined|declared|implemented|instantiated|registered)\\b`);
export const TYPE_QUESTION = new RegExp(`\\b[Ww]hat\\s+type\\s+(?:(?:is|does|of|are|the|returns?|has|for)\\s+){1,2}${NAMED}`);

export const CONSENT = /^(APPROVED|AUTO)\b/;
// capture-usage-report's bundle authors are generic seats on a named model, so its open run dispatches them by design.
export const GENERIC_DISPATCH_SKILLS = new Set(['capture-usage-report']);

// The bounds this hook reads and quotes with: the head of a run marker and of a stamp, a matched question or a
// Completed: value in a block's text, and the slack between a stamp's time and the ask-timeout marker's.
export const MARKER_HEAD = 2048;
export const STAMP_HEAD = 4096;
export const QUOTE_CAP = 80;
export const TIMEOUT_SLACK_MS = 1000;
// The built-in agent that reads one web page a call, in the foreground. Claude Code runs SubagentStart and SubagentStop hooks for it
// from managed settings only (code.claude.com/docs/en/hooks, 'SubagentStart', read 2026-12-25), so the agent cap never sees it start or stop.
export const FETCH_SEAT = 'web-fetch';
// A dispatch never walks a large tree for a spent waiver: the newest plans, none past the size.
export const SPENT_SCAN_FILES = 50;
export const SPENT_SCAN_BYTES = 1024 * 1024;
