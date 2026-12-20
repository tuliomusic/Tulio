import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { SocialBar, type SocialUrls } from "@/components/jula/SocialBar";
import { TulioWordmark } from "@/components/tulio/TulioWordmark";
import { useI18n } from "@/lib/i18n";
import { getTulioHome, tulioHomeDefaults } from "@/lib/public.functions";
import { useSiteBrand } from "@/lib/use-site-brand";

export function Footer() {
  const { t } = useI18n();
  const { artistName } = useSiteBrand();
  const { data: home } = useQuery({
    queryKey: ["tulio-home"],
    queryFn: () => getTulioHome(),
  });
  const links: SocialUrls = home ? { ...tulioHomeDefaults, ...home } : tulioHomeDefaults;
  const year = new Date().getFullYear();
  const isDefaultTulio = artistName === "Tulio";

  return (
    <footer className="nc-grid-border-t bg-black px-5 md:px-10">
      {/* Same pad above the logo and below the copyright */}
      <div className="pt-8 pb-8 md:pt-10 md:pb-10">
        <Link to="/" aria-label={artistName} className="mx-auto block w-fit text-white">
          <TulioWordmark className="text-[clamp(0.96rem,2.4vw,1.7rem)]" />
        </Link>
        <div className="mx-auto mt-6 max-w-3xl md:mt-8">
          <SocialBar links={links} spread footer showEmail={false} />
        </div>
        <p className="mx-auto mt-6 max-w-md text-center font-mono text-[9px] leading-relaxed tracking-[0.04em] text-white/40 md:mt-8">
          Copyright{" "}
          {/* Hidden admin entry: reads as plain copyright text */}
          <Link to="/auth" className="text-inherit no-underline">
            {artistName}
          </Link>
          {isDefaultTulio ? " Music" : ""} - {year}. {t("rightsReserved")}
        </p>
      </div>
    </footer>
  );
}
