import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useLayoutEffect } from "react";
import { SectionBoundary } from "@/components/common/SectionBoundary";
import { CornerButton } from "@/components/nocturna/CornerButton";
import { NocturnaSectionHeader, NocturnaStepsGrid } from "@/components/nocturna/NocturnaBlocks";
import { TriangleGridSection } from "@/components/nocturna/TriangleGridSection";
import { NocturnaHero } from "@/components/nocturna/NocturnaHero";
import { NocturnaSection } from "@/components/nocturna/NocturnaShell";
import { getHomepageMedia, getSiteSettings, getTulioHome, tulioHeroBody, tulioHomeDefaults } from "@/lib/public.functions";
import { resolveHeroTitle } from "@/lib/hero-copy";
import { getNocturnaHomeCopy } from "@/lib/nocturna-home";
import { useI18n } from "@/lib/i18n";
import { signalIntroReady } from "@/lib/intro";
import { siteIconUrl } from "@/lib/presskit-logo-variants";
import { brandFromMatches, brandPageTitle } from "@/lib/site-brand";
import { pickLocalizedText } from "@/lib/translations";
import { useSiteBrand } from "@/lib/use-site-brand";

export const Route = createFileRoute("/")({
  loader: async () => {
    const fallbackSettings = {
      artist_name: "Tulio",
      release_title: "Release TULIO",
      release_body: "",
      logo_url: null,
      presskit_logo_urls: null,
      presskit_rider: null,
      translations: null,
      sets_description: null,
      player_enabled: false,
      player_shuffle: false,
      sets_shuffle: false,
      instagram_url: "https://www.instagram.com/tulio.music/",
      soundcloud_url: "https://soundcloud.com/tuliomusic",
      spotify_url: null,
      youtube_url: null,
      bandcamp_url: null,
      booking_email: "soniccdrivebookings@gmail.com",
    };
    const [settingsResult, mediaResult, homeResult] = await Promise.allSettled([
      getSiteSettings(),
      getHomepageMedia(),
      getTulioHome(),
    ]);
    return {
      settings: settingsResult.status === "fulfilled" ? settingsResult.value : fallbackSettings,
      media: mediaResult.status === "fulfilled" ? mediaResult.value : [],
      home: homeResult.status === "fulfilled" ? homeResult.value : tulioHomeDefaults,
    };
  },
  head: ({ matches }) => {
    const brand = brandFromMatches(matches);
    return {
      meta: [
        { title: brandPageTitle(brand) },
        {
          name: "description",
          content: `${brand} — DJ. Techno, glitch e dark. Sets, lançamentos, galeria e presskit.`,
        },
        { property: "og:title", content: brandPageTitle(brand) },
        {
          property: "og:description",
          content: `Sets, lançamentos, galeria e presskit oficial de ${brand}.`,
        },
        { property: "og:type", content: "website" },
        { name: "twitter:card", content: "summary_large_image" },
      ],
    };
  },
  component: Home,
  errorComponent: HomeError,
  notFoundComponent: () => null,
});

function HomeError({ error }: { error: unknown }) {
  const { t } = useI18n();
  const { artistName } = useSiteBrand();
  useEffect(() => {
    console.error("[home] render failed", error);
  }, [error]);
  const detail = error instanceof Error ? error.message : String(error ?? "");
  return (
    <main className="grid min-h-screen place-items-center px-6 text-center">
      <div>
        <h1 className="nc-display text-5xl">{artistName}</h1>
        <p className="nc-muted mt-4">{t("preparing")}</p>
        {detail && <p className="nc-muted mt-2 text-xs opacity-50">{detail}</p>}
      </div>
    </main>
  );
}

function Home() {
  const { locale } = useI18n();
  const { settings, media, home } = Route.useLoaderData();
  const brand = settings.artist_name || "Tulio";
  const nc = getNocturnaHomeCopy(locale, brand);
  const photos = media.filter((item) => item.kind === "image");
  const carousel = photos.slice(0, 14);
  const carouselUrls = carousel.map((item) => item.public_url ?? "").join("\n");

  useLayoutEffect(() => {
    signalIntroReady("scene");
  }, []);
  useLayoutEffect(() => {
    for (const src of carouselUrls.split("\n")) {
      if (!src) continue;
      const image = new Image();
      image.decoding = "async";
      image.fetchPriority = "high";
      image.src = src;
    }
  }, [carouselUrls]);

  return (
    <main className="nc-page bg-black">
      <SectionBoundary name="abertura">
      <TriangleGridSection
        links={home}
        imageUrl={home.section1_image_url}
        rightImageUrl={home.section1_right_image_url}
        imageAlt={home.section1_image_alt}
        logoUrl={siteIconUrl(settings.presskit_logo_urls, settings.logo_url)}
      />
      </SectionBoundary>

      <SectionBoundary name="jornada">
      <NocturnaSection alt className="nc-section-alt">
        <NocturnaSectionHeader eyebrow={nc.stepsEyebrow} title={nc.stepsTitle} />
        {carousel.length > 1 && (
          // Repeated clicks would select the photos and the selection color washes them out.
          <div className="nc-grid-border-t overflow-hidden select-none">
            <div className="marquee-track flex w-max gap-0">
              {[...carousel, ...carousel].map((item, i) => (
                <img
                  key={`${item.id}-${i}`}
                  src={item.public_url ?? ""}
                  alt={item.alt_text}
                  draggable={false}
                  className="nc-dither-img nc-line-r h-44 w-auto object-cover [-webkit-touch-callout:none] [-webkit-user-drag:none] md:h-52"
                  loading={i < carousel.length ? "eager" : "lazy"}
                  decoding="async"
                />
              ))}
            </div>
          </div>
        )}
        <NocturnaStepsGrid
          steps={[
            { n: nc.step1n, title: nc.step1t, body: nc.step1b },
            { n: nc.step2n, title: nc.step2t, body: nc.step2b },
            { n: nc.step3n, title: nc.step3t, body: nc.step3b },
          ]}
        />
      </NocturnaSection>
      </SectionBoundary>

      <SectionBoundary name="trajetoria">
      <NocturnaHero
        title={resolveHeroTitle(
          pickLocalizedText(home.hero_title, (home as { translations?: unknown }).translations, "hero_title", locale),
        )}
        paragraphs={(() => {
          const rawBody = home.hero_body?.trim() ?? "";
          if (!rawBody) return [...nc.heroParagraphs];
          const localized = pickLocalizedText(
            rawBody,
            (home as { translations?: unknown }).translations,
            "hero_body",
            locale,
          ).trim();
          const hasDbTranslation = locale === "pt" || localized !== rawBody;
          if (hasDbTranslation) {
            return localized.split(/\n\n+/).map((paragraph) => paragraph.trim()).filter(Boolean);
          }
          if (rawBody === tulioHeroBody) return [...nc.heroParagraphs];
          return rawBody.split(/\n\n+/).map((paragraph) => paragraph.trim()).filter(Boolean);
        })()}
        imageUrl={home.hero_image_url || "/brand/tulio-n26.jpg"}
        actions={
          <div className="nc-cta-pair flex flex-wrap items-center gap-4 max-md:justify-center">
            <CornerButton to="/sets" variant="primary" className="nc-cta-default">
              {nc.ctaPrimary}
            </CornerButton>
            <CornerButton to="/galeria" className="nc-cta-alt">
              {nc.ctaSecondary}
            </CornerButton>
          </div>
        }
      />
      </SectionBoundary>
    </main>
  );
}
