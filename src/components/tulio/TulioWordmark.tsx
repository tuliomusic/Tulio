import { useSiteBrand } from "@/lib/use-site-brand";
import { DEFAULT_SITE_WORDMARK } from "@/lib/presskit-logo-variants";

/** Logo = escrita do artista (CMS). Menu, pre-loader, footer, auth, etc. */
export function TulioWordmark({ className = "" }: { className?: string }) {
  const { wordmarkUrl, artistName, isPending } = useSiteBrand();
  if (isPending && !wordmarkUrl) {
    return (
      <span
        aria-label={artistName}
        className={`inline-block h-[1em] w-[3.2em] ${className}`}
      />
    );
  }
  const src = wordmarkUrl || DEFAULT_SITE_WORDMARK;
  return (
    <img
      src={src}
      alt={artistName}
      className={`inline-block h-[1em] w-auto max-w-none ${className}`}
    />
  );
}
