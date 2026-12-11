// One-time codes: spot the verification code in a text or notification so it can be
// copied in one click. Anchored on wording ("code", "verification", "OTP", …) so phone
// numbers, prices, times and order numbers aren't mistaken for codes.

/**
 * Words that mean "this message carries a code", in English and the iPhone's other major
 * languages. Matched as whole words with Unicode-aware edges (JavaScript's `\b` only knows ASCII,
 * so "código" or "код" would never match). Mirrors `CUE` in `src-tauri/src/codes.rs`.
 */
const CUE_WORDS = [
  // en
  "code", "codes", "passcode", "pass code", "verification", "verify", "otp", "one[- ]time", "2fa", "two[- ]factor",
  "security", "login", "log in", "sign[- ]in", "pin", "authenticat\\p{L}*", "confirm\\p{L}*",
  // es, pt
  "código", "codigo", "verificación", "verificação", "clave", "senha",
  // pt, es, it banks: "autenticação", "autorizar", "chave de confirmação", "validar"; en "authorise"
  "autentica\\p{L}*", "autorizar", "autorizaç[ãa]o", "autorizacao", "autorización", "autorizacion",
  "authori[sz]e", "authori[sz]ation", "chave", "validar", "validação", "validacao",
  "palavra-passe", "password",
  // fr
  "vérification", "vérifier",
  // de
  "bestätigungscode", "sicherheitscode", "anmeldecode", "verifizierungscode", "aktivierungscode", "freischaltcode",
  // it
  "codice", "verifica",
  // nl
  "verificatiecode", "beveiligingscode", "inlogcode", "bevestigingscode",
  // sv, no, da, pl, tr, ru
  "kod", "koden", "kode", "kodu", "engångskod", "doğrulama", "код", "кода",
];
const W = "[\\p{L}\\p{N}_]";
const CUE_SOURCE = `(?<!${W})(?:${CUE_WORDS.join("|")})(?!${W})`;
const CUE = new RegExp(CUE_SOURCE, "iu");
const CUE_ALL = new RegExp(CUE_SOURCE, "giu");
/** Scripts without spaces between words: matched anywhere (ja, zh, ko). */
const CUE_ANYWHERE = /コード|確認コード|認証番号|验证码|驗證碼|校验码|认证码|인증\s?번호|인증\s?코드/u;
/**
 * Arabic and Hebrew join short words to the front of the next ("الرمز" the code, "בקוד" with the
 * code) and Arabic adds "your" at the end ("رمزك"): the cue word with those, still as a whole word,
 * so "רמזי" (a name) or "קודם" ("before") aren't cues. Mirrors `CUE_AFFIXED` in `codes.rs`.
 */
const CUE_AFFIXED = /(?<!\p{L})(?:(?:وال|بال|فال|لل|ال|و|ب|ل|ف)?(?:رمز|رموز)(?:ك|كم|ه)?|[הבלמו]?קוד(?:ים)?)(?!\p{L})/u;

/**
 * Candidate codes: 4–8 digits, optionally split once by a dash or space (482-913), or a
 * provider prefix like G-482913. Not part of a longer number, a price, a time or a phone
 * number, nor the tail of a masked card number ("****1234") or an amount of money ("1250 EUR").
 */
const CANDIDATE = /(?<![\w$£€#*.:/-])(?:[A-Z]{1,3}-)?(\d{3,4}[- ]\d{3,4}|\d{4,8})(?![\w/]|[.:,-]\d|\s?(?:EUR|USD|GBP|BRL|CHF|euros?|[€$£])(?!\p{L}))/giu;

/** Phone-number shapes to rule out ("302-555-0173", "(302) 555-0173", "+1 302…"). */
const PHONE = /(\+?\d{1,2}[\s.-]?)?\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}/g;

export interface FoundCode {
  /** What to paste: digits only (separators removed). */
  code: string;
  /** As written in the text, for highlighting. */
  shown: string;
}

/** A text that is nothing but a 4–8 digit number ("04839"): some banks send the code alone. */
const BARE = /^\s*(\d{4,8})\s*\.?\s*$/;
const YEAR = /^(19|20)\d\d$/;

/** How far a code may sit from its cue word and still belong to it ("code is 482913"). */
const BOUND_AFTER = 12;
/** The same, for a code written before its cue ("918273 é o seu código"). */
const BOUND_BEFORE = 16;
/** Between a cue and its code: a few words, no other number and no end of sentence. */
const bridges = (between: string, max: number, stop: RegExp) => [...between].length <= max && !stop.test(between);
const STOP_AFTER = /[\d.;!?\n]/;
/** A colon or comma after the number starts something new ("Card ending 4417: use code …"). */
const STOP_BEFORE = /[\d.;!?\n:,]/;

/**
 * The one code in `text`, or null. Needs a cue word, unless the whole text is just the number:
 * a number among other words is as likely an order number, a price or a time, and a wrong
 * "Copy code" is worse than none. With several different numbers, the one written right beside a
 * cue word is the code ("código 667788 … operação 12345678"); two such, or none, and it doesn't
 * guess.
 */
export function findCode(text: string | null | undefined): FoundCode | null {
  if (!text) return null;
  const bare = BARE.exec(text);
  if (bare) return bare[1].length === 4 && YEAR.test(bare[1]) ? null : { code: bare[1], shown: bare[1] };
  if (!(CUE.test(text) || CUE_ANYWHERE.test(text) || CUE_AFFIXED.test(text))) return null;
  const phones = [...text.matchAll(PHONE)].map((m) => [m.index!, m.index! + m[0].length] as const);
  const inPhone = (i: number) => phones.some(([a, b]) => i >= a && i < b);
  const found: (FoundCode & { start: number; end: number })[] = [];
  for (const m of text.matchAll(CANDIDATE)) {
    if (inPhone(m.index!)) continue;
    const digits = m[1].replace(/[- ]/g, "");
    if (digits.length < 4 || digits.length > 8) continue;
    // A bare year in prose ("since 2019") isn't a code.
    if (digits.length === 4 && YEAR.test(digits) && !/code|pin/i.test(text)) continue;
    found.push({ code: digits, shown: m[0], start: m.index!, end: m.index! + m[0].length });
  }
  const one = (list: FoundCode[]) => (new Set(list.map((f) => f.code)).size === 1 ? list[0] : null);
  const pick = (f: FoundCode | null) => (f ? { code: f.code, shown: f.shown } : null);
  if (found.length === 0) return null;
  const only = one(found);
  if (only) return pick(only);
  // Several numbers: the one beside a cue word, if exactly one is.
  const cues = [...text.matchAll(CUE_ALL)].map((m) => [m.index!, m.index! + m[0].length] as const);
  const bound = found.filter((f) =>
    cues.some(
      ([a, b]) =>
        (b <= f.start && bridges(text.slice(b, f.start), BOUND_AFTER, STOP_AFTER)) ||
        (a >= f.end && bridges(text.slice(f.end, a), BOUND_BEFORE, STOP_BEFORE)),
    ),
  );
  return bound.length ? pick(one(bound)) : null;
}

/**
 * The code in a notification: in its text, or failing that in its subtitle. A mail app's
 * notification carries the subject as the subtitle, and that is often where the code is
 * ("483920 is your verification code") while the text is the start of the email.
 */
export function findNotificationCode(n: { message?: string | null; subtitle?: string | null }): FoundCode | null {
  return findCode(n.message) ?? findCode(n.subtitle);
}
