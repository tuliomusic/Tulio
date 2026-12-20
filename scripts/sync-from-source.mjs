import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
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
const copyR2 = args.has("--copy-r2");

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

function makeSupabase(url, key) {
  return createClient(url.trim().replace(/\/+$/, ""), key.trim(), {
    global: { fetch: createSupabaseFetch(key.trim()) },
    auth: { storage: undefined, persistSession: false, autoRefreshToken: false },
  });
}

const required = [
  "SOURCE_SUPABASE_URL",
  "SOURCE_SUPABASE_SERVICE_ROLE_KEY",
  "SUPABASE_URL",
  "SUPABASE_SERVICE_ROLE_KEY",
];
if (copyR2) {
  required.push(
    "SOURCE_R2_ACCOUNT_ID",
    "SOURCE_R2_ACCESS_KEY_ID",
    "SOURCE_R2_SECRET_ACCESS_KEY",
    "SOURCE_R2_BUCKET",
    "SOURCE_R2_PUBLIC_URL",
    "R2_ACCOUNT_ID",
    "R2_ACCESS_KEY_ID",
    "R2_SECRET_ACCESS_KEY",
    "R2_BUCKET",
    "R2_PUBLIC_URL",
  );
}

const missing = required.filter((name) => !process.env[name]?.trim());
if (missing.length > 0) {
  console.error(`❌ Variáveis faltando no .env: ${missing.join(", ")}`);
  process.exit(1);
}

const sourceUrl = process.env.SOURCE_SUPABASE_URL.trim().replace(/\/+$/, "");
const targetUrl = process.env.SUPABASE_URL.trim().replace(/\/+$/, "");
if (sourceUrl === targetUrl) {
  console.error("❌ SOURCE_SUPABASE_URL e SUPABASE_URL são iguais. Abortando por segurança.");
  process.exit(1);
}

const sourceDb = makeSupabase(sourceUrl, process.env.SOURCE_SUPABASE_SERVICE_ROLE_KEY);
const targetDb = makeSupabase(targetUrl, process.env.SUPABASE_SERVICE_ROLE_KEY);

const sourceR2PublicUrl = (process.env.SOURCE_R2_PUBLIC_URL?.trim() ?? "").replace(/\/+$/, "");
const targetR2PublicUrl = (process.env.R2_PUBLIC_URL?.trim() ?? "").replace(/\/+$/, "");
const CACHE_CONTROL = "public, max-age=31536000, immutable";

function makeR2Client(prefix) {
  const accountId = process.env[`${prefix}R2_ACCOUNT_ID`].trim();
  const accessKeyId = process.env[`${prefix}R2_ACCESS_KEY_ID`].trim();
  const secretAccessKey = process.env[`${prefix}R2_SECRET_ACCESS_KEY`].trim();
  const endpoint =
    process.env[`${prefix}R2_ENDPOINT`]?.trim().replace(/\/+$/, "") ||
    `https://${accountId}.r2.cloudflarestorage.com`;
  return new S3Client({
    region: "auto",
    endpoint,
    credentials: { accessKeyId, secretAccessKey },
  });
}

function rewriteR2Url(value) {
  if (!copyR2 || !sourceR2PublicUrl || !targetR2PublicUrl) return value;
  if (typeof value !== "string") return value;
  if (value.startsWith(`${sourceR2PublicUrl}/`)) {
    return `${targetR2PublicUrl}/${value.slice(sourceR2PublicUrl.length + 1)}`;
  }
  return value;
}

function rewriteRowUrls(row, columns, jsonColumns = []) {
  if (!copyR2) return row;
  const next = { ...row };
  for (const col of columns) {
    if (jsonColumns.includes(col) && next[col] && typeof next[col] === "object") {
      next[col] = JSON.parse(
        JSON.stringify(next[col], (_k, v) => (typeof v === "string" ? rewriteR2Url(v) : v)),
      );
    } else if (typeof next[col] === "string") {
      next[col] = rewriteR2Url(next[col]);
    }
  }
  return next;
}

async function copyR2BucketObjects() {
  if (!copyR2) return;
  const srcClient = makeR2Client("SOURCE_");
  const dstClient = makeR2Client("");
  const srcBucket = process.env.SOURCE_R2_BUCKET.trim();
  const dstBucket = process.env.R2_BUCKET.trim();

  console.log(`☁️  Listando objetos do R2 origem ("${srcBucket}")...`);
  const objects = [];
  let continuationToken;
  do {
    const res = await srcClient.send(
      new ListObjectsV2Command({
        Bucket: srcBucket,
        ContinuationToken: continuationToken,
      }),
    );
    for (const item of res.Contents ?? []) {
      if (item.Key) objects.push({ key: item.Key, size: Number(item.Size ?? 0) });
    }
    continuationToken = res.IsTruncated ? res.NextContinuationToken : undefined;
  } while (continuationToken);

  console.log(`🔎 Encontrados ${objects.length} objetos no R2 origem.`);
  let copied = 0;
  let skipped = 0;

  for (let i = 0; i < objects.length; i++) {
    const obj = objects[i];
    const tag = `[${String(i + 1).padStart(3, "0")}/${String(objects.length).padStart(3, "0")}]`;
    let existsSame = false;
    try {
      const head = await dstClient.send(new HeadObjectCommand({ Bucket: dstBucket, Key: obj.key }));
      existsSame = obj.size > 0 && Number(head.ContentLength ?? -1) === obj.size;
    } catch {
      existsSame = false;
    }
    if (existsSame) {
      skipped++;
      continue;
    }
    if (dryRun) {
      copied++;
      console.log(`${tag} [dry-run] Copiaria R2: ${obj.key}`);
      continue;
    }
    const got = await srcClient.send(new GetObjectCommand({ Bucket: srcBucket, Key: obj.key }));
    const bytes = Buffer.from(await got.Body.transformToByteArray());
    await dstClient.send(
      new PutObjectCommand({
        Bucket: dstBucket,
        Key: obj.key,
        Body: bytes,
        ContentType: got.ContentType || "application/octet-stream",
        CacheControl: got.CacheControl || CACHE_CONTROL,
      }),
    );
    copied++;
    console.log(`${tag} ✅ R2 copiado: ${obj.key}`);
  }
  console.log(`☁️  R2 resumo: ${copied} copiados, ${skipped} já existentes.\n`);
}

async function fetchAll(client, table, orderCol = "id") {
  const rows = [];
  const pageSize = 1000;
  let from = 0;
  while (true) {
    const { data, error } = await client
      .from(table)
      .select("*")
      .order(orderCol, { ascending: true })
      .range(from, from + pageSize - 1);
    if (error) throw new Error(`Erro lendo ${table}: ${error.message}`);
    if (!data || data.length === 0) break;
    rows.push(...data);
    if (data.length < pageSize) break;
    from += pageSize;
  }
  return rows;
}

async function upsertSimple(table, conflictCol, urlCols = [], options = {}) {
  const rows = await fetchAll(sourceDb, table, options.orderCol ?? conflictCol);
  const prepared = rows.map((row) => {
    const cleaned = rewriteRowUrls(row, urlCols, options.jsonCols ?? []);
    if (options.omitId) {
      const { id: _id, ...rest } = cleaned;
      return rest;
    }
    return cleaned;
  });

  if (dryRun) {
    console.log(`   [dry-run] ${table}: faria upsert de ${prepared.length} registro(s).`);
    return prepared.length;
  }
  if (prepared.length === 0) {
    console.log(`   ℹ️  ${table}: 0 registros na origem.`);
    return 0;
  }

  for (let i = 0; i < prepared.length; i += 200) {
    const chunk = prepared.slice(i, i + 200);
    const { error } = await targetDb
      .from(table)
      .upsert(chunk, { onConflict: conflictCol });
    if (error) throw new Error(`Erro em ${table}: ${error.message}`);
  }
  console.log(`   ✅ ${table}: ${prepared.length} registro(s) sincronizado(s).`);
  return prepared.length;
}

/**
 * Tables that have a secondary UNIQUE column besides `id` (seeded SQL rows in target
 * may share the unique key with a different UUID). Match by `id` first, then secondary key.
 */
async function upsertWithUniqueKey(table, uniqueCol, urlCols = [], orderCol = "id") {
  const sourceRows = await fetchAll(sourceDb, table, orderCol);
  const targetRows = await fetchAll(targetDb, table, orderCol);
  const targetById = new Map(targetRows.map((r) => [r.id, r]));
  const targetByUnique = new Map(
    targetRows.filter((r) => r[uniqueCol] != null).map((r) => [r[uniqueCol], r]),
  );

  let inserted = 0;
  let updated = 0;

  for (const rawRow of sourceRows) {
    const row = rewriteRowUrls(rawRow, urlCols);
    const matchById = targetById.get(row.id);
    const matchByUnique = row[uniqueCol] != null ? targetByUnique.get(row[uniqueCol]) : undefined;

    if (matchById) {
      updated++;
      if (!dryRun) {
        const { id: _id, ...fields } = row;
        const { error } = await targetDb.from(table).update(fields).eq("id", row.id);
        if (error) throw new Error(`Erro atualizando ${table}(${row.id}): ${error.message}`);
      }
    } else if (matchByUnique) {
      updated++;
      if (!dryRun) {
        const { id: _id, ...fields } = row;
        const { error } = await targetDb.from(table).update(fields).eq("id", matchByUnique.id);
        if (error) {
          throw new Error(`Erro atualizando ${table}(${matchByUnique.id}): ${error.message}`);
        }
      }
    } else {
      inserted++;
      if (!dryRun) {
        const { error } = await targetDb.from(table).insert(row);
        if (error) throw new Error(`Erro inserindo ${table}(${row.id}): ${error.message}`);
      }
    }
  }

  console.log(
    `   ${dryRun ? "[dry-run] " : "✅ "}${table}: ${inserted} novo(s), ${updated} atualizado(s).`,
  );
  return sourceRows.length;
}

if (dryRun) console.log("🧪 Modo --dry-run ativo: nenhuma alteração será gravada.\n");
if (copyR2) await copyR2BucketObjects();

console.log("🗄️  Copiando registros da origem para o destino (pulando profiles, user_roles e app_secrets)...");
await upsertSimple("site_settings", "singleton_key", ["logo_url", "presskit_logo_urls"], {
  orderCol: "singleton_key",
  omitId: true,
  jsonCols: ["presskit_logo_urls"],
});
await upsertSimple(
  "tulio_home",
  "singleton_key",
  ["section1_image_url", "section1_right_image_url", "hero_image_url"],
  { orderCol: "singleton_key" },
);
await upsertSimple("parties", "id");
await upsertWithUniqueKey("tulio_media", "public_url", ["public_url", "poster_url"]);
await upsertSimple("media", "id", ["public_url", "poster_url"]);
await upsertWithUniqueKey("sets", "soundcloud_url", ["cover_url", "audio_url"]);
await upsertWithUniqueKey("live_sets", "youtube_id", ["cover_url"]);
await upsertSimple("releases", "id", ["cover_url", "download_url"]);
await upsertSimple("release_links", "id");
await upsertSimple("release_sections", "id", ["image_url"]);
await upsertSimple("tracks", "id", ["cover_url", "audio_url"]);
await upsertSimple("upcoming_dates", "id", ["image_url", "ticket_image_url"]);

console.log("\n🎉 Sincronização concluída.");
