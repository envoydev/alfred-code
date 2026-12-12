// TEST HELPER (not shipped): card numbers for the data-class guard's suites, so a case names a card by its prefix and
// the check digit the guard's Luhn test asks for is worked out here, once.

/**
 * Completes a card number with the one check digit that passes the Luhn test.
 * @param prefix - The digits before the check digit.
 * @returns The prefix with its check digit appended.
 * @throws Error when no digit completes it, which only a prefix that is not all digits causes.
 */
export function luhnComplete(prefix: string): string {
  for (let check = 0; check < 10; check++) {
    const digits = prefix + check;
    let sum = 0;
    for (let i = 0; i < digits.length; i++) {
      let d = Number(digits[digits.length - 1 - i]);
      if (i % 2 === 1) {
        d *= 2;
        if (d > 9) d -= 9;
      }
      sum += d;
    }
    if (sum % 10 === 0) return digits;
  }
  throw new Error('no check digit');
}
