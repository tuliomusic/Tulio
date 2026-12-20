import type { Locale } from "./i18n";

// Outros idiomas (fr, de, nl) desativados por enquanto a pedido do cliente.
export const TRANSLATION_TARGET_LOCALES = ["en", "es"] as const; // , "fr", "de", "nl"
export type TargetLocale = (typeof TRANSLATION_TARGET_LOCALES)[number];
export type TranslationsMap = Partial<Record<TargetLocale, Record<string, string>>>;

export function parseTranslations(raw: unknown): TranslationsMap {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: TranslationsMap = {};
  for (const locale of TRANSLATION_TARGET_LOCALES) {
    const entry = (raw as Record<string, unknown>)[locale];
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const map: Record<string, string> = {};
    for (const [key, value] of Object.entries(entry as Record<string, unknown>)) {
      if (typeof value === "string" && value.trim()) map[key] = value;
    }
    if (Object.keys(map).length > 0) out[locale] = map;
  }
  return out;
}

/**
 * Picks the localized text for a CMS field. Falls back to the base Portuguese text
 * when `locale === "pt"` or when no translation has been saved for `locale`.
 */
export function pickLocalizedText(
  baseText: string | null | undefined,
  translations: unknown,
  field: string,
  locale: Locale,
): string {
  const base = baseText ?? "";
  if (locale === "pt") return base;
  const parsed = parseTranslations(translations);
  const direct = parsed[locale]?.[field];
  if (direct && direct.trim()) return direct;
  return base;
}

export function mergeTranslations(
  existingRaw: unknown,
  updates: TranslationsMap,
): TranslationsMap {
  const base = parseTranslations(existingRaw);
  const out: TranslationsMap = { ...base };
  for (const locale of TRANSLATION_TARGET_LOCALES) {
    const patch = updates[locale];
    if (!patch) continue;
    out[locale] = { ...(base[locale] ?? {}), ...patch };
  }
  return out;
}
