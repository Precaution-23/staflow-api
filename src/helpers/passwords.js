const { words } = require("./commonPasswords.json");

// What a password must be. staflow-web has the same rules in
// src/utils/passwordRules.ts (for the live checklist): change both.

const COMMON = new Set(words);
const MIN = 8;
const MAX = 200;

// Leet-speak back to letters: p@ssw0rd → password
const LEET = { "@": "a", 4: "a", 8: "b", 3: "e", 6: "g", 1: "i", "!": "i", 0: "o", $: "s", 5: "s", 7: "t", 2: "z" };

// The word a password is built on: trimmed of the digits and symbols
// people tack on, leet-speak undone. "P@ssw0rd2024!" → "password"
function core(password) {
  const trimmed = `${password}`.toLowerCase().replace(/^[^a-z]+|[^a-z]+$/g, "");
  return [...trimmed].map((c) => LEET[c] ?? c).join("").replace(/[^a-z]/g, "");
}

// 1234, 9876, 0000, 1111…
function hasRun(digits) {
  for (let i = 0; i + 3 < digits.length; i += 1) {
    const d = [...digits.slice(i, i + 4)].map(Number);
    const step = d[1] - d[0];
    if ([-1, 0, 1].includes(step) && d[2] - d[1] === step && d[3] - d[2] === step) return true;
  }
  return false;
}

const isCommon = (password) => {
  const c = core(password);
  if (COMMON.has(c)) return true;
  // A word from the list with one letter repeated or doubled up: passwordd, qwertyqwerty
  if (c.length % 2 === 0 && COMMON.has(c.slice(0, c.length / 2)) && c.slice(0, c.length / 2) === c.slice(c.length / 2)) return true;
  // Mostly numbers in an obvious run around a letter or two: Ab1234567!
  return c.length <= 2 && hasRun(`${password}`.replace(/\D/g, ""));
};

// Words from their name, email and company that shouldn't be in it
const IGNORE = new Set(["ltd", "limited", "company", "group", "the", "and", "inc", "llc", "plc", "gh", "ghana"]);
function personalWords({ email, names = [] } = {}) {
  const local = `${email ?? ""}`.split("@")[0];
  return [...names, local]
    .flatMap((n) => `${n ?? ""}`.toLowerCase().split(/[^a-z]+/))
    .filter((w) => w.length >= 3 && !IGNORE.has(w));
}

// Each rule the checklist shows, in order
const RULES = [
  { key: "length", label: `At least ${MIN} characters`, need: `at least ${MIN} characters`, test: (p) => p.length >= MIN },
  { key: "upper", label: "An uppercase letter", need: "an uppercase letter", test: (p) => /\p{Lu}/u.test(p) },
  { key: "number", label: "A number", need: "a number", test: (p) => /\d/.test(p) },
  { key: "symbol", label: "A symbol, like ! # or @", need: "a symbol", test: (p) => /[^\p{L}\p{N}\s]/u.test(p) },
];

/**
 * What's wrong with a new password: [] when it's fine, otherwise one
 * { field, message } (the first problem). context: { email, names }
 * where names are the person's names and their company's.
 */
function passwordErrors(password, { email, names = [], field = "password" } = {}) {
  const p = `${password ?? ""}`;
  const fail = (message) => [{ field, message }];
  if (p.length > MAX) return fail("That password is too long");
  const missing = RULES.filter((r) => !r.test(p));
  if (missing.length) {
    const list = missing.map((r) => r.need);
    return fail(`Your password needs ${list.length > 1 ? `${list.slice(0, -1).join(", ")} and ${list.at(-1)}` : list[0]}`);
  }
  if (email && p.toLowerCase().includes(`${email}`.toLowerCase())) return fail("Your password can't contain your email");
  if (isCommon(p)) return fail("That password is too common. Pick something people wouldn't guess.");
  const lowered = [...p.toLowerCase()].map((c) => LEET[c] ?? c).join("");
  const word = personalWords({ email, names }).find((w) => lowered.includes(w));
  if (word) return fail("Your password can't contain your name, email or company name");
  return [];
}

module.exports = { MIN, MAX, RULES, passwordErrors, isCommon, core };
