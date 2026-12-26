// The names and limits the plan-page check reads. The ids and classes are the contract of the plan page skeleton
// in references/plan-page.md.

export const SECTION_IDS: readonly string[] = ['plan-header', 'plan-summary', 'before-after', 'user-sees', 'before-you-start', 'procedure', 'sketches', 'notices', 'decisions', 'not-fixed', 'optional', 'if-you-approve', 'words'];
export const REQUIRED_SECTIONS: readonly string[] = ['plan-header', 'plan-summary', 'procedure'];
export const SUMMARY_CLASSES: readonly string[] = ['problem', 'change', 'test'];

export const SECTION = { summary: 'plan-summary', procedure: 'procedure' } as const;
export const CLASS = { plan: 'plan', acceptance: 'acceptance', step: 'step', time: 'time' } as const;
export const ATTRIBUTE = { task: 'data-task', estimate: 'data-estimate' } as const;

export const VOID_ELEMENTS: ReadonlySet<string> = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
export const RAW_TEXT_ELEMENTS: ReadonlySet<string> = new Set(['script', 'style']);
export const BLOCK_ELEMENTS: ReadonlySet<string> = new Set(['p', 'li', 'td', 'th', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'dt', 'dd', 'caption', 'figcaption', 'summary', 'blockquote', 'div', 'section', 'header']);
export const HIDDEN_TEXT_ELEMENTS: ReadonlySet<string> = new Set(['head', 'style', 'pre', 'code', 'svg']);
// src and srcset load on any element; href and xlink:href load only on these (an <a href> is a link the reader may follow).
export const URL_ATTRIBUTES: readonly string[] = ['src', 'srcset'];
export const REFERENCE_ATTRIBUTES: readonly string[] = ['href', 'xlink:href'];
export const REFERENCE_ELEMENTS: ReadonlySet<string> = new Set(['link', 'use', 'image']);

export const LIMIT_WORDS = { step: 20, page: 25 } as const;
// The label that marks a line as the page's own explanation: no part of the sentence's word count.
export const EXAMPLE_LABEL = 'Example (explanation, not part of the plan):';
export const FIRST_WORDS = 6;
export const EXIT = { pass: 0, fail: 1 } as const;
export const MESSAGE = {
    pass: 'PASS',
    usage: 'usage: check-plan-page.js <page.html> <plan.md>',
    script: 'offline: the page holds a <script> tag',
} as const;

export const TASK_HEADING = /^### Task ([1-9]\d*) - (.+)$/;
export const FENCE = /^(`{3,}|~{3,})(.*)$/;
export const SECTION_HEADING = /^#{1,3} /;
export const ACCEPTANCE_LINE = /^\s*-\s*acceptance:\s*(.*)$/;
// A line that continues the line above: it is indented and holds text, and its first word is no '- ' item mark.
export const CONTINUATION_LINE = /^[ \t]+(?![-*+]\s)\S/;
export const ESTIMATE_LINE = /^\s*-\s*estimate:\s*(\d+)\s*m\b/i;

export const TAG_PATTERN = /<!--[\s\S]*?-->|<![^>]*>|<(\/?)([a-zA-Z][\w:-]*)((?:"[^"]*"|'[^']*'|[^>"'])*)>/g;
export const ATTRIBUTE_PATTERN = /([^\s=/"'<>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
export const ENTITY_PATTERN = /&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi;
export const NAMED_ENTITIES: Readonly<Record<string, string>> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
// A web URL starts with http:, https: or '//' (a URL with no protocol takes the protocol of the page).
export const SRCSET_URL = /(?:^|[\s,])((?:https?:)?\/\/[^\s,]+|https?:[^\s,]+)/gi;
export const WEB_URL = /^(?:https?:|\/\/)/i;
export const CSS_URL = /url\(\s*['"]?((?:https?:)?\/\/[^'")\s]+|https?:[^'")\s]+)|@import\s+(?:url\(\s*)?['"]?((?:https?:)?\/\/[^'")\s;]+|https?:[^'")\s;]+)/gi;
export const EVENT_ATTRIBUTE = /^on[a-z]+$/;
export const SCRIPT_URL = /^javascript:/i;
// What a browser drops before it reads a URL: leading control characters and spaces, and tabs and line breaks inside.
export const URL_LEADING_JUNK = /^[\u0000-\u0020]+/;
export const URL_INNER_JUNK = /[\t\n\r]/g;
export const SENTENCE_BREAK = /(?<=[.!?])\s+/;
export const WORD_MARK = /[\p{L}\p{N}]/u;
