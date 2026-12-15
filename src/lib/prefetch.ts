import { useRouter } from "@tanstack/react-router";
import { useEffect } from "react";
import { onIntroDone } from "@/lib/intro";

/** Public pages warmed after the intro (incl. home, so the logo link opens it without waiting on
 * its data). Admin/Auth are intentionally excluded. */
const PUBLIC_ROUTES = ["/galeria", "/sets", "/live-sets", "/releases", "/presskit", "/"] as const;

type ConnectionInfo = { saveData?: boolean; effectiveType?: string };

function connection() {
  return (navigator as Navigator & { connection?: ConnectionInfo }).connection;
}

/** Respect data saver and very slow connections: skip proactive prefetching entirely. */
function isConstrained() {
  const info = connection();
  return info?.saveData === true || /(^|-)2g$/.test(info?.effectiveType ?? "");
}

function whenIdle(callback: () => void) {
  if (typeof window.requestIdleCallback === "function") {
    const id = window.requestIdleCallback(callback, { timeout: 4000 });
    return () => window.cancelIdleCallback(id);
  }
  const id = window.setTimeout(callback, 800);
  return () => window.clearTimeout(id);
}

/**
 * After the intro finishes and the browser is idle, preload the other public routes one at a
 * time (JS chunks + loader data land in the router cache), so navigating to them is instant.
 * Media files (photos/videos) are NOT downloaded upfront — they load only when the user opens
 * the route.
 */
export function useIdleRoutePrefetch() {
  const router = useRouter();

  useEffect(() => {
    let cancelled = false;
    let cancelIdle = () => {};

    const stopWaiting = onIntroDone(() => {
      if (isConstrained()) return;
      const queue = PUBLIC_ROUTES.filter((to) => to !== router.state.location.pathname);
      const next = () => {
        cancelIdle = whenIdle(async () => {
          const to = queue.shift();
          if (!to || cancelled) return;
          try {
            await router.preloadRoute({ to });
          } catch {
            // Preloading is best-effort; the page will simply load on navigation.
          }
          if (!cancelled) next();
        });
      };
      next();
    });

    return () => {
      cancelled = true;
      stopWaiting();
      cancelIdle();
    };
  }, [router]);
}
