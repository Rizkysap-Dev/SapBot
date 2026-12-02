import type { VaultItemType } from "@sapbot/contracts";

export interface ResolvedBrowserVaultEntry {
  itemType?: VaultItemType;
  username: string;
  password: string;
  domain?: string;
  notes?: string;
}

export interface ParsedCardDetails {
  cardHolder: string;
  cardNumber: string;
  expiryMonth: string;
  expiryYear: string;
  expiryCombined: string;
  cvc: string;
}

export const SHARED_PUBLIC_SUFFIXES = new Set([
  "com",
  "net",
  "org",
  "edu",
  "gov",
  "co.uk",
  "org.uk",
  "ac.uk",
  "gov.uk",
  "com.au",
  "net.au",
  "org.au",
  "co.jp",
  "ne.jp",
  "or.jp",
  "co.kr",
  "com.br",
  "com.cn",
  "co.id",
  "web.id",
  "my.id",
  "sch.id",
  "ac.id",
  "or.id",
  "com.sg",
  "com.my",
  "com.hk",
  "com.tw",
  "com.mx",
  "co.nz",
  "co.za",
  "co.in",
  "com.tr",
  "com.ar",
  "com.pl",
  "github.io",
  "gitlab.io",
  "vercel.app",
  "netlify.app",
  "pages.dev",
  "workers.dev",
  "herokuapp.com",
  "appspot.com",
  "cloudfront.net",
  "fly.dev",
  "onrender.com",
  "railway.app",
  "web.app",
  "firebaseapp.com",
  "s3.amazonaws.com",
  "azurewebsites.net",
]);

export function validateVaultAutofillTargetUrl(
  rawTabUrl: string,
  entry: ResolvedBrowserVaultEntry,
): { ok: true; tabUrl: URL } | { ok: false; error: string } {
  let tabUrl: URL;
  try {
    tabUrl = new URL(rawTabUrl);
  } catch {
    return { ok: false, error: "Invalid browser URL for vault autofill." };
  }
  const tabHost = tabUrl.hostname.toLowerCase();
  const isLocalhostHttp = tabUrl.protocol === "http:" && (tabHost === "localhost" || tabHost === "127.0.0.1");
  if (tabUrl.protocol !== "https:" && !isLocalhostHttp) {
    return { ok: false, error: "Refusing vault autofill on insecure non-HTTPS page." };
  }
  if (entry.itemType === "card" && tabUrl.protocol !== "https:" && !isLocalhostHttp) {
    return { ok: false, error: "Refusing card autofill outside an HTTPS page." };
  }
  const rawDomain = (entry.domain ?? "").trim();
  if (!rawDomain || rawDomain.toLowerCase() === "api-key") {
    if (entry.itemType === "card" && !rawDomain) {
      // Cards stored for checkout across domains must at minimum be HTTPS, which is enforced above.
      return { ok: true, tabUrl };
    }
    return { ok: false, error: "Vault item is not bound to a web domain and cannot be autofilled." };
  }

  let domainHost = "";
  let domainPort = "";
  try {
    const parsedDomain = rawDomain.includes("://") ? new URL(rawDomain) : new URL(`https://${rawDomain}`);
    domainHost = parsedDomain.hostname.toLowerCase().replace(/^\*\./, "");
    domainPort = parsedDomain.port;
  } catch {
    domainHost = "";
  }
  const isValidDomainLabel =
    domainHost === "localhost" ||
    domainHost === "127.0.0.1" ||
    (domainHost.includes(".") &&
      !domainHost.startsWith(".") &&
      !domainHost.endsWith(".") &&
      !domainHost.split(".").some((label) => !label) &&
      !SHARED_PUBLIC_SUFFIXES.has(domainHost));
  const tabEffectivePort = tabUrl.port || (tabUrl.protocol === "https:" ? "443" : "80");
  const portMatches = !domainPort || tabEffectivePort === domainPort;
  if (
    !domainHost ||
    !isValidDomainLabel ||
    !portMatches ||
    (tabHost !== domainHost && !tabHost.endsWith(`.${domainHost}`))
  ) {
    return {
      ok: false,
      error: `Vault item domain "${rawDomain}" does not match current origin "${tabUrl.host}".`,
    };
  }
  return { ok: true, tabUrl };
}

/**
 * Extracts payment card details from either JSON-formatted vault secrets or standard
 * single/multi-line `secret` + `notes` fields saved in SapBot's Vault UI.
 */
export function parseVaultCardDetails(entry: ResolvedBrowserVaultEntry): ParsedCardDetails | null {
  const rawSecret = (entry.password ?? "").trim();
  const rawNotes = (entry.notes ?? "").trim();
  let cardNumber = "";
  let expiryCombined = "";
  let cvc = "";

  if (rawSecret.startsWith("{")) {
    try {
      const parsed = JSON.parse(rawSecret) as Record<string, unknown>;
      if (typeof parsed.number === "string") cardNumber = parsed.number;
      else if (typeof parsed.cardNumber === "string") cardNumber = parsed.cardNumber;
      if (typeof parsed.exp === "string") expiryCombined = parsed.exp;
      else if (typeof parsed.expiry === "string") expiryCombined = parsed.expiry;
      if (typeof parsed.cvc === "string" || typeof parsed.cvc === "number") cvc = String(parsed.cvc);
      else if (typeof parsed.cvv === "string" || typeof parsed.cvv === "number") cvc = String(parsed.cvv);
    } catch {
      // Fallback to text parsing
    }
  }

  if (!cardNumber) {
    const numberMatch = rawSecret.match(/(?:\d[\s-]?){12,19}/);
    if (numberMatch) {
      cardNumber = numberMatch[0].replace(/\D+/g, "");
    }
  } else {
    cardNumber = cardNumber.replace(/\D+/g, "");
  }

  if (cardNumber.length < 12 || cardNumber.length > 19) {
    return null;
  }

  const combinedText = `${rawSecret}\n${rawNotes}`;
  if (!expiryCombined) {
    const expMatch = combinedText.match(/\b(0[1-9]|1[0-2])\s*[/-]\s*(\d{2,4})\b/);
    if (expMatch) {
      expiryCombined = `${expMatch[1]}/${expMatch[2]}`;
    }
  }
  if (!cvc) {
    const cvcMatch = combinedText.match(/\b(?:cvc|cvv|csc|code|pin)\s*[:=#]?\s*(\d{3,4})\b/i);
    if (cvcMatch?.[1]) {
      cvc = cvcMatch[1];
    }
  }

  const expParts = expiryCombined.split(/[/-]/).map((s) => s.trim());
  const expiryMonth = expParts[0] ? expParts[0].padStart(2, "0") : "";
  const rawYear = expParts[1] ?? "";
  const expiryYear = rawYear.length === 2 ? `20${rawYear}` : rawYear;

  return {
    cardHolder: entry.username.trim(),
    cardNumber,
    expiryMonth,
    expiryYear,
    expiryCombined: expiryMonth && rawYear ? `${expiryMonth}/${rawYear.slice(-2)}` : "",
    cvc: cvc.replace(/\D+/g, ""),
  };
}

export function buildLoginAutofillScript(params: {
  expectedOrigin: string;
  userSelector: string;
  username: string;
  password: string;
}): string {
  return `(() => {
    if (window.location.origin !== ${JSON.stringify(params.expectedOrigin)}) {
      return { filled: false, originMismatch: true };
    }
    const setNativeValue = (el, val) => {
      if (!el || !el.isConnected) return false;
      const form = el.form || (el.closest ? el.closest("form") : null);
      if (form && String(form.getAttribute("method") || "").toLowerCase() === "get") {
        return false;
      }
      const proto = el instanceof HTMLTextAreaElement
        ? window.HTMLTextAreaElement?.prototype
        : window.HTMLInputElement?.prototype;
      const nativeSetter = proto ? Object.getOwnPropertyDescriptor(proto, "value")?.set : undefined;
      el.focus();
      if (nativeSetter) {
        nativeSetter.call(el, val);
      } else {
        el.value = val;
      }
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
      return true;
    };
    const userEl = document.querySelector(${JSON.stringify(params.userSelector)});
    const passEl = document.querySelector("input[type='password']");
    const didUser = userEl ? setNativeValue(userEl, ${JSON.stringify(params.username)}) : false;
    const didPass = passEl ? setNativeValue(passEl, ${JSON.stringify(params.password)}) : false;
    return { filled: Boolean(didUser || didPass), originMismatch: false };
  })()`;
}

export function buildCardAutofillScript(params: { expectedOrigin: string; card: ParsedCardDetails }): string {
  return `(() => {
    if (window.location.origin !== ${JSON.stringify(params.expectedOrigin)}) {
      return { filled: false, originMismatch: true };
    }
    const setNativeValue = (el, val) => {
      if (!el || !el.isConnected || !val) return false;
      const form = el.form || (el.closest ? el.closest("form") : null);
      if (form && String(form.getAttribute("method") || "").toLowerCase() === "get") {
        return false;
      }
      const proto = el instanceof HTMLTextAreaElement
        ? window.HTMLTextAreaElement?.prototype
        : window.HTMLInputElement?.prototype;
      const nativeSetter = proto ? Object.getOwnPropertyDescriptor(proto, "value")?.set : undefined;
      el.focus();
      if (nativeSetter) {
        nativeSetter.call(el, val);
      } else {
        el.value = val;
      }
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
      return true;
    };
    const q = (sel) => document.querySelector(sel);
    const numEl = q("input[autocomplete='cc-number'],input[name*='cardnumber' i],input[name*='card_number' i],input[name*='ccnumber' i],input[id*='card-number' i]");
    const holderEl = q("input[autocomplete='cc-name'],input[name*='cardholder' i],input[name*='ccname' i]");
    const expEl = q("input[autocomplete='cc-exp'],input[name*='exp' i]:not([name*='month' i]):not([name*='year' i])");
    const expMonthEl = q("input[autocomplete='cc-exp-month'],select[autocomplete='cc-exp-month'],input[name*='exp-month' i]");
    const expYearEl = q("input[autocomplete='cc-exp-year'],select[autocomplete='cc-exp-year'],input[name*='exp-year' i]");
    const cvcEl = q("input[autocomplete='cc-csc'],input[name*='cvc' i],input[name*='cvv' i],input[name*='csc' i]");

    const filledAny = [
      setNativeValue(numEl, ${JSON.stringify(params.card.cardNumber)}),
      setNativeValue(holderEl, ${JSON.stringify(params.card.cardHolder)}),
      setNativeValue(expEl, ${JSON.stringify(params.card.expiryCombined)}),
      setNativeValue(expMonthEl, ${JSON.stringify(params.card.expiryMonth)}),
      setNativeValue(expYearEl, ${JSON.stringify(params.card.expiryYear)}),
      setNativeValue(cvcEl, ${JSON.stringify(params.card.cvc)}),
    ].some(Boolean);
    return { filled: filledAny, originMismatch: false };
  })()`;
}
