//! One-time codes, for the bridge's `get_latest_code` and `tug code`: a port of `findCode` in
//! `src/lib/codes.ts`. Both are tested against the same cases (`src/lib/codes.cases.json`), so
//! the Feed's Copy code and the `tug` command always agree on what a code is.
//!
//! Anchored on wording ("code", "verification", "OTP", …) so phone numbers, prices, times and
//! order numbers aren't mistaken for codes.

use std::sync::LazyLock;

use fancy_regex::Regex;

/// Words that mean "this message carries a code", in English and the iPhone's other major
/// languages, as whole words (Unicode-aware edges). Mirrors `CUE_WORDS` in `src/lib/codes.ts`.
const CUE_WORDS: &[&str] = &[
    // en
    "code",
    "codes",
    "passcode",
    "pass code",
    "verification",
    "verify",
    "otp",
    "one[- ]time",
    "2fa",
    "two[- ]factor",
    "security",
    "login",
    "log in",
    "sign[- ]in",
    "pin",
    r"authenticat\p{L}*",
    r"confirm\p{L}*",
    // es, pt
    "código",
    "codigo",
    "verificación",
    "verificação",
    "clave",
    "senha",
    // pt, es, it banks: "autenticação", "autorizar", "chave de confirmação", "validar"; en "authorise"
    r"autentica\p{L}*",
    "autorizar",
    "autorizaç[ãa]o",
    "autorizacao",
    "autorización",
    "autorizacion",
    "authori[sz]e",
    "authori[sz]ation",
    "chave",
    "validar",
    "validação",
    "validacao",
    "palavra-passe",
    "password",
    // fr
    "vérification",
    "vérifier", // de
    "bestätigungscode",
    "sicherheitscode",
    "anmeldecode",
    "verifizierungscode",
    "aktivierungscode",
    "freischaltcode",
    // it
    "codice",
    "verifica", // nl
    "verificatiecode",
    "beveiligingscode",
    "inlogcode",
    "bevestigingscode", // sv, no, da, pl, tr, ru
    "kod",
    "koden",
    "kode",
    "kodu",
    "engångskod",
    "doğrulama",
    "код",
    "кода",
];

static CUE: LazyLock<Regex> = LazyLock::new(|| {
    let w = r"[\p{L}\p{N}_]";
    Regex::new(&format!("(?i)(?<!{w})(?:{})(?!{w})", CUE_WORDS.join("|"))).expect("CUE compiles")
});

/// Scripts without spaces between words: matched anywhere (ja, zh, ko).
static CUE_ANYWHERE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"コード|確認コード|認証番号|验证码|驗證碼|校验码|认证码|인증\s?번호|인증\s?코드").expect("compiles")
});

/// Arabic and Hebrew join short words to the front of the next ("الرمز" the code, "בקוד" with the
/// code) and Arabic adds "your" at the end ("رمزك"): the cue word with those, still as a whole word,
/// so "רמזי" (a name) or "קודם" ("before") aren't cues. Mirrors `CUE_AFFIXED` in `src/lib/codes.ts`.
static CUE_AFFIXED: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?<!\p{L})(?:(?:وال|بال|فال|لل|ال|و|ب|ل|ف)?(?:رمز|رموز)(?:ك|كم|ه)?|[הבלמו]?קוד(?:ים)?)(?!\p{L})")
        .expect("CUE_AFFIXED compiles")
});

/// 4–8 digits, optionally split once by a dash or space (482-913), or a provider prefix like
/// G-482913. Not part of a longer number, a price, a time or a phone number, nor the tail of a
/// masked card number ("****1234") or an amount of money ("1250 EUR").
static CANDIDATE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
        r"(?<![A-Za-z0-9_$£€#*.:/-])(?:[A-Za-z]{1,3}-)?([0-9]{3,4}[- ][0-9]{3,4}|[0-9]{4,8})(?![A-Za-z0-9_/]|[.:,-][0-9]|\s?(?i:EUR|USD|GBP|BRL|CHF|euros?|[€$£])(?!\p{L}))",
    )
    .expect("CANDIDATE compiles")
});

/// Phone-number shapes to rule out ("302-555-0173", "(302) 555-0173", "+1 302…").
static PHONE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(\+?[0-9]{1,2}[\s.-]?)?\(?[0-9]{3}\)?[\s.-][0-9]{3}[\s.-][0-9]{4}").expect("PHONE compiles")
});

/// A text that is nothing but a 4–8 digit number ("04839"): some banks send the code alone.
static BARE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^\s*([0-9]{4,8})\s*\.?\s*$").expect("BARE compiles"));

/// How far a code may sit from its cue word and still belong to it ("code is 482913").
const BOUND_AFTER: usize = 12;
/// The same, for a code written before its cue ("918273 é o seu código").
const BOUND_BEFORE: usize = 16;

/// Between a cue and its code: a few words, no other number and no end of sentence. Before a cue,
/// a colon or comma also starts something new ("Card ending 4417: use code …").
fn bridges(between: &str, max: usize, before_cue: bool) -> bool {
    between.chars().count() <= max
        && !between.chars().any(|c| {
            c.is_ascii_digit() || matches!(c, '.' | ';' | '!' | '?' | '\n') || (before_cue && matches!(c, ':' | ','))
        })
}

static YEAR: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^(19|20)[0-9][0-9]$").expect("YEAR compiles"));
static CODE_OR_PIN: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)code|pin").expect("compiles"));

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FoundCode {
    /// What to paste: digits only.
    pub code: String,
    /// As written in the text.
    pub shown: String,
}

/// The one code in `text`, or `None`. Needs a cue word, unless the whole text is just the number:
/// a number among other words is as likely an order number, a price or a time. With several
/// different numbers, the one written right beside a cue word is the code ("código 667788 …
/// operação 12345678"); two such, or none, and it doesn't guess.
pub fn find_code(text: &str) -> Option<FoundCode> {
    if text.is_empty() {
        return None;
    }
    if let Ok(Some(caps)) = BARE.captures(text) {
        let digits = caps.get(1)?.as_str();
        if digits.len() == 4 && YEAR.is_match(digits).unwrap_or(false) {
            return None;
        }
        return Some(FoundCode {
            code: digits.to_string(),
            shown: digits.to_string(),
        });
    }
    let cued = CUE.is_match(text).unwrap_or(false)
        || CUE_ANYWHERE.is_match(text).unwrap_or(false)
        || CUE_AFFIXED.is_match(text).unwrap_or(false);
    if !cued {
        return None;
    }
    let phones: Vec<(usize, usize)> = PHONE.find_iter(text).flatten().map(|m| (m.start(), m.end())).collect();
    let in_phone = |i: usize| phones.iter().any(|&(a, b)| i >= a && i < b);
    // Each candidate with where it starts and ends in the text.
    let mut found: Vec<(FoundCode, usize, usize)> = Vec::new();
    for caps in CANDIDATE.captures_iter(text).flatten() {
        let (Some(whole), Some(num)) = (caps.get(0), caps.get(1)) else {
            continue;
        };
        if in_phone(whole.start()) {
            continue;
        }
        let digits: String = num.as_str().chars().filter(char::is_ascii_digit).collect();
        if digits.len() < 4 || digits.len() > 8 {
            continue;
        }
        // A bare year in prose ("since 2019") isn't a code.
        if digits.len() == 4 && YEAR.is_match(&digits).unwrap_or(false) && !CODE_OR_PIN.is_match(text).unwrap_or(false)
        {
            continue;
        }
        found.push((
            FoundCode {
                code: digits,
                shown: whole.as_str().to_string(),
            },
            whole.start(),
            whole.end(),
        ));
    }
    let one = |list: &[&(FoundCode, usize, usize)]| -> Option<FoundCode> {
        let first = list.first()?;
        list.iter().all(|f| f.0.code == first.0.code).then(|| first.0.clone())
    };
    let all: Vec<&(FoundCode, usize, usize)> = found.iter().collect();
    if let Some(only) = one(&all) {
        return Some(only);
    }
    // Several numbers: the one beside a cue word, if exactly one is.
    let cues: Vec<(usize, usize)> = CUE.find_iter(text).flatten().map(|m| (m.start(), m.end())).collect();
    let bound: Vec<&(FoundCode, usize, usize)> = found
        .iter()
        .filter(|(_, start, end)| {
            cues.iter().any(|&(a, b)| {
                (b <= *start && bridges(&text[b..*start], BOUND_AFTER, false))
                    || (a >= *end && bridges(&text[*end..a], BOUND_BEFORE, true))
            })
        })
        .collect();
    one(&bound)
}

/// The part of a notification to look for a code in: its text, unless only the subtitle has one.
/// A mail app's notification carries the subject as the subtitle, often with the code in it.
/// Mirrors `findNotificationCode` in `src/lib/codes.ts`.
pub fn notification_text<'a>(message: &'a str, subtitle: &'a str) -> &'a str {
    if message.is_empty() || (find_code(message).is_none() && find_code(subtitle).is_some()) {
        subtitle
    } else {
        message
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_code_in_the_subject_of_an_email() {
        let subject = "483920 is your verification code";
        assert_eq!(
            notification_text("Hi, use the code above to sign in.", subject),
            subject
        );
        assert_eq!(notification_text("", subject), subject);
        assert_eq!(
            notification_text("Your code is 551204", "Sign in"),
            "Your code is 551204"
        );
        assert_eq!(notification_text("See you at 8", "Dinner"), "See you at 8");
    }

    #[test]
    fn agrees_with_the_shared_cases() {
        let raw = include_str!("../../src/lib/codes.cases.json");
        let v: serde_json::Value = serde_json::from_str(raw).unwrap();
        let cases = v["cases"].as_array().unwrap();
        assert!(cases.len() >= 20);
        for c in cases {
            let text = c["text"].as_str().unwrap();
            let found = find_code(text);
            assert_eq!(found.as_ref().map(|f| f.code.as_str()), c["code"].as_str(), "{text}");
            if let Some(shown) = c.get("shown").and_then(|s| s.as_str()) {
                assert_eq!(found.unwrap().shown, shown, "{text}");
            }
        }
    }
}
