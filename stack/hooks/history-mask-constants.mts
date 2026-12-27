// history-mask-constants.mts - the shapes and names the history record masks by. Part of the history engine, copied beside
// history-command.mts (HOOK_ENGINES). An engine and the prelude each stand alone in a project, so the shapes they share are
// copies held equal by meta/shared-rules.json.

export const REDACTED = '[redacted]';

// pinned copy of guard-secret-value.js SECRET_SHAPE, no g flag (shared-rules: credential-literal-shapes)
export const SECRET_SHAPE = /\b(sntryu_[0-9a-f]{16,}|ctx7sk-[0-9a-f-]{16,}|ghp_[A-Za-z0-9]{20,}|gho_[A-Za-z0-9]{20,}|glpat-[0-9A-Za-z_-]{20,}|sk-ant-[A-Za-z0-9_-]{20,}|xox[baprs]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16}|eyJ(?<!\beyJ[A-Za-z0-9_-]*?eyJ)[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})/;
// pinned copies of hook-prelude-host.mts's URL, query and PEM shapes (shared-rules: parked-act-mask-*)
export const URL_USERINFO_RE = /(:\/\/[^\s\/:@'"]+:)[^\s\/@'"]+@/g;
export const SECRET_QUERY_RE = /([?&](?:[\w.-]*(?:token|secret|password|passwd|api[_-]?key|apikey|signature|auth)[\w.-]*|key|sig|pwd)=)[^&\s'"]+/gi;
export const PEM_BLOCK_RE = /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----[\s\S]*?(?:-----END (?:[A-Z0-9]+ )*PRIVATE KEY-----|$)/g;

// The record takes more than the guards' shapes: it holds whole chats. Any PEM block goes, a key's or not.
export const ANY_PEM_RE = /-----BEGIN [A-Z0-9 ]{1,40}-----[\s\S]*?(?:-----END [A-Z0-9 ]{1,40}-----|$)/g;
export const TOKEN_PREFIX_RE = /\b(?:github_pat_|gh[pousr]_|glpat-|sk-(?:proj-|ant-|svcacct-)?|[sprk]k_(?:live|test)_|whsec_|npm_|hf_|xapp-|pypi-|dop_v1_|shpat_|AIza|ya29\.)[A-Za-z0-9_-]{16,}|\b(?:AKIA|ASIA)[0-9A-Z]{16}|\bSG\.[\w-]{16,}\.[\w-]{16,}|\b\d{8,10}:[A-Za-z0-9_-]{35}/g;
export const BEARER_RE = /\b(bearer|basic)([ \t]+)(?=[A-Za-z0-9._~+\/=-]*\d)[A-Za-z0-9._~+\/=-]{6,}/gi;
// A long run with both cases and a digit, and no word of 8 small letters in it: a key with no known prefix.
export const RANDOM_RUN_RE = /[A-Za-z0-9+\/=_-]{24,}/g;
export const RANDOM_NEEDS = [/[A-Z]/, /[a-z]/, /\d/];
export const WORD_IN_RUN_RE = /[a-z]{8}/;

// A password a command line carries with no name beside it, and a URL's that has no user: the part to keep, then the value.
export const CARRIED_RES = [
  /(:\/\/:)[^\s\/@'"]+(?=@)/g,
  /(\s(?:-u|--user)[ =]["']?[^\s:"']{1,64}:)[^\s"']+/g,
  /(\bmysql\w{0,20}\b[^\n]{0,200}?\s-p)(?![\s-])[^\s"']+/g,
];
export const DOTTED_CARD_RE = /(?<![\d.])\d{4}(?:\.\d{4}){3}(?![\d.])/g;

export const EMAIL_RE = /[\p{L}\p{N}._%+-]{1,64}@(?:[\p{L}\p{N}-]{1,63}\.){1,8}\p{L}{2,24}/gu;
export const PHONE_RES = [
  /(?<![\w+])\+\d(?:[ ().-]{0,2}\d){8,14}(?!\d)/g,
  /(?<![\w.+-])\(?0\d{2}\)?[ .-]?\d{3}[ .-]?\d{2}[ .-]?\d{2}(?![\w-])/g,
  /(?<![\w.-])\(?\d{3}\)?[ .-]\d{3}-\d{4}(?![\w-])/g,
  /(?<![\w.+-])380\d{9}(?!\w)/g,
];
export const IBAN_RES = [
  /(?<![A-Za-z0-9])[A-Z]{2}\d{2}[A-Z0-9]{11,30}(?![A-Za-z0-9])/g,
  /(?<![A-Za-z0-9])[A-Z]{2}\d{2}(?: [A-Z0-9]{4}){2,7}(?: [A-Z0-9]{1,3})?(?![A-Za-z0-9])/g,
];
// Format and control characters that hide inside a name or a value; \n, \r and \t stay.
export const INVISIBLE_RE = /[\p{Cf}\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u034F\u115F\u1160\u3164\uFE00-\uFE0F\uFFA0]/gu;

// An identifier, its parts (snake, kebab, dotted, camel) and the parts that name a credential.
export const IDENTIFIER_RE = /[A-Za-z][A-Za-z0-9_.-]*/g;
export const IDENTIFIER_SPLIT_RE = /[_.-]|(?<=[a-z0-9])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z])/;
export const NAME_PART_RE = /^(?:keys?|pwd|creds|dsn|authorization|cookie)$|(?:password|passwords|passwd|passphrase|secrets?|tokens?|credentials?|apikeys?|accesskey|secretkey|privatekey|pwd)$/i;
export const BARE_KEY_RE = /^keys?$/i;
export const PHRASE_RE = /\b(?:connection[ _.-]?strings?|(?:api|access|secret|private)[ _-]keys?)/gi;
// The same words in Ukrainian and Russian, any ending: password, token, secret, key, credentials, connection string, pin.
export const CYRILLIC_NAME_RE = /(?<!\p{L})(?:\u043f\u0430\u0440\u043e\u043b|\u0442\u043e\u043a\u0435\u043d|\u0441\u0435\u043a\u0440\u0435\u0442|\u043a\u043b\u044e\u0447(?!\u043e\u0432)|\u043e\u0431\u043b\u0456\u043a\u043e\u0432\u0456 \u0434\u0430\u043d\u0456|\u0443\u0447\u0435\u0442\u043d\u044b\u0435 \u0434\u0430\u043d\u043d\u044b\u0435|\u0443\u0447\u0451\u0442\u043d\u044b\u0435 \u0434\u0430\u043d\u043d\u044b\u0435|\u0440\u044f\u0434\u043e\u043a \u043f\u0456\u0434\u043a\u043b\u044e\u0447\u0435\u043d\u043d\u044f|\u0441\u0442\u0440\u043e\u043a[\u0430\u0438] \u043f\u043e\u0434\u043a\u043b\u044e\u0447\u0435\u043d\u0438\u044f|\u043f\u0456\u043d-\u043a\u043e\u0434|\u043f\u0438\u043d-\u043a\u043e\u0434)\p{L}*/giu;

// What follows a name before its value (sticky): a separator, or a few words and then one.
export const SEPARATOR_RE = /["'`\])*?]*[ \t]*(?::=|=>|->|==|=|:|\uFF1A)/y;
export const WORDS_SEPARATOR_RE = /[^:=|.;!?()\n]{0,40}(?::=|=>|=|:|\uFF1A|[ \t][\u2013\u2014](?=[ \t]))/y;
// A password or a passphrase said with 'is' goes whatever its value looks like.
export const PASS_PART_RE = /(?:password|passwords|passwd|passphrase)$/i;
export const PASS_IS_RE = /[ \t]+(?:is|was)(?=[ \t]+\S)/y;
// No separator: 'is', or a space, before a word that holds a letter and a digit.
export const BARE_VALUE_RE = /(?:[ \t]+(?:is|was|are))?(?=[ \t]+["'`(]?(?=\S{0,80}\d)(?=\S{0,80}[A-Za-z])\S{6})/y;
export const FLAG_RE = /(?<![\w-])--?[A-Za-z0-9-]{0,40}(?:password|passwd|token|secret|key|pwd)[A-Za-z0-9-]{0,40}(?=[ \t=])/i;
// A rest of a line that holds no value yet: the value is on the lines under it.
export const NO_VALUE_RE = /^(?:\\|[\s"'`|>[{(+-])*$/;
export const FENCE_LINE_RE = /^\s*(?:`{3}|~{3})/;
export const LIST_ITEM_RE = /^\s*(?:[-*]|\d+\.)[ \t]/;
export const TABLE_ROW_RE = /^\s*\|/;
// The line under a table's header, with or without the outer pipes.
export const TABLE_RULE_RE = /^\s*(?:\|[ \t]*:?-{2,}|:?-{2,}:?[ \t]*\|)/;
