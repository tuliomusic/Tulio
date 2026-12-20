import assert from "node:assert/strict";
import test from "node:test";
import { brandFileSlug, brandPageTitle, resolveArtistName } from "./site-brand.ts";

test("resolveArtistName maps empty or legacy JULA seed to Tulio and preserves custom names", () => {
  assert.equal(resolveArtistName(null), "Tulio");
  assert.equal(resolveArtistName(""), "Tulio");
  assert.equal(resolveArtistName("  JULA  "), "Tulio");
  assert.equal(resolveArtistName("jula"), "Tulio");
  assert.equal(resolveArtistName("DJ Sevenfold"), "DJ Sevenfold");
  assert.equal(resolveArtistName("  Tulio Music "), "Tulio Music");
});

test("brandPageTitle formats uppercase page and root titles dynamically", () => {
  assert.equal(brandPageTitle("DJ Sevenfold"), "DJ Sevenfold");
  assert.equal(brandPageTitle("DJ Sevenfold", "Presskit"), "Presskit — DJ Sevenfold");
  assert.equal(brandPageTitle("JULA"), "Tulio");
});

test("brandFileSlug creates ASCII safe file prefixes for downloads", () => {
  assert.equal(brandFileSlug("DJ Sevenfold"), "dj-sevenfold");
  assert.equal(brandFileSlug("Túlio Música"), "tulio-musica");
  assert.equal(brandFileSlug(""), "tulio");
});
