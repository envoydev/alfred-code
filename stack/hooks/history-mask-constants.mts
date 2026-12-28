// history-mask-constants.mts - the shapes and words the history record masks by. Part of the history engine, copied beside
// history-command.mts (HOOK_ENGINES). The engine and the prelude each stand alone in a project, so a shape they share is a copy
// held equal by meta/shared-rules.json.

export const REDACTED = '[redacted]';
// What stands where a chat turn held a line about a credential.
export const DROPPED_LINE = '[a line about a credential, not saved]';

// ---- the shapes: masked everywhere the engine saves or prints
// pinned copy of guard-secret-value.js SECRET_SHAPE, no g flag (shared-rules: credential-literal-shapes)
export const SECRET_SHAPE = /\b(sntryu_[0-9a-f]{16,}|ctx7sk-[0-9a-f-]{16,}|ghp_[A-Za-z0-9]{20,}|gho_[A-Za-z0-9]{20,}|glpat-[0-9A-Za-z_-]{20,}|sk-ant-[A-Za-z0-9_-]{20,}|xox[baprs]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16}|eyJ(?<!\beyJ[A-Za-z0-9_-]*?eyJ)[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})/;
export const TOKEN_PREFIX_RE = /\b(?:github_pat_|gh[pousr]_|glpat-|sk-(?:proj-|ant-|svcacct-)?|[sprk]k_(?:live|test)_|whsec_|npm_|hf_|xapp-|pypi-|dop_v1_|shpat_|AIza|ya29\.)[A-Za-z0-9_-]{16,}|\b(?:AKIA|ASIA)[0-9A-Z]{16}|\bSG\.[\w-]{16,}\.[\w-]{16,}|\b\d{8,10}:[A-Za-z0-9_-]{35}/g;
export const BEARER_RE = /\b(bearer|basic)([ \t]+)(?=[A-Za-z0-9._~+\/=-]*\d)[A-Za-z0-9._~+\/=-]{6,}/gi;
// A long run with both cases and a digit, and no word of 8 small letters in it: a key with no known prefix.
export const RANDOM_RUN_RE = /[A-Za-z0-9+\/=_-]{24,}/g;
export const RANDOM_NEEDS = [/[A-Z]/, /[a-z]/, /\d/];
export const WORD_IN_RUN_RE = /[a-z]{8}/;
// Any PEM block, a key's or not, cut short or whole.
export const PEM_RE = /-----BEGIN [A-Z0-9 ]{1,40}-----[\s\S]*?(?:-----END [A-Z0-9 ]{1,40}-----|$)/g;
// The user info of a URL, an '@' inside the password included.
export const USERINFO_RE = /(:\/\/)[^\s\/'"]{1,600}@/g;
// The whole path of a Slack, Discord or Teams webhook.
export const WEBHOOK_RE = /(https?:\/\/(?:hooks\.slack(?:-gov)?\.com|(?:(?:ptb|canary)\.)?discord(?:app)?\.com(?=\/api(?:\/v\d{1,2})?\/webhooks\/)|[\w.-]{0,100}webhook\.office\.com|outlook\.office(?:365)?\.com(?=\/webhook))\/)(?!\[redacted\])[^\s'"<>)\]]+/gi;
// pinned copy of hook-prelude-host.mts's (shared-rules: parked-act-mask-query). It grows faster than its input, so it judges one
// bounded parameter name at a time (QUERY_HEAD_RE finds them, QUERY_VALUE_RE takes the value).
export const SECRET_QUERY_RE = /([?&](?:[\w.-]*(?:token|secret|password|passwd|api[_-]?key|apikey|signature|auth)[\w.-]*|key|sig|pwd)=)[^&\s'"]+/gi;
export const QUERY_HEAD_RE = /[?&][^&\s'"=?]{1,100}=/g;
export const QUERY_VALUE_RE = /[^&\s'"]+/y;
// Format and control characters that hide inside a word or a value; \n, \r and \t stay.
export const INVISIBLE_RE = /[\p{Cf}\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u034F\u115F\u1160\u3164\uFE00-\uFE0F\uFFA0]/gu;

// ---- a chat turn: a line that holds a credential word is not saved
// A line's words, and the camel-case edges inside one.
export const WORD_SPLIT_RE = /[^\p{L}]+/u;
export const CAMEL_SPLIT_RE = /(?<=\p{Ll})(?=\p{Lu})|(?<=\p{Lu})(?=\p{Lu}\p{Ll})/u;
// The long ones also end a joined word (PGPASSWORD, mysecret); the short ones stand alone.
export const CREDENTIAL_WORD_RE = /^(?:pwds?|pw|creds?|dsn|requirepass|bearer|authorization|cookies?|(?:api|access|private|secret|signing|encryption|account|app)keys?)$|(?:passwords?|passwd|passphrases?|passcodes?|secrets?|tokens?|credentials?)$/;
export const KEY_WORD_RE = /^keys?$/;
export const KEY_OWNER_RE = /^(?:api|access|private|secret|signing|encryption|account|app)$/;
// Matched on the line itself. 'pass' and 'pin' are ordinary words, so they count only where a value follows ('DBPASS=',
// 'pin:', 'pass' and a word of letters and digits); then a pin code, a connection string, and the Ukrainian and Russian
// words with any ending: password, token, secret, key, credentials, connection string, pin.
export const PHRASE_WORD_RE = /(?<!\p{L})(?:(?:\p{L}{0,20}pass|pins?)["'`*]{0,3}[ \t]{0,3}[:=]|pass[ \t]+(?=\S{0,80}\d)(?=\S{0,80}\p{L})\S{6}|pin[_-]?code|connection[ _-]?strings?|\u043f\u0430\u0440\u043e\u043b|\u0442\u043e\u043a\u0435\u043d|\u0441\u0435\u043a\u0440\u0435\u0442|\u043a\u043b\u044e\u0447(?!\u043e\u0432)|\u043e\u0431\u043b\u0456\u043a\u043e\u0432\u0456 \u0434\u0430\u043d\u0456|\u0443\u0447\u0435\u0442\u043d\u044b\u0435 \u0434\u0430\u043d\u043d\u044b\u0435|\u0443\u0447\u0451\u0442\u043d\u044b\u0435 \u0434\u0430\u043d\u043d\u044b\u0435|\u0440\u044f\u0434\u043e\u043a \u043f\u0456\u0434\u043a\u043b\u044e\u0447\u0435\u043d\u043d\u044f|\u0441\u0442\u0440\u043e\u043a[\u0430\u0438] \u043f\u043e\u0434\u043a\u043b\u044e\u0447\u0435\u043d\u0438\u044f|\u043f\u0456\u043d-\u043a\u043e\u0434|\u043f\u0438\u043d-\u043a\u043e\u0434)/iu;
// A line that leaves its value to the next one: it ends in ':', '=', 'is' or 'are', markup after it allowed, or in a '\'.
export const CARRIES_ON_RE = /(?:[:=\uFF1A]|(?<![\p{L}\p{N}])(?:is|are))[\s*_`"'|>{[(+-]*$|\\[ \t\r]*$/iu;
export const FENCE_LINE_RE = /^\s*(?:`{3}|~{3})/;
// The line under a table's header, with or without the outer pipes, and a CSV header row.
export const TABLE_RULE_RE = /^\s*(?:\|[ \t]*:?-{2,}|:?-{2,}:?[ \t]*\|)/;
export const CSV_HEADER_RE = /^\s{0,8}"?[\w.-]{1,40}(?: [\w.-]{1,40}){0,3}"?(?:[,;\t] ?"?[\w .-]{0,40}"?){1,40}$/;

// ---- a chat turn: the shapes a line can carry with no such word
// A password on a command line: the part to keep, then the value.
export const CARRIED_RES = [
  /((?:^|\s)(?:-[A-Za-z]{0,6}[uU]|--(?:proxy-)?user)[ \t]{0,3}=?[ \t]{0,3})(?:"[^\s":]{0,64}:[^"\n]*"?|'[^\s':]{0,64}:[^'\n]*'?|[^\s:"'=]{0,64}:[^\s"']+)/g,
  /(\bsshpass\b(?:[ \t]+-[a-oq-zA-Z]+){0,4}[ \t]+-p[ \t]{0,3}=?)(?:"[^"\n]*"|'[^'\n]*'|[^\s"']+)/g,
  /(\bmysql\w{0,20}\b[^\n]{0,200}?\s-p)(?![\s-])[^\s"']+/g,
  /(\b(?:docker|podman|helm|oras|crane)\b[^\n]{0,100}?\slogin\b[^\n]{0,200}?\s-p[ \t=]{0,3})[^\s"']+/g,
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
// A ruled answer that is one value: no space, 8 or more, letters and digits, and a sign, or both cases with two runs of
// digits, one of them between letters ('Answer10', 'Node22.18' and 'SHA256sum' are names with a number). A name at a version
// ('react@19.1.0') is none.
export const ANSWER_VALUE_RE = /^(?!@?[\w./-]+@v?\d[\w.]*$)(?=\S{8,200}$)(?=.*\p{L})(?=.*\d)(?:(?=.*\p{Ll})(?=.*\p{Lu})(?=.*\p{L}\d{1,3}\p{Ll}.*\d|.*\d.*\p{L}\d{1,3}\p{L})|(?=.*[!@#$%^&*]))\S+$/u;
