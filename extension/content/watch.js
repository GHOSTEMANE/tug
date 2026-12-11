// Watch for a code: runs in every page and frame, and does nothing until the page has a box that
// is plainly for a verification code. While there is one (and the tab is in front), it asks the
// service worker every few seconds whether tug has a code that arrived since. A new code goes
// straight into the box when the caret is in it; otherwise a small "Fill 482 913" button shows
// beside the box. It never reads what's on the page beyond the code boxes' own labels, and it
// never sees a code that arrived before the box was there.
//
// A classic script (content scripts can't be modules), so everything lives in this one closure.
(() => {
  if (globalThis.__tugWatch) return;
  globalThis.__tugWatch = true;

  /** How often to ask tug while waiting (tug allows 60 reads a minute). */
  const POLL_MS = 3000;
  /** A site's code box gives up waiting after this long; focusing it again starts over. */
  const WATCH_MS = 3 * 60 * 1000;
  /** A code this much older than the watch still counts (the text can beat the page's own render). */
  const SLACK_MS = 5000;
  const SETTING = "autoFill"; // "auto" (default) | "suggest" | "off"
  /** The button's words follow the browser's language: Portuguese, otherwise English. */
  const PT = /^pt\b/i.test(navigator.language || "");
  const WORDS = PT
    ? { fill: "Preencher", from: "de", phone: "do seu iPhone", label: (c) => `Preencher o código ${c} do seu iPhone` }
    : { fill: "Fill", from: "from", phone: "from your iPhone", label: (c) => `Fill the code ${c} from your iPhone` };

  const TEXTISH = new Set(["", "text", "tel", "number", "password", "search"]);
  // What a code box is called, in English and Portuguese/Spanish (bank pages).
  const HINT =
    /one.?time|otp|passcode|verif|2fa|mfa|auth.?code|sms|\bcode\b|c[oó]digo|token|\bpin\b|autentica|autoriza|chave|confirma[cç]/i;
  // Fields a "code" hint also matches that must never get a sign-in code.
  const NOT =
    /zip|postal|post.?code|promo|coupon|cup[aã]o|discount|desconto|voucher|gift|referral|invite|country|area.?code|card|cart[aã]o|cvc|cvv|csc|security.?code|search|pesquis|user|utilizador|e-?mail|nif|iban|phone|telem|telef/i;

  const visible = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width < 4 || r.height < 4) return false;
    const st = getComputedStyle(el);
    return st.visibility !== "hidden" && st.display !== "none" && Number(st.opacity) > 0.05;
  };
  const usable = (el) =>
    el instanceof HTMLInputElement && TEXTISH.has(el.type) && !el.disabled && !el.readOnly && visible(el);
  const describe = (el) =>
    [el.name, el.id, el.placeholder, el.getAttribute("aria-label"), el.labels?.[0]?.textContent]
      .filter(Boolean)
      .join(" ");

  /** Every input on the page, through open shadow roots. */
  const collect = (root, out) => {
    for (const el of root.querySelectorAll("input, *")) {
      if (el instanceof HTMLInputElement) out.push(el);
      else if (el.shadowRoot) collect(el.shadowRoot, out);
    }
    return out;
  };

  /** One box per digit: at least four maxlength-1 inputs side by side under one parent. */
  const inDigitBoxes = (el) => {
    if (el.maxLength !== 1) return false;
    for (let node = el.parentElement, depth = 0; node && depth < 4; node = node.parentElement, depth++) {
      const boxes = [...node.querySelectorAll("input")].filter((i) => i.maxLength === 1 && usable(i));
      if (boxes.length >= 4) return true;
    }
    return false;
  };

  /**
   * Is this box plainly for a verification code? Stricter than the right-click Fill, which acts on
   * a gesture: here nobody asked, so a password box only counts when the page itself says
   * one-time-code, and anything that could be a search, a card or a user name doesn't.
   */
  const isCodeField = (el) => {
    if (!usable(el)) return false;
    if (el.autocomplete === "one-time-code") return true;
    const auto = String(el.autocomplete || "");
    if (/password|username|email|cc-|tel|name|address|postal/i.test(auto)) return false;
    if (inDigitBoxes(el)) return true;
    if (el.type === "password" || el.type === "search") return false;
    const what = describe(el);
    return HINT.test(what) && !NOT.test(what);
  };

  const deepActive = () => {
    let active = document.activeElement;
    while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
    return active;
  };
  const findCodeField = () => collect(document, []).find(isCodeField) ?? null;

  /** Empty, or holding only the start of this code (someone typing it by hand as it arrives). */
  const takes = (el, code) => {
    if (inDigitBoxes(el)) return true;
    const v = String(el.value ?? "").trim();
    return v === "" || (v !== code && code.startsWith(v));
  };

  const ask = (type) =>
    new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage({ type }, (answer) => {
          // The extension was reloaded or removed under this page: stop quietly.
          if (chrome.runtime.lastError) resolve({ error: "gone" });
          else resolve(answer ?? { error: "failed" });
        });
      } catch {
        resolve({ error: "gone" });
      }
    });

  const setting = () =>
    new Promise((resolve) => {
      try {
        chrome.storage.local.get(SETTING, (v) => resolve(chrome.runtime.lastError ? "auto" : v?.[SETTING] || "auto"));
      } catch {
        resolve("auto");
      }
    });

  // ── The suggestion ──────────────────────────────────────────────────────────────────────────
  const PILL_ID = "tug-extension-suggest";
  let pill = null;
  const hidePill = () => {
    pill?.remove();
    pill = null;
  };
  const group = (code) => (code.length === 6 || code.length === 8 ? `${code.slice(0, code.length / 2)} ${code.slice(code.length / 2)}` : code);

  /** A small button under the box: click (or Enter) fills. Closed shadow root, text set as text. */
  const showPill = (field, code, from, onFill) => {
    hidePill();
    const dark = matchMedia("(prefers-color-scheme: dark)").matches;
    const c = dark
      ? { bg: "#252320", text: "#faf9f5", soft: "#a09d96", line: "rgba(250,249,245,0.14)", hover: "#1f1e1b" }
      : { bg: "#faf9f5", text: "#141413", soft: "#64625c", line: "#e6dfd8", hover: "#f5f0e8" };
    const host = document.createElement("div");
    host.id = PILL_ID;
    const r = field.getBoundingClientRect();
    const top = Math.min(r.bottom + 6, innerHeight - 52);
    const left = Math.max(8, Math.min(r.left, innerWidth - 280));
    host.style.cssText = `all:initial;position:fixed;top:${top}px;left:${left}px;z-index:2147483647;`;
    const root = host.attachShadow({ mode: "closed" });
    root.innerHTML = `
      <style>
        button { all: unset; box-sizing: border-box; cursor: pointer; display: flex; gap: 10px; align-items: center;
          max-width: 272px; padding: 8px 12px; border-radius: 10px; background: ${c.bg}; color: ${c.text};
          border: 1px solid ${c.line};
          box-shadow: 0 1px 2px rgba(20,20,19,.08), 0 10px 28px -8px rgba(20,20,19,${dark ? ".55" : ".22"});
          font: 14px/1.35 Inter, "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif; }
        button:hover { background: ${c.hover}; }
        button:focus-visible { outline: 2px solid #cc785c; outline-offset: 1px; }
        .code { font-weight: 600; letter-spacing: .04em; font-variant-numeric: tabular-nums; white-space: nowrap; }
        .from { font-size: 12px; color: ${c.soft}; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .by { font-size: 10px; letter-spacing: .08em; text-transform: uppercase; color: ${c.soft}; margin-left: auto; }
      </style>
      <button type="button"><span class="code"></span><span class="from"></span><span class="by">tug</span></button>`;
    root.querySelector(".code").textContent = `${WORDS.fill} ${group(code)}`;
    root.querySelector(".from").textContent = from ? `${WORDS.from} ${from}` : WORDS.phone;
    const button = root.querySelector("button");
    button.setAttribute("aria-label", WORDS.label(code));
    // mousedown, so the page's own blur handlers don't run first and move things about.
    button.addEventListener("mousedown", (e) => e.preventDefault());
    button.addEventListener("click", () => {
      hidePill();
      onFill();
    });
    (document.body || document.documentElement).appendChild(host);
    try {
      host.popover = "manual";
      host.showPopover();
    } catch {
      // It still shows, just not above a modal.
    }
    pill = host;
    setTimeout(() => pill === host && hidePill(), 60000);
  };

  // ── The watch ───────────────────────────────────────────────────────────────────────────────
  let watch = null; // { since, timer, ends, handled }

  const stop = () => {
    if (!watch) return;
    clearTimeout(watch.timer);
    watch = null;
  };

  const fill = async (field) => {
    if (!field.isConnected || !usable(field)) return;
    field.focus();
    // The service worker fetches the code from tug itself and fills the focused box in this frame.
    const done = await ask("tug-watch-fill");
    // The code is in: nothing left to wait for (focusing the box again starts a new watch).
    if (done?.how && done.how !== "none") stop();
  };

  const offer = async (code) => {
    const mode = await setting();
    if (mode === "off") return;
    const active = deepActive();
    const focused = active instanceof HTMLInputElement && isCodeField(active) ? active : null;
    if (mode === "auto" && focused && takes(focused, code.code)) {
      await fill(focused);
      return;
    }
    const field = focused ?? findCodeField();
    if (!field || !takes(field, code.code)) return;
    const from = [code.from, code.app].filter(Boolean)[0] ?? "";
    showPill(field, code.code, String(from), () => void fill(field));
  };

  const tick = async () => {
    if (!watch) return;
    const mine = watch;
    if (Date.now() > mine.ends || !findCodeField()) {
      stop();
      return;
    }
    // Only the tab in front asks: a background tab's box can wait until it's looked at again.
    if (document.visibilityState === "visible" && document.hasFocus()) {
      const answer = await ask("tug-watch-poll");
      if (watch !== mine) return;
      if (answer.error) {
        // No code yet is the normal answer. Anything that waiting won't fix ends the watch.
        if (!["not_found", "rate_limited", "phone_not_connected", "timeout", "failed"].includes(answer.error)) {
          stop();
          return;
        }
      } else if (answer.code && answer.received_at !== mine.handled) {
        const at = Date.parse(answer.received_at);
        if (Number.isFinite(at) && at >= mine.since - SLACK_MS) {
          mine.handled = answer.received_at;
          await offer(answer);
          if (watch !== mine) return;
        }
      }
    }
    mine.timer = setTimeout(tick, POLL_MS);
  };

  const start = async () => {
    if ((await setting()) === "off") return;
    if (watch) {
      // Still waiting: looking at the box again gives it the full time back.
      watch.ends = Date.now() + WATCH_MS;
      return;
    }
    watch = { since: Date.now(), ends: Date.now() + WATCH_MS, timer: 0, handled: null };
    watch.timer = setTimeout(tick, 500);
  };

  // A code box getting the caret is the clearest sign someone is waiting for a code.
  document.addEventListener(
    "focusin",
    () => {
      const active = deepActive();
      if (active instanceof HTMLInputElement && isCodeField(active)) void start();
    },
    true,
  );
  // A hand-typed code makes the suggestion noise.
  document.addEventListener("input", (e) => e.isTrusted && hidePill(), true);
  addEventListener("scroll", hidePill, { capture: true, passive: true });
  addEventListener("resize", hidePill, { passive: true });
  addEventListener("pagehide", () => {
    stop();
    hidePill();
  });

  // The code step often appears after the page loaded (a single-page sign-in), sometimes without
  // focus: look again, at most once a second, while nothing is being watched.
  let look = 0;
  const lookSoon = () => {
    if (watch || look) return;
    look = setTimeout(() => {
      look = 0;
      if (!watch && findCodeField()) void start();
    }, 1000);
  };
  new MutationObserver(lookSoon).observe(document.documentElement, { childList: true, subtree: true });
  lookSoon();

  // For the page test (extension/test/watch.html): nothing a real page can reach, since content
  // scripts live in their own world.
  globalThis.__tugWatchTest = { isCodeField, findCodeField, takes };
})();
