import assert from "node:assert/strict";
import test from "node:test";
import { getNocturnaHomeCopy } from "./nocturna-home.ts";
import { mergeTranslations, parseTranslations, pickLocalizedText } from "./translations.ts";

test("parseTranslations ignores non-string entries and normalizes map", () => {
  assert.deepEqual(parseTranslations(null), {});
  assert.deepEqual(parseTranslations({ en: { hero_body: "Hello", invalid: 123 } }), {
    en: { hero_body: "Hello" },
  });
});

test("pickLocalizedText returns base copy in pt and localized text when available", () => {
  const map = { en: { hero_body: "English bio" } };
  assert.equal(pickLocalizedText("Bio em PT", map, "hero_body", "pt"), "Bio em PT");
  assert.equal(pickLocalizedText("Bio em PT", map, "hero_body", "en"), "English bio");
  assert.equal(pickLocalizedText("Bio em PT", map, "hero_body", "es"), "Bio em PT");
});

test("mergeTranslations keeps existing manual overrides unless updated", () => {
  const merged = mergeTranslations(
    { en: { release_body: "Manual EN" } },
    { en: { release_body: "Auto EN" }, es: { release_body: "Auto ES" } },
  );
  assert.equal(merged.en?.["release_body"], "Auto EN");
  assert.equal(merged.es?.["release_body"], "Auto ES");
});

test("getNocturnaHomeCopy localizes hero copy across all 6 locales with dynamic artist", () => {
  const en = getNocturnaHomeCopy("en", "DJ Sevenfold");
  const es = getNocturnaHomeCopy("es", "DJ Sevenfold");
  const fr = getNocturnaHomeCopy("fr", "DJ Sevenfold");
  const de = getNocturnaHomeCopy("de", "DJ Sevenfold");
  const nl = getNocturnaHomeCopy("nl", "DJ Sevenfold");
  const pt = getNocturnaHomeCopy("pt", "DJ Sevenfold");

  for (const localized of [pt, en, es, fr, de, nl]) {
    assert.match(localized.heroLead, /DJ Sevenfold/);
    assert.match(localized.faq1q, /DJ Sevenfold/);
    assert.equal(localized.heroParagraphs.length, 3);
    assert.ok(localized.heroParagraphs.every((p) => p.trim().length > 20));
  }
  assert.notEqual(en.heroTitle, pt.heroTitle);
  assert.notEqual(fr.heroTitle, en.heroTitle);
});
