// audit-redirects.mts - validate's audit calls that send their table to a file: which files they name, and the void line that points at them.
// Pure: a command and its result in, words out.
import { AUDIT_RE, NO_OUTPUT, NULL_DEVICE, ROW_WORDS, STDERR_ONLY, STDOUT_TO_FILE, TARGET_RE } from './constants.mts';

export const redirectsStdout = (cmd: string) => STDOUT_TO_FILE.test(cmd.replace(STDERR_ONLY, ' '));
const targetsOf = (cmd: string) => [...cmd.replace(STDERR_ONLY, ' ').matchAll(TARGET_RE)]
  .map((m) => ({ file: m[1] ?? m[2] ?? m[3] ?? m[4] ?? m[5] ?? m[6] ?? '', tee: m[4] !== undefined || m[5] !== undefined || m[6] !== undefined }))
  .filter((t) => t.file && !NULL_DEVICE.test(t.file));
export const filesNamed = (cmd: string): string[] => targetsOf(cmd).map((t) => t.file);
// The files a REDIRECTED validate audit call sent its tables to, [] where the call prints them: no stdout file, a target that
// cannot be read, or a `tee` that printed its table (its result then holds it) - the verdict stays as it was.
export const auditFiles = (cmd: string, result: string): string[] => {
  if (!AUDIT_RE.test(cmd) || !redirectsStdout(cmd)) return [];
  const ts = targetsOf(cmd);
  return ts.length && !(ts.every((t) => t.tee) && !NO_OUTPUT.test(result.trim())) ? ts.map((t) => t.file) : [];
};

const rowWords = (cmd: string) => {
  const hit = ROW_WORDS.filter((w) => w.flag.test(cmd));
  return (hit.length ? hit : ROW_WORDS).map((w) => `${w.prefixes.map((p) => `\`${p}\``).join(' and ')} rows as \`${w.word}: <row>\``).join(', ');
};
// The void line for a redirected audit: its result holds no table, so the line names the files the rows are in and the word each
// kind of row takes in the paste.
export const fileVoidLine = (marker: string, name: string, files: string[], silent: boolean, cmd: string) =>
  `${marker}: the ${name} ran but its ${files.length > 1 ? 'tables went to' : 'table went to'} ${files.join(', ')}, not into your message - ` +
  (silent ? 'your message held no text at all, only thinking, which is never on screen - ' : '') +
  `the user answered without the rows on screen - this answer is void; send ONE message as reply text before the ask - ` +
  `the step banner, then each row of ${files.length > 1 ? 'those files' : files.join('')} in a fenced block with its state word in capitals ` +
  `in front: ${rowWords(cmd)} (leave a \`no-evidence:\` row as it is), then this same ask. Do not re-run the audit.`;
