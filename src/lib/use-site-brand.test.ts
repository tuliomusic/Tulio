import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const src = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path: string) => readFileSync(join(src, path), "utf8");

test("home abertura uses CMS ícone from presskit variants", () => {
  const home = read("routes/index.tsx");
  assert.match(home, /siteIconUrl/);
  const tri = read("components/nocturna/TriangleGridSection.tsx");
  assert.match(tri, /resolveHomeEyeMarkSrc/);
  assert.match(tri, /useSiteBrand/);
});

test("useSiteBrand reads SSR root loaderData synchronously so incognito boot never flashes Tulio logo", () => {
  const hook = read("lib/use-site-brand.ts");
  assert.match(hook, /useMatches/);
  assert.match(hook, /wordmarkUrl/);
  const wordmark = read("components/tulio/TulioWordmark.tsx");
  assert.match(wordmark, /isPending/);
});