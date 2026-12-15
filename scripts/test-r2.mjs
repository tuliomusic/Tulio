import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  DeleteObjectCommand,
  HeadBucketCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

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

const required = [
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

const accountId = process.env.R2_ACCOUNT_ID.trim();
const accessKeyId = process.env.R2_ACCESS_KEY_ID.trim();
const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY.trim();
const bucket = process.env.R2_BUCKET.trim();
const publicUrl = process.env.R2_PUBLIC_URL.trim().replace(/\/+$/, "");
const endpoint =
  process.env.R2_ENDPOINT?.trim().replace(/\/+$/, "") ||
  `https://${accountId}.r2.cloudflarestorage.com`;

const client = new S3Client({
  region: "auto",
  endpoint,
  credentials: { accessKeyId, secretAccessKey },
});

const testKey = `_healthcheck/r2-test-${Date.now()}.txt`;
const testBody = `r2-ok-${new Date().toISOString()}`;

console.log(`🔎 Testando bucket "${bucket}" em ${endpoint}...`);

try {
  await client.send(new HeadBucketCommand({ Bucket: bucket }));
  const listed = await client.send(new ListObjectsV2Command({ Bucket: bucket, MaxKeys: 1 }));
  console.log(
    `✅ Conexão S3 OK (objetos retornados na amostra: ${listed.KeyCount ?? 0}).`,
  );

  const putCmd = new PutObjectCommand({
    Bucket: bucket,
    Key: testKey,
    ContentType: "text/plain; charset=utf-8",
    CacheControl: "public, max-age=31536000, immutable",
  });
  const presignedPut = await getSignedUrl(client, putCmd, { expiresIn: 300 });
  const putRes = await fetch(presignedPut, {
    method: "PUT",
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "public, max-age=31536000, immutable",
    },
    body: testBody,
  });
  if (!putRes.ok) {
    throw new Error(`Upload via presigned PUT falhou com HTTP ${putRes.status}`);
  }
  console.log("✅ Upload via presigned PUT OK.");

  const objectUrl = `${publicUrl}/${testKey}`;
  const getRes = await fetch(objectUrl, {
    headers: { Origin: "https://www.tuliomusic.com" },
  });
  if (!getRes.ok) {
    throw new Error(
      `Leitura pública falhou em ${objectUrl} (HTTP ${getRes.status}). Verifique se Public Access está Enabled e R2_PUBLIC_URL está correto.`,
    );
  }
  const text = await getRes.text();
  if (text !== testBody) {
    throw new Error("Conteúdo lido da URL pública não confere com o arquivo enviado.");
  }
  const corsOrigin = getRes.headers.get("access-control-allow-origin");
  if (!corsOrigin) {
    console.warn(
      "⚠️ Leitura pública OK, mas sem header Access-Control-Allow-Origin. Confira a política de CORS em Settings do bucket no R2!",
    );
  } else {
    console.log(`✅ URL pública + CORS OK (Access-Control-Allow-Origin: ${corsOrigin}).`);
  }
} finally {
  await client
    .send(new DeleteObjectCommand({ Bucket: bucket, Key: testKey }))
    .catch(() => undefined);
}

if (!process.env.SUPABASE_URL?.trim() || !process.env.SUPABASE_SERVICE_ROLE_KEY?.trim()) {
  console.warn(
    "⚠️ Para rodar a migração (npm run r2:migrate), adicione também SUPABASE_SERVICE_ROLE_KEY no .env.",
  );
} else {
  console.log("✅ SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY presentes para migração.");
}
