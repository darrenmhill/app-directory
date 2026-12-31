/** Where a price can be asked for: the UK, the EU by name, and everywhere else as one. */
export const COUNTRIES: { code: string; name: string }[] = [
  { code: "GB", name: "United Kingdom" },
  { code: "AT", name: "Austria" },
  { code: "BE", name: "Belgium" },
  { code: "BG", name: "Bulgaria" },
  { code: "HR", name: "Croatia" },
  { code: "CY", name: "Cyprus" },
  { code: "CZ", name: "Czechia" },
  { code: "DK", name: "Denmark" },
  { code: "EE", name: "Estonia" },
  { code: "FI", name: "Finland" },
  { code: "FR", name: "France" },
  { code: "DE", name: "Germany" },
  { code: "GR", name: "Greece" },
  { code: "HU", name: "Hungary" },
  { code: "IE", name: "Ireland" },
  { code: "IT", name: "Italy" },
  { code: "LV", name: "Latvia" },
  { code: "LT", name: "Lithuania" },
  { code: "LU", name: "Luxembourg" },
  { code: "MT", name: "Malta" },
  { code: "NL", name: "Netherlands" },
  { code: "PL", name: "Poland" },
  { code: "PT", name: "Portugal" },
  { code: "RO", name: "Romania" },
  { code: "SK", name: "Slovakia" },
  { code: "SI", name: "Slovenia" },
  { code: "ES", name: "Spain" },
  { code: "SE", name: "Sweden" },
  { code: "OTHER", name: "Another country" },
];

/** An address can name a country twice, which arrives as a list: that, like anything else but text, is no choice. */
const listed = (code: unknown) => (typeof code === "string" ? COUNTRIES.find((c) => c.code === code.toUpperCase())?.code : undefined);

// The region of a language tag such as "fr-FR", "zh-Hant-TW" or "es-419".
const REGION = /^\s*[a-z]{2,3}(?:-[a-z]{4})?-([a-z]{2}|\d{3})(?![a-z0-9])/i;

/** The country chosen in the address or before, or else the one the browser's language names. */
export function pickCountry({ query, cookie, acceptLanguage }: { query?: string | string[] | null; cookie?: string | null; acceptLanguage?: string | null }): string {
  const chosen = listed(query) ?? listed(cookie);
  if (chosen) return chosen;
  const region = acceptLanguage?.split(",").map((tag) => REGION.exec(tag)?.[1]).find(Boolean);
  return region ? (listed(region) ?? "OTHER") : "GB";
}
