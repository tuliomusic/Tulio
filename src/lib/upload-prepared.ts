import { compressImageForUpload } from "@/lib/image-compress-browser";
import {
  IMAGE_SOFT_WARN_BYTES,
  SUPABASE_UPLOAD_HARD_BYTES,
  formatBytes,
} from "@/lib/media-budget";
import { getStorageProvider } from "@/lib/storage.functions";
import { uploadSiteMediaFile, type UploadedStorageResult } from "@/lib/storage-upload";
import { isVideoFile } from "@/lib/video-web";

type Phase = "compress" | "upload";

let cachedProvider: Promise<{ provider: "r2" | "supabase"; maxFileBytes: number }> | null = null;

function resolveStorageLimits() {
  if (!cachedProvider) {
    cachedProvider = getStorageProvider().catch(() => ({
      provider: "supabase" as const,
      maxFileBytes: SUPABASE_UPLOAD_HARD_BYTES,
    }));
  }
  return cachedProvider;
}

export async function prepareFileForSiteUpload(
  file: File,
  onProgress?: (phase: Phase, ratio: number) => void,
): Promise<File> {
  const { provider, maxFileBytes } = await resolveStorageLimits();

  if (file.type.startsWith("image/") && file.size > IMAGE_SOFT_WARN_BYTES) {
    onProgress?.("compress", 0);
    const compressed = await compressImageForUpload(file, (r) => onProgress?.("compress", r));
    onProgress?.("compress", 1);
    if (compressed.size > maxFileBytes) {
      throw new Error(
        `Ainda ${formatBytes(compressed.size)} após compressão (limite ${formatBytes(maxFileBytes)}). Use “Adicionar por link” ou um arquivo menor.`,
      );
    }
    return compressed;
  }
  if (isVideoFile(file) && file.size > maxFileBytes) {
    const hint =
      provider === "supabase"
        ? `Vídeo ${formatBytes(file.size)} excede ${formatBytes(maxFileBytes)} no Supabase Free. Use “Adicionar por link” (YouTube não listado, etc.).`
        : `Vídeo ${formatBytes(file.size)} excede ${formatBytes(maxFileBytes)}. Use “Adicionar por link” ou um arquivo menor.`;
    throw new Error(hint);
  }
  if (!isVideoFile(file) && file.size > maxFileBytes) {
    throw new Error(
      `Arquivo ${formatBytes(file.size)} excede o limite (${formatBytes(maxFileBytes)}). Comprima ou use link externo.`,
    );
  }
  return file;
}

export async function uploadPreparedSiteFile(
  file: File,
  path: string,
  onProgress?: (phase: Phase, ratio: number) => void,
): Promise<UploadedStorageResult> {
  const prepared = await prepareFileForSiteUpload(file, onProgress);
  onProgress?.("upload", 0);
  return uploadSiteMediaFile(prepared, path, (ratio) => onProgress?.("upload", ratio));
}
