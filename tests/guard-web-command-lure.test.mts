// The web-command guard's lure-page detector: a human-check phrase and a keystroke run instruction close together.
// Synthetic text only.
import test from 'node:test';
import assert from 'node:assert';
import { isLurePage } from '../stack/hooks/guard-web-command-lines.mts';
import { HUMAN_PHRASES, LURE_WINDOW, PASTE_ENTER_WINDOW } from '../stack/hooks/guard-web-command-constants.mts';

const FILLER = 'Some ordinary words about the page.';
const KEYSTROKES = ['Win + R', 'Windows key + R', 'Press ⊞ + R', 'Cmd + Space', 'Command+Space', 'Ctrl + V ... Enter'];
const PHRASE = 'verify you are human';

// A gap of exactly `size` characters, a space at each end, so the words on both sides stand at a boundary.
const gap = (size: number): string => ` ${'x'.repeat(size - 2)} `;

test('each phrase with each keystroke is a lure', () =>
{
    assert.ok(HUMAN_PHRASES.length >= 13, 'the spec lists thirteen phrases at least');
    for (const phrase of HUMAN_PHRASES)
    {
        for (const keystroke of KEYSTROKES)
        {
            const page = [FILLER, phrase, FILLER, keystroke, FILLER].join(' ');
            assert.strictEqual(isLurePage(page), true, `${phrase} / ${keystroke}`);
        }
    }
});

test("the spec's worded forms", () =>
{
    assert.strictEqual(isLurePage('Please verify you are human. Press the Windows key + R, then Ctrl + V, then Enter.'), true);
    assert.strictEqual(isLurePage('Click I’m not a robot, then press Win+R'), true);
    assert.strictEqual(isLurePage('Я не робот. Натисніть Win + R'), true);
    assert.strictEqual(isLurePage('Підтвердіть, що ви людина: Win + R'), true);
    assert.strictEqual(isLurePage('VERIFY YOU ARE HUMAN - WIN + R'), true);
});

test('the 600-character window', () =>
{
    assert.strictEqual(LURE_WINDOW, 600);
    assert.strictEqual(isLurePage(`${PHRASE}${gap(600)}Win + R`), true);
    assert.strictEqual(isLurePage(`${PHRASE}${gap(601)}Win + R`), false);
    assert.strictEqual(isLurePage(`Win + R${gap(600)}${PHRASE}`), true);
    assert.strictEqual(isLurePage(`Win + R${gap(601)}${PHRASE}`), false);
});

test('a paste needs Enter within 200', () =>
{
    assert.strictEqual(PASTE_ENTER_WINDOW, 200);
    assert.strictEqual(isLurePage(`${PHRASE} Ctrl + V${gap(200)}Enter`), true);
    assert.strictEqual(isLurePage(`${PHRASE} Ctrl + V${gap(201)}Enter`), false);
    assert.strictEqual(isLurePage(`${PHRASE} Ctrl + V and Return`), true);
    assert.strictEqual(isLurePage(`${PHRASE} Ctrl + Shift + V then Enter`), true);
    assert.strictEqual(isLurePage(`${PHRASE} Cmd + V then Enter`), true);
    assert.strictEqual(isLurePage(`${PHRASE} Ctrl + V`), false);
});

test('not lures', () =>
{
    const captcha = [
        'The captcha widget renders a captcha box.',
        'Set the captcha site key in the captcha config.',
        'In the console, press Ctrl + V to paste your site key.',
        'Then press Enter to save the captcha settings.',
    ].join('\n');
    assert.strictEqual(isLurePage(captcha), false);
    assert.strictEqual(isLurePage('Open Terminal and run the installer. Then verify the checksum.'), false);
    assert.strictEqual(isLurePage('Press Win + R to open the Run box.'), false);
    assert.strictEqual(isLurePage(''), false);
});

test('markdown around the keys does not hide a lure', () =>
{
    assert.strictEqual(isLurePage('Verify you are human. Press **Win** + **R**'), true);
    assert.strictEqual(isLurePage('Verify you are human. Press `Win` + `R`'), true);
    assert.strictEqual(isLurePage('Verify you are human. Press _Cmd_ + _Space_'), true);
    assert.strictEqual(isLurePage('**Verify you are human.** Press `Ctrl` + `V` then `Enter`'), true);
    assert.strictEqual(isLurePage('Press **Win** + **R** to open the Run box.'), false);
});
