import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createClient } from "@supabase/supabase-js";
import postgres from "postgres";

function loadEnv() {
  const envPath = join(process.cwd(), ".env");
  if (!existsSync(envPath)) return;
  if (typeof process.loadEnvFile === "function") {
    process.loadEnvFile(envPath);
    return;
  }
  const lines = readFileSync(envPath, "utf8").split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (!(key in process.env)) process.env[key] = value;
  }
}

loadEnv();

const args = new Set(process.argv.slice(2));
const dryRun = args.has("--dry-run");
const cleanClone = args.has("--clean-clone");
const skipMigrations = args.has("--skip-migrations");

function createSupabaseFetch(supabaseKey) {
  const isOpaqueKey =
    supabaseKey.startsWith("sb_publishable_") || supabaseKey.startsWith("sb_secret_");
  return (input, init) => {
    const headers = new Headers(
      typeof Request !== "undefined" && input instanceof Request ? input.headers : undefined,
    );
    if (init?.headers) {
      new Headers(init.headers).forEach((value, key) =>
        headers.set(key, key === "apikey" ? supabaseKey : value),
      );
    }
    if (isOpaqueKey && headers.get("Authorization") === `Bearer ${supabaseKey}`) {
      headers.delete("Authorization");
    }
    headers.set("apikey", supabaseKey);
    return fetch(input, { ...init, headers });
  };
}

function makeSupabaseAdmin(url, key) {
  return createClient(url.trim().replace(/\/+$/, ""), key.trim(), {
    global: { fetch: createSupabaseFetch(key.trim()) },
    auth: { storage: undefined, persistSession: false, autoRefreshToken: false },
  });
}

const required = [
  "SUPABASE_URL",
  "SUPABASE_SERVICE_ROLE_KEY",
  "ADMIN_SYNTHETIC_EMAIL",
  "ADMIN_AUTH_PASSWORD",
  "ADMIN_PANEL_PASSWORD",
];
if (!skipMigrations) required.push("DATABASE_URL");

const missing = required.filter((name) => !process.env[name]?.trim());
if (missing.length > 0) {
  console.error(`❌ Variáveis faltando no .env: ${missing.join(", ")}`);
  process.exit(1);
}

const supabaseUrl = process.env.SUPABASE_URL.trim();
const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY.trim();
const adminEmail = process.env.ADMIN_SYNTHETIC_EMAIL.trim();
const adminAuthPassword = process.env.ADMIN_AUTH_PASSWORD.trim();
const adminPanelPassword = process.env.ADMIN_PANEL_PASSWORD.trim();
const presskitPassword = process.env.PRESSKIT_PASSWORD?.trim() ?? "";

const targetAdmin = makeSupabaseAdmin(supabaseUrl, supabaseServiceKey);

async function runMigrations() {
  const migrationsDir = join(process.cwd(), "drizzle", "migrations");
  const files = readdirSync(migrationsDir)
    .filter((file) => file.endsWith(".sql"))
    .sort();

  const databaseUrl = process.env.DATABASE_URL.trim();
  const sql = postgres(databaseUrl, {
    ssl: databaseUrl.includes("localhost") || databaseUrl.includes("127.0.0.1") ? false : "require",
    max: 1,
  });

  try {
    console.log(`🗄️  Verificando ${files.length} migrations em drizzle/migrations/...`);
    if (!dryRun) {
      await sql.unsafe(`
        CREATE TABLE IF NOT EXISTS public._site_migrations (
          filename text PRIMARY KEY,
          applied_at timestamptz NOT NULL DEFAULT now()
        );
      `);
    }

    const appliedRows = dryRun
      ? []
      : await sql`SELECT filename FROM public._site_migrations`.catch(() => []);
    const applied = new Set(appliedRows.map((row) => row.filename));

    let count = 0;
    for (const file of files) {
      if (applied.has(file)) continue;
      count++;
      if (dryRun) {
        console.log(`   [dry-run] Aplicaria migration: ${file}`);
        continue;
      }
      const query = readFileSync(join(migrationsDir, file), "utf8");
      await sql.begin(async (tx) => {
        await tx.unsafe(query);
        await tx`INSERT INTO public._site_migrations (filename) VALUES (${file}) ON CONFLICT DO NOTHING`;
      });
      console.log(`   ✅ ${file}`);
    }

    if (count === 0) {
      console.log("   ℹ️  Todas as migrations já estavam aplicadas.");
    }

    if (!dryRun) {
      await sql.unsafe(`
        ALTER TABLE public.site_settings
        ADD COLUMN IF NOT EXISTS sets_description text;
      `);
    }
  } finally {
    await sql.end();
  }
}

async function ensureAdminUser() {
  console.log(`\n🔐 Configurando usuário Admin (${adminEmail}) e segredos...`);
  if (dryRun) {
    console.log("   [dry-run] Criaria/atualizaria usuário Auth + profiles + user_roles + app_secrets.");
    return;
  }

  let userId = null;
  let page = 1;
  while (!userId) {
    const { data, error } = await targetAdmin.auth.admin.listUsers({ page, perPage: 200 });
    if (error) throw error;
    const match = (data.users ?? []).find(
      (u) => (u.email ?? "").toLowerCase() === adminEmail.toLowerCase(),
    );
    if (match) {
      userId = match.id;
      const { error: updErr } = await targetAdmin.auth.admin.updateUserById(userId, {
        password: adminAuthPassword,
        email_confirm: true,
      });
      if (updErr) throw updErr;
      console.log("   ✅ Usuário Auth existente atualizado.");
      break;
    }
    if (!data.users || data.users.length < 200) break;
    page++;
  }

  if (!userId) {
    const { data: created, error } = await targetAdmin.auth.admin.createUser({
      email: adminEmail,
      password: adminAuthPassword,
      email_confirm: true,
    });
    if (error || !created.user) throw error ?? new Error("Falha ao criar usuário admin.");
    userId = created.user.id;
    console.log("   ✅ Usuário Auth criado.");
  }

  const { data: existingProfile, error: profileLookupErr } = await targetAdmin
    .from("profiles")
    .select("id, username")
    .eq("id", userId)
    .maybeSingle();
  if (profileLookupErr) throw profileLookupErr;

  if (!existingProfile) {
    const { data: adminTaken } = await targetAdmin
      .from("profiles")
      .select("id")
      .eq("username", "admin")
      .maybeSingle();
    const username = adminTaken ? `admin-${userId.slice(0, 8)}` : "admin";
    const { error: profileErr } = await targetAdmin.from("profiles").insert({
      id: userId,
      username,
      display_name: "Admin",
      updated_at: new Date().toISOString(),
    });
    if (profileErr) throw profileErr;
  } else {
    const { error: profileUpdErr } = await targetAdmin
      .from("profiles")
      .update({ updated_at: new Date().toISOString() })
      .eq("id", userId);
    if (profileUpdErr) throw profileUpdErr;
  }

  const { error: roleErr } = await targetAdmin
    .from("user_roles")
    .upsert({ user_id: userId, role: "admin" }, { onConflict: "user_id,role" });
  if (roleErr) throw roleErr;

  const secrets = [
    {
      key: "admin_panel_password",
      value: adminPanelPassword,
      updated_at: new Date().toISOString(),
    },
    ...(presskitPassword
      ? [
          {
            key: "presskit_password",
            value: presskitPassword,
            updated_at: new Date().toISOString(),
          },
        ]
      : []),
  ];
  const { error: secretErr } = await targetAdmin.from("app_secrets").upsert(secrets);
  if (secretErr) throw secretErr;

  const { error: settingsErr } = await targetAdmin.from("site_settings").upsert(
    {
      singleton_key: "main",
      artist_name: "Artista",
      release_title: "Release",
      release_body: "",
      player_enabled: false,
      player_shuffle: false,
      sets_shuffle: false,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "singleton_key", ignoreDuplicates: true },
  );
  if (settingsErr) throw settingsErr;

  console.log("   ✅ Perfil admin, role e app_secrets configurados.");
}

async function fetchSourceStructuralConfig() {
  const sourceUrl = process.env.SOURCE_SUPABASE_URL?.trim();
  const sourceKey = process.env.SOURCE_SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!sourceUrl || !sourceKey) return null;

  console.log("\n📋 Lendo estrutura de configuração da Base 1 (sem mídias/músicas)...");
  const source = makeSupabaseAdmin(sourceUrl, sourceKey);
  const [settingsRes, homeRes] = await Promise.all([
    source
      .from("site_settings")
      .select("presskit_rider, player_shuffle, sets_shuffle")
      .eq("singleton_key", "main")
      .maybeSingle(),
    source
      .from("tulio_home")
      .select("hero_title, social_order")
      .eq("singleton_key", "main")
      .maybeSingle(),
  ]);
  if (settingsRes.error) console.warn(`   ⚠️ site_settings origem: ${settingsRes.error.message}`);
  if (homeRes.error) console.warn(`   ⚠️ tulio_home origem: ${homeRes.error.message}`);

  return {
    presskit_rider: settingsRes.data?.presskit_rider ?? null,
    player_shuffle: settingsRes.data?.player_shuffle ?? false,
    sets_shuffle: settingsRes.data?.sets_shuffle ?? false,
    hero_title: homeRes.data?.hero_title ?? "Trajetória",
    social_order: homeRes.data?.social_order ?? null,
  };
}

async function prepareCleanClone() {
  console.log("\n🧹 Preparando clone limpo (removendo mídias/músicas/textos do Tulio)...");
  const sourceConfig = await fetchSourceStructuralConfig();

  const tablesToClear = [
    "release_links",
    "releases",
    "release_sections",
    "sets",
    "live_sets",
    "tracks",
    "tulio_media",
    "media",
    "parties",
    "upcoming_dates",
  ];

  for (const table of tablesToClear) {
    if (dryRun) {
      console.log(`   [dry-run] Limparia tabela: ${table}`);
      continue;
    }
    const { error } = await targetAdmin.from(table).delete().not("id", "is", null);
    if (error) console.warn(`   ⚠️ ${table}: ${error.message}`);
    else console.log(`   ✅ ${table} limpa.`);
  }

  if (dryRun) {
    console.log("   [dry-run] Zeraria URLs/textos do Tulio em tulio_home e site_settings.");
    return;
  }

  const { error: homeErr } = await targetAdmin
    .from("tulio_home")
    .upsert(
      {
        singleton_key: "main",
        section1_image_url: null,
        section1_right_image_url: null,
        section1_image_alt: "",
        hero_title: sourceConfig?.hero_title ?? "Trajetória",
        hero_body: "",
        hero_image_url: null,
        booking_email: null,
        facebook_url: null,
        x_url: null,
        tiktok_url: null,
        youtube_url: null,
        soundcloud_url: null,
        bandcamp_url: null,
        instagram_url: null,
        spotify_url: null,
        beatport_url: null,
        social_order: sourceConfig?.social_order ?? null,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "singleton_key" },
    );
  if (homeErr) throw homeErr;

  const { error: settingsErr } = await targetAdmin
    .from("site_settings")
    .update({
      artist_name: "Artista",
      release_title: "Release",
      release_body: "",
      logo_url: null,
      presskit_logo_urls: null,
      presskit_rider: sourceConfig?.presskit_rider ?? null,
      player_shuffle: sourceConfig?.player_shuffle ?? false,
      sets_shuffle: sourceConfig?.sets_shuffle ?? false,
      sets_description: null,
      instagram_url: null,
      soundcloud_url: null,
      spotify_url: null,
      youtube_url: null,
      bandcamp_url: null,
      updated_at: new Date().toISOString(),
    })
    .eq("singleton_key", "main");
  if (settingsErr) console.warn(`   ⚠️ site_settings update: ${settingsErr.message}`);

  console.log("   ✅ Base limpa e pronta para o novo artista subir mídias pelo /admin.");
}

if (dryRun) console.log("🧪 Modo --dry-run ativo: nenhuma alteração será gravada.\n");
if (!skipMigrations) await runMigrations();
await ensureAdminUser();
if (cleanClone) await prepareCleanClone();
console.log("\n🎉 Bootstrap concluído.");
