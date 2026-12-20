import { useQuery } from "@tanstack/react-query";
import { getSiteSettings } from "@/lib/public.functions";
import { resolveArtistName } from "@/lib/site-brand";
import {
  DEFAULT_SITE_LOGO,
  siteIconUrl,
  siteWordmarkUrl,
} from "@/lib/presskit-logo-variants";

/** Shared CMS brand URLs & artist name for header, pre-loader, footer, head, etc. */
export function useSiteBrand() {
  const { data, isPending } = useQuery({
    queryKey: ["site-settings"],
    queryFn: () => getSiteSettings(),
  });
  const presskitLogoUrls = data?.presskit_logo_urls;
  const logoUrl = data?.logo_url;
  const iconUrl = siteIconUrl(presskitLogoUrls, logoUrl);
  const artistName = resolveArtistName(data?.artist_name);
  return {
    isPending,
    artistName,
    wordmarkUrl: siteWordmarkUrl(presskitLogoUrls, logoUrl),
    iconUrl,
    faviconUrl: iconUrl !== DEFAULT_SITE_LOGO ? iconUrl : "/favicon.png?v=6",
  };
}
