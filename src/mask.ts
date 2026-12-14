import { INGEST_LIMITS } from "./core/limits";
import { isSecretName, isSecretValue } from "./core/secrets";

/** Stands in for a masked value. */
export const MASK = "***";

/** `TC_Kimlik_No`, `tcKimlikNo`, `TcKimlikNo` → `tckimlikno`: the form `maskFields` match. */
export const foldName = (name: string) =>
  name
    .replace(/[İı]/g, "i")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]/g, "");

let allowed: Set<string> | undefined;
export const allowlisted = (field?: string) =>
  !allowed || (!!field && allowed.has(foldName(field)));
let names = new Set<string>();
let patterns: RegExp[] = [];

/** `init({ maskFields })`: names (exact, folded) or patterns (tested on the folded name). */
export function setMaskFields(
  fields: readonly (string | RegExp)[],
  allowFields?: readonly string[],
) {
  allowed = allowFields
    ? new Set(allowFields.map(foldName).filter(Boolean))
    : undefined;
  names = new Set(
    fields.filter((f): f is string => typeof f === "string").map(foldName),
  );
  // Without g/y a pattern keeps no lastIndex between keys.
  patterns = fields
    .filter((f): f is RegExp => f instanceof RegExp)
    .map((p) => new RegExp(p.source, p.flags.replace(/[gy]/g, "")));
}

/** A credential by name, or a field the app asked to mask. */
export function isMaskedName(name: string) {
  if (isSecretName(name)) return true;
  if (!names.size && !patterns.length) return false;
  const folded = foldName(name);
  return names.has(folded) || patterns.some((p) => p.test(folded));
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i;
/** Turkish mobile number, with or without the country code. */
const MOBILE = /^(90|0)?5\d{9}$/;

function luhn(digits: string) {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = Number(digits[digits.length - 1 - i]);
    if (i % 2) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  return sum % 10 === 0;
}

/** T.C. kimlik no: 11 digits, no leading zero, two check digits. */
function isTcKimlik(digits: string) {
  if (!/^[1-9]\d{10}$/.test(digits)) return false;
  let odd = 0;
  let even = 0;
  for (let i = 0; i < 9; i++) {
    if (i % 2) even += Number(digits[i]);
    else odd += Number(digits[i]);
  }
  const tenth = (((odd * 7 - even) % 10) + 10) % 10;
  return (
    tenth === Number(digits[9]) &&
    (odd + even + tenth) % 10 === Number(digits[10])
  );
}

/** ISO 13616 IBAN with a valid mod-97 checksum. */
function isIban(text: string) {
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(text)) return false;
  let rest = 0;
  for (const char of text.slice(4) + text.slice(0, 4)) {
    const value = char >= "A" ? String(char.charCodeAt(0) - 55) : char;
    for (const digit of value) rest = (rest * 10 + Number(digit)) % 97;
  }
  return rest === 1;
}

/** Card numbers (15-16 digits, major networks) pass Luhn; 13-digit epoch-ms timestamps do not qualify. */
const isCard = (digits: string) =>
  (digits.length === 15 || digits.length === 16) &&
  /^[2-6]/.test(digits) &&
  luhn(digits);

const isPersonalNumber = (digits: string) =>
  isTcKimlik(digits) || isCard(digits) || MOBILE.test(digits);

// Inside longer text. Bounded quantifiers and no lookbehind: linear, and
// parsed by older Safari.
/** One local-part character is enough; `%40` is an URL-encoded `@`. */
const EMAIL_IN =
  /[\p{L}\d._%+-](?:@|%40)[\p{L}\d-]{1,63}(?:\.[\p{L}\d-]{1,63}){0,8}\.\p{L}{2,24}/u;
/** Upper case, optionally in groups of four. */
const IBAN_IN = /\b[A-Z]{2}\d{2}(?: ?[A-Z\d]{4}){2,7}(?: ?[A-Z\d]{1,3})?\b/g;
/** Digits joined by spaces, dashes or parentheses; not part of a word or a decimal. */
const NUMBER_IN = /(?:^|[^\p{L}\d_.])(\d(?:[\d ()-]*\d)?)(?![\p{L}\d_]|\.\d)/gu;

/**
 * Any run of whole digit groups (`0532 123 45 67 2 kişi`) that is personal.
 * A card is written in groups of four or more, so two dates
 * (`2026-11-24 2026-11-27`) do not join into one.
 */
function hasPersonalNumber(token: string) {
  const groups = token.split(/\D+/);
  for (let i = 0; i < groups.length; i++)
    for (
      let j = i, digits = "", card = true;
      j < groups.length && digits.length < 16;
      j++
    ) {
      const group = groups[j] ?? "";
      digits += group;
      card &&= group.length >= 4;
      if (
        digits.length >= 10 &&
        (isTcKimlik(digits) || MOBILE.test(digits) || (card && isCard(digits)))
      )
        return true;
    }
  return false;
}

/**
 * Values that identify a person whatever the field is called: e-mail,
 * T.C. kimlik no, card number, IBAN, Turkish mobile number, as the whole
 * value or anywhere inside it; and values that are a credential (a JWT, an
 * `Authorization` value). Checksums and prefixes keep ordinary ids, amounts
 * and timestamps from matching.
 */
export function isPersonalValue(value: unknown): boolean {
  if (isSecretValue(value)) return true;
  if (typeof value === "number")
    return (
      Number.isSafeInteger(value) &&
      value > 0 &&
      isPersonalNumber(String(value))
    );
  if (typeof value !== "string" || value.length < 6) return false;
  // No caller sends more of one string than a captured response holds; the
  // margin keeps a value cut at that edge whole, and a 5 MB base64 string cheap.
  const text = value.slice(0, INGEST_LIMITS.replayResponseLength + 1024).trim();
  if (EMAIL.test(text)) return true;
  const compact = text.replace(/[\s()+-]/g, "");
  if (
    /^\d+$/.test(compact)
      ? isPersonalNumber(compact)
      : isIban(compact.toUpperCase())
  )
    return true;
  if (EMAIL_IN.test(text)) return true;
  for (const [token] of text.matchAll(IBAN_IN))
    if (isIban(token.replaceAll(" ", ""))) return true;
  // A spaced dash separates two values (`2026-11-24 - 2026-11-27`, `52 500 -
  // 62 500`), not the groups of one number.
  for (const [, token = ""] of text.matchAll(NUMBER_IN))
    if (token.split(/ +- +/).some(hasPersonalNumber)) return true;
  return false;
}
