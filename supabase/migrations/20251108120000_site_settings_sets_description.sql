-- Ensure sets_description, singleton 'main' row in site_settings, and legacy bucket exist on fresh DBs.
ALTER TABLE public.site_settings
  ADD COLUMN IF NOT EXISTS sets_description text;

INSERT INTO public.site_settings (
  singleton_key,
  artist_name,
  release_title,
  release_body,
  player_enabled,
  player_shuffle,
  sets_shuffle
) VALUES (
  'main',
  'TULIO',
  'Release',
  '',
  false,
  false,
  false
)
ON CONFLICT (singleton_key) DO NOTHING;

INSERT INTO storage.buckets (id, name, public)
VALUES ('site-media', 'site-media', true)
ON CONFLICT (id) DO NOTHING;
