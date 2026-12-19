"use client";

import { ApiError } from "./api";
import {
  CONVERTIBLE_IMAGE_EXTENSIONS, IMAGE_EXTENSIONS, IMAGE_MAX_BYTES, IMAGE_MAX_SIDE, extensionOf, isAllowedExtension,
} from "../upload-rules";

const RASTER = new Set<string>(IMAGE_EXTENSIONS);
const CONVERTIBLE = new Set<string>(CONVERTIBLE_IMAGE_EXTENSIONS);

function isImage(file: File, ext: string) {
  return RASTER.has(ext) || CONVERTIBLE.has(ext) || file.type.startsWith("image/");
}

async function decode(file: File): Promise<{ source: CanvasImageSource; width: number; height: number; close: () => void }> {
  if (typeof createImageBitmap === "function") {
    try {
      const bmp = await createImageBitmap(file);
      return { source: bmp, width: bmp.width, height: bmp.height, close: () => bmp.close() };
    } catch {
      // fall through to <img>, which decodes more formats on Safari (HEIC)
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = "async";
    img.src = url;
    await img.decode();
    return { source: img, width: img.naturalWidth, height: img.naturalHeight, close: () => URL.revokeObjectURL(url) };
  } catch (e) {
    URL.revokeObjectURL(url);
    throw e;
  }
}

/** Re-encode an image as JPEG, scaled so its longest side is at most `maxSide`. */
async function toJpeg(file: File, maxSide: number, quality: number): Promise<File> {
  const img = await decode(file);
  try {
    const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
    const w = Math.max(1, Math.round(img.width * scale));
    const h = Math.max(1, Math.round(img.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("no 2d context");
    ctx.fillStyle = "#fff"; // transparent PNG areas become white rather than black
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img.source, 0, 0, w, h);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
    if (!blob) throw new Error("encode failed");
    const base = file.name.replace(/\.[^.]+$/, "") || "image";
    return new File([blob], `${base}.jpg`, { type: "image/jpeg", lastModified: file.lastModified });
  } finally {
    img.close();
  }
}

/**
 * Check a file before it is sent and make phone photos fit: unsupported types and
 * oversized files are rejected with the same error codes the server uses, and images
 * that are too big (or in HEIC) are scaled down / converted to JPEG in the browser.
 */
export async function prepareUpload(file: File, maxUploadMb: number): Promise<File> {
  const ext = extensionOf(file.name);
  const image = isImage(file, ext);
  if (!isAllowedExtension(ext) && !image) throw new ApiError("file_type_not_allowed", 415);
  if (file.size === 0) throw new ApiError("file_empty", 400);

  if (image) {
    const needsConvert = CONVERTIBLE.has(ext) || (!RASTER.has(ext) && !["image/png", "image/jpeg", "image/gif", "image/webp"].includes(file.type));
    const tooBig = file.size > IMAGE_MAX_BYTES;
    // GIFs would lose their animation; leave them to the server's size check.
    if ((needsConvert || tooBig) && ext !== "gif") {
      let out: File;
      try {
        out = await toJpeg(file, IMAGE_MAX_SIDE, 0.88);
        if (out.size > IMAGE_MAX_BYTES) out = await toJpeg(file, 1600, 0.8);
      } catch {
        throw new ApiError(needsConvert ? "heic_unsupported" : "image_too_large", 415, { maxMb: IMAGE_MAX_BYTES / 1024 / 1024 });
      }
      if (out.size > IMAGE_MAX_BYTES) throw new ApiError("image_too_large", 413, { maxMb: IMAGE_MAX_BYTES / 1024 / 1024 });
      return out;
    }
    if (tooBig) throw new ApiError("image_too_large", 413, { maxMb: IMAGE_MAX_BYTES / 1024 / 1024 });
    return file;
  }
  if (file.size > maxUploadMb * 1024 * 1024) throw new ApiError("file_too_large", 413, { maxMb: maxUploadMb });
  return file;
}
