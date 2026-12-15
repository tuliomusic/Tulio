import { cn } from "@/lib/utils";

/**
 * MP4 capa when `poster_url` is missing: usa `preload="metadata"` + `#t=0.2`
 * para não baixar o vídeo inteiro (20–44 MB) no Desktop só para desenhar a capa.
 */
export function VideoPosterCover({
  src,
  alt,
  className,
}: {
  src: string;
  alt: string;
  className?: string;
}) {
  const posterSrc = src && !src.includes("#") ? `${src}#t=0.2` : src;
  return (
    <video
      src={posterSrc}
      muted
      playsInline
      preload="metadata"
      className={cn(className, "pointer-events-none")}
      aria-label={alt}
      onLoadedData={(event) => {
        const video = event.currentTarget;
        try {
          const t = Number.isFinite(video.duration)
            ? Math.min(0.35, Math.max(0, video.duration - 0.05))
            : 0.1;
          if (Math.abs(video.currentTime - t) > 0.05) video.currentTime = t;
        } catch {
          // ignore seek errors on very short clips
        }
      }}
    />
  );
}
