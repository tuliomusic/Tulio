import * as tus from "tus-js-client";
import { supabase } from "@/integrations/supabase/client";
import { getStorageUploadTarget } from "@/lib/storage.functions";

const BUCKET = "site-media";
const CHUNK_BYTES = 6 * 1024 * 1024;
/** Supabase recommends TUS above ~6 MB; required for reliable multi‑GB uploads. */
const TUS_MIN_BYTES = 6 * 1024 * 1024;

export type UploadedStorageResult = {
  publicUrl: string;
  bucket: string;
  path: string;
  provider: "r2" | "supabase";
};

function requireEnv(name: "VITE_SUPABASE_PROJECT_ID" | "VITE_SUPABASE_PUBLISHABLE_KEY") {
  const value = import.meta.env[name];
  if (!value) throw new Error("Supabase não configurado.");
  return value;
}

function uploadViaPresignedPut(
  uploadUrl: string,
  file: Blob,
  contentType: string,
  cacheControl: string,
  onProgress?: (ratio: number) => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", uploadUrl, true);
    xhr.setRequestHeader("Content-Type", contentType);
    xhr.setRequestHeader("Cache-Control", cacheControl);
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) {
        onProgress?.(Math.min(1, event.loaded / event.total));
      }
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress?.(1);
        resolve();
      } else {
        reject(new Error(`Falha no upload para o R2 (HTTP ${xhr.status}).`));
      }
    };
    xhr.onerror = () => {
      reject(
        new Error(
          "Erro de rede ou CORS no envio para o R2. Verifique a política de CORS do bucket.",
        ),
      );
    };
    xhr.onabort = () => reject(new Error("Upload cancelado."));
    xhr.send(file);
  });
}

/**
 * Uploads a file or blob to Cloudflare R2 (when configured on the server)
 * or falls back to the legacy Supabase `site-media` bucket.
 */
export async function uploadSiteMediaFile(
  file: Blob,
  path: string,
  onProgress?: (ratio: number) => void,
  contentTypeOverride?: string,
): Promise<UploadedStorageResult> {
  const contentType = contentTypeOverride || file.type || "application/octet-stream";
  const target = await getStorageUploadTarget({ data: { path, contentType } });

  if (target.provider === "r2" && target.uploadUrl && target.publicUrl) {
    await uploadViaPresignedPut(
      target.uploadUrl,
      file,
      contentType,
      target.cacheControl,
      onProgress,
    );
    return {
      publicUrl: target.publicUrl,
      bucket: target.bucket,
      path: target.path,
      provider: "r2",
    };
  }

  const {
    data: { session },
  } = await supabase.auth.getSession();
  if (!session?.access_token) throw new Error("Sessão expirada. Entre de novo no painel.");

  if (file.size <= TUS_MIN_BYTES) {
    const { error } = await supabase.storage.from(BUCKET).upload(path, file, {
      contentType,
      cacheControl: "31536000",
      upsert: false,
    });
    if (error) throw error;
    onProgress?.(1);
    return {
      publicUrl: supabase.storage.from(BUCKET).getPublicUrl(path).data.publicUrl,
      bucket: BUCKET,
      path,
      provider: "supabase",
    };
  }

  const projectId = requireEnv("VITE_SUPABASE_PROJECT_ID");
  const apikey = requireEnv("VITE_SUPABASE_PUBLISHABLE_KEY");

  await new Promise<void>((resolve, reject) => {
    const upload = new tus.Upload(file, {
      endpoint: `https://${projectId}.storage.supabase.co/storage/v1/upload/resumable`,
      retryDelays: [0, 3000, 5000, 10000, 20000],
      headers: {
        authorization: `Bearer ${session.access_token}`,
        apikey,
        "x-upsert": "false",
      },
      uploadDataDuringCreation: true,
      removeFingerprintOnSuccess: true,
      metadata: {
        bucketName: BUCKET,
        objectName: path,
        contentType,
        cacheControl: "31536000",
      },
      chunkSize: CHUNK_BYTES,
      onError: (error) => reject(error),
      onProgress: (uploaded, total) => {
        if (total > 0) onProgress?.(uploaded / total);
      },
      onSuccess: () => resolve(),
    });

    void upload.findPreviousUploads().then((previous) => {
      const resume = previous[0];
      if (resume) upload.resumeFromPreviousUpload(resume);
      upload.start();
    });
  });

  return {
    publicUrl: supabase.storage.from(BUCKET).getPublicUrl(path).data.publicUrl,
    bucket: BUCKET,
    path,
    provider: "supabase",
  };
}
