import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  Outlet,
  Link,
  createRootRouteWithContext,
  useRouter,
  useRouterState,
  HeadContent,
  Scripts,
  type ErrorComponentProps,
} from "@tanstack/react-router";
import { useEffect, type ReactNode } from "react";
import { Toaster } from "@/components/ui/sonner";
import { SiteHeader } from "@/components/jula/SiteHeader";
import { AudioPlayer, GlobalPlayerProvider } from "@/components/jula/AudioPlayer";
import { Footer } from "@/components/jula/Footer";
import { LoadingExperience } from "@/components/jula/LoadingExperience";
import { PageCurtain } from "@/components/jula/PageCurtain";
import { supabase } from "@/integrations/supabase/client";
import { I18nProvider, useI18n } from "@/lib/i18n";
import {
  completeIntro,
  getIntroState,
  introBootScript,
  introCriticalCss,
  introNoScriptCss,
  markIntroBooted,
} from "@/lib/intro";
import { useDampedScroll } from "@/lib/damped-scroll";
import { usePageTransitions } from "@/lib/page-transition";
import { useIdleRoutePrefetch } from "@/lib/prefetch";
import {
  DEFAULT_SITE_LOGO,
  DEFAULT_SITE_WORDMARK,
  siteIconUrl,
  siteWordmarkUrl,
} from "@/lib/presskit-logo-variants";
import { getSiteSettings } from "@/lib/public.functions";
import { resolveArtistName } from "@/lib/site-brand";

import appCss from "../styles.css?url";
import { reportLovableError } from "../lib/lovable-error-reporting";

function NotFoundComponent() {
  const {t}=useI18n();
  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-7xl font-bold text-foreground">404</h1>
        <h2 className="mt-4 text-xl font-semibold text-foreground">{t("pageNotFound")}</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          {t("pageNotFoundText")}
        </p>
        <div className="mt-6">
          <Link
            to="/"
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            {t("goHome")}
          </Link>
        </div>
      </div>
    </div>
  );
}

function ErrorComponent({ error, reset }: ErrorComponentProps) {
  console.error(error);
  const router = useRouter();
  const {t}=useI18n();
  useEffect(() => {
    reportLovableError(error, { boundary: "tanstack_root_error_component" });
  }, [error]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-xl font-semibold tracking-tight text-foreground">
          {t("loadError")}
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          {t("loadErrorText")}
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <button
            onClick={() => {
              router.invalidate();
              reset();
            }}
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            {t("tryAgain")}
          </button>
          <a
            href="/"
            className="inline-flex items-center justify-center rounded-md border border-input bg-background px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-accent"
          >
            {t("goHome")}
          </a>
        </div>
      </div>
    </div>
  );
}

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  loader: async ({ context }) => {
    try {
      const settings = await context.queryClient.ensureQueryData({
        queryKey: ["site-settings"],
        queryFn: () => getSiteSettings(),
        staleTime: 60_000,
      });
      const iconUrl = siteIconUrl(settings.presskit_logo_urls, settings.logo_url);
      const wordmarkUrl = siteWordmarkUrl(settings.presskit_logo_urls, settings.logo_url);
      return {
        artistName: resolveArtistName(settings.artist_name),
        wordmarkUrl: wordmarkUrl || DEFAULT_SITE_WORDMARK,
        iconUrl,
        faviconUrl: iconUrl !== DEFAULT_SITE_LOGO ? iconUrl : "/favicon.png?v=6",
      };
    } catch {
      return {
        artistName: "Tulio",
        wordmarkUrl: undefined as string | undefined,
        iconUrl: undefined as string | undefined,
        faviconUrl: "/favicon.png?v=6",
      };
    }
  },
  head: ({ matches }) => {
    const loaderData = matches?.[0]?.loaderData as
      | { artistName?: string; faviconUrl?: string }
      | undefined;
    const brand = resolveArtistName(loaderData?.artistName);
    const favicon = loaderData?.faviconUrl || "/favicon.png?v=6";
    return {
      meta: [
        { charSet: "utf-8" },
        { name: "viewport", content: "width=device-width, initial-scale=1" },
        { title: brand },
        { name: "description", content: `Site oficial de ${brand}.` },
        { name: "author", content: brand },
        { property: "og:type", content: "website" },
        { property: "og:site_name", content: brand },
        { property: "og:title", content: brand },
        {
          property: "og:description",
          content: `Site oficial de ${brand}: sets, releases, galeria e presskit.`,
        },
        { property: "og:image:alt", content: `${brand} tocando nos decks` },
        { name: "twitter:card", content: "summary_large_image" },
        { name: "twitter:title", content: brand },
        {
          name: "twitter:description",
          content: `Site oficial de ${brand}: sets, releases, galeria e presskit.`,
        },
        { name: "twitter:image:alt", content: `${brand} tocando nos decks` },
      ],
      links: [
        {
          rel: "stylesheet",
          href: appCss,
        },
        { rel: "preconnect", href: "https://fonts.googleapis.com" },
        { rel: "preconnect", href: "https://fonts.gstatic.com", crossOrigin: "anonymous" },
        {
          rel: "stylesheet",
          href: "https://fonts.googleapis.com/css2?family=Funnel+Display:wght@400;500;600&family=Fragment+Mono:ital@0;1&display=swap",
        },
        { rel: "icon", href: favicon, sizes: "32x32" },
        { rel: "apple-touch-icon", href: favicon, sizes: "180x180" },
      ],
    };
  },
  shellComponent: RootShell,
  component: RootComponent,
  notFoundComponent: NotFoundComponent,
  errorComponent: ErrorComponent,
});

function RootShell({ children }: { children: ReactNode }) {
  return (
    // The intro boot script sets <html data-intro> before hydration.
    <html lang="pt-BR" className="dark" suppressHydrationWarning>
      <head>
        <style dangerouslySetInnerHTML={{ __html: introCriticalCss }} />
        <script dangerouslySetInnerHTML={{ __html: introBootScript }} />
        <noscript dangerouslySetInnerHTML={{ __html: introNoScriptCss }} />
        <HeadContent />
      </head>
      <body>
        <I18nProvider>{children}</I18nProvider>
        <Scripts />
      </body>
    </html>
  );
}

function RootComponent() {
  const { queryClient } = Route.useRouteContext();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const privateArea = pathname === "/auth" || pathname.startsWith("/admin");
  const router = useRouter();
  useEffect(() => {
    const { data } = supabase.auth.onAuthStateChange((event) => {
      if (event !== "SIGNED_IN" && event !== "SIGNED_OUT" && event !== "USER_UPDATED") return;
      router.invalidate();
      if (event !== "SIGNED_OUT") queryClient.invalidateQueries();
    });
    return () => data.subscription.unsubscribe();
  }, [queryClient, router]);
  useEffect(() => {
    markIntroBooted();
    if (privateArea || getIntroState() === "skip") completeIntro();
    // Boot-time only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  usePageTransitions();
  useIdleRoutePrefetch();
  useDampedScroll();

  return (
    <QueryClientProvider client={queryClient}>
      <GlobalPlayerProvider>
      {!privateArea && <LoadingExperience />}
      {!privateArea && <SiteHeader />}
      <LocalizedOutlet />
      {!privateArea && <Footer />}
      {!privateArea && <AudioPlayer />}
      <PageCurtain />
      <Toaster theme="dark" />
      </GlobalPlayerProvider>
    </QueryClientProvider>
  );
}

/** Remount route content when locale changes so all copy picks up the new language. */
function LocalizedOutlet() {
  const { locale } = useI18n();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const privateArea = pathname === "/auth" || pathname.startsWith("/admin");
  return (
    <div className={privateArea ? "page-enter pb-28 md:pb-32" : "page-enter pt-[var(--site-header-h,8.15rem)] md:pt-[9.2rem]"} key={locale}>
      <Outlet />
    </div>
  );
}
