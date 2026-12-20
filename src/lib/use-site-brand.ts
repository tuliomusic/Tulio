import { useQuery } from "@tanstack/react-query";
import { useMatches } from "@tanstack/react-router";
import { getSiteSettings } from "@/lib/public.functions";
import { resolveArtistName } from "@/lib/site-brand";
import {
  DEFAULT_SITE_LOGO,
  siteIconUrl,
  siteWordmarkUrl,
} from "@/lib/presskit-logo-variants";

type RootBrandLoaderData = {
  artistName?: string;
  wordmarkUrl?: string;
  iconUrl?: string;
  faviconUrl?: string;
};

/** Shared CMS brand URLs & artist name synced from SSR root loader to avoid first-paint flash. */
export function useSiteBrand() {
  const rootBrand = useMatches({
    select: (matches) => matches[0]?.loaderData as RootBrandLoaderData | undefined,
  });
  const { data, isPending } = useQuery({
    queryKey: ["site-settings"],
    queryFn: () => getSiteSettings(),
  });
  const presskitLogoUrls = data?.presskit_logo_urls;
  const logoUrl = data?.logo_url;
  const iconUrl = data
    ? siteIconUrl(presskitLogoUrls, logoUrl)
    : rootBrand?.iconUrl || DEFAULT_SITE_LOGO;
  const wordmarkUrl = data
    ? siteWordmarkUrl(presskitLogoUrls, logoUrl)
    : rootBrand?.wordmarkUrl;
  const artistName = data
    ? resolveArtistName(data.artist_name)
    : resolveArtistName(rootBrand?.artistName);
  return {
    isPending: isPending && !wordmarkUrl,
    artistName,
    wordmarkUrl,
    iconUrl,
    faviconUrl: iconUrl !== DEFAULT_SITE_LOGO ? iconUrl : rootBrand?.faviconUrl || "/favicon.png?v=6",
  };
}
