import { NocturnaEyebrow } from "@/components/nocturna/NocturnaShell";
import { createFileRoute } from "@tanstack/react-router";
import { useMemo } from "react";
import { PageIntro } from "@/components/jula/PageIntro";
import { TitleMetal } from "@/components/tulio/TitleMetal";
import { setsToTracks } from "@/components/jula/AudioPlayer";
import { UndergroundScene } from "@/components/sets/UndergroundScene";
import { getPublicMusic, getSiteSettings } from "@/lib/public.functions";
import { formatSetsLead } from "@/lib/sets-lead";
import { brandFromMatches, brandPageTitle } from "@/lib/site-brand";
import { pickLocalizedText } from "@/lib/translations";
import { useI18n } from "@/lib/i18n";

export const Route = createFileRoute("/sets")({
  loader: async () => {
    const [music, settings] = await Promise.all([getPublicMusic(), getSiteSettings()]);
    return {
      ...music,
      sets_shuffle: settings.sets_shuffle ?? false,
      sets_description: settings.sets_description ?? null,
      settings_translations: (settings as { translations?: unknown }).translations ?? null,
    };
  },
  head: ({ matches }) => {
    const brand = brandFromMatches(matches);
    return {
      meta: [
        { title: brandPageTitle(brand, "Sets") },
        { name: "description", content: `Ouça os sets oficiais de ${brand}.` },
        { property: "og:title", content: brandPageTitle(brand, "Sets") },
        { property: "og:description", content: `Seleção de sets gravados por ${brand}.` },
        { property: "og:type", content: "website" },
        { name: "twitter:card", content: "summary_large_image" },
      ],
    };
  },
  component: Sets,
  errorComponent: () => <Empty />,
  notFoundComponent: () => null,
});

function Empty() {
  const { t } = useI18n();
  return (
    <main>
      <PageIntro eyebrow={t("setsEyebrow")} title={t("sets")} description={t("setsSoon")} />
    </main>
  );
}

/*
 * /sets = the 3D background + the floating player (its "Faixas dos sets" queue is the set list).
 * The page itself only carries the heading.
 */
function Sets() {
  const { sets } = Route.useLoaderData();
  const tracks = useMemo(() => setsToTracks(sets), [sets]);
  if (tracks.length === 0) {
    return (
      <>
        <UndergroundScene />
        <Empty />
      </>
    );
  }
  return (
    // the player itself is the global one (root layout): it keeps playing across pages
    <>
      <UndergroundScene />
      <SetsStage empty={false} />
    </>
  );
}

function SetsStage({ empty }: { empty: boolean }) {
  const { t, locale } = useI18n();
  const { sets_description: setsDescription, settings_translations: settingsTranslations } =
    Route.useLoaderData();
  const localizedDescription = setsDescription?.trim()
    ? pickLocalizedText(setsDescription.trim(), settingsTranslations, "sets_description", locale)
    : "";
  return (
    // Fills the first screen so the 3D scene is the backdrop for the player. pointer-events: the
    // page is see-through for drags (they reach the 3D background's camera controls); only the
    // text and links stay interactive.
    <main
      className="pointer-events-none relative flex min-h-[100svh] flex-col pb-28 md:pb-8 [&_:is(h1,h2,h3,p,li,summary,a,button)]:pointer-events-auto [&_:is(h1,h2,h3,p)]:w-fit"
      data-scene-passthrough=""
    >
      {/* PageIntro's markup, tighter on phones so the expanded player doesn't cover the title */}
      <section className="px-5 pb-10 pt-24 max-md:flex max-md:flex-col max-md:items-center max-md:text-center md:px-10 md:py-16 lg:px-14">
        <NocturnaEyebrow>{t("setsEyebrow")}</NocturnaEyebrow>
        <TitleMetal className="mt-5 max-w-4xl text-[clamp(2rem,5.5vw,3.65rem)]">
          {t("sets")}
        </TitleMetal>
        <p
          className={`nc-lead mt-6 max-w-2xl whitespace-pre-line ${empty ? "" : "max-md:hidden"}`}
        >
          {empty
            ? t("setsSoon")
            : formatSetsLead(localizedDescription || t("setsDescription"))}
        </p>
      </section>
    </main>
  );
}
