import type { SupabaseClient } from "@supabase/supabase-js";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { Database } from "@/integrations/supabase/types";

const ALLOWED_PATH = /^(library|home|brand|upcoming-dates|release-sections|staging)\/[a-zA-Z0-9._/-]+$/;

async function assertAdmin(context: { supabase: SupabaseClient<Database>; userId: string }) {
  const { data, error } = await context.supabase.rpc("has_role", {
    _user_id: context.userId,
    _role: "admin",
  });
  if (error || !data) throw new Error("Acesso negado.");
}

function sanitizeStoragePath(raw: string): string {
  const clean = raw.trim().replace(/^\/+/, "");
  if (!clean || clean.includes("..") || !ALLOWED_PATH.test(clean)) {
    throw new Error("Caminho de arquivo inválido.");
  }
  return clean;
}

const uploadTargetSchema = z.object({
  path: z.string().min(1).max(400),
  contentType: z.string().trim().min(1).max(160),
});

const R2_MAX_UPLOAD_BYTES = 2 * 1024 * 1024 * 1024;
const SUPABASE_FREE_MAX_BYTES = 50 * 1024 * 1024;

/** Reports the active storage provider and per-file upload cap for admin uploads. */
export const getStorageProvider = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context);
    const { isR2Configured } = await import("@/lib/r2.server");
    if (isR2Configured()) {
      return { provider: "r2" as const, maxFileBytes: R2_MAX_UPLOAD_BYTES };
    }
    return { provider: "supabase" as const, maxFileBytes: SUPABASE_FREE_MAX_BYTES };
  });

/**
 * Returns a direct Cloudflare R2 presigned PUT target when R2 is configured,
 * or instructs the client to use the legacy Supabase `site-media` bucket.
 */
export const getStorageUploadTarget = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => uploadTargetSchema.parse(input))
  .handler(async ({ data, context }) => {
    await assertAdmin(context);
    const path = sanitizeStoragePath(data.path);
    const { isR2Configured, createR2PresignedPutUrl } = await import("@/lib/r2.server");
    if (isR2Configured()) {
      const signed = await createR2PresignedPutUrl({
        key: path,
        contentType: data.contentType,
      });
      return {
        provider: "r2" as const,
        bucket: signed.bucket,
        path: signed.key,
        uploadUrl: signed.uploadUrl,
        publicUrl: signed.publicUrl,
        cacheControl: signed.cacheControl,
      };
    }
    return {
      provider: "supabase" as const,
      bucket: "site-media" as const,
      path,
      uploadUrl: null,
      publicUrl: null,
      cacheControl: "31536000",
    };
  });

const deleteObjectsSchema = z.object({
  items: z
    .array(
      z.object({
        bucket: z.string().nullish(),
        path: z.string().nullish(),
        url: z.string().nullish(),
      }),
    )
    .max(500),
});

/** Deletes uploaded media files from R2 or legacy Supabase Storage. */
export const deleteSiteStorageObjects = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => deleteObjectsSchema.parse(input))
  .handler(async ({ data, context }) => {
    await assertAdmin(context);
    const { isR2Configured, deleteR2Objects, r2KeyFromPublicUrl } = await import("@/lib/r2.server");
    const r2Keys: string[] = [];
    const supabasePathsByBucket = new Map<string, string[]>();

    for (const entry of data.items) {
      const fromUrl = r2KeyFromPublicUrl(entry.url);
      if (fromUrl) {
        r2Keys.push(fromUrl);
        continue;
      }
      const cleanPath = entry.path?.trim().replace(/^\/+/, "");
      if (!cleanPath || cleanPath.includes("..")) continue;

      if (entry.bucket === "r2" && isR2Configured()) {
        r2Keys.push(cleanPath);
      } else {
        const bucket = entry.bucket?.trim() || "site-media";
        const list = supabasePathsByBucket.get(bucket) ?? [];
        list.push(cleanPath);
        supabasePathsByBucket.set(bucket, list);
      }
    }

    if (r2Keys.length > 0 && isR2Configured()) {
      await deleteR2Objects(r2Keys);
    }

    if (supabasePathsByBucket.size > 0) {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      for (const [bucket, paths] of supabasePathsByBucket.entries()) {
        await supabaseAdmin.storage.from(bucket).remove(paths);
      }
    }

    return { ok: true, deletedR2: r2Keys.length };
  });
