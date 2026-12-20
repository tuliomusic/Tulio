import {
  TRANSLATION_TARGET_LOCALES,
  mergeTranslations,
  parseTranslations,
  type TargetLocale,
  type TranslationsMap,
} from "@/lib/translations";

async function translateParagraphWithGtx(text: string, target: TargetLocale): Promise<string | null> {
  const clean = text.trim();
  if (!clean) return "";
  try {
    const url = new URL("https://translate.googleapis.com/translate_a/single");
    url.searchParams.set("client", "gtx");
    url.searchParams.set("sl", "pt");
    url.searchParams.set("tl", target);
    url.searchParams.set("dt", "t");
    url.searchParams.set("q", clean);
    const res = await fetch(url.toString(), {
      signal: AbortSignal.timeout(8000),
      headers: { "User-Agent": "Mozilla/5.0" },
    });
    if (!res.ok) return null;
    const payload = (await res.json()) as unknown;
    if (!Array.isArray(payload) || !Array.isArray(payload[0])) return null;
    const parts = (payload[0] as unknown[])
      .map((seg) => (Array.isArray(seg) && typeof seg[0] === "string" ? seg[0] : ""))
      .filter(Boolean);
    const joined = parts.join("").trim();
    return joined || null;
  } catch {
    return null;
  }
}

async function translateTextWithGoogleApi(
  text: string,
  target: TargetLocale,
  apiKey: string,
): Promise<string | null> {
  try {
    const res = await fetch(
      `https://translation.googleapis.com/language/translate/v2?key=${encodeURIComponent(apiKey)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: AbortSignal.timeout(8000),
        body: JSON.stringify({ q: text, source: "pt", target, format: "text" }),
      },
    );
    if (!res.ok) return null;
    const json = (await res.json()) as {
      data?: { translations?: Array<{ translatedText?: string }> };
    };
    return json.data?.translations?.[0]?.translatedText?.trim() || null;
  } catch {
    return null;
  }
}

async function translateText(text: string, target: TargetLocale): Promise<string | null> {
  const trimmed = text.trim();
  if (!trimmed) return "";

  const googleApiKey = process.env["GOOGLE_TRANSLATE_API_KEY"]?.trim();
  if (googleApiKey) {
    const official = await translateTextWithGoogleApi(trimmed, target, googleApiKey);
    if (official) return official;
  }

  // Translate paragraph by paragraph to preserve `\n\n` breaks cleanly.
  const paragraphs = trimmed.split(/\n{2,}/);
  const translated: string[] = [];
  for (const p of paragraphs) {
    const part = await translateParagraphWithGtx(p, target);
    if (part === null) return null;
    translated.push(part);
  }
  return translated.join("\n\n");
}

/**
 * Translates Portuguese CMS fields into `en`, `es`, `fr`, `de`, and `nl` and merges
 * into `existingTranslations`. Never throws if an external call fails.
 */
export async function buildAutoTranslations(
  fields: Record<string, string | null | undefined>,
  existingTranslations?: unknown,
  manualOverrides?: unknown,
): Promise<TranslationsMap> {
  const entries = Object.entries(fields).filter(
    (pair): pair is [string, string] => typeof pair[1] === "string" && pair[1].trim().length > 0,
  );
  const base = mergeTranslations(existingTranslations, parseTranslations(manualOverrides));
  if (entries.length === 0) return base;

  const generated: TranslationsMap = {};
  await Promise.all(
    TRANSLATION_TARGET_LOCALES.map(async (locale) => {
      const overrideMap = parseTranslations(manualOverrides)[locale] ?? {};
      const localeMap: Record<string, string> = {};
      await Promise.all(
        entries.map(async ([field, text]) => {
          if (typeof overrideMap[field] === "string" && overrideMap[field]!.trim()) {
            localeMap[field] = overrideMap[field]!.trim();
            return;
          }
          const result = await translateText(text, locale);
          if (result && result.trim()) localeMap[field] = result;
        }),
      );
      if (Object.keys(localeMap).length > 0) generated[locale] = localeMap;
    }),
  );

  return mergeTranslations(base, generated);
}
