import type { Language } from "./translations";

export type CurrencyCode = "EUR" | "HUF" | "USD" | "GBP" | "CZK" | "PLN";
export type CurrencyPosition = "prefix" | "suffix";

export const CURRENCY_OPTIONS: { code: CurrencyCode; symbol: string; label: string; position: CurrencyPosition }[] = [
  { code: "EUR", symbol: "€", label: "Euro (€)", position: "suffix" },
  { code: "HUF", symbol: "Ft", label: "Hungarian Forint (Ft)", position: "suffix" },
  { code: "USD", symbol: "$", label: "US Dollar ($)", position: "prefix" },
  { code: "GBP", symbol: "£", label: "British Pound (£)", position: "prefix" },
  { code: "CZK", symbol: "Kč", label: "Czech Koruna (Kč)", position: "suffix" },
  { code: "PLN", symbol: "zł", label: "Polish Złoty (zł)", position: "suffix" },
];

// Currencies that are written without decimals ("72 000 Ft"). formatMoney
// applies this unless the caller passes its own fraction-digit options.
const ZERO_DECIMAL_CURRENCIES = new Set<string>(["HUF"]);

// Demo/installer default currency per data language (decision B4 in
// docs/DEMO-MODE.md). Separate from currencyForRegion(), which stays EUR for
// existing installs that never chose a currency.
export function defaultCurrencyForLanguage(language?: Language | string): CurrencyCode {
  return language === "hu" ? "HUF" : language === "en" ? "USD" : "EUR";
}

const CURRENCY_SYMBOLS: Record<string, string> = Object.fromEntries(
  CURRENCY_OPTIONS.map((o) => [o.code, o.symbol])
);

const CURRENCY_POSITIONS: Record<string, CurrencyPosition> = Object.fromEntries(
  CURRENCY_OPTIONS.map((o) => [o.code, o.position])
);

// Region (system/user language) implies a sensible currency default until
// an admin explicitly overrides it in Settings.
export function currencyForRegion(_language?: Language): CurrencyCode {
  return "EUR";
}

export function resolveCurrencySymbol(currency: string | null | undefined, language: Language): string {
  const code = currency || currencyForRegion(language);
  return CURRENCY_SYMBOLS[code] ?? code;
}

// Where the symbol sits relative to the amount — e.g. "45 000 €" (suffix, EUR)
// vs "$45,000" (prefix, USD). Follows the currency's own convention, not the
// display language.
export function resolveCurrencyPosition(currency: string | null | undefined, language: Language): CurrencyPosition {
  const code = currency || currencyForRegion(language);
  return CURRENCY_POSITIONS[code] ?? "prefix";
}

// Formats an amount with the symbol on the correct side for the resolved
// currency (region default unless overridden in Settings). Number formatting
// itself (thousand/decimal separators) follows locale conventions.
export function formatMoney(
  value: number,
  currency: string | null | undefined,
  language: Language,
  toLocaleOpts?: Intl.NumberFormatOptions
): string {
  const symbol = resolveCurrencySymbol(currency, language);
  const position = resolveCurrencyPosition(currency, language);
  const locale = language === "sk" ? "sk-SK" : language === "hu" ? "hu-HU" : "sk-SK";
  const code = currency || currencyForRegion(language);
  // Without options toLocaleString keeps up to three decimals ("16 196,667 €"); money has two.
  const opts =
    toLocaleOpts !== undefined
      ? toLocaleOpts
      : { maximumFractionDigits: ZERO_DECIMAL_CURRENCIES.has(code) ? 0 : 2 };
  const numStr = value.toLocaleString(locale, opts);
  return position === "suffix" ? `${numStr} ${symbol}` : `${symbol}${numStr}`;
}

/**
 * Formats a number according to Central European conventions:
 * space as thousands separator (e.g. "3 100" instead of "3,100"),
 * comma as decimal separator (e.g. "12,50" instead of "12.50").
 */
export function formatNumber(
  value: number | string | null | undefined,
  language?: Language | string,
  options?: Intl.NumberFormatOptions
): string {
  const num = typeof value === "number" ? value : Number(value) || 0;
  const locale = language === "hu" ? "hu-HU" : "sk-SK";
  return num.toLocaleString(locale, options);
}

/* -------------------------------------------------------------------------- */
/* Money held in a free-form attribute value                                   */
/* -------------------------------------------------------------------------- */

/**
 * A money attribute stores both halves of the figure, because the currency is
 * picked per record rather than per project type: two projects of the same type
 * can be priced in different currencies, and the amount alone would not say
 * which.
 */
export interface MoneyValue {
  /** null while the box is empty — an unfilled amount is not a zero. */
  amount: number | null;
  currency: string;
}

/**
 * Reads a money attribute back out of `project.data` / `timelineEvent.data`.
 *
 * Those are `Record<string, any>` columns: sync.php JSON-encodes anything that
 * is not a scalar on the way in, and hands the project-data table's values back
 * as they were stored. So the same value arrives as an object from local state
 * and as its JSON text after a round trip — both are accepted here, along with
 * a bare number from an attribute that used to be a plain `number` field.
 */
export function parseMoneyValue(raw: unknown, fallbackCurrency: string): MoneyValue {
  const empty: MoneyValue = { amount: null, currency: fallbackCurrency };
  if (raw === undefined || raw === null || raw === "") return empty;

  if (typeof raw === "number") {
    return Number.isFinite(raw) ? { amount: raw, currency: fallbackCurrency } : empty;
  }

  let value: any = raw;
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return empty;
    if (trimmed.startsWith("{")) {
      try {
        value = JSON.parse(trimmed);
      } catch {
        return empty;
      }
    } else {
      const parsed = Number(trimmed.replace(",", "."));
      return Number.isFinite(parsed) ? { amount: parsed, currency: fallbackCurrency } : empty;
    }
  }

  if (typeof value !== "object" || value === null) return empty;
  const amount = value.amount;
  const parsed = typeof amount === "number" ? amount : Number(String(amount ?? "").replace(",", "."));
  return {
    amount: amount === null || amount === undefined || amount === "" || !Number.isFinite(parsed) ? null : parsed,
    currency: typeof value.currency === "string" && value.currency ? value.currency : fallbackCurrency,
  };
}

/** True when a money attribute holds no amount — what "required" has to test. */
export function isMoneyValueEmpty(raw: unknown, fallbackCurrency: string): boolean {
  return parseMoneyValue(raw, fallbackCurrency).amount === null;
}
