/** Resolves the public artist/brand name from DB `site_settings.artist_name`. */
export function resolveArtistName(raw?: string | null): string {
  const trimmed = raw?.trim();
  if (!trimmed || trimmed.toUpperCase() === "JULA") return "Tulio";
  return trimmed;
}

/** Builds page `<title>` using the active artist brand (e.g. `Galeria — DJ Sevenfold`). */
export function brandPageTitle(artistName: string | null | undefined, page?: string): string {
  const brand = resolveArtistName(artistName);
  return page ? `${page} — ${brand}` : brand;
}

/** Extracts `artistName` from TanStack Router `matches` (root loaderData). */
export function brandFromMatches(
  matches: ReadonlyArray<{ loaderData?: unknown }> | undefined,
): string {
  const rootData = matches?.[0]?.loaderData as { artistName?: string } | undefined;
  return resolveArtistName(rootData?.artistName);
}

/** Slug for downloaded filenames and ZIP archives (e.g. `dj-sevenfold`). */
export function brandFileSlug(artistName?: string | null): string {
  const slug = resolveArtistName(artistName)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug || "tulio";
}
