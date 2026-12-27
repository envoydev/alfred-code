// A whole chat passes through the record's mask: a value that could be a credential is not saved, nor a card, an address or a
// phone number. Every value here is made up.
import test from 'node:test';
import assert from 'node:assert';
import { masked, scrubLines } from '../stack/hooks/history-base.mts';

const V = `zq9${'Vx'.repeat(3)}7m`;   // the made-up value no row may keep
const long = (prefix: string, length = 30): string => `${prefix}${'aB3d'.repeat(20).slice(0, length)}`;

const gone = (title: string, text: string, value = V): void => {
  test(title, () => { assert.ok(!masked(text).includes(value), masked(text)); assert.match(masked(text), /\[redacted\]/); });
};

gone('password: with the rest of its line', `password: ${V} and then ${V}`);
gone('a pasted env line', `DB_PASSWORD=${V}`);
gone('a name with key in it, camel case', `AccessKeyId = ${V}`);
gone('a joined name', `APIKEY=${V}`);
gone('a connection string', `Connection string: Server=db;Uid=a;Pwd=${V}`);
gone('several words to the passphrase', `the passphrase: horse battery ${V}`);
gone('quoted', `"client_secret": "${V}",`);
gone('in JSON on one line', `{"user":"a","token":"${V}"}`);
gone('the value on the next line', `password:\n  ${V}`);
gone('in a table row', `| password | ${V} |`);
gone('under a table column', `| user | password |\n|---|---|\n| bob | ${V} |`);
gone('a command flag', `run it with --password ${V} now`);
gone('an XML element', `<Password>${V}</Password>`);
gone('password is', `the password is ${V}`);
gone('in Cyrillic', `пароль: ${V}`);
gone('in Cyrillic, with an ending', `токен доступу = ${V}`);
gone('a Cyrillic connection string', `рядок підключення: Server=x;Pwd=${V}`);
gone('a zero-width character inside the name and the value', `pass\u200bword: ${V.slice(0, 4)}\u200c${V.slice(4)}`);
gone('a bearer header', `Authorization: Bearer ${V}`);
gone('a bearer value alone', `curl -H 'x: Bearer ${V}'`);
gone('a user in a URL', `postgres://app:${V}@db.internal/x`);
gone('a secret query value', `https://x.invalid/a?access_token=${V}&b=1`);

for (const prefix of ['github_pat_', 'sk-proj-', 'AIza', 'sk_live_', 'npm_', 'ghp_']) {
  gone(`a ${prefix} token`, `use ${long(prefix)} here`, long(prefix));
}
gone('a long random token with no prefix', `it is ${long('', 40)} ok`, long('', 40));

const KEY = 'PRIVATE KEY';
gone('a PEM block', `-----BEGIN RSA ${KEY}-----\n${V}\n${V}\n-----END RSA ${KEY}-----\nafter`);
test('a PEM block cut by the record\'s length goes too: masked first, cut after', () => {
  const kept = scrubLines(`see\n-----BEGIN ${KEY}-----\n${`${V}\n`.repeat(200)}`, 60);
  assert.ok(!kept.includes(V), kept);
  assert.match(kept, /^see\n\[redacted\]$/);
});

gone('a card number', 'card 4111 1111 1111 1111 exp', '1111 1111');
gone('a mail address', 'write to jane.doe@corp.io today', 'jane.doe');
gone('a phone number', 'call +380 67 123 45 67 today', '123 45');
gone('a local phone number', 'call (067) 123-45-67 today', '123-45');
gone('an IBAN', 'pay to UA21 3223 1300 0002 6007 2335 6600 1', '6007 2335');

test('ordinary text stays as it is', () => {
  for (const text of [
    'The broker is the queue.', 'Commit 4111111 at 2026-12-27 10:15, 12.5 MB of 0.1234567890123456.', 'See stack/hooks/history-base.mts:54 and tests/audit-2026-10-30-tier4.test.mts.',
    'keyboard: the layout; monkey: none; a tokenizer: fine', 'sha 2e4f8a9c1b3d5f7a9c1b3d5f7a9c1b3d5f7a9c1b', 'npm i pkg@1.2.3 and @types/node', 'Basic understanding of bearer tokens', 'session 01234567-89ab-4cde-8f01-23456789abcd',
  ]) assert.strictEqual(masked(text), text);
});

test('a long run of one character takes no quadratic time', () => {
  const start = performance.now();
  masked(`${'a'.repeat(200000)} ${'1 '.repeat(100000)} ${':'.repeat(100000)} ${'.'.repeat(100000)}`);
  assert.ok(performance.now() - start < 3000, String(performance.now() - start));
});

gone('password is, a word with no digit', `my password is ${'correct'}horse`, 'correcthorse');
gone('a table with no outer pipes', `svc | token\n--- | ---\na | ${V}`);
gone('a URL with a password and no user', `redis://:${V}@h:6379`);
gone('curl -u', `curl -u bob:${V} http://x.invalid`);
gone('a mysql password flag', `mysql -u root -p${V} db`);
gone('a card with dots', 'card 4111.1111.1111.1111', '1111.1111');
gone('a Ukrainian phone with no plus', 'tel 380671234567', '380671234567');
