// What a saved text loses, one rule per place. A saved chat turn: a line that holds a credential word is not saved at all, and
// the shapes with no name go. Everything else the engine prints or keeps: the shapes only. Every value here is made up.
import test from 'node:test';
import assert from 'node:assert';
import { masked, maskedAnswer, maskedTurn } from '../stack/hooks/history-mask.mts';

const V = `zq9${'Vx'.repeat(3)}7m`;   // the made-up value no row may keep
const W = 'correct horse';
const long = (prefix: string, length = 30): string => `${prefix}${'aB3d'.repeat(20).slice(0, length)}`;
const LINE = '[a line about a credential, not saved]';

const gone = (title: string, text: string, value = V): void => {
  test(`a turn: ${title}`, () => { assert.ok(!maskedTurn(text).includes(value), maskedTurn(text)); });
};

for (const word of ['password', 'passwd', 'passphrase', 'passcode', 'pwd', 'pw', 'secret', 'token', 'credential', 'credentials', 'bearer',
  'authorization', 'cookie', 'api key', 'access key', 'private key', 'secret key', 'signing key', 'encryption key', 'cred', 'creds', 'DSN', 'requirepass',
  'account key', 'app key', 'connection string', 'connection_strings', 'pin-code', 'pincode']) {
  gone(`the word '${word}'`, `the ${word} for it, ${W} ${V}, ok`);
}
for (const name of ['DB_PASSWORD', 'userPwd', 'AccessKeyId', 'APIKEY', 'client-secret', 'auth.token', 'PIN_CODE', 'PGPASSWORD', 'DBPASSWD', 'mysecret', 'authtoken',
  'AccountKey', 'appKey', 'connectionString']) gone(`a part of '${name}'`, `${name} ${V}`);
// 'pass' and 'pin' are ordinary words: they drop a line only where a value follows.
for (const text of [`DBPASS=${V}`, `SSHPASS=${V}`, `MYSQLPASS=${V}`, `pass: ${V}`, `**pass**: ${V}`, `pin = ${V}`, `pins: ${V}`, `the pass ${V}`]) gone(`'${text}'`, text);
for (const tool of ['docker login -u bob -p ', 'podman login ghcr.invalid -u bob -p=', 'helm registry login x.invalid -u bob -p ', 'oras login -p', 'crane auth login x -u b -p ']) gone(`${tool}`, `${tool}${V}`);
gone('an env row', `export API_TOKEN="${V}"`);
gone('a JSON row', `{"user":"a","password":"${V}"}`);
gone('a YAML row', `  client_secret: '${V}'`);
for (const end of [':', ' =', ' is', ' are', ':**', ': |', ':`', '": {']) gone(`the next line, after a line that ends in '${end}'`, `the password${end}\n${V}`);
gone('the next line past an empty one', `Password:\n\n${V}`);
gone('a fenced block under the line', `the token is:\n\`\`\`\n${V}\n${V}\n\`\`\``);
gone('a backslash carries the value on', `TOKEN=abc\\\n${V}`);
gone('a table column', `| user | password |\n|---|---|\n| bob | ${V} |`);
gone('a CSV under its header', `host,user,password\nh1,bob,${V}\nh2,ann,${V}`);
gone('a semicolon CSV', `user;token\nbob;${V}`);
gone('in Cyrillic', `\u043f\u0430\u0440\u043e\u043b\u044c ${W} ${V}`);
gone('a zero-width character inside the word', `pass\u200bword ${V}`);
gone('a key block', `-----BEGIN RSA ${'PRIVATE'} KEY-----\n${V}\n-----END RSA ${'PRIVATE'} KEY-----`);
gone('a URL with user info and an @ inside the password', `redis://bob:ab@${V}@db.internal:6379/0`);
gone('a URL with a user alone', `https://${V}@host.invalid/x`);
gone('a Slack webhook', `see https://hooks.slack.com/services/T000/B000/${V}`);
gone('a Discord webhook', `https://discord.com/api/webhooks/1234/${V}?wait=true`);
gone('a Teams webhook', `https://acme.webhook.office.com/webhookb2/${V}/IncomingWebhook/x`);
gone('an old Teams webhook', `https://outlook.office.com/webhook/${V}@x/IncomingWebhook/y`);
for (const flag of ['-u bob:', '-ubob:', '-su bob:', '-u=bob:', '--user bob:', '--user=bob:', '-u "bob:', "--proxy-user 'bob:"]) gone(`curl ${flag}`, `curl ${flag}${V} https://x.invalid`);
gone('sshpass -p', `sshpass -p ${V} ssh bob@host`);
gone('sshpass -p joined and quoted', `sshpass -v -p'${W} ${V}' ssh host`);
gone('a mysql password flag', `mysql -u root -p${V} db`);
gone('a secret query value', `https://x.invalid/a?access_token=${V}&b=1`);
for (const prefix of ['github_pat_', 'sk-proj-', 'AIza', 'sk_live_', 'npm_', 'ghp_']) gone(`a ${prefix} value`, `use ${long(prefix)} here`, long(prefix));
gone('a long random run', `it is ${long('', 40)} ok`, long('', 40));
gone('a card number', 'card 4111 1111 1111 1111 exp', '1111 1111');
gone('a mail address', 'write to jane.doe@corp.io today', 'jane.doe');
gone('a phone number', 'call +380 67 123 45 67 today', '123 45');
gone('an IBAN', 'pay to UA21 3223 1300 0002 6007 2335 6600 1', '6007 2335');

test('a turn: the line stands for itself, its neighbours stay, and a second pass changes nothing', () => {
  const once = maskedTurn(`before\nmy password ${V}\nafter`);
  assert.strictEqual(once, `before\n${LINE}\nafter`);
  assert.strictEqual(maskedTurn(once), once);
});

test('a turn: ordinary text stays as it is', () => {
  for (const text of [
    'The broker is the queue.', 'The primary key is a UUID v7.', 'the keyboard and the monkey', 'the tokenizer passes', 'Commit 4111111 at 2026-12-27 10:15.',
    'See stack/hooks/history-base.mts:54.', 'sha 2e4f8a9c1b3d5f7a9c1b3d5f7a9c1b3d5f7a9c1b', 'session 01234567-89ab-4cde-8f01-23456789abcd',
    'All tests pass and lint is clean.', 'tests 3550, pass 3547, fail 2', 'pin the version to 4.2', 'docker run -p 8080:80 login',
  ]) assert.strictEqual(maskedTurn(text), text);
});

// ---- everything else: the shapes only
test('a ruling, a Resume: line, a label and a doc keep their words', () => {
  for (const text of [
    'Which primary key type do we use? -> UUID v7', 'token budget -> 900 characters', 'refresh tokens? -> Yes, in Redis 7', 'Resume: token refresh: wire the cache',
    'fix(auth): password reset form', `the password ${W}`, 'ask jane.doe@corp.io, card 4111 1111 1111 1111',
  ]) assert.strictEqual(masked(text), text);
});
test('a decimal fraction is kept, and a card after a full stop and a space goes', () => {
  for (const text of ['the ratio is 0.4111111111111111', 'mean 12.5105105105105100']) assert.strictEqual(maskedTurn(text), text);
  for (const card of ['4111111111111111', '5555555555554444', '378282246310005']) {
    for (const text of [`card ${card}`, `No. ${card}`, `Done. ${card} next`]) assert.ok(!maskedTurn(text).includes(card), maskedTurn(text));
  }
});
test('a card after a number and a point goes, unless one plain number and a bare run read as a fraction', () => {
  for (const [text, value] of [['7.4539 1488 0343 6467', '1488 0343'], ['acct7.4539148803436467', '4539148803436467'], ['12.50.4539148803436467', '4539148803436467']] as const) assert.ok(!maskedTurn(text).includes(value), maskedTurn(text));
});
test('everywhere: token shapes, URL user info, webhooks and key blocks go', () => {
  for (const [text, value] of [
    [`Resume: paste ${long('ghp_')}`, long('ghp_')], [`postgres://app:${V}@db/x`, V], [`https://hooks.slack.com/services/T0/B0/${V}`, V],
    [`-----BEGIN ${'PRIVATE'} KEY-----\n${V}`, V], [`Bearer ${V}`, V], [`?api_key=${V}`, V], [`?next=/a?token=${V}`, V],
  ] as const) assert.ok(!masked(text).includes(value), masked(text));
});
test('a ruled answer that itself looks like a credential is not kept', () => {
  assert.strictEqual(maskedAnswer(V), '[redacted]');
  assert.strictEqual(maskedAnswer('hunter!22secret'), '[redacted]');
  for (const answer of ['UUID v7', '900 characters', 'Yes, in Redis 7', 'PostgreSQL', 'sha256', 'history-base.mts', 'v3.28.0', '2026-12-27', 'Answer10', 'Node22.18', 'Option2b', 'SHA256sum']) assert.strictEqual(maskedAnswer(answer), answer);
  for (const answer of ['react@19.1.0', 'typescript@6.1', 'node@22.18', '@angular/core@22', 'PostgreSQL16+pgvector', 'feat/T9+fix2', '~/code/app2', 'https://x.io/a?b=2']) assert.strictEqual(maskedAnswer(answer), answer);
  for (const answer of ['P@ssw0rd1', 'tr0ub4dor&3', 'hunter2!x']) assert.strictEqual(maskedAnswer(answer), '[redacted]', answer);
});
test('fifty saves add nothing to a masked webhook', () => {
  const once = masked(`https://hooks.slack.com/services/T0/B0/${V} and https://acme.webhook.office.com/webhookb2/${V}`);
  let text = once;
  for (let i = 0; i < 50; i++) text = maskedTurn(masked(text));
  assert.strictEqual(text, once);
});

test('no pattern grows faster than the text', () => {
  for (const text of ['?token'.repeat(17000), `?a=${'?token'.repeat(17000)}`, '&sig'.repeat(25000), 'a'.repeat(100000), '1 '.repeat(50000), ':'.repeat(100000),
    '.'.repeat(100000), '://a'.repeat(25000), 'eyJ-'.repeat(25000), '-u '.repeat(30000), '-----BEGIN X-----\n'.repeat(5000), 'mysql '.repeat(15000), `password${':'.repeat(100000)}x`]) {
    const start = performance.now();
    masked(text);
    maskedTurn(text);
    assert.ok(performance.now() - start < 2000, `${text.slice(0, 20)} ${Math.round(performance.now() - start)} ms`);
  }
});
