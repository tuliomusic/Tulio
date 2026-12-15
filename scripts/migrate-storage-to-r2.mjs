import { existsSync, readFileSync } from "node:fs";
import { extname, join } from "node:path";
import {
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { createClient } from "@supabase/supabase-js";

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
const skipCopy = args.has("--skip-copy");
const skipDb = args.has("--skip-db");

const required = [
  "SUPABASE_URL",
  "SUPABASE_SERVICE_ROLE_KEY",
  "R2_ACCOUNT_ID",
  "R2_ACCESS_KEY_ID",
  "R2_SECRET_ACCESS_KEY",
  "R2_BUCKET",
  "R2_PUBLIC_URL",
];

const missing = required.filter((name) => !process.env[name]?.trim());
if (missing.length > 0) {
  console.error(`❌ Variáveis faltando no .env: ${missing.join(", ")}`);
  process.exit(1);
}

const SUPABASE_BUCKET = "site-media";
const CACHE_CONTROL = "public, max-age=31536000, immutable";
const supabaseUrl = process.env.SUPABASE_URL.trim().replace(/\/+$/, "");
const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY.trim();
const r2AccountId = process.env.R2_ACCOUNT_ID.trim();
const r2AccessKeyId = process.env.R2_ACCESS_KEY_ID.trim();
const r2SecretAccessKey = process.env.R2_SECRET_ACCESS_KEY.trim();
const r2Bucket = process.env.R2_BUCKET.trim();
const r2PublicUrl = process.env.R2_PUBLIC_URL.trim().replace(/\/+$/, "");
const r2Endpoint =
  process.env.R2_ENDPOINT?.trim().replace(/\/+$/, "") ||
  `https://${r2AccountId}.r2.cloudflarestorage.com`;

function createSupabaseFetch(supabaseKey) {
  const isOpaqueKey =
    supabaseKey.startsWith("sb_publishable_") || supabaseKey.startsWith("sb_secret_");
  return (input, init) => {
    const headers = new Headers(
      typeof Request !== "undefined" && input instanceof Request ? input.headers : undefined,
    );
    if (init?.headers) {
      new Headers(init.headers).forEach((value, key) => headers.set(key, key === "apikey" ? supabaseKey : value));
    }
    if (isOpaqueKey && headers.get("Authorization") === `Bearer ${supabaseKey}`) {
      headers.delete("Authorization");
    }
    headers.set("apikey", supabaseKey);
    return fetch(input, { ...init, headers });
  };
}

const supabase = createClient(supabaseUrl, supabaseServiceKey, {
  global: { fetch: createSupabaseFetch(supabaseServiceKey) },
  auth: { storage: undefined, persistSession: false, autoRefreshToken: false },
});

const r2 = new S3Client({
  region: "auto",
  endpoint: r2Endpoint,
  credentials: { accessKeyId: r2AccessKeyId, secretAccessKey: r2SecretAccessKey },
});

const MIME_BY_EXT = {
  ".mp4": "video/mp4",
  ".mov": "video/quicktime",
  ".webm": "video/webm",
  ".webp": "image/webp",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".avif": "image/avif",
  ".gif": "image/gif",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
};

function guessMime(path, metadataMime) {
  if (metadataMime && metadataMime !== "application/octet-stream") return metadataMime;
  return MIME_BY_EXT[extname(path).toLowerCase()] ?? "application/octet-stream";
}

function formatMB(bytes) {
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

async function listAllSupabaseFiles(prefix = "") {
  const files = [];
  let offset = 0;
  const pageSize = 1000;

  while (true) {
    const { data, error } = await supabase.storage
      .from(SUPABASE_BUCKET)
      .list(prefix, { limit: pageSize, offset, sortBy: { column: "name", order: "asc" } });
    if (error) throw error;
    if (!data || data.length === 0) break;

    for (const item of data) {
      if (!item.name || item.name === ".emptyFolderPlaceholder") continue;
      const fullPath = prefix ? `${prefix}/${item.name}` : item.name;
      if (item.id === null) {
        const nested = await listAllSupabaseFiles(fullPath);
        files.push(...nested);
      } else {
        files.push({
          path: fullPath,
          size: Number(item.metadata?.size ?? 0),
          mime: guessMime(fullPath, item.metadata?.mimetype),
        });
      }
    }

    if (data.length < pageSize) break;
    offset += data.length;
  }

  return files;
}

async function existsInR2WithSameSize(key, expectedSize) {
  try {
    const head = await r2.send(new HeadObjectCommand({ Bucket: r2Bucket, Key: key }));
    if (expectedSize <= 0) return true;
    return Number(head.ContentLength ?? -1) === expectedSize;
  } catch {
    return false;
  }
}

async function copyStorageToR2() {
  console.log(`📦 Listando arquivos do bucket "${SUPABASE_BUCKET}" no Supabase...`);
  const files = await listAllSupabaseFiles();
  const totalBytes = files.reduce((acc, f) => acc + f.size, 0);
  console.log(`🔎 Encontrados ${files.length} arquivos (${formatMB(totalBytes)}).`);

  let copied = 0;
  let skipped = 0;
  let failed = 0;

  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    const tag = `[${String(i + 1).padStart(3, "0")}/${String(files.length).padStart(3, "0")}]`;
    const alreadyThere = await existsInR2WithSameSize(file.path, file.size);
    if (alreadyThere) {
      skipped++;
      console.log(`${tag} ⏭️  Já existe no R2: ${file.path}`);
      continue;
    }

    if (dryRun) {
      copied++;
      console.log(`${tag} [dry-run] Copiaria: ${file.path} (${formatMB(file.size)}, ${file.mime})`);
      continue;
    }

    try {
      const { data: blob, error } = await supabase.storage
        .from(SUPABASE_BUCKET)
        .download(file.path);
      if (error || !blob) throw error ?? new Error("Download vazio");

      const body = Buffer.from(await blob.arrayBuffer());
      await r2.send(
        new PutObjectCommand({
          Bucket: r2Bucket,
          Key: file.path,
          Body: body,
          ContentType: file.mime,
          CacheControl: CACHE_CONTROL,
        }),
      );
      copied++;
      console.log(`${tag} ✅ Copiado: ${file.path} (${formatMB(body.byteLength)})`);
    } catch (err) {
      failed++;
      console.error(`${tag} ❌ Erro ao copiar ${file.path}:`, err instanceof Error ? err.message : err);
    }
  }

  console.log(
    `\n📊 Resumo da cópia: ${copied} copiados, ${skipped} já existentes, ${failed} falhas.`,
  );
  if (failed > 0) {
    throw new Error(`${failed} arquivo(s) falharam na cópia. Rode novamente antes de atualizar o banco.`);
  }
}

const supabasePrefix = `${supabaseUrl}/storage/v1/object/public/${SUPABASE_BUCKET}/`;

function rewriteUrl(value) {
  if (typeof value !== "string" || !value.includes(`/storage/v1/object/public/${SUPABASE_BUCKET}/`)) {
    return value;
  }
  if (value.startsWith(supabasePrefix)) {
    return `${r2PublicUrl}/${value.slice(supabasePrefix.length)}`;
  }
  // Handle any alternate Supabase URL format pointing to the same project bucket
  return value.replace(
    new RegExp(`^https?://[^/]+/storage/v1/object/public/${SUPABASE_BUCKET}/`),
    `${r2PublicUrl}/`,
  );
}

function rewriteJsonValue(value) {
  if (typeof value === "string") return rewriteUrl(value);
  if (Array.isArray(value)) return value.map(rewriteJsonValue);
  if (value && typeof value === "object") {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = rewriteJsonValue(v);
    return out;
  }
  return value;
}

async function updateTableUrls(table, pkColumn, urlColumns, options = {}) {
  const selectCols = [pkColumn, ...urlColumns, ...(options.extraSelect ?? [])].join(", ");
  const { data: rows, error } = await supabase.from(table).select(selectCols);
  if (error) {
    console.warn(`⚠️  Pulando tabela "${table}": ${error.message}`);
    return 0;
  }
  let updated = 0;
  for (const row of rows ?? []) {
    const patch = {};
    for (const col of urlColumns) {
      const current = row[col];
      const next =
        options.jsonColumns?.includes(col) ? rewriteJsonValue(current) : rewriteUrl(current);
      if (JSON.stringify(next) !== JSON.stringify(current)) {
        patch[col] = next;
      }
    }
    if (options.setBucketOnPublicUrlChange && patch.public_url && row.storage_bucket !== "r2") {
      patch.storage_bucket = "r2";
    }
    if (Object.keys(patch).length === 0) continue;
    updated++;
    if (dryRun) {
      console.log(`   [dry-run] ${table}.${row[pkColumn]}:`, patch);
    } else {
      const { error: upErr } = await supabase
        .from(table)
        .update(patch)
        .eq(pkColumn, row[pkColumn]);
      if (upErr) throw upErr;
    }
  }
  console.log(`🗄️  ${table}: ${updated} registro(s) ${dryRun ? "a atualizar" : "atualizado(s)"}.`);
  return updated;
}

async function updateDatabaseUrls() {
  console.log("\n🗄️  Atualizando URLs do banco para apontar para o R2...");
  let total = 0;
  total += await updateTableUrls("tulio_media", "id", ["public_url", "poster_url"], {
    extraSelect: ["storage_bucket"],
    setBucketOnPublicUrlChange: true,
  });
  total += await updateTableUrls("media", "id", ["public_url", "poster_url"], {
    extraSelect: ["storage_bucket"],
    setBucketOnPublicUrlChange: true,
  });
  total += await updateTableUrls("tulio_home", "singleton_key", [
    "section1_image_url",
    "section1_right_image_url",
    "hero_image_url",
  ]);
  total += await updateTableUrls(
    "site_settings",
    "id",
    ["logo_url", "presskit_logo_urls"],
    { jsonColumns: ["presskit_logo_urls"] },
  );
  total += await updateTableUrls("releases", "id", ["cover_url", "download_url"]);
  total += await updateTableUrls("release_sections", "id", ["image_url"]);
  total += await updateTableUrls("sets", "id", ["cover_url", "audio_url"]);
  total += await updateTableUrls("live_sets", "id", ["cover_url"]);
  total += await updateTableUrls("tracks", "id", ["cover_url", "audio_url"]);
  total += await updateTableUrls("upcoming_dates", "id", ["image_url", "ticket_image_url"]);
  console.log(`\n✨ Total de registros no banco ${dryRun ? "a atualizar" : "atualizados"}: ${total}.`);
}

if (dryRun) console.log("🧪 Modo --dry-run ativo: nenhuma alteração será gravada.\n");
if (!skipCopy) await copyStorageToR2();
if (!skipDb) await updateDatabaseUrls();
console.log("\n🎉 Processo concluído.");
