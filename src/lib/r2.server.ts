import {
  DeleteObjectsCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

export const R2_CACHE_CONTROL = "public, max-age=31536000, immutable";

type R2Config = {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
  publicUrl: string;
  endpoint: string;
};

function readR2Config(): R2Config | null {
  const accountId = process.env["R2_ACCOUNT_ID"]?.trim() ?? "";
  const accessKeyId = process.env["R2_ACCESS_KEY_ID"]?.trim() ?? "";
  const secretAccessKey = process.env["R2_SECRET_ACCESS_KEY"]?.trim() ?? "";
  const bucket = process.env["R2_BUCKET"]?.trim() ?? "";
  const publicUrl = (process.env["R2_PUBLIC_URL"]?.trim() ?? "").replace(/\/+$/, "");
  const endpoint =
    (process.env["R2_ENDPOINT"]?.trim() ?? "").replace(/\/+$/, "") ||
    (accountId ? `https://${accountId}.r2.cloudflarestorage.com` : "");

  if (!accountId || !accessKeyId || !secretAccessKey || !bucket || !publicUrl || !endpoint) {
    return null;
  }
  return { accountId, accessKeyId, secretAccessKey, bucket, publicUrl, endpoint };
}

/** Returns true when all required Cloudflare R2 environment variables are set. */
export function isR2Configured(): boolean {
  return readR2Config() !== null;
}

function requireR2Config(): R2Config {
  const config = readR2Config();
  if (!config) {
    throw new Error("Cloudflare R2 não configurado nas variáveis de ambiente.");
  }
  return config;
}

let cachedClient: { cacheKey: string; client: S3Client } | null = null;

function getR2Client(config: R2Config): S3Client {
  const cacheKey = `${config.endpoint}|${config.accessKeyId}|${config.bucket}`;
  if (!cachedClient || cachedClient.cacheKey !== cacheKey) {
    cachedClient = {
      cacheKey,
      client: new S3Client({
        region: "auto",
        endpoint: config.endpoint,
        credentials: {
          accessKeyId: config.accessKeyId,
          secretAccessKey: config.secretAccessKey,
        },
      }),
    };
  }
  return cachedClient.client;
}

export function normalizeObjectKey(key: string): string {
  return key.replace(/^\/+/, "");
}

/** Builds the public CDN URL for an object stored in the configured R2 bucket. */
export function r2PublicUrl(key: string): string {
  const config = requireR2Config();
  return `${config.publicUrl}/${normalizeObjectKey(key)}`;
}

/** Extracts the R2 object key from a public URL belonging to this bucket, or returns null. */
export function r2KeyFromPublicUrl(url: string | null | undefined): string | null {
  const config = readR2Config();
  if (!config || !url) return null;
  const clean = url.split(/[?#]/)[0] ?? "";
  const prefix = `${config.publicUrl}/`;
  if (!clean.startsWith(prefix)) return null;
  const key = decodeURIComponent(clean.slice(prefix.length));
  return key || null;
}

/** Creates a short-lived presigned PUT URL so the browser uploads directly to R2. */
export async function createR2PresignedPutUrl(params: {
  key: string;
  contentType: string;
  cacheControl?: string;
  expiresInSeconds?: number;
}) {
  const config = requireR2Config();
  const client = getR2Client(config);
  const key = normalizeObjectKey(params.key);
  const cacheControl = params.cacheControl ?? R2_CACHE_CONTROL;
  const command = new PutObjectCommand({
    Bucket: config.bucket,
    Key: key,
    ContentType: params.contentType,
    CacheControl: cacheControl,
  });
  const uploadUrl = await getSignedUrl(client, command, {
    expiresIn: params.expiresInSeconds ?? 3600,
  });
  return {
    uploadUrl,
    publicUrl: `${config.publicUrl}/${key}`,
    cacheControl,
    key,
    bucket: "r2" as const,
  };
}

/** Creates a short-lived presigned GET URL (used by server-side video transcoding). */
export async function createR2PresignedGetUrl(key: string, expiresInSeconds = 3600): Promise<string> {
  const config = requireR2Config();
  const client = getR2Client(config);
  const command = new GetObjectCommand({
    Bucket: config.bucket,
    Key: normalizeObjectKey(key),
  });
  return getSignedUrl(client, command, { expiresIn: expiresInSeconds });
}

/** Uploads a server-side buffer directly to Cloudflare R2. */
export async function uploadR2Object(params: {
  key: string;
  body: Buffer | Uint8Array;
  contentType: string;
  cacheControl?: string;
}) {
  const config = requireR2Config();
  const client = getR2Client(config);
  const key = normalizeObjectKey(params.key);
  await client.send(
    new PutObjectCommand({
      Bucket: config.bucket,
      Key: key,
      Body: params.body,
      ContentType: params.contentType,
      CacheControl: params.cacheControl ?? R2_CACHE_CONTROL,
    }),
  );
  return {
    publicUrl: `${config.publicUrl}/${key}`,
    key,
    bucket: "r2" as const,
  };
}

/** Deletes up to 1,000 objects per batch from Cloudflare R2. */
export async function deleteR2Objects(keys: string[]): Promise<void> {
  const clean = [...new Set(keys.map(normalizeObjectKey).filter(Boolean))];
  if (clean.length === 0) return;
  const config = requireR2Config();
  const client = getR2Client(config);
  for (let i = 0; i < clean.length; i += 1000) {
    const chunk = clean.slice(i, i + 1000);
    await client.send(
      new DeleteObjectsCommand({
        Bucket: config.bucket,
        Delete: {
          Objects: chunk.map((Key) => ({ Key })),
          Quiet: true,
        },
      }),
    );
  }
}
