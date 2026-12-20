-- Multi-site dynamic translations stored alongside CMS content (pt -> en, es, fr, de, nl).
ALTER TABLE public.site_settings
  ADD COLUMN IF NOT EXISTS translations jsonb DEFAULT '{}'::jsonb;

ALTER TABLE public.tulio_home
  ADD COLUMN IF NOT EXISTS translations jsonb DEFAULT '{}'::jsonb;

ALTER TABLE public.upcoming_dates
  ADD COLUMN IF NOT EXISTS translations jsonb DEFAULT '{}'::jsonb;

ALTER TABLE public.sets
  ADD COLUMN IF NOT EXISTS translations jsonb DEFAULT '{}'::jsonb;

ALTER TABLE public.live_sets
  ADD COLUMN IF NOT EXISTS translations jsonb DEFAULT '{}'::jsonb;

ALTER TABLE public.releases
  ADD COLUMN IF NOT EXISTS translations jsonb DEFAULT '{}'::jsonb;

ALTER TABLE public.release_sections
  ADD COLUMN IF NOT EXISTS translations jsonb DEFAULT '{}'::jsonb;
